// src/utils/move-layers.ts
//
// Layers that go together: which those are, and moving them by whole pixels.

import { sameMask, translateMask } from '../engine/layer-mask.js';
import { goneWith } from '../engine/layer-tree.js';
import type { LiveContent } from '../engine/stack-source.js';
import { detectContentBounds } from '../transform/transform-math.js';
import {
  isPixelLayer, type HistoryEntry, type Layer, type LayerMask, type MaskStep, type PatchStep, type PixelLayer, type PixelStrip, type Point,
} from '../types.js';
import { contentBox } from './content-box.js';
import { allocateLayerCanvas } from './document-transform.js';
import { cropImageData, type PixelRect } from './image-diff.js';

/** What goes along when a layer is moved or transformed: all it stands for, hidden things too. */
export interface Going {
  layers: PixelLayer[];
  masks: (Layer & { mask: LayerMask })[];
}

/**
 * A layer with the mask that is linked to it, or a group with everything in
 * it, each with its own, and with those of the filters that are for it alone,
 * which say what part of it these are on. (What else is clipped to it stays
 * where it is.) A mask that isn't linked stays too.
 */
export function goingWith(layers: readonly Layer[], id: string): Going {
  const all = [...goneWith(layers, [id])];
  return { layers: all.filter(isPixelLayer), masks: all.filter(layer => layer.mask?.linked === true) as Going['masks'] };
}

/** A step for what changes on several layers at once: the mask of one whose pixels change too goes with these. Null for nothing. */
export function oneStep(patches: readonly PatchStep[], masks: readonly Omit<MaskStep, 'type'>[]): HistoryEntry | null {
  const alone = masks.filter(({ layerId }) => !patches.some(patch => patch.layerId === layerId));
  const steps = [
    ...patches.map((patch): PatchStep => {
      const mask = masks.find(({ layerId }) => layerId === patch.layerId);
      return mask ? { ...patch, mask: { before: mask.before, after: mask.after } } : patch;
    }),
    ...alone.map((mask): MaskStep => ({ type: 'mask', ...mask })),
  ];
  return steps.length > 1 ? { type: 'several', steps } : steps[0] ?? null;
}

/** The parts of a page that what is on it leaves as it moves by whole pixels: a column at a side and a row above or below. */
export function leavingRects(width: number, height: number, dx: number, dy: number): PixelRect[] {
  const across = Math.abs(dx), down = Math.abs(dy);
  if (across >= width || down >= height) return [{ x: 0, y: 0, w: width, h: height }];
  const rects: PixelRect[] = [];
  if (across) rects.push({ x: dx > 0 ? width - across : 0, y: 0, w: across, h: height });
  if (down) rects.push({ x: dx < 0 ? across : 0, y: dy > 0 ? height - down : 0, w: width - across, h: down });
  return rects;
}

/** What a layer loses by moving, in boxes without empty edges. */
export function leavingStrips({ canvas }: PixelLayer, dx: number, dy: number): PixelStrip[] {
  const ctx = canvas.getContext('2d')!;
  return leavingRects(canvas.width, canvas.height, dx, dy).flatMap(({ x, y, w, h }) => {
    const image = ctx.getImageData(x, y, w, h), box = detectContentBounds(image);
    return box ? [{ x: x + box.x, y: y + box.y, image: box.w === w && box.h === h ? image : cropImageData(image, box) }] : [];
  });
}

/**
 * Moves layers by whole pixels. Each is drawn where it goes on a canvas that
 * then takes the place of its own, which is the next one's: of all this takes
 * only `spare`, of the layers' size, which has to be there before the first of
 * them is touched and isn't the caller's any more after it.
 */
export function shiftLayers(layers: readonly PixelLayer[], dx: number, dy: number, spare: HTMLCanvasElement) {
  for (const layer of layers) {
    const ctx = spare.getContext('2d')!;
    ctx.clearRect(0, 0, spare.width, spare.height);
    ctx.drawImage(layer.canvas, dx, dy);
    [layer.canvas, spare] = [spare, layer.canvas];
  }
  spare.width = spare.height = 0;
}

/** How they look on the way, for the picture: nothing is touched before they are let go of. `group`: they are all there is in it. */
export function movedLive({ layers, masks }: Going, by: Point, group: string | null): LiveContent {
  const part = { key: `move ${by.x},${by.y}`, region: null, offset: by };
  const pixels = new Set(layers.map(({ id }) => id)), masked = new Set(masks.map(({ id }) => id));
  return {
    of: ({ id }) => (pixels.has(id) || masked.has(id) ? { ...(pixels.has(id) ? { pixels: part } : {}), ...(masked.has(id) ? { mask: part } : {}) } : null),
    ...(group === null ? {} : { whole: { id: group, matrix: { a: 1, b: 0, c: 0, d: 1, e: by.x, f: by.y } } }),
  };
}

/** What becomes of the masks that go along with a move by whole pixels, but for those it leaves the same. */
export const movedMasks = ({ masks }: Going, { x, y }: Point) => (
  masks.map(layer => ({ layer, before: layer.mask, after: translateMask(layer.mask, x, y) })).filter(({ before, after }) => !sameMask(before, after)));

/** A step that changes several layers, or none: all of it that takes memory is made. */
export interface Prepared {
  entry: HistoryEntry;
  /** Does it to the layers, which can't fail. */
  carryOut(): void;
}

/**
 * What moving them by whole pixels takes; null if there is nothing on any of
 * them. `holds` names what a layer's canvas holds (`contentBox`). Throws a
 * RangeError if there is no memory for it.
 */
export function prepareMove(going: Going, by: Point, holds: (layer: PixelLayer) => string): Prepared | null {
  const { layers } = going, { x, y } = by, moved = movedMasks(going, by);
  let left = layers.map(layer => ({ layerId: layer.id, strips: leavingStrips(layer, x, y) }));
  if (!left.some(({ strips }) => strips.length) && !layers.some(layer => contentBox(layer.canvas, holds(layer)))) left = [];
  if (!left.length && !moved.length) return null;
  const spare = left.length ? allocateLayerCanvas(layers[0].canvas.width, layers[0].canvas.height) : null;
  return {
    entry: { type: 'move', dx: x, dy: y, layers: left, masks: moved.map(({ layer, before, after }) => ({ layerId: layer.id, before, after })) },
    carryOut() {
      if (spare) shiftLayers(layers, x, y, spare);
      for (const { layer, after } of moved) layer.mask = after;
    },
  };
}
