import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TransformManager } from '../src/transform/transform-manager.ts';
import { clickSlop } from '../src/transform/transform-types.ts';
import { makeCanvas } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { uprightView } from '../src/utils/view.ts';

const NONE = { shift: false, ctrl: false, alt: false };

/** A float of 20 × 10 at (40, 30), in a view at `zoom`. */
function float(options: ConstructorParameters<typeof TransformManager>[4] = {}, zoom = 1) {
  const image = new ImageData(20, 10);
  image.data.fill(255);
  return new TransformManager(image, { x: 40, y: 30, w: 20, h: 10 }, makeCanvas(400, 300), uprightView(zoom, 0, 0), options);
}
const box = (tm: TransformManager) => [tm.x, tm.y, tm.width, tm.height, tm.rotation];

beforeEach(() => { installPixelCanvas(); });
afterEach(() => { vi.restoreAllMocks(); });

describe('a drag taken up by grab', () => {
  it('does what it is told from anywhere, whatever lies there', () => {
    // On a corner, on ✓, and far away: a move all the same.
    const tm = float();
    const button = (() => { for (let x = 0; x < 200; x++) for (let y = 0; y < 100; y++) if (tm.hitKind({ x, y }) === 'commit') return { x, y }; })()!;
    for (const from of [{ x: 40, y: 30 }, button, { x: 300, y: 200 }]) {
      const moved = float();
      moved.grab('inside', from, NONE);
      moved.onPointerMove({ x: from.x + 7, y: from.y - 3 }, NONE);
      expect(box(moved)).toEqual([47, 27, 20, 10, 0]);
      expect(moved.onPointerUp({ x: from.x + 7, y: from.y - 3 })).toBeNull();
    }
    const wider = float();
    wider.grab('se', { x: 61, y: 41 }, NONE);
    wider.onPointerMove({ x: 71, y: 41 }, NONE);
    expect(box(wider)).toEqual([40, 30, 30, 10, 0]);
    const turned = float();
    turned.grab('rotate', { x: 50, y: 0 }, NONE);
    turned.onPointerMove({ x: 85, y: 35 }, NONE);
    expect(turned.rotation).toBeCloseTo(90, 5);
  });

  it('on a handle with Alt resizes about the middle, with Shift too evenly, also when turned or turned inside out', () => {
    const resize = (tm: TransformManager, handle: 'se' | 'nw' | 'w', dx: number, dy: number, held: Partial<typeof NONE>) => {
      tm.grab(handle, { x: 0, y: 0 }, { ...NONE, ...held });
      tm.onPointerMove({ x: dx, y: dy }, { ...NONE, ...held });
      return tm;
    };
    expect(box(resize(float(), 'se', 10, 3, { alt: true }))).toEqual([30, 27, 40, 16, 0]);
    expect(box(resize(float(), 'nw', -10, 0, { alt: true, shift: true }))).toEqual([30, 25, 40, 20, 0]);
    expect(box(resize(float(), 'w', 5, 9, { alt: true }))).toEqual([45, 30, 10, 10, 0]);
    // Past the middle is a flip in place.
    const flipped = resize(float(), 'w', 20, 0, { alt: true });
    expect([box(flipped), flipped.flipH]).toEqual([[40, 30, 20, 10, 0], true]);
    const turned = float();
    turned.rotation = 90;
    resize(turned, 'se', -3, 10, { alt: true });
    expect([turned.x + turned.width / 2, turned.y + turned.height / 2]).toEqual([expect.closeTo(50, 6), expect.closeTo(35, 6)]);
    expect([turned.width, turned.height]).toEqual([expect.closeTo(40, 6), expect.closeTo(16, 6)]);
    // Alt let go of on the way: the opposite edge stays put instead.
    turned.onPointerMove({ x: -3, y: 10 }, NONE);
    expect([turned.width, turned.height]).toEqual([expect.closeTo(30, 6), expect.closeTo(13, 6)]);
  });

  it('with Ctrl on a corner is a warp, on a side a skew', () => {
    const warped = float();
    warped.grab('ne', { x: 60, y: 30 }, { ...NONE, ctrl: true });
    warped.onPointerMove({ x: 60, y: 20 }, { ...NONE, ctrl: true });
    expect(warped.getBounds()).toMatchObject({ y: 20 });
    expect(warped.hasChanged()).toBe(true);
    const skewed = float();
    skewed.grab('n', { x: 50, y: 30 }, { ...NONE, ctrl: true });
    skewed.onPointerMove({ x: 55, y: 30 }, { ...NONE, ctrl: true });
    expect(skewed.skewX).not.toBe(0);
  });
});

