import { afterEach, describe, expect, it, vi } from 'vitest';
import { ContextProvider } from '@lit/context';
import type { ColorPicker } from '../src/components/color-picker.ts';
import { ToolSettings } from '../src/components/tool-settings.ts';
import { drawingContext, type DrawingContextValue } from '../src/contexts/drawing-context.ts';
import { getDefaultDescriptor } from '../src/engine/brush-presets.ts';
import { makeState } from './helpers.ts';

afterEach(() => document.body.replaceChildren());

async function renderDesktopSettings(contextOverrides: Partial<DrawingContextValue> = {}) {
  const host = document.createElement('div');
  const provider = new ContextProvider(host, {
    context: drawingContext,
    initialValue: {
      state: makeState({ activeTool: 'pencil' }),
      isMobile: false,
      gestures: { turn: true, snap: true },
      projectList: [],
      saving: false,
      setStrokeColor: vi.fn(),
      setBrush: vi.fn(),
      ...contextOverrides,
    } as DrawingContextValue,
  });
  const settings = new ToolSettings();
  host.append(settings);
  document.body.append(host);
  await settings.updateComplete;
  const root = settings.shadowRoot!;
  const click = async (selector: string) => {
    root.querySelector<HTMLButtonElement>(selector)!.click();
    await settings.updateComplete;
  };
  return { settings, root, click, provider };
}

