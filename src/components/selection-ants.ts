import type { Mask } from '../engine/mask.js';
import { outline, type OutlineView } from '../engine/mask-outline.js';
import { shade } from '../engine/mask-shade.js';
import { asSeen, onPage, sameView, type View } from '../utils/view.js';

/** Between two steps of the dashes, and so the most often the outline is read off. */
const TICK_MS = 125;
/** While the view moves, reading the outline off takes at most one part in this many of the time. */
const DRAW_SHARE = 10;
/** Dashes and gaps of 4 pixels. */
const PERIOD = 8;
/** Black and opaque white, as a word of an ImageData has them on any machine. */
const BLACK = new Uint32Array(new Uint8Array([0, 0, 0, 255]).buffer)[0];
const WHITE = 0xffffffff;
/** What is laid over the part of the drawing that isn't selected, by coverage: a slate that shows on white and on black. */
const SHADES = new Uint32Array(Uint8Array.from({ length: 256 * 4 }, (_, i) => [70, 76, 94, Math.round(0.6 * (255 - (i >> 2)))][i & 3]).buffer);
/** The canvas is put back in squares of this many pixels, only those with outline in them. */
const BLOCK_SHIFT = 7;

/** What brings a picture drawn for one view to where another has it, as a CSS transform; '' for nothing. */
export function moveBetween(from: View, to: View): string {
  if (sameView(from, to)) return '';
  const scale = to.zoom / from.zoom;
  if (from.angle === to.angle && from.mirrored === to.mirrored) {
    return `translate(${to.panX - from.panX * scale}px, ${to.panY - from.panY * scale}px) scale(${scale})`;
  }
  // Out of the one view onto the page and from there into the other.
  const by = (p: { x: number; y: number }) => {
    const { x, y } = asSeen(to, onPage(from, p));
    return { x: x * scale, y: y * scale };
  };
  const x = by({ x: 1, y: 0 }), y = by({ x: 0, y: 1 }), at = by({ x: from.panX, y: from.panY });
  return `matrix(${[x.x, x.y, y.x, y.y, to.panX - at.x, to.panY - at.y].join(', ')})`;
}

export interface AntsHost {
  canvas(): HTMLCanvasElement | null;
  /** What to outline; null for nothing. */
  mask(): Mask | null;
  /** Where the document is in the view now. */
  view(): OutlineView;
  /** Whether the ants march, or stand still: while a stroke needs the time, say. */
  marching(): boolean;
  /** Whether what isn't selected is shaded, in proportion to how little it is. */
  shaded(): boolean;
}

/**
 * Draws the outline of what is selected, and where asked a shading over what
 * isn't, on a canvas of its own, which has a bitmap pixel for each CSS pixel
 * of the view. Between ticks a pan or zoom only moves that canvas (a CSS
 * transform), so a gesture never waits for the outline; the next tick reads
 * it off again. Nothing runs while there is nothing to outline, the page is
 * hidden or, but for that one tick after a change, while the ants stand still.
 */
export class SelectionAnts {
  private _mask: Mask | null = null;
  /** The view the canvas was last drawn for. */
  private _view: OutlineView | null = null;
  private _moved = false;
  private _shaded = false;
  /** How long reading the outline off took the last time, in ms. */
  private _cost = 0;
  private _phase = 0;
  private _image: ImageData | null = null;
  /** Where the outline runs, and how far along the dashes each of its pixels is. */
  private _at: Uint32Array = new Uint32Array(0);
  private _dash: Uint8Array = new Uint8Array(0);
  private _blocks: { x: number; y: number }[] = [];
  private _timer: ReturnType<typeof setTimeout> | undefined;
  private _listening = false;
  private _stillPreferred: MediaQueryList | null = null;

  constructor(private _host: AntsHost) {}

  /** Follows whatever may have changed: the selection at once, the view for now by moving the canvas. */
  update() {
    const canvas = this._host.canvas(), mask = this._host.mask(), view = this._host.view();
    if (!canvas || !mask || view.width < 1 || view.height < 1) {
      this.stop();
      return;
    }
    if (!this._listening) {
      this._listening = true;
      this._stillPreferred ??= typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
      document.addEventListener('visibilitychange', this._resume);
      this._stillPreferred?.addEventListener('change', this._resume);
    }
    canvas.style.display = '';
    const last = this._view;
    // A canvas Lit has made anew has the size of one never drawn on.
    if (mask !== this._mask || this._host.shaded() !== this._shaded || !last || last.width !== view.width || last.height !== view.height
      || canvas.width !== view.width || canvas.height !== view.height) {
      this._mask = mask;
      this._draw(canvas, view);
    } else {
      this._moved = !sameView(last, view);
      canvas.style.transform = moveBetween(last, view);
    }
    this._resume();
  }

  /** Lets go of everything; `update` starts again. */
  stop() {
    clearTimeout(this._timer);
    this._timer = undefined;
    if (this._listening) {
      this._listening = false;
      document.removeEventListener('visibilitychange', this._resume);
      this._stillPreferred?.removeEventListener('change', this._resume);
    }
    const canvas = this._host.canvas();
    if (canvas) canvas.style.display = 'none';
    if (!this._view) return;
    this._mask = this._view = this._image = null;
    this._moved = this._shaded = false;
    this._at = new Uint32Array(0);
    this._dash = new Uint8Array(0);
    this._blocks = [];
    if (canvas) canvas.width = canvas.height = 0;
  }

