'use strict';

const { createHash } = require('node:crypto');
const { createReadStream, createWriteStream } = require('node:fs');
const { mkdir, stat, rename, rm } = require('node:fs/promises');
const { pipeline } = require('node:stream/promises');
const { join } = require('node:path');

const base =
  'https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/resolve/47ae16ffe8296c615b38407145d645adf5f9e8c0/';
const silero =
  'https://raw.githubusercontent.com/snakers4/silero-vad/6478567951ae5c9979ad7b234185b5515f4be7a1/src/silero_vad/data/silero_vad.onnx';
const files = [
  ['tokens.txt', 93939, 'd58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d'],
  ['decoder.int8.onnx', 11845274, '0222a86147299d4dee90edf95b6d13827edb42ad8b7c9cf0b2582f030937c0b5'],
  ['joiner.int8.onnx', 6355277, 'cbd02f3696e9944970111fb439d9c3fd365a80374565f13f2b9c7007d253fc98'],
  ['encoder.int8.onnx', 653312901, '269c3819b33395c9a85b68afa6378d76cb52ccb2f38cb9e657285c23e0a1ebe8'],
  ['silero.onnx', 2327524, '2623a2953f6ff3d2c1e61740c6cdb7168133479b267dfef114a4a3cc5bdd788f', silero],
];
const unifiedBase =
  'https://huggingface.co/csukuangfj2/sherpa-onnx-nemo-parakeet-unified-en-0.6b-int8-streaming-240ms/resolve/188005017eb5516adf14e7355fbd919e6a36d704/';
const unifiedFiles = [
  ['tokens.txt', 8952, 'dc0b4584ab2e4ddbf888425c076c61b736e7356a015250db7d307e6f1a8188ff'],
  ['decoder.int8.onnx', 7257777, '34fea72425d2506600772ba191a6d3f99c0710abdb68d9a3dc89fa8cb2aa473a'],
  ['joiner.int8.onnx', 1735860, '869f43f7d24595c55581ad3bf249a935fb8a71389fbdaa7504b9f46f93140f8a'],
  ['encoder.int8.onnx', 654046150, '73daf5bbfdf5523f6feb772fddc6b155c78992b893a2fb497b97aaac0c9121de'],
  files.at(-1),
];

async function valid(path, size, hash) {
  if ((await stat(path).catch(() => null))?.size !== size) return false;
  const check = createHash('sha256');
  for await (const chunk of createReadStream(path)) check.update(chunk);
  return check.digest('hex') === hash;
}

async function prepare(dir, progress, install = false, unified = false) {
  const manifest = unified ? unifiedFiles : files;
  const total = manifest.reduce((n, [, size]) => n + size, 0);
  await mkdir(dir, { recursive: true });
  let done = 0,
    percent = -1;
  for (const [file, size, hash, url] of manifest) {
    const target = join(dir, file);
    if (!(await valid(target, size, hash))) {
      if (!install) return false;
      const part = target + '.' + process.pid + '.part';
      try {
        const response = await fetch(url || (unified ? unifiedBase : base) + file, {
          signal: AbortSignal.timeout(900000),
        });
        if (!response.ok) throw new Error('Model download failed (' + response.status + ').');
        let received = 0;
        await pipeline(
          response.body,
          async function* (source) {
            for await (const chunk of source) {
              received += chunk.length;
              if (received > size) throw new Error('Unexpected model size.');
              const pct = Math.floor(((done + received) * 100) / total);
              if (pct !== percent) progress((percent = pct));
              yield chunk;
            }
          },
          createWriteStream(part, { flags: 'wx', mode: 0o600 }),
        );
        if (!(await valid(part, size, hash)))
          throw new Error('Speech model verification failed. Please retry.');
        await rename(part, target);
      } finally {
        await rm(part, { force: true });
      }
    }
    done += size;
  }
  return true;
}
module.exports = { prepare, files, unifiedFiles, valid };
