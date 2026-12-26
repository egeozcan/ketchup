import {
  firstPlacement, guideOf, horizonOf, isGrid, normalizePlacement, withPlacement, type Guide, type GuideKind, type GuideSettings, type Placement,
} from '../engine/guides.js';
import { resizeCursor } from '../transform/transform-handles.js';
import type { Point } from '../types.js';
import type { PixelRect } from '../utils/image-diff.js';
import { asSeen, toDocument, toView } from '../utils/view.js';
import type { SymmetryView } from './symmetry-overlay.js';

/** Of a point, by its number from 0; of the horizon, which moves with its points; or of one of its ends, which lean it. */
export type GuideHandleId = number | 'horizon' | 'left' | 'right';

export interface GuideHandle {
  readonly id: GuideHandleId;
  /** Its middle and what it covers, in the view. */
  readonly at: Point;
  readonly box: PixelRect;
  /** Of a point out of view, whose handle is at the edge: which way that is, in the view, and how far it is off the page's middle, in document pixels. */
  readonly off?: { readonly way: Point; readonly distance: number };
}

/** The radius of a point's handle, and of the horizon's. */
const POINT_RADIUS = 11;
const HORIZON_RADIUS = 8;
/** How far from a handle's middle a press may land. */
const HIT_MOUSE = 11;
const HIT_TOUCH = 22;
/** The horizon's handles have their middle at least so far from the box of a point's, so that a finger tells them apart. */
const CLEAR = 2 * HIT_TOUCH - POINT_RADIUS;
/** How far a handle at the edge stays from it. */
const MARGIN = 6;
const EDGE_HEIGHT = 28;
/** By so much a handle is moved on until it is clear of the others. */
const STEP = 4;
/** How near (degrees) the horizon jumps to level or upright. */
const LEAN_SNAP = 1.5;
/** A press that hasn't gone further than this, in CSS pixels, only chooses the handle for the arrow keys. */
const SLOP = 3;

