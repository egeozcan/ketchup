import { render } from 'lit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Mask } from '../src/engine/mask.ts';
import { MaskLimit } from '../src/engine/mask-limit.ts';
import { combine, ellipsePoints, rasterise, runToEnd, soften } from '../src/engine/mask-ops.ts';
import { StampStrokeEngine } from '../src/engine/stamp-stroke.ts';
import { AppToolbar } from '../src/components/app-toolbar.ts';
import type { Layer, PixelLayer } from '../src/types.ts';
import { installStreams } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { H, press, selectionEditor as setup, stroke, W, type SelectionEditor as Editor } from './selection-editor.ts';

// What each tool does while something is selected, with the real app and
// canvas on contexts that keep their pixels.

const RED = [200, 10, 20, 200], BLUE = [10, 20, 200, 150], GREEN = [0x20, 0xa0, 0x60, 255], NONE = [0, 0, 0, 0];
const ONLY = 'Only the selected area can be painted', HIDDEN = 'This layer is hidden', EMPTY = 'The selected area of this layer is empty';
const oval = (x: number, y: number, w: number, h: number) => rasterise(W, H, ellipsePoints({ x, y, w, h }), true);
/** Full in the middle, nothing far out, and everything between. */
const softOval = () => runToEnd(soften(oval(25, 20, 50, 40), 8, 'empty'));

const data = (canvas: HTMLCanvasElement) => canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
/** The most any channel is off by. */
const off = (a: Uint8ClampedArray, b: Uint8ClampedArray) => a.reduce((most, v, i) => Math.max(most, Math.abs(v - b[i])), a.length === b.length ? 0 : 255);
const change = (s: Editor, layer: Partial<Layer>) => {
  s.app._state = { ...s.app._state, layers: s.app._state.layers.map((l: Layer, i: number) => (i ? l : { ...l, ...layer })) };
};
const brush = (s: Editor, part: object) => { s.app._state = { ...s.app._state, brush: { ...s.app._state.brush, ...part } }; };

/** What of `now` isn't `was` where nothing is selected, and is `whole` neither where all of it is. */
function strays(was: Uint8ClampedArray, now: Uint8ClampedArray, whole: Uint8ClampedArray, mask: Mask) {
  let n = 0;
  const cover = mask.read(0, 0, W, H);
  for (let i = 0; i < cover.length; i++) for (let c = i * 4; c < i * 4 + 4; c++) {
    if ((cover[i] === 0 && now[c] !== was[c]) || (cover[i] === 255 && now[c] !== whole[c])) n++;
  }
  return n;
}