describe('Desktop settings bar panels', () => {
  it('keeps secondary brush controls in a Brush settings panel', async () => {
    const setBrush = vi.fn();
    const { root, click } = await renderDesktopSettings({ setBrush });

    // Primary controls stay in the bar.
    expect(root.querySelector('input[aria-label="Brush size"]')).not.toBeNull();
    expect(root.querySelector('input[aria-label="Brush opacity"]')).not.toBeNull();
    // Secondary ones wait behind the panel trigger.
    expect(root.querySelector('input[aria-label="Brush flow"]')).toBeNull();
    expect(root.textContent).not.toContain('Stylus Size');

    await click('button[aria-label="Brush settings"]');
    const trigger = root.querySelector('button[aria-label="Brush settings"]')!;
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const flow = root.querySelector<HTMLInputElement>('.brush-panel input[aria-label="Brush flow"]')!;
    expect(flow).not.toBeNull();
    flow.value = '40';
    flow.dispatchEvent(new Event('input', { bubbles: true }));
    expect(setBrush).toHaveBeenCalledWith({ flow: 0.4 });

    // The rest sit on their own pages, one at a time.
    expect(root.querySelector('.brush-panel')!.textContent).not.toContain('Stylus Size');
    await click('.brush-panel #brush-tab-stylus');
    expect(root.querySelector('.brush-panel')!.textContent).toContain('Stylus Size');
  });

  it('keeps each panel where it can be seen, also as the window gets lower', async () => {
    const { root, click } = await renderDesktopSettings();
    let height = 600;
    vi.spyOn(window, 'innerHeight', 'get').mockImplementation(() => height);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ top: 50, left: 0, right: 100 } as DOMRect);
    const most = (selector: string) => root.querySelector<HTMLElement>(selector)!.style.maxHeight;
    for (const [trigger, panel] of [['.color-trigger', '.color-panel'], ['button[aria-label="Brush settings"]', '.brush-panel'], ['.symmetry-trigger', '.symmetry-panel']]) {
      height = 600;
      await click(trigger);
      expect(most(panel)).toBe('542px');
      height = 400;
      window.dispatchEvent(new Event('resize'));
      expect(most(panel)).toBe('342px');
    }
    vi.restoreAllMocks();
  });

  it('has the picker put its swatches beside the wheel in a low window, which is settled as it opens and for another width', async () => {
    const { root, click } = await renderDesktopSettings();
    let width = 1024, height = 600;
    vi.spyOn(window, 'innerWidth', 'get').mockImplementation(() => width);
    vi.spyOn(window, 'innerHeight', 'get').mockImplementation(() => height);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ top: 48, left: 0, right: 100 } as DOMRect);
    const isWide = () => root.querySelector('color-picker')!.hasAttribute('wide');
    const resize = (w: number, h: number) => {
      [width, height] = [w, h];
      window.dispatchEvent(new Event('resize'));
      return isWide();
    };
    await click('.color-trigger');
    expect(isWide()).toBe(true);
    expect(resize(1280, 800)).toBe(false);
    // A keyboard on the screen: what is typed in stays where it is.
    expect(resize(1280, 400)).toBe(false);
    await click('.color-trigger');
    await click('.color-trigger');
    expect(isWide()).toBe(true);
    vi.restoreAllMocks();
  });

  it('opens the colour panel with the picker for the stroke', async () => {
    const setStrokeColor = vi.fn();
    const { root, click } = await renderDesktopSettings({ setStrokeColor });

    expect([root.querySelector('color-picker'), root.querySelector('.color-trigger')!.getAttribute('aria-label')]).toEqual([null, 'Colour, #000000']);
    await click('.color-trigger');
    const picker = root.querySelector<ColorPicker>('.color-panel color-picker')!;
    await picker.updateComplete;
    expect([picker.of, picker.both, root.querySelector('.color-trigger')!.getAttribute('aria-expanded')]).toEqual(['stroke', false, 'true']);
    picker.shadowRoot!.querySelector('palette-view')!.dispatchEvent(new CustomEvent('take', { detail: '#33cc33' }));
    expect(setStrokeColor).toHaveBeenCalledWith('#33cc33');
  });

  it('shows one panel at a time and closes on outside press or Escape', async () => {
    const { settings, root, click } = await renderDesktopSettings();

    await click('.color-trigger');
    await click('button[aria-label="Brush settings"]');
    expect(root.querySelector('.color-panel')).toBeNull();
    expect(root.querySelector('.brush-panel')).not.toBeNull();

    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }));
    await settings.updateComplete;
    expect(root.querySelector('.brush-panel')).toBeNull();

    await click('.color-trigger');
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true });
    root.querySelector('color-picker')!.dispatchEvent(escape);
    await settings.updateComplete;
    expect(root.querySelector('.color-panel')).toBeNull();
    expect(root.activeElement).toBe(root.querySelector('.color-trigger'));
  });

  it('gives the focus back to the button of the list of brushes on Escape, but only from within it', async () => {
    const { settings, root, click } = await renderDesktopSettings();
    const escape = async () => {
      root.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true, cancelable: true }));
      await settings.updateComplete;
      expect(root.querySelector('.brush-dropdown-panel')).toBeNull();
    };
    await click('.brush-dropdown-btn');
    root.querySelector<HTMLElement>('.brush-dropdown-panel button')!.focus();
    expect(root.querySelector('.brush-dropdown-panel')!.contains(root.activeElement)).toBe(true);
    await escape();
    expect(root.activeElement).toBe(root.querySelector('.brush-dropdown-btn'));

    const size = root.querySelector<HTMLInputElement>('input[aria-label="Brush size"]')!;
    await click('.brush-dropdown-btn');
    size.focus();
    await escape();
    expect(root.activeElement).toBe(size);
  });

  it('closes an open panel when the tool no longer offers it', async () => {
    const { settings, root, click, provider } = await renderDesktopSettings();
    await click('button[aria-label="Brush settings"]');
    expect(root.querySelector('.brush-panel')).not.toBeNull();

    provider.setValue({
      ...provider.value,
      state: makeState({ activeTool: 'fill' }),
    } as DrawingContextValue);
    await settings.updateComplete;
    await settings.updateComplete;

    expect(root.querySelector('.brush-panel')).toBeNull();
    expect(root.querySelector('button[aria-label="Brush settings"]')).toBeNull();
  });

  it('closes on Escape even when focus never entered the panel', async () => {
    const { settings, root, click } = await renderDesktopSettings();
    await click('button[aria-label="Brush settings"]');

    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    document.body.dispatchEvent(escape);
    await settings.updateComplete;
    expect(root.querySelector('.brush-panel')).toBeNull();
  });

  it('closes when focus tabs out of the panel', async () => {
    const { settings, root, click } = await renderDesktopSettings();
    await click('button[aria-label="Brush settings"]');

    const flow = root.querySelector<HTMLInputElement>('input[aria-label="Brush flow"]')!;
    const outside = root.querySelector<HTMLInputElement>('input[aria-label="Brush size"]')!;
    flow.dispatchEvent(new FocusEvent('focusout', { bubbles: true, composed: true, relatedTarget: outside }));
    await settings.updateComplete;
    expect(root.querySelector('.brush-panel')).toBeNull();
  });

  it('stays open when the focus goes to nothing (another window, say)', async () => {
    const { settings, root, click } = await renderDesktopSettings();
    await click('.color-trigger');

    root.querySelector('color-picker')!.dispatchEvent(new FocusEvent('focusout', { bubbles: true, composed: true, relatedTarget: null }));
    await settings.updateComplete;
    expect(root.querySelector('.color-panel')).not.toBeNull();
  });
});

