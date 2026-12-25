// src/engine/mask-ops.ts
//
// What makes one mask of others, of an outline or of a layer's pixels. All of
// it is pure: the masks given are left alone. What can take long on a large
// document is a generator that yields every few milliseconds, to be driven in
// slices the way a fill is.

import type { Point } from '../types.js';
import { allocateLayerCanvas, scaleCanvasSmooth, transformedSize, type DocumentTransform } from '../utils/document-transform.js';
import type { PixelRect } from '../utils/image-diff.js';
import type { Ctx2D } from './canvas-pool.js';
import { Mask, MASK_TILE, MASK_TILE_BYTES, MASK_TILE_SHIFT, normaliseTile, tilesAlong, type MaskTile } from './mask.js';

/** Work between two yields, in pixels gone over. */
const CHUNK_PIXELS = 256 * 1024;

/** Runs a job to its end at once, for one known to be short. */
export function runToEnd<T>(job: Generator<void, T>): T {
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

// ── Combining ─────────────────────────────────────────────

export type MaskCombination = 'add' | 'subtract' | 'intersect';

/**
 * `max(a, b)`, `min(a, 255 − b)` or `min(a, b)` for each pixel, so that doing
 * the same twice changes nothing, soft edges included. Tiles that come out as
 * they were in `a` or `b` are shared with it, and where all are as in `a`, `a`
 * itself is the answer.
 */
export function combine(a: Mask, b: Mask, how: MaskCombination): Mask {
  if (a.width !== b.width || a.height !== b.height) throw new RangeError('Masks of different sizes cannot be combined');
  const tiles = a.tiles.map((tile, i) => combineTiles(tile, b.tiles[i], how));
  return tiles.every((tile, i) => tile === a.tiles[i]) ? a : Mask.tiles(a.width, a.height, tiles);
}

function combineTiles(a: MaskTile, b: MaskTile, how: MaskCombination): MaskTile {
  switch (how) {
    case 'add':
      if (a === b || a === 255 || b === 0) return a;
      if (b === 255 || a === 0) return b;
      break;
    case 'intersect':
      if (a === b || a === 0 || b === 255) return a;
      if (b === 0 || a === 255) return b;
      break;
    case 'subtract':
      if (a === 0 || b === 0) return a;
      if (b === 255) return 0;
      if (a === 255) return invertTile(b);
      break;
  }
  // Only two data tiles are left.
  const p = a as Uint8Array, q = b as Uint8Array;
  const out = new Uint8Array(MASK_TILE_BYTES);
  let fromP = 0, fromQ = 0;
  if (how === 'add') {
    for (let i = 0; i < out.length; i++) {
      const v = p[i] > q[i] ? p[i] : q[i];
      out[i] = v;
      fromP |= v ^ p[i];
      fromQ |= v ^ q[i];
    }
  } else if (how === 'intersect') {
    for (let i = 0; i < out.length; i++) {
      const v = p[i] < q[i] ? p[i] : q[i];
      out[i] = v;
      fromP |= v ^ p[i];
      fromQ |= v ^ q[i];
    }
  } else {
    fromQ = 1;
    for (let i = 0; i < out.length; i++) {
      const rest = 255 - q[i];
      const v = p[i] < rest ? p[i] : rest;
      out[i] = v;
      fromP |= v ^ p[i];
    }
  }
  return fromP === 0 ? a : fromQ === 0 ? b : out;
}

function invertTile(tile: MaskTile): MaskTile {
  if (typeof tile === 'number') return tile === 0 ? 255 : 0;
  const out = new Uint8Array(MASK_TILE_BYTES);
  for (let i = 0; i < out.length; i++) out[i] = 255 - tile[i];
  return out;
}

/** What two masks one on the other let through: `a · b / 255` for each pixel. Tiles that one of them leaves as they are in the other are shared with it. */
export function multiply(a: Mask, b: Mask): Mask {
  if (a.width !== b.width || a.height !== b.height) throw new RangeError('Masks of different sizes cannot be multiplied');
  return Mask.tiles(a.width, a.height, a.tiles.map((p, i) => {
    const q = b.tiles[i];
    if (p === 0 || q === 255) return p;
    if (typeof p === 'number' || q === 0) return q;
    const out = new Uint8Array(MASK_TILE_BYTES);
    for (let i = 0; i < out.length; i++) out[i] = Math.round(p[i] * (q as Uint8Array)[i] / 255);
    return out;
  }));
}

/** What wasn't covered, in the measure it wasn't. */
export function invert(mask: Mask): Mask {
  // A tile that stands in several places does so afterwards too.
  const done = new Map<MaskTile, MaskTile>();
  return Mask.tiles(mask.width, mask.height, mask.tiles.map(tile => {
    let out = done.get(tile);
    if (out === undefined) done.set(tile, out = invertTile(tile));
    return out;
  }));
}

// ── Moving pixels ─────────────────────────────────────────

/** 0 or 255 if every tile that holds some of a region on the document is that, else null. */
function uniformOver(mask: Mask, x0: number, y0: number, x1: number, y1: number): 0 | 255 | null {
  const first = Math.floor(x0 / MASK_TILE), last = Math.floor((x1 - 1) / MASK_TILE);
  const value = mask.tiles[Math.floor(y0 / MASK_TILE) * mask.cols + first];
  if (typeof value !== 'number') return null;
  for (let row = Math.floor(y0 / MASK_TILE); row * MASK_TILE < y1; row++) {
    for (let col = first; col <= last; col++) if (mask.tiles[row * mask.cols + col] !== value) return null;
  }
  return value;
}

/**
 * A width × height mask whose pixel (x, y) is the one of `mask` at
 * (columns[x], rows[y]), or with `turned` at (rows[y], columns[x]); 0 where
 * either is beyond the document. Both rise or fall throughout.
 */
function rearranged(mask: Mask, width: number, height: number, columns: Int32Array, rows: Int32Array, turned = false): Mask {
  // Where along the source's axes the columns and rows run, and how far apart neighbours there are in a tile.
  const [columnsEnd, rowsEnd] = turned ? [mask.height, mask.width] : [mask.width, mask.height];
  const [across, down] = turned ? [MASK_TILE, 1] : [1, MASK_TILE];
  const [colStep, rowStep] = turned ? [mask.cols, 1] : [1, mask.cols];
  const on = (map: Int32Array, from: number, to: number, end: number): [number, number] => {
    while (from < to && (map[from] < 0 || map[from] >= end)) from++;
    while (from < to && (map[to - 1] < 0 || map[to - 1] >= end)) to--;
    return [from, to];
  };
  const tiles: MaskTile[] = [];
  for (let ty = 0; ty < height; ty += MASK_TILE) {
    const bottom = Math.min(height, ty + MASK_TILE);
    const [y0, y1] = on(rows, ty, bottom, rowsEnd);
    for (let tx = 0; tx < width; tx += MASK_TILE) {
      const right = Math.min(width, tx + MASK_TILE);
      const [x0, x1] = on(columns, tx, right, columnsEnd);
      if (x0 >= x1 || y0 >= y1) {
        tiles.push(0);
        continue;
      }
      const c0 = Math.min(columns[x0], columns[x1 - 1]), c1 = Math.max(columns[x0], columns[x1 - 1]) + 1;
      const r0 = Math.min(rows[y0], rows[y1 - 1]), r1 = Math.max(rows[y0], rows[y1 - 1]) + 1;
      const value = turned ? uniformOver(mask, r0, c0, r1, c1) : uniformOver(mask, c0, r0, c1, r1);
      // One value all over, and nothing of this tile from beyond the document.
      if (value === 0 || (value === 255 && x1 - x0 === right - tx && y1 - y0 === bottom - ty)) {
        tiles.push(value);
        continue;
      }
      const out = new Uint8Array(MASK_TILE_BYTES);
      for (let y = y0; y < y1; y++) {
        const row = Math.floor(rows[y] / MASK_TILE), inRow = (rows[y] - row * MASK_TILE) * down;
        const at = (y - ty) * MASK_TILE - tx;
        for (let x = x0; x < x1;) {
          const col = Math.floor(columns[x] / MASK_TILE), start = col * MASK_TILE;
          const tile = mask.tiles[row * rowStep + col * colStep];
          const from = x;
          while (x < x1 && columns[x] >= start && columns[x] < start + MASK_TILE) x++;
          if (typeof tile === 'number') out.fill(tile, at + from, at + x);
          else if (!turned && columns[x - 1] - columns[from] === x - 1 - from) {
            // Neighbours stay neighbours.
            const first = inRow + columns[from] - start;
            out.set(tile.subarray(first, first + x - from), at + from);
          } else for (let i = from; i < x; i++) out[at + i] = tile[inRow + (columns[i] - start) * across];
        }
      }
      tiles.push(out);
    }
  }
  return Mask.tiles(width, height, tiles);
}

/** 0, 1, 2 … along `length` pixels, or whatever `at` makes of them. */
function along(length: number, at: (i: number) => number): Int32Array {
  const out = new Int32Array(length);
  for (let i = 0; i < length; i++) out[i] = at(i);
  return out;
}

/** Moved by whole pixels, exactly; what leaves the document is cut off. */
export function translate(mask: Mask, dx: number, dy: number): Mask {
  if (dx === 0 && dy === 0) return mask;
  return rearranged(mask, mask.width, mask.height, along(mask.width, x => x - dx), along(mask.height, y => y - dy));
}

/**
 * The mask after a change to the whole document, as every layer goes through
 * it: whole pixels are moved, so four turns give back the very same mask, and
 * only smooth scaling blends. Canvas added round the drawing isn't covered.
 */
export function transformMask(mask: Mask, change: DocumentTransform): Mask {
  const { width: w, height: h } = mask;
  const { width, height } = transformedSize(w, h, change);
  const same = (i: number) => i;
  switch (change.type) {
    case 'rotate':
      return change.clockwise
        ? rearranged(mask, width, height, along(width, x => h - 1 - x), along(height, same), true)
        : rearranged(mask, width, height, along(width, same), along(height, y => w - 1 - y), true);
    case 'flip':
      return change.axis === 'horizontal'
        ? rearranged(mask, width, height, along(width, x => w - 1 - x), along(height, same))
        : rearranged(mask, width, height, along(width, same), along(height, y => h - 1 - y));
    case 'canvas':
      return rearranged(mask, width, height, along(width, x => x - change.x), along(height, y => y - change.y));
    case 'scale':
      if (!change.smooth) {
        const under = (from: number, to: number) => (i: number) => Math.floor(((2 * i + 1) * from) / (2 * to));
        return rearranged(mask, width, height, along(width, under(w, width)), along(height, under(h, height)));
      }
      return scaleSmoothly(mask, width, height);
  }
}

/** What is selected once the document has been changed so: null where nothing of it is left. */
export function transformSelection(selection: Mask | null, change: DocumentTransform): Mask | null {
  const mask = selection && transformMask(selection, change);
  return mask?.bounds ? mask : null;
}

/** Scaled by the very steps a layer's canvas is, as its alpha, so both stay in step. */
function scaleSmoothly(mask: Mask, width: number, height: number): Mask {
  if (mask.everything) return Mask.rect(width, height, { x: 0, y: 0, w: width, h: height });
  const canvas = allocateLayerCanvas(mask.width, mask.height);
  let scaled: HTMLCanvasElement | null = null;
  try {
    drawCoverage(canvas.getContext('2d')!, mask, { x: 0, y: 0, w: mask.width, h: mask.height });
    scaled = scaleCanvasSmooth(canvas, width, height);
    const ctx = scaled.getContext('2d')!;
    return runToEnd(fromAlpha({ width, height, read: (x, y, w, h) => ctx.getImageData(x, y, w, h) }));
  } finally {
    canvas.width = canvas.height = 0;
    if (scaled) scaled.width = scaled.height = 0;
  }
}

// ── Canvas ────────────────────────────────────────────────

/**
 * Puts the coverage of `frame`, which starts and ends on tiles or at the
 * document's edge, on a canvas of its size as the alpha of black. With
 * `before`, the canvas holds that mask, and only tiles that differ are touched.
 */
export function drawCoverage(ctx: Ctx2D, mask: Mask, frame: PixelRect, before?: Mask) {
  let image: ImageData | null = null;
  ctx.fillStyle = '#000';
  for (let row = Math.floor(frame.y / MASK_TILE); row * MASK_TILE < frame.y + frame.h; row++) {
    for (let col = Math.floor(frame.x / MASK_TILE); col * MASK_TILE < frame.x + frame.w; col++) {
      const i = row * mask.cols + col, tile = mask.tiles[i];
      if (tile === (before ? before.tiles[i] : 0)) continue;
      const x = col * MASK_TILE - frame.x, y = row * MASK_TILE - frame.y;
      if (tile === 0) ctx.clearRect(x, y, MASK_TILE, MASK_TILE);
      else if (tile === 255) ctx.fillRect(x, y, MASK_TILE, MASK_TILE);
      else {
        image ??= new ImageData(MASK_TILE, MASK_TILE);
        const { data } = image;
        for (let k = 0; k < tile.length; k++) data[k * 4 + 3] = tile[k];
        ctx.putImageData(image, x, y);
      }
    }
  }
}

// ── Outlines ──────────────────────────────────────────────

/** Corners of the ellipse that fills a box, so many that the sides between them stay within a hundredth of a pixel of it. */
export function ellipsePoints(box: PixelRect): Point[] {
  const rx = box.w / 2, ry = box.h / 2;
  // A side of a regular polygon with n corners is at most r (1 - cos(π / n)) off its circle.
  const n = Math.max(16, Math.ceil(Math.PI * Math.sqrt(Math.max(rx, ry) / 0.02)));
  return Array.from({ length: n }, (_, i) => {
    const angle = (i / n) * Math.PI * 2;
    return { x: box.x + rx + rx * Math.cos(angle), y: box.y + ry + ry * Math.sin(angle) };
  });
}

/**
 * The area inside a closed line through `points` (the last joined to the
 * first), each pixel covered by exactly the share of it that lies inside, by
 * the nonzero rule, so that a line crossing itself leaves no hole. Without
 * `smooth`, a pixel is in or out: in from half covered.
 *
 * Every side adds to the pixels it runs through how much of the pixel lies to
 * its right, and passes the rest on along the row, so a running sum gives each
 * pixel's coverage times how often the line goes round it. That costs nothing
 * where no side is, and is the same in every browser and wherever tiles meet,
 * which filling a canvas isn't: Chrome moves the ends of a side to quarter
 * pixels, and clipping one to a tile gives it other ends. (Only a pixel in
 * which the line crosses itself is a guess.)
 */
export function rasterise(width: number, height: number, points: readonly Point[], smooth: boolean): Mask {
  return runToEnd(areaInside(width, height, [points], { rule: 'nonzero', smooth }));
}

/** By which rule of a filled path a pixel is inside: wherever the lines go round it at all, or where they do so an odd number of times, so that one within another cuts a hole. */
export type FillRule = 'nonzero' | 'even-odd';

/** The area inside several closed lines together, as `rasterise` makes that of one. Only the tiles of their box are gone through. */
export function* areaInside(
  width: number, height: number, lines: readonly (readonly Point[])[], { rule, smooth = true }: { rule: FillRule; smooth?: boolean },
): Generator<void, Mask> {
  const coverageOf = (sum: number) => coverage(rule === 'nonzero' ? Math.min(1, Math.abs(sum)) : 1 - Math.abs(1 - Math.abs(sum) % 2), smooth);
  const cols = tilesAlong(width);
  const tiles: MaskTile[] = new Array(cols * tilesAlong(height)).fill(0);
  let left = Infinity, right = -Infinity, first = Infinity, bottom = -Infinity;
  for (const line of lines) {
    for (const { x, y } of line) {
      left = Math.min(left, x);
      right = Math.max(right, x);
      first = Math.min(first, y);
      bottom = Math.max(bottom, y);
    }
  }
  const colOf = (x: number) => Math.max(0, Math.min(cols, Math.floor(x / MASK_TILE)));
  const spare: Float32Array[] = [];
  // What each row's sum has come to at the tile's left side.
  const sums = new Float64Array(MASK_TILE);
  for (let top = Math.max(0, Math.floor(first / MASK_TILE) * MASK_TILE); top < Math.min(height, bottom); top += MASK_TILE) {
    const h = Math.min(MASK_TILE, height - top);
    /** For each tile a side runs through, what its pixels add to the sum of their row. */
    const added = new Map<number, Float32Array>();
    const add = (x: number, y: number, amount: number) => {
      const col = x >> MASK_TILE_SHIFT;
      let tile = added.get(col);
      if (!tile) added.set(col, tile = spare.pop()?.fill(0) ?? new Float32Array(MASK_TILE_BYTES));
      tile[(y << MASK_TILE_SHIFT) + x - (col << MASK_TILE_SHIFT)] += amount;
    };
    for (const line of lines) {
      for (let i = 0; i < line.length; i++) {
        const a = line[i], b = line[i + 1 === line.length ? 0 : i + 1];
        if (Math.max(a.y, b.y) <= top || Math.min(a.y, b.y) >= top + h) continue;
        if (a.y < b.y) addSide(a, b, 1, top, h, width, add);
        else if (a.y > b.y) addSide(b, a, -1, top, h, width, add);
      }
    }
    sums.fill(0);
    let gone = 0;
    for (let col = colOf(left); col < cols && col <= colOf(right); col++) {
      const at = (top / MASK_TILE) * cols + col, tile = added.get(col);
      if (!tile) {
        // Each row is the same all along: mostly all of them all in or all out.
        const value = coverageOf(sums[0]);
        if ((value === 0 || value === 255) && sums.subarray(0, h).every(sum => coverageOf(sum) === value)) {
          tiles[at] = value;
          continue;
        }
      }
      const out = new Uint8Array(MASK_TILE_BYTES);
      if (tile) {
        for (let y = 0, i = 0; y < h; y++) {
          let sum = sums[y], value = coverageOf(sum);
          for (const end = i + MASK_TILE; i < end; i++) {
            if (tile[i] !== 0) value = coverageOf(sum += tile[i]);
            out[i] = value;
          }
          sums[y] = sum;
        }
      } else {
        for (let y = 0; y < h; y++) out.fill(coverageOf(sums[y]), y * MASK_TILE, (y + 1) * MASK_TILE);
      }
      // (Here rather than all at once as the mask is made.)
      tiles[at] = normaliseTile(out, Math.min(MASK_TILE, width - col * MASK_TILE), h);
      gone += MASK_TILE_BYTES;
      if (gone % CHUNK_PIXELS === 0) yield;
    }
    spare.push(...added.values());
    yield;
  }
  return Mask.tiles(width, height, tiles);
}

/** What the side from `a` down to `b` adds in the `h` rows from `top`. */
function addSide(a: Point, b: Point, turn: 1 | -1, top: number, h: number, width: number, add: (x: number, y: number, amount: number) => void) {
  const from = Math.max(a.y, top), to = Math.min(b.y, top + h);
  const slope = (b.x - a.x) / (b.y - a.y);
  for (let y = Math.floor(from); y < to; y++) {
    const y0 = Math.max(from, y), y1 = Math.min(to, y + 1);
    const p = a.x + (y0 - a.y) * slope, q = a.x + (y1 - a.y) * slope;
    const left = Math.min(p, q), right = Math.max(p, q);
    // All the way down in one place, or as good as.
    if (right - left < 1e-6) {
      const x = Math.max(0, Math.floor(left)), beside = Math.max(0, left - x);
      if (x < width) add(x, y - top, (y1 - y0) * turn * (1 - beside));
      if (x + 1 < width) add(x + 1, y - top, (y1 - y0) * turn * beside);
      continue;
    }
    /** The share of the row the side goes down by for each pixel it goes across. */
    const share = ((y1 - y0) * turn) / (right - left);
    // Left of the document it has all of the row to its right.
    if (left < 0) add(0, y - top, (Math.min(0, right) - left) * share);
    for (let x = Math.max(0, Math.floor(left)); x < right && x < width; x++) {
      const l = Math.max(left, x), r = Math.min(right, x + 1);
      const beside = (l + r) / 2 - x;
      add(x, y - top, (r - l) * share * (1 - beside));
      if (x + 1 < width) add(x + 1, y - top, (r - l) * share * beside);
    }
  }
}

/** 0 to 255 for a pixel of which `share` is inside. */
const coverage = (share: number, smooth: boolean): number => (smooth ? Math.round(share * 255) : share < 0.5 ? 0 : 255);

// ── A layer's pixels ──────────────────────────────────────

/** Something with pixels to read a region of: a layer, or what several make together. */
export interface PixelSource {
  readonly width: number;
  readonly height: number;
  read(x: number, y: number, w: number, h: number): ImageData;
}

/**
 * How much a pixel drawn on a mask in any colour lets through: as much as it
 * is bright, and nothing where there is none. A grey is that very number.
 */
export function greyCoverage({ data }: ImageData): Uint8Array {
  const coverage = new Uint8Array(data.length / 4);
  for (let i = 0, p = 0; i < coverage.length; i++, p += 4) {
    coverage[i] = Math.round((0.3 * data[p] + 0.59 * data[p + 1] + 0.11 * data[p + 2]) * data[p + 3] / 255);
  }
  return coverage;
}

/** A tile that starts with the alpha of an image, which may be smaller. */
function alphaOf({ data, width, height }: ImageData): Uint8Array {
  const tile = new Uint8Array(MASK_TILE_BYTES);
  for (let y = 0, i = 3; y < height; y++) {
    for (let at = y * MASK_TILE, end = at + width; at < end; at++, i += 4) tile[at] = data[i];
  }
  return tile;
}

function* fromPixels(source: PixelSource, coverage: (image: ImageData) => Uint8Array): Generator<void, Mask> {
  const { width, height } = source;
  const tiles: MaskTile[] = [];
  for (let y = 0; y < height; y += MASK_TILE) {
    const h = Math.min(MASK_TILE, height - y);
    for (let x = 0; x < width; x += MASK_TILE) {
      const w = Math.min(MASK_TILE, width - x);
      tiles.push(normaliseTile(coverage(source.read(x, y, w, h)), w, h));
      yield;
    }
  }
  return Mask.tiles(width, height, tiles);
}

/** What is painted, its alpha as coverage. */
export function fromAlpha(source: PixelSource): Generator<void, Mask> {
  return fromPixels(source, alphaOf);
}

/** The alpha of an image that lies at (x, y) of a width × height document, and nothing around it. */
export function fromImageAt(width: number, height: number, image: ImageData, x: number, y: number): Mask {
  const cols = tilesAlong(width), rows = tilesAlong(height);
  const tiles: MaskTile[] = new Array(cols * rows).fill(0);
  const right = Math.min(width, x + image.width), bottom = Math.min(height, y + image.height);
  for (let row = Math.max(0, y >> MASK_TILE_SHIFT); row * MASK_TILE < bottom; row++) {
    const top = row * MASK_TILE, y0 = Math.max(y, top), y1 = Math.min(bottom, top + MASK_TILE);
    for (let col = Math.max(0, x >> MASK_TILE_SHIFT); col * MASK_TILE < right; col++) {
      const left = col * MASK_TILE, x0 = Math.max(x, left), x1 = Math.min(right, left + MASK_TILE);
      const tile = new Uint8Array(MASK_TILE_BYTES);
      for (let py = y0; py < y1; py++) {
        const at = (py - top) * MASK_TILE - left;
        for (let px = x0, i = ((py - y) * image.width + x0 - x) * 4 + 3; px < x1; px++, i += 4) tile[at + px] = image.data[i];
      }
      tiles[row * cols + col] = tile;
    }
  }
  return Mask.tiles(width, height, tiles);
}

/** Every pixel, wherever it is, each of whose four channels is within `tolerance` of `colour`'s. */
export function matching(
  source: PixelSource, [r, g, b, a]: readonly [number, number, number, number], tolerance: number,
): Generator<void, Mask> {
  return fromPixels(source, ({ data, width, height }) => {
    const tile = new Uint8Array(MASK_TILE_BYTES);
    for (let y = 0, i = 0; y < height; y++) {
      for (let at = y * MASK_TILE, end = at + width; at < end; at++, i += 4) {
        if (Math.abs(data[i] - r) <= tolerance && Math.abs(data[i + 1] - g) <= tolerance &&
            Math.abs(data[i + 2] - b) <= tolerance && Math.abs(data[i + 3] - a) <= tolerance) tile[at] = 255;
      }
    }
    return tile;
  });
}

// ── Neighbourhoods ────────────────────────────────────────

/** Makes each pixel of what lies within `reach` of it. A region that is all 0 or all 255 has to come out as it is. */
export interface Kernel {
  readonly reach: number;
  /**
   * `src` is a block with `reach` more pixels on each side, w × h in all, and
   * may be written over. Returns the block without them. Yields within a
   * large one.
   */
  run(src: Uint8Array, w: number, h: number): Generator<void, Uint8Array>;
}

/**
 * What lies beyond the document's edge: 'edge' takes the mask to go on as it
 * is at the nearest pixel, 'empty' to end there like anywhere else.
 */
export type Outside = 'edge' | 'empty';

/** `mask` read with what is taken to lie beyond the document. */
function readAround(mask: Mask, x: number, y: number, w: number, h: number, outside: Outside): Uint8Array {
  const out = mask.read(x, y, w, h);
  if (outside === 'empty') return out;
  const left = Math.max(0, -x), right = Math.min(w, mask.width - x);
  const top = Math.max(0, -y), bottom = Math.min(h, mask.height - y);
  if (left > 0 || right < w) {
    for (let at = top * w; at < bottom * w; at += w) {
      out.fill(out[at + left], at, at + left);
      out.fill(out[at + right - 1], at + right, at + w);
    }
  }
  for (let py = 0; py < top; py++) out.copyWithin(py * w, top * w, (top + 1) * w);
  for (let py = bottom; py < h; py++) out.copyWithin(py * w, (bottom - 1) * w, bottom * w);
  return out;
}

/** 0 or 255 if all of `bytes` (an array of its own) is that, else null. */
function uniformValue(bytes: Uint8Array): 0 | 255 | null {
  const value = bytes[0];
  if (value !== 0 && value !== 255) return null;
  const words = new Uint32Array(bytes.buffer, 0, bytes.length >> 2);
  const word = value === 0 ? 0 : 0xffffffff;
  for (let i = 0; i < words.length; i++) if (words[i] !== word) return null;
  for (let i = words.length * 4; i < bytes.length; i++) if (bytes[i] !== value) return null;
  return value;
}

/** Tiles a side of a block: the further a kernel reaches, the larger, or it would mostly read the same surroundings again. */
const blockSide = (reach: number) => (reach <= 64 ? 1 : reach <= 160 ? 2 : 4);

/**
 * The mask with `kernel` run over it, block by block. Blocks amid nothing but
 * 0 or nothing but 255 are done without it. `side` is a block's in tiles, and
 * makes no difference to the result.
 */
export function* mapNeighbourhood(
  mask: Mask, kernel: Kernel, outside: Outside, side = blockSide(kernel.reach),
): Generator<void, Mask> {
  const { width, height, cols } = mask;
  const { reach } = kernel;
  const tiles: MaskTile[] = new Array(mask.tiles.length);
  const step = side * MASK_TILE;
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const w = Math.min(step, width - x), h = Math.min(step, height - y);
      const x0 = x - reach, y0 = y - reach, x1 = x + w + reach, y1 = y + h + reach;
      let value = uniformOver(mask, Math.max(0, x0), Math.max(0, y0), Math.min(width, x1), Math.min(height, y1));
      if (value === 255 && outside === 'empty' && (x0 < 0 || y0 < 0 || x1 > width || y1 > height)) value = null;
      let block: Uint8Array | null = null;
      if (value === null) {
        const src = readAround(mask, x0, y0, x1 - x0, y1 - y0, outside);
        value = uniformValue(src);
        yield;
        if (value === null) block = yield* kernel.run(src, x1 - x0, y1 - y0);
      }
      for (let ty = 0; ty < h; ty += MASK_TILE) {
        for (let tx = 0; tx < w; tx += MASK_TILE) {
          tiles[((y + ty) / MASK_TILE) * cols + (x + tx) / MASK_TILE] = block ? cutTile(block, w, h, tx, ty) : value!;
        }
      }
      if (block) yield;
    }
  }
  return Mask.tiles(width, height, tiles);
}

