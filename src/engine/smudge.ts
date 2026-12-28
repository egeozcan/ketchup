// Pulls paint along: what a tip carries, and what it leaves where it goes.
// (docs/plans/2026-12-27-smudge-liquify-gradients-filters-plan.md, §2.2)

import { getDefaultDescriptor } from './brush-presets.js';
import { createOffscreenCanvas, drawImageSafe, get2dContext } from './canvas-pool.js';
import type { Mask, MaskTile } from './mask.js';
import { applyTransform, multiply, turn, type Linear, type SymmetryTransform } from './symmetry.js';
import { TIP_VARIANT_COUNTS, generateFanTip, generateSplatterTip, tipFootprint, tipGenerators } from './tip-generators.js';
import { resolveTipForStroke } from './tip-images.js';
import type { BrushDescriptor, TipDescriptor } from './types.js';
import { FULL, WORK_TILE, WORK_TILE_SHIFT, type WorkTile, type WorkTiles } from './work-tiles.js';
import type { DabSurface } from './stamp-stroke.js';

/** Dabs come once every so much of the size, or single ones would show as rings, but no closer than a pixel. */
const SPACING = 1 / 32;
/**
 * An edge that a tip carries is laid by each of its dabs, on lines as far apart
 * as they come, and would show as bands. So on its way from one to the next it
 * lays what it carries in between as well: every pixel, but in so many parts at
 * the most.
 */
const PARTS = 4;
/** The size at which a tip alone lays all of it in one part, as each takes time. With many copies it is a smaller one. */
const IN_ONE_PART = 800;
/**
 * How uneven the way from dab to dab is, by its mean, from this size on. What
 * is left of such bands there, and what tips pick up again of their own, would
 * show far more with even steps. Smaller tips go by whole pixels, which makes
 * theirs uneven anyway.
 */
const UNEVEN = 0.5, UNEVEN_FROM = 64;
/** The golden ratio, whose multiples, without their whole parts, spread evenly and never come back to where they were. */
const GOLDEN = (Math.sqrt(5) - 1) / 2;
/** Over so much of its size a tip lays what its coverage says, however many dabs that is. */
const LAID_OVER = 1 / 8;
/** Makes the strengths one uses of a range in which paint would hardly be carried until near its end. */
const STRENGTH_CURVE = 1.5;
/** In so many steps it is known how much a tip lays of what it carries. */
const LEVELS = 4096;
/** So many pixels are laid between two looks at the time. */
const PIXELS_AT_ONCE = 65536;

const WITHIN = WORK_TILE - 1;

/** How much a tip covers of each pixel, 0 to 1, in a square about its middle, which lies where four pixels meet. */
export interface Cover {
  /** An even number. */
  readonly side: number;
  readonly of: Float32Array;
}

/** The shape of what smudges. */
export interface SmudgeTip {
  /** Whether it looks the same however it is turned or mirrored. */
  readonly round: boolean;
  /** It turned and mirrored. */
  cover(by: Linear): Cover;
}

const UPRIGHT: Linear = { a: 1, b: 0, c: 0, d: 1 };

/** A round tip of any size and a softness of 0 to 1, in plain numbers, so that its four quarters are alike to the bit. */
export function roundTip(size: number, softness: number): SmudgeTip {
  const radius = size / 2, falloff = Math.max(1, softness * radius);
  // (An edge is a pixel wide at the least, half of that beyond the radius.)
  const outer = radius + Math.max(0, 1 - softness * radius) / 2, inner = outer - falloff;
  const half = Math.ceil(outer), side = 2 * half, of = new Float32Array(side * side);
  for (let y = 0; y < half; y++) {
    for (let x = 0; x < half; x++) {
      const at = (Math.hypot(half - x - 0.5, half - y - 0.5) - inner) / falloff;
      if (at >= 1) continue;
      const covered = at <= 0 ? 1 : 0.5 + 0.5 * Math.cos(Math.PI * at), right = side - 1 - x, below = side - 1 - y;
      of[y * side + x] = of[y * side + right] = of[below * side + x] = of[below * side + right] = covered;
    }
  }
  const cover = { side, of };
  return { round: true, cover: () => cover };
}

