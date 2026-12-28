import { describe, expect, it, vi } from 'vitest';
import { LayersPanel } from '../src/components/layers-panel.ts';
import { ContextProvider } from '@lit/context';
import { drawingContext, type DrawingContextValue } from '../src/contexts/drawing-context.ts';
import { placeAt, type Place } from '../src/engine/layer-tree.ts';
import type { Layer } from '../src/types.ts';
import { makeAdjustment, makeLayer, makeState } from './helpers.ts';
import { stackOf } from './stack-text.ts';

describe('LayersPanel mobile update cycle', () => {
  it('renders sheet visibility in one update when context opens or closes it', async () => {
    const host = document.createElement('div');
    const context = {
      state: makeState({ layersPanelOpen: false }),
      isMobile: true,
    } as DrawingContextValue;
    const provider = new ContextProvider(host, { context: drawingContext, initialValue: context });
    const panel = new LayersPanel();
    host.append(panel);
    document.body.append(host);
    try {
      expect(await panel.updateComplete).toBe(true);
      for (const open of [true, false, true]) {
        provider.setValue({ ...context, state: { ...context.state, layersPanelOpen: open } });
        expect(await panel.updateComplete, 'sheet synchronization must not schedule another render').toBe(true);
        expect(panel.shadowRoot!.querySelector('.sheet')!.classList.contains('open')).toBe(open);
      }
    } finally {
      host.remove();
    }
  });
});

describe('LayersPanel thumbnails', () => {
  it('applies layer opacity to thumbnails of hidden layers', () => {
    const panel = new LayersPanel();

    const hiddenLayer = {
      id: 'l1',
      name: 'Hidden',
      visible: false,
      opacity: 0.3,
      canvas: document.createElement('canvas'),
    };

    (panel as any)._ctx = {
      value: {
        state: {
          layers: [hiddenLayer],
          activeLayerId: 'l1',
          layersPanelOpen: true,
        },
      },
    };

    // Track globalAlpha at the moment drawImage is called on the thumbnail
    const alphasAtDraw: number[] = [];
    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = 48;
    thumbCanvas.height = 36;
    thumbCanvas.dataset.layerId = 'l1';
    const thumbCtx = thumbCanvas.getContext('2d')!;
    const origDrawImage = thumbCtx.drawImage;
    thumbCtx.drawImage = vi.fn(function (this: CanvasRenderingContext2D) {
      alphasAtDraw.push(this.globalAlpha);
    }).bind(thumbCtx) as typeof thumbCtx.drawImage;

    // Stub shadowRoot.querySelectorAll to return our spy thumbnail
    Object.defineProperty(panel, 'shadowRoot', {
      value: { querySelectorAll: () => [thumbCanvas] },
    });

    (panel as any)._updateThumbnails();

    // drawImage should have been called at least once (for the layer content)
    expect(alphasAtDraw.length).toBeGreaterThan(0);
    // The last drawImage call renders the layer content — it must use the layer's opacity
    expect(alphasAtDraw[alphasAtDraw.length - 1]).toBe(0.3);
  });
});

describe('LayersPanel rename', () => {
  it('does not commit rename when Escape is pressed', () => {
    const panel = new LayersPanel();

    const renameLayerSpy = vi.fn();

    (panel as any)._ctx = {
      value: {
        state: {
          layers: [{ id: 'l1', name: 'Original', visible: true, opacity: 1, canvas: document.createElement('canvas') }],
          activeLayerId: 'l1',
          layersPanelOpen: true,
        },
        renameLayer: renameLayerSpy,
      },
    };

    // Enter rename mode
    (panel as any)._editingLayerId = 'l1';

    // Simulate: user typed a new name, then pressed Escape
    const fakeInput = { value: 'Changed Name' } as HTMLInputElement;
    const escapeEvent = new KeyboardEvent('keydown', { key: 'Escape' });
    Object.defineProperty(escapeEvent, 'target', { value: fakeInput });

    (panel as any)._onRenameKeyDown('l1', escapeEvent);

    // _editingLayerId should be cleared (cancel)
    expect((panel as any)._editingLayerId).toBeNull();

    // Now simulate the blur that fires when Lit removes the input from DOM
    const blurEvent = new FocusEvent('blur');
    Object.defineProperty(blurEvent, 'target', { value: fakeInput });

    (panel as any)._onRenameBlur('l1', blurEvent);

    // The rename must NOT have been committed
    expect(renameLayerSpy).not.toHaveBeenCalled();
  });
});

