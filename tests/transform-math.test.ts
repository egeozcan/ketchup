import { describe, expect, it } from 'vitest';
import { boundsUnder, sourceUnder, warpBeyond, type Affine } from '../src/transform/transform-math.ts';
import type { Point } from '../src/types.ts';

// Where rectangles go by a matrix or a warp, and where from.

const turned = (degrees: number, e = 0, f = 0): Affine => {
  const [cos, sin] = [Math.cos(degrees * Math.PI / 180), Math.sin(degrees * Math.PI / 180)];
  return { a: cos, b: sin, c: -sin, d: cos, e, f };
};
const map = ({ a, b, c, d, e, f }: Affine, x: number, y: number) => ({ x: a * x + c * y + e, y: b * x + d * y + f });

describe('where a rectangle comes to lie by a matrix', () => {
  it('is whole pixels, none more for what a computer makes of a quarter turn', () => {
    expect(boundsUnder({ a: 1, b: 0, c: 0, d: 1, e: 5, f: -3 }, { x: 2, y: 3, w: 10, h: 20 })).toEqual({ x: 7, y: 0, w: 10, h: 20 });
    expect(boundsUnder({ a: 0.5, b: 0, c: 0, d: 0.5, e: 0, f: 0 }, { x: 1, y: 2, w: 3, h: 3 })).toEqual({ x: 0, y: 1, w: 2, h: 2 });
    expect(boundsUnder(turned(90, 100, 0), { x: 10, y: 20, w: 30, h: 40 })).toEqual({ x: 40, y: 10, w: 40, h: 30 });
    // Something is left of one that is scaled to nothing.
    expect(boundsUnder({ a: 0, b: 0, c: 0, d: 1, e: 5, f: 0 }, { x: 2, y: 3, w: 10, h: 20 })).toEqual({ x: 5, y: 3, w: 1, h: 20 });
  });
});

describe('what of an image shows in a rectangle', () => {
  it('has every point in it that goes there, with room for smoothing', () => {
    const rect = { x: 40, y: 30, w: 25, h: 15 };
    for (const matrix of [turned(23, 9, -4), { a: 2, b: 0.3, c: -0.2, d: 0.5, e: 7, f: 8 }, { a: -1, b: 0, c: 0.4, d: 1, e: 90, f: 0 }]) {
      const from = sourceUnder(matrix, rect)!;
      let within = 0;
      for (let x = -200; x < 200; x += 3) for (let y = -200; y < 200; y += 3) {
        const to = map(matrix, x, y);
        if (to.x < rect.x || to.y < rect.y || to.x > rect.x + rect.w || to.y > rect.y + rect.h) continue;
        within++;
        expect(x >= from.x + 2 && y >= from.y + 2 && x <= from.x + from.w - 2 && y <= from.y + from.h - 2).toBe(true);
      }
      expect(within).toBeGreaterThan(5);
    }
  });

  it('is nothing where nothing is left of the image', () => {
    expect(sourceUnder({ a: 0, b: 0, c: 0, d: 1, e: 5, f: 0 }, { x: 0, y: 0, w: 9, h: 9 })).toBeNull();
    expect(sourceUnder({ a: 1, b: 1, c: 1, d: 1, e: 5, f: 0 }, { x: 0, y: 0, w: 9, h: 9 })).toBeNull();
  });
});

describe('a warp that goes on beyond its box', () => {
  type Quad = [Point, Point, Point, Point];
  const box = { x: 100, y: 50, w: 40, h: 20 }, wide = { x: 60, y: 0, w: 200, h: 130 };
  const quad = (...p: number[]): Quad => [0, 2, 4, 6].map(i => ({ x: p[i], y: p[i + 1] })) as Quad;
  /** The bilinear map that takes a rectangle's corners to a quad's. */
  const at = ({ x, y, w, h }: typeof box, [a, b, c, d]: Quad, px: number, py: number) => {
    const u = (px - x) / w, v = (py - y) / h, mix = (k: 'x' | 'y') => (a[k] * (1 - u) + b[k] * u) * (1 - v) + (d[k] * (1 - u) + c[k] * u) * v;
    return { x: mix('x'), y: mix('y') };
  };

  it('is the same map on a larger rectangle', () => {
    // A box that was only moved, one turned over, and one that is a little askew.
    for (const dst of [quad(110, 45, 150, 45, 150, 65, 110, 65), quad(150, 45, 110, 45, 110, 65, 150, 65), quad(100, 50, 142, 49, 143, 72, 99, 71)]) {
      const { rect, corners } = warpBeyond(box, dst, wide)!;
      expect(rect).toEqual(wide);
      for (const [x, y] of [[60, 0], [260, 130], [120, 60], [100, 50], [77, 93]]) {
        const own = at(box, dst, x, y), beyond = at(rect, corners, x, y);
        expect([beyond.x, beyond.y].map(n => Math.round(n * 1e6))).toEqual([own.x, own.y].map(n => Math.round(n * 1e6)));
      }
    }
  });

  it('goes only as far as it doesn\'t fold, and has all of the box in it', () => {
    const dst = quad(100, 50, 140, 50, 125, 70, 115, 70), { rect, corners } = warpBeyond(box, dst, wide)!;
    expect([rect.x <= 100, rect.y <= 50, rect.x + rect.w >= 140, rect.y + rect.h >= 70]).toEqual([true, true, true, true]);
    expect(rect.h).toBeLessThan(wide.h);
    // Turned the same way everywhere: at each corner the next is on the same side.
    const turn = corners.map((p, i) => {
      const n = corners[(i + 1) % 4], m = corners[(i + 2) % 4];
      return Math.sign((n.x - p.x) * (m.y - n.y) - (n.y - p.y) * (m.x - n.x));
    });
    expect(new Set(turn)).toEqual(new Set([1]));
  });

  it('is only what lies in the box itself where that folds, and nothing beside it', () => {
    const folded = quad(100, 50, 140, 50, 100, 70, 140, 70);
    expect(warpBeyond(box, folded, wide)!.rect).toEqual(box);
    expect(warpBeyond(box, folded, { x: 0, y: 0, w: 50, h: 50 })).toBeNull();
    expect(warpBeyond(box, folded, { x: 90, y: 55, w: 20, h: 90 })!.rect).toEqual({ x: 100, y: 55, w: 10, h: 15 });
  });
});
