import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newLayerMask } from '../src/engine/layer-mask.ts';
import { Mask } from '../src/engine/mask.ts';
import type { Layer, LayerMask } from '../src/types.ts';
import { covers } from './editor.ts';
import { failCanvas, installPixelCanvas } from './pixel-canvas.ts';
import { stroke } from './selection-editor.ts';
import { apart, drawing, H, picture, stackEditor, W, type StackEditor } from './stack-editor.ts';

// Masks made, painted on and changed with the real app and canvas. (`a` has a
// rectangle of 50 × 40 at (5, 5), the next one at (22, 16).)

beforeEach(() => { installPixelCanvas(); });
afterEach(() => { vi.restoreAllMocks(); });

const shows = () => newLayerMask(W, H, null, false), hides = () => newLayerMask(W, H, null, true);
const layerOf = (s: StackEditor, id = s.app._state.activeLayerId): Layer => s.app._state.layers.find((l: Layer) => l.id === id);
const maskOf = (s: StackEditor, id?: string) => layerOf(s, id).mask!;
const level = (s: StackEditor, x: number, y: number, id?: string) => maskOf(s, id).mask.at(x, y);
const pixelsOf = (s: StackEditor) => drawing(s).layers.map((l: { pixels?: string }) => l.pixels);
/** What the picture shows of a place. */
const seen = (s: StackEditor, x: number, y: number) => [...picture(s).slice((y * W + x) * 4, (y * W + x) * 4 + 4)];
/** The editor with a mask on the active layer, which is edited. */
const masked = (mask: LayerMask = shows(), options: Parameters<typeof stackEditor>[1] = {}, text = 'a') => {
  const { change = {}, active = 'a', ...rest } = options;
  return stackEditor(text, { active, tool: 'pencil', change: { ...change, [active]: { ...change[active], mask } }, ...rest })
    .then(s => { s.ctx().editMask(active, true); return s; });
};

/** Types text at a place. */
function write(s: StackEditor, x: number, y: number, text: string) {
  s.tool('text');
  if (!s.c._textAreaEl) {
    s.c.scheduleUpdate = () => {};
    s.canvas.connectedCallback();
  }
  s.click(x, y);
  s.c._textAreaEl.value = text;
  s.c._textAreaEl.dispatchEvent(new Event('input'));
}

describe('making a mask', () => {
  const made = async (command: 'add-mask' | 'add-hiding-mask', selected: boolean) => {
    const s = await stackEditor('a', { tool: 'pencil' });
    if (selected) s.select(10, 10, 20, 20);
    const before = drawing(s), steps = s.steps();
    s.ctx().layerCommand(command);
    const mask = maskOf(s), { editMask, maskColor } = s.app._state;
    const result = [mask.mask.at(15, 15), mask.mask.at(100, 80), mask.outside, maskColor, editMask, s.canvas.selection];
    const after = drawing(s);
    expect(s.steps()).toBe(steps + 1);
    s.canvas.undo();
    expect(drawing(s)).toEqual(before);
    expect(s.app._state.editMask).toBe(false);
    s.canvas.redo();
    expect(drawing(s)).toEqual(after);
    return result;
  };

  it('shows everything, or with Alt nothing, and paints the other way first', async () => {
    expect(await made('add-mask', false)).toEqual([255, 255, 255, '#000000', true, null]);
    expect(await made('add-hiding-mask', false)).toEqual([0, 0, 0, '#ffffff', true, null]);
  });

  it('is of what is selected, which ends with the same step', async () => {
    expect(await made('add-mask', true)).toEqual([255, 0, 0, '#ffffff', true, null]);
    expect(await made('add-hiding-mask', true)).toEqual([0, 255, 255, '#ffffff', true, null]);
  });

  it('leaves the ring on a group\'s folder', async () => {
    const s = await stackEditor('a g[b]', { active: 'g', tool: 'pencil' });
    s.ctx().layerCommand('add-mask');
    expect([s.app._state.editMask, maskOf(s).mask.at(0, 0)]).toEqual([false, 255]);
    expect(s.chip()).toMatchObject({ says: 'g: paint goes on its mask', buttons: [] });
  });

  it('by key: Shift+M makes one and then goes to and fro, Alt+Shift+M makes one that hides', async () => {
    const s = await stackEditor('a b', { active: 'a', tool: 'pencil' });
    const key = (held = {}) => s.app._onKeyDown(new KeyboardEvent('keydown', { key: 'M', code: 'KeyM', shiftKey: true, cancelable: true, ...held }));
    key();
    expect([maskOf(s).outside, s.app._state.editMask, s.steps()]).toEqual([255, true, 1]);
    key({ repeat: true });
    expect(s.app._state.editMask).toBe(true);
    key();
    expect(s.app._state.editMask).toBe(false);
    key();
    expect([s.app._state.editMask, s.steps()]).toEqual([true, 1]);
    s.ctx().setActiveLayer('b');
    expect(s.app._state.editMask).toBe(false);
    s.app._onKeyDown(new KeyboardEvent('keydown', { key: 'Â', code: 'KeyM', shiftKey: true, altKey: true }));
    expect(maskOf(s).outside).toBe(0);
  });

  it('isn\'t done in the middle of a stroke, in Child Mode or read-only', async () => {
    const s = await stackEditor('a', { tool: 'pencil' });
    s.send('Down', 10, 10);
    s.ctx().layerCommand('add-mask');
    s.send('Up', 10, 10);
    s.app._readOnly = true;
    s.ctx().layerCommand('add-mask');
    s.app._readOnly = false;
    s.ctx().setChildMode(true);
    s.ctx().layerCommand('add-mask');
    expect(layerOf(s).mask).toBeUndefined();
  });
});

