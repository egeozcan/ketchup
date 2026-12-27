// Palettes in the files of other programs: GIMP's .gpl, which Krita and
// Inkscape have too, Adobe's .ase and Photoshop's .aco. To be loaded only by
// `loadPart`, so nothing outside may import more than types from here.

import { fromInks, fromLab } from '../engine/adobe/colours.js';
import { AdobeParseError } from '../engine/adobe/errors.js';
import { ByteReader } from '../engine/adobe/reader.js';
import { ByteWriter } from '../engine/adobe/writer.js';
import type { Palette, PaletteColour } from '../storage/types.js';
import { hexOf, parseHex, rgbOf, rgbOfHsv, type Rgb } from '../utils/colour.js';
import { MAX_COLOURS, cleanName } from '../utils/palettes.js';
import { DAMAGED, FileProblem, quoted } from './file-problem.js';

/** A file of a thousand colours has some 50 KB. */
const MAX_BYTES = 1 << 20;

export const NO_PALETTE = "This isn't a palette that Ketchup can read. It reads .gpl, .ase and .aco files.";
export const NO_COLOURS = 'There are no colours in this file.';
export const TOO_LARGE = 'This file is too large to be a palette.';
export const CONVERTED = 'Some colours were converted and may look slightly different.';
export const ENDS_EARLY = 'The file ends too early: some colours or names are missing.';
export const unread = (count: number): string => `${count === 1 ? 'One colour' : `${count} colours`} can't be read and ${count === 1 ? 'is' : 'are'} left out.`;
export const cutShort = (name: string): string => `Only the first ${MAX_COLOURS} colours of ${quoted(name)} are taken.`;

export type FilePalette = Pick<Palette, 'name' | 'colours'>;

export interface PaletteFile {
  /** At least one, and at least one colour in each. */
  palettes: FilePalette[];
  /** What the person should know of it, in sentences. */
  notes: string[];
}

interface FoundPalette {
  name: string;
  colours: PaletteColour[];
  isCut: boolean;
}

/** What has been found by now. */
class Found {
  private _palettes: FoundPalette[] = [];
  /** Which the colours go to. */
  private _open: FoundPalette | null = null;
  /** The one of those that are in no group. */
  private _loose: FoundPalette | null = null;
  isConverted = false;
  endsEarly = false;
  unread = 0;

  constructor(private _fileName: string) {}

  /** Another palette, which the colours from here on go to. */
  begin(name: string): FoundPalette {
    this._open = { name: cleanName(name) || this._fileName, colours: [], isCut: false };
    this._palettes.push(this._open);
    return this._open;
  }

  /** That one is over. */
  end() {
    this._open = null;
  }

  add(rgb: Rgb, called: string) {
    const palette = this._open ??= this._loose ??= this.begin(''), hex = hexOf(...rgb), name = cleanName(called);
    // What GIMP, and what this, calls one without a name.
    const isUnnamed = !name || name === 'Untitled' || parseHex(name) === hex;
    if (palette.colours.length < MAX_COLOURS) palette.colours.push(isUnnamed ? { hex } : { hex, name });
    else palette.isCut = true;
  }

  /** A colour that isn't sRGB. */
  addConverted(shares: readonly number[], name: string) {
    this.isConverted = true;
    this.add(shares.map(levelOf) as unknown as Rgb, name);
  }

  done(): PaletteFile {
    const palettes = this._palettes.filter(({ colours }) => colours.length);
    if (!palettes.length) throw new FileProblem(this.unread || this.endsEarly ? DAMAGED : NO_COLOURS);
    return {
      palettes: palettes.map(({ name, colours }) => ({ name, colours })),
      notes: [
        ...(this.isConverted ? [CONVERTED] : []), ...(this.unread ? [unread(this.unread)] : []), ...(this.endsEarly ? [ENDS_EARLY] : []),
        ...palettes.filter(({ isCut }) => isCut).map(({ name }) => cutShort(name)),
      ],
    };
  }
}

/** A share of 1 as a byte; of what is no number, none. */
const levelOf = (share: number): number => Math.round(255 * (share > 0 ? Math.min(1, share) : 0));

const startsWith = (bytes: Uint8Array, text: string, from = 0): boolean => [...text].every((letter, i) => bytes[from + i] === letter.charCodeAt(0));

