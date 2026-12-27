// A project apart from storage: what goes into a file, comes out of one, and
// goes from one storage to another. Pixels stay the compressed blobs they are
// stored as, which the browser keeps on disk, so a copy is exact by
// construction and costs no memory.

import type { TipMask } from '../engine/tip-mask.js';
import { greyMask } from '../engine/mask.js';
import { copyDescriptor, getPresetById } from '../engine/brush-presets.js';
import type { BrushDescriptor } from '../engine/types.js';
import { isShown } from '../engine/layer-tree.js';
import { StorageClosedError, StorageError, StorageNotFoundError, StorageQuotaError } from '../storage/errors.js';
import { withRoom, type MakeRoom } from '../storage/room.js';
import { timely } from '../storage/timely-store.js';
import {
  createBlobRef,
  type BlobRef, type BlobStore, type BrushTipMeta, type ProjectMeta, type ProjectStateRecord, type RecordHead, type SerializedLayer, type SerializedMask,
  type StampEntry, type StorageBackend, type StoredPattern, type TimeLapseStore, type UserBrushPreset, type WholeRecording,
} from '../storage/types.js';
import type { FilmSource } from '../time-lapse/film.js';
import { bytesOf, framesIn, sizeOf } from '../time-lapse/frame.js';
import { standingPart } from '../time-lapse/history-place.js';
import { measuresOf, recordBlobs } from '../time-lapse/record-blobs.js';
import type { Layer } from '../types.js';
import { imageDataToBlob } from './canvas-helpers.js';
import { decodeMask, encodeMask } from './mask-codec.js';
import { ownBlob } from './own-blob.js';
import { Slices, type SliceOptions } from './slices.js';
import { lacksImage, withWholePage } from './storage-serialization.js';
import { brushOfRecord, freshTools, toolSettingsRecord } from './tool-settings-record.js';
import { generateUUID } from './uuid.js';

/** Longest name of a project, a layer or a brush that a file keeps. */
export const MAX_NAME_LENGTH = 4096;
/** The page of a project for which nobody chose a size. */
export const FIRST_PAGE = { width: 800, height: 600 };
/** How many recent stamps a project has at most. */
export const MAX_STAMPS = 20;

/** A project's state as it is stored, without what belongs to its history. */
export type StoredState = Omit<ProjectStateRecord, 'projectId' | 'historyIndex' | 'historyKeys'>;

/** A sampled tip with its coverage, which is what a mask is. */
export interface StoredTip extends Pick<BrushTipMeta, 'id' | 'name' | 'spacing' | 'createdAt' | 'group'> {
  mask: SerializedMask;
}

/** A texture pattern with its heights. */
export interface StoredTexture extends Pick<StoredPattern, 'id' | 'name' | 'createdAt'> {
  heights: SerializedMask;
}

export interface StoredBrushes {
  tips: StoredTip[];
  patterns: StoredTexture[];
  presets: UserBrushPreset[];
}

/** A record of a recording, whose frames lie end to end in a blob. */
export interface StoredRecord extends RecordHead {
  blobRef: BlobRef;
  /** What its first frame takes. `addProject` says so to the backend, which can't wait for a blob's bytes in its transaction; absent where not even that is whole. */
  first?: number;
}

/** How a project came about, as far as its drawing goes. */
export interface StoredTimeLapse {
  version: 1;
  /** Somebody has said that this drawing isn't to be recorded. */
  on?: false;
  records: StoredRecord[];
  /** Some or all of it can't be read, or makes no sense: `checkContents` says so. */
  isDamaged?: true;
}

/** The same record with other names for its blobs. */
type Renamed<T, Ref> = T extends BlobRef ? Ref : T extends object ? { [K in keyof T]: Renamed<T[K], Ref> } : T;

/** The parts of a project that name blobs, by what `Ref` is: in a file they are numbers. */
export interface ProjectParts<Ref> {
  state: Renamed<StoredState, Ref>;
  stamps: { blobRef: Ref; createdAt: number }[];
  thumbnailRef: Ref | null;
  /** Not the library, but the one brush in use, if it is the user's own (`brushInUse`): at most one of each. */
  brushes: Renamed<StoredBrushes, Ref>;
  /** Only where it was asked for: it shows everything that was on the page. */
  timeLapse: Renamed<StoredTimeLapse, Ref> | null;
}

