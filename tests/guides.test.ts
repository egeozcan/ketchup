// The geometry of perspective guides and grids (`engine/guides.ts`): where
// lines run, which plane a drag is on, and which lines are shown.
import { describe, expect, it } from 'vitest';
import {
  GUIDE_KINDS, MAX_GUIDE_POINT, MOST_GUIDE_LINES, NO_GUIDES, chooseFamily, ellipseIn, familiesAt, firstPlacement, guideLines, guideOf, horizonOf,
  mapUnit, maxGuideAngle, normalizeGuides, onLine, planeOf, quadBetween, withPlacement,
  type Guide, type GuideKind, type GuideLook, type Placement,
} from '../src/engine/guides';
import { Rng } from '../src/engine/rng';
import type { Point } from '../src/types';

const PAGE = { width: 2048, height: 1536 }, HORIZON = 0.45 * PAGE.height;
const DEGREE = Math.PI / 180;
const first = (kind: GuideKind, page = PAGE): Guide => ({ kind, ...firstPlacement(kind, page.width, page.height) });
const at = (p: Point, degrees: number, length = 300): Point => ({ x: p.x + length * Math.cos(degrees * DEGREE), y: p.y + length * Math.sin(degrees * DEGREE) });
const rng = (seed: number) => { const from = new Rng(seed); return () => from.next(); };
const distance = (p: Point, q: Point) => Math.hypot(p.x - q.x, p.y - q.y);
/** How far `p` is off the line through `a` and `b`. */
const offLine = (p: Point, a: Point, b: Point) => Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / distance(a, b);
const nameOf = (guide: Guide, from: Point, degrees: number) => planeOf(guide, from, at(from, degrees))?.name;

/** The planes that drags from `from` lie on, each with the whole degrees it goes from and to. */
function runs(guide: Guide, from: Point): string[] {
  const found: { name: string; from: number; to: number }[] = [];
  for (let degrees = 0; degrees < 180; degrees++) {
    const name = nameOf(guide, from, degrees + 0.5)!;
    // The other way along the same line it is the same plane.
    expect(nameOf(guide, from, degrees + 180.5)).toBe(name);
    if (found.at(-1)?.name === name) found.at(-1)!.to = degrees + 1;
    else found.push({ name, from: degrees, to: degrees + 1 });
  }
  return found.map(run => `${run.from}-${run.to} ${run.name}`);
}

