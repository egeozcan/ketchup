import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { restoreBackup } from '../src/files/backup.ts';
import { checkContents, describeParts, whatIsLost, withoutParts } from '../src/files/check-contents.ts';
import { openKetchupFile, readKetchupFile, writeBackup, writeKetchupFile, type KetchupBackup } from '../src/files/ketchup-file.ts';
import { StorageClosedError, StorageQuotaError } from '../src/storage/errors.ts';
import { IndexedDBBackend } from '../src/storage/indexeddb/index.ts';
import { MemoryBackend } from '../src/storage/memory/index.ts';
import type { SerializedLayer, StorageBackend } from '../src/storage/types.ts';
import type { FilmSource } from '../src/time-lapse/film.ts';
import { bytesOf } from '../src/time-lapse/frame.ts';
import { HeldBlobs, addProject, addProjectIfRoom, noBrushes, storedContents, withoutRecording, type ProjectContents } from '../src/utils/project-contents.ts';
import { contentsOf, everything, expectSame, recordedAs } from './contents.ts';
import { put, takeApart, type Json } from './file-parts.ts';
import { installStreams, readBlob } from './helpers.ts';
import { crc32, installPictures, png } from './pictures.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { stored } from './time-lapse-editor.ts';
import { Recording, pathAlong, type Colour } from './time-lapse-recording.ts';

// Recordings in Ketchup files and backups: that they are only there when asked
// for, come out as they went in, and are believed in nothing.

beforeEach(() => {
  installStreams();
  installPixelCanvas();
  installPictures();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const allOf = async (file: Blob) => new Uint8Array(await readBlob(file));

/** A project whose file has nothing that could be packed otherwise by another browser. */
async function plain(): Promise<ProjectContents> {
  const blobs = new HeldBlobs(), rect = { x: 3, y: 2, w: 9, h: 5 };
  const layers: SerializedLayer[] = [
    { id: 'paper', name: 'Paper', visible: true, opacity: 1, blendMode: 'normal', alphaLocked: false, imageBlobRef: await blobs.put(png(20, 10)) },
    { id: 'ink', name: 'Ink', visible: true, opacity: 0.5, blendMode: 'multiply', alphaLocked: true, imageBlobRef: await blobs.put(png(20, 10, [0, 0, 90, 80])) },
  ];
  const contents = contentsOf(layers, blobs, 20, 10);
  return {
    ...contents, state: { ...contents.state, toolSettings: { strokeColor: '#123456' } as never, selection: { id: 'chosen', width: 20, height: 10, bytes: 0, rect } },
    stamps: [{ blobRef: await blobs.put(png(4, 4)), createdAt: 1_650_000_000_000 }], thumbnailRef: await blobs.put(png(8, 4)),
  };
}

const WHITE: Colour = [255, 255, 255, 255], RED: Colour = [200, 30, 20, 255];

/** A page of 20 × 16 that is painted on, switched off and on, and made a third wider: 3 records of 5, 3 and 2 frames. */
async function recording() {
  const made = new Recording();
  await made.begin('start', 20, 16, () => WHITE);
  for (let i = 0; i < 4; i++) {
    await made.frame({ x: 0, y: 4 * i, w: 20, h: 3 }, (x, _y, was) => (x > i ? RED : was), { strokes: [pathAlong([[0, 4 * i + 1], [20, 4 * i + 1]], 1)], ms: 400 + i });
  }
  await made.begin('on');
  for (let i = 0; i < 2; i++) await made.frame({ x: i, y: 0, w: 5, h: 16 }, () => [i, 200, 9, 255]);
  await made.begin('page', 27, 16, () => [9, 9, 9, 255]);
  await made.frame({ x: 20, y: 3, w: 7, h: 7 }, () => RED);
  return made;
}
/** All that there is of a recording by what it shows. */
const pictures = (made: Recording) => [...made.pictures.values()].map(data => crc32(new Uint8Array(data.buffer)));
const played = async (backend: StorageBackend, id: string) => (await stored(backend, id)).map(({ data }) => crc32(new Uint8Array(data.buffer)));

const recorded = async (contents?: ProjectContents, made?: FilmSource) => recordedAs(contents ?? await plain(), made ?? await recording());
const backends: [string, () => StorageBackend][] = [
  ['IndexedDB', () => new IndexedDBBackend({ dbName: `recorded-${Math.random()}` })],
  ['memory', () => new MemoryBackend()],
  ['a backend of a host', () => Object.assign(new MemoryBackend(), { addProject: undefined }) as StorageBackend],
];
async function started(make: () => StorageBackend = backends[1][1]) {
  const backend = make();
  await backend.init();
  return backend;
}

describe('a file that was asked for without the time-lapse', () => {
  it('is byte for byte what it was before there were any', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_766_000_000_000);
    const project = await plain(), library = { brushes: noBrushes(), blobs: new Map(), unread: [] };
    const files = [await writeKetchupFile(project), (await writeBackup([project], library)).file];
    const sums = await Promise.all(files.map(async file => [file.size, crc32(await allOf(file)).toString(16)]));
    expect(sums).toMatchInlineSnapshot(`
      [
        [
          2949,
          "9f290cf",
        ],
        [
          2948,
          "7f37debb",
        ],
      ]
    `);
  });

  it('is the same of a project that has one, and says nothing of it', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_766_000_000_000);
    const project = await plain(), backend = await started(), { id } = await addProject(backend, await recorded(project));
    const file = await writeKetchupFile(await storedContents(backend, id)), bytes = await allOf(file);
    expect(bytes).toEqual(await allOf(await writeKetchupFile(project)));
    expect(new TextDecoder().decode(bytes)).not.toMatch(/time-?lapse/i);
  });
});

