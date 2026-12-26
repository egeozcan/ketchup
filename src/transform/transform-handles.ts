import type { Point } from '../types.js';
import type { HandleType, HandleConfig } from './transform-types.js';
import { asSeen, onPage, toView, type View } from '../utils/view.js';

/** The transform's corners as shown: top-left, top-right, bottom-right, bottom-left. */
type Corners = [Point, Point, Point, Point];

const mid = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/**
 * Get handle positions in document space: on the corners as shown (so on a
 * perspective warp's corners) and halfway along its edges.
 */
export function getDocHandlePositions(corners: Corners): Record<HandleType, Point> {
  const [nw, ne, se, sw] = corners;
  return { nw, n: mid(nw, ne), ne, e: mid(ne, se), se, s: mid(se, sw), sw, w: mid(sw, nw) };
}

/** What a press can take hold of: where it is in the view, and how far from there it is taken. */
export interface Grip extends Point { r: number }

/** The handles of what has these corners, the rotation handle too. */
export function gripsOf(corners: Corners, config: HandleConfig, view: View): Grip[] {
  return [...Object.values(getDocHandlePositions(corners)), getRotationHandlePos(corners, config, view.zoom)]
    .map(p => ({ ...toView(view, p), r: config.hitRadius }));
}

/** The middle of the corners: the transform's centre, or a perspective warp's. */
function cornersCenter(corners: Corners): Point {
  return {
    x: (corners[0].x + corners[1].x + corners[2].x + corners[3].x) / 4,
    y: (corners[0].y + corners[1].y + corners[2].y + corners[3].y) / 4,
  };
}

/**
 * Get the rotation handle position in document space: out from the middle of
 * the top edge as shown, so a warped edge never runs under it.
 */
export function getRotationHandlePos(
  corners: Corners,
  config: HandleConfig,
  zoom: number,
): Point {
  const topCenter = mid(corners[0], corners[1]);
  const center = cornersCenter(corners);
  let dx = topCenter.x - center.x;
  let dy = topCenter.y - center.y;
  let len = Math.sqrt(dx * dx + dy * dy);
  if (len < 1) {
    // The top edge's middle is (nearly) the centre, as on a symmetric bow-tie
    // or a float under 2 px tall: go out square to the top edge instead, on
    // the side away from the bottom edge, clear of the handles there.
    dx = corners[1].y - corners[0].y;
    dy = corners[0].x - corners[1].x;
    const bottom = mid(corners[2], corners[3]);
    if (dx * (topCenter.x - bottom.x) + dy * (topCenter.y - bottom.y) < 0) {
      dx = -dx;
      dy = -dy;
    }
    len = Math.sqrt(dx * dx + dy * dy);
    if (len < 1) return topCenter;
  }
  const offsetPx = config.rotationStemLength / zoom;
  return {
    x: topCenter.x + (dx / len) * offsetPx,
    y: topCenter.y + (dy / len) * offsetPx,
  };
}

/**
 * Hit-test the 8 resize handles. Returns the nearest one in reach (warped
 * corners and midpoints can meet), or null.
 */
export function hitTestHandle(
  docPoint: Point,
  corners: Corners,
  config: HandleConfig,
  zoom: number,
): HandleType | null {
  const positions = getDocHandlePositions(corners);
  const full = config.hitRadius / zoom;
  // Inside a float small on screen, full-size handles would cover it and leave
  // nothing to move it by: there each reaches at most a quarter of the float's
  // extent in the direction it resizes (both, for a corner).
  const inside = isInsideTransform(docPoint, corners);
  const across = Math.hypot(positions.e.x - positions.w.x, positions.e.y - positions.w.y);
  const down = Math.hypot(positions.s.x - positions.n.x, positions.s.y - positions.n.y);

  let nearest: HandleType | null = null;
  let best = Infinity;
  for (const [key, hp] of Object.entries(positions) as [HandleType, Point][]) {
    let reach = full;
    if (inside) {
      const extent = key === 'e' || key === 'w' ? across : key === 'n' || key === 's' ? down : Math.min(across, down);
      reach = Math.min(full, extent / 4);
    }
    const dx = docPoint.x - hp.x;
    const dy = docPoint.y - hp.y;
    const d2 = dx * dx + dy * dy;
    if (d2 <= reach * reach && d2 <= best) {
      best = d2;
      nearest = key;
    }
  }
  return nearest;
}

/**
 * Hit-test the rotation handle.
 */
export function hitTestRotationHandle(
  docPoint: Point,
  corners: Corners,
  config: HandleConfig,
  zoom: number,
): boolean {
  const hp = getRotationHandlePos(corners, config, zoom);
  const hitDist = config.hitRadius / zoom;
  const dx = docPoint.x - hp.x;
  const dy = docPoint.y - hp.y;
  return dx * dx + dy * dy <= hitDist * hitDist;
}

