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
import { PixelDecodeError, canCompress, deflate, inflate, inflateTo } from './canvas-helpers.js';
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
export const MASK_HEADER_BYTES = 7 * 4;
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
  const header = new DataView(new ArrayBuffer(MASK_HEADER_BYTES));
  [MAGIC, VERSION, MASK_TILE, width, height, data.size, deflated ? 1 : 0].forEach((n, i) => header.setUint32(i * 4, n));
  const blob = new Blob([header.buffer, ...(deflated ? [await deflate(body)] : body)], { type: 'application/octet-stream' });
  return { ...common, blob };
}

/**
 * The mask that was stored. A record or blob that doesn't make sense is a
 * PixelDecodeError; a blob that can't be read fails with the browser's error.
 */
export async function decodeMask(stored: EncodedMask): Promise<Mask> {
  const { id, width, height, rect, blob } = stored;
  if (rect) checkRect(stored, rect);
  const mask = rect ? Mask.rect(width, height, rect) : await fromBlob(stored);
  encoded.set(mask, Promise.resolve({ id, width, height, bytes: mask.bytes, ...(rect ? { rect } : { blob }) }));
  return mask;
}

function checkSize(width: number, height: number) {
  const side = (n: number) => Number.isInteger(n) && n > 0 && n <= MAX_DOCUMENT_SIDE;
  if (!side(width) || !side(height)) throw new PixelDecodeError(`Stored mask has invalid dimensions ${width}x${height}`);
}

function checkRect({ width, height }: EncodedMask, { x, y, w, h }: PixelRect) {
  checkSize(width, height);
  if (![x, y, w, h].every(Number.isInteger) || x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > width || y + h > height) {
    throw new PixelDecodeError('Stored mask has an invalid rectangle');
  }
}

/** What the header of a stored mask says. */
export interface MaskHeader {
  width: number;
  height: number;
  /** Of its tiles, how many places there are for them, and how many have data of their own. */
  side: number;
  places: number;
  count: number;
  deflated: boolean;
  /** What table and tiles take once inflated. */
  length: number;
}

/** From a stored mask's first `MASK_HEADER_BYTES`; a PixelDecodeError where it can't be one. */
export function readMaskHeader(head: DataView): MaskHeader {
  if (head.byteLength < MASK_HEADER_BYTES) throw new PixelDecodeError('Stored mask is truncated');
  const [magic, version, side, width, height, count, deflated] = Array.from({ length: 7 }, (_, i) => head.getUint32(i * 4));
  if (magic !== MAGIC) throw new PixelDecodeError('Stored mask is of an unknown format');
  if (version !== VERSION) throw new PixelDecodeError(`Stored mask is of an unknown version ${version}`);
  checkSize(width, height);
  const places = Math.ceil(width / side) * Math.ceil(height / side);
  if (side < MIN_TILE || side > Math.min(MAX_TILE, Math.max(MASK_TILE, width, height)) || count > places) throw new PixelDecodeError('Stored mask has impossible tiles');
  return { width, height, side, places, count, deflated: deflated !== 0, length: places * 4 + count * side * side };
}

/** The header of the blob that a record names, which has to be of the size that says; and what follows it. */
async function openBlob({ width, height, blob }: EncodedMask): Promise<{ header: MaskHeader; rest: Blob }> {
  if (!blob) throw new PixelDecodeError('Stored mask has neither a rectangle nor data');
  const header = readMaskHeader(new DataView(await blob.slice(0, MASK_HEADER_BYTES).arrayBuffer()));
  if (header.width !== width || header.height !== height) throw new PixelDecodeError('Stored mask is of another size than its record says');
  const rest = blob.slice(MASK_HEADER_BYTES);
  if (!header.deflated && rest.size !== header.length) throw new PixelDecodeError('Stored mask is truncated');
  return { header, rest };
}

/** The table's entry for a place, which has to be a tile there is. */
function entryOf(table: DataView, place: number, { count }: MaskHeader): number {
  const n = table.getUint32(place * 4);
  if (n >= FIRST_DATA + count) throw new PixelDecodeError('Stored mask lacks a tile');
  return n;
}

async function fromBlob(stored: EncodedMask): Promise<Mask> {
  const { header, rest } = await openBlob(stored), { width: w, height: h, side, places, count, deflated, length } = header;
  const body = deflated ? await inflate(rest, length) : new Uint8Array(await rest.arrayBuffer());
  const table = new DataView(body.buffer);
  // Copies, so that a tile living on in another mask doesn't keep all the others.
  const data = Array.from({ length: count }, (_, i) => body.slice(places * 4 + i * side * side, places * 4 + (i + 1) * side * side));
  const tiles = Array.from({ length: places }, (_, i): MaskTile => {
    const n = entryOf(table, i, header);
    return n === EMPTY ? 0 : n === FULL ? 255 : data[n - FIRST_DATA];
  });
  if (side === MASK_TILE) return Mask.tiles(w, h, tiles);
  const cols = tilesAlong(w);
  return Mask.tiles(w, h, Array.from({ length: cols * tilesAlong(h) }, (_, i) =>
    readTiles(tiles, side, w, h, (i % cols) * MASK_TILE, Math.floor(i / cols) * MASK_TILE, MASK_TILE, MASK_TILE)));
}

/** Throws what decoding it would, and keeps nothing of it. */
export async function checkMask(stored: EncodedMask): Promise<void> {
  if (stored.rect) {
    checkRect(stored, stored.rect);
    return;
  }
  const { header, rest } = await openBlob(stored);
  const table = new Uint8Array(header.places * 4);
  if (header.deflated) {
    await inflateTo(rest, header.length, (piece, at) => {
      if (at < table.length) table.set(piece.subarray(0, table.length - at), at);
    });
  } else table.set(new Uint8Array(await rest.slice(0, table.length).arrayBuffer()));
  for (let i = 0; i < header.places; i++) entryOf(new DataView(table.buffer), i, header);
}
