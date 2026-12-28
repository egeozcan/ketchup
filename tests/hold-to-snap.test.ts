import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HoldToSnap } from '../src/components/hold-to-snap.ts';
import { clearTipMasks, registerTipMask } from '../src/engine/tip-images.ts';
import type { Point } from '../src/types.ts';
import { StrokeTrace } from '../src/time-lapse/stroke-path.ts';
import { installStreams } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { TimedMessageChannel } from './timed-message-channel.ts';
import { inHand, selectionEditor, H, W, type SelectionEditor } from './selection-editor.ts';

// Holding a stroke of the brush still at its end, and Shift with that and with
// shapes, by pointer with the real app and canvas and an unreal clock. The brush has a tip of pixels, which this
// canvas can draw.

beforeEach(() => {
  installStreams();
  installPixelCanvas({ matrices: true });
  localStorage.setItem('ketchup-snap-told', '1');
  registerTipMask('blot', { width: 4, height: 4, alpha: new Uint8Array([0, 200, 200, 0, 200, 255, 255, 120, 200, 255, 255, 120, 0, 90, 90, 0]) });
});
afterEach(() => {
  clearTipMasks();
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Options = Parameters<typeof selectionEditor>[0] & { brush?: object };

/** A clock in the place of the browser's, once the editor is open, which takes a real one. */
const freeze = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'] });
const wait = (ms: number) => vi.advanceTimersByTime(ms);

async function editor({ brush = {}, ...options }: Options = {}) {
  const s = await selectionEditor({ tool: 'pencil', live: true, ...options }), context = () => s.app._buildContextValue();
  // Jitter shows whether the random numbers are the same ones.
  context().setBrush({ size: 5, spacing: 0.3, tip: { shape: 'image', imageId: 'blot', aspect: 1, angle: 0, orientation: 'fixed' }, jitter: { size: 0.4, angle: 0.5, roundness: 0, flow: 0.3 }, ...brush });
  context().setStrokeColor('#2060c0');
  s.c._composite();
  freeze();
  const relay = vi.spyOn(s.c._engine, 'relay');
  return { ...s, context, relay };
}
type Editor = Awaited<ReturnType<typeof editor>>;

const hold = (s: SelectionEditor) => s.c._hold as HoldToSnap | null;
/** What is held, or null. */
const figure = (s: SelectionEditor) => (hold(s) as any)?._wanted ?? null;
const shown = (s: Pick<SelectionEditor, 'c'>) => [...s.c.mainCanvas.getContext('2d')!.getImageData(0, 0, s.c._vw, s.c._vh).data].join();
const pixelsOf = (s: SelectionEditor) => [...s.layer().canvas.getContext('2d')!.getImageData(0, 0, W, H).data].join();

/** Part of an ellipse as a hand draws it, not quite there. */
const oval = (x = 60, y = 45, rx = 35, ry = 22, from = 0, to = 6.2): Point[] => Array.from({ length: 50 }, (_, i) => {
  const a = from + (to - from) * i / 49;
  return { x: x + rx * Math.cos(a) + 0.7 * Math.sin(i), y: y + ry * Math.sin(a) + 0.6 * Math.cos(i * 1.7) };
});
const straight = (...[a, b]: [Point, Point]): Point[] => Array.from({ length: 20 }, (_, i) => ({ x: a.x + (b.x - a.x) * i / 19, y: a.y + (b.y - a.y) * i / 19 + 0.3 * Math.sin(i * 2) }));

type Held = Parameters<SelectionEditor['send']>[3];
/** Draws along a path and stays at its end. */
function draw(s: SelectionEditor, path: readonly Point[], held: Held = {}) {
  path.forEach(({ x, y }, i) => s.send(i ? 'Move' : 'Down', x, y, held));
  return path.at(-1)!;
}
/** The same up to its end, held there until it has snapped. */
function drawAndHold(s: SelectionEditor, path: readonly Point[], held: Held = {}) {
  const end = draw(s, path, held);
  wait(620);
  return end;
}

describe('a stroke that is held still', () => {
  it('becomes the figure after 0.6 s, one step with the way back beside it', async () => {
    const s = await editor(), path = oval();
    const { x, y } = draw(s, path);
    wait(580);
    expect([hold(s)!.held, s.relay.mock.calls.length]).toEqual([false, 0]);
    const drawn = shown(s);
    wait(40);
    expect(figure(s)).toMatchObject({ kind: 'ellipse' });
    expect(shown(s)).not.toBe(drawn);
    expect(s.chip()).toMatchObject({ says: 'Ellipse. Shift makes it a circle', buttons: [] });
    expect(s.status()).toBe('Ellipse. Shift makes it a circle');
    s.send('Up', x, y);
    expect([s.steps(), s.types()]).toEqual([1, ['patch']]);
    expect(s.chip()).toMatchObject({ says: 'Snapped to an ellipse', buttons: ['As drawn'] });
    expect(s.status()).toBe('Snapped to an ellipse. For a moment there is a button: As drawn');
    wait(5100);
    expect([s.message(), s.status(), s.c._chipShown]).toEqual([null, '', false]);
  });

  it('is as drawn again when asked for, to the byte, as the one step there is', async () => {
    const s = await editor(), path = oval(), plain = await editor();
    // The random numbers of a stroke are drawn as it is pressed.
    vi.spyOn(Math, 'random').mockReturnValue(0.3);
    const { x, y } = draw(plain, path);
    plain.send('Up', x, y);
    drawAndHold(s, path);
    // On the way back it takes none of what was held into account, however far it went.
    s.send('Move', x + 20, y + 5);
    s.send('Move', x + 38, y - 40);
    s.send('Up', x + 38, y - 40);
    expect(pixelsOf(s)).not.toBe(pixelsOf(plain));
    s.chip().press('As drawn');
    expect(pixelsOf(s)).toBe(pixelsOf(plain));
    expect(shown(s)).toBe(shown(plain));
    expect([s.steps(), s.c._historyIndex, s.message(), s.status()]).toEqual([1, 0, null, 'As drawn']);
    s.canvas.undo();
    expect(pixelsOf(s)).toMatch(/^(0,)*0$/);
    s.canvas.redo();
    expect(pixelsOf(s)).toBe(pixelsOf(plain));
  });

  it('is all of it as drawn, if it was only a pause at a corner', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.3);
    const s = await editor(), plain = await editor(), corner = { x: 20, y: 60 }, end = { x: 85, y: 60 };
    plain.context().setGestures({ snap: false });
    plain.app._state = { ...plain.app._state };
    for (const e of [s, plain]) {
      drawAndHold(e, straight({ x: 20, y: 8 }, corner));
      for (const { x, y } of [...straight(corner, end), ...straight(end, { x: 85, y: 20 })]) {
        e.send('Move', x, y);
        wait(8);
      }
      e.send('Up', 85, 20);
    }
    expect([s.message(), plain.message()]).toEqual(['Snapped to a line', null]);
    expect(pixelsOf(s)).not.toBe(pixelsOf(plain));
    s.chip().press('As drawn');
    expect(pixelsOf(s)).toBe(pixelsOf(plain));
    expect(s.steps()).toBe(1);
  });

  it.each([
    ['the brush', {}, () => {}],
    ['a layer at half', {}, (s: Editor) => s.context().setLayerOpacity('l1', 0.5)],
    ['a layer in Multiply over another', { layers: 2 }, (s: Editor) => {
      s.fill(0, 0, W, 60, [255, 180, 90, 255]);
      s.context().setActiveLayer('l2');
      s.context().setLayerBlendMode('l2', 'multiply');
    }],
    ['what is behind', { brush: { blendMode: 'behind' } }, (s: Editor) => s.fill(20, 20, 60, 30, [200, 40, 40, 130])],
    ['alpha lock with Multiply', { brush: { blendMode: 'multiply' } }, (s: Editor) => {
      s.fill(10, 10, 90, 60, [200, 190, 40, 200]);
      s.context().setLayerAlphaLocked('l1', true);
    }],
    ['the eraser', {}, (s: Editor) => {
      s.fill(0, 0, W, H, [200, 190, 40, 255]);
      s.tool('eraser');
    }],
    ['a selection', {}, (s: Editor) => s.select(10, 5, 60, 50)],
    ['a mask', {}, (s: Editor) => {
      s.fill(0, 0, W, H, [200, 190, 40, 255]);
      s.context().layerCommand('add-mask');
    }],
    ['four images', {}, (s: Editor) => s.context().setSymmetry({ mode: 'four' })],
  ] as [string, Options, (s: Editor) => void][])('shows as it goes with the pointer what it leaves, with %s, also after Undo, Redo and a reload', async (_what, options, set) => {
    const s = await editor(options);
    set(s);
    s.canvas.recordOpenStep();
    s.c._composite();
    const before = shown(s), steps = s.steps(), { x, y } = drawAndHold(s, oval(56, 42, 40, 28));
    expect(figure(s)).toMatchObject({ kind: 'ellipse' });
    // Smaller as it is, and smaller still as it is taken there: what was larger is gone again.
    for (const [dx, dy] of [[-9, 2], [-16, -3], [-12, -1]]) {
      s.send('Move', x + dx, y + dy);
      wait(40);
    }
    s.c._composite(false);
    const seen = shown(s);
    expect(seen).not.toBe(before);
    s.send('Up', x - 12, y - 1);
    expect(shown(s)).toBe(seen);
    expect(s.steps()).toBe(steps + 1);
    s.canvas.undo();
    expect(shown(s)).toBe(before);
    s.canvas.redo();
    expect(shown(s)).toBe(seen);
    vi.useRealTimers();
    await s.save();
    const again = inHand(await s.reload(), { tool: 'pencil', live: true });
    again.c._composite();
    expect(shown(again)).toBe(seen);
  });

  it('is said to be what can be turned off, the first time there is', async () => {
    localStorage.clear();
    const s = await editor();
    for (const first of [true, false]) {
      const { x, y } = drawAndHold(s, oval());
      s.send('Up', x, y);
      expect(s.message()).toBe(first ? 'Snapped to an ellipse. Hold at the end of a stroke to snap it. You can turn this off in the brush\u2019s settings.' : 'Snapped to an ellipse');
      expect(s.c._chipIsLong).toBe(first);
      wait(first ? 9000 : 4900);
      expect(s.message()).not.toBeNull();
      wait(1100);
      expect(s.message()).toBeNull();
    }
  });

  it('gives up the way back for the next press, step or Undo, and never takes another step for its own', async () => {
    const s = await editor();
    const snap = () => {
      const { x, y } = drawAndHold(s, oval());
      s.send('Up', x, y);
      expect(s.chip().buttons).toContain('As drawn');
    };
    snap();
    s.send('Down', 5, 5);
    expect(s.message()).toBeNull();
    s.send('Up', 5, 5);
    snap();
    s.canvas.undo();
    expect(s.message()).toBeNull();
    snap();
    const { run } = s.c._selectionTool.offer;
    s.context().setLayerOpacity('l1', 0.4);
    s.canvas.recordOpenStep();
    expect(s.message()).toBeNull();
    const steps = s.types();
    run();
    expect(s.types()).toEqual(steps);
  });

  it('gives its way to a recording as it is laid, and as drawn as it was drawn', async () => {
    const s = await editor(), traces: StrokeTrace[] = [];
    s.canvas.newTrace = () => {
      traces.push(new StrokeTrace(1, 1));
      return traces.at(-1)!;
    };
    const end = vi.spyOn(StrokeTrace.prototype, 'end');
    const entry = () => s.canvas.getHistory().at(-1);
    const paths: unknown[] = [];
    s.canvas.addEventListener('history-change', () => { if (s.c._strokePath) paths.push(s.c._strokePath); });
    const { x, y } = drawAndHold(s, oval());
    s.send('Move', x + 12, y);
    wait(40);
    s.send('Up', x + 12, y);
    // The one that was drawn, as it snapped, as it was taken along.
    expect(traces).toHaveLength(3);
    expect(end.mock.contexts).toEqual([traces[2]]);
    s.chip().press('As drawn');
    expect(traces).toHaveLength(4);
    expect(end.mock.contexts[1]).toBe(traces[3]);
    expect(paths).toEqual(end.mock.results.map(r => r.value));
    expect(entry()!.type).toBe('patch');
  });
});

