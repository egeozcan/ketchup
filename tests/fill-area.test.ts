import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Mask } from '../src/engine/mask.ts';
import { combine, ellipsePoints, fromImageAt, rasterise, runToEnd, soften } from '../src/engine/mask-ops.ts';
import { symmetryTransforms, type SymmetryMode } from '../src/engine/symmetry.ts';
import { planArea, planFill, normalizeFillTolerance, type FillArea } from '../src/tools/fill.ts';
import { planSymmetricFill } from '../src/tools/symmetric-fill.ts';
import { installPixelCanvas } from './pixel-canvas.ts';

// What a fill takes and how a selection keeps it in: plain pixels in, plain
// pixels out.

const WHITE = [255, 255, 255, 255], BLACK = [0, 0, 0, 255], RED = [255, 0, 0, 255], NONE = [0, 0, 0, 0];

/** Runs a job to its end, counting its slices. */
function finish<T>(job: Generator<void, T>): { value: T; slices: number } {
  let step = job.next(), slices = 1;
  while (!step.done) { step = job.next(); slices++; }
  return { value: step.value, slices };
}

/** A picture as a layer's context, which notes what is read of it. */
function picture(width: number, height: number, colour: (x: number, y: number) => number[]) {
  const image = new ImageData(width, height), reads: number[][] = [];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) image.data.set(colour(x, y), (y * width + x) * 4);
  const read = (x: number, y: number, w: number, h: number) => {
    reads.push([x, y, w, h]);
    const out = new ImageData(w, h);
    for (let row = 0; row < h; row++) out.data.set(image.data.subarray(((y + row) * width + x) * 4, ((y + row) * width + x + w) * 4), row * w * 4);
    return out;
  };
  return { image, reads, source: { width, height, read }, ctx: { canvas: { width, height }, getImageData: read } as unknown as CanvasRenderingContext2D };
}
const drawing = (rows: string[], colours: Record<string, number[]>) => picture(rows[0].length, rows.length, (x, y) => colours[rows[y][x]]);

/** Coverage by rows of digits: 0 is none, 9 is full, others that many tenths. */
const coverage = (rows: string[]) => {
  const w = rows[0].length, h = rows.length;
  const image = new ImageData(w, h);
  rows.forEach((row, y) => [...row].forEach((c, x) => { image.data[(y * w + x) * 4 + 3] = c === '9' ? 255 : Math.round(+c * 25.5); }));
  return fromImageAt(w, h, image, 0, 0);
};

const shown = (area: FillArea | null, width: number, height: number) =>
  area && Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) => (area.contains(x, y) ? '#' : '.')).join(''));

/** The area by the book, one pixel at a time. */
function flood(image: ImageData, sx: number, sy: number, tolerance: number, open: (x: number, y: number) => boolean) {
  const { width, height, data } = image, at = (y: number, x: number) => (y * width + x) * 4;
  const taken = new Set<number>(), todo = [[sx, sy]], from = at(sy, sx);
  while (todo.length) {
    const [x, y] = todo.pop()!;
    if (x < 0 || y < 0 || x >= width || y >= height || taken.has(y * width + x) || !open(x, y)) continue;
    if ([0, 1, 2, 3].some(c => Math.abs(data[at(y, x) + c] - data[from + c]) > tolerance)) continue;
    taken.add(y * width + x);
    todo.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }
  return taken;
}

beforeEach(() => { installPixelCanvas(); });
afterEach(() => { vi.restoreAllMocks(); });

