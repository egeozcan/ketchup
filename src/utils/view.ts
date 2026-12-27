import { turn, type Linear } from '../engine/symmetry.js';
import type { Point } from '../types.js';
import type { PixelRect } from './image-diff.js';

/**
 * How the drawing is looked at: a document point `p` is in the view at
 * `pan + zoom · L · p`, in CSS pixels, where `L` first mirrors and then turns
 * (`viewLinear`). So the pan is where the document's origin is, at any angle.
 */
export interface View {
  zoom: number;
  panX: number;
  panY: number;
  /** In degrees, clockwise: above -180, up to 180. */
  angle: number;
  mirrored: boolean;
}

export const uprightView = (zoom: number, panX: number, panY: number): View => ({ zoom, panX, panY, angle: 0, mirrored: false });

/** An angle as a view has it. */
export function wrapAngle(degrees: number): number {
  const within = degrees % 360;
  return within > 180 ? within - 360 : within <= -180 ? within + 360 : within + 0;
}

/** Mirrored, then turned, without the zoom; exactly 0 and ±1 at quarter turns. Its inverse is its transpose. */
export function viewLinear({ angle, mirrored }: Pick<View, 'angle' | 'mirrored'>): Linear {
  const { a, b, c, d } = turn(angle);
  return mirrored ? { a: 0 - a, b: 0 - b, c, d } : { a, b, c, d };
}

export const isUpright = (v: Pick<View, 'angle' | 'mirrored'>): boolean => v.angle === 0 && !v.mirrored;

/** Whether the page's pixels lie along the screen's: at a quarter turn or upright, mirrored or not. */
export const isSquare = (v: Pick<View, 'angle'>): boolean => v.angle % 90 === 0;

export const sameView = (v: View, w: View): boolean =>
  v.zoom === w.zoom && v.panX === w.panX && v.panY === w.panY && v.angle === w.angle && v.mirrored === w.mirrored;

/** How a vector on the page lies on the screen: mirrored and turned, as long as it was. */
export function asSeen(v: Pick<View, 'angle' | 'mirrored'>, { x, y }: Point): Point {
  const { a, b, c, d } = viewLinear(v);
  return { x: a * x + c * y, y: b * x + d * y };
}

/** How one on the screen lies on the page. */
export function onPage(v: Pick<View, 'angle' | 'mirrored'>, { x, y }: Point): Point {
  const { a, b, c, d } = viewLinear(v);
  return { x: a * x + b * y, y: c * x + d * y };
}

export function toView(v: View, p: Point): Point {
  const { x, y } = asSeen(v, p);
  return { x: v.panX + x * v.zoom, y: v.panY + y * v.zoom };
}

export function toDocument(v: View, p: Point): Point {
  const { x, y } = onPage(v, { x: p.x - v.panX, y: p.y - v.panY });
  return { x: x / v.zoom, y: y / v.zoom };
}

/** The box around a part of the page as it lies in the view. */
export function boxInView(v: View, { x, y, w, h }: PixelRect): PixelRect {
  const { a, b, c, d } = viewLinear(v), { zoom } = v, at = toView(v, { x, y });
  return {
    x: at.x + (Math.min(0, a * w) + Math.min(0, c * h)) * zoom,
    y: at.y + (Math.min(0, b * w) + Math.min(0, d * h)) * zoom,
    w: (Math.abs(a) * w + Math.abs(c) * h) * zoom,
    h: (Math.abs(b) * w + Math.abs(d) * h) * zoom,
  };
}

/** Has `ctx`, whose units are the view's pixels, draw in document pixels. */
export function applyView(ctx: CanvasRenderingContext2D, v: View) {
  if (isUpright(v)) {
    ctx.translate(v.panX, v.panY);
    ctx.scale(v.zoom, v.zoom);
    return;
  }
  const { a, b, c, d } = viewLinear(v), { zoom } = v;
  ctx.transform(a * zoom, b * zoom, c * zoom, d * zoom, v.panX, v.panY);
}

