// What a stroke does that is held still at its end, and what makes a figure
// regular while it is drawn or held.

import { adjusted, carriedOn, describeShape, outline, pathAlong, regular, type CleanShape } from '../engine/clean-shape.js';
import { recogniseShape } from '../engine/shape-recognition.js';
import type { PathPoint } from '../engine/stamp-stroke.js';
import type { Point } from '../types.js';

/** So long after they are let go of, Shift and a second finger still count, in ms: nobody lifts two fingers at once, or lets go of a key and a button in order. */
const GRACE_MS = 150;

/**
 * Whether what is drawn is to be regular: Shift is down, or for a figure that
 * is held a second finger, or was only just.
 */
export class Regularity {
  private _shift = false;
  /** Shift has said something else already and counts once it is pressed anew. */
  private _taken = false;
  private _fingers = new Set<number>();
  /** When the last of them was let go of, as long as that still counts. */
  private _letGo: number | null = null;
  private _timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private _changed: () => void) {}

  get on(): boolean { return this._shift || this._fingers.size > 0 || this._letGo !== null; }

  /** Something else is drawn. `taken`: Shift, if it is down, meant something else as it began. */
  begin(shift: boolean, taken = false) {
    this._forget();
    this._fingers.clear();
    this._taken = shift && taken;
    this._shift = shift && !taken;
  }

  /** `time`, here and below, is that of the event. */
  shift(down: boolean, time: number) {
    if (!down) this._taken = false;
    if (!this._taken && down !== this._shift) this._change(time, () => { this._shift = down; });
  }

  finger(id: number, down: boolean, time: number) {
    if (down !== this._fingers.has(id)) this._change(time, () => { if (down) this._fingers.add(id); else this._fingers.delete(id); });
  }

  /** What was let go of long enough before `time` counts no more. For a press that is played back, whose time isn't the clock's. */
  passTime(time: number) {
    if (this._letGo === null || time - this._letGo < GRACE_MS) return;
    this._forget();
    this._changed();
  }

  private _forget() {
    clearTimeout(this._timer);
    this._letGo = null;
  }

  private _change(time: number, change: () => void) {
    const before = this.on;
    this._forget();
    change();
    if (!this.on && before) {
      this._letGo = time;
      this._timer = setTimeout(() => this.passTime(Infinity), GRACE_MS);
    }
    if (this.on !== before) this._changed();
  }
}

/** So long a pointer rests, in ms, for what it has drawn to snap. */
const HOLD_MS = 600;
/** It does within so many px of the screen from where it came to rest, by what it is. */
const STILL = { mouse: 4, pen: 4, touch: 8 };
/** A timer this late in ms says that the page was busy: moves of the pointer may be waiting behind it. */
const LATE_MS = 50;
/** Longer strokes aren't kept. */
const MOST_SAMPLES = 20_000;
/**
 * Who takes the end of a line or an arc this many px of the screen away from
 * where it had come to rest may have paused in the middle of a stroke, and be
 * drawing the rest of it. With any other figure the stroke is back where it
 * began, and what follows is the figure's.
 */
const DRAWN_ON = 40;
/** A figure that takes longer than this to lay and show, in ms, is only laid once the pointer has rested so long, and then in slices, one a frame, that take about so long. */
const SLOW_MS = 50, RESTED_MS = 100, SLICE_MS = 25;
/** One that takes so long keeps people waiting where it has to be laid in one go. */
const LONG_MS = 100;
/** So much of a figure is laid at once as long as nobody knows how long it takes, in the pixels of `HoldHost.lay`: they take 50 ms where there is no graphics card. */
const FIRST_WORK = 6_000_000;
/** A slice is never less than so much: the time may go into something else. */
const LEAST_WORK = 1_000_000;
/** What a frame takes with nothing to do, in ms, and some to spare. */
const FRAME_MS = 20;

export type PointerKind = keyof typeof STILL;

