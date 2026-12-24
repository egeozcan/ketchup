import { describe, expect, it } from 'vitest';
import { baseOf, descendants, flatLayers, isShown, itemOf, repairStack, stackTree, type StackItem } from '../src/engine/layer-tree.ts';
import { Mask } from '../src/engine/mask.ts';
import type { Layer } from '../src/types.ts';
import { makeAdjustment, makeGroup, makeLayer } from './helpers.ts';

const pixels = (id: string, rest: Parameters<typeof makeLayer>[2] = {}) => makeLayer(4, 4, { id, ...rest });
const nothing = { type: 'nothing', settings: {} };
const mask = (enabled = true) => ({ mask: Mask.rect(4, 4, { x: 0, y: 0, w: 2, h: 2 }), outside: 255 as const, enabled, linked: true });

/** The tree as text: `group[inside] base+clipped`. */
const drawn = (items: readonly StackItem[]): string => items.map(({ layer, children, clipped }) => (
  layer.id + (layer.kind === 'group' ? `[${drawn(children)}]` : '') + clipped.map(over => `+${drawn([over])}`).join(''))).join(' ');
const ids = (layers: readonly Layer[] | null) => layers && layers.map(layer => layer.id).join(' ');

describe('the tree of a stack', () => {
  it('holds what is in a group below it, and what is clipped with its base', () => {
    const layers = [
      pixels('paper'), pixels('a', { parent: 'g' }), pixels('b', { parent: 'g', clipped: true }), pixels('c', { parent: 'inner' }),
      makeGroup('inner', { parent: 'g' }), makeGroup('g'), pixels('d', { clipped: true }), pixels('e', { clipped: true }), pixels('top'),
    ];
    expect(drawn(stackTree(layers))).toBe('paper g[a+b inner[c]]+d+e top');
    expect(itemOf(layers, 'c')!.parent!.parent!.layer.id).toBe('g');
    expect(ids(descendants(layers, 'g'))).toBe('a b c inner');
    expect(ids(descendants(layers, 'a'))).toBe('');
    // Kept for the array, so asking costs nothing the next time.
    expect(stackTree(layers)).toBe(stackTree(layers));
  });

  it('clips to the nearest layer below in the same group that is not clipped, and to nothing where there is none', () => {
    const layers = [
      pixels('lowest', { clipped: true }), pixels('on lowest', { clipped: true }), pixels('first', { parent: 'g', clipped: true }), makeGroup('g'),
      pixels('on g', { clipped: true }), makeAdjustment('curve', nothing), pixels('on curve', { clipped: true }), pixels('on that', { clipped: true }),
    ];
    const base = (id: string) => baseOf(layers, id)?.id ?? null;
    expect(['lowest', 'on lowest', 'first', 'g', 'on g', 'curve', 'on curve', 'on that'].map(base))
      .toEqual([null, 'lowest', null, null, 'g', null, null, 'on curve']);
  });

  it('shows a layer with its groups and its base', () => {
    const shown = (hidden: string) => {
      const layers = [
        pixels('a', { parent: 'inner' }), pixels('b', { parent: 'inner', clipped: true }), makeGroup('inner', { parent: 'g' }), makeGroup('g'),
        pixels('c', { clipped: true }),
      ].map(layer => ({ ...layer, visible: layer.id !== hidden }));
      return layers.filter(layer => isShown(layers, layer.id)).map(layer => layer.id).join(' ');
    };
    expect(shown('')).toBe('a b inner g c');
    expect(shown('a')).toBe('inner g c');
    expect(shown('b')).toBe('a inner g c');
    expect(shown('inner')).toBe('g c');
    expect(shown('g')).toBe('');
    expect(shown('c')).toBe('a b inner g');
    expect(isShown([], 'a')).toBe(false);
  });
});

