import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyTransform, CopyRegions, DEFAULT_SLICES, NO_SYMMETRY, normalizeSymmetry, sameFootprint, symmetryRays, symmetryTransforms,
  type SymmetryMode, type SymmetrySettings,
} from '../src/engine/symmetry.ts';
import { StampStrokeEngine } from '../src/engine/stamp-stroke.ts';
import { SymmetryOverlay } from '../src/components/symmetry-overlay.ts';
import { drawSymmetricShape, symmetricShapeBoxes, symmetricShapeRegion } from '../src/tools/symmetric-shapes.ts';
import { planSymmetricFill } from '../src/tools/symmetric-fill.ts';
import { restoreSymmetry, symmetryChange, transformSymmetry } from '../src/utils/document-symmetry.ts';
import { transformPoint, transformedSize, type DocumentTransform } from '../src/utils/document-transform.ts';
import { deserializeHistoryEntry, serializeHistoryEntry } from '../src/utils/storage-serialization.ts';
import { makeBrush } from './helpers.ts';
import { uprightView } from '../src/utils/view.ts';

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

describe('tilted lines', () => {
  it('mirrors about the tilted line, exactly at the eighths of a turn', () => {
    // At 45 degrees clockwise the upright line runs from bottom left to top right.
    expect(copiesOf(sym('horizontal', { angle: 45, centre: { x: 50, y: 50 } }), 30, 20)).toEqual([[30, 20], [80, 70]]);
    const [, m] = symmetryTransforms(sym('horizontal', { angle: 45 }), W, H);
    for (const v of Object.values(m)) expect(Number.isInteger(v)).toBe(true);
    // Left/right turned by a quarter is up/down.
    expect(copiesOf(sym('horizontal', { angle: 90 }), 30, 20)).toEqual(copiesOf(sym('vertical'), 30, 20));
    expect(copiesOf(sym('horizontal', { angle: -90 }), 30, 20)).toEqual(copiesOf(sym('vertical'), 30, 20));
  });

  it('leaves points on the guides where they are', () => {
    for (const mode of ['horizontal', 'vertical', 'four', 'kaleidoscope'] as const) {
      const s = sym(mode, { angle: 20, slices: 5, centre: { x: 60, y: 40 } });
      const rays = symmetryRays(s);
      for (const { angle } of rays) {
        const p = { x: 60 + 30 * Math.cos(angle), y: 40 + 30 * Math.sin(angle) };
        const onto = symmetryTransforms(s, W, H).slice(1).map(t => applyTransform(t, p.x, p.y));
        expect(onto.some(q => Math.hypot(q.x - p.x, q.y - p.y) < 1e-6)).toBe(true);
      }
    }
  });
});