describe('settings', () => {
  it('are off for anything that is none, with a kind and both switches ready', () => {
    for (const none of [undefined, null, 'one', 3, [], {}]) expect(normalizeGuides(none, 100, 100)).toEqual(NO_GUIDES);
    expect(guideOf(NO_GUIDES)).toBeNull();
  });

  it('have a first placement of the page as it is as soon as a kind is on, and not before', () => {
    const on = normalizeGuides({ on: true, kind: 'two' }, 1600, 1200);
    expect(on.placed).toEqual({ two: { points: [{ x: -800, y: 540 }, { x: 2400, y: 540 }], angle: 0, spacing: 0 } });
    expect(guideOf(on)).toEqual({ kind: 'two', ...on.placed.two });
    // It is the drawing's from there on.
    expect(normalizeGuides(on, 300, 200)).toEqual(on);
    expect(normalizeGuides({ ...on, on: false, kind: 'three' }, 1600, 1200).placed).toEqual(on.placed);
  });

  it('begin with something that can be drawn along', () => {
    expect(firstPlacement('one', 1600, 1200).points).toEqual([{ x: 800, y: 540 }]);
    expect(firstPlacement('three', 1600, 1200).points[2]).toEqual({ x: 800, y: 3540 });
    expect(firstPlacement('grid', 1600, 1200)).toEqual({ points: [{ x: 0, y: 0 }], angle: 0, spacing: 100 });
    expect(firstPlacement('isometric', 1200, 1600).spacing).toBe(100);
    expect(firstPlacement('grid', 40, 30).spacing).toBe(4);
    expect(firstPlacement('grid', 1, 1).spacing).toBe(4);
    for (const kind of GUIDE_KINDS) for (const [width, height] of [[1, 1], [16384, 64], [64, 16384], [4096, 3072]]) {
      const placement = firstPlacement(kind, width, height);
      expect(normalizeGuides({ on: true, kind, placed: { [kind]: placement } }, width, height).placed[kind]).toEqual(placement);
    }
  });

  it('leave out a placement that is damaged, and make it anew with its kind', () => {
    const good = firstPlacement('grid', 100, 100);
    const damaged: unknown[] = [
      null, 3, {}, { points: [], angle: 0, spacing: 8 }, { points: [{ x: 1 }], angle: 0, spacing: 8 }, { points: [{ x: NaN, y: 0 }], angle: 0, spacing: 8 },
      { points: [null], angle: 0, spacing: 8 }, { points: [{ x: 0, y: 0 }], angle: '3', spacing: 8 }, { points: [{ x: 0, y: 0 }], angle: 0 },
    ];
    for (const one of damaged) {
      const read = normalizeGuides({ on: false, kind: 'grid', placed: { one, grid: good, two: { ...good } } }, 100, 100);
      expect(read.placed).toEqual({ grid: good });
      expect(normalizeGuides({ on: true, kind: 'one', placed: { one } }, 100, 100).placed.one).toEqual(firstPlacement('one', 100, 100));
    }
  });

  it('bring every number into its range, and an angle to where the lines look the same', () => {
    const read = (kind: GuideKind, placement: Placement) => normalizeGuides({ placed: { [kind]: placement } }, 100, 100).placed[kind]!;
    expect(read('grid', { points: [{ x: 5e6, y: -5e6 }], angle: 0, spacing: 1 })).toEqual({ points: [{ x: 1e6, y: -1e6 }], angle: 0, spacing: 4 });
    expect(read('isometric', { points: [{ x: 0, y: 0 }], angle: 0, spacing: 1e9 }).spacing).toBe(1024);
    const angle = (kind: GuideKind, degrees: number) => read(kind, { ...firstPlacement(kind, 100, 100), angle: degrees }).angle;
    expect([90, 91, -90, -100, 180].map(a => angle('one', a))).toEqual([90, -89, -90, 80, 0]);
    expect([45, 46, -45, 90, 100].map(a => angle('grid', a))).toEqual([45, -44, -45, 0, 10]);
    expect([30, 31, -30, 90, 60].map(a => angle('isometric', a))).toEqual([30, -29, -30, -30, 0]);
    expect(angle('two', 12)).toBe(0);
    expect(GUIDE_KINDS.map(maxGuideAngle)).toEqual([90, 0, 0, 45, 30]);
    expect(Object.is(angle('grid', -90), 0)).toBe(true);
  });

  it('change the chosen kind alone', () => {
    const s = normalizeGuides({ on: true, kind: 'grid', placed: { one: firstPlacement('one', 100, 100) } }, 100, 100);
    const wider = withPlacement(s, { spacing: 50 });
    expect(wider.placed).toEqual({ one: s.placed.one, grid: { ...s.placed.grid, spacing: 50 } });
    expect(s.placed.grid!.spacing).toBe(6.25);
    expect(withPlacement({ ...NO_GUIDES }, { spacing: 50 })).toEqual(NO_GUIDES);
  });
});

describe('points on each other', () => {
  const places = [0, 1023.729, -1023.729, 0.1, 1 / 3, MAX_GUIDE_POINT, -MAX_GUIDE_POINT, MAX_GUIDE_POINT - 1.5, 999_999.123, -999_999.123];
  const close = [0, 0.4, 0.9985, 0.9995, 1, 1.0005];

  it('are put clear of those before them, where they stay', () => {
    for (const x of places) for (const y of [0, 768.31, MAX_GUIDE_POINT]) for (const by of close) for (const third of [0, 1, 1.5, 2, -1, by]) for (const kind of ['two', 'three'] as const) {
      const points = [{ x, y }, { x: x + by, y }, { x: x + third, y }].slice(0, kind === 'two' ? 2 : 3);
      const read = normalizeGuides({ on: true, kind, placed: { [kind]: { points, angle: 0, spacing: 0 } } }, 100, 100), guide = guideOf(read)!;
      expect(normalizeGuides(read, 100, 100)).toEqual(read);
      guide.points.forEach((p, i) => {
        expect(Math.abs(p.x)).toBeLessThanOrEqual(MAX_GUIDE_POINT);
        guide.points.slice(0, i).forEach(q => expect(distance(p, q)).toBeGreaterThanOrEqual(0.999));
      });
      for (const p of [{ x: 0, y: 0 }, { x: 512.5, y: 300 }, ...guide.points]) {
        for (const family of familiesAt(guide, p)) expect(Math.hypot(family.x, family.y)).toBeCloseTo(1, 12);
      }
      if (by === 0) expect(horizonOf(guide).along).toEqual({ x: 1, y: 0 });
    }
  });

  it('are left where they are at a distance', () => {
    const points = [{ x: 10, y: 20 }, { x: 10, y: 21 }, { x: 12.5, y: 20.5 }];
    expect(normalizeGuides({ kind: 'three', placed: { three: { points, angle: 0, spacing: 0 } } }, 100, 100).placed.three!.points).toEqual(points);
  });

  it('beside one that was put clear, the third is clear of both', () => {
    const p = { x: 50, y: 50 };
    expect(normalizeGuides({ placed: { three: { points: [p, p, p], angle: 0, spacing: 0 } } }, 100, 100).placed.three!.points).toEqual([p, { x: 51, y: 50 }, { x: 52, y: 50 }]);
  });
});

