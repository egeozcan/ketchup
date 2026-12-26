// What a person has set about time-lapses in this browser, for all drawings.

const SETTINGS_KEY = 'ketchup-time-lapse';

export interface TimeLapseSettings {
  /** Whether drawings are recorded that haven't their own switch (`TimeLapseHeader.on`). */
  record: boolean;
}

/** Those stored; whatever is missing or no such thing is as if nobody had set it. */
export function loadTimeLapseSettings(): TimeLapseSettings {
  let stored: Partial<Record<keyof TimeLapseSettings, unknown>> = {};
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}');
    if (parsed && typeof parsed === 'object') stored = parsed;
  } catch { /* blocked storage or a damaged entry */ }
  // Nobody is recorded before there is a way to see that and to stop it.
  return { record: stored.record === true };
}
