import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrushLibrary } from '../src/engine/brush-library.ts';
import { clearCustomTexturePatterns, getTexturePattern } from '../src/engine/brush-texture.ts';
import { clearTipMasks, getTipMask } from '../src/engine/tip-images.ts';
import { StorageQuotaError } from '../src/storage/errors.ts';
import { IndexedDBBackend } from '../src/storage/indexeddb/index.ts';
import { MemoryBackend } from '../src/storage/memory/index.ts';
import { ProjectService } from '../src/storage/project-service.ts';
import type { BlobRef, StorageBackend } from '../src/storage/types.ts';
import { addProject, HeldBlobs, mapBlobRefs, noBrushes, storedContents, withoutUnnamed, type ProjectContents } from '../src/utils/project-contents.ts';
import type { PixelLayer } from '../src/types.ts';
import { deserializeLayers } from '../src/utils/storage-serialization.ts';
import { contentsOf, everything, expectSame, ownBrush, PATTERN_ID, pixels, TIP_ID } from './contents.ts';
import { installStreams, readBlob } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';

// A whole project into storage and out of it again, and nothing of one that
// can't be stored whole.

beforeEach(() => {
  installStreams();
  installPixelCanvas();
});
afterEach(() => {
  clearTipMasks();
  clearCustomTexturePatterns();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A part of a file on the person's disk, which can be read until that is saved over or deleted. */
class PartOfFile extends Blob {
  static isGone = false;
  constructor(private _blob: Blob) {
    super([], { type: _blob.type });
  }
  override get size() {
    return this._blob.size;
  }
  override arrayBuffer() {
    return PartOfFile.isGone ? Promise.reject(new DOMException('gone', 'NotFoundError')) : this._blob.arrayBuffer();
  }
  override slice(...range: Parameters<Blob['slice']>) {
    return new PartOfFile(this._blob.slice(...range));
  }
}

/** A backend that a host may have made before there was `addProject`. */
class OlderBackend extends MemoryBackend {
  override addProject = undefined as never;
}
const backends: [string, () => StorageBackend][] = [
  ['IndexedDB', () => new IndexedDBBackend({ dbName: `add-${Math.random()}` })],
  ['memory', () => new MemoryBackend()],
  ['a backend of a host', () => new OlderBackend()],
];
async function started(make: () => StorageBackend) {
  const backend = make();
  await backend.init();
  return backend;
}

/** All that a backend has, by reading it bare. */
async function held(backend: StorageBackend) {
  if (!(backend instanceof IndexedDBBackend)) {
    const { blobs, projects, state, stamps } = backend as any;
    return [blobs._blobs.size, projects._projects.size, state._states.size, stamps._stamps.size];
  }
  const db: IDBDatabase = (backend as any)._db;
  return Promise.all(['blobs', 'projects', 'project-state', 'project-stamps'].map(store => new Promise<number>((resolve, reject) => {
    const count = db.transaction(store).objectStore(store).count();
    count.onsuccess = () => resolve(count.result);
    count.onerror = () => reject(count.error);
  })));
}
const NOTHING = [0, 0, 0, 0];

describe.each(backends)('a project into %s', (what, make) => {
  it('is there as it was, without its brush, and can be deleted whole', async () => {
    const backend = await started(make), contents = await everything();
    const project = await addProject(backend, contents);
    const brushless = withoutUnnamed({ ...contents, brushes: { tips: [], patterns: [], presets: [] } });
    const out = await storedContents(backend, project.id);
    // (The database of these tests keeps no blob's bytes.)
    if (what !== 'IndexedDB') await expectSame(out, brushless);
    else expect(mapBlobRefs(out, () => 'blob')).toEqual(mapBlobRefs(brushless, () => 'blob'));
    // The names are its own, as it may be stored beside the other.
    expect([...out.blobs.keys()].some(ref => contents.blobs.has(ref))).toBe(false);
    // No blob that nothing names: stamps share none with the drawing.
    expect(await held(backend)).toEqual([brushless.blobs.size, 1, 1, 20]);
    expect(await backend.state.get(project.id)).toMatchObject({ projectId: project.id, historyIndex: -1, historyKeys: [] });
    expect(await backend.history.getEntries(project.id)).toEqual([]);
    expect(await backend.projects.list()).toEqual([project]);
    if (what !== 'a backend of a host') expect(project).toMatchObject({ ...contents.meta });
    else expect(project).toMatchObject({ name: 'Dragon' });
    await new ProjectService(backend).deleteProject(project.id);
    await vi.waitFor(async () => expect(await held(backend)).toEqual(NOTHING));
  });

  it('gets another id where there is one of that, and the date of now without one', async () => {
    const backend = await started(make), before = Date.now();
    const [a, b] = [await addProject(backend, await everything()), await addProject(backend, await everything())];
    expect(a.id).not.toBe(b.id);
    if (what !== 'a backend of a host') expect(a.id).toBe('dragon');
    const contents = await everything();
    const c = await addProject(backend, { ...contents, meta: { name: 'C' } });
    expect(c.createdAt).toBeGreaterThanOrEqual(before);
    expect((await backend.projects.list({ orderBy: 'updatedAt', direction: 'desc' }))[0].id).toBe(c.id);
  });

  it('isn\u2019t there where it is called off before it begins', async () => {
    const backend = await started(make), stop = new AbortController();
    stop.abort();
    await expect(addProject(backend, await everything(), stop.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(await held(backend)).toEqual(NOTHING);
  });
});

// What is in memory keeps a blob as it is given, and a host saves over the very file that it opened.
describe.each(backends.slice(1))('what came from a file, in %s', (_what, make) => {
  afterEach(() => { PartOfFile.isGone = false; });

  it('is all there when the file is not any more', async () => {
    const backend = await started(make), contents = await everything();
    const blobs = new Map([...contents.blobs].map(([ref, blob]) => [ref, new PartOfFile(blob)]));
    const { id } = await addProject(backend, { ...contents, blobs });
    const stamp = await new ProjectService(backend).addStamp(id, new PartOfFile(new Blob(['a stamp'], { type: 'image/png' })));
    PartOfFile.isGone = true;
    const kept = await backend.blobs.get(stamp.blobRef);
    expect([kept.type, new TextDecoder().decode(await readBlob(kept))]).toEqual(['image/png', 'a stamp']);
    await backend.stamps.delete(stamp.id);
    const out = await storedContents(backend, id);
    expect(out.stamps.length).toBeGreaterThan(0);
    // (The oldest stamp made room for that one.)
    const { stamps, ...rest } = withoutUnnamed({ ...contents, brushes: noBrushes() });
    await expectSame(out, withoutUnnamed({ ...rest, stamps: stamps.slice(0, out.stamps.length) }));
  });

  it('leaves nothing where the file goes meanwhile', async () => {
    const backend = await started(make), contents = await everything(), blobs = new Map([...contents.blobs].map(([ref, blob]) => [ref, new PartOfFile(blob)]));
    const last = [...blobs.values()].at(-1)!;
    vi.spyOn(last, 'arrayBuffer').mockRejectedValue(new DOMException('gone', 'NotFoundError'));
    await expect(addProject(backend, { ...contents, blobs })).rejects.toMatchObject({ name: 'NotFoundError' });
    expect(await held(backend)).toEqual(NOTHING);
  });
});

describe('a project that can\u2019t be stored whole', () => {
  it.each([1, 2, 9, 60])('leaves nothing in IndexedDB where there is no room for its blob %i', async nth => {
    const backend = await started(backends[0][1]), contents = await everything(), add = IDBObjectStore.prototype.add;
    let n = 0;
    vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['add']>) {
      if (this.name === 'blobs' && ++n === nth) throw new DOMException('full', 'QuotaExceededError');
      return add.apply(this, args);
    });
    await expect(addProject(backend, contents)).rejects.toBeInstanceOf(StorageQuotaError);
    expect(await held(backend)).toEqual(NOTHING);
  });

  it('leaves nothing where the transaction is ended after all of it was taken, as browsers do without room', async () => {
    const backend = await started(backends[0][1]), add = IDBObjectStore.prototype.add;
    vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['add']>) {
      const request = add.apply(this, args);
      if (this.name === 'project-stamps') request.addEventListener('success', () => this.transaction.abort());
      return request;
    });
    await expect(addProject(backend, await everything())).rejects.toThrow();
    expect(await held(backend)).toEqual(NOTHING);
  });

  it('leaves nothing where it is called off in the middle', async () => {
    const backend = await started(backends[0][1]), stop = new AbortController(), add = IDBObjectStore.prototype.add;
    vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['add']>) {
      const request = add.apply(this, args);
      if (this.name === 'projects') request.addEventListener('success', () => stop.abort());
      return request;
    });
    await expect(addProject(backend, await everything(), stop.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(await held(backend)).toEqual(NOTHING);
  });

  it.each<[string, (backend: any) => [object, string]]>([
    ['a blob', b => [b.blobs, 'put']], ['the project', b => [b.projects, 'create']], ['the state', b => [b.state, 'save']], ['a stamp', b => [b.stamps, 'add']],
  ])('is taken back step by step where a host\u2019s backend fails at %s', async (_what, which) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const backend = await started(backends[2][1]), [store, name] = which(backend), method = (store as any)[name].bind(store);
    for (const nth of name === 'put' || name === 'add' ? [1, 7, 20] : [1]) {
      let n = 0;
      const spy = vi.spyOn(store as any, name).mockImplementation(async (...args: unknown[]) => {
        if (++n === nth) throw new StorageQuotaError('full');
        return method(...args);
      });
      await expect(addProject(backend, await everything())).rejects.toBeInstanceOf(StorageQuotaError);
      expect(await held(backend)).toEqual(NOTHING);
      spy.mockRestore();
    }
  });

  it.each(['blobs', 'stamps'])('is taken back where it is called off while a host\u2019s backend takes its %s', async store => {
    const backend = await started(backends[2][1]) as any, stop = new AbortController(), name = store === 'blobs' ? 'put' : 'add';
    const method = backend[store][name].bind(backend[store]);
    vi.spyOn(backend[store], name).mockImplementation(async (...args: unknown[]) => {
      stop.abort();
      return method(...args);
    });
    await expect(addProject(backend, await everything(), stop.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(await held(backend)).toEqual(NOTHING);
  });

  it('takes blobs in one go where a host\u2019s backend can', async () => {
    const backend = await started(backends[2][1]), contents = await everything(), made: BlobRef[] = [];
    backend.blobs.putMany = vi.fn(async blobs => {
      for (const blob of blobs) made.push(await backend.blobs.put(blob));
      return made;
    });
    const project = await addProject(backend, contents);
    expect(backend.blobs.putMany).toHaveBeenCalledTimes(1);
    const out = await storedContents(backend, project.id);
    expect(out.blobs.size).toBe(withoutUnnamed({ ...contents, brushes: { tips: [], patterns: [], presets: [] } }).blobs.size);
  });
});

describe('a stored project of which blobs are gone', () => {
  it('has those of the drawing without a byte, and does without the others', async () => {
    const backend = await started(backends[1][1]), contents = await everything(), { id } = await addProject(backend, contents);
    const record = (await backend.state.get(id))!, stamps = await backend.stamps.list(id);
    await backend.blobs.deleteMany([record.layers[0].imageBlobRef!, stamps[3].blobRef, (await backend.projects.get(id))!.thumbnailRef!]);
    const out = await storedContents(backend, id);
    expect(out.blobs.get(out.state.layers[0].imageBlobRef!)!.size).toBe(0);
    expect([out.stamps.length, out.thumbnailRef]).toEqual([19, null]);
    expect([...out.blobs.values()].filter(blob => blob.size === 0)).toHaveLength(1);
  });

  it('has the white page that opening one shows which was made and never drawn on', async () => {
    const backend = await started(backends[1][1]), { id } = await backend.projects.create({ name: 'New', thumbnailRef: null });
    const { meta, state, blobs } = await storedContents(backend, id);
    expect(meta).toMatchObject({ id, name: 'New' });
    expect(state).toMatchObject({ canvasWidth: 800, canvasHeight: 600, layers: [{ name: 'Layer 1', visible: true }] });
    expect([...blobs.keys()]).toEqual([state.layers[0].imageBlobRef]);
    const { layers } = await deserializeLayers(state.layers, 800, 600, { get: async (ref: BlobRef) => blobs.get(ref)! } as never, { strict: true });
    expect((layers[0] as PixelLayer).canvas.width).toBe(800);
    expect(await addProject(backend, { meta, state, blobs, stamps: [], thumbnailRef: null, brushes: noBrushes(), timeLapse: null })).toMatchObject({ name: 'New' });
  });

  it('fails where it, or its storage, can\u2019t be read', async () => {
    const backend = await started(backends[1][1]), { id } = await addProject(backend, await everything());
    await expect(storedContents(backend, 'other')).rejects.toMatchObject({ name: 'StorageNotFoundError' });
    vi.spyOn(backend.blobs, 'get').mockRejectedValue(new DOMException('gone', 'NotReadableError'));
    await expect(storedContents(backend, id)).rejects.toThrow('gone');
  });
});

describe('the brush of a project', () => {
  async function library(backend = new MemoryBackend()) {
    const library = new BrushLibrary(backend.brushes);
    await library.load();
    return library;
  }
  const lists = ({ tips, presets }: BrushLibrary) => [tips.length, presets.length];

  it('goes into a library once, ready to paint with, and out again as it was', async () => {
    const contents = await everything(), backend = new MemoryBackend(), into = await library(backend);
    expect(await into.addMissing(contents.brushes, contents.blobs)).toHaveLength(1);
    expect(await into.addMissing(contents.brushes, contents.blobs)).toEqual([]);
    expect(lists(into)).toEqual([1, 1]);
    expect(into.tips[0]).toMatchObject({ id: TIP_ID, name: 'Leaf', width: 300, height: 20, thumb: { width: 48 } });
    expect([getTipMask(TIP_ID)?.alpha[5], getTexturePattern(PATTERN_ID)?.data[7]]).toEqual([185, 3]);
    // Stored, too: the next page has it.
    clearTipMasks();
    clearCustomTexturePatterns();
    const next = await library(backend);
    expect(await next.ensureTip(TIP_ID)).toBe(true);
    const project = await addProject(backend, contents), out = await storedContents(backend, project.id, next);
    // Another mask each time, of the same coverage.
    for (const mask of [out.brushes.tips[0].mask, out.brushes.patterns[0].heights]) expect(mask.id).toHaveLength(36);
    out.brushes.tips[0].mask.id = contents.brushes.tips[0].mask.id;
    out.brushes.patterns[0].heights.id = contents.brushes.patterns[0].heights.id;
    await expectSame(out, contents);
  });

  it('brings only what is missing', async () => {
    const contents = await everything(), into = await library(), { brushes, blobs } = contents;
    await into.addMissing({ ...brushes, patterns: [], presets: [] }, blobs);
    expect(lists(into)).toEqual([1, 0]);
    // The pattern is missing still, so the preset comes along.
    const [preset] = await into.addMissing(brushes, blobs);
    expect(preset.id).toBe('leaf');
    expect(lists(into)).toEqual([1, 1]);
    // Another brush under the same id is no reason to lose either.
    const other = { ...brushes, patterns: [{ ...brushes.patterns[0], id: 'q' }] };
    expect((await into.addMissing(other, blobs))[0].id).not.toBe('leaf');
    expect(lists(into)).toEqual([1, 2]);
  });

  it('adds nothing where the store can\u2019t', async () => {
    const { brushes, blobs } = await everything(), backend = new MemoryBackend(), into = await library(backend);
    vi.spyOn(backend.brushes, 'putBatch').mockRejectedValue(new StorageQuotaError('full'));
    await expect(into.addMissing(brushes, blobs)).rejects.toThrow('full');
    expect([lists(into), getTipMask(TIP_ID), getTexturePattern(PATTERN_ID)]).toEqual([[0, 0], null, null]);
  });

  /** A project whose brush is the one in the library, changed. */
  async function withTools(edit: (contents: ProjectContents) => void) {
    const contents = await everything(), backend = new MemoryBackend(), own = await library(backend);
    await own.addMissing(contents.brushes, contents.blobs);
    edit(contents);
    const { id } = await addProject(backend, contents);
    return { own, backend, out: () => storedContents(backend, id, own) };
  }

  it('goes along under its own name where it is the active preset with another tip or pattern now', async () => {
    const { out } = await withTools(({ state }) => {
      state.toolSettings.texture = { ...state.toolSettings.texture!, pattern: 'paper' };
    });
    const { brushes: { tips, patterns, presets } } = await out();
    expect([tips.length, patterns.length]).toEqual([1, 0]);
    expect(presets).toMatchObject([{ name: 'Leaf', tipId: TIP_ID, descriptor: { texture: { pattern: 'paper' } } }]);
    expect(presets[0].id).not.toBe('leaf');
  });

  it('is none where it has neither a sampled tip nor a pattern of its own, or the library lacks it', async () => {
    const plain = await withTools(({ state }) => { state.toolSettings = { ...contentsOf([], new HeldBlobs()).state.toolSettings }; });
    expect((await plain.out()).brushes).toEqual({ tips: [], patterns: [], presets: [] });
    const gone = await withTools(() => {});
    await gone.own.removeTip(TIP_ID);
    expect((await gone.out()).brushes).toEqual({ tips: [], patterns: [], presets: [] });
  });

  it('does without a tip that can\u2019t be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { backend, out } = await withTools(() => {});
    clearTipMasks();
    vi.spyOn(backend.brushes, 'getMask').mockRejectedValue(new Error('no'));
    expect((await out()).brushes).toMatchObject({ tips: [], patterns: [{ id: PATTERN_ID }] });
  });

  it('has its coverage in a blob as any mask has', async () => {
    const blobs = new HeldBlobs(), { tips } = await ownBrush(blobs);
    const head = new DataView(await readBlob(await blobs.get(tips[0].mask.blobRef!)));
    expect(head.getUint32(0)).toBe(0x4b54434d);
    expect((await pixels('a', blobs)).imageBlobRef).toBeDefined();
  });
});
