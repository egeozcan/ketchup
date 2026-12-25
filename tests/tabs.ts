import { vi } from 'vitest';

// What tabs of a browser share, for tests with an app for each.

/**
 * Web Locks shared by every app in the test, standing for tabs: exclusive
 * locks granted in a later task (as browsers do), queued, `ifAvailable`,
 * `steal` and `signal`.
 */
export function fakeLocks() {
  const held = new Map<string, (err: Error) => void>();
  const queues = new Map<string, (() => void)[]>();
  const grantNext = (name: string) => queues.get(name)?.shift()?.();
  const request = vi.fn((name: string, options: LockOptions, cb: (lock: Lock | null) => unknown) =>
    new Promise((resolve, reject) => {
      const grant = () => {
        let stolen = false;
        held.set(name, err => { stolen = true; reject(err); });
        setTimeout(() => {
          Promise.resolve(cb({ name, mode: 'exclusive' } as Lock)).then(
            value => { if (!stolen) { held.delete(name); resolve(value); grantNext(name); } },
            err => { if (!stolen) { held.delete(name); reject(err); grantNext(name); } },
          );
        }, 0);
      };
      if (options.steal) {
        held.get(name)?.(new DOMException('Stolen', 'AbortError'));
        grant();
      } else if (!held.has(name)) {
        grant();
      } else if (options.ifAvailable) {
        setTimeout(() => Promise.resolve(cb(null)).then(resolve, reject), 0);
      } else {
        const queue = queues.get(name) ?? [];
        queues.set(name, queue);
        queue.push(grant);
        options.signal?.addEventListener('abort', () => {
          const i = queue.indexOf(grant);
          if (i < 0) return;
          queue.splice(i, 1);
          reject(new DOMException('Aborted', 'AbortError'));
        });
      }
    }));
  /** Another tab holding a lock until the returned function lets it go. */
  const holdElsewhere = (name: string) => {
    let release!: () => void;
    void request(name, {}, () => new Promise<void>(r => { release = r; })).catch(() => {});
    return () => release();
  };
  // Every lock here is this tab's, as the browser reports them.
  const query = vi.fn(async () => ({ held: [...held.keys()].map(name => ({ name, clientId: 'tab', mode: 'exclusive' })),
    // Requests waiting in a lock's queue, as the browser reports them.
    pending: [...queues].flatMap(([name, queue]) => queue.map(() => ({ name, clientId: 'tab', mode: 'exclusive' }))),
  }));
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { locks: { request, query } }));
  return { held, request, query, holdElsewhere };
}

/** BroadcastChannel between the apps in the test, delivering in a later task. */
export class FakeChannel {
  static open = new Set<FakeChannel>();
  private _listeners = new Set<(e: MessageEvent) => void>();
  constructor(readonly name: string) { FakeChannel.open.add(this); }
  addEventListener(_type: string, fn: (e: MessageEvent) => void) { this._listeners.add(fn); }
  removeEventListener(_type: string, fn: (e: MessageEvent) => void) { this._listeners.delete(fn); }
  postMessage(data: unknown) {
    for (const other of FakeChannel.open) {
      if (other === this || other.name !== this.name) continue;
      setTimeout(() => other._listeners.forEach(fn => fn({ data } as MessageEvent)), 0);
    }
  }
  close() { FakeChannel.open.delete(this); }
}
