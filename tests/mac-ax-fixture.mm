// Synthetic AX trees only. Never create an application, access a display,
// register a real Accessibility observer, or post an input event.
#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#include <cassert>
#include <node_api.h>

static int batches, values, registrations, removals;
static NSMapTable *parents;
static napi_value boolean(napi_env, bool) { return nullptr; }
static id attribute(AXUIElementRef ref, CFStringRef key) {
  NSDictionary *node = (__bridge NSDictionary *)ref;
  if (CFEqual(key, kAXParentAttribute))
    return [parents objectForKey:node];
  if (CFEqual(key, kAXValueAttribute))
    ++values;
  return node[(__bridge NSString *)key];
}
static AXError readBatch(AXUIElementRef ref, CFArrayRef keys, int, CFArrayRef *out) {
  ++batches;
  NSMutableArray *items = [NSMutableArray array];
  for (NSString *key in (__bridge NSArray *)keys) {
    id value = attribute(ref, (__bridge CFStringRef)key);
    if (!value) {
      AXError err = kAXErrorAttributeUnsupported;
      value = CFBridgingRelease(AXValueCreate(kAXValueTypeAXError, &err));
    }
    [items addObject:value];
  }
  *out = (__bridge_retained CFArrayRef)items;
  return kAXErrorSuccess;
}
static AXError makeObserver(pid_t pid, AXObserverCallback, AXObserverRef *out) {
  if (!pid)
    return kAXErrorFailure;
  CFRunLoopSourceContext context = {};
  *out = (AXObserverRef)CFRunLoopSourceCreate(nullptr, 0, &context);
  return kAXErrorSuccess;
}
#define AXUIElementGetTypeID CFDictionaryGetTypeID
#define AXUIElementSetMessagingTimeout(node, seconds) ((void)0)
#define AXUIElementCopyMultipleAttributeValues readBatch
#define AXObserverCreate makeObserver
#define AXObserverAddNotification(obs, node, event, ctx) (++registrations, kAXErrorSuccess)
#define AXObserverRemoveNotification(obs, node, event) ((void)++removals)
#define AXObserverGetRunLoopSource(observer) ((CFRunLoopSourceRef)observer)
#include "../native/controls.inc"
#include "../native/pointer.inc"

