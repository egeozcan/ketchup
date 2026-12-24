import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SELECT_CURSORS } from '../src/components/selection-cursors.ts';
import type { PixelSource } from '../src/engine/mask-ops.ts';
import { DEFAULT_SELECT_OPTIONS, normalizeSelectOptions, type SelectMode } from '../src/tools/selection-options.ts';
import { NONE, setup, type Pointer } from './controller-setup.ts';
import { TimedMessageChannel } from './timed-message-channel.ts';

// The select tool's shapes and what they do to what is selected already, as
// far as the controller decides it. The page is 400 × 300, shown at 100%.

const SHIFT = { ...NONE, shift: true }, ALT = { ...NONE, alt: true }, BOTH = { ...NONE, shift: true, alt: true };

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('MessageChannel', TimedMessageChannel);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Pixels that have the colour `at` gives. */
function pixels(at: (x: number, y: number) => number[], width = 400, height = 300): PixelSource {
  return {
    width, height,
    read(x, y, w, h) {
      const image = new ImageData(w, h);
      for (let i = 0; i < w * h; i++) image.data.set(at(x + i % w, y + Math.floor(i / w)), i * 4);
      return image;
    },
  };
}

type Setup = ReturnType<typeof setup>;
const finish = (s: Setup) => { while (s.controller.jobs.running) vi.advanceTimersToNextTimer(); };
/** Clicks each point in turn. */
const clicks = (s: Setup, points: [number, number][], held = NONE, type: Pointer = 'mouse') => {
  for (const [x, y] of points) s.press(type, x, y, [], held);
};
const TRIANGLE: [number, number][] = [[100, 100], [200, 100], [100, 200]];

describe('an ellipse', () => {
  it('fills the box dragged out, round with Shift from after the press, and reaches beside the page', () => {
    const s = setup();
    s.options.shape = 'ellipse';
    s.press('mouse', 100, 100, [[80, 40]]);
    expect(s.bounds()).toEqual({ x: 100, y: 100, w: 80, h: 40 });
    expect([s.at255(140, 120), s.at255(102, 102), s.at255(178, 138)]).toEqual([true, false, false]);
    s.set(null);
    s.press('mouse', 100, 100, [[80, 40]], NONE, SHIFT);
    expect(s.bounds()).toEqual({ x: 100, y: 100, w: 80, h: 80 });
    // Half of it is on the page: its middle is on the edge, not in the corner of what is left.
    s.set(null);
    s.press('mouse', -40, 100, [[80, 80]]);
    expect(s.bounds()).toEqual({ x: 0, y: 100, w: 40, h: 80 });
    expect([s.at255(1, 101), s.at255(38, 140), s.at255(38, 105)]).toEqual([true, true, false]);
  });

  it('has a soft edge unless that is off', () => {
    const s = setup(), soft = () => {
      let count = 0;
      for (let x = 90; x < 200; x++) for (let y = 90; y < 200; y++) if (![0, 255].includes(s.selection()!.at(x, y))) count++;
      return count;
    };
    s.options.shape = 'ellipse';
    s.press('mouse', 100, 100, [[80, 60]]);
    expect(soft()).toBeGreaterThan(50);
    s.options.smooth = false;
    s.press('mouse', 100, 100, [[80, 60]], SHIFT);
    s.set(null);
    s.press('mouse', 100, 100, [[80, 60]]);
    expect(soft()).toBe(0);
  });

  it('may be one pixel wide', () => {
    const s = setup({ zoom: 10 });
    s.options.shape = 'ellipse';
    s.press('mouse', 200.3, 100, [[1, 80]]);
    expect(s.bounds()).toEqual({ x: 200, y: 100, w: 1, h: 8 });
    expect(s.selection()!.at(200, 104)).toBeGreaterThan(200);
  });
});

