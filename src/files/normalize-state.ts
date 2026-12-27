// A project's parts as a file has them, built anew field by field: nothing
// that is made of them later meets a value that the app itself couldn't have
// stored. A file's manifest has a checksum, so what doesn't fit together in
// one was made that way; what is only odd becomes what it is likest.

import { MAX_SPACING, MAX_TIP_ID_LENGTH, MIN_SPACING, normalizeBrushDescriptor } from '../engine/brush-presets.js';
import { DEFAULT_TIP_SPACING } from '../engine/brush-library.js';
import { MAX_PATTERN_SIDE, isCustomPatternId } from '../engine/brush-texture.js';
import { MASK_TILE_BYTES, tilesAlong } from '../engine/mask.js';
import { normalizeSymmetry } from '../engine/symmetry.js';
import { MAX_TIP_SIZE } from '../engine/tip-mask.js';
import { BLEND_MODE_LABELS, type BrushDescriptor } from '../engine/types.js';
import type { RecordHead, UserBrushPreset } from '../storage/types.js';
import { LONG_SIDE } from '../time-lapse/picture-codec.js';
import type { PixelRect } from '../utils/image-diff.js';
import { MAX_DOCUMENT_SIDE } from '../utils/document-transform.js';
import { MAX_LAYER_PATCHES } from '../utils/layer-patches.js';
import { MAX_NAME_LENGTH, MAX_STAMPS, type ProjectContents, type ProjectParts } from '../utils/project-contents.js';
import { maskBlocks } from '../utils/storage-serialization.js';
import { MAX_PAN, viewTurnOf } from '../utils/stored-view.js';
import { toolSettingsRecord, toolsFromRecord } from '../utils/tool-settings-record.js';
import { generateUUID } from '../utils/uuid.js';
import { DAMAGED, FileProblem } from './file-problem.js';

export const MAX_LAYERS = 1000;
/** Longest id of a project, a layer or a preset. */
const MAX_ID_LENGTH = 64;
/** What a layer or an adjustment may hold, as text, that this build knows nothing of. */
const MAX_UNKNOWN_LENGTH = 1 << 20;

type Given = Record<string, unknown>;
/** Names of blobs are places in the file's list of them here. */
type StateInFile = ProjectParts<number>['state'];
type LayerInFile = StateInFile['layers'][number];
type LayerMaskInFile = NonNullable<LayerInFile['mask']>;
type MaskInFile = NonNullable<StateInFile['selection']>;

/** What the parts of a file are read with. */
export interface FileFacts {
  /** How many blobs it has. */
  blobs: number;
  /** When it was saved, for what has no date that can be one. */
  saved: number;
  now: number;
}

const damaged = (): never => { throw new FileProblem(DAMAGED); };
const isObject = (value: unknown): value is Given => typeof value === 'object' && value !== null && !Array.isArray(value);
const objectOf = (value: unknown): Given => (isObject(value) ? value : damaged());
const isInteger = (value: unknown, min: number, max: number): value is number => Number.isInteger(value) && (value as number) >= min && (value as number) <= max;
const side = (value: unknown): number => (isInteger(value, 1, MAX_DOCUMENT_SIDE) ? value : damaged());
const isIn = (value: unknown, min: number, max: number): value is number => typeof value === 'number' && value >= min && value <= max;
const isOn = (value: unknown, otherwise: boolean): boolean => (typeof value === 'boolean' ? value : otherwise);

/** A name as a file keeps it, cut between two letters. */
export function nameOf(value: unknown, otherwise: string): string {
  if (typeof value !== 'string') return otherwise;
  return value.length <= MAX_NAME_LENGTH ? value : value.slice(0, MAX_NAME_LENGTH).replace(/[\ud800-\udbff]$/, '');
}

const isId = (value: unknown, max = MAX_ID_LENGTH): value is string => typeof value === 'string' && value.length > 0 && value.length <= max;

