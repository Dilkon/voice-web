/** Общие строковые функции (как в Kotlin: Char.isLetter / isDigit / isLetterOrDigit). */

const LETTER = /\p{L}/u;
const DIGIT = /\p{Nd}/u;
const UPPER = /\p{Lu}/u;

export const isLetter = (c: string | undefined): boolean => !!c && LETTER.test(c);
export const isDigit = (c: string | undefined): boolean => !!c && DIGIT.test(c);
export const isLetterOrDigit = (c: string | undefined): boolean => isLetter(c) || isDigit(c);
export const isUpper = (c: string | undefined): boolean => !!c && UPPER.test(c);

/** Ключ строки для сравнения: нижний регистр, ё→е, только буквы и цифры. */
export function key(s: string): string {
  let out = '';
  for (const c of s.toLowerCase().replace(/ё/g, 'е')) if (isLetterOrDigit(c)) out += c;
  return out;
}

export function levenshtein(a: string, b: string): number {
  let prev = new Int32Array(b.length + 1);
  let cur = new Int32Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(cur[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    const t = prev; prev = cur; cur = t;
  }
  return prev[b.length];
}

/** Похожесть двух строк 0..1 (по расстоянию Левенштейна). */
export function similarity(a: string, b: string): number {
  if (a.length === 0 && b.length === 0) return 1;
  return 1 - levenshtein(a, b) / Math.max(a.length, b.length);
}

/** Насколько needle нечётко содержится внутри hay (0..1): лучшая нечёткая подстрока. */
export function containedRatio(needle: string, hay: string): number {
  if (needle.length === 0) return 1;
  if (hay.length === 0) return 0;
  let prev = new Int32Array(hay.length + 1); // начало в hay — бесплатно
  let cur = new Int32Array(hay.length + 1);
  for (let i = 1; i <= needle.length; i++) {
    cur[0] = i;
    for (let j = 1; j <= hay.length; j++) {
      const cost = needle[i - 1] === hay[j - 1] ? 0 : 1;
      cur[j] = Math.min(cur[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    const t = prev; prev = cur; cur = t;
  }
  let min = Infinity;
  for (let j = 0; j <= hay.length; j++) if (prev[j] < min) min = prev[j];
  return 1 - min / needle.length;
}
