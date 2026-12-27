import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GuidePoints, guideHandleAt, guideHandles, type GuideHandle } from '../src/components/guide-points.ts';
import type { SymmetryView } from '../src/components/symmetry-overlay.ts';
import { firstPlacement, horizonOf, NO_GUIDES, normalizeGuides, type Guide, type GuideKind, type GuideSettings, type Placement } from '../src/engine/guides.ts';
import type { Point } from '../src/types.ts';
import { asSeen, placed, toDocument, toView, uprightView, type View } from '../src/utils/view.ts';
import { installStreams } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { H, selectionEditor, W, ZOOM } from './selection-editor.ts';

// "Edit points": which handle a press takes, and where the points go by it, by
// pointer and by key, however the page lies.

const PAGE = { docWidth: 800, docHeight: 600 }, SIZE = { width: 1000, height: 700 };
const at = (view: Partial<View> = {}): SymmetryView => ({ ...uprightView(1, 100, 50), ...view, ...SIZE, ...PAGE });
const guide = (kind: GuideKind, change: Partial<Placement> = {}): Guide => ({ kind, ...firstPlacement(kind, PAGE.docWidth, PAGE.docHeight), ...change });
const ids = (handles: readonly GuideHandle[]) => handles.map(({ id }) => id);
const by = (handles: readonly GuideHandle[], id: GuideHandle['id']) => handles.find(handle => handle.id === id)!;
const centre = ({ box }: GuideHandle): Point => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });
const overlap = (a: GuideHandle, b: GuideHandle) => a.box.x < b.box.x + b.box.w && b.box.x < a.box.x + a.box.w && a.box.y < b.box.y + b.box.h && b.box.y < a.box.y + a.box.h;

/** The page in the middle of the view, at this angle. */
const turned = (angle: number, mirrored: boolean, zoom = 1) => at(placed({ zoom, angle, mirrored, panX: 0, panY: 0 }, { x: 400, y: 300 }, { x: 500, y: 350 }));
const VIEWS: SymmetryView[] = [at(), turned(17, false), turned(90, false), turned(-90, true), turned(0, true), turned(133, true, 0.6), at({ zoom: 0.02, panX: 490, panY: 340 }), at({ zoom: 5, panX: -1500, panY: -1200 })];

