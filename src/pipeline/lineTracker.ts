import { containedRatio, key, similarity } from './strings';

export interface Commit { text: string; firstSeenMs: number }

const SAME_LINE = 0.75;
const RECENT = 4;
const GROW_CHARS = 3;

class Line {
  constructor(
    public key: string,
    public firstSeenMs: number,
    public done: boolean,
    public votes: Map<string, number> = new Map(),
  ) {}

  get seen() { let s = 0; for (const n of this.votes.values()) s += n; return s; }

  /** Прочтение, которое встретилось чаще всего (при равенстве — последнее). */
  get best() {
    let b = '', n = -1;
    for (const [t, c] of this.votes) if (c >= n) { b = t; n = c; }
    return b;
  }

  get ready() { return Math.max(0, ...this.votes.values()) >= 2 || this.seen >= 3; }

  get text() { let last = ''; for (const k of this.votes.keys()) last = k; return last; }
}

/** Та же строка: почти совпадает, или новая — это старая с дописанными словами. */
function sameLine(old: string, nw: string): boolean {
  if (similarity(old, nw) >= SAME_LINE) return true;
  if (old.length >= 4 && nw.length > old.length) return similarity(old, nw.substring(0, old.length)) >= 0.8;
  return false;
}

/**
 * Следит за строками субтитров и решает, какую строку озвучивать: как только прочитана
 * стабильно — один раз и по порядку. Если строка дописывается, озвучивается только добавленное.
 */
export class LineTracker {
  private screen: Line[] = [];
  private recent: string[] = [];

  onLines(lines: string[], nowMs: number): Commit[] {
    const out: Commit[] = [];
    const prev = this.screen;
    const used = new Array<boolean>(prev.length).fill(false);
    const next = lines.map(text => {
      const k = key(text);
      const m = prev.findIndex((p, i) => !used[i] && sameLine(p.key, k));
      if (m >= 0) {
        used[m] = true;
        const p = prev[m];
        if (k.length > p.key.length + GROW_CHARS) {
          return new Line(k, p.firstSeenMs, false, new Map([[text, 1]]));
        }
        const n = p.votes.get(text);
        p.votes.delete(text);
        p.votes.set(text, (n ?? 0) + 1);
        return new Line(k, p.firstSeenMs, p.done, p.votes);
      }
      return new Line(k, nowMs, false, new Map([[text, 1]]));
    });
    for (const line of next) if (line.ready && !line.done) this.commit(line, out);
    this.screen = next;
    return out;
  }

  /** Строка на экране, которая ещё не озвучена. */
  get liveLine(): string {
    for (let i = this.screen.length - 1; i >= 0; i--) if (!this.screen[i].done) return this.screen[i].text;
    return '';
  }

  reset() { this.screen = []; this.recent = []; }

  private commit(line: Line, out: Commit[]) {
    line.done = true;
    let text = line.best;
    const k = key(text);
    const history = this.recent.join('');
    // Уже звучало (та же строка, прочитана иначе).
    if (history && containedRatio(k, history) >= SAME_LINE) { this.remember(k); return; }
    const words = text.split(' ').filter(w => w.trim().length > 0);
    // Конец строки уже звучал (раньше OCR прочитал её без первых слов).
    for (let i = 1; i < words.length; i++) {
      const sk = key(words.slice(i).join(' '));
      if (sk.length >= Math.max(6, Math.trunc(k.length / 2)) && containedRatio(sk, history) >= SAME_LINE) {
        this.remember(k);
        return;
      }
    }
    // Начало строки уже звучало (строка дописалась) — только добавленное.
    for (let i = words.length - 1; i >= 1; i--) {
      const pk = key(words.slice(0, i).join(' '));
      if (pk.length >= 6 && containedRatio(pk, history) >= SAME_LINE) {
        text = words.slice(i).join(' ');
        break;
      }
    }
    this.remember(k);
    out.push({ text, firstSeenMs: line.firstSeenMs });
  }

  private remember(k: string) {
    this.recent.push(k);
    while (this.recent.length > RECENT) this.recent.shift();
  }
}
