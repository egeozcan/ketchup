import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LayerCommand } from '../src/components/layer-commands.ts';
import { newLayerMask } from '../src/engine/layer-mask.ts';
import { Mask } from '../src/engine/mask.ts';
import { ellipsePoints, rasterise } from '../src/engine/mask-ops.ts';
import { isPixelLayer, type Layer } from '../src/types.ts';
import { hashImageData } from '../src/utils/image-diff.ts';
import { LongWork } from '../src/utils/before-long-work.ts';
import { covers } from './editor.ts';
import { installStreams } from './helpers.ts';
import { installPixelCanvas, limitCanvases } from './pixel-canvas.ts';
import { stroke } from './selection-editor.ts';
import { H, picture, stackEditor, stackNames, W, type StackEditor } from './stack-editor.ts';

// What takes long waits for its sign to be painted. Whatever comes in that gap
// finds the drawing as if it had been done at once, with the real app and
// canvas, and gives what it would have given then.

beforeEach(() => {
  installStreams();
  installPixelCanvas({ matrices: true });
  // No frame is ever painted here: only what comes has the waiting work done.
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  // Nothing here can make a PNG, which a small opaque patch would be stored as.
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(done => done(new Blob([new Uint8Array(1 << 20)], { type: 'image/png' })));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const work = (s: Pick<StackEditor, 'app'>) => s.app._longWork as LongWork;

const short = (text: string) => [...text].reduce((hash, c) => Math.imul(hash ^ c.charCodeAt(0), 0x01000193), 0x811c9dc5);

/** All there is of a drawing, by the names of its layers: ids are made up on the way. */
function all(s: StackEditor) {
  const { layers, documentWidth, documentHeight, activeTool, editMask } = s.app._state;
  return {
    size: [documentWidth, documentHeight], names: stackNames(s), activeTool, editMask, selected: covers(s.canvas.selection), floats: s.box(),
    layers: layers.map((l: Layer) => [
      l.name, l.visible, l.opacity, l.blendMode, l.mask && short(covers(l.mask.mask)!),
      isPixelLayer(l) ? hashImageData(l.canvas.getContext('2d')!.getImageData(0, 0, l.canvas.width, l.canvas.height)) : null,
    ]),
    steps: s.types(), at: s.canvas.getHistoryIndex(), picture: hashImageData(new ImageData(picture(s), documentWidth, documentHeight)),
  };
}

const setUp = (tool: 'pencil' | 'select' = 'pencil') => stackEditor('paper a g[b c]', { active: 'g', tool, change: {
  a: { mask: { ...newLayerMask(W, H, null, true), mask: rasterise(W, H, ellipsePoints({ x: 10, y: 5, w: 70, h: 60 }), true) } } as Partial<Layer>,
} });
/** Has the group turned, which is still to be put down. */
function turn(s: StackEditor) {
  s.ctx().setActiveLayer('g');
  s.canvas.enterTransformMode();
  s.canvas.setTransformValue('rotation', 90);
}
const layerCommand = (command: LayerCommand, on: string) => (s: StackEditor) => {
  s.ctx().layerCommand(command, [on]);
};

/** What can take long, and what there is before it. */
const LONG: Record<string, { before?: (s: StackEditor) => void; does: (s: StackEditor) => unknown }> = {
  'a turned group put down': { before: turn, does: s => s.canvas.acceptTransform() },
  'Enter with a turned group': { before: turn, does: s => s.key('Enter') },
  'another tool with a turned group': { before: turn, does: s => s.tool('eraser') },
  'the lasso by key with a turned group': { before: turn, does: s => s.key('l') },
  'another layer with a turned group': { before: turn, does: s => s.ctx().setActiveLayer('a') },
  'Undo with a turned group': { before: turn, does: s => s.canvas.undo() },
  'Undo of a merge': { before: layerCommand('merge', 'g'), does: s => s.canvas.undo() },
  'Redo of a merge': { before: s => { layerCommand('merge', 'g')(s); s.canvas.undo(); }, does: s => s.canvas.redo() },
  'turning the image': { does: s => s.ctx().imageCommand('rotate-right') },
  'flipping the image with a turned group': { before: turn, does: s => s.ctx().imageCommand('flip-horizontal') },
  'cropping': { before: s => { s.tool('crop'); s.c._cropRect = { x: 10, y: 5, w: 80, h: 70 }; }, does: s => s.canvas.commitCrop() },
  'merging a group': { does: layerCommand('merge', 'g') },
  'merging all that is visible': { does: layerCommand('merge-visible', 'g') },
  'flattening': { does: layerCommand('flatten', 'g') },
  'duplicating': { does: layerCommand('duplicate', 'g') },
  'deleting': { does: layerCommand('delete', 'g') },
  'applying a mask': { does: layerCommand('apply-mask', 'a') },
  'clearing all': { does: s => s.ctx().clearCanvas(true) },
};

/** What can come in the gap. */
const COMES: Record<string, (s: StackEditor) => unknown> = {
  'nothing, but for a frame': s => work(s).runWaiting(),
  'Undo': s => s.canvas.undo(),
  'Redo': s => s.canvas.redo(),
  'a key': s => s.key('z', { ctrlKey: true }),
  'a press': s => {
    s.send('Down', 10, 20);
    s.send('Move', 30, 30);
    s.send('Move', 50, 40);
    // (This canvas draws no round dabs: see `stroke`.)
    const box = s.c._drawing && s.c._engine.getDirtyBounds();
    if (box) s.c._engine._bufferPool.current.getContext('2d').fillRect(box.x + 3, box.y + 3, box.w - 6, box.h - 6);
    s.send('Up', 50, 40);
  },
  'a command': s => s.ctx().renameLayer('paper', 'Another name'),
  'another long one': s => s.ctx().imageCommand('rotate-left'),
  'a save': s => s.save(),
  'an export': s => { s.canvas.finishStroke(); return picture(s); },
  'another project': s => s.app._beginSwitch(++s.app._switchRequest),
  'a hand-over': s => s.app._handOver(s.project.id),
  'the end of all work': s => s.canvas.finishWork(),
  'a question whether it is modified': s => s.app.modified,
};

/** Everything comes in the gap of these; in that of the others, which are done in the same ways, only some of it. */
const WITH_ALL = ['a turned group put down', 'Undo of a merge', 'turning the image', 'merging a group'];
const SOME = ['nothing, but for a frame', 'Undo', 'a press', 'the end of all work'];

describe('whatever comes before the sign is painted', () => {
  it.each(Object.keys(LONG))('after %s gives what it would have without one', async name => {
    const { before, does } = LONG[name];
    for (const [what, comes] of Object.entries(COMES)) {
      if (!WITH_ALL.includes(name) && !SOME.includes(what)) continue;
      const [quick, slow] = [await setUp(), await setUp()];
      work(quick).from = Infinity;
      for (const s of [quick, slow]) before?.(s);
      const was = all(slow);
      work(slow).from = 0;
      void does(slow);
      expect(work(slow).waiting, what).toBe(true);
      // There is nothing in between: it is as it was.
      expect(all(slow), what).toEqual(was);
      await comes(slow);
      work(slow).runWaiting();
      void does(quick);
      await comes(quick);
      expect(all(slow), what).toEqual(all(quick));
      if (what === SOME[0]) expect(all(slow)).not.toEqual(was);
      for (const s of [quick, slow]) s.canvas.undo();
      work(slow).runWaiting();
      expect(all(slow), `${what}, undone`).toEqual(all(quick));
    }
  }, 20_000);

  it('is forgotten as the page goes, as if nobody had asked', async () => {
    for (const { before, does } of Object.values(LONG)) {
      const s = await setUp();
      before?.(s);
      const floats = s.canvas.isTransformActive();
      const was = all(s);
      work(s).from = 0;
      void does(s);
      s.app._ownsProject = () => false;
      s.app._onPageHide();
      expect(work(s).waiting).toBe(false);
      expect(all(s)).toEqual(was);
      expect(s.canvas.isTransformActive()).toBe(floats);
    }
  });
});

describe('the sign', () => {
  const says = (s: StackEditor) => s.app._doing;

  it('says what is being done, and goes with it', async () => {
    const expected: Record<string, string> = {
      'a turned group put down': 'Transforming\u2026', 'another tool with a turned group': 'Transforming\u2026', 'another layer with a turned group': 'Transforming\u2026',
      'Undo of a merge': 'Undoing\u2026', 'Redo of a merge': 'Redoing\u2026', 'turning the image': 'Turning the image\u2026',
      'flipping the image with a turned group': 'Flipping the image\u2026', 'cropping': 'Cropping\u2026', 'merging a group': 'Merging\u2026',
      'flattening': 'Merging\u2026', 'duplicating': 'Duplicating\u2026', 'deleting': 'Deleting\u2026', 'applying a mask': 'Applying the mask\u2026', 'clearing all': 'Clearing\u2026',
    };
    for (const [name, label] of Object.entries(expected)) {
      const s = await setUp();
      LONG[name].before?.(s);
      work(s).from = 0;
      void LONG[name].does(s);
      expect(says(s), name).toBe(label);
      work(s).runWaiting();
      expect(says(s), name).toBeNull();
    }
  });

  it('is there from eight million pixels on, by what is gone through', async () => {
    // As many layers and pixels as were measured: what only puts pixels back takes a third as long.
    const s = await setUp(), sizes: number[] = [];
    vi.spyOn(work(s), 'soon').mockImplementation((_label, does, size) => {
      sizes.push(size);
      return does();
    });
    const size = (does: () => unknown) => { sizes.length = 0; void does(); return Math.max(...sizes); }, page = W * H;
    expect(size(() => s.ctx().imageCommand('rotate-right'))).toBe(4 * page);
    expect(size(() => s.canvas.undo())).toBeCloseTo(4 / 3 * page);
    expect(size(() => s.canvas.redo())).toBeCloseTo(4 / 3 * page);
    s.canvas.undo();
    expect(size(() => s.ctx().layerCommand('merge', ['g']))).toBe(2 * page);
    // The one it became goes, the two it was made of are back.
    expect(size(() => s.canvas.undo())).toBeCloseTo(2 / 3 * page);
    expect(size(() => s.ctx().layerCommand('flatten'))).toBe(4 * page);
    s.canvas.undo();
    expect(size(() => s.ctx().layerCommand('duplicate', ['g']))).toBeCloseTo(2 / 3 * page);
    s.canvas.undo();
    // A turn goes through where the pixels were and where they come to be, a tool chosen then too; what is only moved is much quicker.
    expect(size(() => s.tool('eraser'))).toBe(0);
    expect(size(() => s.ctx().renameLayer('a', 'Another'))).toBe(-Infinity);
    turn(s);
    const turned = s.canvas.unfinishedPixels;
    expect(turned).toBeGreaterThan(2 * 50 * 40);
    expect(turned).toBeLessThan(2 * page);
    expect(size(() => s.tool('pencil'))).toBe(turned);
    s.ctx().setActiveLayer('g');
    s.canvas.enterTransformMode();
    expect(s.canvas.unfinishedPixels).toBe(0);
    s.canvas.setTransformValue('x', s.canvas.getTransformValues()!.x + 7);
    expect(s.canvas.unfinishedPixels).toBeCloseTo(2 / 10 * page);
    s.canvas.finishWork();
    // A stroke is a small step.
    s.ctx().setActiveLayer('a');
    stroke(s, [10, 20], [30, 25]);
    expect(size(() => s.canvas.undo())).toBeLessThan(page / 3);
  });
});

describe('why it could not be done', () => {
  it('is said at once where that is known, and nothing waits', async () => {
    const s = await setUp();
    work(s).from = 0;
    s.app._readOnly = true;
    expect(s.app._transformDocument({ type: 'rotate', clockwise: true })).toBe('This image can\u2019t be changed here right now.');
    s.app._readOnly = false;
    expect(s.app._transformDocument({ type: 'scale', width: 20000, height: 20000, smooth: true })).toMatch(/at most|too large|pixels/);
    s.ctx().layerCommand('merge', ['paper']);
    expect(s.message()).toBe('There is no layer below to merge with');
    expect(work(s).waiting).toBe(false);
    expect(s.types()).toEqual([]);
  });

  it('comes with the answer where only the work finds it out: in a notice, with nothing changed', async () => {
    const s = await setUp(), was = all(s);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    work(s).from = 0;
    // (One of the new size is tried as it is asked for.)
    s.ctx().imageCommand('rotate-right');
    limitCanvases(0, canvas => canvas.width === H && canvas.height === W);
    work(s).runWaiting();
    await Promise.resolve();
    await Promise.resolve();
    expect(s.app._notice).toBe(`This browser can\u2019t make an image of ${H} \u00d7 ${W} pixels with these layers. Nothing was changed.`);
    expect(all(s)).toEqual(was);
  });
});

it('keeps what is selected in the order it was asked for', async () => {
  const s = await setUp();
  work(s).from = 0;
  s.ctx().layerCommand('merge', ['g']);
  // As a selection that is worked out gets there.
  s.canvas.setSelection(Mask.rect(W, H, { x: 1, y: 2, w: 30, h: 20 }));
  expect(s.types()).toEqual(['stack', 'selection']);
});
