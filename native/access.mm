// In-process macOS access checks share AstraOne's signing identity. Never send
// a test keystroke or read another app's contents during permission setup.
#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#include <node_api.h>

static napi_value boolean(napi_env env, bool value) {
  napi_value result;
  napi_get_boolean(env, value, &result);
  return result;
}
static napi_value screenAllowed(napi_env env, napi_callback_info) {
  return boolean(env, CGPreflightScreenCaptureAccess());
}
static napi_value requestScreen(napi_env env, napi_callback_info) {
  // Registration can block on a system dialog. The UI observes the grant via
  // preflight and must stay responsive while the dialog is open.
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
    CGRequestScreenCaptureAccess();
  });
  return boolean(env, true);
}
static napi_value canPost(napi_env env, napi_callback_info) {
  return boolean(env, CGPreflightPostEventAccess());
}

static napi_value requestPost(napi_env env, napi_callback_info) {
  return boolean(env, CGRequestPostEventAccess());
}

static id attribute(AXUIElementRef element, CFStringRef name) {
  CFTypeRef value = nullptr;
  if (AXUIElementCopyAttributeValue(element, name, &value) != kAXErrorSuccess) return nil;
  return CFBridgingRelease(value);
}
#include "controls.inc"
#include "pointer.inc"
static void walk(AXUIElementRef element, int depth, int &budget, double deadline, NSMutableArray *nodes, bool browser, bool &partial) {
  if (depth>maxControlDepth || --budget<0 || NSProcessInfo.processInfo.systemUptime>deadline) { partial=true; return; }
  AXUIElementSetMessagingTimeout(element, 0.15);
  NSString *role = attribute(element, kAXRoleAttribute);
  if (!role || [role isEqual:@"AXSecureTextField"]) return;
  if (fieldRole(role) || buttonRole(role)) {
    if(secure(element) || (browser && clippedWebControl(element))) return;
    NSString *label = controlLabel(element);
    if (![label isKindOfClass:NSString.class]) label = @"";
    id p=attribute(element,kAXPositionAttribute), s=attribute(element,kAXSizeAttribute);
    CGPoint point; CGSize size;
    if (p && s && CFGetTypeID((__bridge CFTypeRef)p)==AXValueGetTypeID() &&
        CFGetTypeID((__bridge CFTypeRef)s)==AXValueGetTypeID() &&
        AXValueGetValue((__bridge AXValueRef)p,kAXValueTypeCGPoint,&point) &&
        AXValueGetValue((__bridge AXValueRef)s,kAXValueTypeCGSize,&size)) {
      NSMutableDictionary *entry = [@{@"role":role,@"label":[label substringToIndex:MIN(100,label.length)],
        @"position":@[@(point.x),@(point.y)],@"size":@[@(size.width),@(size.height)]} mutableCopy];
      // Only expose boolean control state, never text or field values.
      for (NSString *key in @[@"Enabled", @"Expanded", @"Selected"]) {
        id state=attribute(element,(__bridge CFStringRef)[@"AX" stringByAppendingString:key]);
        if ([state isKindOfClass:NSNumber.class]) entry[key.lowercaseString]=@([state boolValue]);
      }
      [nodes addObject:entry];
    }
  }
  if(fieldRole(role))return;
  NSArray *children = attribute(element,kAXChildrenAttribute);
  for (id child in children) {
    if(budget<=0 || NSProcessInfo.processInfo.systemUptime>deadline){partial=true;break;}
    walk((__bridge AXUIElementRef)child, depth+1, budget, deadline, nodes,browser,partial);
  }
}