describe('a flat stack', () => {
  it('is the very array where that holds only pixel layers, hidden and see-through ones too', () => {
    const layers = [pixels('a'), pixels('b', { visible: false, blendMode: 'multiply' }), pixels('c', { opacity: 0.5 })];
    expect(flatLayers(layers)).toBe(layers);
    // Clipped to nothing is not clipped; clipped but hidden shows nothing.
    const clipped = [pixels('a', { clipped: true }), pixels('b', { clipped: true, visible: false })];
    expect(flatLayers(clipped)).toBe(clipped);
  });

  it('is the pixel layers shown where there are groups that change nothing, one array for one stack', () => {
    const layers = [
      pixels('a'), pixels('b', { parent: 'g' }), pixels('c', { parent: 'g', visible: false }), makeGroup('g'),
      makeAdjustment('off', nothing, { visible: false }), pixels('d', { parent: 'n', opacity: 0.5 }), makeGroup('n', { blendMode: 'normal' }),
      pixels('e', { parent: 'hidden' }), makeGroup('hidden', { visible: false, blendMode: 'multiply' }),
      // It shows nothing, so nothing that is set for it does.
      pixels('f', { parent: 'empty', visible: false }), makeGroup('empty', { opacity: 0.5, blendMode: 'screen', mask: mask() }),
    ];
    expect(ids(flatLayers(layers))).toBe('a b d');
    expect(flatLayers(layers)).toBe(flatLayers(layers));
    expect(flatLayers(layers.map(layer => ({ ...layer })))).not.toBe(flatLayers(layers));
  });

  it.each<[string, Layer[]]>([
    ['a blend mode', [pixels('a'), pixels('b', { blendMode: 'multiply' })]],
    ['a mask', [pixels('a', { mask: mask() })]],
    ['a clipped layer', [pixels('a'), pixels('b', { clipped: true })]],
    ['an adjustment', [pixels('a'), makeAdjustment('b', nothing)]],
    ['a group with opacity', [pixels('a', { parent: 'g' }), makeGroup('g', { opacity: 0.5 })]],
    ['a group with a mode', [pixels('a', { parent: 'g' }), makeGroup('g', { blendMode: 'multiply' })]],
    ['a group with a mask', [pixels('a', { parent: 'g' }), makeGroup('g', { mask: mask() })]],
    ['a layer clipped to a group', [pixels('a', { parent: 'g' }), makeGroup('g'), pixels('b', { clipped: true })]],
    ['any of them within groups', [pixels('a', { parent: 'h', blendMode: 'darken' }), makeGroup('h', { parent: 'g' }), makeGroup('g')]],
  ])('is none with %s', (_, layers) => {
    expect(flatLayers(layers)).toBeNull();
  });

  it('is one again where what makes it more is hidden or turned off', () => {
    expect(flatLayers([pixels('a', { mask: mask(false) })])).not.toBeNull();
    expect(flatLayers([pixels('a', { parent: 'g', blendMode: 'multiply' }), makeGroup('g', { visible: false })])).toEqual([]);
  });
});

describe('repairStack', () => {
  it('leaves a sound stack alone', () => {
    const layers = [pixels('a', { parent: 'g' }), pixels('b', { parent: 'g', clipped: true }), makeGroup('g'), pixels('c')];
    expect(repairStack(layers)).toBe(layers);
  });

  it('drops no layer, whatever is wrong with it', () => {
    const layers = [
      pixels('nowhere', { parent: 'gone' }), pixels('in a layer', { parent: 'nowhere' }), makeGroup('g'), pixels('above its group', { parent: 'g' }),
      makeGroup('one', { parent: 'two' }), makeGroup('two', { parent: 'one' }), makeGroup('self', { parent: 'self' }), pixels('in self', { parent: 'self' }),
    ];
    const sound = repairStack(layers);
    expect(drawn(stackTree(sound))).toBe('nowhere in a layer g[above its group] one[two[]] self[in self]');
    expect(ids(sound)).toBe('nowhere in a layer above its group g two one in self self');
    expect(sound.find(layer => layer.id === 'nowhere')).not.toHaveProperty('parent');
    expect(repairStack(sound)).toBe(sound);
    expect(layers[0].parent).toBe('gone');
  });

  it('keeps the order of what it leaves in place, and gathers strays below their group', () => {
    const layers = [pixels('a', { parent: 'g' }), pixels('x'), pixels('b', { parent: 'g' }), makeGroup('g'), pixels('c')];
    expect(ids(repairStack(layers))).toBe('x a b g c');
  });

  it('forgets that a layer was clipped where there is nothing to clip it to', () => {
    const sound = repairStack([pixels('a', { clipped: true }), pixels('b', { clipped: true }), makeAdjustment('c', nothing), pixels('d', { clipped: true })]);
    expect(sound.map(layer => !!layer.clipped)).toEqual([false, true, false, false]);
  });
});