/**
 * Test if a document-space point is inside the outline the corners make (by
 * nonzero winding, as a self-intersecting perspective warp is filled), or on it.
 */
export function isInsideTransform(docPoint: Point, corners: Corners): boolean {
  const { x, y } = docPoint;
  let winding = 0;
  for (let i = 0; i < 4; i++) {
    const p = corners[i], n = corners[(i + 1) % 4];
    const cross = (n.x - p.x) * (y - p.y) - (x - p.x) * (n.y - p.y);
    // On the edge itself.
    if (cross === 0 && Math.min(p.x, n.x) <= x && x <= Math.max(p.x, n.x)
      && Math.min(p.y, n.y) <= y && y <= Math.max(p.y, n.y)) return true;
    if (p.y <= y) {
      if (n.y > y && cross > 0) winding++;
    } else if (n.y <= y && cross < 0) {
      winding--;
    }
  }
  return winding !== 0;
}

/**
 * Draw all 8 resize handles on a viewport-space canvas context.
 */
export function drawHandles(
  ctx: CanvasRenderingContext2D,
  corners: Corners,
  config: HandleConfig,
  zoom: number,
): void {
  const positions = getDocHandlePositions(corners);
  const halfSize = config.size / 2 / zoom;

  ctx.save();
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#3b82f6';
  ctx.lineWidth = 1.5 / zoom;

  for (const hp of Object.values(positions)) {
    if (config.shape === 'circle') {
      ctx.beginPath();
      ctx.arc(hp.x, hp.y, halfSize, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.fillRect(hp.x - halfSize, hp.y - halfSize, halfSize * 2, halfSize * 2);
      ctx.strokeRect(hp.x - halfSize, hp.y - halfSize, halfSize * 2, halfSize * 2);
    }
  }
  ctx.restore();
}

/**
 * Draw the rotation handle (stem line + circle).
 */
export function drawRotationHandle(
  ctx: CanvasRenderingContext2D,
  corners: Corners,
  config: HandleConfig,
  zoom: number,
): void {
  const topCenter = mid(corners[0], corners[1]);
  const handlePos = getRotationHandlePos(corners, config, zoom);
  const radius = (config.shape === 'circle' ? 8 : 6) / zoom;

  ctx.save();
  ctx.strokeStyle = '#3b82f6';
  ctx.lineWidth = 1.5 / zoom;
  ctx.fillStyle = '#ffffff';

  ctx.beginPath();
  ctx.moveTo(topCenter.x, topCenter.y);
  ctx.lineTo(handlePos.x, handlePos.y);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(handlePos.x, handlePos.y, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.restore();
}

/**
 * Get positions for commit/cancel floating buttons: out from the top-right
 * corner as shown, diagonally between the float's own up and right, so
 * neither the top-right corner nor the rotation handle above the top edge
 * ends up under them, however narrow the float.
 */
export function getCommitCancelPositions(
  corners: Corners,
  config: HandleConfig,
  zoom: number,
  /** The corner they sit out from: 1, the top-right, unless there is no room there. */
  corner: 0 | 1 | 2 | 3 = 1,
): { commitCenter: Point; cancelCenter: Point; buttonRadius: number } {
  const tr = corners[corner];
  const center = cornersCenter(corners);
  const unit = (p: Point) => {
    const l = Math.hypot(p.x - center.x, p.y - center.y);
    return l > 0 ? { x: (p.x - center.x) / l, y: (p.y - center.y) / l } : { x: 0, y: 0 };
  };
  // The corner's two edges' outward directions: up or down, right or left.
  const up = unit(corner < 2 ? mid(corners[0], corners[1]) : mid(corners[2], corners[3]));
  const right = unit(corner === 1 || corner === 2 ? mid(corners[1], corners[2]) : mid(corners[3], corners[0]));
  let dx = up.x + right.x;
  let dy = up.y + right.y;
  let len = Math.sqrt(dx * dx + dy * dy);
  if (len < 1e-6) {
    dx = tr.x - center.x;
    dy = tr.y - center.y;
    len = Math.sqrt(dx * dx + dy * dy);
  }
  const touch = config.shape === 'circle';
  const offsetPx = (touch ? 38 : 30) / zoom;
  const buttonRadius = (touch ? 22 : 12) / zoom;
  const gap = (touch ? 48 : 28) / zoom;

  const ux = len > 1e-6 ? dx / len : Math.SQRT1_2, uy = len > 1e-6 ? dy / len : -Math.SQRT1_2;
  // The cancel button beside it, further out along that side (level with it
  // on an upright float), so it stays clear of the handles however the float
  // is turned or flipped.
  const px = right.x || right.y ? right.x : 1, py = right.x || right.y ? right.y : 0;

  return {
    commitCenter: { x: tr.x + ux * offsetPx, y: tr.y + uy * offsetPx },
    cancelCenter: { x: tr.x + ux * offsetPx + px * gap, y: tr.y + uy * offsetPx + py * gap },
    buttonRadius,
  };
}

/**
 * Draw commit (checkmark) and cancel (X) buttons, whose signs stand upright on
 * the screen however the page lies.
 */
export function drawCommitCancelButtons(
  ctx: CanvasRenderingContext2D,
  buttons: { commitCenter: Point; cancelCenter: Point; buttonRadius: number },
  view: View,
): void {
  const { commitCenter, cancelCenter, buttonRadius } = buttons, { zoom } = view;
  const line = (center: Point, ...points: [x: number, y: number][]) => points.forEach(([x, y], i) => {
    const by = onPage(view, { x, y }), at = { x: center.x + by.x, y: center.y + by.y };
    if (i) ctx.lineTo(at.x, at.y);
    else ctx.moveTo(at.x, at.y);
  });

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Commit button — white fill with green border and checkmark
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#22c55e';
  ctx.lineWidth = 1.5 / zoom;
  ctx.beginPath();
  ctx.arc(commitCenter.x, commitCenter.y, buttonRadius, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  // Checkmark
  ctx.strokeStyle = '#16a34a';
  ctx.lineWidth = 1.5 / zoom;
  ctx.beginPath();
  const cs = buttonRadius * 0.4;
  line(commitCenter, [-cs, cs * 0.1], [-cs * 0.15, cs * 0.65], [cs, -cs * 0.55]);
  ctx.stroke();

  // Cancel button — white fill with red border and X
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#ef4444';
  ctx.lineWidth = 1.5 / zoom;
  ctx.beginPath();
  ctx.arc(cancelCenter.x, cancelCenter.y, buttonRadius, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  // X mark
  ctx.strokeStyle = '#dc2626';
  ctx.lineWidth = 1.5 / zoom;
  ctx.beginPath();
  const xs = buttonRadius * 0.32;
  line(cancelCenter, [-xs, -xs], [xs, xs]);
  line(cancelCenter, [xs, -xs], [-xs, xs]);
  ctx.stroke();

  ctx.restore();
}

/** Which way each handle of an upright box lies from its middle. */
export const HANDLE_SIDES: Record<HandleType, Point> = {
  nw: { x: -1, y: -1 }, n: { x: 0, y: -1 }, ne: { x: 1, y: -1 }, e: { x: 1, y: 0 },
  se: { x: 1, y: 1 }, s: { x: 0, y: 1 }, sw: { x: -1, y: 1 }, w: { x: -1, y: 0 },
};

/** The resize cursor that points nearest to a direction on the page, as the page lies in the view. */
export function resizeCursor(view: View, direction: Point): string {
  const { x, y } = asSeen(view, direction);
  // 0° is right, 90° down; cursors repeat every 180°.
  const deg = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 180;
  if (deg < 22.5 || deg >= 157.5) return 'ew-resize';
  if (deg < 67.5) return 'nwse-resize';
  if (deg < 112.5) return 'ns-resize';
  return 'nesw-resize';
}

/**
 * The resize cursor for a handle, pointing the way it lies from the centre as
 * shown, so a rotated, flipped, skewed or warped float gets the right one.
 */
export function getHandleCursor(handle: HandleType, corners: Corners, view: View): string {
  const positions = getDocHandlePositions(corners);
  const c = cornersCenter(corners);
  const out = (h: HandleType) => {
    const p = positions[h], l = Math.hypot(p.x - c.x, p.y - c.y);
    return l > 1e-9 ? { x: (p.x - c.x) / l, y: (p.y - c.y) / l } : { x: 0, y: 0 };
  };
  // A corner points out between its two edges, whatever the float's proportions.
  const [a, b] = handle.length === 2 ? [out(handle[0] as HandleType), out(handle[1] as HandleType)] : [out(handle), { x: 0, y: 0 }];
  const direction = { x: a.x + b.x, y: a.y + b.y };
  return resizeCursor(view, Math.hypot(direction.x, direction.y) < 1e-9 ? HANDLE_SIDES[handle] : direction);
}

/**
 * Get the CSS cursor for a given document-space point.
 */
export function getCursorForPoint(
  docPoint: Point,
  corners: Corners,
  config: HandleConfig,
  view: View,
): string {
  const { zoom } = view;
  if (hitTestRotationHandle(docPoint, corners, config, zoom)) {
    return 'grab';
  }

  const handle = hitTestHandle(docPoint, corners, config, zoom);
  if (handle) return getHandleCursor(handle, corners, view);

  if (isInsideTransform(docPoint, corners)) {
    return 'move';
  }

  return 'crosshair';
}