describe('symmetry as the document changes', () => {
  const same = (s: SymmetrySettings, w: number, h: number, x: number, y: number) =>
    symmetryTransforms(s, w, h).map(t => applyTransform(t, x, y)).map(p => [p.x.toFixed(4), p.y.toFixed(4)].map(n => String(Number(n) + 0)).join()).sort();

  it('keeps every copy on the drawing it belongs to through turns and flips', () => {
    const changes: DocumentTransform[] = [
      { type: 'rotate', clockwise: true }, { type: 'rotate', clockwise: false }, { type: 'flip', axis: 'horizontal' }, { type: 'flip', axis: 'vertical' },
    ];
    for (const change of changes) for (const mode of ['horizontal', 'vertical', 'four', 'kaleidoscope'] as const) {
      for (const [slices, mirrorSlices] of [[5, true], [6, false], [8, true]] as const) for (const centre of [null, { x: 40, y: 70 }]) {
        const s = sym(mode, { angle: 25, slices, mirrorSlices, centre });
        const size = transformedSize(W, H, change);
        const after = transformSymmetry(s, W, H, change);
        const at = transformPoint({ x: 30, y: 20 }, W, H, change);
        const moved = symmetryTransforms(s, W, H).map(t => transformPoint(applyTransform(t, 30, 20), W, H, change))
          .map(p => [p.x.toFixed(4), p.y.toFixed(4)].map(n => String(Number(n) + 0)).join()).sort();
        expect(same(after, size.width, size.height, at.x, at.y)).toEqual(moved);
      }
    }
  });

  it('shows the lines where the drawing went, a kaleidoscope of one-way rays included', () => {
    const changes: DocumentTransform[] = [
      { type: 'rotate', clockwise: true }, { type: 'rotate', clockwise: false }, { type: 'flip', axis: 'horizontal' }, { type: 'flip', axis: 'vertical' },
    ];
    const degrees = (x: number, y: number) => ((Math.round(Math.atan2(y, x) * 180 / Math.PI) % 360) + 360) % 360;
    const rays = (s: SymmetrySettings) => symmetryRays(s).map(r => degrees(Math.cos(r.angle), Math.sin(r.angle))).sort((a, b) => a - b);
    for (const change of changes) for (const slices of [3, 4, 5, 6]) for (const mirrorSlices of [true, false]) {
      const s = sym('kaleidoscope', { angle: 10, slices, mirrorSlices });
      const zero = transformPoint({ x: 0, y: 0 }, W, H, change);
      const moved = symmetryRays(s).map(r => {
        const p = transformPoint({ x: Math.cos(r.angle), y: Math.sin(r.angle) }, W, H, change);
        return degrees(p.x - zero.x, p.y - zero.y);
      }).sort((a, b) => a - b);
      const after = transformSymmetry(s, W, H, change);
      expect(rays(after)).toEqual(moved);
      // And back, worked out rather than remembered.
      expect(rays(transformSymmetry(after, W, H, change, true))).toEqual(rays(s));
    }
  });

  it('turns Left/Right into Up/Down rather than leaning it, and a kaleidoscope as little as it can', () => {
    const turned = (s: SymmetrySettings) => transformSymmetry(s, W, H, { type: 'rotate', clockwise: true });
    expect(turned(sym('horizontal', { angle: 10 }))).toMatchObject({ mode: 'vertical', angle: 10 });
    expect(turned(sym('four'))).toMatchObject({ mode: 'four', angle: 0 });
    expect(turned(sym('kaleidoscope', { slices: 6 })).angle).toBe(0);
    expect(turned(sym('kaleidoscope', { slices: 5 })).angle).toBe(-18);
  });

  const crop: DocumentTransform = { type: 'canvas', width: 100, height: 60, x: -40, y: -20, fill: 'transparent' };
  const size = { width: W, height: H }, cropped = { width: 100, height: 60 };

  it('moves a custom centre with a crop, and leaves the middle the middle', () => {
    expect(transformSymmetry(sym('four', { centre: { x: 60, y: 50 } }), W, H, crop).centre).toEqual({ x: 20, y: 30 });
    expect(transformSymmetry(sym('four', { centre: { x: 10, y: 50 } }), W, H, crop).centre).toEqual({ x: 0, y: 30 });
    expect(transformSymmetry(sym('four'), W, H, crop).centre).toBeNull();
  });

  it('puts back a centre the crop cut off, unless it was moved since', () => {
    const before = sym('four', { centre: { x: 10, y: 5 }, angle: 12 });
    const after = transformSymmetry(before, W, H, crop);
    expect(after.centre).toEqual({ x: 0, y: 0 });
    const entry = { change: crop, symmetry: symmetryChange(before, after) };
    expect(restoreSymmetry(after, entry, true, cropped, size)).toEqual(before);
    expect(restoreSymmetry(before, entry, false, size, cropped)).toEqual(after);
    // Moved, or turned, meanwhile: that follows the drawing, the rest is as recorded.
    expect(restoreSymmetry({ ...after, centre: { x: 30, y: 10 } }, entry, true, cropped, size)).toMatchObject({ centre: { x: 70, y: 30 }, angle: 12 });
    expect(restoreSymmetry({ ...after, angle: 40 }, entry, true, cropped, size)).toMatchObject({ centre: { x: 10, y: 5 }, angle: 40 });
    // An entry stored without it.
    expect(restoreSymmetry(after, { change: crop }, true, cropped, size).centre).toEqual({ x: 40, y: 20 });
  });
});

/** A canvas context that holds real pixels, as far as the fill needs one. */
function pixels(rows: string[], colors: Record<string, number[]>) {
  const width = rows[0].length, height = rows.length;
  const image = new ImageData(width, height);
  rows.forEach((row, y) => [...row].forEach((c, x) => image.data.set(colors[c], (y * width + x) * 4)));
  const ctx = {
    canvas: { width, height },
    getImageData(x: number, y: number, w: number, h: number) {
      const out = new ImageData(w, h);
      for (let r = 0; r < h; r++) out.data.set(image.data.subarray(((y + r) * width + x) * 4, ((y + r) * width + x + w) * 4), r * w * 4);
      return out;
    },
  } as unknown as CanvasRenderingContext2D;
  return { ctx, image, width };
}