beforeEach(() => {
  installStreams();
  installPixelCanvas();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a stroke in a selection', () => {
  const cases: [string, (s: Editor) => void][] = [
    ['plain', () => {}],
    ['at half opacity', s => brush(s, { opacity: 0.5 })],
    ['of a wet brush', s => brush(s, { ink: { ...s.app._state.brush.ink, wetness: 0.7 } })],
    ['behind', s => brush(s, { blendMode: 'behind' })],
    ['clear', s => brush(s, { blendMode: 'clear' })],
    ['of the eraser', s => s.tool('eraser')],
    ['on a locked layer', s => change(s, { alphaLocked: true })],
    ['in Multiply on a locked layer', s => { change(s, { alphaLocked: true }); brush(s, { blendMode: 'multiply' }); }],
  ];

  it.each(cases)('lands only there, as much as a pixel is selected, and is shown as it lands: %s', async (_, prepare) => {
    const run = async (mask: Mask | null) => {
      const s = await setup({ tool: 'pencil', live: true });
      s.fill(10, 30, 60, 25, RED);
      s.app._state = { ...s.app._state, strokeColor: '#1040c0' };
      brush(s, { size: 24 });
      prepare(s);
      s.canvas.setSelection(mask);
      const was = data(s.layer().canvas).slice(), steps = s.steps();
      press(s, [15, 35], [95, 45], '#20a060');
      s.c._composite(false);
      const shown = data(s.c.mainCanvas).slice();
      s.send('Up', 95, 45);
      return { s, was, shown, now: data(s.layer().canvas).slice(), after: data(s.c.mainCanvas).slice(), steps: s.steps() - steps };
    };
    const mask = softOval();
    const whole = await run(null), limited = await run(mask);
    // It is a stroke at all, whose colours the preview and the page agree on, limited or not.
    expect(whole.now.some((v, i) => v !== whole.was[i])).toBe(true);
    // (One level is what laying a see-through stroke straight on the display rounds off by.)
    expect(off(whole.shown, whole.after)).toBeLessThanOrEqual(1);
    expect(off(limited.shown, limited.after)).toBeLessThanOrEqual(1);
    expect(strays(limited.was, limited.now, whole.now, mask)).toBe(0);
    expect(limited.steps).toBe(1);
    // Between the two it is in between.
    const cover = mask.read(0, 0, W, H);
    let between = 0;
    for (let i = 0; i < cover.length; i++) {
      if (cover[i] < 60 || cover[i] > 200) continue;
      const a = i * 4 + 3, moved = whole.now[a] - whole.was[a], got = limited.now[a] - limited.was[a];
      if (Math.abs(moved) < 40) continue;
      between++;
      expect(Math.abs(got - moved * cover[i] / 255)).toBeLessThanOrEqual(3);
    }
    const locked = whole.s.layer().alphaLocked;
    expect(between > 0).toBe(!locked);
    // The step holds no more than what is selected.
    const entry = limited.s.canvas.getHistory().at(-1)! as any, b = mask.bounds!;
    expect(entry.x >= b.x && entry.y >= b.y && entry.x + entry.after.width <= b.x + b.w && entry.y + entry.after.height <= b.y + b.h).toBe(true);
    limited.s.canvas.undo();
    expect(off(data(limited.s.layer().canvas), limited.was)).toBe(0);
  });

  it('goes through the limit once for a commit, and never without a selection, with all selected or in Child Mode', async () => {
    const apply = vi.spyOn(MaskLimit.prototype, 'apply');
    const s = await setup({ tool: 'pencil', live: true });
    s.fill(0, 0, W, H, RED);
    for (const prepare of [
      () => {},
      () => s.select(0, 0, W, H),
      () => { s.select(20, 20, 30, 30); s.app._state = { ...s.app._state, childMode: true }; },
    ]) {
      prepare();
      for (const tool of ['pencil', 'eraser', 'rectangle'] as const) {
        s.app._state = { ...s.app._state, activeTool: tool, useFill: true };
        const steps = s.steps();
        if (tool === 'rectangle') s.drag(10, 10, 30, 30);
        else stroke(s, [10, 40], [90, 40]);
        expect(s.steps()).toBe(steps + 1);
        expect(s.message()).toBeNull();
      }
    }
    expect(apply).not.toHaveBeenCalled();

    s.app._state = { ...s.app._state, childMode: false };
    for (const tool of ['pencil', 'eraser'] as const) {
      s.tool(tool);
      press(s, [10, 40], [90, 40]);
      apply.mockClear();
      s.send('Up', 90, 40);
      expect(apply).toHaveBeenCalledTimes(1);
      const [, region] = apply.mock.calls[0];
      expect([region!.x >= 20, region!.y >= 20, region!.x + region!.w <= 50, region!.y + region!.h <= 50]).toEqual([true, true, true, true]);
    }
  });

  it('is redone, copy by copy, only where it went on since the last frame', async () => {
    const s = await setup({ tool: 'pencil', live: true });
    s.app._state = { ...s.app._state, symmetry: { ...s.app._state.symmetry, mode: 'horizontal' } };
    s.canvas.setSelection(softOval());
    s.send('Down', 20, 40);
    s.send('Move', 24, 40);
    s.send('Move', 28, 40);
    s.c._composite(false);
    const apply = vi.spyOn(MaskLimit.prototype, 'apply');
    s.send('Move', 32, 40);
    s.send('Move', 36, 40);
    s.c._composite(false);
    const regions = apply.mock.calls.map(([, r]) => r!);
    // One on each side of the middle, each no wider than the bit just drawn.
    expect(regions.some(r => r.x + r.w < W / 2) && regions.some(r => r.x > W / 2)).toBe(true);
    for (const r of regions) expect(r.w).toBeLessThan(20);
    s.send('Up', 36, 40);
  });

  it('beside the selection leaves no step, and the chip says why until something lands', async () => {
    const s = await setup({ tool: 'pencil', live: true });
    s.fill(0, 0, W, H, RED);
    const mask = combine(Mask.rect(W, H, { x: 5, y: 5, w: 20, h: 20 }), Mask.rect(W, H, { x: 90, y: 60, w: 20, h: 20 }), 'add');
    s.canvas.setSelection(mask);
    const steps = s.steps(), pixels = s.pixels();
    // Within the selection's box, but on neither part of it.
    stroke(s, [50, 45], [60, 45]);
    expect(s.message()).toBe(ONLY);
    expect(s.c._selectionTool.status).toBe(ONLY);
    expect([s.steps(), s.pixels()]).toEqual([steps, pixels]);
    stroke(s, [10, 12], [20, 12]);
    expect(s.steps()).toBe(steps + 1);
    expect(s.message()).toBeNull();
    expect(s.c._selectionTool.status).toBe('');
  });

  it('that lands but changes nothing says nothing', async () => {
    const s = await setup({ tool: 'pencil' });
    s.fill(0, 0, W, H, [0, 0, 0, 255]);
    s.select(20, 20, 40, 40);
    const steps = s.steps();
    stroke(s, [30, 30], [50, 30]);
    expect([s.steps(), s.message()]).toEqual([steps, null]);
  });

  it('is cut off by what was selected as it began, also where a second finger or Undo ends it', async () => {
    const s = await setup({ tool: 'pencil' });
    s.select(20, 20, 40, 40);
    const steps = s.steps();
    press(s, [10, 40], [110, 40]);
    // Ends the stroke as a step of its own, and takes that back.
    s.canvas.undo();
    expect(s.canvas.getHistoryIndex()).toBe(steps - 1);
    s.canvas.redo();
    expect([s.at(19, 40)[3], s.at(20, 40)[3] > 0, s.at(59, 40)[3] > 0, s.at(60, 40)[3]]).toEqual([0, true, true, 0]);

    s.canvas.undo();
    s.send('Down', 30, 30, { type: 'touch' });
    s.send('Move', 40, 30, { type: 'touch' });
    s.send('Down', 80, 60, { type: 'touch', id: 2 });
    expect(s.c._strokeLimit).toBeNull();
    s.send('Up', 80, 60, { type: 'touch', id: 2 });
    s.send('Up', 40, 30, { type: 'touch' });
    expect(s.message()).toBeNull();
    expect(s.at(35, 30)).toEqual(NONE);
  });

  it.each(['pencil', 'eraser'] as const)('taken back while it lies outside takes nothing else back (%s)', async tool => {
    for (const before of [true, false]) {
      const s = await setup({ tool });
      if (before) s.fill(45, 25, 10, 10, RED);
      s.select(40, 20, 30, 30);
      if (!before) s.canvas.setHistory([], -1, s.canvas.selection);
      const was = s.pixels(), steps = s.types(), selected = s.selected();
      press(s, [5, 60], [30, 80]);
      s.canvas.undo();
      expect([s.c._drawing, s.pixels(), s.types(), s.canvas.getHistoryIndex(), s.selected()]).toEqual([false, was, steps, steps.length - 1, selected]);
      s.send('Up', 30, 80);
      expect(s.canvas.getHistoryIndex()).toBe(steps.length - 1);
      // One that gets inside is what Undo takes back,
      if (tool === 'pencil') {
        press(s, [45, 25], [60, 40]);
        s.canvas.undo();
        s.send('Up', 60, 40);
        expect([s.pixels(), s.types(), s.canvas.getHistoryIndex()]).toEqual([was, [...steps, 'patch'], steps.length - 1]);
      }
      // and once there is none under way it goes on with the steps before.
      s.canvas.undo();
      expect(s.canvas.getHistoryIndex()).toBe(Math.max(-1, steps.length - 2));
    }
  });

  it('picks its wet colour up outside too', async () => {
    const s = await setup({ tool: 'pencil' });
    brush(s, { ink: { ...s.app._state.brush.ink, wetness: 1 } });
    s.fill(0, 0, W, H, RED);
    const seeds = vi.spyOn(StampStrokeEngine.prototype, 'begin');
    s.select(60, 20, 40, 40);
    s.send('Down', 10, 40);
    // The engine is given the layer whole, and the limit for what it lays only.
    const options = seeds.mock.calls[0].at(-1) as { limit: MaskLimit };
    expect(options.limit.mask).toBe(s.canvas.selection);
    s.send('Up', 10, 40);
  });
});