describe('a file with the time-lapse', () => {
  it('has each record as one blob beside what its head says, and a line for builds that don\u2019t know it', async () => {
    const made = await recording(), { manifest, blobs } = await takeApart(await writeKetchupFile(await recorded(undefined, made))), [project] = manifest.projects;
    expect(manifest.needs).toEqual([{ feature: 'time-lapse', says: 'the time-lapse', essential: false }]);
    expect(Object.keys(project)).toEqual(['id', 'name', 'createdAt', 'updatedAt', 'state', 'stamps', 'thumbnail', 'timeLapse']);
    expect(project.timeLapse).toEqual({ version: 1, records: made.records.map(({ n, w, h, begins, frames, bytes, ms, detail }, i) => (
      { n, w, h, begins, frames, bytes, ms, detail, blob: project.timeLapse.records[i].blob })) });
    for (const { n, blob, bytes } of project.timeLapse.records) {
      expect(manifest.blobs[blob]).toEqual([bytes, 'application/octet-stream']);
      expect(blobs[blob]).toEqual(new Uint8Array(await readBlob(new Blob(made.rows.get(n)!))));
    }
  });

  it('gives the same recording back, for the same file again', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_766_000_000_000);
    const contents = await recorded(await everything()), file = await writeKetchupFile(contents), { contents: got, unknown } = await readKetchupFile(file);
    expect([unknown, await checkContents(got)]).toEqual([[], []]);
    await expectSame(got, contents);
    expect(await takeApart(await writeKetchupFile(got))).toEqual(await takeApart(file));
  });

  it.each(backends)('plays the same pictures once it is in %s, where nothing is left of it when the project is deleted', async (what, make) => {
    const made = await recording(), backend = await started(make), { contents } = await readKetchupFile(await writeKetchupFile(await recorded(undefined, made)));
    const { id } = await addProject(backend, contents), header = (await backend.timeLapses!.header(id))!;
    expect(header).toEqual({ projectId: id, version: 1, revision: 1, bytes: made.records.reduce((sum, { bytes }) => sum + bytes, 0), records: made.records, steps: [] });
    // The first picture and all else, as whoever takes back or shortens cuts there. (The database of these tests keeps no blob's bytes.)
    const rows = (await Promise.all(made.records.map(({ n }) => backend.timeLapses!.record(id, n)))).map(found => found!.rows);
    expect(rows.map(({ length }) => length)).toEqual([2, 2, 2]);
    if (what === 'IndexedDB') return;
    expect(rows.map(([first]) => (first as Blob).size)).toEqual(made.records.map(({ n }) => (made.rows.get(n)![0] as ArrayBuffer).byteLength));
    expect(await played(backend, id)).toEqual(pictures(made));
    // Of a copy of it, too.
    const again = await addProject(backend, await storedContents(backend, id, null, { timeLapse: true }));
    expect(await played(backend, again.id)).toEqual(pictures(made));
    await backend.timeLapses!.delete(id);
    expect(await backend.timeLapses!.record(id, 1)).toBeNull();
  });

  it('has only what is there of a record, whatever its head says', async () => {
    const made = await recording();
    made.records[0].frames = 9;
    made.records[1].frames = 2;
    made.rows.set(3, []);
    const { timeLapse, blobs } = await recorded(undefined, made);
    expect(timeLapse!.records.map(({ n, frames }) => [n, frames])).toEqual([[1, 5], [2, 2]]);
    for (const { bytes, blobRef } of timeLapse!.records) expect(blobs.get(blobRef)!.size).toBe(bytes);
  });

  it('goes without a record that can\u2019t be read, and says so, but not on once storage is closed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const made = await recording(), failing = (error: Error, which: number[]): FilmSource => ({
      records: made.records, record: async n => { if (which.includes(n)) throw error; return made.record(n); },
    });
    const some = await recorded(undefined, failing(new DOMException('gone', 'NotReadableError'), [2]));
    expect([some.timeLapse!.records.map(({ n }) => n), some.timeLapse!.isDamaged]).toEqual([[1, 3], true]);
    expect(describeParts(await checkContents(some))).toBe('a part of the time-lapse');
    const rest = await withoutParts(some, await checkContents(some));
    expect([rest.timeLapse!.records.length, await checkContents(rest)]).toEqual([2, []]);
    const none = await recorded(undefined, failing(new Error('no'), [1, 2, 3])), parts = await checkContents(none);
    expect([none.timeLapse!.records.length, describeParts(parts), (await withoutParts(none, parts)).timeLapse]).toEqual([0, 'the time-lapse', null]);
    await expect(recorded(undefined, failing(new StorageClosedError('closed'), [2]))).rejects.toThrow('closed');
  });
});

