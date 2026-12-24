import { vi } from 'vitest';

/** How much of the source and of the destination there is in the result, by the alphas of both. */
const COMPOSITES: Record<string, (a: number, da: number) => [number, number]> = {
  'source-over': a => [1, 1 - a],
  'source-atop': (a, da) => [da, 1 - a],
  'source-in': (a, da) => [da, 0],
  'destination-over': (a, da) => [1 - da, 1],
  'destination-in': a => [0, a],
  'destination-out': a => [0, 1 - a],
  copy: () => [1, 0],
};

/** Left, top, right, bottom. */
type Box = [number, number, number, number];
const EVERYWHERE: Box = [-Infinity, -Infinity, Infinity, Infinity];

/**
 * A 2D context with real RGBA pixels: put/get, clearRect, fillRect of a hex
 * colour, clips to a rectangle, and drawImage of another such canvas, all at
 * whole-pixel offsets.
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
  getImageData(x: number, y: number, w: number, h: number): ImageData {
    const src = this.pixels();
    const out = new ImageData(w, h);
    for (let row = 0; row < h; row++) {
      for (let col = 0; col < w; col++) {
        const sx = x + col, sy = y + row;
        if (sx < 0 || sy < 0 || sx >= this._w || sy >= this._h) continue;
        const s = (sy * this._w + sx) * 4, d = (row * w + col) * 4;
        out.data.set(src.subarray(s, s + 4), d);
      }
    }
    return out;
  }
  putImageData(img: ImageData, dx: number, dy: number) {
    const dst = this.pixels();
    for (let row = 0; row < img.height; row++) {
      for (let col = 0; col < img.width; col++) {
        const x = dx + col, y = dy + row;
        if (x < 0 || y < 0 || x >= this._w || y >= this._h) continue;
        const s = (row * img.width + col) * 4;
        dst.set(img.data.subarray(s, s + 4), (y * this._w + x) * 4);
      }
    }
  }
  clearRect(x: number, y: number, w: number, h: number) {
    const dst = this.pixels();
    for (let row = Math.max(0, y); row < Math.min(this._h, y + h); row++) {
      for (let col = Math.max(0, x); col < Math.min(this._w, x + w); col++) dst.fill(0, (row * this._w + col) * 4, (row * this._w + col) * 4 + 4);
    }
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
    const img = from.getImageData(sx, sy, sw, sh);
    this._lay(dx, dy, sw, sh, i => img.data.subarray(i * 4, i * 4 + 4));
  }
  fillRect(x: number, y: number, w: number, h: number) {
    const hex = typeof this.fillStyle === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(this.fillStyle) ? this.fillStyle.slice(1) : null;
    x += this._e;
    y += this._f;
    if (!hex || this._scaled || ![x, y, w, h].every(Number.isInteger)) return;
    const rgb = hex.length === 3 ? [...hex].map(c => c + c) : [hex.slice(0, 2), hex.slice(2, 4), hex.slice(4)];
    const colour = Uint8ClampedArray.from([...rgb.map(c => parseInt(c, 16)), 255]);
    this._lay(x, y, w, h, () => colour);
  }
  /** Lays pixels, given by their index in a box at (left, top), with the present operation and alpha. */
  private _lay(left: number, top: number, w: number, h: number, pixel: (i: number) => Uint8ClampedArray) {
    const share = COMPOSITES[this.globalCompositeOperation];
    if (!share) return;
    const dst = this.pixels();
    // Those that take the destination away where there is no source go over all of the canvas.
    const wide = ['destination-in', 'source-in', 'copy'].includes(this.globalCompositeOperation);
    const [cx0, cy0, cx1, cy1] = this._clip;
    const x0 = Math.max(0, cx0, wide ? 0 : left), x1 = Math.min(this._w, cx1, wide ? this._w : left + w);
    const y0 = Math.max(0, cy0, wide ? 0 : top), y1 = Math.min(this._h, cy1, wide ? this._h : top + h);
    const none = new Uint8ClampedArray(4);
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const inside = x >= left && x < left + w && y >= top && y < top + h;
        const src = inside ? pixel((y - top) * w + x - left) : none, d = (y * this._w + x) * 4;
        const a = (src[3] / 255) * this.globalAlpha, da = dst[d + 3] / 255;
        const [fs, fd] = share(a, da);
        const s = a * fs, t = da * fd, oa = s + t;
        if (t === da && s === 0) continue;
        for (let c = 0; c < 3; c++) dst[d + c] = oa ? Math.round((src[c] * s + dst[d + c] * t) / oa) : 0;
        dst[d + 3] = Math.round(oa * 255);
      }
    }
  }
  beginPath() { this._path = EVERYWHERE; }
  rect(x: number, y: number, w: number, h: number) { this._path = [x + this._e, y + this._f, x + w + this._e, y + h + this._f]; }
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
  measureText() { return { width: 0 }; }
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
