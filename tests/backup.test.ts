import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrushLibrary, MAX_PATTERNS_BYTES } from '../src/engine/brush-library.ts';
import { clearCustomTexturePatterns, getTexturePattern, registerTexturePattern } from '../src/engine/brush-texture.ts';
import { clearTipMasks } from '../src/engine/tip-images.ts';
import { greyMask } from '../src/engine/mask.ts';
import { makeBackup, restoreBackup, roomInStorage, sizeOfChoice, summaryOf, type RestoreChoice, type Restored, type RestoreOptions } from '../src/files/backup.ts';
import { FileProblem } from '../src/files/file-problem.ts';
import { openKetchupFile, readKetchupFile, writeBackup, type KetchupBackup } from '../src/files/ketchup-file.ts';
import { StorageClosedError, StorageQuotaError } from '../src/storage/errors.ts';
import { MemoryBackend, MemoryPaletteStore } from '../src/storage/memory/index.ts';
import type { Palette, ProjectMeta, StorageBackend } from '../src/storage/types.ts';
import { addProject, HeldBlobs, noBrushes, storedContents, withoutUnnamed, type ProjectContents, type StoredBrushes } from '../src/utils/project-contents.ts';
import { GRADIENTS, GRADIENTS_KEY, GradientShelf, MAX_GRADIENTS, TOO_MANY_GRADIENTS, type GradientPreset } from '../src/utils/gradients.ts';
import { MAX_PALETTES, PaletteShelf, TOO_MANY_PALETTES } from '../src/utils/palettes.ts';
import { contentsOf, everything, expectSame, ownBrush, PATTERN_ID, pixels, storeMask, TIP_ID } from './contents.ts';
import { installStreams, readBlob } from './helpers.ts';
import { crc32, installPictures, png } from './pictures.ts';
import { installPixelCanvas } from './pixel-canvas.ts';

// All projects and the brush library into one file, and out of it into a
// browser that has none of them, all of them, or some that were changed.

