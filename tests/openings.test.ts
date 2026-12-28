import { describe, expect, it, vi } from 'vitest';
import { StorageClosedError } from '../src/storage/errors.ts';
import type { MockBackend } from '../src/storage/testing/mock-backend.ts';
import type { ProjectMeta as StorageProjectMeta, SerializedMask } from '../src/storage/types.ts';
import type { PixelLayer } from '../src/types.ts';
import * as historySize from '../src/utils/history-size.ts';
import { openingIsMarked } from '../src/utils/opening-mark.ts';
import { filesOf } from './files-app.ts';
import { makeGroup } from './helpers.ts';
import { fakeLocks } from './tabs.ts';
import { backendOf, installWholeApp, PAGE, room, settle, SIDE, start } from './whole-app.ts';

// Opening one project after another in the whole app, in a browser that lets
// all canvases of a page take only so much, and what becomes of an opening
// that fails, is called off or ends the page.

installWholeApp();

/** Projects of `counts` layers each, every one with pixels and undo steps of its own, stored. */
async function stored(backend: MockBackend, counts: number[]) {
  const s = await start(backend), projects: { meta: StorageProjectMeta; looks: string }[] = [];
  const [first] = await backend.projects.list();
  for (const [i, count] of counts.entries()) {
    await s.create(`P${i}`);
    for (let j = 0; j < count; j++) {
      if (j > 0) s.context().addLayer();
      s.draw(10 * i + j + 1);
    }
    s.context().undo();
    await s.save();
    projects.push({ meta: s.app._currentProject, looks: s.looks() });
  }
  // The one that the app started with.
  await s.context().deleteProject(first.id);
  await vi.waitFor(async () => expect(await backend.projects.get(first.id)).toBeFalsy());
  await settle();
  return { s, projects };
}