describe('symmetric fill', () => {
  const WHITE = [255, 255, 255, 255], BLACK = [0, 0, 0, 255];
  /** Fills from (x, y) under `settings`, whose own document is the picture. */
  const run = (ctx: CanvasRenderingContext2D, x: number, y: number, settings: SymmetrySettings, color = '#ff0000') => {
    const { width, height } = ctx.canvas;
    const plan = planSymmetricFill(ctx, x, y, symmetryTransforms(settings, width, height), color);
    let step = plan.next();
    while (!step.done) step = plan.next();
    return step.value;
  };
  const paint = (rows: string[], patches: ReturnType<typeof run>) => {
    const out = rows.map(r => [...r]);
    for (const p of patches) for (let y = 0; y < p.after.height; y++) for (let x = 0; x < p.after.width; x++) {
      const i = (y * p.after.width + x) * 4;
      if ([0, 1, 2, 3].some(q => p.after.data[i + q] !== p.before.data[i + q])) out[p.y + y][p.x + x] = '*';
    }
    return out.map(r => r.join(''));
  };
  beforeEach(() => {
    // The mock canvas knows no colours: what parseColor reads back is the fill's red.
    vi.spyOn(CanvasRenderingContext2D.prototype, 'getImageData').mockImplementation(() => {
      const red = new ImageData(1, 1);
      red.data.set([255, 0, 0, 255]);
      return red;
    });
  });
  afterEach(() => vi.restoreAllMocks());

  /** A white page with black outlines of radius r at each centre, `wobble` pixels off round. */
  const circles = (width: number, height: number, list: { x: number; y: number; r: number; wobble?: number; gap?: boolean }[]) => {
    const { ctx, image } = pixels(Array.from({ length: height }, () => '.'.repeat(width)), { '.': WHITE });
    for (const { x, y, r, wobble = 0, gap } of list) for (let py = 0; py < height; py++) for (let px = 0; px < width; px++) {
      const dx = px + 0.5 - x, dy = py + 0.5 - y, a = Math.atan2(dy, dx);
      if (gap && Math.abs(a) < 0.3) continue;
      // Grey where the line only half covers a pixel, as antialiasing leaves it.
      const cover = Math.max(0, Math.min(1, 2 - Math.abs(Math.hypot(dx, dy) - r - wobble * Math.sin(3 * a))));
      if (cover > 0) image.data.fill(255 * (1 - cover), (py * width + px) * 4, (py * width + px) * 4 + 3);
    }
    return ctx;
  };
  const painted = (patches: ReturnType<typeof run>, x: number, y: number) => patches.some(p => {
    const i = ((y - p.y) * p.after.width + x - p.x) * 4;
    return x >= p.x && y >= p.y && x < p.x + p.after.width && y < p.y + p.after.height && p.after.data[i + 1] === 0 && p.before.data[i + 1] !== 0;
  });

  it('fills both wings as one edit', () => {
    const rows = ['.......', '###.###', '#.#.#.#', '###.###', '.......'];
    const { ctx } = pixels(rows, { '.': WHITE, '#': BLACK });
    const patches = run(ctx, 1, 2, sym('horizontal'));
    expect(patches).toHaveLength(2);
    expect(paint(rows, patches)).toEqual(['.......', '###.###', '#*#.#*#', '###.###', '.......']);
  });

  it('fills a background once, though both points are in it', () => {
    const { ctx } = pixels(['.....', '.###.', '.....'], { '.': WHITE, '#': BLACK });
    expect(run(ctx, 0, 0, sym('horizontal'))).toHaveLength(1);
  });

  it('doesn\'t run on into a neighbour of the fill\'s own colour', () => {
    // 'r' is within tolerance of the red the first area becomes, and next to it.
    const rows = ['..rr..', '..rr..'];
    const { ctx } = pixels(rows, { '.': WHITE, r: [250, 10, 10, 255] });
    expect(paint(rows, run(ctx, 0, 0, sym('horizontal')))).toEqual(['**rr**', '**rr**']);
  });

  it('makes one patch of areas whose rectangles overlap, and keeps what lies between', () => {
    const rows = ['...#', '..#.', '.#..', '#...'];
    const { ctx } = pixels(rows, { '.': WHITE, '#': BLACK });
    const patches = run(ctx, 0, 0, sym('horizontal', { angle: 45 }));
    expect(patches).toHaveLength(1);
    expect(paint(rows, patches)).toEqual(['***#', '**#*', '*#**', '#***']);
  });

  it.each(['horizontal', 'four', 'kaleidoscope'] as const)('fills a shape drawn on one side only, and not the page beside it: %s', mode => {
    const patches = run(circles(120, 80, [{ x: 95, y: 30, r: 15 }]), 95, 30, sym(mode));
    expect(patches).toHaveLength(1);
    expect(painted(patches, 95, 30)).toBe(true);
    expect(painted(patches, 25, 30)).toBe(false);
    expect(painted(patches, 60, 70)).toBe(false);
  });

  it('nor through a gap in the counterpart\'s outline', () => {
    const patches = run(circles(120, 80, [{ x: 95, y: 30, r: 15 }, { x: 25, y: 30, r: 15, gap: true }]), 95, 30, sym('horizontal'));
    expect(painted(patches, 95, 30)).toBe(true);
    expect(painted(patches, 60, 70)).toBe(false);
  });

  it('fills a hand-drawn twin: wobbly, a little off and of another size', () => {
    const patches = run(circles(120, 80, [{ x: 95, y: 30, r: 15 }, { x: 28, y: 33, r: 13, wobble: 2 }]), 95, 30, sym('horizontal'));
    expect(painted(patches, 95, 30)).toBe(true);
    expect(painted(patches, 28, 33)).toBe(true);
    expect(painted(patches, 60, 70)).toBe(false);
  });

  it('finds the twin when the tap\'s own image falls on its outline', () => {
    // (81, 30) is inside the right circle; its image (38, 30) is on the smaller one's line.
    const patches = run(circles(120, 80, [{ x: 95, y: 30, r: 16 }, { x: 25, y: 30, r: 13 }]), 81, 30, sym('horizontal'));
    expect(painted(patches, 25, 30)).toBe(true);
  });

  it('fills tilted and turned copies', () => {
    const s = sym('kaleidoscope', { slices: 5, angle: 20 });
    const copies = symmetryTransforms(s, 160, 160).map(t => applyTransform(t, 130, 95));
    const patches = run(circles(160, 160, copies.map(p => ({ ...p, r: 9 }))), 130, 95, s);
    for (const p of copies) expect(painted(patches, Math.floor(p.x), Math.floor(p.y))).toBe(true);
    expect(painted(patches, 80, 80)).toBe(false);
  });

  it('fills what shows of a copy partly off the page, wherever its twin is tapped, and the other way round', () => {
    // Mirrored about x = 40, the circle about (75, 40) has its twin about (5, 40), cut off at 0.
    const s = sym('horizontal', { centre: { x: 40, y: 40 } });
    const page = () => circles(120, 80, [{ x: 75, y: 40, r: 15 }, { x: 5, y: 40, r: 15 }]);
    for (const [x, y] of [[86, 40], [75, 40], [2, 40]]) {
      const patches = run(page(), x, y, s);
      expect(painted(patches, 75, 40)).toBe(true);
      expect(painted(patches, 2, 40)).toBe(true);
      expect(painted(patches, 60, 75)).toBe(false);
    }
  });

  it('leaves a lone shape alone when the background is tapped', () => {
    const patches = run(circles(120, 80, [{ x: 95, y: 30, r: 15 }]), 25, 30, sym('horizontal'));
    expect(patches).toHaveLength(1);
    expect(painted(patches, 95, 30)).toBe(false);
  });
});

