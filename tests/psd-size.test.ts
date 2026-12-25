import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MASK_TILE_BYTES } from '../src/engine/mask.ts';
import { areaInside } from '../src/engine/mask-ops.ts';
import { FileColours } from '../src/engine/psd/colour.ts';
import { readPsd } from '../src/engine/psd/index.ts';
import { LayerPlanner } from '../src/engine/psd/layers.ts';
import { bytesOf, makeMask, tilesOf } from '../src/engine/psd/masks.ts';
import { Notes } from '../src/engine/psd/notes.ts';
import { Grid, Page } from '../src/engine/psd/page.ts';
import { readStructure } from '../src/engine/psd/read.ts';
import * as scale from '../src/engine/psd/scale.ts';
import { Rng } from '../src/engine/rng.ts';
import { MAX_DOCUMENT_PIXELS } from '../src/utils/document-transform.ts';
import { openingBudget } from '../src/utils/history-size.ts';
import { Slices } from '../src/utils/slices.ts';
import { installStreams } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { layersOf, opened, openedFlat, planOf } from './psd-opened.ts';
import { box, channelsOf, outline, painted, plain, psdFile, type LayerSpec, type MaskSpec, type PathSpec, type PsdSpec, type Rect } from './psd-writer.ts';

// Files that are more than there is room for open smaller. What a file takes
// is known before anything is made of it.

vi.mock(import('../src/engine/psd/scale.ts'), async load => ({ ...await load() }));

