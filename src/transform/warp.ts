import type { Point } from '../types.js';
import { contextOf } from '../utils/canvas-helpers.js';
import { canWarpOnGpu, releaseGpuSource, warpPerspectiveGpu } from './perspective-gl.js';
import { boundsOf, warpPerspective } from './transform-math.js';
import type { TransformRect } from './transform-types.js';

/**
 * The most pixels a preview warp computes, at rest and while a handle is being
 * dragged (on the GPU or the CPU). Larger warps are previewed at reduced
 * resolution: at rest, only past 4096² (about the most iOS Safari allows a
 * canvas); while dragging, sooner, to keep frames fast. Commit always warps at
 * full resolution.
 */
const WARP_PREVIEW_PIXELS = 4096 * 4096;
const WARP_DRAG_PIXELS = 384 * 384;
const WARP_GPU_DRAG_PIXELS = 2048 * 2048;

export interface WarpedImage {
  /** Exact requested document bounds, before rounding to the scaled pixel grid. */
  coverage: TransformRect;
  key: string; canvas: HTMLCanvasElement; x: number; y: number; w: number; h: number; scale: number;
}

type Corners = [Point, Point, Point, Point];

const release = (warped: WarpedImage | null) => {
  if (warped) warped.canvas.width = warped.canvas.height = 0;
};

/**
 * An image in perspective, its corners on any four points of the document,
 * kept between composites: warping maps every pixel, and pan, zoom, hover and
 * stroke frames composite without moving the corners. Those, with the image,
 * fully determine every pixel, so any region of a warp is reused as long as it
 * covers what is needed. Full-resolution warps (what commit, autosave and,
 * below WARP_PREVIEW_PIXELS, the preview use) and reduced ones (drafts) are
 * kept apart, so neither evicts the other: commit draws from the warp the
 * preview showed, and repeated autosaves of a drafted float don't redo either.
 */
export class Warp {
  private _full: WarpedImage | null = null;
  private _draft: WarpedImage | null = null;
  private _refinement: { key: string; canvas: HTMLCanvasElement; tasks: MessageChannel } | null = null;
  private _cpuDraftPixels = WARP_DRAG_PIXELS;

  /** `ready` is called when a preview that was drafted meanwhile is there in full. */
  constructor(readonly image: ImageData, private _ready: () => void) {}

  /** Most pixels a preview may compute right now (see WARP_PREVIEW_PIXELS). */
  budget(dragging: boolean): number {
    if (!dragging) return WARP_PREVIEW_PIXELS;
    return canWarpOnGpu(this.image) ? WARP_GPU_DRAG_PIXELS : this._cpuDraftPixels;
  }

  /** Draws the image with its corners on `corners`, what of it `get` gives. */
  draw(ctx: CanvasRenderingContext2D, corners: Corners, clip: TransformRect | null, maxPixels: number) {
    const warp = this.get(corners, clip, maxPixels);
    if (!warp) return;
    if (warp.scale === 1) {
      ctx.drawImage(warp.canvas, warp.x, warp.y);
      return;
    }
    // Scaled back up, a reduced-resolution warp's edge pixels reach past the quad's bounds.
    const b = boundsOf(corners);
    ctx.save();
    ctx.beginPath();
    ctx.rect(b.x, b.y, b.w, b.h);
    ctx.clip();
    ctx.drawImage(warp.canvas, warp.x, warp.y, warp.w, warp.h);
    ctx.restore();
  }

