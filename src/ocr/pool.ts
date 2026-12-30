import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import type { FromWorker, OcrResult } from './types';

export type OcrState = 'LOADING' | 'READY' | 'ERROR';

/** Несколько воркеров OCR: следующий кадр распознаётся, не дожидаясь предыдущего. */
export class OcrPool {
  private workers: Worker[] = [];
  private busy: boolean[] = [];
  state: OcrState = 'LOADING';
  error = '';

  constructor(count: number, private onResult: (r: OcrResult) => void, private onState: (s: OcrState) => void) {
    const base = new URL(import.meta.env.BASE_URL, document.baseURI).href;
    const wasm = new URL(wasmUrl, location.href).href;
    let ready = 0, failed = false;
    for (let i = 0; i < count; i++) {
      const w = new Worker(new URL('./ocr.worker.ts', import.meta.url), { type: 'module' });
      this.workers.push(w);
      this.busy.push(true); // занят до готовности
      w.onmessage = (e: MessageEvent<FromWorker>) => {
        const m = e.data;
        if (m.type === 'ready') {
          this.busy[i] = false;
          console.info(`OCR worker ${i} ready: ${m.info}`);
          if (++ready === count && !failed) this.setState('READY');
        } else if (m.type === 'error') {
          failed = true;
          this.error = m.message;
          console.error(`OCR worker ${i} error: ${m.message}`);
          this.setState('ERROR');
        } else if (m.type === 'result') {
          this.busy[i] = false;
          this.onResult(m.result);
        }
      };
      w.onerror = e => { failed = true; this.error = e.message; this.setState('ERROR'); };
    }
    // Модели скачиваются один раз и раздаются воркерам (копией).
    const get = (f: string) => fetch(base + 'models/' + f).then(r => { if (!r.ok) throw new Error(f + ': HTTP ' + r.status); return r; });
    Promise.all([get('eslav_dict.txt').then(r => r.text()), get('eslav_rec.onnx').then(r => r.arrayBuffer()), get('det.onnx').then(r => r.arrayBuffer())])
      .then(([dict, rec, det]) => { for (const w of this.workers) w.postMessage({ type: 'init', wasm, dict, rec, det }); })
      .catch(e => { failed = true; this.error = String(e?.message ?? e); console.error('OCR models', e); this.setState('ERROR'); });
  }

  private setState(s: OcrState) { this.state = s; this.onState(s); }

  /** Занять свободный воркер; -1 — все заняты (кадр пропускается). */
  reserve(): number {
    const i = this.state === 'READY' ? this.busy.indexOf(false) : -1;
    if (i >= 0) this.busy[i] = true;
    return i;
  }

  release(i: number) { this.busy[i] = false; }

  send(i: number, id: number, frameMs: number, band: ImageBitmap) {
    this.workers[i].postMessage({ type: 'ocr', id, frameMs, band }, [band]);
  }
}
