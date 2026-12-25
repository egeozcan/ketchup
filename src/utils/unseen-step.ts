import { ADJUSTMENTS, sameAdjustment } from '../engine/adjustments.js';
import type { HistoryEntry, LayerCopy, LayerMask, LayerSnapshot, StackPlace } from '../types.js';

/**
 * Whether a step is sure to have left the picture as it was: one that Child
 * Mode, which shows nothing else, goes past in Undo and Redo, or a press would
 * seem to do nothing. False where that isn't plain from the step itself.
 */
export function isUnseenStep(entry: HistoryEntry): boolean {
  switch (entry.type) {
    // A layer that is added is empty.
    case 'selection': case 'add-layer': case 'rename': case 'alpha-lock': return true;
    case 'mask': return hidesNothing(entry.before) && hidesNothing(entry.after);
    case 'props': return Object.keys(entry.before).every(key => key === 'maskLinked');
    case 'stack': {
      const { beforeOrder, afterOrder, removed, added } = entry, come = [...removed, ...added];
      if (!come.every(changesNothing)) return false;
      const without = new Set(come.map(({ id }) => id));
      return sameOrder(looseFrom(beforeOrder, without), looseFrom(afterOrder, without));
    }
    default: return false;
  }
}

const hidesNothing = (mask: LayerMask | null | undefined) => !mask?.enabled || mask.mask.everything;

/** Whether it makes no difference to a picture that this is in its stack: a group with nothing of its own, or an adjustment not yet set. */
function changesNothing(layer: LayerSnapshot | LayerCopy): boolean {
  if (!('kind' in layer) || !layer.visible) return false;
  if (layer.kind === 'group') return !layer.clipped && layer.blendMode === 'pass-through' && layer.opacity === 1 && hidesNothing(layer.mask);
  if (layer.kind !== 'adjustment') return false;
  const { type } = layer.adjustment, settings = ADJUSTMENTS.get(type)?.neutral;
  // (One without settings, Invert, always does something.)
  return layer.blendMode === 'normal' && !!settings && Object.keys(settings).length > 0 && sameAdjustment(layer.adjustment, { type, settings });
}

/** How the layers would stand if these weren't there and what is in them stood in their place, and what each is clipped to as it is. */
function looseFrom(order: readonly StackPlace[], without: ReadonlySet<string>) {
  const parentOf = new Map(order.map(({ id, parent }) => [id, parent])), bases = new Map<string | undefined, string>();
  const places = order.map(({ id, parent, clipped }) => {
    if (!clipped) bases.set(parent, id);
    const base = clipped ? bases.get(parent) : undefined;
    while (parent !== undefined && without.has(parent)) parent = parentOf.get(parent);
    return { id, parent, base };
  });
  return places.filter(({ id }) => !without.has(id));
}

type Places = ReturnType<typeof looseFrom>;
const sameOrder = (a: Places, b: Places) => (
  a.length === b.length && a.every(({ id, parent, base }, i) => id === b[i].id && parent === b[i].parent && base === b[i].base));