describe('a lasso', () => {
  /** Drags a lasso through document points. */
  const draw = (s: Setup, [[x, y], ...rest]: [number, number][], held = NONE) =>
    s.press('mouse', x, y, rest.map(([to, down]) => [(to - x) * s.at.zoom, (down - y) * s.at.zoom]), held);

  it('closes when it is let go of, where the document is, and keeps what overlaps', () => {
    const s = setup({ zoom: 2 });
    s.options.shape = 'lasso';
    draw(s, [[100, 100], [200, 100], [200, 200], [100, 200]]);
    expect(s.bounds()).toEqual({ x: 100, y: 100, w: 100, h: 100 });
    // Round twice.
    s.set(null);
    draw(s, [[100, 100], [200, 100], [200, 200], [100, 200], [100, 100], [180, 120], [180, 180], [120, 180]]);
    expect(s.at255(150, 150)).toBe(true);
  });

  it('takes the ways a pen reports in between', () => {
    const s = setup();
    s.options.shape = 'lasso';
    const at = (x: number, y: number) => s.inView(x, y);
    s.controller.pointerDown(at(100, 100), 'pen', NONE, 0);
    s.controller.pointerMove(at(200, 200), NONE, [at(200, 100), at(200, 200)]);
    s.controller.pointerMove(at(100, 200), NONE);
    s.controller.pointerUp();
    expect(s.bounds()).toEqual({ x: 100, y: 100, w: 100, h: 100 });
    expect(s.at255(190, 110)).toBe(true);
  });

  it('stays on the document when the view moves meanwhile', () => {
    const s = setup();
    s.options.shape = 'lasso';
    s.controller.pointerDown(s.inView(100, 100), 'mouse', NONE, 0);
    s.controller.pointerMove(s.inView(200, 100), NONE);
    s.at.panX -= 50;
    s.controller.pointerMove(s.inView(200, 200), NONE);
    s.controller.pointerMove(s.inView(100, 200), NONE);
    s.controller.pointerUp();
    expect(s.bounds()).toEqual({ x: 100, y: 100, w: 100, h: 100 });
  });

  it('of two points, along a line or beside the page is a click', () => {
    const s = setup();
    s.options.shape = 'lasso';
    for (const way of [[[100, 100], [200, 150]], [[100, 100], [200, 100], [150, 100]], [[-90, 10], [-20, 10], [-20, 80], [-90, 80]]] as [number, number][][]) {
      s.set(null);
      draw(s, way);
      expect(s.host.select).not.toHaveBeenCalled();
      s.set(s.box(300, 200, 20, 20));
      draw(s, way);
      expect(s.host.select.mock.calls).toEqual([[null]]);
      s.set(s.box(300, 200, 20, 20));
      draw(s, way, SHIFT);
      expect(s.host.select).not.toHaveBeenCalled();
    }
  });
});

