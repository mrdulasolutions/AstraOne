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
  if (AXUIElementCopyAttributeValue(element, name, &value) != kAXErrorSuccess)
    return nil;
  return CFBridgingRelease(value);
}
#include "controls.inc"
#include "displayWindow.inc"
#include "catalog.inc"
#include "observe.inc"
#include "accessCheck.inc"
#include "pointer.inc"
#include "readback.inc"
#include "format.inc"
#include "private.inc"
#include "vision.inc"
#include "speech.inc"

// Worker-only preparation. Never launch, activate, request permission, inspect
// a window or issue input. Only the current foreground bundle is eligible.
static napi_value warmUp(napi_env env, napi_callback_info info) {
  @autoreleasepool {
    napi_value arg;
    size_t argc = 1;
    char target[256] = {};
    napi_get_cb_info(env, info, &argc, &arg, nullptr, nullptr);
    if (!argc || napi_get_value_string_utf8(env, arg, target, sizeof(target), nullptr) != napi_ok ||
        !target[0] || !AXIsProcessTrusted())
      return boolean(env, false);
    NSRunningApplication *front = focusedApplication();
    if (!front || front.processIdentifier == NSProcessInfo.processInfo.processIdentifier ||
        ![front.bundleIdentifier isEqualToString:[NSString stringWithUTF8String:target]] ||
        !(chromium(front.bundleIdentifier) || pages(front.bundleIdentifier)))
      return boolean(env, false);
    AXUIElementRef app = AXUIElementCreateApplication(front.processIdentifier);
    if (!app)
      return boolean(env, false);
    AXUIElementSetMessagingTimeout(app, .12);
    bool ready = prepareAccessibility(app, front, nullptr, true);
    CFRelease(app);
    return boolean(env, ready);
  }
}

// Called only inside a worker after an explicitly approved inspect action.
static napi_value inspect(napi_env env, napi_callback_info info) {
  @autoreleasepool {
    NSRunningApplication *front = focusedApplication();
    if (!AXIsProcessTrusted() || !front ||
        front.processIdentifier == NSProcessInfo.processInfo.processIdentifier) {
      napi_throw_error(env, nullptr, "Allow Accessibility and focus the destination app.");
      return nullptr;
    }
    size_t argc = 2;
    napi_value argv[2];
    napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    char target[256] = {};
    if (argc &&
        (napi_get_value_string_utf8(env, argv[0], target, sizeof(target), nullptr) != napi_ok ||
         (target[0] && ![front.bundleIdentifier isEqualToString:[NSString stringWithUTF8String:target]]))) {
      napi_throw_error(env, nullptr, "The target app lost focus. Inspection stopped.");
      return nullptr;
    }
    AXSearch query;
    query.inspect = true;
    if (argc > 1 && !readArea(env, argv[1], query.area))
      return failure(env, "Invalid display bounds.");
    __attribute__((objc_precise_lifetime)) id appRef =
        CFBridgingRelease(AXUIElementCreateApplication(front.processIdentifier));
    AXUIElementRef app = (__bridge AXUIElementRef)appRef;
    AXUIElementSetMessagingTimeout(app, 0.3);
    prepareAccessibility(app, front);
    id window = attribute(app, kAXFocusedWindowAttribute);
    if (!window) {
      napi_throw_error(env, nullptr, "The focused app has no accessible window.");
      return nullptr;
    }
    query.deadline = NSProcessInfo.processInfo.systemUptime + 4;
    scan((__bridge AXUIElementRef)window, query, query.area);
    if (!sameNode(window, attribute(app, kAXFocusedWindowAttribute)) ||
        ![attribute(app, kAXFrontmostAttribute) isEqual:@YES])
      return failure(env, "Focus changed during inspection.");
    NSMutableArray *nodes = query.matches;
    bool partial = query.incomplete;
    NSData *json = [NSJSONSerialization dataWithJSONObject:@{
      @"app" : front.localizedName ?: @"",
      @"units" : @"screen points",
      @"controls" : nodes,
      @"partial" : @(partial)
    }
                                                   options:0
                                                     error:nil];
    if (!json) {
      napi_throw_error(env, nullptr, "Could not read window controls.");
      return nullptr;
    }
    napi_value out;
    napi_create_string_utf8(env, (const char *)json.bytes, json.length, &out);
    return out;
  }
}
// Place non-pointer action feedback by the target window. Only read geometry
// when already trusted. Never prompt for access or request any text.
static napi_value windowAnchor(napi_env env, napi_callback_info info) {
  @autoreleasepool {
    napi_value none, result, x, y;
    napi_get_null(env, &none);
    if (!AXIsProcessTrusted())
      return none;
    size_t argc = 2;
    napi_value argv[2];
    napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    char target[256] = {};
    if (argc && napi_get_value_string_utf8(env, argv[0], target, sizeof(target), nullptr) != napi_ok)
      return none;
    NSRunningApplication *app = focusedApplication();
    if (target[0]) {
      NSString *bundle = [NSString stringWithUTF8String:target];
      if (![bundle isEqualToString:app.bundleIdentifier])
        app = [NSRunningApplication runningApplicationsWithBundleIdentifier:bundle].firstObject;
    }
    if (!app || app.hidden || app.processIdentifier == NSProcessInfo.processInfo.processIdentifier)
      return none;
    AXUIElementRef ax = AXUIElementCreateApplication(app.processIdentifier);
    AXUIElementSetMessagingTimeout(ax, 0.05);
    id window = attribute(ax, kAXFocusedWindowAttribute);
    CFRelease(ax);
    if (!window)
      return none;
    AXUIElementRef win = (__bridge AXUIElementRef)window;
    AXUIElementSetMessagingTimeout(win, 0.05);
    CGRect frame = boundsOf(batch(win, @[ @"AXPosition", @"AXSize" ]));
    if (CGRectIsNull(frame))
      return none;
    CGPoint pos = frame.origin;
    CGSize size = frame.size;
    napi_create_object(env, &result);
    napi_create_double(env, round(pos.x + size.width / 2), &x);
    napi_create_double(env, round(pos.y + MIN(26, size.height / 2)), &y);
    napi_set_named_property(env, result, "x", x);
    napi_set_named_property(env, result, "y", y);
    // A short follow-up needs an exact window, not just the previous app.
    // Match AX geometry to a single on-screen window. Refuse stacked twins.
    bool pin = false;
    if (argc == 2 && napi_get_value_bool(env, argv[1], &pin) == napi_ok && pin) {
      CGWindowID match = kCGNullWindowID;
      NSArray *windows = CFBridgingRelease(CGWindowListCopyWindowInfo(
          kCGWindowListOptionOnScreenOnly, kCGNullWindowID));
      for (NSDictionary *row in windows) {
        if ([row[(__bridge NSString *)kCGWindowOwnerPID] intValue] != app.processIdentifier ||
            [row[(__bridge NSString *)kCGWindowLayer] intValue] != 0)
          continue;
        CGRect bounds;
        if (!CGRectMakeWithDictionaryRepresentation(
                (__bridge CFDictionaryRef)row[(__bridge NSString *)kCGWindowBounds], &bounds) ||
            !CGRectEqualToRect(CGRectIntegral(frame), CGRectIntegral(bounds)))
          continue;
        if (match != kCGNullWindowID) return none;
        match = [row[(__bridge NSString *)kCGWindowNumber] unsignedIntValue];
      }
      if (!match) return none;
      NSString *identity = [NSString stringWithFormat:@"%d:%u:%@", app.processIdentifier, match,
                            NSStringFromRect(CGRectIntegral(frame))];
      napi_value key;
      napi_create_string_utf8(env, identity.UTF8String, NAPI_AUTO_LENGTH, &key);
      napi_set_named_property(env, result, "identity", key);
    }
    return result;
  }
}

