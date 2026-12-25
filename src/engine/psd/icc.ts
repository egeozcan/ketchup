// Colour profiles, as far as they are made of curves, with a matrix for RGB:
// Adobe RGB, Display P3, ProPhoto, and the greys of Photoshop (Dot Gain, Gray
// Gamma). Those made of tables, as for print, aren't read.

import { ByteReader } from '../adobe/reader.js';
import { AdobeParseError } from '../adobe/errors.js';
import { ByteWriter } from '../adobe/writer.js';

export interface CurveProfile {
  kind: 'curves';
  /** What it calls itself; empty if it doesn't. */
  name: string;
  /** For grey one curve, for RGB one each, from a colour's number (0 to 1) to its light. */
  curves: readonly ((v: number) => number)[];
  /** From the light of its three colours to that of sRGB's, row after row; none for grey. */
  matrix: readonly number[] | null;
}

/** What a file's profile is here: taken as sRGB if it is as good as that, and 'unread' if it is of tables or damaged. */
export type Profile = 'srgb' | CurveProfile | { kind: 'unread'; name: string };

/** From light to sRGB's number, 0 to 1. */
export const encoded = (light: number): number => (light <= 0.0031308 ? Math.max(0, light) * 12.92 : Math.min(1, 1.055 * light ** (1 / 2.4) - 0.055));

/** From the XYZ of a profile, which is for the light of D50, to sRGB's three: the inverse of what sRGB's own profile has. */
const FROM_XYZ = [3.1338561, -1.6168667, -0.4906146, -0.9787684, 1.9161415, 0.033454, 0.0719453, -0.2289914, 1.4052427];
/** The colour that Lab's numbers (0 to 100, and about -128 to 127) stand for, as sRGB's, 0 to 1. */
export function fromLab(l: number, a: number, b: number): [number, number, number] {
  const y = (l + 16) / 116, light = (t: number) => (t > 6 / 29 ? t ** 3 : 3 * (6 / 29) ** 2 * (t - 4 / 29));
  // White is the light of D50.
  const xyz = [0.9642 * light(y + a / 500), light(y), 0.8249 * light(y - b / 200)];
  return [0, 3, 6].map(i => encoded(FROM_XYZ[i] * xyz[0] + FROM_XYZ[i + 1] * xyz[1] + FROM_XYZ[i + 2] * xyz[2])) as [number, number, number];
}

/** Up to so many levels of 255 off, a profile is as good as sRGB: some write that in a hundred ways. */
const NEAR_ENOUGH = 2;

/** A colour of the profile (0 to 1, three alike of a grey) as sRGB's. */
export function convert({ curves, matrix }: CurveProfile, [r, g, b]: readonly number[]): [number, number, number] {
  if (!matrix) {
    const grey = encoded(curves[0](r));
    return [grey, grey, grey];
  }
  const light = [curves[0](r), curves[1](g), curves[2](b)];
  return [0, 3, 6].map(i => encoded(matrix[i] * light[0] + matrix[i + 1] * light[1] + matrix[i + 2] * light[2])) as [number, number, number];
}

export function readProfile(bytes: Uint8Array): Profile {
  let name = '';
  try {
    const tags = readTags(bytes), space = String.fromCharCode(...bytes.subarray(16, 20));
    name = readName(bytes, tags.get('desc'));
    if (space !== 'RGB ' && space !== 'GRAY' || [...tags.keys()].some(tag => tag.startsWith('A2B'))) return { kind: 'unread', name };
    const profile: CurveProfile = {
      kind: 'curves', name,
      curves: (space === 'GRAY' ? ['kTRC'] : ['rTRC', 'gTRC', 'bTRC']).map(tag => readCurve(bytes, tags.get(tag))),
      matrix: space === 'GRAY' ? null : toSrgb(['rXYZ', 'gXYZ', 'bXYZ'].map(tag => readXyz(bytes, tags.get(tag)))),
    };
    return isSrgb(profile) ? 'srgb' : profile;
  } catch (err) {
    if (err instanceof AdobeParseError) return { kind: 'unread', name };
    throw err;
  }
}

function readTags(bytes: Uint8Array): Map<string, number> {
  const r = new ByteReader(bytes, 0), tags = new Map<string, number>();
  r.seek(Math.min(128, bytes.length));
  for (let i = Math.min(100, r.u32()); i > 0; i--) {
    const tag = r.fourCC();
    tags.set(tag, r.u32());
    r.skip(4);
  }
  return tags;
}

/** A reader at a tag's data, behind the four letters that say of what type it is and four of nothing. */
function at(bytes: Uint8Array, place: number | undefined): { type: string; r: ByteReader } {
  if (place === undefined) throw new AdobeParseError('A profile lacks a part.');
  const r = new ByteReader(bytes);
  r.seek(place);
  const type = r.fourCC();
  r.skip(4);
  return { type, r };
}

function readName(bytes: Uint8Array, place: number | undefined): string {
  if (place === undefined) return '';
  const { type, r } = at(bytes, place);
  let name = '';
  if (type === 'desc') {
    const length = Math.min(r.u32(), 200);
    name = String.fromCharCode(...r.bytes(length));
  } else if (type === 'mluc' && r.u32() > 0) {
    // The first language there is.
    r.skip(8);
    const length = Math.min(r.u32(), 400), text = new ByteReader(bytes);
    text.seek(place + r.u32());
    for (let i = 0; i < length >> 1; i++) name += String.fromCharCode(text.u16());
  }
  return name.replace(/\0[^]*/, '').trim();
}