describe('lines through a point', () => {
  it('run where the kind has them', () => {
    const p = { x: 1024, y: 1400 };
    expect(familiesAt(first('one'), p)).toEqual([{ id: 'level', x: 1, y: 0 }, { id: 'across', x: 0, y: 1 }, { id: 'point1', x: 0, y: -1 }]);
    expect(familiesAt(first('grid'), p).map(f => f.id)).toEqual(['level', 'across']);
    expect(familiesAt(first('isometric'), p).map(f => Math.round(Math.atan2(f.y, f.x) / DEGREE))).toEqual([30, 90, 150]);
    expect(familiesAt({ ...first('isometric'), angle: 10 }, p).map(f => Math.round(Math.atan2(f.y, f.x) / DEGREE))).toEqual([40, 100, 160]);
    const three = familiesAt(first('three'), p);
    three.forEach((family, i) => expect(offLine(first('three').points[i], p, { x: p.x + family.x, y: p.y + family.y })).toBeLessThan(1e-9));
  });

  it('are across the line through two points, however they lie', () => {
    const guide: Guide = { kind: 'two', points: [{ x: 0, y: 0 }, { x: 300, y: 400 }], angle: 0, spacing: 0 };
    expect(horizonOf(guide)).toEqual({ along: { x: 0.6, y: 0.8 }, across: { x: -0.8, y: 0.6 } });
    expect(horizonOf({ ...guide, points: [...guide.points].reverse() })).toEqual(horizonOf(guide));
    expect(familiesAt(guide, { x: 900, y: 0 })[2]).toEqual({ id: 'across', x: -0.8, y: 0.6 });
    // One above the other: what is below is on the same side as with a horizon turned by a right angle.
    expect(horizonOf({ ...guide, points: [{ x: 5, y: 900 }, { x: 5, y: 0 }] })).toEqual(horizonOf({ ...first('one'), angle: 90 }));
  });

  it('take the family that a drag is nearest to, on both sides of every bisector', () => {
    for (const kind of GUIDE_KINDS) for (const p of [{ x: 300, y: 1100 }, { x: 1500, y: 200 }, { x: 1024, y: 1100 }]) {
      const guide = first(kind), ways = familiesAt(guide, p).map(f => Math.atan2(f.y, f.x) / DEGREE);
      for (let degrees = 0; degrees < 360; degrees += 0.5) {
        const off = ways.map(way => Math.abs(((degrees - way) % 180 + 270) % 180 - 90)), least = Math.min(...off);
        if (off.filter(o => o < least + 1e-6).length > 1) continue;
        const chosen = chooseFamily(guide, p, at(p, degrees, 8)), way = familiesAt(guide, p)[off.indexOf(least)];
        expect(chosen).toMatchObject({ x: way.x, y: way.y });
      }
    }
  });

  it('go whichever way the drag goes, from beside a point that they run to', () => {
    const guide = first('one'), from = { x: guide.points[0].x + 3, y: guide.points[0].y - 2 };
    expect(familiesAt(guide, from, 8).map(f => f.id)).toEqual(['level', 'across']);
    const way = chooseFamily(guide, from, at(from, 37), 8);
    expect(Math.atan2(way.y, way.x) / DEGREE).toBeCloseTo(37, 9);
    // On it there is no way to go by, either.
    expect(familiesAt(guide, guide.points[0]).map(f => f.id)).toEqual(['level', 'across']);
    expect(chooseFamily(guide, from, at(from, 2), 1)).toMatchObject({ x: 1, y: 0 });
  });

  it('keep what is put on them to within a millionth of a pixel, whatever the page and however far the points', () => {
    const next = rng(7);
    for (const [width, height] of [[2048, 1536], [16384, 64], [64, 16384], [16384, 16384]]) {
      for (let i = 0; i < 3000; i++) {
        const far = 10 ** (6 * next()) * (next() < 0.5 ? -1 : 1), point = { x: far, y: (next() - 0.5) * 2 * MAX_GUIDE_POINT * next() };
        const guide = guideOf(normalizeGuides({ on: true, kind: 'one', placed: { one: { points: [point], angle: 0, spacing: 0 } } }, width, height))!;
        const from = { x: next() * width, y: next() * height }, way = familiesAt(guide, from).at(-1)!;
        const on = onLine(from, way, { x: next() * width, y: next() * height });
        expect(offLine(on, from, guide.points[0])).toBeLessThan(1e-6);
      }
    }
  });
});

