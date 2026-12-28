import { describe, expect, it, vi } from 'vitest';
import { LIQUIFY_WAYS } from '../src/engine/liquify.ts';
import { DEFAULT_LIQUIFY, type LiquifySettings } from '../src/tools/liquify-settings.ts';
import { placed, toView } from '../src/utils/view.ts';
import { differ, framesDue, installLiquify, liquifyEditor, machine, paint, WAY, type LiquifyEditor, type Point } from './liquify-editor.ts';
import { failCanvas } from './pixel-canvas.ts';
import { drawing, H, picture, W } from './stack-editor.ts';
import { offBy, recordedEditor, settled } from './time-lapse-editor.ts';

// The Liquify tool in the real app and canvas: what a press does, and what is
// open between one and the next.

installLiquify();

/** The drawing after `work` in an editor of its own. */
async function bent(work: (s: LiquifyEditor) => void, ...args: Parameters<typeof liquifyEditor>) {
  const s = await liquifyEditor(...args);
  work(s);
  return drawing(s);
}

describe('a press with the Liquify tool', () => {
  it('is on the layer once it is let go of, and no step before Done', async () => {
    const s = await liquifyEditor(), before = drawing(s), pixels = s.dataOf('a');
    s.press(WAY);
    paint();
    expect(differ(s.dataOf('a'), pixels)).toBe(0);
    s.send('Up', ...WAY.at(-1)!);
    expect(differ(s.dataOf('a'), pixels)).toBeGreaterThan(500);
    expect([s.types(), s.canvas.openStep!.type, s.open()]).toEqual([[], 'patch', [true, true, false]]);
    const after = drawing(s), held = s.canvas.openStep;
    s.keep();
    // The very step it was all along.
    expect(s.canvas.getHistory()).toEqual([held]);
    expect(s.canvas.getHistory()[0]).toBe(held);
    expect(s.open()).toEqual([false, true, false]);
    expect(drawing(s)).toEqual(after);
    s.canvas.undo();
    expect(drawing(s)).toEqual(before);
    s.canvas.redo();
    expect(drawing(s)).toEqual(after);
  });

  it.each(['normal', 'multiply'])('shows until its release what it then puts down, to the byte, in %s', async mode => {
    for (const { angle = 0, mirrored = false, zoom = 1, limited = false, locked = false } of [{}, { angle: 90 }, { mirrored: true }, { angle: 17, zoom: 1.2 }, { limited: true }, { locked: true }]) {
      const s = await liquifyEditor('a b c', { active: 'b', change: { b: { blendMode: mode as never, opacity: 0.7, alphaLocked: locked } } }), what = JSON.stringify({ mode, angle, mirrored, limited, locked });
      s.set({ activeLayerId: 'b' });
      s.fill(56, 24, 16, 20, [230, 220, 30, 255]);
      s.c._view = placed({ zoom, panX: 0, panY: 0, angle, mirrored }, { x: W / 2, y: H / 2 }, { x: W / 2, y: H / 2 });
      if (limited) s.select(55, 20, 30, 40);
      const steps = s.steps(), states = [s.shown()];
      // A second press goes on from the first, whose pixels are on the layer by then.
      for (const way of [[[60, 30], [78, 34], [86, 30], [70, 48]], [[70, 44], [52, 30]]] as Point[][]) {
        s.press(way.map(([x, y]): Point => { const at = toView(s.c._view, { x, y }); return [at.x, at.y]; }));
        paint();
        const inParts = s.c.mainCanvas.getContext('2d')!.getImageData(0, 0, s.c.mainCanvas.width, s.c.mainCanvas.height).data.slice(), during = s.shown();
        expect(differ(during, states.at(-1)!), what).toBeGreaterThan(20);
        expect(differ(inParts, during), what).toBe(0);
        const at = toView(s.c._view, { x: way.at(-1)![0], y: way.at(-1)![1] });
        s.send('Up', at.x, at.y);
        expect(differ(s.shown(), during), what).toBe(0);
        states.push(during);
      }
      for (const at of [1, 0]) {
        s.canvas.undo();
        expect(differ(s.shown(), states[at]), what).toBe(0);
      }
      expect(s.steps(), what).toBe(steps);
    }
  });

  it.each(LIQUIFY_WAYS.filter(way => way !== 'restore'))('bends for longer the longer it is held: %s', async way => {
    const s = await liquifyEditor('a', { liquify: { way } }), before = s.dataOf('a');
    if (way === 'push') {
      s.hold([20, 20], 200);
      // It is the pointer's way that does it.
      expect([differ(s.dataOf('a'), before), s.message(), s.open()[0]]).toEqual([0, null, false]);
      return;
    }
    s.hold([12, 12], 100);
    const short = s.dataOf('a');
    expect(differ(short, before)).toBeGreaterThan(20);
    s.canvas.undo();
    expect(differ(s.dataOf('a'), before)).toBe(0);
    s.press([[12, 12]]);
    s.wait(100);
    // Frames come by themselves for as long as it is held.
    expect(framesDue()).toBeGreaterThan(0);
    s.wait(300);
    s.send('Up', 12, 12);
    expect(framesDue()).toBe(0);
    expect(differ(s.dataOf('a'), short)).toBeGreaterThan(20);
  });

  it('straightens again what is rubbed over with Restore', async () => {
    const s = await liquifyEditor(), before = s.dataOf('a');
    s.bend([[25, 25], [40, 30]]);
    const pushed = differ(s.dataOf('a'), before);
    s.way('restore');
    s.hold([30, 27], 150);
    expect(differ(s.dataOf('a'), before)).toBeGreaterThan(0);
    s.set({ liquify: { ...s.app._state.liquify, size: 200, strength: 100 } });
    s.hold([30, 27], 6000);
    expect(pushed).toBeGreaterThan(50);
    // It is the very drawing, and so there is nothing to keep.
    expect([differ(s.dataOf('a'), before), s.canvas.openStep]).toEqual([0, null]);
    s.keep();
    expect(s.steps()).toBe(0);
  });

  it('does the opposite with Alt, and picks no colour by it', async () => {
    for (const [way, opposite] of [['twirl-right', 'twirl-left'], ['bloat', 'pinch'], ['push', 'push']] as const) {
      const work = (alt: boolean) => bent(s => {
        s.press([[18, 16], [22, 20]], { altKey: alt });
        s.wait(200);
        // (What it does was settled as it began.)
        s.send('Up', 22, 20);
        expect(s.app._state.strokeColor).toBe('#000000');
      }, 'a', { liquify: { way: alt ? way : opposite } });
      expect(await work(true)).toEqual(await work(false));
    }
  });

  it('turns as its button shows it in a mirrored view, too', async () => {
    const hold = (way: LiquifySettings['way'], mirrored: boolean, altKey = false) => bent(s => {
      const middle = { x: W / 2, y: H / 2 }, view = placed({ zoom: 1, panX: 0, panY: 0, angle: 0, mirrored }, middle, middle), at = toView(view, { x: 20, y: 18 });
      s.c._view = view;
      s.press([[at.x, at.y]], { altKey });
      s.wait(200);
      // (Settled as it began.)
      s.c._view = { ...view, mirrored: false };
      s.wait(200);
      s.c._view = view;
      s.send('Up', at.x, at.y);
    }, 'a', { liquify: { way } });
    const [right, left, pinch] = [await hold('twirl-right', false), await hold('twirl-left', false), await hold('pinch', false)];
    expect(right).not.toEqual(left);
    expect(await hold('twirl-right', true)).toEqual(left);
    expect(await hold('twirl-left', true)).toEqual(right);
    expect(await hold('twirl-right', true, true)).toEqual(right);
    expect(await hold('pinch', true)).toEqual(pinch);
  });

  it('is the same however many frames it takes, and is laid to its end under a sign', async () => {
    const all = await bent(s => s.bend());
    machine.cost = 4;
    const s = await liquifyEditor(), before = drawing(s);
    s.bend();
    expect(s.canvas.laysOn).toBe(true);
    expect([s.canvas.paintPending, s.canvas.isSettled, s.app.modified]).toEqual([true, false, true]);
    expect(drawing(s)).toEqual(before);
    expect(s.goOn()).toBeGreaterThan(2);
    expect(drawing(s)).toEqual(all);
    expect(s.canvas.openStep).not.toBeNull();
  });

  it('has one that is made meanwhile go on from it, with the settings it was made with', async () => {
    const second: Point[] = [[70, 20], [50, 30], [30, 55]], two = (s: LiquifyEditor) => {
      s.bend();
      s.way('twirl-left');
      s.press([[40, 30]]);
      s.wait(64);
      s.send('Up', 40, 30);
      s.way('push');
      s.set({ liquify: { ...s.app._state.liquify, size: 20 } });
      s.bend(second);
      s.set({ liquify: { ...s.app._state.liquify, size: 90 } });
    };
    const s = await liquifyEditor();
    machine.cost = 4;
    two(s);
    expect(s.canvas.openStep).toBeNull();
    machine.cost = 0;
    s.goOn();
    expect(s.c._openWork._steps._states).toHaveLength(4);
    // (Time passes in other steps when it is played back, so the twirl is only much the same.)
    const other = await liquifyEditor();
    two(other);
    expect(differ(s.dataOf('a'), other.dataOf('a')) / (W * H * 4)).toBeLessThan(0.2);
    expect(s.app._state.liquify).toEqual(other.app._state.liquify);
  });

  it('ends with those before it as one step where a brush was chosen while it was still being laid', async () => {
    const s = await liquifyEditor(), before = drawing(s);
    s.bend([[20, 40], [50, 44]]);
    const one = drawing(s);
    s.bend();
    const two = drawing(s);
    s.canvas.undo();
    machine.cost = 4;
    s.bend();
    s.key('b');
    expect([s.canvas.laysOn, s.app._state.activeTool, s.steps()]).toEqual([true, 'pencil', 0]);
    s.goOn();
    expect([drawing(s), s.steps(), s.open()]).toEqual([two, 1, [false, true, false]]);
    // Called off, it leaves those before it as that step.
    s.canvas.undo();
    s.tool('liquify');
    machine.cost = 0;
    s.bend([[20, 40], [50, 44]]);
    machine.cost = 4;
    s.bend();
    s.key('b');
    s.key('Escape');
    expect([s.canvas.laysOn, drawing(s), s.steps(), s.open()]).toEqual([false, one, 1, [false, true, false]]);
    s.canvas.undo();
    expect(drawing(s)).toEqual(before);
  });

  it('lands where it was made if the canvas has another place by the time it is its turn', async () => {
    const pressed = async (moved: boolean) => {
      const s = await liquifyEditor();
      machine.cost = 4;
      s.bend();
      expect(s.canvas.laysOn).toBe(true);
      s.bend([[20, 40], [50, 44]]);
      if (moved) {
        // The bar of another tool may take a row more or less.
        Object.defineProperty(s.c.mainCanvas, 'getBoundingClientRect', { value: () => ({ left: 0, top: 24, width: W, height: H }) });
        s.c._invalidateCanvasRect();
      }
      s.goOn();
      expect(s.c._pressesAfter).toEqual([]);
      machine.cost = 0;
      return [drawing(s), s.c._clientToView(30, 30)];
    };
    const [was, at] = await pressed(false), [is, now] = await pressed(true);
    expect(is).toEqual(was);
    // What comes next is where the canvas is by now.
    expect([at, now]).toEqual([{ x: 30, y: 30 }, { x: 30, y: 6 }]);
  });

  it.each([['Undo', { key: 'z', ctrlKey: true }], ['Escape', { key: 'Escape' }]])('alone is taken back by %s in the middle of it, or while it is still being laid', async (_, { key, ...held }) => {
    const s = await liquifyEditor();
    s.bend([[20, 40], [50, 44]]);
    s.canvas.undo();
    const before = drawing(s);
    s.press(WAY);
    paint();
    s.key(key, held);
    s.send('Up', 88, 60);
    expect(drawing(s)).toEqual(before);
    // What could be done again still can.
    expect(s.open()).toEqual([true, false, true]);
    machine.cost = 4;
    s.bend();
    expect(s.canvas.laysOn).toBe(true);
    s.key(key, held);
    expect([s.canvas.laysOn, s.open()]).toEqual([false, [true, false, true]]);
    expect(drawing(s)).toEqual(before);
    // A key that is held for it does no more than that.
    if (key === 'Escape') s.app._onKeyDown(new KeyboardEvent('keydown', { key, repeat: true, cancelable: true }));
    expect(s.open()).toEqual([true, false, true]);
  });

  it('is taken back by a pinch, and leaves nothing open if it was the first', async () => {
    const s = await liquifyEditor(), before = drawing(s), pinch = () => {
      s.press(WAY, { type: 'touch' });
      paint();
      s.send('Down', 60, 60, { id: 2, type: 'touch' });
      s.send('Move', 70, 70, { id: 2, type: 'touch' });
      s.send('Up', 88, 60, { type: 'touch' });
      s.send('Up', 70, 70, { id: 2, type: 'touch' });
    };
    pinch();
    expect([drawing(s), s.open(), s.canvas.hasInteractionInProgress()]).toEqual([before, [false, false, false], false]);
    s.bend([[20, 40], [50, 44]]);
    const after = drawing(s);
    pinch();
    expect([drawing(s), s.open()]).toEqual([after, [true, true, false]]);
  });

  it('stands still for time while another window has the keyboard, until the pointer moves again', async () => {
    const s = await liquifyEditor('a', { liquify: { way: 'bloat' } });
    s.press([[15, 15]]);
    s.wait(48);
    const field = () => s.c._openWork._press.bend.field.tiles.map((t: Float32Array | null) => t && [...t]).flat();
    s.c._onWindowBlur();
    const at = field();
    s.wait(200);
    expect(differ(field(), at)).toBe(0);
    s.send('Move', 15, 15);
    s.wait(48);
    expect(differ(field(), at)).toBeGreaterThan(0);
  });

  it('goes on bending where the canvas is drawn in between, as for another size', async () => {
    const s = await liquifyEditor('a', { liquify: { way: 'bloat' } });
    s.press([[15, 15]]);
    s.wait(48);
    const until = s.c._bentUntil;
    s.c._composite(false);
    s.wait(48);
    expect(s.c._bentUntil).toBeGreaterThan(until);
  });
});