describe('what doesn\u2019t snap', () => {
  const held = async (path: readonly Point[], options: Options = {}, set: (s: Editor) => void = () => {}) => {
    const s = await editor(options);
    set(s);
    drawAndHold(s, path);
    wait(3000);
    return s.relay.mock.calls.length;
  };

  it('is what isn\u2019t a figure, or is short', async () => {
    expect(await held(oval())).toBe(1);
    expect(await held(straight({ x: 10, y: 10 }, { x: 60, y: 30 }))).toBe(1);
    expect(await held(straight({ x: 10, y: 10 }, { x: 46, y: 20 }))).toBe(0);
    expect(await held(Array.from({ length: 60 }, (_, i) => ({ x: 10 + i * 1.6, y: 45 + 25 * Math.sin(i / 3) })))).toBe(0);
  });

  it('is an airbrush, a child\u2019s stroke, and any while that is turned off', async () => {
    expect(await held(oval(), { brush: { airbrush: true, flow: 0.3 } })).toBe(0);
    expect(await held(oval(), {}, s => {
      s.context().setGestures({ snap: false });
      s.app._state = { ...s.app._state };
    })).toBe(0);
    expect(await held(oval(), {}, s => { s.app._state = { ...s.app._state, childMode: true }; })).toBe(0);
  });

  it('is a hand that creeps on, until it stops', async () => {
    const s = await editor(), { x, y } = draw(s, straight({ x: 10, y: 20 }, { x: 60, y: 20 }));
    for (let i = 1; i <= 10; i++) {
      wait(400);
      s.send('Move', x + 5 * i, y);
    }
    expect(s.relay).not.toHaveBeenCalled();
    wait(620);
    expect(figure(s)).toMatchObject({ kind: 'arc', sweep: 0 });
  });

  it('is looked at once where it rests, and again where it rests next', async () => {
    const s = await editor(), zigzag = Array.from({ length: 40 }, (_, i) => ({ x: 10 + i * 2, y: i % 8 < 4 ? 20 + 5 * (i % 4) : 40 - 5 * (i % 4) }));
    const { x, y } = drawAndHold(s, zigzag), snap = vi.spyOn(hold(s) as any, '_snap');
    for (let i = 0; i < 30; i++) {
      wait(100);
      s.send('Move', x + i % 3, y);
    }
    expect(snap).not.toHaveBeenCalled();
    s.send('Move', x + 9, y);
    wait(620);
    expect(snap).toHaveBeenCalledTimes(1);
  });

  it('is a stroke so long that nobody means a figure', async () => {
    const s = await editor();
    draw(s, oval());
    const h = hold(s)!, last = h.samples.at(-1)!;
    while (h.samples.length < 20_000) h.samples.push(last);
    wait(300);
    s.send('Move', last.x, last.y);
    wait(5000);
    expect(s.relay).not.toHaveBeenCalled();
    // It goes on as any other.
    const stroke = vi.spyOn(s.c._engine, 'stroke');
    s.send('Move', last.x + 20, last.y);
    expect(stroke).toHaveBeenCalledTimes(1);
    s.send('Up', last.x + 20, last.y);
    expect([s.steps(), s.message()]).toEqual([1, null]);
  });
});

