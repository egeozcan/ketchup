import { describe, expect, it } from 'vitest';
import { baseOf, descendants, flatLayers, imagePlace, insideOf, isList, isShown, itemOf, layersBelow, newPlace, paintPlace, placeAt, repairStack, stackTree, stepPlace, whiteAround, type Place } from '../src/engine/layer-tree.ts';
import { Mask } from '../src/engine/mask.ts';
import type { Layer } from '../src/types.ts';
import { makeAdjustment, makeGroup, makeLayer } from './helpers.ts';
import { stackOf, textOf } from './stack-text.ts';

const pixels = (id: string, rest: Parameters<typeof makeLayer>[2] = {}) => makeLayer(4, 4, { id, ...rest });
const nothing = { type: 'nothing', settings: {} };
const mask = (enabled = true) => ({ mask: Mask.rect(4, 4, { x: 0, y: 0, w: 2, h: 2 }), outside: 255 as const, enabled, linked: true });

const ids = (layers: readonly Layer[] | null) => layers && layers.map(layer => layer.id).join(' ');

describe('the tree of a stack', () => {
  it('holds what is in a group below it, and what is clipped with its base', () => {
    const layers = [
      pixels('paper'), pixels('a', { parent: 'g' }), pixels('b', { parent: 'g', clipped: true }), pixels('c', { parent: 'inner' }),
      makeGroup('inner', { parent: 'g' }), makeGroup('g'), pixels('d', { clipped: true }), pixels('e', { clipped: true }), pixels('top'),
    ];
    expect(textOf(layers)).toBe('paper g[a+b inner[c]]+d+e top');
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

  it('leaves out a visible layer whose base is hidden', () => {
    const layers = [pixels('a', { visible: false }), pixels('b', { clipped: true }), pixels('c')];
    expect(ids(flatLayers(layers))).toBe('c');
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
    expect(textOf(sound)).toBe('nowhere in a layer g[above its group] one[two[]] self[in self]');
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

describe('another place for layers', () => {
  const stack = (text: string) => stackOf(text, id => (id.startsWith('adj') ? makeAdjustment(id, nothing) : pixels(id)));
  /** Where `ids` go, as `placeAt` is told: `group/above`, either of which may be missing. */
  const move = (text: string, ids: string, to: string) => {
    const layers = stack(text), [parent, above] = to.split('/'), before = textOf(layers);
    const after = placeAt(layers, ids.split(' '), { parent: parent || null, above: above || null });
    expect(textOf(layers)).toBe(before);
    expect(after === layers).toBe(textOf(after) === before);
    // Sound as it is, so nothing that was marked comes back to life in a later change.
    expect(repairStack(after)).toBe(after);
    return textOf(after);
  };

  it.each([
    ['up and down a list', 'a b c', 'a', '/b', 'b a c'],
    ['to the bottom', 'a b c', 'c', '/', 'c a b'],
    ['where it is', 'a b c', 'b', '/a', 'a b c'],
    ['above itself', 'a b c', 'b', '/b', 'a b c'],
    ['several, in their order, above one of them', 'a b c d', 'd a c', '/c', 'b a c d'],
    ['into a group, at the top and at the bottom of it', 'a g[b c]', 'a', 'g/c', 'g[b c a]'],
    ['into a group, lowest', 'g[b c] a', 'a', 'g/', 'g[a b c]'],
    ['out of a group', 'g[a b] c', 'a', '/g', 'g[b] a c'],
    ['a group, with what is in it', 'g[a h[b]] c', 'g', '/c', 'c g[a h[b]]'],
    ['a layer and the group it is in', 'g[a b] c', 'a g', '/c', 'c g[a b]'],
    ['from groups apart, into another', 'g[a b] h[c d] i[]', 'd a', 'i/', 'g[b] h[c] i[a d]'],
  ])('takes them %s', (_, before, ids, to, after) => expect(move(before, ids, to)).toBe(after));

  it.each([
    ['takes along what is clipped to it', 'a+b+c d', 'a', '/d', 'd a+b+c'],
    ['clips what comes between a base and those clipped to it', 'x a+b+c', 'x', '/a', 'a+x+b+c'],
    ['clips it further up the run, too', 'x a+b+c', 'x', '/b', 'a+b+x+c'],
    ['clips a base with its run, and a group, there', 'a+b c+d g[e]', 'c g', '/a', 'a+c+d+g[e]+b'],
    ['leaves what comes above a run alone', 'x a+b', 'x', '/b', 'a+b x'],
    ['keeps a clipped layer clipped within its run', 'a+b+c+d e', 'b', '/d', 'a+c+d+b e'],
    ['releases one that leaves it', 'a+b+c d', 'b', '/d', 'a+c d b'],
    ['releases one below its base', 'd a+b', 'b', '/d', 'd b a'],
    ['clips one from another base where it comes to stand', 'a+b c+d', 'b', '/c', 'a c+b+d'],
    ['releases several of a run that leave it together', 'a+b+c d', 'b c', '/d', 'a d b c'],
    ['keeps one clipped to a base that is moved, too', 'a+b c', 'a b', '/c', 'c a+b'],
    ['releases one that comes to stand on another moved with it', 'a+b x', 'b x', '/', 'b x a'],
    ['takes along a group clipped to it with one in that that is marked, too', 'a+g[b c] d', 'a b', '/d', 'd a+g[b c]'],
    ['releases one in a group its base is not in', 'a+b g[c]', 'b', 'g/c', 'a g[c b]'],
  ])('%s', (_, before, ids, to, after) => expect(move(before, ids, to)).toBe(after));

  it('is refused in the layer itself, in one that is no group or isn\'t there, and too deep', () => {
    expect(move('g[a h[b]] c', 'g', 'h/')).toBe('g[a h[b]] c');
    expect(move('g[a] c', 'g', 'g/')).toBe('g[a] c');
    expect(move('a b', 'a', 'b/')).toBe('a b');
    expect(move('a b', 'a', 'gone/')).toBe('a b');
    expect(move('a b', 'a', '/gone')).toBe('a b');
    expect(move('a g[b]', 'a', '/b')).toBe('a g[b]');
    expect(move('a b', 'gone', '/b')).toBe('a b');
    const deep = (depth: number, inside = 'a') => Array.from({ length: depth }).reduce<string>((text, _, i) => `g${depth - i}[${text}]`, inside);
    expect(move(`${deep(10)} x`, 'x', 'g10/')).toBe(deep(10, 'x a'));
    expect(move(`${deep(9)} x[b]`, 'x', 'g9/')).toBe(deep(9, 'x[b] a'));
    expect(move(`${deep(10)} x[b]`, 'x', 'g10/')).toBe(`${deep(10)} x[b]`);
    expect(move(`${deep(9)} x[y[b]]`, 'x', 'g9/')).toBe(`${deep(9)} x[y[b]]`);
  });

  it('is a step up or down the rows of the list, into open groups and out of them', () => {
    let layers: readonly Layer[] = stack('a g[b h[]] i[c] d+e').map(layer => (layer.id === 'i' ? { ...layer, closed: true } as Layer : layer));
    const walk = (id: string, up: boolean) => {
      const places = [textOf(layers)];
      for (let place = stepPlace(layers, id, up); place; place = stepPlace(layers, id, up)) {
        layers = placeAt(layers, [id], place);
        places.push(textOf(layers));
      }
      return places;
    };
    expect(walk('a', true)).toEqual([
      'a g[b h[]] i[c] d+e', 'g[a b h[]] i[c] d+e', 'g[b a h[]] i[c] d+e', 'g[b h[a]] i[c] d+e', 'g[b h[] a] i[c] d+e',
      'g[b h[]] a i[c] d+e', 'g[b h[]] i[c] a d+e', 'g[b h[]] i[c] d+a+e', 'g[b h[]] i[c] d+e+a',
    ]);
    // Going down it is the same but for the top of the run, where it was still clipped.
    expect(walk('a', false)).toEqual([
      'g[b h[]] i[c] d+e+a', 'g[b h[]] i[c] d+a+e', 'g[b h[]] i[c] a d+e', 'g[b h[]] a i[c] d+e', 'g[b h[] a] i[c] d+e',
      'g[b h[a]] i[c] d+e', 'g[b a h[]] i[c] d+e', 'g[a b h[]] i[c] d+e', 'a g[b h[]] i[c] d+e',
    ]);
    // A base goes with its run, past others with theirs row by row.
    layers = stack('a+b c+d');
    expect(walk('a', true)).toEqual(['a+b c+d', 'c+a+b+d', 'c+b+a+d', 'c+b+d+a']);
    expect(stepPlace(layers, 'gone', true)).toBeNull();
  });

  it('steps past an open group that it can\'t go into', () => {
    const nested = (inside: string, depth: number) => Array.from({ length: depth }).reduce<string>((text, _, i) => `g${depth - i}[${text}]`, inside);
    expect(stepPlace(stack(nested('x[a] y[b]', 9)), 'x', true)).toEqual({ parent: 'g9', above: 'y' });
    expect(stepPlace(stack(nested('x[a] y[b]', 9)), 'a', true)).toEqual({ parent: 'g9', above: 'x' });
    expect(stepPlace(stack(nested('x[a] y[b]', 8)), 'x', true)).toEqual({ parent: 'y', above: null });
  });

  it('for a new layer is above the active one, in its group, or on top in an open group', () => {
    const layers = stack('a g[b+c] h[d+e]').map(layer => (layer.id === 'h' ? { ...layer, closed: true } as Layer : layer));
    expect(newPlace(layers, 'a')).toEqual({ parent: null, above: 'a' });
    expect(newPlace(layers, 'b')).toEqual({ parent: 'g', above: 'b' });
    expect(newPlace(layers, 'g')).toEqual({ parent: 'g', above: 'c' });
    expect(newPlace(layers, 'h')).toEqual({ parent: null, above: 'h' });
    expect(newPlace(stack('g[]'), 'g')).toEqual({ parent: 'g', above: null });
    expect(newPlace(layers, 'gone')).toEqual({ parent: null, above: null });
  });

  it.each<[string, string, string[], Place]>([
    ['a b', 'a', [], { parent: null, above: 'a' }],
    // Above all that is clipped to the base, whichever of them is active.
    ['a+b+c d', 'a', [], { parent: null, above: 'c' }],
    ['a+b+c d', 'b', [], { parent: null, above: 'c' }],
    ['a+b+c', 'c', [], { parent: null, above: 'c' }],
    ['a g[b+c]+d e', 'b', [], { parent: 'g', above: 'c' }],
    ['g[]', 'g', [], { parent: 'g', above: null }],
    // Outside a group that is hidden, or that is clipped to something hidden.
    ['a g[h[b] c]+d e', 'b', ['h'], { parent: 'g', above: 'h' }],
    ['a g[h[b] c]+d e', 'b', ['g'], { parent: null, above: 'd' }],
    ['a g[h[b] c]+d e', 'g', ['g', 'h'], { parent: null, above: 'd' }],
    ['a+g[b] c', 'b', ['a'], { parent: null, above: 'g' }],
    // Beside a layer that is hidden itself.
    ['a g[b] c', 'b', ['b'], { parent: 'g', above: 'b' }],
  ])('has a place for an image in "%s" with %s active where that shows (hidden: %s)', (text, active, hidden, place) => {
    expect(imagePlace(stack(text).map(layer => (hidden.includes(layer.id) ? { ...layer, visible: false } : layer)), active)).toEqual(place);
  });

  it('is a list as long as there are only pixel layers, none in a group or clipped', () => {
    expect(isList(stack('a b c'))).toBe(true);
    expect(isList([pixels('a', { blendMode: 'multiply', opacity: 0.2, mask: mask() })])).toBe(true);
    for (const text of ['a+b', 'a g[]', 'g[a]', 'a adj']) expect(isList(stack(text)), text).toBe(false);
  });
});

const changed = (text: string, change: Record<string, Partial<Layer>> = {}) => (
  stackOf(text, id => (id === 'adj' ? makeAdjustment(id, nothing) : pixels(id))).map(layer => ({ ...layer, ...change[layer.id] }) as Layer));

describe('what is in a group', () => {
  it('is a stack of its own, with nothing of the group', () => {
    const layers = changed('a g[b+c h[d]]+e', { g: { opacity: 0.5, visible: false } });
    expect(textOf(insideOf(layers, 'g'))).toBe('b+c h[d]');
    const inside = insideOf(layers, 'g');
    expect(repairStack(inside)).toBe(inside);
    expect(textOf(insideOf(layers, 'h'))).toBe('d');
    // The layers themselves stay where they are.
    expect(textOf(layers)).toBe('a g[b+c h[d]]+e');
    expect(insideOf(layers, 'a')).toEqual([]);
  });
});

describe('what an adjustment works on', () => {
  const one = (id: string) => (id === 'adj' ? makeAdjustment(id, nothing) : pixels(id));
  const below = (text: string, change: Record<string, Partial<Layer>> = {}) => (
    textOf(layersBelow(stackOf(text, one).map(layer => ({ ...layer, ...change[layer.id] }) as Layer), 'adj')));

  it.each([
    ['all that is below it', 'a b+c g[d+e] adj f', 'a b+c g[d+e]'],
    ['what it is on in a group, and what that lies on', 'a g[b adj c] d', 'a b'],
    ['through several of them', 'a g[b h[c+d i[adj]] e] f', 'a b c+d'],
    ['its base, with what is clipped to that before it', 'a b+c+adj+d e', 'b+c'],
    ['a group it is clipped to', 'a g[b+c d]+adj', 'g[b+c d]'],
    ['nothing at the bottom', 'adj a', ''],
  ])('is %s', (_, text, expected) => expect(below(text)).toBe(expected));

  it('is no more than what is with it in a group that is made on its own', () => {
    expect(below('a g[b adj] d', { g: { blendMode: 'normal' } })).toBe('b');
    // As one is that has something clipped to it, if that is shown.
    expect(below('a g[b adj]+c')).toBe('b');
    expect(below('a g[b adj]+c', { c: { visible: false } })).toBe('a b');
    expect(below('a h[b g[c adj]] d', { h: { blendMode: 'multiply' } })).toBe('b c');
  });

  it('is a base by itself, whatever is set for that', () => {
    const [base, over] = layersBelow(stackOf('a+b+adj', one).map(layer => (
      layer.id === 'a' ? { ...layer, opacity: 0.4, blendMode: 'multiply', visible: false } : layer.id === 'b' ? { ...layer, opacity: 0.5 } : layer) as Layer), 'adj');
    expect(base).toMatchObject({ id: 'a', opacity: 1, blendMode: 'normal', visible: true });
    expect(over).toMatchObject({ id: 'b', opacity: 0.5, clipped: true });
  });
});

describe('white added around a drawing', () => {
  it('shows as its layer and the groups around that do together', () => {
    expect(whiteAround(changed('a b'))).toEqual({ opacity: 1, hidden: null });
    expect(whiteAround(changed('h[g[a]] b', { a: { opacity: 0.5 }, g: { opacity: 0.5 }, b: { visible: false } }))).toEqual({ opacity: 0.25, hidden: null });
    // The lowest with pixels gets it, whatever is below that.
    expect(whiteAround(changed('adj a', { adj: { opacity: 0.1 } }))).toEqual({ opacity: 1, hidden: null });
  });

  it('doesn\'t where that layer is hidden, or something hides it', () => {
    expect(whiteAround(changed('g[a]', { a: { visible: false }, g: { visible: false } }))).toEqual({ opacity: 0, hidden: 'itself' });
    const around = { opacity: 0, hidden: 'around' };
    expect(whiteAround(changed('g[a]', { g: { visible: false } }))).toEqual(around);
    expect(whiteAround(changed('adj a', { a: { clipped: true } }))).toEqual(around);
    const hides = { mask: { ...mask(), outside: 0 as const } };
    expect(whiteAround(changed('a', { a: hides }))).toEqual(around);
    expect(whiteAround(changed('g[a]', { g: hides }))).toEqual(around);
    // Showing all beyond the page, or turned off, a mask is no hindrance.
    expect(whiteAround(changed('g[a]', { a: { mask: mask() }, g: { mask: { ...hides.mask, enabled: false } } }))).toEqual({ opacity: 1, hidden: null });
  });
});

describe('the layer Child Mode paints on', () => {
  const place = (text: string, active: string, change?: Record<string, Partial<Layer>>) => paintPlace(changed(text, change), active);

  it('stays the active one where paint on that shows by itself, whatever lies above', () => {
    expect(place('a b c', 'a')).toBe('a');
    expect(place('a g[b] c', 'b')).toBe('b');
    expect(place('a+b c', 'a')).toBe('a');
    expect(place('a b', 'a', { a: { alphaLocked: true } as Partial<Layer> })).toBe('a');
    expect(place('a b', 'a', { a: { mask: mask(false) } })).toBe('a');
  });

  it('is else the topmost of all, if paint shows there', () => {
    expect(place('a g[b] c', 'g')).toBe('c');
    expect(place('a adj c', 'adj')).toBe('c');
    expect(place('a+b c', 'b')).toBe('c');
    expect(place('g[a+b] h[c] d', 'b')).toBe('d');
    expect(place('a b', 'a', { a: { visible: false } })).toBe('b');
    expect(place('a b', 'a', { a: { mask: mask() } })).toBe('b');
    for (const change of [{ visible: false }, { mask: mask() }]) expect(place('g[a] b', 'a', { g: change })).toBe('b');
    expect(place('a+g[b] c', 'b')).toBe('c');
    expect(place('a b', 'gone')).toBe('b');
  });

  it('is none where that is a group or an adjustment, hidden, masked, clipped or locked', () => {
    expect(place('a b g[c]', 'g')).toBeNull();
    expect(place('a b adj', 'adj')).toBeNull();
    expect(place('g[a+b]', 'b')).toBeNull();
    expect(place('a+b', 'b')).toBeNull();
    for (const change of [{ visible: false }, { mask: mask() }, { alphaLocked: true }]) expect(place('g[a] b', 'g', { b: change as Partial<Layer> })).toBeNull();
  });

  it.each([
    { type: 'blur', settings: { radius: 6 } }, { type: 'sharpen', settings: {} }, { type: 'pixelate', settings: { size: 4 } },
  ])('is none that a filter sees which looks around, as paint would come out as something else there: %o', filter => {
    const under = (text: string, active: string, change: Record<string, object> = {}) => place(text, active, { f: { ...makeAdjustment('f', filter), ...(text.includes('+f') ? { clipped: true } : {}) }, ...change });
    expect(under('a b+f', 'b')).toBeNull();
    expect(under('a b+f c', 'b')).toBe('c');
    expect(under('a b+f', 'a')).toBe('a');
    expect(under('a b f', 'a')).toBeNull();
    expect(under('g[a]+f', 'a')).toBeNull();
    expect(under('g[a f] b', 'a')).toBe('b');
    expect(under('g[a f] b', 'b')).toBe('b');
    // One that does nothing, or that nobody sees.
    expect(under('a b f', 'a', { f: makeAdjustment('f', filter, { visible: false }) })).toBe('a');
    expect(under('a b f', 'a', { f: makeAdjustment('f', { type: 'noise', settings: {} }) })).toBe('a');
  });
});
