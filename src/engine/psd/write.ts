// Writes the layers of a drawing as a PSD: 8 bits per colour, sRGB, packed as
// Photoshop packs by default, with the picture that they make for whatever
// only shows that. Of the drawing a few rows are read at a time, each once,
// and of what is written one layer at most is in memory.

import { FileProblem, TOO_LARGE_FOR_PSD } from '../../files/file-problem.js';
import { canvasToBlob, freeCanvas, makeLayerCanvas } from '../../utils/canvas-helpers.js';
import { EXPORT_FORMATS } from '../../utils/export-image.js';
import type { PixelRect } from '../../utils/image-diff.js';
import { Slices, type SliceOptions } from '../../utils/slices.js';
import type { Layer, LayerMask, PixelLayer } from '../../types.js';
import { mostPacked, packRow, packRun } from '../adobe/packbits.js';
import { ByteWriter } from '../adobe/writer.js';
import { FilterCells } from '../filter-cells.js';
import { maskBox } from '../layer-mask.js';
import { stackTree } from '../layer-tree.js';
import { placed } from '../stack-draft.js';
import { STACK_TILE, renderStack, type StackSource } from '../stack-renderer.js';
import { liveSource, type LiveContent } from '../stack-source.js';
import { srgbProfile } from './icc.js';
import { DIVIDER, HIDDEN, LOCKS_ALPHA, LOCK_ALPHA } from './layers.js';
import { OFF, UNLINKED } from './masks.js';
import { PASSED } from './modes.js';
import { outgoing, type OutRecord } from './outgoing.js';
import { RESOURCE } from './read.js';

/** What a PSD is made of. */
export interface PsdDrawing {
  width: number;
  height: number;
  /** With their masks as they are to be. */
  layers: readonly Layer[];
  /** What is to be on their canvases and isn't yet. */
  live?: LiveContent | null;
  /** Whether it is still what it was, for one that may be changed meanwhile. */
  isCurrent?(): boolean;
}

/** The most that lengths in a PSD can say, and still be read by all that count with a sign. */
const MOST_BYTES = 0x7fffffff;
/** About how many pixels are read and packed in one go: a few milliseconds' worth. */
const PIXELS_AT_ONCE = 1 << 18;
/** What is packed is marked so, and what is empty as not packed. */
const PACKED = [0, 1], RAW = new Uint8Array(2);
/** The channels in the order in which a layer has them: alpha first, and where each is among a pixel's bytes. */
const CHANNELS = [{ id: -1, at: 3 }, { id: 0, at: 0 }, { id: 1, at: 1 }, { id: 2, at: 2 }], MASK = -2;

/** The drawing as a PSD, or null if it was changed before all of it was read. Fails with a `FileProblem` if it would be too large. */
export async function writePsd(drawing: PsdDrawing, options: SliceOptions = {}): Promise<Blob | null> {
  try {
    return await new Writing(drawing, options).run();
  } catch (err) {
    if (err instanceof WasChanged) return null;
    throw err;
  }
}

class WasChanged extends Error {}

/** Rows of a picture, from `y` down. */
interface Rows {
  y: number;
  image: ImageData;
}

/** A channel's data as they are in the file. */
interface Channel {
  id: number;
  bytes: number;
}

interface Written {
  record: OutRecord;
  rect: PixelRect;
  maskRect: PixelRect | null;
  channels: Channel[];
  data: Blob;
}

const NOWHERE: PixelRect = { x: 0, y: 0, w: 0, h: 0 };

class Writing {
  private _slices: Slices;
  private _source: StackSource;
  private _bytes = 0;
  private _rowsDone = 0;
  /** How many times the page is gone through: for each that has pixels, and for what they make. */
  private _pictures = 1;

  constructor(private _drawing: PsdDrawing, private _options: SliceOptions) {
    const { width, height, live = null, layers } = _drawing;
    this._slices = new Slices(_options);
    this._source = liveSource(width, height, live, layers);
  }

