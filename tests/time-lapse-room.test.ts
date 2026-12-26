import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OpenFileDialog } from '../src/components/open-file-dialog.ts';
import { writeBackup } from '../src/files/ketchup-file.ts';
import { StorageQuotaError } from '../src/storage/errors.ts';
import { noBrushes } from '../src/utils/project-contents.ts';
import { dialogOf, fileOf, filesOf, project } from './files-app.ts';
import { LimitedBackend, recordedDrawing, whatIsLeft, type Pretended } from './full-storage.ts';
import { installPictures } from './pictures.ts';
import { channelsOf, plain, psdFile } from './psd-writer.ts';
import { FakeChannel, fakeLocks } from './tabs.ts';
import { recorded, switchRecording } from './time-lapse-editor.ts';
import { SIDE, installWholeApp, settle, start } from './whole-app.ts';

// The whole app in storage that is full, where recordings give their room to
// whatever matters more. What they are said to take is what counts here.

installWholeApp();
beforeEach(() => {
  installPictures();
  switchRecording(true);
  vi.stubGlobal('BroadcastChannel', FakeChannel);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { FakeChannel.open.clear(); });

type App = Awaited<ReturnType<typeof start>>;
const MB = 1e6;
const of = (count: number, megabytes: number): Pretended => ({ records: Array(count).fill(megabytes * MB) });

/** The app with a drawing of its own, and others beside it that have such recordings. */
async function app(others: Record<string, Pretended> = {}) {
  const backend = new LimitedBackend();
  await backend.init();
  let updatedAt = 1;
  const s = await start(backend);
  s.draw(1);
  await recorded(s);
  await s.save();
  await s.app._storeTimeLapse();
  const ids: Record<string, string> = {};
  for (const [name, pretended] of Object.entries(others)) ids[name] = await recordedDrawing(backend, name, { ...pretended, updatedAt: updatedAt++ });
  s.app._projectList = await backend.projects.list();
  // What the browser says it allows is about what there is.
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { storage: { estimate: async () => ({ quota: Math.min(1e15, backend.limit), usage: backend.used() }) } }));
  return { s, backend, ids, left: () => whatIsLeft(backend), id: s.app._currentProject.id as string };
}
const said = (s: App) => s.notice()?.querySelector('span')?.textContent ?? null;
const banner = (s: App) => (s.app.shadowRoot.querySelector('.save-banner')?.textContent ?? '').replace(/\s+/g, ' ').trim();

/** A step that is saved. */
async function saved(s: App, n = 2) {
  s.draw(n);
  await s.save();
  await s.app.updateComplete;
}
const steps = async (backend: LimitedBackend, id: string) => (await backend.history.getEntries(id)).length;

