import { afterEach, describe, expect, it, vi } from 'vitest';
import { DrawingApp } from '../src/components/drawing-app.ts';
import { MockBackend } from '../src/storage/testing/mock-backend.ts';
import { StorageNotFoundError } from '../src/index.ts';
import type { ProjectHistoryRecord } from '../src/storage/types.ts';
import type { HistoryEntry } from '../src/types.ts';
import { deserializeHistoryEntry, MalformedRecordError } from '../src/utils/storage-serialization.ts';
import { serializedHistoryEntryBytes } from '../src/utils/history-size.ts';
import { makeAppCanvasStub, makeLayer, makeState } from './helpers.ts';

function patch(n: number): HistoryEntry {
  return { type: 'patch', layerId: 'l1', x: n, y: 0, before: new ImageData(1, 1), after: new ImageData(1, 1) };
}

/** An app that saved entries a, b, c (x = 1, 2, 3) to a MockBackend, ready to load them back. */
async function savedApp() {
  const backend = new MockBackend();
  await backend.init();
  const project = await backend.projects.create({ name: 'P', thumbnailRef: null });
  const app = new DrawingApp();
  (app as any)._state = makeState({
    layers: [makeLayer(20, 20, { id: 'l1' })], activeLayerId: 'l1', documentWidth: 20, documentHeight: 20,
  });
  (app as any)._currentProject = project;
  (app as any)._backend = backend;
  const history = [patch(1), patch(2), patch(3)];
  const canvas = makeAppCanvasStub({
    getHistory: vi.fn(() => [...history]),
    getHistoryIndex: vi.fn(() => history.length - 1),
    setViewport: vi.fn(),
  });
  Object.defineProperty(app, 'canvas', { configurable: true, value: canvas });
  Object.defineProperty(app, 'updateComplete', { configurable: true, get: () => Promise.resolve(true) });
  (app as any)._dirty = true;
  (app as any)._dirtyVersion++;
  (app as any)._contentVersion++;
  await (app as any)._save(true);
  const records = await backend.history.getEntries(project.id);
  expect(records).toHaveLength(3);
  /** Replaces stored record `i` with `change(record.entry)`. */
  const corrupt = async (i: number, change: (entry: any) => unknown) => {
    const next = records.map((r, j) => (j === i ? { ...r, entry: change(structuredClone(r.entry)) } : r));
    await backend.history.replaceAll(project.id, next as ProjectHistoryRecord[]);
  };
  const loaded = () => {
    const calls = (canvas.setHistory as ReturnType<typeof vi.fn>).mock.calls;
    if (calls.length === 0) return null;
    const [entries, index] = calls[calls.length - 1] as [HistoryEntry[], number];
    return { xs: entries.map(e => (e as { x: number }).x), index };
  };
  vi.spyOn(console, 'error').mockImplementation(() => {});
  return { app, backend, project, records, corrupt, loaded };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('loading history with damaged records', () => {
  it('loads every entry when nothing is damaged', async () => {
    const { app, project, loaded } = await savedApp();
    await (app as any)._loadProject(project.id);
    expect(loaded()).toEqual({ xs: [1, 2, 3], index: 2 });
    expect((app as any)._historyNeedsRewrite).toBe(false);
  });

  it.each([
    ['missing before', (e: any) => { delete e.before; return e; }],
    ['missing blob ref', (e: any) => { delete e.after.blobRef; return e; }],
    ['impossible size', (e: any) => { e.before.width = 0; return e; }],
    ['unknown type', (e: any) => ({ ...e, type: 'mystery' })],
    ['not an object', () => null],
  ])('drops a record with %s and everything older, keeping the project', async (_label, change) => {
    const { app, project, corrupt, loaded } = await savedApp();
    await corrupt(1, change);
    await (app as any)._loadProject(project.id);
    expect(loaded()).toEqual({ xs: [3], index: 0 });
    expect((app as any)._currentProject.id).toBe(project.id);
    // The next save deletes just the dropped records (not a full rewrite).
    expect((app as any)._historyNeedsRewrite).toBe(false);
    expect((app as any)._planHistorySave(project.id, (app as any).canvas.getHistory().slice(2)).rewrite).toBe(false);
  });

  it('deletes only the dropped records and their blobs at the next save, keeping the rest', async () => {
    const { app, backend, project, records, corrupt } = await savedApp();
    await corrupt(1, (e) => { delete e.before; return e; });
    await (app as any)._loadProject(project.id);
    const kept = records[2];
    // The canvas now holds what was loaded: entry 3 alone.
    const [entry] = (app as any).canvas.setHistory.mock.calls.at(-1)[0];
    (app as any).canvas.getHistory = vi.fn(() => [entry]);
    (app as any).canvas.getHistoryIndex = vi.fn(() => 0);
    const replaceAll = vi.spyOn(backend.history, 'replaceAll');
    const updateEntries = vi.spyOn(backend.history, 'updateEntries');
    const deleteMany = vi.spyOn(backend.blobs, 'deleteMany');
    (app as any)._dirty = true;
    (app as any)._dirtyVersion++;
    await (app as any)._save(true);

    expect(replaceAll).not.toHaveBeenCalled();
    expect(updateEntries).toHaveBeenCalledWith(project.id, [records[0].index, records[1].index], []);
    expect(await backend.history.getEntries(project.id)).toEqual([kept]);
    const freed = deleteMany.mock.calls.flatMap(([refs]) => refs);
    expect(freed).toContain((records[0].entry as any).before.blobRef);
    expect(freed).toContain((records[1].entry as any).after.blobRef);
    expect(freed).not.toContain((kept.entry as any).after.blobRef);
  });

  it('rewrites stored history after a drop when stored indices are not distinct', async () => {
    const { app, backend, project, records, loaded } = await savedApp();
    const state = (await backend.state.get(project.id))!;
    // Over the budget: only the newest is kept. Two dropped share an index.
    await backend.history.replaceAll(project.id, [records[0], { ...records[1], index: records[0].index }, records[2]]);
    await backend.state.save({ ...state, historyIndex: 2 });
    vi.spyOn(await import('../src/utils/history-size.ts'), 'historyByteBudget').mockReturnValue(1);
    await (app as any)._loadProject(project.id);
    expect(loaded()!.xs).toEqual([3]);
    expect((app as any)._historyNeedsRewrite).toBe(true);
  });

  it('does not replay a different branch with the same record indices after an interrupted rewrite', async () => {
    const { app, backend, project, loaded, records } = await savedApp();
    await backend.history.replaceAll(project.id, records.map(r => ({ ...r, entryKey: 'other-' + r.index })));
    await (app as any)._loadProject(project.id);
    expect(loaded()).toEqual({ xs: [], index: -1 });
  });

  it('retains legacy entries without keys across incremental saves and reloads', async () => {
    const { app, backend, project, loaded, records } = await savedApp();
    const state = (await backend.state.get(project.id))!;
    await backend.state.save({ ...state, historyKeys: undefined });
    await backend.history.replaceAll(project.id, records.map(r => ({ ...r, entryKey: undefined })));
    await (app as any)._loadProject(project.id);
    expect(loaded()).toEqual({ xs: [1, 2, 3], index: 2 });
    const canvas = (app as any).canvas;
    const history = canvas.setHistory.mock.calls.at(-1)[0];
    canvas.getHistory.mockReturnValue([...history, patch(4)]);
    canvas.getHistoryIndex.mockReturnValue(3);
    (app as any)._dirty = true;
    await (app as any)._save(true);
    await (app as any)._loadProject(project.id);
    expect(loaded()).toEqual({ xs: [1, 2, 3, 4], index: 3 });
  });

  it('keeps redo that fits after skipping an oversized older undo', async () => {
    const { app, backend, project, loaded, corrupt } = await savedApp();
    const state = (await backend.state.get(project.id))!;
    await backend.state.save({ ...state, historyIndex: 1 });
    await corrupt(0, e => { e.before.width = e.after.width = 3; return e; });
    vi.spyOn(await import('../src/utils/history-size.ts'), 'historyByteBudget').mockReturnValue(16);
    await (app as any)._loadProject(project.id);
    expect(loaded()).toEqual({ xs: [2, 3], index: 0 });
  });

  it('drops a malformed redo entry and what follows it', async () => {
    const { app, backend, project, corrupt, loaded } = await savedApp();
    const state = (await backend.state.get(project.id))!;
    await backend.state.save({ ...state, historyIndex: 0 });
    await corrupt(1, (e) => { delete e.before; return e; });
    await (app as any)._loadProject(project.id);
    expect(loaded()).toEqual({ xs: [1], index: 0 });
  });

  it.each([
    ['StorageNotFoundError', () => new StorageNotFoundError('gone')],
    ['an error named StorageNotFoundError (custom backend)', () => Object.assign(new Error('gone'), { name: 'StorageNotFoundError' })],
    ['NotFoundError', () => new DOMException('gone', 'NotFoundError')],
  ])('drops an entry whose blob is missing (%s)', async (_label, makeErr) => {
    const { app, backend, project, records, loaded } = await savedApp();
    const ref = (records[1].entry as { before: { blobRef: string } }).before.blobRef;
    const get = backend.blobs.get.bind(backend.blobs);
    vi.spyOn(backend.blobs, 'get').mockImplementation(async (r) => {
      if (r === ref) throw makeErr();
      return get(r);
    });
    await (app as any)._loadProject(project.id);
    expect(loaded()).toEqual({ xs: [3], index: 0 });
    expect((app as any)._currentProject.id).toBe(project.id);
  });

  it.each([
    ['a transient read failure', () => Object.assign(new Error('busy'), { name: 'StorageNetworkError' })],
    ['a TypeError (e.g. no 2D context for the pixels)', () => new TypeError("Cannot read properties of null (reading 'putImageData')")],
  ])('fails the load on %s, leaving stored history untouched', async (_label, makeErr) => {
    const { app, backend, project, records, loaded } = await savedApp();
    const ref = (records[1].entry as { before: { blobRef: string } }).before.blobRef;
    const get = backend.blobs.get.bind(backend.blobs);
    vi.spyOn(backend.blobs, 'get').mockImplementation(async (r) => {
      if (r === ref) throw makeErr();
      return get(r);
    });
    await (app as any)._loadProject(project.id);
    // A blank document, not the stored history.
    expect(loaded()?.xs ?? []).toEqual([]);
    // Work carries on in a new project; the failed one is never saved over.
    expect((app as any)._currentProject.id).not.toBe(project.id);
    expect(await backend.history.getEntries(project.id)).toEqual(records);
  });

  it('stays with a project that there isn\u2019t the memory for (RangeError), leaving stored history untouched', async () => {
    const { app, backend, project, records, loaded } = await savedApp();
    const projects = await backend.projects.list();
    const ref = (records[1].entry as { before: { blobRef: string } }).before.blobRef;
    const get = backend.blobs.get.bind(backend.blobs);
    const failing = vi.spyOn(backend.blobs, 'get').mockImplementation(async (r) => {
      if (r === ref) throw new RangeError('Array buffer allocation failed');
      return get(r);
    });
    const open = () => (app as any)._enterProject(project, () => (app as any)._loadProject(project.id), true);
    await open();
    // Not a blank one in its place, which would be saved over it.
    expect((app as any)._currentProject.id).toBe(project.id);
    expect((app as any)._readOnly).toBe(true);
    expect(loaded()?.xs ?? []).toEqual([]);
    (app as any)._markDirty();
    await (app as any)._flushPendingSaveAndWait();
    expect(await backend.history.getEntries(project.id)).toEqual(records);
    expect(await backend.projects.list()).toEqual(projects);

    failing.mockRestore();
    await open();
    expect((app as any)._readOnly).toBe(false);
    expect(loaded()).toEqual({ xs: [1, 2, 3], index: 2 });
  });
});

describe('malformed record checks', () => {
  const blobs = { get: vi.fn(async () => { throw new Error('should not be read'); }) } as any;

  it('reports a malformed record before reading any blob', async () => {
    await expect(deserializeHistoryEntry({ type: 'crop', beforeLayers: [], afterLayers: 'x' } as any, blobs))
      .rejects.toBeInstanceOf(MalformedRecordError);
    await expect(deserializeHistoryEntry({ type: 'add-layer', layer: { id: 'a' }, index: 0 } as any, blobs))
      .rejects.toBeInstanceOf(MalformedRecordError);
    expect(blobs.get).not.toHaveBeenCalled();
  });

  it('drops a partial merge whose replacement would lose an untouched layer', async () => {
    const pixel = { width: 1, height: 1, blobRef: 'ref' };
    const layer = { id: 'base', imageData: pixel };
    const entry = { type: 'merge', previousActiveLayerId: 'base', afterActiveLayerId: 'base',
      beforeLayers: [layer], afterLayers: [layer], beforeOrder: ['base', 'keep'], afterOrder: ['base'] };
    await expect(deserializeHistoryEntry(entry as any, blobs)).rejects.toBeInstanceOf(MalformedRecordError);
    expect(blobs.get).not.toHaveBeenCalled();
  });

  it('passes entries without pixels through', async () => {
    const entry = { type: 'rename', layerId: 'l', before: 'a', after: 'b' } as any;
    await expect(deserializeHistoryEntry(entry, blobs)).resolves.toEqual(entry);
  });

  it('counts a malformed record as 0 bytes for the load budget instead of throwing', () => {
    expect(serializedHistoryEntryBytes({ type: 'patch' } as any)).toBe(0);
    expect(serializedHistoryEntryBytes(null as any)).toBe(0);
  });
});

describe('saving after a malformed record was dropped', () => {
  it('saves without an error and reclaims the dropped entries\' blobs', async () => {
    const { app, backend, project, records, corrupt } = await savedApp();
    // Track what load hands the canvas so the next save writes it.
    let history: HistoryEntry[] = [];
    let index = -1;
    const canvas = (app as any).canvas;
    canvas.getHistory.mockImplementation(() => [...history]);
    canvas.getHistoryIndex.mockImplementation(() => index);
    canvas.setHistory.mockImplementation((h: HistoryEntry[], i: number) => { history = h; index = i; });
    const refsOf = (e: any) => [e.before?.blobRef, e.after?.blobRef].filter(Boolean) as string[];
    // The corrupted record loses its `before` ref, so only what it still names can be reclaimed.
    const droppedRefs = [...refsOf(records[0].entry), (records[1].entry as any).after.blobRef];
    await corrupt(1, (e) => { delete e.before; return e; });
    await (app as any)._loadProject(project.id);
    expect(history).toHaveLength(1);
    // Only the dropped records are deleted at the next save (no full rewrite).
    expect((app as any)._historyNeedsRewrite).toBe(false);

    (app as any)._dirty = true;
    (app as any)._dirtyVersion++;
    (app as any)._contentVersion++;
    await (app as any)._save(true);
    expect((app as any)._saveError).toBe(false);
    expect((app as any)._dirty).toBe(false);
    expect(await backend.history.getEntries(project.id)).toHaveLength(1);
    await new Promise(r => setTimeout(r, 0));
    for (const ref of droppedRefs) {
      await expect(backend.blobs.get(ref as any)).rejects.toThrow();
    }
    // What the stored history now names survives.
    const stored = await backend.history.getEntries(project.id);
    for (const ref of refsOf(stored[0].entry)) {
      await expect(backend.blobs.get(ref as any)).resolves.toBeInstanceOf(Blob);
    }
  });

  it('deletes a project with a malformed stored record', async () => {
    const { backend, project, records, corrupt } = await savedApp();
    await corrupt(1, (e) => { delete e.before; e.layer = null; e.beforeLayers = 5; return e; });
    await corrupt(0, () => null);
    const { ProjectService } = await import('../src/storage/project-service.ts');
    await new ProjectService(backend).deleteProject(project.id);
    expect(await backend.projects.get(project.id)).toBeNull();
    await new Promise(r => setTimeout(r, 0));
    const ref = (records[2].entry as any).before.blobRef;
    await expect(backend.blobs.get(ref)).rejects.toThrow();
  });
});