  async run(): Promise<Blob> {
    const { width, height, layers } = this._drawing, { records } = outgoing(layers), written: Written[] = [];
    this._pictures += records.filter(({ content }) => content).length;
    for (const record of records) written.push(await this._layer(record));
    const picture = await this._picture(), small = await picture.small.jpeg();
    this._options.signal?.throwIfAborted();
    const head = new ByteWriter(), data = written.map(({ data }) => data);
    head.text('8BPS');
    head.u16(1, 0, 0, 0, picture.isSeeThrough ? 4 : 3);
    head.u32(height, width);
    head.u16(8, 3);
    // No table of colours.
    head.u32(0);
    head.section(() => writeResources(head, small));
    const list = new ByteWriter();
    // Below nothing it says that the picture's fourth channel is how opaque it is.
    list.i16(picture.isSeeThrough ? -records.length : records.length);
    for (const layer of written) writeRecord(list, layer);
    const length = list.length + data.reduce((sum, { size }) => sum + size, 0), odd = length % 2;
    head.u32(length + odd + 8, length + odd);
    // No mask for all of them.
    const between = new Uint8Array(odd + 4);
    const file = new Blob([head.done(), list.done(), ...data, between, ...picture.data], { type: EXPORT_FORMATS.psd.mime });
    if (file.size > MOST_BYTES) throw new FileProblem(TOO_LARGE_FOR_PSD);
    return file;
  }

  /** Lets the page have its turn, and stops if the drawing is another afterwards. */
  private async _pause() {
    await this._slices.pause();
    if (this._drawing.isCurrent?.() === false) throw new WasChanged();
  }

  private _count(bytes: number) {
    this._bytes += bytes;
    if (this._bytes > MOST_BYTES) throw new FileProblem(TOO_LARGE_FOR_PSD);
  }

  private async _layer(record: OutRecord): Promise<Written> {
    const { content, mask } = record, isUnlinked = !!mask && !mask.linked;
    // A program that takes the place of a mask that isn't linked as beside its layer's finds it all the same where that begins at the corner.
    const pixels = content && await this._pixels(content, isUnlinked);
    const channels: Channel[] = [], data: BlobPart[] = [];
    const add = (id: number, parts: Uint8Array[]) => {
      const bytes = parts.reduce((sum, { length }) => sum + length, 0);
      channels.push({ id, bytes });
      data.push(...parts as BlobPart[]);
      this._count(bytes);
    };
    CHANNELS.forEach(({ id }, i) => add(id, pixels?.channels[i] ?? [RAW]));
    const maskRect = mask && (maskBox(mask) ?? NOWHERE);
    if (mask) add(MASK, maskRect!.w ? await this._mask(mask, maskRect!) : [RAW]);
    return { record, rect: pixels?.rect ?? NOWHERE, maskRect, channels, data: new Blob(data) };
  }

  /** Rows of a layer, or of what a stack makes, from the top, so many at a time as take a few milliseconds. */
  private async* _rows(content: PixelLayer | readonly Layer[]): AsyncGenerator<Rows> {
    const { width, height, live } = this._drawing;
    if ('canvas' in content && !live?.of(content)?.pixels) {
      yield* this._read(content.canvas, 0, height);
      return;
    }
    const items = stackTree('canvas' in content ? [alone(content)] : content);
    const strip = makeLayerCanvas(width, Math.min(height, STACK_TILE)), ctx = strip.getContext('2d')!, cells = new FilterCells({ width, height });
    try {
      for (let top = 0; top < height; top += STACK_TILE) {
        const rows = Math.min(STACK_TILE, height - top);
        ctx.clearRect(0, 0, width, rows);
        ctx.save();
        ctx.translate(0, -top);
        for (let x = 0; x < width; x += STACK_TILE) {
          renderStack(ctx, items, { x, y: top, w: Math.min(STACK_TILE, width - x), h: rows }, this._source, { cells });
          await this._pause();
        }
        ctx.restore();
        yield* this._read(strip, top, rows);
      }
    } finally {
      freeCanvas(strip);
    }
  }

  /** The first rows of a canvas, whose uppermost is at `top` of the page. */
  private async* _read(canvas: HTMLCanvasElement, top: number, rows: number): AsyncGenerator<Rows> {
    const { width, height } = this._drawing, atOnce = Math.max(1, Math.floor(PIXELS_AT_ONCE / width)), ctx = canvas.getContext('2d')!;
    for (let y = 0; y < rows; y += atOnce) {
      const count = Math.min(atOnce, rows - y);
      yield { y: top + y, image: ctx.getImageData(0, y, width, count) };
      this._rowsDone += count;
      this._slices.progress(this._rowsDone, height * this._pictures);
      await this._pause();
    }
  }

