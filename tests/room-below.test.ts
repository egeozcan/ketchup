import { afterEach, describe, expect, it, vi } from 'vitest';
import { roomBelow, visiblePart } from '../src/utils/room-below.ts';

/** An element that says it lies from `top` to `bottom`. */
function box(top: number, bottom: number, style = ''): HTMLElement {
  const element = document.createElement('div');
  element.style.cssText = style;
  element.getBoundingClientRect = () => ({ top, bottom } as DOMRect);
  return element;
}

describe('the room below a panel', () => {
  afterEach(() => {
    document.body.replaceChildren();
    document.body.style.cssText = '';
    vi.unstubAllGlobals();
  });

  it('goes to the end of the window, beyond an editor that is lower than that', () => {
    vi.stubGlobal('innerHeight', 800);
    const editor = box(60, 480), panel = box(108, 600, 'overflow-y: auto');
    editor.attachShadow({ mode: 'open' }).append(panel);
    document.body.append(editor);
    // The page's own is the window's.
    document.body.style.overflowY = 'hidden';
    expect(roomBelow(panel)).toBe(692);
  });

  it.each([['hidden', 372], ['visible', 692]])('or to where a frame around the editor cuts off what stands out, across shadow roots and slots (%s)', (overflow, room) => {
    vi.stubGlobal('innerHeight', 800);
    const frame = box(60, 480, `overflow-y: ${overflow}`), card = document.createElement('div'), editor = box(60, 480), panel = box(108, 600);
    editor.attachShadow({ mode: 'open' }).append(panel);
    card.attachShadow({ mode: 'open' }).append(frame);
    frame.append(document.createElement('slot'));
    card.append(editor);
    document.body.append(card);
    expect(roomBelow(panel)).toBe(room);
  });

  it('heeds a frame at the sides too', () => {
    vi.stubGlobal('innerWidth', 1440);
    vi.stubGlobal('innerHeight', 900);
    const frame = box(60, 480, 'overflow-x: hidden; overflow-y: hidden'), panel = box(108, 600, 'position: absolute');
    frame.style.position = 'relative';
    frame.getBoundingClientRect = () => ({ left: 200, right: 1100, top: 60, bottom: 480 } as DOMRect);
    frame.append(panel);
    document.body.append(frame);
    expect(visiblePart(panel)).toEqual({ left: 200, right: 1100, bottom: 480 });
  });

  it.each([
    ['one that is fixed', 'position: fixed', '', 692],
    ['one that is fixed in what is moved by a transform', 'position: fixed', 'transform: translateX(1px)', 192],
    ['one placed in something further out', 'position: absolute', '', 692],
    ['one placed in it', 'position: absolute', 'position: relative', 192],
    ['one that lies in it as it comes', '', '', 192],
  ])('is as large as that of the window where what is around an editor does not cut it off: %s', (_what, own, around, room) => {
    vi.stubGlobal('innerHeight', 800);
    const card = box(60, 300, `overflow-x: hidden; overflow-y: hidden; ${around}`), editor = box(60, 480, own), panel = box(108, 600, 'position: absolute');
    if (!own) editor.style.position = 'relative';
    editor.append(panel);
    card.append(editor);
    document.body.append(card);
    expect(roomBelow(panel)).toBe(room);
  });

  it('is not cut off by what is around a dialog, which lies over the whole page', () => {
    vi.stubGlobal('innerHeight', 800);
    const card = box(60, 300, 'overflow-x: hidden; overflow-y: hidden; transform: translateX(1px)'), dialog = box(60, 480, 'position: fixed'), panel = box(108, 600, 'position: absolute');
    const matches = dialog.matches;
    dialog.matches = selector => selector === ':modal' || matches.call(dialog, selector);
    dialog.append(panel);
    card.append(dialog);
    document.body.append(card);
    expect(roomBelow(panel)).toBe(692);
  });
});
