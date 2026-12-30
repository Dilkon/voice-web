import { containedRatio, key } from './strings';

export const GONE_WAIT_MS = 600;
export const MAX_WAIT_MS = 1500;
const SENTENCE_END = /[.!?…]+[»"')]*\s*$/;
// «- Реплика» или «Имя:» / «Имя Фамилия:» в начале строки.
const NEW_SPEAKER = /^\s*([-–—]|\p{L}+(\s\p{L}+)?:)/u;

/** Собирает строки субтитров в целые предложения для голоса. */
export class PhraseJoiner {
  private buf = '';
  private firstSeenMs = 0;
  private lastPiece = '';
  private addedMs = 0;
  private goneMs = -1;

  constructor(private speak: (text: string, firstSeenMs: number) => void) {}

  add(text: string, firstSeenMs: number, nowMs: number) {
    if (text.trim().length === 0) return;
    if (this.buf && NEW_SPEAKER.test(text)) this.flush();
    if (!this.buf) this.firstSeenMs = firstSeenMs; else this.buf += ' ';
    this.buf += text.trim();
    this.lastPiece = text;
    this.addedMs = nowMs;
    this.goneMs = -1;
    if (SENTENCE_END.test(text)) this.flush();
  }

  /** Вызывается регулярно со строками, которые сейчас на экране. */
  tick(visible: string[], nowMs: number) {
    if (!this.buf) return;
    const k = key(this.lastPiece);
    const onScreen = visible.some(v => { const kv = key(v); return kv.includes(k) || containedRatio(k, kv) >= 0.75; });
    if (onScreen) this.goneMs = -1; else if (this.goneMs < 0) this.goneMs = nowMs;
    if ((this.goneMs >= 0 && nowMs - this.goneMs >= GONE_WAIT_MS) || nowMs - this.addedMs >= MAX_WAIT_MS) this.flush();
  }

  flush() {
    if (!this.buf) return;
    const text = this.buf;
    this.buf = '';
    this.speak(text, this.firstSeenMs);
  }

  clear() { this.buf = ''; }
}