  /** The channels of what there is on a layer, and where that is; null for an empty one. */
  private async _pixels(content: PixelLayer | readonly Layer[], fromCorner: boolean): Promise<{ rect: PixelRect; channels: Uint8Array[][] } | null> {
    const { width } = this._drawing, packer = new Packer(width), parts: PackedRows[] = [];
    for await (const { y, image } of this._rows(content)) {
      const box = boxOf(image);
      if (box) parts.push({ y: y + box.y, rows: box.h, x: box.x, w: box.w, channels: packer.pack(image, box) });
    }
    if (!parts.length) return null;
    const last = parts.at(-1)!, x = fromCorner ? 0 : Math.min(...parts.map(part => part.x)), y = fromCorner ? 0 : parts[0].y;
    const rect = { x, y, w: Math.max(...parts.map(part => part.x + part.w)) - x, h: last.y + last.rows - y };
    const joined = CHANNELS.map(() => new JoinedRows(rect.h));
    const empty = new Uint8Array(mostPacked(rect.w)), blank = empty.subarray(0, packRun(0, rect.w, empty, 0));
    let next = y;
    for (const part of parts) {
      const left = part.x - x, right = rect.w - left - part.w;
      CHANNELS.forEach(({ at }, i) => {
        joined[i].addEach(blank, part.y - next);
        joined[i].add(widened(part.channels[at], left, right));
      });
      next = part.y + part.rows;
      await this._pause();
    }
    return { rect, channels: joined.map(rows => rows.done()) };
  }

  private async _mask({ mask }: LayerMask, { x, y, w, h }: PixelRect): Promise<Uint8Array[]> {
    const atOnce = Math.max(1, Math.floor(PIXELS_AT_ONCE / w)), joined = new JoinedRows(h), out = new Uint8Array(mostPacked(w) * atOnce);
    for (let row = 0; row < h; row += atOnce) {
      const rows = Math.min(atOnce, h - row), coverage = mask.read(x, y + row, w, rows), counts: number[] = [];
      let end = 0;
      for (let i = 0; i < rows; i++) {
        const from = end;
        end = packRow(coverage.subarray(i * w, (i + 1) * w), w, out, from);
        counts.push(end - from);
      }
      joined.add({ counts, data: out.slice(0, end) });
      await this._pause();
    }
    return joined.done();
  }

  /** What the drawing looks like: over white, with how opaque it is in a channel of its own where that isn't all over. */
  private async _picture(): Promise<{ data: Blob[]; isSeeThrough: boolean; small: SmallPicture }> {
    const { width, height, layers } = this._drawing, packer = new Packer(width), small = new SmallPicture(width, height);
    const rows = [0, 1, 2, 3].map(() => new JoinedRows(height)), made: Blob[][] = [[], [], [], []];
    let isSeeThrough = false;
    // Never all of it in memory.
    const seal = () => rows.forEach((channel, i) => made[i].push(new Blob(channel.take() as BlobPart[])));
    let bytes = 0;
    for await (const { y, image } of this._rows(layers)) {
      isSeeThrough = layOnWhite(image.data) || isSeeThrough;
      small.take(y, image);
      const channels = packer.pack(image, { x: 0, y: 0, w: width, h: image.height });
      channels.forEach((channel, i) => rows[i].add(channel));
      const added = channels.reduce((sum, { data }) => sum + data.length, 0);
      this._count(added);
      bytes += added;
      if (bytes < SEALED_BYTES) continue;
      seal();
      bytes = 0;
    }
    seal();
    const shown = isSeeThrough ? [0, 1, 2, 3] : [0, 1, 2];
    const counts = new Blob([new Uint8Array(PACKED), ...shown.map(i => rows[i].counts as BlobPart)]);
    return { data: [counts, ...shown.flatMap(i => made[i])], isSeeThrough, small };
  }
}

const SEALED_BYTES = 1 << 23;

/** A layer as it is without anything that is set for it. */
const alone = (layer: PixelLayer): Layer => placed({ ...layer, visible: true, opacity: 1, blendMode: 'normal', mask: undefined }, undefined, false);

