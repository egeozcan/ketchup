// The picture of the whole that a program saves in a PSD besides the layers.

import type { Slices } from '../../utils/slices.js';
import { AdobeParseError } from '../adobe/errors.js';
import { ByteReader } from '../adobe/reader.js';
import { openPicture, type ChannelReader } from './channels.js';
import type { FileColours, Plane } from './colour.js';
import { Grid, readRows, type Page } from './page.js';
import { PageRows, byteOf, roomFor } from './pixels.js';
import { RESOURCE, type PsdRect, type PsdStructure } from './read.js';

/** What the channels are that come after the colours. */
export interface ExtraChannels {
  /** The first says how opaque the picture is. */
  hasAlpha: boolean;
  /** The names of inks of their own, which show in Photoshop. */
  spots: string[];
  /** Any other is a selection that was saved. */
  hasSelections: boolean;
}

/** Reads what a resource lists; what can't be read ends the list. */
function listIn<T>(bytes: Uint8Array | null | undefined, before: number, next: (r: ByteReader) => T): T[] {
  const list: T[] = [];
  if (!bytes) return list;
  try {
    const r = new ByteReader(bytes);
    r.skip(before);
    while (r.remaining) list.push(next(r));
  } catch (err) {
    if (!(err instanceof AdobeParseError)) throw err;
  }
  return list;
}

const SPOT = 2;

export function extraChannels({ header, resources, saysSeeThrough }: PsdStructure, colours: FileColours): ExtraChannels {
  const extra = header.channels - colours.count, of = (id: number) => resources.get(id);
  const ids = listIn(of(RESOURCE.alphaIds), 0, r => r.u32()), unicode = listIn(of(RESOURCE.unicodeAlphaNames), 0, r => r.unicode(4096));
  const names = unicode.length ? unicode : listIn(of(RESOURCE.alphaNames), 0, r => r.pascal());
  // Each with a colour of 10 bytes and how opaque that is before its kind.
  const kinds = listIn(of(RESOURCE.displayInfo), 4, r => {
    r.skip(12);
    return r.u8();
  });
  const hasAlpha = extra > 0 && (saysSeeThrough || ids[0] === 0 || extra > Math.max(names.length, ids.length));
  // The names may leave out that one.
  const unnamed = Math.max(0, extra - Math.max(names.length, kinds.length)), spots: string[] = [];
  let selections = 0;
  for (let i = hasAlpha ? 1 : 0; i < extra; i++) {
    if (kinds[i - unnamed] === SPOT) spots.push(names[i - unnamed] || 'Spot colour');
    else selections++;
  }
  return { hasAlpha, spots, hasSelections: selections > 0 };
}

/** Whether the file has a picture: with "Maximise compatibility" off, Photoshop writes only white. */
export function hasPicture({ resources, picture }: PsdStructure): boolean {
  const version = resources.get(RESOURCE.version);
  return picture.length > 2 && !(version && version.length >= 5 && version[4] === 0);
}

/** The file's own picture. */
export class OwnPicture {
  /** What `saved` has found out: the colours are as over white, where that shows through. */
  private _isOverWhite: boolean | null = null;

  constructor(private _structure: PsdStructure, private _colours: FileColours, private _hasAlpha: boolean) {}

  private get _whole(): PsdRect {
    const { width, height } = this._structure.header;
    return { left: 0, top: 0, right: width, bottom: height };
  }

  private _open(slices: Slices): Promise<{ readers: ChannelReader[]; isCut: boolean }> {
    const { file, picture, header } = this._structure;
    return openPicture(file, picture, header, this._colours.count + (this._hasAlpha ? 1 : 0), slices);
  }

  /** Goes through all rows, and says whether they are all there. */
  private async _read(readers: readonly ChannelReader[], page: Page, slices: Slices, take: (y: number, planes: readonly Plane[]) => void): Promise<boolean> {
    const { header } = this._structure, { width } = header;
    if (!readers.length) return false;
    return readRows(readers, this._whole, page, header, slices, (y, rows, planes) => {
      for (let row = 0; row < rows; row++) take(y + row, planes.map(plane => plane.subarray(row * width, (row + 1) * width)));
    });
  }

