// Records how a drawing comes about. After each step it looks at the blocks of
// the page that this can have changed, a few milliseconds at a time, and what
// is another there becomes a frame. The frames are stored after the drawing,
// never ahead of it. What is undone leaves the recording again
// (`history-place.ts`), so that what it ends with is always the drawing, and
// is kept beside it for Redo (`undone.ts`).
//
// `docs/plans/2026-12-25-time-lapse-plan.md` says why things are as they are
// (§3.2, §3.4, §3.5).

import { giveSurface, takeSurface, tilesOf } from '../engine/stack-renderer.js';
import { StorageQuotaError } from '../storage/errors.js';
import type { FramePlace, RecordHead, StepMark, TimeLapseHeader, TimeLapseRow, TimeLapseStore } from '../storage/types.js';
import type { HistoryEntry, Layer } from '../types.js';
import { canCompress } from '../utils/canvas-helpers.js';
import type { PixelRect } from '../utils/image-diff.js';
import { Slices, inNextTask } from '../utils/slices.js';
import { isCorruptRecord } from '../utils/storage-serialization.js';
import { Blocks, markChanged, markTouched, type Size } from './blocks.js';
import { Capture } from './capture.js';
import type { FilmSource } from './film.js';
import { bytesOf, firstFrames, framesIn, packFrame, readFrame, rowOf, sizeOf, type PackedFrame } from './frame.js';
import { NO_STEP, placeOf, stepName } from './history-place.js';
import { applyPatch, encodePatch, newPicture, paste, putBack, recordingSize, type Coding, type Encoded, type Patch, type Picture } from './picture-codec.js';
import { smallerHeader, smallerOf, withSmaller, type Choice, type Smaller } from './shorten.js';
import { StrokeTrace, strokePaths, type StrokePath } from './stroke-path.js';
import { Undone, type Piece } from './undone.js';

/** How long the page is kept from other things at a time: half a frame at the most, and nobody waits for this. */
const SLICE_MS = 4;
/** A stroke is recorded at once, any other step once no more have come for so long, as Redo goes on while its key is held. */
const QUIET_MS = 150;
/** How long it waits before it looks again whether the drawing is let go of, and at the most after it was not. */
const RETRY_MS = 100, MOST_RETRY_MS = 1000;
/** What leaves a project waits so long at the most for what is still to be recorded. */
const SETTLE_MS = 500;
/** Whatever stores the recording waits so long at the most: a save, that is. */
const STORE_MS = 5000;
/** How often it tries to have done what somebody said of the recording, where other tabs change it meanwhile. */
const MOST_TRIES = 3;
/** A record ends when its frames come to twice its first picture, but not before or after so many bytes, or to so many. */
const FULL_SHARE = 2, LEAST_FULL = 256 * 1024, MOST_FULL = 2 * 1024 * 1024, MOST_FRAMES = 400;
/** How many steps are marked: more than twice as many as history holds. */
const MOST_MARKS = 120;
/** What the values may take that the newest frames wrote over, for undo. */
const UNDO_BYTES = 8 * 1024 * 1024;
/** What frames may take that nobody has stored. */
const UNSTORED_BYTES = 32 * 1024 * 1024;
/** What undone frames may take once storage hasn't them any more: half of that, as nobody has stored them when they come back. */
const UNDONE_BYTES = UNSTORED_BYTES / 2;
/** What the frame that is being made may have when more comes on top: with all of the largest picture once more it still is one that can be read. */
const MOST_BEFORE_MORE = 4 * 1024 * 1024;
/** What a step takes in the film that isn't a stroke, and what was missed. */
const STEP_MS = 300, MISSED_MS = 600;
/** The side of what is taken at a time where all of it has to be made for that. */
const SMALL_PART = 64;

const NOTHING: Uint8Array = new Uint8Array(0);
const NO_ORDERS = { on: false, from: null };

export interface RecorderHost {
  readonly projectId: string;
  readonly store: TimeLapseStore;
  /** The document's size. */
  page(): Size;
  layers(): readonly Layer[];
  /** `trimmed`: how many steps have fallen out at its bottom so far, those that only selected something not counted. */
  history(): { entries: readonly HistoryEntry[]; index: number; trimmed: number };
  /** What an entry's record is stored under. */
  keyOf(entry: HistoryEntry): string;
  /** Whether the layers hold all there is to see, and nobody is about to change them. */
  isSettled(): boolean;
  /** Whether `draw` has to make all that it draws. */
  makesParts(): boolean;
  /** Draws a part of the drawing as it is committed; false if that can't be had yet, which it always can be `now`. */
  draw(ctx: CanvasRenderingContext2D, rect: PixelRect, now: boolean): boolean;
  /** Whether anything of a recording may be stored: not before the person was told that drawings are recorded. */
  mayStore(): boolean;
  /** It has read what there was of a recording. */
  opened(): void;
  /** There may be something to store. */
  recorded(): void;
  /** It was stored as far as it can be now, or that failed. */
  stored(): void;
}

export interface RecorderOptions {
  /** Whether a drawing is recorded that hasn't its own switch. */
  records: boolean;
  isPaused: boolean;
  /** Only `records` says whether the drawing is recorded, as with a host: a switch of its own stays as it is stored, and none is given to it. */
  ignoresSwitch?: boolean;
  /** What it records goes in records of its own, from `ownFrom` on, and not in one that is there. */
  isApart?: boolean;
  /** The page is one that nobody has painted on, of this colour (null: see-through), and history begins with it. */
  blank?: { background: string | null };
}

/** A step that is still to be recorded. */
interface Waiting {
  step: string;
  /** Null once it has fallen out of history. */
  entry: HistoryEntry | null;
  path: StrokePath | null;
  /** The blocks it can have changed; null as long as nobody has looked. */
  blocks: Uint8Array | null;
  /** Whether they are among those to be looked at. */
  isIn: boolean;
  /** It was made while nothing was recorded. */
  isMissed: boolean;
}

/** A frame that this session has made. */
interface Made {
  n: number;
  frame: number;
  ms: number;
  /** Whose work is in it: it is stored once they are. */
  steps: string[];
  /** What is still to be packed: a first picture, or what changed. */
  content: { picture: Picture; coding: Coding } | { strokes: StrokePath[]; patches: Patch[] } | null;
  /** Null until it is packed, and once it is stored. */
  data: ArrayBuffer | null;
  /** What it wrote over, the last first to be put back; null once that is let go of, and of a first picture. */
  undo: Pick<Encoded, 'patch' | 'before'>[] | null;
}

/** A frame that was undone. */
interface Kept {
  n: number;
  frame: number;
  made: Made;
  /** Whether storage has it, and its bytes, until the next write. */
  isStored: boolean;
  /** Null where that isn't known, or what is in it still has to be packed. */
  size: { bytes: number; ms: number } | null;
  /** The record that it was cut off, as that was. */
  of: { head: RecordHead; isClosed: boolean; isLost: boolean };
}

/** What came of a job: `waits`, as the drawing isn't let go of or its picture isn't there. */
type Outcome = 'done' | 'too soon' | 'waits' | 'failed';

