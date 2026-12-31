'use strict';
const path = require('node:path');

const panes = { screen: 'ScreenCapture', microphone: 'Microphone', accessibility: 'Accessibility' };

function createAccess({ app, systemPreferences: system, shell, native, loadPrefs, savePrefs }) {
  const appPath = path.resolve(process.execPath, '../../..');
  const screenPermission = () => (native.screenAllowed() ? 'granted' : 'denied');
  const canControl = () => system.isTrustedAccessibilityClient(false) && native.canPost();
  const status = () => {
    const prefs = loadPrefs();
    const ax = system.isTrustedAccessibilityClient(false);
    const post = native.canPost();
    return {
      ax,
      post,
      requested: prefs.permissionApp === appPath ? prefs.permissionRequests || {} : {},
      screen: screenPermission(),
      microphone: system.getMediaAccessStatus('microphone'),
      accessibility: ax && post ? 'granted' : 'denied',
      autoStart: prefs.autoStart !== false,
      dismissed: !!prefs.setupDismissed,
      version: app.getVersion(),
      appPath,
      name: path.basename(appPath, '.app'),
    };
  };
  async function handle(action) {
    if (action === 'reveal') shell.showItemInFolder(appPath);
    if (['enableAuto', 'disableAuto', 'dismiss', 'resume'].includes(action)) {
      const prefs = loadPrefs();
      if (action === 'dismiss' || action === 'resume') prefs.setupDismissed = action === 'dismiss';
      else prefs.autoStart = action === 'enableAuto';
      savePrefs(prefs);
    }
    const pane = typeof action === 'string' && action.startsWith('settings:') ? action.slice(9) : null;
    if (pane === 'automation') {
      await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Automation');
    } else if (pane && Object.hasOwn(panes, pane)) {
      await shell.openExternal(
        'x-apple.systempreferences:com.apple.preference.security?Privacy_' + panes[pane],
      );
    } else if (Object.hasOwn(panes, action)) {
      const current = status();
      if (['granted', 'restricted'].includes(current[action])) return current;
      if (action === 'microphone') {
        if (current.microphone !== 'not-determined') return handle('settings:microphone');
        await system.askForMediaAccess('microphone');
      } else {
        const key = action === 'accessibility' && current.ax ? 'post' : action;
        if (current.requested[key]) return handle('settings:' + action);
        const prefs = loadPrefs();
        prefs.permissionApp = appPath;
        prefs.permissionRequests = { ...current.requested, [key]: true };
        savePrefs(prefs);
        if (key === 'screen') native.requestScreen();
        else if (key === 'post') native.requestPost();
        else system.isTrustedAccessibilityClient(true);
      }
    }
    return status();
  }
  return { handle, screenPermission, canControl, status };
}
module.exports = { createAccess, loadNative: () => require('./access.node') };
