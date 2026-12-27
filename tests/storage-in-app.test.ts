import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DrawingApp } from '../src/components/drawing-app.ts';
import type { MockBackend } from '../src/storage/testing/mock-backend.ts';
import { KEEPING_KEY, loadKeeping, noteKeeping } from '../src/utils/storage-keeping.ts';
import { dialogOf, type App } from './files-app.ts';
import { backendOf, installWholeApp, settle, start } from './whole-app.ts';

// Whether the browser keeps the drawings, as the app asks and tells: a silent
// question after a save, a notice at a start, and the dialog.

installWholeApp();

/** Storage of the browser's own, that keeps things or doesn't, and what it says when it is asked. */
let browser: { keeps: boolean; says: boolean; asked: number };
const is = (what: 'storage' | 'userAgentData', value: object) => Object.defineProperty(navigator, what, { configurable: true, value });
beforeEach(() => {
  browser = { keeps: false, says: false, asked: 0 };
  is('storage', {
    persisted: async () => browser.keeps,
    persist: async () => { browser.asked++; return browser.keeps = browser.says; },
    estimate: async () => ({ usage: 240e6, quota: 10.4e9 }),
  });
  // The tests' backend stands for the app's own.
  vi.spyOn(DrawingApp.prototype as any, '_storesHere', 'get').mockImplementation(function (this: any) { return !this.embedded; });
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:1', revokeObjectURL: () => {} }));
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});
afterEach(() => { for (const what of ['storage', 'userAgentData']) delete (navigator as any)[what]; });
const isChromium = () => is('userAgentData', {});
const isSafari = () => vi.stubGlobal('GestureEvent', class {});

const notice = ({ app }: App) => app.shadowRoot.querySelector('.keeping');
const text = (of: Element | null) => of?.textContent!.replace(/\s+/g, ' ').trim() ?? null;
const press = async (s: App, label: string) => {
  [...notice(s)!.querySelectorAll('button')].find((b: any) => text(b) === label)!.click();
  await settle();
};
const storageDialog = async (s: App) => {
  s.context().projectCommand('storage');
  const shown = dialogOf(s, 'storage-dialog');
  await vi.waitFor(() => expect(shown.dialog.open).toBe(true));
  await shown.dialog.updateComplete;
  return shown;
};

/** What there is on somebody's second day: a drawing made the day before. */
async function dayBefore(drawn = true): Promise<MockBackend> {
  const backend = await backendOf(), s = await start(backend);
  if (drawn) s.draw(3);
  else s.app._markDirty();
  await s.save();
  await settle();
  const [{ id }] = await backend.projects.list(), list = backend.projects.list.bind(backend.projects);
  vi.spyOn(backend.projects, 'list').mockImplementation(async () => (await list()).map(p => (p.id === id ? { ...p, createdAt: p.createdAt - 86_400_000 } : p)));
  s.app.remove();
  await settle();
  return backend;
}
const next = async (backend: MockBackend) => {
  const s = await start(backend);
  await settle();
  await s.app.updateComplete;
  return s;
};

