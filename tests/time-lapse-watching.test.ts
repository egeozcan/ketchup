import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { MockBackend } from '../src/storage/testing/mock-backend.ts';
import type { FilmSource } from '../src/time-lapse/film.ts';
import { addProject } from '../src/utils/project-contents.ts';
import { recordedAs } from './contents.ts';
import { installFakeEncoder } from './fake-encoder.ts';
import { readMp4 } from './mp4-reader.ts';
import { FakeChannel, fakeLocks } from './tabs.ts';
import { project } from './files-app.ts';
import { film, recorded, switchRecording } from './time-lapse-editor.ts';
import { Recording } from './time-lapse-recording.ts';
import { backendOf, installWholeApp, settle, start } from './whole-app.ts';

// What the person is told of recordings, has of them and decides about them, in the whole app.

installWholeApp();
beforeEach(() => { vi.stubGlobal('BroadcastChannel', FakeChannel); });
afterEach(() => { FakeChannel.open.clear(); });

type App = Awaited<ReturnType<typeof start>>;
const settings = () => JSON.parse(localStorage.getItem('ketchup-time-lapse') ?? '{}');
const headers = async (backend: MockBackend) => (await backend.timeLapses!.headers()).map(({ on, records }) => ({ on, frames: records.map(({ frames }) => frames) }));
/** The picture that a recording begins with is there, before the first step. */
const firstPicture = (s: App) => vi.waitFor(() => expect(s.app._recorder._waits).toBe(false));
const later = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