describe('the area round a pixel', () => {
  // Blots of four greys, which hang together in odd ways, past the first
  // neighbourhood that is searched.
  const W = 330, H = 300;
  const grey = (x: number, y: number) => {
    const v = Math.sin(x / 7) + Math.sin(y / 9 + x / 31) + Math.sin((x + y) / 23);
    const g = 60 + 40 * Math.max(0, Math.min(3, Math.floor(v + 1.5)));
    return [g, g, g, 255];
  };
  const oval = rasterise(W, H, ellipsePoints({ x: 20, y: 12, w: 280, h: 270 }), true);

  it.each([
    ['nothing selected', null],
    ['a rectangle', Mask.rect(W, H, { x: 31, y: 7, w: 260, h: 280 })],
    ['an oval', oval],
    ['a soft oval', runToEnd(soften(oval, 12, 'empty'))],
  ])('is what hangs together with it and is like it: %s', (_, barrier) => {
    const { image, source } = picture(W, H, grey);
    for (const [x, y] of [[165, 150], [60, 90], [200, 40], [290, 150]]) for (const tolerance of [0, 45, 255]) {
      const area = finish(planArea(source, x, y, { tolerance, barrier })).value;
      const open = (px: number, py: number) => !barrier || barrier.at(px, py) !== 0;
      if (!open(x, y)) {
        expect(area).toBeNull();
        continue;
      }
      const book = flood(image, x, y, tolerance, open);
      let same = true, left = W, top = H, right = 0, bottom = 0;
      for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
        const inside = book.has(py * W + px);
        same &&= area!.contains(px, py) === inside;
        if (inside) { left = Math.min(left, px); right = Math.max(right, px); top = Math.min(top, py); bottom = Math.max(bottom, py); }
      }
      expect([same, area!.count, area!.bounds]).toEqual([true, book.size, { x: left, y: top, w: right - left + 1, h: bottom - top + 1 }]);
    }
  });

  it('is one of two islands of an empty layer, not both, though all of it is of one colour', () => {
    const { source } = picture(12, 5, () => NONE);
    const barrier = combine(Mask.rect(12, 5, { x: 1, y: 1, w: 3, h: 3 }), Mask.rect(12, 5, { x: 7, y: 0, w: 4, h: 4 }), 'add');
    expect(shown(finish(planArea(source, 2, 2, { tolerance: 32, barrier })).value, 12, 5)).toEqual([
      '............', '.###........', '.###........', '.###........', '............',
    ]);
    expect(finish(planArea(source, 9, 1, { tolerance: 32, barrier })).value!.count).toBe(16);
  });

  it('stops at the outline within many colours, and takes in what is hardly selected', () => {
    const { source } = drawing(['aabba', 'abaab', 'aabba', 'babaa'], { a: WHITE, b: [230, 230, 235, 255] });
    const barrier = coverage(['19000', '99900', '01990', '00199']);
    expect(shown(finish(planArea(source, 0, 0, { tolerance: 40, barrier })).value, 5, 4)).toEqual(['##...', '###..', '.###.', '..###']);
  });

  it('is none off the document, or where nothing is selected', () => {
    const { source, reads } = picture(6, 6, () => WHITE);
    const barrier = coverage(['999000', '900000', '999000', '000000', '000000', '000000']);
    for (const [x, y] of [[-1, 2], [6, 2], [2, 6], [5, 5], [1, 1]]) expect(finish(planArea(source, x, y, { tolerance: 32, barrier })).value).toBeNull();
    expect(finish(planArea(source, 2, 2, { tolerance: 32, barrier: combine(barrier, barrier, 'subtract') })).value).toBeNull();
    expect(reads).toEqual([]);
  });

  it('reads nothing beyond the box of what is selected', () => {
    const { source, reads } = picture(400, 400, () => WHITE);
    const area = finish(planArea(source, 210, 220, { tolerance: 32, barrier: Mask.rect(400, 400, { x: 200, y: 210, w: 30, h: 20 }) })).value!;
    expect(area.bounds).toEqual({ x: 200, y: 210, w: 30, h: 20 });
    expect(reads).toEqual([[200, 210, 30, 20]]);
  });
});

