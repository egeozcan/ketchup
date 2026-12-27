import type { Point } from '../types.js';
import { areaOf, beginNear, nearlyRegular, type CleanShape } from './clean-shape.js';

// Which clean figure a drawn line was clearly meant to be. Every number here
// was set by half of 32,000 figures that people drew and tried on the other
// half (tests/shape-recognition.test.ts has some of them and what becomes of
// them), so none may be changed by how it does with a few of one's own.

/** The points a line is looked at by. */
const POINTS = 96;
/** The shortest line that is, in px of the screen. */
export const SHORTEST = 40;
/** A line goes nowhere further from its chord than this share of it; ends nearer than so much of the length don't make one. */
const LINE_OFF = 0.05, LINE_ENDS = 0.9;
/** An arc goes nowhere further from its circle than this share of its length, and that much of all its turning is one way. */
const ARC_OFF = 0.025, ARC_ONE_WAY = 0.8;
/** The ends of a closed line are nearer to each other than this share of its length, and it turns by so much in all, in radians. */
const GAP = 0.18, LEAST_TURN = 3.8, MOST_TURN = 7.9;
/** What cutting off the length of the line counts as, against the distance of its new ends. */
const CUT_COSTS = 0.15;
/** How far an ellipse may be off, in shares of its mean radius: on average and at worst. And how thin one may be. */
const ELLIPSE_OFF = 0.065, ELLIPSE_WORST = 0.15, THINNEST = 0.06;
/** How far straight sides may be off, in shares of the length: where a corner is seen, on average and at worst. */
const CORNER_OFF = 0.035, SIDES_OFF = 0.012, SIDES_WORST = 0.05;
/** The least turn at a corner, in radians, and the shortest side, as a share of the way round. */
const LEAST_CORNER = 0.5, LEAST_SIDE = 0.07;
/** For up to four sides and for more: how far each may bow, as a share of its own length, and how much better than an ellipse they must fit. A circle would pass for a figure of many sides otherwise. */
const FEW = { bow: 0.025, better: 0.6 }, MANY = { bow: 0.012, better: 0.4 };
const MOST_CORNERS = 8;
/** How far the sides may turn in all: an eye's do by more, and would have their corners well beyond its ends. And how far any corner may be from the line, as a share of the length. */
const MOST_BENT = 70 * Math.PI / 180, CORNER_OUT = 0.06;
/** What of a side near its two corners, as a share of it, says nothing of how that turns. */
const ROUNDED = 0.15;
/** Four corners this near to right angles are a rectangle's. */
const NEARLY_RIGHT = 12 * Math.PI / 180;

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
/** An angle as one between -180° and 180°, in radians. */
const wrapped = (angle: number) => angle - 2 * Math.PI * Math.round(angle / (2 * Math.PI));
const rootMean = (offs: number[]) => Math.sqrt(offs.reduce((sum, off) => sum + off * off, 0) / offs.length);

/** `n` points at even distances along a line, and its length. */
function resample(points: readonly Point[], n: number): { points: Point[]; length: number } {
  const at = [0];
  for (let i = 1; i < points.length; i++) at.push(at[i - 1] + distance(points[i], points[i - 1]));
  const length = at.at(-1)!;
  let j = 0;
  return {
    length, points: Array.from({ length: n }, (_, i) => {
      const along = length * i / (n - 1);
      while (j < at.length - 2 && at[j + 1] < along) j++;
      const a = points[j], b = points[Math.min(j + 1, points.length - 1)], step = at[j + 1] - at[j], t = step > 0 ? (along - at[j]) / step : 0;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    }),
  };
}

function offSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x, dy = b.y - a.y, length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

/** How far a line turns in all, clockwise more than 0, and how much of turning there is in it either way. */
function turning(points: readonly Point[]): { turn: number; either: number } {
  const STEP = 4;
  let turn = 0, either = 0;
  for (let i = STEP; i < points.length - STEP; i++) {
    const before = Math.atan2(points[i].y - points[i - STEP].y, points[i].x - points[i - STEP].x);
    const after = Math.atan2(points[i + STEP].y - points[i].y, points[i + STEP].x - points[i].x), by = wrapped(after - before);
    turn += by / STEP;
    either += Math.abs(by) / STEP;
  }
  return { turn, either };
}

