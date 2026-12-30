import './styles.css';
import { App } from './app';
import { azureVoices } from './tts/azure';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const root = $('root');
const stage = $('stage');
const frame = $('frame');
const video = $<HTMLVideoElement>('video');
const shadeTop = $('shade-top');
const shadeBottom = $('shade-bottom');
const zone = $('zone');
const statusEl = $('status');
const startBtn = $<HTMLButtonElement>('start');
const transcriptEl = $('transcript');
const settingsList = $('settings-list');
const debugBox = $('debug');
const debugCanvas = $<HTMLCanvasElement>('debug-canvas');
const debugText = $('debug-text');

// iPhone: 2 воркера OCR (память); на мощных устройствах — 3.
const cores = navigator.hardwareConcurrency || 4;
const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const WORKERS = isIOS ? 2 : Math.max(1, Math.min(3, cores - 1));

let settingsOpen = false;
let renderQueued = false;
const app = new App(video, WORKERS, () => queueRender());

function queueRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => { renderQueued = false; render(); });
}

// ---------- раскладка камеры (Fit) и рамки ----------

function layoutFrame() {
  const sw = stage.clientWidth, sh = stage.clientHeight;
  let w = sw, h = sw / app.aspect;
  if (h > sh) { h = sh; w = sh * app.aspect; }
  frame.style.width = `${w}px`;
  frame.style.height = `${h}px`;
  frame.style.left = `${(sw - w) / 2}px`;
  frame.style.top = `${(sh - h) / 2}px`;
  const { zoneTop, zoneBottom } = app.settings;
  shadeTop.style.height = `${zoneTop * 100}%`;
  shadeBottom.style.height = `${(1 - zoneBottom) * 100}%`;
  zone.style.top = `calc(${zoneTop * 100}% - 1.5px)`;
  zone.style.height = `calc(${(zoneBottom - zoneTop) * 100}% + 3px)`;
  zone.classList.toggle('dim', !app.running && !settingsOpen);
}

// ---------- перетаскивание рамки ----------

type Drag = { kind: 'top' | 'bottom' | 'move'; y0: number; top0: number; bottom0: number };
let drag: Drag | null = null;
const GRAB_PX = 48;
const MIN_ZONE = 0.03;

frame.addEventListener('pointerdown', e => {
  if (!settingsOpen) return;
  const r = frame.getBoundingClientRect();
  const y = (e.clientY - r.top) / r.height;
  const { zoneTop: top, zoneBottom: bottom } = app.settings;
  const grab = GRAB_PX / r.height;
  const dt = Math.abs(y - top), db = Math.abs(y - bottom);
  let kind: Drag['kind'] | null = null;
  if (dt < grab && dt <= db) kind = 'top';
  else if (db < grab) kind = 'bottom';
  else if (y > top && y < bottom) kind = 'move';
  if (!kind) return;
  drag = { kind, y0: y, top0: top, bottom0: bottom };
  frame.setPointerCapture(e.pointerId);
  e.preventDefault();
});

frame.addEventListener('pointermove', e => {
  if (!drag) return;
  const r = frame.getBoundingClientRect();
  const y = (e.clientY - r.top) / r.height;
  const d = y - drag.y0;
  let top = drag.top0, bottom = drag.bottom0;
  if (drag.kind === 'top') top = Math.min(Math.max(0, drag.top0 + d), bottom - MIN_ZONE);
  else if (drag.kind === 'bottom') bottom = Math.max(Math.min(1, drag.bottom0 + d), top + MIN_ZONE);
  else {
    const hgt = drag.bottom0 - drag.top0;
    top = Math.min(Math.max(0, drag.top0 + d), 1 - hgt);
    bottom = top + hgt;
  }
  app.set('zoneTop', +top.toFixed(4));
  app.set('zoneBottom', +bottom.toFixed(4));
});

const endDrag = () => { drag = null; };
frame.addEventListener('pointerup', endDrag);
frame.addEventListener('pointercancel', endDrag);

// ---------- кнопки ----------

startBtn.addEventListener('click', () => app.toggleRunning());
$('reset').addEventListener('click', () => { app.unlockAudio(); app.reset(); });
$('gear').addEventListener('click', () => { settingsOpen = true; renderSettings(); render(); });
$('close-settings').addEventListener('click', () => { settingsOpen = false; render(); });

