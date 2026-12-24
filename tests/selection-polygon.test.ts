import { render } from 'lit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installStreams } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { selectionEditor } from './selection-editor.ts';

// A polygon under way in the real app and canvas: what finishes it, what
// drops it, and what leaves it alone. (How its corners are set is in
// selection-shapes.test.ts.)

const RED = [200, 10, 20, 200];
const BOX = [20, 20, 40, 30];

beforeEach(() => {
  installStreams();
  installPixelCanvas();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** An editor in which `begin` sets the first corners of the box (20, 20, 40, 30). */
async function setup(options?: Parameters<typeof selectionEditor>[0]) {
  const s = await selectionEditor(options);
  s.app._buildContextValue().setSelectOptions({ shape: 'polygon' });
  const can: { canUndo: boolean; canRedo: boolean }[] = [];
  s.canvas.addEventListener('history-change', e => can.push((e as CustomEvent).detail));
  return {
    ...s,
    corners: () => s.c._selectionTool.corners as number,
    begin(corners = 4, held?: Parameters<typeof s.click>[2]) {
      for (const [x, y] of [[20, 20], [60, 20], [60, 50], [20, 50]].slice(0, corners)) {
        s.advance(1000);
        s.click(x, y, held);
      }
    },
    can: () => [can.at(-1)!.canUndo, can.at(-1)!.canRedo],
    chip() {
      const div = document.createElement('div');
      render(s.c._renderChip(), div, { host: s.canvas });
      const buttons = [...div.querySelectorAll('button')];
      return {
        says: div.querySelector('.text')!.textContent,
        buttons: buttons.map(b => b.textContent!.trim() + (b.disabled ? ' (off)' : '')),
        press: (label: string) => buttons.find(b => b.textContent!.trim() === label)!.click(),
      };
    },
  };
}

describe('a polygon under way', () => {
  const ends: [string, (s: Awaited<ReturnType<typeof setup>>) => unknown][] = [
    ['Enter', s => s.key('Enter')],
    ['another tool', s => s.tool('pencil')],
    ['another tool\'s key', s => s.key('b')],
    ['another shape', s => s.key('f')],
    ['another layer', s => s.app._buildContextValue().setActiveLayer('l2')],
    ['a new layer', s => s.app._buildContextValue().addLayer()],
    ['a command', s => s.key('c', { ctrlKey: true })],
    ['Done', s => s.chip().press('Done')],
  ];
  it.each(ends)('is finished by %s, and is one step', async (_, end) => {
    const s = await setup({ layers: 2 });
    s.fill(20, 20, 20, 20, RED);
    s.begin();
    expect(s.bounds()).toBeNull();
    end(s);
    expect(s.corners()).toBe(0);
    expect(s.bounds()).toEqual(BOX);
    expect(s.types().slice(0, 2)).toEqual(['patch', 'selection']);
  });

  it('of too few corners selects nothing', async () => {
    const s = await setup();
    s.begin(2);
    s.tool('pencil');
    expect([s.corners(), s.bounds(), s.steps()]).toEqual([0, null, 0]);
  });

  it('is a step before the command that finishes it, but dropped by Deselect', async () => {
    const s = await setup();
    s.begin();
    s.key('I', { shiftKey: true });
    expect(s.types()).toEqual(['selection', 'selection']);
    expect([s.canvas.selection!.at(30, 30), s.canvas.selection!.at(5, 5)]).toEqual([0, 255]);
    s.begin(3);
    s.key('D', { shiftKey: true });
    expect([s.corners(), s.bounds(), s.steps()]).toEqual([0, null, 3]);
  });

  it('loses its last corner by Backspace, Undo and the chip, and only then does Undo take steps back', async () => {
    const s = await setup();
    s.fill(0, 0, 5, 5, RED);
    s.begin();
    expect(s.can()).toEqual([true, false]);
    s.key('Backspace');
    expect(s.corners()).toBe(3);
    s.key('z', { ctrlKey: true });
    expect(s.corners()).toBe(2);
    s.canvas.undo();
    s.canvas.redo();
    expect(s.corners()).toBe(1);
    s.chip().press('Undo point');
    expect([s.corners(), s.canvas.getHistoryIndex()]).toEqual([0, 0]);
    expect(s.at(2, 2)).toEqual(RED);
    s.canvas.undo();
    expect(s.canvas.getHistoryIndex()).toBe(-1);
    // Redo waits: what comes of the polygon will be a step.
    expect(s.can()).toEqual([false, true]);
    s.begin(1);
    expect(s.can()).toEqual([true, false]);
    s.canvas.redo();
    expect(s.canvas.getHistoryIndex()).toBe(-1);
  });

  it('is dropped by Escape and Cancel, which leave what is selected', async () => {
    const s = await setup();
    s.select(100, 60, 10, 10);
    for (const end of [() => s.key('Escape'), () => s.chip().press('Cancel')]) {
      s.begin();
      end();
      expect([s.corners(), s.bounds(), s.steps()]).toEqual([0, [100, 60, 10, 10], 1]);
    }
    s.key('Escape');
    expect(s.bounds()).toBeNull();
  });

  it('is on the chip, whatever else is, and can be closed from three corners on', async () => {
    const s = await setup();
    s.begin(2);
    expect(s.c._chipShown).toBe(true);
    expect(s.chip()).toMatchObject({ says: 'Polygon', buttons: ['Done (off)', 'Undo point', 'Cancel'] });
    s.key('Enter');
    expect(s.corners()).toBe(2);
    s.click(60, 50);
    expect(s.chip().buttons).toEqual(['Done', 'Undo point', 'Cancel']);
    s.key('Enter');
    expect(s.chip()).toMatchObject({ says: 'Selection' });
  });

  it('keeps its corners through a pinch that begins on it, an export and a save', async () => {
    const s = await setup();
    s.begin(3);
    const touch = { type: 'touch' };
    s.send('Down', 20, 50, touch);
    s.send('Down', 70, 60, { ...touch, id: 2 });
    s.send('Move', 90, 70, { ...touch, id: 2 });
    s.send('Up', 90, 70, { ...touch, id: 2 });
    s.send('Up', 20, 50, touch);
    expect(s.corners()).toBe(3);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb, type) => cb(new Blob(['x'], { type })));
    s.app._resolveReady(); // As connecting the editor, which the harness doesn't, would.
    await s.app.exportImage();
    expect(s.corners()).toBe(3);
    await s.save();
    expect(s.corners()).toBe(3);
    expect(s.canvas.hasInteractionInProgress()).toBe(true);
    // It isn't stored.
    expect((await s.reload()).canvas.selection).toBeNull();
    s.canvas.finishWork();
    expect(s.canvas.selection).not.toBeNull();
    expect(s.canvas.hasInteractionInProgress()).toBe(false);
  });

  it('is finished as the project is left, but dropped where it can\'t be changed any more or its page has gone', async () => {
    const s = await setup();
    s.begin();
    await s.app._beginSwitch();
    expect(s.bounds()).toEqual(BOX);

    const t = await setup();
    t.begin();
    t.app._readOnly = true;
    t.app._state = { ...t.app._state };
    t.c.willUpdate(new Map());
    expect([t.corners(), t.bounds()]).toEqual([0, null]);

    const u = await setup();
    u.begin();
    u.c.setHistory([], -1);
    expect([u.corners(), u.bounds()]).toEqual([0, null]);
  });

  it('is added to what was selected at its first press\'s wish, and by the mode', async () => {
    const s = await setup();
    s.select(100, 60, 10, 10);
    s.begin(1, { shiftKey: true });
    s.click(60, 20);
    s.advance(1000);
    s.click(60, 50);
    s.key('Enter');
    expect(s.bounds()).toEqual([20, 20, 90, 50]);
    s.app._buildContextValue().setSelectMode('subtract');
    s.begin();
    s.key('Enter');
    expect(s.bounds()).toEqual([100, 60, 10, 10]);
  });
});

