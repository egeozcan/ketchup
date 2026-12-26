import { beforeEach, describe, expect, it, vi } from 'vitest';
import { openKetchupFile, readKetchupFile } from '../src/files/ketchup-file.ts';
import { TimelyStore } from '../src/storage/timely-store.ts';
import type { StorageBackend } from '../src/storage/types.ts';
import { addProject, type ProjectContents } from '../src/utils/project-contents.ts';
import { installFakeEncoder } from './fake-encoder.ts';
import { put, takeApart, type Json } from './file-parts.ts';
import { readBlob } from './helpers.ts';
import { readMp4 } from './mp4-reader.ts';
import { installPictures } from './pictures.ts';
import { film, recorded } from './time-lapse-editor.ts';
import { backendOf, installWholeApp, settle, SIDE, start } from './whole-app.ts';

// An editor in the page of a host, which has a time-lapse only if the host asks for one.

installWholeApp();
beforeEach(() => {
  installPictures();
  // As this browser's own app has it, which is none of a host's business.
  localStorage.setItem('ketchup-time-lapse', JSON.stringify({ record: false, seconds: 60, told: true }));
});

type Editor = Awaited<ReturnType<typeof start>>;
const NOTHING = { name: 'FileProblem', message: 'Nothing of this drawing is recorded.' };
const kept = () => localStorage.getItem('ketchup-time-lapse');
const recordingOf = async (s: Editor) => film(s.app._backend, s.app._currentProject.id);

/** An editor whose host records, with `n` strokes on a new document. */
async function recording(n = 2) {
  const s = await start();
  s.app.recordTimeLapse = true;
  await s.app.newDocument(SIDE, SIDE, { name: 'Card' });
  await s.app.updateComplete;
  for (let i = 1; i <= n; i++) {
    s.draw(i);
    await recorded(s);
  }
  return s;
}
/** What each frame shows of the recording in a file. */
async function filmIn(file: Blob) {
  const { contents } = await readKetchupFile(file);
  if (!contents.timeLapse) return null;
  const backend = await backendOf(), { id } = await addProject(backend, contents as ProjectContents);
  return film(backend, id);
}

describe('an embedded editor', () => {
  it('records nothing and offers nothing by itself', async () => {
    const s = await start(), write = vi.spyOn(s.app._backend.timeLapses, 'write');
    expect([s.app.recordTimeLapse, s.app.hasAttribute('record-time-lapse')]).toEqual([false, false]);
    s.draw(1);
    s.draw(2);
    await s.app.updateComplete;
    expect([s.app._recorder, s.context().timeLapse, write.mock.calls.length, s.app.canvas.newTrace?.() ?? null]).toEqual([null, null, 0, null]);
    const file = await s.app.exportProject({ timeLapse: true });
    expect(new TextDecoder().decode(await readBlob(file))).not.toMatch(/time-?lapse/i);
    await expect(s.app.exportTimeLapse()).rejects.toMatchObject(NOTHING);
    await s.app.deleteTimeLapse();
    expect(await s.app._backend.timeLapses.headers()).toEqual([]);
  });

  it('records with the attribute, from the first step, and tells nobody of it, which is its host’s to do', async () => {
    const s = await start();
    s.app.setAttribute('record-time-lapse', '');
    expect(s.app.recordTimeLapse).toBe(true);
    await s.app.newDocument(SIDE, SIDE);
    await s.app.updateComplete;
    for (const n of [1, 2]) {
      s.draw(n);
      await recorded(s);
    }
    expect(await recordingOf(s)).toEqual([[], [1], [1, 2]]);
    expect([s.app.shadowRoot.querySelector('.telling'), s.notice(), s.app.modified]).toEqual([null, null, true]);
    expect(kept()).toBe('{"record":false,"seconds":60,"told":true}');
  });

  it('goes on without what a host turns off, which stays until it is deleted, and from there again', async () => {
    const s = await recording();
    s.app.recordTimeLapse = false;
    await s.app.updateComplete;
    s.draw(3);
    await s.app._recorder.settle();
    expect(await recordingOf(s)).toEqual([[], [1], [1, 2]]);
    // What was undone is taken back all the same.
    s.context().undo();
    s.context().undo();
    await recorded(s);
    expect(await filmIn(await s.app.exportProject({ timeLapse: true }))).toEqual([[], [1]]);
    s.app.recordTimeLapse = true;
    await s.app.updateComplete;
    s.draw(4);
    await recorded(s);
    expect((await recordingOf(s)).at(-1)).toEqual([1, 4]);
    await s.app.deleteTimeLapse();
    await recorded(s);
    s.draw(5);
    await recorded(s);
    expect(await recordingOf(s)).toEqual([[1, 4], [1, 4, 5]]);
  });

  it('has nothing left of the document before', async () => {
    const s = await recording(), before = s.app._currentProject.id;
    await s.app.newDocument(SIDE, SIDE);
    expect(await s.app._backend.timeLapses.header(before)).toBeNull();
    await expect(s.app.exportTimeLapse()).rejects.toMatchObject(NOTHING);
  });

  it('records nothing with a backend that has no place for it', async () => {
    const s = await start();
    Object.defineProperty(s.app._backend, 'timeLapses', { value: undefined });
    s.app.recordTimeLapse = true;
    await s.app.newDocument(SIDE, SIDE);
    s.draw(1);
    await s.app.updateComplete;
    expect([s.app._recorder, s.context().timeLapse]).toEqual([null, null]);
    await expect(s.app.showTimeLapse()).rejects.toMatchObject(NOTHING);
    await expect(s.app.exportTimeLapse()).rejects.toMatchObject(NOTHING);
    await expect(s.app.deleteTimeLapse()).resolves.toBeUndefined();
    expect(await filmIn(await s.app.exportProject({ timeLapse: true }))).toBeNull();
  });
});