describe('what Liquify works on', () => {
  it('is what is selected, and says so where that isn\'t under the brush', async () => {
    const s = await liquifyEditor(), before = s.dataOf('a');
    s.select(40, 0, 30, H);
    s.bend([[20, 20], [50, 24], [95, 30]]);
    const after = s.dataOf('a');
    let inside = 0;
    for (let i = 0; i < after.length; i += 4) {
      const x = i / 4 % W, changed = [0, 1, 2, 3].some(k => after[i + k] !== before[i + k]);
      if (x < 40 || x >= 70) expect(changed).toBe(false);
      else inside += Number(changed);
    }
    expect(inside).toBeGreaterThan(50);
    s.canvas.undo();
    s.bend([[8, 20], [15, 50]]);
    expect([s.message(), s.canvas.openStep]).toEqual(['Only the selected area can be painted', null]);
  });

  it('is within a locked layer\'s outline', async () => {
    const s = await liquifyEditor('a', { change: { a: { alphaLocked: true } } });
    s.fill(20, 15, 20, 20, [20, 60, 220, 255]);
    const before = s.dataOf('a');
    s.bend([[20, 20], [50, 24]]);
    const after = s.dataOf('a');
    expect(differ(after, before)).toBeGreaterThan(50);
    for (let i = 3; i < after.length; i += 4) expect(after[i]).toBe(before[i]);
  });

  it('is said to be missing on a group, a hidden layer, or where nothing is', async () => {
    const s = await liquifyEditor('a g[b]', { active: 'g' });
    s.bend();
    expect([s.message(), s.open()]).toEqual(['Choose a layer to paint on', [false, false, false]]);
    s.set({ activeLayerId: 'a', layers: s.app._state.layers.map((l: { id: string }) => (l.id === 'a' ? { ...l, visible: false } : l)) });
    s.bend();
    expect([s.message(), s.open()]).toEqual(['This layer is hidden', [false, false, false]]);
    s.set({ layers: s.app._state.layers.map((l: { id: string }) => ({ ...l, visible: true })) });
    s.bend([[90, 80], [110, 84]]);
    expect([s.message(), s.open(), s.canvas.openStep]).toEqual(['There is nothing here to bend', [false, false, false], null]);
  });

  it('is a mask while that is edited, and nothing of the layer; taking it back leaves the very mask', async () => {
    const s = await liquifyEditor('b a');
    s.set({ activeLayerId: 'a' });
    s.select(30, 10, 20, 60);
    s.app._buildContextValue().layerCommand('add-mask');
    s.set({ editMask: true, activeTool: 'liquify' });
    const pixels = s.dataOf('a'), there = s.layerOf('a').mask, revision = s.canvas.getLayerRevision('a'), steps = s.steps(), before = s.shown();
    s.press([[42, 30], [58, 30]]);
    paint();
    const during = s.shown();
    expect(differ(during, before)).toBeGreaterThan(20);
    s.send('Up', 58, 30);
    expect(differ(s.shown(), during)).toBe(0);
    expect(s.canvas.openStep).toMatchObject({ type: 'patch', onMask: true, layerId: 'a' });
    expect([there.mask.at(52, 30), s.layerOf('a').mask.mask.at(52, 30)]).toEqual([0, 255]);
    expect([differ(s.dataOf('a'), pixels), s.canvas.getLayerRevision('a')]).toEqual([0, revision]);
    s.canvas.undo();
    expect(s.layerOf('a').mask).toBe(there);
    expect(differ(s.shown(), before)).toBe(0);
    s.canvas.redo();
    s.cancel();
    expect(s.layerOf('a').mask).toBe(there);
    s.chip().press('Bring back');
    expect(differ(s.shown(), during)).toBe(0);
    s.keep();
    expect(s.steps()).toBe(steps + 1);
    s.canvas.undo();
    expect(differ(s.shown(), before)).toBe(0);
    s.canvas.redo();
    expect(differ(s.shown(), during)).toBe(0);
  });

  it('is bent on all sides with symmetry', async () => {
    const s = await liquifyEditor('a', { liquify: { way: 'twirl-right', size: 50 } }), { symmetry } = s.app._state;
    s.set({ symmetry: { ...symmetry, mode: 'horizontal', guides: false } });
    s.fill(0, 0, W, 40, [0, 0, 0, 0]);
    s.fill(0, 50, W, H - 50, [0, 0, 0, 0]);
    s.fill(0, 40, W, 10, [200, 40, 20, 255]);
    const before = s.dataOf('a');
    s.hold([30, 45], 800);
    const at = s.dataOf('a');
    expect(differ(at, before)).toBeGreaterThan(200);
    for (let y = 0; y < H; y++) for (let x = 0; x < W / 2; x++) for (let k = 0; k < 4; k++) {
      expect(Math.abs(at[(y * W + x) * 4 + k] - at[(y * W + W - 1 - x) * 4 + k])).toBeLessThanOrEqual(1);
    }
  });
});