describe('the select tool\'s settings', () => {
  it('are the shape\'s key away, from any tool', async () => {
    const s = await selectionEditor({ tool: 'pencil' });
    for (const [key, shape] of [['w', 'wand'], ['f', 'lasso']]) {
      expect(s.key(key).defaultPrevented).toBe(true);
      expect([s.app._state.activeTool, s.app._state.selectOptions.shape]).toEqual(['select', shape]);
    }
    s.key('v');
    expect(s.app._state.selectOptions.shape).toBe('lasso');
    // Child Mode has no select tool.
    s.app._state = { ...s.app._state, childMode: true, activeTool: 'pencil' };
    s.key('w');
    expect(s.app._state).toMatchObject({ activeTool: 'pencil', selectOptions: { shape: 'lasso' } });
  });

  it('keep a float, whose shape the next selection has', async () => {
    const s = await selectionEditor();
    s.fill(20, 20, 20, 20, RED);
    s.select(20, 20, 20, 20);
    s.canvas.enterTransformMode();
    s.key('w');
    expect(s.canvas.isTransformActive()).toBe(true);
  });

  it('are stored with the project, but for the mode, and make sense when loaded', async () => {
    const s = await selectionEditor();
    s.app._buildContextValue().setSelectOptions({ shape: 'wand', tolerance: 300, allLayers: true });
    s.app._buildContextValue().setSelectMode('add');
    expect(s.app._state.selectOptions).toEqual({ shape: 'wand', smooth: true, tolerance: 255, connected: true, allLayers: true });
    await s.save();
    const { toolSettings } = await s.state();
    expect(toolSettings.selectOptions).toEqual(s.app._state.selectOptions);
    expect(JSON.stringify(toolSettings)).not.toContain('selectMode');
    const { app } = await s.reload();
    expect(app._state).toMatchObject({ selectMode: 'new', selectOptions: s.app._state.selectOptions });
    // An older project has none.
    delete toolSettings.selectOptions;
    await s.backend.state.save({ ...(await s.state()), toolSettings });
    expect((await s.reload()).app._state.selectOptions).toEqual({ shape: 'rectangle', smooth: true, tolerance: 32, connected: true, allLayers: false });
  });
});
