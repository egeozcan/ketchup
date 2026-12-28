// What a tool leaves open on a layer or a mask, to be gone on with until it is
// kept or called off: the layer has its result, and `DrawingCanvas.openStep` is
// the step it will be. The canvas keeps it (`_openWork`), and puts there what
// it says (`_changeOpen`).

import type { HistoryEntry, PatchStep, ToolType } from '../types.js';
import type { PixelRect } from '../utils/image-diff.js';

/** A piece of the page: what is there, what is to be, and the part of the document in which these differ. */
export interface OpenPart {
  x: number;
  y: number;
  before: ImageData;
  after: ImageData;
  rect: PixelRect;
}

/** What is to become of the result. It has only been worked out: nothing is changed before it is on the layer and `done`. */
export interface OpenChange {
  /** What goes on the layer. */
  parts: readonly OpenPart[];
  /**
   * All that is then other than it was before the work, which is the step it
   * will be. What a change leaves alone has the images it had, by which a save
   * knows what it has stored already.
   */
  patches: readonly Pick<PatchStep, 'x' | 'y' | 'before' | 'after'>[];
  /** It is on the layer: the work takes it for its state. */
  done(): void;
}

/** Each of these that gives a change throws a RangeError where there is no memory for it, with the work as it was. */
export interface OpenWork {
  /** The tool it is open for, and which it can be gone on with. */
  readonly tool: ToolType;
  /** What is said beside its buttons. */
  readonly hint: string;
  /** Which state it is in, by a number that no other state of any work has: back in one, it is that again. */
  readonly state: number;
  /** Whether it has anything of its own to take back, or to bring back again. */
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** How many pixels are made anew for that. */
  pixels(way: 'undo' | 'redo'): number;
  undo(): OpenChange;
  redo(): OpenChange;
  /** Everything as it was before, but still open, and to be undone; null where it is so. */
  reset?(): OpenChange | null;
  /** Everything as it was before, for good, */
  cancel(): OpenChange;
  /** unless it is brought back, as it was. */
  resume(): OpenChange;
}

/** For which state each step was made. */
const stateOf = new WeakMap<HistoryEntry, number>();

/** Notes that the step is what the work is now. */
export const noteStep = (step: HistoryEntry, work: OpenWork) => { stateOf.set(step, work.state); };

/** Whether the drawing is the same with either step as its last: open work that is back in a state has another step for it. */
export function isSameStep(a: HistoryEntry | null, b: HistoryEntry | null): boolean {
  if (a === b || !a || !b) return a === b;
  const state = stateOf.get(a);
  return state !== undefined && state === stateOf.get(b);
}

/** How many single steps can be taken back, */
export const MAX_OPEN_STEPS = 40;
/** or fewer, if their states come to more. */
export const MAX_OPEN_BYTES = 64 * 1024 * 1024;

/** How many states there have been so far. */
let states = 0;

/**
 * The states that open work has gone through, from the one it began with. The
 * oldest go where there are too many, but not that one, so the last Undo takes
 * all at once that was done before the others.
 */
export class OpenSteps<T> {
  private _states: { readonly value: T; readonly id: number }[];
  private _at = 0;

  /** `bytes` says what states take, together. */
  constructor(first: T, private _bytes: (states: readonly T[]) => number) {
    this._states = [{ value: first, id: states++ }];
  }

  get now(): T { return this._states[this._at].value; }
  /** See `OpenWork.state`. */
  get id(): number { return this._states[this._at].id; }
  /** Where Undo leads, and Redo; none where there is nothing to take back, or to bring back. */
  get last(): T | undefined { return this._states[this._at - 1]?.value; }
  get next(): T | undefined { return this._states[this._at + 1]?.value; }

  push(state: T) {
    this._states.splice(this._at + 1, Infinity, { value: state, id: states++ });
    // (The first, those that a single step leads to, and the one there is now.)
    while (this._states.length > MAX_OPEN_STEPS + 2 || (this._states.length > 3 && this._bytes(this._states.map(({ value }) => value)) > MAX_OPEN_BYTES)) this._states.splice(1, 1);
    this._at = this._states.length - 1;
  }

  back() { this._at--; }
  forth() { this._at++; }
}