describe('planes', () => {
  it('are found by the direction of the drag, as the table of the plan has them', () => {
    const { width } = PAGE, below = { x: 600, y: 1100 }, above = { x: 600, y: 400 };
    expect(runs(first('one'), below)).toEqual(['0-90 Facing wall', '90-136 Side wall', '136-180 Floor']);
    expect(runs(first('one'), above)).toEqual(['0-34 Ceiling', '34-90 Side wall', '90-180 Facing wall']);
    // Right of the point it is the mirror image.
    expect(runs(first('one'), { x: width - 600, y: 1100 })).toEqual(['0-44 Floor', '44-90 Side wall', '90-180 Facing wall']);
    expect(runs(first('one'), { x: width - 600, y: 400 })).toEqual(['0-90 Facing wall', '90-146 Side wall', '146-180 Ceiling']);
    for (const kind of ['two', 'three'] as const) {
      expect(runs(first(kind), { x: 1024, y: 1100 })).toEqual(['0-11 Floor', '11-90 Wall to point 1', '90-169 Wall to point 2', '169-180 Floor']);
      expect(runs(first(kind), { x: 1024, y: 400 })).toEqual(['0-8 Ceiling', '8-90 Wall to point 2', '90-172 Wall to point 1', '172-180 Ceiling']);
    }
    expect(runs(first('isometric'), { x: 7, y: 9 })).toEqual(['0-30 Top', '30-90 Left side', '90-150 Right side', '150-180 Top']);
    expect(nameOf(first('grid'), below, 20)).toBeNull();
  });

  it('have no floor on the horizon', () => {
    for (const kind of ['one', 'two', 'three'] as const) for (const x of [600, 1024.5, 1500]) {
      expect(runs(first(kind), { x, y: HORIZON }).filter(run => /Floor|Ceiling/.test(run))).toEqual([]);
    }
  });

  it('are named by the points and the horizon as they lie', () => {
    const upright: Guide = { ...first('one'), angle: 90 };
    // A page turned to the right: what was below the horizon is left of it.
    expect(runs(upright, { x: 200, y: 200 }).some(run => run.endsWith('Floor'))).toBe(true);
    expect(runs(upright, { x: 1800, y: 200 }).some(run => run.endsWith('Ceiling'))).toBe(true);
    const crossed: Guide = { ...first('two'), points: [...first('two').points].reverse() };
    expect(runs(crossed, { x: 1024, y: 1100 })).toEqual(['0-11 Floor', '11-90 Wall to point 2', '90-169 Wall to point 1', '169-180 Floor']);
  });

  it('leave out those to a point that the drag begins on, where all their lines are one', () => {
    const one = first('one'), two = first('two');
    expect(runs(one, one.points[0])).toEqual(['0-180 Facing wall']);
    expect(planeOf(one, { x: one.points[0].x + 5, y: one.points[0].y }, at(one.points[0], 130), 8)!.name).toBe('Facing wall');
    expect(planeOf(two, two.points[0], at(two.points[0], 30))!.name).toBe('Wall to point 2');
    expect(planeOf(one, { x: 5, y: 5 }, { x: 5, y: 5 })).toBeNull();
  });
});

