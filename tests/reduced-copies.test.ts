import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Adjustment } from '../src/engine/adjustments.ts';
import { newLayerMask } from '../src/engine/layer-mask.ts';
import { stackTree } from '../src/engine/layer-tree.ts';
import { Mask, MASK_TILE, MASK_TILE_BYTES } from '../src/engine/mask.ts';
import { renderStack, type StackSource } from '../src/engine/stack-renderer.ts';
import { liveSource, ReducedCopies } from '../src/engine/stack-source.ts';
import type { PixelRect } from '../src/utils/image-diff.ts';
import { makeAdjustment, makeLayer } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';

beforeEach(() => installPixelCanvas({ matrices: true }));
afterEach(() => vi.restoreAllMocks());

const pixels = (canvas: HTMLCanvasElement) => canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;

it.each([1 / 2, 1 / 4, 1 / 8])('a mask reduced to %f is the average of its pixels, up to the edge of each tile and of the page', scale => {
  // Two tiles and a bit across, which holds less than a whole pixel at the end.
  const width = 2 * MASK_TILE + 21, height = MASK_TILE + 6, step = 1 / scale;
  const level = (x: number, y: number) => (x * 7 + y * 13) % 256;
  const tiles = Array.from({ length: 6 }, (_, i) => {
    const left = (i % 3) * MASK_TILE, top = Math.floor(i / 3) * MASK_TILE;
    // What a tile holds beyond the page means nothing.
    return Uint8Array.from({ length: MASK_TILE_BYTES }, (_, at) => {
      const x = left + at % MASK_TILE, y = top + Math.floor(at / MASK_TILE);
      return x < width && y < height ? level(x, y) : 77;
    });
  });
  const layer = makeLayer(width, height, { mask: { ...newLayerMask(width, height, null, false), mask: Mask.tiles(width, height, tiles) } });
  const copies = new ReducedCopies(width, height, scale), all = { x: 0, y: 0, w: copies.width, h: copies.height };
  const through = copies.coverage(layer, all);
  if (typeof through === 'number') throw new Error('It is not the same all over');

  const image = pixels(through.image), wrong: string[] = [];
  for (let y = 0; y < copies.height; y++) for (let x = 0; x < copies.width; x++) {
    let sum = 0, n = 0;
    for (let v = y * step; v < Math.min(height, (y + 1) * step); v++) for (let u = x * step; u < Math.min(width, (x + 1) * step); u++, n++) sum += level(u, v);
    const alpha = image[(y * copies.width + x) * 4 + 3];
    if (alpha !== Math.round(sum / n)) wrong.push(`${x},${y}: ${alpha}, not ${Math.round(sum / n)}`);
  }
  expect(wrong).toEqual([]);
});

it('a mask of which a tile changes is reduced again there, also to all or nothing', () => {
  const size = 2 * MASK_TILE, soft = new Uint8Array(MASK_TILE_BYTES).fill(100), layer = makeLayer(size, size);
  const copies = new ReducedCopies(size, size, 1 / 2);
  const read = (tiles: (0 | 255 | Uint8Array)[]) => {
    const mask = { ...newLayerMask(size, size, null, false), mask: Mask.tiles(size, size, tiles) };
    const through = copies.coverage({ ...layer, mask }, { x: 0, y: 0, w: size / 2, h: size / 2 });
    if (typeof through === 'number') throw new Error('It is not the same all over');
    const image = pixels(through.image);
    return [[0, 0], [1, 0], [0, 1], [1, 1]].map(([col, row]) => image[((row * MASK_TILE / 2 + 5) * size / 2 + col * MASK_TILE / 2 + 5) * 4 + 3]);
  };
  expect(read([soft, 255, 0, soft])).toEqual([100, 255, 0, 100]);
  expect(read([0, soft, soft, 255])).toEqual([0, 100, 100, 255]);
});

