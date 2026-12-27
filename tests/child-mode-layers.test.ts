import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppToolbar } from '../src/components/app-toolbar.ts';
import '../src/components/app-toolbar.ts';
import { Mask } from '../src/engine/mask.ts';
import { NO_SYMMETRY } from '../src/engine/symmetry.ts';
import type { Layer, PixelLayer, ToolType } from '../src/types.ts';
import { installStreams, makeLayer } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { apart, drawing, H, picture, stackEditor, stackNames, stackText, W, type StackEditor } from './stack-editor.ts';
import { press } from './selection-editor.ts';

// What a child paints has to show: a press, the bucket, the eraser, a paste
// and the rest go to the layer that was active only where paint shows by
// itself, else to the topmost if it does there, else to one added on top.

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

const mask = () => ({ mask: Mask.rect(W, H, { x: 0, y: 0, w: 1, h: 1 }), outside: 255 as const, enabled: true, linked: true });
type Options = Parameters<typeof stackEditor>[1];

async function child(text: string, { tool = 'pencil', ...options }: Options = {}) {
  const s = await stackEditor(text, { ...options });
  s.ctx().setChildMode(true);
  s.tool(tool);
  return s;
}
const steps = (s: StackEditor) => s.canvas.getHistory().map(e => e.type).join();
const layerOf = (s: StackEditor, id: string) => s.app._state.layers.find((l: Layer) => l.id === id) as PixelLayer;
const read = (layer: PixelLayer, x: number, y: number) => [...layer.canvas.getContext('2d')!.getImageData(x, y, 1, 1).data];
const undoRedo = (s: StackEditor) => [s.app._canUndo, s.app._canRedo];

