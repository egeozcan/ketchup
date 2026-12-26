// What a person has set about gestures in this browser, for all drawings.

export const GESTURES_KEY = 'ketchup-gestures';

export interface GestureSettings {
  /** Whether two fingers turn the view. */
  turn: boolean;
}

/** Those stored; whatever is missing or no such thing is as if nobody had set it. */
export function loadGestures(): GestureSettings {
  let stored: Partial<Record<keyof GestureSettings, unknown>> = {};
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(GESTURES_KEY) ?? '{}');
    if (parsed && typeof parsed === 'object') stored = parsed;
  } catch { /* blocked storage or a damaged entry */ }
  return { turn: stored.turn !== false };
}

export function storeGestures(settings: GestureSettings) {
  try {
    localStorage.setItem(GESTURES_KEY, JSON.stringify(settings));
  } catch { /* they hold for as long as the page is open */ }
}
