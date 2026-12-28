// src/storage/types.ts
import type { LayerProps, StackPlace, ToolType } from '../types.js';
import type { Adjustment } from '../engine/adjustments.js';
import type { DocumentTransform } from '../utils/document-transform.js';
import type { GuideChange } from '../utils/document-guides.js';
import type { SymmetryChange } from '../utils/document-symmetry.js';
import type { TipMask } from '../engine/tip-mask.js';
import type { PixelRect } from '../utils/image-diff.js';
import type { ProjectContents } from '../utils/project-contents.js';
import type { PressureCurveName, BrushDescriptor, TipDescriptor, InkDescriptor, BrushDynamics, BrushJitter, BrushScatter, BrushColorDynamics, BrushFade, BrushTexture } from '../engine/types.js';

// ---------------------------------------------------------------------------
// BlobRef — branded string, opaque to consumers
// ---------------------------------------------------------------------------

export type BlobRef = string & { readonly __brand: unique symbol };

export function createBlobRef(value: string): BlobRef {
  return value as BlobRef;
}

// ---------------------------------------------------------------------------
// Shared types
// ---------------------------------------------------------------------------

export interface ToolSettings {
  activeTool: ToolType;
  strokeColor: string;
  fillColor: string;
  useFill: boolean;
  brushSize: number;
  stampSize?: number;
  /** A SmudgeSettings, read through normalizeSmudge; absent in settings stored before there was that tool: the defaults. */
  smudge?: unknown;
  /** Likewise a LiquifySettings, read through normalizeLiquify. */
  liquify?: unknown;
  /** Likewise a GradientSettings, read through normalizeGradient. */
  gradient?: unknown;
  fillTolerance?: number;
  /** A SelectOptions, read through normalizeSelectOptions; absent in settings stored before the select tool had shapes: the defaults. */
  selectOptions?: unknown;
  opacity?: number;
  flow?: number;
  hardness?: number;
  spacing?: number;
  pressureSize?: boolean;
  pressureOpacity?: boolean;
  pressureCurve?: PressureCurveName;
  tip?: TipDescriptor;
  ink?: InkDescriptor;
  dynamics?: Partial<BrushDynamics>;
  jitter?: Partial<BrushJitter>;
  scatter?: Partial<BrushScatter>;
  color?: Partial<BrushColorDynamics>;
  /** Absent in settings stored before fades existed: off. */
  fade?: Partial<BrushFade>;
  /** Absent in settings stored before textures existed: none. */
  texture?: Partial<BrushTexture>;
  /** The brush's blend mode; absent in settings stored before it existed: 'normal'. */
  blendMode?: string;
  /** Absent in settings stored before the airbrush existed: off. */
  airbrush?: boolean;
  airbrushRate?: number;
  activePreset?: string;
  isPresetModified?: boolean;
  cropAspectRatio?: string;
  fontFamily?: string;
  fontSize?: number;
  fontBold?: boolean;
  fontItalic?: boolean;
  eyedropperSampleAll?: boolean;
  stabilizer?: number;
  /** A SymmetrySettings, read through normalizeSymmetry; absent in settings stored before symmetry existed: off. */
  symmetry?: unknown;
  /** A GuideSettings, read through normalizeGuides; absent in settings stored before there were any: off. */
  guides?: unknown;
  childMode?: boolean;
}

// ---------------------------------------------------------------------------
// Serialized types (use BlobRef, not Blob)
// ---------------------------------------------------------------------------

export interface SerializedImageData {
  width: number;
  height: number;
  blobRef: BlobRef;
}

/** What records of a layer say of it besides its pixels and its mask. */
export interface SerializedLayerMeta {
  id: string;
  name: string;
  visible: boolean;
  opacity: number;
  blendMode?: string;
  /** Only of layers with pixels. Absent in layers stored before alpha lock existed: unlocked. */
  alphaLocked?: boolean;
  /** What it is if it has no pixels; absent for one that has. This and what follows is there only where it says something. */
  kind?: 'group' | 'adjustment';
  /** The group it is in. */
  parent?: string;
  /** Clipped to the layer below it. */
  clipped?: boolean;
  /** A group folded in the layers list. */
  closed?: boolean;
  /** Of an adjustment layer: a type this build may not know, and its settings as they were stored. */
  adjustment?: Adjustment;
}

