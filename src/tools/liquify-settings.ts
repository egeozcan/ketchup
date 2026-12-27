import { LIQUIFY_WAYS, type LiquifyWay } from '../engine/liquify.js';

/** The Liquify tool's settings, which are stored with the project. */
export interface LiquifySettings {
  /** What a press does. */
  way: LiquifyWay;
  /** Across, in document pixels. */
  size: number;
  /** 1 to 100 %. */
  strength: number;
}

export const MIN_LIQUIFY_SIZE = 20;
export const MAX_LIQUIFY_SIZE = 1000;

export const DEFAULT_LIQUIFY: Readonly<LiquifySettings> = { way: 'push', size: 200, strength: 50 };

/** What each does with Alt held at the press, where it has an opposite. */
const OPPOSITES: Partial<Record<LiquifyWay, LiquifyWay>> = {
  'twirl-right': 'twirl-left', 'twirl-left': 'twirl-right', pinch: 'bloat', bloat: 'pinch',
};

export const oppositeWay = (way: LiquifyWay): LiquifyWay => OPPOSITES[way] ?? way;

/** Settings that may come from storage or a file, or a change of some; `fallback` for what is missing or makes no sense. */
export function normalizeLiquify(value: unknown, fallback: Readonly<LiquifySettings> = DEFAULT_LIQUIFY): LiquifySettings {
  const given = (value && typeof value === 'object' ? value : {}) as Partial<Record<keyof LiquifySettings, unknown>>;
  const number = (key: 'size' | 'strength', min: number, max: number) => {
    const n = given[key];
    return typeof n === 'number' && Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback[key];
  };
  return {
    way: LIQUIFY_WAYS.find(way => way === given.way) ?? fallback.way,
    size: number('size', MIN_LIQUIFY_SIZE, MAX_LIQUIFY_SIZE),
    strength: number('strength', 1, 100),
  };
}
