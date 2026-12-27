import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DrawingApp } from '../src/components/drawing-app.ts';
import { GUIDE_KINDS, NO_GUIDES, chooseFamily, firstPlacement, guideOf, horizonOf, normalizeGuides, type GuideKind, type GuideSettings, type Placement } from '../src/engine/guides.ts';
import type { HistoryEntry, Point } from '../src/types.ts';
import { guideChange, restoreGuides, transformGuides } from '../src/utils/document-guides.ts';
import { transformPoint, transformedSize, type DocumentTransform } from '../src/utils/document-transform.ts';
import { installStreams, makeAppCanvasStub, makeLayer, makeState } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { H as H_SMALL, inHand, selectionEditor, W as W_SMALL } from './selection-editor.ts';

// Guides go where the drawing goes: with crops, resizes, turns and flips of the page.

const W = 1600, H = 1200, size = { width: W, height: H };
type Placed = GuideSettings['placed'];
const settings = (placed: Placed, kind: GuideKind = 'one', page = size) => normalizeGuides({ ...NO_GUIDES, on: true, kind, placed }, page.width, page.height);
const all = (page = size): Placed => Object.fromEntries(GUIDE_KINDS.map(kind => [kind, firstPlacement(kind, page.width, page.height)]));

const CHANGES: [string, DocumentTransform][] = [
  ['a turn to the right', { type: 'rotate', clockwise: true }],
  ['a turn to the left', { type: 'rotate', clockwise: false }],
  ['a flip about upright', { type: 'flip', axis: 'horizontal' }],
  ['a flip about level', { type: 'flip', axis: 'vertical' }],
  ['a crop', { type: 'canvas', width: 1200, height: 700, x: -400, y: -300, fill: 'transparent' }],
  ['white around it', { type: 'canvas', width: 2000, height: 1500, x: 150, y: 90, fill: 'white' }],
  ['the image at half', { type: 'scale', width: 800, height: 600, smooth: true }],
  ['the image wider', { type: 'scale', width: 3200, height: 1200, smooth: true }],
];

/** Moved by hand, some of it far away, and leaning. */
const moved: Placed = {
  one: { points: [{ x: 200, y: 700 }], angle: 12, spacing: 0 },
  two: { points: [{ x: -5000, y: 100 }, { x: 90000, y: 2000 }], angle: 0, spacing: 0 },
  three: { points: [{ x: 10, y: 20 }, { x: 1500, y: 25 }, { x: 700, y: -8000 }], angle: 0, spacing: 0 },
  grid: { points: [{ x: 33, y: 44 }], angle: 20, spacing: 60 },
  isometric: { points: [{ x: -7, y: 2 }], angle: -10, spacing: 90 },
};

