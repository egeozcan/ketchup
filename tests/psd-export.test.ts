import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newLayerMask } from '../src/engine/layer-mask.ts';
import { Mask } from '../src/engine/mask.ts';
import { combine } from '../src/engine/mask-ops.ts';
import { writePsd } from '../src/engine/psd/index.ts';
import type { Layer, LayerMask } from '../src/types.ts';
import { EXPORT_FORMATS } from '../src/utils/export-image.ts';
import { installStreams, readBlob } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { openedFlat } from './psd-opened.ts';
import { stroke } from './selection-editor.ts';
import { apart, drawing, H, picture, stackEditor, W, type StackEditor } from './stack-editor.ts';

// A PSD of what is on the screen in the real app and canvas, whatever is going
// on there: the very file there would be once that is done.

beforeEach(() => {
  installStreams();
  installPixelCanvas({ matrices: true });
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done, type) => done(new Blob([new Uint8Array(1 << 14)], { type })));
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const mask = (x: number, y: number, w: number, h: number): LayerMask => newLayerMask(W, H, Mask.rect(W, H, { x, y, w, h }), false);
/** Neither the same turned over. */
const twoParts = (): LayerMask => newLayerMask(W, H, combine(Mask.rect(W, H, { x: 10, y: 10, w: 40, h: 40 }), Mask.rect(W, H, { x: 30, y: 10, w: 40, h: 20 }), 'add')!, false);
const bytesOf = async (file: Blob) => new Uint8Array(await readBlob(file));
const psdOf = async (s: StackEditor) => bytesOf((await writePsd(s.canvas.drawingAsShown()))!);
/** Whether two files are the same. (A comparison of all their bytes takes long.) */
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((value, i) => value === b[i]);
/** With a corner of b in another colour, or turned over it would be the same. */
async function cornered(...args: Parameters<typeof stackEditor>) {
  const s = await stackEditor(...args), b = s.app._state.layers.find((l: Layer) => l.id === 'b')!;
  b.canvas.getContext('2d')!.putImageData(new ImageData(Uint8ClampedArray.from({ length: 9 * 7 * 4 }, (_, i) => [10, 250, 90, 255][i % 4]), 9, 7), 22, 16);
  return s;
}
/** What the drawing looks like on white is what the file shows as a whole. */
async function looksIt(s: StackEditor, file: Blob) {
  const { result: { picture } } = await openedFlat(file), shown = s.canvas.renderFlattened('#ffffff').getContext('2d')!.getImageData(0, 0, W, H).data;
  expect([picture!.width, picture!.height]).toEqual([W, H]);
  expect(picture!.data.every((value, i) => value === shown[i])).toBe(true);
}

/** While `begin` has begun something, the file is what it is after `finish`, and nothing of the drawing has changed for it. */
async function isAsDone(s: StackEditor, begin: () => void, finish: () => void) {
  const before = await psdOf(s);
  begin();
  const steps = s.steps(), was = drawing(s), under = await psdOf(s);
  await looksIt(s, new Blob([under as BlobPart]));
  expect([s.steps(), drawing(s)]).toEqual([steps, was]);
  finish();
  expect(same(under, await psdOf(s))).toBe(true);
  return !same(before, under);
}

const BENT: [string, (s: StackEditor) => void][] = [
  ['moved', s => s.canvas.nudgeSelection(7, -5)],
  ['turned over', s => s.canvas.setTransformValue('flipH', true)],
  ['twice as large', s => s.canvas.setTransformValue('width', s.canvas.getTransformValues()!.width * 2)],
];

describe('the PSD of what is on the screen', () => {
  it('shows as a whole what filters make of it, which its layers can\'t have', async () => {
    const s = await stackEditor('a+blur g[b cells] c', { active: 'b', change: { c: { blendMode: 'multiply' } } }), without = await stackEditor('a g[b] c', { change: { c: { blendMode: 'multiply' } } });
    await looksIt(s, new Blob([await psdOf(s) as BlobPart]));
    expect(apart(picture(s), picture(without))).toBeGreaterThan(40);
  });

  it.each(BENT)('has a float on its layer, %s', async (_, change) => {
    const s = await cornered('a b c', { active: 'b', tool: 'select', change: { b: { opacity: 0.6 }, c: { blendMode: 'multiply' } } });
    const lift = () => {
      s.canvas.enterTransformMode();
      change(s);
    };
    expect(await isAsDone(s, lift, () => s.canvas.commitTransform())).toBe(true);
  });

  it.each(BENT)('has a layer and the mask linked to it, %s', async (_, change) => {
    const s = await cornered('a b c', { active: 'b', tool: 'select', change: { b: { mask: twoParts() } } });
    const lift = () => {
      s.canvas.enterTransformMode();
      change(s);
    };
    expect(await isAsDone(s, lift, () => s.canvas.commitTransform())).toBe(true);
  });

  it.each(BENT)('has a mask alone, %s', async (_, change) => {
    const s = await cornered('a b c', { active: 'b', tool: 'select', change: { b: { mask: twoParts() } } });
    s.ctx().editMask('b', true);
    const lift = () => {
      s.canvas.enterTransformMode();
      change(s);
    };
    expect(await isAsDone(s, lift, () => s.canvas.commitTransform())).toBe(true);
  });

  it.each(BENT)('has a whole group, %s', async (_, change) => {
    const s = await cornered('a g[b c] d', { active: 'g', tool: 'select', change: { c: { mask: mask(40, 30, 30, 30) }, g: { mask: mask(20, 10, 60, 60) } } });
    const lift = () => {
      s.canvas.enterTransformMode();
      change(s);
    };
    expect(await isAsDone(s, lift, () => s.canvas.commitTransform())).toBe(true);
  });

  it('is of the layer itself where what was lifted is where it was', async () => {
    const s = await stackEditor('a b', { active: 'b', tool: 'select' });
    expect(await isAsDone(s, () => s.canvas.enterTransformMode(), () => s.canvas.commitTransform())).toBe(false);
  });

  it('has the opacity a slider stands at', async () => {
    const s = await stackEditor('a b', { active: 'b' });
    expect(await isAsDone(s, () => s.ctx().setLayerOpacity('b', 0.3, false), () => s.ctx().setLayerOpacity('b', 0.3, true))).toBe(true);
  });

  it('is what was there before a drag that isn\u2019t done', async () => {
    const s = await stackEditor('a b', { active: 'b', tool: 'move' }), before = await psdOf(s);
    s.send('Down', 30, 30);
    s.send('Move', 45, 35);
    expect(same(await psdOf(s), before)).toBe(true);
    s.send('Up', 45, 35);
    expect(same(await psdOf(s), before)).toBe(false);
  });
});

