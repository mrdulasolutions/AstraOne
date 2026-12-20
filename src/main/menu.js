'use strict';
const { BrowserWindow, screen, Tray, Menu, nativeImage } = require('electron');
const { join } = require('node:path');

// Template image follows the system menu bar tint on light and dark desktops.
function menuIcon() {
  const image = nativeImage.createFromPath(join(__dirname, '../renderer/assets/brand/AstraTemplate.png'));
  image.setTemplateImage(true);
  return image;
}
function position(point, area, follow) {
  const right = area.x + area.width - 44,
    bottom = area.y + area.height - 44;
  if (!follow) return { x: right - 12, y: bottom - 12 };
  return {
    x: point.x + 16 > right ? point.x - 53 : point.x + 16,
    y: point.y + 13 > bottom ? point.y - 51 : point.y + 13,
  };
}
function companion() {
  let win,
    timer,
    x,
    y,
    loaded = false;
  function stop() {
    clearInterval(timer);
    timer = null;
    if (win && !win.isDestroyed()) win.hide();
    x = y = undefined;
  }
  let tracking, displayId;
  function update(status, options, pinDisplay) {
    if (!options.pointer || status.acting) {
      tracking = null;
      stop();
      if (!options.pointer && win && !win.isDestroyed()) win.destroy();
      return;
    }
    // Never tear down the companion for ordinary menu / microphone updates.
    // Follow the Mac cursor only while idle. Hold position between tool calls.
    const busy = status.live ? status.liveBusy : status.working;
    const pinned = pinDisplay && screen.getAllDisplays().find((d) => d.id === options.displayId);
    const resting = busy && status.resting;
    const key = JSON.stringify([busy, resting, options.follow, options.speed, pinned?.id, options.displays]);
    if (tracking === key && win && !win.isDestroyed() && timer) return;
    tracking = key;
    clearInterval(timer);
    if (!win || win.isDestroyed()) {
      loaded = false;
      win = new BrowserWindow({
        width: 44,
        height: 44,
        frame: false,
        transparent: true,
        show: false,
        focusable: false,
        hasShadow: false,
        skipTaskbar: true,
        resizable: false,
        webPreferences: { sandbox: true, contextIsolation: true },
      });
      win.setIgnoreMouseEvents(true);
      win.setContentProtection(true);
      win.setAlwaysOnTop(true, 'screen-saver');
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
      const view = win;
      win.once('ready-to-show', () => {
        if (view !== win || view.isDestroyed()) return;
        loaded = true;
        if (timer) win.showInactive();
      });
      void win.loadFile(join(__dirname, '../renderer/pointer.html')).catch(() => {
        if (!view.isDestroyed()) view.destroy();
      });
    }
    const ease = { slow: 0.13, normal: 0.27, fast: 0.53 }[options.speed];
    const follow = options.follow && !busy;
    function move() {
      if (!win || win.isDestroyed()) return;
      const mouse = screen.getCursorScreenPoint();
      const ref =
        resting || (busy && Number.isFinite(x) ? { x: Math.round(x + 22), y: Math.round(y + 22) } : mouse);
      const nearby = screen.getDisplayNearestPoint(ref);
      const display = pinned || (follow || busy ? nearby : screen.getPrimaryDisplay());
      const area = display.workArea;
      const hold = busy && display.id === nearby.id;
      const target = hold
        ? resting
          ? { x: resting.x + 8, y: resting.y + 8 }
          : { x: x ?? mouse.x + 16, y: y ?? mouse.y + 13 }
        : position(mouse, area, follow && display.id === nearby.id);
      target.x = Math.max(area.x, Math.min(target.x, area.x + area.width - 44));
      target.y = Math.max(area.y, Math.min(target.y, area.y + area.height - 44));
      const snap =
        displayId !== display.id || x === undefined || Math.hypot(target.x - x, target.y - y) > 480;
      displayId = display.id;
      const blend = (a, b) => (snap || Math.abs(b - a) < 0.7 ? b : a + (b - a) * ease);
      const nx = blend(x, target.x),
        ny = blend(y, target.y);
      if (Math.round(nx) !== Math.round(x) || Math.round(ny) !== Math.round(y))
        win.setPosition(Math.round(nx), Math.round(ny), false);
      x = nx;
      y = ny;
    }
    move();
    if (loaded && !win.isVisible()) win.showInactive();
    timer = setInterval(move, follow ? 24 : 800);
    timer.unref();
  }
  return {
    update,
    destroy() {
      stop();
      win?.destroy();
    },
  };
}
function createMenu({ command, panic, quit }) {
  const pointer = companion();
  const tray = new Tray(menuIcon());
  let previous, shortcuts, contextClick, lastTitle;
  const location = (bounds, point) => ({
    bounds: bounds || tray.getBounds(),
    point: point || screen.getCursorScreenPoint(),
  });
  tray.on('click', (_, bounds, point) => command('toggle', location(bounds, point)));
  tray.on('right-click', (_, bounds, point) => {
    contextClick = location(bounds, point);
    tray.popUpContextMenu(shortcuts);
  });
  function refresh(status, options) {
    const key = JSON.stringify([status, options]);
    if (previous === key) return;
    previous = key;
    const { working, sharing, mic, listening, bypass, live, approval } = status;
    const index = options.displays?.findIndex((d) => d.id === options.displayId) ?? -1;
    const specific =
      sharing &&
      status.screenReady &&
      options.scope === 'primary' &&
      index >= 0 &&
      options.displays.length > 1;
    const label = [
      status.choosing ? 'Choose 1–' + status.choosing : status.attention && !approval ? 'Check Astra' : '',
      bypass ? 'Bypass' : '',
      live
        ? status.liveReady
          ? 'Gemini Live · Mic'
          : 'Connecting…'
        : working
          ? 'Working'
          : listening
            ? 'Listening'
            : mic
              ? 'Mic'
              : '',
      sharing
        ? options.scope === 'all'
          ? 'All displays'
          : specific
            ? 'Display ' + (index + 1)
            : 'Sharing'
        : '',
    ]
      .filter(Boolean)
      .join(' · ');
    tray.setToolTip(
      'AstraOne' + (label ? ' · ' + label : '') + (specific ? ' · ' + options.displays[index].label : ''),
    );
    if (process.platform === 'darwin' && label !== lastTitle) {
      lastTitle = label;
      tray.setTitle(label ? ' ' + label : '');
    }
    const item = (label, name, enabled = true) => ({
      label,
      enabled,
      click: () => command(name, contextClick),
    });
    const available = !working && !approval && !live;
    shortcuts = Menu.buildFromTemplate([
      item(approval ? 'Review action…' : 'Ask AstraOne…', 'ask'),
      ...(live
        ? [
            {
              label: status.liveReady
                ? sharing
                  ? 'Gemini Live · Voice + screen'
                  : 'Gemini Live · Voice only'
                : 'Connecting to Gemini Live…',
              enabled: false,
            },
            item('End Gemini Live', 'endLive'),
          ]
        : [item('Talk to AstraOne', 'talk', !approval), item('Start Gemini Live…', 'startLive', available)]),
      { type: 'separator' },
      item(
        sharing ? 'Stop sharing' : options.scope === 'all' ? 'Share all displays' : 'Share selected display',
        'screen',
        !live && (sharing || available),
      ),
      item(mic ? 'Turn off microphone' : 'Listen for wake phrase', 'wake', !live && !approval),
      { ...item('Show pointer', 'pointer'), type: 'checkbox', checked: options.pointer },
      { type: 'separator' },
      item('Settings…', 'settings', available),
      item('Permissions…', 'permissions', available),
      item('Run setup…', 'setup', available),
      { type: 'separator' },
      { label: 'Stop and clear session', accelerator: 'CommandOrControl+Escape', click: panic },
      { label: 'Quit AstraOne', click: quit },
    ]);
    pointer.update(status, options, specific);
  }
  return {
    refresh,
    bounds: () => tray.getBounds(),
    destroy() {
      pointer.destroy();
      tray.destroy();
    },
  };
}
module.exports = { createMenu, position, menuIcon };
