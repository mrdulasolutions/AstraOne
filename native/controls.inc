#include <initializer_list>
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
// Ask for the editor hierarchy only after the user authorizes inspection or control.
static void prepareAccessibility(AXUIElementRef app, NSString *bundle) {
  // Pages exposes the document editor only after an accessibility client
  // asks for its enhanced hierarchy. It can initially report a scroll area.
  if (pages(bundle)) {
    AXUIElementSetAttributeValue(app, CFSTR("AXEnhancedUserInterface"), kCFBooleanTrue);
    for (int i = 0; i < 15; i++) {
      id focused = attribute(app, kAXFocusedUIElementAttribute);
      if (!focused || ![attribute((__bridge AXUIElementRef)focused, kAXRoleAttribute) isEqual:@"AXScrollArea"])
        break;
      [NSThread sleepForTimeInterval:0.02];
    }
    return;
  }
  if (!chromium(bundle))
    return;
  attribute(app, kAXRoleAttribute);
  static NSMutableSet *requested;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    requested = [NSMutableSet set];
  });
  pid_t pid = 0;
  AXUIElementGetPid(app, &pid);
  @synchronized(requested) {
    if ([requested containsObject:@(pid)])
      return;
    [requested addObject:@(pid)];
  }
  AXUIElementSetAttributeValue(app, CFSTR("AXEnhancedUserInterface"), kCFBooleanTrue);
  // Chromium debounces enhanced AX requests for two seconds. Wait once per PID.
  [NSThread sleepForTimeInterval:2.25];
}

