// What becomes of old recordings where all would take too much: first a
// record's pictures are halved, then only its first is kept, and at last it
// goes. What is chosen here, by the headers alone, and how a record is made
// smaller; who does it and when is in `keeper.ts` and in the recorder.
//
// Frames keep their numbers for as long as there are any, so that the marks of
// history's steps hold, and Undo can cut into a record at half its size.

import type { FramePlace, RecordHead, StepMark, TimeLapseHeader, TimeLapseRow, TimeLapseStore } from '../storage/types.js';
import type { PixelRect } from '../utils/image-diff.js';
import { isCorruptRecord } from '../utils/storage-serialization.js';
import { bytesOf, framesIn, packFrame, readFrame, sizeOf, type Frame, type PackedFrame } from './frame.js';
import { applyPatch, encodePatch, newPicture, type Patch, type Picture } from './picture-codec.js';
import type { StrokePath } from './stroke-path.js';

/** What a drawing's recording may take, what it is brought down to where it takes more, and how much of the newest of it stays as it is. */
export const MOST_OF_ONE = 100e6;
const ONE_AFTERWARDS = 95e6, STAYS_OF_ONE = 20e6;
/** All of them together may take a tenth of what the browser lets the app store, but no less and no more than this... */
const LEAST_ALLOWANCE = 1e9, MOST_ALLOWANCE = 4e9;
/** ...and then never more than a quarter of it. */
const MOST_SHARE = 1 / 4;
/** What all are brought down to where they take more. */
const ALL_AFTERWARDS = 0.95;

/** What all recordings may take, in a browser that allows so many bytes, or doesn't say. */
export function allowance(quota: number | undefined): number {
  if (!quota) return LEAST_ALLOWANCE;
  return Math.min(Math.max(LEAST_ALLOWANCE, Math.min(MOST_ALLOWANCE, quota / 10)), quota * MOST_SHARE);
}

/** What can be done to a record, one after the other: its pictures halved, all but the first left out, all of it. */
export type Way = 'half' | 'picture' | 'gone';
const WAYS: readonly Way[] = ['half', 'picture', 'gone'];

/** What makes a recording smaller: which way, and to which of its records. */
export interface Choice {
  n: number;
  way: Way;
}

/** The next of these records that this can be done to; null if there is none. The newest always stays as it is, and so does all of a recording from `stays` on. */
function nextFor(records: readonly RecordHead[], way: Way, stays = records.length - 1): Choice | null {
  const older = records.slice(0, stays);
  if (way !== 'gone') {
    const next = older.find(({ detail }) => detail === (way === 'half' ? 'full' : 'half'));
    return next ? { n: next.n, way } : null;
  }
  // Pictures go where they stand closest, so that those left show how the
  // drawing came about from beginning to end; the first stays.
  let closest: RecordHead | null = null, least = Infinity;
  for (let i = 1; i < older.length; i++) {
    const gap = records[i + 1].n - records[i - 1].n;
    if (older[i].detail !== 'picture' || gap >= least) continue;
    closest = older[i];
    least = gap;
  }
  return closest && { n: closest.n, way };
}

/** What these records take. */
export const bytesIn = (records: readonly RecordHead[]): number => records.reduce((sum, { bytes }) => sum + bytes, 0);

/** Whether a recording takes more than one may. */
export const isTooLong = (records: readonly RecordHead[]): boolean => bytesIn(records) > MOST_OF_ONE;

/** What to do next to a recording that took more than one may; null once it doesn't, or nothing is left to do. */
export function nextOfOne(records: readonly RecordHead[]): Choice | null {
  if (bytesIn(records) <= ONE_AFTERWARDS) return null;
  let stays = records.length - 1;
  for (let bytes = records[stays].bytes; stays > 0 && (bytes += records[stays - 1].bytes) <= STAYS_OF_ONE;) stays--;
  for (const way of WAYS) {
    const next = nextFor(records, way, stays);
    if (next) return next;
  }
  return null;
}

/**
 * What to do next to `others`, the drawings changed longest ago first, where
 * all recordings, with those that aren't among them, take `bytes`; null once
 * that is little enough, or nothing is left to do. Every record is halved
 * before of any only a picture is left.
 */
export function nextOfAll<T extends Pick<TimeLapseHeader, 'records'>>(others: readonly T[], bytes: number, allowed: number): (Choice & { of: T }) | null {
  if (bytes <= ALL_AFTERWARDS * allowed) return null;
  for (const way of WAYS) {
    for (const of of others) {
      const next = nextFor(of.records, way);
      if (next) return { ...next, of };
    }
  }
  return null;
}

