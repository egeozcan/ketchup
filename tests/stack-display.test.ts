import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Mask } from '../src/engine/mask.ts';
import { stackTree } from '../src/engine/layer-tree.ts';
import { renderStack, type StackSource } from '../src/engine/stack-renderer.ts';
import { liveSource } from '../src/engine/stack-source.ts';
import { flattenedPixels } from '../src/tools/wand.ts';
import { isPixelLayer, type Layer, type LayerMask, type PixelLayer } from '../src/types.ts';
import { installStreams, makeAdjustment, makeCanvas, makeGroup, makeLayer } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { H, press, selectionEditor, W, type SelectionEditor as Editor } from './selection-editor.ts';

// A drawing whose layers take more than being laid one on the other, on the
// screen and wherever else it is looked at, with the real app and canvas on
// contexts that keep their pixels.

vi.mock('../src/engine/stack-renderer.ts', async original => {
  const real = await original<typeof import('../src/engine/stack-renderer.ts')>();
  return { ...real, renderStack: vi.fn(real.renderStack) };
});

const RED = [200, 40, 20, 255], BLUE = [20, 60, 220, 160], GREEN = [40, 180, 90, 255];
const data = (canvas: HTMLCanvasElement) => canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data.slice();
const off = (a: Uint8ClampedArray, b: Uint8ClampedArray) => a.reduce((most, v, i) => Math.max(most, Math.abs(v - b[i])), a.length === b.length ? 0 : 255);
/** How many pixels have been made of any picture since this was asked last. */
const made = () => {
  const n = vi.mocked(renderStack).mock.calls.reduce((sum, [, , { w, h }]) => sum + w * h, 0);
  vi.mocked(renderStack).mockClear();
  return n;
};

/** What the display should show of these layers as they are, made anew. (There is no checkerboard here.) */
function picture(layers: readonly Layer[], w = W, h = H) {
  const canvas = makeCanvas(w, h), ctx = canvas.getContext('2d')!, stack = makeCanvas(w, h);
  const calls = vi.mocked(renderStack).mock.calls.length;
  renderStack(stack.getContext('2d')!, stackTree(layers), { x: 0, y: 0, w, h }, liveSource(w, h, null, layers));
  vi.mocked(renderStack).mock.calls.splice(calls);
  ctx.fillStyle = '#3a3a3a';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(stack, 0, 0);
  return data(canvas);
}

/** Three layers, of which the middle one is active and in Multiply. */
async function setup(tool: Parameters<typeof selectionEditor>[0] = {}, second: Partial<PixelLayer> = { blendMode: 'multiply' }) {
  const s = await selectionEditor({ layers: 3, live: true, tool: 'pencil', ...tool });
  const paint = (i: number, x: number, y: number, w: number, h: number, colour: number[]) => {
    const image = new ImageData(w, h);
    for (let p = 0; p < image.data.length; p++) image.data[p] = colour[p % 4];
    s.app._state.layers[i].canvas.getContext('2d')!.putImageData(image, x, y);
  };
  paint(0, 0, 0, W, H, [230, 200, 120, 255]);
  paint(1, 10, 10, 60, 50, RED);
  paint(2, 40, 30, 70, 50, BLUE);
  s.app._state = { ...s.app._state, layers: s.app._state.layers.map((l: Layer, i: number) => (i === 1 ? { ...l, ...second } : l)), activeLayerId: 'l2', strokeColor: '#20a060' };
  s.canvas.composite();
  made();
  const ctx = () => s.app._buildContextValue();
  return { ...s, ctx, paint, shown: () => data(s.c.mainCanvas), now: () => picture(s.app._state.layers) };
}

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