/** The canvas, as far as a held stroke is concerned. */
export interface HoldHost {
  /** Pixels of the screen per pixel of the document. */
  scale(): number;
  /** Whether the figure is to be regular. */
  regular(): boolean;
  /** Whether the pointer is drawing, and not after something else for the moment. */
  drawing(): boolean;
  /** Lays the stroke under way anew along `path`, or as much of it as comes to so many pixels. Returns whether anything is left. */
  lay(path: readonly PathPoint[], work: number): boolean;
  /** Goes on with what is left. */
  layOn(work: number): boolean;
  /** Lays it as it was drawn. */
  redraw(samples: readonly PathPoint[]): void;
  /** Has the display show the stroke as it is laid now. */
  show(): void;
  /** The `line` is another, or gone. */
  drawLine(): void;
  /** The `text` may be another. */
  say(): void;
}

/** What a stroke has snapped to. */
interface Snapped {
  shape: CleanShape;
  /** What was drawn before the pointer came to rest, which says how the figure is pressed. */
  drawn: readonly PathPoint[];
  /** Where the pointer had come to rest, and where it was as this snapped: a hand trembles, so near either it still rests. */
  around: readonly Point[];
  /** Where it left both: from there on the figure goes with it. */
  grab: Point | null;
  /** Where it is by now. */
  to: Point;
}

const keyOf = (shape: CleanShape) => JSON.stringify(shape);
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** Where the way from `a` to `b` is within `radius` of one of `middles` for the last time. */
function wayOut(middles: readonly Point[], radius: number, a: Point, b: Point): Point {
  const dx = b.x - a.x, dy = b.y - a.y, length = dx * dx + dy * dy;
  let t = 0;
  for (const { x, y } of middles) {
    const ax = a.x - x, ay = a.y - y, along = ax * dx + ay * dy, under = along * along - length * (ax * ax + ay * ay - radius * radius);
    if (under > 0) t = Math.max(t, (Math.sqrt(under) - along) / length);
  }
  return { x: a.x + dx * t, y: a.y + dy * t };
}

/**
 * One stroke of the brush: knows when the pointer rests at its end, has the
 * figure laid then that was drawn, if it is one, and has that follow the
 * pointer until it is let go of. All in document pixels, but for what is told
 * by the hand, which is on the screen.
 */
export class HoldToSnap {
  /** All that the pointer has done, also since the brush doesn't follow it any more. */
  readonly samples: PathPoint[] = [];
  /** How many of them there were as the figure began to go with it; null as long as it doesn't. */
  private _untilGrab: number | null = null;
  /** Whether it has gone so far since that they may be the rest of what was being drawn. */
  private _drawnOn = false;
  /** The one with which the pointer came to where it has been since, and when that was. */
  private _rest = 0;
  private _since = 0;
  /** Whether anything was looked for there. */
  private _asked = false;
  private _timer: ReturnType<typeof setTimeout> | undefined;
  private _snapped: Snapped | null = null;
  /** Nothing is to come of this any more, as it was called off or is too long: whether the brush still follows the pointer. */
  private _ended: 'goes on' | 'stays' | null = null;

  /** What is to be seen, and what the stroke was laid as last, with a key for each; also as long as there is some of that `_left` to be laid. */
  private _wanted: CleanShape | null = null;
  private _wantedKey = '';
  private _laidKey = '';
  private _left = false;
  /** Since when it is wanted like that. */
  private _wantedSince = 0;
  /** The pointer is let go of: nothing makes it another any more. */
  private _isLetGo = false;
  /** When it was laid last, or a slice of it, and what that alone took, until the frame after that. */
  private _laidAt: number | null = null;
  private _laidFor = 0;
  /** What laying all of it takes with showing it, and when it may be laid anew. */
  private _took = 0;
  private _next = 0;
  /** What the slices so far took, and how much work the next may be. */
  private _spent = 0;
  private _slice = FIRST_WORK;
  private _frame = 0;
  private _line: CleanShape | null = null;

  constructor(private _host: HoldHost, private _pointer: PointerKind) {}

  /** Whether the stroke is a figure now. */
  get held(): boolean { return this._snapped !== null; }

  /** Whether it takes so long to lay the stroke that somebody has to be told: the figure did. */
  get isLong(): boolean { return this._took > LONG_MS; }

  /** Whether a finger beside it makes it regular. */
  get takesFinger(): boolean { return this.held && this._pointer === 'touch'; }

