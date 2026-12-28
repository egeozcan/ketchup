import { describe, expect, it, vi } from 'vitest';
import { MockBackend } from '../src/storage/testing/mock-backend.ts';
import type { ViewControls } from '../src/components/view-controls.ts';
import { heardOfFollowing, heardOfSnapping } from '../src/utils/gesture-settings.ts';
import type { View } from '../src/utils/view.ts';
import { installWholeApp, settle, start } from './whole-app.ts';

// The controls of the view, and Space, in the whole editor in a page.

installWholeApp();

async function open(options: { backend?: boolean } = {}) {
  const s = await start(options.backend ? new MockBackend() : undefined), { app } = s, { canvas } = app;
  // As on the app's own page.
  app.tabIndex = 0;
  // jsdom lays nothing out.
  Object.defineProperties(canvas, { _vw: { value: 600, configurable: true }, _vh: { value: 400, configurable: true } });
  canvas._view = { zoom: 2, panX: 200, panY: 100, angle: 0, mirrored: false };
  canvas._dispatchViewportChange();
  await app.updateComplete;
  const deep = (...path: string[]) => path.reduce((el: any, selector) => el?.shadowRoot.querySelector(selector), app) as any;
  const drawn = async () => { await app.updateComplete; await settle(2); };
  const controls = (place: string): ViewControls => {
    if (place === 'navigator') return deep('navigator-panel', 'view-controls');
    return deep('app-toolbar', 'tool-settings', 'view-controls') ?? deep('tool-settings', 'view-controls');
  };
  const button = (el: ViewControls, label: string) => [...el.shadowRoot!.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === label)!;
  const press = (el: HTMLElement) => {
    el.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }));
    el.focus();
    el.dispatchEvent(new Event('pointerup', { bubbles: true, composed: true }));
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
  };
  const focused = () => {
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    return el ?? document.body;
  };
  const key = (name: string, type: 'keydown' | 'keyup' = 'keydown', more: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent(type, { key: name, code: name === ' ' ? 'Space' : name, bubbles: true, composed: true, cancelable: true, ...more });
    focused().dispatchEvent(e);
    return e;
  };
  /** Whether Space is the canvas's, and whether what has the focus is left with it. */
  const space = () => {
    const down = key(' '), held = canvas._spaceHeld, up = key(' ', 'keyup');
    expect(up.defaultPrevented).toBe(down.defaultPrevented);
    expect(canvas._spaceHeld).toBe(false);
    return [held, !down.defaultPrevented];
  };
  return { ...s, canvas, deep, drawn, controls, button, press, focused, key, space, view: (): View => canvas._view };
}

