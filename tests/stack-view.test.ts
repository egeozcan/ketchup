import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StackView, type StackViewHost } from '../src/components/stack-view.ts';
import type { Adjustment } from '../src/engine/adjustments.ts';
import { Mask } from '../src/engine/mask.ts';
import { loopWork, renderStack, type StackSource } from '../src/engine/stack-renderer.ts';
import type { LiveContent, LivePart } from '../src/engine/stack-source.ts';
import type { StackItem } from '../src/engine/layer-tree.ts';
import { isPixelLayer, type Layer } from '../src/types.ts';
import type { PixelRect } from '../src/utils/image-diff.ts';
import { makeAdjustment, makeGroup, makeLayer } from './helpers.ts';

// What of the kept picture is made again, when and at which scale. Nothing is
// drawn here: `renderStack` only notes what it is asked for, and canvases hold
// no pixels, so that documents can be as large as those the limits are about.

vi.mock('../src/engine/stack-renderer.ts', async original => ({ ...await original<object>(), renderStack: vi.fn() }));

/** Whether a canvas as large as the document can be had. */
let room = true;
/** The frames that are waited for, and the time. */
let frames: FrameRequestCallback[] = [], now = 0;
const tick = (ms = 16) => {
  now += ms;
  const due = frames;
  frames = [];
  for (const frame of due) frame(now);
};
/** That long goes by without a frame. */
const wait = (ms: number) => {
  now += ms;
  vi.advanceTimersByTime(ms);
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  room = true;
  frames = [];
  now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  loopWork.ms = loopWork.megapixels = 0;
  vi.mocked(renderStack).mockReset();
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => frames.push(frame));
  vi.stubGlobal('cancelAnimationFrame', () => { frames = []; });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return new Proxy({ canvas: this } as any, {
      get: (target, prop) => (prop in target ? target[prop]
        : prop === 'getImageData' ? (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4).fill(room ? 255 : 0) })
          : () => undefined),
    });
  } as typeof HTMLCanvasElement.prototype.getContext);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const page = (side: number): PixelRect => ({ x: 0, y: 0, w: side, h: side });
const area = (rects: readonly PixelRect[]) => rects.reduce((sum, { w, h }) => sum + w * h, 0);

/** A view of `layers` on a square document, and what it is asked for. */
function view(layers: Layer[], { side = 1024, scale = 1, visible = page(side) } = {}) {
  const revisions = new Map<string, number>(), edits = new Map<string, PixelRect[]>();
  const host = {
    layers, side, isHeld: false, isStroking: false,
    parts: {} as Record<string, { pixels?: LivePart; mask?: LivePart }>,
    whole: undefined as LiveContent['whole'],
    /** What is live as it would be committed, where that is another thing than what is quick to make. */
    exact: null as LiveContent | null,
    changed: vi.fn(),
    onWhole: vi.fn(),
  };
  const asked: StackViewHost = {
    layers: () => host.layers,
    size: () => ({ width: host.side, height: host.side }),
    revision: id => String(revisions.get(id) ?? 0),
    editsSince: (id, revision) => (edits.has(id) && Number(revision) === revisions.get(id)! - 1 ? edits.get(id)! : null),
    live: exact => (exact && host.exact ? host.exact : Object.keys(host.parts).length || host.whole ? { of: layer => host.parts[layer.id] ?? null, whole: host.whole } : null),
    held: () => host.isHeld,
    stroking: () => host.isStroking,
    changed: host.changed,
    onWhole: host.onWhole,
  };
  const stack = new StackView(asked), shown = vi.fn();
  const ctx = new Proxy({ drawImage: shown } as any, { get: (target, prop) => target[prop] ?? (() => undefined) }) as CanvasRenderingContext2D;
  const picture = { scale, visible };
  /** What has been made since this was asked last: at which scale, where (in document pixels), and of how many items of the top level. */
  const made = () => {
    const calls = vi.mocked(renderStack).mock.calls.map(([, items, { x, y, w, h }, source, { base } = {}]: [unknown, readonly StackItem[], PixelRect, StackSource, { base?: HTMLCanvasElement }?]) => {
      const scale = source.width / host.side;
      return { scale, rect: { x: x / scale, y: y / scale, w: w / scale, h: h / scale }, items: items.length, onBase: !!base };
    });
    vi.mocked(renderStack).mockClear();
    return calls;
  };
  return {
    host, stack, picture, made, ctx,
    draw() { stack.draw(ctx, picture.scale, picture.visible); },
    /** At which scale the picture drawn last was kept. */
    shows: () => (shown.mock.calls.at(-1)![0] as HTMLCanvasElement).width / host.side,
    /** The rectangles made by drawing now. */
    redone() { made(); stack.draw(ctx, picture.scale, picture.visible); return made().map(({ rect }) => rect); },
    /** The layer's pixels have changed, within `rects` if that is known. */
    edit(id: string, rects?: PixelRect[]) {
      revisions.set(id, (revisions.get(id) ?? 0) + 1);
      if (rects) edits.set(id, rects);
      else edits.delete(id);
    },
    /** Runs frames until the picture is made. */
    finish() {
      let n = 0;
      while (frames.length && n < 1000) { tick(); n++; }
      return n;
    },
  };
}

const multiply = { blendMode: 'multiply' } as const;
/** A base layer and one in Multiply on it. */
const two = (side = 1024) => [makeLayer(side, side, { id: 'a' }), makeLayer(side, side, { id: 'b', ...multiply })];
const at = (x: number, y: number, w = 10, h = 10): PixelRect => ({ x, y, w, h });
const part = (key: string, region: PixelRect[] | null, more: Partial<LivePart> = {}): LivePart => ({ key, region, draw: vi.fn(), ...more });

