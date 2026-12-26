import { describe, expect, it, vi } from 'vitest';
import type { ColorPicker } from '../src/components/color-picker.ts';
import type { ToolType } from '../src/types.ts';
import { COLOUR_SETTINGS_KEY } from '../src/utils/colour-settings.ts';
import { installWholeApp, settle, start } from './whole-app.ts';
import { MockBackend } from '../src/storage/testing/mock-backend.ts';

// The colour panel in the whole editor in a page: its key, whose keys those of
// a swatch are, and what calls off a colour being picked.

installWholeApp();

async function open({ stored = false } = {}) {
  const s = await start(stored ? new MockBackend() : undefined), { app } = s, { canvas } = app;
  // As on the app's own page.
  app.tabIndex = 0;
  // jsdom lays nothing out.
  Object.defineProperties(canvas, { _vw: { value: 600, configurable: true }, _vh: { value: 400, configurable: true } });
  canvas._view = { zoom: 1, panX: 0, panY: 0, angle: 0, mirrored: false };
  const deep = (...path: string[]) => path.reduce((el: any, selector) => el?.shadowRoot.querySelector(selector), app) as any;
  const drawn = async () => { await app.updateComplete; await settle(3); };
  const bar = () => deep('tool-settings') ?? deep('app-toolbar', 'tool-settings');
  const picker = (): ColorPicker | null => bar()?.shadowRoot.querySelector('color-picker') ?? null;
  const focused = () => {
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    return (el ?? document.body) as HTMLElement;
  };
  const press = (el: HTMLElement) => {
    el.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }));
    el.focus();
    el.dispatchEvent(new Event('pointerup', { bubbles: true, composed: true }));
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, detail: 1 }));
  };
  const key = async (name: string, more: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent('keydown', { key: name, code: name === ' ' ? 'Space' : name, bubbles: true, composed: true, cancelable: true, ...more });
    focused().dispatchEvent(e);
    await drawn();
    return e;
  };
  const tool = async (activeTool: ToolType) => { s.context().setTool(activeTool); await drawn(); };
  return { ...s, canvas, deep, drawn, bar, picker, focused, press, key, tool };
}

describe('O', () => {
  it.each(['pencil', 'rectangle', 'line', 'fill', 'text', 'move', 'crop', 'eyedropper'] as ToolType[])('opens the panel with %s, with the keyboard at the ring, and closes it, whereupon that is the drawing\'s again', async activeTool => {
    const s = await open();
    await s.tool(activeTool);
    s.app.focus();
    expect((await s.key('o')).defaultPrevented).toBe(true);
    expect([s.picker()!.of, s.focused().className]).toEqual(['stroke', 'hue-input']);
    await s.key('o');
    expect([s.picker(), s.focused()]).toEqual([null, s.app]);
    // A tool's key right after.
    await s.key('b');
    expect(s.app._state.activeTool).toBe('pencil');
    await s.key('O'.toLowerCase());
    await s.key('Escape');
    expect([s.picker(), s.focused()]).toEqual([null, s.app]);
  });

  it('isn\'t taken where the bar has no colour, in a dialog\'s field or Child Mode', async () => {
    const s = await open();
    for (const activeTool of ['eraser', 'stamp', 'select', 'hand'] as ToolType[]) {
      await s.tool(activeTool);
      s.app.focus();
      expect([activeTool, (await s.key('o')).defaultPrevented, s.picker()]).toEqual([activeTool, false, null]);
    }
    await s.tool('pencil');
    s.context().layerCommand('add-mask');
    await s.drawn();
    s.app.focus();
    expect([(await s.key('o')).defaultPrevented, s.picker()]).toEqual([false, null]);
    s.context().layerCommand('delete-mask');
    await s.drawn();
    await s.key('o');
    expect(s.picker()).not.toBeNull();
    await s.key('o', { repeat: true });
    expect(s.picker()).not.toBeNull();
    // In the field with the digits it is typed.
    s.picker()!.shadowRoot!.querySelector<HTMLInputElement>('input[aria-label=Hex]')!.focus();
    expect([(await s.key('o')).defaultPrevented, !!s.picker()]).toEqual([false, true]);
    await s.key('Escape');
    s.context().setChildMode(true);
    await s.drawn();
    s.app.focus();
    expect((await s.key('o')).defaultPrevented).toBe(false);
    expect(s.deep('app-toolbar')._popoverGroup).toBeNull();
  });

  it('on the phone opens the tool\'s sheet at the page with the picker', async () => {
    const s = await open();
    s.app._isMobile = true;
    s.app._state = { ...s.app._state, layersPanelOpen: false };
    await s.drawn();
    s.app.focus();
    await s.key('o');
    expect([s.picker()!.of, s.focused().className, s.bar().hasAttribute('page')]).toEqual(['stroke', 'hue-input', true]);
    await s.key('o');
    expect([s.deep('app-toolbar')._popoverGroup, s.focused()]).toEqual([null, s.app]);
    await s.key('o');
    await s.key('Escape');
    expect([s.deep('app-toolbar')._popoverGroup, s.focused()]).toEqual([null, s.app]);
  });
});

