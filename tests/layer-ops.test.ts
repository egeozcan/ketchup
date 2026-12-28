import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ADJUSTMENTS, type Adjustment } from '../src/engine/adjustments.ts';
import { repairStack, stackTree } from '../src/engine/layer-tree.ts';
import { Mask, MASK_TILE_BYTES } from '../src/engine/mask.ts';
import { renderStack } from '../src/engine/stack-renderer.ts';
import { liveSource } from '../src/engine/stack-source.ts';
import type { AdjustmentLayer, HistoryEntry, Layer, LayerMask, PixelLayer } from '../src/types.ts';
import {
  addAdjustment, addCopy, addLayer, canDelete, canGroup, clearLayers, clippingOf, deleteLayers, duplicateLayers, flattenLayers, groupLayers,
  mergeLayers, mergeOf, mergeVisible, cantMergeVisible, moveLayers, remakeLayers, restoreStack, toggleClipping, toggleMask, toggleMaskLink, ungroupLayers, type StackChange,
} from '../src/utils/layer-ops.ts';
import { makeAdjustment, makeCanvas, makeLayer } from './helpers.ts';
import { failCanvas, installPixelCanvas } from './pixel-canvas.ts';
import { stackOf, textOf } from './stack-text.ts';

const W = 12, H = 10, SIZE = { width: W, height: H };
const NEGATIVE: Adjustment = { type: 'negative', settings: {} };

let seed = 1;
const byte = () => {
  seed = Math.imul(seed ^ (seed >>> 13), 0x5bd1e995) + 0x3c6ef372 | 0;
  return (seed >>> 8) & 255;
};
/** A layer of noise: clear, see-through and opaque pixels. */
function noise(id: string): PixelLayer {
  const layer = makeLayer(W, H, { id, name: id }), pixels = new ImageData(W, H);
  for (let i = 0; i < pixels.data.length; i += 4) pixels.data.set([byte(), byte(), byte(), [0, 255, byte()][byte() % 3]], i);
  layer.canvas.getContext('2d')!.putImageData(pixels, 0, 0);
  return layer;
}
const coverage = (): LayerMask => ({ mask: Mask.tiles(W, H, [Uint8Array.from({ length: MASK_TILE_BYTES }, byte)]), outside: 0, enabled: true, linked: true });

/** A stack by its text, with other settings for some of it. */
const stack = (text: string, change: Record<string, Partial<Layer>> = {}): Layer[] => (
  stackOf(text, id => (id.startsWith('adj') ? makeAdjustment(id, NEGATIVE) : noise(id))).map(layer => ({ ...layer, ...change[layer.id] }) as Layer));
const read = (canvas: HTMLCanvasElement) => canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;

function picture(layers: readonly Layer[]) {
  const canvas = makeCanvas(W, H);
  renderStack(canvas.getContext('2d')!, stackTree(layers), { x: 0, y: 0, w: W, h: H }, liveSource(W, H, null, layers));
  return read(canvas);
}
/** The most two pictures are apart, colours counted as much as they show. */
function apart(a: Uint8ClampedArray, b: Uint8ClampedArray) {
  let most = 0;
  for (let i = 0; i < a.length; i++) {
    const shown = (d: Uint8ClampedArray) => (i % 4 === 3 ? d[i] : d[i] * d[i | 3] / 255);
    most = Math.max(most, Math.abs(shown(a) - shown(b)));
  }
  return most;
}

/** All there is to a stack, to compare. */
const whole = (layers: readonly Layer[]) => layers.map(layer => {
  if (layer.kind) return { ...layer };
  const { canvas, ...rest } = layer;
  return { ...rest, pixels: [...read(canvas)].join() };
});

type Sided = Extract<HistoryEntry, { type: 'stack' }>;
/** Checks that the entry leads back and forth, and that nothing was written to on the way. */
function roundTrip(before: Layer[], made: StackChange | null, wasActive = before[0].id): StackChange {
  const { layers, entry, activeLayerId } = made!, was = whole(before), is = whole(layers);
  expect(repairStack(layers)).toBe(layers);
  expect(layers.some(layer => layer.id === activeLayerId)).toBe(true);
  // Tools draw on a layer's canvas from there on, and take its context for one as new.
  for (const layer of layers) if (!layer.kind) expect(layer.canvas.getContext('2d')).toMatchObject({ globalAlpha: 1, globalCompositeOperation: 'source-over' });
  if (entry.type === 'stack') {
    const undone = restoreStack(layers, entry, 'before', remakeLayers([entry], 'before', layers).get(entry)!);
    expect(whole(undone)).toEqual(was);
    expect(entry.previousActiveLayerId).toBe(wasActive);
    const redone = restoreStack(undone, entry, 'after', remakeLayers([entry], 'after', undone).get(entry)!);
    expect(whole(redone)).toEqual(is);
    expect(entry.afterActiveLayerId).toBe(activeLayerId);
  }
  expect(whole(before)).toEqual(was);
  return made!;
}

beforeEach(() => {
  installPixelCanvas();
  seed = 7;
  ADJUSTMENTS.set('negative', {
    label: 'Negative', isFilter: false, start: {}, neutral: null, normalize: () => ({}), work: () => 1,
    compile: () => rgba => { for (let i = 0; i < rgba.length; i++) if (i % 4 < 3) rgba[i] = 255 - rgba[i]; },
  });
});
afterEach(() => {
  ADJUSTMENTS.delete('negative');
  vi.restoreAllMocks();
});