export class TimeLapseRecorder {
  private _isEnded = false;
  private _isPaused: boolean;
  /** Settles once the recording that is there has been read. */
  private _opened: Promise<void>;
  /** Whether it has, and history is followed. */
  private _isOpen = false;
  /** Whether this browser can write frames, for all that is known. */
  private _canRecord = true;
  /** The drawing's own switch. */
  private _own: boolean | undefined;
  /** What the person has said that isn't stored yet: how that switch is to be, and from which record on what was recorded is to go (null: nowhere). */
  private _orders: { on: boolean; from: number | null } = NO_ORDERS;
  /** The revision of the header that is stored; null without one. */
  private _revision: number | null = null;
  private _storedSteps = '[]';

  // What the recording is, stored or not.
  private _records: RecordHead[] = [];
  private _marks: StepMark[] = [];
  /** What the frames of a record take, and how long, where that is known: of those made here, and of one that was read. */
  private _sizes = new Map<number, { bytes: number; ms: number }[]>();
  /** Records that nothing is added to, as they came from a file, and those whose last picture can't be had. */
  private _closed = new Set<number>();
  private _ownFrom = 1;
  private _lost = new Set<number>();
  /** The recorded picture as whoever plays the recording has it at its end; null if it has to be found first. */
  private _last: Picture | null = null;
  /** That of a record's first `frames`, from which it is found once others have come back. */
  private _behind: { picture: Picture; n: number; frames: number } | null = null;
  /** The newest frames, unbroken: all that aren't stored, and those that can be put back. */
  private _made: Made[] = [];
  /** How many frames of a record storage has, or is about to have, and where some are to be cut off there: how many stay, `of` how many. */
  private _stored = new Map<number, number>();
  private _cuts = new Map<number, { to: number; of: number }>();
  /** What was undone and can be redone, and whether the page was to be compared whole before that. */
  private _undone = new Undone<Kept>();
  private _comparedWhole = false;
  /** The frames of a record, just read. */
  private _tape: { n: number; frames: PackedFrame[] } | null = null;

  // What is still to be recorded.
  private _waiting: Waiting[] = [];
  private _comparesWhole = false;
  /** The steps on both sides of where history stood last, and how many had fallen out. */
  private _applied: string[] = [];
  private _redo: string[] = [];
  private _trimmed = 0;
  private _isStarting = true;
  /** Whether anything was done since it was opened: only looking at a drawing stores nothing. */
  private _isTouched = false;

  // The frame that is being made.
  private _blocks: Blocks | null = null;
  private _capture: Capture | null = null;
  /** The blocks that are still to be looked at, and whether all were put there. */
  private _todo = NOTHING;
  private _allAreIn = false;
  private _making: Encoded[] = [];
  /** A record's first picture, as far as it has been taken. */
  private _picture: Picture | null = null;
  /** Another one whenever something that is under way comes to nothing. */
  private _version = 0;

  // When.
  private _job: Promise<void> | null = null;
  private _dueAt = 0;
  private _timer: ReturnType<typeof setTimeout> | null = null;
  private _frame = 0;
  private _callOff: (() => void) | null = null;
  private _retryMs = RETRY_MS;
  /** Until when something waits for all of it to be recorded. */
  private _settlesUntil: number | null = null;
  private _writing: Promise<void> = Promise.resolve();
  /** The store has kept somebody waiting for longer than that, and still does. */
  private _isLate = false;
  /** What the person has said is just being stored. */
  private _isOrdering = false;
  /** The last time there was no room to store it. */
  private _lackedRoom = false;
  /** The steps that the stored drawing has, or had; null as long as that isn't known. */
  private _covered: ReadonlySet<string> | null = null;

  /** Something was done before the store said what there is. */
  private _isEarly = false;
  /** The store hasn't said it, or not in time. It is asked again as there is something to store. */
  private _isUnread = false;

  constructor(private _host: RecorderHost, private _options: RecorderOptions) {
    this._isPaused = _options.isPaused;
    ({ applied: this._applied, redo: this._redo } = this._history());
    this._opened = this._open();
  }

  // ── For the app ───────────────────────────────────────────

  get projectId(): string {
    return this._host.projectId;
  }

  /** The drawing's own switch, if it has one, as far as is known. */
  get ownSwitch(): boolean | undefined {
    return this._own;
  }

  /** The first record that wasn't there before it. */
  get ownFrom(): number {
    return this._ownFrom;
  }

  /** Whether it has read what there was, and has the recording. */
  get isOpen(): boolean {
    return this._isOpen && !this._isEnded;
  }

  /** Whether the drawing is to be recorded, by its own switch or else by the setting. */
  get isOn(): boolean {
    return !this._isEnded && this._canRecord && ((this._options.ignoresSwitch ? undefined : this._own) ?? this._options.records);
  }

  /** Whether the drawing's steps are recorded now. */
  get isRecording(): boolean {
    return this.isOn && !this._isPaused;
  }

  /** Whether there is anything to watch: more than the picture that it begins with. */
  get hasSteps(): boolean {
    return hasSteps(this._records);
  }

  /** Whether something isn't stored yet, or isn't recorded, of what was done to the drawing or said of its recording. */
  get hasWork(): boolean {
    return !this._isEnded && (this.hasOrders || this.hasUnstored || (this._isTouched && this._waits));
  }

  /** Whether something was recorded, or undone, that storage doesn't know of. */
  get hasUnstored(): boolean {
    return !this._isEnded && this._isTouched && (this._cuts.size > 0 || this._made.some(made => made.data && !this._isStored(made)));
  }

  /** Whether something that the person has said of the recording isn't stored. */
  get hasOrders(): boolean {
    return this._isOrdering || this._orders.on || this._orders.from !== null;
  }

  /** Whether what was recorded waits in memory, as storage is full. */
  get lacksRoom(): boolean {
    return this._lackedRoom && this.hasUnstored;
  }

  /** Whether storage has any of it: what only waits in memory can give no room. */
  get isStored(): boolean {
    return this._stored.size > 0;
  }

  /** What there is of the recording, stored or not. */
  get heads(): readonly Readonly<RecordHead>[] {
    return this._records;
  }

  /** Whether it only follows history for the time being, as in Child Mode. */
  set isPaused(isPaused: boolean) {
    this._turn(() => { this._isPaused = isPaused; });
  }

  /** Whether drawings are recorded that haven't their own switch, as the setting has it now. */
  set records(records: boolean) {
    this._turn(() => { this._options.records = records; });
  }

  /** Gives the drawing a switch of its own. What there is of a recording stays; what is undone later still leaves it. */
  async setOwnSwitch(on: boolean): Promise<void> {
    await this._opened;
    this._orders = { ...this._orders, on: true };
    this._turn(() => { this._own = on; });
  }

  /** Lets go of all that was recorded, or of the records `from` one on. It goes on from the picture as it is, if it is on; storage has them until the next `store`. */
  async deleteAll(from = 0): Promise<void> {
    await this._opened;
    if (!this._isOpen || this._isEnded) return;
    this._orders = { ...this._orders, from: Math.min(from, this._orders.from ?? from) };
    this._empty(from);
    this._start();
  }

  /** Does what makes it record or not, and all that follows from that. */
  private _turn(change: () => void) {
    const was = this.isRecording;
    change();
    if (!this._isOpen || this.isRecording === was) return;
    if (was) {
      this._letGoOfPictures();
      return;
    }
    // (Without a recording there was nothing to follow history for.)
    if (this._records.length === 0) this._start();
    this._arm(QUIET_MS);
  }

