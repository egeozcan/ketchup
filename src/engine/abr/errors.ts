import { DESCRIPTOR_LIMITS } from '../adobe/errors.js';

export { AdobeParseError as AbrParseError } from '../adobe/errors.js';

/** Limits that keep a hostile or damaged file from using unbounded memory or time. */
export const ABR_LIMITS = {
  ...DESCRIPTOR_LIMITS,
  /** Longest side (px) of one decoded tip or pattern tile. */
  maxSide: 5000,
  /** Most pixels in one decoded tip or pattern tile. */
  maxPixels: 5000 * 5000,
  /** Most brushes (tips, presets) read from one file. */
  maxBrushes: 2000,
  /** Most patterns read from one file. */
  maxPatterns: 500,
  /** Bytes all tips and patterns of a file may decode to, summed (time as much as memory). */
  maxDecodedBytes: 1.5 * 1024 * 1024 * 1024,
} as const;