function readXyz(bytes: Uint8Array, place: number | undefined): number[] {
  const { r } = at(bytes, place);
  return [r.i32(), r.i32(), r.i32()].map(v => v / 65536);
}

/** The matrix of the profile's three colours, seen as sRGB's. */
const toSrgb = (colours: readonly number[][]): number[] => [0, 3, 6].flatMap(row => (
  colours.map(xyz => FROM_XYZ[row] * xyz[0] + FROM_XYZ[row + 1] * xyz[1] + FROM_XYZ[row + 2] * xyz[2])));

const within = (v: number) => (v > 0 ? Math.min(1, v) : 0);

function readCurve(bytes: Uint8Array, place: number | undefined): (v: number) => number {
  const { type, r } = at(bytes, place);
  if (type === 'curv') {
    const count = r.u32();
    if (count === 0) return v => v;
    if (count === 1) {
      const gamma = r.u16() / 256;
      return v => v ** gamma;
    }
    r.need(count * 2);
    const points = Float64Array.from({ length: count }, () => r.u16() / 65535);
    return v => {
      const x = within(v) * (count - 1), i = Math.min(count - 2, Math.floor(x));
      return points[i] + (points[i + 1] - points[i]) * (x - i);
    };
  }
  const kind = r.u16(), length = type === 'para' ? [1, 3, 4, 5, 7][kind] : undefined;
  if (length === undefined) throw new AdobeParseError('A profile has a curve of an unknown kind.');
  r.skip(2);
  const [g, a = 1, b = 0, c = 0, d = 0, e = 0, f = 0] = Array.from({ length }, () => r.i32() / 65536);
  const power = (v: number) => Math.max(0, a * v + b) ** g;
  switch (kind) {
    case 0: return v => v ** g;
    case 1: return v => (a * v + b >= 0 ? power(v) : 0);
    case 2: return v => (a * v + b >= 0 ? power(v) : 0) + c;
    case 3: return v => (v >= d ? power(v) : c * v);
    default: return v => (v >= d ? power(v) + e : c * v + f);
  }
}

/** Whether no colour comes out more than `NEAR_ENOUGH` levels from where it was. */
function isSrgb(profile: CurveProfile): boolean {
  const steps = profile.matrix ? 16 : 1, isNear = (colour: number[]) => (
    convert(profile, colour).every((v, i) => Math.abs(Math.round(v * 255) - Math.round(colour[i] * 255)) <= NEAR_ENOUGH));
  for (let level = 0; level < 256; level++) if (!isNear([level / 255, level / 255, level / 255])) return false;
  if (steps > 1) {
    for (let i = 0; i < steps ** 3; i++) {
      if (!isNear([i % steps, Math.floor(i / steps) % steps, Math.floor(i / steps ** 2)].map(v => v / (steps - 1)))) return false;
    }
  }
  return true;
}

// ── The one that is written ───────────────────────────────

/** The light of D50, and that of sRGB's three colours in it, as XYZ. */
const D50 = [0.9642, 1, 0.8249], PRIMARIES = [[0.43607, 0.22249, 0.01392], [0.38515, 0.71687, 0.09708], [0.14307, 0.06061, 0.7141]];
/** From sRGB's number, 0 to 1, to light. */
const decoded = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

/** sRGB as a profile, which says what the colours of a file are to programs that go by such. */
export function srgbProfile(): Uint8Array {
  const tag = (type: string, write: (w: ByteWriter) => void) => {
    const w = new ByteWriter();
    w.text(type);
    w.u32(0);
    write(w);
    w.pad(4);
    return w.done();
  };
  const xyz = (values: readonly number[]) => tag('XYZ ', w => w.i32(...values.map(v => Math.round(v * 65536))));
  const [red, green, blue] = PRIMARIES.map(xyz);
  const curve = tag('curv', w => {
    w.u32(1024);
    for (let i = 0; i < 1024; i++) w.u16(Math.round(decoded(i / 1023) * 65535));
  });
  const name = tag('desc', w => {
    w.u32(5);
    w.text('sRGB\0');
    // The same in Unicode and for old Macs: not given.
    w.bytes(new Uint8Array(78));
  });
  const tags: readonly [string, Uint8Array][] = [
    ['desc', name], ['cprt', tag('text', w => w.text('Public domain\0'))], ['wtpt', xyz(D50)],
    ['rXYZ', red], ['gXYZ', green], ['bXYZ', blue], ['rTRC', curve], ['gTRC', curve], ['bTRC', curve],
  ];
  const w = new ByteWriter(), data = [...new Set(tags.map(([, bytes]) => bytes))], places = new Map<Uint8Array, number>();
  let end = 128 + 4 + 12 * tags.length;
  for (const bytes of data) {
    places.set(bytes, end);
    end += bytes.length;
  }
  w.u32(end, 0, 0x02100000);
  w.text('mntrRGB XYZ ');
  // When it was made, and by what, which is nobody's business.
  w.u16(2025, 1, 1, 0, 0, 0);
  w.text('acsp');
  w.bytes(new Uint8Array(28));
  w.i32(...D50.map(v => Math.round(v * 65536)));
  w.bytes(new Uint8Array(48));
  w.u32(tags.length);
  for (const [key, bytes] of tags) {
    w.text(key);
    w.u32(places.get(bytes)!, bytes.length);
  }
  data.forEach(bytes => w.bytes(bytes));
  return w.done();
}