describe('adding a layer', () => {
  it.each([
    ['above the active one, as ever', 'a b', 'a', 'a new b', undefined],
    ['above it in its group', 'g[a b] c', 'a', 'g[a new b] c', undefined],
    ['on top in an open group', 'g[a b] c', 'g', 'g[a b new] c', 'g'],
    ['clipped only where it would else come between', 'a+b', 'a', 'a+new+b', undefined],
    ['unclipped above a run', 'a+b', 'b', 'a+b new', undefined],
  ])('goes %s', (_, text, active, after, noted) => {
    const layers = stack(text), { layers: now, activeLayerId, entry } = addLayer(layers, active, noise('new'));
    expect(textOf(now)).toBe(after);
    expect(activeLayerId).toBe('new');
    expect(entry).toMatchObject({ type: 'add-layer', index: now.findIndex(layer => layer.id === 'new') });
    // What was active, where Undo couldn't tell from the place.
    expect((entry as Extract<HistoryEntry, { type: 'add-layer' }>).active).toBe(noted);
    const { imageData, ...snapshot } = (entry as Extract<HistoryEntry, { type: 'add-layer' }>).layer as { imageData: ImageData };
    const { canvas, ...layer } = now.find(({ id }) => id === 'new') as PixelLayer;
    expect(snapshot).toEqual(layer);
    expect([...imageData.data]).toEqual([...read(canvas)]);
  });
});

describe('adding an adjustment', () => {
  const add = (layers: Layer[], active: string, type = 'curves', selection: Mask | null = null) => addAdjustment(layers, active, type, SIZE, selection)!;
  const made = ({ layers, activeLayerId }: StackChange) => layers.find(({ id }) => id === activeLayerId)! as AdjustmentLayer;

  it.each([
    ['above the active one', 'a b', 'a', 'a new b'],
    ['above it in its group', 'g[a b] c', 'a', 'g[a new b] c'],
    ['clipped only where it would else come between', 'a+b', 'a', 'a+new+b'],
  ])('puts it %s, active, and back', (_, text, active, after) => {
    const layers = stack(text), change = roundTrip(layers, add(layers, active), active), renamed = change.layers.map(layer => (layer.id === change.activeLayerId ? { ...layer, id: 'new' } : layer));
    expect(textOf(renamed)).toBe(after);
    expect(change.entry.type).toBe('stack');
    expect(change.entry.selection).toBeUndefined();
  });

  it.each([...ADJUSTMENTS.keys()])('starts %s with what a new one has, which mostly changes nothing, and with a mask that shows all of it', type => {
    const before = stack('a b'), change = add(before, 'b', type), layer = made(change);
    expect(layer).toMatchObject({ kind: 'adjustment', visible: true, opacity: 1, blendMode: 'normal', adjustment: { type, settings: ADJUSTMENTS.get(type)!.start } });
    expect(layer.mask).toMatchObject({ enabled: true, outside: 255 });
    expect([...layer.mask!.mask.read(0, 0, W, H)].every(v => v === 255)).toBe(true);
    // Some have nothing that could be neutral, and filters show at once.
    if (['invert', 'posterize', 'threshold', 'gradient-map', 'noise', 'blur', 'sharpen', 'pixelate'].includes(type)) expect(apart(picture(change.layers), picture(before))).toBeGreaterThan(10);
    else expect([...picture(change.layers)]).toEqual([...picture(before)]);
  });

  it('has the mask of what was selected, which ends in the same step', () => {
    const selection = Mask.rect(W, H, { x: 2, y: 3, w: 4, h: 5 }), change = add(stack('a'), 'a', 'levels', selection), { mask } = made(change);
    expect(mask!.outside).toBe(0);
    expect(mask!.mask.bounds).toEqual({ x: 2, y: 3, w: 4, h: 5 });
    expect(change.entry.selection).toEqual({ before: selection, after: null });
  });

  it('is called by its kind, with a number from the second on', () => {
    let layers = stack('a');
    for (const name of ['Curves', 'Curves 2', 'Curves 3']) {
      const change = add(layers, layers.at(-1)!.id);
      expect(made(change).name).toBe(name);
      layers = change.layers;
    }
    expect(made(add(layers, 'a', 'levels')).name).toBe('Levels');
    expect(made(add(layers.filter(({ name }) => name !== 'Curves'), 'a')).name).toBe('Curves');
  });

  it('is nothing of a kind there isn\'t', () => expect(addAdjustment(stack('a'), 'a', 'toString', SIZE, null)).toBeNull());
});