/** A brush's tip, turned as that is before it has a way to follow. One whose image isn't there is round. */
export function brushTip(descriptor: TipDescriptor, size: number, softness: number): SmudgeTip {
  const tip = resolveTipForStroke(descriptor);
  if (tip.shape === 'round') return roundTip(size, softness);
  const { w, h } = tipFootprint(size, tip), diameter = Math.max(2, Math.ceil(size)), hardness = 1 - softness;
  const make = TIP_VARIANT_COUNTS[tip.shape] ? (tip.shape === 'fan' ? generateFanTip : generateSplatterTip) : tipGenerators[tip.shape];
  const image = make(diameter, hardness, tip, 0);
  // (Its corners, wherever they come to lie, and what smoothing adds.)
  const half = Math.ceil(Math.hypot(w, h) / 2) + 1, side = 2 * half;
  return {
    round: false,
    cover: by => {
      const canvas = createOffscreenCanvas(side, side), ctx = get2dContext(canvas, { willReadFrequently: true });
      const { a, b, c, d } = multiply(by, turn(tip.angle));
      ctx.setTransform(a, b, c, d, half, half);
      drawImageSafe(ctx, image, -w / 2, -h / 2, w, h);
      const { data } = ctx.getImageData(0, 0, side, side);
      return { side, of: Float32Array.from({ length: side * side }, (_, i) => data[i * 4 + 3] / 255) };
    },
  };
}

/** Whether a turn or mirror image takes pixels to pixels: a quarter turn, say, or left and right changing places. */
const isExact = ({ a, b, c, d }: Linear) => [a, b, c, d].every(n => n === 0 || Math.abs(n) === 1);

/** What a stroke that smudges is to the engine: a brush with nothing of its own, whose pressure counts (so none is a lift). */
export function smudgeBrush(size: number, softness: number, tip: TipDescriptor): BrushDescriptor {
  return {
    ...getDefaultDescriptor(), size, hardness: 1 - softness, opacity: 1, flow: 1, spacing: SPACING, tip: resolveTipForStroke(tip),
    pressureSize: false, pressureOpacity: true, pressureCurve: 'linear',
  };
}

/** `cover` under such a map. */
function moved({ side, of }: Cover, { a, b, c, d }: Linear): Cover {
  const half = side / 2, out = new Float32Array(side * side);
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      // The other way: a turn's inverse is the map with rows and columns changed over.
      const px = x + 0.5 - half, py = y + 0.5 - half;
      out[y * side + x] = of[Math.floor(b * px + d * py + half) * side + Math.floor(a * px + c * py + half)];
    }
  }
  return { side, of: out };
}

/** What a tip lays of what it carries, for each pixel, and between which pixels of each row there is any. */
interface Weights {
  side: number;
  /** For a way as long as the spacing, in `LEVELS`; `_laidAfter` has what each of them comes to for another. */
  of: Uint16Array;
  /** For each row its first pixel, and the one after its last. */
  spans: Int32Array;
}

function weightsOf({ side, of }: Cover, exponent: number): Weights {
  const weights = new Uint16Array(of.length), spans = new Int32Array(2 * side);
  for (let y = 0; y < side; y++) {
    let from = side, to = 0;
    for (let x = 0, i = y * side; x < side; x++, i++) {
      const covered = of[i];
      if (covered === 0) continue;
      weights[i] = Math.round(LEVELS * (covered >= 1 ? 1 : 1 - (1 - covered) ** exponent));
      if (from === side) from = x;
      to = x + 1;
    }
    spans[2 * y] = Math.min(from, to);
    spans[2 * y + 1] = to;
  }
  return { side, of: weights, spans };
}

interface Copy {
  transform: SymmetryTransform;
  /** Whether it is laid pixel for pixel as the stroke itself, by `transform`. */
  exact: boolean;
  weights: Weights;
  /** What the tip carries: premultiplied, as in the tiles, but real numbers. */
  carried: Float32Array;
  /** What it takes at one step for each part of that. */
  taken: Float32Array | null;
}

/** One of them where it is laid, with what `_laidAfter` has for its way there. */
interface Tip {
  copy: Copy;
  middle: Middle;
  laid: Float32Array;
}

