// src/utils/mask-codec.ts
//
// Masks as they are stored. A rectangle of whole pixels is only that
// rectangle. Any other mask is a blob: a header, a table with a number for
// each tile (0 empty, 1 full, 2 + n for the n-th tile of data) and the data
// tiles, those standing in several places once. Table and tiles are deflated
// where the browser can be trusted with it. All numbers are 32 bits, big
// endian. The tile size is in the header, so that it can change without old
// masks becoming unreadable.

import { MASK_TILE, Mask, readTiles, tilesAlong, type MaskTile } from '../engine/mask.js';
import { PixelDecodeError, canCompress, deflate, inflate } from './canvas-helpers.js';
import { MAX_DOCUMENT_SIDE } from './document-transform.js';
import type { PixelRect } from './image-diff.js';
import { generateUUID } from './uuid.js';

/** A mask as it is stored; `blob` is what goes into a blob store. */
export interface EncodedMask {
  /** Names the mask, so that records which share it can be given one object again. */
  readonly id: string;
  readonly width: number;
  readonly height: number;
  /** What its tiles take in memory (`Mask.bytes`), to be known without decoding it. */
  readonly bytes: number;
  /** All that is covered, and covered fully. Then there is no blob. */
  readonly rect?: PixelRect;
  readonly blob?: Blob;
}

const MAGIC = 0x4b54434d; // "KTCM"
const VERSION = 1;
/** Magic, version, tile side, width, height, number of data tiles, whether the rest is deflated. */
const HEADER_BYTES = 7 * 4;
/** Tile sides taken for real: with a smaller one, a broken header could ask for gigabytes, and so with one larger than the mask, unless it is as small as ours. */
const MIN_TILE = 16, MAX_TILE = 4096;

const EMPTY = 0, FULL = 1, FIRST_DATA = 2;

/** What was encoded or decoded once: a mask never changes, so it is not encoded again. */
const encoded = new WeakMap<Mask, Promise<EncodedMask>>();

export function encodeMask(mask: Mask): Promise<EncodedMask> {
  let result = encoded.get(mask);
  if (!result) {
    result = encode(mask);
    encoded.set(mask, result);
    // A failure may pass (memory, a stream cut off), so the next save tries again.
    result.catch(() => encoded.delete(mask));
  }
  return result;
}

async function encode(mask: Mask): Promise<EncodedMask> {
  const { width, height, bytes } = mask;
  const common = { id: generateUUID(), width, height, bytes };
  if (mask.solid) return { ...common, rect: { ...mask.bounds! } };
  const table = new DataView(new ArrayBuffer(mask.tiles.length * 4));
  const data = new Map<Uint8Array, number>();
  mask.tiles.forEach((tile, i) => {
    if (typeof tile !== 'number' && !data.has(tile)) data.set(tile, FIRST_DATA + data.size);
    table.setUint32(i * 4, tile === 0 ? EMPTY : tile === 255 ? FULL : data.get(tile)!);
  });
  const deflated = await canCompress();
  const body = [table.buffer, ...data.keys()] as BlobPart[];
  const header = new DataView(new ArrayBuffer(HEADER_BYTES));
  [MAGIC, VERSION, MASK_TILE, width, height, data.size, deflated ? 1 : 0].forEach((n, i) => header.setUint32(i * 4, n));
  const blob = new Blob([header.buffer, ...(deflated ? [await deflate(body)] : body)], { type: 'application/octet-stream' });
  return { ...common, blob };
}

/**
 * The mask that was stored. A record or blob that doesn't make sense is a
 * PixelDecodeError; a blob that can't be read fails with the browser's error.
 */
export async function decodeMask(stored: EncodedMask): Promise<Mask> {
  const mask = stored.rect ? fromRect(stored, stored.rect) : await fromBlob(stored);
  const { id, width, height, rect, blob } = stored;
  encoded.set(mask, Promise.resolve({ id, width, height, bytes: mask.bytes, ...(rect ? { rect } : { blob }) }));
  return mask;
}

function checkSize(width: number, height: number) {
  const side = (n: number) => Number.isInteger(n) && n > 0 && n <= MAX_DOCUMENT_SIDE;
  if (!side(width) || !side(height)) throw new PixelDecodeError(`Stored mask has invalid dimensions ${width}x${height}`);
}

function fromRect({ width, height }: EncodedMask, { x, y, w, h }: PixelRect): Mask {
  checkSize(width, height);
  if (![x, y, w, h].every(Number.isInteger) || x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > width || y + h > height) {
    throw new PixelDecodeError('Stored mask has an invalid rectangle');
  }
  return Mask.rect(width, height, { x, y, w, h });
}

async function fromBlob({ width, height, blob }: EncodedMask): Promise<Mask> {
  if (!blob) throw new PixelDecodeError('Stored mask has neither a rectangle nor data');
  if (blob.size < HEADER_BYTES) throw new PixelDecodeError('Stored mask is truncated');
  const head = new DataView(await blob.slice(0, HEADER_BYTES).arrayBuffer());
  const [magic, version, side, w, h, count, deflated] = Array.from({ length: 7 }, (_, i) => head.getUint32(i * 4));
  if (magic !== MAGIC) throw new PixelDecodeError('Stored mask is of an unknown format');
  if (version !== VERSION) throw new PixelDecodeError(`Stored mask is of an unknown version ${version}`);
  checkSize(w, h);
  if (w !== width || h !== height) throw new PixelDecodeError('Stored mask is of another size than its record says');
  const places = Math.ceil(w / side) * Math.ceil(h / side);
  if (side < MIN_TILE || side > Math.min(MAX_TILE, Math.max(MASK_TILE, w, h)) || count > places) throw new PixelDecodeError('Stored mask has impossible tiles');
  const length = places * 4 + count * side * side;
  const rest = blob.slice(HEADER_BYTES);
  let body: Uint8Array<ArrayBuffer>;
  if (deflated) body = await inflate(rest, length);
  else {
    if (rest.size !== length) throw new PixelDecodeError('Stored mask is truncated');
    body = new Uint8Array(await rest.arrayBuffer());
  }
  const table = new DataView(body.buffer);
  // Copies, so that a tile living on in another mask doesn't keep all the others.
  const data = Array.from({ length: count }, (_, i) => body.slice(places * 4 + i * side * side, places * 4 + (i + 1) * side * side));
  const tiles = Array.from({ length: places }, (_, i): MaskTile => {
    const n = table.getUint32(i * 4);
    if (n >= FIRST_DATA + count) throw new PixelDecodeError('Stored mask lacks a tile');
    return n === EMPTY ? 0 : n === FULL ? 255 : data[n - FIRST_DATA];
  });
  if (side === MASK_TILE) return Mask.tiles(w, h, tiles);
  const cols = tilesAlong(w);
  return Mask.tiles(w, h, Array.from({ length: cols * tilesAlong(h) }, (_, i) =>
    readTiles(tiles, side, w, h, (i % cols) * MASK_TILE, Math.floor(i / cols) * MASK_TILE, MASK_TILE, MASK_TILE)));
}
