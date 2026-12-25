// From the colours of a file to those of the app, which are sRGB in 8 bits.

import { convert, encoded, readProfile, type CurveProfile, type Profile } from './icc.js';
import { RESOURCE, type PsdStructure } from './read.js';

/** The samples of a channel: 0 to 255, or to 65535 where the file has 16 or 32 bits, of which what is over white is cut off. */
export type Plane = Uint8Array | Uint16Array;
export type Rgb = [number, number, number];

/** From light to a level of sRGB, by which it is looked up. */
const LIGHTS = 16384;
let levelOfLight: Uint8Array | undefined;

/** A colour's number from 0 to 1 as the app has it. */
export const levelOf = (share: number) => Math.round(Math.min(1, Math.max(0, share)) * 255);

/**
 * The colour of inks (0 to 1), as numbers from 0 to 1. A polynomial through
 * U.S. Web Coated (SWOP) v2, Photoshop's usual profile for print, with the
 * coefficients of pdf.js (DeviceCmykCS in src/core/colorspace.js), Copyright
 * 2012 Mozilla Foundation, licensed under the Apache License, Version 2.0
 * (http://www.apache.org/licenses/LICENSE-2.0).
 */
export function fromInks(c: number, m: number, y: number, k: number): Rgb {
  const r = 255
    + c * (-4.387332384609988 * c + 54.48615194189176 * m + 18.82290502165302 * y + 212.25662451639585 * k - 285.2331026137004)
    + m * (1.7149763477362134 * m - 5.6096736904047315 * y - 17.873870861415444 * k - 5.497006427196366)
    + y * (-2.5217340131683033 * y - 21.248923337353073 * k + 17.5119270841813)
    + k * (-21.86122147463605 * k - 189.48180835922747);
  const g = 255
    + c * (8.841041422036149 * c + 60.118027045597366 * m + 6.871425592049007 * y + 31.159100130055922 * k - 79.2970844816548)
    + m * (-15.310361306967817 * m + 17.575251261109482 * y + 131.35250912493976 * k - 190.9453302588951)
    + y * (4.444339102852739 * y + 9.8632861493405 * k - 24.86741582555878)
    + k * (-20.737325471181034 * k - 187.80453709719578);
  const b = 255
    + c * (0.8842522430003296 * c + 8.078677503112928 * m + 30.89978309703729 * y - 0.23883238689178934 * k - 14.183576799673286)
    + m * (10.49593273432072 * m + 63.02378494754052 * y + 50.606957656360734 * k - 112.23884253719248)
    + y * (0.03296041114873217 * y + 115.60384449646641 * k - 193.58209356861505)
    + k * (-22.33816807309886 * k - 180.12613974708367);
  return [r / 255, g / 255, b / 255];
}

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
