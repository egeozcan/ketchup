// src/engine/mask-transform.ts
//
// A layer's mask scaled, turned or skewed along with the layer. It is worked
// out in pieces, each from the part of the mask that comes to lie there, so
// that the picture shows, tile by tile, what the mask will be, and no canvas
// of the document's size is needed for it.

import { boundsUnder, sourceUnder, type Affine } from '../transform/transform-math.js';
import type { LayerMask } from '../types.js';
import { createLayerCanvas } from '../utils/canvas-helpers.js';
import { intersectRect, type PixelRect } from '../utils/image-diff.js';
import { tilesIn } from './layer-mask.js';
import { Mask, MASK_TILE, MASK_TILE_BYTES, type MaskTile } from './mask.js';
import { fromImageAt, invert } from './mask-ops.js';
import { giveSurface, takeSurface, uniformWithin } from './stack-renderer.js';

/** What a mask that goes by a matrix lets through within `rect`, as far as that can be told without drawing it: the same all over, or null. */
export function uniformUnder({ mask, outside }: LayerMask, matrix: Affine, rect: PixelRect): 0 | 255 | null {
  const from = sourceUnder(matrix, rect), on = from && intersectRect(from, { x: 0, y: 0, w: mask.width, h: mask.height });
  if (!on) return outside;
  const all = uniformWithin(mask, on);
  return all === outside || (on.w === from!.w && on.h === from!.h) ? all : null;
}

/** The same, byte by byte where it isn't, as `transformedMask` has it there: it is made of the same tiles. */
export function coverageUnder(layerMask: LayerMask, matrix: Affine, rect: PixelRect): 0 | 255 | Uint8Array {
  const all = uniformUnder(layerMask, matrix, rect);
  if (all !== null) return all;
  const coverage = new Uint8Array(rect.w * rect.h);
  for (const { index, part } of tilesIn(layerMask.mask, rect)) {
    const at = tileRect(layerMask.mask, index), tile = tileUnder(layerMask, matrix, at);
    if (tile === 0) continue;
    for (let y = part.y; y < part.y + part.h; y++) {
      const to = (y - rect.y) * rect.w + part.x - rect.x, from = (y - at.y) * at.w + part.x - at.x;
      if (tile === 255) coverage.fill(255, to, to + part.w);
      else coverage.set(tile.subarray(from, from + part.w), to);
    }
  }
  return coverage;
}

/** Where a tile of a mask lies, as far as that is on the document. */
const tileRect = ({ width, height, cols }: Mask, index: number) => (
  intersectRect({ x: (index % cols) * MASK_TILE, y: Math.floor(index / cols) * MASK_TILE, w: MASK_TILE, h: MASK_TILE }, { x: 0, y: 0, w: width, h: height })!);

/**
 * One tile of it, at `rect`. How much the mask differs from what is outside of
 * it is drawn by the matrix, so its edges run out into that.
 */
function tileUnder(layerMask: LayerMask, matrix: Affine, rect: PixelRect): 0 | 255 | Uint8Array {
  const all = uniformUnder(layerMask, matrix, rect);
  if (all !== null) return all;
  const { mask, outside } = layerMask;
  const { x, y, w, h } = intersectRect(sourceUnder(matrix, rect)!, { x: 0, y: 0, w: mask.width, h: mask.height })!;
  const image = new ImageData(w, h), strength = new Uint32Array(image.data.buffer), from = mask.read(x, y, w, h);
  // (Alpha is the highest byte, as everywhere this runs; with `outside` 255 a byte's opposite is all its bits turned over.)
  for (let i = 0; i < from.length; i++) strength[i] = (from[i] ^ outside) << 24;
  const canvas = createLayerCanvas(w, h), made = takeSurface(rect, 'read'), { a, b, c, d, e, f } = matrix;
  canvas.getContext('2d')!.putImageData(image, 0, 0);
  made.ctx.setTransform(a, b, c, d, e - rect.x, f - rect.y);
  made.ctx.drawImage(canvas, x, y);
  made.ctx.setTransform(1, 0, 0, 1, 0, 0);
  const { data } = made.ctx.getImageData(0, 0, rect.w, rect.h), coverage = new Uint8Array(rect.w * rect.h);
  for (let i = 0; i < coverage.length; i++) coverage[i] = data[i * 4 + 3] ^ outside;
  giveSurface(made);
  canvas.width = canvas.height = 0;
  return coverage;
}

/** The mask as it is once it has gone by a matrix. What comes in is what was outside. */
export function transformedMask(layerMask: LayerMask, matrix: Affine): LayerMask {
  const { mask, outside } = layerMask, { width, height } = mask;
  const page = { x: 0, y: 0, w: width, h: height }, lands = intersectRect(boundsUnder(matrix, page), page);
  const tiles = mask.tiles.map((_, i): MaskTile => {
    const rect = tileRect(mask, i), coverage = lands && intersectRect(rect, lands) ? tileUnder(layerMask, matrix, rect) : outside;
    if (typeof coverage === 'number' || coverage.length === MASK_TILE_BYTES) return coverage;
    const tile = new Uint8Array(MASK_TILE_BYTES);
    for (let y = 0; y < rect.h; y++) tile.set(coverage.subarray(y * rect.w, (y + 1) * rect.w), y * MASK_TILE);
    return tile;
  });
  return { ...layerMask, mask: Mask.tiles(width, height, tiles) };
}

/** The mask of which all that differs from its outside lies at (x, y), as strong as the image is there (null: nothing does). */
export function maskOfStrength(layerMask: LayerMask, image: ImageData | null, x: number, y: number): LayerMask {
  const { mask: { width, height }, outside } = layerMask;
  const differs = image ? fromImageAt(width, height, image, x, y) : Mask.rect(width, height, { x: 0, y: 0, w: 0, h: 0 });
  return { ...layerMask, mask: outside ? invert(differs) : differs };
}