describe('with room for only so many canvases', () => {
  it.each([
    ['makes room first where the budget says that both don\u2019t fit', 6],
    ['makes room and begins again where the browser refuses what the budget had room for', 1000],
  ])('%s', async (_what, budget) => {
    const backend = await backendOf();
    const canvases = room(1000, 1000), { s, projects: [a, b] } = await stored(backend, [4, 4]);
    // Four layers, and what drawing them takes, but not eight.
    canvases.limit = 7.5 * PAGE;
    vi.mocked(historySize.openingBudget).mockReturnValue(budget * PAGE);
    for (const { meta, looks } of [a, b, a]) {
      const before = canvases.refused;
      await s.open(meta);
      expect(s.name()).toBe(meta.name);
      expect(s.looks()).toBe(looks);
      expect(s.app._readOnly).toBe(false);
      expect(canvases.refused > before).toBe(budget === 1000);
    }
    expect(await s.names()).toEqual(['P0', 'P1']);
    // As good as ever: it can be drawn on, undone and stored.
    canvases.limit = 9 * PAGE;
    s.draw(99);
    await s.save();
    const now = s.looks();
    await s.open(b.meta);
    await s.open(a.meta);
    expect(s.looks()).toBe(now);
    s.context().undo();
    s.context().redo();
    expect(s.looks()).toBe(now);
  }, 15_000);

  it('is refused nothing in ten switches in a row, with a new project and a picture in between', async () => {
    const backend = await backendOf();
    const canvases = room(1000, 1000), { s, projects } = await stored(backend, [4, 4, 4, 4, 4]);
    await s.open(projects[0].meta);
    canvases.limit = 13 * PAGE;
    vi.mocked(historySize.openingBudget).mockReturnValue(9 * PAGE);
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 2 * SIDE, height: SIDE, close() {} })));
    const taken: number[] = [];
    for (let i = 1; i <= 10; i++) {
      const { meta, looks } = projects[i % 5];
      await s.open(meta);
      expect(s.looks()).toBe(looks);
      // Its first picture takes a canvas too.
      await s.app.canvas.whenShown();
      taken.push(canvases.taken());
      if (i === 4) {
        await s.create('New');
        expect(s.layers()).toHaveLength(1);
      }
      if (i === 7) {
        await s.app.openImage(new Blob(['png']), { name: 'Picture' });
        expect(s.app._state.documentWidth).toBe(2 * SIDE);
      }
    }
    expect(canvases.refused).toBe(0);
    // And there is no more each time.
    expect(new Set(taken).size).toBe(1);
  }, 20_000); // sixteen openings: long where the machine is busy

  it('leaves the open drawing be while what fits beside it is opened', async () => {
    const backend = await backendOf();
    const { s, projects: [a] } = await stored(backend, [2, 3]);
    const widths: number[] = [], get = backend.blobs.get.bind(backend.blobs);
    vi.spyOn(backend.blobs, 'get').mockImplementation(async ref => {
      widths.push(s.layers().length, s.app._state.documentWidth);
      return get(ref);
    });
    await s.open(a.meta);
    expect(new Set(widths)).toEqual(new Set([3, SIDE]));
    expect(s.looks()).toBe(a.looks);
  }, 15_000);

  it('never saves the page that stands in for a drawing let go of', async () => {
    const backend = await backendOf();
    const canvases = room(1000, 1000), { s, projects: [a, b] } = await stored(backend, [4, 4]);
    canvases.limit = 7.5 * PAGE;
    vi.mocked(historySize.openingBudget).mockReturnValue(6 * PAGE);
    const seen: number[] = [], get = backend.blobs.get.bind(backend.blobs);
    vi.spyOn(backend.blobs, 'get').mockImplementation(async ref => {
      seen.push(s.app._state.documentWidth);
      s.app._markDirty();
      void s.app._save(true);
      return get(ref);
    });
    const save = vi.spyOn(backend.state, 'save');
    await s.open(a.meta);
    expect(seen).toContain(1);
    await s.save();
    await settle();
    expect(save.mock.calls.every(([record]) => record.canvasWidth === SIDE && record.layers.length === 4)).toBe(true);
    expect((await backend.state.get(b.meta.id))!.layers).toHaveLength(4);
    expect(s.looks()).toBe(a.looks);
  });

  it.each([
    ['by the budget', 9],
    ['where the browser refuses it', 1000],
  ])('makes a new page at the size asked for, %s', async (_what, budget) => {
    const backend = await backendOf();
    const canvases = room(1000, 1000), { s } = await stored(backend, [4]);
    canvases.limit = 9.5 * PAGE;
    vi.mocked(historySize.openingBudget).mockReturnValue(budget * PAGE);
    await s.create('Wide', 6 * SIDE, SIDE);
    expect(s.name()).toBe('Wide');
    expect([s.app._state.documentWidth, s.app._state.documentHeight]).toEqual([6 * SIDE, SIDE]);
    expect(s.app._notice).toBe('');
    canvases.limit = 20 * PAGE;
    s.draw(3);
    await s.save();
    expect((await backend.state.get(s.app._currentProject.id))!.canvasWidth).toBe(6 * SIDE);
  });

  it('goes back to the project before where a new page doesn\u2019t fit alone either, and leaves none in the list', async () => {
    const backend = await backendOf();
    const canvases = room(1000, 1000), { s, projects: [a] } = await stored(backend, [4]);
    canvases.limit = 9.5 * PAGE;
    await s.create('Huge', 100 * SIDE, SIDE);
    expect(s.name()).toBe('P0');
    expect(s.looks()).toBe(a.looks);
    expect(await s.names()).toEqual(['P0']);
    expect(s.app._projectList.map((p: StorageProjectMeta) => p.name)).toEqual(['P0']);
    expect(s.app._readOnly).toBe(false);
    expect(s.notice()!.textContent).toContain("Couldn't make a canvas that large.");
    s.draw(7);
    await s.save();
    const now = s.looks();
    expect(await backend.history.getEntries(a.meta.id)).toHaveLength(s.app.canvas.getHistory().length);

    // One that a host asks for, and a picture of its own, likewise; it hears of it.
    await expect(s.app.newDocument(100 * SIDE, SIDE)).rejects.toThrow('This browser cannot make a 10000\u00d7100 canvas');
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 100 * SIDE, height: SIDE, close() {} })));
    await expect(s.app.openImage(new Blob(['png']))).rejects.toThrow('This browser cannot open a 10000\u00d7100 image');
    expect(s.name()).toBe('P0');
    expect(s.looks()).toBe(now);
    expect(await s.names()).toEqual(['P0']);
  });

  it('draws layer by layer where there is no canvas for copies of those over and under the active one', async () => {
    const backend = await backendOf(), canvases = room(1000, 1000), { s } = await stored(backend, [4]);
    const { canvas } = s.app, seen = () => {
      canvas.composite();
      return [...canvas.mainCanvas.getContext('2d').getImageData(0, 0, canvas.mainCanvas.width, canvas.mainCanvas.height).data].join();
    };
    const before = seen();
    canvas._releaseLayerStacks();
    canvases.limit = canvases.taken();
    expect(seen()).toBe(before);
    expect(canvases.refused).toBeGreaterThan(0);
    // As it would without one of them.
    s.context().setLayerVisibility(s.layers()[0].id, false);
    await s.app.updateComplete;
    expect(seen()).not.toBe(before);
  });

  it('frees the canvases of a host\u2019s document once another has taken its place, and not where none could', async () => {
    const { app } = await start();
    await app.newDocument(SIDE, SIDE);
    const canvases = room(1000);
    const canvas = app._state.layers[0].canvas as HTMLCanvasElement;
    await expect(app._replaceDocument(SIDE, SIDE, null, 'Failing', () => { throw new Error('paint'); })).rejects.toThrow('paint');
    expect(app._state.layers[0].canvas).toBe(canvas);
    expect(canvas.width).toBe(SIDE);
    // Nothing is left of what was made for the other.
    expect(canvases.live().filter(c => c !== canvas)).toEqual([]);
    await app.newDocument(SIDE, SIDE);
    expect(canvas.width).toBe(0);
    expect(app._state.layers[0].canvas.width).toBe(SIDE);
  });
});

it('leaves no panel behind that goes on drawing what was open before', async () => {
  const backend = await backendOf(), s = await start(backend);
  const left = [['layers-panel', '_updateThumbnails'], ['navigator-panel', '_renderMinimap']].map(([name, draw]) => {
    const panel = s.app.shadowRoot.querySelector(name);
    expect(panel).not.toBeNull();
    return { panel, draws: vi.spyOn(panel, draw) };
  });
  // The sidebar goes, as while another tab has the project on a phone.
  s.app._updateMobileLayout(390);
  await s.app.updateComplete;
  for (const { panel, draws } of left) {
    expect(panel.isConnected).toBe(false);
    draws.mockClear();
  }
  s.app.canvas.composite();
  await new Promise(resolve => setTimeout(resolve, 400));
  for (const { draws } of left) expect(draws).not.toHaveBeenCalled();
});