describe('a hand that holds a figure', () => {
  it.each([['mouse', 3], ['pen', 3], ['touch', 7]] as const)('may tremble and slip with a %s, by %i px, and it stays along the page, laid once', async (type, slip) => {
    const s = await editor();
    draw(s, oval(), { type });
    const { x, y } = hold(s)!.samples[(hold(s) as any)._rest];
    for (let i = 0; i < 10; i++) {
      wait(100);
      s.send('Move', x + slip * Math.cos(i), y + slip * Math.sin(i), { type });
    }
    const { shape } = (hold(s) as any)._snapped;
    expect(shape.kind).toBe('ellipse');
    expect(shape.angle).toBeCloseTo(0, 9);
    s.send('Move', x + slip, y, { type });
    expect(figure(s)).toEqual(shape);
    s.send('Up', x + slip, y, { type });
    expect(s.relay).toHaveBeenCalledTimes(1);
    expect(s.message()).toBe('Snapped to an ellipse');
  });

  it.each([['mouse', 4], ['touch', 8]] as const)('takes it along from the edge of its circle on with a %s, without a jump', async (type, still) => {
    const s = await editor(), { x, y } = drawAndHold(s, oval(), { type });
    const { rx } = figure(s);
    s.send('Move', x + still - 0.1, y, { type });
    expect(figure(s).rx).toBe(rx);
    s.send('Move', x + still + 0.2, y, { type });
    expect(Math.abs(figure(s).rx - rx)).toBeLessThan(0.5);
    s.send('Move', x + still + 10, y, { type });
    // As much wider as the pointer is further from its middle.
    expect(figure(s).rx).toBeCloseTo(rx * (1 + 10 / (x + still - figure(s).x)), 1);
    expect(figure(s).angle).toBeCloseTo(0, 9);
    // And back: it is what it was.
    s.send('Move', x + still, y, { type });
    expect(figure(s).rx).toBeCloseTo(rx, 1);
  });

  it('has a line go on to where it rests', async () => {
    const s = await editor(), { x, y } = draw(s, straight({ x: 10, y: 20 }, { x: 80, y: 20 }));
    s.send('Move', x + 3, y);
    wait(620);
    expect(figure(s).to.x).toBeCloseTo(x + 3, 5);
    expect(s.chip().says).toBe('Line. Shift turns it in steps of 15°');
  });

  it('sees a line where the figure is while that takes long to lay, which its release does', async () => {
    const s = await editor();
    // Each laying takes 80 ms.
    let spent = 0;
    const now = performance.now.bind(performance);
    s.relay.mockRestore();
    const lay = s.c._engine.relay.bind(s.c._engine), slow = vi.spyOn(s.c._engine, 'relay').mockImplementation(((...args: Parameters<typeof lay>) => {
      spent += 80;
      lay(...args);
    }) as never);
    vi.spyOn(performance, 'now').mockImplementation(() => now() + spent);
    const { x, y } = drawAndHold(s, oval()), line = vi.spyOn(s.c, '_renderFigure');
    expect(slow).toHaveBeenCalledTimes(1);
    for (let i = 1; i <= 20; i++) {
      s.send('Move', x + 5 + i, y);
      wait(17);
    }
    // For as long as the hand moves.
    expect(slow).toHaveBeenCalledTimes(1);
    expect(line.mock.calls.length).toBeGreaterThan(15);
    expect(hold(s)!.line).not.toBeNull();
    // It rests.
    wait(150);
    expect(slow).toHaveBeenCalledTimes(2);
    wait(50);
    expect(hold(s)!.line).toBeNull();
    s.send('Move', x + 10, y);
    wait(20);
    expect(hold(s)!.line).not.toBeNull();
    s.send('Up', x + 10, y);
    expect(slow).toHaveBeenCalledTimes(3);
    const clear = s.c.previewCanvas.getContext('2d')!.getImageData(0, 0, W, H).data;
    expect(clear.some(Boolean)).toBe(false);
  });

  describe('and comes to so much, by symmetry, that it is laid in slices', () => {
    /** The kaleidoscope, with which laying the figure takes a quarter of a second, and what is laid at once is only four of the dabs; `whole`: is all of them. The clock is that of the last. */
    async function kaleidoscope(whole = false) {
      vi.spyOn(Math, 'random').mockReturnValue(0.3);
      const s = await editor(), engine = s.c._engine, now = performance.now.bind(performance);
      s.context().setSymmetry({ mode: 'kaleidoscope', slices: 5 });
      let spent = 0;
      vi.spyOn(performance, 'now').mockImplementation(() => now() + spent);
      // (`relay` begins with this, too.)
      const layOn = engine.layOn.bind(engine);
      vi.spyOn(engine, 'layOn').mockImplementation(((work: number) => {
        const before = engine._painted, left = layOn(whole ? Infinity : work / 100);
        spent += (engine._painted - before) / 8000;
        return left;
      }) as never);
      return { ...s, busy: () => s.app._doing as string | null };
    }

    it('shows the line until all of it is there, and then what laying it at once does', async () => {
      const whole = await kaleidoscope(true), { x, y } = drawAndHold(whole, oval());
      expect(hold(whole)!.line).toBeNull();
      const seen = shown(whole);
      whole.send('Move', x + 12, y);
      whole.send('Up', x + 12, y);
      wait(40);

      const s = await kaleidoscope();
      draw(s, oval());
      s.c._composite(false);
      const drawn = shown(s);
      wait(620);
      expect([hold(s)!.held, !!hold(s)!.line, shown(s) === drawn]).toEqual([true, true, true]);
      wait(800);
      expect(hold(s)!.line).toBeNull();
      expect(shown(s)).toBe(seen);
      expect(s.relay).toHaveBeenCalledTimes(1);
      // The hand goes on before the next is done, to where it rests.
      s.send('Move', x + 9, y);
      wait(130);
      expect([s.relay.mock.calls.length, !!hold(s)!.line]).toEqual([2, true]);
      s.send('Move', x + 12, y);
      wait(1000);
      expect([s.relay.mock.calls.length, hold(s)!.line]).toEqual([3, null]);
      // Nothing is left for the release to lay.
      s.send('Up', x + 12, y);
      expect([s.steps(), s.busy(), s.relay.mock.calls.length]).toEqual([1, null, 3]);
      expect(pixelsOf(s)).toBe(pixelsOf(whole));
    });

    it('has a sign shown first where the release has to lay it, and is by then what it was', async () => {
      const whole = await kaleidoscope(true), s = await kaleidoscope(), shiftKey = true, { x, y } = drawAndHold(whole, oval(), { shiftKey });
      whole.send('Up', x, y, { shiftKey });
      expect([whole.steps(), whole.busy()]).toEqual([1, null]);
      drawAndHold(s, oval(), { shiftKey });
      s.send('Up', x, y, { shiftKey });
      expect([s.steps(), s.busy()]).toEqual([0, 'Drawing\u2026']);
      // Shift let go of, and a pointer that only passes over it, change nothing any more.
      s.c._regular.shift(false, 0);
      s.c._regular.passTime(Infinity);
      s.send('Move', 5, 5);
      expect(figure(s).ry).toBe(figure(s).rx);
      wait(40);
      expect([s.steps(), s.busy(), s.message()]).toEqual([1, null, 'Snapped to a circle']);
      expect(pixelsOf(s)).toBe(pixelsOf(whole));
      // The way back takes as long.
      s.chip().press('As drawn');
      expect(s.busy()).toBe('Drawing\u2026');
      whole.chip().press('As drawn');
      wait(40);
      expect(pixelsOf(s)).toBe(pixelsOf(whole));
      expect([s.steps(), s.busy(), s.status()]).toEqual([1, null, 'As drawn']);
    });

    it('is recorded before anything else that comes meanwhile', async () => {
      const s = await kaleidoscope(), before = shown(s);
      const lift = () => {
        const { x, y } = drawAndHold(s, oval());
        s.send('Up', x, y);
        expect(s.busy()).not.toBeNull();
      };
      lift();
      s.canvas.undo();
      expect([s.c._history.length, s.c._historyIndex, shown(s) === before]).toEqual([1, -1, true]);
      lift();
      s.send('Down', 5, 5);
      expect([s.steps(), s.busy()]).toEqual([1, null]);
      s.send('Up', 5, 5);
      drawAndHold(s, oval());
      // As before an export.
      s.canvas.finishStroke();
      expect([s.steps(), s.busy()]).toEqual([3, null]);
    });

    it('is put back as it was drawn before the brush goes on', async () => {
      const plain = await kaleidoscope(), s = await kaleidoscope(), { x, y } = oval().at(-1)!;
      plain.context().setGestures({ snap: false });
      plain.app._state = { ...plain.app._state };
      for (const e of [s, plain]) draw(e, oval());
      wait(1500);
      expect(s.key('Escape').defaultPrevented).toBe(true);
      expect(s.busy()).toBe('Drawing\u2026');
      for (const e of [s, plain]) {
        e.send('Move', x + 20, y);
        e.send('Up', x + 20, y);
      }
      expect([s.busy(), s.steps(), s.message()]).toEqual([null, 1, null]);
      expect(pixelsOf(s)).toBe(pixelsOf(plain));
    });
  });

  it('is nothing any more when the pointer is cancelled or a document is opened', async () => {
    const s = await editor(), before = shown(s), { x, y } = drawAndHold(s, oval());
    s.send('Cancel', x, y);
    expect([s.steps(), shown(s) === before, s.c._chipShown]).toEqual([0, true, false]);
    wait(3000);
    expect(s.relay).toHaveBeenCalledTimes(1);
    draw(s, oval());
    s.canvas.cancelGesture();
    wait(3000);
    expect([s.steps(), s.relay.mock.calls.length]).toEqual([0, 1]);
  });

  it('is recorded and taken back by Undo in one go, for Redo to bring', async () => {
    const s = await editor(), before = shown(s);
    drawAndHold(s, oval());
    const seen = shown(s);
    s.canvas.undo();
    expect([shown(s) === before, s.c._history.length, s.c._historyIndex, s.message()]).toEqual([true, 1, -1, null]);
    s.canvas.redo();
    expect(shown(s)).toBe(seen);
  });
});

