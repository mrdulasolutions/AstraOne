// Run with npm run icons on macOS. Build the ICNS and menu-bar representations
// from the same artwork used by the popover and the cursor companion.
'use strict';
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const dest = path.join(root, 'src/renderer/assets/brand');
const iconset = path.join(__dirname, 'icon.iconset');
const tile = fs.readFileSync(path.join(root, 'brand/AstraOne.png'));

// Paths use a 100-unit design grid. The tiny template has a larger aperture
// so the four points stay distinct at an 18-point menu bar size.
const silhouette =
  'M50 2C53 2 55.2 3.6 57.6 8.1L91.3 73.8C95.7 82.5 98 88.7 98 92.8C98 97.3 95.4 98.3 91.2 95.6C76.3 85.5 62.7 76.6 50 76.6C37.3 76.6 23.7 85.5 8.8 95.6C4.6 98.3 2 97.3 2 92.8C2 88.7 4.3 82.5 8.7 73.8L42.4 8.1C44.8 3.6 47 2 50 2Z';
const star =
  'M50 25C52.4 40 56.6 45 71 48C56.6 50.8 52.4 55 50 70C47.6 55 43.4 50.8 29 48C43.4 45 47.6 40 50 25Z';
const smallStar = 'M50 22Q53.7 44 73 48Q53.7 51.5 50 71Q46.3 51.5 27 48Q46.3 44 50 22Z';
const colors =
  '<defs><linearGradient id="aurora" x1=".17" y1=".77" x2=".84" y2=".16"><stop stop-color="#3814c4"/><stop offset=".43" stop-color="#3342f4"/><stop offset=".8" stop-color="#008ffa"/><stop offset="1" stop-color="#38daff"/></linearGradient><radialGradient id="glow" cx=".95" cy=".91" r=".63"><stop stop-color="#ab45fa"/><stop offset="1" stop-color="#7641f6" stop-opacity="0"/></radialGradient></defs>';
function shape(cutout) {
  const d = silhouette + cutout;
  return (
    '<path fill-rule="evenodd" fill="url(#aurora)" d="' +
    d +
    '"/><path fill-rule="evenodd" fill="url(#glow)" d="' +
    d +
    '"/>'
  );
}
function svg(viewBox, body) {
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + viewBox + '">' + body + '</svg>\n';
}
const mark = svg('0 0 100 100', colors + shape(star));
const template = svg('-4 -5 108 108', '<path fill-rule="evenodd" d="' + silhouette + smallStar + '"/>');
const pointer = svg(
  '0 0 44 44',
  colors +
    '<g transform="translate(14.5 16.5) rotate(-31) scale(.29) translate(-50 -48)">' +
    '<path d="' +
    silhouette +
    '" fill="white" stroke="white" stroke-width="10" stroke-linejoin="round"/>' +
    shape(star) +
    '</g>',
);
async function exportIcons() {
  fs.mkdirSync(dest, { recursive: true });
  fs.mkdirSync(iconset, { recursive: true });
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } });
  await win.loadURL('data:text/html,<meta charset="utf-8">');
  async function raster(asset, pixels, inset = 0) {
    const mime = typeof asset === 'string' ? 'image/svg+xml' : 'image/png';
    const src = 'data:' + mime + ';base64,' + Buffer.from(asset).toString('base64');
    const png = await win.webContents.executeJavaScript(
      '(' + render.toString() + ')(' + JSON.stringify(src) + ',' + pixels + ',' + inset + ')',
    );
    return Buffer.from(png.split(',')[1], 'base64');
  }
  function render(src, pixels, inset) {
    const image = new Image();
    image.src = src;
    return image.decode().then(() => {
      const canvas = document.createElement('canvas');
      const high = pixels < 256 ? 4 : 1;
      canvas.width = canvas.height = pixels * high;
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      const offset = canvas.width * inset;
      const width = canvas.width - 2 * offset;
      ctx.drawImage(image, offset, offset, width, width);
      if (high === 1) return canvas.toDataURL();
      const output = document.createElement('canvas');
      output.width = output.height = pixels;
      const down = output.getContext('2d');
      down.imageSmoothingQuality = 'high';
      down.drawImage(canvas, 0, 0, pixels, pixels);
      return output.toDataURL();
    });
  }
  for (const [name, source] of Object.entries({ mark, pointer, template }))
    fs.writeFileSync(path.join(dest, name + '.svg'), source);
  for (const scale of [1, 2]) {
    const name = 'AstraTemplate' + (scale === 2 ? '@2x' : '') + '.png';
    fs.writeFileSync(path.join(dest, name), await raster(template, 18 * scale));
  }
  fs.writeFileSync(path.join(dest, 'app.png'), await raster(tile, 256));
  for (const points of [16, 32, 128, 256, 512])
    for (const scale of [1, 2]) {
      const name = 'icon_' + points + 'x' + points + (scale === 2 ? '@2x' : '') + '.png';
      // Align the tile to the macOS icon grid, with a slightly larger face at 16pt.
      fs.writeFileSync(
        path.join(iconset, name),
        await raster(tile, points * scale, points === 16 ? 0.049 : 0.078),
      );
    }
  execFileSync('/usr/bin/iconutil', ['-c', 'icns', '-o', path.join(__dirname, 'icon.icns'), iconset]);
  win.destroy();
}
app
  .whenReady()
  .then(exportIcons)
  .then(
    () => app.exit(0),
    (err) => {
      console.error(err);
      app.exit(1);
    },
  );
