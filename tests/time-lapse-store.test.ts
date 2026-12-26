import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { StorageQuotaError } from '../src/storage/errors.ts';
import { IndexedDBBackend } from '../src/storage/indexeddb/indexeddb-backend.ts';
import { MemoryBackend } from '../src/storage/memory/index.ts';
import { ProjectService } from '../src/storage/project-service.ts';
import type { StorageBackend, TimeLapseHeader, TimeLapseRow } from '../src/storage/types.ts';
import { bytesOf, framesIn, packFrame } from '../src/time-lapse/frame.ts';
import { installStreams } from './helpers.ts';

const backends: StorageBackend[] = [];
beforeAll(installStreams);
afterEach(async () => {
  vi.restoreAllMocks();
  for (const backend of backends.splice(0)) await backend.dispose();
});
afterAll(() => { vi.unstubAllGlobals(); });

async function opened(kind: string): Promise<StorageBackend & { timeLapses: NonNullable<StorageBackend['timeLapses']> }> {
  const backend = kind === 'memory' ? new MemoryBackend() : new IndexedDBBackend({ dbName: `time-lapses-${Math.random()}` });
  backends.push(backend);
  await backend.init();
  return backend as StorageBackend & { timeLapses: NonNullable<StorageBackend['timeLapses']> };
}

/** A frame with nothing in it that can be told from others by its time. */
const frame = (ms: number) => packFrame({ strokes: [], patches: [] }, ms);
async function row(...ms: number[]): Promise<ArrayBuffer> {
  const frames = await Promise.all(ms.map(frame)), all = new Uint8Array(frames.reduce((sum, { byteLength }) => sum + byteLength, 0));
  frames.reduce((at, bytes) => { all.set(new Uint8Array(bytes), at); return at + bytes.byteLength; }, 0);
  return all.buffer;
}
const headerOf = (projectId: string, revision: number, records: number[] = [1]): TimeLapseHeader => ({
  projectId, version: 1, revision, bytes: 0, steps: [], records: records.map(n => ({ n, w: 4, h: 3, begins: 'start', frames: 1, bytes: 0, ms: 0, detail: 'full' })),
});
/** The times of the frames in each row. */
const times = async (found: { rows: TimeLapseRow[] } | null) => found && Promise.all(found.rows.map(async data => framesIn(await bytesOf(data)).frames.map(({ ms }) => ms)));

