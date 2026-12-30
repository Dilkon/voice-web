import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Characters, split, type Voice } from '../src/pipeline/characters';
import { Lexicon, lexiconFile, neighbour, readRanks } from '../src/pipeline/lexicon';
import { LineTracker } from '../src/pipeline/lineTracker';
import { GONE_WAIT_MS, PhraseJoiner } from '../src/pipeline/phraseJoiner';
import { clean, forSpeech } from '../src/pipeline/textCleaner';

describe('TextCleaner', () => {
  it('brackets and marks removed', () => {
    expect(clean('[музыка] Затем постепенно вмешиваю\n>> холодное масло [смех]', 'rus')).toEqual(['Затем постепенно вмешиваю', 'холодное масло']);
    expect(clean('якого [музика] козаки звали Байдою.', 'ukr')).toEqual(['якого козаки звали Байдою.']);
    expect(clean('музмка\nОднією з найвідоміших', 'ukr')).toEqual(['Однією з найвідоміших']);
    expect(clean('Но\nМы\nКуда вы\nМ-м-м', 'rus')).toEqual(['Но', 'Мы', 'Куда вы', 'М-м-м']);
  });
  it('speech text has no symbols', () => {
    expect(forSpeech('Кратос: «Останови этот вагон.»')).toBe('Кратос, Останови этот вагон.');
    expect(forSpeech('Я не знаю... куда он ушёл?!')).toBe('Я не знаю, куда он ушёл?');
    expect(forSpeech('* М-м-м *')).toBe('М-м-м');
    expect(forSpeech('Пора — 3.5 часа / #')).toBe('Пора 3.5 часа');
    expect(forSpeech('. . … —')).toBe('');
  });
});

describe('LineTracker', () => {
  const spoken = (frames: string[][]) => {
    const t = new LineTracker();
    return frames.flatMap((lines, i) => t.onLines(lines, i * 100).map(c => c.text));
  };
  it('short phrases spoken immediately', () => {
    expect(spoken([['Но.'], ['Но.'], [], ['Мы'], ['Мы'], ['Куда вы'], ['Куда вы'], ['М-м-м'], ['М-м-м'], ['М-м-м']]))
      .toEqual(['Но.', 'Мы', 'Куда вы', 'М-м-м']);
  });
  it('two line phrase', () => {
    expect(spoken([['Где ты был вчера?'], ['Где ты был вчера?'], [], ['Я ходил', 'в магазин за хлебом.'], ['Я ходил', 'в магазин за хлебом.']]))
      .toEqual(['Где ты был вчера?', 'Я ходил', 'в магазин за хлебом.']);
  });
  it('OCR jitter does not repeat', () => {
    expect(spoken([
      ['У Києві зібралася Центральна Рада,'], ['У Києві зібралася Центральна Рада,'],
      ['У Кмєві зібралася Центральна Рада,'], ['зібралася Центральна Рада,'], ['У Києві зібралася Центрально Рада,'],
    ])).toEqual(['У Києві зібралася Центральна Рада,']);
  });
  it('disagreeing reads resolved by majority', () => {
    expect(spoken([['Атрей: Отец'], ['Атрей: Стец'], ['Атрей: Отец'], ['Атрей: Отец']])).toEqual(['Атрей: Отец']);
  });
  it('typewriter line speaks only new part', () => {
    expect(spoken([['Я не знаю,'], ['Я не знаю,'], ['Я не знаю, куда он ушёл.'], ['Я не знаю, куда он ушёл.']]))
      .toEqual(['Я не знаю,', 'куда он ушёл.']);
  });
});

describe('PhraseJoiner', () => {
  const make = () => { const out: string[] = []; return { out, j: new PhraseJoiner(t => out.push(t)) }; };
  it('two lines one sentence', () => {
    const { out, j } = make();
    j.add('Чего? Да ты в жизни', 0, 0); j.add('не сможешь перепрыгнуть.', 0, 0);
    expect(out).toEqual(['Чего? Да ты в жизни не сможешь перепрыгнуть.']);
  });
  it('sentence continues on next screen', () => {
    const { out, j } = make();
    j.add('Я не знаю, куда он ушёл', 0, 0);
    j.tick(['Я не знаю, куда он ушёл'], 1000); j.tick([], 1100); j.tick([], 1400);
    expect(out).toEqual([]);
    j.add('и когда вернётся.', 0, 1500);
    expect(out).toEqual(['Я не знаю, куда он ушёл и когда вернётся.']);
  });
  it('unfinished line spoken when gone', () => {
    const { out, j } = make();
    j.add('Атрей: Отец', 0, 0); j.tick([], 100); j.tick([], 100 + GONE_WAIT_MS);
    expect(out).toEqual(['Атрей: Отец']);
  });
  it('new speaker starts new phrase', () => {
    const { out, j } = make();
    j.add('Кратос: Стой', 0, 0); j.add('Атрей: Почему?', 0, 0);
    expect(out).toEqual(['Кратос: Стой', 'Атрей: Почему?']);
  });
});