// ── Rows ──────────────────────────────────────────────────

/** Rows of one channel, packed, and what each of them takes. */
interface PackedChannel {
  counts: ArrayLike<number>;
  data: Uint8Array;
}

/** Rows of a layer, as far as there is anything on them. */
interface PackedRows {
  x: number;
  y: number;
  w: number;
  rows: number;
  channels: PackedChannel[];
}

/** The smallest box with all in it that isn't fully see-through; null if that is nothing. */
function boxOf({ data, width, height }: ImageData): PixelRect | null {
  // (Alpha is the highest byte, as everywhere this runs.)
  const pixels = new Uint32Array(data.buffer, data.byteOffset, data.length / 4), NONE = 0x1000000;
  let left = width, right = 0, top = -1, bottom = 0;
  for (let y = 0; y < height; y++) {
    const from = y * width, to = from + width;
    let i = from;
    while (i < to && pixels[i] < NONE) i++;
    if (i === to) continue;
    if (top < 0) top = y;
    bottom = y + 1;
    left = Math.min(left, i - from);
    let j = to - 1;
    while (j >= from + right && pixels[j] < NONE) j--;
    right = Math.max(right, j + 1 - from);
  }
  return top < 0 ? null : { x: left, y: top, w: right - left, h: bottom - top };
}

/** So many of the same pixel are packed as such in all channels at once. */
const LONG_RUN = 16;

/** Packs the four channels of rows of pixels, in going through these once. */
class Packer {
  private _parts: Uint8Array[];
  private _out: Uint8Array[] = [];

  constructor(width: number) {
    this._parts = [0, 1, 2, 3].map(() => new Uint8Array(width));
  }

  pack({ data, width }: ImageData, { x, y, w, h }: PixelRect): PackedChannel[] {
    // (With their sign, since numbers of over 31 bits are slow ones.)
    const most = mostPacked(w) * h, pixels = new Int32Array(data.buffer, data.byteOffset, data.length / 4), [r, g, b, a] = this._parts;
    if (!this._out[0] || this._out[0].length < most) this._out = [0, 1, 2, 3].map(() => new Uint8Array(most));
    const { _out: out } = this, ends = [0, 0, 0, 0], counts = ends.map(() => new Uint16Array(h));
    const mixed = (from: number, to: number) => {
      if (from === to) return;
      for (let i = from, k = 0; i < to; i++, k++) {
        const pixel = pixels[i];
        r[k] = pixel;
        g[k] = pixel >> 8;
        b[k] = pixel >> 16;
        a[k] = pixel >> 24;
      }
      for (let c = 0; c < 4; c++) ends[c] = packRow(this._parts[c], to - from, out[c], ends[c]);
    };
    for (let line = 0; line < h; line++) {
      const before = [...ends], from = (y + line) * width + x, to = from + w;
      let i = from, open = from;
      while (i < to) {
        const pixel = pixels[i], start = i++;
        while (i < to && pixels[i] === pixel) i++;
        if (i - start < LONG_RUN) continue;
        mixed(open, start);
        for (let c = 0; c < 4; c++) ends[c] = packRun(data[start * 4 + c], i - start, out[c], ends[c]);
        open = i;
      }
      mixed(open, to);
      for (let c = 0; c < 4; c++) counts[c][line] = ends[c] - before[c];
    }
    return ends.map((end, c) => ({ counts: counts[c], data: out[c].slice(0, end) }));
  }
}

/** Rows with so many pixels of nothing before and behind them. */
function widened({ counts, data }: PackedChannel, left: number, right: number): PackedChannel {
  if (!left && !right) return { counts, data };
  const ends = [left, right].map(length => {
    const packed = new Uint8Array(mostPacked(length) + 1);
    return packed.subarray(0, packRun(0, length, packed, 0));
  });
  const [before, after] = ends, more = before.length + after.length, wide = new Uint8Array(data.length + counts.length * more);
  let from = 0, to = 0;
  for (let row = 0; row < counts.length; row++) {
    wide.set(before, to);
    wide.set(data.subarray(from, from += counts[row]), to += before.length);
    wide.set(after, to += counts[row]);
    to += after.length;
  }
  return { counts: Array.from(counts, count => count + more), data: wide };
}