it('opens a project to the end where the editor is taken out of the page meanwhile, and shows it on a return', async () => {
  const backend = await backendOf(), { s, projects: [a] } = await stored(backend, [3, 1]);
  // By way of letting go of the other.
  vi.spyOn(historySize, 'openingBudget').mockReturnValue(PAGE);
  const names = await s.names(), { app } = s;
  let go!: () => void;
  const get = backend.state.get.bind(backend.state);
  vi.spyOn(backend.state, 'get').mockImplementationOnce(async id => {
    await new Promise<void>(resolve => { go = resolve; });
    // (Of an older build, so that it is drawn at once, centred.)
    return { ...(await get(id))!, zoom: undefined };
  });
  s.context().switchProject(a.meta.id);
  await vi.waitFor(() => expect(go).toBeDefined());
  app.remove();
  go();
  await vi.waitFor(() => expect(s.layers()).toHaveLength(3));
  await s.opened();
  expect(s.name()).toBe('P0');
  expect(await s.names()).toEqual(names);
  const composited = vi.fn();
  app.addEventListener('composited', composited);
  document.body.append(app);
  await vi.waitFor(() => expect(composited).toHaveBeenCalled());
  expect(s.looks()).toBe(a.looks);
});

describe('the way back', () => {
  /** Two projects of three layers, the second open. */
  const two = async () => {
    const backend = await backendOf(), canvases = room(1000, 1000), made = await stored(backend, [3, 3]);
    return { backend, canvases, ...made };
  };
  /** A mask of another size. */
  const small = (mask: SerializedMask): SerializedMask => ({ ...mask, id: 'small', width: 7, height: 7, rect: { x: 0, y: 0, w: 7, h: 7 } });
  const enter = (s: Awaited<ReturnType<typeof start>>, meta: StorageProjectMeta, options: object = {}, signal?: AbortSignal) => (
    s.app._enterOrReturn(meta, (inner: AbortSignal) => s.app._loadStored(meta.id, { strict: true, signal: inner, ...options }), { stored: true, signal }));

  it.each(['before the first layer', 'after the first', 'after the last'])('is taken where an opening is called off %s', async when => {
    const { backend, canvases, s, projects: [a, b] } = await two();
    // After a switch that had to make room.
    vi.mocked(historySize.openingBudget).mockReturnValue(5 * PAGE);
    await s.open(a.meta);
    await s.open(b.meta);
    await s.app.canvas.whenShown();
    const taken = canvases.taken(), called = new AbortController();
    if (when === 'before the first layer') called.abort();
    const at = when === 'after the last' ? 3 : 1;
    await expect(enter(s, a.meta, { onProgress: (done: number) => { if (done === at) called.abort(); } }, called.signal))
      .rejects.toMatchObject({ name: 'AbortError' });
    expect(s.name()).toBe('P1');
    expect(s.looks()).toBe(b.looks);
    expect(s.app._readOnly).toBe(false);
    await s.app.canvas.whenShown();
    expect(canvases.taken()).toBe(taken);
    expect(await s.names()).toEqual(['P1']);
    // It saves on.
    s.draw(50);
    await s.save();
    expect((await backend.state.get(b.meta.id))!.historyKeys).toHaveLength(s.app.canvas.getHistory().length);
  });

  it.each([
    ['at the decoder', async (backend: MockBackend, ref: string) => {
      const get = backend.blobs.get.bind(backend.blobs);
      vi.spyOn(backend.blobs, 'get').mockImplementation(async r => (r === ref ? new Blob([(await get(r)).slice(0, 30)]) : get(r)));
    }],
    ['at a canvas', async (_backend: MockBackend, _ref: string, canvases: ReturnType<typeof room>) => { canvases.limit = 2.5 * PAGE; }],
    ['at its selection', async (backend: MockBackend) => {
      const get = backend.state.get.bind(backend.state);
      vi.spyOn(backend.state, 'get').mockImplementation(async id => {
        const state = await get(id);
        return state?.selection ? { ...state, selection: small(state.selection) } : state;
      });
    }],
  ])('is taken where it fails %s', async (what, breakIt) => {
    const { backend, canvases, s, projects: [a, b] } = await two();
    await s.open(a.meta);
    s.context().selectionCommand('all');
    await s.save();
    await s.open(b.meta);
    await s.app.canvas.whenShown();
    const taken = canvases.taken();
    await breakIt(backend, (await backend.state.get(a.meta.id))!.layers[1].imageBlobRef!, canvases);
    await expect(enter(s, a.meta)).rejects.toThrow();
    if (what === 'at a canvas') {
      // Nor is there room for that.
      expect(s.app._retryOpen).not.toBeNull();
      expect(canvases.taken()).toBe(0);
      canvases.limit = 1000 * PAGE;
      s.app._retryOpen();
      await s.opened();
    }
    expect(s.name()).toBe('P1');
    expect(s.looks()).toBe(b.looks);
    await s.app.canvas.whenShown();
    expect(canvases.taken()).toBe(taken);
    expect(await s.names()).toEqual(['P1']);
  });

  it('isn\u2019t taken by an ordinary load that can go on without its selection', async () => {
    const { backend, s, projects: [a, b] } = await two();
    await s.open(a.meta);
    s.context().selectionCommand('all');
    await s.save();
    await s.open(b.meta);
    const state = (await backend.state.get(a.meta.id))!;
    await backend.state.save({ ...state, selection: small(state.selection!) });
    await s.open(a.meta);
    expect(s.name()).toBe('P0');
    expect(s.app.canvas.selection).toBeNull();
    expect(s.looks().startsWith(a.looks.split('#')[0])).toBe(true);
  });

  it('lets go of nothing any more where another project came in while it failed', async () => {
    const backend = await backendOf(), { s, projects: [a, , c] } = await stored(backend, [1, 1, 1]);
    const { imageBlobRef } = (await backend.state.get(a.meta.id))!.layers[0];
    let fail!: (err: Error) => void;
    const get = backend.blobs.get.bind(backend.blobs);
    vi.spyOn(backend.blobs, 'get').mockImplementation(ref => (
      ref === imageBlobRef ? new Promise((_, reject) => { fail = reject; }) : get(ref)));
    await s.open((await backend.projects.list()).find(p => p.name === 'P1')!);
    s.context().switchProject(a.meta.id);
    await vi.waitFor(() => expect(fail).toBeDefined());
    await s.open(c.meta);
    fail(new RangeError('no memory'));
    await settle();
    expect(s.name()).toBe('P2');
    expect(s.looks()).toBe(c.looks);
    expect(s.app._readOnly).toBe(false);
  });

  it('is superseded by another project that is opened meanwhile', async () => {
    const { s, canvases, projects: [a, b] } = await two();
    const other = enter(s, a.meta);
    await settle(1);
    await Promise.all([other, s.app._enterProject(b.meta, () => s.app._loadProject(b.meta.id), true)]);
    expect(s.name()).toBe('P1');
    expect(s.looks()).toBe(b.looks);
    await settle();
    // Its three layers, and what drawing them takes.
    expect(canvases.live().filter(c => s.layers().some(l => (l as PixelLayer).canvas === c))).toHaveLength(3);
    expect(canvases.taken()).toBeLessThanOrEqual(6 * PAGE);
  });
});

