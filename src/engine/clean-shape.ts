import type { Point } from '../types.js';
import { lerpDegrees } from './angle.js';
import type { PathPoint } from './stamp-stroke.js';

// The figures that a held stroke becomes: what they are, how they follow the
// pointer, what makes them regular, and the points a brush lays them along.
// All are values in document pixels, and their angles are the document's,
// clockwise on an upright page, whatever way the view shows it.

/** A line, or with a `sweep` a part of a circle: how far round it goes from one end to the other, in radians. */
interface Arc {
  readonly kind: 'arc';
  readonly from: Point;
  readonly to: Point;
  readonly sweep: number;
}

/** An ellipse or a rectangle about a middle. `rx` and `ry` are half its sides. */
interface Boxed<Kind> {
  readonly kind: Kind;
  readonly x: number;
  readonly y: number;
  readonly rx: number;
  readonly ry: number;
  /** In radians. */
  readonly angle: number;
  /** Where the line begins: of an ellipse the angle there, before it is turned and stretched; else as in `Sides`. */
  readonly begin: number;
  /** Which way round it is drawn: 1 clockwise. */
  readonly way: 1 | -1;
}

/** Any other figure of straight sides. */
interface Sides {
  readonly kind: 'polygon';
  /** In the order they are drawn. */
  readonly corners: readonly Point[];
  /** Where the line begins: the number of the corner before that, and how far along the side after it (0 to 1). */
  readonly begin: number;
}

type Closed = Boxed<'ellipse'> | Boxed<'box'> | Sides;
export type CleanShape = Arc | Closed;

/** How far the points of an outline may leave the figure between them, in px. */
const MAX_SAGITTA = 0.05;
const DEGREE = Math.PI / 180;
/** The steps in which regular figures lie on the page. */
const STEP = 15 * DEGREE;
/** Lines this near to level or upright are, and boxes and ellipses this near to the page's axes lie on them. */
const NEARLY_LEVEL = 2 * DEGREE, NEARLY_SQUARE = 6 * DEGREE;
/** Sides that differ by less than this share are the same. */
const SAME_SIDES = { ellipse: 0.1, box: 0.07 };

const turnedBy = ({ x, y }: Point, angle: number): Point => ({ x: x * Math.cos(angle) - y * Math.sin(angle), y: x * Math.sin(angle) + y * Math.cos(angle) });
const toStep = (angle: number, step: number) => Math.round(angle / step) * step;

/** The end that a line of `angle` has nearest to `to`; exactly level or upright where it is. */
function endAt(from: Point, to: Point, angle: number): Point {
  const dx = to.x - from.x, dy = to.y - from.y, quarter = angle / (Math.PI / 2);
  if (Number.isInteger(quarter)) return quarter % 2 ? { x: from.x, y: to.y } : { x: to.x, y: from.y };
  const c = Math.cos(angle), s = Math.sin(angle), along = dx * c + dy * s;
  return { x: from.x + along * c, y: from.y + along * s };
}

/** The end nearest to `to` of a line from `from` that lies in steps of 15°. */
export function endInSteps(from: Point, to: Point): Point {
  return endAt(from, to, toStep(Math.atan2(to.y - from.y, to.x - from.x), STEP));
}

/** The middle of a figure's area, and that area, which is less than 0 for one drawn counter-clockwise. */
export function areaOf(corners: readonly Point[]): { x: number; y: number; area: number } {
  // From one of its corners, or far from the page's own there would be nothing left of a small one.
  const [o] = corners;
  let area = 0, x = 0, y = 0;
  corners.forEach((p, i) => {
    const q = corners[(i + 1) % corners.length], ax = p.x - o.x, ay = p.y - o.y, bx = q.x - o.x, by = q.y - o.y, cross = ax * by - bx * ay;
    area += cross / 2;
    x += (ax + bx) * cross / 6;
    y += (ay + by) * cross / 6;
  });
  return area ? { x: o.x + x / area, y: o.y + y / area, area } : { ...o, area };
}

