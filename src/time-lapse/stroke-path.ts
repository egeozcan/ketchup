// The way a brush stroke took, so that it can grow on screen as it was drawn.
// Lengths are in pixels of the recorded picture.

import type { SymmetryTransform } from '../engine/symmetry.js';
import type { HistoryEntry } from '../types.js';

/** The most points that are kept of a stroke. */
export const MAX_POINTS = 8192;
/** The most images of itself that symmetry gives a stroke, with itself: a kaleidoscope of 16 slices, each mirrored. */
export const MAX_COPIES = 32;
/** `time` is in these steps, and the rest in half pixels. */
export const TIME_STEP = 4;
/** What a stroke takes in the film, as drawn: not so little that it can't be seen, nor so much that one waits. */
const LEAST_MS = 60, MOST_MS = 4000;
/** A point is kept if it is at least so far from the last, or a share of what paint reaches from there... */
const LEAST_GAP = 2, GAP_OF_REACH = 1 / 8;
/** ...or so much later: an airbrush that is held goes on. */
const GAP_MS = 100;

export interface StrokePath {
  /** Where paint was laid, in the order that it was, how far it reaches from there, and when, in ms since the first. */
  x: Float32Array;
  y: Float32Array;
  reach: Float32Array;
  time: Float32Array;
  /** One of so many points that were far enough apart is kept: a power of two. */
  apart: number;
  /** How much of its reach a dab fills at once, 0 to 100. */
  solid: number;
  /** What the stroke takes in the film, as drawn. */
  ms: number;
  /** Every image of the stroke that symmetry gives, itself first; absent for it alone. */
  symmetry?: readonly SymmetryTransform[];
}

/** How far apart the points of a path are kept that reach so far, at the most: closer than a dab is wide, or nobody would see it grow. */
export const gapOf = (reach: number, apart: number): number => apart * Math.max(LEAST_GAP, reach * GAP_OF_REACH);

/** The path of each stroke in history that was drawn while recording. */
export const strokePaths = new WeakMap<HistoryEntry, StrokePath>();

/** Follows a stroke as it is drawn: a few numbers for each dab, and nothing that the stroke depends on. */
export class StrokeTrace {
  /** See `StrokePath`. */
  solid = 0;
  /** Four numbers for each point: x, y, reach and time. */
  private _points = new Float64Array(4 * 256);
  private _count = 0;
  private _apart = 1;
  /** How many were far enough apart. */
  private _counted = 0;
  /** The last one of those, and the last dab of all. */
  private _from = { x: 0, y: 0, time: 0 };
  private _last = { x: 0, y: 0, reach: 0, time: 0 };

  /** `scaleX` and `scaleY`: how many recorded pixels one of the document's is, a little different where the sides were rounded. */
  constructor(private _scaleX: number, private _scaleY: number) {}

  /** A dab in document pixels, and the time in ms, by any clock. */
  add(x: number, y: number, reach: number, time: number) {
    const last = this._last, from = this._from;
    last.x = x * this._scaleX;
    last.y = y * this._scaleY;
    last.reach = reach * Math.max(this._scaleX, this._scaleY);
    last.time = this._counted === 0 ? time : Math.max(last.time, time);
    if (this._counted > 0) {
      const gap = gapOf(last.reach, 1), dx = last.x - from.x, dy = last.y - from.y;
      if (dx * dx + dy * dy < gap * gap && last.time - from.time < GAP_MS) return;
    }
    from.x = last.x;
    from.y = last.y;
    from.time = last.time;
    if (this._counted++ % this._apart === 0) this._keep();
  }

  private _keep() {
    if (this._count === MAX_POINTS) {
      this._count /= 2;
      this._apart *= 2;
      for (let i = 0; i < this._count; i++) this._points.copyWithin(4 * i, 8 * i, 8 * i + 4);
    } else if (4 * this._count === this._points.length) {
      const longer = new Float64Array(2 * this._points.length);
      longer.set(this._points);
      this._points = longer;
    }
    const { x, y, reach, time } = this._last;
    this._points.set([x, y, reach, time], 4 * this._count++);
  }

  /** The path as the stroke ends, null if it laid no dab. `symmetry` has the images it was given, in document pixels. */
  end(symmetry?: readonly SymmetryTransform[]): StrokePath | null {
    if (this._count === 0) return null;
    const points = this._points, last = this._last, at = 4 * (this._count - 1);
    // Where a broad stroke ends lies in no other point's reach.
    if (last.x !== points[at] || last.y !== points[at + 1] || last.reach !== points[at + 2] || last.time !== points[at + 3]) this._keep();
    const start = this._points[3], sx = this._scaleX, sy = this._scaleY;
    const all = (of: number, value: (n: number) => number) => Float32Array.from({ length: this._count }, (_, i) => value(this._points[4 * i + of]));
    // (Without a -0, which would come back from a file as 0.)
    const inHalves = (n: number) => Math.round(2 * n) / 2 + 0;
    return {
      x: all(0, inHalves), y: all(1, inHalves), reach: all(2, inHalves), time: all(3, time => Math.round((time - start) / TIME_STEP) * TIME_STEP),
      apart: this._apart, solid: Math.round(Math.max(0, Math.min(100, this.solid))),
      ms: Math.round(Math.max(LEAST_MS, Math.min(MOST_MS, last.time - start))),
      ...(symmetry && symmetry.length > 1
        ? { symmetry: symmetry.map(({ a, b, c, d, e, f }) => ({ a, b: b * sy / sx, c: c * sx / sy, d, e: e * sx, f: f * sy })) } : {}),
    };
  }
}
