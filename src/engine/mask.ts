// src/engine/mask.ts
//
// How much of each pixel of a document counts, 0 to 255: what is selected
// now, and what a layer mask shows later. A mask is a value. Nothing writes to
// one once it is made: history keeps references to masks, a stroke holds the
// one it began with, and operations (mask-ops.ts) share the tiles they leave
// alone. "Nothing is selected" is null, not an empty mask; an empty one is
// valid all the same (a layer mask that hides everything).

import { unionRect, type PixelRect } from '../utils/image-diff.js';

/** Tile side in pixels; a power of two, so a pixel's tile is a shift away. */
export const MASK_TILE_SHIFT = 8;
export const MASK_TILE = 1 << MASK_TILE_SHIFT;
/** Coverage bytes of one tile. */
export const MASK_TILE_BYTES = MASK_TILE * MASK_TILE;
const WITHIN = MASK_TILE - 1;

/**
 * 0 or 255 where the whole tile is that, else MASK_TILE × MASK_TILE bytes row
 * by row, in an array of its own. The bytes of a tile that lie beyond the
 * document's edge mean nothing: whoever reads a tile clips it.
 */
export type MaskTile = 0 | 255 | Uint8Array;

/** Tiles along a document side of `length` pixels. */
export const tilesAlong = (length: number) => Math.ceil(length / MASK_TILE);

/** What a tile's bytes hold within the part that is on the document. */
interface TileFacts {
  /** That part, for which the rest is true. */
  w: number;
  h: number;
  peak: number;
  /** The box of coverage above 0: left, top, right, bottom (the last two just past it). */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Everything in that box is 255. */
  full: boolean;
}

/** Kept by the array, so a mask that shares most tiles with another reads only the new ones. */
const known = new WeakMap<Uint8Array, TileFacts>();

function factsOf(tile: Uint8Array, w: number, h: number): TileFacts {
  const cached = known.get(tile);
  if (cached && cached.w === w && cached.h === h) return cached;
  // Four pixels at a time where they are all 0 or all 255, as most are.
  const words = new Uint32Array(tile.buffer, tile.byteOffset, MASK_TILE_BYTES / 4);
  let peak = 0, x0 = w, y0 = h, x1 = 0, y1 = 0, whole = 0;
  for (let y = 0; y < h; y++) {
    const row = y * MASK_TILE;
    let first = w, last = -1;
    for (let x = 0; x < w; x++) {
      if ((x & 3) === 0 && x + 4 <= w) {
        const word = words[(row + x) >> 2];
        if (word === 0) {
          x += 3;
          continue;
        }
        if (word === 0xffffffff) {
          if (first === w) first = x;
          x += 3;
          last = x;
          whole += 4;
          continue;
        }
      }
      const v = tile[row + x];
      if (v === 0) continue;
      if (first === w) first = x;
      last = x;
      if (v === 255) whole++;
      else if (v > peak) peak = v;
    }
    if (last < 0) continue;
    if (first < x0) x0 = first;
    if (last >= x1) x1 = last + 1;
    if (y0 === h) y0 = y;
    y1 = y + 1;
  }
  if (whole > 0) peak = 255;
  const facts = { w, h, peak, x0, y0, x1, y1, full: peak > 0 && whole === (x1 - x0) * (y1 - y0) };
  known.set(tile, facts);
  return facts;
}

/** The tile as a mask holds it: its bytes, or 0 or 255 if the w × h part on the document is all that. */
export function normaliseTile(tile: MaskTile, w: number, h: number): MaskTile {
  if (typeof tile === 'number') return tile;
  const facts = factsOf(tile, w, h);
  if (facts.peak === 0) return 0;
  return facts.full && facts.x1 - facts.x0 === w && facts.y1 - facts.y0 === h ? 255 : tile;
}

/**
 * Coverage of a region, row by row, from tiles of any side; 0 beyond the
 * width × height they cover.
 */
export function readTiles(
  tiles: readonly MaskTile[], side: number, width: number, height: number,
  x: number, y: number, w: number, h: number,
): Uint8Array {
  const out = new Uint8Array(w * h);
  const cols = Math.ceil(width / side);
  const left = Math.max(0, x), top = Math.max(0, y);
  const right = Math.min(width, x + w), bottom = Math.min(height, y + h);
  if (left >= right) return out;
  for (let row = Math.floor(top / side); row * side < bottom; row++) {
    const from = Math.max(top, row * side), to = Math.min(bottom, (row + 1) * side);
    for (let col = Math.floor(left / side); col * side < right; col++) {
      const tile = tiles[row * cols + col];
      if (tile === 0) continue;
      const a = Math.max(left, col * side), b = Math.min(right, (col + 1) * side);
      for (let py = from; py < to; py++) {
        const at = (py - y) * w + a - x;
        if (tile === 255) out.fill(255, at, at + b - a);
        else {
          const start = (py - row * side) * side - col * side;
          out.set(tile.subarray(start + a, start + b), at);
        }
      }
    }
  }
  return out;
}

