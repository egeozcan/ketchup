// src/utils/before-long-work.ts
//
// A sign before work that keeps the page busy for long. Turning the layers of
// a large drawing takes seconds in one go, in which nothing new is painted: so
// the sign is painted first, and the work done right after that.

/**
 * From how many pixels on there is a sign: reading, drawing and comparing so
 * many takes about a tenth of a second.
 */
const SIGN_FROM = 8_000_000;

/** What `pixels` that are only copied, or put back, count as: that takes a third of the time. */
export const copied = (pixels: number) => pixels / 3;

/** For an answer that comes late: of what was dropped nothing is said. */
export function unlessDropped(err: unknown) {
  if (!(err instanceof DOMException && err.name === 'AbortError')) throw err;
}

/** Where nothing is painted, as in a hidden tab, or a host's frame that is scrolled out of view, the work begins after so long, in ms. */
const WAIT_HIDDEN = 100, WAIT_UNPAINTED = 500;

/**
 * Does the work of one editor that can take long. While its sign is being
 * painted there is no state in between that anything has to know about:
 * whatever comes then does the waiting work first (`runWaiting`), and finds
 * all as if it had been done at once.
 */
export class LongWork {
  /** Those pixels for this editor. */
  from = SIGN_FROM;
  private _waiting: { run: () => void; drop: () => void } | null = null;
  private _isRunning = false;
  private _frame = 0;
  private _timer: ReturnType<typeof setTimeout> | undefined;

  /** `show` is told what the sign says, or null that it is to go. */
  constructor(private _show: (label: string | null) => void) {}

  get waiting(): boolean { return this._waiting !== null; }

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
          this._isRunning = true;
          try {
            resolve(work());
          } catch (err) {
            reject(err);
          } finally {
            this._isRunning = false;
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

  /** Does what waits for its sign, now and without one. Whatever else is to be done comes after it. */
  runWaiting() {
    this._end()?.run();
  }

  /** Forgets it, as if nobody had asked for it: the page is going away. */
  drop() {
    this._end()?.drop();
  }

  /** `commands`, each of which first does what waits, but for those `except`ed, which only look at the drawing. */
  comesFirst<T extends object>(commands: T, except: ReadonlySet<keyof T>): T {
    return Object.fromEntries(Object.entries(commands).map(([name, command]) => [
      name, typeof command !== 'function' || except.has(name as keyof T) ? command : (...args: unknown[]) => {
        this.runWaiting();
        return command(...args);
      },
    ])) as T;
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
