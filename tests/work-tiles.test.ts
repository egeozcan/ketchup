import { describe, expect, it, vi } from 'vitest';
import { Mask } from '../src/engine/mask.ts';
import { WORK_TILE, WorkTiles } from '../src/engine/work-tiles.ts';

/** A drawing whose pixels `at` gives, and what is read of it. */
function drawing(width: number, height: number, at: (x: number, y: number) => number[]) {
  const read = vi.fn((x: number, y: number, w: number, h: number) => {
    const image = new ImageData(w, h);
    for (let i = 0; i < w * h; i++) image.data.set(at(x + i % w, y + Math.floor(i / w)), i * 4);
    return image;
  });
  return { read, tiles: new WorkTiles(width, height, read) };
}

describe('pixels while they are worked on', () => {
  it('give back every pair of value and alpha as the byte it was', () => {
    // Every value across, every alpha but 0 down: where there is none, there is no colour.
    const { tiles } = drawing(256, 256, (v, alpha) => (alpha ? [v, 255 - v, v, alpha] : [0, 0, 0, 0]));
    const tile = tiles.tile(0, 0);
    expect(tiles.bytes(tile, tile.rect).data).toEqual(tile.before.data);
  });

  it('round to the nearest byte from whatever they have come to', () => {
    const { tiles } = drawing(256, 256, () => [0, 0, 0, 255]), tile = tiles.tile(0, 0);
    // Every value there is, opaque; and as an alpha, of black.
    for (let v = 0; v <= 65535; v++) tile.pixels.set([v, 65535 - v, 0, 65535], v * 4);
    const opaque = tiles.bytes(tile, tile.rect).data;
    for (let v = 0; v <= 65535; v++) tile.pixels.set([0, 0, 0, v], v * 4);
    const black = tiles.bytes(tile, tile.rect).data;
    let off = 0;
    for (let v = 0; v <= 65535; v++) {
      const byte = Math.round(v / 257);
      off += Number(opaque[v * 4] !== byte || opaque[v * 4 + 1] !== 255 - byte || opaque[v * 4 + 3] !== 255 || black[v * 4 + 3] !== byte);
    }
    expect(off).toBe(0);
  });

  it('are read tile by tile, as they are needed, and once', () => {
    const { read, tiles } = drawing(600, 300, (x, y) => [x % 256, y % 256, 7, 255]);
    expect(read).not.toHaveBeenCalled();
    const last = tiles.tile(2, 1);
    expect(tiles.tile(2, 1)).toBe(last);
    expect(read.mock.calls).toEqual([[512, 256, 88, 44]]);
    expect(last.rect).toEqual({ x: 512, y: 256, w: 88, h: 44 });
    // (The third pixel of its second row.)
    expect([...last.pixels.subarray((WORK_TILE + 2) * 4, (WORK_TILE + 3) * 4)]).toEqual([514 % 256 * 257, 257, 7 * 257, 65535]);
  });

  it('say what has changed, of each tile the smallest part, and only within a mask', () => {
    const { tiles } = drawing(600, 100, () => [10, 20, 30, 255]);
    const left = tiles.tile(0, 0), right = tiles.tile(1, 0);
    const paint = (tile: typeof left, x: number, y: number) => tile.pixels.set([200 * 257, 0, 0, 65535], (y * WORK_TILE + x - tile.rect.x) * 4);
    for (let x = 250; x < 256; x++) paint(left, x, 40);
    for (let x = 256; x < 262; x++) paint(right, x, 40);
    left.laid = { x: 200, y: 0, w: 56, h: 100 };
    right.laid = { x: 256, y: 0, w: 56, h: 100 };
    expect(tiles.changes().map(({ x, y, before, after }) => [x, y, after.width, after.height, before.data[0], after.data[0]])).toEqual([
      [250, 40, 6, 1, 10, 200], [256, 40, 6, 1, 10, 200],
    ]);
    const half = new Uint8Array(WORK_TILE * WORK_TILE).fill(128);
    const mask = Mask.tiles(600, 100, [0, half, 0]);
    const [only, ...others] = tiles.changes(mask);
    expect(others).toEqual([]);
    expect([only.x, only.after.width]).toEqual([256, 6]);
    expect(only.after.data[0]).toBeCloseTo(10 + 190 * 128 / 255, -0.5);
    // What is put on a canvas is the same, and what was never worked on isn't.
    const ctx = document.createElement('canvas').getContext('2d')!, put = vi.spyOn(ctx, 'putImageData');
    tiles.put(ctx, [{ x: 256, y: 40, w: 6, h: 1 }, { x: 520, y: 0, w: 40, h: 40 }], mask);
    expect(put.mock.calls.map(([image, x, y]) => [x, y, image.data.join()])).toEqual([[256, 40, only.after.data.join()]]);
  });
});
