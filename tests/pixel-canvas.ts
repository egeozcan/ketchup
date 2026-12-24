import { vi } from 'vitest';

/** A 2D context with real RGBA pixels: put/get, clearRect, and drawImage of another such canvas at a whole-pixel offset. */
class PixelContext {
  private _data = new Uint8ClampedArray(0);
  private _w = -1;
  private _h = -1;
  private _stack: { e: number; f: number; scaled: boolean; alpha: number }[] = [];
  private _e = 0;
  private _f = 0;
  private _scaled = false;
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
    const dst = this.pixels();
    for (let row = 0; row < sh; row++) {
      for (let col = 0; col < sw; col++) {
        const x = dx + col, y = dy + row;
        if (x < 0 || y < 0 || x >= this._w || y >= this._h) continue;
        const s = (row * sw + col) * 4, d = (y * this._w + x) * 4;
        const a = (img.data[s + 3] / 255) * this.globalAlpha;
        if (a === 0) continue;
        const da = dst[d + 3] / 255;
        const oa = a + da * (1 - a);
        for (let c = 0; c < 3; c++) {
          dst[d + c] = Math.round((img.data[s + c] * a + dst[d + c] * da * (1 - a)) / oa);
        }
        dst[d + 3] = Math.round(oa * 255);
      }
    }
  }
  save() { this._stack.push({ e: this._e, f: this._f, scaled: this._scaled, alpha: this.globalAlpha }); }
  restore() {
    const s = this._stack.pop();
    if (s) ({ e: this._e, f: this._f, scaled: this._scaled, alpha: this.globalAlpha } = s);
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
  transform() { this._scaled = true; }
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
