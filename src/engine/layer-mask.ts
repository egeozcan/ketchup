// src/engine/layer-mask.ts
//
// A layer's mask is a `Mask` and what holds beyond the document, where a
// `Mask` alone reads 0: the operations on it here keep the two in step. Like
// the mask in it, a layer mask is a value; a change is another one.

import type { DrawingState, Layer, LayerMask } from '../types.js';
import type { DocumentTransform } from '../utils/document-transform.js';
import { intersectRect, type PixelRect } from '../utils/image-diff.js';
import { Mask, MASK_TILE, MASK_TILE_BYTES, type MaskTile } from './mask.js';
import { greyCoverage, invert, transformMask, translate } from './mask-ops.js';

/** A mask that lets everything through (255), or nothing. */
export const uniformMask = (width: number, height: number, level: 0 | 255): Mask => (
  Mask.rect(width, height, { x: 0, y: 0, w: level && width, h: level && height }));

/**
 * The mask a layer gets: one that shows everything, or with something selected
 * only that; or, if it `hides`, nothing, or all but that. Beyond the document
 * it goes on as it does where nothing is selected.
 */
export function newLayerMask(width: number, height: number, selection: Mask | null, hides: boolean): LayerMask {
  const mask = !selection ? uniformMask(width, height, hides ? 0 : 255) : hides ? invert(selection) : selection;
  return { mask, outside: (selection ? hides : !hides) ? 255 : 0, enabled: true, linked: true };
}

/** Another mask for `layer`, or none. */
export function withMask(layer: Layer, mask: LayerMask | null): Layer {
  const { mask: _before, ...rest } = layer;
  return mask ? { ...rest, mask } : rest;
}

/** The coverage as `change` leaves it, which reads 0 beyond the document, where a mask that reads 255 there is asked for what it hides. */
const keepingOutside = ({ mask, outside }: LayerMask, change: (mask: Mask) => Mask): Mask => (
  outside === 0 ? change(mask) : invert(change(invert(mask))));

/** Moved by whole pixels; what comes in is what was outside. */
export function translateMask(layerMask: LayerMask, dx: number, dy: number): LayerMask {
  if (!dx && !dy) return layerMask;
  return { ...layerMask, mask: keepingOutside(layerMask, mask => translate(mask, dx, dy)) };
}

/** After a change to the whole document, as every layer goes through it. */
export const transformLayerMask = (layerMask: LayerMask, change: DocumentTransform): LayerMask => (
  { ...layerMask, mask: keepingOutside(layerMask, mask => transformMask(mask, change)) });

/** Shows what was hidden and hides what showed, beyond the document too. */
export const invertLayerMask = (layerMask: LayerMask): LayerMask => (
  { ...layerMask, mask: invert(layerMask.mask), outside: layerMask.outside === 0 ? 255 : 0 });

/** The box in which a mask differs from what is outside of it; null for nowhere. */
export const maskBox = ({ mask, outside }: LayerMask): PixelRect | null => (outside === 0 ? mask.bounds : mask.hiddenBounds());

/**
 * What a mask has on it, or on a part of it, to be moved or transformed: the
 * grey opposite to its `outside`, as strongly as it differs from that, so that
 * laid on it, wherever that is, its edges run out into it. Null if there is
 * nothing.
 */
export function maskContent(layerMask: LayerMask, rect = maskBox(layerMask)): { image: ImageData; rect: PixelRect } | null {
  if (!rect) return null;
  const { mask, outside } = layerMask;
  const image = new ImageData(rect.w, rect.h), coverage = mask.read(rect.x, rect.y, rect.w, rect.h);
  const pixels = new Uint32Array(image.data.buffer);
  // (Little-endian, as every browser's machine is: alpha is the highest byte.)
  const grey = outside === 0 ? 0xffffff : 0;
  for (let i = 0; i < pixels.length; i++) if (coverage[i] !== outside) pixels[i] = ((coverage[i] ^ outside) << 24) | grey;
  return { image, rect };
}

/** Whether two masks read the same everywhere, whatever arrays that is in. */
export function sameMask(a: LayerMask, b: LayerMask): boolean {
  return a === b || (a.outside === b.outside && a.mask.tiles.every((tile, i) => {
    const other = b.mask.tiles[i];
    return tile === other || (typeof tile !== 'number' && typeof other !== 'number' && tile.every((v, i) => v === other[i]));
  }));
}

