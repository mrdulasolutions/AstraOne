'use strict';
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { setTimeout: pause } = require('node:timers/promises');
const { resolve } = require('../../../shared/commands');

// A background app can have several windows on different Spaces. Only
// operate on one unambiguous, non-minimized window. Recheck its identity and
// geometry inside AppleScript immediately before dispatch and on completion.
function pinWindow(area) {
  let scope = '';
  if (area != null) {
    const { x, y, width, height } = area;
    if (
      ![x, y, width, height, x + width, y + height].every(Number.isSafeInteger) ||
      width <= 0 ||
      height <= 0
    )
      throw Error('Invalid browser display bounds.');
    scope = [
      'set {leftX, topY, rightX, bottomY} to originalBounds',
      'set anchorX to (leftX + rightX) / 2',
      'set anchorY to topY + 26',
      `if anchorX < ${x} or anchorX ≥ ${x + width} or anchorY < ${y} or anchorY ≥ ${y + height} then return "outside"`,
    ].join('\n');
  }
  return [
    'if (frontmost is false) and ((count of windows) is not 1) then return "ambiguous"',
    'set win to front window',
    'if minimized of win then return "ambiguous"',
    'set originalWindow to id of win',
    'set win to window id originalWindow',
    'set originalBounds to bounds of win',
    scope,
  ].join('\n');
}
const recheckWindow =
  'if (id of front window is not originalWindow) or (bounds of win is not originalBounds) or (minimized of win) then return "changed"';

// The script contains only constants from our catalog. No prompt, URL, tab
// title, or model-supplied identifier is ever interpolated into AppleScript.
function tabScript(app, area) {
  const target = resolve(app);
  if (!target?.browser) throw Error('Choose a supported browser for the new tab.');
  const safari = target.browser === 'safari';
  const create = safari ? 'make new document' : 'make new window';
  const add = safari
    ? `
      set newItem to make new tab at end of tabs of win
      set current tab of win to newItem
      set expectedIndex to index of newItem`
    : `
      set originalTabs to id of every tab of win
      set oldID to id of active tab of win
      if (id of every tab of win is not originalTabs) or (id of active tab of win is not oldID) then return "changed"
      ${recheckWindow}
      set newItem to make new tab at end of tabs of win
      set expectedID to id of newItem
      if expectedID is in originalTabs then return "unconfirmed"
      set end of originalTabs to expectedID`;
  const check = safari
    ? '(index of current tab of win is expectedIndex) and (expectedIndex is oldCount + 1)'
    : '(id of active tab of win is expectedID) and (oldID is not expectedID) and ((id of every tab of win) is originalTabs)';
  return `tell application id "${target.id}"
    if (count of windows) is 0 then
      ${create}
      ${safari ? 'activate' : ''}
      if (count of windows) > 0 and (count of tabs of front window) > 0 then return "verified"
      return "unconfirmed"
    end if
    ${safari ? 'set win to front window\nset originalWindow to id of win' : pinWindow(area)}
    set oldCount to count of tabs of win
    ${add}
    ${safari ? 'activate' : ''}
    repeat 20 times
      ${safari ? '' : recheckWindow}
      if (id of front window is originalWindow) and ((count of tabs of win) is oldCount + 1) then
        if ${check} then return "verified"
      end if
      delay 0.05
    end repeat
    return "unconfirmed"
  end tell`;
}

// A tab is identified by the browser, never by a title, screen point, or
// shortcut. Pin the active ID and require the exact remaining set afterwards.
function closeTabScript(app, area) {
  const target = resolve(app);
  if (target?.browser !== 'chromium') throw Error('Choose Aside, Chrome, Edge or Brave for closeTab.');
  return `if application id "${target.id}" is not running then return "empty"
    tell application id "${target.id}"
      if (count of windows) is 0 then return "empty"
      ${pinWindow(area)}
      set priorIDs to id of every tab of win
      if (count of priorIDs) < 2 then return "last"
      set activeID to id of active tab of win
      if activeID is not in priorIDs then return "changed"
      set candidate to tab id activeID of win
      ${recheckWindow}
      if (id of active tab of win is not activeID) or ((id of every tab of win) is not priorIDs) then return "changed"
      close candidate
      repeat 30 times
        if (id of front window is not originalWindow) or (bounds of win is not originalBounds) then return "unconfirmed"
        set remainingIDs to id of every tab of front window
        if (activeID is not in remainingIDs) and ((count of remainingIDs) is (count of priorIDs) - 1) then
          repeat with tabID in remainingIDs
            if (contents of tabID) is not in priorIDs then return "unconfirmed"
          end repeat
          return "verified"
        end if
        delay 0.05
      end repeat
      return "unconfirmed"
    end tell`;
}