describe('a project of which a part can\u2019t be read', () => {
  const NOTICE = '\u201cP0\u201d couldn\u2019t be opened, as part of it can\u2019t be read. It is stored as it was.';
  const notice = (s: Awaited<ReturnType<typeof start>>) => s.notice()?.querySelector('span')!.textContent;
  const press = async (s: Awaited<ReturnType<typeof start>>, label: string) => {
    const opening = vi.spyOn(s.app, 'openFiles');
    [...s.notice()!.querySelectorAll('button')].find(b => b.textContent === label)!.click();
    await vi.waitFor(() => expect(opening).toHaveBeenCalled());
    return opening.mock.results[0].value as Promise<void>;
  };
  const damaged = async () => {
    const backend = await backendOf(), made = await stored(backend, [3, 1]), [a] = made.projects;
    const { layers } = (await backend.state.get(a.meta.id))!;
    await backend.blobs.delete(layers[1].imageBlobRef!);
    return { backend, layers, ...made };
  };

  it('leaves the open one open, however often it is tried, and says so', async () => {
    const { backend, s, projects: [a, b] } = await damaged(), state = await backend.state.get(a.meta.id);
    for (let i = 0; i < 2; i++) {
      await s.open(a.meta);
      expect([s.name(), s.looks(), s.app._readOnly]).toEqual(['P1', b.looks, false]);
      expect(notice(s)).toBe(NOTICE);
    }
    expect(await s.names()).toEqual(['P0', 'P1']);
    expect(await backend.state.get(a.meta.id)).toEqual(state);
    s.draw(77);
    const looks = s.looks();
    await s.save();
    await s.app._enterProject(b.meta, () => s.app._loadProject(b.meta.id), true);
    expect(s.looks()).toBe(looks);
  });

  it('opens beside it without that part, if one wants', async () => {
    const { s, layers, projects: [a] } = await damaged();
    await s.open(a.meta);
    const opening = press(s, 'Open what can be read'), dialog = s.app.shadowRoot.querySelector('open-file-dialog');
    await vi.waitFor(() => expect(dialog.shadowRoot.textContent).toContain(`The layer \u201c${layers[1].name}\u201d will be empty.`));
    [...dialog.shadowRoot.querySelectorAll('button')].find((b: HTMLButtonElement) => b.textContent!.trim() === 'Open anyway').click();
    await opening;
    expect(s.name()).toBe('P0 2');
    expect(s.layers().map(({ name }) => name)).toEqual(layers.map(({ name }) => name));
    const [lost, whole] = [s.looks().split('#')[0].split('|'), a.looks.split('#')[0].split('|')];
    expect([lost[0], lost[2]]).toEqual([whole[0], whole[2]]);
    expect(lost[1]).not.toMatch(/[1-9]/);
    expect(await s.names()).toEqual(['P0', 'P0 2', 'P1']);
  });

  describe('is no such thing where another window has just updated storage, for which there is a screen', () => {
    const closes = (s: Awaited<ReturnType<typeof start>>) => async () => {
      s.app._enterStorageClosed();
      throw new StorageClosedError('Storage was upgraded by another window; reload to use it', true);
    };
    const says = (s: Awaited<ReturnType<typeof start>>) => [notice(s) ?? null, s.screen()?.textContent!.includes('Reload this one to keep editing.')];

    it('as it was to be opened, nor as what is left of it was', async () => {
      const backend = await backendOf(), { s, projects: [a] } = await stored(backend, [2, 1]);
      const get = vi.spyOn(backend.state, 'get').mockImplementation(closes(s));
      vi.spyOn(backend.projects, 'create').mockImplementation(closes(s));
      vi.spyOn(backend.projects, 'get').mockImplementation(closes(s));
      await s.open(a.meta);
      expect(get).toHaveBeenCalled();
      expect(says(s)).toEqual([null, true]);
      await s.app._openWhatIsLeft(a.meta);
      await s.app.updateComplete;
      expect(says(s)).toEqual([null, true]);
    });

    it('nor as a file was, which may even have been stored', async () => {
      const backend = await backendOf(), s = await start(backend), file = new File([await s.app.exportProject()], 'Mine.ketchup');
      s.draw(5);
      await s.save();
      const add = vi.spyOn(backend.state, 'save').mockImplementation(closes(s)), dialog = s.app.shadowRoot.querySelector('open-file-dialog'), fail = vi.spyOn(dialog, 'fail');
      await filesOf(s).pick(file);
      expect(add).toHaveBeenCalled();
      expect(fail).not.toHaveBeenCalled();
      expect([dialog.busy, dialog.open, ...says(s)]).toEqual([false, false, null, true]);
    });
  });

  it('says so of the one that a start would open, in a new one with a name of its own', async () => {
    const { backend, s, projects: [a, b] } = await damaged();
    s.app.remove();
    await settle();
    await backend.projects.delete(b.meta.id);
    await backend.projects.create({ name: 'Untitled', thumbnailRef: null });
    sessionStorage.setItem('ketchup-tab-project', a.meta.id);
    const next = await start(backend);
    expect([next.name(), notice(next)]).toEqual(['Untitled 2', NOTICE]);
  });
});

