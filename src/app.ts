import { Camera } from './camera';
import { OcrPool, type OcrState } from './ocr/pool';
import type { OcrResult } from './ocr/types';
import { Characters, split } from './pipeline/characters';
import { Lexicon, lexiconFile, neighbour, readRanks } from './pipeline/lexicon';
import { LineTracker, type Commit } from './pipeline/lineTracker';
import { PhraseJoiner } from './pipeline/phraseJoiner';
import { clean, forSpeech } from './pipeline/textCleaner';
import { loadSettings, saveSetting, type Settings } from './settings';
import { AzureSpeaker, defaultAzureVoice, femaleVoices, maleVoices } from './tts/azure';
import { SystemSpeaker } from './tts/system';

const FRAME_INTERVAL_MS = 100;
const CHANGE_THRESHOLD = 3.0;
const MIN_CONFIDENCE = 25;
const SIG_W = 96, SIG_H = 16;

/** Подпись полосы: яркость 96×16. */
function signature(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D): Uint8Array {
  const px = ctx.getImageData(0, 0, SIG_W, SIG_H).data;
  const out = new Uint8Array(SIG_W * SIG_H);
  for (let i = 0, p = 0; i < out.length; i++, p += 4) out[i] = Math.trunc((px[p] * 299 + px[p + 1] * 587 + px[p + 2] * 114) / 1000);
  return out;
}

function difference(a: Uint8Array | null, b: Uint8Array | null): number {
  if (!a || !b || a.length !== b.length) return Infinity;
  let s = 0;
  for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
  return s / a.length;
}

const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : 0);
const push20 = (xs: number[], v: number) => { xs.push(v); while (xs.length > 20) xs.shift(); };

function canvas(w: number, h: number) {
  if (typeof OffscreenCanvas !== 'undefined') {
    const c = new OffscreenCanvas(w, h);
    return { c, ctx: c.getContext('2d', { willReadFrequently: true })! as OffscreenCanvasRenderingContext2D };
  }
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return { c, ctx: c.getContext('2d', { willReadFrequently: true })! as CanvasRenderingContext2D };
}

export interface DebugFrame { band: HTMLCanvasElement; result: OcrResult }

/** Конвейер: камера → OCR → строки → фразы → голос. */
export class App {
  settings: Settings = loadSettings();
  camera: Camera;
  pool: OcrPool;
  system: SystemSpeaker;
  azure: AzureSpeaker;

  running = false;
  ocrState: OcrState = 'LOADING';
  transcript = '';
  liveText = '';
  ocrTimeMs = 0;
  latencyMs = 0;
  speechLatencyMs = 0;
  azureMessage = '';
  aspect = 16 / 9;
  debug: DebugFrame | null = null;

  private tracker = new LineTracker();
  private phrases: PhraseJoiner;
  private characters = new Characters();
  private lexicon: Lexicon | null = null;
  private lexiconLang = '';
  private lastLines: string[] = [];
  private lastAnalysisMs = 0;
  private lastDispatchedId = 0;
  private lastDispatchedSig: Uint8Array | null = null;
  private lastHandledId = 0;
  private imageConfirmedId = -1;
  private resetRequested = false;
  private latencies: number[] = [];
  private speechLatencies: number[] = [];
  private sig = canvas(SIG_W, SIG_H);
  private band: ReturnType<typeof canvas> | null = null;
  private debugBands = new Map<number, HTMLCanvasElement>();
  private audioCtx: AudioContext | null = null;
  private wakeLock: { release(): Promise<void> } | null = null;

