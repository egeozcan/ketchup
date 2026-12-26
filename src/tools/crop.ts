import type { Point } from '../types.js';
import { asSeen, isSquare, isUpright, viewLinear, type View } from '../utils/view.js';

export type CropHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'move';

export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The proportions to choose from: any, or width to height. */
export const CROP_RATIOS: readonly string[] = ['free', '1:1', '4:3', '3:2', '16:9', '3:4', '2:3', '9:16'];

const HANDLE_SIZE = 8;

/**
 * Draw the crop overlay on the preview canvas: dim area outside crop rect,
 * solid border, 8 resize handles, and dimensions label.
 * All coordinates are in document space; caller must set up the view's transform first.
 */
export function drawCropOverlay(
  ctx: CanvasRenderingContext2D,
  rect: CropRect,
  docWidth: number,
  docHeight: number,
  view: View,
) {
  const { zoom } = view;
  const hs = HANDLE_SIZE / zoom;
  const half = hs / 2;

  // Dim area outside crop rect using four rectangles (avoid clearRect issues)
  ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
  if (isSquare(view)) {
    // Top
    ctx.fillRect(0, 0, docWidth, rect.y);
    // Bottom
    ctx.fillRect(0, rect.y + rect.h, docWidth, docHeight - rect.y - rect.h);
    // Left
    ctx.fillRect(0, rect.y, rect.x, rect.h);
    // Right
    ctx.fillRect(rect.x + rect.w, rect.y, docWidth - rect.x - rect.w, rect.h);
  } else {
    // In one, as where two meet at an angle a line would show.
    ctx.beginPath();
    ctx.rect(0, 0, docWidth, docHeight);
    ctx.rect(rect.x, rect.y, rect.w, rect.h);
    ctx.fill('evenodd');
  }

  // Border
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1 / zoom;
  ctx.setLineDash([]);
  ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);

  // Handles
  const handlePositions: { cx: number; cy: number }[] = [
    { cx: rect.x, cy: rect.y },                         // nw
    { cx: rect.x + rect.w / 2, cy: rect.y },            // n
    { cx: rect.x + rect.w, cy: rect.y },                // ne
    { cx: rect.x + rect.w, cy: rect.y + rect.h / 2 },  // e
    { cx: rect.x + rect.w, cy: rect.y + rect.h },       // se
    { cx: rect.x + rect.w / 2, cy: rect.y + rect.h },   // s
    { cx: rect.x, cy: rect.y + rect.h },                // sw
    { cx: rect.x, cy: rect.y + rect.h / 2 },            // w
  ];

  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#3b82f6';
  ctx.lineWidth = 1 / zoom;
  for (const { cx, cy } of handlePositions) {
    ctx.fillRect(cx - half, cy - half, hs, hs);
    ctx.strokeRect(cx - half, cy - half, hs, hs);
  }

  // Dimensions label
  const label = `${Math.round(rect.w)} \u00d7 ${Math.round(rect.h)}`;
  const fontSize = Math.max(10, 12 / zoom);
  ctx.font = `${fontSize}px system-ui, sans-serif`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  let labelX = rect.x + rect.w;
  let labelY = rect.y + rect.h;
  const metrics = ctx.measureText(label);
  const pad = 3 / zoom;
  if (!isUpright(view)) {
    // Upright on the screen all the same, from the corner that is lowest
    // there: beginning under the right one of two, or else in the middle.
    const corners = [{ x: rect.x, y: rect.y }, { x: rect.x + rect.w, y: rect.y }, { x: rect.x, y: rect.y + rect.h }, { x: rect.x + rect.w, y: rect.y + rect.h }];
    const lowest = corners.reduce((best, p) => {
      const { x, y } = asSeen(view, { x: p.x - best.x, y: p.y - best.y });
      return y > 1e-6 || (y > -1e-6 && x > 0) ? p : best;
    });
    const { a, b, c, d } = viewLinear(view);
    ctx.transform(a, c, b, d, lowest.x, lowest.y);
    labelX = isSquare(view) ? 0 : metrics.width / 2 + pad;
    labelY = 0;
  }
  labelY += 4 / zoom;
  // Background
  ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
  ctx.fillRect(
    labelX - metrics.width - pad * 2,
    labelY,
    metrics.width + pad * 2,
    fontSize + pad * 2,
  );
  // Text
  ctx.fillStyle = '#ffffff';
  ctx.fillText(label, labelX - pad, labelY + pad);
}