describe('showTimeLapse', () => {
  const dialog = (s: Editor) => s.app._timeLapseDialog;
  const shown = async (s: Editor) => {
    await s.app.showTimeLapse();
    await vi.waitFor(() => expect(dialog(s)._view).not.toBe('reading'));
    await dialog(s).updateComplete;
    return (dialog(s).shadowRoot.textContent as string).replace(/\s+/g, ' ');
  };

  it('opens the viewer, without what is the person’s own app’s to decide', async () => {
    const s = await recording(), text = await shown(s);
    expect(dialog(s).open).toBe(true);
    expect(text).toMatch(/Recording[\d.]+ (bytes|KB) [\d.]+ (bytes|KB) Delete time-lapse…/);
    for (const theirs of ['Record this drawing', 'Record new drawings', 'Delete all', 'on this device']) expect(text).not.toContain(theirs);
    dialog(s).dismiss();
  });

  it('shows what there is where the host records no more, and that there is nothing where it never did', async () => {
    const s = await recording();
    s.app.recordTimeLapse = false;
    await s.app.updateComplete;
    expect(await shown(s)).not.toContain('Nothing');
    expect(dialog(s)._view).toBe('film');
    dialog(s).dismiss();
    const none = await start();
    expect(await shown(none)).toContain('Nothing of this drawing is recorded yet.');
    expect([dialog(none).open, dialog(none).shadowRoot.querySelectorAll('[role="switch"]').length]).toEqual([true, 0]);
    dialog(none).dismiss();
  });

  it('remembers nothing of it in the browser', async () => {
    const s = await recording();
    await shown(s);
    s.app._setTimeLapse({ seconds: 15 });
    expect([s.app._timeLapseSettings.seconds, kept()]).toEqual([15, '{"record":false,"seconds":60,"told":true}']);
    dialog(s).dismiss();
  });
});

describe('exportTimeLapse', () => {
  const samples = async (file: Blob) => readMp4(new Uint8Array(await readBlob(file))).samples;

  it('gives a video of all that was drawn when it was called, whatever comes after', async () => {
    installFakeEncoder();
    const s = await recording(), progress: number[] = [];
    s.draw(3);
    const making = s.app.exportTimeLapse({ seconds: 2, background: 'black', onProgress: (share: number) => progress.push(share) });
    await s.app.newDocument(SIDE, SIDE);
    const file: Blob = await making;
    expect(file.type).toBe('video/mp4');
    const all = await samples(file);
    expect(all.length).toBeGreaterThan(1);
    expect(all.at(-1)!.at).toBeLessThanOrEqual(2 + 2.1);
    expect([progress.at(-1), progress.every((share, i) => share >= (progress[i - 1] ?? 0) && share <= 1)]).toEqual([1, true]);
  });

  it('is called off with the reason of its signal, before and during', async () => {
    installFakeEncoder();
    const s = await recording(), stop = new AbortController(), before = AbortSignal.abort(new Error('Not now'));
    await expect(s.app.exportTimeLapse({ signal: before })).rejects.toThrow('Not now');
    await expect(s.app.exportTimeLapse({ signal: stop.signal, onProgress: () => stop.abort(new Error('Enough')) })).rejects.toThrow('Enough');
    // The next call isn't kept waiting.
    await expect(s.app.exportTimeLapse({ seconds: 1 })).resolves.toBeInstanceOf(Blob);
  });

  it('says why there is none: no length, no encoder, or nothing drawn', async () => {
    const s = await recording();
    for (const seconds of [0, -3, NaN]) await expect(s.app.exportTimeLapse({ seconds })).rejects.toBeInstanceOf(RangeError);
    await expect(s.app.exportTimeLapse()).rejects.toMatchObject({ name: 'FileProblem' });
    installFakeEncoder({ supported: () => false });
    await expect(s.app.exportTimeLapse()).rejects.toMatchObject({ name: 'FileProblem' });
    const blank = await recording(0);
    await recorded(blank);
    await expect(blank.app.exportTimeLapse()).rejects.toMatchObject(NOTHING);
  });
});

