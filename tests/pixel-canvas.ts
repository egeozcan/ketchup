import { vi } from 'vitest';
import { blendColor } from '../src/engine/blend-math.ts';
import type { BlendMode } from '../src/engine/types.ts';

/** How much of the source and of the destination there is in the result, by the alphas of both. */
const COMPOSITES: Record<string, (a: number, da: number) => [number, number]> = {
  'source-over': a => [1, 1 - a],
  'source-atop': (a, da) => [da, 1 - a],
  'source-in': (a, da) => [da, 0],
  'destination-over': (a, da) => [1 - da, 1],
  'destination-in': a => [0, a],
  'destination-out': a => [0, 1 - a],
  copy: () => [1, 0],
  lighter: () => [1, 1],
};
/** Those that mix colours where there is something below, and are laid like `source-over`. */
const BLENDS = new Set([
  'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light',
  'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity',
]);

/** Left, top, right, bottom. */
type Box = [number, number, number, number];
const EVERYWHERE: Box = [-Infinity, -Infinity, Infinity, Infinity];

/** Text here is a block of 4 × 8 pixels for each character that isn't white space, one every 5. */
export const CHAR = { w: 4, h: 8, step: 5 };

/**
 * A 2D context with real RGBA pixels: put/get, clearRect, fillRect and fill of
 * a rectangle in a hex colour, clips to a rectangle, text (see CHAR), and
 * drawImage of another such canvas, all at whole-pixel offsets, with the
 * compositing operations above and every blend mode.
 */
class PixelContext {
  private _data = new Uint8ClampedArray(0);
  private _w = -1;
  private _h = -1;
  private _stack: { e: number; f: number; scaled: boolean; alpha: number; op: string; clip: Box }[] = [];
  private _e = 0;
  private _f = 0;
  private _scaled = false;
  private _clip: Box = EVERYWHERE;
  private _path: Box = EVERYWHERE;
  globalAlpha = 1;
  globalCompositeOperation = 'source-over';
  fillStyle: unknown = '#000';
  strokeStyle: unknown = '#000';
  lineWidth = 1;
  imageSmoothingEnabled = true;
  imageSmoothingQuality = 'low';
  constructor(readonly canvas: HTMLCanvasElement) {}