describe('a browser that may put a question to the person', () => {
  it('is asked only by a press on the notice, which comes once', async () => {
    const backend = await dayBefore();
    expect([browser.asked, loadKeeping()]).toEqual([0, {}]);
    const s = await next(backend);
    expect(text(notice(s))).toBe('Your browser may delete your drawings if space runs low. Ask it to keep them? Ask it to keep them Not now');
    expect([browser.asked, loadKeeping().asked! > 0, loadKeeping().answered]).toEqual([0, true, undefined]);
    s.draw(4);
    await s.save();
    await settle();
    expect(browser.asked).toBe(0);
    browser.says = true;
    await press(s, 'Ask it to keep them');
    expect([browser.asked, loadKeeping().answered, notice(s)]).toEqual([1, true, null]);
    expect(text(s.notice())).toContain('The browser keeps your drawings now, until you delete them.');
    browser.keeps = false;
    expect(notice(await next(backend))).toBeNull();
  });

  it('says no, and the person may too', async () => {
    const backend = await dayBefore();
    let s = await next(backend);
    await press(s, 'Ask it to keep them');
    expect(text(s.notice())).toContain('The browser didn\u2019t agree. You can ask again under Storage in the project menu.');
    localStorage.removeItem(KEEPING_KEY);
    s.app.remove();
    await settle();
    s = await next(backend);
    await press(s, 'Not now');
    expect([browser.asked, notice(s), s.notice(), loadKeeping().answered]).toEqual([1, null, null, true]);
  });

  it('isn\'t asked about where nobody has drawn, on the first day, or by a host', async () => {
    expect(notice(await next(await dayBefore(false)))).toBeNull();
    const backend = await backendOf(), first = await start(backend);
    first.draw(1);
    await first.save();
    first.app.remove();
    expect(notice(await next(backend))).toBeNull();
    const host = await start();
    host.draw(1);
    await settle();
    expect([notice(host), browser.asked, loadKeeping()]).toEqual([null, 0, {}]);
  });

  it('is no matter for a child, for whoever has begun to draw, or beside another notice', async () => {
    const backend = await dayBefore(), s = await next(backend);
    s.context().setChildMode(true);
    await s.app.updateComplete;
    expect(notice(s)).toBeNull();
    s.context().setChildMode(false);
    await s.app.updateComplete;
    expect(notice(s)).not.toBeNull();
    // It was answered elsewhere.
    noteKeeping({ answered: true });
    window.dispatchEvent(new StorageEvent('storage', { key: KEEPING_KEY }));
    await s.app.updateComplete;
    expect(notice(s)).toBeNull();
    for (const [property, value] of [['quietFor', 500], ['isAsking', true]] as const) {
      localStorage.removeItem(KEEPING_KEY);
      const spy = vi.spyOn(s.app.canvas, property, 'get').mockReturnValue(value);
      await s.app._keepStored('start');
      expect([property, s.app._keepingAsked, loadKeeping()]).toEqual([property, null, {}]);
      spy.mockRestore();
    }
    s.app._notice = 'Something else.';
    await s.app._keepStored('start');
    expect([s.app._keepingAsked, loadKeeping()]).toEqual([null, {}]);
  });

  it('doesn\'t come up again for whoever had the time to read it', async () => {
    const backend = await dayBefore();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const s = await start(backend, { ready: false });
      await vi.waitFor(() => expect(s.app._keepingAsked).toBe('ask-person'));
      vi.advanceTimersByTime(9000);
      expect(loadKeeping().answered).toBeUndefined();
      vi.advanceTimersByTime(1000);
      expect([loadKeeping().answered, s.app._keepingAsked]).toEqual([true, 'ask-person']);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('a browser that decides by itself', () => {
  /** Saves as the app does by itself, without the pause after it. */
  const autosave = async ({ app }: App) => {
    const saving = app._save();
    await vi.waitFor(() => expect(app._wakeSaveSleep).not.toBeNull(), { interval: 5 });
    app._wakeSaveSleep();
    await saving;
    await settle();
  };

  it('is asked after a save, once a day, once something was drawn, and nothing is said', async () => {
    isChromium();
    const s = await start(await backendOf());
    s.app._markDirty();
    await autosave(s);
    expect(browser.asked).toBe(0);
    s.draw(1);
    await autosave(s);
    expect(browser.asked).toBe(1);
    s.draw(2);
    await autosave(s);
    expect([browser.asked, notice(s), s.notice()]).toEqual([1, null, null]);
  });

  it('never fails a save', async () => {
    isChromium();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const s = await start(await backendOf());
    vi.spyOn(s.app, '_drawnSince').mockRejectedValue(new Error('lost'));
    s.draw(1);
    await autosave(s);
    expect([s.app._saveFailed, browser.asked]).toEqual([false, 0]);
  });
});

it('tells people in Safari of its seven days, with a backup beside it', async () => {
  isSafari();
  const s = await next(await dayBefore());
  // (It was asked after the save, without a word.)
  expect(browser.asked).toBe(0);
  expect(text(notice(s))).toMatch(/^Safari may delete your drawings after seven days without a visit\..* Back up… OK$/);
  await press(s, 'Back up\u2026');
  expect([dialogOf(s, 'save-file-dialog').dialog.open, notice(s), loadKeeping().answered]).toEqual([true, null, true]);
});

describe('the dialog', () => {
  it('says how things stand, asks, and says what came of it', async () => {
    const s = await start(await backendOf()), { text: said, button, dialog } = await storageDialog(s);
    expect(said()).toBe('Storage The browser may delete your drawings if space runs low. Ask it to keep them 240 MB used of about 10 GB. Last backup: never A backup is the sure way: one file with all your projects, brushes, palettes and gradients, to keep wherever you like. Back up all projects\u2026 Close');
    const ask = async () => {
      button('Ask it to keep them').click();
      await vi.waitFor(() => expect(dialog._asking).toBe(false));
      await dialog.updateComplete;
    };
    await ask();
    expect(said()).toContain('The answer was no.');
    await ask();
    expect(said()).toContain('The answer is still no.');
    browser.says = true;
    await ask();
    expect(said()).toMatch(/^Storage The browser keeps your drawings until you delete them\. 240 MB/);
    expect(button('Ask it to keep them')).toBeUndefined();
    expect(browser.asked).toBe(3);
  });

  it('says what time-lapses take, and when there was a backup, once that is out of the browser', async () => {
    const s = await start(await backendOf());
    s.draw(1);
    await s.save();
    vi.spyOn(s.app._keeper, 'total').mockResolvedValue(35e6);
    const { text: said, button } = await storageDialog(s);
    expect(said()).toContain('240 MB used of about 10 GB, 35 MB of it by time-lapses. Last backup: never');
    button('Back up all projects\u2026').click();
    const file = dialogOf(s, 'save-file-dialog');
    await vi.waitFor(() => expect(file.dialog._backup).toBeTruthy());
    await file.dialog.updateComplete;
    expect([dialogOf(s, 'storage-dialog').dialog.open, loadKeeping().lastBackup]).toEqual([false, undefined]);
    file.button('Download').click();
    expect((await storageDialog(s)).text()).toContain('Last backup: today');
    // A copy of one project is none.
    localStorage.removeItem(KEEPING_KEY);
    s.context().projectCommand('save-copy');
    await vi.waitFor(() => expect(file.dialog._copy).toBeTruthy());
    await file.dialog.updateComplete;
    file.button('Download').click();
    expect(loadKeeping().lastBackup).toBeUndefined();
  });

  it('has only the backup where a host stores the projects', async () => {
    vi.spyOn(DrawingApp.prototype as any, '_storesHere', 'get').mockReturnValue(false);
    const s = await start(await backendOf());
    expect((await storageDialog(s)).text()).toMatch(/^Storage Last backup: never/);
  });

  it('isn\'t opened by an answer that comes once it was called off, nor embedded', async () => {
    const s = await start(await backendOf());
    s.context().projectCommand('storage');
    s.app._dismissForms();
    await settle();
    expect(dialogOf(s, 'storage-dialog').dialog.open).toBe(false);
    const host = await start();
    host.context().projectCommand('storage');
    await settle();
    expect(dialogOf(host, 'storage-dialog').dialog.open).toBe(false);
  });
});
