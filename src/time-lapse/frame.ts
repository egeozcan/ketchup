// A frame of a recording: what one step, or several, made of the recorded
// picture, and the way that strokes took. It is written as
//
//   u32 length of what is deflated, u32 length of the body, u32 ms, the body, deflated
//   body = u8 version, u32 length, JSON { strokes: [{ points, apart, solid, ms, symmetry? }] },
//          for each stroke x, y and reach (half pixels) and time (4 ms) of its points, each as differences, varints,
//          u16 patches, each: u16 x, y, w, h, u8 1 has alpha + 2 is exact, u32 length, runs, G, R−G, B−G, A
//
// with the numbers big endian. **It has to be readable for good**, with the
// same pixels: recordings are in the storage and the files of people. The
// lengths and the time stand before what is deflated, so that a record's
// frames are found and given their time without inflating any.
//
// Frames can come from anyone's file. Nothing in one is believed, and nothing
// large is made by what it says before that is checked.

import type { SymmetryTransform } from '../engine/symmetry.js';
import type { TimeLapseRow } from '../storage/types.js';
import { PixelDecodeError, deflate, inflate } from '../utils/canvas-helpers.js';
import { countOthers, type Patch } from './picture-codec.js';
import { MAX_COPIES, MAX_POINTS, TIME_STEP, type StrokePath } from './stroke-path.js';
import { VarintReader, VarintWriter } from './varints.js';

export interface Frame {
  /** In the order that they were drawn. */
  strokes: StrokePath[];
  /** In the order that they were coded: each foretells from what those before it have made. */
  patches: Patch[];
}

/** A frame as it is stored. */
export interface PackedFrame {
  /** What it takes, as drawn: that of its strokes, and more for what else is in it. */
  ms: number;
  /** What its body takes once it is inflated. */
  size: number;
  body: Uint8Array<ArrayBuffer>;
}

const VERSION = 1;
const HEAD_BYTES = 12;
/** How many frames a row has at the most, some forty times as many as the recorder ever puts into a record: a file of nothing but zeros would else be one for every few bytes. */
const MOST_FRAMES = 16384;
/** More than all pixels of the largest picture take with everything about them. */
const MAX_BODY = 16 * 1024 * 1024;
/** What deflate makes a byte of at the most, about. */
const MOST_INFLATED = 1100;
/** How much is deflated at a time: a few milliseconds of grainy pixels, as nobody waits for a frame, and somebody may be drawing. */
const PIECE_BYTES = 1 << 15;
const HAS_ALPHA = 1, IS_EXACT = 2;
const PATCH_HEAD_BYTES = 13;
/** How far off a point is taken to be at the most, and how far it reaches, in half pixels: from further away nothing of it shows. */
const FURTHEST = 1 << 16;

interface StrokeRecord {
  points: number;
  apart: number;
  solid: number;
  ms: number;
  symmetry?: number[][];
}

const bodySize = (parts: readonly Uint8Array[]): number => parts.reduce((sum, { length }) => sum + length, 0);

/** The bytes of a frame, for a browser that `canCompress()`. Paths that there is no room for are left out: those strokes dissolve in. */
export async function packFrame({ strokes, patches }: Frame, ms: number): Promise<ArrayBuffer> {
  const pixels = patchParts(patches);
  let body = [...strokeParts(strokes), ...pixels];
  if (bodySize(body) > MAX_BODY) body = [...strokeParts([]), ...pixels];
  const deflated = await (await deflate(body as BlobPart[], undefined, PIECE_BYTES)).arrayBuffer();
  const frame = new Uint8Array(HEAD_BYTES + deflated.byteLength), head = new DataView(frame.buffer);
  [deflated.byteLength, bodySize(body), Math.round(ms)].forEach((n, i) => head.setUint32(4 * i, n));
  frame.set(new Uint8Array(deflated), HEAD_BYTES);
  return frame.buffer;
}

