// The structure of a PSD or PSB: its header, the resources and the records of
// layers that are of use here, and where its pixels are, but none of these.
// Every length is checked against the section it is in before it is believed.

import { DAMAGED, FileProblem, incomplete } from '../../files/file-problem.js';
import type { Slices } from '../../utils/slices.js';
import { AdobeParseError } from '../adobe/errors.js';
import { ByteReader } from '../adobe/reader.js';
import { PSD_LIMITS } from './limits.js';

export type ColourMode = 'bitmap' | 'grey' | 'indexed' | 'rgb' | 'cmyk' | 'multichannel' | 'duotone' | 'lab';

const COLOUR_MODES: Readonly<Record<number, ColourMode>> = {
  0: 'bitmap', 1: 'grey', 2: 'indexed', 3: 'rgb', 4: 'cmyk', 7: 'multichannel', 8: 'duotone', 9: 'lab',
};

export interface PsdHeader {
  /** Photoshop's large format, whose lengths are wider. */
  isLarge: boolean;
  channels: number;
  width: number;
  height: number;
  depth: 1 | 8 | 16 | 32;
  mode: ColourMode;
}

/** Bytes of the file. */
export interface Span {
  at: number;
  length: number;
}

export interface PsdRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Channel 0 and up are colours, -1 how opaque the layer is, -2 and -3 its masks (`MaskRecord`). */
export type PsdChannel = Span & { id: number };

/** One of the two rectangles there may be in the data of a layer's mask. */
export interface MaskPart {
  rect: PsdRect;
  /** The coverage around the rectangle, 0 or 255. */
  around: number;
  flags: number;
}

/** What a mask's edge is given by settings, `density` 0 to 255. */
export interface MaskLook {
  density: number;
  feather: number;
}

/** The masks of a layer: `shown`'s pixels are in channel -2, `own`'s, which there is only beside an outline, in -3. */
export interface MaskRecord {
  shown: MaskPart;
  own: MaskPart | null;
  user: MaskLook;
  vector: MaskLook;
}

export interface PsdRecord extends PsdRect {
  name: string;
  channels: PsdChannel[];
  /** The four letters of its blend mode, and 0 to 255. */
  mode: string;
  opacity: number;
  clipped: boolean;
  flags: number;
  mask: MaskRecord | null;
  /** Shows only over, or only of, some brightnesses. */
  blendsIf: boolean;
  /** The blocks that are read here, by their keys; null for one that is too large. */
  blocks: ReadonlyMap<string, Uint8Array | null>;
  /** Not all that belongs to it could be read. */
  isDamaged: boolean;
}

export interface PsdStructure {
  file: Blob;
  header: PsdHeader;
  /** The file ends before one of its sections does. */
  isCut: boolean;
  /** Of an indexed file, 256 each of red, green and blue. */
  palette: Uint8Array;
  /** The image resources by their numbers: their bytes where those matter here, null if they are too many, and none of any other. */
  resources: ReadonlyMap<number, Uint8Array | null>;
  /** Bottom first. */
  records: PsdRecord[];
  /** Where one of the records ends can't be told, nor then where any pixels are: only the file's own picture is left. */
  hasLostLayers: boolean;
  /** The layers or a block say that the first channel after the colours of the file's own picture is how opaque that is. */
  saysSeeThrough: boolean;
  /** The file's own picture. */
  picture: Span;
}

export const RESOURCE = {
  resolution: 1005, alphaNames: 1006, workingPath: 1025, guides: 1032, thumbnail: 1036, icc: 1039, unicodeAlphaNames: 1045, transparentIndex: 1047, alphaIds: 1053,
  version: 1057, layerComps: 1065, timeline: 1075, displayInfo: 1077, firstPath: 2000, lastPath: 2997,
} as const;

/** Those whose contents matter. Of the others only that they are there may. */
const READ_RESOURCES: ReadonlySet<number> = new Set([
  RESOURCE.resolution, RESOURCE.alphaNames, RESOURCE.guides, RESOURCE.icc, RESOURCE.unicodeAlphaNames, RESOURCE.transparentIndex, RESOURCE.alphaIds,
  RESOURCE.version, RESOURCE.timeline, RESOURCE.displayInfo,
]);
const RESOURCE_SIGNATURES: ReadonlySet<string> = new Set(['8BIM', 'MeSa', 'AgHg', 'PHUT', 'DCSR']);

