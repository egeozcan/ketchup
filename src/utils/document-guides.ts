// src/utils/document-guides.ts
//
// Guides as the document is turned, flipped, cut or scaled: the lines of every
// kind that has any go where the drawing goes, whether they show or not, and
// undo puts back exactly what was there (as `document-symmetry.ts` has it for
// symmetry's lines). Points aren't kept on the page: most lie beside it.

import { GUIDE_KINDS, normalizeGuides, normalizePlacement, type GuideKind, type GuideSettings, type Placement } from '../engine/guides.js';
import type { Point } from '../types.js';
import { transformPoint, transformedSize, untransformPoint, type DocumentTransform } from './document-transform.js';

type Placed = GuideSettings['placed'];

/** Where the lines were on both sides of a change of the page, kept on its history entry; once that is undone or done again, where they were just before and after. */
export interface GuideChange { before: Placed; after: Placed }

export const guideChange = (before: GuideSettings, after: GuideSettings): GuideChange => ({ before: before.placed, after: after.placed });

/** An angle after a change of the page; `x` and `y` are how much longer that makes what lies level and upright. */
function turned(kind: GuideKind, angle: number, t: DocumentTransform, undone: boolean, x: number, y: number): number {
  if (t.type === 'rotate') return angle + (t.clockwise !== undone ? 90 : -90);
  if (t.type === 'flip') return -angle;
  // A horizon is a line of the drawing and leans with it. A grid stays one, as squares and equal sides are what it is for.
  if (kind !== 'one' || t.type !== 'scale' || x === y) return angle;
  const radians = (angle * Math.PI) / 180;
  return (Math.atan2(Math.sin(radians) * y, Math.cos(radians) * x) * 180) / Math.PI;
}

/** Settings for a width × height document (as `t` is applied to it) after `t`, or, `undone`, for the one after it as it was before. */
export function transformGuides(s: GuideSettings, width: number, height: number, t: DocumentTransform, undone = false): GuideSettings {
  const [x, y] = t.type !== 'scale' ? [1, 1] : undone ? [width / t.width, height / t.height] : [t.width / width, t.height / height];
  const move = (p: Point) => (undone ? untransformPoint : transformPoint)(p, width, height, t);
  const placed: Partial<Record<GuideKind, Placement>> = {};
  for (const kind of GUIDE_KINDS) {
    const at = s.placed[kind];
    if (at) placed[kind] = { points: at.points.map(move), angle: turned(kind, at.angle, t, undone, x, y), spacing: at.spacing * x };
  }
  const size = undone ? { width, height } : transformedSize(width, height, t);
  return normalizeGuides({ ...s, placed }, size.width, size.height);
}

const samePoint = (p: Point, q: Point) => p.x === q.x && p.y === q.y;

/**
 * Settings after undoing or redoing the change a 'crop' history entry holds,
 * which takes the document from size `now` to `size`: the lines as recorded,
 * save what the person changed since, which follows the drawing instead.
 */
export function restoreGuides(
  s: GuideSettings, { change, guides }: { change?: DocumentTransform; guides?: GuideChange }, undone: boolean,
  now: { width: number; height: number }, size: { width: number; height: number },
): GuideSettings {
  const first = undone ? size : now;
  const next = change ? transformGuides(s, first.width, first.height, change, undone) : s, placed = { ...next.placed };
  for (const kind of GUIDE_KINDS) {
    // The entry may come from storage.
    const [from, to] = (undone ? [guides?.after, guides?.before] : [guides?.before, guides?.after]).map(side => normalizePlacement(kind, side?.[kind]));
    const at = s.placed[kind], moved = placed[kind];
    if (!from || !to || !at || !moved) continue;
    placed[kind] = {
      points: at.points.map((p, i) => (samePoint(p, from.points[i]) ? to.points[i] : moved.points[i])),
      angle: at.angle === from.angle ? to.angle : moved.angle,
      spacing: at.spacing === from.spacing ? to.spacing : moved.spacing,
    };
  }
  return normalizeGuides({ ...next, placed }, size.width, size.height);
}
