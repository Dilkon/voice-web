import { describe, expect, it } from 'vitest';
import { buildSsml, catchUpSpeed, SilenceTrimmer } from '../src/tts/azure';

const pcm = (samples: number[]) => {
  const b = new Uint8Array(samples.length * 2);
  samples.forEach((s, i) => { b[2 * i] = s & 0xff; b[2 * i + 1] = (s >> 8) & 0xff; });
  return b;
};

describe('Azure', () => {
  it('SSML', () => {
    expect(buildSsml('A & <b>', 'ru-RU-SvetlanaNeural', 1.3, 0)).toBe(
      "<speak version='1.0' xml:lang='ru-RU'><voice name='ru-RU-SvetlanaNeural'><prosody rate='+30%' pitch='+0st'>A &amp; &lt;b&gt;</prosody></voice></speak>");
    expect(buildSsml('x', 'uk-UA-OstapNeural', 0.8, -3)).toContain("rate='-20%' pitch='-3st'");
  });

  it('catch-up speed', () => {
    expect(catchUpSpeed(500, 0)).toBe(1);
    expect(catchUpSpeed(3700, 0)).toBeCloseTo(1.5);
    expect(catchUpSpeed(0, 2)).toBeCloseTo(1.3);
    expect(catchUpSpeed(20000, 5)).toBe(1.6);
  });

  it('trims leading/trailing silence, keeps inner pauses, works across odd chunk splits', () => {
    const lead = new Array(5000).fill(10);
    const voice1 = new Array(100).fill(-1000);
    const pause = new Array(3000).fill(0);
    const voice2 = new Array(100).fill(2000);
    const tail = new Array(6000).fill(5);
    const all = pcm([...lead, ...voice1, ...pause, ...voice2, ...tail]);
    const out: number[] = [];
    let started = 0;
    const t = new SilenceTrimmer(s => out.push(...s), () => started++);
    for (let i = 0; i < all.length; i += 777) t.push(all.subarray(i, Math.min(all.length, i + 777)));
    t.end();
    expect(started).toBe(1);
    // 50 мс (1200 отсчётов) до первого громкого + голос + пауза + голос + 50 мс хвоста.
    expect(out.length).toBe(1200 + 100 + 3000 + 100 + 1200);
    expect(out[1200]).toBe(-1000);
    expect(out[1200 + 100 + 3000]).toBe(2000);
  });

  it('pure silence plays nothing', () => {
    const out: number[] = [];
    const t = new SilenceTrimmer(s => out.push(...s), () => {});
    t.push(pcm(new Array(10000).fill(100)));
    t.end();
    expect(out.length).toBe(0);
  });
});
