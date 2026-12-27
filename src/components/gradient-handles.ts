// The line of the gradient that is open, with a handle at each end and a dot
// for each stop, on the canvas: what a press takes hold of, where a drag of
// that leads, and how it is drawn. The canvas lays what comes of it.

import { lengthOf, MIN_LENGTH, type LaidGradient } from '../tools/gradient-tool.js';
import type { Point } from '../types.js';
import { hexOfStop, movedStop, type GradientSettings, type GradientStop } from '../utils/gradients.js';
import type { PixelRect } from '../utils/image-diff.js';
import { asSeen, onPage, toView, type View } from '../utils/view.js';

export type GradientPart = 'from' | 'to' | 'line' | number;

/** The radius of the handles and of the dots between them, by what they are pressed with, */
const HANDLE = { mouse: 7, touch: 11 };
const DOT = { mouse: 5, touch: 8 };
/** and how far from their middle a press may land, and from the line. */
const HIT = { mouse: 11, touch: 22 };
const HIT_LINE = { mouse: 5, touch: 14 };
/** Steps that Shift keeps to. */
const TURN = Math.PI / 12;

export type GradientSize = keyof typeof HANDLE;

const minus = (p: Point, q: Point): Point => ({ x: p.x - q.x, y: p.y - q.y });
const plus = (p: Point, q: Point): Point => ({ x: p.x + q.x, y: p.y + q.y });

/** The way `by`, turned to the nearest multiple of 15° as it is seen, and as far as it went that way. */
function straight(by: Point, view: View): Point {
  const seen = asSeen(view, by), way = Math.round(Math.atan2(seen.y, seen.x) / TURN) * TURN;
  const cos = Math.cos(way), sin = Math.sin(way), far = seen.x * cos + seen.y * sin;
  return onPage(view, { x: far * cos, y: far * sin });
}

/** Where the stop with this number is along the line. */
const alongOf = ({ reverse }: GradientSettings, { at }: GradientStop): number => (reverse ? 1 - at : at);

/** The place of each part, in the view; those that a press takes first come first. */
function places(laid: LaidGradient, view: View): { part: GradientPart; at: Point; stop: GradientStop }[] {
  const { from, to } = laid.line, a = toView(view, from), b = toView(view, to), { stops, reverse } = laid;
  const ends = reverse ? [stops.at(-1)!, stops[0]] : [stops[0], stops.at(-1)!];
  return [
    { part: 'from', at: a, stop: ends[0] }, { part: 'to', at: b, stop: ends[1] },
    ...stops.map((stop, part) => {
      const along = alongOf(laid, stop);
      return { part, at: { x: a.x + (b.x - a.x) * along, y: a.y + (b.y - a.y) * along }, stop };
    }),
  ];
}

/** What there is of the gradient at a point of the view; null where there is nothing of it. */
export function partAt(laid: LaidGradient, view: View, p: Point, size: GradientSize): GradientPart | null {
  let nearest: GradientPart | null = null, distance = HIT[size];
  for (const { part, at } of places(laid, view)) {
    const off = Math.hypot(at.x - p.x, at.y - p.y);
    // (An end is before a stop in the same place.)
    if (off < distance || (off === distance && nearest === null)) [nearest, distance] = [part, off];
  }
  if (nearest !== null) return nearest;
  const a = toView(view, laid.line.from), by = minus(toView(view, laid.line.to), a), way = minus(p, a), long = by.x ** 2 + by.y ** 2;
  const along = long ? Math.max(0, Math.min(1, (way.x * by.x + way.y * by.y) / long)) : 0;
  return Math.hypot(way.x - by.x * along, way.y - by.y * along) <= HIT_LINE[size] ? 'line' : null;
}

/** A press that sets a gradient: of a part of one that is there, or the drag of a new one. */
export class GradientDrag {
  private _to: Point;
  private _begun: boolean;

  /**
   * `was` is the gradient as it showed; null for the first. A new one has the
   * settings `fresh`, and begins only once the pointer has gone `slop` px of
   * the screen, as does what is taken hold of, or a click would move it.
   */
  constructor(
    readonly part: GradientPart | null, private _from: Point, readonly was: LaidGradient | null, private _fresh: Omit<LaidGradient, 'line'>, private _slop: number,
  ) {
    this._to = _from;
    this._begun = false;
  }