describe('the controls', () => {
  it('in the navigator turn, mirror and go back, and say how the page lies', async () => {
    const s = await open(), row = s.controls('navigator'), field = () => row.shadowRoot!.querySelector<HTMLInputElement>('.angle')!;
    expect([...row.shadowRoot!.querySelectorAll('button')].map(b => b.getAttribute('aria-label'))).toEqual(['Turn view left', 'Turn view right', 'Mirror view', 'Turn view upright']);
    expect([field().value, s.button(row, 'Turn view upright').getAttribute('aria-disabled'), s.button(row, 'Mirror view').getAttribute('aria-pressed')]).toEqual(['0°', 'true', 'false']);
    s.press(s.button(row, 'Turn view left'));
    s.press(s.button(row, 'Mirror view'));
    await s.drawn();
    expect([s.view().angle, s.view().mirrored]).toEqual([15, true]);
    expect([field().value, s.button(row, 'Turn view upright').getAttribute('aria-disabled'), s.button(row, 'Mirror view').getAttribute('aria-pressed')]).toEqual(['15°', 'false', 'true']);
    s.press(s.button(row, 'Turn view upright'));
    await s.drawn();
    expect(s.view()).toEqual({ zoom: 2, panX: 200, panY: 100, angle: 0, mirrored: false });
  });

  it('take a typed angle, and give the keyboard back; Escape leaves it as it was', async () => {
    const s = await open(), field = s.controls('navigator').shadowRoot!.querySelector<HTMLInputElement>('.angle')!;
    const type = (text: string, end: string) => {
      field.focus();
      field.value = text;
      // As the browser does when Enter or leaving ends it.
      if (end === 'Enter') field.dispatchEvent(new Event('change'));
      s.key(end);
    };
    type('−17.25', 'Enter');
    await s.drawn();
    expect([s.view().angle, field.value, s.focused()]).toEqual([-17.2, '−17.2°', s.app]);
    type('north', 'Enter');
    expect([s.view().angle, field.value]).toEqual([-17.2, '−17.2°']);
    type('40', 'Escape');
    expect([s.view().angle, field.value, s.focused()]).toEqual([-17.2, '−17.2°', s.app]);
    // Which is no other key's: 5 is typed there.
    field.focus();
    s.key('5', 'keydown', { code: 'Digit5' });
    expect(s.view().angle).toBe(-17.2);
  });

  it('are the hand tool\'s bar, with the tick box for two fingers', async () => {
    const s = await open();
    s.context().setTool('hand');
    await s.drawn();
    const bar = s.controls('bar').shadowRoot!;
    expect([...bar.querySelectorAll('button.named')].map(b => b.textContent!.trim())).toEqual(['Mirror', 'Upright', 'Fit']);
    const box = bar.querySelector<HTMLInputElement>('label input')!;
    expect(box.checked).toBe(true);
    box.click();
    await s.drawn();
    expect([s.context().gestures, box.checked]).toEqual([{ turn: false, snap: true }, false]);
    (bar.querySelectorAll('button.named')[2] as HTMLElement).click();
    // 800 × 600 in 600 × 400, with some room around it.
    expect(s.view().zoom).toBeCloseTo(0.6);
  });

  it('are in the phone\'s More menu, with a slider that tells of the angle itself', async () => {
    const s = await open();
    s.app._isMobile = true;
    s.app._state = { ...s.app._state, layersPanelOpen: false };
    await s.drawn();
    const toolbar = s.deep('app-toolbar');
    toolbar._popoverGroup = -1;
    await s.drawn();
    const sheet = toolbar.shadowRoot.querySelector('view-controls[place=sheet]');
    const slider = sheet.shadowRoot.querySelector('input[type=range]') as HTMLInputElement;
    slider.value = '-60';
    slider.dispatchEvent(new Event('input'));
    await s.drawn();
    expect([s.view().angle, slider.getAttribute('aria-valuetext')]).toEqual([-60, '−60°']);
    // The slider says so already.
    expect(s.canvas._selectionTool.status).not.toMatch(/turned/);
  });

  it('are the badge on the canvas while the page is turned, which turns it back and leaves the keyboard where it is', async () => {
    const s = await open(), badge = s.canvas.shadowRoot.querySelector('view-badge'), button = () => badge.shadowRoot.querySelector('button');
    s.canvas.composite();
    await badge.updateComplete;
    expect(button()).toBeNull();
    s.context().turnView(17);
    s.canvas.composite();
    await badge.updateComplete;
    expect([button().getAttribute('aria-label'), button().textContent.trim()]).toEqual(['View turned by 17°. Turn upright', '17°']);
    const down = new MouseEvent('mousedown', { cancelable: true });
    button().dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    button().click();
    expect(s.view().angle).toBe(0);
    s.canvas.composite();
    await badge.updateComplete;
    expect(button()).toBeNull();
    // Reached and pressed by key, it leaves the keyboard to the editor.
    s.context().turnView(17);
    s.canvas.composite();
    await badge.updateComplete;
    button().focus();
    expect(document.activeElement!.shadowRoot!.activeElement).toBe(s.canvas);
    button().click();
    expect([document.activeElement, s.app.shadowRoot.activeElement]).toEqual([s.app, null]);
  });

  it('has the badge, and the buttons of what is open, above the phone\u2019s sheet with an adjustment', async () => {
    const s = await open();
    s.app._isMobile = true;
    s.context().addAdjustment('levels');
    await s.drawn();
    const canvas = s.canvas as HTMLElement & { coveredBelow: number }, sheet = s.deep('adjustment-editor');
    expect([sheet.sheet, canvas.coveredBelow]).toEqual([true, 0]);
    const of = (el: Element, height: number) => Object.defineProperty(el, 'offsetHeight', { value: height, configurable: true });
    of(sheet, 200);
    of(s.deep('app-toolbar'), 52);
    sheet.dispatchEvent(new Event('resized'));
    await s.drawn();
    expect([canvas.coveredBelow, canvas.style.getPropertyValue('--covered-below')]).toEqual([148, '148px']);
    // A handle where it stands sends the badge further up from there, not from the canvas's edge.
    s.context().turnView(17);
    const badge = s.canvas.shadowRoot.querySelector('view-badge');
    of(badge, 44);
    Object.defineProperty(badge, 'offsetWidth', { value: 77, configurable: true });
    vi.spyOn(s.canvas, '_grips').mockReturnValue([{ x: 0, y: 400 - 148 - 40, w: 30, h: 20 }]);
    s.canvas._placeOnView();
    expect(badge.style.translate).toBe('0 -29px');
    s.context().editAdjustment(null);
    await s.drawn();
    expect(canvas.coveredBelow).toBe(0);
  });
});