describe('figures', () => {
  const key = (guide: Guide, a: Point, b: Point) => planeOf(guide, a, b)!.families.map(f => f.id).sort().join();

  it('have their sides along both families, and so through the points', () => {
    const next = rng(3);
    for (const kind of GUIDE_KINDS) {
      let figures = 0;
      for (let i = 0; i < 400; i++) {
        const guide = first(kind), a = { x: next() * PAGE.width, y: next() * PAGE.height }, b = { x: next() * PAGE.width, y: next() * PAGE.height };
        const plane = planeOf(guide, a, b)!, quad = quadBetween(guide, plane, a, b, PAGE);
        if (!quad) continue;
        figures++;
        expect(quad[0]).toMatchObject(a);
        expect(quad[2]).toMatchObject(b);
        plane.families.forEach(({ id }, side) => {
          for (const [p, q] of side === 0 ? [[0, 1], [3, 2]] : [[0, 3], [1, 2]]) {
            if (distance(quad[p], quad[q]) < 1) continue;
            const there = familiesAt(guide, quad[p]).find(f => f.id === id)!;
            expect(offLine(quad[q], quad[p], { x: quad[p].x + 1000 * there.x, y: quad[p].y + 1000 * there.y })).toBeLessThan(1e-5);
          }
        });
      }
      expect(figures).toBeGreaterThan(200);
    }
  });

  it('can each be drawn from two of their corners, and from the others lie elsewhere', () => {
    const next = rng(11), guides = [first('one'), first('two'), first('three'), first('isometric')];
    for (const guide of guides) {
      let boxes = 0;
      for (let i = 0; i < 4000; i++) {
        const a = { x: next() * PAGE.width, y: next() * PAGE.height }, families = familiesAt(guide, a), f = families[i % 3], g = families[(i + 1) % 3];
        const b = onLine(a, f, { x: a.x + (next() - 0.5) * 900, y: a.y + (next() - 0.5) * 900 }), d = onLine(a, g, { x: a.x + (next() - 0.5) * 900, y: a.y + (next() - 0.5) * 900 });
        const way = (id: string, p: Point) => familiesAt(guide, p).find(family => family.id === id)!;
        const g2 = way(g.id, b), f2 = way(f.id, d), under = g2.x * f2.y - g2.y * f2.x, t = ((d.x - b.x) * f2.y - (d.y - b.y) * f2.x) / under;
        const c = { x: b.x + t * g2.x, y: b.y + t * g2.y }, all = [a, b, c, d];
        // Both of its families have to be the same way round at each corner, as they are where it is before the points and not across the horizon.
        if (all.some(p => p.x < 0 || p.x > PAGE.width || p.y < 0 || p.y > PAGE.height) || distance(a, b) < 5 || distance(a, d) < 5) continue;
        if (guide.kind !== 'isometric' && all.some(p => (p.y > HORIZON) !== (a.y > HORIZON))) continue;
        if (guide.kind === 'one' && all.some(p => (p.x > PAGE.width / 2) !== (a.x > PAGE.width / 2))) continue;
        boxes++;
        const own = [f.id, g.id].sort().join();
        expect([[a, c], [b, d], [c, a], [d, b]].filter(([p, q]) => key(guide, p, q) === own)).toHaveLength(2);
      }
      expect(boxes).toBeGreaterThan(500);
    }
  });

  it('go over into the next plane without a jump', () => {
    for (const [kind, from] of [['one', { x: 600, y: 1100 }], ['one', { x: 1500, y: 400 }], ['two', { x: 1024, y: 1100 }], ['three', { x: 1024, y: 400 }], ['isometric', { x: 9, y: 9 }], ['grid', { x: 9, y: 9 }]] as const) {
      const guide = first(kind);
      let last: Point[] | null = null, most = 0;
      for (let k = 0; k <= 36_000; k++) {
        const b = at(from, k / 100), quad = quadBetween(guide, planeOf(guide, from, b)!, from, b, PAGE)!;
        const sides = [quad[1], quad[3]];
        if (last) {
          const [p, q] = last, moved = Math.min(Math.max(distance(p, sides[0]), distance(q, sides[1])), Math.max(distance(p, sides[1]), distance(q, sides[0])));
          most = Math.max(most, moved);
        }
        last = sides;
      }
      expect(most).toBeGreaterThan(0);
      expect(most).toBeLessThan(0.7);
    }
  });

  it('are none behind the points, beyond the horizon or far away', () => {
    const two = first('two'), a = { x: 1024, y: 900 }, floor = planeOf(two, a, at(a, 3))!;
    expect(floor.name).toBe('Floor');
    expect(quadBetween(two, floor, a, { x: 1400, y: 950 }, PAGE)).not.toBeNull();
    expect(quadBetween(two, floor, a, { x: 1400, y: HORIZON - 1 }, PAGE)).toBeNull();
    expect(quadBetween(two, floor, a, { x: 1400, y: HORIZON }, PAGE)).toBeNull();
    // A corner that would lie behind the scene, though both that were dragged are before it.
    const { points: [, right] } = two;
    expect(quadBetween(two, floor, a, { x: right.x + 400, y: 800 }, PAGE)).not.toBeNull();
    expect(quadBetween(two, floor, a, { x: right.x + 400, y: 700 }, PAGE)).toBeNull();
    // On the very point that its sides run to.
    const one = first('one'), wall = planeOf(one, { x: 600, y: 1100 }, { x: 500, y: 1200 })!;
    expect(quadBetween(one, wall, { x: 600, y: 1100 }, one.points[0], PAGE)).toBeNull();
    // Eight times the page away.
    const grid = first('grid'), plane = planeOf(grid, a, at(a, 20))!;
    expect(quadBetween(grid, plane, a, { x: 1024 + 8 * 2048, y: 900 }, PAGE)).not.toBeNull();
    expect(quadBetween(grid, plane, a, { x: 1025 + 8 * 2048, y: 900 }, PAGE)).toBeNull();
  });

  it('are equal-sided only where a pixel is as long along one side as along the other', () => {
    const a = { x: 700, y: 1100 };
    const sides = (guide: Guide, degrees: number, equal: boolean) => {
      const b = at(a, degrees), q = quadBetween(guide, planeOf(guide, a, b)!, a, b, PAGE, equal)!;
      return [distance(q[0], q[1]), distance(q[0], q[3]), planeOf(guide, a, q[2])!.name];
    };
    for (const [guide, degrees] of [[{ ...first('grid'), angle: 20 }, 100], [first('isometric'), 10], [first('isometric'), -70], [first('isometric'), 100], [first('one'), 20]] as const) {
      const [along, across, name] = sides(guide, degrees, false), [one, other, same] = sides(guide, degrees, true);
      expect(one).toBeCloseTo(other as number, 9);
      expect(one).toBeCloseTo(Math.max(along as number, across as number), 9);
      expect(same).toBe(name);
    }
    for (const [guide, degrees] of [[first('one'), 120], [first('one'), 170], [first('two'), 3], [first('three'), 60]] as const) {
      expect(sides(guide, degrees, true)).toEqual(sides(guide, degrees, false));
    }
  });

  it('hold an ellipse that touches the middles of their sides as the scene has them', () => {
    const next = rng(5);
    for (const kind of GUIDE_KINDS) for (let i = 0; i < 60; i++) {
      const guide = first(kind), a = { x: next() * PAGE.width, y: next() * PAGE.height }, b = { x: next() * PAGE.width, y: next() * PAGE.height };
      const quad = quadBetween(guide, planeOf(guide, a, b)!, a, b, PAGE);
      if (!quad) continue;
      const map = mapUnit(quad), points = ellipseIn(quad), [p, q, r, s] = quad, size = Math.max(distance(p, r), distance(q, s));
      expect(map(0, 0)).toMatchObject({ x: p.x, y: p.y });
      expect(distance(map(1, 1), r)).toBeLessThan(1e-9 * size);
      // Its middle is where the diagonals cross, and straight lines stay straight.
      expect(offLine(map(0.5, 0.5), p, r)).toBeLessThan(1e-6);
      if (distance(q, s) > 1) expect(offLine(map(0.5, 0.5), q, s)).toBeLessThan(1e-6);
      expect(offLine(map(0.3, 0.2), map(0.1, 0.2), map(0.95, 0.2)) || 0).toBeLessThan(1e-6);
      const near = (m: Point) => Math.min(...points.map((from, k) => {
        const to = points[(k + 1) % points.length], length = distance(from, to) || 1, along = Math.max(0, Math.min(1, ((m.x - from.x) * (to.x - from.x) + (m.y - from.y) * (to.y - from.y)) / length ** 2));
        return distance(m, { x: from.x + along * (to.x - from.x), y: from.y + along * (to.y - from.y) });
      }));
      for (const [u, v] of [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]]) expect(near(map(u, v))).toBeLessThan(1e-6);
      // Everywhere else it is within a twentieth of a pixel, and with no more points than that takes.
      for (let k = 0; k < 200; k++) expect(near(map(0.5 + 0.5 * Math.cos(k), 0.5 + 0.5 * Math.sin(k)))).toBeLessThan(0.05);
      expect(points.length).toBeLessThan(1500);
    }
  });

  it('are flat where the drag is along a line, with nothing in them that is no number', () => {
    const one = first('one'), a = { x: 600, y: 1100 }, way = familiesAt(one, a)[2];
    for (const b of [{ x: a.x + 300 * way.x, y: a.y + 300 * way.y }, { x: a.x, y: 1300 }, { x: 900, y: a.y }]) {
      const quad = quadBetween(one, planeOf(one, a, b)!, a, b, PAGE)!;
      for (const p of [...quad, ...ellipseIn(quad)]) {
        expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
        expect(offLine(p, a, b)).toBeLessThan(1e-6);
      }
    }
  });
});

