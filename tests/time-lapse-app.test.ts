import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProjectService } from '../src/storage/project-service.ts';
import type { MockBackend } from '../src/storage/testing/mock-backend.ts';
import { loadTimeLapseSettings } from '../src/time-lapse/settings.ts';
import * as historySize from '../src/utils/history-size.ts';
import { makeCanvas } from './helpers.ts';
import { FakeChannel, fakeLocks } from './tabs.ts';
import { stored, switchRecording } from './time-lapse-editor.ts';
import { backendOf, installWholeApp, PAGE, room, settle, SIDE, start } from './whole-app.ts';

// When the whole app records: from the first step of a drawing on, for as long
// as this tab may save it, and none but that drawing.

installWholeApp();
beforeEach(() => {
  vi.stubGlobal('BroadcastChannel', FakeChannel);
  switchRecording(true);
});
afterEach(() => { FakeChannel.open.clear(); });

type App = Awaited<ReturnType<typeof start>>;
const WHITE = [255, 255, 255, 255];

/** Everything there is to record, recorded; the recorder. */
async function recorded(s: App) {
  const recorder = s.app._recorder;
  expect(recorder).toBeTruthy();
  await recorder._opened;
  for (let i = 0; i < 20 && recorder._waits; i++) {
    recorder._isTouched ||= recorder._waits;
    await recorder.settle();
  }
  expect(recorder._waits).toBe(false);
  return recorder;
}

/** The pixels that `draw` painted, by `n`, in each frame that is stored of a drawing: `[1, 2]` has those of the first two steps. */
async function film(backend: MockBackend, id: string) {
  const frames = await stored(backend, id);
  return frames.map(({ data }) => {
    const painted: number[] = [];
    for (let n = 1; n < 100; n++) if (data[4 * n] !== 255 && data[4 * n + 3] > 0 && data[4 * n + 2] > 250) painted.push(n);
    return painted;
  });
}

const at = (frame: { data: Uint8ClampedArray }, n: number) => [...frame.data.subarray(4 * n, 4 * n + 4)];