  /** What follows a stroke that begins now; null if it isn't recorded. */
  newTrace(): StrokeTrace | null {
    if (!this.isRecording) return null;
    const page = this._host.page(), picture = recordingSize(page.width, page.height);
    return new StrokeTrace(picture.width / page.width, picture.height / page.height);
  }

  /** History is another now. Within the change that made it, so nothing is looked at here. */
  historyChanged() {
    if (this._isEnded) return;
    const { trimmed, entries, applied, redo } = this._history(), last = applied[applied.length - 1];
    if (isSame(applied, this._applied) && isSame(redo, this._redo)) return;
    if (!this._isOpen) {
      this._isEarly = true;
      return;
    }
    const isNew = last !== undefined && !this._applied.includes(last) && !this._redo.includes(last), fell = trimmed - this._trimmed;
    this._isTouched = true;
    this._place(fell);
    this._arm(isNew && strokePaths.has(entries.get(last)!) ? 0 : QUIET_MS);
  }

  /** The canvas has a picture again that parts can be taken from. */
  pictureIsWhole() {
    if (this._waits) this._armUntilDue();
  }

  /** Records what there is, or as much of it as can be now, for half a second at the most, or as long as is said (`Infinity`: until it is done). (A drawing to which nothing was done is left as it is.) */
  async settle(most = SETTLE_MS): Promise<void> {
    if (this._isEnded || this._isUnread || (this._isOpen && !(this._isTouched && this._waits))) return;
    const until = performance.now() + most;
    this._settlesUntil = Math.max(until, this._settlesUntil ?? 0);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const all = async () => {
      await this._opened;
      this._dueAt = 0;
      // One may be at its end already.
      await this._job;
      await this._work();
    };
    try {
      await Promise.race([all(), ...(most < Infinity ? [new Promise(resolve => { timer = setTimeout(resolve, most); })] : [])]);
    } finally {
      clearTimeout(timer);
      // Someone else may wait for longer.
      if (this._settlesUntil === until) this._settlesUntil = null;
    }
  }

  /** The steps that stand now, all of which are in the drawing as it is, still in history or not: what a save of it covers. */
  standing(): ReadonlySet<string> {
    return new Set([...this._applied, ...this._marks.map(({ step }) => step), ...this._waiting.map(({ step }) => step), ...this._made.flatMap(({ steps }) => steps)]);
  }

