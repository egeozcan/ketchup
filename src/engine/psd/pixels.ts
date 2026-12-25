// The pixels of a PSD's layers on the page it opens on.

import type { PixelRect } from '../../utils/image-diff.js';
import type { Slices } from '../../utils/slices.js';
import type { Mask } from '../mask.js';
import { FileBytes, openChannel, type ChannelReader } from './channels.js';
import type { FileColours, Plane, Rgb } from './colour.js';
import type { Content } from './layers.js';
import { withLook } from './masks.js';
import { drawOutline, flattened } from './outline.js';
import { readRows, type Grid, type Page } from './page.js';
import type { PsdRecord, PsdRect, PsdStructure, Span } from './read.js';

/** Makes the pixels of a page of the rows of the file's, averaged with their alpha where it is reduced. */
export class PageRows {
  /** The sums of colour times alpha, and of alpha, for the row of the page that is being made. */
  private _sums: Float64Array;

  /** Takes what is in `rect` of the file's page, which `box` of this one is of, and puts it into `to`. */
  constructor(private _page: Page, private _rect: PsdRect, private _box: PixelRect, private _to: Pick<Pixels, 'place' | 'image'>) {
    this._sums = new Float64Array(_page.scale > 1 ? _box.w * 4 : 0);
  }

  /** The row `y` of the file's page within the rectangle, after the one above it. */
  add(y: number, rgba: Uint8ClampedArray) {
    const { _page: { scale }, _box: { x }, _sums: sums, _rect: { left } } = this;
    if (scale === 1) {
      this._to.image.data.set(rgba, this._at(y));
      return;
    }
    for (let i = 0, cell = (Math.floor(left / scale) - x) * 4, rest = scale - left % scale; i < rgba.length; i += 4) {
      const a = rgba[i + 3];
      sums[cell] += rgba[i] * a;
      sums[cell + 1] += rgba[i + 1] * a;
      sums[cell + 2] += rgba[i + 2] * a;
      sums[cell + 3] += a;
      if (--rest === 0) {
        rest = scale;
        cell += 4;
      }
    }
    if ((y + 1) % scale === 0 || y + 1 === this._rect.bottom) this._finishRow(Math.floor(y / scale));
  }

  /** Where the first pixel of a row goes. */
  private _at(y: number): number {
    const { place } = this._to;
    return ((y - place.y) * place.w + this._box.x - place.x) * 4;
  }

  private _finishRow(y: number) {
    const { _page: page, _box: box, _sums: sums, _to: { image: { data } } } = this, rows = page.rowsIn(y);
    for (let i = 0, at = this._at(y); i < sums.length; i += 4, at += 4) {
      const alpha = sums[i + 3];
      if (alpha === 0) continue;
      for (let c = 0; c < 3; c++) data[at + c] = sums[i + c] / alpha;
      data[at + 3] = alpha / (rows * page.columnsIn(box.x + i / 4));
    }
    sums.fill(0);
  }
}

/** The pixels of a layer: in one place on the page, and none outside of it. */
export interface Pixels {
  place: PixelRect;
  image: ImageData;
  /** All of them could be read. */
  isWhole: boolean;
}

/** Room for what is in `box`: all of the page, unless that is little of it. */
export function roomFor(box: PixelRect, { width, height }: Page): Pick<Pixels, 'place' | 'image'> {
  const place = box.w * box.h * 4 < width * height ? box : { x: 0, y: 0, w: width, h: height };
  return { place, image: new ImageData(place.w, place.h) };
}

/** An alpha, or a mask's coverage, of any depth as a byte. */
export const byteOf = (plane: Plane): ((v: number) => number) => (plane instanceof Uint8Array ? v => v : v => Math.round(v / 257));

/** The pixels of a layer, of which `small` gets those of the grid; null if there are none on the page. */
export async function pixelsOf(
  content: Content, page: Page, structure: PsdStructure, colours: FileColours, grid: Grid, small: ImageData, slices: Slices,
): Promise<Pixels | null> {
  return content.from === 'channels' ? fromChannels(content.record, page, structure, colours, grid, small, slices) : fromColour(content, page, grid, small, slices);
}

