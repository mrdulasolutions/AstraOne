#include <dlfcn.h>
// Process-directed events require both the Quartz global point and the
// top-left point in the recipient window. Resolve the optional macOS SPI at
// runtime. Without it an app may receive (-1,-1), so fail closed.
using SetWindowPoint = void (*)(CGEventRef, CGPoint);
static SetWindowPoint setWindowPoint =
    reinterpret_cast<SetWindowPoint>(dlsym(RTLD_DEFAULT, "CGEventSetWindowLocation"));

// Browser hit-testing is asynchronous. A generic AXWebArea or static-text
// child may precede the actual button. Compare concrete actionable targets
// only, without relying on AX proxy identities or reading text and values.
static NSString *pointerHit(NSDictionary *a) {
  NSString *role = a[@"AXRole"];
  CGRect rect = boundsOf(a);
  if (CGRectIsNull(rect) || !(buttonRole(role) || fieldRole(role))) return @"";
  return [role stringByAppendingString:NSStringFromRect(rect)];
}
static bool samePointerTarget(NSString *prior, NSString *pin, NSString *hit) {
  NSArray *parts = [prior componentsSeparatedByString:@"|"];
  if (parts.count != 2 || ![parts.firstObject isEqual:pin]) return false;
  NSString *previousHit = parts.lastObject;
  return !hit.length || !previousHit.length || [hit isEqual:previousHit];
}

// Resolve a point in Quartz global logical coordinates. An action may animate for
// several hundred ms before delivery. Pin both the owner and window geometry
// and compare them again at delivery. Never redirect to the hardware cursor.
static NSDictionary *pointerWindow(CGPoint point, NSString *__strong &hit, id __strong *observed = nullptr) {
  // Hit-test through transparent overlays, including the non-interactive Astra cursor.
  AXUIElementRef system = AXUIElementCreateSystemWide(), element = nullptr;
  AXUIElementSetMessagingTimeout(system, 0.12);
  pid_t owner = 0;
  if (AXUIElementCopyElementAtPosition(system, point.x, point.y, &element) == kAXErrorSuccess && element) {
    // Pin the hit as well as the window. A web page can reflow behind the
    // cursor while the animation is in flight. Do not read text or values.
    AXUIElementSetMessagingTimeout(element, 0.06);
    NSDictionary *a = metadata(element);
    if (!unsafeNode(a) && ![a[@"AXEnabled"] isEqual:@NO]) {
      CGRect rect = boundsOf(a);
      if (CGRectIsNull(rect) || CGRectContainsPoint(rect, point)) {
        hit = pointerHit(a);
        if (observed) *observed = (__bridge id)element;
        AXUIElementGetPid(element, &owner);
      }
    }
    CFRelease(element);
  }
  CFRelease(system);
  if (owner <= 0 || owner == getpid()) return nil;
  NSArray *windows = CFBridgingRelease(CGWindowListCopyWindowInfo(
      kCGWindowListOptionOnScreenOnly, kCGNullWindowID));
  for (NSDictionary *row in windows) {
    pid_t pid = [row[(__bridge NSString *)kCGWindowOwnerPID] intValue];
    // The non-interactive action overlay belongs to us. JS separately
    // rejects any point covered by our interactive menu.
    if (pid != owner || [row[(__bridge NSString *)kCGWindowAlpha] doubleValue] <= 0)
      continue;
    CGRect bounds;
    if (!CGRectMakeWithDictionaryRepresentation(
            (__bridge CFDictionaryRef)row[(__bridge NSString *)kCGWindowBounds], &bounds) ||
        !CGRectContainsPoint(bounds, point))
      continue;
    if (pid <= 0 || CGRectIsEmpty(bounds))
      return nil;
    return row;
  }
  return nil;
}

