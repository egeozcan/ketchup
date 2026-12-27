// Stores that can be a host's as the app asks them. They may never answer, and
// then whoever waits would wait for ever: a host's exports, and all that it
// asks for after them, or an editor that is to open. So what isn't answered in
// time has failed, as whatever is asked of storage can. An answer that comes
// later is nobody's any more, and that a recording was written after all is
// seen by its revision, as if another tab had written.

import { StorageError } from './errors.js';
import type { TimeLapseStore } from './types.js';

/** Asks a store, and waits for its answers only so long. */
export class Patience {
  /** How many seconds an answer may take: more than a store needs that answers at all. */
  static seconds = 30;

  /**
   * Whether it was given up on, and has answered nothing since. Then a question
   * waits for only a second, or a recording of many records would take that
   * many times as long.
   */
  private _isSilent = false;

  /** `of`: what the store has, as the error says it. */
  constructor(private readonly _of: string) {}

  async ask<T>(question: () => Promise<T>): Promise<T> {
    const answer = question();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tooLong = new Promise<never>((_, reject) => {
      // Second by second: a page that was asleep hasn't waited meanwhile.
      const wait = (seconds: number) => {
        timer = setTimeout(() => {
          if (seconds > 1) return wait(seconds - 1);
          this._isSilent = true;
          reject(new StorageError(`The store of ${this._of} doesn't answer`));
        }, 1000 * Math.min(1, seconds));
      };
      wait(this._isSilent ? Math.min(1, Patience.seconds) : Patience.seconds);
    });
    // Also one that comes too late.
    void answer.then(() => { this._isSilent = false; }, () => { this._isSilent = false; });
    try {
      return await Promise.race([answer, tooLong]);
    } finally {
      clearTimeout(timer);
    }
  }
}

/** The store of recordings as the app asks it. */
export class TimelyStore implements TimeLapseStore {
  private readonly _patience = new Patience('time-lapses');

  constructor(private readonly _store: TimeLapseStore) {}

  header: TimeLapseStore['header'] = id => this._patience.ask(() => this._store.header(id));
  headers: TimeLapseStore['headers'] = () => this._patience.ask(() => this._store.headers());
  record: TimeLapseStore['record'] = (id, n) => this._patience.ask(() => this._store.record(id, n));
  write: TimeLapseStore['write'] = change => this._patience.ask(() => this._store.write(change));
  delete: TimeLapseStore['delete'] = id => this._patience.ask(() => this._store.delete(id));
}

const known = new WeakMap<TimeLapseStore, TimelyStore>();

/** `store` as the app is to ask it, wherever it does. It is the same for all who ask, as is whether it answers. */
export function timely(store: TimeLapseStore | undefined): TimelyStore | undefined {
  if (!store) return undefined;
  if (!known.has(store)) known.set(store, new TimelyStore(store));
  return known.get(store);
}