export interface SmudgeOptions {
  tip: SmudgeTip;
  /** In document px, which gives how far apart dabs come. */
  size: number;
  /** 0 to 1. */
  strength: number;
  /** The colour that there is on the finger as it begins, #rrggbb, or null for what lies under it. */
  finger?: string | null;
  /** The drawing as it is seen, for paint to be picked up from in place of the layer. */
  seen?: WorkTiles | null;
  /** Lays only where this has coverage. (How much of it stays is settled as bytes are made of the tiles.) */
  mask?: Mask | null;
  alphaLocked?: boolean;
}

/** A place in whole document px. */
interface Middle { x: number; y: number }

/**
 * The transforms, with the middle they turn and mirror about moved by less than
 * a pixel, so that those that can take pixels to pixels do, and to those of
 * each other.
 */
function onPixels(transforms: readonly SymmetryTransform[]): SymmetryTransform[] {
  const others = transforms.slice(1), about = others.find(({ a, b, c, d }) => a * d - b * c > 0);
  if (!others.length) return [...transforms];
  // Twice the middle: of a turn it is the point that stays where it is, and halfway to its image one on a mirror's line.
  let x: number, y: number;
  if (about) {
    const { a, b, c, d, e, f } = about, det = (1 - a) * (1 - d) - b * c;
    x = 2 * ((1 - d) * e + c * f) / det;
    y = 2 * (b * e + (1 - a) * f) / det;
  } else ({ e: x, f: y } = others[0]);
  let toX = Math.round(x), toY = Math.round(y);
  // A quarter turn takes pixels to pixels only about a place where four meet, or the middle of one.
  if (others.some(t => isExact(t) && t.a === 0) && (toX - toY) % 2) toY += y > toY ? 1 : -1;
  return transforms.map((t, i) => (i === 0 || !isExact(t) ? t : {
    ...t, e: (toX - t.a * toX - t.c * toY) / 2, f: (toY - t.b * toX - t.d * toY) / 2,
  }));
}

/**
 * Smudges what is on the tiles it is given, dab by dab. What its symmetry
 * copies do at one step they do at once: each takes from the pixels as they
 * were before it, and where several lay something it is the mean of that, or
 * the second of two that meet at a mirror's line would pick up what the first
 * has only just left there, and the sides would differ.
 */
export class SmudgeSurface implements DabSurface {
  readonly reach: number;
  /** With a mask, whether anything was laid where that has coverage; null while there was nothing to lay. */
  landed: boolean | null = null;
  /** Whether it has gone anywhere, so that there would be a smear if there were anything to smear. */
  hasMoved = false;
  private _copies: Copy[] = [];
  /** Where they were laid last. */
  private _at: readonly Middle[] = [];
  /** What `_laidAfter` has made. */
  private _tables = new Map<number, Float32Array>();
  /** In how many parts it lays a step at the most, by now. */
  private _parts = PARTS;
  /** From one dab to the next in the mean, in document px. */
  private readonly _spacing: number;
  private readonly _strength: number;
  private readonly _finger: readonly number[] | null;
  private readonly _seen: WorkTiles | null;
  private readonly _mask: Mask | null;
  private readonly _alphaLocked: boolean;
  /** For each pixel of a tile's row that several tips may lay something in: what they carry by how much they lay, the sum of that, and the most. */
  private _sums = new Float64Array(4 * WORK_TILE);
  private _laid = new Float64Array(WORK_TILE);
  private _most = new Float64Array(WORK_TILE);

  constructor(readonly tiles: WorkTiles, private _options: SmudgeOptions) {
    const { size, tip, strength, finger, seen, mask, alphaLocked } = _options;
    this._spacing = Math.max(1, size * SPACING);
    this.reach = tip.cover(UPRIGHT).side / 2;
    this._strength = strength;
    this._finger = finger ? [1, 3, 5].map(at => parseInt(finger.slice(at, at + 2), 16) * 257).concat(FULL) : null;
    this._seen = seen ?? null;
    this._mask = mask && !mask.everything ? mask : null;
    this._alphaLocked = alphaLocked === true;
  }

  spacingAfter(dab: number): number {
    return this._options.size < UNEVEN_FROM ? this._spacing : this._spacing * (1 + UNEVEN * (((dab + 1) * GOLDEN) % 1 - 0.5));
  }

