import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ADJUSTMENTS, isFilter, type Adjustment } from '../src/engine/adjustments.ts';
import {
  baseOf, descendants, filtersOf, goneWith, imagePlace, insideOf, isAtEnd, isShown, itemOf, layersBelow, movesWith, placeAt, repairStack, stackTree, stepPlace, type Place,
} from '../src/engine/layer-tree.ts';
import { Mask, MASK_TILE, MASK_TILE_BYTES } from '../src/engine/mask.ts';
import { renderStack, type StackSource } from '../src/engine/stack-renderer.ts';
import { goesWhole, liveSource } from '../src/engine/stack-source.ts';
import { BLEND_MODE_LABELS, type BlendMode } from '../src/engine/types.ts';
import { whatHidesLayer } from '../src/tools/unseen-paint.ts';
import { isPixelLayer, type HistoryEntry, type Layer, type LayerMask, type PixelLayer } from '../src/types.ts';
import {
  addAdjustment, addLayer, applyFilter, cantApply, clippingOf, deleteLayers, duplicateLayers, groupLayers, mergeLayers, mergeOf, mergeVisible, moveLayers, putBack,
  remakeLayers, restoreStack, standsAsLeft, toggleClipping, ungroupLayers, type StackChange, type StackEntry,
} from '../src/utils/layer-ops.ts';
import { isUnseenStep } from '../src/utils/unseen-step.ts';
import { makeAdjustment, makeCanvas, makeGroup, makeLayer } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { stackOf, textOf } from './stack-text.ts';

// A clipped filter is for the one layer or group directly below it alone, by
// docs/plans/2026-12-27-smudge-liquify-gradients-filters-plan.md §5.1, and
// stays with it whatever is done. In the texts here f, f2 and so on are filters.

const W = 12, H = 10, SIZE = { width: W, height: H };
/** A filter that turns colours into their opposites, one that does nothing, and an adjustment that does the former. */
const FILTER: Adjustment = { type: 'negative', settings: {} }, IDLE: Adjustment = { type: 'idle', settings: {} }, ADJUST: Adjustment = { type: 'invert', settings: {} };

/** Those that look around, which see more of a layer than its colours. */
const REACHING: [string, Adjustment][] = [
  ['Blur', { type: 'blur', settings: { radius: 1.3 } }], ['Blur, keeping the outline,', { type: 'blur', settings: { radius: 1.3, keepOutline: true } }],
  ['Sharpen', { type: 'sharpen', settings: { amount: 60, radius: 0.8 } }],
  ['Pixelate', { type: 'pixelate', settings: { size: 3 } }], ['Pixelate, keeping the outline,', { type: 'pixelate', settings: { size: 5, keepOutline: true } }],
];

let next = random(1);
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

beforeEach(() => {
  installPixelCanvas();
  next = random(7);
  ADJUSTMENTS.set('negative', { ...ADJUSTMENTS.get('invert')!, label: 'Negative', isFilter: true });
  ADJUSTMENTS.set('idle', { label: 'Idle', isFilter: true, start: {}, neutral: {}, normalize: () => ({}), work: () => 1, compile: () => () => {} });
});
afterEach(() => {
  for (const { type } of [FILTER, IDLE]) ADJUSTMENTS.delete(type);
  vi.restoreAllMocks();
});

const isFilterId = (id: string) => /^f\d*$/.test(id);
const named = (id: string, kind = FILTER) => (isFilterId(id) ? makeAdjustment(id, kind) : id.startsWith('adj') ? makeAdjustment(id, ADJUST) : makeLayer(W, H, { id }));
/** A stack without anything on it, by its text. */
const stack = (text: string, change: Record<string, Partial<Layer>> = {}): Layer[] => (
  stackOf(text, named).map(layer => ({ ...layer, name: layer.id, ...change[layer.id] }) as Layer));
const names = (layers: readonly Layer[]) => layers.map(({ id }) => id).join(' ');
/** Which filter is for which layer. */
const pairs = (layers: readonly Layer[]) => layers.filter(isFilter).map(({ id }) => `${id} on ${baseOf(layers, id)?.id ?? 'all'}`).join(', ');

