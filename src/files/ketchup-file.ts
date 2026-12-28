// A project as a file of its own, or all of them with the brush library as a
// backup: a header, a manifest in JSON that is the stored records with numbers
// in place of the names of blobs, and the blobs themselves, end to end.
// `docs/plans/2026-12-25-project-files-plan.md`, §3.2, has the format; what
// version 1 is has to stay readable for good.

import { openingBudget } from '../utils/history-size.js';
import { PixelDecodeError, decodePicture } from '../utils/canvas-helpers.js';
import type { GuideSettings } from '../engine/guides.js';
import { MASK_TILE, MASK_TILE_BYTES, tilesAlong } from '../engine/mask.js';
import { MASK_HEADER_BYTES, readMaskHeader } from '../utils/mask-codec.js';
import {
  MAX_STAMPS, mapBlobRefs, newBlobRef, noBrushes,
  type BlobPlace, type LibraryContents, type ProjectContents, type ProjectParts, type StoredBrushes,
} from '../utils/project-contents.js';
import { Slices, type SliceOptions } from '../utils/slices.js';
import type { BlobRef, Palette } from '../storage/types.js';
import { normalizePresets, type GradientPreset } from '../utils/gradients.js';
import { MAX_PALETTES, normalizePalette } from '../utils/palettes.js';
import {
  DAMAGED, FileProblem, IS_A_BACKUP, NEWER_VERSION, NOT_WRITTEN, TOO_LARGE_FOR_A_FILE, UNKNOWN_KIND, asFileProblem, incomplete, tooLarge,
} from './file-problem.js';
import {
  MAX_LAYERS, MAX_RECORDS, nameOf, normalizeBrushes, normalizeMeta, normalizeStamps, normalizeState, normalizeThumbnail, normalizeTimeLapse, type FileFacts,
} from './normalize-state.js';
import { pictureSize, storedImageSize } from './sniff.js';

export const KETCHUP_TYPE = 'application/x-ketchup';

/** As a PNG's first bytes: no text, and changed by what changes line ends. */
const MAGIC = [0x89, 0x4b, 0x54, 0x43, 0x0d, 0x0a, 0x1a, 0x0a];
const VERSION = 1;
/** Magic, version, length of the manifest and its CRC-32. */
const HEAD_BYTES = 20;
const MAX_MANIFEST_BYTES = 64 * 1024 * 1024;
/** Beyond these the manifest would take gigabytes as objects, or can't be stored. The app's own are a fraction of it. */
const MAX_VALUES = 2_000_000, MAX_DEPTH = 64;
const MAX_NEEDS = 100, MAX_FEATURE_LENGTH = 64, MAX_SAYS_LENGTH = 200;
const MAX_PROJECTS = 1000;
/** More than what stands around the records of a manifest comes to, in values and in bytes. */
const AROUND = 1000;

const MAX_THUMBNAIL_SIDE = 1024;
/** What the layers and masks of a project may take in memory at the most. */
const MAX_STAYS = 4 * 1024 ** 3;
/** What is decoded on the way to that: no project of the app comes near four times as much. */
const MAX_DECODED = (stays: number) => 4 * stays + 256 * 1024 * 1024;
/** Tiles of its own that a mask may have which is a rectangle: its corners, its sides and its middle. */
const RECT_TILES = 9;

/**
 * What a build has to know to show a file as it was drawn. There is a line in
 * a file's `needs` for each thing that builds before would drop or show
 * wrongly without a word (the note at `DEFAULT_VERSION` in
 * `indexeddb-backend.ts` says who adds one); a file that has none of them is as the first build wrote it.
 */