it('a stroke is reduced with the pixels beside each part of it there, or its edges would be fainter', () => {
  const size = 1200, layer = makeLayer(size, size), ctx = layer.canvas.getContext('2d')!, scale = 1 / 4;
  ctx.fillStyle = '#336699';
  ctx.fillRect(0, 0, size, size);
  const copies = new ReducedCopies(size, size, scale), all = { x: 0, y: 0, w: size * scale, h: size * scale };
  copies.live = { of: () => ({ pixels: { key: 's', region: [], fresh: () => [], draw: () => undefined } }) };
  const { image } = copies.pixels(layer, all), was = pixels(image), copy = image.getContext('2d')!;

  const drawn: PixelRect[] = [], bare: string[] = [], draw = copy.drawImage;
  vi.spyOn(copy, 'drawImage').mockImplementation(((from: HTMLCanvasElement, ...at: number[]) => {
    const [x, y, w, h, dx, dy, dw, dh] = at, there = from.getContext('2d')!;
    drawn.push({ x: dx, y: dy, w: dw, h: dh });
    const has = (u: number, v: number) => there.getImageData(u, v, 1, 1).data[3] === 255;
    // (Nothing goes on beyond the page.)
    if (dx > 0 && !has(x - 1, y)) bare.push(`left of ${dx},${dy}`);
    if (dy > 0 && !has(x, y - 1)) bare.push(`above ${dx},${dy}`);
    if (dx + dw < copy.canvas.width && !has(x + w, y)) bare.push(`right of ${dx},${dy}`);
    if (dy + dh < copy.canvas.height && !has(x, y + h)) bare.push(`below ${dx},${dy}`);
    (draw as (...args: unknown[]) => void).call(copy, from, ...at);
  }) as typeof copy.drawImage);
  copies.mark(layer.id, [{ x: 101, y: 203, w: 900, h: 997 }]);
  copies.pixels(layer, all);

  expect(bare).toEqual([]);
  // Out to whole pixels of the copy, each once.
  expect(drawn.reduce((sum, { w, h }) => sum + w * h, 0)).toBe(226 * 250);
  expect(pixels(image)).toEqual(was);
});

it.each([1 / 2, 1 / 4, 1 / 8])('a small part of a layer that has changed is averaged to %f by its pixels, up to the edge of the page', scale => {
  const width = 181, height = 157, step = 1 / scale, layer = makeLayer(width, height), ctx = layer.canvas.getContext('2d')!;
  const copies = new ReducedCopies(width, height, scale), all = { x: 0, y: 0, w: copies.width, h: copies.height };
  const { image } = copies.pixels(layer, all), was = pixels(image).slice();

  const noise = new ImageData(width, height);
  noise.data.forEach((_, i) => { noise.data[i] = i % 4 === 3 ? [0, 255, i * 31 % 256][i % 3] : i * 97 % 256; });
  ctx.putImageData(noise, 0, 0);
  const draw = vi.spyOn(image.getContext('2d')!, 'drawImage');
  const inside = { x: 9, y: 17, w: 50, h: 23 }, corner = { x: 141, y: 101, w: 40, h: 56 };
  copies.mark(layer.id, [inside, corner]);
  copies.pixels(layer, all);
  // Drawing it takes the whole layer to the GPU, for each part.
  expect(draw).not.toHaveBeenCalled();

  const now = pixels(image), wrong: string[] = [];
  const touched = ({ x, y, w, h }: PixelRect, u: number, v: number) => (
    (u + 1) * step > x && u * step < x + w && (v + 1) * step > y && v * step < y + h);
  for (let y = 0, i = 0; y < copies.height; y++) for (let x = 0; x < copies.width; x++, i += 4) {
    let meant = was.slice(i, i + 4);
    if (touched(inside, x, y) || touched(corner, x, y)) {
      const sum = [0, 0, 0, 0];
      let n = 0;
      for (let v = y * step; v < Math.min(height, (y + 1) * step); v++) for (let u = x * step; u < Math.min(width, (x + 1) * step); u++, n++) {
        const at = (v * width + u) * 4, alpha = noise.data[at + 3];
        for (let c = 0; c < 3; c++) sum[c] += noise.data[at + c] * alpha;
        sum[3] += alpha;
      }
      meant = Uint8ClampedArray.from([0, 1, 2].map(c => Math.round(sum[c] / (sum[3] || 1))).concat(Math.round(sum[3] / n)));
    }
    if (meant.some((byte, c) => byte !== now[i + c])) wrong.push(`${x},${y}: ${now.slice(i, i + 4)}, not ${meant}`);
  }
  expect(wrong).toEqual([]);
});

