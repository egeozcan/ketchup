import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newLayerMask } from '../src/engine/layer-mask.ts';
import { Mask } from '../src/engine/mask.ts';
import type { MockBackend } from '../src/storage/testing/mock-backend.ts';
import type { ProjectStateRecord } from '../src/storage/types.ts';
import type { Layer, LayerMask } from '../src/types.ts';
import { storedEditor } from './editor.ts';
import { installStreams, makeLayer } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { stroke } from './selection-editor.ts';
import { drawing, H, stackEditor, W, type StackEditor } from './stack-editor.ts';

// Masks as they are painted on, saved and opened again: what is written, and
// that a mask and history agree, also while something floats on one.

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

/** Half shown, half hidden. */
const half = (): LayerMask => ({ ...newLayerMask(W, H, null, true), mask: Mask.rect(W, H, { x: 0, y: 0, w: 60, h: 90 }) });
const blobs = (s: { backend: unknown }) => ((s.backend as MockBackend).blobs as unknown as { _blobs: Map<string, Blob> })._blobs;
/** The blobs written since `before`, but for the project's picture. */
const written = async (s: Pick<StackEditor, 'backend' | 'project'>, before: Set<string>) => {
  const thumbnail = (await s.backend.projects.list()).find(({ id }) => id === s.project.id)?.thumbnailRef;
  return [...blobs(s).keys()].filter(ref => !before.has(ref) && ref !== thumbnail);
};
const refs = (s: { backend: unknown }) => new Set(blobs(s).keys());
const maskOf = (s: Pick<StackEditor, 'app'>, id = 'a') => s.app._state.layers.find((l: Layer) => l.id === id).mask as LayerMask;

const editor = async (options: Parameters<typeof stackEditor>[1] = {}, text = 'a b') => {
  const s = await stackEditor(text, { active: 'a', tool: 'pencil', change: { a: { mask: half() } }, ...options });
  s.ctx().editMask(options.active ?? 'a', true);
  await s.save();
  return s;
};

/** What was reloaded is as the editor is, its history included. */
async function agrees(s: StackEditor) {
  const next = await s.reload();
  expect(drawing(next)).toEqual(drawing(s));
  expect(next.types()).toEqual(s.types());
  return next;
}

describe('saving what was painted on a mask', () => {
  it('writes that mask and the step, and no layer', async () => {
    const s = await editor(), layers = (await s.state()).layers, before = refs(s);
    s.c._syncMask();
    const read = vi.spyOn(s.app._state.layers[0].canvas.getContext('2d'), 'getImageData');
    stroke(s, [20, 20], [50, 20]);
    // (Whether any of it shows is asked of the paint on a layer alone.)
    expect(read).not.toHaveBeenCalled();
    await s.save();
    expect(read).not.toHaveBeenCalled();
    const now = (await s.state()).layers;
    expect(now.map(l => (l as { imageBlobRef?: string }).imageBlobRef)).toEqual(layers.map(l => (l as { imageBlobRef?: string }).imageBlobRef));
    // A block of the mask, and before and after of the step.
    expect((await written(s, before)).length).toBe(3);
    await agrees(s);
  });

  it('writes one block of a large one', async () => {
    const width = 1100, height = 20;
    const s = await storedEditor(() => {
      const mask = Mask.tiles(width, height, Array.from({ length: 5 }, () => new Uint8Array(256 * 256).map((_, i) => i % 256)));
      return [makeLayer(width, height, { id: 'a', name: 'a', mask: { ...newLayerMask(width, height, null, false), mask } })];
    });
    s.app._state = { ...s.app._state, activeTool: 'rectangle', useFill: true, editMask: true };
    s.app._markDirty();
    await s.save();
    const saved = (await s.state()).layers[0].mask!, before = refs(s), c = s.canvas as any;
    expect(saved.blocks.length).toBe(2);
    s.canvas.setSelection(Mask.rect(width, height, { x: 1050, y: 2, w: 10, h: 10 }));
    s.canvas.fillSelection();
    expect(c._history.at(-1).onMask).toBe(true);
    await s.save();
    const next = (await s.state()).layers[0].mask!;
    expect([next.blocks[0], next.blocks[1] === saved.blocks[1]]).toEqual([saved.blocks[0], false]);
    // The block, the step's two images, and nothing of the layer.
    expect((await written(s, before)).length).toBe(3);
    const { app } = await s.reload();
    expect([maskOf({ app }).mask.at(1055, 5), maskOf({ app }).mask.at(1045, 5)]).toEqual([0, 1045 % 256]);
  });

  it('writes nothing of a mask that is only turned off and on', async () => {
    const s = await editor(), before = refs(s);
    s.ctx().layerCommand('toggle-mask');
    await s.save();
    expect([await written(s, before), (await s.state()).layers[0].mask!.enabled]).toEqual([[], false]);
    await agrees(s);
  });

  it('is there after every kind of step, taken back or not', async () => {
    const s = await editor();
    stroke(s, [20, 20], [50, 20]);
    s.ctx().layerCommand('invert-mask');
    s.ctx().clearCanvas();
    s.ctx().layerCommand('add-hiding-mask', ['b']);
    s.ctx().layerCommand('apply-mask', ['b']);
    s.ctx().layerCommand('delete-mask', ['a']);
    s.canvas.undo();
    s.canvas.undo();
    await s.save();
    expect(s.types()).toEqual(['patch', 'mask', 'mask', 'mask', 'patch', 'mask']);
    const next = await agrees(s);
    for (let i = 0; i < 4; i++) {
      s.canvas.undo();
      (next.canvas as unknown as StackEditor['canvas']).undo();
      expect(drawing(next)).toEqual(drawing(s));
    }
    for (let i = 0; i < 6; i++) {
      s.canvas.redo();
      next.canvas.redo();
      expect(drawing(next)).toEqual(drawing(s));
    }
  });

  it('leaves out a step whose mask can\'t be had, with all before it', async () => {
    const soft = Mask.tiles(W, H, [new Uint8Array(256 * 256).map((_, i) => i % 256)]);
    const s = await editor({ change: { a: { mask: { ...half(), mask: soft } } } });
    s.ctx().layerCommand('invert-mask');
    stroke(s, [20, 20], [50, 20]);
    await s.save();
    const [entry] = await s.records(), ref = (entry.entry as unknown as { before: { mask: { blobRef: string } } }).before.mask.blobRef;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    blobs(s).set(ref, new Blob(['not a mask']));
    const next = await s.reload();
    expect(next.types()).toEqual(['patch']);
    expect(drawing(next)).toEqual(drawing(s));
  });

  it('starts with the layer edited when it is opened again, and stores a picture of the drawing', async () => {
    const s = await editor();
    s.ctx().setMaskColor('#777777');
    s.app._state = { ...s.app._state, strokeColor: '#123456' };
    s.ctx().layerCommand('show-mask');
    s.canvas.composite();
    expect(s.canvas.showsMaskAlone).toBe(true);
    stroke(s, [20, 20], [50, 20]);
    // (What that draws is reduced, which only a browser's canvas can do.)
    const small = vi.spyOn(s.canvas, 'drawSmall');
    await s.save();
    expect(small).toHaveBeenCalledTimes(1);
    s.ctx().layerCommand('show-mask');
    stroke(s, [20, 40], [50, 40]);
    await s.save();
    expect(small).toHaveBeenCalledTimes(1);
    const state = await s.state() as ProjectStateRecord & Record<string, unknown>;
    expect(['editMask', 'maskColor', 'maskAlone'].filter(key => key in state || key in (state.toolSettings ?? {}))).toEqual([]);
    const { app } = await s.reload();
    expect([app._state.editMask, app._state.maskAlone, app._state.strokeColor]).toEqual([false, false, '#123456']);
  });
});

