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

const nativeKey = 'av:';
const qualityOrder = ['Personal', 'Premium', 'Enhanced', 'Standard'];
function catalog(native, legacy) {
  const seen = new Set();
  const names = new Map();
  const voices = [];
  let personal = 'unsupported';
  try {
    personal = native?.voiceAccess?.() || personal;
    for (const voice of native?.speechVoices?.() || []) {
      if (!voice.id || !voice.name || seen.has(voice.id)) continue;
      if (voice.quality === 'Personal' && personal !== 'authorized') continue;
      seen.add(voice.id);
      const entry = { ...voice, id: nativeKey + voice.id };
      if (voice.quality !== 'Personal') names.set(voice.language + '/' + voice.name, entry);
      voices.push(entry);
    }
  } catch {
    personal = 'unavailable';
  }
  for (const voice of legacy) {
    const prefix = voice.language.replaceAll('_', '-') + '/';
    const exact = names.get(prefix + voice.name);
    const localized = voice.quality === 'Standard' && names.get(prefix + voice.name.split(' (')[0]);
    const match = exact || localized;
    if (match && !match.legacyName) match.legacyName = voice.name;
    else if (!voice.name.startsWith(nativeKey)) voices.push({ ...voice, id: voice.name });
  }
  voices.sort(
    (a, b) =>
      qualityOrder.indexOf(a.quality) - qualityOrder.indexOf(b.quality) ||
      Number(b.language.startsWith('en')) - Number(a.language.startsWith('en')) ||
      a.name.localeCompare(b.name),
  );
  return { voices, personal };
}

async function discover(native) {
  return catalog(native, await installedVoices().catch(() => []));
}

function createOutput(launch = spawn, native) {
  let current;
  function stop() {
    const active = current;
    current = null;
    active?.kill();
  }
  function speak(text, { voice, rate }) {
    stop();
    // Never put a potentially private answer on the command line. Disable embedded speech directives.
    const clean = String(text || '')
      .replace(/[\[\]\0]/g, ' ')
      .trim()
      .slice(0, 10000);
    if (!clean) return Promise.resolve({ ok: false, error: 'Nothing to speak.' });
    const selected = voice?.startsWith(nativeKey);
    if (selected || (!voice && native?.speechPlay)) {
      const id = selected ? voice.slice(nativeKey.length) : '';
      const failed = { ok: false, error: 'This Mac voice is unavailable. Check access and refresh voices.' };
      if (selected && (!id || !native?.speechPlay)) return Promise.resolve(failed);
      try {
        if (selected) {
          const available = native.speechVoices().find((v) => v.id === id);
          if (!available || (available.quality === 'Personal' && native.voiceAccess() !== 'authorized'))
            return Promise.resolve(failed);
        }
        if (!native.speechPlay(id, clean, rate)) return Promise.resolve(failed);
      } catch {
        return Promise.resolve(failed);
      }
      return new Promise((resolve) => {
        const started = Date.now();
        const session = { kill: () => finish({ ok: true, cancelled: true }) };
        current = session;
        function finish(result) {
          clearInterval(timer);
          if (current === session) current = null;
          native.speechStop();
          resolve(result);
        }
        const timer = setInterval(() => {
          const state = native.speechState();
          if (state === 'finished') return finish({ ok: true });
          if (
            !['starting', 'speaking'].includes(state) ||
            Date.now() - started > (state === 'starting' ? 30000 : 60000 + clean.length * 200)
          )
            finish({ ok: false, error: 'Mac voice playback stopped. Try another voice or refresh access.' });
        }, 60);
      });
    }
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
module.exports = { createOutput, settings, installedVoices, parseVoices, catalog, discover };