describe('undo and redo', () => {
  type Setup = Awaited<ReturnType<typeof setup>>;
  const steps: [string, (s: Setup) => void, ((s: Setup) => void)?][] = [
    ['visibility', s => s.ctx().setLayerVisibility('l1', false)],
    ['the visibility of the layer with the mode, after which the drawing is a plain one', s => s.ctx().setLayerVisibility('l2', false)],
    ['a blend mode', s => s.ctx().setLayerBlendMode('l3', 'hue')],
    ['the only blend mode', s => s.ctx().setLayerBlendMode('l2', 'normal')],
    ['opacity', s => {
      s.ctx().setLayerOpacity('l3', 0.4, true);
      s.canvas.pushLayerOperation({ type: 'opacity', layerId: 'l3', before: 1, after: 0.4 });
    }],
    ['a layer added', s => s.ctx().addLayer('new')],
    ['a layer deleted', s => s.ctx().layerCommand('delete')],
    ['the order', s => s.ctx().moveLayers(['l2'], { parent: null, above: 'l3' })],
    ['a merge', s => s.ctx().layerCommand('merge')],
    ['painting', s => { s.fill(5, 5, 40, 40, GREEN); }],
    ['clipping the active layer', s => s.ctx().layerCommand('clip')],
    ['clipping a layer with some clipped to it', s => s.ctx().layerCommand('clip'), s => s.ctx().layerCommand('clip', ['l3'])],
    ['releasing a layer', s => s.ctx().layerCommand('clip'), s => s.ctx().layerCommand('clip')],
    ['grouping, isolated by what is clipped', s => s.ctx().layerCommand('group'), s => s.ctx().layerCommand('clip', ['l3'])],
    ['ungrouping what was isolated', s => s.ctx().layerCommand('ungroup'), s => {
      s.ctx().layerCommand('group', ['l2', 'l3']);
      s.ctx().setLayerBlendMode(s.app._state.activeLayerId, 'normal');
    }],
    ['a layer put into a group', s => s.ctx().moveLayers(['l3'], { parent: s.app._state.activeLayerId, above: null }), s => {
      s.ctx().layerCommand('group');
      s.ctx().setLayerBlendMode(s.app._state.activeLayerId, 'normal');
    }],
    ['a group deleted', s => s.ctx().layerCommand('delete'), s => s.ctx().layerCommand('group')],
    ['a group duplicated', s => s.ctx().layerCommand('duplicate'), s => s.ctx().layerCommand('group')],
    ['a merge with what is clipped', s => s.ctx().layerCommand('merge'), s => s.ctx().layerCommand('clip', ['l3'])],
    ['a merge of a group', s => s.ctx().layerCommand('merge'), s => s.ctx().layerCommand('group', ['l2', 'l3'])],
    ['a merge of all', s => s.ctx().layerCommand('merge-visible')],
  ];

  /** Has the canvas know of the app's state only what it is given, as on a page. Returns what an update of the app does. */
  const byContext = ({ app, c }: Setup) => {
    const update = () => app._provider.setValue(app._buildContextValue());
    update();
    Object.defineProperty(c._ctx, 'value', { get: () => app._provider.value });
    return update;
  };

  it.each(steps)('of %s show the right picture in that very turn, and make it once', async (_, change, prepare) => {
    const s = await setup(), update = byContext(s);
    if (prepare) {
      prepare(s);
      update();
      s.canvas.composite();
    }
    const before = s.now();
    expect(off(s.shown(), before)).toBe(0);
    change(s);
    update();
    s.canvas.composite();
    const after = s.now();
    expect(off(s.shown(), after)).toBe(0);
    for (const [step, expected] of [['undo', before], ['redo', after], ['undo', before]] as const) {
      made();
      s.canvas[step]();
      expect(made()).toBeLessThanOrEqual(W * H);
      expect(off(s.shown(), expected)).toBe(0);
      expect(off(s.now(), expected)).toBe(0);
    }
  });

  it('of a turned image never draw it with layers or a size that aren\'t its own', async () => {
    const s = await setup(), sizes = new Set<string>();
    const draw = vi.mocked(renderStack), real = draw.getMockImplementation()!;
    draw.mockImplementation((ctx, items, rect, source: StackSource, base) => {
      const { canvas } = items[0].layer as PixelLayer;
      sizes.add([source.width, source.height, canvas.width, canvas.height].join());
      real(ctx, items, rect, source, base);
    });
    const update = byContext(s);
    s.ctx().imageCommand('rotate-right');
    update();
    s.canvas.composite();
    s.canvas.undo();
    s.canvas.redo();
    s.canvas.undo();
    expect([...sizes].sort()).toEqual([`${H},${W},${H},${W}`, `${W},${H},${W},${H}`].sort());
    expect(off(s.shown(), s.now())).toBe(0);
  });
});

