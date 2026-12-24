import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { detectContentBounds } from '../src/transform/transform-math.ts';
import { contentBox } from '../src/utils/content-box.ts';
import type { PixelRect } from '../src/utils/image-diff.ts';
import { makeCanvas } from './helpers.ts';
import { failCanvas, installPixelCanvas } from './pixel-canvas.ts';

// The box is looked for on a reduced copy where a layer is large. (That one
// faint pixel still shows on it is up to the browser's canvas: tried there.)

beforeEach(() => installPixelCanvas({ matrices: true }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

let seed = 5;
const below = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; };

/** A canvas of this size with single pixels set, however faint. */
function dotted(width: number, height: number, dots: [number, number, number][]) {
  const canvas = makeCanvas(width, height), ctx = canvas.getContext('2d')!;
  for (const [x, y, alpha] of dots) ctx.putImageData(new ImageData(new Uint8ClampedArray([9, 9, 9, alpha]), 1, 1), x, y);
  return canvas;
}
const readWhole = (canvas: HTMLCanvasElement) => detectContentBounds(canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height));

describe('the box of what is on a layer', () => {
  it.each([
    ['small, read whole', 90, 70], ['large', 1536, 720], ['large and not a number of blocks', 1301, 811],
  ])('is as if every pixel were looked at: %s', (_, width, height) => {
    for (let i = 0; i < 4; i++) {
      const around = [below(width), below(height)];
      const dots = Array.from({ length: 1 + below(4) }, (): [number, number, number] => (
        [Math.min(width - 1, around[0] + below(20)), Math.min(height - 1, around[1] + below(300)), 1 + below(255)]));
      const canvas = dotted(width, height, dots);
      expect(contentBox(canvas, 'x')).toEqual(readWhole(canvas));
    }
    for (const [x, y] of [[width - 1, 0], [0, height - 1]]) {
      expect(contentBox(dotted(width, height, [[x, y, 1]]), 'x')).toEqual({ x, y, w: 1, h: 1 } satisfies PixelRect);
    }
    expect(contentBox(dotted(width, height, []), 'x')).toBeNull();
  });

  it('is looked for once for what the canvas holds', () => {
    const canvas = dotted(90, 70, [[5, 6, 255]]), read = vi.spyOn(canvas.getContext('2d')!, 'getImageData');
    const box = contentBox(canvas, 'a 1');
    expect(contentBox(canvas, 'a 1')).toBe(box);
    expect(read).toHaveBeenCalledTimes(1);
    canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray([9, 9, 9, 9]), 1, 1), 40, 6);
    // The canvas may have become another layer's, which has as many changes behind it.
    expect(contentBox(canvas, 'b 1')).toEqual({ x: 5, y: 6, w: 36, h: 1 });
  });

  it('is not said to be empty where there is no memory to look', () => {
    const canvas = dotted(1536, 1024, [[700, 500, 255]]);
    const memory = failCanvas(1, 384, 256);
    expect(() => contentBox(canvas, 'x')).toThrow(RangeError);
    memory.restore();
    expect(contentBox(canvas, 'x')).toEqual({ x: 700, y: 500, w: 1, h: 1 });
  });
});
