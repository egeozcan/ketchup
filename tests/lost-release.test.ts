import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newLayerMask } from '../src/engine/layer-mask.ts';
import { isPixelLayer, type Layer, type ToolType } from '../src/types.ts';
import { hashImageData } from '../src/utils/image-diff.ts';
import { covers } from './editor.ts';
import { installStreams } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { press } from './selection-editor.ts';
import { H, stackEditor, W, type StackEditor } from './stack-editor.ts';

// A press whose release never came, and then another of the same kind of
// pointer: what the first one did is a step of its own, as if it had been let
// go of where it was, and Undo gets back to what there was before either.

beforeEach(() => {
  installStreams();
  installPixelCanvas({ matrices: true });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const looks = (s: StackEditor) => s.app._state.layers.map((l: Layer) => [
  l.id, l.mask ? covers(l.mask.mask) : null, isPixelLayer(l) ? hashImageData(l.canvas.getContext('2d')!.getImageData(0, 0, W, H)) : null,
]);
const drag = (s: StackEditor, x: number, y: number) => {
  s.send('Down', x, y);
  s.send('Move', x + 5, y + 3);
  s.send('Move', x + 12, y + 9);
};
const paint = (s: StackEditor, x: number, y: number) => { press(s, [x, y], [x + 30, y + 20]); };

const GESTURES: Record<string, { tool: ToolType; does: (s: StackEditor, x: number, y: number) => void; stack?: string; before?: (s: StackEditor) => void }> = {
  'a layer moved': { tool: 'move', does: drag },
  'a group moved': { tool: 'move', does: drag, stack: 'b g[a c]', before: s => s.ctx().setActiveLayer('g') },
  'a mask moved': { tool: 'move', does: drag, before: s => s.ctx().editMask('a', true) },
  'a stroke': { tool: 'pencil', does: paint },
  'a stroke on a mask': { tool: 'pencil', does: paint, before: s => s.ctx().editMask('a', true) },
  'a rectangle': { tool: 'rectangle', does: drag, before: s => { s.app._state = { ...s.app._state, useFill: true }; } },
};

describe('a press whose release was lost', () => {
  for (const [name, { tool, does, stack = 'a b', before }] of Object.entries(GESTURES)) {
    it(`${name}: is a step once another comes`, async () => {
      const s = await stackEditor(stack, { active: 'a', change: { a: { mask: newLayerMask(W, H, null, false) } } });
      before?.(s);
      s.tool(tool);
      const states = [looks(s)], steps = s.steps();
      does(s, 20, 20);
      does(s, 50, 30);
      expect(s.steps()).toBe(steps + 1);
      states.push(looks(s));
      s.send('Up', 80, 50);
      expect(s.steps()).toBe(steps + 2);
      expect(s.canvas.isGestureActive()).toBe(false);
      s.canvas.undo();
      if (tool !== 'move') expect(looks(s)).toEqual(states[1]);
      s.canvas.undo();
      expect(looks(s)).toEqual(states[0]);
    });
  }
});