export interface ProjectContents extends ProjectParts<BlobRef> {
  /** The id and dates it had, where it had any. */
  meta: { id?: string; name: string; createdAt?: number; updatedAt?: number };
  state: StoredState;
  brushes: StoredBrushes;
  timeLapse: StoredTimeLapse | null;
  /**
   * Everything the above names, and no more. A blob of the drawing that storage
   * has lost is there without a byte, so that it counts as damaged like one
   * that can't be made sense of. The names are of this project alone, so it
   * can be stored beside the one it is a copy of.
   */
  blobs: Map<BlobRef, Blob>;
}

export const noBrushes = (): StoredBrushes => ({ tips: [], patterns: [], presets: [] });

/** What a blob is to the project that names it. */
export interface BlobPlace {
  kind: 'image' | 'patch' | 'mask' | 'selection' | 'stamp' | 'thumbnail' | 'tip' | 'pattern' | 'time-lapse';
  /** Which layer (of the first three), stamp, tip, pattern or record it is of. */
  at: number;
  /** The size that the record gives it. An image may have another than the page, and pictures say it themselves. */
  size?: { width: number; height: number };
}

/**
 * The same parts with `rename` of each blob's name in place of it. The one
 * place that knows where a project names blobs (its state's are those of
 * `stateBlobRefs`): whoever only wants to know them looks on.
 */
export function mapBlobRefs<From, To>(
  { state, stamps, thumbnailRef, brushes, timeLapse }: ProjectParts<From>, rename: (ref: From, place: BlobPlace) => To,
): ProjectParts<To> {
  type Named = { blobRef?: From; width: number; height: number };
  const masked = <T extends Named>(record: T, kind: BlobPlace['kind'], at: number) => {
    const { blobRef, width, height } = record;
    return blobRef === undefined ? record : { ...record, blobRef: rename(blobRef, { kind, at, size: { width, height } }) };
  };
  const layers = (state.layers as unknown as SerializedLayer[]).map((layer, at) => {
    const { imageBlobRef, patches, mask } = layer as unknown as {
      imageBlobRef?: From; patches?: Named[]; mask?: { blocks: (Named | null)[] };
    };
    return {
      ...layer,
      ...(imageBlobRef === undefined ? {} : { imageBlobRef: rename(imageBlobRef, { kind: 'image', at }) }),
      ...(Array.isArray(patches) ? { patches: patches.map(patch => masked(patch, 'patch', at)) } : {}),
      ...(Array.isArray(mask?.blocks) ? { mask: { ...mask, blocks: mask.blocks.map(block => block && masked(block, 'mask', at)) } } : {}),
    };
  });
  const selection = state.selection as unknown as Named | undefined;
  return {
    state: { ...state, layers, ...(selection ? { selection: masked(selection, 'selection', 0) } : {}) },
    stamps: stamps.map(({ blobRef, createdAt }, at) => ({ blobRef: rename(blobRef, { kind: 'stamp', at }), createdAt })),
    thumbnailRef: thumbnailRef === null ? null : rename(thumbnailRef, { kind: 'thumbnail', at: 0 }),
    brushes: {
      tips: brushes.tips.map((tip, at) => ({ ...tip, mask: masked(tip.mask as unknown as Named, 'tip', at) })),
      patterns: brushes.patterns.map((pattern, at) => ({ ...pattern, heights: masked(pattern.heights as unknown as Named, 'pattern', at) })),
      presets: brushes.presets,
    },
    timeLapse: timeLapse && {
      ...timeLapse, records: timeLapse.records.map((record, at) => ({ ...record, blobRef: rename(record.blobRef as From, { kind: 'time-lapse', at }) })),
    },
  } as unknown as ProjectParts<To>;
}

/** A name for a blob of contents, which goes into storage with it. */
export function newBlobRef(): BlobRef {
  return createBlobRef(generateUUID());
}