/** The blocks of a layer whose bytes are read. */
const READ_BLOCKS: ReadonlySet<string> = new Set([
  // What it is called, how it stands in groups, and what is set for it.
  'luni', 'lsct', 'lsdk', 'lspf', 'iOpa', 'tsly', 'clbl', 'knko', 'brst', 'lclr', 'artb', 'artd', 'abdd',
  // Outlines and fills, and effects.
  'vmsk', 'vsms', 'vstk', 'vscg', 'SoCo', 'GdFl', 'PtFl', 'lfx2', 'lmfx', 'lfxs', 'lrFX',
  // Adjustments, first those that Ketchup has.
  'brit', 'CgEd', 'levl', 'curv', 'expA', 'hue ', 'hue2', 'blnc', 'nvrt',
  'vibA', 'blwh', 'phfl', 'mixr', 'clrL', 'post', 'thrs', 'grdm', 'selc',
]);

/** The blocks whose length is wider in the large format. */
const WIDE_BLOCKS: ReadonlySet<string> = new Set([
  'LMsk', 'Lr16', 'Lr32', 'Layr', 'Mt16', 'Mt32', 'Mtrn', 'Alph', 'FMsk', 'lnk2', 'lnk3', 'lnkE', 'FEid', 'FXid', 'FELS', 'PxSD', 'pths',
  'extd', 'extn', 'cinf', 'artd',
]);

const NOTHING = new Uint8Array(0);
/** How much of the file is read at a time, where it isn't known to take more. */
const PIECE_BYTES = 256 * 1024;

/** A section of a file from which one part after the other is read. */
class FileCursor {
  /** Where the bytes that were read last begin. */
  private _from = 0;
  private _held = NOTHING;

  constructor(private _file: Blob, public pos: number, readonly end: number) {}

  get remaining(): number {
    return this.end - this.pos;
  }

  /** The next `length` bytes as a section of their own, which this one steps over. One in a file that was cut short may go on beyond its end. */
  section(length: number, mayBeCut = false): FileCursor {
    if (!mayBeCut) this._need(length);
    const section = new FileCursor(this._file, this.pos, Math.min(this.end, this.pos + length));
    section._from = this._from;
    section._held = this._held;
    this.pos = section.end;
    return section;
  }

  skip(length: number) {
    this._need(length);
    this.pos += length;
  }

  /** The next `length` bytes. */
  async take(length: number): Promise<ByteReader> {
    this._need(length);
    if (this.pos < this._from || this.pos + length > this._from + this._held.length) {
      this._from = this.pos;
      this._held = new Uint8Array(await this._file.slice(this.pos, Math.min(this.end, this.pos + Math.max(length, PIECE_BYTES))).arrayBuffer());
    }
    const from = this.pos - this._from;
    this.pos += length;
    return new ByteReader(this._held, from, from + length);
  }

  /** A copy of all that is left, or null of more than is ever read of one part. */
  async rest(): Promise<Uint8Array | null> {
    const { remaining } = this;
    return remaining > PSD_LIMITS.maxBlockBytes ? null : (await this.take(remaining)).bytes(remaining).slice();
  }

  private _need(length: number) {
    if (length < 0 || length > this.remaining) throw new AdobeParseError('A length goes beyond its section.');
  }
}

/** Goes on where a part is damaged, saying whether it is. */
async function isWhole(read: () => Promise<void>): Promise<boolean> {
  try {
    await read();
    return true;
  } catch (err) {
    if (err instanceof AdobeParseError) return false;
    throw err;
  }
}

function readHeader(r: ByteReader): PsdHeader {
  r.skip(4);
  const version = r.u16();
  r.skip(6);
  const channels = r.u16(), height = r.u32(), width = r.u32(), depth = r.u16(), mode = COLOUR_MODES[r.u16()];
  if (channels < 1 || channels > PSD_LIMITS.maxChannels || Math.min(width, height) < 1 || Math.max(width, height) > PSD_LIMITS.maxSide || !mode
    || (depth !== 1 && depth !== 8 && depth !== 16 && depth !== 32) || (depth === 1) !== (mode === 'bitmap') || (mode === 'indexed' && depth !== 8)) throw new FileProblem(DAMAGED);
  return { isLarge: version === 2, channels, width, height, depth, mode };
}

/** Reads the structure of `file`, whose first bytes are those of a PSD. What of it is damaged is left out. */
export async function readStructure(file: Blob, slices: Slices): Promise<PsdStructure> {
  const cursor = new FileCursor(file, 0, file.size);
  if (file.size < 26) throw new FileProblem(incomplete(null));
  const header = readHeader(await cursor.take(26));
  const structure: PsdStructure = {
    file, header, isCut: false, palette: NOTHING, resources: new Map(), records: [], hasLostLayers: false, saysSeeThrough: false, picture: { at: file.size, length: 0 },
  };
  const section = (length: number) => {
    structure.isCut ||= length > cursor.remaining;
    return cursor.section(length, true);
  };
  const hasAll = await isWhole(async () => {
    const palette = section((await cursor.take(4)).u32());
    if (header.mode === 'indexed' && palette.remaining >= 768) structure.palette = (await palette.take(768)).bytes(768).slice();
    structure.resources = await readResources(section((await cursor.take(4)).u32()), slices);
    const { records, isLost, isSeeThrough } = await readLayers(section(await lengthAt(cursor, header.isLarge)), header, slices);
    Object.assign(structure, { records, hasLostLayers: isLost, saysSeeThrough: isSeeThrough, picture: { at: cursor.pos, length: cursor.remaining } });
  });
  structure.isCut ||= !hasAll;
  return structure;
}

