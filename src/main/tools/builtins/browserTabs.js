'use strict';

const { resolve } = require('../../../shared/commands');

// Only catalog identities, validated numbers and fixed commands enter scripts.
// No user text, URLs or page titles are read. A multi-monitor layout includes
// gaps, so test each display independently instead of its bounding rectangle.
function displayGuard(area, background) {
  if (area == null && !background) return '';
  const displays = area?.displays ?? [area];
  if (!Array.isArray(displays) || !displays.length || displays.length > 64)
    throw Error('Choose a display for the browser window.');
  const outside = displays.map((display) => {
    const { x, y, width, height } = display || {};
    if (
      ![x, y, width, height].every(Number.isSafeInteger) ||
      !Number.isSafeInteger(x + width) ||
      !Number.isSafeInteger(y + height) ||
      width <= 0 ||
      height <= 0
    )
      throw Error('Invalid browser display bounds.');
    // A background window has no foreground AX context. Require it to fit
    // entirely on one allowed display, not merely overlap a shared region.
    const edge = background
      ? ' or leftX < ' +
        x +
        ' or rightX > ' +
        (x + width) +
        ' or topY < ' +
        y +
        ' or bottomY > ' +
        (y + height)
      : '';
    return `(anchorX < ${x} or anchorX ≥ ${x + width} or anchorY < ${y} or anchorY ≥ ${y + height}${edge})`;
  });
  return `set {leftX, topY, rightX, bottomY} to originalBounds
    if rightX ≤ leftX or bottomY ≤ topY then return "outside"
    set anchorX to (leftX + rightX) / 2
    set anchorY to topY + 26
    if ${outside.join(' and ')} then return "outside"`;
}

// The foreground target may have several windows. Background operations
// require one existing window and never create one or bring an app forward.
function pinWindow(area, background, safari = false) {
  return `if (frontmost is false) and ((count of windows) is not 1) then return "ambiguous"
    set win to front window
    set originalWindow to id of win
    set win to window id originalWindow
    if ${safari ? 'miniaturized' : 'minimized'} of win then return "ambiguous"
    ${background ? 'if visible of win is false then return "ambiguous"' : ''}
    set originalBounds to bounds of win
    ${displayGuard(area, background)}`;
}

function tabIndex(tab) {
  if (typeof tab !== 'string' || !/^(next|previous|first|last|[1-9]\d?)$/.test(tab))
    throw Error('Choose a browser tab by position.');
  return (
    { next: 'oldIndex + 1', previous: 'oldIndex - 1', first: '1', last: 'oldCount' }[tab] ||
    String(Number(tab))
  );
}

function operation(action, tab) {
  if (action === 'newTab')
    return {
      prepare: 'copy originalTabs to priorTabs',
      write: 'set newItem to make new tab at end of tabs of win',
      expected: `set expectedID to id of newItem
      if expectedID is in originalTabs then return "unverified"
      set end of originalTabs to expectedID`,
      confirm: `if remainingIDs is not priorTabs and remainingIDs is not originalTabs then return dispatchState
      if ((count of remainingIDs) is oldCount + 1) and (remainingIDs is originalTabs) and (id of active tab of win is expectedID) then return "verified"`,
    };
  if (action === 'selectTab')
    return {
      prepare: `set wantedIndex to ${tabIndex(tab)}
      if wantedIndex < 1 or wantedIndex > oldCount then return "range"
      set expectedID to item wantedIndex of originalTabs`,
      write: `if wantedIndex is oldIndex then return "verified"
      set active tab index of win to wantedIndex`,
      expected: '',
      confirm: `if remainingIDs is not originalTabs then return dispatchState
      if id of active tab of win is expectedID then return "verified"
      if id of active tab of win is not activeID then return dispatchState`,
    };
  if (action !== 'closeTab') throw Error('Unsupported browser tab action.');
  return {
    prepare: `if oldCount < 2 then return "last"
      set candidate to tab id activeID of win
      set survivingIDs to {}
      repeat with tabID in originalTabs
        if (contents of tabID) is not activeID then set end of survivingIDs to contents of tabID
      end repeat
      if (count of survivingIDs) is not (oldCount - 1) then return "changed"`,
    write: 'close candidate',
    expected: '',
    confirm: `if remainingIDs is not originalTabs and remainingIDs is not survivingIDs then return dispatchState
      if remainingIDs is originalTabs and (id of active tab of win is not activeID) then return dispatchState
      if (activeID is not in remainingIDs) and (remainingIDs is survivingIDs) and (id of active tab of win is in survivingIDs) then return "verified"`,
  };
}

