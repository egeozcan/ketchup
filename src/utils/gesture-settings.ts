// What a person has set about gestures in this browser, for all drawings.

export const GESTURES_KEY = 'ketchup-gestures';

export interface GestureSettings {
  /** Whether two fingers turn the view. */
  turn: boolean;
  /** Whether a stroke snaps to a shape when it is held still at its end. */
  snap: boolean;
}

/** Those stored; whatever is missing or no such thing is as if nobody had set it. */
export function loadGestures(): GestureSettings {
  let stored: Partial<Record<keyof GestureSettings, unknown>> = {};
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(GESTURES_KEY) ?? '{}');
    if (parsed && typeof parsed === 'object') stored = parsed;
  } catch { /* blocked storage or a damaged entry */ }
  return { turn: stored.turn !== false, snap: stored.snap !== false };
}

export function storeGestures(settings: GestureSettings) {
  try {
    localStorage.setItem(GESTURES_KEY, JSON.stringify(settings));
  } catch { /* they hold for as long as the page is open */ }
}

/** What was said where nothing can be stored, for as long as the page is open. */
const told = new Set<string>();

/** Whether something was said here before, which is so from this very question on. */
function heardOf(key: string): boolean {
  try {
    if (localStorage.getItem(key)) return true;
    localStorage.setItem(key, '1');
    return false;
  } catch {
    const heard = told.has(key);
    told.add(key);
    return heard;
  }
}

/** Whether anybody was told here that strokes snap when they are held. */
export const heardOfSnapping = (): boolean => heardOf('ketchup-snap-told');
/** The same of strokes that follow the guides. */
export const heardOfFollowing = (): boolean => heardOf('ketchup-guides-told');