  /**
   * The warped image on a canvas, with the document rectangle it covers: at
   * least the part of the warp inside `clip` (all of it if null), at full
   * resolution unless that would take more than `maxPixels`.
   */
  get(dstCorners: Corners, clip: TransformRect | null, maxPixels: number): WarpedImage | null {
    let { x, y, w, h } = boundsOf(dstCorners);
    if (clip) {
      const right = Math.min(x + w, clip.x + clip.w), bottom = Math.min(y + h, clip.y + clip.h);
      x = Math.max(x, clip.x);
      y = Math.max(y, clip.y);
      w = right - x;
      h = bottom - y;
    }
    if (w <= 0 || h <= 0) return null;
    // A reduced-resolution warp is the same warp of a quad scaled down, drawn
    // scaled back up. Rounding it out to whole pixels can take it past the
    // budget, so it shrinks until it fits.
    let scale = Math.min(1, Math.sqrt(maxPixels / (w * h)));
    let sx: number, sy: number, sw: number, sh: number;
    for (;;) {
      sx = Math.floor(x * scale);
      sy = Math.floor(y * scale);
      sw = Math.ceil((x + w) * scale) - sx;
      sh = Math.ceil((y + h) * scale) - sy;
      if (sw * sh <= maxPixels) break;
      scale *= Math.sqrt(maxPixels / (sw * sh));
    }
    const key = dstCorners.map(c => `${c.x},${c.y}`).join(';');
    const coverage = { x, y, w, h };
    for (const cache of [this._full, this._draft]) {
      if (!cache || cache.key !== key || cache.scale < scale) continue;
      // Dividing scaled dimensions back to document space can undershoot
      // by a fraction of a pixel and restart a completed CPU refinement.
      const area = cache.coverage;
      if (area.x <= x && area.y <= y && area.x + area.w >= x + w && area.y + area.h >= y + h) return cache;
    }
    if (maxPixels === WARP_PREVIEW_PIXELS && sw * sh > this._cpuDraftPixels && !canWarpOnGpu(this.image)) {
      if (this._refinement?.key !== key) {
        this.cancelRefinement();
        const canvas = document.createElement('canvas');
        canvas.width = sw;
        canvas.height = sh;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const corners = dstCorners.map(c => ({ x: c.x * scale, y: c.y * scale })) as Corners;
          const tasks = new MessageChannel();
          let row = 0;
          tasks.port1.onmessage = () => {
            if (!this._refinement || this._refinement.canvas !== canvas) return;
            const height = Math.min(sh - row, Math.max(1, Math.floor(64 * 1024 / sw)));
            ctx.putImageData(warpPerspective(this.image, corners, {
              x: sx, y: sy + row, w: sw, h: height,
            }), 0, row);
            row += height;
            if (row < sh) {
              tasks.port2.postMessage(null);
            } else {
              tasks.port1.close();
              tasks.port2.close();
              this._refinement = null;
              const finished = { key, canvas, coverage, scale, x: sx / scale, y: sy / scale, w: sw / scale, h: sh / scale };
              release(this._draft);
              this._draft = null;
              if (scale === 1) {
                release(this._full);
                this._full = finished;
              } else this._draft = finished;
              this._ready();
            }
          };
          this._refinement = { key, canvas, tasks };
          tasks.port2.postMessage(null);
        }
      }
      return this.get(dstCorners, clip, this._cpuDraftPixels);
    }
    const cache = scale === 1 ? this._full : this._draft;
    const scaled = scale === 1
      ? dstCorners
      : dstCorners.map(c => ({ x: c.x * scale, y: c.y * scale })) as Corners;
    // Reuse the canvas; its backing store is reallocated only on a size change.
    const canvas = cache?.canvas ?? document.createElement('canvas');
    if (canvas.width !== sw || canvas.height !== sh) {
      canvas.width = sw;
      canvas.height = sh;
    }
    const ctx = contextOf(canvas);
    const region = { x: sx, y: sy, w: sw, h: sh };
    if (!warpPerspectiveGpu(this.image, scaled, region, ctx)) {
      const start = performance.now();
      ctx.putImageData(warpPerspective(this.image, scaled, region), 0, 0);
      const elapsed = performance.now() - start;
      if (maxPixels <= WARP_DRAG_PIXELS && elapsed > 10) {
        this._cpuDraftPixels = Math.max(64 * 64, Math.floor(sw * sh * 8 / elapsed));
      }
    }
    const warp = { key, canvas, coverage, x: sx / scale, y: sy / scale, w: sw / scale, h: sh / scale, scale };
    if (scale === 1) {
      this._full = warp;
      // A draft is no longer needed once this covers all of it, as when a drag ends.
      const draft = this._draft, { coverage: area } = draft ?? warp;
      if (draft?.key === key && warp.x <= area.x && warp.y <= area.y
        && warp.x + warp.w >= area.x + area.w && warp.y + warp.h >= area.y + area.h) {
        release(draft);
        this._draft = null;
      }
    } else {
      this._draft = warp;
    }
    return warp;
  }

  /** Leaves off making a preview in full. */
  cancelRefinement() {
    if (!this._refinement) return;
    this._refinement.tasks.port1.close();
    this._refinement.tasks.port2.close();
    this._refinement.canvas.width = this._refinement.canvas.height = 0;
    this._refinement = null;
  }

  dispose() {
    this.cancelRefinement();
    // Release the backing stores now rather than whenever this is collected.
    release(this._full);
    release(this._draft);
    this._full = this._draft = null;
    releaseGpuSource(this.image);
  }
}
