// The optional Settings check can address only the application's own
// single-use diagnostic window. Never inspect or send input to another PID.
static bool ownsCheckTarget(id value) {
  if (!isElement(value)) return false;
  pid_t pid = 0;
  return AXUIElementGetPid((__bridge AXUIElementRef)value, &pid) == kAXErrorSuccess && pid == getpid();
}
static bool checkTitle(NSString *title) {
  return title.length == 46 && [title hasPrefix:@"AstraOne test "] &&
      [[title substringFromIndex:14] rangeOfCharacterFromSet:
          [[NSCharacterSet characterSetWithCharactersInString:@"0123456789abcdef"] invertedSet]].location == NSNotFound;
}
static napi_value checkOwnButton(napi_env env, napi_callback_info info) {
  @autoreleasepool {
    size_t count = 2, length = 0;
    napi_value args[2];
    char name[64];
    int32_t *flag = nullptr;
    napi_typedarray_type kind;
    napi_get_cb_info(env, info, &count, args, nullptr, nullptr);
    if (count != 2 || napi_get_value_string_utf8(env,args[0],name,sizeof(name),&length) != napi_ok ||
        length != 46 || napi_get_typedarray_info(env,args[1],&kind,&length,(void **)&flag,nullptr,nullptr) != napi_ok ||
        kind != napi_int32_array || length != 1 || !flag || stoppedAX(flag) || !AXIsProcessTrusted())
      return boolean(env, false);
    NSString *title = [NSString stringWithUTF8String:name];
    if (!checkTitle(title)) return boolean(env, false);
    __attribute__((objc_precise_lifetime)) id handle = CFBridgingRelease(AXUIElementCreateApplication(getpid()));
    AXUIElementRef app = (__bridge AXUIElementRef)handle;
    AXUIElementSetMessagingTimeout(app, .08);
    const double end = NSProcessInfo.processInfo.systemUptime + 2.4;
    // Chromium publishes its tree asynchronously. Retry reads only.
    while (!stoppedAX(flag) && NSProcessInfo.processInfo.systemUptime < end) {
      @autoreleasepool {
        id windows = attribute(app, kAXWindowsAttribute);
        if (![windows isKindOfClass:NSArray.class]) return boolean(env, false);
        for (id window in windows) {
          if (stoppedAX(flag)) return boolean(env, false);
          if (!ownsCheckTarget(window)) continue;
          AXUIElementRef root = (__bridge AXUIElementRef)window;
          AXUIElementSetMessagingTimeout(root, .08);
          if (![attribute(root, kAXTitleAttribute) isEqual:title]) continue;
          AXSearch probe;
          probe.label = @"Astra test button";
          probe.webOnly = true;
          probe.cancelled = flag;
          probe.deadline = end;
          scan(root, probe, probe.area);
          if (probe.incomplete || probe.matches.count != 1) break;
          id target = probe.matches.firstObject;
          if (!ownsCheckTarget(target)) return boolean(env, false);
          AXUIElementRef button = (__bridge AXUIElementRef)target;
          auto valid = [&](){
            return !stoppedAX(flag) && [attribute(root,kAXTitleAttribute) isEqual:title] &&
                sameNode(window, attribute(button,kAXWindowAttribute)) && unchanged(button,probe);
          };
          if (![attribute(button,kAXRoleAttribute) isEqual:@"AXButton"] ||
              !advertisesPress(button) || !valid() || stoppedAX(flag))
            return boolean(env, false);
          AXError status = AXUIElementPerformAction(button, kAXPressAction);
          // The main process separately verifies the transition and exact
          // click count from the controlled page. Never repeat the action.
          return boolean(env, status == kAXErrorSuccess || status == kAXErrorCannotComplete);
        }
      }
      [NSThread sleepForTimeInterval:.06];
    }
    return boolean(env, false);
  }
}