beforeEach(() => {
  installStreams();
  installPixelCanvas();
  installPictures();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  clearTipMasks();
  clearCustomTexturePatterns();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const HEAD = 20, DAY = 86_400_000;

/** A browser: what it stores, and its library as the app has it. */
async function browser() {
  const backend = new MemoryBackend();
  await backend.init();
  const library = new BrushLibrary(backend.brushes!);
  await library.load();
  const list = () => backend.projects.list();
  return {
    backend, library, list,
    names: async () => (await list()).map(({ name }) => name),
    async backUp(change?: (project: ProjectMeta) => void) {
      return makeBackup({ projects: await list(), library, read: async project => {
        change?.(project);
        return storedContents(backend, project.id);
      } });
    },
    restore: (backup: KetchupBackup, choice: Partial<RestoreChoice> = {}, options?: RestoreOptions) => (
      restoreBackup(backup, { projects: backup.projects, brushes: true, ...choice }, { backend, library }, options)),
  };
}
type Browser = Awaited<ReturnType<typeof browser>>;

async function small(name: string, n = 1, layers = 1): Promise<ProjectContents> {
  const blobs = new HeldBlobs(), records = [];
  for (let i = 0; i < layers; i++) records.push(await pixels(`${name} ${i}`, blobs, n + i, 20, 10));
  const contents = contentsOf(records, blobs, 20, 10);
  return { ...contents, meta: { id: `id of ${name}`, name, createdAt: 1e12 + n, updatedAt: 1.7e12 + n * DAY }, thumbnailRef: await blobs.put(png(200 + n, 90)) };
}

/** One with these projects, small ones by their names. */
async function having(...projects: (string | ProjectContents)[]): Promise<Browser> {
  const made = await browser();
  for (const [i, project] of projects.entries()) await addProject(made.backend, typeof project === 'string' ? await small(project, i + 1) : project);
  return made;
}

const opened = async (file: Blob) => await openKetchupFile(file) as KetchupBackup;
const namesIn = (backup: KetchupBackup) => backup.projects.map(({ meta: { name } }) => name);
const brushless = (contents: ProjectContents) => withoutUnnamed({ ...contents, brushes: noBrushes() });

/** The file with the images of these layers of a project broken. */
async function broken(file: Blob, name: string, layers: readonly number[]): Promise<Blob> {
  const bytes = new Uint8Array(await readBlob(file)).slice(), length = new DataView(bytes.buffer).getUint32(12);
  const { blobs, projects } = JSON.parse(new TextDecoder().decode(bytes.subarray(HEAD, HEAD + length)));
  const { state } = projects.find((project: { name: string }) => project.name === name);
  for (const layer of layers) {
    const n: number = state.layers[layer].imageBlobRef, sizes: number[] = blobs.map(([size]: [number]) => size);
    const at = HEAD + length + sizes.slice(0, n).reduce((sum, size) => sum + size, 0);
    bytes.fill(7, at + 20, at + sizes[n]);
  }
  return new Blob([bytes]);
}

/** What paints: all that is stored of the library. */
async function brushesOf({ backend: { brushes: store } }: Browser) {
  const { tips, presets } = await store!.list();
  return { presets, tips, patterns: await store!.listPatterns(), masks: await Promise.all(tips.map(({ id }) => store!.getMask(id))) };
}

/** Brushes with a tip and a texture each, unless something else is made of them. */
async function brushSet(names: readonly string[], change: (n: number, mask: Uint8Array) => void = () => {}) {
  const blobs = new HeldBlobs(), { presets: [preset] } = await ownBrush(new HeldBlobs()), brushes: StoredBrushes = { tips: [], patterns: [], presets: [] };
  for (const [i, name] of names.entries()) {
    const alpha = Uint8Array.from({ length: 900 }, (_, at) => (at * (i + 3)) % 256);
    change(i, alpha);
    brushes.tips.push({ id: `tip ${name}`, name, spacing: 0.1, createdAt: 1000 + i, mask: await storeMask(greyMask(alpha, 30, 30), blobs) });
    brushes.patterns.push({ id: `texture ${name}`, name, createdAt: 1000 + i, heights: await storeMask(greyMask(alpha, 30, 30), blobs) });
    brushes.presets.push({
      id: `brush ${name}`, name, tipId: `tip ${name}`, createdAt: 1000 + i,
      descriptor: { ...preset.descriptor, tip: { ...preset.descriptor.tip, imageId: `tip ${name}` }, texture: { ...preset.descriptor.texture!, pattern: `texture ${name}` } },
    });
  }
  return { brushes, blobs: blobs.blobs };
}
const named = (items: readonly { name: string }[]) => items.map(({ name }) => name).sort();

describe('twelve projects and a library', () => {
  const others = Array.from({ length: 11 }, (_, i) => `Painting ${i}`);

  it('are in an empty browser as they were in the other', async () => {
    const whole = await everything(), from = await having(whole, ...others);
    const blobs = new HeldBlobs();
    await from.library.addMissing(await ownBrush(blobs), blobs.blobs);
    const made = await from.backUp();
    expect(made).toMatchObject({ projects: 12, brushes: 1, unread: [], noRoomFor: [], brushesLeftOut: [], lacksBrushes: false });

    const backup = await opened(made.file), to = await browser();
    expect(namesIn(backup)).toEqual(await from.names());
    expect([backup.unknown, backup.leftOut]).toEqual([[], []]);
    expect(await from.names()).toEqual([...others].reverse().concat('Dragon'));
    const steps: [string, number][] = [], result = await to.restore(backup, {}, { onStep: (step, share) => steps.push([step, share]) });
    expect(result).toMatchObject({ wanted: 12, failed: [], brushes: 1, brushesLeftOut: [], ended: null, isCancelled: false });
    expect(summaryOf(result)).toBe('12 projects restored');
    expect(result.projects.map(({ damage }) => damage)).toEqual(Array(12).fill(null));

    // By id: what is in the list and in each project, down to the bytes of its blobs, the thumbnail's too.
    const listed = async ({ list }: Browser) => (await list()).map(({ thumbnailRef: _, ...project }) => project);
    expect(await listed(to)).toEqual(await listed(from));
    for (const { id } of await from.list()) await expectSame(await storedContents(to.backend, id), await storedContents(from.backend, id));
    await expectSame(await storedContents(to.backend, whole.meta.id!), brushless(whole));

    const [theirs, ours] = [await brushesOf(from), await brushesOf(to)];
    expect(theirs.patterns[0].data).toHaveLength(17 * 290);
    expect(theirs.masks[0]!.alpha).toHaveLength(300 * 20);
    expect(ours).toEqual(theirs);
    expect(to.library.presets[0].descriptor).toMatchObject({ tip: { imageId: TIP_ID }, texture: { pattern: PATTERN_ID } });

    expect(steps[0]).toEqual(['Restoring your brushes', 0]);
    expect(steps.map(([, share]) => share)).toEqual(steps.map(([, share]) => share).sort((a, b) => a - b));
    expect(steps.at(-1)![1]).toBeLessThanOrEqual(1);
    expect(new Set(steps.map(([step]) => step)).size).toBe(13);
    expect(steps.at(-1)![0]).toBe('Restoring \u201cDragon\u201d (12 of 12)');
  });
});

describe('restoring beside what is here', () => {
  it('has one whose id is taken come as a copy, however often, with nothing here touched', async () => {
    const from = await having('Cat', 'Dog', 'Untitled', { ...await small('Untitled', 9), meta: { ...(await small('Second')).meta, name: 'Untitled' } });
    const backup = await opened((await from.backUp()).file), before = await from.list();
    const stored = await Promise.all(before.map(({ id }) => storedContents(from.backend, id)));

    const second = await from.restore(backup, { projects: backup.projects.slice(1) });
    expect(second.projects.map(({ name }) => name).sort()).toEqual(['Cat 2', 'Dog 2', 'Untitled 2']);
    expect(second.projects.some(({ id }) => before.some(project => project.id === id))).toBe(false);
    expect((await from.restore(backup, { projects: backup.projects.filter(({ meta: { name } }) => name === 'Cat') })).projects[0].name).toBe('Cat 3');

    const after = await from.list();
    expect(after).toHaveLength(8);
    for (const [i, project] of before.entries()) {
      expect(after.find(({ id }) => id === project.id)).toEqual(project);
      await expectSame(await storedContents(from.backend, project.id), stored[i]);
    }
    // The dates are those of what it is a copy of.
    const [cat, copy] = ['Cat', 'Cat 2'].map(name => after.find(project => project.name === name)!);
    expect([copy.createdAt, copy.updatedAt]).toEqual([cat.createdAt, cat.updatedAt]);
  });

  it('brings back only the project that is gone, under its own name', async () => {
    const from = await having('Cat', 'Untitled'), backup = await opened((await from.backUp()).file), [first] = await from.list();
    expect(first.name).toBe('Untitled');
    await from.backend.projects.delete(first.id);
    const { projects } = await from.restore(backup, { projects: backup.projects.filter(({ meta }) => meta.id === first.id) });
    expect(projects).toMatchObject([{ id: first.id, name: 'Untitled' }]);
    expect(await from.list()).toMatchObject([{ id: first.id, name: 'Untitled', createdAt: first.createdAt, updatedAt: first.updatedAt }, { name: 'Cat' }]);
  });

  // The menus have only the names to tell them apart by.
  it('gives one another name only where there is one of that name by now, here or in the backup', async () => {
    const named = async (id: string, name: string, n: number) => { const made = await small(id, n); return { ...made, meta: { ...made.meta, name } }; };
    // (The one changed last is the first.)
    const from = await having(await named('d', 'Cat', 1), await named('c', 'Untitled 2', 2), await named('b', 'Untitled', 3), await named('a', 'Untitled', 4));
    const backup = await opened((await from.backUp()).file), names = async (to: Browser) => Object.fromEntries((await to.list()).map(({ id, name }) => [id.replace('id of ', ''), name]));
    expect(namesIn(backup)).toEqual(['Untitled', 'Untitled', 'Untitled 2', 'Cat']);
    const empty = await browser();
    expect((await empty.restore(backup)).projects.map(({ name }) => name)).toEqual(['Untitled', 'Untitled 3', 'Untitled 2', 'Cat']);
    expect(await names(empty)).toEqual({ a: 'Untitled', b: 'Untitled 3', c: 'Untitled 2', d: 'Cat' });
    // A new browser has one from the start.
    const fresh = await having(await named('new', 'untitled', 9));
    await fresh.restore(backup, { projects: backup.projects.slice(1) });
    expect(await names(fresh)).toEqual({ new: 'untitled', b: 'Untitled 3', c: 'Untitled 2', d: 'Cat' });
  });

  it('adds the brushes that are missing, by their ids, and changes none', async () => {
    const from = await having(), to = await browser(), theirs = await brushSet(['Ink', 'Chalk', 'Moss']);
    await from.library.addMissing(theirs.brushes, theirs.blobs);
    const { file, brushes, projects } = await from.backUp(), backup = await opened(file);
    expect([brushes, projects]).toEqual([3, 0]);
    const { brushes: [ink], blobs } = { brushes: theirs.brushes.presets, blobs: theirs.blobs };
    await to.library.addMissing({ presets: [{ ...ink, name: 'My ink' }], tips: theirs.brushes.tips.slice(0, 1), patterns: theirs.brushes.patterns.slice(0, 1) }, blobs);
    const mine = (await brushesOf(to)).presets[0], stored = vi.fn();
    (to.library as unknown as { _onStored: () => void })._onStored = stored;

    expect(to.library.lacksAnyOf(backup.brushes)).toBe(true);
    const result = await to.restore(backup);
    expect(result).toMatchObject({ wanted: 0, projects: [], brushes: 2, brushesLeftOut: [], ended: null });
    expect(summaryOf(result)).toBe('2 brushes added to yours');
    expect(named(to.library.presets)).toEqual(['Chalk', 'Moss', 'My ink']);
    expect((await brushesOf(to)).presets).toContainEqual(mine);
    expect(stored).toHaveBeenCalled(); // which tells other tabs

    expect(to.library.lacksAnyOf(backup.brushes)).toBe(false);
    expect(summaryOf(await to.restore(backup))).toBe('No brushes added to yours');
    expect(to.library.presets).toHaveLength(3);
  });

  it('knows the brushes that are here even if they could not be read as the app started', async () => {
    const { backend, library, backUp } = await having(), { brushes, blobs } = await brushSet(['Ink']);
    await library.addMissing(brushes, blobs);
    const backup = await opened((await backUp()).file), blank = new BrushLibrary(backend.brushes!);
    expect(await restoreBackup(backup, { projects: [], brushes: true }, { backend, library: blank })).toMatchObject({ brushes: 0, ended: null });
  });
});

describe('what of a backup is damaged', () => {
  it('leaves a part out and says so, or the project if nothing is left, and restores the others', async () => {
    const from = await having(await small('Cat', 1, 3), await small('Dog', 2, 2), 'Fox');
    let { file } = await from.backUp();
    file = await broken(await broken(file, 'Cat', [1]), 'Dog', [0, 1]);
    const backup = await opened(file), to = await browser(), result = await to.restore(backup);
    expect(backup.projects.map(({ isDamaged }) => isDamaged)).toEqual([false, false, false]);
    expect(result.projects).toMatchObject([{ name: 'Fox', damage: null }, { name: 'Cat', damage: 'The layer \u201cCat 1\u201d is empty.' }]);
    expect(result.failed).toMatchObject([{ name: 'Dog', why: 'It is damaged: none of its layers can be read.' }]);
    expect(summaryOf(result)).toBe('2 of 3 projects restored');
    const cat = await storedContents(to.backend, 'id of Cat');
    expect(cat.state.layers.map(({ name }) => name)).toEqual(['Cat 0', 'Cat 1', 'Cat 2']);
    const whole = await storedContents(from.backend, 'id of Cat');
    for (const n of [0, 2]) {
      const [a, b] = await Promise.all([cat, whole].map(({ state, blobs }) => readBlob(blobs.get(state.layers[n].imageBlobRef!)!)));
      expect(a).toEqual(b);
    }
    // Not to be taken for the one that is in the file, by which it could be made whole.
    const dateOf = (name: string, list: { name: string; updatedAt?: number }[]) => list.find(project => project.name === name)!.updatedAt!;
    const metas = backup.projects.map(({ meta }) => meta), restored = await to.list();
    expect(dateOf('Fox', restored)).toBe(dateOf('Fox', metas));
    expect(dateOf('Cat', restored)).toBeGreaterThan(dateOf('Cat', metas));
    expect(await to.names()).toEqual(['Cat', 'Fox']);
  });

  it('shows one whose record makes no sense, and offers the rest', async () => {
    const [good, bad] = [await small('Good'), await small('Bad', 2)];
    const { file } = await writeBackup([good, bad], { brushes: noBrushes(), blobs: new Map(), unread: [] });
    const text = new TextDecoder('latin1').decode(await readBlob(file)), at = text.lastIndexOf('"canvasWidth":20');
    // As long as before, and with the checksum of what it says now.
    const bytes = new Uint8Array(await readBlob(file)).slice(), view = new DataView(bytes.buffer), length = view.getUint32(12);
    bytes.set(new TextEncoder().encode('"canvasWidth":-2'), at);
    view.setUint32(16, crc32(bytes.subarray(HEAD, HEAD + length)));
    const backup = await opened(new Blob([bytes]));
    expect(backup.projects.map(({ meta: { name }, isDamaged }) => [name, isDamaged])).toEqual([['Good', false], ['Bad', true]]);
    await expect(backup.projects[1].read()).rejects.toThrow(FileProblem);
    await expect(readKetchupFile(file)).rejects.toThrow('This is a backup of several projects, not a single one.');
  });

  it('names the brushes whose tip or texture can not be read, or has no room, and adds the others', async () => {
    const from = await having(), names = ['Ink', 'Chalk', 'Moss'], { brushes, blobs } = await brushSet(names);
    await from.library.addMissing(brushes, blobs);
    const backup = await opened((await from.backUp()).file), to = await browser();
    const tip = backup.brushes.tips.find(({ name }) => name === 'Chalk')!;
    backup.blobs.set(tip.mask.blobRef!, new Blob([new Uint8Array(50)]));
    expect(await to.restore(backup)).toMatchObject({ brushes: 2, brushesLeftOut: ['Chalk'], ended: null });
    expect(named(to.library.presets)).toEqual(['Ink', 'Moss']);
    expect(to.library.tips).toHaveLength(2);

    // Room for one more texture of 30 \u00d7 30.
    const full = await browser(), held = MAX_PATTERNS_BYTES - 1000;
    registerTexturePattern('huge', 'Huge', held, 1, { length: held } as Uint8Array);
    vi.spyOn(full.library, 'patterns', 'get').mockReturnValue(['huge']);
    backup.blobs.set(tip.mask.blobRef!, backup.blobs.get(backup.brushes.tips[0].mask.blobRef!)!);
    const result = await full.restore(backup);
    expect(result.brushes).toBe(1);
    expect(result.brushesLeftOut).toHaveLength(2);
    expect(named([...full.library.presets, ...result.brushesLeftOut.map(name => ({ name }))])).toEqual([...names].sort());
    expect(getTexturePattern(`texture ${full.library.presets[0].name}`)?.data).toHaveLength(900);
  });
});

describe('a restore that ends before all is done', () => {
  const names = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
  const made = async () => opened((await (await having(...names)).backUp()).file);

  it('keeps what there was room for, and says that storage is full', async () => {
    const backup = await made(), to = await browser(), add = to.backend.addProject.bind(to.backend);
    let n = 0;
    vi.spyOn(to.backend, 'addProject').mockImplementation(async (...args) => {
      if (++n > 3) throw new StorageQuotaError('full');
      return add(...args);
    });
    const result = await to.restore(backup);
    expect([summaryOf(result), result.ended, result.isCancelled]).toEqual(['3 of 7 projects restored', 'Storage is full.', false]);
    expect(await to.names()).toEqual(['G', 'F', 'E']);
    expect(result.failed).toEqual([]);
    expect(n).toBe(4);
  });

  it('is called off between two projects, or in one, of which nothing stays', async () => {
    const backup = await made(), to = await browser(), end = new AbortController();
    const result = await to.restore(backup, {}, { signal: end.signal, onStep: step => { if (step.includes('(3 of')) end.abort(); } });
    expect([summaryOf(result), result.ended, result.isCancelled]).toEqual(['2 of 7 projects restored', null, true]);
    expect(await to.names()).toEqual(['G', 'F']);
    const { blobs } = to.backend as unknown as { blobs: { _blobs: Map<string, Blob> } };
    expect(blobs._blobs.size).toBe(4); // a layer and a thumbnail each
  });

  it('goes on past a project that is too large for this device, but not with a file that is gone', async () => {
    const backup = await made(), to = await browser();
    const fail = (at: number, error: Error) => { backup.projects[at] = { ...backup.projects[at], read: () => Promise.reject(error) }; };
    fail(1, new RangeError('no memory'));
    fail(4, new DOMException('gone', 'NotReadableError'));
    const result = await to.restore(backup);
    expect(result.projects.map(({ name }) => name)).toEqual(['G', 'E', 'D']);
    expect(result.failed).toMatchObject([{ name: 'F', why: 'This project is too large for this device.' }]);
    expect(result.ended).toBe("The file couldn't be read to the end. Is it still there?");
  });

  it('says so if storage closes, or if there is no room for the brushes', async () => {
    const from = await having('A'), { brushes, blobs } = await brushSet(['Ink']);
    await from.library.addMissing(brushes, blobs);
    const backup = await opened((await from.backUp()).file), to = await browser();
    vi.spyOn(to.backend.brushes!, 'putBatch').mockRejectedValue(new StorageQuotaError('full'));
    expect(await to.restore(backup)).toMatchObject({ wanted: 1, projects: [], brushes: 0, ended: 'Storage is full.' });
    vi.spyOn(to.backend, 'addProject').mockRejectedValue(new StorageClosedError('closed'));
    expect(await to.restore(backup, { brushes: false })).toMatchObject({ projects: [], brushes: null, ended: "The project couldn't be stored in this browser." });
  });
});

describe('what goes into a backup', () => {
  it('is all but what can not be read, which is named', async () => {
    const from = await having('A', 'B', 'C');
    const made = await from.backUp(({ name }) => { if (name === 'B') throw new Error('unreadable'); });
    expect(made).toMatchObject({ projects: 2, unread: ['B'] });
    expect(namesIn(await opened(made.file))).toEqual(['C', 'A']);
    // One with a record that no build writes is found by reading the file again.
    const state = await from.backend.state.get('id of C');
    await from.backend.state.save({ ...state!, canvasWidth: -1 });
    expect(await from.backUp()).toMatchObject({ projects: 2, unread: ['C'] });
    await expect(from.backUp(() => { throw new Error('unreadable'); })).rejects.toThrow('None of your projects can be read, so there is no backup of them.');
    await expect(from.backUp(() => { throw new StorageClosedError('closed'); })).rejects.toThrow(StorageClosedError);
  });

  it('names the projects of which storage has lost a part, and leaves out one that is lost altogether', async () => {
    const from = await having('A', await small('B', 2, 2), await small('C', 3, 3), await small('D', 4, 2)), { state, blobs } = from.backend;
    const layersOf = async (name: string) => (await state.get(`id of ${name}`))!.layers;
    await blobs.delete((await layersOf('A'))[0].imageBlobRef!);
    await blobs.delete((await layersOf('B'))[1].imageBlobRef!);
    // A layer whose record has no image, which a load of the project does without.
    const c = (await state.get('id of C'))!, { imageBlobRef: _lost, ...bare } = c.layers[1];
    await state.save({ ...c, layers: [c.layers[0], bare as never, c.layers[2]] });
    const made = await from.backUp();
    expect(made).toMatchObject({ projects: 3, incomplete: ['C', 'B'], unread: ['A'] });

    const to = await browser(), { projects } = await to.restore(await opened(made.file));
    expect(projects.map(({ name, damage }) => [name, damage])).toEqual([
      ['D', null], ['C', 'The layer \u201cC 1\u201d is empty.'], ['B', 'The layer \u201cB 1\u201d is empty.'],
    ]);
    expect((await to.backend.state.get('id of C'))!.layers.map(({ name }) => name)).toEqual(['C 0', 'C 1', 'C 2']);
  });

  it('goes without one that is deleted meanwhile, and without a library that can not be read', async () => {
    const from = await having('A', 'B');
    vi.spyOn(from.backend.brushes!, 'list').mockRejectedValue(new Error('unreadable'));
    const projects = await from.list();
    await from.backend.projects.delete(projects[0].id);
    const made = await makeBackup({ projects, library: from.library, read: ({ id }) => storedContents(from.backend, id) });
    expect(made).toMatchObject({ projects: 1, unread: [], lacksBrushes: true, brushes: 0 });
  });

  it('is every brush whose parts are there; the others are named', async () => {
    const from = await having('A'), { brushes, blobs } = await brushSet(['Ink', 'Chalk', 'Moss']);
    await from.library.addMissing(brushes, blobs);
    clearTipMasks(); // read anew, as after a reload
    const { getMask } = from.backend.brushes!;
    vi.spyOn(from.backend.brushes!, 'getMask').mockImplementation(async function (this: unknown, id) {
      return id === 'tip Chalk' ? null : getMask.call(from.backend.brushes, id);
    });
    const made = await from.backUp();
    expect(made).toMatchObject({ brushes: 2, brushesLeftOut: ['Chalk'] });
    const backup = await opened(made.file);
    expect(named(backup.brushes.presets)).toEqual(['Ink', 'Moss']);
    expect(backup.leftOut).toEqual([]);
  });

  it('is at most a thousand projects, those changed last', async () => {
    const one = await small('One'), all = Array.from({ length: 1002 }, (_, i) => ({ ...one, meta: { ...one.meta, id: `id ${i}`, name: `P${i}` } }));
    const { file, projects, noRoomFor, unread } = await writeBackup(all, { brushes: noBrushes(), blobs: new Map(), unread: [] });
    expect([projects, noRoomFor, unread]).toEqual([1000, ['P1000', 'P1001'], []]);
    expect((await opened(file)).projects.at(-1)!.meta.id).toBe('id 999');
  }, 15_000);

  it('is as many of them as two million values hold, past which a small one still fits', async () => {
    const heavy = await Promise.all(['A', 'B', 'C', 'D', 'E', 'F'].map(async (name, i) => {
      const contents = await small(name, i);
      const later = { id: 'later', name: 'Later', kind: 'adjustment', visible: true, opacity: 1, blendMode: 'normal', adjustment: { type: 'later', settings: { curve: Array(450_000).fill(1) } } };
      return { ...contents, state: { ...contents.state, layers: [...contents.state.layers, later as never] } };
    }));
    const { file, projects, noRoomFor } = await writeBackup([...heavy, await small('Small')], { brushes: noBrushes(), blobs: new Map(), unread: [] });
    expect([projects, noRoomFor]).toEqual([5, ['E', 'F']]);
    expect(namesIn(await opened(file))).toEqual(['A', 'B', 'C', 'D', 'Small']);
  });
});

/** What stands in a file beside its blobs. */
const manifestOf = async (file: Blob) => {
  const bytes = new Uint8Array(await readBlob(file));
  return JSON.parse(new TextDecoder().decode(bytes.subarray(HEAD, HEAD + new DataView(bytes.buffer).getUint32(12))));
};
/** The file with something else there. */
async function withManifest(file: Blob, change: object): Promise<Blob> {
  const text = new TextEncoder().encode(JSON.stringify({ ...await manifestOf(file), ...change })), head = new Uint8Array(await readBlob(file)).slice(0, HEAD), view = new DataView(head.buffer);
  view.setUint32(12, text.length);
  view.setUint32(16, crc32(text));
  return new Blob([head, text]);
}

describe('palettes', () => {
  const palette = (name: string, hexes: string[], id = `id of ${name}`): Palette => ({ id, name, colours: hexes.map((hex, i) => (i ? { hex } : { hex, name: 'First' })), changed: 5 });
  const SUNSET = palette('Sunset', ['#ff0000', '#ff8800']), SEA = palette('Sea', ['#0000ff']), EMPTY = palette('Empty', []);
  async function having(...palettes: Palette[]) {
    const made = await browser(), store = new MemoryPaletteStore();
    await store.put(palettes);
    const shelf = new PaletteShelf(Promise.resolve(store), () => {});
    return {
      ...made, store, shelf, list: () => store.list(),
      backUp: async (projects: ProjectContents[] = []) => {
        for (const project of projects) await addProject(made.backend, project);
        return makeBackup({ projects: await made.list(), library: made.library, palettes: shelf, read: project => storedContents(made.backend, project.id) });
      },
      restore: (backup: KetchupBackup, choice: Partial<RestoreChoice> = {}, options?: RestoreOptions) => (
        restoreBackup(backup, { projects: [], brushes: false, palettes: true, ...choice }, { backend: made.backend, library: made.library, palettes: shelf }, options)),
    };
  }

  it('go into a backup and come out of it as they were, and once they are there nothing is added again', async () => {
    const from = await having(SUNSET, SEA, EMPTY), made = await from.backUp([await small('Cat')]);
    expect([made.projects, made.palettes, made.lacksPalettes]).toEqual([1, 3, false]);
    const backup = await opened(made.file), to = await having();
    expect([backup.palettes, backup.unknown]).toEqual([[SUNSET, SEA, EMPTY], []]);
    const result = await to.restore(backup);
    expect([result.palettes, summaryOf(result), await to.list()]).toEqual([3, '3 palettes added to yours', [SUNSET, SEA, EMPTY]]);
    for (let i = 0; i < 2; i++) expect([(await to.restore(backup)).palettes, await to.list()]).toEqual([0, [SUNSET, SEA, EMPTY]]);
  });

  it('are named in the file for older builds, which can do without them; without any the file is as it was', async () => {
    const cat = await small('Cat'), [none, some] = [await (await having()).backUp([cat]), await (await having(SEA)).backUp([cat])].map(({ file }) => file);
    const [plain, more] = [await manifestOf(none), await manifestOf(some)];
    expect([plain.needs, 'palettes' in plain]).toEqual([[], false]);
    const { palettes, needs, saved: _saved, ...rest } = more, { needs: _needs, saved: _savedToo, ...others } = plain;
    expect([palettes, needs, rest]).toEqual([[SEA], [{ feature: 'palettes', says: 'your palettes', essential: false }], others]);
    // One with nothing else in it is a backup, too.
    const only = await (await having(SEA)).backUp();
    expect([only.projects, only.brushes, only.palettes]).toEqual([0, 0, 1]);
    await expect((await having()).backUp()).rejects.toThrow('None of your projects');
  });

  it('that were changed come in beside those that are here, once, and none that was renamed since', async () => {
    const backup = await opened((await (await having(SUNSET, SEA)).backUp()).file), changed = palette('Sunset', ['#000000']), renamed = { ...SEA, name: 'Ocean' }, to = await having(changed, renamed);
    expect((await to.restore(backup)).palettes).toBe(1);
    const [first, second, third] = await to.list();
    expect([first, second]).toEqual([changed, renamed]);
    expect(third).toEqual({ ...SUNSET, id: third.id, name: 'Sunset 2' });
    expect(third.id).not.toBe(SUNSET.id);
    expect([(await to.restore(backup)).palettes, (await to.list()).length]).toEqual([0, 3]);
  });

  it('that make too many aren\'t added, which is said, and the projects are', async () => {
    const backup = await opened((await (await having(SUNSET, SEA)).backUp([await small('Cat')])).file);
    const to = await having(...Array.from({ length: MAX_PALETTES - 1 }, (_, i) => palette(`${i}`, ['#123456', `#0000${10 + i}`])));
    const result = await to.restore(backup, { projects: backup.projects });
    expect([result.palettes, summaryOf(result), (await to.list()).length, await to.names()]).toEqual([TOO_MANY_PALETTES, '1 project restored', MAX_PALETTES - 1, ['Cat']]);
  });

  it('that can\'t be read don\'t keep the rest from being backed up', async () => {
    const from = await having(SEA);
    vi.spyOn(from.store, 'list').mockRejectedValue(new Error('no'));
    const made = await from.backUp([await small('Cat')]);
    expect([made.projects, made.palettes, made.lacksPalettes]).toEqual([1, 0, true]);
  });

  it('of a file are only those that are any, each once', async () => {
    const palettes = [null, { ...SEA, colours: 7 }, SEA, { ...SEA, name: 'Later' }, { ...SUNSET, colours: ['#fff', { hex: 'x' }], more: 1 }];
    expect((await opened(await withManifest((await (await having(SEA)).backUp()).file, { palettes }))).palettes).toEqual([{ ...SEA, name: 'Later' }, { ...SUNSET, colours: [{ hex: '#ffffff' }] }]);
  });

  it('are told of with the brushes, in words', () => {
    const none = { wanted: 0, projects: [], failed: [], brushesLeftOut: [], gradients: null, ended: null, isCancelled: false };
    expect([[1, null], [null, 1], [0, 2], [2, 0], [null, null], [null, 'too many']].map(([brushes, palettes]) => summaryOf({ ...none, brushes, palettes } as Restored))).toEqual([
      '1 brush added to yours', '1 palette added to yours', 'No brushes and 2 palettes added to yours', '2 brushes and no palettes added to yours', 'Nothing was restored', 'Nothing was restored']);
    expect([[1, 1, 1], [null, 0, 2], [null, null, 'too many']].map(([brushes, palettes, gradients]) => summaryOf({ ...none, brushes, palettes, gradients } as Restored))).toEqual([
      '1 brush, 1 palette and 1 gradient added to yours', 'No palettes and 2 gradients added to yours', 'Nothing was restored']);
  });
});

describe('gradients', () => {
  const gradient = (name: string, first: string, id = `id of ${name}`): GradientPreset => ({ id, name, stops: [{ at: 0, colour: first, alpha: 1 }, { at: 0.75, colour: 'fill', alpha: 0.5 }] });
  const DAWN = gradient('Dawn', '#ff0000'), DUSK = gradient('Dusk', '#0000ff');
  async function having(...gradients: GradientPreset[]) {
    const made = { ...await browser(), isFull: false };
    let stored = JSON.stringify(gradients);
    const shelf = new GradientShelf(() => true, () => {}), within = <T>(run: () => T) => {
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(key => (key === GRADIENTS_KEY ? stored : null));
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation((_, json) => {
        if (made.isFull) throw new Error('full');
        stored = json;
      });
      return run();
    };
    return {
      ...made, list: () => JSON.parse(stored) as GradientPreset[], damage: () => { stored = '{'; }, fill: () => { made.isFull = true; },
      backUp: async (projects: ProjectContents[] = []) => {
        for (const project of projects) await addProject(made.backend, project);
        const list = await made.list();
        return within(() => makeBackup({ projects: list, library: made.library, gradients: shelf, read: project => storedContents(made.backend, project.id) }));
      },
      restore: (backup: KetchupBackup, choice: Partial<RestoreChoice> = {}) => (
        within(() => restoreBackup(backup, { projects: [], brushes: false, gradients: true, ...choice }, { backend: made.backend, library: made.library, gradients: shelf }))),
    };
  }

  it('go into a backup and come out of it as they were, and once they are there nothing is added again', async () => {
    const made = await (await having(DAWN, DUSK)).backUp([await small('Cat')]), backup = await opened(made.file), to = await having();
    expect([made.projects, made.gradients, made.lacksGradients, backup.gradients, backup.unknown]).toEqual([1, 2, false, [DAWN, DUSK], []]);
    const result = await to.restore(backup);
    expect([result.gradients, summaryOf(result), to.list()]).toEqual([2, '2 gradients added to yours', [DAWN, DUSK]]);
    expect([(await to.restore(backup)).gradients, to.list()]).toEqual([0, [DAWN, DUSK]]);
  });

  it('are named in the file for older builds, which can do without them; without any the file is as it was', async () => {
    const cat = await small('Cat'), [none, some] = [await (await having()).backUp([cat]), await (await having(DAWN)).backUp([cat])].map(({ file }) => file);
    const { needs: _needs, saved: _saved, ...plain } = await manifestOf(none), { gradients, needs, saved: _savedToo, ...rest } = await manifestOf(some);
    expect([_needs, 'gradients' in plain]).toEqual([[], false]);
    expect([gradients, needs, rest]).toEqual([[DAWN], [{ feature: 'gradients', says: 'your gradients', essential: false }], plain]);
    const only = await (await having(DAWN)).backUp();
    expect([only.projects, only.brushes, only.palettes, only.gradients]).toEqual([0, 0, 0, 1]);
  });

  it('that are other ones here come in beside them, and none that is here under another name or is one of ours', async () => {
    const backup = await opened(await withManifest((await (await having(DAWN, DUSK)).backUp()).file, { gradients: [DAWN, DUSK, null, { ...GRADIENTS[3], id: 'x', name: 'Mine' }, { ...DUSK, id: 7 }] }));
    const changed = gradient('Dawn', '#00ff00'), renamed = { ...DUSK, name: 'Night' }, to = await having(changed, renamed);
    expect([(await to.restore(backup)).gradients, to.list().length]).toEqual([1, 3]);
    const [first, second, third] = to.list();
    expect([first, second, third]).toEqual([changed, renamed, { ...DAWN, id: third.id, name: 'Dawn 2' }]);
    expect(third.id).not.toBe(DAWN.id);
  });

  it('that make too many aren\'t added, nor any that there is no room for, which is said, and the projects are', async () => {
    const backup = await opened((await (await having(DAWN, DUSK)).backUp([await small('Cat')])).file);
    const full = await having(...Array.from({ length: MAX_GRADIENTS - 1 }, (_, i) => gradient(`${i}`, `#0000${10 + i % 90}`))), result = await full.restore(backup, { projects: backup.projects });
    expect([result.gradients, summaryOf(result), full.list().length, await full.names()]).toEqual([TOO_MANY_GRADIENTS, '1 project restored', MAX_GRADIENTS - 1, ['Cat']]);
    const to = await having();
    to.fill();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect([(await to.restore(backup, { projects: backup.projects })).gradients, to.list(), await to.names()]).toEqual(["They couldn't be stored in this browser.", [], ['Cat']]);
  });

  it('that can\'t be read don\'t keep the rest from being backed up', async () => {
    const from = await having(DAWN);
    from.damage();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const made = await from.backUp([await small('Cat')]);
    expect([made.projects, made.gradients, made.lacksGradients]).toEqual([1, 0, true]);
  });
});

describe('the size of what is chosen', () => {
  it('is what it takes in the file, and nearly all of that', async () => {
    const from = await having('A', 'B'), { brushes, blobs } = await brushSet(['Ink']);
    await from.library.addMissing(brushes, blobs);
    const { file } = await from.backUp(), backup = await opened(file);
    const all = sizeOfChoice(backup, { projects: backup.projects, brushes: true });
    const apart = [{ projects: backup.projects, brushes: false }, { projects: [], brushes: true }].map(choice => sizeOfChoice(backup, choice));
    expect(apart[0] + apart[1]).toBe(all);
    expect(Math.min(...apart)).toBeGreaterThan(0);
    expect(all).toBeLessThanOrEqual(file.size);
    expect(sizeOfChoice(backup, { projects: [], brushes: false })).toBe(0);
  });

  it('is compared with the room there is, where the browser says', async () => {
    const say = (estimate: unknown) => vi.stubGlobal('navigator', { storage: { estimate } });
    say(async () => ({ quota: 100, usage: 30 }));
    expect(await roomInStorage()).toBe(70);
    say(async () => ({ quota: 100, usage: 130 }));
    expect(await roomInStorage()).toBe(0);
    say(async () => ({}));
    expect(await roomInStorage()).toBeNull();
    vi.stubGlobal('navigator', {});
    expect(await roomInStorage()).toBeNull();
  });
});