describe('the first notice', () => {
  beforeEach(() => { localStorage.clear(); });
  const told = (s: App) => s.app.shadowRoot.querySelector('.telling') as HTMLElement | null;
  const press = (s: App, label: string) => [...told(s)!.querySelectorAll('button')].find(b => b.textContent === label)!.click();
  /** Draws a step that is recorded, and has the notice come of it. */
  async function drawnAndTold(s: App, n = 1) {
    s.draw(n);
    await recorded(s);
    await vi.waitFor(() => expect(told(s)).not.toBeNull());
  }

  it('comes with the first step, not under a hand that draws, and nothing is stored until it is on screen', async () => {
    const backend = await backendOf(), write = vi.spyOn(backend.timeLapses!, 'write'), s = await start(backend);
    await firstPicture(s);
    // (Nothing goes of a drawing that nobody drew on, so that isn't one of the others.)
    await s.create('Dragon');
    await firstPicture(s);
    await s.save();
    await later(30);
    expect([told(s), write.mock.calls.length]).toEqual([null, 0]);
    // (Pressed just as that was recorded.)
    vi.spyOn(s.app.canvas, 'isSettled', 'get').mockReturnValue(true);
    const held = vi.spyOn(s.app.canvas, 'isHeld', 'get').mockReturnValue(true);
    s.draw(1);
    await recorded(s);
    await s.save();
    await s.app._storeTimeLapse();
    await later(250);
    expect([told(s), write.mock.calls.length]).toEqual([null, 0]);
    held.mockReturnValue(false);
    await vi.waitFor(() => expect(told(s)).not.toBeNull(), { timeout: 3000 });
    expect(told(s)!.textContent!.replace(/\s+/g, ' ').trim()).toBe('Ketchup records how you draw, to watch again or share as a video: under Time-lapse in the project menu. It stays on this device. “Don\'t record” also deletes what was recorded so far. OK Don\'t record');
    await vi.waitFor(async () => expect(await headers(backend)).toEqual([{ on: true, frames: [2] }]));
    // It stays until it is answered, and the drawing goes on.
    s.draw(2);
    await recorded(s);
    await s.save();
    expect(told(s)).not.toBeNull();
    press(s, 'OK');
    await s.app.updateComplete;
    expect([told(s), settings()]).toEqual([null, { record: true, told: true, seconds: 30, background: 'white' }]);
    expect(await headers(backend)).toEqual([{ on: true, frames: [3] }]);
    // Told once is told.
    const again = await start(backend);
    again.draw(3);
    await recorded(again);
    await later(30);
    expect(told(again)).toBeNull();
  }, 15_000);

  /** A dot on the canvas, as far as its presses go. */
  function dot(s: App) {
    const e = (type: string) => Object.assign(new Event(type, { bubbles: true, composed: true }), { pointerId: 5, pointerType: 'touch', isPrimary: true, buttons: 0 });
    s.app.canvas.dispatchEvent(e('pointerdown'));
    s.app.canvas.dispatchEvent(e('pointerup'));
  }

  it('waits until nothing has been pressed for two seconds, and nothing is stored before that', async () => {
    const backend = await backendOf(), s = await start(backend);
    await firstPicture(s);
    for (let n = 1; n <= 4; n++) {
      s.draw(n);
      dot(s);
      await later(300);
      expect(told(s)).toBeNull();
    }
    const from = performance.now();
    dot(s);
    await s.save();
    await s.app._storeTimeLapse();
    expect(await headers(backend)).toEqual([]);
    await vi.waitFor(() => expect(told(s)).not.toBeNull(), { timeout: 4000 });
    expect(performance.now() - from).toBeGreaterThan(1950);
    // All there was until then is in it.
    await vi.waitFor(async () => expect(await headers(backend)).toEqual([{ on: true, frames: [5] }]));
  }, 15_000);

  it('isn’t answered by a hand that draws: presses go through it as it comes, as it moves and between strokes', async () => {
    const s = await start(await backendOf()), passes = () => told(s)!.classList.contains('passes');
    const rests = () => vi.waitFor(() => expect(passes()).toBe(false)), app = s.app.constructor, lasts = app.PASSES_FOR;
    // (No need to wait for a second each time.)
    onTestFinished(() => { app.PASSES_FOR = lasts; });
    app.PASSES_FOR = 200;
    await drawnAndTold(s);
    expect(passes()).toBe(true);
    await rests();
    dot(s);
    expect(passes()).toBe(true);
    await rests();
    // Something else is said, and it stands elsewhere.
    vi.spyOn(told(s)!, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 300, 80));
    s.app._say('Something else');
    await s.app.updateComplete;
    expect(passes()).toBe(true);
    await rests();
    // Not where it only is drawn anew.
    s.app._say('');
    await s.app.updateComplete;
    expect(passes()).toBe(false);
    // While a pen is down a palm may be too.
    const held = vi.spyOn(s.app.canvas, 'isHeld', 'get').mockReturnValue(true);
    dot(s);
    await later(500);
    expect(passes()).toBe(true);
    held.mockReturnValue(false);
    await rests();
  });

  it('is answered by pressing its button again where the first press was too soon, however soon the next one comes', async () => {
    const s = await start(await backendOf()), passes = () => told(s)!.classList.contains('passes');
    await drawnAndTold(s);
    vi.spyOn(told(s)!.querySelector('button')!, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 50, 60, 40));
    const tap = async (clientX: number) => {
      for (const type of ['pointerdown', 'pointerup']) {
        s.app.canvas.dispatchEvent(Object.assign(new Event(type, { bubbles: true, composed: true }), { pointerId: 5, pointerType: 'touch', isPrimary: true, buttons: 0, clientX, clientY: 60 }));
      }
      await later(300);
    };
    expect(passes()).toBe(true);
    for (let i = 0; i < 3; i++) await tap(120);
    expect(passes()).toBe(false);
    // Those beside it are the drawing's.
    for (let i = 0; i < 3; i++) await tap(170);
    expect(passes()).toBe(true);
    await vi.waitFor(() => expect(passes()).toBe(false));
  });

  it('comes the next time where the page was closed before: nothing of that time is stored but the drawing, and what follows is recorded', async () => {
    const backend = await backendOf(), s = await start(backend);
    await firstPicture(s);
    dot(s);
    s.draw(1);
    await recorded(s);
    await s.save();
    window.dispatchEvent(new Event('pagehide'));
    await settle();
    s.app.remove();
    await settle();
    expect(await headers(backend)).toEqual([]);
    const again = await start(backend);
    expect(again.app.canvas.getHistory()).toHaveLength(1);
    await firstPicture(again);
    await drawnAndTold(again, 2);
    await vi.waitFor(async () => expect(await film(backend, again.app._currentProject.id)).toEqual([[1], [1, 2]]));
  });

  it('has nothing recorded where it is refused: what there is goes, of drawings left before it was answered too, and what is said of it stays for six seconds', async () => {
    const backend = await backendOf(), s = await start(backend);
    switchRecording(false);
    await s.create('Older');
    const older = s.app._currentProject;
    s.draw(9);
    await s.save();
    localStorage.clear();
    window.dispatchEvent(new StorageEvent('storage', { key: null }));
    await s.create('Left');
    await drawnAndTold(s);
    await vi.waitFor(async () => expect(await headers(backend)).toHaveLength(1));
    await s.create('Dragon');
    await drawnAndTold(s, 2);
    await s.save();
    expect(await headers(backend)).toEqual([{ on: true, frames: [2] }, { on: true, frames: [2] }]);
    // It says beforehand whose go.
    expect(told(s)!.textContent).toContain('“Don\'t record” also deletes what was recorded so far, in other drawings too.');
    const say = vi.spyOn(s.app, '_say');
    press(s, 'Don\'t record');
    await vi.waitFor(async () => expect(await headers(backend)).toEqual([{ on: false, frames: [] }]));
    await s.app.updateComplete;
    expect([told(s), settings().record, settings().told]).toEqual([null, false, true]);
    expect(say.mock.calls).toEqual([['Not recording, and what was recorded before you answered is deleted, in other drawings too. You can turn it on under Time-lapse in the project menu.']]);
    expect(s.notice()!.textContent).toContain('Not recording,');
    // From then on nothing is, in this drawing, in one that was there before, or in a new one.
    for (const where of ['Dragon', 'Older', 'New']) {
      if (where === 'Older') await s.open(older);
      if (where === 'New') await s.create(where);
      s.draw(3);
      await s.app._recorder?.settle();
      await s.save();
      expect(await headers(backend), where).toEqual([{ on: false, frames: [] }]);
    }
  });

  it('has only that go where it is refused which was recorded since it came: not what a file or a backup brought, nor what was there before', async () => {
    switchRecording(true);
    const backend = await backendOf(), before = await start(backend);
    await before.create('Dragon');
    const dragon = before.app._currentProject;
    before.draw(1);
    await recorded(before);
    await before.save();
    // A film from somebody else, as a file or a backup has it.
    const theirs = new Recording();
    await theirs.begin('start', 100, 100, () => [255, 255, 255, 255]);
    for (const n of [7, 8]) await theirs.frame({ x: n, y: 0, w: 1, h: 1 }, () => [n, 0, 255, 255]);
    const cat = (await addProject(backend, await recordedAs({ ...await project('Cat'), meta: { ...(await project('Cat')).meta, id: 'cat' } }, theirs))).id;
    expect(await film(backend, cat)).toEqual([[], [7], [7, 8]]);
    // The browser has lost what was set, so they are told once more.
    before.app.remove();
    localStorage.clear();
    const s = await start(backend);
    await vi.waitFor(() => expect(s.name()).toBe('Dragon'));
    await drawnAndTold(s, 2);
    await vi.waitFor(async () => expect(await headers(backend)).toContainEqual({ on: true, frames: [2, 2] }));
    await s.open({ ...dragon, id: cat });
    s.draw(3);
    await recorded(s);
    await s.save();
    await s.create('Dog');
    const dog = s.app._currentProject;
    s.draw(4);
    await recorded(s);
    await s.save();
    // Nor does it get lost which is which where the page is loaded anew before they answer.
    const again = await start(backend);
    await again.open(dragon);
    await drawnAndTold(again, 5);
    await again.save();
    await vi.waitFor(async () => expect((await headers(backend)).map(({ on, frames }) => [on, ...frames].join()).sort()).toEqual(['true,2', 'true,2,3', 'true,3,2']));
    press(again, 'Don\'t record');
    await vi.waitFor(async () => expect(await backend.timeLapses!.header(dog.id)).toBeNull());
    expect([await film(backend, dragon.id), await film(backend, cat)]).toEqual([[[], [1]], [[], [7], [7, 8]]]);
    expect([(await backend.timeLapses!.header(dragon.id))!.on, (await backend.timeLapses!.header(cat))!.on]).toEqual([false, undefined]);
    // No drawing goes on being recorded, whatever it still has.
    for (const id of [cat, dragon.id]) {
      await again.open({ ...dragon, id });
      again.draw(6);
      await again.app._recorder.settle();
      await again.save();
      expect(again.context().timeLapse).toEqual({ on: false, hasSteps: true });
    }
    expect([(await film(backend, dragon.id)).length, (await film(backend, cat)).length]).toEqual([2, 3]);
    // And where it is again, it goes on from there.
    await again.app._recordThis(true);
    await recorded(again);
    await again.app._storeTimeLapse();
    expect((await film(backend, dragon.id)).at(-1)).toEqual([1, 2, 5, 6]);
  });

  it('is answered by looking at a recording: later nothing goes that was seen there', async () => {
    const backend = await backendOf(), s = await start(backend);
    await drawnAndTold(s);
    s.app._projectCommand('time-lapse');
    await s.app.updateComplete;
    expect([told(s), settings().told, settings().unanswered]).toEqual([null, true, undefined]);
    expect(s.app._timeLapseDialog.open).toBe(true);
  });

  it('hands the keyboard back to the editor, as every notice does', async () => {
    const s = await start(await backendOf());
    s.app.tabIndex = 0;
    await drawnAndTold(s);
    for (const label of ['OK', '×']) {
      const button = [...s.app.shadowRoot.querySelectorAll('.notice button')].find((b): b is HTMLButtonElement => (b as HTMLElement).textContent === label)!;
      button.focus();
      expect(s.app.shadowRoot.activeElement).toBe(button);
      button.click();
      await settle();
      expect([button.isConnected, s.app.shadowRoot.activeElement, document.activeElement === s.app]).toEqual([false, null, true]);
      s.app._say('Something else');
      await s.app.updateComplete;
    }
  });

  it('waits for Child Mode to end, in which nothing is recorded', async () => {
    const backend = await backendOf(), s = await start(backend);
    s.context().setChildMode(true);
    await s.app.updateComplete;
    s.draw(1);
    await s.app._recorder.settle();
    await s.save();
    await later(30);
    expect([told(s), await headers(backend)]).toEqual([null, []]);
    s.context().setChildMode(false);
    await s.app.updateComplete;
    await vi.waitFor(() => expect(told(s)).not.toBeNull(), { timeout: 3000 });
    // One that is there goes for as long, too.
    s.context().setChildMode(true);
    await s.app.updateComplete;
    expect(told(s)).toBeNull();
    s.context().setChildMode(false);
    await s.app.updateComplete;
    expect(told(s)).not.toBeNull();
  });

  it('is never an embedded editor’s', async () => {
    const s = await start();
    s.draw(1);
    await later(250);
    expect([told(s), s.app._recorder, s.context().timeLapse]).toEqual([null, null, null]);
    s.app._projectCommand('time-lapse');
    expect(s.app._timeLapseDialog.open).toBe(false);
  });

  it('doesn’t come back once it was in view for ten seconds, but stays until then and after', async () => {
    const backend = await backendOf(), s = await start(backend);
    await drawnAndTold(s);
    await vi.waitFor(() => expect(s.app._toldFor).toBe(1), { timeout: 3000 });
    expect(settings().told).toBe(false);
    // Behind a dialog nobody reads it.
    s.app._newProjectDialog.show([], null);
    await later(1100);
    expect(s.app._toldFor).toBeLessThanOrEqual(2);
    s.app._newProjectDialog.dismiss();
    s.app._toldFor = 9;
    await vi.waitFor(() => expect(settings().told).toBe(true), { timeout: 3000 });
    expect(told(s)).not.toBeNull();
    // Its answer counts all the same.
    press(s, 'Don\'t record');
    await vi.waitFor(async () => expect(await headers(backend)).toEqual([{ on: false, frames: [] }]));
    expect(settings().record).toBe(false);
  });

  it('is answered by what is set about recordings, and in every tab', async () => {
    const backend = await backendOf(), s = await start(backend);
    await drawnAndTold(s);
    switchRecording(true);
    await s.app.updateComplete;
    expect(told(s)).toBeNull();
    localStorage.clear();
    window.dispatchEvent(new StorageEvent('storage', { key: null }));
    s.draw(2);
    await recorded(s);
    await vi.waitFor(() => expect(told(s)).not.toBeNull());
    await s.app._recordThis(true);
    await s.app.updateComplete;
    expect([told(s), settings().told]).toEqual([null, true]);
  });
});

