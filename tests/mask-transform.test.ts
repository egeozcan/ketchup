import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newLayerMask } from '../src/engine/layer-mask.ts';
import { Mask } from '../src/engine/mask.ts';
import { ellipsePoints, rasterise } from '../src/engine/mask-ops.ts';
import { coverageUnder, maskOfStrength, transformedMask, uniformUnder } from '../src/engine/mask-transform.ts';
import type { Affine } from '../src/transform/transform-math.ts';
import type { LayerMask } from '../src/types.ts';
import type { PixelRect } from '../src/utils/image-diff.ts';
import { covers } from './editor.ts';
import { installPixelCanvas } from './pixel-canvas.ts';

// On contexts that take the nearest pixel, so what goes by a matrix that turns
// by quarters, turns over or doubles comes out exactly.

const W = 600, H = 520;

beforeEach(() => installPixelCanvas({ matrices: true }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const layerMask = (mask: Mask, outside: 0 | 255): LayerMask => ({ mask, outside, enabled: true, linked: true });
const soft = () => {
  const data = new Uint8Array(256 * 256).map((_, i) => (i * 13 + (i >> 8) * 7) % 256);
  return Mask.tiles(W, H, [data, 0, 255, 255, data, 0, 0, 255, data]);
};
const MATRICES: [string, Affine][] = [
  ['turned a quarter', { a: 0, b: 1, c: -1, d: 0, e: 560, f: -20 }],
  ['turned over', { a: -1, b: 0, c: 0, d: 1, e: 590, f: 0 }],
  ['twice as large', { a: 2, b: 0, c: 0, d: 2, e: -300, f: -200 }],
  ['off to a side', { a: 1, b: 0, c: 0, d: 1, e: 480, f: 0 }],
  ['all off the page', { a: 1, b: 0, c: 0, d: 1, e: 5000, f: 0 }],
];
/** What a pixel of the page gets, by going back to where it comes from. */
function expected({ mask, outside }: LayerMask, { a, b, c, d, e, f }: Affine) {
  const from = mask.read(0, 0, W, H), det = a * d - b * c, out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const px = x + 0.5 - e, py = y + 0.5 - f, sx = Math.floor((d * px - c * py) / det), sy = Math.floor((a * py - b * px) / det);
    out[y * W + x] = sx >= 0 && sy >= 0 && sx < W && sy < H ? from[sy * W + sx] : outside;
  }
  return out;
}
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

describe('a mask that goes by a matrix', () => {
  it.each(MATRICES)('is what it was, there, and beyond the page what is outside of it: %s', (_, matrix) => {
    for (const outside of [0, 255] as const) {
      const before = layerMask(soft(), outside), after = transformedMask(before, matrix), all = after.mask.read(0, 0, W, H);
      expect(same(all, expected(before, matrix))).toBe(true);
      expect([after.outside, after.enabled, after.linked]).toEqual([outside, true, true]);
      // Any part of it, as the picture is made of parts, is that of the whole.
      for (const { x, y, w, h } of [{ x: 0, y: 0, w: 512, h: 512 }, { x: 512, y: 0, w: 88, h: 512 }, { x: 131, y: 250, w: 140, h: 20 }, { x: 5, y: 5, w: 1, h: 1 }]) {
        const part = coverageUnder(before, matrix, { x, y, w, h }), whole = after.mask.read(x, y, w, h);
        expect(typeof part === 'number' ? whole.every(v => v === part) : same(part, whole)).toBe(true);
      }
    }
  });

  it('has tiles in which nothing is drawn as one number, which takes no memory', () => {
    const before = layerMask(Mask.rect(W, H, { x: 10, y: 10, w: 50, h: 50 }), 0), after = transformedMask(before, MATRICES[1][1]);
    expect(after.mask.tiles.map(tile => typeof tile)).toEqual(['number', 'number', 'object', ...Array(6).fill('number')]);
    const made = vi.spyOn(document, 'createElement');
    expect(uniformUnder(before, MATRICES[1][1], { x: 0, y: 0, w: 300, h: 300 })).toBe(0);
    expect(uniformUnder(before, MATRICES[4][1], { x: 0, y: 0, w: W, h: H })).toBe(0);
    expect(uniformUnder(layerMask(Mask.rect(W, H, { x: 0, y: 0, w: W, h: H }), 0), MATRICES[1][1], { x: 200, y: 200, w: 50, h: 50 })).toBe(255);
    expect(uniformUnder(before, MATRICES[1][1], { x: 500, y: 0, w: 60, h: 60 })).toBeNull();
    expect(made).not.toHaveBeenCalled();
  });

  it('is only what is outside of it once it is scaled to nothing', () => {
    const flat = { a: 0, b: 0, c: 0, d: 1, e: 9, f: 0 };
    for (const outside of [0, 255] as const) expect(covers(transformedMask(layerMask(soft(), outside), flat).mask)).toBe(covers(outside ? newLayerMask(W, H, null, false).mask : Mask.tiles(W, H, Array(9).fill(0))));
  });
});

describe('a mask made of how strongly an image covers', () => {
  const at: PixelRect = { x: -20, y: 30, w: 200, h: 90 };
  const image = () => {
    const strength = rasterise(at.w, at.h, ellipsePoints({ x: 10, y: 10, w: 170, h: 70 }), true).read(0, 0, at.w, at.h), made = new ImageData(at.w, at.h);
    strength.forEach((v, i) => { made.data[i * 4 + 3] = v; });
    return { made, strength };
  };

  it('differs from what is outside of it by that, wherever the image is', () => {
    const { made, strength } = image();
    for (const outside of [0, 255] as const) {
      const { mask } = maskOfStrength(layerMask(soft(), outside), made, at.x, at.y);
      expect(same(mask.read(0, at.y, 180, at.h), strength.filter((_, i) => i % at.w >= 20).map(v => (outside ? 255 - v : v)))).toBe(true);
      expect([mask.at(400, 400), mask.at(5, 5)]).toEqual([outside, outside]);
      expect(covers(maskOfStrength(layerMask(soft(), outside), null, 0, 0).mask)).toBe(covers(newLayerMask(W, H, null, !outside).mask));
    }
  });
});
