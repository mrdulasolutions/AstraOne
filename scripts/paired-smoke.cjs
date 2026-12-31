// Real Chromium document and isolated-world extension code using an in-memory
// HTTPS fixture. No browser session, network calls, credentials or user input.
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
if (!process.versions.electron) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'astra-page-'));
  try {
    require('node:child_process').execFileSync(require('electron'), [__filename, profile], {
      stdio: 'inherit',
      timeout: 45000,
    });
  } finally {
    fs.rmSync(profile, { recursive: true, force: true });
  }
  return;
}
const { app, BrowserWindow } = require('electron');
app.setPath('userData', process.argv[2]);
if (process.platform === 'darwin') app.setActivationPolicy('prohibited');
app.commandLine.appendSwitch('disable-background-networking');
app
  .whenReady()
  .then(async () => {
    const win = new BrowserWindow({
      show: false,
      focusable: false,
      width: 850,
      height: 780,
      webPreferences: {
        contextIsolation: true,
        sandbox: true,
        backgroundThrottling: false,
      },
    });
    win.on('show', () => assert.fail('Test window appeared'));
    win.on('focus', () => assert.fail('Test window took focus'));
    const web = win.webContents;
    web.session.setPermissionRequestHandler((_w, _p, reply) => reply(false));
    web.session.protocol.handle('https', (request) => {
      assert.equal(new URL(request.url).host, 'astra.invalid');
      return new Response('<!doctype html><title>Isolated paired page</title><body></body>', {
        headers: { 'Content-Type': 'text/html' },
      });
    });
    await win.loadURL('https://astra.invalid/');
    const source = fs.readFileSync(
      path.join(
        process.env.ASTRA_BROWSER_EXTENSION || path.resolve(__dirname, '../extensions/astra-browser'),
        'page.js',
      ),
      'utf8',
    );
    const run = (code) => web.executeJavaScriptInIsolatedWorld(843, [{ code }]);
    await run(`
    globalThis.chrome={runtime:{id:'extension',onMessage:{
      addListener:f=>globalThis.listener=f, removeListener:()=>{delete globalThis.listener}
    }}};
    globalThis.send=(step,options={})=>new Promise(resolve=>{
      listener({step,id:'one',expires:Date.now()+2000,...options},{id:'extension'},res=>resolve(res));
    });
    true;
  `);
    await run(source);
    await run(source);
    const report = await run(`(async()=>{
    const scenarios=[];
    let actions=0;
    function check(ok,label){if(!ok)throw Error(label);}
    const mutations=[null,
      target=>{target.remove()},
      target=>{target.setAttribute("disabled","")},
      target=>{target.setAttribute("inert","")},
      target=>{target.style.opacity=0},
      target=>{target.style.visibility="hidden"},
      target=>{target.hidden=true},
      target=>{target.style.transform="translate(1px,0)"},
      target=>{target.replaceWith(target.cloneNode(true))},
      target=>{target.setAttribute("aria-hidden","true")},
      target=>{target.setAttribute("aria-label","Other")},
      target=>{target.setAttribute("aria-disabled","true")},
      target=>{target.setAttribute("aria-expanded","true")},
      target=>{target.setAttribute("role","tab")},
      target=>{target.setAttribute("name","password")},
      target=>{target.setAttribute("autocomplete","cc-number")},
      target=>{document.body.append(target.parentElement instanceof HTMLDetailsElement ? target.parentElement.cloneNode(true) : target.cloneNode(true))},
      target=>{target.insertAdjacentHTML("afterend", '<input type=password>')},
      target=>{target.style.pointerEvents="none"},
      target=>{target.style.display="none"},
      target=>{target.style.transform="scale(0.01)"},
      target=>{target.style.position="absolute";target.style.top="4000px"},
    ];
    for(const kind of ['button','checkbox','summary','input','textarea']){
      for(const shift of [0,125]){
        for(const mutate of mutations){
          const field=kind==='input'||kind==='textarea';
          const role=field?'field':'button',label='Project '+kind;
          document.body.innerHTML=kind==='summary'?'<details><summary>Details</summary></details>':
            kind==='checkbox'?'<input type=checkbox>': '<'+kind+'></'+kind+'>';
          const target=document.querySelector(kind==='checkbox'?'input':kind);
          target.style.marginLeft=shift+'px';
          target.style.boxSizing="border-box";
          target.setAttribute('aria-label',label);
          if(kind==='button')target.setAttribute('aria-expanded','false');
          let changed=0;
          target.addEventListener(field?'input':'click',()=>{
            changed++;
            if(kind==='button')target.setAttribute('aria-expanded','true');
          });
          const before=await send('prepare',{role,label});
          check(before.status==='ready',kind+' prepare '+before.status+' visible='+document.visibilityState);
          if(mutate)mutate(target);
          const result=await send('commit',{text:'A & B'});
          check(mutate ? result.status!=='verified' && !changed : result.status==='verified' && changed===1,
            kind+' '+mutate+' returned '+result.status+' actions='+changed);
          const again=await send('commit',{text:'A & B'});
          check(again.status!=='verified' && changed===(mutate?0:1),'replay');
          actions+=changed;
          scenarios.push(kind);
        }
      }
    }
    return {cases:scenarios.length,verified:actions,blocked:scenarios.length-actions};
  })()`);
    assert.equal(report.cases, 220);
    assert.equal(report.verified, 10);
    console.log('Isolated paired document:', report);
    app.exit(0);
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
