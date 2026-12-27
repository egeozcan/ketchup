import { afterEach, describe, expect, it, vi } from 'vitest';
import { BRUSH_PRESETS } from '../src/engine/brush-presets.ts';
import { outline, type CleanShape } from '../src/engine/clean-shape.ts';
import { MaskLimit } from '../src/engine/mask-limit.ts';
import { Mask } from '../src/engine/mask.ts';
import { StampStrokeEngine, type PathPoint, type StrokeOptions } from '../src/engine/stamp-stroke.ts';
import { NO_SYMMETRY, symmetryTransforms, type SymmetryMode } from '../src/engine/symmetry.ts';
import { StrokeTrace } from '../src/time-lapse/stroke-path.ts';
import { makeBrush } from './helpers.ts';

afterEach(() => { vi.restoreAllMocks(); });

const W = 900, H = 700;
type Brush = Parameters<typeof makeBrush>[0];

const brushes: Record<string, Brush> = {
  ...Object.fromEntries(BRUSH_PRESETS.map(({ id, descriptor }) => [id, descriptor as Brush])),
  'every jitter': {
    size: 20, scatter: { amount: 1.5, bothAxes: true, count: 4, countJitter: 0.5 }, jitter: { size: 0.5, angle: 0.5, roundness: 0.3, flow: 0.5 },
    color: { hue: 0.4, saturation: 0.2, lightness: 0.2, foreground: 0.5, perTip: true } as never,
  },
  'wet': { size: 24, ink: { wetness: 0.7 } },
  'grain on the stroke': { size: 24, texture: { pattern: 'paper', depth: 0.8, perTip: false } as never },
  'grain on each dab': { size: 24, texture: { pattern: 'paper', depth: 0.8, perTip: true } as never },
  'fading out': { size: 24, fade: { sizeLength: 600, taperStart: 80 } },
  'by the pen': { size: 24, tip: { shape: 'flat', aspect: 4, angle: 0, orientation: 'tilt' } },
};

const circle: CleanShape = { kind: 'ellipse', x: 450, y: 350, rx: 200, ry: 200, angle: 0, begin: 0.3, way: 1 };
/** Along a figure, by a pen that is pressed harder and leans over more as it goes. */
const along = (shape: CleanShape): PathPoint[] => outline(shape).map((p, i, all) => ({
  ...p, pressure: 0.4 + 0.5 * i / all.length, timestamp: 100 + 4 * i, tiltX: 40 * i / all.length, tiltY: 20, twist: 90 * i / all.length,
}));

function layer() {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  return canvas.getContext('2d')!;
}

/** Notes all that is done to the canvases that are made from now on, until mocks are restored. */
function listen(): string[] {
  const calls: string[] = [];
  for (const name of ['drawImage', 'fill', 'fillRect', 'clearRect', 'arc', 'ellipse', 'putImageData'] as const) {
    vi.spyOn(CanvasRenderingContext2D.prototype, name).mockImplementation(function (this: CanvasRenderingContext2D, ...args: unknown[]) {
      const { a, b, c, d, e, f } = this.getTransform();
      // (Of a scratch canvas, which is only ever as large as it had to be, a part is drawn.)
      const said = (value: unknown) => (value instanceof HTMLCanvasElement ? args.length === 9 ? 'a part' : `${value.width} x ${value.height}` : value instanceof ImageData ? value.data.join() : typeof value === 'object' ? 'a gradient' : value);
      calls.push([name, ...args.map(said), a, b, c, d, e, f, this.globalAlpha, this.globalCompositeOperation, said(this.fillStyle)].join(' '));
    } as never);
  }
  return calls;
}

const scribbles: [number, number][][] = [
  [[60, 60], [200, 90], [320, 300], [500, 500], [800, 640]],
  [[700, 80]],
];

