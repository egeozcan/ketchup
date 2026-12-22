import { describe, expect, it, vi } from 'vitest';
import {
  applyTransform, CopyRegions, DEFAULT_SLICES, NO_SYMMETRY, normalizeSymmetry, sameFootprint, moveSymmetry, symmetryTransforms,
  type SymmetryMode, type SymmetrySettings,
} from '../src/engine/symmetry.ts';
import { StampStrokeEngine } from '../src/engine/stamp-stroke.ts';
import { SymmetryOverlay } from '../src/components/symmetry-overlay.ts';
import { drawSymmetricShape, symmetricShapeRegion } from '../src/tools/symmetric-shapes.ts';
import { deserializeHistoryEntry, serializeHistoryEntry } from '../src/utils/storage-serialization.ts';
import { makeBrush } from './helpers.ts';

const W = 200, H = 100;
const sym = (mode: SymmetryMode, more: Partial<SymmetrySettings> = {}): SymmetrySettings => ({ ...NO_SYMMETRY, mode, ...more });
const copiesOf = (s: SymmetrySettings, x: number, y: number) =>
  symmetryTransforms(s, W, H).map(t => applyTransform(t, x, y)).map(p => [Math.round(p.x * 1e6) / 1e6 + 0, Math.round(p.y * 1e6) / 1e6 + 0]);

describe('symmetry transforms', () => {
  it('starts with the stroke itself and mirrors about the middle of the document', () => {
    expect(copiesOf(sym('off'), 30, 20)).toEqual([[30, 20]]);
    expect(copiesOf(sym('horizontal'), 30, 20)).toEqual([[30, 20], [170, 20]]);
    expect(copiesOf(sym('vertical'), 30, 20)).toEqual([[30, 20], [30, 80]]);
    expect(copiesOf(sym('four'), 30, 20)).toEqual([[30, 20], [170, 20], [30, 80], [170, 80]]);
  });

  it('mirrors about a moved centre', () => {
    expect(copiesOf(sym('four', { centre: { x: 50, y: 40 } }), 30, 20)).toEqual([[30, 20], [70, 20], [30, 60], [70, 60]]);
  });

  it('turns by whole slices and doubles them when mirrored, keeping the distance to the centre', () => {
    expect(copiesOf(sym('kaleidoscope', { slices: 4, mirrorSlices: false }), 110, 50)).toEqual([[110, 50], [100, 60], [90, 50], [100, 40]]);
    const copies = copiesOf(sym('kaleidoscope', { slices: 16 }), 130, 30);
    expect(copies).toHaveLength(32);
    expect(new Set(copies.map(String)).size).toBe(32);
    for (const [x, y] of copies) expect(Math.hypot(x - 100, y - 50)).toBeCloseTo(Math.hypot(30, 20), 4);
  });
});

describe('stored symmetry', () => {
  it('is off for projects stored without it and for nonsense', () => {
    for (const stored of [undefined, null, 'four', 7, {}, { mode: 'spiral' }]) {
      expect(normalizeSymmetry(stored, W, H)).toEqual({ mode: 'off', slices: DEFAULT_SLICES, mirrorSlices: true, centre: null });
    }
  });

  it('keeps valid settings and bounds the others', () => {
    const s = { mode: 'kaleidoscope', slices: 9, mirrorSlices: false, centre: { x: 12, y: 34 } };
    expect(normalizeSymmetry(s, W, H)).toEqual(s);
    expect(normalizeSymmetry({ ...s, slices: 99, centre: { x: -5, y: 1e9 } }, W, H)).toMatchObject({ slices: 16, centre: { x: 0, y: H } });
    expect(normalizeSymmetry({ ...s, slices: NaN, centre: { x: 'a', y: 3 } }, W, H)).toMatchObject({ slices: DEFAULT_SLICES, centre: null });
  });

  it('moves a custom centre with a crop, and leaves the middle the middle', () => {
    const by = (dx: number, dy: number) => (p: { x: number; y: number }) => ({ x: p.x + dx, y: p.y + dy });
    expect(moveSymmetry(sym('four', { centre: { x: 60, y: 50 } }), by(-40, -20), 100, 60).centre).toEqual({ x: 20, y: 30 });
    expect(moveSymmetry(sym('four', { centre: { x: 10, y: 50 } }), by(-40, 0), 100, 60).centre).toEqual({ x: 0, y: 50 });
    expect(moveSymmetry(sym('four'), by(-40, -20), 100, 60).centre).toBeNull();
  });

  it('stores what a crop did, for undo after a reload', async () => {
    const change = { type: 'canvas', width: 4, height: 3, x: -2, y: -5, fill: 'transparent' };
    const entry = { type: 'crop', beforeLayers: [], afterLayers: [], beforeWidth: 9, beforeHeight: 8, afterWidth: 4, afterHeight: 3, change } as any;
    const stored = await serializeHistoryEntry(entry, vi.fn() as any);
    expect(await deserializeHistoryEntry(stored as any, vi.fn() as any)).toMatchObject({ change });
  });
});

