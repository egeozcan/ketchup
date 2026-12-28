// Gradients: colours that go over into each other along a line, or around its
// beginning. They are worked out in floats, laid over what is there, and only
// then rounded, once, as a canvas stores it.
// (docs/plans/2026-12-27-smudge-liquify-gradients-filters-plan.md, §4.2)

import type { Point } from '../types.js';
import type { Rgb } from '../utils/colour.js';
import type { Mask } from './mask.js';

/**
 * How the way from the beginning to the end is measured: along the line, from
 * its beginning outwards, along it to both sides, or once round its beginning.
 */
export const GRADIENT_KINDS = ['linear', 'radial', 'reflected', 'angle'] as const;
export type GradientKind = (typeof GRADIENT_KINDS)[number];

export interface GradientLine {
  readonly from: Point;
  readonly to: Point;
}

/** Which colour there is at some part of the way, 0 to 1, and how much of it, 0 to 1. */
export interface ColourStop {
  readonly at: number;
  readonly rgb: Rgb;
  readonly alpha: number;
}

/** The steps of the table: more than one can tell, */
const STEPS = 4096;
/** but a hard edge is as wide as one of them, so where there is one they are to be as fine as pixels. */
const MOST_STEPS = 65536;

const TURN = 2 * Math.PI;

/**
 * Where the stops are if each is at least `apart` from the next: as near to
 * where they were as that can be, in the same order, from 0 to 1. A hard edge
 * would have steps otherwise wherever it doesn't run along the pixels.
 */
export function spread(places: readonly number[], apart: number): number[] {
  const n = places.length, gap = Math.min(apart, 1 / Math.max(1, n - 1));
  // Without the gaps, places that come before the last one are drawn together with it at their middle.
  const runs: { sum: number; count: number }[] = [];
  for (const [i, at] of places.entries()) {
    let run = { sum: at - i * gap, count: 1 };
    for (let last; (last = runs.at(-1)) && last.sum / last.count > run.sum / run.count; runs.pop()) {
      run = { sum: run.sum + last.sum, count: run.count + last.count };
    }
    runs.push(run);
  }
  const found = runs.flatMap(({ sum, count }) => Array<number>(count).fill(sum / count)).map((at, i) => at + i * gap);
  // (All of them have room between 0 and 1.)
  return found.map((at, i) => Math.min(1 - (n - 1 - i) * gap, Math.max(i * gap, at)));
}

/** A value for each pixel of the page, evenly spread between 0 and 1 and unlike that of its neighbours (interleaved gradient noise). */
function noiseAt(x: number, y: number): number {
  const along = 0.06711056 * x + 0.00583715 * y, n = 52.9829189 * (along - Math.floor(along));
  // Clear of both ends, so that a whole number stays itself however floats have it.
  return 0.001 + 0.998 * (n - Math.floor(n));
}

/** A gradient as it lies on the page. */
export class Gradient {
  /** Of each step red, green, blue and alpha, 0 to 255, the colours as much as there is of them. */
  private readonly _table: Float64Array;
  /** The sum of the table up to each step, for the mean of a part of it. */
  private readonly _sums: Float64Array | null;
  /** How many steps up to each one go over into another colour. */
  private readonly _uneven: Int32Array;
  /** How many stops up to each. */
  private readonly _passed: Uint8Array;
  private readonly _steps: number;
  /** Whether it ends as it began. */
  private readonly _closes: boolean;