describe('a project there isn\u2019t enough memory for', () => {
  const tooLarge = async (counts: number[]) => {
    const backend = await backendOf(), canvases = room(1000, 1000), made = await stored(backend, counts);
    return { backend, canvases, ...made };
  };

  it('stays the open one under a screen that says so, and opens with Try again', async () => {
    const { backend, canvases, s, projects: [a] } = await tooLarge([4, 1]);
    const state = await backend.state.get(a.meta.id), entries = await backend.history.getEntries(a.meta.id);
    canvases.limit = 3.5 * PAGE;
    await s.open(a.meta);
    expect(s.name()).toBe('P0');
    expect(s.app._readOnly).toBe(true);
    expect(s.screen().textContent).toContain('There isn\'t enough memory to open \u201cP0\u201d just now. It is stored and safe.');
    // The desktop's menu has the projects.
    expect(s.buttons().map(b => b.textContent!.trim())).toEqual(['Try again']);
    expect(await s.names()).toEqual(['P0', 'P1']);
    // A host that would store what is exported gets no empty page for it.
    await expect(s.app.exportImage()).rejects.toThrow('enough memory');
    // Nothing is saved over it, whatever asks for that.
    s.app._markDirty('viewport');
    await s.save();
    expect(await backend.state.get(a.meta.id)).toEqual(state);
    expect(await backend.history.getEntries(a.meta.id)).toEqual(entries);

    s.buttons()[0].click();
    await s.opened();
    expect(s.screen()).not.toBeNull();

    canvases.limit = 1000 * PAGE;
    s.buttons()[0].click();
    await s.opened();
    expect(s.screen()).toBeNull();
    expect(s.looks()).toBe(a.looks);
    s.draw(60);
    await s.save();
    expect((await backend.state.get(a.meta.id))!.historyKeys).toHaveLength(s.app.canvas.getHistory().length);
  });

  it('can be left for another', async () => {
    const { canvases, s, projects: [a, b] } = await tooLarge([4, 1]);
    canvases.limit = 3.5 * PAGE;
    await s.open(a.meta);
    await s.open(b.meta);
    expect(s.screen()).toBeNull();
    expect(s.looks()).toBe(b.looks);
  });

  it('is left on a phone, where it is the only one, for a new project that saves', async () => {
    const { backend, canvases, s, projects: [a] } = await tooLarge([4]);
    s.app._updateMobileLayout(390);
    canvases.limit = 3.5 * PAGE;
    // As at a start: no project before it.
    await s.app._enterProject(a.meta, () => s.app._loadProject(a.meta.id), true);
    await s.app.updateComplete;
    expect(s.buttons().map(b => b.textContent!.trim())).toEqual(['Try again', 'New project', 'Open a file\u2026', 'Save a copy\u2026', 'Time-lapse\u2026', 'Back up all\u2026', 'Storage\u2026']);
    s.buttons()[1].click();
    const dialog = s.app.shadowRoot.querySelector('new-project-dialog');
    await vi.waitFor(() => expect(dialog.open).toBe(true));
    dialog.dismiss();
    await s.create('Small', SIDE, SIDE);
    expect(s.screen()).toBeNull();
    s.draw(1);
    await s.save();
    expect((await backend.state.get(s.app._currentProject.id))!.canvasWidth).toBe(SIDE);
    expect(await s.names()).toEqual(['P0', 'Small']);
    expect((await backend.state.get(a.meta.id))!.layers).toHaveLength(4);
  });

  it('has only the retry there in Child Mode or embedded', async () => {
    const { s } = await tooLarge([1]);
    const labels = async (change: object) => {
      Object.assign(s.app, { _isMobile: true, _readOnly: true, _noCanvas: true, _retryOpen: () => {} }, change);
      await s.app.updateComplete;
      return s.buttons().map(b => b.textContent!.trim());
    };
    expect(await labels({})).toEqual(['Try again', 'New project', 'Open a file\u2026', 'Save a copy\u2026', 'Time-lapse\u2026', 'Back up all\u2026', 'Storage\u2026']);
    expect(await labels({ _state: { ...s.app._state, childMode: true } })).toEqual(['Try again']);
    expect(await labels({ _state: { ...s.app._state, childMode: false }, embedded: true })).toEqual(['Try again']);
    s.app.embedded = false;
  });
});