describe('what a filter is for', () => {
  it('is the nearest layer or group below it, clipped itself or not, with other filters in between', () => {
    const layers = stack('paper+f a+f2+f3+b+f4+c+adj d[e+f5]+f6 adj2 f7');
    expect(pairs(layers)).toBe('f on paper, f2 on a, f3 on a, f4 on b, f5 on e, f6 on d, f7 on all');
    expect(itemOf(layers, 'a')!.clipped.map(({ layer }) => layer.id)).toEqual(['f2', 'f3', 'b', 'c', 'adj']);
    expect(itemOf(layers, 'b')!.clipped.map(({ layer }) => layer.id)).toEqual(['f4']);
    expect(names(filtersOf(layers, 'a'))).toBe('f2 f3');
    expect(textOf(layers)).toBe('paper+f a+f2+f3+b+f4+c+adj d[e+f5]+f6 adj2 f7');
    expect(repairStack(layers)).toBe(layers);
  });

  it('is what goes with that layer, and with a group all in it', () => {
    const layers = stack('a+f+b+f2 g[c+f3 h[d+f4]]+f5+e+f6 top');
    expect(names([...goneWith(layers, ['a'])])).toBe('a f');
    expect(names([...goneWith(layers, ['b'])])).toBe('b f2');
    expect(names(descendants(layers, 'g'))).toBe('c f3 d f4 h');
    expect(names(insideOf(layers, 'g'))).toBe('c f3 d f4 h');
    expect([...movesWith(layers, ['g'])].join(' ')).toBe('c f3 d f4 h g f5 e f6');
    expect([...movesWith(layers, ['f2'])]).toEqual(['f2']);
  });

  it('shows only while its layer and all around that does', () => {
    const shown = (hidden: string) => {
      const layers = stack('a+b+f g[c+f2]+f3', { [hidden]: { visible: false } });
      return layers.filter(({ id }) => isShown(layers, id)).map(({ id }) => id).join(' ');
    };
    expect(['', 'a', 'b', 'c', 'g', 'f'].map(shown)).toEqual(['a b f c f2 g f3', 'c f2 g f3', 'a c f2 g f3', 'a b f g f3', 'a b f', 'a b c f2 g f3']);
  });

  it('gives what it sees: that one alone, with the filters before it', () => {
    const below = (text: string, id: string) => textOf(layersBelow(stack(text), id));
    expect(below('paper a+f+f2+b+f3+f4', 'f2')).toBe('a+f');
    expect(below('paper a+f+f2+b+f3+f4', 'f4')).toBe('b+f3');
    expect(below('paper g[a+f b]+f2+f3', 'f3')).toBe('g[a+f b]+f2');
    // One for all below sees all of that, an adjustment on a base all that is clipped to it so far.
    expect(below('paper a+f+b+f3 f5', 'f5')).toBe('paper a+f+b+f3');
    expect(below('paper a+f+b+f3+adj', 'adj')).toBe('a+f+b+f3');
    // What is set for that one comes after, but for its mask.
    const mask = { mask: Mask.rect(W, H, { x: 0, y: 0, w: 3, h: 3 }), outside: 0, enabled: true, linked: true } as const;
    const [b] = layersBelow(stack('a+b+f', { b: { opacity: 0.4, blendMode: 'multiply', visible: false, mask } }), 'f');
    expect(b).toMatchObject({ id: 'b', opacity: 1, blendMode: 'normal', visible: true, mask });
  });

  it('is nothing where there is none below it, in which case it works on nothing', () => {
    const layers = stackOf('f a adj', named).map(layer => (layer.id === 'f' ? { ...layer, clipped: true } : layer)) as Layer[];
    expect(pairs(layers)).toBe('f on all');
    expect(repairStack(layers).find(({ id }) => id === 'f')).not.toHaveProperty('clipped');
    // An adjustment is no layer to it.
    expect(pairs(stack('a adj+f'))).toBe('f on a');
  });

  it('is found again after a build that knew nothing of it moved others in between', () => {
    // There it is an adjustment clipped to the base of the whole run, as any other: one may come below it, or it to another base.
    const found = (...order: [id: string, clipped?: boolean][]) => {
      const strayed = order.map(([id, clipped]) => ({ ...named(id), ...(clipped ? { clipped } : {}) }) as Layer), sound = repairStack(strayed);
      expect(repairStack(sound)).toBe(sound);
      return textOf(sound);
    };
    expect(found(['paper'], ['a'], ['adj', true], ['f', true], ['b', true])).toBe('paper a+f+adj+b');
    expect(found(['paper'], ['a'], ['b', true], ['adj', true], ['adj2', true], ['f', true], ['f2', true])).toBe('paper a+b+f+f2+adj+adj2');
    expect(found(['paper'], ['adj'], ['f', true], ['c', true])).toBe('paper+f adj c');
  });
});

describe('a new filter', () => {
  const added = (text: string, active: string, type = 'noise', change = {}) => {
    const layers = stack(text, change), { layers: after, activeLayerId } = addAdjustment(layers, active, type, SIZE, null)!;
    return textOf(after.map(layer => (layer.id === activeLayerId ? { ...layer, id: 'NEW' } : layer)));
  };

  it.each([
    ['the active layer', 'a b', 'a', 'a+NEW b'],
    ['a clipped one alone', 'a+b+c', 'b', 'a+b+NEW+c'],
    ['a base alone, below what is clipped to it', 'a+b', 'a', 'a+NEW+b'],
    ['a layer in a group', 'g[a b] c', 'b', 'g[a b+NEW] c'],
    ['an open group', 'g[a b] c', 'g', 'g[a b]+NEW c'],
    ['a group with something clipped to it', 'g[a]+b', 'g', 'g[a]+NEW+b'],
    ['one that has some already, above those', 'a+f+f2+b', 'a', 'a+f+f2+NEW+b'],
    ['the same as the active filter, above that', 'a+f+f2+b', 'f', 'a+f+NEW+f2+b'],
    ['all below, above an active filter that is for that', 'a b f c', 'f', 'a b f NEW c'],
    ['all below, above an adjustment', 'a adj c', 'adj', 'a adj NEW c'],
    ['what an active adjustment is clipped to', 'a+b+adj', 'adj', 'a+NEW+b+adj'],
  ])('is for %s', (_, text, active, after) => {
    expect(added(text, active)).toBe(after);
  });

  it('is for a folded group too, and other kinds are for all below as ever', () => {
    expect(added('g[a b] c', 'g', 'noise', { g: { closed: true } })).toBe('g[a b]+NEW c');
    for (const type of ['posterize', 'threshold', 'gradient-map']) expect(added('a+f b', 'a', type)).toBe('a+f NEW b');
  });

  it('comes with the mask of what is selected, and shows at once', () => {
    const selection = Mask.rect(W, H, { x: 1, y: 2, w: 3, h: 4 }), layers = stack('a'), { layers: after, activeLayerId, entry } = addAdjustment(layers, 'a', 'noise', SIZE, selection)!;
    const filter = after.find(({ id }) => id === activeLayerId)!;
    expect(filter).toMatchObject({ name: 'Noise', clipped: true, mask: { mask: selection, linked: true }, adjustment: { settings: { amount: 12, colour: false } } });
    expect(entry.selection).toEqual({ before: selection, after: null });
    expect(isUnseenStep(entry)).toBe(false);
  });
});

