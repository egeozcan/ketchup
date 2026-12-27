// src/tools/unseen-paint.ts
//
// Why a layer doesn't show, or what was just painted on it, for the canvas to
// say: in a stack of masks, bases and groups that isn't plain to see.

import { isPixelLayer, type AdjustmentLayer, type Layer, type PixelLayer } from '../types.js';
import { filterOf, isFilter, type Pixels } from '../engine/adjustments.js';
import { filtersOver, insideOf, itemOf, layersBelow, widened, type StackItem } from '../engine/layer-tree.js';
import type { Mask } from '../engine/mask.js';
import type { PixelSource } from '../engine/mask-ops.js';
import { quoted } from '../files/file-problem.js';
import { intersectRect, type PixelRect } from '../utils/image-diff.js';
import { layerPixels } from './fill.js';
import { flattenedPixels } from './wand.js';

/** Why nothing of a layer shows: that is what to say of a press on it; null if it does show. */
export function whatHidesLayer(layers: readonly Layer[], id: string): string | null {
  const item = itemOf(layers, id);
  if (!item) return null;
  const what = item.layer.kind === 'group' ? 'group' : isFilter(item.layer) ? 'filter' : 'layer';
  if (!item.layer.visible) return `This ${what} is hidden`;
  for (let at: StackItem | null = item; at; at = at.parent) {
    if (at !== item && !at.layer.visible) return `This ${what} is in ${quoted(at.layer.name)}, which is hidden`;
    // (A filter may be for one that is clipped itself.)
    for (let over = at; over.base; over = over.base) {
      if (over.base.layer.visible) continue;
      return `${over === item ? `This ${what}` : quoted(over.layer.name)} ${isFilter(over.layer) ? 'works on' : 'is clipped to'} ${quoted(over.base.layer.name)}, which is hidden`;
    }
  }
  return null;
}

/** What a step has changed on a layer, or what is about to be put on it, with its corner on the document. */
export interface PaintedPatch {
  x: number;
  y: number;
  /** Null: nothing. */
  before: ImageData | null;
  after: ImageData;
}

/** One thing that lets paint through where it covers something, and what to say when it lets none of it through. */
interface Sieve {
  says: string;
  read: (part: PixelRect) => Uint8Array;
}

/** How long the document's sides are. */
interface Page { width: number; height: number }

/** Less coverage than this (of 255) nobody sees. */
const SEEN = 5;
/** Paint is looked at in squares of this side: the first one with something to see answers it for all. */
const SQUARE = 128;

/**
 * What hides everything that was just painted on `layer`, whose `patches`
 * history has, or is `placed` on it: its own mask, what it is clipped to, or the
 * mask of a group it is in, or the same for one of those groups, or a filter
 * that spreads it until nothing is to be seen; of several the last that let
 * nothing more through. Null if some of it shows, or nothing was painted
 * (only erased).
 */
export function whatHidesPaint(
  layers: readonly Layer[], layer: PixelLayer, patches: readonly PaintedPatch[], width: number, height: number, how: 'painted' | 'placed' = 'painted',
): string | null {
  const sieves = sievesOver(layers, layer, patches, { width, height }, `what you ${how} here`);
  if (!sieves.length) return null;
  let furthest = -1;
  for (const patch of patches) {
    // (What is put down may reach beyond the document.)
    const right = Math.min(patch.after.width, width - patch.x), bottom = Math.min(patch.after.height, height - patch.y);
    for (let y = Math.max(0, -patch.y); y < bottom; y += SQUARE) {
      for (let x = Math.max(0, -patch.x); x < right; x += SQUARE) {
        const part = { x, y, w: Math.min(SQUARE, right - x), h: Math.min(SQUARE, bottom - y) };
        let left = paintedIn(patch, part);
        if (!left) continue;
        const stoppedBy = sieves.findIndex(sieve => !(left = letThrough(left!, sieve.read({ ...part, x: patch.x + x, y: patch.y + y }))));
        if (stoppedBy < 0) return null;
        furthest = Math.max(furthest, stoppedBy);
      }
    }
  }
  return sieves[furthest]?.says ?? null;
}

