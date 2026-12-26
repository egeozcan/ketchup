import { beforeEach, describe, expect, it, vi } from 'vitest';
import { copyFileName, describeContents } from '../src/components/save-file-dialog.ts';
import { openKetchupFile, readKetchupFile, type KetchupBackup } from '../src/files/ketchup-file.ts';
import { IndexedDBBackend } from '../src/storage/indexeddb/indexeddb-backend.ts';
import { StorageNotFoundError, StorageQuotaError } from '../src/storage/errors.ts';
import type { Layer, PixelLayer } from '../src/types.ts';
import { storedContents } from '../src/utils/project-contents.ts';
import { deserializeLayers } from '../src/utils/storage-serialization.ts';
import { everything } from './contents.ts';
import { dialogOf, fileOf, filesOf, press, project, type App } from './files-app.ts';
import { installPictures, png } from './pictures.ts';
import { SIDE, backendOf, installWholeApp, settle, start } from './whole-app.ts';

// A copy of a project saved to a file by the person: the dialog, what is in
// the file, and the way out it is where nothing can be stored.

installWholeApp();
let downloads: { name: string; file: Blob }[];
beforeEach(() => {
  installPictures();
  downloads = [];
  const urls = new Map<string, Blob>();
  vi.stubGlobal('URL', Object.assign(URL, {
    createObjectURL: (blob: Blob) => { urls.set(`blob:${urls.size}`, blob); return `blob:${urls.size - 1}`; },
    revokeObjectURL: () => {},
  }));
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push({ name: this.download, file: urls.get(this.getAttribute('href')!)! });
  });
});

const app = async () => start(await backendOf());
/** The dialog once the file is made, or can't be. */
async function ready(s: App) {
  const shown = dialogOf(s, 'save-file-dialog');
  await vi.waitFor(() => expect(shown.dialog._copy || shown.dialog._failed).toBeTruthy());
  await settle();
  await shown.dialog.updateComplete;
  return shown;
}
/** Downloads what the dialog offers, by its own button, and reads it. */
async function download(s: App, label = 'Download') {
  const { dialog, button } = await ready(s);
  button(label).click();
  expect(dialog.open).toBe(false);
  await s.app.updateComplete;
  const { name, file } = downloads.at(-1)!;
  return { name, contents: (await readKetchupFile(file)).contents };
}
const pixel = async ({ state, blobs }: Awaited<ReturnType<typeof download>>['contents'], n: number) => {
  const { layers } = await deserializeLayers(state.layers, state.canvasWidth, state.canvasHeight, { get: async (ref: string) => blobs.get(ref as never)! } as never);
  return [...(layers.at(-1) as PixelLayer).canvas.getContext('2d')!.getImageData(n % SIDE, Math.floor(n / SIDE), 1, 1).data];
};
const inBanner = (s: App) => [...s.app.shadowRoot.querySelectorAll('.save-banner button')] as HTMLButtonElement[];
const labels = (buttons: HTMLButtonElement[]) => buttons.map(b => b.textContent!.trim());

