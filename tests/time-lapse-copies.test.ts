import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openKetchupFile, readKetchupFile, writeBackup, writeKetchupFile, type KetchupBackup } from '../src/files/ketchup-file.ts';
import { MemoryBackend } from '../src/storage/memory/index.ts';
import type { StorageBackend } from '../src/storage/types.ts';
import { addProject, noBrushes, storedContents, withoutRecording, type ProjectContents } from '../src/utils/project-contents.ts';
import { recordedAs } from './contents.ts';
import { put, takeApart } from './file-parts.ts';
import { dialogOf, fileOf, filesOf, project } from './files-app.ts';
import { LimitedBackend } from './full-storage.ts';
import { installPictures } from './pictures.ts';
import { FakeChannel, fakeLocks } from './tabs.ts';
import { film, recorded, switchRecording } from './time-lapse-editor.ts';
import { Recording } from './time-lapse-recording.ts';
import { SIDE, backendOf, installWholeApp, settle, start } from './whole-app.ts';

// Recordings in the files that people save, back up and open: only where they
// asked for it, as far as the drawing goes, and with nothing that was undone.

installWholeApp();
let downloads: Blob[];
beforeEach(() => {
  installPictures();
  switchRecording(true);
  vi.stubGlobal('BroadcastChannel', FakeChannel);
  downloads = [];
  const urls = new Map<string, Blob>();
  let n = 0;
  vi.stubGlobal('URL', Object.assign(URL, {
    createObjectURL: (blob: Blob) => { urls.set(`blob:${++n}`, blob); return `blob:${n}`; },
    revokeObjectURL: () => {},
  }));
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push(urls.get(this.getAttribute('href')!)!);
  });
});
afterEach(() => { FakeChannel.open.clear(); });

type App = Awaited<ReturnType<typeof start>>;
const app = async (backend: StorageBackend & { projects: unknown } | null = null) => start((backend ?? await backendOf()) as never);
const idOf = (s: App): string => s.app._currentProject.id;

/** The dialog of a command, and its box for the time-lapse. */
async function offered(s: App, command: 'save-copy' | 'back-up' = 'save-copy', id?: string) {
  s.context().projectCommand(command, id);
  const shown = dialogOf(s, 'save-file-dialog'), root: ShadowRoot = shown.dialog.shadowRoot;
  const box = () => root.querySelector<HTMLInputElement>('.with-time-lapse');
  const made = async () => {
    await vi.waitFor(() => expect(shown.dialog._copy || shown.dialog._backup || shown.dialog._failed).toBeTruthy());
    await settle();
    await shown.dialog.updateComplete;
  };
  await made();
  return { ...shown, root, box, made, async tick() {
    await vi.waitFor(() => expect(box()).not.toBeNull());
    box()!.click();
    // The file as it was is offered no more.
    expect(shown.dialog._file).toBeUndefined();
    await made();
  }, async download() {
    shown.button('Download').click();
    await s.app.updateComplete;
    return downloads.at(-1)!;
  } };
}

/** The file that a person saves of the open drawing with its time-lapse. */
async function savedWithIt(s: App): Promise<File> {
  const shown = await offered(s);
  await shown.tick();
  return new File([await shown.download()], 'Copy.ketchup');
}

/** What each frame of a file's recording shows, without the app. */
async function filmIn(file: Blob, name?: string) {
  const found = await openKetchupFile(file);
  const contents = 'projects' in found ? await found.projects.find(({ meta }) => meta.name === name)!.read() : found.contents;
  if (!contents.timeLapse?.records.length) return null;
  const backend = await backendOf(), { id } = await addProject(backend, contents);
  return film(backend, id);
}

/** Opens a file, and has what there is to record of it recorded and stored. */
async function opened(s: App, file: File) {
  await filesOf(s).pick(file);
  expect(dialogOf(s, 'open-file-dialog').dialog.open).toBe(false);
  await settle();
  await s.app._recorder?._opened;
  if (s.app._recorder?._waits) await recorded(s);
  await s.save();
  await s.app._storeTimeLapse();
  return film(s.app._backend, idOf(s));
}

