/**
 * What the export dialog does to a flattened document: scale it, encode it
 * (in a worker where that is possible) and look at its transparency.
 */

import { MAX_DOCUMENT_SIDE } from './document-transform.js';

export type ExportFormat = 'png' | 'jpeg' | 'webp';

export const EXPORT_FORMATS: Record<ExportFormat, { mime: string; extension: string }> = {
  png: { mime: 'image/png', extension: 'png' },
  jpeg: { mime: 'image/jpeg', extension: 'jpg' },
  webp: { mime: 'image/webp', extension: 'webp' },
};

export const EXPORT_SCALES = [0.5, 1, 2, 3] as const;
export type ExportScale = typeof EXPORT_SCALES[number];

export const MIN_EXPORT_QUALITY = 10;

export interface ExportSettings {
  format: ExportFormat;
  /** Percent, for the lossy formats. */
  quality: number;
  scale: ExportScale;
  /** A transparent background for a drawing without see-through areas (its paper is left out). */
  transparent: boolean;
  /** Keep the see-through areas of a drawing that has some, rather than fill them with white. */
  keepSeeThrough: boolean;
}

const DEFAULT_SETTINGS: ExportSettings = { format: 'png', quality: 90, scale: 1, transparent: false, keepSeeThrough: true };
const SETTINGS_KEY = 'ketchup-export';

/** The settings of the last export; whatever is missing or not one of the choices is the default's. */
export function loadExportSettings(): ExportSettings {
  let stored: Partial<Record<keyof ExportSettings, unknown>> = {};
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}');
    if (parsed && typeof parsed === 'object') stored = parsed;
  } catch { /* blocked storage or a damaged entry */ }
  const { format, quality, scale, transparent, keepSeeThrough } = stored;
  return {
    format: typeof format === 'string' && Object.hasOwn(EXPORT_FORMATS, format) ? format as ExportFormat : DEFAULT_SETTINGS.format,
    quality: Number.isInteger(quality) && quality as number >= MIN_EXPORT_QUALITY && quality as number <= 100
      ? quality as number : DEFAULT_SETTINGS.quality,
    scale: EXPORT_SCALES.find(s => s === scale) ?? DEFAULT_SETTINGS.scale,
    transparent: transparent === true,
    keepSeeThrough: keepSeeThrough !== false,
  };
}

export function saveExportSettings({ format, quality, scale, transparent, keepSeeThrough }: ExportSettings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ format, quality, scale, transparent, keepSeeThrough }));
  } catch { /* blocked or full storage: next time starts from the defaults */ }
}

/** Turn a project name into a safe download file name (without extension). */
export function exportFileBaseName(projectName: string | undefined): string {
  const cleaned = (projectName ?? '')
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '');
  return cleaned || 'drawing';
}

/** The file name for what was typed, whose own image extension (if any) gives way to the format's. */
export function exportFileName(typed: string, format: ExportFormat): string {
  return `${exportFileBaseName(typed.replace(/\.(png|jpe?g|webp)\s*$/i, ''))}.${EXPORT_FORMATS[format].extension}`;
}

