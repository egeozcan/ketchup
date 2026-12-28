import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FileProblem } from '../src/files/file-problem.ts';
import { openKetchupFile, writeBackup, type KetchupBackup } from '../src/files/ketchup-file.ts';
import { StorageQuotaError } from '../src/storage/errors.ts';
import type { Palette, ProjectMeta } from '../src/storage/types.ts';
import { dayAndMonth, sortableDay } from '../src/utils/dates.ts';
import { GRADIENTS_KEY, type GradientPreset } from '../src/utils/gradients.ts';
import { NO_ROOM_FOR_PALETTES } from '../src/utils/palettes.ts';
import { libraryContents, noBrushes, storedContents, type LibraryContents, type ProjectContents } from '../src/utils/project-contents.ts';
import { deserializeLayers } from '../src/utils/storage-serialization.ts';
import type { PixelLayer } from '../src/types.ts';
import { dialogOf, filesOf, project, type App } from './files-app.ts';
import { installPictures } from './pictures.ts';
import { FakeChannel, fakeLocks } from './tabs.ts';
import { SIDE, backendOf, installWholeApp, settle, start } from './whole-app.ts';

// Backing everything up and restoring from it, as a person does it.

installWholeApp();
let downloads: { name: string; file: Blob }[], urls: Map<string, Blob>;
beforeEach(() => {
  installPictures();
  downloads = [];
  urls = new Map();
  let n = 0;
  vi.stubGlobal('URL', Object.assign(URL, {
    createObjectURL: (blob: Blob) => { urls.set(`blob:${++n}`, blob); return `blob:${n}`; },
    revokeObjectURL: (url: string) => { urls.delete(url); },
  }));
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push({ name: this.download, file: urls.get(this.getAttribute('href')!)! });
  });
});

const app = async () => start(await backendOf());

/** What the command offers, once it is made or can't be. */
async function backUp(s: App) {
  s.context().projectCommand('back-up');
  const shown = dialogOf(s, 'save-file-dialog');
  await vi.waitFor(() => expect(shown.dialog._backup || shown.dialog._failed).toBeTruthy());
  await shown.dialog.updateComplete;
  const alert = () => shown.dialog.shadowRoot.querySelector('[role=alert].damaged')?.textContent.replace(/\s+/g, ' ').trim();
  return { ...shown, alert, async download() {
    shown.button('Download').click();
    await s.app.updateComplete;
    return { ...downloads.at(-1)!, backup: await openKetchupFile(downloads.at(-1)!.file) as KetchupBackup };
  } };
}
const pixel = async ({ state, blobs }: ProjectContents, n: number) => {
  const { layers } = await deserializeLayers(state.layers, state.canvasWidth, state.canvasHeight, { get: async (ref: string) => blobs.get(ref as never)! } as never);
  return [...(layers.at(-1) as PixelLayer).canvas.getContext('2d')!.getImageData(n % SIDE, Math.floor(n / SIDE), 1, 1).data];
};
const inBackup = ({ projects }: KetchupBackup, name: string) => projects.find(project => project.meta.name === name)!;

const NO_LIBRARY: LibraryContents = { brushes: noBrushes(), blobs: new Map(), unread: [] };
const DAY = 86_400_000;
/** A backup of small projects of these names, each changed a day before the one before it. */
async function backupOf(names: readonly string[], library = NO_LIBRARY) {
  const projects = await Promise.all(names.map(async (name, i) => {
    const contents = await project(name);
    return { ...contents, meta: { id: `id of ${name}`, name, createdAt: 1e12, updatedAt: Date.now() - i * DAY } };
  }));
  return new File([(await writeBackup(projects, library)).file], 'backup.ketchup');
}

