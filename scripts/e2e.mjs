// Сквозная проверка в headless Chrome: поддельная камера (canvas с субтитрами) → OCR → голос (перехват).
// Запуск: npm run build && node scripts/e2e.mjs
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';

const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const server = spawn('npx vite preview --port 4319 --strictPort', { shell: true, stdio: 'pipe' });
await new Promise(r => setTimeout(r, 2500));

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, ignoreHTTPSErrors: true });
page.on('console', m => { if (m.type() !== 'debug') console.log('  [page]', m.text()); });
page.on('pageerror', e => console.log('  [pageerror]', e.message));

if (process.env.AZURE_BAD) await page.addInitScript(() => { localStorage.setItem('azure_key', 'invalid-test-key'); localStorage.setItem('use_azure', 'true'); });
await page.addInitScript(() => {
  const subs = [
    [0, 2500, ['Где ты был вчера?']],
    [3000, 6000, ['Я ходил', 'в магазин за хлебом.']],
    [6500, 9000, ['Кратос: Останови этот вагон.']],
    [9500, 12000, ['Атрей: Почему мы стоим']],
    [12000, 14000, ['здесь так долго?']],
  ];
  let t0 = -1;
  window.__startSubs = () => { t0 = performance.now(); };
  const c = document.createElement('canvas');
  c.width = 1920; c.height = 1080;
  const ctx = c.getContext('2d');
  function draw() {
    const t = t0 < 0 ? -1 : performance.now() - t0;
    const g = ctx.createLinearGradient(0, 0, 1920, 1080);
    g.addColorStop(0, '#355'); g.addColorStop(1, '#a86');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 1920, 1080);
    // «Движение» в игре, в том числе за субтитрами.
    const ph = performance.now() / 15;
    for (let k = 0; k < 6; k++) { ctx.fillStyle = k % 2 ? '#c95' : '#456'; ctx.fillRect(((ph + k * 330) % 2200) - 200, 120 + k * 150, 180, 260); }
    const s = subs.find(([a, b]) => t >= a && t < b);
    if (s) {
      ctx.font = 'bold 54px Arial'; ctx.textAlign = 'center';
      s[2].forEach((line, i) => {
        const y = 860 + i * 70;
        ctx.lineWidth = 8; ctx.strokeStyle = '#000'; ctx.strokeText(line, 960, y);
        ctx.fillStyle = '#fff'; ctx.fillText(line, 960, y);
      });
    }
    requestAnimationFrame(draw);
  }
  draw();
  const stream = c.captureStream(30);
  const track = stream.getVideoTracks()[0];
  track.getCapabilities = () => ({ zoom: { min: 0.5, max: 8, step: 0.1 } });
  track.getSettings = () => ({ deviceId: 'cam0', width: 1920, height: 1080 });
  navigator.mediaDevices.getUserMedia = async () => stream;
  navigator.mediaDevices.enumerateDevices = async () => [
    { kind: 'videoinput', deviceId: 'cam0', label: 'camera2 0, facing back' },
    { kind: 'videoinput', deviceId: 'cam1', label: 'camera2 1, facing front' },
    { kind: 'videoinput', deviceId: 'cam2', label: 'camera2 2, facing back' },
  ];

  window.__spoken = [];
  if (localStorage.getItem('debug') == null) localStorage.setItem('debug', 'true');
  speechSynthesis.getVoices = () => [];
  speechSynthesis.speak = u => {
    if (!u.text.trim()) return;
    const at = t0 < 0 ? -1 : Math.round(performance.now() - t0);
    window.__spoken.push(`${at} мс: ${u.text}`);
    setTimeout(() => u.onstart?.(new Event('start')), 5);
    setTimeout(() => u.onend?.(new Event('end')), 30);
  };
  speechSynthesis.cancel = () => {};
});

await page.goto('https://localhost:4319/');
const t = Date.now();
await page.waitForFunction(() => !document.getElementById('start').disabled, null, { timeout: 120000 });
console.log(`OCR готов за ${Date.now() - t} мс; статус:`, await page.textContent('#status'));
await page.click('#start');
await page.evaluate(() => window.__startSubs());
for (let i = 0; i < 16; i++) { await page.waitForTimeout(1000); if (process.env.DEBUG) console.log(i + 1, 'с |', (await page.textContent('#debug-text'))?.replace(/\n/g, ' | '), '|', await page.textContent('#status'), '| кадров', await page.evaluate(() => window.__frames())); }
const spoken = await page.evaluate(() => window.__spoken);
console.log('Озвучено:\n  ' + spoken.join('\n  '));
console.log('Статус:', await page.textContent('#status'));
console.log('Стенограмма:', await page.textContent('#transcript'));
await page.screenshot({ path: process.env.SHOT ?? 'e2e.png' });
await page.click('#gear');
await page.screenshot({ path: (process.env.SHOT ?? 'e2e.png').replace('.png', '-settings.png') });
await page.setViewportSize({ width: 844, height: 390 });
await page.click('#close-settings');
await page.screenshot({ path: (process.env.SHOT ?? 'e2e.png').replace('.png', '-landscape.png') });
await browser.close();
server.kill();
process.exit(0);
