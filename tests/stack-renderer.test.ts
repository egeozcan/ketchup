import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ADJUSTMENTS, type Adjustment } from '../src/engine/adjustments.ts';
import { stackTree } from '../src/engine/layer-tree.ts';
import { BLEND_MODE_LABELS, type BlendMode } from '../src/engine/types.ts';
import { Mask, MASK_TILE, MASK_TILE_BYTES } from '../src/engine/mask.ts';
import { drawInTiles, giveSurface, renderStack, stackCost, STACK_TILE, takeSurface, type StackSource } from '../src/engine/stack-renderer.ts';
import { liveSource, readsLayers } from '../src/engine/stack-source.ts';
import type { AdjustmentLayer, Layer, LayerMask } from '../src/types.ts';
import { makeAdjustment, makeCanvas, makeGroup, makeLayer } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { referencePixel } from './stack-reference.ts';

const W = 12, H = 10;
const MODES = Object.keys(BLEND_MODE_LABELS) as BlendMode[];
/** Those in which a pixel that is off by one gives one that is off by little more. */
const EVEN_MODES = MODES.filter(mode => !['color-burn', 'color-dodge', 'soft-light', 'hue', 'saturation'].includes(mode));

/** Numbers that look random and are the same each time. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
let next = random(1);
const pick = <T,>(from: readonly T[]) => from[Math.floor(next() * from.length)];
const byte = () => Math.floor(next() * 256);

/** A layer of noise: clear, opaque and see-through pixels. `least` is the lowest alpha of any. */
function noise(id: string, rest: Parameters<typeof makeLayer>[2] = {}, least = 0) {
  const layer = makeLayer(W, H, { id, ...rest });
  const pixels = new ImageData(W, H);
  for (let i = 0; i < pixels.data.length; i += 4) {
    pixels.data.set([byte(), byte(), byte(), Math.max(least, pick([0, 255, byte()]))], i);
  }
  layer.canvas.getContext('2d')!.putImageData(pixels, 0, 0);
  return layer;
}
const coverage = (rest: Partial<LayerMask> = {}): LayerMask => {
  const tile = Uint8Array.from({ length: MASK_TILE_BYTES }, () => pick([0, 255, byte()]));
  return { mask: Mask.tiles(W, H, [tile]), outside: 0, enabled: true, linked: true, ...rest };
};

const NEGATIVE: Adjustment = { type: 'negative', settings: {} };
const NEUTRAL: Adjustment = { type: 'neutral', settings: {} };
/** The same as filters, which clipped are for one layer alone. */
const [FILTER, IDLE]: Adjustment[] = [{ type: 'negative-filter', settings: {} }, { type: 'neutral-filter', settings: {} }];

/** The picture of `layers` on nothing. */
function picture(layers: readonly Layer[], rect = { x: 0, y: 0, w: W, h: H }, source: StackSource = liveSource(W, H, null, layers)) {
  const canvas = makeCanvas(W, H), ctx = canvas.getContext('2d')!;
  renderStack(ctx, stackTree(layers), rect, source);
  return ctx.getImageData(0, 0, W, H).data;
}

/** How far the picture is from the definition: premultiplied colour, and alpha. */
function distance(layers: readonly Layer[]) {
  const made = picture(layers), pixelsOf = new Map<HTMLCanvasElement, Uint8ClampedArray>();
  for (const layer of layers) if (!layer.kind) pixelsOf.set(layer.canvas, layer.canvas.getContext('2d')!.getImageData(0, 0, W, H).data);
  let colour = 0, alpha = 0;
  for (let i = 0; i < W * H; i++) {
    const wanted = referencePixel(layers,
      canvas => [...pixelsOf.get(canvas)!.subarray(i * 4, i * 4 + 4)].map(v => v / 255) as [number, number, number, number],
      ({ mask }) => mask.at(i % W, Math.floor(i / W)) / 255, [i % W, Math.floor(i / W)]);
    const a = made[i * 4 + 3] / 255;
    alpha = Math.max(alpha, Math.abs(a - wanted[3]) * 255);
    for (let c = 0; c < 3; c++) colour = Math.max(colour, Math.abs(made[i * 4 + c] * a - wanted[c] * wanted[3] * 255));
  }
  return { colour, alpha };
}

