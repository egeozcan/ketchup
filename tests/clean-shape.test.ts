import { describe, expect, it } from 'vitest';
import { adjusted, areaOf, beginNear, carriedOn, describeShape, endInSteps, nearlyRegular, outline, pathAlong, regular, type CleanShape } from '../src/engine/clean-shape.ts';
import type { PathPoint } from '../src/engine/stamp-stroke.ts';
import type { Point } from '../src/types.ts';
import { offSegment } from './drawn-figures.ts';

const DEGREE = Math.PI / 180;
const line = (dx: number, dy: number, sweep = 0): CleanShape => ({ kind: 'arc', from: { x: 100, y: 80 }, to: { x: 100 + dx, y: 80 + dy }, sweep });
const round = (kind: 'ellipse' | 'box', rx: number, ry: number, degrees = 0, way: 1 | -1 = 1, begin = 0): CleanShape & { kind: 'ellipse' | 'box' } =>
  ({ kind, x: 300, y: 200, rx, ry, angle: degrees * DEGREE, begin, way }) as never;
const sides = (corners: [number, number][], begin = 0): CleanShape & { kind: 'polygon' } => ({ kind: 'polygon', corners: corners.map(([x, y]) => ({ x, y })), begin });
const many = (n: number, r: number, degrees: number, way = 1) =>
  sides(Array.from({ length: n }, (_, i) => [300 + r * Math.cos(degrees * DEGREE + way * i * 2 * Math.PI / n), 200 + r * Math.sin(degrees * DEGREE + way * i * 2 * Math.PI / n)]));
const near = (a: Point, b: Point, within = 1e-9) => expect(Math.hypot(a.x - b.x, a.y - b.y), JSON.stringify([a, b])).toBeLessThan(within);
const angleOf = (a: Point, b: Point) => Math.atan2(b.y - a.y, b.x - a.x) / DEGREE;
/** How far an angle is from the nearest multiple of `step`, in degrees. */
const offStep = (angle: number, step: number) => Math.abs(angle - Math.round(angle / step) * step);

describe('an outline', () => {
  it('of a line is its two ends, and of one that has gone to nothing a point', () => {
    expect(outline(line(50, 20))).toEqual([{ x: 100, y: 80 }, { x: 150, y: 100 }]);
    expect(outline(line(0, 0))).toEqual([{ x: 100, y: 80 }]);
    expect(outline(line(0, 0, 2))).toEqual([{ x: 100, y: 80 }]);
  });

  it.each([1, -1, 3, -Math.PI, 5])('of an arc of %s rad has both ends, and nothing more than 0.05 px off it', sweep => {
    const points = outline(line(400, 90, sweep)), r = Math.hypot(400, 90) / (2 * Math.sin(Math.abs(sweep) / 2));
    expect([points[0], points.at(-1)]).toEqual([{ x: 100, y: 80 }, { x: 500, y: 170 }]);
    // Its middle: where the lines up from the middles of two of its chords would meet, here by its size.
    const turned = Math.atan2(90, 400) + (sweep > 0 ? 1 : -1) * Math.PI / 2, off = r * Math.cos(sweep / 2), middle = { x: 300 + off * Math.cos(turned), y: 125 + off * Math.sin(turned) };
    points.forEach((p, i) => {
      expect(Math.hypot(p.x - middle.x, p.y - middle.y)).toBeCloseTo(r, 8);
      if (i) expect(r - Math.hypot((p.x + points[i - 1].x) / 2 - middle.x, (p.y + points[i - 1].y) / 2 - middle.y)).toBeLessThanOrEqual(0.05);
    });
    // As far round as it says, and that way.
    const first = points[0], second = points[1], cross = (first.x - middle.x) * (second.y - middle.y) - (first.y - middle.y) * (second.x - middle.x);
    expect(Math.sign(cross)).toBe(Math.sign(sweep));
  });

  it.each([1, -1] as const)('of an ellipse goes round it from where it begins (%s)', way => {
    const points = outline(round('ellipse', 1600, 700, 30, way, 1));
    expect(points[0]).toEqual(points.at(-1));
    const onUnit = ({ x, y }: Point) => {
      const c = Math.cos(30 * DEGREE), s = Math.sin(30 * DEGREE), dx = x - 300, dy = y - 200;
      return { x: (dx * c + dy * s) / 1600, y: (dy * c - dx * s) / 700 };
    };
    near(onUnit(points[0]), { x: Math.cos(1), y: Math.sin(1) });
    points.forEach((p, i) => {
      const u = onUnit(p);
      expect(Math.hypot(u.x, u.y)).toBeCloseTo(1, 9);
      if (!i) return;
      const mid = onUnit({ x: (p.x + points[i - 1].x) / 2, y: (p.y + points[i - 1].y) / 2 });
      expect((1 - Math.hypot(mid.x, mid.y)) * 1600).toBeLessThanOrEqual(0.05);
    });
    expect(Math.sign(areaOf(points).area)).toBe(way);
  });

  it.each([1, -1] as const)('of a box has its corners, from where it begins and round to there (%s)', way => {
    const points = outline(round('box', 40, 20, 0, way, 0.5));
    expect(points).toEqual(way > 0
      ? [{ x: 300, y: 180 }, { x: 340, y: 180 }, { x: 340, y: 220 }, { x: 260, y: 220 }, { x: 260, y: 180 }, { x: 300, y: 180 }]
      : [{ x: 260, y: 200 }, { x: 260, y: 220 }, { x: 340, y: 220 }, { x: 340, y: 180 }, { x: 260, y: 180 }, { x: 260, y: 200 }]);
    // From a corner there is nothing before it.
    expect(outline(round('box', 40, 20, 0, way, 2))).toHaveLength(5);
  });

  it('begins at the point nearest to where the drawn line did', () => {
    const start = { x: 340, y: 230 }, box = round('box', 40, 20);
    near(outline({ ...box, begin: beginNear(box, start) })[0], { x: 340, y: 220 });
    const triangle = sides([[0, 0], [100, 0], [0, 100]]);
    near(outline({ ...triangle, begin: beginNear(triangle, { x: 60, y: 60 }) })[0], { x: 50, y: 50 });
    const ellipse = round('ellipse', 100, 40, 90);
    near(outline({ ...ellipse, begin: beginNear(ellipse, { x: 260, y: 200 }) })[0], { x: 260, y: 200 });
  });
});

