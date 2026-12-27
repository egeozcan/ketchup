import { afterEach, describe, expect, it, vi } from 'vitest';
import { roomBelow } from '../src/utils/room-below.ts';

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
});
