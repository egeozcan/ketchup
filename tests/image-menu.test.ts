import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ContextProvider } from '@lit/context';
import '../src/components/image-menu.ts';
import { ToolSettings } from '../src/components/tool-settings.ts';
import { AppToolbar } from '../src/components/app-toolbar.ts';
import type { ImageMenu } from '../src/components/image-menu.ts';
import type { Refusal } from '../src/components/editor-dialog.ts';
import type { ResizeImageDialog } from '../src/components/resize-image-dialog.ts';
import { describeSides, type ResizeCanvasDialog } from '../src/components/resize-canvas-dialog.ts';
import type { NewProjectDialog } from '../src/components/new-project-dialog.ts';
import { drawingContext, type DrawingContextValue } from '../src/contexts/drawing-context.ts';
import { screenSize } from '../src/components/document-presets.ts';
import { freeProjectName } from '../src/utils/free-name.ts';
import { makeAdjustment, makeAppCanvasStub, makeCanvas, makeState, polyfillModalDialogs } from './helpers.ts';

beforeAll(async () => {
  polyfillModalDialogs();
  await import('../src/components/resize-image-dialog.ts');
  await import('../src/components/new-project-dialog.ts');
});
afterEach(() => document.body.replaceChildren());

async function inContext<T extends HTMLElement & { updateComplete: Promise<boolean> }>(el: T, overrides: Partial<DrawingContextValue> = {}) {
  const host = document.createElement('div');
  new ContextProvider(host, {
    context: drawingContext,
    initialValue: {
      state: makeState({ activeTool: 'pencil', documentWidth: 800, documentHeight: 600, layersPanelOpen: false }),
      isMobile: false, projectList: [], gestures: { turn: true, snap: true }, imageCommand: vi.fn(), projectCommand: vi.fn(), ...overrides,
    } as DrawingContextValue,
  });
  host.append(el);
  document.body.append(host);
  await el.updateComplete;
  return el;
}
const key = (k: string, more: KeyboardEventInit = {}) => new KeyboardEvent('keydown', { key: k, bubbles: true, composed: true, cancelable: true, ...more });

