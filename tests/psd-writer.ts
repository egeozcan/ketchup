import { deflate } from '../src/utils/canvas-helpers.ts';
import { Out, doub, obj, packBitsRow, type V } from './abr-writer.ts';
import { readBlob } from './helpers.ts';

// Writes PSD files with whatever a test needs in them, sound or not.

export type Bytes = ArrayLike<number>;
/** A number for each pixel, as the file has it: 0 to 255, to 65535, or with 32 bits any. */
export type Samples = ArrayLike<number>;
/** Left, top, right, bottom. */
export type Rect = readonly [number, number, number, number];

export interface MaskSpec {
  rect: Rect;
  px?: Samples;
  around?: number;
  flags?: number;
  /** 0 to 255, and pixels. */
  density?: number;
  feather?: number;
  vectorDensity?: number;
  vectorFeather?: number;
  /** Then the above is what Photoshop made of all masks, and this the one of pixels. */
  own?: { rect: Rect; px?: Samples; around?: number; flags?: number };
}

export interface LayerSpec {
  /** Written both ways, unless `unicode` says otherwise. */
  name?: string;
  unicode?: string | null;
  rect?: Rect;
  /** By their numbers: 0 and up colours, -1 how opaque. */
  channels?: Readonly<Record<number, Samples>>;
  mode?: string;
  opacity?: number;
  fill?: number;
  clipped?: boolean;
  /** Bit 1 hides it. */
  flags?: number;
  mask?: MaskSpec;
  /** Besides those that come of the above. */
  blocks?: Readonly<Record<string, Bytes>>;
  ranges?: Bytes;
  /** With these it is a group, whose mode stands in its divider, or if that is null only in its record. */
  children?: readonly LayerSpec[];
  closed?: boolean;
  groupMode?: string | null;
  compression?: Compression;
  /** Instead of the data of its channels, by their numbers. */
  data?: Readonly<Record<number, Bytes>>;
}

/** Raw, PackBits, deflated, and that with each sample told from the one before. */
export type Compression = 0 | 1 | 2 | 3;
export const MODE = { bitmap: 0, grey: 1, indexed: 2, rgb: 3, cmyk: 4, multichannel: 7, duotone: 8, lab: 9 };

export interface PsdSpec {
  width: number;
  height: number;
  depth?: 1 | 8 | 16 | 32;
  mode?: number;
  isLarge?: boolean;
  palette?: Bytes;
  resources?: Readonly<Record<number, Bytes>>;
  layers?: readonly LayerSpec[];
  /** The number of layers is below 0. */
  isNegative?: boolean;
  /** The block that holds the layers, as with more than 8 bits; '' for none. */
  layersIn?: string;
  /** Blocks of the document. */
  blocks?: Readonly<Record<string, Bytes>>;
  /** The file's own picture, channel by channel. Without one there is nothing. */
  picture?: readonly Samples[];
  pictureCompression?: Compression;
  /** How many channels the header says; as many as `picture` has, or as the colours take. */
  channels?: number;
}

const rowBytes = (width: number, depth: number) => Math.ceil(width * depth / 8);

function bytesOf(px: Samples, width: number, height: number, depth: number): Uint8Array {
  const stride = rowBytes(width, depth), bytes = new Uint8Array(stride * height), view = new DataView(bytes.buffer);
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i++) {
      if (depth === 1) bytes[y * stride + (x >> 3)] |= px[i] ? 128 >> (x & 7) : 0;
      else if (depth === 8) bytes[y * stride + x] = px[i];
      else if (depth === 16) view.setUint16(y * stride + x * 2, px[i]);
      else view.setFloat32(y * stride + x * 4, px[i]);
    }
  }
  return bytes;
}

function predicted(row: Uint8Array, depth: number): Uint8Array {
  if (depth === 16) {
    const out = row.slice(), view = new DataView(out.buffer), from = new DataView(row.buffer, row.byteOffset);
    for (let i = 2; i < row.length; i += 2) view.setUint16(i, from.getUint16(i) - from.getUint16(i - 2));
    return out;
  }
  let apart = row;
  if (depth === 32) {
    const width = row.length / 4;
    apart = Uint8Array.from({ length: row.length }, (_, i) => row[(i % width) * 4 + Math.floor(i / width)]);
  }
  return Uint8Array.from(apart, (v, i) => (i ? v - apart[i - 1] : v));
}

/** Rows of samples as they stand behind the number of their compression, of one channel or several. */
async function compressed(planes: readonly Samples[], width: number, height: number, depth: number, compression: Compression, isLarge: boolean): Promise<Uint8Array> {
  const stride = rowBytes(width, depth), rows = planes.flatMap(px => {
    const bytes = bytesOf(px, width, height, depth);
    return Array.from({ length: height }, (_, y) => bytes.slice(y * stride, (y + 1) * stride));
  });
  if (compression === 0) return joined(rows);
  if (compression === 1) {
    const packed = rows.map(packBitsRow), counts = new Out();
    for (const { length } of packed) if (isLarge) counts.u32(length); else counts.u16(length);
    return joined([counts.parts, ...packed]);
  }
  const all = joined(compression === 3 ? rows.map(row => predicted(row, depth)) : rows);
  return new Uint8Array(await readBlob(await deflate([all as Uint8Array<ArrayBuffer>])));
}