describe('a document that goes out and comes back', () => {
  it('has its time-lapse in the file only if the host asks, and in it only where that is recorded', async () => {
    const a = await recording(), plain = await a.app.exportProject();
    expect(await filmIn(plain)).toBeNull();
    a.draw(3);
    const file = await a.app.exportProject({ timeLapse: true });
    expect(await filmIn(file)).toEqual([[], [1], [1, 2], [1, 2, 3]]);
    // Either is a copy of the document.
    a.app.markSaved(file);
    expect(a.app.modified).toBe(false);

    const without = await start();
    expect(await without.app.openProject(file)).toEqual({ notes: [] });
    expect([without.app._recorder, await without.app._backend.timeLapses.headers()]).toEqual([null, []]);

    const b = await start();
    b.app.recordTimeLapse = true;
    expect(await b.app.openProject(file)).toEqual({ notes: [] });
    await b.app.updateComplete;
    await b.app._recorder._opened;
    b.draw(4);
    await recorded(b);
    const all = await recordingOf(b);
    expect([all.slice(0, 4), all.at(-1), b.app.modified]).toEqual([[[], [1], [1, 2], [1, 2, 3]], [1, 2, 3, 4], true]);
    expect((await filmIn(await b.app.exportProject({ timeLapse: true })))!.at(-1)).toEqual([1, 2, 3, 4]);
  });

  /** A file of a recorded document whose recording is damaged. */
  async function damaged(edit: (project: Json, blobs: Uint8Array[]) => void) {
    const { manifest, blobs } = await takeApart(await (await recording()).app.exportProject({ timeLapse: true }));
    edit(manifest.projects[0], blobs);
    return put(manifest, blobs);
  }

  it('comes back without a time-lapse that can’t be read, which is said, but not with a layer that can’t', async () => {
    const file = await damaged(project => { project.timeLapse.records[0].h = 0; }), b = await start();
    b.app.recordTimeLapse = true;
    expect(await b.app.openProject(file)).toEqual({ notes: ['The time-lapse can\'t be read.'] });
    const { id } = b.app._currentProject;
    expect(b.name()).toBe('Card');
    const both = await damaged((project, blobs) => {
      project.timeLapse.records[0].h = 0;
      blobs[project.state.layers[0].imageBlobRef].fill(3);
    });
    await expect(b.app.openProject(both)).rejects.toMatchObject({ name: 'FileProblem' });
    expect([b.name(), b.app._currentProject.id]).toEqual(['Card', id]);
    // Where nothing is recorded there is nothing to say.
    expect(await (await start()).app.openProject(file)).toEqual({ notes: [] });
  });

  it('is never a backup, with or without', async () => {
    const file = await (await recording()).app.exportProject({ timeLapse: true });
    expect('projects' in await openKetchupFile(file)).toBe(false);
  });
});