  /**
   * To stay with the pointer comes before the smoothest smear: where the hand
   * is too quick for the machine, a step has fewer parts until it isn't. (That
   * it is a slice or two behind is hardly seen, as when the first tiles are
   * read, and with one part more a step takes three times as long at the most.)
   */
  paced(slices: number) {
    if (slices > 3) this._parts = Math.max(1, this._parts >> 1);
    else if (slices < 1 / 3) this._parts = Math.min(PARTS, this._parts + 1);
  }

  begin(transforms: readonly SymmetryTransform[]) {
    const { tip, size } = this._options, exponent = this._spacing / (size * LAID_OVER);
    const own = tip.cover(UPRIGHT), weights = weightsOf(own, exponent);
    this._copies = onPixels(transforms.length ? transforms : [{ ...UPRIGHT, e: 0, f: 0 }]).map((transform, i) => ({
      transform,
      exact: isExact(transform),
      weights: i === 0 || tip.round ? weights : weightsOf(isExact(transform) ? moved(own, transform) : tip.cover(transform), exponent),
      carried: new Float32Array(own.side * own.side * 4),
      taken: null,
    }));
  }

  /** Where the tips come to lie, that of the stroke itself first, with the pointer here. */
  middles(x: number, y: number): Middle[] {
    const own = { x: Math.round(x), y: Math.round(y) };
    return this._copies.map(({ transform, exact }) => {
      const at = exact ? applyTransform(transform, own.x, own.y) : applyTransform(transform, x, y);
      return { x: Math.round(at.x), y: Math.round(at.y) };
    });
  }

  /** Lays one step, which goes to all of these at once. It may take long, so whoever drives it can stop in between. */
  *lay(middles: readonly Middle[], pressure: number, isFirst: boolean): Generator<void> {
    const copies = this._copies;
    if (isFirst) {
      for (const [i, copy] of copies.entries()) {
        this._fill(copy, middles[i]);
        yield;
      }
      this._at = middles;
      // (What is only just picked up is already there.)
      if (this._finger) yield* this._layAll(middles, copies.map(() => this._laidAfter(this._spacing)));
      return;
    }
    this.hasMoved = true;
    const from = this._at, ways = middles.map(({ x, y }, i) => ({ x: x - from[i].x, y: y - from[i].y }));
    this._at = middles;
    const longest = Math.max(1, ...ways.map(({ x, y }) => Math.max(Math.abs(x), Math.abs(y))));
    const parts = Math.max(1, Math.min(longest, this._parts, Math.round(IN_ONE_PART / (this._options.size * copies.length))));
    const takes = (1 - this._strength * Math.max(0, Math.min(1, pressure))) ** STRENGTH_CURVE;
    // All take from what is there before the step, but what they take comes to
    // them bit by bit, or in between they would lay it behind where it was.
    // (In one part, a tip alone takes as it lays, which is quicker.)
    const taking = this._groups(middles).filter(group => parts > 1 || !this._isAlone(group)).flat();
    for (const i of taking) {
      this._take(copies[i], middles[i], takes / parts, parts > 1);
      yield;
    }
    for (let part = 1, last = from; part <= parts; part++) {
      if (parts > 1) {
        for (const i of taking) {
          this._addTaken(copies[i]);
          yield;
        }
      }
      // (Cut off, not rounded, so that a mirror image is where the stroke itself is.)
      const there = ways.map(({ x, y }, i) => ({ x: from[i].x + Math.trunc(x * part / parts), y: from[i].y + Math.trunc(y * part / parts) }));
      yield* this._layAll(there, there.map(({ x, y }, i) => this._laidAfter(Math.hypot(x - last[i].x, y - last[i].y))), parts > 1 ? 0 : takes);
      last = there;
    }
  }

  /** Lays what they carry, here. Into that, one that is alone first mixes `takes` of what is there. */
  private *_layAll(middles: readonly Middle[], laid: readonly Float32Array[], takes = 0): Generator<void> {
    for (const group of this._groups(middles)) {
      const tips = group.map(i => ({ copy: this._copies[i], middle: middles[i], laid: laid[i] }));
      if (this._isAlone(group)) {
        this._layOne(tips[0], takes);
        yield;
      } else yield* this._layTogether(tips);
    }
  }

