import { vi } from 'vitest';
import { readBlob } from './helpers.ts';

// Real pictures, and what reads and makes them in a browser, which jsdom has not.

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let bit = 0; bit < 8; bit++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
export const crc32 = (bytes: Uint8Array) => (bytes.reduce((crc, byte) => CRC[(crc ^ byte) & 255] ^ (crc >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0;

/** Deflate without compressing: blocks that say their length twice, and a sum of all. */
function storeAll(data: Uint8Array): Uint8Array {
  const blocks = Math.max(1, Math.ceil(data.length / 65535)), out = new Uint8Array(2 + data.length + blocks * 5 + 4), view = new DataView(out.buffer);
  out.set([0x78, 0x01]);
  let at = 2, a = 1, b = 0;
  for (let i = 0; i < blocks; i++) {
    const part = data.subarray(i * 65535, (i + 1) * 65535);
    out[at] = i === blocks - 1 ? 1 : 0;
    view.setUint16(at + 1, part.length, true);
    view.setUint16(at + 3, ~part.length & 0xffff, true);
    out.set(part, at + 5);
    at += 5 + part.length;
  }
  for (const byte of data) b = (b + (a = (a + byte) % 65521)) % 65521;
  view.setUint32(at, ((b << 16) | a) >>> 0);
  return out;
}

/** What `storeAll` was given. */
function takeAll(stored: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [], view = new DataView(stored.buffer, stored.byteOffset, stored.byteLength);
  for (let at = 2, last = false; !last;) {
    last = stored[at] === 1;
    const length = view.getUint16(at + 1, true);
    parts.push(stored.subarray(at + 5, at + 5 + length));
    at += 5 + length;
  }
  return joined(parts);
}

function joined(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  parts.reduce((at, part) => (out.set(part, at), at + part.length), 0);
  return out;
}

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** A PNG of a colour or of pixels, or one that only says it is of this size where nothing is to be decoded. */
export function pngBytes(width: number, height: number, rgba: number[] | Uint8ClampedArray | null): Uint8Array {
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length), view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    [...type].forEach((c, i) => { out[4 + i] = c.charCodeAt(0); });
    out.set(data, 8);
    view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const head = new Uint8Array(13), view = new DataView(head.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  head.set([8, 6, 0, 0, 0], 8);
  const rows = new Uint8Array(rgba ? height * (1 + width * 4) : 0);
  for (let y = 0; rgba && y < height; y++) for (let i = 0; i < width * 4; i++) rows[y * (1 + width * 4) + 1 + i] = rgba[(y * width * 4 + i) % rgba.length];
  return joined([Uint8Array.from(PNG_MAGIC), chunk('IHDR', head), chunk('IDAT', storeAll(rows)), chunk('IEND', new Uint8Array(0))]);
}

export const png = (width: number, height: number, rgba: number[] | null = [200, 40, 20, 255]) => (
  new Blob([pngBytes(width, height, rgba) as BlobPart], { type: 'image/png' }));

/** The rows of a PNG as they are, given what each was made of by what stands before it. */
function unfiltered(rows: Uint8Array, stride: number, bytesPerPixel: number): Uint8Array {
  const height = rows.length / (stride + 1), out = new Uint8Array(stride * height), at = (i: number, isThere: boolean) => (isThere ? out[i] : 0);
  for (let y = 0; y < height; y++) {
    const filter = rows[y * (stride + 1)], start = y * (stride + 1) + 1;
    if (filter === 0) out.set(rows.subarray(start, start + stride), y * stride);
    else for (let i = 0; i < stride; i++) {
      const to = y * stride + i, left = at(to - bytesPerPixel, i >= bytesPerPixel), up = at(to - stride, y > 0), corner = at(to - stride - bytesPerPixel, y > 0 && i >= bytesPerPixel);
      const by = left + up - corner, [a, b, c] = [left, up, corner].map(value => Math.abs(by - value));
      const paeth = a <= b && a <= c ? left : b <= c ? up : corner;
      out[to] = rows[start + i] + [0, left, up, (left + up) >> 1, paeth][filter];
    }
  }
  return out;
}

/** A PNG of 8 bits in RGB, with alpha or without, decoded; null for whatever a browser wouldn't. */
async function decode(bytes: Uint8Array): Promise<ImageData | null> {
  if (PNG_MAGIC.some((byte, i) => bytes[i] !== byte)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), parts: Uint8Array[] = [];
  let at = 8, size: [number, number, number] | null = null;
  while (at + 12 <= bytes.length) {
    const length = view.getUint32(at), end = at + 12 + length;
    if (end > bytes.length || view.getUint32(end - 4) !== crc32(bytes.subarray(at + 4, end - 4))) return null;
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    if (type === 'IHDR') size = [view.getUint32(at + 8), view.getUint32(at + 12), bytes[at + 17] === 2 ? 3 : 4];
    if (type === 'IDAT') parts.push(bytes.subarray(at + 8, end - 4));
    at = end;
  }
  if (!size || !parts.length) return null;
  const packed = joined(parts), [width, height, channels] = size, stride = width * channels;
  // What was made here isn't compressed, and is there at once.
  const rows = packed[2] <= 1 ? takeAll(packed)
    : new Uint8Array(await readBlob(await new Response(new Blob([packed as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate')) as ReadableStream).blob()));
  if (rows.length !== height * (1 + stride)) return null;
  const image = new ImageData(width, height), pixels = unfiltered(rows, stride, channels);
  if (channels === 4) image.data.set(pixels);
  else for (let i = 0; i < width * height; i++) image.data.set([...pixels.subarray(i * 3, i * 3 + 3), 255], i * 4);
  return image;
}

/** `createImageBitmap` for PNGs of this file: a canvas, so that what draws canvases draws them. And a `toBlob` that makes such PNGs, whatever it is asked for. */
export function installPictures() {
  const create = vi.fn(async (blob: Blob) => {
    const image = await decode(new Uint8Array(await readBlob(blob)));
    if (!image) throw new DOMException('The source image could not be decoded.', 'InvalidStateError');
    const canvas = document.createElement('canvas');
    // It isn't one of the page's own, for whoever counts those (`room`).
    canvas.dataset.picture = '';
    canvas.width = image.width;
    canvas.height = image.height;
    canvas.getContext('2d')!.putImageData(image, 0, 0);
    return Object.assign(canvas, { close() {} });
  });
  vi.stubGlobal('createImageBitmap', create);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, done) {
    const { width, height, data } = this.getContext('2d')!.getImageData(0, 0, this.width, this.height);
    done(new Blob([pngBytes(width, height, data) as BlobPart], { type: 'image/png' }));
  });
  return create;
}
