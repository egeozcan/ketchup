import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LayerCommand } from '../src/components/layer-commands.ts';
import { ADJUSTMENTS, isFilter } from '../src/engine/adjustments.ts';
import { GRADIENT_KINDS } from '../src/engine/gradient.ts';
import { baseOf, isShown, itemOf, stackTree } from '../src/engine/layer-tree.ts';
import { newLayerMask } from '../src/engine/layer-mask.ts';
import { Mask } from '../src/engine/mask.ts';
import { ellipsePoints, rasterise } from '../src/engine/mask-ops.ts';
import { LIQUIFY_WAYS } from '../src/engine/liquify.ts';
import { Rng } from '../src/engine/rng.ts';
import { renderStack } from '../src/engine/stack-renderer.ts';
import { liveSource } from '../src/engine/stack-source.ts';
import type { BlendMode } from '../src/engine/types.ts';
import { isPixelLayer, type Layer, type ToolType } from '../src/types.ts';
import { GRADIENTS } from '../src/utils/gradients.ts';
import { isUnseenStep } from '../src/utils/unseen-step.ts';
import { installStreams, makeCanvas } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { stroke } from './selection-editor.ts';
import { apart, drawing, H, picture, stackEditor, stackNames, W } from './stack-editor.ts';
import { isPartWay, offBy, recorderOf, settled, stored, switchRecording, taped } from './time-lapse-editor.ts';

// A long session with everything there is to a stack: groups, clipping, masks
// and adjustments, painted on, moved, turned, merged, cropped. After each step
// all of it is undone and done again, and now and then opened from what is
// stored, and is each time what it was. A time-lapse is recorded meanwhile, and
// ends each time with the drawing.

