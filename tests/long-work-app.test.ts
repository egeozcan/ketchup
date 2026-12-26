import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LongWork } from '../src/utils/before-long-work.ts';
import * as documentTransform from '../src/utils/document-transform.ts';
import { backendOf, installWholeApp, settle, SIDE, start } from './whole-app.ts';

// The sign of long work in the whole app: how it shows, the size dialogs that
// are the sign themselves, and what else comes while it is painted.

installWholeApp();
let frames: FrameRequestCallback[];
beforeEach(() => {
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => frames.push(frame));
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames[id - 1] = () => undefined; });
});
afterEach(() => { frames = []; });

/** Has the browser paint two frames. */
const paint = async () => {
  for (let i = 0; i < 2; i++) {
    for (const frame of frames.splice(0)) frame(0);
    await settle(2);
  }
};

/** An app in which everything takes long from here on. */
async function app(backend?: Parameters<typeof start>[0]) {
  const s = await start(backend), work: LongWork = s.app._longWork;
  await s.create('First');
  s.draw(3);
  await s.app.updateComplete;
  work.from = 0;
  const root: ShadowRoot = s.app.shadowRoot;
  return {
    ...s, work,
    sign: () => root.querySelector('busy-sign')!.shadowRoot!.querySelector('[role=status]')!.textContent!.trim(),
    size: () => [s.app._state.documentWidth, s.app._state.documentHeight],
    /** Opens a size dialog and types a width. */
    async asks(command: 'resize-image' | 'resize-canvas', width: number) {
      s.context().imageCommand(command);
      const dialog = root.querySelector(`${command}-dialog`) as any;
      await dialog.updateComplete;
      const $ = <E extends HTMLElement>(at: string) => dialog.shadowRoot.querySelector(at) as E, field = $<HTMLInputElement>('#width');
      field.value = String(width);
      field.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      await dialog.updateComplete;
      return { dialog, $, field, says: () => $('.primary').textContent!.trim(), press: async () => { $('.primary').click(); await settle(2); } };
    },
  };
}
const key = (at: EventTarget, name: string) => at.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, composed: true, cancelable: true }));

describe('the sign', () => {
  it('stands over the canvas, there for a screen reader all the time, until the work is done', async () => {
    const s = await app();
    expect(s.sign()).toBe('');
    s.context().imageCommand('flip-vertical');
    await s.app.updateComplete;
    await settle(2);
    expect(s.sign()).toBe('Flipping the image\u2026');
    expect(s.app.canvas.getHistory()).toHaveLength(1);
    await paint();
    expect(s.sign()).toBe('');
    expect(s.app.canvas.getHistory()).toHaveLength(2);
  });

  it('says in a notice what only the work found out', async () => {
    const s = await app();
    s.context().imageCommand('rotate-left');
    vi.spyOn(documentTransform, 'transformLayers').mockImplementation(() => { throw new RangeError('no memory'); });
    s.context().undo();
    await settle(2);
    expect(s.notice()!.textContent).toContain('This browser can\u2019t make an image of');
    await paint();
    // Undo was for what there was then.
    expect(s.app.canvas.getHistoryIndex()).toBe(-1);
  });

  it('makes an autosave wait, but no other', async () => {
    const s = await app(await backendOf()), { work } = s;
    await s.save();
    expect(work.waiting).toBe(false);
    s.context().imageCommand('rotate-left');
    s.app._scheduleSave();
    const saved = vi.spyOn(s.app, '_save');
    await new Promise(resolve => setTimeout(resolve, 60));
    expect(work.waiting).toBe(true);
    expect(saved).not.toHaveBeenCalled();
    await s.save();
    expect(work.waiting).toBe(false);
    expect(s.app._hasUnsavedWork()).toBe(false);
    expect((await s.app._backend.history.getEntries(s.app._currentProject.id)).length).toBe(2);
  });

  it('has the work done before the project is another, or the host hears of the document', async () => {
    const s = await app(await backendOf()), first = s.app._currentProject;
    s.context().imageCommand('rotate-left');
    await s.create('Other');
    s.work.from = Infinity;
    await s.open(first);
    expect(s.app.canvas.getHistory().map((e: { type: string }) => e.type)).toEqual(['patch', 'crop']);

    const host = await app();
    host.app.markSaved();
    host.context().imageCommand('rotate-left');
    expect(host.app.modified).toBe(true);
    host.context().imageCommand('rotate-left');
    host.app.markSaved();
    expect(host.app.modified).toBe(false);
  });
});

describe('a size dialog', () => {
  it('is the sign itself, and closes as it is done', async () => {
    const s = await app(), d = await s.asks('resize-image', 50);
    await d.press();
    expect([d.dialog.open, d.says(), s.sign(), s.size()]).toEqual([true, 'Resizing\u2026', '', [SIDE, SIDE]]);
    await paint();
    expect([d.dialog.open, s.size()]).toEqual([false, [50, 50]]);
  });

  it('stays with the reason: at once where that is known, else when the work has found it out', async () => {
    const s = await app(), d = await s.asks('resize-canvas', 60);
    const none = vi.spyOn(documentTransform, 'canAllocateCanvas').mockReturnValue(false);
    await d.press();
    expect(s.work.waiting).toBe(false);
    expect([d.dialog.open, d.says(), s.size()]).toEqual([true, 'Resize', [SIDE, SIDE]]);
    expect(d.dialog.shadowRoot.textContent).toContain('This browser can\u2019t make an image of 60 \u00d7 100 pixels with these layers.');
    none.mockReturnValue(true);
    const fails = vi.spyOn(documentTransform, 'transformLayers').mockImplementation(() => { throw new RangeError('no memory'); });
    await d.press();
    expect(d.says()).toBe('Resizing\u2026');
    await paint();
    expect([d.dialog.open, d.says(), s.size()]).toEqual([true, 'Resize', [SIDE, SIDE]]);
    expect(d.dialog.shadowRoot.textContent).toContain('This browser can\u2019t make an image of');
    // It is itself again.
    fails.mockRestore();
    await d.press();
    await paint();
    expect([d.dialog.open, s.size()]).toEqual([false, [60, SIDE]]);
  });

  it('is done once by Enter in its gap, and then closed', async () => {
    const s = await app(), d = await s.asks('resize-image', 50);
    await d.press();
    key(d.field, 'Enter');
    expect(s.size()).toEqual([50, 50]);
    await settle(2);
    await paint();
    expect([d.dialog.open, s.app.canvas.getHistory().length]).toEqual([false, 2]);
  });

  it('is closed by Escape in its gap, with the work done', async () => {
    const s = await app(), d = await s.asks('resize-image', 50);
    await d.press();
    key(d.field, 'Escape');
    d.$('dialog').dispatchEvent(new Event('cancel', { cancelable: true }));
    expect([d.dialog.open, s.size(), s.app.canvas.getHistory().length]).toEqual([false, [50, 50], 2]);
    await paint();
    expect(d.dialog.open).toBe(false);
  });

  it('that is dismissed as the tab goes read-only has done it', async () => {
    const s = await app(), d = await s.asks('resize-image', 50);
    await d.press();
    s.app._readOnly = true;
    await s.app.updateComplete;
    expect([d.dialog.open, s.size()]).toEqual([false, [50, 50]]);
  });

  it('asks again as it did if the page went and came back', async () => {
    const s = await app(), d = await s.asks('resize-image', 50);
    await d.press();
    window.dispatchEvent(new Event('pagehide'));
    await settle(2);
    expect([d.dialog.open, d.says(), d.field.value, s.size()]).toEqual([true, 'Resize', '50', [SIDE, SIDE]]);
  });
});