beforeEach(() => {
  installPixelCanvas();
  next = random(7);
  ADJUSTMENTS.set('negative', {
    label: 'Negative', isFilter: false, start: {}, neutral: null, normalize: () => ({}), reach: () => 0,
    compile: () => rgba => { for (let i = 0; i < rgba.length; i++) if (i % 4 < 3) rgba[i] = 255 - rgba[i]; },
  });
  ADJUSTMENTS.set('negative-filter', { ...ADJUSTMENTS.get('negative')!, isFilter: true });
  ADJUSTMENTS.set('neutral', { label: 'Neutral', isFilter: false, start: {}, neutral: {}, normalize: () => ({}), reach: () => 0, compile: () => () => {} });
  ADJUSTMENTS.set('neutral-filter', { ...ADJUSTMENTS.get('neutral')!, isFilter: true });
});
afterEach(() => {
  for (const { type } of [NEGATIVE, NEUTRAL, FILTER, IDLE]) ADJUSTMENTS.delete(type);
  vi.restoreAllMocks();
});

describe('renderStack', () => {
  it.each(MODES)('lays a layer, a group and a clipped layer in %s', mode => {
    // A mode's own rounding is spread by division where there is little alpha, so the base has some.
    const base = noise('a', {}, 40);
    expect(distance([base, noise('b', { blendMode: mode, opacity: 0.8 })]).colour).toBeLessThanOrEqual(2);
    expect(distance([base, noise('b', { parent: 'g' }), makeGroup('g', { blendMode: mode, opacity: 0.6 })]).colour).toBeLessThanOrEqual(2);
    const clipped = distance([base, noise('b', { clipped: true, blendMode: mode, opacity: 0.8, mask: coverage() })]);
    expect(clipped.colour).toBeLessThanOrEqual(2);
    expect(clipped.alpha).toBeCloseTo(0);
  });

  it.each<[string, () => Layer[]]>([
    ['a masked layer', () => [noise('a'), noise('b', { mask: coverage(), opacity: 0.7 })]],
    ['a mask turned off', () => [noise('a'), noise('b', { mask: coverage({ enabled: false }) })]],
    ['a passed-through group', () => [noise('a'), noise('b', { parent: 'g', blendMode: 'multiply' }), makeGroup('g', { opacity: 0.4 })]],
    ['one with a mask', () => [noise('a'), noise('b', { parent: 'g', blendMode: 'screen' }), makeGroup('g', { mask: coverage() })]],
    ['one with both', () => [noise('a'), noise('b', { parent: 'g', blendMode: 'color' }), makeGroup('g', { opacity: 0.6, mask: coverage() })]],
    ['a layer clipped to a group', () => [noise('a'), noise('b', { parent: 'g' }), noise('c', { parent: 'g' }), makeGroup('g'), noise('d', { clipped: true, blendMode: 'overlay' })]],
    ['a group clipped to a layer', () => [noise('a'), noise('b', { parent: 'g' }), makeGroup('g', { clipped: true, opacity: 0.5, mask: coverage() })]],
    ['several clipped layers', () => [noise('a', { mask: coverage() }), noise('b', { clipped: true }), noise('c', { clipped: true, blendMode: 'hue' })]],
    ['an adjustment', () => [noise('a'), noise('b'), makeAdjustment('c', NEGATIVE)]],
    ['one with a mask, a mode and opacity', () => [noise('a'), makeAdjustment('c', NEGATIVE, { mask: coverage(), blendMode: 'luminosity', opacity: 0.7 })]],
    ['a clipped adjustment', () => [noise('a'), noise('b', { opacity: 0.6, blendMode: 'darken' }), makeAdjustment('c', NEGATIVE, { clipped: true })]],
    ['an adjustment in groups', () => [
      noise('a'), noise('b', { parent: 'g' }), makeAdjustment('c', NEGATIVE, { parent: 'g' }), makeGroup('g'),
      noise('d', { parent: 'h' }), makeAdjustment('e', NEGATIVE, { parent: 'h' }), makeGroup('h', { blendMode: 'normal' }),
    ]],
    ['an unknown adjustment', () => [noise('a'), makeAdjustment('b', NEUTRAL)]],
    ['a filter for a layer alone, not for what is clipped to that', () => [noise('a'), noise('b'), makeAdjustment('f', FILTER, { clipped: true, opacity: 0.7, mask: coverage() }), noise('c', { clipped: true })]],
    ['one for a clipped layer alone, and one clipped as an adjustment for all of it', () => [
      noise('a'), noise('b'), noise('c', { clipped: true, blendMode: 'multiply', opacity: 0.6, mask: coverage() }), makeAdjustment('f', FILTER, { clipped: true }), makeAdjustment('g', NEGATIVE, { clipped: true, opacity: 0.5 }),
    ]],
    ['filters for groups', () => [
      noise('a'), noise('b', { parent: 'g', blendMode: 'multiply' }), makeGroup('g'), makeAdjustment('f', FILTER, { clipped: true }),
      noise('c', { parent: 'h' }), makeGroup('h', { clipped: true, opacity: 0.6 }), makeAdjustment('i', FILTER, { clipped: true, blendMode: 'luminosity' }),
    ]],
    ['a filter for all below it', () => [noise('a'), noise('b'), noise('c', { clipped: true }), makeAdjustment('f', FILTER, { opacity: 0.5 })]],
  ])('shows %s', (_, layers) => {
    expect(distance(layers()).colour).toBeLessThanOrEqual(3);
  });

  // (In parts with a seed each, since every stack takes a while.)
  it.each([1, 2, 3])('shows whatever is put together (%i)', seed => {
    next = random(seed);
    let deepest = 0;
    for (let n = 0; n < 16; n++) {
      const layers: Layer[] = [noise('paper', {}, pick([0, 255]))];
      const add = (parent: string | undefined, depth: number) => {
        for (let i = 0, count = 1 + Math.floor(next() * 3); i < count; i++) {
          const id = `${parent ?? ''}/${i}`, kind = pick(depth < 3 ? ['pixels', 'pixels', 'group', 'adjustment', 'filter'] : ['pixels', 'pixels', 'filter']);
          const rest = {
            parent, clipped: next() < 0.3, visible: next() < 0.9, opacity: pick([1, 1, next()]),
            mask: next() < 0.3 ? coverage() : undefined, blendMode: pick(['normal', 'normal', ...EVEN_MODES] as const),
          };
          if (kind === 'group') {
            add(id, depth + 1);
            layers.push(makeGroup(id, { ...rest, blendMode: pick(['pass-through', 'pass-through', rest.blendMode]) }));
          } else {
            layers.push(kind === 'pixels' ? noise(id, rest) : kind === 'filter' ? makeAdjustment(id, FILTER, { ...rest, clipped: next() < 0.8 }) : makeAdjustment(id, NEGATIVE, rest));
          }
          deepest = Math.max(deepest, depth);
        }
      };
      add(undefined, 1);
      const { colour, alpha } = distance(layers);
      const what = JSON.stringify(layers.map(({ id, kind, blendMode, clipped, opacity, mask, visible }) => [id, kind, blendMode, clipped, opacity, !!mask, visible]));
      expect(alpha, what).toBeLessThanOrEqual(1.5);
      expect(colour, what).toBeLessThanOrEqual(3);
    }
    expect(deepest).toBe(3);
  });

  it('gives the same picture with a group that changes nothing as without', () => {
    const [a, b, c] = [noise('a'), noise('b', { blendMode: 'multiply' }), noise('c', { opacity: 0.5 })];
    const inside = [a, { ...b, parent: 'g' }, { ...c, parent: 'g' }, makeGroup('g')];
    expect(picture(inside)).toEqual(picture([a, b, c]));
  });

  // Gentle ones, that don't make more of a value being off by one. All of those there are.
  const SOME: Record<string, Adjustment['settings']> = {
    'brightness-contrast': { brightness: -30, contrast: -20 },
    levels: { rgb: { black: 0, gamma: 1.1, white: 255, outBlack: 40, outWhite: 220 }, blue: { outWhite: 200 } },
    curves: { rgb: [[0, 20], [128, 140], [255, 240]], red: [[0, 60], [255, 200]] },
    'hue-saturation': { hue: 0, saturation: -60, lightness: 10 },
    'color-balance': { midtones: [20, 0, -20], keepBrightness: false },
    invert: {}, 'gradient-map': { stops: [{ at: 0, colour: '#203040' }, { at: 1, colour: '#e0c0f0' }] }, noise: { amount: 10, colour: true },
  };
  /** Those that have steps, where a value that is off by one can come out as quite another, are looked at on opaque layers alone. */
  const STEPS = ['posterize', 'threshold'];

  it.each([...ADJUSTMENTS.keys()])('adjusts by the kind that is stored as %s wherever that is in the stack', type => {
    const { normalize } = ADJUSTMENTS.get(type)!, of = (rest: Partial<AdjustmentLayer> = {}) => makeAdjustment('c', { type, settings: normalize(SOME[type]) }, rest);
    // Where alpha is low its rounding is in the colours, and they are what is adjusted.
    const isStepped = STEPS.includes(type), least = isStepped ? 255 : 200;
    const below = () => [noise('a', {}, least), noise('b', { opacity: isStepped ? 1 : 0.8 }, least)], within = { parent: 'g' };
    expect(distance([...below(), of()]).colour).toBeLessThanOrEqual(3);
    expect(distance([...below(), of({ opacity: 0.5, mask: coverage() })]).colour).toBeLessThanOrEqual(3);
    expect(distance([...below(), of({ clipped: true })]).colour).toBeLessThanOrEqual(3);
    expect(distance([...below(), of({ blendMode: 'luminosity', opacity: 0.5 })]).colour).toBeLessThanOrEqual(3);
    for (const blendMode of ['pass-through', 'normal'] as const) {
      const [a, b] = below();
      expect(distance([a, { ...b, ...within }, of(within), makeGroup('g', { blendMode, opacity: 0.7 }), noise('d', { opacity: 0.4 })]).colour).toBeLessThanOrEqual(4);
    }
  });

  it('changes no pixel by an adjustment that is neutral, of a kind not known here, or masked off', () => {
    const layers = [noise('a'), noise('b', { blendMode: 'screen' })], plain = picture(layers);
    expect(picture([...layers, makeAdjustment('c', NEUTRAL)])).toEqual(plain);
    expect(picture([...layers, makeAdjustment('c', { type: 'toString', settings: {} })])).toEqual(plain);
    expect(picture([...layers, makeAdjustment('c', NEGATIVE, { mask: { ...coverage(), mask: Mask.tiles(W, H, [0]) } })])).toEqual(plain);
    expect(picture([...layers, makeAdjustment('c', NEGATIVE)])).not.toEqual(plain);
  });

  it('makes a part as it makes the whole, and nothing outside it', () => {
    const layers = [
      noise('a'), noise('b', { blendMode: 'multiply', mask: coverage() }), makeAdjustment('n', { type: 'noise', settings: { amount: 50 } }, { clipped: true }),
      noise('c', { parent: 'g' }), makeGroup('g', { opacity: 0.5 }), makeAdjustment('m', { type: 'noise', settings: { colour: true } }),
    ];
    const whole = picture(layers), rect = { x: 3, y: 2, w: 6, h: 5 }, part = picture(layers, rect);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const within = x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h, at = (y * W + x) * 4;
        expect([...part.subarray(at, at + 4)]).toEqual(within ? [...whole.subarray(at, at + 4)] : [0, 0, 0, 0]);
      }
    }
  });

  it('lays the upper part of a stack on a picture of the lower', () => {
    const layers = [noise('a'), noise('b', { blendMode: 'multiply' }), noise('c', { blendMode: 'difference' })];
    const below = makeCanvas(W, H), canvas = makeCanvas(W, H), rect = { x: 0, y: 0, w: W, h: H }, source = liveSource(W, H, null, layers);
    renderStack(below.getContext('2d')!, stackTree(layers).slice(0, 2), rect, source);
    renderStack(canvas.getContext('2d')!, stackTree(layers).slice(2), rect, source, below);
    expect(canvas.getContext('2d')!.getImageData(0, 0, W, H).data).toEqual(picture(layers));
  });

  it('draws a part of a layer, or reads it where the layers are more than the GPU holds, and never reads the picture', () => {
    const layers = [noise('a'), noise('b', { clipped: true, blendMode: 'multiply' }), noise('c'), makeAdjustment('d', NEGATIVE)];
    const canvases = layers.flatMap(layer => ('canvas' in layer ? [layer.canvas] : [])), draw = Object.getPrototypeOf(makeCanvas(1, 1).getContext('2d')!);
    // (A page that fits in a tile is made in two halves.)
    const part = { x: W / 2 + 1, y: 2, w: 3, h: 5 };
    const made = [liveSource(W, H, null, layers), { ...liveSource(4000, 5000, null, layers), width: W, height: H }].map(source => {
      const canvas = makeCanvas(W, H), [picture, ...reads] = [canvas, ...canvases].map(it => vi.spyOn(it.getContext('2d')!, 'getImageData'));
      const drawn = vi.spyOn(draw, 'drawImage');
      renderStack(canvas.getContext('2d')!, stackTree(layers), part, source);
      expect(picture).not.toHaveBeenCalled();
      const calls = [reads.map(read => read.mock.calls), drawn.mock.calls.filter(([image]) => canvases.includes(image as HTMLCanvasElement)).length];
      vi.restoreAllMocks();
      return { calls, pixels: canvas.getContext('2d')!.getImageData(0, 0, W, H).data };
    });
    expect(made.map(({ calls }) => calls)).toEqual([
      [[[], [], []], 3],
      [canvases.map(() => [[part.x, part.y, part.w, part.h]]), 0],
    ]);
    expect(made[1].pixels).toEqual(made[0].pixels);
  });

  it('counts the layers that show as those the GPU has to hold', () => {
    const layers = ['a', 'b', 'c', 'd'].map(id => makeLayer(4, 4, { id })), three = layers.slice(1);
    const reads = (layers: Layer[]) => readsLayers(layers, 4000, 4000);
    expect([reads(layers), reads(three), reads([makeLayer(4, 4, { id: 'e', visible: false }), ...three, makeGroup('g'), makeAdjustment('n', NEGATIVE)])]).toEqual([true, false, false]);
  });
});

