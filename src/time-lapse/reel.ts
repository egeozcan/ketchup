// A record of a recording as a film plays it: its first picture, the frames
// after it, and pictures kept on the way for whoever goes back.

import type { RecordHead, TimeLapseRow } from '../storage/types.js';
import type { PixelRect } from '../utils/image-diff.js';
import type { Slices } from '../utils/slices.js';
import { bytesOf, framesIn, readFrame, type Frame, type PackedFrame } from './frame.js';
import { applyPatch, newPicture, type Picture } from './picture-codec.js';
import { firstPictureMs } from './timeline.js';

/** What all pictures of a film take that are only kept, in bytes: about seven of the largest. */
const ROOM = 64 * 1024 * 1024;
/** How many records before and after the one that is played have their first pictures there too. */
export const REELS_ASIDE = 2;
/** The fewest frames between two pictures that are kept. */
const LEAST_BETWEEN = 50;
/** Frames that are read before anyone asks, up to so many bytes. */
const FRAMES_AHEAD = 16, BYTES_AHEAD = 4 * 1024 * 1024;
/** A change that takes less of the film, in seconds, is there at once: nobody could see it come. */
const SHORTEST = 1 / 30;

/** A place in a record: a frame, of which that share is there, on top of all before it. */
export interface Spot {
  frame: number;
  share: number;
}

export class Reel {
  /** Whether nothing that was played of it is see-through anywhere. */
  isOpaque: boolean;
  /** Pictures as recorded, by the frame that they are after. */
  private _kept = new Map<number, Uint8ClampedArray>();
  private _between: number;
  /** When each frame ends, in ms as drawn. */
  private _ends: number[];
  /** What a frame changed, once it was played. */
  private _changes = new Map<number, readonly PixelRect[]>();
  private _read = new Map<number, Promise<Frame>>();
  /** The last frame that can be played. */
  private _last: number;

  /** Null if there is nothing of it left that can be shown. `isWhole` is false if something in it can't be read. */
  static async open(
    { frames: most }: RecordHead, found: { head: RecordHead; rows: TimeLapseRow[] } | null, isFirst: boolean, slices: Slices,
  ): Promise<{ reel: Reel | null; isWhole: boolean }> {
    if (!found) return { reel: null, isWhole: true };
    const rows: { frames: PackedFrame[]; isWhole: boolean }[] = [];
    for (const row of found.rows) {
      rows.push(framesIn(await bytesOf(row)));
      await slices.pause();
    }
    const packed = rows.flatMap(({ frames }) => frames).slice(0, most), isWhole = rows.every(row => row.isWhole);
    if (packed.length === 0) return { reel: null, isWhole };
    const { w: width, h: height } = found.head, first = newPicture(width, height);
    let isOpaque = true;
    try {
      for (const patch of (await readFrame(packed[0], first)).patches) {
        // Alpha that is as foretold is 255 everywhere.
        if (patch.hasAlpha) isOpaque = false;
        await slices.run(applyPatch(first, patch));
      }
    } catch {
      return { reel: null, isWhole: false };
    }
    return { reel: new Reel(first, isOpaque, packed, found.head.begins === 'start', firstPictureMs(found.head, isFirst)), isWhole };
  }

  private constructor(private _first: Picture, isOpaque: boolean, private _packed: PackedFrame[], private _comesIn: boolean, firstMs: number) {
    this.isOpaque = isOpaque;
    this._last = _packed.length - 1;
    let end = 0;
    this._ends = _packed.map(({ ms }, i) => (end += i === 0 ? firstMs : ms));
    this._kept.set(0, _first.data);
    const pictures = Math.max(1, Math.floor(ROOM / _first.data.length) - (2 * REELS_ASIDE + 1));
    this._between = Math.max(LEAST_BETWEEN, Math.ceil(_packed.length / pictures));
  }

  get width(): number {
    return this._first.width;
  }

  get height(): number {
    return this._first.height;
  }

  get end(): Spot {
    return { frame: this._last, share: 1 };
  }

  /** What there is of it after that share of its time, which is so many seconds of the film. */
  at(share: number, seconds: number): Spot {
    const ends = this._ends, all = ends[ends.length - 1], ms = share * all;
    let frame = 0;
    for (let end = ends.length - 1; frame < end;) {
      const middle = frame + end >> 1;
      if (ends[middle] > ms) end = middle;
      else frame = middle + 1;
    }
    if (frame > this._last || ms >= all) return this.end;
    const start = frame > 0 ? ends[frame - 1] : 0, own = ends[frame] - start;
    if (ms <= start && frame > 0) return { frame: frame - 1, share: 1 };
    // The page as it is captured whole comes in the place of what was before; another page is there with a cut.
    return { frame, share: own / all * seconds < SHORTEST || (frame === 0 && !this._comesIn) ? 1 : (ms - start) / own };
  }

  /** What a frame takes, as drawn. */
  ms(frame: number): number {
    return this._packed[frame].ms;
  }

  /** The next frame to play; null if it can't be read, which is where the record ends then. */
  async frame(n: number): Promise<Frame | null> {
    for (const before of this._read.keys()) if (before < n || before > n + FRAMES_AHEAD) this._read.delete(before);
    for (let i = n, bytes = 0; i <= Math.min(this._last, n + FRAMES_AHEAD) && (i === n || bytes < BYTES_AHEAD); i++) {
      bytes += this._packed[i].size;
      if (this._read.has(i)) continue;
      const reading = readFrame(this._packed[i], this._first);
      // It is looked at when its turn comes.
      reading.catch(() => {});
      this._read.set(i, reading);
    }
    try {
      return await this._read.get(n)!;
    } catch {
      this._last = n - 1;
      return null;
    }
  }

  /** Notes what the frame changed, and keeps the picture after it if it is time for one. */
  played(n: number, { patches }: Frame, picture: Picture) {
    if (patches.some(({ hasAlpha }) => hasAlpha)) this.isOpaque = false;
    if (!this._changes.has(n)) this._changes.set(n, patches.map(({ x, y, w, h }) => ({ x, y, w, h })));
    if (n % this._between === 0 && !this._kept.has(n)) this._kept.set(n, picture.data.slice());
  }

  /**
   * Turns the picture after frame `from` into that after `to`, or as near
   * before that as one is kept: gives which it is, and where it is another.
   */
  goBack({ data, width }: Picture, from: number, to: number): { frame: number; changed: PixelRect[] } {
    const frame = Math.max(...[...this._kept.keys()].filter(n => n <= to)), kept = this._kept.get(frame)!, changed: PixelRect[] = [];
    for (let n = frame + 1; n <= from; n++) {
      for (const rect of this._changes.get(n) ?? []) {
        changed.push(rect);
        for (let y = rect.y, at = (y * width + rect.x) * 4; y < rect.y + rect.h; y++, at += 4 * width) data.set(kept.subarray(at, at + 4 * rect.w), at);
      }
    }
    return { frame, changed };
  }

  /** Lets go of all pictures but the first, as another record is played. */
  leave() {
    for (const n of this._kept.keys()) if (n > 0) this._kept.delete(n);
    this._read.clear();
  }

  copyFirst(to: Picture) {
    to.data.set(this._first.data);
  }
}
