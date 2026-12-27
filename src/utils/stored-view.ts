import type { ProjectStateRecord, StoredViewTurn } from '../storage/types.js';
import { isUpright, onPixels, placed, toDocument, uprightView, wrapAngle, type View } from './view.js';

type ViewFields = Pick<ProjectStateRecord, 'zoom' | 'panX' | 'panY' | 'viewTurn' | 'viewportWidth' | 'viewportHeight'>;

/** Of a view that is so far off, nothing can be told but that it shows nothing. */
export const MAX_PAN = 1e7;

/**
 * What is stored of a view. One that is turned or mirrored has that apart, and
 * in its place the upright one with the same part of the page in the middle:
 * builds that know of no angle show that.
 */
export function viewRecord(view: View, size: { width: number; height: number } | null): ViewFields {
  const { zoom, panX, panY, angle, mirrored } = view, sizes = { viewportWidth: size?.width, viewportHeight: size?.height };
  if (isUpright(view)) return { zoom, panX, panY, ...sizes };
  const middle = { x: (size?.width ?? 0) / 2, y: (size?.height ?? 0) / 2 };
  const { view: upright } = onPixels(placed(uprightView(zoom, 0, 0), toDocument(view, middle), middle));
  return { zoom, panX: upright.panX, panY: upright.panY, viewTurn: { angle, mirrored, panX, panY }, ...sizes };
}

/** How the page lies by a record of any origin; null where that says nothing that could be, and the page lies upright. */
export function viewTurnOf(value: unknown): StoredViewTurn | null {
  if (typeof value !== 'object' || value === null) return null;
  const { angle, mirrored, panX, panY } = value as Partial<Record<keyof StoredViewTurn, unknown>>;
  if (![angle, panX, panY].every(Number.isFinite) || typeof mirrored !== 'boolean') return null;
  if (Math.abs(panX as number) > MAX_PAN || Math.abs(panY as number) > MAX_PAN) return null;
  const turn = { angle: wrapAngle(angle as number), mirrored, panX: panX as number, panY: panY as number };
  return isUpright(turn) ? null : turn;
}

/** The view that is stored; null in a project of before there was any. */
export function viewOfRecord({ zoom, panX, panY, viewTurn }: ViewFields): View | null {
  if (zoom == null || panX == null || panY == null) return null;
  return { ...uprightView(zoom, panX, panY), ...viewTurnOf(viewTurn) };
}
