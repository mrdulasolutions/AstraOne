#include <initializer_list>
// PID lookup can briefly return nil for a visible Chromium window. Use
// independent Workspace snapshots, never substitute another process.
static NSRunningApplication *desktopApplication(pid_t pid) {
  if (pid <= 0) return nil;
  NSWorkspace *workspace = NSWorkspace.sharedWorkspace;
  NSRunningApplication *front = workspace.frontmostApplication;
  if (front.processIdentifier == pid && !front.terminated) return front;
  NSRunningApplication *app = [NSRunningApplication runningApplicationWithProcessIdentifier:pid];
  if (app) return app.terminated ? nil : app;
  for (NSRunningApplication *candidate in workspace.runningApplications)
    if (candidate.processIdentifier == pid && !candidate.terminated) return candidate;
  return nil;
}

// NSWorkspace can lag behind activation until its run loop drains. For
// desktop input, ask Accessibility for the focused PID, including when two
// instances share a bundle ID. Never prompt from a passive status check.
static NSRunningApplication *focusedApplication() {
  NSRunningApplication *snapshot = NSWorkspace.sharedWorkspace.frontmostApplication;
  if (!AXIsProcessTrusted()) return snapshot;
  AXUIElementRef system = AXUIElementCreateSystemWide();
  AXUIElementSetMessagingTimeout(system, .05);
  id focused = attribute(system, kAXFocusedApplicationAttribute);
  CFRelease(system);
  pid_t pid = 0;
  if (!focused || CFGetTypeID((__bridge CFTypeRef)focused) != AXUIElementGetTypeID() ||
      AXUIElementGetPid((__bridge AXUIElementRef)focused, &pid) != kAXErrorSuccess || pid <= 0)
    return snapshot;
  return snapshot.processIdentifier == pid ? snapshot : desktopApplication(pid);
}
// Enumerate only the standard application folders. Never launch a bundle while
// resolving a spoken name, or treat a prompt as a path to an executable.
static napi_value installedApps(napi_env env, napi_callback_info) {
  @autoreleasepool {
    NSArray *roots = @[
      @"/Applications", @"/System/Applications", @"/System/Applications/Utilities",
      @"/Applications/Utilities", [NSHomeDirectory() stringByAppendingPathComponent:@"Applications"]
    ];
    napi_value apps;
    napi_create_array(env, &apps);
    uint32_t count = 0;
    for (NSString *dir in roots) {
      for (NSString *file in [NSFileManager.defaultManager contentsOfDirectoryAtPath:dir error:nil]) {
        if (![file.pathExtension.lowercaseString isEqual:@"app"] || [file hasPrefix:@"."])
          continue;
        NSString *path = [dir stringByAppendingPathComponent:file];
        NSDictionary *meta = [NSDictionary
            dictionaryWithContentsOfFile:[path stringByAppendingPathComponent:@"Contents/Info.plist"]];
        NSString *identifier = meta[@"CFBundleIdentifier"];
        if (![identifier isKindOfClass:NSString.class] ||
            [identifier isEqual:NSBundle.mainBundle.bundleIdentifier] ||
            [identifier isEqual:@"com.mrdulasolutions.astra-dock"] || [meta[@"LSBackgroundOnly"] boolValue])
          continue;
        napi_value item, name, bundle;
        napi_create_object(env, &item);
        napi_create_string_utf8(env, file.stringByDeletingPathExtension.UTF8String, NAPI_AUTO_LENGTH, &name);
        napi_create_string_utf8(env, identifier.UTF8String, NAPI_AUTO_LENGTH, &bundle);
        napi_set_named_property(env, item, "name", name);
        napi_set_named_property(env, item, "id", bundle);
        napi_set_element(env, apps, count++, item);
      }
    }
    return apps;
  }
}

static bool pages(NSString *bundle) {
  return [bundle isEqual:@"com.apple.Pages"] || [bundle isEqual:@"com.apple.iWork.Pages"];
}
static bool chromium(NSString *bundle) {
  return [@[ @"com.google.Chrome", @"com.brave.Browser", @"com.microsoft.edgemac", @"at.studio.AsideBrowser" ]
      containsObject:bundle];
}
static bool stoppedAX(int32_t *flag) {
  return flag && __atomic_load_n(flag, __ATOMIC_SEQ_CST) != 0;
}

// An approved action can start as soon as the web hierarchy is populated.
// Probe roles and child counts only. Never read labels or field values here.
static bool webReady(AXUIElementRef node, int depth, int &budget, double end, int32_t *flag) {
  if (!node || depth > 24 || --budget < 0 || stoppedAX(flag) ||
      NSProcessInfo.processInfo.systemUptime >= end)
    return false;
  AXUIElementSetMessagingTimeout(node, .05);
  id role = attribute(node, kAXRoleAttribute);
  if ([role isEqual:@"AXWebArea"]) {
    CFIndex count = 0;
    return AXUIElementGetAttributeValueCount(node, kAXChildrenAttribute, &count) == kAXErrorSuccess && count > 0;
  }
  if (!role || [role isEqual:@"AXToolbar"] || [role isEqual:@"AXButton"] ||
      [role isEqual:@"AXTextField"] || [role isEqual:@"AXSecureTextField"])
    return false;
  id children = attribute(node, kAXChildrenAttribute);
  if (![children isKindOfClass:NSArray.class])
    return false;
  for (id child in children) {
    if (budget <= 0 || stoppedAX(flag) || NSProcessInfo.processInfo.systemUptime >= end)
      break;
    if (CFGetTypeID((__bridge CFTypeRef)child) == AXUIElementGetTypeID() &&
        webReady((__bridge AXUIElementRef)child, depth + 1, budget, end, flag))
      return true;
  }
  return false;
}

static bool prepareAccessibility(AXUIElementRef app, NSRunningApplication *front,
                                 int32_t *flag = nullptr, bool warmOnly = false) {
  NSString *bundle = front.bundleIdentifier;
  if (stoppedAX(flag) || !bundle.length)
    return false;
  if (pages(bundle)) {
    bool enabled = AXUIElementSetAttributeValue(app, CFSTR("AXEnhancedUserInterface"), kCFBooleanTrue) ==
                   kAXErrorSuccess;
    if (warmOnly)
      return enabled;
    for (int i = 0; i < 15 && !stoppedAX(flag); i++) {
      id focused = attribute(app, kAXFocusedUIElementAttribute);
      if (!focused ||
          ![attribute((__bridge AXUIElementRef)focused, kAXRoleAttribute) isEqual:@"AXScrollArea"])
        break;
      [NSThread sleepForTimeInterval:.02];
    }
    return enabled;
  }
  if (!chromium(bundle))
    return false;
  // Chromium can debounce the request. A later worker shares only its start
  // time, not the window, control tree or any text from the application.
  static NSMutableDictionary *starts;
  static dispatch_once_t once;
  dispatch_once(&once, ^{ starts = [NSMutableDictionary dictionary]; });
  NSString *key = [NSString stringWithFormat:@"%d-%.6f", front.processIdentifier,
                                            front.launchDate.timeIntervalSinceReferenceDate];
  double end;
  @synchronized(starts) {
    if (!starts[key]) {
      attribute(app, kAXRoleAttribute);
      AXError result = AXUIElementSetAttributeValue(app, CFSTR("AXEnhancedUserInterface"), kCFBooleanTrue);
      // A launch-time timeout must not suppress a later authorized request.
      if (result == kAXErrorCannotComplete || result == kAXErrorInvalidUIElement)
        return false;
      if (starts.count >= 24)
        [starts removeAllObjects];
      starts[key] = @(NSProcessInfo.processInfo.systemUptime);
    }
    end = [starts[key] doubleValue] + 2.25;
  }
  if (warmOnly)
    return true;
  while (!stoppedAX(flag) && NSProcessInfo.processInfo.systemUptime < end) {
    @autoreleasepool {
      id window = attribute(app, kAXFocusedWindowAttribute);
      int budget = 128;
      double probe = MIN(end, NSProcessInfo.processInfo.systemUptime + .12);
      if (window && webReady((__bridge AXUIElementRef)window, 0, budget, probe, flag))
        break;
      double left = end - NSProcessInfo.processInfo.systemUptime;
      if (left > 0)
        [NSThread sleepForTimeInterval:MIN(.055, left)];
    }
  }
  return !stoppedAX(flag);
}

