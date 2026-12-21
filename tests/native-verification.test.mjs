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
  'Native readback rejects unrelated changes, unstable evidence and replacement web documents',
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
      #define CHECK(expression) do { if (!(expression)) return __LINE__; } while (0)
      int main() {
        @autoreleasepool {
          NSDictionary *off = @{@"AXExpanded": @NO};
          NSDictionary *on = @{@"AXExpanded": @YES};
          NSDictionary *selected = @{@"AXSelected": @YES};
          NSDictionary *unselected = @{@"AXSelected": @NO};
          CHECK(pressProof(off, on, @"AXButton", @"Show more", nil) == AXProof::Expanded);
          CHECK(pressProof(@{}, @{}, @"AXButton", @"+", @"−") == AXProof::Caption);
          CHECK(pressProof(@{}, @{}, @"AXButton", @"+", @"Processing") == AXProof::None);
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
