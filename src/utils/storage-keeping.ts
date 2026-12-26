// Whether the browser keeps what is stored here. It may clear a site's storage
// when room runs low, and Safari after seven days without a visit, unless it
// has agreed to keep it. What is asked, when and of whom, is decided here; the
// app only carries it out.
//
// `docs/plans/2026-12-26-smaller-gaps-plan.md` says why (§6).

export const KEEPING_KEY = 'ketchup-storage';

/** What has come of it in this browser so far. */
export interface KeepingNotes {
  /** When the person was asked, or told, by a notice. */
  asked?: number;
  /** They have answered that, or had the time to read it. */
  answered?: boolean;
  /** When the browser was last asked, and hadn't agreed before. */
  tried?: number;
  /** When all projects were last put into a file. */
  lastBackup?: number;
}

/** What couldn't be stored of them, for as long as the page is open. */
let held: KeepingNotes = {};

const timeOr = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined);

/** Those stored; whatever is missing or no such thing never happened. */
export function loadKeeping(): KeepingNotes {
  let stored: Partial<Record<keyof KeepingNotes, unknown>> = {};
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEEPING_KEY) ?? '{}');
    if (parsed && typeof parsed === 'object') stored = parsed;
  } catch { /* blocked storage or a damaged entry */ }
  const asked = timeOr(stored.asked), tried = timeOr(stored.tried), lastBackup = timeOr(stored.lastBackup);
  return {
    ...(asked ? { asked } : {}), ...(stored.answered === true ? { answered: true } : {}), ...(tried ? { tried } : {}), ...(lastBackup ? { lastBackup } : {}), ...held,
  };
}

/** Adds to them what has come, and leaves what other tabs have noted. */
export function noteKeeping(come: KeepingNotes) {
  const notes = { ...loadKeeping(), ...come };
  try {
    localStorage.setItem(KEEPING_KEY, JSON.stringify(notes));
    held = {};
  } catch {
    held = notes;
  }
}

/** What there is to know of a browser before its storage is asked. */
export interface BrowserFacts {
  /** It decides by itself when it is asked, and says nothing: Chromium and Safari. Any other may put a question to the person. */
  isSilent: boolean;
  /** It is Safari, or built on it, as all browsers on iPhones and iPads are. */
  isSafari: boolean;
  /** Ketchup runs as an app of its own. */
  isInstalled: boolean;
  /** It is a phone's or a tablet's. */
  isTouch: boolean;
}

export function browserFacts(): BrowserFacts {
  const isSafari = 'GestureEvent' in window && !('userAgentData' in navigator);
  const shows = (mode: string) => !!window.matchMedia?.(`(display-mode: ${mode})`)?.matches;
  return {
    isSilent: isSafari || 'userAgentData' in navigator,
    isSafari,
    isInstalled: ['standalone', 'minimal-ui', 'window-controls-overlay'].some(shows) || (navigator as { standalone?: boolean }).standalone === true,
    isTouch: !!window.matchMedia?.('(pointer: coarse)')?.matches,
  };
}

export interface KeepingFacts extends Pick<BrowserFacts, 'isSilent' | 'isSafari' | 'isInstalled'> {
  now: number;
  notes: KeepingNotes;
  /** The app has just started, with nothing begun yet, or something was just saved. */
  at: 'start' | 'save';
  /** What is stored is the host's to look after. */
  isHosts: boolean;
  isChildMode: boolean;
  /** Whether the browser keeps it already; null where it can neither say nor be asked. */
  keeps: boolean | null;
  /** When the oldest project was made that somebody has drawn in; null without one. */
  drawnSince: number | null;
}

/** To ask the browser, to ask the person whether to do that, or to tell them what Safari does. */
export type KeepingStep = 'ask-browser' | 'ask-person' | 'tell-person';

const DAY = 86_400_000;