describe('a copy to a file', () => {
  it('has the time-lapse if the person ticks the box, which says what it shows, and nothing of it otherwise', async () => {
    const s = await app();
    s.draw(1);
    await recorded(s);
    s.draw(2);
    await recorded(s);
    const shown = await offered(s), box = shown.box()!;
    expect(box.checked).toBe(false);
    expect(shown.text()).toMatch(/With its time-lapse \([\d.]+ KB\) Shows everything that was on the page as you drew, also what was painted over or deleted\. Undo steps stay/);
    const plain = shown.dialog._file as Blob, texts = async (file: Blob) => new TextDecoder().decode(await file.arrayBuffer());
    expect([await filmIn(plain), /time-?lapse/i.test(await texts(plain))]).toEqual([null, false]);
    await shown.tick();
    const recordedFile = shown.dialog._file as Blob;
    expect([await filmIn(recordedFile), recordedFile.size > plain.size]).toEqual([[[], [1], [1, 2]], true]);
    await shown.tick();
    expect(await filmIn(await shown.download())).toBeNull();
    // It isn't remembered: each time somebody else may get the file.
    expect((await offered(s)).box()!.checked).toBe(false);
  });

  it('has no box where nothing is recorded', async () => {
    switchRecording(false);
    const s = await app();
    s.draw(1);
    const shown = await offered(s);
    expect([shown.box(), shown.text().includes('time-lapse')]).toEqual([null, false]);
    shown.dialog.dismiss();
    // Nor where there is only the page that it would begin with.
    switchRecording(true);
    await s.create('Blank');
    await recorded(s);
    expect((await offered(s)).box()).toBeNull();
  });

  it('can be made of a project that isn’t open, as far as its drawing is stored', async () => {
    const s = await app(), cat = idOf(s);
    s.draw(1);
    await recorded(s);
    await s.save();
    await s.app._storeTimeLapse();
    await s.create('Dog');
    const shown = await offered(s, 'save-copy', cat);
    expect(shown.box()!.checked).toBe(false);
    await shown.tick();
    expect(await filmIn(shown.dialog._file)).toEqual([[], [1]]);
  });

  it('isn’t held up by a recording that can’t be read, and says that it is without it', async () => {
    const s = await app(), cat = idOf(s);
    s.draw(1);
    await recorded(s);
    await s.save();
    await s.app._storeTimeLapse();
    await s.create('Dog');
    vi.spyOn(s.app._backend.timeLapses, 'record').mockRejectedValue(new Error('no'));
    const shown = await offered(s, 'save-copy', cat);
    await shown.tick();
    // (It is offered before it has been looked through.)
    await vi.waitFor(() => expect(shown.text()).toContain('Part of this project can\'t be read: the time-lapse.'));
    expect(await filmIn(shown.dialog._file)).toBeNull();
  });

  it('never has the drawing’s own switch, which is only for here', async () => {
    const s = await app();
    s.draw(1);
    await recorded(s);
    await s.app._recordThis(false);
    const { manifest } = await takeApart(await savedWithIt(s));
    expect(manifest.projects[0].timeLapse).not.toHaveProperty('on');
    expect(manifest.projects[0].timeLapse.records).toHaveLength(1);
  });
});

