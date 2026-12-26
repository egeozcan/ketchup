import { render } from 'lit';
import { vi } from 'vitest';
import { Mask } from '../src/engine/mask.ts';
import type { ToolType } from '../src/types.ts';
import { storedEditor, type openEditor } from './editor.ts';
import { makeLayer } from './helpers.ts';

// Selecting, and working in what is selected, by pointer and keys with the
// real app and canvas. The document is shown at 400%, so that a selection of
// 25 × 25 pixels is 100 × 100 on the screen.

export const W = 120, H = 90, ZOOM = 4, PAN = { x: 40, y: 20 };
type Held = { shiftKey?: boolean; ctrlKey?: boolean; altKey?: boolean };

/**
 * The editor with `layers` empty layers, stored and open. `live`: shown at
 * 100% with nothing beside it, and composited for real, which takes its time.
 */
export async function selectionEditor({ tool = 'select', layers = 1, live = false, view }: { tool?: ToolType; layers?: number; live?: boolean; view?: { width: number; height: number } } = {}) {
  const editor = await storedEditor(
    () => Array.from({ length: layers }, (_, i) => makeLayer(W, H, { id: `l${i + 1}`, name: `Layer ${i + 1}` })),
    undefined, view ?? (live ? { width: W, height: H } : { width: W * ZOOM + 80, height: H * ZOOM + 40 }));
  return inHand(editor, { tool, live });
}

/** An editor with the hands that work in it: one that is opened again needs others. */
export function inHand<E extends ReturnType<typeof openEditor>>(editor: E, { tool, live }: { tool: ToolType; live: boolean }) {
  const zoom = live ? 1 : ZOOM, pan = live ? { x: 0, y: 0 } : PAN;
  const { app, canvas, layer } = editor, c = canvas as any;
  app._state = { ...app._state, activeTool: tool };
  c._zoom = zoom;
  c._panX = pan.x;
  c._panY = pan.y;
  c._writeToSystemClipboard = vi.fn();
  // What is shown is looked at in a browser; here it would only take time.
  if (!live) c.composite = vi.fn();
  c.scheduleComposite = vi.fn();
  let now = 1000;
  const send = (what: 'Down' | 'Move' | 'Up' | 'Cancel', x: number, y: number, { id = 1, type = 'mouse', ...held }: { id?: number; type?: string } & Held = {}) => {
    now += 10;
    c[`_onPointer${what}`]({
      pointerId: id, pointerType: type, isPrimary: id === 1, button: what === 'Move' ? -1 : 0, buttons: what === 'Up' ? 0 : 1,
      clientX: pan.x + x * zoom, clientY: pan.y + y * zoom, pressure: 0.5, tiltX: 0, tiltY: 0, twist: 0, timeStamp: now,
      shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, ...held,
      preventDefault() {}, stopPropagation() {}, getCoalescedEvents: () => [],
    });
  };
  return {
    ...editor, c, send,
    /** Presses at a document point and drags by document pixels, by way of the middle. */
    drag(x: number, y: number, dx: number, dy: number, held: Parameters<typeof send>[3] = {}) {
      send('Down', x, y, held);
      send('Move', x + dx / 2, y + dy / 2, held);
      send('Move', x + dx, y + dy, held);
      send('Up', x + dx, y + dy, held);
    },
    click(x: number, y: number, held?: Parameters<typeof send>[3]) {
      send('Down', x, y, held);
      send('Up', x, y, held);
    },
    key(name: string, held: Held = {}, target?: EventTarget) {
      const e = new KeyboardEvent('keydown', { key: name, cancelable: true, ...held });
      if (target) Object.defineProperty(e, 'composedPath', { value: () => [target] });
      app._onKeyDown(e);
      return e;
    },
    tool(name: ToolType) { app._buildContextValue().setTool(name); },
    /** Paints a rectangle as an undoable step. */
    fill(x: number, y: number, w: number, h: number, colour: number[]) {
      c._captureBeforeDraw();
      const image = new ImageData(w, h);
      for (let i = 0; i < image.data.length; i++) image.data[i] = colour[i % 4];
      layer().canvas.getContext('2d')!.putImageData(image, x, y);
      c._pushDrawHistory();
    },
    at: (x: number, y: number) => [...layer().canvas.getContext('2d')!.getImageData(x, y, 1, 1).data],
    select(x: number, y: number, w: number, h: number) { canvas.setSelection(Mask.rect(W, H, { x, y, w, h })); },
    bounds: () => { const b = canvas.selection?.bounds; return b ? [b.x, b.y, b.w, b.h] : null; },
    box: () => { const v = canvas.getTransformValues(); return v && [v.x, v.y, v.width, v.height, v.rotation]; },
    message: () => c._selectionTool.message as string | null,
    /** What a screen reader was told last. */
    status: () => c._selectionTool.status as string,
    /** The chip as it is now. */
    chip() {
      const div = document.createElement('div');
      render(c._renderChip(), div, { host: canvas });
      const buttons = [...div.querySelectorAll('button')];
      return {
        says: div.querySelector('.text')!.textContent,
        buttons: buttons.map(b => b.textContent!.trim() + (b.disabled ? ' (off)' : '')),
        press: (label: string) => buttons.find(b => b.textContent!.trim() === label)!.click(),
      };
    },
    advance: (ms: number) => { now += ms; },
    steps: () => canvas.getHistory().length,
  };
}

export type SelectionEditor = Awaited<ReturnType<typeof selectionEditor>>;

/**
 * A stroke across the page, up to its release. This canvas draws no round
 * dabs, so the middle of the stroke's box takes their place in its buffer.
 */
export function press(s: SelectionEditor, from: [number, number], to: [number, number], colour = '#000000') {
  s.send('Down', ...from);
  s.send('Move', (from[0] + to[0]) / 2, (from[1] + to[1]) / 2);
  s.send('Move', ...to);
  const engine = s.c._engine as any, box = engine.getDirtyBounds(), ctx = engine._bufferPool.current.getContext('2d');
  ctx.fillStyle = colour;
  ctx.globalAlpha = 0.8;
  ctx.fillRect(box.x + 3, box.y + 3, box.w - 6, box.h - 6);
  ctx.globalAlpha = 1;
  return { x: box.x + 3, y: box.y + 3, w: box.w - 6, h: box.h - 6 };
}
export const stroke = (s: SelectionEditor, from: [number, number], to: [number, number], colour?: string) => {
  const box = press(s, from, to, colour);
  s.send('Up', ...to);
  return box;
};