describe('nearly regular', () => {
  it('is a line within 2° of level or upright, and the chord of an arc', () => {
    expect(nearlyRegular(line(200, 6))).toEqual(line(200, 0));
    expect(nearlyRegular(line(-6, -200))).toEqual(line(0, -200));
    expect(nearlyRegular(line(-200, -5, 2))).toEqual(line(-200, 0, 2));
    expect(nearlyRegular(line(200, 8))).toEqual(line(200, 8));
  });

  it('are boxes and ellipses within 6° of the page, and with sides that are nearly the same', () => {
    expect(nearlyRegular(round('box', 80, 40, 5.9))).toEqual(round('box', 80, 40));
    expect(nearlyRegular(round('box', 80, 40, 6.1))).toEqual(round('box', 80, 40, 6.1));
    expect(nearlyRegular(round('ellipse', 80, 40, 86))).toMatchObject({ angle: Math.PI / 2 });
    const circle = nearlyRegular(round('ellipse', 80, 73, 40)) as { rx: number; ry: number };
    expect(circle.rx).toBe(circle.ry);
    expect(circle.rx).toBeCloseTo(Math.sqrt(80 * 73), 9);
    expect(nearlyRegular(round('box', 80, 73, 40))).toMatchObject({ rx: 80, ry: 73 });
    const square = nearlyRegular(round('box', 80, 75, 40)) as { rx: number; ry: number };
    expect(square.rx).toBe(square.ry);
  });

  it('leaves any other figure as it is', () => {
    const triangle = many(3, 50, 88);
    expect(nearlyRegular(triangle)).toBe(triangle);
  });
});