  /** What it is, with what makes it regular; null for none. */
  get text(): string | null {
    if (!this._wanted) return null;
    const { name, regular: does } = describeShape(this._wanted), is = name[0].toUpperCase() + name.slice(1);
    // With a pen in the hand there is neither: its hand may rest on the screen, and is no finger.
    if (!does || this._pointer === 'pen' || this._host.regular()) return is;
    return `${is}. ${this._pointer === 'touch' ? 'A second finger' : 'Shift'} ${does}`;
  }

  /** The stroke as it would be without the figure: up to where that was taken hold of to put it right, or, if somebody may have drawn on, all of it. */
  get asDrawn(): readonly PathPoint[] {
    return this._drawnOn ? this.samples : this._upToGrab;
  }

  private get _upToGrab(): readonly PathPoint[] {
    return this.samples.slice(0, this._untilGrab ?? undefined);
  }

  /** The figure as the pointer has it, for as long as it isn't laid like that; else null. */
  get line(): readonly Point[] | null { return this._line && outline(this._line); }

  /** The pointer is at `p`. Returns whether the brush goes there, too: not once it has snapped. */
  moveTo(p: PathPoint): boolean {
    if (this._ended) return this._ended === 'goes on';
    const { samples, _snapped: snapped } = this, still = STILL[this._pointer] / this._host.scale();
    if (!snapped) {
      if (samples.length >= MOST_SAMPLES) {
        this.drop();
        this._ended = 'goes on';
        return true;
      }
      samples.push(p);
      if (samples.length === 1 || distance(p, samples[this._rest]) > still) this._startClock(samples.length - 1);
      return true;
    }
    if (!snapped.grab) {
      if (snapped.around.some(at => distance(p, at) <= still)) {
        samples.push(p);
        return false;
      }
      snapped.grab = wayOut(snapped.around, still, samples.at(-1)!, p);
      this._untilGrab = samples.length;
    }
    if (samples.length < MOST_SAMPLES) samples.push(p);
    if (snapped.shape.kind === 'arc' && distance(p, snapped.grab) * this._host.scale() >= DRAWN_ON) this._drawnOn = true;
    snapped.to = { x: p.x, y: p.y };
    this.update();
    return false;
  }

  private _startClock(rest: number) {
    this._rest = rest;
    this._since = performance.now();
    this._asked = false;
    this._timer ??= setTimeout(this._onTime, HOLD_MS, this._since + HOLD_MS);
  }

  /** One timer goes on for as long as the pointer moves, rather than another for each move. */
  private _onTime = (due: number) => {
    const now = performance.now(), left = this._since + HOLD_MS - now;
    this._timer = undefined;
    if (this._asked) return;
    const wait = left > 1 ? left : now - due > LATE_MS ? LATE_MS : 0;
    if (wait) this._timer = setTimeout(this._onTime, wait, left > 1 ? now + wait : Infinity);
    else if (this._host.drawing()) this._snap();
  };

  private _snap() {
    this._asked = true;
    const drawn = this.samples.slice(0, this._rest + 1), at = this.samples.at(-1)!, shape = recogniseShape(drawn, this._host.scale());
    if (!shape) return;
    this._snapped = { shape: carriedOn(shape, at), drawn, around: [drawn.at(-1)!, at], grab: null, to: at };
    navigator.vibrate?.(10);
    this._want();
    this._lay(FIRST_WORK);
    if (this._line) this._host.drawLine();
    this._nextFrame();
    this._host.say();
  }

  /** Whether it is to be regular, or where the pointer is, may have changed. */
  update() {
    if (!this._snapped) return;
    if (this._want()) this._nextFrame();
    this._host.say();
  }

  /** Works out what is to be seen. Returns whether that is something else. */
  private _want(): boolean {
    if (!this._snapped || this._isLetGo) return false;
    const { shape, grab, to } = this._snapped, held = grab ? adjusted(shape, grab, to) : shape;
    const wanted = this._host.regular() ? regular(held) : held, key = keyOf(wanted);
    if (key === this._wantedKey) return false;
    this._wanted = wanted;
    this._wantedKey = key;
    this._wantedSince = performance.now();
    return true;
  }