describe('selecting from a mask', () => {
  it('selects what it shows, adds that or takes it away, without choosing the layer', async () => {
    const mask = { ...hides(), mask: Mask.rect(W, H, { x: 10, y: 10, w: 20, h: 20 }) };
    const s = await stackEditor('a b', { active: 'b', change: { a: { mask } } });
    s.ctx().selectMask('a', 'new');
    await s.canvas.selectionSettled();
    expect([s.bounds(), s.app._state.activeLayerId]).toEqual([[10, 10, 20, 20], 'b']);
    s.select(50, 10, 10, 10);
    s.ctx().selectMask('a', 'add');
    await s.canvas.selectionSettled();
    expect(s.bounds()).toEqual([10, 10, 50, 20]);
    s.select(0, 0, 20, 90);
    s.ctx().selectMask('a', 'subtract');
    await s.canvas.selectionSettled();
    expect([s.canvas.selection!.at(15, 15), s.canvas.selection!.at(15, 5)]).toEqual([0, 255]);
  });

  it('says so if it shows nothing', async () => {
    const s = await stackEditor('a', { change: { a: { mask: hides() } } });
    s.ctx().layerCommand('select-mask');
    expect([s.message(), s.canvas.selection]).toEqual(['This mask shows nothing', null]);
  });
});

