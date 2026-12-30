export interface Box { left: number; top: number; right: number; bottom: number }

export interface OcrResult {
  id: number;
  frameMs: number;
  text: string;
  /** Средняя уверенность, проценты. */
  confidence: number;
  timeMs: number;
  boxes: Box[];
  /** Строки как есть, включая отброшенные (<0.6), для отладки. */
  raw: string[];
}

export type ToWorker =
  | { type: 'init'; base: string; wasm: string }
  | { type: 'ocr'; id: number; frameMs: number; band: ImageBitmap };

export type FromWorker =
  | { type: 'ready'; info: string }
  | { type: 'error'; message: string }
  | { type: 'result'; result: OcrResult };
