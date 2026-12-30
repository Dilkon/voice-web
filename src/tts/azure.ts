import type { Voice } from '../pipeline/characters';
import type { VoiceLang } from './system';

export interface AzureVoiceInfo { id: string; label: string }

export function azureVoices(lang: VoiceLang): AzureVoiceInfo[] {
  return lang === 'uk'
    ? [{ id: 'uk-UA-PolinaNeural', label: 'Поліна' }, { id: 'uk-UA-OstapNeural', label: 'Остап' }]
    : [{ id: 'ru-RU-SvetlanaNeural', label: 'Светлана' }, { id: 'ru-RU-DariyaNeural', label: 'Дарья' }, { id: 'ru-RU-DmitryNeural', label: 'Дмитрий' }];
}

export const defaultAzureVoice = (lang: VoiceLang) => azureVoices(lang)[0].id;

/** Голоса персонажей: настоящие голоса языка и их варианты другой высоты (полутоны). */
export function maleVoices(lang: VoiceLang): Voice[] {
  const id = lang === 'uk' ? 'uk-UA-OstapNeural' : 'ru-RU-DmitryNeural';
  return [0, -3, 3, -5, 5].map(pitchSt => ({ id, pitchSt }));
}

export function femaleVoices(lang: VoiceLang): Voice[] {
  return lang === 'uk'
    ? [0, 3, -2, 5].map(pitchSt => ({ id: 'uk-UA-PolinaNeural', pitchSt }))
    : [
      { id: 'ru-RU-SvetlanaNeural', pitchSt: 0 }, { id: 'ru-RU-DariyaNeural', pitchSt: 0 },
      { id: 'ru-RU-SvetlanaNeural', pitchSt: 3 }, { id: 'ru-RU-DariyaNeural', pitchSt: -2 },
    ];
}

/** Ускорение, чтобы догнать субтитры (до 1.6×). */
export function catchUpSpeed(lagMs: number, waiting: number): number {
  const s = 1 + Math.max(0, lagMs - 1200) / 5000 + 0.15 * Math.max(0, waiting);
  return Math.min(1.6, Math.max(1, s));
}