const KNOWN_FEATURES: ReadonlySet<string> = new Set(['time-lapse', 'guides', 'palettes', 'gradients', 'more-adjustments', 'filters']);
interface Need { feature: string; says: string; essential: boolean }
/** Without it a drawing is the same. */
const TIME_LAPSE: Need = { feature: 'time-lapse', says: 'the time-lapse', essential: false };
/** What is the person's own in a backup beside the brushes: a list in the manifest under each of these names. Its projects don't need them. */
const OWN = {
  palettes: { feature: 'palettes', says: 'your palettes', essential: false },
  gradients: { feature: 'gradients', says: 'your gradients', essential: false },
} satisfies Record<string, Need>;
/** Only of those that are on: a drawing without them would look and draw the same. */
const GUIDES: Need = { feature: 'guides', says: 'the perspective guides or grid', essential: false };
/** For layers of the kinds that came after the first ones, by when they came: a build before keeps them, but they change nothing there. */
const NEWER_KINDS: readonly [Need, ReadonlySet<unknown>][] = [
  [{ feature: 'more-adjustments', says: 'noise and newer adjustments', essential: false }, new Set(['posterize', 'threshold', 'gradient-map', 'noise'])],
  [{ feature: 'filters', says: 'filters', essential: false }, new Set(['blur', 'sharpen', 'pixelate'])],
];

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let bit = 0; bit < 8; bit++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});

/** How much of a manifest is gone through between pauses: a millisecond or two. */
const SCANNED_AT_ONCE = 1 << 18;

interface Scan {
  crc: number;
  values: number;
  tooMuch: boolean;
}

/**
 * The CRC-32 of a manifest, or of a part of one, and how much there is in it,
 * found in the same pass: values by the commas and opening brackets outside
 * strings, and how deep those go. It ends early at what is too much.
 */
async function scan(bytes: Uint8Array, slices: Slices): Promise<Scan> {
  let crc = 0xffffffff, values = 0, depth = 0, inString = false, escaped = false;
  for (let from = 0; from < bytes.length; from += SCANNED_AT_ONCE) {
    const to = Math.min(bytes.length, from + SCANNED_AT_ONCE);
    for (let i = from; i < to; i++) {
      const byte = bytes[i];
      crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
      if (escaped) escaped = false;
      else if (inString) {
        if (byte === 0x5c) escaped = true; // backslash
        else if (byte === 0x22) inString = false;
      } else if (byte === 0x22) inString = true;
      else if (byte === 0x2c) values++;
      else if (byte === 0x5b || byte === 0x7b) {
        values++;
        depth++;
        if (depth > MAX_DEPTH) return { crc: 0, values, tooMuch: true };
      } else if (byte === 0x5d || byte === 0x7d) depth--;
    }
    if (values > MAX_VALUES) return { crc: 0, values, tooMuch: true };
    await slices.pause();
  }
  return { crc: (crc ^ 0xffffffff) >>> 0, values, tooMuch: false };
}

// ---------------------------------------------------------------------------
// Writing

/** What a file may hold of `MAX_VALUES` and `MAX_MANIFEST_BYTES`, filled record by record. */
class Packing {
  readonly blobs: Blob[] = [];
  /** The JSON of their sizes and types. */
  private _sizes: string[] = [];
  private _values = AROUND;
  private _bytes = AROUND;
  private _saved = Date.now();
  private _needs = new Set<Need>();

  constructor(private _slices: Slices) {}

  /**
   * The JSON of what `make` gives, for which `numberOf` has the place in the
   * file of each blob it names, all of which are in `blobs`. Null, and nothing
   * is taken in, where there is no room for it.
   */
  async add(blobs: ReadonlyMap<BlobRef, Blob>, make: (numberOf: (ref: BlobRef) => number) => unknown): Promise<string | null> {
    const numbers = new Map<BlobRef, number>();
    const json = JSON.stringify(make(ref => {
      if (!numbers.has(ref)) numbers.set(ref, this.blobs.length + numbers.size);
      return numbers.get(ref)!;
    }));
    const own = [...numbers.keys()].map(ref => blobs.get(ref)!), sizes = JSON.stringify(own.map(({ size, type }) => [size, type]));
    let values = this._values, bytes = this._bytes;
    for (const part of [json, sizes]) {
      const encoded = new TextEncoder().encode(part), { values: more, tooMuch } = await scan(encoded, this._slices);
      values += more + 1; // the comma before the next one
      bytes += encoded.length + 1;
      if (tooMuch || values > MAX_VALUES || bytes > MAX_MANIFEST_BYTES) return null;
    }
    this._values = values;
    this._bytes = bytes;
    this.blobs.push(...own);
    if (own.length) this._sizes.push(sizes.slice(1, -1));
    return json;
  }