describe('a recording that no build has written', () => {
  /** The file of a recorded drawing with its `timeLapse` changed. */
  async function changed(edit: (timeLapse: Json, project: Json, manifest: Json, blobs: Uint8Array[]) => void) {
    const { manifest, blobs } = await takeApart(await writeKetchupFile(await recorded()));
    edit(manifest.projects[0].timeLapse, manifest.projects[0], manifest, blobs);
    const { contents } = await readKetchupFile(put(manifest, blobs));
    return { contents, parts: await checkContents(contents) };
  }

  it.each<[string, (timeLapse: Json, project: Json, manifest: Json) => void]>([
    ['is another version', t => { t.version = 2; }],
    ['is no object', (_t, p) => { p.timeLapse = 'film'; }],
    ['is a list', (_t, p) => { p.timeLapse = [1]; }],
    ['has no records', t => { delete t.records; }],
    ['has too many', t => { t.records = Array.from({ length: 4097 }, (_, i) => ({ ...t.records[0], n: i + 1 })); }],
    ['has one that is none', t => { t.records[1] = null; }],
    ['has two of a number', t => { t.records[1].n = 1; }],
    ['has them backwards', t => { t.records.reverse(); }],
    ['has two with a blob', t => { t.records[1].blob = t.records[0].blob; }],
    ['names a blob that there isn\u2019t', (t, _p, m) => { t.records[2].blob = m.blobs.length; }],
    ['names none', t => { delete t.records[2].blob; }],
    ['has a page without pixels', t => { t.records[0].w = 0; }],
    ['has a page larger than any', t => { t.records[0].h = 1921; }],
    ['has half a pixel', t => { t.records[0].w = 19.5; }],
    ['begins somehow', t => { t.records[0].begins = 'over'; }],
    ['has another detail', t => { t.records[0].detail = 'quarter'; }],
    ['has no frames', t => { t.records[0].frames = 0; }],
    ['has endless frames', t => { t.records[0].frames = 1e300; }],
    ['took less than no time', t => { t.records[0].ms = -1; }],
    ['took no number', t => { t.records[0].ms = '5'; }],
    ['has no size', t => { t.records[0].bytes = null; }],
  ])('is left out if it %s, and nothing else with it', async (_what, edit) => {
    const { contents, parts } = await changed(edit);
    expect(whatIsLost(parts)).toBe('The time-lapse can\'t be read.');
    const sound = await withoutParts(contents, parts);
    expect([sound.timeLapse, await checkContents(sound)]).toEqual([null, []]);
    await expectSame(sound, (await readKetchupFile(await writeKetchupFile(await plain()))).contents);
    // Nor does whoever skips the question store any of it.
    const backend = await started(), { id } = await addProject(backend, contents);
    expect(await backend.timeLapses!.header(id)).toBeNull();
  });

  it('is off or not whatever else is wrong with it', async () => {
    const { contents, parts } = await changed(t => { t.on = false; t.records = 5; });
    const { timeLapse } = await withoutParts(contents, parts);
    expect(timeLapse).toEqual({ version: 1, on: false, records: [] });
    // That it is on is nobody's to say but whoever's it is here.
    expect((await changed(t => { t.on = true; })).contents.timeLapse).not.toHaveProperty('on');
  });

  it('is none where a project says that it has none', async () => {
    for (const value of [null, { version: 1, records: [] }]) {
      const { contents, parts } = await changed((_t, p) => { p.timeLapse = value; }), backend = await started(), { id } = await addProject(backend, contents);
      expect([parts, await backend.timeLapses!.header(id)]).toEqual([[], null]);
    }
  });

  it('is what is in its blobs, whatever the heads say of them', async () => {
    const { contents, parts } = await changed((t, _p, _m) => { Object.assign(t.records[0], { frames: 2 ** 31, bytes: 1e15, ms: 1e15 }); });
    const backend = await started(), { id } = await addProject(backend, contents), made = await recording();
    expect(parts).toEqual([]);
    expect(await backend.timeLapses!.header(id)).toMatchObject({ records: made.records, bytes: made.records.reduce((sum, { bytes }) => sum + bytes, 0) });
    expect(await played(backend, id)).toEqual(pictures(made));
  });

  it('plays as far as it is whole where a blob is damaged', async () => {
    const { contents, parts } = await changed((t, _p, _m, blobs) => { blobs[t.records[0].blob].fill(0xff, -200); });
    const backend = await started(), { id } = await addProject(backend, contents), { records } = (await backend.timeLapses!.header(id))!;
    expect(parts).toEqual([]);
    expect(records.map(({ frames }) => frames)).toEqual([expect.any(Number), 3, 2]);
    expect(records[0].frames).toBeGreaterThan(1);
    expect(records[0].frames).toBeLessThan(5);
    // All bytes are there, or nobody could tell that there was more.
    for (const { n, bytes } of records) {
      const { rows } = (await backend.timeLapses!.record(id, n))!;
      expect((await Promise.all(rows.map(bytesOf))).reduce((sum, { length }) => sum + length, 0)).toBe(bytes);
    }
  });

  it.each<[string, (blobs: Uint8Array[], blob: number, project: Json) => void]>([
    ['nothing in it', (blobs, blob) => { blobs[blob] = new Uint8Array(0); }],
    ['noise', (blobs, blob) => { blobs[blob].fill(7); }],
    ['zeros', (blobs, blob) => { blobs[blob] = new Uint8Array(5000); }],
    ['what is a layer\u2019s', (blobs, blob, p) => { blobs[blob] = blobs[p.state.layers[0].imageBlobRef]; }],
    ['less than its first picture', (blobs, blob) => { blobs[blob] = blobs[blob].slice(0, 40); }],
  ])('is asked about, and goes without the record, where one has %s', async (_what, edit) => {
    const { contents, parts } = await changed((t, p, m, blobs) => {
      const { blob } = t.records[1];
      edit(blobs, blob, p);
      m.blobs[blob][0] = blobs[blob].length;
    });
    expect(whatIsLost(parts)).toBe('A part of the time-lapse can\'t be read.');
    const sound = await withoutParts(contents, parts);
    expect([sound.timeLapse!.records.map(({ n }) => n), await checkContents(sound)]).toEqual([[1, 3], []]);
    // Nor is one stored of which there is nothing, whoever says what of it.
    const backend = await started();
    for (const project of [sound, contents]) {
      const { id } = await addProject(backend, project), made = await recording();
      expect((await backend.timeLapses!.header(id))!.records).toEqual([made.records[0], made.records[2]]);
      expect(await played(backend, id)).toEqual([...pictures(made).slice(0, 5), ...pictures(made).slice(-2)]);
    }
  });

  it('can\u2019t be read where none of its blobs has a frame', async () => {
    const { contents, parts } = await changed((t, _p, _m, blobs) => { for (const { blob } of t.records) blobs[blob].fill(9); });
    expect(whatIsLost(parts, 'is')).toBe('The time-lapse can\'t be read.');
    expect((await withoutParts(contents, parts)).timeLapse).toBeNull();
  });

  it('is said after what is lost of the drawing', async () => {
    const { parts } = await changed((t, p, _m, blobs) => {
      blobs[p.state.layers[1].imageBlobRef].fill(1);
      t.version = 0;
    });
    expect([whatIsLost(parts), describeParts(parts)]).toEqual([
      'The layer \u201cInk\u201d will be empty, the time-lapse can\'t be read.', 'the layer \u201cInk\u201d and the time-lapse',
    ]);
  });
});

