import { afterEach, describe, expect, it, vi } from 'vitest';
import { BRUSH_PRESETS } from '../src/engine/brush-presets.ts';
import { StampStrokeEngine } from '../src/engine/stamp-stroke.ts';
import { symmetryTransforms, NO_SYMMETRY } from '../src/engine/symmetry.ts';
import { StrokeTrace } from '../src/time-lapse/stroke-path.ts';
import { makeBrush } from './helpers.ts';

afterEach(() => { vi.restoreAllMocks(); });

const W = 400, H = 300;
type Brush = Parameters<typeof makeBrush>[0];

/** All that a stroke does to its canvases, and what a trace was told of it. */
function run(brush: Brush, { traced = false, mode = 'off' as 'off' | 'four', hold = 0, seed = 5 } = {}) {
  const calls: string[] = [];
  const names = ['drawImage', 'fill', 'fillRect', 'arc', 'ellipse', 'setTransform', 'transform', 'putImageData'] as const;
  for (const name of names) {
    vi.spyOn(CanvasRenderingContext2D.prototype, name).mockImplementation(function (this: CanvasRenderingContext2D, ...args: unknown[]) {
      const { a, b, c, d, e, f } = this.getTransform();
      const said = (value: unknown) => (value instanceof HTMLCanvasElement ? `${value.width} x ${value.height}` : value instanceof ImageData ? value.data.join() : typeof value === 'object' ? 'a gradient' : value);
      calls.push([name, ...args.map(said), a, b, c, d, e, f, this.globalAlpha, said(this.fillStyle)].join(' '));
    } as never);
  }
  const trace = traced ? new StrokeTrace(1, 1) : null, told = trace && vi.spyOn(trace, 'add');
  const engine = new StampStrokeEngine(), layer = document.createElement('canvas');
  layer.width = W;
  layer.height = H;
  const ctx = layer.getContext('2d')!;
  engine.begin(makeBrush(brush), '#204060', false, W, H, { seed, trace, symmetry: symmetryTransforms({ ...NO_SYMMETRY, mode }, W, H) });
  let now = 5000;
  for (let i = 0; i < 20; i++) engine.stroke(40 + i * 12, 60 + 30 * Math.sin(i / 3), 0.4 + i / 50, ctx, now += 9);
  for (let i = 0; i < hold; i++) engine.tick(now += 16);
  engine.commit(ctx);
  vi.restoreAllMocks();
  return { calls, trace, told: told ? [...told.mock.calls] : [], end: now };
}

const sprays: Record<string, Brush> = {
  ...Object.fromEntries(BRUSH_PRESETS.map(({ id, descriptor }) => [id, descriptor as Brush])),
  'scattered, with every jitter': {
    size: 20, scatter: { amount: 1.5, bothAxes: true, count: 4, countJitter: 0.5 }, jitter: { size: 0.5, angle: 0.5, roundness: 0.3, flow: 0.5 },
    color: { hue: 0.4, saturation: 0.2, lightness: 0.2, foreground: 0.5, perTip: true } as never,
  },
  'a held airbrush': { size: 30, airbrush: true, airbrushRate: 40, flow: 0.2 },
};