describe('combining', () => {
  const selected = (mode: SelectMode = 'new') => {
    const s = setup();
    s.host.mode.mockReturnValue(mode);
    s.set(s.box(100, 100, 100, 100));
    return s;
  };
  /** Which of a pixel of the old one, one of both, and one of the new one are selected after a drag across the old one's edge. */
  const parts = (s: Setup) => [s.at255(110, 150), s.at255(190, 150), s.at255(240, 150)];
  const RESULTS: Record<SelectMode, boolean[]> = {
    new: [false, true, true], add: [true, true, true], subtract: [true, false, false], intersect: [false, true, false],
  };

  it.each(['new', 'add', 'subtract', 'intersect'] as const)('in the mode "%s", with a rectangle, an ellipse, a lasso and a polygon, in one step', mode => {
    for (const shape of ['rectangle', 'ellipse', 'lasso', 'polygon'] as const) {
      const s = selected(mode);
      s.options.shape = shape;
      if (shape === 'polygon') {
        clicks(s, [[250, 110], [250, 190], [150, 150]]);
        s.controller.finishPolygon();
      } else if (shape === 'lasso') s.press('mouse', 250, 110, [[0, 80], [-100, 80], [-100, 0]]);
      else s.press('mouse', 250, 210, [[-100, -120]]);
      expect(parts(s), shape).toEqual(RESULTS[mode]);
      expect(s.host.select).toHaveBeenCalledTimes(1);
    }
  });

  it.each([['add', SHIFT], ['subtract', ALT], ['intersect', BOTH]] as const)('to "%s" by keys held at the press, whatever the mode is and though they are let go of', (how, held) => {
    for (const mode of ['new', 'add', 'subtract', 'intersect'] as const) {
      const s = selected(mode);
      s.press('mouse', 250, 210, [[-100, -120]], held, NONE);
      expect(parts(s)).toEqual(RESULTS[how]);
      expect(s.host.lift).not.toHaveBeenCalled();
      // Pressed only after the press they don't: Alt means nothing then, Shift a square.
      const late = selected();
      late.press('mouse', 250, 210, [[-100, -120]], NONE, held);
      expect(parts(late)).toEqual(RESULTS.new);
    }
  });

  it('starts a new one with nothing selected, whatever the mode', () => {
    for (const mode of ['add', 'subtract', 'intersect'] as const) {
      const s = selected(mode);
      s.set(null);
      s.press('mouse', 100, 100, [[50, 20]]);
      expect(s.bounds()).toEqual({ x: 100, y: 100, w: 50, h: 20 });
    }
  });

  it('says when nothing is left, and is no step where nothing changes', () => {
    const s = selected('subtract');
    s.press('mouse', 250, 250, [[40, 40]]);
    s.press('mouse', 90, 90, [[-40, -40]]);
    expect(s.host.select).not.toHaveBeenCalled();
    s.press('mouse', 80, 80, [[140, 140]]);
    expect(s.bounds()).toBeNull();
    expect(s.controller.message).toBe('Nothing is selected any more');
  });

  it.each(['rectangle', 'ellipse', 'lasso'] as const)('a click with the %s in another mode or with a key held costs nothing, nor does a tap that drifts', shape => {
    for (const options of [undefined, { width: 4096, height: 4096, zoom: 600 / 4096 }]) {
      const s = setup(options), { zoom } = s.at;
      s.options.shape = shape;
      s.set(s.box(...([100, 100, 200, 200].map(v => Math.round(v / zoom)) as [number, number, number, number])));
      for (const [mode, held] of [['add', NONE], ['subtract', NONE], ['intersect', NONE], ['new', SHIFT], ['new', ALT], ['new', BOTH]] as const) {
        s.host.mode.mockReturnValue(mode);
        // Inside and beside it.
        for (const at of [[200, 200], [40, 60]]) {
          s.press('mouse', at[0] / zoom, at[1] / zoom, [[1, 2]], held);
          for (const type of ['touch', 'pen'] as const) s.press(type, at[0] / zoom, at[1] / zoom, [[5, 0], [8, 0], [8, 4]], held);
        }
      }
      expect(s.host.select).not.toHaveBeenCalled();
      expect(s.host.lift).not.toHaveBeenCalled();
    }
  });

  it('in another mode has no handles and lifts nothing, but draws, and shows what it adds to', () => {
    const s = selected();
    expect(s.controller.key).not.toBe('');
    s.host.mode.mockReturnValue('add');
    expect(s.controller.key).toBe('');
    const mask = s.selection();
    s.controller.pointerDown(s.inView(100, 100), 'mouse', NONE, 0);
    s.controller.pointerMove(s.inView(80, 80), NONE);
    expect(s.host.lift).not.toHaveBeenCalled();
    expect(s.controller.outlined).toBe(mask);
    s.controller.pointerUp();
    expect(s.at255(90, 90)).toBe(true);
    s.press('mouse', 150, 150, [[20, 0], [20, 20]], { ...NONE, ctrl: true });
    expect(s.controller.outlineOffset).toEqual({ x: 0, y: 0 });
    expect(s.host.lift).not.toHaveBeenCalled();
  });

  it('shows by the cursor what a press would do', () => {
    const s = selected();
    const cursor = (x: number, y: number, held = NONE) => s.controller.cursorAt(s.inView(x, y), held);
    expect([SHIFT, ALT, BOTH].map(held => cursor(300, 50, held))).toEqual([SELECT_CURSORS.add, SELECT_CURSORS.subtract, SELECT_CURSORS.intersect]);
    // On a handle they are the handle's.
    expect(cursor(100, 100, SHIFT)).toBe('nwse-resize');
    s.host.mode.mockReturnValue('subtract');
    expect([cursor(150, 150), cursor(100, 100), cursor(150, 150, SHIFT)]).toEqual([SELECT_CURSORS.subtract, SELECT_CURSORS.subtract, SELECT_CURSORS.add]);
    // It is the press's that counts while one is down.
    s.controller.pointerDown(s.inView(150, 150), 'mouse', ALT, 0);
    expect(cursor(150, 150, SHIFT)).toBe(SELECT_CURSORS.subtract);
    s.controller.cancel();
    s.set(null);
    expect([cursor(150, 150), cursor(150, 150, SHIFT)]).toEqual(['crosshair', 'crosshair']);
  });
});