describe('two colours', () => {
  const varied = { ...getDefaultDescriptor().color, fgBg: 0.5 };
  /** Which chips the button shows, the front one last, and what it is called. */
  const button = (root: ShadowRoot) => {
    const trigger = root.querySelector('.color-trigger')!;
    return [[...trigger.querySelectorAll<HTMLElement>('.color-chip span')].map(el => el.style.background), trigger.getAttribute('aria-label')];
  };
  const picker = (root: ShadowRoot) => root.querySelector<ColorPicker>('color-picker');

  it.each([
    ['a brush', { activeTool: 'pencil' }, false],
    ['a brush that varies towards the second', { activeTool: 'pencil', brush: { color: varied } }, true],
    ['a filled shape', { activeTool: 'rectangle', useFill: true }, true],
    ['one that isn\'t filled', { activeTool: 'rectangle', useFill: false }, false],
    ['a line', { activeTool: 'line', useFill: true }, false],
    ['the bucket', { activeTool: 'fill', useFill: true }, false],
    ['text', { activeTool: 'text', useFill: true }, false],
  ] as [string, Parameters<typeof makeState>[0], boolean][])('are on the button and in the panel only where there are two: %s', async (_, state, two) => {
    const { root, click } = await renderDesktopSettings({ state: makeState({ strokeColor: '#112233', fillColor: '#445566', ...state }) });
    expect(button(root)).toEqual(two ? [['rgb(68, 85, 102)', 'rgb(17, 34, 51)'], 'Colour, stroke #112233, fill #445566'] : [['rgb(17, 34, 51)'], 'Colour, #112233']);
    await click('.color-trigger');
    expect([picker(root)!.of, picker(root)!.both]).toEqual(['stroke', two]);
  });

  it('the button beside Fill opens the panel at the fill, and closes it', async () => {
    const { settings, root, click } = await renderDesktopSettings({ state: makeState({ activeTool: 'rectangle', useFill: true }) });
    const press = async () => {
      const fill = root.querySelector<HTMLElement>('.fill-button')!;
      fill.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }));
      picker(root)?.dispatchEvent(new FocusEvent('focusout', { bubbles: true, composed: true, relatedTarget: fill }));
      fill.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, detail: 1 }));
      await settings.updateComplete;
      return picker(root)?.of ?? null;
    };
    expect([await press(), root.querySelector('.fill-button')!.getAttribute('aria-expanded')]).toEqual(['fill', 'true']);
    expect(await press()).toBeNull();
    // From the stroke it goes to the fill.
    await click('.color-trigger');
    expect(picker(root)!.of).toBe('stroke');
    expect(await press()).toBe('fill');
    // The next time it is the stroke's again.
    await click('.color-trigger');
    await click('.color-trigger');
    expect(picker(root)!.of).toBe('stroke');
  });

  it('by key it goes to the ring, and Escape back to that button', async () => {
    const { settings, root } = await renderDesktopSettings({ state: makeState({ activeTool: 'rectangle', useFill: true }) });
    const fill = root.querySelector<HTMLElement>('.fill-button')!;
    fill.focus();
    fill.click();
    await settings.updateComplete;
    await picker(root)!.updateComplete;
    await picker(root)!.updateComplete;
    expect(picker(root)!.shadowRoot!.activeElement!.className).toBe('hue-input');
    picker(root)!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true }));
    await settings.updateComplete;
    expect([picker(root), root.activeElement]).toEqual([null, fill]);
  });

  it('the brush\'s second colour closes its panel and opens this one at the fill, with both to choose', async () => {
    const { settings, root, click } = await renderDesktopSettings();
    await click('button[aria-label="Brush settings"]');
    await click('#brush-tab-color');
    await click('.brush-panel button[title="Fill colour"]');
    await picker(root)!.updateComplete;
    expect([root.querySelector('.brush-panel'), picker(root)!.of, picker(root)!.both, picker(root)!.shadowRoot!.activeElement!.className]).toEqual([null, 'fill', true, 'hue-input']);
    picker(root)!.dispatchEvent(new CustomEvent('of-change', { detail: 'stroke' }));
    await settings.updateComplete;
    // Both are still there, as it was opened for the fill.
    expect([picker(root)!.of, picker(root)!.both]).toEqual(['stroke', true]);
  });

  it('another tool without a fill has the panel at the stroke', async () => {
    const { settings, root, click, provider } = await renderDesktopSettings({ state: makeState({ activeTool: 'rectangle', useFill: true }) });
    await click('.fill-button');
    const show = async (state: Parameters<typeof makeState>[0]) => {
      provider.setValue({ ...provider.value, state: makeState(state) } as DrawingContextValue);
      await settings.updateComplete;
      await settings.updateComplete;
    };
    await show({ activeTool: 'pencil' });
    expect([picker(root)!.of, picker(root)!.both]).toEqual(['stroke', false]);
    // One without a colour closes it.
    for (const activeTool of ['eraser', 'stamp', 'select', 'hand'] as const) {
      await show({ activeTool: 'pencil' });
      if (!picker(root)) await click('.color-trigger');
      await show({ activeTool });
      expect([activeTool, picker(root)]).toEqual([activeTool, null]);
    }
  });
});

