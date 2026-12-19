'use strict';

// This parser is shared by the menu and main process. The main process always
// recomputes the command from the original prompt before authorizing it.
const desktopCommands = (() => {
  const apps = [
    ['Aside', 'at.studio.AsideBrowser', 'chromium', 'aside browser', 'a side', 'a side browser'],
    ['Google Chrome', 'com.google.Chrome', 'chromium', 'chrome'],
    ['Safari', 'com.apple.Safari', 'safari'],
    ['Microsoft Edge', 'com.microsoft.edgemac', 'chromium', 'edge'],
    ['Brave Browser', 'com.brave.Browser', 'chromium', 'brave'],
    ['Rex', 'com.superlogical.rex'],
    ['Finder', 'com.apple.finder'],
    ['Notes', 'com.apple.Notes', null, 'apple notes'],
    ['Calendar', 'com.apple.iCal'],
    ['Messages', 'com.apple.MobileSMS'],
    ['Mail', 'com.apple.mail'],
    ['Music', 'com.apple.Music'],
    ['Reminders', 'com.apple.reminders'],
    ['System Settings', 'com.apple.systempreferences'],
    ['Pages', 'com.apple.iWork.Pages', null, 'apple pages'],
    ['Numbers', 'com.apple.iWork.Numbers', null, 'apple numbers'],
    ['Keynote', 'com.apple.iWork.Keynote', null, 'apple keynote'],
    ['Microsoft Word', 'com.microsoft.Word', null, 'word', 'ms word'],
    ['Microsoft Excel', 'com.microsoft.Excel', null, 'excel'],
    ['Microsoft PowerPoint', 'com.microsoft.Powerpoint', null, 'powerpoint', 'power point'],
    ['TextEdit', 'com.apple.TextEdit', null, 'text edit'],
    ['Visual Studio Code', 'com.microsoft.VSCode', null, 'vs code', 'vscode'],
    ['Slack', 'com.tinyspeck.slackmacgap'],
    ['Terminal', 'com.apple.Terminal'],
  ];
  const aliases = new Map();
  const installed = new Map();
  // Catalog aliases always take priority over untrusted app display names.
  function setInstalledApps(entries) {
    installed.clear();
    const ids = new Set(entries.map((entry) => entry.id));
    for (const { name, id } of entries) {
      if (
        typeof name !== 'string' ||
        !name.trim() ||
        name.length > 64 ||
        /[\x00-\x1f\x7f/:]/.test(name) ||
        !/^[A-Za-z0-9][A-Za-z0-9._-]{1,254}$/.test(id)
      )
        continue;
      const key = name.trim().toLowerCase();
      const ambiguous = installed.has(key) && installed.get(key)?.id !== id;
      installed.set(key, ambiguous ? null : Object.freeze({ name, id }));
    }
    for (const [name, id, browser, ...others] of apps) {
      // Apple Creator Studio changed the iWork bundle IDs.
      const studioId = id.replace('.iWork.', '.');
      const target = Object.freeze({ name, id: !ids.has(id) && ids.has(studioId) ? studioId : id, browser });
      for (const alias of [name, ...others]) aliases.set(alias.toLowerCase(), target);
    }
  }
  setInstalledApps([]);
  function resolve(name) {
    if (typeof name !== 'string') return;
    const key = name.trim().toLowerCase();
    return aliases.get(key) || installed.get(key);
  }
  const folders = {
    desktop: '~/Desktop',
    downloads: '~/Downloads',
    documents: '~/Documents',
    pictures: '~/Pictures',
    movies: '~/Movies',
    music: '~/Music',
    home: '~',
    applications: '/Applications',
    utilities: '/System/Applications/Utilities',
  };
  function folder(value) {
    const name = value
      .toLowerCase()
      .replace(/^(?:the |my )/, '')
      .replace(/ folder$/, '');
    return Object.hasOwn(folders, name) ? folders[name] : null;
  }
  function literal(value) {
    return value.trim().replace(/^(?:"(.+)"|“(.+)”)$/, (_, straight, curved) => straight || curved);
  }
  function direct(line) {
    line = line.replace(/^open up /i, 'open ');
    const inFinder = line.replace(/ in (?:the )?finder$/i, '');
    const go = inFinder.match(/^go to (.+)$/i);
    if (go && folder(go[1])) return { action: 'openFolder', path: folder(go[1]) };
    const reveal = inFinder.match(/^(?:reveal|show|select|open) (.+)$/i);
    if (reveal) {
      const item = literal(reveal[1]);
      const nested = item.match(/^(.+) in (.+)$/i);
      if (nested) {
        const base = folder(nested[2]);
        const name = literal(nested[1]);
        if (base && !/[/:]/.test(name) && !/^\.{1,2}$/.test(name))
          return { action: /^open /i.test(line) ? 'openFolder' : 'revealItem', path: base + '/' + name };
      }
      const path = folder(item);
      if (path && (line !== inFinder || / folder$/i.test(item) || !resolve(item)))
        return { action: 'openFolder', path };
      if (line !== inFinder && /^(?:~)?\//.test(item))
        return { action: /^open /i.test(line) ? 'openFolder' : 'revealItem', path: item };
    }
    const search =
      inFinder.match(/^(?:search finder for|find files? (?:named|called)) (.+)$/i) ||
      (line !== inFinder && inFinder.match(/^(?:find|search for) (.+)$/i));
    if (search) return { action: 'findFiles', text: literal(search[1]) };
    const fill = line.match(/^fill (?:in )?(?:the )?(.+?) (?:field|box) in (.+?) with (.+)$/i);
    const press = line.match(/^(?:press|click|tap)(?: on)? (?:the )?(.+?) (?:button|link|control) in (.+)$/i);
    const type = line.match(/^(?:type|insert) (.+) (?:in|into) (.+)$/i);
    const match = fill || press || type;
    if (!match) return null;
    const app = resolve(match[2]);
    if (!app) return null;
    if (press) return { action: 'pressControl', label: literal(match[1]), app: app.name };
    if (fill) return { action: 'fillField', label: literal(match[1]), text: literal(match[3]), app: app.name };
    return { action: 'fillField', text: literal(match[1]), app: app.name };
  }
  const pages = '(?:apple )?pages(?: creator studio)?';
  const create = '(?:create|make|open|start) (?:a )?(?:new )?(?:blank|empty) (?:document|doc|page)';
  const pick =
    '(?:click(?:ing)?|select(?:ing)?|choose|choosing|pick)(?: on)? (?:the )?["“]?blank["”]?(?: template)?';
  const confirm =
    ',? (?:and (?:then )?|then )?(?:click(?:ing)?|press(?:ing)?|hit|tap)(?: on)? (?:the )?["“]?create["”]?(?: button)?';
  const blankPages = new RegExp(
    [
      `^${create} (?:in|with) ${pages}$`,
      `^(?:in |open )?${pages},? (?:and )?(?:${create}|${pick}${confirm})$`,
      `^${pick} in ${pages}${confirm}$`,
      `^${pick}${confirm} in ${pages}$`,
      '^(?:create|make|open|start) (?:a )?(?:new )?blank (?:apple )?pages (?:document|doc)$',
    ].join('|'),
  );
  function foreground(id) {
    return [...aliases.values(), ...installed.values()].find((app) => app && app.id === id);
  }
  function browserAction(line, frontId) {
    const current = foreground(frontId);
    const close =
      line.match(/^close (?:(?:the|my|a) )?(?:(?:current|active|this) )?tab(?: (?:in|on) (.+))?$/i) ||
      line.match(/^(?:in )?(.+?),? close (?:(?:the|my|a) )?(?:(?:current|active|this) )?tab$/i) ||
      line.match(/^close (?:the |my )?(.+?) tab$/i);
    if (close) {
      const app = close[1] ? resolve(close[1]) : current;
      if (app?.browser === 'chromium') return { action: 'closeTab', app: app.name };
    }
    const click = line.match(
      /^(?:click|press|tap)(?: on)? (?:the )?(.+?)(?: (?:button|link|control))?(?: (?:in|on) (.+))?$/i,
    );
    if (!click) return;
    const label = literal(click[1]);
    if (!label || label.length > 90 || /\b(?:and|then|twice|before|after|unless|instead)\b/i.test(label))
      return;
    const google = /^google(?: search)?$/i.test(click[2] || '');
    const app = click[2] && !google ? resolve(click[2]) : current;
    if (!app || (google && !app.browser)) return;
    if (
      !click[2] &&
      !/ (?:button|link|control)$/i.test(line) &&
      !/^(?:show more|show less|see more|read more|load more|continue|next|cancel)$/i.test(label)
    )
      return;
    return { action: 'pressControl', label, app: app.name };
  }
  function plan(prompt, frontId) {
    if (typeof prompt !== 'string' || prompt.length > 600 || /[\r\n]/.test(prompt)) return null;
    const command = prompt
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .replace(/^(?:hey )?astra[,!.]? /, '')
      .replace(/^(?:(?:can|could|would) you )?(?:please )?/, '')
      .replace(/(?:,? for me)?(?:,? please)?[?!.]*$/, '')
      .replace(/^open up /, 'open ')
      .replace(/^open another tab /, 'open a new tab ');
    // Do not turn a selection alone, a question or a longer workflow into
    // document creation. Both the app and creation intent must be explicit.
    if (blankPages.test(command)) return { action: 'newDocument', app: 'Pages' };
    const intent = browserAction(command, frontId);
    if (intent && intent.action === 'closeTab') return intent;
    const local = direct(
      prompt
        .trim()
        .replace(/^(?:hey )?astra[,!.]? /i, '')
        .replace(/^(?:(?:can|could|would) you )?(?:please )?/i, '')
        .replace(/[?!.]$/, ''),
    );
    if (local) return local;
    if (intent) return intent;
    const tab =
      command.match(
        /^(?:open|create|make) (?:(?:a|one) )?(?:new |blank )?tab (?:in|on|for|using|with) (.+)$/,
      ) ||
      command.match(/^(?:in )?([a-z ]+?),? (?:open|create|make) (?:(?:a|one) )?(?:new |blank )?tab$/) ||
      command.match(/^new tab (?:in|on) (.+)$/);
    const match = tab || command.match(/^(?:open|launch|activate|focus|switch to|bring up) (.+)$/);
    const target = resolve(match?.[1].replace(/^(?:the|my) /, ''));
    if (!target || (tab && !target.browser)) return null;
    return { action: tab ? 'newTab' : 'activateApp', app: target.name };
  }
  return { resolve, plan, foreground, setInstalledApps };
})();
if (typeof module !== 'undefined') module.exports = desktopCommands;
