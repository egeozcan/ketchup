// Colours that Adobe's files have by other numbers than sRGB's, as sRGB's.

import { rgbOfHsv } from '../../utils/colour.js';

export type Rgb = [number, number, number];

/** From light to sRGB's number, 0 to 1. */
export const encoded = (light: number): number => (light <= 0.0031308 ? Math.max(0, light) * 12.92 : Math.min(1, 1.055 * light ** (1 / 2.4) - 0.055));

/** From the XYZ of a profile, which is for the light of D50, to sRGB's three: the inverse of what sRGB's own profile has. */
export const FROM_XYZ = [3.1338561, -1.6168667, -0.4906146, -0.9787684, 1.9161415, 0.033454, 0.0719453, -0.2289914, 1.4052427];

/** The colour that Lab's numbers (0 to 100, and about -128 to 127) stand for, as sRGB's, 0 to 1. */
export function fromLab(l: number, a: number, b: number): Rgb {
  const y = (l + 16) / 116, light = (t: number) => (t > 6 / 29 ? t ** 3 : 3 * (6 / 29) ** 2 * (t - 4 / 29));
  // White is the light of D50.
  const xyz = [0.9642 * light(y + a / 500), light(y), 0.8249 * light(y - b / 200)];
  return [0, 3, 6].map(i => encoded(FROM_XYZ[i] * xyz[0] + FROM_XYZ[i + 1] * xyz[1] + FROM_XYZ[i + 2] * xyz[2])) as Rgb;
}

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

/** Of 16 bits. Photoshop writes 257 times a byte, others 256 times; each comes back. */
const byteOf = (n: number): number => (n % 256 ? Math.round(n / 257) : n / 256);
const signed = (n: number): number => (n > 32767 ? n - 65536 : n);

/**
 * A colour as swatches and the stops of gradients have it, by the number of a
 * space and four of 16 bits, 0 to 1; null for a space that can't be read.
 * `isOwn`: they are the numbers of RGB, or of a grey, and not converted.
 */
export function colourOf16(space: number, [w, x, y, z]: readonly number[]): { rgb: Rgb; isOwn: boolean } | null {
  const own = (bytes: readonly number[]) => ({ rgb: bytes.map(v => v / 255) as Rgb, isOwn: true });
  switch (space) {
    case 0: return own([w, x, y].map(byteOf));
    case 1: return own(rgbOfHsv({ h: w / 65535 * 360, s: x / 65535, v: y / 65535 }));
    // The highest number is no ink.
    case 2: return { rgb: fromInks(1 - w / 65535, 1 - x / 65535, 1 - y / 65535, 1 - z / 65535), isOwn: false };
    case 7: return { rgb: fromLab(w / 100, signed(x) / 100, signed(y) / 100), isOwn: false };
    // Of black ink, in hundredths of a per cent.
    case 8: return { rgb: Array(3).fill(1 - w / 10000) as Rgb, isOwn: true };
    default: return null;
  }
}
