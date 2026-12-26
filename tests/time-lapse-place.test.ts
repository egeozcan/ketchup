import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { NO_STEP, placeOf, standingPart, stepName } from '../src/time-lapse/history-place.ts';
import { MemoryBackend } from '../src/storage/memory/index.ts';
import type { FramePlace, RecordHead, StepMark, TimeLapseHeader } from '../src/storage/types.ts';
import { withSmaller } from '../src/time-lapse/shorten.ts';
import { Undone } from '../src/time-lapse/undone.ts';
import { Rng } from '../src/engine/rng.ts';
import { installStreams } from './helpers.ts';
import { Recording } from './time-lapse-recording.ts';

beforeAll(installStreams);
afterAll(() => { vi.unstubAllGlobals(); });

/** A step of a drawing: whether anything of it shows, and whether it makes the page another. */
interface Step {
  key: string;
  shows: boolean;
  isPage: boolean;
}

/** A record: each of its pictures is the list of the steps that show in it. */
interface Record {
  n: number;
  page: number;
  frames: string[][];
  /** It began with the last picture of the one before. */
  goesOn: boolean;
  isFromFile: boolean;
  isShorter: boolean;
}

/** A picture that was undone, and the record that it was in. */
interface Kept extends FramePlace {
  picture: string[];
  of: Record;
}

interface Options {
  /** How many steps history holds, and how many marks are kept. */
  holds?: number;
  marks?: number;
  /** The drawing has no steps before it is recorded. */
  isNew?: boolean;
  /** How often the recording's write fails though the drawing's doesn't. */
  failing?: number;
}

/** A drawing, its history, what is stored of both, and a recorder that does as the plan says (§3.2, §3.4): with it, `placeOf` and `Undone` are put to the test. */
class Drawing {
  /** All steps that made the drawing, of which the last `held` are in history, and those undone. */
  chain: Step[] = [];
  held = 0;
  redo: Step[] = [];
  records: Record[] = [];
  marks: StepMark[] = [];
  /** A pasted picture that isn't put down yet; while it is up nothing is recorded. */
  private _float: Step | null = null;
  isOn = true;
  inChildMode = false;
  /** The recorder's: whether it follows history already, the steps before the last change, and what waits to be recorded. */
  private _isStarting = true;
  private _before: string[] = [];
  private _add: string[] = [];
  private _fellOut = new Set<string>();
  private _comparesWhole = false;
  private _undone = new Undone<Kept>();
  private _comparedWhole = false;
  /** What the recording was as each of the steps was the last, for as long as history can stand there again. */
  private _were = new Map<string, string>();
  /** How often it has stood there again, by Redo. */
  returned = 0;
  /** Whether nothing waits: a step that comes then must not have the page compared whole. */
  private _isSettled = false;
  private _keys = 0;
  private _stored: { drawing: Pick<Drawing, 'chain' | 'held' | 'redo'>; recording: Pick<Drawing, 'records' | 'marks'> } | null = null;
  /** How often a page was compared whole and something was found. */
  found = 0;
  /** How often a picture had undone work in it. */
  untrue = 0;
  private _options: Required<Options>;

  constructor(private _rng: Rng, options: Options = {}) {
    this._options = { holds: 6, marks: 14, isNew: false, failing: 0, ...options };
    if (!this._options.isNew && this.chance(0.5)) {
      for (let i = Math.floor(this._rng.next() * 8); i > 0; i--) this.chain.push(this.step());
      this.held = Math.min(this.chain.length, this._options.holds);
    }
    this.start();
    this.save(true);
    this.record();
  }

  chance(share: number): boolean {
    return this._rng.next() < share;
  }

  step(shows = this.chance(0.85), isPage = false): Step {
    return { key: `k${++this._keys}`, shows, isPage };
  }

  get applied(): string[] {
    return this.chain.slice(this.chain.length - this.held).map(({ key }) => key);
  }

  get picture(): string[] {
    return this.chain.filter(({ shows }) => shows).map(({ key }) => key);
  }

  /** A recorder begins to follow the drawing. */
  start() {
    Object.assign(this, { _isStarting: true, _before: [], _float: null, _fellOut: new Set(), _comparesWhole: false, _add: [], _undone: new Undone(), _were: new Map() });
    this.change();
  }