/** What the dialog has of a backup. */
function listOf(s: App) {
  const shown = dialogOf(s, 'open-file-dialog'), root = shown.dialog.shadowRoot as ShadowRoot;
  const boxes = () => [...root.querySelectorAll<HTMLInputElement>('input[type=checkbox]')];
  const textOf = (box: HTMLInputElement, by: string) => root.querySelector(`#${box.getAttribute(by)}`)!.textContent!.replace(/\s+/g, ' ').trim();
  const name = (box: HTMLInputElement) => textOf(box, 'aria-labelledby');
  return {
    ...shown, root, boxes,
    rows: () => boxes().map(box => [name(box), textOf(box, 'aria-describedby'), box.indeterminate ? 'some' : box.checked]),
    async tick(label: string) {
      boxes().find(box => name(box) === label)!.click();
      await shown.dialog.updateComplete;
    },
    title: () => root.querySelector('h2')!.textContent!.trim(),
    primary: () => root.querySelector('.primary') as HTMLButtonElement,
    restored: () => [...root.querySelectorAll('.done')].map(row => row.textContent!.replace(/\s+/g, ' ').trim()),
    /** Chooses the file and waits for its list. */
    async shows(file: File) {
      filesOf(s).choose(file);
      await vi.waitFor(() => expect(shown.dialog._chosen).not.toBeNull());
      await shown.dialog.updateComplete;
    },
    async done() {
      await vi.waitFor(() => expect(shown.dialog._restored).not.toBeNull());
      await shown.dialog.updateComplete;
    },
  };
}
const press = (on: EventTarget, key: string) => on.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, composed: true, cancelable: true }));

const ink = (s: App) => s.app._library.add([{ name: 'Ink', mask: { width: 8, height: 8, alpha: Uint8Array.from({ length: 64 }, (_, i) => i * 4) } }]);

