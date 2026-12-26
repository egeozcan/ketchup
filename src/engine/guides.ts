import type { Point } from '../types.js';
import type { PixelRect } from '../utils/image-diff.js';
import { turn } from './symmetry.js';

// Perspective and grids: which ways lines run through a point of the page, and
// which figures lie on the planes between them. Pure maths, in document pixels
// and with angles rather than slopes, shared by what is drawn, the lines on
// the screen and the points' handles, so that they can't disagree.

export const GUIDE_KINDS = ['one', 'two', 'three', 'grid', 'isometric'] as const;
export type GuideKind = typeof GUIDE_KINDS[number];

/** Where the lines of one kind are. A value: a change is another object. */
export interface Placement {
  /** The vanishing points, or where a grid begins. */
  readonly points: readonly Point[];
  /** In degrees, clockwise: how the horizon of a single point leans, or how a grid is turned; 0 for what has none. */
  readonly angle: number;
  /** Between two lines of a grid; 0 for what has none. */
  readonly spacing: number;
}

export interface GuideSettings {
  readonly on: boolean;
  /** Stays chosen while they are off. */
  readonly kind: GuideKind;
  /** Whether the lines show; what follows them doesn't depend on it. */
  readonly lines: boolean;
  /** Whether what is drawn goes along them. */
  readonly follow: boolean;
  /** Each kind keeps its own, from when it is first chosen; that of `kind` is always there while they are on. */
  readonly placed: Readonly<Partial<Record<GuideKind, Placement>>>;
}

/** The guides that are on: their kind, and where it has its lines. */
export interface Guide extends Placement { readonly kind: GuideKind }

export const NO_GUIDES: GuideSettings = { on: false, kind: 'one', lines: true, follow: true, placed: {} };

/** How far off a vanishing point may be. */
export const MAX_GUIDE_POINT = 1e6;
export const MIN_GUIDE_SPACING = 4;
export const MAX_GUIDE_SPACING = 1024;

const POINTS: Record<GuideKind, number> = { one: 1, two: 2, three: 3, grid: 1, isometric: 1 };
/** After so many degrees the lines are the same again; 0 for what has no angle of its own. */
const REPEATS: Record<GuideKind, number> = { one: 180, two: 0, three: 0, grid: 90, isometric: 60 };

export const isGrid = (kind: GuideKind): boolean => kind === 'grid' || kind === 'isometric';
/** The most a kind can be turned either way, after which its lines repeat. */
export const maxGuideAngle = (kind: GuideKind): number => REPEATS[kind] / 2;

const clamp = (n: number, min: number, max: number): number => Math.max(min, Math.min(max, n)) + 0;
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);
const cross = (a: Point, b: Point): number => a.x * b.y - a.y * b.x;
const dot = (a: Point, b: Point): number => a.x * b.x + a.y * b.y;
const minus = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });

/** Nearer to each other than 1 px points give no direction to go by; with less than that asked for, one put there may stay in spite of rounding. */
const SAME_POINT = 0.999;

/** With every point clear of those before it, or there would be no line through two of them. */
function apart(points: readonly Point[]): Point[] {
  const clear: Point[] = [];
  const isClear = (p: Point) => clear.every(q => distance(p, q) >= SAME_POINT);
  for (const p of points) {
    const at = clear.find(q => distance(p, q) < SAME_POINT);
    // Two others can take no more than two of the three on either side, and one side is always in range.
    clear.push(!at ? p : [1, 2, 3, -1, -2, -3].map(by => ({ x: at.x + by, y: at.y })).find(q => Math.abs(q.x) <= MAX_GUIDE_POINT && isClear(q))!);
  }
  return clear;
}

/** One as a control could have set it; null for anything that is no placement. */
export function normalizePlacement(kind: GuideKind, stored: unknown): Placement | null {
  const { points, angle, spacing } = (stored && typeof stored === 'object' ? stored : {}) as Partial<Record<keyof Placement, unknown>>;
  if (!Array.isArray(points) || points.length !== POINTS[kind] || !isNumber(angle) || !isNumber(spacing)) return null;
  if (!points.every((p: Partial<Point> | null) => isNumber(p?.x) && isNumber(p?.y))) return null;
  const every = REPEATS[kind];
  return {
    points: apart((points as Point[]).map(({ x, y }) => ({ x: clamp(x, -MAX_GUIDE_POINT, MAX_GUIDE_POINT), y: clamp(y, -MAX_GUIDE_POINT, MAX_GUIDE_POINT) }))),
    angle: (every === 0 ? 0 : Math.abs(angle) <= every / 2 ? angle : angle - Math.round(angle / every) * every) + 0,
    spacing: isGrid(kind) ? clamp(spacing, MIN_GUIDE_SPACING, MAX_GUIDE_SPACING) : 0,
  };
}