/** The tile that starts at (x, y) of a w × h block. */
function cutTile(block: Uint8Array, w: number, h: number, x: number, y: number): MaskTile {
  const tw = Math.min(MASK_TILE, w - x), th = Math.min(MASK_TILE, h - y);
  const tile = new Uint8Array(MASK_TILE_BYTES);
  for (let row = 0; row < th; row++) {
    const at = (y + row) * w + x;
    tile.set(block.subarray(at, at + tw), row * MASK_TILE);
  }
  return normaliseTile(tile, tw, th);
}

/** Rows of `w` pixels that make a slice of work. */
const rowsPerSlice = (w: number) => Math.max(1, Math.floor(CHUNK_PIXELS / w));

/**
 * Close to a Gaussian of standard deviation `amount` / 2, as three box blurs
 * each way in 16 bits. The boxes' ends weigh a fraction (Gwosdek's extended
 * box), so the width is right for small amounts too.
 */
export function softenKernel(amount: number): Kernel {
  // Variances add up: a third of the whole for each of the three.
  const variance = (amount / 2) ** 2 / 3;
  const r = Math.floor((Math.sqrt(12 * variance + 1) - 1) / 2);
  const end = ((2 * r + 1) * (r * (r + 1) - 3 * variance)) / (6 * (variance - (r + 1) ** 2));
  const weight = 1 / (2 * r + 1 + 2 * end);
  const step = r + 1, reach = 3 * step;
  let a = new Uint16Array(0), b = a;
  return {
    reach,
    *run(src, w, h) {
      if (a.length < src.length) {
        a = new Uint16Array(src.length);
        b = new Uint16Array(src.length);
      }
      for (let i = 0; i < src.length; i++) a[i] = src[i] * 257;
      yield;
      const slice = rowsPerSlice(w);
      for (let pass = 1; pass <= 3; pass++) {
        // Each pass is right for `step` pixels less on each side: the reach is used up by the last.
        const from = pass * step, to = w - from;
        for (let y = 0; y < h; y++) {
          const row = y * w;
          let sum = 0;
          for (let i = row + from - r; i <= row + from + r; i++) sum += a[i];
          for (let i = row + from, last = row + to; i < last; i++) {
            b[i] = (sum + end * (a[i - step] + a[i + step])) * weight + 0.5;
            sum += a[i + step] - a[i - r];
          }
          if (y % slice === slice - 1) yield;
        }
        [a, b] = [b, a];
        yield;
      }
      const left = reach, right = w - reach;
      const sums = new Uint32Array(w);
      for (let pass = 1; pass <= 3; pass++) {
        const from = pass * step, to = h - from;
        sums.fill(0);
        for (let y = from - r; y <= from + r; y++) for (let x = left, row = y * w; x < right; x++) sums[x] += a[row + x];
        for (let y = from; y < to; y++) {
          const row = y * w, above = row - step * w, below = row + step * w, leaving = row - r * w;
          for (let x = left; x < right; x++) {
            b[row + x] = (sums[x] + end * (a[above + x] + a[below + x])) * weight + 0.5;
            sums[x] += a[below + x] - a[leaving + x];
          }
          if (y % slice === slice - 1) yield;
        }
        [a, b] = [b, a];
        yield;
      }
      const out = new Uint8Array((w - 2 * reach) * (h - 2 * reach));
      for (let y = reach, i = 0; y < h - reach; y++) {
        for (let at = y * w + left, last = y * w + right; at < last; at++) out[i++] = (a[at] + 128) / 257;
      }
      return out;
    },
  };
}