describe('deleting', () => {
  it.each([
    ['a layer, and the one above is active', 'a b c', 'b', 'b', 'a c', 'c'],
    ['the topmost, and the one below is', 'a b c', 'c', 'c', 'a b', 'b'],
    ['another than the active one', 'a b c', 'a', 'c', 'a b', 'a'],
    ['a group with all in it', 'a g[b h[c]] d', 'c', 'g', 'a d', 'd'],
    ['one in a group: the one above it there is active', 'g[a b] c', 'a', 'a', 'g[b] c', 'b'],
    ['the topmost in a group: the one below it there is', 'g[a b] c', 'b', 'b', 'g[a] c', 'a'],
    ['the last in a group: that is', 'g[a] c', 'a', 'a', 'g[] c', 'g'],
    ['a base: those clipped to it are released', 'a b+c+d', 'b', 'b', 'a c d', 'c'],
    ['a clipped one', 'a+b+c', 'b', 'b', 'a+c', 'c'],
    ['several, a base among them with one of its run', 'a b+c+d e', 'c', 'b c', 'a d e', 'd'],
    ['a group clipped to by others', 'x g[a]+b', 'g', 'g', 'x b', 'b'],
  ])('takes %s', (_, text, active, ids, after, then) => {
    const layers = stack(text), made = roundTrip(layers, deleteLayers(layers, active, ids.split(' ')), active);
    expect(textOf(made.layers)).toBe(after);
    expect(made.activeLayerId).toBe(then);
  });

  it('keeps a layer with pixels, wherever it is', () => {
    expect(canDelete(stack('a'), ['a'])).toBe(false);
    expect(canDelete(stack('g[a] adj'), ['g'])).toBe(false);
    expect(canDelete(stack('g[a] adj'), ['a'])).toBe(false);
    expect(canDelete(stack('g[a b]'), ['a'])).toBe(true);
    expect(canDelete(stack('g[a] h[b]'), ['a', 'h'])).toBe(false);
    expect(canDelete(stack('g[a] adj'), ['adj'])).toBe(true);
    expect(canDelete(stack('a b'), ['gone'])).toBe(false);
    expect(deleteLayers(stack('g[a] adj'), 'a', ['g'])).toBeNull();
  });

  it('is recorded as ever in a list, and with its order where there is more', () => {
    const layers = stack('a b c');
    expect(deleteLayers(layers, 'a', ['b'])!.entry).toMatchObject({ type: 'delete-layer', index: 1, layer: { id: 'b' } });
    expect(deleteLayers(layers, 'a', ['b', 'c'])!.entry.type).toBe('stack');
    expect(deleteLayers(stack('a b+c'), 'a', ['c'])!.entry.type).toBe('stack');
  });
});

describe('moving', () => {
  it('is recorded as ever for one layer in a list, and with both orders where there is more', () => {
    const layers = stack('a b c');
    expect(moveLayers(layers, 'a', ['a'], { parent: null, above: 'c' })).toMatchObject({
      activeLayerId: 'a', entry: { type: 'reorder', fromIndex: 0, toIndex: 2 },
    });
    expect(moveLayers(layers, 'a', ['c'], { parent: null, above: null })!.entry).toEqual({ type: 'reorder', fromIndex: 2, toIndex: 0 });
    expect(moveLayers(layers, 'a', ['a'], { parent: null, above: null })).toBeNull();
    roundTrip(layers, moveLayers(layers, 'a', ['a', 'b'], { parent: null, above: 'c' }));
  });

  it('goes back and forth with groups, places and clipping', () => {
    const layers = stack('a b+c g[d]'), made = roundTrip(layers, moveLayers(layers, 'a', ['b'], { parent: 'g', above: 'd' }));
    expect(textOf(made.layers)).toBe('a g[d b+c]');
    expect((made.entry as Sided).removed).toEqual([]);
    expect((made.entry as Sided).added).toEqual([]);
    expect((made.entry as Sided).beforeOrder).toEqual([
      { id: 'a' }, { id: 'b' }, { id: 'c', clipped: true }, { id: 'd', parent: 'g' }, { id: 'g' },
    ]);
  });
});

describe('grouping', () => {
  it.each([
    ['one', 'a b c', 'b', 'a Group 1[b] c'],
    ['several, where the topmost was', 'a b c d', 'a c', 'b Group 1[a c] d'],
    ['a base with what is clipped to it', 'a+b c', 'a', 'Group 1[a+b] c'],
    ['a clipped one: the group takes its place in the run', 'a+b+c', 'b', 'a+Group 1[b]+c'],
    ['the last of a run', 'a+b+c d', 'c', 'a+b+Group 1[c] d'],
    ['two of a run without their base', 'a+b+c+d', 'b c', 'a+Group 1[b c]+d'],
    ['a clipped one and a layer from elsewhere', 'x a+b', 'x b', 'a+Group 1[x b]'],
    ['a clipped one that isn\'t the topmost', 'a+b c', 'b c', 'a Group 1[b c]'],
    ['a base and its run, marked', 'x a+b', 'a b', 'x Group 1[a+b]'],
    ['in a group', 'g[a b] c', 'a b', 'g[Group 1[a b]] c'],
    ['from two groups, in the one the topmost is in', 'g[a b] h[c d]', 'a c', 'g[b] h[Group 1[a c] d]'],
    ['a group and one that is in it', 'g[a b] c', 'a g', 'Group 1[g[a b]] c'],
    ['a base and one in a group clipped to it', 'x a+g[b c] d', 'a c', 'x Group 1[a+g[b c]] d'],
  ])('puts %s in a new one', (_, text, ids, after) => {
    const layers = stack(text), made = roundTrip(layers, groupLayers(layers, layers[0].id, ids.split(' ')));
    expect(textOf(made.layers, 'name')).toBe(after);
    const group = made.layers.find(layer => layer.id === made.activeLayerId)!;
    expect(group).toMatchObject({ kind: 'group', blendMode: 'pass-through', opacity: 1, visible: true });
  });

  it('gives each a name of its own', () => {
    const layers = stack('a b').map(layer => (layer.id === 'b' ? { ...layer, name: 'Group 4' } : layer));
    expect(textOf(groupLayers(layers, 'a', ['a'])!.layers, 'name')).toBe('Group 5[a] Group 4');
  });

  it('of neighbours changes nothing in the picture', () => {
    const change = { b: { blendMode: 'multiply', opacity: 0.6 }, c: { mask: coverage() }, d: { blendMode: 'screen' } } as Record<string, Partial<Layer>>;
    const layers = stack('a b+x c d', change), before = picture(layers);
    for (const ids of [['b'], ['b', 'c'], ['c', 'd'], ['a', 'b', 'c', 'd']]) {
      expect(apart(before, picture(groupLayers(layers, 'a', ids)!.layers)), ids.join()).toBeLessThanOrEqual(1);
    }
  });

  it('of a single clipped layer changes nothing in it either, nor does taking that apart', () => {
    const change = { b: { blendMode: 'multiply', opacity: 0.6 }, c: { blendMode: 'screen', mask: coverage() }, g: { blendMode: 'multiply' }, adj: { adjustment: { type: 'noise', settings: { amount: 50 } } } } as Record<string, Partial<Layer>>;
    for (const [text, id, mode] of [['a+b+c d', 'b', 'multiply'], ['a+b+c d', 'c', 'screen'], ['a+b+adj+c d', 'b', 'multiply'], ['a+g[b c] d', 'g', 'multiply'], ['g[a+b] d', 'b', 'multiply']]) {
      const layers = stack(text, change), before = picture(layers), made = groupLayers(layers, 'a', [id])!, group = made.layers.find(layer => layer.id === made.activeLayerId)!;
      expect(group, text).toMatchObject({ clipped: true, blendMode: mode });
      expect(apart(before, picture(made.layers)), text).toBeLessThanOrEqual(1);
      expect(apart(before, picture(ungroupLayers(made.layers, group.id, [group.id])!.layers)), text).toBeLessThanOrEqual(1);
    }
    // Of several each has its own, and in the group they are on their own.
    const several = groupLayers(stack('a+b+c d', change), 'a', ['b', 'c'])!;
    expect(several.layers.find(layer => layer.id === several.activeLayerId)).toMatchObject({ clipped: true, blendMode: 'pass-through' });
  });

  it('stops at ten deep, as does moving one in', () => {
    const deep = (depth: number) => stack(Array.from({ length: depth }).reduce<string>((text, _, i) => `g${depth - i}[${text}]`, 'a'));
    expect(canGroup(deep(9), ['a'])).toBe(true);
    expect(canGroup(deep(9), ['g1'])).toBe(true);
    expect(canGroup(deep(10), ['a'])).toBe(false);
    expect(canGroup(deep(10), ['g5'])).toBe(false);
    expect(groupLayers(deep(10), 'a', ['a'])).toBeNull();
    expect(canGroup(deep(1), ['gone'])).toBe(false);
  });
});

