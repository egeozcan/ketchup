import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ago } from '../src/utils/dates.ts';
import {
  KEEPING_KEY, askBrowser, browserFacts, describeKeeping, isKept, loadKeeping, noteKeeping, tellsPerson, whatToDo, type KeepingFacts,
} from '../src/utils/storage-keeping.ts';

// Whether the browser keeps what is stored, and who is asked about it when.

const DAY = 86_400_000, NOW = new Date(2026, 11, 26, 9).getTime();

beforeEach(() => { localStorage.clear(); });
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const CHROMIUM = { isSilent: true, isSafari: false, isInstalled: false, isTouch: false };
const FIREFOX = { ...CHROMIUM, isSilent: false };
const SAFARI = { ...CHROMIUM, isSafari: true };

/** Somebody's second day, with a drawing of the first. */
const facts = (change: Partial<KeepingFacts>): KeepingFacts => ({
  ...FIREFOX, now: NOW, notes: {}, at: 'start', isHosts: false, isChildMode: false, keeps: false, drawnSince: NOW - DAY, ...change,
});

describe('what is done, and when', () => {
  it('asks the person at a start where the browser may have a question, and no browser unasked', () => {
    expect(whatToDo(facts({}))).toBe('ask-person');
    expect(whatToDo(facts({ at: 'save' }))).toBeNull();
    // Yesterday goes by the calendar.
    expect(whatToDo(facts({ drawnSince: new Date(2026, 11, 25, 23, 59).getTime() }))).toBe('ask-person');
  });

  it('asks a browser that says nothing after a save, once a day, and never the person', () => {
    expect(whatToDo(facts({ ...CHROMIUM, at: 'save' }))).toBe('ask-browser');
    expect(whatToDo(facts({ ...SAFARI, at: 'save' }))).toBe('ask-browser');
    expect(whatToDo(facts({ ...CHROMIUM }))).toBeNull();
    // On the first day too, as soon as something is drawn; in Child Mode nobody sees anything of it.
    expect(whatToDo(facts({ ...CHROMIUM, at: 'save', drawnSince: NOW - 1000 }))).toBe('ask-browser');
    expect(whatToDo(facts({ ...CHROMIUM, at: 'save', isChildMode: true }))).toBe('ask-browser');
    expect(whatToDo(facts({ ...CHROMIUM, at: 'save', notes: { tried: NOW - DAY + 1000 } }))).toBeNull();
    expect(whatToDo(facts({ ...CHROMIUM, at: 'save', notes: { tried: NOW - DAY } }))).toBe('ask-browser');
    // Noted by a clock that has been put right since.
    expect(whatToDo(facts({ ...CHROMIUM, at: 'save', notes: { tried: NOW + 30 * DAY } }))).toBe('ask-browser');
  });

  it('tells people in Safari what happens there, unless it is installed', () => {
    expect(whatToDo(facts({ ...SAFARI }))).toBe('tell-person');
    // Before 15.2 it couldn't be asked, but deleted things all the same.
    expect(whatToDo(facts({ ...SAFARI, keeps: null }))).toBe('tell-person');
    expect(whatToDo(facts({ ...SAFARI, isInstalled: true }))).toBeNull();
    expect(whatToDo(facts({ ...SAFARI, isInstalled: true, at: 'save' }))).toBe('ask-browser');
  });

  it('leaves alone whoever only looks, is here for the first time, has answered, was asked today, or is a child', () => {
    for (const browser of [FIREFOX, SAFARI]) {
      for (const change of [
        { drawnSince: null }, { drawnSince: NOW - 1000 }, { notes: { asked: NOW - 5 * DAY, answered: true } }, { notes: { asked: NOW - 1000 } }, { isChildMode: true },
      ]) expect([whatToDo(facts({ ...browser, ...change })), change]).toEqual([null, change]);
      // They left before they could answer, and it is another day.
      expect(whatToDo(facts({ ...browser, notes: { asked: NOW - DAY } }))).not.toBeNull();
    }
    expect(whatToDo(facts({ ...CHROMIUM, at: 'save', drawnSince: null }))).toBeNull();
  });

  it('does nothing where it is kept already, can\'t be asked for, or is a host\'s', () => {
    for (const browser of [CHROMIUM, FIREFOX, SAFARI]) {
      for (const at of ['start', 'save'] as const) {
        expect(whatToDo(facts({ ...browser, at, keeps: true }))).toBeNull();
        expect(whatToDo(facts({ ...browser, at, isHosts: true }))).toBeNull();
      }
    }
    // A private window, or a page that isn't secure.
    expect(whatToDo(facts({ keeps: null }))).toBeNull();
    expect(whatToDo(facts({ ...CHROMIUM, at: 'save', keeps: null }))).toBeNull();
  });
});

