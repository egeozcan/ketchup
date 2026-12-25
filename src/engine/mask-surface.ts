// src/engine/mask-surface.ts
//
// Something to draw on, for a layer's mask: a canvas of the document's size
// that holds it as opaque grey, there only while a mask is painted on. Tools
// draw on it as on any opaque layer. What they drew becomes a mask by `take`.

import type { Ctx2D } from './canvas-pool.js';
import { Mask, MASK_TILE, type MaskTile } from './mask.js';
import { putBytes, tilesIn } from './layer-mask.js';
import { greyCoverage } from './mask-ops.js';
import { allocateLayerCanvas } from '../utils/document-transform.js';
import { intersectRect, type PixelRect } from '../utils/image-diff.js';

/** `rect` as far as it is on the document, rounded out to whole pixels. */
const onPage = ({ x, y, w, h }: PixelRect, { width, height }: Mask): PixelRect | null => {
  const left = Math.floor(x), top = Math.floor(y);
  return intersectRect({ x: left, y: top, w: Math.ceil(x + w) - left, h: Math.ceil(y + h) - top }, { x: 0, y: 0, w: width, h: height });
};

/** Writes bytes of coverage, row by row, on an image as opaque grey. */
function writeGrey({ data }: ImageData, coverage: Uint8Array) {
  const pixels = new Uint32Array(data.buffer, data.byteOffset, data.length / 4);
  for (let i = 0; i < pixels.length; i++) pixels[i] = 0xff000000 | (coverage[i] * 0x010101);
}

/**
 * The mask that a canvas shows once a tool has drawn within `region` of it,
 * where it showed `mask` before: each pixel lets through as much as it is
 * bright (`greyCoverage`). Colours, and holes, are put back on the canvas as
 * the grey they count as. Tiles that come out as they were are the same ones,
 * and if all do, so is the mask.
 */
export function takeMask(ctx: Ctx2D, mask: Mask, region: readonly PixelRect[]): Mask {
  const tiles: MaskTile[] = [...mask.tiles], fresh = new Set<number>();
  for (const rect of region) {
    const box = onPage(rect, mask);
    if (!box) continue;
    for (const { index, part } of tilesIn(mask, box)) {
      const image = ctx.getImageData(part.x, part.y, part.w, part.h), coverage = greyCoverage(image);
      putBytes(tiles, fresh, index, part, (x, y) => (y - part.y) * part.w + x - part.x, coverage);
      if (isGrey(image)) continue;
      writeGrey(image, coverage);
      ctx.putImageData(image, part.x, part.y);
    }
  }
  return fresh.size ? Mask.tiles(mask.width, mask.height, tiles) : mask;
}

/** Whether every pixel is an opaque grey, which is its own brightness. */
function isGrey({ data }: ImageData): boolean {
  const pixels = new Uint32Array(data.buffer, data.byteOffset, data.length / 4);
  for (let i = 0; i < pixels.length; i++) {
    const pixel = pixels[i];
    if (pixel >>> 24 !== 255 || (pixel & 0xffffff) !== (pixel & 0xff) * 0x010101) return false;
  }
  return true;
}

export class MaskSurface {
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  private _of: Mask;
  private _shows: Mask;

  /** Throws where there is no memory for it. */
  constructor(mask: Mask) {
    this.canvas = allocateLayerCanvas(mask.width, mask.height);
    this.ctx = this.canvas.getContext('2d')!;
    this._of = this._shows = mask;
    this._write(mask);
  }

  /** The mask it is there to draw on. */
  get of(): Mask { return this._of; }

  /** What it shows, but for what was drawn since `take`: another than that once something has been lifted out of it. */
  get shows(): Mask { return this._shows; }

  /** Whether it can be brought to show a mask, which has to be of its size. */
  fits(mask: Mask): boolean { return mask.width === this._of.width && mask.height === this._of.height; }

  /** Is there for another mask of its size from now on, and shows it: only the tiles that differ are written. */
  sync(mask: Mask) {
    this._write(mask, this._shows);
    this._of = this._shows = mask;
  }

  /** What has been drawn within `region`, as the mask that shows now (`takeMask`). */
  take(region: readonly PixelRect[]): Mask {
    return this._shows = takeMask(this.ctx, this._shows, region);
  }

  /** What it shows is the layer's mask now. */
  keep() { this._of = this._shows; }

  /** The canvas shows the mask it is there for again, by whatever way it was put back. */
  restored() { this._shows = this._of; }

  release() {
    this.canvas.width = this.canvas.height = 0;
  }

  /** Writes the tiles that aren't those of `before`. */
  private _write(mask: Mask, before?: Mask) {
    const { ctx } = this;
    let image: ImageData | null = null;
    mask.tiles.forEach((tile, i) => {
      if (tile === before?.tiles[i]) return;
      const x = (i % mask.cols) * MASK_TILE, y = Math.floor(i / mask.cols) * MASK_TILE;
      if (typeof tile === 'number') {
        ctx.fillStyle = tile ? '#ffffff' : '#000000';
        ctx.fillRect(x, y, MASK_TILE, MASK_TILE);
        return;
      }
      image ??= new ImageData(MASK_TILE, MASK_TILE);
      writeGrey(image, tile);
      ctx.putImageData(image, x, y);
    });
  }
}
