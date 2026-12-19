'use strict';

// Render only the background. Finder supplies the two draggable items and labels.
// electron-builder combines the PNG pair into one multi-resolution TIFF.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { dmg } = require('../package.json').build;

async function paint(layout, sky, logo, scale) {
  const { width, height } = layout.window;
  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  const image = async (src) => {
    const asset = new Image();
    asset.src = src;
    await asset.decode();
    return asset;
  };
  const cx = width / 2;
  // Finder counts the title bar in the window height. Keep the horizon visible.
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(await image(sky), 0, 0, width, height - 24);
  ctx.fillStyle = '#101c53';
  ctx.fillRect(0, height - 24, width, 24);

  ctx.save();
  ctx.filter = 'brightness(0) invert(1)';
  ctx.drawImage(await image(logo), cx - 17, 20, 34, 34);
  ctx.restore();
  ctx.textAlign = 'center';
  ctx.fillStyle = 'white';
  ctx.font = '670 32px system-ui';
  ctx.letterSpacing = '-1.1px';
  ctx.fillText('Welcome to AstraOne', cx, 87);
  ctx.font = '480 15px system-ui';
  ctx.letterSpacing = '-0.15px';
  ctx.fillText('Drag AstraOne to Applications, then open it from there.', cx, 114);

  // Anchor the shooting-star trail to the actual icon positions in the DMG.
  const [source, folder] = layout.contents;
  const start = source.x + layout.iconSize / 2 + 24;
  const end = folder.x - layout.iconSize / 2 - 24;
  const y = source.y;
  const ink = ctx.createLinearGradient(start, 0, end, 0);
  ink.addColorStop(0, '#6955d642');
  ink.addColorStop(0.55, '#5e45da');
  ink.addColorStop(1, '#3f2aa9');
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.strokeStyle = ink;
  ctx.lineWidth = 2.7;
  ctx.beginPath();
  ctx.moveTo(start, y + 3);
  ctx.bezierCurveTo(cx - 25, y + 12, cx + 27, y - 22, end, y - 1);
  ctx.setLineDash([1.2, 7]);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.moveTo(end - 11, y - 14);
  ctx.lineTo(end + 2, y);
  ctx.lineTo(end - 15, y + 6);
  ctx.stroke();
  return canvas.toDataURL();
}
function data(file, type) {
  return (
    'data:image/' + type + ';base64,' + fs.readFileSync(path.resolve(__dirname, '..', file)).toString('base64')
  );
}
async function render() {
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } });
  await win.loadURL('data:text/html,<meta charset="utf-8">');
  const sky = data('brand/BlueRidge.png', 'png');
  const logo = data('src/renderer/assets/brand/template.svg', 'svg+xml');
  for (const scale of [1, 2]) {
    const params = JSON.stringify([dmg, sky, logo, scale]);
    const url = await win.webContents.executeJavaScript('(' + paint.toString() + ')(...' + params + ')');
    const dest = path.join(__dirname, scale === 1 ? 'installer.png' : 'installer@2x.png');
    fs.writeFileSync(dest, Buffer.from(url.split(',')[1], 'base64'));
  }
  win.destroy();
}
app
  .whenReady()
  .then(render)
  .then(
    () => app.exit(0),
    (err) => {
      console.error(err.message.slice(0, 300));
      app.exit(1);
    },
  );