/** 255 for every pixel of a part that was painted, and wasn't only made less; null for none. */
function paintedIn({ before, after }: PaintedPatch, { x, y, w, h }: PixelRect): Uint8Array | null {
  const painted = new Uint8Array(w * h);
  const was = before && new Uint32Array(before.data.buffer, before.data.byteOffset), is = new Uint32Array(after.data.buffer, after.data.byteOffset);
  let any = false;
  for (let row = 0; row < h; row++) {
    for (let i = (y + row) * after.width + x, to = row * w; to < (row + 1) * w; i++, to++) {
      const old = was ? was[i] : 0;
      if (is[i] === old || !(is[i] >>> 24) || is[i] >>> 24 < old >>> 24) continue;
      painted[to] = 255;
      any = true;
    }
  }
  return any ? painted : null;
}

/** What `coverage` leaves of paint; null for nothing. */
function letThrough(paint: Uint8Array, coverage: Uint8Array): Uint8Array | null {
  let any = false;
  for (let i = 0; i < paint.length; i++) {
    paint[i] = Math.round(paint[i] * coverage[i] / 255);
    any ||= paint[i] >= SEEN;
  }
  return any ? paint : null;
}

/** All that lies between paint on a layer and the picture and can hide it, from the inside out. */
function sievesOver(layers: readonly Layer[], layer: PixelLayer, patches: readonly PaintedPatch[], page: Page, paint: string): Sieve[] {
  const sieves: Sieve[] = [], byMask = (mask: Mask) => ({ x, y, w, h }: PixelRect) => mask.read(x, y, w, h);
  // (Sharpen spreads nothing, in another mode a filter covers nothing, and with a little less opacity what is under it shows.)
  const filters = filtersOver(layers, layer.id).filter(({ item: { layer: { opacity, blendMode } }, filter }) => (
    filter.spreads && blendMode === 'normal' && (1 - opacity) * 255 < SEEN));
  const throughFilters = (isNext: (item: StackItem) => boolean) => {
    for (const { item } of filters.filter(({ item }) => isNext(item))) {
      sieves.push({ says: `${quoted(item.layer.name)} makes ${paint} too faint to see`, read: leftByFilter(layers, layer, item, patches, page) });
    }
  };
  for (let at = itemOf(layers, layer.id) ?? null; at; at = at.parent) {
    const { mask, name } = at.layer, { base, parent } = at;
    if (mask?.enabled) {
      sieves.push({ says: at.layer === layer ? `The mask hides ${paint}` : `The mask of ${quoted(name)} hides ${paint}`, read: byMask(mask.mask) });
    }
    throughFilters(item => item.base === at);
    if (base) {
      const says = `${quoted(name)} is clipped to ${quoted(base.layer.name)}, which has nothing here`;
      const pixels = isPixelLayer(base.layer) ? layerPixels(base.layer.canvas.getContext('2d')!)
        : flattenedPixels(insideOf(layers, base.layer.id), page.width, page.height);
      sieves.push({ says, read: part => alphaOf(pixels, part) });
      if (base.layer.mask?.enabled) sieves.push({ says, read: byMask(base.layer.mask.mask) });
    }
    throughFilters(item => !item.base && item.parent === parent);
  }
  return sieves;
}

/**
 * What a filter that spreads paint leaves of it: its own answer for a picture
 * in which that is white on black, reduced for as long as it goes on looking
 * far around. The picture is made in squares as they are asked for, each once.
 */