describe('a press with a painting tool', () => {
  it.each<[string, string, Options, string]>([
    ['the layer that is active, though others lie above it', 'a b', { active: 'a' }, 'a b (a)'],
    ['one in a group that hides nothing', 'a g[b] c', { active: 'b' }, 'a g[b] c (b)'],
    ['the topmost, with a group active', 'g[a] c', { active: 'g' }, 'g[a] c (c)'],
    ['the topmost, with a hidden layer active', 'a b', { active: 'a', change: { a: { visible: false } } }, 'a b (b)'],
    ['the topmost, with one in a hidden group active', 'g[a] b', { active: 'a', change: { g: { visible: false } } }, 'g[a] b (b)'],
    ['one added on top, with a clipped layer active', 'a+b', { active: 'b' }, 'a+b Layer 2 (Layer 2)'],
    ['one added on top, with a group active that is the topmost', 'a g[b]', { active: 'g' }, 'a g[b] Layer 2 (Layer 2)'],
    ['one added on top, with a masked layer active', 'a b', { active: 'b', change: { b: { mask: mask() } } }, 'a b Layer 2 (Layer 2)'],
    ['one added on top, with an adjustment active', 'a adj', { active: 'adj' }, 'a adj Layer 2 (Layer 2)'],
    ['one added on top, with a layer active that a Blur sees', 'a+blur', { active: 'a' }, 'a+blur Layer 2 (Layer 2)'],
    ['one added on top, with a filter for everything below', 'a b cells', { active: 'a' }, 'a b cells Layer 2 (Layer 2)'],
    ['one added on top, where the topmost is locked', 'a b', { active: 'a', change: { a: { visible: false }, b: { alphaLocked: true } } }, 'a b Layer 2 (Layer 2)'],
  ])('paints on %s', async (_, text, options, expected) => {
    const s = await child(text, options), before = drawing(s);
    // Going in records nothing, whatever is active.
    expect([s.steps(), s.text()]).toEqual([0, `${text} (${options!.active})`]);
    const box = press(s, [30, 60], [80, 60]);
    s.send('Up', 80, 60);
    expect(stackNames(s)).toBe(expected);
    const added = s.app._state.layers.length > before.layers.length;
    expect(steps(s)).toBe(added ? 'add-layer,patch' : 'patch');
    expect(s.at(box.x, box.y)[3]).toBeGreaterThan(100);

    // One press of Undo takes back what shows, and one of Redo brings it back.
    const after = drawing(s);
    s.ctx().undo();
    expect(s.at(box.x, box.y)).toEqual(added ? [0, 0, 0, 0] : expect.anything());
    expect(undoRedo(s)).toEqual([false, true]);
    s.ctx().redo();
    expect(drawing(s)).toEqual(after);
    expect(undoRedo(s)).toEqual([true, false]);
  });

  it('goes on on the layer it added, and Undo past it to what was done before', async () => {
    const s = await stackEditor('a g[b]', { active: 'a', tool: 'pencil' });
    s.fill(0, 0, 4, 4, [1, 2, 3, 255]);
    s.ctx().setActiveLayer('g');
    s.ctx().setChildMode(true);
    const before = drawing(s);
    for (const y of [50, 70]) {
      press(s, [30, y], [80, y]);
      s.send('Up', 80, y);
    }
    expect(steps(s)).toBe('patch,add-layer,patch,patch');
    const after = drawing(s);
    s.ctx().undo();
    s.ctx().undo();
    expect(s.canvas.getHistoryIndex()).toBe(1);
    // The empty layer is no step here: this takes back the paint below it, and goes past the layer.
    s.ctx().undo();
    expect([s.canvas.getHistoryIndex(), ...undoRedo(s)]).toEqual([-1, false, true]);
    expect(read(layerOf(s, 'a'), 0, 0)).toEqual([0, 0, 0, 0]);
    s.ctx().redo();
    expect(drawing(s).layers.slice(0, 3)).toEqual(before.layers);
    s.ctx().redo();
    s.ctx().redo();
    // (Which one is active is found anew by the next press.)
    expect(drawing(s).layers).toEqual(after.layers);
    expect(undoRedo(s)).toEqual([true, false]);
  });

  it('has Undo and Redo change the picture each time, going past what a parent only arranged', async () => {
    const s = await stackEditor('a b c', { active: 'b' });
    s.fill(0, 0, 4, 4, [1, 2, 3, 255]);
    const ctx = () => s.ctx();
    ctx().setLayerAlphaLocked('b', true);
    ctx().layerCommand('group', ['b', 'c']);
    const group = s.app._state.activeLayerId;
    ctx().layerCommand('add-mask', [group]);
    ctx().layerCommand('link-mask', [group]);
    ctx().addAdjustment('levels');
    ctx().renameLayer('a', 'Paper');
    expect(steps(s)).toBe('patch,alpha-lock,stack,mask,props,stack,rename');
    ctx().setChildMode(true);
    const all = drawing(s), looked = picture(s);
    expect(undoRedo(s)).toEqual([true, false]);
    ctx().undo();
    expect([s.canvas.getHistoryIndex(), ...undoRedo(s)]).toEqual([-1, false, true]);
    expect(apart(picture(s), looked)).toBeGreaterThan(0);
    ctx().redo();
    expect(drawing(s).layers).toEqual(all.layers);
    expect(undoRedo(s)).toEqual([true, false]);
    // What does change it is a step.
    ctx().setChildMode(false);
    const changes: [string, () => void][] = [
      ['props', () => ctx().layerCommand('clip', ['c'])],
      ['mask', () => ctx().layerCommand('add-hiding-mask', ['b'])],
      ['props', () => ctx().layerCommand('toggle-mask', ['b'])],
      ['mask', () => ctx().layerCommand('invert-mask', [group])],
      ['stack', () => ctx().layerCommand('ungroup', [group])],
      ['stack', () => ctx().addAdjustment('invert')],
      ['stack', () => ctx().addAdjustment('threshold')],
      // A filter: for the layer it is added on, then for all below, and worked into the one it is on again.
      ['stack', () => { ctx().setActiveLayer('c'); ctx().addAdjustment('noise'); }],
      ['props', () => ctx().layerCommand('clip')],
      ['props', () => ctx().layerCommand('clip')],
      ['stack', () => ctx().layerCommand('apply-filter')],
    ];
    for (const [type, change] of changes) {
      const at = s.canvas.getHistoryIndex();
      change();
      expect([s.canvas.getHistoryIndex(), s.canvas.getHistory().at(-1)!.type]).toEqual([at + 1, type]);
      ctx().setChildMode(true);
      ctx().undo();
      expect(s.canvas.getHistoryIndex()).toBe(at);
      ctx().redo();
      expect(s.canvas.getHistoryIndex()).toBe(at + 1);
      ctx().setChildMode(false);
    }
  });

  it('has a layer to paint on after Undo and after a reload, whatever those made active', async () => {
    const s = await child('a g[b]', { active: 'g' });
    press(s, [30, 60], [80, 60]);
    s.send('Up', 80, 60);
    s.ctx().undo();
    s.ctx().undo();
    press(s, [30, 40], [80, 40]);
    s.send('Up', 80, 40);
    expect(stackNames(s)).toMatch(/^a g\[b\] Layer 2 \(Layer 2\)$/);
    await s.save();
    const next = await s.reload();
    expect(drawing(next)).toEqual(drawing(s));
    next.app._buildContextValue().setChildMode(false);
    next.canvas.undo();
    next.canvas.undo();
    expect(stackText(next)).toBe('a g[b] (g)');
  });

  it('takes no layer for a pinch, whose first finger decides nothing yet', async () => {
    const s = await child('a g[b]', { active: 'g' }), before = drawing(s);
    s.send('Down', 30, 60, { type: 'touch' });
    s.send('Down', 80, 60, { id: 2, type: 'touch' });
    s.send('Move', 90, 60, { id: 2, type: 'touch' });
    s.send('Up', 90, 60, { id: 2, type: 'touch' });
    s.send('Up', 30, 60, { type: 'touch' });
    expect(drawing(s)).toEqual(before);
    expect(steps(s)).toBe('');
  });

  it.each<[ToolType]>([['pencil'], ['rectangle']])('takes the layer away again that came with a drag of the %s, if that turns into a pinch', async tool => {
    const s = await child('a g[b]', { active: 'g', tool }), before = drawing(s);
    s.send('Down', 30, 60, { type: 'touch' });
    s.send('Move', 50, 60, { type: 'touch' });
    expect(stackNames(s)).toBe('a g[b] Layer 2 (Layer 2)');
    s.send('Down', 80, 60, { id: 2, type: 'touch' });
    s.send('Move', 90, 60, { id: 2, type: 'touch' });
    s.send('Up', 90, 60, { id: 2, type: 'touch' });
    s.send('Up', 50, 60, { type: 'touch' });
    expect(drawing(s)).toEqual(before);
    expect([steps(s), s.canvas.getHistoryIndex()]).toEqual(['', -1]);
    // One that came with a drag that was let go of stays, and leaving goes back to what was active.
    s.drag(30, 60, 30, 0, { type: 'touch' });
    s.send('Down', 30, 70, { type: 'touch' });
    s.send('Move', 50, 70, { type: 'touch' });
    s.send('Down', 80, 60, { id: 2, type: 'touch' });
    s.send('Up', 80, 60, { id: 2, type: 'touch' });
    s.send('Up', 50, 70, { type: 'touch' });
    // (What it painted is only seen in a browser.)
    expect(steps(s)).toBe('add-layer');
    s.ctx().setChildMode(false);
    expect(s.app._state.activeLayerId).toBe('g');
  });

  it('is played back from its start once the finger moves or lifts', async () => {
    const s = await child('a g[b]', { active: 'g' });
    s.send('Down', 30, 60, { type: 'touch' });
    expect(s.steps()).toBe(0);
    s.send('Move', 31, 60, { type: 'touch' });
    expect(s.text()).toBe('a g[b] (g)');
    s.send('Move', 60, 60, { type: 'touch' });
    expect(stackNames(s)).toBe('a g[b] Layer 2 (Layer 2)');
    expect(s.c._engine.getDirtyBounds().x).toBeLessThanOrEqual(30);
    s.send('Up', 60, 60, { type: 'touch' });

    const dot = await child('a g[b]', { active: 'g', tool: 'rectangle' });
    dot.send('Down', 30, 60, { type: 'touch' });
    dot.send('Up', 30, 60, { type: 'touch' });
    expect(stackNames(dot)).toBe('a g[b] Layer 2 (Layer 2)');
  });

  it('that is called off leaves nothing', async () => {
    const s = await child('a g[b]', { active: 'g' }), before = drawing(s);
    s.send('Down', 30, 60, { type: 'touch' });
    s.send('Cancel', 30, 60, { type: 'touch' });
    s.send('Move', 90, 60, { type: 'touch' });
    expect(drawing(s)).toEqual(before);
    expect(s.canvas.isGestureActive()).toBe(false);
  });
});