describe('a filter and what is done to layers', () => {
  const doing = (text: string, by: (layers: Layer[]) => StackChange | null, change: Record<string, Partial<Layer>> = {}) => {
    const layers = stack(text, change), made = by(layers);
    if (!made) return null;
    const { layers: after, entry, activeLayerId } = made;
    expect(repairStack(after)).toBe(after);
    expect(after.some(({ id }) => id === activeLayerId)).toBe(true);
    if (entry.type === 'stack') {
      const undone = restoreStack(after, entry, 'before', remakeLayers([entry], 'before', after).get(entry)!);
      expect(textOf(undone)).toBe(text);
      expect(textOf(restoreStack(undone, entry, 'after', remakeLayers([entry], 'after', undone).get(entry)!))).toBe(textOf(after));
    }
    return `${textOf(after, 'name')}, ${after.find(({ id }) => id === activeLayerId)!.name}`;
  };

  it('comes along where they move, in whatever way', () => {
    const move = (text: string, ids: string, parent: string | null, above: string | null) => doing(text, layers => moveLayers(layers, ids.split(' ')[0], ids.split(' '), { parent, above }));
    expect(move('a+f+b+f2 c g[]', 'a', 'g', null)).toBe('c g[a+f+b+f2], a');
    expect(move('a+f+b+f2 c', 'b', null, 'c')).toBe('a+f c b+f2, b');
    expect(move('a+f b+f2 c+f3', 'a c', null, 'b')).toBe('b+f2 a+f c+f3, a');
    // Marked with its layer it is only that again.
    expect(move('a+f b c', 'a f', null, 'c')).toBe('b c a+f, a');
  });

  it('lets nothing in between it and its layer', () => {
    const move = (text: string, id: string, above: string | null) => doing(text, layers => moveLayers(layers, id, [id], { parent: null, above }));
    expect(move('a+f+f2 b c', 'c', 'a')).toBe('a+f+f2 c b, c');
    expect(move('a+f+f2 b c', 'c', 'f')).toBe('a+f+f2 c b, c');
    expect(move('a+f+b+f2 c', 'c', 'a')).toBe('a+f+c+b+f2, c');
    expect(doing('a+f+b', layers => addLayer(layers, 'a', makeLayer(W, H, { id: 'new', name: 'new' })))).toBe('a+f+new+b, new');
    expect(doing('a+f b', layers => addLayer(layers, 'f', makeLayer(W, H, { id: 'new', name: 'new' })))).toBe('a+f new b, new');
    const image = (text: string, active: string) => imagePlace(stack(text), active);
    expect(image('a+f+b+f2 c', 'a')).toEqual({ parent: null, above: 'b' });
    expect(image('a+f c', 'f')).toEqual({ parent: null, above: 'a' });
  });

  it('goes to another by itself, to the nearest layer below where it is put, or stays where there is none', () => {
    const move = (text: string, id: string, place: Place) => {
      const layers = stack(text), after = placeAt(layers, [id], place);
      return after === layers ? null : textOf(after);
    };
    const top = (above: string | null): Place => ({ parent: null, above });
    expect(move('a+f+f2 b+f3+c', 'f', top('b'))).toBe('a+f2 b+f+f3+c');
    expect(move('a+f+f2 b+f3+c', 'f', top('f3'))).toBe('a+f2 b+f3+f+c');
    expect(move('a+f+f2 b+f3+c', 'f', top('c'))).toBe('a+f2 b+f3+c+f');
    expect(move('a+f+f2 b', 'f', top('f2'))).toBe('a+f2+f b');
    // Above an adjustment it is for the layer below that, and above all that has.
    expect(move('a+f b+f2 adj c', 'f', top('adj'))).toBe('a b+f2+f adj c');
    expect(move('a+f g[b c]', 'f', { parent: 'g', above: 'b' })).toBe('a g[b+f c]');
    expect(move('a+f g[b c]', 'f', top('g'))).toBe('a g[b c]+f');
    expect(move('a+f g[b c]', 'f', { parent: 'g', above: null })).toBeNull();
    expect(move('a+f b', 'f', top(null))).toBeNull();
    expect(move('adj a+f', 'f', top('adj'))).toBeNull();
    // One for all below moves as an adjustment does, and among clipped layers is for the one it lies on.
    expect(move('a+b c f', 'f', top('c'))).toBeNull();
    expect(move('a+b c f', 'f', top('b'))).toBe('a+b f c');
    expect(move('a+b c f', 'f', top('a'))).toBe('a+f+b c');
    expect(move('a+b c f', 'f', top(null))).toBe('f a+b c');
  });

  it('takes it past the next one with every step of an arrow, and on to the next layer or group in the list', () => {
    const steps = (text: string, id: string, up: boolean, change = {}) => {
      let layers: readonly Layer[] = stack(text, change);
      const seen: string[] = [];
      for (let place = stepPlace(layers, id, up); place; place = stepPlace(layers, id, up)) {
        expect(isAtEnd(layers, id, up)).toBe(false);
        const now = placeAt(layers, [id], place);
        // And back is where it came from.
        expect(textOf(placeAt(now, [id], stepPlace(now, id, !up)!))).toBe(textOf(layers));
        seen.push(textOf(layers = now));
      }
      expect(isAtEnd(layers, id, up)).toBe(true);
      return seen;
    };
    expect(steps('a+f+f2+b g[c d]+f3 adj e', 'f', true)).toEqual([
      'a+f2+f+b g[c d]+f3 adj e', 'a+f2+b+f g[c d]+f3 adj e', 'a+f2+b g[c+f d]+f3 adj e', 'a+f2+b g[c d+f]+f3 adj e', 'a+f2+b g[c d]+f+f3 adj e',
      'a+f2+b g[c d]+f3+f adj e', 'a+f2+b g[c d]+f3 adj e+f',
    ]);
    expect(steps('a+f2+b g[c] e+f', 'f', false)).toEqual(['a+f2+b g[c]+f e', 'a+f2+b g[c+f] e', 'a+f2+b+f g[c] e', 'a+f2+f+b g[c] e', 'a+f+f2+b g[c] e']);
    // A folded group is one row.
    expect(steps('a+f g[c d] e', 'f', true, { g: { closed: true } })).toEqual(['a g[c d]+f e', 'a g[c d] e+f']);
  });

  it('lets layers step as if there were none', () => {
    const step = (text: string, id: string, up: boolean) => {
      const layers = stack(text), place = stepPlace(layers, id, up);
      expect(place === null).toBe(isAtEnd(layers, id, up));
      return place && textOf(placeAt(layers, [id], place));
    };
    expect(step('a+f b+f2 c', 'a', true)).toBe('b+f2 a+f c');
    expect(step('a+f b+f2 c', 'c', false)).toBe('a+f c b+f2');
    expect(step('a+f b+f2', 'b', true)).toBeNull();
    expect(step('a+f+b+f2 c', 'b', false)).toBe('b+f2 a+f c');
    expect(step('a+f+b+f2+c c2', 'b', true)).toBe('a+f+c+b+f2 c2');
    expect(step('g[a+f b]+f2 c', 'b', false)).toBe('g[b a+f]+f2 c');
    expect(step('g[a+f b]+f2 c', 'g', true)).toBe('c g[a+f b]+f2');
  });

  it('goes with a layer that is deleted, merged away or taken apart, hidden ones too, and leaves that active which it was for', () => {
    const remove = (text: string, ids: string, change = {}) => doing(text, layers => deleteLayers(layers, ids.split(' ')[0], ids.split(' ')), change);
    expect(remove('a+f+f2+b c', 'a', { f2: { visible: false } })).toBe('b c, b');
    expect(remove('a+f+f2+b c', 'f')).toBe('a+f2+b c, a');
    expect(remove('a+b+f c', 'f b')).toBe('a c, c');
    expect(remove('g[a+f]+f2 c', 'g')).toBe('c, c');
    expect(doing('g[a+f b]+f2+f3 c', layers => ungroupLayers(layers, 'g', ['g']))).toBe('a+f b c, b');
    expect(doing('g[a+f b]+f2+f3 c', layers => ungroupLayers(layers, 'f3', ['g']))).toBe('a+f b c, b');
    expect(doing('d+g[a+f b]+f2+c', layers => ungroupLayers(layers, 'c', ['g']))).toBe('d+a+f+b+c, c');
  });

  it('is grouped and copied with its layer, and for a group stands for that', () => {
    const group = (text: string, ids: string) => doing(text, layers => groupLayers(layers, ids.split(' ')[0], ids.split(' ')));
    expect(group('a+f b+f2 c', 'a b')).toBe('Group 1[a+f b+f2] c, Group 1');
    expect(group('a+f+b c', 'f')).toBe('Group 1[a+f+b] c, Group 1');
    expect(group('a+b+f c', 'f')).toBe('a+Group 1[b+f] c, Group 1');
    const copy = (text: string, ids: string) => doing(text, layers => duplicateLayers(layers, ids.split(' ')[0], ids.split(' ')))?.replaceAll(' copy', '*');
    expect(copy('a+f+b+f2 c', 'a')).toBe('a+f+b+f2 a*+f+b*+f2 c, a*');
    expect(copy('a+f+b+f2 c', 'b')).toBe('a+f+b+f2+b*+f2 c, b*');
    // By itself it is for the same layer, right above the one it was made of.
    expect(copy('a+f+f2+b', 'f')).toBe('a+f+f*+f2+b, f*');
    expect(copy('a f c', 'f')).toBe('a f f* c, f*');
  });

  it('is clipped and released: for the one below it, above all there is of what is clipped', () => {
    const clip = (text: string, ids: string, change = {}) => {
      const layers = stack(text, change);
      return `${clippingOf(layers, ids.split(' '))}: ${doing(text, l => toggleClipping(l, ids.split(' ')[0], ids.split(' ')), change)}`;
    };
    expect(clip('a+f+b+f2 c', 'f')).toBe('release: a+b+f2 f c, f');
    expect(clip('a+f+b+f2 c', 'f2')).toBe('release: a+f+b f2 c, f2');
    expect(clip('a+f+b+f2 c', 'f f2')).toBe('release: a+b f f2 c, f');
    expect(clip('a+b+f2 f c', 'f')).toBe('clip: a+b+f2+f c, f');
    expect(clip('a f c', 'f')).toBe('clip: a+f c, f');
    expect(clip('f a', 'f')).toBe('null: null');
    expect(clip('g[a f] c', 'f')).toBe('clip: g[a+f] c, f');
    // Layers are clipped and released as if there were no filters.
    expect(clip('a+f b+f2 c', 'b')).toBe('clip: a+f+b+f2 c, b');
    expect(clip('a+f+b+f2 c', 'b')).toBe('release: a+f b+f2 c, b');
    // One step of its own with no place changed is only that.
    const { entry } = toggleClipping(stack('a f'), 'f', ['f'])!;
    expect(entry).toMatchObject({ type: 'props', before: { clipped: false }, after: { clipped: true } });
  });

  it('goes back to where it was as long as the layers stand as All below left them', () => {
    const layers = stack('a+f+b+f2 c'), all = toggleClipping(layers, 'f', ['f'])!, step = all.entry as StackEntry;
    expect(textOf(all.layers)).toBe('a+b+f2 f c');
    const moved = all.layers.map(layer => (layer.id === 'f' ? { ...layer, opacity: 0.5 } : layer)) as Layer[];
    expect(standsAsLeft(moved, step)).toBe(true);
    const back = putBack(moved, 'f', step)!;
    expect(textOf(back.layers)).toBe('a+f+b+f2 c');
    expect(back.layers.find(({ id }) => id === 'f')!.opacity).toBe(0.5);
    const more = addLayer(moved, 'c', makeLayer(W, H, { id: 'new' })).layers;
    expect([standsAsLeft(more, step), putBack(more, 'f', step)]).toEqual([false, null]);
  });
});