/** What records of a layer's mask say of it besides the coverage. */
export interface SerializedLayerMaskMeta {
  /** What holds beyond the document. */
  outside: 0 | 255;
  enabled: boolean;
  /** Moves with its layer. */
  linked: boolean;
}

/** A layer's mask as history holds it, in one piece. */
export type SerializedWholeMask = SerializedLayerMaskMeta & { mask: SerializedMask };

/** A layer's mask before a step and after it; null for none. */
export type SerializedMaskChange = {
  before: SerializedWholeMask | null;
  after: SerializedWholeMask | null;
};

/** A layer as history holds it. */
export interface SerializedLayerSnapshot extends SerializedLayerMeta {
  /** There for a layer with pixels, and only for one. */
  imageData?: SerializedImageData;
  mask?: SerializedWholeMask;
}

/** A copy of the layer `copyOf`, which holds no pixels: redone, that one is copied again. */
export interface SerializedLayerCopy {
  id: string;
  name: string;
  copyOf: string;
}

/** A selection, or a layer's mask or a block of it (`utils/mask-codec.ts`): either `rect`, when it is just that rectangle of whole pixels, or the blob `blobRef`. */
export interface SerializedMask {
  /** The same in every record that holds this very mask, so that loading makes it one object again. */
  id: string;
  /** The document's size, or the block's. */
  width: number;
  height: number;
  /** What it takes in memory once decoded. */
  bytes: number;
  rect?: PixelRect;
  blobRef?: BlobRef;
}

export interface SerializedSelectionChange {
  before: SerializedMask | null;
  after: SerializedMask | null;
}

export type SerializedPatchStep = {
  type: 'patch'; layerId: string; parts?: { x: number; y: number; before: SerializedImageData; after: SerializedImageData }[]; x: number; y: number; before: SerializedImageData; after: SerializedImageData;
  /** The pixels are the layer's mask's, in grey. */
  onMask?: true;
  mask?: SerializedMaskChange;
};

export type SerializedMaskStep = { type: 'mask'; layerId: string } & SerializedMaskChange;

export type SerializedHistoryEntry = (
  | { type: 'draw'; layerId: string; before: SerializedImageData; after: SerializedImageData }
  | SerializedPatchStep
  | { type: 'add-layer'; layer: SerializedLayerSnapshot; index: number; active?: string }
  | { type: 'delete-layer'; layer: SerializedLayerSnapshot; index: number }
  | { type: 'reorder'; fromIndex: number; toIndex: number }
  | { type: 'visibility'; layerId: string; before: boolean; after: boolean }
  | { type: 'opacity'; layerId: string; before: number; after: number }
  | { type: 'rename'; layerId: string; before: string; after: string }
  | {
      type: 'crop';
      beforeLayers: SerializedLayerSnapshot[];
      afterLayers: SerializedLayerSnapshot[];
      beforeWidth: number;
      beforeHeight: number;
      afterWidth: number;
      afterHeight: number;
      change?: DocumentTransform;
      keepView?: boolean;
      symmetry?: SymmetryChange;
      guides?: GuideChange;
    }
  | {
      type: 'merge';
      /** With orders present, snapshots contain only the replaced layers. */
      beforeOrder?: string[];
      afterOrder?: string[];
      beforeLayers: SerializedLayerSnapshot[];
      afterLayers: SerializedLayerSnapshot[];
      previousActiveLayerId: string;
      afterActiveLayerId: string;
    }
  | { type: 'blend-mode'; layerId: string; before: string; after: string }
  | { type: 'alpha-lock'; layerId: string; before: boolean; after: boolean }
  | SerializedMaskStep
  | {
      type: 'move'; dx: number; dy: number;
      layers: { layerId: string; strips: { x: number; y: number; image: SerializedImageData }[] }[];
      masks: ({ layerId: string } & SerializedMaskChange)[];
    }
  | { type: 'several'; steps: (SerializedPatchStep | SerializedMaskStep)[] }
  | { type: 'props'; layerId: string; before: LayerProps; after: LayerProps }
  | {
      type: 'stack';
      beforeOrder: StackPlace[];
      afterOrder: StackPlace[];
      removed: SerializedLayerSnapshot[];
      added: (SerializedLayerSnapshot | SerializedLayerCopy)[];
      previousActiveLayerId: string;
      afterActiveLayerId: string;
    }
  | { type: 'transform'; layerId: string; before: SerializedImageData; after: SerializedImageData }
  | { type: 'selection'; selection: SerializedSelectionChange }
) & {
  /** Absent in entries stored before selections existed, and with a backend that drops it. */
  selection?: SerializedSelectionChange;
};