describe('leaving Child Mode', () => {
  it('has the layer active that was, if it is still there', async () => {
    const s = await child('a g[b]', { active: 'g' });
    s.drag(30, 60, 40, 0);
    s.ctx().setChildMode(false);
    expect(stackNames(s)).toBe('a g[b] Layer 2 (g)');

    const cleared = await child('a g[b]', { active: 'g' });
    cleared.drag(30, 60, 40, 0);
    cleared.ctx().clearCanvas(true);
    cleared.ctx().setChildMode(false);
    expect(cleared.app._state.layers).toHaveLength(1);
    expect(cleared.app._state.activeLayerId).toBe(cleared.app._state.layers[0].id);
  });

  it('has it active after a reload too, and once left no longer knows of it', async () => {
    const s = await child('a g[b]', { active: 'g' });
    s.drag(30, 60, 40, 0);
    await s.save();
    const next = await s.reload();
    expect(stackNames(next)).toBe('a g[b] Layer 2 (Layer 2)');
    next.app._buildContextValue().setChildMode(false);
    expect(next.app._state.activeLayerId).toBe('g');
    next.app._state = { ...next.app._state, activeLayerId: 'a' };
    next.app._buildContextValue().setChildMode(true);
    next.app._buildContextValue().setChildMode(false);
    expect(next.app._state.activeLayerId).toBe('a');
  });

  it('has symmetry as it was set up before, after a reload too, but none that a record hasn\u2019t got', async () => {
    const s = await stackEditor('a'), set = { ...NO_SYMMETRY, mode: 'kaleidoscope', slices: 8, angle: 15, centre: { x: 30, y: 40 } } as const, plain = { ...NO_SYMMETRY, mode: 'horizontal' };
    s.ctx().setSymmetry(set);
    s.ctx().setChildMode(true);
    await s.save();
    expect((await s.state()).symmetryBeforeChild).toEqual(set);
    const next = await s.reload(), ctx = () => next.app._buildContextValue();
    expect(next.app._state.symmetry).toEqual(plain);
    ctx().setChildMode(false);
    expect(next.app._state.symmetry).toEqual(set);
    // Outside Child Mode there is none, nor in what an older build has stored since, or somebody damaged.
    await next.save();
    expect(await s.state()).not.toHaveProperty('symmetryBeforeChild');
    ctx().setChildMode(true);
    await next.save();
    for (const [record, after] of [[undefined, plain], [{ mode: 'spiral', slices: 'many' }, NO_SYMMETRY]] as const) {
      await s.backend.state.save({ ...await s.state(), symmetryBeforeChild: record });
      const other = await s.reload();
      other.app._buildContextValue().setChildMode(false);
      expect(other.app._state.symmetry).toEqual(after);
    }
  });

  it('keeps the active one where a child painted on that', async () => {
    const s = await child('a b', { active: 'a' });
    s.drag(30, 60, 40, 0);
    s.ctx().setChildMode(false);
    expect(s.text()).toBe('a b (a)');
  });
});

