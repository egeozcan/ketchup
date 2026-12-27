import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearTipMasks, registerTipMask } from '../src/engine/tip-images.ts';
import type { ToolType } from '../src/types.ts';
import { placed, toView, type View } from '../src/utils/view.ts';
import { installStreams } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { H, selectionEditor, W } from './selection-editor.ts';

// A frame may need a canvas that the browser refuses for want of memory. That
// may cost what is under way in that one frame; the next has all of it again,
// where it belongs.

beforeEach(() => {
  installStreams();
  installPixelCanvas({ matrices: true });
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  registerTipMask('blot', { width: 2, height: 2, alpha: new Uint8Array([255, 180, 90, 255]) });
});
afterEach(() => {
  clearTipMasks();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Has the `nth` canvas that is asked for its first context during `run` get none, that once; says whether there were so many. */
function refusing(nth: number, seen: WeakSet<HTMLCanvasElement>, run: () => void): boolean {
  const proto = HTMLCanvasElement.prototype, context = proto.getContext;
  let left = nth;
  proto.getContext = function (this: HTMLCanvasElement, ...args: unknown[]) {
    if (!seen.has(this) && left > 0 && --left === 0) return null;
    seen.add(this);
    return (context as (...args: unknown[]) => unknown).apply(this, args);
  } as typeof context;
  try {
    run();
  } finally {
    proto.getContext = context;
  }
  return left === 0;
}

const SIZE = { width: 230, height: 210 };
type Points = readonly (readonly [number, number])[];
const DRAG: Points = [[20, 20], [30, 30], [42, 33], [55, 45]];

interface Way { tool: ToolType; opacity?: number; selected?: boolean; warped?: boolean }
const WAYS: Record<string, Way> = {
  'a stroke': { tool: 'pencil' },
  'a stroke in a selection': { tool: 'pencil', selected: true },
  'a stroke on a layer at a half': { tool: 'pencil', opacity: 0.5 },
  'the eraser': { tool: 'eraser' },
  smudging: { tool: 'smudge' },
  'smudging in a selection on a layer at a half': { tool: 'smudge', opacity: 0.5, selected: true },
  liquify: { tool: 'liquify' },
  'liquify in a selection on a layer at a half': { tool: 'liquify', opacity: 0.5, selected: true },
  'a gradient': { tool: 'gradient' },
  'a gradient in a selection on a layer at a half': { tool: 'gradient', opacity: 0.5, selected: true },
  'a rectangle in a selection': { tool: 'rectangle', selected: true },
  'lifted pixels on a layer at a half': { tool: 'select', opacity: 0.5, selected: true },
  'a warp': { tool: 'select', selected: true, warped: true },
  'a warp on a layer at a half': { tool: 'select', opacity: 0.5, selected: true, warped: true },
};

async function editor(mode: string, angle: number) {
  const s = await selectionEditor({ layers: 3, view: SIZE }), { c } = s;
  const view: View = placed({ zoom: 1, panX: 0, panY: 0, angle, mirrored: false }, { x: W / 2, y: H / 2 }, { x: SIZE.width / 2, y: SIZE.height / 2 });
  for (const [i, id] of ['l1', 'l2', 'l3'].entries()) {
    s.app._state = { ...s.app._state, activeLayerId: id };
    for (let n = 0; n < 4; n++) s.fill((n * 41 + i * 17) % 90, (n * 23 + i * 11) % 60, 24, 17, [40 * n, 255 - 50 * i, n % 2 * 200, i ? 170 : 255]);
  }
  s.app._state = { ...s.app._state, activeLayerId: 'l2', strokeColor: '#2060c0' };
  const context = () => s.app._buildContextValue();
  context().setBrush({ size: 9, tip: { shape: 'image', imageId: 'blot', aspect: 1, angle: 0, orientation: 'fixed' } });
  if (mode !== 'normal') context().setLayerBlendMode('l2', mode as never);
  c._view = view;
  let now = 5000;
  const send = (what: 'Down' | 'Move' | 'Up', [x, y]: readonly [number, number]) => {
    const at = toView(view, { x, y });
    c[`_onPointer${what}`]({
      pointerId: 1, pointerType: 'mouse', isPrimary: true, button: what === 'Move' ? -1 : 0, buttons: what === 'Up' ? 0 : 1,
      clientX: at.x, clientY: at.y, pressure: 0.5, tiltX: 0, tiltY: 0, twist: 0, timeStamp: now += 700, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false,
      preventDefault() {}, stopPropagation() {}, getCoalescedEvents: () => [],
    });
  };
  const dataOf = (canvas: HTMLCanvasElement) => canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
  return { ...s, c, context, send, shown: () => [c.mainCanvas, c.previewCanvas].map(dataOf) };
}

describe('a canvas refused as a frame is drawn', () => {
  for (const [name, { tool, opacity = 1, selected, warped }] of Object.entries(WAYS)) {
    it.each([['normal', 0], ['normal', 90], ['normal', 17], ['multiply', 0]] as const)(`leaves the next as it would be: ${name}, in %s at %i°`, async (mode, angle) => {
      const s = await editor(mode, angle);
      s.context().setLayerOpacity('l2', opacity, true);
      /** The drag with the `nth` canvas of its second frame refused, and all that is shown after its last move and its release. */
      const drag = (nth: number) => {
        s.canvas.setSelection(null);
        if (selected) s.select(15, 15, 30, 25);
        s.tool(tool);
        for (const key of ['_strokeTintCanvas', '_workCopy', '_transformViewCanvas', '_limitedViewCanvas', '_livePainted', '_squareCanvas', '_baseCache']) s.c[key] = null;
        s.c._baseCacheKey = '';
        s.c._composite(true);
        const seen = new WeakSet<HTMLCanvasElement>([s.c.mainCanvas, s.c.previewCanvas, ...s.app._state.layers.map((l: { canvas: HTMLCanvasElement }) => l.canvas)]);
        s.send('Down', DRAG[0]);
        s.send('Move', DRAG[1]);
        if (warped) {
          const float = s.c._transformManager;
          float._perspectiveActive = true;
          float._perspectiveCorners.se = { x: 14, y: 9 };
        }
        let failed = false;
        const refused = refusing(nth, seen, () => {
          try {
            s.c._composite(false);
          } catch {
            failed = true;
          }
        });
        s.send('Move', DRAG[2]);
        s.c._composite(false);
        s.send('Move', DRAG[3]);
        s.c._turnedFrames.forget();
        s.c._composite(false);
        const during = s.shown();
        s.send('Up', DRAG[3]);
        s.canvas.commitTransform?.();
        s.c._turnedFrames.forget();
        s.c._composite(true);
        const after = s.shown()[0];
        s.canvas.undo();
        s.c._composite(true);
        return { refused, failed, during, after };
      };
      const wanted = drag(0);
      let nth = 1;
      for (; nth < 12; nth++) {
        const { refused, failed, during, after } = drag(nth);
        if (!refused) break;
        // Flat layers are drawn all the same. (Of a stack's picture that part is left for the next.)
        if (mode === 'normal') expect(failed, `canvas ${nth}`).toBe(false);
        const differ = (a: Uint8ClampedArray, b: Uint8ClampedArray) => a.reduce((n, value, i) => n + Number(value !== b[i]), 0);
        expect([...during.map((data, i) => differ(data, wanted.during[i])), differ(after, wanted.after)], `canvas ${nth}`).toEqual([0, 0, 0]);
      }
      // (Or there was nothing to refuse.)
      expect(nth).toBeGreaterThan(1);
      expect(nth).toBeLessThan(12);
    });
  }
});
