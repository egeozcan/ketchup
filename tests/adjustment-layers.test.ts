import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ADJUSTMENTS, compileAdjustment, filterOf, type Adjustment } from '../src/engine/adjustments.ts';
import { newLayerMask } from '../src/engine/layer-mask.ts';
import { Mask } from '../src/engine/mask.ts';
import type { AdjustmentLayer, Layer, LayerMask, PixelLayer } from '../src/types.ts';
import { installStreams, makeAdjustment } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { stroke } from './selection-editor.ts';
import { apart, drawing, H, picture, stackEditor, stackNames, W, type StackEditor } from './stack-editor.ts';

// Adjustment layers in the real app: added, set by sliders that are held, with
// a mask that is painted on, saved, merged, compared, and counted for a
// histogram.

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

const active = (s: StackEditor) => s.app._state.layers.find((l: Layer) => l.id === s.app._state.activeLayerId) as AdjustmentLayer;
const settings = (s: StackEditor) => active(s).adjustment.settings as Record<string, any>;
const LIGHTER = { brightness: 60, contrast: 0 };

/** A drawing with one adjustment, active and as it is added. */
async function adjusted(type = 'brightness-contrast', text = 'a b', options: Parameters<typeof stackEditor>[1] = {}) {
  const s = await stackEditor(text, { active: 'b', tool: 'pencil', ...options });
  s.ctx().addAdjustment(type);
  const id = active(s).id;
  return {
    ...s, id,
    /** A slider that is held and moved over these values, let go of at the last. */
    slide(name: string, ...values: number[]) {
      for (const value of values) s.ctx().setAdjustment(id, { ...settings(s), [name]: value }, false);
      s.ctx().setAdjustment(id, settings(s), true);
    },
  };
}

describe('adding an adjustment', () => {
  it('puts it above the active layer, active, with its editor open and paint that hides on its mask', async () => {
    const s = await adjusted('curves'), before = picture(await stackEditor('a b'));
    expect(stackNames(s)).toBe('a b Curves (Curves)');
    expect(s.ctx().adjusting).toBe(s.id);
    expect(s.app._state).toMatchObject({ maskColor: '#000000' });
    expect(apart(picture(s), before)).toBe(0);
    expect(s.types()).toEqual(['stack']);
    s.canvas.undo();
    expect(stackNames(s)).toBe('a b (b)');
    expect(s.ctx().adjusting).toBeNull();
    s.canvas.redo();
    expect(stackNames(s)).toBe('a b Curves (Curves)');
  });

  it('makes no canvas for the mask before that is painted on', async () => {
    const s = await adjusted();
    s.slide('brightness', 10, 60);
    expect(s.c._maskSurface).toBeNull();
    stroke(s, [20, 20], [50, 20]);
    expect(s.c._maskSurface).not.toBeNull();
  });

  it('takes what is selected for its mask, with paint that shows', async () => {
    const s = await stackEditor('a b', { active: 'b', tool: 'pencil' }), before = picture(s);
    s.select(10, 10, 20, 20);
    s.ctx().addAdjustment('invert');
    expect(s.canvas.selection).toBeNull();
    expect(active(s).mask!.mask.bounds).toEqual({ x: 10, y: 10, w: 20, h: 20 });
    expect(s.app._state.maskColor).toBe('#ffffff');
    const after = picture(s), changed = (x: number, y: number) => [0, 1, 2].some(c => before[(y * W + x) * 4 + c] !== after[(y * W + x) * 4 + c]);
    expect([changed(15, 15), changed(45, 15)]).toEqual([true, false]);
    s.canvas.undo();
    expect(s.bounds()).toEqual([10, 10, 20, 20]);
  });

  it('is not possible in Child Mode, in a tab that only shows the project, or during a stroke', async () => {
    const s = await stackEditor('a b', { active: 'b', tool: 'pencil' });
    s.app._state = { ...s.app._state, childMode: true };
    s.ctx().addAdjustment('invert');
    s.app._state = { ...s.app._state, childMode: false };
    s.app._readOnly = true;
    s.ctx().addAdjustment('invert');
    s.app._readOnly = false;
    s.send('Down', 20, 20);
    s.ctx().addAdjustment('invert');
    s.send('Up', 20, 20);
    expect(s.app._state.layers).toHaveLength(2);
  });
});

