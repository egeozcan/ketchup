// src/utils/storage-serialization.ts
import type {
  AdjustmentLayer, GroupLayer, HistoryEntry, Layer, LayerMask, LayerSnapshot, MaskChange, MaskStep, PatchStep, PixelLayer, SelectionChange,
} from '../types.js';
import type { BlendMode, GroupBlendMode } from '../engine/types.js';
import type { Adjustment } from '../engine/adjustments.js';
import { filtersOf, repairStack } from '../engine/layer-tree.js';
import { MASK_TILE, Mask, tilesAlong, type MaskTile } from '../engine/mask.js';
import type {
  BlobRef,
  BlobStore,
  SerializedLayer,
  SerializedLayerCopy,
  SerializedLayerMask,
  SerializedLayerMaskMeta,
  SerializedLayerMeta,
  SerializedImageData,
  SerializedLayerSnapshot,
  SerializedHistoryEntry,
  SerializedMask,
  SerializedMaskChange,
  SerializedMaskStep,
  SerializedPatchStep,
  SerializedSelectionChange,
  SerializedWholeMask,
} from '../storage/types.js';
import { StorageNotFoundError } from '../storage/errors.js';
import { PixelDecodeError, blobToCanvas, imageDataToBlob, blobToImageData, makeLayerCanvas } from './canvas-helpers.js';
import { Decoding } from './decoding.js';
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
  return isGoneForGood(err) || name === 'NotFoundError' || name === 'NotReadableError';
}

/**
 * As `isCorruptRecord`, but without what a browser also says of a blob that it
 * can't read just now: for what the next save would make final.
 */
function isGoneForGood(err: unknown): boolean {
  return err instanceof PixelDecodeError || err instanceof MalformedRecordError || err instanceof StorageNotFoundError ||
    (err as { name?: string } | null)?.name === 'StorageNotFoundError';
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
  if (!isWithoutPixels(s)) checkImageDataRecord(s.imageData);
  if (s.mask !== undefined && !isObject(s.mask)) malformed('invalid layer mask');
}

/** What a layer's mask was, and is after a step: null for none. */
function checkMaskChange({ before, after }: Record<string, unknown>) {
  for (const mask of [before, after]) if (mask !== null && !isObject(mask)) malformed('missing layer mask');
}

/** Whether a layer's record says that it has no pixels. */
const isWithoutPixels = (s: { kind?: unknown }) => s.kind === 'group' || s.kind === 'adjustment';

/** Whether a layer's record says neither what its pixels are nor what it is instead: a backend dropped that. */
export const lacksImage = (record: SerializedLayer): boolean => !isWithoutPixels(record) && typeof record.imageBlobRef !== 'string';

/** What a `stack` step added: layers, or copies of ones that were there before it. */
function checkAddedList(list: unknown, before: string[]): asserts list is (SerializedLayerSnapshot | SerializedLayerCopy)[] {
  if (!Array.isArray(list)) malformed('missing layer list');
  for (const layer of list) {
    if (!isObject(layer) || layer.copyOf === undefined) checkSnapshotRecord(layer);
    else if (!before.includes(layer.copyOf as string)) malformed('copy of a missing layer');
  }
}

