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
    ['Mail', 'com.apple.mail', null, 'apple mail'],
    ['Preview', 'com.apple.Preview', null, 'apple preview'],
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
  const catalogIds = new Map();
  const installed = new Map();
  // Only a locally parsed app-close request carries this authority. Neither a
  // model tool payload nor a serialized copy can manufacture it.
  const quitTargets = new WeakMap();
  // Catalog aliases always take priority over untrusted app display names.
  function setInstalledApps(entries) {
    installed.clear();
    catalogIds.clear();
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
      catalogIds.set(target.id, target);
      for (const alias of [name, ...others]) aliases.set(alias.toLowerCase(), target);
    }
  }
  setInstalledApps([]);
  const orderedAliases = [...aliases.keys()].sort((a, b) => b.length - a.length);
  function resolve(name) {
    if (typeof name !== 'string') return;
    const key = name.trim().toLowerCase();
    return aliases.get(key) || installed.get(key);
  }
  // Spoken wrappers belong to launch requests only. Never strip words
  // from file paths, button labels, dictated text or arbitrary tool args.
  function launchRequest(prompt) {
    const line = requestText(prompt).replace(/\s+/g, ' ').replace(/(?:,? for me)?(?:,? please)?[?!.]*$/i, '');
    const match = line.match(/^(?:open(?: up)?|launch|activate|focus|switch to|bring up) (.+)$/i);
    if (!match) return;
    const raw = match[1].replace(/^(?:the|my) /i, '');
    const named = raw.match(/^(?:app|application) (?:called|named) (.+)$/i);
    const suffix = /(?: (?:app|application)|\.app)$/i;
    const explicit = !!named || suffix.test(raw);
    const name = literal(named ? named[1] : raw.replace(suffix, ''));
    if (!name || name.length > 64 || /[/:;]|(?:^| )(?:and then|then|instead|unless|afterwards)\b/i.test(name)) return;
    // Preserve actual names like "Sample App". A null entry is a collision,
    // so never reinterpret that name as a different, shorter app name.
    const exact = resolve(literal(raw));
    if (exact !== undefined) return { name, explicit, target: exact };
    if (!explicit) return;
    const target = resolve(name);
    if (target !== undefined) return { name, explicit, target };
    // Speech recognition can join or split words. Require a unique bundle
    // after removing word separators. Never use a substring or fuzzy match.
    const compact = (s) => s.normalize('NFC').toLowerCase().replace(/[\s-]+/g, '');
    const key = compact(name);
    let found;
    if (key.length >= 4) {
      for (const [label, app] of [...aliases, ...installed]) {
        if (compact(label) !== key) continue;
        if (!app || (found && found.id !== app.id)) return { name, explicit, target: null };
        found = app;
      }
    }
    return { name, explicit, target: found };
  }
  function appOperation(prompt, frontId) {
    const text = requestText(prompt).replace(/\s+/g, ' ').replace(/(?:,? for me)?(?:,? please)?[?!.]*$/i, '');
    if (/^(?:open(?: up)?|launch|activate|focus|show|bring up|switch to|go to|find) (?:the |my |a )?finder(?: app| application| window)?$/i.test(text))
      return { action: 'activateApp', app: 'Finder' };
    const close = text.match(/^(?:close|quit|exit) (.+)$/i);
    if (!close) {
      const launch = launchRequest(text);
      if (launch?.target) return { action: 'activateApp', app: launch.target.name };
      if (launch?.explicit || launch?.target === null)
        return { error: 'No unique app matches that name. Check Workspace → Rescan.' };
      return;
    }
    const name = close[1];
    if (/\b(?:tab|window|document|file|folder|tabs|windows)$/i.test(name)) return;
    const current = /^(?:(?:the|this|that|my) )?(?:(?:current|active|frontmost) )?(?:app|application)$/i.test(name);
    const requested = current ? null : launchRequest('open ' + name);
    const target = current ? foreground(frontId) : requested?.target;
    if (!target && !current && !requested?.explicit && requested?.target !== null) return;
    if (!target || resolve(target.name)?.id !== target.id)
      return { error: 'Name one running app to quit.' };
    if (['com.apple.finder', 'com.mrdulasolutions.astra-dock'].includes(target.id))
      return { error: 'Choose an app other than Finder or AstraOne to quit.' };
    const args = Object.freeze({ action: 'quitApp', app: target.name });
    quitTargets.set(args, { id: target.id, current });
    return args;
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
  function childItem(verb, raw, location) {
    const base = folder(location);
    const spoken = raw.replace(/^(?:the|my) /i, '');
    const named = spoken.match(/^(?:folder|directory) (?:called|named) (.+)$/i);
    const name = literal(named ? named[1] : spoken.replace(/ (?:folder|directory)$/i, '')).trim();
    if (
      !base || !name ||
      /[/:;"“”]|^\.{1,2}$|\b(?:then|afterwards|and (?:open|click|delete|run|move|type|send|close))\b/i.test(name)
    )
      return null;
    const open = /^(?:open(?: up)?|go to)$/i.test(verb);
    return { action: open ? 'openFolder' : 'revealItem', path: base + '/' + name };
  }
  function direct(line) {
    line = line.replace(/^open up /i, 'open ');
    const inFinder = line.replace(/ in (?:the )?finder$/i, '');
    // Preserve case and quotes. A second location or instruction cannot be
    // treated as part of the name of a single item.
    const first = inFinder.match(/^(?:on|in|from|inside) (.+?),? (open(?: up)?|go to|show|reveal|select) (.+)$/i);
    if (first) {
      if (compound.test(literal(first[3])) || /\b(?:on|in|from|under|inside)\b/i.test(first[3])) return null;
      return childItem(first[2], first[3], first[1]);
    }
    const go = inFinder.match(/^go to (.+)$/i);
    if (go && folder(go[1])) return { action: 'openFolder', path: folder(go[1]) };
    // A spoken location is separate from the literal item name. Only accept
    // one child of a known location, never a partial path or another step.
    const reveal = inFinder.match(/^(reveal|show|select|open|go to) (.+)$/i);
    if (reveal) {
      const item = literal(reveal[2]);
      const nested = reveal[2].match(/^(.+) (?:in|on|inside|under|from) (.+)$/i);
      if (nested) return childItem(reveal[1], nested[1], nested[2]);
      if (/^go to$/i.test(reveal[1])) return;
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
    const press = pressText(line).match(/^(?:press|click|tap)(?: on)? (?:the )?(.+?) (?:button|link|control) in (.+)$/i);
    const type = line.match(/^(?:type|insert) (.+) (?:in|into) (.+)$/i);
    const match = press || type;
    if (!match) return null;
    const app = resolve(match[2]);
    if (!app) return null;
    if (press) return { action: 'pressControl', label: literal(match[1]), app: app.name };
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
  // Skills are restricted to catalog identities. Never grant an installed app
  // a shortcut or insert its untrusted display name into model instructions.
  const skills = new Map();
  function skill(names, guidance, keys = []) {
    for (const name of names) skills.set(name, { guidance, keys });
  }
  const find = [
    /^(?:(?:open|show|bring up) (?:the )?)?find(?: bar| dialog| window| (?:on|in) (?:the |this )?page)?$/,
    'f',
  ];
  const editing = [
    [/^select all(?: (?:the )?text)?$/, 'a'],
    [/^undo(?: (?:that|the last (?:edit|change|action)))?$/, 'z'],
    [/^redo(?: (?:that|the last (?:edit|change|action)))?$/, 'z', ['cmd', 'shift']],
  ];
  const format = [
    [/^toggle bold(?:face)?$/, 'b'],
    [/^toggle italics?$/, 'i'],
    [/^toggle underlin(?:e|ing)$/, 'u'],
  ];
  const documentKeys = [...format, find, ...editing];
  const textAdvice =
    'Check the document and selection. Cmd+B/I/U toggle bold, italic and underline. Verify style before and after. Skip an already correct style and never repeat an unverified toggle.';
  skill(
    ['Pages'],
    'For one blank document use newDocument once and verify the editor opened. ' + textAdvice,
    documentKeys,
  );
  skill(['Microsoft Word'], 'Use the Home ribbon to check formatting. ' + textAdvice, documentKeys);
  skill(
    ['TextEdit'],
    'Formatting requires rich text. Leave plain text unchanged. ' + textAdvice,
    documentKeys,
  );
  skill(['Notes'], 'Check the note title and focus the body before inserting text. ' + textAdvice, [
    ...format,
    find,
    ...editing,
  ]);
  skill(
    ['Numbers', 'Microsoft Excel'],
    'Verify the sheet, table and selected range before editing. Cmd+F opens Find. Cmd+B/I/U toggle formatting. Check the resulting cells or formula bar before continuing.',
    [...format, find, ...editing],
  );
  skill(
    ['Keynote', 'Microsoft PowerPoint'],
    'Verify the slide and text box. Use inspect to distinguish the slide navigator from the canvas. Check the selection before editing.',
  );
  skill(
    ['Finder'],
    'Use openFolder for folders, revealItem for a known path and findFiles for name searches. Verify the folder or selected path. Cmd+1/2/3/4 changes the view.',
    [
      [/^(?:go|move) (?:up (?:one|a) (?:folder|level)|to (?:the )?(?:parent|enclosing) folder)$/, 'up'],
      [/^(?:switch to|show|use) (?:the )?icon view$/, '1'],
      [/^(?:switch to|show|use) (?:the )?list view$/, '2'],
      [/^(?:switch to|show|use) (?:the )?column view$/, '3'],
      [/^(?:switch to|show|use) (?:the )?gallery view$/, '4'],
    ],
  );
  skill(
    ['Preview'],
    'Confirm the PDF title. Option+Down/Up navigates to the next/previous page. Verify the page indicator after navigation. Cmd+F opens Find.',
    [
      find,
      [/^(?:go to )?(?:the )?next page$/, 'down', ['alt']],
      [/^(?:go to )?(?:the )?previous page$/, 'up', ['alt']],
    ],
  );
  skill(
    ['Mail'],
    'Cmd+N opens a blank message. Verify the compose window and exact To, Subject or body field before editing. Leave drafts unsent.',
    [
      [/^(?:compose|start) (?:a )?(?:blank|new) (?:email|message)$/, 'n'],
      [/^open (?:a )?new (?:mail )?viewer window$/, 'n', ['cmd', 'alt']],
    ],
  );
  skill(
    ['Aside', 'Google Chrome', 'Microsoft Edge', 'Brave Browser'],
    'Use newTab or selectTab for tab navigation. Verify the active tab and site. Distinguish page content from toolbar controls with webOnly and context.',
  );
  skill(
    ['Safari'],
    'Use newTab to open a tab. Verify the active site. Use inspect before targeting a page control.',
  );

  function skillFor(app) {
    const name = typeof app === 'string' ? app : app?.name;
    const alias = typeof name === 'string' ? aliases.get(name.trim().toLowerCase()) : undefined;
    const target = app?.id ? catalogIds.get(app.id) : alias || catalogIds.get(name);
    const profile = skills.get(target?.name);
    return profile ? target.name + '. ' + profile.guidance : '';
  }
  function shortcut(line, frontId) {
    // The entire request must match a single known shortcut. An explicit
    // unsupported destination never falls back to the foreground window.
    let target;
    if (line.startsWith('in ')) {
      for (const [alias, app] of aliases) {
        const prefix = 'in ' + alias;
        if (line.startsWith(prefix + ' ') || line.startsWith(prefix + ', ')) {
          target = app;
          line = line.slice(prefix.length).replace(/^,? /, '');
          break;
        }
      }
    } else {
      const suffix = line.match(/^(.+) in (.+)$/);
      target = suffix ? aliases.get(suffix[2]) : catalogIds.get(frontId);
      if (suffix) line = suffix[1];
    }
    const keys = skills.get(target?.name)?.keys;
    if (!keys?.length) return;
    // A desired style needs a selection readback, never a blind toggle.
    if (target.name === 'Pages' && target.id === frontId) {
      const request = line.match(
        /^(?:make (?:the )?(?:selected text|selection) (bold|italic|underlined)|(bold|italicize|underline) (?:the )?(?:selected text|selection))$/,
      );
      if (request) {
        const style = (request[1] || request[2]).replace('italicize', 'italic').replace('underlined', 'underline');
        return { action: 'formatSelection', app: 'Pages', style };
      }
    }
    if (line.startsWith('toggle ')) {
      const cells = ['Numbers', 'Microsoft Excel'].includes(target.name);
      const selection = cells
        ? / (?:on|for) (?:the )?(?:selection|selected text|selected cells?)$/
        : / (?:on|for) (?:the )?(?:selection|selected text)$/;
      line = line.replace(selection, '');
      line = line.replace(/^(toggle (?:bold|italic|italics|underline)) (?:formatting|style)$/, '$1');
    }
    for (const [pattern, key, modifiers = ['cmd']] of keys)
      if (pattern.test(line)) return { action: 'key', app: target.name, key, modifiers: [...modifiers] };
  }
  function locateText(line) {
    const match = line.match(/^(?:circle|highlight) (.+?) on (?:(?:my|the) )?screen$/i);
    if (!match) return null;
    const query = literal(match[1]).trim();
    if (
      !query ||
      query.length > 120 ||
      /[\x00-\x1f\x7f\u2028\u2029;,"“”&|]|[.!?]\s/.test(query) ||
      /\b(?:and|then|or|also|before|after|unless|instead|twice|while|followed by|on (?:my |the )?screen)\b/i.test(
        query,
      )
    )
      return null;
    return { action: 'locateText', query };
  }
  const numberWords =
    'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(
      ' ',
    );
  const ordinals =
    'first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth'.split(
      ' ',
    );
  function tabPosition(text) {
    const match = text.match(
      /^(?:(?:switch to|go to|move to|jump to|select|show(?: me)?|focus|activate|switch over to) )?(?:the )?(?:tab (?:number |#)?(\w+)|(\w+) tab)$/,
    );
    if (!match) return;
    const value = match[1] || match[2];
    if (['first', 'last', 'next', 'previous'].includes(value)) return value;
    if (value === 'prev' || value === 'prior') return 'previous';
    const index = (match[1] ? numberWords : ordinals).indexOf(value);
    if (index >= 0) return String(index + 1);
    const digits = value.match(/^([1-9]\d?)(st|nd|rd|th)?$/);
    if (!digits || (match[2] && !digits[2])) return;
    const n = Number(digits[1]);
    const suffix = n >= 11 && n <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th';
    if (!digits[2] || digits[2] === suffix) return digits[1];
  }

  // The caller supplies only a recently dispatched local command. Reconstruct
  // one safe navigation step instead of replaying arbitrary prior arguments.
  function followUp(line, current, last) {
    if ((!current?.browser && current?.name !== 'Preview') || last?.app !== current.name) return;
    const reverse = /^(?:the )?(?:other way|opposite direction)$/.test(line);
    const again = /^(?:again|once more|one more time|do (?:that|it) again)$/.test(line);
    const more = /^(?:scroll )?(?:(?:a little|a bit|a little bit|some) )?(?:more|further)$/.test(line);
    if (!reverse && !again && !more) return;
    if (
      last.action === 'selectTab' &&
      current.browser === 'chromium' &&
      !more &&
      ['next', 'previous'].includes(last.tab)
    ) {
      return {
        action: 'selectTab',
        app: current.name,
        tab: reverse ? (last.tab === 'next' ? 'previous' : 'next') : last.tab,
      };
    }
    if (last.action !== 'key' || !Array.isArray(last.modifiers)) return;
    const opposite = { pageup: 'pagedown', pagedown: 'pageup', up: 'down', down: 'up', '=': '-', '-': '=' };
    const zoom = ['=', '-'].includes(last.key) && last.modifiers.length === 1 && last.modifiers[0] === 'cmd';
    if (!zoom && (last.modifiers.length || !['pageup', 'pagedown', 'up', 'down'].includes(last.key))) return;
    let key = reverse ? opposite[last.key] : last.key;
    if (zoom && line.startsWith('scroll ')) return;
    if (!zoom && more && /^(?:scroll )?a /.test(line)) key = key.replace('page', '');
    return { action: 'key', app: current.name, key, modifiers: zoom ? ['cmd'] : [] };
  }

  // These phrases require a pinned local target. An expired, unsupported
  // correction must not become a fresh request to a model.
  function continuation(prompt) {
    const line = requestText(prompt).toLowerCase();
    const correction = line.replace(
      /^(?:(?:no|actually|sorry|correction|rather)[, ]+)?(?:i meant |make that |i mean |i wanted )?/,
      '',
    );
    if (correction !== line) {
      const position = correction.replace(/ instead$/, '');
      const tab = tabPosition(position.replace(/ one$/, ' tab')) ||
        tabPosition(position.replace(/^the /, '') + ' tab');
      if (tab) return { tab };
      if (/^(?:scroll )?(?:up|down)(?: a little)?$|^zoom (?:in|out)$/.test(correction))
        return { direction: correction };
    }
    if (/^(?:(?:the )?(?:other way|opposite direction)|again|once more|one more time|do (?:that|it) again|(?:scroll )?(?:(?:a little|a bit|a little bit|some) )?(?:more|further))$/.test(correction))
      return { repeat: correction };
  }
  const backgroundSuffix =
    /(?:,? (?:in the background|without switching (?:apps|applications)|without taking focus)|,? (?:and keep me|while i (?:stay|keep typing|keep working)) in (.+))$/i;
  function backgroundRequest(prompt) {
    return backgroundSuffix.test(requestText(prompt).replace(/(?:,? for me)?(?:,? please)?$/i, ''));
  }
  function helpRequest(prompt) {
    return /^(?:what can (?:i|you) do (?:here|in this app)|show (?:me )?(?:the )?(?:app shortcuts|commands for this app))$/i.test(requestText(prompt));
  }

  function navigation(line, frontId, last) {
    const current = catalogIds.get(frontId);
    const repeat = followUp(line, current, last);
    if (repeat) return repeat;
    const original = line;
    let target = current;
    // Strip at most one catalog app. Unknown or double destinations leave
    // unmatched words, so the request cannot fall through to a guessed app.
    const suffix = line.match(/^(.+) (?:in|on|using|with|for) (?:the |my )?(.+)$/);
    if (current?.browser && suffix && /^(?:this |current )?browser$/.test(suffix[2])) {
      line = suffix[1];
    } else if (suffix && aliases.has(suffix[2])) {
      target = aliases.get(suffix[2]);
      line = suffix[1];
    } else {
      const prefix = line.replace(/^(?:in|on) (?:the |my )?/, '');
      for (const name of orderedAliases) {
        if (prefix.startsWith(name + ' ') || prefix.startsWith(name + ', ')) {
          target = aliases.get(name);
          line = prefix.slice(name.length).replace(/^,? /, '');
          break;
        }
      }
    }
    line = line.replace(/^open up /, 'open ');
    const browserTab = line.match(/^(?:switch|change|set) (.+?) to ((?:the )?(?:tab .+|.+ tab))$/);
    if (browserTab && line === original) {
      const browser = aliases.get(browserTab[1]);
      const tab = tabPosition(browserTab[2]);
      if (browser?.browser === 'chromium' && tab)
        return { action: 'selectTab', app: browser.name, tab };
    }
    const named = line.match(
      /^(?:(?:open|create|make|add|start) (?:a |one )?)?(?:new |blank |another )?(.+?) tab$/,
    );
    if (
      named &&
      aliases.get(named[1])?.browser &&
      line === original &&
      /^(?:new|open|make|create|add|start|another|blank) /.test(line)
    )
      return { action: 'newTab', app: aliases.get(named[1]).name };
    if (!target) return;
    const key = (key, modifiers = ['cmd']) => ({ action: 'key', app: target.name, key, modifiers });
    if (target.browser) {
      if (
        /^(?:(?:open|create|make|add|start|give me|open me) (?:(?:a|one|another|one more) )?(?:new |blank |new blank )?tab|(?:new|another|one more|blank|new blank) tab)$/.test(
          line,
        )
      )
        return { action: 'newTab', app: target.name };
      const tab = tabPosition(line);
      if (tab && target.browser === 'chromium') return { action: 'selectTab', app: target.name, tab };
      if (
        /^(?:reload|refresh)(?: (?:this |the |my )?(?:current |active )?(?:tab|page|website|site))?$/.test(
          line,
        )
      )
        return key('r');
      if (/^(?:focus|select|go to|highlight) (?:the )?(?:address|url|location) bar$/.test(line))
        return key('l');
      if (/^(?:go to )?(?:the )?(?:previous|next) page$/.test(line))
        return key(line.endsWith('previous page') ? '[' : ']');
      if (
        /^go (back|forward)(?: (?:one |a )?page)?$/.test(line) &&
        (line.endsWith('page') || (target.browser === 'chromium' && target.id === frontId))
      )
        return key(line.startsWith('go back') ? '[' : ']');
      if (find[0].test(line)) return key('f');
      if (/^select all(?: (?:the )?text)?$/.test(line)) return key('a');
    }
    if (!target.browser && target.name !== 'Preview') return;
    if (/^zoom (?:in|out)(?: (?:one step|once|a little))?$/.test(line))
      return key(line.startsWith('zoom in') ? '=' : '-');
    if (
      target.browser &&
      /^(?:reset (?:the )?zoom|zoom (?:back )?to (?:100%|100 percent|normal))$/.test(line)
    )
      return key('0');
    const scroll = line.match(
      /^(?:scroll(?: (?:this |the )?page)? (up|down)(?: (a little(?: bit)?(?: more)?|a bit(?: more)?|slightly|one page|a page|more|further|again))?|page (up|down))$/,
    );
    if (scroll) {
      const small = /^(a little|a bit|slightly)/.test(scroll[2]);
      return key((small ? '' : 'page') + (scroll[1] || scroll[3]), []);
    }
    const edge = line.match(
      /^(?:scroll|go|jump)(?: all the way)?(?: (?:up|down))? to (?:the )?(top|bottom)(?: of (?:the |this )?page)?$/,
    );
    if (edge && !/down to (?:the )?top|up to (?:the )?bottom/.test(line))
      return key(edge[1] === 'top' ? 'home' : 'end', []);
  }

  const plusLabel = /^(?:plus(?: sign| symbol)?|[+＋➕])(?: icon)?$/iu;
  // In “Copy Link”, Link is part of the accessible name. Keep the
  // role suffix optional without accidentally pressing a separate Copy button.
  function pressText(line) {
    return line.replace(
      /^((?:click|press|tap|hit)(?: on)? (?:the )?(?:copy|share|insert|edit|remove|get) link)(?=$| (?:in|on|under|within|beneath) )/i,
      '$1 button',
    );
  }
  function browserAction(line, frontId) {
    line = pressText(line);
    const current = foreground(frontId);
    // "The tab I'm looking at" is intentionally foreground-only. A named
    // background browser must use "the active tab in <app>" instead.
    if (
      current?.browser === 'chromium' &&
      /^(?:close|shut|get rid of) (?:this tab|the (?:current|active) tab|the tab (?:i am|i['’]m) (?:looking at|on|using))$/.test(line)
    )
      return { action: 'closeTab', app: current.name };
    if (current) {
      const add = line.match(/^(?:hit|click|press|tap)(?: on)? (?:the )?(?:little |small )?(\S+(?: (?:sign|symbol))?)(?: (?:button|icon))?$/);
      if (add && plusLabel.test(add[1])) return { action: 'pressControl', label: '+', app: current.name };
    }
    // Preserve the heading for disclosures. Do not infer which group to
    // expand from an open-ended request such as "the rest of the results".
    const disclosure = line.match(
      /^(?:click|press|tap)(?: on)? (?:the )?(show more|show less|see more|read more)(?: button)? (?:in|under|within|beneath) (?:the )?(.+?) section(?: in (.+))?$/,
    );
    if (disclosure) {
      const app = disclosure[3] ? aliases.get(disclosure[3]) : current;
      const context = exactName(disclosure[2]);
      if (app?.browser && context)
        return { action: 'pressControl', app: app.name, label: disclosure[1], context, webOnly: true };
      return null;
    }
    const scoped = line.match(
      /^(?:click|press|tap)(?: on)? (?:the )?(.+?)(?: (?:button|link|control))? (?:under|beneath|within) (?:the )?(.+?)(?: in (.+))?$/,
    );
    if (scoped && !/\b(?:and|then|unless|instead|twice|before|after)\b/.test(line)) {
      const app = scoped[3] ? resolve(scoped[3]) : current;
      if (app)
        return {
          action: 'pressControl',
          app: app.name,
          label: literal(scoped[1]),
          context: literal(scoped[2]),
          ...(app.browser && { webOnly: true }),
        };
    }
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
    const plus = plusLabel.test(label);
    if (!label || label.length > 90 || /\b(?:and|then|twice|before|after|unless|instead)\b/i.test(label))
      return;
    const google = /^google(?: search)?$/i.test(click[2] || '');
    const app = click[2] && !google ? resolve(click[2]) : current;
    if (!app || (google && !app.browser)) return;
    if (
      !click[2] && !plus &&
      !/ (?:button|link|control)$/i.test(line) &&
      !/^(?:show more|show less|see more|read more|load more|continue|next|cancel)$/i.test(label) &&
      !plainPressLabel(line)
    )
      return;
    return { action: 'pressControl', label: plus ? '+' : label, app: app.name, ...(plus && google && {webOnly:true}) };
  }
  function requestText(prompt) {
    if (typeof prompt !== 'string' || prompt.length > 600 || /[\x00-\x1f\x7f\u2028\u2029]/.test(prompt))
      return '';
    return prompt
      .trim()
      .replace(/^(?:hey[,!]? )?astra[,!.:?]? /i, '')
      .replace(/^(?:(?:can|could|would) you )?(?:please )?/i, '')
      .replace(/[?!.]$/, '');
  }
  // This grammar accepts exact labels only, never positional guesses or a
  // second instruction hidden in the name or unquoted replacement text.
  const compound =
    /[;,"“”&|!?]|[.]\s|\b(?:and|then|or|if|when|unless|before|after|while|except|instead|not|never|also|either|both|without|twice|otherwise|but|once|only|provided|don't|don’t|leave|keep|submit|send|click|press|tap|delete|fill|expand|close)\b/i;
  const ordinal =
    /\b(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|last|next|previous|\d+(?:st|nd|rd|th))\b/i;
  function exactName(raw) {
    const name = literal(raw).trim();
    if (!name || name.length > 120 || compound.test(name) || /\b(?:in|under|beneath|within)\b/i.test(name))
      return;
    if (/^(?:it|this|that|same|other|one|section|field|button|all|each|#?\d+)$/i.test(name)) return;
    if (ordinal.test(name) && !/^(?:first|last) name$/i.test(name)) return;
    return name;
  }
  function namedFill(line, current, sequence = false) {
    const fill = line.match(/^fill (?:in )?(?:the )?(.+?) (?:field|box)(?: in (.+?))? with (.+)$/i);
    if (!fill) return null;
    const app = fill[2] ? resolve(fill[2]) : current;
    if (!app || (!fill[2] && !app.browser) || (sequence && (!app.browser || app.id !== current.id)))
      return null;
    const label = exactName(fill[1]);
    const raw = fill[3].trim();
    const text = literal(raw);
    if (!label || !text.trim() || text.length > 300 || /["“”]/.test(text)) return null;
    if (/\b(?:passcode|password|pin|credential|secret|token|security code|api key)\b/i.test(label))
      return null;
    if (text === raw && (compound.test(raw) || /\b(?:in|into|with|provided|followed by)\b/i.test(raw)))
      return null;
    return {
      action: 'fillField',
      app: app.name,
      label,
      text,
      ...((!fill[2] || sequence) && { webOnly: true }),
    };
  }

  // Only press one explicitly scoped disclosure or editing control, then fill one field
  // in that browser. A trailing exclusion is a constraint, never a third step.
  function planSequence(prompt, frontId) {
    const request = requestText(prompt);
    const exclusion = request.match(/\. (?:leave|keep) (?:the )?(.+?)(?: section)? (?:closed|collapsed)$/i);
    const steps = (exclusion ? request.slice(0, exclusion.index) : request).split(
      /,? (?:and then|then|and) (?=fill )/i,
    );
    if (steps.length !== 2) return null;
    const expand = steps[0].match(
      /^expand (?:the )?(.+?)(?: section)? (?:using|with) (?:its |the )?(?:show more|"show more"|“show more”) button(?: in (.+))?$/i,
    );
    const click = steps[0].match(
      /^(?:click|press|tap)(?: on)? (?:the )?(?:show more|"show more"|“show more”)(?: button)? (?:under|beneath|within) (?:the )?(.+?)(?: section)?(?: in (.+))?$/i,
    );
    const reveal = steps[0].match(
      /^(?:click|press|tap)(?: on)? (?:the )?(show details|more options|edit|edit details|customize|expand)(?: button)? (?:under|beneath|within) (?:the )?(.+?)(?: section)?(?: in (.+))?$/i,
    );
    const first = expand || click || (reveal && [reveal[0], reveal[2], reveal[3]]);
    if (!first) return null;
    const app = first[2] ? resolve(first[2]) : catalogIds.get(frontId);
    const context = exactName(first[1]);
    if (!app?.browser || !context) return null;
    const fill = namedFill(steps[1], app, true);
    if (!fill) return null;
    if (exclusion) {
      const leave = exactName(exclusion[1]);
      if (!leave || [context, fill.label].some((name) => name.toLowerCase() === leave.toLowerCase()))
        return null;
    }
    return [
      { action: 'pressControl', app: app.name, label: reveal?.[1] || 'Show more', context, webOnly: true },
      fill,
    ];
  }
  // "Click View Report" names a control just as precisely as "Click the
  // View Report button". Keep key combos, relative positions, app names and
  // sequences out of this path. The AX press must still prove an exact match.
  function plainPressLabel(line) {
    const match = pressText(line).match(/^(click|tap|hit|press)(?: on)? (?:the )?(.+?)(?: (button|link|control))?$/i);
    if (!match) return null;
    const [, verb, raw, kind] = match;
    if (!kind && /^(?:press|hit)$/i.test(verb) && (!/\s/.test(raw) ||
      /\b(?:cmd|command|option|shift|control|ctrl|alt|key|space|return|escape|enter|fn)\b/i.test(raw))) return null;
    if (/\b(?:on|near|above|below|again|beside|next to|right of|left of|at|that|this|here|there|me|it|paired page)\b/i.test(raw)) return null;
    if (plusLabel.test(raw)) return '+';
    const label = exactName(raw);
    return label && label.length <= 90 ? label : null;
  }
  // Keep the display qualifier separate from both the app and the label.
  // A malformed scoped click must not become an unscoped model request.
  function displayPress(prompt, frontId) {
    const line = requestText(prompt).trim().replace(/\s+/g, ' ').replace(/,? please$/i, '');
    const side = /\b(left|right)(?:[- ]hand)? (?:display|monitor|screen)\b/gi;
    const matches = [...line.matchAll(side)];
    if (!matches.length) {
      const label = plainPressLabel(line);
      return label ? { frontId, label } : null;
    }
    if (!/\b(?:click|press|tap|hit)\b/i.test(line)) return null;
    const invalid = { invalid: true };
    if (matches.length !== 1) return invalid;
    const [name, direction] = matches[0];
    const [before, after] = line.split(name);
    const command = !after && / (?:on|in) (?:(?:the|my) )?$/i.test(before)
      ? before.replace(/ (?:on|in) (?:(?:the|my) )?$/i, '')
      : /^(?:(?:on|in) )?(?:(?:the|my) )?$/i.test(before) ? after.replace(/^,? */, '') : '';
    const click = pressText(command).match(/^(?:click|press|tap|hit)(?: on)? (?:the )?(.+?)(?: (?:button|link|control))?$/i);
    if (!click || /\b(?:on|in|under|near|above|below|except|twice|again|don't|never)\b/i.test(click[1])) return invalid;
    const label = exactName(click[1]);
    if (!label || label.length > 90) return invalid;
    return { side: direction.toLowerCase(), label: plusLabel.test(label) ? '+' : label };
  }
  function plan(prompt, frontId, lastAction) {
    const request = requestText(prompt);
    if (!request) return null;
    if (/^fill /i.test(request)) return namedFill(request, catalogIds.get(frontId));
    if (/^(?:circle|highlight) /i.test(request)) return locateText(request);
    const command = prompt
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .replace(/^(?:hey )?astra[,!.]? /, '')
      .replace(/^(?:(?:can|could|would) you )?(?:please )?/, '')
      .replace(/(?:,? for me)?(?:,? please)?[?!.]*$/, '')
      .replace(/^open up /, 'open ');
    // Do not turn a selection alone, a question or a longer workflow into
    // document creation. Both the app and creation intent must be explicit.
    if (blankPages.test(command)) return { action: 'newDocument', app: 'Pages' };
    if (/^(?:click|tap|press) /.test(command)) {
      const navigationLabel =
        /^(?:click|tap|press)(?: on)? (?:the )?(?:next|previous)(?: (?:button|link|control))?(?: in [a-z ]+)?$/;
      if (
        /\b(?:fill|then|unless|if|when)\b/.test(command) ||
        (ordinal.test(command) && !navigationLabel.test(command))
      )
        return null;
    }
    if (backgroundRequest(prompt)) {
      const constraint = command.match(backgroundSuffix);
      if (!constraint) return null;
      const stay = constraint[1] && aliases.get(constraint[1]);
      if (constraint[1] && (!stay || stay.id !== frontId)) return null;
      const base = command.slice(0, constraint.index);
      // Deliberately omit frontId. Only an explicit browser name is valid.
      const action = navigation(base) || browserAction(base);
      if (['newTab', 'selectTab', 'closeTab'].includes(action?.action) && action.app !== stay?.name &&
          resolve(action.app)?.browser === 'chromium') return { ...action, background: true };
      return null;
    }
    const next = continuation(prompt);
    if (next) {
      const app = catalogIds.get(frontId);
      if (!app || lastAction?.app !== app.name || lastAction.background) return null;
      if (next.tab && lastAction.action === 'selectTab' && app.browser === 'chromium')
        return { action: 'selectTab', app: app.name, tab: next.tab };
      if (next.direction && lastAction.action === 'key') {
        const zoom = next.direction.startsWith('zoom');
        if (zoom ? !['=', '-'].includes(lastAction.key) : !['up', 'down', 'pageup', 'pagedown'].includes(lastAction.key))
          return null;
        return navigation(zoom ? next.direction : 'scroll ' + next.direction.replace(/^scroll /, ''), frontId);
      }
      return next.repeat ? followUp(next.repeat, app, lastAction) || null : null;
    }
    const fast = navigation(command, frontId, lastAction);
    if (fast) return fast;
    const intent = browserAction(command, frontId);
    if (intent?.action === 'pressControl' && plusLabel.test(intent.label))
      return { ...intent, label: '+' };
    if (intent && (intent.context || intent.action === 'closeTab')) return intent;
    const local = shortcut(command, frontId) || direct(request);
    if (local) return local;
    if (intent) return intent;
    const operation = appOperation(request, frontId);
    return operation?.action ? operation : null;
  }
  // A phrase is only invoked with "Run shortcut", in the chosen foreground
  // app. Re-parse saved commands locally on every use. Never relay stored
  // command text to a provider or use it as text to type into an application.
  function shortcutApps() {
    return [...skills.keys()];
  }
  function shortcutRequest(prompt) {
    return /^run (?:the )?shortcut\b/i.test(requestText(prompt));
  }
  function workflowRequest(prompt) {
    return typeof prompt === 'string' &&
      /^(?:(?:hey )?astra[,!.]? )?(?:(?:can|could|would) you )?(?:please )?run (?:the )?workflow\b/i.test(prompt.trim());
  }
  function shortcutSettings(value) {
    if (typeof value?.app !== 'string' || typeof value.phrase !== 'string' || typeof value.command !== 'string')
      return null;
    const app = aliases.get(value.app.trim().toLowerCase());
    if (!skills.has(app?.name) || /[\x00-\x1f\x7f\u2028\u2029]/.test(value.phrase + value.command)) return null;
    const phrase = value.phrase.trim().replace(/ +/g, ' ');
    const command = value.command.trim();
    if (
      !/^[\p{L}\d][\p{L}\d '’-]{0,35}$/u.test(phrase) ||
      /\b(?:stop|cancel|run|shortcut|then|and|or|unless|password|passcode|token|secret|pin)\b/i.test(phrase) ||
      command.length > 160 || continuation(command) || backgroundRequest(command) ||
      /\b(?:password|passcode|api key|secret|token|credential|pin)\b/i.test(command)
    )
      return null;
    const action = plan(command, app.id);
    if (!action || (action.app && action.app !== app.name)) return null;
    const folder = app.name === 'Finder' && action.action === 'openFolder' &&
      Object.values(folders).some(base => action.path === base || (
        action.path.startsWith(base + '/') && /^[\p{L}\d][\p{L}\d ._'’-]*$/u.test(action.path.slice(base.length + 1))
      ));
    const disclosure = action.action === 'pressControl' && action.webOnly &&
      /^(?:show more|show less)$/.test(action.label) && exactName(action.context || '');
    const safeKey = action.action === 'key' && !['z', 'n'].includes(action.key);
    if (!folder && !disclosure && !safeKey && !['newTab', 'selectTab', 'newDocument'].includes(action.action))
      return null;
    return { app: app.name, phrase, command };
  }
  function planShortcut(prompt, frontId, shortcuts) {
    const app = catalogIds.get(frontId);
    if (!app || !Array.isArray(shortcuts) || !shortcutRequest(prompt)) return null;
    const phrase = requestText(prompt).replace(/^run (?:the )?shortcut /i, '').replace(/ +/g, ' ').toLowerCase();
    const matches = shortcuts.slice(0, 24).map(shortcutSettings).filter(
      item => item?.app === app.name && item.phrase.toLowerCase() === phrase,
    );
    return matches.length === 1 ? plan(matches[0].command, frontId) : null;
  }

  // A saved routine is an explicit pair of labels. Its value is supplied at
  // invocation, never retained in preferences or interpreted as another step.
  function routineSettings(value) {
    const valid = (s) => typeof s === 'string' && /^[\p{L}\d][\p{L}\d '-]{0,47}$/u.test(s) && exactName(s);
    if (!valid(value?.section) || !valid(value?.field)) return null;
    const { section, field } = value;
    if (
      !planSequence(
        'Click Show more under ' + section + ' then fill the ' + field + ' field with Sample',
        resolve('Aside').id,
      )
    )
      return null;
    return { section, field };
  }
  function routineRequest(prompt) {
    return (
      typeof prompt === 'string' &&
      /^(?:(?:hey )?astra[,!.]? )?(?:(?:can|could|would) you )?(?:please )?run (?:the )?(?:aside )?routine\b/i.test(prompt.trim())
    );
  }
  function planRoutine(prompt, frontId, settings) {
    if (!routineRequest(prompt)) return;
    const config = routineSettings(settings);
    const match = requestText(prompt).match(/^run (?:the )?(?:aside )?routine with (.+)$/i);
    if (!config || !match || frontId !== resolve('Aside').id) return null;
    const steps = planSequence(
      'Click Show more under ' +
        config.section +
        ' then fill the ' +
        config.field +
        ' field with ' +
        match[1],
      frontId,
    );
    if (
      steps?.[0].context !== config.section ||
      steps?.[1].label !== config.field ||
      steps[1].text !== literal(match[1])
    )
      return null;
    return steps;
  }
  return {
    resolve,
    launchRequest,
    appOperation,
    quitTarget: (args) => quitTargets.get(args),
    plan,
    planSequence,
    displayPress,
    requestText,
    continuation,
    backgroundRequest,
    helpRequest,
    foreground,
    shortcutApps,
    workflowRequest,
    shortcutRequest,
    shortcutSettings,
    planShortcut,
    setInstalledApps,
    skillFor,
    routineSettings,
    routineRequest,
    planRoutine,
  };
})();
if (typeof module !== 'undefined') module.exports = desktopCommands;
