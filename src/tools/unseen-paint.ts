// src/tools/unseen-paint.ts
//
// Why a layer doesn't show, or what was just painted on it, for the canvas to
// say: in a stack of masks, bases and groups that isn't plain to see.

import { isPixelLayer, type Layer } from '../types.js';
import { isFilter } from '../engine/adjustments.js';
import { insideOf, itemOf, type StackItem } from '../engine/layer-tree.js';
import type { Mask } from '../engine/mask.js';
import type { PixelSource } from '../engine/mask-ops.js';
import type { PixelRect } from '../utils/image-diff.js';
import { layerPixels } from './fill.js';
import { flattenedPixels } from './wand.js';

/** Why nothing of a layer shows: that is what to say of a press on it; null if it does show. */
export function whatHidesLayer(layers: readonly Layer[], id: string): string | null {
  const item = itemOf(layers, id);
  if (!item) return null;
  const what = item.layer.kind === 'group' ? 'group' : isFilter(item.layer) ? 'filter' : 'layer';
  if (!item.layer.visible) return `This ${what} is hidden`;
  for (let at: StackItem | null = item; at; at = at.parent) {
    if (at !== item && !at.layer.visible) return `This ${what} is in "${at.layer.name}", which is hidden`;
    // (A filter may be for one that is clipped itself.)
    for (let over = at; over.base; over = over.base) {
      if (over.base.layer.visible) continue;
      return `${over === item ? `This ${what}` : `"${over.layer.name}"`} ${isFilter(over.layer) ? 'works on' : 'is clipped to'} "${over.base.layer.name}", which is hidden`;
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

/** One thing that lets paint through where it covers something, and what to say when it covers none of it. */
interface Sieve {
  says: string;
  read: (part: PixelRect) => Uint8Array;
}

/** Less coverage than this (of 255) nobody sees. */
const SEEN = 5;
/** Paint is looked at in squares of this side: the first one with something to see answers it for all. */
const SQUARE = 128;

/**
 * What hides everything that was just painted on `layer`, whose `patches`
 * history has, or is `placed` on it: its own mask, what it is clipped to, or the mask of a group it
 * is in, or the same for one of those groups; of several the last that let
 * nothing more through. Null if some of it shows, or nothing was painted
 * (only erased).
 */
export function whatHidesPaint(
  layers: readonly Layer[], layer: Layer, patches: readonly PaintedPatch[], width: number, height: number, how: 'painted' | 'placed' = 'painted',
): string | null {
  const sieves = sievesOver(layers, layer, width, height, `hides what you ${how} here`);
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
function sievesOver(layers: readonly Layer[], layer: Layer, width: number, height: number, hides: string): Sieve[] {
  const sieves: Sieve[] = [], byMask = (mask: Mask) => ({ x, y, w, h }: PixelRect) => mask.read(x, y, w, h);
  for (let at = itemOf(layers, layer.id) ?? null; at; at = at.parent) {
    const { mask, name } = at.layer, base = at.base;
    if (mask?.enabled) {
      sieves.push({ says: at.layer === layer ? `The mask ${hides}` : `The mask of "${name}" ${hides}`, read: byMask(mask.mask) });
    }
    if (!base) continue;
    const says = `"${name}" is clipped to "${base.layer.name}", which has nothing here`;
    const pixels = isPixelLayer(base.layer) ? layerPixels(base.layer.canvas.getContext('2d')!)
      : flattenedPixels(insideOf(layers, base.layer.id), width, height);
    sieves.push({ says, read: part => alphaOf(pixels, part) });
    if (base.layer.mask?.enabled) sieves.push({ says, read: byMask(base.layer.mask.mask) });
  }
  return sieves;
}

function alphaOf(source: PixelSource, { x, y, w, h }: PixelRect): Uint8Array {
  const { data } = source.read(x, y, w, h), alpha = new Uint8Array(w * h);
  for (let i = 0; i < alpha.length; i++) alpha[i] = data[i * 4 + 3];
  return alpha;
}
