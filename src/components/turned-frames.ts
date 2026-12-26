// src/components/turned-frames.ts
//
// At an angle a whole frame takes the CPU up to twenty times as long as an
// upright one, so there only what is another by now is drawn anew.

import { intersectRect, joined, type PixelRect } from '../utils/image-diff.js';
import { boxInView, type View } from '../utils/view.js';
import type { Point } from '../types.js';

/** Something that isn't on its layer yet, as the display shows it; boxes are in document pixels. */
export interface UnderWay {
  /** The same object for as long as it is the same thing. */
  what: object;
  /** Where it is. */
  at: readonly PixelRect[];
  /** Where its layer lacks something for as long as it is there. */
  from?: readonly PixelRect[];
  /** Where it has changed since it was last asked for, if that is less than where it was and where it is. */
  fresh?: readonly PixelRect[];
}

/** What a frame shows. */
export interface Frame {
  view: View;
  /** Of the view, in CSS pixels. */
  size: { width: number; height: number };
  /** Of the display, in its own. */
  bitmap: { width: number; height: number };
  /** All else that it shows, but for the pixels of layers and what is under way. */
  key: string;
  /** The revisions of the drawing's layers; null where it shows the picture of a stack. */
  revisions: readonly string[] | null;
  underWay: UnderWay | null;
}

/** What is left to draw of a frame, in the display's own pixels. */
export interface Parts {
  /** The view to draw it in: up to half a pixel from the frame's own, so that it goes on from what is there. */
  view: View;
  /** How far what is there goes along first. */
  by: Point;
  /** What is drawn then: whole pixels, apart from each other or not. */
  clip: readonly PixelRect[];
}

/** So much of the view may parts take; beyond that all of it is hardly slower, and as it should be. */
const LARGEST_SHARE = 0.6;
/** Pixels of the display beside a change that smoothing may have it reach. */
const REACH = 2;
/** So long nothing has to have been pressed before a whole frame evens out what the parts have rounded otherwise. */
const REST_MS = 300;

const NOTHING: readonly PixelRect[] = [];
const areaOf = (rects: readonly PixelRect[]) => rects.reduce((sum, { w, h }) => sum + w * h, 0);

/** Where what is under way shows otherwise than in the frame before: where it was and where it is, with what its layer lacks if it comes or goes. */
function changesOf(before: UnderWay | null, now: UnderWay | null): readonly PixelRect[] {
  if (before && now && before.what === now.what) return now.fresh ?? [...before.at, ...now.at];
  return [before, now].flatMap(part => (part ? [...part.at, ...(part.from ?? NOTHING)] : NOTHING));
}

export class TurnedFrames {
  private _last: Frame | null = null;
  private _timer: ReturnType<typeof setTimeout> | null = null;

  /** `again` draws a frame, `held` says whether anything is pressed. */
  constructor(private _again: () => void, private _held: () => boolean) {}

  /** The display shows something else now, or nothing: the next frame is a whole one. */
  forget() {
    this._last = null;
    if (this._timer !== null) clearTimeout(this._timer);
    this._timer = null;
  }

  /**
   * What is to be drawn for the display to go from the frame it shows to
   * `now`; null for all of it. `changed` says where the pixels of the drawing
   * have changed since the frame `before`, for the view it is to be drawn in;
   * null: anywhere.
   */
  next(now: Frame, changed: (view: View, before: Frame) => readonly PixelRect[] | null): Parts | null {
    const before = this._last;
    this.forget();
    this._last = now;
    const parts = before && this._partsOf(before, now, changed);
    if (!parts) return null;
    this._last = { ...now, view: parts.view };
    this._evenOut();
    return parts;
  }

  private _partsOf(before: Frame, now: Frame, changed: Parameters<TurnedFrames['next']>[1]): Parts | null {
    const { view, size, bitmap: { width, height } } = now, was = before.view;
    if (before.key !== now.key || was.zoom !== view.zoom || was.angle !== view.angle || was.mirrored !== view.mirrored) return null;
    if (before.bitmap.width !== width || before.bitmap.height !== height || before.size.width !== size.width || before.size.height !== size.height) return null;
    const across = width / size.width, down = height / size.height;
    // By whole pixels of the display; what is left of it goes into the next move.
    const x = Math.round((view.panX - was.panX) * across), y = Math.round((view.panY - was.panY) * down);
    const shown = { ...view, panX: was.panX + x / across, panY: was.panY + y / down };
    const pixels = changed(shown, before);
    if (!pixels) return null;
    const all = { x: 0, y: 0, w: width, h: height };
    const bare = [
      ...(x ? [{ x: x > 0 ? 0 : width + x, y: 0, w: Math.abs(x), h: height }] : NOTHING),
      ...(y ? [{ x: 0, y: y > 0 ? 0 : height + y, w: width, h: Math.abs(y) }] : NOTHING),
    ];
    const redrawn = [...pixels, ...changesOf(before.underWay, now.underWay)].map(rect => {
      // Between two pixels of the page the browser mixes them.
      const lies = boxInView(shown, { x: rect.x - 1, y: rect.y - 1, w: rect.w + 2, h: rect.h + 2 });
      const left = Math.floor(lies.x * across) - REACH, top = Math.floor(lies.y * down) - REACH;
      return { x: left, y: top, w: Math.ceil((lies.x + lies.w) * across) + REACH - left, h: Math.ceil((lies.y + lies.h) * down) + REACH - top };
    });
    const clip = joined([...bare, ...redrawn].map(rect => intersectRect(rect, all)).filter(rect => rect !== null));
    return areaOf(clip) > LARGEST_SHARE * width * height ? null : { view: shown, by: { x, y }, clip };
  }

  private _evenOut() {
    this._timer = setTimeout(() => {
      this._timer = null;
      if (this._held()) {
        this._evenOut();
        return;
      }
      this.forget();
      this._again();
    }, REST_MS);
  }
}

/** Has what `ctx` draws of a frame be only its parts, and what goes along do so. To be restored. */
export function beginParts(ctx: CanvasRenderingContext2D, { by, clip }: Parts) {
  const base = ctx.getTransform();
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (by.x || by.y) ctx.drawImage(ctx.canvas, by.x, by.y);
  ctx.beginPath();
  for (const { x, y, w, h } of clip) ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.setTransform(base);
}
