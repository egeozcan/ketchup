import { describe, expect, it, vi } from 'vitest';
import { Bend, BendField, FIELD_TILE_BYTES, LIQUIFY_WAYS, bentPixels, fieldBytes, fieldChanges, type BendBrush, type LiquifyWay, type Originals } from '../src/engine/liquify.ts';
import { NO_SYMMETRY, symmetryTransforms, type SymmetrySettings } from '../src/engine/symmetry.ts';

type Point = [number, number];
type Picture = (x: number, y: number) => number[];

const CLEAR = [0, 0, 0, 0], BLACK = [0, 0, 0, 255], WHITE = [255, 255, 255, 255];
/** Edges and lines of all kinds, with see-through places. */
const busy: Picture = (x, y) => (
  x % 40 < 3 ? BLACK : (x + y) % 90 < 30 ? [220, 30, 40, 255] : y % 50 < 20 ? [20, 90, 200, 128] : (x * 7 + y * 13) % 11 ? WHITE : CLEAR);

const word = ([r, g, b, a]: number[]) => (a << 24 | b << 16 | g << 8 | r) >>> 0;

function originalsOf(width: number, height: number, at: Picture): Originals {
  const cols = Math.ceil(width / 256), tiles = new Map<number, Uint32Array>();
  return {
    words(col, row) {
      const there = tiles.get(row * cols + col);
      if (there) return there;
      const w = Math.min(256, width - col * 256), h = Math.min(256, height - row * 256);
      const tile = Uint32Array.from({ length: w * h }, (_, i) => word(at(col * 256 + i % w, row * 256 + Math.floor(i / w))));
      tiles.set(row * cols + col, tile);
      return tile;
    },
  };
}

/** All of the page as a field has it, a word for each pixel. */
function pageOf(field: BendField, at: Picture): Uint32Array {
  const { width, height } = field, originals = originalsOf(width, height, at), out = new Uint32Array(width * height);
  for (let y = 0; y < height; y += 256) {
    for (let x = 0; x < width; x += 256) {
      const w = Math.min(256, width - x), h = Math.min(256, height - y);
      const words = new Uint32Array(bentPixels(field, originals, { x, y, w, h }).data.buffer);
      for (let row = 0; row < h; row++) out.set(words.subarray(row * w, (row + 1) * w), (y + row) * width + x);
    }
  }
  return out;
}

const pictureOf = (width: number, height: number, at: Picture) => pageOf(BendField.none(width, height), at);

interface Press extends Partial<Omit<BendBrush, 'symmetry'>> {
  symmetry?: Partial<SymmetrySettings>;
  /** Milliseconds for which it is held at each point. */
  hold?: number;
  pressure?: number;
  /** How it is laid, all at once after each point if this isn't given. */
  lay?: (bend: Bend) => void;
}

function press(field: BendField, points: Point[], { way = 'push', size = 100, strength = 1, symmetry, hold = 0, pressure = 1, lay = bend => bend.lay() }: Press = {}) {
  const transforms = symmetryTransforms({ ...NO_SYMMETRY, ...symmetry }, field.width, field.height);
  const [[x, y]] = points, bend = new Bend(field, { way, size, strength, symmetry: transforms }, { x, y, pressure });
  points.forEach(([px, py], i) => {
    if (i) bend.moveTo({ x: px, y: py, pressure });
    lay(bend);
    for (let ms = 0; ms < hold; ms += 16) {
      bend.pass(16);
      lay(bend);
    }
  });
  return bend.finish();
}

/** Where the pixel at (x, y) lies off, between nodes as well, from the definition. */
function offset(field: BendField, x: number, y: number): Point {
  const at = (col: number, row: number, axis: number) => field.tiles[(row >> 6) * field.cols + (col >> 6)]?.[((row & 63) * 64 + (col & 63)) * 2 + axis] ?? 0;
  const u = x / 4, v = y / 4, col = Math.floor(u), row = Math.floor(v), fx = u - col, fy = v - row;
  return [0, 1].map(axis => (at(col, row, axis) * (1 - fx) + at(col + 1, row, axis) * fx) * (1 - fy)
    + (at(col, row + 1, axis) * (1 - fx) + at(col + 1, row + 1, axis) * fx) * fy) as Point;
}