function strokeParts(strokes: readonly StrokePath[]): Uint8Array[] {
  const records = strokes.map(({ x, apart, solid, ms, symmetry }): StrokeRecord => ({
    points: x.length, apart, solid, ms, ...(symmetry ? { symmetry: symmetry.map(({ a, b, c, d, e, f }) => [a, b, c, d, e, f]) } : {}),
  }));
  const json = new TextEncoder().encode(JSON.stringify({ strokes: records })), head = new DataView(new ArrayBuffer(5));
  head.setUint8(0, VERSION);
  head.setUint32(1, json.length);
  const points = new VarintWriter();
  for (const { x, y, reach, time } of strokes) {
    for (const lengths of [x, y, reach]) {
      let last = 0;
      for (const length of lengths) {
        const n = Math.max(-FURTHEST, Math.min(FURTHEST, Math.round(2 * length)));
        points.addSigned(n - last);
        last = n;
      }
    }
    let last = 0;
    for (const ms of time) {
      points.add(Math.round((ms - last) / TIME_STEP));
      last = ms;
    }
  }
  return [new Uint8Array(head.buffer), json, points.bytes];
}

function patchParts(patches: readonly Patch[]): Uint8Array[] {
  const parts: Uint8Array[] = [Uint8Array.of(patches.length >> 8, patches.length & 255)];
  for (const { x, y, w, h, hasAlpha, isExact, runs, values } of patches) {
    const head = new DataView(new ArrayBuffer(PATCH_HEAD_BYTES));
    [x, y, w, h].forEach((n, i) => head.setUint16(2 * i, n));
    head.setUint8(8, (hasAlpha ? HAS_ALPHA : 0) + (isExact ? IS_EXACT : 0));
    head.setUint32(9, runs.length);
    parts.push(new Uint8Array(head.buffer), runs, values);
  }
  return parts;
}

/** Where the frame ends that begins `at` this place, by what its head says; null where it isn't whole, or none, as there is always something of a body. */
function endOf(head: DataView, at: number, length: number): number | null {
  if (at + HEAD_BYTES > length) return null;
  const body = head.getUint32(at), end = at + HEAD_BYTES + body;
  return body > 0 && end <= length ? end : null;
}

/** Whether there is any frame in a blob, without reading more than its head. */
export async function hasFrame(blob: Blob): Promise<boolean> {
  const head = await bytesOf(blob.slice(0, HEAD_BYTES));
  return head.length === HEAD_BYTES && endOf(new DataView(head.buffer), 0, blob.size) !== null;
}

/** The frames of a row, as far as they are whole; `isWhole` says whether that is all there is. */
export function framesIn(row: Uint8Array<ArrayBuffer>): { frames: PackedFrame[]; isWhole: boolean } {
  const view = new DataView(row.buffer, row.byteOffset, row.length), frames: PackedFrame[] = [];
  let at = 0;
  for (let end; frames.length < MOST_FRAMES && (end = endOf(view, at, row.length)) !== null;) {
    frames.push({ size: view.getUint32(at + 4), ms: view.getUint32(at + 8), body: row.subarray(at + HEAD_BYTES, end) });
    at = end;
  }
  return { frames, isWhole: at === row.length };
}

/** What frames take as they are stored. */
export const sizeOf = (frames: readonly PackedFrame[]): number => frames.reduce((sum, { body }) => sum + HEAD_BYTES + body.length, 0);

export async function bytesOf(row: TimeLapseRow): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(row instanceof Blob ? await row.arrayBuffer() : row);
}

/** The first `count` frames of a row; null if it has no more than those. */
export async function firstFrames(row: TimeLapseRow, count: number): Promise<ArrayBuffer | null> {
  const bytes = await bytesOf(row), { frames, isWhole } = framesIn(bytes);
  if (frames.length <= count && isWhole) return null;
  return bytes.slice(0, sizeOf(frames.slice(0, count))).buffer;
}

/** A frame by itself, as bytes of its own. */
export const rowOf = ({ body }: PackedFrame): ArrayBuffer => body.buffer.slice(body.byteOffset - HEAD_BYTES, body.byteOffset + body.length);

/** A place in a body that has been inflated: every read is checked against its end. */
class Body {
  private _view: DataView;
  at = 0;

  constructor(readonly bytes: Uint8Array<ArrayBuffer>) {
    this._view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  }

  get isAtEnd(): boolean {
    return this.at === this.bytes.length;
  }

  number(bytes: 1 | 2 | 4): number {
    const at = this._after(bytes);
    return bytes === 1 ? this._view.getUint8(at) : bytes === 2 ? this._view.getUint16(at) : this._view.getUint32(at);
  }