beforeEach(() => {
  installStreams();
  installPixelCanvas();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Has the device say it has so many GB, of which an eighth is the share of a project. */
const onDevice = (gb: number) => vi.stubGlobal('navigator', { ...navigator, deviceMemory: gb, maxTouchPoints: 0, userAgent: navigator.userAgent });
const invert = (more: LayerSpec): LayerSpec => ({ name: 'Invert', ...more, blocks: { nvrt: [], ...more.blocks } });

describe('a smaller page', () => {
  const W = 47, H = 31, PAGE: Rect = [0, 0, W, H], rect: Rect = [3, 2, 44, 30];
  /** Red to the left, blue to the right, softer and softer towards the bottom. */
  const at = (x: number, y: number) => [x < 20 ? 250 : 0, (x * 7 + y * 3) % 256, x < 20 ? 0 : 250, Math.max(0, 255 - y * 9)];
  const hidden = (x: number, y: number) => (x * 13 + y * 29) % 256;

  it.each([2, 3])('has the averages of the file, colours by how opaque they are (1/%s)', async n => {
    const mask: MaskSpec = { rect, px: channelsOf(rect, (x, y) => [hidden(x, y)])[0], around: 255 };
    const spec: PsdSpec = { width: W, height: H, layers: [{ ...painted('Soft', rect, at), mask }, painted('All', PAGE, (x, y) => [x, y, 0, 255])] };
    const file = await opened(spec, { scale: n });
    expect([file.width, file.height, file.result.scale]).toEqual([Math.ceil(W / n), Math.ceil(H / n), n]);
    expect(file.plan.sizeAt(n)).toEqual({ width: file.width, height: file.height });
    for (let y = 0; y < file.height; y++) {
      for (let x = 0; x < file.width; x++) {
        const sums = [0, 0, 0, 0];
        let covered = 0, count = 0;
        for (let v = y * n; v < Math.min(H, y * n + n); v++) {
          for (let u = x * n; u < Math.min(W, x * n + n); u++, count++) {
            const isIn = u >= rect[0] && u < rect[2] && v >= rect[1] && v < rect[3], [r, g, b, a] = isIn ? at(u, v) : [0, 0, 0, 0];
            [r * a, g * a, b * a, a].forEach((value, i) => { sums[i] += value; });
            covered += isIn ? hidden(u, v) : 255;
          }
        }
        const found = file.pixel('Soft', x, y), wanted = sums.map((sum, i) => (i === 3 ? sum / count : sums[3] ? sum / sums[3] : 0));
        if (wanted[3] > 0.5) wanted.forEach((v, i) => expect(Math.abs(found[i] - v), `${x}, ${y}: ${found} for ${wanted}`).toBeLessThanOrEqual(0.51));
        expect(Math.abs(file.mask('Soft').at(x, y) - covered / count)).toBeLessThanOrEqual(0.51);
      }
    }
    // What is at the edge is as opaque as it was: no page shines through.
    expect(file.pixel('All', file.width - 1, file.height - 1)[3]).toBe(255);
  });

  it('has outlines drawn anew, feathers by the same share, and the same picture to compare', async () => {
    const vmsk = outline(W, H, [box(9, 7, 35, 21)]), picture = [250, 240, 230].map(v => new Array(W * H).fill(v));
    const file = await opened({
      width: W, height: H, picture,
      layers: [plain('Paper', PAGE, [250, 240, 230]), { ...plain('Cut', PAGE, [250, 240, 230]), blocks: { vmsk } }, { ...plain('Soft', PAGE, [250, 240, 230]), blocks: { vmsk }, mask: { rect: PAGE, flags: 8, vectorFeather: 4 } }],
    }, { scale: 2 });
    const cut = [...file.mask('Cut').read(0, 0, 24, 16)], run = (job: Generator<void, any>) => { for (;;) { const { done, value } = job.next(); if (done) return value; } };
    const corners = [[4.5, 3.5], [17.5, 3.5], [17.5, 10.5], [4.5, 10.5]].map(([x, y]) => ({ x, y }));
    const wanted: Uint8Array = run(areaInside(24, 16, [corners], { rule: 'nonzero' })).read(0, 0, 24, 16);
    cut.forEach((v, i) => expect(Math.abs(v - wanted[i])).toBeLessThanOrEqual(1));
    expect([wanted[5 * 24 + 4], wanted[5 * 24 + 10], wanted[5 * 24 + 3]]).toEqual([128, 255, 0]);
    expect(file.mask('Soft').at(4, 5)).toBeGreaterThan(90);
    expect(file.mask('Soft').at(1, 5)).toBeGreaterThan(5);
    expect(file.result.matches).toBe(true);
    expect([file.result.picture!.width, file.result.picture!.height]).toEqual([W, H]);
  });

  // Hairs a pixel wide, say, are no reason to say that the drawing looks different.
  it.each([1, 2, 3])('is compared by the pixels of the file, where a mask is as fine as they are too (1/%s)', async n => {
    for (const depth of [8, 16] as const) {
      const coverage = channelsOf(rect, (x, y) => [((x + y) % 2) * 255])[0], isIn = (x: number, y: number) => x >= rect[0] && x < rect[2] && y >= rect[1] && y < rect[3] && (x + y) % 2 === 1;
      const most = depth === 8 ? 1 : 257, deep = (layer: LayerSpec): LayerSpec => ({ ...layer, channels: Object.fromEntries(Object.entries(layer.channels!).map(([id, px]) => [id, Array.from(px, v => v * most)])) });
      const layer = deep(plain('Hair', PAGE, [20, 30, 40])), cut: LayerSpec = { ...layer, mask: { rect, px: coverage.map(v => v * most) } };
      const half: LayerSpec = { ...deep(plain('Half', PAGE, [20, 30, 40])), mask: { rect, px: coverage.map(v => v * most), density: 128 } };
      const show = (levels: number[], alpha: number) => (x: number, y: number) => levels.map((v, c) => (isIn(x, y) ? v : v + (([250, 240, 230])[c] - v) * (1 - alpha)) * most);
      const paper = deep(plain('Paper', PAGE, [250, 240, 230]));
      expect((await opened({ width: W, height: H, depth, picture: channelsOf(PAGE, show([20, 30, 40], 0)), layers: [paper, cut] }, { scale: n })).result.matches).toBe(true);
      expect((await opened({ width: W, height: H, depth, picture: channelsOf(PAGE, show([20, 30, 40], 127 / 255)), layers: [paper, half] }, { scale: n })).result.matches).toBe(true);
    }
  });
});

describe('how much smaller', () => {
  const empty = (count: number, side: number, more: Partial<PsdSpec> = {}): PsdSpec => ({ width: side, height: side, layers: Array.from({ length: count }, (_, i) => ({ name: `${i}` })), ...more });

  it('is as little as brings its layers within the share of this device', async () => {
    onDevice(8);
    expect(await planOf(empty(8, 4096))).toMatchObject({ scale: 1, leastScale: 1, certain: false, width: 4096, height: 4096 });
    expect(await planOf(empty(16, 4096))).toMatchObject({ scale: 1, leastScale: 1 });
    expect(await planOf(empty(17, 4096))).toMatchObject({ scale: 2, leastScale: 2, certain: true });
    onDevice(1);
    // A page of 4096 takes 64 MB, and a project here 128.
    expect(await planOf(empty(3, 4096))).toMatchObject({ scale: 2, leastScale: 1, certain: true });
    expect(await planOf(empty(20, 4096))).toMatchObject({ scale: 4, leastScale: 2 });
    // Groups and adjustments have no canvas.
    expect(await planOf({ width: 4096, height: 4096, layers: [{ name: 'A' }, { name: 'G', children: [{ name: 'B' }, invert({}), invert({})] }] })).toMatchObject({ scale: 1, layerCount: 5 });
  });

  it('is by the sides where those are too long', async () => {
    const wide: PsdSpec = { width: 40_000, height: 3, isLarge: true, layers: [plain('A', [39_990, 0, 40_000, 3], [9, 9, 9], 200)] };
    const file = await opened(wide);
    expect(file.plan).toMatchObject({ scale: 3, leastScale: 3, flatScale: 3, certain: true });
    expect([file.width, file.height]).toEqual([13_334, 1]);
    // The last pixel is of a single column. (Few pixels that are opaque would be stored as PNG, which nothing here can encode.)
    expect(file.pixel('A', 13_333, 0)).toEqual([9, 9, 9, 200]);
    expect(file.pixel('A', 13_330, 0)).toEqual([9, 9, 9, 200]);
    expect((await opened({ width: 2, height: 16_385, layers: [plain('A', [0, 0, 2, 16_385], [1, 2, 3])] })).height).toBe(8193);
  });

  it('is told of the picture by itself', async () => {
    onDevice(1);
    // A PNG, which large ones are stored as, isn't one here that can be read again.
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, done) { done(this.width > 256 ? null : new Blob(['png'])); });
    const picture = [new Uint8Array(24_000_000).fill(99)], plan = await readPsd(await psdFile({ width: 6000, height: 4000, mode: 1, picture, layers: [{ name: 'A' }, { name: 'B' }] }));
    expect(plan).toMatchObject({ scale: 2, flatScale: 1, hasPicture: true });
    const large = await openedFlat({ width: 6000, height: 6000, mode: 1, picture: [new Uint8Array(36_000_000).fill(99)] });
    expect(large.plan).toMatchObject({ scale: 2, flatScale: 2, certain: true, layerCount: 0 });
    expect([large.width, large.pixel('Test', 2999, 2999)]).toEqual([3000, [99, 99, 99, 255]]);
    // Or as large as it is, if that is asked for, and smaller too.
    expect(large.plan).toMatchObject({ leastScale: 1, leastFlatScale: 1 });
    expect(await large.plan.flat({ scale: 1 })).toMatchObject({ scale: 1, contents: { state: { canvasWidth: 6000, canvasHeight: 6000 } } });
    expect(await large.plan.flat({ scale: 60 })).toMatchObject({ scale: 60, contents: { state: { canvasWidth: 100 } } });
  }, 20_000);

  it('is more if masks turn out to take more than was thought, or than there is', async () => {
    const real = scale.roomForMasks, calls: unknown[] = [];
    vi.spyOn(scale, 'roomForMasks').mockImplementation((canvases, page, isTried) => {
      calls.push([page.scale, isTried]);
      return page.scale < 3 ? MASK_TILE_BYTES * 3 : real(canvases, page, isTried);
    });
    const layers = [plain('Paper', [0, 0, 600, 600], [250, 240, 230]), invert({ mask: { rect: [0, 0, 600, 600], px: Array.from({ length: 360_000 }, (_, i) => i % 256) } })];
    const plan = await planOf({ width: 600, height: 600, layers });
    const { scale: made, contents } = await plan.layers({ scale: 1 });
    expect(made).toBe(3);
    expect(calls).toEqual([[1, true], [2, true], [3, true]]);
    // Nothing is left over of those that were begun.
    expect(contents.state.layers).toHaveLength(2);
    expect((await layersOf(contents))[1].mask!.mask.width).toBe(200);
  });

  it('is never less than the sides allow, whatever is asked for', async () => {
    const plan = await planOf({ width: 33_000, height: 2, isLarge: true, layers: [{ name: 'A' }] });
    expect((await plan.layers({ scale: 1 })).scale).toBe(3);
    const flat = await planOf({ width: 33_000, height: 1, isLarge: true, mode: 1, picture: [new Uint8Array(33_000).fill(9)] });
    expect([flat.leastFlatScale, (await flat.flat({ scale: 1 })).scale]).toEqual([3, 3]);
  });

  it("doesn't go on for ever where even a page of one tile takes too much", async () => {
    onDevice(0.25);
    vi.spyOn(scale, 'canvasesOf').mockReturnValue(1);
    // A thousand masks of one tile come to 64 MB, and this device has 32.
    const mask: MaskSpec = { rect: [0, 0, 0, 0], density: 100 }, plan = await planOf({ width: 3000, height: 3000, layers: Array.from({ length: 900 }, () => invert({ mask })) });
    expect(Math.max(...Object.values(plan.sizeAt(plan.scale)))).toBeLessThanOrEqual(256);
    expect(plan.scale).toBe(12);
  });
});