/** Opens the viewer as the menu does; what it plays. */
async function watch(s: App, view = 'film') {
  s.app._projectCommand('time-lapse');
  const dialog = s.app._timeLapseDialog;
  await vi.waitFor(() => expect(dialog._view).toBe(view), { timeout: 3000 });
  await dialog.updateComplete;
  const root = dialog.shadowRoot as ShadowRoot;
  return {
    dialog, root,
    frames: () => dialog._parts.source.records.map(({ frames }: { frames: number }) => frames),
    /** The pixels that `draw` painted, by `n`, in the last picture of the film. */
    async ends() {
      await dialog._film.seek(dialog._film.length);
      const { data } = dialog._film.picture;
      return Array.from({ length: 99 }, (_, i) => i + 1).filter(n => data[4 * n] !== 255);
    },
    turn: (label: string) => [...root.querySelectorAll('label.switch')].find(l => l.textContent!.includes(label))!.querySelector('input')!.click(),
  };
}

describe('the viewer', () => {
  it('has the newest stroke before that is saved, and ends with the drawing as it is on screen', async () => {
    const backend = await backendOf(), s = await start(backend);
    s.draw(1);
    s.draw(2);
    const { frames, ends, dialog } = await watch(s);
    // (One after the other without a pause is one frame.)
    expect([frames(), await ends(), await headers(backend)]).toEqual([[2], [1, 2], []]);
    dialog.dismiss();
    s.draw(3);
    // A step that isn't recorded yet, because the machine is slow, is in its last picture all the same.
    vi.spyOn(s.app._recorder, 'settle').mockResolvedValue(undefined);
    const again = await watch(s);
    expect([again.frames(), await again.ends()]).toEqual([[2], [1, 2, 3]]);
  });

  it('goes on playing what it opened with, whatever is stored, undone or deleted meanwhile', async () => {
    const backend = await backendOf(), s = await start(backend);
    s.draw(1);
    await recorded(s);
    await s.save();
    s.draw(2);
    await recorded(s);
    const source: FilmSource = s.app._recorder.source(), rowsOf = async () => (await source.record(source.records[0].n))!.rows.length;
    const before = await rowsOf();
    expect([source.records.map(({ frames }) => frames), before]).toEqual([[3], 3]);
    await s.save();
    expect(await rowsOf()).toBe(3);
    s.context().undo();
    s.draw(3);
    await recorded(s);
    // What wasn't stored as it opened is there still.
    expect([source.records[0].frames, await rowsOf()]).toEqual([3, 3]);
    await s.save();
    await s.app._recorder.deleteAll();
    await s.app._storeTimeLapse();
    expect(source.records[0].frames).toBe(3);
  });

  it('plays what is stored in a tab that only shows the drawing, whatever that has of it, and ends with the last picture recorded', async () => {
    fakeLocks();
    const backend = await backendOf(), one = await start(backend);
    one.draw(1);
    await recorded(one);
    await one.save();
    const two = await start(backend);
    await vi.waitFor(() => expect(two.app._readOnly).toBe(true));
    // It doesn't know of this one.
    one.draw(2);
    await recorded(one);
    await one.save();
    const { dialog, frames, ends, root } = await watch(two);
    expect([dialog._parts.last, frames(), await ends()]).toEqual([null, [3], [1, 2]]);
    expect(root.querySelectorAll('[role=switch]')).toHaveLength(1);
    expect(root.textContent).toContain('Another tab has this drawing open.');
    dialog.dismiss();
    // Nor has one without a canvas anything but that.
    two.app._noCanvas = true;
    const other = await watch(two);
    expect([other.dialog._parts.last, await other.ends()]).toEqual([null, [1, 2]]);
    // The switch that is left there is all tabs'.
    other.turn('Record new drawings');
    await vi.waitFor(() => expect(settings().record).toBe(false));
  });

  it('finishes a stroke under way and typed text, and goes as the project does', async () => {
    const backend = await backendOf(), s = await start(backend), project = s.app._currentProject;
    s.draw(1);
    await recorded(s);
    const finished = ['finishStroke', 'commitPendingText', 'finishPendingFill'].map(name => vi.spyOn(s.app.canvas, name));
    const { dialog } = await watch(s);
    for (const f of finished) expect(f).toHaveBeenCalled();
    s.app._readOnly = true;
    await s.app.updateComplete;
    expect(dialog.open).toBe(false);
    s.app._readOnly = false;
    await watch(s);
    await s.create('Other');
    expect(dialog.open).toBe(false);
    await watch(s, 'empty');
    await s.open(project);
    expect([dialog.open, dialog._film]).toEqual([false, null]);
    // Nothing is shown of a project that is on its way out.
    s.app._handingOver = true;
    s.app._projectCommand('time-lapse');
    expect(dialog.open).toBe(false);
    s.app._handingOver = false;
  });

  it('says first to keep the changes of a drawing that was taken', async () => {
    const s = await start(await backendOf()), say = vi.spyOn(s.app, '_say');
    s.app._stranded = true;
    s.app._projectCommand('time-lapse');
    expect([say.mock.calls, s.app._timeLapseDialog.open]).toEqual([[['First keep or discard the changes on screen']], false]);
  });
});

