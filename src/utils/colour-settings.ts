// What this browser remembers of colours, for all drawings.

import { parseHex } from './colour.js';

export const COLOUR_SETTINGS_KEY = 'ketchup-colours';

export interface ColourSettings {
  /** The colours painted with last, newest first. */
  recent: readonly string[];
  /** Whether the picker shows its numbers. */
  numbers: boolean;
  /** The id of the palette that is open; without one, or if that is gone, it is Basic. */
  palette?: string;
}

/** So many of them are kept. */
export const MAX_RECENT = 12;

export const NO_COLOUR_SETTINGS: ColourSettings = { recent: [], numbers: false };

/** Those stored; whatever is missing or no such thing is as if there had never been any. */
export function loadColourSettings(): ColourSettings {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(COLOUR_SETTINGS_KEY) ?? 'null');
    if (!stored || typeof stored !== 'object') return NO_COLOUR_SETTINGS;
    const { recent, numbers, palette } = stored as Partial<Record<keyof ColourSettings, unknown>>;
    const colours = Array.isArray(recent) ? recent.map(hex => (typeof hex === 'string' ? parseHex(hex) : null)).filter(hex => hex !== null) : [];
    return { recent: [...new Set(colours)].slice(0, MAX_RECENT), numbers: numbers === true, ...(typeof palette === 'string' ? { palette } : {}) };
  } catch { /* blocked storage or a damaged entry */
    return NO_COLOUR_SETTINGS;
  }
}

export function storeColourSettings(settings: ColourSettings) {
  try {
    localStorage.setItem(COLOUR_SETTINGS_KEY, JSON.stringify(settings));
  } catch { /* they hold for as long as the page is open */ }
}

/** The recent colours after `painted`, the first of which counts as the last one; the very same where nothing comes of it. */
export function withPainted(recent: readonly string[], painted: readonly string[]): readonly string[] {
  const now = [...new Set([...painted, ...recent])].slice(0, MAX_RECENT);
  return now.length === recent.length && now.every((hex, i) => hex === recent[i]) ? recent : now;
}