describe('a gesture on a layer in the picture', () => {
  const rows: [string, Partial<PixelLayer>][] = [
    ['in Multiply', { blendMode: 'multiply' }],
    ['in Hue at half its opacity', { blendMode: 'hue', opacity: 0.5 }],
    ['that is locked', { blendMode: 'multiply', alphaLocked: true }],
  ];

  it.each(rows)('a stroke %s shows as it lands, and only where it is', async (_, layer) => {
    const s = await setup({}, layer), box = press(s, [20, 25], [90, 50], '#20a060');
    s.c._composite(false);
    // The dabs themselves reach three pixels further, on to whole ones.
    expect(made()).toBeLessThanOrEqual((box.w + 8) * (box.h + 8));
    const shown = s.shown();
    expect(off(shown, s.now())).toBeGreaterThan(20);
    s.send('Up', 90, 50);
    expect(off(s.shown(), shown)).toBe(0);
    expect(off(s.shown(), s.now())).toBe(0);
    // Only the last bit of the path, which the release adds, is made: the second half of it here.
    expect(made()).toBeLessThanOrEqual((90 - 20) * (50 - 25) * 0.6);
  });

  it('a stroke that is called off leaves the picture as it was', async () => {
    const s = await setup(), before = s.shown(), box = press(s, [20, 25], [90, 50], '#20a060');
    s.c._composite(false);
    made();
    s.c._cancelCurrentTool();
    s.c._composite(false);
    expect(off(s.shown(), before)).toBe(0);
    expect(made()).toBeLessThanOrEqual((box.w + 8) * (box.h + 8));
  });

  it('a stroke that is limited shows as it lands', async () => {
    const s = await setup();
    s.canvas.setSelection(Mask.rect(W, H, { x: 30, y: 0, w: 30, h: H }));
    press(s, [20, 25], [90, 50], '#20a060');
    s.c._composite(false);
    const shown = s.shown();
    s.send('Up', 90, 50);
    expect(off(s.shown(), shown)).toBe(0);
    expect(off(s.shown(), s.now())).toBe(0);
  });

  it('a shape is in its layer\'s place, under what lies on it, before and after the release', async () => {
    const s = await setup({ tool: 'rectangle' });
    s.app._state = { ...s.app._state, useFill: true, fillColor: '#20a060' };
    s.send('Down', 30, 20);
    s.send('Move', 80, 60);
    s.c._composite(false);
    const shown = s.shown();
    // It shows in the picture, not once more above it.
    expect(data(s.c.previewCanvas).every(v => v === 0)).toBe(true);
    made();
    s.send('Up', 80, 60);
    expect(made()).toBe(0);
    expect(off(s.shown(), shown)).toBe(0);
    expect(off(s.shown(), s.now())).toBe(0);
    expect(s.at(50, 40)).toEqual([0x20, 0xa0, 0x60, 255]);
  });

  it('a layer that is moved shows where it will be', async () => {
    const s = await setup({ tool: 'move' }), before = s.shown();
    s.send('Down', 30, 20);
    s.send('Move', 45, 31);
    s.c._composite(false);
    const shown = s.shown();
    expect(off(shown, before)).toBeGreaterThan(20);
    made();
    s.send('Up', 45, 31);
    expect(made()).toBe(0);
    expect(off(s.shown(), shown)).toBe(0);
    expect(off(s.shown(), s.now())).toBe(0);
    expect(s.at(25, 21)).toEqual(RED);
    expect(s.at(24, 21)).toEqual([0, 0, 0, 0]);
  });

  it.each([['in Multiply', { blendMode: 'multiply' }], ['in Color, locked', { blendMode: 'color', alphaLocked: true }]] as [string, Partial<PixelLayer>][])(
    'lifted pixels on a layer %s are shown, sampled, exported and committed alike', async (_, layer) => {
      const s = await setup({ tool: 'select' }, layer), before = s.shown();
      s.select(20, 15, 30, 30);
      s.drag(30, 25, 25, 20);
      expect(s.canvas.isTransformActive()).toBe(true);
      s.c._composite(false);
      const shown = s.shown();
      expect(off(shown, before)).toBeGreaterThan(20);
      const exported = makeCanvas(W, H), ctx = exported.getContext('2d')!;
      ctx.fillStyle = '#3a3a3a';
      ctx.fillRect(0, 0, W, H);
      ctx.drawImage(s.canvas.renderFlattened(null), 0, 0);
      expect(off(data(exported), shown)).toBeLessThanOrEqual(1);
      // What one pixel is sampled as.
      const { x, y } = { x: 60, y: 50 }, sample = s.canvas.renderFlattened(null).getContext('2d')!.getImageData(x, y, 1, 1).data;
      const around: { ctx: CanvasRenderingContext2D; left: number; top: number } = s.c._sampleAround(x, y);
      expect([...around.ctx.getImageData(x + around.left, y + around.top, 1, 1).data]).toEqual([...sample]);
      s.key('Enter');
      expect(off(s.shown(), shown)).toBe(0);
      expect(off(s.shown(), s.now())).toBe(0);
      expect(s.steps()).toBe(2);
    });

  it('nothing can be painted on a hidden layer, which shows nothing of it either', async () => {
    const s = await setup({}, { blendMode: 'multiply', visible: false });
    s.app._state = { ...s.app._state, layers: s.app._state.layers.map((l: Layer) => (l.id === 'l3' ? { ...l, blendMode: 'screen' } : l)) };
    s.canvas.composite();
    const before = s.shown(), steps = s.steps();
    s.send('Down', 20, 20);
    s.send('Move', 60, 40);
    s.c._composite(false);
    s.send('Up', 60, 40);
    expect(off(s.shown(), before)).toBe(0);
    expect(s.steps()).toBe(steps);
  });
});