describe('a float without handles, for the move tool', () => {
  it('is moved from anywhere but its buttons, and put down by those alone', () => {
    const tm = float({ handles: false });
    expect(tm.showHandles).toBe(false);
    for (const at of [{ x: 40, y: 30 }, { x: 50, y: 30 }, { x: 50, y: 35 }, { x: 50, y: 0 }, { x: 300, y: 200 }]) {
      expect(tm.hitKind(at)).toBe('inside');
      expect(tm.getCursor(at)).toBe('move');
      tm.onPointerDown(at, NONE);
      expect(tm.onPointerUp(at)).toBeNull();
    }
    const shown = float();
    // The buttons are where they are with handles, and have the hand.
    for (let y = 0; y < 100; y += 2) {
      for (let x = 0; x < 200; x += 2) {
        const kind = shown.hitKind({ x, y }), isButton = kind === 'commit' || kind === 'cancel';
        expect(tm.hitKind({ x, y })).toBe(isButton ? kind : 'inside');
        expect(tm.getCursor({ x, y })).toBe(isButton ? shown.getCursor({ x, y }) : 'move');
      }
    }
  });

  it('moves only past the pointer\'s slop on the screen, then all the way from the press', () => {
    for (const [type, slop] of [['mouse', 3], ['pen', 10], ['touch', 10]] as const) {
      expect(clickSlop(type)).toBe(slop);
      for (const zoom of [0.2, 1, 5]) {
        const tm = float({ handles: false }, zoom);
        tm.onPointerDown({ x: 50, y: 35 }, NONE, clickSlop(type));
        expect(tm.onPointerMove({ x: 50 + (slop - 0.5) / zoom, y: 35 }, NONE)).toBe(false);
        expect(tm.hasChanged()).toBe(false);
        expect(tm.onPointerUp({ x: 50 + (slop - 0.5) / zoom, y: 35 })).toBeNull();
        tm.onPointerDown({ x: 50, y: 35 }, NONE, clickSlop(type));
        tm.onPointerMove({ x: 50 + 20 / zoom, y: 35 }, NONE);
        expect(tm.x).toBe(40 + Math.round(20 / zoom));
      }
    }
  });

  it('draws neither handles nor the one that turns it, and has them back with the select tool', () => {
    const tm = float({ handles: false });
    const arcs = vi.spyOn(tm as any, 'renderPreview');
    tm.showHandles = false;
    expect(arcs).not.toHaveBeenCalled();
    tm.showHandles = true;
    expect(arcs).toHaveBeenCalledTimes(1);
    expect(tm.hitKind({ x: 40, y: 30 })).toBe('nw');
    expect(tm.hitKind({ x: 300, y: 200 })).toBe('outside');
  });
});

describe('what a float has become', () => {
  it('is a whole-pixel move until it is reshaped', () => {
    const tm = float();
    expect([tm.hasChanged(), tm.wholePixelMove()]).toEqual([false, { x: 0, y: 0 }]);
    tm.nudge(3, -10);
    expect([tm.hasChanged(), tm.wholePixelMove()]).toEqual([true, { x: 3, y: -10 }]);
    tm.nudge(-3, 10);
    expect(tm.hasChanged()).toBe(false);
    tm.nudge(0.5, 0);
    expect(tm.wholePixelMove()).toBeNull();
    tm.nudge(-0.5, 0);
    tm.flipH = true;
    expect([tm.hasChanged(), tm.wholePixelMove()]).toEqual([true, null]);
  });

  it('is nothing for a corner grabbed with Ctrl and let go of where it was', () => {
    const tm = float();
    tm.onPointerDown({ x: 60, y: 30 }, { ...NONE, ctrl: true });
    tm.onPointerUp({ x: 60, y: 30 });
    expect(tm.hasChanged()).toBe(false);
  });
});

describe('the coverage a float was cut out with', () => {
  it('comes out where and as the pixels do, within the region asked for', () => {
    const image = new ImageData(20, 10);
    for (let i = 0; i < 200; i++) image.data[i * 4 + 3] = i;
    const alpha = (out: ImageData) => Array.from({ length: out.width * out.height }, (_, i) => out.data[i * 4 + 3]);
    const moved = float();
    moved.nudge(-45, 5);
    // From (-5, 35): what is on the page of it.
    const out = moved.commitCoverage(image, { x: 0, y: 35, w: 15, h: 10 });
    expect([out.width, out.height]).toEqual([15, 10]);
    expect(alpha(out)).toEqual(Array.from({ length: 150 }, (_, i) => Math.floor(i / 15) * 20 + 5 + i % 15));

    // Warped, by the code the pixels are warped by (without a GPU, here).
    const warped = float();
    warped.grab('ne', { x: 60, y: 30 }, { ...NONE, ctrl: true });
    warped.onPointerMove({ x: 60, y: 20 }, { ...NONE, ctrl: true });
    const full = new ImageData(20, 10);
    full.data.fill(255);
    const bounds = warped.getBounds();
    const layer = document.createElement('canvas');
    layer.width = layer.height = 100;
    warped.commit(layer);
    const pixels = layer.getContext('2d')!.getImageData(bounds.x, bounds.y, bounds.w, bounds.h);
    expect(alpha(warped.commitCoverage(full, bounds))).toEqual(alpha(pixels));
    expect(alpha(pixels).some(a => a > 0 && a < 255)).toBe(true);
  });
});
