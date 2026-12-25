// The page a PSD opens on, which may be smaller than its own, the rows of
// channels on it, and single pixels of it.

import type { PixelRect } from '../../utils/image-diff.js';
import type { Slices } from '../../utils/slices.js';
import { greyMask, type Mask } from '../mask.js';
import type { ChannelReader } from './channels.js';
import type { Plane } from './colour.js';
import type { PsdHeader, PsdRect } from './read.js';

/** A page on which each pixel is the average of `scale` by `scale` of the file's, or of as many as there are at its right and bottom edge. */
export class Page {
  readonly width: number;
  readonly height: number;

  constructor(readonly fullWidth: number, readonly fullHeight: number, readonly scale: number) {
    this.width = Math.ceil(fullWidth / scale);
    this.height = Math.ceil(fullHeight / scale);
  }

  /** The size the file's page has on this one, in parts of pixels: outlines are fractions of that. */
  get exact(): { width: number; height: number } {
    return { width: this.fullWidth / this.scale, height: this.fullHeight / this.scale };
  }

  /** What of a rectangle in the file is on its page, or null if nothing is. */
  onPage({ left, top, right, bottom }: PsdRect): PsdRect | null {
    const on = { left: Math.max(0, left), top: Math.max(0, top), right: Math.min(this.fullWidth, right), bottom: Math.min(this.fullHeight, bottom) };
    return on.left < on.right && on.top < on.bottom ? on : null;
  }

  /** The pixels of this page that a rectangle in the file has a part in. */
  boxOf(rect: PsdRect): PixelRect | null {
    const on = this.onPage(rect);
    if (!on) return null;
    const x = Math.floor(on.left / this.scale), y = Math.floor(on.top / this.scale);
    return { x, y, w: Math.ceil(on.right / this.scale) - x, h: Math.ceil(on.bottom / this.scale) - y };
  }

  /** How many of the file's columns (or rows) are in one of this page's. */
  columnsIn(x: number): number {
    return Math.min(this.scale, this.fullWidth - x * this.scale);
  }

  rowsIn(y: number): number {
    return Math.min(this.scale, this.fullHeight - y * this.scale);
  }
}

/** How many samples of a channel are read at a time. */
const STRIP_SAMPLES = 1024 * 1024;

/**
 * Reads the rows of a rectangle that are on the page, from channels side by
 * side, each of which starts at the rectangle's corner, and gives them to
 * `take` a few at a time: where they are on the file's page, and whole rows of
 * the rectangle for each channel, of one that isn't there all 0. Says whether
 * all could be read, and closes the channels.
 */
export async function readRows(
  readers: readonly (ChannelReader | null)[], rect: PsdRect, page: Page, { depth }: PsdHeader, slices: Slices,
  take: (y: number, rows: number, planes: readonly Plane[]) => void,
): Promise<boolean> {
  const on = page.onPage(rect), width = rect.right - rect.left;
  let isWhole = true;
  try {
    if (!on) return true;
    const atOnce = Math.min(on.bottom - on.top, Math.max(1, Math.floor(STRIP_SAMPLES / width)));
    const planes = readers.map(() => (depth > 8 ? new Uint16Array(width * atOnce) : new Uint8Array(width * atOnce)));
    for (const reader of readers) await reader?.skip(on.top - rect.top);
    for (let y = on.top; y < on.bottom; y += atOnce) {
      const rows = Math.min(atOnce, on.bottom - y);
      for (const [i, reader] of readers.entries()) if (reader && !await reader.read(rows, planes[i])) isWhole = false;
      take(y, rows, planes);
      await slices.pause();
    }
    return isWhole;
  } finally {
    for (const reader of readers) reader?.close();
  }
}

/**
 * Single pixels of the file's page, some hundred along each side, by which its
 * own picture is compared with what the layers make. Averages of each layer
 * would be finer to look at, but make another picture: a line and the edge it
 * covers, each averaged, no longer cover each other.
 */
export class Grid {
  /** The columns and rows of the file's page that they are from. */
  readonly columns: Int32Array;
  readonly rows: Int32Array;

  constructor({ fullWidth, fullHeight }: Page, readonly width: number, readonly height: number) {
    const spread = (count: number, length: number) => Int32Array.from({ length: count }, (_, i) => Math.floor((i + 0.5) * length / count));
    this.columns = spread(width, fullWidth);
    this.rows = spread(height, fullHeight);
  }

  image(): ImageData {
    return new ImageData(this.width, this.height);
  }

  /** Puts those into `image` that are among `count` pixels of row `y` from `x` on. */
  take({ data }: ImageData, y: number, x: number, rgba: Uint8ClampedArray, count: number) {
    const { columns, rows, width } = this, row = firstFrom(rows, y);
    if (rows[row] !== y) return;
    const from = new Uint32Array(rgba.buffer, rgba.byteOffset, count), to = new Uint32Array(data.buffer, row * width * 4, width);
    for (let i = firstFrom(columns, x); i < width && columns[i] < x + count; i++) to[i] = from[columns[i] - x];
  }

  /** The same of a mask: `levels` are up to `most`, those of row `y` from `x` on. */
  takeLevels(seen: Uint8Array, y: number, x: number, levels: Plane, most: number) {
    const { columns, rows, width } = this, row = firstFrom(rows, y);
    if (rows[row] !== y) return;
    for (let i = firstFrom(columns, x); i < width && columns[i] < x + levels.length; i++) seen[row * width + i] = Math.round(levels[columns[i] - x] * 255 / most);
  }

  /** Those of a mask of `page`, as a mask of an image of them. */
  mask(mask: Mask, { scale }: Page): Mask {
    const { columns, rows, width, height } = this, grey = new Uint8Array(width * height);
    for (let row = 0, i = 0; row < height; row++) {
      const y = rows[row] / scale;
      for (let column = 0; column < width; column++, i++) grey[i] = mask.at(columns[column] / scale, y);
    }
    return greyMask(grey, width, height);
  }
}

/** The first of these, which go up, that isn't less than `value`. */
function firstFrom(sorted: Int32Array, value: number): number {
  let low = 0, high = sorted.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (sorted[middle] < value) low = middle + 1;
    else high = middle;
  }
  return low;
}
