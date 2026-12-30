import { isLetter, isUpper } from './strings';

const MUCH_MORE_FREQUENT = 8;

/** Буквы, которые OCR путает, и на что их пробовать заменить. */
const CONFUSABLE: Record<string, string[]> = {
  'й': ['ї', 'і', 'ії'], 'ї': ['й', 'і', 'ії'], 'і': ['ї', 'и', 'й'],
  'и': ['і', 'й'], 'е': ['є', 'с', 'ё'], 'є': ['е'],
  'ё': ['е'], 'ь': ['ъ', 'ы'], 'ъ': ['ь'], 'ы': ['ь'],
  'ш': ['щ'], 'щ': ['ш'], 'п': ['н', 'л'], 'н': ['п', 'и'],
  'л': ['п'], 'з': ['э'], 'э': ['з', 'є'], 'ц': ['и'],
  'r': ['г'], 'i': ['і'], 'e': ['е'], 'o': ['о'],
  'a': ['а'], 'c': ['с'], 'p': ['р'], 'x': ['х'],
  'y': ['у'], 'k': ['к'], 'm': ['м'],
};

export type Ranks = Map<string, number>;

/** Файл: «слово частота» в строке, по убыванию частоты. Ранг = номер строки. */
export function readRanks(text: string): Ranks {
  const rank: Ranks = new Map();
  const lines = text.split(/\r\n|\n|\r/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const sp = line.indexOf(' ');
    const w = (sp >= 0 ? line.substring(0, sp) : line).toLowerCase().replace(/’/g, "'");
    if (w && !rank.has(w)) rank.set(w, i);
  }
  return rank;
}

export function lexiconFile(lang: string): string {
  return lang === 'ukr' ? 'uk.txt' : lang === 'eng' ? 'en.txt' : 'ru.txt';
}

export function neighbour(lang: string): string | null {
  return lang === 'ukr' ? 'rus' : lang === 'rus' ? 'ukr' : null;
}

function confusableVariants(w: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < w.length; i++) {
    const subs = CONFUSABLE[w[i]];
    if (!subs) continue;
    for (const s of subs) out.push(w.substring(0, i) + s + w.substring(i + 1));
  }
  // «ї» иногда читается двумя буквами: «ii», «іі» → «ї».
  for (const pair of ['ii', 'іі', 'ії', 'її']) {
    let idx = w.indexOf(pair);
    while (idx >= 0) {
      out.push(w.substring(0, idx) + 'ї' + w.substring(idx + 2));
      out.push(w.substring(0, idx) + 'ії' + w.substring(idx + 2));
      idx = w.indexOf(pair, idx + 1);
    }
  }
  return out;
}

function matchCase(original: string, fixed: string): string {
  if (original.length > 1 && [...original].every(c => !isLetter(c) || isUpper(c))) return fixed.toUpperCase();
  if (isUpper(original[0])) return fixed.charAt(0).toUpperCase() + fixed.substring(1);
  return fixed;
}

/** Исправление ошибок OCR по частотному словарю (только похожие буквы). */
export class Lexicon {
  constructor(private rank: Ranks, private foreign: Ranks | null = null) {}

  correctLine(line: string): string {
    return line.split(' ').map(t => this.correctToken(t)).join(' ');
  }

  private correctToken(token: string): string {
    let start = -1, end = -1;
    for (let i = 0; i < token.length; i++) if (isLetter(token[i])) { if (start < 0) start = i; end = i; }
    if (start < 0 || end <= start) return token;
    const core = token.substring(start, end + 1);
    for (const c of core) if (!isLetter(c) && c !== "'" && c !== '’' && c !== '-') return token;
    return token.substring(0, start) + this.correctWord(core) + token.substring(end + 1);
  }

  correctWord(word: string): string {
    const lower = word.toLowerCase().replace(/’/g, "'");
    if (lower.length < 2) return word;
    const { rank, foreign } = this;
    const own = rank.get(lower);
    if (own !== undefined) {
      const variants: [string, number][] = [];
      for (const v of confusableVariants(lower)) { const r = rank.get(v); if (r !== undefined) variants.push([v, r]); }
      const minBy = (xs: [string, number][]) => xs.reduce<[string, number] | null>((b, x) => (b && b[1] <= x[1] ? b : x), null);
      const foreignRank = foreign?.get(lower);
      const native = foreign && foreignRank !== undefined && foreignRank < own
        ? minBy(variants.filter(v => !foreign.has(v[0]))) : null;
      const better = native ?? minBy(variants.filter(v => v[1] * MUCH_MORE_FREQUENT < own));
      return better ? matchCase(word, better[0]) : word;
    }

    let best: string | null = null;
    let bestRank = Number.MAX_SAFE_INTEGER;
    const consider = (c: string) => {
      const r = rank.get(c);
      if (r === undefined) return;
      // Не «исправляем» на слово соседнего языка («п'ять» → «пять»).
      if (foreign && foreign.has(c) && foreign.get(c)! < r) return;
      if (r < bestRank) { best = c; bestRank = r; }
    };
    const singles = confusableVariants(lower);
    singles.forEach(consider);
    if (best == null) singles.forEach(v => confusableVariants(v).forEach(consider));
    return best == null ? word : matchCase(word, best);
  }
}
