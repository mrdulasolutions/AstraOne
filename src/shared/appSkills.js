'use strict';

// Static guidance for known bundles. Profiles only rank observations and
// explain the workflow. They cannot generate input or grant permission.
const { resolve } = require('./commands');
const identities = new Map();
const profiles = [];

function register(name, category, summary, examples, verification, cues, route) {
  const { id } = resolve(name);
  const profile = Object.freeze({
    id,
    name,
    category,
    summary,
    examples: Object.freeze(examples),
    controls: Object.freeze([...new Set(cues.flatMap((cue) => cue.labels))]),
    verification,
  });
  const entry = { profile, cues, route };
  identities.set(id, entry);
  // Both editions use the same control conventions.
  if (['Pages', 'Numbers', 'Keynote'].includes(name)) {
    identities.set('com.apple.' + name, entry);
    identities.set('com.apple.iWork.' + name, entry);
  }
  profiles.push(profile);
}

const address = {
  when: /\b(?:address bar|url bar|location bar|omnibox|website address)\b/i,
  labels: ['Address and search bar', 'Address bar'],
  scope: 'toolbar',
  role: 'field',
  hint: 'Check the browser toolbar. Web forms can have identical labels.',
};
const page = {
  when: /\b(?:website|web page|on (?:the |this )?page|section|under|show more|form|field|box)\b/i,
  labels: ['Show more', 'Show less'],
  scope: 'page',
  hint: 'Use webOnly for page controls. Match the heading as context for duplicate labels.',
};
const tabs = {
  when: /\btabs?\b/i,
  labels: ['New Tab', 'Search Tabs'],
  scope: 'toolbar',
  hint: 'Identify the active browser window and confirm the tab position before switching.',
};
const find = {
  when: /\b(?:search|find)\b/i,
  labels: ['Search', 'Find'],
  role: 'field',
  hint: 'Distinguish the search box from the editable content.',
};
for (const name of ['Aside', 'Google Chrome', 'Microsoft Edge', 'Brave Browser']) {
  register(
    name,
    'Browsers',
    'Open or switch tabs, fill named fields, and find a button in a specific section of a page.',
    ['Open a new tab in ' + name, 'Switch to tab 2 in ' + name],
    'Check the active tab and the intended site before editing a form.',
    [address, page, tabs],
    'Use newTab or selectTab for browser tabs. Match page controls by label and section.',
  );
}
register(
  'Safari',
  'Browsers',
  'Open a tab, focus the address bar, or navigate a page within the current tab group.',
  ['Open a new tab in Safari', 'Focus the address bar in Safari'],
  'Check the active tab and Smart Search Field separately from the page.',
  [
    { ...address, labels: ['Smart Search Field', 'Address bar'] },
    page,
    { ...tabs, labels: ['New Tab', 'Tab Overview'] },
  ],
  'Use newTab for a new tab. Inspect the selected tab group.',
);

register(
  'Finder',
  'Files',
  'Open a folder, reveal a file by path, or search for a name.',
  ['Open Downloads in Finder', 'Switch to list view in Finder'],
  'Check the enclosing folder and selected path, especially for duplicate names.',
  [
    {
      when: /\b(?:view|columns?|gallery|icons?|list)\b/i,
      labels: ['Icon View', 'List View', 'Column View', 'Gallery View'],
      sections: ['Toolbar', 'View'],
      hint: 'Check the selected view segment in the toolbar.',
    },
    {
      when: /\b(?:folder|downloads|documents|desktop|sidebar)\b/i,
      labels: ['Downloads', 'Documents', 'Desktop'],
      sections: ['Favorites', 'Sidebar'],
      hint: 'A sidebar favorite and a file can share a name. Verify the path.',
    },
    find,
  ],
  'Use openFolder to navigate, revealItem for an exact path and findFiles for a name search.',
);
register(
  'Preview',
  'Files',
  'For PDFs, navigate one page at a time. Distinguish the page number from the search box.',
  ['Next page in Preview', 'Zoom in once in Preview'],
  'Check the PDF title and page indicator. A zoom change does not confirm a page change.',
  [
    {
      when: /\b(?:pages?|thumbnails?)\b/i,
      labels: ['Page', 'Page Number', 'Thumbnails'],
      sections: ['Toolbar'],
      hint: 'Use the page indicator to verify navigation, even in continuous scroll.',
    },
    { when: /\bzoom\b/i, labels: ['Zoom In', 'Zoom Out'], role: 'button' },
    find,
  ],
);

const formatting = {
  when: /\b(?:format|bold|italic|italics|underline|font|style)\b/i,
  labels: ['Bold', 'Italic', 'Underline'],
  role: 'button',
  hint: 'Inspect the current style before toggling. Never repeat a toggle to check its effect.',
};
const body = {
  when: /\b(?:body|insert|type|editor|document text)\b/i,
  labels: ['Document', 'Body', 'Text'],
  role: 'editor',
  hint: 'Confirm an insertion point in the body before typing. A named field replacement overwrites its contents.',
};
register(
  'Pages',
  'Documents',
  'Create a blank document, enter text, and change the style of a selection.',
  ['Create a blank document in Pages', 'Toggle bold in Pages'],
  'Verify the editor opened and the selection still belongs to this document.',
  [
    {
      when: /\b(?:blank|template|new document)\b/i,
      labels: ['Blank', 'Create'],
      sections: ['Basic', 'Template Chooser'],
      hint: 'The blank document action handles template selection and creation. Do not press Create again.',
    },
    { ...formatting, sections: ['Format', 'Text', 'Style'] },
    body,
    find,
  ],
  'Use newDocument once for a blank document. Check the body before inserting text.',
);
register(
  'Microsoft Word',
  'Documents',
  'Use the Home ribbon for formatting. Check which document and text selection are active.',
  ['Toggle underline in Word', 'Show the Find bar in Word'],
  'Verify the selected text or style, keeping the navigation pane separate from the body.',
  [{ ...formatting, sections: ['Home', 'Font', 'Ribbon'] }, body, { ...find, sections: ['Navigation'] }],
);
register(
  'TextEdit',
  'Documents',
  'Check plain or rich text mode before formatting. Keep the existing document format.',
  ['Select all text in TextEdit', 'Show Find in TextEdit'],
  'Verify the affected text range in the active document.',
  [body, formatting, find],
);
register(
  'Notes',
  'Documents',
  'Confirm the selected note before typing. Distinguish the note body from the list search.',
  ['Show Find in Notes', 'Toggle italics in Notes'],
  'Check that the intended note is still open and the edit appears in the body.',
  [
    { ...body, labels: ['Note', 'Note body', 'Text'] },
    { when: /\b(?:list|checklist|check item)\b/i, labels: ['Checklist'], role: 'button' },
    formatting,
    find,
  ],
);

