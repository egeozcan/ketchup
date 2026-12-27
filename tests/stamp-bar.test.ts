import { beforeEach, describe, expect, it, vi } from 'vitest';
import { openColours as open } from './colour-panel.ts';
import { installPictures, png } from './pictures.ts';
import { installWholeApp, settle } from './whole-app.ts';

// The stamp tool in the whole editor: one button in the bar, with a panel for
// the recent ones, and what the phone's sheet has in its place.

installWholeApp();

beforeEach(() => {
  installPictures();
  let n = 0;
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:picture-${n++}`);
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  // jsdom loads no images.
  vi.stubGlobal('Image', class {
    onload?: () => void;
    naturalWidth = 20;
    naturalHeight = 10;
    set src(_: string) { queueMicrotask(() => this.onload?.()); }
  });
});

/** The editor with the stamp tool, and `choose`, which presses a button that asks for files and gives it some. */
async function stamping(phone = false) {
  const s = await open();
  if (phone) {
    s.app._isMobile = true;
    s.app._state = { ...s.app._state, layersPanelOpen: false };
  }
  await s.tool('stamp');
  if (phone) {
    s.deep('app-toolbar')._popoverGroup = 3;
    await s.drawn();
  }
  const find = <T extends HTMLElement = HTMLButtonElement>(selector: string) => s.bar().shadowRoot.querySelector(selector) as T | null;
  const choose = async (button: HTMLElement, files: File[]) => {
    const inputs: HTMLInputElement[] = [], click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) { inputs.push(this); });
    s.press(button);
    click.mockRestore();
    expect(inputs).toHaveLength(1);
    Object.defineProperty(inputs[0], 'files', { value: files });
    await (inputs[0].onchange as unknown as () => Promise<void>)();
    await settle(5);
    await s.drawn();
  };
  const file = (name: string, content: BlobPart = png(20, 10)) => new File([content], name, { type: 'image/png' });
  const thumbs = () => [...s.bar().shadowRoot.querySelectorAll('.stamp-thumb')] as HTMLButtonElement[];
  return { ...s, find, choose, file, thumbs, trigger: () => find('.stamp-trigger')!, other: () => thumbs().find(b => b.getAttribute('aria-pressed') === 'false')! };
}

describe('the bar\'s stamp', () => {
  it('goes straight to the files where there is none yet, and shows the one that was chosen', async () => {
    const s = await stamping();
    expect([s.trigger().textContent!.trim(), s.trigger().getAttribute('aria-haspopup')]).toEqual(['Choose image\u2026', null]);
    await s.choose(s.trigger(), [s.file('a')]);
    expect(s.app._state.activeStampId).not.toBeNull();
    // Its picture stands in the button, which has a panel from now on that isn't in the way yet.
    expect([!!s.trigger().querySelector('img[src^="blob:"]'), s.trigger().getAttribute('aria-haspopup'), s.find('#stamp-panel')]).toEqual([true, 'dialog', null]);
    expect(s.find('.select-hint')!.textContent).toBe('Click the drawing to place the stamp');
    // Nothing of it takes a row of its own.
    expect(s.thumbs()).toEqual([]);
  });

  it('has the recent ones in its panel, which one that is chosen closes, with the keyboard back on the drawing', async () => {
    const s = await stamping();
    await s.choose(s.trigger(), [s.file('a'), s.file('b')]);
    const first = s.app._state.activeStampId;
    s.press(s.trigger());
    await s.drawn();
    expect([s.thumbs().map(b => b.getAttribute('aria-pressed')).sort(), s.trigger().getAttribute('aria-expanded')]).toEqual([['false', 'true'], 'true']);
    s.press(s.other());
    await settle(5);
    await s.drawn();
    expect([s.app._state.activeStampId === first, s.find('#stamp-panel'), s.focused()]).toEqual([false, null, s.app]);
    // By key as well, and Escape goes back to the button.
    s.trigger().focus();
    s.trigger().click();
    await s.drawn();
    s.thumbs()[0].focus();
    await s.key('Escape');
    expect([s.find('#stamp-panel'), s.focused() === s.trigger()]).toEqual([null, true]);
  });

  it('opens to say what became of files that aren\'t taken, once', async () => {
    const s = await stamping();
    await s.choose(s.trigger(), [s.file('no picture', 'text')]);
    expect(s.find('#stamp-panel [role=status]')!.textContent).toContain('No stamps were added');
    expect(s.find('.choose-image')).not.toBeNull();
    await s.choose(s.find('.choose-image')!, [s.file('a'), s.file('wide', png(4097, 1))]);
    expect(s.find('#stamp-panel [role=status]')!.textContent).toBe('1 stamp added; 1 skipped (10 MB / 4096 px limit).');
    await s.key('Escape');
    s.press(s.trigger());
    await s.drawn();
    expect(s.find('#stamp-panel [role=status]')!.textContent).toBe('');
  });

  it('says what is missing where the drawing is pressed without one', async () => {
    const s = await stamping(), says = vi.spyOn(s.canvas._selectionTool, 'say');
    const press = (type: string) => s.canvas.mainCanvas.dispatchEvent(Object.assign(
      new MouseEvent(type, { bubbles: true, composed: true, clientX: 40, clientY: 40, button: 0 }), { pointerId: 1, pointerType: 'mouse', isPrimary: true }));
    press('pointerdown');
    press('pointerup');
    expect(says).toHaveBeenCalledWith('Choose an image to stamp with first');
  });
});

it('the phone has them in the sheet, straight away', async () => {
  const s = await stamping(true);
  await s.choose(s.find('.choose-image')!, [s.file('a'), s.file('b')]);
  expect([s.thumbs().length, s.find('.stamp-trigger')]).toEqual([2, null]);
  const first = s.app._state.activeStampId;
  s.press(s.other());
  await settle(5);
  await s.drawn();
  expect(s.app._state.activeStampId).not.toBe(first);
  expect(s.find('.select-hint')!.textContent).toBe('Tap the drawing to place the stamp');
});