/** What laying `path` does, and then putting it on a layer, in a stroke that was something else before; twice if asked, noting the second time. `slice`: by so much work at a time, and how often. */
function laid(brush: Brush, scribble: [number, number][], path: PathPoint[], options: StrokeOptions = {}, eraser = false, slice = Infinity) {
  const calls = listen(), engine = new StampStrokeEngine(), ctx = layer();
  engine.begin(makeBrush(brush), '#204060', eraser, W, H, { seed: 5, stabilizerMs: 30, ...options });
  scribble.forEach(([x, y], i) => engine.stroke(x, y, 0.7, ctx, 10 * i));
  // The tips it needs are made by then.
  engine.relay(path);
  engine.getStrokePreview();
  engine.takePreviewDelta();
  engine.takePreviewRegions();
  engine.relay(scribble.map(([x, y]) => ({ x, y, pressure: 1, timestamp: 0, tiltX: 0, tiltY: 0, twist: 0 })), null, slice);
  calls.length = 0;
  let slices = 1;
  if (engine.relay(path, null, slice)) {
    do slices++; while (engine.layOn(slice));
  }
  // The buffer is cleared where that was: that is all that may differ.
  const laying = calls.filter(call => !call.startsWith('clearRect'));
  calls.length = 0;
  engine.getStrokePreview();
  engine.commit(ctx);
  vi.restoreAllMocks();
  return { laying, committing: calls, slices };
}