describe('what is made again', () => {
  it('is all of it at first, in tiles, and then nothing', () => {
    const v = view(two());
    v.draw();
    const first = v.made();
    expect(first.every(({ scale }) => scale === 1)).toBe(true);
    expect(area(first.map(({ rect }) => rect))).toBe(1024 * 1024);
    expect(first).toHaveLength(4);
    v.draw();
    v.picture.scale = 2;
    v.draw();
    expect(v.made()).toEqual([]);
    expect(frames).toHaveLength(0);
  });

  const everything = 1024 * 1024;
  const adjustment = { type: 'curves', channels: {} } as unknown as Adjustment;
  const cases: [string, (v: ReturnType<typeof view>, layers: any[]) => void, number][] = [
    // Undo writes into the layers, so what they were can't be read from them.
    ['visibility, written into the layer', (_, layers) => { layers[1].visible = false; }, everything],
    ['opacity, written into the layer', (_, layers) => { layers[1].opacity = 0.5; }, everything],
    ['a blend mode', (v, layers) => { v.host.layers = layers.map(l => (l.id === 'b' ? { ...l, blendMode: 'hue' } : l)); }, everything],
    ['a layer added', (v, layers) => { v.host.layers = [...layers, makeLayer(1024, 1024, { id: 'c' })]; }, everything],
    ['a layer gone', (v, layers) => { v.host.layers = layers.slice(0, 1); }, everything],
    ['the order', (v, layers) => { v.host.layers = [...layers].reverse(); }, everything],
    ['a layer clipped', (v, layers) => { v.host.layers = layers.map(l => (l.id === 'b' ? { ...l, clipped: true } : l)); }, everything],
    ['a layer put in a group', (v, layers) => { v.host.layers = [layers[0], { ...layers[1], parent: 'g' }, makeGroup('g')]; }, everything],
    ['a new canvas', (_, layers) => { layers[1].canvas = makeLayer(1024, 1024).canvas; }, everything],
    ['pixels, anywhere', v => v.edit('b'), everything],
    ['pixels, where that is known', v => v.edit('b', [at(10, 10), at(600, 600)]), 200],
    ['a mask', (_, layers) => { layers[1].mask = { mask: Mask.rect(1024, 1024, at(0, 0, 300, 300)), outside: 0, enabled: true, linked: true }; }, everything],
    ['another name', (v, layers) => { v.host.layers = layers.map(l => ({ ...l, name: 'other' })); }, 0],
    ['another array of the same layers', (v, layers) => { v.host.layers = [...layers]; }, 0],
  ];
  it.each(cases)('after %s', (_, change, expected) => {
    const layers = two(), v = view(layers);
    v.draw();
    change(v, layers);
    expect(area(v.redone())).toBe(expected);
    expect(v.redone()).toEqual([]);
  });

  it('is what an adjustment is set to', () => {
    const above = makeAdjustment('adjust', adjustment), v = view([...two(), above]);
    v.draw();
    v.host.layers = [...v.host.layers.slice(0, 2), { ...above, adjustment: { ...adjustment } as Adjustment }];
    expect(area(v.redone())).toBe(everything);
  });

  it('is only the tiles in which a mask differs, and nothing for one that is switched off', () => {
    const mask = (box: PixelRect) => ({ mask: Mask.rect(1024, 1024, box), outside: 0 as const, enabled: true, linked: true });
    const layers = two(), v = view(layers), b = layers[1];
    b.mask = mask(at(0, 0, 300, 100));
    v.draw();
    b.mask = mask(at(0, 0, 310, 100));
    // The first tile is covered to the same height by both, in one array each.
    expect(v.redone().every(({ y, h }) => y + h <= 256)).toBe(true);
    b.mask = { ...b.mask, enabled: false };
    expect(area(v.redone())).toBe(everything);
    b.mask = { ...mask(at(500, 500)), enabled: false };
    expect(v.redone()).toEqual([]);
  });

  it('is nothing for a layer that doesn\'t show, itself or in its group', () => {
    const inside = makeLayer(1024, 1024, { id: 'in', parent: 'g' }), hidden = makeLayer(1024, 1024, { id: 'h', visible: false });
    const v = view([...two(), inside, makeGroup('g', { visible: false }), hidden]);
    v.draw();
    v.edit('in');
    v.edit('h');
    inside.opacity = 0.3;
    hidden.blendMode = 'color';
    expect(v.redone()).toEqual([]);
    hidden.visible = true;
    expect(area(v.redone())).toBe(everything);
  });

  it('is what a new size of the document takes, as a new picture', () => {
    const v = view(two());
    v.draw();
    v.host.side = 512;
    v.host.layers = two(512);
    v.picture.visible = page(512);
    expect(area(v.redone())).toBe(512 * 512);
    expect(v.shows()).toBe(1);
  });

  it('is only what shows, the rest bit by bit while nothing is held', () => {
    const v = view(two(), { visible: at(0, 0, 300, 200) });
    v.draw();
    // Blocks of 256.
    expect(area(v.made().map(({ rect }) => rect))).toBe(512 * 256);
    v.finish();
    expect(area(v.made().map(({ rect }) => rect))).toBe(everything - 512 * 256);
    v.picture.visible = page(1024);
    expect(v.redone()).toEqual([]);
  });

  it('joins regions where that is no more to make', () => {
    const v = view(two());
    v.draw();
    v.edit('b', [at(10, 10, 20, 20), at(30, 10, 20, 20), at(700, 700)]);
    expect(v.redone()).toEqual([at(10, 10, 40, 20), at(700, 700)]);
  });
});