const farthest = (field: BendField) => Math.max(...field.tiles.flatMap(tile => {
  let most = 0;
  for (let i = 0; tile && i < tile.length; i += 2) most = Math.max(most, Math.hypot(tile[i], tile[i + 1]));
  return most;
}));

/** The least share of its area that a cell between four nodes keeps. */
function leastArea(field: BendField): number {
  let least = Infinity;
  for (let y = 0; y + 4 <= field.height; y += 4) {
    for (let x = 0; x + 4 <= field.width; x += 4) {
      const [a, b, c, d] = ([[x, y], [x + 4, y], [x + 4, y + 4], [x, y + 4]] as Point[]).map(([px, py]) => {
        const [dx, dy] = offset(field, px, py);
        return [px + dx, py + dy];
      });
      const cross = (p: number[], q: number[], r: number[]) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
      least = Math.min(least, (cross(a, b, c) + cross(a, c, d)) / 32);
    }
  }
  return least;
}

/** Numbers that are the same each time. */
function random(seed: number) {
  let n = seed;
  return () => {
    n = (n * 1664525 + 1013904223) % 4294967296;
    return n / 4294967296;
  };
}

describe('bending', () => {
  it('takes pixels along with a push, most in the middle and none at the edge', () => {
    const field = press(BendField.none(400, 200), [[100, 100], [130, 100]], { size: 200 });
    // At the end of the push its middle has come from where that began, or nearly so.
    expect(offset(field, 130, 100)[0]).toBeLessThan(-25);
    expect(offset(field, 130, 100)[0]).toBeGreaterThan(-31);
    expect(offset(field, 130, 100)[1]).toBeCloseTo(0, 5);
    expect(offset(field, 260, 100)).toEqual([0, 0]);
    const dot: Picture = (x, y) => (Math.hypot(x - 100, y - 100) < 6 ? BLACK : WHITE), page = pageOf(field, dot);
    expect(page[100 * 400 + 128]).toBe(word(BLACK));
    expect(page[100 * 400 + 100]).toBe(word(WHITE));
  });

  it('turns to the right and to the left, draws in and pushes out', () => {
    const held = (way: LiquifyWay) => offset(press(BendField.none(400, 400), [[200, 200]], { way, size: 300, hold: 480 }), 260, 200);
    // What is right of the middle has come from above it as things turn clockwise, and from below as they turn the other way.
    const [rightX, rightY] = held('twirl-right'), [leftX, leftY] = held('twirl-left');
    expect(rightY).toBeLessThan(-20);
    expect(leftY).toBeGreaterThan(20);
    expect(rightX).toBeCloseTo(leftX, 5);
    expect(rightY).toBeCloseTo(-leftY, 5);
    // It has come from farther out, or from farther in.
    expect(held('pinch')[0]).toBeGreaterThan(8);
    expect(held('bloat')[0]).toBeLessThan(-8);
    expect(held('pinch')[1]).toBeCloseTo(0, 5);
  });

  it('turns by 90 degrees in a second at full strength, in the very middle', () => {
    const [dx, dy] = offset(press(BendField.none(1200, 1200), [[600, 600]], { way: 'twirl-right', size: 1000, hold: 1000 }), 604, 600);
    // (62 or 63 steps of 16 ms.)
    expect(Math.atan2(4 + dx, -dy) * 180 / Math.PI).toBeCloseTo(0, -1);
    expect(Math.hypot(4 + dx, dy)).toBeCloseTo(4, 1);
  });

  it('does less where it is weaker or pressed less', () => {
    const at = (more: Press) => Math.abs(offset(press(BendField.none(400, 200), [[100, 100], [130, 100]], { size: 200, ...more }), 130, 100)[0]);
    expect(at({ strength: 0.5 })).toBeLessThan(at({}) * 0.6);
    expect(at({ pressure: 0.5 })).toBeCloseTo(at({ strength: 0.5 }), 5);
    expect(at({ pressure: 0 })).toBe(0);
  });

  it('counts a frame for 50 ms at most, and does nothing by time alone with a push', () => {
    const once = (ms: number, way: LiquifyWay = 'bloat') => {
      const bend = new Bend(BendField.none(200, 200), { way, size: 100, strength: 1, symmetry: symmetryTransforms(NO_SYMMETRY, 200, 200) }, { x: 100, y: 100, pressure: 1 });
      bend.pass(ms);
      bend.lay();
      return { field: bend.finish(), bend };
    };
    expect(offset(once(5000).field, 120, 100)).toEqual(offset(once(50).field, 120, 100));
    expect(offset(once(20).field, 120, 100)[0]).toBeGreaterThan(offset(once(50).field, 120, 100)[0]);
    expect(once(50, 'push').field.isFlat).toBe(true);
    expect(once(50, 'push').bend.hasWorked).toBe(false);
    expect(once(50).bend.hasWorked).toBe(true);
  });

  it('leaves no gaps where a small brush is moved fast for its size', () => {
    // 400 px in one frame, with a radius of 20.
    const bend = new Bend(BendField.none(600, 100), { way: 'bloat', size: 40, strength: 1, symmetry: symmetryTransforms(NO_SYMMETRY, 600, 100) }, { x: 100, y: 50, pressure: 1 });
    bend.moveTo({ x: 500, y: 50, pressure: 1 });
    bend.pass(50);
    bend.lay();
    for (let x = 110; x <= 500; x += 10) expect(Math.abs(offset(bend.field, x, 58)[1])).toBeGreaterThan(0.005);
  });

  it('leaves at most a tenth of a push of 0.6 of the radius once that goes the same way back', () => {
    const there: Point[] = [[200, 200], [260, 200]];
    const field = press(press(BendField.none(500, 400), there, { size: 200 }), [...there].reverse(), { size: 200 });
    expect(farthest(field)).toBeLessThan(6);
  });

  it('is as sharp after 200 pushes to and fro as after one', () => {
    const edge: Picture = x => (x < 200 ? BLACK : WHITE);
    const way: Point[] = Array.from({ length: 201 }, (_, i) => [200 + i % 2 * 12, 100]);
    /** How many pixels of a row are neither black nor white. */
    const blurred = (points: Point[]) => {
      const page = pageOf(press(BendField.none(400, 200), points, { size: 120, strength: 0.6 }), edge);
      return [...page.subarray(100 * 400, 101 * 400)].filter(pixel => pixel !== word(BLACK) && pixel !== word(WHITE)).length;
    };
    expect(blurred(way.slice(0, 2))).toBeLessThanOrEqual(2);
    // (Made of what each push left, it would be some 15.)
    expect(blurred(way)).toBeLessThanOrEqual(3);
  });

  it('restores the very bytes there were, and what is under the brush alone', () => {
    const bent = press(press(BendField.none(300, 300), [[90, 90], [130, 130], [90, 150]], { size: 120 }), [[210, 220]], { way: 'twirl-left', size: 100, hold: 300 });
    expect(pageOf(bent, busy)).not.toEqual(pictureOf(300, 300, busy));
    const part = press(bent, [[210, 220], [215, 220]], { way: 'restore', size: 300, hold: 1500 });
    expect(offset(part, 210, 236)).toEqual([0, 0]);
    expect(Math.hypot(...offset(part, 100, 90))).toBeGreaterThan(5);
    const all = press(bent, [[150, 150], [100, 100], [200, 210], [100, 160], [150, 150]], { way: 'restore', size: 500, hold: 2000 });
    expect(all.isFlat).toBe(true);
    expect(pageOf(all, busy)).toEqual(pictureOf(300, 300, busy));
  });

  it('has nothing to restore where nothing is bent', () => {
    expect(press(BendField.none(300, 300), [[150, 150]], { way: 'restore', size: 200, hold: 100 }).isFlat).toBe(true);
  });

  it('keeps small steps in mind, so that a weak press does add up, and calls less than 1/64 px nothing in the end', () => {
    const weak = press(BendField.none(200, 200), [[100, 100]], { way: 'bloat', size: 60, strength: 0.01, hold: 1600 });
    expect(farthest(weak)).toBeGreaterThan(1 / 64);
    expect(press(BendField.none(200, 200), [[100, 100]], { way: 'bloat', size: 60, strength: 0.01, hold: 16 }).isFlat).toBe(true);
    for (const tile of weak.tiles) {
      for (let i = 0; tile && i < tile.length; i += 2) if (tile[i] || tile[i + 1]) expect(Math.max(Math.abs(tile[i]), Math.abs(tile[i + 1]))).toBeGreaterThanOrEqual(1 / 64);
    }
  });

  it('comes out the same however often it has to stop on the way', () => {
    const points: Point[] = [[100, 100], [220, 140], [300, 60]];
    const slowly = (bend: Bend) => { while (bend.lay(0)); };
    for (const way of ['push', 'pinch'] as const) {
      const brush: Press = { way, size: 160, hold: 32, symmetry: { mode: 'kaleidoscope', slices: 5 } };
      const [a, b] = [press(BendField.none(400, 300), points, brush), press(BendField.none(400, 300), points, { ...brush, lay: slowly })];
      expect(b.tiles).toEqual(a.tiles);
    }
  });

  it('stops after the copy at which its time is up', () => {
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now++);
    const bend = new Bend(BendField.none(400, 400), { way: 'push', size: 300, strength: 1, symmetry: symmetryTransforms({ ...NO_SYMMETRY, mode: 'kaleidoscope', slices: 16 }, 400, 400) }, { x: 200, y: 200, pressure: 1 });
    bend.moveTo({ x: 205, y: 200, pressure: 1 });
    let frames = 1;
    while (bend.lay(4)) frames++;
    // 32 copies, and the tiles that they touch, a few of them to a frame.
    expect(frames).toBeGreaterThan(8);
    expect(bend.takeTouched().length).toBeGreaterThan(0);
  });
});

