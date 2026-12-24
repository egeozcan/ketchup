import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rasterise, ellipsePoints } from '../src/engine/mask-ops.ts';
import { installStreams } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { H, W, selectionEditor } from './selection-editor.ts';

// The "Move outline" command in the real app and canvas: drags and arrow keys
// move what is selected without its pixels, until that is done.

const RED = [200, 10, 20, 200], BOX = [40, 30, 30, 20], TOUCH = { type: 'touch' };

beforeEach(() => {
  installStreams();
  installPixelCanvas();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** An editor with the box (40, 30, 30, 20) painted, selected and, but for `armed`, "Move outline" under way. */
async function setup({ armed = true, ...options }: { armed?: boolean } & Parameters<typeof selectionEditor>[0] = {}) {
  const s = await selectionEditor(options);
  s.fill(40, 30, 30, 20, RED);
  s.select(40, 30, 30, 20);
  const ctx = () => s.app._buildContextValue();
  if (armed) ctx().selectionCommand('move-outline');
  return {
    ...s, ctx,
    moving: () => s.c._selectionTool.moving as boolean,
    offset: () => { const { x, y } = s.c._selectionTool.outlineOffset; return [x, y]; },
    undo: () => s.canvas.undo(),
  };
}
type Editor = Awaited<ReturnType<typeof setup>>;

describe('Move outline', () => {
  it('moves it by drags anywhere and by arrow keys, and is one step at the end, without the pixels', async () => {
    const s = await setup();
    expect(s.c._selectionTool.key).toBe('');
    expect(s.c._selectionTool.cursorAt({ x: 5, y: 5 })).toBe('move');
    expect([s.chip().says, s.chip().buttons]).toEqual(['Drag to move the outline', ['Done', 'Cancel']]);
    expect([s.ctx().canUndo, s.ctx().canRedo]).toEqual([true, false]);
    s.drag(5, 5, 10, 4);
    s.drag(55, 40, 3, 12, { shiftKey: true });
    // A click moves nothing, and says nothing.
    expect(s.status()).toBe('Outline moved by 10, 16');
    s.c._selectionTool.status = '';
    s.click(100, 80);
    expect(s.status()).toBe('');
    s.click(45, 35);
    s.key('ArrowLeft');
    s.key('ArrowUp', { shiftKey: true });
    expect(s.offset()).toEqual([9, 6]);
    expect(s.status()).toBe('Outline moved by 9, 6');
    expect([s.steps(), s.bounds()]).toEqual([2, BOX]);
    s.key('Enter');
    expect([s.moving(), s.types(), s.bounds()]).toEqual([false, ['patch', 'selection', 'selection'], [49, 36, 30, 20]]);
    expect(s.status()).toBe('Selected 30 by 20 pixels');
    expect([s.at(42, 32), s.at(72, 52)[3]]).toEqual([RED, 0]);
    expect(s.canvas.isTransformActive()).toBe(false);
    s.undo();
    expect(s.bounds()).toEqual(BOX);
    s.canvas.redo();
    expect(s.bounds()).toEqual([49, 36, 30, 20]);
  });

  it('loses nothing on the way past the page\'s edge and back, and all of it if it stays there', async () => {
    const s = await setup({ armed: false });
    s.canvas.setSelection(rasterise(W, H, ellipsePoints({ x: 40, y: 30, w: 41, h: 27 }), true));
    const before = s.selected();
    s.ctx().selectionCommand('move-outline');
    s.drag(50, 40, 90, 70);
    s.drag(100, 80, -89, -70);
    s.key('Enter');
    s.ctx().selectionCommand('move-outline');
    s.key('ArrowLeft');
    s.key('Enter');
    expect(s.selected()).toBe(before);

    s.ctx().selectionCommand('move-outline');
    s.drag(50, 40, 0, 80);
    s.key('Enter');
    expect([s.bounds(), s.message()]).toEqual([null, 'Nothing is selected any more']);
  });

  const ends: [string, (s: Editor) => unknown][] = [
    ['Enter', s => s.key('Enter')],
    ['Done', s => s.chip().press('Done')],
    ['another tool', s => s.tool('pencil')],
    ['the select tool again', s => s.tool('select')],
    ['another shape', s => s.key('f')],
    ['the shape it has', s => s.ctx().setSelectOptions({ shape: 'rectangle' })],
    ['a mode', s => s.ctx().setSelectMode('add')],
    ['another layer', s => s.ctx().setActiveLayer('l2')],
    ['a command', s => s.key('c', { ctrlKey: true })],
    ['the command again', s => s.ctx().selectionCommand('move-outline')],
    ['leaving the project', s => s.app._beginSwitch()],
  ];
  it.each(ends)('is done by %s', async (_, end) => {
    const s = await setup({ layers: 2 });
    s.key('ArrowRight', { shiftKey: true });
    await end(s);
    expect([s.steps(), s.bounds(), s.offset()]).toEqual([3, [50, 30, 30, 20], [0, 0]]);
  });

  it('is put back by Escape, Undo, Cancel and Deselect, and only then do those do something else', async () => {
    const s = await setup();
    for (const end of [() => s.key('Escape'), s.undo, () => s.chip().press('Cancel')]) {
      if (!s.moving()) s.ctx().selectionCommand('move-outline');
      s.key('ArrowDown');
      s.send('Down', 50, 40);
      s.send('Move', 60, 50);
      // Undo and Redo take back one thing at a time: the drag first.
      if (end === s.undo) {
        s.canvas.redo();
        end();
        expect([s.moving(), s.offset()]).toEqual([true, [0, 1]]);
      }
      end();
      s.send('Up', 60, 50);
      expect([s.moving(), s.offset(), s.steps(), s.bounds()]).toEqual([false, [0, 0], 2, BOX]);
    }
    s.ctx().selectionCommand('move-outline');
    s.key('ArrowDown');
    s.key('D', { shiftKey: true });
    expect([s.steps(), s.bounds()]).toEqual([3, null]);
    s.undo();
    expect(s.bounds()).toEqual(BOX);
  });

  it('without having moved it is no step', async () => {
    const s = await setup();
    s.key('ArrowDown');
    s.key('ArrowUp');
    s.key('Enter');
    expect([s.moving(), s.steps()]).toEqual([false, 2]);
  });

  it('goes on after a pinch, which drops only the drag it began as, and after a pan', async () => {
    const s = await setup();
    s.drag(50, 40, 10, 0, TOUCH);
    s.send('Down', 50, 40, TOUCH);
    s.send('Move', 55, 45, TOUCH);
    s.send('Down', 80, 60, { ...TOUCH, id: 2 });
    s.send('Move', 100, 80, { ...TOUCH, id: 2 });
    s.send('Up', 100, 80, { ...TOUCH, id: 2 });
    s.send('Up', 55, 45, TOUCH);
    expect([s.moving(), s.offset()]).toEqual([true, [10, 0]]);
    s.c._zoom = 2;
    s.c._panX = 13;
    s.c._selectionTool.pointerDown({ x: 100, y: 100 }, 'mouse', { shift: false, ctrl: false, alt: false }, 0);
    s.c._selectionTool.pointerMove({ x: 110, y: 100 }, { shift: false, ctrl: false, alt: false });
    s.c._selectionTool.pointerUp();
    expect(s.offset()).toEqual([15, 0]);
    // Its outline is drawn where it has been moved to.
    expect(s.c._ants._host.view().panX).toBe(13 + 15 * 2);
  });

  it('is no pick and no corner with the wand or the polygon', async () => {
    for (const shape of ['wand', 'polygon'] as const) {
      const s = await setup({ armed: false });
      s.ctx().setSelectOptions({ shape });
      s.ctx().selectionCommand('move-outline');
      s.click(100, 80);
      s.drag(100, 80, 5, 5);
      expect([s.offset(), s.c._selectionTool.corners, s.c._selectionTool.jobs.running]).toEqual([[5, 5], 0, false]);
    }
  });

  it('chooses the select tool and puts lifted pixels down, and does nothing with nothing selected', async () => {
    const s = await setup({ armed: false, tool: 'move' });
    s.canvas.nudgeSelection(5, 0);
    s.ctx().selectionCommand('move-outline');
    expect([s.app._state.activeTool, s.canvas.isTransformActive(), s.moving(), s.bounds()]).toEqual(['select', false, true, [45, 30, 30, 20]]);
    s.key('Escape');
    s.key('Escape');
    s.ctx().selectionCommand('move-outline');
    expect([s.bounds(), s.moving()]).toEqual([null, false]);
  });

  it('is kept through a save and an export, as it was before, and dropped where nothing can be changed any more', async () => {
    const s = await setup();
    s.key('ArrowDown');
    expect(s.canvas.hasInteractionInProgress()).toBe(true);
    await s.save();
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb, type) => cb(new Blob(['x'], { type })));
    s.app._resolveReady(); // As connecting the editor, which the harness doesn't, would.
    await s.app.exportImage();
    expect(s.offset()).toEqual([0, 1]);
    expect((await s.reload()).canvas.selection!.bounds).toEqual({ x: 40, y: 30, w: 30, h: 20 });
    s.app._readOnly = true;
    s.app._state = { ...s.app._state };
    s.c.willUpdate(new Map());
    expect([s.moving(), s.bounds(), s.canvas.hasInteractionInProgress()]).toEqual([false, BOX, false]);

    const t = await setup();
    t.c.setHistory([], -1);
    expect([t.moving(), t.bounds()]).toEqual([false, null]);
  });
});