describe('a shape in a selection', () => {
  it('says why there is none only where it was dragged, not after a mere click', async () => {
    for (const tool of ['rectangle', 'line'] as const) {
      const s = await setup({ tool, live: true });
      s.select(20, 20, 40, 40);
      for (const at of [30, 80]) {
        s.click(at, 30);
        expect([tool, at, s.message(), s.steps()]).toEqual([tool, at, null, 1]);
      }
      s.drag(80, 30, 20, 20);
      expect([tool, s.message(), s.steps()]).toEqual([tool, ONLY, 1]);
    }
  });

  it('is cut off by it, and shows the rest at a quarter while it is drawn', async () => {
    const s = await setup({ tool: 'rectangle', live: true });
    s.app._state = { ...s.app._state, useFill: true, fillColor: '#ff0000' };
    const mask = softOval();
    s.canvas.setSelection(mask);
    const steps = s.steps();
    s.send('Down', 30, 10);
    s.send('Move', 110, 50);
    const shown = data(s.c.previewCanvas).slice();
    s.send('Up', 110, 50);
    const now = data(s.layer().canvas), cover = mask.read(0, 0, W, H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const m = cover[y * W + x] / 255, inside = x >= 30 && x < 110 && y >= 10 && y < 50, a = (y * W + x) * 4 + 3;
      if (!inside || m === 0) expect(now[a]).toBe(0);
      if (!inside) expect(shown[a]).toBe(0);
      else {
        expect(Math.abs(now[a] - 255 * m)).toBeLessThanOrEqual(1);
        expect(Math.abs(shown[a] - 255 * (m + 0.25 * (1 - m)))).toBeLessThanOrEqual(2);
      }
    }
    expect(s.steps()).toBe(steps + 1);
    expect(s.message()).toBeNull();
    // The scratch canvas it was limited on goes with it.
    expect(s.c._limitedViewCanvas).toBeNull();
  });

  it('shows faintly beyond the page too, with symmetry as well', async () => {
    const s = await setup({ tool: 'rectangle', live: true, view: { width: W + 60, height: H } });
    s.c._panX = 30;
    s.app._state = { ...s.app._state, useFill: true, symmetry: { ...s.app._state.symmetry, mode: 'horizontal' } };
    s.select(20, 20, 40, 40);
    s.send('Down', -20, 30);
    s.send('Move', 30, 50);
    const alpha = (x: number, y: number) => s.c.previewCanvas.getContext('2d').getImageData(x, y, 1, 1).data[3];
    // The page begins 30 pixels from the view's edge. (The mock draws no mirror images.)
    expect([alpha(0, 40), alpha(29, 40), alpha(31, 40)]).toEqual([64, 64, 0]);
    s.send('Cancel', 30, 50);
  });

  it('beside it leaves no step and says so', async () => {
    const s = await setup({ tool: 'rectangle' });
    s.app._state = { ...s.app._state, useFill: true };
    s.select(10, 10, 20, 20);
    const steps = s.steps();
    s.drag(50, 50, 20, 20);
    expect([s.steps(), s.message()]).toEqual([steps, ONLY]);
  });
});

