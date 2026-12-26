// A frame of a film partly done: strokes grow along the way they took, and
// anything else dissolves in.
//
// A frame says what each pixel was and is. Each point of a stroke's path that
// a pixel is in reach of adds something to it, more the nearer it is. With all
// that comes to over the whole path, and what has come together so far, the
// pixel is as far from what it was to what it is as paint would have built up:
// at once for a hard brush, slowly at the rim of a soft one. All of it is
// basic arithmetic, the same on every device.

import type { SymmetryTransform } from '../engine/symmetry.js';
import type { PixelRect } from '../utils/image-diff.js';
import { paste, type Picture } from './picture-codec.js';
import { gapOf, type StrokePath } from './stroke-path.js';

/**
 * How often a pixel may be in reach of a point in all strokes of a frame: 0.2 s
 * of work. A stroke has a few million of these. A broad one in a kaleidoscope
 * of many slices can have more, and then fewer of its points count.
 */
const MOST_WORK = 1e8;
/** From there on fewer points are no less work, as each has to reach further. */
const FEWEST = 16;
/** How much is done between pauses, about two milliseconds' of each: pixels that a point reaches, and pixels that are looked at or laid. */
const WORK_AT_ONCE = 1 << 19, PIXELS_AT_ONCE = 1 << 17;

const ITSELF: readonly SymmetryTransform[] = [{ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }];

/** A stroke as it grows. */
interface Growth {
  path: StrokePath;
  images: readonly SymmetryTransform[];
  /** One of so many points of the path counts, and its last. */
  every: number;
  /** When it begins and ends, as a share of the frame's time. */
  start: number;
  end: number;
  /** Which point is the next to come in. */
  next: number;
}

/** A part of a box: from (left, top) up to but not (right, bottom). */
interface Part {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const NOTHING: Readonly<Part> = { left: Infinity, top: Infinity, right: 0, bottom: 0 };

const area = ({ left, top, right, bottom }: Part): number => (right > left ? (right - left) * (bottom - top) : 0);

/** How far around a point its paint counts: until it meets the next one's, or dots would run ahead of a thin line. */
export function radiusOf(reach: number, apart: number): number {
  const gap = gapOf(reach, apart);
  return Math.max(reach + gap / 2, gap + 1) + 0.5;
}

/** What a frame changes of a page, between two opaque pictures of it: both of `box` alone, row by row. */
export interface Change {
  box: PixelRect;
  from: Uint8ClampedArray;
  to: Uint8ClampedArray;
}

export class Reveal {
  /** What comes to each pixel of the box over the whole path, and what has so far. */
  private _all: Float32Array;
  private _soFar: Float32Array;
  /** Which stroke a pixel comes with where there are several: the last that reaches it, or -1. */
  private _owners: Int32Array | null;
  private _growths: Growth[];
  /** Pixels that change though no stroke reaches them, the box they are in, and when they begin to. */
  private _others = new Uint32Array(0);
  private _othersBox: Part = { ...NOTHING };
  private _othersStart = 0;
  private _share = 0;

  /** `ms`: what the frame takes, as drawn. The page has to be as it was before. */
  constructor(private _page: Picture, private _change: Change, strokes: readonly StrokePath[], ms: number) {
    const { w, h } = _change.box, drawn = strokes.reduce((sum, stroke) => sum + stroke.ms, 0), all = Math.max(ms, drawn, 1);
    this._all = new Float32Array(w * h);
    this._soFar = new Float32Array(w * h);
    this._owners = strokes.length > 1 ? new Int32Array(w * h).fill(-1) : null;
    let every = 1;
    while (every < FEWEST && this._workOf(strokes, every) > MOST_WORK) every *= 2;
    let start = 0;
    this._growths = strokes.map((path): Growth => {
      const growth = { path, images: path.symmetry ?? ITSELF, every, start: start / all, end: (start + path.ms) / all, next: 0 };
      start += path.ms;
      return growth;
    });
    // More than even that would hold everything up: it all dissolves.
    if (this._workOf(strokes, every) > MOST_WORK) this._growths = [];
    // Where there is more in the frame than strokes, that comes after them.
    else if (ms > drawn) this._othersStart = drawn / all;
  }

  private _workOf(strokes: readonly StrokePath[], every: number): number {
    const { w, h } = this._change.box;
    return strokes.reduce((sum, { reach, apart, symmetry }) => {
      let work = 0;
      for (let i = 0; i < reach.length; i += every) work += Math.min(w * h, (2 * radiusOf(reach[i], apart * every)) ** 2);
      return sum + work * (symmetry?.length ?? 1);
    }, 0);
  }

  /** Has to be done once, before `show`. */
  * prepare(): Generator<void, void> {
    for (const [i, growth] of this._growths.entries()) {
      while (growth.next < growth.path.x.length) yield* this._add(i, this._all, Infinity, true);
      growth.next = 0;
    }
    const { box: { w, h }, from, to } = this._change, all = this._all, others = new Uint32Array(w * h), box = this._othersBox;
    let count = 0;
    for (let y = 0, i = 0; y < h; y++) {
      for (let x = 0; x < w; x++, i++) {
        if (all[i] > 0) continue;
        const at = 4 * i;
        if (from[at] === to[at] && from[at + 1] === to[at + 1] && from[at + 2] === to[at + 2]) continue;
        others[count++] = i;
        if (x < box.left) box.left = x;
        if (x >= box.right) box.right = x + 1;
        if (y < box.top) box.top = y;
        box.bottom = y + 1;
      }
      if (i % PIXELS_AT_ONCE < w) yield;
    }
    this._others = others.slice(0, count);
  }