describe('ungrouping', () => {
  it.each([
    ['leaves what was in it in its place', 'x g[a b] c', 'g', 'g', 'x a b c', 'b'],
    ['clips all of a clipped one to its base', 'x+g[a b+c]+d e', 'g', 'g', 'x+a+b+c+d e', 'c'],
    ['releases what was clipped to it', 'g[a b]+c d', 'g', 'g', 'a b c d', 'b'],
    ['keeps clipping within it', 'x g[a+b]', 'g', 'g', 'x a+b', 'b'],
    ['keeps a group in it', 'g[a h[b]]', 'g', 'g', 'a h[b]', 'h'],
    ['takes several apart, one in the other', 'g[a h[b]] c', 'g', 'g h', 'a b c', 'b'],
    ['takes away an empty one', 'a g[] b', 'g', 'g', 'a b', 'b'],
    ['leaves another layer active', 'a g[b]', 'a', 'g', 'a b', 'a'],
  ])('%s', (_, text, active, ids, after, then) => {
    const layers = stack(text), made = roundTrip(layers, ungroupLayers(layers, active, ids.split(' ')), active);
    expect(textOf(made.layers)).toBe(after);
    expect(made.activeLayerId).toBe(then);
  });

  it('does nothing without a group', () => expect(ungroupLayers(stack('a b'), 'a', ['a'])).toBeNull());

  it('brings a group back with its settings', () => {
    const layers = stack('g[a] b', { g: { opacity: 0.4, blendMode: 'multiply', closed: true, name: 'Hair', mask: coverage() } as Partial<Layer> });
    roundTrip(layers, ungroupLayers(layers, 'a', ['g']));
  });
});

describe('clipping', () => {
  it.each([
    ['one to the layer below', 'a b c', 'b', 'a+b c', 'props'],
    ['one to what that is clipped to', 'a+b c', 'c', 'a+b+c', 'props'],
    ['to a group', 'g[a] b', 'b', 'g[a]+b', 'props'],
    ['a base with its run to the new base', 'a b+c+d', 'b', 'a+b+c+d', 'props'],
    ['several at once', 'a b c', 'b c', 'a+b+c', 'stack'],
    ['those of several that can be', 'a b', 'a b', 'a+b', 'props'],
    ['the rest where some are', 'a+b c', 'b c', 'a+b+c', 'props'],
  ])('clips %s', (_, text, ids, after, type) => {
    const layers = stack(text);
    expect(clippingOf(layers, ids.split(' '))).toBe('clip');
    const made = roundTrip(layers, toggleClipping(layers, layers[0].id, ids.split(' ')));
    expect(textOf(made.layers)).toBe(after);
    expect(made.entry.type).toBe(type);
  });

  it.each([
    ['the last of a run', 'a+b+c', 'c', 'a+b c', 'props'],
    ['one in the middle with those above it', 'a+b+c+d', 'c', 'a+b c d', 'stack'],
    ['all of a run', 'a+b+c', 'b c', 'a b c', 'stack'],
  ])('releases %s', (_, text, ids, after, type) => {
    const layers = stack(text);
    expect(clippingOf(layers, ids.split(' '))).toBe('release');
    const made = roundTrip(layers, toggleClipping(layers, layers[0].id, ids.split(' ')));
    expect(textOf(made.layers)).toBe(after);
    expect(made.entry.type).toBe(type);
  });

  it('records a flag alone with both of its sides', () => {
    expect(toggleClipping(stack('a b'), 'a', ['b'])!.entry).toEqual({ type: 'props', layerId: 'b', before: { clipped: false }, after: { clipped: true } });
    expect(toggleClipping(stack('a+b'), 'a', ['b'])!.entry).toEqual({ type: 'props', layerId: 'b', before: { clipped: true }, after: { clipped: false } });
  });

  it('is not possible with nothing below in the group, or an adjustment', () => {
    for (const [text, id] of [['a b', 'a'], ['a g[b]', 'b'], ['a adj b', 'b'], ['a', 'gone']]) {
      expect(clippingOf(stack(text), [id]), text).toBeNull();
      expect(toggleClipping(stack(text), 'a', [id])).toBeNull();
    }
  });
});