/** Modes in which a pixel that is off by one gives one that is off by little more. */
const MODES = (Object.keys(BLEND_MODE_LABELS) as BlendMode[]).filter(mode => !['color-burn', 'color-dodge', 'soft-light', 'hue', 'saturation'].includes(mode));

/** Pixels of all sorts: clear, see-through and opaque. */
function noise(id: string, rest: Partial<PixelLayer> = {}): PixelLayer {
  const layer = { ...makeLayer(W, H, { id }), ...rest }, pixels = new ImageData(W, H);
  for (let i = 0; i < pixels.data.length; i += 4) pixels.data.set([byte(), byte(), byte(), pick([0, 255, byte()])], i);
  layer.canvas.getContext('2d')!.putImageData(pixels, 0, 0);
  return layer;
}
function coverage(): LayerMask {
  const tile = new Uint8Array(MASK_TILE_BYTES);
  for (let i = 0; i < W * H; i++) tile[Math.floor(i / W) * MASK_TILE + i % W] = pick([0, 255, byte()]);
  return { mask: Mask.tiles(W, H, [tile]), outside: 0, enabled: next() < 0.8, linked: true };
}
const read = (canvas: HTMLCanvasElement) => canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;

function picture(layers: readonly Layer[], source: StackSource = liveSource(W, H, null, layers)) {
  const canvas = makeCanvas(W, H);
  renderStack(canvas.getContext('2d')!, stackTree(layers), { x: 0, y: 0, w: W, h: H }, source);
  return read(canvas);
}
/** The most two pictures are apart, colours counted as much as they show. */
function apart(a: Uint8ClampedArray, b: Uint8ClampedArray) {
  const shown = (d: Uint8ClampedArray, i: number) => (i % 4 === 3 ? d[i] : d[i] * d[i | 3] / 255);
  let most = 0;
  for (let i = 0; i < a.length; i++) most = Math.max(most, Math.abs(shown(a, i) - shown(b, i)));
  return most;
}

