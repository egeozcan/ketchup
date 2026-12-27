import { describe, expect, it } from 'vitest';
import {
  asSeen, asUpright, boxInView, isSquare, isUpright, laidAt, middleShown, mirrorAbout, offPixels, onPage, onPixels, pageBox, placed,
  shownShare, stepOf, toDocument, toView, turnAbout, uprightView, viewLinear, visibleRect, wrapAngle, zoomAbout, type View, type WholeView,
} from '../src/utils/view.ts';
import { Rng } from '../src/engine/rng.ts';
import type { Point } from '../src/types.ts';

const rng = new Rng(11);
const within = (from: number, to: number) => from + (to - from) * rng.next();
const SIZES = [[1019, 744], [1020, 744], [390, 611], [801, 801]] as const;
const anyView = (): View => ({
  zoom: 0.05 * 200 ** rng.next(), panX: within(-3000, 3000), panY: within(-3000, 3000), angle: wrapAngle(within(-360, 360)), mirrored: rng.next() < 0.5,
});
const near = (p: Point, q: Point, by = 1e-9) => Math.hypot(p.x - q.x, p.y - q.y) <= by;

describe('a view', () => {
  it('takes a point of the page to the screen and back', () => {
    for (let i = 0; i < 2000; i++) {
      const v = anyView(), p = { x: within(-5000, 5000), y: within(-5000, 5000) };
      expect(near(toDocument(v, toView(v, p)), p, 1e-9 * Math.max(1, 1 / v.zoom) * 10)).toBe(true);
    }
  });

  it('is exact at quarter turns: no pixel of the page leans by a hair', () => {
    for (const mirrored of [false, true]) for (const angle of [0, 90, 180, -90]) {
      const v = { ...uprightView(3, 17, -5), angle, mirrored }, { a, b, c, d } = viewLinear(v);
      for (const n of [a, b, c, d]) expect([0, 1, -1]).toContain(n);
      expect(Object.is(a, -0) || Object.is(b, -0) || Object.is(c, -0) || Object.is(d, -0)).toBe(false);
      expect(toDocument(v, toView(v, { x: 101, y: 57 }))).toEqual({ x: 101, y: 57 });
    }
  });

  it('mirrors first and then turns, clockwise', () => {
    expect(toView({ ...uprightView(1, 0, 0), angle: 90 }, { x: 10, y: 0 })).toEqual({ x: 0, y: 10 });
    expect(toView({ ...uprightView(1, 0, 0), mirrored: true }, { x: 10, y: 3 })).toEqual({ x: -10, y: 3 });
    expect(toView({ ...uprightView(2, 5, 0), angle: 90, mirrored: true }, { x: 10, y: 0 })).toEqual({ x: 5, y: -20 });
  });

  it('is upright or square only where it is so exactly', () => {
    expect([0, 90, -90, 180].map(angle => isSquare({ angle }))).toEqual([true, true, true, true]);
    expect([0.1, 89.9, 45].map(angle => isSquare({ angle }))).toEqual([false, false, false]);
    expect(isUpright({ angle: 0, mirrored: true })).toBe(false);
    expect([190, -180, 540, -190, -0, 360].map(wrapAngle)).toEqual([-170, 180, 180, 170, 0, 0]);
    expect(Object.is(wrapAngle(-360), 0)).toBe(true);
  });

  it('has the boxes that its corners say', () => {
    for (let i = 0; i < 500; i++) {
      const v = anyView(), [w, h] = [within(1, 4000), within(1, 4000)], [vw, vh] = SIZES[i % 4];
      const around = (points: Point[]) => {
        const xs = points.map(p => p.x), ys = points.map(p => p.y), x = Math.min(...xs), y = Math.min(...ys);
        return [x, y, Math.max(...xs) - x, Math.max(...ys) - y];
      };
      const corners = (x: number, y: number, w: number, h: number) => [{ x, y }, { x: x + w, y }, { x, y: y + h }, { x: x + w, y: y + h }];
      const same = (box: { x: number; y: number; w: number; h: number }, expected: number[], by: number) =>
        [box.x, box.y, box.w, box.h].forEach((n, k) => expect(Math.abs(n - expected[k])).toBeLessThan(by));
      same(pageBox(v, w, h), around(corners(0, 0, w, h).map(p => asSeen(v, p))), 1e-6);
      same(boxInView(v, { x: 30, y: -20, w, h }), around(corners(30, -20, w, h).map(p => toView(v, p))), 1e-6);
      same(visibleRect(v, vw, vh), around(corners(0, 0, vw, vh).map(p => toDocument(v, p))), 1e-5);
    }
  });

  it('keeps what is under the point it is turned, zoomed or mirrored about', () => {
    for (let i = 0; i < 500; i++) {
      const v = anyView(), at = { x: within(0, 1000), y: within(0, 700) }, p = toDocument(v, at);
      expect(near(toView(turnAbout(v, at, within(-400, 400)), p), at, 1e-6)).toBe(true);
      expect(near(toView(zoomAbout(v, at, within(0.1, 10)), p), at, 1e-6)).toBe(true);
      const mirrored = mirrorAbout(v, at.x), q = { x: within(0, 4000), y: within(0, 4000) }, before = toView(v, q), after = toView(mirrored, q);
      expect(near(after, { x: 2 * at.x - before.x, y: before.y }, 1e-6)).toBe(true);
    }
  });

  it('is after a thousand turns, zooms and mirrorings where it began', () => {
    const at = () => ({ x: within(0, 1000), y: within(0, 700) });
    let v = uprightView(1, 40, 30);
    const back: ((v: View) => View)[] = [];
    for (let i = 0; i < 1000; i++) {
      const p = at(), { angle, zoom } = v, kind = i % 3;
      if (kind === 0) { v = turnAbout(v, p, angle + within(-90, 90)); back.push(v => turnAbout(v, p, angle)); }
      if (kind === 1) { v = zoomAbout(v, p, Math.min(10, Math.max(0.1, zoom * within(0.7, 1.4)))); back.push(v => zoomAbout(v, p, zoom)); }
      if (kind === 2) { v = mirrorAbout(v, p.x); back.push(v => mirrorAbout(v, p.x)); }
    }
    for (const undo of back.reverse()) v = undo(v);
    expect(v.mirrored).toBe(false);
    expect(Math.abs(v.angle)).toBeLessThan(1e-9);
    expect(near({ x: v.panX, y: v.panY }, { x: 40, y: 30 }, 1e-4)).toBe(true);
  });

  /** As the canvas turns: from where rounding began, and onto whole pixels again. */
  const step = (from: WholeView, change: (v: View) => View) => onPixels(change(offPixels(from)));

  it('comes back to the very pixel, however it was turned, in views of any size', () => {
    for (const [w, h] of SIZES) {
      const middle = { x: w / 2, y: h / 2 }, first = uprightView(1, 137, -52);
      let now: WholeView = { view: first, dx: 0, dy: 0 };
      for (let i = 0; i < 4000; i++) {
        now = step(now, v => rng.next() < 0.1 ? mirrorAbout(v, middle.x) : turnAbout(v, middle, v.angle + (rng.next() < 0.5 ? 15 : -15)));
        if (isSquare(now.view)) expect([now.view.panX % 1, now.view.panY % 1].map(Math.abs)).toEqual([0, 0]);
      }
      now = step(now, v => turnAbout(v.mirrored ? mirrorAbout(v, middle.x) : v, middle, 0));
      expect(now.view).toEqual(first);
    }
  });

  it('for a square view has an upright one that shows the same for a view of the turned size', () => {
    for (const [w, h] of SIZES) for (const mirrored of [false, true]) for (const angle of [0, 90, 180, -90]) {
      const v = { ...uprightView(1.5, 33, 210), angle, mirrored }, { view, width, height } = asUpright(v, w, h), { a, b, c, d } = viewLinear(v);
      expect(isUpright(view)).toBe(true);
      expect([width, height]).toEqual(angle % 180 === 0 ? [w, h] : [h, w]);
      // The picture painted by it, laid on the view.
      const at = { x: laidAt(a, c, width, height), y: laidAt(b, d, width, height) };
      for (const p of [{ x: 0, y: 0 }, { x: 100, y: 10 }, { x: 7, y: 300 }]) {
        const q = toView(view, p);
        expect({ x: a * q.x + c * q.y + at.x, y: b * q.x + d * q.y + at.y }).toEqual(toView(v, p));
      }
    }
  });
});

