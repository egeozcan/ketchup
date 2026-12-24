import type { SelectMode } from '../tools/selection-options.js';

/** A crosshair with a small sign beside it, black with a white edge so that it shows on anything. */
function crosshairWith(sign: string): string {
  const lines = `M11 2v7M11 13v7M2 11h7M13 11h7${sign}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" fill="none" stroke-linecap="square">`
    + `<path d="${lines}" stroke="#fff" stroke-width="3.5"/><path d="${lines}" stroke="#000" stroke-width="1.25"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 11 11, crosshair`;
}

/** The cursor of the select tool where a press draws, by what the shape does to the selection. */
export const SELECT_CURSORS: Readonly<Record<SelectMode, string>> = {
  new: 'crosshair',
  add: crosshairWith('M17.5 21.5h7M21 18v7'),
  subtract: crosshairWith('M17.5 21.5h7'),
  intersect: crosshairWith('M18 25v-3.5a3 3 0 0 1 6 0V25'),
};