/** The box around the page as it lies in the view, from where its origin is, in document pixels. */
export function pageBox(v: Pick<View, 'angle' | 'mirrored'>, width: number, height: number): PixelRect {
  const { a, b, c, d } = viewLinear(v);
  return {
    x: Math.min(0, a * width) + Math.min(0, c * height),
    y: Math.min(0, b * width) + Math.min(0, d * height),
    w: Math.abs(a) * width + Math.abs(c) * height,
    h: Math.abs(b) * width + Math.abs(d) * height,
  };
}

/** The box around what a view of this size shows of the document's plane, in document pixels. */
export function visibleRect(v: View, viewWidth: number, viewHeight: number): PixelRect {
  const { a, b, c, d } = viewLinear(v), { zoom } = v, { x, y } = toDocument(v, { x: 0, y: 0 });
  return {
    x: x + (Math.min(0, a * viewWidth) + Math.min(0, b * viewHeight)) / zoom,
    y: y + (Math.min(0, c * viewWidth) + Math.min(0, d * viewHeight)) / zoom,
    w: (Math.abs(a) * viewWidth + Math.abs(b) * viewHeight) / zoom,
    h: (Math.abs(c) * viewWidth + Math.abs(d) * viewHeight) / zoom,
  };
}

/** `v` with the document point `p` at `at`. */
export function placed(v: View, p: Point, at: Point): View {
  const { x, y } = asSeen(v, p);
  return { ...v, panX: at.x - x * v.zoom, panY: at.y - y * v.zoom };
}

/** At another angle, with what is at `at` staying there. */
export function turnAbout(v: View, at: Point, angle: number): View {
  return placed({ ...v, angle: wrapAngle(angle) }, toDocument(v, at), at);
}

/** With what is seen flipped about the upright line at `x`: what leaned right leans left. */
export function mirrorAbout(v: View, x: number): View {
  return { ...v, panX: 2 * x - v.panX, angle: wrapAngle(-v.angle), mirrored: !v.mirrored };
}

export function zoomAbout(v: View, at: Point, zoom: number): View {
  return { ...v, zoom, panX: at.x - (at.x - v.panX) / v.zoom * zoom, panY: at.y - (at.y - v.panY) / v.zoom * zoom };
}

/** A view on whole pixels, and what that took off its pan. */
export interface WholeView { view: View; dx: number; dy: number }

/**
 * A square view on whole CSS pixels, or lines one pixel wide would be spread
 * over two: turning about the middle puts the origin on half pixels wherever
 * the view's width and height differ by an odd number. At other angles there
 * is no grid to be on.
 */
export function onPixels(v: View): WholeView {
  if (!isSquare(v)) return { view: v, dx: 0, dy: 0 };
  const view = { ...v, panX: Math.round(v.panX), panY: Math.round(v.panY) };
  return { view, dx: v.panX - view.panX, dy: v.panY - view.panY };
}

/**
 * The view as it was before that, to turn it from there: else it would creep
 * along by half a pixel a turn. Of a half a hair is missing, so that it is
 * rounded the same way again when the view comes back, whatever turning there
 * and back left in its last digits.
 */
export function offPixels({ view, dx, dy }: WholeView): View {
  const off = (by: number) => Math.max(-HALF, Math.min(HALF, by));
  return { ...view, panX: view.panX + off(dx), panY: view.panY + off(dy) };
}

const HALF = 0.5 - 1e-6;

/**
 * For a square view: the upright one that shows the same page for a view of
 * the turned size. Painted by that, the picture only has to be laid on the
 * view by its own `viewLinear`, so that its box is the view.
 */
export function asUpright(v: View, viewWidth: number, viewHeight: number): { view: View; width: number; height: number } {
  const { a, b, c, d } = viewLinear(v), across = a !== 0, width = across ? viewWidth : viewHeight, height = across ? viewHeight : viewWidth;
  const x = v.panX - laidAt(a, c, width, height), y = v.panY - laidAt(b, d, width, height);
  return { view: uprightView(v.zoom, a * x + b * y, c * x + d * y), width, height };
}

/** Where the origin of a picture that is turned by a square view goes, along one axis, for the picture to begin at 0. */
export const laidAt = (byX: number, byY: number, width: number, height: number): number => 0 - Math.min(0, byX * width) - Math.min(0, byY * height);