describe('a polygon', () => {
  const polygon = (options?: Parameters<typeof setup>[0]) => {
    const s = setup(options);
    s.options.shape = 'polygon';
    return s;
  };

  it('has a corner where each press is let go of, and is selected in one step when it closes', () => {
    const s = polygon();
    s.press('mouse', 90, 90, [[5, 5], [10, 10]]);
    expect(s.controller.corners).toBe(1);
    expect(s.host.workChanged).toHaveBeenCalledTimes(1);
    s.press('mouse', 200, 100);
    s.press('touch', 60, 160, [[20, 20], [40, 40]]);
    expect(s.controller.corners).toBe(3);
    expect(s.host.select).not.toHaveBeenCalled();
    s.controller.finishPolygon();
    expect(s.host.select).toHaveBeenCalledTimes(1);
    expect(s.bounds()).toEqual({ x: 100, y: 100, w: 100, h: 100 });
    expect(s.controller.corners).toBe(0);
    expect(s.host.workChanged).toHaveBeenCalledTimes(2);
  });

  it('closes by a press near its first point, more of it for a finger, or a double click', () => {
    for (const [type, x, y] of [['mouse', 105, 105], ['touch', 115, 114]] as const) {
      const s = polygon();
      clicks(s, [...TRIANGLE, [x, y]], NONE, type);
      expect(s.controller.corners).toBe(0);
      expect(s.bounds()).toEqual({ x: 100, y: 100, w: 100, h: 100 });
    }
    // For a mouse that is not near.
    const s = polygon();
    clicks(s, [...TRIANGLE, [115, 114]]);
    expect(s.controller.corners).toBe(4);
    s.wait(200);
    s.press('mouse', 116, 113);
    expect(s.controller.corners).toBe(0);
    expect(s.host.select).toHaveBeenCalledTimes(1);
    // A click more, of a hand that is quick, starts no other; a later one does.
    s.wait(200);
    s.press('mouse', 116, 113);
    expect(s.controller.corners).toBe(0);
    s.press('mouse', 116, 113);
    expect(s.controller.corners).toBe(1);
  });

  it('is measured on the screen: near is as near when it is shown small', () => {
    const s = polygon({ width: 4096, height: 4096, zoom: 600 / 4096 });
    clicks(s, [[1000, 1000], [2000, 1000], [1000, 2000], [1040, 1030]]);
    expect(s.controller.corners).toBe(0);
    expect(s.bounds()).toEqual({ x: 1000, y: 1000, w: 1000, h: 1000 });
  });

  it('adds nothing for a click near the first point, or a double click, while it has too few', () => {
    const s = polygon();
    clicks(s, [[100, 100], [103, 100], [200, 100]]);
    s.wait(100);
    s.press('mouse', 201, 101);
    expect(s.controller.corners).toBe(2);
    s.controller.finishPolygon();
    expect([s.controller.corners, s.host.select.mock.calls.length]).toEqual([0, 0]);
  });

  it('with Shift has a side that is level, upright or at 45°, though the press began it adding', () => {
    const s = polygon();
    s.set(s.box(300, 200, 50, 50));
    clicks(s, [[100, 100]], SHIFT);
    clicks(s, [[200, 110], [209, 200]], SHIFT);
    clicks(s, [[60, 60]], NONE);
    s.controller.finishPolygon();
    expect(s.at255(310, 210)).toBe(true);
    // The corners are (100, 100), (200, 100), (200, 200) and (60, 60).
    expect([s.at255(197, 105), s.at255(202, 105), s.at255(197, 192), s.at255(150, 95)]).toEqual([true, false, true, false]);
  });

  it('takes its corners back one by one, the last of which ends it', () => {
    const s = polygon();
    clicks(s, TRIANGLE);
    s.controller.undoCorner();
    expect(s.controller.corners).toBe(2);
    // Set again at once where it was: a corner, not a double click.
    s.wait(100);
    s.press('mouse', 100, 200);
    expect(s.controller.corners).toBe(3);
    for (let i = 0; i < 4; i++) s.controller.undoCorner();
    expect(s.controller.corners).toBe(0);
    expect(s.controller.dropPolygon()).toBe(false);
    clicks(s, TRIANGLE);
    expect(s.controller.dropPolygon()).toBe(true);
    expect(s.host.select).not.toHaveBeenCalled();
  });

  it('keeps its corners when a press turns into something else', () => {
    const s = polygon();
    clicks(s, TRIANGLE);
    s.controller.pointerDown(s.inView(300, 100), 'touch', NONE, 0);
    s.controller.pointerMove(s.inView(330, 100), NONE);
    s.controller.cancel();
    expect(s.controller.corners).toBe(3);
  });

  it('starts by a click anywhere, on a handle too, but a drag there lifts', () => {
    const s = polygon();
    s.set(s.box(100, 100, 100, 100));
    s.press('mouse', 100, 100, [[20, 20]]);
    expect(s.host.lift).toHaveBeenLastCalledWith('nw', { x: 100, y: 100 }, NONE);
    s.press('pen', 150, 150, [[20, 20]]);
    expect(s.host.lift).toHaveBeenLastCalledWith('inside', { x: 150, y: 150 }, NONE);
    expect(s.controller.corners).toBe(0);
    // A pen drifts.
    s.press('pen', 150, 150, [[8, 0]]);
    expect(s.controller.corners).toBe(1);
    expect(s.controller.key).not.toBe('');
    // Once begun, every press adds to it, and there are no handles to press.
    s.press('mouse', 100, 100, [[-20, -20]]);
    s.press('mouse', 160, 190, [[1, 1], [10, 0]]);
    expect(s.controller.corners).toBe(3);
    expect(s.host.lift).toHaveBeenCalledTimes(2);
  });

  it('begun by a first finger where its handles come up is begun by a tap, not by a drag', () => {
    const s = polygon();
    s.set(s.box(100, 100, 100, 80));
    s.press('touch', 90, 100, [[40, 40]]);
    expect([s.controller.corners, s.host.lift.mock.calls.length]).toEqual([0, 0]);
    s.controller.touchHandles = false;
    s.press('touch', 90, 100);
    expect(s.controller.corners).toBe(1);
  });

  it('hides the outline it will replace, not one it is added to, and is drawn to where the pointer is', () => {
    const s = polygon();
    s.set(s.box(300, 200, 50, 50));
    clicks(s, [[100, 100]]);
    expect(s.controller.outlined).toBeNull();
    s.controller.dropPolygon();
    expect(s.controller.outlined).not.toBeNull();
    clicks(s, [[100, 100]], SHIFT);
    expect(s.controller.outlined).not.toBeNull();
    const ctx = document.createElement('canvas').getContext('2d')!, lineTo = vi.spyOn(ctx, 'lineTo');
    s.controller.hover(s.inView(150, 104));
    s.controller.draw(ctx);
    const { x, y } = s.inView(150, 104);
    expect(lineTo).toHaveBeenLastCalledWith(x, y);
    s.controller.hover(s.inView(150, 104), true);
    s.controller.draw(ctx);
    expect(lineTo).toHaveBeenLastCalledWith(expect.closeTo(x), expect.closeTo(s.inView(150, 100).y));
    lineTo.mockClear();
    s.controller.hover(null);
    s.controller.draw(ctx);
    expect(lineTo).not.toHaveBeenCalled();
  });
});