describe('the browser', () => {
  const withNavigator = (own: object) => vi.stubGlobal('navigator', { userAgent: '', ...own });

  it('is told apart by what it has', () => {
    const shown = (mode: string) => vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === mode }));
    withNavigator({});
    shown('');
    expect(browserFacts()).toEqual(FIREFOX);
    withNavigator({ userAgentData: {} });
    expect(browserFacts()).toEqual(CHROMIUM);
    shown('(display-mode: standalone)');
    expect(browserFacts()).toEqual({ ...CHROMIUM, isInstalled: true });
    // A window that only fills the screen isn't installed.
    shown('(display-mode: fullscreen)');
    expect(browserFacts().isInstalled).toBe(false);
    vi.stubGlobal('GestureEvent', class {});
    withNavigator({});
    shown('(pointer: coarse)');
    expect(browserFacts()).toEqual({ ...SAFARI, isTouch: true });
    withNavigator({ standalone: true });
    expect(browserFacts().isInstalled).toBe(true);
  });

  it('is asked what it does, and may have no answer', async () => {
    withNavigator({});
    expect(await isKept()).toBeNull();
    expect(await askBrowser()).toBe(false);
    withNavigator({ storage: { estimate: async () => ({}) } });
    expect(await isKept()).toBeNull();
    withNavigator({ storage: { persist: async () => true, persisted: async () => { throw new TypeError('not here'); } } });
    expect(await isKept()).toBeNull();
    localStorage.clear();
    withNavigator({ storage: { persist: async () => true, persisted: async () => false } });
    expect([await isKept(), await askBrowser()]).toEqual([false, true]);
    expect(loadKeeping().tried).toBeGreaterThan(0);
  });

  it('is called by its name', () => {
    withNavigator({});
    expect(tellsPerson()).toMatch(/^Safari may delete/);
    withNavigator({ userAgent: 'Mozilla/5.0 (iPhone) AppleWebKit/605 CriOS/120 Mobile Safari/604.1' });
    expect(tellsPerson()).toMatch(/^This browser may delete/);
  });
});

describe('what is noted', () => {
  it('is added to, beside what other tabs have noted, and damage never happened', () => {
    expect(loadKeeping()).toEqual({});
    noteKeeping({ asked: 5 });
    localStorage.setItem(KEEPING_KEY, JSON.stringify({ ...loadKeeping(), lastBackup: 7 }));
    noteKeeping({ answered: true });
    expect(loadKeeping()).toEqual({ asked: 5, lastBackup: 7, answered: true });
    for (const said of ['no', 'null', '[]', '7', '{"asked":"yes","answered":1,"tried":-1,"lastBackup":null}']) {
      localStorage.setItem(KEEPING_KEY, said);
      expect(loadKeeping(), said).toEqual({});
    }
  });

  it('holds for as long as the page is open where nothing can be stored', () => {
    const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    noteKeeping({ asked: 5 });
    noteKeeping({ answered: true });
    expect(loadKeeping()).toEqual({ asked: 5, answered: true });
    blocked.mockRestore();
    noteKeeping({ lastBackup: 7 });
    expect(JSON.parse(localStorage.getItem(KEEPING_KEY)!)).toEqual({ asked: 5, answered: true, lastBackup: 7 });
    localStorage.clear();
    expect(loadKeeping()).toEqual({});
  });
});

describe('what the dialog says of it', () => {
  const says = (...[keeps, refused, browser]: Parameters<typeof describeKeeping>) => {
    const { is, rest, help, canAsk } = describeKeeping(keeps, refused, browser);
    return [`${is}${rest}`, ...help, canAsk ? 'asks' : ''].filter(Boolean).join(' ');
  };

  it('says whether it is kept, and only what helps', () => {
    for (const browser of [CHROMIUM, FIREFOX, SAFARI]) expect(says(true, true, browser)).toBe('The browser keeps your drawings until you delete them.');
    expect(says(false, false, CHROMIUM)).toBe('The browser may delete your drawings if space runs low. asks');
    expect(says(null, false, CHROMIUM)).toBe('The browser may delete your drawings if space runs low.');
    expect(says(false, true, CHROMIUM)).toBe('The browser may delete your drawings if space runs low. It said no for now. It is more likely to agree once Ketchup is installed or used often. To install it, choose Install in the browser\u2019s menu or address bar. asks');
    expect(says(false, 'again', { ...CHROMIUM, isInstalled: true })).toBe('The browser may delete your drawings if space runs low. It still says no. It is more likely to agree once Ketchup is used often. asks');
    expect(says(false, true, FIREFOX)).toBe('The browser may delete your drawings if space runs low. The answer was no. You can change that in the browser\u2019s permissions for this page. asks');
    expect(says(false, 'again', FIREFOX)).toContain('The answer is still no.');
    expect(says(false, false, SAFARI)).toBe('The browser may delete your drawings if space runs low, and after seven days without a visit. It doesn\u2019t delete them once Ketchup is in your Dock (File, then Add to Dock). There it starts empty: back up here first, and open the backup there. asks');
    expect(says(false, true, { ...SAFARI, isTouch: true })).toContain('It said no for now. It doesn\u2019t delete them once Ketchup is on your Home Screen (Share, then Add to Home Screen).');
    expect(says(false, true, { ...SAFARI, isInstalled: true })).toBe('The browser may delete your drawings if space runs low. It said no for now. asks');
  });
});

it('says how long something is ago by the days of the calendar', () => {
  const at = (days: number, hour = 12) => new Date(2026, 11, 26 - days, hour).getTime();
  const said = [0, 1, 2, 13, 14, 20, 21, 60, 61, 300, 729, 730, 1200].map(days => ago(at(days), NOW));
  expect(said).toEqual(['today', 'yesterday', '2 days ago', '13 days ago', '2 weeks ago', '2 weeks ago', '3 weeks ago', '8 weeks ago', '2 months ago', '9 months ago', '23 months ago', '2 years ago', '3 years ago']);
  expect(ago(at(1, 23), new Date(2026, 11, 26, 0, 5).getTime())).toBe('yesterday');
  // By a clock that has been put right since.
  expect(ago(at(-3), NOW)).toBe('today');
});