  /** Whether that is one tip, without a mask, a lock or another picture. */
  private _isAlone(group: readonly number[]): boolean {
    return group.length === 1 && !this._mask && !this._seen && !this._alphaLocked;
  }

  /** How much of what it carries a tip lays by each of the `LEVELS`, so far from where it was laid last. */
  private _laidAfter(way: number): Float32Array {
    let table = this._tables.get(way);
    if (!table) this._tables.set(way, table = Float32Array.from({ length: LEVELS + 1 }, (_, i) => 1 - (1 - i / LEVELS) ** (way / this._spacing)));
    return table;
  }

  /** Those that lie on the page, which carry on what they have while they don't, and together those whose squares overlap. */
  private _groups(middles: readonly Middle[]): number[][] {
    const { width, height } = this.tiles, r = this.reach;
    let groups: number[][] = [];
    for (const [i, { x, y }] of middles.entries()) {
      if (x + r <= 0 || y + r <= 0 || x - r >= width || y - r >= height) continue;
      const meets = (k: number) => Math.abs(middles[k].x - x) < 2 * r && Math.abs(middles[k].y - y) < 2 * r;
      const met = groups.filter(group => group.some(meets));
      groups = [...groups.filter(group => !met.includes(group)), [...met.flat(), i]];
    }
    return groups;
  }

  /** What is under the tip; beyond the page its outermost pixels go on. */
  private _fill({ weights: { side, spans }, carried }: Copy, middle: Middle) {
    const finger = this._finger, from = this._seen ?? this.tiles, left = middle.x - side / 2, top = middle.y - side / 2;
    for (let row = 0; row < side; row++) {
      const y = Math.max(0, Math.min(from.height - 1, top + row));
      for (let x = spans[2 * row], end = spans[2 * row + 1], tile: WorkTile | null = null, col = -1; x < end; x++) {
        const k = (row * side + x) * 4;
        if (finger) {
          for (let c = 0; c < 4; c++) carried[k + c] = finger[c];
          continue;
        }
        const px = Math.max(0, Math.min(from.width - 1, left + x));
        if (!tile || px >> WORK_TILE_SHIFT !== col) tile = from.tile(col = px >> WORK_TILE_SHIFT, y >> WORK_TILE_SHIFT);
        const i = ((y & WITHIN) * WORK_TILE + (px & WITHIN)) * 4;
        for (let c = 0; c < 4; c++) carried[k + c] = tile.pixels[i + c];
      }
    }
  }

  /** Mixes `takes` of what is under a tip into what it carries, or with `isLater` has that ready for `_addTaken`. */
  private _take(copy: Copy, middle: Middle, takes: number, isLater: boolean) {
    const { weights: { side, spans }, carried } = copy, taken = isLater ? copy.taken ??= new Float32Array(carried.length) : null;
    // (Beyond the page there is nothing to take.)
    taken?.fill(0);
    const from = this._seen ?? this.tiles, left = middle.x - side / 2, top = middle.y - side / 2, right = Math.min(from.width, left + side), bottom = Math.min(from.height, top + side);
    for (let ty = Math.max(0, top) >> WORK_TILE_SHIFT; ty * WORK_TILE < bottom; ty++) {
      for (let tx = Math.max(0, left) >> WORK_TILE_SHIFT; tx * WORK_TILE < right; tx++) {
        const { pixels, rect: { x, y, w: width, h: height } } = from.tile(tx, ty);
        for (let py = Math.max(y, top), last = Math.min(y + height, bottom); py < last; py++) {
          const row = py - top, start = Math.max(x, left + spans[2 * row]), end = Math.min(x + width, left + spans[2 * row + 1]);
          let i = ((py - y) * WORK_TILE + start - x) * 4, k = (row * side + start - left) * 4;
          const stop = i + (end - start) * 4;
          if (taken) for (; i < stop; i++, k++) taken[k] = (pixels[i] - carried[k]) * takes;
          else for (; i < stop; i++, k++) carried[k] += (pixels[i] - carried[k]) * takes;
        }
      }
    }
  }