  /** History is another now. `fell`: how many steps fell out at its bottom; `isNew`: a step was made. */
  change(fell = 0, isNew = false) {
    const applied = this.applied, redo = this.redo.map(({ key }) => key), waited = this._add, fallen = this._before.slice(0, fell);
    this._before = applied;
    const back = this._undone.take(new Set(applied)), canCome = new Set(redo);
    if (back) {
      this.cut(back.from);
      for (const { n, picture, of } of back.frames) {
        if (this.records[this.records.length - 1]?.n !== n) this.records.push({ ...of, frames: [] });
        this.records[this.records.length - 1].frames.push(picture);
      }
      this.marks = [...this.marks.slice(0, 1 + this.marks.findIndex(({ step }) => step === back.after)), ...back.marks];
      this._comparesWhole = this._comparedWhole;
    }
    this._undone.keep(canCome);
    const { cut, marks, add, whole } = placeOf(this.marks, { applied, redo, starting: this._isStarting });
    if (isNew && this._isSettled && whole) throw new Error('A step after a marked one has the page compared whole');
    this._isSettled = false;
    this._isStarting = false;
    if (cut) {
      if (this._undone.isEmpty) this._comparedWhole = this._comparesWhole;
      const frames = this.cut(cut), newest = this.records[this.records.length - 1];
      this._undone.add({ from: { n: newest?.n ?? 0, frame: newest?.frames.length ?? 0 }, after: marks[marks.length - 1]?.step ?? null, marks: this.marks.slice(marks.length), frames });
      this._undone.keep(canCome);
    }
    this.marks = marks;
    if (whole) this._comparesWhole = true;
    // What falls out of history while it waits goes on waiting, and so does
    // what had fallen out before and is to be recorded again. Anything else
    // that waited and is gone was called off.
    const gone = [...new Set([...waited, ...add])].filter(step => !applied.includes(step) && !redo.includes(step)
      && (!waited.includes(step) || fallen.includes(step) || this._fellOut.has(step)));
    this._fellOut = new Set(gone);
    this._add = whole ? add : [...gone, ...add.filter(step => !gone.includes(step))];
    if (gone.length) this._comparesWhole = true;
    // What is to be recorded has to be all that changed, unless the page is compared whole.
    const last = this.records[this.records.length - 1]?.frames.slice(-1)[0];
    if (!last || this._comparesWhole || !this.isOn || this.inChildMode) return;
    const now = this.picture, changed = [...now.filter(step => !last.includes(step)), ...last.filter(step => !now.includes(step))];
    const untold = changed.find(step => !this._add.includes(step));
    if (untold) throw new Error(`Nobody was told that ${untold} changed the page`);
  }

  /** Cuts frames off the end, and gives them. */
  cut(cut: FramePlace): Kept[] {
    const parted = this.records.find(({ n }) => n === cut.n);
    if (parted?.isFromFile && cut.frame > 0 && cut.frame < parted.frames.length) throw new Error('A record from a file is cut into');
    const gone = this.records.filter(({ n }) => n >= cut.n).flatMap(of => of.frames.map((picture, frame) => ({ n: of.n, frame, picture, of })));
    this.records = this.records.filter(({ n }) => n < cut.n || (n === cut.n && cut.frame > 0));
    if (parted && cut.frame > 0) parted.frames = parted.frames.slice(0, cut.frame);
    return gone.filter(({ n, frame }) => n > cut.n || frame >= cut.frame);
  }

  /** Looks whether the recording is what it was as this step was the last one before. */
  private _compare() {
    // (Among steps that were recorded together nothing was, before one was undone.)
    if (!this._undone.isEmpty && this._undone.after !== this.marks[this.marks.length - 1]?.step) return;
    const step = this.chain[this.chain.length - 1]?.key ?? NO_STEP, was = this._were.get(step), is = JSON.stringify(this.records);
    if (was === undefined) this._were.set(step, is);
    else if (was !== is) throw new Error(`The recording was ${was} with ${step}, and is ${is}`);
    else if (this.redo.length === 0) this.returned++;
  }

