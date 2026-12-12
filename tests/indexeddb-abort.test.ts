import { afterEach, describe, expect, it, vi } from 'vitest';
import { IndexedDBBackend } from '../src/storage/indexeddb/indexeddb-backend.ts';
import { deserializeHistoryEntry, serializeHistoryEntry } from '../src/utils/storage-serialization.ts';

// Out of quota, a write's request succeeds and its transaction then aborts,
// with no error event.
function abortWritesAfterSuccess() {
  const put = IDBObjectStore.prototype.put;
  return vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
    const req = put.apply(this, args);
    req.addEventListener('success', () => this.transaction.abort());
    return req;
  });
}

describe('IndexedDB writes that abort after their request succeeds', () => {
  let backend: IndexedDBBackend;

  afterEach(async () => {
    vi.restoreAllMocks();
    await backend.dispose();
  });

  it('stores and reads a multipart stroke in bounded transactions in patch order', async () => {
    backend = new IndexedDBBackend({ dbName: `parts-${Math.random()}` });
    await backend.init();
    const tx = vi.spyOn(IDBDatabase.prototype, 'transaction');
    const parts = Array.from({ length: 40 }, (_, x) => ({
      x, y: 1, before: new ImageData(2, 1), after: new ImageData(2, 1),
    }));
    const record = await serializeHistoryEntry({
      type: 'patch', layerId: 'l', ...parts[0], parts: parts.slice(1),
    }, backend.blobs);
    expect(tx).toHaveBeenCalledTimes(2);
    tx.mockClear();
    const restored = await deserializeHistoryEntry(record, backend.blobs);
    expect(tx).toHaveBeenCalledTimes(2);
    expect(restored).toMatchObject({ type: 'patch', x: 0, parts: parts.slice(1).map(({ x }) => ({ x })) });
  });

  it('rolls back the entire blob batch on abort', async () => {
    backend = new IndexedDBBackend({ dbName: `batch-${Math.random()}` });
    await backend.init();
    abortWritesAfterSuccess();
    await expect(backend.blobs.putMany!([new Blob(['a']), new Blob(['b'])])).rejects.toThrow();
    expect(await backend.blobs.gc!(new Set())).toBe(0);
  });

  it('fail rather than report stored data that never was, or never settle', async () => {
    backend = new IndexedDBBackend({ dbName: `abort-${Math.random()}` });
    await backend.init();
    abortWritesAfterSuccess();

    await expect(backend.blobs.put(new Blob(['x']))).rejects.toThrow();
    await expect(backend.state.save({ projectId: 'p' } as any)).rejects.toThrow();
  });
});
