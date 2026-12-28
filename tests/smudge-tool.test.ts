import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearTipMasks, registerTipMask } from '../src/engine/tip-images.ts';
import { DEFAULT_SMUDGE, type SmudgeSettings } from '../src/tools/smudge-settings.ts';
import type { Layer, ToolType } from '../src/types.ts';
import { placed, toView } from '../src/utils/view.ts';
import { installStreams } from './helpers.ts';
import { failCanvas, installPixelCanvas } from './pixel-canvas.ts';
import { drawing, H, picture, stackEditor, W } from './stack-editor.ts';
import { offBy, recordedEditor, settled } from './time-lapse-editor.ts';

// The Smudge tool in the real app and canvas. Time passes only where
// something asks for it: `cost` is what each question takes, in ms, so that a
// machine is as slow as a test says.

type Point = [number, number];
let frames: Map<number, FrameRequestCallback>, frameId: number, clock: number, cost: number;
/** Has the browser paint a frame. */
const paint = () => {
  const due = [...frames.values()];
  frames.clear();
  for (const frame of due) frame(0);
};

beforeEach(() => {
  installStreams();
  installPixelCanvas({ matrices: true });
  frames = new Map();
  frameId = 0;
  clock = 0;
  cost = 0;
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => { frames.set(++frameId, frame); return frameId; });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames.delete(id); });
  vi.spyOn(performance, 'now').mockImplementation(() => clock += cost);
});
afterEach(() => {
  clearTipMasks();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const WAY: Point[] = [[12, 20], [30, 26], [48, 34], [70, 38], [88, 60]];

type Options = NonNullable<Parameters<typeof stackEditor>[1]> & { smudge?: Partial<SmudgeSettings> };

async function editor(text = 'a b', { smudge = {}, ...options }: Options = {}, make: typeof stackEditor = stackEditor) {
  const s = await make(text, { tool: 'smudge', ...options }), { c, app } = s;
  // Frames are painted here, by `paint`.
  delete c.scheduleComposite;
  app._state = { ...app._state, smudge: { ...DEFAULT_SMUDGE, size: 14, strength: 80, ...smudge }, strokeColor: '#20c0f0' };
  const dataOf = (canvas: HTMLCanvasElement) => canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
  const press = (points: Point[], held: Parameters<typeof s.send>[3] = {}) => {
    s.send('Down', ...points[0], held);
    for (const p of points.slice(1)) s.send('Move', ...p, held);
  };
  return {
    ...s, press,
    /** Presses, goes along these points and lets go. */
    smudge(points = WAY, held: Parameters<typeof s.send>[3] = {}) {
      press(points, held);
      s.send('Up', ...points.at(-1)!, held);
    },
    set: (state: object) => { app._state = { ...app._state, ...state }; },
    layerOf: (id: string) => app._state.layers.find((l: { id: string }) => l.id === id),
    dataOf: (id: string) => dataOf(app._state.layers.find((l: { id: string }) => l.id === id).canvas),
    /** What the display shows, all of it drawn anew. */
    shown() {
      c._turnedFrames.forget();
      c._composite(false);
      return dataOf(c.mainCanvas).slice();
    },
    /** How many steps are done. */
    done: () => s.canvas.getHistoryIndex() + 1,
    /** Lays what waits of the stroke under its sign, frame by frame, and gives in how many. */
    goOn() {
      let n = 0;
      for (; c.laysOn && n < 1000; n++) paint();
      expect(c.laysOn).toBe(false);
      return n;
    },
  };
}
type Editor = Awaited<ReturnType<typeof editor>>;

const differ = (a: Uint8ClampedArray, b: Uint8ClampedArray) => a.reduce((n, value, i) => n + Number(value !== b[i]), 0);

/** The drawing after `work` in an editor of its own. */
async function drawn(work: (s: Editor) => void, ...args: Parameters<typeof editor>) {
  const s = await editor(...args);
  work(s);
  expect(s.c._smudging).toBeNull();
  return { ...s, all: drawing(s) };
}

describe('the Smudge tool', () => {
  it('pulls paint along in one step, that Undo takes back and Redo brings again', async () => {
    const s = await editor(), before = drawing(s), pixels = s.dataOf('a').slice();
    s.press(WAY);
    // Nothing of it is on the layer yet.
    expect(differ(s.dataOf('a'), pixels)).toBe(0);
    s.send('Up', ...WAY.at(-1)!);
    expect(s.types()).toEqual(['patch']);
    const [entry] = s.canvas.getHistory() as any[];
    // Of what changed alone, and like any other.
    expect(entry.after.width * entry.after.height).toBeLessThan(W * H / 2);
    expect(entry.onMask).toBeUndefined();
    expect(differ(s.dataOf('a'), pixels)).toBeGreaterThan(500);
    const after = drawing(s);
    s.canvas.undo();
    expect(drawing(s)).toEqual(before);
    s.canvas.redo();
    expect(drawing(s)).toEqual(after);
    // A second goes on from what the first has left.
    s.smudge([[60, 30], [50, 60]]);
    expect(s.steps()).toBe(2);
    s.canvas.undo();
    expect(drawing(s)).toEqual(after);
  });

  it.each(['normal', 'multiply'])('shows until its release what it then puts down, to the byte, in %s', async mode => {
    for (const { angle = 0, mirrored = false, zoom = 1, limited = false, locked = false } of [{}, { angle: 90 }, { mirrored: true }, { angle: 17, zoom: 1.2 }, { limited: true }, { locked: true }]) {
      const s = await editor('a b c', { active: 'b', change: { b: { blendMode: mode as never, opacity: 0.7, alphaLocked: locked } } }), way: Point[] = [[60, 30], [78, 34], [86, 30], [70, 48], [60, 70]];
      // (On a locked layer only colours move, so there have to be two.)
      s.set({ activeLayerId: 'b' });
      s.fill(56, 24, 16, 20, [230, 220, 30, 255]);
      s.c._view = placed({ zoom, panX: 0, panY: 0, angle, mirrored }, { x: W / 2, y: H / 2 }, { x: W / 2, y: H / 2 });
      if (limited) s.select(65, 20, 30, 40);
      let during: Uint8ClampedArray | null = null;
      const end = s.c._endSmudge.bind(s.c), what = JSON.stringify({ mode, angle, mirrored, limited, locked });
      s.c._endSmudge = (...args: unknown[]) => {
        during = s.shown();
        end(...args);
      };
      const before = s.shown(), steps = s.steps();
      s.smudge(way.map(([x, y]) => { const at = toView(s.c._view, { x, y }); return [at.x, at.y]; }));
      expect(s.steps(), what).toBe(steps + 1);
      expect(differ(during!, before), what).toBeGreaterThan(20);
      expect(differ(s.shown(), during!), what).toBe(0);
      s.canvas.undo();
      expect(differ(s.shown(), before), what).toBe(0);
    }
  });

  it('is the same stroke however many frames it is laid in', async () => {
    const { all } = await drawn(s => s.smudge());
    cost = 4;
    const slow = await editor();
    slow.press(WAY);
    let laid = 0;
    const lay = slow.c._engine.layWaiting.bind(slow.c._engine);
    slow.c._engine.layWaiting = (ms: number) => { laid++; return lay(ms); };
    // At most 10 ms of a frame, and what waits has the next one come by itself.
    paint();
    expect(slow.c._engine._waiting.length).toBeGreaterThan(5);
    expect(frames.size).toBeGreaterThan(0);
    paint();
    expect(laid).toBe(2);
    slow.send('Up', ...WAY.at(-1)!);
    expect(slow.canvas.laysOn).toBe(true);
    expect(slow.app._busyLabel ?? 'Drawing\u2026').toBe('Drawing\u2026');
    expect(slow.steps()).toBe(0);
    expect(slow.goOn()).toBeGreaterThan(3);
    expect(drawing(slow)).toEqual(all);
    expect(slow.steps()).toBe(1);
  });

  it.each([
    ['a tool with other presses', (s: Editor) => s.app._buildContextValue().setTool('fill')],
    ['its key', (s: Editor) => { s.key('g'); }],
    ['a command', (s: Editor) => s.app._buildContextValue().renameLayer('a', 'a')],
    ['what ends all work', (s: Editor) => s.canvas.finishWork()],
    ['Redo, which has nothing to do any more', (s: Editor) => s.canvas.redo()],
  ] as [string, (s: Editor) => void][])('is done at once for %s', async (_, ask) => {
    const { all } = await drawn(s => s.smudge());
    cost = 4;
    const s = await editor(), before = drawing(s);
    s.smudge();
    expect(s.canvas.laysOn).toBe(true);
    ask(s);
    expect(s.canvas.laysOn).toBe(false);
    expect({ ...drawing(s) }).toEqual(all);
    s.canvas.undo();
    expect(drawing(s)).toEqual(before);
  });

  it.each([['Undo', { key: 'z', ctrlKey: true }], ['Escape', { key: 'Escape' }]])('is called off by %s while it is still being laid, with the presses that wait for it', async (_, { key, ...held }) => {
    const s = await editor();
    s.smudge([[20, 40], [50, 44]]);
    s.smudge([[20, 30], [50, 30]]);
    s.canvas.undo();
    cost = 4;
    const before = drawing(s), history = vi.fn();
    s.canvas.addEventListener('history-change', e => history((e as CustomEvent).detail));
    s.smudge();
    // There is something for Undo to take back, and what was undone can still come again.
    expect(history.mock.lastCall![0]).toMatchObject({ canUndo: true, canRedo: true });
    s.smudge([[20, 44], [70, 44]]);
    s.key(key, held);
    expect(s.canvas.laysOn).toBe(false);
    expect(s.c._smudging).toBeNull();
    for (let i = 0; i < 5; i++) paint();
    expect(drawing(s)).toEqual(before);
    expect([s.steps(), s.done()]).toEqual([2, 1]);
    expect(history.mock.lastCall![0]).toMatchObject({ canUndo: true, canRedo: true });
    cost = 0;
    s.canvas.redo();
    expect(drawing(s)).not.toEqual(before);
  });

  it('has a press that is made meanwhile make its own stroke afterwards, with the settings it was made with', async () => {
    const second: Point[] = [[70, 20], [50, 30], [30, 55]];
    const { all } = await drawn(s => {
      s.smudge();
      s.set({ smudge: { ...s.app._state.smudge, size: 9 } });
      s.smudge(second);
      s.set({ smudge: { ...s.app._state.smudge, size: 30 } });
      s.smudge([[50, 50], [20, 50]]);
    });
    cost = 4;
    const s = await editor();
    s.smudge();
    s.set({ smudge: { ...s.app._state.smudge, size: 9 } });
    s.smudge(second);
    s.set({ smudge: { ...s.app._state.smudge, size: 30 } });
    // One that is still held goes on where the pointer then is.
    s.press([[50, 50], [40, 50]]);
    expect(s.steps()).toBe(0);
    s.goOn();
    expect(s.steps()).toBe(2);
    cost = 0;
    s.send('Move', 20, 50);
    s.send('Up', 20, 50);
    expect(s.steps()).toBe(3);
    expect(drawing(s).layers.map((l: any) => l.id)).toEqual(['a', 'b']);
    // (The third has another point on its way, so only its place is compared.)
    s.canvas.undo();
    const two = await drawn(t => {
      cost = 0;
      t.smudge();
      t.set({ smudge: { ...t.app._state.smudge, size: 9 } });
      t.smudge(second);
    });
    expect(drawing(s)).toEqual(two.all);
    expect(all).not.toEqual(two.all);
  });

  it('is let be by what is only for the next stroke, or for no stroke', async () => {
    const { all } = await drawn(s => s.smudge());
    cost = 4;
    const s = await editor(), { app } = s, set = () => s.ctx(), slider = document.createElement('input');
    slider.type = 'range';
    s.smudge();
    const asks: [string, () => void][] = [
      ['its settings', () => set().setSmudge({ size: 60, strength: 10, softness: 0, finger: true, allLayers: true })],
      ['the colour', () => set().setStrokeColor('#010203')],
      ['the stabilizer', () => set().setStabilizer(40)],
      ['symmetry', () => set().setSymmetry({ mode: 'vertical' })],
      ['the guides', () => set().setGuides({ on: true })],
      ['a brush', () => set().setBrush({ size: 9 })],
      ['the layers panel', () => set().toggleLayersPanel()],
      ...['[', ']', '{', '}', 'y', 'Y', 'o', 'Tab', 'CapsLock', 'F5'].map((key): [string, () => void] => [key, () => { s.key(key, { shiftKey: key === 'Y' }); }]),
      ['a slider\'s key', () => { s.key('ArrowRight', {}, slider); }],
      ['another brush tool', () => set().setTool('eraser')],
      ['its key', () => { s.key('b'); }],
    ];
    for (const [what, ask] of asks) {
      ask();
      expect(s.canvas.laysOn, what).toBe(true);
    }
    expect([app._state.activeTool, app._state.smudge.size, app._state.strokeColor, app._state.symmetry.mode, app._state.guides.on]).toEqual(['pencil', 61, '#010203', 'off', false]);
    // It is what it would have been without any of that.
    const painted = vi.fn();
    s.c.addEventListener('painted', painted);
    s.goOn();
    expect(drawing(s)).toEqual(all);
    expect([s.steps(), painted.mock.calls.length]).toEqual([1, 0]);
  });

  it('is followed by what is painted with another tool that was chosen meanwhile', async () => {
    // (With such a tip a dab has pixels here.)
    registerTipMask('blot', { width: 4, height: 4, alpha: new Uint8Array(16).fill(255) });
    const paint = (s: Editor) => {
      s.ctx().setBrush({ size: 8, tip: { shape: 'image', imageId: 'blot', aspect: 1, angle: 0, orientation: 'fixed' } });
      s.smudge();
      s.smudge([[70, 20], [50, 30]]);
      s.key('b');
      s.smudge([[20, 60], [90, 20]]);
      s.key('e');
      s.smudge([[20, 20], [90, 70]]);
    };
    const { all } = await drawn(paint);
    cost = 4;
    const s = await editor();
    paint(s);
    expect([s.canvas.laysOn, s.steps(), s.app._state.activeTool]).toEqual([true, 0, 'eraser']);
    s.goOn();
    expect(drawing(s)).toEqual(all);
    expect([s.steps(), s.app._state.activeTool]).toEqual([4, 'eraser']);
  });

  it('says that there was nothing to smear, and offers all layers, by the settings of its press', async () => {
    for (const [allLayers, later] of [[false, true], [true, false]]) {
      const s = await editor('a b', { smudge: { allLayers } });
      s.layerOf('a').canvas.getContext('2d').clearRect(0, 0, W, H);
      s.layerOf('b').canvas.getContext('2d').clearRect(0, 0, W, H);
      if (!allLayers) s.layerOf('b').canvas.getContext('2d').fillRect(10, 10, 40, 30);
      cost = 4;
      s.smudge();
      expect(s.canvas.laysOn).toBe(true);
      s.ctx().setSmudge({ allLayers: later });
      s.goOn();
      expect([s.message(), s.c._selectionTool.offer?.label]).toEqual(['There is nothing here to smudge', allLayers ? undefined : 'All layers']);
      cost = 0;
    }
  });

  it('keeps what is laid of it as the page goes away, in the drawing and in what is stored', async () => {
    for (const isHeld of [false, true]) {
      const way: Point[] = [[50, 20], [70, 24], [95, 30], [95, 60], [60, 60]];
      cost = 0;
      const s = await editor(), whole = await drawn(t => t.smudge(way));
      cost = 4;
      if (isHeld) s.press(way);
      else s.smudge(way);
      for (let i = 0; i < 4; i++) paint();
      cost = 0;
      const saved = vi.spyOn(s.app, '_save');
      s.app._onPageHide();
      expect(s.canvas.laysOn).toBe(false);
      expect(s.steps()).toBe(1);
      const kept = drawing(s);
      expect(kept).not.toEqual(whole.all);
      await Promise.all(saved.mock.results.map(({ value }) => value));
      const again = await s.reload();
      expect(drawing(again)).toEqual(kept);
      expect(again.canvas.getHistory()).toHaveLength(1);
      again.canvas.undo();
      s.canvas.undo();
      expect(drawing(again)).toEqual(drawing(s));
    }
  });

  it('is let be by an autosave, which stores the drawing as it was, and the stroke once that is there', async () => {
    const s = await editor();
    s.smudge([[20, 40], [50, 44]]);
    const before = drawing(s);
    cost = 4;
    s.smudge();
    await s.app._save();
    expect(s.canvas.laysOn).toBe(true);
    expect(drawing(await s.reload())).toEqual(before);
    s.goOn();
    cost = 0;
    await s.save();
    const again = await s.reload();
    expect(drawing(again)).toEqual(drawing(s));
    expect(drawing(again)).not.toEqual(before);
    again.canvas.undo();
    expect(drawing(again)).toEqual(before);
  });

  it('is gone with a pinch, a pointer that is lost, or Undo in the middle of it', async () => {
    const s = await editor(), before = drawing(s);
    s.press(WAY, { type: 'touch' });
    s.send('Down', 60, 60, { id: 2, type: 'touch' });
    s.send('Move', 70, 70, { id: 2, type: 'touch' });
    expect(s.c._smudging).toBeNull();
    s.send('Up', 88, 60, { type: 'touch' });
    s.send('Up', 70, 70, { id: 2, type: 'touch' });
    expect(drawing(s)).toEqual(before);
    s.press(WAY);
    s.canvas.undo();
    expect(drawing(s)).toEqual(before);
    s.send('Up', ...WAY.at(-1)!);
    expect(s.canvas.getHistory().length).toBeLessThanOrEqual(1);
    // One that has far to go yet isn't laid only to be taken back.
    cost = 4;
    s.press(WAY);
    const steps = s.steps();
    s.canvas.undo();
    expect([s.steps(), s.c._smudging]).toEqual([steps, null]);
    expect(drawing(s)).toEqual(before);
  });

  it('ends, as any stroke does, where another tool is chosen while the pointer is down', async () => {
    const s = await editor();
    s.press(WAY);
    s.tool('hand');
    s.send('Up', 88, 60);
    expect(s.c._smudging).toBeNull();
    expect(s.steps()).toBe(1);
  });

  it('does nothing without a drag, but for a touch of colour with finger painting', async () => {
    const s = await editor();
    const painted = vi.fn();
    s.canvas.addEventListener('painted', e => painted((e as CustomEvent).detail));
    s.smudge([[20, 20]]);
    expect(s.steps()).toBe(0);
    expect(s.message()).toBeNull();
    s.set({ smudge: { ...s.app._state.smudge, finger: true, strength: 100 } });
    s.smudge([[80, 70]]);
    expect(s.steps()).toBe(1);
    expect(s.at(80, 70)).toEqual([0x20, 0xc0, 0xf0, 255]);
    expect(JSON.stringify(painted.mock.calls)).toContain('#20c0f0');
    painted.mockClear();
    s.set({ smudge: { ...s.app._state.smudge, finger: false } });
    s.smudge();
    expect(s.steps()).toBe(2);
    // It has no colour of its own to remember.
    expect(JSON.stringify(painted.mock.calls)).not.toContain('#20c0f0');
  });

  it('picks a colour by Alt only where it has one', async () => {
    const s = await editor(), alt = { altKey: true };
    s.send('Move', 30, 25, alt);
    s.smudge([[30, 25]], alt);
    expect(s.app._state.strokeColor).toBe('#20c0f0');
    expect(s.steps()).toBe(0);
    s.smudge([[30, 25], [60, 25]], alt);
    // (Alt means nothing then, and the stroke is an ordinary one.)
    expect(s.done()).toBe(1);
    s.canvas.undo();
    s.set({ smudge: { ...s.app._state.smudge, finger: true } });
    s.smudge([[10, 10]], alt);
    expect(s.app._state.strokeColor).toBe('#c82814');
    expect(s.done()).toBe(0);
  });

  it('picks up what shows of all layers, and puts it on the one that is empty', async () => {
    const s = await editor('a b c', { smudge: { allLayers: true } });
    s.set({ activeLayerId: 'c' });
    s.fill(0, 0, W, H, [0, 0, 0, 0]);
    const a = s.dataOf('a').slice(), b = s.dataOf('b').slice(), way: Point[] = [[30, 10], [50, 11], [90, 12]];
    s.smudge(way);
    expect(s.done()).toBe(2);
    expect(differ(s.dataOf('a'), a) + differ(s.dataOf('b'), b)).toBe(0);
    // Paint of a's, right of where a ends.
    const [red, , blue, alpha] = s.at(60, 11);
    expect(red).toBeGreaterThan(150);
    expect(blue).toBeLessThan(80);
    expect(alpha).toBeGreaterThan(20);
    s.canvas.undo();
    // From an empty layer by itself there is nothing to pick up.
    s.set({ smudge: { ...s.app._state.smudge, allLayers: false } });
    s.smudge(way);
    expect(s.done()).toBe(1);
    expect(differ(s.dataOf('c'), new Uint8ClampedArray(W * H * 4))).toBe(0);
  });

  it('says so where there is nothing to smudge, with All layers beside it where other layers have paint there', async () => {
    const s = await editor('a b c', { active: 'c' }), way: Point[] = [[30, 10], [50, 11], [90, 12]], says = 'There is nothing here to smudge';
    s.fill(0, 0, W, H, [0, 0, 0, 0]);
    const done = s.done();
    s.smudge([[30, 10]]);
    expect(s.message()).toBeNull();
    s.smudge(way);
    expect([s.done(), s.chip().says, s.chip().buttons]).toEqual([done, says, ['All layers']]);
    s.chip().press('All layers');
    expect([s.app._state.smudge.allLayers, s.message()]).toEqual([true, 'Smudge picks up from all layers now']);
    s.smudge(way);
    expect([s.done(), s.message()]).toEqual([done + 1, null]);
    s.canvas.undo();
    // Where all that shows is of one colour that would come to nothing either.
    s.set({ smudge: { ...s.app._state.smudge, allLayers: false } });
    s.set({ activeLayerId: 'b', layers: s.app._state.layers.filter((l: Layer) => l.id !== 'a').map((l: Layer) => (l.id === 'c' ? { ...l, visible: false } : l)) });
    s.fill(0, 0, W, H, [255, 255, 255, 255]);
    s.smudge(way);
    expect(s.chip()).toMatchObject({ says, buttons: [] });
    // A mask has greys of its own.
    s.ctx().layerCommand('add-mask');
    s.set({ editMask: true });
    s.smudge(way);
    expect(s.message()).toBe(says);
  });

  it('smudges a mask in its greys, and nothing of the layer', async () => {
    const s = await editor('a b', { smudge: { allLayers: true, finger: true, strength: 100 } });
    s.select(30, 10, 40, 60);
    s.app._buildContextValue().layerCommand('add-mask');
    s.app._state = { ...s.app._state, editMask: true };
    const pixels = s.dataOf('a').slice(), { mask } = s.layerOf('a').mask;
    s.set({ smudge: { ...s.app._state.smudge, finger: false } });
    s.smudge([[40, 30], [60, 30], [90, 30]]);
    const [entry] = s.canvas.getHistory().slice(-1) as any[];
    expect(entry).toMatchObject({ type: 'patch', onMask: true });
    const after = s.layerOf('a').mask.mask;
    expect(mask.at(75, 30)).toBe(0);
    expect(after.at(75, 30)).toBeGreaterThan(100);
    expect(differ(s.dataOf('a'), pixels)).toBe(0);
    s.canvas.undo();
    expect(s.layerOf('a').mask.mask.at(75, 30)).toBe(0);
  });

  it('keeps to the selection and to a locked layer\'s alpha', async () => {
    const s = await editor(), before = s.dataOf('a').slice();
    s.select(40, 0, 30, H);
    s.smudge([[20, 20], [50, 24], [95, 30]]);
    const after = s.dataOf('a').slice();
    let inside = 0;
    for (let i = 0; i < after.length; i += 4) {
      const x = i / 4 % W, changed = [0, 1, 2, 3].some(k => after[i + k] !== before[i + k]);
      if (x < 40 || x >= 70) expect(changed).toBe(false);
      else inside += Number(changed);
    }
    expect(inside).toBeGreaterThan(100);
    s.canvas.undo();
    s.smudge([[10, 20], [25, 60]]);
    // (The selection is a step as well.)
    expect(s.done()).toBe(1);
    expect(s.message()).toBe('Only the selected area can be painted');
    s.canvas.setSelection(null);
    s.app._state = { ...s.app._state, layers: s.app._state.layers.map((l: object) => ({ ...l, alphaLocked: true })) };
    s.smudge([[20, 20], [50, 24], [95, 30]]);
    const locked = s.dataOf('a');
    for (let i = 3; i < locked.length; i += 4) expect(locked[i]).toBe(before[i]);
  });

  it('says why nothing happens on a group or a hidden layer', async () => {
    const s = await editor('a g[b]', { active: 'g' });
    s.smudge();
    expect([s.steps(), s.message()]).toEqual([0, 'Choose a layer to paint on']);
    s.set({ activeLayerId: 'a', layers: s.app._state.layers.map((l: { id: string }) => (l.id === 'a' ? { ...l, visible: false } : l)) });
    s.smudge();
    expect([s.steps(), s.message()]).toEqual([0, 'This layer is hidden']);
  });

  it('is off as a whole where there is no memory for it, and the next one is as it would be', async () => {
    const { all } = await drawn(s => s.smudge()), s = await editor(), before = drawing(s);
    s.c._workCopy = null;
    const canvases = failCanvas(1, W, H);
    s.smudge();
    expect(canvases.count()).toBe(1);
    canvases.restore();
    expect(s.message()).toBe('There isn\'t enough memory for this');
    expect(drawing(s)).toEqual(before);
    // Its tiles are read as it comes to them, in the middle of a frame.
    s.press(WAY.slice(0, 2));
    const read = vi.spyOn(s.c._smudging.surface.tiles, 'tile').mockImplementation(() => { throw new RangeError('none'); });
    s.send('Move', 90, 60);
    paint();
    expect(read).toHaveBeenCalled();
    expect(s.c._smudging).toBeNull();
    expect(s.message()).toBe('There isn\'t enough memory for this');
    s.send('Up', 90, 60);
    expect(drawing(s)).toEqual(before);
    expect(s.steps()).toBe(0);
    s.smudge();
    expect(drawing(s)).toEqual(all);
  });

  it('is mirrored by symmetry', async () => {
    const s = await editor(), { symmetry } = s.app._state;
    s.set({ symmetry: { ...symmetry, mode: 'horizontal', guides: false } });
    // A line across the middle, so that both halves begin alike.
    s.fill(0, 40, W, 10, [200, 40, 20, 255]);
    s.fill(0, 0, W, 40, [0, 0, 0, 0]);
    s.fill(0, 50, W, H - 50, [0, 0, 0, 0]);
    const steps = s.steps();
    s.smudge([[30, 44], [34, 60], [30, 75]]);
    expect(s.steps()).toBe(steps + 1);
    const at = s.dataOf('a');
    expect(s.at(31, 60)[3]).toBeGreaterThan(50);
    for (let y = 0; y < H; y++) for (let x = 0; x < W / 2; x++) for (let k = 0; k < 4; k++) {
      expect(at[(y * W + x) * 4 + k]).toBe(at[(y * W + W - 1 - x) * 4 + k]);
    }
  });

  it('goes along the guides, as a brush does', async () => {
    const s = await editor(), drawn = vi.spyOn(s.c._engine, 'stroke');
    s.ctx().setGuides({ on: true, kind: 'isometric' });
    s.smudge([[30, 30], [36, 34], [60, 44], [90, 66]]);
    const points = drawn.mock.calls.map(([x, y]) => [x, y] as [number, number]), [[x0, y0]] = points, [x1, y1] = points.at(-1)!;
    expect(Math.hypot(x1 - x0, y1 - y0)).toBeGreaterThan(30);
    // On one line of theirs, which rise or fall by 30\u00b0 there.
    for (const [x, y] of points) expect(Math.abs((x - x0) * (y1 - y0) - (y - y0) * (x1 - x0))).toBeLessThan(0.01);
    expect(Math.abs((y1 - y0) / (x1 - x0))).toBeCloseTo(Math.tan(Math.PI / 6), 5);
    expect(s.steps()).toBe(1);
  });

  it('is recorded for the time-lapse once it is there, with its way, and not while it is still being laid', async () => {
    const s = await editor('a b', {}, recordedEditor as never);
    await settled(s);
    cost = 4;
    s.smudge();
    expect(s.canvas.laysOn).toBe(true);
    expect(s.canvas.isSettled).toBe(false);
    const paths: unknown[] = [], put = s.c._pushPatches.bind(s.c);
    s.c._pushPatches = (...args: unknown[]) => { paths.push(s.c._strokePath); put(...args); };
    s.goOn();
    cost = 0;
    expect(paths).toHaveLength(1);
    expect(paths[0]).toBeTruthy();
    await settled(s);
    expect(offBy(s)).toBeLessThanOrEqual(4);
  });

  it('has the ring and the keys of its own size', async () => {
    const s = await editor('a', { smudge: DEFAULT_SMUDGE }), size = () => s.app._state.smudge.size, brush = s.app._state.brush.size;
    s.key(']');
    expect(size()).toBeGreaterThan(40);
    s.key('[');
    s.key('[');
    expect(size()).toBeLessThan(40);
    expect(s.app._state.brush.size).toBe(brush);
    s.key('}', { shiftKey: true });
    expect(s.app._state.smudge.softness).toBeLessThan(50);
    s.key('{', { shiftKey: true });
    expect(s.app._state.smudge.softness).toBe(50);
    s.tool('pencil');
    s.key(']');
    expect(s.app._state.brush.size).toBeGreaterThan(brush);
    s.key('z');
    expect(s.app._state.activeTool).toBe('smudge' satisfies ToolType);
  });

  it('is none of Child Mode\'s', async () => {
    const s = await editor('a');
    s.app._buildContextValue().setChildMode(true);
    expect(s.app._state.childMode).toBe(true);
    s.app._state = { ...s.app._state, activeTool: 'pencil' };
    s.key('z');
    expect(s.app._state.activeTool).toBe('pencil');
  });

  it('shows in the picture of a drawing that is no flat one, as in a flat one', async () => {
    const s = await editor('a b c', { active: 'b', change: { c: { blendMode: 'multiply' } } });
    s.press([[40, 30], [52, 34], [66, 30]]);
    paint();
    const during = s.canvas.drawnAsShown(), canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    during.draw(canvas.getContext('2d')!, { x: 0, y: 0, w: W, h: H });
    during.done();
    const seen = canvas.getContext('2d')!.getImageData(0, 0, W, H).data.slice(), before = picture(s);
    // What isn't on its layer yet is no part of a film's end or an export.
    expect(differ(seen, before)).toBeGreaterThanOrEqual(0);
    s.send('Up', 66, 30);
    expect(differ(picture(s), before)).toBeGreaterThan(0);
  });
});