  /** The recorder does what waits. */
  record() {
    if (!this.isOn || this.inChildMode || this._float) return;
    const picture = this.picture, page = this.chain.filter(({ isPage }) => isPage).length;
    let newest = this.records[this.records.length - 1], first: number | null = null;
    const whole = this._comparesWhole || !newest;
    if (!whole && this._add.length === 0) {
      this._isSettled = this.marks.length > 0;
      this._compare();
      return;
    }
    const begin = (frame: string[], goesOn = false) => {
      newest = { n: (newest?.n ?? -1) + 1, page, frames: [frame], goesOn, isFromFile: false, isShorter: false };
      this.records.push(newest);
    };
    if (!newest || newest.page !== page) {
      begin(picture);
      first = 0;
    } else {
      const last = newest.frames[newest.frames.length - 1];
      if (last.join() !== picture.join()) {
        if (whole) this.found++;
        if (newest.isShorter) {
          begin(picture);
          first = 0;
        } else {
          if (newest.isFromFile || newest.frames.length > 4) begin(last, true);
          newest.frames.push(picture);
          first = newest.frames.length - 1;
        }
      }
    }
    const { n, frames: { length } } = newest, last = length - 1;
    if (this.marks.length === 0 && this._add.length === 0) this.marks = [{ step: this.applied[this.held - 1] ?? NO_STEP, n, first: first ?? length, last }];
    else this._add.forEach((step, i) => { this.marks.push({ step, n, first: first ?? length, ...(i === this._add.length - 1 ? { last } : {}) }); });
    this.marks = this.marks.slice(-this._options.marks);
    this._add = [];
    this._fellOut.clear();
    this._comparesWhole = false;
    this._isSettled = true;
    if (newest.frames[last].join() !== picture.join()) throw new Error(`The last picture is ${newest.frames[last]}, and the drawing ${picture}`);
    if (this.records.some(({ frames }) => frames.some(frame => frame.some(step => !picture.includes(step))))) this.untrue++;
    this._compare();
  }

  push(step = this.step()) {
    this._forgetRedo();
    this.chain.push(step);
    this.held++;
    // Mostly it is the oldest that has no room any more, now and then a large step takes the place of all.
    const holds = this._options.holds < 1000 && this.chance(0.05) ? 1 : this._options.holds, fell = Math.max(0, this.held - holds);
    this.held -= fell;
    this.change(fell, true);
  }

  /** What was undone never comes back. */
  private _forgetRedo() {
    for (const { key } of this.redo) this._were.delete(key);
    this.redo = [];
  }

  undo() {
    if (this._float) return this.putDown();
    if (this.held === 0) return;
    this.redo.unshift(this.chain.pop()!);
    this.held--;
    this.change();
  }

  redoOne() {
    if (this._float || this.redo.length === 0) return;
    this.chain.push(this.redo.shift()!);
    this.held++;
    this.change();
  }

  /** As far as a key that is held goes: here and there it pauses for long enough to be recorded, or for a save. */
  hold(key: 'undo' | 'redoOne') {
    for (let i = Math.floor(this._rng.next() * 8); i >= 0; i--) {
      this[key]();
      if (this.chance(0.2)) this.record();
      if (this.chance(0.1)) this.save();
    }
  }

  /** What was undone takes too much memory for all of it to be kept. */
  loseUndone() {
    const { frames } = this._undone;
    if (frames.length === 0) return;
    this._undone.drop(frames[Math.floor(this._rng.next() * frames.length)]);
    this._were.clear();
  }

  /** Its layer is a step of which nothing shows. */
  paste() {
    if (this._float) return;
    this._float = this.step(false);
    this.push(this._float);
  }

  putDown() {
    if (!this._float) return;
    this._float = null;
    this.push(this.step(true));
  }

  /** The layer's step is taken away again. */
  callOff() {
    const at = this._float ? this.chain.indexOf(this._float) : -1;
    this._float = null;
    if (at < this.chain.length - this.held || at < 0) return;
    this.chain.splice(at, 1);
    this.held--;
    this._forgetRedo();
    this.change();
  }

  save(isFirst = false) {
    if (this._float) return;
    const { chain, held, redo, records, marks } = this;
    if (records.some(({ frames }) => frames.some(frame => frame.some(step => redo.some(({ key }) => key === step))))) throw new Error('What is undone is stored');
    const isStored = isFirst || !this.chance(this._options.failing);
    this._stored = structuredClone({ drawing: { chain, held, redo }, recording: isStored ? { records, marks } : this._stored!.recording });
  }

