/** How long the page is kept from other things at a time. */
const SLICE_MS = 6;
/** A job that takes longer than this is one to be told about. */
const SLOW_MS = 150;

/** Work on what is selected that can take long on a large document. */
export interface SelectionJob<T> {
  /**
   * Starts it: `steps` does a little between yields. `key`, if it reads
   * something that can change meanwhile, changes with that, and the work is
   * then started afresh. Null if there is nothing left to work on.
   */
  begin(): { steps: Generator<void, T>; key?: () => string } | null;
  /** Has the result. */
  done(result: T): void;
}

interface Running {
  job: SelectionJob<unknown>;
  steps: Generator<void, unknown>;
  key?: () => string;
  /** What `key` gave when it was started. */
  startedFrom?: string;
}

interface Waiting {
  run: () => void;
  dropped?: () => void;
}

/**
 * Runs one job at a time, in slices, so that the page stays usable, with what
 * needs its result waiting in line behind it. (Fills have a slot of their own
 * in the canvas, which much that has nothing to do with a selection brings to
 * its end in one go.)
 */
export class SelectionJobs {
  private _running: Running | null = null;
  private _waiting: Waiting[] = [];
  private _settling: (() => void)[] = [];
  private _nextSlice: MessageChannel | null = null;
  private _slowTimer: ReturnType<typeof setTimeout> | undefined;
  private _slow = false;

  /** `changed`: a job goes on past its first slice, has ended, or `busy` is different. */
  constructor(private _changed: () => void) {}

  get running(): boolean { return this._running !== null; }

  /** Whether it shows: it has taken a while, or something already waits for it. */
  get busy(): boolean { return this._running !== null && (this._slow || this._waiting.length > 0); }

  /** Runs `job`, a short one to its end at once. There mustn't be another. */
  start<T>(job: SelectionJob<T>) {
    if (this._running) throw new Error('One job at a time');
    if (!this._begin(job as SelectionJob<unknown>)) return;
    this._advance();
    if (!this._running) return;
    this._slowTimer = setTimeout(() => {
      this._slow = true;
      this._changed();
    }, SLOW_MS);
    this._changed();
  }

  private _begin(job: SelectionJob<unknown>): boolean {
    const work = job.begin();
    this._running = work && { job, ...work, startedFrom: work.key?.() };
    return work !== null;
  }

  private _advance() {
    const { job } = this._running!;
    const until = performance.now() + SLICE_MS;
    try {
      let work = this._running!;
      if (work.key && work.key() !== work.startedFrom) {
        if (!this._begin(job)) return this._end();
        work = this._running!;
      }
      do {
        const step = work.steps.next();
        if (step.done) return this._end(() => job.done(step.value));
        // In a hidden tab nobody waits for the page.
      } while (document.hidden || performance.now() < until);
    } catch (error) {
      // Whatever failed, nothing is left waiting for good.
      if (!this.cancel()) {
        this.dropWaiting();
        this._settle();
      }
      throw error;
    }
    this._later();
  }

  /** The next slice, after whatever the page has to do first. A message, since browsers hold a timer that follows on another back for 4 ms. */
  private _later() {
    if (!this._nextSlice) {
      const channel = this._nextSlice = new MessageChannel();
      channel.port1.onmessage = () => {
        if (this._nextSlice === channel) this._advance();
      };
    }
    this._nextSlice.port2.postMessage(null);
  }

  /** The job is over: `done` with it, then what waits, until one of those starts another. */
  private _end(done?: () => void) {
    const wasSeen = this._slowTimer !== undefined;
    this._clear();
    done?.();
    while (!this._running && this._waiting.length) this._waiting.shift()!.run();
    this._settle();
    if (wasSeen) this._changed();
  }

  private _clear() {
    this._nextSlice?.port1.close();
    this._nextSlice = null;
    clearTimeout(this._slowTimer);
    this._running = null;
    this._slowTimer = undefined;
    this._slow = false;
  }

  private _settle() {
    if (this._running) return;
    for (const settled of this._settling.splice(0)) settled();
  }

  /** Calls the job off, with whatever waits for it; false if there is none. */
  cancel(): boolean {
    if (!this._running) return false;
    this._clear();
    this.dropWaiting();
    this._settle();
    this._changed();
    return true;
  }

  /**
   * Runs what needs the result: at once if there is no job, else in line when
   * it ends. `dropped` is called instead if that never comes.
   */
  whenSettled(run: () => void, dropped?: () => void) {
    if (!this._running) {
      run();
      return;
    }
    const busy = this.busy;
    this._waiting.push({ run, dropped });
    if (!busy) this._changed();
  }

  /** Forgets what waits, but for those who only want to know when it is over. */
  dropWaiting() {
    for (const { dropped } of this._waiting.splice(0)) dropped?.();
  }

  /** Resolves once there is no job, and what waited for one has run. */
  settled(): Promise<void> {
    return this._running ? new Promise(resolve => { this._settling.push(resolve); }) : Promise.resolve();
  }
}
