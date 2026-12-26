// Takes blocks of the drawing at the size they are recorded in.
//
// What is reduced is halved as often as it goes and then drawn once more. A
// block is taken with some of what lies beside it, and from places that are a
// multiple of the coarsest pixel: it comes out the same however the page is
// cut up, or it would count as changed where nothing did.

import { giveSurface, takeSurface } from '../engine/stack-renderer.js';
import type { PixelRect } from '../utils/image-diff.js';
import type { Size } from './blocks.js';

/** Draws a part of the drawing, 1:1, its corner at the origin; false, and nothing is drawn, if it can't be had yet. */
export type DrawPart = (ctx: CanvasRenderingContext2D, rect: PixelRect) => boolean;

/** How much is taken beside a block, in pixels of the last picture that is a half of one. */
const BESIDE = 2;

export class Capture {
  /** How many document pixels one recorded one is, and how many one is of the last half. */
  private _stepX: number;
  private _stepY: number;
  private _coarse = 1;
  /** One for the page as it is and one for each half. They are never read, so they stay where drawing is quick. */
  private _halves: CanvasRenderingContext2D[] = [];

  constructor(readonly page: Size, readonly picture: Size) {
    this._stepX = page.width / picture.width;
    this._stepY = page.height / picture.height;
    while (this._coarse * 2 <= Math.min(this._stepX, this._stepY)) this._coarse *= 2;
  }

  /** The pixels of `rect` of the recorded picture, no larger than a block; null if they can't be had yet. */
  take(rect: PixelRect, draw: DrawPart): Uint8ClampedArray | null {
    const { x, y, w, h } = rect, small = takeSurface(rect, 'read');
    try {
      const isThere = this._stepX === 1 && this._stepY === 1 ? draw(small.ctx, rect) : this._drawReduced(small.ctx, { x, y, w, h }, draw);
      return isThere ? small.ctx.getImageData(0, 0, w, h).data : null;
    } finally {
      giveSurface(small);
    }
  }

  private _drawReduced(to: CanvasRenderingContext2D, rect: PixelRect, draw: DrawPart): boolean {
    const { page, _stepX: stepX, _stepY: stepY, _coarse: coarse } = this, beside = BESIDE * coarse;
    const start = (from: number) => Math.max(0, Math.floor((from - beside) / coarse) * coarse);
    const length = (from: number, to: number, most: number) => Math.ceil((Math.min(most, to + beside) - from) / coarse) * coarse;
    const x = start(rect.x * stepX), y = start(rect.y * stepY);
    let w = length(x, (rect.x + rect.w) * stepX, page.width), h = length(y, (rect.y + rect.h) * stepY, page.height);
    const { width: right, height: bottom } = { width: Math.min(w, page.width - x), height: Math.min(h, page.height - y) };
    let ctx = this._half(0, w, h);
    if (!draw(ctx, { x, y, w: right, h: bottom })) return false;
    // Where the page ends in the middle of a coarse pixel its last ones go on,
    // or that would be see-through in part. As they are: smoothed, they would
    // be mixed with the nothing after them.
    ctx.imageSmoothingEnabled = false;
    if (right < w) ctx.drawImage(ctx.canvas, right - 1, 0, 1, bottom, right, 0, w - right, bottom);
    if (bottom < h) ctx.drawImage(ctx.canvas, 0, bottom - 1, w, 1, 0, bottom, w, h - bottom);
    ctx.imageSmoothingEnabled = true;
    const widthOnRect = w / stepX, heightOnRect = h / stepY;
    for (let level = 1, scale = 2; scale <= coarse; level++, scale *= 2) {
      const half = this._half(level, w / 2, h / 2);
      half.drawImage(ctx.canvas, 0, 0, w, h, 0, 0, w / 2, h / 2);
      ctx = half;
      w /= 2;
      h /= 2;
    }
    to.drawImage(ctx.canvas, 0, 0, w, h, x / stepX - rect.x, y / stepY - rect.y, widthOnRect, heightOnRect);
    return true;
  }

  /** A blank canvas for so much of the page at that level; one pixel larger at least, as one that is drawn whole is rounded otherwise. */
  private _half(level: number, w: number, h: number): CanvasRenderingContext2D {
    const kept = this._halves[level];
    if (kept && kept.canvas.width > w && kept.canvas.height > h) {
      kept.clearRect(0, 0, w + 1, h + 1);
      return kept;
    }
    const canvas = kept?.canvas ?? document.createElement('canvas');
    canvas.width = Math.max(kept?.canvas.width ?? 0, w + 1);
    canvas.height = Math.max(kept?.canvas.height ?? 0, h + 1);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new RangeError('There is no room to take a recording');
    ctx.imageSmoothingQuality = 'low';
    return this._halves[level] = ctx;
  }

  dispose() {
    for (const { canvas } of this._halves) canvas.width = canvas.height = 0;
    this._halves = [];
  }
}