  /** What is stored is opened: after a crash whatever wasn't is gone, and `isLost` says that some of history is too. */
  open(isLost = false) {
    const { drawing, recording } = structuredClone(this._stored!);
    Object.assign(this, drawing, recording, { inChildMode: false });
    if (isLost) {
      this.held = Math.floor(this._rng.next() * (this.held + 1));
      if (this.chance(0.3)) this.redo = [];
    }
    this.start();
  }

  /** A copy is opened from a file: with what stands of the recording, but without history. */
  openFromFile() {
    this.putDown();
    const { cut } = placeOf(this.marks, { applied: this.applied, redo: this.redo.map(({ key }) => key), starting: true });
    if (cut) this.records = this.records.filter(({ n }) => n < cut.n || (n === cut.n && cut.frame > 0));
    this.records = this.records.map((record, n) => ({ ...record, n, isFromFile: true, frames: record.n === cut?.n ? record.frames.slice(0, cut.frame) : record.frames }));
    Object.assign(this, { marks: [], held: 0, redo: [], inChildMode: false });
    this.start();
    this.record();
    this.save(true);
  }

  /** An old record is made smaller, the way that `withSmaller` has it: at half its size it has all its frames, else only its first picture; or it goes, and there may be less of it than was thought. */
  makeSmaller() {
    const older = this.records.slice(0, -1), record = older[Math.floor(this._rng.next() * older.length)];
    if (!record) return;
    const heads = this.records.map(({ n, page, frames, goesOn, isShorter }, i): RecordHead => ({
      n, w: 1, h: 1, begins: goesOn ? 'on' : this.records[i - 1]?.page === page ? 'start' : 'page', frames: frames.length, bytes: 0, ms: 0, detail: isShorter ? 'half' : 'full',
    }));
    const was = heads[this.records.indexOf(record)], kept = [was.frames, 1, 0, Math.floor(this._rng.next() * was.frames)][Math.floor(this._rng.next() * 4)];
    const smaller = { was, is: kept ? { ...was, frames: kept, detail: 'half' as const } : null, cut: { n: was.n, frame: 0 }, add: [] };
    const { records, steps } = withSmaller({ records: heads, steps: this.marks }, [smaller]);
    this.marks = steps;
    this._were.clear();
    if (this._undone.from && this._undone.from.n <= was.n) this._undone.clear();
    this.records = records.map(({ n, begins, frames }) => {
      const same = this.records.find(old => old.n === n)!;
      return { ...same, frames: same.frames.slice(0, frames), goesOn: begins === 'on', isShorter: same.isShorter || same === record };
    });
    this.records.forEach(({ goesOn, frames }, i) => {
      if (goesOn && this.records[i - 1]?.frames.slice(-1)[0].join() !== frames[0].join()) throw new Error('A record goes on from a picture that is gone');
    });
  }
}

const ALWAYS: ((drawing: Drawing) => void)[] = [
  ...Array(4).fill((d: Drawing) => d.push(d.step(undefined, d.chance(0.05)))), ...Array(3).fill((d: Drawing) => d.undo()), d => d.redoOne(), d => d.save(),
  d => d.paste(), d => d.putDown(), d => d.callOff(),
];
const HOLDING: ((drawing: Drawing) => void)[] = [d => d.hold('undo'), d => d.hold('undo'), d => d.hold('redoOne'), d => d.hold('redoOne')];
const REOPENING: ((drawing: Drawing) => void)[] = [
  d => { d.record(); d.save(); d.open(); }, d => d.open(),
  d => { d.record(); d.isOn = !d.isOn; d.change(); }, d => { d.record(); d.inChildMode = !d.inChildMode; d.change(); }, d => d.openFromFile(),
];