const formula = {
  when: /\b(?:formula|equation|function|calculation)\b/i,
  labels: ['Formula Bar', 'Formula Editor', 'Insert Function'],
  hint: 'Confirm the selected cell address and distinguish a formula from its displayed value.',
};
register(
  'Microsoft Excel',
  'Spreadsheets',
  'Identify the workbook, sheet and selected range. Use the Name Box for cell addresses.',
  ['Show Find in Excel', 'Toggle bold on the selected cells in Excel'],
  'Confirm the cell address and value in the formula bar before moving on.',
  [
    formula,
    { when: /\b(?:address|cells?|range|name box)\b/i, labels: ['Name Box'], role: 'field' },
    { ...formatting, sections: ['Home', 'Font'] },
    find,
  ],
);
register(
  'Numbers',
  'Spreadsheets',
  'Identify the sheet, table and selected range. One sheet can hold several tables.',
  ['Show Find in Numbers', 'Toggle underline in Numbers'],
  'Verify the table name and selected cells before changing values or formatting.',
  [
    formula,
    { when: /\b(?:tables?|cells?|range|sheets?)\b/i, labels: ['Table', 'Cell', 'Sheet'], sections: ['Format'] },
    { ...formatting, sections: ['Format', 'Text'] },
    find,
  ],
);

for (const [name, pane] of [
  ['Keynote', 'Navigator'],
  ['Microsoft PowerPoint', 'Thumbnails'],
]) {
  register(
    name,
    'Presentations',
    'Choose the slide in ' + pane + ' before entering its text box. Keep speaker notes separate.',
    ['Open ' + name, 'Type “Project update” in ' + name],
    'Verify the slide number, text box and insertion point on the canvas.',
    [
      {
        when: /\b(?:speaker notes|presenter notes|notes pane)\b/i,
        labels: ['Presenter Notes', 'Notes'],
        role: 'editor',
      },
      { when: /\b(?:slide|thumbnail|navigator)\b/i, labels: [pane, 'New Slide'], sections: [pane] },
      body,
    ],
  );
}
register(
  'Mail',
  'Communication',
  'Open a blank draft and match each field in the compose window. Leave drafts unsent.',
  ['Compose a new email in Mail', 'Open a new viewer window in Mail'],
  'Check the intended recipients and subject in the same draft.',
  [
    {
      when: /\bsubject\b/i,
      labels: ['Subject'],
      role: 'field',
      sections: ['Compose', 'Headers', 'New Message'],
    },
    {
      when: /\b(?:recipients?|to field|cc|bcc)\b/i,
      labels: ['To', 'Cc', 'Bcc'],
      role: 'field',
      sections: ['Headers'],
      hint: 'Address suggestions are ambiguous until the intended recipient is confirmed.',
    },
    { ...body, labels: ['Message Body', 'Message'] },
    { when: /\b(?:compose|draft|new message)\b/i, labels: ['New Message', 'Compose'], role: 'button' },
    find,
  ],
);

function entryFor(app) {
  // A supplied bundle ID is authoritative. Never let an arbitrary installed
  // app inherit a built-in profile through a matching display name.
  if (app && typeof app === 'object' && 'id' in app) return identities.get(app.id);
  const name = typeof app === 'string' ? app : app?.name;
  if (typeof name !== 'string') return;
  if (identities.has(name)) return identities.get(name);
  const target = resolve(name);
  const entry = identities.get(target?.id);
  if (entry?.profile.name === target?.name) return entry;
}
function listProfiles() {
  return profiles.slice();
}
function profileFor(app) {
  return entryFor(app)?.profile || null;
}
// A replacement may itself name a different control. Ignore the value when
// deciding what to search for or which app-specific hints to show.
function targetQuery(query) {
  return String(query || '')
    .slice(-640)
    .replace(/(\bfill .+? (?:field|box)(?: in .+?)?) with .+$/i, '$1');
}
function cueFor(app, query) {
  const intent = targetQuery(query);
  const cue = entryFor(app)?.cues.find((item) => item.when.test(intent));
  if (!cue) return;
  const { labels, sections, role, scope, hint } = cue;
  return { labels: labels.slice(), sections: sections?.slice(), role, scope, hint };
}
function guidanceFor(app, query = '') {
  const entry = entryFor(app);
  if (!entry) return '';
  const { profile, route } = entry;
  const cue = cueFor(app, query);
  return [profile.name + '.', route || profile.summary, cue?.hint, profile.verification]
    .filter(Boolean)
    .join(' ');
}
module.exports = { listProfiles, profileFor, guidanceFor, cueFor, targetQuery };