/**
 * A layer's mask as the project's state holds it: in blocks of 1024 pixels a
 * side, row by row, null for one that is `outside` all over, so that a save
 * after a stroke on a large one writes only the blocks it touched.
 */
export interface SerializedLayerMask extends SerializedLayerMaskMeta {
  /** The document's size. */
  width: number;
  height: number;
  blocks: (SerializedMask | null)[];
}

export interface SerializedLayer extends SerializedLayerMeta {
  /** There for a layer with pixels, and only for one. */
  imageBlobRef?: BlobRef;
  /** Ordered pixel replacements over the base image. Older projects have only the base. */
  patches?: (SerializedImageData & { x: number; y: number })[];
  pixelHash?: string;
  mask?: SerializedLayerMask;
}

/** The blobs a stored project's state points at: its layers', their masks' and its selection's. */
export function stateBlobRefs(state: Pick<ProjectStateRecord, 'layers' | 'selection'>): BlobRef[] {
  const refs: BlobRef[] = [];
  for (const layer of state.layers) {
    if (typeof layer.imageBlobRef === 'string') refs.push(layer.imageBlobRef);
    for (const parts of [layer.patches, layer.mask?.blocks]) {
      if (Array.isArray(parts)) for (const part of parts) if (typeof part?.blobRef === 'string') refs.push(part.blobRef);
    }
  }
  if (typeof state.selection?.blobRef === 'string') refs.push(state.selection.blobRef);
  return refs;
}

export interface ProjectMeta {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  thumbnailRef: BlobRef | null;
}

export interface ProjectStateRecord {
  projectId: string;
  toolSettings: ToolSettings;
  canvasWidth: number;
  canvasHeight: number;
  layers: SerializedLayer[];
  activeLayerId: string;
  /** In Child Mode, the layer to go back to on leaving it, where a child paints on another. */
  activeBeforeChild?: string;
  /** In Child Mode, symmetry as it was set up before that (a SymmetrySettings, read through normalizeSymmetry): it comes back as Child Mode ends. */
  symmetryBeforeChild?: unknown;
  /** What is selected; absent when nothing is, and in projects stored before selections existed. */
  selection?: SerializedMask;
  layersPanelOpen: boolean;
  historyIndex: number;
  /** Ordered entry keys for this saved drawing. Legacy entries use their numeric record index. */
  historyKeys?: (string | number)[];
  zoom?: number;
  panX?: number;
  panY?: number;
  /** Only while the page is turned or mirrored; `zoom`, `panX` and `panY` are then an upright view, for builds without it. */
  viewTurn?: StoredViewTurn;
  /** Display size the viewport was saved at, used to detect a different screen on load. */
  viewportWidth?: number;
  viewportHeight?: number;
}

/** How the page lies in the view, and where its origin is then. */
export interface StoredViewTurn {
  /** Degrees clockwise. */
  angle: number;
  mirrored: boolean;
  panX: number;
  panY: number;
}