  /** Has the page as it is after that share of the frame's time, and says which part of the box is another now. */
  * show(share: number): Generator<void, PixelRect | null> {
    const { box, from } = this._change, changed: Part = { ...NOTHING };
    if (share < this._share) {
      this._soFar.fill(0);
      for (const growth of this._growths) growth.next = 0;
      paste(this._page, box, from);
      join(changed, { left: 0, top: 0, right: box.w, bottom: box.h });
    }
    this._share = share;
    for (const [i, { path: { time, solid }, start, end }] of this._growths.entries()) {
      if (share <= start) break;
      const parts = yield* this._add(i, this._soFar, Math.min(1, (share - start) / (end - start)) * time[time.length - 1], false);
      for (const part of parts) {
        if (area(part) === 0) continue;
        yield* this._mix(part, i, 2 - solid / 50);
        join(changed, part);
      }
    }
    if (this._others.length > 0 && share > this._othersStart) {
      yield* this._dissolve((share - this._othersStart) / (1 - this._othersStart));
      join(changed, this._othersBox);
    }
    return area(changed) > 0 ? { x: box.x + changed.left, y: box.y + changed.top, w: changed.right - changed.left, h: changed.bottom - changed.top } : null;
  }

  /**
   * Adds what a stroke's next points give the pixels around them, up to those
   * laid at `until`, and says where, for each image of the stroke. If it
   * `takes` pixels they are its own from then on; else only those get anything
   * that are. The order is the same whenever it stops, and so are the sums.
   */
  private * _add(stroke: number, sums: Float32Array, until: number, takes: boolean): Generator<void, Part[]> {
    const growth = this._growths[stroke], { path: { x, y, reach, time, apart }, images, every } = growth, last = x.length - 1;
    const parts = images.map((): Part => ({ ...NOTHING })), { box } = this._change, owners = this._owners;
    for (let work = 0; growth.next <= last && time[growth.next] <= until;) {
      const i = growth.next, radius = radiusOf(reach[i], apart * every), share = 1 / (radius * radius);
      for (const [k, { a, b, c, d, e, f }] of images.entries()) {
        const cx = a * x[i] + c * y[i] + e - box.x - 0.5, cy = b * x[i] + d * y[i] + f - box.y - 0.5, part = parts[k];
        const top = Math.max(0, Math.ceil(cy - radius)), bottom = Math.min(box.h, Math.floor(cy + radius) + 1);
        for (let row = top; row < bottom; row++) {
          const dy = row - cy, half = Math.sqrt(Math.max(0, radius * radius - dy * dy));
          const left = Math.max(0, Math.ceil(cx - half)), right = Math.min(box.w, Math.floor(cx + half) + 1);
          if (left >= right) continue;
          if (left < part.left) part.left = left;
          if (right > part.right) part.right = right;
          if (row < part.top) part.top = row;
          if (row >= part.bottom) part.bottom = row + 1;
          work += right - left;
          for (let column = left, at = row * box.w + left; column < right; column++, at++) {
            const dx = column - cx, near = 1 - (dx * dx + dy * dy) * share;
            if (near <= 0) continue;
            if (owners && owners[at] !== stroke) {
              if (!takes) continue;
              owners[at] = stroke;
              sums[at] = 0;
            }
            sums[at] += near * near;
          }
        }
        if (work > WORK_AT_ONCE) {
          work = 0;
          yield;
        }
      }
      growth.next = i < last ? Math.min(i + every, last) : last + 1;
    }
    return parts;
  }

  /** Lays a stroke's own pixels in a part as far from what they were to what they are as what has come together there says. `soft`: how much that has to be before it shows as much. */
  private * _mix({ left, top, right, bottom }: Part, stroke: number, soft: number): Generator<void, void> {
    const { w } = this._change.box, all = this._all, soFar = this._soFar, owners = this._owners;
    for (let row = top, work = 0; row < bottom; row++) {
      for (let column = left, i = row * w + left; column < right; column++, i++) {
        const n = soFar[i], N = all[i];
        if (n > 0 && (!owners || owners[i] === stroke)) this._lay(i, column, row, n * (N + soft) / (N * (n + soft)));
      }
      work += right - left;
      if (work > PIXELS_AT_ONCE) {
        work = 0;
        yield;
      }
    }
  }

  private * _dissolve(share: number): Generator<void, void> {
    const { w } = this._change.box, others = this._others;
    for (let k = 0; k < others.length; k++) {
      const i = others[k], column = i % w;
      this._lay(i, column, (i - column) / w, share);
      if (k % PIXELS_AT_ONCE === PIXELS_AT_ONCE - 1) yield;
    }
  }

  /** Lays the `i`-th pixel of the box that far between what it was and what it is. */
  private _lay(i: number, column: number, row: number, share: number) {
    const { box, from, to } = this._change, { data, width } = this._page, at = ((box.y + row) * width + box.x + column) * 4, o = 4 * i;
    data[at] = from[o] + (to[o] - from[o]) * share;
    data[at + 1] = from[o + 1] + (to[o + 1] - from[o + 1]) * share;
    data[at + 2] = from[o + 2] + (to[o + 2] - from[o + 2]) * share;
  }
}

function join(part: Part, other: Part) {
  part.left = Math.min(part.left, other.left);
  part.top = Math.min(part.top, other.top);
  part.right = Math.max(part.right, other.right);
  part.bottom = Math.max(part.bottom, other.bottom);
}
