'use strict';

// Keep the app tile and lettering consistent with the Mac build.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

async function paint(sky, tile) {
  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 640;
  const ctx = canvas.getContext('2d');
  async function load(src) {
    const image = new Image();
    image.src = src;
    await image.decode();
    return image;
  }
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(await load(sky), 0, 0, 1280, 640);
  ctx.save();
  ctx.shadowColor = '#05034490';
  ctx.shadowBlur = 44;
  ctx.shadowOffsetY = 18;
  ctx.drawImage(await load(tile), 795, 80, 286, 286);
  ctx.restore();
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 128px system-ui';
  ctx.letterSpacing = '-3px';
  ctx.fillText('AstraOne', 91, 247);
  ctx.font = '540 49px system-ui';
  ctx.letterSpacing = '-0.65px';
  ctx.fillStyle = '#e1eaff';
  ctx.fillText('The AI control layer for macOS', 96, 334);
  ctx.font = '490 34px system-ui';
  ctx.letterSpacing = '0px';
  ctx.fillText('Open source  ·  Model independent', 97, 396);
  return canvas.toDataURL('image/jpeg', 0.96);
}

async function render() {
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } });
  await win.loadURL('data:text/html,<meta charset="utf-8">');
  const asset = (file, type) =>
    'data:image/' + type + ';base64,' + fs.readFileSync(path.join(__dirname, '..', 'brand', file), 'base64');
  const args = JSON.stringify([asset('VoiceLandscape.jpg', 'jpeg'), asset('AstraOne.png', 'png')]);
  const url = await win.webContents.executeJavaScript('(' + paint.toString() + ')(...' + args + ')');
  const jpg = Buffer.from(url.split(',')[1], 'base64');
  if (jpg.length >= 1000000) throw Error('Social preview must be under 1 MB.');
  fs.writeFileSync(path.join(__dirname, '../brand/social-preview.jpg'), jpg);
  win.destroy();
}

app
  .whenReady()
  .then(render)
  .then(
    () => app.exit(0),
    (error) => {
      console.error(error.message.slice(0, 300));
      app.exit(1);
    },
  );
