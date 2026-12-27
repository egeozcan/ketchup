import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DrawingCanvas } from '../src/components/drawing-canvas.ts';
import { openKetchupFile, writeBackup, writeKetchupFile, type KetchupBackup } from '../src/files/ketchup-file.ts';
import { MockBackend } from '../src/storage/testing/mock-backend.ts';
import type { ProjectStateRecord } from '../src/storage/types.ts';
import { noBrushes, storedContents } from '../src/utils/project-contents.ts';
import { viewOfRecord, viewRecord } from '../src/utils/stored-view.ts';
import { placed, toDocument, toView, uprightView, type View } from '../src/utils/view.ts';
import { installPictures } from './pictures.ts';
import { installWholeApp, start } from './whole-app.ts';

// How the page lay when it was last seen, stored with a project.

const near = (a: { x: number; y: number }, b: { x: number; y: number }, by: number) => {
  expect(Math.abs(a.x - b.x)).toBeLessThanOrEqual(by);
  expect(Math.abs(a.y - b.y)).toBeLessThanOrEqual(by);
};

describe('what is stored of a view', () => {
  it('is what it always was while the page is upright', () => {
    expect(Object.entries(viewRecord(uprightView(1.5, -20.5, 3), { width: 600, height: 400 })))
      .toEqual([['zoom', 1.5], ['panX', -20.5], ['panY', 3], ['viewportWidth', 600], ['viewportHeight', 400]]);
    expect(viewRecord(uprightView(1, 0, 0), null)).toEqual({ zoom: 1, panX: 0, panY: 0, viewportWidth: undefined, viewportHeight: undefined });
  });

  it.each([[17, false], [90, false], [180, true], [0, true], [-133.7, true]])('at %f°, mirrored: %s, is all of it, and an upright one of the same place for older builds', (angle, mirrored) => {
    const size = { width: 601, height: 400 }, view: View = { zoom: 2.5, panX: -311, panY: 97, angle, mirrored };
    const record = viewRecord(view, size), middle = { x: 300.5, y: 200 };
    expect(viewOfRecord(JSON.parse(JSON.stringify(record)))).toEqual(view);
    const older = uprightView(record.zoom!, record.panX!, record.panY!);
    expect([older.zoom, Number.isInteger(older.panX), Number.isInteger(older.panY)]).toEqual([2.5, true, true]);
    near(toView(older, toDocument(view, middle)), middle, 0.5);
  });

  it('is the upright one where the rest makes no sense, and nothing in a project of before there was any', () => {
    const { viewTurn, ...upright } = viewRecord({ zoom: 2, panX: 10, panY: 10, angle: 17, mirrored: false }, { width: 600, height: 400 });
    for (const odd of [{ ...viewTurn, angle: NaN }, { angle: 17 }, 'x', null]) {
      expect(viewOfRecord({ ...upright, viewTurn: odd } as never)).toEqual(uprightView(2, upright.panX!, upright.panY!));
    }
    expect(viewOfRecord({ viewTurn })).toBeNull();
  });
});

