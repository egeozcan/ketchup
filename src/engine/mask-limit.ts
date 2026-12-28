// src/engine/mask-limit.ts
//
// The one place where a mask limits a change of pixels. There are three rules:
//
// 1. What is painted is multiplied by coverage before it is laid down
//    (MaskLimit.apply, drawLimited). For every operation used here the result
//    is linear in the alpha of what is laid, so that is the mix of the layer
//    without and with the change, whatever the blend mode.
// 2. What is computed from the layer's own pixels (a fill's patch) is mixed
//    with them pixel by pixel (limitPixels).
// 3. What is taken off a layer is as much of each pixel as is covered, up to
//    all there is of it (takenPixels, removePixels).

import { intersectRect, type PixelRect } from '../utils/image-diff.js';
import { createOffscreenCanvas, get2dContext, drawImageSafe, type AnyCanvas, type Ctx2D } from './canvas-pool.js';
import { MASK_TILE, type Mask } from './mask.js';
import { drawCoverage } from './mask-ops.js';

/** The box of the tiles that hold a mask's bounds, as far as they are on the document. */
function frameOf(mask: Mask): PixelRect {
  if (!mask.bounds) return { x: 0, y: 0, w: 0, h: 0 };
  const { x, y, w, h } = mask.bounds;
  const left = Math.floor(x / MASK_TILE) * MASK_TILE, top = Math.floor(y / MASK_TILE) * MASK_TILE;
  return {
    x: left, y: top,
    w: Math.min(mask.width, Math.ceil((x + w) / MASK_TILE) * MASK_TILE) - left,
    h: Math.min(mask.height, Math.ceil((y + h) / MASK_TILE) * MASK_TILE) - top,
  };
}

const sameRect = (a: PixelRect, b: PixelRect) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

/**
 * A mask ready to limit drawing. Owns a canvas with the coverage around its
 * bounds, made when first needed; a rectangle of whole pixels needs none. The
 * canvas belongs here and not to the mask, or each of the many masks history
 * holds would keep one.
 */
export class MaskLimit {
  private _mask: Mask;
  private _frame: PixelRect;
  private _canvas: AnyCanvas | null = null;

  constructor(mask: Mask) {
    this._mask = mask;
    this._frame = frameOf(mask);
  }

  get mask(): Mask { return this._mask; }

  /** The box nothing outside of which can change; without size when the mask is empty. */
  get bounds(): PixelRect { return this._mask.bounds ?? this._frame; }

  /** Makes the canvas ahead of time, so that the first use doesn't have to wait for it. */
  prepare() {
    if (this._canvas || this._mask.solid || !this._mask.bounds) return;
    this._canvas = createOffscreenCanvas(this._frame.w, this._frame.h);
    drawCoverage(get2dContext(this._canvas), this._mask, this._frame);
  }

  /**
   * Multiplies what is on `ctx`, whose transform maps document pixels, by the
   * coverage: inside `region`, or all of it. A region should start and end on
   * whole pixels of the canvas, or those along its sides are limited in part.
   */
  apply(ctx: Ctx2D, region?: PixelRect) {
    const { bounds, everything } = this._mask;
    if (everything) return;
    ctx.save();
    if (region) {
      // Without the clip, all the rest of the canvas would be cleared.
      ctx.beginPath();
      ctx.rect(region.x, region.y, region.w, region.h);
      ctx.clip();
    }
    if (bounds) this._lay(ctx, bounds, 'destination-in');
    else {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    }
    ctx.restore();
  }

  /** Takes off `ctx`, a preview, the part of what is drawn there that will stay. */
  erase(ctx: Ctx2D) {
    const { bounds } = this._mask;
    if (!bounds) return;
    ctx.save();
    this._lay(ctx, bounds, 'destination-out');
    ctx.restore();
  }

  private _lay(ctx: Ctx2D, bounds: PixelRect, op: GlobalCompositeOperation) {
    ctx.globalCompositeOperation = op;
    ctx.globalAlpha = 1;
    if (this._mask.solid) {
      ctx.fillStyle = '#000';
      ctx.fillRect(bounds.x, bounds.y, bounds.w, bounds.h);
      return;
    }
    this.prepare();
    drawImageSafe(ctx, this._canvas!, this._frame.x, this._frame.y);
  }

  /** Limits by another mask from now on. Where its canvas would have the same place and size, only the tiles that differ are written. */
  update(mask: Mask) {
    if (mask === this._mask) return;
    const before = this._mask, frame = frameOf(mask);
    const keep = mask.width === before.width && mask.height === before.height && !mask.solid && sameRect(frame, this._frame);
    this._mask = mask;
    this._frame = frame;
    if (!keep) this.release();
    else if (this._canvas) drawCoverage(get2dContext(this._canvas), mask, frame, before);
  }

