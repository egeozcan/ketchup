// src/utils/storage-serialization.ts
import type { LayerSnapshot, HistoryEntry, PixelLayer, PixelLayerSnapshot, SelectionChange } from '../types.js';
import type { BlendMode } from '../engine/types.js';
import type { Mask } from '../engine/mask.js';
import type {
  BlobStore,
  SerializedLayer,
  SerializedImageData,
  SerializedLayerSnapshot,
  SerializedHistoryEntry,
  SerializedMask,
  SerializedSelectionChange,
} from '../storage/types.js';
import { StorageNotFoundError } from '../storage/errors.js';
import { PixelDecodeError, blobToCanvas, imageDataToBlob, blobToImageData } from './canvas-helpers.js';
import { decodeMask, encodeMask } from './mask-codec.js';

const MAX_STORED_DIMENSION = 16384; // the app's largest canvas side

/**
 * A stored history record that doesn't have the shape its type requires
 * (missing pixel data or blob reference, impossible size, unknown type).
 * Like a PixelDecodeError, it is corrupt data rather than a failure to read
 * storage, so loading drops the entry instead of failing.
 */
export class MalformedRecordError extends Error {
  override name = 'MalformedRecordError';
}

/**
 * Whether what is stored is itself the trouble (undecodable pixels, a
 * malformed record, a blob that is gone), so that it is lost and loading goes
 * on without it. A storage or resource failure (a transient read error, out
 * of memory for the pixels) isn't: it may pass, and nothing stored may go for
 * a hiccup.
 */
export function isCorruptRecord(err: unknown): boolean {
  const name = (err as { name?: string } | null)?.name;
  return err instanceof PixelDecodeError || err instanceof MalformedRecordError || err instanceof StorageNotFoundError ||
    name === 'StorageNotFoundError' || name === 'NotFoundError' || name === 'NotReadableError';
}