describe('duplicating', () => {
  it.each([
    ['a layer, just above it', 'a b', 'a', 'a a copy b', 'a copy'],
    ['a base with its run, above that', 'a+b c', 'a', 'a+b a copy+b copy c', 'a copy'],
    ['a clipped one, which stays so', 'a+b+c', 'b', 'a+b+b copy+c', 'b copy'],
    ['a group with all in it', 'x g[a+b h[c]] y', 'g', 'x g[a+b h[c]] g copy[a+b h[c]] y', 'g copy'],
    ['several, above the topmost', 'a b c', 'a b', 'a b a copy b copy c', 'a copy'],
    ['a base and one in a group clipped to it', 'x a+g[b c]', 'a c', 'x a+g[b c] a copy+g copy[b c]', 'c'],
    ['one clipped to another than the topmost, which is released', 'a+b c', 'b c', 'a+b c b copy c copy', 'c copy'],
  ])('copies %s', (_, text, ids, after, active) => {
    const layers = stack(text, { b: { opacity: 0.3, blendMode: 'multiply', mask: coverage() } });
    const marked = ids.split(' '), was = marked.at(marked.length > 1 && active === 'a copy' ? 0 : -1)!;
    const made = roundTrip(layers, duplicateLayers(layers, was, marked), was);
    expect(textOf(made.layers, 'name')).toBe(after);
    expect(made.layers.find(layer => layer.id === made.activeLayerId)!.name).toBe(active);
    expect(new Set(made.layers.map(layer => layer.id)).size).toBe(made.layers.length);
  });

  it('has the copy of the active layer active where that is among them, in a group, too', () => {
    const layers = stack('g[a b] c');
    const { layers: after, activeLayerId } = duplicateLayers(layers, 'a', ['g'])!;
    expect(activeLayerId).toBe(after.filter(layer => layer.name === 'a')[1].id);
    expect(after.find(layer => layer.id === duplicateLayers(layers, 'c', ['g'])!.activeLayerId)).toBeUndefined();
  });

  it('names copies of copies in turn', () => {
    let layers = stack('Layer');
    for (let i = 0; i < 3; i++) layers = duplicateLayers(layers, 'Layer', [layers.at(-1)!.id])!.layers;
    expect(layers.map(layer => layer.name)).toEqual(['Layer', 'Layer copy', 'Layer copy 2', 'Layer copy 3']);
  });

  it('records no pixels, and copies again on redo what is there then', () => {
    const layers = stack('x g[a b]'), { entry, layers: after } = duplicateLayers(layers, 'a', ['g'])!;
    const { added, removed } = entry as Sided;
    expect(removed).toEqual([]);
    expect(added.map(layer => Object.keys(layer))).toEqual([['id', 'name', 'copyOf'], ['id', 'name', 'copyOf'], ['id', 'name', 'copyOf']]);
    expect(added.map(layer => layer.id)).toEqual(after.slice(-3).map(layer => layer.id));
    // A record that lost the original gives no copy of it, and the rest.
    const damaged = { ...entry, added: added.map((copy, i) => (i ? copy : { ...copy, copyOf: 'gone' })) } as Sided;
    const redone = restoreStack(layers, damaged, 'after', remakeLayers([damaged], 'after', layers).get(damaged)!);
    expect(textOf(redone, 'name')).toBe('x g[a b] g copy[b]');
  });

  it('takes only some of the pixels to a layer with the same settings', () => {
    const layers = stack('a+b c', { b: { opacity: 0.3, blendMode: 'screen' } }), part = makeCanvas(W, H);
    part.getContext('2d')!.fillRect(2, 2, 3, 3);
    const made = roundTrip(layers, addCopy(layers, 'b', 'b', part), 'b');
    expect(textOf(made.layers, 'name')).toBe('a+b+b copy c');
    const copy = made.layers.find(layer => layer.id === made.activeLayerId) as PixelLayer;
    expect(copy).toMatchObject({ opacity: 0.3, blendMode: 'screen', clipped: true });
    expect(copy.canvas).toBe(part);
    expect((made.entry as Sided).added[0]).toHaveProperty('imageData');
    expect(addCopy(stack('g[a]'), 'a', 'g', part)).toBeNull();
  });
});