describe('guides with a change of the page', () => {
  it('are on the page of 1600 × 1200 where the plan has them', () => {
    const one = settings({ one: firstPlacement('one', W, H) });
    expect(one.placed.one!.points).toEqual([{ x: 800, y: 540 }]);
    expect(transformGuides(one, W, H, { type: 'canvas', width: 1200, height: 1200, x: -400, y: 0, fill: 'transparent' }).placed.one!.points).toEqual([{ x: 400, y: 540 }]);
    const turned = transformGuides(one, W, H, { type: 'rotate', clockwise: true });
    expect(turned.placed.one).toMatchObject({ points: [{ x: 660, y: 800 }] });
    expect(Math.abs(turned.placed.one!.angle)).toBe(90);
  });

  it.each(CHANGES)('go where the drawing goes with %s, of every kind, moved by hand or not, and come back', (_what, change) => {
    for (const placed of [all(), moved]) {
      const before = settings(placed, 'three'), after = transformGuides(before, W, H, change);
      expect([after.on, after.kind, Object.keys(after.placed)]).toEqual([true, 'three', Object.keys(before.placed)]);
      for (const kind of GUIDE_KINDS) {
        const expected = before.placed[kind]!.points.map(p => transformPoint(p, W, H, change));
        after.placed[kind]!.points.forEach((p, i) => {
          expect(p.x).toBeCloseTo(expected[i].x, 6);
          expect(p.y).toBeCloseTo(expected[i].y, 6);
        });
      }
      const back = transformGuides(after, W, H, change, true);
      for (const kind of GUIDE_KINDS) {
        const [a, b] = [before.placed[kind]!, back.placed[kind]!];
        a.points.forEach((p, i) => expect(Math.hypot(p.x - b.points[i].x, p.y - b.points[i].y)).toBeLessThan(1e-6));
        // Turned by half a turn a line is the same one.
        expect(Math.abs(((a.angle - b.angle) % 90 + 90) % 90) % 90).toBeCloseTo(0, 6);
        expect(b.spacing).toBeCloseTo(a.spacing, 6);
      }
    }
  });

  it.each(CHANGES)('have the lines of the drawing after %s, wherever one begins', (_what, change) => {
    const [x, y] = change.type === 'scale' ? [change.width / W, change.height / H] : [1, 1];
    for (const kind of GUIDE_KINDS) {
      // Squares stay squares however the drawing is stretched, and what is across the horizon is at right angles to it.
      if (x !== y && kind !== 'three') continue;
      const before = settings(moved, kind), after = transformGuides(before, W, H, change);
      for (const [from, to] of [[{ x: 400, y: 1100 }, { x: 460, y: 1000 }], [{ x: 1200, y: 300 }, { x: 1300, y: 310 }], [{ x: 500, y: 500 }, { x: 480, y: 600 }]] as [Point, Point][]) {
        const way = chooseFamily(guideOf(before)!, from, to), through = { x: from.x + 1000 * way.x, y: from.y + 1000 * way.y };
        const [a, b, c] = [from, through, to].map(p => transformPoint(p, W, H, change));
        const length = Math.hypot(b.x - a.x, b.y - a.y), now = chooseFamily(guideOf(after)!, a, x === y ? c : b);
        expect(Math.abs((now.x * (b.y - a.y) - now.y * (b.x - a.x)) / length)).toBeLessThan(1e-4);
      }
    }
  });

  it('keep the horizon a line of the drawing as that is stretched, and a grid of squares one', () => {
    const wider: DocumentTransform = { type: 'scale', width: 2 * W, height: H, smooth: true };
    const after = transformGuides(settings(moved), W, H, wider);
    const { along } = horizonOf(guideOf(after)!), radians = 12 * Math.PI / 180;
    expect(along.y / along.x).toBeCloseTo(Math.tan(radians) / 2, 6);
    expect(after.placed.grid).toMatchObject({ angle: 20, spacing: 120 });
    // By the width alone.
    expect(transformGuides(settings(moved), W, H, { type: 'scale', width: W, height: 2 * H, smooth: true }).placed.grid!.spacing).toBe(60);
  });

  it('are off or on, shown and followed as they were, and nothing is placed that wasn\u2019t', () => {
    const s = normalizeGuides({ on: false, kind: 'two', lines: false, follow: false, placed: {} }, W, H);
    expect(transformGuides(s, W, H, CHANGES[0][1])).toEqual(s);
  });
});

describe('Undo and Redo of such a change', () => {
  const crop = CHANGES[4][1], sizes = (change: DocumentTransform) => [size, transformedSize(W, H, change)] as const;

  it.each(CHANGES)('put back the very numbers there were, with %s', (_what, change) => {
    for (const placed of [all(), moved]) {
      const before = settings(placed), after = transformGuides(before, W, H, change), [from, to] = sizes(change);
      const entry = { change, guides: JSON.parse(JSON.stringify(guideChange(before, after))) };
      const undone = restoreGuides(after, entry, true, to, from);
      expect(undone).toEqual(before);
      expect(restoreGuides(undone, entry, false, from, to)).toEqual(after);
    }
  });

  it('leave be what was changed since, which goes with the page instead', () => {
    const before = settings(moved, 'two'), after = transformGuides(before, W, H, crop), [from, to] = sizes(crop);
    const entry = { change: crop, guides: guideChange(before, after) };
    const [p1, p2] = after.placed.two!.points;
    const since: GuideSettings = { ...after, follow: false, placed: { ...after.placed, two: { ...after.placed.two!, points: [p1, { x: 1000, y: 50 }] }, grid: { ...after.placed.grid!, spacing: 75 }, one: undefined } };
    const undone = restoreGuides(since, entry, true, to, from);
    expect(p2).not.toEqual({ x: 1000, y: 50 });
    expect(undone.placed.two!.points).toEqual([before.placed.two!.points[0], { x: 1400, y: 350 }]);
    expect(undone.placed.grid).toEqual({ ...before.placed.grid!, spacing: 75 });
    // Nothing comes back that is gone, and what is no matter of the page stays.
    expect([undone.placed.one, undone.follow, undone.kind]).toEqual([undefined, false, 'two']);
  });

  it('do without what an older entry lacks, or a damaged one', () => {
    const before = settings(all()), after = transformGuides(before, W, H, crop), [from, to] = sizes(crop);
    expect(restoreGuides(after, { change: crop }, true, to, from)).toEqual(before);
    const damaged = { change: crop, guides: { before: { one: { points: 'no' }, two: { points: [{ x: 1, y: 2 }] } }, after: null } as never };
    expect(restoreGuides(after, damaged, true, to, from)).toEqual(before);
    // From before entries told what they had done.
    expect(restoreGuides(after, {}, true, to, from).placed.one).toEqual(after.placed.one);
  });
});