describe('what is live', () => {
  it('is made where it was and where it is, once for each state', () => {
    const v = view(two());
    v.draw();
    v.host.parts = { b: { pixels: part('1', [at(100, 100)]) } };
    expect(v.redone()).toEqual([at(100, 100)]);
    expect(v.redone()).toEqual([]);
    v.host.parts = { b: { pixels: part('2', [at(300, 300)]) } };
    expect(v.redone()).toEqual([at(100, 100), at(300, 300)]);
  });

  it('leaves as it was what it touched when it ends without a commit', () => {
    const v = view(two());
    v.draw();
    v.host.parts = { b: { pixels: part('1', [at(100, 100)]) } };
    v.draw();
    v.host.parts = {};
    expect(v.redone()).toEqual([at(100, 100)]);
    expect(v.redone()).toEqual([]);
  });

  it('of a stroke is only what is new; its commit adds the dabs of the release', () => {
    const v = view(two()), steps = [[at(10, 10)], [], [at(30, 10)]];
    v.draw();
    v.host.isHeld = v.host.isStroking = true;
    v.host.parts = { b: { pixels: part('stroke', null, { fresh: () => steps.shift() ?? [] }) } };
    expect([v.redone(), v.redone(), v.redone()]).toEqual([[at(10, 10)], [], [at(30, 10)]]);
    v.host.parts = {};
    v.host.isHeld = v.host.isStroking = false;
    v.edit('b', [at(10, 10, 40, 10)]);
    v.stack.settle(v.host.layers[1], 'pixels', { redo: [at(40, 10)] });
    expect(v.redone()).toEqual([at(40, 10)]);
    expect(frames).toHaveLength(0);
  });

  it('of a stroke that is called off is redone wherever it was', () => {
    const v = view(two()), steps = [[at(10, 10)], [at(300, 10)]];
    v.draw();
    v.host.parts = { b: { pixels: part('stroke', null, { fresh: () => steps.shift() ?? [] }) } };
    v.draw();
    v.draw();
    v.host.parts = {};
    expect(v.redone()).toEqual([at(10, 10), at(300, 10)]);
  });

  it('of a stroke laid anew is where it was and where it is, the hundredth time as the second, and only there redone when it goes', () => {
    const v = view(two()), place = (i: number) => at(i * 5, 100 + i % 2 * 300, 40, 40);
    v.draw();
    for (let i = 1; i <= 100; i++) {
      v.host.parts = { b: { pixels: part('stroke', [place(i)], { fresh: () => (i > 1 ? [place(i - 1), place(i)] : [place(i)]), relaid: true }) } };
      const redone = v.redone();
      if (i > 1) expect(redone).toEqual([place(i - 1), place(i)]);
    }
    v.host.parts = {};
    expect(v.redone()).toEqual([place(100)]);
  });

  it('isn\'t made again at its commit if that is what showed, but later where it may be rounded otherwise', () => {
    const v = view(two());
    v.draw();
    const show = (key: string) => {
      v.host.parts = { b: { pixels: part(key, [at(100, 100)]) } };
      v.draw();
      v.host.parts = {};
      v.edit('b', [at(100, 100)]);
    };
    show('shape');
    v.stack.settle(v.host.layers[1], 'pixels', { key: 'shape' });
    expect(v.redone()).toEqual([]);
    expect(frames).toHaveLength(0);
    show('float');
    v.stack.settle(v.host.layers[1], 'pixels', { key: 'float', rough: true });
    expect(v.redone()).toEqual([]);
    v.finish();
    expect(v.made().map(({ rect }) => rect)).toEqual([at(0, 0, 256, 256)]);
    expect(v.host.changed).toHaveBeenCalledTimes(1);
  });

  it('is made again at its commit if something else was committed than showed', () => {
    const v = view(two());
    v.draw();
    v.host.parts = { b: { pixels: part('before', [at(100, 100)]) } };
    v.draw();
    v.host.parts = {};
    v.edit('b', [at(100, 100, 50, 50)]);
    v.stack.settle(v.host.layers[1], 'pixels', { key: 'after' });
    expect(v.redone()).toEqual([at(100, 100, 50, 50)]);
  });

  it('isn\'t settled for a layer that has nothing live', () => {
    const v = view(two());
    v.draw();
    v.edit('b', [at(5, 5)]);
    v.stack.settle(v.host.layers[1], 'pixels', {});
    expect(v.redone()).toEqual([at(5, 5)]);
  });

  it('on a mask is made where it is', () => {
    const layers = two(), v = view(layers);
    layers[1].mask = { mask: Mask.rect(1024, 1024, at(0, 0, 300, 300)), outside: 0, enabled: true, linked: true };
    v.draw();
    v.host.parts = { b: { mask: part('1', [at(100, 100)]) } };
    expect(v.redone()).toEqual([at(100, 100)]);
    v.host.parts = {};
    layers[1].mask = { ...layers[1].mask!, mask: Mask.rect(1024, 1024, at(0, 0, 320, 320)) };
    v.stack.settle(layers[1], 'mask', { key: '1' });
    expect(v.redone()).toEqual([]);
  });

  it('is made anywhere for an item that goes by a matrix, for each matrix', () => {
    const v = view(two());
    v.draw();
    v.host.whole = { id: 'b', matrix: new DOMMatrix([1, 0, 0, 1, 5, 0]) };
    expect(area(v.redone())).toBe(1024 * 1024);
    expect(v.redone()).toEqual([]);
    v.host.whole = { id: 'b', matrix: new DOMMatrix([1, 0, 0, 1, 9, 0]) };
    expect(area(v.redone())).toBe(1024 * 1024);
    v.host.whole = undefined;
    expect(area(v.redone())).toBe(1024 * 1024);
  });
});

it('forgets nothing of a change that lies within a larger one only as far as can be seen', () => {
  const v = view([makeLayer(1, 1, { id: 'a' }), makeLayer(1, 1, { id: 'b', ...multiply })], { visible: at(0, 0, 512, 1024) });
  v.draw();
  v.finish();
  const small = at(400, 10, 200, 10);
  v.edit('b', [small, at(0, 0, 512, 600)]);
  expect(v.redone()).toContainEqual(small);
  v.edit('b', [at(400, 10, 100, 10), at(0, 0, 512, 600)]);
  expect(area(v.redone())).toBe(512 * 768);
});

