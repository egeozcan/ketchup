/**
 * What an adjustment layer does to the colours below it. The settings are
 * replaced, never written to: what is worked out from them is kept by them.
 */
export interface Adjustment {
  /** A key of `ADJUSTMENTS`; one that isn't there (a newer build's) changes nothing. */
  readonly type: string;
  readonly settings: Readonly<Record<string, unknown>>;
}

export interface AdjustmentKind {
  label: string;
  /** The settings that change nothing. */
  neutral: Adjustment['settings'];
  /** Settings to go by, whatever was stored. */
  normalize(stored: unknown): Adjustment['settings'];
  /** How many pixels around it a pixel depends on. */
  reach(settings: Adjustment['settings']): number;
  /** What the settings do, to straight RGBA in place. It leaves alpha alone. */
  compile(settings: Adjustment['settings']): (rgba: Uint8ClampedArray) => void;
}

/** The kinds there are, by `Adjustment.type`. (A map, so no stored name finds what an object inherits.) */
export const ADJUSTMENTS = new Map<string, AdjustmentKind>();

const compiled = new WeakMap<Adjustment['settings'], (rgba: Uint8ClampedArray) => void>();

/** What an adjustment does to straight RGBA, in place; null for one of a kind not known here. */
export function compileAdjustment({ type, settings }: Adjustment): ((rgba: Uint8ClampedArray) => void) | null {
  const known = compiled.get(settings);
  if (known) return known;
  const kind = ADJUSTMENTS.get(type);
  if (!kind) return null;
  // `renderStack` makes a rectangle from the same rectangle below; a kind that needs more asks for it by `grown`.
  if (kind.reach(settings) !== 0) throw new Error(`The adjustment "${type}" reaches beyond a pixel`);
  const run = kind.compile(settings);
  compiled.set(settings, run);
  return run;
}
