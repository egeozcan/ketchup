import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MASK_TILE, MASK_TILE_BYTES, Mask } from '../src/engine/mask.ts';
import { ellipsePoints, rasterise, translate } from '../src/engine/mask-ops.ts';
import { covers } from './editor.ts';
import { installStreams } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { H, PAN, W, ZOOM, selectionEditor as setup } from './selection-editor.ts';

// Selecting, lifting and moving with the real app and canvas, on contexts that
// keep their pixels.

const RED = [200, 10, 20, 200], BLUE = [10, 20, 200, 150];
const HIDDEN = 'This layer is hidden', EMPTY = 'The selected area of this layer is empty';
const oval = (x: number, y: number, w: number, h: number) => rasterise(W, H, ellipsePoints({ x, y, w, h }), true);

beforeEach(() => {
  installStreams();
  installPixelCanvas();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('select, drag, click outside', () => {
  it('moves the pixels and takes one step of undo, which brings back pixels and outline', async () => {
    const s = await setup();
    s.fill(20, 20, 10, 10, RED);
    const painted = s.pixels();
    s.drag(15, 15, 20, 20);
    expect(s.bounds()).toEqual([15, 15, 20, 20]);
    expect(s.canvas.isTransformActive()).toBe(false);
    expect(s.pixels()).toBe(painted);
    expect(s.types()).toEqual(['patch', 'selection']);

    s.drag(30, 30, 40, 10);
    expect(s.box()).toEqual([55, 25, 20, 20, 0]);
    // Nothing is recorded, and the outline kept, until it is put down.
    expect(s.steps()).toBe(2);
    expect(s.bounds()).toEqual([15, 15, 20, 20]);

    s.click(5, 80);
    expect(s.canvas.isTransformActive()).toBe(false);
    expect(s.at(20, 20)).toEqual([0, 0, 0, 0]);
    expect(s.at(60, 30)).toEqual(RED);
    expect(s.bounds()).toBeNull();
    expect(s.types()).toEqual(['patch', 'selection', 'patch']);
    s.canvas.undo();
    expect(s.pixels()).toBe(painted);
    expect(s.bounds()).toEqual([15, 15, 20, 20]);
    s.canvas.redo();
    expect(s.at(60, 30)).toEqual(RED);
    expect(s.bounds()).toBeNull();
  });

  it('has the outline go along when it is put down otherwise', async () => {
    for (const end of [
      (s: Awaited<ReturnType<typeof setup>>) => s.key('Enter'),
      (s: Awaited<ReturnType<typeof setup>>) => s.tool('pencil'),
      (s: Awaited<ReturnType<typeof setup>>) => s.app._buildContextValue().setActiveLayer('l1'),
    ]) {
      const s = await setup({ layers: 2 });
      s.app._state = { ...s.app._state, activeLayerId: 'l2' };
      s.fill(20, 20, 10, 10, RED);
      s.select(15, 15, 20, 20);
      s.drag(30, 30, -20, 10);
      end(s);
      expect(s.canvas.isTransformActive()).toBe(false);
      // Off the page to the left it is cut off, as the pixels are.
      expect(s.bounds()).toEqual([0, 25, 15, 20]);
      expect(s.types()).toEqual(['patch', 'selection', 'patch']);
      s.canvas.undo();
      expect(s.bounds()).toEqual([15, 15, 20, 20]);
    }
  });

  it('keeps the outline\'s softness exactly over a move by whole pixels', async () => {
    const s = await setup();
    s.fill(0, 0, 45, 60, RED);
    const mask = oval(10, 10, 30, 20);
    s.canvas.setSelection(mask);
    s.drag(25, 20, 30, 15);
    s.key('Enter');
    expect(s.selected()).toBe(covers(translate(mask, 30, 15)));
    // Its middle came along whole, and its edge in part.
    expect(s.at(55, 35)).toEqual(RED);
    expect(s.at(25, 20)).toEqual([0, 0, 0, 0]);
  });

  it('resizes from a handle that shows, and turns from the one above', async () => {
    const s = await setup();
    s.fill(20, 20, 20, 20, RED);
    s.select(20, 20, 20, 20);
    s.drag(40, 40, 10, 0);
    expect(s.box()).toEqual([20, 20, 30, 20, 0]);
    s.key('Escape');
    expect(s.canvas.isTransformActive()).toBe(false);
    // Shift held before the press: evenly from the first drag on.
    s.drag(40, 40, 10, 0, { shiftKey: true });
    expect(s.box()).toEqual([20, 20, 30, 30, 0]);
    s.key('Escape');
    s.drag(30, 12.5, 20, 17.5);
    expect(s.box()![4]).toBeCloseTo(90, 5);
    s.key('Escape');
    expect(s.bounds()).toEqual([20, 20, 20, 20]);
    expect(s.types()).toEqual(['patch', 'selection']);
  });

  it('moves from the top right of a selection as large as the view, where ✓ will lie', async () => {
    for (const type of ['mouse', 'touch', 'pen']) {
      const s = await setup({ view: { width: W * ZOOM, height: H * ZOOM } });
      s.c._panX = s.c._panY = 0;
      const at = { x: -PAN.x / ZOOM, y: -PAN.y / ZOOM };
      s.fill(0, 0, W, H, RED);
      s.key('a', { ctrlKey: true });
      s.click(at.x + 60, at.y + 45, { type });
      s.drag(at.x + W - 12, at.y + 10, -20, 20, { type });
      expect(s.box()).toEqual([-20, 20, W, H, 0]);
    }
  });

  it('has the check and cross, once they show, take a press; the second click of a double-click on them means nothing', async () => {
    for (const [button, bounds] of [['commit', [35, 15, 20, 20]], ['cancel', [15, 15, 20, 20]]] as const) {
      const s = await setup();
      s.fill(20, 20, 10, 10, RED);
      s.select(15, 15, 20, 20);
      s.drag(25, 25, 20, 0);
      const { x, y } = buttonOf(s, button);
      s.click(x, y);
      expect(s.canvas.isTransformActive()).toBe(false);
      expect(s.bounds()).toEqual(bounds);
      s.advance(150);
      s.click(x + 0.5, y);
      expect(s.bounds()).toEqual(bounds);
      // Nor does it start a drag.
      s.key('Escape');
      expect(s.bounds()).toBeNull();
      s.canvas.undo();
      s.advance(500);
      s.click(x, y);
      expect(s.bounds()).toBeNull();
    }
  });

  it('is judged by the second press of a double-click as it lands: later, or elsewhere, it is a click like any other', async () => {
    const s = await setup();
    s.fill(20, 20, 10, 10, RED);
    s.select(15, 15, 20, 20);
    s.drag(25, 25, 20, 0);
    const { x, y } = buttonOf(s, 'commit');
    s.click(x, y);
    s.advance(100);
    s.click(x + 20, y + 40);
    expect(s.bounds()).toBeNull();
  });
});

/** Where a float's button is, in the document. */
function buttonOf(s: { c: any }, button: 'commit' | 'cancel') {
  const tm = s.c._transformManager;
  for (let y = 0; y < H; y += 0.5) for (let x = 0; x < W; x += 0.5) if (tm.hitKind({ x, y }) === button) return { x: x + 1, y: y + 1 };
  throw new Error('no button');
}

describe('a lifted float that is where it was', () => {
  it('leaves pixels, history and outline as they were, soft edges or not', async () => {
    for (const mask of [Mask.rect(W, H, { x: 15, y: 15, w: 20, h: 20 }), oval(15, 15, 20, 20)]) {
      const s = await setup();
      s.fill(0, 0, 60, 60, RED);
      s.canvas.setSelection(mask);
      await s.save();
      const before = s.pixels();
      s.key('t', { ctrlKey: true });
      expect(s.canvas.isTransformActive()).toBe(true);
      expect(s.c._isFloatUnmoved()).toBe(true);
      // Shown, sampled, exported and saved as it was.
      expect(s.c._layerWithTransform(s.layer(), 'l1')).toBe(s.c._beforeDrawCanvas);
      expect([...s.canvas.previewFloatCommit()!.imageData!.data].join()).toBe(before);
      expect(s.canvas.getHistoryAsCommitted()).toEqual({ history: s.canvas.getHistory(), index: 1, selection: mask });
      await s.save();
      expect((await s.records()).length).toBe(2);

      s.key('Enter');
      expect(s.canvas.isTransformActive()).toBe(false);
      expect(s.pixels()).toBe(before);
      expect(s.types()).toEqual(['patch', 'selection']);
      expect(s.canvas.selection).toBe(mask);
      expect(s.app._hasUnsavedWork()).toBe(false);

      // There and back again.
      s.drag(25, 25, 20, 0);
      s.drag(45, 25, -20, 0);
      s.key('Enter');
      expect(s.pixels()).toBe(before);
      expect(s.steps()).toBe(2);
    }
  });

  it('ended with a click outside only deselects', async () => {
    const s = await setup();
    s.fill(0, 0, 60, 60, RED);
    s.canvas.setSelection(oval(15, 15, 20, 20));
    const before = s.pixels();
    s.key('t', { ctrlKey: true });
    s.click(100, 80);
    expect(s.pixels()).toBe(before);
    expect(s.types()).toEqual(['patch', 'selection', 'selection']);
    expect(s.bounds()).toBeNull();
  });
});

describe('saving under a float', () => {
  it('stores pixels, history and outline as its commit leaves them, which then has nothing more to store', async () => {
    const s = await setup();
    s.fill(20, 20, 10, 10, RED);
    const mask = oval(15, 15, 20, 20);
    s.canvas.setSelection(mask);
    s.drag(25, 25, 40, 5);
    await s.save();
    const loaded = await s.reload();
    expect(loaded.selected()).toBe(covers(translate(mask, 40, 5)));
    expect(loaded.types()).toEqual(['patch', 'selection', 'patch']);
    loaded.canvas.undo();
    expect(loaded.selected()).toBe(covers(mask));

    const stored = (await s.records()).map(r => r.index);
    s.key('Enter');
    expect(s.app._hasUnsavedWork()).toBe(false);
    await s.save();
    expect((await s.records()).map(r => r.index)).toEqual(stored);
    expect(s.selected()).toBe(covers(translate(mask, 40, 5)));
  });

  it('and then clicking outside has the next save replace what it stored', async () => {
    const s = await setup();
    s.fill(20, 20, 10, 10, RED);
    s.select(15, 15, 20, 20);
    s.drag(25, 25, 40, 5);
    await s.save();
    const before = await s.records();
    s.click(5, 80);
    expect(s.bounds()).toBeNull();
    expect(s.steps()).toBe(3);
    expect(s.app._hasUnsavedWork()).toBe(true);
    await s.save();
    const after = await s.records();
    expect(after).toHaveLength(3);
    expect(after[2].index).not.toBe(before[2].index);
    const loaded = await s.reload();
    expect(loaded.selected()).toBeNull();
    expect(loaded.pixels()).toBe(s.pixels());
    loaded.canvas.undo();
    expect(loaded.canvas.selection!.bounds).toEqual({ x: 15, y: 15, w: 20, h: 20 });
  });

  it('stores what was selected before where the float is only a stamp', async () => {
    const s = await setup();
    s.select(15, 15, 20, 20);
    s.c._startFloat(new ImageData(5, 5), { x: 60, y: 60, w: 5, h: 5 }, 'inserted', 'stay');
    await s.save();
    expect((await s.reload()).canvas.selection!.bounds).toEqual({ x: 15, y: 15, w: 20, h: 20 });
  });
});

describe('the move tool', () => {
  it('by touch moves the selected pixels from anywhere, whatever a handle would be there, and keeps the float', async () => {
    // From 20 px inside the right edge, the corner, 10 px below and 50 above.
    for (const [x, y] of [[60, 52], [65, 65], [52, 67.5], [52, 27.5]]) {
      const s = await setup({ tool: 'move' });
      s.fill(40, 40, 25, 25, RED);
      s.select(40, 40, 25, 25);
      s.drag(x, y, 10, 5, { type: 'touch' });
      expect(s.box()).toEqual([50, 45, 25, 25, 0]);
      // Again from the edge the float has now: a move, of the same pixels.
      s.drag(75, 57, -20, 5, { type: 'touch' });
      expect(s.box()).toEqual([30, 50, 25, 25, 0]);
      s.click(5, 5, { type: 'touch' });
      s.click(110, 80);
      expect(s.box()).toEqual([30, 50, 25, 25, 0]);
      expect(s.steps()).toBe(2);
      s.tool('pencil');
      expect(s.bounds()).toEqual([30, 50, 25, 25]);
      expect(s.steps()).toBe(3);
    }
  });

  it('doesn\'t smear: a second drag moves the same pixels, not what is under them now', async () => {
    const s = await setup({ tool: 'move' });
    s.fill(0, 0, W, H, BLUE);
    s.fill(20, 20, 10, 10, RED);
    s.select(20, 20, 10, 10);
    s.drag(25, 25, 30, 0);
    s.drag(55, 25, 0, 30);
    s.key('Enter');
    expect(s.at(25, 25)).toEqual([0, 0, 0, 0]);
    expect(s.at(55, 25)).toEqual(BLUE);
    expect(s.at(80, 80)).toEqual(BLUE);
    expect(s.at(55, 55)[0]).toBeGreaterThan(150);
    expect(s.bounds()).toEqual([50, 50, 10, 10]);
    expect(s.steps()).toBe(4);
  });

  it('is not nudged by a tap that drifts, on the float or beside it', async () => {
    const s = await setup({ tool: 'move' });
    s.fill(40, 40, 25, 25, RED);
    s.select(40, 40, 25, 25);
    // 8 px by finger or pen, 2 by mouse: nothing lifts …
    s.drag(50, 50, 2, 0, { type: 'touch' });
    s.drag(50, 50, 0.5, 0);
    expect(s.canvas.isTransformActive()).toBe(false);
    s.drag(50, 50, 10, 0);
    expect(s.box()).toEqual([50, 40, 25, 25, 0]);
    // … and nothing lifted moves.
    for (const [x, y] of [[60, 50], [100, 10]]) {
      s.drag(x, y, 2, 0, { type: 'touch' });
      s.drag(x, y, 0, 2, { type: 'pen' });
      s.drag(x, y, 0.5, 0);
      expect(s.box()).toEqual([50, 40, 25, 25, 0]);
    }
    s.drag(100, 10, 5, 0, { type: 'touch' });
    expect(s.box()).toEqual([55, 40, 25, 25, 0]);
  });

  it('keeps to an axis with Shift, and moves the layer when nothing is selected', async () => {
    const s = await setup({ tool: 'move' });
    s.fill(40, 40, 10, 10, RED);
    s.select(40, 40, 10, 10);
    s.drag(45, 45, 20, 6, { shiftKey: true });
    expect(s.box()).toEqual([60, 40, 10, 10, 0]);
    s.key('Escape');
    s.key('Escape');
    expect(s.bounds()).toBeNull();
    s.drag(5, 5, 20, 10);
    expect(s.canvas.isTransformActive()).toBe(false);
    expect(s.at(65, 55)).toEqual(RED);
    expect(s.at(45, 45)).toEqual([0, 0, 0, 0]);
  });
});

describe('what can\'t be lifted', () => {
  it('on a hidden layer nothing changes and the chip says why; selecting and copying work', async () => {
    const s = await setup();
    s.fill(20, 20, 10, 10, RED);
    s.app._state = { ...s.app._state, layers: [{ ...s.layer(), visible: false }] };
    s.drag(15, 15, 20, 20);
    expect(s.bounds()).toEqual([15, 15, 20, 20]);
    const before = s.pixels(), steps = s.steps();
    for (const attempt of [
      () => s.drag(25, 25, 20, 0),
      () => s.drag(35, 35, 10, 10),
      () => s.key('Delete'),
      () => s.key('x', { ctrlKey: true }),
      () => s.key('d', { ctrlKey: true }),
      () => s.key('t', { ctrlKey: true }),
      () => s.key('ArrowRight'),
      () => { s.tool('move'); s.drag(5, 5, 20, 0); },
    ]) {
      s.c._selectionTool.reset();
      attempt();
      expect(s.message()).toBe(HIDDEN);
      expect(s.canvas.isTransformActive()).toBe(false);
      expect(s.pixels()).toBe(before);
      expect(s.steps()).toBe(steps);
      expect(s.bounds()).toEqual([15, 15, 20, 20]);
    }
    expect(s.c._clipboard).toBeFalsy();
    s.c._selectionTool.reset();
    s.key('c', { ctrlKey: true });
    expect(s.message()).toBeNull();
    expect(s.c._clipboard.width).toBe(20);
  });

  it('where the layer has nothing, nothing happens but the same words copying has', async () => {
    const s = await setup();
    s.fill(80, 60, 10, 10, RED);
    s.select(15, 15, 20, 20);
    const steps = s.steps();
    for (const attempt of [
      () => s.drag(25, 25, 20, 0),
      () => s.key('c', { ctrlKey: true }),
      () => s.key('x', { ctrlKey: true }),
      () => s.key('d', { ctrlKey: true }),
      () => s.key('t', { ctrlKey: true }),
      () => s.key('Delete'),
      () => s.key('ArrowRight'),
    ]) {
      s.c._selectionTool.reset();
      attempt();
      expect(s.message()).toBe(EMPTY);
      expect(s.canvas.isTransformActive()).toBe(false);
      expect(s.steps()).toBe(steps);
    }
    expect(s.c._clipboard).toBeFalsy();
    // The outline alone can still be moved.
    s.drag(25, 25, 20, 0, { ctrlKey: true });
    expect(s.bounds()).toEqual([35, 15, 20, 20]);
  });
});

describe('a second finger', () => {
  const touch = { type: 'touch' };
  const pinch = (s: Awaited<ReturnType<typeof setup>>, x: number, y: number) => {
    s.send('Down', x + 20, y + 20, { ...touch, id: 2 });
    s.send('Move', x + 25, y + 20, { ...touch, id: 2 });
    s.send('Up', x + 25, y + 20, { ...touch, id: 2 });
    s.send('Up', x, y, touch);
  };

  it('while the first lifts and drags leaves no float and no step', async () => {
    for (const tool of ['select', 'move'] as const) {
      const s = await setup({ tool });
      s.fill(40, 40, 25, 25, RED);
      s.canvas.setSelection(oval(40, 40, 25, 25));
      s.c._selectionTool.touchHandles = true;
      const before = s.pixels(), selected = s.canvas.selection;
      s.send('Down', 52, 52, touch);
      s.send('Move', 60, 52, touch);
      expect(s.canvas.isTransformActive()).toBe(true);
      pinch(s, 60, 52);
      expect(s.canvas.isTransformActive()).toBe(false);
      expect(s.pixels()).toBe(before);
      expect(s.canvas.selection).toBe(selected);
      expect(s.steps()).toBe(2);
    }
  });

  it('while the first drags a float that was there already only puts back that drag', async () => {
    const s = await setup();
    s.fill(40, 40, 25, 25, RED);
    s.select(40, 40, 25, 25);
    s.c._selectionTool.touchHandles = true;
    s.drag(52, 52, 10, 0, touch);
    s.send('Down', 62, 52, touch);
    s.send('Move', 62, 60, touch);
    pinch(s, 62, 60);
    expect(s.box()).toEqual([50, 40, 25, 25, 0]);
  });

  it('while the first draws or moves an outline changes nothing', async () => {
    const s = await setup();
    s.send('Down', 10, 10, touch);
    s.send('Move', 40, 40, touch);
    pinch(s, 40, 40);
    expect(s.steps()).toBe(0);
    s.fill(40, 40, 25, 25, RED);
    s.select(40, 40, 25, 25);
    s.click(52, 52, touch);
    s.send('Down', 5, 5, touch);
    s.send('Move', 20, 20, touch);
    pinch(s, 20, 20);
    s.send('Down', 52, 52, { ...touch, ctrlKey: true });
    s.send('Move', 70, 52, { ...touch, ctrlKey: true });
    pinch(s, 70, 52);
    // Nor does one down before the first has moved.
    s.send('Down', 5, 5, touch);
    pinch(s, 5, 5);
    expect(s.bounds()).toEqual([40, 40, 25, 25]);
    expect(s.steps()).toBe(2);
    expect(s.canvas.isTransformActive()).toBe(false);
  });
});

describe('the browser\'s menu', () => {
  it('stays away with the select tool while something is selected, for Ctrl+drag on a Mac', async () => {
    const s = await setup();
    const opens = () => { const e = new Event('contextmenu', { cancelable: true }); s.c._onContextMenu(e); return !e.defaultPrevented; };
    expect(opens()).toBe(true);
    s.select(15, 15, 20, 20);
    expect(opens()).toBe(false);
    s.tool('pencil');
    expect(opens()).toBe(true);
  });
});

describe('Escape', () => {
  it('calls off one thing at a time, and deselects last, whatever the tool', async () => {
    const s = await setup();
    s.fill(20, 20, 10, 10, RED);
    s.select(15, 15, 20, 20);
    s.drag(25, 25, 20, 0);
    s.key('Escape');
    expect(s.canvas.isTransformActive()).toBe(false);
    expect(s.bounds()).toEqual([15, 15, 20, 20]);
    // A drag under way, before what it would replace.
    s.send('Down', 80, 60);
    s.send('Move', 100, 70);
    s.key('Escape');
    s.send('Up', 100, 70);
    expect(s.bounds()).toEqual([15, 15, 20, 20]);
    expect(s.steps()).toBe(2);
    s.tool('pencil');
    const e = s.key('Escape');
    expect(s.bounds()).toBeNull();
    // The host's dialog around the editor isn't closed by it as well …
    expect(e.defaultPrevented).toBe(true);
    // … but may be by the next, which has nothing to do here.
    expect(s.key('Escape').defaultPrevented).toBe(false);
  });

  it('cancels a crop and ends text before it deselects', async () => {
    const s = await setup({ tool: 'crop' });
    s.select(15, 15, 20, 20);
    s.c._cropRect = { x: 0, y: 0, w: 50, h: 50 };
    s.key('Escape');
    expect(s.canvas.hasCropRect).toBe(false);
    expect(s.bounds()).toEqual([15, 15, 20, 20]);
    s.tool('text');
    s.canvas.isTextEditing = () => true;
    const finish = vi.spyOn(s.canvas, 'escapeText').mockImplementation(() => { s.canvas.isTextEditing = () => false; });
    s.key('Escape');
    expect(finish).toHaveBeenCalled();
    expect(s.bounds()).toEqual([15, 15, 20, 20]);
    s.key('Escape');
    expect(s.bounds()).toBeNull();
  });
});

describe('Undo during a drag', () => {
  it('takes back the drag and no step, by key or button', async () => {
    const s = await setup();
    s.fill(20, 20, 10, 10, RED);
    s.select(15, 15, 20, 20);
    s.send('Down', 80, 60);
    s.send('Move', 100, 70);
    s.canvas.undo();
    s.send('Move', 105, 75);
    s.send('Up', 105, 75);
    expect(s.canvas.getHistoryIndex()).toBe(1);
    expect(s.bounds()).toEqual([15, 15, 20, 20]);
    s.canvas.undo();
    expect(s.bounds()).toBeNull();
  });
});

describe('pixels that are half there', () => {
  /** A block of every alpha from 1 to 255, selected by it as "Layer's pixels" does. */
  const ownPixels = async () => {
    const s = await setup();
    s.c._captureBeforeDraw();
    const image = new ImageData(15, 17);
    for (let i = 0; i < 255; i++) image.data.set([200, 10, 20, i + 1], i * 4);
    s.layer().canvas.getContext('2d')!.putImageData(image, 10, 10);
    s.c._pushDrawHistory();
    const tile = new Uint8Array(MASK_TILE_BYTES);
    for (let i = 0; i < 255; i++) tile[(10 + Math.floor(i / 15)) * MASK_TILE + 10 + i % 15] = i + 1;
    s.canvas.setSelection(Mask.tiles(W, H, [tile]));
    return { ...s, block: (x: number, y: number) => [...s.layer().canvas.getContext('2d')!.getImageData(x, y, 15, 17).data].join(), empty: String(new Array(255 * 4).fill(0)) };
  };

  it('come off whole when they are selected by their own alpha, and leave nothing behind', async () => {
    const s = await ownPixels();
    const painted = s.block(10, 10);
    s.drag(20, 24, 40, 20);
    s.key('Enter');
    expect(s.block(10, 10)).toBe(s.empty);
    expect(s.block(50, 30)).toBe(painted);
    // The selection went along, so they do again.
    s.drag(60, 44, 20, 30);
    s.key('Enter');
    expect(s.block(50, 30)).toBe(s.empty);
    expect(s.block(70, 60)).toBe(painted);

    s.key('c', { ctrlKey: true });
    expect([...(s.c._clipboard as ImageData).data].join()).toBe(painted);
    s.key('Delete');
    expect(s.block(70, 60)).toBe(s.empty);
    s.canvas.undo();
    s.key('x', { ctrlKey: true });
    expect(s.block(70, 60)).toBe(s.empty);
    expect([...(s.c._clipboard as ImageData).data].join()).toBe(painted);
  });

  it('go on whole when a part with a soft edge that was moved is moved again', async () => {
    const s = await setup();
    s.fill(0, 0, 60, 60, [200, 10, 20, 255]);
    s.canvas.setSelection(oval(10, 10, 30, 20));
    s.drag(25, 20, 60, 0);
    s.key('Enter');
    const there = () => [...s.layer().canvas.getContext('2d')!.getImageData(65, 0, 40, 40).data].join();
    const moved = there();
    s.drag(85, 20, 0, 45);
    s.key('Enter');
    expect(there()).toBe(String(new Array(40 * 40 * 4).fill(0)));
    s.drag(85, 65, 0, -45);
    s.key('Enter');
    expect(there()).toBe(moved);
  });
});

describe('commands by key', () => {
  it('select all, deselect, reselect and invert, each a step', async () => {
    const s = await setup({ tool: 'pencil' });
    s.key('a', { ctrlKey: true });
    expect(s.app._state.activeTool).toBe('select');
    expect(s.canvas.selection!.everything).toBe(true);
    s.key('a', { ctrlKey: true });
    expect(s.steps()).toBe(1);
    s.key('D', { shiftKey: true });
    expect(s.bounds()).toBeNull();
    s.key('D', { shiftKey: true });
    expect(s.canvas.selection!.everything).toBe(true);
    // Nothing is left of everything.
    s.key('I', { shiftKey: true });
    expect(s.bounds()).toBeNull();
    s.key('I', { shiftKey: true });
    expect(s.canvas.selection!.everything).toBe(true);
    s.select(0, 0, 50, H);
    s.key('I', { shiftKey: true });
    expect(s.bounds()).toEqual([50, 0, W - 50, H]);
    expect(s.types().every(type => type === 'selection')).toBe(true);
    // Held down it doesn't flicker.
    const steps = s.steps();
    s.app._onKeyDown(new KeyboardEvent('keydown', { key: 'I', shiftKey: true, repeat: true }));
    expect(s.steps()).toBe(steps);
  });

  it('reselects only what the document still has the size of', async () => {
    const s = await setup();
    s.select(10, 10, 20, 20);
    s.canvas.deselect();
    s.app._state = { ...s.app._state, documentWidth: 60 };
    s.canvas.reselect();
    expect(s.bounds()).toBeNull();
  });

  it('do nothing in the middle of a gesture, nor where the project can\'t be changed', async () => {
    const s = await setup({ tool: 'pencil' });
    s.fill(20, 20, 10, 10, RED);
    s.select(15, 15, 20, 20);
    const all = () => {
      for (const name of ['a', 't', 'c', 'x', 'v', 'd']) expect(s.key(name, { ctrlKey: true }).defaultPrevented).toBe(true);
      s.key('Delete');
      s.key('D', { shiftKey: true });
      s.key('I', { shiftKey: true });
      s.key('ArrowLeft');
    };
    const unchanged = () => {
      expect(s.steps()).toBe(2);
      expect(s.bounds()).toEqual([15, 15, 20, 20]);
      expect(s.canvas.isTransformActive()).toBe(false);
      expect(s.c._clipboard).toBeFalsy();
    };
    s.send('Down', 80, 60);
    s.send('Move', 100, 70);
    all();
    unchanged();
    s.canvas.cancelGesture();
    s.tool('select');
    s.send('Down', 80, 60);
    all();
    unchanged();
    s.canvas.cancelGesture();
    s.app._handingOver = true;
    for (const command of ['all', 'deselect', 'invert', 'transform', 'copy', 'cut', 'delete', 'duplicate'] as const) s.app._selectionCommand(command);
    unchanged();
  });

  it('deletes the selected pixels with any tool, as much of each as is selected, and leaves the area selected', async () => {
    const s = await setup({ tool: 'pencil' });
    s.fill(0, 0, 60, 60, RED);
    const painted = s.pixels();
    const mask = oval(10, 10, 30, 20);
    s.canvas.setSelection(mask);
    s.key('Delete');
    expect(s.at(25, 20)).toEqual([0, 0, 0, 0]);
    expect(s.at(5, 5)).toEqual(RED);
    for (let x = 10; x < 40; x++) expect(s.at(x, 12)[3]).toBe(Math.max(0, 200 - mask.at(x, 12)));
    expect(s.canvas.selection).toBe(mask);
    expect(s.types()).toEqual(['patch', 'selection', 'patch']);
    s.canvas.undo();
    expect(s.pixels()).toBe(painted);
    // With nothing selected it is no key of the pencil's.
    s.canvas.deselect();
    expect(s.key('Delete').defaultPrevented).toBe(false);
  });

  it('nudges by arrow keys, in one step, but not from a field, nor with other tools', async () => {
    const s = await setup();
    s.fill(20, 20, 10, 10, RED);
    expect(s.key('ArrowRight').defaultPrevented).toBe(false);
    s.select(15, 15, 20, 20);
    expect(s.key('ArrowRight', {}, document.createElement('input')).defaultPrevented).toBe(false);
    expect(s.key('ArrowRight').defaultPrevented).toBe(true);
    s.key('ArrowRight');
    s.key('ArrowDown', { shiftKey: true });
    expect(s.box()).toEqual([17, 25, 20, 20, 0]);
    s.key('ArrowUp');
    s.key('Enter');
    expect(s.bounds()).toEqual([17, 24, 20, 20]);
    expect(s.steps()).toBe(3);
    expect(s.at(22, 29)).toEqual(RED);
    s.tool('pencil');
    s.key('ArrowRight');
    expect(s.canvas.isTransformActive()).toBe(false);
  });

  it('transform lifts what the layer has when all or nothing is selected, and then nothing is, once it has moved', async () => {
    for (const all of [true, false]) {
      const s = await setup();
      s.fill(20, 20, 10, 10, RED);
      if (all) s.key('a', { ctrlKey: true });
      const steps = s.steps();
      s.key('t', { ctrlKey: true });
      expect(s.box()).toEqual([20, 20, 10, 10, 0]);
      s.key('Enter');
      expect(s.steps()).toBe(steps);
      expect(s.canvas.selection?.everything ?? false).toBe(all);
      s.key('t', { ctrlKey: true });
      s.key('ArrowRight');
      s.key('Enter');
      expect(s.bounds()).toBeNull();
      expect(s.steps()).toBe(steps + 1);
      s.canvas.undo();
      expect(s.canvas.selection?.everything ?? false).toBe(all);
    }
  });
});

describe('the outline of a float that was reshaped', () => {
  it('is scaled as the pixels are', async () => {
    const s = await setup();
    s.fill(20, 20, 20, 20, RED);
    s.select(20, 20, 20, 20);
    s.key('t', { ctrlKey: true });
    // These contexts don't scale: what it draws, and where, is all to be seen here.
    const image = new ImageData(40, 20);
    for (let i = 3; i < image.data.length; i += 4) image.data[i] = 90;
    const drawn = vi.spyOn(s.c._transformManager, 'commitCoverage').mockReturnValue(image);
    s.canvas.setTransformValue('width', 40);
    s.key('Enter');
    const [coverage, region] = drawn.mock.calls[0] as [ImageData, object];
    expect([coverage.width, coverage.height, coverage.data[3]]).toEqual([20, 20, 255]);
    // (A typed width goes both ways from the middle.)
    expect(region).toEqual({ x: 10, y: 20, w: 40, h: 20 });
    expect(s.bounds()).toEqual([10, 20, 40, 20]);
    expect(s.canvas.selection!.at(30, 30)).toBe(90);
  });

  it('ends when nothing of it is left on the page', async () => {
    const s = await setup();
    s.fill(20, 20, 20, 20, RED);
    s.select(20, 20, 20, 20);
    s.key('t', { ctrlKey: true });
    s.canvas.setTransformValue('x', -50);
    s.key('Enter');
    expect(s.bounds()).toBeNull();
    s.canvas.undo();
    expect(s.bounds()).toEqual([20, 20, 20, 20]);
  });
});

describe('copying, cutting and pasting', () => {
  it('copies as much of each pixel as is selected, up to all there is, and changes nothing', async () => {
    const s = await setup();
    s.fill(0, 0, 60, 60, RED);
    const mask = oval(10, 10, 30, 20);
    s.canvas.setSelection(mask);
    const before = s.pixels();
    s.key('c', { ctrlKey: true });
    const { width, height, data } = s.c._clipboard as ImageData;
    expect([width, height, s.c._clipboardOrigin]).toEqual([30, 20, { x: 10, y: 10 }]);
    for (let x = 0; x < 30; x++) expect(data[(2 * 30 + x) * 4 + 3]).toBe(Math.min(200, mask.at(10 + x, 12)));
    expect(s.c._writeToSystemClipboard).toHaveBeenCalledTimes(1);
    expect(s.pixels()).toBe(before);
    expect(s.canvas.selection).toBe(mask);
    expect(s.steps()).toBe(2);
    expect(s.canvas.isTransformActive()).toBe(false);
  });

  it('cuts in one step that ends the selection, and keeps the redo of a copy that had nothing to copy', async () => {
    const s = await setup();
    s.fill(20, 20, 10, 10, RED);
    s.select(15, 15, 20, 20);
    s.key('x', { ctrlKey: true });
    expect(s.at(22, 22)).toEqual([0, 0, 0, 0]);
    expect(s.bounds()).toBeNull();
    expect(s.steps()).toBe(3);
    s.canvas.undo();
    expect(s.at(22, 22)).toEqual(RED);
    expect(s.bounds()).toEqual([15, 15, 20, 20]);
    s.key('c', { ctrlKey: true });
    expect(s.app._canRedo).toBe(true);
  });

  it('pastes where it was copied, which ends the selection in the same step; cancelled, it is there again', async () => {
    const s = await setup();
    s.fill(20, 20, 10, 10, RED);
    s.select(15, 15, 20, 20);
    s.key('c', { ctrlKey: true });
    s.select(60, 60, 10, 10);
    const steps = s.steps();
    s.canvas.pasteSelection();
    expect(s.box()).toEqual([15, 15, 20, 20, 0]);
    s.key('Escape');
    expect(s.bounds()).toEqual([60, 60, 10, 10]);
    expect(s.steps()).toBe(steps);
    s.canvas.pasteSelection();
    s.key('ArrowDown', { shiftKey: true });
    s.key('Enter');
    expect(s.bounds()).toBeNull();
    expect(s.steps()).toBe(steps + 1);
    expect(s.at(22, 38)).toEqual(RED);
    s.canvas.undo();
    expect(s.bounds()).toEqual([60, 60, 10, 10]);
    expect(s.at(22, 38)).toEqual([0, 0, 0, 0]);
    // Taken off again with Delete it never ended it.
    s.canvas.pasteSelection();
    s.key('Delete');
    expect(s.canvas.isTransformActive()).toBe(false);
    expect(s.bounds()).toEqual([60, 60, 10, 10]);
  });

  it('duplicates the selected pixels in place, off the clipboard, and the outline goes with the copy', async () => {
    const s = await setup();
    s.fill(20, 20, 10, 10, RED);
    s.select(15, 15, 20, 20);
    s.key('d', { ctrlKey: true });
    expect(s.c._clipboard).toBeFalsy();
    expect(s.box()).toEqual([15, 15, 20, 20, 0]);
    s.drag(25, 25, 30, 0);
    s.key('Enter');
    expect(s.at(22, 22)).toEqual(RED);
    expect(s.at(52, 22)).toEqual(RED);
    expect(s.bounds()).toEqual([45, 15, 20, 20]);
    expect(s.steps()).toBe(3);
    s.key('d', { ctrlKey: true });
    s.key('Escape');
    expect(s.bounds()).toEqual([45, 15, 20, 20]);
    expect(s.steps()).toBe(3);
  });

  it('duplicates a float as it is, whose outline goes with the second', async () => {
    const s = await setup();
    s.fill(20, 20, 10, 10, RED);
    s.select(20, 20, 10, 10);
    s.drag(25, 25, 20, 0);
    s.key('d', { ctrlKey: true });
    expect(s.at(42, 22)).toEqual(RED);
    s.drag(45, 25, 20, 0);
    s.key('Enter');
    expect(s.at(62, 22)).toEqual(RED);
    expect(s.bounds()).toEqual([60, 20, 10, 10]);
    expect(s.steps()).toBe(4);
  });

  it('deletes a lifted float with the outline where it was, and cuts one with it gone', async () => {
    for (const [name, held, after] of [['Delete', {}, [40, 20, 10, 10]], ['x', { ctrlKey: true }, null]] as const) {
      const s = await setup();
      s.fill(20, 20, 10, 10, RED);
      s.select(20, 20, 10, 10);
      s.drag(25, 25, 20, 0);
      s.key(name, held);
      expect(s.canvas.isTransformActive()).toBe(false);
      expect(s.at(22, 22)).toEqual([0, 0, 0, 0]);
      expect(s.at(42, 22)).toEqual([0, 0, 0, 0]);
      expect(s.bounds()).toEqual(after);
      expect(s.steps()).toBe(3);
      s.canvas.undo();
      expect(s.at(22, 22)).toEqual(RED);
      expect(s.bounds()).toEqual([20, 20, 10, 10]);
    }
  });

  it('an image from outside ends the selection with the step that adds its layer; cancelled, both are taken back', async () => {
    const s = await setup();
    s.select(15, 15, 20, 20);
    Object.defineProperty(s.canvas, 'updateComplete', { configurable: true, get: () => Promise.resolve(true) });
    const paste = async () => {
      const id = s.app._buildContextValue().addLayer('Pasted', { endsSelection: true });
      s.c._floatIsExternalImage = true;
      s.c._startFloat(new ImageData(8, 8), { x: 0, y: 0, w: 8, h: 8 }, 'inserted', 'stay');
      s.c._floatIsExternalImage = true;
      return id;
    };
    await paste();
    expect(s.bounds()).toBeNull();
    expect(s.types()).toEqual(['selection', 'add-layer']);
    s.canvas.cancelExternalFloat();
    expect(s.app._state.layers).toHaveLength(1);
    expect(s.bounds()).toEqual([15, 15, 20, 20]);
    expect(s.types()).toEqual(['selection']);
    await paste();
    s.key('Enter');
    s.canvas.undo();
    expect(s.app._state.layers).toHaveLength(1);
    expect(s.bounds()).toEqual([15, 15, 20, 20]);
  });

  it('gives a brush the selected pixels without lifting them', async () => {
    const s = await setup();
    s.fill(20, 20, 10, 10, RED);
    expect(s.canvas.getSelectedImage()).toBeNull();
    s.select(25, 15, 20, 20);
    const image = s.canvas.getSelectedImage()!;
    expect([image.width, image.height]).toEqual([20, 20]);
    expect([...image.data.subarray((8 * 20 + 2) * 4, (8 * 20 + 3) * 4)]).toEqual(RED);
    expect(s.canvas.isTransformActive()).toBe(false);
    expect(s.steps()).toBe(2);
  });
});

describe('in Child Mode', () => {
  it('there is no selection to see, make or end; on leaving it, it is there again', async () => {
    const s = await setup();
    s.fill(20, 20, 10, 10, RED);
    s.select(15, 15, 20, 20);
    s.app._state = { ...s.app._state, childMode: true, activeTool: 'pencil' };
    const steps = s.steps();
    expect(s.c._shownSelection).toBeNull();
    expect(s.c._chipShown).toBe(false);
    s.key('Escape');
    s.key('D', { shiftKey: true });
    s.key('I', { shiftKey: true });
    s.key('a', { ctrlKey: true });
    s.key('Delete');
    expect(s.app._state.activeTool).toBe('pencil');
    expect(s.steps()).toBe(steps);
    expect(s.at(22, 22)).toEqual(RED);
    s.app._state = { ...s.app._state, childMode: false };
    expect(s.bounds()).toEqual([15, 15, 20, 20]);
    expect(s.c._chipShown).toBe(true);
  });

  it('the select tool is there only for a float, and gives way to the pencil after it', async () => {
    const s = await setup();
    s.fill(20, 20, 10, 10, RED);
    s.app._state = { ...s.app._state, childMode: true, activeTool: 'eraser' };
    s.app.willUpdate(new Map());
    s.key('t', { ctrlKey: true });
    s.app.willUpdate(new Map());
    expect([s.canvas.isTransformActive(), s.app._state.activeTool]).toEqual([true, 'select']);
    s.key('Enter');
    s.app.willUpdate(new Map());
    expect([s.canvas.isTransformActive(), s.app._state.activeTool]).toEqual([false, 'pencil']);
  });
});

describe('the chip', () => {
  it('shows with any tool while something is selected, but not under work with buttons of its own, nor where nothing can be changed', async () => {
    const s = await setup();
    const shown = () => s.c._chipShown as boolean;
    expect(shown()).toBe(false);
    s.fill(20, 20, 10, 10, RED);
    s.select(15, 15, 20, 20);
    expect(shown()).toBe(true);
    s.tool('pencil');
    expect(shown()).toBe(true);
    s.c._cropRectValue = { x: 0, y: 0, w: 5, h: 5 };
    expect(shown()).toBe(false);
    s.c._cropRectValue = null;
    s.tool('select');
    s.key('t', { ctrlKey: true });
    expect(shown()).toBe(false);
    s.key('Escape');
    expect(shown()).toBe(true);
    // A stamp is put down within the selection, which stays to be seen.
    s.c._startFloat(new ImageData(5, 5), { x: 60, y: 60, w: 5, h: 5 }, 'inserted', 'stay');
    expect(shown()).toBe(true);
    s.canvas.cancelTransform();
    s.app._readOnly = true;
    s.app._state = { ...s.app._state };
    expect(shown()).toBe(false);
  });

  it('deselects with a press, which leaves a text box or stamp open', async () => {
    const s = await setup();
    s.select(15, 15, 20, 20);
    s.c._startFloat(new ImageData(5, 5), { x: 60, y: 60, w: 5, h: 5 }, 'inserted', 'stay');
    s.c._onChipDeselect(new Event('click'));
    expect(s.bounds()).toBeNull();
    expect(s.canvas.isTransformActive()).toBe(true);
    s.canvas.cancelTransform();
    s.select(15, 15, 20, 20);
    const finish = vi.spyOn(s.canvas, 'finishWork');
    s.c._onChipDeselect(new Event('click'));
    expect(finish).not.toHaveBeenCalled();
    expect(s.bounds()).toBeNull();
  });

  it('goes on along its side of the view to where it covers no handle, but not under a finger', async () => {
    const s = await setup();
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(200);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(40);
    const chip = document.createElement('div');
    chip.className = 'selection-chip';
    (s.c.shadowRoot ?? s.canvas.attachShadow({ mode: 'open' })).append(chip);
    let taken = 0;
    s.canvas.addEventListener('edge-taken', e => { ({ taken } = (e as CustomEvent).detail); });
    // The view is 560 x 400, with the page from (40, 20) to (520, 380); a handle reaches 6 px, or a finger's 20.
    const at = () => { s.c._placeOnView(); return taken - 40; };
    s.app._isMobile = true;
    s.select(40, 30, 20, 20);
    expect(at()).toBe(12);
    s.select(0, 0, W, H);
    expect(at()).toBe(27);
    s.c._selectionTool.touchHandles = true;
    expect(at()).toBe(41);
    // Both the one to turn it by, at 10, and that on the edge, at 60.
    s.select(0, 10, W, 60);
    expect(at()).toBe(81);
    // With another tool there are none.
    s.app._state = { ...s.app._state, activeTool: 'pencil' };
    expect(at()).toBe(12);
    s.app._state = { ...s.app._state, activeTool: 'select' };
    s.send('Down', 60, 80, { type: 'touch' });
    expect(at()).toBe(12);
    s.send('Up', 60, 80, { type: 'touch' });
    s.canvas.undo();
    expect(at()).toBe(81);

    // On the desktop it stands at the bottom left, and goes up.
    s.app._isMobile = false;
    s.app._state = { ...s.app._state };
    s.c._selectionTool.touchHandles = false;
    s.select(40, 30, 20, 20);
    expect(at()).toBe(12);
    s.select(0, 0, W, H);
    expect(at()).toBe(27);
    expect(chip.style.translate).toBe('0 -15px');

    // The buttons of a crop take their room there, too, below the chip that says a colour is being picked, but on a phone they aren't where the notices are.
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockReturnValue(330);
    const buttons = document.createElement('div');
    buttons.className = 'crop-actions';
    chip.after(buttons);
    expect(at()).toBe(71);
    chip.remove();
    expect(at()).toBe(30);
    s.app._isMobile = true;
    s.app._state = { ...s.app._state };
    s.c._placeOnView();
    expect(taken).toBe(0);
  });
});