// Resolve relative navigation in the browser. The selected window and tab IDs
// must survive both the decision and the change, including tab reordering.
function selectTabScript(app, tab, area) {
  const target = resolve(app);
  if (
    target?.browser !== 'chromium' ||
    typeof tab !== 'string' ||
    !/^(next|previous|first|last|[1-9]\d?)$/.test(tab)
  )
    throw Error('Choose a browser tab by position.');
  const index =
    { next: 'oldIndex + 1', previous: 'oldIndex - 1', first: '1', last: 'tabCount' }[tab] ||
    String(Number(tab));
  return `if application id "${target.id}" is not running then return "empty"
    tell application id "${target.id}"
      if (count of windows) is 0 then return "empty"
      ${pinWindow(area)}
      set originalTabs to id of every tab of win
      set tabCount to count of originalTabs
      set oldIndex to active tab index of win
      set wantedIndex to ${index}
      if wantedIndex < 1 or wantedIndex > tabCount then return "range"
      set expectedID to item wantedIndex of originalTabs
      ${recheckWindow}
      if (id of every tab of win) is not originalTabs or active tab index of win is not oldIndex then return "changed"
      if wantedIndex is not oldIndex then set active tab index of win to wantedIndex
      repeat 20 times
        ${recheckWindow}
        if (id of every tab of win) is not originalTabs then return "changed"
        if id of active tab of win is expectedID then return "verified"
        delay 0.05
      end repeat
      return "unconfirmed"
    end tell`;
}

function createApplications(native, run = promisify(execFile)) {
  function isFront(app) {
    const target = resolve(app);
    return !!target && native.frontBundle() === target.id;
  }
  async function activate(app, signal) {
    const target = resolve(app);
    if (!target) throw Error('Unsupported application.');
    signal.throwIfAborted();
    if (!isFront(app)) {
      try {
        await run('/usr/bin/open', ['-b', target.id], { signal, timeout: 5000 });
      } catch {
        signal.throwIfAborted();
        throw Error('Could not open ' + target.name + '. Check that it is installed.');
      }
      for (let i = 0; i < 80 && !isFront(app); i++) await pause(75, null, { signal });
    }
    signal.throwIfAborted();
    if (!isFront(app)) throw Error(target.name + ' did not come to the foreground. No input was sent.');
    return { verified: true, message: target.name + ' is in front.' };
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
  async function newTab(app, signal, area) {
    return runScript(tabScript(app, area), resolve(app).name, 'a new tab', signal);
  }
  async function selectTab(app, tab, signal, area) {
    const name = resolve(app).name;
    const result = await runScript(selectTabScript(app, tab, area), name, 'the requested tab', signal);
    return { ...result, message: 'Selected the requested tab in ' + name + '.' };
  }
  async function closeTab(app, signal, area) {
    return runScript(closeTabScript(app, area), resolve(app).name, 'the active tab', signal, true);
  }
  async function runScript(script, name, item, signal, closing = false) {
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
    if (output === 'ambiguous')
      throw Error('Bring the intended ' + name + ' window to the front. No tab action was sent.');
    if (output === 'outside')
      throw Error('The browser window is outside the selected display. No tab action was sent.');
    if (output === 'range') throw Error('There is no tab at that position.');
    if (output === 'empty') throw Error('No open browser window in ' + name + '.');
    if (closing) {
      if (output === 'last') throw Error('This is the only tab. I left the window open.');
      if (output === 'changed') throw Error('The active tab changed. Nothing was closed.');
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
  const control = (args, signal, beforePress, area, choose) =>
    require('./controls').control(args, resolve(args.app)?.id, signal, beforePress, area, choose);
  return { activate, newTab, selectTab, closeTab, newDocument, isFront, finder, control };
}
module.exports = { createApplications, tabScript, closeTabScript, selectTabScript };