/** The part of a block in which a pass's results are right. */
interface Span { x0: number; y0: number; x1: number; y1: number }

/** The greatest within `k` pixels to either side, in one go however far that is (van Herk): groups of 2k + 1, with running maxima from both their ends. */
function* greatestAcross(a: Uint8Array, out: Uint8Array, w: number, s: Span, k: number): Generator<void, Span> {
  const n = 2 * k + 1, slice = rowsPerSlice(w);
  const back = new Uint8Array(w);
  for (let y = s.y0; y < s.y1; y++) {
    const row = y * w;
    for (let start = s.x0; start < s.x1; start += n) {
      const stop = Math.min(s.x1, start + n);
      let m = 0;
      for (let x = stop - 1; x >= start; x--) {
        const v = a[row + x];
        if (v > m) m = v;
        back[x] = m;
      }
      m = 0;
      for (let x = start; x < stop; x++) {
        const v = a[row + x];
        if (v > m) m = v;
        const b = x - 2 * k;
        if (b >= s.x0) out[row + x - k] = back[b] > m ? back[b] : m;
      }
    }
    if ((y - s.y0) % slice === slice - 1) yield;
  }
  return { ...s, x0: s.x0 + k, x1: s.x1 - k };
}

/**
 * The same along a line that goes `dx` pixels right (up to 2 either way) with
 * every `dy` rows down, counting `k` such steps to each side. A whole row is
 * worked on at once. `back` is scratch as large as `a`.
 */
