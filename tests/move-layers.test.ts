import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newLayerMask } from '../src/engine/layer-mask.ts';
import { Mask } from '../src/engine/mask.ts';
import type { PixelRect } from '../src/utils/image-diff.ts';
import type { Layer, LayerMask, PixelLayer } from '../src/types.ts';
import { goingWith, leavingRects, leavingStrips, prepareMove, shiftLayers } from '../src/utils/move-layers.ts';
import { covers } from './editor.ts';
import { makeAdjustment, makeCanvas, makeLayer } from './helpers.ts';
import { failCanvas, installPixelCanvas } from './pixel-canvas.ts';
import { stackOf } from './stack-text.ts';

const W = 40, H = 30;

beforeEach(() => installPixelCanvas());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const mask = (rect: PixelRect, rest: Partial<LayerMask> = {}): LayerMask => ({ ...newLayerMask(W, H, Mask.rect(W, H, rect), false), ...rest });
/** A layer of which no two pixels are alike. */
function busy(id: string, rest: Partial<Layer> = {}) {
  const layer = { ...makeLayer(W, H, { id, name: id }), ...rest } as PixelLayer;
  layer.canvas.getContext('2d')!.putImageData(new ImageData(Uint8ClampedArray.from({ length: W * H * 4 }, (_, i) => (i % 4 === 3 ? 255 : (i * 7 + id.charCodeAt(0)) % 251)), W, H), 0, 0);
  return layer;
}
const pixels = (layer: PixelLayer) => [...layer.canvas.getContext('2d')!.getImageData(0, 0, W, H).data].join();
const holds = (layer: PixelLayer) => layer.id;

describe('what goes along', () => {
  const going = (text: string, id: string, change: Record<string, Partial<Layer>> = {}) => {
    const all = stackOf(text, id => (
      id.startsWith('adj') ? makeAdjustment(id, { type: 'negative', settings: {} })
        : id.startsWith('fx') ? makeAdjustment(id, { type: 'noise', settings: {} }) : makeLayer(W, H, { id })))
      .map(layer => ({ ...layer, ...change[layer.id] }) as Layer);
    const { layers, masks } = goingWith(all, id);
    return [layers.map(l => l.id).join(' '), masks.map(l => l.id).join(' ')];
  };
  const whole = mask({ x: 0, y: 0, w: 9, h: 9 });

  it('is a layer and the mask linked to it, but not what is only clipped to it', () => {
    expect(going('a b+c', 'b')).toEqual(['b', '']);
    expect(going('a b+c', 'b', { b: { mask: whole }, c: { mask: whole } })).toEqual(['b', 'b']);
    expect(going('a b', 'b', { b: { mask: { ...whole, linked: false } } })).toEqual(['b', '']);
  });

  it('is the masks of the filters that are for it alone, too, but not of those that are for more', () => {
    const change = Object.fromEntries(['b', 'fx1', 'fx2', 'fx3', 'fx4', 'fx5', 'adj'].map(id => [id, { mask: id === 'fx2' ? { ...whole, linked: false } : whole }]));
    expect(going('a b+fx1+fx2+adj+fx3+c+fx4 fx5', 'b', change)).toEqual(['b', 'b fx1 fx3']);
    expect(going('a g[b+fx1 fx2]+fx3 c+fx4', 'g', change)).toEqual(['b', 'b fx1 fx3']);
    expect(going('a g[b+fx1]+fx3', 'fx3', change)).toEqual(['', 'fx3']);
  });

  it('is all there is in a group, hidden or closed too, each with its own', () => {
    const change = { g: { mask: whole }, h: { visible: false, mask: { ...whole, linked: false } }, d: { visible: false, mask: whole }, adj: { mask: whole }, a: { mask: whole } };
    expect(going('a g[b h[d adj]] c', 'g', change)).toEqual(['b d', 'd adj g']);
    expect(going('a g[b h[d adj]] c', 'h', change)).toEqual(['d', 'd adj']);
    expect(going('g[]', 'g')).toEqual(['', '']);
  });
});