describe('Characters', () => {
  const male: Voice[] = [{ id: 'M', pitchSt: 0 }, { id: 'M', pitchSt: -3 }, { id: 'M', pitchSt: 3 }];
  const female: Voice[] = [{ id: 'F', pitchSt: 0 }, { id: 'F2', pitchSt: 0 }];
  it('name is not spoken', () => {
    expect(split('Кратос: Останови этот вагон.')).toEqual({ name: 'Кратос', text: 'Останови этот вагон.' });
    expect(split('Атрей:Отец!')).toEqual({ name: 'Атрей', text: 'Отец!' });
    expect(split('Чего? Да ты в жизни')).toEqual({ name: null, text: 'Чего? Да ты в жизни' });
    expect(split('в 10:30 утра')).toEqual({ name: null, text: 'в 10:30 утра' });
  });
  it('each character keeps own voice', () => {
    const c = new Characters();
    const v = (line: string, t: number) => c.voiceFor(split(line), male, female, t);
    const kratos = v('Кратос: Стой.', 0);
    const atreus = v('Атрей: Почему?', 1000);
    const freya = v('Фрейя: Сюда!', 2000);
    expect(kratos).not.toEqual(atreus);
    expect(freya?.id).toBe('F');
    expect(v('Кратос: Иди.', 3000)).toEqual(kratos);
    expect(v('Атреи: Хорошо.', 4000)).toEqual(atreus);
    expect(v('и ещё кое-что.', 5000)).toEqual(atreus);
    expect(v('Голос за кадром.', 20000)).toBeNull();
  });
});

describe('Lexicon', () => {
  const load = (lang: string) => {
    const read = (l: string) => readRanks(readFileSync(`public/lexicon/${lexiconFile(l)}`, 'utf8'));
    const n = neighbour(lang);
    return new Lexicon(read(lang), n ? read(n) : null);
  };
  const uk = load('ukr');
  const ru = load('rus');
  it('ukrainian paddle confusions fixed', () => {
    expect(uk.correctLine('Імперй, які пізніше казали, що такой')).toBe('Імперії, які пізніше казали, що такої');
    expect(uk.correctLine('мови немае. давно зникли з карти')).toBe('мови немає. давно зникли з карти');
  });
  it('unknown names kept', () => {
    expect(uk.correctLine('Богдан Хмельницький')).toBe('Богдан Хмельницький');
    expect(uk.correctLine('Вишневецький,')).toBe('Вишневецький,');
  });
  it('correct text is not changed', () => {
    for (const s of [
      'Восени в урочищі Сандармох за кілька днів розстріляли десятки відомих українських письменників і митців.',
      "Через п'ять років не стало вже самого Радянського Союзу.",
      'У Києві зібралася Центральна Рада, а в січні 1918 Україна проголосила незалежність.',
      'якого козаки звали Байдою.',
      'Загалом Україна втратила у війні від восьми до десяти мільйонів людей.',
      'Імперії, які пізніше казали, що такої мови немає, давно зникли з карти.',
      'А в квітні вибухнув реактор Чорнобильської станції. Кілька днів радянська влада мовчала.',
    ]) expect(uk.correctLine(s)).toBe(s);
    for (const s of [
      'Поэтому сделаем с багетом, у которого достаточно плотную корочку.',
      'сложно делать, потому что это эмульсия из сливочного масла,',
      'Где ты был вчера? Я ходил в магазин за хлебом.',
    ]) expect(ru.correctLine(s)).toBe(s);
  });
  it('russian typos', () => {
    expect(ru.correctLine('сливочного масла,')).toBe('сливочного масла,');
    expect(ru.correctLine('эмульсия')).toBe('эмульсия');
    expect(ru.correctLine('остаётся')).toBe('остаётся');
  });
});