describe('the fill tool in a selection', () => {
  const tap = (s: Editor, x: number, y: number) => { s.click(x + 0.5, y + 0.5); s.canvas.finishPendingFill(); };

  it('fills the island that was tapped, of an empty layer too', async () => {
    const s = await setup({ tool: 'fill' });
    s.app._state = { ...s.app._state, strokeColor: '#20a060' };
    s.canvas.setSelection(combine(Mask.rect(W, H, { x: 5, y: 5, w: 20, h: 20 }), Mask.rect(W, H, { x: 60, y: 30, w: 20, h: 20 }), 'add'));
    tap(s, 24, 24);
    expect([s.at(5, 5), s.at(24, 24), s.at(25, 24), s.at(4, 5), s.at(60, 30)]).toEqual([GREEN, GREEN, NONE, NONE, NONE]);
    expect(s.message()).toBeNull();
  });

  it('takes the pixel under the pointer, and says so where that isn\'t selected', async () => {
    const s = await setup({ tool: 'fill' });
    s.select(10, 10, 20, 20);
    const steps = s.steps();
    s.click(9.9, 15);
    s.canvas.finishPendingFill();
    expect([s.steps(), s.message()]).toEqual([steps, ONLY]);
    s.click(29.9, 15);
    s.canvas.finishPendingFill();
    expect([s.steps(), s.message()]).toEqual([steps + 1, null]);
  });

  it('goes by the tolerance that is set; in Child Mode by the usual one, wherever that is selected', async () => {
    const s = await setup({ tool: 'fill' });
    s.fill(0, 0, W, H, [100, 100, 100, 255]);
    s.fill(40, 0, 10, H, [120, 100, 100, 255]);
    s.app._state = { ...s.app._state, strokeColor: '#20a060' };
    s.app._buildContextValue().setFillTolerance(10);
    tap(s, 5, 5);
    expect([s.at(39, 5), s.at(40, 5), s.at(60, 5)]).toEqual([GREEN, [120, 100, 100, 255], [100, 100, 100, 255]]);
    s.canvas.undo();
    s.app._buildContextValue().setFillTolerance(20.4);
    expect(s.app._state.fillTolerance).toBe(20);
    tap(s, 5, 5);
    expect(s.at(60, 5)).toEqual(GREEN);
    s.canvas.undo();
    s.app._buildContextValue().setFillTolerance(0);
    s.select(100, 0, 10, 10);
    s.app._state = { ...s.app._state, childMode: true };
    tap(s, 5, 5);
    expect([s.at(60, 5), s.at(119, 89)]).toEqual([GREEN, GREEN]);
  });

  it('keeps the tolerance with the project', async () => {
    const s = await setup({ tool: 'fill' });
    s.app._buildContextValue().setFillTolerance(77);
    await s.save();
    expect((await s.state()).toolSettings.fillTolerance).toBe(77);
    expect((await s.reload()).app._state.fillTolerance).toBe(77);
    const state = await s.state();
    delete state.toolSettings.fillTolerance;
    await s.backend.state.save(state);
    expect((await s.reload()).app._state.fillTolerance).toBe(32);
  });
});