describe('lines to show', () => {
  /** What a view of this size sees with its middle over `middle`, turned by so many degrees. */
  const look = (page: { width: number; height: number }, scale: number, middle: Point, degrees = 0, view = { w: 1019, h: 744 }): GuideLook => {
    const c = Math.cos(degrees * DEGREE) / scale, s = Math.sin(degrees * DEGREE) / scale;
    const seen = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => ({ x: middle.x + (x * view.w * c - y * view.h * s) / 2, y: middle.y + (x * view.w * s + y * view.h * c) / 2 }));
    return { page, seen, scale, apart: 24 };
  };
  const within = (p: Point, page: { width: number; height: number }) => p.x > -1e-6 && p.y > -1e-6 && p.x < page.width + 1e-6 && p.y < page.height + 1e-6;
  const big = { width: 4096, height: 3072 };
  /** With the points on the page. */
  const inside = (kind: GuideKind, page = big): Guide => ({ ...first(kind, page), points: [{ x: 1500, y: 1400 }, { x: 2300.5, y: 1500 }, { x: 1900, y: 1900 }].slice(0, first(kind).points.length) });

  it('are on the page and in what is seen, along the families', () => {
    for (const kind of GUIDE_KINDS) for (const degrees of [0, 17, 90]) {
      const guide = { ...first(kind, big), angle: kind === 'two' || kind === 'three' ? 0 : 12 }, view = look(big, 0.5, { x: 2000, y: 1500 }, degrees), lines = guideLines(guide, view);
      expect(lines.length).toBeGreaterThan(10);
      for (const [p, q] of lines) {
        expect(within(p, big) && within(q, big)).toBe(true);
        const way = { x: (q.x - p.x) / distance(p, q), y: (q.y - p.y) / distance(p, q) };
        if (distance(p, q) > 1) expect(Math.max(...familiesAt(guide, { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }).map(f => Math.abs(f.x * way.x + f.y * way.y)))).toBeCloseTo(1, 6);
      }
    }
  });

  it('are never more than 200, at any zoom, wherever the points and the view are', () => {
    const next = rng(23);
    let most = 0;
    for (let i = 0; i < 4000; i++) {
      const kind = GUIDE_KINDS[i % 5], page = [big, PAGE, { width: 16384, height: 64 }, { width: 100, height: 16384 }][i % 4], scale = 0.02 * 3200 ** next();
      const on = next() < 0.5, points = first(kind).points.map(() => ({ x: (on ? next() : (next() - 0.5) * 40) * page.width, y: (on ? next() : (next() - 0.5) * 40) * page.height }));
      const placed = normalizeGuides({ on: true, kind, placed: { [kind]: { points, angle: next() * 60 - 30, spacing: 4 * 256 ** next() } } }, page.width, page.height), guide = guideOf(placed)!;
      const middle = next() < 0.5 ? points[Math.floor(next() * points.length)] : { x: next() * page.width, y: next() * page.height };
      const view = [{ w: 1019, h: 744 }, { w: 3840, h: 2000 }, { w: 390, h: 640 }][i % 3];
      const lines = guideLines(guide, { ...look(page, scale, middle, next() * 360 - 180, view), beyond: next() < 0.5 });
      most = Math.max(most, lines.length);
      expect(lines.length).toBeLessThanOrEqual(MOST_GUIDE_LINES);
      for (const line of lines) for (const p of line) expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
    }
    // The limit is there for a reason.
    expect(most).toBeGreaterThan(130);
  });

  it('are the same ones wherever the view is panned, as far as it sees them', () => {
    for (const kind of GUIDE_KINDS) for (const guide of [first(kind, big), inside(kind)]) for (const scale of [0.24, 1, 3, 12]) for (const beyond of [false, true]) {
      const here = { x: 1800, y: 1500 }, there = { x: 1800 + 200 / scale, y: 1500 - 120 / scale };
      const a = guideLines(guide, { ...look(big, scale, here), beyond }), seen = look(big, scale, there), b = guideLines(guide, { ...seen, beyond });
      // What both see of a line is the same: every line of the one that has something in the other's view is there in the other.
      const half = { w: 1019 / scale / 2, h: 744 / scale / 2 }, sees = (p: Point) => Math.abs(p.x - there.x) < half.w - 1 / scale && Math.abs(p.y - there.y) < half.h - 1 / scale;
      for (const [p, q] of a) {
        const m = [0.02, 0.25, 0.5, 0.75, 0.98].map(t => ({ x: p.x + t * (q.x - p.x), y: p.y + t * (q.y - p.y) })).find(sees);
        if (m) expect(Math.min(...b.map(([r, s]) => offLine(m, r, s)))).toBeLessThan(1e-6);
      }
    }
  });

  it('are far enough apart, but for those that a finer set has not begun beside', () => {
    for (const spacing of [4, 7.3, 64]) for (const scale of [0.02, 0.1, 1, 8]) for (const kind of ['grid', 'isometric'] as const) {
      const guide = { ...first(kind, big), spacing }, lines = guideLines(guide, look(big, scale, { x: 2048, y: 1536 }));
      const level = lines.filter(([p, q]) => Math.abs(p.x - q.x) < 1e-9).map(([p]) => p.x).sort((x, y) => x - y);
      for (let i = 1; i < level.length; i++) {
        expect((level[i] - level[i - 1]) * scale).toBeGreaterThanOrEqual(24 - 1e-6);
        // Whole ones of the guide's own, counted from where it begins.
        expect(Math.abs(level[i] / spacing - Math.round(level[i] / spacing))).toBeLessThan(1e-6);
      }
    }
    for (const scale of [0.24, 1, 4]) {
      const [point] = inside('one').points, r = 300 / scale, lines = guideLines(inside('one'), look(big, scale, point));
      const ways = lines.filter(([p, q]) => distance(p, point) < r && distance(q, point) > r).map(([, q]) => Math.atan2(q.y - point.y, q.x - point.x)).sort((x, y) => x - y);
      for (let i = 1; i < ways.length; i++) expect((ways[i] - ways[i - 1]) * 300).toBeGreaterThan(23.9);
    }
  });

  it('cross the page 8 to 24 times for each point, and what is seen of it as well when it is near', () => {
    for (const kind of ['one', 'two', 'three'] as const) for (const page of [PAGE, big, { width: 800, height: 3000 }]) {
      const guide = first(kind, page), scale = Math.min(1019 / page.width, 744 / page.height), all = guideLines(guide, look(page, scale, { x: page.width / 2, y: page.height / 2 }));
      expect(all.length).toBeGreaterThanOrEqual(7 * guide.points.length);
      expect(all.length).toBeLessThanOrEqual(25 * guide.points.length);
    }
    // At 300 %, wherever one looks, there are some to both.
    const guide = first('two', big);
    for (let x = 200; x < big.width; x += 180) for (let y = 130; y < big.height; y += 130) {
      const lines = guideLines(guide, look(big, 3, { x, y }));
      for (const point of guide.points) expect(lines.filter(([p, q]) => offLine(point, p, q) < 1e-4 * distance(p, point)).length).toBeGreaterThanOrEqual(2);
    }
  });

  it('go on to their points beyond the page while those are edited, as far as they cross it', () => {
    const guide = first('two'), whole = { ...look(PAGE, 0.2, { x: 1024, y: 700 }), beyond: true }, lines = guideLines(guide, whole);
    for (const point of guide.points) expect(lines.some(line => line.some(p => distance(p, point) < 1e-9))).toBe(true);
    for (const [p, q] of lines) expect(within(p, PAGE) || within(q, PAGE)).toBe(true);
    // Without that they stop at the page's edge.
    expect(guideLines(guide, { ...whole, beyond: false }).every(([p, q]) => within(p, PAGE) && within(q, PAGE))).toBe(true);
  });

  it('are none where nothing of the page is seen', () => {
    for (const kind of GUIDE_KINDS) expect(guideLines(first(kind), look(PAGE, 1, { x: 9000, y: 9000 }))).toEqual([]);
  });
});
