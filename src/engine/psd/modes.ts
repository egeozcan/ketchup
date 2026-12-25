// Photoshop's blend modes, by the four letters it writes for them.

import { BLEND_MODE_LABELS, type BlendMode, type GroupBlendMode } from '../types.js';

/** Those that are the same here, by the same formulas. */
export const MODES: ReadonlyMap<string, BlendMode> = new Map([
  ['norm', 'normal'], ['dark', 'darken'], ['mul ', 'multiply'], ['idiv', 'color-burn'], ['lite', 'lighten'], ['scrn', 'screen'], ['div ', 'color-dodge'],
  ['over', 'overlay'], ['sLit', 'soft-light'], ['hLit', 'hard-light'], ['diff', 'difference'], ['smud', 'exclusion'], ['hue ', 'hue'], ['sat ', 'saturation'],
  ['colr', 'color'], ['lum ', 'luminosity'],
]);

const KEYS: ReadonlyMap<BlendMode, string> = new Map([...MODES].map(([key, mode]) => [mode, key]));

/** The letters for one of Ketchup's. */
export const keyOf = (mode: GroupBlendMode): string => (mode === 'pass-through' ? PASSED : KEYS.get(mode)!);
/** Those of a group that is passed through. */
export const PASSED = 'pass';

/** Those that Ketchup lacks, with what comes nearest of what it has: that leaves about half as much of a difference as Normal would. */
const NEAREST: ReadonlyMap<string, readonly [label: string, nearest: BlendMode]> = new Map([
  ['diss', ['Dissolve', 'normal']], ['lbrn', ['Linear burn', 'multiply']], ['dkCl', ['Darker colour', 'darken']], ['lddg', ['Linear dodge (Add)', 'screen']],
  ['lgCl', ['Lighter colour', 'lighten']], ['vLit', ['Vivid light', 'hard-light']], ['lLit', ['Linear light', 'hard-light']],
  ['pLit', ['Pin light', 'hard-light']], ['hMix', ['Hard mix', 'hard-light']], ['fsub', ['Subtract', 'difference']], ['fdiv', ['Divide', 'color-dodge']],
]);

/** In these Photoshop doesn't treat the fill of a layer as it does its opacity. */
const FILL_APART: ReadonlySet<string> = new Set(['idiv', 'lbrn', 'div ', 'lddg', 'vLit', 'lLit', 'hMix', 'diff']);

export interface FoundMode {
  mode: BlendMode;
  label: string;
  /** It is another one than in Photoshop. */
  isOther: boolean;
  isFillApart: boolean;
}

export function modeOf(key: string): FoundMode {
  const same = MODES.get(key), [label, mode] = same ? [BLEND_MODE_LABELS[same], same] : NEAREST.get(key) ?? ['A blend mode of its own', 'normal' as const];
  return { mode, label, isOther: !same, isFillApart: FILL_APART.has(key) };
}
