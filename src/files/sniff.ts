// What a file or a stored image says of itself in its first bytes, before
// anything of it is decoded.

import { RAW_HEADER_BYTES, rawImageSize } from '../utils/canvas-helpers.js';
import { MAX_DOCUMENT_SIDE } from '../utils/document-transform.js';

export interface PictureSize {
  kind: 'png' | 'gif' | 'webp' | 'bmp' | 'jpeg' | 'avif';
  width: number;
  height: number;
}

/** Longest header of the kinds whose size stands in one place (WebP's). */
const HEAD_BYTES = 30;
/** How much of a JPEG is read at a time in looking for its size. */
const WINDOW_BYTES = 1 << 16;
/** What an AVIF says of its images is some hundred bytes, and one of its first boxes; more than this isn't read. */
const MAX_META_BYTES = 1 << 20, MAX_BOXES = 64;

/** What the kind of a file is told from. */
const KIND_BYTES = 4096;
/** Kinds of the box that an AVIF or HEIC begins with, which films have too. */
const PICTURE_BRANDS = ['avif', 'avis', 'heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1'];
/** Sizes of the header that says what a bitmap is, by its versions. */
const BITMAP_HEADERS = [12, 40, 52, 56, 64, 108, 124];

const read = async (blob: Blob, at: number, length: number) => new DataView(await blob.slice(at, at + length).arrayBuffer());

/** Whether `text` stands at `at`, a character a byte. */
function says(view: DataView, at: number, text: string): boolean {
  if (at + text.length > view.byteLength) return false;
  for (let i = 0; i < text.length; i++) if (view.getUint8(at + i) !== text.charCodeAt(i)) return false;
  return true;
}

export type FileKind = 'project' | 'psd' | 'brushes' | 'picture' | 'palette';

/**
 * What a file is, by its first bytes, as browsers and phones know neither
 * what a PSD nor what a project is, and rename both. Only of what these don't
 * know is the type asked, or the name, and then only whether to try it as a
 * picture. Null for everything else.
 */
export async function fileKind(file: Blob & { name?: string }): Promise<FileKind | null> {
  const head = await read(file, 0, KIND_BYTES), size = head.byteLength;
  if (size < 4) return null;
  // One of ours that something took for text on the way is still one, and damaged.
  if (says(head, 0, '\x89KTC')) return 'project';
  if (says(head, 0, '8BPS')) return size >= 6 && [1, 2].includes(head.getUint16(4)) ? 'psd' : null;
  if (isPicture(head)) return 'picture';
  if (isBrushes(head)) return 'brushes';
  // (Photoshop's own kind of these has nothing to be known by.)
  if (says(head, 0, 'ASEF') || says(head, 0, 'GIMP Palette') || says(head, 0, '\xef\xbb\xbfGIMP Palette')) return 'palette';
  return file.type.startsWith('image/') || /\.svg$/i.test(file.name ?? '') ? 'picture' : null;
}

function isPicture(head: DataView): boolean {
  return says(head, 0, '\x89PNG') || says(head, 0, '\xff\xd8\xff') || says(head, 0, 'GIF8')
    || (says(head, 0, 'RIFF') && says(head, 8, 'WEBP'))
    || (says(head, 0, 'BM') && head.byteLength >= 18 && BITMAP_HEADERS.includes(head.getUint32(14, true)))
    || (says(head, 4, 'ftyp') && PICTURE_BRANDS.some(brand => says(head, 8, brand)))
    || isSvg(head);
}

/** Drawing programs put a declaration and a comment before it. (A page of HTML can have one in it.) */
function isSvg(head: DataView): boolean {
  const text = new TextDecoder().decode(head);
  return !text.includes('\0') && /<svg[\s>]/i.test(text) && !/<html[\s>]/i.test(text);
}

/** Photoshop's .abr: the old kind with its number of brushes and the type of the first, the newer one with a block of a kind that has a name. */
function isBrushes(head: DataView): boolean {
  if (head.byteLength < 8) return false;
  const version = head.getUint16(0);
  return version === 1 || version === 2 ? head.getUint16(2) > 0 && [1, 2].includes(head.getUint16(4))
    : version >= 6 && version <= 10 && says(head, 4, '8BIM');
}

/**
 * A picture's size by its header, without decoding it: a file of 100 KB may
 * hold one that takes gigabytes. It is as stored, before any turn that the
 * file asks for. Null for a kind that isn't known here, and for a header that
 * doesn't say.
 */
export async function pictureSize(blob: Blob): Promise<PictureSize | null> {
  const head = await read(blob, 0, HEAD_BYTES);
  const size = head.byteLength < 4 ? null
    : says(head, 0, '\x89PNG\r\n\x1a\n') ? pngSize(head)
    : says(head, 0, 'GIF8') ? gifSize(head)
    : says(head, 0, 'RIFF') && says(head, 8, 'WEBP') ? webpSize(head)
    : says(head, 0, 'BM') ? bmpSize(head)
    : says(head, 0, '\xff\xd8\xff') ? await jpegSize(blob)
    : says(head, 4, 'ftyp') ? await avifSize(blob)
    : null;
  return size && size.width > 0 && size.height > 0 ? size : null;
}

