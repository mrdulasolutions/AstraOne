'use strict';
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { setTimeout: pause } = require('node:timers/promises');
const { resolve, quitTarget } = require('../../../shared/commands');

const { tabScript, closeTabScript, selectTabScript } = require('./browserTabs');

// During a cold launch, the host's Workspace snapshot can keep reporting
// the previous app. Read only the foreground bundle in a fresh process.
// No Apple events, user-supplied code or retry of the launch itself.
const foregroundProbe =
  "ObjC.import('AppKit'); ObjC.unwrap($.NSWorkspace.sharedWorkspace.frontmostApplication.bundleIdentifier)";

// Finder can be frontmost with just the desktop. When AX has no matching
// focused window, verify a visible regular window independently. Read only
// owner, layer and bounds, never titles, file paths or window contents.
const finderProbe = `
ObjC.import('AppKit');
ObjC.import('CoreGraphics');
function run() {
  const front = $.NSWorkspace.sharedWorkspace.frontmostApplication;
  if (ObjC.unwrap(front.bundleIdentifier) !== 'com.apple.finder') return '';
  const flags = Number($.kCGWindowListOptionOnScreenOnly) | Number($.kCGWindowListExcludeDesktopElements);
  const rows = ObjC.castRefToObject($.CGWindowListCopyWindowInfo(flags, 0));
  for (let i = 0; i < Number(rows.count); i++) {
    const row = rows.objectAtIndex(i);
    if (Number(row.objectForKey('kCGWindowOwnerPID').intValue) !== front.processIdentifier ||
        Number(row.objectForKey('kCGWindowLayer').intValue) !== 0 ||
        Number(row.objectForKey('kCGWindowAlpha').doubleValue) <= 0) continue;
    const bounds = ObjC.deepUnwrap(row.objectForKey('kCGWindowBounds'));
    if (bounds.Width > 0 && bounds.Height > 0) return 'com.apple.finder';
  }
  return '';
}`;

// Deliver the normal macOS quit request to one existing GUI process. Leave
// document review, save prompts and cancellations entirely to the user.
const quitScript = `
ObjC.import('AppKit');
function run(argv) {
  const apps = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(argv[0]);
  // JXA can bridge NSUInteger and NSInteger as decimal strings.
  if (Number(apps.count) === 0) return 'absent';
  if (Number(apps.count) !== 1) return 'ambiguous';
  const app = apps.objectAtIndex(0);
  if (Number(app.activationPolicy) !== 0 || app.terminated) return 'unavailable';
  if (argv[1] === 'current' && $.NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier !== app.processIdentifier)
    return 'changed';
  if (!app.terminate) return 'refused';
  for (let i = 0; i < 60; i++) {
    delay(0.08);
    if (Number($.NSRunningApplication.runningApplicationsWithBundleIdentifier(argv[0]).count) === 0)
      return 'closed';
  }
  return 'pending';
}`;

