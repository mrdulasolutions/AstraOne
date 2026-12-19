const q = new URLSearchParams(location.search);
const [x, y, w, h] = ['x', 'y', 'w', 'h'].map((k) => Number(q.get(k)));
const target = document.querySelector('div');
target.className = q.get('shape');
Object.assign(target.style, {
  left: x - w / 2 + 'px',
  top: y - h / 2 + 'px',
  width: w + 'px',
  height: h + 'px',
});
if (target.className === 'point') {
  const dx = x > innerWidth / 2 ? -1 : 1,
    dy = y > innerHeight / 2 ? -1 : 1;
  Object.assign(target.style, {
    left: x + 'px',
    top: y + 'px',
    transformOrigin: '0 0',
    transform: 'scale(' + dx + ',' + dy + ')',
  });
  target.innerHTML =
    '<svg width="66" height="66" viewBox="0 0 66 66"><path d="M58 58L5 5M5 38V5H38" stroke="currentColor" stroke-width="8" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>';
}
const tag = document.querySelector('span');
tag.textContent = q.get('label');
tag.hidden = !tag.textContent;
tag.style.left = Math.max(6, Math.min(innerWidth - tag.offsetWidth - 6, x - tag.offsetWidth / 2)) + 'px';
const topY = y - h / 2 - tag.offsetHeight - 12;
tag.style.top =
  Math.max(6, Math.min(innerHeight - tag.offsetHeight - 6, topY > 5 ? topY : y + h / 2 + 12)) + 'px';