function chromiumScript(app, action, tab, area, background) {
  const target = resolve(app);
  if (target?.browser !== 'chromium') throw Error('Choose Aside, Chrome, Edge or Brave for tab control.');
  const { prepare, write, expected, confirm } = operation(action, tab);
  const changed = `((frontmost is not ${!background}) or (id of front window is not originalWindow) or (bounds of win is not originalBounds) or (minimized of win)${background ? ' or (visible of win is false) or ((count of windows) is not 1)' : ''})`;
  const empty =
    action === 'newTab' && !background && !area
      ? `if (count of windows) is 0 then
        try
          set createdWindow to make new window
          if (id of front window is id of createdWindow) and ((count of tabs of createdWindow) is 1) and (id of active tab of createdWindow is id of tab 1 of createdWindow) then return "verified"
        on error
          return "uncertain"
        end try
        return "unverified"
      end if`
      : 'if (count of windows) is 0 then return "empty"';
  // A setter may complete despite a lost reply. Only the read side is ever
  // retried. Never use the new active tab as a substitute for a pinned ID.
  return `if application id "${target.id}" is not running then return "empty"
    tell application id "${target.id}"
      if frontmost is not ${!background} then return "changed"
      ${empty}
      ${pinWindow(area, background)}
      set originalTabs to id of every tab of win
      set oldCount to count of originalTabs
      set oldIndex to active tab index of win
      if oldIndex < 1 or oldIndex > oldCount then return "changed"
      set activeID to id of active tab of win
      if activeID is not item oldIndex of originalTabs then return "changed"
      ${prepare}
      if ${changed} then return "changed"
      if ((id of every tab of win) is not originalTabs) or (id of active tab of win is not activeID) then return "changed"
      set dispatchState to "unverified"
      try
        ${write}
      on error
        ${action === 'newTab' ? 'return "uncertain"' : 'set dispatchState to "uncertain"'}
      end try
      try
        ${expected}
        repeat with attempt from 1 to 24
          try
            if ${changed} then return dispatchState
            set remainingIDs to id of every tab of win
            ${confirm}
          on error number errNumber
            if errNumber is not in {-1712, -1728} then return dispatchState
          end try
          if attempt ≤ 10 then
            delay 0.04
          else
            delay 0.1
          end if
        end repeat
      on error
        return dispatchState
      end try
      return dispatchState
    end tell`;
}

function tabScript(app, area, background = false) {
  const target = resolve(app);
  if (!target?.browser) throw Error('Choose a supported browser for the new tab.');
  if (target.browser !== 'safari') return chromiumScript(app, 'newTab', undefined, area, background);
  if (background) throw Error('Safari requires a foreground window for tab control.');
  // Safari provides tab indexes instead of durable Chromium tab IDs.
  return `if application id "${target.id}" is not running then return "empty"
    tell application id "${target.id}"
      if frontmost is false then return "changed"
      if (count of windows) is 0 then return "empty"
      ${pinWindow(area, false, true)}
      set oldCount to count of tabs of win
      set oldIndex to index of current tab of win
      if frontmost is false or id of front window is not originalWindow or bounds of win is not originalBounds then return "changed"
      if (count of tabs of win) is not oldCount or (index of current tab of win) is not oldIndex then return "changed"
      try
        set newItem to make new tab at end of tabs of win
      on error
        return "uncertain"
      end try
      try
        if frontmost is false or id of front window is not originalWindow or bounds of win is not originalBounds then return "unverified"
        set expectedIndex to index of newItem
        if (count of tabs of win) is not (oldCount + 1) or expectedIndex is not (oldCount + 1) then return "unverified"
        if index of current tab of win is oldIndex then set current tab of win to newItem
        repeat 20 times
          if frontmost is false or id of front window is not originalWindow or bounds of win is not originalBounds then return "unverified"
          if ((count of tabs of win) is oldCount + 1) and (index of current tab of win is expectedIndex) then return "verified"
          delay 0.05
        end repeat
      on error
        return "unverified"
      end try
      return "unverified"
    end tell`;
}

const closeTabScript = (app, area, background = false) =>
  chromiumScript(app, 'closeTab', undefined, area, background);
const selectTabScript = (app, tab, area, background = false) =>
  chromiumScript(app, 'selectTab', tab, area, background);

module.exports = { tabScript, closeTabScript, selectTabScript };
