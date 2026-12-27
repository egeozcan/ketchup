import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { newLayerMask } from '../src/engine/layer-mask.ts';
import { ellipsePoints, rasterise } from '../src/engine/mask-ops.ts';
import { itemOf } from '../src/engine/layer-tree.ts';
import { Rng } from '../src/engine/rng.ts';
import { TOOLS, type Layer, type ToolType } from '../src/types.ts';
import { installStreams } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { inHand } from './selection-editor.ts';
import { madeAnew, now, recorded, sessionHands, thereAndBack } from './session-hands.ts';
import { apart, H, picture, stackEditor, stackNames, W } from './stack-editor.ts';
import { recorderOf, switchRecording } from './time-lapse-editor.ts';

// A session in which nothing is waited for: whatever a hand has begun is left
// as it is (a press, pixels afloat, text, bent or graded pixels, a slider that
// is held, a selection that is being worked out) and the next thing comes, a
// key, a command, another tool, Undo, or a save. What a save stores at any
// such moment is what the drawing is once all that is ended as a save ends it,
// at every step of history, and whoever opens that goes on with it.

/** What waits for the next frame, as the page has it. */
let frames = new Map<number, FrameRequestCallback>(), lastFrame = 0;
const frame = () => {
  const due = [...frames.values()];
  frames = new Map();
  for (const run of due) run(performance.now());
};