  /** The stops go up, and there is at least one; the line has a length. */
  constructor(readonly kind: GradientKind, readonly line: GradientLine, stops: readonly ColourStop[], opacity = 1) {
    const { from, to } = line, length = Math.hypot(to.x - from.x, to.y - from.y);
    const hasEdge = stops.some(({ at }, i) => i > 0 && at - stops[i - 1].at < 2 / STEPS);
    // Round the middle a pixel is less of the way the farther out it is.
    const wanted = !hasEdge ? 0 : kind === 'angle' ? MOST_STEPS : 2 ** Math.ceil(Math.log2(length));
    const steps = this._steps = Math.max(STEPS, Math.min(MOST_STEPS, wanted));
    const places = spread(stops.map(({ at }) => at), kind === 'angle' ? 1 / steps : 1 / length);
    const colours = stops.map(({ rgb, alpha }) => [...rgb.map(value => value * alpha * opacity), 255 * alpha * opacity]);

    // (One more than there are, so that each has a next.)
    const table = this._table = new Float64Array((steps + 2) * 4), uneven = this._uneven = new Int32Array(steps + 2);
    this._passed = new Uint8Array(steps + 2);
    for (let i = 0, next = 0; i <= steps + 1; i++) {
      const t = Math.min(1, i / steps);
      while (next < places.length && places[next] <= t) next++;
      this._passed[i] = next;
      const a = colours[Math.max(0, next - 1)], b = colours[Math.min(places.length - 1, next)];
      const share = next === 0 || next === places.length ? 0 : (t - places[next - 1]) / (places[next] - places[next - 1]);
      for (let c = 0; c < 4; c++) table[i * 4 + c] = a[c] + (b[c] - a[c]) * share;
      if (i > 0) uneven[i] = uneven[i - 1] + ([0, 1, 2, 3].some(c => table[i * 4 + c] !== table[i * 4 + c - 4]) ? 1 : 0);
    }
    this._closes = [0, 1, 2, 3].every(c => table[c] === table[steps * 4 + c]);
    this._sums = kind === 'angle' ? new Float64Array((steps + 2) * 4) : null;
    if (this._sums) for (let k = 4; k < table.length; k++) this._sums[k] = this._sums[k - 4] + (table[k - 4] + table[k]) / 2;
  }

  /**
   * What there is of it at `n` places `step` apart in a row that begins at
   * (x, y) of the page: into `colours` four numbers for each as the table has
   * them, and into `level` whether it is the same all round there.
   */
  row(x: number, y: number, step: number, n: number, colours: Float64Array, level: Uint8Array) {
    const { from, to } = this.line, dx = to.x - from.x, dy = to.y - from.y, square = dx * dx + dy * dy, ox = x - from.x, oy = y - from.y;
    const { _table: table, _uneven: uneven, _passed: passed, _steps: steps, kind } = this;
    if (kind === 'angle') {
      for (let i = 0; i < n; i++) {
        const px = ox + i * step, turned = Math.atan2(dx * oy - dy * px, dx * px + dy * oy) / TURN, round = turned < 0 ? turned + 1 : turned;
        // The mean over the pixel, which has the jump at the line smooth as well.
        const wide = Math.min(1, step / (TURN * Math.sqrt(px * px + oy * oy)));
        const at = round * steps, beside = wide * steps / 2, before = Math.floor(at - beside), after = Math.floor(at + beside) + 1;
        if (before >= 0 && after <= steps && passed[before] === passed[after]) {
          // Between two stops, as most are: that is what is there in its middle.
          const first = Math.floor(at), share = at - first;
          for (let c = 0, e = first * 4, k = i * 4; c < 4; c++, e++) colours[k + c] = table[e] + (table[e + 4] - table[e]) * share;
          level[i] = uneven[before] === uneven[after] ? 1 : 0;
        } else this._mean(round, wide, i, colours, level);
      }
      return;
    }
    const length = Math.sqrt(square), across = oy * dy / square;
    for (let i = 0; i < n; i++) {
      const px = ox + i * step;
      let t = kind === 'radial' ? Math.sqrt(px * px + oy * oy) / length : px * dx / square + across;
      if (kind === 'reflected') t = Math.abs(t);
      const at = t <= 0 ? 0 : t >= 1 ? steps : t * steps, first = Math.floor(at), share = at - first, k = i * 4;
      for (let c = 0, e = first * 4; c < 4; c++, e++) colours[k + c] = table[e] + (table[e + 4] - table[e]) * share;
      level[i] = t <= 0 || t >= 1 || uneven[first] === uneven[first + 1] ? 1 : 0;
    }
  }