describe('Escape while a figure is held', () => {
  it('puts back what was drawn, which goes on, and doesn\u2019t snap again', async () => {
    const s = await editor(), { x, y } = draw(s, oval()), drawn = shown(s);
    // (Its composite waits for a frame.)
    s.c._composite(false);
    const asDrawn = shown(s);
    expect(drawn).not.toBe(asDrawn);
    wait(620);
    expect(shown(s)).not.toBe(asDrawn);
    expect(s.key('Escape').defaultPrevented).toBe(true);
    expect(shown(s)).toBe(asDrawn);
    expect([s.c._chipShown, s.status()]).toEqual([false, '']);
    expect(s.key('Escape').defaultPrevented).toBe(false);
    wait(3000);
    s.send('Move', x + 20, y);
    s.c._composite(false);
    expect(shown(s)).not.toBe(asDrawn);
    wait(3000);
    s.send('Up', x + 20, y);
    expect([s.relay.mock.calls.length, s.steps(), s.message()]).toEqual([1, 1, null]);
  });

  it.each([25, 60])('leaves it at its end once the pointer has gone on with the figure, by %i px', async far => {
    vi.spyOn(Math, 'random').mockReturnValue(0.3);
    const s = await editor(), plain = await editor(), path = oval(), { x, y } = draw(plain, path);
    plain.send('Up', x, y);
    drawAndHold(s, path);
    s.send('Move', x + far, y);
    wait(40);
    s.key('Escape');
    s.send('Move', x + far + 15, y);
    s.send('Up', x + far + 15, y);
    expect(shown(s)).toBe(shown(plain));
    expect(s.steps()).toBe(1);
  });
});