describe('backing up', () => {
  it('has every project as stored, the open one saved first, and the brushes', async () => {
    const s = await app();
    s.draw(3);
    await s.create('Cat');
    await ink(s);
    s.draw(5);
    const order: string[] = [];
    for (const name of ['finishStroke', 'commitPendingText']) vi.spyOn(s.app.canvas, name).mockImplementation(() => { order.push(name); });
    const { text, download, dialog } = await backUp(s);
    expect(order).toEqual(['finishStroke', 'commitPendingText']);
    expect(text()).toMatch(/^Back up all projects.*[\d.]+ KB2 projects, 1 brush With their time-lapses \([\d.]+ KB\) Undo steps stay on this device\./);
    const { name, backup } = await download();
    expect(name).toBe(`Ketchup backup ${sortableDay()}.ketchup`);
    expect(dialog.open).toBe(false);
    expect(s.notice()!.textContent).toContain(`Saved \u201c${name}\u201d. Look in your downloads.`);
    expect(await pixel(await inBackup(backup, 'Untitled').read(), 3)).toEqual([3, 0, 255, 200]);
    expect(await pixel(await inBackup(backup, 'Cat').read(), 5)).toEqual([5, 0, 255, 200]);
    expect(backup.projects.map(({ meta: { id } }) => id)).toEqual((await s.app._backend.projects.list() as ProjectMeta[]).map(({ id }) => id));
    expect(backup.brushes.presets.map(({ name }) => name)).toEqual(['Ink']);
    expect(s.app._dirty).toBe(false);
  });

  it('has the open one as it is on screen where storage doesn\u2019t take it', async () => {
    const s = await app();
    await s.create('Cat');
    s.draw(1);
    await s.save();
    vi.spyOn(s.app._backend.state, 'save').mockRejectedValue(new StorageQuotaError('full'));
    s.draw(7);
    await s.save();
    const { backup } = await (await backUp(s)).download();
    const contents = await inBackup(backup, 'Cat').read();
    expect([await pixel(contents, 1), await pixel(contents, 7)]).toEqual([[1, 0, 255, 200], [7, 0, 255, 200]]);
    expect(backup.projects).toHaveLength(2);
  });

  it('names what can\u2019t be read and has the rest, or says why there is none', async () => {
    const s = await app();
    await s.create('Cat');
    await s.create('Dog');
    const { get } = s.app._backend.state, lost = new Set(['Cat']), all: ProjectMeta[] = await s.app._backend.projects.list();
    vi.spyOn(s.app._backend.state, 'get').mockImplementation(async (id: unknown) => {
      if (lost.has(all.find(project => project.id === id)!.name)) throw new Error('unreadable');
      return get.call(s.app._backend.state, id);
    });
    const shown = await backUp(s);
    expect(shown.alert()).toBe('The project \u201cCat\u201d is not in the file, as it can\'t be read.');
    expect(shown.text()).toContain('2 projects');
    expect((await shown.download()).backup.projects.map(({ meta: { name } }) => name)).toEqual(['Dog', 'Untitled']);

    for (const { name } of all) lost.add(name);
    const failed = await backUp(s);
    expect(failed.alert() ?? failed.text()).toContain('None of your projects can be read, so there is no backup of them.');
    lost.clear();
    failed.button('Try again').click();
    await vi.waitFor(() => expect(failed.dialog._backup).not.toBeNull());
    await failed.dialog.updateComplete;
    expect(failed.text()).toContain('3 projects');
  });

  it('names one of which a part is gone, which restoring it would be too late for', async () => {
    const s = await app();
    await s.create('Cat');
    const { state } = s.app._backend, { id } = s.app._currentProject;
    await s.create('Dog');
    const record = await state.get(id);
    await state.save({ ...record, layers: [...record.layers, { ...record.layers[0], id: 'gone', imageBlobRef: 'gone' }] });
    const shown = await backUp(s);
    expect(shown.alert()).toBe('Part of the project \u201cCat\u201d can\'t be read. The file has the rest.');
    expect(shown.text()).toContain('3 projects');
  });

  it('is called off by closing, and has its own name again where none is typed', async () => {
    const s = await app(), list = vi.spyOn(s.app._backend.projects, 'list');
    s.context().projectCommand('back-up');
    const { dialog, button } = dialogOf(s, 'save-file-dialog');
    await vi.waitFor(() => expect(list).toHaveBeenCalled());
    button('Cancel').click();
    await settle();
    expect([dialog.open, dialog._backup, dialog._failure]).toEqual([false, null, null]);

    const shown = await backUp(s), field = shown.dialog.shadowRoot.querySelector('#name');
    field.value = ' .ketchup';
    field.dispatchEvent(new Event('input'));
    expect((await shown.download()).name).toBe(`Ketchup backup ${sortableDay()}.ketchup`);
  });

  it('is there for a tab that only shows its project, not embedded nor before work is kept that storage hasn\u2019t', async () => {
    vi.stubGlobal('BroadcastChannel', FakeChannel);
    fakeLocks();
    const backend = await backendOf(), s = await start(backend);
    s.draw(4);
    await s.save();
    const other = await start(backend);
    await vi.waitFor(() => expect(other.app._readOnly).toBe(true));
    const { backup } = await (await backUp(other)).download();
    expect(await pixel(await backup.projects[0].read(), 4)).toEqual([4, 0, 255, 200]);
    FakeChannel.open.clear();

    s.app._stranded = true;
    s.context().projectCommand('back-up');
    await s.app.updateComplete;
    expect(dialogOf(s, 'save-file-dialog').dialog.open).toBe(false);
    s.app._stranded = false;
    const host = await start();
    host.context().projectCommand('back-up');
    expect(dialogOf(host, 'save-file-dialog').dialog.open).toBe(false);
  });
});