describe('exportImage as image/vnd.adobe.photoshop', () => {
  const type = EXPORT_FORMATS.psd.mime;
  /** Has `change` happen once as the file is being written. */
  function whileWriting(s: StackEditor, change: () => void) {
    const real = s.canvas.drawingAsShown.bind(s.canvas), taken = vi.spyOn(s.canvas, 'drawingAsShown');
    taken.mockImplementationOnce(() => {
      const drawing = real();
      void Promise.resolve().then(change);
      return drawing;
    });
    return taken;
  }
  const open = async (options: Parameters<typeof stackEditor>[1] = {}) => {
    const s = await stackEditor('a b', { active: 'b', ...options });
    s.app._resolveReady(); // As connecting the editor, which the harness doesn't, would.
    return s;
  };

  it('gives the layers, with a float put down, and is what markSaved goes by', async () => {
    const s = await open({ tool: 'select' });
    s.fill(3, 3, 10, 10, [10, 200, 30, 255]);
    s.canvas.enterTransformMode();
    s.canvas.nudgeSelection(4, 0);
    expect(s.app.modified).toBe(true);
    const file = await s.app.exportImage({ type });
    expect(file.type).toBe(type);
    expect(s.canvas.isTransformActive()).toBe(false);
    await looksIt(s, file);
    expect(same(await bytesOf(file), await psdOf(s))).toBe(true);
    s.app.markSaved(file);
    expect(s.app.modified).toBe(false);
    // Of the file itself, not of what comes later.
    s.fill(3, 3, 5, 5, [1, 2, 3, 255]);
    s.app.markSaved(file);
    expect(s.app.modified).toBe(true);
  });

  it('is of one moment if the drawing is changed meanwhile, and marks that one', async () => {
    const s = await open({ tool: 'pencil' });
    const taken = whileWriting(s, () => { stroke(s, [20, 20], [60, 50]); });
    const file = await s.app.exportImage({ type });
    expect(taken).toHaveBeenCalledTimes(2);
    expect(s.steps()).toBe(1);
    expect(same(await bytesOf(file), await psdOf(s))).toBe(true);
    s.app.markSaved(file);
    expect(s.app.modified).toBe(false);
  });

  it.each<[string, (s: StackEditor) => void]>([
    ['a layer that is gone', s => s.ctx().layerCommand('delete')],
    ['another document size', s => s.app._transformDocument({ type: 'rotate', quarters: 1 })],
  ])('is of one moment with %s', async (_, change) => {
    const s = await open();
    whileWriting(s, () => change(s));
    const file = await s.app.exportImage({ type });
    expect(same(await bytesOf(file), await psdOf(s))).toBe(true);
  });

  it('takes no notice of what changes no pixel that was read', async () => {
    const s = await open(), whole = await psdOf(s);
    const taken = whileWriting(s, () => s.ctx().setActiveLayer('a'));
    expect(same(await bytesOf(await s.app.exportImage({ type })), whole)).toBe(true);
    expect(taken).toHaveBeenCalledTimes(1);
  });

  it('is the document it was asked of, not the one opened next', async () => {
    const s = await open({ tool: 'pencil' }), whole = await psdOf(s);
    vi.spyOn(s.app, '_showWholeDocument').mockResolvedValue(undefined);
    vi.spyOn(s.app, '_replaceDocument').mockImplementation(async () => { stroke(s, [20, 20], [60, 50]); });
    const [file] = await Promise.all([s.app.exportImage({ type }), s.app.newDocument(50, 50)]);
    expect(same(await bytesOf(file), whole)).toBe(true);
    expect(same(await psdOf(s), whole)).toBe(false);
  });

  it('is of all layers, whichever is active and hidden or not', async () => {
    const s = await stackEditor('a g[b c]', { change: { c: { visible: false } } }), one = await psdOf(s);
    s.ctx().setActiveLayer('c');
    expect(same(await psdOf(s), one)).toBe(true);
    expect(s.app._state.layers.map((l: Layer) => l.visible)).toEqual([true, true, false, true]);
  });
});