/** A figure that is nearly regular, or nearly lies along the page, as one that is and does. */
export function nearlyRegular(shape: CleanShape): CleanShape {
  if (shape.kind === 'polygon') return shape;
  if (shape.kind === 'arc') {
    const { from, to } = shape, angle = Math.atan2(to.y - from.y, to.x - from.x), level = toStep(angle, Math.PI / 2);
    return Math.abs(angle - level) <= NEARLY_LEVEL ? { ...shape, to: endAt(from, to, level) } : shape;
  }
  const { rx, ry, angle } = shape, level = toStep(angle, Math.PI / 2);
  const same = Math.abs(rx - ry) < SAME_SIDES[shape.kind] * Math.max(rx, ry) ? Math.sqrt(rx * ry) : null;
  return { ...shape, angle: Math.abs(angle - level) <= NEARLY_SQUARE ? level : angle, rx: same ?? rx, ry: same ?? ry };
}

/** Made regular: a circle, a square, a figure of equal sides and angles, a line; all but the circle in steps of 15°. */
export function regular(shape: CleanShape): CleanShape {
  if (shape.kind === 'arc') return { ...shape, to: endInSteps(shape.from, shape.to) };
  if (shape.kind !== 'polygon') {
    const r = Math.sqrt(shape.rx * shape.ry);
    return { ...shape, rx: r, ry: r, angle: shape.kind === 'box' ? toStep(shape.angle, STEP) : shape.angle };
  }
  const { corners } = shape, n = corners.length, { x, y, area } = areaOf(corners), part = 2 * Math.PI / n, way = Math.sign(area) || 1;
  const r = Math.sqrt(2 * Math.abs(area) / (n * Math.sin(part)));
  // Turned to where its corners are nearest to those there were.
  let c = 0, s = 0;
  corners.forEach((p, i) => {
    const angle = Math.atan2(p.y - y, p.x - x) - way * i * part;
    c += Math.cos(angle);
    s += Math.sin(angle);
  });
  const first = Math.atan2(s, c);
  // How far it is turned from lying on a side; one with an odd number of them can stand on a corner as well.
  const lies = first + way * part / 2 - Math.PI / 2, off = lies - toStep(lies, part);
  const steps = [toStep(off, STEP), ...n % 2 ? [-part / 2, part / 2] : []];
  const corner = first - off + steps.reduce((best, step) => (Math.abs(step - off) < Math.abs(best - off) ? step : best));
  if (n === 4) return { kind: 'box', x, y, rx: r / Math.SQRT2, ry: r / Math.SQRT2, angle: corner + 3 / 4 * Math.PI, begin: shape.begin, way: way < 0 ? -1 : 1 };
  return { ...shape, corners: corners.map((_, i) => ({ x: x + r * Math.cos(corner + way * i * part), y: y + r * Math.sin(corner + way * i * part) })) };
}

/** A line or an arc that goes on until it is beside `to`, where the pointer rests, which says nothing of its form. */
export function carriedOn(shape: CleanShape, to: Point): CleanShape {
  if (shape.kind !== 'arc') return shape;
  const { from, to: end, sweep } = shape;
  return nearlyRegular({ ...shape, to: endAt(end, to, Math.atan2(end.y - from.y, end.x - from.x) + sweep / 2) });
}

/** What a figure is turned and made larger about, and how far it goes from there. */
function middleOf(shape: Closed): { x: number; y: number; reach: number } {
  if (shape.kind !== 'polygon') return { x: shape.x, y: shape.y, reach: shape.kind === 'box' ? Math.hypot(shape.rx, shape.ry) : Math.max(shape.rx, shape.ry) };
  const { x, y } = areaOf(shape.corners);
  return { x, y, reach: Math.max(...shape.corners.map(p => Math.hypot(p.x - x, p.y - y))) };
}

/**
 * The figure as a pointer that took hold of it at `grab` has it at `to`: the
 * end of a line goes along, any other is turned and made larger or smaller
 * about its middle.
 */