describe('a figure that is held', () => {
  const FIGURES: Record<string, CleanShape> = {
    'a line': line(200, 60), 'an arc': line(200, 60, 2), 'an ellipse': round('ellipse', 120, 60, 25), 'a box': round('box', 120, 60, 25), 'a triangle': sides([[0, 0], [100, 10], [30, 90]]),
  };

  it.each(Object.entries(FIGURES))('is itself where it was taken hold of: %s', (_name, shape) => {
    const grab = outline(shape).at(-1)!, same = adjusted(shape, grab, grab);
    outline(same).forEach((p, i) => { near(p, outline(shape)[i], 1e-9); });
  });

  it.each(Object.entries(FIGURES))('goes along with what holds it, from wherever that is: %s', (name, shape) => {
    const end = outline(shape).at(-1)!, to = { x: end.x + 31, y: end.y - 22 };
    // Held where the line ends it is there all the time; some px beside, so much beside.
    near(outline(adjusted(shape, end, to)).at(-1)!, to, 1e-9);
    if (name === 'a line' || name === 'an arc') {
      expect(outline(adjusted(shape, end, to))[0]).toEqual({ x: 100, y: 80 });
      near(outline(adjusted(shape, { x: end.x + 5, y: end.y }, to)).at(-1)!, { x: to.x - 5, y: to.y });
    }
  });

  it('is turned and made larger about its middle, all of it alike', () => {
    const box = round('box', 100, 50, 20), grab = { x: 400, y: 200 }, to = { x: 300, y: 350 }, turned = adjusted(box, grab, to);
    expect(turned).toMatchObject({ x: 300, y: 200, begin: 0, way: 1 });
    if (turned.kind !== 'box') throw new Error();
    expect([turned.rx, turned.ry, turned.angle / DEGREE].map(v => +v.toFixed(9))).toEqual([150, 75, 110]);
    const triangle = sides([[0, 0], [90, 0], [0, 90]]), half = adjusted(triangle, { x: 0, y: 0 }, { x: 15, y: 15 });
    if (half.kind !== 'polygon') throw new Error();
    half.corners.forEach((p, i) => { near(p, [{ x: 15, y: 15 }, { x: 60, y: 15 }, { x: 15, y: 60 }][i]); });
  });

  it('is caught along the page as it is turned, and stays a circle or a square', () => {
    expect(adjusted(line(200, 50), { x: 0, y: 0 }, { x: 0, y: -46 })).toEqual(line(200, 0));
    expect(adjusted(round('box', 100, 50, 20), { x: 400, y: 200 }, { x: 400, y: 170 })).toMatchObject({ angle: 0 });
    const square = adjusted(round('box', 50, 50), { x: 350, y: 250 }, { x: 420, y: 230 }) as { rx: number; ry: number };
    expect(square.rx).toBeCloseTo(square.ry, 9);
  });

  it('of little height doesn\'t twitch where it is held at its side, nor goes to nothing at its middle', () => {
    const thin = round('ellipse', 200, 15), moved = adjusted(thin, { x: 300, y: 185 }, { x: 300, y: 170 }) as { rx: number };
    expect(moved.rx).toBeCloseTo(230, 6);
    const gone = adjusted(round('ellipse', 100, 100), { x: 400, y: 200 }, { x: 300, y: 200 }) as { rx: number };
    expect(gone.rx).toBeCloseTo(0.5, 9);
    expect(outline(adjusted(round('ellipse', 100, 60), { x: 300, y: 200 }, { x: 330, y: 200 })).every(p => Number.isFinite(p.x + p.y))).toBe(true);
  });
});

