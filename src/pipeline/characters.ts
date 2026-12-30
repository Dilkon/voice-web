import { similarity } from './strings';

export interface CharLine { name: string | null; text: string }
export interface Voice { id: string; pitchSt: number }

const CONTINUE_MS = 5000;
// «Имя:» / «Имя Фамилия:» в начале (имя с заглавной, до 3 слов).
const NAME = /^\s*([A-ZА-ЯЁІЇЄҐ][\p{L}'’-]*(?:\s+[A-ZА-ЯЁІЇЄҐ][\p{L}'’-]*){0,2})\s*:\s*(.+)$/u;
const MALE_A = new Set(['никита', 'илья', 'фома', 'кузьма', 'лука', 'микола', 'мыкола', 'сава']);

const nameKey = (n: string) => n.toLowerCase().replace(/ё/g, 'е');

export function split(text: string): CharLine {
  const m = NAME.exec(text);
  return m ? { name: m[1], text: m[2] } : { name: null, text };
}

export function isFemale(name: string): boolean {
  const first = nameKey(name).split(' ')[0];
  return (first.endsWith('а') || first.endsWith('я') || first.endsWith('a')) && !MALE_A.has(first);
}

/** Персонажи «Имя: реплика»: имя не озвучивается, у каждого свой голос. */
export class Characters {
  private assigned = new Map<string, Voice>();
  private lastName: string | null = null;
  private lastMs = 0;

  voiceFor(line: CharLine, male: Voice[], female: Voice[], nowMs: number): Voice | null {
    let name: string | null;
    if (line.name != null) {
      const n = nameKey(line.name);
      name = [...this.assigned.keys()].find(k => similarity(k, n) >= 0.75) ?? n;
    } else {
      name = nowMs - this.lastMs < CONTINUE_MS && !line.text.startsWith('-') ? this.lastName : null;
    }
    this.lastMs = nowMs;
    this.lastName = name;
    if (name == null) return null;
    let v = this.assigned.get(name);
    if (!v) {
      const pool = isFemale(name) ? female : male;
      const used = [...this.assigned.values()];
      v = pool.find(p => !used.some(u => u.id === p.id && u.pitchSt === p.pitchSt))
        ?? pool[this.assigned.size % pool.length];
      this.assigned.set(name, v);
    }
    return v;
  }

  reset() { this.assigned.clear(); this.lastName = null; }
}