describe('a file with its time-lapse', () => {
  it('has the steps that aren’t stored yet, and opened again nothing is missing', async () => {
    const s = await app();
    s.draw(1);
    await recorded(s);
    s.draw(2);
    // (That it is recorded only now is what the file waits for.)
    expect(s.app._recorder._waits).toBe(true);
    const file = await savedWithIt(s);
    expect(await filmIn(file)).toEqual([[], [1], [1, 2]]);
    expect(await opened(s, file)).toEqual([[], [1], [1, 2]]);
  });

  it('has nothing of a step that was undone, though storage doesn’t know of that yet', async () => {
    const s = await app();
    for (const n of [1, 2]) {
      s.draw(n);
      await recorded(s);
    }
    await s.save();
    await s.app._storeTimeLapse();
    vi.spyOn(s.app._recorder, 'store').mockResolvedValue(undefined);
    s.context().undo();
    const file = await savedWithIt(s);
    expect(await film(s.app._backend, idOf(s))).toEqual([[], [1], [1, 2]]);
    expect(await filmIn(file)).toEqual([[], [1]]);
    expect(await opened(s, file)).toEqual([[], [1]]);
  });

  it('has all up to where recording was switched off, and once it is open what came since as one frame', async () => {
    const s = await app();
    s.draw(1);
    await recorded(s);
    await s.app._recordThis(false);
    s.draw(2);
    s.draw(3);
    const file = await savedWithIt(s);
    expect(await filmIn(file)).toEqual([[], [1]]);
    // (After the picture that a record goes on from.)
    expect(await opened(s, file)).toEqual([[], [1], [1], [1, 2, 3]]);
  });

  it('has a float only in its drawing, which ends the film once it is open', async () => {
    const s = await app();
    s.draw(1);
    await recorded(s);
    s.app.canvas._startFloat(new ImageData(new Uint8ClampedArray([7, 0, 255, 255]), 1, 1), { x: 7, y: 0, w: 1, h: 1 }, 'inserted', 'stay');
    expect(s.app.canvas.isTransformActive()).toBe(true);
    const file = await savedWithIt(s);
    expect(s.app.canvas.isTransformActive()).toBe(true);
    expect(await filmIn(file)).toEqual([[], [1]]);
    expect(await opened(s, file)).toEqual([[], [1], [1], [1, 7]]);
  });

  it('is gone on with where it is opened, and Undo leaves what came with the file', async () => {
    const s = await app();
    s.draw(1);
    await recorded(s);
    const file = await savedWithIt(s);
    expect(await opened(s, file)).toEqual([[], [1]]);
    expect([s.name(), idOf(s)]).not.toContain('Untitled');
    s.draw(5);
    await recorded(s);
    await s.save();
    await s.app._storeTimeLapse();
    expect(await film(s.app._backend, idOf(s))).toEqual([[], [1], [1], [1, 5]]);
    s.context().undo();
    await recorded(s);
    await s.save();
    await s.app._storeTimeLapse();
    expect((await film(s.app._backend, idOf(s))).at(-1)).toEqual([1]);
    expect((await film(s.app._backend, idOf(s))).slice(0, 2)).toEqual([[], [1]]);
    // And saved again, all of it.
    s.draw(6);
    const again = await filmIn(await savedWithIt(s));
    expect(again!.at(-1)).toEqual([1, 6]);
    expect(again!.some(painted => painted.includes(5))).toBe(false);
  });

  it('is opened without going on where drawings aren’t recorded here, and still can be watched', async () => {
    const s = await app();
    s.draw(1);
    await recorded(s);
    const file = await savedWithIt(s);
    switchRecording(false);
    expect(await opened(s, file)).toEqual([[], [1]]);
    expect([s.app._recorder.isOn, s.context().timeLapse]).toEqual([false, { on: false, hasSteps: true }]);
  });

  it('is asked about where its time-lapse is damaged, and opens without that', async () => {
    const s = await app();
    s.draw(1);
    const { manifest, blobs } = await takeApart(await savedWithIt(s));
    manifest.projects[0].timeLapse.records[0].w = 1e9;
    const files = filesOf(s), shown = dialogOf(s, 'open-file-dialog');
    files.choose(new File([put(manifest, blobs)], 'Copy.ketchup'));
    await vi.waitFor(() => expect(shown.text()).toContain('Part of this file is damaged. The time-lapse can\'t be read.'));
    shown.button('Open anyway').click();
    await files.done();
    expect([shown.dialog.open, s.name()]).toEqual([false, 'Untitled 2']);
    await s.app._recorder._opened;
    expect(s.app._recorder.heads).toEqual([]);
  });
});

/** A recorded project beside the app: `n` is painted on a page of the app's size. */
async function recordedProject(name: string, isOff = false): Promise<ProjectContents> {
  const contents = await project(name), made = new Recording();
  await made.begin('start', SIDE, SIDE, () => [255, 255, 255, 255]);
  await made.frame({ x: 3, y: 0, w: 1, h: 1 }, () => [3, 0, 255, 255]);
  return recordedAs({ ...contents, meta: { ...contents.meta, id: `id of ${name}` } }, made, isOff);
}
const backupOf = async (...projects: ProjectContents[]) => (
  new File([(await writeBackup(projects, { brushes: noBrushes(), blobs: new Map(), unread: [] })).file], 'backup.ketchup'));