describe('layers that go together', () => {
  const matrix = (x: number) => new DOMMatrix([1, 0, 0, 1, x, 0]);
  /** A group of two layers and what lies on it, as large as is said. */
  const group = (side: number, rest: Parameters<typeof makeLayer>[2] = {}) => view([
    makeLayer(1, 1, { id: 'a' }), makeLayer(1, 1, { id: 'b', parent: 'g', ...rest }), makeLayer(1, 1, { id: 'c', parent: 'g' }),
    makeGroup('g', { mask: { mask: Mask.rect(side, side, at(0, 0, 300, 300)), outside: 0, enabled: true, linked: true } }), makeLayer(1, 1, { id: 'd', ...multiply }),
  ], { side, scale: side > 1024 ? 0.2 : 1 });
  const going = (key: string, x: number): LiveContent => {
    const part: LivePart = { key, region: null, offset: { x, y: 0 } }, parts: Record<string, { pixels?: LivePart; mask?: LivePart }> = { b: { pixels: part }, c: { pixels: part }, g: { mask: part } };
    return { of: ({ id }) => parts[id] ?? null, whole: { id: 'g', matrix: matrix(x) } };
  };
  const show = (v: ReturnType<typeof view>, live: LiveContent | null) => {
    v.host.parts = live ? Object.fromEntries(['b', 'c', 'g'].map(id => [id, live.of({ id } as Layer)!])) : {};
    v.host.whole = live?.whole;
  };
  /** They are where they were shown: on other canvases, and with another mask. */
  const letGo = (v: ReturnType<typeof view>) => {
    show(v, null);
    for (const layer of v.host.layers) {
      if (layer.id === 'g') layer.mask = { ...layer.mask!, mask: Mask.rect(v.host.side, v.host.side, at(9, 0, 300, 300)) };
      if (!('canvas' in layer) || layer.parent !== 'g') continue;
      layer.canvas = document.createElement('canvas');
      v.edit(layer.id);
    }
  };

  it('are shown as they were let go of, without being made again', () => {
    const v = group(1024), live = going('9', 9);
    v.draw();
    show(v, live);
    expect(area(v.redone())).toBe(1024 * 1024);
    letGo(v);
    v.stack.settleAll(live);
    expect(v.redone()).toEqual([]);
    expect(frames).toHaveLength(0);
    // The next change is one of its own.
    v.edit('b', [at(5, 5)]);
    expect(v.redone()).toEqual([at(5, 5)]);
  });

  it('are made once for a frame, though each names where it was and is', () => {
    const v = group(1024), part = (x: number): LivePart => ({ key: String(x), region: [at(100, 100, 300, 300), at(100 + x, 100, 300, 300)], offset: { x, y: 0 } });
    v.draw();
    for (const x of [30, 60]) {
      v.host.parts = { b: { pixels: part(x) }, c: { pixels: part(x) } };
      v.host.whole = { id: 'g', matrix: matrix(x) };
      expect(area(v.redone())).toBe(1024 * 1024);
    }
  });

  it('are made again if they were let go of elsewhere than they showed', () => {
    const v = group(1024);
    v.draw();
    show(v, going('8', 8));
    v.draw();
    letGo(v);
    v.stack.settleAll(going('9', 9));
    expect(area(v.redone())).toBe(1024 * 1024);
  });

  it('stay in the reduced picture as they are until the full one is there', () => {
    const v = group(6144), live = going('9', 9);
    v.draw();
    v.host.isHeld = true;
    show(v, going('5', 5));
    v.draw();
    show(v, live);
    v.draw();
    expect(v.shows()).toBeLessThan(1);
    v.host.isHeld = false;
    letGo(v);
    v.stack.settleAll(live);
    v.made();
    v.draw();
    expect([v.made(), v.shows() < 1]).toEqual([[], true]);
    v.finish();
    v.draw();
    expect(v.shows()).toBe(1);
  });

  it('take five times as long as others by themselves, but not as one image', () => {
    const scale = (rest: Parameters<typeof makeLayer>[2]) => {
      const v = group(4096, rest);
      v.host.isHeld = true;
      v.draw();
      show(v, going('5', 5));
      v.draw();
      return v.shows();
    };
    expect(scale({})).toBe(0.25);
    // Unlinked, its mask stays where it is, so each has to be moved by itself.
    expect(scale({ mask: { mask: Mask.rect(4096, 4096, at(0, 0, 300, 300)), outside: 0, enabled: true, linked: false } })).toBe(0.125);
  });

  it('are given whole as they will be, not as they are shown for being quick', () => {
    const v = view(two()), part = (key: string): LiveContent => ({ of: ({ id }) => (id === 'b' ? { pixels: { key, region: null, draw: vi.fn() } } : null) });
    v.draw();
    v.host.parts = { b: part('quick').of(v.host.layers[1])! };
    v.draw();
    v.made();
    v.host.exact = part('quick');
    v.stack.drawWhole(v.ctx);
    expect(v.made()).toEqual([]);
    v.host.exact = part('exact');
    v.stack.drawWhole(v.ctx);
    expect(v.made()).toEqual([{ scale: 1, rect: page(1024), items: 2, onBase: false }]);
    expect(v.redone()).toEqual([]);
  });
});