/** Where each dab's middle lands, and the way its tip's x axis points. */
function dabsOf(symmetry: SymmetrySettings | null, brush: Parameters<typeof makeBrush>[0], path: [number, number][], eraser = false) {
  const dabs: { x: number; y: number; det: number; alpha: number }[] = [];
  const spy = vi.spyOn(CanvasRenderingContext2D.prototype, 'drawImage').mockImplementation(function (this: CanvasRenderingContext2D, ...args: any[]) {
    const [, dx, dy, dw, dh] = args;
    const m = this.getTransform();
    const cx = dx + dw / 2, cy = dy + dh / 2;
    dabs.push({ x: m.a * cx + m.c * cy + m.e, y: m.b * cx + m.d * cy + m.f, det: Math.sign(m.a * m.d - m.b * m.c), alpha: this.globalAlpha });
  });
  const engine = new StampStrokeEngine();
  engine.begin(makeBrush(brush), '#204060', eraser, W, H, { seed: 7, ...(symmetry && { symmetry: symmetryTransforms(symmetry, W, H) }) });
  path.forEach(([x, y], i) => engine.stroke(x, y, 0.5, undefined, i * 16));
  spy.mockRestore();
  return { dabs, engine };
}

const PATH: [number, number][] = [[20, 20], [40, 30], [60, 25], [80, 45]];
const DIRECTIONAL = { size: 12, spacing: 0.3, tip: { shape: 'calligraphy', aspect: 4, angle: 30, orientation: 'direction' }, pressureSize: false } as any;

describe('symmetric brush strokes', () => {
  it('leaves a stroke without symmetry as it was', () => {
    const plain = dabsOf(null, DIRECTIONAL, PATH), off = dabsOf(sym('off'), DIRECTIONAL, PATH);
    expect(plain.dabs.length).toBeGreaterThan(5);
    expect(off.dabs).toEqual(plain.dabs);
    expect(off.engine.takePreviewRegions()).toBeNull();
  });

  it('lays every dab under every transform, mirrored tips and all, without changing the stroke itself', () => {
    const scattered = { ...DIRECTIONAL, scatter: { amount: 1, count: 2 }, dynamics: { sizeJitter: 0.5, angleJitter: 0.5 } } as any;
    const plain = dabsOf(null, scattered, PATH).dabs;
    const { dabs } = dabsOf(sym('horizontal'), scattered, PATH);
    expect(dabs).toHaveLength(plain.length * 2);
    // The copies draw no random numbers: the stroke's own dabs are the plain stroke's.
    plain.forEach((d, i) => {
      const own = dabs[i * 2], copy = dabs[i * 2 + 1];
      expect(own.x).toBeCloseTo(d.x); expect(own.y).toBeCloseTo(d.y);
      expect(copy.x).toBeCloseTo(W - d.x); expect(copy.y).toBeCloseTo(d.y);
      expect(copy.det).toBe(-own.det);
      expect(copy.alpha).toBeCloseTo(own.alpha);
    });
  });

  it('lays a round dab on the mirror line, or at the centre, once', () => {
    const round = { size: 10, spacing: 0.3, pressureSize: false };
    const axis: [number, number][] = [[100, 10], [100, 30], [100, 45]];
    expect(dabsOf(sym('horizontal'), round, axis).dabs).toHaveLength(dabsOf(null, round, axis).dabs.length);
    expect(dabsOf(sym('kaleidoscope', { slices: 16 }), round, [[100, 50]]).dabs).toHaveLength(1);
    // Off the line by a pixel, both are laid.
    const beside: [number, number][] = axis.map(([, y]) => [101, y]);
    expect(dabsOf(sym('horizontal'), round, beside).dabs).toHaveLength(dabsOf(null, round, beside).dabs.length * 2);
  });

  it('still lays both of a slanted tip on the mirror line, since they cross', () => {
    const slanted = { size: 12, spacing: 0.3, pressureSize: false, tip: { shape: 'calligraphy', aspect: 4, angle: 30 } } as any;
    expect(dabsOf(sym('horizontal'), slanted, [[100, 50]]).dabs).toHaveLength(2);
    expect(sameFootprint('round', { a: 1, b: 0, c: 0, d: 1 }, { a: -1, b: 0, c: 0, d: 1 })).toBe(true);
  });

  it('counts the copies in the stroke\'s bounds and redraws each one\'s own region', () => {
    const { engine } = dabsOf(sym('four'), { size: 6, spacing: 0.3, pressureSize: false }, [[20, 20], [24, 22]]);
    const b = engine.getDirtyBounds()!;
    expect(b.x).toBeLessThanOrEqual(17); expect(b.x + b.w).toBeGreaterThanOrEqual(183);
    expect(b.y).toBeLessThanOrEqual(17); expect(b.y + b.h).toBeGreaterThanOrEqual(83);
    const regions = engine.takePreviewRegions()!;
    expect(regions).toHaveLength(4);
    for (const r of regions) expect(r.w * r.h).toBeLessThan(400);
    expect(engine.takePreviewRegions()).toEqual([]);
  });

  it('lets a stroke outside the document paint through its copies', () => {
    const { engine } = dabsOf(sym('horizontal', { centre: { x: 20, y: 50 } }), { size: 6, spacing: 0.3, pressureSize: false }, [[-40, 50], [-38, 50]]);
    const b = engine.getDirtyBounds()!;
    expect(b.x + b.w).toBeGreaterThanOrEqual(83);
    // Only the copy, about x = 78 to 80, has anything to redraw.
    const [region, ...others] = engine.takePreviewRegions()!;
    expect(others).toEqual([]);
    expect(region.x).toBeGreaterThan(70); expect(region.x + region.w).toBeLessThan(90);
  });

  it('joins regions into one box where that is no more to redraw', () => {
    const r = new CopyRegions();
    r.add(0, 10, 10, 5); r.add(1, 12, 10, 5);
    expect(r.take(W, H)).toEqual([{ x: 5, y: 5, w: 12, h: 10 }]);
  });
});