describe('a backup of all projects', () => {
  async function twoDrawings() {
    const s = await app();
    s.draw(1);
    await recorded(s);
    await s.app._recordThis(false);
    await s.create('Cat');
    s.draw(2);
    await recorded(s);
    return s;
  }

  it('has their time-lapses, and which aren’t recorded, and restores both', async () => {
    const s = await twoDrawings(), shown = await offered(s, 'back-up');
    expect([shown.box()!.checked, /With their time-lapses \([\d.]+ KB\) Undo steps/.test(shown.text())]).toEqual([true, true]);
    const file = await shown.download();
    expect([await filmIn(file, 'Untitled'), await filmIn(file, 'Cat')]).toEqual([[[], [1]], [[], [2]]]);
    // (Whose own project has an id that none of these has.)
    const there = await app(new MemoryBackend()), dialog = dialogOf(there, 'open-file-dialog');
    filesOf(there).choose(new File([file], 'backup.ketchup'));
    await vi.waitFor(() => expect(dialog.dialog._chosen).not.toBeNull());
    await dialog.dialog.updateComplete;
    const looked = vi.spyOn(there.app._keeper, 'lookAnew');
    dialog.dialog.shadowRoot.querySelector('.primary').click();
    await vi.waitFor(() => expect(dialog.dialog._restored).not.toBeNull());
    // Together with those that were there they may be too much.
    expect(looked).toHaveBeenCalledTimes(1);
    const backup = await openKetchupFile(file) as KetchupBackup, [cat, first] = ['Cat', 'Untitled'].map(name => backup.projects.find(({ meta }) => meta.name === name)!.meta.id!);
    const { timeLapses } = there.app._backend;
    expect([await film(there.app._backend, cat), await film(there.app._backend, first)]).toEqual([[[], [2]], [[], [1]]]);
    expect([(await timeLapses.header(cat)).on, (await timeLapses.header(first)).on]).toEqual([undefined, false]);
    // It stays switched off there.
    await there.open(await there.app._backend.projects.get(first));
    await there.app._recorder._opened;
    expect(there.app._recorder.isOn).toBe(false);
  });

  it('has nothing of them without the box, but which aren’t to be recorded', async () => {
    const s = await twoDrawings(), shown = await offered(s, 'back-up');
    await shown.tick();
    expect(shown.box()!.checked).toBe(false);
    const { manifest } = await takeApart(await shown.download());
    expect(manifest.needs).toEqual([]);
    expect(Object.fromEntries(manifest.projects.map(({ name, timeLapse }: any) => [name, timeLapse]))).toEqual({ Cat: undefined, Untitled: { version: 1, on: false, records: [] } });
  });

  it('has the open one as it is where storage doesn’t take it', async () => {
    const s = await twoDrawings();
    await s.save();
    vi.spyOn(s.app._backend.state, 'save').mockRejectedValue(new Error('no'));
    s.draw(5);
    const file = await (await offered(s, 'back-up')).download();
    expect(await filmIn(file, 'Cat')).toEqual([[], [2], [2, 5]]);
  });

  it('names a drawing of whose recording a part can’t be read', async () => {
    const s = await twoDrawings();
    await s.save();
    await s.app._storeTimeLapse();
    const { record } = s.app._backend.timeLapses, cat = idOf(s);
    vi.spyOn(s.app._backend.timeLapses, 'record').mockImplementation(async function (this: any, id: unknown, n: unknown) {
      if (id === cat) throw new Error('no');
      return record.call(this, id, n);
    });
    expect((await offered(s, 'back-up')).text()).toContain('Part of the project “Cat” can\'t be read. The file has the rest.');
  });
});