describe('the list of a backup', () => {
  it('has a box for each project, ticked where it isn\u2019t here, and one for the brushes', async () => {
    const s = await app(), list = listOf(s);
    await ink(s);
    await s.create('Cat');
    const file = new File([(await (await backUp(s)).download()).file], 'mine.ketchup');
    // Since then Cat has changed, a day ago, and Untitled is gone, with the brush.
    const cat = s.app._currentProject, yesterday = Date.now() - DAY;
    s.context().deleteProject((await s.app._backend.projects.list() as ProjectMeta[]).find(({ name }) => name === 'Untitled')!.id);
    await vi.waitFor(async () => expect(await s.names()).toEqual(['Cat']));
    await s.app._library.removePreset(s.app._library.presets[0].id);
    vi.spyOn(s.app._backend.projects, 'list').mockResolvedValue([{ ...cat, updatedAt: yesterday }]);
    await list.shows(file);
    const today = dayAndMonth(Date.now()), facts = expect.stringMatching(new RegExp(`^\\d+ (B|KB) \u00b7 ${today}$`));
    expect(list.title()).toBe('Restore from a backup');
    expect(list.text()).toContain(`mine.ketchup, saved ${today}`);
    expect(list.rows()).toEqual([
      ['Your brushes (1)', 'Adds those that aren\u2019t here', true],
      ['All projects', '1 of 2', 'some'],
      ['Cat', expect.stringMatching(new RegExp(`${today} ?Here too, changed ${dayAndMonth(yesterday)}$`)), false],
      ['Untitled', facts, true],
    ]);
    expect(list.primary().textContent!.trim()).toBe('Restore 1 project');

    await list.tick('All projects');
    expect(list.rows().map(row => row[2])).toEqual([true, true, true, true]);
    expect(list.primary().textContent!.trim()).toBe('Restore 2 projects');
    await list.tick('All projects');
    expect(list.primary().textContent!.trim()).toBe('Restore your brushes');
    await list.tick('Your brushes (1)');
    expect([list.primary().textContent!.trim(), list.primary().getAttribute('aria-disabled')]).toEqual(['Restore', 'true']);
    list.primary().click();
    expect(list.dialog._chosen).not.toBeNull();
    list.button('Cancel').click();
    await s.app.updateComplete;
    expect([list.dialog.open, list.dialog.busy, s.name()]).toEqual([false, false, 'Cat']);
    // Neither pictures nor anything else are left of it.
    expect([...urls.values()].filter(({ type }) => type.startsWith('image/'))).toEqual([]);
  });

  it('is gone through by arrow keys, and Enter restores', async () => {
    const s = await app(), list = listOf(s);
    await list.shows(await backupOf(['A', 'B', 'C']));
    const at = () => list.boxes().indexOf(list.root.activeElement as HTMLInputElement);
    expect(at()).toBe(0); // All projects
    expect(['ArrowDown', 'ArrowDown', 'End', 'ArrowUp', 'Home'].map(key => { press(list.root.activeElement!, key); return at(); })).toEqual([1, 2, 3, 2, 0]);
    await list.dialog.updateComplete;
    press(list.root.activeElement!, 'ArrowDown');
    press(list.root.activeElement!, 'ArrowDown');
    await list.dialog.updateComplete;
    // Tab leaves a list of a thousand in one step, and comes back to where one was.
    expect(list.boxes().map(box => box.tabIndex)).toEqual([0, -1, 0, -1]);
    await list.tick('B');
    press(list.root.activeElement!, 'Enter');
    await list.done();
    expect(list.title()).toBe('2 projects restored');
    expect(await s.names()).toEqual(['A', 'C', 'Untitled']);
  });

  it('says what can\u2019t be restored, and what there may be no room for', async () => {
    const s = await app(), list = listOf(s), file = await backupOf(['A', 'B']);
    const backup = await openKetchupFile(file) as KetchupBackup;
    backup.projects[1] = { ...backup.projects[1], isDamaged: true };
    backup.unknown = ['time travel'];
    s.app._openFileDialog.start('b.ketchup');
    void s.app._openFileDialog.choose({ backup, here: new Map(), lacksBrushes: false, free: 5 });
    await s.app._openFileDialog.updateComplete;
    expect(list.text()).toContain('This file was made by a newer Ketchup. Without the update these are missing: time travel.');
    expect(list.text()).toContain('The project \u201cB\u201d is damaged and can\'t be restored.');
    expect(list.rows().map(([name]) => name)).toEqual(['A']); // nothing to choose all of
    expect(list.text()).toMatch(/These need \d+ (B|KB); about 5 bytes are free\./);
    await list.tick('A');
    expect(list.text()).not.toContain('These need');
  });
});

