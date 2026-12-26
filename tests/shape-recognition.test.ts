import { describe, expect, it } from 'vitest';
import { describeShape, outline, type CleanShape } from '../src/engine/clean-shape.ts';
import { Rng } from '../src/engine/rng.ts';
import { recogniseShape } from '../src/engine/shape-recognition.ts';
import type { Point } from '../src/types.ts';
import drawn from './fixtures/drawn-strokes.json';
import { byHand, FIGURES, laid, offSegment, round, SCRIBBLES, sides } from './drawn-figures.ts';

/** What a figure is, as in the plan's table of what became of which. */
const kindOf = (shape: CleanShape | null) => {
  if (!shape) return 'none';
  if (shape.kind === 'arc') return shape.sweep ? 'arc' : 'line';
  if (shape.kind === 'ellipse') return 'ellipse';
  const corners = shape.kind === 'box' ? 4 : shape.corners.length;
  return corners === 3 ? 'triangle' : corners === 4 ? 'four sides' : 'more sides';
};
const countOf = (kinds: string[]) => kinds.reduce<Record<string, number>>((count, kind) => ({ ...count, [kind]: (count[kind] ?? 0) + 1 }), {});

describe('what people drew in Quick, Draw!', () => {
  /** What becomes of the forty of each. A change here is one for people's drawings: look at the plan's table (§3.3) before it is taken. */
  const BECOMES: Record<string, Record<string, number>> = {
    line: { line: 36, none: 4 },
    circle: { ellipse: 37, none: 3 },
    square: { 'four sides': 39, none: 1 },
    triangle: { triangle: 30, 'four sides': 2, 'more sides': 1, none: 7 },
    hexagon: { 'more sides': 8, ellipse: 9, none: 23 },
    octagon: { 'more sides': 5, ellipse: 18, none: 17 },
    // What nobody meant to be a figure; a potato and half a moon are near enough to an ellipse.
    potato: { ellipse: 19, 'four sides': 2, none: 19 },
    moon: { ellipse: 8, arc: 1, none: 31 },
    banana: { triangle: 1, arc: 1, line: 1, none: 37 },
    cloud: { ellipse: 1, arc: 1, none: 38 },
    feather: { 'four sides': 2, none: 38 },
    leaf: { 'four sides': 2, line: 2, none: 36 },
    mountain: { triangle: 1, none: 39 },
    pear: { 'four sides': 1, none: 39 },
    river: { line: 5, none: 35 },
    'string bean': { 'four sides': 1, arc: 1, none: 38 },
    snake: { none: 40 },
    squiggle: { none: 40 },
    star: { none: 40 },
    zigzag: { none: 40 },
  };

  it.each(Object.entries(drawn))('%s', (word, all) => {
    const kinds = all.map(steps => {
      const points: Point[] = [];
      let x = 0, y = 0;
      for (let i = 0; i < steps.length; i += 2) points.push({ x: x += steps[i], y: y += steps[i + 1] });
      return kindOf(recogniseShape(points, 1));
    });
    expect(kinds).toHaveLength(40);
    expect(countOf(kinds)).toEqual(BECOMES[word]);
  });
});

describe('figures drawn by a steady hand', () => {
  it.each([['line', 200], ['arc', 160], ['ellipse', 200], ['triangle', 200], ['rectangle', 200], ['polygon', 140]] as const)('are what they are: %s', (name, least) => {
    const rng = new Rng(7), kind = { rectangle: 'four sides', polygon: 'more sides' }[name as string] ?? name;
    const kinds = Array.from({ length: 200 }, () => kindOf(recogniseShape(byHand(laid(FIGURES[name](rng), rng.next() * 6.3), 2, rng), 1)));
    expect(countOf(kinds)[kind]).toBeGreaterThanOrEqual(least);
  });

  it.each(Object.entries(SCRIBBLES))('nothing becomes of %s', (_name, draw) => {
    const rng = new Rng(11);
    for (let i = 0; i < 200; i++) expect(recogniseShape(byHand(laid(draw(rng), rng.next() * 0.4), 3, rng), 1)).toBeNull();
  });
});