  /** Whether anything is to be laid yet for the stroke to be what is wanted. */
  private get _isBehind(): boolean { return this._left || this._laidKey !== this._wantedKey; }

  /** Lays what is wanted, or goes on with that, by so much work, and shows it once all of it is there; the line until then. */
  private _lay(work: number) {
    const now = performance.now(), goesOn = this._left && this._laidKey === this._wantedKey;
    this._laidKey = this._wantedKey;
    this._left = goesOn ? this._host.layOn(work) : this._host.lay(pathAlong(this._wanted!, this._snapped!.drawn), work);
    if (this._left) this._line = this._wanted;
    else this._host.show();
    this._laidAt = now;
    this._laidFor = performance.now() - now;
    if (!goesOn) this._spent = 0;
    if (!goesOn && !this._left) this._took = this._laidFor;
  }

  /** Takes the time that has gone by `now`, in the next frame: the browser may have painted what was laid only after `_lay` had returned. */
  private _takeTime(now: number) {
    const since = this._laidAt!, elapsed = now - since;
    this._laidAt = null;
    if (!this._left && !this._spent) {
      this._took = Math.max(this._took, elapsed - FRAME_MS);
      this._next = since + 3 * this._took;
      return;
    }
    const isLate = elapsed > FRAME_MS;
    this._spent += isLate ? elapsed : this._laidFor;
    if (this._left) this._slice = Math.max(LEAST_WORK, this._slice * (isLate ? SLICE_MS / elapsed : 2));
    this._took = this._left ? Math.max(this._took, this._spent) : this._spent;
  }

  private _nextFrame() {
    this._frame ||= requestAnimationFrame(this._onFrame);
  }

  /**
   * Laying a figure is work, and more so on a large document. So it is laid
   * at most once a frame, and never for more than a third of the time; one
   * that takes long waits for the hand to rest, and is laid in slices then,
   * since a kaleidoscope's copies can make it seconds. Until it is there a line
   * shows where it is, so nothing ever sticks.
   */
  private _onFrame = () => {
    this._frame = 0;
    if (!this._snapped) return;
    const now = performance.now();
    if (this._laidAt !== null) this._takeTime(now);
    const lineBefore = this._line;
    this._line = null;
    if (this._isBehind) this._layOrWait(now);
    if (this._line !== lineBefore) this._host.drawLine();
  };

  private _layOrWait(now: number) {
    const isSlow = this._left || this._took > SLOW_MS;
    if (now >= this._next && (!isSlow || now - this._wantedSince >= RESTED_MS)) this._lay(isSlow ? this._slice : Infinity);
    else this._line = this._wanted;
    this._nextFrame();
  }

  /** Puts the stroke back as it was drawn, and leaves it like that. Returns whether there was a figure. */
  callOff(): boolean {
    const snapped = this._snapped;
    if (!snapped) return false;
    this.drop();
    // From where the pointer has gone with the figure there is no way back to the stroke's end.
    this._ended = snapped.grab ? 'stays' : 'goes on';
    this._host.redraw(this._upToGrab);
    this._host.show();
    this._host.say();
    return true;
  }

  /** The pointer is let go of: the figure stays as it is now. Returns whether it takes long to `finish` that. */
  letGo(): boolean {
    this._want();
    this._isLetGo = true;
    // (How long isn't known as long as it hasn't been there yet, but that it is more than a frame's work.)
    if (this._left) this._took = Infinity;
    return this.held && this._isBehind && this.isLong;
  }

  /** The stroke ends: the figure is laid as it is to be seen, if it isn't yet. Returns what that is; null for none. */
  finish(): CleanShape | null {
    this.letGo();
    if (this._snapped && this._isBehind) {
      if (this._laidKey === this._wantedKey) this._host.layOn(Infinity);
      else this._host.lay(pathAlong(this._wanted!, this._snapped.drawn), Infinity);
    }
    const shape = this._wanted;
    this.drop();
    return shape;
  }

  /** Nothing more comes of it. */
  drop() {
    clearTimeout(this._timer);
    this._timer = undefined;
    if (this._frame) cancelAnimationFrame(this._frame);
    this._frame = 0;
    this._snapped = this._wanted = null;
    if (!this._line) return;
    this._line = null;
    this._host.drawLine();
  }
}