describe('a save', () => {
  it('has the oldest parts of another drawing’s recording give room, no more than it takes, and says so', async () => {
    const { s, backend, left, id } = await app({ Old: of(3, 20), New: of(3, 20) });
    backend.fill(-1 * MB);
    await saved(s);
    expect(await left()).toEqual({ Untitled: 'f', Old: 'pff', New: 'fff' });
    expect(said(s)).toBe('Storage is full. To make room for your drawing, the time-lapse of an older drawing was shortened.');
    expect([banner(s), s.app._hasUnsavedWork(), await steps(backend, id)]).toEqual(['', false, 2]);
    // The next one fits, and says nothing.
    s.app._notice = '';
    await saved(s, 3);
    expect([await left(), said(s), backend.refused.length]).toEqual([{ Untitled: 'f', Old: 'pff', New: 'fff' }, null, 1]);
  });

  it('takes one part of one recording where only a little is lacking, however short the recordings are', async () => {
    const { s, backend, left } = await app({ Old: of(4, 0.4), New: of(4, 0.4) });
    backend.fill();
    await saved(s);
    expect([await left(), backend.refused.length]).toEqual([{ Untitled: 'f', Old: 'pfff', New: 'ffff' }, 1]);
    expect(said(s)).toBe('Storage is full. To make room for your drawing, the time-lapse of an older drawing was shortened.');
  });

  it('goes on for as long as it lacks room, in that order, and says so once for all', async () => {
    const { s, backend, left, id } = await app({ Old: of(3, 20), New: of(3, 20) });
    backend.fill(-50 * MB);
    await saved(s);
    expect(await left()).toEqual({ Untitled: 'f', Old: 'ppf', New: 'pff' });
    expect(said(s)).toBe('Storage is full. To make room for your drawing, the time-lapses of 2 older drawings were shortened.');
    backend.fill(-59 * MB);
    await saved(s, 3);
    expect(await left()).toEqual({ Untitled: 'f', Old: '', New: '' });
    expect(said(s)).toBe('Storage is full. To make room for your drawing, the time-lapses of 2 older drawings were deleted.');
    expect([banner(s), await steps(backend, id)]).toEqual(['', 3]);
    expect(backend.refused).toHaveLength(3 + 3);
  });

  it('makes room whichever part of it finds none, and stores everything then', async () => {
    const { s, backend, id } = await app({ Old: of(8, 20) }), { state, history, blobs } = backend;
    for (const [n, [store, method]] of ([[blobs, 'put'], [state, 'save'], [history, 'updateEntries'], [history, 'putEntries']] as [any, string][]).entries()) {
      const refuse = vi.spyOn(store, method).mockRejectedValueOnce(new StorageQuotaError('full'));
      s.app._notice = '';
      await saved(s, 2 + n);
      const refused = refuse.mock.calls.length > 0;
      refuse.mockRestore();
      if (!refused) continue;
      expect([method, said(s), banner(s), s.app._hasUnsavedWork()]).toEqual([method, 'Storage is full. To make room for your drawing, the time-lapse of an older drawing was shortened.', '', false]);
      expect(await steps(backend, id)).toBe(2 + n);
    }
    // Nothing is left behind of what was stored before it failed.
    const named = JSON.stringify([...(state as any)._states.values(), ...(history as any)._entries.values(), await backend.projects.list()]);
    expect([...(blobs as any)._blobs.keys()].filter(ref => !named.includes(`"${ref}"`))).toEqual([]);
  });

  it('goes without its thumbnail where there is no room for that alone, and takes nothing for it', async () => {
    const { s, backend, left } = await app({ Old: of(3, 20) }), update = vi.spyOn(backend.projects, 'update').mockRejectedValue(new StorageQuotaError('full'));
    await saved(s);
    expect([update.mock.calls.length > 0, (await left()).Old, said(s), banner(s)]).toEqual([true, 'fff', null, '']);
  });

  it('takes the drawing’s own recording only once there is nothing else, and goes on recording it', async () => {
    const { s, backend, left, id } = await app({ Old: of(1, 20) }), was = (await backend.timeLapses.header(id))!;
    // It is long, for all that is said of it.
    const recording = (backend as any).timeLapses._recordings.get(id).header;
    recording.records[0].bytes = recording.bytes = 40 * MB;
    s.app._recorder._records[0].bytes = 40 * MB;
    backend.fill(-30 * MB);
    await saved(s);
    expect(said(s)).toBe("Storage is full. To make room for your drawing, the time-lapse of an older drawing was deleted and this drawing's time-lapse was deleted.");
    expect(banner(s)).toBe('');
    await recorded(s);
    s.draw(3);
    await recorded(s);
    await s.save();
    await s.app._storeTimeLapse();
    // It begins with the drawing as it was, and is on if it was.
    expect(await left()).toEqual({ Untitled: 'f', Old: '' });
    expect(await backend.timeLapses.header(id)).toMatchObject({ on: was.on, records: [{ frames: 2 }] });
  });

  it('fails as ever where nothing is left to give, and says what became of the recordings all the same', async () => {
    const { s, backend, left } = await app({ Old: of(2, 20) });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    backend.limit = 1000;
    await saved(s);
    expect(await left()).toEqual({ Untitled: '', Old: '' });
    expect(banner(s)).toMatch(/storage is full/);
    expect(said(s)).toMatch(/^Storage is full\. To make room for your drawing, the time-lapse of an older drawing was deleted and this drawing's time-lapse was deleted\.$/);
    // What was recorded since waits in memory: to throw that away would make no room, and nobody is told so.
    s.app._notice = '';
    for (const n of [3, 4]) {
      s.draw(n);
      await recorded(s);
      await s.save();
      await s.app._storeTimeLapse();
    }
    await s.app.updateComplete;
    expect([said(s), s.app._recorder.heads, await left()]).toMatchObject([null, [{ frames: 2 }], { Untitled: '' }]);
    // Once there is room it is stored.
    backend.limit = Infinity;
    await s.save();
    await s.app.updateComplete;
    expect([banner(s), s.app._hasUnsavedWork()]).toEqual(['', false]);
    await s.app._storeTimeLapse();
    expect([await left(), s.context().timeLapse]).toEqual([{ Untitled: 'f', Old: '' }, { on: true, hasSteps: true }]);
    s.app._clearSaveError();
  });
});

describe('a recording that there is no room for', () => {
  it('takes nothing from anybody, and waits in memory, which the viewer says', async () => {
    const { s, backend, left, id } = await app({ Old: of(3, 20) }), { timeLapses } = backend, write = vi.spyOn(timeLapses, 'write').mockRejectedValue(new StorageQuotaError('full'));
    await saved(s);
    await recorded(s);
    await s.app._storeTimeLapse();
    expect([await left(), said(s), banner(s)]).toEqual([{ Untitled: 'f', Old: 'fff' }, null, '']);
    expect(s.context().timeLapse).toEqual({ on: true, hasSteps: true, lacksRoom: true });
    s.context().projectCommand('time-lapse');
    const dialog = s.app._timeLapseDialog;
    await vi.waitFor(() => expect(dialog._view).not.toBe('reading'));
    await dialog.updateComplete;
    const text = () => dialog.shadowRoot.querySelector('.body').textContent.replace(/\s+/g, ' ');
    expect(text()).toContain('Paused: storage is full.');
    dialog.dismiss();
    write.mockRestore();
    await s.app._storeTimeLapse();
    await s.app.updateComplete;
    expect(s.context().timeLapse).toEqual({ on: true, hasSteps: true });
    expect((await timeLapses.header(id))!.records).toMatchObject([{ frames: 3 }]);
  });
});

describe('a new project', () => {
  it('has room made for it, which never is the open drawing’s', async () => {
    const { s, backend, left } = await app({ Old: of(2, 20) });
    backend.fill();
    await s.create('Fresh');
    expect(s.name()).toBe('Fresh');
    expect(said(s)).toBe('Storage is full. To make room for the new project, the time-lapse of an older drawing was shortened.');
    expect(await left()).toMatchObject({ Untitled: 'f', Old: 'pf' });
  });

  it('isn’t made where nothing gives any, and it says so', async () => {
    const { s, backend } = await app();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    backend.fill();
    s.context().createProject('Fresh', SIDE, SIDE);
    await vi.waitFor(() => expect(said(s)).toBe('There is no room for a new project. Delete projects or brushes you no longer need.'));
    expect([s.name(), await s.names()]).toEqual(['Untitled', ['Untitled']]);
  });
});

describe('work that is kept as a new project', () => {
  /** With a step that isn't stored when another tab takes the project. */
  async function stranded(others: Record<string, Pretended>) {
    const locks = fakeLocks(), made = await app(others), { s, id } = made;
    // (`fakeLocks` came before the app's own navigator.)
    s.draw(2);
    void locks.request(`ketchup-project:${id}`, { steal: true }, () => new Promise(() => {}));
    await settle();
    expect(s.app._stranded).toBe(true);
    await s.app.updateComplete;
    return made;
  }

  it('has room made by others first, and at last by the recording of the drawing itself', async () => {
    const { s, backend, id } = await stranded({ Old: of(2, 20) });
    const { header } = (backend as any).timeLapses._recordings.get(id);
    header.records[0].bytes = header.bytes = 40 * MB;
    backend.fill(-70 * MB);
    await s.app._keepAsNewProject();
    await s.app.updateComplete;
    expect([s.name(), s.app._stranded, s.app._keepError]).toEqual(['Untitled (copy)', false, '']);
    expect(said(s)).toBe('Storage is full. To make room for the copy, the time-lapse of an older drawing was deleted and the time-lapse of \u201cUntitled\u201d was deleted.');
    expect(await steps(backend, s.app._currentProject.id)).toBe(2);
  });

  it('has room made likewise where only its content finds none', async () => {
    const { s, backend, id, left } = await stranded({ Old: of(2, 20) });
    vi.spyOn(backend.state, 'save').mockRejectedValueOnce(new StorageQuotaError('full')).mockRejectedValueOnce(new StorageQuotaError('full')).mockRejectedValueOnce(new StorageQuotaError('full'));
    await s.app._keepAsNewProject();
    await s.app.updateComplete;
    expect([s.name(), s.app._stranded, banner(s)]).toEqual(['Untitled (copy)', false, '']);
    expect(said(s)).toBe('Storage is full. To make room for the copy, the time-lapse of an older drawing was deleted and the time-lapse of \u201cUntitled\u201d was deleted.');
    expect(await left()).toMatchObject({ Untitled: '', Old: '' });
    expect(await steps(backend, id)).toBe(1);
  });

  it('stays where it is with nothing left to give', async () => {
    const { s, backend, id } = await stranded({});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await backend.timeLapses.delete(id);
    backend.fill();
    await s.app._keepAsNewProject();
    expect([s.app._stranded, s.app._keepError, s.app._currentProject.id]).toEqual([true, 'Storage is full, so the copy could not be saved.', id]);
    expect(await s.names()).toEqual(['Untitled']);
  });
});

const QUESTION = (name: string, size = String.raw`[\d.]+ KB`) => new RegExp(`There isn't enough room in this browser for \u201c${name}\u201d \\(${size}\\)\\. ?The time-lapses of your other drawings take 60(\\.0)? MB\\. `
  + 'Make room by shortening or deleting the oldest of them\\? The drawings themselves stay\\.');

describe('a file', () => {
  const PSD = { width: SIDE, height: SIDE, layers: [plain('Paper', [0, 0, SIDE, SIDE], [250, 240, 230])], picture: channelsOf([0, 0, SIDE, SIDE], () => [250, 240, 230]) };
  const KINDS: [string, () => Promise<File>][] = [
    ['a project', async () => fileOf(await project('Dragon'))],
    ['a PSD', async () => new File([await psdFile(PSD)], 'Dragon.psd')],
  ];

  it.each(KINDS)('asks once for room, and has it made by others (%s)', async (_, make) => {
    const { s, backend, left } = await app({ Old: of(3, 20) }), files = filesOf(s), { dialog, text, button } = dialogOf(s, 'open-file-dialog');
    const ask = vi.spyOn(dialog as OpenFileDialog, 'ask');
    // So little that room has to be made twice.
    backend.fill(-20 * MB);
    files.choose(await make());
    await vi.waitFor(() => expect(text()).toMatch(QUESTION('Dragon')));
    expect((await left()).Old).toBe('fff');
    // The keyboard goes on from the question, and from what is there again after it.
    const focused = () => dialog.shadowRoot.activeElement?.textContent.trim();
    await vi.waitFor(() => expect(focused()).toBe('Cancel'));
    button('Make room').focus();
    let goOn!: () => void;
    const { _keeper: keeper } = s.app, give = keeper.giveRoom.bind(keeper), held = new Promise<void>(resolve => { goOn = resolve; });
    vi.spyOn(keeper, 'giveRoom').mockImplementation(async (...args) => { await held; return give(...args); });
    button('Make room').click();
    await vi.waitFor(() => expect(focused()).toBe('Cancel'));
    goOn();
    await files.done();
    expect([s.name(), dialog.open, ask.mock.calls.length]).toEqual(['Dragon', false, 1]);
    expect(await left()).toMatchObject({ Untitled: 'f', Old: 'ppf' });
    // What they agreed to isn't told again.
    expect(said(s) ?? '').not.toContain('Storage is full');
  });

  it.each(KINDS)('leaves everything as it was at a no (%s)', async (_, make) => {
    const { s, backend, left } = await app({ Old: of(3, 20) }), files = filesOf(s), { dialog, text, button } = dialogOf(s, 'open-file-dialog');
    backend.fill();
    files.choose(await make());
    await vi.waitFor(() => expect(text()).toMatch(QUESTION('Dragon')));
    button('Cancel').click();
    await files.done();
    expect([dialog.open, s.name(), await s.names(), await left()]).toEqual([false, 'Untitled', ['Old', 'Untitled'], { Untitled: 'f', Old: 'fff' }]);
    expect([said(s), s.app._switching]).toEqual([null, false]);
  });

  it('says what it always did where no other drawing has a recording, or all of them would be too little', async () => {
    const { s, backend, id } = await app(), files = filesOf(s), { text, dialog } = dialogOf(s, 'open-file-dialog'), ask = vi.spyOn(dialog as OpenFileDialog, 'ask');
    backend.fill();
    await files.pick(await fileOf(await project('Dragon')));
    expect(text()).toMatch(/There isn't enough room in this browser for this project \([\d.]+ KB\)\. Delete a project/);
    dialog.dismiss();
    backend.limit = Infinity;
    await recordedDrawing(backend, 'Old', { records: [100] });
    backend.limit = 100;
    await files.pick(await fileOf(await project('Dragon')));
    expect(text()).toMatch(/There isn't enough room in this browser for this project/);
    expect([ask.mock.calls.length, (await backend.timeLapses.header(id))!.records.length]).toEqual([0, 1]);
  });

  it('says so where the room that was made isn’t enough after all', async () => {
    const { s, backend, left } = await app({ Old: of(3, 20) }), files = filesOf(s), { text, button } = dialogOf(s, 'open-file-dialog');
    vi.spyOn(backend, 'addProject').mockRejectedValue(new StorageQuotaError('full'));
    files.choose(await fileOf(await project('Dragon')));
    await vi.waitFor(() => expect(button('Make room')).toBeTruthy());
    button('Make room').click();
    await files.done();
    expect(text()).toMatch(/Couldn't open Dragon.ketchup.*There isn't enough room in this browser for this project/);
    expect(await left()).toMatchObject({ Untitled: 'f', Old: '' });
  });
});

describe('a backup', () => {
  const DAY = 86_400_000;
  async function restoring(names: string[], others: Record<string, Pretended>) {
    const projects = await Promise.all(names.map(async (name, i) => {
      const contents = await project(name);
      return { ...contents, meta: { id: `id of ${name}`, name, createdAt: 1e12, updatedAt: 2e12 - i * DAY } };
    }));
    const file = new File([(await writeBackup(projects, { brushes: noBrushes(), blobs: new Map(), unread: [] })).file], 'backup.ketchup');
    const made = await app(others), shown = dialogOf(made.s, 'open-file-dialog'), files = filesOf(made.s);
    files.choose(file);
    await vi.waitFor(() => expect(shown.dialog._chosen).not.toBeNull());
    await shown.dialog.updateComplete;
    const restored = async () => {
      await vi.waitFor(() => expect(shown.dialog._restored).not.toBeNull());
      await shown.dialog.updateComplete;
      return (await made.s.names()).filter(name => names.includes(name));
    };
    return { ...made, ...shown, files, restored };
  }

  it('is restored with one answer for all of its projects', async () => {
    const { s, backend, left, dialog, text, button, restored } = await restoring(['Cat', 'Dog', 'Fox'], { Old: of(3, 20) }), ask = vi.spyOn(dialog as OpenFileDialog, 'ask');
    backend.fill();
    dialog.shadowRoot.querySelector('.primary').click();
    await vi.waitFor(() => expect(text()).toMatch(QUESTION('Cat')));
    button('Make room').click();
    // It is as full as before by the next.
    await vi.waitFor(async () => expect(await s.names()).toContain('Cat'));
    backend.fill();
    expect(await restored()).toEqual(['Cat', 'Dog', 'Fox']);
    expect(ask).toHaveBeenCalledTimes(1);
    expect((await left()).Untitled).toBe('f');
  });

  it('is asked about once, and goes on without room at a no: what doesn’t fit is said at the end', async () => {
    const { backend, left, dialog, text, button, restored } = await restoring(['Cat', 'Dog'], { Old: of(3, 20) }), ask = vi.spyOn(dialog as OpenFileDialog, 'ask');
    backend.fill();
    dialog.shadowRoot.querySelector('.primary').click();
    await vi.waitFor(() => expect(text()).toMatch(QUESTION('Cat')));
    button('Cancel').click();
    expect(await restored()).toEqual([]);
    expect([ask.mock.calls.length, dialog.open, await left()]).toEqual([1, true, { Untitled: 'f', Old: 'fff' }]);
    expect(text()).toMatch(/Couldn't restore|couldn't be restored|0 of 2|enough room/);
  });
});

describe('the recordings of all drawings', () => {
  async function shown(others: Record<string, Pretended>) {
    const made = await app(others), { s } = made;
    s.context().projectCommand('time-lapse');
    const dialog = s.app._timeLapseDialog, root: ShadowRoot = dialog.shadowRoot;
    await vi.waitFor(() => expect([dialog._view, dialog._others.drawings]).toEqual(['film', Object.keys(others).length]));
    await dialog.updateComplete;
    const answer = async (label: string) => {
      const confirm = s.app.shadowRoot.querySelector('confirm-dialog');
      await vi.waitFor(() => expect(confirm.shadowRoot.querySelector('dialog').open).toBe(true));
      const text = confirm.shadowRoot.querySelector('dialog').textContent.replace(/\s+/g, ' ').trim();
      [...confirm.shadowRoot.querySelectorAll('button')].find((b: any) => b.textContent.trim() === label)!.click();
      return text;
    };
    return { ...made, dialog, answer, stored: () => [...root.querySelectorAll('.stored')].map(row => row.textContent!.replace(/\s+/g, ' ').trim()), press: (label: string) => ([...root.querySelectorAll('button')].find(b => b.textContent!.trim() === label) as HTMLButtonElement).click() };
  }

  it('are added up below, and can be deleted all at once: the drawings stay, and are recorded as before', async () => {
    const { s, backend, left, id, ids, dialog, answer, stored, press } = await shown({ Old: { ...of(3, 20), on: false }, New: of(1, 20) });
    expect(stored()).toEqual([expect.stringMatching(/^[\d.]+ KB, on this device Delete time-lapse…$/), expect.stringMatching(/^All drawings: 80(\.0)? MB Delete all…$/)]);
    press('Delete all…');
    expect(await answer('Cancel')).toContain('Delete the time-lapses of all 3 drawings? The drawings themselves stay. This cannot be undone.');
    await settle();
    expect(await left()).toEqual({ Untitled: 'f', Old: 'fff', New: 'f' });
    press('Delete all…');
    await answer('Delete all');
    await vi.waitFor(() => expect(dialog._view).toBe('empty'));
    await dialog.updateComplete;
    await vi.waitFor(() => expect(stored()).toEqual(['Nothing is stored']));
    expect(await left()).toEqual({ Untitled: '', Old: '', New: '' });
    expect((await backend.timeLapses.header(ids.Old))!.on).toBe(false);
    expect(await s.names()).toEqual(['New', 'Old', 'Untitled']);
    dialog.dismiss();
    await recorded(s);
    s.draw(3);
    await recorded(s);
    await s.save();
    await s.app._storeTimeLapse();
    expect((await backend.timeLapses.header(id))!.records).toMatchObject([{ frames: 2 }]);
  });

  it('aren’t added up where there is only this one, and are where this one has none', async () => {
    const { dialog, stored, answer, press, left } = await shown({});
    expect(stored()).toHaveLength(1);
    dialog.dismiss();
    const other = await shown({ Old: of(3, 20) });
    other.press('Delete all…');
    expect(await other.answer('Cancel')).toContain('Delete the time-lapses of both drawings?');
    other.press('Delete time-lapse…');
    await other.answer('Delete');
    await vi.waitFor(() => expect(other.stored()).toEqual(['Nothing is stored', expect.stringMatching(/^All drawings: 60(\.0)? MB Delete all…$/)]));
    other.press('Delete all…');
    expect(await other.answer('Delete all')).toContain('Delete the time-lapses of another drawing?');
    await vi.waitFor(async () => expect(await other.left()).toEqual({ Untitled: '', Old: '' }));
    expect([typeof answer, typeof press, await left()]).toEqual(['function', 'function', { Untitled: 'f' }]);
  });
});

it('names the time-lapses where there is no room for brushes, if there are any', async () => {
  const { s, backend } = await app({ Old: of(3, 20) });
  expect(await s.app._brushStorageMessage(new StorageQuotaError('full'))).toMatch(
    /^There is no room to store brushes\. Time-lapses take 60(\.0)? MB: delete some under Time-lapse in the project menu, or projects or brushes you no longer need\.$/);
  for (const { projectId } of await backend.timeLapses.headers()) await backend.timeLapses.delete(projectId);
  expect(await s.app._brushStorageMessage(new StorageQuotaError('full'))).toBe('There is no room to store brushes. Delete some projects or brushes to make room.');
});