  constructor(video: HTMLVideoElement, workers: number, private onChange: () => void) {
    this.camera = new Camera(video);
    this.phrases = new PhraseJoiner((t, f) => {
      try { this.speakOut(t, f); } catch (e) { console.error('speak', e); }
    });
    const onStart = (lat: number) => { push20(this.speechLatencies, lat); this.speechLatencyMs = avg(this.speechLatencies); this.onChange(); };
    this.system = new SystemSpeaker(onStart, () => this.onChange());
    this.azure = new AzureSpeaker(onStart, (text, firstSeen, err) => {
      this.azureMessage = err;
      this.onChange();
      return this.system.speak(text, firstSeen);
    });
    this.applyVoiceSettings();
    this.pool = new OcrPool(workers, r => this.onResult(r), s => { this.ocrState = s; this.onChange(); });
    this.loadLexicon();
    setInterval(() => this.phrases.tick(this.lastLines, Date.now()), 100);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && this.wakeLock) void this.requestWakeLock(); });
    this.sig.ctx.imageSmoothingEnabled = true;
  }

  // ---------- настройки ----------

  set<K extends keyof Settings>(k: K, v: Settings[K]) {
    const old = this.settings[k];
    saveSetting(this.settings, k, v);
    if (old === v) return;
    switch (k) {
      case 'zoneTop': case 'zoneBottom': this.resetRequested = true; break;
      case 'ocrLang': this.reset(); this.loadLexicon(); break;
      case 'azureKey': case 'azureRegion': this.azureMessage = ''; this.applyVoiceSettings(); break;
      case 'zoom': void this.camera.setZoom(v as number); break;
      case 'cameraId': this.resetRequested = true; break;
      case 'debug': this.debug = null; this.debugBands.clear(); break;
      default: this.applyVoiceSettings();
    }
    this.onChange();
  }

  applyVoiceSettings() {
    const s = this.settings;
    this.system.lang = s.voiceLang;
    this.system.rate = s.speechRate;
    this.system.voiceName = s.ttsVoice;
    this.system.check();
    this.azure.key = s.azureKey.trim();
    this.azure.region = s.azureRegion.trim().toLowerCase().replace(/\s+/g, '');
    this.azure.lang = s.voiceLang;
    this.azure.rate = s.speechRate;
    this.azure.voice = (s.voiceLang === 'uk' ? s.azureVoiceUk : s.azureVoiceRu) || defaultAzureVoice(s.voiceLang);
  }

  get azureVoice() { return this.azure.voice; }
  get usingAzure() { return this.settings.useAzure && this.azure.configured; }

  private loadLexicon() {
    const lang = this.settings.ocrLang;
    this.lexicon = null;
    this.lexiconLang = lang;
    const base = import.meta.env.BASE_URL;
    const read = (l: string) => fetch(`${base}lexicon/${lexiconFile(l)}`).then(r => { if (!r.ok) throw new Error(String(r.status)); return r.text(); }).then(readRanks);
    const n = neighbour(lang);
    Promise.all([read(lang), n ? read(n) : Promise.resolve(null)])
      .then(([rank, foreign]) => { if (this.lexiconLang === lang) this.lexicon = new Lexicon(rank, foreign); })
      .catch(e => console.warn('lexicon', e));
  }

  // ---------- старт / стоп ----------

  /** Вызывать только из обработчика нажатия: iOS разблокирует звук лишь жестом. */
  toggleRunning() {
    this.unlockAudio();
    this.running = !this.running;
    this.reset();
    if (this.running) void this.requestWakeLock();
    this.onChange();
  }

  unlockAudio() {
    try {
      const nav = navigator as Navigator & { audioSession?: { type: string } };
      if (nav.audioSession) nav.audioSession.type = 'playback'; // звук и при беззвучном режиме
    } catch { /* нет */ }
    if (!this.audioCtx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.audioCtx = new AC();
      this.azure.ctx = this.audioCtx;
    }
    void this.audioCtx.resume();
    // Короткий тихий звук: «будит» Web Audio на iOS.
    const b = this.audioCtx.createBuffer(1, 1, 22050);
    const src = this.audioCtx.createBufferSource();
    src.buffer = b; src.connect(this.audioCtx.destination); src.start();
    this.system.unlock();
  }

  async requestWakeLock() {
    try {
      const wl = (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock;
      if (wl) this.wakeLock = await wl.request('screen');
    } catch (e) { console.warn('wakeLock', e); }
  }

  reset() {
    this.resetRequested = true;
    this.system.stop();
    this.azure.stop();
    this.tracker.reset();
    this.phrases.clear();
    this.characters.reset();
    this.lastLines = [];
    this.transcript = '';
    this.liveText = '';
    this.onChange();
  }

  // ---------- кадры ----------

  /** Вызывается на каждый кадр камеры. */
  onFrame() {
    const video = this.camera.video;
    const vw = video.videoWidth, vh = video.videoHeight;
    if (!vw || !vh) return;
    if (Math.abs(vw / vh - this.aspect) > 0.001) { this.aspect = vw / vh; this.onChange(); }
    if (!this.running || this.ocrState !== 'READY') return;
    const now = Date.now();
    if (now - this.lastAnalysisMs < FRAME_INTERVAL_MS) return;
    this.lastAnalysisMs = now;
    if (this.resetRequested) {
      this.resetRequested = false;
      this.lastDispatchedSig = null;
      this.lastHandledId = this.lastDispatchedId;
      this.imageConfirmedId = -1;
    }
    const { zoneTop, zoneBottom } = this.settings;
    const sy = Math.round(zoneTop * vh);
    const sh = Math.max(1, Math.round((zoneBottom - zoneTop) * vh));
    this.sig.ctx.drawImage(video, 0, sy, vw, sh, 0, 0, SIG_W, SIG_H);
    const sig = signature(this.sig.ctx);
    if (difference(sig, this.lastDispatchedSig) <= CHANGE_THRESHOLD) {
      // Полоса не изменилась: второе прочтение тех же строк без OCR.
      if (this.imageConfirmedId !== this.lastDispatchedId) {
        this.imageConfirmedId = this.lastDispatchedId;
        if (this.lastHandledId === this.lastDispatchedId) this.handle(this.tracker.onLines(this.lastLines, now));
      }
      return;
    }
    const worker = this.pool.reserve();
    if (worker < 0) return;
    if (!this.band || this.band.c.width !== vw || this.band.c.height !== sh) this.band = canvas(vw, sh);
    this.band.ctx.drawImage(video, 0, sy, vw, sh, 0, 0, vw, sh);
    this.lastDispatchedSig = sig;
    const id = ++this.lastDispatchedId;
    if (this.settings.debug) this.keepDebugBand(id);
    const c = this.band.c;
    if ('transferToImageBitmap' in c) {
      const bmp = (c as OffscreenCanvas).transferToImageBitmap();
      this.band = null; // после transfer холст пуст
      this.pool.send(worker, id, now, bmp);
    } else {
      createImageBitmap(c).then(bmp => this.pool.send(worker, id, now, bmp), () => this.pool.release(worker));
    }
  }

  private keepDebugBand(id: number) {
    const src = this.band!.c;
    const w = Math.min(640, src.width);
    const h = Math.max(1, Math.round(src.height * w / src.width));
    const d = document.createElement('canvas');
    d.width = w; d.height = h;
    d.getContext('2d')!.drawImage(src as CanvasImageSource, 0, 0, w, h);
    this.debugBands.set(id, d);
    for (const k of this.debugBands.keys()) if (k < id - 8) this.debugBands.delete(k);
  }

  private onResult(r: OcrResult) {
    if (this.settings.debug) {
      const band = this.debugBands.get(r.id);
      this.debugBands.delete(r.id);
      if (band) this.debug = { band, result: r };
    }
    const lang = this.settings.ocrLang;
    const lex = this.lexicon;
    const lines = r.confidence >= MIN_CONFIDENCE ? clean(r.text, lang).map(l => (lex ? lex.correctLine(l) : l)) : [];
    if (r.id <= this.lastHandledId) { this.onChange(); return; } // устарел
    this.lastHandledId = r.id;
    this.ocrTimeMs = r.timeMs;
    this.lastLines = lines;
    this.handle(this.tracker.onLines(lines, r.frameMs));
    if (this.imageConfirmedId === r.id) this.handle(this.tracker.onLines(lines, Date.now()));
    this.onChange();
  }

  private handle(commits: Commit[]) {
    for (const c of commits) {
      if (!c.text.trim()) continue;
      push20(this.latencies, Date.now() - c.firstSeenMs);
      this.latencyMs = avg(this.latencies);
      this.transcript += (this.transcript ? ' ' : '') + c.text;
      if (this.transcript.length > 4000) this.transcript = this.transcript.slice(-2000);
      if (this.running) this.phrases.add(c.text, c.firstSeenMs, Date.now());
    }
    this.liveText = this.tracker.liveLine;
  }

  private speakOut(line: string, firstSeenMs: number) {
    const parsed = split(line);
    const text = forSpeech(parsed.text);
    if (!text) return;
    if (this.usingAzure) {
      const lang = this.settings.voiceLang;
      const v = this.characters.voiceFor(parsed, maleVoices(lang), femaleVoices(lang), Date.now());
      this.azure.speak(text, firstSeenMs, v?.id, v?.pitchSt ?? 0);
    } else {
      void this.system.speak(text, firstSeenMs);
    }
  }

  // ---------- статус ----------

  status(): { text: string; error: boolean } {
    if (this.ocrState === 'LOADING') return { text: 'Загрузка OCR…', error: false };
    if (this.ocrState === 'ERROR') return { text: 'Ошибка OCR', error: true };
    const msg = this.azureMessage || (this.usingAzure ? '' : this.system.message);
    if (msg) return { text: msg, error: true };
    if (this.running && this.ocrTimeMs > 0) {
      let t = `OCR ${this.ocrTimeMs} мс`;
      if (this.latencyMs > 0) t += ` · текст ${this.latencyMs} мс`;
      if (this.speechLatencyMs > 0) t += ` · звук ${this.speechLatencyMs} мс`;
      return { text: t, error: false };
    }
    return { text: 'Готово', error: false };
  }
}