describe('a store of recordings that never answers', () => {
  const QUESTIONS = ['header', 'headers', 'record', 'write', 'delete'] as const;
  type Question = (typeof QUESTIONS)[number];

  beforeEach(() => {
    installFakeEncoder();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { patience } = TimelyStore;
    TimelyStore.patience = 0.1;
    return () => { TimelyStore.patience = patience; };
  });

  /** An editor with two strokes, whose store doesn't answer these any more from the document's opening or only from the second stroke's end on. */
  async function deaf(unanswered: readonly Question[], when: 'at first' | 'later') {
    const s = await start(), store = s.app._backend.timeLapses;
    const stop = () => { for (const name of unanswered) vi.spyOn(store, name).mockImplementation(() => new Promise(() => {})); };
    s.app.recordTimeLapse = true;
    await s.app.updateComplete;
    if (when === 'at first') stop();
    await s.app.newDocument(SIDE, SIDE, { name: 'Card' });
    for (const n of [1, 2]) {
      s.draw(n);
      await (when === 'at first' ? settle() : recorded(s));
    }
    if (when === 'later') stop();
    return s;
  }
  const becomes = (call: Promise<unknown>) => Promise.race([
    call.then(() => 'is done', (error: Error) => error.message),
    new Promise(resolve => { setTimeout(resolve, 12_000, 'is waited for'); }),
  ]);

  it.each([...QUESTIONS.flatMap(name => [[[name], 'at first'], [[name], 'later']] as const), [QUESTIONS, 'at first'], [QUESTIONS, 'later']] as const)('(%s, %s) keeps none of the host’s calls waiting for ever', async (unanswered, when) => {
    const file = await (await recording()).app.exportProject({ timeLapse: true });
    const s = await deaf(unanswered, when), { app } = s, backend = app._backend, { id } = app._currentProject, said: Record<string, unknown> = {};
    const withTimeLapse: Promise<Blob> = app.exportProject({ timeLapse: true });
    let left: unknown[] | undefined;
    // As with a backend that has only what it must have.
    backend.addProject = undefined;
    // All at once, as a host may: each waits for those before it.
    const calls = {
      withTimeLapse, video: app.exportTimeLapse({ seconds: 1 }), image: app.exportImage().catch(() => {}),
      deleted: app.deleteTimeLapse().then(() => { left = backend.timeLapses._recordings.get(id)?.header.records ?? []; }),
      project: app.exportProject(), opened: app.openProject(file), next: app.newDocument(SIDE, SIDE, { name: 'Next' }),
      viewer: app.showTimeLapse(),
    };
    await Promise.all(Object.entries(calls).map(async ([name, call]) => { said[name] = await becomes(call); }));
    const isUnread = ['record', ...(when === 'at first' ? ['header'] : [])].some(name => unanswered.includes(name as Question));
    expect(said).toMatchObject({ withTimeLapse: 'is done', video: isUnread ? 'The store of time-lapses doesn\'t answer' : 'is done', image: 'is done', project: 'is done', next: 'is done', viewer: 'is done' });
    await vi.waitFor(() => expect(app._timeLapseDialog._view).not.toBe('reading'), 3000);
    app._timeLapseDialog.dismiss();
    // A document comes in whole or not at all.
    expect(said.opened).toMatch(unanswered.includes('write' as Question) ? /^The project couldn't be stored/ : /^is done$/);
    expect(s.name()).toBe('Next');
    // The drawing is in its file whatever became of the recording, which is if it can be had.
    expect((await readKetchupFile(await withTimeLapse)).contents.meta.name).toBe('Card');
    if (!isUnread) expect((await filmIn(await withTimeLapse))!.at(-1)).toEqual([1, 2]);
    // And nobody is told that it is deleted while it is still there.
    if (said.deleted === 'is done') expect(left).toEqual([]);
    else expect(said.deleted).toBe('The time-lapse couldn\'t be deleted. Try again.');
  }, 20_000);
});

it('isn’t told that a time-lapse is deleted of which the store doesn’t say what there is', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const file = await (await recording()).app.exportProject({ timeLapse: true }), s = await start(), store = s.app._backend.timeLapses;
  s.app.recordTimeLapse = true;
  const header = vi.spyOn(store, 'header').mockRejectedValue(new Error('No answer'));
  await s.app.openProject(file);
  await expect(s.app.deleteTimeLapse()).rejects.toMatchObject({ name: 'FileProblem', message: 'The time-lapse couldn\'t be deleted. Try again.' });
  header.mockRestore();
  expect((await recordingOf(s)).length).toBeGreaterThan(1);
});

describe('the app itself', () => {
  it('has the same for a page that it is on, by the person’s settings', async () => {
    installFakeEncoder();
    localStorage.setItem('ketchup-time-lapse', JSON.stringify({ told: true }));
    const backend = await backendOf(), s = await start(backend);
    expect(s.app.recordTimeLapse).toBe(false);
    s.draw(1);
    await recorded(s);
    await expect(s.app.exportTimeLapse({ seconds: 1 })).resolves.toBeInstanceOf(Blob);
    expect(await filmIn(await s.app.exportProject({ timeLapse: true }))).toEqual([[], [1]]);
    await s.app.deleteTimeLapse();
    expect((await (backend as StorageBackend).timeLapses!.header(s.app._currentProject.id))?.records ?? []).toEqual([]);
  });
});
