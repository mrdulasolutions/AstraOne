// Exercise the actual audio worklet, utility process, model and UI with generated speech.
// Run on a Mac with the local speech data already installed. No microphone or cloud provider is used.
const { app, BrowserWindow, dialog } = require('electron');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'astra-voice-'));
app.setPath('userData', temp);
require(
  process.env.ASTRA_ASAR ? path.join(process.env.ASTRA_ASAR, 'src/main/access.js') : '../src/main/access',
).loadNative = () => ({
  screenAllowed: () => false,
  canPost: () => false,
  frontBundle: () => 'at.studio.AsideBrowser',
});
// Never automate a real app, including when exercising the local voice route.
const tabs = [];
const folders = [];
let documents = 0;
require(
  path.join(process.env.ASTRA_ASAR || path.join(__dirname, '..'), 'src/main/tools/builtins/applications.js'),
).createApplications = () => ({
  activate: assert.fail,
  finder: async (args) => {
    folders.push(args);
    return { verified: true, message: 'Folder verified.' };
  },
  newDocument: async () => {
    documents++;
    return { verified: true, message: 'Blank document verified.' };
  },
  closeTab: async (app) => {
    assert.deepEqual(tabs, [app]);
    tabs.pop();
    return { verified: true, message: 'Closed tab verified.' };
  },
  newTab: async (app) => {
    tabs.push(app);
    return { verified: true, message: 'Tab verified.' };
  },
});
let micAllowed = false;
const system = require('electron').systemPreferences;
system.getMediaAccessStatus = () => (micAllowed ? 'granted' : 'not-determined');
system.askForMediaAccess = async () => (micAllowed = true);
system.isTrustedAccessibilityClient = () => false;
fs.writeFileSync(
  path.join(temp, 'prefs.json'),
  JSON.stringify({ provider: 'ollama', pointer: false, setupStep: 'tools', ollamaModel: 'test' }),
);
const requests = [];
global.fetch = async (url, opts) => {
  assert.equal(url, 'http://127.0.0.1:11434/v1/chat/completions');
  requests.push(JSON.parse(opts.body).messages.at(-1).content);
  return Response.json({ choices: [{ message: { content: 'Received.' } }] });
};
dialog.showMessageBox = async () => ({ response: 0 });
app.on('web-contents-created', (_, wc) =>
  wc.on('console-message', (e) => {
    console.error(e.message);
  }),
);
require(process.env.ASTRA_ASAR ? path.join(process.env.ASTRA_ASAR, 'src/main/index.js') : '../src/main/index');
app
  .whenReady()
  .then(async () => {
    const w = BrowserWindow.getAllWindows()[0];
    const run = (code) => w.webContents.executeJavaScript(code, true);
    async function until(condition) {
      for (let i = 0; i < 270; i++) {
        if (await run(condition)) return;
        await wait(100);
      }
      throw Error('Timeout on ' + condition + ' · ' + (await run('document.body.innerText')));
    }
    async function shot(id) {
      if (!process.env.ASTRA_PREVIEW) return;
      await wait(280);
      fs.writeFileSync(
        path.join(process.env.ASTRA_PREVIEW, id + '.png'),
        (await w.webContents.capturePage()).toPNG(),
      );
    }
    async function say(text, release = false) {
      const file = path.join(temp, 'sample.wav');
      execFileSync('say', [
        '-v',
        'Samantha',
        '-o',
        file,
        '--file-format=WAVE',
        '--data-format=LEI16@16000',
        text,
      ]);
      const wav = fs.readFileSync(file).toString('base64');

      await run(`(async()=>{
      const node=synthetic.createBufferSource();
      node.buffer=await synthetic.decodeAudioData(Uint8Array.from(atob('${wav}'),c=>c.charCodeAt(0)).buffer);
      node.connect(sink);node.start();
      return new Promise(r=>node.onended=()=>r(true));
    })()`);
      if (release) await run(`speech.release()`);
      await wait(1550);
      console.log(text, await run('voicePhase'), requests);
    }
    await until('document.querySelector("#providerName")?.textContent==="Ollama"');
    assert.ok(w.isVisible() || (await new Promise((r) => w.once('show', () => r(true)))));
    await run(`(async()=>{
    window.synthetic=new AudioContext({sampleRate:16000});
    window.sink=synthetic.createMediaStreamDestination();
    navigator.mediaDevices.getUserMedia=async()=>sink.stream.clone();
    await synthetic.resume();

  })()`);
    await until('!document.querySelector("#macPermissions").hidden');
    await shot('setup');
    await run('document.querySelector("#accessSkip").click()');
    await until('document.querySelector("#accessNext").textContent==="Allow microphone"');
    assert.equal(await run('voicePhase'), 'off');
    await run('document.querySelector("#accessNext").click()');
    await until('voicePhase==="standby"');
    await until('document.querySelector("[data-access=accessibility]").getAttribute("aria-current")==="step"');
    await run('menuAction("dismiss")');
    await shot('standby');
    await say('Summarize this message');
    assert.equal(requests.length, 0);
    await run('document.getElementById("stayAwake").click()');
    await until('api.speechOptions().then(s => s.stayAwake)');
    await say('Hey Astra');
    await until('voicePhase==="conversation"');
    await shot('listening');
    await wait(21000);
    assert.equal(await run('voicePhase'), 'conversation');
    await say('Summarize this message');
    await until('!job && compact() && $("replyBody").textContent==="Received."');
    assert.match(requests[0], /^summarize this message/i);
    await say('Astra, go to sleep');
    await until('voicePhase==="standby"');
    await run('document.getElementById("stayAwake").click()');
    await say('Astra, stop');
    await until('voicePhase==="off" && compact()');
    assert.equal(requests.length, 1);
    await run('menuAction("ask");["wakeButton","collapse"].forEach(id=>document.getElementById(id).click())');
    await until('voicePhase==="standby"');
    await say('Hey Astra, what time is it');
    await until('!job && compact() && $("replyBody").textContent==="Received."');
    assert.match(requests[1], /^what time is it/i);
    await until('voicePhase==="standby" && compact()');
    await run('document.querySelector("#btnPanic").click()');
    await until('voicePhase==="off" && compact()');
    await run('menuAction("ask"); document.querySelector("#btnMic").click()');
    await until('voicePhase==="dictate"');
    await wait(350);
    await say('Summarize this message');
    await until('voicePhase==="off" && /summarize/i.test(document.querySelector("#prompt").value)');
    assert.equal(requests.length, 2);
    await run(`document.querySelector("#prompt").value="";
      const selector=document.querySelector("#dictationEngine");
      selector.value="v3";
      selector.dispatchEvent(new Event('change'));
      document.querySelector("#btnMic").click()`);
    await until('voicePhase==="dictate"');
    await wait(350);
    await say('Summarize this message');
    await until('voicePhase==="off" && /summarize/i.test(document.querySelector("#prompt").value)');
    assert.equal(requests.length, 2);
    await run(`document.querySelector("#collapse").click();
      menuAction("talk")`);
    await until('voicePhase==="once"');
    await wait(400);
    await say('Summarize this message', true);
    await until('voicePhase==="off" && !job && compact() && $("replyBody").textContent==="Received."');
    assert.equal(requests.length, 3);
    assert.match(requests[2], /^summarize this message/i);
    await run('document.querySelector("#collapse").click(); menuAction("talk")');
    await until('voicePhase==="once"');
    await wait(400);
    await say('Open a new tab in Aside', true);
    await until('!!pendingApproval');
    assert.equal(requests.length, 3);
    assert.deepEqual(tabs, []);
    await run('document.querySelector("#btnApprove").click()');
    await until('$("replyBody").textContent==="Tab verified." && compact()');
    assert.deepEqual(tabs, ['Aside']);
    assert.match(await run('$("prompt").value'), /summarize/i);
    await run('document.querySelector("#collapse").click(); menuAction("talk")');
    await until('voicePhase==="once"');
    await wait(400);
    await say('Open Downloads in Finder', true);
    await until('!!pendingApproval');
    assert.deepEqual(folders, []);
    await run('document.querySelector("#btnApprove").click()');
    await until('$("replyBody").textContent==="Folder verified." && compact()');
    assert.deepEqual(folders, [{ action: 'openFolder', path: '~/Downloads' }]);
    assert.equal(requests.length, 3);
    await run('menuAction("talk")');
    await until('voicePhase==="once"');
    await wait(400);
    await say('Click the blank template in Pages and then click Create', true);
    await until('!!pendingApproval');
    assert.equal(documents, 0);
    await run('document.querySelector("#btnApprove").click()');
    await until('$("replyBody").textContent==="Blank document verified." && compact()');
    assert.equal(documents, 1);
    assert.equal(requests.length, 3);
    await run('menuAction("talk")');
    await until('voicePhase==="once"');
    await wait(400);
    await say('Close the current tab in Aside', true);
    await until('!!pendingApproval');
    assert.deepEqual(tabs, ['Aside']);
    await run('document.querySelector("#btnApprove").click()');
    await until('$("replyBody").textContent==="Closed tab verified." && compact()');
    assert.deepEqual(tabs, []);
    await run('menuAction("talk")');
    await until('voicePhase==="once"');
    await wait(400);
    await say('Click the Show more button on Google', true);
    await until('!!pendingApproval');
    assert.match(await run('$("approvalPreview").textContent'), /press.*show more.*aside/i);
    await run('document.querySelector("#btnDeny").click()');
    await until('!pendingApproval && !job');
    assert.equal(requests.length, 3);
    await run('synthetic.close()');
    console.log('Local speech smoke passed');
  })
  .then(() => app.exit(0))
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
app.on('quit', () => fs.rmSync(temp, { recursive: true, force: true }));
