/// <reference lib="webworker" />
import * as ort from 'onnxruntime-web/wasm';
import { components, ctcDecode, detSize, detTensor, mergeIntoLines, recTensor, unclip } from './detect';
import type { Box, FromWorker, OcrResult, ToWorker } from './types';

const MAX_W = 2400;
const MIN_LINE_CONFIDENCE = 0.6;

let det: ort.InferenceSession | null = null;
let rec: ort.InferenceSession | null = null;
let dict: string[] = [];
let imgH = 48;

const post = (m: FromWorker) => (self as unknown as Worker).postMessage(m);

function canvas2d(w: number, h: number): OffscreenCanvasRenderingContext2D {
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'medium';
  return ctx;
}

async function fetchBytes(url: string): Promise<Uint8Array> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
}

async function init(base: string, wasm: string) {
  ort.env.wasm.wasmPaths = { wasm };
  ort.env.wasm.numThreads = 1; // параллельность — за счёт нескольких воркеров
  ort.env.logLevel = 'error';
  const dictText = await (await fetch(base + 'models/eslav_dict.txt')).text();
  // Обрезаем только \r в конце строки: пробел — тоже символ словаря.
  dict = dictText.split('\n').map(s => s.replace(/\r$/, ''));
  if (dict.length && dict[dict.length - 1] === '') dict.pop();
  const opts: ort.InferenceSession.SessionOptions = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
  const [recBytes, detBytes] = await Promise.all([fetchBytes(base + 'models/eslav_rec.onnx'), fetchBytes(base + 'models/det.onnx')]);
  rec = await ort.InferenceSession.create(recBytes, opts);
  det = await ort.InferenceSession.create(detBytes, opts);
  try {
    const meta = (rec as unknown as { inputMetadata?: { shape?: (number | string)[] }[] }).inputMetadata?.[0];
    const hdim = meta?.shape?.[2];
    if (typeof hdim === 'number' && hdim > 0) imgH = hdim;
  } catch { /* по умолчанию 48 */ }
  // Прогрев: первый прогон в WASM заметно медленнее.
  await runDet(new Float32Array(3 * 64 * 320).fill(0), 320, 64);
  await runRec(new Float32Array(3 * imgH * 160).fill(0), 160);
  return `dict=${dict.length} imgH=${imgH}`;
}

async function runDet(data: Float32Array, w: number, h: number): Promise<Float32Array> {
  const input = new ort.Tensor('float32', data, [1, 3, h, w]);
  const out = await det!.run({ [det!.inputNames[0]]: input });
  const t = out[det!.outputNames[0]];
  const prob = (t.data as Float32Array).slice(0, w * h);
  for (const k in out) out[k].dispose?.();
  input.dispose?.();
  return prob;
}

async function runRec(data: Float32Array, w: number): Promise<[string, number]> {
  const input = new ort.Tensor('float32', data, [1, 3, imgH, w]);
  const out = await rec!.run({ [rec!.inputNames[0]]: input });
  const t = out[rec!.outputNames[0]];
  const res = ctcDecode(t.data as Float32Array, t.dims[1], t.dims[2], dict);
  for (const k in out) out[k].dispose?.();
  input.dispose?.();
  return res;
}

async function detectLines(band: ImageBitmap): Promise<Box[]> {
  const { w, h } = detSize(band.width, band.height);
  const ctx = canvas2d(w, h);
  ctx.drawImage(band, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h).data;
  const prob = await runDet(detTensor(px, w, h), w, h);
  const boxes = unclip(components(prob, w, h), w / band.width, h / band.height, band.width, band.height);
  return mergeIntoLines(boxes);
}

async function recognize(id: number, frameMs: number, band: ImageBitmap): Promise<OcrResult> {
  const start = performance.now();
  const lines = await detectLines(band);
  let text = '', confSum = 0, confCount = 0;
  const raw: string[] = [];
  for (const r of lines) {
    const rw = r.right - r.left, rh = r.bottom - r.top;
    if (rw < 4 || rh < 4) continue;
    const w = Math.min(MAX_W, Math.max(imgH, Math.ceil(rw * imgH / rh)));
    const ctx = canvas2d(w, imgH);
    ctx.drawImage(band, r.left, r.top, rw, rh, 0, 0, w, imgH);
    const [t, conf] = await runRec(recTensor(ctx.getImageData(0, 0, w, imgH).data, w, imgH), w);
    if (t.trim().length === 0) continue;
    raw.push(`${t.trim()} (${Math.round(conf * 100)}%)`);
    confSum += conf; confCount++;
    if (conf >= MIN_LINE_CONFIDENCE) text += t.trim() + '\n';
  }
  const confidence = confCount > 0 ? Math.trunc(confSum / confCount * 100) : 0;
  return { id, frameMs, text: text.trim(), confidence, timeMs: Math.round(performance.now() - start), boxes: lines, raw };
}

self.onmessage = async (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  if (m.type === 'init') {
    try { post({ type: 'ready', info: await init(m.base, m.wasm) }); }
    catch (err) { post({ type: 'error', message: String((err as Error)?.message ?? err) }); }
  } else if (m.type === 'ocr') {
    try { post({ type: 'result', result: await recognize(m.id, m.frameMs, m.band) }); }
    catch (err) {
      post({ type: 'result', result: { id: m.id, frameMs: m.frameMs, text: '', confidence: 0, timeMs: 0, boxes: [], raw: ['ошибка: ' + String(err)] } });
    } finally { m.band.close(); }
  }
};