static NSMutableDictionary *item(NSString *role, NSString *title, CGRect frame, NSArray *children = @[]) {
  NSMutableDictionary *node = [@{
    @"AXRole" : role,
    @"AXTitle" : title,
    @"AXChildren" : children,
    @"AXPosition" : CFBridgingRelease(AXValueCreate(kAXValueTypeCGPoint, &frame.origin)),
    @"AXSize" : CFBridgingRelease(AXValueCreate(kAXValueTypeCGSize, &frame.size))
  } mutableCopy];
  for (id child in children)
    [parents setObject:node forKey:child];
  return node;
}
int main() {
  @autoreleasepool {
    parents = [NSMapTable mapTableWithKeyOptions:NSPointerFunctionsObjectPointerPersonality
                                    valueOptions:NSPointerFunctionsWeakMemory];
    CGRect view = CGRectMake(0, 0, 800, 700), box = CGRectMake(20, 100, 100, 30);
    auto button = item(@"AXButton", @"Show  more…", box);
    NSString *firstHit = pointerHit(button);
    NSString *token = [@"window|" stringByAppendingString:firstHit];
    assert(firstHit.length);
    assert(samePointerTarget(@"window|", @"window", firstHit));
    assert(samePointerTarget(token, @"window", pointerHit(item(@"AXWebArea", @"", view))));
    assert(samePointerTarget(token, @"window", firstHit));
    assert(!samePointerTarget(token, @"other-window", firstHit));
    assert(!samePointerTarget(token, @"window", pointerHit(item(@"AXTextField", @"", box))));
    assert(!samePointerTarget(token, @"window", pointerHit(item(@"AXButton", @"", view))));
    // A toolbar alias and a web glyph are not interchangeable. Prefer
    // the visible plus, recheck its exact label and preserve duplicate choices.
    auto tab = item(@"AXButton", @"New Tab", box);
    auto add = item(@"AXButton", @"Add", box);
    auto glyph = item(@"AXButton", @"+", box);
    auto page = item(@"AXWebArea", @"", view, @[ add, glyph ]);
    auto iconWindow = item(@"AXWindow", @"", view, @[ tab, page ]);
    auto plus = [&](bool webOnly) {
      AXSearch q;
      q.label = @"plus";
      q.plus = plusRequest(q.label);
      q.options = [NSMutableArray array];
      q.browser = true;
      q.webOnly = webOnly;
      scan((__bridge AXUIElementRef)iconWindow, q, view);
      assert(!q.incomplete && q.options.count == q.matches.count);
      return q;
    };
    auto symbol = plus(false);
    assert(symbol.matches.count == 1 && symbol.matches.firstObject == glyph);
    assert(unchanged((__bridge AXUIElementRef)glyph, symbol));
    glyph[@"AXTitle"] = @"Add";
    assert(!unchanged((__bridge AXUIElementRef)glyph, symbol));
    assert(plus(false).matches.count == 3);
    assert(plus(true).matches.count == 2);
    glyph[@"AXTitle"] = @"Add to cart";
    assert(plus(true).matches.count == 1 && plus(true).matches.firstObject == add);
    glyph[@"AXTitle"] = @"";
    glyph[@"AXIdentifier"] = @"plus.circle.fill";
    assert(plus(true).matches.firstObject == glyph);
    auto heading = item(@"AXHeading", @"Recent results", CGRectMake(20, 60, 140, 24));
    auto hidden = item(@"AXGroup", @"", box, @[ item(@"AXButton", @"Show more", box) ]);
    hidden[@"AXHidden"] = @YES;
    auto field = item(@"AXTextField", @"", box);
    field[@"AXPlaceholderValue"] = @"Project name:";
    field[@"AXValue"] = @"not shared";
    auto secure = item(@"AXTextField", @"Project name", box);
    secure[@"AXSubrole"] = @"AXSecureTextField";
    secure[@"AXValue"] = @"private";
    auto protectedGroup = item(@"AXGroup", @"", box, @[ item(@"AXButton", @"private", box) ]);
    protectedGroup[@"AXProtectedContent"] = @YES;
    auto group = item(@"AXGroup", @"Projects", box, @[ field, secure, protectedGroup ]);
    auto icon = item(@"AXButton", @"", box);
    icon[@"AXHelp"] = @"Start search";
    auto web = item(@"AXWebArea", @"News", CGRectMake(0, 50, 800, 500), @[
      heading, button, group, icon, hidden, item(@"AXButton", @"Show more", CGRectMake(60, 600, 40, 30)),
      item(@"AXButton", @"Show more", CGRectMake(60, 80, 40, 1)),
      item(@"AXButton", @"Show more", CGRectMake(650, 90, 100, 20))
    ]);
    auto root = item(@"AXWindow", @"", view, @[ item(@"AXButton", @"Show more", box), web ]);
    auto lookup = [&](NSString *name, bool onlyPage, NSString *context, bool fields = false) {
      AXSearch q;
      q.label = name;
      q.context = context;
      q.fields = fields;
      q.webOnly = onlyPage;
      q.inspect = !name.length;
      q.area = CGRectMake(0, 0, 600, 700);
      scan((__bridge AXUIElementRef)root, q, q.area);
      assert(!q.incomplete);
      return q;
    };
    auto inspection = lookup(@"", false, @"");
    assert(inspection.matches.count == 4);
    assert([inspection.matches[1][@"web"] isEqual:@YES]);
    assert([inspection.matches[1][@"context"] isEqual:@"Recent results"]);
    assert([inspection.matches[2][@"context"] isEqual:@"Projects"]);
    assert([inspection.matches[3][@"label"] isEqual:@"Start search"]);
    assert(![inspection.matches.description containsString:@"private"]);
    assert(![inspection.matches.description containsString:@"not shared"]);
    assert(lookup(@"Show more", false, @"").matches.count == 2);
    assert(lookup(@"show more", true, @"").matches.count == 1);
    assert(lookup(@"Show", true, @"").matches.count == 0);
    assert(lookup(@"Start search", true, @"Recent results").matches.count == 0);
    auto q = lookup(@"SHOW more", false, @"Recent results");
    assert(q.matches.count == 1 && q.matches.firstObject == button);
    auto target = (__bridge AXUIElementRef)button;
    assert(unchanged(target, q));
    heading[@"AXTitle"] = @"Different";
    assert(!unchanged(target, q));
    auto f = lookup(@"Project name", true, @"projects", true);
    assert(f.matches.count == 1 && f.matches.firstObject == field);
    assert(unchanged((__bridge AXUIElementRef)field, f));
    field[@"AXEnabled"] = @NO;
    assert(!unchanged((__bridge AXUIElementRef)field, f));
    AXSearch partial;
    partial.remaining = 2;
    scan((__bridge AXUIElementRef)root, partial, view);
    assert(partial.incomplete);
    assert(batches > 0 && values == 0);
    auto caption = item(@"AXStaticText", @"", box);
    caption[@"AXValue"] = @"More results";
    auto header = item(@"AXHeading", @"", box, @[ caption ]);
    assert([contextName((__bridge AXUIElementRef)header, @"AXHeading", view) isEqual:@"More results"]);
    caption[@"AXProtectedContent"] = @YES;
    assert(!contextName((__bridge AXUIElementRef)header, @"AXHeading", view).length);
    AXSearch stopped;
    int32_t flag = 1;
    stopped.cancelled = &flag;
    scan((__bridge AXUIElementRef)root, stopped, view);
    assert(stopped.incomplete && stopped.matches.count == 0);
    auto nested = item(@"AXWebArea", @"News", view, @[ item(@"AXButton", @"Go", box) ]);
    auto sidebar = item(@"AXGroup", @"Sidebar", view, @[ nested ]);
    AXSearch otherPage;
    otherPage.label = @"Go";
    otherPage.webOnly = true;
    otherPage.context = @"Sidebar";
    scan((__bridge AXUIElementRef)sidebar, otherPage, view);
    assert(!otherPage.incomplete && otherPage.matches.count == 0);

    assert(toggled(@{@"AXExpanded" : @NO}, @{@"AXExpanded" : @YES}, @"AXExpanded"));
    assert(!toggled(@{@"AXExpanded" : @NO}, @{}, @"AXExpanded"));
    {
      AXChanges changes(1, target, target, true);
      assert(registrations == 6);
    }
    assert(removals == registrations);
    AXChanges fallback(0, target, target, false);
    double now = NSProcessInfo.processInfo.systemUptime;
    assert(fallback.until(
        1.25, []() { return true; }, [&]() { return NSProcessInfo.processInfo.systemUptime - now > .35; }));
    assert(!fallback.until(.02, []() { return true; }, []() { return false; }));
    assert(!fallback.until(
        1, []() { return false; },
        []() {
          assert(false);
          return true;
        }));
  }
  return 0;
}