describe('a layer drawn by a matrix in tiles', () => {
  it('is what drawing it in one go gives, in the tiles that are asked for and no other', () => {
    installPixelCanvas({ matrices: true });
    const [width, height] = [700, 560], matrix = { a: 0, b: 1, c: -1, d: 0, e: 640, f: -30 }, box = { x: 60, y: 20, w: 500, h: 480 };
    const from = makeCanvas(width, height), image = new ImageData(box.w, box.h);
    for (let i = 0; i < image.data.length; i++) image.data[i] = i % 4 === 3 ? 255 : byte();
    from.getContext('2d')!.putImageData(image, box.x, box.y);
    const [tiled, whole] = [makeCanvas(width, height), makeCanvas(width, height)].map(canvas => canvas.getContext('2d')!);
    drawInTiles(tiled, { image: from, x: 0, y: 0, matrix, box }, { x: 0, y: 0, w: 20, h: 20 });
    whole.setTransform(0, 1, -1, 0, 640, -30);
    whole.drawImage(from, 0, 0);
    const read = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) => ctx.getImageData(x, y, w, h).data;
    // (Comparing that many bytes by `toEqual` takes seconds.)
    const same = (x: number, y: number, w: number, h: number) => { const there = read(whole, x, y, w, h); return read(tiled, x, y, w, h).every((v, i) => v === there[i]); };
    expect(same(0, 0, STACK_TILE, STACK_TILE)).toBe(true);
    expect(read(tiled, STACK_TILE, 0, width - STACK_TILE, height).every(v => v === 0)).toBe(true);
    drawInTiles(tiled, { image: from, x: 0, y: 0, matrix, box }, { x: STACK_TILE, y: 0, w: 1, h: height });
    expect(same(STACK_TILE, 0, width - STACK_TILE, height)).toBe(true);
  });
});