/** Whatever a stack may be. Filters are for one layer each, but for a few where `loose`, and those that look around in any mode, or `plainly` with nothing of their own. `empty` layers are quicker, where only their places count. */
function anyStack(kind: Adjustment, { plainly = false, loose = false, empty = false } = {}): Layer[] {
  const pixels = (id: string, rest: Partial<PixelLayer> = {}) => (empty ? { ...makeLayer(W, H, { id }), ...rest } : noise(id, rest));
  const layers: Layer[] = [pixels('0'), ...(next() < 0.5 ? [makeAdjustment('f0', kind, { clipped: true })] : [])];
  let count = 0;
  const add = (parent: string | undefined, depth: number) => {
    for (let i = 1 + int(4); i > 0; i--) {
      const id = `${++count}`, what = pick(depth < 2 ? ['pixels', 'pixels', 'pixels', 'group', 'group', 'adjustment'] : ['pixels', 'pixels', 'adjustment']);
      const rest = {
        name: id, ...(parent ? { parent } : {}), ...(next() < 0.4 ? { clipped: true } : {}), visible: next() < 0.85, opacity: pick([1, 1, next()]),
        mask: next() < 0.3 ? coverage() : undefined, blendMode: pick(['normal', 'normal', ...MODES] as const),
      };
      if (what === 'group') {
        add(id, depth + 1);
        layers.push(makeGroup(id, { ...rest, blendMode: pick(['pass-through', 'pass-through', rest.blendMode]) }));
      } else {
        layers.push(what === 'pixels' ? pixels(id, rest) : makeAdjustment(id, ADJUST, rest));
      }
      if (what === 'adjustment') continue;
      for (let j = pick([0, 0, 1, 1, 2]); j > 0; j--) {
        const own = plainly ? {} : { opacity: pick([1, next()]), mask: next() < 0.3 ? coverage() : undefined, ...(kind === FILTER || kind === IDLE ? {} : { blendMode: pick(['normal', 'normal', ...MODES] as const) }) };
        layers.push(makeAdjustment(`f${++count}`, kind, { ...(parent ? { parent } : {}), ...own, name: `f${count}`, visible: next() < 0.8, clipped: true }));
      }
    }
  };
  add(undefined, 0);
  return repairStack(layers.map(layer => (loose && isFilter(layer) && next() < 0.15 ? { ...layer, clipped: false } : layer))) as Layer[];
}
const without = (layers: readonly Layer[]) => layers.filter(layer => !isFilter(layer));
const texts = (layers: readonly Layer[]) => JSON.stringify([textOf(layers), layers.map(({ id, blendMode, opacity, visible, mask }) => [id, blendMode, opacity, visible, !!mask?.enabled])]);