  private _addTaken({ weights: { side, spans }, carried, taken }: Copy) {
    for (let row = 0; row < side; row++) {
      for (let k = (row * side + spans[2 * row]) * 4, end = (row * side + spans[2 * row + 1]) * 4; k < end; k++) carried[k] += taken![k];
    }
  }

  /** Lays what one tip alone carries, once it has mixed `takes` of what is there into that. */
  private _layOne({ copy: { weights: { side, of, spans }, carried }, middle, laid }: Tip, takes: number) {
    const { tiles } = this, left = middle.x - side / 2, top = middle.y - side / 2, right = Math.min(tiles.width, left + side), bottom = Math.min(tiles.height, top + side);
    for (let ty = Math.max(0, top) >> WORK_TILE_SHIFT; ty * WORK_TILE < bottom; ty++) {
      for (let tx = Math.max(0, left) >> WORK_TILE_SHIFT; tx * WORK_TILE < right; tx++) {
        const tile = tiles.tile(tx, ty), { pixels, rect: { x, y, w: width, h: height } } = tile;
        widen(tile, left, top, right, bottom);
        for (let py = Math.max(y, top), last = Math.min(y + height, bottom); py < last; py++) {
          const row = py - top, from = Math.max(x, left + spans[2 * row]), to = Math.min(x + width, left + spans[2 * row + 1]);
          for (let n = row * side + from - left, end = n + to - from, k = n * 4, i = ((py - y) * WORK_TILE + from - x) * 4; n < end; n++, i += 4, k += 4) {
            const w = laid[of[n]];
            if (w === 0) continue;
            const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2], a = pixels[i + 3];
            if (takes > 0) {
              carried[k] += (r - carried[k]) * takes;
              carried[k + 1] += (g - carried[k + 1]) * takes;
              carried[k + 2] += (b - carried[k + 2]) * takes;
              carried[k + 3] += (a - carried[k + 3]) * takes;
            }
            // (As `mix` has it.)
            pixels[i] = r + (carried[k] - r) * w + 0.5;
            pixels[i + 1] = g + (carried[k + 1] - g) * w + 0.5;
            pixels[i + 2] = b + (carried[k + 2] - b) * w + 0.5;
            pixels[i + 3] = a + (carried[k + 3] - a) * w + 0.5;
          }
        }
      }
    }
  }

  /**
   * Lays what several carry that may lie over each other: row by row the mean
   * of it, by the most that any of them lays there. So where one is alone, or
   * all are in the same place, it is to the bit what one does.
   */
  private *_layTogether(tips: readonly Tip[]): Generator<void> {
    const { tiles, reach, _mask: mask, _seen: seen } = this, xs = tips.map(({ middle }) => middle.x), ys = tips.map(({ middle }) => middle.y);
    const left = Math.max(0, Math.min(...xs) - reach), right = Math.min(tiles.width, Math.max(...xs) + reach);
    const top = Math.max(0, Math.min(...ys) - reach), bottom = Math.min(tiles.height, Math.max(...ys) + reach);
    let work = 0;
    for (let ty = top >> WORK_TILE_SHIFT; ty * WORK_TILE < bottom; ty++) {
      for (let tx = left >> WORK_TILE_SHIFT; tx * WORK_TILE < right; tx++) {
        const covered = mask ? mask.tiles[ty * mask.cols + tx] : 255;
        for (let y = Math.max(top, ty * WORK_TILE), last = Math.min(bottom, (ty + 1) * WORK_TILE); y < last; y++) {
          const done = this._row(tips, tx, ty, y, covered, seen);
          if ((work += done) < PIXELS_AT_ONCE) continue;
          work = 0;
          yield;
        }
      }
    }
    yield;
  }

  /** What these do in one row of one tile, and to how many pixels. */
  private _row(tips: readonly Tip[], tx: number, ty: number, y: number, covered: MaskTile, seen: WorkTiles | null): number {
    const { tiles, _sums: sums, _laid: all, _most: most } = this, x0 = tx * WORK_TILE, x1 = Math.min(tiles.width, x0 + WORK_TILE);
    let from = x1, to = x0, work = 0;
    for (const { copy: { weights: { side, of, spans }, carried }, middle, laid } of tips) {
      const row = y - middle.y + side / 2;
      if (row < 0 || row >= side) continue;
      const left = middle.x - side / 2, start = Math.max(x0, left + spans[2 * row]), end = Math.min(x1, left + spans[2 * row + 1]);
      if (start >= end) continue;
      from = Math.min(from, start);
      to = Math.max(to, end);
      work += end - start;
      for (let x = start - x0, n = row * side + start - left, k = n * 4; x < end - x0; x++, n++, k += 4) {
        const w = laid[of[n]], s = x * 4;
        if (w === 0) continue;
        sums[s] += carried[k] * w;
        sums[s + 1] += carried[k + 1] * w;
        sums[s + 2] += carried[k + 2] * w;
        sums[s + 3] += carried[k + 3] * w;
        all[x] += w;
        if (w > most[x]) most[x] = w;
      }
    }
    if (from >= to) return 0;
    if (covered === 0) this.landed ??= false;
    else this._mixRow(from, to, tx, ty, y, covered, seen);
    sums.fill(0, 4 * (from - x0), 4 * (to - x0));
    all.fill(0, from - x0, to - x0);
    most.fill(0, from - x0, to - x0);
    return work;
  }

  /** Lays what `_row` has gathered. */
  private _mixRow(from: number, to: number, tx: number, ty: number, y: number, covered: MaskTile, seen: WorkTiles | null) {
    const { _sums: sums, _laid: laid, _most: most, _alphaLocked: locked } = this;
    const tile = this.tiles.tile(tx, ty), shown = seen?.tile(tx, ty).pixels, { pixels } = tile, row = (y & WITHIN) * WORK_TILE;
    widen(tile, from, y, to, y + 1);
    let landed = this.landed ?? false;
    for (let x = from & WITHIN, end = x + to - from; x < end; x++) {
      if (laid[x] === 0 || (covered !== 255 && covered !== 0 && covered[row + x] === 0)) continue;
      landed = true;
      const i = (row + x) * 4, s = x * 4, w = most[x], all = laid[x];
      const r = sums[s] / all, g = sums[s + 1] / all, b = sums[s + 2] / all, a = sums[s + 3] / all, there = pixels[i + 3];
      if (locked) {
        const keeps = 1 - w * a / FULL, lays = w * there / FULL;
        pixels[i] = pixels[i] * keeps + r * lays + 0.5;
        pixels[i + 1] = pixels[i + 1] * keeps + g * lays + 0.5;
        pixels[i + 2] = pixels[i + 2] * keeps + b * lays + 0.5;
      } else mix(pixels, i, r, g, b, a, w);
      // Where a locked layer has nothing, nothing is laid that could be seen.
      if (shown) mix(shown, i, r, g, b, a, locked ? w * there / FULL : w);
    }
    this.landed = landed;
  }
}

