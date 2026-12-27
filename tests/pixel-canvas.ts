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

/** What is drawn scaled, turned or skewed is drawn, taking the nearest pixel, and isn't left out (see `installPixelCanvas`). */
let drawsMatrices = false;
/** An image that is drawn smaller is averaged, as browsers do with `imageSmoothingQuality` above low. */
let drawsAverages = false;

/** Text here is a block of 4 × 8 pixels for each character that isn't white space, one every 5. */
export const CHAR = { w: 4, h: 8, step: 5 };

/**
 * A 2D context with real RGBA pixels: put/get, clearRect, fillRect and fill of
 * a rectangle in a hex colour, clips to a rectangle, text (see CHAR), and
 * drawImage of another such canvas, all at whole-pixel offsets, with the
 * compositing operations above and every blend mode. By a matrix only if asked
 * for (`drawsMatrices`), and then clips are boxes round what they would be, as
 * many as the path has, and nothing is drawn if that is none. A clip by
 * `evenodd` leaves out the last rectangle of its path.
 */
class PixelContext {
  private _data = new Uint8ClampedArray(0);
  private _w = -1;
  private _h = -1;
  private _stack: { m: number[]; e: number; f: number; scaled: boolean; alpha: number; op: string; clip: Box; hole: Box | null; parts: Box[][] }[] = [];
  /** The matrix but for where it moves things: a, b, c, d. */
  private _m = [1, 0, 0, 1];
  private _e = 0;
  private _f = 0;
  private _scaled = false;
  private _clip: Box = EVERYWHERE;
  private _path: Box = EVERYWHERE;
  /** With matrices: all of the path's rectangles, and those of each clip of more than one. */
  private _rects: Box[] = [];
  private _parts: Box[][] = [];
  private _hole: Box | null = null;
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
  createImageData(width: number, height: number) { return new ImageData(width, height); }
  getImageData(x: number, y: number, w: number, h: number): ImageData { return this.part(x, y, w, h); }
  /** What `getImageData` gives, for the canvas that draws this one. */
  part(x: number, y: number, w: number, h: number): ImageData {
    const src = this.pixels(), out = new ImageData(w, h);
    this._rows(x, y, w, h, (at, inBox, length) => out.data.set(src.subarray(at, at + length), inBox));
    return out;
  }
  putImageData(img: ImageData, dx: number, dy: number, left = 0, top = 0, w = img.width, h = img.height) {
    const dst = this.pixels(), first = (top * img.width + left) * 4;
    this._rows(dx + left, dy + top, w, h, (at, inBox, length) => {
      const from = first + Math.floor(inBox / 4 / w) * img.width * 4 + inBox % (w * 4);
      dst.set(img.data.subarray(from, from + length), at);
    });
  }
  clearRect(x: number, y: number, w: number, h: number) {
    const dst = this.pixels();
    this._rows(x, y, w, h, (at, _, length) => dst.fill(0, at, at + length));
  }
  drawImage(src: unknown, ...args: number[]) {
    if (!(src instanceof HTMLCanvasElement)) return;
    // As browsers do, of one that was freed too.
    if (!src.width || !src.height) throw new DOMException('The image argument is a canvas element with a width or height of 0.', 'InvalidStateError');
    const from = contexts.get(src);
    if (!from) return;
    let sx = 0, sy = 0, sw = src.width, sh = src.height, dx: number, dy: number, dw = src.width, dh = src.height;
    if (args.length === 2) [dx, dy] = args;
    else if (args.length === 4) [dx, dy, dw, dh] = args;
    else [sx, sy, sw, sh, dx, dy, dw, dh] = args;
    if (drawsMatrices && (this._scaled || dw !== sw || dh !== sh)) {
      const img = from.part(sx, sy, sw, sh), [a, b, c, d] = this._m;
      if (drawsAverages && !b && !c && a > 0 && d > 0 && (a * dw < sw || d * dh < sh)) {
        this._layReduced(a * dx + this._e, d * dy + this._f, a * dw, d * dh, img);
        return;
      }
      this._layUnder(dx, dy, dw, dh, img.data, (u, v) => Math.floor(v * sh) * sw + Math.floor(u * sw));
      return;
    }
    // Only unscaled draws at whole pixels (a thumbnail's downscale is skipped).
    if (this._scaled || dw !== sw || dh !== sh) return;
    dx += this._e;
    dy += this._f;
    if (!Number.isInteger(dx) || !Number.isInteger(dy)) return;
    const img = from.part(sx, sy, sw, sh);
    this._lay(dx, dy, sw, sh, img.data, i => i);
  }
  /** Lays an image made smaller to a box: each pixel gets the mean of what it covers of the image, and is as faint as little of it is in the box. */
  private _layReduced(x: number, y: number, w: number, h: number, { data, width, height }: ImageData) {
    const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.ceil(x + w), y1 = Math.ceil(y + h), made = new Uint8ClampedArray((x1 - x0) * (y1 - y0) * 4);
    for (let py = y0, to = 0; py < y1; py++) {
      const top = Math.max(0, (py - y) * height / h), bottom = Math.min(height, (py + 1 - y) * height / h);
      for (let px = x0; px < x1; px++, to += 4) {
        const left = Math.max(0, (px - x) * width / w), right = Math.min(width, (px + 1 - x) * width / w), sums = [0, 0, 0, 0];
        for (let v = Math.floor(top); v < bottom; v++) {
          const down = Math.min(v + 1, bottom) - Math.max(v, top);
          for (let u = Math.floor(left); u < right; u++) {
            const at = (v * width + u) * 4, part = down * (Math.min(u + 1, right) - Math.max(u, left)) * data[at + 3];
            for (let c = 0; c < 3; c++) sums[c] += data[at + c] * part;
            sums[3] += part;
          }
        }
        made.set([...sums.slice(0, 3).map(v => (sums[3] ? v / sums[3] : 0)), sums[3] * (w / width) * (h / height)], to);
      }
    }
    this._lay(x0, y0, x1 - x0, y1 - y0, made, i => i);
  }
  /** Lays the pixel of `data` that `pixel` gives for a place in a box under the matrix, 0 to 1 across it and down it. */
  private _layUnder(x: number, y: number, w: number, h: number, data: Uint8ClampedArray, pixel: (u: number, v: number) => number) {
    const [a, b, c, d] = this._m, { _e: e, _f: f } = this, det = a * d - b * c;
    const [x0, y0, x1, y1] = this._boxUnder(x, y, w, h).map((v, i) => (i < 2 ? Math.floor(v) : Math.ceil(v)));
    if (!det || x1 <= x0 || y1 <= y0) return;
    this._lay(x0, y0, x1 - x0, y1 - y0, data, i => {
      const px = x0 + i % (x1 - x0) + 0.5 - e, py = y0 + Math.floor(i / (x1 - x0)) + 0.5 - f;
      const u = ((d * px - c * py) / det - x) / w, v = ((a * py - b * px) / det - y) / h;
      return u >= 0 && u < 1 && v >= 0 && v < 1 ? pixel(u, v) : -1;
    });
  }
  /** The box round a box under the matrix. */
  private _boxUnder(x: number, y: number, w: number, h: number): Box {
    const [a, b, c, d] = this._m, { _e: e, _f: f } = this;
    const at = [[x, y], [x + w, y], [x, y + h], [x + w, y + h]].map(([x, y]) => [a * x + c * y + e, b * x + d * y + f]);
    const round = (v: number) => Math.round(v * 1e6) / 1e6, xs = at.map(p => round(p[0])), ys = at.map(p => round(p[1]));
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }
  fillRect(x: number, y: number, w: number, h: number) {
    if (drawsMatrices && this._scaled) {
      const colour = this._colour();
      if (colour) this._layUnder(x, y, w, h, colour, () => 0);
      return;
    }
    this._fillBox(x + this._e, y + this._f, w, h);
  }
  /** `fillStyle`, if that is a hex colour. */
  private _colour(): Uint8ClampedArray | null {
    const hex = typeof this.fillStyle === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(this.fillStyle) ? this.fillStyle.slice(1) : null;
    if (!hex) return null;
    const rgb = hex.length === 3 ? [...hex].map(c => c + c) : [hex.slice(0, 2), hex.slice(2, 4), hex.slice(4)];
    return Uint8ClampedArray.from([...rgb.map(c => parseInt(c, 16)), 255]);
  }
  /** Paints with fillStyle in the canvas's own pixels. */
  private _fillBox(x: number, y: number, w: number, h: number) {
    const colour = this._colour();
    if (!colour || this._scaled || ![x, y, w, h].every(Number.isInteger)) return;
    if (this.globalCompositeOperation !== 'source-over' || this.globalAlpha !== 1 || this._hole || this._parts.length) {
      this._lay(x, y, w, h, colour, () => 0);
      return;
    }
    // A row at a time, which comes to the same: the ground of the view, which every frame begins with, is most of what whole apps draw here.
    const words = new Uint32Array(this.pixels().buffer), [word] = new Uint32Array(colour.buffer), [cx0, cy0, cx1, cy1] = this._clip;
    const left = Math.max(x, cx0), top = Math.max(y, cy0), right = Math.min(x + w, cx1), bottom = Math.min(y + h, cy1);
    if (right <= left || bottom <= top) return;
    this._rows(left, top, right - left, bottom - top, (at, _, length) => words.fill(word, at / 4, (at + length) / 4));
  }
  /**
   * Lays pixels of `data` with the present operation and alpha: `pixel` says
   * which one goes to each place in a box at (left, top), -1 for none.
   */
  private _lay(left: number, top: number, w: number, h: number, data: Uint8ClampedArray, pixel: (i: number) => number) {
    const blend = BLENDS.has(this.globalCompositeOperation) ? this.globalCompositeOperation as BlendMode : null;
    const share = COMPOSITES[blend ? 'source-over' : this.globalCompositeOperation];
    if (!share) return;
    const dst = this.pixels();
    // Those that take the destination away where there is no source go over all of the canvas.
    const wide = ['destination-in', 'source-in', 'copy'].includes(this.globalCompositeOperation);
    const [cx0, cy0, cx1, cy1] = this._clip;
    const x0 = Math.max(0, cx0, wide ? 0 : left), x1 = Math.min(this._w, cx1, wide ? this._w : left + w);
    const y0 = Math.max(0, cy0, wide ? 0 : top), y1 = Math.min(this._h, cy1, wide ? this._h : top + h);
    const width = this._w, alpha = this.globalAlpha, over = this.globalCompositeOperation === 'source-over';
    // Most of a canvas has nothing on it, and most of these leave that as it is.
    const words = new Uint32Array(dst.buffer), emptyStays = ['destination-in', 'source-in', 'destination-out', 'source-atop'].includes(this.globalCompositeOperation);
    const [hx0, hy0, hx1, hy1] = this._hole ?? [0, 0, 0, 0];
    const clippedOff = (x: number, y: number) => this._parts.some(rects => !rects.some(r => x >= r[0] && y >= r[1] && x < r[2] && y < r[3]));
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        if ((emptyStays && words[y * width + x] === 0) || (x >= hx0 && x < hx1 && y >= hy0 && y < hy1) || (this._parts.length && clippedOff(x, y))) continue;
        const inside = x >= left && x < left + w && y >= top && y < top + h;
        const at = inside ? pixel((y - top) * w + x - left) * 4 : -4, d = (y * width + x) * 4;
        const a = at < 0 ? 0 : (data[at + 3] / 255) * alpha, da = dst[d + 3] / 255;
        if (over && a === 0) continue;
        if (over && a === 1) {
          for (let c = 0; c < 4; c++) dst[d + c] = data[at + c];
          continue;
        }
        const [fs, fd] = share(a, da);
        const s = a * fs, t = da * fd, oa = s + t;
        if (t === da && s === 0) continue;
        let src: ArrayLike<number> = at < 0 ? [0, 0, 0] : [data[at], data[at + 1], data[at + 2]];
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
  beginPath() {
    this._path = drawsMatrices ? [0, 0, 0, 0] : EVERYWHERE;
    this._rects = [];
  }
  moveTo() { this._path = EVERYWHERE; }
  arc() { this._path = EVERYWHERE; }
  ellipse() { this._path = EVERYWHERE; }
  rect(x: number, y: number, w: number, h: number) {
    this._path = drawsMatrices ? this._boxUnder(x, y, w, h) : [x + this._e, y + this._f, x + w + this._e, y + h + this._f];
    if (drawsMatrices) this._rects.push(this._path);
  }
  /** A path of one rectangle; nothing is filled of others. */
  fill() {
    const [x0, y0, x1, y1] = this._path;
    if (x0 !== -Infinity) this._fillBox(x0, y0, x1 - x0, y1 - y0);
  }
  fillText(text: string, x: number, y: number) {
    [...text].forEach((c, i) => { if (c.trim()) this.fillRect(Math.round(x) + i * CHAR.step, Math.round(y), CHAR.w, CHAR.h); });
  }
  clip(rule?: string) {
    if (rule === 'evenodd') {
      this._hole = this._path;
      return;
    }
    if (this._rects.length > 1) this._parts = [...this._parts, this._rects];
    const [a, b, c, d] = this._clip;
    const [e, f, g, h] = this._rects.length > 1 ? [0, 1, 2, 3].map(i => Math[i < 2 ? 'min' : 'max'](...this._rects.map(r => r[i]))) : this._path;
    // (Of whole pixels: `_lay` goes from one to the next.)
    const whole = drawsMatrices ? [Math.floor(e), Math.floor(f), Math.ceil(g), Math.ceil(h)] : [e, f, g, h];
    this._clip = [Math.max(a, whole[0]), Math.max(b, whole[1]), Math.min(c, whole[2]), Math.min(d, whole[3])];
  }
  save() {
    this._stack.push({
      m: this._m, e: this._e, f: this._f, scaled: this._scaled, alpha: this.globalAlpha, op: this.globalCompositeOperation, clip: this._clip,
      hole: this._hole, parts: this._parts,
    });
  }
  restore() {
    const s = this._stack.pop();
    if (s) ({ m: this._m, e: this._e, f: this._f, scaled: this._scaled, alpha: this.globalAlpha, op: this.globalCompositeOperation, clip: this._clip, hole: this._hole, parts: this._parts } = s);
  }
  setTransform(a: number | DOMMatrix2DInit = 1, b = 0, c = 0, d = 1, e = 0, f = 0) {
    if (typeof a === 'object') ({ a = 1, b = 0, c = 0, d = 1, e = 0, f = 0 } = a);
    this._scaled = a !== 1 || b !== 0 || c !== 0 || d !== 1;
    this._m = [a, b, c, d];
    this._e = e;
    this._f = f;
  }
  resetTransform() { this.setTransform(); }
  translate(x: number, y: number) {
    const [a, b, c, d] = drawsMatrices ? this._m : [1, 0, 0, 1];
    this._e += a * x + c * y;
    this._f += b * x + d * y;
  }
  scale(x: number, y: number) { if (x !== 1 || y !== 1) this.transform(x, 0, 0, y, 0, 0); }
  rotate(r: number) { if (r) this.transform(Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0); }
  transform(a: number, b: number, c: number, d: number, e: number, f: number) {
    if (a !== 1 || b !== 0 || c !== 0 || d !== 1) this._scaled = true;
    this.translate(e, f);
    const [ma, mb, mc, md] = this._m;
    this._m = [ma * a + mc * b, mb * a + md * b, ma * c + mc * d, mb * c + md * d];
  }
  getTransform() { return new DOMMatrix([...(drawsMatrices ? this._m : [1, 0, 0, 1]), this._e, this._f]); }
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

/**
 * Has every canvas keep its pixels, which the canvas mock doesn't, until mocks
 * are restored. With `matrices`, what is scaled or turned is drawn too, each
 * pixel taking the nearest of the image, so that turned over, turned by
 * quarters or twice as large it comes out exactly; with `averages`, one that
 * is drawn smaller is averaged.
 */
export function installPixelCanvas({ matrices = false, averages = false } = {}) {
  drawsMatrices = matrices || averages;
  drawsAverages = averages;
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

/**
 * Until mocks are restored, canvases that have a context can take no more than
 * `limit` bytes together, however long ago they were last used: each counts
 * until its size is set to 0, as if none were ever collected. The one that
 * would go past it gets no context, as in Safari. Those that `counts` says no
 * to are left out of it. For after `installPixelCanvas`.
 */
export function limitCanvases(limit: number, counts: (canvas: HTMLCanvasElement) => boolean = () => true) {
  const live = new Set<HTMLCanvasElement>(), context = vi.mocked(HTMLCanvasElement.prototype.getContext).getMockImplementation()!;
  const taken = () => [...live].reduce((bytes, { width, height }) => bytes + width * height * 4, 0);
  const says = { limit, taken, live: () => [...live].filter(({ width }) => width > 0), refused: 0, most: 0 };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement, ...args: unknown[]) {
    if (!live.has(this) && counts(this)) {
      if (taken() + this.width * this.height * 4 > says.limit) {
        says.refused++;
        return null;
      }
      live.add(this);
      says.most = Math.max(says.most, taken());
    }
    return (context as (...args: unknown[]) => unknown).apply(this, args);
  } as typeof HTMLCanvasElement.prototype.getContext);
  return says;
}