describe('the handles of the points and the horizon', () => {
  it('lie apart, in the view, and each takes a press on its middle, by mouse and by finger', () => {
    const guides = [guide('one'), guide('two'), guide('three'), guide('one', { angle: 40 }), guide('one', { points: [{ x: 90_000, y: -70_000 }] }),
      guide('three', { points: [{ x: 300, y: 300 }, { x: 340, y: 310 }, { x: 320, y: 340 }] })];
    for (const view of VIEWS) for (const g of guides) {
      const handles = guideHandles(g, view), numbers = ids(handles).filter(id => typeof id === 'number');
      expect(numbers.sort()).toEqual(g.points.map((_, i) => i));
      handles.forEach((handle, i) => {
        const { box } = handle;
        expect(box.x >= 0 && box.y >= 0 && box.x + box.w <= view.width && box.y + box.h <= view.height).toBe(true);
        if (typeof handle.id === 'number' && !handle.off) expect(centre(handle)).toEqual(toView(view, g.points[handle.id]));
        // Points can be anywhere, but whatever can be moved out of their way is.
        for (const other of handles.slice(i + 1)) if (handle.off || other.off || typeof other.id !== 'number') expect(overlap(handle, other)).toBe(false);
        const taken = guideHandleAt(handles, centre(handle), false)!;
        if (typeof handle.id !== 'number') for (const touch of [false, true]) expect(guideHandleAt(handles, handle.at, touch)!.id).toBe(handle.id);
        else expect(taken.id).toBe(handle.id);
      });
    }
  });

  it('are the point, not the horizon, in the middle of the view with 1-point as it is first placed', () => {
    const view = at(), handles = guideHandles(guide('one'), view), [point] = handles;
    expect(ids(handles)).toEqual([0, 'left', 'right', 'horizon']);
    expect(point.at).toEqual({ x: 500, y: 320 });
    for (const touch of [false, true]) expect(guideHandleAt(handles, { x: 500, y: 320 }, touch)!.id).toBe(0);
    // A finger has 22 px round each, a mouse 11.
    const grip = by(handles, 'horizon').at;
    expect(Math.abs(grip.x - 500)).toBeGreaterThanOrEqual(44);
    expect(guideHandleAt(handles, { x: grip.x, y: grip.y + 20 }, true)!.id).toBe('horizon');
    expect(guideHandleAt(handles, { x: grip.x, y: grip.y + 20 }, false)).toBeNull();
    expect(guideHandleAt(handles, { x: 500, y: 341 }, true)!.id).toBe(0);
    expect(guideHandleAt(handles, { x: 500, y: 343 }, true)).toBeNull();
    // Each end on its own side.
    expect(by(handles, 'left').at.x).toBeLessThan(500);
    expect(by(handles, 'right').at.x).toBeGreaterThan(500);
  });

  it('take the nearest of two points, or the first', () => {
    const handles = guideHandles(guide('two', { points: [{ x: 300, y: 300 }, { x: 320, y: 300 }] }), at());
    expect(guideHandleAt(handles, { x: 409, y: 350 }, true)!.id).toBe(0);
    expect(guideHandleAt(handles, { x: 411, y: 350 }, true)!.id).toBe(1);
    expect(guideHandleAt(handles, { x: 410, y: 350 }, true)!.id).toBe(0);
  });

  it('stand at the edge for points out of view, on the way there, clear of each other and of buttons', () => {
    const view = at(), g = guide('three', { points: [{ x: -5400, y: 300 }, { x: -5500, y: 302 }, { x: -5450, y: 290 }] }), handles = guideHandles(g, view);
    const points = handles.filter(({ id }) => typeof id === 'number');
    expect(points.every(({ off }) => off !== undefined)).toBe(true);
    expect(points.map(({ off }) => Math.round(off!.distance))).toEqual([5800, 5900, 5850]);
    for (const handle of points) {
      expect(handle.box.x).toBeLessThan(10);
      expect(handle.off!.way.x).toBeLessThan(-0.9);
    }
    // The part of the view that something lies over isn't used, nor where there are buttons.
    const bar = { x: 0, y: 640, w: 700, h: 60 }, low = guideHandles(guide('one', { points: [{ x: 400, y: 9000 }] }), view, 700, [bar]);
    const [point] = low;
    expect(point.box.x + point.box.w).toBeLessThanOrEqual(700);
    expect(point.box.y + point.box.h <= bar.y).toBe(true);
  });

  it('leave the horizon without a grip only where it isn\u2019t in view', () => {
    expect(ids(guideHandles(guide('two', { points: [{ x: 0, y: -4000 }, { x: 800, y: -4000 }] }), at()))).toEqual([0, 1]);
    expect(ids(guideHandles(guide('two'), at())).includes('horizon')).toBe(true);
  });
});

/** "Edit points" with settings as the app keeps them. */
function editing(kind: GuideKind, change: Partial<Placement> = {}, view = at()) {
  const state = { settings: normalizeGuides({ ...NO_GUIDES, on: true, kind, placed: { [kind]: { ...firstPlacement(kind, PAGE.docWidth, PAGE.docHeight), ...change } } }, PAGE.docWidth, PAGE.docHeight) as GuideSettings, view };
  const ended = vi.fn(), set = vi.fn((c: Pick<GuideSettings, 'placed'>) => { state.settings = normalizeGuides({ ...state.settings, ...c }, PAGE.docWidth, PAGE.docHeight); });
  const points = new GuidePoints({ settings: () => state.settings, view: () => state.view, right: () => state.view.width, taken: () => [], set, changed: () => {}, ended });
  expect(points.start()).toBe(true);
  const now = () => state.settings.placed[kind]!;
  /** Drags a handle by so much of the view. */
  const pull = (id: GuideHandle['id'], dx: number, dy: number, up = true) => {
    const { x, y } = by(points.handles(), id).at;
    expect(points.pointerDown({ x: x + 2, y: y - 1 }, false)).toBe(true);
    points.pointerMove({ x: x + 2 + dx / 2, y: y - 1 + dy / 2 });
    points.pointerMove({ x: x + 2 + dx, y: y - 1 + dy });
    if (up) points.pointerUp();
  };
  return { state, points, now, pull, set, ended };
}