beforeEach(() => {
  installStreams();
  installPixelCanvas({ matrices: true });
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  // A small opaque patch is stored as PNG if that is less, and nothing here can make one: they are never less.
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(done => done(new Blob([new Uint8Array(1 << 20)], { type: 'image/png' })));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

const MODES: BlendMode[] = ['normal', 'multiply', 'screen', 'overlay', 'difference', 'luminosity'];
const COMMANDS: LayerCommand[] = [
  'add', 'duplicate', 'delete', 'group', 'ungroup', 'clip', 'merge', 'merge-visible', 'flatten', 'apply-filter',
  'add-mask', 'add-hiding-mask', 'switch-mask', 'toggle-mask', 'show-mask', 'invert-mask', 'link-mask', 'apply-mask', 'delete-mask',
];

/** The picture of the stack, made anew. */
function madeAnew(s: Session) {
  const { layers, documentWidth: w, documentHeight: h } = s.app._state, canvas = makeCanvas(w, h), ctx = canvas.getContext('2d')!;
  renderStack(ctx, stackTree(layers), { x: 0, y: 0, w, h }, liveSource(w, h, null, layers));
  return ctx.getImageData(0, 0, w, h).data.slice();
}

type Session = Pick<Awaited<ReturnType<typeof stackEditor>>, 'app' | 'canvas'>;

/** All that is to come back. Which layer is active, and what is selected, undo goes its own ways about; both sides of a step agree on them. */
const now = (s: Session) => ({ ...drawing(s), activeLayerId: null });

/** Goes through all of history and back, at whatever step it is, and gives what there was at each. */
function thereAndBack(s: Session) {
  const { canvas } = s, at = canvas.getHistoryIndex(), composite = canvas.composite;
  // What is shown at each step is looked at in `mask-session`; here it would only take time.
  canvas.composite = () => undefined;
  const steps = () => canvas.getHistoryIndex(), was = new Map([[at, now(s)]]);
  try {
    while (steps() >= 0) {
      canvas.undo();
      was.set(steps(), now(s));
    }
    while (steps() < canvas.getHistory().length - 1) {
      canvas.redo();
      if (was.has(steps())) expect(now(s)).toEqual(was.get(steps()));
      else was.set(steps(), now(s));
    }
    while (steps() > at) canvas.undo();
    expect(now(s)).toEqual(was.get(at));
  } finally {
    canvas.composite = composite;
  }
  return was;
}

/** The recording ends with the drawing, whether every step was recorded as it came or some of them together. */
async function recorded(s: Session) {
  await settled(s);
  // (A pixel that is drawn on another way than it was before may be off by a level more than what counts as a change.)
  expect(offBy(s)).toBeLessThanOrEqual(4);
}

it.each([1, 2, 3])('a session of any kind (%i)', async seed => {
  switchRecording(true);
  const s = await stackEditor('paper a+noise1+b g[c+d+noise2 h[e]]+noise3 adj f', { active: 'c', tool: 'pencil', change: {
    paper: { name: 'Paper' }, b: { blendMode: 'multiply' }, h: { blendMode: 'normal', opacity: 0.6 },
    c: { mask: { ...newLayerMask(W, H, null, true), mask: rasterise(W, H, ellipsePoints({ x: 10, y: 5, w: 70, h: 60 }), true) } } as Partial<Layer>,
  } });
  // It gets its text field as it enters a page, but isn't in one: nothing is rendered.
  s.c.scheduleUpdate = () => undefined;
  s.canvas.connectedCallback();
  const rng = new Rng(seed), int = (n: number) => Math.floor(rng.next() * n), pick = <T,>(from: readonly T[]) => from[int(from.length)];
  /** Two times of three, whatever `int` gives: now and then several steps, or a step and undoing it, are recorded together. */
  const its = new Rng(seed + 100), isTime = () => its.next() < 2 / 3;
  /** Every other step is one that takes long: it waits for a sign, which here is never painted, and is done as the next thing comes. */
  const longs = new Rng(seed + 200), problems: unknown[] = [];
  let waited = 0;
  const layers = () => s.app._state.layers as Layer[], any = () => pick(layers()).id, size = () => [s.app._state.documentWidth, s.app._state.documentHeight];
  /** Those that a step was for, and whether it was one that puts back what was. */
  const chosen = new Set<string>();
  let goesBack = false;
  const some = () => {
    const ids = [...new Set(Array.from({ length: 1 + int(3) }, any))];
    for (const id of ids) chosen.add(id);
    return ids;
  };
  const place = (): [number, number] => [int(size()[0]), int(size()[1])];
  const drag = (tool: ToolType, by = 30) => {
    s.tool(tool);
    s.drag(...place(), int(2 * by) - by, int(2 * by) - by);
  };
  const does: Record<string, () => void> = {
    choose: () => s.ctx().setActiveLayer(any()),
    chooseMask: () => { const masked = layers().filter(({ mask }) => mask); if (masked.length) s.ctx().editMask(pick(masked).id, true); },
    colour: () => { s.ctx().setMaskColor(pick(['#000000', '#ffffff', '#808080'])); s.ctx().setStrokeColor(pick(['#c02040', '#20a0c0', '#101010'])); },
    stroke: () => {
      const edited = s.c._edited();
      if (!edited || !isShown(layers(), edited.layer.id)) return;
      s.tool(edited.layer.kind === undefined && !edited.mask && edited.layer.alphaLocked ? 'pencil' : pick(['pencil', 'pencil', 'eraser']));
      // (What `stroke` paints lies between the dabs of two copies too, where there would be nothing.)
      s.ctx().setSymmetry({ mode: 'off' });
      stroke(s, place(), place());
    },
    smudge: () => {
      s.ctx().setSmudge({ size: 6 + int(40), strength: 30 + int(71), softness: int(101), finger: int(3) === 0, allLayers: int(3) === 0 });
      // Mostly it takes long, and is done as the next thing comes.
      const lay = s.c._layDabs.bind(s.c);
      if (int(4)) s.c._layDabs = (ms: number) => lay(ms === Infinity ? ms : 0);
      drag('smudge', 60);
      delete s.c._layDabs;
    },
    liquify: () => {
      // It stays open meanwhile, with an Undo of its own, and is at last recorded by whatever else is done.
      const drags = () => {
        s.ctx().setLiquify({ way: pick(LIQUIFY_WAYS), size: 20 + int(100), strength: 30 + int(71) });
        drag('liquify', 60);
      };
      drags();
      for (let i = int(4); i > 0; i--) {
        [drags, drags, () => s.canvas.undo(), () => s.canvas.redo(), () => s.c._resetOpenWork(), () => {
          s.c.cancelOpenWork();
          if (int(3) && s.message() === 'Liquify called off') s.chip().press('Bring back');
        }][int(6)]();
      }
      if (!int(3)) does[pick(['command', 'make', 'undo', 'select', 'stroke'])]();
    },
    gradient: () => {
      const set = () => s.ctx().setGradient({ kind: pick(GRADIENT_KINDS), stops: pick(GRADIENTS).stops, opacity: pick([0.5, 1]), reverse: int(2) > 0 });
      set();
      drag('gradient', 90);
      for (let i = int(4); i > 0; i--) {
        [set, () => drag('gradient', 90), () => s.ctx().setStrokeColor(pick(['#c02040', '#20a0c0'])), () => s.canvas.undo(), () => s.canvas.redo(), () => {
          s.c.cancelOpenWork();
          if (int(3) && s.message() === 'Gradient called off') s.chip().press('Bring back');
        }][int(6)]();
        s.c._syncGradient();
      }
      if (!int(3)) does[pick(['command', 'make', 'undo', 'select', 'stroke'])]();
    },
    shape: () => drag(pick(['rectangle', 'rectangle', 'circle', 'line'])),
    fill: () => { s.tool('fill'); s.click(...place()); s.canvas.finishPendingFill(); },
    select: () => s.canvas.setSelection(int(4) ? Mask.rect(...size() as [number, number], { x: int(60), y: int(60), w: 5 + int(30), h: 5 + int(30) }) : null),
    selection: () => s.ctx().selectionCommand(pick(['all', 'layer-pixels', 'invert', 'deselect', 'fill', 'delete', 'copy', 'paste', 'duplicate'])),
    command: () => s.ctx().layerCommand(pick(COMMANDS), some()),
    // (What makes something of a stack rather than less.)
    make: () => s.ctx().layerCommand(pick(['add', 'duplicate', 'group', 'clip', 'add-mask', 'add-hiding-mask']), some()),
    order: () => {
      const parent = pick([null, ...layers().filter(({ kind }) => kind === 'group').map(({ id }) => id)]);
      const beside = layers().filter(layer => (layer.parent ?? null) === parent).map(({ id }) => id);
      s.ctx().moveLayers(some(), { parent, above: pick([null, ...beside]) });
    },
    opacity: () => {
      // As a slider that is dragged, with something done by key now and then while it is held, and let go of.
      const { id, opacity } = pick(layers()), after = pick([0.3, 0.5, 0.8, 1]);
      s.ctx().setLayerOpacity(id, (opacity + after) / 2, false);
      if (!int(3)) does[pick(['command', 'make', 'undo'])]();
      s.ctx().setLayerOpacity(id, after, true);
    },
    mode: () => { const { id, kind } = pick(layers()); s.ctx().setLayerBlendMode(id, pick(kind === 'group' ? [...MODES, 'pass-through'] : MODES)); },
    eye: () => { const { id, visible } = pick(layers()); s.ctx().setLayerVisibility(id, !visible); },
    lock: () => { const { id, alphaLocked } = pick(layers().filter(isPixelLayer)); s.ctx().setLayerAlphaLocked(id, !alphaLocked); },
    name: () => s.ctx().renameLayer(any(), `Name ${int(100)}`),
    adjustment: () => s.ctx().addAdjustment(pick([...ADJUSTMENTS.keys()])),
    filter: () => s.ctx().addAdjustment(pick([...ADJUSTMENTS.keys()].filter(type => ADJUSTMENTS.get(type)!.isFilter))),
    scope: () => {
      const filters = layers().filter(isFilter);
      if (!filters.length) return;
      const { id } = pick(filters);
      chosen.add(id);
      s.ctx().setActiveLayer(id);
      s.ctx().layerCommand(pick(['clip', 'clip', 'apply-filter']));
    },
    adjust: () => {
      const adjustments = layers().filter(layer => layer.kind === 'adjustment');
      if (!adjustments.length) return;
      const { id } = pick(adjustments), set = () => ({ brightness: int(200) - 100, hue: int(360) - 180, rgb: [[0, int(100)], [255, 255 - int(100)]], levels: 2 + int(9), level: 1 + int(255), amount: int(60), reverse: int(2) > 0, radius: 0.5 + int(12), size: 2 + int(20), keepOutline: int(2) > 0 });
      s.ctx().setAdjustment(id, set(), false);
      s.ctx().setAdjustment(id, set(), true);
    },
    text: () => {
      s.tool('text');
      s.click(...place());
      if (s.canvas.isTextEditing()) s.c._textAreaEl.value = 'Some text';
      s.canvas.finishWork();
      // Text outside the selection waits, to be laid as soon as that changes, by Undo too.
      s.canvas.discardText();
    },
    symmetry: () => s.ctx().setSymmetry({ mode: pick(['off', 'vertical', 'horizontal']) }),
    move: () => drag('move'),
    nudge: () => s.canvas.nudgeSelection(int(9) - 4, int(9) - 4),
    transform: () => {
      s.tool('select');
      s.canvas.enterTransformMode();
      if (!s.canvas.isTransformActive()) return;
      s.canvas.setTransformValue(pick(['x', 'y']), int(60));
      if (int(2)) s.canvas.setTransformValue('rotation', 90 * int(4));
      if (int(2)) s.canvas.setTransformValue(pick(['flipH', 'flipV']), true);
      if (!int(5)) s.canvas.cancelTransform();
    },
    image: () => s.ctx().imageCommand(pick(['rotate-left', 'rotate-right', 'flip-horizontal', 'flip-vertical'])),
    size: () => {
      const [w, h] = size(), change = 10 - int(20);
      problems.push(s.app._transformDocument({ type: 'canvas', width: w + change, height: h - change, x: int(9), y: -int(9), fill: pick(['white', 'transparent']) }));
    },
    crop: () => {
      const [w, h] = size();
      if (w < 80 || h < 80) return;
      s.tool('crop');
      s.c._cropRect = { x: int(9), y: int(9), w: w - 10, h: h - 10 };
      s.canvas.commitCrop();
    },
    clear: () => s.ctx().clearCanvas(int(4) === 0),
    undo: () => { goesBack = true; for (let i = int(4); i >= 0; i--) s.canvas.undo(); },
    redo: () => { goesBack = true; for (let i = int(3); i >= 0; i--) s.canvas.redo(); },
  };
  const often = [...Object.keys(does), 'make', 'make', 'order', 'order', 'stroke', 'stroke', 'stroke', 'smudge', 'smudge', 'liquify', 'liquify', 'gradient', 'gradient', 'choose', 'chooseMask', 'move', 'transform', 'adjust', 'opacity', 'filter', 'filter', 'scope'];
  const done: string[] = [], unseen: string[] = [];
  /** What each filter is for that is for one layer alone. */
  const forOne = () => new Map(layers().filter(isFilter).flatMap(({ id }) => (baseOf(layers(), id) ? [[id, baseOf(layers(), id)!.id]] : [])));
  let sameAgain = 0, held = 0;
  s.app._state = { ...s.app._state, useFill: true };

  for (let i = 1; i <= 72; i++) {
    const what = pick(often), filters = forOne();
    done.push(what);
    chosen.clear();
    goesBack = false;
    try {
      // (A change of size brings the document into view, later than here.)
      Object.assign(s.c, { _zoom: 1, _panX: 0, _panY: 0 });
      s.app._longWork.from = longs.next() < 0.5 ? 0 : Infinity;
      does[what]();
      if (s.app._longWork.waiting) waited++;
      s.canvas.finishWork();
      s.app._longWork.from = Infinity;
      for (const problem of problems.splice(0)) expect(await problem).toBeNull();
      s.c._syncMask();
      s.c._composite(false);
      for (const { id } of layers()) expect(itemOf(layers(), id), id).not.toBeNull();
      expect(apart(picture(s), madeAnew(s))).toBe(0);
      // Whatever is done to others, a filter stays with its layer or goes with that.
      if (!goesBack) for (const [id, of] of filters) {
        if (chosen.has(id)) continue;
        expect([id, forOne().get(id)]).toEqual([id, itemOf(layers(), of) && itemOf(layers(), id) && of]);
        held++;
      }
      if (isTime()) await recorded(s);
      const tape = recorderOf(s)._waits || isPartWay(s) ? null : await taped(s), was = thereAndBack(s);
      // Redo gives the recording back what Undo took off it.
      if (tape) {
        expect(await taped(s)).toEqual(tape);
        sameAgain++;
      }
      if (isTime()) await recorded(s);
      // What Child Mode's Undo takes for a step that shows in nothing shows in nothing.
      const last = s.canvas.getHistory()[s.canvas.getHistoryIndex()], looked = picture(s);
      if (last && isUnseenStep(last)) {
        unseen.push(last.type);
        s.canvas.undo();
        expect(apart(picture(s), looked), last.type).toBe(0);
        s.canvas.redo();
      }
      if (i % 12) continue;

      // Opened from what is stored, there is the same at every step; also if it was saved with something floating.
      await recorded(s);
      // (Selecting is saved, too, but there may be nothing else since the last time.)
      s.app._markDirty();
      await s.save();
      const film = await stored(s.backend, s.project.id);
      expect(apart(film.at(-1)!.data, recorderOf(s)._last.data)).toBe(0);
      const next = await s.reload();
      // (It is only looked at: what it saved would go on under the other's hands, as two tabs never may.)
      next.app._markDirty = next.app._storeTimeLapse = () => undefined;
      await recorderOf(next)._opened;
      expect(recorderOf(next)._comparesWhole).toBe(false);
      expect(stackNames(next)).toBe(stackNames(s));
      expect(apart(picture(next), picture(s))).toBe(0);
      expect(thereAndBack(next)).toEqual(was);
      await recorded(next);
      done.push('transform');
      does.transform();
      if (!s.canvas.isTransformActive()) continue;
      await s.save();
      const later = await s.reload();
      later.app._markDirty = later.app._storeTimeLapse = () => undefined;
      // What floats is stored as its commit leaves it; of a group nothing is lifted, and it is stored where it was.
      if (s.c._float) s.canvas.commitTransform();
      else s.canvas.cancelTransform();
      expect(now(later)).toEqual(now(s));
      expect(thereAndBack(later)).toEqual(thereAndBack(s));
      await recorded(later);
    } catch (err) {
      throw new Error(`After ${done.join(' ')}`, { cause: err });
    }
  }
  expect(s.canvas.getHistory().length).toBeGreaterThan(20);
  expect(new Set(unseen).size).toBeGreaterThan(2);
  expect(sameAgain).toBeGreaterThan(20);
  expect(held).toBeGreaterThan(5);
  expect(waited).toBeGreaterThanOrEqual(5);
  s.canvas.disconnectedCallback();
}, 60_000);