describe('the wand', () => {
  /** A red field with a blue bar across, and a red spot beyond it; faint green everywhere, up to 40 of it to the right. */
  const scene = (x: number, y: number) => {
    if (x >= 100 && x < 110) return [0, 0, 255, 255];
    return x < 200 ? [200, Math.min(40, x), 0, 255] : [0, 0, 0, 0];
  };
  const wand = () => {
    const s = setup();
    Object.assign(s.options, { shape: 'wand', smooth: false });
    const key = vi.fn(() => '1');
    s.pixels.set('l1', { source: pixels(scene), key });
    return { ...s, key };
  };

  it('takes what is like the pixel and hangs together with it, or all that is like it', () => {
    const s = wand();
    s.press('mouse', 50, 50);
    finish(s);
    expect(s.bounds()).toEqual({ x: 8, y: 0, w: 92, h: 300 });
    expect(s.host.select).toHaveBeenCalledTimes(1);
    s.options.connected = false;
    s.set(null);
    s.press('mouse', 50, 50);
    finish(s);
    expect(s.bounds()).toEqual({ x: 8, y: 0, w: 192, h: 300 });
    expect([s.at255(50, 299), s.at255(105, 5), s.at255(150, 5)]).toEqual([true, false, true]);
  });

  it('goes by its tolerance: with 0 only that colour, with 255 everything', () => {
    const s = wand();
    s.options.tolerance = 0;
    s.press('mouse', 30, 50);
    finish(s);
    expect(s.bounds()).toEqual({ x: 30, y: 0, w: 1, h: 300 });
    s.options.tolerance = 255;
    s.press('mouse', 300, 50);
    finish(s);
    expect(s.selection()!.everything).toBe(true);
  });

  it('smooth adds partly selected pixels outside, and never lowers a selected one', () => {
    for (const connected of [true, false]) {
      const s = wand();
      s.options.connected = connected;
      s.press('mouse', 150, 50);
      finish(s);
      const hard = s.selection()!;
      Object.assign(s.options, { smooth: true });
      s.set(null);
      s.press('mouse', 150, 50);
      finish(s);
      const smooth = s.selection()!;
      let added = 0;
      for (let x = 80; x < 220; x++) {
        if (hard.at(x, 50)) expect(smooth.at(x, 50)).toBe(255);
        else if (smooth.at(x, 50)) added++;
      }
      expect(added).toBe(connected ? 2 : 3);
    }
  });

  it('looks at the active layer, or at all that shows', () => {
    const s = wand();
    s.pixels.set('visible', { source: pixels(() => [9, 9, 9, 255]), key: () => '1' });
    s.host.layer.mockReturnValue({ id: 'l1', hidden: 'This layer is hidden' });
    s.press('mouse', 50, 50);
    expect(s.host.select).not.toHaveBeenCalled();
    expect(s.controller.message).toBe('This layer is hidden');
    s.options.allLayers = true;
    s.press('mouse', 50, 50);
    finish(s);
    expect(s.selection()!.everything).toBe(true);
  });

  it('combines by mode and by keys, and deselects beside the page', () => {
    const s = wand();
    s.press('mouse', 105, 50);
    finish(s);
    s.press('mouse', 300, 50, [], SHIFT);
    finish(s);
    expect([s.at255(105, 5), s.at255(300, 5), s.at255(150, 5)]).toEqual([true, true, false]);
    s.host.mode.mockReturnValue('subtract');
    s.press('mouse', 105, 50);
    finish(s);
    expect([s.at255(105, 5), s.at255(300, 5)]).toEqual([false, true]);
    s.host.select.mockClear();
    s.press('mouse', -30, 50);
    s.host.mode.mockReturnValue('new');
    s.press('mouse', -30, 50, [], ALT);
    expect(s.host.select).not.toHaveBeenCalled();
    s.press('mouse', -30, 50);
    expect(s.host.select.mock.calls).toEqual([[null]]);
  });

  it('picks where the press was, though a mouse or pen slides on; a finger that slides picks nothing', () => {
    for (const type of ['mouse', 'pen', 'touch'] as const) {
      const s = wand();
      s.press(type, 105, 50, [[50, 0]]);
      finish(s);
      expect(s.bounds()).toEqual(type === 'touch' ? null : { x: 100, y: 0, w: 10, h: 300 });
    }
  });

  it('picks by a click inside the selection too, drifting or not, and lifts by a drag', () => {
    const s = wand();
    s.set(s.box(0, 0, 200, 300));
    s.press('pen', 105, 50, [[8, 0]]);
    finish(s);
    expect(s.host.lift).not.toHaveBeenCalled();
    expect(s.bounds()).toEqual({ x: 100, y: 0, w: 10, h: 300 });
    s.press('pen', 105, 50, [[12, 0]]);
    expect(s.host.lift).toHaveBeenCalledTimes(1);
  });

  it('starts over when the layer has changed meanwhile, and keeps the outline till then', () => {
    let clock = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => (clock += 10));
    const s = wand();
    s.set(s.box(0, 0, 10, 10));
    s.press('mouse', 105, 50);
    expect(s.controller.jobs.running).toBe(true);
    expect(s.controller.outlined).not.toBeNull();
    expect(s.host.workChanged).toHaveBeenCalled();
    s.pixels.set('l1', { source: pixels(() => [0, 0, 0, 0]), key: s.key });
    s.key.mockReturnValue('2');
    finish(s);
    expect(s.selection()!.everything).toBe(true);
    expect(s.host.select).toHaveBeenCalledTimes(1);
  });
});

