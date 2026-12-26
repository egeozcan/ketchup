// A recording as a film: the picture at any time of it. The viewer shows it
// and a video is made of it, so the two can't differ.
//
// `seek` only says where to go. One loop works towards the newest place asked
// for, showing what it has got to on the way, and is never begun anew for
// another one: under a finger that keeps moving nothing would show until that
// rests. Whichever way it comes to a place, the picture there is the same.

import type { RecordHead, TimeLapseRow } from '../storage/types.js';
import { unionRect, type PixelRect } from '../utils/image-diff.js';
import { Slices, type SliceOptions } from '../utils/slices.js';
import { PageFit } from './page-fit.js';
import { applyPatch, crop, newPicture, paste, type Picture } from './picture-codec.js';
import { REELS_ASIDE, Reel, type Spot } from './reel.js';
import { Reveal } from './reveal.js';
import { timeline, type Timeline } from './timeline.js';

export interface FilmSource {
  /** What there is of the recording as the film opens, oldest first. */
  readonly records: readonly RecordHead[];
  /** What is there of one of them now. */
  record(n: number): Promise<{ head: RecordHead; rows: TimeLapseRow[] } | null>;
}

export interface FilmOptions {
  /** How long it is; null: as slow as it was drawn, which it never is slower than. */
  seconds: number | null;
  /** What see-through pages lie on: each channel. */
  background: 0 | 255;
  /** The finished drawing, opaque: its size is the film's. Without it the film is of the newest record's, and ends with that. */
  last: Picture | null;
  /** Told that part of `picture` is another now. */
  show(changed: PixelRect): void;
  /** When the page has its turn, of whoever has work of its own between the pictures; else the film sees to that. */
  slices?: Slices;
}

/** How long the drawing takes to come in the place of the last picture recorded. */
const LAST_DISSOLVE = 0.2;
/** How far the film's clock may be ahead of what is on screen: from there on it waits. */
const MOST_AHEAD = 0.25;
/** What is passed on the way is shown no more often than the screen could, in ms, or, where that takes long, for half of the time; and on the way back only if the picture would stand still for longer. */
const LEAST_STILL = 16, LEAST_STILL_BACK = 50;
/** The side of the squares in which it is noted what has to be laid on the background again. */
const TILE = 64;
/** How many pixels are laid or mixed between pauses. */
const PIXELS_AT_ONCE = 1 << 18;
const FINISHED = -1;

/** How long the page is kept from other things at a time for what is to be seen, and to open a record ahead of time, beside a film that plays. */
const AT_ONCE: SliceOptions = { ms: 8, most: 24 }, AHEAD: SliceOptions = { ms: 4 };

/** A record that is opened, or was. */
interface Opening {
  /** Null if nothing is left of it. */
  reel: Promise<Reel | null>;
  isDone: boolean;
  pace: SliceOptions;
}

/** One whole picture that comes in the place of another. */
interface Crossing {
  /** The record that it is the first picture of, or FINISHED. */
  into: number;
  from: Uint8ClampedArray;
  to: Uint8ClampedArray;
  share: number;
}

export class Film {
  /** What is on screen: opaque, always the same object. */
  readonly picture: Picture;
  /** Whether something of the recording can't be read. */
  isDamaged = false;
  /** Why it can't be played on: there isn't the memory for its pictures, say. */
  failure: unknown = null;
  /** Whether the background showed through anything recorded that has been on screen. */
  isSeeThrough = false;
  private _timeline: Timeline;
  /** The time that was asked for last, and the last that was reached. */
  private _wanted = 0;
  private _reached = 0;
  private _isWorking = false;
  private _isClosed = false;
  private _waiting: (() => void)[] = [];
  private _slices = new Slices(AT_ONCE);
  /** By their place in the source. */
  private _reels = new Map<number, Opening>();
  /** The record that is played, how many of its frames are in, and the last of them where it is only partly. */
  private _record = -1;
  private _reel: Reel | null = null;
  private _done = 0;
  private _reveal: { reveal: Reveal; box: PixelRect; to: Uint8ClampedArray } | null = null;
  /** The page as recorded, and on the background: `picture` itself, or fitted into that. */
  private _recorded = newPicture(1, 1);
  private _page = newPicture(1, 1);
  private _fit: PageFit | null = null;
  /** Squares of the page in which it isn't as recorded yet. */
  private _stale = new Set<number>();
  private _crossing: Crossing | null = null;
  /** What of the picture nobody was told of, when they were last, and how long it took. */
  private _changed: PixelRect | null;
  private _shownAt = -Infinity;
  private _showTime = 0;
  /** On the way back what is passed is no more than that. */
  private _isGoingBack = false;