describe('a backup', () => {
  const NO_LIBRARY = () => ({ brushes: noBrushes(), blobs: new Map(), unread: [] });
  const called = (contents: ProjectContents, name: string): ProjectContents => ({ ...contents, meta: { ...contents.meta, id: name, name } });
  const back = async (projects: ProjectContents[]) => {
    const { file, incomplete } = await writeBackup(projects, NO_LIBRARY());
    return { file, incomplete, backup: await openKetchupFile(file) as KetchupBackup };
  };

  it('has the recordings of its projects, and which of them aren\u2019t to be recorded', async () => {
    const made = await recording(), cat = called(await recorded(undefined, made), 'Cat'), dog = called(await plain(), 'Dog');
    const { file, backup } = await back([cat, called(await recordedAs(await plain(), made, true), 'Fox'), called(await recordedAs(await plain(), null, true), 'Hen'), dog]);
    const { manifest } = await takeApart(file);
    expect(manifest.needs).toHaveLength(1);
    expect(manifest.projects.map(({ timeLapse }: Json) => timeLapse && [timeLapse.on, timeLapse.records.length])).toEqual([[undefined, 3], [false, 3], [false, 0], undefined]);
    // What a project takes is said with it.
    expect(backup.projects[0].size - backup.projects[3].size).toBe(made.records.reduce((sum, { bytes }) => sum + bytes, 0));
    const backend = await started(), { projects } = await restoreBackup(backup, { projects: backup.projects, brushes: false }, { backend, library: undefined });
    expect(projects.map(({ name, damage, lacksTimeLapse }) => [name, damage, lacksTimeLapse])).toEqual([['Cat', null, false], ['Fox', null, false], ['Hen', null, false], ['Dog', null, false]]);
    for (const id of ['Cat', 'Fox']) expect(await played(backend, id)).toEqual(pictures(made));
    expect(await Promise.all(['Cat', 'Fox', 'Hen', 'Dog'].map(async id => (await backend.timeLapses!.header(id))?.on))).toEqual([undefined, false, false, undefined]);
  });

  it('needs nothing for a switch alone, which older builds do without', async () => {
    const { file } = await back([called(await recordedAs(await plain(), null, true), 'Hen')]);
    expect((await takeApart(file)).manifest.needs).toEqual([]);
  });

  it('names a project whose recording can\u2019t be read among those of which a part is missing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const none: FilmSource = { records: (await recording()).records, record: async () => { throw new Error('no'); } };
    const { incomplete, backup } = await back([called(await recorded(undefined, none), 'Cat'), called(await plain(), 'Dog')]);
    expect(incomplete).toEqual(['Cat']);
    expect((await backup.projects[0].read()).timeLapse).toBeNull();
  });
});

