import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearTipMasks, registerTipMask } from '../src/engine/tip-images.ts';
import type { ToolType } from '../src/types.ts';
import { placed, toView, type View } from '../src/utils/view.ts';
import { installStreams } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { H, selectionEditor, W } from './selection-editor.ts';

// At an angle a frame is drawn only where something has changed. After every
// step here it is, to the byte, the frame that is drawn whole: each pixel takes
// the nearest one here, where a browser mixes them.

beforeEach(() => {
  installStreams();
  installPixelCanvas({ matrices: true });
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});
afterEach(() => {
  clearTipMasks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const SIZE = { width: 230, height: 210 };

async function editor({ zoom = 1.25, angle = 17, mirrored = false, mode = 'normal' } = {}) {
  const s = await selectionEditor({ layers: 3, tool: 'pencil', view: SIZE }), { c, canvas } = s;
  const view: View = placed({ zoom, panX: 0, panY: 0, angle, mirrored }, { x: W / 2, y: H / 2 }, { x: SIZE.width / 2, y: SIZE.height / 2 });
  const context = () => s.app._buildContextValue();
  for (const [i, id] of ['l1', 'l2', 'l3'].entries()) {
    s.app._state = { ...s.app._state, activeLayerId: id };
    for (let n = 0; n < 5; n++) s.fill((n * 41 + i * 17) % 90, (n * 23 + i * 11) % 60, 24, 17, [40 * n, 255 - 50 * i, n % 2 * 200, i ? 170 : 255]);
  }
  s.app._state = { ...s.app._state, activeLayerId: 'l2', strokeColor: '#2060c0', useFill: true, fillColor: '#c04020', brush: { ...s.app._state.brush, size: 7 } };
  if (mode !== 'normal') context().setLayerBlendMode('l2', mode as never);
  c._view = view;

  let parts = 0, wholes = 0;
  const paint = c._paintView.bind(c);
  vi.spyOn(c, '_paintView').mockImplementation((...args: any[]) => {
    if (args[1].clip) parts++;
    else wholes++;
    paint(...args);
  });
  const dataOf = (canvas: HTMLCanvasElement) => canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
  /** Draws a frame, and all of that view apart: what differs. */
  const frame = (what: string) => {
    c._composite(false);
    const all = document.createElement('canvas');
    Object.assign(all, SIZE);
    // By the view that is shown: a pan by less than a pixel waits.
    paint(all.getContext('2d'), { view: c._turnedFrames._last.view, ...SIZE }, false);
    const shown = dataOf(c.mainCanvas), wanted = dataOf(all);
    expect(shown.reduce((n, value, i) => n + Number(value !== wanted[i]), 0), what).toBe(0);
  };
  let now = 5000;
  const send = (what: 'Down' | 'Move' | 'Up', x: number, y: number) => {
    now += 700;
    const at = toView(view, { x, y });
    c[`_onPointer${what}`]({
      pointerId: 1, pointerType: 'mouse', isPrimary: true, button: what === 'Move' ? -1 : 0, buttons: what === 'Up' ? 0 : 1,
      clientX: at.x, clientY: at.y, pressure: 0.5, tiltX: 0, tiltY: 0, twist: 0, timeStamp: now, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false,
      preventDefault() {}, stopPropagation() {}, getCoalescedEvents: () => [],
    });
  };
  frame('the first');
  return {
    ...s, context, view, frame, tool: (name: ToolType) => { s.tool(name); },
    set: (state: object) => { s.app._state = { ...s.app._state, ...state }; },
    /** Drags with a frame after each move and after the release. */
    drag(what: string, ...points: [number, number][]) {
      send('Down', ...points[0]);
      points.slice(1).forEach((p, i) => { send('Move', ...p); frame(`${what}, move ${i + 1}`); });
      send('Up', ...points.at(-1)!);
      frame(`${what}, let go of`);
    },
    counts: () => ({ parts, wholes }),
    canvas, c,
  };
}

const VIEWS = [{ angle: 17 }, { angle: -133.7, mirrored: true, zoom: 0.8 }, { angle: 45, zoom: 2.3 }];

describe('a frame at an angle drawn in parts is the whole one', () => {
  for (const mode of ['normal', 'multiply']) {
    const over = mode === 'normal' ? 'flat layers' : 'the picture of a stack';
    for (const at of VIEWS) {
      it(`over ${over} at ${at.angle}°`, async () => {
        const s = await editor({ ...at, mode });
        s.drag('a stroke', [20, 20], [30, 25], [38, 40], [52, 44]);
        s.tool('eraser');
        s.drag('the eraser', [40, 20], [42, 30], [38, 50]);
        s.context().setSmudge({ size: 12, strength: 90 });
        s.tool('smudge');
        s.drag('smudging', [30, 20], [45, 30], [60, 34], [58, 50]);
        s.canvas.undo();
        s.frame('smudging undone');
        s.canvas.redo();
        s.tool('eraser');
        s.canvas.undo();
        s.frame('Undo');
        s.canvas.redo();
        s.frame('Redo');
        s.tool('pencil');
        s.set({ symmetry: { ...s.app._state.symmetry, mode: 'four', guides: false } });
        s.drag('a stroke of four', [15, 15], [25, 18], [30, 28]);
        s.tool('smudge');
        s.drag('smudging with four', [15, 15], [35, 28], [30, 48]);
        s.context().setLiquify({ way: 'pinch', size: 40, strength: 100 });
        s.tool('liquify');
        s.drag('pinching with four', [25, 25], [28, 25]);
        s.set({ symmetry: { ...s.app._state.symmetry, mode: 'none' } });
        s.context().setLiquify({ way: 'push' });
        s.drag('pushing', [40, 20], [58, 32], [52, 50]);
        for (const [what, go] of [
          ['one press undone', () => s.canvas.undo()], ['both undone', () => s.canvas.undo()], ['redone', () => s.canvas.redo()], ['reset', () => s.c._resetOpenWork()],
          ['as it was reset from', () => s.canvas.undo()], ['called off', () => s.canvas.cancelOpenWork()], ['brought back', () => s.chip().press('Bring back')],
          ['kept', () => s.canvas.acceptOpenWork()], ['undone as one step', () => s.canvas.undo()],
        ] as [string, () => void][]) {
          go();
          s.frame(`bent, ${what}`);
        }
        s.tool('gradient');
        s.drag('a gradient', [30, 20], [50, 30], [80, 70]);
        s.drag('its end', [80, 70], [70, 60], [20, 55]);
        for (const [what, go] of [
          ['a slider that is held', () => { s.app._buildContextValue().holdGradient(true); s.context().setGradient({ opacity: 0.4 }); }],
          ['the slider let go of', () => s.app._buildContextValue().holdGradient(false)],
          ['of another kind', () => s.context().setGradient({ kind: 'radial' })],
          ['undone', () => s.canvas.undo()], ['redone', () => s.canvas.redo()], ['called off', () => s.canvas.cancelOpenWork()],
          ['brought back', () => s.chip().press('Bring back')], ['kept', () => s.canvas.acceptOpenWork()], ['undone as one step', () => s.canvas.undo()],
        ] as [string, () => void][]) {
          go();
          s.c.setsGradient = s.app._gradientHeld;
          s.c._syncGradient();
          s.frame(`a gradient, ${what}`);
        }
        s.tool('rectangle');
        s.drag('a rectangle', [60, 20], [80, 35], [85, 50]);
        s.context().setGuides({ on: true, kind: 'isometric' });
        s.drag('a rectangle on a plane of the guides', [40, 40], [60, 42], [70, 70], [80, 40]);
        s.tool('pencil');
        s.drag('a stroke along the guides', [20, 60], [30, 55], [60, 45], [40, 50]);
        s.context().setGuides({ on: false });
        s.select(20, 20, 40, 30);
        s.tool('pencil');
        s.drag('a stroke within the selection', [10, 40], [30, 42], [70, 30]);
        s.tool('gradient');
        s.drag('a gradient within the selection', [10, 40], [30, 42], [70, 30]);
        s.canvas.acceptOpenWork();
        s.canvas.undo();
        s.frame('a gradient within the selection undone');
        s.tool('select');
        s.drag('a float', [30, 30], [36, 33], [45, 41]);
        s.canvas.setTransformValue('rotation', 90);
        s.frame('a float turned');
        s.canvas.setTransformValue('width', 25);
        s.frame('a float scaled');
        s.canvas.commitTransform();
        s.frame('a float laid down');
        s.canvas.setSelection(null);
        s.canvas.undo();
        s.frame('a float undone');
        s.context().setLayerOpacity('l2', 0.5, true);
        s.frame('a layer at a half');
        s.drag('selecting', [15, 15], [30, 40]);
        s.canvas.setSelection(null);
        s.tool('move');
        s.drag('the layer', [40, 40], [43, 41], [49, 47]);
        s.canvas.undo();
        s.frame('the layer moved back');
        const { parts, wholes } = s.counts();
        expect(parts).toBeGreaterThan(wholes);
      });
    }
  }

  it.each(['normal', 'multiply'])('while a stroke becomes a figure and goes with the pointer, in %s', async mode => {
    registerTipMask('blot', { width: 2, height: 2, alpha: new Uint8Array([255, 180, 90, 255]) });
    const s = await editor({ mode, mirrored: true, zoom: 0.8 }), oval = (i: number, r: number): [number, number] => [35 + r * Math.cos(i / 8), 45 + r * 0.7 * Math.sin(i / 8)];
    s.context().setBrush({ size: 6, tip: { shape: 'image', imageId: 'blot', aspect: 1, angle: 0, orientation: 'fixed' } });
    s.set({ symmetry: { ...s.app._state.symmetry, mode: 'vertical', guides: false } });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'] });
    s.send('Down', ...oval(0, 34));
    for (let i = 1; i <= 50; i++) s.send('Move', ...oval(i, 34));
    s.frame('drawn');
    vi.advanceTimersByTime(620);
    s.frame('snapped');
    for (const r of [14, 28, 8, 20]) {
      s.send('Move', ...oval(50, r));
      vi.advanceTimersByTime(60);
      s.frame(`taken to ${r}`);
    }
    const { parts, wholes } = s.counts();
    expect(parts).toBeGreaterThan(3 * wholes);
    s.send('Up', ...oval(50, 20));
    s.frame('let go of');
    expect(s.message()).toMatch('Snapped to an ellipse');
    s.chip().press('As drawn');
    s.frame('as drawn');
    s.canvas.undo();
    s.frame('undone');
  });

  it('while a layer is looked past, and once it shows again', async () => {
    const s = await editor({ mode: 'multiply' });
    s.canvas.showWithout('l2');
    s.frame('without it');
    s.canvas.showWithout(null);
    s.frame('with it');
  });

  it('through pans by whole pixels and by less', async () => {
    const s = await editor();
    for (const [x, y] of [[3, 0], [0, -5], [-2, 4], [0.4, 0], [0.4, 0.3], [-7.5, 2.2], [40, 30], [-400, 0]]) {
      s.canvas.setViewport({ ...s.canvas.getViewport(), panX: s.c._panX + x, panY: s.c._panY + y });
      s.frame(`by ${x}, ${y}`);
    }
    expect(s.counts().parts).toBeGreaterThan(5);
  });
});