describe('a video', () => {
  const exporting = async (s: App) => {
    s.app._requestSave();
    await s.app.updateComplete;
    const dialog = s.app._exportDialog;
    await dialog.updateComplete;
    return { dialog, button: () => dialog.shadowRoot.querySelector('.time-lapse') as HTMLButtonElement | null };
  };

  it('is offered with the exports once something is recorded, and is of all of it', async () => {
    const fake = installFakeEncoder(), s = await start(await backendOf());
    await firstPicture(s);
    const { dialog, button } = await exporting(s);
    expect([dialog.open, button()]).toEqual([true, null]);
    // What is recorded may be known only after it opened.
    s.draw(1);
    await recorded(s);
    await s.app.updateComplete;
    await dialog.updateComplete;
    button()!.click();
    const viewer = s.app._timeLapseDialog, footer = () => viewer.shadowRoot.querySelector('footer');
    expect([dialog.open, viewer.open]).toEqual([false, true]);
    await vi.waitFor(() => expect(viewer._view).toBe('film'));
    await viewer.updateComplete;
    footer().querySelector('.primary').click();
    await vi.waitFor(() => expect(viewer._video?.is).toBe('made'), { timeout: 5000 });
    expect(viewer._video.file.name).toBe(`${s.app._currentProject.name} time-lapse.mp4`);
    expect(fake.frames.length).toBe(Math.round(viewer._film.length * 30));
    expect(readMp4(new Uint8Array(await viewer._video.file.arrayBuffer())).samples).toHaveLength(fake.frames.length);
    expect(fake.open()).toBe(0);
  });

  it('is called off as the drawing goes to another tab', async () => {
    const fake = installFakeEncoder(), s = await start(await backendOf());
    // One that gets nowhere.
    vi.spyOn((globalThis as any).VideoEncoder.prototype, 'encode').mockImplementation(function (this: any) { this.encodeQueueSize++; });
    s.draw(1);
    await recorded(s);
    const { dialog } = await watch(s);
    dialog._makeVideo();
    await vi.waitFor(() => expect(fake.encoders[0]?.encodeQueueSize).toBe(4));
    s.app._readOnly = true;
    await s.app.updateComplete;
    await vi.waitFor(() => expect(fake.open()).toBe(0));
    expect([dialog.open, dialog._video]).toEqual([false, null]);
  });
});