function* greatestAlong(
  a: Uint8Array, out: Uint8Array, back: Uint8Array, w: number, s: Span, k: number, dx: number, dy: number,
): Generator<void, Span> {
  const n = (2 * k + 1) * dy, slice = rowsPerSlice(w);
  const next: Span = { x0: s.x0 + k * Math.abs(dx), y0: s.y0 + k * dy, x1: s.x1 - k * Math.abs(dx), y1: s.y1 - k * dy };
  // The running maxima of this row and the `dy` before it, with room for `dx` on either side.
  const PAD = 2;
  const running = Array.from({ length: dy + 1 }, () => new Uint8Array(w + 2 * PAD));
  let rows = 0;
  for (let start = s.y0; start < s.y1; start += n) {
    const stop = Math.min(s.y1, start + n);
    for (let y = stop - 1; y >= start; y--) {
      const row = y * w;
      // A line that leaves the span to the side starts afresh there; no result is wanted from it.
      const from = y + dy < stop ? row + s.x0 + Math.max(0, -dx) : row + s.x1, to = row + s.x1 - Math.max(0, dx);
      const below = dy * w + dx;
      back.set(a.subarray(row + s.x0, from), row + s.x0);
      for (let i = from; i < to; i++) {
        const v = a[i], m = back[i + below];
        back[i] = v > m ? v : m;
      }
      if (from < to) back.set(a.subarray(to, row + s.x1), to);
      if (++rows % slice === 0) yield;
    }
    for (let y = start; y < stop; y++) {
      const row = y * w, first = y - 2 * k * dy;
      const now = running[y % (dy + 1)], above = running[(y + 1) % (dy + 1)];
      if (y - dy < start) now.set(a.subarray(row + s.x0, row + s.x1), s.x0 + PAD);
      else {
        for (let i = row + s.x0, to = s.x0 + PAD, last = s.x1 + PAD; to < last; i++, to++) {
          const v = a[i], m = above[to - dx];
          now[to] = v > m ? v : m;
        }
      }
      if (first >= s.y0) {
        const to = (y - k * dy) * w, from = first * w - k * dx, end = PAD + k * dx;
        for (let x = next.x0; x < next.x1; x++) {
          const p = back[from + x], q = now[x + end];
          out[to + x] = p > q ? p : q;
        }
      }
      if (++rows % slice === 0) yield;
    }
  }
  return next;
}