// ---------- настройки ----------

function row(label: string, ...controls: (HTMLElement | string)[]) {
  const r = document.createElement('div');
  r.className = 'row';
  const l = document.createElement('label');
  l.textContent = label;
  const c = document.createElement('div');
  c.className = 'ctl';
  c.append(...controls);
  r.append(l, c);
  settingsList.append(r);
  return { row: r, label: l };
}

function options<T extends string | boolean>(items: [T, string][], value: T, onPick: (v: T) => void): HTMLElement[] {
  return items.map(([v, text]) => {
    const b = document.createElement('button');
    b.className = 'opt' + (v === value ? ' on' : '');
    b.textContent = text;
    b.addEventListener('click', () => { onPick(v); renderSettings(); });
    return b;
  });
}

function slider(min: number, max: number, step: number, value: number, onInput: (v: number) => void) {
  const s = document.createElement('input');
  s.type = 'range';
  s.min = String(min); s.max = String(max); s.step = String(step); s.value = String(value);
  const paint = () => s.style.setProperty('--p', `${((+s.value - min) / (max - min || 1)) * 100}%`);
  paint();
  s.addEventListener('input', () => { paint(); onInput(+s.value); });
  return s;
}

function textInput(type: 'text' | 'password', value: string, placeholder: string, onChange: (v: string) => void) {
  const i = document.createElement('input');
  i.type = type;
  i.value = value;
  i.placeholder = placeholder;
  i.autocomplete = 'off';
  i.autocapitalize = 'off';
  i.spellcheck = false;
  i.addEventListener('change', () => onChange(i.value.trim()));
  return i;
}

function renderSettings() {
  const s = app.settings;
  settingsList.replaceChildren();

  const cams = app.camera.cameras;
  if (cams.length > 1) {
    row('Камера', ...options(cams.map(c => [c.id, c.label] as [string, string]), app.camera.deviceId, id => {
      app.set('cameraId', id);
      app.set('zoom', 1);
      void startCamera();
    }));
  }

  const zc = app.camera.zoomCaps;
  if (zc) {
    const z = row(`Зум ${s.zoom.toFixed(1)}×`);
    z.row.querySelector('.ctl')!.append(slider(zc.min, zc.max, zc.step, Math.min(zc.max, Math.max(zc.min, s.zoom)), v => {
      z.label.textContent = `Зум ${v.toFixed(1)}×`;
      app.set('zoom', v);
    }));
  }

  row('Текст', ...options([['ukr', 'Укр'], ['rus', 'Ру'], ['eng', 'Eng']] as const, s.ocrLang, v => app.set('ocrLang', v)));
  row('Голос', ...options([['uk', 'Укр'], ['ru', 'Ру']] as const, s.voiceLang, v => app.set('voiceLang', v)));

  const rate = row(`Скорость ${s.speechRate.toFixed(1)}×`);
  rate.row.querySelector('.ctl')!.append(slider(0.8, 2.5, 0.1, s.speechRate, v => {
    rate.label.textContent = `Скорость ${v.toFixed(1)}×`;
    app.set('speechRate', Math.round(v * 10) / 10);
  }));

  row('Синтез', ...options([[false, 'Системный'], [true, 'Azure ☁']] as [boolean, string][], s.useAzure, v => app.set('useAzure', v)));

  if (s.useAzure) {
    row('Ключ', textInput('password', s.azureKey, 'ключ Azure Speech', v => { app.set('azureKey', v); renderSettings(); }));
    row('Регион', textInput('text', s.azureRegion, 'westeurope', v => app.set('azureRegion', v.toLowerCase().replace(/\s+/g, ''))));
    const voices = azureVoices(s.voiceLang);
    row('Тембр', ...options(voices.map(v => [v.id, v.label] as [string, string]), app.azureVoice,
      v => app.set(s.voiceLang === 'uk' ? 'azureVoiceUk' : 'azureVoiceRu', v)));
    if (!app.azure.configured) {
      const h = document.createElement('div');
      h.className = 'hint';
      h.textContent = 'Без ключа звучит системный голос.';
      settingsList.append(h);
    }
  } else {
    const voices = app.system.voices();
    if (voices.length > 1) {
      const cur = app.system.voice()?.name ?? '';
      row('Тембр', ...options(voices.map(v => [v.name, v.name + (v.localService ? '' : ' ☁')] as [string, string]), cur,
        v => app.set('ttsVoice', v)));
    }
    if (app.system.message) {
      const h = document.createElement('div');
      h.className = 'hint';
      h.textContent = 'Голос можно загрузить: Настройки iOS → Универсальный доступ → Устный контент → Голоса.';
      settingsList.append(h);
    }
  }

  row('Отладка', ...options([[false, 'Выкл'], [true, 'Вкл']] as [boolean, string][], s.debug, v => app.set('debug', v)));
}

