// Opt-in macOS test. Make a dedicated window and serve a disposable editor
// on loopback. Never run an action in an existing tab or close a user's window.
if (process.versions.electron && process.argv.includes('--displays')) {
  const { app, screen } = require('electron');
  app.whenReady().then(() => {
    console.log(
      JSON.stringify(
        screen.getAllDisplays().map(({ id, bounds, scaleFactor }) => ({ id, bounds, scaleFactor })),
      ),
    );
    app.exit(0);
  });
  return;
}
const { execFile } = require('node:child_process');
const run = require('node:util').promisify(execFile);
const { setTimeout: pause } = require('node:timers/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const http = require('node:http');
let token;
const root = process.env.ASTRA_TEST_ROOT || path.join(__dirname, '..');
const load = (name) => require(path.join(root, 'src', name));
const { plan, resolve } = load('shared/commands.js');
const { displayLayout, position } = load('main/displayLayout.js');
const { execute, register } = load('main/tools/builtins/desktop.js');
const { createRegistry } = load('main/tools/registry.js');
const { createApplications } = load('main/tools/builtins/applications.js');
const binding = require(path.join(root, 'src/main/access.node').replace('/app.asar/', '/app.asar.unpacked/'));
const app = process.argv[2] || 'Aside';
if (!['Aside', 'Chrome'].includes(app)) throw Error('Choose Aside or Chrome.');
const bundle = resolve(app).id;
const script = async (body, ...args) =>
  (
    await run(
      '/usr/bin/osascript',
      [
        '-e',
        `on run argumentsList
tell application id "` +
          bundle +
          `"
` +
          body +
          `
end tell
end run`,
        ...args,
      ],
      { timeout: 15000 },
    )
  ).stdout.trim();
const fixture = `<!doctype html><meta charset="utf-8"><title>Astra button lab TOKEN</title>
<style>body{font:18px system-ui;padding:30px;background:#f7f9fc;color:#172747}button,input{padding:10px 14px;font-size:16px}
#editor {font:18px system-ui;padding:16px;background:white;border:1px solid #7585ac;margin-top:24px}
#bar{margin-top:18px}button{background:#fff;border:1px solid #7585ac;border-radius:6px}</style>
<h1>AstraOne · Browser checks</h1><label>Project name <input id="field" autofocus></label><p>
<button id="more" aria-expanded="false"><span>Show more</span></button><span id="details" hidden> Additional results</span></p>
<button id="left">Left</button><button id="middle">Middle</button><button id="right">Right</button>
<button disabled>Unavailable</button><button>Duplicate</button><button>Duplicate</button>
<div><button id="openReport">View Report</button><button id="save">Save Changes</button>
<button id="pending">Begin review</button>
<button aria-expanded="false" id="visual" style="padding:0;border:0;vertical-align:middle"><canvas aria-hidden="true" width="220" height="46" style="display:block"></canvas></button></div>
<div role="group" aria-label="Reviews"><button id="reviews" aria-expanded="false">Expand section</button></div>
<div role="group" aria-label="Summary"><button id="summary" aria-expanded="false">Expand section</button></div>
<div contenteditable id="editor"  role="textbox" aria-label="Draft">Astra test text</div>
<div id="bar"><button id="big">Increase size</button><button id="mark">Highlight</button><button id="line">Underline</button></div>
<p><a href="#destination">Open details</a></p><p id="destination">Test destination</p>
<script>
const $=id=>document.getElementById(id),counts={};
$('openReport').onclick=()=>setTimeout(()=>{
 const heading=document.createElement('h2');
 heading.style='display:inline;font-size:16px';
 heading.textContent='Report';
 $('openReport').replaceWith(heading);
},170);
$('save').onclick=()=>$('save').textContent='Changes saved';
$('visual').onclick=()=>$('visual').setAttribute('aria-expanded','true');
const canvas=document.querySelector('canvas'),ctx=canvas.getContext('2d');
ctx.fillStyle='#1542a3';ctx.fillRect(0,0,220,46);
ctx.fillStyle='white';ctx.font='bold 23px Arial';ctx.textAlign='center';
ctx.fillText('Review File',110,31);
fetch(location.pathname+'/canvas',{method:'POST',body:ctx.getImageData(0,0,220,46).data});
// Dense web apps put action controls below navigation trees and nested groups.
const navigation=document.createElement('div');
for(let n=0;n<950;n++){
  const entry=document.createElement('span');
  entry.setAttribute('role','group');
  entry.setAttribute('aria-label','Entry '+n);
  navigation.append(entry);
}
document.body.prepend(navigation);
let wrapper=$('more');
for(let n=0;n<27;n++){
  const group=document.createElement('span');
  group.setAttribute('role','group');
  group.setAttribute('aria-label','Section '+n);
  wrapper.replaceWith(group);
  group.append(wrapper);
  wrapper=group;
}
document.addEventListener('click',e=>{const b=e.target.closest('button');if(b)counts[b.id]=(counts[b.id]||0)+1});
$('summary').onclick=()=>setTimeout(()=>$('summary').setAttribute('aria-expanded','true'),520);
$('more').onclick=()=>{$('details').hidden=false;$('more').setAttribute('aria-expanded','true');$('more').textContent='Show less'};
for (const [id,op,value] of [['big','fontSize','6'],['mark','hiliteColor','#ffff00'],['line','underline',null]]){
 $(id).onmousedown=e=>e.preventDefault();
 $(id).onclick=()=>document.execCommand(op,false,value);
}
async function report(){
  const styles=[...$('editor').querySelectorAll('*')].map(el=>getComputedStyle(el));
  const result={ready:true,counts,expanded:!$('details').hidden,filled:$('field').value==='Blue Ridge',
    selected:getSelection().toString()==='Astra test text',big:styles.some(s=>parseFloat(s.fontSize)>18),
    mark:styles.some(s=>s.backgroundColor==='rgb(255, 255, 0)'),line:styles.some(s=>s.textDecorationLine.includes('underline')),
    link:location.hash==='#destination',editor:document.activeElement===$('editor'),focused:document.hasFocus(),screenX,screenY};
  try { await fetch(location.pathname,{method:'POST',body:JSON.stringify(result)}) } catch {}
  setTimeout(report,85)
}
report();
</script>`;
let canvasBytes,
  state = {},
  url,
  windowID,
  tabID,
  ownedTab;
const server = http.createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/' + token + '/canvas') {
    const chunks = [];
    let size = 0;
    req.on('data', (b) => {
      if ((size += b.length) <= 220 * 46 * 4) chunks.push(b);
    });
    req.on('end', () => {
      if (size === 220 * 46 * 4) canvasBytes = Buffer.concat(chunks);
      res.end();
    });
    return;
  }
  if (req.url !== '/' + token) {
    res.writeHead(404);
    return res.end();
  }
  if (req.method === 'POST') {
    let data = '';
    req.on('data', (b) => {
      if (data.length < 4096) data += b;
    });
    req.on('end', () => {
      try {
        state = JSON.parse(data);
      } catch {}
      res.end();
    });
    return;
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(fixture.replace('TOKEN', token));
});
async function until(fn, label, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return;
    await pause(70);
  }
  throw Error('Timed out checking ' + label);
}
const guard = `if (count of windows) = 0 or (id of front window as text) is not (item 1 of argumentsList) then error "Test window lost focus"
if (id of active tab of front window as text) is not (item 2 of argumentsList) then error "Test tab changed"`;
async function checkTarget() {
  assert.equal(binding.frontBundle(), bundle, 'Test app lost focus');
  if (ownedTab) return script(guard, windowID, ownedTab);
  assert.ok(state.focused, 'Test page lost focus');
  await script(
    guard +
      '\nif URL of active tab of front window does not start with (item 3 of argumentsList) then error "Test page navigated"',
    windowID,
    tabID,
    url,
  );
}
const failures = [];
async function suite(display, layout) {
  const { x, y, width, height } = display.bounds;
  const rect = [x + 80, y + 80, x + Math.min(width - 50, 1150), y + Math.min(height - 50, 930)];
  console.log('Display', width, height, 'scale', display.scaleFactor);
  token = require('node:crypto').randomUUID();
  canvasBytes = undefined;
  url = 'http://127.0.0.1:' + server.address().port + '/' + token;
  state = {};
  const result = await script(
    `set previous to id of every window
    set scratch to make new window
    if (id of scratch) is in previous or (count of tabs of scratch) is not 1 then error "Cannot isolate test window"
    delay 0.45
    set bounds of scratch to {` +
      rect.join(',') +
      `}
    delay 0.25
    set URL of active tab of scratch to item 1 of argumentsList
    activate
    return (id of scratch as text) & "|" & (id of active tab of scratch as text)`,
    url,
  );
  [windowID, tabID] = result.split('|');
  await pause(650);

  assert.ok(windowID && tabID);
  const applications = createApplications(binding, async (exe, args, opts) => {
    assert.equal(exe, '/usr/bin/osascript');
    const body = args[1].replace('set win to front window', guard + '\nset win to front window');
    const code = 'on run argumentsList\n' + body + '\nend run';
    return run(exe, ['-e', code, windowID, ownedTab || tabID], opts);
  });
  let cursor;
  const single = process.argv.includes('--single');
  const shared = single ? display.bounds : layout;
  const actionPointer = {
    begin(info) {
      cursor = info;
      return { landed: pause(170), finish() {} };
    },
  };
  const env = {
    applications,
    actionPointer,
    access: () => binding.canPost(),
    focused: () => false,
    bounds: () => shared,
    displayArea: () => (single ? shared : null),
    windowAnchor: binding.windowAnchor,
    prepareReadback: load('main/tools/builtins/controls.js').prepareReadback,
    covered: () => false,
    pointerEvent: binding.pointerEvent,
    driver: () => require('@nut-tree-fork/libnut/dist/import_libnut').libnut,
  };
  async function act(args) {
    await checkTarget();
    if (typeof args === 'string') args = plan(args, bundle);
    assert.ok(args);
    return execute(args, env, AbortSignal.timeout(12000), true);
  }
  async function test(name, fn) {
    try {
      await fn();
      console.log('PASS', name);
    } catch (e) {
      console.error('FAIL', name, (e.stderr || e.message).slice(-100));
      failures.push(name);
    }
  }
  try {
    await script(guard + '\nset bounds of front window to {' + rect.join(',') + '}', windowID, tabID);
    await until(() => state.ready && state.focused, 'window opened', 9500);
    if (state.screenX < x || state.screenX >= x + width || state.screenY < y || state.screenY >= y + height) {
      await checkTarget();
      await run(
        'xcrun',
        [
          'swift',
          path.join(__dirname, 'fixture-window.swift'),
          bundle,
          String(rect[0]),
          String(rect[1]),
          token,
        ],
        { timeout: 30000 },
      );
    }
    await until(
      () =>
        state.screenX >= x && state.screenX < x + width && state.screenY >= y && state.screenY < y + height,
      'display assignment',
    );
    await test('activate browser and read visible controls', async () => {
      await checkTarget();
      const registry = createRegistry();
      register(registry, env);
      const activated = await registry.get('astra.desktop').handler(plan('Open ' + app, bundle), {
        signal: AbortSignal.timeout(12000),
        contextual: true,
        bypass: true,
        hasScreen: true,
      });
      assert.ok(activated.verified);
      assert.equal(activated.context?.app, resolve(app).name);
      assert.ok(activated.context.controls.some((c) => c.label === 'Show more' && c.enabled && c.target));
    });
    const { pinFor, planDisplayPress } = load('main/displayPress.js');
    const other = layout.displays?.find((d) => d.id !== display.id);
    if (single && other) {
      await test('reject named press on unshared monitor', async () => {
        await checkTarget();
        const args = { action: 'pressControl', app, label: 'Show more' };
        await assert.rejects(
          execute(args, { ...env, displayArea: () => other }, AbortSignal.timeout(12000), true),
          /selected display/,
        );
        await assert.rejects(
          applications.control(args, AbortSignal.timeout(12000), undefined, other),
          /outside the selected display/,
        );
        assert.ok(!state.expanded);
      });
      await test('reject field input on unshared monitor', async () => {
        await checkTarget();
        const args = { action: 'fillField', app, label: 'Project name', text: 'Blue Ridge' };
        await assert.rejects(
          applications.control(args, AbortSignal.timeout(12000), undefined, other),
          /outside the selected display/,
        );
        assert.ok(!state.filled);
      });
    }
    await test('fill text', async () => {
      await act('Fill the Project name field in ' + app + ' with Blue Ridge');
      await until(() => state.filled, 'field content');
    });
    async function localPress(text) {
      await checkTarget();
      const request = load('shared/commands.js').displayPress(text, bundle);
      const args = planDisplayPress(request, {
        screens: () => layout.displays?.map(({ id, ...bounds }) => ({ id, bounds })) || [display],
        getScope: () => ({ bounds: shared }),
        native: binding,
        currentApp: binding.frontBundle,
      });
      assert.equal(pinFor(args).app.id, bundle);
      assert.equal(pinFor(args).displayId, display.id);
      return act(args);
    }
    await test('observe scratch window controls', async () => {
      await checkTarget();
      const { observeDisplays, key } = load('main/awareness.js');
      const [row] = await observeDisplays(
        [{ ...display.bounds, id: display.id }],
        token,
        AbortSignal.timeout(5500),
      );
      assert.ok(
        row.identity && row.labels.includes(key('View Report', token)),
        'Missing control in observation',
      );
    });
    for (const [label, id, verified] of [
      ['save changes', 'save', true],
      ['view report', 'openReport', true],
      ['begin review', 'pending', false],
    ]) {
      await test('click ' + label, async () => {
        const result = await localPress('click ' + label);
        await until(() => state.counts[id] === 1, label);
        assert.equal(Boolean(result.verified), verified);
      });
    }
    await test('unlabeled AX button with canvas text and edges', async () => {
      // Feed only the page's synthetic canvas to Apple Vision. No monitor capture.
      env.readSurface = async ({ displayId }, signal, analyze) => {
        await checkTarget();
        assert.ok(canvasBytes);
        const snapshot = JSON.parse(binding.inspect(bundle, display.bounds));
        const buttons = snapshot.controls.filter(
          (c) =>
            c.web &&
            c.role === 'AXButton' &&
            !c.label &&
            Math.abs(c.size[0] - 220) <= 1 &&
            Math.abs(c.size[1] - 46) <= 1,
        );
        assert.equal(buttons.length, 1, 'Scratch canvas must have a single unnamed AX button');
        const [x, y] = buttons[0].position;
        const width = 252,
          height = 78;
        const data = new Uint8Array(width * height * 4).fill(255);
        for (let i = 0; i < 46; i++)
          data.set(canvasBytes.subarray(i * 880, (i + 1) * 880), ((i + 16) * width + 16) * 4);
        const frame = {
          pixels: data.buffer,
          width,
          height,
          x: x - display.bounds.x - 16,
          y: y - display.bounds.y - 16,
          scaleX: 1,
          scaleY: 1,
        };
        analyze(frame, display.bounds);
        const rows = await load('main/vision.js').recognize(frame, signal);
        return {
          items: rows.map((r) => ({
            ...r,
            displayId,
            position: [x + r.x - 16, y + r.y - 16],
            size: [r.width, r.height],
          })),
        };
      };
      try {
        const result = await localPress('click review file');
        await until(() => state.counts.visual === 1, 'canvas press');
        assert.ok(result.verified);
      } finally {
        delete env.readSurface;
      }
    });
    let inspected = await act({ action: 'inspect', app });
    const target = (name) => {
      const c = inspected.controls.find((c) => c.label === name);
      assert.ok(c?.target, 'Missing ' + name);
      return c.target;
    };
    await test('button inside nested label', async () => {
      const p = await act('Click on the Show more button in Google');
      await until(() => state.expanded, 'Show more');
      assert.equal(state.counts.more, 1);
      assert.equal(p.verified, true, 'Expansion unverified');
      const expected = position(target('Show more'), shared);
      assert.deepEqual(cursor.point, expected, 'Cursor did not land on the inspected control');
    });
    inspected = await act({ action: 'inspect', app });
    for (const name of ['Left', 'Middle', 'Right']) {
      await test('coordinate ' + name, async () => {
        await act({ action: 'click', ...target(name) });
        await until(() => state.counts[name.toLowerCase()] === 1, name);
      });
    }
    await test('duplicate refusal', async () =>
      assert.rejects(act('Click the Duplicate button'), /multiple|ambiguous/i));
    await test('disabled refusal', async () =>
      assert.rejects(act('Click the Unavailable button'), /disabled/i));
    await test('scoped duplicate and delayed verification', async () => {
      const result = await act('Click the Expand section button under Summary in ' + app);
      assert.equal(result.verified, true);
      await until(() => state.counts.summary === 1, 'target section');
      assert.equal(state.counts.reviews, undefined);
    });
    await test('select text', async () => {
      inspected = await act({ action: 'inspect', app });
      await act({ action: 'click', ...target('Draft') });
      await pause(350);
      assert.ok(state.editor, 'Editor did not receive focus');
      await act({ action: 'key', app, key: 'a', modifiers: ['cmd'] });
      await until(() => state.selected, 'selected range');
    });
    for (const [label, field] of [
      ['Increase size', 'big'],
      ['Highlight', 'mark'],
      ['Underline', 'line'],
    ]) {
      await test(label, async () => {
        assert.ok(state.selected, 'Selection lost');
        await act('Click the ' + label + ' button');
        await until(() => state[field], label);
      });
    }
    await test('link navigation', async () => {
      await act('Click the Open details link');
      await until(() => state.link, 'destination');
    });
    await test('new tab', async () => {
      const added = await act('Open a new tab in ' + app);
      assert.ok(added.verified);
      ownedTab = await script(
        `if (id of front window as text) is not (item 1 of argumentsList) or (count of tabs of front window) is not 2 then error "Window changed"
      return id of active tab of front window as text`,
        windowID,
      );
      assert.notEqual(ownedTab, tabID);
    });
    if (ownedTab) {
      await test('switch tabs by ID', async () => {
        const secondID = ownedTab;
        const first = await act('Switch to the first tab in ' + app);
        assert.ok(first.verified);
        ownedTab = null;
        await until(() => state.focused, 'return to original tab');
        const second = await act('Switch to the next tab in ' + app);
        ownedTab = secondID;
        assert.ok(second.verified);
        await checkTarget();
      });
    }
    if (ownedTab)
      await test('close active tab', async () => {
        const closed = await act('Close the current tab in ' + app);
        assert.ok(closed.verified);
        ownedTab = null;
        await until(() => state.focused, 'return focus to the original tab');
        await checkTarget();
      });
  } catch (err) {
    console.log('Fixture status', state.ready, state.focused, state.screenX, state.screenY);
    throw err;
  } finally {
    await script(
      `repeat with w in windows
      if (id of w as text) is (item 1 of argumentsList) then
        repeat with t in tabs of w
          if (id of t as text) is not in {item 2 of argumentsList, item 3 of argumentsList} then error "Unexpected tab. Left test window open."
          if (id of t as text) is (item 2 of argumentsList) and URL of t does not start with (item 4 of argumentsList) then error "Test page navigated. Window left open."
        end repeat
        close w
        return
      end if
    end repeat`,
      windowID,
      tabID,
      ownedTab || '',
      url,
    ).catch((e) => {
      failures.push('cleanup');
      console.log('Cleanup refused:', e.stderr?.slice(-100));
    });
    windowID = tabID = ownedTab = null;
  }
}
(async () => {
  const { stdout } = await run(require('electron'), [__filename, '--displays'], { timeout: 8000 });
  const screens = JSON.parse(stdout);
  const layout =
    screens.length > 1
      ? displayLayout(
          screens.map((s) => s.id),
          screens,
        )
      : screens[0].bounds;
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const selected = [...screens]
    .reverse()
    .filter(
      (s) =>
        !process.argv[3] ||
        process.argv[3] === '--single' ||
        (process.argv[3] === '--primary' && s === screens[0]) ||
        (process.argv[3] === '--secondary' && s === screens[1]) ||
        s.bounds.width === Number(process.argv[3]),
    );
  assert.ok(selected.length, 'No matching display found');
  for (const display of selected) {
    try {
      await suite(display, layout);
    } catch (err) {
      console.log('Window issue', err.stderr?.slice(-120) || err.message);
      failures.push('window');
    }
    await pause(900);
  }
  assert.deepEqual(failures, []);
})()
  .catch((error) => {
    console.error((error.stderr || error.message).slice(-220));
    process.exitCode = 1;
  })
  .finally(() => {
    server.close();
    server.closeAllConnections();
  });