/** Where a kind has its lines on a page of this size if nobody has moved them: something that can be drawn along at once. */
export function firstPlacement(kind: GuideKind, width: number, height: number): Placement {
  const horizon = 0.45 * height, spacing = clamp(Math.max(width, height) / 16, MIN_GUIDE_SPACING, MAX_GUIDE_SPACING);
  const left = { x: -width / 2, y: horizon }, right = { x: 1.5 * width, y: horizon };
  switch (kind) {
    case 'one': return { points: [{ x: width / 2, y: horizon }], angle: 0, spacing: 0 };
    case 'two': return { points: [left, right], angle: 0, spacing: 0 };
    case 'three': return { points: [left, right, { x: width / 2, y: horizon + 2.5 * height }], angle: 0, spacing: 0 };
    default: return { points: [{ x: 0, y: 0 }], angle: 0, spacing };
  }
}

/** Settings from a control, a change of the page or storage, for a page of this size; what is missing or damaged is as at first. */
export function normalizeGuides(stored: unknown, width: number, height: number): GuideSettings {
  const s = (stored && typeof stored === 'object' ? stored : {}) as Partial<Record<keyof GuideSettings, unknown>>;
  const given = (s.placed && typeof s.placed === 'object' ? s.placed : {}) as Partial<Record<GuideKind, unknown>>;
  const placed: Partial<Record<GuideKind, Placement>> = {};
  for (const kind of GUIDE_KINDS) {
    const placement = normalizePlacement(kind, given[kind]);
    if (placement) placed[kind] = placement;
  }
  const kind = GUIDE_KINDS.find(k => k === s.kind) ?? NO_GUIDES.kind, on = s.on === true;
  if (on) placed[kind] ??= firstPlacement(kind, width, height);
  return { on, kind, lines: s.lines !== false, follow: s.follow !== false, placed };
}

/** The guides that are on; null for none. */
export function guideOf(s: GuideSettings): Guide | null {
  const placement = s.on ? s.placed[s.kind] : undefined;
  return placement ? { kind: s.kind, ...placement } : null;
}

/** With something else about where the chosen kind has its lines. */
export function withPlacement(s: GuideSettings, change: Partial<Placement>): GuideSettings {
  const placement = s.placed[s.kind];
  return placement ? { ...s, placed: { ...s.placed, [s.kind]: { ...placement, ...change } } } : s;
}

/** The way the horizon runs, to the right, and the way across it, down: unit vectors, exactly level and upright where they are. */
export function horizonOf({ kind, points, angle }: Guide): { along: Point; across: Point } {
  if (kind === 'two' || kind === 'three') {
    const by = minus(points[1], points[0]), length = Math.hypot(by.x, by.y), sign = by.x < 0 || (by.x === 0 && by.y < 0) ? -1 : 1;
    const x = (sign * by.x) / length + 0, y = (sign * by.y) / length + 0;
    return { along: { x, y }, across: { x: 0 - y, y: x } };
  }
  const { a, b, c, d } = turn(angle);
  return { along: { x: a, y: b }, across: { x: c, y: d } };
}

type FamilyId = 'level' | 'across' | 'point1' | 'point2' | 'point3' | 'falling' | 'upright' | 'rising';

/** Lines that are parallel in the scene, by the way that one of them runs: a unit vector. */
export interface Family extends Point { readonly id: FamilyId }

const FAMILIES: Record<GuideKind, readonly FamilyId[]> = {
  one: ['level', 'across', 'point1'],
  two: ['point1', 'point2', 'across'],
  three: ['point1', 'point2', 'point3'],
  grid: ['level', 'across'],
  isometric: ['falling', 'upright', 'rising'],
};

/** The point that the lines of a family run to; null for those that are parallel on the page as well. */
function vanishingPoint(guide: Guide, id: FamilyId): Point | null {
  return id === 'point1' ? guide.points[0] : id === 'point2' ? guide.points[1] : id === 'point3' ? guide.points[2] : null;
}