  /**
   * Stores the recording as far as the drawing goes that has just been stored,
   * with these steps. It doesn't throw: what fails waits for the next time. Nor
   * does it keep anybody waiting for a store that doesn't answer: a save is in
   * the way of all that come after it, so they go on without.
   */
  store(covered?: ReadonlySet<string>): Promise<void> {
    if (covered) this._covered = covered;
    const written = this._writing = this._writing.then(async () => {
      try {
        // Where another tab has changed what is stored, that is read again
        // first, and what was said here is done to what it left.
        for (let i = 0; i < MOST_TRIES; i++) {
          if (this._isUnread) this._opened = this._open();
          await this._opened;
          if (this._isUnread || await this._write(covered ?? this._covered ?? new Set()) || !this.hasOrders) break;
        }
        this._lackedRoom = false;
      } catch (error) {
        console.warn('A time-lapse couldn\'t be stored:', error);
        this._lackedRoom = error instanceof StorageQuotaError;
      }
      if (!this._isEnded) this._host.stored();
    });
    void written.then(() => { if (written === this._writing) this._isLate = false; });
    if (this._isLate) return Promise.resolve();
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        console.warn('A time-lapse takes long to be stored');
        this._isLate = true;
        resolve();
      }, STORE_MS);
      void written.then(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  /**
   * Makes records smaller, in storage and here at once, all of them or none,
   * and says how many bytes less that is; null, and nothing is done, where
   * they aren't what they were any more, or another tab has changed the
   * recording. The newest record always stays as it is. Only the last part of
   * this keeps `store` waiting.
   */
  async shorten(choices: readonly Choice[], pause: () => Promise<void>): Promise<number | null> {
    await this._opened;
    await this._writing;
    if (!this.isOpen) return null;
    const { projectId, store } = this._host, smaller: Smaller[] = [];
    for (const { n, way } of choices) {
      const head = this._records.find(record => record.n === n), made = head && await smallerOf(store, projectId, { ...head }, way, pause);
      if (!made) return null;
      smaller.push(made);
    }
    const written = this._writing.then(() => this._replace(smaller));
    this._writing = written.then(() => {}, () => {});
    return written;
  }

  /**
   * What there is of the recording now, for a film, stored or not. That stays
   * as it is, whatever is stored, cut off or added from then on.
   */
  source(): FilmSource {
    const { projectId, store } = this._host, written = this._writing, stored = new Map(this._stored), all = new Map(stored), own = new Map<number, Map<number, ArrayBuffer>>();
    for (const { n, frame, data } of this._made) {
      if (data) own.set(n, (own.get(n) ?? new Map<number, ArrayBuffer>()).set(frame, data));
      else if (frame >= (stored.get(n) ?? 0)) break;
      all.set(n, Math.max(all.get(n) ?? 0, frame + 1));
    }
    const records = this._headsWith(all);
    return {
      records,
      record: async n => {
        const head = records.find(record => record.n === n)!, most = Math.min(stored.get(n) ?? 0, head.frames);
        // What is just being stored is there once that is done.
        if (most > 0) await written;
        const found = most > 0 ? await store.record(projectId, n) : null, rows: TimeLapseRow[] = [];
        let count = 0;
        for (const row of found?.rows ?? []) {
          if (count === most) break;
          rows.push(await firstFrames(row, most - count) ?? row);
          count += framesIn(await bytesOf(rows[rows.length - 1])).frames.length;
        }
        // (Someone else can have made it smaller, but never one that is still added to.)
        for (let row; (row = own.get(n)?.get(count)) && (!found || found.head.w === head.w); count++) rows.push(row);
        return count > 0 ? { head: found?.head ?? head, rows } : null;
      },
    };
  }

  /** Ends it. What isn't stored is dropped. */
  end() {
    this._isEnded = true;
    this._disarm();
    this._letGoOfPictures();
    this._made = [];
    this._marks = [];
    this._waiting = [];
    this._undone.clear();
  }

  // ── Where history stands ──────────────────────────────────

  private async _open() {
    let header: TimeLapseHeader | null;
    try {
      header = await this._host.store.header(this._host.projectId);
      this._isUnread = false;
    } catch (error) {
      if (!this._isUnread) console.warn('Whether there is a time-lapse isn\'t known yet:', error);
      this._isUnread = true;
      // By then more may have been done than history still has.
      this._options.blank = undefined;
      return;
    }
    try {
      // (Nothing can be stored without that: `packFrame`.)
      this._canRecord = await canCompress();
      if (this._isEnded) return;
      this._take(header);
      const stood = this.standing();
      this._start();
      // The stored drawing has all of these as long as nothing is done to it.
      if (this._isEarly || !this._isTouched) this._covered ??= this._isEarly ? stood : this.standing();
      this._isTouched ||= this._isEarly;
      this._isEarly = false;
      this._host.opened();
    } catch (error) {
      // As good as a drawing that isn't recorded: what is there stays as it is.
      this.end();
      console.warn('A time-lapse can\'t be read:', error);
    }
  }

  /** Has the recording be what is stored, but for what was said of it since. */
  private _take(header: TimeLapseHeader | null) {
    if (!this._orders.on) this._own = header?.on;
    this._revision = header?.revision ?? null;
    this._records = (header?.records ?? []).map(record => ({ ...record }));
    // (Marks that make no sense are none: the page is compared once, then, and they are stored anew.)
    this._marks = Array.isArray(header?.steps) && header.steps.every(mark => typeof mark?.step === 'string' && mark.n > 0) ? header.steps : [];
    this._storedSteps = JSON.stringify(this._marks);
    this._stored = new Map(this._records.map(({ n, frames }) => [n, frames]));
    this._isOpen = true;
    const n = this._newest?.n ?? 0;
    this._ownFrom = n + 1;
    if (this._options.isApart) this._closed.add(n);
    if (this._orders.from !== null) this._empty(this._orders.from);
  }

  /** Lets go of the records `from` one on, of which what is stored is to be cut off. */
  private _empty(from: number) {
    this._takeBack();
    this._undone.clear();
    this._last = this._behind = null;
    const first = this._records.find(({ n }) => n >= from);
    if (first) this._cut({ n: first.n, frame: 0 });
    this._made = this._made.filter(({ n }) => n < from);
    this._marks = this._marks.filter(({ n }) => n < from);
    this._waiting = [];
    this._comparesWhole = false;
    // The picture that it goes on from is stored with the next step.
    this._isTouched = false;
  }

  /** Begins to follow history, from what there is of a recording. */
  private _start() {
    this._isStarting = true;
    const { blank } = this._options, { applied, redo, trimmed } = this._history();
    this._options.blank = undefined;
    this._trimmed = trimmed;
    if (this._records.length === 0 && !this.isRecording) return;
    if (this._records.length === 0 && blank) {
      const { width, height } = this._host.page(), size = recordingSize(width, height);
      this._begin('start', plain(size, blank.background), 'whole', []);
      this._marks = [{ step: NO_STEP, n: 1, first: 0, last: 0 }];
      // History began with this page: nothing of it can be lost, and any step came since.
      this._isStarting = false;
      this._isTouched = applied.length + redo.length > 0;
    }
    this._place(0);
    if (this.isRecording) this._arm(QUIET_MS);
  }

  /** The names of the steps on both sides of where it stands, without those that only select something, and the entries by those. */
  private _history() {
    const { entries, index, trimmed } = this._host.history(), byName = new Map<string, HistoryEntry>(), applied: string[] = [], redo: string[] = [];
    entries.forEach((entry, i) => {
      if (entry.type === 'selection') return;
      const step = stepName(this._host.keyOf(entry));
      byName.set(step, entry);
      (i <= index ? applied : redo).push(step);
    });
    return { applied, redo, trimmed, entries: byName };
  }

  /** Finds out what the recording has to do for history to be where it is (`placeOf`): cut off what was undone, put back what was redone, and record what else came. `fell`: how many steps have just fallen out at the bottom. */
  private _place(fell: number) {
    const { applied, redo, trimmed, entries } = this._history(), fallen = this._applied.slice(0, fell), before = this._waiting;
    this._applied = applied;
    this._redo = redo;
    this._trimmed = trimmed;
    const back = this._undone.take(new Set(applied)), canCome = new Set(redo);
    if (back) this._bringBack(back);
    this._undone.keep(canCome);
    if (this._records.length === 0 && !this.isRecording) return;
    const { cut, marks, add, whole } = placeOf(this._marks, { applied, redo, starting: this._isStarting });
    this._isStarting = false;
    const waited = new Map(before.map(waiting => [waiting.step, waiting]));
    // What falls out while it waits goes on waiting, and so does what fell out
    // before and is to be recorded again. Anything else that is gone was
    // called off, a picture that was pasted, say: nothing is left of that.
    const gone = [...new Set([...waited.keys(), ...add])].filter(step => !entries.has(step)
      && (!waited.has(step) || fallen.includes(step) || waited.get(step)!.entry === null));
    const steps = whole ? add : [...gone, ...add.filter(step => !gone.includes(step))];
    const next = steps.map((step): Waiting => waited.get(step) ?? {
      step, entry: entries.get(step) ?? null, path: strokePaths.get(entries.get(step)!) ?? null, blocks: null, isIn: false, isMissed: !this.isRecording || !this._isTouched,
    });
    // What was taken so far stays where more comes on top of it.
    const goesOn = before.every(({ step }, i) => next[i]?.step === step);
    if (!goesOn) this._takeBack();
    if (cut) {
      if (this._undone.isEmpty) this._comparedWhole = this._comparesWhole;
      const frames = this._cut(cut), newest = this._newest;
      this._undone.add({ from: { n: newest?.n ?? 0, frame: newest?.frames ?? 0 }, after: marks[marks.length - 1]?.step ?? null, marks: this._marks.slice(marks.length), frames });
      this._undone.keep(canCome);
    }
    if (whole) this._comparesWhole = true;
    this._marks = marks;
    this._waiting = next;
    for (const waiting of next) if (waiting.entry && !entries.has(waiting.step)) this._letGoOf(waiting);
  }

  /** The entry of a step that has fallen out isn't held on to, but for where it can have changed something. */
  private _letGoOf(waiting: Waiting) {
    if (!waiting.blocks && this._blocks) {
      waiting.blocks = this._blocks.none();
      markTouched(waiting.blocks, this._blocks, waiting.entry!, this._host.layers());
    }
    waiting.entry = null;
  }

  /** Cuts frames off the end, and puts the picture back that was there before them if it can. It gives them, as they may come back. */
  private _cut({ n, frame }: FramePlace): Kept[] {
    const isGone = (record: number, at: number) => record > n || (record === n && at >= frame), gone: Omit<Kept, 'made'>[] = [];
    for (const record of this._records) {
      if (record.n < n) continue;
      const sizes = this._sizes.get(record.n), stored = this._stored.get(record.n) ?? 0;
      const of = { head: { ...record }, isClosed: this._closed.has(record.n), isLost: this._lost.has(record.n) };
      for (let i = record.n > n ? 0 : frame; i < record.frames; i++) gone.push({ n: record.n, frame: i, isStored: i < stored, size: sizes?.[i] ?? null, of });
    }
    if (gone.length === 0) return [];
    this._takeBack();
    const made: Made[] = [];
    while (this._made.length > 0) {
      const newest = this._made[this._made.length - 1];
      if (!isGone(newest.n, newest.frame)) break;
      this._made.pop();
      made.unshift(newest);
      // (One that began with the last picture of the record before ends with that as well.)
      if (newest.frame === 0 && this._head(newest.n).begins === 'on') continue;
      if (this._last && newest.undo) for (const { patch, before } of [...newest.undo].reverse()) putBack(this._last, patch, before!);
      else this._last = null;
    }
    // Of those before nothing is here but that they are there.
    const others = gone.length - made.length;
    if (others > 0) this._last = null;
    for (const record of [...this._records].reverse()) {
      if (record.n < n) break;
      const stays = record.n > n ? 0 : frame, stored = this._stored.get(record.n) ?? 0;
      if (stays >= record.frames) continue;
      if (stays < stored) {
        this._cuts.set(record.n, { to: stays, of: this._cuts.get(record.n)?.of ?? stored });
        this._stored.set(record.n, stays);
      }
      if (stays === 0) {
        this._records.pop();
        this._forget(record.n);
        continue;
      }
      record.frames = stays;
      const sizes = this._sizes.get(record.n);
      if (sizes) this._measure(record, sizes.slice(0, stays));
    }
    const behind = this._behind;
    if (behind && isGone(behind.n, behind.frames - 1)) this._behind = null;
    else if (behind && behind.n === this._newest?.n && behind.frames === this._newest.frames) {
      this._last = behind.picture;
      this._behind = null;
    }
    return gone.map((kept, i) => ({ ...kept, made: made[i - others] ?? { n: kept.n, frame: kept.frame, ms: 0, steps: [], content: null, data: null, undo: null } }));
  }

  /** Puts back what was cut off, as it was, in the place of whatever was recorded there meanwhile. */
  private _bringBack({ from, after, marks, frames }: Piece<Kept>) {
    this._takeBack();
    this._cut(from);
    this._marks = [...this._marks.slice(0, 1 + this._marks.findIndex(({ step }) => step === after)), ...marks];
    this._comparesWhole = this._comparedWhole;
    if (frames.length === 0) return;
    // The last picture is found once it is needed (`_findLast`), as more may come back before.
    if (this._last) this._behind = { picture: this._last, n: this._newest!.n, frames: this._newest!.frames };
    this._last = this._tape = null;
    for (const { n, frame, made, isStored, size, of } of frames) {
      if (this._newest?.n !== n) {
        this._records.push({ ...of.head, frames: 0 });
        this._sizes.set(n, []);
        if (of.isClosed) this._closed.add(n);
        if (of.isLost) this._lost.add(n);
      }
      const record = this._newest!, sizes = this._sizes.get(n);
      record.frames = frame + 1;
      if (size && sizes) this._measure(record, [...sizes, size]);
      else if (!made.content) {
        // It is all there again, or has to be read to be measured.
        this._sizes.delete(n);
        if (record.frames === of.head.frames) Object.assign(record, of.head);
      }
      // What was only read is stored with the step that it came with.
      if (made.steps.length === 0) made.steps = [marks.find(mark => mark.last !== undefined && (mark.n > n || (mark.n === n && mark.last >= frame)))!.step];
      this._made.push(made);
      if (!isStored) continue;
      this._stored.set(n, record.frames);
      const cut = this._cuts.get(n);
      if (cut && record.frames < cut.of) this._cuts.set(n, { ...cut, to: record.frames });
      else this._cuts.delete(n);
    }
  }

  private _forget(n: number) {
    if (this._tape?.n === n) this._tape = null;
    this._stored.delete(n);
    this._sizes.delete(n);
    this._closed.delete(n);
    this._lost.delete(n);
  }

  // ── The frame that is being made ──────────────────────────

  /** Puts back what the frame that is being made has changed so far, as some of it was undone. What still waits is looked at again. */
  private _takeBack() {
    this._version++;
    if (this._last) for (const { patch, before } of this._making.reverse()) putBack(this._last, patch, before!);
    this._making = [];
    this._picture = null;
    this._todo.fill(0);
    this._allAreIn = false;
    for (const waiting of this._waiting) waiting.isIn = false;
  }

  private _letGoOfPictures() {
    this._takeBack();
    this._last = this._behind = this._tape = null;
    this._capture?.dispose();
    this._capture = this._blocks = null;
    for (const made of [...this._made, ...this._undone.frames.map(kept => kept.made)]) made.undo = null;
  }

  /** Whether there is anything to do: to record, or to pack of what was. */
  private get _waits(): boolean {
    return !this._isEnded && (this._made.some(({ content }) => content !== null)
      || (this.isRecording && (this._waiting.length > 0 || this._comparesWhole || this._records.length === 0)));
  }

  private get _newest(): RecordHead | undefined {
    return this._records[this._records.length - 1];
  }

  private _head(n: number): RecordHead {
    return this._records.find(record => record.n === n)!;
  }

  /** Has the next job begin in so many ms. */
  private _arm(ms: number) {
    this._retryMs = RETRY_MS;
    this._dueAt = performance.now() + ms;
    this._armUntilDue();
  }

  private _armUntilDue(least = 0) {
    this._disarm();
    if (this._isEnded || this._job) return;
    const ms = Math.max(least, this._dueAt - performance.now());
    if (ms > 0) this._timer = setTimeout(this._onTimer, ms);
    else this._onTimer();
  }

  private _disarm() {
    if (this._timer !== null) clearTimeout(this._timer);
    cancelAnimationFrame(this._frame);
    this._callOff?.();
    this._timer = this._callOff = null;
    this._frame = 0;
  }

  /** The next frame shows what has changed; the job begins once that is on the screen. */
  private _onTimer = () => {
    this._timer = null;
    this._frame = requestAnimationFrame(() => {
      this._frame = 0;
      this._callOff = inNextTask(() => {
        this._callOff = null;
        void this._work();
      });
    });
  };

  /** Runs a job, unless one is running, in which case it is that one. */
  private _work(): Promise<void> {
    this._disarm();
    if (this._job) return this._job;
    return this._job = (async () => {
      let outcome: Outcome = 'done';
      try {
        outcome = await this._record(new Slices({ ms: SLICE_MS }));
      } catch (error) {
        // There isn't the memory for a picture, say. The next step tries again.
        console.warn('A time-lapse can\'t be recorded:', error);
        this._takeBack();
        outcome = 'failed';
      }
      this._job = null;
      if (outcome === 'failed' || !this._waits) return;
      const least = outcome === 'too soon' ? 0 : this._retryMs;
      if (outcome === 'waits') this._retryMs = Math.min(MOST_RETRY_MS, 2 * this._retryMs);
      this._armUntilDue(least);
    })();
  }

  /** Records all that waits, or as much of it as can be now. After each pause everything may be otherwise, so it only ever does the next thing. */
  private async _record(slices: Slices): Promise<Outcome> {
    for (;;) {
      await slices.pause();
      if (this._isEnded || (this._settlesUntil !== null && performance.now() > this._settlesUntil)) return 'done';
      if (!this._isOpen) {
        await this._opened;
        if (this._isUnread) return 'failed';
        continue;
      }
      const packs = this._made.find(({ content }) => content !== null);
      if (packs) {
        await this._pack(packs, slices);
        continue;
      }
      if (!this._waits) return 'done';
      if (this._settlesUntil === null && performance.now() < this._dueAt) return 'too soon';
      if (!this._host.isSettled()) return 'waits';
      const newest = this._newest;
      if (newest && !this._sizes.has(newest.n)) {
        await this._readNewest();
        continue;
      }
      this._fitPage();
      const version = this._version;
      if (!await this._findBlocks(slices) || version !== this._version) continue;
      const block = this._todo.indexOf(1);
      if (block < 0) {
        this._finish();
        continue;
      }
      if (!this._beginsAnew && !this._last) {
        await this._findLast(slices);
        continue;
      }
      if (!this._look(block)) return 'waits';
    }
  }

  /** Runs `work` to its end in slices; null if what it is for came to nothing meanwhile. */
  private async _drive<T>(work: Generator<void, T>, slices: Slices): Promise<{ value: T } | null> {
    const version = this._version;
    let step = work.next();
    while (!step.done) {
      await slices.pause();
      if (version !== this._version) return null;
      step = work.next();
    }
    return { value: step.value };
  }

  /** The page may have another size than when it was last looked at. */
  private _fitPage() {
    const { width, height } = this._host.page();
    if (this._blocks?.page.width === width && this._blocks.page.height === height) return;
    const size = recordingSize(width, height), newest = this._newest;
    this._takeBack();
    this._capture?.dispose();
    this._blocks = new Blocks({ width, height }, size);
    this._capture = new Capture({ width, height }, size);
    this._todo = this._blocks.none();
    for (const waiting of this._waiting) waiting.blocks = null;
    if (newest?.detail === 'full' && (newest.w !== size.width || newest.h !== size.height)) this._comparesWhole = true;
  }

  /** Whether the next frame is a record's first picture, since none can go on from what there is. */
  private get _beginsAnew(): boolean {
    const newest = this._newest, size = this._blocks!.picture;
    return !newest || newest.detail !== 'full' || newest.w !== size.width || newest.h !== size.height || this._lost.has(newest.n);
  }

  /** Puts the blocks that waiting steps can have changed among those to be looked at. False if something else came meanwhile. */
  private async _findBlocks(slices: Slices): Promise<boolean> {
    const blocks = this._blocks!;
    // Steps can come faster than the page is looked at, as a held key has them
    // do, and each would add all of it to the frame once more. (Nothing of that
    // can be left out: each patch foretells from those before.)
    if (this._waiting.some(({ isIn }) => !isIn) && this._making.reduce((sum, { patch: { runs, values } }) => sum + runs.length + values.length, 0) > MOST_BEFORE_MORE) this._takeBack();
    for (const waiting of [...this._waiting]) {
      if (waiting.isIn) continue;
      if (!waiting.blocks) {
        const marks = blocks.none();
        if (!waiting.entry) marks.fill(1);
        else if (!await this._drive(markChanged(marks, blocks, waiting.entry, this._host.layers()), slices)) return false;
        waiting.blocks ??= marks;
      }
      waiting.blocks.forEach((isMarked, i) => { if (isMarked) this._todo[i] = 1; });
      waiting.isIn = true;
    }
    if ((this._comparesWhole || !this._newest) && !this._allAreIn) {
      this._allAreIn = true;
      this._todo.fill(1);
    }
    if (this._beginsAnew && !this._picture && this._todo.includes(1)) {
      this._todo.fill(1);
      this._picture = newPicture(blocks.picture.width, blocks.picture.height);
    }
    return true;
  }

  /** Compares a block with the recorded picture, which has it from then on. False if the drawing can't be had there yet. */
  private _look(block: number): boolean {
    const rect = this._blocks!.rect(block), isNow = this._settlesUntil !== null;
    const parts = this._host.makesParts() ? tilesOf(rect, SMALL_PART, SMALL_PART) : [rect];
    for (const part of parts) {
      const pixels = this._capture!.take(part, (ctx, rect) => this._host.draw(ctx, rect, isNow));
      if (!pixels) return false;
      if (this._picture) {
        paste(this._picture, part, pixels);
        continue;
      }
      const code = () => atOnce(encodePatch(this._last!, part, pixels, 'changed'));
      let encoded = code();
      if (encoded && this._isFull(this._newest!)) {
        // The next record begins with the picture as it was.
        putBack(this._last!, encoded.patch, encoded.before!);
        this._begin('on', { ...this._last!, data: this._last!.data.slice() }, 'exact', []);
        encoded = code();
      }
      if (encoded) this._making.push(encoded);
    }
    this._todo[block] = 0;
    return true;
  }

  private _isFull({ n, frames }: RecordHead): boolean {
    if (this._closed.has(n) || frames > MOST_FRAMES) return true;
    const [first, ...others] = this._sizes.get(n)!;
    if (!first) return false;
    return others.reduce((sum, { bytes }) => sum + bytes, 0) >= Math.max(LEAST_FULL, Math.min(MOST_FULL, FULL_SHARE * first.bytes));
  }

  private _begin(begins: RecordHead['begins'], picture: Picture, coding: Coding, steps: string[]) {
    const n = (this._newest?.n ?? 0) + 1;
    this._records.push({ n, w: picture.width, h: picture.height, begins, frames: 1, bytes: 0, ms: 0, detail: 'full' });
    this._sizes.set(n, []);
    this._made.push({ n, frame: 0, ms: 0, steps, content: { picture, coding }, data: null, undo: null });
    if (coding === 'whole') this._last = null;
  }

  /** All there is to see has been looked at: what differed is a frame, and the steps get their marks. */
  private _finish() {
    const waiting = this._waiting, steps = waiting.map(({ step }) => step);
    let first: number | null = null;
    if (this._picture) {
      const newest = this._newest, { width, height } = this._picture;
      this._begin(newest?.detail === 'full' && (newest.w !== width || newest.h !== height) ? 'page' : 'start', this._picture, 'whole', steps);
      first = 0;
    } else if (this._making.length > 0) {
      const { n } = this._newest!, strokes = waiting.map(({ path }) => path).filter(path => path !== null);
      const isMissed = this._comparesWhole || waiting.some(({ isMissed }) => isMissed);
      const others = isMissed ? MISSED_MS : waiting.some(({ path, blocks }) => !path && blocks!.includes(1)) ? STEP_MS : 0;
      first = this._newest!.frames++;
      this._made.push({
        n, frame: first, ms: strokes.reduce((sum, { ms }) => sum + ms, others), steps,
        content: { strokes, patches: this._making.map(({ patch }) => patch) }, data: null, undo: this._making,
      });
    }
    const { n, frames } = this._newest!, last = frames - 1;
    // Without a step it is the picture of those before, or of none.
    if (this._marks.length === 0 && steps.length === 0) this._marks.push({ step: this._applied[this._applied.length - 1] ?? NO_STEP, n, first: first ?? frames, last });
    steps.forEach((step, i) => this._marks.push({ step, n, first: first ?? frames, ...(i === steps.length - 1 ? { last } : {}) }));
    this._marks = this._marks.slice(-MOST_MARKS);
    this._waiting = [];
    this._making = [];
    this._picture = this._tape = null;
    this._comparesWhole = this._allAreIn = false;
    if (first === null) this._host.recorded();
  }

  /** Codes a first picture, and turns what is in a frame into its bytes. */
  private async _pack(made: Made, slices: Slices) {
    let content = made.content!;
    if ('picture' in content) {
      const { picture, coding } = content, { width, height } = picture, recorded = newPicture(width, height);
      const coded = await this._drive(encodePatch(recorded, { x: 0, y: 0, w: width, h: height }, picture.data, coding), slices);
      if (!coded || !this._made.includes(made)) return;
      if (coding === 'whole' && this.isRecording) this._last = recorded;
      content = made.content = { strokes: [], patches: [coded.value!.patch] };
    }
    const data = await packFrame(content, made.ms);
    if (!this._made.includes(made)) return;
    made.data = data;
    made.content = null;
    if (made.undo) made.undo = made.undo.map(({ patch, before }) => ({ patch: { ...patch, values: NOTHING }, before }));
    this._measure(this._head(made.n), [...this._sizes.get(made.n)!, { bytes: data.byteLength, ms: made.ms }]);
    this._keepWithin();
    this._host.recorded();
  }

  private _measure(record: RecordHead, sizes: { bytes: number; ms: number }[]) {
    this._sizes.set(record.n, sizes);
    Object.assign(record, sumOf(sizes));
  }

  private _isStored = ({ n, frame }: Made) => frame < (this._stored.get(n) ?? 0);

  /** Lets go of what the oldest frames wrote over, and of all that nobody stores, where it comes to too much. */
  private _keepWithin() {
    let room = UNDO_BYTES;
    for (const made of [...this._made].reverse()) {
      if (!made.undo) continue;
      room -= made.undo.reduce((sum, { patch, before }) => sum + patch.runs.length + before!.length, 0);
      if (room < 0) made.undo = null;
    }
    const unstored = this._made.filter(made => !this._isStored(made));
    if (unstored.reduce((sum, { data }) => sum + (data?.byteLength ?? 0), 0) <= UNSTORED_BYTES) return;
    const { n, frame } = unstored[0], from = this._marks.findIndex(({ n: record, first, last }) => record > n || (record === n && (last ?? first) >= frame));
    const { entries } = this._history(), steps = from < 0 ? [] : this._marks.splice(from).map(({ step }) => step);
    this._undone.clear();
    this._cut({ n, frame });
    this._waiting = [...steps.map((step): Waiting => ({ step, entry: entries.get(step) ?? null, path: null, blocks: null, isIn: false, isMissed: true })), ...this._waiting];
    this._comparesWhole = true;
  }

  // ── What is stored ────────────────────────────────────────

  /**
   * Reads the newest record, of which more or less may be there than is said
   * of it: records without a row are left out, and the marks in them. Those
   * would have an undone step cut off where there is nothing.
   */
  private async _readNewest() {
    const { n } = this._newest!, version = this._version, found = await this._host.store.record(this._host.projectId, n), rows = await framesOf(found?.rows ?? []);
    if (this._isEnded || version !== this._version || this._newest?.n !== n || this._sizes.has(n)) return;
    const newest = this._newest;
    if (!rows) {
      // It stays as it is, and the next begins with the page as it is.
      this._closed.add(n);
      this._lost.add(n);
      this._sizes.set(n, [{ bytes: newest.bytes, ms: 0 }]);
      return;
    }
    const frames = rows.flat().slice(0, newest.frames);
    if (frames.length < newest.frames) {
      const stood = this._marks.length;
      this._undone.clear();
      if (frames.length === 0) {
        this._records.pop();
        this._forget(n);
      } else {
        newest.frames = frames.length;
        this._stored.set(n, frames.length);
      }
      const lacking = this._marks.findIndex(mark => mark.n > n || (mark.n === n && (mark.last ?? mark.first) >= frames.length));
      if (lacking >= 0) this._marks = this._marks.slice(0, lacking);
      if (this._marks.length < stood || this._records.length === 0) {
        this._isStarting = true;
        this._place(0);
      }
      if (frames.length === 0) return;
    }
    // More would only be on top of what this puts back.
    if (this._newest?.n !== n || newest.frames < frames.length) return;
    if (found!.rows.some(row => row instanceof Blob) || rows.slice(1).some(({ length }) => length > 1)) this._closed.add(n);
    this._measure(newest, frames.map(frame => ({ bytes: sizeOf([frame]), ms: frame.ms })));
    if (this.isRecording) this._tape = { n, frames };
  }

  /** Finds the last picture by playing its record, or what came back of that. */
  private async _findLast(slices: Slices) {
    const { n, w, h, frames: count } = this._newest!, version = this._version;
    // What is stored just now is there once that is done.
    const own = new Map(this._made.filter(made => made.n === n && made.data).map(({ frame, data }) => [frame, framesIn(new Uint8Array(data!)).frames[0]]));
    const behind = this._behind?.n === n ? this._behind : null, from = behind?.frames ?? 0, picture = behind?.picture ?? newPicture(w, h);
    let tape = this._tape?.n === n ? this._tape.frames : null;
    this._behind = this._tape = null;
    if (!tape && Array.from({ length: count - from }, (_, i) => from + i).some(i => !own.has(i))) {
      await this._writing;
      tape = (await framesOf((await this._host.store.record(this._host.projectId, n))?.rows ?? []))?.flat() ?? [];
    }
    for (let i = from; i < count; i++) {
      const packed = own.get(i) ?? tape?.[i], frame = packed && await readFrame(packed, picture).catch(() => null);
      if (version !== this._version) return;
      if (!frame) {
        // The next record begins with the page as it is.
        console.warn('A record of a time-lapse can\'t be read on');
        this._lost.add(n);
        return;
      }
      for (const patch of frame.patches) if (!await this._drive(applyPatch(picture, patch), slices)) return;
    }
    if (version === this._version) this._last = picture;
  }

  /** The records as far as their first frames go of which `counts` says how many. */
  private _headsWith(counts: ReadonlyMap<number, number>): RecordHead[] {
    return this._records.filter(({ n }) => counts.get(n)).map((record): RecordHead => {
      const frames = counts.get(record.n)!;
      return frames === record.frames ? { ...record } : { ...record, frames, ...sumOf(this._sizes.get(record.n)!.slice(0, frames)) };
    });
  }

  /** Writes what the steps in `covered` have made, as far as it is finished, and cuts off what was undone. False if someone else had changed what is stored: then nothing is written, and that is read. */
  private async _write(covered: ReadonlySet<string>): Promise<boolean> {
    const isTouched = this._isTouched && this._host.mayStore();
    for (;;) {
      if (this._isEnded || !(isTouched || this.hasOrders)) return true;
      const undone = this._undone.frames.find(({ isStored, made }) => isStored && !made.data);
      // (What was cut has to be measured before its header can say how much is left.)
      if (isTouched && this._newest && !this._sizes.has(this._newest.n)) await this._readNewest();
      else if (undone) await this._readUndone(undone.n);
      else break;
      this._keepUndoneWithin();
    }
    this._keepUndoneWithin();
    this._forgetStored();
    const add: { n: number; frame: number; data: TimeLapseRow }[] = [], stored = new Map(this._stored), cuts = this._cuts;
    for (const made of isTouched ? this._made : []) {
      if (this._isStored(made)) continue;
      if (!made.data || !made.steps.every(step => covered.has(step))) break;
      add.push({ n: made.n, frame: made.frame, data: made.data });
      stored.set(made.n, made.frame + 1);
    }
    const records = this._headsWith(stored);
    // The marks up to the last frame that is stored then. (One past the last of its record has none to wait for.)
    const end = this._marks.findIndex(({ step, n, first, last }) => Math.min((last ?? first) + 1, this._head(n).frames) > (stored.get(n) ?? 0) || (step !== NO_STEP && !covered.has(step)));
    const steps = this._marks.slice(0, end < 0 ? undefined : end), said = JSON.stringify(steps);
    if (add.length === 0 && cuts.size === 0 && said === this._storedSteps && !this.hasOrders) return true;
    const { projectId, store } = this._host, from = this._revision, on = this._own ?? (this.isRecording && !this._options.ignoresSwitch ? true : undefined);
    const header: TimeLapseHeader = {
      projectId, version: 1, revision: (from ?? 0) + 1, bytes: records.reduce((sum, { bytes }) => sum + bytes, 0), ...(on === undefined ? {} : { on }), records, steps,
    };
    // Whatever is undone meanwhile is cut off what will be there then.
    const before = this._stored, orders = this._orders;
    for (const kept of this._undone.frames) kept.isStored = false;
    this._stored = stored;
    this._cuts = new Map();
    this._orders = NO_ORDERS;
    this._isOrdering = orders.on || orders.from !== null;
    /** What was to be done still is, with what was said since. */
    const comeBack = () => {
      const { on, from } = this._orders;
      this._orders = { on: orders.on || on, from: orders.from !== null && from !== null ? Math.min(orders.from, from) : orders.from ?? from };
    };
    let isWritten: boolean;
    try {
      isWritten = await store.write({ header, from, cut: [...cuts].map(([n, { to }]) => ({ n, frame: to })), add });
    } catch (error) {
      for (const [n, { to, of }] of cuts) this._cuts.set(n, { to: Math.min(this._cuts.get(n)?.to ?? Infinity, to), of });
      this._stored = new Map([...before].map(([n, frames]) => [n, Math.min(frames, this._stored.get(n) ?? 0)]));
      for (const kept of this._undone.frames) kept.isStored &&= kept.frame < (before.get(kept.n) ?? 0);
      comeBack();
      throw error;
    } finally {
      this._isOrdering = false;
    }
    if (this._isEnded) return true;
    if (!isWritten) {
      comeBack();
      this._startAgain();
      return false;
    }
    this._revision = header.revision;
    if (!this._orders.on) this._own = on;
    this._storedSteps = said;
    this._forgetStored();
    return true;
  }

  /** Lets go of the bytes that storage has. Not while they are being written, as that can fail. */
  private _forgetStored() {
    for (const made of this._made) if (this._isStored(made)) made.data = null;
    // What can neither be put back nor has to be stored is of no more use.
    while (this._made.length > 0 && !this._made[0].undo && !this._made[0].content && !this._made[0].data) this._made.shift();
  }

  /** Reads what was undone of a record before it is cut off in storage. What can't be read isn't kept, nor what comes after it. */
  private async _readUndone(n: number) {
    const found = await this._host.store.record(this._host.projectId, n).catch(() => null), frames = (await framesOf(found?.rows ?? []))?.flat() ?? [];
    // (Some of it may have come back meanwhile.)
    for (const kept of this._undone.frames) {
      const { made, of: { head } } = kept;
      if (kept.n !== n || !kept.isStored || made.data) continue;
      const packed = found?.head.w === head.w ? frames[kept.frame] : null;
      if (!packed) return this._undone.drop(kept);
      made.data = rowOf(packed);
      made.ms = packed.ms;
      kept.size = { bytes: made.data.byteLength, ms: packed.ms };
    }
  }

  /** Keeps no more of what was undone than there is room for: the steps that come first. The others are recorded again if they are redone. */
  private _keepUndoneWithin() {
    let bytes = 0;
    const tooMuch = this._undone.frames.find(({ made }) => (bytes += made.data?.byteLength ?? 0) > UNDONE_BYTES);
    if (tooMuch) this._undone.drop(tooMuch);
  }

  /** Has records be smaller, unless anything has come between since these were read. */
  private async _replace(smaller: readonly Smaller[]): Promise<number | null> {
    const { projectId, store } = this._host;
    const areTheSame = () => this.isOpen && smaller.every(({ was }) => {
      const at = this._records.findIndex(({ n }) => n === was.n), record = this._records[at];
      return record !== undefined && record !== this._newest && record.frames === was.frames && record.detail === was.detail;
    });
    const header = await store.header(projectId), newest = header?.records.at(-1)?.n ?? 0;
    if (!header || header.revision !== this._revision || !areTheSame() || smaller.some(({ was }) => was.n >= newest)) return null;
    const next = smallerHeader(header, smaller);
    if (!await store.write({ header: next, from: header.revision, cut: smaller.map(({ cut }) => cut), add: smaller.flatMap(({ add }) => add) })) return null;
    if (!areTheSame()) {
      // Undone up to there within that very moment.
      if (this.isOpen) this._startAgain();
      return header.bytes - next.bytes;
    }
    const { records, steps } = withSmaller({ records: this._records, steps: this._marks }, smaller);
    this._records = records;
    this._marks = steps;
    this._revision = next.revision;
    this._storedSteps = JSON.stringify(next.steps);
    for (const { was: { n }, is } of smaller) {
      this._forget(n);
      if (is) this._stored.set(n, is.frames);
    }
    // What the frames up to there wrote over is of no more use, nor is a picture of theirs.
    this._behind = null;
    const last = Math.max(...smaller.map(({ was }) => was.n));
    // (What was undone can only go on from where it was if that is as it was.)
    if (this._undone.from && this._undone.from.n <= last) this._undone.clear();
    this._made = this._made.filter(({ n }) => n > last);
    return header.bytes - next.bytes;
  }

  /** Someone else has changed what is stored: it is read again, and history placed in it as when a project opens. */
  private _startAgain() {
    this._letGoOfPictures();
    this._isOpen = false;
    this._made = [];
    this._waiting = [];
    this._comparesWhole = false;
    this._undone.clear();
    for (const map of [this._sizes, this._cuts, this._stored]) map.clear();
    this._closed.clear();
    this._lost.clear();
    this._opened = this._open();
  }
}