export function joined(parts: readonly Bytes[]): Uint8Array {
  const all = new Uint8Array(parts.reduce((sum, { length }) => sum + length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}

const WIDE = new Set(['LMsk', 'Lr16', 'Lr32', 'Layr', 'Mt16', 'Mt32', 'Mtrn', 'Alph', 'FMsk', 'lnk2', 'FEid', 'FXid', 'PxSD', 'artd']);
const lengthOf = (length: number, isWide: boolean) => (isWide ? new Out().u32(0).u32(length) : new Out().u32(length)).parts;

const block = (key: string, data: Bytes, isLarge: boolean) => {
  const isWide = isLarge && WIDE.has(key);
  return joined([new Out().raw('8BIM').raw(key).parts, lengthOf(data.length + data.length % 2, isWide), data, new Uint8Array(data.length % 2)]);
};

const rectOf = (o: Out, [left, top, right, bottom]: Rect) => o.i32(top).i32(left).i32(bottom).i32(right);

function maskData({ rect, around = 0, flags = 0, density, feather, vectorDensity, vectorFeather, own }: MaskSpec): number[] {
  const looks = [density, feather, vectorDensity, vectorFeather], given = looks.reduce<number>((bits, look, i) => bits | (look === undefined ? 0 : 1 << i), 0);
  const o = rectOf(new Out(), rect).u8(around).u8(flags | (given ? 16 : 0));
  if (own) rectOf(o.u8(own.flags ?? 0).u8(own.around ?? 0), own.rect);
  if (given) {
    o.u8(given);
    looks.forEach((look, i) => { if (look !== undefined) if (i % 2) o.f64(look); else o.u8(look); });
  }
  return (o.length === 18 ? o.zeros(2) : o).parts;
}

/** A layer's record and the data of its channels. */
async function written(layer: LayerSpec, { depth = 8, isLarge = false }: PsdSpec): Promise<{ record: Uint8Array; data: Uint8Array }> {
  const { name = 'Layer', unicode = name, rect = [0, 0, 0, 0], channels = {}, mask, compression = 1, data = {} } = layer;
  const all = new Map<number, Uint8Array>();
  const add = async (id: number, [left, top, right, bottom]: Rect, px?: Samples) => {
    // (Photoshop writes the number even where nothing follows.)
    const rows = px && !data[id] ? await compressed([px], right - left, bottom - top, depth, compression, isLarge) : new Uint8Array(0);
    all.set(id, data[id] ? Uint8Array.from(data[id]) : joined([[0, px ? compression : 0], rows]));
  };
  for (const id of Object.keys(channels).map(Number).sort((a, b) => a - b)) await add(id, rect, channels[id]);
  if (mask) await add(-2, mask.rect, mask.px);
  if (mask?.own) await add(-3, mask.own.rect, mask.own.px);
  const head = rectOf(new Out(), rect).u16(all.size), masked = mask ? maskData(mask) : [], short = Array.from(name.slice(0, 200), c => (c < '\u0100' ? c : '?')).join('');
  for (const [id, { length }] of all) {
    head.i16(id);
    if (isLarge) head.u32(0);
    head.u32(length);
  }
  head.raw('8BIM').raw(layer.mode ?? 'norm').u8(layer.opacity ?? 255).u8(layer.clipped ? 1 : 0).u8(layer.flags ?? 0).u8(0);
  const extra = new Out().u32(masked.length).bytes(masked).u32(layer.ranges?.length ?? 0).bytes(layer.ranges ?? []).pascal(short).zeros(3 - short.length % 4);
  const blocks: Record<string, Bytes> = {
    ...(unicode === null ? {} : { luni: new Out().unicode(unicode).parts }), ...(layer.fill === undefined ? {} : { iOpa: [layer.fill, 0, 0, 0] }), ...layer.blocks,
  };
  const body = joined([extra.parts, ...Object.entries(blocks).map(([key, bytes]) => block(key, bytes, isLarge))]);
  return { record: joined([head.parts, lengthOf(body.length, false), body]), data: joined([...all.values()]) };
}

/** A list as the file has it: the end of a group, what is in it, and then the group. */
const inOrder = (layers: readonly LayerSpec[]): LayerSpec[] => layers.flatMap(layer => {
  const { children, closed, groupMode = 'pass', ...group } = layer;
  if (!children) return [layer];
  const divider = new Out().u32(closed ? 2 : 1);
  if (groupMode !== null) divider.raw('8BIM').raw(groupMode);
  return [
    { name: '</Layer group>', blocks: { lsct: new Out().u32(3).parts } }, ...inOrder(children), { ...group, blocks: { lsct: divider.parts, ...group.blocks } },
  ];
});

async function layerInfo(spec: PsdSpec): Promise<Uint8Array> {
  const layers = [];
  for (const layer of inOrder(spec.layers ?? [])) layers.push(await written(layer, spec));
  const info = joined([new Out().i16(spec.isNegative ? -layers.length : layers.length).parts, ...layers.map(({ record }) => record), ...layers.map(({ data }) => data)]);
  return info.length % 2 ? joined([info, [0]]) : info;
}

const COLOURS: Readonly<Record<number, number>> = { [MODE.rgb]: 3, [MODE.lab]: 3, [MODE.cmyk]: 4 };

/** The bytes of a file. */
export async function writePsd(spec: PsdSpec): Promise<Uint8Array> {
  const { width, height, depth = 8, mode = MODE.rgb, isLarge = false, picture, pictureCompression = 1, resources = {}, palette = [], layers } = spec;
  const head = new Out().raw('8BPS').u16(isLarge ? 2 : 1).zeros(6).u16(spec.channels ?? picture?.length ?? COLOURS[mode] ?? 1).u32(height).u32(width).u16(depth).u16(mode);
  head.u32(palette.length).bytes(palette);
  const listed = new Out();
  for (const [id, bytes] of Object.entries(resources)) listed.raw('8BIM').u16(Number(id)).u16(0).u32(bytes.length).bytes(bytes).zeros(bytes.length % 2);
  head.u32(listed.length).bytes(listed.parts);
  const layersIn = spec.layersIn ?? (depth === 16 ? 'Lr16' : depth === 32 ? 'Lr32' : ''), info = layers ? await layerInfo(spec) : new Uint8Array(0);
  const blocks = { ...(layers && layersIn ? { [layersIn]: info } : {}), ...spec.blocks }, own = layersIn ? new Uint8Array(0) : info;
  const section = layers || spec.blocks ? joined([lengthOf(own.length, isLarge), own, [0, 0, 0, 0], ...Object.entries(blocks).map(([key, bytes]) => block(key, bytes, isLarge))]) : [];
  return joined([
    head.parts, lengthOf(section.length, isLarge), section,
    ...(picture ? [[0, pictureCompression], await compressed(picture, width, height, depth, pictureCompression, isLarge)] : []),
  ]);
}

export const psdFile = async (spec: PsdSpec): Promise<File> => new File([await writePsd(spec) as BlobPart], 'test.psd');

// ── What there is to put in one ─────────────────────────────

const area = ([left, top, right, bottom]: Rect) => (right - left) * (bottom - top);

/** A layer in one colour, with this alpha. */
export const plain = (name: string, rect: Rect, colour: readonly number[], alpha = 255): LayerSpec => ({
  name, rect, channels: { [-1]: new Array(area(rect)).fill(alpha), ...colour.map(v => new Array(area(rect)).fill(v)) },
});

/** The channels of `area` pixels, each of which is as `at` says: its colours and then its alpha. */
export function channelsOf([left, top, right, bottom]: Rect, at: (x: number, y: number) => readonly number[]): number[][] {
  const pixels: (readonly number[])[] = [];
  for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) pixels.push(at(x, y));
  return pixels[0].map((_, i) => pixels.map(pixel => pixel[i]));
}

/** A layer of these pixels. */
export function painted(name: string, rect: Rect, at: (x: number, y: number) => readonly number[]): LayerSpec {
  const channels = channelsOf(rect, at), alpha = channels.pop()!;
  return { name, rect, channels: { [-1]: alpha, ...channels } };
}

/** A colour in settings, 0 to 255 each. */
export const rgbc = (r: number, g: number, b: number): V => obj('RGBC', { 'Rd  ': doub(r), 'Grn ': doub(g), 'Bl  ': doub(b) });

export type Knot = readonly [number, number] | readonly [number, number, number, number, number, number];
export interface PathSpec {
  /** 0 to 3: exclude, add, subtract, intersect; -1 goes with the one before. */
  how?: number;
  /** In pixels: a corner, or the handle before a point, that, and the handle behind it, x first. */
  knots: readonly Knot[];
  isOpen?: boolean;
}

/** The block of an outline on a page of this size. Bits of `flags`: inverted, unlinked, off. */
export function outline(width: number, height: number, paths: readonly PathSpec[], { flags = 0, startsWhole = false } = {}): number[] {
  const o = new Out().u32(3).u32(flags).u16(6).zeros(24).u16(8).u16(startsWhole ? 1 : 0).zeros(22);
  for (const { how = 1, knots, isOpen } of paths) {
    o.u16(isOpen ? 3 : 0).u16(knots.length).i16(how).zeros(20);
    for (const knot of knots) {
      const six = knot.length === 2 ? [...knot, ...knot, ...knot] : knot;
      o.u16(isOpen ? 5 : 2);
      for (let i = 0; i < 6; i += 2) o.i32(Math.round(six[i + 1] / height * 2 ** 24)).i32(Math.round(six[i] / width * 2 ** 24));
    }
  }
  return o.parts;
}

export const box = (left: number, top: number, right: number, bottom: number, how?: number): PathSpec => (
  { how, knots: [[left, top], [right, top], [right, bottom], [left, bottom]] });