const dot = (p: Point, q: Point): number => p.x * q.x + p.y * q.y;
const minus = (p: Point, q: Point): Point => ({ x: p.x - q.x, y: p.y - q.y });
const plus = (p: Point, q: Point): Point => ({ x: p.x + q.x, y: p.y + q.y });
const times = (p: Point, by: number): Point => ({ x: p.x * by, y: p.y * by });
const around = ({ x, y }: Point, w: number, h = w): PixelRect => ({ x: x - w / 2, y: y - h / 2, w, h });
const offBox = (p: Point, { x, y, w, h }: PixelRect): number => Math.hypot(Math.max(x - p.x, 0, p.x - x - w), Math.max(y - p.y, 0, p.y - y - h));
const touches = (a: PixelRect, b: PixelRect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export const awayText = (distance: number): string => `${Math.round(distance)} px`;
/** The number, the arrow and the distance beside each other; its digits are drawn in a font this wide. */
const edgeWidth = (distance: number): number => 62 + 7.5 * awayText(distance).length;

/** 0, 1, -1, 2, -2 and so on, as far as `last`. */
function* outwards(last: number): Generator<number> {
  yield 0;
  for (let n = 1; n <= last; n++) yield* [n, -n];
}

/** The nearest place to where the way from the middle of `room` to `to` leaves it, along its edge, at which a box of w × h around it is clear of all the `others`. */
function alongEdge(room: PixelRect, to: Point, w: number, h: number, others: readonly PixelRect[]): Point {
  const middle = { x: room.x + room.w / 2, y: room.y + room.h / 2 }, by = minus(to, middle);
  const at = plus(middle, times(by, Math.min(room.w / 2 / Math.abs(by.x), room.h / 2 / Math.abs(by.y))));
  const round = 2 * (room.w + room.h);
  // Clockwise from the corner at the top left.
  const begin = at.y <= room.y + 1e-6 ? at.x - room.x
    : at.x >= room.x + room.w - 1e-6 ? room.w + at.y - room.y
    : at.y >= room.y + room.h - 1e-6 ? 2 * room.w + room.h - (at.x - room.x)
    : round - (at.y - room.y);
  const placeAt = (n: number): Point => {
    const s = (((begin + n * STEP) % round) + round) % round;
    if (s <= room.w) return { x: room.x + s, y: room.y };
    if (s <= room.w + room.h) return { x: room.x + room.w, y: room.y + s - room.w };
    if (s <= 2 * room.w + room.h) return { x: room.x + 2 * room.w + room.h - s, y: room.y + room.h };
    return { x: room.x, y: room.y + round - s };
  };
  for (const n of outwards(round / STEP / 2)) {
    const p = placeAt(n), box = around(p, w + STEP, h + STEP);
    if (!others.some(other => touches(box, other))) return p;
  }
  return at;
}

/**
 * Where the handles of `guide` are in a view of which `right` is where its
 * free part ends, clear of `taken` as far as they can be: the points where
 * they are or at the edge, then the ends of the horizon, then its grip.
 */
export function guideHandles(guide: Guide, view: SymmetryView, right = view.width, taken: readonly PixelRect[] = []): GuideHandle[] {
  const { kind, points } = guide, page = { x: view.docWidth / 2, y: view.docHeight / 2 }, seen = points.map(p => toView(view, p));
  const isIn = ({ x, y }: Point) => x >= POINT_RADIUS && y >= POINT_RADIUS && x <= right - POINT_RADIUS && y <= view.height - POINT_RADIUS;
  const handles: GuideHandle[] = [];
  seen.forEach((at, id) => { if (isIn(at)) handles.push({ id, at, box: around(at, 2 * POINT_RADIUS) }); });
  seen.forEach((at, id) => {
    if (isIn(at)) return;
    const distance = Math.hypot(points[id].x - page.x, points[id].y - page.y), w = edgeWidth(distance), h = EDGE_HEIGHT;
    const room = { x: w / 2 + MARGIN, y: h / 2 + MARGIN, w: Math.max(1, right - w - 2 * MARGIN), h: Math.max(1, view.height - h - 2 * MARGIN) };
    const edge = alongEdge(room, at, w, h, [...taken, ...handles.map(handle => handle.box)]), by = minus(at, edge), length = Math.hypot(by.x, by.y) || 1;
    handles.push({ id, at: edge, box: around(edge, w, h), off: { way: times(by, 1 / length), distance } });
  });

  // The horizon, in the view: from the first point on, as far as there is room for a handle.
  const { along } = horizonOf(guide), way = asSeen(view, along), [first] = seen, inset = HIT_TOUCH + 2;
  let from = -Infinity, to = Infinity;
  for (const [start, by, size] of [[first.x, way.x, right], [first.y, way.y, view.height]]) {
    if (Math.abs(by) < 1e-9) {
      if (start < inset || start > size - inset) return handles;
      continue;
    }
    const a = (inset - start) / by, b = (size - inset - start) / by;
    from = Math.max(from, Math.min(a, b));
    to = Math.min(to, Math.max(a, b));
  }
  if (from > to) return handles;
  const placeAt = (t: number) => plus(first, times(way, t));
  const add = (id: GuideHandleId, t: number) => handles.push({ id, at: placeAt(t), box: around(placeAt(t), 2 * HORIZON_RADIUS) });
  const isClear = (t: number) => [...taken, ...handles.map(handle => handle.box)].every(box => offBox(placeAt(t), box) >= CLEAR);
  if (kind === 'one') {
    // Each on its own side of the point, about which they lean the horizon.
    for (let t = from; t <= Math.min(to, -CLEAR); t += STEP) if (isClear(t)) { add('left', t); break; }
    for (let t = to; t >= Math.max(from, CLEAR); t -= STEP) if (isClear(t)) { add('right', t); break; }
  }
  for (const n of outwards((to - from) / STEP / 2)) {
    const t = (from + to) / 2 + n * STEP;
    if (isClear(t)) { add('horizon', t); break; }
  }
  return handles;
}

/** Which of them a press is on: a point before an end of the horizon, that before its grip, and of points the nearest, or the first of two. */
export function guideHandleAt(handles: readonly GuideHandle[], at: Point, touch: boolean): GuideHandle | null {
  const hit = touch ? HIT_TOUCH : HIT_MOUSE, off = (handle: GuideHandle) => Math.hypot(at.x - handle.at.x, at.y - handle.at.y);
  const rank = ({ id }: GuideHandle) => (typeof id === 'number' ? 0 : id === 'horizon' ? 2 : 1), number = ({ id }: GuideHandle) => (typeof id === 'number' ? id : 0);
  return handles
    .filter(handle => (handle.off ? offBox(at, handle.box) <= (touch ? 8 : 0) : off(handle) <= hit))
    .sort((a, b) => rank(a) - rank(b) || off(a) - off(b) || number(a) - number(b))[0] ?? null;
}

export interface GuidePointsHost {
  settings(): GuideSettings;
  view(): SymmetryView;
  /** Where the part of the view ends that nothing covers. */
  right(): number;
  /** What else is there to be pressed. */
  taken(): PixelRect[];
  /** `settings` has it once the app has rendered, for which everything is drawn again. */
  set(change: Pick<GuideSettings, 'placed'>): void;
  /** It looks different: draw it again. */
  changed(): void;
  /** Editing is over. */
  ended(): void;
}

/** A handle on its way: all it does is worked out from how things were as it was taken hold of. */
interface Drag { handle: GuideHandle; from: Guide; press: Point; guide: Guide }

/**
 * "Edit points": the vanishing points and the horizon with handles on the
 * canvas. A drag is kept here until it is let go of, as every component
 * renders from the app's state; that has all that was done so far, of which
 * `cancel` takes everything back.
 */
export class GuidePoints {
  private _session: { kind: GuideKind; before: Placement } | null = null;
  private _drag: Drag | null = null;
  /** The handle that the arrow keys move. */
  private _last: GuideHandleId = 0;
  /** What was done by key, for the hint. */
  said: string | null = null;

  constructor(private _host: GuidePointsHost) {}

  get editing(): boolean { return this._session !== null; }
  get dragging(): boolean { return this._drag !== null; }
  /** The guide as a drag has it now; null without one. */
  get dragged(): Guide | null { return this._drag?.guide ?? null; }

  /** What can be changed; null while nothing is, or where the guides are no longer those that this began with. */
  private get _guide(): Guide | null {
    const guide = this._session && guideOf(this._host.settings());
    return guide && guide.kind === this._session!.kind ? guide : null;
  }

  /** Whether the guides that are edited are still there. */
  get valid(): boolean { return this._guide !== null; }

  /** What the handles depend on; '' when there are none. */
  get key(): string {
    const guide = this._drag?.guide ?? this._guide;
    return guide ? JSON.stringify([guide, this._host.view(), this._host.right(), this._host.taken(), this._last]) : '';
  }

  /** Returns whether there is something to edit. */
  start(): boolean {
    const guide = guideOf(this._host.settings());
    if (!guide || isGrid(guide.kind)) return false;
    const { points, angle, spacing } = guide;
    this._session = { kind: guide.kind, before: { points, angle, spacing } };
    this._last = 0;
    this.said = null;
    this._host.changed();
    return true;
  }

  /** Ends it, with all as it is now, but for a handle that is still held. */
  finish() {
    if (!this._session) return;
    this._session = this._drag = null;
    this._host.ended();
  }

  /** Ends it as if it had never begun. */
  cancel() {
    if (this._session && this.valid) this._place(this._session.before);
    this.finish();
  }

  /** The points where nobody has moved them yet, for the page as it is now. */
  reset() {
    const { docWidth, docHeight } = this._host.view();
    this.said = null;
    if (this._guide) this._place(firstPlacement(this._guide.kind, docWidth, docHeight));
  }

  private _place({ points, angle, spacing }: Placement) {
    this._host.set({ placed: withPlacement(this._host.settings(), { points, angle, spacing }).placed });
  }

  handles(): GuideHandle[] {
    const guide = this._drag?.guide ?? this._guide;
    return guide ? guideHandles(guide, this._host.view(), this._host.right(), this._host.taken()) : [];
  }

  /** What the handles cover, for what must keep off them. */
  boxes(): PixelRect[] { return this.handles().map(handle => handle.box); }

  /** A press at a view point; false where it is on no handle. */
  pointerDown(at: Point, touch: boolean): boolean {
    const guide = this._guide, handle = guide && guideHandleAt(this.handles(), at, touch);
    if (!guide || !handle) return false;
    this._drag = { handle, from: guide, press: at, guide };
    this._last = handle.id;
    this.said = null;
    this._host.changed();
    return true;
  }

  pointerMove(at: Point) {
    const drag = this._drag;
    if (!drag) return;
    const by = minus(at, drag.press);
    if (drag.guide === drag.from && Math.hypot(by.x, by.y) < SLOP) return;
    drag.guide = this._with(drag.from, this._dragged(drag, plus(drag.handle.at, by)));
    this._host.changed();
  }

  pointerUp() {
    const drag = this._drag;
    if (!drag) return;
    this._drag = null;
    // (Drawn once the state has it: until then it would be where it was.)
    if (drag.guide !== drag.from) this._place(drag.guide);
    else this._host.changed();
  }

  /** The handle goes back to where it was taken hold of. */
  cancelDrag() {
    if (!this._drag) return;
    this._drag = null;
    this._host.changed();
  }

  /** The guide with something else, as the state would have it. */
  private _with(guide: Guide, change: Partial<Placement>): Guide {
    return { kind: guide.kind, ...normalizePlacement(guide.kind, { ...guide, ...change })! };
  }

  private _dragged({ handle: { id, at, off }, from }: Drag, to: Point): Partial<Placement> {
    const view = this._host.view(), p = toDocument(view, to);
    if (id === 'horizon') return this._raised(from, dot(minus(p, toDocument(view, at)), horizonOf(from).across));
    if (typeof id !== 'number') {
      const by = id === 'right' ? minus(p, from.points[0]) : minus(from.points[0], p);
      // On the point itself it leans no way.
      if (by.x === 0 && by.y === 0) return {};
      const angle = (Math.atan2(by.y, by.x) * 180) / Math.PI, quarter = Math.round(angle / 90) * 90;
      return { angle: Math.abs(angle - quarter) <= LEAN_SNAP ? quarter : Math.round(angle * 10) / 10 };
    }
    return this._moved(from, id, off ? this._turned(view, p, off.distance) : p);
  }

  /**
   * Where a point goes whose handle at the edge is dragged to `p`: that way as
   * seen from the middle of the view, as the handle lies, and as far from the
   * page's middle as it was.
   */
  private _turned(view: SymmetryView, p: Point, distance: number): Point {
    const page = { x: view.docWidth / 2, y: view.docHeight / 2 }, middle = toDocument(view, { x: this._host.right() / 2, y: view.height / 2 });
    const by = minus(p, middle), length = Math.hypot(by.x, by.y);
    if (length === 0) return p;
    // From within the circle about the page's middle that way leaves it once; seen from without, the page's middle has to do.
    const way = times(by, 1 / length), from = minus(middle, page), along = dot(from, way), under = along * along - dot(from, from) + distance * distance;
    if (dot(from, from) < distance * distance) return plus(middle, times(way, Math.sqrt(under) - along));
    const off = minus(p, page), far = Math.hypot(off.x, off.y) || 1;
    return plus(page, times(off, distance / far));
  }

  private _moved({ points }: Guide, i: number, to: Point): Partial<Placement> {
    return { points: points.map((p, k) => (k === i ? { x: Math.round(to.x), y: Math.round(to.y) } : p)) };
  }

  /** With the horizon, and the points on it, moved by so much across it. */
  private _raised(guide: Guide, by: number): Partial<Placement> {
    const { across } = horizonOf(guide), move = (from: number, by: number) => (Math.abs(by) < 1e-6 ? from : Math.round(from + by));
    return { points: guide.points.map((p, i) => (i < 2 ? { x: move(p.x, by * across.x), y: move(p.y, by * across.y) } : p)) };
  }

  /** An arrow key, which goes `step` on the page: moves the handle that was used last. Returns whether there was anything to move. */
  nudge(step: Point, far: boolean): boolean {
    const guide = this._guide, id = this._last;
    if (!guide || this._drag) return false;
    const { across } = horizonOf(guide), by = far ? 10 : 1, towards = dot(step, across);
    // Along the horizon there is nowhere for it to go.
    const sign = Math.abs(towards) < 0.5 ? 0 : Math.sign(towards);
    let change: Partial<Placement> = {};
    if (typeof id === 'number') change = this._moved(guide, id, plus(guide.points[id], times(step, by)));
    else if (id === 'horizon') change = this._raised(guide, sign * by);
    else change = { angle: Math.round(guide.angle) + sign * by * (id === 'right' ? 1 : -1) };
    const now = this._with(guide, change), { x, y } = now.points[typeof id === 'number' ? id : 0], number = (n: number) => String(Math.round(n * 10) / 10 + 0);
    this.said = typeof id === 'number' ? `Point${now.points.length > 1 ? ` ${id + 1}` : ''} at ${number(x)}, ${number(y)}`
      : id === 'horizon' ? `Horizon through ${number(x)}, ${number(y)}` : `Horizon leans ${number(now.angle)}\u00b0`;
    this._place(now);
    return true;
  }

  cursorAt(at: Point): string {
    const handle = this._drag?.handle ?? guideHandleAt(this.handles(), at, false), guide = this._guide;
    if (!handle || !guide) return 'grab';
    if (this._drag) return typeof handle.id === 'number' ? 'grabbing' : resizeCursor(this._host.view(), horizonOf(this._drag.guide).across);
    return typeof handle.id === 'number' ? 'move' : resizeCursor(this._host.view(), horizonOf(guide).across);
  }

  /** Draws the horizon and the handles. `ctx` is in view pixels. */
  draw(ctx: CanvasRenderingContext2D) {
    const guide = this._drag?.guide ?? this._guide;
    if (!guide) return;
    const view = this._host.view(), { along } = horizonOf(guide), way = asSeen(view, along), first = toView(view, guide.points[0]);
    ctx.save();
    ctx.beginPath();
    // Across the whole view from the foot of its middle, as the point may be far off.
    const middle = { x: view.width / 2, y: view.height / 2 }, foot = plus(first, times(way, dot(minus(middle, first), way))), far = view.width + view.height;
    ctx.moveTo(foot.x - way.x * far, foot.y - way.y * far);
    ctx.lineTo(foot.x + way.x * far, foot.y + way.y * far);
    ctx.strokeStyle = 'rgba(255,255,255,0.8)';
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.strokeStyle = '#2f5fd0';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // Those before others in the order lie over them, as a press has it.
    for (const handle of this.handles().reverse()) this._drawHandle(ctx, handle, way);
    ctx.restore();
  }

  private _drawHandle(ctx: CanvasRenderingContext2D, { id, at, box, off }: GuideHandle, along: Point) {
    const isLast = id === this._last, knob = (p: Point, r: number) => {
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fillStyle = '#5b8cf7';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
      if (!isLast || off) return;
      // The one that the arrow keys move.
      ctx.beginPath();
      ctx.arc(p.x, p.y, r + 2.5, 0, Math.PI * 2);
      ctx.strokeStyle = '#1d2b4f';
      ctx.stroke();
    };
    /** An arrowhead with its tip `length` from `p` along `way`. */
    const arrow = (p: Point, way: Point, length: number, wide: number) => {
      const tip = plus(p, times(way, length)), back = plus(p, times(way, length - 1.4 * wide)), aside = { x: -way.y * wide, y: way.x * wide };
      ctx.beginPath();
      for (const q of [tip, plus(back, aside), minus(back, aside)]) ctx.lineTo(q.x, q.y);
      ctx.closePath();
      ctx.fillStyle = '#fff';
      ctx.fill();
    };
    if (typeof id !== 'number') {
      const across = { x: -along.y, y: along.x };
      knob(at, HORIZON_RADIUS);
      for (const way of [across, times(across, -1)]) arrow(at, way, HORIZON_RADIUS * 0.75, 3);
      return;
    }
    let middle = at;
    if (off) {
      ctx.beginPath();
      ctx.roundRect(box.x, box.y, box.w, box.h, box.h / 2);
      ctx.fillStyle = 'rgba(30,30,30,0.92)';
      ctx.fill();
      ctx.lineWidth = isLast ? 2 : 1;
      ctx.strokeStyle = isLast ? '#9dbbff' : '#777';
      ctx.stroke();
      middle = { x: box.x + box.h / 2, y: at.y };
      const tail = { x: middle.x + 26, y: at.y };
      ctx.beginPath();
      ctx.moveTo(tail.x - off.way.x * 7, tail.y - off.way.y * 7);
      ctx.lineTo(tail.x + off.way.x * 4, tail.y + off.way.y * 4);
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
      arrow(tail, off.way, 8, 4);
      ctx.font = '500 12px system-ui, sans-serif';
      ctx.fillStyle = '#fff';
      ctx.fillText(awayText(off.distance), (middle.x + 38 + box.x + box.w - 10) / 2, at.y + 0.5);
    }
    knob(middle, off ? POINT_RADIUS - 1 : POINT_RADIUS);
    ctx.font = '600 13px system-ui, sans-serif';
    ctx.fillStyle = '#fff';
    ctx.fillText(String(id + 1), middle.x, middle.y + 0.5);
  }
}