describe('the full picture or a reduced one', () => {
  const SIDE = 4096;
  /** `n` layers of 16.8 million pixels each, all of them in the view, and Multiply on top. */
  const many = (n: number) => Array.from({ length: n }, (_, i) => makeLayer(1, 1, { id: `l${i}`, ...(i === n - 1 ? multiply : {}) }));
  const large = (n: number, scale = 0.2) => view(many(n), { side: SIDE, scale });
  const opacity = (v: ReturnType<typeof view>, value: number, i = 1) => {
    v.host.layers = v.host.layers.map((l, at) => (at === i ? { ...l, opacity: value } : l));
  };

  it('takes four frames\' time for a single change, not five', () => {
    // The page once more, for clearing it: 3 × 16.8 are 50 million pixels, 4 × 16.8 are 67.
    const within = large(2), beyond = large(3);
    within.draw();
    expect(within.shows()).toBe(1);
    beyond.draw();
    expect(beyond.shows()).toBeLessThan(1);
  });

  it('takes one frame\'s time in a drag', () => {
    const v = large(2);
    v.draw();
    v.host.isHeld = true;
    v.made();
    opacity(v, 0.5);
    v.draw();
    expect(v.shows()).toBeLessThan(1);
    expect(v.made().every(({ scale }) => scale < 1)).toBe(true);
  });

  it('keeps to one picture throughout a drag, and lets the full one follow when it ends', () => {
    const v = large(3);
    v.draw();
    v.finish();
    v.draw();
    expect(v.shows()).toBe(1);
    v.host.isHeld = true;
    const scales = new Set<number>();
    for (const value of [0.9, 0.5, 1, 0.7]) {
      opacity(v, value);
      v.draw();
      scales.add(v.shows());
    }
    expect(scales.size).toBe(1);
    const [reduced] = scales;
    expect(reduced).toBeLessThan(1);
    // Held still for a moment, it goes on as it is.
    v.made();
    tick();
    wait(100);
    tick();
    v.draw();
    expect(v.made()).toEqual([]);
    expect(v.shows()).toBe(reduced);

    v.host.isHeld = false;
    vi.advanceTimersByTime(100);
    v.host.changed.mockClear();
    v.finish();
    const made = v.made();
    expect(area(made.filter(({ scale }) => scale === 1).map(({ rect }) => rect))).toBe(SIDE * SIDE);
    expect(v.host.changed).toHaveBeenCalled();
    v.draw();
    expect(v.shows()).toBe(1);
    expect(v.made()).toEqual([]);
  });

  it('lets the full one follow while a slider that is held rests, too, and is the reduced one again as it goes on', () => {
    const v = large(3);
    v.draw();
    v.finish();
    v.host.isHeld = true;
    for (const value of [0.9, 0.5]) {
      opacity(v, value);
      v.draw();
      expect(v.shows()).toBeLessThan(1);
      v.made();
      tick();
      wait(100);
      tick();
      expect(v.made()).toEqual([]);
      wait(100);
      v.host.changed.mockClear();
      v.finish();
      expect(area(v.made().filter(({ scale }) => scale === 1).map(({ rect }) => rect))).toBe(SIDE * SIDE);
      expect(v.host.changed).toHaveBeenCalled();
      v.draw();
      expect(v.shows()).toBe(1);
    }
  });

  it('stays the reduced one while what is live rests, which goes on with the least move', () => {
    const v = large(3);
    v.draw();
    v.finish();
    v.host.isHeld = true;
    v.host.parts = { [v.host.layers[1].id]: { pixels: part('moved', null) } };
    v.draw();
    expect(v.shows()).toBeLessThan(1);
    v.made();
    for (let i = 0; i < 5; i++) { tick(); wait(100); }
    v.draw();
    expect([v.made(), v.shows() < 1]).toEqual([[], true]);
  });

  it('makes the full one at once when a drag ends if that takes four frames\' time, not five', () => {
    for (const [n, drawn, atOnce] of [[2, true, true], [2, false, true], [3, true, false], [3, false, false]] as const) {
      const v = large(n);
      v.draw();
      v.host.isHeld = true;
      opacity(v, 0.5);
      v.draw();
      expect(v.shows()).toBeLessThan(1);
      v.host.isHeld = false;
      v.host.changed.mockClear();
      if (drawn) {
        v.draw();
        expect(v.shows() === 1).toBe(atOnce);
        continue;
      }
      // Nothing has it drawn at the release: the first frame that notices asks for it.
      v.made();
      vi.advanceTimersByTime(100);
      tick();
      expect([v.host.changed.mock.calls.length, v.made().some(({ scale }) => scale === 1)]).toEqual(atOnce ? [1, false] : [0, true]);
    }
  });

  it('is never coarser than half the view, and never finer than a half', () => {
    for (const [scale, coarsest] of [[1, 0.5], [0.5, 0.25], [0.12, 0.0625]]) {
      const v = large(40, scale);
      v.host.isHeld = true;
      v.draw();
      expect(v.shows()).toBeGreaterThanOrEqual(coarsest);
      expect(v.shows()).toBeLessThanOrEqual(0.5);
    }
  });

  it('is only as fine as the copies of the layers have room, however little of it shows', () => {
    // 40 layers of 16.8 million pixels at a quarter would be 42 million.
    const v = large(40, 0.2);
    v.host.isHeld = true;
    v.picture.visible = at(0, 0, 1000, 1000);
    v.draw();
    expect(v.shows()).toBe(0.125);
  });

  it('becomes as fine as the view before the full one is made', () => {
    const v = large(30, 0.4);
    v.host.isHeld = true;
    v.draw();
    const first = v.shows();
    expect(first).toBeLessThan(0.4);
    v.host.isHeld = false;
    v.draw();
    let finer = 0;
    v.host.changed.mockImplementation(() => { v.draw(); finer ||= v.shows(); });
    v.finish();
    expect(finer).toBe(0.5);
    expect(v.shows()).toBe(1);
  });

  it('stays the full one for a stroke, however much that takes', () => {
    const v = large(30);
    v.draw();
    v.finish();
    v.draw();
    expect(v.shows()).toBe(1);
    v.host.isHeld = v.host.isStroking = true;
    v.host.parts = { l1: { pixels: { key: 's', region: null, fresh: () => [at(0, 0, 2000, 2000)], draw: vi.fn() } } };
    v.draw();
    expect(v.shows()).toBe(1);
  });

  it('stays the full one for a stroke that a filter carries on, unless a frame would take more than four of them', () => {
    const blur = makeAdjustment('blur', { type: 'blur', settings: { radius: 2 } });
    // The filter over the layer that is painted on, or below it, where it has nothing to do with the stroke.
    for (const [layers, side, scale] of [
      [[...many(3), blur], 200, 1], [[...many(3), blur], 2000, 'less'], [[many(1)[0], blur, ...many(3).slice(1)], 2000, 1],
    ] as [Layer[], number, 1 | 'less'][]) {
      const v = view(layers, { side: SIDE, scale: 0.2 });
      v.draw();
      v.finish();
      v.draw();
      expect(v.shows()).toBe(1);
      v.host.isHeld = v.host.isStroking = true;
      const { id } = layers.filter(isPixelLayer).at(-1)!;
      v.host.parts = { [id]: { pixels: { key: 's', region: null, fresh: () => [at(0, 0, side, side)], draw: vi.fn() } } };
      v.draw();
      expect(v.shows() === 1 ? 1 : 'less').toBe(scale);
      // It is whole again once the pointer is up and there was time for it.
      v.host.isHeld = v.host.isStroking = false;
      v.host.parts = {};
      v.edit(id);
      v.draw();
      v.finish();
      v.draw();
      expect(v.shows()).toBe(1);
    }
  });

  it('shows a stroke that is begun while the full one follows on the reduced one, at once', () => {
    const v = large(3);
    v.draw();
    expect(v.shows()).toBeLessThan(1);
    const scale = v.shows();
    v.host.isHeld = v.host.isStroking = true;
    v.made();
    v.host.parts = { l1: { pixels: { key: 's', region: null, fresh: () => [at(0, 0, 64, 64)], draw: vi.fn() } } };
    v.draw();
    expect(v.shows()).toBe(scale);
    const made = v.made();
    expect(made.every(made => made.scale === scale)).toBe(true);
    // The layer below is made once for this drag, and the stroke's layer and what is above it where the stroke is.
    expect(area(made.filter(({ onBase }) => !onBase).map(({ rect }) => rect))).toBe(SIDE * SIDE);
    expect(made.filter(({ onBase }) => onBase)).toEqual([{ scale, rect: at(0, 0, 64, 64), items: 2, onBase: true }]);
  });

  it('counts loops by how long they take here, and not as nothing where the clock stands still', () => {
    const curves = makeAdjustment('adjust', { type: 'curves', channels: {} } as unknown as Adjustment);
    const drag = (msPerMegapixel: number) => {
      const v = view([...two(2048), curves], { side: 2048, scale: 0.5 });
      vi.mocked(renderStack).mockImplementation((_, __, { w, h }) => {
        loopWork.megapixels += w * h / 1e6;
        loopWork.ms += w * h / 1e6 * msPerMegapixel;
      });
      v.draw();
      v.finish();
      v.draw();
      expect(v.shows()).toBe(1);
      v.host.isHeld = true;
      /** How large a change is still made at once, in rows of 1000 pixels. */
      const fits = (rows: number) => {
        v.edit('a', [at(0, 0, 1000, rows)]);
        v.draw();
        return v.shows() === 1;
      };
      return fits;
    };
    // Every million pixels take 3 of a frame's 16 million to draw, and 8 of its 24 ms in the topmost layer's loops, even if those seem to take none.
    let fits = drag(0);
    expect(fits(1500)).toBe(true);
    fits = drag(0);
    expect(fits(1900)).toBe(false);
    // A slow machine: 40 ms for them.
    fits = drag(40);
    expect(fits(400)).toBe(true);
    expect(fits(700)).toBe(false);
  });

  it('does not take what a small change costs for how long a large one takes', () => {
    const v = view([...two(), makeAdjustment('adjust', { type: 'curves', channels: {} } as unknown as Adjustment)]);
    // Reading and writing back take a moment, however little it is.
    vi.mocked(renderStack).mockImplementation((_, __, { w, h }) => {
      loopWork.megapixels += w * h / 1e6;
      loopWork.ms += 0.5 + w * h / 1e6 * 10;
    });
    v.draw();
    v.edit('a', [at(10, 10, 3, 2)]);
    v.draw();
    v.edit('a');
    v.draw();
    expect(v.shows()).toBe(1);
  });

  it('is always a reduced one where the full one has no room', () => {
    const roomy = view(two());
    roomy.draw();
    expect(roomy.stack.cramped).toBe(false);
    room = false;
    const v = view(two());
    v.draw();
    expect([v.shows(), v.stack.cramped]).toEqual([0.5, true]);
    v.finish();
    v.draw();
    expect(v.shows()).toBe(0.5);
    // What wants it whole has it made of the layers.
    v.made();
    v.stack.drawWhole(v.ctx);
    expect(v.made()).toEqual([{ scale: 1, rect: page(1024), items: 2, onBase: false }]);
  });

  it('makes only what is changing and what is above it in a drag', () => {
    const v = large(6);
    v.draw();
    v.finish();
    v.host.isHeld = true;
    opacity(v, 0.5, 4);
    v.draw();
    v.made();
    opacity(v, 0.4, 4);
    v.draw();
    const made = v.made();
    expect(made.length).toBeGreaterThan(0);
    expect(made.every(({ items, onBase }) => items === 2 && onBase)).toBe(true);
    // Something lower joins in.
    opacity(v, 0.4, 1);
    v.draw();
    v.made();
    opacity(v, 0.3, 1);
    v.draw();
    expect(v.made().every(({ items }) => items === 5)).toBe(true);
  });
});

