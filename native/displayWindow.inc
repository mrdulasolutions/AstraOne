// Resolve the frontmost normal window on one physical display in global
// logical points. Do not read titles or trigger an app launch. The identity
// format matches windowAnchor so we can recheck AX focus before input.
static napi_value displayWindow(napi_env env, napi_callback_info info) {
  @autoreleasepool {
    napi_value none;
    napi_get_null(env, &none);
    size_t argc = 1;
    napi_value arg;
    CGRect area = CGRectNull;
    if (!AXIsProcessTrusted() || napi_get_cb_info(env, info, &argc, &arg, nullptr, nullptr) != napi_ok ||
        !argc || !readArea(env, arg, area) || CGRectIsNull(area)) return none;
    NSArray *windows = CFBridgingRelease(CGWindowListCopyWindowInfo(
        kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements, kCGNullWindowID));
    for (NSDictionary *row in windows) {
      pid_t pid = [row[(__bridge NSString *)kCGWindowOwnerPID] intValue];
      if (pid == NSProcessInfo.processInfo.processIdentifier ||
          [row[(__bridge NSString *)kCGWindowLayer] intValue] != 0 ||
          [row[(__bridge NSString *)kCGWindowAlpha] doubleValue] <= 0) continue;
      CGRect frame;
      if (!CGRectMakeWithDictionaryRepresentation(
            (__bridge CFDictionaryRef)row[(__bridge NSString *)kCGWindowBounds], &frame) ||
          CGRectIsEmpty(frame) || !CGRectContainsPoint(area, CGPointMake(CGRectGetMidX(frame),
            CGRectGetMinY(frame) + MIN(26, frame.size.height / 2)))) continue;
      NSRunningApplication *app = [NSRunningApplication runningApplicationWithProcessIdentifier:pid];
      // Cursor companions, floating menu widgets and helper processes can
      // publish layer-zero windows above the actual document.
      if (app && app.activationPolicy != NSApplicationActivationPolicyRegular) continue;
      CGWindowID wid = [row[(__bridge NSString *)kCGWindowNumber] unsignedIntValue];
      if (!wid || app.hidden || !app.bundleIdentifier.length) return none;
      NSString *key = [NSString stringWithFormat:@"%d:%u:%@", pid, wid, NSStringFromRect(CGRectIntegral(frame))];
      napi_value result, identity, bundle;
      napi_create_object(env, &result);
      napi_create_string_utf8(env, key.UTF8String, NAPI_AUTO_LENGTH, &identity);
      napi_create_string_utf8(env, app.bundleIdentifier.UTF8String, NAPI_AUTO_LENGTH, &bundle);
      napi_set_named_property(env, result, "identity", identity);
      napi_set_named_property(env, result, "bundle", bundle);
      return result;
    }
    return none;
  }
}

// Unlike opening a bundle by ID, activating an existing process cannot
// relaunch a closed browser or create the first window of a new app.
static napi_value activateExisting(napi_env env, napi_callback_info info) {
  @autoreleasepool {
    size_t argc = 1, length;
    napi_value arg;
    char buf[256];
    if (napi_get_cb_info(env, info, &argc, &arg, nullptr, nullptr) != napi_ok || !argc ||
        napi_get_value_string_utf8(env, arg, buf, sizeof(buf), &length) != napi_ok ||
        !length || length >= sizeof(buf)-1) return boolean(env, false);
    NSArray *apps = [NSRunningApplication runningApplicationsWithBundleIdentifier:
                      [NSString stringWithUTF8String:buf]];
    NSRunningApplication *app = apps.count == 1 ? apps.firstObject : nil;
    if (!app || app.hidden || app.terminated || app.processIdentifier == NSProcessInfo.processInfo.processIdentifier)
      return boolean(env, false);
    return boolean(env, [app activateWithOptions:0]);
  }
}