describe('a step', () => {
  it('never folds, with any number of copies, wherever they lie', () => {
    const next = random(7), width = 240, height = 200;
    for (let i = 0; i < 60; i++) {
      const slices = 3 + Math.floor(next() * 14), radius = 20 + next() * 80;
      const symmetry = i % 4 ? { mode: 'kaleidoscope' as const, slices, mirrorSlices: next() < 0.7 } : { mode: 'four' as const };
      const near = i % 3 ? 0.2 : 1, x = width / 2 + (next() - 0.5) * width * near, y = height / 2 + (next() - 0.5) * height * near;
      const way = LIQUIFY_WAYS[i % 5], angle = next() * 2 * Math.PI, far = radius / 16 * 0.999;
      const points: Point[] = way === 'push' ? [[x, y], [x + Math.cos(angle) * far, y + Math.sin(angle) * far]] : [[x, y]];
      const lay = (bend: Bend) => {
        bend.pass(50);
        bend.lay();
      };
      expect(leastArea(press(BendField.none(width, height), points, { way, size: radius * 2, symmetry, lay }))).toBeGreaterThan(0.6);
    }
  });

  it.each([
    ['a mirror', { mode: 'horizontal' }, (x: number, y: number) => [400 - x, y]],
    ['up and down', { mode: 'vertical' }, (x: number, y: number) => [x, 320 - y]],
    ['a kaleidoscope', { mode: 'kaleidoscope', slices: 4 }, (x: number, y: number) => [200 - (y - 160), 160 + (x - 200)]],
  ] as [string, Partial<SymmetrySettings>, (x: number, y: number) => Point][])('leaves both sides of %s alike after 100 strokes across the middle', (_, symmetry, image) => {
    const next = random(3);
    let field = BendField.none(400, 320);
    for (let i = 0; i < 100; i++) {
      const at = (): Point => [200 + (next() - 0.5) * 160, 160 + (next() - 0.5) * 160];
      field = press(field, [at(), at()], { way: LIQUIFY_WAYS[i % 6], size: 90 + next() * 60, strength: 0.6, symmetry, hold: 32 });
    }
    const turned = (dx: number, dy: number): Point => {
      const [x0, y0] = image(0, 0), [x1, y1] = image(dx, dy);
      return [x1 - x0, y1 - y0];
    };
    expect(farthest(field)).toBeGreaterThan(20);
    for (let y = 60; y <= 260; y += 12) {
      for (let x = 100; x <= 300; x += 12) {
        const here = turned(...offset(field, x, y)), there = offset(field, ...image(x, y));
        expect(Math.hypot(here[0] - there[0], here[1] - there[1])).toBeLessThan(0.01);
      }
    }
  });
});