describe('a copy of a project', () => {
  it('has all that is stored of the open one, and says what goes along', async () => {
    const s = await app(), files = filesOf(s);
    const wanted = await everything(), [layers, stamps] = [wanted.state.layers.filter(l => l.kind !== 'group').length, wanted.stamps.length];
    await files.pick(await fileOf(wanted));
    expect(s.name()).toBe('Dragon');
    s.app._notice = '';
    s.context().projectCommand('save-copy');
    const { text } = await ready(s);
    expect(text()).toContain(`${layers} layers, ${stamps} recent stamps, brush \u201cLeaf\u201d`);
    expect(text()).toMatch(/Save a copy to a file.*[\d.]+ [KM]B.*Undo steps stay on this device\./);
    const { name, contents } = await download(s);
    expect(name).toBe('Dragon.ketchup');
    expect(s.notice()!.textContent).toContain('Saved \u201cDragon.ketchup\u201d. Look in your downloads.');
    // (`live-contents.test.ts` compares it to the byte with what is stored.)
    const parts = ({ state, stamps, brushes }: typeof contents) => ({
      layers: state.layers.map(({ id, name, kind, parent, clipped, mask }) => ({ id, name, kind, parent, clipped, masked: !!mask })),
      active: state.activeLayerId, selected: !!state.selection, tools: state.toolSettings, stamps: stamps.map(({ createdAt }) => createdAt), brush: brushes.presets[0].id,
    });
    const stored = await storedContents(s.app._backend, s.app._currentProject.id, s.app._library);
    expect(parts(contents)).toEqual(parts(stored));
    expect(contents.state.layers).toHaveLength(wanted.state.layers.length);
    expect(contents.meta.createdAt).toBe(wanted.meta.createdAt);
  }, 30_000);

  it('of one that isn\u2019t open is of what is stored, and leaves the open one be', async () => {
    const s = await app();
    s.draw(3);
    await s.save();
    const { id } = s.app._currentProject;
    await s.create('Other');
    const looks = s.looks();
    s.context().projectCommand('save-copy', id);
    const { name, contents } = await download(s);
    expect(name).toBe('Untitled.ketchup');
    expect(await pixel(contents, 3)).toEqual([3, 0, 255, 200]);
    expect([s.name(), s.looks()]).toEqual(['Other', looks]);
  });

  it('has what is on screen, typed text and a stroke under way with it', async () => {
    const s = await app(), order: string[] = [];
    for (const name of ['finishStroke', 'commitPendingText']) {
      const real = s.app.canvas[name].bind(s.app.canvas);
      s.app.canvas[name] = () => { order.push(name); if (name === 'finishStroke') s.draw(5); real(); };
    }
    s.context().projectCommand('save-copy');
    expect(order).toEqual(['finishStroke', 'commitPendingText']);
    expect(await pixel((await download(s)).contents, 5)).toEqual([5, 0, 255, 200]);
  });

  it.each(['save-copy', 'back-up'] as const)('has what is being done to a group, as it shows (%s)', async command => {
    const s = await app(), pixels = (layers: Layer[]) => [...(layers.find(l => l.name === 'Dots') as PixelLayer).canvas.getContext('2d')!.getImageData(0, 0, SIDE, SIDE).data].join();
    s.context().renameLayer(s.context().addLayer(), 'Dots');
    await s.app.updateComplete;
    s.draw(5);
    s.context().layerCommand('group');
    await s.app.updateComplete;
    const before = pixels(s.layers());
    s.context().selectionCommand('transform');
    s.app.canvas.setTransformValue('x', 40);
    expect(s.app.canvas.transformsGroup).toBe(true);
    s.context().projectCommand(command);
    let state, blobs;
    if (command === 'save-copy') ({ state, blobs } = (await download(s)).contents);
    else {
      const { dialog, button } = dialogOf(s, 'save-file-dialog');
      await vi.waitFor(() => expect(dialog._backup).toBeTruthy());
      await dialog.updateComplete;
      button('Download').click();
      const { projects: [project] } = await openKetchupFile(downloads.at(-1)!.file) as KetchupBackup;
      ({ state, blobs } = await project.read());
    }
    const { layers } = await deserializeLayers(state.layers, SIDE, SIDE, { get: async (ref: string) => blobs.get(ref as never)! } as never);
    expect(pixels(layers)).not.toBe(before);
    expect(pixels(layers)).toBe(pixels(s.layers()));
    expect((layers.find(l => l.name === 'Dots') as PixelLayer).canvas.getContext('2d')!.getImageData(40, 0, 1, 1).data[3]).toBe(200);
    // As a step, like typed text.
    expect(s.app.canvas.isTransformActive()).toBe(false);
    s.app.canvas.undo();
    expect(pixels(s.layers())).toBe(before);
  });

  it('is called what it was called the last time, as long as the project keeps its name', async () => {
    const s = await app();
    const type = async (name: string) => {
      const { dialog } = await ready(s), field = dialog.shadowRoot.querySelector('#name');
      const was = field.value;
      field.value = name;
      field.dispatchEvent(new Event('input'));
      await dialog.updateComplete;
      return was;
    };
    s.context().projectCommand('save-copy');
    expect(await type(' For: Ann .ketchup')).toBe('Untitled');
    expect((await download(s)).name).toBe('For- Ann.ketchup');
    s.context().projectCommand('save-copy');
    expect(await type('x')).toBe('For- Ann');
    dialogOf(s, 'save-file-dialog').button('Cancel').click();
    s.context().renameProject(s.app._currentProject.id, 'Dragon');
    await vi.waitFor(() => expect(s.name()).toBe('Dragon'));
    s.context().projectCommand('save-copy');
    expect(await type('x')).toBe('Dragon');
  });

  it('is made while the dialog is up, and called off with it', async () => {
    const s = await app();
    const { dialog, button, text } = dialogOf(s, 'save-file-dialog');
    let goOn!: () => void;
    vi.spyOn(s.app, '_flushPendingSaveAndWait').mockReturnValue(new Promise<void>(resolve => { goOn = resolve; }));
    s.context().projectCommand('save-copy');
    await dialog.updateComplete;
    await dialog.updateComplete;
    expect(text()).toContain('Saving the project\u2026');
    expect(button('Download').getAttribute('aria-disabled')).toBe('true');
    button('Download').click();
    expect(downloads).toEqual([]);
    const live = vi.spyOn(s.app, '_liveContents');
    button('Cancel').click();
    goOn();
    await settle();
    expect(live).not.toHaveBeenCalled();
    expect(dialog._copy).toBeNull();
  });

  it('leaves out what can\u2019t be read, and says so', async () => {
    const s = await app(), files = filesOf(s);
    await files.pick(await fileOf(await project('Dragon', 2)));
    const { id } = s.app._currentProject;
    await s.create('Other');
    const { layers } = await s.app._backend.state.get(id), get = s.app._backend.blobs.get.bind(s.app._backend.blobs);
    s.app._backend.blobs.get = async (ref: string) => {
      if (ref === layers[1].imageBlobRef) throw new StorageNotFoundError('gone');
      return get(ref);
    };
    s.context().projectCommand('save-copy', id);
    const { text } = await ready(s);
    await vi.waitFor(() => expect(text()).toContain("Part of this project can't be read: the layer \u201cDragon 1\u201d."));
    const { contents } = await download(s, 'Save what can be read');
    expect(await pixel(contents, 5)).toEqual([0, 0, 0, 0]);
    expect(contents.state.layers).toHaveLength(2);
  });

  it('says why there is none, and tries again', async () => {
    const s = await app();
    const live = vi.spyOn(s.app, '_liveContents').mockRejectedValueOnce(new RangeError('no memory'));
    s.context().projectCommand('save-copy');
    const { text, button } = await ready(s);
    expect(text()).toContain("There isn't enough memory to make the file.");
    button('Try again').click();
    await vi.waitFor(() => expect(button('Download')).toBeDefined());
    expect(live).toHaveBeenCalledTimes(2);
    await download(s);
  });

  it('can be shared where the device can take it, with another press if the first was too long ago', async () => {
    const s = await app(), share = vi.fn(async (_: { files: File[] }) => {});
    s.context().projectCommand('save-copy');
    const { dialog, button, text } = await ready(s);
    expect(button('Share\u2026')).toBeUndefined();
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(pointer: coarse)', addEventListener() {}, removeEventListener() {} }));
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { share, canShare: ({ files }: { files: File[] }) => files[0].name.endsWith('.ketchup') }));
    dialog.requestUpdate();
    await dialog.updateComplete;
    for (const [error, says] of [['NotAllowedError', 'Press Share again'], ['DataError', 'Download it instead'], ['AbortError', '']]) {
      share.mockRejectedValueOnce(new DOMException('', error));
      button('Share\u2026').click();
      await settle();
      expect(dialog.open).toBe(true);
      if (says) expect(text()).toContain(says);
      else expect(dialog.shadowRoot.querySelector('.failure')?.textContent?.trim() ?? '').toBe('');
    }
    button('Share\u2026').click();
    await settle();
    expect(dialog.open).toBe(false);
    expect(share.mock.lastCall![0].files[0].name).toBe('Untitled.ketchup');
    expect(downloads).toEqual([]);
  });
});

