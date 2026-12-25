// A project as a file of its own: a header, a manifest in JSON that is the
// stored records with numbers in place of the names of blobs, and the blobs
// themselves, end to end. `docs/plans/2026-12-25-project-files-plan.md`, §3.2,
// has the format; what version 1 is has to stay readable for good.

import { openingBudget } from '../utils/history-size.js';
import { PixelDecodeError, decodePicture } from '../utils/canvas-helpers.js';
import { MASK_TILE, MASK_TILE_BYTES, tilesAlong } from '../engine/mask.js';
import { MASK_HEADER_BYTES, readMaskHeader } from '../utils/mask-codec.js';
import { MAX_STAMPS, mapBlobRefs, newBlobRef, type BlobPlace, type ProjectContents, type ProjectParts } from '../utils/project-contents.js';
import { Slices, type SliceOptions } from '../utils/slices.js';
import type { BlobRef } from '../storage/types.js';
import {
  DAMAGED, FileProblem, IS_A_BACKUP, NEWER_VERSION, NOT_WRITTEN, TOO_LARGE_FOR_A_FILE, UNKNOWN_KIND, asFileProblem, incomplete, tooLarge,
} from './file-problem.js';
import {
  MAX_LAYERS, nameOf, normalizeBrush, normalizeMeta, normalizeStamps, normalizeState, normalizeThumbnail, type FileFacts,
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
 * `indexeddb-backend.ts` says who adds one); the first version has none.
 */
const KNOWN_FEATURES: ReadonlySet<string> = new Set();

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let bit = 0; bit < 8; bit++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});

/** How much of a manifest is gone through between pauses: a millisecond or two. */
const SCANNED_AT_ONCE = 1 << 18;

/**
 * The CRC-32 of a manifest, and how much there is in it, found in the same
 * pass: values by the commas and opening brackets outside strings, and how
 * deep those go. It ends early at what is too much.
 */
async function scan(bytes: Uint8Array, slices: Slices): Promise<{ crc: number; tooMuch: boolean }> {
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
        if (depth > MAX_DEPTH) return { crc: 0, tooMuch: true };
      } else if (byte === 0x5d || byte === 0x7d) depth--;
    }
    if (values > MAX_VALUES) return { crc: 0, tooMuch: true };
    await slices.pause();
  }
  return { crc: (crc ^ 0xffffffff) >>> 0, tooMuch: false };
}

// ---------------------------------------------------------------------------
// Writing

/**
 * The project as a file. Its blobs go in as they are, so it takes no memory
 * and a layer that is damaged in storage goes along. What comes out has been
 * read again, short of decoding pixels: a file that couldn't be opened is a
 * `FileProblem` here.
 */
export async function writeKetchupFile(contents: ProjectContents, options: SliceOptions = {}): Promise<Blob> {
  const numbers = new Map<BlobRef, number>();
  const { state, stamps, thumbnailRef, brushes } = mapBlobRefs({
    ...contents,
    stamps: [...contents.stamps].sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_STAMPS),
  } as ProjectParts<BlobRef>, ref => {
    if (!numbers.has(ref)) numbers.set(ref, numbers.size);
    return numbers.get(ref)!;
  });
  const blobs = [...numbers.keys()].map(ref => contents.blobs.get(ref)!);
  const now = Date.now(), { id, name, createdAt = now, updatedAt = now } = contents.meta;
  const named = <T extends { name: string }>(records: readonly T[]) => records.map(record => ({ ...record, name: nameOf(record.name, '') }));
  const manifest = new TextEncoder().encode(JSON.stringify({
    app: 'Ketchup', saved: new Date(now).toISOString(), kind: 'project', needs: [],
    blobs: blobs.map(({ size, type }) => [size, type]),
    projects: [{
      id, name: nameOf(name, ''), createdAt, updatedAt,
      state: { ...state, layers: named(state.layers) },
      stamps: stamps.map(({ blobRef: blob, createdAt }) => ({ blob, createdAt })), thumbnail: thumbnailRef,
    }],
    brushes: { tips: named(brushes.tips), patterns: named(brushes.patterns), presets: named(brushes.presets) },
  }));
  const { crc, tooMuch } = await scan(manifest, new Slices(options));
  if (tooMuch || manifest.length > MAX_MANIFEST_BYTES || state.layers.length > MAX_LAYERS) throw new FileProblem(TOO_LARGE_FOR_A_FILE);
  const head = new DataView(new ArrayBuffer(HEAD_BYTES));
  MAGIC.forEach((byte, i) => head.setUint8(i, byte));
  [VERSION, manifest.length, crc].forEach((n, i) => head.setUint32(MAGIC.length + i * 4, n));
  const file = new Blob([head.buffer, manifest, ...blobs], { type: KETCHUP_TYPE });
  try {
    await readKetchupFile(file, options);
  } catch (error) {
    throw error instanceof FileProblem && error.message === DAMAGED ? Object.assign(new FileProblem(NOT_WRITTEN), { cause: error }) : error;
  }
  return file;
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