describe('making it bit by bit', () => {
  const SIDE = 4096;
  const layers = () => Array.from({ length: 5 }, (_, i) => makeLayer(1, 1, { id: `l${i}`, ...(i ? multiply : {}) }));
  /** The first frames after the reduced picture came up: how many million pixels of the page each made. */
  const slices = (v: ReturnType<typeof view>, gaps: number[]) => gaps.map(gap => {
    v.made();
    tick(gap);
    return area(v.made().map(({ rect }) => rect)) / 1e6;
  });

  it('takes more at a time while frames come in time, and less when they are late', () => {
    const v = view(layers(), { side: SIDE, scale: 0.2 });
    v.draw();
    const [first, second, third, , late, later] = slices(v, [16, 16, 16, 16, 60, 60]);
    expect(first).toBeGreaterThan(0);
    expect(second).toBeGreaterThan(first);
    expect(third).toBeLessThanOrEqual(second * 1.01);
    expect(late).toBeLessThan(third);
    expect(later).toBeLessThan(late);
    expect(later).toBeGreaterThan(0);
  });

  it('waits while anything is held, and goes on afterwards', () => {
    const v = view(layers(), { side: SIDE, scale: 0.2 });
    v.draw();
    tick();
    v.host.isHeld = true;
    v.made();
    for (let i = 0; i < 10; i++) { tick(); vi.advanceTimersByTime(50); }
    expect(v.made()).toEqual([]);
    v.host.isHeld = false;
    vi.advanceTimersByTime(100);
    tick();
    expect(v.made().length).toBeGreaterThan(0);
  });

  it('begins with what shows', () => {
    const v = view(layers(), { side: SIDE, scale: 1, visible: at(2048, 2048, 1000, 800) });
    v.host.isHeld = true;
    // Too much for a frame of a drag.
    v.host.layers = [...v.host.layers, ...Array.from({ length: 30 }, (_, i) => makeLayer(1, 1, { id: `m${i}`, ...multiply }))];
    v.draw();
    v.host.isHeld = false;
    vi.advanceTimersByTime(100);
    v.made();
    tick();
    expect(v.made().filter(({ scale }) => scale === 1).every(({ rect }) => rect.x >= 2048 && rect.y >= 2048)).toBe(true);
  });

  it('takes a change on the way into account', () => {
    const v = view(layers(), { side: SIDE, scale: 0.2 });
    v.draw();
    v.finish();
    v.draw();
    v.edit('l1', [at(3000, 3000, 900, 900)]);
    v.picture.visible = at(0, 0, 100, 100);
    v.draw();
    v.made();
    v.finish();
    const rects = v.made().map(({ rect }) => rect);
    expect(rects.some(({ x, y }) => x >= 2816 && y >= 2816)).toBe(true);
    expect(area(rects)).toBeLessThan(2e6);
  });

  it('ends with the picture', () => {
    const v = view(layers(), { side: SIDE, scale: 0.2 });
    v.draw();
    expect(v.stack.active).toBe(true);
    v.stack.free();
    expect(v.stack.active).toBe(false);
    expect(frames).toHaveLength(0);
    v.made();
    tick();
    vi.advanceTimersByTime(5000);
    expect(v.made()).toEqual([]);
  });
});

