import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newLayerMask } from '../src/engine/layer-mask.ts';
import { isPixelLayer, type Layer, type ToolType } from '../src/types.ts';
import { hashImageData } from '../src/utils/image-diff.ts';
import { covers } from './editor.ts';
import { installStreams } from './helpers.ts';
import { failCanvas, installPixelCanvas } from './pixel-canvas.ts';
import { press } from './selection-editor.ts';
import { H, stackEditor, W, type StackEditor } from './stack-editor.ts';

// Whatever is drawn where the browser hasn't the memory to record it, with the
// real app and canvas: it is off the layer again, that is said, there is no
// step, and Undo takes back the one before.

beforeEach(() => {
  installStreams();
  installPixelCanvas();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const NO_MEMORY = "There isn't enough memory for this";

/** Has the `nth` reading of pixels from now on fail, and says how many there were. */
function failReading(nth: number) {
  const proto = Object.getPrototypeOf(document.createElement('canvas').getContext('2d')), read = proto.getImageData;
  let count = 0;
  const spy = vi.spyOn(proto, 'getImageData').mockImplementation(function (this: unknown, ...args: unknown[]) {
    if (++count === nth) throw new RangeError('Out of memory at ImageData creation');
    return read.apply(this, args);
  });
  return { count: () => count, end: () => spy.mockRestore() };
}

const looks = (s: StackEditor) => s.app._state.layers.map((l: Layer) => [
  l.id, l.mask ? covers(l.mask.mask) : null, isPixelLayer(l) ? hashImageData(l.canvas.getContext('2d')!.getImageData(0, 0, W, H)) : null,
]);
/** The surface that a mask is painted on, if there is one, shows it. */
const surfaceShows = (s: StackEditor) => {
  const surface = s.c._maskSurface;
  return !surface || surface.shows === surface.of;
};

const mask = (s: StackEditor) => s.ctx().editMask('a', true);
const select = (s: StackEditor) => s.select(10, 10, 60, 50);
const brush = (s: StackEditor, change: object) => { s.app._state = { ...s.app._state, brush: { ...s.app._state.brush, ...change } }; };
/** Draws from here to there with a tool, up to its release. */
const drags = (tool: ToolType, colour?: string) => (s: StackEditor) => {
  s.tool(tool);
  if (tool === 'pencil' || tool === 'eraser') press(s, [20, 20], [60, 45], colour);
  else for (const [what, x, y] of [['Down', 20, 20], ['Move', 40, 30], ['Move', 60, 45]] as const) s.send(what, x, y);
};
const release = (s: StackEditor) => s.send('Up', 60, 45);
const fills = (s: StackEditor) => { s.click(20, 20); s.canvas.finishPendingFill(); };

/** What there is before it, what is still seen to be drawn, and what records it. */
const DRAWS: Record<string, { before?: (s: StackEditor) => void; begins?: (s: StackEditor) => void; ends: (s: StackEditor) => void }> = {
  'a stroke': { begins: drags('pencil'), ends: release },
  'a stroke in a selection': { before: select, begins: drags('pencil'), ends: release },
  'a stroke in Multiply on a locked layer': {
    before: s => { s.ctx().setLayerAlphaLocked('a', true); brush(s, { blendMode: 'multiply' }); }, begins: drags('pencil', '#304050'), ends: release,
  },
  'a stroke of the eraser': { begins: drags('eraser'), ends: release },
  'a stroke on a mask': { before: mask, begins: drags('pencil'), ends: release },
  'a shape': { begins: drags('rectangle'), ends: release },
  'a shape in a selection': { before: select, begins: drags('rectangle'), ends: release },
  'a shape on a mask': { before: mask, begins: drags('rectangle'), ends: release },
  'a fill': { begins: s => s.tool('fill'), ends: fills },
  'a fill on a mask': { before: mask, begins: s => s.tool('fill'), ends: fills },
  'a moved layer': { begins: drags('move'), ends: release },
  'Clear': { ends: s => s.canvas.clearCanvas() },
  'filling what is selected': { before: select, ends: s => s.canvas.fillSelection() },
  'deleting what is selected': { before: select, ends: s => s.canvas.deleteSelection() },
};

describe('without the memory to record it', () => {
  it.each(Object.keys(DRAWS))('%s is off its layer again', async name => {
    const { before, begins, ends } = DRAWS[name];
    let failed = 0;
    for (let nth = 1; nth < 40; nth++) {
      const s = await stackEditor('paper a', { active: 'a', tool: 'pencil', change: { a: { mask: newLayerMask(W, H, null, false) } as Partial<Layer> } });
      s.app._state = { ...s.app._state, useFill: true, fillColor: '#ff8000', maskColor: '#000000' };
      s.ctx().renameLayer('a', 'Step before');
      before?.(s);
      s.canvas.composite();
      const was = looks(s), steps = s.types(), selected = s.selected();
      begins?.(s);
      const reading = failReading(nth);
      try {
        ends(s);
      } finally {
        reading.end();
      }
      // Every reading there is has failed once.
      if (reading.count() < nth) {
        expect(s.types()).toHaveLength(steps.length + 1);
        break;
      }
      // (It is recorded where only what is shown then couldn't be made.)
      if (s.types().length > steps.length) continue;
      failed++;
      expect(looks(s), `reading ${nth}`).toEqual(was);
      expect(s.types()).toEqual(steps);
      expect(s.selected()).toBe(selected);
      expect(s.message()).toBe(NO_MEMORY);
      expect([s.c._drawing, s.c._beforeDrawCanvas, s.c._move, s.c._fill, surfaceShows(s)]).toEqual([false, null, null, null, true]);
      // It can be drawn after all, and taken back, and then the step before that.
      begins?.(s);
      ends(s);
      expect(s.types()).toHaveLength(steps.length + 1);
      expect(looks(s)).not.toEqual(was);
      s.canvas.undo();
      expect(looks(s)).toEqual(was);
      s.canvas.undo();
      expect(s.canvas.getHistoryIndex()).toBe(steps.length - 2);
    }
    expect(failed).toBeGreaterThan(0);
  });

  it.each([
    ['what is selected', (s: StackEditor) => { select(s); }, (s: StackEditor) => s.canvas.nudgeSelection(3, 0)],
    ['a layer', () => {}, (s: StackEditor) => s.canvas.enterTransformMode()],
    ['a mask', (s: StackEditor) => { drags('rectangle')(s); release(s); mask(s); drags('rectangle')(s); release(s); }, (s: StackEditor) => s.canvas.enterTransformMode()],
  ])('%s that can\u2019t be lifted stays on its layer', async (_what, before, lifts) => {
    let failed = 0;
    for (let nth = 1; nth < 30; nth++) {
      const s = await stackEditor('paper a', { active: 'a', tool: 'select', change: { a: { mask: newLayerMask(W, H, null, false) } as Partial<Layer> } });
      s.app._state = { ...s.app._state, useFill: true, maskColor: '#000000' };
      before(s);
      s.tool('select');
      const was = looks(s), steps = s.types(), reading = failReading(nth);
      lifts(s);
      reading.end();
      if (!s.canvas.isTransformActive()) {
        failed++;
        expect(looks(s), `reading ${nth}`).toEqual(was);
        expect([s.types(), s.message(), s.c._beforeDrawCanvas, surfaceShows(s)]).toEqual([steps, NO_MEMORY, null, true]);
        lifts(s);
      }
      expect(s.canvas.isTransformActive()).toBe(true);
      s.canvas.cancelTransform();
      expect(looks(s)).toEqual(was);
      if (reading.count() < nth) break;
    }
    expect(failed).toBeGreaterThan(0);
  });

  it('typed text stays in its box', async () => {
    let failed = 0;
    for (const onMask of [false, true]) for (let nth = 1; nth < 20; nth++) {
      const s = await stackEditor('paper a', { active: 'a', tool: 'text', change: { a: { mask: newLayerMask(W, H, null, false) } as Partial<Layer> } });
      s.c.scheduleUpdate = () => undefined;
      s.canvas.connectedCallback();
      if (onMask) mask(s);
      s.app._state = { ...s.app._state, fontSize: 16, maskColor: '#000000' };
      s.click(20, 20);
      s.c._textAreaEl.value = 'Hello';
      const was = looks(s), reading = failReading(nth);
      s.canvas.finishWork();
      reading.end();
      const fails = s.types().length === 0;
      if (fails) {
        failed++;
        expect(looks(s)).toEqual(was);
        expect([s.canvas.hasPendingText(), s.c._textAreaEl.value, s.message(), surfaceShows(s)]).toEqual([true, 'Hello', NO_MEMORY, true]);
        s.canvas.finishWork();
      }
      expect([s.types(), s.canvas.hasPendingText()]).toEqual([['patch'], false]);
      expect(looks(s)).not.toEqual(was);
      s.canvas.disconnectedCallback();
      if (reading.count() < nth) break;
    }
    expect(failed).toBeGreaterThan(2);
  });

  it.each(['pencil', 'rectangle', 'move'] as const)('a press with the %s draws nothing where its layer cannot even be kept', async tool => {
    const s = await stackEditor('paper a', { active: 'a', tool }), was = looks(s);
    s.app._state = { ...s.app._state, useFill: true };
    s.c._beforeDrawBuffer = null;
    const failing = failCanvas(1, W, H);
    if (tool === 'rectangle') drags(tool)(s);
    else s.send('Down', 20, 20);
    release(s);
    failing.restore();
    expect([s.c._drawing, s.c._move, s.c._beforeDrawCanvas, s.message(), looks(s), s.types()]).toEqual([false, null, null, NO_MEMORY, was, []]);
    drags(tool)(s);
    release(s);
    expect(s.types()).toEqual(['patch']);
  });

  it('Undo in the middle of it takes back nothing else', async () => {
    const s = await stackEditor('paper a', { active: 'a', tool: 'pencil' });
    s.fill(5, 5, 20, 20, [200, 10, 20, 255]);
    const was = looks(s);
    drags('pencil')(s);
    const reading = failReading(1);
    s.canvas.undo();
    reading.end();
    expect([looks(s), s.canvas.getHistoryIndex(), s.message()]).toEqual([was, 0, NO_MEMORY]);
    release(s);
    expect(looks(s)).toEqual(was);
  });
});