describe('what leaves the page', () => {
  it('is every pixel that isn\'t on it after the move, once', () => {
    for (const [dx, dy] of [[5, 0], [-5, 0], [0, 4], [0, -4], [7, 3], [-7, 3], [7, -3], [-7, -3], [W, 0], [0, -H], [99, 99], [0, 0]]) {
      const times = new Uint8Array(W * H);
      for (const { x, y, w, h } of leavingRects(W, H, dx, dy)) for (let py = y; py < y + h; py++) for (let px = x; px < x + w; px++) times[py * W + px]++;
      const gone = Array.from({ length: W * H }, (_, i) => {
        const x = i % W + dx, y = Math.floor(i / W) + dy;
        return x < 0 || y < 0 || x >= W || y >= H ? 1 : 0;
      });
      expect([...times]).toEqual(gone);
    }
  });

  it('is kept only where there is anything', () => {
    const layer = makeLayer(W, H, { id: 'a' }), ctx = layer.canvas.getContext('2d')!;
    ctx.fillRect(34, 8, 3, 2);
    expect(leavingStrips(layer, 10, 5).map(({ x, y, image }) => [x, y, image.width, image.height])).toEqual([[34, 8, 3, 2]]);
    expect(leavingStrips(layer, -10, 5)).toEqual([]);
  });
});

describe('moving layers by whole pixels', () => {
  it('takes one canvas more for any number of them, and none of it is left', () => {
    const layers = ['a', 'b', 'c'].map(id => busy(id)), before = layers.map(pixels), canvases = layers.map(l => l.canvas), spare = makeCanvas(W, H);
    shiftLayers(layers, 0, 0, spare);
    expect(layers.map(pixels)).toEqual(before);
    expect(layers.map(l => l.canvas)).toEqual([spare, canvases[0], canvases[1]]);
    expect([canvases[2].width, canvases[2].height]).toEqual([0, 0]);
  });

  it('is prepared with nothing touched, and then done to layers and masks', () => {
    const layers = [busy('a', { mask: mask({ x: 0, y: 0, w: 10, h: H }) }), busy('b')], before = layers.map(pixels);
    const covered = layers[0].mask!, at = (layer: PixelLayer, x: number, y: number) => layer.canvas.getContext('2d')!.getImageData(x, y, 1, 1).data.join();
    const prepared = prepareMove(goingWith([...layers], 'a'), { x: 6, y: -2 }, holds)!;
    expect([layers.map(pixels), layers[0].mask]).toEqual([before, covered]);
    const was = at(layers[0], 10, 10);
    prepared.carryOut();
    expect(at(layers[0], 16, 8)).toBe(was);
    expect(at(layers[0], 5, 8)).toBe('0,0,0,0');
    expect(covers(layers[0].mask!.mask)).toBe(covers(Mask.rect(W, H, { x: 6, y: 0, w: 10, h: H - 2 })));
    expect(pixels(layers[1])).toBe(before[1]);
    expect(prepared.entry).toMatchObject({
      type: 'move', dx: 6, dy: -2, masks: [{ layerId: 'a', before: covered, after: layers[0].mask }],
      layers: [{ layerId: 'a', strips: [{ x: 34, y: 0, image: { width: 6, height: H } }, { x: 0, y: 0, image: { width: 34, height: 2 } }] }],
    });
  });

  it('is nothing with nothing on them, and only the masks where nothing else has anything', () => {
    const empty = makeLayer(W, H, { id: 'a' });
    expect(prepareMove(goingWith([empty], 'a'), { x: 3, y: 0 }, holds)).toBeNull();
    const all = { ...empty, mask: newLayerMask(W, H, null, false) };
    expect(prepareMove(goingWith([all], 'a'), { x: 3, y: 0 }, holds)).toBeNull();
    const masked = { ...empty, mask: mask({ x: 1, y: 1, w: 5, h: 5 }) }, prepared = prepareMove(goingWith([masked], 'a'), { x: 3, y: 0 }, holds)!;
    expect(prepared.entry).toMatchObject({ type: 'move', layers: [], masks: [{ layerId: 'a' }] });
    const { canvas } = masked;
    prepared.carryOut();
    expect(masked.canvas).toBe(canvas);
    expect(covers(masked.mask.mask)).toBe(covers(Mask.rect(W, H, { x: 4, y: 1, w: 5, h: 5 })));
  });

  it('fails before anything is touched if there is no canvas to do it on', () => {
    const layer = busy('a', { mask: mask({ x: 0, y: 0, w: 10, h: H }) }), before = pixels(layer), covered = layer.mask, memory = failCanvas(1, W, H);
    expect(() => prepareMove(goingWith([layer], 'a'), { x: 6, y: 0 }, holds)).toThrow(RangeError);
    memory.restore();
    expect([pixels(layer), layer.mask]).toEqual([before, covered]);
  });
});
