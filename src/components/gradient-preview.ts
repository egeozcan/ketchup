// How a gradient shows while it is dragged or set: as a picture of so few
// pixels that there can be another in each frame, laid enlarged.

import { gradientPicture, type Gradient } from '../engine/gradient.js';
import type { Ctx2D } from '../engine/canvas-pool.js';
import { contextOf, freeCanvas } from '../utils/canvas-helpers.js';
import { intersectRect, type PixelRect } from '../utils/image-diff.js';

/** So many pixels a picture has at most. */
const MOST_PIXELS = 500_000;
/** What is in view is rounded out to so much of the page, or the last pixels of it would be in another picture. */
const GRID = 256;

interface Picture {
  of: object;
  /** What of the page it is made for. */
  area: PixelRect;
  canvas: HTMLCanvasElement;
  /** Where its corner is on the page, and how many pixels of that one of its own is wide. */
  x: number;
  y: number;
  step: number;
}

const holds = (a: PixelRect, b: PixelRect) => a.x <= b.x && a.y <= b.y && a.x + a.w >= b.x + b.w && a.y + a.h >= b.y + b.h;

function onGrid({ x, y, w, h }: PixelRect): PixelRect {
  const left = Math.floor(x / GRID) * GRID, top = Math.floor(y / GRID) * GRID;
  return { x: left, y: top, w: Math.ceil((x + w) / GRID) * GRID - left, h: Math.ceil((y + h) / GRID) * GRID - top };
}

export class GradientPreview {
  /** Of what is in view, and of all of it, for whoever shows anything else. */
  private _pictures: [Picture | null, Picture | null] = [null, null];

  /**
   * Draws the gradient on `ctx`, which maps the page's pixels, where `rect` is.
   * `key` is another object for another gradient, `all` is where there can be
   * any of it, `seen` what of the page is in view, and `finest` how many of its
   * pixels one of the display is wide. Throws where there is no memory for it.
   */
  draw(ctx: Ctx2D, gradient: () => Gradient, key: object, rect: PixelRect, { all, seen, finest }: { all: PixelRect; seen: PixelRect; finest: number }) {
    const inView = intersectRect(onGrid(seen), all), isSeen = !!inView && holds(inView, rect), area = isSeen ? inView : all;
    let made = this._pictures[isSeen ? 0 : 1];
    if (made?.of !== key || !holds(made.area, area)) made = this._pictures[isSeen ? 0 : 1] = this._make(gradient(), key, area, finest, made?.canvas);
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(made.canvas, made.x, made.y, made.canvas.width * made.step, made.canvas.height * made.step);
    ctx.restore();
  }

  free() {
    for (const picture of this._pictures) if (picture) freeCanvas(picture.canvas);
    this._pictures = [null, null];
  }

  private _make(gradient: Gradient, of: object, area: PixelRect, finest: number, reuse?: HTMLCanvasElement): Picture {
    const step = Math.max(1, finest, Math.sqrt(area.w * area.h / MOST_PIXELS));
    // One more on each side: along its edges the browser mixes it with the nothing beyond.
    const x = area.x - step, y = area.y - step, w = Math.ceil(area.w / step) + 2, h = Math.ceil(area.h / step) + 2;
    const canvas = reuse ?? document.createElement('canvas');
    if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h];
    contextOf(canvas).putImageData(gradientPicture(gradient, x, y, w, h, step), 0, 0);
    return { of, area, canvas, x, y, step };
  }
}