describe('on the phone', () => {
  const open = (state: Parameters<typeof makeState>[0] = {}) => renderDesktopSettings({ isMobile: true, state: makeState({ activeTool: 'pencil', ...state }) });
  const picker = (root: ShadowRoot) => root.querySelector<ColorPicker>('color-picker');

  it('the colour\'s button opens the picker as a page of the sheet, and Back is where one was', async () => {
    const { settings, root, click } = await open(), sheet = settings.parentElement!;
    sheet.scrollTop = 120;
    await click('.colour-button');
    await settings.updateComplete;
    expect([picker(root)!.of, settings.hasAttribute('page'), root.querySelector('.brush-settings'), sheet.scrollTop]).toEqual(['stroke', true, null, 0]);
    // What was pressed is gone, so the focus is on the way back.
    expect(root.activeElement!.textContent!.trim()).toBe('Back');
    await click('.page-heading button');
    await settings.updateComplete;
    expect([picker(root), settings.hasAttribute('page'), sheet.scrollTop, root.activeElement === root.querySelector('.colour-button')]).toEqual([null, false, 120, true]);
  });

  it('from the brush\'s second colour, too, whose settings are there again', async () => {
    const { settings, root, click } = await open();
    await click('#brush-tab-color');
    await click('.brush-page button[title="Fill colour"]');
    expect([picker(root)!.of, picker(root)!.both]).toEqual(['fill', true]);
    await click('.page-heading button');
    await settings.updateComplete;
    expect([root.querySelector('#brush-tab-color')!.getAttribute('aria-selected'), (root.activeElement as HTMLElement).title]).toEqual(['true', 'Fill colour']);
  });

  it('a pick from the drawing closes the sheet, or the desktop\'s panel, before it begins', async () => {
    for (const isMobile of [true, false]) {
      const said: string[] = [];
      const { settings, root, click } = await renderDesktopSettings({ isMobile, pickFromDrawing: of => { said.push(`${of}, panel ${(settings as any)._openPanel}`); } });
      settings.addEventListener('close-popover', () => said.push('close'));
      await click(isMobile ? '.colour-button' : '.color-trigger');
      await picker(root)!.updateComplete;
      picker(root)!.shadowRoot!.querySelector<HTMLElement>('.pick')!.click();
      expect(said).toEqual(isMobile ? ['close', 'stroke, panel null'] : ['stroke, panel null']);
      document.body.replaceChildren();
    }
  });
});

describe('what a tool has to set', () => {
  const COLOUR = '.color-trigger', SIZE = 'input[aria-label="Brush size"]';

  it.each([
    ['move', false, false, 'Drag to move the layer'], ['crop', false, false, 'Drag a frame around what is to stay'],
    ['text', true, false, 'Click where the text is to begin'], ['eyedropper', true, false, 'Click a colour in the drawing to take it'],
    ['pencil', true, true, null], ['line', true, true, null], ['eraser', false, true, null], ['fill', true, false, null],
  ] as const)('is all that %s has in the bar, with a hint where that is little', async (activeTool, colour, size, hint) => {
    const { root } = await renderDesktopSettings({ state: makeState({ activeTool }) });
    expect([!!root.querySelector(COLOUR), !!root.querySelector(SIZE), root.querySelector('.select-hint')?.textContent ?? null]).toEqual([colour, size, hint]);
    // No two lines between two things.
    expect(root.querySelector('.separator + .separator')).toBeNull();
  });

  it('is for the finger on a phone, and says what the Move tool moves', async () => {
    const hint = async (context: Partial<DrawingContextValue>) => (await renderDesktopSettings(context)).root.querySelector('.select-hint')!.textContent;
    expect(await hint({ isMobile: true, state: makeState({ activeTool: 'text' }) })).toBe('Tap where the text is to begin');
    expect(await hint({ state: makeState({ activeTool: 'move' }), selection: { bounds: { x: 0, y: 0, w: 1, h: 1 }, everything: false } })).toBe('Drag to move what is selected');
    expect(await hint({ state: makeState({ activeTool: 'move', editMask: true }) })).toBe('Drag to move the mask');
  });
});
