import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ToolType } from '../src/types.ts';
import { installStreams } from './helpers.ts';
import { failCanvas, installPixelCanvas } from './pixel-canvas.ts';
import { selectionEditor } from './selection-editor.ts';
import { asUpright, uprightView, type View } from '../src/utils/view.ts';

// What an upright view asks of the browser, call by call, is what it was
// before a view could be turned: what is expected here was written down by
// this very test on the code of that time.

/** Each frame: how many calls and settings the display got, and the canvas over it, each with a hash of them. */
const EXPECTED: Record<string, string> = {
  'nothing at 100%': '14 f5d28715, 0 811c9dc5',
  'selecting at 100%': '14 f5d28715, 52 f44debc3',
  'selected at 100%': '14 f5d28715, 66 e02e3860',
  'a float at 100%': '30 387b15ed, 282 8fc2a94f',
  'a float turned at 100%': '30 b72fb638, 94 934faccf',
  'laid down at 100%': '14 f5d28715, 2 0a26d38f',
  'cropping at 100%': '14 f5d28715, 82 2c9bed35',
  'a crop at 100%': '14 f5d28715, 41 31181e92',
  'symmetry at 100%': '14 f5d28715, 62 79f9cd21',
  'a stroke of five at 100%': '29 5051699d, 60 596d0fbb',
  'no lines at 100%': '14 f5d28715, 1 99249d04',
  'nothing at 250%': '14 a53c9988, 0 811c9dc5',
  'selecting at 250%': '14 a53c9988, 52 25c5960d',
  'selected at 250%': '14 a53c9988, 66 614ec3cf',
  'a float at 250%': '30 2f6c52a8, 282 93c74088',
  'a float turned at 250%': '30 868a79a7, 94 818ccfc2',
  'laid down at 250%': '14 a53c9988, 2 0a26d38f',
  'cropping at 250%': '14 a53c9988, 82 a8d4cf37',
  'a crop at 250%': '14 a53c9988, 41 1c9d72ff',
  'symmetry at 250%': '14 a53c9988, 62 8c6cd024',
  'a stroke of five at 250%': '29 5f930af2, 60 7f01df0e',
  'no lines at 250%': '14 a53c9988, 1 99249d04',
  'nothing at 60%': '14 f72e3b13, 0 811c9dc5',
  'selecting at 60%': '14 f72e3b13, 52 d6993f93',
  'selected at 60%': '14 f72e3b13, 66 8f5e8fe0',
  'a float at 60%': '30 94466531, 188 0905f739',
  'a float turned at 60%': '30 8d9d0454, 94 98e099d1',
  'laid down at 60%': '14 f72e3b13, 2 0a26d38f',
  'cropping at 60%': '14 f72e3b13, 82 1677abb1',
  'a crop at 60%': '14 f72e3b13, 41 b96e4f10',
  'symmetry at 60%': '14 f72e3b13, 62 cc7e3fa7',
  'a stroke of five at 60%': '29 9b718c51, 60 b9df23ed',
  'no lines at 60%': '14 f72e3b13, 1 99249d04',
};

/** FNV-1a, as eight hex digits. */
const hash = (text: string) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
};
const said = (value: unknown): string => {
  if (typeof value === 'number') return String(Math.round(value * 1e9) / 1e9 + 0);
  if (value instanceof HTMLCanvasElement) return `canvas ${value.width}×${value.height}`;
  if (value instanceof DOMMatrix) return `matrix ${[value.a, value.b, value.c, value.d, value.e, value.f].map(said).join(' ')}`;
  return Array.isArray(value) ? `[${value.map(said).join(' ')}]` : value && typeof value === 'object' ? Object.entries(value).map(([k, v]) => `${k}:${said(v)}`).join(' ') : String(value);
};

/** Notes all that a canvas is asked for from now on, and does it. */
function listen(canvas: HTMLCanvasElement): () => string[] {
  const ctx = canvas.getContext('2d') as any, getContext = canvas.getContext.bind(canvas) as (...args: unknown[]) => unknown;
  let calls: string[] = [];
  const heard = new Proxy(ctx, {
    get(target, prop) {
      const value = target[prop];
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        calls.push(`${String(prop)}(${args.map(said).join()})`);
        return value.apply(target, args);
      };
    },
    set(target, prop, value) {
      calls.push(`${String(prop)}=${said(value)}`);
      target[prop] = value;
      return true;
    },
  });
  canvas.getContext = ((...args: unknown[]) => (getContext(...args), heard)) as typeof canvas.getContext;
  return () => { const heardNow = calls; calls = []; return heardNow; };
}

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