// ---------- отрисовка ----------

let lastTranscript = '';
function render() {
  root.classList.toggle('settings-open', settingsOpen);
  layoutFrame();

  const st = app.status();
  statusEl.textContent = st.text;
  statusEl.classList.toggle('error', st.error);

  startBtn.disabled = app.ocrState !== 'READY';
  startBtn.textContent = app.running ? '■ СТОП' : '▶ СТАРТ';
  startBtn.classList.toggle('stop', app.running);

  const t = app.transcript + '\u0000' + app.liveText;
  if (t !== lastTranscript) {
    lastTranscript = t;
    transcriptEl.replaceChildren();
    if (!app.transcript && !app.liveText) {
      const e = document.createElement('span');
      e.className = 'empty';
      e.textContent = 'Текст субтитров появится здесь';
      transcriptEl.append(e);
    } else {
      transcriptEl.append(app.transcript);
      if (app.liveText) {
        const l = document.createElement('span');
        l.className = 'live';
        l.textContent = (app.transcript ? ' ' : '') + app.liveText;
        transcriptEl.append(l);
      }
      transcriptEl.scrollTop = transcriptEl.scrollHeight;
    }
  }

  debugBox.hidden = !(app.settings.debug && app.debug);
  if (app.settings.debug && app.debug) drawDebug();
}

let drawnDebug: unknown = null;
function drawDebug() {
  const d = app.debug!;
  if (drawnDebug === d) return;
  drawnDebug = d;
  const { band, result } = d;
  debugCanvas.width = band.width;
  debugCanvas.height = band.height;
  const ctx = debugCanvas.getContext('2d')!;
  ctx.drawImage(band, 0, 0);
  const k = band.width / Math.max(1, app.camera.video.videoWidth);
  ctx.strokeStyle = '#0f0';
  ctx.lineWidth = 2;
  for (const b of result.boxes) ctx.strokeRect(b.left * k, b.top * k, (b.right - b.left) * k, (b.bottom - b.top) * k);
  debugText.textContent = `#${result.id} ${result.timeMs} мс, уверенность ${result.confidence}%\n` + result.raw.join('\n');
}

window.addEventListener('resize', queueRender);
new ResizeObserver(queueRender).observe(stage);

// ---------- камера ----------

async function startCamera() {
  const denied = $('denied');
  try {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw new Error('Нужен HTTPS (защищённое соединение).');
    await app.camera.start(app.settings.cameraId);
    denied.hidden = true;
    // Сохранённый зум (по умолчанию 1×) — и сброс зума, с которым камера могла стартовать.
    if (app.camera.zoomCaps) await app.camera.setZoom(app.settings.zoom);
    if (settingsOpen) renderSettings();
    loopFrames();
  } catch (e) {
    denied.hidden = false;
    $('denied-reason').textContent = (e as Error)?.message ?? String(e);
  }
  queueRender();
}

let looping = false;
let frames = 0;
function frameTick() {
  frames++;
  try { app.onFrame(); } catch (e) { console.error('frame', e); }
}
(window as unknown as { __frames: () => number }).__frames = () => frames;
function loopFrames() {
  if (looping) return;
  looping = true;
  const v = video as HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number };
  if (v.requestVideoFrameCallback) {
    const tick = () => { v.requestVideoFrameCallback!(tick); frameTick(); };
    v.requestVideoFrameCallback(tick);
  } else {
    const tick = () => { requestAnimationFrame(tick); frameTick(); };
    requestAnimationFrame(tick);
  }
}

$('retry').addEventListener('click', () => void startCamera());
void startCamera();
render();

// ---------- офлайн (PWA) ----------

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register('sw.js').catch(e => console.warn('sw', e));
}