describe('the mark of an opening', () => {
  const marks = () => Object.keys(localStorage).filter(key => key.startsWith('ketchup-opening:'));
  const hide = (hidden: boolean) => {
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden);
    document.dispatchEvent(new Event('visibilitychange'));
  };

  it('is there from before anything is read until the picture of the drawing is whole, and two frames more', async () => {
    const backend = await backendOf(), { s, projects: [a, b] } = await stored(backend, [2, 1]);
    const state = (await backend.state.get(a.meta.id))!;
    // One that isn't flat.
    await backend.state.save({ ...state, layers: state.layers.map((l, i) => (i ? { ...l, blendMode: 'multiply' } : l)) });
    const read: boolean[] = [], get = backend.state.get.bind(backend.state);
    vi.spyOn(backend.state, 'get').mockImplementation(async id => {
      read.push(openingIsMarked(id));
      return get(id);
    });
    let whole = false;
    const view = s.app.canvas._stackView;
    vi.spyOn(Object.getPrototypeOf(view), 'isWhole', 'get').mockImplementation(() => whole);
    await s.open(a.meta);
    expect(read).toEqual([true]);
    await settle(30);
    expect(marks()).toEqual([`ketchup-opening:${a.meta.id}`]);
    whole = true;
    await vi.waitFor(() => expect(marks()).toEqual([]));

    // Another that is opened meanwhile takes it away, with one of its own.
    whole = false;
    await s.open(b.meta);
    await vi.waitFor(() => expect(marks()).toEqual([]));
    await s.open(a.meta);
    expect(marks()).toHaveLength(1);
    await s.open(b.meta);
    expect(openingIsMarked(a.meta.id)).toBe(false);
  });

  it('is gone while the page is hidden, and once it is left', async () => {
    const backend = await backendOf(), { s, projects: [a] } = await stored(backend, [1, 1]);
    let go!: () => void;
    const get = backend.state.get.bind(backend.state);
    vi.spyOn(backend.state, 'get').mockImplementation(async id => {
      await new Promise<void>(resolve => { go = resolve; });
      return get(id);
    });
    s.context().switchProject(a.meta.id);
    await vi.waitFor(() => expect(marks()).toHaveLength(1));
    hide(true);
    expect(marks()).toEqual([]);
    hide(false);
    expect(marks()).toHaveLength(1);
    window.dispatchEvent(new Event('pagehide'));
    expect(marks()).toEqual([]);
    hide(false);
    expect(marks()).toHaveLength(1);
    go();
    await s.opened();
    await vi.waitFor(() => expect(marks()).toEqual([]));
    hide(false);
    expect(marks()).toEqual([]);
  });

  it('is gone once the editor is out of its page, though what it opened never got on the screen', async () => {
    const backend = await backendOf(), { s, projects } = await stored(backend, [1, 1]), [a] = projects;
    await vi.waitFor(() => expect(marks()).toEqual([]));
    const place = s.app.parentNode, frames = requestAnimationFrame, stopDrawing = () => vi.stubGlobal('requestAnimationFrame', () => 0);
    stopDrawing();
    await s.open(a.meta);
    // Moved in the page.
    place.append(s.app);
    await settle();
    expect(marks()).toHaveLength(1);
    s.app.remove();
    await settle(2);
    expect(marks()).toEqual([]);

    // One that is still being read goes on, and may end the page yet.
    vi.stubGlobal('requestAnimationFrame', frames);
    const other = await start(backend), get = backend.state.get.bind(backend.state);
    await other.opened();
    const { meta } = projects.find(p => p.meta.id !== other.app._currentProject.id)!;
    let go!: () => void;
    vi.spyOn(backend.state, 'get').mockImplementation(async id => {
      if (id === meta.id) await new Promise<void>(resolve => { go = resolve; });
      return get(id);
    });
    other.context().switchProject(meta.id);
    await vi.waitFor(() => expect(openingIsMarked(meta.id)).toBe(true));
    other.app.remove();
    stopDrawing();
    await settle();
    expect(openingIsMarked(meta.id)).toBe(true);
    go();
    await other.opened();
    expect(marks()).toEqual([]);
  });

  it('is gone with an opening that fails', async () => {
    const backend = await backendOf(), canvases = room(1000, 1000), { s, projects: [a, b] } = await stored(backend, [4, 1]);
    canvases.limit = 3.5 * PAGE;
    await s.open(a.meta);
    expect(s.app._retryOpen).not.toBeNull();
    expect(marks()).toEqual([]);
    // Damaged: work carries on in a new project.
    canvases.limit = 1000 * PAGE;
    vi.spyOn(backend.history, 'getEntries').mockRejectedValue(new TypeError('damaged'));
    await s.open(b.meta);
    expect(s.name()).toBe('Untitled');
    await vi.waitFor(() => expect(marks()).toEqual([]));
  });

  it('isn\u2019t made embedded, nor for a new project', async () => {
    const set = vi.spyOn(Storage.prototype, 'setItem');
    const { app } = await start();
    await app.newDocument(SIDE, SIDE);
    const backend = await backendOf(), s = await start(backend);
    await s.create('New');
    expect(set.mock.calls.filter(([key]) => key.startsWith('ketchup-opening:'))).toEqual([]);
  });

  describe('left by a page that ended', () => {
    /** Projects stored, their app gone, and marks as a killed page leaves them. */
    const after = async (count: number, marked: number[]) => {
      const backend = await backendOf(), { s, projects } = await stored(backend, new Array(count).fill(1));
      s.app.remove();
      await settle();
      sessionStorage.clear();
      const list = await backend.projects.list();
      for (const i of marked) localStorage.setItem(`ketchup-opening:${list[i].id}`, '1');
      return { backend, list, projects };
    };

    it('has the next start open the next project, and say so', async () => {
      const { backend, list, projects } = await after(3, [0, 1]);
      const s = await start(backend);
      await s.opened();
      expect(s.name()).toBe(list[2].name);
      expect(s.notice()!.textContent).toContain(`\u201c${list[0].name}\u201d didn\u2019t finish opening last time, so it was left closed.`);
      // Until it has been opened by choice, which goes as ever.
      expect(openingIsMarked(list[0].id)).toBe(true);
      s.notice()!.querySelector<HTMLButtonElement>('.notice-action')!.click();
      await vi.waitFor(() => expect(s.name()).toBe(list[0].name));
      await s.opened();
      expect(s.looks()).toBe(projects.find(p => p.meta.id === list[0].id)!.looks);
      expect(s.notice()).toBeNull();
      await vi.waitFor(() => expect(openingIsMarked(list[0].id)).toBe(false));
    });

    it('says so once of one that was chosen, where another is the one to open anyway', async () => {
      const { backend, list } = await after(3, [1]);
      const s = await start(backend);
      expect(s.name()).toBe(list[0].name);
      expect(s.notice()!.textContent).toContain(`\u201c${list[1].name}\u201d didn\u2019t finish opening last time`);
      s.app.remove();
      await vi.waitFor(() => expect(openingIsMarked(list[0].id)).toBe(false));
      const again = await start(backend);
      expect(again.name()).toBe(list[0].name);
      expect(again.notice()).toBeNull();
      // It goes on being passed over.
      again.context().deleteProject(list[0].id);
      await vi.waitFor(() => expect(again.name()).toBe(list[2].name));
    });

    it('has it make a new one where there is no other', async () => {
      const { backend, list } = await after(1, [0]);
      const s = await start(backend);
      expect(s.name()).toBe('Untitled');
      expect(s.app._readOnly).toBe(false);
      expect(s.notice()!.textContent).toContain('left closed');
      expect(await s.names()).toEqual([list[0].name, 'Untitled']);
    });

    it('doesn\u2019t count where another tab has the project', async () => {
      const { backend, list } = await after(2, [0]);
      const query = vi.fn(async () => ({ held: [{ name: `ketchup-project:${list[0].id}`, clientId: 'other', mode: 'exclusive' }], pending: [] }));
      const request = vi.fn(async (name: string, options: LockOptions | ((lock: unknown) => unknown), cb?: (lock: unknown) => unknown) => (
        (cb ?? options as (lock: unknown) => unknown)(name === `ketchup-project:${list[0].id}` ? null : { name })));
      vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { locks: { request, query } }));
      const s = await start(backend);
      expect(s.name()).toBe(list[0].name);
      expect(s.app._readOnly).toBe(true);
      expect(s.notice()).toBeNull();
    });

    it('is passed over by what opens after a deletion, and goes with its project', async () => {
      const { backend, list } = await after(4, []);
      const s = await start(backend);
      expect(s.name()).toBe(list[0].name);
      localStorage.setItem(`ketchup-opening:${list[1].id}`, '1');
      s.context().deleteProject(list[0].id);
      await vi.waitFor(() => expect(s.name()).toBe(list[2].name));
      await s.opened();
      // One deleted in another tab.
      await backend.projects.delete(list[2].id);
      await s.app._refreshProjects();
      await vi.waitFor(() => expect(s.name()).toBe(list[3].name));
      s.context().deleteProject(list[1].id);
      await vi.waitFor(async () => expect(await s.names()).toEqual([list[3].name]));
      await vi.waitFor(() => expect(marks()).toEqual([]));
    });
  });
});