describe('merging', () => {
  const SETTINGS = { opacity: 0.7, blendMode: 'multiply' } as const;
  const merge = (layers: Layer[], ids: string[], active = ids.at(-1)!) => roundTrip(layers, mergeLayers(layers, active, ids, SIZE), active);

  it.each([
    ['a layer into the one below', 'x a b', 'b', 'down', 'x a', { a: { opacity: 1, blendMode: 'normal' } }],
    ['a clipped one into its base, which keeps its settings', 'x a+b', 'b', 'down', 'x a', { a: SETTINGS }],
    ['the lowest of a run, and the others stay clipped', 'x a+b+c', 'b', 'down', 'x a+c', { a: SETTINGS }],
    ['one into another clipped to the same, which stays so', 'x a+b+c', 'c', 'down', 'x a+b', { b: { opacity: 1, blendMode: 'normal' } }],
    ['an adjustment into the one layer', 'x a adj', 'adj', 'down', 'x a', { a: SETTINGS }],
    ['an adjustment into a clipped one', 'x a+b+adj', 'adj', 'down', 'x a+b', { b: SETTINGS }],
    ['in a group', 'g[a b] c', 'b', 'down', 'g[a] c', {}],
    ['a base with all that is clipped to it', 'x a+b+c y', 'a', 'clipped', 'x a y', { a: SETTINGS }],
    ['one with a group and an adjustment clipped to it', 'x a+g[b c]+adj y', 'a', 'clipped', 'x a y', { a: SETTINGS }],
  ])('works %s', (_, text, id, kind, after, settings) => {
    const set = { a: { ...SETTINGS, mask: coverage() }, b: { ...SETTINGS, mask: coverage() }, adj: { opacity: 0.8 } };
    const layers = stack(text, set as Record<string, Partial<Layer>>);
    expect(mergeOf(layers, [id])).toEqual(expect.objectContaining({ kind, refusal: null }));
    const made = merge(layers, [id]);
    expect(textOf(made.layers)).toBe(after);
    for (const [of, set] of Object.entries(settings)) expect(made.layers.find(layer => layer.id === of)).toMatchObject(set);
    // Nothing on what it is worked into changes there, so the picture is the same.
    if (/base|clipped|run/.test(_) && !/to the same|adjustment into/.test(_)) expect(apart(picture(layers), picture(made.layers))).toBeLessThanOrEqual(3);
  });

  it('works masks and opacity into two plain layers', () => {
    const layers = stack('a b', { b: { opacity: 0.5, mask: coverage() }, a: { mask: coverage() } });
    const made = merge(layers, ['b']);
    expect(made.layers).toHaveLength(1);
    expect(made.layers[0].mask).toBeUndefined();
    expect(apart(picture(layers), picture(made.layers))).toBeLessThanOrEqual(2);
  });

  it('shows a hidden layer that is merged down, as ever, and leaves hidden clipped ones to the base', () => {
    const plain = stack('a b'), hidden = plain.map(layer => (layer.id === 'b' ? { ...layer, visible: false } : layer));
    expect(whole(merge(hidden, ['b']).layers)).toEqual(whole(merge(plain, ['b']).layers));
    const layers = stack('x a+b+c', { c: { visible: false } });
    const made = merge(layers, ['a']);
    expect(textOf(made.layers)).toBe('x a+c');
    // Where only hidden ones are left it merges down, and releases them.
    expect(mergeOf(made.layers, ['a'])).toMatchObject({ kind: 'down', refusal: null });
    expect(textOf(merge(made.layers, ['a']).layers)).toBe('x c');
  });

  it.each([
    ['merged down', (layers: Layer[]) => mergeLayers(layers, 'b', ['b'], SIZE)],
    ['merged with all that shows', (layers: Layer[]) => mergeVisible(layers, 'b', SIZE)],
    ['flattened', (layers: Layer[]) => flattenLayers(layers, 'b', SIZE)],
  ])('paints in full on what a see-through layer was %s into', (_, merge) => {
    const layers = stack('a b', { b: { opacity: 0.5 } }), [made] = roundTrip(layers, merge(layers), 'b').layers as PixelLayer[];
    const ctx = made.canvas.getContext('2d')!;
    ctx.fillStyle = '#ff0000';
    ctx.fillRect(2, 2, 1, 1);
    expect([...ctx.getImageData(2, 2, 1, 1).data]).toEqual([255, 0, 0, 255]);
  });

  it('makes one layer of a group, with its settings and place', () => {
    const mask = coverage();
    const layers = stack('x+g[a b h[c]]+y', { g: { opacity: 0.5, blendMode: 'screen', mask, name: 'Hair' } as Partial<Layer>, b: { blendMode: 'multiply' }, c: { visible: false } });
    expect(mergeOf(layers, ['g'])).toMatchObject({ kind: 'group', refusal: null });
    const made = merge(layers, ['g']), result = made.layers.find(layer => layer.id === made.activeLayerId)!;
    expect(textOf(made.layers, 'name')).toBe('x+Hair+y');
    expect(result).toMatchObject({ opacity: 0.5, blendMode: 'screen', mask, clipped: true, alphaLocked: false });
    expect(result.kind).toBeUndefined();
    expect(apart(picture(layers), picture(made.layers))).toBeLessThanOrEqual(3);
    const passing = stack('x g[a]+y');
    const base = merge(passing, ['g']);
    expect(textOf(base.layers, 'name')).toBe('x g+y');
    expect(base.layers[1].blendMode).toBe('normal');
    expect(apart(picture(passing), picture(base.layers))).toBeLessThanOrEqual(2);
  });

  it.each([
    ['neighbours', 'x a b y', 'a b', 'x b y'],
    ['layers apart, in the place of the topmost', 'a x b y', 'a b', 'x b y'],
    ['one of a run with its base', 'x a+b c', 'a c', 'x c'],
    ['some clipped to the same base, which stay so', 'a+b+c+d', 'b c', 'a+c+d'],
    ['groups', 'x g[a b] h[c]', 'g h', 'x h'],
    ['a base with its run: that keeps its settings', 'x a+b', 'a b', 'x a'],
  ])('makes one of marked %s', (_, text, ids, after) => {
    const layers = stack(text, { a: { opacity: 0.6 } }), made = merge(layers, ids.split(' '));
    expect(textOf(made.layers, 'name')).toBe(after);
    if (!/apart/.test(_)) expect(apart(picture(layers), picture(made.layers))).toBeLessThanOrEqual(3);
  });

  it('leaves hidden ones of those that are marked, released where their base went', () => {
    const layers = stack('x a+b+c y z', { b: { visible: false }, y: { visible: false } });
    const made = merge(layers, ['a', 'y', 'z']);
    expect(textOf(made.layers, 'name')).toBe('x b y z');
    expect(mergeOf(layers, ['x', 'y'])!.refusal).toBe('At least two layers have to be visible');
  });

  it.each([
    ['nothing below', 'a b', 'a', 'There is no layer below to merge with'],
    ['nothing below in the group', 'a g[b]', 'b', 'There is no layer below to merge with'],
    ['a group below', 'g[a] b', 'b', 'The layer below is a group, which can be merged first'],
    ['an adjustment below', 'a adj b', 'b', 'The layer below is an adjustment, which has no pixels'],
    ['a clipped one below', 'a+b c', 'c', 'The layer below is clipped and this one isn\u2019t, so no single layer would look like both'],
    ['a group that shows nothing', 'a g[adj]', 'g', 'Nothing in this group shows'],
    ['marks in two groups', 'g[a] h[b]', 'a b', 'Mark layers of one group, with what they are clipped to'],
    ['marks without the base of one', 'a+b c', 'b c', 'Mark layers of one group, with what they are clipped to'],
    ['marks clipped to two bases', 'a+b c+d', 'b d', 'Mark layers of one group, with what they are clipped to'],
  ])('is refused with %s', (_, text, ids, refusal) => {
    const layers = stack(text);
    expect(mergeOf(layers, ids.split(' '))!.refusal).toBe(refusal);
    expect(mergeLayers(layers, 'a', ids.split(' '), SIZE)).toBeNull();
  });

  it('is recorded as ever in a list', () => {
    const layers = stack('a b c');
    expect(merge(layers, ['c']).entry).toMatchObject({
      type: 'merge', beforeOrder: ['a', 'b', 'c'], afterOrder: ['a', 'b'], previousActiveLayerId: 'c', afterActiveLayerId: 'b',
    });
    expect(mergeLayers(stack('a b+c'), 'c', ['c'], SIZE)!.entry.type).toBe('stack');
  });
});

