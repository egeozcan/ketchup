import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { DrawingCanvas } from '../src/components/drawing-canvas.ts';
import { attachCanvasElements, makeLayer, makeState } from './helpers.ts';

/**
 * Bug: finishWork() left a selection being dragged out as it was.
 *
 * Repro:
 *   1. Begin dragging a selection rectangle with the select tool.
 *   2. While still dragging, press a tool's key: drawing-app calls
 *      canvas.finishWork() and changes the tool.
 *   3. Later switch back to the select tool and move the pointer without a
 *      button held: the rectangle was drawn on from where it had begun.
 *
 * After finishWork() nothing of the drag may be left: not in what later
 * moves draw, nor in what the release selects.
 */
describe('finishWork during a selection drag', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  function dragging() {
    const canvas = new DrawingCanvas(), c = canvas as any;
    const layer = makeLayer(100, 100);
    c._ctx = { value: { state: makeState({ layers: [layer], activeLayerId: layer.id, activeTool: 'select' }) } };
    const { previewCanvas } = attachCanvasElements(canvas, 100, 100);
    c.composite = vi.fn();
    c.requestUpdate = vi.fn();
    const send = (type: string, x: number, y: number, buttons = 1) => c[type]({
      pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons, clientX: x, clientY: y, preventDefault() {},
    });
    send('_onPointerDown', 20, 20);
    send('_onPointerMove', 60, 50);
    const box = vi.spyOn(previewCanvas.getContext('2d')!, 'strokeRect');
    return { canvas, box, send, tool: c._selectionTool };
  }

  it('drops it, so no later move draws a stale rectangle', () => {
    const { canvas, box, send, tool } = dragging();
    expect(canvas.isTransformActive()).toBe(false);
    send('_onPointerMove', 62, 50);
    expect(box).toHaveBeenCalled();
    expect(tool.pressed).toBe(true);

    canvas.finishWork();
    expect(tool.pressed).toBe(false);
    box.mockClear();
    send('_onPointerMove', 80, 80, 0);
    expect(box).not.toHaveBeenCalled();
  });

  it('has the release select nothing', () => {
    const { canvas, send } = dragging();
    canvas.finishWork();
    send('_onPointerUp', 80, 80, 0);
    expect(canvas.selection).toBeNull();
    expect(canvas.getHistory()).toEqual([]);

    // The next drag is one of its own.
    send('_onPointerDown', 10, 10);
    send('_onPointerMove', 30, 40);
    send('_onPointerUp', 30, 40, 0);
    expect(canvas.selection!.bounds).toEqual({ x: 10, y: 10, w: 20, h: 30 });
  });
});