  /** Pixels, cleared when the canvas was resized (as setting width does). */
  pixels(): Uint8ClampedArray {
    if (this._w !== this.canvas.width || this._h !== this.canvas.height) {
      this._w = this.canvas.width;
      this._h = this.canvas.height;
      this._data = new Uint8ClampedArray(this._w * this._h * 4);
    }
    return this._data;
  }
  /** Each row of a box, as far as it is on the canvas: where it begins among the pixels, and in the box, and how long it is. */
  private _rows(x: number, y: number, w: number, h: number, each: (at: number, inBox: number, length: number) => void) {
    const left = Math.max(0, x), length = Math.min(this._w, x + w) - left, width = this._w;
    if (length <= 0) return;
    const end = Math.min(this._h, y + h);
    for (let row = Math.max(0, y); row < end; row++) each((row * width + left) * 4, ((row - y) * w + left - x) * 4, length * 4);
  }
  getImageData(x: number, y: number, w: number, h: number): ImageData { return this.part(x, y, w, h); }
  /** What `getImageData` gives, for the canvas that draws this one. */
  part(x: number, y: number, w: number, h: number): ImageData {
    const src = this.pixels(), out = new ImageData(w, h);
    this._rows(x, y, w, h, (at, inBox, length) => out.data.set(src.subarray(at, at + length), inBox));
    return out;
  }
  putImageData(img: ImageData, dx: number, dy: number) {
    const dst = this.pixels();
    this._rows(dx, dy, img.width, img.height, (at, inBox, length) => dst.set(img.data.subarray(inBox, inBox + length), at));
  }
  clearRect(x: number, y: number, w: number, h: number) {
    const dst = this.pixels();
    this._rows(x, y, w, h, (at, _, length) => dst.fill(0, at, at + length));
  }
  drawImage(src: unknown, ...args: number[]) {
    if (!(src instanceof HTMLCanvasElement)) return;
    const from = contexts.get(src);
    if (!from) return;
    let sx = 0, sy = 0, sw = src.width, sh = src.height, dx: number, dy: number, dw = src.width, dh = src.height;
    if (args.length === 2) [dx, dy] = args;
    else if (args.length === 4) [dx, dy, dw, dh] = args;
    else [sx, sy, sw, sh, dx, dy, dw, dh] = args;
    // Only unscaled draws at whole pixels (a thumbnail's downscale is skipped).
    if (this._scaled || dw !== sw || dh !== sh) return;
    dx += this._e;
    dy += this._f;
    if (!Number.isInteger(dx) || !Number.isInteger(dy)) return;
    const img = from.part(sx, sy, sw, sh);
    this._lay(dx, dy, sw, sh, i => img.data.subarray(i * 4, i * 4 + 4));
  }
  fillRect(x: number, y: number, w: number, h: number) {
    this._fillBox(x + this._e, y + this._f, w, h);
  }
  /** Paints with fillStyle in the canvas's own pixels. */
  private _fillBox(x: number, y: number, w: number, h: number) {
    const hex = typeof this.fillStyle === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(this.fillStyle) ? this.fillStyle.slice(1) : null;
    if (!hex || this._scaled || ![x, y, w, h].every(Number.isInteger)) return;
    const rgb = hex.length === 3 ? [...hex].map(c => c + c) : [hex.slice(0, 2), hex.slice(2, 4), hex.slice(4)];
    const colour = Uint8ClampedArray.from([...rgb.map(c => parseInt(c, 16)), 255]);
    this._lay(x, y, w, h, () => colour);
  }
  /** Lays pixels, given by their index in a box at (left, top), with the present operation and alpha. */
  private _lay(left: number, top: number, w: number, h: number, pixel: (i: number) => Uint8ClampedArray) {
    const blend = BLENDS.has(this.globalCompositeOperation) ? this.globalCompositeOperation as BlendMode : null;
    const share = COMPOSITES[blend ? 'source-over' : this.globalCompositeOperation];
    if (!share) return;
    const dst = this.pixels();
    // Those that take the destination away where there is no source go over all of the canvas.
    const wide = ['destination-in', 'source-in', 'copy'].includes(this.globalCompositeOperation);
    const [cx0, cy0, cx1, cy1] = this._clip;
    const x0 = Math.max(0, cx0, wide ? 0 : left), x1 = Math.min(this._w, cx1, wide ? this._w : left + w);
    const y0 = Math.max(0, cy0, wide ? 0 : top), y1 = Math.min(this._h, cy1, wide ? this._h : top + h);
    const none = new Uint8ClampedArray(4), width = this._w, alpha = this.globalAlpha;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const inside = x >= left && x < left + w && y >= top && y < top + h;
        let src: ArrayLike<number> = inside ? pixel((y - top) * w + x - left) : none;
        const d = (y * width + x) * 4;
        const a = (src[3] / 255) * alpha, da = dst[d + 3] / 255;
        const [fs, fd] = share(a, da);
        const s = a * fs, t = da * fd, oa = s + t;
        if (t === da && s === 0) continue;
        if (blend && da > 0) {
          const below = [dst[d] / 255, dst[d + 1] / 255, dst[d + 2] / 255] as [number, number, number];
          const mixed = blendColor(blend, below, [src[0] / 255, src[1] / 255, src[2] / 255]);
          src = [0, 1, 2].map(c => (1 - da) * src[c] + da * mixed[c] * 255);
        }
        for (let c = 0; c < 3; c++) dst[d + c] = oa ? Math.round((src[c] * s + dst[d + c] * t) / oa) : 0;
        dst[d + 3] = Math.round(oa * 255);
      }
    }
  }
  beginPath() { this._path = EVERYWHERE; }
  rect(x: number, y: number, w: number, h: number) { this._path = [x + this._e, y + this._f, x + w + this._e, y + h + this._f]; }
  /** A path of one rectangle; nothing is filled of others. */
  fill() {
    const [x0, y0, x1, y1] = this._path;
    if (x0 !== -Infinity) this._fillBox(x0, y0, x1 - x0, y1 - y0);
  }
  fillText(text: string, x: number, y: number) {
    [...text].forEach((c, i) => { if (c.trim()) this.fillRect(Math.round(x) + i * CHAR.step, Math.round(y), CHAR.w, CHAR.h); });
  }
  clip() {
    const [a, b, c, d] = this._clip, [e, f, g, h] = this._path;
    this._clip = [Math.max(a, e), Math.max(b, f), Math.min(c, g), Math.min(d, h)];
  }
  save() {
    this._stack.push({
      e: this._e, f: this._f, scaled: this._scaled, alpha: this.globalAlpha, op: this.globalCompositeOperation, clip: this._clip,
    });
  }
  restore() {
    const s = this._stack.pop();
    if (s) ({ e: this._e, f: this._f, scaled: this._scaled, alpha: this.globalAlpha, op: this.globalCompositeOperation, clip: this._clip } = s);
  }
  setTransform(a: number | DOMMatrix2DInit = 1, b = 0, c = 0, d = 1, e = 0, f = 0) {
    if (typeof a === 'object') ({ a = 1, b = 0, c = 0, d = 1, e = 0, f = 0 } = a);
    this._scaled = a !== 1 || b !== 0 || c !== 0 || d !== 1;
    this._e = e;
    this._f = f;
  }
  resetTransform() { this.setTransform(); }
  translate(x: number, y: number) { this._e += x; this._f += y; }
  scale(x: number, y: number) { if (x !== 1 || y !== 1) this._scaled = true; }
  rotate(r: number) { if (r) this._scaled = true; }
  transform(a: number, b: number, c: number, d: number, e: number, f: number) {
    if (a !== 1 || b !== 0 || c !== 0 || d !== 1) this._scaled = true;
    this.translate(e, f);
  }
  getTransform() { return new DOMMatrix([1, 0, 0, 1, this._e, this._f]); }
  createPattern() { return null; }
  measureText(text: string) {
    const inked = text.trimEnd().length;
    return {
      width: text.length * CHAR.step, actualBoundingBoxLeft: 0, actualBoundingBoxRight: inked ? inked * CHAR.step - 1 : 0,
      actualBoundingBoxAscent: 0, actualBoundingBoxDescent: inked ? CHAR.h : 0,
    };
  }
}