/** A date that has been, as storage and lists have to be able to go by it. */
export function dateOf(value: unknown, { saved, now }: FileFacts): number {
  return isInteger(value, 0, now) ? value : saved;
}

function blobOf(value: unknown, { blobs }: FileFacts): number {
  return isInteger(value, 0, blobs - 1) ? value : damaged();
}

/** What of a record isn't `known`, as long as it isn't too much to carry along. */
function unknownOf(record: Given, known: ReadonlySet<string>): Given {
  const others = Object.entries(record).filter(([key]) => !known.has(key) && key !== '__proto__');
  return others.length && JSON.stringify(others).length <= MAX_UNKNOWN_LENGTH ? Object.fromEntries(others) : {};
}

function rectWithin(value: unknown, width: number, height: number): PixelRect {
  const { x, y, w, h } = objectOf(value);
  return isInteger(x, 0, width - 1) && isInteger(y, 0, height - 1) && isInteger(w, 1, width - x) && isInteger(h, 1, height - y) ? { x, y, w, h } : damaged();
}

/** A mask of exactly this size. */
function maskOf(value: unknown, width: number, height: number, facts: FileFacts): MaskInFile {
  const given = objectOf(value);
  if (given.width !== width || given.height !== height) damaged();
  const most = tilesAlong(width) * tilesAlong(height) * MASK_TILE_BYTES;
  return {
    id: isId(given.id) ? given.id : generateUUID(), width, height, bytes: isInteger(given.bytes, 0, most) ? given.bytes : most,
    ...(given.rect === undefined ? { blobRef: blobOf(given.blobRef, facts) } : { rect: rectWithin(given.rect, width, height) }),
  };
}

function layerMaskOf(value: unknown, width: number, height: number, facts: FileFacts): LayerMaskInFile {
  const given = objectOf(value), places = maskBlocks(width, height), { blocks } = given;
  if (given.width !== width || given.height !== height || !Array.isArray(blocks) || blocks.length !== places.length) return damaged();
  return {
    outside: given.outside === 0 ? 0 : 255, enabled: isOn(given.enabled, true), linked: isOn(given.linked, true), width, height,
    blocks: blocks.map((block: unknown, i) => (block === null ? null : maskOf(block, places[i].w, places[i].h, facts))),
  };
}

const ADJUSTMENT_FIELDS = new Set(['type', 'settings']);

/** One that this build doesn't know is kept for one that does, as its settings are, which are read through its kind. */
function adjustmentOf(value: unknown): NonNullable<LayerInFile['adjustment']> {
  const given = isObject(value) ? value : {};
  const settings = isObject(given.settings) && JSON.stringify(given.settings).length <= MAX_UNKNOWN_LENGTH ? given.settings : {};
  return { ...unknownOf(given, ADJUSTMENT_FIELDS), type: isId(given.type) ? given.type : '', settings };
}

const LAYER_FIELDS = new Set([
  'id', 'name', 'visible', 'opacity', 'blendMode', 'alphaLocked', 'kind', 'parent', 'clipped', 'closed', 'adjustment',
  'imageBlobRef', 'patches', 'pixelHash', 'mask',
] satisfies (keyof LayerInFile)[]) as ReadonlySet<string>;

function patchOf(value: unknown, width: number, height: number, facts: FileFacts): NonNullable<LayerInFile['patches']>[number] {
  const given = objectOf(value);
  const { x, y, w, h } = rectWithin({ x: given.x, y: given.y, w: given.width, h: given.height }, width, height);
  return { x, y, width: w, height: h, blobRef: blobOf(given.blobRef, facts) };
}

