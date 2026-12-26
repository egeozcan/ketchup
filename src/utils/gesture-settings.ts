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

const SNAP_TOLD_KEY = 'ketchup-snap-told';
/** Said where nothing can be stored, for as long as the page is open. */
let snapTold = false;

/** Whether anybody was told here that strokes snap when they are held, which is so from this very question on. */
export function heardOfSnapping(): boolean {
  try {
    if (localStorage.getItem(SNAP_TOLD_KEY)) return true;
    localStorage.setItem(SNAP_TOLD_KEY, '1');
    return false;
  } catch {
    const heard = snapTold;
    snapTold = true;
    return heard;
  }
}
