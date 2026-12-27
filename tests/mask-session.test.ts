import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MaskCommand } from '../src/components/layer-commands.ts';
import { GRADIENT_KINDS } from '../src/engine/gradient.ts';
import { isShown, stackTree } from '../src/engine/layer-tree.ts';
import { LIQUIFY_WAYS } from '../src/engine/liquify.ts';
import { Mask } from '../src/engine/mask.ts';
import { Rng } from '../src/engine/rng.ts';
import { renderStack } from '../src/engine/stack-renderer.ts';
import { liveSource } from '../src/engine/stack-source.ts';
import type { Layer, ToolType } from '../src/types.ts';
import { GRADIENTS } from '../src/utils/gradients.ts';
import { installStreams, makeCanvas } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { stroke } from './selection-editor.ts';
import { apart, drawing, H, stackEditor, W } from './stack-editor.ts';

// Layers and their masks changed in any order, as by someone who tries it all.
// Whatever was done, the canvas shows the picture as it is made anew, and all
// of it is undone and done again to the byte.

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

const data = (canvas: HTMLCanvasElement) => canvas.getContext('2d')!.getImageData(0, 0, W, H).data.slice();

/** What the display should show of these layers. (There is no checkerboard here.) */
function madeAnew(layers: readonly Layer[]) {
  const stack = makeCanvas(W, H), canvas = makeCanvas(W, H), ctx = canvas.getContext('2d')!;
  renderStack(stack.getContext('2d')!, stackTree(layers), { x: 0, y: 0, w: W, h: H }, liveSource(W, H, null, layers));
  ctx.fillStyle = '#3a3a3a';
  ctx.fillRect(0, 0, W, H);
  ctx.drawImage(stack, 0, 0);
  return data(canvas);
}

it.each([1, 2, 3, 4])('a session of any kind (%i)', async seed => {
  const s = await stackEditor('a g[b+c] adj', { active: 'a', tool: 'pencil' }), rng = new Rng(seed);
  const int = (n: number) => Math.floor(rng.next() * n), pick = <T,>(from: readonly T[]) => from[int(from.length)];
  const command = (...commands: (MaskCommand | 'duplicate' | 'group' | 'merge' | 'clip')[]) => s.ctx().layerCommand(pick(commands));
  const drag = (tool: ToolType) => { s.tool(tool); s.drag(int(W), int(H), int(60) - 30, int(60) - 30); };
  const does: Record<string, () => void> = {
    choose: () => s.ctx().editMask(pick(s.app._state.layers as Layer[]).id, int(3) > 0),
    colour: () => s.ctx().setMaskColor(pick(['#000000', '#ffffff', '#808080', '#303030'])),
    stroke: () => {
      const edited = s.c._edited();
      if (!edited || s.canvas.isTransformActive() || !isShown(s.app._state.layers, edited.layer.id)) return;
      s.tool(pick(['pencil', 'eraser']));
      stroke(s, [int(W), int(H)], [int(W), int(H)]);
    },
    shape: () => drag('rectangle'),
    smudge: () => { s.ctx().setSmudge({ size: 6 + int(40), strength: 30 + int(71), finger: int(3) === 0, allLayers: int(3) === 0 }); drag('smudge'); },
    liquify: () => { s.ctx().setLiquify({ way: pick(LIQUIFY_WAYS), size: 20 + int(100), strength: 30 + int(71) }); drag('liquify'); },
    gradient: () => {
      s.ctx().setGradient({ kind: pick(GRADIENT_KINDS), stops: pick(GRADIENTS).stops, opacity: pick([0.5, 1]), reverse: int(2) > 0 });
      drag('gradient');
      s.c._syncGradient();
    },
    // What there may be left open of these.
    open: () => [() => s.c._resetOpenWork(), () => s.c.cancelOpenWork(), () => { if (s.message()?.endsWith(' called off')) s.chip().press('Bring back'); }][int(3)](),
    fill: () => { s.tool('fill'); s.click(int(W), int(H)); s.canvas.finishPendingFill(); },
    select: () => s.canvas.setSelection(int(3) ? Mask.rect(W, H, { x: int(80), y: int(50), w: 10 + int(30), h: 10 + int(30) }) : null),
    lift: () => { s.tool('select'); s.canvas.enterTransformMode(); },
    move: () => drag('move'),
    place: () => { if (s.canvas.isTransformActive()) s.canvas.setTransformValue(pick(['x', 'y']), int(80)); },
    turn: () => { if (s.canvas.isTransformActive()) s.canvas.setTransformValue('rotation', 90 * int(4)); },
    mirror: () => { if (s.canvas.isTransformActive()) s.canvas.setTransformValue(pick(['flipH', 'flipV']), int(2) > 0); },
    nudge: () => s.canvas.nudgeSelection(int(9) - 4, int(9) - 4),
    commit: () => s.canvas.commitTransform(),
    cancel: () => s.canvas.cancelTransform(),
    copy: () => { void s.canvas.copySelection(); },
    paste: () => { void s.canvas.pasteSelection(); },
    clear: () => s.ctx().clearCanvas(),
    mask: () => command('add-mask', 'add-hiding-mask', 'toggle-mask', 'invert-mask', 'show-mask', 'switch-mask', 'link-mask'),
    maskGone: () => command('apply-mask', 'delete-mask'),
    layers: () => command('duplicate', 'group', 'merge', 'clip'),
    flip: () => { void s.ctx().imageCommand(pick(['flip-horizontal', 'flip-vertical'])); },
    undo: () => s.canvas.undo(),
    redo: () => s.canvas.redo(),
  };
  // (Often what makes a difference, seldom what ends it.)
  const often = [...Object.keys(does), 'stroke', 'stroke', 'stroke', 'liquify', 'liquify', 'gradient', 'gradient', 'open', 'undo', 'redo', 'select', 'mask', 'mask', 'lift', 'place', 'turn'], done: string[] = [];
  s.app._state = { ...s.app._state, useFill: true };
  for (let i = 0; i < 30; i++) {
    const what = pick(often);
    done.push(what);
    does[what]();
    s.c._syncMask();
    s.c._composite(false);
    if (s.canvas.isTransformActive() || s.canvas.showsMaskAlone) continue;
    expect(apart(data(s.c.mainCanvas), madeAnew(s.app._state.layers)), done.join(' ')).toBe(0);
  }

  s.canvas.finishWork();
  const now = () => ({ ...drawing(s), activeLayerId: null }), was = [now()];
  while (s.canvas.getHistoryIndex() >= 0) {
    s.canvas.undo();
    was.push(now());
  }
  expect(was.length, done.join(' ')).toBeGreaterThan(2);
  for (const before of was.reverse()) {
    expect(now(), done.join(' ')).toEqual(before);
    s.canvas.redo();
  }
}, 20_000);