/** What `bentPixels` has to give, straight from the plan: up to 4 samples a side for a cell that is stretched, each mixed of four pixels by their alpha. */
function reference(field: BendField, at: Picture, x: number, y: number): number[] {
  const { width, height } = field, left = x - x % 4, top = y - y % 4;
  const moved = (px: number, py: number) => {
    const [dx, dy] = offset(field, px, py);
    return [px + dx, py + dy];
  };
  const corners = [moved(left, top), moved(left + 4, top), moved(left, top + 4), moved(left + 4, top + 4)];
  const long = (i: number, j: number) => Math.hypot(corners[i][0] - corners[j][0], corners[i][1] - corners[j][1]) / 4;
  const samples = (n: number) => (n <= 1.25 ? 1 : Math.min(4, Math.ceil(n)));
  const across = samples(Math.max(long(0, 1), long(2, 3))), down = samples(Math.max(long(0, 2), long(1, 3)));
  const sums = [0, 0, 0, 0];
  for (let i = 0; i < across * down; i++) {
    const px = x + (i % across + 0.5) / across, py = y + (Math.floor(i / across) + 0.5) / down, [mx, my] = moved(px, py);
    const u = Math.max(0, Math.min(width - 1, mx - 0.5)), v = Math.max(0, Math.min(height - 1, my - 0.5));
    for (const [cx, cy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const sx = Math.floor(u) + cx, sy = Math.floor(v) + cy, share = (cx ? u % 1 : 1 - u % 1) * (cy ? v % 1 : 1 - v % 1);
      if (!share) continue;
      const [r, g, b, a] = at(sx, sy);
      sums[0] += r * a * share;
      sums[1] += g * a * share;
      sums[2] += b * a * share;
      sums[3] += a * share;
    }
  }
  const alpha = sums[3] / (across * down);
  return Math.round(alpha) === 0 ? CLEAR : [...sums.slice(0, 3).map(sum => sum / sums[3]), alpha];
}

describe('the pixels of what is bent', () => {
  const bent = press(press(BendField.none(560, 300), [[240, 100], [270, 160], [250, 40]], { size: 140 }), [[500, 280]], { way: 'twirl-right', size: 200, hold: 500 });

  it('are what they are said to be, across tiles and at the page\'s edges', () => {
    const page = pageOf(bent, busy), bytes = new Uint8ClampedArray(page.buffer);
    let compared = 0;
    for (let y = 0; y < 300; y += 3) {
      for (let x = y % 5; x < 560; x += 5) {
        const expected = reference(bent, busy, x, y), k = (y * 560 + x) * 4;
        for (let c = 0; c < 4; c++) if (Math.abs(bytes[k + c] - expected[c]) > 0.51) expect([x, y, ...bytes.subarray(k, k + 4)]).toEqual([x, y, ...expected]);
        compared++;
      }
    }
    expect(compared).toBeGreaterThan(10000);
  });

  it('are the same in any part', () => {
    const originals = originalsOf(560, 300, busy), page = pageOf(bent, busy), next = random(11);
    for (let i = 0; i < 40; i++) {
      const col = Math.floor(next() * 3), row = Math.floor(next() * 2), w = Math.min(256, 560 - col * 256), h = Math.min(256, 300 - row * 256);
      const x = Math.floor(next() * w), y = Math.floor(next() * h), part = { x: col * 256 + x, y: row * 256 + y, w: 1 + Math.floor(next() * (w - x - 1)), h: 1 + Math.floor(next() * (h - y - 1)) };
      const words = new Uint32Array(bentPixels(bent, originals, part).data.buffer);
      for (let k = 0; k < words.length; k += 7) expect(words[k]).toBe(page[(part.y + Math.floor(k / part.w)) * 560 + part.x + k % part.w]);
    }
  });

  it('are the original\'s bytes wherever nothing is moved', () => {
    const page = pageOf(bent, busy), before = pictureOf(560, 300, busy);
    let same = 0;
    for (let y = 0; y < 300; y++) {
      for (let x = 0; x < 560; x++) {
        const left = x - x % 4, top = y - y % 4;
        if ([[0, 0], [4, 0], [0, 4], [4, 4]].some(([cx, cy]) => offset(bent, left + cx, top + cy).some(n => n))) continue;
        expect(page[y * 560 + x]).toBe(before[y * 560 + x]);
        same++;
      }
    }
    expect(same).toBeGreaterThan(50000);
  });

  it('keep lines whole where they are squeezed', () => {
    // Lines of a pixel, 6 apart, drawn in to a third of that.
    const lines: Picture = x => (x % 6 === 0 ? BLACK : WHITE);
    let field = BendField.none(400, 400);
    field = press(field, [[200, 200]], { way: 'pinch', size: 360, hold: 1400 });
    const page = new Uint8ClampedArray(pageOf(field, lines).buffer);
    // Down a column near the middle the grey changes slowly: with one sample a pixel it jumps from black to white and back.
    let most = 0;
    for (let y = 185; y < 215; y++) {
      for (let x = 190; x < 210; x++) most = Math.max(most, Math.abs(page[(y * 400 + x) * 4] - page[((y + 1) * 400 + x) * 4]));
    }
    expect(most).toBeLessThan(90);
  });

  it('go on at the page\'s edge as they are there', () => {
    const inward = press(BendField.none(200, 200), [[0, 100], [60, 100]], { size: 160 });
    const page = pageOf(inward, x => (x < 1 ? [200, 0, 0, 255] : WHITE));
    // What was pushed in from the edge is the outermost pixels, over and over, and no gap.
    expect(page[100 * 200]).toBe(word([200, 0, 0, 255]));
    expect(page[100 * 200 + 40]).toBe(word([200, 0, 0, 255]));
    expect(page.every(pixel => pixel >>> 24 === 255)).toBe(true);
  });
});

describe('fields', () => {
  it('share what a press leaves alone, and say where they differ', () => {
    const none = BendField.none(2000, 1200), one = press(none, [[300, 300], [320, 300]], { size: 100 }), two = press(one, [[1500, 900], [1500, 930]], { size: 100 });
    expect(two.tiles.filter((tile, i) => tile && tile === one.tiles[i]).length).toBe(one.tiles.filter(tile => tile).length);
    expect(none.isFlat).toBe(true);
    expect(fieldBytes([none])).toBe(0);
    expect(fieldBytes([none, one, two])).toBe(two.tiles.filter(tile => tile).length * FIELD_TILE_BYTES);
    expect(fieldChanges(one, one)).toEqual([]);
    const within = (rects: { x: number; y: number; w: number; h: number }[], x: number, y: number) => rects.some(r => x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h);
    for (const [from, to, other] of [[one, two, [300, 300]], [two, one, [300, 300]], [none, one, [1500, 900]], [one, none, [1500, 900]]] as const) {
      const changes = fieldChanges(from, to), [a, b] = [pageOf(from, busy), pageOf(to, busy)];
      expect(within(changes, other[0], other[1])).toBe(false);
      a.forEach((pixel, i) => { if (pixel !== b[i] && !within(changes, i % 2000, Math.floor(i / 2000))) expect(i).toBe(-1); });
    }
  });

  it('leave the one a press began with as it was', () => {
    const one = press(BendField.none(600, 600), [[250, 250], [280, 280]], { size: 120 }), copies = one.tiles.map(tile => tile?.slice() ?? null);
    const two = press(one, [[260, 260], [200, 200], [300, 260]], { size: 160 });
    expect(one.tiles).toEqual(copies);
    expect(two.tiles).not.toEqual(copies);
  });

  it('say where a press has changed pixels, no more than once', () => {
    const none = BendField.none(600, 600), bend = new Bend(none, { way: 'push', size: 100, strength: 1, symmetry: symmetryTransforms(NO_SYMMETRY, 600, 600) }, { x: 300, y: 300, pressure: 1 });
    bend.moveTo({ x: 340, y: 300, pressure: 1 });
    bend.lay();
    const touched = bend.takeTouched(), after = pageOf(bend.field, busy), before = pictureOf(600, 600, busy);
    after.forEach((pixel, i) => {
      const x = i % 600, y = Math.floor(i / 600);
      if (pixel !== before[i]) expect(touched.some(r => x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h)).toBe(true);
    });
    expect(bend.takeTouched()).toEqual([]);
  });
});