/** Whether it is a day or more since; also if that is yet to come, as somebody has set the clock. */
const isLongAgo = (time: number | undefined, now: number) => time === undefined || time > now || now - time >= DAY;
const isEarlierDay = (time: number, now: number) => time < new Date(now).setHours(0, 0, 0, 0);

/** What is to be done now, if anything. Nobody is asked while drawing, nor who only looks, and a question of the browser's own comes only of a press. */
export function whatToDo({ now, notes, at, isHosts, isChildMode, isSilent, isSafari, isInstalled, keeps, drawnSince }: KeepingFacts): KeepingStep | null {
  if (isHosts || keeps || drawnSince === null) return null;
  if (at === 'save') return isSilent && keeps === false && isLongAgo(notes.tried, now) ? 'ask-browser' : null;
  if (isChildMode || notes.answered || !isEarlierDay(drawnSince, now) || !isLongAgo(notes.asked, now)) return null;
  if (isSafari) return isInstalled ? null : 'tell-person';
  return isSilent || keeps === null ? null : 'ask-person';
}

/** What the notices say. */
export const ASKS_PERSON = 'Your browser may delete your drawings if space runs low. Ask it to keep them?';
/** (On an iPhone another browser is Safari by another name. What is on the Home Screen or in the Dock has a storage of its own.) */
export const tellsPerson = (): string => `${/CriOS|FxiOS|EdgiOS/.test(navigator.userAgent) ? 'This browser' : 'Safari'} may delete your drawings after seven days without a visit. It doesn\u2019t once Ketchup is on your Home Screen or in your Dock. There it starts empty, so back up here and open the backup there.`;

/** Whether the browser keeps what is stored; null where it can't say. */
export async function isKept(): Promise<boolean | null> {
  try {
    const { storage } = navigator;
    return typeof storage?.persist === 'function' ? await storage.persisted() : null;
  } catch {
    return null;
  }
}

/** Asks the browser to keep it, and gives its answer. */
export async function askBrowser(): Promise<boolean> {
  noteKeeping({ tried: Date.now() });
  try {
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

/** What the *Storage* dialog says of it. */
export interface KeepingReport {
  /** Whether it is kept, which is what matters, and the rest of that sentence. */
  is: string;
  rest: string;
  /** What helps, after a no or where the browser goes by other things. */
  help: string[];
  canAsk: boolean;
}

/** `refused`: the browser was asked, and said no; or `'again'`, as it has just now. */
export function describeKeeping(keeps: boolean | null, refused: boolean | 'again', { isSilent, isSafari, isInstalled, isTouch }: BrowserFacts): KeepingReport {
  if (keeps) return { is: 'The browser keeps your drawings', rest: ' until you delete them.', help: [], canAsk: false };
  const forgets = isSafari && !isInstalled;
  const said = refused === 'again' ? 'still says no' : 'said no for now';
  const no = !refused ? [] : isSafari ? [`It ${said}.`]
    : !isSilent ? [`The answer ${refused === 'again' ? 'is still' : 'was'} no. You can change that in the browser\u2019s permissions for this page.`]
    : [`It ${said}. It is more likely to agree once Ketchup is ${isInstalled ? '' : 'installed or '}used often.`];
  const how = isInstalled ? [] : isSafari ? [
    `It doesn\u2019t delete them once Ketchup is ${isTouch ? 'on your Home Screen (Share, then Add to Home Screen)' : 'in your Dock (File, then Add to Dock)'}. There it starts empty: back up here first, and open the backup there.`,
  ] : isSilent ? [`To install it, choose ${isTouch ? 'Install or Add to Home screen' : 'Install'} in the browser\u2019s menu${isTouch ? '' : ' or address bar'}.`] : [];
  return {
    is: 'The browser may delete your drawings',
    rest: ` if space runs low${forgets ? ', and after seven days without a visit' : ''}.`,
    help: [...no, ...(refused || isSafari ? how : [])],
    canAsk: keeps === false,
  };
}
