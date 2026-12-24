import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installStreams, makeLayer } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { H, W, selectionEditor } from './selection-editor.ts';
import { TimedMessageChannel } from './timed-message-channel.ts';

// What happens while a selection is still being worked out, in the real app
// and canvas: what needs it waits and then happens in full, Undo and Escape
// call it off, and everything else goes on.

const RED = [200, 10, 20, 200];

beforeEach(() => {
  installStreams();
  installPixelCanvas();
  vi.stubGlobal('MessageChannel', TimedMessageChannel);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** An editor, and a selection of the box (40, 20, 30, 30) that is there only once `finish` is called. */
async function setup(options?: Parameters<typeof selectionEditor>[0]) {
  const s = await selectionEditor(options);
  let ready = false;
  const jobs = s.c._selectionTool.jobs;
  const begin = () => {
    ready = false;
    jobs.start({
      begin: () => ({ steps: (function* () { while (!ready) yield; })() }),
      done: () => s.select(40, 20, 30, 30),
    });
  };
  return {
    ...s, jobs, begin,
    finish: async () => {
      ready = true;
      await jobs.settled();
    },
    undo: () => s.canvas.undo(),
    can: () => { const heard = vi.fn(); s.canvas.addEventListener('history-change', heard, { once: true }); s.c._notifyHistory(); return [heard.mock.calls[0][0].detail.canUndo, heard.mock.calls[0][0].detail.canRedo]; },
  };
}

describe('a press while a selection is worked out', () => {
  it('waits and then lands inside as if it came after', async () => {
    const paint = async (wait: boolean) => {
      const s = await setup({ tool: 'rectangle' });
      s.app._state = { ...s.app._state, useFill: true, fillColor: '#ff0000' };
      s.begin();
      if (!wait) await s.finish();
      s.drag(20, 25, 40, 10);
      if (wait) {
        expect(s.types()).toEqual([]);
        expect(s.c._toolCursor()).toBe('progress');
        await s.finish();
      }
      expect(s.types()).toEqual(['selection', 'patch']);
      expect([s.at(30, 30), s.at(45, 30)]).toEqual([[0, 0, 0, 0], [255, 0, 0, 255]]);
      expect(s.c._toolCursor()).toBe('crosshair');
      return s.pixels();
    };
    expect(await paint(true)).toBe(await paint(false));
  });

  it('is a whole stroke, which goes on under the pen that is still down when it is there', async () => {
    const s = await setup({ tool: 'pencil' });
    const drawn = vi.spyOn(s.c._engine, 'stroke');
    s.begin();
    s.send('Down', 42, 30);
    s.send('Move', 50, 30);
    s.send('Move', 52, 32);
    expect(drawn).not.toHaveBeenCalled();
    await s.finish();
    expect(s.c._drawing).toBe(true);
    s.send('Move', 60, 30);
    s.send('Up', 60, 30);
    expect(drawn.mock.calls.map(([x, y]) => [x, y])).toEqual([[42, 30], [50, 30], [52, 32], [60, 30]]);
    // At the pace it was drawn at.
    const times = drawn.mock.calls.map(call => call[4] as number);
    expect(times.slice(1).map((t, i) => t - times[i])).toEqual([10, 10, 10]);
    expect(s.c._drawing).toBe(false);
  });

  it('of an airbrush builds up for as long as it was held', async () => {
    const s = await setup({ tool: 'pencil' });
    s.app._state = { ...s.app._state, brush: { ...s.app._state.brush, airbrush: true, flow: 0.1 } };
    const ticked = vi.spyOn(s.c._engine, 'tick');
    s.begin();
    s.send('Down', 42, 30);
    s.advance(500);
    s.send('Up', 42, 30);
    await s.finish();
    expect(ticked.mock.calls.length).toBeGreaterThan(25);
    expect(s.c._drawing).toBe(false);
  });

  it('is done where the drawing was under it, though the view has moved since, and with the tool and colour it had', async () => {
    const s = await setup({ tool: 'rectangle' });
    s.app._state = { ...s.app._state, useFill: true, fillColor: '#ff0000' };
    s.begin();
    s.drag(42, 25, 10, 10);
    s.c._panX += 100;
    s.c._zoom = 2;
    s.tool('eraser');
    s.app._state = { ...s.app._state, fillColor: '#0000ff' };
    await s.finish();
    expect([s.at(47, 30), s.at(60, 30)]).toEqual([[255, 0, 0, 255], [0, 0, 0, 0]]);
    expect([s.c._panX, s.c._zoom]).toEqual([140, 2]);
    expect(s.c._ctx.value.state).toMatchObject({ activeTool: 'eraser', fillColor: '#0000ff' });
  });

  it('with the select tool lifts what it is on by then', async () => {
    const s = await setup();
    s.fill(45, 25, 10, 10, RED);
    s.begin();
    s.drag(50, 30, 20, 10);
    expect(s.box()).toBeNull();
    await s.finish();
    expect(s.box()).toEqual([60, 30, 30, 30, 0]);
  });

  it('is dropped by a second finger, by Undo, which calls all of it off, and where the document has another size', async () => {
    const s = await setup({ tool: 'pencil' });
    s.begin();
    s.send('Down', 45, 30, { type: 'touch' });
    s.send('Move', 50, 30, { type: 'touch' });
    s.send('Down', 60, 60, { type: 'touch', id: 2 });
    s.send('Up', 60, 60, { type: 'touch', id: 2 });
    s.send('Up', 50, 30, { type: 'touch' });
    await s.finish();
    expect(s.types()).toEqual(['selection']);

    s.begin();
    s.drag(45, 30, 10, 0);
    s.undo();
    expect(s.jobs.running).toBe(false);
    expect(s.types()).toEqual(['selection']);
    expect(s.canvas.getHistoryIndex()).toBe(0);

    s.begin();
    s.drag(45, 30, 10, 0);
    s.c.setHistory([], -1);
    expect(s.jobs.running).toBe(false);
    expect(s.types()).toEqual([]);
  });

  it('with the hand, the eyedropper or a crop doesn\'t wait', async () => {
    for (const tool of ['hand', 'crop', 'eyedropper'] as const) {
      const s = await setup({ tool });
      s.begin();
      s.drag(10, 10, 20, 20);
      expect(s.jobs.busy).toBe(false);
      if (tool === 'hand') expect([s.c._panX, s.c._panY]).toEqual([120, 100]);
      if (tool === 'crop') expect(s.c._cropRect).toEqual({ x: 10, y: 10, w: 20, h: 20 });
      s.canvas.cancelCrop();
      await s.finish();
      expect(s.bounds()).toEqual([40, 20, 30, 30]);
    }
  });

  it('ends the text box it opened if another tool has been chosen since', async () => {
    const s = await setup({ tool: 'text' });
    s.begin();
    s.click(45, 25);
    expect(s.c._textEditing).toBe(false);
    s.tool('pencil');
    await s.finish();
    expect(s.c._textEditing).toBe(false);
    s.tool('text');
    s.begin();
    s.click(45, 25);
    await s.finish();
    expect(s.c._textEditing).toBe(true);
  });
});

describe('a command while a selection is worked out', () => {
  it('waits, and those that follow it come in order', async () => {
    const s = await setup();
    s.fill(0, 0, W, H, RED);
    s.begin();
    s.key('Delete');
    s.key('I', { shiftKey: true });
    s.key('Delete');
    expect(s.types()).toEqual(['patch']);
    await s.finish();
    expect(s.types()).toEqual(['patch', 'selection', 'patch', 'selection', 'patch']);
    expect(s.pixels()).toBe(new Array(W * H * 4).fill(0).join());
  });

  it('nudges, copies and pastes what is selected by then', async () => {
    const s = await setup();
    s.fill(45, 25, 10, 10, RED);
    s.begin();
    s.key('ArrowRight', { shiftKey: true });
    s.key('ArrowDown');
    await s.finish();
    expect(s.box()).toEqual([50, 21, 30, 30, 0]);
    s.key('Escape');
    s.begin();
    s.key('c', { ctrlKey: true });
    s.canvas.pasteSelection();
    expect(s.box()).toBeNull();
    await s.finish();
    expect(s.box()).toEqual([40, 20, 30, 30, 0]);
  });

  it('is the whole image\'s too, and Clear, and a crop\'s Apply', async () => {
    const s = await setup();
    s.begin();
    s.app._buildContextValue().imageCommand('rotate-right');
    expect(s.app._state.documentWidth).toBe(W);
    await s.finish();
    expect(s.app._state.documentWidth).toBe(H);
    expect(s.bounds()).toEqual([H - 50, 40, 30, 30]);

    const t = await setup();
    t.fill(0, 0, W, H, RED);
    t.begin();
    t.app._buildContextValue().clearCanvas();
    expect(t.at(50, 30)).toEqual(RED);
    await t.finish();
    expect([t.at(50, 30), t.at(5, 5)]).toEqual([[0, 0, 0, 0], RED]);

    const u = await setup({ tool: 'crop' });
    u.begin();
    u.drag(30, 10, 60, 60);
    u.canvas.commitCrop();
    expect(u.app._state.documentWidth).toBe(W);
    await u.finish();
    expect(u.app._state.documentWidth).toBe(60);
    expect(u.bounds()).toEqual([10, 10, 30, 30]);
  });

  it('that opens a size dialog drops what waited behind it', async () => {
    const s = await setup();
    s.fill(0, 0, W, H, RED);
    const shown = vi.fn();
    s.app._showSizeDialog = shown;
    s.begin();
    s.app._buildContextValue().imageCommand('image-size');
    s.key('Delete');
    await s.finish();
    expect(s.types()).toEqual(['patch', 'selection']);
  });
});

describe('a selection being worked out', () => {
  it('is called off by Undo and by Escape, which then do nothing else', async () => {
    const s = await setup();
    s.fill(0, 0, 5, 5, RED);
    s.select(1, 1, 5, 5);
    s.undo();
    expect(s.can()).toEqual([true, true]);
    for (const end of [() => s.undo(), () => s.key('z', { ctrlKey: true }), () => s.key('Escape')]) {
      s.begin();
      s.key('Delete');
      expect(s.can()).toEqual([true, false]);
      s.canvas.redo();
      expect(s.jobs.running).toBe(true);
      end();
      expect(s.jobs.running).toBe(false);
      expect(s.can()).toEqual([true, true]);
      expect([s.canvas.getHistoryIndex(), s.steps(), s.bounds()]).toEqual([0, 2, null]);
    }
  });

  it('goes on through a change of tool, colour and layer, and through a save, which stores what is selected so far', async () => {
    const s = await setup({ layers: 2 });
    s.select(1, 1, 5, 5);
    s.begin();
    s.tool('pencil');
    s.app._buildContextValue().setActiveLayer('l2');
    s.app._buildContextValue().setStrokeColor('#123456');
    await s.save();
    expect(s.jobs.running).toBe(true);
    expect((await s.reload()).canvas.selection!.bounds).toEqual({ x: 1, y: 1, w: 5, h: 5 });
    await s.finish();
    expect(s.app._dirty).toBe(true);
    await s.save();
    expect((await s.reload()).canvas.selection!.bounds).toEqual({ x: 40, y: 20, w: 30, h: 30 });
  });

  it('is waited for before the project is left, with what was asked for after it', async () => {
    const s = await setup();
    s.fill(0, 0, W, H, RED);
    s.begin();
    s.key('Delete');
    let left = false;
    const leaving = s.app._beginSwitch().then(() => { left = true; });
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(left).toBe(false);
    await s.finish();
    await leaving;
    expect(s.types()).toEqual(['patch', 'selection', 'patch']);
  });

  it('keeps an update from reloading the page, and is dropped as Child Mode begins', async () => {
    const s = await setup();
    s.begin();
    expect(s.canvas.hasInteractionInProgress()).toBe(true);
    const before = s.app._state;
    s.app._state = { ...before, childMode: true };
    s.c.willUpdate(new Map());
    expect(s.jobs.running).toBe(false);
    expect(s.canvas.hasInteractionInProgress()).toBe(false);
  });
});

describe("a layer's pixels", () => {
  it('are selected by key or for any layer, which stays as active as it was, and make one step', async () => {
    const s = await selectionEditor({ layers: 2 });
    s.fill(10, 10, 20, 10, RED);
    s.key('A', { ctrlKey: true, shiftKey: true });
    await s.c._selectionTool.jobs.settled();
    expect(s.bounds()).toEqual([10, 10, 20, 10]);
    // As opaque as they are.
    expect(s.canvas.selection!.at(12, 12)).toBe(200);
    expect(s.types()).toEqual(['patch', 'selection']);

    s.app._buildContextValue().selectLayerPixels('l2', 'new');
    await s.c._selectionTool.jobs.settled();
    expect(s.message()).toBe('This layer is empty');
    s.app._state = { ...s.app._state, activeLayerId: 'l2', layers: s.app._state.layers.map((l: any) => ({ ...l, visible: false })) };
    s.select(0, 0, 15, 15);
    s.app._buildContextValue().selectLayerPixels('l1', 'subtract');
    await s.c._selectionTool.jobs.settled();
    expect(s.canvas.selection!.at(12, 12)).toBe(55);
    expect(s.app._state.activeLayerId).toBe('l2');
  });

  it('are none of Child Mode\'s, nor of a project that can\'t be changed', async () => {
    const s = await selectionEditor();
    s.fill(10, 10, 20, 10, RED);
    s.app._state = { ...s.app._state, childMode: true };
    s.key('A', { ctrlKey: true, shiftKey: true });
    s.app._buildContextValue().selectLayerPixels('l1', 'new');
    s.app._state = { ...s.app._state, childMode: false };
    s.app._readOnly = true;
    s.app._buildContextValue().selectLayerPixels('l1', 'new');
    await s.c._selectionTool.jobs.settled();
    expect(s.canvas.selection).toBeNull();
  });
});

describe('the wand in the editor', () => {
  const wand = async (options: Parameters<typeof selectionEditor>[0] = {}) => {
    const s = await selectionEditor(options);
    s.app._buildContextValue().setSelectOptions({ shape: 'wand', smooth: false });
    s.fill(10, 10, 20, 10, RED);
    return { ...s, pick: async (x: number, y: number, held = {}) => { s.click(x, y, held); await s.c._selectionTool.jobs.settled(); } };
  };

  it('selects by the active layer, or by all that shows as it shows', async () => {
    const s = await wand({ layers: 2 });
    await s.pick(15, 15);
    expect(s.bounds()).toEqual([10, 10, 20, 10]);
    s.app._buildContextValue().setActiveLayer('l2');
    await s.pick(15, 15);
    expect(s.canvas.selection!.everything).toBe(true);
    s.app._buildContextValue().setSelectOptions({ allLayers: true });
    await s.pick(15, 15);
    expect(s.bounds()).toEqual([10, 10, 20, 10]);
    s.app._state = { ...s.app._state, layers: s.app._state.layers.map((l: any) => ({ ...l, visible: l.id !== 'l1' })) };
    await s.pick(15, 15);
    expect(s.canvas.selection!.everything).toBe(true);
  });

  it('starts over when the layer it reads has changed meanwhile', async () => {
    let clock = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => (clock += 10));
    const s = await wand({ layers: 2 });
    s.click(100, 80);
    expect(s.c._selectionTool.jobs.running).toBe(true);
    // Undo would call it off; this takes the red away behind its back.
    s.layer().canvas.getContext('2d')!.clearRect(0, 0, W, H);
    s.c._layerRevisions.set('l1', 99);
    await s.c._selectionTool.jobs.settled();
    expect(s.canvas.selection!.everything).toBe(true);
  });

  it('means nothing by the second click of a double-click on a float\'s ✓, and starts no polygon', async () => {
    for (const shape of ['wand', 'polygon'] as const) {
      const s = await selectionEditor();
      s.fill(20, 20, 30, 30, RED);
      s.select(20, 20, 30, 30);
      s.canvas.enterTransformMode();
      s.app._buildContextValue().setSelectOptions({ shape });
      const check = s.c._transformManager.getButtons().commitCenter;
      s.click(check.x, check.y);
      expect(s.canvas.isTransformActive()).toBe(false);
      const steps = s.steps();
      s.click(check.x, check.y);
      await s.c._selectionTool.jobs.settled();
      expect([s.c._selectionTool.corners, s.steps(), s.bounds()]).toEqual([0, steps, [20, 20, 30, 30]]);
      s.advance(1000);
      s.click(check.x, check.y);
      await s.c._selectionTool.jobs.settled();
      if (shape === 'polygon') expect(s.c._selectionTool.corners).toBe(1);
      else expect(s.bounds()).not.toEqual([20, 20, 30, 30]);
    }
  });
});
