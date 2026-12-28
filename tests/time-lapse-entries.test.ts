import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newLayerMask } from '../src/engine/layer-mask.ts';
import { Mask } from '../src/engine/mask.ts';
import { ellipsePoints, rasterise } from '../src/engine/mask-ops.ts';
import { isPixelLayer, type HistoryEntry, type Layer } from '../src/types.ts';
import { installStreams } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { stroke } from './selection-editor.ts';
import { H, W } from './stack-editor.ts';
import { offBy, recordedEditor, recorderOf, settled, type RecordedEditor } from './time-lapse-editor.ts';

// Whatever kind of step changes a drawing, its recording ends with it as it is
// then: after the step, its undo and its redo.

beforeEach(() => {
  installStreams();
  installPixelCanvas({ matrices: true });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

const layerOf = (s: RecordedEditor, id: string) => s.app._state.layers.find((l: Layer) => l.id === id) as Layer;
const imageOf = (s: RecordedEditor, id: string) => {
  const layer = layerOf(s, id);
  if (!isPixelLayer(layer)) throw new Error(`${id} has no pixels`);
  return layer.canvas.getContext('2d')!.getImageData(0, 0, layer.canvas.width, layer.canvas.height);
};

/** A step as older builds recorded it: all of a layer, before and after. */
function whole(s: RecordedEditor, type: 'draw' | 'transform') {
  const before = imageOf(s, 'f'), after = new ImageData(before.data.slice(), before.width, before.height);
  for (let i = 4 * (W * 30); i < 4 * (W * 40); i += 4) after.data.set([10, 200, 90, 255], i);
  (layerOf(s, 'f') as { canvas: HTMLCanvasElement }).canvas.getContext('2d')!.putImageData(after, 0, 0);
  s.c._pushHistoryEntry({ type, layerId: 'f', before, after });
}

const round = (x: number, y: number) => rasterise(W, H, ellipsePoints({ x, y, w: 40, h: 40 }), true);
const choose = (s: RecordedEditor, id: string) => { s.ctx().setActiveLayer(id); };
/** Paints on a layer without a step, before the recording has looked at it. */
const paint = (s: RecordedEditor, id: string, draw: (ctx: CanvasRenderingContext2D) => void) => {
  draw((layerOf(s, id) as { canvas: HTMLCanvasElement }).canvas.getContext('2d')!);
  s.c._bumpLayerRevisions({ type: 'draw', layerId: id });
};

type Step = (s: RecordedEditor) => void;
type Kind = HistoryEntry['type'];
interface Case {
  /** The layers, if it takes others, and what is done before it. */
  layers?: string;
  before?: Step;
  step: Step;
  /** Whether anything of it shows, if not. */
  shows?: false;
}

/** Layers without a group, whose steps are those of a list. */
const LIST = 'paper a b f';

/** What stands in `KINDS`, with filters that carry each change on, one of them for one layer and one within a group. */
const FILTERED = 'paper a+b g[c+d+blur h[e] cells] adj f blur2';

/** A step of every kind there is. A new kind doesn't compile until it is here. */
const KINDS: Record<Kind, Case> = {
  patch: { step: s => stroke(s, [70, 60], [100, 80]) },
  draw: { step: s => whole(s, 'draw') },
  transform: { step: s => whole(s, 'transform') },
  'add-layer': { step: s => s.ctx().addLayer(), shows: false },
  'delete-layer': { layers: LIST, step: s => s.ctx().layerCommand('delete', ['f']) },
  reorder: { layers: LIST, step: s => s.ctx().moveLayers(['paper'], { parent: null, above: 'f' }) },
  visibility: { step: s => s.ctx().setLayerVisibility('paper', false) },
  opacity: { step: s => s.ctx().setLayerOpacity('f', 0.3, true) },
  rename: { step: s => s.ctx().renameLayer('f', 'Another name'), shows: false },
  'blend-mode': { step: s => s.ctx().setLayerBlendMode('a', 'difference') },
  'alpha-lock': { step: s => s.ctx().setLayerAlphaLocked('f', true), shows: false },
  crop: { step: s => s.ctx().imageCommand('rotate-right') },
  merge: { layers: LIST, before: s => s.ctx().setLayerOpacity('f', 0.5, true), step: s => s.ctx().layerCommand('merge', ['f']), shows: false },
  mask: { before: s => s.select(20, 20, 60, 30), step: s => s.ctx().layerCommand('add-mask', ['f']) },
  move: { before: s => { choose(s, 'g'); s.tool('move'); }, step: s => s.drag(50, 40, 12, 9) },
  several: {
    before: s => { choose(s, 'g'); s.tool('select'); },
    step: s => {
      s.canvas.enterTransformMode();
      s.canvas.setTransformValue('rotation', 90);
      s.canvas.commitTransform();
    },
  },
  props: { step: s => s.ctx().layerCommand('clip', ['b']) },
  stack: { step: s => s.ctx().layerCommand('delete', ['g']) },
  selection: { step: s => s.select(20, 20, 30, 30), shows: false },
};

const withMask = (s: RecordedEditor, x: number, y: number) => {
  const layers = s.app._state.layers.map((l: Layer) => (l.id === 'f' ? { ...l, mask: { ...newLayerMask(W, H, null, false), mask: round(x, y) } } : l));
  s.app._state = { ...s.app._state, layers };
  choose(s, 'f');
};

/** Patches with more than the pixels of one place. */
const PATCHES: Record<string, Case & { has: (entry: HistoryEntry & { type: 'patch' }) => unknown }> = {
  'with several places, as a fill with symmetry has': {
    before: s => {
      // A box on either side of the line, each to be filled.
      paint(s, 'f', ctx => {
        ctx.fillStyle = '#ffee00';
        ctx.clearRect(0, 0, W, H);
        ctx.fillRect(10, 10, 20, 20);
        ctx.fillRect(W - 30, 10, 20, 20);
      });
      s.ctx().setSymmetry({ mode: 'horizontal' });
      s.tool('fill');
    },
    step: s => { s.click(20, 20); s.canvas.finishPendingFill(); },
    has: entry => (entry.parts?.length ?? 0) > 0,
  },
  'on a mask': {
    before: s => { withMask(s, 60, 30); s.ctx().editMask('f', true); s.tool('eraser'); },
    step: s => { stroke(s, [70, 10], [110, 60]); },
    has: entry => entry.onMask,
  },
  'of a layer of one colour, whose mask is moved with it': {
    before: s => { paint(s, 'f', ctx => { ctx.fillStyle = '#c04080'; ctx.fillRect(0, 0, W, H); }); withMask(s, 20, 20); s.tool('move'); },
    step: s => s.drag(40, 40, 30, 10),
    has: entry => entry.mask,
  },
  'with a mask that is applied': {
    before: s => withMask(s, 60, 40),
    step: s => s.ctx().layerCommand('apply-mask', ['f']),
    has: entry => entry.mask,
    shows: false,
  },
};

async function recorded(s: RecordedEditor) {
  s.c._composite(false);
  const recorder = await settled(s);
  expect(offBy(s)).toBeLessThanOrEqual(4);
  return recorder._records.reduce((sum: number, { frames }: { frames: number }) => sum + frames, 0) as number;
}

async function goesWith({ layers = 'paper a+b g[c+d h[e]] adj f', before, step, shows }: Case, last: (entry: HistoryEntry) => void) {
  const s = await recordedEditor(layers, { active: 'f', tool: 'pencil' });
  before?.(s);
  // (Some of that isn't a step, as it is here.)
  s.canvas.composite();
  const first = await recorded(s), steps = s.canvas.getHistoryIndex(), after = first + (shows ?? true ? 1 : 0);
  step(s);
  expect(s.canvas.getHistoryIndex()).toBe(steps + 1);
  last(s.canvas.getHistory()[s.canvas.getHistoryIndex()]);
  // A step like any other: the page isn't looked at all over for want of knowing where it stood.
  expect(recorderOf(s)._comparesWhole).toBe(false);
  expect(await recorded(s)).toBe(after);
  s.canvas.undo();
  expect(await recorded(s)).toBe(first);
  s.canvas.redo();
  expect(await recorded(s)).toBe(after);
  recorderOf(s).end();
}

describe('a recording ends with the drawing', () => {
  it.each(Object.entries(KINDS) as [Kind, Case][])('after a step of the kind %s, its undo and its redo', async (kind, how) => {
    await goesWith(how, entry => expect(entry.type).toBe(kind));
  });

  it.each((Object.entries(KINDS) as [Kind, Case][]).filter(([, { layers }]) => !layers))('after a step of the kind %s under filters that look around', async (kind, how) => {
    await goesWith({ ...how, layers: FILTERED }, entry => expect(entry.type).toBe(kind));
  });

  it.each(Object.entries(PATCHES))('after a patch %s', async (_what, { has, ...how }) => {
    await goesWith(how, entry => {
      expect(entry.type).toBe('patch');
      expect(has(entry as HistoryEntry & { type: 'patch' })).toBeTruthy();
    });
  });
});
