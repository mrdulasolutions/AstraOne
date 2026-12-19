'use strict';

// Resolve the source *before* requesting a stream. Electron reports a missing
// source as "Invalid capture constraints", even for {video:true}.
async function selectDisplay({ primary, list, picker, permission, single = true }) {
  if (picker && permission !== 'granted') return { picker: true };
  let sources;
  try {
    sources = await list({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
  } catch {
    sources = [];
  }
  const video =
    sources.find((source) => source.display_id === String(primary)) ||
    (single && sources.length === 1 && !sources[0].display_id && sources[0]);
  if (video) return { video, picker: false };
  if (picker) return { picker: true };
  return {
    error:
      permission === 'denied' || permission === 'restricted'
        ? 'Allow Screen Recording in Permissions, then quit and reopen AstraOne.'
        : 'Selected display unavailable. Check Screen Recording in Permissions and reopen AstraOne.',
  };
}

function createDisplayAccess({
  electron,
  getWindow,
  getOwner,
  picker,
  screenPermission,
  available = () => getWindow()?.isVisible(),
}) {
  const { session, screen, desktopCapturer, systemPreferences } = electron;
  let pending;
  function clear() {
    pending = null;
    session.defaultSession.setDisplayMediaRequestHandler(null, { useSystemPicker: false });
  }
  async function prepare(owner, forcePicker = false) {
    const win = getWindow();
    if (!owner || owner !== getOwner() || !available() || pending)
      return { error: 'Screen session unavailable.' };
    const token = (pending = { owner });
    const part = owner.layout?.displays[owner.displayIndex || 0];
    if (owner.layout && !part) {
      clear();
      return { error: 'Display selection expired.' };
    }
    const single = (screen.getAllDisplays?.().length ?? 1) === 1;
    // A system picker cannot prove which of multiple displays the user picked.
    const canPick = picker && !part && !owner.testDirect && (owner.display == null || single);
    const permission =
      process.platform === 'darwin'
        ? (screenPermission?.() ?? systemPreferences.getMediaAccessStatus('screen'))
        : 'granted';
    if (part && !owner.testDirect && permission !== 'granted') {
      clear();
      return { error: 'Allow Screen Recording before sharing all displays.' };
    }
    const selected = await selectDisplay({
      primary: part?.id ?? owner.display ?? screen.getPrimaryDisplay().id,
      single,
      list: (opts) => desktopCapturer.getSources(opts),
      picker: canPick,
      permission: forcePicker && canPick ? 'unknown' : permission,
    });
    if (token !== pending || owner !== getOwner() || !available()) return { error: 'Screen session ended.' };
    if (selected.error) {
      clear();
      return selected;
    }
    token.picker = selected.picker;
    // On macOS the system picker bypasses the handler. Both routes need the
    // same session-bound completion handshake before processing any frames.
    session.defaultSession.setDisplayMediaRequestHandler(
      (request, callback) => {
        if (
          token !== pending ||
          token.issued ||
          owner !== getOwner() ||
          !available() ||
          request.frame !== win.webContents.mainFrame ||
          !request.videoRequested ||
          request.audioRequested ||
          !selected.video
        )
          return callback(null);
        token.issued = true;
        callback({ video: selected.video });
      },
      { useSystemPicker: selected.picker },
    );
    return { picker: selected.picker, canPick, layout: owner.layout };
  }
  function complete(owner) {
    if (!owner || owner !== pending?.owner || owner !== getOwner()) return false;
    const approved = !!(pending.picker || pending.issued);
    if (approved && owner.layout) owner.displayIndex = (owner.displayIndex || 0) + 1;
    owner.viewOnly = !!pending.picker;
    clear();
    return approved;
  }
  return { prepare, complete, clear };
}
module.exports = { selectDisplay, createDisplayAccess };