// Called only inside a worker after an explicitly approved inspect action.
static napi_value inspect(napi_env env,napi_callback_info info) {
  @autoreleasepool {
    NSRunningApplication *front = NSWorkspace.sharedWorkspace.frontmostApplication;
    if(!AXIsProcessTrusted() || !front || front.processIdentifier==NSProcessInfo.processInfo.processIdentifier){
      napi_throw_error(env,nullptr,"Allow Accessibility and focus the destination app.");
      return nullptr;
    }
    size_t argc = 1;
    napi_value argv[1];
    napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    char target[256] = {};
    if (argc && (napi_get_value_string_utf8(env, argv[0], target, sizeof(target), nullptr) != napi_ok ||
        (target[0] && ![front.bundleIdentifier isEqualToString:[NSString stringWithUTF8String:target]]))) {
      napi_throw_error(env, nullptr, "The target app lost focus. Inspection stopped.");
      return nullptr;
    }
    AXUIElementRef app=AXUIElementCreateApplication(front.processIdentifier);
    AXUIElementSetMessagingTimeout(app,0.3);
    prepareAccessibility(app,front.bundleIdentifier);
    id window=attribute(app,kAXFocusedWindowAttribute);
    CFRelease(app);
    if(!window) {
      napi_throw_error(env,nullptr,"The focused app has no accessible window.");
      return nullptr;
    }
    int budget=maxControlNodes;
    bool partial=false;
    NSMutableArray *nodes=[NSMutableArray array];
    walk((__bridge AXUIElementRef)window,0,budget,NSProcessInfo.processInfo.systemUptime+4,nodes,chromium(front.bundleIdentifier),partial);
    NSData *json=[NSJSONSerialization dataWithJSONObject:@{@"app":front.localizedName?:@"",@"units":@"screen points",@"controls":nodes,@"partial":@(partial)} options:0 error:nil];
    if(!json){napi_throw_error(env,nullptr,"Could not read window controls.");return nullptr;}
    napi_value out;
    napi_create_string_utf8(env,(const char*)json.bytes,json.length,&out);
    return out;
  }
}
// Place non-pointer action feedback by the target window. Only read geometry
// when already trusted. Never prompt for access or request any text.
static napi_value windowAnchor(napi_env env, napi_callback_info info) {
  @autoreleasepool {
    napi_value none, result, x, y;
    napi_get_null(env, &none);
    if (!AXIsProcessTrusted()) return none;
    size_t argc=1;
    napi_value argv[1];
    napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    char target[256]={};
    if (argc && napi_get_value_string_utf8(env, argv[0], target, sizeof(target), nullptr)!=napi_ok) return none;
    NSRunningApplication *app=NSWorkspace.sharedWorkspace.frontmostApplication;
    if (target[0]) {
      NSString *bundle=[NSString stringWithUTF8String:target];
      if (![bundle isEqualToString:app.bundleIdentifier])
        app=[NSRunningApplication runningApplicationsWithBundleIdentifier:bundle].firstObject;
    }
    if (!app || app.hidden || app.processIdentifier==NSProcessInfo.processInfo.processIdentifier) return none;
    AXUIElementRef ax=AXUIElementCreateApplication(app.processIdentifier);
    AXUIElementSetMessagingTimeout(ax,0.05);
    id window=attribute(ax,kAXFocusedWindowAttribute);
    CFRelease(ax);
    if (!window) return none;
    AXUIElementRef win=(__bridge AXUIElementRef)window;
    AXUIElementSetMessagingTimeout(win,0.05);
    id p=attribute(win,kAXPositionAttribute), s=attribute(win,kAXSizeAttribute);
    CGPoint pos;
    CGSize size;
    if (!p || !s || CFGetTypeID((__bridge CFTypeRef)p)!=AXValueGetTypeID() ||
        CFGetTypeID((__bridge CFTypeRef)s)!=AXValueGetTypeID() ||
        !AXValueGetValue((__bridge AXValueRef)p,kAXValueTypeCGPoint,&pos) ||
        !AXValueGetValue((__bridge AXValueRef)s,kAXValueTypeCGSize,&size) ||
        size.width<1 || size.height<1) return none;
    napi_create_object(env,&result);
    napi_create_double(env,round(pos.x + size.width/2),&x);
    napi_create_double(env,round(pos.y + MIN(26,size.height/2)),&y);
    napi_set_named_property(env,result,"x",x);
    napi_set_named_property(env,result,"y",y);
    return result;
  }
}

// Read only the bundle ID, never the front window title or its contents.
static napi_value frontBundle(napi_env env, napi_callback_info) {
  @autoreleasepool {
    NSString *identifier = NSWorkspace.sharedWorkspace.frontmostApplication.bundleIdentifier;
    napi_value out;
    napi_create_string_utf8(env, (identifier ?: @"").UTF8String, NAPI_AUTO_LENGTH, &out);
    return out;
  }
}

static napi_value init(napi_env env,napi_value exports) {
  napi_property_descriptor methods[]={
    {"screenAllowed",0,screenAllowed,0,0,0,napi_default,0},
    {"requestScreen",0,requestScreen,0,0,0,napi_default,0},
    {"canPost",0,canPost,0,0,0,napi_default,0},
    {"requestPost",0,requestPost,0,0,0,napi_default,0},
    {"pointerEvent",0,pointerEvent,0,0,0,napi_default,0},
    {"windowAnchor",0,windowAnchor,0,0,0,napi_default,0},
    {"frontBundle",0,frontBundle,0,0,0,napi_default,0},
    {"installedApps",0,installedApps,0,0,0,napi_default,0},
    {"control",0,control,0,0,0,napi_default,0},
    {"inspect",0,inspect,0,0,0,napi_default,0}
  };
  napi_define_properties(env,exports,sizeof(methods)/sizeof(methods[0]),methods);
  return exports;
}
NAPI_MODULE(astra_access,init)