/** Whole numbers are cut off as they are stored, so this rounds. */
function mix(pixels: Uint16Array, i: number, r: number, g: number, b: number, a: number, w: number) {
  pixels[i] = pixels[i] + (r - pixels[i]) * w + 0.5;
  pixels[i + 1] = pixels[i + 1] + (g - pixels[i + 1]) * w + 0.5;
  pixels[i + 2] = pixels[i + 2] + (b - pixels[i + 2]) * w + 0.5;
  pixels[i + 3] = pixels[i + 3] + (a - pixels[i + 3]) * w + 0.5;
}

/** Notes that something was laid in this part of a tile. */
function widen(tile: WorkTile, left: number, top: number, right: number, bottom: number) {
  const { x, y, w, h } = tile.rect, l = Math.max(x, left), t = Math.max(y, top), r = Math.min(x + w, right), b = Math.min(y + h, bottom), was = tile.laid;
  if (!was) tile.laid = { x: l, y: t, w: r - l, h: b - t };
  else if (l < was.x || t < was.y || r > was.x + was.w || b > was.y + was.h) {
    const x0 = Math.min(l, was.x), y0 = Math.min(t, was.y);
    tile.laid = { x: x0, y: y0, w: Math.max(r, was.x + was.w) - x0, h: Math.max(b, was.y + was.h) - y0 };
  }
}