describe('others who look at the picture', () => {
  it('leave to the display what is out of date: the eyedropper, which takes what is around it', async () => {
    const s = await setup();
    s.fill(0, 0, W, H, GREEN);
    made();
    const { ctx, left, top } = s.c._sampleAround(50, 40);
    expect(made()).toBeLessThanOrEqual(15 * 15);
    const at = (50 + 40 * W) * 4;
    expect([...ctx.getImageData(50 + left, 40 + top, 1, 1).data].slice(0, 3)).toEqual([...s.now().slice(at, at + 3)]);
  });

  it('leave to the display what is out of date: an autosave', async () => {
    const s = await setup();
    s.fill(0, 0, W, H, GREEN);
    s.app._state = { ...s.app._state, layers: s.app._state.layers.map((l: Layer) => (l.id === 'l1' ? { ...l, opacity: 0.5 } : l)) };
    made();
    await s.save();
    // It has a small picture made for the list of projects.
    expect(made()).toBeLessThanOrEqual(W * H / 4);
    s.canvas.composite();
    expect(made()).toBeGreaterThan(W * H / 4);
  });

  it('have it small, as the size dialog has, with nothing made at the document\'s size', async () => {
    const s = await setup();
    const large = { ...s.app._state, documentWidth: 1200, documentHeight: 900, layers: s.app._state.layers.map((l: PixelLayer) => ({ ...makeLayer(1200, 900, l), canvas: makeCanvas(1200, 900) })) };
    s.app._state = large;
    s.canvas.composite();
    large.layers[0].opacity = 0.5;
    vi.mocked(renderStack).mockClear();
    s.app._documentThumbnail();
    const calls = vi.mocked(renderStack).mock.calls;
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every(([, , , source]) => source.width <= 600)).toBe(true);
    // The display's own is still to be made, where it shows.
    made();
    s.canvas.composite();
    expect(made()).toBe(256 * 256);
  });

  it('have it without a layer they leave out, or with the backdrop they ask for', async () => {
    const s = await setup(), layers: Layer[] = s.app._state.layers;
    const without = data(s.canvas.renderFlattened('#3a3a3a', new Set(['l1'])));
    expect(off(without, picture(layers.slice(1)))).toBe(0);
    expect(off(data(s.canvas.renderFlattened('#3a3a3a')), s.now())).toBe(0);
    // The one that is kept is as it was.
    made();
    s.canvas.composite();
    expect(made()).toBe(0);
  });

  it('see what is on the screen, whatever filters look around in it', async () => {
    vi.unstubAllGlobals();
    installPixelCanvas({ matrices: true, averages: true });
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const s = await setup(), [paper, red, blue] = s.app._state.layers as Layer[];
    // One that keeps what it sees, one that has a tile grow, and one of cells over both.
    const layers = [
      paper, red, makeAdjustment('f1', { type: 'blur', settings: { radius: 9 } }, { clipped: true }), blue,
      makeAdjustment('f2', { type: 'sharpen', settings: { radius: 2 } }), makeAdjustment('f3', { type: 'pixelate', settings: { size: 7 } }, { clipped: false, opacity: 0.5 }),
    ];
    s.app._state = { ...s.app._state, layers };
    s.canvas.composite();
    const shown = s.shown();
    expect(off(shown, picture(layers.filter(isPixelLayer)))).toBeGreaterThan(40);
    expect(off(shown, s.now())).toBe(0);
    expect(off(data(s.canvas.renderFlattened('#3a3a3a')), shown)).toBe(0);
    for (const [x, y, w, h] of [[0, 0, W, H], [13, 9, 40, 1], [W - 1, H - 1, 1, 1]]) {
      const { data: read } = flattenedPixels(layers, W, H).read(x, y, w, h);
      for (let i = 0; i < w * h; i++) expect([...read.subarray(4 * i, 4 * i + 4)]).toEqual([...shown.subarray(4 * ((y + Math.floor(i / w)) * W + x + i % w)).subarray(0, 4)]);
    }
    for (const [x, y] of [[12, 12], [60, 58], [W - 1, 0]]) {
      const { ctx, left, top } = s.c._sampleAround(x, y);
      expect([...ctx.getImageData(x + left, y + top, 1, 1).data]).toEqual([...shown.subarray((x + y * W) * 4).subarray(0, 4)]);
    }
    // The navigator, the thumbnail and the like have it small, of a reduced picture's filters.
    const small = makeCanvas(W / 2, H / 2);
    s.canvas.drawSmall(small.getContext('2d')!, W / 2, H / 2);
    const reduced = data(small);
    let sum = 0;
    for (let i = 0; i < reduced.length; i++) {
      const at = 4 * (Math.floor((i >> 2) / (W / 2)) * 2 * W + (i >> 2) % (W / 2) * 2) + i % 4;
      sum += (reduced[i] - (shown[at] + shown[at + 4] + shown[at + 4 * W] + shown[at + 4 * W + 4]) / 4) ** 2;
    }
    expect(Math.sqrt(sum / reduced.length)).toBeLessThan(4);
  });
});