/** A length as the two formats write it. */
async function lengthAt(cursor: FileCursor, isWide: boolean): Promise<number> {
  return isWide ? (await cursor.take(8)).u64() : (await cursor.take(4)).u32();
}

async function readResources(cursor: FileCursor, slices: Slices): Promise<Map<number, Uint8Array | null>> {
  const resources = new Map<number, Uint8Array | null>();
  await isWhole(async () => {
    while (cursor.remaining >= 12) {
      const head = await cursor.take(7);
      if (!RESOURCE_SIGNATURES.has(head.fourCC())) break;
      const id = head.u16(), nameLength = head.u8();
      // The name, with the byte of its length, comes to an even number, as does what follows.
      cursor.skip(nameLength + 1 - nameLength % 2);
      const length = (await cursor.take(4)).u32(), body = cursor.section(length);
      cursor.skip(Math.min(length % 2, cursor.remaining));
      resources.set(id, READ_RESOURCES.has(id) ? await body.rest() : NOTHING);
      await slices.pause();
    }
  });
  return resources;
}

/** The next tagged block, or null where there is none. Its length may have been rounded up or not, to 2 or to 4. */
async function nextBlock(cursor: FileCursor, isLarge: boolean, mayBeCut = false): Promise<{ key: string; body: FileCursor } | null> {
  const start = cursor.pos;
  for (let padding = 0; padding < 4 && cursor.end - start - padding >= 12; padding++) {
    cursor.pos = start + padding;
    const head = await cursor.take(8), signature = head.fourCC();
    if (signature !== '8BIM' && signature !== '8B64') continue;
    const key = head.fourCC();
    return { key, body: cursor.section(await lengthAt(cursor, isLarge && WIDE_BLOCKS.has(key)), mayBeCut) };
  }
  return null;
}

interface LayerList {
  records: PsdRecord[];
  isLost: boolean;
  isSeeThrough: boolean;
}

/** The section of the layers, which Photoshop writes into a block at its end for 16 and 32 bits per colour. */
async function readLayers(section: FileCursor, header: PsdHeader, slices: Slices): Promise<LayerList> {
  let list: LayerList = { records: [], isLost: false, isSeeThrough: false };
  /** What is kept of all blocks together. */
  const room = { bytes: PSD_LIMITS.maxAllBlockBytes as number };
  await isWhole(async () => {
    if (section.remaining < 4) return;
    const info = section.section(await lengthAt(section, header.isLarge), true);
    if (info.remaining >= 2) list = await readRecords(info, header, room, slices);
    // What holds for all masks, which some leave out altogether.
    if (section.remaining >= 4) {
      const { pos } = section, length = await section.take(4);
      if (length.peekFourCC().startsWith('8B')) section.pos = pos;
      else section.section(length.u32(), true);
    }
    for (let block; (block = await nextBlock(section, header.isLarge, true));) {
      if (block.key === 'Mtrn' || block.key === 'Mt16' || block.key === 'Mt32') list.isSeeThrough = true;
      if ((block.key === 'Lr16' || block.key === 'Lr32' || block.key === 'Layr') && block.body.remaining >= 2) {
        const { isSeeThrough } = list;
        const inBlock = await readRecords(block.body, header, room, slices);
        if (inBlock.records.length || inBlock.isLost) list = inBlock;
        list.isSeeThrough ||= isSeeThrough || inBlock.isSeeThrough;
      }
      await slices.pause();
    }
  });
  return list;
}

/** The list of the layers and, behind it, where the pixels of each are. */
async function readRecords(cursor: FileCursor, header: PsdHeader, room: { bytes: number }, slices: Slices): Promise<LayerList> {
  // Below 0 it says besides that the file's own picture has transparency.
  const count = (await cursor.take(2)).i16(), records: PsdRecord[] = [];
  const isLost = Math.abs(count) > PSD_LIMITS.maxRecords || !await isWhole(async () => {
    for (let i = 0; i < Math.abs(count); i++) {
      records.push(await readRecord(cursor, header, room));
      await slices.pause();
    }
  });
  let at = cursor.pos;
  for (const record of records) {
    for (const channel of record.channels) {
      const { length } = channel;
      Object.assign(channel, { at, length: Math.max(0, Math.min(length, cursor.end - at)) });
      record.isDamaged ||= channel.length < length;
      at += length;
    }
  }
  return { records: isLost ? [] : records, isLost, isSeeThrough: count < 0 };
}