describe('the palettes', () => {
  const SEA: Palette = { id: 'sea', name: 'Sea', colours: [{ hex: '#0000ff' }], changed: 1 };

  it('are in a backup, a line of its list ticked where one is missing, and come back with a button of their own', async () => {
    const s = await app(), list = listOf(s);
    await s.context().putPalettes([SEA, { ...SEA, id: 'empty', name: 'Empty', colours: [] }]);
    const made = await backUp(s), { file: blob, backup } = await made.download(), file = new File([blob], 'mine.ketchup');
    expect(backup.palettes.map(({ name }) => name)).toEqual(['Sea', 'Empty']);
    await list.shows(file);
    expect(list.rows()[0]).toEqual(['Your palettes (2)', 'All of them are here', false]);
    list.button('Cancel').click();
    await s.context().deletePalette('sea');
    await list.shows(file);
    expect([list.rows()[0], list.primary().textContent!.trim()]).toEqual([['Your palettes (2)', 'Adds those that aren\u2019t here', true], 'Restore your palettes']);
    list.primary().click();
    await list.done();
    expect([list.title(), s.context().palettes.map(({ name }: Palette) => name)]).toEqual(['1 palette added to yours', ['Empty', 'Sea']]);
  });

  it('are told of beside the projects, also why they couldn\u2019t be restored', async () => {
    const s = await app(), list = listOf(s), file = new File([(await writeBackup([await project('Cat')], { ...NO_LIBRARY, palettes: [SEA] })).file], 'b.ketchup');
    await list.shows(file);
    expect(list.primary().textContent!.trim()).toBe('Restore 1 project');
    list.primary().click();
    await list.done();
    expect([list.title(), list.text()]).toEqual(['1 project restored', expect.stringContaining('1 palette added to yours.')]);
    list.button('Close').click();
    await s.context().deletePalette('sea');
    vi.spyOn(s.app._backend.palettes, 'put').mockRejectedValue(new StorageQuotaError('full'));
    await list.shows(file);
    await list.tick('Cat');
    list.primary().click();
    await list.done();
    expect(list.text()).toContain(`Your palettes were not restored. ${NO_ROOM_FOR_PALETTES}`);
  });

  it('say so in the dialog for a backup, and where they can\u2019t be read', async () => {
    const s = await app();
    await s.context().putPalettes([SEA]);
    const first = await backUp(s);
    expect(first.text()).toContain('1 project, 1 palette');
    first.button('Cancel').click();
    vi.spyOn(s.app._backend.palettes, 'list').mockRejectedValue(new Error('no'));
    expect((await backUp(s)).alert()).toBe("Your palettes can't be read now, so they aren't in the file.");
  });
});

describe('the gradients', () => {
  const STOPS = [{ at: 0, colour: '#ff0000', alpha: 1 }, { at: 1, colour: '#0000ff', alpha: 0.5 }];
  afterEach(() => localStorage.removeItem(GRADIENTS_KEY));

  it('are in a backup as the palettes are, and come back with a tick of their own', async () => {
    const s = await app(), list = listOf(s), names = () => s.context().gradients.map(({ name }: GradientPreset) => name);
    s.context().saveGradient(STOPS);
    const made = await backUp(s);
    expect(made.text()).toContain('1 project, 1 gradient');
    const file = new File([(await made.download()).file], 'mine.ketchup');
    await list.shows(file);
    expect(list.rows()[0]).toEqual(['Your gradients (1)', 'All of them are here', false]);
    list.button('Cancel').click();
    s.context().removeGradient(s.context().gradients[0].id);
    await list.shows(file);
    expect([list.rows()[0], list.primary().textContent!.trim()]).toEqual([['Your gradients (1)', 'Adds those that aren\u2019t here', true], 'Restore your gradients']);
    list.primary().click();
    await list.done();
    expect([list.title(), names()]).toEqual(['1 gradient added to yours', ['Red to blue']]);
  });

  it('are told of beside the projects where they couldn\u2019t be restored or read', async () => {
    const s = await app(), list = listOf(s), own = { id: 'x', name: 'Mine', stops: STOPS };
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await list.shows(new File([(await writeBackup([await project('Cat')], { ...NO_LIBRARY, gradients: [own] })).file], 'b.ketchup'));
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    list.primary().click();
    await list.done();
    vi.restoreAllMocks();
    expect([list.title(), list.text()]).toEqual(['1 project restored', expect.stringContaining("Your gradients were not restored. They couldn't be stored in this browser.")]);
    list.button('Close').click();
    localStorage.setItem(GRADIENTS_KEY, '{');
    expect((await backUp(s)).alert()).toBe("Your gradients can't be read now, so they aren't in the file.");
  });
});