it.each([1 / 2, 1 / 4, 1 / 8])('a mask that is moved over the page lets through at %f what it does there, however far it goes', scale => {
  const width = 257, height = 201, layer = makeLayer(width, height, { mask: { ...newLayerMask(width, height, null, false), mask: Mask.rect(width, height, { x: 40, y: 30, w: 60, h: 70 }), outside: 255 } });
  const copies = new ReducedCopies(width, height, scale), all = { x: 0, y: 0, w: copies.width, h: copies.height }, wrong: string[] = [];
  for (let by = -20; by <= 20; by++) {
    for (const offset of [{ x: by, y: 0 }, { x: 0, y: by }, { x: by, y: by }]) {
      copies.live = { of: () => ({ mask: { key: `${offset.x} ${offset.y}`, region: null, offset } }) };
      // The last column and row, which are a tile of their own on a page of such a size.
      for (const rect of [{ ...all, x: copies.width - 1, w: 1 }, { ...all, y: copies.height - 1, h: 1 }]) {
        const there = copies.coverage(layer, rect);
        if (typeof there !== 'number') there.done?.();
      }
      const through = copies.coverage(layer, all);
      if (typeof through === 'number') throw new Error('It is not the same all over');
      // (By a part of a pixel nothing is drawn here.)
      if (by % (1 / scale)) continue;
      const image = pixels(through.image), columns = through.image.width;
      const at = (x: number, y: number) => image[((Math.floor(y * scale) - through.y) * columns + Math.floor(x * scale) - through.x) * 4 + 3];
      // The middle of it, what it hides, and the last pixel of the page, which it leaves behind.
      const is = [at(70 + offset.x, 65 + offset.y), at(150 + offset.x, 150 + offset.y), ...(by < -8 ? [at(offset.x ? width - 1 : 70, offset.y ? height - 1 : 65)] : [])];
      if (is.some((alpha, i) => alpha !== [255, 0, 255][i])) wrong.push(`${offset.x},${offset.y}: ${is}`);
      through.done?.();
    }
  }
  expect(wrong).toEqual([]);
});

it('noise has the strength it has at full size where a reduced picture is shown in place of that, else that of its pixels\' mean', () => {
  const size = 512, layer = makeLayer(size, size, { id: 'a' }), ctx = layer.canvas.getContext('2d')!;
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, size, size);
  const items = stackTree([layer, makeAdjustment('n', { type: 'noise', settings: { amount: 40, colour: false } } as Adjustment)]);
  /** How far its greys lie from their mean. */
  const spread = (source: StackSource) => {
    const canvas = document.createElement('canvas');
    canvas.width = source.width;
    canvas.height = source.height;
    renderStack(canvas.getContext('2d')!, items, { x: 0, y: 0, w: source.width, h: source.height }, source);
    const greys = pixels(canvas).filter((_, i) => i % 4 === 0), mean = greys.reduce((sum, n) => sum + n, 0) / greys.length;
    return Math.sqrt(greys.reduce((sum, n) => sum + (n - mean) ** 2, 0) / greys.length);
  };
  const full = spread(liveSource(size, size, null, [layer]));
  for (const scale of [1 / 2, 1 / 4, 1 / 8]) {
    expect(spread(new ReducedCopies(size, size, scale, true)) / full).toBeCloseTo(1, 1);
    expect(spread(new ReducedCopies(size, size, scale)) / full).toBeCloseTo(scale, 1);
  }
});
