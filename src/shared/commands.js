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
    const press = line.match(/^(?:press|click|tap)(?: on)? (?:the )?(.+?) (?:button|link|control) in (.+)$/i);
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
  const find = [/^(?:open|show) (?:the )?find(?: bar| dialog| window)?$/, 'f'];
  const format = [
    [/^toggle bold(?:face)?$/, 'b'],
    [/^toggle italics?$/, 'i'],
    [/^toggle underlin(?:e|ing)$/, 'u'],
  ];
  const documentKeys = [...format, find, [/^select all(?: text)?$/, 'a']];
  const textAdvice =
    'Check the document and selection first. Cmd+B/I/U toggle bold, italic and underline. Verify the style before and after. Never repeat an unverified toggle.';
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
  ]);
  skill(
    ['Numbers', 'Microsoft Excel'],
    'Verify the sheet, table and selected range before editing. Cmd+F opens Find. Cmd+B/I/U toggle formatting. Check the resulting cells or formula bar before continuing.',
    [...format, find],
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
    if (line.startsWith('toggle ')) {
      const cells = ['Numbers', 'Microsoft Excel'].includes(target.name);
      const selection = cells
        ? / (?:on|for) (?:the )?(?:selection|selected text|selected cells?)$/
        : / (?:on|for) (?:the )?(?:selection|selected text)$/;
      line = line.replace(selection, '');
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
  function browserAction(line, frontId) {
    const current = foreground(frontId);
    const select = line.match(
      /^(?:(?:(?:switch|go|move) to|select) (?:the )?)?(?:(next|previous|first|last) tab|tab (?:number )?([1-9]\d?))(?: in (.+))?$/,
    );
    if (select) {
      const app = select[3] ? resolve(select[3]) : current;
      if (app?.browser === 'chromium')
        return { action: 'selectTab', app: app.name, tab: select[1] || select[2] };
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
  function requestText(prompt) {
    if (typeof prompt !== 'string' || prompt.length > 600 || /[\x00-\x1f\x7f\u2028\u2029]/.test(prompt))
      return '';
    return prompt
      .trim()
      .replace(/^(?:hey )?astra[,!.]? /i, '')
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
  function plan(prompt, frontId) {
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
      .replace(/^open up /, 'open ')
      .replace(/^open another tab /, 'open a new tab ');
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
    const intent = browserAction(command, frontId);
    if (intent && (intent.context || ['closeTab', 'selectTab'].includes(intent.action))) return intent;
    const local = shortcut(command, frontId) || direct(request);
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
  return { resolve, plan, planSequence, foreground, setInstalledApps, skillFor };
})();
if (typeof module !== 'undefined') module.exports = desktopCommands;