static NSString *stringValue(id value) { return [value isKindOfClass:NSString.class] ? value : @""; }
static bool secure(AXUIElementRef node) {
  return [attribute(node, kAXSubroleAttribute) isEqual:@"AXSecureTextField"] ||
         [attribute(node, kAXRoleAttribute) isEqual:@"AXSecureTextField"] ||
         [attribute(node, CFSTR("AXProtectedContent")) isEqual:@YES];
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
  NSArray *words = [text componentsSeparatedByCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
  NSMutableArray *parts = [NSMutableArray array];
  for (NSString *word in words) if (word.length) [parts addObject:word];
  NSString *label = [parts componentsJoinedByString:@" "];
  if ([label hasSuffix:@"…"]) return [label substringToIndex:label.length-1];
  if ([label hasSuffix:@"..."]) return [label substringToIndex:label.length-3];
  return label;
}
static NSString *controlLabel(AXUIElementRef element) {
  for (auto key : {kAXTitleAttribute, kAXDescriptionAttribute, kAXPlaceholderValueAttribute}) {
    NSString *name = stringValue(attribute(element, key));
    if (name.length)
      return name;
  }
  id title = attribute(element, kAXTitleUIElementAttribute);
  return title ? stringValue(attribute((__bridge AXUIElementRef)title, kAXValueAttribute)) : @"";
}
// Chromium clips off-screen descendants to a zero- or one-point line.
// Keep inspection and pressing on the same bounded, visible hierarchy.
static constexpr int maxControlDepth = 64;
static constexpr int maxControlNodes = 4500;
static bool clippedWebControl(AXUIElementRef item) {
  id value = attribute(item,kAXSizeAttribute);
  CGSize size;
  return value && CFGetTypeID((__bridge CFTypeRef)value)==AXValueGetTypeID() &&
      AXValueGetValue((__bridge AXValueRef)value,kAXValueTypeCGSize,&size) &&
      (size.width <= 1 || size.height <= 1);
}
struct AXSearch {
  __unsafe_unretained NSString *label;
  __unsafe_unretained NSMutableArray *matches;
  bool fields;
  int remaining;
  double deadline;
  int32_t *cancelled;
  bool incomplete;
  bool browser;
};
static bool cancelled(AXSearch &query) {
  return __atomic_load_n(query.cancelled, __ATOMIC_SEQ_CST) != 0 ||
         NSProcessInfo.processInfo.systemUptime > query.deadline;
}
static void matchControls(AXUIElementRef element, int depth, AXSearch &query) {
  if (query.incomplete || query.matches.count > 1)
    return;
  if (cancelled(query) || --query.remaining < 0 || depth > maxControlDepth) {
    query.incomplete = true;
    return;
  }
  AXUIElementSetMessagingTimeout(element, 0.12);
  NSString *role = attribute(element, kAXRoleAttribute);
  if (!role)
    return;
  if ((query.fields ? fieldRole(role) : buttonRole(role)) && !secure(element)) {
    NSString *name = [controlLabel(element)
        stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    if (cleanLabel(name).length && [cleanLabel(name) caseInsensitiveCompare:cleanLabel(query.label)] == NSOrderedSame &&
        !(query.browser && clippedWebControl(element)))
      [query.matches addObject:(__bridge id)element];
  }
  if (fieldRole(role) || [role isEqual:@"AXSecureTextField"])
    return;
  for (id child in attribute(element, kAXChildrenAttribute)) {
    matchControls((__bridge AXUIElementRef)child, depth + 1, query);
    if (query.incomplete || query.matches.count > 1)
      return;
  }
}
static napi_value failure(napi_env env, const char *reason) {
  napi_throw_error(env, nullptr, reason);
  return nullptr;
}
static bool sameNode(id oldNode, id newNode) {
  return oldNode && newNode && CFEqual((__bridge CFTypeRef)oldNode, (__bridge CFTypeRef)newNode);
}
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
    size_t argc = 7;
    napi_value argv[7];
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
    NSRunningApplication *front = NSWorkspace.sharedWorkspace.frontmostApplication;
    if (!AXIsProcessTrusted() || !front ||
        front.processIdentifier == NSProcessInfo.processInfo.processIdentifier ||
        (bundle.length && ![front.bundleIdentifier isEqual:bundle]))
      return failure(env, "Allow Accessibility and focus the intended app.");
    const pid_t pid = front.processIdentifier;
    __attribute__((objc_precise_lifetime)) id appRef = CFBridgingRelease(AXUIElementCreateApplication(pid));
    AXUIElementRef app = (__bridge AXUIElementRef)appRef;
    AXUIElementSetMessagingTimeout(app, 0.25);
    prepareAccessibility(app, front.bundleIdentifier);
    id window = attribute(app, kAXFocusedWindowAttribute);
    if (!window)
      return failure(env, "Open a document or app window first.");
    bool press = [action isEqual:@"pressControl"];
    NSMutableArray *matches = [NSMutableArray array];
    AXSearch query = {label, matches, !press, maxControlNodes, NSProcessInfo.processInfo.systemUptime + 4.5, flag, false, chromium(front.bundleIdentifier)};
    id target;
    if (label.length) {
      matchControls((__bridge AXUIElementRef)window, 0, query);
      if (query.incomplete)
        return failure(env, "Could not check the whole window. Focus the intended control and retry.");
      if (matches.count != 1)
        return failure(env, matches.count ? "Multiple controls match that name. Focus one first."
                                          : "No accessible control matched that label.");
      target = matches[0];
    } else
      target = attribute(app, kAXFocusedUIElementAttribute);
    if (!target)
      return failure(env, "Focus an editable field first.");
    AXUIElementRef node = (__bridge AXUIElementRef)target;
    AXUIElementSetMessagingTimeout(node, 0.2);
    if (secure(node))
      return failure(env, "Secure fields cannot receive text from AstraOne.");
    if ([attribute(node, kAXEnabledAttribute) isEqual:@NO])
      return failure(env, "This control is disabled.");
    auto center = [&]() -> CGPoint {
      id p = attribute(node,kAXPositionAttribute), s = attribute(node,kAXSizeAttribute);
      CGPoint pos; CGSize size;
      if (!p || !s || CFGetTypeID((__bridge CFTypeRef)p) != AXValueGetTypeID() ||
          CFGetTypeID((__bridge CFTypeRef)s) != AXValueGetTypeID() ||
          !AXValueGetValue((__bridge AXValueRef)p,kAXValueTypeCGPoint,&pos) ||
          !AXValueGetValue((__bridge AXValueRef)s,kAXValueTypeCGSize,&size) ||
          size.width <= 0 || size.height <= 0) return CGPointMake(NAN,NAN);
      return CGPointMake(floor(pos.x + size.width/2),floor(pos.y + size.height/2));
    };
    CGRect area = CGRectZero;
    if (argc >= 7) {
      double numbers[4];
      for (int i=0; i<4; ++i) {
        napi_value value;
        if (napi_get_element(env,argv[6],i,&value) != napi_ok ||
            napi_get_value_double(env,value,&numbers[i]) != napi_ok || !isfinite(numbers[i]))
          return failure(env,"Invalid display bounds.");
      }
      area = CGRectMake(numbers[0],numbers[1],numbers[2],numbers[3]);
      if (CGRectIsEmpty(area) || !CGRectContainsPoint(area,center()))
        return failure(env,"The control is outside the selected display. No input was sent.");
    }
    auto current = [&]() {
      return (argc < 7 || CGRectContainsPoint(area,center())) &&
             sameNode(window, attribute(app, kAXFocusedWindowAttribute)) &&
             [attribute(app, kAXFrontmostAttribute) isEqual:@YES] && !cancelled(query);
    };
    if (label.length && [cleanLabel(controlLabel(node)) caseInsensitiveCompare:cleanLabel(label)] != NSOrderedSame)
      return failure(env, "The control changed. No action was taken.");
    if (press) {
      if (!label.length || !current())
        return failure(env, "The target changed. No press was sent.");
      // Hand the resolved center, never content, to the isolated cursor.
      // Keep the exact AX object alive until the animation lands.
      napi_valuetype callback;
      if (argc >= 6 && napi_typeof(env,argv[5],&callback) == napi_ok && callback == napi_function) {
        CGPoint before = center();
        if (isfinite(before.x) && isfinite(before.y)) {
          napi_value coords[2], receiver, ok;
          napi_create_double(env,before.x,&coords[0]);
          napi_create_double(env,before.y,&coords[1]);
          napi_get_undefined(env,&receiver);
          bool landed = false;
          if (napi_call_function(env,receiver,argv[5],2,coords,&ok) != napi_ok ||
              napi_get_value_bool(env,ok,&landed) != napi_ok || !landed || !current() ||
              (query.browser && clippedWebControl(node)) || !CGPointEqualToPoint(before,center()) || [attribute(node,kAXEnabledAttribute) isEqual:@NO] ||
              [cleanLabel(controlLabel(node)) caseInsensitiveCompare:cleanLabel(label)] != NSOrderedSame)
            return failure(env,"The button changed before the press. No input was sent.");
        }
      }
      // Verify only observable control transitions. A successful AXPress by
      // itself does not establish that a disclosure, checkbox or tab changed.
      id expanded = attribute(node, kAXExpandedAttribute);
      id selected = attribute(node, kAXSelectedAttribute);
      NSString *role = attribute(node,kAXRoleAttribute);
      const bool checkable = [role isEqual:@"AXCheckBox"] || [role isEqual:@"AXRadioButton"];
      id value = checkable ? attribute(node, kAXValueAttribute) : nil;
      if (!current()) return failure(env, "Focus changed before pressing the control.");
      if (AXUIElementPerformAction(node, kAXPressAction) != kAXErrorSuccess)
        return failure(env, "Could not confirm a press. Check the control before retrying.");
      for(int i=0; i<12 && current(); ++i) {
        [NSThread sleepForTimeInterval:0.025];
        auto toggled = [&](id prior, CFStringRef key) {
          if (![prior isKindOfClass:NSNumber.class]) return false;
          id after = attribute(node, key);
          return [after isKindOfClass:NSNumber.class] && ![after isEqual:prior];
        };
        if (toggled(expanded,kAXExpandedAttribute) || toggled(selected,kAXSelectedAttribute) ||
            toggled(value,kAXValueAttribute)) return boolean(env,true);
        NSString *updated = cleanLabel(controlLabel(node));
        if (!updated.length) break;
        if ([updated caseInsensitiveCompare:cleanLabel(label)] != NSOrderedSame)
          return boolean(env, true);
      }
      return boolean(env, false);
    }
    NSString *role = attribute(node, kAXRoleAttribute);
    bool replace = label.length > 0;
    bool editable = fieldRole(role) || (!replace && attribute(node, kAXSelectedTextRangeAttribute) != nil);
    if (!editable || !text.length)
      return failure(env, "Click in an editable field or document before typing.");
    if (replace && !sameNode(target, attribute(app, kAXFocusedUIElementAttribute))) {
      if (!current() ||
          AXUIElementSetAttributeValue(node, kAXFocusedAttribute, kCFBooleanTrue) != kAXErrorSuccess)
        return failure(env, "Could not focus this field.");
      // Chromium and WebKit acknowledge focus before their renderer updates AX.
      for (int i = 0; i < 30 && !sameNode(target, attribute(app, kAXFocusedUIElementAttribute)); i++) {
        if (!current())
          return failure(env, "Window changed before typing.");
        [NSThread sleepForTimeInterval:0.02];
      }
    }
    auto focused = [&]() {
      return sameNode(target, attribute(app, kAXFocusedUIElementAttribute)) && current();
    };
    const CFStringRef key = replace ? kAXValueAttribute : kAXSelectedTextAttribute;
    CFIndex offset = replace ? kCFNotFound : caretOffset(node);
    auto inserted = [&]() {
      for (int n = 0; n < 8 && offset >= 0 && focused(); n++) {
        if (confirmedInsertion(node, offset, text))
          return true;
        [NSThread sleepForTimeInterval:0.02];
      }
      return false;
    };
    // AX setters avoid keystroke shortcuts. Documents that only expose a caret
    // get Unicode keyboard input addressed to the original process.
    // Pages accepts AXSelectedText writes without inserting anything.
    bool sendKeys = chromium(front.bundleIdentifier) || pages(front.bundleIdentifier);
    if ((replace || !sendKeys) && settable(node, key)) {
      if (!focused())
        return failure(env, "Focus changed before typing.");
      AXError result = AXUIElementSetAttributeValue(node, key, (__bridge CFStringRef)text);
      if (result != kAXErrorSuccess)
        return failure(env, "Text insertion was not confirmed. Check the field before retrying.");
      if (replace) {
        for (int i = 0; i < 20 && !cancelled(query); i++) {
          if ([attribute(node, kAXValueAttribute) isEqual:text])
            return boolean(env, true);
          [NSThread sleepForTimeInterval:0.02];
        }
      }
      return boolean(env, !replace && inserted());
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