  constructor(private _source: FilmSource, private _options: FilmOptions) {
    const { records } = _source, newest = records[records.length - 1], { last, seconds, background } = _options;
    this.picture = newPicture(last?.width ?? newest?.w ?? 1, last?.height ?? newest?.h ?? 1);
    this._changed = this._whole;
    fill(this.picture, background);
    this._timeline = timeline(records, seconds);
  }

  get length(): number {
    return this._timeline.length;
  }

  /** In seconds. */
  get time(): number {
    return this._wanted;
  }

  /** Makes the film longer or shorter, and stays at the same place in it. */
  setLength(seconds: number | null): Promise<void> {
    const share = this._wanted / this.length;
    this._timeline = timeline(this._source.records, seconds);
    this._reached = share * this.length;
    return this.seek(this._reached);
  }

  /** Goes there, and resolves once the picture is that of the time asked for last. */
  seek(time: number): Promise<void> {
    this._wanted = Math.max(0, Math.min(this.length, time));
    const there = new Promise<void>(resolve => { this._waiting.push(resolve); });
    if (!this._isWorking) void this._work();
    return there;
  }

  /** Plays on by so many seconds, or by less where the pictures don't come as fast. */
  advance(seconds: number) {
    void this.seek(Math.max(this._wanted, Math.min(this._wanted + seconds, this._reached + MOST_AHEAD)));
  }

  /** Ends all work. Nothing is shown after. */
  close() {
    this._isClosed = true;
    this._reels.clear();
    this._arrive();
  }

  private get _whole(): PixelRect {
    return { x: 0, y: 0, w: this.picture.width, h: this.picture.height };
  }

  private _arrive() {
    for (const resolve of this._waiting.splice(0)) resolve();
  }

  private async _work() {
    this._isWorking = true;
    this._slices = this._options.slices ?? new Slices(AT_ONCE);
    try {
      while (!this._isClosed) {
        const time = this._wanted;
        if (!await this._goTowards(time) || this._isClosed) continue;
        await this._lay();
        this._reached = time;
        this._isGoingBack = false;
        this._show();
        if (this._wanted === time) break;
      }
    } catch (error) {
      // (Work that is called off closes it first.)
      if (!this._isClosed) {
        console.warn('A time-lapse can\'t be played on:', error);
        this.isDamaged = true;
        this.failure = error;
      }
    }
    this._isWorking = false;
    if (this._isClosed) return;
    this._arrive();
    // What may be wanted next is there by then.
    this._openAhead(this._record + 1);
    this._openAhead(this._record - 1);
  }