/** An outline of a square, 20 to 60 each way, on a clear layer. */
function outline(id: string) {
  const layer = makeLayer(W, H, { id, name: id }), ctx = layer.canvas.getContext('2d')!;
  ctx.fillStyle = '#000000';
  ctx.fillRect(20, 20, 40, 40);
  ctx.clearRect(22, 22, 36, 36);
  return layer;
}
/** How much of a layer is painted red, in pixels, and whether all of it is inside the outline. */
function red(layer: PixelLayer) {
  const { data } = layer.canvas.getContext('2d')!.getImageData(0, 0, W, H);
  let count = 0, inside = true;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] < 200 || data[i + 1] > 60 || data[i + 3] < 200) continue;
    count++;
    const x = i / 4 % W, y = Math.floor(i / 4 / W);
    inside &&= x >= 20 && x < 60 && y >= 20 && y < 60;
  }
  return { count, inside };
}

describe('the bucket', () => {
  const INSIDE = 36 * 36;
  async function bucket(text: string, active: string, at: string, change: Record<string, Partial<Layer>> = {}, x = 40) {
    const s = await child(text, { active, tool: 'fill', change });
    const layers = s.app._state.layers.map((l: Layer) => (
      l.kind ? l : { ...(l.id === at ? outline(l.id) : makeLayer(W, H, { id: l.id, name: l.id })), ...change[l.id], parent: l.parent, clipped: l.clipped }));
    s.app._state = { ...s.app._state, layers, strokeColor: '#ff0000' };
    return { ...s, tap: () => {
      s.click(x, 40);
      s.canvas.finishPendingFill();
      return red(s.layer());
    } };
  }

  it.each<[string, string, string, string]>([
    ['a layer below', 'a b', 'b', 'a'],
    ['a layer above', 'a b', 'a', 'b'],
    ['a layer in a group', 'g[a] b', 'b', 'a'],
  ])('fills an outline that is on %s', async (_, text, active, at) => {
    const s = await bucket(text, active, at), { count, inside } = s.tap();
    expect(inside).toBe(true);
    // Up to the outline and a little under its edge, which is smooth.
    expect(count).toBeGreaterThanOrEqual(INSIDE);
    expect(s.layer().id).toBe(active);
    // The outline itself is as it was.
    expect(red(layerOf(s, at)).count).toBe(0);
  });

  it('fills it on the layer added for that, and there again', async () => {
    const s = await bucket('a g[b]', 'g', 'b');
    expect(s.tap()).toMatchObject({ inside: true });
    expect(stackNames(s)).toBe('a g[b] Layer 2 (Layer 2)');
    expect(steps(s)).toBe('add-layer,patch');
    // What it filled is looked for on the layer itself, where that is opaque.
    s.app._state = { ...s.app._state, strokeColor: '#0000ff' };
    s.click(40, 40);
    s.canvas.finishPendingFill();
    expect(red(s.layer()).count).toBe(0);
    expect(s.at(40, 40)).toEqual([0, 0, 255, 255]);
    expect(s.at(5, 5)).toEqual([0, 0, 0, 0]);
  });

  it('fills both sides with the butterfly on', async () => {
    const s = await bucket('a b', 'b', 'a');
    // The same outline on the other half.
    const ctx = layerOf(s, 'a').canvas.getContext('2d')!;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#000000';
    for (const x of [10, W - 40]) {
      ctx.fillRect(x, 20, 30, 40);
      ctx.clearRect(x + 2, 22, 26, 36);
    }
    s.ctx().toggleSymmetry();
    s.click(25, 40);
    s.canvas.finishPendingFill();
    expect([s.at(25, 40), s.at(W - 25, 40)]).toEqual([[255, 0, 0, 255], [255, 0, 0, 255]]);
    expect([s.at(60, 40), s.at(5, 5)]).toEqual([[0, 0, 0, 0], [0, 0, 0, 0]]);
  });

  it('looks at the layer alone in a drawing of one, and outside Child Mode', async () => {
    const one = await bucket('a', 'a', 'a'), other = await bucket('a', 'a', 'a');
    other.ctx().setChildMode(false);
    other.tool('fill');
    const looks = vi.spyOn(one.canvas, 'renderFlattened');
    one.tap();
    other.tap();
    expect(looks).not.toHaveBeenCalled();
    expect(drawing(one).layers).toEqual(drawing(other).layers);

    // An empty layer over an outline: all of it, as the layer alone says.
    const adult = await bucket('a b', 'b', 'a');
    adult.ctx().setChildMode(false);
    adult.tool('fill');
    expect(adult.tap().count).toBe(W * H);
  });
});