describe('the switches', () => {
  it('are each for what they say: the drawing’s own leaves the others, and that for new ones the open one', async () => {
    const backend = await backendOf(), s = await start(backend), on = () => s.context().timeLapse.on;
    switchRecording(false);
    await s.create('Older');
    const older = s.app._currentProject;
    s.draw(1);
    await s.save();
    await s.create('Dragon');
    const dragon = s.app._currentProject;
    switchRecording(true);
    await firstPicture(s);
    s.draw(1);
    await recorded(s);
    await s.save();
    let viewer = await watch(s);
    viewer.turn('Record new drawings');
    await vi.waitFor(async () => expect(settings().record).toBe(false));
    await s.app.updateComplete;
    expect([on(), viewer.dialog.open]).toEqual([true, true]);
    viewer.dialog.dismiss();
    s.draw(2);
    await recorded(s);
    await s.save();
    expect(await film(backend, dragon.id)).toEqual([[], [1], [1, 2]]);
    // One that has nothing yet goes by the general one, then as now.
    await s.open(older);
    expect([on(), s.context().timeLapse.hasSteps]).toEqual([false, false]);
    s.draw(3);
    await s.save();
    expect(await backend.timeLapses!.header(older.id)).toBeNull();
    viewer = await watch(s, 'empty');
    viewer.turn('Record this drawing');
    await vi.waitFor(() => expect(on()).toBe(true));
    expect(settings().record).toBe(false);
    viewer.dialog.dismiss();
    await firstPicture(s);
    s.draw(4);
    await recorded(s);
    await s.save();
    expect(await film(backend, older.id)).toEqual([[1, 3], [1, 3, 4]]);
    // Off again, what there is stays, and is what the film ends with, but for the drawing.
    viewer = await watch(s);
    viewer.turn('Record this drawing');
    await vi.waitFor(async () => expect((await backend.timeLapses!.header(older.id))!.on).toBe(false));
    viewer.dialog.dismiss();
    s.draw(5);
    await s.app._recorder.settle();
    await s.save();
    expect(await film(backend, older.id)).toEqual([[1, 3], [1, 3, 4]]);
    // It is the drawing's: after a reload too, whatever new ones do.
    switchRecording(true);
    const again = await start(backend);
    await vi.waitFor(() => expect(again.name()).toBe('Older'));
    await vi.waitFor(() => expect(again.context().timeLapse).toEqual({ on: false, hasSteps: true }));
  });

  it('and deleting leaves the drawing, and what is drawn from then on', async () => {
    const backend = await backendOf(), s = await start(backend), { id } = s.app._currentProject;
    s.draw(1);
    await recorded(s);
    await s.save();
    const looks = s.looks(), { dialog, root } = await watch(s);
    const answer = async (label: string) => {
      ([...root.querySelectorAll('button')].find(b => b.textContent!.trim() === 'Delete time-lapse…') as HTMLButtonElement).click();
      const confirm = s.app.shadowRoot.querySelector('confirm-dialog');
      await vi.waitFor(() => expect(confirm.open).toBe(true));
      expect(confirm.shadowRoot.textContent).toContain('Delete how “Untitled” was drawn? The drawing itself stays. This cannot be undone.');
      [...confirm.shadowRoot.querySelectorAll('button')].find((b: Element) => b.textContent!.trim() === label).click();
      await settle();
    };
    await answer('Cancel');
    expect([dialog._view, await film(backend, id)]).toEqual(['film', [[], [1]]]);
    await answer('Delete');
    await vi.waitFor(() => expect(dialog._view).toBe('empty'));
    await s.app.updateComplete;
    expect([await headers(backend), s.context().timeLapse, s.looks() === looks]).toEqual([[{ on: true, frames: [] }], { on: true, hasSteps: false }, true]);
    dialog.dismiss();
    await firstPicture(s);
    s.draw(2);
    await recorded(s);
    await s.save();
    expect(await film(backend, id)).toEqual([[1], [1, 2]]);
    // Undone beyond what the recording begins with, it is one with the drawing still.
    s.context().undo();
    s.context().undo();
    await recorded(s);
    await s.save();
    expect((await film(backend, id)).pop()).toEqual([]);
  });

  it('do as they are told where another tab has changed the recording, and say so where they can’t', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const backend = await backendOf(), s = await start(backend), { id } = s.app._currentProject, store = backend.timeLapses!;
    s.draw(1);
    await recorded(s);
    await s.save();
    const { revision, ...was } = (await store.header(id))!;
    await store.write({ header: { ...was, revision: revision + 1 }, from: revision, cut: [], add: [] });
    vi.spyOn(s.app, '_confirm').mockResolvedValue(true);
    expect(await s.app._deleteTimeLapse('Untitled')).toBe('deleted');
    expect(await headers(backend)).toEqual([{ on: true, frames: [] }]);
    const write = vi.spyOn(store, 'write').mockRejectedValue(new Error('no room'));
    s.draw(2);
    await recorded(s);
    expect(await s.app._deleteTimeLapse('Untitled')).toBe('failed');
    await s.app._recordThis(false);
    write.mockRestore();
    // It is done with the next save.
    await s.save();
    expect(await headers(backend)).toEqual([{ on: false, frames: [] }]);
  });
});