  /** Whether the picture is that of `time` then. It isn't where another was asked for meanwhile. */
  private async _goTowards(time: number): Promise<boolean> {
    const { starts, end } = this._timeline, isEnd = time >= end;
    let asked = isEnd ? starts.length - 1 : Math.min(0, starts.length - 1);
    if (!isEnd) while (asked + 1 < starts.length && starts[asked + 1] <= time) asked++;
    if (this._reel && asked >= 0 && asked !== this._record) {
      const opening = this._opening(asked), isAhead = asked > this._record;
      Object.assign(opening.pace, AT_ONCE);
      // The one that is on screen goes on that way until then.
      if (!opening.isDone && !(this._crossing && isAhead)) {
        await this._play(this._record, this._reel, isAhead ? this._reel.end : { frame: 0, share: 1 }, () => this._wanted !== time || opening.isDone);
        await this._lay();
        this._show();
        if (this._wanted !== time) return false;
      }
    }
    const nearest = await this._upTo(asked) ?? await this._after(asked), { last } = this._options;
    if (nearest && !(isEnd && this._crossing?.into === FINISHED)) {
      const { n, reel } = nearest, span = (starts[n + 1] ?? end) - starts[n];
      const spot = n > asked ? { frame: 0, share: 1 } : isEnd || n < asked || span === 0 ? reel.end : reel.at(Math.max(0, time - starts[n]) / span, span);
      if (!await this._goTo(n, reel, spot, () => this._wanted !== time)) return false;
    }
    if (isEnd && last) {
      if (this._crossing?.into !== FINISHED) {
        await this._lay();
        this._crossing = { into: FINISHED, from: this.picture.data.slice(), to: last.data, share: 0 };
      }
      await this._cross(Math.min(1, (time - end) / LAST_DISSOLVE));
    }
    return true;
  }

  private async _goTo(n: number, reel: Reel, spot: Spot, isOver: () => boolean): Promise<boolean> {
    if (spot.frame === 0 && spot.share < 1) {
      if (this._crossing?.into === n) {
        await this._cross(spot.share);
        return true;
      }
      const before = await this._upTo(n - 1);
      if (before) {
        // The way to a picture that comes in the place of another leads by that.
        if (!await this._play(before.n, before.reel, before.reel.end, isOver)) return false;
        await this._lay();
        const from = this.picture.data.slice();
        this._enter(n, reel);
        await this._lay();
        this._crossing = { into: n, from, to: this.picture.data.slice(), share: 1 };
        await this._cross(spot.share);
        return true;
      }
      return this._play(n, reel, { frame: 0, share: 1 }, isOver);
    }
    return this._play(n, reel, spot, isOver);
  }

  /** Goes through the frames of a record up to there, or as far as it comes until that `isOver`. */
  private async _play(n: number, reel: Reel, { frame, share }: Spot, isOver: () => boolean): Promise<boolean> {
    if (this._crossing) this._endCrossing();
    if (this._reel !== reel) this._enter(n, reel);
    if (this._reveal && this._done === frame && share < 1) {
      this._isOther(await this._slices.run(this._reveal.reveal.show(share)));
      return true;
    }
    /** What has to be in whole. */
    const whole = share < 1 ? frame - 1 : frame;
    if (this._done > whole) {
      if (this._reveal) this._markStale([this._reveal.box]);
      const back = reel.goBack(this._recorded, this._done, whole);
      this._reveal = null;
      this._done = back.frame;
      this._isGoingBack = this._done < whole;
      this._markStale(back.changed);
    } else if (this._reveal) {
      const { box, to } = this._reveal;
      paste(this._page, box, to);
      this._isOther(box);
      this._reveal = null;
    }
    while (this._done < whole) {
      const next = await reel.frame(this._done + 1);
      if (!next) {
        this.isDamaged = true;
        return false;
      }
      for (const patch of next.patches) await this._slices.run(applyPatch(this._recorded, patch));
      this._markStale(next.patches);
      reel.played(++this._done, next, this._recorded);
      if (!this._slices.isOver) continue;
      const now = performance.now();
      if (now - this._shownAt > Math.max(this._isGoingBack ? LEAST_STILL_BACK : LEAST_STILL, this._showTime)) {
        await this._lay();
        this._show();
        this._showTime = this._shownAt - now;
      }
      await this._slices.pause();
      if (isOver() || this._isClosed) return false;
    }
    return share === 1 || this._begin(reel, share);
  }