/**
 * Hit-test pointer position against crop rect handles and interior.
 * Returns handle name, 'move' if inside rect, or null if outside.
 */
export function hitTestCropHandle(
  rect: CropRect,
  p: Point,
  zoom: number,
  /** How far (viewport pixels) a handle reaches: its drawn half-size unless given (bigger for touch). */
  reachPx = HANDLE_SIZE / 2,
): CropHandle | null {
  const inside = p.x >= rect.x && p.x <= rect.x + rect.w && p.y >= rect.y && p.y <= rect.y + rect.h;
  // Inside a rect small on screen, big handles would leave nothing to move it
  // by: there they reach at most a quarter of its narrower side.
  if (inside) reachPx = Math.min(reachPx, Math.min(Math.abs(rect.w), Math.abs(rect.h)) * zoom / 4);
  const half = reachPx / zoom;

  const handles: { handle: CropHandle; cx: number; cy: number }[] = [
    { handle: 'nw', cx: rect.x, cy: rect.y },
    { handle: 'n',  cx: rect.x + rect.w / 2, cy: rect.y },
    { handle: 'ne', cx: rect.x + rect.w, cy: rect.y },
    { handle: 'e',  cx: rect.x + rect.w, cy: rect.y + rect.h / 2 },
    { handle: 'se', cx: rect.x + rect.w, cy: rect.y + rect.h },
    { handle: 's',  cx: rect.x + rect.w / 2, cy: rect.y + rect.h },
    { handle: 'sw', cx: rect.x, cy: rect.y + rect.h },
    { handle: 'w',  cx: rect.x, cy: rect.y + rect.h / 2 },
  ];

  // The nearest handle in reach (square, as drawn).
  let nearest: CropHandle | null = null, best = Infinity;
  for (const { handle, cx, cy } of handles) {
    const d = Math.max(Math.abs(p.x - cx), Math.abs(p.y - cy));
    if (d <= half && d < best) {
      best = d;
      nearest = handle;
    }
  }
  if (nearest) return nearest;

  // Interior -> move
  if (inside) return 'move';

  return null;
}

/**
 * Parse an aspect ratio string (e.g. "16:9") into a numeric ratio (width/height),
 * or return null for "free".
 */
export function parseAspectRatio(ratio: string): number | null {
  if (ratio === 'free') return null;
  const parts = ratio.split(':');
  if (parts.length !== 2) return null;
  const w = parseFloat(parts[0]);
  const h = parseFloat(parts[1]);
  if (!w || !h) return null;
  return w / h;
}

/**
 * Constrain a rectangle to an aspect ratio, adjusting based on which handle
 * is being dragged. Returns the adjusted rect.
 */
export function constrainCropToRatio(
  rect: CropRect,
  ratio: number,
  handle: CropHandle | 'draw',
): CropRect {
  const { x, y, w, h } = rect;
  const absW = Math.abs(w);
  const absH = Math.abs(h);
  const signW = w >= 0 ? 1 : -1;
  const signH = h >= 0 ? 1 : -1;

  let newW: number;
  let newH: number;

  if (handle === 'n' || handle === 's') {
    // Vertical edge drag: height is primary
    newH = absH;
    newW = absH * ratio;
  } else if (handle === 'e' || handle === 'w') {
    // Horizontal edge drag: width is primary
    newW = absW;
    newH = absW / ratio;
  } else {
    // Corner or initial draw: larger dimension is primary
    if (absW / ratio >= absH) {
      newW = absW;
      newH = absW / ratio;
    } else {
      newH = absH;
      newW = absH * ratio;
    }
  }

  const adjW = newW * signW;
  const adjH = newH * signH;

  // For handles that move the left edge, recalculate x so the right edge stays fixed.
  const adjustX = handle === 'nw' || handle === 'w' || handle === 'sw';
  // For handles that move the top edge, recalculate y so the bottom edge stays fixed.
  const adjustY = handle === 'nw' || handle === 'n' || handle === 'ne';

  const newX = adjustX ? (x + w) - adjW : x;
  const newY = adjustY ? (y + h) - adjH : y;

  return { x: newX, y: newY, w: adjW, h: adjH };
}