describe('how much of the page is in view', () => {
  /** By sampling the view. */
  const counted = (v: View, w: number, h: number, vw: number, vh: number) => {
    let n = 0, x = 0, y = 0;
    for (let i = 0; i < 200; i++) for (let j = 0; j < 200; j++) {
      const p = toDocument(v, { x: (i + 0.5) / 200 * vw, y: (j + 0.5) / 200 * vh });
      if (p.x < 0 || p.y < 0 || p.x > w || p.y > h) continue;
      n++; x += p.x; y += p.y;
    }
    return { n, middle: { x: x / n, y: y / n } };
  };

  it('is the area of it there, relative to when it lies in the middle, at any angle', () => {
    for (let i = 0; i < 60; i++) {
      const [vw, vh] = SIZES[i % 4], w = within(100, 3000), h = within(100, 3000), zoom = within(0.2, 2);
      const v = placed({ ...anyView(), zoom }, { x: within(0, w), y: within(0, h) }, { x: vw / 2, y: vh / 2 });
      const there = counted(v, w, h, vw, vh), most = counted(placed(v, { x: w / 2, y: h / 2 }, { x: vw / 2, y: vh / 2 }), w, h, vw, vh);
      expect(shownShare(v, w, h, vw, vh)).toBeCloseTo(there.n / most.n, 1);
      if (!isSquare(v)) expect(near(middleShown(v, w, h, vw, vh), there.middle, Math.max(vw, vh) / zoom / 50)).toBe(true);
    }
  });

  it('is all of it for a page in the middle that is turned, and none for one out of sight', () => {
    for (const angle of [0, 90, 180, 17, -133]) {
      const v = placed({ ...uprightView(1, 0, 0), angle }, { x: 400, y: 300 }, { x: 510, y: 372 });
      expect(shownShare(v, 800, 600, 1019, 744)).toBeGreaterThan(0.99);
      expect(shownShare({ ...v, panX: v.panX + 3000 }, 800, 600, 1019, 744)).toBe(0);
    }
  });
});