describe('the keys of a swatch', () => {
  const KEYS: [string, KeyboardEventInit?][] = [['ArrowRight'], ['Delete'], ['Backspace'], ['ArrowLeft', { altKey: true }], ['Enter'], [' ']];

  /** The editor with something that these keys are for, a swatch having the focus. */
  async function reached(how: 'by key' | 'by press', prepare: (s: Awaited<ReturnType<typeof open>>) => Promise<void>) {
    const s = await open();
    await prepare(s);
    s.press(s.bar().shadowRoot.querySelector('.color-trigger'));
    await s.drawn();
    const swatches = s.picker()!.shadowRoot!.querySelector('colour-swatches')!.shadowRoot!, [swatch] = [...swatches.querySelectorAll('button')].slice(2);
    if (how === 'by press') s.press(swatch);
    else {
      await s.key('Tab');
      swatch.focus();
    }
    await s.drawn();
    const state = () => [s.looks(), !!s.canvas.selection, s.canvas._textEditing && s.canvas._textAreaEl.value, JSON.stringify(s.canvas.getTransformValues())];
    return { ...s, swatch, state };
  }
  const selected = async (s: Awaited<ReturnType<typeof open>>) => {
    for (let i = 0; i < 9; i++) s.draw(i);
    s.canvas.selectAll();
  };
  const typing = async (s: Awaited<ReturnType<typeof open>>) => {
    await s.tool('text');
    s.canvas._openText({ text: 'hello', position: { x: 5, y: 5 }, caret: [5, 5] });
  };
  const floating = async (s: Awaited<ReturnType<typeof open>>) => {
    await selected(s);
    s.canvas._liftSelection();
    s.context().setTool('move');
    await s.drawn();
  };

  it.each([['something is selected', selected], ['text is typed', typing], ['pixels float', floating]])('are its own where Tab brought the focus, while %s', async (_, prepare) => {
    const s = await reached('by key', prepare), before = s.state();
    expect(s.focused()).toBe(s.swatch);
    for (const [name, more] of KEYS) {
      await s.key(name, more);
      expect([name, s.state()]).toEqual([name, before]);
    }
    expect([s.focused().localName, !!s.picker()]).toEqual(['button', true]);
    expect(s.app._state.strokeColor).toBe('#000000');
  });

  it('after a press on it are for what is selected, the float or the text', async () => {
    const a = await reached('by press', selected), painted = a.looks();
    expect(a.app._state.strokeColor).toBe('#ff0000');
    await a.key('Delete');
    expect(a.looks()).not.toBe(painted);
    const b = await reached('by press', floating);
    expect(b.canvas.isTransformActive()).toBe(true);
    await b.key('ArrowRight');
    expect(b.canvas.getTransformValues().x).toBe(1);
    await b.key('Enter');
    expect(b.canvas.isTransformActive()).toBe(false);
    const c = await reached('by press', typing);
    await c.key('Enter');
    // Where the key lands then.
    expect(c.focused()).toBe(c.canvas._textAreaEl);
  });
});