const NO_RECT: PsdRect = { left: 0, top: 0, right: 0, bottom: 0 };

/** A rectangle, which may have nothing in it, or null for one that no layer has. */
function readRect(r: ByteReader): PsdRect | null {
  const [top, left, bottom, right] = [r.i32(), r.i32(), r.i32(), r.i32()];
  if (Math.max(right - left, bottom - top) > PSD_LIMITS.maxSide) return null;
  // (Some without pixels go to -1.)
  return right > left && bottom > top ? { left, top, right, bottom } : NO_RECT;
}

async function readRecord(cursor: FileCursor, { isLarge }: PsdHeader, room: { bytes: number }): Promise<PsdRecord> {
  const head = await cursor.take(18), rect = readRect(head), count = head.u16();
  if (count > PSD_LIMITS.maxChannels) throw new AdobeParseError('A layer has too many channels.');
  const table = await cursor.take(count * (isLarge ? 10 : 6)), channels: PsdChannel[] = [];
  for (let i = 0; i < count; i++) channels.push({ id: table.i16(), at: 0, length: isLarge ? table.u64() : table.u32() });
  const look = await cursor.take(16);
  if (look.fourCC() !== '8BIM') throw new AdobeParseError('This is no record of a layer.');
  const mode = look.fourCC(), opacity = look.u8(), clipped = look.u8() !== 0, flags = look.u8();
  look.skip(1);
  const extraBytes = look.u32(), extra = cursor.section(extraBytes), blocks = new Map<string, Uint8Array | null>();
  const record: PsdRecord = { ...rect ?? NO_RECT, name: '', channels, mode, opacity, clipped, flags, mask: null, blendsIf: false, blocks, isDamaged: !rect };
  const isRead = extraBytes <= PSD_LIMITS.maxExtraBytes && await isWhole(async () => {
    const { mask, isDamaged } = await readMask(extra.section((await extra.take(4)).u32()), channels.some(({ id }) => id === -3));
    Object.assign(record, { mask, isDamaged: record.isDamaged || isDamaged });
    record.blendsIf = await readsRanges(extra.section((await extra.take(4)).u32()));
    const nameLength = (await extra.take(1)).u8();
    record.name = new TextDecoder('macintosh').decode((await extra.take(nameLength)).bytes(nameLength));
    extra.skip(Math.min(3 - nameLength % 4, extra.remaining));
    for (let block; (block = await nextBlock(extra, isLarge));) {
      const { key, body } = block, size = body.remaining;
      if (!READ_BLOCKS.has(key)) blocks.set(key, NOTHING);
      else blocks.set(key, size > room.bytes ? null : await body.rest());
      room.bytes -= blocks.get(key)?.length ?? 0;
    }
  });
  record.isDamaged ||= !isRead;
  return record;
}

/** Of a mask that has none of either. */
export const NO_LOOK: MaskLook = { density: 255, feather: 0 };

async function readMask(section: FileCursor, hasOwn: boolean): Promise<{ mask: MaskRecord | null; isDamaged: boolean }> {
  let isDamaged = false;
  if (section.remaining < 18) return { mask: null, isDamaged };
  const r = await section.take(Math.min(section.remaining, 256)), rect = (): PsdRect => {
    const found = readRect(r);
    isDamaged ||= !found;
    return found ?? NO_RECT;
  };
  const shown: MaskPart = { rect: rect(), around: r.u8(), flags: r.u8() };
  const own = hasOwn && r.remaining >= 18 ? { flags: r.u8(), around: r.u8(), rect: rect() } : null;
  let user = NO_LOOK, vector = NO_LOOK;
  if (shown.flags & 16 && r.remaining >= 1) {
    const given = r.u8(), density = (bit: number) => (given & bit ? r.u8() : 255), feather = (bit: number) => {
      const amount = given & bit ? r.f64() : 0;
      return amount > 0 ? amount : 0; // nor is one that isn't a number
    };
    user = { density: density(1), feather: feather(2) };
    vector = { density: density(4), feather: feather(8) };
  }
  return { mask: { shown, own, user, vector }, isDamaged };
}

/** Whether the ranges of brightness that a layer shows over and of aren't all of it. */
async function readsRanges(section: FileCursor): Promise<boolean> {
  const { remaining } = section, bytes = (await section.take(Math.min(remaining, 1024))).bytes(Math.min(remaining, 1024));
  return bytes.subarray(0, bytes.length - bytes.length % 8).some((value, i) => value !== (i % 4 < 2 ? 0 : 255));
}
