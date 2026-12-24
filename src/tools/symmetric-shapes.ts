import type { Point, ShapeType } from '../types.js';
import { applyTransform, type SymmetryTransform } from '../engine/symmetry.js';
import { intersectRect, type PixelRect } from '../utils/image-diff.js';
import { drawShapePreview, shapeBounds } from './shapes.js';

/** Shapes that look the same mirrored left/right, and up/down, about the middle of their box. */
const SAME_FLIPPED_X = new Set<ShapeType>(['rectangle', 'circle', 'triangle', 'diamond', 'pentagon', 'hexagon', 'star', 'heart']);
const SAME_FLIPPED_Y = new Set<ShapeType>(['rectangle', 'circle', 'diamond', 'hexagon', 'arrow']);
const near = (p: Point, q: Point) => Math.hypot(p.x - q.x, p.y - q.y) < 0.01;

/** Whether the shape comes out the same under both transforms, as one drawn centred on a mirror line does. */
function sameShape(shape: ShapeType, start: Point, end: Point, s: SymmetryTransform, t: SymmetryTransform): boolean {
  if (shape === 'line') {
    const a = applyTransform(s, start.x, start.y), b = applyTransform(s, end.x, end.y);
    const c = applyTransform(t, start.x, start.y), d = applyTransform(t, end.x, end.y);
    return (near(a, c) && near(b, d)) || (near(a, d) && near(b, c));
  }
  const mx = (start.x + end.x) / 2, my = (start.y + end.y) / 2;
  if (!near(applyTransform(s, mx, my), applyTransform(t, mx, my))) return false;
  if (shape === 'circle' && Math.abs(Math.abs(end.x - start.x) - Math.abs(end.y - start.y)) < 0.01) return true;
  // How the one is turned as seen from the other (their inverses are their transposes).
  const a = s.a * t.a + s.b * t.b, d = s.c * t.c + s.d * t.d;
  if (Math.abs(Math.abs(a) - 1) > 1e-6 || Math.abs(Math.abs(d) - 1) > 1e-6) return false;
  return (a > 0 || SAME_FLIPPED_X.has(shape)) && (d > 0 || SAME_FLIPPED_Y.has(shape));
}

/** The transforms that each give a shape of their own: one drawn twice in place would only thicken its smoothed edges. */
function distinct(transforms: readonly SymmetryTransform[], shape: ShapeType, start: Point, end: Point): SymmetryTransform[] {
  const out: SymmetryTransform[] = [];
  for (const t of transforms) {
    if (!out.some(s => sameShape(shape, start, end, s, t))) out.push(t);
  }
  return out;
}

/**
 * drawShapePreview under every symmetry transform, for the preview and the
 * layer alike. Where filled copies overlap, all the fills go under all the
 * outlines, so no copy covers another's and the picture stays symmetric.
 */
export function drawSymmetricShape(
  ctx: CanvasRenderingContext2D, transforms: readonly SymmetryTransform[],
  shape: ShapeType, start: Point, end: Point,
  strokeColor: string, fillColor: string, useFill: boolean, lineWidth: number,
) {
  if (transforms.length <= 1) {
    drawShapePreview(ctx, shape, start, end, strokeColor, fillColor, useFill, lineWidth);
    return;
  }
  const copies = distinct(transforms, shape, start, end);
  const lay = (stroke: string, fill: boolean) => {
    for (const t of copies) {
      ctx.save();
      ctx.transform(t.a, t.b, t.c, t.d, t.e, t.f);
      drawShapePreview(ctx, shape, start, end, stroke, fillColor, fill, lineWidth);
      ctx.restore();
    }
  };
  if (useFill && shape !== 'line') lay('rgba(0,0,0,0)', true);
  lay(strokeColor, false);
}

/** The box around each copy that drawSymmetricShape draws, whether it is on the document or not. */
export function symmetricShapeBoxes(
  transforms: readonly SymmetryTransform[], start: Point, end: Point, lineWidth: number,
): PixelRect[] {
  const own = shapeBounds(start, end, lineWidth);
  if (transforms.length <= 1) return [own];
  return transforms.map(t => {
    const corners = [[own.x, own.y], [own.x + own.w, own.y], [own.x, own.y + own.h], [own.x + own.w, own.y + own.h]]
      .map(([x, y]) => applyTransform(t, x, y));
    const x = Math.floor(Math.min(...corners.map(p => p.x)));
    const y = Math.floor(Math.min(...corners.map(p => p.y)));
    return { x, y, w: Math.ceil(Math.max(...corners.map(p => p.x))) - x, h: Math.ceil(Math.max(...corners.map(p => p.y))) - y };
  });
}

/** Where drawSymmetricShape can paint, for the undo patch: a box per copy, or one around them all where that is no more to read. */
export function symmetricShapeRegion(
  transforms: readonly SymmetryTransform[], start: Point, end: Point, lineWidth: number, docWidth: number, docHeight: number,
): PixelRect | PixelRect[] {
  const all = symmetricShapeBoxes(transforms, start, end, lineWidth);
  if (transforms.length <= 1) return all[0];
  const boxes: PixelRect[] = [];
  let area = 0, left = docWidth, top = docHeight, right = 0, bottom = 0;
  for (const box of all) {
    const shown = intersectRect(box, { x: 0, y: 0, w: docWidth, h: docHeight });
    if (!shown) continue;
    const { x, y, w, h } = shown;
    boxes.push(shown);
    area += w * h;
    left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x + w); bottom = Math.max(bottom, y + h);
  }
  if (boxes.length === 0) return { x: 0, y: 0, w: 0, h: 0 };
  return area * 2 < (right - left) * (bottom - top) ? boxes : { x: left, y: top, w: right - left, h: bottom - top };
}
