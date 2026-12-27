// From the colours of a file to those of the app, which are sRGB in 8 bits.

import { encoded, fromInks, type Rgb } from '../adobe/colours.js';
import { convert, readProfile, type CurveProfile, type Profile } from './icc.js';
import { RESOURCE, type PsdStructure } from './read.js';

/** The samples of a channel: 0 to 255, or to 65535 where the file has 16 or 32 bits, of which what is over white is cut off. */
export type Plane = Uint8Array | Uint16Array;

/** From light to a level of sRGB, by which it is looked up. */
const LIGHTS = 16384;
let levelOfLight: Uint8Array | undefined;

/** A colour's number from 0 to 1 as the app has it. */
export const levelOf = (share: number) => Math.round(Math.min(1, Math.max(0, share)) * 255);

/** How the colours of a file are read. */
export class FileColours {
  /** How many channels have colours. */
  readonly count: number;
  /** What the numbers are: of an indexed file 'rgb', though it holds places in a table. */
  readonly space: 'grey' | 'rgb' | 'print';
  readonly profile: Profile;
  /** The highest sample a plane has. */
  readonly most: number;
  /** Of 32 bits per colour the numbers are the light itself, unless a profile says otherwise. */
  readonly isLinear: boolean;
  private _indexed: { palette: Uint8Array; seeThrough: number } | null = null;
  /** The level that a sample comes to by itself; none where the three depend on each other. */
  private _levels: Uint8Array | null = null;
  /** The light of each colour's samples, where there is a matrix. */
  private _lights: Float32Array[] = [];

  constructor({ header: { depth, mode }, palette, resources }: PsdStructure) {
    this.space = mode === 'cmyk' ? 'print' : mode === 'rgb' || mode === 'indexed' ? 'rgb' : 'grey';
    this.count = mode === 'cmyk' ? 4 : mode === 'rgb' ? 3 : 1;
    this.most = depth > 8 ? 65535 : 255;
    this.isLinear = depth === 32;
    const icc = resources.get(RESOURCE.icc), index = resources.get(RESOURCE.transparentIndex);
    // One for print is too large to be of curves, and what is done to inks is the same whatever it says.
    this.profile = this.space === 'print' || icc === undefined || mode === 'indexed' ? 'srgb'
      : icc === null ? { kind: 'unread', name: '' } : readProfile(icc);
    if (mode === 'indexed') {
      this._indexed = { palette, seeThrough: index && index.length >= 2 ? index[0] * 256 + index[1] : -1 };
    } else if (this.space !== 'print') {
      const profile = this.curves, samples = this.most + 1;
      if (profile?.matrix) {
        this._lights = profile.curves.map(curve => Float32Array.from({ length: samples }, (_, v) => curve(v / this.most)));
        levelOfLight ??= Uint8Array.from({ length: LIGHTS + 1 }, (_, i) => Math.round(encoded(i / LIGHTS) * 255));
      } else {
        this._levels = Uint8Array.from({ length: samples }, (_, v) => levelOf(this.exact(v / this.most)));
      }
    }
  }

  /** The profile that the colours are converted from, if there is one and it can be read. */
  get curves(): CurveProfile | null {
    return typeof this.profile === 'object' && this.profile.kind === 'curves' ? this.profile : null;
  }

  /** A colour of the file (0 to 1 each, one or three of them) as the app has it, 0 to 255. */
  colour(numbers: readonly number[]): Rgb {
    const [r, g = r, b = r] = numbers.map(v => Math.min(1, Math.max(0, v)));
    const { curves } = this;
    return (curves ? convert(curves, [r, g, b]) : [r, g, b].map(v => this.exact(v))).map(levelOf) as Rgb;
  }

  /** Whether a pixel of an indexed file is the colour that stands for nothing. */
  isSeeThrough(sample: number): boolean {
    return sample === this._indexed?.seeThrough;
  }

  /** Writes the colours of `length` pixels into `out` as RGBA, from its pixel `to` on, and leaves alpha as it is. */
  paint(planes: readonly Plane[], length: number, out: Uint8ClampedArray, to: number) {
    // (Behind the colours there may be an alpha.)
    const { _levels: levels, most, count } = this, [p, q, s] = count === 1 ? [planes[0], planes[0], planes[0]] : planes;
    if (this._indexed) {
      const { palette } = this._indexed;
      for (let i = 0, o = to * 4; i < length; i++, o += 4) {
        out[o] = palette[p[i]];
        out[o + 1] = palette[256 + p[i]];
        out[o + 2] = palette[512 + p[i]];
      }
    } else if (levels) {
      for (let i = 0, o = to * 4; i < length; i++, o += 4) {
        out[o] = levels[p[i]];
        out[o + 1] = levels[q[i]];
        out[o + 2] = levels[s[i]];
      }
    } else if (this.space === 'print') {
      const k = planes[3];
      let [c0, m0, y0, k0] = [-1, -1, -1, -1], [r, g, b] = [0, 0, 0];
      for (let i = 0, o = to * 4; i < length; i++, o += 4) {
        // Most pixels are as the one before, and this takes a while.
        if (p[i] !== c0 || q[i] !== m0 || s[i] !== y0 || k[i] !== k0) {
          [c0, m0, y0, k0] = [p[i], q[i], s[i], k[i]];
          // The highest sample is no ink.
          [r, g, b] = fromInks(1 - c0 / most, 1 - m0 / most, 1 - y0 / most, 1 - k0 / most).map(levelOf);
        }
        out[o] = r;
        out[o + 1] = g;
        out[o + 2] = b;
      }
    } else {
      const m = this.curves!.matrix!, [red, green, blue] = this._lights, table = levelOfLight!;
      const level = (light: number) => table[light <= 0 ? 0 : light >= 1 ? LIGHTS : Math.round(light * LIGHTS)];
      for (let i = 0, o = to * 4; i < length; i++, o += 4) {
        const r = red[p[i]], g = green[q[i]], b = blue[s[i]];
        out[o] = level(m[0] * r + m[1] * g + m[2] * b);
        out[o + 1] = level(m[3] * r + m[4] * g + m[5] * b);
        out[o + 2] = level(m[6] * r + m[7] * g + m[8] * b);
      }
    }
  }

  /** What a number (0 to 1) comes to where the others don't matter, as they do for a profile of RGB. */
  exact(v: number): number {
    const { curves } = this;
    return curves ? encoded(curves.curves[0](v)) : this.isLinear ? encoded(v) : v;
  }
}
