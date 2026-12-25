import type { HistoryEntry, LayerCopy, LayerMask, LayerSnapshot, SelectionChange } from '../types.js';
import type {
  SerializedHistoryEntry, SerializedImageData, SerializedLayerCopy, SerializedLayerSnapshot, SerializedMask, SerializedSelectionChange, SerializedWholeMask,
} from '../storage/types.js';
import { MASK_TILE_BYTES } from '../engine/mask.js';

const MB = 1024 * 1024;

/** How many steps that change the drawing the undo stack holds, and how many more that only change the selection. */
const MAX_STEPS = 50;

/** The device's memory in GB, up to 8, where the browser reports it. */
const deviceMemory = () => (typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { deviceMemory?: number }).deviceMemory);

/**
 * Bytes of decoded pixels the undo stack may hold. Scales with the device's
 * memory where the browser reports it, otherwise assumes 4 GB.
 */
export function historyByteBudget(): number {
  return Math.max(64 * MB, Math.round(Math.min(8, deviceMemory() ?? 4) * 128) * MB);
}

/** What Safari on an iPhone or iPad lets all canvases of a page take, by its documentation. */
const TOUCH_CANVASES = 384 * MB;

/**
 * Bytes that the layers of a document this size may take without anything
 * being let go of, or asked, for them: 1 GB, less in proportion on a device
 * that reports less than 8. A touch device that reports none (an iPhone or
 * iPad) has a limit for all canvases of a page, of which drawing takes some
 * three of the document's size besides its layers. It is only a guess: the
 * browser may refuse a canvas sooner.
 */
export function openingBudget(width: number, height: number): number {
  const gb = deviceMemory();
  if (gb === undefined && typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0) {
    return Math.max(TOUCH_CANVASES / 2, TOUCH_CANVASES - 3 * width * height * 4);
  }
  return Math.round(Math.min(8, gb ?? 8) / 8 * 1024) * MB;
}

/** What a step of the undo stack, live or stored, takes of its limits. */
export interface HistoryCost {
  /** Only the selection changed. */
  selectionOnly: boolean;
  /** Decoded pixels, and what was selected. */
  bytes: number;
  /** Its selections' bytes, by what is the same for one that several steps share. */
  masks: Map<unknown, number>;
  /**
   * The bytes of its layers' masks, by what is the same where several steps
   * share it: the tiles, or as stored the mask, since two that are read back
   * share no tiles.
   */
  layerMasks: Map<unknown, number>;
}

/**
 * Which steps of a stack there is room for, going from the current one down
 * and then up through those to redo: ones that change the drawing up to
 * `budget` bytes, ones that only change the selection up to a quarter of that,
 * what several share counted once, and MAX_STEPS of either, but always the
 * first of each.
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
  const masks = new Set<unknown>(), layerMasks = new Set<unknown>();
  const added = (parts: Map<unknown, number>, counted: Set<unknown>) => (
    [...parts].reduce((n, [part, b]) => (counted.has(part) ? n : n + b), 0));
  const count = (parts: Map<unknown, number>, counted: Set<unknown>) => { for (const part of parts.keys()) counted.add(part); };
  const goOn = (i: number): boolean => {
    const step = steps[i];
    if (!step.selectionOnly) {
      const size = step.bytes + added(step.layerMasks, layerMasks);
      if (drawn > 0 && (drawn >= MAX_STEPS || bytes + size > budget)) return false;
      drawn++;
      bytes += size;
      count(step.layerMasks, layerMasks);
      return kept[i] = true;
    }
    if (selectionsFull) return true;
    const size = added(step.masks, masks);
    if (selections > 0 && (selections >= MAX_STEPS || maskBytes + size > budget / 4)) {
      selectionsFull = true;
      return true;
    }
    selections++;
    maskBytes += size;
    count(step.masks, masks);
    return kept[i] = true;
  };
  for (let i = current; i >= 0 && goOn(i); i--);
  for (let i = current + 1; i < steps.length && goOn(i); i++);
  return kept;
}

export function historyCost(entry: HistoryEntry): HistoryCost {
  const masks = new Map<unknown, number>();
  for (const mask of [entry.selection?.before, entry.selection?.after]) if (mask) masks.set(mask, mask.bytes);
  const layerMasks = new Map<unknown, number>();
  for (const { mask } of layerMasksIn(entry)) {
    for (const tile of mask.tiles) if (typeof tile !== 'number') layerMasks.set(tile, MASK_TILE_BYTES);
  }
  return { selectionOnly: entry.type === 'selection', bytes: historyEntryBytes(entry), masks, layerMasks };
}

const selectionBytes = (s?: SelectionChange) => (s?.before?.bytes ?? 0) + (s?.after?.bytes ?? 0);
const snapshotBytes = (s: LayerSnapshot | LayerCopy) => ('imageData' in s ? s.imageData.data.byteLength : 0);

/** The layers a step holds, live or stored: as they were, or as copies of others. */
function layersIn(entry: HistoryEntry): (LayerSnapshot | LayerCopy)[];
function layersIn(entry: SerializedHistoryEntry): (SerializedLayerSnapshot | SerializedLayerCopy)[];
function layersIn(entry: HistoryEntry | SerializedHistoryEntry): (LayerSnapshot | LayerCopy | SerializedLayerSnapshot | SerializedLayerCopy)[] {
  switch (entry.type) {
    case 'add-layer':
    case 'delete-layer':
      return [entry.layer];
    case 'crop':
    case 'merge':
      return [...entry.beforeLayers, ...entry.afterLayers];
    case 'stack':
      return [...entry.removed, ...entry.added];
    case 'patch':
    case 'draw':
    case 'transform':
    case 'reorder':
    case 'visibility':
    case 'opacity':
    case 'rename':
    case 'blend-mode':
    case 'alpha-lock':
    case 'props':
    case 'mask':
    case 'move':
    case 'several':
    case 'selection':
      return [];
    default:
      entry satisfies never;
      return [];
  }
}