describe('what can still be read of a project', () => {
  it('has its time-lapse and its switch with it', async () => {
    const s = await app(), id = idOf(s);
    s.draw(1);
    await recorded(s);
    await s.app._recordThis(false);
    await s.save();
    await s.app._openWhatIsLeft({ id, name: 'Untitled' });
    await settle();
    expect(idOf(s)).not.toBe(id);
    expect(await film(s.app._backend, idOf(s))).toEqual([[], [1]]);
    expect((await s.app._backend.timeLapses.header(idOf(s))).on).toBe(false);
  });
});

describe('a file that there is only room for without its time-lapse', () => {
  /** The app in storage that just takes the project of these contents alone. */
  async function tight(contents: ProjectContents) {
    const backend = new LimitedBackend();
    await backend.init();
    const s = await app(backend as never), add = backend.addProject.bind(backend);
    s.draw(1);
    await s.save();
    vi.spyOn(backend, 'addProject').mockImplementation(async (own, signal) => {
      // (Each time as if nothing had been stored since.)
      const { size } = new Blob([...withoutRecording(own).blobs.values()]);
      backend.fill(size);
      try {
        return await add(own, signal);
      } finally {
        backend.limit = Infinity;
      }
    });
    return { s, backend, contents };
  }

  it('is opened without it, which is said, and nobody is asked for room', async () => {
    const { s, backend, contents } = await tight(await recordedProject('Fox')), ask = vi.spyOn(dialogOf(s, 'open-file-dialog').dialog, 'ask');
    await filesOf(s).pick(await fileOf(contents));
    expect(s.notice()!.textContent).toContain('Opened “Fox”. There was no room for its time-lapse.');
    expect([s.name(), ask.mock.calls.length, backend.refused.length]).toEqual(['Fox', 0, 1]);
    await s.app._recorder._opened;
    expect(s.app._recorder.heads).toEqual([]);
  });

  it('is restored without it from a backup, which is said beside its name', async () => {
    const { s, backend, contents } = await tight(await recordedProject('Fox', true)), shown = dialogOf(s, 'open-file-dialog');
    filesOf(s).choose(await backupOf(contents, await project('Dog')));
    await vi.waitFor(() => expect(shown.dialog._chosen).not.toBeNull());
    await shown.dialog.updateComplete;
    shown.dialog.shadowRoot.querySelector('.primary').click();
    await vi.waitFor(() => expect(shown.dialog._restored).not.toBeNull());
    await shown.dialog.updateComplete;
    const rows = [...shown.dialog.shadowRoot.querySelectorAll('.done')].map(row => row.textContent!.replace(/\s+/g, ' ').trim());
    expect(rows).toEqual(['Fox There was no room for its time-lapse. Open', 'Dog Open']);
    expect(await backend.timeLapses.header('id of Fox')).toMatchObject({ on: false, records: [] });
  });
});

describe('another tab’s drawing', () => {
  it('goes into a file with what is stored of its time-lapse', async () => {
    fakeLocks();
    const backend = await backendOf(), s = await start(backend);
    s.draw(1);
    await recorded(s);
    await s.save();
    await s.app._storeTimeLapse();
    const there = await start(backend);
    await vi.waitFor(() => expect([there.app._readOnly, there.app._betweenProjects]).toEqual([true, false]));
    const shown = await offered(there);
    await shown.tick();
    expect(await filmIn(shown.dialog._file)).toEqual([[], [1]]);
  });
});

describe('contents out of storage', () => {
  it('have the recording only as far as the stored drawing goes', async () => {
    const s = await app(), id = idOf(s);
    s.draw(1);
    await recorded(s);
    s.draw(2);
    await recorded(s);
    await s.save();
    await s.app._storeTimeLapse();
    // An undo that is saved, with the recording left as it was by a tab that went away.
    vi.spyOn(s.app._recorder, 'store').mockResolvedValue(undefined);
    s.context().undo();
    await s.save();
    expect(await film(s.app._backend, id)).toEqual([[], [1], [1, 2]]);
    const contents = await storedContents(s.app._backend, id, null, { timeLapse: true });
    expect(await filmIn(await writeKetchupFile(contents))).toEqual([[], [1]]);
    expect((await readKetchupFile(await writeKetchupFile(await storedContents(s.app._backend, id)))).contents.timeLapse).toBeNull();
  });
});