describe('a stroke laid anew along a path', () => {
  const path = along(circle);

  it.each(Object.entries(brushes))('depends on nothing it was before: %s', (_, brush) => {
    const [a, b] = scribbles.map(scribble => laid(brush, scribble, path));
    expect(a.laying.length).toBeGreaterThan(10);
    expect(b.laying).toEqual(a.laying);
    expect(b.committing).toEqual(a.committing);
  });

  const symmetric = (mode: SymmetryMode): StrokeOptions => ({ symmetry: symmetryTransforms({ ...NO_SYMMETRY, mode, slices: 5, angle: 12 }, W, H) });

  it.each(['round', 'every jitter', 'wet', 'grain on each dab', 'fading out'])('is the same in slices, also in place of one that was never done: %s', name => {
    const small = along({ ...circle, rx: 50, ry: 50 });
    for (const mode of ['off', 'kaleidoscope'] as const) {
      const [whole, sliced] = [Infinity, 9000].map(slice => laid(brushes[name], scribbles[0], small, symmetric(mode), false, slice));
      expect(whole.slices).toBe(1);
      expect(sliced.slices).toBeGreaterThan(5);
      expect(sliced.laying).toEqual(whole.laying);
      expect(sliced.committing).toEqual(whole.committing);
    }
  });

  it('nor with symmetry, within a selection, on a locked layer and as an eraser', () => {
    const limit = () => ({ limit: new MaskLimit(Mask.rect(W, H, { x: 300, y: 100, w: 300, h: 400 })) });
    const cases: (() => [StrokeOptions, boolean?])[] = [
      () => [symmetric('four')], () => [symmetric('kaleidoscope')],
      () => [limit()], () => [{ alphaLocked: true }], () => [{ ...limit(), alphaLocked: true }], () => [{}, true],
    ];
    for (const make of cases) {
      const [a, b] = scribbles.map(scribble => laid({ size: 24 }, scribble, path, ...make()));
      expect(b.laying).toEqual(a.laying);
      expect(b.committing).toEqual(a.committing);
    }
  });

  it('lays its dabs where the figure is, to a twentieth of a pixel', () => {
    const at = (shape: CleanShape) => {
      const trace = new StrokeTrace(1, 1), told = vi.spyOn(trace, 'add'), engine = new StampStrokeEngine();
      engine.begin(makeBrush({ size: 8, spacing: 0.1 }), '#000000', false, W, H, { seed: 5 });
      engine.stroke(10, 10, 1, undefined, 0);
      engine.relay(along(shape), trace);
      return told.mock.calls.map(([x, y]) => ({ x, y }));
    };
    const round = at(circle);
    expect(round.length).toBeGreaterThan(1000);
    for (const { x, y } of round) expect(Math.abs(Math.hypot(x - 450, y - 350) - 200)).toBeLessThan(0.05);
    // From where it begins and back there.
    expect(round[0].x).toBeCloseTo(outline(circle)[0].x);
    expect(Math.hypot(round.at(-1)!.x - round[0].x, round.at(-1)!.y - round[0].y)).toBeLessThan(1);
    // A corner is one: nothing is rounded off, as a hand's stroke would be.
    const box = at({ kind: 'box', x: 450, y: 350, rx: 200, ry: 100, angle: 0, begin: 0, way: 1 });
    const off = ({ x, y }: { x: number; y: number }) => Math.abs(Math.max(Math.abs(x - 450) - 200, Math.abs(y - 350) - 100));
    for (const p of box) expect(off(p)).toBeLessThan(0.05);
  });

  it('is what it was, drawn afresh with the same samples', () => {
    const samples = Array.from({ length: 60 }, (_, i) => [40 + 12 * i, 300 + 90 * Math.sin(i / 7), 0.3 + i / 100, 9 * i] as const);
    const drawn = (again: boolean) => {
      const calls = listen(), engine = new StampStrokeEngine(), ctx = layer(), brush = makeBrush(brushes['every jitter']);
      const feed = () => samples.forEach(([x, y, pressure, time]) => engine.stroke(x, y, pressure, ctx, time));
      engine.begin(brush, '#204060', false, W, H, { seed: 5, stabilizerMs: 30 });
      feed();
      if (again) engine.relay(path);
      engine.restart();
      calls.length = 0;
      feed();
      engine.commit(ctx);
      vi.restoreAllMocks();
      return calls;
    };
    expect(drawn(true)).toEqual(drawn(false));
  });

  const covers = (rects: { x: number; y: number; w: number; h: number }[], x: number, y: number) =>
    rects.some(r => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h);
  const line = (y: number): CleanShape => ({ kind: 'arc', from: { x: 40, y }, to: { x: 894, y }, sweep: 0 });

  it('has all shown anew that it was and is, once, and no more than the squares those are in', () => {
    for (const mode of ['off', 'vertical'] as SymmetryMode[]) {
      const engine = new StampStrokeEngine(), copies = mode === 'off' ? [0] : [0, 1];
      engine.begin(makeBrush({ size: 10 }), '#000000', false, W, H, { seed: 5, symmetry: symmetryTransforms({ ...NO_SYMMETRY, mode }, W, H) });
      engine.stroke(40, 40, 1, undefined, 0);
      engine.takePreviewRegions();
      engine.relay(along(line(40)));
      engine.takePreviewRegions();
      for (let turn = 1; turn < 100; turn++) {
        const y = turn % 2 ? 200 : 40;
        engine.relay(along(line(y)));
        const rects = engine.takePreviewRegions()!, places = [40, 200].flatMap(at => copies.map(copy => (copy ? H - at : at)));
        for (const at of places) for (const x of [40, 400, 894]) expect(covers(rects, x, at)).toBe(true);
        // A row of squares for each line, whether it is the second time or the hundredth.
        const area = (all: typeof rects) => all.reduce((sum, r) => sum + r.w * r.h, 0), rowAt = (at: number) => Math.min(128, H - Math.floor(at / 128) * 128);
        expect(area(rects)).toBe(places.reduce((sum, at) => sum + W * rowAt(at), 0));
        expect(area(engine.touched())).toBe(copies.reduce((sum, copy) => sum + W * rowAt(copy ? H - y : y), 0));
        for (const copy of copies) expect(covers(engine.touched(), 400, copy ? H - y : y)).toBe(true);
        // Taken, and nothing has been laid since.
        expect(engine.takePreviewRegions()).toEqual(mode === 'off' ? null : []);
        expect(engine.takePreviewDelta()).toBeNull();
      }
    }
  });

  it('says where it is in as few rectangles as rows of squares side by side make', () => {
    const engine = new StampStrokeEngine();
    engine.begin(makeBrush({ size: 10 }), '#000000', false, W, H, { seed: 5 });
    engine.stroke(40, 60, 1, undefined, 0);
    engine.relay(along({ kind: 'box', x: 450, y: 350, rx: 400, ry: 300, angle: 0, begin: 0, way: 1 }));
    // The two sides across as one each, those down the page as one each between them.
    expect(engine.touched()).toHaveLength(4);
    expect(engine.touched().reduce((sum, r) => sum + r.w * r.h, 0)).toBeLessThan(W * H * 0.75);
  });
});
