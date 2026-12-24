import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SelectionController } from '../src/components/selection-controller.ts';
import { Mask } from '../src/engine/mask.ts';
import { ellipsePoints, fromImageAt, rasterise } from '../src/engine/mask-ops.ts';
import type { Point, ToolType } from '../src/types.ts';

type Pointer = 'mouse' | 'pen' | 'touch';
const NONE = { shift: false, ctrl: false, alt: false };

/** A controller on a document of its own, in a view with that page's middle in its middle. */
function setup({ width = 400, height = 300, zoom = 1, view = { width: 800, height: 600 } } = {}) {
  const at = { zoom, panX: Math.round((view.width - width * zoom) / 2), panY: Math.round((view.height - height * zoom) / 2) };
  let selection: Mask | null = null;
  const host = {
    tool: vi.fn((): ToolType => 'select'),
    selection: () => selection,
    view: () => ({ ...at, ...view, docWidth: width, docHeight: height }),
    editable: () => true,
    select: vi.fn((mask: Mask | null) => {
      selection = mask?.bounds ? mask : null;
      controller.selectionChanged(selection);
    }),
    lift: vi.fn((..._: unknown[]) => true),
    changed: vi.fn(),
  };
  const controller = new SelectionController(host);
  controller.touchHandles = false;
  /** Where a document point is in the view. */
  const inView = (x: number, y: number): Point => ({ x: at.panX + x * at.zoom, y: at.panY + y * at.zoom });
  return {
    controller, host, at, inView,
    bounds: () => selection?.bounds ?? null,
    set: (mask: Mask | null) => { selection = mask; host.select.mockClear(); },
    box: (x: number, y: number, w: number, h: number) => Mask.rect(width, height, { x, y, w, h }),
    /** Presses at a document point and goes `by` CSS pixels, by one or more ways, before letting go. */
    press(type: Pointer, x: number, y: number, by: [number, number][] = [], modifiers = NONE, during = modifiers) {
      const from = inView(x, y);
      controller.pointerDown(from, type, modifiers);
      for (const [dx, dy] of by) if (!controller.pointerMove({ x: from.x + dx, y: from.y + dy }, during)) return;
      controller.pointerUp();
    },
  };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

/** A 400 × 300 mask with the coverage that `at` gives for each pixel's distance from the middle. */
function radial(at: (d: number) => number) {
  const image = new ImageData(400, 300);
  for (let i = 0; i < 400 * 300; i++) image.data[i * 4 + 3] = at(Math.hypot(i % 400 - 200, Math.floor(i / 400) - 150));
  return fromImageAt(400, 300, image, 0, 0);
}

describe('dragging out a rectangle', () => {
  it('selects whole pixels, as far as they are on the document', () => {
    const s = setup();
    s.press('mouse', 10.4, 20.4, [[30, 15], [40.2, 30.3]]);
    expect(s.bounds()).toEqual({ x: 10, y: 20, w: 41, h: 31 });
    expect(s.host.select).toHaveBeenCalledTimes(1);
    // From outside to outside: all of it, or the corner that is on the page.
    s.press('mouse', -50, -40, [[600, 500]]);
    expect(s.bounds()).toEqual({ x: 0, y: 0, w: 400, h: 300 });
    s.set(null);
    s.press('mouse', 420, 310, [[-60, -50]]);
    expect(s.bounds()).toEqual({ x: 360, y: 260, w: 40, h: 40 });
  });

  it('beside the document selects nothing, and counts as a click', () => {
    const s = setup();
    s.press('mouse', -90, 20, [[50, 80]]);
    expect(s.host.select).not.toHaveBeenCalled();
    s.set(s.box(10, 10, 50, 50));
    s.press('mouse', -90, 20, [[50, 80]]);
    expect(s.host.select.mock.calls).toEqual([[null]]);
  });

  it('is square with Shift from after the press; with nothing selected, also with one held before', () => {
    const s = setup();
    const shift = { ...NONE, shift: true };
    s.press('mouse', 100, 100, [[-50, 20]], shift);
    expect(s.bounds()).toEqual({ x: 50, y: 100, w: 50, h: 50 });
    // Over something selected, one held at the press doesn't mean that …
    s.press('mouse', 200, 200, [[50, 20]], shift);
    expect(s.bounds()).toEqual({ x: 200, y: 200, w: 50, h: 20 });
    // … until it was let go of and is held again.
    s.controller.pointerDown(s.inView(10, 10), 'mouse', shift);
    s.controller.pointerMove(s.inView(40, 20), shift);
    s.controller.pointerMove(s.inView(50, 20), NONE);
    s.controller.pointerMove(s.inView(50, 20), shift);
    s.controller.pointerUp();
    expect(s.bounds()).toEqual({ x: 10, y: 10, w: 40, h: 40 });
  });

  it.each([['mouse', 2, 5], ['pen', 8, 12], ['touch', 8, 12]] as const)('by %s is a drag only past its slop, and then even if it comes back', (type, drift, enough) => {
    for (const options of [{}, { width: 4096, height: 4096, zoom: 600 / 4096 }]) {
      const s = setup(options), { zoom } = s.at;
      const [x, y] = [100 / zoom, 100 / zoom];
      s.press(type, x, y, [[drift, 0]]);
      expect(s.host.select).not.toHaveBeenCalled();
      s.press(type, x, y, [[enough, enough]]);
      expect(s.host.select).toHaveBeenCalledTimes(1);
      // As far as it is dragged on the screen, whatever that is in the document.
      expect(s.bounds()!.w * zoom).toBeCloseTo(enough, -0.5);
      s.set(null);
      s.press(type, x, y, [[enough, enough], [2, 2]]);
      expect(s.bounds()!.w * zoom).toBeCloseTo(2, -0.9);
    }
  });

  it('along one column of pixels takes that column up close, and is a click from further out', () => {
    const near = setup({ zoom: 10 });
    near.press('mouse', 200.3, 100, [[0, 7], [1, 15]]);
    expect(near.bounds()).toEqual({ x: 200, y: 100, w: 1, h: 2 });
    near.set(near.box(10, 10, 5, 5));
    near.press('mouse', 200.7, 150.6, [[-15, 1]]);
    expect(near.bounds()).toEqual({ x: 199, y: 150, w: 2, h: 1 });

    const far = setup({ zoom: 0.3 });
    far.press('mouse', 100, 100, [[40, 0]]);
    expect(far.host.select).not.toHaveBeenCalled();
    far.set(far.box(10, 10, 50, 50));
    far.press('mouse', 100, 100, [[40, 0]]);
    expect(far.host.select.mock.calls).toEqual([[null]]);
    // Back at its start it has nothing in it at any zoom.
    near.set(near.box(10, 10, 5, 5));
    near.press('mouse', 200, 100, [[40, 40], [0, 0]]);
    expect(near.host.select.mock.calls).toEqual([[null]]);
  });

  it('hides the outline it will replace, and has a box and its size drawn', () => {
    const s = setup();
    const old = s.box(10, 10, 50, 50);
    s.set(old);
    const ctx = document.createElement('canvas').getContext('2d')!;
    const label = vi.spyOn(ctx, 'fillText');
    s.controller.draw(ctx);
    expect(label).not.toHaveBeenCalled();
    s.controller.pointerDown(s.inView(100, 100), 'mouse', NONE);
    expect(s.controller.outlined).toBe(old);
    s.controller.pointerMove(s.inView(420, 180), NONE);
    expect(s.controller.outlined).toBeNull();
    s.controller.draw(ctx);
    expect(label).toHaveBeenCalledWith('300 × 80', expect.any(Number), expect.any(Number));
    expect(s.controller.cancel()).toBe(true);
    expect(s.controller.outlined).toBe(old);
    expect(s.controller.pressed).toBe(false);
    expect(s.host.select).not.toHaveBeenCalled();
  });
});

describe('a press while something is selected', () => {
  const selected = (options?: Parameters<typeof setup>[0]) => {
    const s = setup(options);
    s.set(s.box(100, 100, 100, 80));
    return s;
  };

  it('outside deselects when it is a click, and replaces when it is a drag, in one step', () => {
    const s = selected();
    s.press('mouse', 300, 50);
    expect(s.host.select.mock.calls).toEqual([[null]]);
    s.set(s.box(100, 100, 100, 80));
    s.press('mouse', 300, 50, [[20, 30]]);
    expect(s.host.select).toHaveBeenCalledTimes(1);
    expect(s.bounds()).toEqual({ x: 300, y: 50, w: 20, h: 30 });
  });

  it.each([['mouse', 2, 5], ['pen', 8, 12], ['touch', 8, 12]] as const)('by %s that drifts deselects outside, and does nothing inside or on a handle', (type, drift, enough) => {
    for (const options of [undefined, { width: 4096, height: 4096, zoom: 600 / 4096 }]) {
      const s = setup(options), { zoom } = s.at;
      const mask = s.box(...([100, 100, 200, 160].map(v => Math.round(v / zoom)) as [number, number, number, number]));
      s.controller.touchHandles = type === 'touch';
      const press = (x: number, y: number, ...by: [number, number][]) => { s.set(mask); s.press(type, x / zoom, y / zoom, by); };
      press(200, 180, [drift, 0]);
      press(100, 100, [0, drift]);
      press(200, 100, [0, drift]);
      expect(s.host.select).not.toHaveBeenCalled();
      expect(s.host.lift).not.toHaveBeenCalled();
      press(390, 40, [0, drift]);
      expect(s.host.select.mock.calls).toEqual([[null]]);
      press(200, 180, [enough, 0]);
      expect(s.host.lift).toHaveBeenLastCalledWith('inside', { x: expect.closeTo(200 / zoom, 5), y: expect.closeTo(180 / zoom, 5) }, NONE);
      press(100, 100, [enough, 0]);
      expect(s.host.lift).toHaveBeenLastCalledWith('nw', expect.anything(), NONE);
      expect(s.host.lift).toHaveBeenCalledTimes(2);
      expect(s.host.select).not.toHaveBeenCalled();
    }
  });

  it('starts the handle that shows, from where it was pressed, also with a modifier held', () => {
    const s = selected();
    for (const [x, y, kind] of [[100, 100, 'nw'], [150, 100, 'n'], [200, 100, 'ne'], [200, 140, 'e'], [200, 180, 'se'], [150, 180, 's'], [100, 180, 'sw'], [100, 140, 'w'], [150, 70, 'rotate']] as const) {
      for (const held of [NONE, { ...NONE, shift: true }, { ...NONE, alt: true }, { ...NONE, ctrl: true }]) {
        s.press('mouse', x + 1, y - 1, [[9, 0]], held);
        expect(s.host.lift).toHaveBeenLastCalledWith(kind, { x: x + 1, y: y - 1 }, held);
      }
    }
    expect(s.host.select).not.toHaveBeenCalled();
    // Once lifted, the press is the float's.
    expect(s.controller.pressed).toBe(false);
  });

  it('goes by the coverage the outline runs along: a hole is outside, a faint middle inside', () => {
    const s = setup();
    const ring = radial(d => d < 100 && d > 60 ? 255 : 0);
    s.set(ring);
    s.press('mouse', 200, 150, [[10, 10]]);
    expect(s.host.lift).not.toHaveBeenCalled();
    expect(s.bounds()).toEqual({ x: 200, y: 150, w: 10, h: 10 });
    s.set(ring);
    s.press('mouse', 120, 150, [[10, 10]]);
    expect(s.host.lift).toHaveBeenCalledTimes(1);

    // Peaks at 40%: its ants run along 20%.
    s.set(radial(d => Math.max(0, Math.round(102 * (1 - d / 100)))));
    s.press('mouse', 200, 190, [[10, 10]]);
    expect(s.host.lift).toHaveBeenCalledTimes(2);
    expect(s.host.select).not.toHaveBeenCalled();
    s.press('mouse', 200, 210);
    expect(s.host.select.mock.calls).toEqual([[null]]);
  });

  it('with Ctrl or Cmd inside moves only the outline, a step at the end', () => {
    const s = selected(), ctrl = { ...NONE, ctrl: true };
    s.controller.pointerDown(s.inView(150, 140), 'mouse', ctrl);
    s.controller.pointerMove(s.inView(170.4, 145), ctrl);
    expect(s.controller.outlineOffset).toEqual({ x: 20, y: 5 });
    expect(s.controller.outlined!.bounds).toEqual({ x: 100, y: 100, w: 100, h: 80 });
    expect(s.host.select).not.toHaveBeenCalled();
    s.controller.pointerMove(s.inView(170.4, 145), { ...ctrl, shift: true });
    expect(s.controller.outlineOffset).toEqual({ x: 20, y: 0 });
    s.controller.pointerUp();
    expect(s.bounds()).toEqual({ x: 120, y: 100, w: 100, h: 80 });
    expect(s.controller.outlineOffset).toEqual({ x: 0, y: 0 });
    expect(s.host.lift).not.toHaveBeenCalled();
    // Back where it was is no step, and off the page ends it, which is said.
    s.host.select.mockClear();
    s.press('mouse', 150, 140, [[30, 30], [0, 0]], ctrl);
    expect(s.host.select).not.toHaveBeenCalled();
    s.press('mouse', 150, 140, [[-400, 0]], ctrl);
    expect(s.bounds()).toBeNull();
    expect(s.controller.message).toBe('Nothing is selected any more');
  });

  it('with Shift or Alt draws, and as a click costs nothing', () => {
    for (const held of [{ ...NONE, shift: true }, { ...NONE, alt: true }]) {
      const s = selected();
      s.press('mouse', 150, 140, [], held);
      s.press('mouse', 300, 50, [], held);
      s.press('mouse', 300, 50, [[2, 1]], held);
      expect(s.host.select).not.toHaveBeenCalled();
      s.press('mouse', 150, 140, [[20, 10]], held);
      expect(s.host.lift).not.toHaveBeenCalled();
      expect(s.bounds()).toEqual({ x: 150, y: 140, w: 20, h: 10 });
    }
  });

  it('by a first finger where its larger handles put something else only brings those up', () => {
    const s = selected();
    // 10 px beside the corner: outside of the mouse's handle, on the finger's.
    s.press('touch', 90, 100, [[40, 40]]);
    expect(s.controller.touchHandles).toBe(true);
    expect(s.host.lift).not.toHaveBeenCalled();
    expect(s.host.select).not.toHaveBeenCalled();
    s.press('touch', 90, 100, [[40, 40]]);
    expect(s.host.lift).toHaveBeenLastCalledWith('nw', { x: 90, y: 100 }, NONE);
    // A mouse is judged by what it saw, and gets its own from then on.
    s.press('mouse', 90, 100, [[10, 10]]);
    expect(s.host.lift).toHaveBeenCalledTimes(2);
    expect(s.controller.touchHandles).toBe(false);
    // One that means the same either way counts at once.
    s.press('touch', 150, 140, [[40, 0]]);
    expect(s.host.lift).toHaveBeenLastCalledWith('inside', { x: 150, y: 140 }, NONE);
  });

  it('starts from the document point it was on, though the view moves before it is a drag', () => {
    const s = selected();
    s.controller.pointerDown(s.inView(150, 140), 'mouse', NONE);
    s.at.panX += 40;
    s.controller.pointerMove(s.inView(150, 160), NONE);
    expect(s.host.lift).toHaveBeenLastCalledWith('inside', { x: 150, y: 140 }, NONE);
  });

  it('that finds nothing to lift stays with the controller, which is done with it', () => {
    const s = selected();
    s.host.lift.mockReturnValue(false);
    s.controller.pointerDown(s.inView(150, 140), 'mouse', NONE);
    expect(s.controller.pointerMove(s.inView(170, 140), NONE)).toBe(true);
    expect(s.controller.pressed).toBe(false);
    s.controller.pointerUp();
    expect(s.host.select).not.toHaveBeenCalled();
  });
});

describe('with the move tool', () => {
  it('every drag moves the pixels, and a click does nothing', () => {
    const s = setup();
    s.host.tool.mockReturnValue('move');
    s.set(s.box(100, 100, 100, 80));
    for (const [x, y] of [[150, 140], [100, 100], [200, 180], [150, 70], [380, 20], [-50, 400]] as const) {
      s.press('mouse', x, y);
      s.press('touch', x, y, [[8, 0]]);
      expect(s.host.lift).not.toHaveBeenCalled();
      s.press('touch', x, y, [[15, 0]], { ...NONE, ctrl: true });
      expect(s.host.lift).toHaveBeenLastCalledWith('inside', { x, y }, expect.anything());
      s.host.lift.mockClear();
    }
    expect(s.host.select).not.toHaveBeenCalled();
    expect(s.controller.key).toBe('');
  });
});

describe('what shows', () => {
  it('has handles with the select tool only, sized for the last pointer, redrawn when the view moves', () => {
    const s = setup();
    expect(s.controller.key).toBe('');
    s.set(s.box(100, 100, 100, 80));
    const mouse = s.controller.key;
    expect(mouse).not.toBe('');
    s.press('touch', 150, 140);
    const finger = s.controller.key;
    expect(finger).not.toBe(mouse);
    s.at.panX += 1;
    expect(s.controller.key).not.toBe(finger);
    s.host.tool.mockReturnValue('pencil');
    expect(s.controller.key).toBe('');
    s.host.tool.mockReturnValue('select');
    s.host.editable = () => false;
    expect(s.controller.key).toBe('');
  });

  it('gives the cursor for what a press would do', () => {
    const s = setup();
    const cursor = (x: number, y: number, held = NONE) => s.controller.cursorAt(s.inView(x, y), held);
    expect(cursor(150, 140)).toBe('crosshair');
    s.set(s.box(100, 100, 100, 80));
    expect(cursor(150, 140)).toBe('move');
    expect(cursor(150, 140, { ...NONE, ctrl: true })).toBe('move');
    expect(cursor(150, 140, { ...NONE, shift: true })).toBe('crosshair');
    expect(cursor(300, 140)).toBe('crosshair');
    expect(cursor(100, 100)).toBe('nwse-resize');
    expect(cursor(200, 140)).toBe('ew-resize');
    expect(cursor(150, 70)).toBe('grab');
    s.host.tool.mockReturnValue('move');
    expect(cursor(300, 10)).toBe('move');
  });

  it('says a message for a while, or until something else is selected', () => {
    const s = setup();
    s.set(s.box(100, 100, 100, 80));
    s.controller.say('This layer is hidden');
    expect([s.controller.message, s.controller.status]).toEqual(['This layer is hidden', 'This layer is hidden']);
    vi.advanceTimersByTime(4900);
    expect(s.controller.message).toBe('This layer is hidden');
    s.host.changed.mockClear();
    vi.advanceTimersByTime(200);
    expect(s.host.changed).toHaveBeenCalled();
    expect([s.controller.message, s.controller.status]).toEqual([null, '']);
    s.controller.say('This layer is hidden');
    s.press('mouse', 10, 10, [[30, 20]]);
    expect([s.controller.message, s.controller.status]).toEqual([null, 'Selected 30 by 20 pixels']);
    s.press('mouse', 300, 10);
    expect(s.controller.status).toBe('Nothing selected');
    vi.advanceTimersByTime(6000);
    expect(s.controller.status).toBe('Nothing selected');
    s.controller.reset();
    expect(s.controller.status).toBe('');
  });

  it('outlines a soft selection with its box as well, whose handles are not on the outline', () => {
    const s = setup();
    const ctx = document.createElement('canvas').getContext('2d')!;
    const strokeRect = vi.spyOn(ctx, 'strokeRect');
    s.set(rasterise(400, 300, ellipsePoints({ x: 100, y: 100, w: 100, h: 80 }), true));
    s.controller.draw(ctx);
    expect(strokeRect).toHaveBeenCalledWith(100, 100, 100, 80);
  });
});