describe("a layer's pixels", () => {
  it('are selected as far as they are opaque, or combined, and there have to be some', () => {
    const s = setup();
    s.pixels.set('l2', { source: pixels((x, y) => [0, 0, 0, x >= 20 && x < 50 && y < 80 ? (y < 40 ? 255 : 102) : 0]), key: () => '1' });
    s.pixels.set('l3', { source: pixels(() => [0, 0, 0, 0]), key: () => '1' });
    s.controller.selectLayer('l2', 'new');
    finish(s);
    expect(s.bounds()).toEqual({ x: 20, y: 0, w: 30, h: 80 });
    expect([s.selection()!.at(30, 10), s.selection()!.at(30, 60)]).toEqual([255, 102]);
    s.set(s.box(0, 0, 30, 40));
    s.controller.selectLayer('l2', 'subtract');
    finish(s);
    expect(s.bounds()).toEqual({ x: 0, y: 0, w: 20, h: 40 });
    s.controller.selectLayer('l3', 'new');
    finish(s);
    expect(s.bounds()).toEqual({ x: 0, y: 0, w: 20, h: 40 });
    expect(s.controller.message).toBe('This layer is empty');
  });
});

describe('the options', () => {
  it('make sense however they were stored', () => {
    for (const nothing of [undefined, null, 'x', 7, [], {}]) expect(normalizeSelectOptions(nothing)).toEqual(DEFAULT_SELECT_OPTIONS);
    expect(DEFAULT_SELECT_OPTIONS).toEqual({
      shape: 'rectangle', smooth: true, tolerance: 32, connected: true, allLayers: false, amount: 8, atPageEdge: false,
    });
    const odd = { shape: 'star', smooth: 'no', tolerance: 999, connected: 0, allLayers: null, amount: 999, atPageEdge: 1, other: 1 };
    expect(normalizeSelectOptions(odd)).toEqual({ ...DEFAULT_SELECT_OPTIONS, tolerance: 255, amount: 200 });
    expect([0, -3, 2.6, NaN, '40', null].map(amount => normalizeSelectOptions({ amount }).amount)).toEqual([1, 1, 3, 8, 8, 8]);
    const some = { shape: 'wand', smooth: false, tolerance: 0, connected: false, allLayers: true, amount: 40, atPageEdge: true } as const;
    expect(normalizeSelectOptions(some)).toEqual(some);
    expect(normalizeSelectOptions({ smooth: true }, some)).toEqual({ ...some, smooth: true });
  });
});
