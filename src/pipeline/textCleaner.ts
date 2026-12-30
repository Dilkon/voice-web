import { isDigit, isLetterOrDigit, similarity } from './strings';

export type OcrLang = 'rus' | 'ukr' | 'eng';

const RUS = /[А-Яа-яЁё]/g;
const UKR = /[А-ЩЬЮЯҐЄІЇа-щьюяґєії'’]/g;
const ENG = /[A-Za-z]/g;
const SPACES = /\s+/;
// [музыка], [смех], а также обрывки «[музыка» до конца строки и «музыка]» в начале.
const BRACKETS = /\[[^\]]*(\]|$)|^\S*\]/g;
// Метка смены говорящего «>>» (и как OCR её видит: «»», «>»).
const SPEAKER_MARK = /[<>]+|^\s*[»«]+/g;
// Пометки о музыке без скобок (скобки OCR часто теряет).
const MUSIC = /\S*(музык|музик|music)\S*/gi;

const ONE_LETTER: Record<string, Set<string>> = {
  rus: new Set(['а', 'в', 'и', 'к', 'о', 'с', 'у', 'я']),
  ukr: new Set(['а', 'в', 'і', 'й', 'о', 'у', 'з', 'я']),
  eng: new Set(['a', 'i']),
};

const MUSIC_WORDS = ['музыка', 'музика', 'music', 'аплодисменты', 'оплески', 'смех', 'сміх'];

const count = (re: RegExp, s: string) => (s.match(re) ?? []).length;

function isMusicMark(core: string): boolean {
  const w = core.toLowerCase();
  if (w.length < 4) return false;
  return MUSIC_WORDS.some(m => Math.abs(m.length - w.length) <= 2 && similarity(m, w) >= 0.7);
}

/** Строки субтитров сверху вниз, без мусора и служебных пометок. */
export function clean(raw: string, lang: string): string[] {
  const script = lang === 'ukr' ? UKR : lang === 'eng' ? ENG : RUS;
  const oneLetter = ONE_LETTER[lang] ?? new Set<string>();
  return raw.split(/\r\n|\n|\r/)
    .map(line => line.replace(BRACKETS, ' ').replace(SPEAKER_MARK, ' ').replace(MUSIC, ' ')
      .split(SPACES)
      .filter(token => {
        const core = [...token].filter(isLetterOrDigit).join('');
        if (isMusicMark(core)) return false;
        if (core.length === 0) return false;
        if ([...core].every(isDigit)) return true;
        if (core.length === 1) return oneLetter.has(core.toLowerCase());
        return count(script, core) >= core.length * 0.8;
      })
      .join(' '))
    // От 2 букв: короткие реплики «Но», «Мы» тоже нужны.
    .filter(line => count(script, line) >= 2);
}

/**
 * Текст для голоса: без символов, которые синтез может произнести вслух.
 * Внутри слова — буквы, цифры, апостроф и дефис; после слова — только «?», «!», «.» или «,».
 */
export function forSpeech(text: string): string {
  const out: string[] = [];
  for (const token of text.split(SPACES)) {
    let first = -1, last = -1;
    for (let i = 0; i < token.length; i++) if (isLetterOrDigit(token[i])) { if (first < 0) first = i; last = i; }
    if (first < 0) continue;
    let body = '';
    for (let i = first; i <= last; i++) {
      const c = token[i];
      const prev = token[i - 1] ?? ' ';
      const next = token[i + 1] ?? ' ';
      if (isLetterOrDigit(c)) body += c;
      else if ("'’-".includes(c) && isLetterOrDigit(prev) && isLetterOrDigit(next)) body += c;
      else if ('.,'.includes(c) && isDigit(prev) && isDigit(next)) body += c;
    }
    const tail = token.substring(last + 1);
    let end = '';
    if (tail.includes('?')) end = '?';
    else if (tail.includes('!')) end = '!';
    else if (count(/\./g, tail) === 1 && !tail.includes('…')) end = '.';
    else if ([...tail].some(c => '.,:;…—–'.includes(c))) end = ',';
    out.push(body + end);
  }
  return out.join(' ');
}