/** The records of which only the first picture is to be left where room is needed at once, oldest first. */
export const toPictures = (records: readonly RecordHead[]): Choice[] =>
  records.slice(0, -1).filter(({ detail }) => detail !== 'picture').map(({ n }) => ({ n, way: 'picture' }));

/** A record made smaller: what is to be written of it. */
export interface Smaller {
  /** What it was. */
  was: RecordHead;
  /** What it is then; null if nothing is left of it. */
  is: RecordHead | null;
  cut: FramePlace;
  add: { n: number; frame: number; data: TimeLapseRow }[];
}

/** A stored record made smaller (`makeSmaller`), which `head` says all of; null if it isn't that any more. */
export async function smallerOf(store: TimeLapseStore, projectId: string, head: RecordHead, way: Way, pause: () => Promise<void>): Promise<Smaller | null> {
  if (way === 'gone') return makeSmaller({ head, rows: [] }, way, pause);
  const found = await store.record(projectId, head.n);
  return found && found.head.frames === head.frames && found.head.detail === head.detail ? makeSmaller(found, way, pause) : null;
}

/**
 * Makes a record smaller, `found` as it is stored. Where part of it can't be
 * read, what is before that is kept. `pause` is awaited every few
 * milliseconds, and calls it off by throwing.
 */
export async function makeSmaller(found: { head: RecordHead; rows: readonly TimeLapseRow[] }, way: Way, pause: () => Promise<void>): Promise<Smaller> {
  const { head: was, rows } = found, { n } = was, gone: Smaller = { was, is: null, cut: { n, frame: 0 }, add: [] };
  if (way === 'gone') return gone;
  const frames: PackedFrame[] = [];
  try {
    for (const row of way === 'picture' ? rows.slice(0, 1) : rows) frames.push(...framesIn(await bytesOf(row)).frames);
  } catch (error) {
    if (!isCorruptRecord(error)) throw error;
    console.warn('Part of a time-lapse can\'t be read:', error);
  }
  if (frames.length === 0) return gone;
  if (way === 'picture') return { was, is: { ...was, frames: 1, bytes: sizeOf(frames.slice(0, 1)), ms: 0, detail: 'picture' }, cut: { n, frame: 1 }, add: [] };
  const halved = await halve(was, frames.slice(0, was.frames), pause);
  if (!halved) return gone;
  const { size: { width: w, height: h }, first, others } = halved;
  const add = [{ n, frame: 0, data: first }, ...(others.length > 0 ? [{ n, frame: 1, data: joined(others) }] : [])];
  return {
    was,
    is: {
      ...was, w, h, detail: 'half', frames: 1 + others.length, bytes: add.reduce((sum, { data }) => sum + data.byteLength, 0),
      ms: frames.slice(1, 1 + others.length).reduce((sum, { ms }) => sum + ms, 0),
    },
    cut: { n, frame: 0 },
    add,
  };
}

/** A record's frames again with pictures of half the size, as far as they can be read; null if none can. */
async function halve({ w, h }: RecordHead, frames: readonly PackedFrame[], pause: () => Promise<void>) {
  const run = async (work: Generator<void, unknown>) => {
    while (!work.next().done) await pause();
  };
  const picture = newPicture(w, h), size = halfOf({ width: w, height: h }), half = newPicture(size.width, size.height), coded: ArrayBuffer[] = [];
  for (const packed of frames) {
    await pause();
    let frame: Frame;
    try {
      frame = await readFrame(packed, picture);
    } catch (error) {
      if (!isCorruptRecord(error)) throw error;
      console.warn('Part of a time-lapse can\'t be read:', error);
      break;
    }
    for (const patch of frame.patches) await run(applyPatch(picture, patch));
    const patches: Patch[] = [];
    for (const patch of frame.patches) {
      await run((function* () {
        const rect = halfAround(patch), pixels = yield* averaged(picture, rect);
        const encoded = yield* encodePatch(half, rect, pixels, coded.length === 0 ? 'whole' : 'changed');
        if (encoded) patches.push(encoded.patch);
      })());
    }
    coded.push(await packFrame({ strokes: frame.strokes.map(halfPath), patches }, packed.ms));
  }
  const [first, ...others] = coded;
  return first ? { size, first, others } : null;
}

const halfOf = ({ width, height }: Pick<Picture, 'width' | 'height'>) => ({ width: Math.ceil(width / 2), height: Math.ceil(height / 2) });

/** The pixels at half the size that have anything of a box. */
function halfAround({ x, y, w, h }: PixelRect): PixelRect {
  const left = x >> 1, top = y >> 1;
  return { x: left, y: top, w: ((x + w + 1) >> 1) - left, h: ((y + h + 1) >> 1) - top };
}

