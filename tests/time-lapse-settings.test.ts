import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loadTimeLapseSettings, storeTimeLapseSettings, TIME_LAPSE_SETTINGS_KEY } from '../src/time-lapse/settings.ts';

beforeEach(() => { localStorage.clear(); });
afterEach(() => { vi.restoreAllMocks(); });

const DEFAULTS = { record: true, told: false, seconds: 30, background: 'white' };

it('records, and has told nobody, where nothing sensible is stored', () => {
  expect(loadTimeLapseSettings()).toEqual(DEFAULTS);
  for (const said of ['{}', 'null', '[]', '7', 'no', '{"told":1,"seconds":7,"background":"red"}', '{"seconds":"30"}']) {
    localStorage.setItem(TIME_LAPSE_SETTINGS_KEY, said);
    expect(loadTimeLapseSettings(), said).toEqual(DEFAULTS);
  }
});

it('has what was set, each by itself', () => {
  for (const set of [{ record: false }, { told: true }, { seconds: 120 }, { seconds: null }, { background: 'black' }] as const) {
    localStorage.setItem(TIME_LAPSE_SETTINGS_KEY, JSON.stringify(set));
    expect(loadTimeLapseSettings()).toEqual({ ...DEFAULTS, ...set });
  }
  const all = { record: false, told: true, seconds: null, background: 'black' } as const;
  storeTimeLapseSettings(all);
  expect(loadTimeLapseSettings()).toEqual(all);
});

it('knows which drawings were recorded before the person answered, and since which record', () => {
  localStorage.setItem(TIME_LAPSE_SETTINGS_KEY, '{"unanswered":{"cat":4,"dog":0,"fox":"2","hen":1.5,"owl":1}}');
  expect(loadTimeLapseSettings().unanswered).toEqual({ cat: 4, owl: 1 });
  storeTimeLapseSettings({ ...DEFAULTS, background: 'white', told: true, unanswered: undefined });
  expect(loadTimeLapseSettings()).toEqual({ ...DEFAULTS, told: true });
});

it('goes without storage that is blocked', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new DOMException('blocked', 'SecurityError'); });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('blocked', 'SecurityError'); });
  expect(loadTimeLapseSettings()).toEqual(DEFAULTS);
  expect(() => storeTimeLapseSettings({ ...loadTimeLapseSettings(), told: true })).not.toThrow();
});
