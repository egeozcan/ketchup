/**
 * What the export dialog does to a flattened document: scale it, encode it
 * (in a worker where that is possible) and look at its transparency.
 */

import { MAX_DOCUMENT_SIDE } from './document-transform.js';

/** What the browser encodes. */
export type ImageFormat = 'png' | 'jpeg' | 'webp';
/** All that an export can be: a PSD, which has the layers, is written by `engine/psd`. */
export type ExportFormat = ImageFormat | 'psd';

export const EXPORT_FORMATS: Record<ExportFormat, { mime: string; extension: string }> = {
  png: { mime: 'image/png', extension: 'png' },
  jpeg: { mime: 'image/jpeg', extension: 'jpg' },
  webp: { mime: 'image/webp', extension: 'webp' },
  psd: { mime: 'image/vnd.adobe.photoshop', extension: 'psd' },
};
const IMAGE_FORMATS: readonly ImageFormat[] = ['png', 'jpeg', 'webp'];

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

/** What was typed as a file name, without an extension of its own that is a format's: the format's takes its place. */
function withoutExtension(typed: string): string {
  return typed.replace(/\.(png|jpe?g|webp|psd)\s*$/i, '');
}

/** The file name for what was typed. */
export function exportFileName(typed: string, format: ExportFormat): string {
  return `${exportFileBaseName(withoutExtension(typed))}.${EXPORT_FORMATS[format].extension}`;
}

export interface ExportProject {
  id: string;
  name: string;
}

/** What was set by hand for one project, whose next export starts from it. No other's does. */
export interface ExportChoices {
  /** As typed, without extension; none is the project's name. */
  fileName?: string;
  /** A typed size: the side it was typed for, and what that made of the document. */
  size?: { side: 'width' | 'height'; width: number; height: number };
  /** The bottom layer left out for a transparent background (its id), or null for one kept. */
  leftOut?: string | null;
  /** White made see-through, or kept, and the kind of drawing that was chosen for: another starts afresh. */
  clearWhite?: { on: boolean; kind: string };
  /** What its copy in a file of its own was called, without extension; none is the project's name. */
  copyName?: string;
}

/** Of this tab, reloads included: by project id, the choices and the project's name then. */
const CHOICES_KEY = 'ketchup-export-projects';

function loadAllChoices(): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(sessionStorage.getItem(CHOICES_KEY) ?? '{}');
    if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>;
  } catch { /* blocked storage or a damaged entry */ }
  return {};
}

/** What was chosen for this project before; without the names of files if the project was renamed since. */
export function loadExportChoices(project: ExportProject | null): ExportChoices {
  const all = loadAllChoices();
  const stored = project && Object.hasOwn(all, project.id) ? all[project.id] : null;
  if (!stored || typeof stored !== 'object') return {};
  const { projectName, fileName, copyName, size, leftOut, clearWhite } = stored as Record<string, unknown>;
  const choices: ExportChoices = {};
  if (projectName === project!.name && typeof fileName === 'string') choices.fileName = exportFileBaseName(fileName);
  if (projectName === project!.name && typeof copyName === 'string') choices.copyName = exportFileBaseName(copyName);
  const { side, width, height } = (size ?? {}) as Record<string, unknown>;
  if ((side === 'width' || side === 'height') && typeof width === 'number' && typeof height === 'number') choices.size = { side, width, height };
  if (leftOut === null || typeof leftOut === 'string') choices.leftOut = leftOut;
  const { on, kind } = (clearWhite ?? {}) as Record<string, unknown>;
  if (typeof on === 'boolean' && typeof kind === 'string') choices.clearWhite = { on, kind };
  return choices;
}

/** Remembers them. A file name that is the project's own, or none, isn't a choice. */
export function saveExportChoices({ id, name }: ExportProject, { fileName, copyName, ...others }: ExportChoices) {
  const all = loadAllChoices(), given: { fileName?: string; copyName?: string } = {};
  const typed = withoutExtension(fileName ?? '').trim();
  const isOwn = (other: string) => exportFileBaseName(other) === exportFileBaseName(name);
  if (typed && !isOwn(typed)) given.fileName = exportFileBaseName(typed);
  if (copyName && !isOwn(copyName)) given.copyName = exportFileBaseName(copyName);
  all[id] = { ...others, ...given, ...(Object.keys(given).length ? { projectName: name } : {}) };
  try {
    sessionStorage.setItem(CHOICES_KEY, JSON.stringify(all));
  } catch { /* blocked or full storage: next time starts from the defaults */ }
}

/** e.g. "840 KB" or "2.1 GB": what a file manager would show. */
export function formatFileSize(bytes: number): string {
  if (bytes < 1000) return `${bytes} bytes`;
  if (bytes < 999_500) return `${Math.round(bytes / 1000)} KB`;
  const [n, unit] = bytes < 999_500_000 ? [bytes / 1e6, 'MB'] : [bytes / 1e9, 'GB'];
  return `${n < 9.95 ? n.toFixed(1) : Math.round(n)} ${unit}`;
}

/**
 * The formats this browser can encode. It answers a request for one it can't
 * with a PNG, so a single pixel tells.
 */