/**
 * How far to go in each direction for a shape that reaches `r` pixels straight
 * on and is as near a circle as may be: a polygon with sides across and down
 * (`straight` pixels to each side), along the diagonals, and between those
 * (`slanted` steps of 2 by 1). Small ones do without some of these.
 */
function roundShape(r: number): { straight: number; diagonal: number; slanted: number } {
  let shape = { straight: r, diagonal: 0, slanted: 0 }, least = Infinity;
  // One pixel straight on at least, or the slanting lines would leave gaps.
  for (let slanted = 0; 6 * slanted < r; slanted++) {
    for (let diagonal = 0; 6 * slanted + 2 * diagonal < r; diagonal++) {
      // How far it is off the circle along the diagonals, and along the slanted lines.
      const off = Math.max(
        Math.abs(Math.SQRT2 * (r - diagonal - 2 * slanted) - r),
        Math.abs((3 * r - 2 * diagonal - 6 * slanted) / Math.sqrt(5) - r),
      );
      if (off >= least) continue;
      least = off;
      shape = { straight: r - 2 * diagonal - 6 * slanted, diagonal, slanted };
    }
  }
  return shape;
}

/**
 * The greatest coverage within `amount` pixels. The round shape it looks in is
 * put together from lines, along each of which the greatest is found in turn,
 * so a pixel takes no longer for a large amount; it is off a circle by 4% at
 * most, or by a pixel.
 */