describe('the app\u2019s page', () => {
  beforeEach(() => { installPixelCanvas(); });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  function appWith(guides: GuideSettings, width = 160, height = 120) {
    const app = new DrawingApp() as any, entries: HistoryEntry[] = [], layer = makeLayer(width, height);
    Object.defineProperty(app, 'canvas', { configurable: true, value: makeAppCanvasStub({ pushLayerOperation: vi.fn((e: HistoryEntry) => { entries.push(e); }) }) });
    app._markDirty = vi.fn();
    app._state = makeState({ layers: [layer], activeLayerId: layer.id, documentWidth: width, documentHeight: height, guides });
    return { app, entries, context: () => app._buildContextValue(), guides: () => app._state.guides as GuideSettings };
  }

  it('takes them along as it is turned, flipped and resized, one step each, there and back', () => {
    const page = { width: 160, height: 120 }, before = settings(all(page), 'one', page), { app, entries, context, guides } = appWith(before);
    context().imageCommand('rotate-right');
    const turned = guides();
    expect(turned.placed.one!.points).toEqual([{ x: 66, y: 80 }]);
    context().imageCommand('flip-horizontal');
    const flipped = guides();
    expect(app._transformDocument({ type: 'canvas', width: 60, height: 60, x: -10, y: -20, fill: 'transparent' })).toBeNull();
    const cut = guides();
    expect(cut.placed.one!.points[0]).toEqual({ x: flipped.placed.one!.points[0].x - 10, y: 60 });
    expect(entries.map(e => e.type)).toEqual(['crop', 'crop', 'crop']);
    const step = (entry: any, undone: boolean) => app._onLayerUndo(new CustomEvent('layer-undo', { detail: {
      action: 'crop-restore', layers: [], change: entry.change, symmetry: entry.symmetry, guides: entry.guides, undone,
      width: undone ? entry.beforeWidth : entry.afterWidth, height: undone ? entry.beforeHeight : entry.afterHeight,
    } }));
    for (const [i, wanted] of [[2, flipped], [1, turned], [0, before]] as const) {
      step(entries[i], true);
      expect(guides()).toEqual(wanted);
    }
    for (const [i, wanted] of [[0, turned], [1, flipped], [2, cut]] as const) {
      step(entries[i], false);
      expect(guides()).toEqual(wanted);
    }
  });

  it('gives a kind its first place on the page there is, by its tile and as they are turned on, and that belongs to the drawing from there on', () => {
    const { context, guides } = appWith(NO_GUIDES);
    context().toggleGuides();
    expect(guides()).toEqual({ ...NO_GUIDES, on: true, placed: { one: firstPlacement('one', 160, 120) } });
    context().toggleGuides();
    expect([guides().on, guides().placed.one]).toEqual([false, firstPlacement('one', 160, 120)]);
    context().setGuides({ on: true, kind: 'grid' });
    expect(guides().placed.grid).toEqual(firstPlacement('grid', 160, 120));
    context().imageCommand('rotate-right');
    context().setGuides({ on: false });
    context().toggleGuides();
    // The last kind, where it was left.
    expect(guides()).toMatchObject({ on: true, kind: 'grid', placed: { grid: { points: [{ x: 120, y: 0 }] } } });
    context().setGuides({ kind: 'two' });
    expect(guides().placed.two).toEqual(firstPlacement('two', 120, 160));
  });
});

