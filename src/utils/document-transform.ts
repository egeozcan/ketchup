// src/utils/document-transform.ts
//
// Changes to the whole document: every layer is turned, flipped, placed on a
// canvas of another size or scaled alike. All but smooth scaling move whole
// pixels between ImageData, so they are exact (four turns, or two flips, give
// back the very same image), and nothing goes through a canvas's
// premultiplied alpha.

import type { Point } from '../types.js';
import { createLayerCanvas } from './canvas-helpers.js';

/** Longest side of a document, in pixels. */
export const MAX_DOCUMENT_SIDE = 16384;

/**
 * Most pixels all layers may come to together. Each is held twice (the layer's
 * canvas and its undo snapshot), so this is already 2 GB; past it a browser
 * tab is more likely to crash than to say no.
 */
export const MAX_DOCUMENT_PIXELS = 2 ** 28;

export type DocumentTransform =
  | { type: 'rotate'; clockwise: boolean }
  | { type: 'flip'; axis: 'horizontal' | 'vertical' }
  /** The canvas changes size around the drawing, whose top-left corner lands on (x, y). */
  | { type: 'canvas'; width: number; height: number; x: number; y: number; fill: 'white' | 'transparent' }
  | { type: 'scale'; width: number; height: number; smooth: boolean };

/** The size the document has after `t`. */
export function transformedSize(width: number, height: number, t: DocumentTransform): { width: number; height: number } {
  switch (t.type) {
    case 'rotate': return { width: height, height: width };
    case 'flip': return { width, height };
    default: return { width: t.width, height: t.height };
  }
}

/** Where a point of a width × height document (a corner of pixels, not a pixel) lands under `t`. */
export function transformPoint({ x, y }: Point, width: number, height: number, t: DocumentTransform): Point {
  switch (t.type) {
    case 'rotate': return t.clockwise ? { x: height - y, y: x } : { x: y, y: width - x };
    case 'flip': return t.axis === 'horizontal' ? { x: width - x, y } : { x, y: height - y };
    case 'canvas': return { x: x + t.x, y: y + t.y };
    case 'scale': return { x: (x * t.width) / width, y: (y * t.height) / height };
    default: return { x, y }; // a stored entry of a kind this build doesn't know
  }
}

/** The way back: which point of the width × height document `t` was applied to lands on this one. */
export function untransformPoint({ x, y }: Point, width: number, height: number, t: DocumentTransform): Point {
  switch (t.type) {
    case 'rotate': return t.clockwise ? { x: y, y: height - x } : { x: width - y, y: x };
    case 'flip': return transformPoint({ x, y }, width, height, t);
    case 'canvas': return { x: x - t.x, y: y - t.y };
    case 'scale': return { x: (x * width) / t.width, y: (y * height) / t.height };
    default: return { x, y };
  }
}

const pixels = (d: ImageData) => new Uint32Array(d.data.buffer, d.data.byteOffset, d.width * d.height);

/** Turned by 90 degrees. */
export function rotateImageData(src: ImageData, clockwise: boolean): ImageData {
  const { width: w, height: h } = src;
  const out = new ImageData(h, w);
  const from = pixels(src), to = pixels(out);
  // In blocks, so that a large image's columns don't miss the cache at every pixel.
  const BLOCK = 64;
  for (let by = 0; by < h; by += BLOCK) {
    const yEnd = Math.min(h, by + BLOCK);
    for (let bx = 0; bx < w; bx += BLOCK) {
      const xEnd = Math.min(w, bx + BLOCK);
      for (let y = by; y < yEnd; y++) {
        for (let x = bx; x < xEnd; x++) {
          to[clockwise ? x * h + (h - 1 - y) : (w - 1 - x) * h + y] = from[y * w + x];
        }
      }
    }
  }
  return out;
}

/** Mirrored left to right ('horizontal') or top to bottom ('vertical'). */
export function flipImageData(src: ImageData, axis: 'horizontal' | 'vertical'): ImageData {
  const { width: w, height: h } = src;
  const out = new ImageData(w, h);
  const from = pixels(src), to = pixels(out);
  for (let y = 0; y < h; y++) {
    const row = from.subarray(y * w, (y + 1) * w);
    if (axis === 'vertical') {
      to.set(row, (h - 1 - y) * w);
    } else {
      to.set(row, y * w);
      to.subarray(y * w, (y + 1) * w).reverse();
    }
  }
  return out;
}