describe('Liquify, once it is open', () => {
  /** An editor with a step of the drawing's own, one that was undone, and so many presses. */
  async function begun(presses = 3) {
    const s = await liquifyEditor('a b');
    s.fill(60, 50, 20, 20, [10, 200, 90, 255]);
    const first = drawing(s);
    s.fill(80, 60, 20, 20, [200, 200, 90, 255]);
    s.canvas.undo();
    const states = [first];
    for (let i = 0; i < presses; i++) {
      s.bend([[20 + i % 10, 20], [40 + i % 10, 26 + i % 7]]);
      states.push(drawing(s));
    }
    return { s, states };
  }

  it('has Undo and Redo go through its presses, and then through the drawing\'s steps', async () => {
    const { s, states } = await begun();
    for (const state of states.slice(0, -1).reverse()) {
      expect(s.app._canUndo).toBe(true);
      s.canvas.undo();
      expect(drawing(s)).toEqual(state);
    }
    // Nothing is left of it, but all of it can come again.
    expect([s.canvas.openStep, s.open(), s.steps(), s.done()]).toEqual([null, [true, true, true], 2, 1]);
    for (const state of states.slice(1)) {
      s.canvas.redo();
      expect(drawing(s)).toEqual(state);
    }
    expect(s.open()).toEqual([true, true, false]);
    // Redo has nothing to do then, and ends nothing.
    s.canvas.redo();
    expect([drawing(s), s.open()[0]]).toEqual([states.at(-1), true]);
    for (let i = 0; i < 3; i++) s.canvas.undo();
    // The next is the drawing's.
    s.canvas.undo();
    expect([s.open(), s.done()]).toEqual([[false, false, true], 0]);
    s.canvas.redo();
    expect(drawing(s)).toEqual(states[0]);
    // What was undone last comes back, and not the step that was undone before all that.
    s.canvas.redo();
    expect([drawing(s), s.steps(), s.done(), s.open()]).toEqual([states.at(-1), 2, 2, [false, true, false]]);
  });

  it('has its buttons at the lower edge from the end of the first press on, for as long as there is anything to go on with', async () => {
    const s = await liquifyEditor();
    expect(s.row()).toBeNull();
    s.press(WAY);
    paint();
    // (There is only the press to call off.)
    expect(s.row()).toBeNull();
    s.send('Up', ...WAY.at(-1)!);
    const bent = drawing(s);
    expect(s.row()).toMatchObject({ label: 'Liquify', says: 'Liquify: Done keeps it as one step', buttons: ['Done', 'Cancel', 'Reset'] });
    s.canvas.undo();
    expect(s.row()!.says).toBe('Liquify: nothing is bent now');
    s.canvas.redo();
    s.row()!.press('Reset');
    expect([s.canvas.openStep, s.row()!.says]).toEqual([null, 'Liquify: nothing is bent now']);
    s.canvas.undo();
    s.row()!.press('Cancel');
    expect([s.row(), s.steps(), s.message()]).toEqual([null, 0, 'Liquify called off']);
    s.chip().press('Bring back');
    s.row()!.press('Done');
    expect([s.row(), s.steps(), drawing(s)]).toEqual([null, 1, bent]);
  });

  it('is one step after Done, which ends the drawing\'s redo steps', async () => {
    const { s, states } = await begun();
    s.key('Enter');
    expect([s.types(), s.open()]).toEqual([['patch', 'patch'], [false, true, false]]);
    s.canvas.undo();
    expect(drawing(s)).toEqual(states[0]);
    s.canvas.redo();
    expect(drawing(s)).toEqual(states.at(-1));
  });

  it('takes back at once what was done before the last 40', async () => {
    const { s, states } = await begun(45);
    for (let i = 44; i >= 5; i--) s.canvas.undo();
    expect(drawing(s)).toEqual(states[5]);
    s.canvas.undo();
    expect([drawing(s), s.canvas.openStep]).toEqual([states[0], null]);
    s.canvas.redo();
    expect(drawing(s)).toEqual(states[5]);
    s.canvas.redo();
    expect(drawing(s)).toEqual(states[6]);
  });

  it('is taken back by Reset, which stays open and can be undone', async () => {
    const { s, states } = await begun();
    s.reset();
    expect([drawing(s), s.canvas.openStep, s.open()]).toEqual([states[0], null, [true, true, false]]);
    // Twice is no more than once.
    s.reset();
    s.canvas.undo();
    expect(drawing(s)).toEqual(states.at(-1));
    s.canvas.undo();
    s.reset();
    s.keep();
    expect([s.steps(), s.done(), drawing(s)]).toEqual([2, 1, states[0]]);
  });

  it('is called off by Cancel, with the drawing\'s redo steps still there, and brought back with all its presses', async () => {
    const { s, states } = await begun();
    s.key('Escape');
    expect([drawing(s), s.open(), s.steps(), s.done()]).toEqual([states[0], [false, true, true], 2, 1]);
    expect(s.chip()).toMatchObject({ says: 'Liquify called off', buttons: ['Bring back'] });
    // The button is said as well, or whoever can't see it would miss it.
    expect(s.status()).toBe('Liquify called off. For a moment there is a button: Bring back');
    s.chip().press('Bring back');
    expect([drawing(s), s.open()]).toEqual([states.at(-1), [true, true, false]]);
    s.canvas.undo();
    expect(drawing(s)).toEqual(states.at(-2));
    // With another tool in hand it takes its own again.
    s.cancel();
    s.tool('pencil');
    expect(s.message()).toBe('Liquify called off');
    s.chip().press('Bring back');
    expect([s.app._state.activeTool, drawing(s), s.open()]).toEqual(['liquify', states.at(-2), [true, true, true]]);
    s.keep();
    expect([s.done(), drawing(s)]).toEqual([2, states.at(-2)]);
  });

  it('can be brought back for 15 s, or until something else is done', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const { s } = await begun(1);
      s.cancel();
      vi.advanceTimersByTime(14_000);
      expect(s.message()).toBe('Liquify called off');
      vi.advanceTimersByTime(2000);
      expect(s.message()).toBeNull();
      s.bend();
      s.cancel();
      s.bend();
      expect(s.message()).toBeNull();
      s.cancel();
      s.canvas.undo();
      expect(s.message()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(['Undo', 'Reset'])('can be brought back where Escape finds nothing of it after %s, too', async how => {
    const { s, states } = await begun(1);
    if (how === 'Undo') s.canvas.undo();
    else s.reset();
    s.key('Escape');
    // (Redo has the drawing's own again.)
    expect([s.open(), s.message(), s.steps(), drawing(s)]).toEqual([[false, true, true], 'Liquify called off', 2, states[0]]);
    s.chip().press('Bring back');
    if (how === 'Undo') s.canvas.redo();
    else s.canvas.undo();
    expect(drawing(s)).toEqual(states[1]);
  });

  it('stays open for the hand tool, its own settings, a look around and an export', async () => {
    const { s, states } = await begun(), work = s.c._openWork;
    s.tool('hand');
    s.drag(50, 50, 10, 4);
    s.tool('liquify');
    s.way('pinch');
    s.key(']');
    s.canvas.viewCommand('turn-right' as never);
    s.canvas.zoomIn();
    s.canvas.finishStroke();
    expect(picture(s).length).toBeGreaterThan(0);
    s.canvas.finishWork({ keepCrop: true, keepOpen: true });
    expect([s.c._openWork, s.done()]).toEqual([work, 1]);
    expect(drawing(s)).toEqual(states.at(-1));
  });

  it.each([
    ['another tool', s => s.tool('pencil')],
    ['another layer', s => s.app._buildContextValue().setActiveLayer('b')],
    ['a mask for it', s => s.app._buildContextValue().layerCommand('add-mask'), true],
    ['a command for layers', s => s.app._buildContextValue().layerCommand('duplicate'), true],
    ['a slider in the panel', s => s.app._buildContextValue().setLayerOpacity('b', 0.4, true)],
    ['selecting something', s => s.canvas.selectAll()],
    ['turning the image', s => s.app._buildContextValue().imageCommand('rotate-right')],
    ['Clear', s => s.canvas.clearCanvas()],
    ['a transform of all of it', s => {
      s.key('t', { ctrlKey: true });
      expect(s.c._transformManager).not.toBeNull();
      s.key('Escape');
    }, true],
    ['the points of guides', s => {
      s.app._buildContextValue().setGuides({ on: true, kind: 'two' });
      s.app._buildContextValue().editGuidePoints();
    }],
    ['Child Mode', s => s.app._buildContextValue().setChildMode(true)],
  ] as [string, (s: LiquifyEditor) => void, boolean?][])('is kept as one step by %s, also in the middle of a press', async (_, end, waits = false) => {
    // (Commands do nothing in the middle of one, whatever the tool.)
    for (const isPressed of waits ? [false] : [false, true]) {
      const { s, states } = await begun(2);
      if (isPressed) {
        s.press([[30, 30], [50, 34]]);
        paint();
      }
      const field = s.c._openWork, index = s.done();
      end(s);
      expect(field.isPressed).toBe(false);
      expect(s.c._openWork).toBeNull();
      expect(s.canvas.getHistory()[index]).toMatchObject({ type: 'patch', layerId: 'a' });
      while (s.done() > index + 1) s.canvas.undo();
      if (isPressed) expect(drawing(s)).not.toEqual(states.at(-1));
      // (Which layer is active isn't the step's.)
      else expect(drawing(s).layers).toEqual(states.at(-1)!.layers);
      s.canvas.undo();
      expect(drawing(s).layers).toEqual(states[0].layers);
    }
  });

  it('is none of Child Mode\'s, which takes the pencil', async () => {
    const { s } = await begun(1);
    s.app._buildContextValue().setChildMode(true);
    expect([s.app._state.activeTool, s.app._state.childMode]).toEqual(['pencil', true]);
    s.key('Z', { shiftKey: true });
    expect(s.app._state.activeTool).toBe('pencil');
  });

  it('counts as work under way, and isn\'t settled while it has anything', async () => {
    const { s } = await begun(1);
    expect([s.canvas.hasInteractionInProgress(), s.canvas.isSettled]).toEqual([true, false]);
    s.canvas.undo();
    expect([s.canvas.hasInteractionInProgress(), s.canvas.isSettled]).toEqual([true, true]);
    s.keep();
    expect(s.canvas.hasInteractionInProgress()).toBe(false);
  });

  it('has the ring and the keys of its own size', async () => {
    const s = await liquifyEditor('a', { liquify: DEFAULT_LIQUIFY }), size = () => s.app._state.liquify.size, { size: brush, hardness } = s.app._state.brush;
    s.key(']');
    expect(size()).toBe(220);
    s.key('[');
    s.key('[');
    expect(size()).toBeLessThan(200);
    s.key('}', { shiftKey: true });
    s.key('{', { shiftKey: true });
    expect(s.app._state.brush).toMatchObject({ size: brush, hardness });
    s.tool('pencil');
    s.key('Z', { shiftKey: true });
    expect(s.app._state.activeTool).toBe('liquify');
  });

  it('has a press taken back as a whole where there is no memory for it, and the next is as it would be', async () => {
    const all = await bent(s => { s.bend([[20, 40], [50, 44]]); s.bend(); }), s = await liquifyEditor(), before = drawing(s), NONE = 'There isn\'t enough memory for this';
    s.c._workCopy = null;
    const canvases = failCanvas(1, W, H);
    s.bend();
    expect(canvases.count()).toBe(1);
    canvases.restore();
    expect([s.message(), drawing(s), s.open()]).toEqual([NONE, before, [false, false, false]]);
    s.bend([[20, 40], [50, 44]]);
    const one = drawing(s), read = s.c._openWork._of.read;
    // Its originals are read as it comes to them, or the pixels made at the release.
    for (const at of ['paint', 'release'] as const) {
      s.press(WAY.slice(0, 2));
      if (at === 'release') paint();
      const lay = vi.spyOn(s.c._openWork, at === 'paint' ? 'lay' : '_change').mockImplementation(() => { throw new RangeError('none'); });
      s.send('Move', 90, 60);
      paint();
      s.send('Up', 90, 60);
      expect(lay, at).toHaveBeenCalled();
      lay.mockRestore();
      expect([s.message(), drawing(s), s.open()], at).toEqual([NONE, one, [true, true, false]]);
    }
    // Nor does one that fails half way leave anything of it.
    const undo = vi.spyOn(s.c, '_takeDrawn').mockImplementationOnce(() => { throw new RangeError('none'); });
    s.canvas.undo();
    expect([s.message(), drawing(s), s.open()]).toEqual([NONE, one, [true, true, false]]);
    undo.mockRestore();
    s.c._openWork._of.read = read;
    s.bend();
    expect(drawing(s)).toEqual(all);
  });

  it('is recorded for the time-lapse once it is kept, and never what was called off', async () => {
    const s = await liquifyEditor('a b', {}, recordedEditor as never);
    await settled(s);
    const frames = () => s.app._recorder.standing();
    const none = JSON.stringify(frames());
    s.bend();
    s.cancel();
    await settled(s);
    expect(JSON.stringify(frames())).toBe(none);
    s.bend();
    s.keep();
    await settled(s);
    expect(offBy(s)).toBeLessThanOrEqual(4);
  });
});