/** A channel as it stands in a file: what each row takes, and then all of them. */
class JoinedRows {
  readonly counts: Uint8Array;
  private _view: DataView;
  private _row = 0;
  private _data: Uint8Array[] = [];

  constructor(rows: number) {
    this.counts = new Uint8Array(rows * 2);
    this._view = new DataView(this.counts.buffer);
  }

  add({ counts, data }: PackedChannel) {
    for (let i = 0; i < counts.length; i++) this._view.setUint16(this._row++ * 2, counts[i]);
    this._data.push(data);
  }

  /** The same row, so many times. */
  addEach(row: Uint8Array, times: number) {
    if (!times) return;
    const data = new Uint8Array(row.length * times);
    for (let i = 0; i < times; i++) data.set(row, i * row.length);
    this.add({ counts: new Uint16Array(times).fill(row.length), data });
  }

  /** The rows that have come since this was last asked. */
  take(): Uint8Array[] {
    const data = this._data;
    this._data = [];
    return data;
  }

  done(): Uint8Array[] {
    return [new Uint8Array(PACKED), this.counts, ...this.take()];
  }
}

// ── The picture ───────────────────────────────────────────

/** Lays the colours on white and leaves alpha as it is; says whether that shows through anywhere. */
function layOnWhite(data: Uint8ClampedArray): boolean {
  let shows = false;
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a === 255) continue;
    shows = true;
    for (let c = i; c < i + 3; c++) data[c] = data[c] * a / 255 + 255 - a;
  }
  return shows;
}

/** Longest side of the small picture that file managers show, and how many pixels of the drawing along a side make one of its. */
const SMALL_SIDE = 160, SAMPLES = 6;

/** The small picture, of rows as they come. */
class SmallPicture {
  readonly width: number;
  readonly height: number;
  private _step: number;
  private _sums: Float64Array;

  constructor(private _fullWidth: number, private _fullHeight: number) {
    const share = Math.min(1, SMALL_SIDE / Math.max(_fullWidth, _fullHeight));
    this.width = Math.max(1, Math.round(_fullWidth * share));
    this.height = Math.max(1, Math.round(_fullHeight * share));
    this._step = Math.max(1, Math.floor(1 / share / SAMPLES));
    this._sums = new Float64Array(this.width * this.height * 4);
  }

  /** (On white already.) */
  take(top: number, { data, width, height }: ImageData) {
    const { _step: step, _sums: sums } = this;
    for (let y = Math.ceil(top / step) * step; y < top + height; y += step) {
      const row = Math.min(this.height - 1, Math.floor(y * this.height / this._fullHeight)) * this.width;
      for (let x = 0; x < width; x += step) {
        const cell = (row + Math.min(this.width - 1, Math.floor(x * this.width / this._fullWidth))) * 4, i = ((y - top) * width + x) * 4;
        for (let c = 0; c < 3; c++) sums[cell + c] += data[i + c];
        sums[cell + 3]++;
      }
    }
  }

  /** As a JPEG; null where the browser doesn't make one, as a file does without. */
  async jpeg(): Promise<{ width: number; height: number; jpeg: Uint8Array } | null> {
    const { width, height, _sums: sums } = this, image = new ImageData(width, height);
    for (let i = 0; i < sums.length; i++) image.data[i] = i % 4 === 3 ? 255 : sums[i] / sums[i | 3];
    const canvas = makeLayerCanvas(width, height);
    try {
      canvas.getContext('2d')!.putImageData(image, 0, 0);
      const blob = await canvasToBlob(canvas, 'image/jpeg', 0.8);
      return blob.type === 'image/jpeg' ? { width, height, jpeg: new Uint8Array(await blob.arrayBuffer()) } : null;
    } catch (err) {
      console.warn('Could not make the small picture of a PSD:', err);
      return null;
    } finally {
      freeCanvas(canvas);
    }
  }
}

// ── What is said of it all ────────────────────────────────

const PIXELS_PER_INCH = 72;