export interface ProjectHistoryRecord {
  id?: number;
  /** Stable across saves of a retained entry, even when a rewrite could reuse its index. */
  entryKey?: string;
  projectId: string;
  index: number;
  entry: SerializedHistoryEntry;
}

export interface StampEntry {
  id: string;
  projectId: string;
  blobRef: BlobRef;
  createdAt: number;
}

// ---------------------------------------------------------------------------
// Store interfaces
// ---------------------------------------------------------------------------

export interface BlobStore {
  /** Optional ordered batches. A failed putMany must leave no new blobs. */
  putMany?(data: (Blob | ArrayBuffer)[]): Promise<BlobRef[]>;
  getMany?(refs: BlobRef[]): Promise<Blob[]>;
  put(data: Blob | ArrayBuffer): Promise<BlobRef>;
  get(ref: BlobRef): Promise<Blob>;
  delete(ref: BlobRef): Promise<void>;
  deleteMany(refs: BlobRef[]): Promise<void>;
  gc?(activeRefs: Set<BlobRef>): Promise<number>;
}

export interface ProjectStore {
  list(opts?: { orderBy?: 'updatedAt' | 'createdAt'; direction?: 'asc' | 'desc' }): Promise<ProjectMeta[]>;
  get(id: string): Promise<ProjectMeta | null>;
  create(meta: Omit<ProjectMeta, 'id' | 'createdAt' | 'updatedAt'> & { thumbnailRef?: BlobRef | null }): Promise<ProjectMeta>;
  update(id: string, changes: Partial<Pick<ProjectMeta, 'name' | 'thumbnailRef'>>): Promise<ProjectMeta>;
  delete(id: string): Promise<void>;
}

export interface ProjectStateStore {
  get(projectId: string): Promise<ProjectStateRecord | null>;
  save(record: ProjectStateRecord): Promise<void>;
  delete(projectId: string): Promise<void>;
}

export interface ProjectHistoryStore {
  /** Returns entries sorted by index ascending. */
  getEntries(projectId: string): Promise<ProjectHistoryRecord[]>;
  putEntries(projectId: string, entries: ProjectHistoryRecord[]): Promise<void>;
  replaceAll(projectId: string, entries: ProjectHistoryRecord[]): Promise<void>;
  /**
   * In one transaction, delete the entries whose `index` is in `removeIndices`
   * and then add `entries`. In a store of our own one of these may have the
   * `index` of one that goes, and takes its place. Optional: without it, every
   * history save is a replaceAll.
   */
  updateEntries?(projectId: string, removeIndices: number[], entries: ProjectHistoryRecord[]): Promise<void>;
  deleteForProject(projectId: string): Promise<void>;
}

export interface StampStore {
  list(projectId: string): Promise<StampEntry[]>;
  /** `createdAt` defaults to now; given, it keeps a copied stamp's place in the recent order. */
  add(projectId: string, data: Blob | ArrayBuffer, createdAt?: number): Promise<StampEntry>;
  delete(id: string): Promise<void>;
  deleteForProject(projectId: string): Promise<void>;
}

/**
 * A sampled brush tip in the user's library, without its mask (see
 * `BrushLibraryStore.getMask`): enough to list it. The library is the user's
 * own, shared by every project.
 */
export interface BrushTipMeta {
  id: string;
  name: string;
  /** The mask's size in pixels. */
  width: number;
  height: number;
  /** The spacing (share of the dab size) the tip is laid with by default. */
  spacing: number;
  createdAt: number;
  /** A small copy of the mask, for lists. */
  thumb: TipMask;
  /** The import it came from (a file's name); absent for a tip the user made. */
  group?: string;
}

/** A brush the user defined or imported: a full descriptor under a name, listed under "Custom". */
export interface UserBrushPreset {
  id: string;
  name: string;
  /** Stored as the descriptor was; read it through `normalizeBrushDescriptor`. */
  descriptor: BrushDescriptor;
  /** The sampled tip the descriptor uses, if any: deleting that tip deletes this preset. */
  tipId?: string;
  createdAt: number;
  /** The import it came from (a file's name), listed under that heading; absent for a brush the user made ("Custom"). */
  group?: string;
}