/** The bytes there have to be room for to store it, with its time-lapse. */
export const storedSize = ({ blobs }: ProjectContents): number => [...blobs.values()].reduce((sum, { size }) => sum + size, 0);

/**
 * A blob store that only holds what is put in it, for making contents with
 * what else puts records into storage.
 */
export class HeldBlobs implements BlobStore {
  readonly blobs = new Map<BlobRef, Blob>();

  async put(data: Blob | ArrayBuffer): Promise<BlobRef> {
    const ref = newBlobRef();
    this.blobs.set(ref, data instanceof Blob ? data : new Blob([data]));
    return ref;
  }

  async get(ref: BlobRef): Promise<Blob> {
    const blob = this.blobs.get(ref);
    if (!blob) throw new StorageNotFoundError(`Blob not found: ${ref}`);
    return blob;
  }

  async delete(ref: BlobRef): Promise<void> {
    this.blobs.delete(ref);
  }

  async deleteMany(refs: BlobRef[]): Promise<void> {
    for (const ref of refs) this.blobs.delete(ref);
  }
}

const isMissing = (err: unknown) => err instanceof StorageNotFoundError || (err as { name?: string } | null)?.name === 'StorageNotFoundError';

/** The blobs of these names, but for ones that aren't there any more. Whatever else keeps one from being read fails. */
export async function readBlobs(blobs: BlobStore, refs: Iterable<BlobRef>): Promise<Map<BlobRef, Blob>> {
  const wanted = [...new Set(refs)], found = new Map<BlobRef, Blob>();
  if (blobs.getMany) {
    try {
      const all = await blobs.getMany(wanted);
      return new Map(wanted.map((ref, i) => [ref, all[i]]));
    } catch (err) {
      if (!isMissing(err)) throw err;
    }
  }
  for (const ref of wanted) {
    try {
      found.set(ref, await blobs.get(ref));
    } catch (err) {
      if (!isMissing(err)) throw err;
    }
  }
  return found;
}

/** Where a brush's tip, pattern and preset are looked up: a `BrushLibrary`. */
export interface BrushSource {
  readonly tips: readonly BrushTipMeta[];
  readonly presets: readonly UserBrushPreset[];
  /** The ids of its own patterns. */
  readonly patterns: readonly string[];
  readTip(id: string): Promise<{ meta: BrushTipMeta; mask: TipMask } | null>;
  readPattern(id: string | undefined): StoredPattern | null;
}

/** All of a brush library, for a backup. */
export interface LibraryContents {
  brushes: StoredBrushes;
  blobs: Map<BlobRef, Blob>;
  /** The names of tips that can't be read. */
  unread: string[];
}

async function storeGrey(bytes: Uint8Array, width: number, height: number, blobs: BlobStore): Promise<SerializedMask> {
  const { blob, ...record } = await encodeMask(greyMask(bytes, width, height));
  return blob ? { ...record, blobRef: await blobs.put(blob) } : record;
}

async function storeTip({ meta: { id, name, spacing, createdAt, group }, mask }: { meta: BrushTipMeta; mask: TipMask }, blobs: BlobStore): Promise<StoredTip> {
  return { id, name, spacing, createdAt, ...(group === undefined ? {} : { group }), mask: await storeGrey(mask.alpha, mask.width, mask.height, blobs) };
}

async function storeTexture({ id, name, createdAt, width, height, data }: StoredPattern, blobs: BlobStore): Promise<StoredTexture> {
  return { id, name, createdAt, heights: await storeGrey(data, width, height, blobs) };
}

/** Coverage or heights as they were stored with the brush of a project. */
export async function readGrey({ blobRef, ...stored }: SerializedMask, blobs: ReadonlyMap<BlobRef, Blob>): Promise<{ width: number; height: number; data: Uint8Array }> {
  const { width, height } = stored;
  const mask = await decodeMask({ ...stored, ...(blobRef === undefined ? {} : { blob: blobs.get(blobRef) }) });
  return { width, height, data: mask.read(0, 0, width, height) };
}

