import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Adjustment } from '../src/engine/adjustments.ts';
import { StackView, type StackViewHost } from '../src/components/stack-view.ts';
import { grown, stackTree } from '../src/engine/layer-tree.ts';
import { newLayerMask } from '../src/engine/layer-mask.ts';
import { Mask } from '../src/engine/mask.ts';
import { ellipsePoints, rasterise } from '../src/engine/mask-ops.ts';
import { Rng } from '../src/engine/rng.ts';
import { renderStack } from '../src/engine/stack-renderer.ts';
import { ReducedCopies, liveSource, type LiveContent } from '../src/engine/stack-source.ts';
import type { BlendMode } from '../src/engine/types.ts';
import { isPixelLayer, type AdjustmentLayer, type Layer, type PixelLayer } from '../src/types.ts';
import type { PixelRect } from '../src/utils/image-diff.ts';
import { makeAdjustment, makeCanvas, makeGroup, makeLayer } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';

// The kept picture of a stack with filters that look around, through whatever
// a drawing goes through: each time it is what is made of the layers anew, and
// so is what the far ones among the filters are kept their input in.

const W = 301, H = 221, PAGE: PixelRect = { x: 0, y: 0, w: W, h: H };

beforeEach(() => {
  installPixelCanvas({ averages: true });
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const read = (canvas: HTMLCanvasElement) => canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
/** By how many levels of 255 two pictures differ at the most. */
const apart = (a: Uint8ClampedArray, b: Uint8ClampedArray) => (a.length === b.length ? a.reduce((most, v, i) => Math.max(most, Math.abs(v - b[i])), 0) : Infinity);

/** A drawing, and what is under way on it as the canvas has that. */
function editor(seed: number, layers: Layer[]) {
  const rng = new Rng(seed), int = (n: number) => Math.floor(rng.next() * n), pick = <T,>(from: readonly T[]) => from[int(from.length)];
  const revisions = new Map<string, number>(), edits = new Map<string, PixelRect[] | null>();
  const s = { layers, live: null as LiveContent | null, isHeld: false };
  const host: StackViewHost = {
    layers: () => s.layers, size: () => ({ width: W, height: H }), revision: id => String(revisions.get(id) ?? 0),
    editsSince: (id, revision) => (Number(revision) === (revisions.get(id) ?? 0) - 1 ? edits.get(id) ?? null : null),
    live: () => s.live, held: () => s.isHeld, stroking: () => !!s.live, changed: () => undefined, onWhole: () => undefined,
  };
  const box = (most: number): PixelRect => {
    const w = 1 + int(most), h = 1 + int(most);
    return { x: int(W - w), y: int(H - h), w, h };
  };
  const colour = () => pick(['#c02040', '#20a0c0', '#101010', '#f0e0a0', '#ffffff']);
  const paint = (canvas: HTMLCanvasElement, { x, y, w, h }: PixelRect) => {
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = colour();
    ctx.fillRect(x, y, w, h);
  };
  const edited = (id: string, rects: PixelRect[] | null) => {
    revisions.set(id, (revisions.get(id) ?? 0) + 1);
    edits.set(id, rects);
  };
  const change = (id: string, to: Partial<Layer>) => { s.layers = s.layers.map(layer => (layer.id === id ? { ...layer, ...to } as Layer : layer)); };
  const adjustments = () => s.layers.filter((layer): layer is AdjustmentLayer => layer.kind === 'adjustment');
  return { s, host, int, pick, box, paint, edited, change, adjustments, pixels: () => s.layers.filter(isPixelLayer), any: () => pick(s.layers) };
}
type Editor = ReturnType<typeof editor>;

const MODES: BlendMode[] = ['normal', 'normal', 'multiply', 'screen', 'luminosity'];
const filter = (id: string, type: string, settings: Adjustment['settings'], rest: Partial<Omit<AdjustmentLayer, 'kind'>> = {}) => makeAdjustment(id, { type, settings }, rest);

/** Something of everything: filters near and far, over all and for a layer, masked, in a group, below and above each other. */
function drawing(): Layer[] {
  const half = { ...newLayerMask(W, H, null, false), mask: rasterise(W, H, ellipsePoints({ x: 30, y: 20, w: 200, h: 190 }), true) };
  const layers = [
    makeLayer(W, H, { id: 'paper' }), filter('blur 1', 'blur', { radius: 9 }, { mask: half }),
    makeLayer(W, H, { id: 'a', blendMode: 'multiply' }), filter('blur 2', 'blur', { radius: 3 }, { clipped: true }), makeLayer(W, H, { id: 'shading', clipped: true }), filter('blur 3', 'blur', { radius: 14 }, { clipped: true }),
    makeLayer(W, H, { id: 'b', parent: 'g', mask: half }), filter('cells', 'pixelate', { size: 13, keepOutline: true }, { parent: 'g' }), makeLayer(W, H, { id: 'c', parent: 'g' }), makeGroup('g', { opacity: 0.8 }),
    filter('sharp', 'sharpen', { amount: 70, radius: 1.5 }), makeLayer(W, H, { id: 'top' }), filter('glow', 'blur', { radius: 26 }, { blendMode: 'screen', opacity: 0.6 }),
  ];
  const rng = new Rng(5), int = (n: number) => Math.floor(rng.next() * n);
  for (const layer of layers) {
    if (!isPixelLayer(layer)) continue;
    const ctx = layer.canvas.getContext('2d')!;
    ctx.fillStyle = '#fbf6e8';
    if (layer.id === 'paper') ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 4; i++) {
      ctx.fillStyle = ['#c02040', '#20a0c0', '#101010', '#e0b040'][i];
      ctx.fillRect(int(W - 60), int(H - 60), 10 + int(90), 5 + int(60));
    }
  }
  return layers;
}

/** Steps of every kind that the picture has to find out about, each with a look at it now and then as frames would. */
function step(e: Editor, view: StackView, look: () => void) {
  const { s, int, pick, box, paint, edited, change } = e;
  const steps: (() => void)[] = [
    () => {
      // A stroke: with what is new of it each time, and in the end on its layer, or called off.
      const layer = pick(e.pixels()), stroke = makeCanvas(W, H), region: PixelRect[] = [], isErased = int(4) === 0;
      let fresh: PixelRect[] = [], n = 0;
      s.isHeld = true;
      s.live = { of: ({ id }) => (id === layer.id ? { pixels: {
        key: `stroke ${n}`, region, fresh: () => fresh.splice(0),
        draw: ctx => {
          ctx.save();
          if (isErased) ctx.globalCompositeOperation = 'destination-out';
          ctx.drawImage(stroke, 0, 0);
          ctx.restore();
        },
      } } : null) };
      for (n = 1; n < 2 + int(4); n++) {
        for (let i = 1 + int(2); i > 0; i--) {
          const at = box(40);
          paint(stroke, at);
          region.push(at);
          fresh.push(at);
        }
        if (int(4)) look();
      }
      const isCommitted = int(4) > 0, late = box(12);
      if (isCommitted) {
        // Its last dabs come with the release, and were never shown.
        if (int(2)) {
          paint(stroke, late);
          region.push(late);
          fresh.push(late);
        }
        const redo = fresh.splice(0), ctx = layer.canvas.getContext('2d')!;
        ctx.save();
        if (isErased) ctx.globalCompositeOperation = 'destination-out';
        ctx.drawImage(stroke, 0, 0);
        ctx.restore();
        edited(layer.id, [...region]);
        view.settle(layer, 'pixels', { redo });
      }
      s.live = null;
      s.isHeld = false;
    },
    () => {
      const { id, canvas } = pick(e.pixels()), at = box(70);
      paint(canvas, at);
      edited(id, int(3) ? [at] : null);
    },
    () => {
      const { id, adjustment } = pick(e.adjustments());
      change(id, { adjustment: { ...adjustment, settings: { ...adjustment.settings, radius: 1 + int(adjustment.type === 'blur' ? 40 : 4), size: 2 + int(30), amount: 20 + int(100), keepOutline: int(3) === 0 } } } as Partial<Layer>);
    },
    () => { change(e.any().id, { opacity: pick([1, 1, 0.5, 0]) }); },
    () => { change(e.any().id, { visible: int(4) > 0 }); },
    () => {
      const { id, kind } = e.any();
      change(id, { blendMode: kind === 'group' ? pick(['pass-through', 'normal', 'screen'] as const) : pick(MODES) } as Partial<Layer>);
    },
    () => {
      const layer = e.any(), { x, y, w, h } = box(200);
      change(layer.id, { mask: int(3) ? { ...newLayerMask(W, H, null, false), mask: rasterise(W, H, ellipsePoints({ x, y, w: w + 2, h: h + 2 }), true), enabled: int(5) > 0 } : undefined });
    },
    () => {
      const [first, ...rest] = s.layers, at = rest.findIndex(({ parent }) => parent === undefined);
      s.layers = int(2) ? [first, ...rest] : [...rest.slice(0, at + 1), first, ...rest.slice(at + 1)].filter(({ clipped }, i) => i || !clipped);
    },
  ];
  pick([...steps, steps[0], steps[0], steps[0], steps[1]])();
}

describe('the kept picture under filters that look around', () => {
  it.each([1, 2, 3])('is what the layers make anew, whatever is done (%i)', seed => {
    const e = editor(seed, drawing()), view = new StackView(e.host), ctx = makeCanvas(W, H).getContext('2d')!;
    const look = (visible = PAGE) => {
      view.draw(ctx, 1, visible);
      const anew = makeCanvas(W, H), { x, y, w, h } = visible;
      renderStack(anew.getContext('2d')!, stackTree(e.s.layers), visible, liveSource(W, H, e.s.live, e.s.layers));
      const shown = (view as any)._showsFull ? (view as any)._full.canvas as HTMLCanvasElement : null;
      if (shown) expect(apart(shown.getContext('2d')!.getImageData(x, y, w, h).data, anew.getContext('2d')!.getImageData(x, y, w, h).data)).toBe(0);
      return !!shown;
    };
    look();
    let looks = 0;
    for (let n = 0; n < 8; n++) {
      step(e, view, () => { looks += Number(look(e.int(3) ? PAGE : e.box(120))); });
      looks += Number(look());
      // A few pixels by themselves, for which there are the picture's cells.
      const part = e.box(20), [kept, anew] = [makeCanvas(W, H), makeCanvas(W, H)];
      view.drawPart(kept.getContext('2d')!, part);
      renderStack(anew.getContext('2d')!, stackTree(e.s.layers), part, liveSource(W, H, null, e.s.layers));
      expect(apart(read(kept), read(anew))).toBe(0);
    }
    expect(looks).toBeGreaterThan(6);
    view.free();
  }, 60_000);

  it.each([1, 2])('is that also reduced, with a picture of what lies under a stroke or without (%i)', seed => {
    const e = editor(seed + 10, drawing()), view = new StackView(e.host), ctx = makeCanvas(W, H).getContext('2d')!;
    // As where there is no room for the full one.
    (view as any)._fullPicture = () => null;
    let withBelow = 0;
    const look = () => {
      view.draw(ctx, 0.5, PAGE);
      const { _reduced: { picture, scale, _below } } = view as any, other = new StackView(e.host);
      (other as any)._fullPicture = () => null;
      other.draw(makeCanvas(W, H).getContext('2d')!, 0.5, PAGE);
      const anew = (other as any)._reduced;
      // (A part of a layer's copy is averaged here, all of it by the canvas.)
      if (anew.scale === scale) expect(apart(read(picture.canvas), read(anew.picture.canvas))).toBeLessThanOrEqual(1);
      if (_below) withBelow++;
      other.free();
    };
    look();
    for (let n = 0; n < 16; n++) {
      step(e, view, look);
      look();
    }
    expect(withBelow).toBeGreaterThan(3);
    view.free();
  });

  it('is made anew only as far as a change is carried, and a filter’s own look has nothing averaged again', () => {
    const e = editor(1, drawing()), view = new StackView(e.host), ctx = makeCanvas(W, H).getContext('2d')!, cells = () => (view as any)._cells;
    const made: string[] = [];
    view.draw(ctx, 1, PAGE);
    const watch = () => {
      made.length = 0;
      const { _grids: grids } = cells();
      for (const [id, grid] of grids) {
        if (grid.isWatched) continue;
        grid.isWatched = true;
        const { due } = grid.stale;
        grid.stale.due = function* (...at: unknown[]) { for (const box of due.apply(grid.stale, at)) { made.push(id); yield box; } };
      }
    };
    const after = (change: () => void) => {
      watch();
      change();
      view.draw(ctx, 1, PAGE);
      return [...new Set(made)].sort().join(', ');
    };
    const { change, s } = e, adjust = (id: string, settings: Record<string, unknown>) => change(id, { adjustment: { ...(s.layers.find(layer => layer.id === id) as AdjustmentLayer).adjustment, settings } } as Partial<Layer>);
    expect(after(() => adjust('glow', { radius: 25 }))).toBe('');
    expect(after(() => change('glow', { opacity: 0.3 }))).toBe('');
    // What is above it sees that it is another.
    expect(after(() => change('blur 3', { opacity: 0.3 }))).toBe('cells, glow');
    // Nor does what a layer is laid with matter to its own.
    expect(after(() => change('shading', { opacity: 0.5 }))).toBe('cells, glow');
    expect(after(() => {
      const layer = s.layers.find(({ id }) => id === 'shading') as PixelLayer;
      e.paint(layer.canvas, { x: 50, y: 50, w: 9, h: 9 });
      e.edited('shading', [{ x: 50, y: 50, w: 9, h: 9 }]);
    })).toBe('blur 3, cells, glow');
    // (A Blur four times as wide has other cells.)
    expect(after(() => adjust('blur 1', { radius: 40 }))).toBe('cells, glow');
    view.free();
  });

  it('says where a stroke under a filter shows', () => {
    const e = editor(1, [makeLayer(W, H, { id: 'a' }), filter('f', 'blur', { radius: 20 })]), view = new StackView(e.host), at = { x: 150, y: 100, w: 4, h: 4 };
    view.update(1, PAGE);
    e.paint((e.s.layers[0] as PixelLayer).canvas, at);
    e.edited('a', [at]);
    expect(view.update(1, PAGE)).toEqual([grown(e.s.layers, 'a', at)]);
    expect(view.update(1, PAGE)).toEqual([]);
    view.free();
  });
});

describe('a reduced picture', () => {
  // As 1025×1537 leaves a single pixel of the last column and row in a copy of 1/8, 1170 × 2532 a quarter and a half of one.
  const PAGES = [[265, 201], [274, 220], [296, 212]] as const, SCALES = [1 / 2, 1 / 4, 1 / 8];
  beforeEach(() => { installPixelCanvas({ averages: true }); });

  /** The mean of each `step`² pixels, with those at the end that of what is there. */
  function reduced(picture: Uint8ClampedArray, width: number, height: number, step: number) {
    const out: number[] = [];
    for (let y = 0; y < height; y += step) for (let x = 0; x < width; x += step) {
      const sum = [0, 0, 0, 0];
      let n = 0;
      for (let v = y; v < Math.min(height, y + step); v++) for (let u = x; u < Math.min(width, x + step); u++, n++) {
        const at = (v * width + u) * 4, a = picture[at + 3];
        for (let c = 0; c < 3; c++) sum[c] += picture[at + c] * a;
        sum[3] += a;
      }
      out.push(...sum.slice(0, 3).map(v => (sum[3] ? v / sum[3] : 0)), sum[3] / n);
    }
    return out;
  }

  /** How far apart they are over white: at most in the outermost pixels, and by the root of the mean square all over. */
  function distance(a: ArrayLike<number>, b: ArrayLike<number>, width: number) {
    const height = a.length / 4 / width;
    let edge = 0, squares = 0;
    for (let i = 0; i < a.length; i++) {
      const x = (i >> 2) % width, y = Math.floor((i >> 2) / width), c = i % 4, alpha = i - c + 3;
      const over = (from: ArrayLike<number>) => (c === 3 ? from[i] : from[i] * from[alpha] / 255 + 255 - from[alpha]);
      const off = Math.abs(over(a) - over(b));
      if (!x || !y || x === width - 1 || y === height - 1) edge = Math.max(edge, off);
      squares += off * off;
    }
    return { edge, rms: Math.sqrt(squares / a.length) };
  }

  /** Paper with a frame of 2 px, things across all four edges, and outermost pixels that are only half covered; and a layer that something is under way on. */
  function framed(width: number, height: number) {
    const paper = makeLayer(width, height, { id: 'paper' }), a = makeLayer(width, height, { id: 'a' }), ctx = paper.canvas.getContext('2d')!;
    const fill = (colour: string, x: number, y: number, w: number, h: number) => {
      ctx.fillStyle = colour;
      ctx.fillRect(x, y, w, h);
    };
    fill('#fbf6e8', 0, 0, width, height);
    fill('#c02040', width - 40, 30, 40, 50);
    fill('#20a0c0', 60, height - 25, 90, 25);
    fill('#e0b040', 0, 90, 35, 40);
    fill('#305020', 100, 0, 40, 20);
    fill('#101010', 0, 0, width, 2);
    fill('#101010', 0, height - 2, width, 2);
    fill('#101010', 0, 0, 2, height);
    fill('#101010', width - 2, 0, 2, height);
    const image = ctx.getImageData(0, 0, width, height);
    for (let i = 0; i < image.data.length; i += 4) {
      const x = (i / 4) % width, y = Math.floor(i / 4 / width);
      if (!x || !y || x === width - 1 || y === height - 1) image.data[i + 3] = 128;
    }
    ctx.putImageData(image, 0, 0);
    return [paper, a] as const;
  }

  it.each(PAGES.flatMap(page => SCALES.map(scale => [...page, scale] as const)))('of %i × %i at %f is the full one reduced, up to its edges, also under a Blur and with what is under way', (width, height, scale) => {
    const step = 1 / scale, [paper, a] = framed(width, height), copies = new ReducedCopies(width, height, scale);
    const across: PixelRect[] = [{ x: width - 30, y: height - 60, w: 30, h: 24 }, { x: 40, y: height - 9, w: 80, h: 9 }];
    const parts = across.map(({ w, h }) => makeCanvas(w, h));
    for (const part of parts) {
      const ctx = part.getContext('2d')!;
      ctx.fillStyle = '#7030a0';
      ctx.fillRect(0, 0, part.width, part.height);
    }
    const paint = (ctx: CanvasRenderingContext2D) => across.forEach(({ x, y }, i) => ctx.drawImage(parts[i], x, y));
    const page = { x: 0, y: 0, w: width, h: height }, all = { x: 0, y: 0, w: copies.width, h: copies.height };
    // A float or a shape is made whole at the scale it is asked for, and that is kept: it isn't to be made otherwise for the edge.
    const made = new Set<number>(), stroke = { key: 's', region: across, fresh: () => [], draw: paint };
    const float = { key: 'f', region: across, draw: (ctx: CanvasRenderingContext2D, _: PixelRect, scale: number) => { made.add(scale); paint(ctx); }, drawStrip: paint };
    for (const [what, live] of [['nothing', null], ['a stroke', stroke], ['a float', float]] as const) {
      const under = live && { of: ({ id }: Layer) => (id === 'a' ? { pixels: live } : null) };
      copies.live = under;
      copies.mark('a', null);
      for (const filters of [[], [filter('f', 'blur', { radius: 1.6 * step })], [filter('f', 'blur', { radius: 25 }), filter('g', 'pixelate', { size: 3 * step })]]) {
        const layers = [paper, a, ...filters], items = stackTree(layers), full = makeCanvas(width, height), small = makeCanvas(copies.width, copies.height);
        renderStack(full.getContext('2d')!, items, page, liveSource(width, height, under, layers));
        made.clear();
        renderStack(small.getContext('2d')!, items, all, copies);
        const { edge, rms } = distance(read(small), reduced(read(full), width, height, step), copies.width);
        expect(edge, `the edge with ${what} under ${filters.length}`).toBeLessThan(filters.length ? 5 : 3);
        expect(rms, `all with ${what} under ${filters.length}`).toBeLessThan(3);
        expect([...made]).toEqual(what === 'a float' ? [scale] : []);
      }
    }
  });
});
