// src/tools/unseen-paint.ts
//
// Why a layer doesn't show, or what was just painted on it, for the canvas to
// say: in a stack of masks, bases and groups that isn't plain to see.

import { isPixelLayer, type Layer } from '../types.js';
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
  const what = item.layer.kind === 'group' ? 'group' : 'layer';
  if (!item.layer.visible) return `This ${what} is hidden`;
  for (let at: StackItem | null = item; at; at = at.parent) {
    if (at !== item && !at.layer.visible) return `This ${what} is in "${at.layer.name}", which is hidden`;
    if (at.base && !at.base.layer.visible) {
      return `${at === item ? `This ${what}` : `"${at.layer.name}"`} is clipped to "${at.base.layer.name}", which is hidden`;
    }
  }
  return null;
}

/** What a step has changed on a layer, with its corner on the document. */
interface PaintedPatch {
  x: number;
  y: number;
  before: ImageData;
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
 * history has: its own mask, what it is clipped to, or the mask of a group it
 * is in, or the same for one of those groups; of several the last that let
 * nothing more through. Null if some of it shows, or nothing was painted
 * (only erased).
 */
export function whatHidesPaint(layers: readonly Layer[], layer: Layer, patches: readonly PaintedPatch[], width: number, height: number): string | null {
  const sieves = sievesOver(layers, layer, width, height);
  if (!sieves.length) return null;
  let furthest = -1;
  for (const patch of patches) {
    for (let y = 0; y < patch.after.height; y += SQUARE) {
      for (let x = 0; x < patch.after.width; x += SQUARE) {
        const part = { x, y, w: Math.min(SQUARE, patch.after.width - x), h: Math.min(SQUARE, patch.after.height - y) };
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
  const was = new Uint32Array(before.data.buffer, before.data.byteOffset), is = new Uint32Array(after.data.buffer, after.data.byteOffset);
  let any = false;
  for (let row = 0; row < h; row++) {
    for (let i = (y + row) * after.width + x, to = row * w; to < (row + 1) * w; i++, to++) {
      if (is[i] === was[i] || !(is[i] >>> 24) || is[i] >>> 24 < was[i] >>> 24) continue;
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
function sievesOver(layers: readonly Layer[], layer: Layer, width: number, height: number): Sieve[] {
  const sieves: Sieve[] = [], byMask = (mask: Mask) => ({ x, y, w, h }: PixelRect) => mask.read(x, y, w, h);
  for (let at = itemOf(layers, layer.id) ?? null; at; at = at.parent) {
    const { mask, name } = at.layer, base = at.base;
    if (mask?.enabled) {
      sieves.push({ says: at.layer === layer ? 'The mask hides what you painted here' : `The mask of "${name}" hides what you painted here`, read: byMask(mask.mask) });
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
