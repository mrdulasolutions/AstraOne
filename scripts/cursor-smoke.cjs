// Post only to this synthetic Electron window. Never click another process,
// even if the test window is covered, dismissed or moved during a test.
const { app, BrowserWindow, screen } = require('electron');
const runNode = require('node:util').promisify(require('node:child_process').execFile);
const path = require('node:path');
const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');
const fs = require('node:fs');
const temp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'astra-cursor-test-'));
app.setPath('userData', temp);
const binding = path
  .resolve(process.env.ASTRA_ASAR || path.join(__dirname, '..'), 'src/main/access.node')
  .replace('/app.asar/', '/app.asar.unpacked/');
app
  .whenReady()
  .then(async () => {
    const view = new BrowserWindow({
      width: 360,
      height: 180,
      frame: false,
      acceptFirstMouse: true,
      show: false,
      webPreferences: { backgroundThrottling: false },
    });
    await view.loadURL(
      'data:text/html,<style>body{margin:0}button{width:120px;height:160px}</style><button>Left</button><button>Middle</button><button>Right</button>',
    );
    const run = (code) => view.webContents.executeJavaScript(code);
    await run(`window.events=[];
    for(const name of ['click','dblclick','contextmenu','wheel']) addEventListener(name,e=>{
      e.preventDefault();events.push([name,e.target.textContent,e.clientX,e.clientY])
    },{passive:false});`);
    const { displayLayout, normalized, position } = require(
      path.join(process.env.ASTRA_ASAR || path.join(__dirname, '..'), 'src/main/displayLayout.js'),
    );
    const screens = screen.getAllDisplays();
    const layout =
      screens.length > 1
        ? displayLayout(
            screens.map((d) => d.id),
            screens,
          )
        : screens[0].bounds;
    for (const display of screens) {
      const area = display.workArea;
      console.log('Testing logical size and scale', display.size, display.scaleFactor);
      view.setPosition(
        Math.round(area.x + (area.width - 360) / 2),
        Math.round(area.y + (area.height - 180) / 2),
      );
      await run('events.length=0');
      view.setAlwaysOnTop(true, 'floating');
      view.showInactive();
      await wait(300);

      const { x, y } = view.getContentBounds();
      const original = screen.getCursorScreenPoint();
      for (const [action, offset] of [
        ['click', 119],
        ['doubleClick', 121],
        ['rightClick', 241],
        ['scroll', 168],
      ]) {
        const target = position(normalized({ x: x + offset, y: y + 80 }, layout), layout);
        await runNode(process.env.NODE_BINARY || 'node', [
          '-e',
          `
      const native=require(process.argv[1]);
      const [x,y,pid]=process.argv.slice(2).map(Number);
      const key=native.pointerEvent(x,y);
      if (!key.startsWith(pid+':')) throw Error('Test target covered. No action sent.');
      native.pointerEvent(x,y,key,process.argv[5],-2);
      setTimeout(()=>{},125);
    `,
          binding,
          String(target.x),
          String(target.y),
          String(process.pid),
          action,
        ]);
        await wait(180);
      }
      const events = await run('events');
      const unmoved = JSON.stringify(original) === JSON.stringify(screen.getCursorScreenPoint());
      console.log('Fixture events', events, 'System cursor unchanged', unmoved);
      assert.deepEqual(events, [
        ['click', 'Left', 119, 80],
        ['click', 'Middle', 121, 80],
        ['click', 'Middle', 121, 80],
        ['dblclick', 'Middle', 121, 80],
        ['contextmenu', 'Right', 241, 80],
        ['wheel', 'Middle', 168, 80],
      ]);
      assert.ok(unmoved, 'Mouse moved during the test.');
    }
  })
  .then(() => app.exit(0))
  .catch((err) => {
    console.error(err);
    app.exit(1);
  });
app.on('quit', () => fs.rmSync(temp, { recursive: true, force: true }));