  /** The same of a project, and what a build has to know for it. */
  async addProject(contents: ProjectContents): Promise<string | null> {
    const json = await this.add(contents.blobs, numberOf => projectInFile(contents, numberOf));
    if (json && contents.timeLapse?.records.length) this._needs.add(TIME_LAPSE);
    if (json && (contents.state.toolSettings.guides as Partial<GuideSettings> | undefined)?.on) this._needs.add(GUIDES);
    for (const [need, kinds] of json ? NEWER_KINDS : []) if (contents.state.layers.some(({ adjustment }) => kinds.has(adjustment?.type))) this._needs.add(need);
    return json;
  }

  /** One of the lists of `OWN`, as it stands in the manifest; nothing for one that is empty. */
  async addOwn(name: keyof typeof OWN, list: readonly unknown[]): Promise<string | null> {
    if (!list.length) return '';
    this._needs.add(OWN[name]);
    const json = await this.add(new Map(), () => list);
    return json && `,"${name}":${json}`;
  }

  /** The file, with these JSONs for its projects and its brushes, and what `addOwn` gave for the rest. */
  async file(kind: 'project' | 'backup', projects: readonly string[], brushes: string, own = ''): Promise<Blob> {
    const about = JSON.stringify({ app: 'Ketchup', saved: new Date(this._saved).toISOString(), kind, needs: [...this._needs] });
    const manifest = new TextEncoder().encode(
      `${about.slice(0, -1)},"blobs":[${this._sizes.join()}],"projects":[${projects.join()}],"brushes":${brushes}${own}}`);
    const { crc } = await scan(manifest, this._slices), head = new DataView(new ArrayBuffer(HEAD_BYTES));
    MAGIC.forEach((byte, i) => head.setUint8(i, byte));
    [VERSION, manifest.length, crc].forEach((n, i) => head.setUint32(MAGIC.length + i * 4, n));
    return new Blob([head.buffer, manifest, ...this.blobs], { type: KETCHUP_TYPE });
  }
}

const named = <T extends { name: string }>(records: readonly T[]) => records.map(record => ({ ...record, name: nameOf(record.name, '') }));

/** What a file has of a project beside its brush. */
function projectInFile(contents: ProjectContents, numberOf: (ref: BlobRef) => number) {
  const { state, stamps, thumbnailRef, timeLapse } = mapBlobRefs({
    ...contents, brushes: noBrushes(),
    stamps: [...contents.stamps].sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_STAMPS),
  } as ProjectParts<BlobRef>, numberOf);
  const now = Date.now(), { id, name, createdAt = now, updatedAt = now } = contents.meta;
  return {
    id, name: nameOf(name, ''), createdAt, updatedAt,
    state: { ...state, layers: named(state.layers) },
    stamps: stamps.map(({ blobRef: blob, createdAt }) => ({ blob, createdAt })), thumbnail: thumbnailRef,
    ...(timeLapse && (timeLapse.on === false || timeLapse.records.length) ? { timeLapse: recordingInFile(timeLapse) } : {}),
  };
}

const recordingInFile = ({ on, records }: NonNullable<ProjectParts<number>['timeLapse']>) => ({
  version: 1, ...(on === false ? { on } : {}),
  records: records.slice(-MAX_RECORDS).map(({ n, w, h, begins, frames, bytes, ms, detail, blobRef: blob }) => ({ n, w, h, begins, frames, bytes, ms, detail, blob })),
});

/** What storage has lost of a project, as far as that shows without decoding: null for nothing, `all` for every layer's pixels. */
function lostParts({ blobs, state: { layers }, timeLapse }: ProjectContents): 'some' | 'all' | null {
  const isLost = (ref: BlobRef | undefined) => ref !== undefined && blobs.get(ref)?.size === 0;
  if (![...blobs.keys()].some(isLost)) return timeLapse?.isDamaged ? 'some' : null;
  return layers.every(({ imageBlobRef: ref }) => ref === undefined || isLost(ref)) ? 'all' : 'some';
}

