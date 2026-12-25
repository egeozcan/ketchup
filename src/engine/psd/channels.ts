// The samples of a PSD's channels, a few rows at a time: raw, PackBits or
// deflated, of 1, 8, 16 or 32 bits. What is damaged is left at 0, and said.

import { PixelDecodeError, inflated } from '../../utils/canvas-helpers.js';
import { unpackRow } from '../adobe/packbits.js';
import type { Slices } from '../../utils/slices.js';
import type { Plane } from './colour.js';
import type { PsdHeader, Span } from './read.js';

/** How much of a file is read at a time. */
const PIECE_BYTES = 1024 * 1024;

/** Where bytes of a file come from: those from `at` on, fewer than `length` where the part ends before. They hold until the next are read. */
interface Bytes {
  read(at: number, length: number): Promise<Uint8Array>;
}

/** The bytes of a part of a file, read in good pieces. */
export class FileBytes implements Bytes {
  private _from = 0;
  private _held = new Uint8Array(0);

  constructor(private _file: Blob, private _span: Span) {}

  async read(at: number, length: number): Promise<Uint8Array> {
    const end = this._span.at + this._span.length, wanted = Math.max(0, Math.min(length, end - at));
    if (at < this._from || at + wanted > this._from + this._held.length) {
      this._held = new Uint8Array(await this._file.slice(at, Math.min(end, at + Math.max(wanted, PIECE_BYTES))).arrayBuffer());
      this._from = at;
    }
    return this._held.subarray(at - this._from, at - this._from + wanted);
  }

  blob(at: number): Blob {
    return this._file.slice(at, this._span.at + this._span.length);
  }
}

/** Where the bytes of a channel's rows come from. */
interface RowSource {
  /** Puts the next rows into `out`, which is all 0, and says whether they were all there. */
  read(rows: number, out: Uint8Array): Promise<boolean>;
  skip(rows: number): Promise<void>;
  close?(): void;
}

class RawRows implements RowSource {
  constructor(private _bytes: Bytes, private _at: number, private _rowBytes: number) {}

  async read(rows: number, out: Uint8Array): Promise<boolean> {
    const length = rows * this._rowBytes, found = await this._bytes.read(this._at, length);
    out.set(found);
    this._at += length;
    return found.length === length;
  }

  async skip(rows: number) {
    this._at += rows * this._rowBytes;
  }
}

class PackedRows implements RowSource {
  private _row = 0;

  /** `counts` says how many bytes each row takes. */
  constructor(private _bytes: Bytes, private _at: number, private _counts: ArrayLike<number>, private _rowBytes: number) {}

  async read(rows: number, out: Uint8Array): Promise<boolean> {
    const last = this._row + rows, start = this._row, { _rowBytes: rowBytes } = this;
    let whole = last <= this._counts.length;
    while (this._row < Math.min(last, this._counts.length)) {
      let length = 0, to = this._row;
      do length += this._counts[to++]; while (to < Math.min(last, this._counts.length) && length + this._counts[to] <= PIECE_BYTES);
      // No row takes more than twice what it holds, or little more, so the rest of it is nothing to decode.
      const found = await this._bytes.read(this._at, Math.min(length, Math.max(PIECE_BYTES, 2 * rowBytes)));
      for (let at = 0; this._row < to; at += this._counts[this._row++]) {
        const y = (this._row - start) * rowBytes;
        if (unpackRow(found.subarray(at, at + this._counts[this._row]), out.subarray(y, y + rowBytes)) < rowBytes) whole = false;
      }
      this._at += length;
    }
    return whole;
  }

  async skip(rows: number) {
    for (let i = 0; i < rows; i++) this._at += this._counts[this._row++] ?? 0;
  }
}