/** A texture pattern tile kept for brushes that use it (an imported one): 8-bit heights, row by row. */
export interface StoredPattern {
  id: string;
  name: string;
  width: number;
  height: number;
  createdAt: number;
  data: Uint8Array;
}

/**
 * The user's custom brushes: sampled tips with their masks, and presets built
 * on them. Not tied to a project. Optional on a backend; without it the editor
 * has no custom brushes.
 */
export interface BrushLibraryStore {
  list(): Promise<{ tips: BrushTipMeta[]; presets: UserBrushPreset[] }>;
  /** A tip's mask, or null when there is none (or it is unreadable). */
  getMask(id: string): Promise<TipMask | null>;
  /**
   * Adds or replaces tips (with their masks) and presets in one step: all or
   * none are stored. Importing many brushes at once is a single call.
   */
  putBatch(batch: { tips?: { meta: BrushTipMeta; mask: TipMask }[]; presets?: UserBrushPreset[]; patterns?: StoredPattern[] }): Promise<void>;
  /** Every stored pattern, with its pixels (they are few and small enough to register at startup). */
  listPatterns(): Promise<StoredPattern[]>;
  /**
   * Deletes presets and tips (with their masks) by id, and then the `unusedPatterns` that no
   * stored preset names, all in one step (so a brush another tab stored meanwhile keeps its
   * pattern). Ids that aren't stored are ignored. Resolves to the patterns deleted.
   */
  deleteMany(batch: { presets?: string[]; tips?: string[]; unusedPatterns?: string[] }): Promise<{ patterns: string[] }>;
  /** Deletes a preset, and its tip when no other preset uses it. */
  deletePreset(id: string): Promise<void>;
  /** Deletes a tip, its mask, and every preset that uses it. */
  deleteTip(id: string): Promise<void>;
}

// ---------------------------------------------------------------------------
// Time-lapse: how a drawing came about (`docs/plans/2026-12-25-time-lapse-plan.md`)
// ---------------------------------------------------------------------------

/**
 * One frame, or several end to end, as `packFrame` (`time-lapse/frame.ts`)
 * writes them. The app writes a buffer for each; what comes from a file is a
 * blob with all of a record's but the first.
 */
export type TimeLapseRow = ArrayBuffer | Blob;

/** A stretch of a recording that can be played by itself: a whole picture (frame 0) and what changed after it, frame by frame. */
export interface RecordHead {
  n: number;
  /** The size of its pictures: the page's, or what that is reduced to. */
  w: number;
  h: number;
  /**
   * 'start': its first picture is the page captured whole, into which what was
   * before, if anything, dissolves; 'on': it is the last of the record before,
   * to the bit where both are 'full', else only as near as half the size is;
   * 'page': it is a page of another size, which cuts in.
   */
  begins: 'start' | 'on' | 'page';
  /** With the first picture. */
  frames: number;
  bytes: number;
  /** What the frames after the first picture take, as drawn. */
  ms: number;
  /** 'half': pictures of half the size it was recorded in; 'picture': only its first is left. */
  detail: 'full' | 'half' | 'picture';
}

/** Where in a recording a step of the drawing's history stands. */
export interface StepMark {
  /** Its name (`stepName` in `time-lapse/history-place.ts`). */
  step: string;
  /** The record. */
  n: number;
  /** The first frame that has anything of it; one past the last if none has, as nothing of it shows. */
  first: number;
  /** The picture after this frame is the drawing with this step on top; absent if that is in the middle of a frame. */
  last?: number;
}

export interface TimeLapseHeader {
  projectId: string;
  version: 1;
  /** Another one after each write. */
  revision: number;
  /** What all rows take. */
  bytes: number;
  /** The drawing's own switch; without one the setting for new drawings holds. */
  on?: boolean;
  records: RecordHead[];
  /** An unbroken run of history, oldest first. */
  steps: StepMark[];
}