describe('a recording begins', () => {
  it('with the blank page, and has the first stroke of the first drawing there is as a step like any other', async () => {
    const backend = await backendOf(), s = await start(backend);
    s.draw(1);
    s.draw(2);
    await recorded(s);
    s.draw(3);
    await recorded(s);
    await s.save();
    const { id } = s.app._currentProject;
    expect(await film(backend, id)).toEqual([[], [1, 2], [1, 2, 3]]);
    const [first] = await stored(backend, id);
    expect([at(first, 1), at(first, 50)]).toEqual([WHITE, WHITE]);
    s.context().undo();
    s.context().undo();
    s.context().undo();
    await recorded(s);
    await s.save();
    // All that was painted can be undone, down to the page.
    expect(await film(backend, id)).toEqual([[]]);
  });

  it('likewise in each new project, each for itself', async () => {
    const backend = await backendOf(), s = await start(backend), made: string[] = [];
    for (const [i, name] of ['A', 'B'].entries()) {
      await s.create(name);
      s.draw(10 + i);
      await recorded(s);
      made.push(s.app._currentProject.id);
    }
    await s.save();
    expect(await film(backend, made[0])).toEqual([[], [10]]);
    expect(await film(backend, made[1])).toEqual([[], [11]]);
    // The drawing gone back to goes on where it was.
    await s.open((await backend.projects.get(made[0]))!);
    s.draw(12);
    await recorded(s);
    await s.save();
    expect(await film(backend, made[0])).toEqual([[], [10], [10, 12]]);
    expect(await film(backend, made[1])).toEqual([[], [11]]);
  });

  it('with the page as it is in a drawing that there was before', async () => {
    switchRecording(false);
    const backend = await backendOf(), s = await start(backend);
    await s.create('Old');
    const { id } = s.app._currentProject;
    s.draw(1);
    await s.save();
    await s.create('Other');
    switchRecording(true);
    await s.open((await backend.projects.get(id))!);
    s.draw(2);
    await recorded(s);
    s.draw(3);
    await recorded(s);
    await s.save();
    expect(await film(backend, id)).toEqual([[1, 2], [1, 2, 3]]);
  });

  it('in the new drawing that takes the place of one that can’t be opened', async () => {
    const backend = await backendOf(), s = await start(backend);
    await s.create('Broken');
    const broken = s.app._currentProject;
    s.draw(1);
    await s.save();
    await s.create('Other');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const get = backend.state.get.bind(backend.state);
    vi.spyOn(backend.state, 'get').mockImplementation(async id => {
      if (id === broken.id) throw new Error('It can’t be read');
      return get(id);
    });
    await s.open(broken);
    expect(s.app._currentProject.id).not.toBe(broken.id);
    s.draw(7);
    await recorded(s);
    await s.save();
    expect((await film(backend, s.app._currentProject.id)).at(-1)).toEqual([7]);
    expect(s.app._recorder.projectId).toBe(s.app._currentProject.id);
  });

  it('with the picture where a drawing is made of one', async () => {
    const backend = await backendOf(), s = await start(backend);
    const picture = makeCanvas(SIDE, SIDE);
    picture.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray([9, 0, 255, 255]), 1, 1), 9, 0);
    vi.stubGlobal('createImageBitmap', vi.fn(async () => Object.assign(picture, { close() {} })));
    await s.app.openImage(new Blob(['png']), { name: 'Picture' });
    await s.app.updateComplete;
    s.draw(20);
    await recorded(s);
    await s.save();
    // The page had it before anyone painted: there is no frame without.
    const all = await film(backend, s.app._currentProject.id);
    expect(all.length).toBeGreaterThan(0);
    expect(all.every(painted => painted.includes(9))).toBe(true);
    expect(all.at(-1)).toEqual([9, 20]);
  });

  it('with a new page of its own colour, or none', async () => {
    const backend = await backendOf(), s = await start(backend);
    for (const [background, first] of [[null, [0, 0, 0, 0]], ['#102030', [16, 32, 48, 255]]] as const) {
      await s.app.newDocument(40, 30, { background });
      await s.app.updateComplete;
      s.draw(5);
      await recorded(s);
      await s.save();
      const frames = await stored(backend, s.app._currentProject.id);
      expect(frames.map(({ width, height }) => [width, height])).toEqual([[40, 30], [40, 30]]);
      for (const pixel of [at(frames[0], 5), at(frames[0], 1199), at(frames[1], 1199)]) expect(pixel.every((value, i) => Math.abs(value - first[i]) <= 2)).toBe(true);
      expect(at(frames[1], 5)).not.toEqual(at(frames[0], 5));
    }
  });
});

describe('nothing is recorded', () => {
  it('as long as nobody switched it on, embedded, or where a host’s storage has no room for it', async () => {
    const strokes = async (s: App) => {
      await s.app.updateComplete;
      expect(s.app._newTrace()).toBeNull();
      s.draw(1);
      await s.app._recorder?.settle();
      await s.save();
    };
    switchRecording(false);
    const backend = await backendOf();
    await strokes(await start(backend));
    localStorage.clear();
    const s = await start(await backendOf());
    await strokes(s);
    expect(await s.app._backend.timeLapses.headers()).toEqual([]);
    expect(await backend.timeLapses!.headers()).toEqual([]);
    switchRecording(true);
    const embedded = await start();
    await strokes(embedded);
    expect(embedded.app._recorder).toBeNull();
    expect(await embedded.app._backend.timeLapses.headers()).toEqual([]);
    const without = await backendOf();
    Object.defineProperty(without, 'timeLapses', { value: undefined });
    const other = await start(without);
    await strokes(other);
    expect(other.app._recorder).toBeNull();
    expect(other.app._saveError).toBeFalsy();
  });

  it('of what the settings say but by a plain yes', () => {
    expect(loadTimeLapseSettings()).toEqual({ record: true });
    for (const said of ['{"record":false}', '{"record":1}', '{}', 'null', '[]', 'no']) {
      localStorage.setItem('ketchup-time-lapse', said);
      expect(loadTimeLapseSettings()).toEqual({ record: false });
    }
    localStorage.clear();
    expect(loadTimeLapseSettings()).toEqual({ record: false });
  });
});