/** What a layer is, by the ids it is given and those it names. */
function layerOf(given: Given, i: number, id: string, parent: string | undefined, width: number, height: number, facts: FileFacts): LayerInFile {
  const { kind, blendMode, mask, patches, pixelHash } = given;
  const isGroup = kind === 'group', isAdjustment = kind === 'adjustment';
  const mode = typeof blendMode === 'string' && (Object.hasOwn(BLEND_MODE_LABELS, blendMode) || (isGroup && blendMode === 'pass-through'));
  if (patches !== undefined && !(Array.isArray(patches) && patches.length <= MAX_LAYER_PATCHES)) damaged();
  return {
    ...unknownOf(given, LAYER_FIELDS),
    id, name: nameOf(given.name, `Layer ${i + 1}`), visible: isOn(given.visible, true),
    opacity: isIn(given.opacity, 0, 1) ? given.opacity : 1, blendMode: mode ? blendMode : isGroup ? 'pass-through' : 'normal',
    ...(parent === undefined ? {} : { parent }),
    ...(given.clipped === true ? { clipped: true } : {}),
    ...(isGroup ? { kind, ...(given.closed === true ? { closed: true } : {}) }
      : isAdjustment ? { kind, adjustment: adjustmentOf(given.adjustment) }
      : {
        alphaLocked: given.alphaLocked === true, imageBlobRef: blobOf(given.imageBlobRef, facts),
        ...(patches === undefined ? {} : { patches: (patches as unknown[]).map(patch => patchOf(patch, width, height, facts)) }),
        ...(isId(pixelHash, 128) ? { pixelHash } : {}),
      }),
    ...(mask === undefined ? {} : { mask: layerMaskOf(mask, width, height, facts) }),
  };
}

/** The view, whole or not at all: with a part of it nothing could be shown. (But for how the page lies in it: without that it is upright.) */
function viewOf({ zoom, panX, panY, viewTurn, viewportWidth, viewportHeight }: Given): Pick<StateInFile, 'zoom' | 'panX' | 'panY' | 'viewTurn' | 'viewportWidth' | 'viewportHeight'> {
  if (!(isIn(zoom, 1e-6, 1e3) && isIn(panX, -MAX_PAN, MAX_PAN) && isIn(panY, -MAX_PAN, MAX_PAN))) return {};
  const turn = viewTurnOf(viewTurn);
  return {
    zoom, panX, panY,
    ...(turn ? { viewTurn: turn } : {}),
    ...(isIn(viewportWidth, 0, MAX_PAN) && isIn(viewportHeight, 0, MAX_PAN) ? { viewportWidth, viewportHeight } : {}),
  };
}

/** The state of a project; a `FileProblem` where it can't be one. */
export function normalizeState(value: unknown, facts: FileFacts): StateInFile {
  const given = objectOf(value), width = side(given.canvasWidth), height = side(given.canvasHeight);
  if (!Array.isArray(given.layers) || given.layers.length > MAX_LAYERS) return damaged();
  const records = given.layers.map(objectOf);
  // By what the file calls them, whatever that is; the first of a name has it.
  const ids = new Map<unknown, string>(), taken = new Set<string>();
  const own = records.map(({ id: called }) => {
    const id = isId(called) && !taken.has(called) ? called : generateUUID();
    taken.add(id);
    if (!ids.has(called)) ids.set(called, id);
    return id;
  });
  const layers = records.map((record, i) => layerOf(record, i, own[i], ids.get(record.parent), width, height, facts));
  const first = layers.find(layer => layer.imageBlobRef !== undefined) ?? damaged();
  const { selection } = given, activeBeforeChild = ids.get(given.activeBeforeChild);
  return {
    toolSettings: toolSettingsRecord(toolsFromRecord(given.toolSettings, width, height)) as StateInFile['toolSettings'],
    canvasWidth: width, canvasHeight: height, layers,
    activeLayerId: ids.get(given.activeLayerId) ?? first.id,
    ...(activeBeforeChild === undefined ? {} : { activeBeforeChild }),
    ...(isObject(given.symmetryBeforeChild) ? { symmetryBeforeChild: normalizeSymmetry(given.symmetryBeforeChild, width, height) } : {}),
    // As a load has it, one that isn't of the page's size is none.
    ...(isObject(selection) && selection.width === width && selection.height === height ? { selection: maskOf(selection, width, height, facts) } : {}),
    layersPanelOpen: isOn(given.layersPanelOpen, true),
    ...viewOf(given),
  };
}

