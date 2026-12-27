import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ADJUSTMENTS, filterOf, type Adjustment } from '../src/engine/adjustments.ts';
import { average, cellsIn, mirroredAt } from '../src/engine/blur.ts';
import { CellPlan, FilterCells } from '../src/engine/filter-cells.ts';
import { filtersOver, grown, reachesOf, stackTree } from '../src/engine/layer-tree.ts';
import { Mask, MASK_TILE, MASK_TILE_BYTES } from '../src/engine/mask.ts';
import { loopWork, prepareCells, giveSurface, renderStack, stackCost, STACK_TILE, takeSurface, type StackCost } from '../src/engine/stack-renderer.ts';
import { liveSource } from '../src/engine/stack-source.ts';
import { BLEND_MODE_LABELS, type BlendMode } from '../src/engine/types.ts';
import type { AdjustmentLayer, Layer, LayerMask } from '../src/types.ts';
import type { PixelRect } from '../src/utils/image-diff.ts';
import { makeAdjustment, makeCanvas, makeGroup, makeLayer } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { mirrored, referencePicture } from './stack-reference.ts';

// Filters that look around a pixel, in a stack: against the definition, in
// parts of any cut, and with what they see kept while the drawing changes.

type Rest = Partial<Omit<AdjustmentLayer, 'kind'>>;
const MODES = Object.keys(BLEND_MODE_LABELS) as BlendMode[];
/** Those in which a pixel that is off by one gives one that is off by little more. */
const EVEN_MODES = MODES.filter(mode => !['color-burn', 'color-dodge', 'soft-light', 'hue', 'saturation'].includes(mode));

let next: () => number;
/** Numbers that look random and are the same each time. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const int = (n: number) => Math.floor(next() * n), byte = () => int(256), pick = <T,>(from: readonly T[]) => from[int(from.length)];

let W = 24, H = 20;
beforeEach(() => {
  installPixelCanvas();
  next = random(7);
  [W, H] = [24, 20];
});
afterEach(() => vi.restoreAllMocks());

const page = (): PixelRect => ({ x: 0, y: 0, w: W, h: H });
/** Paints boxes on a layer: opaque, half and quite see-through ones, and holes. */
function dabs(layer: Layer & { canvas: HTMLCanvasElement }, count: number, most: number, within = page()) {
  const ctx = layer.canvas.getContext('2d')!, touched: PixelRect[] = [];
  for (let n = 0; n < count; n++) {
    const w = Math.min(within.w, 1 + int(most)), h = Math.min(within.h, 1 + int(most)), x = within.x + int(within.w - w + 1), y = within.y + int(within.h - h + 1);
    const image = new ImageData(w, h), colour = [byte(), byte(), byte(), pick([255, 255, 120, 30, 0])], isNoise = next() < 0.3;
    for (let i = 0; i < image.data.length; i += 4) image.data.set(isNoise ? [byte(), byte(), byte(), colour[3]] : colour, i);
    ctx.putImageData(image, x, y);
    touched.push({ x, y, w, h });
  }
  return touched;
}
const painted = (id: string, rest: Parameters<typeof makeLayer>[2] = {}, count = 6, most = 12) => {
  const layer = makeLayer(W, H, { id, ...rest });
  dabs(layer, count, most);
  return layer;
};
const full = (id: string, rest: Parameters<typeof makeLayer>[2] = {}) => {
  const layer = painted(id, rest);
  const ctx = layer.canvas.getContext('2d')!, image = ctx.getImageData(0, 0, W, H);
  for (let i = 3; i < image.data.length; i += 4) image.data[i] = 255;
  ctx.putImageData(image, 0, 0);
  return layer;
};
const coverage = (rest: Partial<LayerMask> = {}): LayerMask => {
  const cols = Math.ceil(W / MASK_TILE), rows = Math.ceil(H / MASK_TILE);
  const tiles = Array.from({ length: cols * rows }, () => {
    if (cols * rows > 1 && next() < 0.5) return pick([0, 255] as const);
    const [a, b, at] = [byte(), pick([0, 255]), int(MASK_TILE)];
    return Uint8Array.from({ length: MASK_TILE_BYTES }, (_, i) => (i % MASK_TILE < at % Math.min(W, MASK_TILE) ? a : b));
  });
  return { mask: Mask.tiles(W, H, tiles), outside: 0, enabled: true, linked: true, ...rest };
};
const filter = (id: string, type: string, settings: Adjustment['settings'], rest: Rest = {}) => makeAdjustment(id, { type, settings }, rest);
const blur = (id: string, radius: number, rest: Rest = {}, keepOutline = false) => filter(id, 'blur', { radius, keepOutline }, rest);