describe('where the picture shown is another than last time', () => {
  const told = (v: ReturnType<typeof view>) => v.stack.update(v.picture.scale, v.picture.visible);

  it('is anywhere at first, nowhere without a change, and else where that is, for each frame once', () => {
    const v = view(two());
    expect(told(v)).toBeNull();
    expect(told(v)).toEqual([]);
    v.edit('b', [at(10, 10), at(600, 600)]);
    expect(told(v)).toEqual([at(10, 10), at(600, 600)]);
    expect(told(v)).toEqual([]);
    v.host.layers = [v.host.layers[0], { ...v.host.layers[1], opacity: 0.5 }];
    expect(told(v)).toBeNull();
    // Drawing it is asking, too.
    v.edit('b', [at(10, 10)]);
    v.draw();
    expect(told(v)).toEqual([]);
  });

  it('is where what is live was and is, and what its commit still changes', () => {
    const v = view(two());
    v.draw();
    v.host.parts = { b: { pixels: part('1', [at(100, 100)]) } };
    expect(told(v)).toEqual([at(100, 100)]);
    v.host.parts = { b: { pixels: part('2', [at(300, 300)]) } };
    expect(told(v)).toEqual([at(100, 100), at(300, 300)]);
    v.host.parts = {};
    v.edit('b', [at(300, 300)]);
    v.stack.settle(v.host.layers[1], 'pixels', { key: '2' });
    expect(told(v)).toEqual([]);
    const steps = [[at(10, 10)], [at(30, 10)]];
    v.host.parts = { b: { pixels: part('stroke', null, { fresh: () => steps.shift() ?? [] }) } };
    expect([told(v), told(v)]).toEqual([[at(10, 10)], [at(30, 10)]]);
    v.host.parts = {};
    v.edit('b', [at(10, 10, 40, 10)]);
    v.stack.settle(v.host.layers[1], 'pixels', { redo: [at(40, 10)] });
    expect(told(v)).toEqual([at(40, 10)]);
  });

  it('is told though somebody else has looked in between, who gets a part of it', () => {
    const v = view(two());
    v.draw();
    v.edit('b', [at(10, 10)]);
    expect(v.stack.isMade(at(500, 500))).toBe(true);
    expect(told(v)).toEqual([at(10, 10)]);
  });

  it('is anywhere where the commit may have rounded it otherwise, once that is made again', () => {
    const v = view(two());
    v.draw();
    v.host.parts = { b: { pixels: part('float', [at(100, 100)]) } };
    v.draw();
    v.host.parts = {};
    v.edit('b', [at(100, 100)]);
    v.stack.settle(v.host.layers[1], 'pixels', { key: 'float', rough: true });
    expect(told(v)).toEqual([]);
    v.finish();
    expect(v.host.changed).toHaveBeenCalledTimes(1);
    expect(told(v)).toBeNull();
  });

  it('is anywhere when it is a coarser picture or a finer one, and in a coarse one reaches two of its pixels further', () => {
    const layers = Array.from({ length: 3 }, (_, i) => makeLayer(1, 1, { id: `l${i}`, ...(i === 2 ? multiply : {}) }));
    const v = view(layers, { side: 4096, scale: 0.2 });
    v.draw();
    v.finish();
    v.draw();
    expect([told(v), v.shows()]).toEqual([[], 1]);
    v.host.isHeld = true;
    v.host.layers = layers.map(l => (l.id === 'l1' ? { ...l, opacity: 0.5 } : l));
    expect(told(v)).toBeNull();
    v.draw();
    const by = 2 / v.shows();
    expect(by).toBeGreaterThan(2);
    v.edit('l1', [at(1000, 1000)]);
    expect(told(v)).toEqual([at(1000 - by, 1000 - by, 10 + 2 * by, 10 + 2 * by)]);
    v.host.isHeld = false;
    v.finish();
    expect(told(v)).toBeNull();
    v.draw();
    expect([told(v), v.shows()]).toEqual([[], 1]);
  });
});