/** Brushes alone, for what goes through the parts of a project. */
const NO_PROJECT = { state: { layers: [] } as unknown as ProjectParts<never>['state'], stamps: [], thumbnailRef: null, timeLapse: null };

const brushesWith = <From, To>(brushes: ProjectParts<From>['brushes'], rename: (ref: From) => To): ProjectParts<To>['brushes'] => (
  mapBlobRefs<From, To>({ ...NO_PROJECT, brushes }, rename).brushes);

function brushesInFile(all: StoredBrushes, numberOf: (ref: BlobRef) => number) {
  const { tips, patterns, presets } = brushesWith(all as ProjectParts<BlobRef>['brushes'], numberOf);
  return { tips: named(tips), patterns: named(patterns), presets: named(presets) };
}

/**
 * The project as a file. Its blobs go in as they are, so it takes no memory
 * and a layer that is damaged in storage goes along. What comes out has been
 * read again, short of decoding pixels: a file that couldn't be opened is a
 * `FileProblem` here.
 */
export async function writeKetchupFile(contents: ProjectContents, options: SliceOptions = {}): Promise<Blob> {
  const packing = new Packing(new Slices(options));
  const project = contents.state.layers.length > MAX_LAYERS ? null : await packing.addProject(contents);
  const brushes = project && await packing.add(contents.blobs, numberOf => brushesInFile(contents.brushes, numberOf));
  if (!project || !brushes) throw new FileProblem(TOO_LARGE_FOR_A_FILE);
  const file = await packing.file('project', [project], brushes);
  try {
    await readKetchupFile(file, options);
  } catch (error) {
    throw error instanceof FileProblem && error.message === DAMAGED ? Object.assign(new FileProblem(NOT_WRITTEN), { cause: error }) : error;
  }
  return file;
}

export interface WrittenBackup {
  file: Blob;
  /** How many projects and brushes it has. */
  projects: number;
  brushes: number;
  palettes: number;
  gradients: number;
  /** The names of projects in it that lack a part which storage has lost. */
  incomplete: string[];
  /** The names of what isn't in it: projects that nobody could restore, those there was no room for, and brushes. */
  unread: string[];
  noRoomFor: string[];
  brushesLeftOut: string[];
}

/** What is the person's own beside the projects. */
export interface OwnThings extends LibraryContents {
  palettes?: readonly Palette[];
  gradients?: readonly GradientPreset[];
}

/**
 * Projects, those that matter most first, the brush library, the palettes and the gradients as one file.
 * It has been read again like that of a single project, and one that it
 * couldn't give back isn't in it.
 */
export async function writeBackup(projects: readonly ProjectContents[], library: OwnThings, options: SliceOptions = {}): Promise<WrittenBackup> {
  const slices = new Slices(options), unread = new Set<ProjectContents>();
  /** Whatever is wrong with a project keeps only that one out. */
  const attempt = async <T>(contents: ProjectContents, run: () => Promise<T>): Promise<T | null> => {
    try {
      return await run();
    } catch (error) {
      options.signal?.throwIfAborted();
      console.error('A project can not go into a backup:', error);
      unread.add(contents);
      return null;
    }
  };
  // By the rules of a reader, so that nothing goes in that it would leave out.
  const refs = [...library.blobs.keys()], numbers = new Map(refs.map((ref, i) => [ref, i])), now = Date.now();
  const { brushes, leftOut } = normalizeBrushes(
    brushesInFile(library.brushes, ref => numbers.get(ref)!), 'backup', { blobs: refs.length, saved: now, now });
  const own = brushesWith(brushes, n => refs[n]) as StoredBrushes;
  const palettes = normalizePalettes(library.palettes), gradients = normalizePresets(library.gradients);
  for (;;) {
    const packing = new Packing(slices), packed = new Map<ProjectContents, string>(), noRoomFor: ProjectContents[] = [];
    // First, as there is a limit to brushes that leaves most of the file to projects.
    const inFile = await packing.add(library.blobs, numberOf => brushesInFile(own, numberOf));
    const lists = [await packing.addOwn('palettes', palettes), await packing.addOwn('gradients', gradients)];
    if (!inFile || lists.includes(null)) throw new FileProblem(TOO_LARGE_FOR_A_FILE);
    for (const contents of projects.filter(contents => !unread.has(contents))) {
      const isSmall = packed.size < MAX_PROJECTS && contents.state.layers.length <= MAX_LAYERS;
      const json = isSmall ? await attempt(contents, () => {
        if (lostParts(contents) === 'all') throw new FileProblem(DAMAGED);
        return packing.addProject(contents);
      }) : null;
      if (json) packed.set(contents, json);
      else if (!unread.has(contents)) noRoomFor.push(contents);
    }
    const file = await packing.file('backup', [...packed.values()], inFile, lists.join(''));
    const { projects: found } = await openKetchupFile(file, options) as KetchupBackup, before = unread.size;
    for (const [i, contents] of [...packed.keys()].entries()) await attempt(contents, () => found[i].read(options));
    if (unread.size > before) continue;
    const namesOf = (some: Iterable<ProjectContents>) => [...some].map(({ meta: { name } }) => name);
    return {
      file, projects: packed.size, incomplete: namesOf([...packed.keys()].filter(lostParts)), unread: namesOf(unread), noRoomFor: namesOf(noRoomFor),
      brushes: own.presets.length, palettes: palettes.length, gradients: gradients.length, brushesLeftOut: [...new Set([...library.unread, ...leftOut])],
    };
  }
}