describe('a handle that is dragged', () => {
  it('takes its point along, on whole pixels, which the state has once it is let go of', () => {
    for (const view of VIEWS.filter(v => v.zoom >= 0.6 && v.zoom <= 1)) {
      const { points, now, pull, set } = editing('two', { points: [{ x: 200, y: 300 }, { x: 600, y: 310 }] }, view);
      const wanted = asSeen(view, { x: 40, y: -30 }), scale = view.zoom;
      pull(1, wanted.x * scale, wanted.y * scale, false);
      expect(points.dragged!.points).toEqual([{ x: 200, y: 300 }, { x: 640, y: 280 }]);
      expect([set.mock.calls.length, now().points[1]]).toEqual([0, { x: 600, y: 310 }]);
      points.pointerUp();
      expect([set.mock.calls.length, now().points]).toEqual([1, [{ x: 200, y: 300 }, { x: 640, y: 280 }]]);
    }
  });

  it('turns the direction to a point out of view and keeps how far it is', () => {
    const far = { x: 400 - 5400, y: 300 }, { points, now, pull } = editing('one', { points: [far] });
    const handle = by(points.handles(), 0);
    expect(Math.round(handle.off!.distance)).toBe(5400);
    // From the left edge of the view to the top of it.
    pull(0, 500 - handle.at.x, 20 - handle.at.y);
    const [p] = now().points;
    expect(Math.hypot(p.x - 400, p.y - 300)).toBeCloseTo(5400, -1);
    expect(p.y).toBeLessThan(-4900);
    expect(Math.abs(p.x - 400)).toBeLessThan(200);
  });

  it('raises the horizon with its points, and leans it about the one there is', () => {
    const three = editing('three');
    const before = three.now().points;
    three.pull('horizon', 30, 40);
    // Along itself it goes nowhere, and the third point isn\u2019t on it.
    expect(three.now().points).toEqual([{ x: before[0].x, y: before[0].y + 40 }, { x: before[1].x, y: before[1].y + 40 }, before[2]]);

    const one = editing('one'), [point] = one.now().points, right = by(one.points.handles(), 'right').at;
    one.pull('right', 0, 100);
    expect(one.now().points).toEqual([point]);
    expect(one.now().angle).toBeCloseTo((Math.atan2(100, right.x - 500) * 180) / Math.PI, 1);
    one.pull('left', 0, 0);
    // Near level it is level.
    const left = by(one.points.handles(), 'left').at;
    one.pull('left', 0, 320 - left.y + 4);
    expect(one.now().angle).toBe(0);
  });

  it('goes back when it is called off, or a pinch takes over', () => {
    const { points, now, pull, set } = editing('one'), before = now();
    pull(0, 50, 50, false);
    points.cancelDrag();
    expect([points.dragging, points.dragged, now(), set.mock.calls.length]).toEqual([false, null, before, 0]);
  });

  it('changes nothing by a press that goes nowhere, and a press beside them is none of theirs', () => {
    const { points, now, set } = editing('two', { points: [{ x: 200.5, y: 300.25 }, { x: 600, y: 310 }] }), before = now();
    const { x, y } = by(points.handles(), 0).at;
    expect(points.pointerDown({ x: x + 3, y }, false)).toBe(true);
    points.pointerMove({ x: x + 4, y: y + 2 });
    points.pointerUp();
    expect([now(), set.mock.calls.length]).toEqual([before, 0]);
    expect(points.pointerDown({ x: 500, y: 640 }, true)).toBe(false);
  });
});

describe('with keys', () => {
  it('goes by one pixel or ten, for the handle that was used last, and says where it is', () => {
    const { points, now, pull } = editing('two', { points: [{ x: 200, y: 300 }, { x: 600, y: 300 }] });
    points.nudge({ x: 1, y: 0 }, false);
    points.nudge({ x: 0, y: 1 }, true);
    expect([now().points[0], points.said]).toEqual([{ x: 201, y: 310 }, 'Point 1 at 201, 310']);
    pull(1, 0, 10);
    points.nudge({ x: -1, y: 0 }, true);
    expect(points.said).toBe('Point 2 at 590, 310');
    pull('horizon', 0, 0);
    points.nudge({ x: 0, y: -1 }, true);
    expect(now().points).toEqual([{ x: 201, y: 300 }, { x: 590, y: 300 }]);
    // Along itself there is nowhere for it to go.
    points.nudge({ x: 1, y: 0 }, true);
    expect([now().points, points.said]).toEqual([[{ x: 201, y: 300 }, { x: 590, y: 300 }], 'Horizon through 201, 300']);

    const one = editing('one');
    one.pull('right', 0, 0);
    one.points.nudge({ x: 0, y: 1 }, false);
    expect([one.now().angle, one.points.said]).toEqual([1, 'Horizon leans 1\u00b0']);
    one.pull('left', 0, 0);
    one.points.nudge({ x: 0, y: 1 }, true);
    expect(one.now().angle).toBe(-9); // (The press itself hasn’t straightened it.)
  });
});