/** A small picture of a mask, from what nine places in each of its pixels read. */
export function maskPicture(mask: Mask, width: number, height: number): ImageData {
  const image = new ImageData(width, height), pixels = new Uint32Array(image.data.buffer);
  const across = Array.from({ length: width * 3 }, (_, i) => Math.floor((i + 0.5) * mask.width / (width * 3)));
  const down = Array.from({ length: height * 3 }, (_, i) => Math.floor((i + 0.5) * mask.height / (height * 3)));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let i = 0; i < 9; i++) sum += mask.at(across[x * 3 + i % 3], down[y * 3 + Math.floor(i / 3)]);
      pixels[y * width + x] = 0xff000000 | Math.round(sum / 9) * 0x010101;
    }
  }
  return image;
}

/** Pixels drawn on a mask, in grey, with their corner at (x, y) of the document. */
export interface MaskPatch {
  x: number;
  y: number;
  image: ImageData;
}

/** `mask` with pixels put on it, however far off the document those reach. Tiles in which that changes nothing are the same ones. */
export function patchMask(mask: Mask, patches: Iterable<MaskPatch>): Mask {
  const tiles = [...mask.tiles], fresh = new Set<number>();
  for (const { x, y, image } of patches) {
    const box = intersectRect({ x, y, w: image.width, h: image.height }, { x: 0, y: 0, w: mask.width, h: mask.height });
    if (!box) continue;
    const coverage = greyCoverage(image);
    for (const { index, part } of tilesIn(mask, box)) {
      putBytes(tiles, fresh, index, part, (px, py) => (py - y) * image.width + px - x, coverage);
    }
  }
  return fresh.size ? Mask.tiles(mask.width, mask.height, tiles) : mask;
}

/** The tiles of a mask that `box`, on the document, reaches into, each with the part of it that lies there. */
export function* tilesIn(mask: Mask, box: PixelRect): Generator<{ index: number; part: PixelRect }> {
  for (let row = Math.floor(box.y / MASK_TILE); row * MASK_TILE < box.y + box.h; row++) {
    for (let col = Math.floor(box.x / MASK_TILE); col * MASK_TILE < box.x + box.w; col++) {
      const part = intersectRect(box, { x: col * MASK_TILE, y: row * MASK_TILE, w: MASK_TILE, h: MASK_TILE })!;
      yield { index: row * mask.cols + col, part };
    }
  }
}

/**
 * Writes `coverage`, whose byte for a pixel is at `at` of it, into a tile of
 * `tiles`, which is copied before its first change (`fresh` has those that
 * are) and left alone if there is none.
 */
export function putBytes(
  tiles: MaskTile[], fresh: Set<number>, index: number, { x, y, w, h }: PixelRect, at: (x: number, y: number) => number, coverage: Uint8Array,
) {
  let tile = tiles[index];
  const left = x % MASK_TILE, top = y % MASK_TILE;
  for (let row = 0; row < h; row++) {
    const from = at(x, y + row), to = (top + row) * MASK_TILE + left;
    if (!fresh.has(index)) {
      const known = tile;
      let same = true;
      for (let i = 0; i < w && same; i++) same = coverage[from + i] === (typeof known === 'number' ? known : known[to + i]);
      if (same) continue;
      tile = tiles[index] = typeof known === 'number' ? new Uint8Array(MASK_TILE_BYTES).fill(known) : known.slice();
      fresh.add(index);
    }
    (tile as Uint8Array).set(coverage.subarray(from, from + w), to);
  }
}

/** The mask that paint goes to. */
export interface EditedMask {
  layer: Layer;
  mask: LayerMask;
  /** Move, Transform and what lifts, copies or pastes pixels take it too, and not the layer. */
  taken: boolean;
}

/**
 * The mask that paint goes to in place of a layer's pixels: the active layer's
 * if that is being edited, or it has nothing else to paint on. A group's
 * folder has the ring until its mask is chosen, and what moves or takes pixels
 * then means the group. None in Child Mode.
 */
export function editedMask(
  { layers, activeLayerId, editMask, childMode }: Pick<DrawingState, 'layers' | 'activeLayerId' | 'editMask' | 'childMode'>,
): EditedMask | null {
  const layer = layers.find(({ id }) => id === activeLayerId);
  if (childMode || !layer?.mask || (!layer.kind && !editMask)) return null;
  return { layer, mask: layer.mask, taken: editMask || layer.kind === 'adjustment' };
}
