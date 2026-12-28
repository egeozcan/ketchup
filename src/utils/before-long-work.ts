// src/utils/before-long-work.ts
//
// A sign before work that keeps the page busy for long. Turning the layers of
// a large drawing takes seconds in one go, in which nothing new is painted: so
// the sign is painted first, and the work done right after that. What can be
// done bit by bit goes on under such a sign instead, a slice a frame.

/**
 * From how many pixels on there is a sign: reading, drawing and comparing so
 * many takes about a tenth of a second.
 */
const SIGN_FROM = 8_000_000;

/** What `pixels` that are only copied, or put back, count as: that takes a third of the time. */
export const copied = (pixels: number) => pixels / 3;

/** What `pixels` of layers that are only shifted by whole pixels count as, each layer in one draw. */
export const shifted = (pixels: number) => pixels / 10;

/** For an answer that comes late: of what was dropped nothing is said. */
export function unlessDropped(err: unknown) {
  if (!(err instanceof DOMException && err.name === 'AbortError')) throw err;
}

/** Where nothing is painted, as in a hidden tab, or a host's frame that is scrolled out of view, the work begins after so long, in ms. */
const WAIT_HIDDEN = 100, WAIT_UNPAINTED = 500;

/** For how many ms of a frame such work goes on: the page answers in between. */
const SLICE_MS = 30;

/** What is done bit by bit. */
export interface Ongoing {
  /** Does about `ms` of it, all of it for Infinity, and says whether something is left. */
  go(ms: number): boolean;
  /** It is over: all of it is done, or no more than was as the page went away (`isCut`). Not called if it is called off. */
  end(isCut: boolean): void;
}

/**
 * Does the work of one editor that can take long. While its sign is being
 * painted there is no state in between that anything has to know about:
 * whatever comes then does the waiting work first (`runWaiting`), and finds
 * all as if it had been done at once. Work that goes on for many frames
 * (`goOn`) is a state that whoever began it answers for: presses, looks,
 * settings and an autosave may come in between (`runSoon`), but what has to
 * find it done has the rest done first in the same way.
 */
export class LongWork {
  /** Those pixels for this editor. */
  from = SIGN_FROM;
  private _waiting: { run: () => void; drop: () => void; step?: () => void } | null = null;
  private _isRunning = false;
  private _frame = 0;
  private _timer: ReturnType<typeof setTimeout> | undefined;

  /** `show` is told what the sign says, or null that it is to go. */
  constructor(private _show: (label: string | null) => void) {}

  get waiting(): boolean { return this._waiting !== null; }

  /** Whether what waits is under way already, by `goOn`. */
  get isGoingOn(): boolean { return this._waiting?.step !== undefined; }

  /**
   * Does `work`, which goes through `size` pixels: at once, or, if they are
   * many, once a sign with `label` has been painted. Then the promise has its
   * answer, or its error; an `AbortError` says that it was dropped. A label of
   * null: whoever asks is the sign.
   */
  soon<T>(label: string | null, work: () => T, size: number): T | Promise<T> {
    this.runWaiting();
    // (What long work calls on its way is a part of it.)
    if (this._isRunning || size < this.from) return work();
    const answer = new Promise<T>((resolve, reject) => {
      this._waiting = {
        run: () => {
          try {
            resolve(this._running(work));
          } catch (err) {
            reject(err);
          }
        },
        drop: () => {
          // Most don't wait for an answer.
          answer.catch(() => {});
          reject(new DOMException('The page is going away', 'AbortError'));
        },
      };
    });
    if (label !== null) this._show(label);
    this._begin();
    return answer;
  }

  /** Has `work` go on a slice a frame, from the next one on, under a sign with `label` that is up at once. */
  goOn(label: string, work: Ongoing) {
    this.runWaiting();
    const all = () => {
      work.go(Infinity);
      work.end(false);
    };
    if (this._isRunning) {
      all();
      return;
    }
    const step = () => {
      const isLeft = work.go(SLICE_MS);
      // (It may have been called off, or done, on its way.)
      if (this._waiting !== waiting) return;
      if (isLeft) this._nextStep(step);
      else {
        this._end();
        work.end(false);
      }
    };
    const waiting = this._waiting = { run: () => this._running(all), drop: () => work.end(true), step };
    this._show(label);
    this._nextStep(step);
  }

  /**
   * Does what waits for its sign, now and without one, and all that is left of
   * what goes on. Whatever else is to be done comes after it.
   */
  runWaiting() {
    // (What went on may have had something wait for it that goes on in turn.)
    for (let waiting = this._end(); waiting; waiting = this._end()) waiting.run();
  }

  /** The same for what waits for its sign alone. */
  runSoon() {
    if (!this.isGoingOn) this.runWaiting();
  }

  /** Forgets it, as if nobody had asked for it, or, if it goes on, ends it where it is: the page is going away. */
  drop() {
    this._end()?.drop();
  }

  /** Ends what goes on without a word to it. */
  callOff() {
    if (this.isGoingOn) this._end();
  }

  /**
   * `commands`, each of which first does what waits, but for those that only
   * `look` at the drawing. Those that are for what comes `next` let what goes
   * on do so.
   */
  comesFirst<T extends object>(commands: T, look: ReadonlySet<keyof T>, next: ReadonlySet<keyof T>): T {
    return Object.fromEntries(Object.entries(commands).map(([name, command]) => [
      name, typeof command !== 'function' || look.has(name as keyof T) ? command : (...args: unknown[]) => {
        if (next.has(name as keyof T)) this.runSoon();
        else this.runWaiting();
        return command(...args);
      },
    ])) as T;
  }

  private _running<T>(work: () => T): T {
    this._isRunning = true;
    try {
      return work();
    } finally {
      this._isRunning = false;
    }
  }

  private _nextStep(step: () => void) {
    cancelAnimationFrame(this._frame);
    clearTimeout(this._timer);
    this._frame = requestAnimationFrame(step);
    this._timer = setTimeout(step, document.hidden ? WAIT_HIDDEN : WAIT_UNPAINTED);
  }

  private _begin() {
    // The first frame is painted once the second begins.
    this._frame = requestAnimationFrame(() => { this._frame = requestAnimationFrame(() => this.runWaiting()); });
    this._timer = setTimeout(() => this.runWaiting(), document.hidden ? WAIT_HIDDEN : WAIT_UNPAINTED);
    for (const type of ['pointerdown', 'keydown', 'click']) window.addEventListener(type, this._onInput, true);
  }

  private _end() {
    const waiting = this._waiting;
    if (!waiting) return null;
    this._waiting = null;
    cancelAnimationFrame(this._frame);
    clearTimeout(this._timer);
    for (const type of ['pointerdown', 'keydown', 'click']) window.removeEventListener(type, this._onInput, true);
    this._show(null);
    return waiting;
  }

  /** Before anything else hears of a press or a key. A click counts only if no pointer made it: that of the press that began this comes now, too. */
  private _onInput = (e: Event) => {
    if (e.type !== 'click' || (e as MouseEvent).detail === 0) this.runWaiting();
  };
}