describe('image menu', () => {
  async function menu(overrides: Partial<DrawingContextValue> = {}) {
    const el = await inContext(document.createElement('image-menu') as ImageMenu, overrides);
    const root = el.shadowRoot!;
    const trigger = root.querySelector<HTMLButtonElement>('.trigger')!;
    const items = () => [...root.querySelectorAll<HTMLButtonElement>('[role=menuitem]')];
    const settle = async () => { await el.updateComplete; await Promise.resolve(); };
    return { el, root, trigger, items, settle, focused: () => root.activeElement?.querySelector('.label')?.textContent };
  }

  it('shows the size on a labelled button and lists what can be done to the whole image', async () => {
    const { root, trigger, items, settle } = await menu();
    expect(trigger.textContent).toContain('800 \u00d7 600');
    expect(trigger.querySelector('.word')!.textContent).toBe('Image');
    expect(trigger.title).toBe('Image: resize, rotate or flip it (Shift+H flips it, N only mirrors the view)');
    expect(trigger.getAttribute('aria-label')).toBe('Image, 800 \u00d7 600: resize, rotate or flip it');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    trigger.click();
    await settle();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(root.querySelector('.heading')!.textContent).toBe('Whole image');
    expect(items().map(i => i.querySelector('.label')!.textContent)).toEqual([
      'Resize image\u2026', 'Resize canvas\u2026', 'Rotate left', 'Rotate right', 'Flip horizontally', 'Flip vertically',
    ]);
    expect(items().map(i => i.querySelector('kbd')?.textContent)).toEqual([undefined, undefined, 'Shift+L', 'Shift+R', 'Shift+H', 'Shift+V']);
    expect(items()[4].getAttribute('aria-keyshortcuts')).toBe('Shift+H');
    expect(items()[4].title).toBe('Flips the image itself. N only mirrors the view');
  });

  it('moves by arrow keys, Home, End and letters, and keeps these from the app', async () => {
    const { el, root, trigger, settle, focused } = await menu();
    const heard = vi.fn();
    el.parentElement!.addEventListener('keydown', heard);
    trigger.dispatchEvent(key('ArrowDown'));
    await settle();
    expect(focused()).toBe('Resize image\u2026');
    const press = (k: string) => root.activeElement!.dispatchEvent(key(k));
    press('ArrowDown'); expect(focused()).toBe('Resize canvas\u2026');
    press('End'); expect(focused()).toBe('Flip vertically');
    press('ArrowDown'); expect(focused()).toBe('Resize image\u2026');
    press('ArrowUp'); expect(focused()).toBe('Flip vertically');
    press('Home'); press('f'); expect(focused()).toBe('Flip horizontally');
    expect(heard).not.toHaveBeenCalled();
  });

  it('runs the shortcuts it shows, once per press', async () => {
    const imageCommand = vi.fn();
    const { root, trigger, items, settle } = await menu({ imageCommand });
    trigger.click();
    await settle();
    root.activeElement!.dispatchEvent(key('H', { shiftKey: true, repeat: true }));
    expect(imageCommand).not.toHaveBeenCalled();
    root.activeElement!.dispatchEvent(key('H', { shiftKey: true }));
    await settle();
    expect(imageCommand).toHaveBeenCalledExactlyOnceWith('flip-horizontal');
    expect(items()).toEqual([]);
    expect(root.activeElement).toBe(trigger);
  });

  it('closes on Escape without the app hearing it, and gives focus back to its button', async () => {
    const { el, root, trigger, items, settle } = await menu();
    trigger.click();
    await settle();
    const heard = vi.fn();
    el.parentElement!.addEventListener('keydown', heard);
    const escape = key('Escape');
    root.activeElement!.dispatchEvent(escape);
    await settle();
    expect(items()).toEqual([]);
    expect(escape.defaultPrevented).toBe(true);
    expect(heard).not.toHaveBeenCalled();
    expect(root.activeElement).toBe(trigger);
  });

  it('closes on a press elsewhere, runs what is chosen, and is off while the image cannot be changed', async () => {
    const imageCommand = vi.fn();
    const { trigger, items, settle } = await menu({ imageCommand });
    trigger.click();
    await settle();
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }));
    await settle();
    expect(items()).toEqual([]);
    trigger.click();
    await settle();
    items()[3].click();
    await settle();
    expect(imageCommand).toHaveBeenCalledExactlyOnceWith('rotate-right');
    expect(items()).toEqual([]);
    expect((await menu({ imageEditable: false })).trigger.disabled).toBe(true);
  });

  it('is in the desktop bar for every tool, the select tool with and without a transform, and embedded', async () => {
    const values = { x: 0, y: 0, width: 1, height: 1, rotation: 0, skewX: 0, skewY: 0, flipH: false, flipV: false };
    for (const overrides of [
      { state: makeState({ activeTool: 'pencil' }) },
      { state: makeState({ activeTool: 'select' }) },
      { state: makeState({ activeTool: 'select' }), transformActive: true, getTransformValues: () => values },
      { state: makeState({ activeTool: 'eraser' }), embedded: true },
    ]) {
      const settings = await inContext(new ToolSettings(), overrides);
      expect(settings.shadowRoot!.querySelectorAll('image-menu')).toHaveLength(1);
    }
    const phone = await inContext(new ToolSettings(), { state: makeState({ activeTool: 'select' }), isMobile: true });
    expect(phone.shadowRoot!.querySelector('image-menu')).toBeNull();
  });

  it('has its commands, and those for projects, in the phone\'s More menu', async () => {
    const imageCommand = vi.fn(), projectCommand = vi.fn();
    const toolbar = await inContext(new AppToolbar(), { isMobile: true, imageCommand, projectCommand });
    const more = async (label: string) => {
      toolbar.shadowRoot!.querySelector<HTMLButtonElement>('button[title="More"]')!.click();
      await toolbar.updateComplete;
      const popover = toolbar.shadowRoot!.querySelector('.popover')!;
      expect([...popover.querySelectorAll('.popover-label')].map(l => l.textContent)).toContain('Whole image \u00b7 800 \u00d7 600');
      [...popover.querySelectorAll('button')].find(b => b.textContent!.trim() === label)!.click();
      await toolbar.updateComplete;
      expect(toolbar.shadowRoot!.querySelector('.popover')).toBeNull();
    };
    await more('Resize canvas\u2026');
    await more('Flip vertically');
    expect(imageCommand.mock.calls).toEqual([['resize-canvas'], ['flip-vertical']]);
    await more('New project');
    expect(projectCommand).toHaveBeenCalledExactlyOnceWith('new');
  });
});