it('keeps the canvas of its limit only while a tool or a stamp needs it, also after a command that made one', async () => {
  const s = await setup({ tool: 'select' });
  s.fill(0, 0, W, H, RED);
  s.canvas.setSelection(softOval());
  const kept = () => {
    s.c.willUpdate(new Map());
    return !!s.c._maskLimit?._canvas;
  };
  s.key('Backspace', { altKey: true });
  expect(kept()).toBe(false);
  s.canvas.deselect();
  expect(kept()).toBe(false);
  s.canvas.undo();
  s.tool('pencil');
  s.key('Backspace', { altKey: true });
  s.key('z', { ctrlKey: true });
  s.key('Backspace', { altKey: true });
  expect(kept()).toBe(true);
  s.tool('hand');
  expect(kept()).toBe(false);
});

describe('the Fill command', () => {
  const setGreen = (s: Editor) => { s.app._state = { ...s.app._state, strokeColor: '#20a060' }; };

  it('gives the selected area the colour with any tool, in proportion, as one step', async () => {
    for (const [key, tool] of [['Backspace', 'pencil'], ['Delete', 'hand']] as const) {
      const s = await setup({ tool });
      setGreen(s);
      const mask = softOval();
      s.canvas.setSelection(mask);
      const steps = s.steps();
      expect(s.key(key, { altKey: true }).defaultPrevented).toBe(true);
      expect(s.steps()).toBe(steps + 1);
      const now = data(s.layer().canvas), cover = mask.read(0, 0, W, H);
      for (let i = 0; i < cover.length; i++) expect(Math.abs(now[i * 4 + 3] - cover[i])).toBeLessThanOrEqual(1);
      expect(s.at(50, 40)).toEqual(GREEN);
      expect(s.canvas.selection).toBe(mask);
      s.canvas.undo();
      expect(s.at(50, 40)).toEqual(NONE);
    }
  });

  it('colours only what is there on a locked layer, and says so where that is nothing', async () => {
    const s = await setup();
    setGreen(s);
    s.fill(20, 20, 10, 10, RED);
    change(s, { alphaLocked: true });
    s.select(15, 15, 20, 20);
    s.key('Backspace', { altKey: true });
    expect([s.at(25, 25), s.at(16, 16)]).toEqual([[...GREEN.slice(0, 3), 200], NONE]);
    const steps = s.steps();
    s.key('Backspace', { altKey: true });
    expect([s.steps(), s.message()]).toEqual([steps, null]);
    s.select(50, 50, 20, 20);
    s.key('Backspace', { altKey: true });
    expect([s.steps(), s.message()]).toEqual([steps + 1, EMPTY]);
  });

  it('does nothing on a hidden layer but say so, nor with nothing selected, in Child Mode, held down or under pasted pixels', async () => {
    const s = await setup();
    expect(s.key('Backspace', { altKey: true }).defaultPrevented).toBe(false);
    s.select(15, 15, 20, 20);
    const steps = s.steps();
    change(s, { visible: false });
    s.key('Backspace', { altKey: true });
    expect([s.steps(), s.message()]).toEqual([steps, HIDDEN]);
    change(s, { visible: true });
    s.app._state = { ...s.app._state, childMode: true };
    s.key('Backspace', { altKey: true });
    s.app._state = { ...s.app._state, childMode: false };
    const held = new KeyboardEvent('keydown', { key: 'Backspace', altKey: true, repeat: true, cancelable: true });
    s.app._onKeyDown(held);
    expect(held.defaultPrevented).toBe(true);
    expect(s.steps()).toBe(steps);
    s.fill(20, 20, 5, 5, RED);
    s.key('c', { ctrlKey: true });
    await s.canvas.paste();
    const pasted = s.steps();
    s.key('Backspace', { altKey: true });
    expect([s.steps(), s.canvas.isTransformActive()]).toEqual([pasted, true]);
  });

  it('puts lifted pixels down first, and fills where they went', async () => {
    const s = await setup();
    setGreen(s);
    s.fill(20, 20, 10, 10, RED);
    s.select(20, 20, 10, 10);
    s.drag(25, 25, 40, 0);
    s.key('Backspace', { altKey: true });
    expect(s.canvas.isTransformActive()).toBe(false);
    expect([s.at(22, 22), s.at(62, 22)]).toEqual([NONE, GREEN]);
  });
});