describe('the picture for others', () => {
  it('is given whole with what isn\'t up to date made first', () => {
    const v = view(two(), { visible: at(0, 0, 100, 100) });
    v.draw();
    v.made();
    v.stack.drawWhole(v.ctx);
    expect(area(v.made().map(({ rect }) => rect))).toBe(1024 * 1024 - 256 * 256);
    v.stack.drawWhole(v.ctx);
    expect(v.made()).toEqual([]);
  });

  it('is given in part without making any of it', () => {
    const v = view(two());
    v.draw();
    v.edit('b');
    v.made();
    v.stack.drawPart(v.ctx, at(5, 6, 7, 8));
    expect(v.made()).toEqual([{ scale: 1, rect: at(5, 6, 7, 8), items: 2, onBase: false }]);
    // Still out of date.
    expect(area(v.redone())).toBe(1024 * 1024);
  });

  it('is given as it is only where that is right, and says when all of a large one is', () => {
    const v = view(two());
    expect(v.stack.drawMade(v.ctx, at(5, 6, 7, 8))).toBe(false);
    v.draw();
    v.made();
    expect(v.stack.drawMade(v.ctx, at(5, 6, 7, 8))).toBe(true);
    v.edit('b', [at(300, 300, 10, 10)]);
    expect(v.stack.drawMade(v.ctx, at(300, 300, 100, 100))).toBe(false);
    expect(v.stack.drawMade(v.ctx, at(600, 300, 100, 100))).toBe(true);
    expect(v.made()).toEqual([]);
    // What is made at once needs no telling.
    v.draw();
    expect(v.host.onWhole).not.toHaveBeenCalled();
    // One that follows bit by bit does, once at its end.
    const layers = [0, 1, 2, 3, 4, 5].map(i => makeLayer(1, 1, { id: `l${i}`, ...(i === 5 ? multiply : {}) })), large = view(layers, { side: 4096, scale: 0.2 });
    large.draw();
    expect(large.stack.drawMade(large.ctx, page(4096))).toBe(false);
    expect(large.host.onWhole).not.toHaveBeenCalled();
    large.finish();
    expect(large.host.onWhole).toHaveBeenCalledTimes(1);
    expect(large.stack.drawMade(large.ctx, page(4096))).toBe(true);
  });

  it('is given small from the full one if that is right, else from reduced layers', () => {
    const v = view(two());
    v.draw();
    v.made();
    v.stack.drawReduced(v.ctx, 100, 100);
    expect(v.made()).toEqual([]);
    expect(v.shows()).toBe(1);
    v.edit('b');
    v.stack.drawReduced(v.ctx, 100, 100);
    expect(v.shows()).toBe(0.125);
    expect(v.made().every(({ scale }) => scale === 0.125)).toBe(true);
    // Again, with only what is new.
    v.edit('b', [at(0, 0, 64, 64)]);
    v.stack.drawReduced(v.ctx, 100, 100);
    expect(v.made()).toEqual([{ scale: 0.125, rect: at(0, 0, 64, 64), items: 2, onBase: false }]);
  });

  it('is given small with grain as it is when it is reduced, which one in place of the full one has as strong as that', () => {
    const v = view([...two(8192), makeAdjustment('n', { type: 'noise', settings: { amount: 40, colour: false } } as Adjustment)], { side: 8192, scale: 0.2 });
    const standsIn = () => {
      const calls = vi.mocked(renderStack).mock.calls.map(([, , , source]) => (source as StackSource).standsIn);
      vi.mocked(renderStack).mockClear();
      return new Set(calls);
    };
    v.host.isHeld = true;
    v.draw();
    expect(v.shows()).toBeLessThan(1);
    expect([...standsIn()]).toEqual([true]);
    v.stack.drawReduced(v.ctx, 100, 100);
    expect([...standsIn()]).toEqual([false]);
    v.stack.drawReduced(v.ctx, 100, 100, v.host.layers.slice(2));
    expect([...standsIn()]).toEqual([false]);
  });

  it('of some of the layers is made for that one time', () => {
    const v = view(two());
    v.draw();
    v.made();
    v.stack.drawReduced(v.ctx, 200, 200, v.host.layers.slice(0, 1));
    expect(v.made()).toEqual([{ scale: 0.25, rect: page(1024), items: 1, onBase: false }]);
    expect(v.redone()).toEqual([]);
  });
});