describe('Shift with a figure', () => {
  const round = (s: SelectionEditor) => figure(s).rx === figure(s).ry;

  it('makes it regular from the press on, or from when it is pressed, and a little longer than it is held', async () => {
    const s = await editor(), { x, y } = drawAndHold(s, oval(), { shiftKey: true });
    expect([round(s), s.chip().says]).toEqual([true, 'Circle']);
    s.send('Up', x, y, { shiftKey: true });
    expect(s.message()).toBe('Snapped to a circle');

    drawAndHold(s, oval());
    const press = (type: 'keydown' | 'keyup') => s.c._onModifierKey(new KeyboardEvent(type, { key: 'Shift', shiftKey: type === 'keydown' }));
    expect(round(s)).toBe(false);
    press('keydown');
    expect([round(s), s.chip().says]).toEqual([true, 'Circle']);
    press('keyup');
    wait(140);
    expect(round(s)).toBe(true);
    wait(20);
    expect([round(s), s.chip().says]).toEqual([false, 'Ellipse. Shift makes it a circle']);
    press('keydown');
    wait(500);
    press('keyup');
    wait(100);
    s.send('Up', x, y);
    expect(s.message()).toBe('Snapped to a circle');
  });

  it('is let go of with the window, which hears of no key any more', async () => {
    const s = await editor();
    drawAndHold(s, oval(), { shiftKey: true });
    s.c._onWindowBlur();
    wait(160);
    expect(round(s)).toBe(false);
  });
});