export function adjusted(shape: CleanShape, grab: Point, to: Point): CleanShape {
  if (shape.kind === 'arc') return nearlyRegular({ ...shape, to: { x: shape.to.x + to.x - grab.x, y: shape.to.y + to.y - grab.y } });
  const middle = middleOf(shape), gx = grab.x - middle.x, gy = grab.y - middle.y, off = Math.hypot(gx, gy);
  // One that is held near its middle, as a thin one can be, would turn and grow with every twitch.
  const arm = Math.max(off, middle.reach / 2), hx = off ? gx / off * arm : arm, hy = off ? gy / off * arm : 0;
  const px = hx + to.x - grab.x, py = hy + to.y - grab.y;
  const factor = Math.max(Math.hypot(px, py) / arm, 0.5 / middle.reach), turn = Math.atan2(hx * py - hy * px, hx * px + hy * py);
  if (shape.kind !== 'polygon') return nearlyRegular({ ...shape, rx: shape.rx * factor, ry: shape.ry * factor, angle: shape.angle + turn });
  return {
    ...shape, corners: shape.corners.map(p => {
      const q = turnedBy({ x: p.x - middle.x, y: p.y - middle.y }, turn);
      return { x: middle.x + q.x * factor, y: middle.y + q.y * factor };
    }),
  };
}

function cornersOf(shape: Closed): readonly Point[] {
  if (shape.kind === 'polygon') return shape.corners;
  const { x, y, rx, ry, angle, way } = shape, corners = [{ x: -rx, y: -ry }, { x: rx, y: -ry }, { x: rx, y: ry }, { x: -rx, y: ry }];
  if (way < 0) corners.push(...corners.splice(1).reverse());
  return corners.map(corner => {
    const p = turnedBy(corner, angle);
    return { x: x + p.x, y: y + p.y };
  });
}

/** Where on a closed figure the line begins to be nearest to `start`: its `begin`. */
export function beginNear(shape: Closed, start: Point): number {
  if (shape.kind === 'ellipse') {
    const p = turnedBy({ x: start.x - shape.x, y: start.y - shape.y }, -shape.angle);
    return Math.atan2(p.y / shape.ry, p.x / shape.rx);
  }
  const corners = cornersOf(shape);
  let begin = 0, least = Infinity;
  corners.forEach((a, i) => {
    const b = corners[(i + 1) % corners.length], dx = b.x - a.x, dy = b.y - a.y, length = dx * dx + dy * dy;
    const t = length ? Math.max(0, Math.min(1, ((start.x - a.x) * dx + (start.y - a.y) * dy) / length)) : 0;
    const off = Math.hypot(a.x + dx * t - start.x, a.y + dy * t - start.y);
    if (off < least) {
      least = off;
      begin = (i + t) % corners.length;
    }
  });
  return begin;
}

/** The parts a turn by `angle` on a circle of radius `r` is cut into. */
const partsOf = (angle: number, r: number) => Math.max(1, Math.ceil(Math.abs(angle) / (2 * Math.acos(Math.max(0, 1 - MAX_SAGITTA / Math.max(r, MAX_SAGITTA))))));

/** Points along the figure, in the order it is drawn, a closed one from where it begins to there again: corners exact, curves nowhere further than 0.05 px from the straight way between two. */
export function outline(shape: CleanShape): Point[] {
  if (shape.kind === 'arc') {
    const { from, to, sweep } = shape, dx = to.x - from.x, dy = to.y - from.y, length = Math.hypot(dx, dy);
    if (!length) return [from];
    if (!sweep) return [from, to];
    // The middle of its circle, beside that of the chord.
    const off = 1 / (2 * Math.tan(sweep / 2)), x = (from.x + to.x) / 2 - dy * off, y = (from.y + to.y) / 2 + dx * off;
    const parts = partsOf(sweep, length / (2 * Math.abs(Math.sin(sweep / 2))));
    return Array.from({ length: parts + 1 }, (_, i) => {
      if (!i || i === parts) return i ? to : from;
      const p = turnedBy({ x: from.x - x, y: from.y - y }, sweep * i / parts);
      return { x: x + p.x, y: y + p.y };
    });
  }
  if (shape.kind === 'ellipse') {
    const { x, y, rx, ry, angle, begin, way } = shape, parts = partsOf(2 * Math.PI, Math.max(rx, ry));
    const points = Array.from({ length: parts }, (_, i) => {
      const at = begin + way * 2 * Math.PI * i / parts, p = turnedBy({ x: rx * Math.cos(at), y: ry * Math.sin(at) }, angle);
      return { x: x + p.x, y: y + p.y };
    });
    return [...points, points[0]];
  }
  const corners = cornersOf(shape), n = corners.length, side = Math.floor(shape.begin), t = shape.begin - side, a = corners[side], b = corners[(side + 1) % n];
  const start = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  return [start, ...corners.map((_, i) => corners[(side + 1 + i) % n]).slice(0, t ? n : n - 1), start];
}