describe('what opens unasked', () => {
  /** Reads of a project's record wait until they are let go on. */
  const held = (backend: MockBackend) => {
    const get = backend.state.get.bind(backend.state);
    let go!: () => void;
    const until = new Promise<void>(resolve => { go = resolve; });
    vi.spyOn(backend.state, 'get').mockImplementation(async id => { await until; return get(id); });
    return go;
  };
  /** Nobody can draw what the drawing would take the place of. */
  const expectShut = async (s: Awaited<ReturnType<typeof start>>) => {
    await s.app.updateComplete;
    expect(s.screen()!.textContent).toContain('Opening the project');
    expect(s.app.shadowRoot.querySelector('drawing-canvas').hasAttribute('inert')).toBe(true);
    expect(s.app.shadowRoot.querySelector('app-toolbar').hasAttribute('inert')).toBe(true);
    // Another can be chosen.
    expect(s.app.shadowRoot.querySelector('tool-settings').hasAttribute('inert')).toBe(false);
  };

  it('can\u2019t be drawn on until it is there, at a start', async () => {
    const backend = await backendOf(), { s: before, projects: [a, b] } = await stored(backend, [2, 1]);
    before.app.remove();
    await settle();
    sessionStorage.setItem('ketchup-tab-project', a.meta.id);
    const go = held(backend), s = await start(backend, { ready: false });
    await vi.waitFor(() => expect(s.app._currentProject?.id).toBe(a.meta.id));
    await expectShut(s);
    go();
    await s.app.whenReady();
    await s.app.updateComplete;
    expect([s.screen(), s.looks()]).toEqual([null, a.looks]);
    await s.open(b.meta);
    expect([s.screen(), s.looks()]).toEqual([null, b.looks]);
  });

  it('can\u2019t either in place of one that was deleted elsewhere', async () => {
    const backend = await backendOf(), { s, projects: [a, b] } = await stored(backend, [2, 1]);
    await backend.projects.delete(b.meta.id);
    const go = held(backend), gone = s.app._onProjectGone(b.meta.id);
    await vi.waitFor(() => expect(s.app._currentProject.id).toBe(a.meta.id));
    await expectShut(s);
    go();
    await gone;
    await s.app.updateComplete;
    expect([s.screen(), s.looks()]).toEqual([null, a.looks]);
  });
});