function createApplications(native, run = promisify(execFile)) {
  function isFront(app, pinnedApp) {
    const target = pinnedApp || resolve(app);
    return !!target && native.frontBundle() === target.id;
  }
  async function activate(app, signal, { existingOnly = false, pinnedApp } = {}) {
    const target = pinnedApp || resolve(app);
    if (!target) throw Error('Unsupported application.');
    signal.throwIfAborted();
    if (!isFront(app, pinnedApp) && existingOnly) {
      if (!native.activateExisting?.(target.id))
        throw Error('Focus an open ' + target.name + ' window first. No input was sent.');
      for (let i = 0; i < 30 && !isFront(app, pinnedApp); i++) await pause(40, null, { signal });
    } else if (!existingOnly && (!isFront(app) || (native.windowAnchor && !native.windowAnchor(target.id, true)))) {
      try {
        await run('/usr/bin/open', ['-b', target.id], { signal, timeout: 5000 });
      } catch {
        signal.throwIfAborted();
        throw Error('Could not open ' + target.name + '. Check that it is installed.');
      }
      const deadline = performance.now() + 6000;
      let probeAt = performance.now() + 375;
      const needsWindow = target.id === 'com.apple.finder' && !!native.windowAnchor;
      const visible = () => !needsWindow || !!native.windowAnchor(target.id, true);
      while ((!isFront(app) || !visible()) && performance.now() < deadline) {
        await pause(75, null, { signal });
        if (performance.now() < probeAt) continue;
        try {
          const probe = needsWindow ? finderProbe : foregroundProbe;
          const { stdout } = await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', probe], {
            signal, timeout: 750,
          });
          signal.throwIfAborted();
          if (stdout.trim() === target.id)
            return { verified: true, message: target.name + ' is in front.' };
        } catch {
          signal.throwIfAborted();
        }
        probeAt = performance.now() + 1200;
      }
      if (!visible()) throw Error('Finder is running but no visible Finder window was confirmed.');
    }
    signal.throwIfAborted();
    if (!isFront(app, pinnedApp))
      throw Error(target.name + ' did not come to the foreground. No input was sent.');
    return { verified: true, message: target.name + ' is in front.' };
  }
  async function quit(args, signal) {
    const target = quitTarget(args);
    if (!target || resolve(args.app)?.id !== target.id)
      throw Error('The requested app changed. No quit was sent.');
    signal.throwIfAborted();
    const { stdout } = await run('/usr/bin/osascript', [
      '-l', 'JavaScript', '-e', quitScript, target.id, target.current ? 'current' : 'named',
    ], { signal, timeout: 8000 });
    signal.throwIfAborted();
    switch (stdout.trim()) {
      case 'closed': return { verified: true, message: args.app + ' quit.' };
      case 'absent': return { verified: true, message: args.app + ' is already closed.' };
      case 'changed': throw Error('Focus changed. Name the app to quit.');
      case 'ambiguous': throw Error('Multiple copies are running. No quit was sent.');
      default: return { verified: false, message: 'Check ' + args.app + ' for a save prompt. I left it open.' };
    }
  }
  async function newDocument(signal) {
    // Only the catalog's two Apple bundle IDs are permitted. No model-supplied
    // text, document contents, file paths or template names enter this script.
    const { id } = resolve('Pages');
    if (!['com.apple.iWork.Pages', 'com.apple.Pages'].includes(id)) throw Error('Unknown Pages application.');
    const script = `tell application id "${id}"
      set choices to every template whose name is "Blank"
      if (count of choices) is not 1 then return "missing"
      set blankTemplate to item 1 of choices
      set templateID to id of blankTemplate
      set previousIDs to id of every document
      set createdDocument to make new document with properties {document template:blankTemplate}
      set createdID to id of createdDocument
      activate
      repeat 20 times
        if (createdID is not in previousIDs) and ((count of documents) is (count of previousIDs) + 1) then
          if (id of front document is createdID) and (id of document template of front document is templateID) then return "verified"
        end if
        delay 0.05
      end repeat
      return "unconfirmed"
    end tell`;
    return runScript(script, 'Pages', 'a blank document', signal);
  }
  // One in-flight operation per browser. Never queue a relative command:
  // by the time it runs the active tab may no longer be the requested one.
  const busy = new Set();
  async function browserAction(action, app, tab, signal, area, options = {}) {
    signal.throwIfAborted();
    const target = resolve(app);
    if (!target?.browser) throw Error('Choose a supported browser.');
    const { id, name } = target;
    if (busy.has(id)) throw Error('A tab operation is already running in ' + name + '.');
    const front = native.frontBundle?.();
    if ((native.frontBundle || options.background) && !front)
      throw Error('Could not confirm the active application. No tab action was sent.');
    if (target.browser === 'safari' && front && front !== id)
      throw Error('Bring the Safari window to the front first. No tab action was sent.');
    const background = target.browser === 'chromium' && !!front && front !== id;
    if (options.background && !background)
      throw Error('Choose a Chromium window that is already in the background. No tab action was sent.');
    if (background && !area)
      throw Error('Choose a display for the background browser window. No tab action was sent.');

    const script =
      action === 'selectTab'
        ? selectTabScript(app, tab, area, background)
        : action === 'closeTab'
          ? closeTabScript(app, area, background)
          : tabScript(app, area, background);
    const item =
      action === 'selectTab' ? 'the requested tab' : action === 'closeTab' ? 'the active tab' : 'a new tab';
    // Watching just the target's frontmost flag cannot distinguish the user
    // switching between two unrelated apps during a background operation.
    const yielded = new AbortController();
    const stop = AbortSignal.any([signal, yielded.signal]);
    const current = () => {
      try {
        return (
          (!options.scopeCurrent || options.scopeCurrent()) && (!front || native.frontBundle() === front)
        );
      } catch {
        return false;
      }
    };
    const interrupted = () => ({
      verified: false,
      background,
      message: 'Focus or the shared display changed. Check ' + name + ' before repeating the tab action.',
    });
    if (!current()) throw Error('Focus or the shared display changed. No tab action was sent.');
    busy.add(id);
    const watch = setInterval(() => {
      if (!current()) yielded.abort();
    }, 40);
    try {
      const result = await runScript(script, name, item, stop, action === 'closeTab', action);
      signal.throwIfAborted();
      if (yielded.signal.aborted || !current()) return interrupted();
      if (result.verified && action === 'selectTab')
        result.message = 'Selected the requested tab in ' + name + '.';
      if (background) {
        result.background = true;
        if (result.verified) result.message = result.message.replace(/\.$/, ' in the background.');
      }
      return result;
    } catch (error) {
      signal.throwIfAborted();
      if (yielded.signal.aborted) return interrupted();
      throw error;
    } finally {
      clearInterval(watch);
      busy.delete(id);
    }
  }
  const newTab = (app, signal, area, options) =>
    browserAction('newTab', app, undefined, signal, area, options);
  const selectTab = (app, tab, signal, area, options) =>
    browserAction('selectTab', app, tab, signal, area, options);
  const closeTab = (app, signal, area, options) =>
    browserAction('closeTab', app, undefined, signal, area, options);
  async function runScript(script, name, item, signal, closing = false, action) {
    signal.throwIfAborted();
    let output;
    try {
      const result = await run('/usr/bin/osascript', ['-e', script], {
        signal,
        timeout: 45000,
        maxBuffer: 8192,
      });
      output = result.stdout.trim();
    } catch (err) {
      signal.throwIfAborted();
      const details = String(err.stderr || '');
      if (/-174[34]\b|not authorized to send apple events/i.test(details))
        throw Error(
          'Allow AstraOne to control ' + name + ' in System Settings → Privacy & Security → Automation.',
        );
      if (/-10814\b|can.t get application id|application isn.t running/i.test(details))
        throw Error('Could not find ' + name + '. Check that it is installed.');
      // Do not surface osascript stderr. It can contain private window data.
    }
    signal.throwIfAborted();
    if (action && output === 'unverified')
      return {
        dispatched: action,
        verified: false,
        message: 'Tab action sent to ' + name + '. Check the result before repeating.',
      };
    if (action && output === 'uncertain')
      return {
        verified: false,
        message: 'Could not confirm whether ' + name + ' received the tab action. Check before repeating.',
      };
    if (output === 'ambiguous')
      throw Error('Bring the intended ' + name + ' window to the front. No tab action was sent.');
    if (output === 'outside')
      throw Error('The browser window is outside the selected display. No tab action was sent.');
    if (output === 'range') throw Error('There is no tab at that position.');
    if (output === 'empty') throw Error('No open browser window in ' + name + '.');
    if (output === 'changed')
      throw Error('Could not verify the target. The window or active tab changed. No tab action was sent.');
    if (closing) {
      if (output === 'last') throw Error('This is the only tab. I left the window open.');
      if (output !== 'verified')
        throw Error('Could not verify the tab closed in ' + name + '. Check before retrying.');
      return { verified: true, message: 'Closed the active tab in ' + name + '.' };
    }
    if (output === 'missing')
      throw Error('Could not identify one Blank template in Pages. No document was created.');
    if (output !== 'verified')
      throw Error(
        'Could not verify ' +
          item +
          ' in ' +
          name +
          '. Check the ' +
          (name === 'Pages' ? 'app' : 'browser') +
          ' before retrying.',
      );
    return { verified: true, message: 'Opened ' + item + ' in ' + name + '.' };
  }
  const finder = (args, signal) => require('./finder').finder(args, signal, run);
  const control = (args, signal, beforePress, area, choose, visualFrame) =>
    require('./controls').control(
      args,
      require('../../displayPress').pinFor(args)?.app.id || resolve(args.app)?.id,
      signal,
      beforePress,
      area,
      choose,
      visualFrame,
    );
  return { activate, quit, newTab, selectTab, closeTab, newDocument, isFront, finder, control };
}
module.exports = { createApplications, tabScript, closeTabScript, selectTabScript };