function idsInOrder(order: unknown): string[] {
  if (!Array.isArray(order)) malformed('missing layer order');
  return order.map((place: unknown) => {
    if (!isObject(place) || typeof place.id !== 'string' || !['string', 'undefined'].includes(typeof place.parent)) malformed('invalid layer order');
    return place.id;
  });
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

function unchangedLayerIds(order: unknown, snapshots: { id: string }[], active: unknown): string[] {
  if (!Array.isArray(order) || !order.every(id => typeof id === 'string') ||
      new Set(order).size !== order.length || typeof active !== 'string' || !order.includes(active)) malformed('invalid layer order');
  const changed = new Set(snapshots.map(l => l.id));
  if (changed.size !== snapshots.length || snapshots.some(l => !order.includes(l.id))) malformed('invalid layer snapshots');
  return order.filter(id => !changed.has(id));
}

/** Each layer that a `move` step moved, with the pixels that left the page. */
function checkMovedLayers(list: unknown) {
  if (!Array.isArray(list)) malformed('missing layer list');
  for (const layer of list) {
    if (!isObject(layer) || typeof layer.layerId !== 'string' || !Array.isArray(layer.strips)) malformed('invalid moved layer');
    for (const strip of layer.strips) {
      if (!isObject(strip) || !Number.isInteger(strip.x) || !Number.isInteger(strip.y)) malformed('invalid strip position');
      checkImageDataRecord(strip.image);
    }
  }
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
      if (entry.mask !== undefined) {
        if (!isObject(entry.mask)) malformed('missing layer mask');
        checkMaskChange(entry.mask);
      }
      return;
    case 'mask':
      checkMaskChange(entry);
      return;
    case 'move':
      if (!Number.isInteger(entry.dx) || !Number.isInteger(entry.dy)) malformed('invalid distance');
      checkMovedLayers(entry.layers);
      if (!Array.isArray(entry.masks)) malformed('missing layer masks');
      for (const mask of entry.masks) {
        if (!isObject(mask) || typeof mask.layerId !== 'string') malformed('missing layer mask');
        checkMaskChange(mask);
      }
      return;
    case 'several':
      if (!Array.isArray(entry.steps)) malformed('missing parts');
      for (const step of entry.steps) {
        if (!isObject(step) || (step.type !== 'patch' && step.type !== 'mask')) malformed('invalid part');
        checkHistoryRecord(step);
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
    case 'stack': {
      const order = idsInOrder(entry.beforeOrder);
      checkSnapshotList(entry.removed);
      checkAddedList(entry.added, order);
      const before = unchangedLayerIds(order, entry.removed, entry.previousActiveLayerId);
      const after = new Set(unchangedLayerIds(idsInOrder(entry.afterOrder), entry.added, entry.afterActiveLayerId));
      if (before.length !== after.size || before.some(id => !after.has(id))) malformed('unmatched layers');
      return;
    }
    case 'props':
      if (!isObject(entry.before) || !isObject(entry.after)) malformed('missing layer properties');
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

/** What images are stored as already, and what is noted of those that now are. Nothing may have written to one since. */
export interface StoredImages {
  get(image: ImageData): SerializedImageData | undefined;
  set(image: ImageData, stored: SerializedImageData): unknown;
}

export async function serializeImages(images: ImageData[], blobs: BlobStore, known?: StoredImages): Promise<SerializedImageData[]> {
  const stored = new Map<ImageData, SerializedImageData>();
  for (const batch of imageBatches(images.filter(image => {
    const there = known?.get(image);
    if (there) stored.set(image, there);
    return !there;
  }))) {
    const encoded = await Promise.all(batch.map(data => imageDataToBlob(data)));
    const refs = blobs.putMany ? await blobs.putMany(encoded) : await Promise.all(encoded.map(b => blobs.put(b)));
    batch.forEach((image, i) => {
      const { width, height } = image, made = { width, height, blobRef: refs[i] };
      stored.set(image, made);
      known?.set(image, made);
    });
  }
  return images.map(image => stored.get(image)!);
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

type Strips<T> = { layerId: string; strips: { x: number; y: number; image: T }[] };

async function mapStrips<T, U>(layers: Strips<T>[], blobs: BlobStore, convert: (images: T[], blobs: BlobStore) => Promise<U[]>): Promise<Strips<U>[]> {
  const images = await convert(layers.flatMap(({ strips }) => strips.map(({ image }) => image)), blobs);
  let at = 0;
  return layers.map(({ layerId, strips }) => ({ layerId, strips: strips.map(({ x, y }) => ({ x, y, image: images[at++] })) }));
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

/** Doesn't compile once a layer can have something that its records don't hold. */
type InRecords<Key extends keyof SerializedLayerMeta | 'mask' | 'canvas' = keyof PixelLayer | keyof GroupLayer | keyof AdjustmentLayer> = Key;

/** What the records of a layer say of it besides its pixels and its mask. */
export function serializeLayerMeta(layer: Layer | LayerSnapshot): SerializedLayerMeta {
  const { id, name, visible, opacity, blendMode, parent, clipped } = layer;
  return {
    id, name, visible, opacity, blendMode: blendMode ?? 'normal',
    ...(layer.kind ? { kind: layer.kind } : { alphaLocked: layer.alphaLocked === true }),
    ...(parent === undefined ? {} : { parent }),
    ...(clipped ? { clipped } : {}),
    ...(layer.kind === 'group' && layer.closed ? { closed: true } : {}),
    ...(layer.kind === 'adjustment' ? { adjustment: layer.adjustment } : {}),
  };
}

/** Of what a record says, what every layer has. As stored, it may be anything. */
function commonMeta({ id, name, visible, opacity, parent, clipped }: SerializedLayerMeta) {
  return {
    id, name, visible, opacity,
    ...(typeof parent === 'string' ? { parent } : {}),
    ...(clipped === true ? { clipped } : {}),
  };
}

const pixelMeta = (s: SerializedLayerMeta) => (
  { ...commonMeta(s), blendMode: (s.blendMode as BlendMode) ?? 'normal', alphaLocked: s.alphaLocked === true });

/** The layer without pixels that a record is of. */
function layerWithoutPixels(s: SerializedLayerMeta): GroupLayer | AdjustmentLayer {
  if (s.kind === 'group') {
    return { ...commonMeta(s), kind: 'group', blendMode: (s.blendMode as GroupBlendMode) ?? 'pass-through', ...(s.closed === true ? { closed: true } : {}) };
  }
  // One of a type or with settings that this build can't make sense of is kept as it is, for one that can.
  const { type, settings, ...rest } = isObject(s.adjustment) ? s.adjustment as Adjustment : { type: '', settings: {} };
  return {
    ...commonMeta(s), kind: 'adjustment', blendMode: (s.blendMode as BlendMode) ?? 'normal',
    adjustment: { ...rest, type: String(type), settings: isObject(settings) ? settings : {} },
  };
}

const maskMeta = ({ outside, enabled, linked }: LayerMask): SerializedLayerMaskMeta => ({ outside, enabled, linked });

const readMaskMeta = (s: Partial<SerializedLayerMaskMeta>) => (
  { outside: s.outside === 0 ? 0 : 255, enabled: s.enabled !== false, linked: s.linked !== false } as const);

async function serializeSnapshot(layer: LayerSnapshot, blobs: BlobStore): Promise<SerializedLayerSnapshot> {
  const [imageData, mask] = await Promise.all([
    layer.kind ? undefined : serializeImageData(layer.imageData, blobs),
    layer.mask && serializeWholeMask(layer.mask, blobs),
  ]);
  return {
    ...serializeLayerMeta(layer),
    ...(imageData ? { imageData } : {}),
    ...(mask ? { mask } : {}),
  };
}

async function deserializeSnapshot(s: SerializedLayerSnapshot, blobs: BlobStore, masks: LoadedMasks): Promise<LayerSnapshot> {
  const [imageData, mask] = await Promise.all([
    isWithoutPixels(s) ? undefined : deserializeImageData(s.imageData!, blobs),
    s.mask && deserializeWholeMask(s.mask, blobs, masks),
  ]);
  return {
    ...(imageData ? { ...pixelMeta(s), imageData } : layerWithoutPixels(s)),
    ...(mask ? { mask } : {}),
  };
}

const serializeWholeMask = async (layerMask: LayerMask, blobs: BlobStore): Promise<SerializedWholeMask> => (
  { ...maskMeta(layerMask), mask: await serializeMask(layerMask.mask, blobs) });
const deserializeWholeMask = async (stored: SerializedWholeMask, blobs: BlobStore, masks: LoadedMasks): Promise<LayerMask> => (
  { ...readMaskMeta(stored), mask: await deserializeMask(stored.mask, blobs, masks) });

async function serializeMaskChange({ before, after }: MaskChange, blobs: BlobStore): Promise<SerializedMaskChange> {
  const [b, a] = await Promise.all([before, after].map(mask => mask && serializeWholeMask(mask, blobs)));
  return { before: b, after: a };
}

async function deserializeMaskChange({ before, after }: SerializedMaskChange, blobs: BlobStore, masks: LoadedMasks): Promise<MaskChange> {
  const [b, a] = await Promise.all([before, after].map(mask => mask && deserializeWholeMask(mask, blobs, masks)));
  return { before: b, after: a };
}

const serializeSnapshots = (layers: LayerSnapshot[], blobs: BlobStore) => Promise.all(layers.map(l => serializeSnapshot(l, blobs)));
const deserializeSnapshots = (layers: SerializedLayerSnapshot[], blobs: BlobStore, masks: LoadedMasks) => (
  Promise.all(layers.map(l => deserializeSnapshot(l, blobs, masks))));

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
  meta: SerializedLayerMeta,
  imageData: ImageData,
  blobs: BlobStore,
): Promise<SerializedPixelLayer> {
  const blob = await imageDataToBlob(imageData);
  const imageBlobRef = await blobs.put(blob);
  return { ...meta, blendMode: meta.blendMode ?? 'normal', alphaLocked: meta.alphaLocked === true, imageBlobRef };
}

/** The record of a layer with pixels. */
export type SerializedPixelLayer = SerializedLayer & { imageBlobRef: BlobRef };

export interface LayersOptions {
  /** Nothing is gone on without: what is `missing` or `maskLost` fails, too. */
  strict?: boolean;
  /** Calls the load off. */
  signal?: AbortSignal;
  /** Told of each layer that is in. */
  onProgress?: (done: number, total: number) => void;
}

/**
 * A state record whose page is as large as its layers are, in whole pixels:
 * Enter in the middle of a crop's drag once left a fraction of one more.
 */
export function withWholePage<T extends { canvasWidth: number; canvasHeight: number }>(state: T): T {
  return { ...state, canvasWidth: Math.trunc(state.canvasWidth), canvasHeight: Math.trunc(state.canvasHeight) };
}

/**
 * The layers of a project's state, as a sound stack. `missing` says that
 * records of some hold neither pixels nor what they are instead (a backend
 * dropped it): those are left out, and what was in them is at the top level.
 * The filters that were for one alone go with it, or they would be for the next
 * layer below: `lostFilters` has their names.
 * `maskLost` says that a part of a mask is gone, and shows what it does beyond
 * the document. Whatever else can't be read fails, and then, or if it is
 * called off, nothing is left of the canvases made.
 */
export async function deserializeLayers(
  records: SerializedLayer[], width: number, height: number, blobs: BlobStore, { strict = false, signal, onProgress }: LayersOptions = {},
): Promise<{ layers: Layer[]; missing: boolean; lostFilters: string[]; maskLost: boolean }> {
  let maskLost = false, done = 0;
  const gone = records.filter(lacksImage), missing = gone.length > 0;
  if (missing && strict) malformed('layer without an image');
  // (A record says where it stands as a layer does.)
  const filters = new Set(gone.flatMap(({ id }) => filtersOf(records as unknown as Layer[], id)) as unknown[] as SerializedLayer[]);
  const decoding = new Decoding(signal);
  const hasImage = (record: SerializedLayer): record is SerializedPixelLayer => !isWithoutPixels(record) && !lacksImage(record);
  // An image that several layers name, such as a blank page, is decoded once.
  const images = new Map<BlobRef, Promise<HTMLCanvasElement[]>>();
  const canvasOf = async ({ imageBlobRef: ref }: SerializedPixelLayer) => {
    let canvases = images.get(ref);
    if (!canvases) {
      const count = records.filter(record => hasImage(record) && record.imageBlobRef === ref).length;
      images.set(ref, canvases = readImage(ref, count, width, height, blobs, decoding));
    }
    return (await canvases).shift()!;
  };
  const layers = await decoding.all(records.map(async (record): Promise<Layer | null> => {
    if (lacksImage(record) || filters.has(record)) return null;
    const [layer, mask] = await Promise.all([
      hasImage(record) ? deserializeLayer(record, width, height, blobs, decoding, canvasOf(record)) : layerWithoutPixels(record),
      record.mask && deserializeLayerMask(record.mask, width, height, blobs, decoding, strict),
    ]);
    if (mask?.lost) maskLost = true;
    onProgress?.(++done, records.length);
    return mask ? { ...layer, mask: mask.mask } : layer;
  }));
  return { layers: [...repairStack(layers.filter(layer => layer !== null))], missing, lostFilters: [...filters].map(({ name }) => name), maskLost };
}

/** An image on as many new canvases as there are layers that name it. */
function readImage(ref: BlobRef, count: number, width: number, height: number, blobs: BlobStore, decoding: Decoding): Promise<HTMLCanvasElement[]> {
  return decoding.run(width * height * 4, async () => {
    const blob = await blobs.get(ref);
    const others = Array.from({ length: count - 1 }, () => decoding.keep(makeLayerCanvas(width, height)));
    return [decoding.keep(await blobToCanvas(blob, width, height, others)), ...others];
  });
}

export async function deserializeLayer(
  sl: SerializedPixelLayer,
  width: number,
  height: number,
  blobs: BlobStore,
  decoding = new Decoding(),
  image: Promise<HTMLCanvasElement> = readImage(sl.imageBlobRef, 1, width, height, blobs, decoding).then(([canvas]) => canvas),
): Promise<PixelLayer> {
  const canvas = await image;
  if (sl.patches !== undefined && !Array.isArray(sl.patches)) malformed('invalid layer patches');
  for (const patch of sl.patches ?? []) {
    checkImageDataRecord(patch);
    if (!Number.isInteger(patch.x) || !Number.isInteger(patch.y) || patch.x < 0 || patch.y < 0 ||
        patch.x + patch.width > width || patch.y + patch.height > height) malformed('layer patch outside document');
  }
  // Release each decoded batch before fetching the next. Overlapping overlays
  // must be applied in storage order even when their decodes finish out of order.
  for (const batch of imageBatches(sl.patches ?? [])) {
    await decoding.run(batch.reduce((bytes, image) => bytes + image.width * image.height * 4, 0), async () => {
      const images = await readImageBatch(batch, blobs);
      const ctx = canvas.getContext('2d')!;
      batch.forEach(({ x, y }, i) => ctx.putImageData(images[i], x, y));
    });
  }
  return { ...pixelMeta(sl), canvas };
}

/** Side in pixels of the blocks that a layer's mask is stored in. */
const MASK_BLOCK = 1024;
const TILES_ALONG_BLOCK = MASK_BLOCK / MASK_TILE;

/** The blocks of a mask, row by row: the size of each and which of the mask's tiles it holds. */
export function maskBlocks(width: number, height: number): { w: number; h: number; tiles: number[] }[] {
  const cols = tilesAlong(width), rows = tilesAlong(height), blocks = [];
  for (let row = 0; row < rows; row += TILES_ALONG_BLOCK) {
    for (let col = 0; col < cols; col += TILES_ALONG_BLOCK) {
      const tiles: number[] = [];
      for (let r = row; r < Math.min(rows, row + TILES_ALONG_BLOCK); r++) {
        for (let c = col; c < Math.min(cols, col + TILES_ALONG_BLOCK); c++) tiles.push(r * cols + c);
      }
      blocks.push({ w: Math.min(MASK_BLOCK, width - col * MASK_TILE), h: Math.min(MASK_BLOCK, height - row * MASK_TILE), tiles });
    }
  }
  return blocks;
}

/** A layer's mask as of the last save, and its record. */
export interface SavedLayerMask {
  mask: Mask;
  stored: SerializedLayerMask;
}

/**
 * Stores a layer's mask. A block whose tiles are the ones of the last save
 * keeps its record, if that is still the one in storage (`current`).
 */
export async function serializeLayerMask(
  layerMask: LayerMask, blobs: BlobStore, saved?: SavedLayerMask, current?: SerializedLayerMask,
): Promise<SerializedLayerMask> {
  const { mask, outside } = layerMask, { width, height } = mask;
  const before = saved?.mask.width === width && saved.mask.height === height ? saved : null;
  const blocks = await Promise.all(maskBlocks(width, height).map(({ w, h, tiles }, i) => {
    if (tiles.every(t => mask.tiles[t] === outside)) return null;
    const known = before && tiles.every(t => mask.tiles[t] === before.mask.tiles[t]) ? before.stored.blocks[i] : null;
    const now = current?.blocks?.[i];
    if (known && now?.id === known.id && now.blobRef === known.blobRef) return known;
    return serializeMask(Mask.tiles(w, h, tiles.map(t => mask.tiles[t])), blobs);
  }));
  return { ...maskMeta(layerMask), width, height, blocks };
}

/** A layer's mask as it was stored; `lost` where a part of it is gone and as `outside` now, which with `strict` fails. */
async function deserializeLayerMask(
  stored: SerializedLayerMask, width: number, height: number, blobs: BlobStore, decoding: Decoding, strict: boolean,
): Promise<{ mask: LayerMask; lost: boolean }> {
  const meta = readMaskMeta(stored), places = maskBlocks(width, height);
  const tiles: MaskTile[] = new Array(tilesAlong(width) * tilesAlong(height)).fill(meta.outside);
  const { blocks } = stored;
  let lost = stored.width !== width || stored.height !== height || !Array.isArray(blocks) || blocks.length !== places.length;
  if (lost && strict) malformed('invalid layer mask');
  if (!lost) await Promise.all(places.map(async (place, i) => {
    if (blocks[i] === null) return;
    try {
      const block = await decoding.run(place.w * place.h, () => deserializeMask(blocks[i]!, blobs, new Map()));
      if (block.width !== place.w || block.height !== place.h) malformed('invalid mask block');
      place.tiles.forEach((t, j) => { tiles[t] = block.tiles[j]; });
    } catch (err) {
      if (strict || !isGoneForGood(err)) throw err;
      console.error('Opening a layer without a part of its mask:', err);
      lost = true;
    }
  }));
  return { mask: { ...meta, mask: Mask.tiles(width, height, tiles) }, lost };
}

// ---------------------------------------------------------------------------
// HistoryEntry ↔ SerializedHistoryEntry
// ---------------------------------------------------------------------------

/** A step's own part, without what it did to the selection. */
type OwnPart<T extends { type: string }> = T extends { type: 'selection' } ? never : Omit<T, 'selection'>;
type DrawingStep = OwnPart<HistoryEntry>;
type SerializedDrawingStep = OwnPart<SerializedHistoryEntry>;

/** One after the other, since each may hold a whole layer's pixels. */
async function eachOf<T, U>(list: readonly T[], convert: (part: T) => Promise<U>): Promise<U[]> {
  const converted: U[] = [];
  for (const part of list) converted.push(await convert(part));
  return converted;
}

/** `images` has those of `patch` steps. */
export async function serializeHistoryEntry(
  entry: HistoryEntry,
  blobs: BlobStore,
  images?: StoredImages,
): Promise<SerializedHistoryEntry> {
  if (entry.type === 'selection') return { type: 'selection', selection: await serializeSelection(entry.selection, blobs) };
  const { selection, ...drawing } = entry;
  const [stored, change] = await Promise.all([
    serializeDrawingStep(drawing, blobs, images),
    selection && serializeSelection(selection, blobs),
  ]);
  return change ? { ...stored, selection: change } : stored;
}

async function serializeDrawingStep(entry: DrawingStep, blobs: BlobStore, images?: StoredImages): Promise<SerializedDrawingStep> {
  switch (entry.type) {
    case 'draw': {
      const [before, after] = await Promise.all([
        serializeImageData(entry.before, blobs),
        serializeImageData(entry.after, blobs),
      ]);
      return { type: 'draw', layerId: entry.layerId, before, after };
    }
    case 'patch':
      return {
        type: 'patch', layerId: entry.layerId, ...await mapPatches(entry, blobs, (list: ImageData[]) => serializeImages(list, blobs, images)),
        ...(entry.onMask ? { onMask: true } : {}), ...(entry.mask ? { mask: await serializeMaskChange(entry.mask, blobs) } : {}),
      };
    case 'mask':
      return { type: 'mask', layerId: entry.layerId, ...await serializeMaskChange(entry, blobs) };
    case 'move':
      return {
        type: 'move', dx: entry.dx, dy: entry.dy, layers: await mapStrips(entry.layers, blobs, serializeImages),
        masks: await eachOf(entry.masks, async mask => ({ layerId: mask.layerId, ...await serializeMaskChange(mask, blobs) })),
      };
    case 'several':
      return { type: 'several', steps: await eachOf(entry.steps, step => serializeDrawingStep(step, blobs) as Promise<SerializedPatchStep | SerializedMaskStep>) };
    case 'add-layer':
      return {
        type: 'add-layer', layer: await serializeSnapshot(entry.layer, blobs), index: entry.index,
        ...(entry.active === undefined ? {} : { active: entry.active }),
      };
    case 'delete-layer':
      return { type: 'delete-layer', layer: await serializeSnapshot(entry.layer, blobs), index: entry.index };
    case 'crop': {
      const [beforeLayers, afterLayers] = await Promise.all([
        serializeSnapshots(entry.beforeLayers, blobs),
        serializeSnapshots(entry.afterLayers, blobs),
      ]);
      return {
        type: 'crop', beforeLayers, afterLayers,
        beforeWidth: entry.beforeWidth, beforeHeight: entry.beforeHeight,
        afterWidth: entry.afterWidth, afterHeight: entry.afterHeight,
        ...(entry.change ? { change: entry.change } : {}),
        ...(entry.keepView === true ? { keepView: true } : {}),
        ...(entry.symmetry ? { symmetry: entry.symmetry } : {}),
        ...(entry.guides ? { guides: entry.guides } : {}),
      };
    }
    case 'merge': {
      const [beforeLayers, afterLayers] = await Promise.all([
        serializeSnapshots(entry.beforeLayers, blobs),
        serializeSnapshots(entry.afterLayers, blobs),
      ]);
      return {
        ...entry, type: 'merge', beforeLayers, afterLayers,
        previousActiveLayerId: entry.previousActiveLayerId,
        afterActiveLayerId: entry.afterActiveLayerId,
      };
    }
    case 'stack': {
      const [removed, added] = await Promise.all([
        serializeSnapshots(entry.removed, blobs),
        Promise.all(entry.added.map(layer => ('copyOf' in layer ? layer : serializeSnapshot(layer, blobs)))),
      ]);
      return { ...entry, removed, added };
    }
    case 'reorder':
    case 'visibility':
    case 'opacity':
    case 'rename':
    case 'blend-mode':
    case 'alpha-lock':
    case 'props':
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
  const step = await deserializeDrawingStep(drawing, blobs, masks);
  if (!stored) return step;
  try {
    return { ...step, selection: await deserializeSelection(stored, blobs, masks) };
  } catch (err) {
    if (!isCorruptRecord(err)) throw err;
    console.error('Loading an undo step without what it did to the selection:', err);
    return step;
  }
}

async function deserializeDrawingStep(entry: SerializedDrawingStep, blobs: BlobStore, masks: LoadedMasks): Promise<DrawingStep> {
  switch (entry.type) {
    case 'draw': {
      const [before, after] = await Promise.all([
        deserializeImageData(entry.before, blobs),
        deserializeImageData(entry.after, blobs),
      ]);
      return { type: 'draw', layerId: entry.layerId, before, after };
    }
    case 'patch':
      return {
        type: 'patch', layerId: entry.layerId, ...await mapPatches(entry, blobs, deserializeImages),
        ...(entry.onMask === true ? { onMask: true } : {}), ...(entry.mask ? { mask: await deserializeMaskChange(entry.mask, blobs, masks) } : {}),
      };
    case 'mask':
      return { type: 'mask', layerId: entry.layerId, ...await deserializeMaskChange(entry, blobs, masks) };
    case 'move':
      return {
        type: 'move', dx: entry.dx, dy: entry.dy, layers: await mapStrips(entry.layers, blobs, deserializeImages),
        masks: await eachOf(entry.masks, async mask => ({ layerId: mask.layerId, ...await deserializeMaskChange(mask, blobs, masks) })),
      };
    case 'several':
      return { type: 'several', steps: await eachOf(entry.steps, step => deserializeDrawingStep(step, blobs, masks) as Promise<PatchStep | MaskStep>) };
    case 'add-layer':
      return {
        type: 'add-layer', layer: await deserializeSnapshot(entry.layer, blobs, masks), index: entry.index,
        ...(typeof entry.active === 'string' ? { active: entry.active } : {}),
      };
    case 'delete-layer':
      return { type: 'delete-layer', layer: await deserializeSnapshot(entry.layer, blobs, masks), index: entry.index };
    case 'crop': {
      const [beforeLayers, afterLayers] = await Promise.all([
        deserializeSnapshots(entry.beforeLayers, blobs, masks),
        deserializeSnapshots(entry.afterLayers, blobs, masks),
      ]);
      return {
        type: 'crop', beforeLayers, afterLayers,
        // (As in `withWholePage`.)
        beforeWidth: Math.trunc(entry.beforeWidth), beforeHeight: Math.trunc(entry.beforeHeight),
        afterWidth: Math.trunc(entry.afterWidth), afterHeight: Math.trunc(entry.afterHeight),
        ...(entry.change ? { change: entry.change } : {}),
        ...(entry.keepView === true ? { keepView: true } : {}),
        ...(entry.symmetry ? { symmetry: entry.symmetry } : {}),
        ...(entry.guides ? { guides: entry.guides } : {}),
      };
    }
    case 'merge': {
      const [beforeLayers, afterLayers] = await Promise.all([
        deserializeSnapshots(entry.beforeLayers, blobs, masks),
        deserializeSnapshots(entry.afterLayers, blobs, masks),
      ]);
      return {
        ...entry, type: 'merge', beforeLayers, afterLayers,
        previousActiveLayerId: entry.previousActiveLayerId,
        afterActiveLayerId: entry.afterActiveLayerId,
      };
    }
    case 'stack': {
      const [removed, added] = await Promise.all([
        deserializeSnapshots(entry.removed, blobs, masks),
        Promise.all(entry.added.map(layer => ('copyOf' in layer ? layer : deserializeSnapshot(layer, blobs, masks)))),
      ]);
      return { ...entry, removed, added };
    }
    case 'reorder':
    case 'visibility':
    case 'opacity':
    case 'rename':
    case 'alpha-lock':
    case 'props':
      return entry;
    case 'blend-mode':
      return { type: 'blend-mode', layerId: entry.layerId, before: entry.before as GroupBlendMode, after: entry.after as GroupBlendMode };
    case 'transform': {
      const [before, after] = await Promise.all([
        deserializeImageData(entry.before, blobs),
        deserializeImageData(entry.after, blobs),
      ]);
      return { type: 'transform', layerId: entry.layerId, before, after };
    }
  }
}