/** Placed at (x, y) on an image of another size; what falls outside is cut off, and what is added is white or transparent. */
export function placeImageData(
  src: ImageData, width: number, height: number, x: number, y: number, fill: 'white' | 'transparent',
): ImageData {
  const out = new ImageData(width, height);
  const from = pixels(src), to = pixels(out);
  if (fill === 'white') to.fill(0xffffffff);
  const left = Math.max(0, x), right = Math.min(width, x + src.width);
  const top = Math.max(0, y), bottom = Math.min(height, y + src.height);
  if (right <= left) return out;
  for (let row = top; row < bottom; row++) {
    const start = (row - y) * src.width + (left - x);
    to.set(from.subarray(start, start + right - left), row * width + left);
  }
  return out;
}

/** Scaled without blending: each pixel is the one of the source under its middle. */
export function scaleImageDataPixelated(src: ImageData, width: number, height: number): ImageData {
  const out = new ImageData(width, height);
  const from = pixels(src), to = pixels(out);
  const columns = new Uint32Array(width);
  for (let x = 0; x < width; x++) columns[x] = Math.floor(((2 * x + 1) * src.width) / (2 * width));
  for (let y = 0; y < height; y++) {
    const start = Math.floor(((2 * y + 1) * src.height) / (2 * height)) * src.width;
    for (let x = 0, o = y * width; x < width; x++, o++) to[o] = from[start + columns[x]];
  }
  return out;
}

/** The sizes a smooth scale goes through: at most a halving at a time, so that every source pixel counts. */
export function scaleSteps(width: number, height: number, toWidth: number, toHeight: number): [number, number][] {
  const steps: [number, number][] = [];
  let w = width, h = height;
  while (w > toWidth * 2 || h > toHeight * 2) {
    w = w > toWidth * 2 ? Math.max(toWidth, Math.ceil(w / 2)) : w;
    h = h > toHeight * 2 ? Math.max(toHeight, Math.ceil(h / 2)) : h;
    steps.push([w, h]);
  }
  if (!steps.length || w !== toWidth || h !== toHeight) steps.push([toWidth, toHeight]);
  return steps;
}

/** Scaled with blending, onto a new layer canvas. */
export function scaleCanvasSmooth(src: HTMLCanvasElement, width: number, height: number): HTMLCanvasElement {
  let current = src;
  for (const [w, h] of scaleSteps(src.width, src.height, width, height)) {
    const next = allocateLayerCanvas(w, h);
    const ctx = next.getContext('2d')!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(current, 0, 0, current.width, current.height, 0, 0, w, h);
    if (current !== src) releaseCanvas(current);
    current = next;
  }
  return current;
}

function releaseCanvas(canvas: HTMLCanvasElement) {
  canvas.width = canvas.height = 0;
}

/**
 * A layer canvas that is known to hold pixels, or a RangeError. Safari gives
 * no context for one past its limits; others may give one that draws nothing,
 * so a pixel is written to the far corner and read back.
 */
export function allocateLayerCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = createLayerCanvas(width, height);
  let holds = false;
  try {
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const probe = new ImageData(1, 1);
      probe.data[3] = 255;
      ctx.putImageData(probe, width - 1, height - 1);
      holds = ctx.getImageData(width - 1, height - 1, 1, 1).data[3] === 255;
      ctx.clearRect(width - 1, height - 1, 1, 1);
    }
  } catch {
    // Out of memory, or no pixels to read: as good as none.
  }
  if (!holds) {
    releaseCanvas(canvas);
    throw new RangeError(`This browser cannot make a ${width}\u00d7${height} canvas`);
  }
  return canvas;
}

/** Whether this browser can make a canvas of this size now. */
export function canAllocateCanvas(width: number, height: number): boolean {
  try {
    releaseCanvas(allocateLayerCanvas(width, height));
    return true;
  } catch {
    return false;
  }
}

