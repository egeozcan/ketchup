// What a person has set about gestures in this browser, for all drawings.
// Embedded, where what is stored is the host's to say, that and what was said
// before hold for as long as the page is open.

export const GESTURES_KEY = 'ketchup-gestures';

export interface GestureSettings {
  /** Whether two fingers turn the view. */
  turn: boolean;
  /** Whether a stroke snaps to a shape when it is held still at its end. */
  snap: boolean;
}

export const ALL_GESTURES: GestureSettings = { turn: true, snap: true };

/** Those stored; whatever is missing or no such thing is as if nobody had set it. */
export function loadGestures(): GestureSettings {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(GESTURES_KEY) ?? 'null');
    if (!stored || typeof stored !== 'object') return ALL_GESTURES;
    const { turn, snap } = stored as Partial<Record<keyof GestureSettings, unknown>>;
    return { turn: turn !== false, snap: snap !== false };
  } catch { /* blocked storage or a damaged entry */
    return ALL_GESTURES;
  }
}

export function storeGestures(settings: GestureSettings) {
  try {
    localStorage.setItem(GESTURES_KEY, JSON.stringify(settings));
  } catch { /* they hold for as long as the page is open */ }
}

/** What was said where nothing can or may be stored, for as long as the page is open. */
const told = new Set<string>();

/** Whether something was said here before, which is so from this very question on. */
function heardOf(key: string, isEmbedded: boolean): boolean {
  if (!isEmbedded) {
    try {
      if (localStorage.getItem(key)) return true;
      localStorage.setItem(key, '1');
      return false;
    } catch { /* it is held here */ }
  }
  const heard = told.has(key);
  told.add(key);
  return heard;
}

/** Whether anybody was told here that strokes snap when they are held. */
export const heardOfSnapping = (isEmbedded: boolean): boolean => heardOf('ketchup-snap-told', isEmbedded);
/** The same of strokes that follow the guides. */
export const heardOfFollowing = (isEmbedded: boolean): boolean => heardOf('ketchup-guides-told', isEmbedded);
