'use strict';
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');

const say = '/usr/bin/say';
let voices;
async function installedVoices() {
  if (!voices) {
    const { stdout } = await promisify(execFile)(say, ['-v', '?'], { timeout: 5000 });
    voices = stdout
      .split('\n')
      .flatMap((line) => {
        const m = line.match(/^(.+?)\s+([\w-]+)\s+#/);
        return m ? [{ name: m[1], language: m[2] }] : [];
      })
      .sort(
        (a, b) =>
          Number(b.language.startsWith('en')) - Number(a.language.startsWith('en')) ||
          a.name.localeCompare(b.name),
      );
  }
  return voices;
}

function settings(prefs) {
  const engine = prefs.replyEngine || (prefs.apiKey_elevenlabs ? 'elevenlabs' : 'system');
  return {
    engine: engine === 'elevenlabs' ? engine : 'system',
    voice: prefs.systemVoice || '',
    rate: [145, 180, 220].includes(prefs.systemRate) ? prefs.systemRate : 180,
  };
}

function createOutput(launch = spawn) {
  let current;
  function stop() {
    current?.kill();
    current = null;
  }
  function speak(text, { voice, rate }) {
    stop();
    // Never put a potentially private answer on the command line. Disable embedded speech directives.
    const clean = String(text || '')
      .replace(/[\[\]\0]/g, ' ')
      .trim()
      .slice(0, 10000);
    if (!clean) return Promise.resolve({ ok: false, error: 'Nothing to speak.' });
    return new Promise((resolve) => {
      const args = [...(voice ? ['-v', voice] : []), '-r', String(rate), '-f', '-'];
      const child = (current = launch(say, args, { stdio: ['pipe', 'ignore', 'ignore'] }));
      function finish(code) {
        if (child === current) current = null;
        resolve(
          code === 0
            ? { ok: true }
            : { ok: false, error: 'Could not play this Mac voice. Try System default.' },
        );
      }
      child.once('error', () => finish(1));
      child.once('close', finish);
      child.stdin.on('error', () => child.kill());
      child.stdin.end(clean);
    });
  }
  return { speak, stop };
}
module.exports = { createOutput, settings, installedVoices };