export class Mask {
  /** The document's size. */
  readonly width: number;
  readonly height: number;
  /** Rows of `cols` tiles, top to bottom. */
  readonly tiles: readonly MaskTile[];
  readonly cols: number;
  readonly rows: number;
  /** The exact box of coverage above 0; null when there is none. */
  readonly bounds: PixelRect | null;
  /** Everything in `bounds` is 255: the mask is a rectangle of whole pixels. */
  readonly solid: boolean;
  /** Every pixel of the document is 255. */
  readonly everything: boolean;
  /**
   * The coverage from which a pixel counts as inside, for the outline and for
   * presses: 128, or where a soft mask has no pixel of that, half its peak.
   */
  readonly level: number;
  /** What its tile arrays take in memory, one that stands in several places once. */
  readonly bytes: number;

  private constructor(width: number, height: number, tiles: readonly MaskTile[]) {
    this.width = width;
    this.height = height;
    this.tiles = tiles;
    this.cols = tilesAlong(width);
    this.rows = tilesAlong(height);
    let x0 = width, y0 = height, x1 = 0, y1 = 0, peak = 0;
    this._eachTile((tile, x, y, w, h) => {
      if (tile === 0) return;
      const facts = tile === 255 ? null : factsOf(tile, w, h);
      peak = Math.max(peak, facts ? facts.peak : 255);
      x0 = Math.min(x0, x + (facts?.x0 ?? 0));
      y0 = Math.min(y0, y + (facts?.y0 ?? 0));
      x1 = Math.max(x1, x + (facts?.x1 ?? w));
      y1 = Math.max(y1, y + (facts?.y1 ?? h));
    });
    this.bounds = peak === 0 ? null : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    let solid = peak === 255;
    if (solid) {
      this._eachTile((tile, x, y, w, h) => {
        if (tile === 255) return;
        // The part of the box this tile holds has to be the tile's own box, and full.
        const l = Math.max(x, x0), t = Math.max(y, y0), r = Math.min(x + w, x1), b = Math.min(y + h, y1);
        if (l >= r || t >= b) return;
        if (tile === 0) { solid = false; return; }
        const f = factsOf(tile, w, h);
        if (!f.full || x + f.x0 !== l || y + f.y0 !== t || x + f.x1 !== r || y + f.y1 !== b) solid = false;
      });
    }
    this.solid = solid;
    this.everything = solid && x1 - x0 === width && y1 - y0 === height;
    this.level = peak === 0 || peak >= 128 ? 128 : Math.ceil(peak / 2);
    this.bytes = new Set(tiles.filter(tile => typeof tile !== 'number')).size * MASK_TILE_BYTES;
  }

  /** The exact box of coverage below 255; null when there is none. (Without a mask of the opposite, for which there may be no memory.) */
  hiddenBounds(): PixelRect | null {
    let box: PixelRect | null = null;
    this._eachTile((tile, x, y, w, h) => {
      if (tile === 255) return;
      const opposite = tile === 0 ? null : new Uint8Array(new Uint32Array(tile.buffer, tile.byteOffset, MASK_TILE_BYTES / 4).map(word => ~word).buffer);
      const facts = opposite && factsOf(opposite, w, h);
      if (facts?.peak === 0) return;
      const own = facts ? { x: x + facts.x0, y: y + facts.y0, w: facts.x1 - facts.x0, h: facts.y1 - facts.y0 } : { x, y, w, h };
      box = box ? unionRect(box, own) : own;
    });
    return box;
  }

  private _eachTile(visit: (tile: MaskTile, x: number, y: number, w: number, h: number) => void) {
    for (let row = 0, i = 0; row < this.rows; row++) {
      const y = row * MASK_TILE, h = Math.min(MASK_TILE, this.height - y);
      for (let col = 0; col < this.cols; col++, i++) {
        const x = col * MASK_TILE;
        visit(this.tiles[i], x, y, Math.min(MASK_TILE, this.width - x), h);
      }
    }
  }

  /** From tiles, row by row; ones that are all 0 or all 255 are kept as that number. */
  static tiles(width: number, height: number, tiles: readonly MaskTile[]): Mask {
    const cols = tilesAlong(width);
    if (tiles.length !== cols * tilesAlong(height)) throw new RangeError(`${tiles.length} tiles for a ${width}\u00d7${height} mask`);
    return new Mask(width, height, tiles.map((tile, i) => normaliseTile(tile,
      Math.min(MASK_TILE, width - (i % cols) * MASK_TILE),
      Math.min(MASK_TILE, height - Math.floor(i / cols) * MASK_TILE))));
  }

