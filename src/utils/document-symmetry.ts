// src/utils/document-symmetry.ts
//
// Symmetry as the document is turned, flipped, cut or scaled: its centre and
// lines go where the drawing under them went, and undo puts back exactly what
// was there, which working backwards can't (a centre cut off by a crop was
// moved to the new edge).

import { clampCentre, flipLines, normalizeSymmetry, turnQuarter, type SymmetryMode, type SymmetrySettings } from '../engine/symmetry.js';
import { transformPoint, transformedSize, untransformPoint, type DocumentTransform } from './document-transform.js';

/** Where the lines are: what a change of the document moves. */
export type SymmetryPlacement = Pick<SymmetrySettings, 'mode' | 'angle' | 'centre'>;

/** The placement on both sides of a change, kept on its history entry; once that is undone or done again, what it was just before and after. */
export interface SymmetryChange { before: SymmetryPlacement; after: SymmetryPlacement }

const placement = ({ mode, angle, centre }: SymmetrySettings): SymmetryPlacement => ({ mode, angle, centre });

export function symmetryChange(before: SymmetrySettings, after: SymmetrySettings): SymmetryChange {
  return { before: placement(before), after: placement(after) };
}

/** Settings for a width × height document (as `t` is applied to it) after `t`, or, `undone`, for the one after it as it was before. */
export function transformSymmetry(s: SymmetrySettings, width: number, height: number, t: DocumentTransform, undone = false): SymmetrySettings {
  const size = undone ? { width, height } : transformedSize(width, height, t);
  const centre = s.centre && clampCentre((undone ? untransformPoint : transformPoint)(s.centre, width, height, t), size.width, size.height);
  if (t.type === 'rotate') return { ...turnQuarter(s, t.clockwise !== undone), centre };
  return { ...(t.type === 'flip' ? flipLines(s, t.axis) : s), centre };
}

const samePoint = (a: SymmetryPlacement['centre'], b: SymmetryPlacement['centre']) => a === b || (!!a && !!b && a.x === b.x && a.y === b.y);

/**
 * Settings after undoing or redoing the change a 'crop' history entry holds,
 * which takes the document from size `now` to `size`: as recorded, save what
 * the person changed since, which follows the drawing instead.
 */
export function restoreSymmetry(
  s: SymmetrySettings, { change, symmetry }: { change?: DocumentTransform; symmetry?: SymmetryChange }, undone: boolean,
  now: { width: number; height: number }, size: { width: number; height: number },
): SymmetrySettings {
  const first = undone ? size : now;
  const next = change ? transformSymmetry(s, first.width, first.height, change, undone) : { ...s };
  const from = undone ? symmetry?.after : symmetry?.before, to = undone ? symmetry?.before : symmetry?.after;
  if (from && to) {
    if (samePoint(from.centre, s.centre)) next.centre = to.centre;
    if (from.mode === s.mode && from.angle === s.angle) Object.assign(next, { mode: to.mode, angle: to.angle });
  }
  // The entry may come from storage.
  return normalizeSymmetry(next, size.width, size.height);
}

/** The mode the shortcut turns back on, after a turn of the document. */
export function turnedMode(mode: SymmetryMode, change: DocumentTransform | undefined): SymmetryMode {
  if (change?.type !== 'rotate') return mode;
  return mode === 'horizontal' ? 'vertical' : mode === 'vertical' ? 'horizontal' : mode;
}