/**
 * What another library needs for the brush that these tools paint with: its
 * sampled tip and its pattern, where that isn't built in, and a preset of the
 * two. Nothing where the brush has neither, as the tools say the rest.
 */
export async function brushInUse(
  { brush, activePreset }: { brush: BrushDescriptor; activePreset?: string }, library: BrushSource, blobs: BlobStore,
): Promise<StoredBrushes> {
  const { tip: { shape, imageId }, texture } = brush;
  const tip = shape === 'image' && imageId ? await library.readTip(imageId) : null;
  const pattern = library.readPattern(texture.pattern);
  if (!pattern && !tip) return noBrushes();
  const active = library.presets.find(preset => preset.id === activePreset);
  const isOfThese = active && active.tipId === tip?.meta.id && library.readPattern(active.descriptor?.texture?.pattern)?.id === pattern?.id;
  return {
    tips: tip ? [await storeTip(tip, blobs)] : [],
    patterns: pattern ? [await storeTexture(pattern, blobs)] : [],
    presets: [isOfThese ? active : {
      id: generateUUID(), name: active?.name ?? getPresetById(activePreset ?? '')?.name ?? 'Brush',
      descriptor: copyDescriptor(brush), ...(tip ? { tipId: tip.meta.id } : {}), createdAt: Date.now(),
    }],
  };
}

/** How many tips and patterns are packed at a time: most of that is waiting for the browser. */
const PACKED_AT_ONCE = 8;

/** The whole library, whose tips and patterns are read and packed a few at a time. */
export async function libraryContents(library: BrushSource, options: SliceOptions = {}): Promise<LibraryContents> {
  const slices = new Slices(options), held = new HeldBlobs(), unread: string[] = [];
  const each = async <T, R>(items: readonly T[], store: (item: T) => Promise<R | null>): Promise<R[]> => {
    const stored: (R | null)[] = [];
    for (let at = 0; at < items.length; at += PACKED_AT_ONCE) {
      stored.push(...await Promise.all(items.slice(at, at + PACKED_AT_ONCE).map(store)));
      await slices.pause();
    }
    return stored.filter(item => item !== null) as R[];
  };
  const brushes = {
    tips: await each(library.tips, async ({ id, name }) => {
      const tip = await library.readTip(id);
      if (!tip) unread.push(name);
      return tip && storeTip(tip, held);
    }),
    patterns: await each(library.patterns, async id => {
      const pattern = library.readPattern(id);
      return pattern && storeTexture(pattern, held);
    }),
    presets: [...library.presets],
  };
  return { brushes, blobs: held.blobs, unread };
}

/** What of a project's recording goes along. */
export interface TimeLapseChoice {
  /** The recording itself. */
  timeLapse?: boolean;
  /** That the drawing isn't to be recorded, if somebody said so: for a copy that is only theirs. */
  keepsSwitch?: boolean;
}

/** What goes along of a recording: what is in `source`, if any of it, and whether the drawing's own switch `isOff`. */
export interface TakenTimeLapse {
  source: FilmSource | null;
  isOff: boolean;
}

/** The recording that `find` gives, for the contents of a project; null where there is nothing to say of it. A record that can't be read costs nothing else. */
export async function timeLapseContents(find: () => TakenTimeLapse | Promise<TakenTimeLapse>, blobs: BlobStore, options: SliceOptions = {}): Promise<StoredTimeLapse | null> {
  const records: StoredRecord[] = [];
  let own: { on?: false } = {}, isDamaged = false;
  const lose = (error: unknown) => {
    options.signal?.throwIfAborted();
    if (error instanceof StorageClosedError) throw error;
    console.error('A time-lapse can\'t be read:', error);
    isDamaged = true;
  };
  try {
    const { source, isOff } = await find();
    if (isOff) own = { on: false };
    for (const { head, blob } of source ? await recordBlobs(source, new Slices(options), lose) : []) records.push({ ...head, blobRef: await blobs.put(blob) });
  } catch (error) {
    lose(error);
  }
  if (isDamaged) return { version: 1, ...own, records, isDamaged };
  return own.on === false || records.length ? { version: 1, ...own, records } : null;
}

