import { expect } from 'vitest';
import type { LayerCommand } from '../src/components/layer-commands.ts';
import { ADJUSTMENTS, isFilter } from '../src/engine/adjustments.ts';
import { GRADIENT_KINDS } from '../src/engine/gradient.ts';
import { GUIDE_KINDS } from '../src/engine/guides.ts';
import { isShown, stackTree } from '../src/engine/layer-tree.ts';
import { LIQUIFY_WAYS } from '../src/engine/liquify.ts';
import { Mask } from '../src/engine/mask.ts';
import type { Rng } from '../src/engine/rng.ts';
import { renderStack } from '../src/engine/stack-renderer.ts';
import { liveSource } from '../src/engine/stack-source.ts';
import type { BlendMode } from '../src/engine/types.ts';
import { isPixelLayer, type Layer, type ToolType } from '../src/types.ts';
import { GRADIENTS } from '../src/utils/gradients.ts';
import { makeCanvas } from './helpers.ts';
import { stroke } from './selection-editor.ts';
import { drawing, type stackEditor } from './stack-editor.ts';
import { offBy, settled } from './time-lapse-editor.ts';

// Long sessions with all there is, in any order: what a hand can do in them at
// a time, and what is compared.

const MODES: BlendMode[] = ['normal', 'multiply', 'screen', 'overlay', 'difference', 'luminosity'];
const COMMANDS: LayerCommand[] = [
  'add', 'duplicate', 'delete', 'group', 'ungroup', 'clip', 'merge', 'merge-visible', 'flatten', 'apply-filter',
  'add-mask', 'add-hiding-mask', 'switch-mask', 'toggle-mask', 'show-mask', 'invert-mask', 'link-mask', 'apply-mask', 'delete-mask',
];

/** The picture of the stack, made anew. */
export function madeAnew(s: Session) {
  const { layers, documentWidth: w, documentHeight: h } = s.app._state, canvas = makeCanvas(w, h), ctx = canvas.getContext('2d')!;
  renderStack(ctx, stackTree(layers), { x: 0, y: 0, w, h }, liveSource(w, h, null, layers));
  return ctx.getImageData(0, 0, w, h).data.slice();
}

export type Session = Pick<Awaited<ReturnType<typeof stackEditor>>, 'app' | 'canvas'>;

/** All that is to come back. Which layer is active, and what is selected, undo goes its own ways about; both sides of a step agree on them. */
export const now = (s: Session) => ({ ...drawing(s), activeLayerId: null });

/** Goes through all of history and back, at whatever step it is, and gives what there was at each. */
export function thereAndBack(s: Session) {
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
export async function recorded(s: Session) {
  await settled(s);
  // (A pixel that is drawn on another way than it was before may be off by a level more than what counts as a change.)
  expect(offBy(s)).toBeLessThanOrEqual(4);
}

/** What a hand can do, by name; `rng` says where, how much and with which layers. */
export function sessionHands(s: Awaited<ReturnType<typeof stackEditor>>, rng: Rng) {
  const int = (n: number) => Math.floor(rng.next() * n), pick = <T,>(from: readonly T[]) => from[int(from.length)];
  /** What the app answers where it changes the page's size. */
  const asked: unknown[] = [];
  const layers = () => s.app._state.layers as Layer[], any = () => pick(layers()).id, size = () => [s.app._state.documentWidth, s.app._state.documentHeight];
  /** Its size for what is made to it apart, for which a press or command has been there that had what waits done first. */
  const page = (): [number, number] => { s.app._longWork.runWaiting(); return [size()[0], size()[1]]; };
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
      // (What waits may have another layer edited than there is now.)
      s.app._longWork.runWaiting();
      const edited = s.c._edited();
      if (!edited || !isShown(layers(), edited.layer.id)) return;
      s.tool(edited.layer.kind === undefined && !edited.mask && edited.layer.alphaLocked ? 'pencil' : pick(['pencil', 'pencil', 'eraser']));
      // (What `stroke` paints lies between the dabs of two copies too, where there would be nothing.)
      s.ctx().setSymmetry({ mode: 'off' });
      // (Those of the guides would take the press, while they are moved.)
      s.c._guidePoints.finish();
      // (As would a float, which pixels that are pasted with a brush in hand are.)
      if (s.canvas.isTransformActive()) s.canvas.finishWork();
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
    select: () => s.canvas.setSelection(int(4) ? Mask.rect(...page(), { x: int(60), y: int(60), w: 5 + int(30), h: 5 + int(30) }) : null),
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
    stamp: () => {
      const image = Object.assign(makeCanvas(24, 16), { naturalWidth: 24, naturalHeight: 16 });
      image.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(24 * 16 * 4).map((_, i) => [230, 60, 160, 140 + (i >> 2) % 100][i % 4]), 24, 16), 0, 0);
      s.app._state = { ...s.app._state, stampImage: image as unknown as HTMLImageElement, stampSize: 24 };
      s.tool('stamp');
      s.click(...place());
    },
    guides: () => s.ctx().setGuides({ on: int(2) > 0, kind: pick(GUIDE_KINDS) }),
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
      const [w, h] = page(), change = 10 - int(20);
      asked.push(s.app._transformDocument({ type: 'canvas', width: w + change, height: h - change, x: int(9), y: -int(9), fill: pick(['white', 'transparent']) }));
    },
    scale: () => {
      // Whose pixels are halved or doubled is as good as any: filters take their radius along.
      const [w, h] = page(), by = w * h > 9000 ? 0.75 : 1.25;
      asked.push(s.app._transformDocument({ type: 'scale', width: Math.round(w * by), height: Math.round(h * by), smooth: false }));
    },
    crop: () => {
      const [w, h] = page();
      if (w < 80 || h < 80) return;
      s.tool('crop');
      s.c._cropRect = { x: int(9), y: int(9), w: w - 10, h: h - 10 };
      s.canvas.commitCrop();
    },
    clear: () => s.ctx().clearCanvas(int(4) === 0),
    undo: () => { goesBack = true; for (let i = int(4); i >= 0; i--) s.canvas.undo(); },
    redo: () => { goesBack = true; for (let i = int(3); i >= 0; i--) s.canvas.redo(); },
  };
  return {
    does, int, pick, place, drag, layers, size, asked,
    /** Those that what was done was for. */
    chosen,
    /** Whether it was something that puts back what was. */
    get goesBack() { return goesBack; },
    /** Before each. */
    next() { chosen.clear(); goesBack = false; },
  };
}