static NSString *stringValue(id value) { return [value isKindOfClass:NSString.class] ? value : @""; }
// AX marshals unsupported attributes as AXError values inside the result.
// Never interpret those as booleans or an empty child list after a timeout.
static NSDictionary *batch(AXUIElementRef node, NSArray *keys) {
  CFArrayRef out = nullptr;
  AXError status = AXUIElementCopyMultipleAttributeValues(node, (__bridge CFArrayRef)keys, 0, &out);
  NSArray *items = CFBridgingRelease(out);
  NSMutableDictionary *attrs = [NSMutableDictionary dictionaryWithCapacity:keys.count];
  if (status == kAXErrorNotImplemented) {
    for (NSString *key in keys) {
      CFTypeRef value = nullptr;
      AXError error = AXUIElementCopyAttributeValue(node, (__bridge CFStringRef)key, &value);
      id obj = CFBridgingRelease(value);
      if (error == kAXErrorSuccess && obj)
        attrs[key] = obj;
      else if (error != kAXErrorAttributeUnsupported && error != kAXErrorNoValue)
        return nil;
    }
    return attrs;
  }
  if (status != kAXErrorSuccess || items.count != keys.count)
    return nil;
  for (NSUInteger i = 0; i < keys.count; ++i) {
    id obj = items[i];
    if (obj == NSNull.null)
      continue;
    if (CFGetTypeID((__bridge CFTypeRef)obj) == AXValueGetTypeID() &&
        AXValueGetType((__bridge AXValueRef)obj) == kAXValueTypeAXError) {
      AXError error;
      if (!AXValueGetValue((__bridge AXValueRef)obj, kAXValueTypeAXError, &error) ||
          (error != kAXErrorAttributeUnsupported && error != kAXErrorNoValue))
        return nil;
      continue;
    }
    attrs[keys[i]] = obj;
  }
  return attrs;
}
static bool unsafeNode(NSDictionary *a) {
  return !stringValue(a[@"AXRole"]).length || [a[@"AXRole"] isEqual:@"AXSecureTextField"] ||
         [a[@"AXSubrole"] isEqual:@"AXSecureTextField"] || [a[@"AXProtectedContent"] isEqual:@YES] ||
         [a[@"AXHidden"] isEqual:@YES] || [a[@"AXVisible"] isEqual:@NO] || [a[@"AXMinimized"] isEqual:@YES];
}
static NSDictionary *metadata(AXUIElementRef node, bool children = false) {
  NSArray *keys = @[
    @"AXRole", @"AXSubrole", @"AXProtectedContent", @"AXHidden", @"AXVisible", @"AXMinimized", @"AXEnabled",
    @"AXPosition", @"AXSize"
  ];
  return batch(node, children ? [keys arrayByAddingObject:@"AXChildren"] : keys);
}
static CGRect boundsOf(NSDictionary *a) {
  id p = a[@"AXPosition"], s = a[@"AXSize"];
  CGPoint pos;
  CGSize size;
  if (!p || !s || CFGetTypeID((__bridge CFTypeRef)p) != AXValueGetTypeID() ||
      CFGetTypeID((__bridge CFTypeRef)s) != AXValueGetTypeID() ||
      !AXValueGetValue((__bridge AXValueRef)p, kAXValueTypeCGPoint, &pos) ||
      !AXValueGetValue((__bridge AXValueRef)s, kAXValueTypeCGSize, &size) || !isfinite(pos.x + size.width) ||
      !isfinite(pos.y + size.height) || size.width <= 1 || size.height <= 1)
    return CGRectNull;
  return {pos, size};
}
static CGPoint midpoint(CGRect rect) {
  if (CGRectIsNull(rect))
    return CGPointMake(NAN, NAN);
  return CGPointMake(floor(CGRectGetMidX(rect)), floor(CGRectGetMidY(rect)));
}
static bool readArea(napi_env env, napi_value value, CGRect &area) {
  napi_valuetype type;
  if (napi_typeof(env, value, &type) != napi_ok)
    return false;
  if (type == napi_undefined || type == napi_null)
    return true;
  bool array;
  if (napi_is_array(env, value, &array) != napi_ok)
    return false;
  const char *names[] = {"x", "y", "width", "height"};
  double n[4];
  for (int i = 0; i < 4; ++i) {
    napi_value field;
    if ((array ? napi_get_element(env, value, i, &field)
               : napi_get_named_property(env, value, names[i], &field)) != napi_ok ||
        napi_get_value_double(env, field, &n[i]) != napi_ok || !isfinite(n[i]))
      return false;
  }
  area = CGRectMake(n[0], n[1], n[2], n[3]);
  return n[2] > 0 && n[3] > 0 && isfinite(n[0] + n[2]) && isfinite(n[1] + n[3]);
}
static bool fieldRole(NSString *role) {
  return [@[ @"AXTextField", @"AXTextArea", @"AXComboBox", @"AXSearchField" ] containsObject:role];
}
static bool buttonRole(NSString *role) {
  return [@[
    @"AXButton", @"AXCheckBox", @"AXRadioButton", @"AXPopUpButton", @"AXMenuButton", @"AXTab", @"AXLink",
    @"AXMenuItem", @"AXDisclosureTriangle"
  ] containsObject:role];
}
static NSString *cleanLabel(NSString *text) {
  NSArray *words =
      [text componentsSeparatedByCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
  NSMutableArray *parts = [NSMutableArray array];
  for (NSString *word in words)
    if (word.length)
      [parts addObject:word];
  NSString *label = [parts componentsJoinedByString:@" "];
  for (NSString *suffix in @[ @"…", @"...", @":" ]) {
    if ([label hasSuffix:suffix]) {
      label = [label substringToIndex:label.length - suffix.length];
      break;
    }
  }
  label = [label stringByReplacingOccurrencesOfString:@"’" withString:@"'"];
  return [[label precomposedStringWithCanonicalMapping]
      stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
}
static bool labelMatches(NSString *name, NSString *requested) {
  NSString *clean = cleanLabel(name);
  return clean.length && [clean caseInsensitiveCompare:cleanLabel(requested)] == NSOrderedSame;
}
// Spoken symbols are a press-only vocabulary. Never broaden a field,
// section, link or checkbox match. A literal glyph outranks an alias.
static bool plusRequest(NSString *requested) {
  return [@[@"+", @"＋", @"➕", @"plus", @"plus sign", @"plus icon", @"plus button", @"plus symbol"]
      containsObject:cleanLabel(requested).lowercaseString];
}
static int plusRank(NSString *name, NSString *role, bool web, bool browser) {
  if (![@[@"AXButton", @"AXMenuButton", @"AXPopUpButton"] containsObject:role])
    return 0;
  if (plusRequest(name))
    return 2;
  NSString *key = cleanLabel(name).lowercaseString;
  if ([@[@"add", @"add item", @"add button"] containsObject:key])
    return 1;
  return !web && browser && [@[@"new tab", @"open a new tab", @"add tab"] containsObject:key] ? 1 : 0;
}
static bool within(CGRect clip, CGRect frame) {
  return !CGRectIsNull(frame) && CGRectContainsPoint(clip, midpoint(frame));
}
static NSString *staticCaption(id title, CGRect clip) {
  if (!title || CFGetTypeID((__bridge CFTypeRef)title) != AXUIElementGetTypeID())
    return @"";
  AXUIElementRef label = (__bridge AXUIElementRef)title;
  NSDictionary *a = metadata(label);
  if (unsafeNode(a) || ![a[@"AXRole"] isEqual:@"AXStaticText"] || !within(clip, boundsOf(a)))
    return @"";
  return stringValue(attribute(label, kAXValueAttribute));
}
// Read accessible names only after checking the control, including its
// ancestors. AXValue is never consulted for an editable field's name.
static NSString *controlLabel(AXUIElementRef element, CGRect clip, bool button = false) {
  NSDictionary *info =
      batch(element, @[ @"AXTitle", @"AXDescription", @"AXPlaceholderValue", @"AXTitleUIElement" ]);
  if (!info)
    return nil;
  for (NSString *key in @[ @"AXTitle", @"AXDescription", @"AXPlaceholderValue" ]) {
    NSString *name = stringValue(info[key]);
    if (cleanLabel(name).length)
      return name;
  }
  if (button) {
    NSString *help = stringValue(attribute(element, kAXHelpAttribute));
    if (help.length && help.length <= 100)
      return help;
  }
  NSString *caption = staticCaption(info[@"AXTitleUIElement"], clip);
  if (button && !caption.length) {
    // Some icon-only native controls expose just a system symbol identifier.
    // Do not expose arbitrary AX identifiers or replace a real caption.
    NSString *identifier = stringValue(attribute(element, kAXIdentifierAttribute)).lowercaseString;
    if ([@[@"plus", @"plus.circle", @"plus.circle.fill", @"plus.square", @"plus.square.fill"]
         containsObject:identifier])
      return @"+";
  }
  return caption;
}
static constexpr int maxControlDepth = 64;
static constexpr int maxControlNodes = 4500;
static constexpr NSUInteger maxControlChoices = 9;
struct AXSearch {
  NSString *label = @"";
  NSString *destination = nil;
  int destinationCount = 0;
  NSString *context = @"";
  NSMutableArray *matches = [NSMutableArray array];
  NSMutableArray *options = nil;
  NSMutableArray *documents = nil;
  CGRect pinnedFrame = CGRectNull;
  bool visual = false;
  NSString *pinnedRole = nil;
  bool plus = false;
  bool browser = false;
  int bestRank = 0;
  NSString *matchedName = nil;
  bool fields = false;
  bool webOnly = false;
  int remaining = maxControlNodes;
  double deadline = NSProcessInfo.processInfo.systemUptime + 4.5;
  int32_t *cancelled = nullptr;
  bool incomplete = false;
  bool inspect = false;
  CGRect area = CGRectInfinite;
  // Pin ancestry as well as the object. A renderer can reuse an AX node
  // while swapping groups, scrolling a viewport or replacing its heading.
  NSMutableArray *path = [NSMutableArray array];
  NSArray *matchedPath;
  id contextSource;
  CGRect matchedClip;
};
static bool cancelled(const AXSearch &query) {
  return (query.cancelled && __atomic_load_n(query.cancelled, __ATOMIC_SEQ_CST) != 0) ||
         NSProcessInfo.processInfo.systemUptime > query.deadline;
}
static bool viewport(NSString *role) {
  return [role isEqual:@"AXWindow"] || [role isEqual:@"AXScrollArea"] || [role isEqual:@"AXWebArea"];
}
static bool isElement(id obj) {
  return obj && CFGetTypeID((__bridge CFTypeRef)obj) == AXUIElementGetTypeID();
}
static NSString *contextName(AXUIElementRef node, NSString *role, CGRect clip) {
  NSString *name = controlLabel(node, clip);
  if (!name.length && [role isEqual:@"AXHeading"]) {
    // WebKit may put a heading's caption in its only static-text child.
    name = stringValue(attribute(node, kAXValueAttribute));
    if (!name.length) {
      NSArray *children = attribute(node, kAXChildrenAttribute);
      if ([children isKindOfClass:NSArray.class] && children.count == 1)
        name = staticCaption(children.firstObject, clip);
    }
  }
  return name.length <= 100 ? name : @"";
}
static void inspectControl(AXUIElementRef element, NSDictionary *attrs, CGRect frame, NSString *name,
                           NSString *context, bool web, AXSearch &query) {
  NSMutableDictionary *entry = [@{
    @"role" : attrs[@"AXRole"],
    @"label" : [name substringToIndex:MIN(100, name.length)],
    @"position" : @[ @(frame.origin.x), @(frame.origin.y) ],
    @"size" : @[ @(frame.size.width), @(frame.size.height) ]
  } mutableCopy];
  if (context.length)
    entry[@"context"] = context;
  if (web)
    entry[@"web"] = @YES;
  NSDictionary *state = batch(element, @[ @"AXExpanded", @"AXSelected" ]);
  for (NSString *key in @[ @"Enabled", @"Expanded", @"Selected" ]) {
    id value = ([key isEqual:@"Enabled"] ? attrs : state)[[@"AX" stringByAppendingString:key]];
    if ([value isKindOfClass:NSNumber.class])
      entry[key.lowercaseString] = @([value boolValue]);
  }
  [query.matches addObject:entry];
}
// Only an immediately preceding sibling heading may supply a heading context.
// Never carry it over a group boundary or into a nested web document.
static NSString *scan(AXUIElementRef element, AXSearch &query, CGRect clip, bool web = false,
                      NSString *context = @"", id source = nil) {
  if (cancelled(query) || --query.remaining < 0 || query.path.count > maxControlDepth) {
    query.incomplete = true;
    return @"";
  }
  AXUIElementSetMessagingTimeout(element, 0.12);
  NSDictionary *attrs = metadata(element, true);
  NSString *role = stringValue(attrs[@"AXRole"]);
  if (!role.length)
    query.incomplete = true;
  if (unsafeNode(attrs))
    return @"";
  CGRect frame = boundsOf(attrs);
  if (viewport(role)) {
    if (CGRectIsNull(frame))
      return @"";
    clip = CGRectIntersection(clip, frame);
    if (CGRectIsEmpty(clip))
      return @"";
  }
  if ([role isEqual:@"AXWebArea"]) {
    [query.documents addObject:(__bridge id)element];
    web = true;
    context = @"";
    source = nil;
  }
  const bool visible = within(clip, frame);
  if (visible && query.destination.length && [role isEqual:@"AXHeading"] &&
      labelMatches(contextName(element,role,clip),query.destination))
    query.destinationCount++;
  const bool field = fieldRole(role);
  if (visible && (!query.webOnly || web) &&
      (query.inspect ? (field || buttonRole(role)) : (query.fields ? field : buttonRole(role)))) {
    NSString *name = controlLabel(element, clip, !field);
    if (!name) {
      query.incomplete = true;
      return @"";
    }
    const int rank = query.plus ? plusRank(name, role, web, query.browser) : 0;
    if (query.inspect)
      inspectControl(element, attrs, frame, name, context, web, query);
    else if ((query.visual ? (!name.length && [role isEqual:@"AXButton"] &&
                            [attrs[@"AXEnabled"] isEqual:@YES] && CGRectEqualToRect(query.pinnedFrame,frame))
                        : query.plus ? (rank > 0 && rank >= query.bestRank) : labelMatches(name, query.label)) &&
             (!query.context.length || labelMatches(context, query.context))) {
      if (rank > query.bestRank) {
        [query.matches removeAllObjects];
        [query.options removeAllObjects];
        query.bestRank = rank;
      }
      query.matchedName = name;
      [query.matches addObject:(__bridge id)element];
      query.matchedPath = [query.path copy];
      query.matchedClip = clip;
      query.contextSource = source;
      if (query.options)
        [query.options addObject:@{
          @"path": query.matchedPath, @"clip": [NSValue valueWithRect:clip],
          @"frame": [NSValue valueWithRect:frame], @"role": role, @"web": @(web),
          @"source": source ?: NSNull.null, @"context": context, @"name": name
        }];
    }
  }
  if (field || (!query.inspect && query.matches.count > (query.options ? maxControlChoices : 1)))
    return @"";
  NSString *heading = @"";
  if (visible && (!query.webOnly || web) &&
      [@[ @"AXGroup", @"AXToolbar", @"AXHeading", @"AXRadioGroup", @"AXSection" ] containsObject:role]) {
    NSString *name = contextName(element, role, clip);
    if (name.length) {
      context = name;
      source = (__bridge id)element;
    }
    if ([role isEqual:@"AXHeading"])
      heading = name;
  }
  NSArray *children = attrs[@"AXChildren"];
  if (children && ![children isKindOfClass:NSArray.class]) {
    query.incomplete = true;
    return @"";
  }
  [query.path addObject:(__bridge id)element];
  NSString *previousHeading = @"";
  id previous = nil;
  for (id child in children) {
    if (!isElement(child)) {
      query.incomplete = true;
      break;
    }
    previousHeading =
        scan((__bridge AXUIElementRef)child, query, clip, web,
             previousHeading.length ? previousHeading : context, previousHeading.length ? previous : source);
    previous = child;
    if (query.incomplete || (!query.inspect && query.matches.count > (query.options ? maxControlChoices : 1)))
      break;
  }
  [query.path removeLastObject];
  return heading;
}
static napi_value failure(napi_env env, const char *reason) {
  napi_throw_error(env, nullptr, reason);
  return nullptr;
}
static bool sameNode(id oldNode, id newNode) {
  return oldNode && newNode && CFEqual((__bridge CFTypeRef)oldNode, (__bridge CFTypeRef)newNode);
}
static bool sameDocuments(NSArray *original, NSArray *now) {
  if (!original.count || original.count != now.count)
    return false;
  for (NSUInteger i = 0; i < original.count; i++)
    if (!sameNode(original[i], now[i]))
      return false;
  return true;
}
// Only a missing, explicitly web-scoped label can recover from delayed
// rendering. A changed window or web document invalidates the observation.
static bool findNamedControl(AXUIElementRef app, id window, AXSearch &q) {
  if (q.webOnly)
    q.documents = [NSMutableArray array];
  scan((__bridge AXUIElementRef)window, q, q.area);
  if (!q.documents.count || q.incomplete || q.matches.count)
    return true;
  NSArray *original = [q.documents copy];
  double end = MIN(q.deadline, NSProcessInfo.processInfo.systemUptime + .85);
  for (double delay : {.045, .095, .19, .32}) {
    if (cancelled(q) || NSProcessInfo.processInfo.systemUptime + delay > end)
      break;
    [NSThread sleepForTimeInterval:delay];
    if (cancelled(q) || !sameNode(window, attribute(app, kAXFocusedWindowAttribute)) ||
        ![attribute(app, kAXFrontmostAttribute) isEqual:@YES])
      return false;
    [q.documents removeAllObjects];
    q.remaining = maxControlNodes;
    scan((__bridge AXUIElementRef)window, q, q.area);
    if (q.incomplete)
      break;
    if (!sameDocuments(original, q.documents))
      return false;
    if (q.matches.count)
      break;
  }
  return !cancelled(q);
}

enum class AXProof { None, Expanded, Selected, Checked, Caption, Text, Dialog, Focus, Scroll, Navigation, Completion };
static NSString *destinationFor(NSString *label) {
  NSString *text=cleanLabel(label).lowercaseString;
  for(NSString *verb in @[@"view ",@"open ",@"read ",@"go to ",@"visit "]) {
    if([text hasPrefix:verb] && text.length>verb.length+1)
      return cleanLabel([text substringFromIndex:verb.length]);
  }
  return nil;
}
static bool arrived(const AXSearch &before,const AXSearch &after) {
  return before.destination.length && before.destinationCount==0 &&
    !before.incomplete && before.matches.count==1 &&
    !after.incomplete && after.matches.count==0 && after.destinationCount==1 &&
    [after.destination isEqual:before.destination];
}
struct StableProof {
  AXProof last = AXProof::None;
  double since = 0;
  bool observed(AXProof proof, double now) {
    if (proof != last) {
      last = proof;
      since = now;
      return false;
    }
    return proof != AXProof::None && now - since >= .055;
  }
};

// Refresh state on relevant notifications. Some editors never post changes,
// so also sample with bounded backoff. A notification is not proof of success.
class AXChanges {
  AXObserverRef observer = nullptr;
  struct Registration {
    AXUIElementRef node;
    CFStringRef name;
  } registered[6];
  size_t count = 0;
  static void changed(AXObserverRef, AXUIElementRef, CFStringRef, void *) {
    // The worker run loop returns on handling this source.
  }
  void watch(AXUIElementRef node, CFStringRef event) {
    if (AXObserverAddNotification(observer, node, event, nullptr) == kAXErrorSuccess)
      registered[count++] = {node, event};
  }

public:
  AXChanges(pid_t pid, AXUIElementRef app, AXUIElementRef node, bool press) {
    if (AXObserverCreate(pid, changed, &observer) != kAXErrorSuccess || !observer)
      return;
    watch(app, kAXFocusedWindowChangedNotification);
    watch(app, kAXFocusedUIElementChangedNotification);
    watch(node, kAXUIElementDestroyedNotification);
    watch(node, kAXValueChangedNotification);
    watch(node, press ? kAXTitleChangedNotification : kAXSelectedTextChangedNotification);
    if (press)
      watch(node, kAXRowExpandedNotification);
    if (count)
      CFRunLoopAddSource(CFRunLoopGetCurrent(), AXObserverGetRunLoopSource(observer), kCFRunLoopDefaultMode);
  }
  AXChanges(const AXChanges &) = delete;
  ~AXChanges() {
    if (!observer)
      return;
    if (count)
      CFRunLoopRemoveSource(CFRunLoopGetCurrent(), AXObserverGetRunLoopSource(observer),
                            kCFRunLoopDefaultMode);
    while (count) {
      const auto &entry = registered[--count];
      AXObserverRemoveNotification(observer, entry.node, entry.name);
    }
    CFRelease(observer);
  }
  template <typename Valid, typename Check> bool until(double seconds, Valid valid, Check check) {
    const auto end = NSProcessInfo.processInfo.systemUptime + seconds;
    double delay = .018;
    while (valid()) {
      if (check())
        return valid();
      const auto wait = MIN(delay, end - NSProcessInfo.processInfo.systemUptime);
      if (wait <= 0)
        break;
      if (count)
        CFRunLoopRunInMode(kCFRunLoopDefaultMode, wait, true);
      else
        [NSThread sleepForTimeInterval:wait];
      delay = MIN(.085, delay * 1.6);
    }
    return false;
  }
  // Sample twice across a settling interval. No input occurs during recovery,
  // including when the app timed out while acknowledging the original write.
  template <typename Valid, typename Read> bool confirm(double seconds, Valid valid, Read read) {
    StableProof proof;
    return until(seconds, valid, [&]() {
      AXProof observation = read();
      return proof.observed(observation, NSProcessInfo.processInfo.systemUptime);
    });
  }
};

// Some AppKit windows flatten a single full-window AXUnknown content view
// in AXChildren but keep it in AXParent. Prove both paths still describe
// the exact same direct child of the original window. Never skip a group,
// scroll area, sheet, hidden wrapper or arbitrary intermediate ancestor.
static bool flattenedContentView(NSDictionary *view, NSDictionary *root, id child) {
  CGRect frame = boundsOf(root);
  if (![root[@"AXRole"] isEqual:@"AXWindow"] || ![view[@"AXRole"] isEqual:@"AXUnknown"] ||
      unsafeNode(view) || [view[@"AXEnabled"] isEqual:@NO] || unsafeNode(root) ||
      [root[@"AXEnabled"] isEqual:@NO] || CGRectIsNull(frame) || !CGRectEqualToRect(frame, boundsOf(view)))
    return false;
  for (NSDictionary *row in @[view, root]) {
    NSArray *children = row[@"AXChildren"];
    if (![children isKindOfClass:NSArray.class] || ![children containsObject:child]) return false;
  }
  return true;
}
static bool sameControlParent(AXUIElementRef child, id expected, AXUIElementRef target) {
  id actual = attribute(child, kAXParentAttribute);
  if (sameNode(expected, actual)) return true;
  if (!actual || CFGetTypeID((__bridge CFTypeRef)actual) != AXUIElementGetTypeID()) return false;
  AXUIElementRef window = (__bridge AXUIElementRef)expected;
  AXUIElementRef wrapper = (__bridge AXUIElementRef)actual;
  if (![attribute(window, kAXRoleAttribute) isEqual:@"AXWindow"] ||
      !sameNode(attribute(wrapper, kAXParentAttribute), expected) ||
      !sameNode(attribute(wrapper, kAXWindowAttribute), expected) ||
      !sameNode(attribute(child, kAXWindowAttribute), expected) ||
      !sameNode(attribute(target, kAXWindowAttribute), expected)) return false;
  return flattenedContentView(metadata(wrapper, true), metadata(window, true), (__bridge id)child);
}

// Validate the exact AX ancestry again after animations and focus changes.
// If a view was reparented or a heading replaced, never follow it.
static bool unchanged(AXUIElementRef node, const AXSearch &q, bool checkLabel = true) {
  NSDictionary *a = metadata(node);
  if (unsafeNode(a) || [a[@"AXEnabled"] isEqual:@NO])
    return false;
  if (!CGRectIsNull(q.pinnedFrame) &&
      (!CGRectEqualToRect(q.pinnedFrame, boundsOf(a)) || ![q.pinnedRole isEqual:a[@"AXRole"]]))
    return false;
  if (!q.label.length)
    return CGRectIsInfinite(q.area) || within(q.area, boundsOf(a));
  if (!(q.fields ? fieldRole(a[@"AXRole"]) : buttonRole(a[@"AXRole"])) ||
      !within(q.matchedClip, boundsOf(a)))
    return false;
  if (checkLabel) {
    NSString *label=controlLabel(node,q.matchedClip,!q.fields);
    if(q.visual) {
      if(!label || label.length || ![a[@"AXEnabled"] isEqual:@YES])return false;
      AXUIElementRef system=AXUIElementCreateSystemWide(), hit=nullptr;
      CGPoint point=midpoint(boundsOf(a));
      AXUIElementSetMessagingTimeout(system,.15);
      AXError error=AXUIElementCopyElementAtPosition(system,point.x,point.y,&hit);
      CFRelease(system);
      bool valid=error==kAXErrorSuccess && hit && CFEqual(hit,node);
      if(hit)CFRelease(hit);
      if(!valid)return false;
    } else if(!labelMatches(label, q.matchedName ?: q.label))return false;
  }
  AXUIElementRef child = node;
  bool web = false;
  bool contextFound = !q.context.length;
  for (id parent in q.matchedPath.reverseObjectEnumerator) {
    if (cancelled(q) || !sameControlParent(child, parent, node))
      return false;
    AXUIElementRef ref = (__bridge AXUIElementRef)parent;
    NSDictionary *info = metadata(ref);
    NSString *role = info[@"AXRole"];
    if (unsafeNode(info) || [info[@"AXEnabled"] isEqual:@NO])
      return false;
    if (viewport(role) && !within(boundsOf(info), boundsOf(a)))
      return false;
    if ([role isEqual:@"AXWebArea"])
      web = true;
    if (!contextFound && sameNode(parent, q.contextSource)) {
      contextFound = within(q.matchedClip, boundsOf(info)) &&
                     labelMatches(contextName(ref, role, q.matchedClip), q.context);
    } else if (!contextFound && q.contextSource) {
      NSArray *siblings = attribute(ref, kAXChildrenAttribute);
      if ([siblings isKindOfClass:NSArray.class]) {
        NSUInteger index = [siblings indexOfObject:(__bridge id)child];
        if (index != NSNotFound && index > 0 && sameNode(siblings[index - 1], q.contextSource)) {
          AXUIElementRef heading = (__bridge AXUIElementRef)q.contextSource;
          NSDictionary *h = metadata(heading);
          contextFound = !unsafeNode(h) && within(q.matchedClip, boundsOf(h)) &&
                         [h[@"AXRole"] isEqual:@"AXHeading"] &&
                         labelMatches(contextName(heading, @"AXHeading", q.matchedClip), q.context);
        }
      }
    }
    child = ref;
  }
  return contextFound && (!q.webOnly || web);
}
// The number is local to a single suspended AX call. Actual element and
// window references remain in this worker, never in renderer/model arguments.
static void pinOption(AXSearch &q, NSDictionary *option) {
  q.matchedPath = option[@"path"];
  q.matchedClip = [option[@"clip"] rectValue];
  q.pinnedFrame = [option[@"frame"] rectValue];
  q.pinnedRole = option[@"role"];
  q.matchedName = option[@"name"];
  q.contextSource = option[@"source"] == NSNull.null ? nil : option[@"source"];
  q.context = option[@"context"];
  q.webOnly = [option[@"web"] boolValue];
}
static bool advertisesPress(AXUIElementRef node) {
  CFArrayRef raw = nullptr;
  AXError status = AXUIElementCopyActionNames(node, &raw);
  NSArray *actions = CFBridgingRelease(raw);
  return status == kAXErrorSuccess && [actions containsObject:(__bridge NSString *)kAXPressAction];
}
static id selectOption(napi_env env, napi_value choose, AXUIElementRef app, id window, AXSearch &query) {
  auto current = [&]() {
    NSDictionary *a = batch(app, @[ @"AXFocusedWindow", @"AXFrontmost" ]);
    return !cancelled(query) && sameNode(window, a[@"AXFocusedWindow"]) && [a[@"AXFrontmost"] isEqual:@YES];
  };
  if (query.incomplete || query.matches.count > maxControlChoices || !current())
    return nil;
  NSMutableArray *choices = [NSMutableArray array];
  NSMutableArray *indices = [NSMutableArray array];
  NSMutableSet *points = [NSMutableSet set];
  for (NSUInteger i = 0; i < query.matches.count; ++i) {
    AXSearch candidate = query;
    pinOption(candidate, query.options[i]);
    AXUIElementRef node = (__bridge AXUIElementRef)query.matches[i];
    if ([attribute(node, kAXEnabledAttribute) isEqual:@NO] || !advertisesPress(node))
      continue;
    if (!unchanged(node, candidate) || cancelled(query))
      return nil;
    CGPoint p = midpoint(candidate.pinnedFrame);
    NSValue *point = [NSValue valueWithPoint:p];
    if (!isfinite(p.x) || !isfinite(p.y) || [points containsObject:point])
      return nil;
    [points addObject:point];
    [indices addObject:@(i)];
    [choices addObject:@{@"number": @(indices.count), @"x": @(p.x), @"y": @(p.y),
                         @"context": cleanLabel(candidate.context)}];
  }
  if (choices.count < 2 || !current())
    return nil;
  NSData *json = [NSJSONSerialization dataWithJSONObject:choices options:0 error:nil];
  napi_value data, receiver, result;
  int32_t number = 0;
  if (!json || napi_create_string_utf8(env, (const char *)json.bytes, json.length, &data) != napi_ok ||
      napi_get_undefined(env, &receiver) != napi_ok ||
      napi_call_function(env, receiver, choose, 1, &data, &result) != napi_ok ||
      napi_get_value_int32(env, result, &number) != napi_ok || number < 1 || (NSUInteger)number > choices.count ||
      stoppedAX(query.cancelled))
    return nil;
  query.deadline = NSProcessInfo.processInfo.systemUptime + 4.5;
  if (!current())
    return nil;
  // Never reinterpret a number against a refreshed list. Re-scan and require
  // the same ordered identities, ancestry, section, roles and screen bounds.
  AXSearch fresh;
  fresh.options = [NSMutableArray array];
  fresh.label = query.label;
  fresh.plus = query.plus;
  fresh.browser = query.browser;
  fresh.context = query.context;
  fresh.webOnly = query.webOnly;
  fresh.area = query.area;
  fresh.cancelled = query.cancelled;
  fresh.deadline = query.deadline;
  scan((__bridge AXUIElementRef)window, fresh, fresh.area);
  if (fresh.incomplete || fresh.matches.count != query.matches.count || !current())
    return nil;
  for (NSUInteger i = 0; i < query.matches.count; ++i) {
    if (!sameNode(query.matches[i], fresh.matches[i]) ||
        ![query.options[i] isEqualToDictionary:fresh.options[i]])
      return nil;
  }
  NSUInteger index = [indices[number - 1] unsignedIntegerValue];
  pinOption(query, query.options[index]);
  return query.matches[index];
}
static bool toggled(NSDictionary *before, NSDictionary *after, NSString *key) {
  return [before[key] isKindOfClass:NSNumber.class] && [after[key] isKindOfClass:NSNumber.class] &&
         ![before[key] isEqual:after[key]];
}
// A transient spinner, arbitrary rename or focused button is not evidence of
// success. Prefer explicit AX state over fallback disclosure captions.
static AXProof pressProof(NSDictionary *before, NSDictionary *after, NSString *role,
                          NSString *label, NSString *updated) {
  NSString *from = cleanLabel(label).lowercaseString;
  NSDictionary *pairs = @{@"show more": @"show less", @"see more": @"see less",
                          @"read more": @"read less", @"expand": @"collapse",
                          @"show details": @"hide details"};
  NSString *inverse = pairs[from];
  bool opens = inverse != nil;
  if (!inverse)
    inverse = [pairs allKeysForObject:from].firstObject;
  if (inverse && [after[@"AXExpanded"] isKindOfClass:NSNumber.class] &&
      [after[@"AXExpanded"] boolValue] != opens)
    return AXProof::None;
  if (toggled(before, after, @"AXExpanded"))
    return AXProof::Expanded;
  if (([role isEqual:@"AXCheckBox"] || [role isEqual:@"AXRadioButton"]) &&
      toggled(before, after, @"AXValue"))
    return AXProof::Checked;
  if (([role isEqual:@"AXTab"] || [role isEqual:@"AXRadioButton"]) &&
      toggled(before, after, @"AXSelected"))
    return AXProof::Selected;
  if (!before[@"AXExpanded"] && plusRequest(from) &&
      [@[@"-", @"−", @"minus", @"minus sign"] containsObject:cleanLabel(updated).lowercaseString])
    return AXProof::Caption;
  if (inverse && !before[@"AXExpanded"] && labelMatches(updated, inverse))
    return AXProof::Caption;
  // Exact transitions only. A disabled button or a spinner is not success.
  NSDictionary *done=@{@"save":@"saved",@"save changes":@"changes saved",@"copy":@"copied",
                       @"copy link":@"link copied",@"export":@"exported",@"download":@"downloaded",
                       @"apply":@"applied",@"mark complete":@"completed"};
  if ([role isEqual:@"AXButton"] && done[from] && labelMatches(updated,done[from]))
    return AXProof::Completion;
  return AXProof::None;
}
#include "dialog.inc"
static bool settable(AXUIElementRef node, CFStringRef key) {
  Boolean writable = false;
  return AXUIElementIsAttributeSettable(node, key, &writable) == kAXErrorSuccess && writable;
}

static CFIndex caretOffset(AXUIElementRef node) {
  id range = attribute(node, kAXSelectedTextRangeAttribute);
  CFRange value;
  if (!range || CFGetTypeID((__bridge CFTypeRef)range) != AXValueGetTypeID() ||
      !AXValueGetValue((__bridge AXValueRef)range, kAXValueTypeCFRange, &value))
    return kCFNotFound;
  return value.location;
}
// Read only the inserted range. An editor can report a successful setter
// without actually changing the document. Never repeat an uncertain write.
static bool confirmedInsertion(AXUIElementRef node, CFIndex start, NSString *text) {
  if (start < 0 || start > LONG_MAX - (CFIndex)text.length ||
      caretOffset(node) != start + (CFIndex)text.length)
    return false;
  CFRange inserted = CFRangeMake(start, text.length);
  AXValueRef range = AXValueCreate(kAXValueTypeCFRange, &inserted);
  if (!range)
    return false;
  CFTypeRef value = nullptr;
  AXUIElementCopyParameterizedAttributeValue(node, kAXStringForRangeParameterizedAttribute, range, &value);
  CFRelease(range);
  return [text isEqual:CFBridgingRelease(value)];
}

// Called from a worker. Atomics carry cancellation across native AX calls.
// No existing text is returned to JS, persisted, placed on the clipboard or
// sent to a model. A failed verification never causes a second write.
static napi_value control(napi_env env, napi_callback_info info) {
  @autoreleasepool {
    size_t argc = 11;
    napi_value argv[11];
    napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    if (argc < 5)
      return failure(env, "Missing control parameters.");
    char buf[4096];
    NSMutableArray *args = [NSMutableArray array];
    for (int i = 0; i < 4; i++) {
      size_t n = 0;
      if (napi_get_value_string_utf8(env, argv[i], buf, sizeof(buf), &n) != napi_ok || n >= sizeof(buf) - 1)
        return failure(env, "Invalid control parameter.");
      [args addObject:[NSString stringWithUTF8String:buf]];
    }
    NSString *bundle = args[0], *action = args[1], *label = args[2], *text = args[3];
    int32_t *flag = nullptr;
    size_t length;
    napi_typedarray_type kind;
    if (napi_get_typedarray_info(env, argv[4], &kind, &length, (void **)&flag, nullptr, nullptr) != napi_ok ||
        kind != napi_int32_array || length != 1 || !flag)
      return failure(env, "Missing cancellation guard.");
    AXSearch query;
    query.label = label;
    query.cancelled = flag;
    query.fields = ![action isEqual:@"pressControl"];
    if (argc >= 7 && !readArea(env, argv[6], query.area))
      return failure(env, "Invalid display bounds.");
    if (argc >= 8) {
      size_t n;
      if (napi_get_value_string_utf8(env, argv[7], buf, sizeof(buf), &n) != napi_ok || n >= sizeof(buf) - 1)
        return failure(env, "Invalid group name.");
      query.context = [NSString stringWithUTF8String:buf];
    }
    if (argc >= 9 && napi_get_value_bool(env, argv[8], &query.webOnly) != napi_ok)
      return failure(env, "Invalid web scope.");
    if ((!label.length && (!query.fields || query.context.length || query.webOnly)) ||
        (query.fields && ![action isEqual:@"fillField"] && ![action isEqual:@"type"]))
      return failure(env, "Invalid action or missing control name.");
    NSRunningApplication *front = focusedApplication();
    if (!AXIsProcessTrusted() || !front ||
        front.processIdentifier == NSProcessInfo.processInfo.processIdentifier ||
        (bundle.length && ![front.bundleIdentifier isEqual:bundle]))
      return failure(env, "Allow Accessibility and focus the intended app.");
    const pid_t pid = front.processIdentifier;
    __attribute__((objc_precise_lifetime)) id appRef = CFBridgingRelease(AXUIElementCreateApplication(pid));
    AXUIElementRef app = (__bridge AXUIElementRef)appRef;
    AXUIElementSetMessagingTimeout(app, 0.25);
    prepareAccessibility(app, front, flag);
    id window = attribute(app, kAXFocusedWindowAttribute);
    if (!window)
      return failure(env, "Open a document or app window first.");
    bool press = [action isEqual:@"pressControl"];
    napi_valuetype visualType;
    if(argc>=11 && napi_typeof(env,argv[10],&visualType)==napi_ok && visualType!=napi_undefined){
      if (!press || !label.length || query.webOnly || query.context.length || CGRectIsInfinite(query.area) ||
          !readArea(env,argv[10],query.pinnedFrame) || CGRectIsNull(query.pinnedFrame) ||
          !CGRectContainsRect(query.area,query.pinnedFrame))
        return failure(env,"Invalid visual control bounds.");
      query.visual=true;
      query.pinnedRole=@"AXButton";
    }
    query.plus = press && plusRequest(label);
    if (press && !query.visual && !query.context.length) query.destination=destinationFor(label);
    query.browser = [@[@"com.google.Chrome", @"com.apple.Safari", @"com.microsoft.edgemac",
                       @"com.brave.Browser", @"at.studio.AsideBrowser"] containsObject:front.bundleIdentifier];
    query.deadline = NSProcessInfo.processInfo.systemUptime + 4.5;
    __attribute__((objc_precise_lifetime)) id target;
    napi_valuetype choiceType;
    if (press && argc >= 10 && napi_typeof(env, argv[9], &choiceType) == napi_ok && choiceType == napi_function)
      query.options = [NSMutableArray array];
    if (label.length) {
      if (!findNamedControl(app, window, query))
        return failure(env, "The target changed during inspection. No input was sent.");
      if (query.incomplete)
        return failure(env, "The accessibility scan was incomplete. No action was taken.");
      if (query.matches.count > 1 && query.options) {
        target = selectOption(env, argv[9], app, window, query);
        if (!target)
          return failure(env, "No safe selection. The controls changed or could not be distinguished. No press was sent.");
      } else if (query.matches.count != 1)
        return failure(
            env,
            query.matches.count
                ? "Multiple controls match. Specify an accessible group or web scope. No action was taken."
            : !CGRectIsInfinite(query.area)
                ? "No match in this window. The target may be outside the selected display. No action was "
                  "taken."
                : "No visible control matched in this scope. No action was taken.");
      else
        target = query.matches.firstObject;
    } else
      target = attribute(app, kAXFocusedUIElementAttribute);
    if (!isElement(target))
      return failure(env, "Focus an editable field first.");
    AXUIElementRef node = (__bridge AXUIElementRef)target;
    AXUIElementSetMessagingTimeout(node, 0.2);
    NSDictionary *initial = metadata(node);
    if (unsafeNode(initial))
      return failure(env, "Hidden or secure controls cannot be used.");
    if ([initial[@"AXEnabled"] isEqual:@NO])
      return failure(env, "This control is disabled.");
    if (!CGRectIsInfinite(query.area) && !within(query.area, boundsOf(initial)))
      return failure(env, "The control is outside the selected display. No input was sent.");
    NSString *role = initial[@"AXRole"];
    auto center = [&]() -> CGPoint { return midpoint(boundsOf(batch(node, @[ @"AXPosition", @"AXSize" ]))); };
    query.deadline = NSProcessInfo.processInfo.systemUptime + 5;
    auto current = [&]() {
      if (cancelled(query))
        return false;
      NSDictionary *a = batch(app, @[ @"AXFocusedWindow", @"AXFrontmost" ]);
      return sameNode(window, a[@"AXFocusedWindow"]) && [a[@"AXFrontmost"] isEqual:@YES] && !cancelled(query);
    };
    if (!unchanged(node, query) || !current())
      return failure(env, "The control is no longer available in the selected scope. No action was taken.");
    AXChanges changes(pid, app, node, press);
    if (press) {
      if (!label.length || !current())
        return failure(env, "The target changed. No press was sent.");
      // Hand the resolved center, never content, to the isolated cursor.
      // Keep the exact AX object alive until the animation lands.
      napi_valuetype callback;
      if (argc >= 6 && napi_typeof(env, argv[5], &callback) == napi_ok && callback == napi_function) {
        CGPoint before = midpoint(boundsOf(initial));
        if (!isfinite(before.x) || !isfinite(before.y))
          return failure(env, "No safe control center. No press was sent.");
        {
          napi_value coords[2], receiver, ok;
          napi_create_double(env, before.x, &coords[0]);
          napi_create_double(env, before.y, &coords[1]);
          napi_get_undefined(env, &receiver);
          bool landed = false;
          if (napi_call_function(env, receiver, argv[5], 2, coords, &ok) != napi_ok ||
              napi_get_value_bool(env, ok, &landed) != napi_ok || !landed || !current() ||
              !CGPointEqualToPoint(before, center()))
            return failure(env, "The button changed before the press. No input was sent.");
        }
      }
      NSArray *keys = @[ @"AXExpanded", @"AXSelected" ];
      if ([role isEqual:@"AXCheckBox"] || [role isEqual:@"AXRadioButton"])
        keys = [keys arrayByAddingObject:@"AXValue"];
      if (!unchanged(node, query))
        return failure(env, "The control changed. No press was sent.");
      NSDictionary *prior = batch(node, keys);
      if (!CGRectIsNull(query.pinnedFrame) &&
          (!advertisesPress(node) || !CGRectEqualToRect(boundsOf(metadata(node)), query.pinnedFrame)))
        return failure(env, "The selected button changed. No press was sent.");
      NSArray *existing = [role isEqual:@"AXButton"] && !prior[@"AXExpanded"]
          ? dialogBaseline(app, (__bridge AXUIElementRef)window) : nil;
      if (!current() || !unchanged(node, query) || cancelled(query))
        return failure(env, "Focus changed before pressing the control.");
      AXError result = AXUIElementPerformAction(node, kAXPressAction);
      if (result != kAXErrorSuccess && result != kAXErrorCannotComplete)
        return failure(env, "Could not confirm a press. Check the control before retrying.");
      // After the press a disclosure can resize. Its original identity,
      // ancestry, visible clip and requested section still have to match.
      query.pinnedFrame = CGRectNull;
      // A simple add button with no expanded state rarely exposes a
      // disclosure transition. A missing proof still reports unverified.
      const double budget = query.plus && !prior[@"AXExpanded"] ? .42 : 1.4;
      // Pin one specific attached dialog through both stability samples.
      id presented = nil;
      double nextRead=0;
      auto sameSurface = [&]() {
        if (cancelled(query)) return false;
        NSDictionary *state = batch(app, @[@"AXFocusedWindow", @"AXFrontmost"]);
        if (![state[@"AXFrontmost"] isEqual:@YES] || cancelled(query)) return false;
        id focused = state[@"AXFocusedWindow"];
        if (sameNode(window, focused)) return !presented;
        if ((presented && !sameNode(focused, presented)) ||
            !dialogFromPress(focused, window, node, pid, existing, query.matchedName ?: label, query.area))
          return false;
        presented = focused;
        return !cancelled(query);
      };
      return boolean(env, changes.confirm(budget, sameSurface, [&]() {
        if (presented) return AXProof::Dialog;
        if (query.destination.length && !query.destinationCount && query.matches.count==1 &&
            NSProcessInfo.processInfo.systemUptime>=nextRead) {
          AXSearch after;
          after.area=query.area;
          after.label=query.label;
          after.destination=query.destination;
          after.cancelled=query.cancelled;
          after.deadline=MIN(query.deadline,NSProcessInfo.processInfo.systemUptime+.42);
          scan((__bridge AXUIElementRef)window,after,after.area);
          if(arrived(query,after) && current())return AXProof::Navigation;
          nextRead=NSProcessInfo.processInfo.systemUptime+.15;
        }
        NSDictionary *a = metadata(node);
        if (unsafeNode(a) || ![a[@"AXRole"] isEqual:role] || !within(query.matchedClip, boundsOf(a)))
          return AXProof::None;
        NSDictionary *after = batch(node, keys);
        if (!after)
          return AXProof::None;
        NSString *updated = controlLabel(node, query.matchedClip, true);
        AXProof proof = pressProof(prior, after, role, query.matchedName ?: label, updated);
        return proof != AXProof::None && unchanged(node, query, false) ? proof : AXProof::None;
      }));
    }
    bool replace = label.length > 0;
    bool editable = fieldRole(role) || (!replace && attribute(node, kAXSelectedTextRangeAttribute) != nil);
    if (!editable || !text.length)
      return failure(env, "Click in an editable field or document before typing.");
    if (replace && !sameNode(target, attribute(app, kAXFocusedUIElementAttribute))) {
      if (!current() ||
          AXUIElementSetAttributeValue(node, kAXFocusedAttribute, kCFBooleanTrue) != kAXErrorSuccess)
        return failure(env, "Could not focus this field.");
      // Chromium and WebKit acknowledge focus before their renderer updates AX.
      if (!changes.until(.9, current,
                         [&]() { return sameNode(target, attribute(app, kAXFocusedUIElementAttribute)); }))
        return failure(env, "The field did not receive focus. No text was sent.");
    }
    auto focused = [&]() {
      if (!current())
        return false;
      NSDictionary *a = metadata(node);
      return !unsafeNode(a) && [a[@"AXRole"] isEqual:role] && ![a[@"AXEnabled"] isEqual:@NO] &&
             (CGRectIsInfinite(query.area) || within(query.area, boundsOf(a))) &&
             sameNode(target, attribute(app, kAXFocusedUIElementAttribute)) && !cancelled(query);
    };
    if (!unchanged(node, query) || !focused())
      return failure(env, "The field changed before typing. No text was sent.");
    const CFStringRef key = replace ? kAXValueAttribute : kAXSelectedTextAttribute;
    CFIndex offset = replace ? kCFNotFound : caretOffset(node);
    auto inserted = [&]() {
      return offset >= 0 &&
             changes.confirm(1.25, focused, [&]() {
               return confirmedInsertion(node, offset, text) ? AXProof::Text : AXProof::None;
             });
    };
    // AX setters avoid keystroke shortcuts. Documents that only expose a caret
    // get Unicode keyboard input addressed to the original process.
    // Pages accepts AXSelectedText writes without inserting anything.
    bool sendKeys = chromium(front.bundleIdentifier) || pages(front.bundleIdentifier);
    if ((replace || !sendKeys) && settable(node, key)) {
      if (!focused())
        return failure(env, "Focus changed before typing.");
      AXError result = AXUIElementSetAttributeValue(node, key, (__bridge CFStringRef)text);
      if (result != kAXErrorSuccess && result != kAXErrorCannotComplete)
        return failure(env, "Text insertion was not confirmed. Check the field before retrying.");
      if (replace)
        return boolean(env, changes.confirm(1.25, focused, [&]() {
          return unchanged(node, query, false) && [attribute(node, kAXValueAttribute) isEqual:text]
                     ? AXProof::Text
                     : AXProof::None;
        }));
      return boolean(env, inserted());
    }
    if (replace)
      return failure(env, "This field cannot be replaced directly. Click inside it and ask Astra to type.");
    __block bool stopped = false;
    [text enumerateSubstringsInRange:NSMakeRange(0, text.length)
                             options:NSStringEnumerationByComposedCharacterSequences
                          usingBlock:^(NSString *chunk, NSRange, NSRange, BOOL *stop) {
                            CGEventRef down = CGEventCreateKeyboardEvent(nullptr, 0, true);
                            CGEventRef up = CGEventCreateKeyboardEvent(nullptr, 0, false);
                            if (!down || !up || chunk.length > 32 || !focused()) {
                              stopped = true;
                              *stop = YES;
                            } else {
                              UniChar chars[32];
                              [chunk getCharacters:chars range:NSMakeRange(0, chunk.length)];
                              CGEventSetFlags(down, 0);
                              CGEventSetFlags(up, 0);
                              CGEventKeyboardSetUnicodeString(down, chunk.length, chars);
                              CGEventKeyboardSetUnicodeString(up, chunk.length, chars);
                              CGEventPostToPid(pid, down);
                              CGEventPostToPid(pid, up);
                              [NSThread sleepForTimeInterval:0.004];
                            }
                            if (down)
                              CFRelease(down);
                            if (up)
                              CFRelease(up);
                          }];
    if (stopped)
      return failure(env, "Typing stopped. Check for partial text before retrying.");
    return boolean(env, inserted());
  }
}