describe('over any stack', () => {
  it.each([1, 2, 3])('filters that do nothing leave the picture as it is without them (%i)', seed => {
    next = random(seed);
    for (let n = 0; n < 40; n++) {
      const layers = anyStack(IDLE, { loose: true });
      // A group with anything on it is a picture of its own.
      const alone = new Set(layers.filter(({ id }) => filtersOf(layers, id).some(({ visible }) => visible)).map(({ id }) => id));
      const other = without(layers).map(layer => (layer.kind === 'group' && layer.blendMode === 'pass-through' && alone.has(layer.id) ? { ...layer, blendMode: 'normal' as const } : layer));
      expect(apart(picture(layers), picture(other)), texts(layers)).toBe(0);
    }
  });

  it.each([1, 2, 3])('one that works is as if it were worked into the pixels of its layer, whatever is set for that (%i)', seed => {
    next = random(seed + 10);
    let filtered = 0;
    for (let n = 0; n < 30; n++) {
      let layers = anyStack(FILTER, { plainly: true }).filter((layer, _, all) => !isFilter(layer) || isPixelLayer(baseOf(all, layer.id)!));
      const same = () => {
        const worked = without(layers).map(layer => {
          const by = filtersOf(layers, layer.id).filter(({ visible }) => visible).length;
          if (!isPixelLayer(layer) || by % 2 === 0) return layer;
          filtered++;
          const canvas = makeCanvas(W, H), pixels = layer.canvas.getContext('2d')!.getImageData(0, 0, W, H);
          pixels.data.forEach((v, i) => { if (i % 4 < 3) pixels.data[i] = 255 - v; });
          canvas.getContext('2d')!.putImageData(pixels, 0, 0);
          return { ...layer, canvas };
        });
        expect(apart(picture(layers), picture(worked)), texts(layers)).toBeLessThanOrEqual(1.5);
      };
      same();
      const { id } = pick(layers.filter(layer => filtersOf(layers, layer.id).length > 0 || layer.id === '0'));
      const changes: Partial<Layer>[] = [{ opacity: 0.3 }, { blendMode: 'screen' }, { mask: coverage() }, { visible: false }, { visible: true, blendMode: 'normal' }];
      for (const change of changes) {
        layers = layers.map(layer => (layer.id === id ? { ...layer, ...change } as Layer : layer));
        same();
      }
    }
    expect(filtered).toBeGreaterThan(100);
  });

  it.each([1, 2, 3])('layers go where they would without filters, and each of those with its own (%i)', seed => {
    next = random(seed + 20);
    const done = new Map<string, number>();
    for (let n = 0; n < 300; n++) {
      const layers = anyStack(IDLE, { empty: true }), plain = repairStack(without(layers)), own = (some: readonly Layer[]) => new Map(some.filter(isFilter).map(layer => [layer.id, baseOf(some, layer.id)?.id ?? null]));
      const some = [...new Set(Array.from({ length: 1 + int(3) }, () => pick(plain).id))], [id] = some;
      const groups = [null, ...plain.filter(({ kind }) => kind === 'group').map(layer => layer.id)], parent = pick(groups);
      const above = pick([null, ...plain.filter(layer => (layer.parent ?? null) === parent).map(layer => layer.id)]);
      const up = next() < 0.5, made = makeLayer(W, H, { id: 'new' });
      const commands: Record<string, (of: readonly Layer[]) => readonly Layer[] | null> = {
        move: of => placeAt(of, some, { parent, above }),
        step: of => { const place = stepPlace(of, id, up); return place && placeAt(of, [id], place); },
        group: of => groupLayers(of, id, some)?.layers ?? null,
        ungroup: of => ungroupLayers(of, id, some)?.layers ?? null,
        clip: of => toggleClipping(of, id, some)?.layers ?? null,
        delete: of => deleteLayers(of, id, some)?.layers ?? null,
        duplicate: of => duplicateLayers(of, id, some)?.layers ?? null,
        add: of => addLayer(of, id, made).layers,
        image: of => addLayer(of, id, made, imagePlace(of, id)).layers,
      };
      const what = pick(Object.keys(commands)), after = commands[what](layers), wanted = commands[what](plain), said = `${what} ${some} ${parent}/${above} ${up}: ${textOf(layers)}`;
      if (!after || !wanted) {
        expect([after, wanted], said).toEqual([null, null]);
        continue;
      }
      done.set(what, (done.get(what) ?? 0) + 1);
      expect(textOf(without(after), 'name'), said).toBe(textOf(wanted, 'name'));
      const [was, now] = [own(layers), own(after)], ids = new Set(after.map(layer => layer.id));
      for (const [filter, of] of was) {
        if (of !== null && now.has(filter)) expect(now.get(filter), `${said}: ${filter}`).toBe(of);
        // It has gone only with what it was for.
        else if (!now.has(filter)) expect(ids.has(of!), `${said}: ${filter}`).toBe(false);
      }
      expect(repairStack(after), said).toBe(after);
    }
    expect(done.size).toBe(9);
  });

  it.each([['One that turns colours', FILTER] as [string, Adjustment], ...REACHING].flatMap(kind => [1, 2, 3].map(seed => [...kind, seed] as const)))('%s: Apply to layer is refused, or leaves the picture as it is (%#)', (_, kind, seed) => {
    next = random(seed + 30);
    const said = new Map<string, number>();
    for (let n = 0; n < 60; n++) {
      const layers = anyStack(kind, { loose: true }), before = picture(layers);
      for (const { id } of layers.filter(isFilter)) {
        const refusal = cantApply(layers, id), made = applyFilter(layers, id, id, SIZE);
        const what = refusal?.replace(/“.*”/, '“…”') ?? 'applied';
        said.set(what, (said.get(what) ?? 0) + 1);
        expect(made === null).toBe(refusal !== null);
        if (!made) continue;
        expect(apart(before, picture(made.layers)), `${id}: ${texts(layers)}`).toBeLessThanOrEqual(1.5);
        expect(made.layers).toHaveLength(layers.length - 1);
        expect(made.layers.find(layer => layer.id === made.activeLayerId)!.id).toBe(baseOf(layers, id)?.id ?? made.activeLayerId);
      }
    }
    expect(said.get('applied')).toBeGreaterThan(30);
    expect(said.size).toBeGreaterThanOrEqual(5);
  });

  it.each([['One that turns colours', FILTER] as [string, Adjustment], ...REACHING].flatMap(kind => [1, 2].map(seed => [...kind, seed] as const)))('%s: merging a layer with its filters, or one of those into it, leaves the picture as it is (%#)', (_, kind, seed) => {
    next = random(seed + 40);
    let merged = 0;
    for (let n = 0; n < 70; n++) {
      const layers = anyStack(kind, { loose: true }), { id } = pick(layers), merge = mergeOf(layers, [id]);
      if (!merge || merge.refusal || !isShown(layers, id)) continue;
      // (One layer that is merged into another gives another picture where there is more below, as ever.)
      const isOwn = merge.kind === 'clipped' || (isFilter(itemOf(layers, id)!.layer) && baseOf(layers, id) !== null);
      if (!isOwn) continue;
      merged++;
      const { layers: after } = mergeLayers(layers, id, [id], SIZE)!;
      expect(apart(picture(layers), picture(after)), `${id}: ${texts(layers)}`).toBeLessThanOrEqual(1.5);
      expect(repairStack(after)).toBe(after);
    }
    expect(merged).toBeGreaterThan(8);
  });

  it.each([['one that turns colours', FILTER] as [string, Adjustment], ...REACHING])('merges and flattens what shows with its filters, as %s, whose hidden ones go with their layer', (_, kind) => {
    next = random(50);
    for (let n = 0; n < 30; n++) {
      const layers = anyStack(kind, { loose: true }), made = mergeVisible(layers, layers[0].id, SIZE);
      if (!made) continue;
      expect(apart(picture(layers), picture(made.layers)), texts(layers)).toBeLessThanOrEqual(1.5);
      expect(repairStack(made.layers)).toBe(made.layers);
      // (A plain list has an entry of its own, which `layer-ops.test.ts` undoes.)
      if (made.entry.type !== 'stack') continue;
      const undone = restoreStack(made.layers, made.entry, 'before', remakeLayers([made.entry], 'before', made.layers).get(made.entry)!);
      expect(textOf(undone)).toBe(textOf(layers));
      expect(picture(undone)).toEqual(picture(layers));
    }
  });
});