/** So many drawings of 60 random steps each. */
function drawings(runs: number, options: Options, happenings: ((drawing: Drawing) => void)[]): Drawing[] {
  return Array.from({ length: runs }, (_, seed) => {
    const rng = new Rng(seed + 1), drawing = new Drawing(rng, options);
    try {
      for (let i = 0; i < 60; i++) {
        happenings[Math.floor(rng.next() * happenings.length)](drawing);
        if (drawing.chance(0.6)) drawing.record();
      }
      drawing.callOff();
      Object.assign(drawing, { isOn: true, inChildMode: false });
      drawing.change();
      drawing.record();
    } catch (error) {
      throw new Error(`Drawing ${seed + 1}: ${(error as Error).message}`, { cause: error });
    }
    return drawing;
  });
}
const sum = (numbers: number[]) => numbers.reduce((a, b) => a + b, 0);

describe('placeOf, in drawings that are recorded', () => {
  // The model itself says if a picture isn't the drawing's, or a step is missed.
  it.each<[string, Options, ((drawing: Drawing) => void)[]]>([
    ['of which history holds everything', { holds: 1000 }, ALWAYS],
    ['of which history holds little', {}, ALWAYS],
    ['that are closed, left in Child Mode, copied, and lost in a crash', {}, [...ALWAYS, ...ALWAYS, ...REOPENING]],
    ['of which old records are made smaller', {}, [...ALWAYS, ...ALWAYS, ...REOPENING, d => d.makeSmaller(), d => d.makeSmaller()]],
  ])('keeps no undone work: %s', (_, options, happenings) => {
    expect(sum(drawings(400, options, happenings).map(({ untrue }) => untrue))).toBe(0);
  });

  // The model says if it is otherwise than it was at any step that it had been recorded up to.
  it.each<[string, Options, ((drawing: Drawing) => void)[]]>([
    ['of which history holds everything', { holds: 1000, marks: 1000 }, HOLDING],
    ['of which history holds little', {}, HOLDING],
    ['that are closed, left in Child Mode, copied, and lost in a crash', {}, [...HOLDING, ...REOPENING]],
    ['of which old records are made smaller, and that have undone more than is kept', {}, [...HOLDING, ...REOPENING, d => d.makeSmaller(), d => d.loseUndone()]],
  ])('is by Redo what it was before Undo: %s', (_, options, happenings) => {
    const all = drawings(400, options, [...ALWAYS, ...happenings]);
    expect(sum(all.map(({ untrue }) => untrue))).toBe(0);
    expect(sum(all.map(({ returned }) => returned))).toBeGreaterThan(400);
  });

  it('has the drawing’s picture at the end though history or a write of the recording was lost', () => {
    drawings(400, { failing: 0.3 }, [...ALWAYS, ...ALWAYS, ...REOPENING, d => d.open(true)]);
  });

  it('compares no page whole that is recorded from the first step on, and has a picture for each step that shows', () => {
    for (const drawing of drawings(400, { holds: 1000, marks: 1000, isNew: true }, ALWAYS)) {
      expect(drawing.found).toBe(0);
      drawing.redo = [];
      const pictures = drawing.records.flatMap(({ frames }) => frames.map(frame => frame.join())), { picture } = drawing;
      expect(pictures[pictures.length - 1]).toBe(picture.join());
    }
    // Each step recorded for itself.
    const drawing = new Drawing(new Rng(1), { isNew: true, holds: 1000 });
    for (let i = 0; i < 30; i++) {
      drawing.push(drawing.step(i % 3 !== 1));
      drawing.record();
    }
    const frames = drawing.records.flatMap(({ frames }, i) => frames.slice(i === 0 ? 0 : 1)).map(frame => frame.length);
    expect(frames).toEqual(Array.from({ length: 21 }, (_, i) => i));
  });
});