export function supportedExportFormats(): ImageFormat[] {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  return IMAGE_FORMATS.filter((format) => {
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

/**
 * Takes white out of straight-alpha RGBA pixels: each becomes as see-through
 * as it can be while still looking the same on white, its colour un-mixed
 * from the white (so no pale fringe is left around ink). An opaque pixel
 * comes back exactly when laid on white, a translucent one to within
 * rounding. Colours without any white in them stay as they are.
 *
 * Also the worker's by its source text: it may use nothing from this module.
 */
export function unblendWhite(data: Uint8ClampedArray) {
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3];
    const ink = 255 - Math.min(data[i], data[i + 1], data[i + 2]);
    if (alpha === 0 || ink === 255) continue;
    // Rounded up: the colour that makes up for it is then never below 0.
    const left = Math.ceil(alpha * ink / 255);
    for (let c = i; c < i + 3; c++) data[c] = left ? 255 - (255 - data[c]) * alpha / left : 0;
    data[i + 3] = left;
  }
}

/**
 * `unblend` (that is `unblendWhite`) over a canvas, in place, a strip at a
 * time: a whole large image read back would double its memory. It yields
 * between strips, for the main thread to do something else.
 *
 * Also the worker's by its source text, as above.
 */
export function* clearWhite(canvas: AnyCanvas, unblend: (data: Uint8ClampedArray) => void): Generator<void> {
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  const rows = Math.max(1, Math.floor(2 ** 20 / canvas.width));
  for (let y = 0; y < canvas.height; y += rows) {
    const strip = ctx.getImageData(0, y, canvas.width, Math.min(rows, canvas.height - y));
    unblend(strip.data);
    ctx.putImageData(strip, 0, y);
    yield;
  }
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
  format: ImageFormat;
  /** Percent. */
  quality: number;
  /** For what scaling leaves see-through at the edges; `null` keeps transparency. */
  background: string | null;
  /**
   * Make white see-through (`unblendWhite`), once scaled over the background,
   * which is then white: laid on white, the result is the very image exported
   * without this.
   */
  clearWhite?: boolean;
}

export interface EncodeJob {
  /** Rejects with an AbortError once cancelled. */
  blob: Promise<Blob>;
  cancel: () => void;
}

const EXPORT_WORKER_SOURCE = () => `
const drawScaled = ${drawScaled.toString()};
const unblendWhite = ${unblendWhite.toString()};
const clearWhite = ${clearWhite.toString()};
self.onmessage = async (e) => {
  const { bitmap, width, height, background, white, type, quality } = e.data;
  try {
    const canvas = drawScaled(bitmap, width, height, background, (w, h) => new OffscreenCanvas(w, h));
    bitmap.close();
    if (white) for (const _ of clearWhite(canvas, unblendWhite));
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
          bitmap, width: options.width, height: options.height, background: options.background, white: options.clearWhite,
          type: mime, quality: options.quality / 100,
        }, [bitmap]);
      });
    } finally {
      own.terminate();
    }
  };

  const onMainThread = async (): Promise<Blob | null> => {
    const canvas = drawScaled(source, options.width, options.height, options.background, createCanvas);
    try {
      if (options.clearWhite) {
        for (const _ of clearWhite(canvas, unblendWhite)) {
          await new Promise(resolve => setTimeout(resolve));
          if (cancelled) return null;
        }
      }
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, mime, options.quality / 100));
      if (!right(blob)) throw new Error(`Could not encode the image as ${mime}`);
      return blob;
    } finally {
      canvas.width = canvas.height = 0;
    }
  };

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
/** A pixel whose every channel is from here on counts as white. */
const WHITE = 250;
/** How much of a picture's edge has to be white for it to be a drawing on white paper (ink may run off it). */
const PAPER_EDGE = 0.9;
/** How much of a picture is white if making that see-through is worth offering. */
export const WORTHWHILE_WHITE = 0.05;

export interface PixelSummary {
  /** No pixel is see-through at all. */
  opaque: boolean;
  /** Every pixel is entirely see-through. */
  blank: boolean;
  /** One colour throughout. */
  plain: boolean;
  /** Share of the pixels that are opaque white, 0 to 1. */
  white: number;
  /** The edge is white (nearly) all around, as paper is. */
  whiteEdge: boolean;
}

export function summarizePixels(canvas: HTMLCanvasElement): PixelSummary {
  const { width, height } = canvas;
  const { data } = canvas.getContext('2d')!.getImageData(0, 0, width, height);
  const pixels = new Uint32Array(data.buffer, data.byteOffset, data.length / 4);
  let opaque = true, blank = true, plain = true;
  let white = 0, edge = 0, whiteEdge = 0;
  for (let i = 0; i < pixels.length; i++) {
    const alpha = data[i * 4 + 3];
    if (alpha < OPAQUE_ALPHA) opaque = false;
    if (alpha !== 0) blank = false;
    if (pixels[i] !== pixels[0]) plain = false;
    const isWhite = alpha >= OPAQUE_ALPHA && data[i * 4] >= WHITE && data[i * 4 + 1] >= WHITE && data[i * 4 + 2] >= WHITE;
    if (isWhite) white++;
    const x = i % width;
    if (x === 0 || x === width - 1 || i < width || i >= pixels.length - width) {
      edge++;
      if (isWhite) whiteEdge++;
    }
  }
  return { opaque, blank, plain, white: white / pixels.length, whiteEdge: whiteEdge >= edge * PAPER_EDGE };
}