/** The way that the line of a family runs through `p`; null on the very point that they all run to. */
function wayAt(guide: Guide, id: FamilyId, p: Point): Point | null {
  const to = vanishingPoint(guide, id);
  if (to) {
    const by = minus(to, p), length = Math.hypot(by.x, by.y);
    return length > 0 ? { x: by.x / length, y: by.y / length } : null;
  }
  if (id === 'level') return horizonOf(guide).along;
  if (id === 'across') return horizonOf(guide).across;
  const { a, b } = turn(guide.angle + (id === 'falling' ? 30 : id === 'upright' ? 90 : 150));
  return { x: a, y: b };
}

/** The families of lines through `p`, but for those that run to a point nearer to it than `near`, which have no way of their own there. */
export function familiesAt(guide: Guide, p: Point, near = 0): Family[] {
  return FAMILIES[guide.kind].flatMap(id => {
    const point = vanishingPoint(guide, id), way = point && distance(point, p) < near ? null : wayAt(guide, id, p);
    return way ? [{ id, ...way }] : [];
  });
}

/**
 * The way of the line that a drag from `from` to `to` is meant to be along: of
 * the family that is nearest to it. One that begins within `near` of a point
 * that lines run to is along one of them, whichever way it goes.
 */
export function chooseFamily(guide: Guide, from: Point, to: Point, near = 0): Point {
  const by = minus(to, from), length = Math.hypot(by.x, by.y), families = familiesAt(guide, from, near);
  if (families.length < FAMILIES[guide.kind].length && length > 0) return { x: by.x / length, y: by.y / length };
  return families.reduce((best, family) => (Math.abs(dot(family, by)) > Math.abs(dot(best, by)) ? family : best));
}

/** `p` put at right angles on the line through `from` that runs `way`. */
export function onLine(from: Point, way: Point, p: Point): Point {
  const along = dot(minus(p, from), way);
  return { x: from.x + along * way.x, y: from.y + along * way.y };
}

/** The plane of the scene that a figure lies on. */
export interface Plane {
  /** Its two families: the figure's sides. */
  readonly families: readonly [Family, Family];
  /** What it is called; null for a grid, which has only one. */
  readonly name: string | null;
  /** How far the drag is off the nearer of the two, in degrees: beyond that begins the next plane. */
  readonly off: number;
}

const DEGREE = Math.PI / 180;
const halfTurn = (degrees: number): number => ((degrees % 180) + 180) % 180;
const degreesOf = ({ x, y }: Point): number => halfTurn(Math.atan2(y, x) / DEGREE);

function planeName(guide: Guide, pair: readonly Family[], a: Point): string | null {
  const has = (id: FamilyId) => pair.some(family => family.id === id);
  const { kind, points } = guide;
  if (kind === 'grid') return null;
  if (kind === 'isometric') return !has('upright') ? 'Top' : has('falling') ? 'Left side' : 'Right side';
  const level = () => (dot(minus(a, points[0]), horizonOf(guide).across) > 0 ? 'Floor' : 'Ceiling');
  if (kind === 'one') return !has('point1') ? 'Facing wall' : has('level') ? level() : 'Side wall';
  return has('point1') && has('point2') ? level() : has('point1') ? 'Wall to point 1' : 'Wall to point 2';
}

/**
 * The plane on which a figure dragged from `a` to `b` lies: its diagonal is
 * between two neighbouring families, as seen from where it begins. Of a point
 * nearer to that than `near` there is none, as all its lines are one there.
 */
export function planeOf(guide: Guide, a: Point, b: Point, near = 0): Plane | null {
  if (a.x === b.x && a.y === b.y) return null;
  const drag = degreesOf(minus(b, a)), families = familiesAt(guide, a, near).map(family => ({ family, at: degreesOf(family) })).sort((f, g) => f.at - g.at);
  const next = families.findIndex(f => f.at > drag), i = next < 0 ? 0 : next, after = families[i], before = families[(i + families.length - 1) % families.length];
  const pair = [before.family, after.family] as const;
  return { families: pair, name: planeName(guide, pair, a), off: Math.min(halfTurn(drag - before.at), halfTurn(after.at - drag)) };
}

