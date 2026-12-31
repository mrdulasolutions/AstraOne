// Only inspect the selected range of a foreground Pages text area. The text
// lives on this worker until readback completes and never crosses N-API.
static int pagesStyle(NSAttributedString *text, NSString *style) {
  int found = -1;
  NSUInteger start = 0;
  while (start < text.length) {
    NSRange run;
    NSDictionary *attrs = [text attributesAtIndex:start effectiveRange:&run];
    NSDictionary *font = attrs[(__bridge NSString *)kAXFontTextAttribute];
    if (![font isKindOfClass:NSDictionary.class] || NSMaxRange(run) <= start) return -1;
    NSString *name = stringValue(font[(__bridge NSString *)kAXFontNameKey]);
    NSNumber *size = font[(__bridge NSString *)kAXFontSizeKey];
    if (!name.length || ![size isKindOfClass:NSNumber.class] || !isfinite(size.doubleValue) ||
        size.doubleValue <= 0 || size.doubleValue > 1024) return -1;
    int on;
    if ([style isEqual:@"underline"]) {
      id value = attrs[(__bridge NSString *)kAXUnderlineTextAttribute];
      if (value && ![value isKindOfClass:NSNumber.class]) return -1;
      on = [value integerValue] != 0;
    } else {
      NSFont *face = [NSFont fontWithName:name size:size.doubleValue];
      if (!face || ![face.fontName isEqual:name]) return -1;
      NSFontDescriptorSymbolicTraits trait =
          [style isEqual:@"bold"] ? NSFontDescriptorTraitBold : NSFontDescriptorTraitItalic;
      on = (face.fontDescriptor.symbolicTraits & trait) != 0;
    }
    if (found >= 0 && on != found) return -1;
    found = on;
    start = NSMaxRange(run);
  }
  return found;
}

// Walk a single, exact English Pages menu path. Localized or dynamically
// populated menus may be absent. Never fall back to sending a key.
static id pagesMenuChild(id parent, NSString *role, NSString *title, int32_t *gate) {
  if (!isElement(parent)) return nil;
  id children = attribute((__bridge AXUIElementRef)parent, kAXChildrenAttribute);
  if (![children isKindOfClass:NSArray.class] || [children count] > 96) return nil;
  id match = nil;
  for (id child in children) {
    if (stoppedAX(gate) || !isElement(child)) return nil;
    AXUIElementRef node = (__bridge AXUIElementRef)child;
    AXUIElementSetMessagingTimeout(node, .075);
    if (![attribute(node, kAXRoleAttribute) isEqual:role] ||
        (title && ![attribute(node, kAXTitleAttribute) isEqual:title])) continue;
    if (match) return nil;
    match = child;
  }
  return match;
}