describe('LayersPanel rename', () => {
  it('hands the keyboard back to the app when Enter or Escape ends a rename', () => {
    for (const k of ['Enter', 'Escape']) {
      const host = document.createElement('div');
      host.tabIndex = 0;
      document.body.append(host);
      const root = host.attachShadow({ mode: 'open' });
      const panel = new LayersPanel();
      const input = document.createElement('input');
      root.append(input);
      input.value = 'Renamed';
      input.focus();
      const renameLayer = vi.fn();
      Object.defineProperty(panel, 'ctx', { value: { state: makeState({}), renameLayer } });
      vi.spyOn(panel, 'getRootNode').mockReturnValue(root);
      input.addEventListener('blur', e => (panel as any)._onRenameBlur('l1', e));
      (panel as any)._editingLayerId = 'l1';

      (panel as any)._onRenameKeyDown('l1', { key: k, target: input, stopPropagation() {}, preventDefault() {} });

      // On the host itself, not still in the input (which would report it as active too).
      expect(document.activeElement, k).toBe(host);
      expect(root.activeElement, k).toBeNull();
      expect(renameLayer, k).toHaveBeenCalledTimes(k === 'Enter' ? 1 : 0);
      host.remove();
    }
  });
});

describe('LayersPanel menus and rows', () => {
  it('keeps Escape that closes a menu from reaching the app, which would cancel a float', () => {
    const panel = new LayersPanel();
    (panel as any)._contextMenuOpen = true;
    const open = { key: 'Escape', stopPropagation: vi.fn(), preventDefault: vi.fn() };
    (panel as any)._onDocKeyDown(open);
    expect(open.stopPropagation).toHaveBeenCalled();
    // Nor is it a host dialog's close request.
    expect(open.preventDefault).toHaveBeenCalled();
    expect((panel as any)._contextMenuOpen).toBe(false);

    const closed = { key: 'Escape', stopPropagation: vi.fn(), preventDefault: vi.fn() };
    (panel as any)._onDocKeyDown(closed);
    expect(closed.stopPropagation).not.toHaveBeenCalled();
  });

  it('keeps focus on the Move button pressed from the keyboard as its row moves', async () => {
    const host = document.createElement('div');
    const panel = new LayersPanel();
    const a = makeLayer(10, 10, { id: 'a' }), b = makeLayer(10, 10, { id: 'b' }), c = makeLayer(10, 10, { id: 'c' });
    let provider!: ContextProvider<typeof drawingContext>;
    const context = {
      state: makeState({ layers: [a, b, c], activeLayerId: 'a', layersPanelOpen: true }),
      isMobile: false,
      moveLayers: (ids: string[], place: Place) => {
        context.state = { ...context.state, layers: [...placeAt(context.state.layers, ids, place)] };
        provider.setValue({ ...context });
        // A browser drops focus from a node that moves; jsdom doesn't.
        (panel.shadowRoot!.activeElement as HTMLElement | null)?.blur();
        return true;
      },
    } as unknown as DrawingContextValue;
    provider = new ContextProvider(host, { context: drawingContext, initialValue: context });
    host.append(panel);
    document.body.append(host);
    try {
      await panel.updateComplete;
      const button = (id: string, title: string) =>
        panel.shadowRoot!.querySelector<HTMLButtonElement>(`[data-layer-id="${id}"] .reorder-btn[title="${title}"]`)!;
      button('a', 'Move up').focus();
      for (let i = 0; i < 3; i++) {
        (panel.shadowRoot!.activeElement as HTMLElement).click();
        await panel.updateComplete;
        const focused = panel.shadowRoot!.activeElement as HTMLElement | null;
        expect(focused?.closest('[data-layer-id]')?.getAttribute('data-layer-id')).toBe('a');
        expect(focused?.getAttribute('title')).toBe('Move up');
      }
      // At the top it stays put, and on the same button: a repeated key doesn't move it back.
      expect(context.state.layers.map(l => l.id)).toEqual(['b', 'c', 'a']);
    } finally {
      host.remove();
    }
  });

  it('keeps each row with its layer when layers are reordered, so focus stays on the same layer', async () => {
    const host = document.createElement('div');
    const a = makeLayer(10, 10, { id: 'a' }), b = makeLayer(10, 10, { id: 'b' });
    const context = { state: makeState({ layers: [a, b], activeLayerId: 'a', layersPanelOpen: true }), isMobile: false } as unknown as DrawingContextValue;
    const provider = new ContextProvider(host, { context: drawingContext, initialValue: context });
    const panel = new LayersPanel();
    host.append(panel);
    document.body.append(host);
    try {
      await panel.updateComplete;
      const rowOf = (id: string) => panel.shadowRoot!.querySelector(`[data-layer-id="${id}"]`);
      const before = rowOf('a');
      provider.setValue({ ...context, state: { ...context.state, layers: [b, a] } });
      await panel.updateComplete;
      expect(rowOf('a')).toBe(before);
    } finally {
      host.remove();
    }
  });
});