describe('a recorded project into storage', () => {
  /** How much a backend has of anything, by reading it bare. */
  async function held(backend: StorageBackend) {
    if (!(backend instanceof IndexedDBBackend)) {
      const { blobs, projects, state, stamps, timeLapses } = backend as any;
      return [blobs._blobs.size, projects._projects.size, state._states.size, stamps._stamps.size, timeLapses._recordings.size];
    }
    const db: IDBDatabase = (backend as any)._db;
    return Promise.all(['blobs', 'projects', 'project-state', 'project-stamps', 'time-lapses', 'time-lapse-frames'].map(store => new Promise<number>((resolve, reject) => {
      const count = db.transaction(store).objectStore(store).count();
      count.onsuccess = () => resolve(count.result);
      count.onerror = () => reject(count.error);
    })));
  }

  it('is there whole or not at all, wherever IndexedDB has no more room', async () => {
    const contents = await recorded(), put = IDBObjectStore.prototype.put;
    for (const nth of [1, 2, 4, 7]) {
      const backend = await started(backends[0][1]);
      let n = 0;
      const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
        if (this.name.startsWith('time-lapse') && ++n === nth) throw new DOMException('full', 'QuotaExceededError');
        return put.apply(this, args);
      });
      await expect(addProject(backend, contents)).rejects.toBeInstanceOf(StorageQuotaError);
      spy.mockRestore();
      expect([n, await held(backend)]).toEqual([nth, [0, 0, 0, 0, 0, 0]]);
      await addProject(backend, contents);
      expect((await held(backend)).slice(4)).toEqual([1, 6]);
    }
  });

  it('has none of its bytes read while the transaction waits, which would end it', async () => {
    const backend = await started(backends[0][1]), contents = await recorded();
    let isOpen = false, reads = 0, late = 0;
    const { transaction } = IDBDatabase.prototype, { arrayBuffer } = Blob.prototype;
    vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (this: IDBDatabase, ...args: Parameters<IDBDatabase['transaction']>) {
      isOpen ||= args[1] === 'readwrite';
      return transaction.apply(this, args);
    });
    vi.spyOn(Blob.prototype, 'arrayBuffer').mockImplementation(function (this: Blob) {
      if (isOpen) late++;
      else reads++;
      return arrayBuffer.apply(this);
    });
    await addProject(backend, contents);
    expect([isOpen, reads > 0, late]).toEqual([true, true, 0]);
  });

  it('is taken back where a host\u2019s backend fails at its recording, or is called off there', async () => {
    const backend = await started(backends[2][1]), contents = await recorded(), store = backend.timeLapses!, write = store.write.bind(store), stop = new AbortController();
    const spy = vi.spyOn(store, 'write').mockRejectedValueOnce(new StorageQuotaError('full')).mockResolvedValueOnce(false).mockImplementationOnce(async change => {
      stop.abort();
      return write(change);
    });
    await expect(addProject(backend, contents)).rejects.toBeInstanceOf(StorageQuotaError);
    expect(await held(backend)).toEqual([0, 0, 0, 0, 0]);
    await expect(addProject(backend, contents)).rejects.toThrow();
    expect(await held(backend)).toEqual([0, 0, 0, 0, 0]);
    await expect(addProject(backend, contents, stop.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect([spy.mock.calls.length, await held(backend)]).toEqual([3, [0, 0, 0, 0, 0]]);
  });

  it('goes without it into a backend that keeps none, with nothing of it left over', async () => {
    const backend = await started(backends[2][1]), contents = await recorded();
    Object.defineProperty(backend, 'timeLapses', { value: undefined });
    await addProject(backend, contents);
    expect((backend as any).blobs._blobs.size).toBe(withoutRecording(contents).blobs.size);
  });

  it('takes the place of what another of that id has left behind', async () => {
    const backend = await started(backends[0][1]);
    await addProject(backend, await recorded());
    const id = 'dragon';
    await backend.projects.delete(id);
    await addProject(backend, withoutRecording(await recorded()));
    expect([(await backend.projects.list()).map(project => project.id), await backend.timeLapses!.header(id)]).toEqual([[id], null]);
  });

  describe('for which there may be no room', () => {
    const full = () => new StorageQuotaError('full');
    /** A backend whose `addProject` fails as often as is said. */
    async function lacking(times: number) {
      const backend = await started(), add = vi.spyOn(backend, 'addProject' as never) as any;
      for (let i = 0; i < times; i++) add.mockRejectedValueOnce(full());
      return backend;
    }

    it('goes in without its recording, before anybody is asked to make room', async () => {
      const contents = await recordedAs(await plain(), await recording(), true), makeRoom = vi.fn(async () => true), backend = await lacking(1);
      const { project, lacksTimeLapse } = await addProjectIfRoom(backend, contents, { makeRoom });
      expect([lacksTimeLapse, makeRoom.mock.calls.length]).toEqual([true, 0]);
      // Still switched off, and it isn't quite what was in the file.
      expect(await backend.timeLapses!.header(project.id)).toMatchObject({ on: false, records: [], bytes: 0 });
      expect(project.updatedAt).toBeGreaterThan(contents.meta.updatedAt!);
    });

    it('has room made for the drawing alone', async () => {
      const contents = await recorded(), makeRoom = vi.fn(async (_bytes: number) => true), backend = await lacking(2);
      expect((await addProjectIfRoom(backend, contents, { makeRoom })).lacksTimeLapse).toBe(true);
      expect(makeRoom).toHaveBeenCalledTimes(1);
      const never = await lacking(9);
      await expect(addProjectIfRoom(never, contents, { makeRoom: async () => false })).rejects.toBeInstanceOf(StorageQuotaError);
      expect(await never.projects.list()).toEqual([]);
    });

    it('isn\u2019t tried again where something else is wrong, nor told of where there is room or nothing recorded', async () => {
      const contents = await recorded(), backend = await started(), add = vi.spyOn(backend, 'addProject' as never) as any;
      add.mockRejectedValueOnce(new Error('no'));
      await expect(addProjectIfRoom(backend, contents)).rejects.toThrow('no');
      expect(add).toHaveBeenCalledTimes(1);
      expect((await addProjectIfRoom(backend, contents)).lacksTimeLapse).toBe(false);
      add.mockRejectedValueOnce(full());
      expect((await addProjectIfRoom(backend, await plain(), { makeRoom: async () => true })).lacksTimeLapse).toBe(false);
    });
  });
});