static napi_value formatSelection(napi_env env, napi_callback_info info) {
  @autoreleasepool {
    napi_value args[4];
    size_t count=4, length=0;
    char name[24];
    CGRect area = CGRectInfinite;
    int32_t *gate = nullptr;
    napi_typedarray_type type;
    napi_get_cb_info(env, info, &count, args, nullptr, nullptr);
    if (count != 4 || napi_get_value_string_utf8(env,args[0],name,sizeof(name),nullptr)!=napi_ok ||
        !readArea(env,args[1],area) ||
        napi_get_typedarray_info(env,args[3],&type,&length,(void **)&gate,nullptr,nullptr)!=napi_ok ||
        type!=napi_int32_array || length!=1 || !gate || !AXIsProcessTrusted() || stoppedAX(gate))
      return failure(env, "Allow Accessibility to format a selection.");
    NSString *style = [NSString stringWithUTF8String:name];
    NSRunningApplication *front=NSWorkspace.sharedWorkspace.frontmostApplication;
    pid_t pid=front.processIdentifier;
    if (!pages(front.bundleIdentifier) || pid<=0 || pid==getpid() ||
        ![@[@"bold",@"italic",@"underline"] containsObject:style])
      return failure(env,"Select text in Pages first.");
    __attribute__((objc_precise_lifetime)) id owner = CFBridgingRelease(AXUIElementCreateApplication(pid));
    AXUIElementRef app=(__bridge AXUIElementRef)owner;
    AXUIElementSetMessagingTimeout(app,.1);
    prepareAccessibility(app,front,gate);
    id window=attribute(app,kAXFocusedWindowAttribute);
    __attribute__((objc_precise_lifetime)) id item=attribute(app,kAXFocusedUIElementAttribute);
    if (!isElement(window) || !isElement(item) || stoppedAX(gate))
      return failure(env,"Select text in a Pages document first.");
    AXUIElementRef node=(__bridge AXUIElementRef)item;
    AXUIElementSetMessagingTimeout(node,.1);
    pid_t actual=0;
    if (AXUIElementGetPid(node,&actual)!=kAXErrorSuccess || actual!=pid)
      return failure(env,"The selected text is unavailable.");
    auto safePath = [&]() {
      id parent = attribute(node, kAXParentAttribute);
      for (int i = 0; i < 24 && isElement(parent); ++i) {
        if (__atomic_load_n(gate, __ATOMIC_SEQ_CST) < 0) return false;
        AXUIElementRef element = (__bridge AXUIElementRef)parent;
        AXUIElementSetMessagingTimeout(element, .075);
        NSDictionary *meta = metadata(element);
        if (unsafeNode(meta) || [meta[@"AXEnabled"] isEqual:@NO]) return false;
        if (sameNode(parent, window)) return true;
        parent = attribute(element, kAXParentAttribute);
      }
      return false;
    };
    auto valid=[&]() {
      NSDictionary *meta=metadata(node);
      return !unsafeNode(meta) && [meta[@"AXRole"] isEqual:@"AXTextArea"] &&
          ![meta[@"AXEnabled"] isEqual:@NO] && within(area,boundsOf(meta)) && safePath() &&
          sameNode(window,attribute(node,kAXWindowAttribute)) &&
          sameNode(window,attribute(app,kAXFocusedWindowAttribute)) &&
          sameNode(item,attribute(app,kAXFocusedUIElementAttribute)) &&
          [attribute(app,kAXFrontmostAttribute) isEqual:@YES];
    };
    if (!valid()) return failure(env,"Focus the Pages document body on the selected display first.");
    id value=attribute(node,kAXSelectedTextRangeAttribute);
    CFRange range;
    if (!value || CFGetTypeID((__bridge CFTypeRef)value)!=AXValueGetTypeID() ||
        !AXValueGetValue((__bridge AXValueRef)value,kAXValueTypeCFRange,&range) ||
        range.location<0 || range.length<=0 || range.length>4096)
      return failure(env,"Select 1 to 4,096 characters in Pages first.");
    auto read=[&]()->NSAttributedString * {
      id ranges=attribute(node,kAXSelectedTextRangesAttribute);
      if (ranges && (![ranges isKindOfClass:NSArray.class] || [ranges count]!=1)) return nil;
      CFTypeRef result=nullptr;
      id current = attribute(node,kAXSelectedTextRangeAttribute);
      CFRange check;
      if (!current || CFGetTypeID((__bridge CFTypeRef)current)!=AXValueGetTypeID() ||
          !AXValueGetValue((__bridge AXValueRef)current,kAXValueTypeCFRange,&check) ||
          range.location!=check.location || range.length!=check.length ||
          AXUIElementCopyParameterizedAttributeValue(node,kAXAttributedStringForRangeParameterizedAttribute,
              (__bridge CFTypeRef)value,&result)!=kAXErrorSuccess || !result) return nil;
      id text=CFBridgingRelease(result);
      return [text isKindOfClass:NSAttributedString.class] && (CFIndex)[text length]==range.length ? text : nil;
    };
    NSAttributedString *prior=read();
    int before=pagesStyle(prior,style);
    auto unchanged=[&]() {
      NSAttributedString *again=read();
      return again && [prior isEqualToAttributedString:again];
    };
    if (before<0 || !valid() || !unchanged() || stoppedAX(gate))
      return failure(env,"Could not confirm one consistent style. No change was made.");
    if (before) return boolean(env,true);
    id bar = attribute(app, kAXMenuBarAttribute);
    id format = pagesMenuChild(bar, @"AXMenuBarItem", @"Format", gate);
    id menu = pagesMenuChild(format, @"AXMenu", nil, gate);
    id font = pagesMenuChild(menu, @"AXMenuItem", @"Font", gate);
    id submenu = pagesMenuChild(font, @"AXMenu", nil, gate);
    NSString *title = style.capitalizedString;
    __attribute__((objc_precise_lifetime)) id button = pagesMenuChild(submenu, @"AXMenuItem", title, gate);
    if (!button) return failure(env, "The Pages Format menu is unavailable. No change was made.");
    AXUIElementRef control = (__bridge AXUIElementRef)button;
    auto available = [&]() {
      pid_t ownerPid = 0;
      CFTypeRef mark = nullptr;
      AXError status = AXUIElementCopyAttributeValue(control, kAXMenuItemMarkCharAttribute, &mark);
      id check = CFBridgingRelease(mark);
      return (status == kAXErrorNoValue || (status == kAXErrorSuccess && [check isEqual:@""])) &&
          AXUIElementGetPid(control, &ownerPid) == kAXErrorSuccess && ownerPid == pid &&
          sameNode(submenu, attribute(control, kAXParentAttribute)) &&
          [attribute(control, kAXTitleAttribute) isEqual:title] &&
          [attribute(control, kAXEnabledAttribute) isEqual:@YES] && advertisesPress(control);
    };
    AXChanges changes(pid,app,node,false);
    napi_value receiver,reply;
    napi_get_undefined(env,&receiver);
    bool granted=false;
    if (!available() || !valid() || !unchanged() || stoppedAX(gate) ||
        napi_call_function(env,receiver,args[2],0,nullptr,&reply)!=napi_ok ||
        napi_get_value_bool(env,reply,&granted)!=napi_ok || !granted)
      return boolean(env,false);
    // After JS rechecks the window pin, validate the live UI and selection
    // again and atomically claim the single action unless cancelled.
    int32_t expected = 1;
    if (!available() || !valid() || !unchanged() ||
        !__atomic_compare_exchange_n(gate, &expected, 2, false, __ATOMIC_SEQ_CST, __ATOMIC_SEQ_CST))
      return boolean(env, false);
    AXUIElementPerformAction(control, kAXPressAction);
    return boolean(env,changes.confirm(.7,[&]() {
      return __atomic_load_n(gate,__ATOMIC_SEQ_CST)==2 && valid();
    },[&]() {
      NSAttributedString *after=read();
      return [prior.string isEqual:after.string] && pagesStyle(after,style)==1 ? AXProof::Text : AXProof::None;
    }));
  }
}
