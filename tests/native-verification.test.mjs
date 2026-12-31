import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Exercise the actual pure Objective-C++ verification routines. No Electron,
// active window, Accessibility session, screen or user model is involved.
test(
  'Native readback and private sharing reject unrelated evidence across 150 modal and app policy cases',
  { skip: process.platform !== 'darwin' },
  (t) => {
    const headers = [
      resolve(dirname(process.execPath), '../include/node'),
      process.env.NODE_HEADERS,
      '/opt/homebrew/include/node',
      '/usr/local/include/node',
    ].find((p) => p && existsSync(join(p, 'node_api.h')));
    if (!headers) return t.skip('Node headers are required for native tests.');
    const root = fileURLToPath(new URL('../native/', import.meta.url));
    const dir = mkdtempSync(join(tmpdir(), 'astra-proof-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const exe = join(dir, 'proof');
    const source = String.raw`
      #import <AppKit/AppKit.h>
      #import <ApplicationServices/ApplicationServices.h>
      #include <node_api.h>
      static id attribute(AXUIElementRef, CFStringRef) { abort(); }
      static napi_value boolean(napi_env, bool) { abort(); }
      #include "controls.inc"
      #include "pointer.inc"
      #include "readback.inc"
      #include "sharePolicy.inc"
      #define CHECK(expression) do { if (!(expression)) return __LINE__; } while (0)
      int main() {
        @autoreleasepool {
          NSDictionary *off = @{@"AXExpanded": @NO};
          {
            CGPoint p = CGPointMake(352,127);
            CGSize s = CGSizeMake(1024,710);
            NSObject *child = [NSObject new];
            NSDictionary *root = @{
              @"AXRole":@"AXWindow", @"AXChildren":@[child],
              @"AXPosition":CFBridgingRelease(AXValueCreate(kAXValueTypeCGPoint,&p)),
              @"AXSize":CFBridgingRelease(AXValueCreate(kAXValueTypeCGSize,&s))
            };
            NSMutableDictionary *view = [root mutableCopy];
            view[@"AXRole"] = @"AXUnknown";
            CHECK(flattenedContentView(view,root,child));
            for (NSDictionary *change in @[
                @{@"AXRole":@"AXGroup"}, @{@"AXHidden":@YES}, @{@"AXProtectedContent":@YES},
                @{@"AXEnabled":@NO}, @{@"AXVisible":@NO}, @{@"AXChildren":@[]},
                @{@"AXChildren":@[[NSObject new]]}, @{@"AXPosition":NSNull.null}
            ]) {
              NSMutableDictionary *wrong = [view mutableCopy];
              [wrong addEntriesFromDictionary:change];
              CHECK(!flattenedContentView(wrong,root,child));
            }
            s.width--;
            view[@"AXSize"] = CFBridgingRelease(AXValueCreate(kAXValueTypeCGSize,&s));
            CHECK(!flattenedContentView(view,root,child));
          }
          NSDictionary *on = @{@"AXExpanded": @YES};
          NSDictionary *selected = @{@"AXSelected": @YES};
          NSDictionary *unselected = @{@"AXSelected": @NO};
          CHECK(pressProof(off, on, @"AXButton", @"Show more", nil) == AXProof::Expanded);
          CHECK(pressProof(@{}, @{}, @"AXButton", @"+", @"−") == AXProof::Caption);
          CHECK(pressProof(@{}, @{}, @"AXButton", @"+", @"Processing") == AXProof::None);
          CHECK(pressProof(@{}, @{}, @"AXButton", @"Save changes", @"Changes saved") == AXProof::Completion);
          CHECK(pressProof(@{}, @{}, @"AXButton", @"Save changes", @"Saving…") == AXProof::None);
          CHECK(pressProof(@{}, @{}, @"AXButton", @"Copy", @"Copy failed") == AXProof::None);
          {
            AXSearch before,after;
            before.destination=destinationFor(@"View Report");
            after.destination=@"report";
            [before.matches addObject:@1];
            CHECK(!arrived(before,after));
            after.destinationCount=1;
            CHECK(arrived(before,after));
            after.incomplete=true;
            CHECK(!arrived(before,after));
            after.incomplete=false;
            before.destinationCount=1;
            CHECK(!arrived(before,after));
            before.destinationCount=0;
            after.destinationCount=2;
            CHECK(!arrived(before,after));
          }
          CHECK(plusRequest(@"Plus button"));
          CHECK(plusRequest(@"+"));
          CHECK(!plusRequest(@"C++"));
          CHECK(plusRank(@"＋", @"AXButton", true, false) == 2);
          CHECK(plusRank(@"Plus", @"AXMenuButton", false, false) == 2);
          CHECK(plusRank(@"Add", @"AXButton", true, true) == 1);
          CHECK(plusRank(@"Add to cart", @"AXButton", true, false) == 0);
          CHECK(plusRank(@"New Tab", @"AXButton", false, true) == 1);
          CHECK(plusRank(@"New Tab", @"AXButton", true, true) == 0);
          CHECK(plusRank(@"Plus", @"AXLink", true, true) == 0);
          CHECK(!labelMatches(@"Add", @"+"));
          CHECK(pressProof(on, off, @"AXButton", @"Show more", nil) == AXProof::None);
          CHECK(pressProof(off, off, @"AXButton", @"Show more", @"Show less") == AXProof::None);
          CHECK(pressProof(@{}, @{}, @"AXButton", @"SHOW MORE…", @"Show less") == AXProof::Caption);
          CHECK(pressProof(@{}, @{}, @"AXButton", @"Show less", @"Show more") == AXProof::Caption);
          CHECK(pressProof(@{}, @{}, @"AXButton", @"Save", @"Saving…") == AXProof::None);
          CHECK(pressProof(unselected, selected, @"AXButton", @"Send", nil) == AXProof::None);
          CHECK(pressProof(unselected, selected, @"AXTab", @"Home", nil) == AXProof::Selected);
          CHECK(pressProof(@{@"AXValue": @0}, @{@"AXValue": @1}, @"AXCheckBox", @"Wrap", nil) == AXProof::Checked);
          NSDictionary *sheet = @{@"AXRole": @"AXSheet", @"AXTitle": @"Export"};
          CHECK(dialogIdentity(sheet, @"Export…", false));
          CHECK(!dialogIdentity(sheet, @"Create", false));
          CHECK(dialogIdentity(sheet, @"+", true));
          CHECK(!dialogIdentity(@{@"AXRole": @"AXWindow"}, @"+", true));
          CHECK(!dialogIdentity(@{@"AXRole": @"AXSheet", @"AXHidden": @YES}, @"+", true));
          CHECK(!dialogIdentity(@{@"AXRole": @"AXWindow", @"AXSubrole": @"AXDialog"}, @"+", true));
          CHECK(movedInDirection(@.4, @.7, -1));
          CHECK(movedInDirection(@.7, @.4, 1));
          CHECK(!movedInDirection(@.4, @.7, 1));
          CHECK(!movedInDirection(@.4, @.4, 1));
          CHECK(!movedInDirection(nil, @.1, -1));
          CHECK(!movedInDirection(@.4, @1.1, -1));
          CFRange r = CFRangeMake(0, 7);
          id range = CFBridgingRelease(AXValueCreate(kAXValueTypeCFRange, &r));
          CHECK(allSelected(@{@"AXSelectedTextRange": range, @"AXNumberOfCharacters": @7}));
          CHECK(!allSelected(@{@"AXSelectedTextRange": range, @"AXNumberOfCharacters": @8}));
          CHECK(!allSelected(@{@"AXSelectedTextRange": @0, @"AXNumberOfCharacters": @7}));
          // 90 policy cases span requested app, captured PID, activation
          // policy and exclusions. NSSets avoid substring/prefix matches.
          int cases = 0;
          for (NSString *requested in @[@"com.app", @"com.app.helper", @"*"]) {
            for (int pid : {-3, 0, 1, 12, 42}) {
              for (bool regular : {false, true}) {
                for (NSString *blocked in @[@"com.app", @"com.app.helper", @"other.app"]) {
                  bool eligible = regular && (pid == 1 || pid == 12) &&
                      ![requested isEqual:@"com.app.helper"] && ![blocked isEqual:@"com.app"];
                  CHECK(permitsApplication(requested, [NSSet setWithObject:blocked],
                                           @"com.app", pid, 42, regular) == eligible);
                  cases++;
                }
              }
            }
          }
          // 60 modal identity cases. A sheet name alone cannot overrule
          // protected content, a hidden surface or an unrelated role.
          for (NSString *role in @[@"AXSheet", @"AXWindow", @"AXAlert", @"AXButton", @"AXDialog"]) {
            for (NSString *title in @[@"Export", @"Cancel", @"Export settings"]) {
              for (bool linked : {false, true}) {
                for (bool hidden : {false, true}) {
                  NSDictionary *info = @{@"AXRole":role, @"AXSubrole":@"AXDialog", @"AXModal":@YES,
                                         @"AXTitle":title, @"AXHidden":@(hidden)};
                  CHECK(dialogIdentity(info, @"Export…", linked) ==
                        (!hidden && ([role isEqual:@"AXSheet"] || [role isEqual:@"AXWindow"]) &&
                         (linked || [title isEqual:@"Export"])));
                  cases++;
                }
              }
            }
          }
          CHECK(cases == 150);
          StableProof proof;
          CHECK(!proof.observed(AXProof::None, 0));
          CHECK(!proof.observed(AXProof::Expanded, 1));
          CHECK(!proof.observed(AXProof::Expanded, 1.01));
          CHECK(!proof.observed(AXProof::None, 1.10));
          CHECK(!proof.observed(AXProof::Expanded, 1.20));
          CHECK(proof.observed(AXProof::Expanded, 1.26));
          CHECK(!proof.observed(AXProof::Text, 1.40));
          CHECK(proof.observed(AXProof::Text, 1.48));
          NSArray *original = @[@1, @2];
          NSArray *switched = @[@2, @1];
          NSArray *replaced = @[@1, @3];
          CHECK(sameDocuments(original, [original copy]));
          CHECK(!sameDocuments(original, switched));
          CHECK(!sameDocuments(original, replaced));
          CHECK(!sameDocuments(original, @[@1]));
          CHECK(!sameDocuments(@[], @[]));
          return 0;
        }
      }
    `;
    execFileSync(
      'xcrun',
      [
        'clang++',
        '-x',
        'objective-c++',
        '-std=c++17',
        '-O2',
        '-fobjc-arc',
        '-I' + headers,
        '-I' + root,
        '-framework',
        'AppKit',
        '-framework',
        'ApplicationServices',
        '-',
        '-o',
        exe,
      ],
      { input: source, timeout: 30000 },
    );
    assert.equal(execFileSync(exe, { encoding: 'utf8', timeout: 5000 }), '');
  },
);