describe('scratch canvases', () => {
  it('are small for a small rectangle, but always larger than it, and blank each time', () => {
    const sides = [120, MASK_TILE, MASK_TILE + 1, STACK_TILE].map(w => {
      const taken = takeSurface({ w, h: 10 }, 'read'), { width, height } = taken.canvas;
      taken.ctx.fillRect(0, 0, width, height);
      giveSurface(taken);
      const again = takeSurface({ w: 10, h: w }, 'read');
      expect(again).toBe(taken);
      expect(again.ctx.getImageData(0, 0, width, height).data.some(byte => byte > 0)).toBe(false);
      giveSurface(again);
      expect(height).toBe(width);
      return width;
    });
    expect(sides).toEqual([MASK_TILE + 1, MASK_TILE + 1, STACK_TILE + 1, STACK_TILE + 1]);
  });
});

describe('what a picture costs', () => {
  const page = { x: 0, y: 0, w: 1000, h: 1000 };
  const large = (id: string, rest: Parameters<typeof makeLayer>[2] = {}) => makeLayer(1000, 1000, { id, ...rest });

  it('is every draw by its area, and every pixel that goes through a loop', () => {
    const cost = (layers: Layer[], scale = 1, rect = page) => {
      const { drawn, looped } = stackCost(stackTree(layers), rect, scale);
      return [drawn, looped].map(n => Math.round(n * 1000) / 1000);
    };
    const [a, b] = [large('a'), large('b')];
    expect(cost([a, b])).toEqual([3, 0]);
    expect(cost([a, { ...b, visible: false }])).toEqual([2, 0]);
    expect(cost([a, b], 0.5)).toEqual([0.75, 0]);
    expect(cost([a, b], 1, { x: 0, y: 0, w: 100, h: 100 })).toEqual([0.03, 0]);
    expect(cost([a, makeAdjustment('n', NEGATIVE)])).toEqual([2, 1]);
    expect(cost([a, { ...b, clipped: true }])).toEqual([4, 0]);
    expect(cost([a, { ...b, clipped: true, blendMode: 'multiply' }])).toEqual([3, 1]);
    // A filter on a clipped layer takes a canvas of its own to make that on, and a loop.
    const filter = makeAdjustment('f', FILTER, { clipped: true });
    expect(cost([a, filter])).toEqual([3, 1]);
    expect(cost([a, { ...b, clipped: true }, filter])).toEqual([5, 1]);
    expect(cost([a, { ...b, clipped: true }, { ...filter, visible: false }])).toEqual([4, 0]);
    expect(cost([a, { ...b, parent: 'g' }, makeGroup('g')])).toEqual([3, 0]);
    expect(cost([a, { ...b, parent: 'g' }, makeGroup('g', { opacity: 0.5 })])).toEqual([6, 0]);
    expect(cost([a, { ...b, parent: 'g' }, makeGroup('g', { blendMode: 'normal' })])).toEqual([4, 0]);
  });

  it('is five times as much for an image that is resampled', () => {
    const layers = [large('a'), large('b'), { ...large('c'), visible: false }], cost = (resampled: (layer: Layer) => number) => stackCost(stackTree(layers), page, 1, resampled).drawn;
    expect([cost(() => 0), cost(({ id }) => (id === 'b' ? 1 : 0)), cost(({ id }) => (id === 'b' ? 2 : 0)), cost(({ id }) => (id === 'c' ? 1 : 0))]).toEqual([3, 7, 11, 3]);
  });

  it('is three times as much for a layer that is read, unless that is resampled', () => {
    const layers = [large('a'), large('b', { parent: 'g' }), makeGroup('g', { blendMode: 'normal' }), { ...large('c'), visible: false }, makeAdjustment('n', NEGATIVE)];
    const cost = (read: boolean, resampled?: (layer: Layer) => number) => stackCost(stackTree(layers), page, 1, resampled, read);
    expect([cost(false), cost(true), cost(true, ({ id }) => (id === 'b' ? 1 : 0))].map(({ drawn, looped }) => [drawn, looped])).toEqual([[4, 1], [8, 1], [10, 1]]);
  });

  it('counts a mask only where it is neither all nor nothing', () => {
    const mask = Mask.rect(1000, 1000, { x: 0, y: 0, w: 100, h: 1000 });
    const layers = [large('a', { mask: { mask, outside: 0, enabled: true, linked: true } })];
    const at = (rect: typeof page) => stackCost(stackTree(layers), rect);
    expect(at({ x: 600, y: 0, w: 100, h: 100 })).toEqual({ drawn: 0.01, looped: 0 });
    // Its bytes are read by the tile of the picture.
    expect(at(page).looped).toBeCloseTo(STACK_TILE * 1000 / 1e6);
  });
});
