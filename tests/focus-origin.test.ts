import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FocusOrigin, isForFocused } from '../src/utils/focus-origin.ts';

// Whose Space and Enter are: the canvas's where a press left the focus, the
// control's where it came any other way.

let editor: HTMLElement, buttons: HTMLButtonElement[], origin: FocusOrigin;
const held: boolean[] = [];
let forCanvas = true;

beforeEach(() => {
  vi.useFakeTimers();
  editor = document.createElement('div');
  editor.tabIndex = 0;
  // The two buttons are in a shadow tree of the editor, as all of them are.
  const root = editor.attachShadow({ mode: 'open' });
  buttons = [0, 1].map(() => root.appendChild(document.createElement('button')));
  document.body.append(editor);
  held.length = 0;
  forCanvas = true;
  origin = new FocusOrigin(editor, () => forCanvas, now => held.push(now));
  origin.listen();
});
afterEach(() => {
  origin.unlisten();
  editor.remove();
  vi.useRealTimers();
});

const press = (el: HTMLElement) => {
  for (const type of ['pointerdown', 'pointerup', 'click']) {
    el.dispatchEvent(new Event(type, { bubbles: true, composed: true }));
    if (type === 'pointerdown') el.focus();
  }
};
function key(code: string, type: 'keydown' | 'keyup' = 'keydown', more: KeyboardEventInit = {}) {
  const e = new KeyboardEvent(type, { code, key: code === 'Space' ? ' ' : code, bubbles: true, composed: true, cancelable: true, ...more });
  const root = editor.shadowRoot!;
  (root.activeElement ?? document.activeElement ?? document.body).dispatchEvent(e);
  return e;
}
/** Whether a tap of Space is left to what has the focus. */
const pressesIt = () => {
  const [down, up] = [key('Space'), key('Space', 'keyup')];
  expect(down.defaultPrevented).toBe(up.defaultPrevented);
  expect(isForFocused(down)).toBe(!down.defaultPrevented);
  return !down.defaultPrevented;
};

describe('Space', () => {
  it('is the canvas\'s on what a press left the focus on, however long ago', () => {
    press(buttons[0]);
    expect(pressesIt()).toBe(false);
    vi.advanceTimersByTime(60_000);
    expect(pressesIt()).toBe(false);
    expect(held).toEqual([true, false, true, false]);
  });

  it('presses what Tab or an arrow key reached, and is held for the canvas all the same', () => {
    press(buttons[0]);
    key('Tab');
    buttons[1].focus();
    expect(pressesIt()).toBe(true);
    expect(held).toEqual([true, false]);
    // And going back to the one that was clicked is no click.
    key('Tab');
    buttons[0].focus();
    expect(pressesIt()).toBe(true);
    press(buttons[0]);
    expect(pressesIt()).toBe(false);
    key('ArrowRight');
    buttons[1].focus();
    expect(pressesIt()).toBe(true);
  });

  it('presses what a script gave the focus, before any press and well after one', () => {
    buttons[0].focus();
    expect(pressesIt()).toBe(true);
    press(buttons[0]);
    vi.advanceTimersByTime(700);
    buttons[1].focus();
    expect(pressesIt()).toBe(true);
  });

  it('doesn\'t where the editor moved the focus because of the press', () => {
    press(buttons[0]);
    vi.advanceTimersByTime(300);
    buttons[1].focus();
    vi.advanceTimersByTime(300);
    expect(pressesIt()).toBe(false);
  });

  it('is nobody\'s but theirs with Ctrl, Cmd or Alt, and where it types', () => {
    press(buttons[0]);
    for (const more of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) expect(key('Space', 'keydown', more).defaultPrevented).toBe(false);
    forCanvas = false;
    expect([key('Space').defaultPrevented, key('Space', 'keyup').defaultPrevented]).toEqual([false, false]);
    expect(held).toEqual([]);
  });

  it('is let go of once, wherever it comes up, and as the window loses the focus or the editor its page', () => {
    press(buttons[0]);
    key('Space');
    key('Space', 'keydown', { repeat: true });
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space', key: ' ' }));
    expect(held).toEqual([true, false]);
    key('Space');
    window.dispatchEvent(new Event('blur'));
    expect(key('Space', 'keyup').defaultPrevented).toBe(false);
    expect(held).toEqual([true, false, true, false]);
    key('Space');
    origin.unlisten();
    expect(held).toEqual([true, false, true, false, true, false]);
    expect(key('Space').defaultPrevented).toBe(false);
  });
});

it('another editor on the page has no say in it', () => {
  const other = document.createElement('div'), second = new FocusOrigin(other, () => false, () => {});
  document.body.append(other);
  second.listen();
  press(buttons[0]);
  expect(isForFocused(key('Enter'))).toBe(false);
  key('Tab');
  buttons[1].focus();
  expect(isForFocused(key('Enter'))).toBe(true);
  second.unlisten();
  other.remove();
});

it('Enter is the control\'s likewise, but only a control\'s', () => {
  buttons[0].focus();
  expect(isForFocused(key('Enter'))).toBe(true);
  press(buttons[0]);
  expect(isForFocused(key('Enter'))).toBe(false);
  key('Tab');
  editor.focus();
  expect(isForFocused(key('Enter'))).toBe(false);
});
