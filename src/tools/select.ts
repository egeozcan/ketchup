import type { PixelRect } from '../utils/image-diff.js';
import type { Point } from '../types.js';
import { boxInView, isSquare, toView, type View } from '../utils/view.js';

/** Strokes `trace` in black and white dashes, as the outline will be that takes its place. */
function dashed(ctx: CanvasRenderingContext2D, trace: () => void) {
  ctx.save();
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  for (const [colour, offset] of [['#000', 0], ['#fff', 4]] as const) {
    ctx.strokeStyle = colour;
    ctx.lineDashOffset = offset;
    ctx.beginPath();
    trace();
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * The box being dragged out on the page, along the inside of its edge. `ctx`
 * is here as below in the view's CSS pixels, so that the dashes are.
 */
export function drawSelectionBox(ctx: CanvasRenderingContext2D, box: PixelRect, view: View) {
  if (isSquare(view)) {
    const { x, y, w, h } = boxInView(view, box);
    dashed(ctx, () => ctx.rect(Math.round(x) + 0.5, Math.round(y) + 0.5, Math.max(0, Math.round(w) - 1), Math.max(0, Math.round(h) - 1)));
    return;
  }
  const inset = 0.5 / view.zoom;
  const [x0, y0, x1, y1] = [box.x + inset, box.y + inset, box.x + Math.max(box.w - inset, inset), box.y + Math.max(box.h - inset, inset)];
  dashed(ctx, () => {
    [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }].map(p => toView(view, p))
      .forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
  });
}

/** The ellipse in the box being dragged out. */
export function drawSelectionEllipse(ctx: CanvasRenderingContext2D, box: PixelRect, view: View) {
  const isAlong = isSquare(view), at = toView(view, { x: box.x + box.w / 2, y: box.y + box.h / 2 });
  const { x, y, w, h } = isAlong ? boxInView(view, box) : { ...at, w: box.w * view.zoom, h: box.h * view.zoom };
  const [cx, cy] = isAlong ? [x + w / 2, y + h / 2] : [x, y];
  // Mirrored, an ellipse is the same one: only the turn is left.
  const turned = isAlong ? 0 : view.angle * Math.PI / 180;
  dashed(ctx, () => ctx.ellipse(cx, cy, Math.max(0, w / 2 - 0.5), Math.max(0, h / 2 - 0.5), turned, 0, Math.PI * 2));
}

/** The line of a lasso or polygon so far, and fainter, the one that would close it. */
export function drawSelectionLine(ctx: CanvasRenderingContext2D, points: readonly Point[]) {
  if (points.length < 2) return;
  const first = points[0], last = points[points.length - 1];
  dashed(ctx, () => points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))));
  if (points.length < 3) return;
  ctx.save();
  ctx.globalAlpha = 0.5;
  dashed(ctx, () => { ctx.moveTo(last.x, last.y); ctx.lineTo(first.x, first.y); });
  ctx.restore();
}

/** A polygon's corners: the first larger, as a press on it closes the polygon, and filled while one now would. */
export function drawPolygonCorners(ctx: CanvasRenderingContext2D, corners: readonly Point[], touch: boolean, closes: boolean) {
  ctx.save();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#3b82f6';
  corners.forEach(({ x, y }, i) => {
    ctx.fillStyle = i === 0 && closes ? '#3b82f6' : '#fff';
    ctx.beginPath();
    ctx.arc(x, y, i === 0 ? (touch ? 9 : 5) : touch ? 4 : 2.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  });
  ctx.restore();
}

const LABEL_FONT = '12px system-ui, sans-serif';
const LABEL_HEIGHT = 20;
const LABEL_PADDING = 6;

/**
 * `text` on a dark tag beside the pointer at `at`, or, as a finger covers
 * that, above it; always within the view's width × height.
 */
export function drawPointerLabel(
  ctx: CanvasRenderingContext2D, text: string, at: Point, touch: boolean, width: number, height: number,
) {
  ctx.save();
  ctx.font = LABEL_FONT;
  ctx.textBaseline = 'middle';
  const w = Math.ceil(ctx.measureText(text).width) + LABEL_PADDING * 2;
  const [left, top] = touch ? [at.x - w / 2, at.y - 44 - LABEL_HEIGHT] : [at.x + 14, at.y + 14];
  const x = Math.round(Math.max(4, Math.min(width - w - 4, left)));
  // Below the finger where there is no room above it.
  const y = Math.round(top < 4 && touch ? at.y + 44 : Math.max(4, Math.min(height - LABEL_HEIGHT - 4, top)));
  ctx.fillStyle = 'rgba(30, 30, 30, 0.88)';
  ctx.beginPath();
  ctx.roundRect(x, y, w, LABEL_HEIGHT, 4);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.fillText(text, x + LABEL_PADDING, y + LABEL_HEIGHT / 2 + 0.5);
  ctx.restore();
}