/** The moments of points about their mean. */
function spread(points: readonly Point[]) {
  const n = points.length;
  let x = 0, y = 0, xx = 0, yy = 0, xy = 0;
  for (const p of points) {
    x += p.x / n;
    y += p.y / n;
  }
  for (const p of points) {
    xx += (p.x - x) ** 2;
    yy += (p.y - y) ** 2;
    xy += (p.x - x) * (p.y - y);
  }
  return { x, y, xx, yy, xy };
}

function fitCircle(points: readonly Point[]): (Point & { r: number }) | null {
  const { x, y, xx, yy, xy } = spread(points), det = xx * yy - xy * xy;
  if (Math.abs(det) < 1e-9 * xx * xx) return null;
  let a = 0, b = 0;
  for (const p of points) {
    const u = p.x - x, v = p.y - y;
    a += u * (u * u + v * v) / 2;
    b += v * (u * u + v * v) / 2;
  }
  const u = (a * yy - b * xy) / det, v = (b * xx - a * xy) / det;
  return { x: x + u, y: y + v, r: Math.sqrt(u * u + v * v + (xx + yy) / points.length) };
}

function lineOf(points: readonly Point[], slack: number): CleanShape | null {
  const from = points[0], to = points.at(-1)!;
  return points.every(p => offSegment(p, from, to) <= Math.max(slack, LINE_OFF * distance(from, to))) ? { kind: 'arc', from, to, sweep: 0 } : null;
}

function arcOf(points: readonly Point[], length: number, slack: number): Extract<CleanShape, { kind: 'arc' }> | null {
  const { turn, either } = turning(points), circle = fitCircle(points);
  if (!circle || Math.abs(turn) < ARC_ONE_WAY * either) return null;
  if (points.some(p => Math.abs(distance(p, circle) - circle.r) > Math.max(slack, ARC_OFF * length))) return null;
  // As far round as the line went, which can be more than once.
  const angles = points.map(p => Math.atan2(p.y - circle.y, p.x - circle.x)), sweep = angles.slice(1).reduce((sum, angle, i) => sum + wrapped(angle - angles[i]), 0);
  return { kind: 'arc', from: points[0], to: points.at(-1)!, sweep };
}

/** The line without what goes past the joint: between those points near its two ends that are nearest to each other. */
function withoutEnds(points: readonly Point[], length: number): Point[] {
  const N = 200, fine = resample(points, N).points;
  let from = 0, to = N - 1, least = Infinity;
  for (let i = 0; i < N / 5; i++) {
    for (let j = N - 1; j > N * 4 / 5; j--) {
      const off = distance(fine[i], fine[j]) + CUT_COSTS * length * (i + N - 1 - j) / N;
      if (off >= least) continue;
      least = off;
      from = i;
      to = j;
    }
  }
  return fine.slice(from, to + 1);
}

/** The ellipse with the area and the second moments of what a closed line encloses. */
function fitEllipse(points: readonly Point[]) {
  const { x, y, area } = areaOf(points);
  if (!area) return null;
  let xx = 0, yy = 0, xy = 0;
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length], ax = p.x - x, ay = p.y - y, bx = q.x - x, by = q.y - y, cross = ax * by - bx * ay;
    xx += cross * (ax * ax + ax * bx + bx * bx) / 12;
    yy += cross * (ay * ay + ay * by + by * by) / 12;
    xy += cross * (ax * by + 2 * ax * ay + 2 * bx * by + bx * ay) / 24;
  });
  const mean = (xx + yy) / area / 2, off = Math.hypot((xx - yy) / area / 2, xy / area), angle = Math.atan2(2 * xy / area, (xx - yy) / area) / 2;
  const rx = 2 * Math.sqrt(mean + off), ry = 2 * Math.sqrt(Math.max(0, mean - off));
  if (!(ry >= THINNEST * rx)) return null;
  const c = Math.cos(angle), s = Math.sin(angle);
  const offs = points.map(p => {
    const u = (p.x - x) * c + (p.y - y) * s, v = (p.y - y) * c - (p.x - x) * s, out = Math.hypot(u / rx, v / ry);
    return Math.abs(out - 1) * Math.hypot(u, v) / Math.max(out, 0.2);
  });
  return { x, y, rx, ry, angle, way: area > 0 ? 1 as const : -1 as const, off: rootMean(offs), worst: Math.max(...offs) };
}