describe('what is painted on a mask', () => {
  it('is a stroke in its grey, which leaves the layer and the drawing\'s colours as they are', async () => {
    const s = await masked(), pixels = pixelsOf(s), before = drawing(s), revision = s.canvas.getLayerRevision('a');
    const box = stroke(s, [20, 20], [50, 20]), at = [box.x + 5, box.y] as const;
    // 80% of black over white.
    expect([level(s, ...at), level(s, 100, 80)]).toEqual([51, 255]);
    expect([pixelsOf(s), s.canvas.getLayerRevision('a')]).toEqual([pixels, revision]);
    expect([s.app._state.strokeColor, s.types()]).toEqual(['#000000', ['patch']]);
    expect(seen(s, ...at)[3]).toBe(51);
    const after = drawing(s);
    s.canvas.undo();
    expect(drawing(s)).toEqual(before);
    s.canvas.redo();
    expect(drawing(s)).toEqual(after);
  });

  it('with the eraser is the opposite, in Normal whatever the brush', async () => {
    const s = await masked({ ...hides(), mask: Mask.rect(W, H, { x: 0, y: 0, w: 60, h: 90 }) });
    s.app._state = { ...s.app._state, activeTool: 'eraser', maskColor: '#404040' };
    s.ctx().setBrush({ blendMode: 'multiply' });
    const begin = vi.spyOn(s.c._engine, 'begin');
    stroke(s, [20, 20], [50, 20]);
    expect(begin.mock.calls[0].slice(1, 3)).toEqual(['#bfbfbf', false]);
    expect((begin.mock.calls[0][0] as { blendMode: string }).blendMode).toBe('normal');
  });

  it('is a shape, text, an area filled, each in its grey', async () => {
    const s = await masked();
    s.ctx().setMaskColor('#808080');
    s.app._state = { ...s.app._state, useFill: true, fillColor: '#00ff00', activeTool: 'rectangle' };
    s.drag(10, 10, 30, 30);
    expect(level(s, 25, 25)).toBe(128);
    s.app._state = { ...s.app._state, activeTool: 'fill', maskColor: '#202020' };
    s.click(25, 25);
    s.canvas.finishPendingFill();
    expect([level(s, 25, 25), level(s, 90, 80)]).toEqual([32, 255]);
    write(s, 60, 40, 'xx');
    s.canvas.finishWork();
    expect([...maskOf(s).mask.read(0, 0, W, H)].filter(v => v === 32).length).toBeGreaterThan(900);
    expect(s.types()).toEqual(['patch', 'patch', 'patch']);
    expect(s.canvas.getHistory().every(e => (e as { onMask?: true }).onMask)).toBe(true);
  });

  it('is a stamp by its brightness', async () => {
    const s = await masked();
    s.c._startFloat(new ImageData(new Uint8ClampedArray([255, 0, 0, 255, 255, 255, 255, 0]), 2, 1), { x: 10, y: 10, w: 2, h: 1 }, 'inserted', 'stay');
    s.canvas.commitTransform();
    expect(level(s, 10, 10)).toBeGreaterThan(40);
    expect(level(s, 10, 10)).toBeLessThan(90);
    expect(level(s, 11, 10)).toBe(255);
  });

  it('stays inside the selection, and is mirrored', async () => {
    const s = await masked();
    s.select(0, 0, 30, 90);
    stroke(s, [20, 20], [50, 20]);
    expect([level(s, 25, 20), level(s, 35, 20)]).toEqual([51, 255]);
    stroke(s, [60, 60], [90, 60]);
    expect(s.message()).toBe('Only the selected area can be painted');
  });

  it('is filled on both sides of a mirror', async () => {
    // (Shapes and strokes are mirrored by the canvas, which this one here can't.)
    const s = await masked({ ...hides(), mask: Mask.rect(W, H, { x: 0, y: 50, w: 120, h: 40 }) });
    s.canvas.setSelection(Mask.tiles(W, H, [new Uint8Array(256 * 256).map((_, i) => (Math.abs(i % 256 - 60) > 30 ? 255 : 0))]));
    s.ctx().setSymmetry({ mode: 'horizontal' });
    s.tool('fill');
    s.click(10, 60);
    s.canvas.finishPendingFill();
    expect([level(s, 20, 60), level(s, W - 20, 60), level(s, 60, 60)]).toEqual([0, 0, 255]);
  });

  it('can be the other colour after a pick, never the drawing\'s own', async () => {
    const s = await masked(shows(), { change: { a: { opacity: 1 } } });
    const pick = (x: number, y: number, held = {}) => { s.click(x, y, held); return [s.app._state.maskColor, s.app._state.strokeColor]; };
    s.tool('eyedropper');
    // The picture is dark red there, and white paper where nothing is.
    const [grey] = pick(20, 20), channel = parseInt(grey.slice(1, 3), 16);
    expect([grey.slice(1, 3) === grey.slice(3, 5), channel > 60 && channel < 110]).toEqual([true, true]);
    expect(pick(100, 80)).toEqual(['#ffffff', '#000000']);
    maskOf(s).mask = Mask.tiles(W, H, [new Uint8Array(256 * 256).fill(77)]);
    s.app._state = { ...s.app._state, eyedropperSampleAll: false };
    expect(pick(20, 20)).toEqual(['#4d4d4d', '#000000']);
    s.tool('pencil');
    s.app._state = { ...s.app._state, eyedropperSampleAll: true };
    expect(pick(100, 80, { altKey: true })).toEqual(['#ffffff', '#000000']);
    // Alone the mask is what there is to see.
    s.ctx().layerCommand('show-mask');
    expect(pick(100, 80, { altKey: true })).toEqual(['#4d4d4d', '#000000']);
    s.ctx().editMask('a', false);
    s.app._state = { ...s.app._state, eyedropperSampleAll: false };
    expect(pick(20, 20, { altKey: true })[1]).toBe('#c82814');
    expect(s.app._state.maskColor).toBe('#4d4d4d');
  });

  it('comes to fifty strokes that are taken back and done again mask by mask', async () => {
    const s = await masked(), masks = [covers(maskOf(s).mask)];
    // (The picture, which would take most of the time, is none of this.)
    s.c.composite = vi.fn();
    for (let i = 0; i < 50; i++) {
      s.ctx().setMaskColor(i % 2 ? '#c0c0c0' : '#303030');
      stroke(s, [10 + i, 10 + i % 7 * 9], [40 + i, 12 + i % 5 * 9]);
      masks.push(covers(maskOf(s).mask));
    }
    expect(s.steps()).toBe(50);
    for (let i = 49; i >= 0; i--) {
      s.canvas.undo();
      expect(covers(maskOf(s).mask) === masks[i]).toBe(true);
    }
    for (let i = 1; i <= 50; i++) {
      s.canvas.redo();
      expect(covers(maskOf(s).mask) === masks[i]).toBe(true);
    }
    // It goes on from there.
    stroke(s, [10, 70], [40, 70]);
    s.canvas.undo();
    expect(covers(maskOf(s).mask)).toBe(masks[50]);
  });

  it('called off, or the first touch of a pinch, leaves the mask as it was', async () => {
    const s = await masked(), mask = maskOf(s);
    s.send('Down', 20, 20, { type: 'touch' });
    s.send('Move', 40, 20, { type: 'touch' });
    s.send('Down', 60, 60, { type: 'touch', id: 2 });
    s.send('Up', 60, 60, { type: 'touch', id: 2 });
    s.send('Up', 40, 20, { type: 'touch' });
    expect([maskOf(s) === mask, s.steps()]).toEqual([true, 0]);
  });

  it('isn\'t laid on a hidden layer, which says so', async () => {
    const s = await masked(shows(), { change: { a: { visible: false } } });
    s.drag(10, 10, 20, 20);
    expect([s.message(), s.steps()]).toEqual(['This layer is hidden', 0]);
  });

  it('needs memory for a canvas to paint on, and says so where there is none', async () => {
    const s = await masked(), before = drawing(s), log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { restore } = failCanvas(1, W, H);
    s.drag(10, 10, 20, 20);
    restore();
    expect([s.message(), s.steps(), log.mock.calls.length]).toEqual(["There isn't enough memory for this", 0, 1]);
    expect(drawing(s)).toEqual(before);
  });
});