function malformed(what: string): never {
  throw new MalformedRecordError(`Stored history record is malformed: ${what}`);
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

function checkImageDataRecord(s: unknown): asserts s is SerializedImageData {
  if (!isObject(s)) malformed('missing pixel data');
  if (typeof s.blobRef !== 'string' || !s.blobRef) malformed('missing blob reference');
  const { width, height } = s;
  if (!Number.isInteger(width) || !Number.isInteger(height) ||
      (width as number) <= 0 || (height as number) <= 0 ||
      (width as number) > MAX_STORED_DIMENSION || (height as number) > MAX_STORED_DIMENSION) {
    malformed(`invalid size ${String(width)}x${String(height)}`);
  }
}

function checkSnapshotRecord(s: unknown): asserts s is SerializedLayerSnapshot {
  if (!isObject(s)) malformed('missing layer');
  checkImageDataRecord(s.imageData);
}

function checkSnapshotList(list: unknown): asserts list is SerializedLayerSnapshot[] {
  if (!Array.isArray(list)) malformed('missing layer list');
  list.forEach(checkSnapshotRecord);
}

function checkPatchRegion(p: unknown) {
  // History replays with putImageData, which clips signed offsets at the layer edge.
  if (!isObject(p) || !Number.isInteger(p.x) || !Number.isInteger(p.y)) malformed('invalid patch position');
  checkImageDataRecord(p.before);
  checkImageDataRecord(p.after);
  if (p.before.width !== p.after.width || p.before.height !== p.after.height) malformed('patch sizes differ');
}

function unchangedLayerIds(order: unknown, snapshots: SerializedLayerSnapshot[], active: unknown): string[] {
  if (!Array.isArray(order) || !order.every(id => typeof id === 'string') ||
      new Set(order).size !== order.length || typeof active !== 'string' || !order.includes(active)) malformed('invalid merge order');
  const changed = new Set(snapshots.map(l => l.id));
  if (changed.size !== snapshots.length || snapshots.some(l => !order.includes(l.id))) malformed('invalid merge snapshots');
  return order.filter(id => !changed.has(id));
}

/** Throws MalformedRecordError unless every pixel reference the entry needs is present and sized. */
function checkHistoryRecord(entry: unknown): asserts entry is SerializedHistoryEntry {
  if (!isObject(entry)) malformed('not an object');
  switch (entry.type) {
    case 'patch':
      checkPatchRegion(entry);
      if (entry.parts !== undefined) {
        if (!Array.isArray(entry.parts)) malformed('invalid patch parts');
        entry.parts.forEach(checkPatchRegion);
      }
      return;
    case 'draw':
    case 'transform':
      checkImageDataRecord(entry.before);
      checkImageDataRecord(entry.after);
      return;
    case 'add-layer':
    case 'delete-layer':
      checkSnapshotRecord(entry.layer);
      return;
    case 'crop':
    case 'merge':
      checkSnapshotList(entry.beforeLayers);
      checkSnapshotList(entry.afterLayers);
      if (entry.type === 'merge' && (entry.beforeOrder !== undefined || entry.afterOrder !== undefined)) {
        const before = unchangedLayerIds(entry.beforeOrder, entry.beforeLayers, entry.previousActiveLayerId);
        const after = unchangedLayerIds(entry.afterOrder, entry.afterLayers, entry.afterActiveLayerId);
        if (before.length !== after.length || before.some((id, i) => id !== after[i])) malformed('unmatched merge layers');
      }
      return;
    case 'reorder':
    case 'visibility':
    case 'opacity':
    case 'rename':
    case 'blend-mode':
    case 'alpha-lock':
    case 'selection':
      return;
    default:
      malformed(`unknown type ${String(entry.type)}`);
  }
}

// ---------------------------------------------------------------------------
// ImageData ↔ SerializedImageData
// ---------------------------------------------------------------------------

async function serializeImageData(data: ImageData, blobs: BlobStore): Promise<SerializedImageData> {
  const blob = await imageDataToBlob(data);
  const blobRef = await blobs.put(blob);
  return { width: data.width, height: data.height, blobRef };
}

async function deserializeImageData(s: SerializedImageData, blobs: BlobStore): Promise<ImageData> {
  const blob = await blobs.get(s.blobRef);
  return blobToImageData(blob, s.width, s.height);
}

// Keep each batch below 4 MiB decoded or 64 images. A single larger
// image travels alone. Encode before opening IndexedDB transactions.
function* imageBatches<T extends { width: number; height: number }>(images: T[]) {
  for (let start = 0; start < images.length;) {
    let end = start, pixels = 0;
    while (end < images.length && end - start < 64) {
      pixels += images[end].width * images[end].height;
      if (end > start && pixels > 1024 * 1024) break;
      end++;
    }
    yield images.slice(start, end);
    start = end;
  }
}

export async function serializeImages(images: ImageData[], blobs: BlobStore): Promise<SerializedImageData[]> {
  const result: SerializedImageData[] = [];
  for (const batch of imageBatches(images)) {
    const encoded = await Promise.all(batch.map(imageDataToBlob));
    const refs = blobs.putMany ? await blobs.putMany(encoded) : await Promise.all(encoded.map(b => blobs.put(b)));
    batch.forEach(({ width, height }, i) => result.push({ width, height, blobRef: refs[i] }));
  }
  return result;
}

async function readImageBatch(batch: SerializedImageData[], blobs: BlobStore) {
  const refs = batch.map(image => image.blobRef);
  const encoded = blobs.getMany ? await blobs.getMany(refs) : await Promise.all(refs.map(ref => blobs.get(ref)));
  return Promise.all(batch.map(({ width, height }, i) => blobToImageData(encoded[i], width, height)));
}

async function deserializeImages(images: SerializedImageData[], blobs: BlobStore) {
  const result: ImageData[] = [];
  for (const batch of imageBatches(images)) result.push(...await readImageBatch(batch, blobs));
  return result;
}

type Patch<T> = { x: number; y: number; before: T; after: T };

async function mapPatches<T, U>(
  entry: Patch<T> & { parts?: Patch<T>[] }, blobs: BlobStore,
  convert: (images: T[], blobs: BlobStore) => Promise<U[]>,
) {
  const all = [entry, ...(entry.parts ?? [])];
  const images = await convert(all.flatMap(p => [p.before, p.after]), blobs);
  const [first, ...parts] = all.map(({ x, y }, i) => ({ x, y, before: images[i * 2], after: images[i * 2 + 1] }));
  return entry.parts ? { ...first, parts } : first;
}

// ---------------------------------------------------------------------------
// LayerSnapshot ↔ SerializedLayerSnapshot
// ---------------------------------------------------------------------------

async function serializeSnapshot(layer: LayerSnapshot, blobs: BlobStore): Promise<SerializedLayerSnapshot> {
  // Nothing makes a layer of another kind yet.
  const snapshot = layer as PixelLayerSnapshot;
  return {
    id: snapshot.id,
    name: snapshot.name,
    visible: snapshot.visible,
    opacity: snapshot.opacity,
    blendMode: snapshot.blendMode,
    alphaLocked: snapshot.alphaLocked,
    imageData: await serializeImageData(snapshot.imageData, blobs),
  };
}

async function deserializeSnapshot(s: SerializedLayerSnapshot, blobs: BlobStore): Promise<LayerSnapshot> {
  return {
    id: s.id,
    name: s.name,
    visible: s.visible,
    opacity: s.opacity,
    blendMode: (s.blendMode as BlendMode) ?? 'normal',
    alphaLocked: s.alphaLocked === true,
    imageData: await deserializeImageData(s.imageData, blobs),
  };
}

// ---------------------------------------------------------------------------
// Mask ↔ SerializedMask
// ---------------------------------------------------------------------------

/**
 * The masks read in one load, by id: records that share a mask get one object
 * back, so what a selection was before one step still is what it was after the
 * step under it, and takes memory once.
 */
export type LoadedMasks = Map<string, Promise<Mask>>;

export async function serializeMask(mask: Mask, blobs: BlobStore): Promise<SerializedMask> {
  const { blob, ...stored } = await encodeMask(mask);
  return blob ? { ...stored, blobRef: await blobs.put(blob) } : stored;
}

export async function deserializeMask(stored: SerializedMask, blobs: BlobStore, loaded: LoadedMasks): Promise<Mask> {
  // As stored, it may be anything.
  if (!isObject(stored) || typeof stored.id !== 'string') malformed('missing mask');
  const known = loaded.get(stored.id);
  if (known) return known;
  const { blobRef, ...rest } = stored;
  const read = (async () => decodeMask(typeof blobRef === 'string' ? { ...rest, blob: await blobs.get(blobRef) } : rest))();
  loaded.set(stored.id, read);
  // Every record has a blob of its own, so another's may still be good.
  read.catch(() => loaded.delete(stored.id));
  return read;
}

async function serializeSelection({ before, after }: SelectionChange, blobs: BlobStore): Promise<SerializedSelectionChange> {
  const [b, a] = await Promise.all([before, after].map(mask => mask && serializeMask(mask, blobs)));
  return { before: b, after: a };
}

async function deserializeSelection(stored: unknown, blobs: BlobStore, loaded: LoadedMasks): Promise<SelectionChange> {
  if (!isObject(stored)) malformed('missing selection');
  const [before, after] = await Promise.all([stored.before, stored.after].map(mask => (
    mask === null ? null : deserializeMask(mask as SerializedMask, blobs, loaded))));
  return { before, after };
}

// ---------------------------------------------------------------------------
// Layer ↔ SerializedLayer
// ---------------------------------------------------------------------------

export async function serializeLayerFromImageData(
  meta: { id: string; name: string; visible: boolean; opacity: number; blendMode?: string; alphaLocked?: boolean },
  imageData: ImageData,
  blobs: BlobStore,
): Promise<SerializedLayer> {
  const blob = await imageDataToBlob(imageData);
  const imageBlobRef = await blobs.put(blob);
  return { id: meta.id, name: meta.name, visible: meta.visible, opacity: meta.opacity, blendMode: meta.blendMode ?? 'normal', alphaLocked: meta.alphaLocked === true, imageBlobRef };
}

export async function deserializeLayer(
  sl: SerializedLayer,
  width: number,
  height: number,
  blobs: BlobStore,
): Promise<PixelLayer> {
  const blob = await blobs.get(sl.imageBlobRef);
  const canvas = await blobToCanvas(blob, width, height);
  if (sl.patches !== undefined && !Array.isArray(sl.patches)) malformed('invalid layer patches');
  for (const patch of sl.patches ?? []) {
    checkImageDataRecord(patch);
    if (!Number.isInteger(patch.x) || !Number.isInteger(patch.y) || patch.x < 0 || patch.y < 0 ||
        patch.x + patch.width > width || patch.y + patch.height > height) malformed('layer patch outside document');
  }
  // Release each decoded batch before fetching the next. Overlapping overlays
  // must be applied in storage order even when their decodes finish out of order.
  for (const batch of imageBatches(sl.patches ?? [])) {
    const images = await readImageBatch(batch, blobs);
    const ctx = canvas.getContext('2d')!;
    batch.forEach(({ x, y }, i) => ctx.putImageData(images[i], x, y));
  }
  return { id: sl.id, name: sl.name, visible: sl.visible, opacity: sl.opacity, blendMode: (sl.blendMode as BlendMode) ?? 'normal', alphaLocked: sl.alphaLocked === true, canvas };
}

// ---------------------------------------------------------------------------
// HistoryEntry ↔ SerializedHistoryEntry
// ---------------------------------------------------------------------------

/** A step's own part, without what it did to the selection. */
type OwnPart<T extends { type: string }> = T extends { type: 'selection' } ? never : Omit<T, 'selection'>;
type DrawingStep = OwnPart<HistoryEntry>;
type SerializedDrawingStep = OwnPart<SerializedHistoryEntry>;

export async function serializeHistoryEntry(
  entry: HistoryEntry,
  blobs: BlobStore,
): Promise<SerializedHistoryEntry> {
  if (entry.type === 'selection') return { type: 'selection', selection: await serializeSelection(entry.selection, blobs) };
  const { selection, ...drawing } = entry;
  const [stored, change] = await Promise.all([
    serializeDrawingStep(drawing, blobs),
    selection && serializeSelection(selection, blobs),
  ]);
  return change ? { ...stored, selection: change } : stored;
}

async function serializeDrawingStep(entry: DrawingStep, blobs: BlobStore): Promise<SerializedDrawingStep> {
  switch (entry.type) {
    case 'draw': {
      const [before, after] = await Promise.all([
        serializeImageData(entry.before, blobs),
        serializeImageData(entry.after, blobs),
      ]);
      return { type: 'draw', layerId: entry.layerId, before, after };
    }
    case 'patch':
      return { type: 'patch', layerId: entry.layerId, ...await mapPatches(entry, blobs, serializeImages) };
    case 'add-layer':
      return { type: 'add-layer', layer: await serializeSnapshot(entry.layer, blobs), index: entry.index };
    case 'delete-layer':
      return { type: 'delete-layer', layer: await serializeSnapshot(entry.layer, blobs), index: entry.index };
    case 'crop': {
      const [beforeLayers, afterLayers] = await Promise.all([
        Promise.all(entry.beforeLayers.map((l) => serializeSnapshot(l, blobs))),
        Promise.all(entry.afterLayers.map((l) => serializeSnapshot(l, blobs))),
      ]);
      return {
        type: 'crop', beforeLayers, afterLayers,
        beforeWidth: entry.beforeWidth, beforeHeight: entry.beforeHeight,
        afterWidth: entry.afterWidth, afterHeight: entry.afterHeight,
        ...(entry.change ? { change: entry.change } : {}),
        ...(entry.keepView === true ? { keepView: true } : {}),
        ...(entry.symmetry ? { symmetry: entry.symmetry } : {}),
      };
    }
    case 'merge': {
      const [beforeLayers, afterLayers] = await Promise.all([
        Promise.all(entry.beforeLayers.map((l) => serializeSnapshot(l, blobs))),
        Promise.all(entry.afterLayers.map((l) => serializeSnapshot(l, blobs))),
      ]);
      return {
        ...entry, type: 'merge', beforeLayers, afterLayers,
        previousActiveLayerId: entry.previousActiveLayerId,
        afterActiveLayerId: entry.afterActiveLayerId,
      };
    }
    case 'reorder':
    case 'visibility':
    case 'opacity':
    case 'rename':
    case 'blend-mode':
    case 'alpha-lock':
      return entry;
    case 'transform': {
      const [before, after] = await Promise.all([
        serializeImageData(entry.before, blobs),
        serializeImageData(entry.after, blobs),
      ]);
      return { type: 'transform', layerId: entry.layerId, before, after };
    }
  }
}

/**
 * `masks` are those read so far in this load. What a step did to the selection
 * can be lost on its own: no pixels depend on it, so the step loads without.
 */
export async function deserializeHistoryEntry(
  entry: SerializedHistoryEntry,
  blobs: BlobStore,
  masks: LoadedMasks = new Map(),
): Promise<HistoryEntry> {
  checkHistoryRecord(entry);
  if (entry.type === 'selection') return { type: 'selection', selection: await deserializeSelection(entry.selection, blobs, masks) };
  const { selection: stored, ...drawing } = entry;
  const step = await deserializeDrawingStep(drawing, blobs);
  if (!stored) return step;
  try {
    return { ...step, selection: await deserializeSelection(stored, blobs, masks) };
  } catch (err) {
    if (!isCorruptRecord(err)) throw err;
    console.error('Loading an undo step without what it did to the selection:', err);
    return step;
  }
}

async function deserializeDrawingStep(entry: SerializedDrawingStep, blobs: BlobStore): Promise<DrawingStep> {
  switch (entry.type) {
    case 'draw': {
      const [before, after] = await Promise.all([
        deserializeImageData(entry.before, blobs),
        deserializeImageData(entry.after, blobs),
      ]);
      return { type: 'draw', layerId: entry.layerId, before, after };
    }
    case 'patch':
      return { type: 'patch', layerId: entry.layerId, ...await mapPatches(entry, blobs, deserializeImages) };
    case 'add-layer':
      return { type: 'add-layer', layer: await deserializeSnapshot(entry.layer, blobs), index: entry.index };
    case 'delete-layer':
      return { type: 'delete-layer', layer: await deserializeSnapshot(entry.layer, blobs), index: entry.index };
    case 'crop': {
      const [beforeLayers, afterLayers] = await Promise.all([
        Promise.all(entry.beforeLayers.map((l) => deserializeSnapshot(l, blobs))),
        Promise.all(entry.afterLayers.map((l) => deserializeSnapshot(l, blobs))),
      ]);
      return {
        type: 'crop', beforeLayers, afterLayers,
        beforeWidth: entry.beforeWidth, beforeHeight: entry.beforeHeight,
        afterWidth: entry.afterWidth, afterHeight: entry.afterHeight,
        ...(entry.change ? { change: entry.change } : {}),
        ...(entry.keepView === true ? { keepView: true } : {}),
        ...(entry.symmetry ? { symmetry: entry.symmetry } : {}),
      };
    }
    case 'merge': {
      const [beforeLayers, afterLayers] = await Promise.all([
        Promise.all(entry.beforeLayers.map((l) => deserializeSnapshot(l, blobs))),
        Promise.all(entry.afterLayers.map((l) => deserializeSnapshot(l, blobs))),
      ]);
      return {
        ...entry, type: 'merge', beforeLayers, afterLayers,
        previousActiveLayerId: entry.previousActiveLayerId,
        afterActiveLayerId: entry.afterActiveLayerId,
      };
    }
    case 'reorder':
    case 'visibility':
    case 'opacity':
    case 'rename':
    case 'alpha-lock':
      return entry;
    case 'blend-mode':
      return { type: 'blend-mode', layerId: entry.layerId, before: entry.before as BlendMode, after: entry.after as BlendMode };
    case 'transform': {
      const [before, after] = await Promise.all([
        deserializeImageData(entry.before, blobs),
        deserializeImageData(entry.after, blobs),
      ]);
      return { type: 'transform', layerId: entry.layerId, before, after };
    }
  }
}
