import { beforeEach, describe, expect, it, vi } from 'vitest';
import { filterOf, type Adjustment } from '../src/engine/adjustments.ts';
import { stackTree } from '../src/engine/layer-tree.ts';
import { newLayerMask } from '../src/engine/layer-mask.ts';
import { MASK_TILE, Mask } from '../src/engine/mask.ts';
import { ellipsePoints, rasterise } from '../src/engine/mask-ops.ts';
import { Rng } from '../src/engine/rng.ts';
import { renderStack } from '../src/engine/stack-renderer.ts';
import { liveSource } from '../src/engine/stack-source.ts';
import { Blocks, markChanged, markTouched, type Size } from '../src/time-lapse/blocks.ts';
import { Capture } from '../src/time-lapse/capture.ts';
import { recordingSize } from '../src/time-lapse/picture-codec.ts';
import type { HistoryEntry, Layer, LayerMask, PatchStep } from '../src/types.ts';
import { makeAdjustment, makeCanvas, makeLayer } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { apart } from './stack-editor.ts';

const blocksOf = (page: Size) => new Blocks(page, recordingSize(page.width, page.height));
const LAYERS = [makeLayer(8, 8, { id: 'a' })];

/** A patch in which only these pixels differ. */
function patch(x: number, y: number, w: number, h: number, changed: [number, number][]): PatchStep {
  const before = new ImageData(w, h), after = new ImageData(w, h);
  for (const [i, j] of changed) after.data[4 * (j * w + i) + 1] = 3;
  return { type: 'patch', layerId: 'a', x, y, before, after };
}

function marked(blocks: Blocks, entry: HistoryEntry, mark = 'changed' as 'changed' | 'touched', layers: Layer[] = LAYERS) {
  const marks = blocks.none();
  let steps = 0;
  if (mark === 'touched') markTouched(marks, blocks, entry, layers);
  else for (const _ of markChanged(marks, blocks, entry, layers)) steps++;
  return { is: [...marks].flatMap((isMarked, block) => (isMarked ? [block] : [])), steps };
}