/** Undoes what is done to a row before it is deflated: each sample is stored as what it is more than the one before. */
function unpredict(row: Uint8Array, depth: number) {
  if (depth === 16) {
    for (let i = 2, sum = row[0] * 256 + row[1]; i + 1 < row.length; i += 2) {
      sum += row[i] * 256 + row[i + 1];
      row[i] = sum >> 8;
      row[i + 1] = sum;
      sum &= 65535;
    }
    return;
  }
  for (let i = 1; i < row.length; i++) row[i] += row[i - 1];
  if (depth !== 32) return;
  // The first byte of every sample, then the second of each...
  const width = row.length / 4, apart = row.slice();
  for (let x = 0; x < width; x++) for (let k = 0; k < 4; k++) row[x * 4 + k] = apart[k * width + x];
}

class DeflatedRows implements RowSource {
  private _reader: ReadableStreamDefaultReader<Uint8Array>;
  private _piece: Uint8Array = new Uint8Array(0);
  private _isOver = false;

  constructor(
    source: Blob, private _rowBytes: number, rows: number, /** What is before them in the same stream. */ private _before: number,
    private _predicts: number, private _slices: Slices,
  ) {
    this._reader = inflated(source, _before + rows * _rowBytes);
  }

  async read(rows: number, out: Uint8Array): Promise<boolean> {
    if (this._before) await this._pass(this._before);
    this._before = 0;
    const found = await this._pass(rows * this._rowBytes, out);
    if (this._predicts) for (let at = 0; at < found; at += this._rowBytes) unpredict(out.subarray(at, at + this._rowBytes), this._predicts);
    return found === rows * this._rowBytes;
  }

  async skip(rows: number) {
    this._before += rows * this._rowBytes;
  }

  close() {
    void this._reader.cancel().catch(() => {});
  }

  /** Goes on by `length` bytes, into `out` if there is one, and says how many there were. */
  private async _pass(length: number, out?: Uint8Array): Promise<number> {
    let done = 0;
    while (done < length) {
      if (!this._piece.length && !await this._next()) break;
      // (What is skipped may be a thousand times as long as the file.)
      await this._slices.pause();
      const part = this._piece.subarray(0, length - done);
      out?.set(part, done);
      this._piece = this._piece.subarray(part.length);
      done += part.length;
    }
    return done;
  }

  private async _next(): Promise<boolean> {
    if (this._isOver) return false;
    try {
      const { done, value } = await this._reader.read();
      this._isOver = done;
      if (value) this._piece = value;
      return !done;
    } catch (err) {
      this._isOver = true;
      // What isn't deflated data fails with a TypeError; a file that is gone with an error of its own.
      if (err instanceof TypeError || err instanceof PixelDecodeError) return false;
      throw err;
    }
  }
}

/** A channel whose samples are read from the first row to the last. */
export class ChannelReader {
  constructor(private _rows: RowSource, private _width: number, private _depth: PsdHeader['depth']) {}

  /** Puts the samples of the next rows into `out`, and says whether they were all there. */
  async read(rows: number, out: Plane): Promise<boolean> {
    const { _depth: depth } = this, count = rows * this._width;
    const bytes = out instanceof Uint8Array && depth === 8 ? out.subarray(0, count).fill(0) : new Uint8Array(rows * rowBytes(this._width, depth));
    const whole = await this._rows.read(rows, bytes);
    if (depth === 1) {
      // A bit that is set is black.
      const width = this._width, stride = rowBytes(width, 1);
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < width; x++) out[y * width + x] = bytes[y * stride + (x >> 3)] >> (7 - (x & 7)) & 1 ? 0 : 255;
      }
    } else if (depth === 16) {
      for (let i = 0; i < count; i++) out[i] = bytes[i * 2] * 256 + bytes[i * 2 + 1];
    } else if (depth === 32) {
      const view = new DataView(bytes.buffer);
      for (let i = 0; i < count; i++) {
        const v = view.getFloat32(i * 4);
        out[i] = v > 0 ? Math.min(1, v) * 65535 + 0.5 : 0;
      }
    }
    return whole;
  }

  /** Goes past the next rows. */
  skip(rows: number): Promise<void> {
    return this._rows.skip(rows);
  }

  close() {
    this._rows.close?.();
  }
}