describe('what becomes of them', () => {
  it('stays with Done, is put back by Cancel, and is as it was first by Reset, for the page as it is now', () => {
    const { points, now, pull, ended } = editing('two', { points: [{ x: 1, y: 2 }, { x: 700, y: 2 }] }), before = now();
    pull(1, -100, 30);
    points.reset();
    expect(now().points).toEqual(firstPlacement('two', PAGE.docWidth, PAGE.docHeight).points);
    points.cancel();
    expect([now(), points.editing, ended.mock.calls.length]).toEqual([before, false, 1]);
    points.start();
    pull(1, -100, 30);
    const moved = now();
    points.finish();
    points.finish();
    expect([now(), points.editing, ended.mock.calls.length]).toEqual([moved, false, 2]);
    // One that is still held isn\u2019t there yet.
    points.start();
    pull(1, 100, 30, false);
    points.finish();
    expect(now()).toEqual(moved);
  });

  it('is nothing for a grid, and over once there are other guides', () => {
    const grid = editing('one');
    grid.state.settings = { ...grid.state.settings, kind: 'grid', placed: { ...grid.state.settings.placed, grid: firstPlacement('grid', 800, 600) } };
    expect([grid.points.valid, grid.points.key, grid.points.handles()]).toEqual([false, '', []]);
    grid.points.finish();
    expect(grid.points.start()).toBe(false);
  });
});