describe('commands on a mask', () => {
  it('Fill shows and Delete hides what is selected', async () => {
    const s = await masked(hides());
    s.ctx().setMaskColor('#ffffff');
    s.select(10, 10, 20, 20);
    s.canvas.fillSelection();
    expect([level(s, 15, 15), level(s, 5, 5)]).toEqual([255, 0]);
    s.select(10, 10, 10, 20);
    s.canvas.deleteSelection();
    expect([level(s, 15, 15), level(s, 25, 15), s.bounds()]).toEqual([0, 255, [10, 10, 10, 20]]);
    s.canvas.deleteSelection();
    expect(s.message()).toBe('The mask hides all of this already');
  });

  it('Clear hides everything, or what is selected, and leaves the layer alone', async () => {
    const s = await masked(), pixels = pixelsOf(s);
    s.select(0, 0, 30, 90);
    s.ctx().clearCanvas();
    expect([level(s, 10, 10), level(s, 40, 10)]).toEqual([0, 255]);
    s.canvas.setSelection(null);
    s.ctx().clearCanvas();
    expect([maskOf(s).mask.bounds, maskOf(s).outside, s.types().at(-1)]).toEqual([null, 255, 'mask']);
    s.ctx().clearCanvas();
    expect([s.message(), pixelsOf(s)]).toEqual(['The mask hides all of this already', pixels]);
    s.canvas.undo();
    expect(level(s, 40, 10)).toBe(255);
  });

  it('turn it off and on again', async () => {
    const mask = { ...hides(), mask: Mask.rect(W, H, { x: 0, y: 0, w: 20, h: 90 }) }, s = await masked(mask);
    const whole = [200, 40, 20, 255];
    expect([seen(s, 10, 10), seen(s, 30, 10)[3]]).toEqual([whole, 0]);
    s.ctx().layerCommand('toggle-mask');
    expect([maskOf(s).enabled, seen(s, 30, 10), maskOf(s).mask === mask.mask]).toEqual([false, whole, true]);
    expect(s.chip()).toMatchObject({ says: 'Mask of "a" is off', buttons: ['Turn on', 'Edit layer'] });
    s.canvas.undo();
    expect([maskOf(s).enabled, seen(s, 30, 10)[3]]).toEqual([true, 0]);
    s.canvas.redo();
    s.chip().press('Turn on');
    expect(maskOf(s).enabled).toBe(true);
  });

  it('invert it, outside of the document too', async () => {
    const s = await masked({ ...hides(), mask: Mask.rect(W, H, { x: 0, y: 0, w: 20, h: 90 }) }), before = drawing(s);
    s.ctx().layerCommand('invert-mask');
    expect([level(s, 10, 10), level(s, 30, 10), maskOf(s).outside, s.app._state.editMask]).toEqual([0, 255, 255, true]);
    s.canvas.undo();
    expect(drawing(s)).toEqual(before);
  });

  it('apply it, after which the picture is the same', async () => {
    const soft = Mask.tiles(W, H, [new Uint8Array(256 * 256).map((_, i) => (i % 256) * 2)]);
    const s = await masked({ ...hides(), mask: soft }, { change: { a: { opacity: 0.6, blendMode: 'multiply', clipped: true } }, active: 'a' }, 'b+a');
    const before = drawing(s), looked = picture(s);
    s.ctx().layerCommand('apply-mask');
    expect(layerOf(s)).toMatchObject({ opacity: 0.6, blendMode: 'multiply', clipped: true });
    expect([layerOf(s).mask, s.app._state.editMask, s.types()]).toEqual([undefined, false, ['patch']]);
    expect(apart(picture(s), looked)).toBeLessThanOrEqual(1);
    const after = drawing(s);
    s.canvas.undo();
    expect(drawing(s)).toEqual(before);
    s.canvas.redo();
    expect(drawing(s)).toEqual(after);
  });

  it('apply one that hides nothing that is there as the mask alone', async () => {
    const s = await masked(), canvas = (layerOf(s) as { canvas?: unknown }).canvas;
    s.ctx().layerCommand('apply-mask');
    expect([s.types(), layerOf(s).mask, (layerOf(s) as { canvas?: unknown }).canvas === canvas]).toEqual([['mask'], undefined, true]);
  });

  it('don\'t apply it where there is no memory for that', async () => {
    const s = await masked({ ...hides(), mask: Mask.rect(W, H, { x: 0, y: 0, w: 20, h: 90 }) }), before = drawing(s);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { restore } = failCanvas(1, W, H);
    s.ctx().layerCommand('apply-mask');
    restore();
    expect([drawing(s), s.steps(), s.app._notice]).toEqual([before, 0, 'There isn’t enough memory for that. Nothing was changed.']);
  });

  it('don\'t apply one that is off, or a group\'s', async () => {
    const s = await masked({ ...shows(), enabled: false }, {}, 'a g[b]');
    s.ctx().layerCommand('apply-mask');
    expect(s.message()).toBe('Turn the mask on first');
    s.ctx().layerCommand('add-mask', ['g']);
    s.ctx().layerCommand('apply-mask', ['g']);
    expect(s.message()).toBe('Only a layer with pixels can take its mask in');
  });

  it('delete it, and it can be had back', async () => {
    const s = await masked(hides()), before = drawing(s);
    s.ctx().layerCommand('delete-mask');
    expect([layerOf(s).mask, s.app._state.editMask, seen(s, 10, 10)]).toEqual([undefined, false, [200, 40, 20, 255]]);
    s.canvas.undo();
    expect(drawing(s)).toEqual(before);
    // The layer's pixels go on being edited.
    expect(s.app._state.editMask).toBe(false);
  });

  it('of another layer choose that', async () => {
    const s = await stackEditor('a b', { active: 'b', change: { a: { mask: hides() } } });
    s.ctx().layerCommand('invert-mask', ['a']);
    expect([s.app._state.activeLayerId, s.app._state.editMask, maskOf(s).outside]).toEqual(['a', false, 255]);
  });
});

