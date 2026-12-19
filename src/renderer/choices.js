'use strict';

// Keep the actual select in charge of keyboard navigation, labels and change events.
function providerLogo(id) {
  const file =
    {
      xai: 'grok',
      gemini: 'gemini-color',
      openrouter: 'openrouter-color',
      claude: 'claude-color',
      codex: 'codex-color',
    }[id] || id;
  return 'assets/providers/' + file + '.svg';
}
function choiceText(name, text) {
  const span = document.createElement('span');
  span.className = name;
  span.textContent = text;
  return span;
}
function providerImage(id) {
  const img = new Image();
  img.alt = '';
  img.dataset.logo = id;
  img.src = providerLogo(id);
  return img;
}
function choice(value, label, detail, icon) {
  const option = new Option('', String(value));
  option.setAttribute('aria-label', label + ', ' + detail);
  if (icon) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(svg.namespaceURI, 'use');
    use.setAttribute('href', 'assets/icons.svg#' + icon);
    svg.append(use);
    option.append(svg);
  } else option.append(providerImage(value));
  option.append(choiceText('choiceName', label), choiceText('choiceInfo', detail));
  return option;
}
function setChoices(select, options, value) {
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.append(document.createElement('selectedcontent'));
  select.replaceChildren(trigger, ...options);
  select.value = value;
}

function renderProviders(providers, current) {
  const entries = Object.entries(providers);
  const ready = (spec) => !!(spec.cli || spec.local || spec.hasKey);
  const detail = (spec) => (spec.local ? 'Local' : spec.cli ? 'CLI' : spec.hasKey ? 'Key saved' : 'API');
  setChoices(
    $('providerSelect'),
    entries.map(([id, spec]) => choice(id, spec.name, detail(spec))),
    current,
  );
  const logo = $('quickLogo');
  logo.dataset.logo = current;
  logo.src = providerLogo(current);
  logo.hidden = false;
  $('providerChip').setAttribute('aria-label', 'Change provider, ' + providers[current].name);
  const rank = ([id, spec]) => (id === current ? 0 : ready(spec) && spec.model ? 1 : 2);
  $('quickProviders').replaceChildren(
    ...entries
      .sort((a, b) => rank(a) - rank(b))
      .map(([id, spec]) => {
        const item = document.createElement('button');
        item.setAttribute('role', 'menuitemradio');
        item.setAttribute('aria-checked', String(id === current));
        item.tabIndex = -1;
        item.dataset.provider = id;
        const configured = ready(spec) && spec.model;
        item.append(
          providerImage(id),
          choiceText('choiceName', spec.name),
          choiceText(
            'choiceInfo',
            configured ? (spec.cli && spec.model === 'default' ? 'CLI' : spec.model) : 'Set up…',
          ),
        );
        item.title = spec.name + ' · ' + (configured ? spec.model : 'Open model settings');
        item.onclick = async () => {
          $('agentMenu').hidePopover();
          if ($('providerChip').disabled) return;
          if (!configured) {
            openSettings('models');
            configureProvider(id);
            return;
          }
          if (id === activeProvider) return;
          try {
            const wasSharing = feed.active;
            const result = await api.setProvider(id);
            if (!result?.ok) throw Error(result?.error || 'Unable to switch providers.');
            await refreshState();
            if (wasSharing) setReply('Provider changed. Start sharing again to include your display.');
            $('prompt').focus();
          } catch (error) {
            setReply(error.message);
          }
        };
        return item;
      }),
  );
  const liveOption = document.createElement('button');
  liveOption.setAttribute('role', 'menuitem');
  liveOption.tabIndex = -1;
  liveOption.id = 'quickLive';
  liveOption.append(
    providerImage('gemini'),
    choiceText('choiceName', 'Gemini Live'),
    choiceText('choiceInfo', 'Voice + screen…'),
  );
  liveOption.onclick = () => {
    closeMenus();
    $('btnLive').click();
  };
  $('quickProviders').firstElementChild.after(liveOption);
}
function closeMenus() {
  document.querySelectorAll('.choicePopup:popover-open').forEach((menu) => menu.hidePopover());
}
function wireProviderMenu() {
  const menu = $('agentMenu');
  const button = $('providerChip');
  $('manageModels').onclick = () => {
    closeMenus();
    openSettings('models');
    configureProvider(activeProvider);
  };
  menu.addEventListener('toggle', (event) => {
    if (event.newState === 'open') {
      $('quickProviders').scrollTop = 0;
      menu.querySelector('[aria-checked=true]')?.focus({ preventScroll: true });
    }
  });
  button.addEventListener('keydown', (e) => {
    if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
      e.preventDefault();
      menu.showPopover({ source: button });
    }
  });
  menu.addEventListener('keydown', (e) => {
    const items = Array.from(menu.querySelectorAll('button'));
    const i = items.indexOf(document.activeElement);
    if (e.key === 'Tab') {
      menu.hidePopover();
      button.focus();
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      menu.hidePopover();
      button.focus();
      return;
    }
    const index = {
      ArrowDown: (i + 1) % items.length,
      ArrowUp: (i + items.length - 1) % items.length,
      Home: 0,
      End: items.length - 1,
    }[e.key];
    if (index !== undefined) {
      e.preventDefault();
      items[index].focus();
    } else if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && e.key !== ' ') {
      items.find((b) => b.textContent.trim().toLowerCase().startsWith(e.key.toLowerCase()))?.focus();
    }
  });
  modelSuggestions.wire();
}