  /** Frees the canvas. It is made again if the limit is used after all. */
  release() {
    if (this._canvas) this._canvas.width = this._canvas.height = 0;
    this._canvas = null;
  }
}

/**
 * Lays what `draw` paints within `region` (document pixels) onto `target` with
 * `op`. With a limit it is painted on a canvas of its own, limited and laid as
 * one; without, straight onto `target` with `op` set, so another `op` than
 * source-over is for a `draw` that is a single fill or image. `draw` never
 * sets the operation itself.
 */
export function drawLimited(
  target: Ctx2D, region: PixelRect, limit: MaskLimit | null,
  draw: (ctx: Ctx2D) => void, op: GlobalCompositeOperation = 'source-over',
) {
  if (!limit) {
    target.save();
    target.globalCompositeOperation = op;
    draw(target);
    target.restore();
    return;
  }
  const painted = paintLimited(region, limit.mask, limit, draw);
  if (!painted) return;
  target.save();
  target.globalCompositeOperation = op;
  drawImageSafe(target, painted.canvas, painted.x, painted.y);
  target.restore();
  painted.canvas.width = painted.canvas.height = 0;
}

/** What was painted on a canvas of its own, whose corner is at (x, y) of the document. */
export interface Painted {
  canvas: AnyCanvas;
  x: number;
  y: number;
}

/**
 * What `draw` paints within `region` of a page, limited if there is a limit;
 * null if nothing of it can land. The canvas has `scale` of its own pixels to
 * one of the page's, and starts at a whole one; `reuse` is one to take for it.
 */
export function paintLimited(
  region: PixelRect, page: { width: number; height: number }, limit: MaskLimit | null, draw: (ctx: Ctx2D) => void,
  scale = 1, reuse?: AnyCanvas,
): Painted | null {
  // All of it that is on the document, though only the part within the mask's
  // bounds is laid: a shape cut off there would come out a little different
  // along its edge than one drawn without a limit.
  const x = Math.max(0, Math.floor(region.x * scale)), y = Math.max(0, Math.floor(region.y * scale));
  const w = Math.min(Math.ceil(page.width * scale), Math.ceil((region.x + region.w) * scale)) - x;
  const h = Math.min(Math.ceil(page.height * scale), Math.ceil((region.y + region.h) * scale)) - y;
  const at = { x: x / scale, y: y / scale };
  if (w <= 0 || h <= 0 || (limit && !intersectRect({ ...at, w: w / scale, h: h / scale }, limit.bounds))) return null;
  const canvas = reuse ?? createOffscreenCanvas(w, h);
  const ctx = get2dContext(canvas);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  } else if (reuse) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
  }
  ctx.setTransform(scale, 0, 0, scale, -x, -y);
  ctx.save();
  draw(ctx);
  ctx.restore();
  limit?.apply(ctx);
  return { canvas, ...at };
}

/**
 * Whether `limit` lets any of what `draw` paints within `region` through. For
 * a change that left the layer as it was, to tell paint that missed the mask
 * from paint of the colour that was there already.
 */
export function lands(region: PixelRect, limit: MaskLimit, draw: (ctx: Ctx2D) => void): boolean {
  if (!limit.mask.touches(region)) return false;
  const painted = paintLimited(region, limit.mask, limit, draw);
  if (!painted) return false;
  const { canvas, x, y } = painted;
  const found = limitedAlpha(canvas, { x: 0, y: 0, w: canvas.width, h: canvas.height }, limit, x, y);
  canvas.width = canvas.height = 0;
  return found;
}

/**
 * Whether `canvas`, which `limit` was applied to and whose corner is at
 * (left, top) of the document, holds anything within `region` of it.
 */
export function limitedAlpha(canvas: AnyCanvas, region: PixelRect, limit: MaskLimit, left = 0, top = 0): boolean {
  const { x, y, w, h } = limit.bounds;
  const box = intersectRect(region, { x: x - left, y: y - top, w, h });
  if (!box) return false;
  const { data } = get2dContext(canvas).getImageData(box.x, box.y, box.w, box.h);
  for (let i = 3; i < data.length; i += 4) if (data[i]) return true;
  return false;
}

/** Calls `each` for the tiles of `mask` in which anything is covered, with their box on the document. */
function forTiles(mask: Mask, each: (tile: 255 | Uint8Array, box: PixelRect) => void) {
  mask.tiles.forEach((tile, i) => {
    if (tile === 0) return;
    const x = (i % mask.cols) * MASK_TILE, y = Math.floor(i / mask.cols) * MASK_TILE;
    each(tile, { x, y, w: Math.min(MASK_TILE, mask.width - x), h: Math.min(MASK_TILE, mask.height - y) });
  });
}