/** A dialog on the page, and what the tests do with it. */
async function dialogOf<T extends HTMLElement & { updateComplete: Promise<boolean> }>(tag: string, open: (d: T) => void) {
  const el = document.createElement(tag) as T;
  document.body.append(el);
  open(el);
  await el.updateComplete;
  await Promise.resolve();
  const root = el.shadowRoot!;
  const $ = <E extends HTMLElement = HTMLElement>(s: string) => root.querySelector<E>(s)!;
  return {
    el, root, $,
    type: async (id: string, value: string) => {
      const input = $<HTMLInputElement>(id);
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await el.updateComplete;
    },
    press: async (s: string) => { $(s).click(); await el.updateComplete; },
    enter: async (s: string, more = {}) => { $(s).dispatchEvent(key('Enter', more)); await el.updateComplete; },
    text: (s: string) => $(s).textContent!.replace(/\s+/g, ' ').trim(),
    chip: (label: string) => [...root.querySelectorAll<HTMLButtonElement>('.chip')].find(b => b.textContent!.trim() === label)!,
    shown: () => $<HTMLDialogElement>('dialog').hasAttribute('open'),
  };
}

describe('Resize image dialog', () => {
  const open = (apply = vi.fn((): Refusal => null), layers = 1) => dialogOf<ResizeImageDialog>('resize-image-dialog',
    d => d.show({ width: 800, height: 600, layers }, apply));

  it('keeps proportions unless told not to, and says what will come of it', async () => {
    const apply = vi.fn(() => null);
    const d = await open(apply);
    expect(d.text('.subtitle')).toBe('Stretches or shrinks the drawing');
    expect(d.root.activeElement).toBe(d.$('#width'));
    await d.type('#width', '400');
    expect(d.$<HTMLInputElement>('#height').value).toBe('300');
    expect(d.text('.result')).toBe('400 \u00d7 300, was 800 \u00d7 600 (50%)');
    const keep = d.$<HTMLInputElement>('.keep input');
    keep.checked = false;
    keep.dispatchEvent(new Event('change'));
    await d.type('#height', '600');
    expect(d.$<HTMLInputElement>('#width').value).toBe('400');
    expect(d.text('.result')).toContain('50% wide, 100% high');
    await d.enter('#height');
    expect(apply).toHaveBeenCalledExactlyOnceWith({ width: 400, height: 600, smooth: true });
    expect(d.shown()).toBe(false);
  });

  it('has 50% and 200%, of the present size, and pixelated scaling', async () => {
    const apply = vi.fn(() => null);
    const d = await open(apply);
    d.chip('200%').click();
    d.chip('50%').click();
    d.chip('200%').click();
    d.root.querySelectorAll<HTMLInputElement>('input[type=radio]')[1].click();
    await d.press('.primary');
    expect(apply).toHaveBeenCalledExactlyOnceWith({ width: 1600, height: 1200, smooth: false });
    // Not offered where it would be too large.
    const big = await dialogOf<ResizeImageDialog>('resize-image-dialog', el => el.show({ width: 9000, height: 9000, layers: 1 }, apply));
    expect(big.chip('200%').disabled).toBe(true);
    expect(big.chip('50%').disabled).toBe(false);
  });

  it('says that enlarging adds no detail, only when it enlarges', async () => {
    const d = await open();
    const said = () => d.text('.result').includes("Enlarging gives more pixels, but doesn't add detail.");
    expect(said()).toBe(false);
    d.chip('200%').click();
    await d.el.updateComplete;
    expect(said()).toBe(true);
    d.chip('50%').click();
    await d.el.updateComplete;
    expect(said()).toBe(false);
  });

  it('notes that a very large size is slow', async () => {
    const d = await open();
    await d.type('#width', '5000');
    expect(d.text('.result')).not.toContain('slow');
    await d.type('#width', '12000');
    expect(d.text('.result')).toContain('Very large images can be slow to draw on and save.');
  });

  it('says which filters can\'t grow or shrink along, and where they end', async () => {
    const blur = (id: string, name: string, radius: number) => makeAdjustment(id, { type: 'blur', settings: { radius, keepOutline: false } }, { name });
    const layers = [blur('a', 'Blur', 60), blur('b', 'Soft', 70), blur('c', 'Blur 3', 40), makeAdjustment('d', { type: 'pixelate', settings: { size: 3, keepOutline: false } }, { name: 'Pixelate' })];
    const d = await dialogOf<ResizeImageDialog>('resize-image-dialog', el => el.show({ width: 800, height: 600, layers: 1 }, vi.fn(() => null), layers));
    expect(d.text('.result')).toBe('800 \u00d7 600, the same as now');
    d.chip('200%').click();
    await d.el.updateComplete;
    expect(d.text('.result')).toMatch(/“Blur” and “Soft” can't grow along: their radius ends at 100 px\.$/);
    d.chip('50%').click();
    await d.el.updateComplete;
    expect(d.text('.result')).toMatch(/“Pixelate” can't shrink along: its size ends at 2 px\.$/);
  });

  it('says what is wrong as it is typed, and applies nothing until it is right', async () => {
    const apply = vi.fn(() => null);
    const d = await open(apply, 3);
    for (const [value, message] of [['', /Enter a width/], ['0', /at least 1/], ['1.5', /whole number/], ['20000', /at most 16384/], ['16000', /3 layers/]] as const) {
      await d.type('#width', value);
      expect(d.text('#size-error')).toMatch(message);
      expect(d.$('#width').getAttribute('aria-invalid')).toBe('true');
      await d.press('.primary');
    }
    expect(apply).not.toHaveBeenCalled();
    expect(d.shown()).toBe(true);
    expect(d.root.activeElement).toBe(d.$('#width'));
  });

  it('stays open with the reason when it cannot be done, and does nothing for the size it has', async () => {
    const apply = vi.fn(() => 'No room.');
    const d = await open(apply);
    await d.press('.primary');
    expect(apply).not.toHaveBeenCalled();
    expect(d.shown()).toBe(false);
    d.el.show({ width: 800, height: 600, layers: 1 }, apply);
    await d.el.updateComplete;
    await d.type('#width', '900');
    await d.press('.primary');
    expect(d.shown()).toBe(true);
    expect(d.root.textContent).toContain('No room.');
  });

  it('is the sign of what takes long: it stands still until that is done, or says why it could not be', async () => {
    let answer!: { resolve: (problem: string | null) => void; reject: (err: unknown) => void };
    const apply = vi.fn(() => new Promise<string | null>((resolve, reject) => { answer = { resolve, reject }; }));
    const d = await open(apply), says = () => d.text('.primary'), settle = async () => { await new Promise(resolve => setTimeout(resolve)); await d.el.updateComplete; };
    const off = () => ['.body', '.cancel', '.primary'].map(part => d.$(part).getAttribute('aria-disabled'));
    await d.type('#width', '900');
    await d.press('.primary');
    expect([says(), d.text('footer [role=status]'), d.shown()]).toEqual(['Resizing\u2026', 'Resizing\u2026', true]);
    expect(d.$('.primary .ring')).toBeTruthy();
    expect(off()).toEqual(['true', 'true', 'true']);
    // Neither the button nor Enter asks for it once more.
    await d.press('.primary');
    await d.enter('#width');
    expect(apply).toHaveBeenCalledTimes(1);
    answer.resolve('No room.');
    await settle();
    expect([says(), d.text('footer [role=status]'), d.shown()]).toEqual(['Resize', '', true]);
    expect(d.text('.error[role=alert]:not([hidden])')).toBe('No room.');
    expect(off()).toEqual([null, null, null]);
    // As the page goes it is as if nobody had pressed it.
    await d.press('.primary');
    answer.reject(new DOMException('', 'AbortError'));
    await settle();
    expect([says(), d.shown(), d.$<HTMLInputElement>('#width').value]).toEqual(['Resize', true, '900']);
    await d.enter('#width');
    answer.resolve(null);
    await settle();
    expect(d.shown()).toBe(false);
    expect(apply).toHaveBeenCalledTimes(3);
    // Escape closes it at once, and what comes of it later opens nothing.
    d.el.show({ width: 800, height: 600, layers: 1 }, apply);
    await d.el.updateComplete;
    await d.type('#width', '900');
    await d.press('.primary');
    d.$('dialog').dispatchEvent(new Event('cancel', { cancelable: true }));
    expect(d.shown()).toBe(false);
    answer.resolve('No room.');
    await settle();
    expect(d.shown()).toBe(false);
    d.el.show({ width: 800, height: 600, layers: 1 }, apply);
    await d.el.updateComplete;
    expect([says(), d.root.textContent!.includes('No room.')]).toEqual(['Resize', false]);
  });

  it('keeps its keys from the app, ignores a held Enter, and closes on Escape, Cancel or dismissal', async () => {
    const apply = vi.fn(() => null);
    const d = await open(apply);
    const heard = vi.fn();
    document.body.addEventListener('keydown', heard);
    await d.type('#width', '900');
    await d.enter('#width', { repeat: true });
    // One that ends an IME composition: during it, or right after (Safari).
    await d.enter('#width', { isComposing: true });
    await d.enter('#width', { keyCode: 229 });
    // Held on a button, it would click it again and again.
    const held = (s: string, more: KeyboardEventInit) => { const e = key('Enter', more); d.$(s).dispatchEvent(e); return e.defaultPrevented; };
    expect(held('.primary', { repeat: true })).toBe(true);
    expect(held('.primary', {})).toBe(false);
    await d.enter('.cancel');
    d.$('#width').dispatchEvent(key('b'));
    expect(heard).not.toHaveBeenCalled();
    document.body.removeEventListener('keydown', heard);
    expect(apply).not.toHaveBeenCalled();
    const cancel = new Event('cancel', { cancelable: true });
    d.$('dialog').dispatchEvent(cancel);
    expect(cancel.defaultPrevented).toBe(true);
    expect(d.el.open).toBe(false);
    d.el.show({ width: 1, height: 1, layers: 1 }, apply);
    await d.el.updateComplete;
    expect(d.shown()).toBe(true);
    d.el.dismiss();
    expect(d.shown()).toBe(false);
  });
});

describe('Resize canvas dialog', () => {
  const open = (apply = vi.fn(() => null as string | null), more = {}) => dialogOf<ResizeCanvasDialog>('resize-canvas-dialog', d => d.show({
    width: 800, height: 600, layers: 1, thumbnail: makeCanvas(80, 60), white: { opacity: 1, hidden: null }, fill: 'white' as const, screen: { width: 1170, height: 1995 }, ...more,
  }, apply));

  it('places the drawing by a 3 by 3 radio group, centred to begin with', async () => {
    const apply = vi.fn(() => null);
    const d = await open(apply);
    expect(d.text('.subtitle')).toBe('Adds or trims space around it; the drawing stays the same size');
    const radios = () => [...d.root.querySelectorAll<HTMLElement>('[role=radiogroup] [role=radio]')];
    expect(radios()).toHaveLength(9);
    const chosen = () => radios().filter(r => r.getAttribute('aria-checked') === 'true').map(r => r.getAttribute('aria-label'));
    expect(chosen()).toEqual(['Center']);
    expect(radios().map(r => r.tabIndex).filter(t => t === 0)).toHaveLength(1);
    const arrow = async (k: string) => {
      d.$('[role=radio][aria-checked=true]').dispatchEvent(key(k));
      await d.el.updateComplete;
      await Promise.resolve();
    };
    await arrow('ArrowRight');
    await arrow('ArrowRight');
    await arrow('ArrowDown');
    expect(chosen()).toEqual(['Bottom right']);
    expect(d.root.activeElement!.getAttribute('aria-label')).toBe('Bottom right');
    await d.type('#width', '1000');
    // Enter on a radio applies the dialog.
    await d.enter('[role=radio][aria-checked=true]');
    expect(apply).toHaveBeenCalledExactlyOnceWith({ type: 'canvas', width: 1000, height: 600, x: 200, y: 0, fill: 'white' });
  });

  it('says what is added and warns of what is cut off', async () => {
    const d = await open();
    expect(d.root.querySelector('.warning')).toBeNull();
    await d.type('#width', '1000');
    expect(d.text('.result')).toContain('Adds 100 px left and right.');
    expect(d.text('.result')).not.toContain('slow');
    await d.type('#height', '501');
    expect(d.text('.warning')).toBe('Part of the drawing will be cut off: 49 px at the top, 50 px at the bottom.');
    d.chip('Square').click();
    await d.el.updateComplete;
    expect(d.text('.result')).toBe('800 \u00d7 800, was 800 \u00d7 600. Adds 100 px top and bottom.');
    await d.type('#width', '40000000');
    await d.type('#height', '');
    expect(d.text('#size-error')).toMatch(/Width can be at most/);
    await d.type('#width', '6001');
    await d.type('#height', '4000');
    expect(d.text('.result')).toContain('can be slow');
    await d.type('#height', '');
    expect(d.text('#size-error')).toMatch(/Enter a height/);
  });

  it('has this screen among its sizes, and turns the size on its side', async () => {
    const apply = vi.fn(() => null);
    const d = await open(apply);
    d.chip('This screen').click();
    await d.el.updateComplete;
    expect(d.chip('This screen').classList.contains('active')).toBe(true);
    await d.press('.swap');
    expect(d.$('.swap').getAttribute('aria-label')).toBe('Swap width and height');
    await d.press('.primary');
    expect(apply).toHaveBeenCalledWith(expect.objectContaining({ width: 1995, height: 1170 }));
  });

  it('fills added space as chosen, and says when a hidden bottom layer hides the white', async () => {
    const apply = vi.fn(() => null);
    const d = await open(apply, { white: { opacity: 0, hidden: 'itself' } });
    await d.type('#width', '900');
    expect(d.text('.hint')).toContain('It is hidden');
    d.root.querySelectorAll<HTMLInputElement>('input[type=radio]')[1].click();
    await d.el.updateComplete;
    expect(d.root.querySelector('.hint')).toBeNull();
    await d.press('.primary');
    expect(apply).toHaveBeenCalledWith(expect.objectContaining({ fill: 'transparent', x: 50 }));
  });

  it('says when a group, a mask or clipping hides the white', async () => {
    const d = await open(undefined, { white: { opacity: 0, hidden: 'around' } });
    expect(d.root.querySelector('.hint')).toBeNull();
    await d.type('#width', '900');
    expect(d.text('.hint')).toContain('its group, mask or clipping hides it');
  });

  it('puts amounts in words', () => {
    const none = { left: 0, right: 0, top: 0, bottom: 0 };
    expect(describeSides(none)).toBe('');
    expect(describeSides({ left: 5, right: 5, top: 5, bottom: 5 })).toBe('5 px on every side');
    expect(describeSides({ ...none, left: 4, right: 5, bottom: 1 })).toBe('4 px on the left, 5 px on the right, 1 px at the bottom');
  });
});

describe('New project dialog', () => {
  const defaults = { name: 'Untitled 2', screen: { width: 1170, height: 1995 }, startWithScreen: false };

  it('starts with this screen on a phone, and turns the size on its side', async () => {
    const create = vi.fn();
    const d = await dialogOf<NewProjectDialog>('new-project-dialog', el => el.show({ ...defaults, startWithScreen: true }, create));
    expect(d.chip('This screen').classList.contains('active')).toBe(true);
    expect(d.$<HTMLInputElement>('#height').value).toBe('1995');
    await d.press('.swap');
    expect(d.chip('This screen').classList.contains('active')).toBe(false);
    d.chip('1080 \u00d7 1920 (Portrait)').click();
    await d.press('.swap');
    await d.type('#width', '8000');
    await d.type('#height', '6000');
    expect(d.text('.result')).toBe('Very large images can be slow to draw on and save.');
    d.chip('1080 \u00d7 1920 (Portrait)').click();
    await d.press('.swap');
    expect(d.$('.result').hidden).toBe(true);
    // A name left empty is the suggested one.
    await d.type('.new-project-name-input', ' ');
    await d.press('.primary');
    expect(create).toHaveBeenCalledExactlyOnceWith('Untitled 2', 1920, 1080, 'white');
  });

  it('has a white background unless a transparent one is chosen, afresh each time', async () => {
    const create = vi.fn();
    const d = await dialogOf<NewProjectDialog>('new-project-dialog', el => el.show(defaults, create));
    const radios = () => [...d.root.querySelectorAll<HTMLInputElement>('[role=radiogroup] input')];
    expect(d.text('[role=radiogroup]')).toBe('Background White Transparent');
    expect(radios().map(r => r.checked)).toEqual([true, false]);
    radios()[1].click();
    await d.press('.primary');
    expect(create).toHaveBeenCalledExactlyOnceWith('Untitled 2', 800, 600, 'transparent');
    d.el.show(defaults, create);
    await d.el.updateComplete;
    expect(radios().map(r => r.checked)).toEqual([true, false]);
  });

  it('selects the suggested name as a press focuses it, not a name typed', async () => {
    const d = await dialogOf<NewProjectDialog>('new-project-dialog', el => el.show(defaults, vi.fn()));
    const name = d.$<HTMLInputElement>('.new-project-name-input');
    expect([name.selectionStart, name.selectionEnd]).toEqual([0, 10]);
    const press = () => {
      name.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      name.focus();
      name.setSelectionRange(3, 3);
      name.click();
      return [name.selectionStart, name.selectionEnd];
    };
    expect(press()).toEqual([3, 3]);
    d.$('#width').focus();
    expect(press()).toEqual([0, 10]);
    await d.type('.new-project-name-input', 'Poster');
    d.$('#width').focus();
    expect(press()).toEqual([3, 3]);
  });

  it('suggests the first name free, and a size that fills the screen without being huge', () => {
    expect(freeProjectName([])).toBe('Untitled');
    expect(freeProjectName(['Untitled', 'Cat', 'untitled 2 ', 'Untitled 4'])).toBe('Untitled 3');
    expect(freeProjectName(['Untitled 2'])).toBe('Untitled');
    expect(screenSize({ width: 390, height: 665 }, 3)).toEqual({ width: 1170, height: 1995 });
    expect(screenSize({ width: 3000, height: 1500 }, 2)).toEqual({ width: 2560, height: 1280 });
    expect(screenSize({ width: 1000.4, height: 700 }, 1)).toEqual({ width: 1000, height: 700 });
    expect(screenSize(null)).toEqual({ width: 800, height: 600 });
  });

  it('asks for a name and a size, with presets, and creates on Enter without the app hearing it', async () => {
    const create = vi.fn();
    const d = await dialogOf<NewProjectDialog>('new-project-dialog', el => el.show(defaults, create));
    expect(d.root.activeElement).toBe(d.$('.new-project-name-input'));
    expect(d.chip('800 \u00d7 600').classList.contains('active')).toBe(true);
    const heard = vi.fn();
    document.body.addEventListener('keydown', heard);
    await d.type('.new-project-name-input', ' Poster ');
    await d.type('#width', '9000');
    await d.enter('.new-project-name-input');
    expect(create).not.toHaveBeenCalled();
    expect(d.text('#size-error')).toBe('Width can be at most 8192 pixels.');
    d.chip('1280 \u00d7 720 (HD)').click();
    await d.el.updateComplete;
    await d.enter('.new-project-name-input');
    expect(create).toHaveBeenCalledExactlyOnceWith('Poster', 1280, 720, 'white');
    expect(heard).not.toHaveBeenCalled();
    document.body.removeEventListener('keydown', heard);
    expect(d.shown()).toBe(false);
    d.el.show(defaults, create);
    await d.el.updateComplete;
    expect(d.$<HTMLInputElement>('.new-project-name-input').value).toBe('Untitled 2');
  });
});

describe('the app\'s size dialogs', () => {
  it('close as the tab goes read-only, switches project or replaces the document', async () => {
    const { DrawingApp } = await import('../src/components/drawing-app.ts');
    for (const flag of ['_readOnly', '_switching', '_replacing', '_handingOver']) {
      const app = new DrawingApp() as any;
      const dismissed: string[] = [];
      for (const name of ['_newProjectDialog', '_resizeImageDialog', '_resizeCanvasDialog']) {
        Object.defineProperty(app, name, { value: { dismiss: () => dismissed.push(name) } });
      }
      app[flag] = true;
      app.updated(new Map([[flag, false]]));
      expect(new Set(dismissed).size, flag).toBe(3);
    }
  });

  it('close as another document opens, and change nothing but the one they were opened for', async () => {
    const { DrawingApp } = await import('../src/components/drawing-app.ts');
    const app = new DrawingApp() as any;
    const dismissed: string[] = [];
    let apply!: (scale: object) => string | null;
    const dialog = (name: string) => ({ dismiss: () => dismissed.push(name), show: (_: unknown, a: typeof apply) => { apply = a; } });
    for (const name of ['_newProjectDialog', '_resizeImageDialog', '_resizeCanvasDialog']) {
      Object.defineProperty(app, name, { value: dialog(name) });
    }
    Object.defineProperty(app, 'canvas', { value: { getHistoryTrimmedCount: () => 0, isTransformActive: () => false, hasUnplacedText: () => false } });
    app._historyTop = () => null;
    app._state = makeState({ documentWidth: 800, documentHeight: 600 });
    const transform = vi.spyOn(app, '_transformDocument').mockReturnValue(null);
    const scale = { width: 400, height: 300, smooth: true };
    const open = () => app._imageCommand('resize-image');
    open();
    expect(apply(scale)).toBeNull();
    expect(transform).toHaveBeenCalledTimes(1);
    app._currentProject = { id: 'other' };
    expect(apply(scale)).toMatch(/changed/);
    open();
    app._state = { ...app._state, documentWidth: 900 };
    expect(apply(scale)).toMatch(/changed/);
    open();
    app._markSaved();
    expect(new Set(dismissed).size).toBe(3);
    expect(apply(scale)).toMatch(/changed/);
    expect(transform).toHaveBeenCalledTimes(1);
  });
});

describe('the whole-image shortcuts', () => {
  async function appOf() {
    const { DrawingApp } = await import('../src/components/drawing-app.ts');
    const app = new DrawingApp() as any;
    const canvas = makeAppCanvasStub();
    Object.defineProperty(app, 'canvas', { value: canvas });
    app._state = makeState({ activeTool: 'pencil' });
    const run = vi.spyOn(app, '_imageCommand').mockImplementation(() => {});
    const press = (k: string, more: KeyboardEventInit = {}) => {
      const e = key(k, { shiftKey: true, ...more });
      app._onKeyDown(e);
      return e.defaultPrevented;
    };
    return { app, canvas, run, press };
  }

  it('turn and flip the image, whatever the tool, and leave the tool alone', async () => {
    const { app, run, press } = await appOf();
    for (const k of ['L', 'R', 'H', 'V']) expect(press(k)).toBe(true);
    // With Caps Lock on, Shift gives small letters.
    press('h');
    expect(run.mock.calls.map(c => c[0])).toEqual(['rotate-left', 'rotate-right', 'flip-horizontal', 'flip-vertical', 'flip-horizontal']);
    expect(app._state.activeTool).toBe('pencil');
  });

  it('do nothing held down, with other keys, mid-gesture, while typing, read-only or in Child Mode', async () => {
    const { app, canvas, run, press } = await appOf();
    press('H', { repeat: true });
    press('H', { ctrlKey: true });
    press('H', { metaKey: true });
    press('H', { altKey: true });
    canvas.isGestureActive.mockReturnValue(true);
    press('H');
    canvas.isGestureActive.mockReturnValue(false);
    (canvas as any).focusText = () => true;
    press('H');
    (canvas as any).focusText = () => false;
    app._readOnly = true;
    press('H');
    app._readOnly = false;
    app._state = { ...app._state, childMode: true };
    press('H');
    expect(run).not.toHaveBeenCalled();
  });
});
