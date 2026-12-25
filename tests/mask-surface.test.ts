import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Mask } from '../src/engine/mask.ts';
import { MaskSurface } from '../src/engine/mask-surface.ts';
import { covers } from './editor.ts';
import { failCanvas, installPixelCanvas } from './pixel-canvas.ts';

const W = 300, H = 270;
const mask = () => Mask.tiles(W, H, [new Uint8Array(256 * 256).map((_, i) => i % 256), 0, 255, 255]);

beforeEach(() => { installPixelCanvas(); });
afterEach(() => { vi.restoreAllMocks(); });

const at = ({ ctx }: MaskSurface, x: number, y: number) => [...ctx.getImageData(x, y, 1, 1).data];

describe('the surface a mask is painted on', () => {
  it('holds it as opaque grey', () => {
    const surface = new MaskSurface(mask());
    expect([at(surface, 77, 3), at(surface, 280, 3), at(surface, 3, 260), at(surface, 280, 260)]).toEqual([
      [77, 77, 77, 255], [0, 0, 0, 255], [255, 255, 255, 255], [255, 255, 255, 255],
    ]);
  });

  it('gives greys back exactly, and the very tiles nothing was drawn on', () => {
    const before = mask(), surface = new MaskSurface(before);
    for (let level = 0; level < 256; level++) {
      surface.ctx.fillStyle = `#${level.toString(16).padStart(2, '0').repeat(3)}`;
      surface.ctx.fillRect(level, 10, 1, 1);
    }
    const after = surface.take([{ x: 0, y: 10, w: 256, h: 1 }]);
    expect(Array.from({ length: 256 }, (_, x) => after.at(x, 10))).toEqual(Array.from({ length: 256 }, (_, x) => x));
    // These were its greys already.
    expect(after).toBe(before);
    surface.ctx.fillStyle = '#404040';
    surface.ctx.fillRect(250, 20, 20, 1);
    const next = surface.take([{ x: 245, y: 15, w: 40, h: 10 }]);
    expect([next.at(249, 20), next.at(250, 20), next.at(269, 20), next.at(270, 20)]).toEqual([249, 64, 64, 0]);
    expect(next.tiles.map((tile, i) => tile === before.tiles[i])).toEqual([false, false, true, true]);
    expect([surface.of, surface.shows]).toEqual([before, next]);
  });

  it('takes colours as they are bright and holes as hidden, and shows them so from then on', () => {
    const surface = new MaskSurface(mask()), { ctx } = surface;
    ctx.fillStyle = '#ff0000';
    ctx.fillRect(0, 0, 1, 1);
    ctx.clearRect(200, 0, 1, 1);
    // Half of white on nothing.
    ctx.putImageData(new ImageData(new Uint8ClampedArray([255, 255, 255, 128]), 1, 1), 210, 0);
    const { at: level } = surface.take([{ x: 0, y: 0, w: 256, h: 2 }]), read = (x: number) => level.call(surface.shows, x, 0);
    expect(read(200)).toBe(0);
    expect(read(210)).toBe(128);
    expect(read(0)).toBeGreaterThan(40);
    expect(read(0)).toBeLessThan(90);
    for (const x of [0, 200, 210]) expect(at(surface, x, 0)).toEqual([read(x), read(x), read(x), 255]);
  });

  it('reads no more than the region, however it lies on the document', () => {
    const surface = new MaskSurface(mask()), read = vi.spyOn(surface.ctx, 'getImageData');
    surface.ctx.fillStyle = '#ffffff';
    surface.ctx.fillRect(290, 5, 10, 5);
    const after = surface.take([{ x: 289.5, y: 4.5, w: 100, h: 6 }]);
    expect(read.mock.calls).toEqual([[289, 4, 11, 7]]);
    expect(after.at(299, 9)).toBe(255);
    expect(surface.take([{ x: 400, y: 0, w: 5, h: 5 }])).toBe(after);
  });

  it('follows another mask by the tiles that differ', () => {
    const before = mask(), surface = new MaskSurface(before);
    const put = vi.spyOn(surface.ctx, 'putImageData'), fill = vi.spyOn(surface.ctx, 'fillRect');
    const other = Mask.tiles(W, H, [before.tiles[0], 255, 255, 255]);
    surface.sync(other);
    expect([put.mock.calls.length, fill.mock.calls]).toEqual([0, [[256, 0, 256, 256]]]);
    expect([surface.of, surface.shows, at(surface, 280, 3)]).toEqual([other, other, [255, 255, 255, 255]]);
    expect(surface.fits(other)).toBe(true);
    expect(surface.fits(Mask.rect(W + 1, H, { x: 0, y: 0, w: 5, h: 5 }))).toBe(false);
  });

  it('knows what was lifted out of it until that is kept or put back', () => {
    const before = mask(), surface = new MaskSurface(before);
    surface.ctx.clearRect(20, 20, 30, 30);
    const holed = surface.take([{ x: 20, y: 20, w: 30, h: 30 }]);
    expect([covers(surface.of) === covers(before), surface.shows.at(30, 30)]).toEqual([true, 0]);
    surface.restored();
    expect(surface.shows).toBe(before);
    surface.sync(holed);
    surface.keep();
    expect(surface.of).toBe(holed);
  });

  it('isn\'t made without the memory for it', () => {
    const { restore } = failCanvas(1, W, H);
    expect(() => new MaskSurface(mask())).toThrow();
    restore();
  });
});