describe('the blocks of the recorded picture', () => {
  it.each([[33, 33, 128], [1080, 1080, 128], [4096, 4096, 128], [8192, 8192, 64], [3000, 200, 128], [5001, 2003, 128]])('cover a page of %i × %i, each pixel once, in blocks of %i', (width, height, side) => {
    const blocks = blocksOf({ width, height }), { picture } = blocks, seen = new Uint8Array(picture.width * picture.height);
    expect(blocks.side).toBe(side);
    for (let i = 0; i < blocks.count; i++) {
      const { x, y, w, h } = blocks.rect(i);
      for (let row = y; row < y + h; row++) for (let k = x; k < x + w; k++) seen[row * picture.width + k]++;
    }
    expect(seen.every(n => n === 1)).toBe(true);
  });

  it('are found wherever something of the page shows, and hardly beyond', () => {
    const rng = new Rng(4), int = (n: number) => Math.floor(rng.next() * n);
    for (const [width, height] of [[600, 400], [4096, 4096], [3001, 1999], [8192, 5000]]) {
      const blocks = blocksOf({ width, height }), { side, picture } = blocks, columns = Math.ceil(picture.width / side);
      for (let i = 0; i < 200; i++) {
        const w = 1 + int(300), h = 1 + int(300), x = int(width - w), y = int(height - h), px = int(w), py = int(h);
        const { is } = marked(blocks, patch(x, y, w, h, [[px, py]]));
        const cx = (x + px + 0.5) * picture.width / width, cy = (y + py + 0.5) * picture.height / height;
        const near = (n: number, by: number) => new Set([Math.floor((n - by) / side), Math.floor((n + by) / side)]);
        const at = (by: number) => [...near(cy, by)].flatMap(row => [...near(cx, by)].map(column => [column, row]))
          .filter(([column, row]) => column >= 0 && row >= 0 && column < columns && column * side < picture.width && row * side < picture.height).map(([column, row]) => row * columns + column);
        // One pixel around it is mixed with it where the page is reduced, and nothing is where it isn't.
        for (const block of at(width === picture.width ? 0 : 1)) expect(is).toContain(block);
        for (const block of is) expect(at(3)).toContain(block);
      }
    }
  });

  it('are marked at the first pixel that differs, and looked at one after another', () => {
    const blocks = blocksOf({ width: 600, height: 400 }), all = patch(0, 0, 600, 400, [[5, 5], [590, 390]]);
    expect(marked(blocks, all)).toEqual({ is: [0, 19], steps: 20 });
    expect(marked(blocks, { ...all, after: all.before })).toEqual({ is: [], steps: 20 });
    expect(marked(blocks, all, 'touched').is).toHaveLength(20);
  });

  it('are those of all that a patch has: its parts, and the mask that goes with it', () => {
    const blocks = blocksOf({ width: 600, height: 400 }), { x, y, before, after } = patch(300, 300, 10, 10, [[1, 1]]);
    const mask = (box: { x: number; y: number; w: number; h: number }, enabled = true): LayerMask => ({ ...newLayerMask(600, 400, null, false), enabled, mask: rasterise(600, 400, ellipsePoints(box), true) });
    const one = patch(10, 10, 10, 10, [[1, 1]]), was = mask({ x: 20, y: 20, w: 60, h: 60 }), is = mask({ x: 160, y: 20, w: 60, h: 60 });
    expect(marked(blocks, { ...one, parts: [{ x, y, before, after }] }).is).toEqual([0, 12]);
    // Of the mask only where it lets through another part, not all of its tiles.
    expect(marked(blocks, { ...one, mask: { before: was, after: is } }).is).toEqual([0, 1]);
    const far = patch(500, 300, 10, 10, [[1, 1]]);
    expect(marked(blocks, { ...far, mask: { before: was, after: is } }).is).toEqual([0, 1, 13]);
    expect(marked(blocks, { type: 'mask', layerId: 'a', before: was, after: is }).is).toEqual([0, 1]);
    expect(marked(blocks, { type: 'several', steps: [one, { type: 'mask', layerId: 'a', before: null, after: mask({ x: 0, y: 0, w: 600, h: 400 }) }] }).is).toContain(19);
    // Without one, or with one that is off, all of the layer shows.
    expect(marked(blocks, { type: 'mask', layerId: 'a', before: was, after: null }).is).toHaveLength(20);
    expect(marked(blocks, { type: 'mask', layerId: 'a', before: { ...was, enabled: false }, after: null }).is).toEqual([]);
    expect(marked(blocks, { type: 'mask', layerId: 'a', before: was, after: { ...was } }).is).toEqual([]);
    const whole = Mask.rect(600, 400, { x: 0, y: 0, w: 600, h: 400 });
    expect(marked(blocks, { type: 'mask', layerId: 'a', before: null, after: { ...was, mask: whole } }).is).toEqual([]);
  });

  it('are looked for in no tile that two masks share, by number or by array', () => {
    const blocks = blocksOf({ width: 2000, height: 1000 }), was = rasterise(2000, 1000, ellipsePoints({ x: 20, y: 20, w: 1900, h: 900 }), true);
    const tiles = [...was.tiles], other = tiles[0] as Uint8Array;
    tiles[0] = other.map((v, i) => (i === 200 * MASK_TILE + 200 ? 255 - v : v));
    const is = new (Mask as any)(2000, 1000, tiles) as Mask, entry = (after: Mask): HistoryEntry => {
      const layerMask = newLayerMask(2000, 1000, null, false);
      return { type: 'mask', layerId: 'a', before: { ...layerMask, mask: was }, after: { ...layerMask, mask: after } };
    };
    const { is: found, steps } = marked(blocks, entry(is));
    expect(found).toEqual([blocks.count > 17 ? Math.ceil(2000 * 1920 / 2000 / 128) + 1 : 0]);
    expect(steps).toBe(1);
  });

  it('are none for a step that shows nothing, and all for one that doesn’t say where', () => {
    const blocks = blocksOf({ width: 600, height: 400 });
    expect(marked(blocks, { type: 'rename', layerId: 'a', before: 'A', after: 'B' }).is).toEqual([]);
    expect(marked(blocks, { type: 'rename', layerId: 'a', before: 'A', after: 'B' }, 'touched').is).toEqual([]);
    for (const mark of ['changed', 'touched'] as const) {
      expect(marked(blocks, { type: 'opacity', layerId: 'a', before: 1, after: 0.5 }, mark).is).toHaveLength(20);
      expect(marked(blocks, { type: 'move', dx: 1, dy: 0, layers: [], masks: [] }, mark).is).toHaveLength(20);
    }
  });

  it('are those that a filter above the layer takes the change to, of each part of a patch that has any', () => {
    const blocks = blocksOf({ width: 600, height: 400 }), blur = makeAdjustment('f', { type: 'blur', settings: { radius: 12 } }), { reach } = filterOf(blur.adjustment, 1)!;
    expect(reach).toBeGreaterThan(20);
    const changed = (entry: HistoryEntry, layers: Layer[]) => [marked(blocks, entry, 'changed', layers).is, marked(blocks, entry, 'touched', layers).is];
    const entry = patch(130, 130, 10, 10, [[1, 1]]);
    expect(changed(entry, [...LAYERS, blur])).toEqual([[0, 1, 5, 6], [0, 1, 5, 6]]);
    expect(changed(entry, [...LAYERS, { ...blur, visible: false }])).toEqual([[6], [6]]);
    expect(changed(entry, [blur, ...LAYERS])).toEqual([[6], [6]]);
    // Of a large patch only what differs shows further, though in blocks where the patch itself is as before.
    expect(changed(patch(0, 0, 600, 400, [[129, 200]]), [...LAYERS, blur])[0]).toEqual([0, 1, 2, 5, 6, 7, 10, 11, 12]);
    const whole = Mask.rect(600, 400, { x: 0, y: 0, w: 600, h: 400 }), layerMask = newLayerMask(600, 400, null, false);
    const mask: HistoryEntry = { type: 'mask', layerId: 'a', before: { ...layerMask, mask: whole }, after: { ...layerMask, mask: Mask.rect(600, 400, { x: 0, y: 0, w: 600, h: 250 }) } };
    expect(changed(mask, LAYERS)[0]).toEqual([5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
  });

  it('miss none in which the picture differs under filters', () => {
    installPixelCanvas();
    const [width, height] = [600, 400], blocks = blocksOf({ width, height }), rng = new Rng(9), int = (n: number) => Math.floor(rng.next() * n);
    const filter = (type: string, settings: Adjustment['settings'], rest = {}) => makeAdjustment(type, { type, settings }, rest);
    const layer = makeLayer(width, height, { id: 'a' }), ctx = layer.canvas.getContext('2d')!;
    const layers = [layer, filter('blur', { radius: 30 }, { clipped: true }), filter('pixelate', { size: 40 }, { opacity: 0.5 }), filter('sharpen', { amount: 100, radius: 2 })];
    const look = () => {
      const canvas = makeCanvas(width, height), picture = canvas.getContext('2d')!;
      renderStack(picture, stackTree(layers), { x: 0, y: 0, w: width, h: height }, liveSource(width, height, null, layers));
      return picture;
    };
    let was = look(), most = 0;
    for (let n = 0; n < 6; n++) {
      const w = 1 + int(80), h = 1 + int(80), x = int(width - w), y = int(height - h), before = ctx.getImageData(x, y, w, h);
      ctx.fillStyle = ['#c02040', '#20a0c0', '#101010'][int(3)];
      ctx.fillRect(x, y, w, h);
      const is = look(), { is: found } = marked(blocks, { type: 'patch', layerId: 'a', x, y, before, after: ctx.getImageData(x, y, w, h) }, 'changed', layers);
      for (let block = 0; block < blocks.count; block++) {
        if (found.includes(block)) continue;
        const { x, y, w, h } = blocks.rect(block);
        expect(apart(is.getImageData(x, y, w, h).data, was.getImageData(x, y, w, h).data)).toBe(0);
      }
      most = Math.max(most, found.length);
      was = is;
    }
    expect(most).toBeGreaterThan(5);
    expect(most).toBeLessThan(blocks.count);
  });
});

describe('a block as it is recorded', () => {
  beforeEach(() => { installPixelCanvas({ matrices: true }); });

  /** A page of noise, or of colours that hardly change from one pixel to the next, and how a part of it is drawn. */
  function page(width: number, height: number, isSmooth = false) {
    const canvas = makeCanvas(width, height), image = new ImageData(width, height), rng = new Rng(3);
    for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i += 4) {
      const [r, g, b] = isSmooth ? [128 + 120 * Math.sin(x / 60), 128 + 120 * Math.cos(y / 60), 90] : [rng.next() * 256, rng.next() * 256, 90];
      image.data.set([r, g, b, 255], i);
    }
    canvas.getContext('2d')!.putImageData(image, 0, 0);
    const draw = vi.fn((ctx: CanvasRenderingContext2D, { x, y, w, h }: { x: number; y: number; w: number; h: number }) => {
      expect(x >= 0 && y >= 0 && x + w <= width && y + h <= height).toBe(true);
      ctx.drawImage(canvas, x, y, w, h, 0, 0, w, h);
      return true;
    });
    return { image, draw };
  }

  it('has the very pixels of a page that isn’t reduced', () => {
    const { image, draw } = page(33, 33), capture = new Capture({ width: 33, height: 33 }, recordingSize(33, 33));
    expect(capture.take({ x: 0, y: 0, w: 33, h: 33 }, draw)).toEqual(image.data);
    expect([...capture.take({ x: 7, y: 9, w: 2, h: 1 }, draw)!]).toEqual([...image.data.slice(4 * (9 * 33 + 7), 4 * (9 * 33 + 9))]);
  });

  // (In the first, whose pixels are halved before, each lies in the middle between two here, and the nearest may be either.)
  it.each([[2999, 2399, 4], [2161, 1111, 0], [1201, 1099, 0]])('comes out the same however the page of %i × %i is cut up', (width, height, off) => {
    const { image, draw } = page(width, height, off > 0), size = recordingSize(width, height), capture = new Capture({ width, height }, size);
    expect(size.width).toBeLessThan(width);
    for (const [x, y] of [[0, 0], [256, 128], [size.width - 128, size.height - 128]]) {
      const whole = capture.take({ x, y, w: 128, h: 128 }, draw)!, parts = new Uint8ClampedArray(whole.length);
      for (let j = 0; j < 128; j += 64) for (let i = 0; i < 128; i += 64) {
        const part = capture.take({ x: x + i, y: y + j, w: 64, h: 64 }, draw)!;
        for (let row = 0; row < 64; row++) parts.set(part.subarray(row * 256, row * 256 + 256), 4 * ((j + row) * 128 + i));
      }
      expect(apart(parts, whole)).toBeLessThanOrEqual(off);
      // Up to the very edge of the page there is something, and where it was.
      expect(whole.every((value, i) => i % 4 !== 3 || value === 255)).toBe(true);
      if (off === 0) continue;
      const there = whole.map((_, i) => {
        const p = i >> 2, at = [(x + p % 128 + 0.5) * width / size.width, (y + Math.floor(p / 128) + 0.5) * height / size.height].map(Math.floor);
        return image.data[4 * (at[1] * width + at[0]) + i % 4];
      });
      expect(apart(whole, there)).toBeLessThanOrEqual(6);
    }
  });

  it('has the last pixels of the page go on as they are, not mixed with the nothing beyond', () => {
    // Two rows and two columns are lacking to a multiple of four.
    const width = 8190, height = 5734, size = recordingSize(width, height), capture = new Capture({ width, height }, size), smooth: Record<string, boolean[]> = { on: [], reduced: [] };
    const context = Object.getPrototypeOf(makeCanvas(1, 1).getContext('2d')) as CanvasRenderingContext2D;
    const drawImage = vi.spyOn(context, 'drawImage').mockImplementation(function (this: CanvasRenderingContext2D, image) {
      smooth[image === this.canvas ? 'on' : 'reduced'].push(this.imageSmoothingEnabled);
    });
    const { side } = new Blocks({ width, height }, size), corner = { x: Math.floor((size.width - 1) / side) * side, y: Math.floor((size.height - 1) / side) * side };
    capture.take({ ...corner, w: size.width - corner.x, h: size.height - corner.y }, () => true);
    expect(smooth).toEqual({ on: [false, false], reduced: [true, true, true] });
    // Nothing is lacking elsewhere.
    smooth.on = [];
    capture.take({ x: 0, y: 0, w: side, h: side }, () => true);
    expect(smooth.on).toEqual([]);
    drawImage.mockRestore();
  });

  it('isn’t there as long as the drawing can’t be had', () => {
    const capture = new Capture({ width: 2500, height: 1300 }, recordingSize(2500, 1300));
    expect(capture.take({ x: 0, y: 0, w: 64, h: 64 }, () => false)).toBeNull();
  });
});