describe('placeOf', () => {
  const FIRST: StepMark = { step: NO_STEP, n: 1, first: 0, last: 0 };
  const now = (applied: string[], redo: string[] = [], starting = false) => ({ applied, redo, starting });

  it('has the first strokes of a new drawing be steps like any other', () => {
    expect(placeOf([FIRST], now(['a']))).toEqual({ cut: { n: 1, frame: 1 }, marks: [FIRST], add: ['a'], whole: false });
    const a: StepMark = { step: 'a', n: 1, first: 1, last: 1 };
    expect(placeOf([FIRST, a], now(['a', 'b']))).toEqual({ cut: { n: 1, frame: 2 }, marks: [FIRST, a], add: ['b'], whole: false });
    const b: StepMark = { step: 'b', n: 1, first: 2, last: 2 };
    expect(placeOf([FIRST, a, b], now(['a', 'b', 'c']))).toMatchObject({ add: ['c'], whole: false });
  });

  it('has those of an existing drawing, and of one from a file, follow what its page was found to be', () => {
    // Nothing is known of either at first, and of the one from a file all stands.
    expect(placeOf([], now(['a', 'b'], ['c'], true))).toEqual({ cut: null, marks: [], add: ['a', 'b'], whole: true });
    expect(placeOf([], now([], [], true))).toEqual({ cut: null, marks: [], add: [], whole: true });
    const whole: StepMark[] = [{ step: 'a', n: 1, first: 0 }, { step: 'b', n: 1, first: 0, last: 0 }];
    expect(placeOf(whole, now(['a', 'b', 'd']))).toMatchObject({ add: ['d'], whole: false });
    // The recording from a file agreed with its drawing: after its 40 frames comes none for that.
    const file: StepMark = { step: NO_STEP, n: 3, first: 40, last: 39 };
    expect(placeOf([file], now(['a']))).toEqual({ cut: { n: 3, frame: 40 }, marks: [file], add: ['a'], whole: false });
    expect(placeOf([file], now([], ['a']))).toMatchObject({ cut: { n: 3, frame: 40 }, add: [], whole: false });
  });

  it('cuts off what is undone, all of it, down to the picture that it began with', () => {
    const marks: StepMark[] = [FIRST, { step: 'a', n: 1, first: 1, last: 1 }, { step: 'b', n: 2, first: 1, last: 1 }];
    expect(placeOf(marks, now(['a'], ['b']))).toEqual({ cut: { n: 1, frame: 2 }, marks: marks.slice(0, 2), add: [], whole: false });
    expect(placeOf(marks, now([], ['a', 'b']))).toEqual({ cut: { n: 1, frame: 1 }, marks: [FIRST], add: [], whole: false });
  });

  it('begins anew without the very step that the recording began with', () => {
    const marks: StepMark[] = [{ step: 'a', n: 1, first: 0, last: 0 }, { step: 'b', n: 1, first: 1, last: 1 }];
    expect(placeOf(marks, now([], ['a', 'b']))).toEqual({ cut: { n: 1, frame: 0 }, marks: [], add: [], whole: true });
  });

  it('cuts nothing for a step of which nothing showed, also if that was the first', () => {
    const marks: StepMark[] = [FIRST, { step: 'layer', n: 1, first: 1, last: 0 }];
    expect(placeOf(marks, now([], ['layer']))).toEqual({ cut: { n: 1, frame: 1 }, marks: [FIRST], add: [], whole: false });
  });

  it('has the steps of a frame that is parted recorded again', () => {
    const marks: StepMark[] = [FIRST, { step: 'a', n: 1, first: 1 }, { step: 'b', n: 1, first: 1 }, { step: 'c', n: 1, first: 1, last: 1 }];
    expect(placeOf(marks, now(['a', 'b'], ['c']))).toEqual({ cut: { n: 1, frame: 1 }, marks: [FIRST], add: ['a', 'b'], whole: false });
    // Of one that has fallen out nobody can say any more what it changed.
    expect(placeOf(marks, now(['b'], ['c']))).toMatchObject({ add: ['a', 'b'], whole: true });
  });

  it('stands on the last mark where everything marked has fallen out, but not if history may have been lost', () => {
    const marks: StepMark[] = [FIRST, { step: 'a', n: 1, first: 1, last: 1 }];
    expect(placeOf(marks, now(['x']))).toEqual({ cut: { n: 1, frame: 2 }, marks, add: ['x'], whole: false });
    expect(placeOf(marks, now(['x'], [], true))).toEqual({ cut: null, marks: [], add: ['x'], whole: true });
  });

  it('follows a picture that is pasted and called off as if it had never been, with steps waiting before it or without', () => {
    const drawing = new Drawing(new Rng(3), { isNew: true });
    for (const waits of [false, true]) {
      drawing.push(drawing.step(true));
      if (!waits) drawing.record();
      const before = drawing.records.flatMap(({ frames }) => frames).length;
      drawing.paste();
      drawing.record();
      drawing.callOff();
      drawing.record();
      expect(drawing.records.flatMap(({ frames }) => frames).length).toBe(waits ? before + 1 : before);
      expect(drawing.found).toBe(0);
    }
  });

  it('names steps by the beginning of their key, or by the index that they had in older builds', () => {
    expect([stepName('0123456789-abc'), stepName(7), stepName('7')]).toEqual(['01234567', '#7', '7']);
  });
});