/**
 * What `mask` takes of a layer, cropped to its bounds: of each pixel as much
 * as is covered, so min(alpha, coverage). Were it that share of what there is,
 * as for paint, nothing half there could ever be taken whole: an edge that is
 * selected by its own alpha (a layer's pixels, or softly selected ones that
 * were moved) would come off fainter, and leave its ghost. On an opaque pixel
 * both are the same. The mask must cover something.
 */
export function takenPixels(layer: Ctx2D, mask: Mask): ImageData {
  const bounds = mask.bounds!;
  const image = layer.getImageData(bounds.x, bounds.y, bounds.w, bounds.h);
  if (mask.solid) return image;
  const out = new ImageData(bounds.w, bounds.h);
  const from = new Uint32Array(image.data.buffer, image.data.byteOffset, bounds.w * bounds.h);
  const to = new Uint32Array(out.data.buffer, out.data.byteOffset, bounds.w * bounds.h);
  forTiles(mask, (tile, box) => {
    const { x, y, w, h } = intersectRect(box, bounds)!;
    for (let py = y; py < y + h; py++) {
      const at = (py - bounds.y) * bounds.w + x - bounds.x;
      if (tile === 255) {
        to.set(from.subarray(at, at + w), at);
        continue;
      }
      const inTile = (py - box.y) * MASK_TILE + x - box.x;
      for (let i = 0; i < w; i++) {
        const m = tile[inTile + i], alpha = (at + i) * 4 + 3;
        if (m === 0 || image.data[alpha] === 0) continue;
        to[at + i] = from[at + i];
        if (m < image.data[alpha]) out.data[alpha] = m;
      }
    }
  });
  return out;
}

/** Leaves on a layer what `takenPixels` doesn't take: Delete, and the hole under what is lifted. */
export function removePixels(layer: Ctx2D, mask: Mask) {
  if (mask.solid) {
    const { x, y, w, h } = mask.bounds!;
    layer.clearRect(x, y, w, h);
    return;
  }
  forTiles(mask, (tile, { x, y, w, h }) => {
    if (tile === 255) {
      layer.clearRect(x, y, w, h);
      return;
    }
    const image = layer.getImageData(x, y, w, h), { data } = image;
    const pixels = new Uint32Array(data.buffer, data.byteOffset, w * h);
    for (let i = 0; i < pixels.length; i++) {
      const m = tile[Math.floor(i / w) * MASK_TILE + i % w], alpha = i * 4 + 3;
      if (m >= data[alpha]) pixels[i] = 0;
      else data[alpha] -= m;
    }
    layer.putImageData(image, x, y);
  });
}

/**
 * Limits a change worked out in memory: `after` becomes `before` plus the share
 * of the change that the coverage is, mixed as a canvas would (by alpha).
 * Where nothing is covered it is `before` byte for byte, where all is it stays
 * as it was, and where both have the same alpha it keeps that. The images lie
 * on the document, all of them, with their top-left corner at (x, y). Yields
 * after each tile it had to copy or mix.
 */
export function* limitPixels(before: ImageData, after: ImageData, x: number, y: number, mask: Mask): Generator<void, void> {
  const { width, height } = after;
  const from = new Uint32Array(before.data.buffer, before.data.byteOffset, width * height);
  const to = new Uint32Array(after.data.buffer, after.data.byteOffset, width * height);
  const b = before.data, a = after.data;
  for (let row = Math.floor(y / MASK_TILE); row * MASK_TILE < y + height; row++) {
    const top = Math.max(y, row * MASK_TILE), bottom = Math.min(y + height, (row + 1) * MASK_TILE);
    for (let col = Math.floor(x / MASK_TILE); col * MASK_TILE < x + width; col++) {
      const left = Math.max(x, col * MASK_TILE), right = Math.min(x + width, (col + 1) * MASK_TILE);
      const tile = mask.tiles[row * mask.cols + col];
      if (tile === 255) continue;
      for (let py = top; py < bottom; py++) {
        const start = (py - y) * width - x;
        if (tile === 0) {
          to.set(from.subarray(start + left, start + right), start + left);
          continue;
        }
        const inTile = (py - row * MASK_TILE) * MASK_TILE - col * MASK_TILE;
        for (let px = left; px < right; px++) {
          const m = tile[inTile + px], i = start + px;
          if (m === 255 || to[i] === from[i]) continue;
          if (m === 0) {
            to[i] = from[i];
            continue;
          }
          const k = i * 4;
          const old = b[k + 3] * (255 - m), fresh = a[k + 3] * m, sum = old + fresh;
          // (What is too faint for a byte has no colour either, as on a canvas.)
          if (sum < 128) {
            to[i] = 0;
            continue;
          }
          a[k] = (b[k] * old + a[k] * fresh) / sum;
          a[k + 1] = (b[k + 1] * old + a[k + 1] * fresh) / sum;
          a[k + 2] = (b[k + 2] * old + a[k + 2] * fresh) / sum;
          a[k + 3] = sum / 255;
        }
      }
      yield;
    }
  }
}