/**
 * The palettes of a file, by what its bytes say. `name` is the file's own,
 * without the extension, for what has none. Colours are taken as sRGB; those
 * for print and of Lab are converted, as nearly as goes without a profile.
 */
export async function readPaletteFile(file: Blob, name: string): Promise<PaletteFile> {
  if (file.size > MAX_BYTES) throw new FileProblem(TOO_LARGE);
  const bytes = new Uint8Array(await file.arrayBuffer()), found = new Found(cleanName(name) || 'Palette');
  // Some editors put a mark in front of text.
  const text = startsWith(bytes, '\xef\xbb\xbf') ? 3 : 0;
  if (startsWith(bytes, 'GIMP Palette', text)) readGpl(bytes.subarray(text), found);
  else if (startsWith(bytes, 'ASEF')) readAse(new ByteReader(bytes, 4), found);
  else readAco(new ByteReader(bytes), found);
  return found.done();
}

// ── GIMP ──────────────────────────────────────────────────────

function readGpl(bytes: Uint8Array, found: Found) {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder('windows-1252').decode(bytes); // by older programs
  }
  const colours: { rgb: Rgb; name: string }[] = [];
  let name = '', hasAlpha = false;
  for (const line of text.split(/\r\n?|\n/).slice(1).map(line => line.trim())) {
    if (!line || line.startsWith('#')) continue;
    const [, key, value] = /^(Name|Columns|Channels):\s*(.*)$/.exec(line) ?? [];
    if (key && !colours.length) {
      if (key === 'Name') name = value;
      // Aseprite's have a fourth number.
      if (key === 'Channels') hasAlpha = value === 'RGBA';
      continue;
    }
    const [, r, g, b, rest = ''] = /^(\d+)\s+(\d+)\s+(\d+)(?:\s+(.*))?$/.exec(line) ?? [];
    if (r === undefined) found.unread++;
    else colours.push({ rgb: [r, g, b].map(n => Math.min(255, Number(n))) as unknown as Rgb, name: hasAlpha ? rest.replace(/^\d+\s*/, '') : rest });
  }
  found.begin(name);
  for (const { rgb, name } of colours) found.add(rgb, name);
}

/** What a colour without a name is called where other programs show one. */
const nameIn = ({ hex, name }: PaletteColour) => name ?? hex;

export function gplOf({ name, colours }: FilePalette): string {
  // (As many in a row as the picker has.)
  return `GIMP Palette\nName: ${name}\nColumns: 9\n#\n${
    colours.map(colour => `${rgbOf(colour.hex).map(n => String(n).padStart(3)).join(' ')}\t${nameIn(colour)}\n`).join('')}`;
}

// ── Adobe Swatch Exchange ─────────────────────────────────────

const GROUP_START = 0xc001, GROUP_END = 0xc002, COLOUR = 0x0001;

/** A text with its length in two bytes in front, of which a zero at the end is one. */
function textOf(reader: ByteReader): string {
  const letters = Array.from({ length: reader.u16() }, () => String.fromCharCode(reader.u16()));
  return letters.join('').replace(/\0+$/, '');
}

function readAse(reader: ByteReader, found: Found) {
  let blocks = 0, wanted = 1;
  try {
    reader.skip(4); // the version, which there is one of
    wanted = reader.u32();
    // (Some count otherwise. What there is counts.)
    for (; reader.remaining; blocks++) {
      const type = reader.u16(), block = reader.slice(reader.u32());
      if (type === GROUP_START) found.begin(textOf(block));
      else if (type === GROUP_END) found.end();
      else if (type === COLOUR) readAseColour(block, found);
    }
  } catch (err) {
    if (!(err instanceof AdobeParseError)) throw err;
  }
  found.endsEarly = blocks < wanted;
}

