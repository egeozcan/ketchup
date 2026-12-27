import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LAYER_COMMANDS, layerCommandForKey, type LayerCommand } from '../src/components/layer-commands.ts';
import { newLayerMask } from '../src/engine/layer-mask.ts';
import { Mask } from '../src/engine/mask.ts';
import type { AdjustmentLayer, HistoryEntry, Layer } from '../src/types.ts';
import { installStreams, makeAdjustment, makeLayer } from './helpers.ts';
import { failCanvas, installPixelCanvas } from './pixel-canvas.ts';
import { stackOf } from './stack-text.ts';
import { apart, drawing as wholeDrawing, H, picture, stackEditor, stackNames, stackText, W, type StackEditor } from './stack-editor.ts';

// The commands of the layers list with the real app and canvas: what they do
// to the drawing, to history and to what is stored.

beforeEach(() => {
  installStreams();
  installPixelCanvas();
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const drawing = wholeDrawing;
const steps = (s: StackEditor) => s.canvas.getHistory().map(e => e.type).join();
const notice = (s: StackEditor) => s.app._notice as string;
const NO_MEMORY = 'There isn\u2019t enough memory for that. Nothing was changed.';

/** What is done to a stack, with the command's layers where that isn't the active one, and how it stands then. */
const COMMANDS: [string, string, LayerCommand, string | undefined, string][] = [
  ['adds a layer above the active one, in its group', 'a g[b c] d', 'add', 'b', 'a g[b Layer 2 c] d (Layer 2)'],
  ['duplicates a layer', 'a b c', 'duplicate', 'b', 'a b b copy c (b copy)'],
  ['duplicates a group with all that is in it', 'a g[b+c h[d]] e', 'duplicate', 'g', 'a g[b+c h[d]] g copy[b+c h[d]] e (g copy)'],
  ['deletes a layer, with those clipped to it released', 'a b+c+d', 'delete', 'b', 'a c d (c)'],
  ['deletes a group with all that is in it', 'a g[b c] d', 'delete', 'g', 'a d (d)'],
  ['groups marked layers', 'a b c d', 'group', 'b d', 'a c Group 1[b d] (Group 1)'],
  ['groups a layer with what is clipped to it', 'a b+c d', 'group', 'b', 'a Group 1[b+c] d (Group 1)'],
  ['ungroups, with what was clipped to the group released', 'a g[b c]+d', 'ungroup', 'g', 'a b c d (c)'],
  ['ungroups one that is clipped', 'a+g[b c]+d', 'ungroup', 'g', 'a+b+c+d (c)'],
  ['clips a layer to the one below', 'a b c', 'clip', 'c', 'a b+c (c)'],
  ['clips a layer that has some clipped to it itself', 'a b+c', 'clip', 'b', 'a+b+c (b)'],
  ['releases the last of a run', 'a+b+c', 'clip', 'c', 'a+b c (c)'],
  ['releases one in the middle of a run with those above it', 'a+b+c+d', 'clip', 'c', 'a+b c d (c)'],
  ['merges a layer into the one below', 'a b c', 'merge', 'c', 'a b (b)'],
  ['merges a clipped layer into its base', 'a b+c+d', 'merge', 'c', 'a b+d (b)'],
  ['merges a base with its run', 'a b+c+d e', 'merge', 'b', 'a b e (b)'],
  ['merges a group', 'a g[b+c h[d]] e', 'merge', 'g', 'a g e (g)'],
  ['merges marked layers', 'a b c d', 'merge', 'b c', 'a c d (c)'],
  ['merges all that shows', 'a g[b c] d', 'merge-visible', undefined, 'a (a)'],
  ['makes one layer of all', 'a g[b c]+d', 'flatten', undefined, 'a (a)'],
  ['duplicates a layer with the filters on it', 'a b+noise c', 'duplicate', 'b', 'a b+noise b copy+noise c (b copy)'],
  ['deletes a layer with the filters on it', 'a b+noise+c d', 'delete', 'b', 'a c d (c)'],
  ['groups a layer by a filter on it', 'a b+noise c', 'group', 'noise', 'a Group 1[b+noise] c (Group 1)'],
  ['ungroups, with the filters on the group gone', 'a g[b c]+noise d', 'ungroup', 'g', 'a b c d (c)'],
  ['has a filter be for the layer below', 'a b noise c', 'clip', 'noise', 'a b+noise c (noise)'],
  ['has a filter be for all below, above what is clipped to its layer', 'a b+noise+c d', 'clip', 'noise', 'a b+c noise d (noise)'],
  ['applies a filter to its layer', 'a b+noise+c d', 'apply-filter', 'noise', 'a b+c d (b)'],
  ['applies a filter that is for all below to the one layer there is', 'a noise b', 'apply-filter', 'noise', 'a b (a)'],
  ['merges a base with a filter on it and its run', 'a b+noise+c d', 'merge', 'b', 'a b d (b)'],
];
/** Those whose picture mustn't be another for it. */
const SAME_PICTURE = /duplicates a (?!group|layer)|^groups a layer|merges (a clipped|a base|a group|all)|applies/;

describe('a command of the layers list', () => {
  it.each(COMMANDS)('%s, which undo, redo and a reload keep to the pixel', async (what, text, command, ids, expected) => {
    const s = await stackEditor(text, { active: ids?.split(' ')[0] });
    // Redo of a layer added right above the active one has always left that active.
    const drawing = (editor: Parameters<typeof wholeDrawing>[0]) => ({ ...wholeDrawing(editor), ...(command === 'add' ? { activeLayerId: '' } : {}) });
    await s.save();
    const before = drawing(s), looked = picture(s);
    s.ctx().layerCommand(command, ids?.split(' '));
    expect(stackNames(s)).toBe(expected);
    expect(s.steps()).toBe(1);
    const after = drawing(s);
    if (SAME_PICTURE.test(what)) expect(apart(picture(s), looked)).toBeLessThanOrEqual(2);
    s.canvas.undo();
    expect(drawing(s)).toEqual(before);
    s.canvas.redo();
    expect(drawing(s)).toEqual(after);

    await s.save();
    const next = await s.reload();
    expect(drawing(next)).toEqual(after);
    next.canvas.undo();
    expect(drawing(next)).toEqual(before);
    // With the step on the other side, too.
    await next.save();
    const last = await s.reload();
    expect(drawing(last)).toEqual(before);
    last.canvas.redo();
    expect(drawing(last)).toEqual(after);
  });

  it('is done by key and by nothing else held or pressed', async () => {
    const s = await stackEditor('a b c d', { active: 'c' });
    const press = (key: string, held = {}) => s.key(key, { ctrlKey: true, ...held });
    expect(press('g').defaultPrevented).toBe(true);
    expect(stackNames(s)).toBe('a b Group 1[c] d (Group 1)');
    s.key('g', { ctrlKey: true, repeat: true } as object);
    expect(s.steps()).toBe(1);
    press('G', { shiftKey: true });
    expect(s.text()).toBe('a b c d (c)');
    press('g', { altKey: true, code: 'KeyG' });
    expect(s.text()).toBe('a b+c d (c)');
    press('e');
    expect(s.text()).toBe('a b d (b)');
    press('j');
    expect(stackNames(s)).toBe('a b b copy d (b copy)');
    // As a Mac types it.
    s.key('\u00a9', { metaKey: true, altKey: true, code: 'KeyG' } as object);
    expect(stackNames(s)).toBe('a b+b copy d (b copy)');
    const count = s.steps();
    s.key('g');
    s.key('j', { altKey: true });
    const field = document.createElement('input');
    s.key('e', { ctrlKey: true }, field);
    s.ctx().setChildMode(true);
    expect(press('g').defaultPrevented).toBe(false);
    expect(s.steps()).toBe(count);
  });

  it('has no key that another has', () => {
    const e = (key: string, held = {}) => layerCommandForKey(new KeyboardEvent('keydown', { key, code: `Key${key.toUpperCase()}`, ...held }), [], []);
    expect([e('g'), e('e', { ctrlKey: true, shiftKey: true }), e('j', { ctrlKey: true, shiftKey: true }), e('a', { ctrlKey: true })]).toEqual([undefined, undefined, undefined, undefined]);
  });

  it('that can\'t be done says why, and does nothing', async () => {
    const s = await stackEditor('a g[b] m[c d]', { active: 'a' });
    const refused = (command: LayerCommand, ids?: string[]) => {
      s.c._selectionTool.hush();
      s.ctx().layerCommand(command, ids);
      return s.message();
    };
    expect(refused('ungroup')).toBe('This is not a group');
    expect(refused('clip')).toBe('There is no layer below to clip to');
    expect(refused('merge')).toBe('There is no layer below to merge with');
    expect(refused('delete', ['a', 'g', 'm'])).toBe('One layer to paint on has to stay');
    expect(refused('merge', ['a', 'c'])).toBe('Mark layers of one group, with what they are clipped to');
    expect(refused('apply-filter')).toBe('This is not a filter');
    expect(s.steps()).toBe(0);
    expect(notice(s)).toBe('');
  });

  it('ends the work under way first, on a layer it takes', async () => {
    const s = await stackEditor('a b', { active: 'a', tool: 'select' });
    s.select(10, 10, 20, 20);
    s.drag(20, 20, 30, 10);
    expect(s.canvas.isTransformActive()).toBe(true);
    s.ctx().layerCommand('group');
    expect(steps(s)).toBe('selection,patch,stack');
    s.canvas.undo();
    s.canvas.undo();
    expect(s.text()).toBe('a b (a)');
  });

  it.each<[LayerCommand, string]>([
    ['duplicate', 'a'], ['merge', 'b'], ['delete', 'b'], ['delete', 'a'], ['group', 'b'], ['add-mask', 'b'],
  ])('%s with an opacity slider held comes after what that has been set to, and Undo and Redo of both give the same', async (command, id) => {
    // (Undo of a deleted layer has always made that the active one.)
    const drawing = (editor: Parameters<typeof wholeDrawing>[0]) => ({ ...wholeDrawing(editor), activeLayerId: '' });
    const s = await stackEditor('a b c', { active: 'b' }), before = drawing(s);
    s.ctx().setLayerOpacity('b', 0.8, false);
    s.ctx().setLayerOpacity('b', 0.4, false);
    // It is stored with its step though that isn't one yet.
    await s.save();
    const next = await s.reload();
    expect([steps(next as StackEditor), next.app._state.layers[1].opacity]).toEqual(['opacity', 0.4]);
    next.canvas.undo();
    expect(drawing(next)).toEqual(before);
    s.ctx().layerCommand(command, [id]);
    const after = drawing(s), last = s.canvas.getHistory().at(-1);
    expect(steps(s)).toBe(`opacity,${last!.type}`);
    // The hand is still on it: if the layer is there, that goes on from there.
    s.ctx().setLayerOpacity('b', 0.4, true);
    expect(s.canvas.getHistory()).toHaveLength(2);
    s.canvas.undo();
    s.canvas.undo();
    expect(drawing(s)).toEqual(before);
    s.canvas.redo();
    s.canvas.redo();
    expect(drawing(s)).toEqual(after);
  });
});

describe('layers that are duplicated', () => {
  const added = (s: StackEditor) => (s.canvas.getHistory().at(-1) as Extract<HistoryEntry, { type: 'stack' }>).added;

  it('are held without pixels, in memory and in storage, and are copied again when redone', async () => {
    const s = await stackEditor('a g[b+c]', { active: 'g' });
    s.ctx().layerCommand('duplicate');
    const after = drawing(s);
    expect(added(s).map(layer => Object.keys(layer).sort().join())).toEqual(['copyOf,id,name', 'copyOf,id,name', 'copyOf,id,name']);
    s.canvas.undo();
    await s.save();
    const [record] = await s.records();
    expect(JSON.stringify(record)).not.toContain('blobRef');
    const next = await s.reload();
    next.canvas.redo();
    expect(drawing(next)).toEqual(after);
  });

  it('are what they were though the layer they are of was painted on since', async () => {
    const s = await stackEditor('a g[b+c]', { active: 'g' });
    s.ctx().layerCommand('duplicate');
    const after = drawing(s);
    s.ctx().setActiveLayer('b');
    s.fill(0, 0, 60, 60, [1, 2, 3, 255]);
    const painted = drawing(s);
    s.canvas.undo();
    s.canvas.undo();
    expect(s.text()).toBe('a g[b+c] (g)');
    // (Undo of a stroke has no say in which layer is active.)
    s.canvas.redo();
    expect(drawing(s)).toEqual(after);
    s.canvas.redo();
    expect(drawing(s).layers).toEqual(painted.layers);
  });

  it('are only what is selected, of a single one', async () => {
    const s = await stackEditor('a b', { active: 'a', change: { a: { opacity: 0.5 } } });
    s.select(0, 0, 30, 20);
    s.ctx().layerCommand('duplicate');
    expect(stackNames(s)).toBe('a a copy b (a copy)');
    expect(s.at(10, 10)).toEqual([200, 40, 20, 255]);
    expect(s.at(35, 10)).toEqual([0, 0, 0, 0]);
    expect(s.at(10, 25)).toEqual([0, 0, 0, 0]);
    s.canvas.undo();
    s.canvas.redo();
    expect(s.at(10, 10)).toEqual([200, 40, 20, 255]);
    s.canvas.undo();
    s.select(90, 80, 10, 10);
    s.ctx().layerCommand('duplicate');
    expect(s.message()).toBe('The selected area of this layer is empty');
    expect(s.text()).toBe('a b (a)');
  });
});

it.each<[string, string, string, LayerCommand, string]>([
  ['a b', 'b', 'b', 'duplicate', 'b copy made'],
  ['a b', 'b', 'a b', 'duplicate', '2 layers duplicated'],
  ['a b', 'b', 'b', 'delete', 'b deleted'],
  ['a b c', 'b', 'b c', 'delete', '2 layers deleted'],
  ['a b', 'b', 'b', 'group', 'Group 1 made'],
  ['a g[b]', 'g', 'g', 'ungroup', 'g ungrouped'],
  ['a b', 'b', 'b', 'clip', 'b clipped to a'],
  ['a+b', 'b', 'b', 'clip', 'b released from the layer below'],
  ['a b', 'b', 'b', 'merge', 'Merged into a'],
  ['a b c', 'b', '', 'merge-visible', 'Merged into a'],
  ['a b', 'b', '', 'flatten', 'Merged into a'],
  ['a b+noise c', 'b', 'b', 'delete', 'b deleted, and noise with it'],
  ['a b+noise+noise2 c+noise3', 'b', 'b c', 'delete', '2 layers deleted, and noise, noise2 and noise3 with them'],
  ['a b+noise', 'b', 'b noise', 'delete', '2 layers deleted'],
  ['a b+noise+c', 'noise', 'noise', 'clip', 'noise works on everything below'],
  ['a b noise', 'noise', 'noise', 'clip', 'noise works on \u201cb\u201d'],
  ['a b+noise', 'noise', 'noise', 'apply-filter', 'noise applied to b'],
  ['a noise', 'noise', 'noise', 'apply-filter', 'noise applied to a'],
])('tells a screen reader what became of "%s" with %s active and %s chosen: %s, %s', async (text, active, ids, command, said) => {
  const s = await stackEditor(text, { active });
  s.ctx().layerCommand(command, ids ? ids.split(' ') : undefined);
  expect(s.status()).toBe(said);
});

describe('filters that look around', () => {
  it('leave the outline alone from the start on a layer whose transparent pixels are locked, and turning the lock changes nothing', async () => {
    const s = await stackEditor('a b', { active: 'b' }), keeps = () => s.app._state.layers.find((l: Layer) => l.id === s.app._state.activeLayerId).adjustment.settings.keepOutline;
    const add = (type: string) => s.ctx().addAdjustment(type);
    add('blur');
    expect([s.text().startsWith('a b+'), keeps()]).toEqual([true, false]);
    s.canvas.undo();
    s.ctx().setLayerAlphaLocked('b', true);
    for (const type of ['blur', 'pixelate']) {
      add(type);
      expect(keeps()).toBe(true);
      const locked = picture(s);
      s.ctx().setLayerAlphaLocked('b', false);
      expect(picture(s)).toEqual(locked);
      s.canvas.undo();
      s.canvas.undo();
      // For all below there is no one layer whose lock could count.
      s.app._state = { ...s.app._state, activeLayerId: 'b' };
    }
  });

  it('count as what takes long, by what goes in of them', () => {
    const of = (text: string, change: Record<string, Partial<Layer>> = {}) => stackOf(text, id => (
      id.startsWith('blur') ? makeAdjustment(id, { type: 'blur', settings: { radius: 2, keepOutline: false } }) : id.startsWith('adj') ? makeAdjustment(id, { type: 'curves', settings: {} }) : makeLayer(8, 8, { id })
    )).map(layer => ({ ...layer, ...change[layer.id] }) as Layer);
    // A kernel that reaches 6 pixels: 24.2 times an ordinary adjustment, which takes 0.4 of what the sign counts by.
    const blur = 0.4 * (8 + 2.7 * 6), pages = (command: LayerCommand, text: string, ids: string, change = {}) => LAYER_COMMANDS[command].long!.layers(of(text, change), ids.split(' '));
    expect(pages('apply-filter', 'a+blur b', 'blur')).toBeCloseTo(1 + blur);
    expect(pages('merge', 'a+blur+blur2+b c', 'a')).toBeCloseTo(2 + 2 * blur);
    expect(pages('merge', 'a+blur+blur2+b c', 'blur')).toBeCloseTo(1 + blur);
    expect(pages('merge', 'a+blur+b c', 'a', { blur: { visible: false } })).toBe(2);
    expect(pages('merge', 'g[a+blur b]+blur2 c', 'g')).toBeCloseTo(2 + blur);
    expect(pages('merge', 'a+blur b c', 'a b')).toBeCloseTo(2 + blur);
    expect(pages('merge', 'a b+blur', 'b')).toBeCloseTo(1 + blur);
    for (const command of ['merge-visible', 'flatten'] as const) {
      expect(pages(command, 'a+blur g[b blur2]+adj blur3', 'a')).toBeCloseTo(2 + 3 * blur);
      expect(pages(command, 'a+blur g[b blur2]+adj blur3', 'a', { g: { visible: false } })).toBeCloseTo((command === 'flatten' ? 2 : 1) + 2 * blur);
    }
  });
});

describe('a filter that is for one layer, or for all below', () => {
  it('goes back to where it was, as long as nothing else moved', async () => {
    const s = await stackEditor('a b+noise+c d', { active: 'noise' }), before = drawing(s);
    s.ctx().layerCommand('clip', ['noise']);
    expect(s.text()).toBe('a b+c noise d (noise)');
    // What a slider did meanwhile stays.
    s.ctx().setAdjustment('noise', { amount: 5, colour: false }, true);
    s.ctx().layerCommand('clip', ['noise']);
    expect(s.text()).toBe('a b+noise+c d (noise)');
    expect((s.app._state.layers[2] as AdjustmentLayer).adjustment.settings).toEqual({ amount: 5, colour: false });
    expect(steps(s)).toBe('stack,props,stack');
    for (let i = 0; i < 3; i++) s.canvas.undo();
    expect(drawing(s)).toEqual(before);
    for (let i = 0; i < 3; i++) s.canvas.redo();
    expect(s.text()).toBe('a b+noise+c d (noise)');
    // Of Undo in between it takes no harm either.
    s.ctx().layerCommand('clip', ['noise']);
    s.canvas.undo();
    s.canvas.redo();
    s.ctx().layerCommand('clip', ['noise']);
    expect(s.text()).toBe('a b+noise+c d (noise)');
  });

  it('is for the nearest layer below it where something did', async () => {
    const s = await stackEditor('a b+noise+c d', { active: 'noise' });
    s.ctx().layerCommand('clip', ['noise']);
    s.ctx().setActiveLayer('c');
    s.ctx().addLayer();
    const added = s.app._state.activeLayerId;
    expect(s.text()).toBe(`a b+c ${added} noise d (${added})`);
    s.ctx().layerCommand('clip', ['noise']);
    expect(s.text()).toBe(`a b+c ${added}+noise d (${added})`);
  });

  it('says what became of one whose group is no more, on the chip if that showed', async () => {
    const s = await stackEditor('a g[b c]+noise', { active: 'g' });
    s.ctx().layerCommand('ungroup');
    expect(s.message()).toBe('g ungrouped, and noise on it deleted');
    const hidden = await stackEditor('a g[b c]+noise', { active: 'g', change: { noise: { visible: false } } });
    hidden.ctx().layerCommand('ungroup');
    expect([hidden.message(), hidden.status()]).toEqual([null, 'g ungrouped, and noise on it deleted']);
  });

  it('can\'t be applied where that would change the picture, or there is nothing to apply it to', async () => {
    const s = await stackEditor('a g[b+noise+noise2]+noise3 noise4', { active: 'b' });
    const refused = (id: string) => {
      s.c._selectionTool.hush();
      s.ctx().layerCommand('apply-filter', [id]);
      return s.message();
    };
    expect(refused('noise2')).toBe('Apply \u201cnoise\u201d below it first');
    expect(refused('noise3')).toBe('\u201cg\u201d is a group, which can be merged first');
    expect(refused('noise4')).toBe('It works on several layers. Choose \u201cThis layer\u201d first, or merge them');
    expect(steps(s)).toBe('');
  });
});

describe('with no memory', () => {
  /** Has the nth read of a whole layer fail, until it is restored. */
  function failRead(nth: number, sizes = [[W, H]]) {
    const context = HTMLCanvasElement.prototype.getContext;
    let reads = 0;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: unknown[]) {
      const ctx = (context as (...args: unknown[]) => any).apply(this, args);
      return ctx && new Proxy(ctx, {
        get: (target, key) => (key !== 'getImageData' ? target[key] : (x: number, y: number, w: number, h: number) => {
          if (sizes.some(size => w === size[0] && h === size[1]) && ++reads === nth) throw new RangeError('no memory');
          return target.getImageData(x, y, w, h);
        }),
        set: (target, key, value) => { target[key] = value; return true; },
      });
    } as typeof context;
    return { count: () => reads, restore() { HTMLCanvasElement.prototype.getContext = context; } };
  }

  it.each<[LayerCommand, string, string]>([
    ['duplicate', 'a g[b c]', 'g'],
    ['merge', 'a b', 'b'],
    ['merge', 'a b+c', 'b'],
    ['merge', 'a g[b c]', 'g'],
    ['merge', 'a b c', 'a b'],
    ['merge-visible', 'a g[b c]', 'a'],
    ['flatten', 'a g[b c]', 'a'],
    ['delete', 'a g[b c]', 'g'],
  ])('to %s in "%s" changes nothing of the drawing, its history or what is stored, and says so', async (command, text, ids) => {
    const s = await stackEditor(text, { active: ids.split(' ')[0] });
    s.ctx().setActiveLayer('a');
    s.fill(0, 0, 4, 4, [9, 9, 9, 200]);
    s.ctx().setActiveLayer(ids.split(' ')[0]);
    await s.save();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const before = drawing(s), history = [...s.canvas.getHistory()], stored = JSON.stringify([await s.state(), await s.records()]);
    let failed = 0;
    for (const fail of [(n: number) => failCanvas(n, W, H), failRead]) {
      // Each of them in turn, until all can be had.
      for (let nth = 1; ; nth++) {
        s.app._notice = '';
        const failure = fail(nth);
        s.ctx().layerCommand(command, ids.split(' '));
        const missed = failure.count() >= nth;
        failure.restore();
        if (!missed) break;
        failed++;
        expect(notice(s)).toBe(NO_MEMORY);
        expect(drawing(s)).toEqual(before);
        expect(s.canvas.getHistory()).toEqual(history);
      }
      expect(notice(s)).toBe('');
      expect(s.canvas.getHistory()).toHaveLength(history.length + 1);
      s.canvas.undo();
      expect(drawing(s)).toEqual(before);
      s.c._history = [...history];
    }
    expect(failed).toBeGreaterThan(0);
    await s.save();
    const { layers } = await s.state();
    expect(layers).toEqual(JSON.parse(stored)[0].layers);
  });

  it('to crop cuts none of the layers, says so and leaves the rectangle to try again', async () => {
    const mask = newLayerMask(W, H, Mask.rect(W, H, { x: 20, y: 10, w: 50, h: 40 }), false);
    const s = await stackEditor('a g[b c] d', { active: 'b', tool: 'crop', change: { g: { mask }, c: { mask } } });
    // What is shown needs canvases of its own, which aren't meant here.
    s.c.composite = vi.fn();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const before = drawing(s), rect = { x: 10, y: 10, w: 50, h: 40 }, failures: number[] = [];
    for (const fail of [(n: number) => failCanvas(n, 50, 40), (n: number) => failRead(n, [[W, H], [50, 40]])]) {
      s.c._cropRect = { ...rect };
      for (let nth = 1; ; nth++) {
        s.app._notice = '';
        const failure = fail(nth);
        s.canvas.commitCrop();
        const missed = failure.count() >= nth;
        failure.restore();
        if (!missed) {
          failures.push(nth - 1);
          break;
        }
        expect([notice(s), steps(s), s.c._cropRect]).toEqual([NO_MEMORY, '', rect]);
        expect(drawing(s)).toEqual(before);
      }
      expect([notice(s), steps(s), s.c._cropRect, drawing(s).size]).toEqual(['', 'crop', null, [50, 40]]);
      s.canvas.undo();
      expect(drawing(s)).toEqual(before);
      s.c._history = [];
      s.c._historyIndex = -1;
    }
    // A canvas for each layer with pixels; what is read is each layer before, the part that is kept, and that again from the new one.
    expect(failures).toEqual([4, 12]);
  });

  it('to float an image from outside adds no layer for it', async () => {
    const s = await stackEditor('a b', { active: 'b', live: false }), before = drawing(s);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const image = Object.assign(document.createElement('canvas'), { width: 30, height: 20, naturalWidth: 30, naturalHeight: 20 });
    Object.defineProperty(s.canvas, 'updateComplete', { value: Promise.resolve(true) });
    // The image in its size, the copy of the layer it comes on (after that layer), and the float.
    for (const failure of [() => failCanvas(1, 30, 20), () => failCanvas(2, W, H), () => failCanvas(2, 30, 20)]) {
      s.c._beforeDrawBuffer = null;
      const failing = failure();
      await s.c._handleExternalImage(image, 'Dropped');
      failing.restore();
      expect([s.canvas.isTransformActive(), s.message(), steps(s)]).toEqual([false, "There isn't enough memory for this", '']);
      expect(drawing(s)).toEqual(before);
      s.c._selectionTool.hush();
    }
    await s.c._handleExternalImage(image, 'Dropped');
    expect([s.canvas.isTransformActive(), s.message(), steps(s)]).toEqual([true, null, 'add-layer']);
  });

  it('is not what is said where something else goes wrong', async () => {
    const s = await stackEditor('a b', { active: 'b' }), log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const before = drawing(s), broken = new TypeError('not a number');
    expect(s.app._changeStack(() => { throw broken; })).toBe(false);
    expect([notice(s), drawing(s), steps(s)]).toEqual(['That didn\u2019t work. Nothing was changed.', before, '']);
    expect(log.mock.calls.at(-1)).toContain(broken);
  });

  it.each<[string, (s: StackEditor) => void]>([
    ['deleting a group', s => s.ctx().layerCommand('delete', ['g'])],
    ['deleting a layer', s => s.ctx().layerCommand('delete', ['a'])],
    ['a merge', s => s.ctx().layerCommand('merge', ['g'])],
    ['turning the image', s => s.ctx().imageCommand('rotate-right')],
  ])('undo and redo of %s do nothing, and say so', async (_, change) => {
    const s = await stackEditor('d a g[b c]', { active: 'b' });
    change(s);
    // What is shown needs canvases of its own, which aren't meant here.
    s.c.composite = vi.fn();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const step = (which: 'undo' | 'redo') => {
      const before = drawing(s), at = s.canvas.getHistoryIndex();
      let failed = 0;
      for (let nth = 1; ; nth++) {
        s.app._notice = '';
        // The layers come in the size of the page they go back to.
        const sizes = [[W, H], [H, W]].map(([w, h]) => failCanvas(nth, w, h));
        s.canvas[which]();
        const missed = sizes.some(size => size.count() >= nth);
        for (const size of sizes.reverse()) size.restore();
        if (!missed) break;
        failed++;
        expect(notice(s)).toBe(NO_MEMORY);
        expect(drawing(s)).toEqual(before);
        expect([s.canvas.getHistoryIndex(), s.app._canUndo, s.app._canRedo]).toEqual([at, at === 0, at < 0]);
      }
      expect(notice(s)).toBe('');
      expect(s.canvas.getHistoryIndex()).not.toBe(at);
      return failed;
    };
    expect(step('undo') + step('redo')).toBeGreaterThan(0);
  });
});

describe('moving layers in the list', () => {
  it('goes into a group and back, and past one that is closed', async () => {
    const s = await stackEditor('a g[b] c', { active: 'c' });
    const before = drawing(s);
    s.ctx().moveLayers(['c'], { parent: 'g', above: 'b' });
    expect(s.text()).toBe('a g[b c] (c)');
    s.ctx().moveLayers(['a'], { parent: 'g', above: 'c' });
    expect(s.text()).toBe('g[b c a] (c)');
    s.canvas.undo();
    s.canvas.undo();
    expect(drawing(s)).toEqual(before);
    s.ctx().moveLayers(['g'], { parent: 'g', above: null });
    expect(s.steps()).toBe(2);
    expect(s.canvas.getHistoryIndex()).toBe(-1);
  });
});

describe('a folded group', () => {
  it('is stored so, is no step, and leaves the picture alone', async () => {
    const s = await stackEditor('a g[b c]', { change: { g: { opacity: 0.5 } } });
    await s.save();
    const { layers } = s.app._state;
    s.ctx().setGroupClosed('g', true);
    expect(s.app._state.layers).toBe(layers);
    s.ctx().setGroupClosed('a', true);
    expect([s.steps(), s.app._hasUnsavedWork()]).toEqual([0, false]);
    await s.save();
    const closed = (editor: typeof s | Awaited<ReturnType<typeof s.reload>>) => editor.app._state.layers.map((l: Layer) => (l as { closed?: boolean }).closed);
    const next = await s.reload();
    expect(closed(next as never)).toEqual([undefined, undefined, undefined, true]);
    s.ctx().setGroupClosed('g', false);
    await s.save();
    expect(JSON.stringify((await s.state()).layers)).not.toContain('closed');
  });
});

describe('a paste with a group active', () => {
  const copied = async () => {
    const s = await stackEditor('a g[b] c', { active: 'a', tool: 'select' });
    s.select(10, 10, 20, 20);
    s.canvas.copySelection();
    s.canvas.deselect();
    s.ctx().setActiveLayer('g');
    return s;
  };

  it('comes on a layer of its own, which Escape takes away again, with the group active', async () => {
    const s = await copied(), before = drawing(s), count = s.steps();
    s.canvas.pasteSelection();
    expect(stackNames(s)).toBe('a g[b Pasted Image] c (Pasted Image)');
    expect(s.canvas.isTransformActive()).toBe(true);
    s.key('Escape');
    expect(drawing(s)).toEqual(before);
    expect([s.steps(), s.canvas.isTransformActive()]).toEqual([count, false]);
  });

  it('is kept as its layer and what is on it', async () => {
    const s = await copied(), before = drawing(s), count = s.steps();
    s.canvas.pasteSelection();
    // A save meanwhile holds it as it will be.
    await s.save();
    const [{ activeLayerId, layers }, saved] = [s.app._state, await s.reload()];
    s.key('Enter');
    const after = drawing(s);
    expect(layers).toHaveLength(5);
    expect(drawing(saved)).toEqual({ ...after, activeLayerId });
    expect(s.at(20, 20)).toEqual([200, 40, 20, 255]);
    expect(steps(s).split(',').slice(count)).toEqual(['add-layer', 'patch']);
    s.canvas.undo();
    s.canvas.undo();
    expect(drawing(s)).toEqual(before);
    s.canvas.redo();
    expect(s.app._state.activeLayerId).toBe(after.activeLayerId);
    s.canvas.redo();
    expect(drawing(s)).toEqual(after);
    await s.save();
    expect(drawing(await s.reload())).toEqual(after);
  });
});

describe('what takes pixels, with a group active', () => {
  it('does nothing and says to choose a layer', async () => {
    const s = await stackEditor('a g[b] c', { active: 'g', tool: 'move' });
    const before = drawing(s), ask = 'Choose one layer to move its pixels', paint = 'Choose a layer to paint on';
    const says = (run: () => void) => {
      s.c._selectionTool.hush();
      run();
      expect(s.canvas.isTransformActive()).toBe(false);
      return s.message();
    };
    for (const tool of ['pencil', 'eraser', 'rectangle', 'fill', 'text'] as const) {
      s.tool(tool);
      expect(says(() => s.drag(20, 20, 10, 10))).toBe(paint);
    }
    expect(says(() => s.canvas.clearCanvas())).toBe(paint);
    s.tool('select');
    s.select(10, 10, 20, 20);
    expect(says(() => s.drag(20, 20, 10, 10))).toBe(ask);
    expect(says(() => s.canvas.enterTransformMode())).toBe(ask);
    expect(says(() => s.canvas.copySelection())).toBe(ask);
    expect(says(() => s.canvas.deleteSelection())).toBe(paint);
    expect({ ...drawing(s), selected: null }).toEqual(before);
    expect(steps(s)).toBe('selection');
  });

  it('is as with a hidden layer where its group is hidden', async () => {
    const s = await stackEditor('a g[b]', { active: 'b', tool: 'pencil', change: { g: { visible: false } } });
    s.drag(20, 20, 10, 10);
    expect([s.message(), s.steps()]).toEqual(['This layer is in "g", which is hidden', 0]);
  });
});

describe('what a layer\'s pixels are, of a group', () => {
  it('is what its layers show together', async () => {
    const s = await stackEditor('a g[b c]+d', { active: 'a', change: { c: { visible: false } } });
    s.ctx().selectLayerPixels('g', 'new');
    await s.canvas.selectionSettled();
    // Only b, which is where the second layer is painted.
    expect(s.bounds()).toEqual([22, 16, 50, 40]);
  });
});

describe('the whole image, with groups', () => {
  const white = (s: StackEditor) => s.app._state.layers.map((l: Layer) => (l.kind ? null : [...l.canvas.getContext('2d')!.getImageData(l.canvas.width - 1, 0, 1, 1).data].join()));

  it.each<[string, (s: StackEditor) => unknown, [number, number]]>([
    ['turned', s => s.ctx().imageCommand('rotate-right'), [H, W]],
    ['flipped', s => s.ctx().imageCommand('flip-horizontal'), [W, H]],
    ['grown', s => s.app._transformDocument({ type: 'canvas', width: W + 20, height: H, x: 0, y: 0, fill: 'white' }), [W + 20, H]],
    ['cropped', s => {
      s.c._cropRect = { x: 10, y: 10, w: 50, h: 40 };
      s.canvas.commitCrop();
    }, [50, 40]],
  ])('is %s with all that is in them, and as it was once undone', async (_, change, size) => {
    const s = await stackEditor('g[a+b h[c]] d', { active: 'g', change: { g: { opacity: 0.5, blendMode: 'normal' }, b: { visible: false } } });
    const before = drawing(s), stack = s.text();
    change(s);
    const after = drawing(s);
    expect(after.size).toEqual(size);
    expect(s.text()).toBe(stack);
    expect(after.layers.filter((l: any) => !l.kind).map((l: any) => l.size)).toEqual([size, size, size, size]);
    expect(s.steps()).toBe(1);
    s.canvas.undo();
    expect(drawing(s)).toEqual(before);
    s.canvas.redo();
    expect(drawing(s)).toEqual(after);
    await s.save();
    const next = await s.reload();
    expect(drawing(next)).toEqual(after);
    next.canvas.undo();
    expect(drawing(next)).toEqual(before);
  });

  it('has its filters grow and shrink along, as far as they can', async () => {
    const wide = { adjustment: { type: 'blur', settings: { radius: 60, keepOutline: true } }, mask: newLayerMask(W, H, null, false) } as Partial<Layer>;
    const s = await stackEditor('a+blur g[b cells] adj blur2', { active: 'a', change: { blur2: wide } });
    const lengths = () => s.app._state.layers.flatMap((l: Layer) => (l.kind === 'adjustment' ? [l.adjustment.settings.radius ?? l.adjustment.settings.size ?? null] : []));
    expect(lengths()).toEqual([4, 6, null, 60]);
    const before = drawing(s);
    // By the area: twice as wide and half as high, or a turn, is as large as before.
    s.app._transformDocument({ type: 'scale', width: 2 * W, height: H / 2, smooth: false });
    expect(lengths()).toEqual([4, 6, null, 60]);
    s.canvas.undo();
    s.app._transformDocument({ type: 'rotate', clockwise: true });
    expect(lengths()).toEqual([4, 6, null, 60]);
    s.canvas.undo();
    s.app._transformDocument({ type: 'scale', width: 2 * W, height: 2 * H, smooth: true });
    expect(lengths()).toEqual([8, 12, null, 100]);
    const after = drawing(s);
    s.canvas.undo();
    expect(drawing(s)).toEqual(before);
    s.canvas.redo();
    expect(drawing(s)).toEqual(after);
    await s.save();
    const next = await s.reload();
    expect(drawing(next)).toEqual(after);
    next.canvas.undo();
    expect(drawing(next)).toEqual(before);
  });

  it('gets the white on its lowest layer with pixels, and is told if that doesn\'t show', async () => {
    const s = await stackEditor('g[a b] c', { change: { g: { visible: false } } });
    const show = vi.fn();
    Object.defineProperty(s.app, '_resizeCanvasDialog', { configurable: true, value: { show } });
    s.app._imageCommand('resize-canvas');
    expect(show.mock.calls[0][0].white).toEqual({ opacity: 0, hidden: 'around' });
    s.app._transformDocument({ type: 'canvas', width: W + 20, height: H, x: 0, y: 0, fill: 'white' });
    expect(white(s)).toEqual(['255,255,255,255', '0,0,0,0', null, '0,0,0,0']);
  });

  it('is cleared to one blank layer, and undo brings all of it back', async () => {
    const s = await stackEditor('g[a+b] c', { active: 'b' }), before = drawing(s);
    s.ctx().clearCanvas(true);
    expect(s.text()).toBe('a (a)');
    expect(picture(s).every(v => v === 0)).toBe(true);
    s.canvas.undo();
    expect(drawing(s)).toEqual(before);
  });
});

describe('work that a host has to save', () => {
  it('is what groups the layers or clips one, undone no more', async () => {
    const s = await stackEditor('a b c');
    s.app.markSaved();
    expect(s.app.modified).toBe(false);
    s.ctx().layerCommand('group', ['b']);
    expect(s.app.modified).toBe(true);
    s.canvas.undo();
    expect(s.app.modified).toBe(false);
    s.ctx().layerCommand('clip', ['c']);
    expect(s.app.modified).toBe(true);
    s.app.markSaved();
    expect(s.app.modified).toBe(false);
    s.ctx().setGroupClosed('a', true);
    expect(s.app.modified).toBe(false);
  });
});

it('a mask made of nothing here stays with its layer through every step', async () => {
  const mask = { mask: Mask.rect(W, H, { x: 0, y: 0, w: 50, h: 50 }), outside: 0 as const, enabled: true, linked: true };
  const s = await stackEditor('a b c', { active: 'b', change: { b: { mask } } });
  const before = drawing(s);
  s.ctx().layerCommand('duplicate');
  s.ctx().layerCommand('group');
  s.ctx().layerCommand('delete');
  for (let i = 0; i < 3; i++) s.canvas.undo();
  expect(drawing(s)).toEqual(before);
  for (let i = 0; i < 2; i++) s.canvas.redo();
  expect(s.app._state.layers.filter((l: Layer) => l.mask)).toHaveLength(2);
  expect(stackText(s)).toContain('b');
});
