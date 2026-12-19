'use strict';
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { setTimeout: pause } = require('node:timers/promises');
const { resolve } = require('../../../shared/commands');

// The script contains only constants from our catalog. No prompt, URL, tab
// title, or model-supplied identifier is ever interpolated into AppleScript.
function tabScript(app) {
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
      set oldID to id of active tab of win
      set newItem to make new tab at end of tabs of win
      set expectedID to id of newItem`;
  const check = safari
    ? '(index of current tab of win is expectedIndex) and (expectedIndex is oldCount + 1)'
    : '(id of active tab of win is expectedID) and (oldID is not expectedID)';
  return `tell application id "${target.id}"
    if (count of windows) is 0 then
      ${create}
      activate
      if (count of windows) > 0 and (count of tabs of front window) > 0 then return "verified"
      return "unconfirmed"
    end if
    set win to front window
    set originalWindow to id of win
    set oldCount to count of tabs of win
    ${add}
    activate
    repeat 20 times
      if (id of front window is originalWindow) and ((count of tabs of win) is oldCount + 1) then
        if ${check} then return "verified"
      end if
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
    return runCreation(script, 'Pages', 'a blank document', signal);
  }
  async function newTab(app, signal) {
    return runCreation(tabScript(app), resolve(app).name, 'a new tab', signal);
  }
  async function runCreation(script, name, item, signal) {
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
  const control = (args, signal) => require('./controls').control(args, resolve(args.app)?.id, signal);
  return { activate, newTab, newDocument, isFront, finder, control };
}
module.exports = { createApplications, tabScript };