describe.each(['IndexedDB', 'memory'])('time-lapses in %s', kind => {
  it('has what was written, by project and record, and frames in their order', async () => {
    const { timeLapses } = await opened(kind), header = headerOf('a', 1, [1, 2, 11]);
    expect([await timeLapses.header('a'), await timeLapses.headers(), await timeLapses.record('a', 1)]).toEqual([null, [], null]);
    const add = await Promise.all([[2, 10, 1], [1, 300, 2], [1, 0, 3], [1, 9, 4], [11, 0, 5], [2, 0, 6]].map(async ([n, frame, ms]) => ({ n, frame, data: await row(ms) })));
    expect(await timeLapses.write({ header, from: null, cut: [], add })).toBe(true);
    await timeLapses.write({ header: headerOf('b', 7), from: null, cut: [], add: [{ n: 1, frame: 0, data: await row(9) }] });
    expect(await timeLapses.header('a')).toEqual(header);
    expect((await timeLapses.headers()).map(({ projectId }) => projectId).sort()).toEqual(['a', 'b']);
    expect((await timeLapses.record('a', 2))!.head).toEqual(header.records[1]);
    expect(await Promise.all([1, 2, 11, 3].map(async n => times(await timeLapses.record('a', n))))).toEqual([[[3], [4], [2]], [[6], [1]], [[5]], null]);
    expect(await times(await timeLapses.record('b', 1))).toEqual([[9]]);
  });

  it('cuts off a record’s end, also in the middle of a row of several frames, and whole records', async () => {
    const { timeLapses } = await opened(kind), add = [
      { n: 1, frame: 0, data: await row(1) }, { n: 1, frame: 1, data: await row(2, 3, 4, 5) }, { n: 2, frame: 0, data: await row(6) }, { n: 2, frame: 1, data: await row(7) }, { n: 3, frame: 0, data: await row(8) },
    ];
    await timeLapses.write({ header: headerOf('a', 1, [1, 2, 3]), from: null, cut: [], add });
    await timeLapses.write({ header: headerOf('b', 1, [1]), from: null, cut: [], add: [{ n: 1, frame: 1, data: await row(10, 11) }] });
    expect(await timeLapses.write({
      header: headerOf('a', 2, [1, 2, 3]), from: 1, cut: [{ n: 1, frame: 3 }, { n: 2, frame: 1 }, { n: 3, frame: 0 }], add: [{ n: 1, frame: 3, data: await row(20) }, { n: 1, frame: 4, data: await row(21) }],
    })).toBe(true);
    expect(await Promise.all([1, 2, 3].map(async n => times(await timeLapses.record('a', n))))).toEqual([[[1], [2, 3], [20], [21]], [[6]], []]);
    // Beyond what there is nothing is lost, and where a row begins it is that and all after it.
    await timeLapses.write({ header: headerOf('a', 3, [1]), from: 2, cut: [{ n: 1, frame: 9 }], add: [] });
    expect(await times(await timeLapses.record('a', 1))).toEqual([[1], [2, 3], [20], [21]]);
    await timeLapses.write({ header: headerOf('a', 4, [1]), from: 3, cut: [{ n: 1, frame: 1 }], add: [] });
    expect(await times(await timeLapses.record('a', 1))).toEqual([[1]]);
    expect(await times(await timeLapses.record('b', 1))).toEqual([[10, 11]]);
  });

  it('writes nothing over a recording that is another by now', async () => {
    const { timeLapses } = await opened(kind), first = headerOf('a', 5);
    const change = async (from: number | null, revision = 6) => timeLapses.write({ header: headerOf('a', revision), from, cut: [{ n: 1, frame: 0 }], add: [{ n: 1, frame: 0, data: await row(2) }] });
    expect(await change(5)).toBe(false);
    expect(await timeLapses.header('a')).toBeNull();
    await timeLapses.write({ header: first, from: null, cut: [], add: [{ n: 1, frame: 0, data: await row(1) }] });
    expect([await change(null), await change(4)]).toEqual([false, false]);
    expect([await timeLapses.header('a'), await times(await timeLapses.record('a', 1))]).toEqual([first, [[1]]]);
    // Of two at once one is the first.
    expect((await Promise.all([change(5, 6), change(5, 7)])).filter(Boolean)).toHaveLength(1);
  });

  it('gives and takes copies', async () => {
    const { timeLapses } = await opened(kind), header = headerOf('a', 1);
    await timeLapses.write({ header, from: null, cut: [], add: [] });
    header.records[0].frames = 99;
    (await timeLapses.header('a'))!.records.length = 0;
    (await timeLapses.record('a', 1))!.head.frames = 98;
    expect((await timeLapses.header('a'))!.records).toMatchObject([{ frames: 1 }]);
  });

  it('deletes the recording of a project that is deleted, and no other', async () => {
    const backend = await opened(kind), service = new ProjectService(backend), { timeLapses } = backend;
    const create = (name: string) => backend.projects.create({ name, thumbnailRef: null }), [gone, other] = [await create('Gone'), await create('Other')];
    for (const { id } of [gone, other]) await timeLapses.write({ header: headerOf(id, 1), from: null, cut: [], add: [{ n: 1, frame: 0, data: await row(1) }, { n: 1, frame: 1, data: await row(2) }] });
    await service.deleteProject(gone.id);
    expect((await timeLapses.headers()).map(({ projectId }) => projectId)).toEqual([other.id]);
    expect(await times(await timeLapses.record(other.id, 1))).toEqual([[1], [2]]);
    // Not even its rows, which the next recording of that name would have.
    await timeLapses.write({ header: headerOf(gone.id, 1), from: null, cut: [], add: [] });
    expect((await timeLapses.record(gone.id, 1))!.rows).toEqual([]);
  });
});

it('are not missed on a backend that has none, as a project is deleted', async () => {
  const backend = await opened('memory'), service = new ProjectService(Object.assign(backend, { timeLapses: undefined }));
  const { id } = await backend.projects.create({ name: 'Gone', thumbnailRef: null });
  await service.deleteProject(id);
  expect(await backend.projects.list()).toEqual([]);
});