describe('the settings of an adjustment', () => {
  it('change the picture with each move of a slider, and are one step when it is let go of', async () => {
    const s = await adjusted(), neutral = picture(s);
    s.ctx().setAdjustment(s.id, { brightness: 20, contrast: 0 }, false);
    const some = picture(s);
    s.ctx().setAdjustment(s.id, LIGHTER, false);
    const more = picture(s);
    expect(apart(some, neutral)).toBeGreaterThan(5);
    expect(apart(more, some)).toBeGreaterThan(5);
    expect(s.types()).toEqual(['stack']);
    s.ctx().setAdjustment(s.id, LIGHTER, true);
    expect(s.types()).toEqual(['stack', 'props']);
    s.canvas.undo();
    expect(settings(s)).toEqual({ brightness: 0, contrast: 0 });
    expect(apart(picture(s), neutral)).toBe(0);
    s.canvas.redo();
    expect(settings(s)).toEqual(LIGHTER);
    expect(apart(picture(s), more)).toBe(0);
  });

  it('are no step where a slider ends where it began, or is where it was', async () => {
    const s = await adjusted();
    const { layers } = s.app._state;
    s.slide('brightness', 20, 50, 0);
    expect(s.types()).toEqual(['stack']);
    expect(active(s).adjustment).toBe(layers.at(-1).adjustment);
    s.ctx().setAdjustment(s.id, { brightness: 0, contrast: 0 }, true);
    expect(s.types()).toEqual(['stack']);
  });

  it('are the very ones that were shown last as a slider is let go of, so that nothing has to be made again', async () => {
    const s = await adjusted();
    s.ctx().setAdjustment(s.id, { ...LIGHTER }, false);
    const { adjustment } = active(s);
    s.ctx().setAdjustment(s.id, { ...LIGHTER }, true);
    expect(active(s).adjustment).toBe(adjustment);
    expect(s.types()).toEqual(['stack', 'props']);
  });

  it('are held by a key as by a pointer, for a picture that has to keep up with them', async () => {
    const s = await adjusted(), isHeld = () => s.c._stackView._host.held();
    s.ctx().setAdjustment(s.id, LIGHTER, false);
    expect(isHeld()).toBe(true);
    s.ctx().setAdjustment(s.id, LIGHTER, true);
    expect(isHeld()).toBe(false);
  });

  it('are recorded before whatever is done while a slider is held', async () => {
    const s = await adjusted();
    s.ctx().setAdjustment(s.id, LIGHTER, false);
    s.canvas.undo();
    expect(settings(s)).toEqual({ brightness: 0, contrast: 0 });
    expect([s.types(), s.canvas.getHistoryIndex()]).toEqual([['stack', 'props'], 0]);
    s.ctx().setAdjustment(s.id, LIGHTER, false);
    s.ctx().layerCommand('duplicate', [s.id]);
    expect(s.types()).toEqual(['stack', 'props', 'stack']);
    // Another one with a second finger.
    const { id } = active(s);
    s.ctx().setAdjustment(s.id, { brightness: 5, contrast: 5 }, false);
    s.ctx().setAdjustment(id, { brightness: 7, contrast: 7 }, true);
    expect(s.canvas.getHistory().slice(3)).toMatchObject([
      { type: 'props', layerId: s.id, before: { adjustment: { settings: LIGHTER } }, after: { adjustment: { settings: { brightness: 5, contrast: 5 } } } },
      { type: 'props', layerId: id, after: { adjustment: { settings: { brightness: 7, contrast: 7 } } } },
    ]);
  });

  it('are stored while the slider is still held, with the step they will be', async () => {
    const s = await adjusted();
    s.ctx().setAdjustment(s.id, LIGHTER, false);
    await s.save();
    const next = await s.reload();
    expect(next.types()).toEqual(['stack', 'props']);
    expect(drawing(next)).toEqual(drawing(s));
    next.canvas.undo();
    expect(next.app._state.layers.at(-1).adjustment.settings).toEqual({ brightness: 0, contrast: 0 });
    // It goes on, and back to where it was: then the next save has no such step.
    s.slide('brightness', 80, 0);
    await s.save();
    expect((await s.reload()).types()).toEqual(['stack']);
    s.slide('contrast', 30, 40);
    await s.save();
    const last = await s.reload();
    expect(last.types()).toEqual(['stack', 'props']);
    expect(drawing(last)).toEqual(drawing(s));
  });

  it('are stored with a float that is on the page as well', async () => {
    const s = await adjusted();
    stroke(s, [20, 20], [50, 20]);
    s.select(10, 10, 30, 20);
    s.tool('select');
    s.canvas.enterTransformMode();
    s.canvas.setTransformValue('x', 60);
    s.ctx().setAdjustment(s.id, LIGHTER, false);
    await s.save();
    const next = await s.reload();
    expect(next.types().slice(-2)).toEqual(['props', 'patch']);
    s.canvas.finishWork();
    expect(drawing(next).layers).toEqual(drawing(s).layers);
  });

  it('stay as they are in Child Mode and in a tab that only shows the project', async () => {
    const s = await adjusted();
    s.app._state = { ...s.app._state, childMode: true };
    s.ctx().setAdjustment(s.id, LIGHTER, true);
    s.app._state = { ...s.app._state, childMode: false };
    s.app._readOnly = true;
    s.ctx().setAdjustment(s.id, LIGHTER, true);
    s.app._readOnly = false;
    s.ctx().setAdjustment('a', LIGHTER, true);
    expect(settings(s)).toEqual({ brightness: 0, contrast: 0 });
    expect(s.types()).toEqual(['stack']);
  });
});

