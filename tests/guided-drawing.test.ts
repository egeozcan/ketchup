import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GUIDE_KINDS, chooseFamily, guideOf, onLine, type GuideKind, type Placement } from '../src/engine/guides.ts';
import { clearTipMasks, registerTipMask } from '../src/engine/tip-images.ts';
import * as symmetricShapes from '../src/tools/symmetric-shapes.ts';
import { StrokeTrace } from '../src/time-lapse/stroke-path.ts';
import type { Point, ToolType } from '../src/types.ts';
import { installStreams } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { inHand, selectionEditor, H, W, type SelectionEditor } from './selection-editor.ts';

// Strokes and figures that follow the guides, by pointer with the real app and
// canvas. The brush has a tip of pixels, which this canvas can draw.

beforeEach(() => {
  installStreams();
  installPixelCanvas({ matrices: true });
  localStorage.setItem('ketchup-snap-told', '1');
  localStorage.setItem('ketchup-guides-told', '1');
  registerTipMask('blot', { width: 4, height: 4, alpha: new Uint8Array([0, 200, 200, 0, 200, 255, 255, 120, 200, 255, 255, 120, 0, 90, 90, 0]) });
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});
afterEach(() => {
  clearTipMasks();
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Options = Parameters<typeof selectionEditor>[0] & { kind?: GuideKind | null; brush?: object };

/** An editor at 100% whose guides are of this kind. */
async function editor({ kind = 'grid', brush = {}, ...options }: Options = {}) {
  const s = await selectionEditor({ tool: 'pencil', live: true, ...options }), context = () => s.app._buildContextValue();
  // Jitter shows whether the random numbers are the same ones.
  context().setBrush({ size: 5, spacing: 0.3, tip: { shape: 'image', imageId: 'blot', aspect: 1, angle: 0, orientation: 'fixed' }, jitter: { size: 0.4, angle: 0.5, roundness: 0, flow: 0.3 }, ...brush });
  context().setStrokeColor('#2060c0');
  if (kind) context().setGuides({ on: true, kind });
  s.c._composite();
  const fed = vi.spyOn(s.c._engine, 'stroke');
  return {
    ...s, context,
    guide: () => guideOf(s.app._state.guides)!,
    place: (change: Partial<Placement>) => context().setGuides({ placed: { ...s.app._state.guides.placed, [s.app._state.guides.kind]: { ...s.app._state.guides.placed[s.app._state.guides.kind], ...change } } }),
    /** Where the brush was led since this was last asked. */
    led: () => fed.mock.calls.splice(0).map(([x, y]) => ({ x, y }) as Point),
  };
}
type Editor = Awaited<ReturnType<typeof editor>>;
type Held = Parameters<SelectionEditor['send']>[3];

const pixelsOf = (s: SelectionEditor) => [...s.layer().canvas.getContext('2d')!.getImageData(0, 0, W, H).data].join();
const shown = (s: SelectionEditor) => [...s.c.mainCanvas.getContext('2d')!.getImageData(0, 0, W, H).data].join();
const key = (s: Editor, down: boolean) => s.c._onModifierKey(new KeyboardEvent(down ? 'keydown' : 'keyup', { key: 'Shift', shiftKey: down }));

/** From one point to another as a hand goes, which is not quite straight. */
const path = (a: Point, b: Point, n = 14): Point[] =>
  Array.from({ length: n + 1 }, (_, i) => ({ x: a.x + (b.x - a.x) * i / n + (i ? Math.sin(i * 2.3) : 0), y: a.y + (b.y - a.y) * i / n + (i ? 1.3 * Math.cos(i * 1.9) : 0) }));
function draw(s: Editor, points: readonly Point[], held: Held = {}, up = true) {
  points.forEach(({ x, y }, i) => s.send(i ? 'Move' : 'Down', x, y, held));
  if (up) s.send('Up', points.at(-1)!.x, points.at(-1)!.y, held);
}

describe('a stroke that follows the guides', () => {
  it.each(GUIDE_KINDS)('of the kind "%s" is along the nearest line from where it began, to its end', async kind => {
    const s = await editor({ kind }), start = { x: 41, y: 63 };
    for (let degrees = 0; degrees < 360; degrees += 23) {
      const a = degrees * Math.PI / 180, points = path(start, { x: start.x + 35 * Math.cos(a), y: start.y + 24 * Math.sin(a) });
      draw(s, points);
      const [first, ...rest] = s.led(), begun = points.find(p => Math.hypot(p.x - start.x, p.y - start.y) >= 8)!;
      const way = chooseFamily(s.guide(), start, begun, 8);
      expect(first).toEqual(start);
      expect(rest).toEqual(points.slice(points.indexOf(begun)).map(p => onLine(start, way, p)));
    }
    expect(s.types().every((type: string) => type === 'patch')).toBe(true);
  });

  it('is to the byte the stroke of a pointer that goes along the line, whatever it is drawn with', async () => {
    const start = { x: 24, y: 40 }, points = path(start, { x: 96, y: 47 });
    const setups: [string, Options, (s: Editor) => void][] = [
      ['the brush', {}, () => {}],
      ['a stabilizer', {}, s => s.context().setStabilizer(6)],
      ['a wet brush', { brush: { ink: { depletion: 0, depletionLength: 500, buildup: 0, wetness: 0.6 } } }, s => s.fill(50, 20, 30, 50, [220, 40, 40, 255])],
      ['four images', {}, s => s.context().setSymmetry({ mode: 'four' })],
      ['a selection', {}, s => s.select(30, 30, 40, 20)],
      ['a mask', {}, s => { s.fill(0, 0, W, H, [200, 190, 40, 255]); s.context().layerCommand('add-mask'); }],
      ['the eraser', {}, s => { s.fill(0, 0, W, H, [200, 190, 40, 255]); s.tool('eraser'); }],
    ];
    vi.spyOn(Math, 'random').mockReturnValue(0.3);
    for (const [what, options, set] of setups) {
      const guided = await editor(options), free = await editor({ ...options, kind: null }), base = shown(guided);
      set(guided);
      set(free);
      const steps = guided.steps();
      const end = points.at(-1)!;
      points.forEach((p, i) => {
        guided.send(i ? 'Move' : 'Down', p.x, p.y);
        // Of those before the line is chosen the brush hears nothing.
        if (!i || Math.hypot(p.x - start.x, p.y - start.y) >= 8) free.send(i ? 'Move' : 'Down', p.x, start.y);
        else free.advance(10);
      });
      for (const s of [guided, free]) s.c._composite(false);
      const seen = shown(guided);
      expect(seen, what).toBe(shown(free));
      guided.send('Up', end.x, end.y);
      free.send('Up', end.x, start.y);
      expect(pixelsOf(guided), what).toBe(pixelsOf(free));
      expect(shown(guided), what).toBe(shown(free));
      expect([seen === base, guided.steps() - steps], what).toEqual([false, 1]);
      if (what !== 'a mask') expect(pixelsOf(guided), what).toMatch(/[1-9]/);
    }
  });

  it('lays its first dab at the press, waits there for 8 px of the screen, and is a dot if they never come', async () => {
    const s = await editor(), at = { x: 40, y: 40 };
    s.send('Down', 40, 40);
    s.send('Move', 45, 43);
    s.send('Move', 44, 46.5);
    expect(s.led()).toEqual([at]);
    s.send('Move', 42, 48);
    expect(s.led()).toEqual([{ x: 40, y: 48 }]);
    s.send('Move', 70, 60);
    expect(s.led()).toEqual([{ x: 40, y: 60 }]);
    s.send('Up', 70, 60);
    s.click(90, 70);
    expect(s.led()).toEqual([{ x: 90, y: 70 }]);
    expect([s.steps(), s.at(90, 70)[3] > 0]).toEqual([2, true]);
    // At 400% that is 2 px of the drawing.
    s.c._zoom = 4;
    s.c._panX = s.c._panY = -100;
    const send = (what: 'Down' | 'Move' | 'Up', x: number, y: number) => s.send(what, -100 + 4 * x, -100 + 4 * y);
    send('Down', 40, 40);
    send('Move', 41.9, 40);
    expect(s.led()).toHaveLength(1);
    send('Move', 42.1, 40.5);
    expect(s.led()).toEqual([{ x: 42.1, y: 40 }]);
    send('Up', 42.1, 40.5);
  });

  it('goes on through the point its line runs to, and begun beside it goes wherever the hand does', async () => {
    const s = await editor({ kind: 'one' });
    s.place({ points: [{ x: 60, y: 40 }] });
    draw(s, [{ x: 20, y: 60 }, { x: 40, y: 51 }, { x: 60, y: 40 }, { x: 90, y: 24 }]);
    const led = s.led(), lean = (p: Point) => (p.y - 60) / (p.x - 20);
    expect(led).toHaveLength(4);
    for (const p of led.slice(1)) expect(lean(p)).toBeCloseTo(-0.5, 9);
    expect(led[3].x).toBeGreaterThan(80);
    draw(s, [{ x: 63, y: 44 }, { x: 70, y: 55 }, { x: 80, y: 60 }]);
    const [a, b, c] = s.led();
    expect(b).toEqual({ x: 70, y: 55 });
    expect((c.y - a.y) * (b.x - a.x) - (c.x - a.x) * (b.y - a.y)).toBeCloseTo(0, 9);
  });

  it('takes in every sample that a fast pen reports between two frames', async () => {
    const s = await editor(), samples = [[52, 41], [58, 43], [66, 38]].map(([x, y], i) => ({ clientX: x, clientY: y, pressure: 0.2 + 0.2 * i, pointerType: 'pen', timeStamp: 2000 + i, tiltX: 0, tiltY: 0, twist: 0 }));
    const fed = vi.mocked(s.c._engine.stroke);
    s.send('Down', 40, 40, { type: 'pen' });
    s.c._onPointerMove({ ...samples[2], pointerId: 1, isPrimary: true, button: -1, buttons: 1, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, preventDefault() {}, getCoalescedEvents: () => samples });
    expect(fed.mock.calls.slice(1).map(([x, y, pressure]: any) => [x, y, pressure])).toEqual([[52, 40, samples[0].pressure], [58, 40, samples[1].pressure], [66, 40, samples[2].pressure]]);
  });

  it('counts from the next stroke where the settings change in the middle of one', async () => {
    const s = await editor();
    s.send('Down', 40, 40);
    s.send('Move', 55, 42);
    s.context().setGuides({ on: false });
    s.send('Move', 70, 50);
    s.context().setGuides({ on: true, kind: 'isometric' });
    s.send('Move', 80, 50);
    s.send('Up', 80, 50);
    expect(s.led().map(p => p.y)).toEqual([40, 40, 40, 40]);
    draw(s, [{ x: 40, y: 40 }, { x: 60, y: 41 }]);
    const [a, b] = s.led();
    expect((b.y - a.y) / (b.x - a.x)).toBeCloseTo(Math.tan(Math.PI / 6), 9);
  });

  it('is freed by Shift at the press, and with Follow off has it lead one along them', async () => {
    const s = await editor(), points = [{ x: 40, y: 40 }, { x: 50, y: 46 }, { x: 70, y: 52 }];
    draw(s, points, { shiftKey: true });
    expect(s.led()).toEqual(points);
    // Pressed or let go of later it changes nothing.
    s.send('Down', 40, 40);
    s.send('Move', 50, 46, { shiftKey: true });
    s.send('Move', 70, 52, { shiftKey: true });
    s.send('Up', 70, 52);
    expect(s.led().map(p => p.y)).toEqual([40, 40, 40]);
    s.context().setGuides({ follow: false });
    draw(s, points);
    expect(s.led()).toEqual(points);
    s.send('Down', 40, 40, { shiftKey: true });
    s.send('Move', 50, 46);
    s.send('Up', 50, 46);
    expect(s.led().map(p => p.y)).toEqual([40, 40]);
  });

  it('is a child\u2019s never, nor one with the guides off or another tool', async () => {
    const s = await editor(), points = [{ x: 40, y: 40 }, { x: 50, y: 46 }, { x: 70, y: 52 }];
    s.context().setChildMode(true);
    draw(s, points);
    expect(s.led()).toEqual(points);
    s.context().setChildMode(false);
    s.context().setGuides({ on: false });
    draw(s, points);
    expect(s.led()).toEqual(points);
  });

  it('doesn\u2019t snap when it is held, but one that Shift has freed does, and there Shift counts once it is pressed anew', async () => {
    const s = await editor();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'] });
    draw(s, path({ x: 20, y: 40 }, { x: 90, y: 44 }), {}, false);
    expect(s.c._hold).toBeNull();
    vi.advanceTimersByTime(700);
    s.send('Up', 90, 44);
    const oval = Array.from({ length: 50 }, (_, i) => ({ x: 60 + 35 * Math.cos(i * 0.127), y: 45 + 22 * Math.sin(i * 0.127) }));
    draw(s, oval, { shiftKey: true }, false);
    vi.advanceTimersByTime(700);
    expect(s.chip().says).toBe('Ellipse. Shift makes it a circle');
    s.send('Move', oval.at(-1)!.x, oval.at(-1)!.y, { shiftKey: true });
    expect(s.chip().says).toBe('Ellipse. Shift makes it a circle');
    key(s, false);
    key(s, true);
    expect(s.chip().says).toBe('Circle');
  });

  it('keeps up a recording\u2019s way, which is the line', async () => {
    const s = await editor(), ways: string[] = [], points = path({ x: 20, y: 40 }, { x: 90, y: 47 });
    s.canvas.newTrace = () => new StrokeTrace(1, 1);
    s.canvas.addEventListener('history-change', () => { if (s.c._strokePath) ways.push(JSON.stringify(s.c._strokePath)); });
    vi.spyOn(Math, 'random').mockReturnValue(0.3);
    draw(s, points);
    s.context().setGuides({ on: false });
    s.advance(1000);
    points.forEach((p, i) => {
      if (!i || Math.hypot(p.x - 20, p.y - 40) >= 8) s.send(i ? 'Move' : 'Down', p.x, 40);
      else s.advance(10);
    });
    s.send('Up', points.at(-1)!.x, 40);
    expect(ways).toHaveLength(2);
    expect(ways[0].length).toBeGreaterThan(50);
    expect(ways[0]).toBe(ways[1]);
  });

  it('is said to follow them the first time there is one, with the way out beside it', async () => {
    const s = await editor(), points = path({ x: 20, y: 40 }, { x: 90, y: 44 });
    localStorage.removeItem('ketchup-guides-told');
    // One that was only led there by Shift was asked for.
    s.context().setGuides({ follow: false });
    draw(s, points, { shiftKey: true });
    expect(s.message()).toBeNull();
    s.context().setGuides({ follow: true });
    s.click(30, 30);
    expect(s.message()).toBeNull();
    draw(s, points);
    expect(s.chip()).toMatchObject({ says: 'Strokes follow the guides. Shift at the start draws freely', buttons: ['Don\u2019t follow'] });
    s.chip().press('Don\u2019t follow');
    expect([s.app._state.guides.follow, s.app._state.guides.on, s.message(), s.status()]).toEqual([false, true, null, 'Strokes don\u2019t follow the guides any more']);
    s.context().setGuides({ follow: true });
    draw(s, points);
    expect(s.message()).toBeNull();
    // A finger has no Shift.
    localStorage.removeItem('ketchup-guides-told');
    draw(s, points, { type: 'touch' });
    expect(s.chip().says).toBe('Strokes follow the guides');
  });

  it('goes as it came when a second finger makes a pinch of it', async () => {
    const s = await editor(), before = pixelsOf(s);
    draw(s, path({ x: 20, y: 40 }, { x: 60, y: 44 }), { type: 'touch' }, false);
    s.send('Down', 80, 80, { id: 2, type: 'touch' });
    expect([s.c._guided, pixelsOf(s) === before, s.steps()]).toEqual([null, true, 0]);
  });
});

describe('a figure that follows the guides', () => {
  /** What was last drawn: the corners of one on a plane, or the ends of a line or another shape. */
  function watch() {
    const guided = vi.spyOn(symmetricShapes, 'drawGuidedShape'), free = vi.spyOn(symmetricShapes, 'drawSymmetricShape');
    const round = ({ x, y }: Point) => [Math.round(x * 100) / 100 + 0, Math.round(y * 100) / 100 + 0];
    return () => {
      const a = guided.mock.invocationCallOrder.at(-1) ?? 0, b = free.mock.invocationCallOrder.at(-1) ?? 0;
      expect(Math.max(a, b)).toBeGreaterThan(0);
      return a > b ? guided.mock.calls.at(-1)![3].map(round) : [free.mock.calls.at(-1)![3], free.mock.calls.at(-1)![4]].map(round);
    };
  }

  it('is a line along the nearest family, chosen anew as it moves, which Shift doesn\u2019t change', async () => {
    const s = await editor({ tool: 'line' }), last = watch();
    s.send('Down', 40, 40);
    s.send('Move', 60, 45);
    expect(last()).toEqual([[40, 40], [60, 40]]);
    s.send('Move', 45, 70);
    expect(last()).toEqual([[40, 40], [40, 70]]);
    key(s, true);
    expect(last()).toEqual([[40, 40], [40, 70]]);
    s.send('Move', 70, 72, { shiftKey: true });
    s.send('Up', 74, 70, { shiftKey: true });
    expect(last()).toEqual([[40, 40], [74, 40]]);
  });

  it('is a rectangle or an ellipse with its sides along two of them, on the page as it was seen', async () => {
    for (const tool of ['rectangle', 'circle'] as const) {
      const s = await editor({ kind: 'isometric', tool }), last = watch();
      s.send('Down', 40, 40);
      s.send('Move', 80, 40);
      const top = last();
      expect(top).toEqual([[40, 40], [60, 28.45], [80, 40], [60, 51.55]]);
      s.send('Move', 60, 70);
      expect(last()).not.toEqual(top);
      s.send('Move', 80, 40);
      s.send('Up', 80, 40);
      expect(last()).toEqual(top);
      const shape = vi.mocked(symmetricShapes.drawGuidedShape).mock.calls.at(-1)![2];
      expect(shape).toBe(tool);
      vi.restoreAllMocks();
    }
  });

  it('is equal-sided with Shift that is pressed once it is under way, where that means something', async () => {
    const s = await editor({ kind: 'isometric', tool: 'circle' }), last = watch();
    const sides = () => { const [a, b, , d] = last(); return [Math.hypot(b[0] - a[0], b[1] - a[1]), Math.hypot(d[0] - a[0], d[1] - a[1])]; };
    s.send('Down', 40, 40);
    s.send('Move', 80, 50);
    expect(sides()[0]).not.toBeCloseTo(sides()[1], 1);
    // Without the pointer going anywhere.
    key(s, true);
    expect(sides()[0]).toBeCloseTo(sides()[1], 1);
    s.send('Up', 80, 50, { shiftKey: true });
    expect(sides()[0]).toBeCloseTo(sides()[1], 1);

    // In depth a square is whatever the scene says it is.
    s.context().setGuides({ kind: 'two' });
    s.send('Down', 60, 70);
    s.send('Move', 80, 50);
    const before = last();
    key(s, true);
    expect(last()).toEqual(before);
    s.send('Up', 80, 50);
  });

  it('is drawn freely with Shift at the press, which pressed anew makes it regular as without guides', async () => {
    const s = await editor({ kind: 'isometric', tool: 'rectangle' }), last = watch();
    s.send('Down', 40, 40, { shiftKey: true });
    s.send('Move', 80, 50, { shiftKey: true });
    expect(last()).toEqual([[40, 40], [80, 50]]);
    key(s, false);
    expect(last()).toEqual([[40, 40], [80, 50]]);
    key(s, true);
    expect(last()).toEqual([[40, 40], [80, 80]]);
    s.send('Up', 80, 50, { shiftKey: true });
    expect(last()).toEqual([[40, 40], [80, 80]]);

    s.tool('line');
    s.send('Down', 40, 40, { shiftKey: true });
    s.send('Move', 80, 45, { shiftKey: true });
    expect(last()).toEqual([[40, 40], [80, 45]]);
    key(s, false);
    key(s, true);
    expect(last()[1][1]).toBe(40);
    s.send('Up', 80, 45, { shiftKey: true });

    // With Follow off it is the other way round.
    s.context().setGuides({ follow: false });
    s.tool('rectangle');
    s.send('Down', 40, 40, { shiftKey: true });
    s.send('Move', 80, 40, { shiftKey: true });
    expect(last()).toHaveLength(4);
    s.send('Up', 80, 40, { shiftKey: true });
    s.send('Down', 40, 40);
    s.send('Move', 80, 50);
    expect(last()).toEqual([[40, 40], [80, 50]]);
    s.send('Up', 80, 50);
  });

  it('is only one of those: a star goes from corner to corner as ever, with Shift from the press on', async () => {
    const s = await editor({ kind: 'isometric', tool: 'star' }), last = watch();
    s.send('Down', 20, 20, { shiftKey: true });
    s.send('Move', 60, 40, { shiftKey: true });
    expect(last()).toEqual([[20, 20], [60, 60]]);
    s.send('Up', 60, 40, { shiftKey: true });
    expect(last()).toEqual([[20, 20], [60, 60]]);
    expect(s.c._planeName.text).toBeNull();
  });

  it('is told which plane it lies on, without a flicker, and by voice once it is settled', async () => {
    const s = await editor({ kind: 'isometric', tool: 'rectangle' });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const towards = (degrees: number) => s.send('Move', 60 + 25 * Math.cos(degrees * Math.PI / 180), 45 + 25 * Math.sin(degrees * Math.PI / 180));
    s.send('Down', 60, 45);
    expect(s.c._chipShown).toBe(false);
    s.send('Move', 64, 45);
    expect(s.c._chipShown).toBe(false);
    towards(0);
    expect([s.c._chipShown, s.chip()]).toMatchObject([true, { says: 'Top', buttons: [] }]);
    towards(32);
    expect(s.chip().says).toBe('Top');
    towards(28);
    vi.advanceTimersByTime(490);
    expect(s.status()).toBe('');
    vi.advanceTimersByTime(20);
    expect(s.status()).toBe('Top');
    towards(34);
    expect([s.chip().says, s.status()]).toEqual(['Left side', 'Top']);
    towards(31);
    expect(s.chip().says).toBe('Left side');
    towards(120);
    expect(s.chip().says).toBe('Right side');
    vi.advanceTimersByTime(600);
    expect(s.status()).toBe('Right side');
    s.send('Up', 50, 60);
    expect([s.c._chipShown, s.status()]).toEqual([false, '']);

    s.context().setGuides({ kind: 'grid' });
    s.send('Down', 60, 45);
    s.send('Move', 80, 60);
    expect(s.c._chipShown).toBe(false);
    s.send('Up', 80, 60);
  });

  it('keeps its message to itself where nothing of it lands', async () => {
    const s = await editor({ kind: 'isometric', tool: 'rectangle' });
    s.select(90, 70, 20, 10);
    s.send('Down', 20, 20);
    s.send('Move', 50, 20);
    s.send('Up', 50, 20);
    expect([s.message(), s.status(), s.steps()]).toEqual(['Only the selected area can be painted', 'Only the selected area can be painted', 1]);
  });

  it('is laid with its images where symmetry has them, one on another only once', async () => {
    const s = await editor({ kind: 'isometric', tool: 'rectangle' }), last = watch();
    s.context().setSymmetry({ mode: 'horizontal' });
    s.send('Down', 20, 40);
    s.send('Move', 45, 40);
    last();
    const call = vi.mocked(symmetricShapes.drawGuidedShape).mock.calls.at(-1)!, [, transforms, shape, quad, ...rest] = call;
    expect(transforms).toHaveLength(2);
    /** How many outlines are drawn. */
    const outlines = (corners: typeof quad) => {
      const ctx = document.createElement('canvas').getContext('2d')!, stroke = vi.fn();
      Object.assign(ctx, { stroke });
      symmetricShapes.drawGuidedShape(ctx, transforms, shape, corners, ...rest);
      return stroke.mock.calls.length;
    };
    expect(outlines(quad)).toBe(2);
    const [a, b, c, d] = quad, by = W / 2 - (a.x + c.x) / 2;
    expect(outlines([a, b, c, d].map(p => ({ ...p, x: p.x + by })) as never)).toBe(1);
    const boxes = symmetricShapes.guidedShapeBoxes(transforms, shape, quad, 4);
    expect(boxes.map(box => box.w)).toEqual([boxes[0].w, boxes[0].w]);
    expect(boxes[0].x + boxes[1].x + boxes[1].w).toBeCloseTo(W, 0);
    s.send('Up', 45, 40);
  });

  it('is cut from the layer\u2019s history where it can have painted, and stays as it was through a reload', async () => {
    const s = await editor({ kind: 'two', tool: 'line' });
    s.fill(0, 0, W, H, [250, 250, 250, 255]);
    await s.save();
    const again = inHand(await s.reload(), { tool: 'line', live: true });
    expect(again.app._state.guides).toEqual(s.app._state.guides);
    expect(again.app._state.guides).toMatchObject({ on: true, kind: 'two' });
  });
});

describe('what the tools are asked', () => {
  it.each<[ToolType, boolean]>([
    ['pencil', true], ['eraser', true], ['line', true], ['rectangle', true], ['circle', true], ['star', false], ['arrow', false], ['fill', false], ['text', false], ['select', false], ['crop', false],
  ])('%s follows the guides: %s', async (tool, follows) => {
    const { followsGuides } = await import('../src/components/guide-following.ts');
    expect(followsGuides(tool)).toBe(follows);
  });
});
