// The recorded picture and what a step changed of it. A patch is a box, which
// of its pixels are others now, and what they are: each value is foretold from
// the pixels left, above and above left in the picture itself, and only the
// difference is kept, in steps that leave it within two levels of 255. Whoever
// records and whoever plays foretell from the same picture, so errors never
// add up. All of it is whole numbers, the same on every device.
//
// What is written here has to be readable for good (`frame.ts`).

import { PixelDecodeError } from '../utils/canvas-helpers.js';
import type { PixelRect } from '../utils/image-diff.js';
import { VarintReader, VarintWriter } from './varints.js';

/** Pixels in RGBA, not premultiplied. */
export interface Picture {
  width: number;
  height: number;
  data: Uint8ClampedArray<ArrayBuffer>;
}

/** The sides of the largest picture that is recorded: what a video has. */
const SHORT_SIDE = 1080;
export const LONG_SIDE = 1920;

/** By how much a page would have to be enlarged, or reduced, to be as large as a video. */
const videoScale = (width: number, height: number): number => Math.min(SHORT_SIDE / Math.min(width, height), LONG_SIDE / Math.max(width, height));

/** How much a page is reduced as it is recorded: until it is no larger than a video, if it is. */
export const recordingScale = (width: number, height: number): number => Math.min(1, videoScale(width, height));

