// src/engine/mask-outline.ts
//
// Where a mask's outline runs in the view, as a list of the view's CSS
// pixels. Reading pixels off costs the same whatever the outline looks like,
// where stroking its edges as a path takes seconds for a noisy one.

import { boxInView, isSquare, isUpright, toDocument, toView, viewLinear, type View } from '../utils/view.js';
import { MASK_TILE, MASK_TILE_SHIFT, type Mask } from './mask.js';

/** Which part of the document a view of width × height CSS pixels shows. */
export interface OutlineView extends View {
  width: number;
  height: number;
}

/** What a view pixel, or a cell of the document, has some of. */
const IN = 1, OUT = 2;
const ALL_IN = 0x01010101 * IN;

interface TilePyramid {
  /** The coverage it was made for, and the part of the tile that is on the document. */
  level: number;
  w: number;
  h: number;
  /** At n, a cell for each square of 2^(n+1) pixels, with what that has: IN, OUT or both. */
  cells: Uint8Array[];
}

/** Kept by the array, so tiles that masks share are gone over once. */
const pyramids = new WeakMap<Uint8Array, TilePyramid>();

/** The cells of 2^shift pixels a side of a tile, `shift` at least 1. */
function cellsOf(tile: Uint8Array, shift: number, level: number, w: number, h: number): Uint8Array {
  let pyramid = pyramids.get(tile);
  if (!pyramid || pyramid.level !== level || pyramid.w !== w || pyramid.h !== h) {
    pyramids.set(tile, pyramid = { level, w, h, cells: [] });
  }
  const { cells } = pyramid;
  for (let n = cells.length; n < shift; n++) {
    const side = MASK_TILE >> (n + 1), across = side * 2;
    const out = new Uint8Array(side * side);
    // Without a branch or a second look at a cell: a large selection from a
    // photo has millions of pixels here, of which every other may be in.
    const whatHas = (coverage: number) => IN + ((coverage - level) >>> 31) * (OUT - IN);
    if (n > 0) {
      const finer = cells[n - 1];
      for (let y = 0, i = 0; y < across; y += 2) {
        for (let x = y * across, end = x + across; x < end; x += 2) {
          out[i++] = finer[x] | finer[x + 1] | finer[x + across] | finer[x + across + 1];
        }
      }
    } else if (w === MASK_TILE && h === MASK_TILE) {
      for (let y = 0, i = 0; y < across; y += 2) {
        for (let x = y * across, end = x + across; x < end; x += 2) {
          out[i++] = whatHas(tile[x]) | whatHas(tile[x + 1]) | whatHas(tile[x + across]) | whatHas(tile[x + across + 1]);
        }
      }
    } else {
      // Only what is on the document.
      for (let y = 0; y < h; y++) {
        const row = y << MASK_TILE_SHIFT, to = (y >> 1) * side;
        for (let x = 0; x < w; x++) out[to + (x >> 1)] |= whatHas(tile[row + x]);
      }
    }
    cells.push(out);
  }
  return cells[shift - 1];
}

/** How far apart the middles of square cells of a side can be along the screen's rows, for a cell of 1: their diagonal, but where they lie along those. */
const reach = (view: Pick<View, 'angle'>) => (isSquare(view) ? 1 : Math.SQRT2);

/** How large the cells are that are looked at zoomed out: 2^this pixels a side. */
const cellShift = (view: Pick<View, 'zoom' | 'angle'>) => {
  const most = 1 / (view.zoom * reach(view));
  return most <= 1 ? 0 : Math.min(MASK_TILE_SHIFT, Math.floor(Math.log2(most)));
};

/**
 * Finds out, a tile at a time, what `outline` will need to know about a new
 * mask in about this view. For a large one from pixels, that is most of what
 * it would do, at one go, once the mask is what is selected.
 */
export function* prepareOutline(mask: Mask, view: Pick<View, 'zoom' | 'angle'>): Generator<void, void> {
  const shift = cellShift(view);
  if (!shift) return;
  for (let i = 0; i < mask.tiles.length; i++) {
    const tile = mask.tiles[i], col = i % mask.cols, row = (i - col) / mask.cols;
    if (typeof tile === 'number') continue;
    cellsOf(tile, shift, mask.level, Math.min(MASK_TILE, mask.width - col * MASK_TILE), Math.min(MASK_TILE, mask.height - row * MASK_TILE));
    yield;
  }
}

/**
 * The view's pixels (as y × width + x, row by row) the outline of `mask` runs
 * through: one pixel wide, on the inner side of the edge between coverage of
 * `mask.level` or more and less, and along the document's edge. Zoomed in, a
 * view pixel is what the document's pixel under its middle is, so the outline
 * follows that one's sides. Zoomed out, it is what all the document's pixels
 * under it are, and one that has both is on the outline: a line too thin to
 * be a view pixel wide never vanishes between samples.
 */