describe('a second finger', () => {
  const round = (s: SelectionEditor) => figure(s).rx === figure(s).ry;
  const second = { id: 2, type: 'touch' };

  it('is a pinch before it has snapped, which takes the stroke back', async () => {
    const s = await editor(), before = shown(s), { x, y } = draw(s, oval(), { type: 'touch' });
    s.send('Down', 10, 10, second);
    expect([s.c._pinching, hold(s)]).toEqual([true, null]);
    wait(3000);
    s.send('Up', x, y, { type: 'touch' });
    s.send('Up', 10, 10, second);
    expect([s.steps(), shown(s) === before]).toEqual([0, true]);
  });

  it('makes the figure regular while it is down, and for as long as lifting two takes', async () => {
    const s = await editor(), { x, y } = drawAndHold(s, oval(), { type: 'touch' });
    expect(s.chip().says).toBe('Ellipse. A second finger makes it a circle');
    s.send('Down', 10, 10, second);
    expect([s.c._pinching, round(s), s.chip().says]).toEqual([false, true, 'Circle']);
    s.send('Move', 30, 20, second);
    expect(s.c._pinching).toBe(false);
    s.send('Up', 30, 20, second);
    wait(200);
    expect(round(s)).toBe(false);
    s.send('Down', 10, 10, second);
    s.send('Up', 10, 10, second);
    wait(100);
    s.send('Up', x, y, { type: 'touch' });
    expect(s.message()).toBe('Snapped to a circle');
    expect(s.steps()).toBe(1);
  });

  it('does nothing any more once the first is lifted, until it is', async () => {
    const s = await editor(), { x, y } = drawAndHold(s, oval(), { type: 'touch' });
    s.send('Down', 10, 10, second);
    s.send('Up', x, y, { type: 'touch' });
    expect([s.message(), s.steps()]).toEqual(['Snapped to a circle', 1]);
    const seen = shown(s);
    s.send('Move', 60, 60, second);
    s.send('Up', 60, 60, second);
    wait(1000);
    expect([s.steps(), shown(s) === seen]).toEqual([1, true]);
    // The next stroke knows nothing of it.
    drawAndHold(s, oval(), { type: 'touch' });
    expect(round(s)).toBe(false);
  });

  it('is a palm beside a pen, of which nothing is said', async () => {
    const s = await editor();
    drawAndHold(s, oval(), { type: 'pen' });
    expect(s.chip().says).toBe('Ellipse');
    s.send('Down', 10, 10, second);
    expect(round(s)).toBe(false);
  });
});