const ROWS_AT_ONCE = 64;

/** A box of a picture at half its size, each pixel the mean of four: colours count by how much of them there is. A last odd row or column counts twice. */
function* averaged({ data, width, height }: Picture, { x, y, w, h }: PixelRect): Generator<void, Uint8ClampedArray> {
  const pixels = new Uint8ClampedArray(4 * w * h);
  for (let j = 0, to = 0; j < h; j++) {
    const row = 2 * (y + j) * width, below = 2 * (y + j) + 1 < height ? row + width : row;
    for (let i = 0; i < w; i++, to += 4) {
      const left = 2 * (x + i), right = left + 1 < width ? left + 1 : left;
      const a = 4 * (row + left), b = 4 * (row + right), c = 4 * (below + left), d = 4 * (below + right);
      const alphaA = data[a + 3], alphaB = data[b + 3], alphaC = data[c + 3], alphaD = data[d + 3], alpha = alphaA + alphaB + alphaC + alphaD;
      if (alpha === 0) continue;
      for (let channel = 0; channel < 3; channel++) {
        pixels[to + channel] = Math.round((data[a + channel] * alphaA + data[b + channel] * alphaB + data[c + channel] * alphaC + data[d + channel] * alphaD) / alpha);
      }
      pixels[to + 3] = Math.round(alpha / 4);
    }
    if (j % ROWS_AT_ONCE === ROWS_AT_ONCE - 1) yield;
  }
  return pixels;
}

/** The same way in a picture of half the size. (A frame has it to half a pixel.) */
function halfPath({ x, y, reach, symmetry, ...path }: StrokePath): StrokePath {
  const half = (lengths: Float32Array) => lengths.map(length => length / 2);
  return {
    ...path, x: half(x), y: half(y), reach: half(reach),
    ...(symmetry ? { symmetry: symmetry.map(({ a, b, c, d, e, f }) => ({ a, b, c, d, e: e / 2, f: f / 2 })) } : {}),
  };
}

function joined(buffers: readonly ArrayBuffer[]): ArrayBuffer {
  const all = new Uint8Array(buffers.reduce((sum, { byteLength }) => sum + byteLength, 0));
  let at = 0;
  for (const buffer of buffers) {
    all.set(new Uint8Array(buffer), at);
    at += buffer.byteLength;
  }
  return all.buffer;
}

/**
 * The records and the marks of a recording once these of its records are
 * smaller. A step whose frame is gone stands after what is left: undone, it is
 * recorded again with what else stands there. But if the next record began
 * with the picture after it, it stands on that.
 */
export function withSmaller({ records, steps }: Pick<TimeLapseHeader, 'records' | 'steps'>, smaller: readonly Smaller[]): Pick<TimeLapseHeader, 'records' | 'steps'> {
  for (const { was: { n }, is } of smaller) {
    const at = records.findIndex(record => record.n === n);
    if (at < 0) continue;
    const { frames, begins } = records[at], before = records[at - 1], next = records[at + 1], kept = is?.frames ?? 0, last = frames - 1;
    // (How it begins can be another by now, as the one before was made smaller too.)
    const own = is ? [{ ...is, begins }] : [];
    if (kept === frames) {
      records = [...records.slice(0, at), ...own, ...records.slice(at + 1)];
      continue;
    }
    steps = steps.flatMap((mark): StepMark[] => {
      if (mark.n !== n || mark.first < kept || (mark.last !== undefined && mark.last < kept)) return [mark];
      if (next?.begins === 'on' && mark.last === last) return [{ ...mark, n: next.n, first: mark.first > last ? 1 : 0, last: 0 }];
      if (is) return [{ step: mark.step, n, first: kept }];
      return before ? [{ step: mark.step, n: before.n, first: before.frames }] : [];
    });
    // What comes next can't go on from a picture that isn't there any more. Its
    // page is another than the one before that if this one's was.
    const nextBegins = (was: RecordHead['begins']) => (!is && begins === 'page' ? 'page' : was === 'on' ? 'start' : was);
    records = [...records.slice(0, at), ...own, ...(next ? [{ ...next, begins: nextBegins(next.begins) }] : []), ...records.slice(at + 2)];
  }
  return { records, steps };
}

/** The header of a recording once these of its records are smaller. */
export function smallerHeader(header: TimeLapseHeader, smaller: readonly Smaller[]): TimeLapseHeader {
  const { records, steps } = withSmaller(header, smaller);
  return { ...header, revision: header.revision + 1, bytes: bytesIn(records), records, steps };
}