describe('Clear in a selection', () => {
  it('takes only the selected pixels, and says what it will', async () => {
    const s = await setup({ tool: 'pencil' });
    const toolbar = new AppToolbar() as any;
    Object.defineProperty(toolbar, '_ctx', { value: { get value() { return s.app._buildContextValue(); } } });
    expect(toolbar._clearLabel).toBe('Clear layer');
    s.fill(0, 0, W, H, BLUE);
    s.select(20, 20, 30, 30);
    expect(toolbar._clearLabel).toBe('Clear selected pixels');
    const steps = s.steps();
    s.app._buildContextValue().clearCanvas();
    expect([s.at(19, 30), s.at(20, 30), s.at(49, 49), s.at(50, 49)]).toEqual([BLUE, NONE, NONE, BLUE]);
    expect([s.steps(), s.bounds()]).toEqual([steps + 1, [20, 20, 30, 30]]);
    s.app._buildContextValue().clearCanvas();
    expect([s.steps(), s.message()]).toEqual([steps + 1, EMPTY]);
    change(s, { visible: false });
    s.app._buildContextValue().clearCanvas();
    expect([s.steps(), s.message()]).toEqual([steps + 1, HIDDEN]);
  });

  it('is the whole drawing in Child Mode, and the whole layer with nothing selected', async () => {
    for (const childMode of [false, true]) {
      const s = await setup({ tool: 'pencil' });
      s.fill(0, 0, W, H, BLUE);
      if (childMode) s.select(20, 20, 30, 30);
      s.app._state = { ...s.app._state, childMode };
      s.app._buildContextValue().clearCanvas(childMode);
      expect(s.at(5, 5)).not.toEqual(BLUE);
      expect(s.at(30, 30)).not.toEqual(BLUE);
    }
  });
});