const contexts = new WeakMap<HTMLCanvasElement, PixelContext>();

/** Has every canvas keep its pixels, which the canvas mock doesn't, until mocks are restored. */
export function installPixelCanvas() {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement, type: string) {
    if (type !== '2d') return null;
    let ctx = contexts.get(this);
    if (!ctx) {
      const pixelCtx = new PixelContext(this);
      // Anything else a canvas is asked to do here draws nothing.
      ctx = new Proxy(pixelCtx, {
        get: (target, prop) => (prop in target ? (target as any)[prop] : () => undefined),
      }) as PixelContext;
      contexts.set(this, ctx);
    }
    return ctx as unknown as CanvasRenderingContext2D;
  } as typeof HTMLCanvasElement.prototype.getContext);
}

/**
 * Until `restore` is called the `nth` new canvas of this size (from 1) can't
 * be had, as when there is no memory for it. `count` is how many there were.
 */
export function failCanvas(nth: number, width: number, height: number) {
  const made = new Set<HTMLCanvasElement>(), sized: HTMLCanvasElement[] = [];
  const create = document.createElement, context = HTMLCanvasElement.prototype.getContext;
  document.createElement = function (this: Document, ...args: Parameters<typeof create>) {
    const element = create.apply(document, args);
    if (element instanceof HTMLCanvasElement) made.add(element);
    return element;
  } as typeof create;
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: unknown[]) {
    if (made.has(this) && !sized.includes(this) && this.width === width && this.height === height) sized.push(this);
    return sized.indexOf(this) === nth - 1 ? null : (context as (...args: unknown[]) => unknown).apply(this, args);
  } as typeof context;
  return {
    count: () => sized.length,
    restore() {
      document.createElement = create;
      HTMLCanvasElement.prototype.getContext = context;
    },
  };
}