describe('merging all that shows', () => {
  const HIDDEN = { visible: false };
  it.each([
    ['a list', 'a b c', { b: HIDDEN }, 'a b'],
    ['groups, which go', 'g[a b] c', {}, 'a'],
    ['those a group with something hidden in it holds, just above that', 'x g[a h] b', { x: HIDDEN, h: HIDDEN, g: { opacity: 0.5 } }, 'x g[h] a'],
    ['a base, and releases what is hidden on it', 'a+b+c d', { b: HIDDEN }, 'a b'],
    ['what lies on a hidden group, which stays whole', 'g[a+b] c d', { g: HIDDEN }, 'g[a+b] c'],
    ['a layer clipped to a group that stays, above what is still clipped to that', 'g[a h]+b+c d', { h: HIDDEN, c: HIDDEN }, 'g[h]+c a'],
    ['a layer on a hidden base with that left alone', 'a+b c d', { a: HIDDEN }, 'a+b c'],
    ['an adjustment', 'a adj', {}, 'a'],
  ])('makes one layer of %s', (_, text, change, after) => {
    const layers = stack(text, change as Record<string, Partial<Layer>>), active = layers[0].id;
    const made = roundTrip(layers, mergeVisible(layers, active, SIZE), active);
    expect(textOf(made.layers)).toBe(after);
    const result = made.layers.find(layer => !layers.includes(layer) && !layer.kind && layer.visible) as PixelLayer;
    expect(result).toMatchObject({ opacity: 1, blendMode: 'normal' });
    expect(result.parent).toBeUndefined();
    expect(result.clipped).toBeUndefined();
    expect(apart(picture(layers), picture(made.layers))).toBeLessThanOrEqual(2);
  });

  it('keeps a hidden layer active, and is refused with one that shows', () => {
    const layers = stack('a b c', { c: HIDDEN });
    expect(mergeVisible(layers, 'c', SIZE)!.activeLayerId).toBe('c');
    expect(mergeVisible(layers, 'b', SIZE)!.activeLayerId).toBe('a');
    expect(cantMergeVisible(stack('a b', { b: HIDDEN }))).toBe('At least two layers have to be visible');
    expect(cantMergeVisible(stack('g[] adj'))).not.toBeNull();
    expect(cantMergeVisible(stack('g[a]'))).toBeNull();
    expect(mergeVisible(stack('a b', { b: HIDDEN }), 'a', SIZE)).toBeNull();
  });
});