describe('an editor that is taken out of the page as another project is chosen', () => {
  it('keeps neither of the two from other tabs, and stores what was drawn', async () => {
    const locks = fakeLocks(), backend = await backendOf(), { s, projects: [a, b] } = await stored(backend, [1, 1]);
    const held = () => [...locks.held.keys()].filter(name => name.startsWith('ketchup-project:'));
    expect(held()).toEqual([`ketchup-project:${b.meta.id}`]);
    s.draw(50);
    const looks = s.looks();
    s.context().switchProject(a.meta.id);
    s.app.remove();
    await vi.waitFor(() => expect([s.app._currentProject.id, s.app._projectLoads]).toEqual([a.meta.id, 0]));
    await vi.waitFor(() => expect(held()).toEqual([]));
    const other = await start(backend);
    await other.open(b.meta);
    expect(other.looks()).toBe(looks);
  });

  it('stores what was drawn on that while the one before was still being read', async () => {
    const locks = fakeLocks(), backend = await backendOf(), { s, projects: [a, b] } = await stored(backend, [1, 1]);
    const get = backend.state.get.bind(backend.state);
    let go!: () => void;
    vi.spyOn(backend.state, 'get').mockImplementation(async id => {
      if (id === a.meta.id) await new Promise<void>(resolve => { go = resolve; });
      return get(id);
    });
    s.context().switchProject(a.meta.id);
    await vi.waitFor(() => expect(go).toBeTruthy());
    s.context().switchProject(b.meta.id);
    await s.opened();
    s.draw(50);
    const looks = s.looks();
    s.app.remove();
    await settle();
    go();
    await vi.waitFor(() => expect([...locks.held.keys()]).toEqual([]), { timeout: 5000 });
    vi.mocked(backend.state.get).mockRestore();
    const other = await start(backend);
    await other.open(b.meta);
    expect(other.looks()).toBe(looks);
  });
});

it.each([['by itself', false], ['at once, where that is asked for', true]])('what is drawn while a save of the project before still goes on is stored %s', async (_when, atOnce) => {
  const backend = await backendOf(), { s, projects: [a] } = await stored(backend, [1, 1]);
  s.draw(50);
  void s.app._save();
  await vi.waitFor(() => expect(s.app._storedContentVersion).toBe(s.app._contentVersion));
  // (One that is chosen waits for that. One that takes the place of a lost one doesn\u2019t.)
  await s.app._enterProject(a.meta, () => s.app._loadProject(a.meta.id), true);
  expect(s.app._savePromise).toBeTruthy();
  s.draw(60);
  const looks = s.looks();
  if (atOnce) await s.save();
  else {
    await s.app._save();
    await vi.waitFor(() => expect(s.app._hasUnsavedWork()).toBe(false), { timeout: 5000 });
  }
  const other = await start(backend);
  await other.open(a.meta);
  expect(other.looks()).toBe(looks);
});

describe('a drawing is on the screen', () => {
  it('once a frame drew it and two more have passed', async () => {
    const backend = await backendOf(), s = await start(backend);
    let frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f));
    const frame = async () => {
      const now = frames;
      frames = [];
      for (const f of now) f(0);
      await settle(2);
    };
    let shown = false;
    void s.app.canvas.whenShown().then(() => { shown = true; });
    await settle(2);
    for (let i = 0; i < 3; i++) {
      expect(shown).toBe(false);
      await frame();
    }
    expect(shown).toBe(true);
  });

  it('when all of its picture is made, or it leaves the page', async () => {
    const backend = await backendOf(), s = await start(backend), { app } = s;
    const [layer] = app._state.layers;
    app._state = { ...app._state, layers: [{ ...layer, parent: 'g' }, makeGroup('g', { blendMode: 'normal', opacity: 0.5 })] };
    await app.updateComplete;
    await app.canvas.updateComplete;
    const view = app.canvas._stackView, isWhole = vi.spyOn(Object.getPrototypeOf(view), 'isWhole', 'get').mockReturnValue(false);
    let shown = 0;
    void app.canvas.whenShown().then(() => shown++);
    await new Promise(resolve => setTimeout(resolve, 120));
    expect(shown).toBe(0);
    isWhole.mockRestore();
    await vi.waitFor(() => expect(shown).toBe(1));
    expect(view.isWhole).toBe(true);

    vi.spyOn(Object.getPrototypeOf(view), 'isWhole', 'get').mockReturnValue(false);
    void app.canvas.whenShown().then(() => shown++);
    await new Promise(resolve => setTimeout(resolve, 60));
    expect(shown).toBe(1);
    app.remove();
    await vi.waitFor(() => expect(shown).toBe(2));
  });
});

describe('what a device has room for', () => {
  const on = (device: { deviceMemory?: number; maxTouchPoints?: number }) => (
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { maxTouchPoints: 0 }, device)));
  const MB = 1024 * 1024;

  it('is 1 GB of layers, and less where the browser says that there is little memory', () => {
    on({});
    expect(historySize.openingBudget(1000, 1000)).toBe(1024 * MB);
    for (const [gb, mb] of [[32, 1024], [8, 1024], [4, 512], [2, 256], [0.5, 64]]) {
      on({ deviceMemory: gb, maxTouchPoints: 5 });
      expect(historySize.openingBudget(1000, 1000)).toBe(mb * MB);
    }
  });

  it('is what an iPad allows all canvases less three pages to draw on, but never less than half of that', () => {
    on({ maxTouchPoints: 5 });
    expect(historySize.openingBudget(1024, 1024)).toBe((384 - 12) * MB);
    expect(historySize.openingBudget(4096, 4096)).toBe(192 * MB);
    expect(historySize.openingBudget(4096, 3072)).toBe((384 - 144) * MB);
  });
});
