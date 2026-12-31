// Read-only postconditions for a single input. Run in a disposable worker.
// No labels, selected text or field contents are read for coordinate input.
static bool movedInDirection(id before, id after, int amount) {
  if (![before isKindOfClass:NSNumber.class] || ![after isKindOfClass:NSNumber.class] || !amount)
    return false;
  double a = [before doubleValue], b = [after doubleValue];
  return a >= 0 && a <= 1 && b >= 0 && b <= 1 && (amount > 0 ? b < a : b > a);
}
static bool allSelected(NSDictionary *state) {
  id value = state[@"AXSelectedTextRange"], count = state[@"AXNumberOfCharacters"];
  CFRange range;
  return [count isKindOfClass:NSNumber.class] && [count longLongValue] > 0 && value &&
      CFGetTypeID((__bridge CFTypeRef)value) == AXValueGetTypeID() &&
      AXValueGetValue((__bridge AXValueRef)value, kAXValueTypeCFRange, &range) &&
      !range.location && range.length == [count longLongValue];
}
static id verticalBar(id hit) {
  for (int depth = 0; depth < 12 && isElement(hit); depth++) {
    AXUIElementRef node = (__bridge AXUIElementRef)hit;
    AXUIElementSetMessagingTimeout(node, .035);
    NSDictionary *a = metadata(node);
    if (unsafeNode(a) || [a[@"AXRole"] isEqual:@"AXWindow"]) break;
    if ([a[@"AXRole"] isEqual:@"AXScrollArea"]) {
      id bar = attribute(node, kAXVerticalScrollBarAttribute);
      if (isElement(bar) && [attribute((__bridge AXUIElementRef)bar, kAXRoleAttribute) isEqual:@"AXScrollBar"])
        return bar;
      break;
    }
    hit = attribute(node, kAXParentAttribute);
  }
  return nil;
}
static id pointNode(CGPoint point, NSString *expected) {
  NSString *hit = @"";
  id element = nil;
  NSDictionary *row = pointerWindow(point, hit, &element);
  CGRect frame;
  if (!row || !CGRectMakeWithDictionaryRepresentation(
          (__bridge CFDictionaryRef)row[(__bridge NSString *)kCGWindowBounds], &frame))
    return nil;
  NSString *key = [NSString stringWithFormat:@"%d:%u:%@|%@",
      [row[(__bridge NSString *)kCGWindowOwnerPID] intValue],
      [row[(__bridge NSString *)kCGWindowNumber] unsignedIntValue], NSStringFromRect(frame), hit];
  return [key isEqual:expected] ? element : nil;
}
static napi_value prepareReadback(napi_env env, napi_callback_info info) {
  @autoreleasepool {
    napi_value args[8];
    size_t count = 8, length = 0;
    char action[24], pin[512];
    double x, y;
    int32_t amount, *gate = nullptr;
    napi_typedarray_type kind;
    CGRect area = CGRectInfinite;
    napi_get_cb_info(env, info, &count, args, nullptr, nullptr);
    if (count != 8 ||
        napi_get_value_string_utf8(env, args[0], action, sizeof(action), nullptr) != napi_ok ||
        napi_get_value_double(env, args[1], &x) != napi_ok || !isfinite(x) ||
        napi_get_value_double(env, args[2], &y) != napi_ok || !isfinite(y) ||
        napi_get_value_int32(env, args[3], &amount) != napi_ok ||
        napi_get_value_string_utf8(env, args[4], pin, sizeof(pin), nullptr) != napi_ok ||
        !readArea(env, args[5], area) ||
        napi_get_typedarray_info(env, args[7], &kind, &length, (void **)&gate, nullptr, nullptr) != napi_ok ||
        kind != napi_int32_array || length != 1 || !gate || !AXIsProcessTrusted())
      return boolean(env, false);
    bool select = !strcmp(action, "selectAll"), scroll = !strcmp(action, "scroll");
    if (!select && !scroll && strcmp(action, "click")) return boolean(env, false);
    CGPoint point = CGPointMake(x, y);
    NSString *expected = [NSString stringWithUTF8String:pin];
    // Verify only foreground targets. Unsupported background input remains
    // unverified rather than using the foreground window as a substitute.
    pid_t pid = NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier;
    if (pid <= 0 || pid == getpid()) return boolean(env, false);
    __attribute__((objc_precise_lifetime)) id appObject = CFBridgingRelease(AXUIElementCreateApplication(pid));
    AXUIElementRef app = (__bridge AXUIElementRef)appObject;
    AXUIElementSetMessagingTimeout(app, .045);
    id window = attribute(app, kAXFocusedWindowAttribute);
    if (!isElement(window)) return boolean(env, false);
    auto locate = [&]() -> id {
      if (select) return attribute(app, kAXFocusedUIElementAttribute);
      if (!CGRectContainsPoint(area, point)) return nil;
      id hit = pointNode(point, expected);
      return scroll ? verticalBar(hit) : hit;
    };
    __attribute__((objc_precise_lifetime)) id object = locate();
    if (!isElement(object)) return boolean(env, false);
    AXUIElementRef node = (__bridge AXUIElementRef)object;
    AXUIElementSetMessagingTimeout(node, .045);
    pid_t owner = 0;
    if (AXUIElementGetPid(node, &owner) != kAXErrorSuccess || owner != pid ||
        !sameNode(window, attribute(node, kAXWindowAttribute)))
      return boolean(env, false);
    NSDictionary *initial = metadata(node);
    NSString *role = initial[@"AXRole"];
    if (unsafeNode(initial) || !within(area, boundsOf(initial)) ||
        (select && !fieldRole(role)) || (!select && !scroll && !fieldRole(role) && !buttonRole(role)))
      return boolean(env, false);
    NSArray *keys = @[@"AXFocused", @"AXExpanded", @"AXSelected"];
    if (select) keys = @[@"AXSelectedTextRange", @"AXNumberOfCharacters"];
    else if (scroll) keys = @[@"AXValue"];
    else if ([role isEqual:@"AXCheckBox"] || [role isEqual:@"AXRadioButton"])
      keys = [keys arrayByAddingObject:@"AXValue"];
    NSDictionary *before = batch(node, keys);
    if (!before.count || (select && (!before[@"AXSelectedTextRange"] || allSelected(before))) ||
        stoppedAX(gate)) return boolean(env, false);
    napi_value receiver, reply;
    napi_get_undefined(env, &receiver);
    bool dispatched = false;
    if (napi_call_function(env, receiver, args[6], 0, nullptr, &reply) != napi_ok ||
        napi_get_value_bool(env, reply, &dispatched) != napi_ok || !dispatched)
      return boolean(env, false);
    auto valid = [&]() {
      return __atomic_load_n(gate, __ATOMIC_SEQ_CST) == 1 &&
          [attribute(app, kAXFrontmostAttribute) isEqual:@YES] &&
          sameNode(window, attribute(app, kAXFocusedWindowAttribute)) && sameNode(object, locate());
    };
    AXChanges changes(pid, app, node, !select);
    return boolean(env, changes.confirm(.28, valid, [&]() {
      NSDictionary *now = metadata(node);
      if (unsafeNode(now) || ![role isEqual:now[@"AXRole"]] ||
          !CGRectEqualToRect(boundsOf(initial), boundsOf(now)) ||
          !sameNode(window, attribute(node, kAXWindowAttribute))) return AXProof::None;
      NSDictionary *after = batch(node, keys);
      if (select)
        return allSelected(after) && [before[@"AXNumberOfCharacters"] isEqual:after[@"AXNumberOfCharacters"]]
                   ? AXProof::Text : AXProof::None;
      if (scroll)
        return movedInDirection(before[@"AXValue"], after[@"AXValue"], amount) ? AXProof::Scroll : AXProof::None;
      if (fieldRole(role))
        return [before[@"AXFocused"] isEqual:@NO] && [after[@"AXFocused"] isEqual:@YES] &&
            sameNode(object, attribute(app, kAXFocusedUIElementAttribute)) ? AXProof::Focus : AXProof::None;
      return pressProof(before, after, role, @"", nil);
    }));
  }
}