describe('the edit of a fill', () => {
  it.each([false, true])('is just the box of what gets another colour, and leaves the rest of that as it was (alpha kept: %s)', keepAlpha => {
    // Of its area, some have the fill's colour already: whole rows and columns at its sides, and here and there.
    const W = 40, H = 30, red = [255, 0, 0, 255];
    const colour = (x: number, y: number) => {
      if (x === 20 || y === 25) return BLACK;
      if (x < 4 || y < 3 || x > 16 && x < 20 || (x * 7 + y * 5) % 11 < 4) return red;
      return (x + y) % 3 ? [250, 6, 3, 200] : [240, 0, 9, 255];
    };
    const { image, ctx } = picture(W, H, colour);
    const { bounds, count, patch } = finish(planFill(ctx, 1, 1, '#ff0000', 60, keepAlpha)).value!;
    expect([bounds, count]).toEqual([{ x: 0, y: 0, w: 20, h: 25 }, 500]);
    const { x, y, before, after } = patch!, pixel = (from: ImageData, px: number, py: number) => [...from.data.subarray((py * from.width + px) * 4, (py * from.width + px) * 4 + 4)];
    let left = W, top = H, right = 0, bottom = 0;
    for (let py = 0; py < 25; py++) for (let px = 0; px < 20; px++) {
      const was = pixel(image, px, py), is = [255, 0, 0, keepAlpha ? was[3] : 255];
      if (was.join() !== is.join()) { left = Math.min(left, px); right = Math.max(right, px); top = Math.min(top, py); bottom = Math.max(bottom, py); }
    }
    expect([x, y, after.width, after.height]).toEqual([left, top, right - left + 1, bottom - top + 1]);
    expect([before.width, before.height]).toEqual([after.width, after.height]);
    for (let py = 0; py < after.height; py++) for (let px = 0; px < after.width; px++) {
      const was = pixel(image, x + px, y + py);
      if (pixel(before, px, py).join() !== was.join()) throw new Error(`before differs at ${px}, ${py}`);
      if (pixel(after, px, py).join() !== [255, 0, 0, keepAlpha ? was[3] : 255].join()) throw new Error(`after differs at ${px}, ${py}`);
    }
  });

  it('leaves alone what lies in its box and not in its area', () => {
    const { ctx } = drawing(['.....', '.###.', '.#.#.', '.###.', '.....'], { '.': WHITE, '#': BLACK });
    const { patch, count } = finish(planFill(ctx, 0, 0, '#ff0000')).value!, { data, width } = patch!.after;
    const sees = Array.from({ length: 25 }, (_, i) => (data[i * 4 + 1] ? '.' : data[i * 4] ? 'r' : '#')).join('');
    expect([count, width, sees]).toEqual([16, 5, 'rrrrrr###rr#.#rr###rrrrrr']);
  });
});

describe('a fill in a selection', () => {
  const fill = (ctx: CanvasRenderingContext2D, x: number, y: number, limit: Mask | null, { tolerance = 32, keepAlpha = false } = {}) =>
    finish(planFill(ctx, x, y, '#ff0000', tolerance, keepAlpha, limit)).value;

  it('paints in proportion to how much a pixel is selected', () => {
    const { ctx } = picture(5, 1, () => WHITE);
    const { patch } = fill(ctx, 0, 0, coverage(['95310']))!;
    // The last pixel isn't selected, and not in the patch.
    expect([patch!.x, patch!.y, patch!.after.width]).toEqual([0, 0, 4]);
    const rows = [...Array(4).keys()].map(i => [...patch!.after.data.subarray(i * 4, i * 4 + 4)]);
    expect(rows.map(p => [p[0], p[3]])).toEqual(Array(4).fill([255, 255]));
    [0, 127.5, 178.5, 229.5].forEach((g, i) => expect(Math.abs(rows[i][1] - g)).toBeLessThanOrEqual(1));
    // On an empty layer the alpha is the measure.
    const empty = fill(picture(5, 1, () => NONE).ctx, 0, 0, coverage(['95310']))!.patch!;
    expect([...Array(4).keys()].map(i => empty.after.data[i * 4 + 3])).toEqual([255, 128, 77, 26]);
  });

  it('makes no edit of what comes to nothing', () => {
    // Coverage of 1 of 255 moves 254 to 255 by nothing.
    const { ctx } = picture(3, 1, () => [254, 0, 0, 255]);
    const image = new ImageData(3, 1);
    for (let i = 0; i < 3; i++) image.data[i * 4 + 3] = 1;
    const result = fill(ctx, 1, 0, fromImageAt(3, 1, image, 0, 0))!;
    expect(result.count).toBe(3);
    expect(result.patch).toBeNull();
    expect(fill(picture(3, 1, () => RED).ctx, 1, 0, coverage(['999']))!.patch).toBeNull();
  });

  it('is byte for byte what it is without one where all of the area is selected', () => {
    const rows = ['.....#', '..#..#', '#.#..#', '..#...'], colours = { '.': WHITE, '#': BLACK };
    const plain = fill(drawing(rows, colours).ctx, 3, 1, null)!.patch!;
    const limited = fill(drawing(rows, colours).ctx, 3, 1, coverage(['999999', '999999', '999999', '999999']))!.patch!;
    expect(limited).toEqual(plain);
  });

  it('of a page of 4096 × 4096 under a soft outline ends in slices too', () => {
    const S = 4096;
    const ctx = { canvas: { width: S, height: S }, getImageData: (_x: number, _y: number, w: number, h: number) => new ImageData(w, h) } as unknown as CanvasRenderingContext2D;
    const soft = runToEnd(soften(rasterise(S, S, ellipsePoints({ x: 300, y: 300, w: 3400, h: 3400 }), true), 64, 'empty'));
    const plain = finish(planFill(ctx, 2000, 2000, '#ff0000', 32, false, Mask.rect(S, S, soft.bounds!)));
    const limited = finish(planFill(ctx, 2000, 2000, '#ff0000', 32, false, soft));
    expect(limited.value!.patch!.after.width).toBe(soft.bounds!.w);
    // Besides what finding the area takes, one slice at least for each tile along the outline.
    expect(limited.slices - plain.slices).toBeGreaterThan(40);
  });
});