beforeEach(() => {
  installStreams();
  installPixelCanvas({ matrices: true });
  frames = new Map();
  vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => { frames.set(++lastFrame, run); return lastFrame; });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(done => done(new Blob([new Uint8Array(1 << 20)], { type: 'image/png' })));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

const KEYS: [string, KeyboardEventInit?][] = [
  ['Escape'], ['Escape'], ['Enter'], ['Enter'], ['Delete'], ['Backspace', { altKey: true }], ['ArrowLeft'], ['ArrowDown', { shiftKey: true }], ['['], ['}'],
  ['z', { ctrlKey: true }], ['z', { ctrlKey: true }], ['z', { ctrlKey: true, shiftKey: true }], ['a', { ctrlKey: true }], ['t', { ctrlKey: true }], ['d', { ctrlKey: true }],
  ['e', { ctrlKey: true }], ['j', { ctrlKey: true }], ['g', { ctrlKey: true }], ['D', { shiftKey: true }], ['I', { shiftKey: true }], ['M', { shiftKey: true }], ['H', { shiftKey: true }],
  ['Y', { shiftKey: true }], ['y'], ['b'], ['e'], ['v'], ['m'], ['x'], ['r'], ['z'], ['Z', { shiftKey: true }], ['g'], ['G', { shiftKey: true }], ['h'], ['i'], ['u'],
];
const PRESSED: ToolType[] = ['pencil', 'pencil', 'eraser', 'smudge', 'smudge', 'liquify', 'liquify', 'gradient', 'gradient', 'rectangle', 'line', 'move', 'move', 'select', 'select', 'crop', 'fill', 'hand', 'eyedropper'];

const { SEEDS = 4, FIRST = 1, TURNS = 90 } = ((globalThis as any).process?.env ?? {}) as Record<string, number>;

it.each(Array.from({ length: Number(SEEDS) }, (_, i) => Number(FIRST) + i))('is stored and opened as it is at any moment (%i)', async seed => {
  switchRecording(true);
  const s = await stackEditor('paper a+blur1+b g[c+d+noise2 h[e]]+cells3 adj f', { active: 'c', tool: 'pencil', change: {
    paper: { name: 'Paper' }, b: { blendMode: 'multiply' }, h: { blendMode: 'normal', opacity: 0.6 },
    c: { mask: { ...newLayerMask(W, H, null, true), mask: rasterise(W, H, ellipsePoints({ x: 10, y: 5, w: 70, h: 60 }), true) } } as Partial<Layer>,
  } });
  const enter = () => {
    // It gets its text field as it enters a page, but isn't in one: nothing is rendered.
    s.c.scheduleUpdate = () => undefined;
    s.canvas.connectedCallback();
    s.app._state = { ...s.app._state, useFill: true };
  };
  enter();
  const rng = new Rng(seed), hands = sessionHands(s, rng), { does, int, pick, place, layers, asked } = hands, done: string[] = [], warned = vi.spyOn(console, 'error');
  /** Where the press is that is under way. */
  let held: [number, number] | null = null, opened = 0;
  const slider = () => pick(layers());
  const starts: Record<string, () => void> = {
    press: () => {
      const tool = pick(PRESSED);
      s.tool(tool);
      if (tool === 'smudge') s.ctx().setSmudge({ size: 6 + int(40), strength: 60, finger: int(3) === 0 });
      if (tool === 'liquify') s.ctx().setLiquify({ way: pick(['push', 'twirl-right', 'bloat', 'restore']), size: 20 + int(60) });
      held = place();
      s.send('Down', ...held);
      done.push(`(${tool})`);
    },
    float: () => { does.select(); s.tool(pick(['select', 'move'])); s.canvas.enterTransformMode(); s.canvas.setTransformValue(pick(['x', 'y']), int(60)); if (int(2)) s.canvas.setTransformValue('rotation', 90 * int(4)); },
    whole: () => { s.canvas.setSelection(null); s.tool('move'); s.canvas.enterTransformMode(); s.canvas.setTransformValue('x', int(60)); },
    text: () => { s.tool('text'); s.click(...place()); if (s.canvas.isTextEditing()) s.c._textAreaEl.value = pick(['Some text', 'Ab', ' ']); },
    crop: () => { s.tool('crop'); s.drag(5, 5, 40 + int(40), 40 + int(30)); },
    bend: () => { s.ctx().setLiquify({ way: 'push', size: 60, strength: 90 }); hands.drag('liquify', 50); },
    grade: () => hands.drag('gradient', 80),
    fade: () => { const { id, opacity } = slider(); s.ctx().setLayerOpacity(id, opacity / 2 + 0.2, false); },
    adjust: () => { const of = layers().filter(({ kind }) => kind === 'adjustment'); if (of.length) s.ctx().setAdjustment(pick(of).id, { radius: 1 + int(9), size: 2 + int(9), amount: int(60) }, false); },
    pixels: () => s.ctx().layerCommand('select-pixels', [slider().id]),
    edge: () => s.ctx().selectionCommand(pick(['grow', 'shrink', 'soften'])),
    outline: () => { s.ctx().selectionCommand('move-outline'); s.canvas.nudgeSelection(int(9), int(9)); },
    corners: () => { s.tool('select'); s.ctx().setSelectOptions({ shape: 'polygon' }); for (let i = 0; i < 3; i++) s.click(...place()); s.ctx().setSelectOptions({ shape: 'rectangle' }); },
    long: () => { s.app._longWork.from = 0; does[pick(['command', 'image', 'selection', 'transform', 'undo', 'move'])](); },
    float2: () => { does.select(); s.ctx().selectionCommand(pick(['duplicate', 'copy'])); s.ctx().selectionCommand('paste'); },
    points: () => { s.ctx().setGuides({ on: true, kind: 'two' }); s.canvas.editGuidePoints(); },
    centre: () => { s.ctx().setSymmetry({ mode: 'vertical' }); s.canvas.placeSymmetryCentre(); },
  };
  const any = Object.keys(does).filter(what => what !== 'liquify' && what !== 'gradient');

  /** Ends what is under way as a save does, which stores nothing of a press, of what is only being set up, and of a transform of a group. */
  const end = () => {
    s.app._longWork.runWaiting();
    s.canvas.finishPendingFill();
    // (Pixels afloat are stored where a drag has them by now.)
    if (s.c._float) for (const id of [...s.c._pointers.keys()]) s.c._cancelCurrentTool(id);
    s.canvas.cancelGesture();
    held = null;
    s.canvas.discardText();
    s.canvas.dropWaiting();
    s.canvas.dropSelecting();
    s.c._selectionTool.jobs.cancel();
    s.canvas.cancelCrop();
    if (s.c._float) s.canvas.commitTransform();
    else if (s.canvas.isTransformActive()) s.canvas.cancelTransform();
    s.canvas.finishWork();
  };

  for (let i = 1; i <= TURNS; i++) {
    hands.next();
    try {
      Object.assign(s.c, { _zoom: 1, _panX: 0, _panY: 0 });
      s.app._longWork.from = Infinity;
      const chance = rng.next();
      if (held && chance < 0.75) {
        const what = pick(['up', 'up', 'up', 'move', 'move', 'move', 'cancel', 'frame']);
        done.push(what);
        if (what === 'move') s.send('Move', ...(held = place()));
        else if (what === 'frame') frame();
        else {
          s.send(what === 'up' ? 'Up' : 'Cancel', ...held);
          held = null;
        }
      } else if (chance < 0.35) {
        const what = pick(any);
        done.push(what);
        does[what]();
      } else if (chance < 0.65 && !held) {
        const what = pick(Object.keys(starts));
        done.push(what);
        starts[what]();
      } else if (chance < 0.9) {
        const [key, more] = pick(KEYS);
        done.push(`"${more?.ctrlKey ? 'Ctrl+' : ''}${more?.shiftKey ? 'Shift+' : ''}${key}"`);
        s.key(key, more as object, document.createElement('div'));
      } else if (int(2)) {
        done.push('wait');
        await new Promise(resolve => setTimeout(resolve, int(12)));
      } else {
        done.push('frame');
        frame();
      }
      if (!held && s.canvas.isGestureActive()) s.canvas.cancelGesture();
      for (const problem of asked.splice(0)) expect(await problem).toBeNull();
      for (const { id } of layers()) expect(itemOf(layers(), id), id).not.toBeNull();
      expect(warned.mock.calls).toEqual([]);
      if (int(6)) continue;

      done.push('SAVE');
      s.app._markDirty();
      const saved = s.save();
      // (What is being worked out goes on meanwhile, and would be selected by the time that is compared.)
      s.c._selectionTool.jobs.cancel();
      await saved;
      const next = await s.reload();
      // (While it is only looked at it stores nothing, or it would go on under the other's hands, as two tabs never may.)
      next.app._markDirty = next.app._storeTimeLapse = () => undefined;
      end();
      expect(stackNames(next).replace(/ \(.*/, '')).toBe(stackNames(s).replace(/ \(.*/, ''));
      expect(now(next)).toEqual(now(s));
      // (A flat drawing is drawn as if a faded group with nothing in it weren't there, which else takes a rounding.)
      expect(apart(picture(next), madeAnew(s))).toBeLessThanOrEqual(s.c._flat() ? 1 : 0);
      expect(thereAndBack(next)).toEqual(thereAndBack(s));
      if (int(3) === 0) await recorded(s);
      // Now and then the page is another from here on, as after a reload.
      if (int(2)) {
        next.app._endRecorder();
        continue;
      }
      done.push('RELOAD');
      opened++;
      s.app._endRecorder();
      clearTimeout(s.app._saveTimer);
      s.app._saveTimer = null;
      s.app._markDirty = s.app._storeTimeLapse = () => undefined;
      s.canvas.disconnectedCallback();
      delete next.app._markDirty;
      delete next.app._storeTimeLapse;
      Object.assign(s, inHand(next, { tool: 'pencil', live: true }), { ctx: () => next.app._buildContextValue() });
      enter();
      recorderOf(s);
    } catch (err) {
      throw new Error(`After ${done.join(' ')}`, { cause: err });
    }
  }
  expect(opened).toBeGreaterThan(1);
  s.canvas.disconnectedCallback();
}, 60_000);
