import { describe, expect, it } from 'vitest';
import { Reveal, radiusOf } from '../src/time-lapse/reveal.ts';
import { crop, newPicture, recordingSize, type Picture } from '../src/time-lapse/picture-codec.ts';
import { MAX_POINTS, StrokeTrace, type StrokePath } from '../src/time-lapse/stroke-path.ts';
import { normalizeSymmetry, symmetryTransforms } from '../src/engine/symmetry.ts';
import { finish, pathAlong } from './time-lapse-recording.ts';

/** A white page of which every pixel that `isPainted` turns black with the strokes, all of it in the frame's box. */
function reveal(width: number, height: number, isPainted: (x: number, y: number) => boolean, strokes: StrokePath[], ms = strokes.reduce((sum, stroke) => sum + stroke.ms, 0)) {
  const page = newPicture(width, height), box = { x: 0, y: 0, w: width, h: height };
  page.data.fill(255);
  const from = crop(page, box), to = from.slice();
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i += 4) if (isPainted(x + 0.5, y + 0.5)) to.fill(0, i, i + 3);
  const made = new Reveal(page, { box, from, to }, strokes, ms);
  finish(made.prepare());
  return { page, to, show: (share: number) => finish(made.show(share)) };
}
const level = ({ data, width }: Picture, x: number, y: number) => data[(Math.floor(y) * width + Math.floor(x)) * 4];
const toSegment = (x: number, y: number, [ax, ay]: number[], [bx, by]: number[]) => {
  const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2 || 1)));
  return Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay));
};

