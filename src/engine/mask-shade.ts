// src/engine/mask-shade.ts

import { MASK_TILE, MASK_TILE_SHIFT, type Mask } from './mask.js';
import { isUpright } from '../utils/view.js';
import { eachMiddle, type OutlineView } from './mask-outline.js';

/**
 * Colours the view's CSS pixels, of which `pixels` has a word each, by how
 * much of the document pixel at their middle the mask covers: `colours` has a
 * word for each coverage. What shows nothing of the document, and what has a
 * colour already (the outline), stays as it is.
 */
export function shade(mask: Mask, view: OutlineView, pixels: Uint32Array, colours: Uint32Array) {
  const { zoom, panX, panY, width, height } = view;
  if (!isUpright(view)) {
    eachMiddle(mask, view, 0, 0, width, height, (x, y, coverage) => {
      if (pixels[y * width + x] === 0) pixels[y * width + x] = colours[coverage];
    });
    return;
  }
  const documentAt = (at: number, pan: number) => Math.floor((at + 0.5 - pan) / zoom);
  const within = (length: number, side: number, pan: number) => {
    let from = Math.max(0, Math.floor(pan)), to = Math.min(length, Math.ceil(side * zoom + pan));
    while (from < to && documentAt(from, pan) < 0) from++;
    while (to > from && documentAt(to - 1, pan) >= side) to--;
    return [from, to];
  };
  const [left, right] = within(width, mask.width, panX), [top, bottom] = within(height, mask.height, panY);
  const columns = Int32Array.from({ length: right - left }, (_, i) => documentAt(left + i, panX));
  for (let y = top; y < bottom; y++) {
    const row = documentAt(y, panY), inTile = (row & (MASK_TILE - 1)) << MASK_TILE_SHIFT;
    const tiles = (row >> MASK_TILE_SHIFT) * mask.cols;
    for (let i = 0, at = y * width + left; i < columns.length; i++, at++) {
      if (pixels[at] !== 0) continue;
      const x = columns[i], tile = mask.tiles[tiles + (x >> MASK_TILE_SHIFT)];
      pixels[at] = colours[typeof tile === 'number' ? tile : tile[inTile + (x & (MASK_TILE - 1))]];
    }
  }
}