describe('where the open drawing is another', () => {
  it('has all that was recorded of the one before stored, and cuts nothing off as that is let go of', async () => {
    const backend = await backendOf(), canvases = room(1000, 1000), s = await start(backend);
    await s.create('A');
    const a = s.app._currentProject;
    for (let n = 1; n <= 3; n++) {
      s.draw(n);
      await recorded(s);
    }
    await s.save();
    await s.create('B');
    const b = s.app._currentProject;
    s.draw(4);
    // (Not even looked at yet.)
    canvases.limit = 7.5 * PAGE;
    vi.mocked(historySize.openingBudget).mockReturnValue(1);
    await s.open(a);
    expect(await film(backend, b.id)).toEqual([[], [4]]);
    await s.open(b);
    await s.open(a);
    expect(await film(backend, a.id)).toEqual([[], [1], [1, 2], [1, 2, 3]]);
    expect(await film(backend, b.id)).toEqual([[], [4]]);
    s.context().undo();
    await recorded(s);
    await s.save();
    expect(await film(backend, a.id)).toEqual([[], [1], [1, 2]]);
  });

  it('goes on in the document that a host gets back, as its replacement fails', async () => {
    const s = await start();
    Object.defineProperty(s.app, '_recordsNew', { value: true });
    await s.app.newDocument(SIDE, SIDE);
    await s.app.updateComplete;
    s.draw(1);
    await recorded(s);
    const { id } = s.app._currentProject;
    vi.stubGlobal('createImageBitmap', vi.fn(async () => { throw new DOMException('No picture', 'InvalidStateError'); }));
    await expect(s.app.openImage(new Blob(['no'], { type: 'image/png' }))).rejects.toThrow();
    // (That fails before anything is replaced; this after.)
    vi.spyOn(s.app, '_showFreshDocument').mockImplementationOnce(() => { throw new RangeError('No memory'); });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(s.app.newDocument(50, 50)).rejects.toThrow();
    await s.app.updateComplete;
    expect(s.app._currentProject.id).toBe(id);
    s.draw(2);
    await recorded(s);
    await vi.waitFor(async () => expect((await film(s.app._backend, id)).at(-1)).toEqual([1, 2]));
    expect(await film(s.app._backend, id)).toEqual([[], [1], [1, 2]]);
  });

  it('follows it through Child Mode, whose steps are one frame once that is left', async () => {
    const backend = await backendOf(), s = await start(backend), { id } = s.app._currentProject;
    s.draw(1);
    await recorded(s);
    s.context().setChildMode(true);
    await s.app.updateComplete;
    expect(s.app._newTrace()).toBeNull();
    s.draw(2);
    s.draw(3);
    await s.app._recorder.settle();
    await s.save();
    expect(await film(backend, id)).toEqual([[], [1]]);
    s.context().setChildMode(false);
    await s.app.updateComplete;
    await recorded(s);
    await s.save();
    await s.app._storeTimeLapse();
    expect(await film(backend, id)).toEqual([[], [1], [1, 2, 3]]);
  });
});

