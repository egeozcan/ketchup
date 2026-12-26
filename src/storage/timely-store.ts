// The store of recordings as the app asks it. It can be a host's, which may
// never answer, and then whoever waits would wait for ever: a host's exports,
// and all that it asks for after them. So what isn't answered in time has
// failed, as whatever is asked of storage can. An answer that comes later is
// nobody's any more, and that a write was carried out after all is seen by the
// revision, as if another tab had written.

import { StorageError } from './errors.js';
import type { TimeLapseStore } from './types.js';

export class TimelyStore implements TimeLapseStore {
  /** How many seconds an answer may take: more than a store needs that answers at all. */
  static patience = 30;

  /**
   * Whether it was given up on, and has answered nothing since. Then a question
   * waits for only a second, or a recording of many records would take that
   * many times as long.
   */
  private _isSilent = false;

  constructor(private readonly _store: TimeLapseStore) {}

  header: TimeLapseStore['header'] = id => this._ask(() => this._store.header(id));
  headers: TimeLapseStore['headers'] = () => this._ask(() => this._store.headers());
  record: TimeLapseStore['record'] = (id, n) => this._ask(() => this._store.record(id, n));
  write: TimeLapseStore['write'] = change => this._ask(() => this._store.write(change));
  delete: TimeLapseStore['delete'] = id => this._ask(() => this._store.delete(id));

  private async _ask<T>(ask: () => Promise<T>): Promise<T> {
    const answer = ask();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tooLong = new Promise<never>((_, reject) => {
      // Second by second: a page that was asleep hasn't waited meanwhile.
      const wait = (seconds: number) => {
        timer = setTimeout(() => {
          if (seconds > 1) return wait(seconds - 1);
          this._isSilent = true;
          reject(new StorageError('The store of time-lapses doesn\'t answer'));
        }, 1000 * Math.min(1, seconds));
      };
      wait(this._isSilent ? Math.min(1, TimelyStore.patience) : TimelyStore.patience);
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

const known = new WeakMap<TimeLapseStore, TimelyStore>();

/** `store` as the app is to ask it, wherever it does. It is the same for all who ask, as is whether it answers. */
export function timely(store: TimeLapseStore | undefined): TimelyStore | undefined {
  if (!store) return undefined;
  if (!known.has(store)) known.set(store, new TimelyStore(store));
  return known.get(store);
}