  /** A rectangle of whole pixels, as far as it is on the document. */
  static rect(width: number, height: number, rect: PixelRect): Mask {
    const cols = tilesAlong(width), rows = tilesAlong(height);
    const tiles: MaskTile[] = new Array(cols * rows).fill(0);
    // The tiles along a side are alike, so they share an array: the marquee
    // is by far the most common mask, and history holds many.
    const alike = new Map<string, Uint8Array>();
    for (let row = 0, i = 0; row < rows; row++) {
      const y = row * MASK_TILE, h = Math.min(MASK_TILE, height - y);
      const top = Math.max(0, rect.y - y), bottom = Math.min(h, rect.y + rect.h - y);
      for (let col = 0; col < cols; col++, i++) {
        const x = col * MASK_TILE, w = Math.min(MASK_TILE, width - x);
        const left = Math.max(0, rect.x - x), right = Math.min(w, rect.x + rect.w - x);
        if (left >= right || top >= bottom) continue;
        if (left === 0 && top === 0 && right === w && bottom === h) {
          tiles[i] = 255;
          continue;
        }
        const key = [left, top, right, bottom, w, h].join();
        let tile = alike.get(key);
        if (!tile) {
          tile = new Uint8Array(MASK_TILE_BYTES);
          for (let py = top; py < bottom; py++) tile.fill(255, py * MASK_TILE + left, py * MASK_TILE + right);
          alike.set(key, tile);
        }
        tiles[i] = tile;
      }
    }
    return new Mask(width, height, tiles);
  }

  /** Coverage of the pixel that holds this point; 0 outside the document. */
  at(x: number, y: number): number {
    const px = Math.floor(x), py = Math.floor(y);
    if (px < 0 || py < 0 || px >= this.width || py >= this.height) return 0;
    const tile = this.tiles[(py >> MASK_TILE_SHIFT) * this.cols + (px >> MASK_TILE_SHIFT)];
    return typeof tile === 'number' ? tile : tile[((py & WITHIN) << MASK_TILE_SHIFT) + (px & WITHIN)];
  }

  /** Coverage of a region, row by row; 0 outside the document. */
  read(x: number, y: number, w: number, h: number): Uint8Array {
    return readTiles(this.tiles, MASK_TILE, this.width, this.height, x, y, w, h);
  }

  /** Whether a region holds any coverage at all. */
  touches(rect: PixelRect): boolean {
    const { bounds } = this;
    if (!bounds) return false;
    const x0 = Math.max(bounds.x, Math.floor(rect.x)), y0 = Math.max(bounds.y, Math.floor(rect.y));
    const x1 = Math.min(bounds.x + bounds.w, Math.ceil(rect.x + rect.w)), y1 = Math.min(bounds.y + bounds.h, Math.ceil(rect.y + rect.h));
    if (x0 >= x1 || y0 >= y1) return false;
    if (this.solid) return true;
    for (let row = y0 >> MASK_TILE_SHIFT; row * MASK_TILE < y1; row++) {
      for (let col = x0 >> MASK_TILE_SHIFT; col * MASK_TILE < x1; col++) {
        const tile = this.tiles[row * this.cols + col];
        if (tile === 0) continue;
        if (tile === 255) return true;
        const x = col * MASK_TILE, y = row * MASK_TILE;
        const right = Math.min(MASK_TILE, x1 - x);
        for (let py = Math.max(0, y0 - y), bottom = Math.min(MASK_TILE, y1 - y); py < bottom; py++) {
          for (let i = py * MASK_TILE + Math.max(0, x0 - x), end = py * MASK_TILE + right; i < end; i++) if (tile[i] !== 0) return true;
        }
      }
    }
    return false;
  }
}

/** The mask of these greys, one byte a pixel, row by row; `read(0, 0, width, height)` gives them back. */
export function greyMask(bytes: Uint8Array, width: number, height: number): Mask {
  if (bytes.length !== width * height) throw new RangeError(`${bytes.length} bytes for a ${width}\u00d7${height} mask`);
  const cols = tilesAlong(width);
  return Mask.tiles(width, height, Array.from({ length: cols * tilesAlong(height) }, (_, i) => {
    const left = (i % cols) * MASK_TILE, top = Math.floor(i / cols) * MASK_TILE;
    const tile = new Uint8Array(MASK_TILE_BYTES), w = Math.min(MASK_TILE, width - left), h = Math.min(MASK_TILE, height - top);
    for (let y = 0; y < h; y++) {
      const start = (top + y) * width + left;
      tile.set(bytes.subarray(start, start + w), y * MASK_TILE);
    }
    return tile;
  }));
}