describe('standingPart', () => {
  /** Three steps in the first record and two in the second, all of them stored. */
  async function stored() {
    const recording = new Recording(), store = new MemoryBackend().timeLapses, all = { x: 0, y: 0, w: 2, h: 2 };
    await recording.begin('start', 2, 2, () => [0, 0, 0, 255]);
    for (let i = 1; i < 4; i++) await recording.frame(all, () => [40 * i, 0, 0, 255], { ms: 100 * i });
    await recording.begin('on');
    for (let i = 4; i < 6; i++) await recording.frame(all, () => [40 * i, 0, 0, 255], { ms: 100 * i });
    const steps: StepMark[] = [{ step: NO_STEP, n: 1, first: 0, last: 0 }, ...[1, 2, 3].map(i => ({ step: `s${i}`, n: 1, first: i, last: i })), ...[1, 2].map(i => ({ step: `s${i + 3}`, n: 2, first: i, last: i }))];
    const header: TimeLapseHeader = { projectId: 'p', version: 1, revision: 1, bytes: 0, records: recording.records, steps };
    await store.write({ header, from: null, cut: [], add: [...recording.rows].flatMap(([n, rows]) => rows.map((data, frame) => ({ n, frame, data }))) });
    return { store, header, recording };
  }
  const KEYS = ['s1', 's2', 's3', 's4', 's5'];

  it('has all of it where the drawing beside it does', async () => {
    const { store, header } = await stored();
    expect(await standingPart(store, header, { historyKeys: KEYS, historyIndex: 4 })).toEqual(header.records);
    // One that only selected something, on either side.
    expect(await standingPart(store, header, { historyKeys: ['x', ...KEYS, 'y'], historyIndex: 5 })).toEqual(header.records);
    expect(await standingPart(store, { ...header, steps: [] }, null)).toEqual(header.records);
  });

  it('leaves out what was undone since, though its rows are still there', async () => {
    const { store, header, recording } = await stored(), [first, second] = header.records, rows = recording.rows.get(1)!.slice(0, 3);
    const parted = { ...first, frames: 3, ms: 300, bytes: rows.reduce((bytes, row) => bytes + (row as ArrayBuffer).byteLength, 0) };
    expect(await standingPart(store, header, { historyKeys: KEYS, historyIndex: 1 })).toEqual([parted]);
    // Undone, and something else drawn after.
    expect(await standingPart(store, header, { historyKeys: ['s1', 's2', 'z'], historyIndex: 2 })).toEqual([parted]);
    expect(await standingPart(store, header, { historyKeys: ['s1', 's2', 'select', 's3', 's4', 's5'], historyIndex: 1 })).toEqual([parted]);
    expect(await standingPart(store, header, { historyKeys: KEYS, historyIndex: 3 })).toEqual([first, { ...second, frames: 2, ms: 400, bytes: expect.any(Number) }]);
    expect(await standingPart(store, header, { historyKeys: KEYS, historyIndex: 2 })).toEqual([first]);
    expect(await standingPart(store, header, { historyKeys: KEYS, historyIndex: -1 })).toMatchObject([{ n: 1, frames: 1, ms: 0 }]);
  });

  it('has no record of which nothing is there, and less of one of which less is', async () => {
    const { store, header } = await stored();
    await store.write({ header: { ...header, revision: 2 }, from: 1, cut: [{ n: 1, frame: 1 }], add: [] });
    expect(await standingPart(store, header, { historyKeys: KEYS, historyIndex: 1 })).toMatchObject([{ n: 1, frames: 1, ms: 0 }]);
    await store.write({ header: { ...header, revision: 3 }, from: 2, cut: [{ n: 1, frame: 0 }], add: [] });
    expect(await standingPart(store, header, { historyKeys: KEYS, historyIndex: 1 })).toEqual([]);
  });
});