describe('a mirrored fill in a selection', () => {
  const W = 60, H = 24;
  /** Two boxes of black lines on white, each other's mirror image, or only the one on the left. */
  const boxes = (both: boolean) => picture(W, H, (x, y) => {
    const on = (left: number) => x >= left && x < left + 16 && y >= 4 && y < 20 && (x === left || x === left + 15 || y === 4 || y === 19);
    return on(6) || (both && on(38)) ? BLACK : WHITE;
  });
  const run = (ctx: CanvasRenderingContext2D, x: number, y: number, limit: Mask | null, mode: SymmetryMode = 'horizontal') => {
    const settings = { mode, slices: 6, mirrorSlices: true, centre: null, angle: 0, guides: true };
    const patches = finish(planSymmetricFill(ctx, x, y, symmetryTransforms(settings, W, H), '#ff0000', 32, false, limit)).value;
    return (px: number, py: number) => patches.some(p => px >= p.x && py >= p.y && px < p.x + p.after.width && py < p.y + p.after.height
      && p.after.data[((py - p.y) * p.after.width + px - p.x) * 4 + 1] === 0 && p.before.data[((py - p.y) * p.after.width + px - p.x) * 4 + 1] === 255);
  };
  const count = (painted: ReturnType<typeof run>, x0: number, x1: number) => {
    let n = 0;
    for (let y = 0; y < H; y++) for (let x = x0; x < x1; x++) if (painted(x, y)) n++;
    return n;
  };

  it('fills what is selected of the counterpart, however little that is of it', () => {
    // All of the left box is selected, and the last 4 columns of the right one's 14.
    const limit = combine(Mask.rect(W, H, { x: 0, y: 0, w: 30, h: H }), Mask.rect(W, H, { x: 49, y: 0, w: 11, h: H }), 'add');
    const painted = run(boxes(true).ctx, 12, 12, limit);
    expect(count(painted, 0, 30)).toBe(14 * 14);
    expect(count(painted, 30, 49)).toBe(0);
    expect(count(painted, 49, 60)).toBe(4 * 14);
  });

  it('leaves the other side alone where there is no counterpart, however little of it is selected', () => {
    for (const x of [30, 40, 46]) {
      const limit = combine(Mask.rect(W, H, { x: 0, y: 0, w: 28, h: H }), Mask.rect(W, H, { x, y: 0, w: W - x, h: H }), 'add');
      const painted = run(boxes(false).ctx, 12, 12, limit);
      expect([count(painted, 0, 28), count(painted, 28, 60)]).toEqual([14 * 14, 0]);
    }
  });

  it('fills one box where the other isn\'t selected at all', () => {
    const painted = run(boxes(true).ctx, 12, 12, Mask.rect(W, H, { x: 0, y: 0, w: 30, h: H }), 'four');
    expect([count(painted, 0, 30), count(painted, 30, 60)]).toEqual([14 * 14, 0]);
  });
});

it('reads a stored tolerance, and takes the usual one for what makes no sense', () => {
  expect([0, 255, 31.6, -4, 999, NaN, undefined, '12'].map(v => normalizeFillTolerance(v))).toEqual([0, 255, 32, 0, 255, 32, 32, 32]);
  expect(normalizeFillTolerance(NaN, 7)).toBe(7);
});
