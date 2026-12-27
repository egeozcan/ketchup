import { FilterCells } from '../engine/filter-cells.js';
import { Mask, MASK_TILE, MASK_TILE_BYTES, normaliseTile, tilesAlong, type MaskTile } from '../engine/mask.js';
import { matching, smoothOutward, type PixelSource } from '../engine/mask-ops.js';
import { flatLayers, stackTree } from '../engine/layer-tree.js';
import { renderStack } from '../engine/stack-renderer.js';
import { liveSource } from '../engine/stack-source.js';
import type { Layer } from '../types.js';
import { planArea, type FillArea } from './fill.js';
import type { SelectOptions } from './selection-options.js';

/**
 * What the wand selects, pressed on a pixel of the document: those like it,
 * all of them or the ones that hang together with it. With `smooth`, partly
 * selected ones just outside are added, and none loses anything. What it
 * looks at must not change meanwhile.
 */
export function* selectAlike(
  source: PixelSource, x: number, y: number, { tolerance, connected, smooth }: Pick<SelectOptions, 'tolerance' | 'connected' | 'smooth'>,
): Generator<void, Mask> {
  const { width, height } = source;
  let mask: Mask;
  if (connected) {
    const area = yield* planArea(source, x, y, { tolerance });
    mask = area ? yield* maskOf(width, height, area) : Mask.rect(width, height, { x: 0, y: 0, w: 0, h: 0 });
  } else {
    const [r, g, b, a] = source.read(x, y, 1, 1).data;
    mask = yield* matching(source, [r, g, b, a], tolerance);
  }
  return smooth ? yield* smoothOutward(mask) : mask;
}

/** An area as a mask of the document it is in. */
function* maskOf(width: number, height: number, { bounds, mask: area }: FillArea): Generator<void, Mask> {
  if (!area) return Mask.rect(width, height, bounds);
  const cols = tilesAlong(width);
  const tiles: MaskTile[] = new Array(cols * tilesAlong(height)).fill(0);
  const right = bounds.x + bounds.w, bottom = bounds.y + bounds.h;
  for (let row = Math.floor(bounds.y / MASK_TILE); row * MASK_TILE < bottom; row++) {
    const top = row * MASK_TILE;
    for (let col = Math.floor(bounds.x / MASK_TILE); col * MASK_TILE < right; col++) {
      const left = col * MASK_TILE;
      const tile = new Uint8Array(MASK_TILE_BYTES);
      const x0 = Math.max(bounds.x, left), x1 = Math.min(right, left + MASK_TILE);
      for (let y = Math.max(bounds.y, top); y < Math.min(bottom, top + MASK_TILE); y++) {
        const from = (y - area.y) * area.w - area.x, to = (y - top) * MASK_TILE - left;
        for (let x = x0; x < x1; x++) if (area.data[from + x] === 1) tile[to + x] = 255;
      }
      tiles[row * cols + col] = normaliseTile(tile, Math.min(MASK_TILE, width - left), Math.min(MASK_TILE, height - top));
      yield;
    }
  }
  return Mask.tiles(width, height, tiles);
}

/** What the layers shown look like together, on nothing. Made region by region as it is read. */
export function flattenedPixels(layers: readonly Layer[], width: number, height: number): PixelSource {
  const canvas = document.createElement('canvas'), flat = flatLayers(layers), cells = new FilterCells({ width, height });
  return {
    width, height,
    read(x, y, w, h) {
      // Setting a size empties it too.
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d')!;
      if (flat) {
        for (const layer of flat) {
          if (!layer.visible) continue;
          ctx.globalAlpha = layer.opacity;
          ctx.drawImage(layer.canvas, x, y, w, h, 0, 0, w, h);
        }
      } else {
        ctx.setTransform(1, 0, 0, 1, -x, -y);
        renderStack(ctx, stackTree(layers), { x, y, w, h }, liveSource(width, height, null, layers), { cells });
      }
      return ctx.getImageData(0, 0, w, h);
    },
  };
}