/** Where a line has its corners, by Douglas and Peucker: the indices of what is left of it, without the last. */
function cornersAt(points: readonly Point[], off: number, from = 0, to = points.length - 1): number[] {
  let far = -1, most = off;
  for (let i = from + 1; i < to; i++) {
    const d = offSegment(points[i], points[from], points[to]);
    if (d <= most) continue;
    most = d;
    far = i;
  }
  return far < 0 ? [from] : [...cornersAt(points, off, from, far), ...cornersAt(points, off, far, to)];
}

/** The straight line that points lie along, by a point of it and its direction, and how far they are off it on average. */
function fitLine(points: readonly Point[]) {
  const { x, y, xx, yy, xy } = spread(points), angle = Math.atan2(2 * xy, xx - yy) / 2, dx = Math.cos(angle), dy = Math.sin(angle);
  return { x, y, dx, dy, off: rootMean(points.map(p => (p.x - x) * dy - (p.y - y) * dx)) };
}

/** Where two lines meet, if they aren't as good as parallel. */
function meeting(a: ReturnType<typeof fitLine>, b: ReturnType<typeof fitLine>): Point | null {
  const across = a.dx * b.dy - a.dy * b.dx;
  if (Math.abs(across) < 0.17) return null;
  const t = ((b.x - a.x) * b.dy - (b.y - a.y) * b.dx) / across;
  return { x: a.x + a.dx * t, y: a.y + a.dy * t };
}

/** How far a line along a side turns, clockwise more than 0: twice what its two halves differ by. */
function bendOf(side: readonly Point[]): number {
  const half = side.length / 2, a = fitLine(side.slice(0, Math.floor(half) + 1)), b = fitLine(side.slice(Math.ceil(half) - 1));
  const by = Math.atan2(b.dy, b.dx) - Math.atan2(a.dy, a.dx);
  return 2 * (by - Math.PI * Math.round(by / Math.PI));
}

/** The corners of a figure of straight sides that a closed line clearly goes round, and how far that is off them. */
function fitSides(closed: readonly Point[], length: number, slack: number): { corners: Point[]; off: number } | null {
  const M = closed.length, middle = areaOf(closed);
  // Begun at its farthest point, which is a corner if there are any.
  const first = closed.reduce((far, p, i) => (distance(p, middle) > distance(closed[far], middle) ? i : far), 0);
  const ring = Array.from({ length: M + 1 }, (_, i) => closed[(first + i) % M]), at = cornersAt(ring, CORNER_OFF * length), n = at.length;
  if (n < 3 || n > MOST_CORNERS) return null;
  const sides = [];
  let bent = 0;
  for (const [k, from] of at.entries()) {
    const to = k + 1 < n ? at[k + 1] : M, cut = Math.max(1, Math.round((to - from) * ROUNDED)), off = Math.max(1, Math.min(3, (to - from) >> 2)), side = ring.slice(from + off, to - off + 1);
    if (side.length < 4) return null;
    sides.push(fitLine(side));
    bent += bendOf(ring.slice(from + cut, to - cut + 1));
  }
  const corners: Point[] = [];
  for (const [k, side] of sides.entries()) {
    const corner = meeting(sides.at(k - 1)!, side);
    if (!corner) return null;
    corners.push(corner);
  }
  const angles = corners.map((p, k) => Math.atan2(corners[(k + 1) % n].y - p.y, corners[(k + 1) % n].x - p.x));
  const turns = angles.map((angle, k) => wrapped(angle - angles.at(k - 1)!)), way = Math.sign(turns[0]);
  if (turns.some(turn => turn * way <= LEAST_CORNER) || Math.abs(turns.reduce((a, b) => a + b, 0) * way - 2 * Math.PI) > 0.1) return null;
  if (bent * way > MOST_BENT || corners.some(c => Math.min(...closed.map((p, i) => offSegment(c, p, closed[(i + 1) % M]))) > CORNER_OUT * length)) return null;
  const lengths = corners.map((p, k) => distance(p, corners[(k + 1) % n])), round = lengths.reduce((a, b) => a + b, 0);
  if (Math.min(...lengths) <= LEAST_SIDE * round || sides.some((side, k) => side.off > (n > 4 ? MANY : FEW).bow * lengths[k])) return null;
  const offs = closed.map(p => Math.min(...corners.map((c, k) => offSegment(p, c, corners[(k + 1) % n])))), off = rootMean(offs);
  return off <= Math.max(slack / 2, SIDES_OFF * length) && Math.max(...offs) <= Math.max(slack, SIDES_WORST * length) ? { corners, off } : null;
}

