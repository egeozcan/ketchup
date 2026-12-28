import { render } from 'lit';
import { afterEach, beforeEach, expect, vi } from 'vitest';
import { DEFAULT_LIQUIFY, type LiquifySettings } from '../src/tools/liquify-settings.ts';
import type { Layer } from '../src/types.ts';
import { installStreams } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { stackEditor } from './stack-editor.ts';

// The real app and canvas with the Liquify tool in hand. Frames are painted
// by `paint`, and time passes only where something asks for it: 10 ms with
// each event, and `machine.cost` with each look at the clock, so that a
// machine is as slow as a test says.

export type Point = [number, number];
export const machine = { clock: 1000, cost: 0 };
let frames: Map<number, FrameRequestCallback>, frameId: number;

/** Has the browser paint a frame. */
export const paint = () => {
  const due = [...frames.values()];
  frames.clear();
  for (const frame of due) frame(0);
};
export const framesDue = () => frames.size;

export function installLiquify() {
  beforeEach(() => {
    installStreams();
    installPixelCanvas({ matrices: true });
    frames = new Map();
    frameId = 0;
    machine.cost = 0;
    vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => { frames.set(++frameId, frame); return frameId; });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames.delete(id); });
    vi.spyOn(performance, 'now').mockImplementation(() => machine.clock += machine.cost);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
}

export const WAY: Point[] = [[12, 20], [30, 26], [48, 34], [70, 38], [88, 60]];
export const differ = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  let n = 0;
  for (let i = 0; i < a.length; i++) n += Number(a[i] !== b[i]);
  return n;
};

type Options = NonNullable<Parameters<typeof stackEditor>[1]> & { liquify?: Partial<LiquifySettings> };

export async function liquifyEditor(text = 'a b', { liquify = {}, ...options }: Options = {}, make: typeof stackEditor = stackEditor) {
  const s = await make(text, { tool: 'liquify', ...options });
  // (Where its hands begin.)
  machine.clock = 1000;
  return withLiquify(s, liquify);
}

/** What there is of an editor, with the tool in hand. */
export function withLiquify<E extends Awaited<ReturnType<typeof stackEditor>>>(s: E, liquify: Partial<LiquifySettings> = {}) {
  const { c, app } = s;
  delete c.scheduleComposite;
  app._state = { ...app._state, activeTool: 'liquify', liquify: { ...DEFAULT_LIQUIFY, size: 30, strength: 80, ...liquify } };
  const dataOf = (canvas: HTMLCanvasElement) => canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
  const send: E['send'] = (...args) => {
    machine.clock += 10;
    s.send(...args);
  };
  type Held = Parameters<E['send']>[3];
  const press = (points: Point[], held: Held = {}) => {
    send('Down', ...points[0], held);
    for (const p of points.slice(1)) send('Move', ...p, held);
  };
  const set = (state: object) => { app._state = { ...app._state, ...state }; };
  /** Lets time go by, a frame every 16 ms. */
  const wait = (ms: number) => {
    for (; ms > 0; ms -= 16) {
      machine.clock += Math.min(16, ms);
      s.advance(Math.min(16, ms));
      paint();
    }
  };
  return {
    ...s, send, press, set, wait,
    /** Presses, goes along these points and lets go. */
    bend(points = WAY, held: Held = {}) {
      press(points, held);
      send('Up', ...points.at(-1)!, held);
    },
    /** Holds the pointer still for so long. */
    hold(at: Point, ms: number, held: Held = {}) {
      send('Down', ...at, held);
      wait(ms);
      send('Up', ...at, held);
    },
    way: (way: LiquifySettings['way']) => set({ liquify: { ...app._state.liquify, way } }),
    layerOf: (id: string) => app._state.layers.find((l: Layer) => l.id === id),
    dataOf: (id: string) => dataOf(app._state.layers.find((l: Layer) => l.id === id).canvas).slice(),
    /** What the display shows, all of it drawn anew. */
    shown() {
      c._turnedFrames.forget();
      c._composite(false);
      return dataOf(c.mainCanvas).slice();
    },
    /** How many steps are done. */
    done: () => s.canvas.getHistoryIndex() + 1,
    /** Lays what waits of the press under its sign, frame by frame, and gives in how many. */
    goOn() {
      let n = 0;
      for (; c.laysOn && n < 1000; n++) paint();
      expect(c.laysOn).toBe(false);
      return n;
    },
    /** What stands at the canvas's lower edge, or null. */
    row() {
      const div = document.createElement('div');
      render(c.render(), div, { host: c });
      const row = div.querySelector('.crop-actions.open'), buttons = row && [...row.querySelectorAll('button')];
      return row && {
        label: row.getAttribute('aria-label'),
        says: row.querySelector('[role=status]')!.textContent,
        buttons: buttons!.map(b => b.textContent),
        press: (label: string) => buttons!.find(b => b.textContent === label)!.click(),
      };
    },
    /** What its buttons do. */
    keep: () => c.acceptOpenWork(),
    cancel: () => c.cancelOpenWork(),
    reset: () => c._resetOpenWork(),
    /** Whether anything is open, and what can be undone and done again as the buttons for that have it. */
    open: () => [c._openWork !== null, app._canUndo, app._canRedo],
  };
}
export type LiquifyEditor = Awaited<ReturnType<typeof liquifyEditor>>;
