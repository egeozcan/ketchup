// Long work on the main thread, cut into slices, so that the page stays usable
// meanwhile.

/**
 * Runs `run` after whatever the page has to do first, and gives what calls it
 * off. By a message, as browsers hold a timer that follows on another back for
 * 4 ms, and those of a hidden tab for a second.
 */
export function inNextTask(run: () => void): () => void {
  const { port1, port2 } = new MessageChannel();
  let waiting = true;
  const end = () => {
    waiting = false;
    port1.close();
  };
  port1.onmessage = () => {
    if (!waiting) return;
    end();
    run();
  };
  port2.postMessage(null);
  return end;
}

/** How long the page is kept from other things at a time. */
const SLICE_MS = 8;

export interface SliceOptions {
  /** Calls the work off, at the next pause. */
  signal?: AbortSignal;
  /** Told how far it is. */
  onProgress?: (done: number, total: number) => void;
  /** Never lets the page have its turn, for what mustn't change meanwhile. */
  inOneGo?: boolean;
  /** How long a slice is, for work that nobody waits for beside something that moves. */
  ms?: number;
  /** How long one may get where the page takes longer than that for its own things in between: for work that shows at once, which has half of the time then. */
  most?: number;
}

/** What long work asks between its steps whether it is time to let the page have its turn. */
export class Slices {
  private _until: number;

  constructor(private _options: SliceOptions = {}) {
    this._until = this._end();
  }

  private _end(paused = 0): number {
    const { inOneGo, ms = SLICE_MS, most = 0 } = this._options;
    return inOneGo ? Infinity : performance.now() + Math.max(ms, Math.min(paused, most));
  }

  /** Whether the next pause will be one. */
  get isOver(): boolean {
    return performance.now() >= this._until;
  }

  /** Nothing until the slice is used up; then it goes on once the page has done what waits for it. Throws the signal's reason once that is aborted. */
  async pause(): Promise<void> {
    const { signal } = this._options;
    signal?.throwIfAborted();
    if (!this.isOver) return;
    const from = performance.now();
    await new Promise<void>(goOn => { inNextTask(goOn); });
    signal?.throwIfAborted();
    this._until = this._end(performance.now() - from);
  }

  /** Runs a job that yields every few milliseconds to its end. */
  async run<T>(job: Generator<void, T>): Promise<T> {
    let step = job.next();
    while (!step.done) {
      await this.pause();
      step = job.next();
    }
    return step.value;
  }

  progress(done: number, total: number) {
    this._options.onProgress?.(done, total);
  }
}
