/** Limits that keep a hostile or damaged PSD from using unbounded memory or time. */
export const PSD_LIMITS = {
  /** Records of layers, of which groups take two. */
  maxRecords: 8000,
  /** Channels of the document or a layer. */
  maxChannels: 100,
  /** What a layer has besides its pixels. More isn't read, and the layer is damaged. */
  maxExtraBytes: 64 * 1024 * 1024,
  /** One of the blocks of a layer or the document that are read, and all of them together. A larger one counts as one that can't be read. */
  maxBlockBytes: 4 * 1024 * 1024,
  maxAllBlockBytes: 256 * 1024 * 1024,
  /** Sides of a page or a layer, as the format has them. */
  maxSide: 300_000,
  /** Areas and sides of an outline, and how many tiles of 256² its sides may run through. */
  maxAreas: 1000,
  maxOutlineSides: 100_000,
  maxOutlineTiles: 20_000,
  /** The softest edge of a mask that is drawn, in pixels. */
  maxFeather: 250,
  /** The block of an adjustment that is kept for the way back. */
  maxKeptBlockBytes: 64 * 1024,
} as const;