/** Whether there is more in a recording than the picture that it begins with. */
export const hasSteps = (records: readonly Pick<RecordHead, 'frames'>[]): boolean => records.length > 1 || (records[0]?.frames ?? 0) > 1;

/** The frames in each of these rows; null where the browser can't read them any more, as it can lose a blob. */
async function framesOf(rows: readonly TimeLapseRow[]): Promise<PackedFrame[][] | null> {
  try {
    return (await Promise.all(rows.map(bytesOf))).map(row => framesIn(row).frames);
  } catch (error) {
    if (!isCorruptRecord(error)) throw error;
    console.warn('A record of a time-lapse can\'t be read:', error);
    return null;
  }
}

const isSame = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((step, i) => step === b[i]);

/** What a record's head says of its frames: the first picture's time isn't one that was drawn. */
const sumOf = (sizes: readonly { bytes: number; ms: number }[]): Pick<RecordHead, 'bytes' | 'ms'> => ({
  bytes: sizes.reduce((sum, { bytes }) => sum + bytes, 0), ms: sizes.slice(1).reduce((sum, { ms }) => sum + ms, 0),
});

/** For what is so small that it has no pauses. */
function atOnce<T>(work: Generator<void, T>): T {
  let step = work.next();
  while (!step.done) step = work.next();
  return step.value;
}

/** A page of one colour. */
function plain({ width, height }: Size, background: string | null): Picture {
  const picture = newPicture(width, height);
  if (background === null) return picture;
  const surface = takeSurface({ w: 1, h: 1 }, 'read'), { ctx } = surface;
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, 1, 1);
  const { data } = ctx.getImageData(0, 0, 1, 1);
  giveSurface(surface);
  new Uint32Array(picture.data.buffer).fill(new Uint32Array(data.buffer, data.byteOffset, 1)[0]);
  return picture;
}