const rowBytes = (width: number, depth: number) => Math.ceil(width * depth / 8);

const COMPRESSION = { raw: 0, packed: 1, deflated: 2, predicted: 3 };

async function readCounts(bytes: Bytes, at: number, rows: number, isLarge: boolean): Promise<Uint32Array> {
  const size = isLarge ? 4 : 2, found = await bytes.read(at, rows * size), counts = new Uint32Array(Math.floor(found.length / size));
  const view = new DataView(found.buffer, found.byteOffset, found.length);
  for (let i = 0; i < counts.length; i++) counts[i] = isLarge ? view.getUint32(i * 4) : view.getUint16(i * 2);
  return counts;
}

/** A channel of a layer or a mask; null if nothing is stored of it, 'damaged' if it can't be told how. */
export async function openChannel(
  bytes: FileBytes, { at, length }: Span, width: number, height: number, { depth, isLarge }: PsdHeader, slices: Slices,
): Promise<ChannelReader | null | 'damaged'> {
  if (length < 2) return null;
  const compression = (await bytes.read(at, 2))[1], stride = rowBytes(width, depth), from = at + 2;
  const reader = (rows: RowSource) => new ChannelReader(rows, width, depth);
  // `bytes` may be those of several channels, of which one that is too short mustn't go on into the next.
  const own: Bytes = { read: (start, count) => bytes.read(start, Math.min(count, at + length - start)) };
  switch (compression) {
    case COMPRESSION.raw: return reader(new RawRows(own, from, stride));
    case COMPRESSION.packed: {
      const counts = await readCounts(own, from, height, isLarge);
      return reader(new PackedRows(own, from + height * (isLarge ? 4 : 2), counts, stride));
    }
    case COMPRESSION.deflated: case COMPRESSION.predicted: {
      return reader(new DeflatedRows(bytes.blob(from).slice(0, length - 2), stride, height, 0, compression === COMPRESSION.predicted ? depth : 0, slices));
    }
    default: return 'damaged';
  }
}

/** How much deflated data can grow. */
const MOST_DEFLATED = 1032;

/**
 * The first `count` channels of the file's own picture, which stand one behind
 * the other in one piece of data, and whether that ends before they do.
 */
export async function openPicture(
  file: Blob, picture: Span, { width, height, channels, depth, isLarge }: PsdHeader, count: number, slices: Slices,
): Promise<{ readers: ChannelReader[]; isCut: boolean }> {
  const { at, length } = picture, stride = rowBytes(width, depth), from = at + 2;
  const head = await new FileBytes(file, picture).read(at, 2), compression = length < 2 ? -1 : head[1];
  // One for each, as they are read side by side.
  const bytes = () => new FileBytes(file, picture), each = Array.from({ length: count }, (_, i) => i);
  let rows: RowSource[] = [], needed = 0;
  if (compression === COMPRESSION.raw) {
    needed = count * height * stride;
    rows = each.map(i => new RawRows(bytes(), from + i * height * stride, stride));
  } else if (compression === COMPRESSION.packed) {
    const size = isLarge ? 4 : 2, table = bytes();
    let data = from + channels * height * size;
    for (const i of each) {
      const counts = await readCounts(table, from + i * height * size, height, isLarge);
      rows.push(new PackedRows(bytes(), data, counts, stride));
      for (const packed of counts) data += packed;
      if (counts.length < height) needed = Infinity;
    }
    needed = Math.max(needed, data - from);
  } else if (compression === COMPRESSION.deflated || compression === COMPRESSION.predicted) {
    const predicts = compression === COMPRESSION.predicted ? depth : 0;
    needed = count * height * stride / MOST_DEFLATED;
    rows = each.map(i => new DeflatedRows(bytes().blob(from), stride, height, i * height * stride, predicts, slices));
  }
  return { readers: rows.map(source => new ChannelReader(source, width, depth)), isCut: needed > length - 2 };
}