/** The layers' masks that a step holds, live or stored: its layers', or what one was and is after it. */
function layerMasksIn(entry: HistoryEntry): LayerMask[];
function layerMasksIn(entry: SerializedHistoryEntry): SerializedWholeMask[];
function layerMasksIn(entry: HistoryEntry | SerializedHistoryEntry): (LayerMask | SerializedWholeMask)[] {
  if (entry.type === 'several') return (entry.steps as HistoryEntry[]).flatMap(step => layerMasksIn(step));
  const changes = entry.type === 'move' ? entry.masks : entry.type === 'mask' ? [entry] : entry.type === 'patch' && entry.mask ? [entry.mask] : null;
  const masks = changes ? changes.flatMap(({ before, after }) => [before, after])
    : layersIn(entry as HistoryEntry).map(layer => ('copyOf' in layer ? null : layer.mask));
  return masks.filter(mask => !!mask);
}

/** Bytes of decoded pixels, and of what was selected, that a history entry holds in memory. */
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
    case 'move':
      return entry.layers.reduce((n, { strips }) => strips.reduce((n, { image }) => n + image.data.byteLength, n), 0);
    case 'several':
      return entry.steps.reduce((n, step) => n + pixelBytes(step), 0);
    default:
      return layersIn(entry).reduce((n, layer) => n + snapshotBytes(layer), 0);
  }
}

// A malformed record counts as 0 here; decoding it reports it (and drops it).
const imageBytes = (s: SerializedImageData) => {
  const n = s.width * s.height * 4;
  return Number.isFinite(n) && n > 0 ? n : 0;
};
const serializedSnapshotBytes = (s: SerializedLayerSnapshot | SerializedLayerCopy) => ('imageData' in s && s.imageData ? imageBytes(s.imageData) : 0);
const serializedMaskBytes = (s?: SerializedMask | null) => (s && Number.isFinite(s.bytes) && s.bytes > 0 ? s.bytes : 0);
const serializedSelectionBytes = (s?: SerializedSelectionChange) => serializedMaskBytes(s?.before) + serializedMaskBytes(s?.after);

/** What a stored step will take once decoded: as `historyCost` says of it then. */
export function serializedHistoryCost(entry: SerializedHistoryEntry): HistoryCost {
  const masks = new Map<unknown, number>();
  // As stored, it may be anything.
  for (const mask of [entry?.selection?.before, entry?.selection?.after]) if (mask) masks.set(mask.id, serializedMaskBytes(mask));
  const layerMasks = new Map<unknown, number>();
  try {
    for (const { mask } of layerMasksIn(entry)) layerMasks.set(mask.id, serializedMaskBytes(mask));
  } catch { /* malformed: as below */ }
  return { selectionOnly: entry?.type === 'selection', bytes: serializedHistoryEntryBytes(entry), masks, layerMasks };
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
    case 'move':
      return entry.layers.reduce((n, { strips }) => strips.reduce((n, { image }) => n + imageBytes(image), n), 0);
    case 'several':
      return entry.steps.reduce((n, step) => n + serializedPixelBytes(step), 0);
    default:
      return layersIn(entry).reduce((n, layer) => n + serializedSnapshotBytes(layer), 0);
  }
}
