// What was undone of a recording, kept for as long as it can be redone. It is
// no part of the recording then: nothing that stores, exports or plays one
// knows of it. Only a recorder has it, in memory, so that Redo gives the
// recording back what Undo took off it, frame by frame.

import type { FramePlace, StepMark } from '../storage/types.js';

/** What follows on a place in a recording: marks up to one that says which frame is its last, and the frames up to that. */
export interface Piece<F extends FramePlace> {
  /** Where the recording ends without it. */
  from: FramePlace;
  /** The step of the last mark before it; null if it has none. */
  after: string | null;
  marks: StepMark[];
  frames: F[];
}

const isBefore = (a: FramePlace, b: FramePlace): boolean => a.n < b.n || (a.n === b.n && a.frame < b.frame);

/**
 * History is a line, and so is this: it goes on from where the recording was
 * cut. Steps that were recorded together come back together, with the last of
 * them. Until then those that are redone are recorded again, in their place.
 */
export class Undone<F extends FramePlace> {
  private _piece: Piece<F> | null = null;

  /** Where the recording ends without it; null without anything. */
  get from(): FramePlace | null {
    return this._piece?.from ?? null;
  }

  /** The step of the last mark that the recording had there. */
  get after(): string | null {
    return this._piece?.after ?? null;
  }

  get frames(): readonly F[] {
    return this._piece?.frames ?? [];
  }

  get isEmpty(): boolean {
    return this._piece === null;
  }

  clear() {
    this._piece = null;
  }

  /** Takes what was just cut off a recording: all marks and frames that it had from there on. */
  add({ from, after, marks, frames }: Piece<F>) {
    const were = this._piece;
    // What the recording had after the place where this goes on only stood in
    // for the first of it.
    const own = were ? marks.slice(0, 1 + marks.findIndex(({ step }) => step === were.after)) : marks;
    if (own.length === 0) return;
    this._piece = {
      from, after, marks: [...own, ...were?.marks ?? []],
      frames: [...were ? frames.filter(frame => isBefore(frame, were.from)) : frames, ...were?.frames ?? []],
    };
  }

  /** Keeps what comes back with these steps, those that can be redone: once another step was made there are none. */
  keep(redo: ReadonlySet<string>) {
    const marks = this._piece?.marks ?? [], lost = marks.findIndex(({ step, last }) => last !== undefined && !redo.has(step));
    this._endAt(lost < 0 ? marks.length : lost);
  }

  /** Lets go of what this frame came with, and of all that follows. */
  drop(frame: F) {
    this._endAt((this._piece?.marks ?? []).findIndex(({ n, last }) => last !== undefined && !isBefore({ n, frame: last }, frame)));
  }

  /** Gives what comes back as these steps stand, if anything does, and has it no more. */
  take(applied: ReadonlySet<string>): Piece<F> | null {
    const piece = this._piece;
    if (!piece) return null;
    let count = piece.marks.length;
    while (count > 0 && !(piece.marks[count - 1].last !== undefined && applied.has(piece.marks[count - 1].step))) count--;
    if (count === 0) return null;
    const { step, n, last } = piece.marks[count - 1], next = { n, frame: last! + 1 }, at = piece.frames.findIndex(frame => !isBefore(frame, next)), end = at < 0 ? piece.frames.length : at;
    this._piece = count < piece.marks.length ? { from: next, after: step, marks: piece.marks.slice(count), frames: piece.frames.slice(end) } : null;
    return { ...piece, marks: piece.marks.slice(0, count), frames: piece.frames.slice(0, end) };
  }

  /** Has no more than so many marks, and only as far as one of them says where frames end. */
  private _endAt(count: number) {
    const piece = this._piece;
    if (!piece) return;
    while (count > 0 && piece.marks[count - 1].last === undefined) count--;
    if (count <= 0) {
      this._piece = null;
      return;
    }
    const { n, last } = piece.marks[count - 1];
    piece.marks = piece.marks.slice(0, count);
    piece.frames = piece.frames.filter(frame => isBefore(frame, { n, frame: last! + 1 }));
  }
}