describe('what is moved on a mask', () => {
  const spot = () => ({ ...hides(), mask: Mask.rect(W, H, { x: 10, y: 10, w: 20, h: 20 }) });

  it('is the mask alone, and what was outside comes in', async () => {
    for (const mask of [spot(), { ...spot(), outside: 255 as const }]) {
      const s = await masked(mask), pixels = pixelsOf(s), before = drawing(s);
      s.tool('move');
      s.drag(50, 50, 30, 5);
      expect([level(s, 15, 15), level(s, 45, 20), level(s, 5, 80)]).toEqual([mask.outside, 255, mask.outside]);
      expect([pixelsOf(s), s.types()]).toEqual([pixels, ['mask']]);
      s.canvas.undo();
      expect(drawing(s)).toEqual(before);
    }
  });

  it('is not a step where it comes back to where it was', async () => {
    const s = await masked(spot()), mask = maskOf(s);
    s.tool('move');
    s.send('Down', 50, 50);
    s.send('Move', 80, 50);
    s.send('Move', 50, 50);
    s.send('Up', 50, 50);
    expect([maskOf(s) === mask, s.steps()]).toEqual([true, 0]);
  });

  it('is transformed as what differs from its outside', async () => {
    const s = await masked(spot());
    s.canvas.enterTransformMode();
    expect(s.box()).toEqual([10, 10, 20, 20, 0]);
    s.canvas.setTransformValue('x', 50);
    s.canvas.commitTransform();
    expect([level(s, 15, 15), level(s, 55, 15), s.types()]).toEqual([0, 255, ['patch']]);
    s.canvas.undo();
    expect(level(s, 15, 15)).toBe(255);
    const bare = await masked();
    bare.canvas.enterTransformMode();
    expect([bare.message(), bare.canvas.isTransformActive()]).toEqual(['There is nothing on this mask to move', false]);
  });

  it('is lifted, copied and pasted in a selection, and leaves it hidden', async () => {
    const s = await masked(), before = drawing(s);
    s.select(10, 10, 20, 20);
    s.tool('select');
    s.drag(20, 20, 40, 0);
    expect([level(s, 20, 20), level(s, 60, 20)]).toEqual([255, 255]);
    s.canvas.commitTransform();
    expect([level(s, 20, 20), level(s, 60, 20), s.bounds()]).toEqual([0, 255, [50, 10, 20, 20]]);
    s.canvas.undo();
    expect(drawing(s).layers).toEqual(before.layers);
    s.ctx().setMaskColor('#000000');
    s.select(70, 40, 10, 10);
    s.canvas.fillSelection();
    s.select(65, 35, 20, 20);
    s.canvas.copySelection();
    s.canvas.pasteSelection();
    s.canvas.setTransformValue('x', 5);
    s.canvas.setTransformValue('y', 5);
    s.canvas.commitTransform();
    expect([level(s, 12, 12), level(s, 6, 6), layerOf(s).id]).toEqual([0, 255, 'a']);
  });

  it('is put back exactly when it is called off or never moved', async () => {
    const soft = { ...hides(), mask: Mask.tiles(W, H, [new Uint8Array(256 * 256).map((_, i) => i % 256)]) };
    const s = await masked(soft), mask = maskOf(s);
    s.select(10, 10, 20, 20);
    s.tool('select');
    s.send('Down', 20, 20);
    s.send('Move', 50, 20);
    s.send('Move', 20, 20);
    s.send('Up', 20, 20);
    s.canvas.commitTransform();
    expect([covers(maskOf(s).mask) === covers(mask.mask), s.steps()]).toEqual([true, 1]);
    s.drag(20, 20, 30, 0);
    s.canvas.cancelTransform();
    expect(covers(maskOf(s).mask)).toBe(covers(mask.mask));
  });
});

describe('a group\'s two rings', () => {
  const group = () => stackEditor('a g[b]', { active: 'g', tool: 'pencil', change: { g: { mask: shows() } } });

  it('take paint to its mask either way, and say so differently', async () => {
    const s = await group(), chip = () => { const { says, buttons } = s.chip(); return [says, ...buttons]; };
    expect(chip()).toEqual(['g: paint goes on its mask']);
    const box = stroke(s, [30, 30], [60, 30]);
    expect(level(s, box.x + 1, box.y + 1)).toBe(51);
    s.ctx().editMask('g', true);
    expect(chip()).toEqual(['Mask of "g"', 'Whole group']);
    stroke(s, [30, 60], [60, 60]);
    expect(s.types()).toEqual(['patch', 'patch']);
    s.chip().press('Whole group');
    expect(chip()).toEqual(['g: paint goes on its mask']);
    s.app._onKeyDown(new KeyboardEvent('keydown', { key: 'M', code: 'KeyM', shiftKey: true }));
    expect(chip()).toEqual(['Mask of "g"', 'Whole group']);
    s.select(0, 0, 10, 10);
    expect(chip()).toEqual(['Mask · Selection', 'Whole group', 'Deselect']);
  });

  it('mean the group or the mask for what lifts, copies and pastes', async () => {
    const s = await group();
    s.select(10, 10, 20, 20);
    s.canvas.copySelection();
    expect(s.message()).toBe('Choose one layer to move its pixels');
    s.ctx().editMask('g', true);
    s.canvas.copySelection();
    s.canvas.pasteSelection();
    expect(s.app._state.activeLayerId).toBe('g');
    s.canvas.setTransformValue('x', 50);
    s.canvas.commitTransform();
    s.ctx().editMask('g', false);
    s.canvas.pasteSelection();
    // On a layer of its own, in the group.
    expect([s.app._state.layers.length, layerOf(s).parent, s.app._state.editMask]).toEqual([4, 'g', false]);
  });

  it('show the mask alone only with it', async () => {
    const s = await group();
    s.ctx().layerCommand('show-mask');
    expect([s.app._state.editMask, s.app._state.maskAlone]).toEqual([true, true]);
    s.ctx().editMask('g', false);
    expect([s.app._state.editMask, s.app._state.maskAlone]).toEqual([false, false]);
    s.ctx().layerCommand('show-mask');
    s.ctx().layerCommand('show-mask');
    expect([s.app._state.editMask, s.app._state.maskAlone]).toEqual([true, false]);
    s.ctx().layerCommand('show-mask');
    s.ctx().setActiveLayer('a');
    expect([s.app._state.editMask, s.app._state.maskAlone]).toEqual([false, false]);
  });
});