it('asks for the same with a float, a crop, a selection and symmetry as before views could be turned', async () => {
  const frames: Record<string, string> = {};
  for (const [zoom, panX, panY] of [[1, 12, 7], [2.5, 31.5, -20.25], [0.6, 40, 33]]) {
    const s = await selectionEditor({ layers: 3, tool: 'select', view: { width: 330, height: 250 } }), { c, canvas } = s;
    Object.assign(c, { _zoom: zoom, _panX: panX, _panY: panY });
    s.app._state = { ...s.app._state, activeLayerId: 'l2', brush: { ...s.app._state.brush, size: 9 } };
    s.fill(10, 10, 60, 40, [200, 40, 90, 255]);
    const display = listen(c.mainCanvas), over = listen(c.previewCanvas);
    let now = 5000;
    const send = (what: 'Down' | 'Move' | 'Up', x: number, y: number, held: object = {}) => {
      now += 700;
      c[`_onPointer${what}`]({
        pointerId: 1, pointerType: 'mouse', isPrimary: true, button: what === 'Move' ? -1 : 0, buttons: what === 'Up' ? 0 : 1,
        clientX: panX + x * zoom, clientY: panY + y * zoom, pressure: 0.5, tiltX: 0, tiltY: 0, twist: 0, timeStamp: now,
        shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, ...held, preventDefault() {}, stopPropagation() {}, getCoalescedEvents: () => [],
      });
    };
    const drag = (x: number, y: number, dx: number, dy: number) => { send('Down', x, y); send('Move', x + dx / 2, y + dy / 2); send('Move', x + dx, y + dy); };
    const frame = (what: string) => {
      c._composite(false);
      const a = display(), b = over();
      frames[`${what} at ${zoom * 100}%`] = `${a.length} ${hash(a.join('\n'))}, ${b.length} ${hash(b.join('\n'))}`;
    };
    const tool = (name: ToolType) => { s.tool(name); c.willUpdate?.(new Map()); };

    frame('nothing');
    drag(15, 15, 40, 20);
    frame('selecting');
    send('Up', 55, 35);
    frame('selected');
    drag(30, 25, 9, 4);
    frame('a float');
    send('Up', 39, 29);
    canvas.setTransformValue('rotation', 30);
    frame('a float turned');
    canvas.commitTransform();
    frame('laid down');
    canvas.setSelection(null);
    tool('crop');
    drag(20, 10, 70, 50);
    frame('cropping');
    send('Up', 90, 60);
    frame('a crop');
    canvas.cancelCrop();
    tool('pencil');
    s.app._state = { ...s.app._state, symmetry: { ...s.app._state.symmetry, mode: 'radial', slices: 5, centre: { x: 50, y: 40 }, angle: 12, guides: true } };
    frame('symmetry');
    drag(20, 25, 40, 25);
    frame('a stroke of five');
    send('Up', 60, 50);
    tool('text');
    frame('no lines');
  }
  expect(frames).toEqual(EXPECTED);
});

it('asks for the same in a square view as in an upright one of the turned size, and for one draw more', async () => {
  const SIZE = { width: 330, height: 250 };
  /** The calls of a plain frame, one with a stroke and one with a float, to the canvas it is painted on and to the display. */
  const framesOf = async (view: View, size: { width: number; height: number }) => {
    const s = await selectionEditor({ layers: 3, tool: 'select', view: size }), { c } = s;
    s.app._state = { ...s.app._state, activeLayerId: 'l2' };
    s.fill(10, 10, 60, 40, [200, 40, 90, 255]);
    c._view = view;
    c._composite(false);
    const painted = c._squareCanvas ? listen(c._squareCanvas) : null, display = listen(c.mainCanvas), frames: string[][] = [], laid: string[][] = [];
    const frame = () => {
      c._composite(false);
      const shown = display();
      // That canvas keeps nothing of the frame before, its pixels per CSS pixel neither.
      frames.push(painted ? painted().slice(1) : shown);
      if (painted) laid.push(shown);
    };
    frame();
    s.select(20, 20, 30, 20);
    s.app._selectionCommand('transform');
    s.canvas.setTransformValue('x', 31);
    frame();
    s.canvas.commitTransform();
    s.canvas.setSelection(null);
    s.app._buildContextValue().setLayerOpacity('l2', 0.5, true);
    frame();
    return { frames, laid };
  };
  for (const [angle, mirrored] of [[90, false], [180, false], [-90, true], [0, true]] as const) {
    const view: View = { zoom: 1.5, panX: 170, panY: 131, angle, mirrored }, upright = asUpright(view, SIZE.width, SIZE.height);
    const turned = await framesOf(view, SIZE), straight = await framesOf(uprightView(1.5, upright.view.panX, upright.view.panY), upright);
    expect(upright.width).toBe(angle % 180 ? 250 : 330);
    expect(turned.frames, `at ${angle}`).toEqual(straight.frames);
    for (const calls of turned.laid) {
      expect(calls.filter(call => /^(draw|fill|stroke|clear)[A-Z(]/.test(call) && !call.startsWith('fillStyle'))).toEqual([`drawImage(canvas ${upright.width}×${upright.height},0,0)`]);
      expect(calls).toContain('imageSmoothingEnabled=false');
    }
  }
});

it('draws a square view all the same where there is no memory for that canvas', async () => {
  const s = await selectionEditor({ view: { width: 330, height: 250 } }), { c } = s;
  s.fill(10, 10, 60, 40, [200, 40, 90, 255]);
  c._view = { ...c._view, angle: 90 };
  const refused = failCanvas(1, 250, 330), calls = listen(c.mainCanvas);
  c._composite(false);
  refused.restore();
  expect(c._squareCanvas).toBeNull();
  expect(calls()).toEqual(expect.arrayContaining(['transform(0,4,-4,0,40,20)', 'drawImage(canvas 120×90,0,0)']));
  c._composite(false);
  expect(calls().filter(call => call.startsWith('drawImage'))).toEqual(['drawImage(canvas 250×330,0,0)']);
});