export function normalizeMeta(given: Given, facts: FileFacts): ProjectContents['meta'] & { createdAt: number; updatedAt: number } {
  return {
    ...(isId(given.id) ? { id: given.id } : {}), name: nameOf(given.name, 'Untitled'),
    createdAt: dateOf(given.createdAt, facts), updatedAt: dateOf(given.updatedAt, facts),
  };
}

export function normalizeStamps(value: unknown, facts: FileFacts): ProjectParts<number>['stamps'] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_STAMPS) return damaged();
  return value.map(objectOf).map(stamp => ({ blobRef: blobOf(stamp.blob, facts), createdAt: dateOf(stamp.createdAt, facts) }));
}

export const normalizeThumbnail = (value: unknown, facts: FileFacts): number | null => (value === null || value === undefined ? null : blobOf(value, facts));

/** How many records of a recording a file has at the most: the app begins one for each page of another size, and after a few hundred frames. */
export const MAX_RECORDS = 4096;
const BEGINNINGS: ReadonlySet<unknown> = new Set<RecordHead['begins']>(['start', 'on', 'page']), DETAILS: ReadonlySet<unknown> = new Set<RecordHead['detail']>(['full', 'half', 'picture']);

type RecordingInFile = NonNullable<ProjectParts<number>['timeLapse']>;

/** The records of a recording; null if anything in them makes no sense, as one that was changed by hand isn't worth more. What is in their blobs only shows as they are stored, and played. */
function recordsIn(value: unknown, facts: FileFacts): RecordingInFile['records'] | null {
  if (!Array.isArray(value) || value.length > MAX_RECORDS) return null;
  const records: RecordingInFile['records'] = [], blobs = new Set<number>();
  let last = 0;
  for (const record of value) {
    const { n, w, h, begins, frames, bytes, ms, detail, blob } = isObject(record) ? record : {} as Given;
    if (!isInteger(n, last + 1, 2 ** 31) || !isInteger(w, 1, LONG_SIDE) || !isInteger(h, 1, LONG_SIDE) || !BEGINNINGS.has(begins) || !DETAILS.has(detail)
      || !isInteger(frames, 1, 2 ** 31) || !isInteger(bytes, 0, Number.MAX_SAFE_INTEGER) || !isIn(ms, 0, Number.MAX_SAFE_INTEGER)
      || !isInteger(blob, 0, facts.blobs - 1) || blobs.has(blob)) return null;
    records.push({ n, w, h, begins, frames, bytes, ms, detail, blobRef: blob } as RecordingInFile['records'][number]);
    blobs.add(blob);
    last = n;
  }
  return records;
}

/** How a drawing came about, where a file has that. Nothing that is wrong with it costs the drawing. */
export function normalizeTimeLapse(value: unknown, facts: FileFacts): RecordingInFile | null {
  if (value === undefined || value === null) return null;
  const given = isObject(value) ? value : {}, own = { version: 1 as const, ...(given.on === false ? { on: false as const } : {}) };
  const records = given.version === 1 ? recordsIn(given.records, facts) : null;
  return records ? { ...own, records } : { ...own, records: [], isDamaged: true };
}

/** Coverage or heights of a tip or a pattern; null where they are larger than those of any import. */
function greyOf(value: unknown, most: number, facts: FileFacts): MaskInFile | null {
  if (!isObject(value) || !isInteger(value.width, 1, most) || !isInteger(value.height, 1, most)) return null;
  return maskOf(value, value.width, value.height, facts);
}

type BrushesInFile = ProjectParts<number>['brushes'];