  /** Plays the next frame up to a share of it. */
  private async _begin(reel: Reel, share: number): Promise<boolean> {
    const next = await reel.frame(this._done + 1);
    if (!next) {
      this.isDamaged = true;
      return false;
    }
    await this._lay();
    const box = next.patches.reduce<PixelRect | null>((all, patch) => unionRect(all ?? patch, patch), null);
    const from = box && crop(this._page, box);
    await this._slices.pause();
    for (const patch of next.patches) await this._slices.run(applyPatch(this._recorded, patch));
    reel.played(++this._done, next, this._recorded);
    if (!box || !from) return true;
    this._layOn(box);
    // (Of a whole page each of these takes a few milliseconds.)
    await this._slices.pause();
    const to = crop(this._page, box);
    paste(this._page, box, from);
    await this._slices.pause();
    const reveal = new Reveal(this._page, { box, from, to }, next.strokes, reel.ms(this._done));
    await this._slices.pause();
    await this._slices.run(reveal.prepare());
    this._reveal = { reveal, box, to };
    this._isOther(await this._slices.run(reveal.show(share)));
    return true;
  }

  /** Begins to play a record, with its first picture. */
  private _enter(n: number, reel: Reel) {
    const { width, height } = reel, { picture, _options: { background } } = this, next = n < this._record ? n - 1 : n + 1;
    this._reel?.leave();
    this._reel = reel;
    this._record = n;
    this._done = 0;
    this._reveal = null;
    this._isGoingBack = false;
    // The others' first pictures take room. Whoever goes on this way finds the next there, and whoever turns round those that were passed.
    for (const other of this._reels.keys()) if (Math.abs(other - n) > REELS_ASIDE) this._reels.delete(other);
    this._openAhead(next);
    if (this._recorded.width !== width || this._recorded.height !== height) this._recorded = newPicture(width, height);
    reel.copyFirst(this._recorded);
    const isWhole = width === picture.width && height === picture.height;
    this._fit = isWhole ? null : new PageFit(reel, picture);
    this._page = isWhole ? picture : newPicture(width, height);
    if (!isWhole) {
      fill(picture, background);
      this._changed = this._whole;
    }
    this._markStale([{ x: 0, y: 0, w: width, h: height }]);
  }

  private _markStale(rects: readonly PixelRect[]) {
    const across = Math.ceil(this._page.width / TILE);
    for (const { x, y, w, h } of rects) {
      for (let row = Math.floor(y / TILE); row * TILE < y + h; row++) {
        for (let column = Math.floor(x / TILE); column * TILE < x + w; column++) this._stale.add(row * across + column);
      }
    }
  }

  /** Lays what was recorded on the background, where that isn't done. */
  private async _lay() {
    const { width, height } = this._page, across = Math.ceil(width / TILE);
    for (const square of this._stale) {
      // With those to the right of it.
      let squares = 1;
      while ((square + squares) % across && this._stale.delete(square + squares)) squares++;
      const x = square % across * TILE, y = Math.floor(square / across) * TILE, rect = { x, y, w: Math.min(squares * TILE, width - x), h: Math.min(TILE, height - y) };
      this._layOn(rect);
      this._isOther(rect);
      if (this._slices.isOver) await this._slices.pause();
    }
    this._stale.clear();
  }

  private _layOn(rect: PixelRect) {
    if (this._reel!.isOpaque) copy(this._recorded, this._page, rect);
    else if (layOn(this._recorded, this._page, rect, this._options.background)) this.isSeeThrough = true;
  }

  /** Part of the page is another now: so is that of the picture where it is. */
  private _isOther(rect: PixelRect | null) {
    if (!rect) return;
    const shown = this._fit ? this._fit.draw(this._page, this.picture, rect) : rect;
    this._changed = this._changed ? unionRect(this._changed, shown) : shown;
  }