describe('with several tabs', () => {
  const useHere = (s: App) => s.app._editHere(true);
  /** Another tab taking `id` by "Use here anyway". */
  async function stealElsewhere(locks: ReturnType<typeof fakeLocks>, id: string) {
    void locks.request(`ketchup-project:${id}`, { steal: true }, () => new Promise(() => {})).catch(() => {});
    await settle();
  }

  it('is handed over whole, and only the tab that edits a drawing records it', async () => {
    fakeLocks();
    const backend = await backendOf(), one = await start(backend), { id } = one.app._currentProject;
    one.draw(1);
    await recorded(one);
    await one.save();
    const two = await start(backend);
    await vi.waitFor(() => expect(two.app._readOnly).toBe(true));
    expect(two.app._recorder).toBeNull();
    // Not looked at yet, and not saved.
    one.draw(2);
    const recorder = one.app._recorder;
    await useHere(two);
    expect(two.app._readOnly).toBe(false);
    expect(await film(backend, id)).toEqual([[], [1], [1, 2]]);
    await vi.waitFor(() => expect(one.app._recorder).toBeNull());
    expect(recorder._isEnded).toBe(true);
    two.draw(3);
    await recorded(two);
    await two.save();
    expect(await film(backend, id)).toEqual([[], [1], [1, 2], [1, 2, 3]]);
    await useHere(one);
    await vi.waitFor(() => expect(two.app._recorder).toBeNull());
    one.context().undo();
    await recorded(one);
    await one.save();
    expect(await film(backend, id)).toEqual([[], [1], [1, 2]]);
  });

  it('ends as the drawing is taken, and the one kept instead is recorded or not as that was', async () => {
    const locks = fakeLocks(), backend = await backendOf(), s = await start(backend), { id } = s.app._currentProject;
    s.draw(1);
    await recorded(s);
    await s.save();
    await s.app._storeTimeLapse();
    // Somebody switched it off here, or on where the others aren't: it is the drawing's own.
    switchRecording(false);
    s.draw(2);
    const were = await film(backend, id), recorder = s.app._recorder;
    await stealElsewhere(locks, id);
    expect(s.app._stranded).toBe(true);
    await s.app.updateComplete;
    expect(s.app._recorder).toBeNull();
    await recorder.settle();
    await recorder.store();
    expect(await film(backend, id)).toEqual(were);
    await s.app._keepAsNewProject();
    await s.app.updateComplete;
    const copy = s.app._currentProject;
    expect(copy.id).not.toBe(id);
    expect((await backend.timeLapses!.header(copy.id))!.on).toBe(true);
    s.draw(3);
    await recorded(s);
    await s.save();
    // Its recording begins with it.
    expect(await film(backend, copy.id)).toEqual([[1, 2, 3]]);
  });

  it('ends as the drawing is deleted elsewhere, whose switch the copy has all the same', async () => {
    fakeLocks();
    const backend = await backendOf(), s = await start(backend), { id } = s.app._currentProject;
    s.draw(1);
    await recorded(s);
    await s.save();
    await s.app._storeTimeLapse();
    switchRecording(false);
    s.draw(2);
    // (What `deleteProject` of another tab does to storage.)
    await new ProjectService(backend).deleteProject(id);
    await s.app._refreshProjects();
    await settle();
    await s.app.updateComplete;
    expect(s.app._projectGone).toBe(true);
    expect(s.app._recorder).toBeNull();
    expect(await backend.timeLapses!.header(id)).toBeNull();
    await s.app._keepAsNewProject();
    await s.app.updateComplete;
    expect((await backend.timeLapses!.header(s.app._currentProject.id))!.on).toBe(true);
    s.draw(3);
    await recorded(s);
    await s.save();
    expect(await film(backend, s.app._currentProject.id)).toEqual([[1, 2, 3]]);
  });

  it('is stored whole before storage closes for a newer build, and ends then', async () => {
    fakeLocks();
    const backend = await backendOf(), s = await start(backend), { id } = s.app._currentProject;
    s.draw(1);
    await s.app._onStorageVersionChange();
    await s.app.updateComplete;
    expect(s.app._recorder).toBeNull();
    expect(await film(backend, id)).toEqual([[], [1]]);
  });
});

describe('a page that goes', () => {
  it('stores what was recorded after its last save, without waiting', async () => {
    const backend = await backendOf(), s = await start(backend), { id } = s.app._currentProject;
    s.draw(1);
    await s.save();
    await recorded(s);
    expect(await film(backend, id)).toEqual([]);
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    s.app._onVisibilityChange();
    await settle();
    expect(await film(backend, id)).toEqual([[], [1]]);
    s.draw(2);
    await s.save();
    await recorded(s);
    s.app._onPageHide(new Event('pagehide'));
    await settle();
    expect(await film(backend, id)).toEqual([[], [1], [1, 2]]);
  });

  it('or an editor that is taken out of it, and back', async () => {
    const backend = await backendOf(), s = await start(backend), { id } = s.app._currentProject;
    s.draw(1);
    s.app.remove();
    await vi.waitFor(async () => expect(await film(backend, id)).toEqual([[], [1]]));
    document.body.append(s.app);
    await vi.waitFor(() => expect(s.app._recorder).toBeTruthy());
    s.draw(2);
    await recorded(s);
    await s.save();
    expect(await film(backend, id)).toEqual([[], [1], [1, 2]]);
  });
});