// ---------------------------------------------------------------------------
// Reading

export interface KetchupProject {
  contents: ProjectContents;
  /** What the file has that this build doesn't know and the drawing can do without, in words for people. */
  unknown: string[];
  /** The names of brushes that can't be taken into the library. */
  leftOut: string[];
  /** What its layers and masks take in memory. */
  bytes: number;
  /** That is so much that one had better be asked before it is opened. */
  isLarge: boolean;
}

/** A project of a backup, of which only the records have been read. */
export interface BackupProject {
  /** An id that can't be one, or that another in the file has before it, is left out. */
  meta: ProjectContents['meta'] & { createdAt: number; updatedAt: number };
  /** What it takes in the file. */
  size: number;
  thumbnail: Blob | null;
  /** Its records are none that Ketchup can have written, so it can't be restored. */
  isDamaged: boolean;
  /** Checks the rest like the project of a file of its own. */
  read(options?: SliceOptions): Promise<ProjectContents>;
}

export interface KetchupBackup {
  saved: number;
  projects: BackupProject[];
  /** The library. Whether its masks can be read shows as they are decoded. */
  brushes: StoredBrushes;
  blobs: Map<BlobRef, Blob>;
  palettes: Palette[];
  gradients: GradientPreset[];
  /** As for `KetchupProject`. */
  unknown: string[];
  leftOut: string[];
}

/**
 * The project of a file, checked for all that can be known without decoding
 * pixels, before anything large is made of it. Its blobs are parts of the file
 * itself. A `FileProblem` says why it can't be opened.
 */
export async function readKetchupFile(file: Blob, options: SliceOptions = {}): Promise<KetchupProject> {
  const found = await openKetchupFile(file, options);
  if ('projects' in found) throw new FileProblem(IS_A_BACKUP);
  return found;
}

/** The project of a file, or what a backup has to choose from. */
export async function openKetchupFile(file: Blob, options: SliceOptions = {}): Promise<KetchupProject | KetchupBackup> {
  const slices = new Slices(options);
  try {
    const { manifest, blobAt, unknown, facts } = await open(file, slices);
    if (!Array.isArray(manifest.projects)) throw new FileProblem(DAMAGED);
    if (manifest.kind === 'backup') return { ...await readBackup(manifest, blobAt, facts, slices), unknown };
    if (manifest.kind !== 'project' || manifest.projects.length !== 1) throw new FileProblem(DAMAGED);
    const { brushes, leftOut } = normalizeBrushes(manifest.brushes, 'project', facts);
    return { ...await readProject(partsOf(manifest.projects[0], facts), brushes, blobAt, slices), unknown, leftOut };
  } catch (error) {
    throw asFileProblem(error, options);
  }
}