/** The size of a layer's or a patch's stored image, raw or a PNG; null for what is neither, or larger than any layer. */
export async function storedImageSize(blob: Blob): Promise<{ width: number; height: number } | null> {
  const raw = rawImageSize(await read(blob, 0, RAW_HEADER_BYTES));
  if (raw) return raw;
  const picture = await pictureSize(blob);
  return picture?.kind === 'png' && Math.max(picture.width, picture.height) <= MAX_DOCUMENT_SIDE ? picture : null;
}

function pngSize(head: DataView): PictureSize | null {
  return head.byteLength >= 24 && says(head, 12, 'IHDR') ? { kind: 'png', width: head.getUint32(16), height: head.getUint32(20) } : null;
}

function gifSize(head: DataView): PictureSize | null {
  return head.byteLength >= 10 ? { kind: 'gif', width: head.getUint16(6, true), height: head.getUint16(8, true) } : null;
}

function webpSize(head: DataView): PictureSize | null {
  if (head.byteLength < HEAD_BYTES) return null;
  const threeBytes = (at: number) => head.getUint16(at, true) + (head.getUint8(at + 2) << 16);
  if (says(head, 12, 'VP8X')) return { kind: 'webp', width: threeBytes(24) + 1, height: threeBytes(27) + 1 };
  if (says(head, 12, 'VP8L')) {
    const bits = head.getUint32(21, true);
    return { kind: 'webp', width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  return says(head, 12, 'VP8 ')
    ? { kind: 'webp', width: head.getUint16(26, true) & 0x3fff, height: head.getUint16(28, true) & 0x3fff } : null;
}

function bmpSize(head: DataView): PictureSize | null {
  if (head.byteLength < 26) return null;
  // The oldest header has sides of 16 bits; a negative height says that the rows go downwards.
  return head.getUint32(14, true) === 12
    ? { kind: 'bmp', width: head.getUint16(18, true), height: head.getUint16(20, true) }
    : { kind: 'bmp', width: Math.abs(head.getInt32(18, true)), height: Math.abs(head.getInt32(22, true)) };
}

/** By its markers, past whatever segments (a camera's, colour profiles) stand before the frame's. */
async function jpegSize(blob: Blob): Promise<PictureSize | null> {
  let from = 0, view = await read(blob, 0, WINDOW_BYTES);
  for (let at = 2; at + 9 <= blob.size;) {
    if (at + 9 > from + view.byteLength) view = await read(blob, from = at, WINDOW_BYTES);
    const o = at - from, marker = view.getUint8(o + 1);
    if (view.getUint8(o) !== 0xff || marker === 0xff || marker === 0) at++; // decoders skip what is no marker, too
    else if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) at += 2; // stands alone
    else if (marker === 0xd9 || marker === 0xda) return null;
    else if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { kind: 'jpeg', width: view.getUint16(o + 7), height: view.getUint16(o + 5) };
    } else at += 2 + view.getUint16(o + 2);
  }
  return null;
}

/** By the sizes of the images in it (`ispe`), of which the largest is the whole one, whose tiles have a size of their own. */
async function avifSize(blob: Blob): Promise<PictureSize | null> {
  for (let at = 0, boxes = 0; at + 8 <= blob.size && boxes < MAX_BOXES; boxes++) {
    const head = await read(blob, at, 16), box = boxAt(head, 0, blob.size - at);
    if (!box) return null;
    if (box.type !== 'meta') {
      at += box.size;
      continue;
    }
    const meta = await read(blob, at, Math.min(box.size, MAX_META_BYTES));
    let largest: PictureSize | null = null;
    const search = (start: number, end: number, ...into: string[]) => {
      for (let child; (child = boxAt(meta, start, end - start)); start += child.size) {
        const inside = start + child.head;
        if (child.type === into[0]) search(inside, start + child.size, ...into.slice(1));
        if (into.length || child.type !== 'ispe' || inside + 12 > meta.byteLength) continue;
        const width = meta.getUint32(inside + 4), height = meta.getUint32(inside + 8);
        if (!largest || width * height > largest.width * largest.height) largest = { kind: 'avif', width, height };
      }
    };
    search(box.head + 4, meta.byteLength, 'iprp', 'ipco'); // past the version and flags that this box has
    return largest;
  }
  return null;
}

/** The box that begins at `at`, of the `room` bytes there are: its kind, its size with its head, and that head's. */
function boxAt(view: DataView, at: number, room: number): { type: string; size: number; head: number } | null {
  if (room < 8 || at + 8 > view.byteLength) return null;
  const type = String.fromCharCode(...[4, 5, 6, 7].map(i => view.getUint8(at + i)));
  let size = view.getUint32(at), head = 8;
  if (size === 0) size = room;
  else if (size === 1) {
    if (at + 16 > view.byteLength) return null;
    size = Number(view.getBigUint64(at + 8));
    head = 16;
  }
  return size >= head && size <= room ? { type, size, head } : null;
}