/** How large a page is recorded. */
export function recordingSize(width: number, height: number): { width: number; height: number } {
  const scale = recordingScale(width, height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** How many times as large a picture can be shown with its pixels as they are: once, unless it has at most half the sides of the largest. */
export const enlargement = ({ width, height }: Pick<Picture, 'width' | 'height'>): number => Math.max(1, Math.floor(videoScale(width, height)));

export function newPicture(width: number, height: number): Picture {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

/** The pixels of a part of a picture, and those of a part put back. */
export function crop({ data, width }: Picture, { x, y, w, h }: PixelRect): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(w * h * 4);
  for (let row = 0; row < h; row++) {
    const at = ((y + row) * width + x) * 4;
    pixels.set(data.subarray(at, at + 4 * w), row * w * 4);
  }
  return pixels;
}

export function paste({ data, width }: Picture, { x, y, w, h }: PixelRect, pixels: Uint8ClampedArray) {
  for (let row = 0; row < h; row++) data.set(pixels.subarray(row * w * 4, (row + 1) * w * 4), ((y + row) * width + x) * 4);
}

export interface Patch extends PixelRect {
  /** How many pixels of the box are others now. */
  count: number;
  /** How many that follow each other stay, how many then are others, and so on, row by row: varints. */
  runs: Uint8Array;
  /** Differences, a byte each: for each pixel that is another G, then for each R−G, then B−G, then alpha if any is not as foretold. */
  values: Uint8Array;
  hasAlpha: boolean;
  /** The differences are not in steps but to the bit. */
  isExact: boolean;
}

export type Coding =
  /** The pixels that are more than the tolerance off. */
  | 'changed'
  /** All of them. */
  | 'whole'
  /** All of them, to the bit: of a picture that was recorded, not one of a canvas. */
  | 'exact';

/** A patch, and of one of what changed the values that it wrote over, for `putBack`. */
export interface Encoded {
  patch: Patch;
  before: Uint8ClampedArray | null;
}

/** The furthest a recorded value is off. */
const TOLERANCE = 2;
const STEP = 2 * TOLERANCE + 1;
/** The value foretold for the first pixel of all. */
const FIRST = 255;
/** How many pixels are worked through between pauses: about a millisecond. */
const PIXELS_AT_ONCE = 1 << 16;

/** Those of a row of pixels whose alpha is as foretold. */
const NO_DIFFERENCES = new Uint8Array(LONG_SIDE);

/** Differences from -255 to 255 in steps. */
const IN_STEPS = Int8Array.from({ length: 511 }, (_, i) => Math.round((i - 255) / STEP));

/** What continues the row, the column, or the slope of the two (the predictor of JPEG-LS). */
function foretell(left: number, up: number, corner: number): number {
  if (left < up) return corner >= up ? left : corner <= left ? up : left + up - corner;
  return corner >= left ? up : corner <= up ? left : left + up - corner;
}

// The two loops that all recording and playing comes down to: one channel of
// `n` pixels next to each other, the first of them (x, y), whose value is at
// `at` in the picture. `green` is where the differences of G are, less which
// the others' are kept; -1 for G itself and for alpha.

/** Turns the picture into what whoever plays it will have, and keeps the differences; 0 if there are none. */
function codeChannel(
  data: Uint8ClampedArray, row: number, x: number, y: number, at: number, n: number, isExact: boolean, differences: Uint8Array, to: number, green: number,
  pixels: Uint8ClampedArray, from: number, alpha: number, before: Uint8ClampedArray | null, beforeAt: number,
): number {
  const isBelow = y > 0;
  let any = 0;
  let left = x > 0 ? data[at - 4] : isBelow ? data[at - row] : FIRST;
  let corner = x > 0 && isBelow ? data[at - row - 4] : left;
  for (let k = 0; k < n; k++, at += 4, from += 4, alpha += 4) {
    const up = isBelow ? data[at - row] : left, foretold = foretell(left, up, corner);
    // Of a pixel that is see-through the colour that a canvas gives it doesn't count. (In a recorded picture it may have one, and what comes after is foretold from that.)
    let difference = (pixels[alpha] === 0 && !isExact ? 0 : pixels[from]) - foretold;
    if (!isExact) difference = IN_STEPS[difference + 255];
    any |= difference;
    if (before) before[beforeAt + 4 * k] = data[at];
    data[at] = foretold + (isExact ? difference : difference * STEP);
    differences[to + k] = green < 0 ? difference : difference - differences[green + k];
    left = data[at];
    corner = up;
  }
  return any;
}

function playChannel(data: Uint8ClampedArray, row: number, x: number, y: number, at: number, n: number, isExact: boolean, differences: Uint8Array, from: number, green: number) {
  const isBelow = y > 0;
  let left = x > 0 ? data[at - 4] : isBelow ? data[at - row] : FIRST;
  let corner = x > 0 && isBelow ? data[at - row - 4] : left;
  for (let k = 0; k < n; k++, at += 4) {
    const up = isBelow ? data[at - row] : left, foretold = foretell(left, up, corner);
    const difference = (green < 0 ? differences[from + k] : differences[from + k] + differences[green + k]) << 24 >> 24;
    data[at] = isExact ? foretold + difference & 255 : foretold + difference * STEP;
    left = data[at];
    corner = up;
  }
}

/** Which pixels of `rect` are more than the tolerance off in `last`, and the box that they are in; null for none. */
function* findChanged(last: Picture, rect: PixelRect, pixels: Uint8ClampedArray): Generator<void, { box: PixelRect; count: number; isOther: Uint8Array } | null> {
  const { data, width } = last, { x, y, w, h } = rect, isOther = new Uint8Array(w * h);
  let left = w, right = -1, top = h, bottom = -1, count = 0;
  for (let j = 0, i = 0; j < h; j++) {
    let o = ((y + j) * width + x) * 4;
    for (let k = 0; k < w; k++, i++, o += 4) {
      const p = i * 4, a = pixels[p + 3], shows = a === 0 ? 0 : 1;
      if (Math.abs(pixels[p] * shows - data[o]) <= TOLERANCE && Math.abs(pixels[p + 1] * shows - data[o + 1]) <= TOLERANCE
        && Math.abs(pixels[p + 2] * shows - data[o + 2]) <= TOLERANCE && Math.abs(a - data[o + 3]) <= TOLERANCE) continue;
      isOther[i] = 1;
      count++;
      if (k < left) left = k;
      if (k > right) right = k;
      if (top === h) top = j;
      bottom = j;
    }
    if (isPauseAfter(j, w)) yield;
  }
  return count ? { box: { x: x + left, y: y + top, w: right - left + 1, h: bottom - top + 1 }, count, isOther } : null;
}

/** Whether as many pixels as are worked through at once are done with row `j` of a box `w` wide. */
const isPauseAfter = (j: number, w: number): boolean => (j + 1) * w % PIXELS_AT_ONCE < w;

/**
 * What `pixels`, the new ones of `rect`, change of `last`, which becomes what
 * whoever plays the patch will have; null for nothing.
 */
export function* encodePatch(last: Picture, rect: PixelRect, pixels: Uint8ClampedArray, coding: Coding): Generator<void, Encoded | null> {
  const changed = coding === 'changed' ? yield* findChanged(last, rect, pixels) : null;
  if (coding === 'changed' && !changed) return null;
  const { data, width } = last, box = changed?.box ?? rect, count = changed?.count ?? rect.w * rect.h, isExact = coding === 'exact';
  const values = new Uint8Array(4 * count), before = changed && new Uint8ClampedArray(4 * count);
  const runs = new VarintWriter(), left = box.x - rect.x;
  let run = 0, inOthers = false, done = 0, alpha = 0;
  for (let j = 0; j < box.h; j++) {
    const y = box.y + j, start = (y - rect.y) * rect.w + left;
    for (let k = 0; k < box.w;) {
      let n = box.w - k;
      if (changed) {
        const { isOther } = changed, first = isOther[start + k];
        for (n = 1; k + n < box.w && isOther[start + k + n] === first;) n++;
      }
      const areOthers = !changed || changed.isOther[start + k] === 1;
      if (areOthers !== inOthers) {
        runs.add(run);
        run = 0;
        inOthers = areOthers;
      }
      run += n;
      if (areOthers) {
        const x = box.x + k, at = (y * width + x) * 4, from = (start + k) * 4;
        codeChannel(data, 4 * width, x, y, at + 1, n, isExact, values, done, -1, pixels, from + 1, from + 3, before, 4 * done + 1);
        codeChannel(data, 4 * width, x, y, at, n, isExact, values, count + done, done, pixels, from, from + 3, before, 4 * done);
        codeChannel(data, 4 * width, x, y, at + 2, n, isExact, values, 2 * count + done, done, pixels, from + 2, from + 3, before, 4 * done + 2);
        alpha |= codeChannel(data, 4 * width, x, y, at + 3, n, isExact, values, 3 * count + done, -1, pixels, from + 3, from + 3, before, 4 * done + 3);
        done += n;
      }
      k += n;
    }
    if (isPauseAfter(j, box.w)) yield;
  }
  runs.add(run);
  const hasAlpha = alpha !== 0;
  return { patch: { ...box, count, runs: runs.bytes, values: values.subarray(0, (hasAlpha ? 4 : 3) * count), hasAlpha, isExact }, before };
}

/** Goes through the pixels that a patch changes, some next to each other at a time: `n` from (x, y) on, with `done` before them. */
class Spans {
  x = 0;
  y = 0;
  n = 0;
  done = 0;
  private _runs: VarintReader;
  /** Where in the box it is, row by row, and how many more after this stay or are others. */
  private _at = 0;
  private _left = 0;
  private _areOthers = true;

  constructor(private _patch: Pick<Patch, 'x' | 'y' | 'w' | 'h' | 'runs'>) {
    this._runs = new VarintReader(_patch.runs);
  }

  /** False at the end. The runs have to add up, as `countOthers` finds out. */
  next(): boolean {
    const { x, y, w, h } = this._patch;
    this.done += this.n;
    this._at += this.n;
    while (this._left === 0) {
      if (this._at === w * h) return false;
      this._left = this._runs.next();
      this._areOthers = !this._areOthers;
      if (!this._areOthers) {
        this._at += this._left;
        this._left = 0;
      }
    }
    const column = this._at % w;
    this.x = x + column;
    this.y = y + (this._at - column) / w;
    this.n = Math.min(this._left, w - column);
    this._left -= this.n;
    return true;
  }
}

/** How many pixels the runs of a box of `area` pixels change; a PixelDecodeError if they don't add up to it. */
export function countOthers(runs: Uint8Array, area: number): number {
  const reader = new VarintReader(runs);
  let at = 0, count = 0;
  for (let areOthers = false; reader.at < runs.length; areOthers = !areOthers) {
    const run = reader.next();
    at += run;
    if (areOthers) count += run;
  }
  if (at !== area) throw new PixelDecodeError('Recorded frame has runs that don\u2019t add up');
  return count;
}

/** Changes the picture as the patch says. */
export function* applyPatch({ data, width }: Picture, patch: Patch): Generator<void, void> {
  const { count, values, hasAlpha, isExact } = patch, spans = new Spans(patch);
  for (let pauseAt = PIXELS_AT_ONCE; spans.next();) {
    const { x, y, n, done } = spans, at = (y * width + x) * 4;
    playChannel(data, 4 * width, x, y, at + 1, n, isExact, values, done, -1);
    playChannel(data, 4 * width, x, y, at, n, isExact, values, count + done, done);
    playChannel(data, 4 * width, x, y, at + 2, n, isExact, values, 2 * count + done, done);
    playChannel(data, 4 * width, x, y, at + 3, n, isExact, hasAlpha ? values : NO_DIFFERENCES, hasAlpha ? 3 * count + done : 0, -1);
    if (done >= pauseAt) {
      pauseAt += PIXELS_AT_ONCE;
      yield;
    }
  }
}

/** Gives the picture back what coding the patch wrote over. */
export function putBack({ data, width }: Picture, patch: Patch, before: Uint8ClampedArray) {
  for (const spans = new Spans(patch); spans.next();) {
    const { x, y, n, done } = spans;
    data.set(before.subarray(4 * done, 4 * (done + n)), (y * width + x) * 4);
  }
}