export function outline(mask: Mask, view: OutlineView): Uint32Array {
  const { bounds } = mask;
  if (!bounds) return new Uint32Array(0);
  const { zoom, width, height } = view, box = boxInView(view, bounds);
  // The box of the coverage in the view, with room for the neighbours, and for
  // a cell only part of which is in the box and whose middle is beside it.
  const x0 = Math.max(-1, Math.floor(box.x) - 2), y0 = Math.max(-1, Math.floor(box.y) - 2);
  const x1 = Math.min(width + 1, Math.ceil(box.x + box.w) + 2), y1 = Math.min(height + 1, Math.ceil(box.y + box.h) + 2);
  if (x1 - x0 < 3 || y1 - y0 < 3) return new Uint32Array(0);
  // Whole words to a row, to compare four pixels at a time.
  const stride = (x1 - x0 + 3) & ~3;
  const has = new Uint8Array(stride * (y1 - y0));
  if (!isUpright(view)) classifyTurned(mask, view, has, stride, x0, y0, x1, y1);
  else if (zoom >= 1) classifyIn(mask, view, has, stride, x0, y0, x1, y1);
  else classifyOut(mask, view, has, stride, x0, y0, x1, y1);
  return edges(has, stride, x0, y0, x1, y1, width);
}

/** Zoomed in: what the document's pixel under the middle of each view pixel is; 0 beyond the document. */
function classifyIn(
  mask: Mask, { zoom, panX, panY }: OutlineView, has: Uint8Array, stride: number, x0: number, y0: number, x1: number, y1: number,
) {
  // The document's column under each view column, kept in runs by tile.
  const columns = new Int32Array(x1 - x0);
  for (let x = x0; x < x1; x++) columns[x - x0] = Math.floor((x + 0.5 - panX) / zoom);
  let last = -1;
  for (let y = y0; y < y1; y++) {
    const py = Math.floor((y + 0.5 - panY) / zoom), at = (y - y0) * stride;
    if (py < 0 || py >= mask.height) continue;
    if (py === last) {
      has.copyWithin(at, at - stride, at);
      continue;
    }
    last = py;
    const tiles = (py >> MASK_TILE_SHIFT) * mask.cols, row = (py & (MASK_TILE - 1)) << MASK_TILE_SHIFT;
    for (let i = 0; i < columns.length;) {
      const col = columns[i] >> MASK_TILE_SHIFT;
      if (columns[i] < 0 || columns[i] >= mask.width) {
        i++;
        continue;
      }
      const end = Math.min(mask.width, (col + 1) << MASK_TILE_SHIFT);
      const tile = mask.tiles[tiles + col];
      if (typeof tile === 'number') {
        const from = i;
        while (i < columns.length && columns[i] < end) i++;
        has.fill(tile ? IN : OUT, at + from, at + i);
      } else {
        const start = row - (col << MASK_TILE_SHIFT);
        for (; i < columns.length && columns[i] < end; i++) has[at + i] = tile[start + columns[i]] >= mask.level ? IN : OUT;
      }
    }
  }
}

/**
 * Zoomed out: what the document has under each view pixel, from cells of as
 * many pixels as fit in one; a cell belongs to the view pixel its middle is
 * in, and every view pixel on the document gets at least one that way.
 */
function classifyOut(
  mask: Mask, view: OutlineView, has: Uint8Array, stride: number, x0: number, y0: number, x1: number, y1: number,
) {
  const { zoom, panX, panY } = view, shift = cellShift(view), cell = 1 << shift;
  // The cells of the document that may be under the view's part, and the pixel of each.
  const pixels = (from: number, to: number, pan: number, length: number) => {
    const first = Math.max(0, Math.floor((from - pan) / zoom / cell) - 1);
    const end = Math.min(Math.ceil(length / cell), Math.ceil((to - pan) / zoom / cell) + 1);
    const at = new Int32Array(Math.max(0, end - first));
    for (let c = 0; c < at.length; c++) {
      const pixel = Math.floor((first + c + 0.5) * cell * zoom + pan);
      at[c] = pixel < from || pixel >= to ? -1 : pixel - from;
    }
    return { first, at };
  };
  const across = pixels(x0, x1, panX, mask.width), down = pixels(y0, y1, panY, mask.height);
  const tileShift = MASK_TILE_SHIFT - shift, within = (1 << tileShift) - 1;
  for (let j = 0; j < down.at.length; j++) {
    if (down.at[j] < 0) continue;
    const at = down.at[j] * stride, cy = down.first + j, row = cy >> tileShift;
    const tileHeight = Math.min(MASK_TILE, mask.height - row * MASK_TILE);
    for (let i = 0; i < across.at.length;) {
      const col = (across.first + i) >> tileShift;
      const end = Math.min(across.at.length, ((col + 1) << tileShift) - across.first);
      const tile = mask.tiles[row * mask.cols + col];
      if (typeof tile === 'number') {
        const what = tile ? IN : OUT;
        for (; i < end; i++) if (across.at[i] >= 0) has[at + across.at[i]] |= what;
        continue;
      }
      const start = ((cy & within) << tileShift) - (col << tileShift) + across.first;
      if (shift === 0) {
        for (; i < end; i++) if (across.at[i] >= 0) has[at + across.at[i]] |= tile[start + i] >= mask.level ? IN : OUT;
      } else {
        const cells = cellsOf(tile, shift, mask.level, Math.min(MASK_TILE, mask.width - col * MASK_TILE), tileHeight);
        for (; i < end; i++) if (across.at[i] >= 0) has[at + across.at[i]] |= cells[start + i];
      }
    }
  }
}

