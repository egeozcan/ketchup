import type { HistoryEntry, LayerSnapshot, SelectionChange } from '../types.js';
import type { SerializedHistoryEntry, SerializedImageData, SerializedLayerSnapshot, SerializedMask, SerializedSelectionChange } from '../storage/types.js';

const MB = 1024 * 1024;

/** How many steps that change the drawing the undo stack holds, and how many more that only change the selection. */
const MAX_STEPS = 50;

/**
 * Bytes of decoded pixels the undo stack may hold. Scales with the device's
 * memory where the browser reports it (`navigator.deviceMemory`, in GB, limited
 * here to 8), otherwise assumes 4 GB.
 */
export function historyByteBudget(): number {
  const gb = (typeof navigator !== 'undefined'
    ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory
    : undefined) ?? 4;
  return Math.max(64 * MB, Math.round(Math.min(8, gb) * 128) * MB);
}

/** What a step of the undo stack, live or stored, takes of its limits. */
export interface HistoryCost {
  /** Only the selection changed. */
  selectionOnly: boolean;
  /** Decoded pixels and masks. */
  bytes: number;
  /** Its masks' bytes, by what is the same for a mask that several steps share. */
  masks: Map<unknown, number>;
}

/**
 * Which steps of a stack there is room for, going from the current one down
 * and then up through those to redo: ones that change the drawing up to
 * `budget` bytes, ones that only change the selection up to a quarter of that,
 * a mask counted once, and MAX_STEPS of either, but always the first of each.
 *
 * The first that changes the drawing and has no room ends that direction,
 * since there is no undoing past it. A selection step without room goes with
 * the rest of its kind and costs the others nothing: it holds the selection
 * before and after it whole, so undo may skip it.
 */
export function historyThatFits(steps: HistoryCost[], current: number, budget: number): boolean[] {
  const kept = steps.map(() => false);
  let drawn = 0, bytes = 0;
  let selections = 0, maskBytes = 0, selectionsFull = false;
  const masks = new Set<unknown>();
  const goOn = (i: number): boolean => {
    const step = steps[i];
    if (!step.selectionOnly) {
      if (drawn > 0 && (drawn >= MAX_STEPS || bytes + step.bytes > budget)) return false;
      drawn++;
      bytes += step.bytes;
      return kept[i] = true;
    }
    if (selectionsFull) return true;
    const added = [...step.masks].filter(([mask]) => !masks.has(mask));
    const size = added.reduce((n, [, b]) => n + b, 0);
    if (selections > 0 && (selections >= MAX_STEPS || maskBytes + size > budget / 4)) {
      selectionsFull = true;
      return true;
    }
    selections++;
    maskBytes += size;
    for (const [mask] of added) masks.add(mask);
    return kept[i] = true;
  };
  for (let i = current; i >= 0 && goOn(i); i--);
  for (let i = current + 1; i < steps.length && goOn(i); i++);
  return kept;
}

export function historyCost(entry: HistoryEntry): HistoryCost {
  const masks = new Map<unknown, number>();
  for (const mask of [entry.selection?.before, entry.selection?.after]) if (mask) masks.set(mask, mask.bytes);
  return { selectionOnly: entry.type === 'selection', bytes: historyEntryBytes(entry), masks };
}

const selectionBytes = (s?: SelectionChange) => (s?.before?.bytes ?? 0) + (s?.after?.bytes ?? 0);
const snapshotBytes = (s: LayerSnapshot) => (s.kind ? 0 : s.imageData.data.byteLength);

/** Bytes of decoded pixels and masks a history entry holds in memory. */
export function historyEntryBytes(entry: HistoryEntry): number {
  return pixelBytes(entry) + selectionBytes(entry.selection);
}

function pixelBytes(entry: HistoryEntry): number {
  switch (entry.type) {
    case 'patch':
      return entry.before.data.byteLength + entry.after.data.byteLength
        + (entry.parts ?? []).reduce((n, p) => n + p.before.data.byteLength + p.after.data.byteLength, 0);
    case 'draw':
    case 'transform':
      return entry.before.data.byteLength + entry.after.data.byteLength;
    case 'add-layer':
    case 'delete-layer':
      return snapshotBytes(entry.layer);
    case 'crop':
    case 'merge':
      return entry.beforeLayers.reduce((n, l) => n + snapshotBytes(l), 0)
        + entry.afterLayers.reduce((n, l) => n + snapshotBytes(l), 0);
    default:
      return 0;
  }
}

// A malformed record counts as 0 here; decoding it reports it (and drops it).
const imageBytes = (s: SerializedImageData) => {
  const n = s.width * s.height * 4;
  return Number.isFinite(n) && n > 0 ? n : 0;
};
const serializedSnapshotBytes = (s: SerializedLayerSnapshot) => imageBytes(s.imageData);
const serializedMaskBytes = (s?: SerializedMask | null) => (s && Number.isFinite(s.bytes) && s.bytes > 0 ? s.bytes : 0);
const serializedSelectionBytes = (s?: SerializedSelectionChange) => serializedMaskBytes(s?.before) + serializedMaskBytes(s?.after);

/** What a stored step will take once decoded: as `historyCost` says of it then. */
export function serializedHistoryCost(entry: SerializedHistoryEntry): HistoryCost {
  const masks = new Map<unknown, number>();
  // As stored, it may be anything.
  for (const mask of [entry?.selection?.before, entry?.selection?.after]) if (mask) masks.set(mask.id, serializedMaskBytes(mask));
  return { selectionOnly: entry?.type === 'selection', bytes: serializedHistoryEntryBytes(entry), masks };
}

/** Bytes a stored history entry will hold once decoded, without decoding it. */
export function serializedHistoryEntryBytes(entry: SerializedHistoryEntry): number {
  try {
    return serializedPixelBytes(entry) + serializedSelectionBytes(entry.selection);
  } catch {
    return 0;
  }
}

function serializedPixelBytes(entry: SerializedHistoryEntry): number {
  switch (entry.type) {
    case 'patch':
      return imageBytes(entry.before) + imageBytes(entry.after)
        + (entry.parts ?? []).reduce((n, p) => n + imageBytes(p.before) + imageBytes(p.after), 0);
    case 'draw':
    case 'transform':
      return imageBytes(entry.before) + imageBytes(entry.after);
    case 'add-layer':
    case 'delete-layer':
      return serializedSnapshotBytes(entry.layer);
    case 'crop':
    case 'merge':
      return entry.beforeLayers.reduce((n, l) => n + serializedSnapshotBytes(l), 0)
        + entry.afterLayers.reduce((n, l) => n + serializedSnapshotBytes(l), 0);
    default:
      return 0;
  }
}