describe('an arrow key', () => {
  const ARROWS = { ArrowRight: { x: 1, y: 0 }, ArrowDown: { x: 0, y: 1 }, ArrowLeft: { x: -1, y: 0 }, ArrowUp: { x: 0, y: -1 } };

  it('goes along the axis of the page that lies nearest to it, and at 45° along the one clockwise', () => {
    for (const mirrored of [false, true]) for (let angle = -179; angle <= 180; angle++) for (const [key, arrow] of Object.entries(ARROWS)) {
      const v = { angle, mirrored }, step = stepOf(v, key)!;
      expect(Math.abs(step.x) + Math.abs(step.y)).toBe(1);
      const seen = asSeen(v, step), turned = Math.atan2(arrow.x * seen.y - arrow.y * seen.x, arrow.x * seen.x + arrow.y * seen.y) * 180 / Math.PI;
      expect(turned, `${key} at ${angle}°`).toBeGreaterThan(-45 + 1e-6);
      expect(turned, `${key} at ${angle}°`).toBeLessThan(45 + 1e-6);
    }
    expect(stepOf({ angle: 0, mirrored: false }, 'Enter')).toBeNull();
  });

  it('goes as it always did upright', () => {
    for (const [key, arrow] of Object.entries(ARROWS)) expect(stepOf({ angle: 0, mirrored: false }, key)).toEqual(arrow);
  });

  it('is back where it was after going there and back', () => {
    for (let angle = -179; angle <= 180; angle += 1) {
      const [right, left] = ['ArrowRight', 'ArrowLeft'].map(key => stepOf({ angle, mirrored: false }, key)!);
      expect([right.x + left.x, right.y + left.y]).toEqual([0, 0]);
    }
  });
});

describe('a vector', () => {
  it('on the screen and on the page are the inverse of each other, as long as they were', () => {
    for (let i = 0; i < 300; i++) {
      const v = anyView(), p = { x: within(-10, 10), y: within(-10, 10) }, seen = asSeen(v, p);
      expect(Math.hypot(seen.x, seen.y)).toBeCloseTo(Math.hypot(p.x, p.y), 9);
      expect(near(onPage(v, seen), p)).toBe(true);
    }
  });
});