static napi_value pointerEvent(napi_env env, napi_callback_info info) {
  @autoreleasepool {
    napi_value argv[5];
    size_t argc = 5;
    napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    double x, y;
    if (argc < 2 || napi_get_value_double(env, argv[0], &x) != napi_ok ||
        napi_get_value_double(env, argv[1], &y) != napi_ok || !isfinite(x) || !isfinite(y))
      return failure(env, "Invalid cursor position.");
    CGPoint point = CGPointMake(x, y);
    NSString *hit = @"";
    NSDictionary *window = pointerWindow(point, hit);
    if (!window)
      return failure(env, "Could not identify the target window. No input was sent.");
    pid_t pid = [window[(__bridge NSString *)kCGWindowOwnerPID] intValue];
    CGWindowID wid = [window[(__bridge NSString *)kCGWindowNumber] unsignedIntValue];
    if (!wid) return failure(env, "No target window. No input was sent.");
    CGRect rect;
    if (!CGRectMakeWithDictionaryRepresentation(
            (__bridge CFDictionaryRef)window[(__bridge NSString *)kCGWindowBounds], &rect))
      return failure(env, "The target has no bounds.");
    NSString *pin = [NSString stringWithFormat:@"%d:%u:%@", pid, wid, NSStringFromRect(rect)];
    NSString *key = [pin stringByAppendingFormat:@"|%@", hit];
    if (argc == 2) {
      napi_value out;
      napi_create_string_utf8(env, key.UTF8String, NAPI_AUTO_LENGTH, &out);
      return out;
    }
    char expected[512], action[32];
    int32_t amount;
    if (argc != 5 || napi_get_value_string_utf8(env, argv[2], expected, sizeof(expected), nullptr) != napi_ok ||
        napi_get_value_string_utf8(env, argv[3], action, sizeof(action), nullptr) != napi_ok ||
        napi_get_value_int32(env, argv[4], &amount) != napi_ok)
      return failure(env, "Invalid pointer arguments.");
    NSString *prior = [NSString stringWithUTF8String:expected];
    if (!samePointerTarget(prior, pin, hit))
      return failure(env, "The target element or window changed. No input was sent.");
    if (!setWindowPoint) return failure(env, "Independent clicks unavailable on this macOS version. Use a named control.");
    if (!CGPreflightPostEventAccess())
      return failure(env, "Allow Accessibility to use the Astra cursor.");
    const bool scroll = !strcmp(action, "scroll"), move = !strcmp(action, "move"),
               right = !strcmp(action, "rightClick"), twice = !strcmp(action, "doubleClick");
    if ((scroll && (!amount || amount < -20 || amount > 20)) ||
        (!scroll && !move && !right && !twice && strcmp(action, "click")))
      return failure(env, "Invalid pointer action.");

    // Allocate the entire gesture before sending a down event. Process-directed
    // events carry their own point, even when the real cursor is on another screen.
    NSPoint local = NSMakePoint(x - rect.origin.x, CGRectGetMaxY(rect) - y);
    CGEventRef events[4] = {};
    int count = scroll || move ? 1 : twice ? 4 : 2;
    for (int i = 0; i < count; ++i) {
      const bool down = !(i % 2);
      CGEventType type = move ? kCGEventMouseMoved :
          right ? (down ? kCGEventRightMouseDown : kCGEventRightMouseUp) :
                  (down ? kCGEventLeftMouseDown : kCGEventLeftMouseUp);
      CGEventRef event;
      if (scroll) event = CGEventCreateScrollWheelEvent(nullptr, kCGScrollEventUnitLine, 1, amount);
      else {
        NSEvent *mouse = [NSEvent mouseEventWithType:(NSEventType)type location:local modifierFlags:0
            timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:wid context:nil
            eventNumber:1+i/2 clickCount:move ? 0 : 1+i/2 pressure:down ? 1 : 0];
        event = mouse.CGEvent ? CGEventCreateCopy(mouse.CGEvent) : nullptr;
      }
      events[i] = event;
      if (!event) {
        for (int j = 0; j < i; ++j) CFRelease(events[j]);
        return failure(env, "Could not prepare pointer input.");
      }
      CGEventSetFlags(event, 0);
      // A wheel event has no NSEvent mouse initializer. Set the same window
      // number field that AppKit populates for mouse buttons.
      if (scroll) CGEventSetIntegerValueField(event, (CGEventField)51, wid);
      CGEventSetLocation(event, point);
      setWindowPoint(event, CGPointMake(x - rect.origin.x, y - rect.origin.y));
      CGEventSetIntegerValueField(event, kCGMouseEventWindowUnderMousePointer, wid);
      CGEventSetIntegerValueField(event, kCGMouseEventWindowUnderMousePointerThatCanHandleThisEvent, wid);
      if (!scroll && !move) {
        CGEventSetIntegerValueField(event, kCGMouseEventClickState, i / 2 + 1);
        CGEventSetDoubleValueField(event, kCGMouseEventPressure, down ? 1 : 0);
        if (!down)
          CGEventSetIntegerValueField(event, kCGMouseEventNumber,
              CGEventGetIntegerValueField(events[i - 1], kCGMouseEventNumber));
      }
    }
    for (int i = 0; i < count; ++i) {
      if (i == 2) usleep(25000);
      CGEventPostToPid(pid, events[i]);
      CFRelease(events[i]);
    }
    return boolean(env, true);
  }
}