async function storedTimeLapse(
  store: TimeLapseStore | undefined, id: string, state: ProjectStateRecord | null, { timeLapse, keepsSwitch }: TimeLapseChoice, blobs: BlobStore,
): Promise<StoredTimeLapse | null> {
  if (!store || !(timeLapse || keepsSwitch)) return null;
  return timeLapseContents(async () => {
    const header = await store.header(id);
    return {
      source: header && timeLapse ? { records: await standingPart(store, header, state), record: n => store.record(id, n) } : null,
      isOff: !!keepsSwitch && header?.on === false,
    };
  }, blobs);
}

/**
 * A stored project, as it was saved last. Read it holding its save lock, or a
 * save may take blobs away in between; what is here then stays readable, as a
 * browser keeps a blob for whoever has it. With `library` its brush goes along.
 * One that was made and never drawn on is only an entry in the list, and the
 * white page that opening it shows.
 */
export async function storedContents(
  backend: StorageBackend, id: string, library: BrushSource | null = null, choice: TimeLapseChoice = {},
): Promise<ProjectContents> {
  const [project, record, stamps] = await Promise.all([backend.projects.get(id), backend.state.get(id), backend.stamps.list(id)]);
  if (!project) throw new StorageNotFoundError(`Project not found: ${id}`);
  const own = new HeldBlobs(), state = record ? withImages(stateOf(record)) : await newPage(own);
  const { activePreset } = state.toolSettings;
  const brushes = library ? await brushInUse({ brush: brushOfRecord(state.toolSettings), activePreset }, library, own) : noBrushes();
  const parts = { state, stamps, thumbnailRef: project.thumbnailRef ?? null, brushes: noBrushes(), timeLapse: null } as ProjectParts<BlobRef>;
  const names = new Map<BlobRef, BlobRef>();
  const nameOf = (ref: BlobRef) => {
    if (!names.has(ref)) names.set(ref, newBlobRef());
    return names.get(ref)!;
  };
  mapBlobRefs(parts, nameOf);
  const stored = await readBlobs(backend.blobs, names.keys());
  const named = mapBlobRefs({
    ...parts,
    // These can be done without, unlike what is part of the drawing.
    stamps: stamps.filter(({ blobRef }) => stored.has(blobRef)),
    thumbnailRef: parts.thumbnailRef && stored.has(parts.thumbnailRef) ? parts.thumbnailRef : null,
  }, nameOf);
  return withoutUnnamed({
    ...named as ProjectContents, brushes, timeLapse: await storedTimeLapse(timely(backend.timeLapses), id, record, choice, own),
    meta: { id, name: project.name, createdAt: project.createdAt, updatedAt: project.updatedAt },
    blobs: new Map([...[...names].map(([ref, name]): [BlobRef, Blob] => [name, stored.get(ref) ?? own.blobs.get(ref) ?? new Blob()]), ...own.blobs]),
  });
}

const stateOf = ({ projectId: _id, historyIndex: _index, historyKeys: _keys, ...state }: ProjectStateRecord): StoredState => withWholePage(state);

/**
 * A layer whose record lacks its image, which a load leaves out, is one whose
 * blob is gone: else it would cost a file the whole project.
 */
const withImages = (state: StoredState): StoredState => ({
  ...state, layers: state.layers.map(layer => (lacksImage(layer) ? { ...layer, imageBlobRef: newBlobRef() } : layer)),
});

async function newPage(blobs: BlobStore): Promise<StoredState> {
  const { width, height } = FIRST_PAGE, paper = new ImageData(width, height);
  paper.data.fill(255);
  const layer: SerializedLayer = {
    id: generateUUID(), name: 'Layer 1', visible: true, opacity: 1, blendMode: 'normal', alphaLocked: false,
    imageBlobRef: await blobs.put(await imageDataToBlob(paper)),
  };
  return newProjectState([layer], width, height);
}