  /** Has the picture be that far from the one before to the one after. */
  private async _cross(share: number) {
    const crossing = this._crossing!, { from, to } = crossing, { data } = this.picture;
    if (share === crossing.share) return;
    crossing.share = share;
    for (let start = 0; start < data.length; start += 4 * PIXELS_AT_ONCE) {
      const end = Math.min(data.length, start + 4 * PIXELS_AT_ONCE);
      for (let i = start; i < end; i++) data[i] = from[i] + (to[i] - from[i]) * share;
      await this._slices.pause();
    }
    this._changed = this._whole;
  }

  /** Goes on from the page that is played. */
  private _endCrossing() {
    const { into, from, to } = this._crossing!;
    this.picture.data.set(into === FINISHED ? from : to);
    this._changed = this._whole;
    this._crossing = null;
  }

  private _show() {
    if (!this._changed || this._isClosed) return;
    const changed = this._changed;
    this._changed = null;
    this._options.show(changed);
    this._shownAt = performance.now();
  }

  /** The last record up to the `n`-th of which there is something. */
  private async _upTo(n: number): Promise<{ n: number; reel: Reel } | null> {
    for (; n >= 0; n--) {
      const reel = await this._open(n);
      if (reel) return { n, reel };
    }
    return null;
  }

  private async _after(n: number): Promise<{ n: number; reel: Reel } | null> {
    for (n++; n < this._source.records.length; n++) {
      const reel = await this._open(n);
      if (reel) return { n, reel };
    }
    return null;
  }

  private _openAhead(n: number) {
    if (n >= 0 && n < this._source.records.length) void this._open(n);
  }

  private _open(n: number): Promise<Reel | null> {
    return this._opening(n).reel;
  }

  private _opening(n: number): Opening {
    let opening = this._reels.get(n);
    if (!opening) {
      const head = this._source.records[n], pace = { ...AHEAD };
      const reel = this._source.record(head.n).then(found => Reel.open(head, found, n === 0, new Slices(pace))).catch(() => ({ reel: null, isWhole: false })).then(({ reel, isWhole }) => {
        if (!isWhole) this.isDamaged = true;
        opening!.isDone = true;
        return reel;
      });
      opening = { reel, isDone: false, pace };
      this._reels.set(n, opening);
    }
    return opening;
  }
}

function fill({ data }: Picture, background: number) {
  data.fill(background);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
}

/** A picture on a background, opaque, and whether that shows through it anywhere. */
export function onBackground(picture: Picture, background: FilmOptions['background']): { picture: Picture; isSeeThrough: boolean } {
  const page = newPicture(picture.width, picture.height);
  return { picture: page, isSeeThrough: layOn(picture, page, { x: 0, y: 0, w: page.width, h: page.height }, background) };
}

function copy({ data, width }: Picture, to: Picture, { x, y, w, h }: PixelRect) {
  for (let row = 0, at = (y * width + x) * 4; row < h; row++, at += 4 * width) to.data.set(data.subarray(at, at + 4 * w), at);
}

/** Lays a part of a picture on the background; whether that shows through. */
function layOn(recorded: Picture, page: Picture, { x, y, w, h }: PixelRect, background: number): boolean {
  const { data, width } = recorded, to = page.data, whole = new Uint32Array(data.buffer), toWhole = new Uint32Array(to.buffer);
  let isSeeThrough = false;
  for (let row = y; row < y + h; row++) {
    for (let n = row * width + x, end = n + w, i = 4 * n; n < end; n++, i += 4) {
      const alpha = data[i + 3], rest = background * (255 - alpha);
      if (alpha === 255) {
        toWhole[n] = whole[n];
        continue;
      }
      isSeeThrough = true;
      to[i] = (data[i] * alpha + rest) / 255;
      to[i + 1] = (data[i + 1] * alpha + rest) / 255;
      to[i + 2] = (data[i + 2] * alpha + rest) / 255;
      to[i + 3] = 255;
    }
  }
  return isSeeThrough;
}
