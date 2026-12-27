import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DrawingCanvas } from '../src/components/drawing-canvas.ts';
import { beginParts, TurnedFrames, type Frame, type UnderWay } from '../src/components/turned-frames.ts';
import { Rng } from '../src/engine/rng.ts';
import { joined, type PixelRect } from '../src/utils/image-diff.ts';
import { boxInView, toView, uprightView, type View } from '../src/utils/view.ts';
import { attachCanvasElements, makeCanvas, makeLayer, makeState } from './helpers.ts';

const VIEW: View = { zoom: 1.5, panX: 40.25, panY: -10.5, angle: 17, mirrored: false };
const frame = (over: Partial<Frame> = {}): Frame => ({
  view: VIEW, size: { width: 1000, height: 700 }, bitmap: { width: 2000, height: 1400 }, key: 'k', revisions: [], underWay: null, ...over,
});
const box = (x: number, y: number, w = 20, h = 10): PixelRect => ({ x, y, w, h });
const nothing = () => [];
const contains = (outer: readonly PixelRect[], { x, y, w, h }: PixelRect) => outer.some(o => o.x <= x && o.y <= y && o.x + o.w >= x + w && o.y + o.h >= y + h);

let again: ReturnType<typeof vi.fn<() => void>>, held: boolean;
const frames = () => new TurnedFrames(again, () => held);
beforeEach(() => { vi.useFakeTimers(); again = vi.fn(); held = false; });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('what is drawn of a frame at an angle', () => {
  it('is all of the first, and of one that isn\'t like the one before', () => {
    const others: Partial<Frame>[] = [
      { view: { ...VIEW, zoom: 1.6 } }, { view: { ...VIEW, angle: 18 } }, { view: { ...VIEW, mirrored: true } }, { key: 'other' },
      { size: { width: 999, height: 700 } }, { bitmap: { width: 2000, height: 1399 } },
    ];
    for (const other of others) {
      const f = frames();
      expect(f.next(frame(), nothing)).toBeNull();
      expect(f.next(frame(), nothing)).toMatchObject({ clip: [], by: { x: 0, y: 0 } });
      expect(f.next(frame(other), nothing), JSON.stringify(other)).toBeNull();
      f.forget();
      expect(f.next(frame(other), nothing)).toBeNull();
    }
  });

  it('is what has changed, in whole pixels of the display, with those beside it that smoothing reaches', () => {
    const f = frames(), changed = box(200, 100);
    f.next(frame(), nothing);
    const { clip } = f.next(frame(), () => [changed])!;
    expect(clip).toHaveLength(1);
    expect(Object.values(clip[0]).every(Number.isInteger)).toBe(true);
    const lies = boxInView(VIEW, box(199, 99, 22, 12));
    expect(contains(clip, { x: lies.x * 2 - 2, y: lies.y * 2 - 2, w: lies.w * 2 + 4, h: lies.h * 2 + 4 })).toBe(true);
    expect(clip[0].w).toBeLessThan(lies.w * 2 + 7);
    // Where it isn't known where, all of it, and where it is most of the view, too.
    expect(f.next(frame(), () => null)).toBeNull();
    expect(f.next(frame(), () => [box(-100, -100, 900, 900)])).toBeNull();
    // Beyond the view there is nothing to draw.
    expect(f.next(frame(), () => [box(9000, 9000)])!.clip).toEqual([]);
  });

  it('of what is under way is where it was and where it is, and what its layer lacks when it comes and goes', () => {
    const f = frames(), what = {}, lies = (rect: PixelRect) => {
      const { x, y, w, h } = boxInView(VIEW, rect);
      return { x: x * 2, y: y * 2, w: w * 2, h: h * 2 };
    };
    const at = (rect: PixelRect, over: Partial<UnderWay> = {}) => frame({ underWay: { what, at: [rect], from: [box(100, 200)], ...over } });
    f.next(frame(), nothing);
    let clip = f.next(at(box(100, 50)), nothing)!.clip;
    for (const rect of [box(100, 200), box(100, 50)]) expect(contains(clip, lies(rect))).toBe(true);
    clip = f.next(at(box(300, 50)), nothing)!.clip;
    for (const rect of [box(100, 50), box(300, 50)]) expect(contains(clip, lies(rect))).toBe(true);
    expect(contains(clip, lies(box(100, 200)))).toBe(false);
    // Another thing: the first goes, the second comes.
    clip = f.next(at(box(300, 200), { what: {}, from: [box(400, 0)] }), nothing)!.clip;
    for (const rect of [box(300, 50), box(100, 200), box(300, 200), box(400, 0)]) expect(contains(clip, lies(rect))).toBe(true);
    clip = f.next(frame(), nothing)!.clip;
    for (const rect of [box(300, 200), box(400, 0)]) expect(contains(clip, lies(rect))).toBe(true);
    expect(f.next(frame(), nothing)!.clip).toEqual([]);
  });

  it('of a stroke that goes on is only what its latest dabs touched', () => {
    const f = frames(), what = {}, stroke = (at: PixelRect, fresh: PixelRect[]) => frame({ underWay: { what, at: [at], fresh } });
    f.next(frame(), nothing);
    const first = f.next(stroke(box(0, 0, 200, 100), []), nothing)!.clip;
    expect(first[0].w).toBeGreaterThan(400);
    const { clip } = f.next(stroke(box(0, 0, 220, 100), [box(200, 90)]), nothing)!;
    expect(clip).toHaveLength(1);
    expect(clip[0].w).toBeLessThan(120);
    expect(f.next(stroke(box(0, 0, 220, 100), []), nothing)!.clip).toEqual([]);
    // Called off, all of it.
    expect(f.next(frame(), nothing)!.clip[0].w).toBeGreaterThan(400);
  });

  it('of a pan is what comes into view, after the rest has gone along by whole pixels', () => {
    const f = frames(), pans = (x: number, y: number) => frame({ view: { ...VIEW, panX: VIEW.panX + x, panY: VIEW.panY + y } });
    f.next(frame(), nothing);
    const right = f.next(pans(10, 0), nothing)!;
    expect(right.by).toEqual({ x: 20, y: 0 });
    expect(right.clip).toEqual([{ x: 0, y: 0, w: 20, h: 1400 }]);
    const back = f.next(pans(-5, -3.5), nothing)!;
    expect(back.by).toEqual({ x: -30, y: -7 });
    expect(back.clip).toEqual([{ x: 1970, y: 0, w: 30, h: 1400 }, { x: 0, y: 1393, w: 2000, h: 7 }]);
    // What has changed meanwhile is drawn where it is now.
    const moved = f.next(pans(0, 0), () => [box(200, 100)])!, at = toView(VIEW, { x: 200, y: 100 });
    expect(contains(moved.clip, { x: at.x * 2 - 1, y: at.y * 2 - 1, w: 2, h: 2 })).toBe(true);
    // Out of what was shown altogether.
    expect(f.next(pans(1000, 0), nothing)).toBeNull();
  });

  it('is never more than half a pixel of the display from where it should be, however it is panned', () => {
    const f = frames(), rng = new Rng(3);
    let view = VIEW;
    f.next(frame(), nothing);
    for (let i = 0; i < 500; i++) {
      view = { ...view, panX: view.panX + (rng.next() - 0.5) * 3, panY: view.panY + (rng.next() - 0.5) * 3 };
      const asked = vi.fn(() => []), parts = f.next(frame({ view }), asked)!;
      expect(asked).toHaveBeenCalledWith(parts.view, expect.anything());
      expect(Math.abs(parts.view.panX - view.panX) * 2).toBeLessThanOrEqual(0.5 + 1e-9);
      expect(Math.abs(parts.view.panY - view.panY) * 2).toBeLessThanOrEqual(0.5 + 1e-9);
    }
  });

  it('is evened out by a whole frame once nothing has been pressed for a moment', () => {
    const f = frames();
    f.next(frame(), nothing);
    vi.advanceTimersByTime(1000);
    expect(again).not.toHaveBeenCalled();
    held = true;
    f.next(frame(), () => [box(1, 1)]);
    vi.advanceTimersByTime(250);
    f.next(frame(), () => [box(1, 1)]);
    vi.advanceTimersByTime(2000);
    expect(again).not.toHaveBeenCalled();
    held = false;
    vi.advanceTimersByTime(300);
    expect(again).toHaveBeenCalledTimes(1);
    expect(f.next(frame(), nothing)).toBeNull();
    f.next(frame(), () => [box(1, 1)]);
    f.forget();
    vi.advanceTimersByTime(1000);
    expect(again).toHaveBeenCalledTimes(1);
  });

  it('moves what is there and clips to the parts, in the bitmap\'s own pixels', () => {
    const ctx = makeCanvas(200, 100).getContext('2d')!;
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    const calls: unknown[] = [];
    for (const name of ['drawImage', 'rect', 'clip'] as const) {
      vi.spyOn(ctx, name).mockImplementation((...args: unknown[]) => { calls.push([name, ctx.getTransform().a, ...args.slice(name === 'drawImage' ? 1 : 0)]); });
    }
    beginParts(ctx, { view: VIEW, by: { x: 4, y: -2 }, clip: [box(1, 2), box(50, 50)] });
    expect(calls).toEqual([['drawImage', 1, 4, -2], ['rect', 1, 1, 2, 20, 10], ['rect', 1, 50, 50, 20, 10], ['clip', 1]]);
    expect(ctx.getTransform().a).toBe(2);
  });
});