describe('a regular figure', () => {
  it('of a line or an arc lies in steps of 15°, with its end nearest to where that is held', () => {
    for (const sweep of [0, 1.5]) {
      const { from, to } = regular(line(200, 60, sweep)) as { from: Point; to: Point };
      expect(from).toEqual({ x: 100, y: 80 });
      expect(angleOf(from, to)).toBeCloseTo(15, 9);
      expect((to.x - 300) * Math.cos(15 * DEGREE) + (to.y - 140) * Math.sin(15 * DEGREE)).toBeCloseTo(0, 9);
    }
    expect(endInSteps({ x: 1, y: 2 }, { x: 90, y: 7 })).toEqual({ x: 90, y: 2 });
    expect(endInSteps({ x: 1, y: 2 }, { x: 3, y: -90 })).toEqual({ x: 1, y: -90 });
    expect(endInSteps({ x: 1, y: 2 }, { x: 1, y: 2 })).toEqual({ x: 1, y: 2 });
  });

  it('is a circle or a square as large', () => {
    expect(regular(round('ellipse', 90, 40, 33, -1, 1.2))).toEqual(round('ellipse', 60, 60, 33, -1, 1.2));
    expect(regular(round('box', 90, 40, 33))).toMatchObject({ kind: 'box', rx: 60, ry: 60, angle: expect.closeTo(30 * DEGREE, 9) });
    const square = regular(sides([[0, 0], [100, 10], [110, 90], [-5, 100]], 1.5)) as { rx: number; ry: number; angle: number };
    expect(square).toMatchObject({ kind: 'box', begin: 1.5, way: 1 });
    expect(square.rx).toBe(square.ry);
    expect(4 * square.rx * square.ry).toBeCloseTo(areaOf([{ x: 0, y: 0 }, { x: 100, y: 10 }, { x: 110, y: 90 }, { x: -5, y: 100 }]).area, 6);
    expect(offStep(square.angle / DEGREE, 15)).toBeLessThan(1e-9);
    // Its first corner is still the first.
    near(outline({ ...square, begin: 0 } as never)[0], { x: 0, y: 0 }, 12);
  });

  it.each([3, 5, 6, 7, 8])('of %s sides has them equal, in steps of 15° from lying on one or standing on a corner', n => {
    for (const way of [1, -1]) {
      for (let degrees = 0; degrees < 360; degrees += 7) {
        const drawn = many(n, 100, degrees, way);
        drawn.corners.forEach((p, i) => { Object.assign(p, { x: p.x + 5 * Math.sin(i * 9), y: p.y + 5 * Math.cos(i * 7) }); });
        const { corners } = regular(drawn) as CleanShape & { kind: 'polygon' }, middle = areaOf(corners);
        expect(middle.area).toBeCloseTo(areaOf(drawn.corners).area, 5);
        const lengths = corners.map((p, i) => Math.hypot(p.x - corners[(i + 1) % n].x, p.y - corners[(i + 1) % n].y));
        expect(Math.max(...lengths) - Math.min(...lengths)).toBeLessThan(1e-9);
        // Each corner is near its own, so none goes round.
        corners.forEach((p, i) => { near(p, drawn.corners[i], 2 * 100 * Math.sin(8.5 * DEGREE) + 10); });
        const lies = corners.map((p, i) => angleOf(p, corners[(i + 1) % n])), least = Math.min(...lies.map(angle => offStep(angle, 15)));
        expect(least).toBeLessThan(1e-9);
      }
    }
  });

  it('comes of one that is adjusted while it is regular: the same steps', () => {
    const triangle = many(3, 80, 95), grab = triangle.corners[0];
    const turned = regular(adjusted(triangle, grab, { x: grab.x - 30, y: grab.y })) as CleanShape & { kind: 'polygon' };
    expect(offStep(angleOf(turned.corners[0], turned.corners[1]), 15)).toBeLessThan(1e-9);
  });
});

describe('a line that goes on to where the pointer rests', () => {
  it('keeps its way, and ends beside that', () => {
    const on = carriedOn(line(200, 60), { x: 305, y: 138 }) as { from: Point; to: Point };
    expect(on.from).toEqual({ x: 100, y: 80 });
    expect(angleOf(on.from, on.to)).toBeCloseTo(angleOf({ x: 0, y: 0 }, { x: 200, y: 60 }), 9);
    expect((on.to.x - 305) * 200 + (on.to.y - 138) * 60).toBeCloseTo(0, 6);
    // Level stays level, to the last bit.
    expect(carriedOn(line(-200, 0), { x: -104, y: 83 })).toMatchObject({ to: { x: -104, y: 80 } });
  });

  it('or round its circle, as an arc', () => {
    // From the top of a circle about (100, 180) a quarter round, and four pixels more.
    const arc = carriedOn({ kind: 'arc', from: { x: 100, y: 80 }, to: { x: 200, y: 180 }, sweep: Math.PI / 2 }, { x: 201, y: 184 });
    for (const p of outline(arc)) expect(Math.abs(Math.hypot(p.x - 100, p.y - 180) - 100)).toBeLessThan(2);
    expect((arc as { to: Point }).to).toMatchObject({ x: expect.closeTo(200, 9), y: expect.closeTo(184, 9) });
  });

  it('while a closed one is what it is', () => {
    const shape = round('ellipse', 90, 40, 33);
    expect(carriedOn(shape, { x: 0, y: 0 })).toBe(shape);
  });
});