describe('stored symmetry', () => {
  it('is off for projects stored without it and for nonsense', () => {
    for (const stored of [undefined, null, 'four', 7, {}, { mode: 'spiral' }]) {
      expect(normalizeSymmetry(stored, W, H)).toEqual({ mode: 'off', slices: DEFAULT_SLICES, mirrorSlices: true, centre: null, angle: 0, guides: true });
    }
  });

  it('keeps valid settings and bounds the others', () => {
    const s = { mode: 'kaleidoscope', slices: 9, mirrorSlices: false, centre: { x: 12, y: 34 }, angle: -30, guides: false };
    expect(normalizeSymmetry(s, W, H)).toEqual(s);
    expect(normalizeSymmetry({ ...s, slices: 99, centre: { x: -5, y: 1e9 } }, W, H)).toMatchObject({ slices: 16, centre: { x: 0, y: H } });
    expect(normalizeSymmetry({ ...s, slices: NaN, centre: { x: 'a', y: 3 } }, W, H)).toMatchObject({ slices: DEFAULT_SLICES, centre: null });
    expect([100, 270, -90, 90, NaN, '5'].map(angle => normalizeSymmetry({ angle }, W, H).angle)).toEqual([-80, -90, -90, 90, 0, 0]);
  });

  it('stores what a crop did, for undo after a reload', async () => {
    const change = { type: 'canvas', width: 4, height: 3, x: -2, y: -5, fill: 'transparent' };
    const symmetry = symmetryChange(sym('four', { centre: { x: 1, y: 2 } }), sym('four', { centre: { x: 0, y: 0 } }));
    const entry = { type: 'crop', beforeLayers: [], afterLayers: [], beforeWidth: 9, beforeHeight: 8, afterWidth: 4, afterHeight: 3, change, symmetry } as any;
    const stored = await serializeHistoryEntry(entry, vi.fn() as any);
    expect(await deserializeHistoryEntry(stored as any, vi.fn() as any)).toMatchObject({ change, symmetry });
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

  it('mirrors a splatter\'s strewn dots on the line too', () => {
    const splatter = { size: 30, spacing: 0.3, pressureSize: false, tip: { shape: 'splatter', aspect: 1, angle: 0, bristles: 12, spread: 0.8 } } as any;
    expect(dabsOf(sym('horizontal'), splatter, [[100, 50]]).dabs).toHaveLength(2);
  });

  it('lays a dab on a tilted line once', () => {
    const round = { size: 10, spacing: 0.3, pressureSize: false };
    expect(dabsOf(sym('horizontal', { angle: 30 }), round, [[100 + 20 * Math.sin(Math.PI / 6), 50 - 20 * Math.cos(Math.PI / 6)]]).dabs).toHaveLength(1);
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

describe('the boxes round symmetric shapes', () => {
  it('go on beyond the page, where the undo region ends', () => {
    const at = [{ x: -40, y: 10 }, { x: 20, y: 30 }] as const, copies = symmetryTransforms(sym('horizontal'), W, H);
    expect(symmetricShapeBoxes(copies, ...at, 2)).toEqual([{ x: -43, y: 7, w: 66, h: 26 }, { x: W - 23, y: 7, w: 66, h: 26 }]);
    expect(symmetricShapeRegion(copies, ...at, 2, W, H)).toEqual([{ x: 0, y: 7, w: 23, h: 26 }, { x: W - 23, y: 7, w: 23, h: 26 }]);
    expect(symmetricShapeBoxes(symmetryTransforms(sym('off'), W, H), ...at, 2)).toEqual([{ x: -43, y: 7, w: 66, h: 26 }]);
  });
});

describe('the symmetry centre on the canvas', () => {
  function overlay(settings: SymmetrySettings) {
    const host = {
      s: settings,
      zoom: 2,
      settings() { return this.s; },
      view() { return { ...uprightView(this.zoom, 100, 100), width: 600, height: 400, docWidth: W, docHeight: H }; },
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

  it('keeps the centre under the pointer through a pan and zoom mid-drag', () => {
    const { o, host } = overlay(sym('four'));
    let pan = 100;
    host.view = () => ({ ...uprightView(host.zoom, pan, 100), width: 600, height: 400, docWidth: W, docHeight: H });
    o.startPlacing();
    o.pointerDown({ x: 180, y: 160 }, false);
    pan = 60; host.zoom = 4;
    o.pointerMove({ x: 180, y: 160 });
    expect(o.settings.centre).toEqual({ x: 30, y: 15 });
  });

  it('slides a tilted line across itself, from a handle at the line\'s end', () => {
    const { o } = overlay(sym('horizontal', { angle: 45 }));
    const [h] = o.handles();
    // Up and to the right from the middle (300, 200) it leaves through the top at x = 400.
    expect(h).toMatchObject({ axis: 'x', y: 86 });
    expect(h.x).toBeCloseTo(400);
    expect(o.cursorAt(h)).toBe('nwse-resize');
    o.pointerDown(h, false);
    o.pointerMove({ x: h.x + 40, y: h.y });
    expect(o.settings.centre!.x).toBeCloseTo(110);
    expect(o.settings.centre!.y).toBeCloseTo(60);
  });

  it('moves by arrow keys until confirmed, or not at all', () => {
    const { o, host } = overlay(sym('four'));
    o.startPlacing();
    o.nudge(-10, 0); o.nudge(0, 1);
    expect(o.settings.centre).toEqual({ x: 90, y: 51 });
    expect(host.setCentre).not.toHaveBeenCalled();
    o.confirm();
    expect(host.setCentre).toHaveBeenLastCalledWith({ x: 90, y: 51 });
    o.startPlacing();
    o.nudge(5, 5);
    o.cancel(true);
    expect(o.settings.centre).toEqual({ x: 90, y: 51 });
    expect(host.setCentre).toHaveBeenCalledTimes(1);
  });

  it('shows hidden guides only while the centre is moved, and still marks the copies', () => {
    const { o } = overlay(sym('four', { guides: false }));
    expect(o.key).toBe('');
    expect(o.handles()).toEqual([]);
    expect(o.copiesOf({ x: 140, y: 120 })).toHaveLength(3);
    o.startPlacing();
    expect(o.key).not.toBe('');
  });
});