/**
 * Layers after a transform: for each, the pixels (for the undo snapshot) and a
 * canvas holding them. `before` are the layers' pixels in the same order,
 * bottom first; white added around the drawing goes on the bottom one only, so
 * it doesn't hide the drawing under a layer above. Throws, leaving nothing
 * allocated, when the browser can't hold the result.
 */
export function transformLayers(
  layers: readonly { canvas: HTMLCanvasElement }[],
  before: readonly ImageData[],
  t: DocumentTransform,
): { canvas: HTMLCanvasElement; imageData: ImageData }[] {
  const out: { canvas: HTMLCanvasElement; imageData: ImageData }[] = [];
  try {
    layers.forEach((layer, i) => {
      if (t.type === 'scale' && t.smooth) {
        const canvas = scaleCanvasSmooth(layer.canvas, t.width, t.height);
        out.push({ canvas, imageData: canvas.getContext('2d')!.getImageData(0, 0, t.width, t.height) });
        return;
      }
      const imageData = transformImageData(before[i], t, i === 0);
      const canvas = allocateLayerCanvas(imageData.width, imageData.height);
      out.push({ canvas, imageData });
      canvas.getContext('2d')!.putImageData(imageData, 0, 0);
    });
  } catch (err) {
    for (const { canvas } of out) releaseCanvas(canvas);
    throw err;
  }
  return out;
}

function transformImageData(src: ImageData, t: DocumentTransform, bottom: boolean): ImageData {
  switch (t.type) {
    case 'rotate': return rotateImageData(src, t.clockwise);
    case 'flip': return flipImageData(src, t.axis);
    case 'canvas': return placeImageData(src, t.width, t.height, t.x, t.y, bottom ? t.fill : 'transparent');
    case 'scale': return scaleImageDataPixelated(src, t.width, t.height);
  }
}

// ── Sizes and anchors ─────────────────────────────────────

/** Which part of the canvas the drawing keeps to as the canvas changes size: 0, 1 or 2 across (left to right) and down. */
export interface Anchor { col: 0 | 1 | 2; row: 0 | 1 | 2 }

/**
 * Where the drawing's top-left corner lands on a canvas of another size. An
 * odd pixel goes to the right or bottom, whether added or cut off, so growing
 * and shrinking back returns the drawing to its place.
 */
export function anchorOffset(
  anchor: Anchor, width: number, height: number, newWidth: number, newHeight: number,
): { x: number; y: number } {
  const at = (n: 0 | 1 | 2, d: number) => (n === 0 ? 0 : n === 2 ? d : Math.trunc(d / 2)) || 0;
  return { x: at(anchor.col, newWidth - width), y: at(anchor.row, newHeight - height) };
}

/** A typed size in whole pixels, or null if it isn't one. */
export function parseSide(value: string): number | null {
  const text = value.trim();
  return /^\d{1,9}$/.test(text) ? Number(text) : null;
}

/** What is wrong with a typed side, in words, or null. */
export function sideError(name: 'Width' | 'Height', value: string, max = MAX_DOCUMENT_SIDE): string | null {
  if (value.trim() === '') return `Enter a ${name.toLowerCase()} in whole pixels.`;
  const n = parseSide(value);
  if (n === null && !/^\d+$/.test(value.trim())) return `${name} must be a whole number of pixels, 1 or more.`;
  if (n === 0) return `${name} must be at least 1 pixel.`;
  if (n === null || n > max) return `${name} can be at most ${max} pixels.`;
  return null;
}

/** Said of a size past which drawing and saving slow down noticeably on ordinary devices (24 megapixels, a large photo). */
export const LARGE_DOCUMENT_NOTE = 'Very large images can be slow to draw on and save.';
export function isLargeDocument(width: number, height: number): boolean {
  return width * height > 24_000_000;
}

/** Why a document can't grow to this size with this many layers, or null. (One that is this large already may shrink or turn.) */
export function documentSizeError(
  width: number, height: number, layers: number, current: { width: number; height: number },
): string | null {
  if (width * height * layers <= MAX_DOCUMENT_PIXELS || width * height <= current.width * current.height) return null;
  return layers > 1
    ? `That is too large for a drawing with ${layers} layers. Try a smaller size, or merge layers first.`
    : 'That is too large. Try a smaller size.';
}