export function growKernel(amount: number): Kernel {
  const reach = Math.max(1, Math.round(amount));
  const { straight, diagonal, slanted } = roundShape(reach);
  const lines = ([
    [straight, 0, 1], [diagonal, 1, 1], [diagonal, -1, 1], [slanted, 2, 1], [slanted, -2, 1], [slanted, 1, 2], [slanted, -1, 2],
  ] as const).filter(([k]) => k > 0);
  let spare = new Uint8Array(0), back = spare;
  return {
    reach,
    *run(src, w, h) {
      if (spare.length < src.length) {
        spare = new Uint8Array(src.length);
        back = new Uint8Array(src.length);
      }
      let a: Uint8Array = src, b: Uint8Array = spare;
      let span = yield* greatestAcross(a, b, w, { x0: 0, y0: 0, x1: w, y1: h }, straight);
      [a, b] = [b, a];
      for (const [k, dx, dy] of lines) {
        span = yield* greatestAlong(a, b, back, w, span, k, dx, dy);
        [a, b] = [b, a];
      }
      const out = new Uint8Array((w - 2 * reach) * (h - 2 * reach));
      for (let y = reach, i = 0; y < h - reach; y++, i += w - 2 * reach) out.set(a.subarray(y * w + reach, (y + 1) * w - reach), i);
      return out;
    },
  };
}