it('are all or nothing in the database', async () => {
  const { timeLapses } = await opened('IndexedDB'), header = headerOf('a', 1);
  await timeLapses.write({ header, from: null, cut: [], add: [{ n: 1, frame: 0, data: await row(1) }] });
  const { put } = IDBObjectStore.prototype;
  let puts = 0;
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value) {
    if (++puts === 3) throw new DOMException('no', 'DataError');
    return put.call(this, value);
  });
  await expect(timeLapses.write({ header: headerOf('a', 2), from: 1, cut: [{ n: 1, frame: 0 }], add: [{ n: 1, frame: 0, data: await row(2) }, { n: 1, frame: 1, data: await row(3) }] })).rejects.toThrow();
  expect([await timeLapses.header('a'), await times(await timeLapses.record('a', 1))]).toEqual([header, [[1]]]);
});

describe('time-lapses in a database that is full', () => {
  /** As Chromium does: a transaction that puts anything fails, until one that only deleted has gone through. */
  function fill() {
    const { put, delete: remove } = IDBObjectStore.prototype, deleted: IDBValidKey[] = [], state = { isFull: true, deleted };
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value) {
      const request = put.call(this, value), { transaction } = this;
      if (state.isFull) queueMicrotask(() => { (transaction as unknown as { _abort(name: string): void })._abort('QuotaExceededError'); });
      return request;
    });
    vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(function (this: IDBObjectStore, key) {
      if (state.isFull && !(key instanceof IDBKeyRange)) deleted.push(key);
      this.transaction.addEventListener('complete', () => { state.isFull = false; });
      return remove.call(this, key);
    });
    return state;
  }
  async function stored() {
    const { timeLapses } = await opened('IndexedDB');
    await timeLapses.write({
      header: headerOf('a', 1, [1, 2]), from: null, cut: [],
      add: await Promise.all([[1, 0], [1, 1], [1, 2], [2, 0], [2, 1]].map(async ([n, frame]) => ({ n, frame, data: await row(10 * n + frame) }))),
    });
    return timeLapses;
  }

  it('deletes first what isn’t put anew, and then does all of it', async () => {
    const timeLapses = await stored(), state = fill();
    // A record at half its size: its first picture, and all others in one row.
    expect(await timeLapses.write({ header: headerOf('a', 2, [1, 2]), from: 1, cut: [{ n: 1, frame: 0 }, { n: 2, frame: 1 }], add: [{ n: 1, frame: 0, data: await row(90) }, { n: 1, frame: 1, data: await row(91, 92) }] })).toBe(true);
    expect(state.deleted).toEqual([['a', 1, 2], ['a', 2, 1]]);
    expect(await timeLapses.header('a')).toMatchObject({ revision: 2 });
    expect([await times(await timeLapses.record('a', 1)), await times(await timeLapses.record('a', 2))]).toEqual([[[90], [91, 92]], [[20]]]);
  });

  it('fails where there is nothing to delete, and leaves everything', async () => {
    const timeLapses = await stored();
    fill();
    await expect(timeLapses.write({ header: headerOf('a', 2), from: 1, cut: [], add: [{ n: 2, frame: 2, data: await row(1) }] })).rejects.toThrow(StorageQuotaError);
    await expect(timeLapses.write({ header: headerOf('a', 2), from: 1, cut: [{ n: 1, frame: 2 }], add: [{ n: 1, frame: 2, data: await row(1) }] })).rejects.toThrow(StorageQuotaError);
    expect([(await timeLapses.header('a'))!.revision, await times(await timeLapses.record('a', 1))]).toEqual([1, [[10], [11], [12]]]);
  });

  it('deletes nothing of a recording that another tab wrote meanwhile', async () => {
    const timeLapses = await stored(), { transaction } = IDBDatabase.prototype;
    const cut = { header: headerOf('a', 2, [1]), from: 1, cut: [{ n: 1, frame: 1 }], add: [{ n: 3, frame: 0, data: await row(1) }] };
    fill();
    let writes = 0;
    vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (this: IDBDatabase, stores, mode) {
      // The other's is between the one that fails and the one that only deletes.
      if (mode === 'readwrite' && ++writes === 2) {
        const { put } = IDBObjectStore.prototype as unknown as { put: ReturnType<typeof vi.fn> }, other = transaction.call(this, stores, mode);
        const full = put.getMockImplementation()!;
        put.mockRestore();
        other.objectStore('time-lapses').put(headerOf('a', 9, [1, 2]));
        vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(full as IDBObjectStore['put']);
      }
      return transaction.call(this, stores, mode);
    });
    expect(await timeLapses.write(cut)).toBe(false);
    expect([(await timeLapses.header('a'))!.revision, await times(await timeLapses.record('a', 1))]).toEqual([9, [[10], [11], [12]]]);
  });
});