describe('the eraser', () => {
  const button = async (s: StackEditor) => {
    const toolbar = document.createElement('app-toolbar') as AppToolbar;
    Object.defineProperty(toolbar, '_ctx', { value: { value: { ...s.ctx(), isMobile: true } } });
    document.body.append(toolbar);
    await toolbar.updateComplete;
    const eraser = [...toolbar.shadowRoot!.querySelectorAll('button')].find(b => /eraser/i.test(b.getAttribute('aria-label') ?? b.title))!;
    toolbar.remove();
    return eraser;
  };

  it('is off with nothing painted yet, and rubs out what was', async () => {
    const s = await child('a g[b]', { active: 'g' }), before = drawing(s);
    expect((await button(s)).disabled).toBe(true);
    s.tool('eraser');
    s.app.willUpdate();
    expect(s.app._state.activeTool).toBe('pencil');
    const box = press(s, [30, 60], [80, 60]);
    s.send('Up', 80, 60);
    expect((await button(s)).disabled).toBe(false);
    s.tool('eraser');
    s.app.willUpdate();
    expect(s.app._state.activeTool).toBe('eraser');
    press(s, [30, 60], [80, 60]);
    s.send('Up', 80, 60);
    expect(s.at(box.x + 5, box.y + 1)[3]).toBeLessThan(100);
    expect(drawing(s).layers.slice(0, 3)).toEqual(before.layers);
    // Hidden, as a host might, there is nothing to rub out.
    s.ctx().clearCanvas(true);
    s.canvas.undo();
    expect((await button(s)).disabled).toBe(false);
    s.ctx().setLayerVisibility(s.layer().id, false);
    s.app.willUpdate();
    expect((await button(s)).disabled).toBe(true);
    expect(s.app._state.activeTool).toBe('pencil');
  });

  it('is put down on coming in where it has nothing to take', async () => {
    const s = await stackEditor('a g[b]', { active: 'g', tool: 'eraser' });
    s.ctx().setChildMode(true);
    s.app.willUpdate();
    expect(s.app._state.activeTool).toBe('pencil');
  });

  it('has nothing to take from a layer that a filter spreads, but from what was painted over that', async () => {
    const s = await child('a+blur', { active: 'a' }), before = drawing(s);
    expect((await button(s)).disabled).toBe(true);
    press(s, [30, 60], [80, 60]);
    s.send('Up', 80, 60);
    expect((await button(s)).disabled).toBe(false);
    s.tool('eraser');
    press(s, [30, 60], [80, 60]);
    s.send('Up', 80, 60);
    expect(drawing(s).layers.slice(0, 2)).toEqual(before.layers);
  });

  it('works in the topmost where the active one doesn\'t show', async () => {
    const s = await child('g[a] b', { active: 'g', tool: 'eraser' }), before = drawing(s);
    press(s, [30, 30], [60, 30]);
    s.send('Up', 60, 30);
    expect(s.text()).toBe('g[a] b (b)');
    expect(drawing(s).layers[0]).toEqual(before.layers[0]);
    expect(steps(s)).toBe('patch');
  });
});