describe('merging', () => {
  const merge = (text: string, ids: string, change: Record<string, Partial<Layer>> = {}) => {
    const layers = stack(text, change), marked = ids.split(' '), { kind, refusal } = mergeOf(layers, marked) ?? {};
    return refusal ?? `${kind}: ${textOf(mergeLayers(layers, marked[0], marked, SIZE)!.layers)}`;
  };

  it('works a layer’s own filters in with what is clipped to it, and one by one', () => {
    expect(merge('a+f+b c', 'a')).toBe('clipped: a c');
    expect(merge('a+f b', 'a')).toBe('clipped: a b');
    expect(merge('a+b+f c', 'b')).toBe('clipped: a+b c');
    expect(merge('a+f+f2 b', 'f')).toBe('down: a+f2 b');
    expect(merge('a+f+f2 b', 'f2')).toBe('Apply “f” below it first');
    expect(merge('a+f+f2 b', 'f2', { f: { visible: false } })).toBe('down: a+f b');
    expect(merge('a+f b', 'f', { f: { visible: false } })).toBe('It is hidden. Show it first');
    expect(merge('a f b', 'f')).toBe('down: a b');
    expect(merge('g[a]+f', 'f')).toBe('“g” is a group, which can be merged first');
  });

  it('never goes past a filter that shows, keeps those of a group, and takes one only with its layer', () => {
    expect(merge('a+f b', 'b')).toBe('“f” lies in between. Apply it first');
    expect(merge('a+f b', 'b', { f: { visible: false } })).toBe('down: a+f');
    expect(merge('g[a b]+f', 'g')).toMatch(/^group: \S{36}\+f$/);
    expect(merge('a+f b c', 'a b')).toMatch(/^marked: \S{36} c$/);
    expect(merge('a+f b c', 'f b')).toBe('Mark layers of one group, with what they are clipped to');
  });
});