  /** The colours and alpha of a row as RGBA. Where they are as over white, that is taken out of `planes` first. */
  private _paint(planes: readonly Plane[], length: number, rgba: Uint8ClampedArray) {
    const { _colours: colours } = this, alpha = this._hasAlpha ? planes[colours.count] : null;
    if (alpha && this._isOverWhite) takeOutWhite(planes.slice(0, colours.count), alpha, length, colours.most);
    colours.paint(planes, length, rgba, 0);
    const byte = byteOf(planes[0]);
    for (let i = 0; i < length; i++) rgba[i * 4 + 3] = alpha ? byte(alpha[i]) : colours.isSeeThrough(planes[0][i]) ? 0 : 255;
  }

  /** The pixels of a grid, or null if it is damaged. */
  async saved(page: Page, grid: Grid, slices: Slices): Promise<ImageData | null> {
    const { readers, isCut } = await this._open(slices);
    if (!isCut) return this._sampled(readers, page, grid, slices);
    // A header can say of any small file that it has a page it takes a minute to go through.
    for (const reader of readers) reader.close();
    return null;
  }

  private async _sampled(readers: readonly ChannelReader[], page: Page, grid: Grid, slices: Slices): Promise<ImageData | null> {
    const { columns, rows, width, height } = grid, { count, most } = this._colours, image = grid.image();
    // The numbers as the file has them, until all rows have been seen.
    const found: Plane[] = Array.from({ length: count + (this._hasAlpha ? 1 : 0) }, () => (most > 255 ? new Uint16Array(width * height) : new Uint8Array(width * height)));
    let next = 0, soft = 0, below = 0;
    const isWhole = await this._read(readers, page, slices, (y, planes) => {
      if (this._hasAlpha) {
        const counted = countBelowWhite(planes.slice(0, count), planes[count], most);
        soft += counted.soft;
        below += counted.below;
      }
      if (rows[next] !== y) return;
      planes.forEach((plane, i) => columns.forEach((x, column) => { found[i][next * width + column] = plane[x]; }));
      next++;
    });
    this._isOverWhite = below <= soft / 1000;
    if (!isWhole) return null;
    this._paint(found, width * height, image.data);
    return image;
  }

  /** All of it on a page, and the pixels of a grid, as far as it could be read. */
  async flat(page: Page, grid: Grid, slices: Slices): Promise<{ image: ImageData; small: ImageData; isWhole: boolean; isCut: boolean }> {
    if (this._isOverWhite === null) await this._sampled((await this._open(slices)).readers, page, new Grid(page, 1, 1), slices);
    const { fullWidth, fullHeight, width, height } = page, box = { x: 0, y: 0, w: width, h: height }, to = roomFor(box, page), small = grid.image();
    const made = new PageRows(page, this._whole, box, to), rgba = new Uint8ClampedArray(fullWidth * 4);
    const { readers, isCut } = await this._open(slices);
    const isWhole = await this._read(readers, page, slices, (y, planes) => {
      this._paint(planes, fullWidth, rgba);
      made.add(y, rgba);
      grid.take(small, y, 0, rgba, fullWidth);
      slices.progress(y + 1, fullHeight);
    });
    return { image: to.image, small, isWhole, isCut };
  }
}

/** Of the pixels that are half see-through, how many are darker than they could be over white (by more than two levels of 255, for rounding). */
function countBelowWhite(colours: readonly Plane[], alpha: Plane, most: number): { soft: number; below: number } {
  const slack = 2 * most / 255;
  let soft = 0, below = 0;
  for (let i = 0; i < alpha.length; i++) {
    const a = alpha[i];
    if (a === 0 || a === most) continue;
    soft++;
    for (const plane of colours) {
      if (plane[i] < most - a - slack) {
        below++;
        break;
      }
    }
  }
  return { soft, below };
}

/** Makes of colours that were laid on white, where they are half see-through, what they were before; laid on it again they are the same. */
function takeOutWhite(colours: readonly Plane[], alpha: Plane, length: number, most: number) {
  for (let i = 0; i < length; i++) {
    const a = alpha[i];
    if (a === most) continue;
    for (const plane of colours) plane[i] = a === 0 ? 0 : Math.max(0, Math.min(most, Math.round((plane[i] - (most - a)) * most / a)));
  }
}