describe('the other things that go to the active layer', () => {
  const CASES: [string, string, Options, string, boolean][] = [
    // What is active, where a paste goes, and whether there is a layer to move.
    ['a group', 'a g[b]', { active: 'g' }, 'a g[b] Pasted Image (Pasted Image)', false],
    ['a hidden layer', 'a b', { active: 'a', change: { a: { visible: false } } }, 'a b (b)', true],
    ['a masked layer', 'a b', { active: 'b', change: { b: { mask: mask() } } }, 'a b Pasted Image (Pasted Image)', false],
    ['a plain layer', 'a b', { active: 'a' }, 'a b (a)', true],
  ];

  it.each(CASES)('with %s active: a paste', async (_, text, options, expected) => {
    const s = await stackEditor(text, options);
    s.ctx().setActiveLayer('a');
    if (s.app._state.layers[0].visible) {
      s.select(10, 10, 20, 20);
      s.canvas.copySelection();
      s.canvas.deselect();
    } else {
      s.c._clipboard = new ImageData(20, 20);
      s.c._clipboard.data.fill(200);
      s.c._clipboardOrigin = { x: 10, y: 10 };
    }
    s.ctx().setActiveLayer(options!.active!);
    s.ctx().setChildMode(true);
    const before = drawing(s), count = s.steps();
    s.canvas.pasteSelection();
    expect(s.canvas.isTransformActive()).toBe(true);
    // Which of them it is on is only told by name for a layer made for it.
    expect(stackNames(s).replace(/Layer \d+/g, 'Pasted Image')).toBe(expected);
    s.key('Escape');
    expect(drawing(s).layers).toEqual(before.layers);
    expect(s.steps()).toBe(count);
  });

  it.each(CASES)('with %s active: an image dropped here comes on top of everything', async (_, text, options) => {
    const s = await child(text, options), before = drawing(s);
    const image = Object.assign(document.createElement('canvas'), { width: 10, height: 10, naturalWidth: 10, naturalHeight: 10 });
    image.getContext('2d')!.fillRect(0, 0, 10, 10);
    Object.defineProperty(s.canvas, 'updateComplete', { value: Promise.resolve(true) });
    await s.c._handleExternalImage(image, 'Pasted Image');
    expect(s.app._state.layers.at(-1).id).toBe(s.app._state.activeLayerId);
    expect(stackNames(s)).toBe(`${text} Pasted Image (Pasted Image)`);
    s.canvas.commitTransform();
    s.ctx().setChildMode(false);
    expect(drawing(s).layers.slice(0, -1)).toEqual(before.layers);
  });

  it.each(CASES)('with %s active: Ctrl/Cmd+T and the Move tool', async (_, text, options, __, moves) => {
    const s = await child(text, options), before = drawing(s), top = s.app._state.layers.at(-1) as Layer;
    s.canvas.enterTransformMode();
    expect(s.canvas.isTransformActive()).toBe(moves);
    s.canvas.cancelTransform();
    s.tool('move' as ToolType);
    s.drag(40, 40, 10, 5);
    if (!moves) {
      expect(drawing(s)).toEqual(before);
      expect(s.steps()).toBe(0);
      return;
    }
    expect(steps(s)).toBe('patch');
    expect(s.app._state.activeLayerId).toBe(options!.change ? top.id : options!.active);
  });
});