describe('a stroke that grows', () => {
  // As the engine lays them: a pixel more than the tip's half, a dab at a tenth of its size at most, and at least half a pixel.
  it.each([[4096, 2], [4096, 3], [4096, 5], [4096, 8], [8192, 2], [8192, 4], [8192, 8], [1080, 1], [1080, 3], [4096, 60], [4096, 200], [4096, 600], [2048, 600]])('comes along its path to the last pixel, none of it before (page of %i, %i px)', (side, size) => {
    const { width } = recordingSize(side, side), scale = width / side, trace = new StrokeTrace(scale, scale), radius = size / 2;
    // In a bow, slower at its end, across a strip of the page.
    const at = (t: number): [number, number] => [side * (0.1 + 0.8 * t), Math.max(400, 1.2 * size) + 0.02 * side * Math.sin(5 * t)], points = Math.ceil(0.8 * side / Math.max(0.5, size / 10));
    for (let i = 0; i <= points; i++) trace.add(...at(i / points), radius + 1, 1000 * (i / points) ** 0.8);
    trace.solid = 100;
    const path = trace.end()!, height = Math.ceil(2 * at(0)[1] * scale), middle = (x: number) => at((x / scale / side - 0.1) / 0.8)[1] * scale;
    // What is painted of a recorded pixel can be a corner of it.
    const isPainted = (x: number, y: number) => {
      let nearest = Infinity;
      for (let along = Math.max(0.1 * width, x - radius * scale - 1); along <= Math.min(0.9 * width, x + radius * scale + 1); along += Math.max(0.5, radius * scale / 40)) nearest = Math.min(nearest, Math.hypot(x - along, y - middle(along)));
      return nearest < radius * scale + 0.7;
    };
    const { page, to, show } = reveal(width, height, isPainted, [path]);
    show(0.5);
    // Half of the time is this far along; the paint of a point reaches no further than its radius. (The time is kept in steps of 4 ms, or 4 px here.)
    const front = (0.1 + 0.8 * 0.5 ** 1.25) * width, reach = radiusOf((radius + 1) * scale, path.apart) + 4;
    let behind = 0, ahead = 0;
    for (let y = 0, i = 0; y < height; y++) {
      for (let x = 0; x < width; x++, i += 4) {
        if (to[i] === 255) continue;
        if (x > front + reach && page.data[i] !== 255) ahead++;
        if (x < front - reach && page.data[i] !== 0) behind++;
      }
    }
    expect({ behind, ahead }).toEqual({ behind: 0, ahead: 0 });
    show(1);
    expect(page.data.every((value, i) => value === to[i])).toBe(true);
  }, 20_000);

  it('has a hard dab there at once and as wide as it is, and a soft one with a soft front', () => {
    const stroke = (solid: number) => reveal(200, 100, (x, y) => toSegment(x, y, [50, 50], [150, 50]) < 20, [pathAlong([[50, 50], [150, 50]], 21, { solid })]);
    const hard = stroke(100), soft = stroke(0);
    hard.show(1e-6);
    for (let y = 0; y < 100; y++) for (let x = 0; x < 50; x++) if (Math.hypot(x + 0.5 - 50, y + 0.5 - 50) < 20) expect(level(hard.page, x, y), `${x}, ${y}`).toBe(0);
    hard.show(0.5);
    soft.show(0.5);
    const between = ({ page }: typeof hard) => Array.from({ length: 200 }, (_, x) => level(page, x, 50)).filter(value => value > 0 && value < 255);
    expect(between(hard)).toEqual([]);
    expect(between(soft).length).toBeGreaterThan(25);
    expect(between(soft)).toEqual(between(soft).sort((a, b) => a - b));
  });

  it('comes at all of its mirror images at once', () => {
    const symmetry = symmetryTransforms(normalizeSymmetry({ mode: 'horizontal' }, 200, 40), 200, 40), path = pathAlong([[10, 20], [90, 20]], 6, { symmetry });
    const { page, show } = reveal(200, 40, (_x, y) => Math.abs(y - 20) < 5, [path]);
    show(0.5);
    const row = Array.from({ length: 200 }, (_, x) => level(page, x, 20));
    expect(row).toEqual([...row].reverse());
    expect([row[20], row[80], row[120], row[180]]).toEqual([0, 255, 255, 0]);
  });

  it('comes after those before it in the frame, over what they share, and what no stroke reaches comes in the rest of the time', () => {
    const first = pathAlong([[10, 20], [190, 20]], 6, { ms: 1000 }), second = pathAlong([[100, 2], [100, 60]], 6, { ms: 500 });
    const isPainted = (x: number, y: number) => Math.abs(y - 20) < 5 || Math.abs(x - 100) < 5 || y > 90;
    const { page, show } = reveal(200, 100, isPainted, [first, second], 1800), looks = (share: number) => {
      show(share / 18);
      return [[50, 20], [150, 20], [100, 20], [100, 40], [20, 95]].map(([x, y]) => level(page, x, y));
    };
    expect(looks(5)).toEqual([0, 255, 255, 255, 255]);
    expect(looks(10)).toEqual([0, 0, 255, 255, 255]);
    expect(looks(12)).toEqual([0, 0, 0, 255, 255]);
    expect(looks(15)).toEqual([0, 0, 0, 0, 255]);
    expect(looks(16.5)).toEqual([0, 0, 0, 0, 128]);
    // And back.
    expect(looks(12)).toEqual([0, 0, 0, 255, 255]);
    expect(looks(0)).toEqual([255, 255, 255, 255, 255]);
    expect(looks(18)).toEqual([0, 0, 0, 0, 0]);
  });

  it('says where the page has changed', () => {
    const { page, show } = reveal(100, 40, (_x, y) => Math.abs(y - 20) < 5, [pathAlong([[0, 20], [100, 20]], 6)]);
    const copy = page.data.slice();
    for (const share of [0.1, 0.13, 0.5, 0.2, 0.9, 1]) {
      const changed = show(share)!;
      for (let y = changed.y; y < changed.y + changed.h; y++) copy.set(page.data.subarray((y * 100 + changed.x) * 4, (y * 100 + changed.x + changed.w) * 4), (y * 100 + changed.x) * 4);
      expect(copy.every((value, i) => value === page.data[i]), `${share}`).toBe(true);
    }
    expect(show(1)).toBeNull();
  });

  it('dissolves in where its path would take minutes to follow, and is thinned out before that', () => {
    const everywhere = (n: number, reach: number): StrokePath => ({ x: new Float32Array(n).fill(200), y: new Float32Array(n).fill(200), reach: new Float32Array(n).fill(reach), time: new Float32Array(n), apart: 1, solid: 0, ms: 100 });
    const { page, show } = reveal(400, 400, () => true, Array(60).fill(everywhere(MAX_POINTS, 30_000)));
    show(0.5);
    expect([level(page, 0, 0), level(page, 399, 200)]).toEqual([128, 128]);
    // Every other point does as well for a stroke that is just too much.
    const path = pathAlong([[60, 200], [340, 200]], 160, { step: 1 }), images = Array(8).fill({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });
    const long = { ...path, x: new Float32Array(2000).map((_, i) => 60 + i * 280 / 1999), y: new Float32Array(2000).fill(200), reach: new Float32Array(2000).fill(60), time: new Float32Array(2000).map((_, i) => i), symmetry: images };
    const { page: other, show: showOther } = reveal(400, 400, (x, y) => toSegment(x, y, [60, 200], [340, 200]) < 60, [long]);
    showOther(0.5);
    expect([level(other, 100, 200), level(other, 330, 200)]).toEqual([0, 255]);
  });
});

