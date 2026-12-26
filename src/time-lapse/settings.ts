// What a person has set about time-lapses in this browser, for all drawings.

export const TIME_LAPSE_SETTINGS_KEY = 'ketchup-time-lapse';

/** How long a film can be made, in seconds, where it would be longer as it was drawn. */
export const LENGTHS: readonly number[] = [15, 30, 60, 120];
/** The longest film that a video is made of, in seconds: that takes a while, and room. */
export const LONGEST_VIDEO = 600;

export interface TimeLapseSettings {
  /** Whether drawings are recorded that haven't their own switch (`TimeLapseHeader.on`). */
  record: boolean;
  /** Whether the person knows that drawings are recorded. */
  told: boolean;
  /** Of the drawings that were recorded before the person answered to that, the first record that was: from there on *Don't record* deletes them. */
  unanswered?: Readonly<Record<string, number>>;
  /** How long films are, one of `LENGTHS`; null: as long as it took to draw. */
  seconds: number | null;
  /** What see-through pages lie on. */
  background: 'white' | 'black';
}

/** Those stored; whatever is missing or no such thing is as if nobody had set it. */
export function loadTimeLapseSettings(): TimeLapseSettings {
  let stored: Partial<Record<keyof TimeLapseSettings, unknown>> = {};
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(TIME_LAPSE_SETTINGS_KEY) ?? '{}');
    if (parsed && typeof parsed === 'object') stored = parsed;
  } catch { /* blocked storage or a damaged entry */ }
  const { record, told, unanswered, seconds, background } = stored;
  return {
    record: record !== false,
    told: told === true,
    ...(unanswered && typeof unanswered === 'object' ? { unanswered: Object.fromEntries(Object.entries(unanswered).filter(([, n]) => Number.isInteger(n) && n > 0)) } : {}),
    seconds: seconds === null || LENGTHS.includes(seconds as number) ? seconds as number | null : 30,
    background: background === 'black' ? 'black' : 'white',
  };
}

export function storeTimeLapseSettings(settings: TimeLapseSettings) {
  try {
    localStorage.setItem(TIME_LAPSE_SETTINGS_KEY, JSON.stringify(settings));
  } catch { /* they hold for as long as the page is open */ }
}