describe('LayersPanel buttons of a row', () => {
  it('leave the active layer as it is, wherever on their picture they are pressed', async () => {
    const host = document.createElement('div'), panel = new LayersPanel(), setActiveLayer = vi.fn();
    let provider!: ContextProvider<typeof drawingContext>;
    const change = (id: string, to: Partial<Layer>) => {
      const { state } = context;
      context.state = { ...state, layers: state.layers.map(layer => (layer.id === id ? { ...layer, ...to } as Layer : layer)) };
      provider.setValue({ ...context });
      // A browser has the panel render between the button's listener and the row's.
      (panel as unknown as { performUpdate(): void }).performUpdate();
    };
    const context = {
      state: makeState({ layers: [makeLayer(10, 10, { id: 'a' }), makeLayer(10, 10, { id: 'b' })], activeLayerId: 'b', layersPanelOpen: true }),
      isMobile: false, setActiveLayer,
      setLayerVisibility: (id: string, visible: boolean) => change(id, { visible }),
      setLayerAlphaLocked: (id: string, alphaLocked: boolean) => change(id, { alphaLocked }),
    } as unknown as DrawingContextValue;
    provider = new ContextProvider(host, { context: drawingContext, initialValue: context });
    host.append(panel);
    document.body.append(host);
    try {
      await panel.updateComplete;
      const press = (what: string) => {
        const part = panel.shadowRoot!.querySelector(`[data-layer-id="a"] ${what}`)!.lastElementChild!;
        part.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, detail: 1 }));
        return part.isConnected;
      };
      for (const seen of [false, true]) {
        // What was pressed is gone by the time the row hears of it.
        expect(press('.vis-btn svg')).toBe(false);
        expect(context.state.layers[0].visible).toBe(seen);
      }
      for (const locked of [true, false]) {
        press('.lock-btn svg');
        expect(context.state.layers[0]).toMatchObject({ alphaLocked: locked });
      }
      expect(setActiveLayer).not.toHaveBeenCalled();
      press('.layer-name');
      expect(setActiveLayer).toHaveBeenCalledWith('a');
    } finally {
      host.remove();
    }
  });
});