/** e.g. "840 KB": what a file manager would show. */
export function formatFileSize(bytes: number): string {
  if (bytes < 1000) return `${bytes} bytes`;
  if (bytes < 999_500) return `${Math.round(bytes / 1000)} KB`;
  const mb = bytes / 1e6;
  return `${mb < 9.95 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

/**
 * The formats this browser can write. It answers a request for one it can't
 * with a PNG, so a single pixel tells.
 */
export function supportedExportFormats(): ExportFormat[] {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  return (Object.keys(EXPORT_FORMATS) as ExportFormat[]).filter((format) => {
    if (format === 'png') return true;
    try {
      return canvas.toDataURL(EXPORT_FORMATS[format].mime).startsWith(`data:${EXPORT_FORMATS[format].mime}`);
    } catch {
      return false;
    }
  });
}

// ---------------------------------------------------------------------------
// Sizes
// ---------------------------------------------------------------------------

/** WebP stores a side in 14 bits. */
const MAX_WEBP_SIDE = 16383;
/** Every browser backs a canvas of this many pixels (4096², iOS Safari's old limit). */
const SAFE_AREA = 4096 * 4096;

export function scaledSize(width: number, height: number, scale: number): { width: number; height: number } {
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

const canvasFits = new Map<string, boolean>();

/**
 * Whether the browser really gives a canvas of this size: past its limits
 * drawing is silently ignored, so a pixel is drawn and read back.
 */
function browserCanMake(width: number, height: number): boolean {
  if (width * height <= SAFE_AREA) return true;
  const key = `${width}x${height}`;
  let fits = canvasFits.get(key);
  if (fits === undefined) {
    const canvas = document.createElement('canvas');
    try {
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx?.fillRect(width - 1, height - 1, 1, 1);
      fits = ctx?.getImageData(width - 1, height - 1, 1, 1).data[3] === 255;
    } catch {
      fits = false;
    }
    canvas.width = canvas.height = 0;
    canvasFits.set(key, fits);
  }
  return fits;
}

/** Why an image of this size can't be exported in this format, or null if it can. */
export function exportSizeProblem(width: number, height: number, format: ExportFormat): string | null {
  const side = Math.max(width, height);
  if (side > MAX_DOCUMENT_SIDE) return `the longest side can be at most ${MAX_DOCUMENT_SIDE} px`;
  if (format === 'webp' && side > MAX_WEBP_SIDE) return `a WebP image can be at most ${MAX_WEBP_SIDE} px a side`;
  if (!browserCanMake(width, height)) return 'it is too large for this browser';
  return null;
}

// ---------------------------------------------------------------------------
// Scaling
// ---------------------------------------------------------------------------

type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;

/**
 * `source` redrawn at `width` × `height` on a canvas from `create`, over
 * `background` if there is one. Shrinking goes in halves, so every source
 * pixel counts; past a half, the browser's filter would skip some. Throws
 * where the browser can't back a canvas this large.
 *
 * Its source text is also the worker's (see EXPORT_WORKER_SOURCE), so it may
 * use nothing from this module.
 */
export function drawScaled<C extends AnyCanvas>(
  source: AnyCanvas | ImageBitmap,
  width: number,
  height: number,
  background: string | null,
  create: (width: number, height: number) => C,
): C {
  const context = (canvas: C) => {
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
    if (!ctx) throw new Error('No canvas of this size');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    return ctx;
  };
  let from: AnyCanvas | ImageBitmap = source;
  let step: C | null = null;
  while (from.width > width * 2 || from.height > height * 2) {
    const next = create(Math.max(width, Math.ceil(from.width / 2)), Math.max(height, Math.ceil(from.height / 2)));
    context(next).drawImage(from, 0, 0, next.width, next.height);
    if (step) step.width = step.height = 0;
    from = step = next;
  }
  const out = create(width, height);
  const ctx = context(out);
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);
  }
  ctx.drawImage(from, 0, 0, width, height);
  if (step) step.width = step.height = 0;
  return out;
}

export function createCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

// ---------------------------------------------------------------------------
// Encoding
// ---------------------------------------------------------------------------

export interface EncodeOptions {
  width: number;
  height: number;
  format: ExportFormat;
  /** Percent. */
  quality: number;
  /** For what scaling leaves see-through at the edges; `null` keeps transparency. */
  background: string | null;
}

export interface EncodeJob {
  /** Rejects with an AbortError once cancelled. */
  blob: Promise<Blob>;
  cancel: () => void;
}

const EXPORT_WORKER_SOURCE = () => `
const drawScaled = ${drawScaled.toString()};
self.onmessage = async (e) => {
  const { bitmap, width, height, background, type, quality } = e.data;
  try {
    const canvas = drawScaled(bitmap, width, height, background, (w, h) => new OffscreenCanvas(w, h));
    bitmap.close();
    self.postMessage({ blob: await canvas.convertToBlob({ type, quality }) });
  } catch (err) {
    self.postMessage({ error: String(err) });
  }
};
`;

/**
 * Encodes a flattened document. Scaling and encoding a large one takes
 * seconds, so both happen in a worker of the job's own, which a cancel simply
 * ends; where there is none (no OffscreenCanvas, a host's content policy) or
 * it fails, on the main thread. The worker is made from source held here, so
 * the single-file library build needs no second file.
 */
export function encodeImage(source: HTMLCanvasElement, options: EncodeOptions): EncodeJob {
  const { mime } = EXPORT_FORMATS[options.format];
  let cancelled = false;
  let abort!: (err: Error) => void;
  let worker: Worker | null = null;
  const right = (blob: Blob | null | undefined): blob is Blob => !!blob && blob.type === mime && blob.size > 0;

  const offThread = async (): Promise<Blob | null> => {
    if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') return null;
    const bitmap = await createImageBitmap(source);
    if (cancelled) { bitmap.close(); return null; }
    const url = URL.createObjectURL(new Blob([EXPORT_WORKER_SOURCE()], { type: 'text/javascript' }));
    try {
      worker = new Worker(url);
    } finally {
      URL.revokeObjectURL(url);
    }
    const own = worker;
    try {
      return await new Promise<Blob>((resolve, reject) => {
        own.onmessage = (e: MessageEvent<{ blob?: Blob; error?: string }>) => {
          if (right(e.data.blob)) resolve(e.data.blob);
          else reject(new Error(e.data.error ?? 'Wrong format'));
        };
        own.onerror = () => reject(new Error('Export worker failed'));
        own.postMessage({
          bitmap, width: options.width, height: options.height, background: options.background, type: mime, quality: options.quality / 100,
        }, [bitmap]);
      });
    } finally {
      own.terminate();
    }
  };

  const onMainThread = () => new Promise<Blob>((resolve, reject) => {
    const canvas = drawScaled(source, options.width, options.height, options.background, createCanvas);
    canvas.toBlob((blob) => {
      canvas.width = canvas.height = 0;
      if (right(blob)) resolve(blob);
      else reject(new Error(`Could not encode the image as ${mime}`));
    }, mime, options.quality / 100);
  });

  const blob = new Promise<Blob>((resolve, reject) => {
    abort = reject;
    offThread().catch(() => null)
      .then(done => (cancelled ? null : done ?? onMainThread()))
      .then((done) => { if (done) resolve(done); }, reject);
  });
  return {
    blob,
    cancel: () => {
      cancelled = true;
      worker?.terminate();
      abort(new DOMException('The export was cancelled', 'AbortError'));
    },
  };
}

// ---------------------------------------------------------------------------
// Transparency
// ---------------------------------------------------------------------------

/** Longest side of the copies `summarizePixels` is given: enough to tell, and quick for any document. */
export const SUMMARY_SIDE = 1024;
/** Alpha from here on counts as opaque: nobody sees the rest, and reducing a picture can round it off. */
const OPAQUE_ALPHA = 250;

export interface PixelSummary {
  /** No pixel is see-through at all. */
  opaque: boolean;
  /** Every pixel is entirely see-through. */
  blank: boolean;
  /** One colour throughout. */
  plain: boolean;
}

export function summarizePixels(canvas: HTMLCanvasElement): PixelSummary {
  const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
  const pixels = new Uint32Array(data.buffer, data.byteOffset, data.length / 4);
  let opaque = true, blank = true, plain = true;
  for (let i = 0; i < pixels.length && (opaque || blank || plain); i++) {
    const alpha = data[i * 4 + 3];
    if (alpha < OPAQUE_ALPHA) opaque = false;
    if (alpha !== 0) blank = false;
    if (pixels[i] !== pixels[0]) plain = false;
  }
  return { opaque, blank, plain };
}