describe('boxes', () => {
  it('are made one where that is no more, and cover what they did', () => {
    expect(joined([box(0, 0, 10, 10), box(5, 0, 10, 10)])).toEqual([box(0, 0, 15, 10)]);
    expect(joined([box(0, 0, 10, 10), box(50, 50, 10, 10)])).toHaveLength(2);
    // A third joins two that were apart.
    expect(joined([box(0, 0, 10, 10), box(20, 0, 10, 10), box(5, 0, 20, 10)])).toEqual([box(0, 0, 30, 10)]);
    const rng = new Rng(5), some = Array.from({ length: 40 }, () => box(rng.next() * 300, rng.next() * 300, rng.next() * 60, rng.next() * 60));
    const made = joined(some);
    for (const rect of some) expect(contains(made, rect)).toBe(true);
    expect(made.length).toBeLessThan(some.length);
  });
});

describe('the canvas at an angle', () => {
  function setup(overrides: Record<string, unknown> = {}, layers = [makeLayer(400, 300)]) {
    const canvas = new DrawingCanvas(), c = canvas as any;
    const state = makeState({ layers, activeLayerId: layers[0].id, documentWidth: 400, documentHeight: 300, activeTool: 'pencil', ...overrides });
    c._ctx = { value: { state } };
    attachCanvasElements(canvas, 400, 300);
    c.requestUpdate = vi.fn();
    c._paintView = vi.fn();
    c._syncOverlays = vi.fn();
    c.setViewport({ zoom: 1, panX: 0, panY: 0, angle: 17 });
    const shown = () => { c._paintView.mockClear(); c._composite(false); return c._paintView.mock.calls.at(-1)[1]; };
    shown();
    return { canvas, c, state, shown };
  }

  it('draws a step of history, Undo and a stroke\'s dabs by their parts, and all of it for what says no more than that it changed', () => {
    const { c, shown } = setup();
    expect(shown().clip).toMatchObject({ w: 0, h: 0 });
    c._bumpLayerRevisions({ type: 'patch', layerId: 'l1', x: 100, y: 80, before: new ImageData(20, 10), after: new ImageData(20, 10) });
    const { x, y, w, h } = shown().clip, at = toView(c._view, { x: 100, y: 80 });
    expect(contains([{ x, y, w, h }], { x: at.x, y: at.y, w: 1, h: 1 })).toBe(true);
    expect(w).toBeLessThan(40);
    c._bumpLayerRevisions({ type: 'draw', layerId: 'l1' });
    expect(shown().clip).toBeUndefined();
    c._paintView.mockClear();
    c._composite(true);
    expect(c._paintView.mock.calls.at(-1)[1].clip).toBeUndefined();
  });

  it('is drawn whole upright and square, and again when it is turned back', () => {
    const { c, shown } = setup();
    c.setViewport({ zoom: 1, panX: 0, panY: 0, angle: 0 });
    expect(shown().clip).toBeUndefined();
    expect(shown().clip).toBeUndefined();
    c.setViewport({ zoom: 1, panX: 0, panY: 0, angle: 90 });
    expect(shown().clip).toBeUndefined();
    expect(shown().view).toMatchObject(uprightView(1, 0, expect.anything() as unknown as number));
    c.setViewport({ zoom: 1, panX: 0, panY: 0, angle: 17 });
    expect(shown().clip).toBeUndefined();
    expect(shown().clip).toBeDefined();
  });
});