describe('a plain drawing and the picture', () => {
  it('has none, and none is ever made', async () => {
    const s = await setup({}, { opacity: 0.6 });
    s.ctx().setLayerVisibility('l3', false);
    s.canvas.composite();
    press(s, [20, 25], [90, 50], '#20a060');
    s.c._composite(false);
    s.send('Up', 90, 50);
    s.canvas.renderFlattened(null);
    s.canvas.drawSmall(makeCanvas(40, 30).getContext('2d')!, 40, 30);
    s.c._sampleAround(20, 20);
    s.app._documentThumbnail();
    s.canvas.undo();
    expect(made()).toBe(0);
    expect(s.c._stackView.active).toBe(false);
  });

  it('is what one is with every layer hidden that isn\'t plain', async () => {
    const s = await setup();
    expect(s.c._stackView.active).toBe(true);
    s.ctx().setLayerVisibility('l2', false);
    s.canvas.composite();
    expect(s.c._stackView.active).toBe(false);
    expect(made()).toBe(0);
    expect(off(s.shown(), s.now())).toBe(0);
  });

  /** Two layers in a group that changes nothing. */
  const grouped = async (group: Parameters<typeof makeGroup>[1] = {}) => {
    const s = await setup({}, {}), [l1, l2, l3] = s.app._state.layers as PixelLayer[];
    const layers: Layer[] = [l1, { ...l2, parent: 'g' }, { ...l3, parent: 'g' }, makeGroup('g', group)];
    s.app._state = { ...s.app._state, layers };
    s.canvas.composite();
    made();
    return s;
  };

  it('may have groups, whose layers are flattened once for panning and painting', async () => {
    const s = await grouped();
    const four = [...s.app._state.layers.slice(0, 1), ...['a', 'b'].map(id => makeLayer(W, H, { id })), ...s.app._state.layers.slice(1)];
    s.app._state = { ...s.app._state, layers: four, activeLayerId: 'l3' };
    s.canvas.composite();
    const below = s.c._layerStackBelow as HTMLCanvasElement, flatten = vi.spyOn(below.getContext('2d')!, 'drawImage');
    for (let i = 0; i < 4; i++) {
      s.c._panX += 5;
      s.c._composite(false);
    }
    s.c._panX = 0;
    press(s, [20, 25], [90, 50], '#20a060');
    s.c._composite(false);
    s.send('Up', 90, 50);
    expect(flatten).not.toHaveBeenCalled();
    expect(made()).toBe(0);
    expect(off(s.shown(), s.now())).toBe(0);
  });

  it('keeps the picture while a group is active that needed it, at full opacity too', async () => {
    const s = await grouped();
    s.app._state = { ...s.app._state, activeLayerId: 'g' };
    s.canvas.composite();
    // A group at full strength needs none.
    expect(s.c._stackView.active).toBe(false);
    const opacity = (value: number) => {
      s.app._state = { ...s.app._state, layers: s.app._state.layers.map((l: Layer) => (l.id === 'g' ? { ...l, opacity: value } : l)) };
      s.canvas.composite();
      expect(off(s.shown(), s.now())).toBeLessThanOrEqual(1);
    };
    opacity(0.5);
    const kept = s.c._stackView._full.canvas, flat = vi.spyOn(s.c, '_compositeFlat');
    for (const value of [1, 0.7, 1]) opacity(value);
    expect(s.c._stackView._full.canvas).toBe(kept);
    expect(flat).not.toHaveBeenCalled();
    // Until another item is chosen.
    s.app._state = { ...s.app._state, activeLayerId: 'l1' };
    s.canvas.composite();
    expect(flat).toHaveBeenCalledTimes(1);
    expect(s.c._stackView.active).toBe(false);
    expect(off(s.shown(), s.now())).toBe(0);
  });

  it('isn\'t one with a mask, a clipped layer or a group of its own', async () => {
    const mask: LayerMask = { mask: Mask.rect(W, H, { x: 0, y: 0, w: 50, h: 50 }), outside: 0, enabled: true, linked: true };
    for (const change of [{ l2: { mask } }, { l2: { clipped: true } }, { g: { blendMode: 'normal' } }, { g: { mask } }] as Record<string, Partial<Layer>>[]) {
      const s = await grouped();
      s.app._state = { ...s.app._state, layers: s.app._state.layers.map((l: Layer) => ({ ...l, ...change[l.id] })) };
      s.canvas.composite();
      expect(off(s.shown(), s.now())).toBe(0);
    }
  });
});