describe('what was changed after a change of the page', () => {
  beforeEach(() => {
    installStreams();
    installPixelCanvas();
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('is there again to the number once that is done again, also where it didn\u2019t fit the page before', async () => {
    const s = await selectionEditor({ tool: 'pencil' }), context = () => s.app._buildContextValue();
    expect(s.app._transformDocument({ type: 'scale', width: 480, height: 360, smooth: true })).toBeNull();
    context().setGuides({ on: true, kind: 'grid', placed: { grid: { points: [{ x: 1 / 3, y: 7 }], angle: 0, spacing: 10 } } });
    context().setSymmetry({ mode: 'four', angle: 12, centre: { x: 470.3, y: 20 } });
    const lines = () => { const { guides, symmetry } = s.app._state; return { guides, symmetry }; }, there = lines();
    s.canvas.undo();
    // 2.5 is too narrow for a grid.
    expect(lines().guides.placed.grid.spacing).toBe(4);
    s.canvas.redo();
    expect(lines()).toEqual(there);
    // As often as anybody likes.
    s.canvas.undo();
    const here = lines();
    s.canvas.redo();
    s.canvas.undo();
    expect(lines()).toEqual(here);
    // But what is changed before that follows the drawing.
    context().setGuides({ placed: { grid: { points: [{ x: 1 / 12, y: 7 / 4 }], angle: 0, spacing: 6 } } });
    s.canvas.redo();
    expect(lines().guides.placed.grid.spacing).toBe(24);
    expect(lines().symmetry).toEqual(there.symmetry);
  });

  it('is a centre beside the smaller page, too', async () => {
    const s = await selectionEditor({ tool: 'pencil' }), context = () => s.app._buildContextValue();
    expect(s.app._transformDocument({ type: 'canvas', width: 300, height: 200, x: 0, y: 0, fill: 'transparent' })).toBeNull();
    context().setSymmetry({ mode: 'four', centre: { x: 290, y: 150 } });
    s.canvas.undo();
    expect(s.app._state.symmetry.centre).toEqual({ x: W_SMALL, y: H_SMALL });
    s.canvas.redo();
    expect(s.app._state.symmetry.centre).toEqual({ x: 290, y: 150 });
  });
});

describe('the crop tool', () => {
  beforeEach(() => {
    installStreams();
    installPixelCanvas();
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('takes them along in the same step, which also after a reload is undone and redone to the very number', async () => {
    const s = await selectionEditor({ tool: 'crop' }), page = { width: 120, height: 90 };
    s.fill(0, 0, 40, 30, [200, 30, 30, 255]);
    s.app._buildContextValue().setGuides({ on: true, kind: 'grid', placed: { ...all(page), two: { points: [{ x: -900, y: 12 }, { x: 333.5, y: 40 }], angle: 0, spacing: 0 } } });
    const guides = (e: { app: any }) => e.app._state.guides as GuideSettings, before = guides(s);
    s.c._cropRect = { x: 20, y: 10, w: 60, h: 50 };
    s.canvas.commitCrop();
    const after = guides(s);
    expect(after.placed.two!.points).toEqual([{ x: -920, y: 2 }, { x: 313.5, y: 30 }]);
    expect(after.placed.grid!.points).toEqual([{ x: -20, y: -10 }]);
    s.canvas.undo();
    expect(guides(s)).toEqual(before);
    s.canvas.redo();
    expect(guides(s)).toEqual(after);
    await s.save();
    const again = inHand(await s.reload(), { tool: 'crop', live: false });
    expect(guides(again)).toEqual(after);
    again.canvas.undo();
    expect(guides(again)).toEqual(before);
    again.canvas.redo();
    expect(guides(again)).toEqual(after);
  });
});

/** (A placement is a value: nothing above may have changed one.) */
it('leaves what it was given as it was', () => {
  const placement: Placement = Object.freeze({ points: Object.freeze([Object.freeze({ x: 5, y: 6 })]) as never, angle: 3, spacing: 0 });
  const s = Object.freeze({ ...NO_GUIDES, on: true, placed: Object.freeze({ one: placement }) });
  expect(() => transformGuides(s, W, H, CHANGES[0][1])).not.toThrow();
  expect(() => restoreGuides(s, { change: CHANGES[0][1], guides: { before: { one: placement }, after: { one: placement } } }, true, size, size)).not.toThrow();
});