/**
 * The project of a file, checked for all that can be known without decoding
 * pixels, before anything large is made of it. Its blobs are parts of the file
 * itself. A `FileProblem` says why it can't be opened.
 */
export async function readKetchupFile(file: Blob, options: SliceOptions = {}): Promise<KetchupProject> {
  const slices = new Slices(options);
  try {
    const { manifest, blobAt, unknown, facts } = await open(file, slices);
    if (manifest.kind === 'backup') throw new FileProblem(IS_A_BACKUP);
    if (manifest.kind !== 'project' || !Array.isArray(manifest.projects) || manifest.projects.length !== 1) throw new FileProblem(DAMAGED);
    return { ...await readProject(manifest.projects[0], manifest.brushes, blobAt, facts, slices), unknown };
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

async function readProject(value: unknown, brush: unknown, blobAt: BlobAt, facts: FileFacts, slices: Slices): Promise<Omit<KetchupProject, 'unknown'>> {
  if (!isObject(value)) throw new FileProblem(DAMAGED);
  const { brushes, leftOut } = normalizeBrush(brush, facts);
  const parts: ProjectParts<number> = {
    state: normalizeState(value.state, facts), stamps: normalizeStamps(value.stamps, facts), brushes,
    thumbnailRef: normalizeThumbnail(value.thumbnail, facts),
  };
  if (parts.thumbnailRef !== null && !await isThumbnail(blobAt(parts.thumbnailRef))) parts.thumbnailRef = null;
  const bytes = await memoryOf(parts.state, blobAt, slices);
  const own = new Map<BlobRef, Blob>(), shared = new Map<number, BlobRef>();
  const contents = mapBlobRefs(parts, (n, { kind }) => {
    // Layers can share an image. A stamp and a thumbnail take theirs along when they go, whoever else names it.
    const known = SHARED.has(kind) ? shared.get(n) : undefined;
    if (known) return known;
    const ref = newBlobRef();
    own.set(ref, blobAt(n));
    if (SHARED.has(kind)) shared.set(n, ref);
    return ref;
  });
  return {
    contents: { ...contents as ProjectContents, meta: normalizeMeta(value, facts), blobs: own },
    leftOut, bytes, isLarge: bytes > openingBudget(parts.state.canvasWidth, parts.state.canvasHeight),
  };
}

/** Whether a file's thumbnail is one. It can be done without: the next save makes another. */
async function isThumbnail(blob: Blob): Promise<boolean> {
  const size = await pictureSize(blob);
  if (!size || Math.max(size.width, size.height) > MAX_THUMBNAIL_SIDE) return false;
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
  mapBlobRefs({ state, stamps: [], thumbnailRef: null, brushes: { tips: [], patterns: [], presets: [] } }, (n, { kind, size }) => {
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
