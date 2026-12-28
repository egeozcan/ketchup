import { MASK_TILE, MASK_TILE_SHIFT, type Mask } from './mask.js';
import { limitPixels } from './mask-limit.js';
import { changedPixelPatch, cropImageData, intersectRect, type PixelRect } from '../utils/image-diff.js';
import type { Ctx2D } from './canvas-pool.js';

/** The side of a tile, that of a mask's, so that one of these lies under one of those. */
export const WORK_TILE = MASK_TILE;
export const WORK_TILE_SHIFT = MASK_TILE_SHIFT;

/** What 255 is in 16 bits: a value of 8 bits, times 257. */
export const FULL = 65535;

export interface WorkTile {
  /** The part of the document that it holds. */
  readonly rect: PixelRect;
  /** What was read. */
  readonly before: ImageData;
  /** Premultiplied, 16 bits a channel, in rows of WORK_TILE whatever the tile holds of the document. */
  readonly pixels: Uint16Array;
  /** Where something may have been laid, in document px, or null. */
  laid: PixelRect | null;
}

/** A 257th, rounded, in whole numbers: a frame has millions of these to do. */
const toByte = (value: number): number => (value * 255 + 32895) >> 16;

/** Straight bytes as they are worked on. */
function toWork({ data, width, height }: ImageData): Uint16Array {
  const pixels = new Uint16Array(WORK_TILE * WORK_TILE * 4);
  for (let y = 0, i = 0; y < height; y++) {
    for (let k = y * WORK_TILE * 4, end = k + width * 4; k < end; k += 4, i += 4) {
      const alpha = data[i + 3];
      if (alpha === 0) continue;
      // (Stored in whole numbers, what is added rounds it.)
      const m = alpha * 257 / 255;
      pixels[k] = data[i] * m + 0.5;
      pixels[k + 1] = data[i + 1] * m + 0.5;
      pixels[k + 2] = data[i + 2] * m + 0.5;
      pixels[k + 3] = alpha * 257;
    }
  }
  return pixels;
}

/**
 * Pixels while they are worked on, by what changes them over and over, for
 * which 8 bits are too few: premultiplied, 16 bits a channel, in tiles that are
 * read as they are first needed. One that nothing was laid on comes back as the
 * very byte it was, whatever its alpha.
 */
export class WorkTiles {
  private _tiles = new Map<number, WorkTile>();
  private readonly _cols: number;

  /** `read` gives what there is on a part of the document, which is read once, whatever becomes of it since. */
  constructor(readonly width: number, readonly height: number, private _read: (x: number, y: number, w: number, h: number) => ImageData) {
    this._cols = Math.ceil(width / WORK_TILE);
  }

  /** The tile in this column and row, which have to be on the document. */
  tile(col: number, row: number): WorkTile {
    const key = row * this._cols + col, there = this._tiles.get(key);
    if (there) return there;
    const x = col * WORK_TILE, y = row * WORK_TILE, w = Math.min(WORK_TILE, this.width - x), h = Math.min(WORK_TILE, this.height - y);
    const before = this._read(x, y, w, h), tile: WorkTile = { rect: { x, y, w, h }, before, pixels: toWork(before), laid: null };
    this._tiles.set(key, tile);
    return tile;
  }

  /** Part of what a tile holds, in document px, as it is now, in bytes. `mask` limits what has changed. */
  bytes(tile: WorkTile, part: PixelRect, mask: Mask | null = null): ImageData {
    const { rect, before, pixels } = tile, image = new ImageData(part.w, part.h), { data } = image;
    for (let y = 0, i = 0; y < part.h; y++) {
      for (let k = ((part.y - rect.y + y) * WORK_TILE + part.x - rect.x) * 4, end = k + part.w * 4; k < end; k += 4, i += 4) {
        const alpha = pixels[k + 3];
        if (alpha === FULL) {
          data[i] = toByte(pixels[k]);
          data[i + 1] = toByte(pixels[k + 1]);
          data[i + 2] = toByte(pixels[k + 2]);
          data[i + 3] = 255;
          continue;
        }
        const byte = toByte(alpha);
        // (What is too faint for a byte has no colour either.)
        if (byte === 0) continue;
        const m = 255 / alpha;
        data[i] = pixels[k] * m;
        data[i + 1] = pixels[k + 1] * m;
        data[i + 2] = pixels[k + 2] * m;
        data[i + 3] = byte;
      }
    }
    if (mask) {
      const was = cropImageData(before, { ...part, x: part.x - rect.x, y: part.y - rect.y });
      for (const _ of limitPixels(was, image, part.x, part.y, mask));
    }
    return image;
  }

  /** Puts these parts of the document on a canvas of its size, as they are now, as far as they are worked on. */
  put(ctx: Ctx2D, parts: readonly PixelRect[], mask: Mask | null = null) {
    for (const tile of this._tiles.values()) {
      if (!tile.laid) continue;
      for (const part of parts) {
        const here = intersectRect(tile.rect, part);
        if (here) ctx.putImageData(this.bytes(tile, here, mask), here.x, here.y);
      }
    }
  }

  /** Where something was laid, whatever came of it. */
  laid(): PixelRect[] {
    return [...this._tiles.values()].flatMap(({ laid }) => laid ?? []);
  }

  /** What has changed: of each tile the smallest part with all of it, before and after. */
  changes(mask: Mask | null = null): { x: number; y: number; before: ImageData; after: ImageData }[] {
    const patches: { x: number; y: number; before: ImageData; after: ImageData }[] = [];
    for (const tile of this._tiles.values()) {
      const { rect, before, laid } = tile, part = laid && (mask ? mask.bounds && intersectRect(laid, mask.bounds) : laid);
      if (!part) continue;
      const patch = changedPixelPatch(cropImageData(before, { ...part, x: part.x - rect.x, y: part.y - rect.y }), this.bytes(tile, part, mask), part.x, part.y);
      if (patch) patches.push(patch);
    }
    return patches;
  }
}