type Making = Parameters<typeof renderStack>[4];
function picture(layers: readonly Layer[], rects: readonly PixelRect[] = [page()], making?: Making, items = stackTree(layers)) {
  const canvas = makeCanvas(W, H), ctx = canvas.getContext('2d')!, source = liveSource(W, H, null, layers);
  for (const rect of rects) renderStack(ctx, items, rect, source, making);
  return ctx.getImageData(0, 0, W, H).data;
}
/** (Comparing that many bytes by `toEqual` takes seconds.) */
const differing = (a: Uint8ClampedArray, b: Uint8ClampedArray) => a.reduce((n, v, i) => (v === b[i] ? n : n + 1), 0);
/** Where two pictures differ; null if they don't. */
function difference(a: Uint8ClampedArray, b: Uint8ClampedArray): PixelRect | null {
  let [x0, y0, x1, y1] = [W, H, -1, -1];
  for (let i = 0; i < W * H; i++) {
    if ([0, 1, 2, 3].every(c => a[i * 4 + c] === b[i * 4 + c])) continue;
    const x = i % W, y = Math.floor(i / W);
    [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}
/** Rectangles that cover the page, cut anywhere. */
function cuts(): PixelRect[] {
  const cut = (side: number) => [0, ...Array.from({ length: 1 + int(3) }, () => 1 + int(side - 1)), side].sort((a, b) => a - b).filter((at, i, all) => at !== all[i - 1]);
  const xs = cut(W), ys = cut(H);
  return ys.slice(1).flatMap((y, j) => xs.slice(1).map((x, i) => ({ x: xs[i], y: ys[j], w: x - xs[i], h: y - ys[j] })));
}

/** How far the picture is from the definition: premultiplied colour, and alpha. */
function distance(layers: readonly Layer[]) {
  const made = picture(layers), all = Array.from({ length: W * H }, (_, i) => i);
  const wanted = referencePicture(layers, { w: W, h: H }, canvas => {
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, W, H);
    return all.map(i => [...data.subarray(i * 4, i * 4 + 4)].map(v => v / 255) as [number, number, number, number]);
  }, ({ mask }) => all.map(i => mask.at(i % W, Math.floor(i / W)) / 255));
  let colour = 0, alpha = 0;
  for (const i of all) {
    const a = made[i * 4 + 3] / 255;
    alpha = Math.max(alpha, Math.abs(a - wanted[i][3]) * 255);
    for (let c = 0; c < 3; c++) colour = Math.max(colour, Math.abs(made[i * 4 + c] * a - wanted[i][c] * wanted[i][3] * 255));
  }
  return { colour, alpha };
}

describe('a filter that looks around, against its definition', () => {
  const KINDS: [string, Adjustment, number][] = [
    ['a small Blur', { type: 'blur', settings: { radius: 1.7 } }, 1],
    ['a wider one, by cells', { type: 'blur', settings: { radius: 4 } }, 6],
    ['one as wide as the page', { type: 'blur', settings: { radius: 20 } }, 6],
    ['one that keeps the outline', { type: 'blur', settings: { radius: 2, keepOutline: true } }, 1],
    ['Sharpen', { type: 'sharpen', settings: { amount: 80, radius: 1.2 } }, 2],
    ['Pixelate', { type: 'pixelate', settings: { size: 3 } }, 1],
    ['a large one', { type: 'pixelate', settings: { size: 7 } }, 1],
    ['one that keeps the outline, too', { type: 'pixelate', settings: { size: 5, keepOutline: true } }, 1],
  ];
  const under = () => [full('a'), painted('b', { mask: coverage() }), painted('c', { clipped: true, opacity: 0.6 })];

  it.each(KINDS)('is right for %s: over all, for a layer, a clipped one and a group', (_, adjustment, off) => {
    const on = (rest: Rest) => makeAdjustment('f', adjustment, rest);
    // (What is laid over it rounds once more.)
    for (const layers of [
      [...under(), on({})],
      [...under().slice(0, 2), on({ clipped: true }), painted('c', { clipped: true })],
      [...under(), on({ clipped: true })],
      [full('a'), painted('b', { parent: 'g' }), makeGroup('g'), on({ clipped: true, mask: coverage() }), painted('d', { opacity: 0.5 })],
      [painted('a'), on({ mask: coverage(), opacity: 0.7 })],
    ]) {
      const { colour, alpha } = distance(layers);
      expect(colour).toBeLessThanOrEqual(off + 1.5);
      expect(alpha).toBeLessThanOrEqual(off + 1);
    }
  });

  it.each(MODES)('lays what it makes in %s: with edges over the drawing, without on its colours', mode => {
    // (Where alpha is low its rounding is in the colours that are blended.)
    const drawing = [full('a')];
    for (const [, { type, settings }] of KINDS.filter(([, , off]) => off === 1)) {
      const layers = [...drawing, filter('f', type, settings, { blendMode: mode, opacity: 0.8, mask: coverage() })];
      const { colour, alpha } = distance(layers);
      expect(colour).toBeLessThanOrEqual(EVEN_MODES.includes(mode) ? 3 : 8);
      expect(alpha).toBeLessThanOrEqual(1);
    }
  });

  it.each([1, 2, 3])('is right however filters, masks, groups and modes are put together (%i)', seed => {
    next = random(seed);
    const types: (() => [Adjustment, number])[] = [
      () => [{ type: 'blur', settings: { radius: 0.5 + next() * 2, keepOutline: next() < 0.3 } }, 1],
      () => [{ type: 'pixelate', settings: { size: 2 + int(8), keepOutline: next() < 0.3 } }, 1],
      () => [{ type: 'sharpen', settings: { amount: 40, radius: 1 } }, 1],
      () => [{ type: 'blur', settings: { radius: 3 + next() * 10 } }, 5],
    ];
    for (let n = 0; n < 60; n++) {
      const layers: Layer[] = [pick([full, painted])('paper')];
      let off = 3;
      const add = (parent: string | undefined, depth: number) => {
        for (let i = 0, count = 1 + int(3); i < count; i++) {
          const id = `${parent ?? ''}/${i}`, kind = pick(depth < 3 ? ['pixels', 'pixels', 'group', 'filter', 'filter'] : ['pixels', 'filter']);
          const rest = {
            parent, clipped: next() < 0.3, visible: next() < 0.9, opacity: pick([1, 1, next()]),
            mask: next() < 0.3 ? coverage() : undefined, blendMode: pick(['normal', 'normal', 'normal', 'multiply', 'screen', 'lighten'] as const),
          };
          if (kind === 'group') {
            add(id, depth + 1);
            layers.push(makeGroup(id, { ...rest, blendMode: pick(['pass-through', 'pass-through', rest.blendMode]) }));
          } else if (kind === 'pixels') {
            layers.push(painted(id, rest));
          } else {
            const [adjustment, by] = pick(types)();
            off += by;
            layers.push(makeAdjustment(id, adjustment, { ...rest, clipped: next() < 0.6 }));
          }
        }
      };
      add(undefined, 1);
      const { colour, alpha } = distance(layers);
      const what = JSON.stringify(layers.map(layer => [layer.id, layer.kind === 'adjustment' ? layer.adjustment : layer.kind, layer.blendMode, layer.clipped, layer.opacity, !!layer.mask, layer.visible]));
      expect(alpha, what).toBeLessThanOrEqual(off);
      expect(colour, what).toBeLessThanOrEqual(off);
    }
  });

  it('goes on beyond the page as its mirror image, also where the last pixel stands for less than a whole', () => {
    // A row that is 3 long, then its mirror image, then itself again.
    for (let place = -9; place < 9; place++) expect(mirroredAt(place, 3)).toEqual([[mirrored(place, 3), 1]]);
    // Of 2.25, the third holds a quarter; the rest of its place is what lies beyond the edge, mirrored.
    expect(mirroredAt(2, 2.25)).toEqual([[2, 0.5], [1, 0.5]]);
    expect(mirroredAt(3, 2.25)).toEqual([[0, 0.5], [1, 0.5]]);
    expect(mirroredAt(-1, 2.25)).toEqual([[0, 1]]);
    for (let side = 1.1; side < 5; side += 0.37) {
      for (let place = -12; place < 12; place++) expect(mirroredAt(place, side).reduce((sum, [, share]) => sum + share, 0)).toBeCloseTo(1);
    }
  });
});

describe('Keep the outline', () => {
  it.each(['blur', 'pixelate'])('leaves coverage to the byte with %s, in each mode, however wide', type => {
    const drawing = painted('a'), was = picture([drawing]);
    for (const blendMode of MODES) {
      for (const length of [2, 9]) {
        const made = picture([drawing, filter('f', type, { radius: length, size: length, keepOutline: true }, { clipped: true, blendMode, opacity: pick([1, 0.6]) })]);
        expect(made.filter((_, i) => i % 4 === 3)).toEqual(was.filter((_, i) => i % 4 === 3));
      }
    }
  });

  it('gives no colour of what is see-through to what isn’t, and a lone dot under a wide blur keeps its own', () => {
    const layer = makeLayer(W, H, { id: 'a' }), ctx = layer.canvas.getContext('2d')!;
    ctx.fillStyle = '#d04020';
    ctx.fillRect(3, 4, 6, 5);
    const at = (made: Uint8ClampedArray, x: number, y: number) => [...made.subarray((y * W + x) * 4, (y * W + x) * 4 + 4)];
    const made = picture([layer, blur('f', 6, { clipped: true }, true)]);
    expect(at(made, 5, 6)).toEqual([0xd0, 0x40, 0x20, 255]);
    expect(at(made, 9, 4)).toEqual([0, 0, 0, 0]);
    [W, H] = [400, 400];
    const large = makeLayer(W, H, { id: 'a' }), on = large.canvas.getContext('2d')!;
    on.fillStyle = '#d04020';
    on.fillRect(200, 200, 1, 1);
    expect(at(picture([large, blur('f', 100, { clipped: true }, true)]), 200, 200)).toEqual([0xd0, 0x40, 0x20, 255]);
  });
});

describe('in the picture of a stack', () => {
  it.each(EVEN_MODES.filter(mode => mode !== 'normal'))('a glow in %s takes coverage from no pixel of line art on an empty layer', mode => {
    const lines = makeLayer(W, H, { id: 'a' }), ctx = lines.canvas.getContext('2d')!;
    ctx.fillStyle = '#402080';
    ctx.fillRect(4, 0, 1, H);
    ctx.fillRect(0, 9, W, 2);
    const was = picture([lines]), made = picture([lines, blur('f', 3, { blendMode: mode, opacity: 0.8 })]);
    for (let i = 3; i < was.length; i += 4) expect(made[i]).toBeGreaterThanOrEqual(was[i]);
    expect(made.some((v, i) => i % 4 === 3 && v > was[i])).toBe(true);
  });

  it('changes the coverage of the clipped layer it is for, and leaves that of its base to the byte', () => {
    const base = painted('a'), shading = painted('b', { clipped: true });
    const alphaOf = (made: Uint8ClampedArray) => made.filter((_, i) => i % 4 === 3), was = picture([base, shading]);
    for (const layers of [[base, shading, blur('f', 2, { clipped: true })], [base, shading, filter('f', 'pixelate', { size: 6 }, { clipped: true })]]) {
      const made = picture(layers);
      expect(alphaOf(made)).toEqual(alphaOf(was));
      expect(made).not.toEqual(was);
    }
  });

  /** Every kind of place that a filter can have, near ones and far ones. */
  const STACKS: [string, () => Layer[]][] = [
    ['near ones above each other', () => [full('a'), painted('b'), ...Array.from({ length: 10 }, (_, i) => blur(`f${i}`, 2 + i % 4, i < 5 ? { clipped: true } : {})) ]],
    ['ones side by side', () => Array.from({ length: 4 }, (_, i) => [painted(`a${i}`, { opacity: 0.8 }), blur(`f${i}`, 5, { clipped: true })]).flat()],
    ['near ones below and above a far one', () => [full('a'), blur('f', 2.5), painted('b'), blur('g', 13), painted('c'), filter('h', 'sharpen', { amount: 100, radius: 3 }), painted('d')]],
    ['far ones above each other', () => [full('a'), blur('f', 30, { mask: coverage() }), painted('b'), blur('g', 9, { clipped: true }), filter('h', 'pixelate', { size: 23 }, { opacity: 0.7 })]],
    ['ones in groups', () => [
      full('a'), painted('b', { parent: 'g' }), blur('f', 14, { parent: 'g' }), painted('c', { parent: 'g', blendMode: 'multiply' }), makeGroup('g', { opacity: 0.7, mask: coverage() }),
      painted('d', { parent: 'h' }), blur('i', 3, { parent: 'h', blendMode: 'screen' }), makeGroup('h', { blendMode: 'normal' }), filter('j', 'pixelate', { size: 9, keepOutline: true }, { clipped: true }),
    ]],
    ['ones for clipped layers and groups', () => [
      painted('a', { mask: coverage() }), blur('f', 12, { clipped: true }), painted('b', { clipped: true, blendMode: 'multiply' }), blur('g', 5, { clipped: true, mask: coverage() }),
      painted('c', { parent: 'k' }), makeGroup('k', { clipped: true }), blur('h', 26, { clipped: true, opacity: 0.6 }), blur('i', 1),
    ]],
  ];

  it.each(STACKS)('is the same to the byte in parts of any cut, with %s', (_, make) => {
    [W, H] = [560, 210];
    const layers = make().map(layer => {
      if (!layer.kind) dabs(layer, 15, 150);
      return layer;
    });
    const whole = picture(layers);
    expect(differing(picture(layers, cuts()), whole)).toBe(0);
    // One set of cells for all parts, some of them made by themselves before.
    const cells = new FilterCells({ width: W, height: H }), items = stackTree(layers), rects = cuts();
    const plan = new CellPlan({ width: W, height: H }, cells);
    stackCost(items, rects[0], 1, undefined, false, plan as CellPlan<StackCost>);
    if (plan.first) prepareCells(items, liveSource(W, H, null, layers), cells, plan.first.box);
    expect(!!plan.first).toBe(reachesOf(items, 1).inputs.size > 0);
    expect(differing(picture(layers, rects, { cells }), whole)).toBe(0);
  });

  it('takes for ones side by side the margin of one, and for ones above each other that of all', () => {
    const margin = (layers: Layer[]) => reachesOf(stackTree(layers), 1).margin, one = filterOf(blur('f', 5).adjustment, 1)!.reach;
    expect(margin(STACKS[1][1]())).toBe(one);
    expect(margin([painted('a'), blur('f', 5, { clipped: true }), blur('g', 5, { clipped: true })])).toBe(2 * one);
    expect(margin([painted('a'), blur('f', 5, { clipped: true }), painted('b'), blur('g', 5)])).toBe(2 * one);
    expect(margin([painted('a'), painted('b')])).toBe(0);
  });

  it('is the same laid on a picture of the lower part as made in one go', () => {
    [W, H] = [400, 200];
    const layers = [full('a'), blur('f', 8, { mask: coverage() }), painted('b'), painted('c', {}, 12, 90), blur('g', 25), painted('d', {}, 5, 60), blur('h', 2.5, { opacity: 0.5 })];
    dabs(layers[0] as ReturnType<typeof full>, 20, 100);
    const whole = picture(layers), items = stackTree(layers);
    for (const count of [1, 2, 3, 4, 5]) {
      const base = makeCanvas(W, H), source = liveSource(W, H, null, layers);
      renderStack(base.getContext('2d')!, items.slice(0, count), page(), source);
      for (const rects of [[page()], cuts()]) expect(differing(picture(layers, rects, { base }, items.slice(count)), whole)).toBe(0);
    }
  });

  it.each(STACKS)('says of a change how far it shows at the most, with %s', (_, make) => {
    [W, H] = [300, 200];
    {
      const layers = make(), pixels = layers.filter(layer => !layer.kind) as ReturnType<typeof full>[];
      for (const layer of pixels) dabs(layer, 10, 90);
      for (let n = 0; n < 3; n++) {
        const layer = pick(pixels), was = picture(layers), rect = dabs(layer, 1, 40)[0], shown = difference(was, picture(layers)), most = grown(layers, layer.id, rect);
        if (!shown) continue;
        expect(shown.x).toBeGreaterThanOrEqual(most.x);
        expect(shown.y).toBeGreaterThanOrEqual(most.y);
        expect(shown.x + shown.w).toBeLessThanOrEqual(most.x + most.w);
        expect(shown.y + shown.h).toBeLessThanOrEqual(most.y + most.h);
      }
    }
  });

  it('knows which filters see a layer, from it outwards', () => {
    const layers = STACKS[5][1](), over = (id: string) => filtersOver(layers, id).map(({ item }) => item.layer.id).join(' ');
    expect(['a', 'b', 'c', 'k', 'g', 'i'].map(over)).toEqual(['f i', 'g i', 'h i', 'h i', 'i', '']);
    const grouped = STACKS[4][1](), overIt = (id: string) => filtersOver(grouped, id).map(({ item }) => item.layer.id).join(' ');
    // (The first group is passed through, so what it holds works on what lies below it.)
    expect(['a', 'b', 'c', 'd', 'h', 'j'].map(overIt)).toEqual(['f', 'f', '', 'i j', 'j', '']);
  });
});

describe('what a far filter sees, kept', () => {
  it('is as if made anew after any change that was marked', () => {
    [W, H] = [320, 200];
    const cells = new FilterCells({ width: W, height: H });
    let layers: Layer[] = [
      full('a'), blur('f', 7), painted('b', { parent: 'g' }), blur('h', 13, { parent: 'g', clipped: true }), painted('c', { parent: 'g' }), makeGroup('g', { opacity: 0.8 }),
      filter('i', 'pixelate', { size: 11 }, { opacity: 0.5, mask: coverage() }), painted('d'), blur('j', 2.5), blur('k', 26, { blendMode: 'screen' }),
    ];
    picture(layers, [page()], { cells });
    for (let n = 0; n < 16; n++) {
      const pixels = layers.filter(layer => !layer.kind) as ReturnType<typeof full>[], layer = pick(pixels), rects = dabs(layer, 2, 50);
      for (const rect of rects) {
        let reached = rect;
        for (const { item, filter } of filtersOver(layers, layer.id)) {
          if (filter.cells) cells.mark(item.layer.id, reached);
          reached = { x: reached.x - filter.reach, y: reached.y - filter.reach, w: reached.w + 2 * filter.reach, h: reached.h + 2 * filter.reach };
        }
      }
      // Of the sliders that move nothing what a filter sees.
      layers = layers.map(it => (it.kind === 'adjustment' && it.id === 'k' ? { ...it, adjustment: { type: 'blur', settings: { radius: 24 + int(8) } } } : it));
      cells.keepFor(reachesOf(stackTree(layers), 1).inputs);
      const kept = picture(layers, [grown(layers, layer.id, rects[0])], { cells });
      expect(differing(kept, picture(layers, [grown(layers, layer.id, rects[0])]))).toBe(0);
    }
  });

  it('is what the layer it is for has now, which gets another mask or canvas in its place in the same array', () => {
    [W, H] = [60, 40];
    const { canvas } = painted('other'), base = painted('b', { mask: coverage() }), layers: Layer[] = [full('a'), base, filter('cells', 'pixelate', { size: 11 }, { clipped: true })];
    const first = picture(layers, [page()]);
    // As painting on the mask does, and a move, whose canvas is the one of another layer then.
    base.mask = { ...base.mask!, mask: Mask.rect(W, H, { x: 5, y: 5, w: 30, h: 20 }) };
    const masked = picture(layers, [page()]);
    expect(differing(masked, first)).toBeGreaterThan(0);
    expect(differing(masked, picture([...layers], [page()]))).toBe(0);
    base.canvas = canvas;
    const moved = picture(layers, [page()]);
    expect(differing(moved, masked)).toBeGreaterThan(0);
    expect(differing(moved, picture([...layers], [page()]))).toBe(0);
  });

  it('is made only where it is stale, in patches of at most 256² each, and once', () => {
    [W, H] = [1100, 700];
    const layers = [full('a'), blur('f', 100)], items = stackTree(layers), cells = new FilterCells({ width: W, height: H }), rect = { x: 500, y: 300, w: 60, h: 40 };
    const patches: PixelRect[] = [], of = filterOf((layers[1] as AdjustmentLayer).adjustment, 1)!.cells!;
    const take = (rect: PixelRect) => {
      patches.length = 0;
      cells.take('f', of, rect, pixels => patches.push(pixels));
      return patches;
    };
    expect(take(rect).length).toBeGreaterThan(8);
    for (const { x, y, w, h } of patches) {
      expect(w <= 256 && h <= 256 && x + w <= W && y + h <= H).toBe(true);
      // (An empty rectangle has no part of any other.)
      expect(patches.filter(other => other.x < x + w && x < other.x + other.w && other.y < y + h && y < other.y + other.h)).toHaveLength(1);
    }
    expect(take(rect)).toEqual([]);
    cells.mark('f', { x: 520, y: 310, w: 3, h: 3 });
    expect(take(rect)).toEqual([{ x: 512, y: 288, w: 32, h: 32 }]);
    take(page());
    cells.mark('f', { x: 1090, y: 690, w: 30, h: 30 });
    expect(take(page())).toEqual([{ x: 1088, y: 672, w: 12, h: 28 }]);
    expect(take(page())).toEqual([]);
    // A new stack that has another filter's input at that id, or none, forgets it.
    cells.keepFor(reachesOf(items, 1).inputs);
    cells.keepFor(new Map());
    expect(take(page()).length).toBeGreaterThan(10);
  });

  it('averages what there is of a cell that sticks out of the page', () => {
    const data = new Uint8ClampedArray([200, 0, 0, 255, 100, 0, 0, 255, 50, 0, 0, 255]), box = cellsIn({ x: 0, y: 0, w: 3, h: 1 }, 2);
    const mean = (width: number) => {
      const cells = { side: 2, ...box, data: new Uint16Array(8) };
      average({ data, x: 0, y: 0, w: 3, h: 1, page: { width, height: 1 } }, cells, box);
      return [cells.data[0], cells.data[4]].map(v => Math.round(v / 257));
    };
    expect(box).toEqual({ x: 0, y: 0, w: 2, h: 1 });
    expect(mean(3)).toEqual([150, 50]);
    // The last pixel stands for a quarter only, and is all there is of its cell.
    expect(mean(2.25)).toEqual([150, 50]);
  });
});

describe('what a filter that looks around costs', () => {
  const million = (n: number) => Math.round(n * 1e4) / 1e4;
  const costOf = (layers: Layer[], rect: PixelRect, cells: FilterCells | null = null, making = page()) => {
    const plan = new CellPlan<StackCost>({ width: making.w, height: making.h }, cells);
    return stackCost(stackTree(layers), rect, 1, undefined, false, plan);
  };

  it('is what goes through loops as it is made: with its cells kept, partly stale, or without', () => {
    [W, H] = [900, 700];
    const cells = new FilterCells({ width: W, height: H }), rect = { x: 256, y: 256, w: 256, h: 256 };
    const layers = [full('a'), blur('n', 2), painted('b'), blur('f', 30), painted('c'), blur('g', 14, { clipped: true }), filter('s', 'sharpen', { amount: 50, radius: 2 })];
    const looped = (making: Making) => {
      const { megapixels } = loopWork;
      picture(layers, [rect], making);
      return million(loopWork.megapixels - megapixels);
    };
    expect(looped(undefined)).toBe(million(costOf(layers, rect).looped));
    const fresh = costOf(layers, rect, cells).looped;
    expect(looped({ cells })).toBe(million(fresh));
    const kept = costOf(layers, rect, cells).looped;
    expect(kept).toBeLessThan(fresh / 2);
    expect(looped({ cells })).toBe(million(kept));
    cells.mark('f', { x: 300, y: 300, w: 40, h: 40 });
    const partly = costOf(layers, rect, cells).looped;
    expect(partly).toBeGreaterThan(kept);
    expect(partly).toBeLessThan(fresh);
    expect(looped({ cells })).toBe(million(partly));
  });

  it('is nothing for what lies under one that takes its place, and the rest of the stack for one laid otherwise', () => {
    [W, H] = [900, 700];
    const below = Array.from({ length: 6 }, (_, i) => painted(`a${i}`)), rect = { x: 256, y: 256, w: 256, h: 256 };
    const drawn = (rest: Rest) => {
      const layers = [...below, blur('f', 30, rest)], cells = new FilterCells({ width: W, height: H });
      picture(layers, [page()], { cells });
      return million(costOf(layers, rect, cells).drawn / (rect.w * rect.h / 1e6));
    };
    expect(drawn({})).toBe(1);
    expect(drawn({ opacity: 0.9 })).toBe(7);
    expect(drawn({ blendMode: 'screen' })).toBe(7);
    expect(drawn({ mask: { mask: Mask.rect(W, H, { x: 0, y: 0, w: 300, h: 300 }), outside: 0, enabled: true, linked: true } })).toBe(7);
    expect(drawn({ mask: { mask: Mask.rect(W, H, { x: 0, y: 0, w: 600, h: 600 }), outside: 0, enabled: true, linked: true } })).toBe(1);
  });

  it('names what has to be made before a block, a patch at a time, what it needs first', () => {
    [W, H] = [1500, 1200];
    const layers = [full('a'), blur('f', 12), painted('b'), blur('g', 40)], items = stackTree(layers), source = liveSource(W, H, null, layers);
    const cells = new FilterCells({ width: W, height: H }), block = { x: 512, y: 512, w: 256, h: 256 }, order: string[] = [], costs: number[] = [];
    for (;;) {
      const plan = new CellPlan<StackCost>({ width: W, height: H }, cells);
      stackCost(items, block, 1, undefined, false, plan);
      if (!plan.first) break;
      const { megapixels } = loopWork;
      prepareCells(items, source, cells, plan.first.box);
      expect(million(loopWork.megapixels - megapixels)).toBe(million(plan.first.note.looped));
      costs.push(plan.first.note.looped / (filterOf(layers[1].kind === 'adjustment' ? layers[1].adjustment : null!, 1)!.work + 1));
      order.push(plan.first.box.id);
    }
    expect(order[0]).toBe('f');
    expect(order.at(-1)).toBe('g');
    expect(new Set(order)).toEqual(new Set(['f', 'g']));
    // Never what a whole block needs at once.
    expect(Math.max(...costs)).toBeLessThan(1.5 * 256 * 256 / 1e6);
    const { megapixels } = loopWork, made = picture(layers, [block], { cells });
    expect(million(loopWork.megapixels - megapixels)).toBe(million(filterOf((layers[3] as AdjustmentLayer).adjustment, 1)!.work * block.w * block.h / 1e6));
    expect(differing(made, picture(layers, [block]))).toBe(0);
  });

  it('is drawn on canvases that are kept up to 128 pixels of margin, and beyond that on one made for it', () => {
    const wide = { w: 1.5 * STACK_TILE, h: STACK_TILE }, one = takeSurface(wide), side = one.canvas.width;
    giveSurface(one);
    expect(side).toBe(1.5 * STACK_TILE + 1);
    expect(takeSurface(wide)).toBe(one);
    giveSurface(one);
    const larger = takeSurface({ w: 952, h: 700 });
    expect([larger.canvas.width, larger.canvas.height]).toEqual([953, 953]);
    giveSurface(larger);
    expect(larger.canvas.width).toBe(0);
    const next = takeSurface({ w: 952, h: 700 });
    expect(next).not.toBe(larger);
    giveSurface(next);
  });
});

it('every kind that looks around is one of the filters, and does nothing where its length comes to nothing', () => {
  for (const [type, kind] of ADJUSTMENTS) {
    expect(!!kind.filter).toBe(['blur', 'sharpen', 'pixelate'].includes(type));
    expect(!!kind.compile).toBe(!kind.filter);
    if (kind.filter) expect(kind.isFilter).toBe(true);
  }
  expect(filterOf({ type: 'blur', settings: { radius: 2 } }, 1 / 8)).toBeNull();
  expect(filterOf({ type: 'pixelate', settings: { size: 8 } }, 1 / 8)).toBeNull();
  expect(filterOf({ type: 'sharpen', settings: { amount: 0 } }, 1)).toBeNull();
  expect(filterOf({ type: 'invert', settings: {} }, 1)).toBeNull();
});
