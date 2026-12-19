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
    ['TextEdit', 'com.apple.TextEdit', null, 'text edit'],
    ['Visual Studio Code', 'com.microsoft.VSCode', null, 'vs code', 'vscode'],
    ['Slack', 'com.tinyspeck.slackmacgap'],
    ['Terminal', 'com.apple.Terminal'],
  ];
  const aliases = new Map();
  for (const [name, id, browser, ...others] of apps) {
    const target = Object.freeze({ name, id, browser });
    for (const alias of [name, ...others]) aliases.set(alias.toLowerCase(), target);
  }
  const resolve = (name) => typeof name === 'string' && aliases.get(name.trim().toLowerCase());
  function plan(prompt) {
    if (typeof prompt !== 'string' || prompt.length > 180 || /[\r\n]/.test(prompt)) return null;
    const command = prompt
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .replace(/^(?:hey )?astra[,!.]? /, '')
      .replace(/^(?:(?:can|could|would) you )?(?:please )?/, '')
      .replace(/(?:,? for me)?(?:,? please)?[?!.]*$/, '');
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
  return { resolve, plan };
})();
if (typeof module !== 'undefined') module.exports = desktopCommands;