describe('a stamp in a selection', () => {
  const stamp = (s: Editor, x: number, y: number, w = 20, h = 20, colour = GREEN) => {
    const image = new ImageData(w, h);
    for (let i = 0; i < image.data.length; i++) image.data[i] = colour[i % 4];
    s.c._startFloat(image, { x, y, w, h }, 'inserted', 'stay');
  };

  it('is cut off as it is shown, saved, exported and put down', async () => {
    for (const layer of [{}, { blendMode: 'multiply' }, { opacity: 0.5 }] as Partial<PixelLayer>[]) {
      const s = await setup({ tool: 'stamp', live: true });
      s.fill(0, 0, W, H, RED);
      change(s, layer);
      const mask = softOval();
      s.canvas.setSelection(mask);
      const was = data(s.layer().canvas).slice();
      stamp(s, 60, 30, 40, 30);
      s.c._composite(false);
      const merged = s.c._layerWithTransform(s.layer(), 'l1');
      const sampled = data(merged).slice(), stored = s.canvas.previewFloatCommit()!.imageData!.data;
      // One at half its opacity is merged with the stamp for the view, one with a blend mode for the stack's picture.
      const merge = layer.blendMode ? s.c._stackView._full.canvas : s.c._transformViewCanvas;
      const view = merge ? data(merge).slice() : null;
      s.key('Enter');
      const now = data(s.layer().canvas);
      const whole = was.slice();
      for (let y = 30; y < 60; y++) for (let x = 60; x < 100; x++) whole.set(GREEN, (y * W + x) * 4);
      expect(strays(was, now, whole, mask)).toBe(0);
      expect([off(sampled, now), off(stored, now)]).toEqual([0, 0]);
      expect(view === null).toBe(Object.keys(layer).length === 0);
      if (view) expect(off(view, now)).toBe(0);
      expect(s.canvas.selection).toBe(mask);
    }
  });

  it('shows what is cut off at a quarter of its strength, under its handles', async () => {
    const s = await setup({ tool: 'stamp', live: true });
    s.select(20, 20, 30, 30);
    stamp(s, 40, 25, 40, 20);
    const alpha = (x: number, y: number) => s.c.previewCanvas.getContext('2d').getImageData(x, y, 1, 1).data[3];
    // (The mock draws no handles.) What will land is on the page, not here.
    expect([alpha(45, 35), alpha(50, 35), alpha(70, 35), alpha(85, 35)]).toEqual([0, 64, 64, 0]);
    s.canvas.deselect();
    s.c._renderPreview();
    s.c._transformManager.renderPreview();
    expect(alpha(70, 35)).toBe(0);
    s.canvas.cancelTransform();
    expect(s.c._limitedViewCanvas).toBeNull();
  });

  it('is saved and put down whole once nothing is selected any more, though it hasn\'t moved', async () => {
    const s = await setup({ tool: 'stamp' });
    s.select(20, 20, 10, 10);
    s.c._captureBeforeDraw();
    stamp(s, 25, 25);
    await s.save();
    const limited = await s.reload();
    expect([limited.pixels() === s.pixels(), [...limited.layer().canvas.getContext('2d')!.getImageData(29, 29, 1, 1).data], [...limited.layer().canvas.getContext('2d')!.getImageData(30, 30, 1, 1).data]])
      .toEqual([false, GREEN, NONE]);
    const key = s.canvas.getFloatKey()!.key;
    s.key('d', { shiftKey: true });
    expect(s.canvas.isTransformActive()).toBe(true);
    expect(s.canvas.getFloatKey()!.key).not.toBe(key);
    await s.save();
    const whole = await s.reload();
    expect([...whole.layer().canvas.getContext('2d')!.getImageData(44, 44, 1, 1).data]).toEqual(GREEN);
    s.key('Enter');
    expect(s.pixels()).toBe(whole.pixels());
  });

  it('says so for as long as it stands outside, and leaves no step there', async () => {
    const s = await setup({ tool: 'stamp' });
    s.select(20, 20, 10, 10);
    const steps = s.steps();
    stamp(s, 60, 30);
    expect(s.c._unplaced).toBe('stamp');
    expect(s.c._selectionTool.status).toBe('This stamp is outside the selection');
    s.drag(70, 40, -35, -10);
    expect(s.c._unplaced).toBeNull();
    expect(s.c._selectionTool.status).toBe('');
    s.drag(35, 30, 35, 10);
    expect(s.c._unplaced).toBe('stamp');
    s.key('Enter');
    expect([s.c._unplaced, s.message(), s.steps()]).toEqual([null, ONLY, steps]);
  });

  it('isn\'t how pasted and lifted pixels go: those land where they are put', async () => {
    const s = await setup();
    s.fill(20, 20, 10, 10, RED);
    s.select(20, 20, 10, 10);
    s.drag(25, 25, 40, 20);
    expect(s.c._floatLimit).toBeNull();
    s.key('Enter');
    expect(s.at(62, 42)).toEqual(RED);
  });
});

