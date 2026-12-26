import { afterEach, describe, expect, it, vi } from 'vitest';
import { DrawingApp } from '../src/components/drawing-app.ts';
import { IndexedDBBackend } from '../src/storage/indexeddb/indexeddb-backend.ts';
import type { HistoryEntry } from '../src/types.ts';
import { makeAppCanvasStub, makeLayer, makeState } from './helpers.ts';

function patch(n: number): HistoryEntry {
  return { type: 'patch', layerId: 'l1', x: n, y: 0, before: new ImageData(1, 1), after: new ImageData(1, 1) };
}

/** An app on `backend` (not attached to a document) whose canvas holds `history`. */
function appOn(backend: IndexedDBBackend, history: HistoryEntry[], index: number, layerId = 'l1') {
  const app = new DrawingApp();
  (app as any)._state = makeState({
    layers: [makeLayer(20, 20, { id: layerId })], activeLayerId: layerId, documentWidth: 20, documentHeight: 20,
  });
  (app as any)._backend = backend;
  const canvas = makeAppCanvasStub({
    getHistory: vi.fn(() => [...history]),
    getHistoryIndex: vi.fn(() => index),
    setViewport: vi.fn(),
  });
  Object.defineProperty(app, 'canvas', { configurable: true, value: canvas });
  Object.defineProperty(app, 'updateComplete', { configurable: true, get: () => Promise.resolve(true) });
  return { app, canvas };
}

const versionOf = async (name: string) => (await indexedDB.databases()).find(d => d.name === name)?.version;

describe('IndexedDB upgrade to the current format', () => {
  const backends: IndexedDBBackend[] = [];
  afterEach(async () => {
    vi.restoreAllMocks();
    for (const b of backends.splice(0)) await b.dispose();
  });

  it.each([4, 8, 9, 10, 11])('opens a v%i database with projects in it and loads them at the current version', async version => {
    const name = 'upgrade-v' + version + '-' + Math.random();
    // Simulate the open call of the older build for the fixture only.
    const open = indexedDB.open.bind(indexedDB);
    vi.spyOn(indexedDB, 'open').mockImplementationOnce(db => open(db, version));
    const { createObjectStore } = IDBDatabase.prototype;
    const stores = vi.spyOn(IDBDatabase.prototype, 'createObjectStore').mockImplementation(function (this: IDBDatabase, store, options) {
      return store.startsWith('time-lapse') ? null! : createObjectStore.call(this, store, options);
    });
    const old = new IndexedDBBackend({ dbName: name });
    backends.push(old);
    await old.init();
    stores.mockRestore();
    const project = await old.projects.create({ name: 'Old', thumbnailRef: null });
    const { app: oldApp } = appOn(old, [patch(1), patch(2), patch(3)], 1);
    (oldApp as any)._currentProject = project;
    (oldApp as any)._dirty = true;
    (oldApp as any)._dirtyVersion++;
    (oldApp as any)._contentVersion++;
    await (oldApp as any)._save(true);
    await old.dispose();
    expect(await versionOf(name)).toBe(version);

    // An embedded host can still be supplying the previous version.
    const current = new IndexedDBBackend({ dbName: name, version: 10 });
    backends.push(current);
    await current.init();
    expect(await versionOf(name)).toBe(12);
    expect((await current.projects.list()).map(p => p.name)).toEqual(['Old']);
    expect([await current.timeLapses.headers(), await current.timeLapses.record(project.id, 0)]).toEqual([[], null]);

    const { app, canvas } = appOn(current, [], -1, 'fresh');
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    await (app as any)._loadProject(project.id);
    expect(errors.mock.calls).toEqual([]);
    expect((app as any)._state.layers.map((l: { id: string }) => l.id)).toEqual(['l1']);
    const [entries, index] = (canvas.setHistory as ReturnType<typeof vi.fn>).mock.calls.at(-1)!;
    expect((entries as HistoryEntry[]).map(e => (e as { x: number }).x)).toEqual([1, 2, 3]);
    expect(index).toBe(1);
    expect((app as any)._historyNeedsRewrite).toBe(false);
  });

  it('an older build refuses the upgraded database instead of starting a stray project in it', async () => {
    const name = `upgrade-refuse-${Math.random()}`;
    const current = new IndexedDBBackend({ dbName: name });
    backends.push(current);
    await current.init();
    await current.projects.create({ name: 'New', thumbnailRef: null });
    await current.dispose();

    // v5 cannot read alpha-lock history, v8 cannot replay sparse layer
    // overlays, v9 would drop a selection step with everything older, and v11
    // would draw on without recording it and leave a deleted project's
    // time-lapse behind.
    for (const version of [4, 5, 6, 7, 8, 9, 10, 11]) {
      const opened = await new Promise<string>(resolve => {
        const req = indexedDB.open(name, version);
        req.onsuccess = () => { req.result.close(); resolve('opened'); };
        req.onerror = () => resolve(req.error!.name);
      });
      expect(opened).toBe('VersionError');
    }
  });
});