describe('where nothing can be stored', () => {
  /** A stroke that no save takes. */
  async function unsaved(s: App, err: Error, n = 7) {
    vi.spyOn(s.app._backend.state, 'save').mockRejectedValue(err);
    s.draw(n);
    await s.save();
    await s.app.updateComplete;
  }

  it.each<[string, Error, string[]]>([
    ['for want of room', new StorageQuotaError('full'), ['Try again', 'Save a copy to a file']],
    ['for a while', new Error('busy'), ['Save a copy to a file']],
  ])('the banner has it, with the last stroke (%s)', async (_what, err, wanted) => {
    const s = await app();
    await unsaved(s, err);
    expect(labels(inBanner(s))).toEqual(wanted);
    inBanner(s).at(-1)!.click();
    expect(await pixel((await download(s)).contents, 7)).toEqual([7, 0, 255, 200]);
    // Still not stored.
    expect(s.app._hasUnsavedWork()).toBe(true);
    s.app._clearSaveError();
  });

  it('leaving the drawing asks about what is neither stored nor in a copy, and about nothing else', async () => {
    const s = await app(), confirm = vi.spyOn(s.app, '_confirm').mockResolvedValue(false);
    /** Whether it asked, and which drawing is open then. */
    const leaves = async () => {
      confirm.mockClear();
      s.context().createProject('Other', 50, 50);
      await s.opened();
      return [confirm.mock.calls.length, s.name()];
    };
    const copy = async () => {
      inBanner(s).at(-1)!.click();
      await download(s);
    };
    await unsaved(s, new Error('busy'));
    expect(await leaves()).toEqual([1, 'Untitled']);
    // One that was only offered is none.
    inBanner(s).at(-1)!.click();
    await ready(s);
    dialogOf(s, 'save-file-dialog').button('Cancel').click();
    expect(await leaves()).toEqual([1, 'Untitled']);
    await copy();
    s.draw(8);
    await s.save();
    expect(await leaves()).toEqual([1, 'Untitled']);
    await copy();
    expect(await leaves()).toEqual([0, 'Other']);
  });

  it('the banner has none in Child Mode or embedded', async () => {
    const s = await app();
    await unsaved(s, new Error('busy'));
    s.app._state = { ...s.app._state, childMode: true };
    await s.app.updateComplete;
    expect(inBanner(s)).toEqual([]);
    s.app._state = { ...s.app._state, childMode: false };
    s.app.embedded = true;
    await s.app.updateComplete;
    expect(inBanner(s)).toEqual([]);
    s.app.embedded = false;
    s.app._clearSaveError();
  });

  it.each([['taken over', {}], ['deleted', { _projectGone: true }]])('the screen that keeps work of a project %s has it', async (_what, state) => {
    const s = await app();
    await unsaved(s, new Error('busy'));
    Object.assign(s.app, { _readOnly: true, _stranded: true, _projectLock: null, ...state });
    s.app._clearSaveError();
    await s.app.updateComplete;
    const button = s.buttons().find(b => b.textContent!.trim() === 'Save a copy to a file')!;
    button.click();
    expect(await pixel((await download(s)).contents, 7)).toEqual([7, 0, 255, 200]);
    expect(s.app._stranded).toBe(true);
    // By key and by the drawing's own name too.
    expect(press(s.app, 'S', { shiftKey: true })).toBe(true);
    await ready(s);
  });

  it('so has the screen of a window whose storage an update closed, without the stamps', async () => {
    const backend = new IndexedDBBackend();
    const s = await start(backend as never);
    const { id } = s.app._currentProject;
    await backend.stamps.add(id, png(4, 5));
    await unsaved(s, new Error('busy'));
    expect(s.app._saveError).toBe(true);
    await s.app._onStorageVersionChange();
    await backend.dispose();
    await s.app.updateComplete;
    expect(s.app._storageClosed).toBe(true);
    expect(labels(s.buttons())).toEqual(['Save a copy to a file', 'Reload']);
    s.buttons()[0].click();
    const { text } = await ready(s);
    expect(text()).toContain("Its recent stamps can't be read now, so they aren't in the file.");
    expect(await pixel((await download(s)).contents, 7)).toEqual([7, 0, 255, 200]);
    // Nothing else is to be had there.
    const click = vi.spyOn(s.app._filePicker, 'click');
    for (const command of ['new', 'open'] as const) s.context().projectCommand(command);
    expect(click).not.toHaveBeenCalled();
    expect(dialogOf(s, 'new-project-dialog').dialog.open).toBe(false);
  });

  it('but not if all of it was stored in time', async () => {
    const s = await app();
    s.draw(3);
    await s.app._onStorageVersionChange();
    await s.app.updateComplete;
    expect(labels(s.buttons())).toEqual(['Reload']);
    s.context().projectCommand('save-copy');
    expect(dialogOf(s, 'save-file-dialog').dialog.open).toBe(false);
  });
});

it('gives any name the ending, once', () => {
  expect(copyFileName('Dragon')).toBe('Dragon.ketchup');
  expect(copyFileName('Dragon.KETCHUP ')).toBe('Dragon.ketchup');
  expect(copyFileName('a/b.ketchup.ketchup')).toBe('a-b.ketchup.ketchup');
  expect(copyFileName('  ')).toBe('drawing.ketchup');
});

it('counts what goes along, but not what isn\u2019t there', async () => {
  expect(describeContents(await project('Dragon', 1))).toBe('1 layer');
  const { state, ...rest } = await project('Dragon', 2);
  expect(describeContents({ ...rest, state, stamps: [{ blobRef: 'a' as never, createdAt: 0 }] })).toBe('2 layers, 1 recent stamp');
});