  /** The next bytes, not a copy of them. */
  take(length: number): Uint8Array<ArrayBuffer> {
    const at = this._after(length);
    return this.bytes.subarray(at, at + length);
  }

  /** Fails unless there are as many more. */
  need(length: number) {
    if (length > this.bytes.length - this.at) throw new PixelDecodeError('Recorded frame is truncated');
  }

  private _after(length: number): number {
    this.need(length);
    this.at += length;
    return this.at - length;
  }
}

/** What is in a frame of a record whose pictures are so large. One that doesn't make sense is a PixelDecodeError. */
export async function readFrame({ size, body: deflated }: PackedFrame, picture: { width: number; height: number }): Promise<Frame> {
  if (size > MAX_BODY || size > MOST_INFLATED * deflated.length) throw new PixelDecodeError('Recorded frame has an impossible size');
  const body = new Body(await inflate(deflated, size));
  if (body.number(1) !== VERSION) throw new PixelDecodeError('Recorded frame is of an unknown version');
  const strokes = readStrokes(body);
  const patches = Array.from({ length: body.number(2) }, () => readPatch(body, picture));
  if (!body.isAtEnd) throw new PixelDecodeError('Recorded frame has more than it says');
  return { strokes, patches };
}

function readStrokes(body: Body): StrokePath[] {
  const json = body.take(body.number(4));
  let records: unknown;
  try {
    records = JSON.parse(new TextDecoder().decode(json))?.strokes;
  } catch { /* said below */ }
  if (!Array.isArray(records)) throw new PixelDecodeError('Recorded frame has no list of strokes');
  return records.map(record => {
    const { points, apart, solid, ms, symmetry } = checkStroke(record);
    // Each of their numbers takes a byte at least.
    body.need(4 * points);
    const numbers = new VarintReader(body.bytes, body.at);
    const all = (next: (last: number) => number, step: number) => {
      let last = 0;
      return Float32Array.from({ length: points }, () => {
        last = next(last);
        return last * step;
      });
    };
    const length = (last: number) => {
      const n = last + numbers.nextSigned();
      if (Math.abs(n) > FURTHEST) throw new PixelDecodeError('Recorded stroke goes too far');
      return n;
    };
    const path = { x: all(length, 0.5), y: all(length, 0.5), reach: all(length, 0.5), time: all(last => last + numbers.next(), TIME_STEP) };
    body.at = numbers.at;
    return { ...path, apart, solid, ms, ...(symmetry ? { symmetry: symmetry.map(([a, b, c, d, e, f]): SymmetryTransform => ({ a, b, c, d, e, f })) } : {}) };
  });
}

function checkStroke(record: unknown): StrokeRecord {
  const { points, apart, solid, ms, symmetry } = (typeof record === 'object' && record !== null ? record : {}) as Partial<StrokeRecord>;
  const isWithin = (n: unknown, least: number, most: number): n is number => typeof n === 'number' && n >= least && n <= most;
  if (!isWithin(points, 1, MAX_POINTS) || !Number.isInteger(points) || !isWithin(apart, 1, 2 ** 30) || !Number.isInteger(Math.log2(apart))
    || !isWithin(solid, 0, 100) || !isWithin(ms, 0, 2 ** 32)
    || (symmetry !== undefined && !(Array.isArray(symmetry) && symmetry.length >= 1 && symmetry.length <= MAX_COPIES
      && symmetry.every(m => Array.isArray(m) && m.length === 6 && m.every(Number.isFinite))))) {
    throw new PixelDecodeError('Recorded stroke makes no sense');
  }
  return { points, apart, solid, ms, symmetry };
}

function readPatch(body: Body, { width, height }: { width: number; height: number }): Patch {
  const [x, y, w, h] = [body.number(2), body.number(2), body.number(2), body.number(2)], flags = body.number(1);
  if (w === 0 || h === 0 || x + w > width || y + h > height || flags > HAS_ALPHA + IS_EXACT) throw new PixelDecodeError('Recorded frame has a patch that makes no sense');
  const runs = body.take(body.number(4)), count = countOthers(runs, w * h), hasAlpha = (flags & HAS_ALPHA) !== 0;
  return { x, y, w, h, count, runs, values: body.take((hasAlpha ? 4 : 3) * count), hasAlpha, isExact: (flags & IS_EXACT) !== 0 };
}