export function buildSsml(text: string, voice: string, rate: number, pitchSt: number): string {
  const pct = Math.round((rate - 1) * 100);
  const rateStr = pct >= 0 ? `+${pct}%` : `${pct}%`;
  const pitchStr = pitchSt >= 0 ? `+${pitchSt}st` : `${pitchSt}st`;
  const esc = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<speak version='1.0' xml:lang='${voice.substring(0, 5)}'><voice name='${voice}'>` +
    `<prosody rate='${rateStr}' pitch='${pitchStr}'>${esc}</prosody></voice></speak>`;
}

const SAMPLE_RATE = 24000;
const SILENCE = 400; // амплитуда PCM 16 бит, ниже — тишина
const EDGE = 1200; // 50 мс мягкого края у начала и конца фразы (в отсчётах)
const CONNECT_TIMEOUT = 4000;
const READ_TIMEOUT = 8000;

/**
 * Вырезает тишину, которую Azure добавляет в начало и конец фразы (паузы внутри остаются).
 * Тишина, которая может оказаться концом, держится в буфере до следующего громкого отсчёта.
 */
export class SilenceTrimmer {
  started = false;
  private hold = new Int16Array(0);
  private odd: number | null = null;

  constructor(private emit: (s: Int16Array) => void, private onStart: () => void) {}

  push(bytes: Uint8Array) {
    let b = bytes;
    if (this.odd !== null) { const c = new Uint8Array(b.length + 1); c[0] = this.odd; c.set(b, 1); b = c; this.odd = null; }
    if (b.length % 2 === 1) { this.odd = b[b.length - 1]; b = b.subarray(0, b.length - 1); }
    const n = b.length / 2;
    const s = new Int16Array(n);
    for (let i = 0; i < n; i++) { const v = b[2 * i] | (b[2 * i + 1] << 8); s[i] = v > 32767 ? v - 65536 : v; }
    const h = new Int16Array(this.hold.length + n);
    h.set(this.hold); h.set(s, this.hold.length);
    this.hold = h;
    if (!this.started) {
      const first = this.hold.findIndex(v => v > SILENCE || v < -SILENCE);
      if (first < 0) { if (this.hold.length > EDGE) this.hold = this.hold.slice(this.hold.length - EDGE); return; }
      this.hold = this.hold.slice(Math.max(0, first - EDGE));
      this.started = true;
      this.onStart();
    }
    let last = -1;
    for (let i = this.hold.length - 1; i >= 0; i--) { const v = this.hold[i]; if (v > SILENCE || v < -SILENCE) { last = i; break; } }
    if (last >= 0) { this.emit(this.hold.slice(0, last + 1)); this.hold = this.hold.slice(last + 1); }
  }

  /** Конец фразы: хвостовую тишину не играем — только короткое затухание. */
  end() {
    if (this.started && this.hold.length > 0) this.emit(this.hold.slice(0, Math.min(this.hold.length, EDGE)));
    this.hold = new Int16Array(0);
  }
}

interface Utterance {
  text: string;
  firstSeenMs: number;
  chunks: Uint8Array[];
  done: boolean;
  failed: string | null;
  wake: (() => void) | null;
  abort: AbortController;
}

/**
 * Нейроголоса Microsoft Azure. Фразы звучат строго по порядку, текущая не обрывается;
 * каждая начинает скачиваться сразу, звук идёт потоком (Web Audio).
 */
export class AzureSpeaker {
  key = '';
  region = '';
  voice = '';
  rate = 1.3;
  lang: VoiceLang = 'ru';
  ctx: AudioContext | null = null;

  private queue: Utterance[] = [];
  private playing = false;
  private gen = 0;
  private nextTime = 0;
  private sources = new Set<AudioBufferSourceNode>();
  private auth: 'key' | 'token' = 'key';
  private token = '';
  private tokenAt = 0;

  constructor(
    private onSpeechStart: (latencyMs: number) => void,
    /** Ошибка до начала звука: фразу озвучит запасной голос (промис — пока она звучит). */
    private onFailure: (text: string, firstSeenMs: number, error: string) => Promise<void>,
  ) {}

  get configured() { return this.key.trim() !== '' && this.region.trim() !== ''; }

  speak(text: string, firstSeenMs: number, voiceId?: string | null, pitchSt = 0) {
    if (!text.trim()) return;
    // Фраз впереди: в очереди и ещё звучащая.
    const tail = this.ctx && this.queue.length === 0 && this.nextTime > this.ctx.currentTime ? 1 : 0;
    const waiting = this.queue.length + tail;
    const speed = catchUpSpeed(Date.now() - firstSeenMs, waiting);
    const u: Utterance = { text, firstSeenMs, chunks: [], done: false, failed: null, wake: null, abort: new AbortController() };
    this.queue.push(u);
    void this.download(u, voiceId || this.voice || defaultAzureVoice(this.lang), this.rate * speed, pitchSt);
    if (!this.playing) void this.playLoop(this.gen);
  }

  stop() {
    this.gen++;
    for (const u of this.queue) u.abort.abort();
    this.queue = [];
    for (const s of this.sources) { try { s.stop(); } catch { /* уже */ } }
    this.sources.clear();
    this.nextTime = 0;
    this.playing = false;
  }

  private async getToken(): Promise<string> {
    if (this.token && Date.now() - this.tokenAt < 8 * 60_000) return this.token;
    const r = await fetch(`https://${this.region}.api.cognitive.microsoft.com/sts/v1.0/issueToken`, {
      method: 'POST', headers: { 'Ocp-Apim-Subscription-Key': this.key },
    });
    if (!r.ok) throw Object.assign(new Error('token'), { status: r.status });
    this.token = await r.text();
    this.tokenAt = Date.now();
    return this.token;
  }

  private async request(ssml: string, signal: AbortSignal, auth: 'key' | 'token'): Promise<Response> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/ssml+xml',
      'X-Microsoft-OutputFormat': 'raw-24khz-16bit-mono-pcm',
    };
    if (auth === 'key') headers['Ocp-Apim-Subscription-Key'] = this.key;
    else headers['Authorization'] = 'Bearer ' + await this.getToken();
    return fetch(`https://${this.region}.tts.speech.microsoft.com/cognitiveservices/v1`, { method: 'POST', headers, body: ssml, signal });
  }

  private async download(u: Utterance, voice: string, rate: number, pitchSt: number) {
    const wake = () => { const w = u.wake; u.wake = null; w?.(); };
    let timer = setTimeout(() => u.abort.abort('timeout'), CONNECT_TIMEOUT);
    try {
      const ssml = buildSsml(u.text, voice, rate, pitchSt);
      let r: Response;
      try {
        r = await this.request(ssml, u.abort.signal, this.auth);
      } catch (e) {
        // Возможно, CORS не пропустил заголовок ключа — пробуем токен.
        if (this.auth === 'key' && !u.abort.signal.aborted && e instanceof TypeError) {
          r = await this.request(ssml, u.abort.signal, 'token');
          this.auth = 'token';
        } else throw e;
      }
      if (r.status !== 200) {
        u.failed = r.status === 401 || r.status === 403 ? 'Azure: неверный ключ или регион'
          : r.status === 429 ? 'Azure: превышен лимит запросов' : `Azure: ошибка ${r.status}`;
        if (r.status === 401 && this.auth === 'token') this.token = '';
        return;
      }
      const reader = r.body!.getReader();
      for (;;) {
        clearTimeout(timer);
        timer = setTimeout(() => u.abort.abort('timeout'), READ_TIMEOUT);
        const { done, value } = await reader.read();
        if (done) break;
        if (value?.length) { u.chunks.push(value); wake(); }
      }
    } catch (e) {
      const status = (e as { status?: number })?.status;
      if (!u.failed) {
        u.failed = status === 401 || status === 403 ? 'Azure: неверный ключ или регион'
          : `Azure: нет связи (${u.abort.signal.reason === 'timeout' ? 'Timeout' : (e as Error)?.name ?? 'Error'})`;
      }
    } finally {
      clearTimeout(timer);
      u.done = true;
      wake();
    }
  }

  private schedule(s: Int16Array) {
    const ctx = this.ctx;
    if (!ctx || s.length === 0) return;
    const buf = ctx.createBuffer(1, s.length, SAMPLE_RATE);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < s.length; i++) ch[i] = s[i] / 32768;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    if (this.nextTime < ctx.currentTime + 0.02) this.nextTime = ctx.currentTime + 0.02;
    src.start(this.nextTime);
    this.nextTime += buf.duration;
    this.sources.add(src);
    src.onended = () => this.sources.delete(src);
  }

  private async playLoop(gen: number) {
    this.playing = true;
    while (gen === this.gen && this.queue.length > 0) {
      const u = this.queue[0];
      let started = false;
      const trimmer = new SilenceTrimmer(s => this.schedule(s), () => {
        started = true;
        const ctx = this.ctx;
        const wait = ctx ? Math.max(0, this.nextTime - ctx.currentTime) * 1000 + 20 : 0;
        this.onSpeechStart(Date.now() + wait - u.firstSeenMs);
      });
      for (;;) {
        while (u.chunks.length > 0) trimmer.push(u.chunks.shift()!);
        if (u.done) break;
        await new Promise<void>(res => { u.wake = res; });
        if (gen !== this.gen) return;
      }
      trimmer.end();
      if (gen !== this.gen) return;
      if (u.failed && !started) {
        await this.waitPlayed(gen);
        if (gen !== this.gen) return;
        await this.onFailure(u.text, u.firstSeenMs, u.failed);
      }
      if (gen !== this.gen) return;
      this.queue.shift();
    }
    if (gen === this.gen) this.playing = false;
  }

  /** Дождаться, пока доиграет уже запланированный звук. */
  private async waitPlayed(gen: number) {
    const ctx = this.ctx;
    if (!ctx) return;
    const ms = (this.nextTime - ctx.currentTime) * 1000;
    if (ms > 0 && gen === this.gen) await new Promise(r => setTimeout(r, ms));
  }
}
