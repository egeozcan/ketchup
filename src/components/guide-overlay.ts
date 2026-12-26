import { guideLines, type Guide, type GuideLine } from '../engine/guides.js';
import { sizeViewCanvas, viewBackingSize } from '../utils/view-canvas.js';
import { sameView, toDocument, toView, type View } from '../utils/view.js';
import { moveBetween } from './selection-ants.js';
import type { SymmetryView } from './symmetry-overlay.js';

/** Two lines beside each other are at least so far apart, in CSS pixels. */
const APART = 24;
/** So long the view has to rest before the lines are drawn for where it is. */
const REST_MS = 120;
/**
 * While it is zoomed or turned, drawing them takes at most one part in this
 * many of the time, and is at least so many milliseconds apart: what the
 * browser does for it later, on its own, is the greater part and can't be
 * measured (up to 17 ms, with as many lines as there can be).
 */
const DRAW_SHARE = 10;
const APART_MS = 125;
/** In a pan they are drawn anew once a strip as wide as this share of the view has none. */
const BARE_SHARE = 1 / 4;
/** A frame at the usual 60 a second. */
const FRAME_MS = 1000 / 60;

/**
 * Lays guide lines given in document pixels: blue over a light one three times
 * as wide, which shows on any ground. They are unbroken, as symmetry's are
 * dashed. `density` is how many pixels the canvas has for each of `ctx`'s.
 */
export function drawGuideLines(ctx: CanvasRenderingContext2D, lines: readonly GuideLine[], view: View, density: number) {
  // One that lies level or upright is put on whole pixels, or of two beside each other one would come out sharp and one blurred.
  const width = Math.max(1, Math.round(density)), half = width % 2 / 2, whole = (n: number) => (Math.round(n * density - half) + half) / density;
  ctx.save();
  ctx.beginPath();
  for (const line of lines) {
    const [p, q] = line.map(end => toView(view, end)), upright = Math.abs(p.x - q.x) < 1e-6, level = Math.abs(p.y - q.y) < 1e-6;
    ctx.moveTo(upright ? whole(p.x) : p.x, level ? whole(p.y) : p.y);
    ctx.lineTo(upright ? whole(p.x) : q.x, level ? whole(p.y) : q.y);
  }
  ctx.lineWidth = (3 * width) / density;
  ctx.strokeStyle = 'rgba(255,255,255,0.5)';
  ctx.stroke();
  ctx.lineWidth = width / density;
  ctx.strokeStyle = 'rgba(52,104,224,0.9)';
  ctx.stroke();
  ctx.restore();
}

export interface GuideOverlayHost {
  /** The canvas they have to themselves; null while there is none. */
  canvas(): HTMLCanvasElement | null;
  /** Those to show; null for none. */
  guide(): Guide | null;
  view(): SymmetryView;
  /** Device pixels per CSS pixel. */
  density(): number;
  /** Whether they may show now: a tool that has to do with them, and nothing else on the canvas. */
  available(): boolean;
  /** Whether they go on beyond the page to their points, which are being moved. */
  beyond(): boolean;
}

/**
 * The guides' lines. They are on a canvas of their own, so that nothing that
 * is drawn over the page has them drawn again: only other settings do, and
 * another view, once it rests. Until then the canvas is moved with the page
 * by a CSS transform, as the ants' is.
 */
export class GuideOverlay {
  /** How often the lines were drawn. */
  drawings = 0;
  /** What the canvas shows, and for which view; null for nothing. */
  private _drawn: { key: string; view: SymmetryView } | null = null;
  /** For how long the last drawing kept the browser, and when it was. */
  private _took = 0;
  private _drawnAt = -Infinity;
  private _frame = 0;
  private _timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private _host: GuideOverlayHost) {}

  /** Follows whatever may have changed. */
  update() {
    const canvas = this._host.canvas(), guide = this._host.guide(), view = this._host.view();
    if (!canvas || !guide || view.width < 1 || view.height < 1) {
      this.stop();
      return;
    }
    const shows = this._host.available();
    canvas.style.display = shows ? '' : 'none';
    clearTimeout(this._timer);
    if (!shows) return;
    const key = this._key(guide, view), last = this._drawn;
    // A canvas that Lit has made anew has nothing on it.
    if (!last || last.key !== key || canvas.style.width !== `${view.width}px`) {
      // Settings that follow a pointer change more often than the screen does.
      if (!this._frame) this._draw(canvas, guide, view, key);
      return;
    }
    canvas.style.transform = moveBetween(last.view, view);
    if (sameView(last.view, view)) return;
    if (this._isDue(last.view, view)) this._draw(canvas, guide, view, key);
    else this._timer = setTimeout(() => this._drawNow(), REST_MS);
  }

  /** Lets go of everything; `update` starts again. */
  stop() {
    clearTimeout(this._timer);
    if (this._frame) cancelAnimationFrame(this._frame);
    this._frame = 0;
    this._drawn = null;
  }

  private _key(guide: Guide, { width, height, docWidth, docHeight }: SymmetryView): string {
    return JSON.stringify([guide, width, height, docWidth, docHeight, this._host.density(), this._host.beyond()]);
  }

  /** Whether they are worth drawing before the view rests. */
  private _isDue(from: View, to: SymmetryView): boolean {
    if (this._frame) return false;
    if (from.zoom === to.zoom && from.angle === to.angle && from.mirrored === to.mirrored) {
      return Math.abs(to.panX - from.panX) > to.width * BARE_SHARE || Math.abs(to.panY - from.panY) > to.height * BARE_SHARE;
    }
    return performance.now() - this._drawnAt >= Math.max(APART_MS, DRAW_SHARE * this._took);
  }

  private _drawNow() {
    const canvas = this._host.canvas(), guide = this._host.guide(), view = this._host.view();
    if (canvas && guide && this._host.available()) this._draw(canvas, guide, view, this._key(guide, view));
  }

  private _draw(canvas: HTMLCanvasElement, guide: Guide, view: SymmetryView, key: string) {
    const begun = performance.now(), { width, height, docWidth, docHeight, zoom } = view, density = this._host.density(), size = viewBackingSize(width, height, density);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    if (canvas.width !== size.width || canvas.height !== size.height || canvas.style.width !== `${width}px` || canvas.style.height !== `${height}px`) {
      sizeViewCanvas(canvas, width, height, density);
    } else {
      ctx.clearRect(0, 0, width, height);
    }
    const seen = [[0, 0], [width, 0], [width, height], [0, height]].map(([x, y]) => toDocument(view, { x, y }));
    const lines = guideLines(guide, { page: { width: docWidth, height: docHeight }, seen, scale: zoom, apart: APART, beyond: this._host.beyond() });
    drawGuideLines(ctx, lines, view, canvas.width / width);
    canvas.style.transform = '';
    this._drawn = { key, view };
    this.drawings++;
    this._drawnAt = performance.now();
    this._took = this._drawnAt - begun;
    this._frame ||= requestAnimationFrame(now => {
      this._frame = 0;
      // The browser may have painted them only after this returned.
      this._took = Math.max(this._took, now - this._drawnAt - FRAME_MS);
      // What has changed since.
      this.update();
    });
  }
}