/**
 * What the mask covers of the document's pixel under the middle of each view
 * pixel of a part of the view, but for those that show nothing of the document.
 */
export function eachMiddle(
  mask: Mask, view: OutlineView, x0: number, y0: number, x1: number, y1: number, visit: (x: number, y: number, coverage: number) => void,
) {
  const { a, c } = viewLinear(view), { zoom } = view, { width, height, cols, tiles } = mask;
  for (let y = y0; y < y1; y++) {
    const first = toDocument(view, { x: x0 + 0.5, y: y + 0.5 });
    for (let x = x0; x < x1; x++) {
      const px = Math.floor(first.x + a * (x - x0) / zoom), py = Math.floor(first.y + c * (x - x0) / zoom);
      if (px < 0 || py < 0 || px >= width || py >= height) continue;
      const tile = tiles[(py >> MASK_TILE_SHIFT) * cols + (px >> MASK_TILE_SHIFT)];
      visit(x, y, typeof tile === 'number' ? tile : tile[((py & (MASK_TILE - 1)) << MASK_TILE_SHIFT) + (px & (MASK_TILE - 1))]);
    }
  }
}

/** The same for a turned or mirrored view: what is under each middle, and zoomed out, all the cells whose middles are in the view pixel. */
function classifyTurned(
  mask: Mask, view: OutlineView, has: Uint8Array, stride: number, x0: number, y0: number, x1: number, y1: number,
) {
  const { zoom } = view, shift = cellShift(view), cell = 1 << shift, { level } = mask;
  // Between 71 and 100 % a pixel of the view can lie between the middles of all the document's.
  if (cell * zoom * reach(view) > 1) {
    eachMiddle(mask, view, x0, y0, x1, y1, (x, y, coverage) => { has[(y - y0) * stride + x - x0] = coverage >= level ? IN : OUT; });
    if (zoom >= 1) return;
  }
  const { a, b } = viewLinear(view), stepX = a * cell * zoom, stepY = b * cell * zoom;
  mask.tiles.forEach((tile, i) => {
    const col = i % mask.cols, row = (i - col) / mask.cols, left = col * MASK_TILE, top = row * MASK_TILE;
    const w = Math.min(MASK_TILE, mask.width - left), h = Math.min(MASK_TILE, mask.height - top);
    const box = boxInView(view, { x: left, y: top, w: MASK_TILE, h: MASK_TILE });
    if (box.x >= x1 || box.y >= y1 || box.x + box.w < x0 || box.y + box.h < y0) return;
    const cells = typeof tile === 'number' ? null : shift ? cellsOf(tile, shift, level, w, h) : tile, side = MASK_TILE >> shift;
    const what = tile ? IN : OUT, across = Math.ceil(w / cell), down = Math.ceil(h / cell);
    for (let cy = 0; cy < down; cy++) {
      const from = toView(view, { x: left + cell / 2, y: top + (cy + 0.5) * cell }), at = cy * side;
      for (let cx = 0; cx < across; cx++) {
        const x = Math.floor(from.x + cx * stepX), y = Math.floor(from.y + cx * stepY);
        if (x < x0 || y < y0 || x >= x1 || y >= y1) continue;
        has[(y - y0) * stride + x - x0] |= !cells ? what : shift ? cells[at + cx] : cells[at + cx] >= level ? IN : OUT;
      }
    }
  });
}

/** The view's pixels that have both, or are in and lie beside one that has nothing in. */
function edges(
  has: Uint8Array, stride: number, x0: number, y0: number, x1: number, y1: number, width: number,
): Uint32Array {
  const words = new Uint32Array(has.buffer);
  let found = new Uint32Array(4096), count = 0;
  for (let y = y0 + 1; y < y1 - 1; y++) {
    const row = (y - y0) * stride, position = y * width + x0;
    if (count + stride > found.length) {
      const larger = new Uint32Array(Math.max(count + stride, found.length * 2));
      larger.set(found);
      found = larger;
    }
    for (let x = 1; x < x1 - x0 - 1; x++) {
      const i = row + x;
      if ((x & 3) === 0) {
        // Most of a view is all out, or all in with nothing else around.
        const word = words[i >> 2];
        if ((word & ALL_IN) === 0 || (word === ALL_IN
          && words[(i - stride) >> 2] === ALL_IN && words[(i + stride) >> 2] === ALL_IN && has[i - 1] & IN && has[i + 4] & IN)) {
          x += 3;
          continue;
        }
      }
      const here = has[i];
      if (!(here & IN)) continue;
      if (here === IN && has[i - 1] & has[i + 1] & has[i - stride] & has[i + stride] & IN) continue;
      found[count++] = position + x;
    }
  }
  return found.slice(0, count);
}