describe('the stamp at the pointer', () => {
  const stamp = (s: Editor) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 20;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ff0000';
    ctx.fillRect(0, 0, 20, 20);
    s.app._state = { ...s.app._state, stampImage: Object.assign(canvas, { naturalWidth: 20, naturalHeight: 20 }), stampSize: 20 };
    s.c._onPointerEnter({ clientX: 40, clientY: 40 });
    return (x: number, y: number) => data(s.c.previewCanvas)[(y * W + x) * 4 + 3] / 255;
  };

  it('shows what the selection will cut off at a quarter, and lets go of what that takes as the pointer goes', async () => {
    const s = await setup({ tool: 'stamp', live: true });
    s.select(0, 0, 40, H);
    const alpha = stamp(s);
    expect(alpha(35, 40)).toBeCloseTo(0.55, 1);
    expect(alpha(45, 40)).toBeCloseTo(0.55 / 4, 1);
    expect(alpha(55, 40)).toBe(0);
    const { _limitedViewCanvas: scratch } = s.c;
    s.c._renderPreview();
    // (A hover makes no new one.)
    expect(s.c._limitedViewCanvas).toBe(scratch);
    s.c._onPointerLeave({ pointerId: 9 });
    expect([s.c._limitedViewCanvas, alpha(35, 40)]).toEqual([null, 0]);
  });

  it('is drawn as ever without one', async () => {
    const s = await setup({ tool: 'stamp', live: true }), alpha = stamp(s);
    expect([35, 45].map(x => +alpha(x, 40).toFixed(1))).toEqual([0.5, 0.5]);
    expect(s.c._limitedViewCanvas).toBeNull();
  });
});

describe('what is said', () => {
  it('goes as Undo or Redo makes it untrue', async () => {
    const s = await setup({ tool: 'pencil' });
    s.app._buildContextValue().setLayerVisibility('l1', false);
    for (const step of ['undo', 'redo'] as const) {
      s.canvas.say(HIDDEN);
      expect(s.message()).toBe(HIDDEN);
      s.canvas[step]();
      expect([step, s.message(), s.status()]).toEqual([step, null, '']);
    }
  });

  it('is nothing of the selection in Child Mode', async () => {
    const s = await setup();
    const told = () => {
      const div = document.createElement('div');
      render(s.c.render(), div, { host: s.canvas });
      return [...div.querySelectorAll('.visually-hidden[role=status]')].at(-1)!.textContent;
    };
    s.select(20, 20, 40, 40);
    expect(told()).toBe('Selected 40 by 40 pixels');
    s.app._state = { ...s.app._state, childMode: true };
    expect(told()).toBe('');
    s.canvas.undo();
    expect(told()).toBe('');
    s.canvas.say('There isn\u2019t enough memory for this');
    expect(told()).toBe('There isn\u2019t enough memory for this');
  });
});