describe('an adjustment in a drawing', () => {
  it('has its mask painted on, which hides it there, and saved', async () => {
    const s = await adjusted(), neutral = picture(s);
    s.slide('brightness', 60);
    const all = picture(s), pixels = s.app._state.layers.slice(0, 2).map((l: PixelLayer) => l.canvas.getContext('2d')!.getImageData(0, 0, W, H).data.join());
    stroke(s, [15, 20], [45, 20]);
    expect(s.types()).toEqual(['stack', 'props', 'patch']);
    const now = picture(s), changed = [...now.keys()].filter(i => now[i] !== all[i]);
    expect(changed.length).toBeGreaterThan(20);
    // (0.8 of black on white is what `stroke` leaves.)
    expect(changed.every(i => Math.abs(now[i] - neutral[i]) < Math.abs(all[i] - neutral[i]) / 2)).toBe(true);
    expect(s.app._state.layers.slice(0, 2).map((l: PixelLayer) => l.canvas.getContext('2d')!.getImageData(0, 0, W, H).data.join())).toEqual(pixels);
    await s.save();
    const next = await s.reload();
    expect(drawing(next)).toEqual(drawing(s));
    expect(apart(picture(next), now)).toBe(0);
  });

  it('is worked into the layer below by Merge down, mask and all', async () => {
    const s = await adjusted('hue-saturation', 'b', { active: 'b' });
    s.ctx().setAdjustment(s.id, { ...settings(s), saturation: -100 }, true);
    stroke(s, [15, 20], [45, 20]);
    const before = picture(s);
    s.ctx().layerCommand('merge', [s.id]);
    expect(s.app._state.layers.map((l: Layer) => l.kind)).toEqual([undefined]);
    expect(apart(picture(s), before)).toBeLessThanOrEqual(1);
    s.canvas.undo();
    expect(apart(picture(s), before)).toBe(0);
  });

  it('of a kind this build doesn\'t know does nothing and is kept as it is stored', async () => {
    const mist: Adjustment = { type: 'mist', settings: { density: 3, of: ['water'] } };
    const s = await stackEditor('a b', { active: 'a' }), before = picture(s);
    s.app._state = { ...s.app._state, layers: [...s.app._state.layers, makeAdjustment('m', mist, { mask: newLayerMask(W, H, null, false) })], activeLayerId: 'm' };
    s.app._markDirty();
    expect(s.ctx().adjusting).toBeNull();
    await s.save();
    const next = await s.reload();
    expect(next.app._state.layers.at(-1).adjustment).toEqual(mist);
    expect(apart(picture(next), before)).toBe(0);
    next.app._markDirty();
    await next.save();
    expect((await s.state()).layers.at(-1)).toMatchObject({ adjustment: mist });
  });
});

describe('the drawing without a layer, to compare', () => {
  const screen = (s: StackEditor) => s.c.mainCanvas.getContext('2d').getImageData(0, 0, W, H).data.slice();

  it('shows on the canvas alone, for as long as it is asked for', async () => {
    const s = await adjusted('invert');
    s.canvas.composite();
    const all = screen(s), exported = picture(s), steps = s.steps();
    s.ctx().setLayerVisibility(s.id, false);
    s.canvas.composite();
    const without = screen(s);
    s.canvas.undo();
    s.canvas.composite();
    expect(apart(screen(s), all)).toBe(0);
    expect(apart(without, all)).toBeGreaterThan(50);

    s.ctx().showWithout(s.id);
    s.canvas.composite();
    expect(s.canvas.isComparing).toBe(true);
    expect(apart(screen(s), without)).toBe(0);
    expect(apart(picture(s), exported)).toBe(0);
    s.ctx().showWithout(null);
    s.canvas.composite();
    expect(apart(screen(s), all)).toBe(0);
    expect(s.canvas.getHistoryIndex()).toBe(steps - 1);
    expect(active(s).visible).toBe(true);
  });

  it('is not what the project list shows of the project', async () => {
    const s = await adjusted('invert');
    s.ctx().showWithout(s.id);
    // (What that draws is reduced, which only a browser's canvas can do.)
    const small = vi.spyOn(s.canvas, 'drawSmall');
    await s.save();
    expect(small).toHaveBeenCalledTimes(1);
  });
});