describe('LayersPanel lock transparency', () => {
  it('toggles a layer lock from an accessibly labelled button that reports its state', async () => {
    const host = document.createElement('div');
    const setLayerAlphaLocked = vi.fn();
    const layers = [makeLayer(10, 10, { id: 'a', name: 'Sky' }), makeLayer(10, 10, { id: 'b', name: 'Ink', alphaLocked: true })];
    const context = {
      state: makeState({ layers, activeLayerId: 'a', layersPanelOpen: true }),
      isMobile: false,
      setLayerAlphaLocked,
    } as unknown as DrawingContextValue;
    new ContextProvider(host, { context: drawingContext, initialValue: context });
    const panel = new LayersPanel();
    host.append(panel);
    document.body.append(host);
    try {
      await panel.updateComplete;
      const buttons = [...panel.shadowRoot!.querySelectorAll<HTMLButtonElement>('.lock-btn')];
      // The top layer is listed first.
      expect(buttons.map(b => b.getAttribute('aria-label'))).toEqual(['Lock transparent pixels of Ink', 'Lock transparent pixels of Sky']);
      expect(buttons.map(b => b.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
      buttons[1].click();
      buttons[0].click();
      expect(setLayerAlphaLocked.mock.calls).toEqual([['a', true], ['b', false]]);
    } finally {
      host.remove();
    }
  });
});

describe('LayersPanel blend modes', () => {
  it('lists every mode, shows the active layer\'s, and sets the one that is chosen', async () => {
    const host = document.createElement('div');
    const setLayerBlendMode = vi.fn();
    const layers = [makeLayer(10, 10, { id: 'a' }), makeLayer(10, 10, { id: 'b', blendMode: 'luminosity' })];
    const context = {
      state: makeState({ layers, activeLayerId: 'b', layersPanelOpen: true }),
      isMobile: false,
      setLayerBlendMode,
    } as unknown as DrawingContextValue;
    const provider = new ContextProvider(host, { context: drawingContext, initialValue: context });
    const panel = new LayersPanel();
    host.append(panel);
    document.body.append(host);
    const list = () => panel.shadowRoot!.querySelector<HTMLSelectElement>('.blend-mode-select')!;
    try {
      await panel.updateComplete;
      expect([...list().options].map(o => o.textContent!.trim())).toEqual([
        'Normal', 'Darken', 'Multiply', 'Colour Burn', 'Lighten', 'Screen', 'Colour Dodge', 'Overlay', 'Soft Light', 'Hard Light',
        'Difference', 'Exclusion', 'Hue', 'Saturation', 'Colour', 'Luminosity',
      ]);
      // From the start, before the list's options were there to choose from.
      expect(list().value).toBe('luminosity');
      list().value = 'soft-light';
      list().dispatchEvent(new Event('change'));
      expect(setLayerBlendMode).toHaveBeenLastCalledWith('b', 'soft-light');
      provider.setValue({ ...context, state: { ...context.state, activeLayerId: 'a' } });
      await panel.updateComplete;
      expect(list().value).toBe('normal');
    } finally {
      host.remove();
    }
  });
});

describe('LayersPanel groups and clipping', () => {
  async function mount(text: string, active: string, change: Record<string, Partial<Layer>> = {}) {
    const host = document.createElement('div'), panel = new LayersPanel();
    const layers = stackOf(text, id => (id === 'adj' ? makeAdjustment(id, { type: 'x', settings: {} }) : makeLayer(10, 10, { id, name: id })))
      .map(layer => ({ ...layer, ...change[layer.id] }) as Layer);
    const context = {
      state: makeState({ layers, activeLayerId: active, layersPanelOpen: true }), isMobile: false,
      layerCommand: vi.fn(), moveLayers: vi.fn(), setGroupClosed: vi.fn(), setActiveLayer: vi.fn(),
    };
    new ContextProvider(host, { context: drawingContext, initialValue: context as unknown as DrawingContextValue });
    host.append(panel);
    document.body.append(host);
    await panel.updateComplete;
    const root = panel.shadowRoot!;
    const rows = () => [...root.querySelectorAll<HTMLElement>('.layer-row')], row = (id: string) => rows().find(r => r.dataset.layerId === id)!;
    return {
      panel, root, context, rows, row, done: () => host.remove(),
      /** Puts the rows on the screen, 20 px each, which nothing here does by itself. */
      place: () => rows().forEach((el, i) => {
        el.getBoundingClientRect = () => ({ top: i * 20, bottom: i * 20 + 20 }) as DOMRect;
        root.querySelector<HTMLElement>('.rows')!.getBoundingClientRect = () => ({ top: 0, height: rows().length * 20 }) as DOMRect;
      }),
      pointer: (type: string, id: string, clientY: number) => row(id).dispatchEvent(Object.assign(
        new MouseEvent(type, { bubbles: true, composed: true, clientX: 200, clientY, buttons: 1 }), { pointerId: 1, pointerType: 'mouse' })),
      /** Whether a key was used here. */
      key: (key: string) => !root.host.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, composed: true, cancelable: true })),
    };
  }

  it('shows what is in a group below it and further in, clipped layers with a mark, and what doesn\'t show dimmed', async () => {
    const s = await mount('a g[b+c h[d]]+adj', 'a', { g: { visible: false } });
    expect(s.rows().map(r => r.dataset.layerId)).toEqual(['adj', 'g', 'h', 'd', 'c', 'b', 'a']);
    expect(s.rows().map(r => parseInt(r.style.paddingLeft) || 0)).toEqual([0, 0, 20, 32, 20, 20, 0]);
    expect(s.rows().map(r => r.querySelector('.clip-mark')?.getAttribute('title') ?? '')).toEqual(['Clipped to g', '', '', '', 'Clipped to b', '', '']);
    // The hidden group itself has its eye to say so.
    expect(s.rows().filter(r => r.classList.contains('unseen')).map(r => r.dataset.layerId)).toEqual(['adj', 'h', 'd', 'c', 'b']);
    // Only layers with pixels have a picture, and transparent pixels to lock.
    for (const what of ['.layer-thumb', '.lock-btn']) expect(s.rows().filter(r => r.querySelector(what)).map(r => r.dataset.layerId), what).toEqual(['d', 'c', 'b', 'a']);
    s.done();
  });

  it('folds a group with its button, which says whether it is', async () => {
    const s = await mount('a g[b h[c]] d', 'a', { g: { closed: true } as Partial<Layer> });
    expect(s.rows().map(r => r.dataset.layerId)).toEqual(['d', 'g', 'a']);
    const button = s.row('g').querySelector<HTMLButtonElement>('.fold-btn')!;
    expect([button.getAttribute('aria-label'), button.getAttribute('aria-expanded')]).toEqual(['Layers in g', 'false']);
    button.click();
    expect(s.context.setGroupClosed).toHaveBeenCalledWith('g', false);
    expect(s.context.setActiveLayer).not.toHaveBeenCalled();
    s.done();
  });

  it('offers a group to pass through, and says where it doesn\'t', async () => {
    const mode = async (text: string, active: string) => {
      const s = await mount(text, active), options = [...s.root.querySelectorAll<HTMLOptionElement>('.blend-mode-select option')].map(o => o.textContent);
      s.done();
      return options[0];
    };
    expect(await mode('a g[b]', 'g')).toBe('Pass through');
    expect(await mode('a g[b]+c', 'g')).toBe('Pass through (as Normal)');
    expect(await mode('a+g[b]', 'g')).toBe('Pass through (as Normal)');
    expect(await mode('a g[b]', 'b')).toBe('Normal');
  });

  it('has the commands in both of its menus, with their keys, or why they can\'t be used', async () => {
    const menu = async (text: string, active: string) => {
      const s = await mount(text, active), read = async (open: () => void) => {
        open();
        await s.panel.updateComplete;
        const buttons = [...s.root.querySelectorAll<HTMLButtonElement>('.context-menu button, .dropdown-menu button')];
        const refused = (b: HTMLButtonElement) => b.getAttribute('aria-disabled') === 'true';
        return { buttons, texts: buttons.map(b => `${b.querySelector('span')!.textContent}${refused(b) ? `: ${b.title}` : ''}`) };
      };
      const more = await read(() => s.root.querySelector<HTMLButtonElement>('[title="More actions"]')!.click());
      more.buttons[0].click();
      expect(s.context.layerCommand).toHaveBeenLastCalledWith('duplicate', [active]);
      await s.panel.updateComplete;
      const context = await read(() => s.row(active).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
      // Marking several begins from the bar, which it changes.
      expect(more.texts.pop()).toBe('Select layers');
      expect(context.texts).toEqual(more.texts);
      s.done();
      return more.texts;
    };
    const NO_MASK = ['Add mask', 'Add mask that hides'];
    expect(await menu('a b+c', 'b')).toEqual([
      'Duplicate', 'Group', 'Clip to layer below', ...NO_MASK, 'Merge clipped layers', 'Merge visible', 'Flatten image', 'Select pixels',
    ]);
    expect(await menu('a b+c', 'c')).toEqual([
      'Duplicate', 'Group', 'Release from layer below', ...NO_MASK, 'Merge down', 'Merge visible', 'Flatten image', 'Select pixels',
    ]);
    expect(await menu('adj g[b]', 'g')).toEqual([
      'Duplicate', 'Group', 'Ungroup', 'Clip to layer below: There is no layer below to clip to', ...NO_MASK, 'Merge group', 'Merge visible', 'Flatten image', 'Select pixels',
    ]);
    expect(await menu('a', 'a')).toEqual([
      'Duplicate', 'Group', 'Clip to layer below: There is no layer below to clip to', ...NO_MASK, 'Merge down: There is no layer below to merge with',
      'Merge visible: At least two layers have to be visible', 'Flatten image: There is only one layer', 'Select pixels',
    ]);
  });

  it('puts a menu above its button or by the pointer, but inside the window', async () => {
    const s = await mount('a b', 'b'), box = (left: number, top: number, width: number, height: number) => () => (
      { left, top, width, height, right: left + width, bottom: top + height }) as DOMRect;
    // In the phone's sheet, which starts at 600 and is as wide as the window.
    const drawn = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return (this.classList.contains('menu') ? box(0, 600, 160, 250) : this.classList.contains('action-bar') ? box(0, 810, innerWidth, 34) : box(0, 0, 0, 0))();
    });
    const place = () => { const { style } = s.root.querySelector<HTMLElement>('.menu')!; return [parseInt(style.left), parseInt(style.top) + 600]; };
    try {
      vi.stubGlobal('innerHeight', 844);
      s.root.querySelector<HTMLButtonElement>('[title="More actions"]')!.click();
      await s.panel.updateComplete;
      expect(place()).toEqual([innerWidth - 160, 810 - 4 - 250]);
      const press = (clientX: number, clientY: number) => s.row('a').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX, clientY }));
      press(20, 300);
      await s.panel.updateComplete;
      expect(s.root.querySelectorAll('.menu')).toHaveLength(1);
      expect(place()).toEqual([20, 300]);
      press(innerWidth - 10, 800);
      await s.panel.updateComplete;
      expect(place()).toEqual([innerWidth - 160, 844 - 250]);
    } finally {
      drawn.mockRestore();
      vi.unstubAllGlobals();
      s.done();
    }
  });

  it.each([[600, ''], [390, '2'], [310, '2'], [250, '3']])('has a menu go on beside itself where the window is too low for it: %i px', async (high, columns) => {
    const s = await mount('a b', 'b');
    // The menu has 572 px of items, none of which can be cut in two.
    const items = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) { return 572 / (Number(this.style.columnCount) || 1); });
    const room = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(high);
    try {
      for (const button of ['.adjustments-btn', '.more-btn']) {
        s.root.querySelector<HTMLButtonElement>(button)!.click();
        await s.panel.updateComplete;
        expect(s.root.querySelector<HTMLElement>('.menu')!.style.columnCount).toBe(columns);
      }
    } finally {
      items.mockRestore();
      room.mockRestore();
      s.done();
    }
  });

  it('moves by its buttons a row at a time, into an open group and out of it', async () => {
    const s = await mount('a g[b] c', 'a'), press = (id: string, title: string) => {
      const button = s.row(id).querySelector<HTMLButtonElement>(`[title="${title}"]`)!;
      s.context.moveLayers.mockClear();
      button.click();
      return [button.getAttribute('aria-disabled'), ...s.context.moveLayers.mock.calls];
    };
    expect(press('c', 'Move down')).toEqual(['false', [['c'], { parent: 'g', above: 'b' }]]);
    expect(press('b', 'Move up')).toEqual(['false', [['b'], { parent: null, above: 'g' }]]);
    expect(press('a', 'Move down')).toEqual(['true']);
    expect(press('c', 'Move up')).toEqual(['true']);
    s.done();
  });

  it('drags a row, with a line where it goes, and calls it off with Escape', async () => {
    const s = await mount('a g[b c] h[d] e', 'e', { h: { closed: true } as Partial<Layer> });
    s.place();
    s.pointer('pointerdown', 'a', 105);
    s.pointer('pointermove', 'a', 5);
    await s.panel.updateComplete;
    const line = s.root.querySelector<HTMLElement>('.drop-line')!;
    expect([parseInt(line.style.top), parseInt(line.style.left)]).toEqual([1, 36]);
    expect(s.rows().filter(r => r.classList.contains('dragging')).map(r => r.dataset.layerId)).toEqual(['a']);
    // Below c, whose place in the group is further in.
    s.pointer('pointermove', 'a', 75);
    await s.panel.updateComplete;
    expect([parseInt(line.style.top), parseInt(line.style.left)]).toEqual([80, 48]);
    // On a group's row, which shows it instead.
    s.pointer('pointermove', 'a', 30);
    await s.panel.updateComplete;
    expect([s.root.querySelector('.drop-line'), s.row('h').classList.contains('drop-into')]).toEqual([null, true]);
    s.pointer('pointerup', 'a', 30);
    expect(s.context.moveLayers.mock.calls).toEqual([[['a'], { parent: 'h', above: 'd' }]]);
    await s.panel.updateComplete;
    expect(s.root.querySelector('.dragging, .drop-into, .drop-line')).toBeNull();

    s.pointer('pointerdown', 'a', 105);
    s.pointer('pointermove', 'a', 5);
    expect(s.key('Escape')).toBe(true);
    s.pointer('pointerup', 'a', 5);
    expect(s.context.moveLayers).toHaveBeenCalledTimes(1);
    s.done();
  });
});