function readAseColour(block: ByteReader, found: Found) {
  try {
    const name = textOf(block), model = block.fourCC().trim().toUpperCase(), numbers = (n: number) => Array.from({ length: n }, () => block.f32());
    if (model === 'RGB') found.add(numbers(3).map(levelOf) as unknown as Rgb, name);
    else if (model === 'GRAY') found.add(Array(3).fill(levelOf(block.f32())) as unknown as Rgb, name);
    else if (model === 'CMYK') {
      const [c, m, y, k] = numbers(4);
      found.addConverted(fromInks(c, m, y, k), name);
    } else if (model === 'LAB') {
      const [l, a, b] = numbers(3);
      found.addConverted(fromLab(l * 100, a, b), name);
    } else found.unread++;
  } catch (err) {
    if (!(err instanceof AdobeParseError)) throw err;
    found.unread++;
  }
}

export function aseOf({ name, colours }: FilePalette): Uint8Array<ArrayBuffer> {
  const w = new ByteWriter();
  const text = (text: string) => {
    w.u16(text.length + 1);
    for (let i = 0; i < text.length; i++) w.u16(text.charCodeAt(i));
    w.u16(0);
  };
  w.text('ASEF');
  w.u16(1, 0);
  w.u32(colours.length + 2);
  w.u16(GROUP_START);
  w.section(() => text(name));
  for (const colour of colours) {
    w.u16(COLOUR);
    w.section(() => {
      text(nameIn(colour));
      w.text('RGB ');
      w.f32(...rgbOf(colour.hex).map(n => n / 255));
      w.u16(2); // an ordinary one: neither global nor a spot colour
    });
  }
  w.u16(GROUP_END);
  w.section(() => {});
  return w.done();
}

// ── Photoshop ─────────────────────────────────────────────────

interface AcoColour {
  space: number;
  numbers: number[];
  name: string;
}

const MOST_LETTERS = 1024;

/** The colours of version 1, or of 2, which have names, and whether all of them are there. */
function readAcoColours(reader: ByteReader, version: number): { colours: AcoColour[]; isWhole: boolean } {
  const colours: AcoColour[] = [];
  let count = 1;
  try {
    count = reader.u16();
    while (colours.length < count) {
      const space = reader.u16(), numbers = [reader.u16(), reader.u16(), reader.u16(), reader.u16()];
      colours.push({ space, numbers, name: version === 2 ? reader.unicode(MOST_LETTERS) : '' });
    }
  } catch (err) {
    if (!(err instanceof AdobeParseError)) throw err;
  }
  return { colours, isWhole: colours.length === count };
}

/** Of 16 bits. Photoshop writes 257 times a byte, others 256 times; each comes back. */
const byteOf = (n: number): number => (n % 256 ? Math.round(n / 257) : n / 256);

/** It has all colours without names first, for older programs, and then once more with them. */
function readAco(reader: ByteReader, found: Found) {
  if (reader.remaining < 4) throw new FileProblem(NO_PALETTE);
  const version = reader.u16();
  if (version !== 1 && version !== 2) throw new FileProblem(NO_PALETTE);
  let { colours, isWhole } = readAcoColours(reader, version);
  // Other files begin with these numbers too, brushes for one, but don't go on like that.
  const goesOn = version === 1 && reader.remaining >= 2;
  if (!isWhole || !colours.length || (goesOn && reader.u16() !== 2)) throw new FileProblem(NO_PALETTE);
  if (goesOn) {
    const named = readAcoColours(reader, 2);
    found.endsEarly = !named.isWhole;
    if (named.colours.length >= colours.length) ({ colours } = named);
    else colours = colours.map((colour, i) => ({ ...colour, name: named.colours[i]?.name ?? '' }));
  }
  for (const { space, numbers: [w, x, y, z], name } of colours) {
    if (space === 0) found.add([byteOf(w), byteOf(x), byteOf(y)], name);
    else if (space === 1) found.add(rgbOfHsv({ h: w / 65535 * 360, s: x / 65535, v: y / 65535 }), name);
    // The highest number is no ink.
    else if (space === 2) found.addConverted(fromInks(1 - w / 65535, 1 - x / 65535, 1 - y / 65535, 1 - z / 65535), name);
    else if (space === 7) found.addConverted(fromLab(w / 100, signed(x) / 100, signed(y) / 100), name);
    // Of black ink, in hundredths of a per cent.
    else if (space === 8) found.add(Array(3).fill(levelOf(1 - w / 10000)) as unknown as Rgb, name);
    else found.unread++;
  }
}

const signed = (n: number): number => (n > 32767 ? n - 65536 : n);