describe('what masks take', () => {
  const rng = new Rng(41), some = (from: number, to: number) => from + Math.floor(rng.next() * (to - from));

  it('is never less than was said before', async () => {
    const W = 1300, H = 900, layers: LayerSpec[] = [];
    const point = () => [some(-300, W + 300), some(-300, H + 300)] as const;
    for (let i = 0; i < 60; i++) {
      const [x, y] = [some(-200, W), some(-200, H)], rect: Rect = [x, y, x + some(1, 400), y + some(1, 300)], count = (rect[2] - rect[0]) * (rect[3] - rect[1]);
      const looks = { ...(i % 3 ? {} : { feather: some(1, 30) }), ...(i % 7 ? {} : { density: some(0, 255) }), ...(i % 4 ? {} : { vectorFeather: some(1, 30) }), ...(i % 11 ? {} : { vectorDensity: some(0, 255) }) };
      const paths: PathSpec[] = Array.from({ length: some(1, 4) }, () => ({ how: some(-1, 4), isOpen: rng.next() < 0.2, knots: Array.from({ length: some(1, 6) }, () => (rng.next() < 0.5 ? point() : [...point(), ...point(), ...point()] as const)) }));
      const px = Uint8Array.from({ length: count }, () => (i % 5 ? some(0, 256) : 255)), hasOutline = i % 2 === 0;
      const own = { rect, px, around: i % 6 ? 0 : 255 };
      layers.push(invert({
        name: `${i}`, blocks: hasOutline ? { vmsk: outline(W, H, paths, { flags: some(0, 2), startsWhole: rng.next() < 0.5 }) } : {},
        mask: hasOutline ? { rect: [0, 0, 0, 0], flags: 8, ...looks, own } : { ...own, ...looks },
      }));
    }
    const slices = new Slices({}), structure = await readStructure(await psdFile({ width: W, height: H, layers }), slices), colours = new FileColours(structure);
    let least = Infinity, isExact = 0;
    for (const n of [1, 2, 3]) {
      const page = new Page(W, H, n), planned = await new LayerPlanner(colours, page, new Notes(), slices).plan(structure.records);
      expect(planned).toHaveLength(60);
      for (const { mask, noted } of planned) {
        if (!mask) continue;
        const said = await tilesOf(mask, page, slices), made = bytesOf((await makeMask(mask, page, new Grid(page, 9, 9), structure, slices)).mask.mask) / MASK_TILE_BYTES;
        expect(made, `${noted.name} at 1/${n}`).toBeLessThanOrEqual(said);
        least = Math.min(least, said);
        if (made === said) isExact++;
      }
    }
    expect(isExact).toBeGreaterThan(60);
    expect(least).toBeLessThan(5);
  }, 20_000);

  it('counts before a small file is made that would take far too much', async () => {
    onDevice(8);
    // Through every tile of the page: a thousand times 256 of 64 KB.
    const zigzag = outline(4096, 4096, [{ knots: Array.from({ length: 34 }, (_, i) => [i % 4 < 2 ? 0 : 4096, Math.floor((i + 1) / 2) * 256 - 100] as const) }]);
    const plan = await planOf({ width: 4096, height: 4096, layers: [{ name: 'Paper' }, ...Array.from({ length: 999 }, () => invert({ blocks: { vmsk: zigzag } }))] });
    expect(plan).toMatchObject({ layerCount: 1000, leastScale: 1, certain: true });
    expect(plan.scale).toBeGreaterThan(3);
    const slices = new Slices({}), page = new Page(4096, 4096, plan.scale), larger = new Page(4096, 4096, plan.scale - 1), structure = await readStructure(await psdFile({ width: 4096, height: 4096, layers: [invert({ blocks: { vmsk: zigzag } })] }), slices);
    const [{ mask }] = await new LayerPlanner(new FileColours(structure), page, new Notes(), slices).plan(structure.records);
    const budget = openingBudget(4096, 4096), takes = async (on: Page) => on.width * on.height * 4 + 999 * MASK_TILE_BYTES * await tilesOf(mask!, on, slices);
    expect(await takes(page)).toBeLessThanOrEqual(budget);
    expect(await takes(larger)).toBeGreaterThan(budget);
    expect(budget).toBeLessThanOrEqual(MAX_DOCUMENT_PIXELS * 4);
    // And what is made of it takes no more.
    expect(999 * bytesOf((await makeMask(mask!, page, new Grid(page, 9, 9), structure, slices)).mask.mask) + page.width * page.height * 4).toBeLessThanOrEqual(budget);
  }, 20_000);
});