/** A corner of a figure, with how near it is in the scene: twice as large is twice as near. */
export interface Corner extends Point { readonly w: number }
/** From where the drag began, round it; the third is where it ends. */
export type Quad = readonly [Corner, Corner, Corner, Corner];

/** Corners further from the page's middle than so many times its longer side aren't drawn. */
const MOST_AWAY = 8;

/** Where a line through `p` and one through `q` meet; null for parallel ones. */
function meeting(p: Point, f: Point, q: Point, g: Point): Point | null {
  const under = cross(f, g);
  if (under === 0) return null;
  const t = cross(minus(q, p), g) / under;
  return { x: p.x + t * f.x, y: p.y + t * f.y };
}

/**
 * The figure with a diagonal from `a` to `b` on the `plane`; null where it has
 * none, as a corner would lie behind the points that its sides run to, or far
 * off. `equal` makes its sides as long as each other where that means
 * anything: where both are parallel on the page, too.
 */
export function quadBetween(guide: Guide, { families: [f, g] }: Plane, a: Point, b: Point, page: { width: number; height: number }, equal = false): Quad | null {
  const to = [vanishingPoint(guide, f.id), vanishingPoint(guide, g.id)] as const;
  let end = b;
  if (equal && !to[0] && !to[1]) {
    const by = minus(b, a), under = cross(f, g), along = cross(by, g) / under, across = cross(f, by) / under, side = Math.max(Math.abs(along), Math.abs(across));
    const u = along < 0 ? -side : side, v = across < 0 ? -side : side;
    end = { x: a.x + u * f.x + v * g.x, y: a.y + u * f.y + v * g.y };
  }
  const f2 = wayAt(guide, f.id, end), g2 = wayAt(guide, g.id, end);
  const c = f2 && g2 && meeting(a, f, end, g2), d = f2 && g2 && meeting(a, g, end, f2);
  if (!c || !d) return null;
  const corners = [a, c, end, d], reach = MOST_AWAY * Math.max(page.width, page.height);
  if (!corners.every(p => Math.abs(p.x - page.width / 2) <= reach && Math.abs(p.y - page.height / 2) <= reach)) return null;
  // The line on which the plane is infinitely far away. How near a corner is goes by how far it is off that.
  const from = to[0] ?? to[1], along = to[0] && to[1] ? minus(to[1], to[0]) : to[0] ? g : f;
  if (!from) return corners.map(({ x, y }) => ({ x, y, w: 1 })) as unknown as Quad;
  const [first, ...others] = corners.map(p => cross(along, minus(p, from)));
  if (first === 0 || !others.every(off => off / first > 0)) return null;
  return corners.map(({ x, y }, i) => ({ x, y, w: i === 0 ? 1 : first / others[i - 1] })) as unknown as Quad;
}

/** The map of the unit square onto a figure as the scene has it: straight lines stay straight, and its middle is where the diagonals cross. */
export function mapUnit([a, b, c, d]: Quad): (u: number, v: number) => Point {
  return (u, v) => {
    const wa = (1 - u) * (1 - v) * a.w, wb = u * (1 - v) * b.w, wc = u * v * c.w, wd = (1 - u) * v * d.w, w = wa + wb + wc + wd;
    return { x: (wa * a.x + wb * b.x + wc * c.x + wd * d.x) / w, y: (wa * a.y + wb * b.y + wc * c.y + wd * d.y) / w };
  };
}

/** How far the points of an ellipse may leave it between them, in px. */
const MAX_SAGITTA = 0.05;

/** The circle that fills a figure's square in the scene, as it is seen: points along it. */
export function ellipseIn(quad: Quad): Point[] {
  const map = mapUnit(quad), at = (turns: number) => map(0.5 + 0.5 * Math.cos(turns * 2 * Math.PI), 0.5 + 0.5 * Math.sin(turns * 2 * Math.PI));
  const points: Point[] = [];
  const add = (t: number, p: Point, u: number, q: Point, depth: number) => {
    const middle = (t + u) / 2, m = at(middle), chord = distance(p, q);
    // A little less than allowed, since it leaves its chord most not quite in the middle.
    const off = chord > 0 ? Math.abs(cross(minus(m, p), minus(q, p))) / chord : distance(m, p);
    if (off > MAX_SAGITTA * 0.8 && depth > 0) {
      add(t, p, middle, m, depth - 1);
      add(middle, m, u, q, depth - 1);
    } else {
      points.push(p);
    }
  };
  const PARTS = 16, parts = Array.from({ length: PARTS }, (_, i) => at(i / PARTS));
  parts.forEach((p, i) => add(i / PARTS, p, (i + 1) / PARTS, parts[(i + 1) % PARTS], 8));
  return points;
}

