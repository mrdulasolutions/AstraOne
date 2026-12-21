'use strict';

const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs/promises');

function finderPath(value, home = os.homedir()) {
  if (
    typeof value !== 'string' ||
    value.length > 1024 ||
    !/^(?:\/(?!\/)|~(?:\/|$))/.test(value) ||
    /[\x00-\x1f\x7f]/.test(value) ||
    value.split('/').some((part) => part === '..' || part === '.')
  )
    throw Error('Use a full local path or ~/ path without traversal.');
  return path.normalize(value.startsWith('~') ? home + value.slice(1) : value);
}

// Keep path data out of AppleScript source. Do not "open" a Finder item by
// accident: opening an arbitrary file can launch an application or run code.
function finderScript(reveal) {
  return (
    'on run argv\n' +
    '  set targetItem to (POSIX file (item 1 of argv)) as alias\n' +
    '  tell application id "com.apple.finder"\n' +
    '    activate\n' +
    (reveal
      ? '    reveal targetItem\n' +
        '    repeat 20 times\n' +
        // Finder can report zero for "count of selection" even with a selected item.
        '      set selectedItems to (get selection)\n' +
        '      if (count of selectedItems) is 1 then\n' +
        '        if ((item 1 of selectedItems) as alias) is targetItem then return "verified"\n' +
        '      end if\n'
      : '    set destination to folder (targetItem as text)\n' +
        '    make new Finder window to destination\n' +
        '    repeat 20 times\n' +
        '      if ((target of front Finder window) as alias) is targetItem then return "verified"\n') +
    '      delay 0.05\n' +
    '    end repeat\n' +
    '  end tell\n' +
    '  return "unconfirmed"\n' +
    'end run'
  );
}

// Match spoken casing and separators on case-sensitive volumes as well.
// Never recurse, choose a partial match, or open an application as a folder.
async function resolveFolder(item, signal) {
  const stat = await fs.stat(item).catch((err) => {
    if (err.code !== 'ENOENT') throw err;
  });
  if (!stat) {
    const key = (s) =>
      s
        .normalize('NFC')
        .toLowerCase()
        .replace(/[\s_-]+/g, ' ')
        .trim();
    const name = key(path.basename(item));
    if (!name) throw Error('Missing folder name.');
    const parent = path.dirname(item);
    const entries = await fs.readdir(parent, { withFileTypes: true });
    signal.throwIfAborted();
    const matches = entries.filter((entry) => entry.isDirectory() && key(entry.name) === name);
    if (matches.length > 1) throw Error('More than one folder matches. Use the exact folder name.');
    if (!matches.length) throw Error('Folder not found in that location.');
    item = path.join(parent, matches[0].name);
  }
  if (!(stat || (await fs.stat(item))).isDirectory() || /\.app$/i.test(item))
    throw Error('Choose a folder, not an application or file.');
  return item;
}

async function finder(args, signal, run) {
  signal.throwIfAborted();
  const options = { signal, timeout: 15000, maxBuffer: 2 * 1024 * 1024 };
  if (args.action === 'findFiles') {
    const home = os.homedir();
    let output;
    try {
      ({ stdout: output } = await run(
        '/usr/bin/mdfind',
        ['-0', '-onlyin', home, '-name', args.text],
        options,
      ));
    } catch {
      signal.throwIfAborted();
      throw Error('Spotlight could not complete the search. Try a more specific file name.');
    }
    signal.throwIfAborted();
    const paths = output
      .split('\0')
      .filter(
        (item) =>
          item.startsWith(home + '/') &&
          !item.startsWith(home + '/Library/') &&
          !item.slice(home.length).includes('/.') &&
          !/[\x00-\x1f\x7f]/.test(item),
      )
      .slice(0, 8)
      .map((item) => '~' + item.slice(home.length));
    return {
      verified: true,
      message: paths.length
        ? 'Spotlight found:\n' + paths.join('\n')
        : 'No matching indexed files in your home folder.',
    };
  }
  let item = finderPath(args.path);
  const reveal = args.action === 'revealItem';
  try {
    if (reveal) await fs.stat(item);
    else item = await resolveFolder(item, signal);
  } catch (error) {
    signal.throwIfAborted();
    if (error.code === 'EPERM' || error.code === 'EACCES')
      throw Error(
        'Allow AstraOne access to that folder in System Settings → Privacy & Security → Files and Folders.',
      );
    if (!error.code) throw error;
    throw Error(reveal ? 'The item is missing or inaccessible.' : 'That folder is missing or inaccessible.');
  }
  signal.throwIfAborted();
  try {
    const { stdout } = await run('/usr/bin/osascript', ['-e', finderScript(reveal), item], options);
    signal.throwIfAborted();
    if (stdout.trim() === 'verified')
      return { verified: true, message: (reveal ? 'Selected ' : 'Opened ') + args.path + ' in Finder.' };
  } catch (error) {
    signal.throwIfAborted();
    if (/-174[34]\b|not authorized to send apple events/i.test(error.stderr || ''))
      throw Error('Allow AstraOne to control Finder in System Settings → Privacy & Security → Automation.');
  }
  throw Error('The Finder change could not be verified. Check Finder before retrying.');
}
module.exports = { finderPath, finderScript, finder };
