// Worker-only read of the pinned, already visible window. No focus change,
// app activation or accessibility warm-up. Only accessible controls are read.
static napi_value observeWindow(napi_env env, napi_callback_info info) {
  @autoreleasepool {
    napi_value argv[3], none;
    napi_get_null(env,&none);
    size_t argc=3, size;
    char identity[512];
    AXSearch q;
    if (!AXIsProcessTrusted() || napi_get_cb_info(env,info,&argc,argv,nullptr,nullptr)!=napi_ok ||
        argc!=3 || !readArea(env,argv[0],q.area) || CGRectIsInfinite(q.area) ||
        napi_get_value_string_utf8(env,argv[1],identity,sizeof(identity),&size)!=napi_ok ||
        !size || size>=sizeof(identity)-1) return none;
    napi_typedarray_type type;
    size_t length;
    if (napi_get_typedarray_info(env,argv[2],&type,&length,(void **)&q.cancelled,nullptr,nullptr)!=napi_ok ||
        type!=napi_int32_array || length!=1 || !q.cancelled) return none;
    NSArray *parts=[[NSString stringWithUTF8String:identity] componentsSeparatedByString:@":"];
    if(parts.count != 3) return none;
    pid_t pid=[parts[0] intValue];
    NSRunningApplication *running=desktopApplication(pid);
    if(!running || running.hidden || running.terminated || running.activationPolicy!=NSApplicationActivationPolicyRegular ||
       pid==NSProcessInfo.processInfo.processIdentifier) return none;
    q.deadline=NSProcessInfo.processInfo.systemUptime+.42;
    q.inspect=true;
    __attribute__((objc_precise_lifetime)) id owner=CFBridgingRelease(AXUIElementCreateApplication(pid));
    AXUIElementRef app=(__bridge AXUIElementRef)owner;
    AXUIElementSetMessagingTimeout(app,.08);
    NSArray *windows=attribute(app,kAXWindowsAttribute);
    if(![windows isKindOfClass:NSArray.class])return none;
    id candidate=nil;
    for(id w in windows){
      if(cancelled(q)||!isElement(w))return none;
      auto attrs=metadata((__bridge AXUIElementRef)w);
      CGRect frame=boundsOf(attrs);
      if(unsafeNode(attrs)||CGRectIsNull(frame)||![NSStringFromRect(CGRectIntegral(frame)) isEqual:parts[2]])continue;
      if(candidate)return none;
      candidate=w;
    }
    if(!candidate || cancelled(q))return none;
    scan((__bridge AXUIElementRef)candidate,q,q.area);
    if(q.incomplete || cancelled(q))return none;
    NSData *data=[NSJSONSerialization dataWithJSONObject:q.matches options:0 error:nil];
    if(!data)return none;
    napi_value out;
    napi_create_string_utf8(env,(const char*)data.bytes,data.length,&out);
    return out;
  }
}