type Given = Record<string, unknown>;
/** The file's blob of this number. */
type BlobAt = (n: number) => Blob;
const isObject = (value: unknown): value is Given => typeof value === 'object' && value !== null && !Array.isArray(value);

async function open(file: Blob, slices: Slices): Promise<{ manifest: Given; blobAt: BlobAt; unknown: string[]; facts: FileFacts }> {
  const head = new DataView(await file.slice(0, HEAD_BYTES).arrayBuffer());
  const same = MAGIC.filter((byte, i) => i < head.byteLength && head.getUint8(i) === byte).length;
  if (same < MAGIC.length) {
    // Told by its first four, it is one of ours that something took for text on the way.
    throw new FileProblem(head.byteLength >= MAGIC.length && MAGIC.slice(0, 4).every((byte, i) => head.getUint8(i) === byte) ? DAMAGED : UNKNOWN_KIND);
  }
  if (head.byteLength < HEAD_BYTES) throw new FileProblem(incomplete(null));
  const [version, length, crc] = [8, 12, 16].map(at => head.getUint32(at));
  if (version > VERSION) throw new FileProblem(NEWER_VERSION);
  if (version < 1 || length > MAX_MANIFEST_BYTES) throw new FileProblem(DAMAGED);
  if (HEAD_BYTES + length > file.size) throw new FileProblem(incomplete(null));

  const bytes = new Uint8Array(await file.slice(HEAD_BYTES, HEAD_BYTES + length).arrayBuffer());
  const found = await scan(bytes, slices);
  if (found.tooMuch || found.crc !== crc) throw new FileProblem(DAMAGED);
  let manifest: unknown;
  try {
    manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new FileProblem(DAMAGED);
  }
  if (!isObject(manifest) || !Array.isArray(manifest.blobs)) throw new FileProblem(DAMAGED);
  const unknown = readNeeds(manifest.needs);

  let at = HEAD_BYTES + length;
  const places = manifest.blobs.map((entry: unknown): [from: number, to: number, type: string] => {
    const [size, type] = Array.isArray(entry) ? entry : [];
    if (!Number.isSafeInteger(size) || size < 0) throw new FileProblem(DAMAGED);
    return [at, at += size, typeof type === 'string' && /^(image\/[a-z0-9.+-]{1,60}|application\/octet-stream)$/.test(type) ? type : ''];
  });
  if (at > file.size) throw new FileProblem(Number.isSafeInteger(at) ? incomplete(at - file.size) : DAMAGED);
  const now = Date.now(), saved = typeof manifest.saved === 'string' ? Date.parse(manifest.saved) : NaN;
  return {
    manifest, unknown,
    // Made as they are asked for: a manifest may list any number that nothing names.
    blobAt: n => file.slice(...places[n]),
    facts: { blobs: places.length, saved: saved >= 0 && saved <= now ? saved : now, now },
  };
}

/** What of the lines of `needs` this build doesn't know. More of them than there can be is damage: one left unread might be essential. */
function readNeeds(needs: unknown = []): string[] {
  if (!Array.isArray(needs) || needs.length > MAX_NEEDS) throw new FileProblem(DAMAGED);
  const unknown = needs.flatMap((line: unknown) => {
    const { feature, says, essential } = isObject(line) ? line : {};
    if (typeof feature !== 'string' || !feature || feature.length > MAX_FEATURE_LENGTH) throw new FileProblem(DAMAGED);
    const words = typeof says === 'string' ? says.replace(/\s+/g, ' ').trim().slice(0, MAX_SAYS_LENGTH) : '';
    return KNOWN_FEATURES.has(feature) ? [] : [{ says: words || feature, isEssential: essential !== false }];
  });
  if (unknown.some(({ isEssential }) => isEssential)) throw new FileProblem(NEWER_VERSION);
  return unknown.map(({ says }) => says);
}

/** What of a project may name a blob that something else names too. */
const SHARED: ReadonlySet<BlobPlace['kind']> = new Set(['image', 'patch', 'mask', 'selection'] as const);

interface PartsInFile extends Omit<ProjectParts<number>, 'brushes'> {
  meta: ProjectContents['meta'];
}