/** The least instead of the greatest: what grows then is all that isn't covered. */
export function shrinkKernel(amount: number): Kernel {
  const grown = growKernel(amount);
  const flip = (bytes: Uint8Array) => {
    for (let i = 0; i < bytes.length; i++) bytes[i] = 255 - bytes[i];
    return bytes;
  };
  return {
    reach: grown.reach,
    *run(src, w, h) {
      return flip(yield* grown.run(flip(src), w, h));
    },
  };
}

/** The edge blurred, so that softness reaches about `amount` pixels to each side of it. */
export function soften(mask: Mask, amount: number, outside: Outside): Generator<void, Mask> {
  return mapNeighbourhood(mask, softenKernel(amount), outside);
}

/** The outline moved out by `amount` pixels, as soft as it was. It is the same whatever lies beyond the document's edge. */
export function grow(mask: Mask, amount: number): Generator<void, Mask> {
  return mapNeighbourhood(mask, growKernel(amount), 'edge');
}

/** The outline moved in by `amount` pixels, as soft as it was. */
export function shrink(mask: Mask, amount: number, outside: Outside): Generator<void, Mask> {
  return mapNeighbourhood(mask, shrinkKernel(amount), outside);
}

const OUTWARD: Kernel = {
  reach: 1,
  *run(src, w, h) {
    const out = new Uint8Array((w - 2) * (h - 2));
    for (let y = 1, i = 0; y < h - 1; y++) {
      for (let at = y * w + 1, last = at + w - 2; at < last; at++, i++) {
        const v = src[at];
        if (v === 255) {
          out[i] = v;
          continue;
        }
        const share = (src[at - w - 1] + src[at - w + 1] + src[at + w - 1] + src[at + w + 1]
          + 2 * (src[at - w] + src[at + w] + src[at - 1] + src[at + 1]) + 8) >> 4;
        out[i] = share > v ? share : v;
      }
    }
    return out;
  },
};

/**
 * A hard edge smoothed on the outside only: a pixel beside it gets the share
 * its covered neighbours have of it, weighed by nearness, and none loses any.
 */
export function smoothOutward(mask: Mask): Generator<void, Mask> {
  return mapNeighbourhood(mask, OUTWARD, 'edge');
}