it('an adjustment has its mask painted on, and nothing else', async () => {
  const s = await stackEditor('a adj', { active: 'adj', tool: 'pencil', change: { adj: { mask: shows() } } });
  expect(s.chip()).toMatchObject({ says: 'Mask of "adj"', buttons: [] });
  const box = stroke(s, [10, 20], [40, 20]);
  expect(level(s, box.x + 1, box.y + 1)).toBe(51);
  s.ctx().layerCommand('switch-mask');
  expect(s.message()).toBe('An adjustment has only its mask to paint on');
});

describe('a mask shown alone', () => {
  it('is what the canvas shows, while the rest go on with the picture', async () => {
    const s = await masked({ ...hides(), mask: Mask.rect(W, H, { x: 0, y: 0, w: 60, h: 90 }) });
    const at = (x: number, y: number) => [...s.c.mainCanvas.getContext('2d').getImageData(x, y, 1, 1).data.slice(0, 3)];
    s.canvas.composite();
    expect(at(80, 10)).not.toEqual([0, 0, 0]);
    const looked = picture(s);
    s.ctx().layerCommand('show-mask');
    s.canvas.composite();
    expect([at(80, 10), at(10, 80)]).toEqual([[0, 0, 0], [255, 255, 255]]);
    expect(picture(s)).toEqual(looked);
    stroke(s, [20, 20], [50, 20]);
    s.canvas.composite();
    expect(at(30, 20)).toEqual([51, 51, 51]);
    s.ctx().layerCommand('show-mask');
    s.canvas.composite();
    expect(at(10, 80)).not.toEqual([0, 0, 0]);
  });

  it('is what the chip says, with the way back', async () => {
    const s = await masked();
    s.ctx().layerCommand('show-mask');
    expect(s.chip()).toMatchObject({ says: 'Only the mask of "a"', buttons: ['Show drawing'] });
    s.select(10, 10, 20, 20);
    expect(s.chip()).toMatchObject({ says: 'Mask alone \u00b7 Selection', buttons: ['Show drawing', 'Deselect'] });
    expect(s.c._chipIsLong).toBe(true);
    s.canvas.deselect();
    s.chip().press('Show drawing');
    expect(s.chip()).toMatchObject({ says: 'Mask of "a"', buttons: ['Edit layer'] });
  });

  it('isn\'t without the memory for it', async () => {
    const s = await masked();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { restore } = failCanvas(1, W, H);
    s.ctx().layerCommand('show-mask');
    restore();
    expect([s.app._state.maskAlone, s.message()]).toEqual([false, "There isn't enough memory for this"]);
  });
});

describe('a mask that is off', () => {
  it('leaves the picture and the layer alone, whatever is done on it', async () => {
    const s = await masked({ ...hides(), enabled: false }), looked = picture(s), pixels = pixelsOf(s);
    const same = () => { expect(apart(picture(s), looked)).toBe(0); expect(pixelsOf(s)).toEqual(pixels); };
    s.ctx().setMaskColor('#ffffff');
    stroke(s, [20, 20], [50, 20]);
    same();
    s.select(10, 10, 20, 20);
    s.tool('select');
    s.send('Down', 20, 20);
    s.send('Move', 40, 20);
    s.send('Move', 20, 20);
    s.send('Up', 20, 20);
    same();
    s.canvas.commitTransform();
    s.canvas.copySelection();
    s.canvas.pasteSelection();
    same();
    s.canvas.setTransformValue('x', 60);
    same();
    s.canvas.commitTransform();
    same();
  });
});