describe('Apply to layer', () => {
  const why = (text: string, id: string, change = {}) => cantApply(stack(text, change), id);

  it('says why it can’t be used', () => {
    expect([why('a+f b', 'f'), why('a f', 'f'), why('a b f', 'f', { a: { visible: false } }), why('a+f+f2', 'f')]).toEqual([null, null, null, null]);
    expect(why('a b f', 'f')).toBe('It works on several layers. Choose “This layer” first, or merge them');
    expect(why('a+b f', 'f')).toBe('It works on several layers. Choose “This layer” first, or merge them');
    expect(why('a f', 'f', { a: { visible: false } })).toBe('Nothing below it shows');
    expect(why('a+f f2', 'f2')).toBe('Apply “f” below it first');
    expect(why('g[a] f', 'f')).toBe('“g” is a group, which can be merged first');
    expect(why('a g[f b]', 'f')).toBe('“a” is outside this group. Move the filter there first');
    expect(why('a f', 'f', { f: { visible: false } })).toBe('It is hidden. Show it first');
    expect(why('a adj', 'adj')).toBe('This is not a filter');
  });

  it('leaves the layer its own mask, mode and opacity, and is one step', () => {
    const mask = coverage(), layers = [noise('a'), noise('b', { opacity: 0.4, blendMode: 'multiply', mask }), makeAdjustment('f', FILTER, { clipped: true })], made = applyFilter(layers, 'f', 'f', SIZE)!;
    expect(made.layers[1]).toMatchObject({ id: 'b', opacity: 0.4, blendMode: 'multiply', mask });
    expect(made.activeLayerId).toBe('b');
    const undone = restoreStack(made.layers, made.entry as StackEntry, 'before', remakeLayers([made.entry], 'before', made.layers).get(made.entry)!);
    expect([textOf(undone), picture(undone)]).toEqual(['a b+f', picture(layers)]);
  });

  it('works in what one that looks around has seen of the layer: its mask, and its opacity under one for all below', () => {
    const blur = REACHING[0][1], mask = { ...coverage(), enabled: true }, set = { opacity: 0.4, blendMode: 'multiply' as const, mask };
    const own = [noise('a'), noise('b', set), makeAdjustment('f', blur, { clipped: true })], [, onOwn] = applyFilter(own, 'f', 'f', SIZE)!.layers;
    expect([onOwn.mask, onOwn.opacity, onOwn.blendMode]).toEqual([undefined, 0.4, 'multiply']);
    const all = [noise('b', set), makeAdjustment('f', blur)], [onAll] = applyFilter(all, 'f', 'f', SIZE)!.layers;
    expect([onAll.mask, onAll.opacity, onAll.blendMode]).toEqual([undefined, 1, 'multiply']);
    // A mask that is off has nothing to do with it.
    const off = { ...mask, enabled: false }, [, stays] = applyFilter([own[0], { ...own[1], mask: off }, own[2]], 'f', 'f', SIZE)!.layers;
    expect(stays.mask).toBe(off);
  });

  it('merges what is clipped to a masked base onto the edge that a Blur gives it', () => {
    const mask = { ...coverage(), enabled: true }, layers = [
      noise('paper'), noise('a', { mask, opacity: 0.7, blendMode: 'multiply' }), makeAdjustment('f', REACHING[0][1], { clipped: true }), noise('b', { clipped: true }), makeAdjustment('f2', REACHING[3][1], { clipped: true }),
    ];
    const made = mergeLayers(layers, 'a', ['a'], SIZE)!;
    expect(textOf(made.layers)).toBe('paper a');
    expect([made.layers[1].mask, made.layers[1].opacity]).toEqual([undefined, 0.7]);
    expect(apart(picture(layers), picture(made.layers))).toBeLessThanOrEqual(1.5);
    // With none that looks around on the base it keeps its mask.
    expect(mergeLayers(layers.filter(({ id }) => id !== 'f'), 'a', ['a'], SIZE)!.layers[1].mask).toBe(mask);
  });

  it('is refused where the transparent pixels are locked and it would change them', () => {
    const [[, blur], [, keeping], [, sharpen], [, pixelate]] = REACHING, locked = "The transparent pixels of “a” are locked. Turn on “Keep the outline”, or unlock them first";
    const on = (kind: Adjustment, clipped: boolean) => cantApply([noise('a', { name: 'a', alphaLocked: true }), makeAdjustment('f', kind, { clipped })], 'f');
    for (const clipped of [true, false]) expect([on(blur, clipped), on(pixelate, clipped), on(keeping, clipped), on(sharpen, clipped), on(FILTER, clipped)]).toEqual([locked, locked, null, null, null]);
  });
});

describe('a step that shows in nothing', () => {
  it('is adding or deleting a filter that does nothing, but not on a group, which it makes a picture of its own', () => {
    const removed = (text: string, id: string) => isUnseenStep(deleteLayers(stackOf(text, name => named(name, IDLE)), id, [id])!.entry as HistoryEntry);
    expect([removed('a+f b', 'f'), removed('a f b', 'f'), removed('g[a]+f b', 'f'), removed('g[a] f b', 'f'), removed('g[a+f] b', 'f')]).toEqual([true, true, false, true, true]);
    expect(isUnseenStep(deleteLayers(stack('a+f b'), 'f', ['f'])!.entry)).toBe(false);
    expect(isUnseenStep(ungroupLayers(stackOf('g[a]+f b', name => named(name, IDLE)), 'g', ['g'])!.entry)).toBe(false);
    expect(isUnseenStep(ungroupLayers(stack('g[a] b'), 'g', ['g'])!.entry)).toBe(true);
  });
});

it('a group with a filter in it isn’t shown moved as one image, as grain lies on the page, and with one on it is, to which that is then done', () => {
  const whole = (text: string, change = {}) => goesWhole(itemOf(stack(text, change), 'g')!);
  expect([whole('g[a b]'), whole('g[a+f b]'), whole('g[a+b+f]'), whole('g[a h[b f]]'), whole('g[a]+f'), whole('g[a+f]', { f: { visible: false } })]).toEqual([true, false, false, false, true, true]);
});

it('nothing shows of a filter whose layer is hidden, or the base of that, and people are told which', () => {
  const why = (hidden: string, id = 'f') => whatHidesLayer(stack('a+b+f g[c+f2]', { [hidden]: { visible: false } }), id);
  expect([why('f'), why('b'), why('a'), why('c'), why('g', 'f2')]).toEqual([
    'This filter is hidden', 'This filter works on “b”, which is hidden', '“b” is clipped to “a”, which is hidden', null, 'This filter is in “g”, which is hidden',
  ]);
});
