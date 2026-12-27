import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { maskBox, newLayerMask } from '../src/engine/layer-mask.ts';
import { Mask } from '../src/engine/mask.ts';
import { isPixelLayer, type Layer, type LayerMask, type PixelLayer } from '../src/types.ts';
import { contentBox } from '../src/utils/content-box.ts';
import { covers } from './editor.ts';
import { installStreams, makeCanvas } from './helpers.ts';
import { failCanvas, installPixelCanvas } from './pixel-canvas.ts';
import { stroke } from './selection-editor.ts';
import { apart, drawing, H, picture, stackEditor, W, type StackEditor } from './stack-editor.ts';

// Layers with their masks, masks alone and whole groups, moved and transformed
// as one step, with the real app and canvas on contexts that keep their pixels
// and take the nearest pixel by a matrix: turned over, turned by quarters and
// twice as large everything comes out exactly.

beforeEach(() => {
  installStreams();
  installPixelCanvas({ matrices: true });
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const NO_MEMORY = "There isn't enough memory for this", NOTHING = 'There is nothing here to transform';

/** Shows a rectangle, or with `hides` all but that. */
const mask = (x: number, y: number, w: number, h: number, hides = false): LayerMask => newLayerMask(W, H, Mask.rect(W, H, { x, y, w, h }), hides);
/** As `stackEditor`, with a corner of each layer in another colour, or turned over they would be the same. */
const cornered = async (...args: Parameters<typeof stackEditor>) => {
  const s = await stackEditor(...args);
  for (const layer of s.app._state.layers.filter(isPixelLayer) as PixelLayer[]) {
    const ctx = layer.canvas.getContext('2d')!, box = contentBox(layer.canvas, layer.id);
    if (box) ctx.putImageData(new ImageData(Uint8ClampedArray.from({ length: 9 * 7 * 4 }, (_, i) => [10, 250, 90, 255][i % 4]), 9, 7), box.x, box.y);
  }
  s.app._state = { ...s.app._state, layers: [...s.app._state.layers] };
  s.canvas.composite();
  return s;
};
const layerOf = (s: StackEditor, id: string) => s.app._state.layers.find((l: Layer) => l.id === id) as PixelLayer;
const maskOf = (s: StackEditor, id: string) => layerOf(s, id).mask!;
const pixelsOf = (s: StackEditor, id: string) => layerOf(s, id).canvas.getContext('2d')!.getImageData(0, 0, W, H).data.slice();
const alphaAt = (s: StackEditor, id: string, x: number, y: number) => layerOf(s, id).canvas.getContext('2d')!.getImageData(x, y, 1, 1).data[3];
const steps = (s: StackEditor) => s.types().join(' ');

/** What the drawing looks like wherever it is looked at: on the display (on paper of its grey), in the navigator, to the eyedropper, and in an export. */
function looks(s: StackEditor) {
  s.canvas.composite();
  const view = s.c.mainCanvas.getContext('2d').getImageData(0, 0, W, H).data.slice();
  const small = makeCanvas(W, H);
  s.canvas.drawSmall(small.getContext('2d')!, W, H);
  const places = [[12, 9], [30, 25], [44, 40], [61, 52], [80, 33], [100, 70]] as const;
  s.canvas.invalidateSamplingBuffer();
  return {
    view, small: small.getContext('2d')!.getImageData(0, 0, W, H).data.slice(), whole: picture(s),
    picked: places.map(([x, y]) => s.c._sampleColor(x, y)),
  };
}
type Looks = ReturnType<typeof looks>;
/** What it looked like before a commit is what the commit gives, within `most`. */
function same(before: Looks, after: Looks, most = 0) {
  const off = (['view', 'small', 'whole'] as const).filter(what => apart(before[what], after[what]) > most);
  expect(off).toEqual([]);
  expect(after.picked).toEqual(before.picked);
}

/** Undone it is `before` again, redone `after`, and stored and opened again it is that too. */
async function goesBack(s: StackEditor, before: ReturnType<typeof drawing>) {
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
  // (Or it would save that in a while.)
  clearTimeout(next.app._saveTimer);
}

/** Has the `n`-th call of a method fail as when there is no memory, until `restore`; `count` is how many there were. */
function failNth(of: object[], method: string, n: number) {
  let count = 0;
  const were = of.map(object => (object as Record<string, (...args: unknown[]) => unknown>)[method]);
  const spies = of.map((object, i) => vi.spyOn(object as Record<string, any>, method).mockImplementation((...args: unknown[]) => {
    if (++count === n) throw new RangeError('no memory');
    return were[i].apply(object, args);
  }));
  return { count: () => count, restore: () => { for (const spy of spies) spy.mockRestore(); } };
}

/**
 * Has everything `run` asks for that takes memory fail, one after the other:
 * canvases of the document's size, reads of a layer, and masks. Each time that
 * is said, and all is as it was. Then it is done, and undone. `fails`: how
 * often each does.
 */
function runsShort(
  s: StackEditor, run: () => void, fails: Record<'canvas' | 'read' | 'mask', number>, { before = () => {}, after = () => {} } = {},
) {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const contexts = () => s.app._state.layers.filter(isPixelLayer).map((l: PixelLayer) => l.canvas.getContext('2d'));
  const ways = {
    canvas: (n: number) => failCanvas(n, W, H), read: (n: number) => failNth(contexts(), 'getImageData', n), mask: (n: number) => failNth([Mask], 'tiles', n),
  };
  const was = drawing(s), history = s.canvas.getHistory(), selected = s.canvas.selection;
  for (const way of ['canvas', 'read', 'mask'] as const) {
    for (let n = 1; ; n++) {
      before();
      s.c._selectionTool.hush();
      const failing = ways[way](n);
      run();
      failing.restore();
      if (failing.count() < n) {
        expect([way, n - 1]).toEqual([way, fails[way]]);
        break;
      }
      expect([way, n, s.message()]).toEqual([way, n, NO_MEMORY]);
      after();
      expect(s.canvas.getHistory()).toEqual(history);
      if (!s.canvas.isTransformActive()) expect(drawing(s)).toEqual(was);
    }
    // With enough of it, it is done.
    expect(s.canvas.getHistory().length).toBe(history.length + 1);
    s.canvas.undo();
    expect(drawing(s)).toEqual(was);
    s.canvas.setHistory([...history], history.length - 1, selected);
  }
}

/** Every way to change what is being transformed that is exact here. */
const CHANGES: [string, (s: StackEditor) => void][] = [
  ['moved', s => s.canvas.nudgeSelection(7, -4)],
  ['turned over', s => s.canvas.setTransformValue('flipH', true)],
  ['turned by a quarter', s => {
    // About the middle of a pixel or between two, so that pixels land on pixels.
    const { width, height } = s.canvas.getTransformValues()!;
    if ((width + height) % 2) s.canvas.setTransformValue('x', s.canvas.getTransformValues()!.x + 0.5);
    s.canvas.setTransformValue('rotation', 90);
    if ((width + height) % 2) s.canvas.setTransformValue('y', s.canvas.getTransformValues()!.y);
  }],
  ['twice as large', s => {
    const { width, height } = s.canvas.getTransformValues()!;
    s.canvas.setTransformValue('width', width * 2);
    s.canvas.setTransformValue('height', height * 2);
  }],
];

describe('a group of plain layers in an otherwise plain drawing', () => {
  const open = (tool: 'move' | 'select' = 'move') => cornered('a g[b c] d', { active: 'g', tool });

  it('shows a drag everywhere as letting go of it leaves it, one step that goes back', async () => {
    const s = await open(), before = drawing(s), bc = [pixelsOf(s, 'b'), pixelsOf(s, 'c')];
    s.send('Down', 40, 30);
    s.send('Move', 47, 25);
    const dragged = looks(s);
    // Nothing is touched on the way.
    expect([pixelsOf(s, 'b'), pixelsOf(s, 'c')]).toEqual(bc);
    s.send('Up', 47, 25);
    expect(steps(s)).toBe('move');
    same(dragged, looks(s));
    expect(drawing(s).layers.filter((_: unknown, i: number) => i === 0 || i === 4)).toEqual(before.layers.filter((_: unknown, i: number) => i === 0 || i === 4));
    await goesBack(s, before);
  });

  it.each(CHANGES)('shows it %s, waiting for its ✓, everywhere as that leaves it', async (_, change) => {
    const s = await open('select'), before = drawing(s);
    s.canvas.enterTransformMode();
    expect(s.canvas.isTransformActive()).toBe(true);
    change(s);
    const waiting = looks(s);
    expect(steps(s)).toBe('');
    s.canvas.commitTransform();
    expect(s.steps()).toBe(1);
    same(waiting, looks(s));
    await goesBack(s, before);
  });

  it('makes no picture for choosing it, keeps it from the first drag on, and has today\'s path back with another layer', async () => {
    const s = await open(), flattened = vi.spyOn(s.c, '_flattenLayers');
    const kept = () => s.c._stackView.active as boolean;
    s.canvas.composite();
    expect(kept()).toBe(false);
    s.send('Down', 40, 30);
    s.send('Move', 40, 30);
    s.canvas.composite();
    expect(kept()).toBe(false);
    s.send('Move', 50, 30);
    s.canvas.composite();
    expect(kept()).toBe(true);
    flattened.mockClear();
    s.send('Up', 50, 30);
    s.canvas.undo();
    s.canvas.enterTransformMode();
    s.canvas.nudgeSelection(3, 3);
    s.canvas.composite();
    s.canvas.cancelTransform();
    expect([kept(), flattened.mock.calls.length]).toEqual([true, 0]);
    s.ctx().setActiveLayer('d');
    s.canvas.composite();
    expect([kept(), flattened.mock.calls.length]).toEqual([false, 2]);
  });

  it('goes on drawn as today if there is no room for the picture', async () => {
    const s = await open();
    vi.spyOn(s.c._stackView, '_fullPicture').mockImplementation(() => {
      s.c._stackView._noRoom = true;
      return null;
    });
    const flat = () => {
      s.canvas.composite();
      return s.c._flat() !== null;
    };
    s.send('Down', 40, 30);
    s.send('Move', 50, 30);
    expect(flat()).toBe(false);
    s.send('Up', 50, 30);
    expect([flat(), flat(), s.c._stackView.active]).toEqual([true, true, false]);
    s.canvas.enterTransformMode();
    s.canvas.nudgeSelection(1, 0);
    expect(flat()).toBe(false);
    s.canvas.commitTransform();
    expect([flat(), flat()]).toEqual([true, true]);
  });

  it('is where it was, untouched, when a pinch or Escape calls it off', async () => {
    const s = await open(), before = drawing(s), seen = looks(s), canvases = s.app._state.layers.map((l: Layer) => isPixelLayer(l) && l.canvas);
    s.send('Down', 40, 30, { type: 'touch' });
    s.send('Move', 55, 35, { type: 'touch' });
    s.send('Down', 80, 60, { id: 2, type: 'touch' });
    s.send('Up', 80, 60, { id: 2, type: 'touch' });
    s.send('Up', 55, 35, { type: 'touch' });
    s.canvas.enterTransformMode();
    s.canvas.setTransformValue('rotation', 30);
    s.canvas.composite();
    s.key('Escape');
    expect(s.canvas.isTransformActive()).toBe(false);
    expect([drawing(s), steps(s)]).toEqual([before, '']);
    expect(s.app._state.layers.map((l: Layer) => isPixelLayer(l) && l.canvas)).toEqual(canvases);
    same(seen, looks(s));
  });

  it('records nothing for a click, a drag back, or a transform that changed nothing', async () => {
    const s = await open(), before = drawing(s);
    s.click(40, 30);
    s.send('Down', 40, 30);
    s.send('Move', 60, 30);
    s.send('Move', 40, 30);
    s.send('Up', 40, 30);
    s.canvas.enterTransformMode();
    s.canvas.nudgeSelection(4, 0);
    s.canvas.nudgeSelection(-4, 0);
    s.canvas.commitTransform();
    expect([drawing(s), steps(s)]).toEqual([before, '']);
  });

  it('gives every pixel back that left the page, and costs what those take', async () => {
    const s = await open(), before = drawing(s);
    s.drag(60, 40, -70, -30);
    const [entry] = s.canvas.getHistory();
    expect(entry).toMatchObject({ type: 'move', dx: -70, dy: -30 });
    const strips = (entry as Extract<typeof entry, { type: 'move' }>).layers.flatMap(({ strips }) => strips);
    // Only where there was something: b is at (22, 16), c at (39, 27), both 50 × 40.
    expect(strips.map(({ x, y, image }) => [x, y, image.width, image.height])).toEqual([[22, 16, 48, 40], [70, 16, 2, 14], [39, 27, 31, 40], [70, 27, 19, 3]]);
    expect(drawing(s)).not.toEqual(before);
    await goesBack(s, before);
    // Out altogether.
    s.canvas.undo();
    s.drag(10, 10, W, 0);
    expect(alphaAt(s, 'b', 30, 30) + alphaAt(s, 'c', 50, 40)).toBe(0);
    await goesBack(s, before);
  });

  it('isn\'t undone or redone in part if there is no memory for it', async () => {
    const s = await open(), before = drawing(s), quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    s.drag(60, 40, -70, -30);
    const after = drawing(s);
    for (const [step, is, index] of [['undo', after, 0], ['redo', before, -1]] as const) {
      const failing = failCanvas(1, W, H);
      s.canvas[step]();
      failing.restore();
      expect([drawing(s), s.canvas.getHistoryIndex()]).toEqual([is, index]);
      expect(s.app._notice).toContain('enough memory');
      s.canvas[step]();
      expect(drawing(s)).toEqual(is === after ? before : after);
    }
    expect(quiet).toHaveBeenCalled();
  });
});

describe('a layer with a mask', () => {
  const half = () => mask(10, 10, 40, 60);
  const open = (change: Partial<Layer> = {}, tool: 'move' | 'select' = 'move') => (
    cornered('a b c', { active: 'b', tool, change: { b: { mask: half(), ...change } } }));

  it('moves with it, or alone where they aren\'t linked, and the mask alone where that is chosen', async () => {
    const s = await open(), before = drawing(s), b = pixelsOf(s, 'b');
    const drag = async (entry: string, moved: [pixels: boolean, mask: boolean]) => {
      const was = drawing(s);
      s.send('Down', 40, 30);
      s.send('Move', 52, 20);
      const dragged = looks(s);
      expect(pixelsOf(s, 'b')).toEqual(b);
      s.send('Up', 52, 20);
      same(dragged, looks(s));
      expect(steps(s)).toBe(entry);
      expect([apart(pixelsOf(s, 'b'), b) > 0, maskBox(maskOf(s, 'b'))]).toEqual([moved[0], moved[1] ? { x: 22, y: 0, w: 40, h: 60 } : { x: 10, y: 10, w: 40, h: 60 }]);
      await goesBack(s, was);
      s.canvas.undo();
      s.canvas.setHistory([], -1);
    };
    await drag('patch', [true, true]);
    expect(drawing(s)).toEqual(before);
    s.ctx().layerCommand('link-mask', ['b']);
    s.canvas.setHistory([], -1);
    await drag('patch', [true, false]);
    s.ctx().editMask('b', true);
    await drag('mask', [false, true]);
  });

  it.each(CHANGES)('shows both %s as the ✓ leaves them, in one step', async (_, change) => {
    const s = await open({}, 'select'), before = drawing(s);
    s.canvas.enterTransformMode();
    change(s);
    const waiting = looks(s);
    s.canvas.commitTransform();
    same(waiting, looks(s));
    expect(steps(s)).toBe('patch');
    expect(maskOf(s, 'b').mask).not.toBe(layerOf(s, 'b'));
    await goesBack(s, before);
  });

  it('takes along a mask that is off, too', async () => {
    const s = await open({ mask: { ...half(), enabled: false } }), before = drawing(s);
    s.drag(40, 30, 12, 5);
    expect([steps(s), maskBox(maskOf(s, 'b'))]).toEqual(['patch', { x: 22, y: 15, w: 40, h: 60 }]);
    await goesBack(s, before);
    s.canvas.enterTransformMode();
    s.canvas.setTransformValue('flipH', true);
    s.canvas.commitTransform();
    expect(maskOf(s, 'b').mask.bounds).not.toEqual({ x: 22, y: 15, w: 40, h: 60 });
  });

  it('is one step in the mask alone where only that has anything', async () => {
    const s = await open();
    layerOf(s, 'b').canvas.getContext('2d')!.clearRect(0, 0, W, H);
    const before = drawing(s);
    s.drag(40, 30, 5, 5);
    expect(steps(s)).toBe('mask');
    await goesBack(s, before);
    // Its box is the mask's then.
    s.canvas.undo();
    s.canvas.enterTransformMode();
    expect(s.box()).toEqual([10, 10, 40, 60, 0]);
    // About its middle, and so off the page.
    s.canvas.setTransformValue('width', 80);
    const waiting = looks(s);
    s.canvas.commitTransform();
    same(waiting, looks(s));
    expect([steps(s), maskBox(maskOf(s, 'b'))]).toEqual(['mask', { x: 0, y: 10, w: 70, h: 60 }]);
    await goesBack(s, before);
  });

  it('goes along with everything selected, but not with a part', async () => {
    const s = await open({}, 'select');
    s.canvas.setSelection(Mask.rect(W, H, { x: 0, y: 0, w: W, h: H }));
    s.key('ArrowRight');
    s.canvas.commitTransform();
    expect([maskBox(maskOf(s, 'b')), s.types().at(-1)]).toEqual([{ x: 11, y: 10, w: 40, h: 60 }, 'patch']);
    s.select(20, 20, 30, 30);
    s.key('ArrowRight');
    s.canvas.commitTransform();
    expect(maskBox(maskOf(s, 'b'))).toEqual({ x: 11, y: 10, w: 40, h: 60 });
  });

  it('is stored as the ✓ would leave it while it waits, in the same mask, and the same step', async () => {
    const s = await open({}, 'select'), before = drawing(s);
    await s.save();
    s.canvas.enterTransformMode();
    s.canvas.setTransformValue('flipH', true);
    s.app._markDirty();
    await s.save();
    const stored = await s.reload();
    const saved = (await s.state()).layers.find(({ id }) => id === 'b')!.mask;
    s.canvas.commitTransform();
    expect(drawing(stored)).toEqual(drawing(s));
    expect(stored.types()).toEqual(['patch']);
    await s.save();
    // What the save wrote is what the ✓ gave the layer.
    expect((await s.state()).layers.find(({ id }) => id === 'b')!.mask).toEqual(saved);
    stored.canvas.undo();
    expect(drawing(stored)).toEqual(before);
    // One that changed nothing yet is stored as it was.
    s.canvas.undo();
    s.canvas.enterTransformMode();
    s.app._markDirty();
    await s.save();
    expect(drawing(await s.reload())).toEqual(before);
    s.canvas.cancelTransform();
    expect(drawing(s)).toEqual(before);
  });

  it('is where it was if letting go of it runs out of memory at any point', async () => {
    const s = await open();
    runsShort(s, () => s.send('Up', 52, 35), { canvas: 0, read: 1, mask: 1 }, { before: () => { s.send('Down', 40, 30); s.send('Move', 52, 35); } });
  });

  it('goes on waiting for its ✓ if that runs out of memory at any point, with nothing of it on the layer yet', async () => {
    const s = await open(), was = pixelsOf(s, 'b');
    let floating: ReturnType<typeof drawing>;
    const commit = { after: () => expect([s.canvas.isTransformActive(), drawing(s)]).toEqual([true, floating]) };
    const begin = (change: () => void) => () => {
      if (s.canvas.isTransformActive()) return;
      s.canvas.enterTransformMode();
      change();
      floating = drawing(s);
    };
    runsShort(s, () => s.canvas.commitTransform(), { canvas: 0, read: 1, mask: 1 }, { ...commit, before: begin(() => s.canvas.setTransformValue('flipH', true)) });
    // A part with a soft edge: what is left of it on the layer is put back, too.
    s.canvas.setSelection(Mask.tiles(W, H, [Uint8Array.from({ length: 256 * 256 }, (_, i) => (i % 256 > 24 && i % 256 < 50 && i >> 8 > 20 && i >> 8 < 40 ? 90 : 0))]));
    runsShort(s, () => s.canvas.commitTransform(), { canvas: 0, read: 1, mask: 1 }, { ...commit, before: begin(() => s.canvas.nudgeSelection(20, 9)) });
    expect(pixelsOf(s, 'b')).toEqual(was);
    // And one on the mask.
    s.canvas.deselect();
    s.ctx().editMask('b', true);
    runsShort(s, () => s.canvas.commitTransform(), { canvas: 0, read: 0, mask: 1 }, { ...commit, before: begin(() => s.canvas.nudgeSelection(20, 9)) });
  });

  it.each<[string, [number, number], (s: StackEditor) => void, (s: StackEditor) => void]>([
    ['the layer', [50, 40], () => {}, s => s.canvas.enterTransformMode()],
    ['its mask', [40, 60], s => s.ctx().editMask('b', true), s => s.canvas.enterTransformMode()],
    ['selected pixels, by keys', [20, 15], s => s.select(30, 20, 20, 15), s => s.canvas.nudgeSelection(3, 0)],
    ['selected pixels, by a drag', [20, 15], s => s.select(30, 20, 20, 15), s => s.drag(40, 30, 20, 10)],
  ])('keeps all it has if there is no memory to lift %s', async (_, [w, h], begin, lift) => {
    const s = await open(), quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    begin(s);
    const before = drawing(s), looked = looks(s), covered = maskOf(s, 'b'), done = s.steps();
    // The copy to put back, and the float.
    for (const size of [[W, H], [w, h]]) {
      const failing = failCanvas(1, size[0], size[1]);
      s.c._beforeDrawBuffer = null;
      lift(s);
      failing.restore();
      expect([s.canvas.isTransformActive(), s.message(), s.steps(), s.c._beforeDrawCanvas]).toEqual([false, NO_MEMORY, done, null]);
      expect(drawing(s)).toEqual(before);
      expect(maskOf(s, 'b')).toBe(covered);
      same(looked, looks(s));
      s.c._selectionTool.hush();
    }
    expect(quiet).toHaveBeenCalledTimes(2);
    lift(s);
    expect([s.canvas.isTransformActive(), s.message()]).toEqual([true, null]);
    s.canvas.cancelTransform();
    expect(drawing(s)).toEqual(before);
  });

  it('is called off by another layer if there is no memory to do it', async () => {
    const s = await open(), before = drawing(s);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    s.canvas.enterTransformMode();
    s.canvas.setTransformValue('flipH', true);
    const failing = failNth([Mask], 'tiles', 1);
    s.ctx().setActiveLayer('a');
    failing.restore();
    expect([s.canvas.isTransformActive(), steps(s), s.message()]).toEqual([false, '', NO_MEMORY]);
    expect({ ...drawing(s), activeLayerId: 'b' }).toEqual(before);
  });
});

describe('a layer with filters that are for it alone', () => {
  // The first has a mask that goes along; that of the second stays, as do those of the layer clipped to it, and of what is beside it.
  const change = () => ({
    b: { mask: mask(10, 10, 70, 60) }, noise1: { mask: mask(20, 8, 30, 30) }, noise2: { mask: { ...mask(15, 25, 40, 30), linked: false } }, noise3: { mask: mask(30, 20, 20, 30, true) },
    c: { mask: mask(40, 20, 60, 60) }, noise4: { mask: mask(50, 20, 30, 40) }, noise5: { mask: mask(0, 30, 90, 20) },
  });
  const open = (tool: 'move' | 'select' = 'select', of: Record<string, Partial<Layer>> = change()) => (
    cornered('a b+noise1+noise2+noise3+c+noise4 noise5', { active: 'b', tool, change: of }));
  // How fast this machine is at them says when a drag shows a reduced picture, so to a busy one it is as fast as any.
  beforeEach(() => vi.spyOn(performance, 'now').mockReturnValue(1));
  const ALONG = ['b', 'noise1', 'noise3'], STAY = ['noise2', 'c', 'noise4', 'noise5'];

  it.each(CHANGES)('takes their masks along, %s, as they show and in one step', async (_, make) => {
    const s = await open(), before = drawing(s), were = new Map([...ALONG, ...STAY].map(id => [id, maskOf(s, id)]));
    s.canvas.enterTransformMode();
    make(s);
    const waiting = looks(s);
    expect([...were].filter(([id, was]) => maskOf(s, id) !== was)).toEqual([]);
    s.canvas.commitTransform();
    same(waiting, looks(s));
    expect(steps(s)).toBe('several');
    expect(ALONG.filter(id => covers(maskOf(s, id).mask) === covers(were.get(id)!.mask))).toEqual([]);
    expect(STAY.filter(id => maskOf(s, id) !== were.get(id))).toEqual([]);
    // What the filter was on is what it is on.
    if (_ === 'moved') expect(maskBox(maskOf(s, 'noise1'))).toEqual({ x: 27, y: 4, w: 30, h: 30 });
    await goesBack(s, before);
  });

  it('does so with the Move tool and with everything selected, but not with a part, or where a mask alone is chosen', async () => {
    const s = await open('move'), before = drawing(s);
    s.send('Down', 40, 30);
    s.send('Move', 52, 20);
    const dragged = looks(s);
    expect(drawing(s)).toEqual(before);
    s.send('Up', 52, 20);
    same(dragged, looks(s));
    expect([steps(s), ALONG.map(id => maskOf(s, id).mask.bounds!.x)]).toEqual(['several', [22, 32, 0]]);
    await goesBack(s, before);
    s.canvas.undo();
    s.canvas.setSelection(Mask.rect(W, H, { x: 0, y: 0, w: W, h: H }));
    s.key('ArrowRight');
    s.canvas.commitTransform();
    expect([s.types().at(-1), maskBox(maskOf(s, 'noise1'))]).toEqual(['several', { x: 21, y: 8, w: 30, h: 30 }]);
    s.canvas.undo();
    s.select(20, 20, 30, 30);
    s.key('ArrowRight');
    s.canvas.commitTransform();
    s.canvas.deselect();
    s.ctx().setActiveLayer('noise1');
    s.drag(40, 30, 6, 7);
    expect([s.types().at(-1), maskBox(maskOf(s, 'noise1')), maskOf(s, 'b').mask.bounds!.x]).toEqual(['mask', { x: 26, y: 15, w: 30, h: 30 }, 10]);
  });

  it('is what it was when it is called off, and stored while it waits as the ✓ would leave it', async () => {
    const s = await open();
    // (The picture that is kept lacks the corners.)
    s.canvas.setHistory([], -1);
    const before = drawing(s), looked = looks(s);
    await s.save();
    s.canvas.enterTransformMode();
    s.canvas.setTransformValue('flipH', true);
    s.app._markDirty();
    await s.save();
    const stored = await s.reload();
    clearTimeout(stored.app._saveTimer);
    s.canvas.cancelTransform();
    expect(drawing(s)).toEqual(before);
    same(looked, looks(s));
    s.canvas.enterTransformMode();
    s.canvas.setTransformValue('flipH', true);
    // In the very pixels and masks that the save has stored.
    s.app._markDirty();
    await s.save();
    const waiting = looks(s);
    s.canvas.commitTransform();
    same(waiting, looks(s));
    expect([drawing(stored), stored.types()]).toEqual([drawing(s), ['several']]);
    expect(s.app._storedContentVersion).toBe(s.app._contentVersion);
    stored.canvas.undo();
    expect(drawing(stored)).toEqual(before);
  });

  it('is one step in the masks alone where only they have anything', async () => {
    const s = await open('move');
    layerOf(s, 'b').canvas.getContext('2d')!.clearRect(0, 0, W, H);
    const before = drawing(s);
    s.drag(40, 30, 5, 5);
    expect([steps(s), maskBox(maskOf(s, 'noise1'))]).toEqual(['several', { x: 25, y: 13, w: 30, h: 30 }]);
    await goesBack(s, before);
    s.canvas.undo();
    s.canvas.enterTransformMode();
    expect(s.box()).toEqual([10, 8, 70, 62, 0]);
    s.canvas.setTransformValue('flipV', true);
    const waiting = looks(s);
    s.canvas.commitTransform();
    same(waiting, looks(s));
    await goesBack(s, before);
  });

  it('is where it was if letting go of it, or its ✓, runs out of memory at any point', async () => {
    const s = await open('move');
    runsShort(s, () => s.send('Up', 52, 35), { canvas: 0, read: 1, mask: 5 }, { before: () => { s.send('Down', 40, 30); s.send('Move', 52, 35); } });
    let floating: ReturnType<typeof drawing>;
    // (A mask that was made once is there at the next try.)
    runsShort(s, () => s.canvas.commitTransform(), { canvas: 0, read: 1, mask: 2 }, {
      after: () => expect([s.canvas.isTransformActive(), drawing(s)]).toEqual([true, floating]),
      before: () => {
        if (s.canvas.isTransformActive()) return;
        s.canvas.enterTransformMode();
        s.canvas.setTransformValue('flipH', true);
        floating = drawing(s);
      },
    });
  });

  it('goes along in a group too, and where they are for all of a group with that', async () => {
    const s = await cornered('a g[b+noise1 c]+noise2 d', {
      active: 'g', change: { noise1: { mask: mask(20, 8, 30, 30) }, noise2: { mask: mask(15, 25, 60, 30) } },
    }), before = drawing(s);
    for (const [name, make] of CHANGES) {
      s.canvas.enterTransformMode();
      make(s);
      const waiting = looks(s);
      s.canvas.commitTransform();
      same(waiting, looks(s));
      expect([name, s.steps()]).toEqual([name, 1]);
      if (name === 'moved') expect(['noise1', 'noise2'].map(id => maskBox(maskOf(s, id)))).toEqual([{ x: 27, y: 4, w: 30, h: 30 }, { x: 22, y: 21, w: 60, h: 30 }]);
      expect(['noise1', 'noise2'].filter(id => covers(maskOf(s, id).mask) === before.layers.find((l: Layer) => l.id === id).mask.mask)).toEqual([]);
      s.canvas.undo();
      expect(drawing(s)).toEqual(before);
    }
  });

  it('gives a file of another program the picture as its ✓ leaves it', async () => {
    const s = await open();
    s.canvas.enterTransformMode();
    s.canvas.setTransformValue('flipH', true);
    const { layers } = s.canvas.drawingAsShown(), kept = s.canvas.committedLayers().map(({ layer }) => layer);
    s.canvas.commitTransform();
    for (const id of ALONG) for (const given of [layers, kept]) {
      expect(covers(given.find(l => l.id === id)!.mask!.mask)).toBe(covers(maskOf(s, id).mask));
    }
  });
});

describe('a mask much larger than the pixels', () => {
  /** b is 50 × 40 at (22, 16); its mask reaches across the page. */
  const open = (hides: boolean) => cornered('a b', { active: 'b', tool: 'select', change: { b: { mask: mask(4, 6, 108, 70, hides) } } });
  const read = (s: StackEditor, x: number, y: number) => maskOf(s, 'b').mask.at(x, y);

  it.each([[false], [true]])('goes along whole, wherever it reaches beyond them (it hides: %s)', async hides => {
    const on = hides ? 0 : 255, off = 255 - on;
    const s = await open(hides), before = drawing(s);
    s.canvas.enterTransformMode();
    expect(s.box()).toEqual([22, 16, 50, 40, 0]);
    // About (47, 36), so its edges at 4 and 112, 6 and 76 come to lie at 25 and 79, 21 and 56.
    s.canvas.setTransformValue('width', 25);
    s.canvas.setTransformValue('height', 20);
    const waiting = looks(s);
    s.canvas.commitTransform();
    same(waiting, looks(s));
    expect([read(s, 24, 40), read(s, 27, 40), read(s, 78, 40), read(s, 81, 40), read(s, 50, 19), read(s, 50, 22), read(s, 50, 55), read(s, 50, 57)])
      .toEqual([off, on, on, off, off, on, on, off]);
    await goesBack(s, before);
    // Where the mask was carried along beyond the pixels' old box, painting shows, or doesn't.
    s.tool('pencil');
    const was = looks(s);
    stroke(s, [70, 30], [76, 50]);
    const change = apart(was.whole, picture(s));
    expect(change > 0).toBe(!hides);
  });

  it('does what the Move tool does when it is moved', async () => {
    const s = await open(false), t = await open(false);
    s.tool('move');
    s.drag(40, 30, 13, -9);
    t.canvas.enterTransformMode();
    t.canvas.nudgeSelection(13, -9);
    t.canvas.commitTransform();
    expect(drawing(t)).toEqual(drawing(s));
  });

  it('goes on beyond them in perspective for as far as that doesn\'t fold', async () => {
    const s = await open(false), before = drawing(s);
    s.canvas.enterTransformMode();
    const tm = s.c._transformManager;
    /** Drags the box's upper right corner. */
    const pull = (x: number, y: number) => {
      s.send('Down', 72, 16, { ctrlKey: true });
      s.send('Move', x, y, { ctrlKey: true });
      s.send('Up', x, y, { ctrlKey: true });
    };
    pull(74, 20);
    expect(tm.inPerspective).toBe(true);
    let waiting = looks(s);
    s.canvas.commitTransform();
    same(waiting, looks(s), 2);
    // Little changed: all of it went along.
    const { x, y, w, h } = maskBox(maskOf(s, 'b'))!;
    expect(w * h).toBeGreaterThan(100 * 65);
    expect(x + y).toBeLessThan(16);
    await goesBack(s, before);
    s.canvas.undo();
    s.canvas.enterTransformMode();
    // Tapered hard: beyond the point where it folds nothing of the mask is left.
    pull(30, 34);
    waiting = looks(s);
    s.canvas.commitTransform();
    same(waiting, looks(s), 2);
    const folded = maskBox(maskOf(s, 'b'))!;
    expect(folded.w * folded.h).toBeLessThan(w * h / 2);
    // Within the pixels' own outline it lets them through.
    expect(read(s, 26, 45)).toBeGreaterThan(250);
    await goesBack(s, before);
  });
});

describe('a group with masks, groups and adjustments in it', () => {
  const change = () => ({
    g: { mask: mask(8, 4, 90, 80) }, b: { mask: mask(30, 20, 20, 30, true) }, h: { mask: mask(0, 0, 70, 90), blendMode: 'multiply' as const },
    c: { visible: false }, d: { mask: { ...mask(50, 30, 60, 30), linked: false } }, adj: { mask: mask(60, 0, 60, 90, true) },
  });
  const open = (tool: 'move' | 'select' = 'select') => cornered('a g[b h[c d] adj] e', { active: 'g', tool, change: change() });

  it.each(CHANGES)('goes along whole, hidden things too, %s', async (_, make) => {
    const s = await open(), before = drawing(s), d = maskOf(s, 'd'), c = pixelsOf(s, 'c');
    s.canvas.enterTransformMode();
    make(s);
    const waiting = looks(s);
    expect(drawing(s)).toEqual(before);
    s.canvas.commitTransform();
    expect(s.steps()).toBe(1);
    same(waiting, looks(s));
    expect(apart(pixelsOf(s, 'c'), c)).toBeGreaterThan(0);
    // One that isn't linked to its layer stays.
    expect(maskOf(s, 'd')).toBe(d);
    for (const id of ['g', 'b', 'h', 'adj']) expect(covers(maskOf(s, id).mask)).not.toEqual(covers(change()[id as 'g'].mask.mask));
    await goesBack(s, before);
  });

  it.each([
    ['into it', ['e'], { parent: 'g', above: null }, 'a g[e b h[c d] adj] (g)'],
    ['out of it', ['b'], { parent: null, above: 'e' }, 'a g[h[c d] adj] e b (g)'],
  ])('is transformed before a layer goes %s, with what was in it as it was shown', async (_, ids, place, text) => {
    for (const [, make] of CHANGES) {
      const s = await open(), before = drawing(s), untouched = pixelsOf(s, 'e');
      s.canvas.enterTransformMode();
      make(s);
      const waiting = looks(s);
      // (As the layers are about to be changed.)
      const changes = vi.spyOn(s.app, '_changeStack').mockImplementationOnce(() => { same(waiting, looks(s)); return false; });
      s.ctx().moveLayers(ids, place);
      expect([s.canvas.isTransformActive(), s.steps()]).toEqual([false, 1]);
      changes.mockRestore();
      expect(s.ctx().moveLayers(ids, place)).toBe(true);
      expect([s.text(), s.steps()]).toEqual([text, 2]);
      expect(pixelsOf(s, 'e')).toEqual(untouched);
      s.canvas.undo();
      s.canvas.undo();
      expect(drawing(s)).toEqual(before);
    }
  });

  it('is transformed before layers in it are deleted, the last of them too', async () => {
    for (const [, make] of CHANGES) {
      const s = await cornered('a g[b]', { active: 'g' }), before = drawing(s);
      s.canvas.enterTransformMode();
      make(s);
      expect(s.canvas.isTransformActive()).toBe(true);
      s.ctx().layerCommand('delete', ['b']);
      expect([s.canvas.isTransformActive(), s.steps(), s.text()]).toEqual([false, 2, 'a g[] (g)']);
      s.canvas.finishWork();
      s.canvas.undo();
      s.canvas.undo();
      expect(drawing(s)).toEqual(before);
    }
  });

  it('is dragged by the folder, also right after it got its mask, and the mask alone by that', async () => {
    const s = await cornered('a g[b c]', { active: 'g', tool: 'move' });
    s.select(20, 20, 40, 40);
    s.ctx().layerCommand('add-mask', ['g']);
    expect(maskBox(maskOf(s, 'g'))).toEqual({ x: 20, y: 20, w: 40, h: 40 });
    s.drag(40, 30, 6, 7);
    expect([maskBox(maskOf(s, 'g')), alphaAt(s, 'b', 23, 24), alphaAt(s, 'b', 28, 24)]).toEqual([{ x: 26, y: 27, w: 40, h: 40 }, 0, 255]);
    s.ctx().editMask('g', true);
    s.drag(40, 30, -6, -7);
    expect([maskBox(maskOf(s, 'g')), alphaAt(s, 'b', 23, 24), alphaAt(s, 'b', 28, 24)]).toEqual([{ x: 20, y: 20, w: 40, h: 40 }, 0, 255]);
    expect(s.types().slice(-2)).toEqual(['move', 'mask']);
    s.ctx().editMask('g', false);
    s.ctx().layerCommand('link-mask', ['g']);
    s.drag(40, 30, 6, 7);
    expect([maskBox(maskOf(s, 'g')), alphaAt(s, 'b', 28, 24), alphaAt(s, 'b', 34, 31)]).toEqual([{ x: 20, y: 20, w: 40, h: 40 }, 0, 255]);
  });

  it('keeps an adjustment off where it was masked off when it is nudged', async () => {
    const s = await cornered('a g[b adj]', { active: 'g', tool: 'move', change: { adj: { mask: mask(0, 0, 60, 90, true) } } });
    const before = drawing(s);
    s.drag(40, 30, 9, 0);
    const { mask: moved } = maskOf(s, 'adj');
    expect([moved.at(8, 40), moved.at(9, 40), moved.at(68, 40), moved.at(69, 40), moved.at(119, 40)]).toEqual([255, 0, 0, 255, 255]);
    await goesBack(s, before);
  });

  it('is only its masks where it has no pixels, and nothing where there is nothing on those', async () => {
    const s = await cornered('a g[adj1 adj2] f[]', { active: 'g', tool: 'select', change: { adj1: { mask: mask(10, 10, 20, 20) }, adj2: { mask: mask(50, 40, 30, 20, true) } } });
    const before = drawing(s);
    s.canvas.enterTransformMode();
    expect(s.box()).toEqual([10, 10, 70, 50, 0]);
    s.canvas.setTransformValue('flipH', true);
    const waiting = looks(s);
    s.canvas.commitTransform();
    same(waiting, looks(s));
    expect([steps(s), maskBox(maskOf(s, 'adj1')), maskBox(maskOf(s, 'adj2'))]).toEqual(['several', { x: 60, y: 10, w: 20, h: 20 }, { x: 10, y: 40, w: 30, h: 20 }]);
    await goesBack(s, before);
    s.ctx().setActiveLayer('f');
    s.canvas.enterTransformMode();
    expect([s.canvas.isTransformActive(), s.message()]).toEqual([false, NOTHING]);
    s.tool('move');
    s.drag(40, 30, 9, 0);
    expect(steps(s)).toBe('several');
    s.ctx().setActiveLayer('a');
    layerOf(s, 'a').canvas.getContext('2d')!.clearRect(0, 0, W, H);
    s.c._selectionTool.hush();
    s.canvas.enterTransformMode();
    expect([s.canvas.isTransformActive(), s.message()]).toEqual([false, NOTHING]);
  });

  it('is one step for one layer, too', async () => {
    const s = await stackEditor('a g[b]', { active: 'g', tool: 'select' }), before = drawing(s);
    s.canvas.enterTransformMode();
    s.canvas.setTransformValue('flipV', true);
    s.canvas.commitTransform();
    // It is the same turned over, being a rectangle of one colour.
    expect(steps(s)).toBe('');
    s.canvas.enterTransformMode();
    s.canvas.setTransformValue('width', 100);
    s.canvas.commitTransform();
    expect(steps(s)).toBe('patch');
    await goesBack(s, before);
  });

  it('takes the arrow keys, and doesn\'t do what only pixels are for', async () => {
    const s = await open(), before = drawing(s);
    s.canvas.enterTransformMode();
    s.key('ArrowRight');
    s.key('ArrowDown', { shiftKey: true });
    expect(s.box()!.slice(0, 2)).toEqual([23, 26]);
    const ask = 'Choose one layer to move its pixels';
    for (const run of [() => s.canvas.copySelection(), () => s.canvas.cutSelection(), () => s.canvas.duplicateInPlace(), () => s.canvas.deleteSelection()]) {
      s.c._selectionTool.hush();
      run();
      expect([s.canvas.isTransformActive(), s.message(), steps(s)]).toEqual([true, ask, '']);
    }
    expect(s.canvas.getSelectedImage()).toBeNull();
    s.key('Enter');
    expect(steps(s)).toBe('move');
    await goesBack(s, before);
  });

  it('has corners that only resize it, whatever is held', async () => {
    const s = await open();
    s.canvas.enterTransformMode();
    const [x, y, w, h] = s.box()!;
    s.send('Down', x + w, y + h, { ctrlKey: true });
    s.send('Move', x + w + 10, y + h + 4, { ctrlKey: true });
    s.send('Up', x + w + 10, y + h + 4, { ctrlKey: true });
    expect([s.box()!.slice(0, 4), s.c._transformManager.inPerspective]).toEqual([[x, y, w + 10, h + 4], false]);
  });

  it('ends the selection of everything with it, in the same step', async () => {
    const s = await open(), all = Mask.rect(W, H, { x: 0, y: 0, w: W, h: H });
    s.canvas.setSelection(all);
    s.canvas.enterTransformMode();
    s.canvas.setTransformValue('width', 100);
    s.canvas.commitTransform();
    expect([steps(s), s.canvas.selection]).toEqual(['selection several', null]);
    s.canvas.undo();
    expect(s.canvas.selection).toBe(all);
  });

  it('is hidden, says so and does nothing', async () => {
    const s = await cornered('a g[b]', { active: 'g', tool: 'move', change: { g: { visible: false } } });
    s.drag(40, 30, 9, 0);
    const said = s.message();
    s.c._selectionTool.hush();
    s.canvas.enterTransformMode();
    expect([said, s.message(), steps(s), s.canvas.isTransformActive()]).toEqual([said, said, '', false]);
    expect(said).toMatch(/hidden/);
  });

  it('is stored as it was while it is dragged or waits for its ✓, and loses no more than that', async () => {
    const s = await open(), before = drawing(s);
    s.canvas.enterTransformMode();
    s.canvas.setTransformValue('rotation', 90);
    expect(s.canvas.hasInteractionInProgress()).toBe(true);
    s.app._markDirty();
    await s.save();
    expect(drawing(await s.reload())).toEqual(before);
    s.canvas.commitTransform();
    await s.save();
    expect(drawing(await s.reload())).toEqual(drawing(s));
    s.canvas.undo();
    s.tool('move');
    s.send('Down', 40, 30);
    s.send('Move', 60, 40);
    s.app._markDirty();
    await s.save();
    expect(drawing(await s.reload())).toEqual(before);
    s.send('Up', 60, 40);
    expect(s.types().at(-1)).toBe('move');
  });

  it('is back where it was if letting go of it runs out of memory at any point', async () => {
    const s = await open('move');
    runsShort(s, () => s.drag(40, 30, 20, 10), { canvas: 1, read: 6, mask: 8 }, { after: () => expect(s.c._move).toBeNull() });
  });

  it('goes on waiting for its ✓ if that runs out of memory at any point', async () => {
    const s = await open();
    // (Of its four masks the first ones are there already as the third time comes.)
    runsShort(s, () => s.canvas.commitTransform(), { canvas: 1, read: 3, mask: 3 }, {
      before() {
        if (s.canvas.isTransformActive()) return;
        s.canvas.enterTransformMode();
        s.canvas.setTransformValue('rotation', 90);
      },
      after: () => expect([s.canvas.isTransformActive(), s.box()![4]]).toEqual([true, 90]),
    });
  });

  it('is called off by what ends it, if there is no memory to do it', async () => {
    const s = await open(), before = drawing(s);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const end of [() => s.canvas.undo(), () => s.ctx().setActiveLayer('a')]) {
      s.canvas.enterTransformMode();
      s.canvas.setTransformValue('rotation', 90);
      const failing = failCanvas(1, W, H);
      end();
      failing.restore();
      expect([s.canvas.isTransformActive(), steps(s), s.message()]).toEqual([false, '', NO_MEMORY]);
      expect({ ...drawing(s), activeLayerId: 'g' }).toEqual(before);
    }
  });
});