describe('where a stroke\'s dabs have been laid', () => {
  it('is told to each of those who redo only that, whoever asks first', () => {
    const c = new DrawingCanvas() as any;
    let laid: PixelRect[] = [];
    c._engine = { takePreviewRegions: () => null, takePreviewDelta: () => laid.shift() ?? null };
    laid = [box(1, 1)];
    expect(c._takeStamped('picture')).toEqual([box(1, 1)]);
    expect(c._takeStamped('picture')).toEqual([]);
    laid = [box(2, 2)];
    expect(c._takeStamped('display')).toEqual([box(1, 1), box(2, 2)]);
    expect(c._takeStamped('picture')).toEqual([box(2, 2)]);
    expect(c._takeStamped('merged')).toEqual([box(1, 1), box(2, 2)]);
    expect(c._takeStamped('merged')).toEqual([]);
    expect(c._takeStamped('display')).toEqual([]);
  });

  it('doesn\'t grow for one who never asks, and is never less than what was laid', () => {
    const c = new DrawingCanvas() as any;
    let n = 0;
    c._engine = { takePreviewRegions: () => [box(n * 30, 0), box(0, n * 30)], takePreviewDelta: () => null };
    for (n = 0; n < 200; n++) c._takeStamped('picture');
    expect(c._stamped.display.length).toBeLessThanOrEqual(64);
    const told = c._takeStamped('display');
    for (let i = 0; i < 200; i++) expect(contains(told, box(i * 30, 0)) && contains(told, box(0, i * 30))).toBe(true);
  });
});
