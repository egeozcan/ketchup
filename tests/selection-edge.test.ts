import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SelectionCommand } from '../src/components/selection-commands.ts';
import { installStreams } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { H, W, selectionEditor } from './selection-editor.ts';

// Grow, Shrink and Soften in the real app and canvas: what they do, what
// happens while one takes its time, and the shading that shows what it did.
// (What the operations make of a mask is in mask-ops.test.ts, and what waits
// for any selection being worked out in selection-waiting.test.ts.)

const RED = [200, 10, 20, 200], TOUCH = { type: 'touch' };

beforeEach(() => {
  installStreams();
  installPixelCanvas();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** An editor with the box (40, 30, 30, 20) selected and an amount of 5. */
async function setup({ slow = false, ...options }: { slow?: boolean } & Parameters<typeof selectionEditor>[0] = {}) {
  const s = await selectionEditor(options);
  s.app._state = { ...s.app._state, selectOptions: { ...s.app._state.selectOptions, amount: 5 } };
  s.select(40, 30, 30, 20);
  const ctx = () => s.app._buildContextValue(), { jobs } = s.c._selectionTool;
  if (slow) {
    // Every look at the clock takes longer than a slice: one step at a time.
    let clock = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => (clock += 10));
  }
  const run = (command: SelectionCommand, options = {}) => {
    ctx().setSelectOptions(options);
    ctx().selectionCommand(command);
  };
  return {
    ...s, ctx, jobs, run,
    settled: () => jobs.settled() as Promise<void>,
    async done(...command: Parameters<typeof run>) {
      run(...command);
      await jobs.settled();
    },
    /** Has the job stand still until what this gives is called. */
    hold() {
      const advance = vi.spyOn(jobs, '_advance').mockImplementation(() => {});
      return () => {
        advance.mockRestore();
        jobs._advance();
      };
    },
    shaded: () => s.c._shadesSelection as boolean,
    coverage: (x: number, y: number) => s.canvas.selection!.at(x, y),
  };
}

describe('changing the edge', () => {
  it('moves it out, in, or blurs it, by the amount, as one step each', async () => {
    const s = await setup();
    await s.done('grow');
    expect(s.bounds()).toEqual([35, 25, 40, 30]);
    await s.done('shrink', { amount: 8 });
    expect(s.bounds()).toEqual([43, 33, 24, 14]);
    await s.done('soften', { amount: 4 });
    expect(s.bounds()!.slice(0, 2).every((v, i) => v > [43, 33][i] - 6 && v < [43, 33][i])).toBe(true);
    expect(s.coverage(42, 40)).toBeGreaterThan(64);
    expect(s.coverage(43, 40)).toBeLessThan(192);
    expect(s.coverage(55, 40)).toBe(255);
    expect(s.types()).toEqual(['selection', 'selection', 'selection', 'selection']);
    for (const box of [[43, 33, 24, 14], [35, 25, 40, 30], [40, 30, 30, 20]]) {
      s.canvas.undo();
      expect(s.bounds()).toEqual(box);
    }
    s.canvas.redo();
    expect(s.bounds()).toEqual([35, 25, 40, 30]);
  });

  it('puts what is under way down first, and leaves nothing selected where nothing is left', async () => {
    const s = await setup();
    s.fill(40, 30, 30, 20, RED);
    s.canvas.nudgeSelection(10, 0);
    await s.done('grow');
    expect(s.canvas.isTransformActive()).toBe(false);
    expect(s.bounds()).toEqual([45, 25, 40, 30]);
    expect([s.at(41, 40), s.at(75, 40)]).toEqual([[0, 0, 0, 0], RED]);
    await s.done('shrink', { amount: 40 });
    expect(s.bounds()).toBeNull();
    expect(s.message()).toBe('Nothing is selected any more');
    expect(s.ctx().canReselect).toBe(true);
    // With nothing selected they are no commands.
    const steps = s.steps();
    for (const command of ['grow', 'shrink', 'soften'] as const) await s.done(command);
    expect(s.steps()).toBe(steps);
    await s.done('reselect');
    expect(s.bounds()).toEqual([45, 25, 40, 30]);
    expect(s.ctx().canReselect).toBe(false);
  });

  it('takes a selection that reaches the page\'s edge to go on beyond it, unless told otherwise or everything is selected', async () => {
    const s = await setup();
    const sky = async (command: SelectionCommand, options = {}) => {
      s.select(0, 0, W, 40);
      await s.done(command, options);
      return s.bounds();
    };
    expect(await sky('shrink')).toEqual([0, 0, W, 35]);
    await sky('soften');
    expect([s.coverage(0, 0), s.coverage(W - 1, 10), s.coverage(0, 40)]).toEqual([255, 255, s.coverage(60, 40)]);
    expect(await sky('grow')).toEqual([0, 0, W, 45]);
    expect(await sky('shrink', { atPageEdge: true })).toEqual([5, 5, W - 10, 30]);
    await sky('soften');
    expect(s.coverage(0, 20)).toBeLessThan(192);
    expect(await sky('grow')).toEqual([0, 0, W, 45]);

    // With everything selected it is the only edge there is, whatever the option says: a frame.
    await s.done('all', { atPageEdge: false });
    const steps = s.steps();
    s.run('grow');
    expect([s.steps(), s.jobs.running]).toEqual([steps, false]);
    await s.done('shrink', { amount: 10 });
    expect(s.bounds()).toEqual([10, 10, W - 20, H - 20]);
    await s.done('invert');
    await s.done('fill');
    expect([s.at(3, 3)[3], s.at(60, 45)[3]]).toEqual([255, 0]);
    await s.done('all');
    await s.done('soften', { amount: 20 });
    expect(s.coverage(0, 45)).toBeLessThan(192);
    expect(s.coverage(60, 45)).toBe(255);
  });

  it('is none of Child Mode\'s, nor of a project that can\'t be changed', async () => {
    const s = await setup();
    s.app._state = { ...s.app._state, childMode: true };
    s.run('grow');
    s.run('move-outline');
    s.app._state = { ...s.app._state, childMode: false };
    s.app._readOnly = true;
    s.run('grow');
    expect([s.steps(), s.bounds(), s.c._selectionTool.moving]).toEqual([1, [40, 30, 30, 20], false]);
  });
});

it('Soften is told though its box stays the same, and so is another one like it', async () => {
  const s = await setup();
  s.run('all');
  s.ctx().setSelectOptions({ atPageEdge: true });
  const told: string[] = [];
  for (let i = 0; i < 3; i++) {
    s.run('soften');
    await s.settled();
    told.push(s.status());
  }
  expect(s.bounds()).toEqual([0, 0, W, H]);
  expect(told.map(text => text.trim())).toEqual(Array(3).fill('Edge softened. Selected 120 by 90 pixels'));
  // A screen reader says nothing of the same text twice.
  expect(told.every((text, i) => text !== told[i - 1])).toBe(true);
});

describe('while the edge is being worked out', () => {
  it('Undo, Escape and Cancel call it off, and touch no older step', async () => {
    const s = await setup({ slow: true });
    for (const end of [() => s.canvas.undo(), () => s.key('Escape'), () => s.chip().press('Cancel')]) {
      s.run('grow');
      s.key('Delete');
      expect([s.jobs.running, s.ctx().canUndo, s.ctx().canRedo]).toEqual([true, true, false]);
      end();
      await s.settled();
      expect([s.jobs.running, s.steps(), s.canvas.getHistoryIndex(), s.bounds()]).toEqual([false, 1, 0, [40, 30, 30, 20]]);
    }
  });

  it('it says so once that shows, on the chip, to a screen reader and in the context, until it is there', async () => {
    const s = await setup({ slow: true });
    s.run('grow');
    expect([s.ctx().selectionBusy, s.chip().says, s.status()]).toEqual([false, 'Selection', 'Selected 30 by 20 pixels']);
    // Something waits for it.
    s.run('soften');
    expect([s.ctx().selectionBusy, s.chip().says, s.chip().buttons, s.status()]).toEqual([true, 'Working\u2026', ['Cancel'], 'Working\u2026']);
    await s.settled();
    await s.settled();
    expect([s.ctx().selectionBusy, s.chip().says, s.steps()]).toEqual([false, 'Selection', 3]);
    expect(s.status()).toMatch(/^Edge softened\. Selected 5\d by 4\d pixels$/);
    s.run('grow');
    s.key('Delete');
    s.key('Escape');
    expect([s.ctx().selectionBusy, s.status()]).toEqual([false, '']);
    // With nothing selected yet, the chip is there for it alone.
    s.run('deselect');
    s.run('layer-pixels');
    expect(s.c._chipShown).toBe(false);
    s.run('all');
    expect([s.c._chipShown, s.chip().says]).toEqual([true, 'Working\u2026']);
    await s.settled();
  });

  it('it goes on through a pan, a pinch, a change of tool and a save, which stores what was selected before', async () => {
    const s = await setup({ slow: true });
    s.run('grow');
    s.tool('hand');
    s.drag(10, 10, 20, 5);
    s.send('Down', 20, 50, TOUCH);
    s.send('Down', 70, 60, { ...TOUCH, id: 2 });
    s.send('Move', 90, 70, { ...TOUCH, id: 2 });
    s.send('Up', 90, 70, { ...TOUCH, id: 2 });
    s.send('Up', 20, 50, TOUCH);
    expect(s.c._zoom).not.toBe(4);
    s.tool('pencil');
    // A page going away saves just so.
    const goOn = s.hold();
    await s.save();
    expect(s.jobs.running).toBe(true);
    expect((await s.reload()).canvas.selection!.bounds).toEqual({ x: 40, y: 30, w: 30, h: 20 });
    goOn();
    await s.settled();
    expect(s.bounds()).toEqual([35, 25, 40, 30]);
  });

  it('a shape and a tap wait and land once, under the new outline; a second finger drops them', async () => {
    const s = await setup({ slow: true });
    s.app._state = { ...s.app._state, useFill: true, fillColor: '#ff0000', strokeColor: '#ff0000' };
    s.run('shrink');
    s.tool('rectangle');
    s.drag(20, 20, 80, 50);
    s.tool('fill');
    s.click(55, 40);
    expect(s.types()).toEqual(['selection']);
    await s.settled();
    // (The tap filled what the shape had filled with the same colour.)
    expect(s.types()).toEqual(['selection', 'selection', 'patch']);
    expect([s.at(42, 40)[3], s.at(46, 40), s.at(67, 40)[3]]).toEqual([0, [255, 0, 0, 255], 0]);

    s.app._state = { ...s.app._state, strokeColor: '#0000ff' };
    s.run('shrink', { amount: 3 });
    s.click(55, 40, TOUCH);
    await s.settled();
    expect(s.types().slice(3)).toEqual(['selection', 'patch']);
    expect([s.at(46, 40), s.at(49, 40)]).toEqual([[255, 0, 0, 255], [0, 0, 255, 255]]);

    s.run('grow');
    s.send('Down', 55, 40, TOUCH);
    s.send('Down', 80, 60, { ...TOUCH, id: 2 });
    s.send('Up', 80, 60, { ...TOUCH, id: 2 });
    s.send('Up', 55, 40, TOUCH);
    await s.settled();
    expect(s.types().slice(5)).toEqual(['selection']);
  });

  it('Delete and Rotate wait, and Resize image opens its dialog when it ends', async () => {
    const s = await setup({ slow: true });
    s.fill(0, 0, W, H, RED);
    const show = vi.fn();
    Object.defineProperty(s.app, '_resizeImageDialog', { value: { show } });
    s.run('shrink');
    s.key('Delete');
    s.ctx().imageCommand('rotate-right');
    s.ctx().imageCommand('resize-image');
    expect([s.steps(), show.mock.calls.length]).toEqual([2, 0]);
    await s.settled();
    expect(s.types()).toEqual(['selection', 'patch', 'selection', 'patch', 'crop']);
    expect(s.bounds()).toEqual([H - 45, 45, 10, 20]);
    expect([s.at(H - 40, 50)[3], s.at(H - 40, 42)]).toEqual([0, RED]);
    // What it answers is done at once.
    const [info, apply] = show.mock.calls[0];
    expect(info).toEqual({ width: H, height: W, layers: 1 });
    expect(apply({ width: H * 2, height: W * 2, smooth: false })).toBeNull();
    expect([s.app._state.documentWidth, s.bounds()]).toEqual([H * 2, [(H - 45) * 2, 90, 20, 40]]);
  });

  it('leaving the project waits for it and stores it', async () => {
    const s = await setup({ slow: true });
    s.run('grow');
    await s.app._beginSwitch();
    await s.save();
    expect((await s.reload()).canvas.selection!.bounds).toEqual({ x: 35, y: 25, w: 40, h: 30 });
  });
});

describe('what isn\'t selected', () => {
  const ends: [string, (s: Awaited<ReturnType<typeof setup>>) => unknown][] = [
    ['a press', s => s.click(45, 35)],
    ['another tool', s => s.tool('pencil')],
    ['the panel closing', s => s.ctx().endShading()],
    ['a command', s => s.run('copy')],
    ['Move outline', s => s.run('move-outline')],
    ['a paste', s => s.run('paste')],
    ['a selection made anew', s => s.run('all')],
    ['the project being taken over', s => {
      s.app._readOnly = true;
      s.app._state = { ...s.app._state };
      s.c.willUpdate(new Map());
    }],
    ['Child Mode', s => s.ctx().setChildMode(true)],
    ['another document', s => s.c.setHistory([], -1)],
  ];
  it.each(ends)('is shaded from a change of the edge until %s, but through Invert, Undo and another amount', async (_, end) => {
    const s = await setup();
    expect(s.shaded()).toBe(false);
    await s.done('soften');
    expect(s.shaded()).toBe(true);
    s.run('invert');
    s.canvas.undo();
    s.ctx().setSelectOptions({ amount: 6 });
    expect(s.shaded()).toBe(true);
    end(s);
    expect(s.shaded()).toBe(false);
  });

  it('stays unshaded if the panel was closed before the change was there', async () => {
    const s = await setup({ slow: true });
    s.run('grow');
    s.run('soften');
    expect(s.shaded()).toBe(true);
    s.ctx().endShading();
    await s.settled();
    await s.settled();
    expect([s.steps(), s.shaded()]).toEqual([3, false]);
  });
});