// Model IDs are editable. Browsing suggestions never replaces a typed alias
// until the user clicks a result or explicitly accepts it with Enter.
const modelSuggestions = (() => {
  const field = document.getElementById('modelId');
  const popup = document.getElementById('suggestions');
  const button = document.getElementById('showModels');
  let models = [],
    index = -1;
  function highlight(next) {
    popup.children[index]?.classList.remove('highlighted');
    index = next;
    const row = popup.children[index];
    if (!row) return field.removeAttribute('aria-activedescendant');
    field.setAttribute('aria-activedescendant', row.id);
    row.classList.add('highlighted');
    row.scrollIntoView({ block: 'nearest' });
  }
  function choose(row) {
    if (!row) return;
    field.value = row.textContent;
    popup.hidePopover();
    field.focus();
    field.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function show(query = '') {
    const matches = models.filter((id) => id.toLowerCase().includes(query.trim().toLowerCase()));
    if (!matches.length) {
      popup.hidePopover();
      return;
    }
    highlight(-1);
    popup.replaceChildren(
      ...matches.map((id, i) => {
        const row = document.createElement('div');
        row.id = 'model-option-' + i;
        row.textContent = id;
        row.setAttribute('role', 'option');
        row.setAttribute('aria-selected', String(id === field.value));
        row.onclick = () => choose(row);
        return row;
      }),
    );
    popup.showPopover({ source: field });
    field.setAttribute('aria-expanded', 'true');
    popup.scrollTop = 0;
    if (!query) highlight(matches.indexOf(field.value));
  }
  function wire() {
    popup.addEventListener('beforetoggle', (e) => {
      if (e.newState === 'closed') {
        field.setAttribute('aria-expanded', 'false');
        highlight(-1);
      }
    });
    popup.onmousedown = (e) => e.preventDefault();
    let wasOpen = false;
    button.onpointerdown = () => {
      wasOpen = popup.matches(':popover-open');
    };
    button.onmousedown = (e) => e.preventDefault();
    button.onclick = () => {
      field.focus();
      if (wasOpen) popup.hidePopover();
      else show();
      wasOpen = false;
    };
    field.oninput = (e) => {
      if (!e.isComposing) show(field.value);
    };
    field.onkeydown = (e) => {
      if (e.isComposing) return;
      const opened = popup.matches(':popover-open');
      if (['ArrowUp', 'ArrowDown'].includes(e.key) && models.length) {
        e.preventDefault();
        if (!opened) show();
        const count = popup.children.length;
        highlight(e.key === 'ArrowDown' ? (index + 1) % count : index <= 0 ? count - 1 : index - 1);
      } else if (opened && e.key === 'Enter' && index >= 0) {
        e.preventDefault();
        choose(popup.children[index]);
      } else if (opened && e.key === 'Escape') {
        e.preventDefault();
        popup.hidePopover();
      } else if (e.key === 'Tab') popup.hidePopover();
    };
  }
  return {
    wire,
    set(ids) {
      popup.hidePopover();
      models = ids;
      button.hidden = !ids.length;
    },
  };
})();