async function fromChannels(
  record: PsdRecord, page: Page, { file, header }: PsdStructure, colours: FileColours, grid: Grid, small: ImageData, slices: Slices,
): Promise<Pixels | null> {
  const on = page.onPage(record), box = page.boxOf(record);
  if (!on || !box) return null;
  const wanted = [...Array(colours.count).keys(), -1].map(id => record.channels.find(channel => channel.id === id));
  // A small layer is read in one piece.
  const starts = wanted.flatMap(span => (span ? [span.at] : [])), ends = wanted.flatMap(span => (span ? [span.at + span.length] : []));
  const all: Span = { at: Math.min(...starts), length: Math.max(...ends) - Math.min(...starts) }, shared = all.length <= SMALL_BYTES ? new FileBytes(file, all) : null;
  const readers: (ChannelReader | null)[] = [], [across, down] = [record.right - record.left, record.bottom - record.top];
  let isWhole = true;
  for (const span of wanted) {
    const reader = span ? await openChannel(shared ?? new FileBytes(file, span), span, across, down, header, slices) : null;
    if (span && (!reader || reader === 'damaged')) isWhole = false;
    readers.push(reader === 'damaged' ? null : reader);
  }
  const to = roomFor(box, page), made = new PageRows(page, on, box, to), count = on.right - on.left, rgba = new Uint8ClampedArray(count * 4), hasAlpha = wanted.at(-1) !== undefined;
  if (!hasAlpha) for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
  const areRead = await readRows(readers, record, page, header, slices, (y, rows, planes) => {
    const byte = byteOf(planes[0]);
    for (let row = 0; row < rows; row++) {
      const from = row * across + on.left - record.left, parts = planes.map(plane => plane.subarray(from, from + count));
      colours.paint(parts, count, rgba, 0);
      if (hasAlpha) for (let i = 0, alpha = parts.at(-1)!; i < count; i++) rgba[i * 4 + 3] = byte(alpha[i]);
      made.add(y + row, rgba);
      grid.take(small, y + row, on.left, rgba, count);
    }
  });
  return { ...to, isWhole: isWhole && areRead };
}

/** Up to so many bytes the channels of a layer are read at once. */
const SMALL_BYTES = 1024 * 1024;

async function fromColour({ colour, edge }: Content & { from: 'colour' }, page: Page, grid: Grid, small: ImageData, slices: Slices): Promise<Pixels | null> {
  let mask: Mask | null = null;
  if (edge) {
    const flat = await slices.run(flattened(edge.outline, page.exact));
    if (!flat) return null;
    mask = await withLook(await slices.run(drawOutline(flat, page.width, page.height)), edge.look, page, slices);
  }
  const box = mask ? mask.bounds : { x: 0, y: 0, w: page.width, h: page.height };
  if (!box) return null;
  const { place, image } = roomFor(box, page), pixels = new Uint32Array(image.data.buffer), [r, g, b] = colour, opaque = b << 16 | g << 8 | r;
  // (Little-endian, as every browser's machine is: alpha is the highest byte.)
  const paint = (to: Uint32Array, coverage: Uint8Array, at: number) => {
    for (let i = 0; i < coverage.length; i++) to[at + i] = coverage[i] && (coverage[i] << 24 | opaque);
  };
  for (let y = 0; y < place.h; y += ROWS_AT_ONCE) {
    const rows = Math.min(ROWS_AT_ONCE, place.h - y);
    if (mask) paint(pixels, mask.read(place.x, place.y + y, place.w, rows), y * place.w);
    else pixels.fill((255 << 24 | opaque) >>> 0, y * place.w, (y + rows) * place.w);
    await slices.pause();
  }
  const seen = new Uint32Array(small.data.buffer);
  if (mask) paint(seen, grid.mask(mask, page).read(0, 0, grid.width, grid.height), 0);
  else seen.fill((255 << 24 | opaque) >>> 0);
  return { place, image, isWhole: true };
}

const ROWS_AT_ONCE = 256;