describe('while a colour is being picked', () => {
  const picking = async () => {
    const s = await open();
    s.press(s.bar().shadowRoot.querySelector('.color-trigger'));
    await s.drawn();
    s.press(s.picker()!.shadowRoot!.querySelector('.pick')!);
    await s.drawn();
    return s;
  };

  it('the panel is gone, the editor has the keyboard, and the chip says what is waited for, with a way out', async () => {
    const s = await picking(), chip = () => s.canvas.shadowRoot.querySelector('.selection-chip');
    expect([s.picker(), s.focused(), s.canvas.isPicking]).toEqual([null, s.app, true]);
    expect([chip().getAttribute('aria-label'), chip().querySelector('.text').textContent]).toEqual(['Colour', 'Click the colour for the stroke']);
    expect(s.canvas.shadowRoot.querySelector('#loupe').hidden).toBe(true);
    s.press(chip().querySelector('button'));
    await s.drawn();
    expect([s.canvas.isPicking, chip(), s.focused(), s.canvas.shadowRoot.querySelector('#loupe')]).toEqual([false, null, s.app, null]);
  });

  it('a press on another control calls it off and does what it does, but not one that only moves the view', async () => {
    const s = await picking(), control = (el: HTMLElement) => s.press(el);
    const row = s.deep('navigator-panel', 'view-controls').shadowRoot;
    control(row.querySelector('button[aria-label="Turn view right"]'));
    await s.drawn();
    expect([s.canvas._view.angle, s.canvas.isPicking]).toEqual([15, true]);
    control(s.canvas.shadowRoot.querySelector('view-badge').shadowRoot.querySelector('button'));
    await s.drawn();
    expect([s.canvas._view.angle, s.canvas.isPicking]).toEqual([0, true]);
    control(s.deep('app-toolbar').shadowRoot.querySelector('button[aria-label="Rectangle select"], button[aria-label="Select"]') ?? s.deep('app-toolbar').shadowRoot.querySelector('.tools button'));
    await s.drawn();
    expect([s.app._state.activeTool, s.canvas.isPicking]).toEqual(['select', false]);
    // A screen reader's press has no pointer.
    s.context().pickFromDrawing('fill');
    expect(s.canvas.isPicking).toBe(true);
    s.deep('app-toolbar').shadowRoot.querySelectorAll('.tools button')[1].click();
    expect([s.app._state.activeTool, s.canvas.isPicking]).toEqual(['move', false]);
  });

  it('a button that was reached by other ways than a press has Enter and Space, with a float too', async () => {
    const s = await open();
    for (let i = 0; i < 9; i++) s.draw(i);
    s.canvas.selectAll();
    s.canvas._liftSelection();
    s.context().setTool('move');
    s.context().pickFromDrawing('stroke');
    await s.drawn();
    s.canvas.shadowRoot.querySelector('.selection-chip button').focus();
    for (const name of ['Enter', ' ']) expect([(await s.key(name)).defaultPrevented, s.canvas.isPicking, s.canvas.isTransformActive()]).toEqual([false, true, true]);
    // The browser presses it.
    s.focused().click();
    await s.drawn();
    expect([s.canvas.isPicking, s.canvas.isTransformActive(), s.focused()]).toEqual([false, true, s.app]);
  });

  it('with text open Space is the canvas\'s, not a character', async () => {
    const s = await open();
    await s.tool('text');
    s.canvas._openText({ text: 'hello', position: { x: 5, y: 5 }, caret: [5, 5] });
    s.context().pickFromDrawing('stroke');
    await s.drawn();
    expect([(await s.key(' ')).defaultPrevented, s.canvas._spaceHeld, s.canvas._textAreaEl.value, s.focused()]).toEqual([true, true, 'hello', s.app]);
  });
});

describe('the recent colours', () => {
  it('are there after a reload, and come from other tabs', async () => {
    localStorage.setItem(COLOUR_SETTINGS_KEY, JSON.stringify({ recent: ['#12ab34'], numbers: true }));
    const s = await open({ stored: true });
    expect(s.context().colours).toEqual({ recent: ['#12ab34'], numbers: true });
    localStorage.setItem(COLOUR_SETTINGS_KEY, JSON.stringify({ recent: ['#445566', '#12ab34'], numbers: true }));
    window.dispatchEvent(new StorageEvent('storage', { key: COLOUR_SETTINGS_KEY }));
    expect(s.context().colours.recent).toEqual(['#445566', '#12ab34']);
    s.canvas.dispatchEvent(new CustomEvent('painted', { detail: ['#778899'] }));
    expect(JSON.parse(localStorage.getItem(COLOUR_SETTINGS_KEY)!).recent).toEqual(['#778899', '#445566', '#12ab34']);
  });

  it('are nothing that an embedded editor reads or stores', async () => {
    localStorage.setItem(COLOUR_SETTINGS_KEY, JSON.stringify({ recent: ['#12ab34'], numbers: true }));
    const s = await open(), set = vi.spyOn(Storage.prototype, 'setItem');
    expect(s.context().colours).toEqual({ recent: [], numbers: false });
    s.canvas.dispatchEvent(new CustomEvent('painted', { detail: ['#778899'] }));
    s.context().setColours({ numbers: true });
    window.dispatchEvent(new StorageEvent('storage', { key: COLOUR_SETTINGS_KEY }));
    expect(s.context().colours).toEqual({ recent: ['#778899'], numbers: true });
    expect(set.mock.calls.filter(([key]) => key === COLOUR_SETTINGS_KEY)).toEqual([]);
  });
});