/** In how many parts a line is looked at, at the least, for how it is pressed. */
const PARTS = 200;
/** From where on a closed figure goes over to how it began, so that there is no step where its ends meet. */
const EASES_FROM = 0.9;

function between(a: PathPoint, b: PathPoint, t: number): PathPoint {
  const mix = (key: keyof PathPoint) => a[key] + (b[key] - a[key]) * t;
  return { x: mix('x'), y: mix('y'), pressure: mix('pressure'), timestamp: mix('timestamp'), tiltX: mix('tiltX'), tiltY: mix('tiltY'), twist: lerpDegrees(a.twist, b.twist, t) };
}

/** Points along a line, and how far along it each is, as a share of its length. */
function shares<P extends Point>(points: readonly P[]): { p: P; at: number }[] {
  let length = 0;
  const along = points.map((p, i) => ({ p, at: length += i ? Math.hypot(p.x - points[i - 1].x, p.y - points[i - 1].y) : 0 }));
  return length ? along.map(({ p, at }) => ({ p, at: at / length })) : along;
}

/**
 * The way a brush takes along a figure, pressed, held and as quick as the
 * line that was `drawn` was at the same share of its length. Where the pen
 * was lifted for a moment, a figure goes on.
 */
export function pathAlong(shape: CleanShape, drawn: readonly PathPoint[]): PathPoint[] {
  const pressed = drawn.filter(p => p.pressure > 0), hand = shares(pressed.length ? pressed : drawn.map(p => ({ ...p, pressure: 1 })));
  let next = 0;
  /** To be asked for one share after the other. */
  const handAt = (share: number): PathPoint => {
    while (next < hand.length - 1 && hand[next].at < share) next++;
    const b = hand[next], a = hand[Math.max(0, next - 1)];
    return b.at > a.at ? between(a.p, b.p, Math.min(1, (share - a.at) / (b.at - a.at))) : b.p;
  };
  const first = hand[0].p, line = shares(outline(shape));
  return line.flatMap(({ p, at }, i) => {
    const before = line[Math.max(0, i - 1)], parts = Math.max(1, Math.ceil((at - before.at) * PARTS));
    return Array.from({ length: parts }, (_, n) => {
      const t = (n + 1) / parts, share = before.at + (at - before.at) * t, how = handAt(share);
      const { pressure, tiltX, tiltY, twist } = shape.kind === 'arc' || share <= EASES_FROM ? how : between(how, first, (share - EASES_FROM) / (1 - EASES_FROM));
      return { x: before.p.x + (p.x - before.p.x) * t, y: before.p.y + (p.y - before.p.y) * t, pressure, timestamp: how.timestamp, tiltX, tiltY, twist };
    });
  });
}

const FIGURES = ['', '', '', 'triangle', 'four-sided figure', 'pentagon', 'hexagon', 'heptagon', 'octagon'];
const IN_STEPS = 'turns it in steps of 15°';

/** What a figure is called, and what Shift or a second finger does to it, if it does anything but turn it. */
export function describeShape(shape: CleanShape): { name: string; article: 'a' | 'an'; regular: string | null } {
  const is = (name: string, regular: string | null) => ({ name, article: /^[aeio]/.test(name) ? 'an' as const : 'a' as const, regular });
  if (shape.kind === 'arc') return is(shape.sweep ? 'arc' : 'line', IN_STEPS);
  if (shape.kind === 'ellipse') return shape.rx === shape.ry ? is('circle', null) : is('ellipse', 'makes it a circle');
  if (shape.kind === 'box') return shape.rx === shape.ry ? is('square', IN_STEPS) : is('rectangle', 'makes it a square');
  const { length } = shape.corners;
  return is(FIGURES[length], length === 3 ? 'makes it equilateral' : length === 4 ? 'makes it a square' : 'makes it regular');
}