/** The figure of these corners: a rectangle where they are nearly one's. */
function sidesOf(corners: readonly Point[]): CleanShape & { kind: 'box' | 'polygon' } {
  const other = { kind: 'polygon', corners, begin: 0 } as const;
  if (corners.length !== 4) return other;
  const [a, b, c, d] = corners.map((p, k) => ({ x: corners[(k + 1) % 4].x - p.x, y: corners[(k + 1) % 4].y - p.y }));
  const angleOf = (p: Point) => Math.atan2(p.y, p.x), right = Math.PI / 2;
  if ([[a, b], [b, c], [c, d], [d, a]].some(([p, q]) => Math.abs(Math.abs(wrapped(angleOf(q) - angleOf(p))) - right) > NEARLY_RIGHT)) return other;
  const way = wrapped(angleOf(b) - angleOf(a)) > 0 ? 1 : -1;
  // Its sides, two and two, lie as those of the four do on average, long ones more than short ones.
  const turnBack = ({ x, y }: Point) => ({ x: y * way, y: -x * way }), [e, f] = [b, d].map(turnBack);
  const angle = Math.atan2(a.y - c.y + e.y - f.y, a.x - c.x + e.x - f.x), sum = (p: Point, q: Point) => (Math.hypot(p.x, p.y) + Math.hypot(q.x, q.y)) / 4;
  return {
    kind: 'box', x: corners.reduce((x, p) => x + p.x / 4, 0), y: corners.reduce((y, p) => y + p.y / 4, 0),
    ...way > 0 ? { rx: sum(a, c), ry: sum(b, d), angle } : { rx: sum(b, d), ry: sum(a, c), angle: angle - right }, begin: 0, way,
  };
}

/** The clean figure that a drawn line clearly is, regular where it nearly is; else null. `viewScale` is how many px of the screen one of its px takes. */
export function recogniseShape(drawn: readonly Point[], viewScale: number): CleanShape | null {
  if (drawn.length < 2) return null;
  const { points, length } = resample(drawn, POINTS), slack = 2 / viewScale, start = points[0], gap = distance(start, points.at(-1)!);
  if (!(length * viewScale >= SHORTEST)) return null;
  if (gap > GAP * length) {
    const line = gap > LINE_ENDS * length && lineOf(points, slack);
    if (line) return nearlyRegular(line);
    const arc = arcOf(points, length, slack);
    // What goes round more than once is closed, however far apart its ends are.
    if (!arc || Math.abs(arc.sweep) <= 2 * Math.PI) return arc && nearlyRegular(arc);
  }
  const turn = Math.abs(turning(points).turn);
  if (turn < LEAST_TURN || turn > MOST_TURN) return null;
  const whole = resample(withoutEnds(drawn, length), POINTS), closed = whole.points.slice(0, -1);
  const round = fitEllipse(whole.points);
  if (!round) return null;
  const { off, worst, ...ellipse } = round, size = Math.sqrt(ellipse.rx * ellipse.ry);
  const isRound = off <= Math.max(slack / 2, ELLIPSE_OFF * size) && worst <= Math.max(slack, ELLIPSE_WORST * size);
  const straight = fitSides(closed, whole.length, slack);
  const shape = straight && (!isRound || straight.off < (straight.corners.length > 4 ? MANY : FEW).better * off) ? sidesOf(straight.corners)
    : isRound ? { kind: 'ellipse', ...ellipse, begin: 0 } as const : null;
  if (!shape) return null;
  const clean = nearlyRegular(shape) as typeof shape;
  return { ...clean, begin: beginNear(clean, start) };
}
