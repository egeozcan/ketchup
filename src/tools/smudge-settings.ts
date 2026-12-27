/** The Smudge tool's settings, which are stored with the project. */
export interface SmudgeSettings {
  /** Across, in document pixels: a range of its own, as brushes end where smudging a drawing begins. */
  size: number;
  /** How far paint is carried, 1 to 100 %: at 100 it never runs out. */
  strength: number;
  /** 0 to 100 %: of the radius that the edge takes to fade out. */
  softness: number;
  /** Takes the shape of the brush's tip in place of a round one. */
  brushTip: boolean;
  /** Begins with the stroke colour on the finger. */
  finger: boolean;
  /** Picks up from the drawing as it is seen, not from the active layer alone. */
  allLayers: boolean;
}

export const MIN_SMUDGE_SIZE = 2;
export const MAX_SMUDGE_SIZE = 500;

export const DEFAULT_SMUDGE: Readonly<SmudgeSettings> = { size: 40, strength: 50, softness: 50, brushTip: false, finger: false, allLayers: false };

/** Settings that may come from storage or a file, or a change of some; `fallback` for what is missing or makes no sense. */
export function normalizeSmudge(value: unknown, fallback: Readonly<SmudgeSettings> = DEFAULT_SMUDGE): SmudgeSettings {
  const given = (value && typeof value === 'object' ? value : {}) as Partial<Record<keyof SmudgeSettings, unknown>>;
  const number = (key: 'size' | 'strength' | 'softness', min: number, max: number) => {
    const n = given[key];
    return typeof n === 'number' && Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback[key];
  };
  const isOn = (key: 'brushTip' | 'finger' | 'allLayers') => {
    const on = given[key];
    return typeof on === 'boolean' ? on : fallback[key];
  };
  return {
    size: number('size', MIN_SMUDGE_SIZE, MAX_SMUDGE_SIZE),
    strength: number('strength', 1, 100),
    softness: number('softness', 0, 100),
    brushTip: isOn('brushTip'),
    finger: isOn('finger'),
    allLayers: isOn('allLayers'),
  };
}