describe('paint that nobody sees', () => {
  it('is said to be under the mask, the base or a group\'s mask', async () => {
    const at = async (text: string, active: string, change: Record<string, Partial<Layer>>) => {
      const s = await stackEditor(text, { active, tool: 'pencil', change });
      stroke(s, [80, 70], [110, 70]);
      return s.message();
    };
    const left = { ...hides(), mask: Mask.rect(W, H, { x: 0, y: 0, w: 60, h: 90 }) };
    expect(await at('a', 'a', { a: { mask: left } })).toBe('The mask hides what you painted here');
    expect(await at('a', 'a', { a: { mask: { ...left, enabled: false } } })).toBeNull();
    expect(await at('a g[b]', 'b', { g: { mask: left } })).toBe('The mask of "g" hides what you painted here');
    expect(await at('a+b', 'b', {})).toBe('"b" is clipped to "a", which has nothing here');
    expect(await at('a g[b]+c', 'c', {})).toBe('"c" is clipped to "g", which has nothing here');
    expect(await at('a b', 'b', {})).toBeNull();
  });

  it('is said of what is put down there, as it comes and once it is down', async () => {
    const left = { ...hides(), mask: Mask.rect(W, H, { x: 0, y: 0, w: 60, h: 90 }) };
    const image = Object.assign(document.createElement('canvas'), { width: 30, height: 20, naturalWidth: 30, naturalHeight: 20 });
    image.getContext('2d')!.fillRect(0, 0, 30, 20);
    const drop = async (text: string, active: string, change: Record<string, Partial<Layer>>, x: number) => {
      const s = await stackEditor(text, { active, change }), said: (string | null)[] = [];
      Object.defineProperty(s.canvas, 'updateComplete', { value: Promise.resolve(true) });
      await s.c._handleExternalImage(image, 'Photo');
      said.push(s.message());
      s.c._selectionTool.hush();
      s.canvas.setTransformValue('x', x);
      s.canvas.commitTransform();
      return [...said, s.message()];
    };
    const hidden = 'The mask of "g" hides what you placed here';
    // It comes in the middle, at 45, 35, and reaches 15 pixels into what shows.
    expect(await drop('a g[b]', 'b', { g: { mask: left } }, 80)).toEqual([null, hidden]);
    expect(await drop('a g[b]', 'b', { g: { mask: { ...left, mask: Mask.rect(W, H, { x: 0, y: 0, w: 40, h: 90 }) } } }, -10)).toEqual([hidden, null]);
    // Where it isn't put into what is hidden, or cut off, there is nothing to say.
    expect(await drop('a+c g[b]', 'b', { g: { visible: false } }, 80)).toEqual([null, null]);
    expect(await drop('a+c', 'a', {}, 80)).toEqual([null, null]);
  });

  it('is said of what is pasted on a layer that doesn\'t show there', async () => {
    const paste = async (text: string, change: Record<string, Partial<Layer>> = {}) => {
      const s = await stackEditor(text, { active: 'a', tool: 'pencil', change });
      stroke(s, [80, 80], [110, 80]);
      s.select(80, 70, 30, 20);
      s.canvas.copySelection();
      s.canvas.deselect();
      s.ctx().setActiveLayer('b');
      s.canvas.pasteSelection();
      const said = s.message();
      expect(s.c._chipShown).toBe(said !== null);
      s.c._selectionTool.hush();
      s.canvas.commitTransform();
      return [said, s.message()];
    };
    const clipped = '"b" is clipped to "c", which has nothing here', off = 'This layer is hidden';
    expect(await paste('a c+b')).toEqual([clipped, clipped]);
    expect(await paste('a b', { b: { visible: false } })).toEqual([off, off]);
    expect(await paste('a b')).toEqual([null, null]);
  });

  it('isn\'t said of what shows in part, or of what was only erased', async () => {
    const s = await stackEditor('a', { tool: 'pencil', change: { a: { mask: { ...hides(), mask: Mask.rect(W, H, { x: 0, y: 0, w: 60, h: 90 }) } } } });
    stroke(s, [50, 70], [80, 70]);
    expect(s.message()).toBeNull();
    s.tool('eraser');
    stroke(s, [70, 70], [90, 70]);
    expect(s.message()).toBeNull();
  });

  it('is a press on a layer that is hidden for another\'s sake', async () => {
    const why = async (text: string, active: string, hidden: string) => {
      const s = await stackEditor(text, { active, tool: 'pencil', change: { [hidden]: { visible: false } } });
      s.drag(10, 10, 10, 10);
      return s.message();
    };
    expect(await why('a+b', 'b', 'a')).toBe('This layer is clipped to "a", which is hidden');
    expect(await why('a+g[b]', 'b', 'a')).toBe('"g" is clipped to "a", which is hidden');
    expect(await why('a g[b]', 'b', 'g')).toBe('This layer is in "g", which is hidden');
  });
});

describe('Child Mode', () => {
  it('edits no mask, and leaves off one being edited', async () => {
    const s = await masked(shows(), {}, 'a b');
    s.ctx().layerCommand('show-mask');
    s.ctx().setChildMode(true);
    expect([s.app._state.editMask, s.app._state.maskAlone, s.c._chipShown]).toEqual([false, false, false]);
    const mask = maskOf(s, 'a');
    s.drag(20, 20, 20, 20);
    expect(maskOf(s, 'a')).toBe(mask);
    s.ctx().editMask('a', true);
    expect(s.app._state.editMask).toBe(false);
  });

  it('commits what was under way on the mask there', async () => {
    const s = await masked();
    s.select(10, 10, 20, 20);
    s.tool('select');
    s.drag(20, 20, 40, 0);
    s.ctx().setChildMode(true);
    expect([s.canvas.isTransformActive(), level(s, 20, 20)]).toEqual([false, 0]);
  });
});