/**
 * How much of the page is in the view, relative to the most that could be:
 * what it shows of the page when that lies in its middle.
 */
export function shownShare(v: View, width: number, height: number, viewWidth: number, viewHeight: number): number {
  const middle = placed(v, { x: width / 2, y: height / 2 }, { x: viewWidth / 2, y: viewHeight / 2 });
  const possible = shownArea(middle, width, height, viewWidth, viewHeight);
  return possible > 0 ? shownArea(v, width, height, viewWidth, viewHeight) / possible : 0;
}

/** The area of the page inside the view, in CSS pixels. */
function shownArea(v: View, width: number, height: number, viewWidth: number, viewHeight: number): number {
  const shape = shownPage(v, width, height, viewWidth, viewHeight);
  return Math.abs(shape.reduce((sum, p, i) => sum + cross(shape.at(i - 1)!, p), 0)) / 2;
}

const cross = (p: Point, q: Point): number => p.x * q.y - q.x * p.y;

/** The middle of what is seen of the page, in document pixels; of all of it where none is. */
export function middleShown(v: View, width: number, height: number, viewWidth: number, viewHeight: number): Point {
  const middle = { x: width / 2, y: height / 2 };
  if (isSquare(v)) {
    const a = toDocument(v, { x: 0, y: 0 }), b = toDocument(v, { x: viewWidth, y: viewHeight });
    const between = (from: number, to: number, size: number) => {
      const first = Math.max(0, Math.min(from, to)), last = Math.min(size, Math.max(from, to));
      return last > first ? (first + last) / 2 : size / 2;
    };
    return { x: between(a.x, b.x, width), y: between(a.y, b.y, height) };
  }
  // Its centre of gravity, by the triangles from one corner.
  const shape = shownPage(v, width, height, viewWidth, viewHeight), from = shape[0];
  let area = 0, x = 0, y = 0;
  for (let i = 2; i < shape.length; i++) {
    const p = shape[i - 1], q = shape[i], by = cross({ x: p.x - from.x, y: p.y - from.y }, { x: q.x - from.x, y: q.y - from.y });
    area += by;
    x += by * (from.x + p.x + q.x) / 3;
    y += by * (from.y + p.y + q.y) / 3;
  }
  return Math.abs(area) > 1e-6 ? toDocument(v, { x: x / area, y: y / area }) : middle;
}

/** The corners of the part of the page inside the view, as they lie there; none where it is out of sight. */
function shownPage(v: View, width: number, height: number, viewWidth: number, viewHeight: number): Point[] {
  let shape = [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }].map(p => toView(v, p));
  // Cut off at each edge of the view in turn.
  const inside: ((p: Point) => number)[] = [p => p.x, p => viewWidth - p.x, p => p.y, p => viewHeight - p.y];
  for (const by of inside) {
    shape = shape.flatMap((p, i) => {
      const from = shape.at(i - 1)!, before = by(from), now = by(p);
      const crossing = (before < 0) !== (now < 0) ? [between(from, p, before / (before - now))] : [];
      return now < 0 ? crossing : [...crossing, p];
    });
  }
  return shape;
}

const between = (p: Point, q: Point, share: number): Point => ({ x: p.x + (q.x - p.x) * share, y: p.y + (q.y - p.y) * share });

const ARROWS: Record<string, Point> = {
  ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 },
};

/**
 * Where an arrow key goes on the page: one pixel along the axis that lies
 * nearest to the arrow as the page is seen, and with the page at 45° along the
 * one clockwise of it. Null for any other key.
 */
export function stepOf(v: Pick<View, 'angle' | 'mirrored'>, key: string): Point | null {
  const arrow = ARROWS[key];
  if (!arrow) return null;
  const { x, y } = onPage(v, arrow), lean = Math.abs(x) - Math.abs(y);
  const across = { x: Math.sign(x), y: 0 }, down = { x: 0, y: Math.sign(y) };
  if (Math.abs(lean) > 1e-9) return lean > 0 ? across : down;
  // Clockwise on the screen, whose y goes down.
  const seen = asSeen(v, across);
  return arrow.x * seen.y - arrow.y * seen.x > 0 ? across : down;
}