// Read only the bundle ID, never the front window title or its contents.
static napi_value frontBundle(napi_env env, napi_callback_info) {
  @autoreleasepool {
    NSString *identifier = focusedApplication().bundleIdentifier;
    napi_value out;
    napi_create_string_utf8(env, (identifier ?: @"").UTF8String, NAPI_AUTO_LENGTH, &out);
    return out;
  }
}

static napi_value init(napi_env env, napi_value exports) {
  napi_property_descriptor methods[] = {{"screenAllowed", 0, screenAllowed, 0, 0, 0, napi_default, 0},
                                        {"requestScreen", 0, requestScreen, 0, 0, 0, napi_default, 0},
                                        {"voiceAccess", 0, voiceAccess, 0, 0, 0, napi_default, 0},
                                        {"requestVoiceAccess", 0, requestVoiceAccess, 0, 0, 0, napi_default, 0},
                                        {"speechVoices", 0, speechVoices, 0, 0, 0, napi_default, 0},
                                        {"speechPlay", 0, speechPlay, 0, 0, 0, napi_default, 0},
                                        {"speechState", 0, speechState, 0, 0, 0, napi_default, 0},
                                        {"speechStop", 0, speechStop, 0, 0, 0, napi_default, 0},
                                        {"canPost", 0, canPost, 0, 0, 0, napi_default, 0},
                                        {"requestPost", 0, requestPost, 0, 0, 0, napi_default, 0},
                                        {"checkOwnButton", 0, checkOwnButton, 0, 0, 0, napi_default, 0},
                                        {"startPrivate", 0, startPrivate, 0, 0, 0, napi_default, 0},
                                        {"pollPrivate", 0, pollPrivate, 0, 0, 0, napi_default, 0},
                                        {"stopPrivate", 0, stopPrivate, 0, 0, 0, napi_default, 0},
                                        {"prepareReadback", 0, prepareReadback, 0, 0, 0, napi_default, 0},
                                        {"formatSelection", 0, formatSelection, 0, 0, 0, napi_default, 0},
                                        {"pointerEvent", 0, pointerEvent, 0, 0, 0, napi_default, 0},
                                        {"windowAnchor", 0, windowAnchor, 0, 0, 0, napi_default, 0},
                                        {"displayWindow", 0, displayWindow, 0, 0, 0, napi_default, 0},
                                        {"activateExisting", 0, activateExisting, 0, 0, 0, napi_default, 0},
                                        {"frontBundle", 0, frontBundle, 0, 0, 0, napi_default, 0},
                                        {"installedApps", 0, installedApps, 0, 0, 0, napi_default, 0},
                                        {"runningApps", 0, runningApps, 0, 0, 0, napi_default, 0},
                                        {"bundleInfo", 0, bundleInfo, 0, 0, 0, napi_default, 0},
                                        {"observeWindow", 0, observeWindow, 0, 0, 0, napi_default, 0},
                                        {"readVision", 0, readVision, 0, 0, 0, napi_default, 0},
                                        {"warmUp", 0, warmUp, 0, 0, 0, napi_default, 0},
                                        {"control", 0, control, 0, 0, 0, napi_default, 0},
                                        {"inspect", 0, inspect, 0, 0, 0, napi_default, 0}};
  napi_define_properties(env, exports, sizeof(methods) / sizeof(methods[0]), methods);
  return exports;
}
NAPI_MODULE(astra_access, init)