describe('StrokeTrace', () => {
  it('keeps the first and the last dab, and those between that are far enough apart or 100 ms later', () => {
    const trace = new StrokeTrace(0.5, 0.5);
    for (const [x, time] of [[0, 1000], [2, 1010], [3.9, 1020], [4.1, 1030], [5, 1040], [5, 1131], [6, 1140]]) trace.add(x, 10, 5, time);
    expect(trace.end()).toEqual({
      x: Float32Array.of(0, 2, 2.5, 3), y: Float32Array.of(5, 5, 5, 5), reach: Float32Array.of(2.5, 2.5, 2.5, 2.5), time: Float32Array.of(0, 32, 132, 140), apart: 1, solid: 0, ms: 140,
    });
  });

  it('keeps every other one once there are too many, up to the very end', () => {
    const trace = new StrokeTrace(1, 1);
    for (let i = 0; i < 40_001; i++) trace.add(i, 0, 1, i / 4);
    // They count two apart.
    const { x, apart, ms, time } = trace.end()!, gaps = x.slice(1, -1).map((value, i) => value - x[i]);
    expect([apart, new Set(gaps), x[0], x[x.length - 1], ms, time[time.length - 1]]).toEqual([4, new Set([8]), 0, 40_000, 4000, 10_000]);
    expect(x.length).toBeLessThanOrEqual(MAX_POINTS);
  });

  it('gives a single dab its least time, and none nothing', () => {
    const trace = new StrokeTrace(1, 1);
    expect(trace.end()).toBeNull();
    trace.add(3, 4, 5, 77);
    trace.solid = 180;
    expect(trace.end()).toMatchObject({ x: Float32Array.of(3), time: Float32Array.of(0), ms: 60, solid: 100 });
  });

  it('has the images of symmetry in recorded pixels, though its sides are scaled a little apart', () => {
    const symmetry = symmetryTransforms(normalizeSymmetry({ mode: 'kaleidoscope', slices: 5, mirrorSlices: true, centre: { x: 700, y: 400 } }, 3001, 1999), 3001, 1999);
    const size = recordingSize(3001, 1999), sx = size.width / 3001, sy = size.height / 1999, trace = new StrokeTrace(sx, sy);
    trace.add(1000, 500, 3, 0);
    const images = trace.end(symmetry)!.symmetry!;
    expect(images).toHaveLength(10);
    images.forEach(({ a, b, c, d, e, f }, i) => {
      const m = symmetry[i], x = 1000, y = 500;
      expect(a * x * sx + c * y * sy + e).toBeCloseTo((m.a * x + m.c * y + m.e) * sx, 6);
      expect(b * x * sx + d * y * sy + f).toBeCloseTo((m.b * x + m.d * y + m.f) * sy, 6);
    });
    expect(trace.end([symmetry[0]])!.symmetry).toBeUndefined();
  });
});