describe('on the canvas', () => {
  beforeEach(() => {
    installStreams();
    installPixelCanvas();
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function editor(kind: GuideKind = 'two', view?: Partial<View>) {
    const s = await selectionEditor({ tool: 'pencil', view: { width: 600, height: 500 } }), context = () => s.app._buildContextValue();
    if (view) s.c._view = placed({ ...s.c._view, ...view }, { x: W / 2, y: H / 2 }, { x: 300, y: 250 });
    context().setGuides({ on: true, kind, placed: { [kind]: { ...firstPlacement(kind, W, H), ...(kind === 'two' ? { points: [{ x: 30, y: 40 }, { x: 90, y: 40 }] } : {}) } } });
    s.canvas.editGuidePoints();
    const placement = () => s.app._state.guides.placed[kind] as Placement;
    const sendAt = (what: 'Down' | 'Move' | 'Up', p: Point, held: object = {}) => {
      const zoom = ZOOM, pan = { x: 40, y: 20 };
      s.send(what, (p.x - pan.x) / zoom, (p.y - pan.y) / zoom, held);
    };
    return { ...s, context, placement, sendAt, seen: (p: Point) => toView(s.c._view, p) };
  }

  it.each([[0, false], [17, false], [90, false], [-90, true], [0, true]])('at %s\u00b0, mirrored: %s, a point is dragged, a press beside it pans, and nothing is painted', async (angle, mirrored) => {
    const s = await editor('two', { angle, mirrored }), blank = s.pixels();
    const from = s.seen({ x: 90, y: 40 }), to = s.seen({ x: 100, y: 55 });
    s.sendAt('Down', from);
    s.sendAt('Move', { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 });
    s.sendAt('Move', to);
    s.sendAt('Up', to);
    expect(s.placement().points).toEqual([{ x: 30, y: 40 }, { x: 100, y: 55 }]);
    const before = s.c._view, beside = s.seen({ x: 60, y: 80 });
    s.sendAt('Down', beside);
    s.sendAt('Move', { x: beside.x + 30, y: beside.y - 12 });
    s.sendAt('Up', { x: beside.x + 30, y: beside.y - 12 });
    expect([s.c._view.panX - before.panX, s.c._view.panY - before.panY]).toEqual([30, -12]);
    expect([s.pixels(), s.steps()]).toEqual([blank, 0]);
    s.key('Enter');
    expect([s.c._guidePoints.editing, s.c._view]).toEqual([false, before]);
  });

  it('are a finger\u2019s as they are a mouse\u2019s, and a second one makes a pinch that leaves the point be', async () => {
    const s = await editor(), from = s.seen({ x: 30, y: 40 });
    const touch = { type: 'touch' };
    s.sendAt('Down', { x: from.x + 18, y: from.y }, touch);
    s.sendAt('Move', { x: from.x + 58, y: from.y }, touch);
    s.sendAt('Up', { x: from.x + 58, y: from.y }, touch);
    expect(s.placement().points[0]).toEqual({ x: 40, y: 40 });
    s.sendAt('Down', { x: from.x + 40, y: from.y }, touch);
    s.sendAt('Move', { x: from.x + 90, y: from.y }, touch);
    s.sendAt('Down', { x: from.x + 200, y: from.y + 100 }, { ...touch, id: 2 });
    expect([s.c._guidePoints.dragging, s.placement().points[0]]).toEqual([false, { x: 40, y: 40 }]);
  });

  it('zoom out to 2 %, come back to the view there was, and store that one meanwhile', async () => {
    const s = await editor(), before = s.canvas.getViewport();
    for (let i = 0; i < 60; i++) s.canvas.zoomOut();
    expect(s.canvas.getZoom()).toBeCloseTo(0.02, 6);
    expect(s.canvas.getViewport({ toKeep: true })).toEqual(before);
    expect(s.canvas.getViewport()).not.toEqual(before);
    s.key('Escape');
    expect(s.canvas.getViewport()).toEqual(before);
    for (let i = 0; i < 60; i++) s.canvas.zoomOut();
    expect(s.canvas.getZoom()).toBeCloseTo(0.1, 6);
  });

  it('take the arrow keys, Enter and Escape, one thing at a time', async () => {
    const s = await editor(), before = s.placement();
    s.key('ArrowRight');
    s.key('ArrowDown', { shiftKey: true });
    expect(s.placement().points[0]).toEqual({ x: 31, y: 50 });
    // Escape first calls off a drag, then the whole of it.
    const from = s.seen({ x: 90, y: 40 });
    s.sendAt('Down', from);
    s.sendAt('Move', { x: from.x + 40, y: from.y });
    s.key('Escape');
    expect([s.c._guidePoints.editing, s.c._guidePoints.dragging, s.placement().points]).toEqual([true, false, [{ x: 31, y: 50 }, { x: 90, y: 40 }]]);
    s.sendAt('Up', from);
    s.key('Escape');
    expect([s.c._guidePoints.editing, s.placement()]).toEqual([false, before]);
    s.canvas.editGuidePoints();
    // Held from pressing the button that began it.
    const held = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, cancelable: true });
    s.app._onKeyDown(held);
    expect(s.c._guidePoints.editing).toBe(true);
    s.key('Enter');
    expect(s.c._guidePoints.editing).toBe(false);
  });

  it('are done with as anything else begins, with what there is', async () => {
    const ways: [string, (s: Awaited<ReturnType<typeof editor>>) => void][] = [
      ['another tool', s => { s.tool('move'); s.c.willUpdate(new Map()); }],
      ['another kind', s => { s.context().setGuides({ kind: 'three' }); s.c.willUpdate(new Map()); }],
      ['turned off', s => { s.context().setGuides({ on: false }); s.c.willUpdate(new Map()); }],
      ['"Move centre"', s => { s.context().setSymmetry({ mode: 'four' }); s.canvas.placeSymmetryCentre(); }],
      ['an image command', s => s.canvas.finishWork()],
    ];
    for (const [what, run] of ways) {
      const s = await editor();
      s.key('ArrowRight');
      s.c.willUpdate(new Map());
      expect(s.c._guidePoints.editing, what).toBe(true);
      const before = s.c._beforeGuidePoints.view;
      run(s);
      expect([s.c._guidePoints.editing, s.c._view, s.app._state.guides.placed.two.points[0]], what).toEqual([false, before, { x: 31, y: 40 }]);
    }
    // A save in the middle isn\u2019t the end of the work.
    const s = await editor();
    s.canvas.finishWork({ keepCrop: true });
    expect([s.c._guidePoints.editing, s.canvas.hasInteractionInProgress()]).toEqual([true, true]);
    s.canvas.finishWork({ keepCrop: true, final: true });
    expect([s.c._guidePoints.editing, s.canvas.hasInteractionInProgress()]).toEqual([false, false]);
  });

  it('aren\u2019t there for a child, in a tab that can\u2019t change the project, or for a grid', async () => {
    const s = await editor('grid');
    expect(s.c._guidePoints.editing).toBe(false);
    s.context().setGuides({ kind: 'one' });
    s.canvas.editGuidePoints();
    expect(s.c._guidePoints.editing).toBe(true);
    s.context().setChildMode(true);
    s.c.willUpdate(new Map());
    expect(s.c._guidePoints.editing).toBe(false);
    s.canvas.editGuidePoints();
    expect(s.c._guidePoints.editing).toBe(false);
  });
});

/** (Where the horizon is, for whoever reads the tests above.) */
it('knows the horizon of each kind', () => {
  expect(horizonOf(guide('two', { points: [{ x: 0, y: 0 }, { x: 0, y: 9 }] })).along).toEqual({ x: 0, y: 1 });
  expect(toDocument(at(), toView(at(), { x: 3, y: 4 }))).toEqual({ x: 3, y: 4 });
});