function leftByFilter(
  layers: readonly Layer[], layer: PixelLayer, { layer: own, base }: StackItem, patches: readonly PaintedPatch[], page: Page,
): Sieve['read'] {
  const { id, mask, adjustment } = own as AdjustmentLayer;
  let scale = 1;
  while (filterOf(adjustment, scale / 2)?.cells) scale /= 2;
  const filter = filterOf(adjustment, scale)!, step = 1 / scale, side = SQUARE * scale;
  const reduced = { width: page.width * scale, height: page.height * scale };
  const all = { x: 0, y: 0, w: Math.ceil(reduced.width), h: Math.ceil(reduced.height) };
  // Where it keeps the outline it counts how much of each colour there is around: all that it sees.
  const seen = filter.edges ? null : base?.layer === layer ? layerPixels(layer.canvas.getContext('2d')!)
    : flattenedPixels(layersBelow(layers, id), page.width, page.height);

  /** `side`² straight pixels of the reduced picture. */
  const makeSquare = (column: number, row: number): Uint8ClampedArray => {
    const at = intersectRect({ x: column * SQUARE, y: row * SQUARE, w: SQUARE, h: SQUARE }, { x: 0, y: 0, w: page.width, h: page.height })!;
    const paint = new Float32Array(side * side), covered = new Float32Array(side * side), made = new Uint8ClampedArray(side * side * 4);
    const count = (part: PixelRect, add: (i: number, to: number) => void) => {
      for (let y = part.y, i = 0; y < part.y + part.h; y++) {
        const to = Math.floor((y - row * SQUARE) / step) * side;
        for (let x = part.x; x < part.x + part.w; x++, i++) add(i, to + Math.floor((x - column * SQUARE) / step));
      }
    };
    const behind = seen && alphaOf(seen, at);
    if (behind) count(at, (i, to) => { covered[to] += behind[i]; });
    for (const patch of patches) {
      const part = intersectRect({ x: patch.x, y: patch.y, w: patch.after.width, h: patch.after.height }, at);
      const of = part && { ...part, x: part.x - patch.x, y: part.y - patch.y }, painted = of && paintedIn(patch, of);
      if (!painted) continue;
      const { data, width } = patch.after;
      count(part, (i, to) => {
        if (!painted[i]) return;
        const x = i % of.w, y = Math.floor(i / of.w), alpha = data[((of.y + y) * width + of.x + x) * 4 + 3];
        paint[to] += alpha;
        // (It may not be on the layer yet.)
        covered[to] += Math.max(0, alpha - (behind ? behind[(part.y - at.y + y) * at.w + part.x - at.x + x] : 0));
      });
    }
    for (let i = 0; i < covered.length; i++) {
      if (!covered[i]) continue;
      const wide = Math.min(step, at.w - (i % side) * step), high = Math.min(step, at.h - Math.floor(i / side) * step);
      made.fill(255 * paint[i] / covered[i], i * 4, i * 4 + 3);
      made[i * 4 + 3] = covered[i] / (wide * high);
    }
    return made;
  };

  const squares = new Map<string, Uint8ClampedArray>();
  const pixelsIn = (rect: PixelRect): Pixels => {
    const data = new Uint8ClampedArray(rect.w * rect.h * 4);
    for (let row = Math.floor(rect.y / side); row * side < rect.y + rect.h; row++) {
      for (let column = Math.floor(rect.x / side); column * side < rect.x + rect.w; column++) {
        const key = `${column} ${row}`, square = squares.get(key) ?? makeSquare(column, row);
        squares.set(key, square);
        const part = intersectRect({ x: column * side, y: row * side, w: side, h: side }, rect)!;
        for (let y = part.y; y < part.y + part.h; y++) {
          const from = ((y - row * side) * side + part.x - column * side) * 4;
          data.set(square.subarray(from, from + part.w * 4), ((y - rect.y) * rect.w + part.x - rect.x) * 4);
        }
      }
    }
    return { data, ...rect, page: reduced };
  };

  return part => {
    const x = Math.floor(part.x * scale), y = Math.floor(part.y * scale);
    const out = { x, y, w: Math.ceil((part.x + part.w) * scale) - x, h: Math.ceil((part.y + part.h) * scale) - y };
    const made = filter.run(pixelsIn(out), pixelsIn(intersectRect(widened(out, filter.reach), all)!));
    const through = mask?.enabled ? mask.mask.read(part.x, part.y, part.w, part.h) : null, left = new Uint8Array(part.w * part.h);
    for (let v = 0, i = 0; v < part.h; v++) {
      const row = (Math.floor((part.y + v) * scale) - y) * out.w;
      for (let u = 0; u < part.w; u++, i++) {
        const at = (row + Math.floor((part.x + u) * scale) - x) * 4, by = through ? through[i] / 255 : 1;
        left[i] = 255 - (255 - made[at] * made[at + 3] / 255) * by;
      }
    }
    return left;
  };
}

function alphaOf(source: PixelSource, { x, y, w, h }: PixelRect): Uint8Array {
  const { data } = source.read(x, y, w, h), alpha = new Uint8Array(w * h);
  for (let i = 0; i < alpha.length; i++) alpha[i] = data[i * 4 + 3];
  return alpha;
}