/** All that storage has of a recording. */
export interface WholeRecording {
  header: TimeLapseHeader;
  /** Each begins with `frame` of its record. */
  rows: { n: number; frame: number; data: TimeLapseRow }[];
}

/** The frames of record `n` from `frame` on; from 0 all of the record. */
export interface FramePlace {
  n: number;
  frame: number;
}

/**
 * Recordings, by project. **A record holds what its rows hold**, which can be
 * less than its head says: whoever reads one counts the frames it finds.
 */
export interface TimeLapseStore {
  header(projectId: string): Promise<TimeLapseHeader | null>;
  headers(): Promise<TimeLapseHeader[]>;
  /** A record as it is now, its head and its rows in order, read in one step. */
  record(projectId: string, n: number): Promise<{ head: RecordHead; rows: TimeLapseRow[] } | null>;
  /**
   * Takes what `cut` names away, puts the rows of `add`, each beginning with
   * `frame` of its record, and the header: all of it in one step, or, where
   * storage is too full for that, what makes room first and then all of it.
   * False, and nothing is written, if the stored header hasn't the revision
   * `from` (null: there is none); `header` has to have another.
   */
  write(change: { header: TimeLapseHeader; from: number | null; cut: FramePlace[]; add: { n: number; frame: number; data: TimeLapseRow }[] }): Promise<boolean>;
  delete(projectId: string): Promise<void>;
}

// ---------------------------------------------------------------------------
// Palettes
// ---------------------------------------------------------------------------

export interface PaletteColour {
  /** # and six digits. */
  hex: string;
  /** What a file that it came in calls it. */
  name?: string;
}

/** A named list of colours of the person's own, for all projects. */
export interface Palette {
  id: string;
  name: string;
  colours: readonly PaletteColour[];
  /** When it was changed last. */
  changed: number;
}

/** The person's palettes. What it gives is read through `normalizePalette`. */
export interface PaletteStore {
  list(): Promise<Palette[]>;
  /** Adds palettes, in place of those with their ids if there are any: all of them or none. Rejects with a `StorageQuotaError` where there is no room. */
  put(palettes: readonly Palette[]): Promise<void>;
  /** Ids that aren't stored are ignored. */
  delete(ids: readonly string[]): Promise<void>;
}

// ---------------------------------------------------------------------------
// Root interface
// ---------------------------------------------------------------------------

export interface StorageBackend {
  readonly projects: ProjectStore;
  readonly state: ProjectStateStore;
  readonly history: ProjectHistoryStore;
  readonly stamps: StampStore;
  readonly blobs: BlobStore;
  /** The user's custom brushes (sampled tips and presets); absent on a backend that keeps none. */
  readonly brushes?: BrushLibraryStore;
  /** How drawings came about; absent on a backend that keeps no recordings: then none are made. */
  readonly timeLapses?: TimeLapseStore;
  /** The person's palettes; on a backend without them they last for as long as the editor does. */
  readonly palettes?: PaletteStore;
  init(): Promise<void>;
  dispose(): Promise<void>;
  /**
   * Optional: stores `contents` as a new project, its brush aside, in one
   * step: whole, or if anything fails or `signal` is aborted before the end,
   * not at all. The names of its blobs are new and stay as they are. It keeps
   * the id it has, if no project here has that, and its dates. Its recording,
   * which it only has if there are `timeLapses`, goes in there, not among the
   * `blobs` (`recordsOf` has all of it as it is stored). Without this, the app
   * does it in several steps (`addProjectInSteps`).
   */
  addProject?(contents: ProjectContents, signal?: AbortSignal): Promise<ProjectMeta>;
  /**
   * Optional: runs writes that belong together (a project's state and its
   * history) so that the backend doesn't close storage between them (for
   * another window's upgrade, say); it waits for them to settle first, and
   * refuses to start new ones once closing.
   */
  writeTogether?<T>(fn: () => Promise<T>): Promise<T>;
}

export interface ProjectServiceOptions {
  maxStampsPerProject?: number;
}