describe('restoring', () => {
  it('brings the projects into the list, each to be opened from there, and leaves the open one be', async () => {
    vi.stubGlobal('BroadcastChannel', FakeChannel);
    fakeLocks();
    const s = await app(), other = await start(s.app._backend), list = listOf(s);
    s.draw(2);
    // Before the count, since a save is announced to the other tab as well.
    await s.save();
    clearTimeout(s.app._saveAnnounceTimer);
    s.app._saveAnnounceTimer = undefined;
    s.app._lastSaveAnnounce = Date.now();
    await settle();
    const looks = s.looks(), refresh = vi.spyOn(other.app, '_refreshProjects');
    await ink(s);
    const library = await libraryContents(s.app._library);
    await s.app._library.removePreset(s.app._library.presets[0].id);
    await list.shows(await backupOf(['A', 'B'], library));
    list.primary().click();
    await list.done();
    expect([list.title(), list.dialog.busy]).toEqual(['2 projects restored', false]);
    expect(list.text()).toContain('1 brush added to yours.');
    expect(list.restored()).toEqual(['A Open', 'B Open']);
    expect([s.name(), s.looks()]).toEqual(['Untitled', looks]);
    expect(s.app._projectList.map(({ name }: ProjectMeta) => name).sort()).toEqual(['A', 'B', 'Untitled']);
    expect(s.app._library.presets.map(({ name }: { name: string }) => name)).toEqual(['Ink']);
    await settle();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(other.app._library.presets).toHaveLength(1);

    list.root.querySelector<HTMLButtonElement>('[aria-label="Open B"]')!.click();
    await s.opened();
    await vi.waitFor(() => expect(s.name()).toBe('B'));
    expect(list.dialog.open).toBe(false);
    FakeChannel.open.clear();
  });

  it('has one that is open here come as a copy beside it', async () => {
    const s = await app(), list = listOf(s);
    s.draw(9);
    const file = new File([(await (await backUp(s)).download()).file], 'mine.ketchup');
    s.draw(10);
    const looks = s.looks();
    await list.shows(file);
    expect(list.rows()[0][2]).toBe(false);
    await list.tick('Untitled');
    list.primary().click();
    await list.done();
    expect(list.restored()).toEqual(['Untitled 2 Open']);
    expect([s.name(), s.looks()]).toEqual(['Untitled', looks]);
    const copy = (await s.app._backend.projects.list() as ProjectMeta[]).find(({ name }) => name === 'Untitled 2')!;
    const contents = await storedContents(s.app._backend, copy.id);
    expect([await pixel(contents, 9), await pixel(contents, 10)]).toEqual([[9, 0, 255, 200], [255, 255, 255, 255]]);
  });

  it('is called off in the middle: what is there by then stays, and is told', async () => {
    const s = await app(), list = listOf(s), add = s.app._backend.addProject.bind(s.app._backend);
    let go!: () => void, n = 0;
    vi.spyOn(s.app._backend, 'addProject').mockImplementation(async (...args: unknown[]) => {
      if (++n === 3) await new Promise<void>(resolve => { go = resolve; });
      return add(...args);
    });
    await list.shows(await backupOf(['A', 'B', 'C', 'D']));
    list.primary().click();
    await vi.waitFor(() => expect(n).toBe(3));
    await list.dialog.updateComplete;
    expect(list.title()).toBe('Restoring 4 projects');
    expect(list.text()).toContain('Restoring \u201cC\u201d (3 of 4)');
    list.root.querySelector('dialog')!.dispatchEvent(new Event('cancel', { cancelable: true })); // Escape
    await list.dialog.updateComplete;
    expect(list.button('Stopping\u2026').getAttribute('aria-disabled')).toBe('true');
    go();
    await list.done();
    expect([list.title(), list.restored()]).toEqual(['2 of 4 projects restored', ['A Open', 'B Open']]);
    expect(await s.names()).toEqual(['A', 'B', 'Untitled']);
    list.button('Close').click();
    expect(list.dialog.open).toBe(false);
  });

  it('closes where it was called off before anything was restored', async () => {
    const s = await app(), list = listOf(s), read = vi.spyOn(s.app._backend, 'addProject');
    let go!: () => void;
    read.mockImplementation(async (_contents: unknown, signal: unknown) => {
      await new Promise<void>(resolve => { go = resolve; });
      (signal as AbortSignal).throwIfAborted();
    });
    await list.shows(await backupOf(['A']));
    list.primary().click();
    await vi.waitFor(() => expect(go).toBeDefined());
    list.button('Cancel').click();
    go();
    await vi.waitFor(() => expect(list.dialog.open).toBe(false));
    expect([await s.names(), s.notice()]).toEqual([['Untitled'], null]);
  });

  it('says that storage is full, with what there was room for', async () => {
    const s = await app(), list = listOf(s), add = s.app._backend.addProject.bind(s.app._backend);
    let n = 0;
    vi.spyOn(s.app._backend, 'addProject').mockImplementation(async (...args: unknown[]) => {
      if (++n > 1) throw new StorageQuotaError('full');
      return add(...args);
    });
    await list.shows(await backupOf(['A', 'B', 'C']));
    list.primary().click();
    await list.done();
    expect(list.text()).toMatch(/^1 of 3 projects restored.*Storage is full\./);
    expect(list.restored()).toEqual(['A Open']);
  });

  it('goes on while another tab takes the open project, and ends as a newer Ketchup closes storage', async () => {
    vi.stubGlobal('BroadcastChannel', FakeChannel);
    fakeLocks();
    const s = await app(), list = listOf(s), add = s.app._backend.addProject.bind(s.app._backend), waiting: (() => void)[] = [];
    vi.spyOn(s.app._backend, 'addProject').mockImplementation(async (contents: unknown, signal: unknown) => {
      await new Promise<void>(resolve => { waiting.push(resolve); });
      (signal as AbortSignal).throwIfAborted();
      return add(contents, signal);
    });
    await list.shows(await backupOf(['A', 'B', 'C']));
    s.app._readOnly = true;
    await s.app.updateComplete;
    expect(list.dialog.open).toBe(true);
    list.primary().click();
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    s.app._handingOver = true;
    await s.app.updateComplete;
    s.app._handingOver = s.app._readOnly = false;
    expect(list.dialog.open).toBe(true);
    waiting[0]();
    await vi.waitFor(() => expect(waiting).toHaveLength(2));

    const closed = s.app._onStorageVersionChange();
    await s.app.updateComplete;
    expect(list.dialog.open).toBe(false);
    waiting[1]();
    await closed;
    await settle();
    expect(s.app._storageClosed).toBe(true);
    expect(waiting).toHaveLength(2);
    expect(await s.names()).toEqual(['A', 'Untitled']);
    FakeChannel.open.clear();
  });

  it('isn\u2019t for a host, which opens one project', async () => {
    const host = await start(), looks = host.looks();
    await expect(host.app.openProject(await backupOf(['A', 'B']))).rejects.toThrow(FileProblem);
    expect(host.looks()).toBe(looks);
  });
});

describe('dates', () => {
  afterEach(() => { vi.useRealTimers(); });
  it('have the year where it isn\u2019t this one, and go by the clock on the wall', () => {
    const now = new Date(2026, 11, 25, 23, 59);
    expect(dayAndMonth(new Date(2026, 0, 3).getTime(), now)).toBe('3 January');
    expect(dayAndMonth(new Date(2025, 11, 20).getTime(), now)).toBe('20 December 2025');
    expect(sortableDay(now)).toBe('2026-12-25');
    expect(sortableDay(new Date(2027, 0, 1))).toBe('2027-01-01');
  });
});