describe('a clean figure', () => {
  const named = (points: Point[], viewScale = 1) => {
    const shape = recogniseShape(points, viewScale);
    return shape && describeShape(shape).name;
  };

  it('is where the drawn one was, as large, and goes the same way round', () => {
    const ellipse = recogniseShape(laid(round(150, 80, 2, 6.2), 0.5), 1)!;
    expect(ellipse).toMatchObject({ kind: 'ellipse', way: 1 });
    if (ellipse.kind !== 'ellipse') return;
    expect(Math.hypot(ellipse.x - 500, ellipse.y - 500)).toBeLessThan(2);
    expect([ellipse.rx / 150, ellipse.ry / 80, ellipse.angle / 0.5].every(share => Math.abs(share - 1) < 0.03)).toBe(true);
    expect(Math.abs(ellipse.begin - 2)).toBeLessThan(0.1);
    expect(recogniseShape(laid(round(150, 80, 2, -6.2), 0.5), 1)).toMatchObject({ kind: 'ellipse', way: -1 });
  });

  it('of a line or an arc has the very ends it was drawn with', () => {
    const line = laid(sides([0, 0], [140, 3], [260, 0]), 0.4), arc = laid(round(150, 150, 1, -3), 0);
    expect(recogniseShape(line, 1)).toEqual({ kind: 'arc', from: line[0], to: line.at(-1), sweep: 0 });
    const shape = recogniseShape(arc, 1)!;
    expect(shape).toMatchObject({ kind: 'arc', from: arc[0], to: arc.at(-1) });
    expect((shape as { sweep: number }).sweep).toBeCloseTo(-3, 2);
  });

  it('is the same one turned by a quarter and mirrored, as the points are', () => {
    const rng = new Rng(3), turns: ((p: Point) => Point)[] = [({ x, y }) => ({ x: -y, y: x }), ({ x, y }) => ({ x: -x, y })];
    for (const [name, draw] of Object.entries(FIGURES)) {
      for (let i = 0; i < 40; i++) {
        const points = byHand(laid(draw(rng), rng.next() * 6.3), 2, rng), shape = recogniseShape(points, 1);
        for (const turn of turns) {
          const other = recogniseShape(points.map(turn), 1);
          expect(shape && describeShape(shape).name, name).toBe(other && describeShape(other).name);
          if (!shape || !other) continue;
          // Every point of the one is on the other.
          const line = outline(other), off = Math.max(...outline(shape).map(turn).map(p => Math.min(...line.map((a, k) => (k ? offSegment(p, line[k - 1], a) : Infinity)))));
          expect(off, name).toBeLessThan(0.2);
        }
      }
    }
  });

  it('is regular where it nearly is, along the page', () => {
    expect(named(laid(round(150, 138, 0, 6.2), 0.3))).toBe('circle');
    expect(named(laid(round(150, 130, 0, 6.2), 0.3))).toBe('ellipse');
    const box = (w: number, h: number, angle: number) => recogniseShape(laid(sides([0, 0], [w, 0], [w, h], [0, h], [0, 3]), angle * Math.PI / 180), 1);
    expect(box(200, 190, 5)).toMatchObject({ kind: 'box', angle: 0 });
    expect(describeShape(box(200, 190, 5)!).name).toBe('square');
    expect(describeShape(box(200, 180, 5)!).name).toBe('rectangle');
    expect((box(200, 100, 8) as { angle: number }).angle).toBeCloseTo(8 * Math.PI / 180, 2);
    const level = recogniseShape(laid(sides([0, 0], [260, 0]), 1.9 * Math.PI / 180), 1) as { from: Point; to: Point };
    expect(level.to.y).toBe(level.from.y);
    const upright = recogniseShape(laid(sides([0, 0], [260, 0]), -91.5 * Math.PI / 180), 1) as { from: Point; to: Point };
    expect(upright.to.x).toBe(upright.from.x);
  });

  it('is asked for by what the screen shows: nothing under 40 px there', () => {
    const line = (length: number) => laid(sides([0, 0], [length, 0]), 0.4);
    expect([named(line(39)), named(line(41))]).toEqual([null, 'line']);
    expect([named(line(41), 0.5), named(line(81), 0.5), named(line(11), 4)]).toEqual([null, 'line', 'line']);
  });

  it('comes of no points, one, or many at one place without a word', () => {
    const p = { x: 5, y: 5 };
    expect([[], [p], [p, p, p]].map(points => recogniseShape(points, 1))).toEqual([null, null, null]);
    // A pen that stood still for long at a corner.
    const square = laid(sides([0, 0], [200, 0], [200, 200], [0, 200], [0, 2]), 0);
    expect(named(square.flatMap((q, i) => (i === 40 ? Array<Point>(300).fill(q) : [q])))).toBe('square');
  });
});