describe('the histogram of what is below an adjustment', () => {
  const of = (s: StackEditor) => s.ctx().histogramBelow(active(s).id);
  const filled = (counts: Float64Array) => [...counts.keys()].filter(v => counts[v] > 0);

  it('counts the values there, as much as they show, without the adjustment itself', async () => {
    const s = await adjusted('levels', 'a', { active: 'a' }), first = of(s)!;
    // A rectangle of 50 × 40 in one colour.
    expect([filled(first.red), filled(first.green), filled(first.blue)]).toEqual([[200], [40], [20]]);
    expect(first.red[200]).toBeCloseTo(2000);
    s.ctx().setAdjustment(s.id, { ...settings(s), rgb: { black: 30, gamma: 2, white: 200, outBlack: 0, outWhite: 255 } }, true);
    expect(of(s)).toBe(first);
    // What is painted below it counts.
    s.app._state = { ...s.app._state, activeLayerId: 'a' };
    s.fill(0, 0, 5, 5, [9, 8, 7, 255]);
    s.app._state = { ...s.app._state, activeLayerId: s.id };
    expect(filled(of(s)!.red)).toEqual([9, 200]);
  });

  it('is of the base alone for one that is clipped, and of nothing at the bottom', async () => {
    const s = await adjusted('curves', 'a b', { active: 'b', change: { b: { opacity: 0.3 } } });
    s.ctx().layerCommand('clip', [s.id]);
    expect(active(s).clipped).toBe(true);
    expect(filled(of(s)!.red)).toEqual([20]);
    s.app._state = { ...s.app._state, layers: s.app._state.layers.map((l: Layer) => (l.id === 'b' ? { ...l, visible: false } : l)) };
    expect(filled(of(s)!.red)).toEqual([20]);
    const alone = [s.app._state.layers[2], s.app._state.layers[0]];
    s.app._state = { ...s.app._state, layers: [{ ...alone[0], clipped: false }, alone[1]] };
    expect(of(s)).toBeNull();
  });
});

describe('every kind that goes by single pixels', () => {
  it.each([...ADJUSTMENTS.keys()].filter(type => !filterOf({ type, settings: ADJUSTMENTS.get(type)!.start }, 1)))('of adjustment (%s) changes nothing outside its mask or in how see-through anything is', async type => {
    const some: Record<string, Adjustment['settings']> = {
      'brightness-contrast': LIGHTER, levels: { rgb: { black: 40 } }, curves: { red: [[0, 90], [255, 255]] }, 'hue-saturation': { hue: 90 },
      'color-balance': { midtones: [80, 0, 0] }, invert: {}, posterize: { levels: 2 }, threshold: { level: 200 }, 'gradient-map': { reverse: true }, noise: { amount: 90 },
    };
    const half: LayerMask = { ...newLayerMask(W, H, null, false), mask: Mask.rect(W, H, { x: 0, y: 0, w: 30, h: H }) };
    const s = await stackEditor('a b', { active: 'a' }), before = picture(s), adjustment = { type, settings: some[type] };
    s.app._state = { ...s.app._state, layers: [...s.app._state.layers, makeAdjustment('m', adjustment, { mask: half })] };
    const after = picture(s), wanted = before.slice(0, 4), at = (20 * W + 20) * 4;
    let outside = 0, alpha = 0;
    for (let i = 0; i < before.length; i++) {
      if (i % 4 === 3) alpha += Math.abs(before[i] - after[i]);
      else if ((i >> 2) % W >= 30) outside += Math.abs(before[i] - after[i]);
    }
    expect([outside, alpha]).toEqual([0, 0]);
    wanted.set(before.slice(at, at + 4));
    compileAdjustment(adjustment)!(wanted, { x: 20, y: 20, w: 1, scale: 1 });
    expect([...after.slice(at, at + 4)]).toEqual([...wanted]);
    expect([...after.slice(at, at + 4)]).not.toEqual([...before.slice(at, at + 4)]);
  });
});