describe('a project', () => {
  installWholeApp();
  let size: { width: number; height: number };
  beforeEach(() => {
    size = { width: 600, height: 400 };
    vi.spyOn(DrawingCanvas.prototype, 'getBoundingClientRect').mockImplementation(() => ({ left: 0, top: 0, x: 0, y: 0, right: size.width, bottom: size.height, ...size }) as DOMRect);
  });
  const viewOf = (s: Awaited<ReturnType<typeof start>>): View => s.app.canvas.getViewport();
  const middle = () => ({ x: size.width / 2, y: size.height / 2 });
  /** The app in a page, with a drawing of 3000 × 2000 open. */
  async function begin(backend = new MockBackend()) {
    const s = await start(backend);
    await s.create('Large', 3000, 2000);
    s.draw(1);
    return { ...s, backend, record: async () => (await backend.state.get(s.app._currentProject.id))! };
  }
  type Editor = Awaited<ReturnType<typeof begin>>;
  const reload = async (s: Editor) => {
    await s.save();
    s.app.remove();
    const next = await start(s.backend);
    // One that goes before its project is on the screen would count as having died of it.
    await vi.waitFor(() => expect(Object.keys(localStorage).filter(key => key.startsWith('ketchup-opening:'))).toEqual([]));
    return next;
  };
  const lay = (s: Editor, view: View) => s.app.canvas.setViewport(view);

  it.each<[string, number, boolean]>([['at 17°', 17, false], ['at 90°', 90, false], ['at 180°', 180, false], ['mirrored', 0, true], ['mirrored at -35°', -35, true]])(
    'that is %s when it is left lies so again after a reload, at the same place', async (_, angle, mirrored) => {
      const s = await begin(), at = { x: 1500, y: 1000 };
      lay(s, { zoom: 1, panX: 0, panY: 0, angle, mirrored });
      const off = toView(viewOf(s), at);
      lay(s, { ...viewOf(s), panX: Math.round(300 - off.x), panY: Math.round(200 - off.y) });
      const left = viewOf(s);
      expect([left.angle, left.mirrored, left.zoom]).toEqual([angle, mirrored, 1]);
      expect(viewOf(await reload(s))).toEqual(left);
    });

  it('has the same part of the page in the middle in a window a little larger, and all of it, at its angle, on another screen', async () => {
    const s = await begin();
    lay(s, placed({ zoom: 1, panX: 0, panY: 0, angle: 17, mirrored: true }, { x: 1200, y: 900 }, middle()));
    const before = toDocument(viewOf(s), middle());
    size = { width: 631, height: 420 };
    const next = await reload(s);
    expect(viewOf(next)).toMatchObject({ zoom: 1, angle: 17, mirrored: true });
    near(toDocument(viewOf(next), middle()), before, 1e-6);
    size = { width: 300, height: 700 };
    const other = await reload({ ...s, ...next } as Editor), view = viewOf(other);
    expect([view.angle, view.mirrored]).toEqual([17, true]);
    for (const p of [{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 0, y: 2000 }, { x: 3000, y: 2000 }]) {
      const { x, y } = toView(view, p);
      expect(x >= 0 && x <= 300 && y >= 0 && y <= 700).toBe(true);
    }
  });

  it('is stored for a turn alone, which is no change of the drawing, and says nothing of one once it is upright', async () => {
    const s = await begin();
    await s.save();
    const steps = s.app.canvas.getHistory().length;
    s.context().viewCommand('turn-right');
    expect(s.app._saveTimer).not.toBeNull();
    expect([s.app.modified, s.app.canvas.getHistory().length, s.app._hasUnsavedWork()]).toEqual([expect.any(Boolean), steps, false]);
    await s.save();
    expect((await s.record()).viewTurn).toMatchObject({ angle: 15, mirrored: false });
    s.context().viewCommand('upright');
    await s.save();
    expect('viewTurn' in await s.record()).toBe(false);
  });

  it('that a build without angles stored since lies upright, and a new one and one of before views do', async () => {
    const s = await begin();
    s.context().viewCommand('turn-right');
    await s.save();
    await s.create('Fresh', 100, 100);
    expect([viewOf(s).angle, viewOf(s).mirrored]).toEqual([0, false]);
    s.context().viewCommand('mirror');
    const [old] = (await s.backend.projects.list()).filter(({ name }) => name === 'Large');
    const { viewTurn: _, ...record } = (await s.backend.state.get(old.id))!;
    await s.backend.state.save(record as ProjectStateRecord);
    await s.open(old);
    expect(viewOf(s)).toEqual(uprightView(record.zoom!, record.panX!, record.panY!));
    s.context().viewCommand('mirror');
    const [fresh] = (await s.backend.projects.list()).filter(({ name }) => name === 'Fresh');
    const theirs = (await s.backend.state.get(fresh.id))!;
    await s.backend.state.save({ ...theirs, viewTurn: undefined, zoom: undefined, panX: undefined, panY: undefined });
    await s.open(fresh);
    expect([viewOf(s).angle, viewOf(s).mirrored]).toEqual([0, false]);
  });

  /** A project that is turned and mirrored, as it is stored. */
  async function turned() {
    installPictures();
    const s = await begin();
    lay(s, placed({ zoom: 0.5, panX: 0, panY: 0, angle: -17.5, mirrored: true }, { x: 1300, y: 900 }, middle()));
    await s.save();
    return { s, left: viewOf(s), stored: await storedContents(s.backend, s.app._currentProject.id) };
  }

  it('comes back from a file and a backup as it was seen', async () => {
    const { s, left, stored } = await turned(), { state } = (await s.app._liveContents()).contents;
    expect(state.viewTurn).toEqual(stored.state.viewTurn);
    const { file } = await writeBackup([stored], { brushes: noBrushes(), blobs: new Map(), unread: [] });
    const restored = await (await openKetchupFile(file) as KetchupBackup).projects[0].read();
    expect(viewOfRecord(restored.state)).toEqual(left);

    await s.app.openFiles([new File([await writeKetchupFile(stored)], 'Copy.ketchup')]);
    await s.opened();
    expect(s.name()).toBe('Large 2');
    expect(viewOf(s)).toEqual(left);
  });

  it('comes to a host from a file upright', async () => {
    const { stored } = await turned(), host = await start();
    host.context().viewCommand('turn-right');
    await host.app.openProject(new File([await writeKetchupFile(stored)], 'Copy.ketchup'));
    expect([viewOf(host).angle, viewOf(host).mirrored, host.app.modified]).toEqual([0, false, false]);
  });

  it('lies upright in Child Mode, stored so too', async () => {
    const s = await begin();
    s.context().viewCommand('turn-right');
    s.context().setChildMode(true);
    await vi.waitFor(() => expect(viewOf(s).angle).toBe(0));
    await s.save();
    expect('viewTurn' in await s.record()).toBe(false);
  });
});