describe('what is under way on a mask', () => {
  it('is committed there when the layer is chosen instead', async () => {
    const s = await masked(), pixels = pixelsOf(s);
    write(s, 60, 40, 'xx');
    s.ctx().editMask('a', false);
    expect([s.types(), pixelsOf(s)]).toEqual([['patch'], pixels]);
    expect(level(s, 61, 42)).toBeLessThan(255);
  });

  it('is typed text put away outside the selection, which waits for the tool', async () => {
    const s = await masked();
    s.select(0, 0, 10, 10);
    write(s, 60, 40, 'xx');
    s.tool('pencil');
    s.c._syncText();
    expect([s.canvas.hasPendingText(), s.canvas.hasUnplacedText(), s.steps()]).toEqual([false, true, 1]);
    s.canvas.setSelection(null);
    s.tool('text');
    s.c._syncText();
    s.canvas.finishWork();
    expect([s.types().at(-1), level(s, 61, 42) < 255]).toEqual(['patch', true]);
  });

  it('is followed by its canvas being let go of once the mask isn\'t edited', async () => {
    const s = await masked();
    stroke(s, [20, 20], [50, 20]);
    s.c._syncMask();
    expect(s.c._maskSurface).not.toBeNull();
    expect(s.status()).toBe('Editing the mask of a');
    s.ctx().editMask('a', false);
    s.c._syncMask();
    expect([s.c._maskSurface, s.status()]).toEqual([null, 'Editing a']);
  });
});

it('tells a screen reader whether it is a group\u2019s mask that is edited, or the group with it', async () => {
  const s = await stackEditor('a g[b]', { active: 'g', tool: 'move', change: { g: { mask: shows() } } }), told: string[] = [];
  for (const onMask of [true, false, true]) {
    s.ctx().editMask('g', onMask);
    s.c._syncMask();
    told.push(s.status());
  }
  expect(told).toEqual(['Editing the mask of g', 'Editing g with its mask', 'Editing the mask of g']);
});

it('leaves nothing said that was about what was edited before', async () => {
  const s = await stackEditor('a g[b]', { active: 'g', tool: 'pencil', change: { g: { mask: shows() } } });
  s.select(0, 0, 10, 10);
  s.canvas.nudgeSelection(1, 0);
  s.c._syncMask();
  expect(s.message()).toBe('Choose one layer to move its pixels');
  s.ctx().editMask('g', true);
  s.c._syncMask();
  expect([s.message(), s.status()]).toEqual([null, 'Editing the mask of g']);
  // What is said as another is chosen stays.
  s.ctx().setActiveLayer('a');
  s.canvas.say('Something of a');
  s.c._syncMask();
  s.c._syncMask();
  expect(s.message()).toBe('Something of a');
});

it('undo of a mask that is edited goes back to the layer, and to the drawing', async () => {
  const s = await stackEditor('a', { tool: 'pencil' });
  s.ctx().layerCommand('add-mask');
  s.ctx().layerCommand('show-mask');
  s.canvas.undo();
  expect([s.app._state.editMask, s.app._state.maskAlone, layerOf(s).mask]).toEqual([false, false, undefined]);
  const pixels = pixelsOf(s);
  stroke(s, [70, 70], [100, 70]);
  expect(pixelsOf(s)).not.toEqual(pixels);
});

it('its paint and the drawing\'s colour don\'t meet', async () => {
  const s = await masked(shows(), {}, 'a b');
  s.app._state = { ...s.app._state, strokeColor: '#123456' };
  s.ctx().setMaskColor('#777777');
  stroke(s, [20, 20], [50, 20]);
  s.ctx().setActiveLayer('b');
  s.canvas.undo();
  expect([s.app._state.strokeColor, s.app._state.maskColor]).toEqual(['#123456', '#777777']);
});

describe('a change of the whole document', () => {
  const spot = Mask.rect(W, H, { x: 10, y: 10, w: 20, h: 20 });
  const all = (s: StackEditor) => s.app._state.layers.map((l: Layer) => l.mask && [l.mask.mask.width, l.mask.mask.height, ...[[0, 0], [15, 15], [W - 1, H - 1]].map(([x, y]) => l.mask!.mask.at(x, y)), l.mask.outside]);
  const editor = () => stackEditor('a g[b] adj', {
    active: 'a', change: { a: { mask: shows() }, g: { mask: { ...hides(), mask: spot } }, adj: { mask: { ...shows(), enabled: false } } },
  });

  it('takes the masks of all kinds of layers along, and brings them back', async () => {
    const s = await editor(), before = drawing(s);
    s.app._transformDocument({ type: 'canvas', width: W + 20, height: H + 10, x: 0, y: 0, fill: 'transparent' });
    const { layers } = s.app._state;
    expect(layers.map((l: Layer) => l.mask && [l.mask.mask.width, l.mask.mask.at(W + 10, H + 5), l.mask.enabled])).toEqual([
      [W + 20, 255, true], undefined, [W + 20, 0, true], [W + 20, 255, false]]);
    const after = drawing(s);
    s.canvas.undo();
    expect(drawing(s)).toEqual(before);
    s.canvas.redo();
    expect(drawing(s)).toEqual(after);
  });

  it('is undone by three more quarter turns', async () => {
    const s = await editor(), before = all(s);
    for (let i = 0; i < 4; i++) s.ctx().imageCommand('rotate-right');
    expect(all(s)).toEqual(before);
  });

  it('is a crop, too', async () => {
    const s = await editor(), before = drawing(s);
    s.c._cropRect = { x: 12, y: 12, w: 40, h: 30 };
    s.canvas.commitCrop();
    expect(s.app._state.layers.map((l: Layer) => l.mask && [l.mask.mask.width, l.mask.mask.height, l.mask.mask.at(0, 0), l.mask.mask.at(30, 25)])).toEqual([
      [40, 30, 255, 255], undefined, [40, 30, 255, 0], [40, 30, 255, 255]]);
    const after = drawing(s);
    s.canvas.undo();
    expect(drawing(s)).toEqual(before);
    s.canvas.redo();
    expect(drawing(s)).toEqual(after);
  });
});