/** The state of a project that is made of layers alone, and is otherwise as a new one: its top layer that shows and has pixels is active. */
export function newProjectState(layers: SerializedLayer[], width: number, height: number): StoredState {
  const stack = layers as unknown as Layer[]; // records say as much of a layer's place and visibility
  const pixels = layers.filter(layer => layer.imageBlobRef !== undefined).reverse();
  return {
    toolSettings: toolSettingsRecord(freshTools()),
    canvasWidth: width, canvasHeight: height, layers,
    activeLayerId: (pixels.find(({ id }) => isShown(stack, id)) ?? pixels[0]).id,
    layersPanelOpen: true,
  };
}

/** The same without its recording, though not without somebody's word on whether it is to be recorded. */
export function withoutRecording(contents: ProjectContents): ProjectContents {
  return withoutUnnamed({ ...contents, timeLapse: contents.timeLapse?.on === false ? { version: 1, on: false, records: [] } : null });
}

/** The same without what the blob store has none of: its brush, which is kept in the library, and its recording. */
const forBlobStore = (contents: ProjectContents) => withoutUnnamed({ ...contents, brushes: noBrushes(), timeLapse: null });

/** What storage holds of the recording of a new project `id`: a header, and of each record its first picture and all other frames, as the recorder can cut those off. */
function recordingOf({ timeLapse, blobs }: ProjectContents, id: string): WholeRecording | null {
  if (!timeLapse || (timeLapse.on !== false && timeLapse.records.length === 0)) return null;
  const records = timeLapse.records.map(({ blobRef: _ref, first: _first, ...head }): RecordHead => head);
  return {
    header: {
      projectId: id, version: 1, revision: 1, bytes: records.reduce((sum, { bytes }) => sum + bytes, 0),
      ...(timeLapse.on === false ? { on: false } : {}), records, steps: [],
    },
    rows: timeLapse.records.flatMap(({ n, blobRef, first = 0 }) => {
      const all = blobs.get(blobRef)!;
      return first > 0 && first < all.size ? [{ n, frame: 0, data: all.slice(0, first) }, { n, frame: 1, data: all.slice(first) }] : [{ n, frame: 0, data: all }];
    }),
  };
}

/** What storage holds of a new project `id`: its records and its blobs. It has no history, and its brush isn't part of it. */
export function recordsOf(contents: ProjectContents, id: string, newId: () => string): {
  project: ProjectMeta; state: ProjectStateRecord; stamps: StampEntry[]; blobs: Map<BlobRef, Blob>; recording: WholeRecording | null;
} {
  const now = Date.now(), { name, createdAt = now, updatedAt = now } = contents.meta;
  return {
    project: { id, name, createdAt, updatedAt, thumbnailRef: contents.thumbnailRef },
    // Keys that match no entry, should any be left of a project that had this id.
    state: { ...contents.state, projectId: id, historyIndex: -1, historyKeys: [] },
    stamps: contents.stamps.map(stamp => ({ ...stamp, id: newId(), projectId: id })),
    blobs: forBlobStore(contents).blobs,
    recording: recordingOf(contents, id),
  };
}

/** The recording with heads that say what is in the blobs, whatever they said, and what a backend has to know of those, without records of which there is nothing. */
async function measured(timeLapse: StoredTimeLapse, blobs: ReadonlyMap<BlobRef, Blob>): Promise<StoredTimeLapse> {
  const records: StoredRecord[] = [];
  for (const record of timeLapse.records) {
    const blob = blobs.get(record.blobRef)!, { frames } = framesIn(await bytesOf(blob));
    // (`checkContents` has said so of one without any. What comes after the last that is whole stays, for the viewer to say so.)
    if (frames.length > 0) records.push({ ...record, ...measuresOf(frames), first: sizeOf(frames.slice(0, 1)), bytes: blob.size });
  }
  return { ...timeLapse, records };
}

/** Stores contents as a project of its own, whole or not at all, in one step where the backend can. */
export async function addProject(backend: StorageBackend, contents: ProjectContents, signal?: AbortSignal): Promise<ProjectMeta> {
  const blobs = new Map<BlobRef, Blob>();
  // One by one: they are mostly parts of a file.
  for (const [ref, blob] of contents.blobs) {
    blobs.set(ref, await ownBlob(blob));
    signal?.throwIfAborted();
  }
  // (Not for a backend that keeps none, which would hold on to its blobs.)
  const { timeLapse } = contents, own = timeLapse && backend.timeLapses ? { ...contents, blobs, timeLapse: await measured(timeLapse, blobs) } : withoutUnnamed({ ...contents, blobs, timeLapse: null });
  signal?.throwIfAborted();
  return backend.addProject ? backend.addProject(own, signal) : addProjectInSteps(backend, own, signal);
}