  /** Whether a tick is due. */
  get ticking(): boolean { return this._timer !== undefined; }

  /** Has a tick follow if there is something for it to do. */
  private _resume = () => {
    if (this._timer !== undefined || !this._listening || document.hidden) return;
    if (this._moved || this._marches()) this._timer = setTimeout(this._tick, this._moved ? Math.max(TICK_MS, this._cost * DRAW_SHARE) : TICK_MS);
  };

  private _marches(): boolean {
    return !this._stillPreferred?.matches && this._at.length > 0 && this._host.marching();
  }

  private _tick = () => {
    this._timer = undefined;
    const canvas = this._host.canvas();
    if (!canvas || !this._view || document.hidden) return;
    if (this._marches()) this._phase = (this._phase + 1) % PERIOD;
    if (this._moved) this._draw(canvas, this._host.view());
    else this._paint(canvas);
    this._resume();
  };

  /** Reads the outline off for this view, and lays the shading if there is to be one. */
  private _draw(canvas: HTMLCanvasElement, view: OutlineView) {
    const { width, height } = view, started = performance.now();
    const old = this._image, wasShaded = this._shaded;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    } else if (old) {
      const ctx = canvas.getContext('2d')!;
      if (wasShaded) ctx.clearRect(0, 0, width, height);
      else for (const { x, y } of this._blocks) ctx.clearRect(x, y, 1 << BLOCK_SHIFT, 1 << BLOCK_SHIFT);
    }
    if (old?.width === width && old.height === height) {
      const pixels = new Uint32Array(old.data.buffer);
      if (wasShaded) pixels.fill(0);
      else for (const at of this._at) pixels[at] = 0;
    } else {
      this._image = new ImageData(width, height);
    }
    canvas.style.transform = '';
    this._view = { ...view };
    this._moved = false;
    this._follow(outline(this._mask!, view), width, height);
    this._shaded = this._host.shaded();
    if (this._shaded) shade(this._mask!, view, new Uint32Array(this._image!.data.buffer), SHADES);
    this._paint(canvas, this._shaded);
    this._cost = performance.now() - started;
  }

  /**
   * Puts the outline's pixels in an order that runs along it, and the dashes
   * on them by that. (By a fixed pattern of stripes, as is often done, a whole
   * stretch along the stripes would be white at once: nothing, on white paper.)
   */
  private _follow(found: Uint32Array, width: number, height: number) {
    const pixels = new Uint32Array(this._image!.data.buffer);
    const across = (width >> BLOCK_SHIFT) + 1;
    const blocks = new Uint8Array(across * ((height >> BLOCK_SHIFT) + 1));
    // Straight on if it can, else to a side before a corner. (At the view's
    // edges it may go on at the other end: one more place to break a dash.)
    const ways = [1, width, -1, -width, width + 1, width - 1, -width - 1, -width + 1];
    const UNSEEN = 1, SEEN = 2;
    this._at = new Uint32Array(found.length);
    this._dash = new Uint8Array(found.length);
    for (const at of found) pixels[at] = UNSEEN;
    let n = 0;
    for (let i = 0, y = 0, row = 0; i < found.length; i++) {
      // They come row by row, so x and y are followed without dividing for each.
      while (found[i] >= row + width) {
        row += width;
        y++;
      }
      const x = found[i] - row;
      blocks[(y >> BLOCK_SHIFT) * across + (x >> BLOCK_SHIFT)] = 1;
      let at: number | undefined = pixels[found[i]] === UNSEEN ? found[i] : undefined;
      for (let along = x + y, way = 1; at !== undefined; along++) {
        const here: number = at;
        pixels[here] = SEEN;
        this._at[n] = here;
        this._dash[n++] = along % PERIOD;
        if (pixels[here + way] !== UNSEEN) way = ways.find(w => pixels[here + w] === UNSEEN) ?? 0;
        at = way ? here + way : undefined;
      }
    }
    this._blocks = [];
    blocks.forEach((used, i) => {
      if (used) this._blocks.push({ x: (i % across) << BLOCK_SHIFT, y: Math.floor(i / across) << BLOCK_SHIFT });
    });
  }

  /** Colours the outline's pixels for the dashes' present step, and puts those back or `all`. */
  private _paint(canvas: HTMLCanvasElement, all = false) {
    const image = this._image!, pixels = new Uint32Array(image.data.buffer);
    const { _at: at, _dash: dash } = this;
    const colours = Uint32Array.from({ length: PERIOD }, (_, i) => (i + PERIOD - this._phase) % PERIOD < PERIOD / 2 ? BLACK : WHITE);
    for (let i = 0; i < at.length; i++) pixels[at[i]] = colours[dash[i]];
    const ctx = canvas.getContext('2d')!;
    if (all) ctx.putImageData(image, 0, 0);
    else for (const { x, y } of this._blocks) ctx.putImageData(image, 0, 0, x, y, 1 << BLOCK_SHIFT, 1 << BLOCK_SHIFT);
  }
}