describe('a save while something floats on a mask', () => {
  const lifted = (s: StackEditor) => { s.select(10, 10, 20, 20); s.tool('select'); s.canvas.enterTransformMode(); };
  const pasted = (s: StackEditor) => {
    s.select(50, 10, 20, 20);
    s.canvas.copySelection();
    s.canvas.pasteSelection();
  };
  const cases: [string, (s: StackEditor) => void][] = [
    ['lifted and moved', s => { lifted(s); s.canvas.setTransformValue('x', 80); }],
    ['lifted and turned', s => { lifted(s); s.canvas.setTransformValue('x', 80); s.canvas.setTransformValue('flipH', true); }],
    ['all of it', s => { s.canvas.enterTransformMode(); s.canvas.setTransformValue('x', 30); }],
    ['pasted', s => { pasted(s); }],
    ['pasted and moved', s => { pasted(s); s.canvas.setTransformValue('x', 5); }],
  ];

  it.each(cases)('stores it as its commit leaves it, which then has nothing to store: %s', async (_, float) => {
    const s = await editor(), pixels = (await s.state()).layers;
    float(s);
    const held = maskOf(s);
    s.app._markDirty();
    await s.save();
    // Nothing is committed here.
    expect([s.canvas.isTransformActive(), maskOf(s) === held]).toEqual([true, true]);
    const stored = await s.reload(), before = refs(s);
    expect((await s.state()).layers.map(l => (l as { imageBlobRef?: string }).imageBlobRef)).toEqual(pixels.map(l => (l as { imageBlobRef?: string }).imageBlobRef));
    s.canvas.commitTransform();
    expect(drawing(stored)).toEqual(drawing(s));
    expect(stored.types()).toEqual(s.types());
    await s.save();
    expect(await written(s, before)).toEqual([]);
    // The step takes it back in both.
    s.canvas.undo();
    stored.canvas.undo();
    expect(drawing(stored)).toEqual(drawing(s));
  });

  it('stores nothing of an unmoved lift but the drawing as it is', async () => {
    const s = await editor(), whole = drawing(s), before = refs(s);
    lifted(s);
    s.app._markDirty();
    await s.save();
    const { app, canvas, types } = await s.reload();
    expect(drawing({ app, canvas }).layers).toEqual(whole.layers);
    expect([types(), (await written(s, before)).length]).toEqual([['selection'], 0]);
  });

  it('stores another one once that has moved on', async () => {
    const s = await editor();
    lifted(s);
    s.canvas.setTransformValue('x', 80);
    await s.save();
    s.canvas.setTransformValue('x', 70);
    s.app._markDirty();
    await s.save();
    const stored = await s.reload();
    s.canvas.commitTransform();
    expect(drawing(stored)).toEqual(drawing(s));
    s.canvas.undo();
    s.canvas.redo();
    await s.save();
    await agrees(s);
  });

  it('on a group\'s and an adjustment\'s mask does so too', async () => {
    for (const id of ['g', 'adj']) {
      const s = await editor({ active: id, change: { [id]: { mask: half() } } }, 'a g[b] adj');
      lifted(s);
      s.canvas.setTransformValue('x', 80);
      await s.save();
      const stored = await s.reload();
      s.canvas.commitTransform();
      expect(drawing(stored)).toEqual(drawing(s));
    }
  });
});