  /** The mean of what it has round a part of the way, over so much of that. */
  private _mean(t: number, wide: number, i: number, colours: Float64Array, level: Uint8Array) {
    const { _table: table, _uneven: uneven, _steps: steps } = this, k = i * 4;
    const from = t - wide / 2, to = t + wide / 2, isRound = from < 0 || to > 1;
    const a = (from < 0 ? from + 1 : from) * steps, b = (to > 1 ? to - 1 : to) * steps, first = Math.floor(a), last = Math.min(steps, Math.floor(b));
    const isLevel = isRound ? this._closes && uneven[steps] === uneven[first] && uneven[Math.ceil(b)] === 0 : uneven[last + 1] === uneven[first];
    level[i] = isLevel ? 1 : 0;
    for (let c = 0; c < 4; c++) {
      if (isLevel) colours[k + c] = table[last * 4 + c];
      else colours[k + c] = (this._sumTo(b, last, c) - this._sumTo(a, first, c) + (isRound ? this._sums![steps * 4 + c] : 0)) / (wide * steps);
    }
  }

  private _sumTo(at: number, step: number, c: number): number {
    const share = at - step, e = step * 4 + c, value = this._table[e];
    return this._sums![e] + share * (value + share / 2 * (this._table[e + 4] - value));
  }
}

/** What limits where a gradient goes, and to what. */
export interface GradientLimits {
  /** How much of it there is where; null for all of it everywhere. */
  selection?: Mask | null;
  /** Coverage stays as it is, and only colours change. */
  alphaLocked?: boolean;
}

/**
 * A piece of the page, whose corner is at (x, y), with a gradient laid over
 * it. A canvas stores colours by their alpha in whole numbers, so those are
 * what is rounded, up or down by the noise, all four of a pixel alike: thus the
 * mean over a few pixels is right to a hundredth of a level, however slowly
 * the colours change, where there would be bands otherwise. A gradient that is
 * the same all round a pixel gets none there.
 */
export function layGradient(was: ImageData, x: number, y: number, gradient: Gradient, { selection = null, alphaLocked = false }: GradientLimits = {}): ImageData {
  const { width: w, height: h } = was, laid = new ImageData(new Uint8ClampedArray(was.data), w, h), { data } = laid;
  const colours = new Float64Array(w * 4), level = new Uint8Array(w);
  for (let row = 0; row < h; row++) {
    const covered = selection?.read(x, y + row, w, 1);
    gradient.row(x + 0.5, y + row + 0.5, 1, w, colours, level);
    for (let i = 0, k = 0, p = row * w * 4; i < w; i++, k += 4, p += 4) {
      const share = covered ? covered[i] / 255 : 1, more = colours[k + 3] * share, below = data[p + 3];
      if (more === 0 || (alphaLocked && below === 0)) continue;
      const rest = 1 - more / 255, kept = below / 255, n = level[i] ? 0.5 : noiseAt(x + i, y + row);
      const alpha = alphaLocked ? below : Math.floor(more + below * rest + n), much = alphaLocked ? kept * share : share;
      for (let c = 0; c < 3; c++) {
        const colour = Math.floor(colours[k + c] * much + data[p + c] * kept * rest + n);
        data[p + c] = alpha === 255 ? colour : alpha === 0 ? 0 : (colour * 255 / alpha + 0.5) | 0;
      }
      data[p + 3] = alpha;
    }
  }
  return laid;
}

/**
 * The gradient alone, for a quick look at it: a picture of `width` × `height`,
 * each of whose pixels is `step` of the page's wide, from (x, y) of that on.
 */
export function gradientPicture(gradient: Gradient, x: number, y: number, width: number, height: number, step: number): ImageData {
  const picture = new ImageData(width, height), { data } = picture, colours = new Float64Array(width * 4), level = new Uint8Array(width);
  for (let row = 0; row < height; row++) {
    gradient.row(x + step / 2, y + (row + 0.5) * step, step, width, colours, level);
    for (let k = 0, p = row * width * 4; k < colours.length; k += 4, p += 4) {
      const alpha = colours[k + 3];
      if (alpha === 0) continue;
      for (let c = 0; c < 3; c++) data[p + c] = (colours[k + c] * 255 / alpha + 0.5) | 0;
      data[p + 3] = (alpha + 0.5) | 0;
    }
  }
  return picture;
}