function writeResources(w: ByteWriter, small: { width: number; height: number; jpeg: Uint8Array } | null) {
  const resource = (id: number, write: () => void) => {
    w.text('8BIM');
    w.u16(id, 0);
    w.section(write);
    w.pad(2);
  };
  resource(RESOURCE.resolution, () => {
    // Across and down: in pixels per inch, and shown in inches.
    for (let i = 0; i < 2; i++) {
      w.u32(PIXELS_PER_INCH * 65536);
      w.u16(1, 1);
    }
  });
  if (small) {
    const { width, height, jpeg } = small, rowBytes = Math.ceil(width * 24 / 32) * 4;
    resource(RESOURCE.thumbnail, () => {
      w.u32(1, width, height, rowBytes, rowBytes * height, jpeg.length);
      w.u16(24, 1);
      w.bytes(jpeg);
    });
  }
  resource(RESOURCE.icc, () => w.bytes(srgbProfile()));
  resource(RESOURCE.version, () => {
    w.u32(1);
    // The picture is what the layers look like.
    w.u8(1);
    // Who wrote it, and who may read it.
    w.unicode('Ketchup');
    w.unicode('Ketchup');
    w.u32(1);
  });
}

/** Bits of a record's flags that say that the next one means something, and that no pixels of it show. */
const SAYS_MORE = 8, NO_PIXELS = 16;
/** As long as Photoshop lets a name be. */
const LONGEST_NAME = 255;

function writeRecord(w: ByteWriter, { record, rect, maskRect, channels }: Written) {
  const { visible, opacity, mode, clipped, alphaLocked, mask, divider, blocks } = record;
  const place = ({ x, y, w: width, h: height }: PixelRect) => w.i32(y, x, y + height, x + width);
  const block = (key: string, write: () => void) => {
    w.text(`8BIM${key}`);
    w.section(write, 2);
  };
  place(rect);
  w.u16(channels.length);
  for (const { id, bytes } of channels) {
    w.i16(id);
    w.u32(bytes);
  }
  // That a group is passed through stands only where it is said to be one: here it would be no mode at all.
  w.text(`8BIM${mode === PASSED ? 'norm' : mode}`);
  w.u8(Math.round(opacity * 255), clipped ? 1 : 0);
  w.u8((alphaLocked ? LOCKS_ALPHA : 0) | (visible ? 0 : HIDDEN) | SAYS_MORE | (divider !== null || blocks.length ? NO_PIXELS : 0), 0);
  w.section(() => {
    w.section(() => {
      if (!mask) return;
      place(maskRect!);
      w.u8(mask.outside, (mask.linked ? 0 : UNLINKED) | (mask.enabled ? 0 : OFF), 0, 0);
    });
    // It shows on all that is below, whatever that and it are like: from black to white in the greys and each channel.
    w.section(() => { for (let i = 0; i < 10; i++) w.u32(0xffff); });
    const name = cut(record.name), short = inMacRoman(name), from = w.length;
    w.u8(short.length);
    w.bytes(short);
    w.pad(4, from);
    for (const [key, bytes] of blocks) block(key, () => w.bytes(bytes));
    block('luni', () => {
      w.unicode(name);
      if (name.length % 2) w.u16(0);
    });
    if (divider !== null) {
      block('lsct', () => {
        w.u32(divider);
        if (divider === DIVIDER.end) return;
        w.text(`8BIM${mode}`);
        // A group like any other, not one of a scene.
        w.u32(0);
      });
    }
    // What is clipped to it is mixed with it before it is laid on what is below.
    block('clbl', () => w.u32(0x1000000));
    block('infx', () => w.u32(0));
    block('knko', () => w.u32(0));
    block('lspf', () => w.u32(alphaLocked ? LOCK_ALPHA : 0));
  });
}

/** A name no longer than that, and with no half of a character at its end. */
const cut = (name: string) => name.slice(0, LONGEST_NAME).replace(/[\ud800-\udbff]$/, '');

/** A name for programs of before there was Unicode, by the letters that Macs had then, with a question mark for any other. */
function inMacRoman(name: string): number[] {
  const upper = new TextDecoder('macintosh').decode(Uint8Array.from({ length: 128 }, (_, i) => 128 + i));
  return [...name].map(char => {
    const code = char.codePointAt(0)!, at = upper.indexOf(char);
    return code < 128 ? code : at < 0 ? 63 : 128 + at;
  });
}