/**
 * The same where there may be no room for it: a project goes in without its
 * time-lapse, as one that is changed now, before `makeRoom` is asked for room
 * for the drawing.
 */
export async function addProjectIfRoom(
  backend: StorageBackend, contents: ProjectContents, { signal, makeRoom }: { signal?: AbortSignal; makeRoom?: MakeRoom } = {},
): Promise<{ project: ProjectMeta; lacksTimeLapse: boolean }> {
  let drawing = contents, lacksTimeLapse = false;
  if (contents.timeLapse?.records.length) {
    try {
      return { project: await addProject(backend, contents, signal), lacksTimeLapse };
    } catch (error) {
      if (!(error instanceof StorageQuotaError)) throw error;
    }
    drawing = withoutRecording({ ...contents, meta: { ...contents.meta, updatedAt: Date.now() } });
    lacksTimeLapse = true;
  }
  return { project: await withRoom(() => addProject(backend, drawing, signal), () => storedSize(drawing), makeRoom), lacksTimeLapse };
}

/**
 * For a backend that has no such step: one after the other, with everything
 * deleted again if one fails. The project gets the id and dates that the
 * backend gives.
 */
export async function addProjectInSteps(backend: StorageBackend, contents: ProjectContents, signal?: AbortSignal): Promise<ProjectMeta> {
  const { blobs } = backend, made: BlobRef[] = [];
  let project: ProjectMeta | null = null;
  try {
    // A stamp's store puts its picture itself.
    const own = forBlobStore({ ...contents, stamps: [] }), refs = [...own.blobs.keys()];
    const names = new Map<BlobRef, BlobRef>();
    signal?.throwIfAborted();
    if (blobs.putMany) {
      made.push(...await blobs.putMany(refs.map(ref => own.blobs.get(ref)!)));
    } else {
      for (const ref of refs) {
        made.push(await blobs.put(own.blobs.get(ref)!));
        signal?.throwIfAborted();
      }
    }
    refs.forEach((ref, i) => names.set(ref, made[i]));
    const { state, thumbnailRef } = mapBlobRefs(own, ref => names.get(ref)!) as ProjectContents;
    signal?.throwIfAborted();
    project = await backend.projects.create({ name: contents.meta.name, thumbnailRef });
    await backend.state.save(recordsOf({ ...own, state }, project.id, generateUUID).state);
    for (const { blobRef, createdAt } of contents.stamps) {
      signal?.throwIfAborted();
      await backend.stamps.add(project.id, contents.blobs.get(blobRef)!, createdAt);
    }
    const recording = recordingOf(contents, project.id);
    signal?.throwIfAborted();
    if (recording && !await timely(backend.timeLapses)!.write({ header: recording.header, from: null, cut: [], add: recording.rows })) {
      throw new StorageError('There is a time-lapse of a new project already');
    }
    signal?.throwIfAborted();
    return project;
  } catch (err) {
    const id = project?.id;
    const undo = [
      ...(id === undefined ? [] : [() => backend.projects.delete(id), () => backend.state.delete(id), () => backend.stamps.deleteForProject(id), async () => timely(backend.timeLapses)?.delete(id)]),
      ...(made.length ? [() => blobs.deleteMany(made)] : []),
    ];
    for (const step of undo) await step().catch(error => console.error('Could not take back part of a project:', error));
    throw err;
  }
}

/** The same without the blobs that nothing in it names any more. */
export function withoutUnnamed(contents: ProjectContents): ProjectContents {
  const named = new Set<BlobRef>();
  mapBlobRefs(contents, ref => named.add(ref));
  return { ...contents, blobs: new Map([...contents.blobs].filter(([ref]) => named.has(ref))) };
}
