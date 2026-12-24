import type { MaskCombination } from '../engine/mask-ops.js';
import { DEFAULT_FILL_TOLERANCE, normalizeFillTolerance } from './fill.js';

/** What the select tool selects with. */
export const SELECTION_SHAPES = ['rectangle', 'ellipse', 'lasso', 'polygon', 'wand'] as const;
export type SelectionShape = (typeof SELECTION_SHAPES)[number];

/** What a new shape does to what is selected already: takes its place, or is combined with it. */
export const SELECT_MODES = ['new', 'add', 'subtract', 'intersect'] as const;
export type SelectMode = 'new' | MaskCombination;

/** What keys held at a press make of the shape it draws; null for none. */
export function modeForKeys({ shift, alt }: { shift: boolean; alt: boolean }): SelectMode | null {
  return shift && alt ? 'intersect' : shift ? 'add' : alt ? 'subtract' : null;
}

/** The select tool's settings, which are stored. (Its mode isn't: it lasts for the session.) */
export interface SelectOptions {
  shape: SelectionShape;
  /** Antialiases the edge of all but the rectangle, whose edge is on whole pixels. */
  smooth: boolean;
  /** How far each channel of a pixel may be from the pressed one's for the wand to take it, 0 to 255. */
  tolerance: number;
  /** The wand takes only what hangs together with the pressed pixel, not everything like it. */
  connected: boolean;
  /** The wand looks at what is visible, not at the active layer alone. */
  allLayers: boolean;
  /** How far Grow and Shrink move the edge and Soften blurs it, in document pixels. */
  amount: number;
  /** Shrink and Soften treat the document's edge as they do the rest of the outline. Else a selection that reaches it goes on beyond, for them. */
  atPageEdge: boolean;
}

export const MIN_EDGE_AMOUNT = 1;
export const MAX_EDGE_AMOUNT = 200;

export const DEFAULT_SELECT_OPTIONS: Readonly<SelectOptions> = {
  shape: 'rectangle', smooth: true, tolerance: DEFAULT_FILL_TOLERANCE, connected: true, allLayers: false,
  amount: 8, atPageEdge: false,
};

/** Options that may come from storage, or a change of some; `fallback` for what is missing or makes no sense. */
export function normalizeSelectOptions(value: unknown, fallback: Readonly<SelectOptions> = DEFAULT_SELECT_OPTIONS): SelectOptions {
  const given = (value && typeof value === 'object' ? value : {}) as Partial<Record<keyof SelectOptions, unknown>>;
  const flag = (key: 'smooth' | 'connected' | 'allLayers' | 'atPageEdge') => {
    const on = given[key];
    return typeof on === 'boolean' ? on : fallback[key];
  };
  const amount = Number.isFinite(given.amount) ? Math.round(given.amount as number) : fallback.amount;
  return {
    shape: SELECTION_SHAPES.find(shape => shape === given.shape) ?? fallback.shape,
    smooth: flag('smooth'),
    tolerance: normalizeFillTolerance(given.tolerance, fallback.tolerance),
    connected: flag('connected'),
    allLayers: flag('allLayers'),
    amount: Math.max(MIN_EDGE_AMOUNT, Math.min(MAX_EDGE_AMOUNT, amount)),
    atPageEdge: flag('atPageEdge'),
  };
}