describe('a press that was held back for a selection being made', () => {
  it.each([true, false])('stays as drawn if it is over (%s), and else snaps once it has rested from then on', async over => {
    vi.stubGlobal('MessageChannel', TimedMessageChannel);
    const s = await editor();
    vi.useRealTimers();
    const { jobs } = s.c._selectionTool;
    let ready = false;
    jobs.start({ begin: () => ({ steps: (function* () { while (!ready) yield; })() }), done: () => s.select(0, 0, W, H) });
    const { x, y } = draw(s, oval());
    if (over) s.send('Up', x, y);
    expect([hold(s), s.steps()]).toEqual([null, 0]);
    freeze();
    ready = true;
    await jobs.settled();
    wait(580);
    expect(s.relay).not.toHaveBeenCalled();
    wait(40);
    expect(s.relay).toHaveBeenCalledTimes(over ? 0 : 1);
    if (!over) s.send('Up', x, y);
    expect(s.types()).toEqual(['selection', 'patch']);
    expect(s.message()).toBe(over ? null : 'Snapped to an ellipse');
  });
});

describe('a shape tool with Shift', () => {
  const key = (s: SelectionEditor, down: boolean) => s.c._onModifierKey(new KeyboardEvent(down ? 'keydown' : 'keyup', { key: 'Shift', shiftKey: down }));

  it('draws a square from the press on, from when it is pressed, and a little longer than it is held, seen as it will be', async () => {
    const s = await editor({ tool: 'rectangle' }), ended = vi.spyOn(s.c, '_shapeWith');
    const end = () => (ended.mock.results.at(-1)!.value as { end: Point }).end;
    // (This canvas draws no outlines.)
    s.context().setUseFill(true);
    s.send('Down', 20, 20, { shiftKey: true });
    s.send('Move', 60, 35, { shiftKey: true });
    expect([end(), s.c._shapeDrawn.end]).toEqual([{ x: 60, y: 60 }, { x: 60, y: 60 }]);
    s.send('Up', 60, 35, { shiftKey: true });
    expect(end()).toEqual({ x: 60, y: 60 });

    s.send('Down', 20, 20);
    s.send('Move', 60, 35);
    expect(s.c._shapeDrawn.end).toEqual({ x: 60, y: 35 });
    // Without the pointer going anywhere.
    key(s, true);
    expect(s.c._shapeDrawn.end).toEqual({ x: 60, y: 60 });
    key(s, false);
    wait(140);
    expect(s.c._shapeDrawn.end).toEqual({ x: 60, y: 60 });
    wait(20);
    expect(s.c._shapeDrawn.end).toEqual({ x: 60, y: 35 });
    key(s, true);
    key(s, false);
    wait(100);
    s.send('Up', 62, 35);
    expect(end()).toEqual({ x: 62, y: 62 });
    expect(s.steps()).toBe(2);
  });

  it('draws the same as that end without it', async () => {
    const s = await editor({ tool: 'rectangle' }), plain = await editor({ tool: 'rectangle' });
    for (const [e, y, held] of [[s, 35, { shiftKey: true }], [plain, 60, {}]] as const) {
      e.context().setUseFill(true);
      e.context().setFillColor('#c04020');
      e.send('Down', 20, 20, held);
      e.send('Move', 60, y, held);
      e.send('Up', 60, y, held);
    }
    expect(pixelsOf(s)).toMatch(/[1-9]/);
    expect(pixelsOf(s)).toBe(pixelsOf(plain));
  });
});