/** What is looked at of the page, and how closely. */
export interface GuideLook {
  readonly page: { readonly width: number; readonly height: number };
  /** The corners of what is seen, round it, in document pixels. */
  readonly seen: readonly Point[];
  /** Pixels of the screen per pixel of the document. */
  readonly scale: number;
  /** Two lines beside each other are at least so far apart, in pixels of the screen. */
  readonly apart: number;
  /** Whether those that run to a point go on to it beyond the page. */
  readonly beyond?: boolean;
}

/** From one end to the other. */
export type GuideLine = readonly [Point, Point];

/** There are never more in what is seen. */
export const MOST_GUIDE_LINES = 200;
/** So many of those to a point cross the page, or what is seen of it, and up to twice as many. */
const LEAST_RAYS = 8;
/** The way round between two of them, halved until there are enough. */
const WIDEST_STEP = 15 * DEGREE;
/** Around a point on the page they are as close as if it were seen under this angle. */
const WIDEST_PAGE = 120 * DEGREE;
const MOST_HALVINGS = 40;

/** What is on one side of a line: where `n · p` is at most `c`. */
interface Side { n: Point; c: number }

const cornersOf = ({ x, y, w, h }: PixelRect): Point[] => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];

/** The sides of a figure without dents, whichever way round it is given. */
function sidesOf(corners: readonly Point[]): Side[] {
  const next = (i: number) => corners[(i + 1) % corners.length];
  const way = Math.sign(corners.reduce((sum, p, i) => sum + cross(minus(p, corners[0]), minus(next(i), corners[0])), 0));
  return corners.map((p, i) => {
    const by = minus(next(i), p), n = { x: way * by.y, y: -way * by.x };
    return { n, c: dot(n, p) };
  });
}

/** What of the way from `from` along `way`, between `t0` and `t1`, is within all the sides; null for none of it. */
function cut(from: Point, way: Point, t0: number, t1: number, sides: readonly Side[]): readonly [number, number] | null {
  for (const { n, c } of sides) {
    const by = dot(n, way), left = c - dot(n, from);
    if (by === 0) {
      if (left < 0) return null;
    } else if (by > 0) {
      t1 = Math.min(t1, left / by);
    } else {
      t0 = Math.max(t0, left / by);
    }
  }
  return t1 > t0 ? [t0, t1] : null;
}

/** The angles under which something without dents is seen from `p`, from `base` on; the whole way round from within it. */
function seenFrom(p: Point, corners: readonly Point[], base: number): readonly [number, number] {
  if (sidesOf(corners).every(({ n, c }) => dot(n, p) <= c)) return [0, 2 * Math.PI];
  const first = Math.atan2(corners[0].y - p.y, corners[0].x - p.x) - base;
  // From outside it is less than half the way round, so each is less than that from the first.
  const angles = corners.map(q => first + Math.atan2(cross(minus(corners[0], p), minus(q, p)), dot(minus(corners[0], p), minus(q, p))));
  return [Math.min(...angles), Math.max(...angles)];
}

/** How far `p` is off something without dents; 0 within it. */
function distanceTo(p: Point, { x, y, w, h }: PixelRect): number {
  return Math.hypot(Math.max(x - p.x, 0, p.x - x - w), Math.max(y - p.y, 0, p.y - y - h));
}

/**
 * The lines of a guide in what is seen of the page. How close they are goes by
 * the zoom and by how much is seen, never by which part, so none comes or goes
 * as the view is panned. Those that run to a point are closer the further from
 * it: a finer set begins only where its lines are far enough apart.
 */
export function guideLines(guide: Guide, look: GuideLook): GuideLine[] {
  return isGrid(guide.kind) ? gridLines(guide, look) : guide.points.flatMap(point => raysTo(guide, point, look));
}

/** The longest way across what is seen, in document pixels. */
const extentOf = ({ seen }: GuideLook): number => Math.max(...seen.map(p => distance(p, seen[0])), ...seen.map(p => distance(p, seen[1])));