describe('a stroke that is followed', () => {
  it.each(Object.entries(sprays))('is the same as without: %s', (id, brush) => {
    const hold = id === 'a held airbrush' ? 30 : 0;
    for (const mode of ['off', 'four'] as const) {
      const plain = run(brush, { mode, hold }), traced = run(brush, { mode, hold, traced: true });
      expect(plain.calls.length).toBeGreaterThan(10);
      expect(traced.calls).toEqual(plain.calls);
      expect(traced.told.length).toBeGreaterThan(0);
    }
  });

  it('tells of its own dabs, scattered ones where they lie, and not of its images', () => {
    const { told } = run({ size: 20, spacing: 0.25, pressureSize: false }), one = run({ size: 20, spacing: 0.25, pressureSize: false }, { traced: true });
    expect(told).toEqual([]);
    const four = run({ size: 20, spacing: 0.25, pressureSize: false }, { traced: true, mode: 'four' });
    expect(four.told).toEqual(one.told);
    // Two hundred pixels and more of way, a dab every five.
    expect(one.told.length).toBeGreaterThan(40);
    expect(one.told.length).toBeLessThan(80);
    const scatter = { amount: 3, bothAxes: true, count: 3, countJitter: 0 }, many = run({ size: 20, spacing: 0.25, pressureSize: false, scatter }, { traced: true });
    expect(many.told.length).toBe(3 * one.told.length);
    const off = many.told.filter(([x, y], i) => Math.hypot(x - one.told[Math.floor(i / 3)][0], y - one.told[Math.floor(i / 3)][1]) > 5);
    expect(off.length).toBeGreaterThan(one.told.length);
  });

  it('says how far the paint goes: half a round tip, and to the corner of one that has any', () => {
    const reach = (brush: Brush) => run({ size: 40, pressureSize: false, ...brush }, { traced: true }).told[5][2];
    expect(reach({ tip: { shape: 'round', aspect: 1, angle: 0, orientation: 'fixed' } })).toBeCloseTo(21, 5);
    const flat = reach({ tip: { shape: 'flat', aspect: 1, angle: 0, orientation: 'fixed' } });
    expect(flat).toBeGreaterThan(21.5);
    expect(flat).toBeLessThanOrEqual(Math.hypot(20, 20) + 1);
  });

  it('says when, by the clock of the pointer and of what is held', () => {
    const { told, end, trace } = run({ size: 30, airbrush: true, airbrushRate: 40, flow: 0.2 }, { hold: 60, traced: true });
    const times = told.map(([, , , time]) => time);
    expect(times[0]).toBe(5009);
    expect(times.at(-1)).toBeGreaterThan(end - 60);
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    // It has gone on for a second where the pen was held.
    expect(trace!.end()!.ms).toBeGreaterThan(1000);
  });

  it.each([
    ['a hard round tip fills what it reaches', { hardness: 1, flow: 1, tip: { shape: 'round', aspect: 1, angle: 0, orientation: 'fixed' } }, 100],
    ['a soft one half', { hardness: 0.5, flow: 1, tip: { shape: 'round', aspect: 1, angle: 0, orientation: 'fixed' } }, 50],
    ['one with little flow little', { hardness: 1, flow: 0.2, tip: { shape: 'round', aspect: 1, angle: 0, orientation: 'fixed' } }, 20],
    ['a splatter has holes', { hardness: 1, flow: 1, tip: { shape: 'splatter', aspect: 1, angle: 0, orientation: 'fixed' } }, 0],
  ] as [string, Brush, number][])('%s', (_what, brush, solid) => {
    expect(run(brush, { traced: true }).trace!.end()!.solid).toBe(solid);
  });

  it('is told of what a stroke is laid anew as, and no more of what it was', () => {
    const was = new StrokeTrace(1, 1), is = new StrokeTrace(1, 1), engine = new StampStrokeEngine();
    const before = vi.spyOn(was, 'add'), told = vi.spyOn(is, 'add');
    engine.begin(makeBrush({ size: 20, hardness: 1, flow: 1 }), '#000000', false, W, H, { trace: was });
    engine.stroke(10, 10, 1, undefined, 1);
    engine.stroke(30, 90, 1, undefined, 9);
    const drawn = before.mock.calls.length;
    engine.relay([50, 150].map((x, i) => ({ x, y: 200, pressure: 1, timestamp: 40 * i, tiltX: 0, tiltY: 0, twist: 0 })), is);
    expect(before).toHaveBeenCalledTimes(drawn);
    expect(told.mock.calls.length).toBeGreaterThan(5);
    for (const [, y] of told.mock.calls) expect(y).toBeCloseTo(200);
    expect(is.end()!.solid).toBe(100);
  });

  it('is let go of with the stroke', () => {
    const trace = new StrokeTrace(1, 1), engine = new StampStrokeEngine(), add = vi.spyOn(trace, 'add');
    engine.begin(makeBrush({ size: 20 }), '#000000', false, W, H, { trace });
    engine.stroke(10, 10, 1, undefined, 1);
    engine.cancel();
    const told = add.mock.calls.length;
    engine.begin(makeBrush({ size: 20 }), '#000000', false, W, H);
    engine.stroke(50, 50, 1, undefined, 2);
    engine.stroke(90, 50, 1, undefined, 9);
    expect(told).toBeGreaterThan(0);
    expect(add).toHaveBeenCalledTimes(told);
  });
});