/** The records of a project, rebuilt. */
function partsOf(value: unknown, facts: FileFacts): PartsInFile {
  if (!isObject(value)) throw new FileProblem(DAMAGED);
  return {
    meta: normalizeMeta(value, facts), state: normalizeState(value.state, facts), stamps: normalizeStamps(value.stamps, facts),
    thumbnailRef: normalizeThumbnail(value.thumbnail, facts), timeLapse: normalizeTimeLapse(value.timeLapse, facts),
  };
}

async function readProject(
  { meta, ...parts }: PartsInFile, brushes: ProjectParts<number>['brushes'], blobAt: BlobAt, slices: Slices,
): Promise<Omit<KetchupProject, 'unknown' | 'leftOut'>> {
  const { state, thumbnailRef } = parts, thumbnail = thumbnailRef !== null && await isThumbnail(blobAt(thumbnailRef)) ? thumbnailRef : null;
  const bytes = await memoryOf(state, blobAt, slices);
  const own = new Map<BlobRef, Blob>(), shared = new Map<number, BlobRef>();
  const contents = mapBlobRefs({ ...parts, thumbnailRef: thumbnail, brushes }, (n, { kind }) => {
    // Layers can share an image. A stamp and a thumbnail take theirs along when they go, whoever else names it.
    const known = SHARED.has(kind) ? shared.get(n) : undefined;
    if (known) return known;
    const ref = newBlobRef();
    own.set(ref, blobAt(n));
    if (SHARED.has(kind)) shared.set(n, ref);
    return ref;
  });
  return {
    contents: { ...contents as ProjectContents, meta, blobs: own },
    bytes, isLarge: bytes > openingBudget(state.canvasWidth, state.canvasHeight),
  };
}

async function readBackup(manifest: Given, blobAt: BlobAt, facts: FileFacts, slices: Slices): Promise<Omit<KetchupBackup, 'unknown'>> {
  const given = manifest.projects as unknown[], ids = new Set<string>(), projects: BackupProject[] = [];
  if (given.length > MAX_PROJECTS) throw new FileProblem(DAMAGED);
  for (const value of given) {
    projects.push(await projectOfBackup(value, ids, blobAt, facts, slices));
    await slices.pause();
  }
  const { brushes, leftOut } = normalizeBrushes(manifest.brushes, 'backup', facts), blobs = new Map<BlobRef, Blob>();
  const own = brushesWith(brushes, n => {
    const ref = newBlobRef();
    blobs.set(ref, blobAt(n));
    return ref;
  }) as StoredBrushes;
  return {
    saved: facts.saved, projects, brushes: own, blobs, palettes: normalizePalettes(manifest.palettes), gradients: normalizePresets(manifest.gradients), leftOut,
  };
}

/** Those of a list that are any, each id once. */
function normalizePalettes(given: unknown): Palette[] {
  const palettes = new Map((Array.isArray(given) ? given : []).map(normalizePalette).filter(palette => palette !== null).map(palette => [palette.id, palette]));
  return [...palettes.values()].slice(0, MAX_PALETTES);
}

async function projectOfBackup(value: unknown, ids: Set<string>, blobAt: BlobAt, facts: FileFacts, slices: Slices): Promise<BackupProject> {
  const { id, name, createdAt, updatedAt } = normalizeMeta(isObject(value) ? value : {}, facts), isNew = id !== undefined && !ids.has(id);
  const meta = { ...(isNew ? { id } : {}), name, createdAt, updatedAt };
  let parts: PartsInFile;
  try {
    parts = { ...partsOf(value, facts), meta };
  } catch (error) {
    if (!(error instanceof FileProblem)) throw error;
    return { meta, size: 0, thumbnail: null, isDamaged: true, read: () => Promise.reject(error) };
  }
  if (isNew) ids.add(id);
  const blobs = new Set<number>();
  mapBlobRefs({ ...parts, brushes: noBrushes() as ProjectParts<number>['brushes'] }, n => blobs.add(n));
  await slices.pause();
  // A list shows them all, so what one says of its size is looked at first.
  const picture = parts.thumbnailRef === null ? null : blobAt(parts.thumbnailRef);
  return {
    meta, size: [...blobs].reduce((sum, n) => sum + blobAt(n).size, 0),
    thumbnail: picture && await isSmallPicture(picture) ? picture : null, isDamaged: false,
    read: async (options = {}) => {
      try {
        return (await readProject(parts, noBrushes() as ProjectParts<number>['brushes'], blobAt, new Slices(options))).contents;
      } catch (error) {
        throw asFileProblem(error, options);
      }
    },
  };
}