describe('the way a brush goes along a figure', () => {
  const pen = (x: number, pressure: number, at = 0): PathPoint => ({ x, y: 0, pressure, timestamp: 1000 + at, tiltX: 40 * pressure, tiltY: 0, twist: (350 + 40 * pressure) % 360 });
  const middle = (path: PathPoint[]) => path.reduce((best, p) => (Math.abs(p.x - 200) < Math.abs(best.x - 200) ? p : best));

  it('is pressed, leant and as quick as the hand was at the same share of its way', () => {
    // Half of the samples lie in the first tenth: it goes by length, not by their number.
    const drawn = [...Array.from({ length: 10 }, (_, i) => pen(i, i / 100, i)), pen(50, 0.5, 100), pen(100, 1, 500)];
    const path = pathAlong(line(200, 0), drawn);
    expect(path[0]).toEqual({ ...pen(1, 0.01, 1), x: 100, y: 80 });
    expect(path.at(-1)).toEqual({ ...pen(100, 1, 500), x: 300, y: 80 });
    const half = middle(path);
    expect(half.pressure).toBeCloseTo(0.505, 2);
    expect(half.tiltX).toBeCloseTo(20, 0);
    // By way of 0.
    expect(half.twist).toBeCloseTo(10, 0);
    expect(half.timestamp - 1000).toBeGreaterThan(95);
    expect(half.timestamp - 1000).toBeLessThan(110);
    for (const [i, p] of path.entries()) if (i) {
      expect(p.x).toBeGreaterThan(path[i - 1].x);
      expect(p.timestamp).toBeGreaterThanOrEqual(path[i - 1].timestamp);
      expect(p.y).toBe(80);
    }
    expect(path.length).toBeGreaterThan(190);
  });

  it('is pressed all along: a lift doesn\'t make a hole, and a pen that says nothing presses', () => {
    const lifted = pathAlong(line(200, 0), [pen(0, 0.4), pen(40, 0.5), pen(50, 0), pen(60, 0.5), pen(100, 0.6)]);
    for (const { pressure } of lifted) expect(pressure).toBeGreaterThanOrEqual(0.4);
    for (const { pressure } of pathAlong(line(200, 0), [pen(0, 0), pen(100, 0)])) expect(pressure).toBe(1);
    for (const { pressure } of pathAlong(line(200, 0), [pen(7, 0.3)])) expect(pressure).toBe(0.3);
  });

  it('comes back to how it began where a closed figure does, over its last tenth', () => {
    const drawn = Array.from({ length: 101 }, (_, i) => pen(i, 0.2 + 0.7 * i / 100, i));
    for (const shape of [round('ellipse', 90, 40, 33), round('box', 90, 40, 33, 1, 0.5), many(5, 90, 10)]) {
      const path = pathAlong(shape, drawn);
      expect(path.at(-1)!.pressure).toBeCloseTo(path[0].pressure, 9);
      expect(path.at(-1)!.twist).toBeCloseTo(path[0].twist, 9);
      expect(Math.max(...path.map(p => p.pressure))).toBeCloseTo(0.83, 1);
      path.forEach((p, i) => { if (i) expect(Math.abs(p.pressure - path[i - 1].pressure)).toBeLessThan(0.08); });
      // Its points are the outline's, and lie between two of them where those are far apart.
      expect(path.filter(p => outline(shape).some(q => Math.hypot(p.x - q.x, p.y - q.y) < 1e-9)).length).toBeGreaterThanOrEqual(outline(shape).length);
    }
  });
});

it('is told by its name, with what Shift makes of it', () => {
  const said = (shape: CleanShape) => Object.values(describeShape(shape)).join(', ');
  expect([
    line(9, 9), line(9, 9, 1), round('ellipse', 9, 5), round('ellipse', 9, 9), round('box', 9, 5), round('box', 9, 9), ...[3, 4, 5, 6, 7, 8].map(n => many(n, 9, 0)),
  ].map(said)).toEqual([
    'line, a, turns it in steps of 15°', 'arc, an, turns it in steps of 15°', 'ellipse, an, makes it a circle', 'circle, a, ',
    'rectangle, a, makes it a square', 'square, a, turns it in steps of 15°', 'triangle, a, makes it equilateral', 'four-sided figure, a, makes it a square',
    'pentagon, a, makes it regular', 'hexagon, a, makes it regular', 'heptagon, a, makes it regular', 'octagon, an, makes it regular',
  ]);
});