function gridLines(guide: Guide, look: GuideLook): GuideLine[] {
  const [o] = guide.points, page = cornersOf({ x: 0, y: 0, w: look.page.width, h: look.page.height }), sides = [...sidesOf(page), ...sidesOf(look.seen)];
  const families = familiesAt(guide, o), least = Math.max(look.apart / look.scale, (extentOf(look) * families.length) / (MOST_GUIDE_LINES - families.length));
  let every = 1;
  for (let ten = 1; every * guide.spacing < least; ten *= 10) every = [ten, 2 * ten, 5 * ten, 10 * ten].find(n => n * guide.spacing >= least) ?? every;
  const step = every * guide.spacing;
  return families.flatMap(way => {
    const n = { x: 0 - way.y, y: way.x };
    const reach = (corners: readonly Point[]) => corners.map(p => dot(n, minus(p, o)) / step), a = reach(page), b = reach(look.seen);
    const lines: GuideLine[] = [];
    for (let i = Math.ceil(Math.max(Math.min(...a), Math.min(...b))), last = Math.min(Math.max(...a), Math.max(...b)); i <= last; i++) {
      const from = { x: o.x + i * step * n.x, y: o.y + i * step * n.y }, part = cut(from, way, -Infinity, Infinity, sides);
      if (part) lines.push([{ x: from.x + part[0] * way.x, y: from.y + part[0] * way.y }, { x: from.x + part[1] * way.x, y: from.y + part[1] * way.y }]);
    }
    return lines;
  });
}

function raysTo(guide: Guide, point: Point, look: GuideLook): GuideLine[] {
  const { page: { width, height }, seen, scale, beyond = false } = look;
  const page = { x: 0, y: 0, w: width, h: height }, corners = cornersOf(page), { along } = horizonOf(guide), base = Math.atan2(along.y, along.x);
  const pageAngles = seenFrom(point, corners, base), pageWidth = pageAngles[1] - pageAngles[0], extent = extentOf(look);
  const stepOf = (halvings: number) => WIDEST_STEP / 2 ** halvings;
  /** Where those that come with so many halvings begin. */
  const beginOf = (halvings: number) => (halvings === 0 ? 0 : look.apart / (stepOf(halvings) * scale));

  // The most of them that anything as large as what is seen can have in it, wherever it is.
  const off = beyond ? 0 : distanceTo(point, page), most = (halvings: number) => {
    const nearest = Math.max(off, beginOf(halvings)), widest = extent < 2 * nearest ? 2 * Math.asin(extent / (2 * nearest)) : 2 * Math.PI;
    return Math.min(widest, pageWidth) / (stepOf(halvings) * (halvings === 0 ? 1 : 2)) + 1;
  };
  const closer = Math.max(1, Math.hypot(width, height) / extent), angle = Math.min(pageWidth, WIDEST_PAGE);
  let halvings = 0;
  for (let sum = most(0); halvings < MOST_HALVINGS && angle / stepOf(halvings) < LEAST_RAYS * closer * (1 - 1e-9); halvings++) {
    sum += most(halvings + 1);
    if (sum > MOST_GUIDE_LINES / guide.points.length) break;
  }

  const pageSides = sidesOf(corners), seenSides = sidesOf(seen), farthest = Math.max(...seen.map(p => distance(p, point)));
  const seenAngles = seenFrom(point, seen, base), isRound = seenAngles[1] - seenAngles[0] === 2 * Math.PI, lines: GuideLine[] = [];
  for (let n = 0; n <= halvings; n++) {
    const step = stepOf(n), begin = beginOf(n);
    if (begin >= farthest) break;
    // Whole steps from the horizon on, those that a wider set has left out.
    for (let i = isRound ? 0 : Math.ceil(seenAngles[0] / step); isRound ? i * step < 2 * Math.PI - step / 2 : i * step <= seenAngles[1]; i++) {
      if (n > 0 && i % 2 === 0) continue;
      const { a: x, b: y } = turn(base / DEGREE + (i * step) / DEGREE), way = { x, y };
      const onThePage = cut(point, way, 0, Infinity, pageSides), part = onThePage && cut(point, way, Math.max(begin, beyond ? 0 : onThePage[0]), onThePage[1], seenSides);
      if (part) lines.push([{ x: point.x + part[0] * x, y: point.y + part[0] * y }, { x: point.x + part[1] * x, y: point.y + part[1] * y }]);
    }
  }
  return lines;
}