/** How many of each kind of record a file may have for the library, which is there for good: presets as many as tips. */
const MOST_BRUSHES = { project: { tips: 1, patterns: 1 }, backup: { tips: 10_000, patterns: 2000 } };

/**
 * The brushes of a file: the one that a project was saved with, which is at
 * most one tip, one pattern and one preset of the two, or the whole library of
 * a backup. What the library couldn't hold, or is one too many, is left out,
 * as is a preset without the tip or the pattern it needs, since it would be
 * another brush under that one's name. Their names are those of `leftOut`.
 */
export function normalizeBrushes(value: unknown, of: 'project' | 'backup', facts: FileFacts): { brushes: BrushesInFile; leftOut: string[] } {
  const given = value === undefined ? {} : objectOf(value), leftOut = new Set<string>(), most = MOST_BRUSHES[of];
  const listOf = (list: unknown) => (list === undefined ? [] : Array.isArray(list) ? list.map(objectOf) : damaged());
  const group = ({ group: name }: Given) => (typeof name === 'string' ? { group: nameOf(name, '') } : {});
  /** Those records that `read` can make something of, by their ids; it is told whether the one it is given is taken. */
  const byId = <T extends { id: string }>(list: Given[], limit: number, read: (record: Given, name: string, createdAt: number, isTaken: boolean) => T | null) => {
    const kept = new Map<string, T>();
    for (const record of list) {
      const name = nameOf(record.name, 'Brush');
      const item = kept.size < limit ? read(record, name, dateOf(record.createdAt, facts), kept.has(record.id as string)) : null;
      if (item) kept.set(item.id, item);
      else leftOut.add(name);
    }
    return kept;
  };
  const givenTips = listOf(given.tips), givenPatterns = listOf(given.patterns);
  const tips = byId(givenTips, most.tips, (tip, name, createdAt, isTaken): BrushesInFile['tips'][number] | null => {
    const mask = greyOf(tip.mask, MAX_TIP_SIZE, facts);
    return mask && !isTaken && isId(tip.id, MAX_TIP_ID_LENGTH) ? {
      id: tip.id, name, spacing: isIn(tip.spacing, MIN_SPACING, MAX_SPACING) ? tip.spacing : DEFAULT_TIP_SPACING, createdAt, ...group(tip), mask,
    } : null;
  });
  const patterns = byId(givenPatterns, most.patterns, (pattern, name, createdAt, isTaken): BrushesInFile['patterns'][number] | null => {
    const heights = greyOf(pattern.heights, MAX_PATTERN_SIDE, facts), { id } = pattern;
    return heights && !isTaken && typeof id === 'string' && isCustomPatternId(id) ? { id, name, createdAt, heights } : null;
  });
  const presets = byId(listOf(given.presets), most.tips, (preset, name, createdAt, isTaken): UserBrushPreset | null => {
    const descriptor = normalizeBrushDescriptor(preset.descriptor as Partial<BrushDescriptor>);
    const { tip, texture: { pattern } } = descriptor, tipId = tip.shape === 'image' ? tip.imageId : undefined;
    const isWhole = of === 'project'
      // It names the very two that came with it. (What didn't come couldn't be read where it was saved, and it painted without that there.)
      ? (!givenTips.length || (tipId !== undefined && tips.has(tipId))) && (!givenPatterns.length || patterns.has(pattern))
      : (tipId === undefined || tips.has(tipId)) && (!isCustomPatternId(pattern) || patterns.has(pattern));
    if (!isWhole) return null;
    return {
      id: isId(preset.id) && !isTaken ? preset.id : generateUUID(), name, descriptor,
      ...(tipId !== undefined && tips.has(tipId) ? { tipId } : {}), createdAt, ...group(preset),
    };
  });
  return { brushes: { tips: [...tips.values()], patterns: [...patterns.values()], presets: [...presets.values()] } as BrushesInFile, leftOut: [...leftOut] };
}