describe('what the menus know', () => {
  it('is whether the drawing is recorded, and is the same object until that is another', async () => {
    const backend = await backendOf(), s = await start(backend), known = () => s.app._provider.value.timeLapse;
    await recorded(s);
    await s.app.updateComplete;
    const first = known();
    expect(first).toEqual({ on: true, hasSteps: false });
    s.draw(1);
    await recorded(s);
    await s.save();
    await s.app.updateComplete;
    const second = known();
    expect(second).toEqual({ on: true, hasSteps: true });
    const update = vi.spyOn(s.app, 'requestUpdate');
    s.draw(2);
    update.mockClear();
    await recorded(s);
    await s.app._storeTimeLapse();
    // Being recorded has nobody render.
    expect(update).not.toHaveBeenCalled();
    await s.app.updateComplete;
    expect(known()).toBe(second);
    await s.app._recordThis(false);
    await s.app.updateComplete;
    expect(known()).toEqual({ on: false, hasSteps: true });
  });

  it('is nothing of a recording that this tab doesn’t follow, or can’t make', async () => {
    fakeLocks();
    const backend = await backendOf();
    await start(backend);
    const two = await start(backend);
    await vi.waitFor(() => expect(two.app._readOnly).toBe(true));
    await two.app.updateComplete;
    expect(two.app._provider.value.timeLapse).toEqual({ on: null, hasSteps: false });
    const without = await backendOf();
    Object.defineProperty(without, 'timeLapses', { value: undefined });
    const three = await start(without);
    expect(three.app._provider.value.timeLapse).toBeNull();
  });
});