describe('a layer\'s mask', () => {
  it('is turned off, or stays when the layer goes, and back, as a flag alone', () => {
    const mask: LayerMask = { mask: Mask.rect(W, H, { x: 1, y: 1, w: 3, h: 3 }), outside: 0, enabled: true, linked: true };
    const layers = stack('a g[b]', { a: { mask }, g: { mask } } as Record<string, Partial<Layer>>);
    for (const id of ['a', 'g']) for (const [toggle, flag, prop] of [[toggleMask, 'enabled', 'maskEnabled'], [toggleMaskLink, 'linked', 'maskLinked']] as const) {
      const made = toggle(layers, id)!, back = toggle(made.layers, id)!, of = ({ layers }: StackChange) => layers.find(layer => layer.id === id)!.mask;
      expect(made.entry).toEqual({ type: 'props', layerId: id, before: { [prop]: true }, after: { [prop]: false } });
      expect(of(made)).toEqual({ ...mask, [flag]: false });
      expect(of(made)!.mask).toBe(mask.mask);
      expect(of(back)).toEqual(mask);
    }
    expect([toggleMask(layers, 'b'), toggleMaskLink(layers, 'b')]).toEqual([null, null]);
  });
});

describe('one layer in place of all', () => {
  it('is all that shows on white', () => {
    const layers = stack('x g[a+b] c', { x: { visible: false }, g: { opacity: 0.5 } });
    const made = roundTrip(layers, flattenLayers(layers, 'c', SIZE), 'c'), white = makeCanvas(W, H), ctx = white.getContext('2d')!;
    expect(textOf(made.layers)).toBe('a');
    expect(made.layers[0]).toEqual({ id: 'a', name: 'a', visible: true, opacity: 1, blendMode: 'normal', alphaLocked: false, canvas: expect.anything() });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);
    renderStack(ctx, stackTree(layers), { x: 0, y: 0, w: W, h: H }, liveSource(W, H, null, layers));
    expect([...read((made.layers[0] as PixelLayer).canvas)]).toEqual([...read(white)]);
    expect(flattenLayers(stack('a'), 'a', SIZE)).toBeNull();
    expect(flattenLayers(stack('a b'), 'a', SIZE)!.entry).not.toHaveProperty('beforeOrder');
  });

  it('is a blank one, made of the lowest with pixels', () => {
    const layers = stack('adj g[a+b] c'), made = roundTrip(layers, clearLayers(layers, 'c', SIZE, null), 'c');
    expect(textOf(made.layers)).toBe('a');
    expect(new Set(read((made.layers[0] as PixelLayer).canvas))).toEqual(new Set([0]));
    expect(new Set(read((clearLayers(layers, 'c', SIZE, '#ffffff')!.layers[0] as PixelLayer).canvas))).toEqual(new Set([255]));
  });
});

describe('any two layers marked', () => {
  it.each(['a+g[b+h[c d] e]+f x', 'g[a h[b+c]+i[d]] j[e+k[f]]+l[] x'])('in %s lose and double none of the others', text => {
    const layers = stack(text), ids = layers.map(layer => layer.id);
    const pairs = ids.flatMap((one, i) => ids.slice(i + 1).map(other => [one, other]));
    const names = (list: readonly Layer[]) => list.map(layer => layer.name).sort();
    for (const marked of pairs) {
      const grouped = roundTrip(layers, groupLayers(layers, 'x', marked), 'x').layers;
      expect(names(grouped)).toEqual(names([...layers, grouped.find(layer => !ids.includes(layer.id))!]));
      const both = roundTrip(layers, duplicateLayers(layers, 'x', marked), 'x').layers;
      expect(both.filter(layer => ids.includes(layer.id)).map(layer => layer.id).sort()).toEqual([...ids].sort());
      for (const place of [{ parent: null, above: null }, { parent: null, above: 'x' }, { parent: 'h', above: null }, { parent: 'g', above: 'h' }]) {
        const moved = moveLayers(layers, 'x', marked, place);
        if (moved) expect(names(roundTrip(layers, moved, 'x').layers)).toEqual(names(layers));
      }
      if (mergeOf(layers, marked)!.refusal === null) roundTrip(layers, mergeLayers(layers, 'x', marked, SIZE), 'x');
      const released = toggleClipping(layers, 'x', marked);
      if (released) expect(names(roundTrip(layers, released, 'x').layers)).toEqual(names(layers));
    }
  });
});

describe('with no memory for a canvas', () => {
  it.each([1, 2])('undo and redo make no layer, though it is number %i that is missing', nth => {
    const layers = stack('g[a b] c d');
    const deleted = deleteLayers(layers, 'c', ['a', 'b'])!, copied = duplicateLayers(layers, 'c', ['g'])!;
    for (const fails of [() => remakeLayers([deleted.entry], 'before', deleted.layers), () => remakeLayers([copied.entry], 'after', layers)]) {
      const failing = failCanvas(nth, W, H);
      expect(fails).toThrow(RangeError);
      expect(failing.count()).toBe(nth);
      failing.restore();
      expect([...fails().values()].flat().filter(layer => !layer.kind)).toHaveLength(2);
    }
  });

  it.each<[string, (layers: Layer[]) => unknown]>([
    ['a duplicate', layers => duplicateLayers(layers, 'a', ['g'])],
    ['a merge', layers => mergeLayers(layers, 'a', ['b'], SIZE)],
    ['a merge of all that shows', layers => mergeVisible(layers, 'a', SIZE)],
    ['a flat image', layers => flattenLayers(layers, 'a', SIZE)],
  ])('%s throws and leaves the layers alone', (_, change) => {
    const layers = stack('g[a b] c d'), was = whole(layers), failing = failCanvas(1, W, H);
    expect(() => change(layers)).toThrow(RangeError);
    failing.restore();
    expect(whole(layers)).toEqual(was);
    expect(change(layers)).not.toBeNull();
  });
});