describe('symmetric shapes', () => {
  const strokes = (s: SymmetrySettings, from: [number, number], to: [number, number], shape: any = 'rectangle') => {
    const ctx = document.createElement('canvas').getContext('2d')!;
    const transform = vi.spyOn(ctx, 'transform');
    drawSymmetricShape(ctx, symmetryTransforms(s, W, H), shape, { x: from[0], y: from[1] }, { x: to[0], y: to[1] }, '#000', '#fff', false, 2);
    return transform.mock.calls.length;
  };

  it('draws the shape under each transform, once where copies coincide', () => {
    expect(strokes(sym('four'), [10, 10], [40, 30])).toBe(4);
    expect(strokes(sym('horizontal'), [80, 10], [120, 30])).toBe(1);
    expect(strokes(sym('horizontal'), [80, 10], [120, 30], 'arrow')).toBe(2);
    expect(strokes(sym('horizontal'), [100, 10], [100, 30], 'line')).toBe(1);
  });

  it('covers every copy with the undo region', () => {
    const region = symmetricShapeRegion(symmetryTransforms(sym('horizontal'), W, H), { x: 10, y: 10 }, { x: 20, y: 20 }, 2, W, H);
    const boxes = Array.isArray(region) ? region : [region];
    for (const [x, y] of [[10, 10], [20, 20], [190, 10], [180, 20]]) {
      expect(boxes.some(b => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h)).toBe(true);
    }
  });
});

describe('the symmetry centre on the canvas', () => {
  function overlay(settings: SymmetrySettings) {
    const host = {
      s: settings,
      zoom: 2,
      settings() { return this.s; },
      view() { return { zoom: this.zoom, panX: 100, panY: 100, width: 600, height: 400, docWidth: W, docHeight: H }; },
      available: () => true,
      movable: () => true,
      setCentre: vi.fn(function (this: any, centre: any) { host.s = { ...host.s, centre }; }),
      changed: vi.fn(),
    };
    return { host, o: new SymmetryOverlay(host) };
  }

  it('never takes a press on the document, the centre least of all', () => {
    const { o } = overlay(sym('kaleidoscope'));
    expect(o.handles().map(h => h.axis)).toEqual(['x', 'y']);
    for (const touch of [false, true]) {
      for (const [x, y] of [[300, 200], [300, 102], [102, 200], [498, 200]]) expect(o.pointerDown({ x, y }, touch)).toBe(false);
    }
  });

  it('slides a line by its handle, and snaps back to the middle as null', () => {
    const { o, host } = overlay(sym('horizontal'));
    const [h] = o.handles();
    expect(o.pointerDown({ x: h.x, y: h.y }, false)).toBe(true);
    o.pointerMove({ x: h.x - 60, y: h.y + 40 });
    expect(o.settings.centre).toEqual({ x: 70, y: 50 });
    o.pointerUp();
    expect(host.setCentre).toHaveBeenLastCalledWith({ x: 70, y: 50 });
    o.pointerDown({ x: h.x - 60, y: h.y }, false);
    o.pointerMove({ x: h.x - 6, y: h.y });
    o.pointerUp();
    expect(host.setCentre).toHaveBeenLastCalledWith(null);
  });

  it('puts the centre back when the drag is cancelled', () => {
    const { o, host } = overlay(sym('horizontal'));
    const [h] = o.handles();
    o.pointerDown({ x: h.x, y: h.y }, true);
    o.pointerMove({ x: h.x + 90, y: h.y });
    o.cancel();
    expect(o.settings.centre).toBeNull();
    expect(host.setCentre).not.toHaveBeenCalled();
  });

  it('places the centre at the next press, inside the document', () => {
    const { o, host } = overlay(sym('four'));
    o.startPlacing();
    expect(o.pointerDown({ x: 180, y: 160 }, true)).toBe(true);
    o.pointerUp();
    expect(host.setCentre).toHaveBeenLastCalledWith({ x: 40, y: 30 });
    expect(o.placing).toBe(false);
    o.startPlacing();
    o.pointerDown({ x: -50, y: 999 }, true);
    o.pointerUp();
    expect(host.setCentre).toHaveBeenLastCalledWith({ x: 0, y: H });
  });
});