async function isSmallPicture(blob: Blob): Promise<boolean> {
  const size = await pictureSize(blob);
  return size !== null && Math.max(size.width, size.height) <= MAX_THUMBNAIL_SIDE;
}

/** Whether a file's thumbnail is one. It can be done without: the next save makes another. */
async function isThumbnail(blob: Blob): Promise<boolean> {
  if (!await isSmallPicture(blob)) return false;
  return decodePicture(blob).then(picture => {
    picture.close();
    return true;
  }, () => false);
}

/** How many headers are read at a time. */
const READ_AT_ONCE = 64;

/**
 * What the layers and masks take in memory, by the headers of their blobs, each
 * as often as it is named. A blob that says nothing sensible takes nothing, as
 * it won't be decoded: `checkContents` finds it. Throws where it is too much.
 */
async function memoryOf(state: ProjectParts<number>['state'], blobAt: BlobAt, slices: Slices): Promise<number> {
  const { canvasWidth: width, canvasHeight: height } = state;
  const wanted: { n: number; kind: BlobPlace['kind'] }[] = [];
  let decoded = 0, stays = state.layers.filter(layer => layer.imageBlobRef !== undefined).length * width * height * 4;
  mapBlobRefs({ state, stamps: [], thumbnailRef: null, brushes: noBrushes() as ProjectParts<number>['brushes'], timeLapse: null }, (n, { kind, size }) => {
    if (kind === 'patch') decoded += size!.width * size!.height * 4;
    else wanted.push({ n, kind });
  });
  for (const mask of [state.selection, ...state.layers.flatMap(layer => layer.mask?.blocks ?? [])]) {
    if (mask?.rect) stays += Math.min(RECT_TILES, tilesAlong(mask.width) * tilesAlong(mask.height)) * MASK_TILE_BYTES;
  }
  const sizes = new Map<string, { decoded: number; stays: number }>();
  const measure = async ({ n, kind }: { n: number; kind: BlobPlace['kind'] }) => {
    const key = `${kind === 'image' ? 'image' : 'mask'} ${n}`;
    if (sizes.has(key)) return;
    sizes.set(key, { decoded: 0, stays: 0 });
    const blob = blobAt(n);
    if (kind === 'image') {
      const size = await storedImageSize(blob);
      if (size) sizes.set(key, { decoded: size.width * size.height * 4, stays: 0 });
      return;
    }
    try {
      const { side, count, length, width, height } = readMaskHeader(new DataView(await blob.slice(0, MASK_HEADER_BYTES).arrayBuffer()));
      // Tiles of another side than ours are cut anew, which may give each place one of its own.
      const tiles = Math.min(side === MASK_TILE ? count : Infinity, tilesAlong(width) * tilesAlong(height));
      sizes.set(key, { decoded: length, stays: tiles * MASK_TILE_BYTES });
    } catch (error) {
      if (!(error instanceof PixelDecodeError)) throw error; // else it is no mask, and takes nothing
    }
  };
  for (let at = 0; at < wanted.length; at += READ_AT_ONCE) {
    await Promise.all(wanted.slice(at, at + READ_AT_ONCE).map(measure));
    await slices.pause();
  }
  for (const { n, kind } of wanted) {
    const size = sizes.get(`${kind === 'image' ? 'image' : 'mask'} ${n}`)!;
    decoded += size.decoded;
    stays += size.stays;
  }
  if (stays > MAX_STAYS) throw new FileProblem(tooLarge(stays));
  if (decoded > MAX_DECODED(stays)) throw new FileProblem(DAMAGED);
  return stays;
}
