import type { Box } from './types';

export const DET_MAX_W = 1280;
const BIN_THRESH = 0.3;
const BOX_THRESH = 0.6;
const UNCLIP = 1.5;
const MIN_BOX = 6;

/** Размер входа детектора: кратен 32, ширина не больше DET_MAX_W. */
export function detSize(bw: number, bh: number) {
  const scale = Math.min(1, DET_MAX_W / bw);
  const w = Math.max(32, Math.round(bw * scale / 32) * 32);
  const h = Math.max(32, Math.round(bh * scale / 32) * 32);
  return { w, h };
}

/** NCHW, первый канал — B, нормализация ImageNet (как в Android-версии, не «исправлять»). */
export function detTensor(px: Uint8ClampedArray, w: number, h: number): Float32Array {
  const plane = w * h;
  const data = new Float32Array(3 * plane);
  for (let i = 0, p = 0; i < plane; i++, p += 4) {
    data[i] = (px[p + 2] / 255 - 0.485) / 0.229;
    data[plane + i] = (px[p + 1] / 255 - 0.456) / 0.224;
    data[2 * plane + i] = (px[p] / 255 - 0.406) / 0.225;
  }
  return data;
}

/** Связные (4-связные) области карты prob >= 0.3 с достаточной средней уверенностью. */
export function components(prob: Float32Array, w: number, h: number): Box[] {
  const n = w * h;
  const seen = new Uint8Array(n);
  const stack = new Int32Array(n);
  const out: Box[] = [];
  for (let start = 0; start < n; start++) {
    if (seen[start] || prob[start] < BIN_THRESH) continue;
    let sp = 0;
    stack[sp++] = start;
    seen[start] = 1;
    let l = w, t = h, r = -1, b = -1, sum = 0, cnt = 0;
    while (sp > 0) {
      const p = stack[--sp];
      const x = p % w, y = (p - x) / w;
      sum += prob[p]; cnt++;
      if (x < l) l = x;
      if (x > r) r = x;
      if (y < t) t = y;
      if (y > b) b = y;
      if (x > 0 && !seen[p - 1] && prob[p - 1] >= BIN_THRESH) { seen[p - 1] = 1; stack[sp++] = p - 1; }
      if (x < w - 1 && !seen[p + 1] && prob[p + 1] >= BIN_THRESH) { seen[p + 1] = 1; stack[sp++] = p + 1; }
      if (y > 0 && !seen[p - w] && prob[p - w] >= BIN_THRESH) { seen[p - w] = 1; stack[sp++] = p - w; }
      if (y < h - 1 && !seen[p + w] && prob[p + w] >= BIN_THRESH) { seen[p + w] = 1; stack[sp++] = p + w; }
    }
    if (r - l + 1 < MIN_BOX || b - t + 1 < MIN_BOX / 2) continue;
    if (sum / cnt < BOX_THRESH) continue;
    out.push({ left: l, top: t, right: r + 1, bottom: b + 1 });
  }
  return out;
}

/** Прямоугольники карты → координаты полосы, с «разжатием» как в PaddleOCR. */
export function unclip(boxes: Box[], sx: number, sy: number, bandW: number, bandH: number): Box[] {
  return boxes.map(b => {
    const bw = b.right - b.left, bh = b.bottom - b.top;
    const d = bw * bh * UNCLIP / (2 * (bw + bh));
    return {
      left: Math.max(0, Math.trunc((b.left - d) / sx)),
      top: Math.max(0, Math.trunc((b.top - d) / sy)),
      right: Math.min(bandW, Math.round((b.right + d) / sx)),
      bottom: Math.min(bandH, Math.round((b.bottom + d) / sy)),
    };
  });
}

/** Слова одной строки (перекрываются по высоте, стоят рядом) объединяются в одну строку. */
export function mergeIntoLines(boxes: Box[]): Box[] {
  const lines: Box[] = [];
  const height = (b: Box) => b.bottom - b.top;
  for (const b of [...boxes].sort((a, c) => a.left - c.left)) {
    const line = lines.find(l => {
      const overlap = Math.min(l.bottom, b.bottom) - Math.max(l.top, b.top);
      return overlap > Math.min(height(l), height(b)) * 0.5 && b.left - l.right < Math.max(height(l), height(b)) * 2;
    });
    if (line) {
      line.left = Math.min(line.left, b.left); line.top = Math.min(line.top, b.top);
      line.right = Math.max(line.right, b.right); line.bottom = Math.max(line.bottom, b.bottom);
    } else lines.push({ ...b });
  }
  return lines.sort((a, c) => a.top - c.top);
}

/** NCHW, BGR, (x/127.5 - 1). */
export function recTensor(px: Uint8ClampedArray, w: number, h: number): Float32Array {
  const plane = w * h;
  const data = new Float32Array(3 * plane);
  for (let i = 0, p = 0; i < plane; i++, p += 4) {
    data[i] = px[p + 2] / 127.5 - 1;
    data[plane + i] = px[p + 1] / 127.5 - 1;
    data[2 * plane + i] = px[p] / 127.5 - 1;
  }
  return data;
}

/** CTC: argmax на каждом шаге, склейка повторов, удаление «пустого» класса 0. */
export function ctcDecode(buf: Float32Array, steps: number, classes: number, dict: string[]): [string, number] {
  const hasSpace = classes === dict.length + 2;
  let out = '', prev = -1, probSum = 0, n = 0;
  for (let t = 0; t < steps; t++) {
    let best = 0, bestP = -1;
    const off = t * classes;
    for (let c = 0; c < classes; c++) { const p = buf[off + c]; if (p > bestP) { bestP = p; best = c; } }
    if (best !== 0 && best !== prev) {
      out += best - 1 < dict.length ? dict[best - 1] : (hasSpace ? ' ' : '');
      probSum += bestP; n++;
    }
    prev = best;
  }
  return [out, n > 0 ? probSum / n : 0];
}