describe('Space', () => {
  it('is the canvas\'s with nothing or the editor focused, and on what was clicked', async () => {
    const s = await open();
    expect(s.space()).toEqual([false, true]);
    s.press(s.canvas);
    s.app.focus();
    expect(s.space()).toEqual([true, false]);
    const undo = s.deep('app-toolbar').shadowRoot.querySelector('button[title^="Undo"]') ?? s.controls('navigator').shadowRoot!.querySelector('button')!;
    s.press(undo);
    expect(s.space()).toEqual([true, false]);
    // Fallen to the page by a press here.
    (document.activeElement as HTMLElement).blur();
    expect(s.space()[0]).toBe(true);
  });

  it('is a slider\'s, tick box\'s or button\'s once Tab went there, and pans all the same', async () => {
    const s = await open();
    s.context().setTool('hand');
    await s.drawn();
    const box = s.controls('bar').shadowRoot!.querySelector<HTMLInputElement>('label input')!;
    s.press(box);
    expect(s.space()).toEqual([true, false]);
    s.key('Tab');
    s.button(s.controls('bar'), 'Mirror view').focus();
    expect(s.space()).toEqual([true, true]);
  });

  it('types in a field, and does what it did in a dialog, in Child Mode and where the project can\'t be edited', async () => {
    const s = await open({ backend: true }), field = s.controls('navigator').shadowRoot!.querySelector<HTMLInputElement>('.angle')!;
    s.press(field);
    expect(s.space()).toEqual([false, true]);
    const dialog = s.app.shadowRoot.appendChild(document.createElement('dialog'));
    dialog.showModal();
    dialog.innerHTML = '<button></button><input type="checkbox"><input type="range"><select></select>';
    for (const control of dialog.children) {
      s.press(control);
      expect([control.localName, ...s.space()]).toEqual([control.localName, false, true]);
    }
    dialog.remove();
    s.press(s.canvas);
    s.app.focus();
    s.context().setChildMode(true);
    await s.drawn();
    expect(s.space()).toEqual([false, true]);
    s.context().setChildMode(false);
    await s.drawn();
    s.app.focus();
    expect(s.space()[0]).toBe(true);
    s.app._readOnly = true;
    await s.drawn();
    expect(s.space()[0]).toBe(false);
  });

  it('is a character while text is typed on the canvas, after a click elsewhere too, but presses what Tab went to', async () => {
    const s = await open();
    s.context().setTool('text');
    await s.drawn();
    s.canvas._openText({ text: 'hello', position: { x: 20, y: 20 }, caret: [5, 5] });
    expect(s.canvas.isTextEditing()).toBe(true);
    const text = s.focused();
    expect(text.localName).toBe('textarea');
    expect(s.space()).toEqual([false, true]);
    const buttons = [...(s.deep('app-toolbar', 'tool-settings') ?? s.deep('tool-settings')).shadowRoot.querySelectorAll('button')] as HTMLElement[];
    const bold = buttons.find(b => /bold/i.test(b.title + b.getAttribute('aria-label')))!;
    const italic = buttons.find(b => /italic/i.test(b.title + b.getAttribute('aria-label')))!;
    s.press(bold);
    expect(s.focused()).toBe(bold);
    // The character goes where the focus is by the time the browser types it.
    expect(s.key(' ').defaultPrevented).toBe(false);
    expect([s.focused(), s.canvas._spaceHeld]).toEqual([text, false]);
    s.key(' ', 'keyup');
    s.press(bold);
    s.key('Tab');
    italic.focus();
    for (const name of [' ', 'Enter']) {
      expect(s.key(name).defaultPrevented).toBe(false);
      expect([s.focused(), s.canvas._spaceHeld]).toEqual([italic, false]);
    }
    // Any other goes into the text.
    s.key('!');
    expect(s.focused()).toBe(text);
    s.press(bold);
    s.key('Enter');
    expect(s.focused()).toBe(text);
  });
});

describe('what gestures do', () => {
  const stored = () => JSON.parse(localStorage.getItem('ketchup-gestures')!), news = () => window.dispatchEvent(new StorageEvent('storage', { key: 'ketchup-gestures' }));

  it('is kept by this browser, for other tabs too', async () => {
    const s = await open({ backend: true });
    s.context().setGestures({ turn: false });
    expect(stored()).toEqual({ turn: false, snap: true });
    expect((await open({ backend: true })).context().gestures).toEqual({ turn: false, snap: true });
    // As stored before there was anything to snap.
    localStorage.setItem('ketchup-gestures', '{"turn":false}');
    news();
    expect(s.context().gestures).toEqual({ turn: false, snap: true });
    s.context().setGestures({ snap: false });
    expect((await open({ backend: true })).context().gestures).toEqual({ turn: false, snap: false });
    localStorage.setItem('ketchup-gestures', '{"turn":');
    news();
    expect(s.context().gestures).toEqual({ turn: true, snap: true });
  });

  it('is nothing that an embedded editor reads or stores, nor what it has told of', async () => {
    localStorage.setItem('ketchup-gestures', '{"turn":false,"snap":false}');
    const s = await open(), before = Object.entries(localStorage);
    expect(s.context().gestures).toEqual({ turn: true, snap: true });
    s.context().setGestures({ snap: false });
    news();
    expect(s.context().gestures).toEqual({ turn: true, snap: false });
    // That is said once for as long as the page is open.
    expect([heardOfSnapping(true), heardOfSnapping(true), heardOfFollowing(true), heardOfFollowing(true)]).toEqual([false, true, false, true]);
    expect(Object.entries(localStorage)).toEqual(before);
    expect([heardOfSnapping(false), heardOfSnapping(false)]).toEqual([false, true]);
  });
});