  moveTo(point: Point, view: View) {
    this._to = point;
    this._begun ||= Math.hypot(point.x - this._from.x, point.y - this._from.y) * view.zoom > this._slop;
  }

  /** The gradient by now, with `isStraight` at steps of 15°; null where nothing has come of the press. `stop` is the number that the stop which is dragged has then. */
  shown(isStraight: boolean, view: View): { laid: LaidGradient; stop?: number } | null {
    const { part, was } = this;
    if (!this._begun) return null;
    const by = minus(this._to, this._from);
    if (part === null || !was) {
      const line = { from: this._from, to: plus(this._from, isStraight ? straight(by, view) : by) };
      return lengthOf(line) < MIN_LENGTH ? null : { laid: { ...this._fresh, line } };
    }
    const { from, to } = was.line;
    if (typeof part === 'number') {
      const way = minus(to, from), stop = was.stops[part], along = alongOf(was, stop) + (by.x * way.x + by.y * way.y) / (way.x ** 2 + way.y ** 2);
      const moved = movedStop(was.stops, part, was.reverse ? 1 - along : along);
      return { laid: { ...was, stops: moved.stops }, stop: moved.stop };
    }
    if (part === 'line') {
      const way = isStraight ? straight(by, view) : by;
      return { laid: { ...was, line: { from: plus(from, way), to: plus(to, way) } } };
    }
    const fixed = part === 'from' ? to : from, way = minus(plus(part === 'from' ? from : to, by), fixed), end = plus(fixed, isStraight ? straight(way, view) : way);
    const line = part === 'from' ? { from: end, to } : { from, to: end };
    return { laid: lengthOf(line) < MIN_LENGTH ? was : { ...was, line } };
  }
}

/** What can be pressed of it, for others to keep off. */
export const gradientGrips = (laid: LaidGradient, view: View, size: GradientSize): PixelRect[] => (
  places(laid, view).map(({ at: { x, y } }) => ({ x: x - HIT[size], y: y - HIT[size], w: 2 * HIT[size], h: 2 * HIT[size] })));

/** What of the view it goes by where it is drawn. */
export const handlesKey = ({ line: { from, to }, stops, reverse, paint }: LaidGradient, { zoom, panX, panY, angle, mirrored }: View, size: GradientSize): string => (
  JSON.stringify([from, to, stops, reverse, paint, zoom, panX, panY, angle, mirrored, size]));

export function drawGradientHandles(ctx: CanvasRenderingContext2D, laid: LaidGradient, view: View, size: GradientSize) {
  const [a, b, ...dots] = places(laid, view);
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(a.at.x, a.at.y);
  ctx.lineTo(b.at.x, b.at.y);
  ctx.strokeStyle = 'rgba(0,0,0,0.55)';
  ctx.lineWidth = 3.5;
  ctx.stroke();
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  const knob = ({ x, y }: Point, r: number, stop: GradientStop) => {
    const circle = (radius: number, colour: string, way?: [number, number]) => {
      ctx.beginPath();
      if (way) ctx.moveTo(x, y);
      ctx.arc(x, y, radius, ...(way ?? [0, 2 * Math.PI] as const));
      ctx.fillStyle = colour;
      ctx.fill();
    };
    circle(r + 1, 'rgba(0,0,0,0.55)');
    circle(r, '#fff');
    // What shows through a colour is a chequer.
    if (stop.alpha < 1) for (const from of [0, Math.PI]) circle(r - 2, '#b5b5b5', [from, from + Math.PI / 2]);
    ctx.globalAlpha = stop.alpha;
    circle(r - 2, hexOfStop(stop, laid.paint));
    ctx.globalAlpha = 1;
  };
  // (Those at an end lie under its handle.)
  for (const { at, stop } of dots) knob(at, DOT[size], stop);
  for (const { at, stop } of [a, b]) knob(at, HANDLE[size], stop);
  ctx.restore();
}
