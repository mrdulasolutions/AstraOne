'use strict';
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');

const say = '/usr/bin/say';
function parseVoices(list) {
  const rank = { Premium: 0, Enhanced: 1, Standard: 2 };
  return list
    .split(/\r?\n/)
    .flatMap((line) => {
      const match = line.trim().match(/^(.+?)\s+([\w-]+)\s+#/);
      if (!match) return [];
      const [, name, language] = match;
      // Keep the complete voice name for say -v, including the quality suffix.
      const quality = name.match(/\((Premium|Enhanced)\)$/)?.[1] || 'Standard';
      return [{ name, language, quality }];
    })
    .sort(
      (a, b) =>
        rank[a.quality] - rank[b.quality] ||
        Number(b.language.startsWith('en')) - Number(a.language.startsWith('en')) ||
        a.name.localeCompare(b.name),
    );
}

async function installedVoices(list = promisify(execFile)) {
  const { stdout } = await list(say, ['-v', '?'], { timeout: 5000 });
  return parseVoices(stdout);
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
module.exports = { createOutput, settings, installedVoices, parseVoices };
