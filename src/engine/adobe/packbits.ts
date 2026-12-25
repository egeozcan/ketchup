import { ByteReader } from './reader.js';

/**
 * Photoshop's per-scanline PackBits: `rows` 16-bit byte counts, then each
 * row's packed bytes, which unpack to `rowBytes`. A row that unpacks short is
 * left zero-filled and one that would run long is clipped, so a damaged row
 * damages only itself; the counts themselves are bounds-checked by the reader.
 */
export function unpackRows(r: ByteReader, rows: number, rowBytes: number, out: Uint8Array): void {
  const counts: number[] = [];
  for (let y = 0; y < rows; y++) counts.push(r.u16());
  for (let y = 0; y < rows; y++) {
    const packed = r.bytes(counts[y]);
    unpackRow(packed, out.subarray(y * rowBytes, (y + 1) * rowBytes));
  }
}

/** Unpacks one row into `dst`, as far as it goes and there is room, and says how many bytes that were. */
export function unpackRow(src: Uint8Array, dst: Uint8Array): number {
  let i = 0, o = 0;
  while (i < src.length && o < dst.length) {
    const n = (src[i++] << 24) >> 24;
    if (n >= 0) {
      const count = Math.min(n + 1, dst.length - o, src.length - i);
      dst.set(src.subarray(i, i + count), o);
      i += n + 1;
      o += count;
    } else if (n !== -128) {
      if (i >= src.length) break;
      const count = Math.min(1 - n, dst.length - o);
      dst.fill(src[i++], o, o + count);
      o += count;
    }
  }
  return o;
}

/** What `length` bytes take at most once they are packed. */
export const mostPacked = (length: number) => length + Math.ceil(length / 128);

/** Packs so many of the same byte to `out`, and says where that ends. */
export function packRun(value: number, length: number, out: Uint8Array, at: number): number {
  for (let left = length; left > 0; left -= 128) {
    out[at++] = left === 1 ? 0 : 257 - Math.min(left, 128);
    out[at++] = value;
  }
  return at;
}

/** Packs the first `length` bytes of `row` to `out`, and says where that ends. */
export function packRow(row: Uint8Array, length: number, out: Uint8Array, at: number): number {
  let i = 0;
  while (i < length) {
    const value = row[i], most = Math.min(length, i + 128), from = i++;
    while (i < most && row[i] === value) i++;
    if (i - from > 2 || (i === length && i - from === 2)) {
      out[at++] = 257 - (i - from);
      out[at++] = value;
      continue;
    }
    // As they are, up to the next three that are the same.
    while (i < most && !(row[i] === row[i + 1] && row[i] === row[i + 2] && i + 2 < length)) i++;
    out[at++] = i - from - 1;
    for (let k = from; k < i; k++) out[at++] = row[k];
  }
  return at;
}
