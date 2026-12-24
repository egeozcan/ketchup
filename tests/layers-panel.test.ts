import { describe, expect, it, vi } from 'vitest';
import { LayersPanel } from '../src/components/layers-panel.ts';
import { ContextProvider } from '@lit/context';
import { drawingContext, type DrawingContextValue } from '../src/contexts/drawing-context.ts';
import { makeLayer, makeState } from './helpers.ts';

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

describe('LayersPanel drop cleanup', () => {
  it('clears drop indicators when pointer-up fires with no dragged layer', () => {
    const panel = new LayersPanel();

    (panel as any)._ctx = {
      value: {
        state: {
          layers: [
            { id: 'l1', name: 'Layer 1', visible: true, opacity: 1, canvas: document.createElement('canvas') },
            { id: 'l2', name: 'Layer 2', visible: true, opacity: 1, canvas: document.createElement('canvas') },
          ],
          activeLayerId: 'l1',
          layersPanelOpen: true,
        },
      },
    };

    // Create a fake row with a lingering indicator
    const row = document.createElement('div');
    row.classList.add('layer-row', 'drop-above');
    row.dataset.layerId = 'l1';

    // Stub shadowRoot.querySelectorAll so _clearDropIndicators finds the row
    Object.defineProperty(panel, 'shadowRoot', {
      configurable: true,
      value: { querySelectorAll: (sel: string) => sel === '.layer-row' ? [row] : [] },
    });

    // No dragged layer — simulates pointer-up without a valid drag
    (panel as any)._draggedLayerId = null;
    (panel as any)._dragPointerId = 1;

    const pointerUpEvent = { pointerId: 1 } as PointerEvent;

    (panel as any)._onReorderPointerUp(pointerUpEvent);

    // _onReorderPointerUp should call _clearDragState which clears indicators
    expect(row.classList.contains('drop-above')).toBe(false);
  });
});

describe('LayersPanel opacity', () => {
  it('commits opacity history when changed via keyboard (no pointerdown)', () => {
    const panel = new LayersPanel();

    const layer = { id: 'l1', name: 'Layer 1', visible: true, opacity: 0.8, canvas: document.createElement('canvas') };

    const setLayerOpacity = vi.fn();
    (panel as any)._ctx = {
      value: {
        state: {
          layers: [layer],
          activeLayerId: 'l1',
          layersPanelOpen: true,
        },
        setLayerOpacity,
      },
    };

    // Track dispatched events
    const committed: CustomEvent[] = [];
    panel.addEventListener('commit-opacity', (e) => committed.push(e as CustomEvent));

    // Keyboard-driven slider change: input fires (value changes), then
    // change fires on blur — but pointerdown never fires.
    // Simulate input event (arrow key press changes value to 50)
    const inputEvent = new Event('input');
    Object.defineProperty(inputEvent, 'target', { value: { value: '50' } });
    (panel as any)._onOpacityInput('l1', inputEvent);

    // Simulate change event (slider loses focus)
    const changeEvent = new Event('change');
    Object.defineProperty(changeEvent, 'target', { value: { value: '50' } });
    (panel as any)._onOpacityChange('l1', changeEvent);

    // A commit-opacity event must be dispatched so the change is undoable.
    // BUG: _opacityBefore is null because pointerdown never fired, so the
    // commit is silently skipped.
    expect(committed.length).toBe(1);
    expect(committed[0].detail.before).toBe(0.8);
    expect(committed[0].detail.after).toBe(0.5);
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

  it('starts no reorder from a control in the row, such as the opacity slider', () => {
    const panel = new LayersPanel();
    const slider = document.createElement('input');
    slider.type = 'range';
    (panel as any)._onReorderPointerDown({ id: 'l1' }, { button: 0, pointerId: 1, clientY: 10, composedPath: () => [slider] });
    expect((panel as any)._draggedLayerId).toBeNull();
    const row = document.createElement('div');
    (panel as any)._onReorderPointerDown({ id: 'l1' }, { button: 0, pointerId: 1, clientY: 10, composedPath: () => [row], currentTarget: row });
    expect((panel as any)._draggedLayerId).toBe('l1');
  });

  it('keeps focus on the Move button pressed from the keyboard as its row moves', async () => {
    const host = document.createElement('div');
    const panel = new LayersPanel();
    const a = makeLayer(10, 10, { id: 'a' }), b = makeLayer(10, 10, { id: 'b' }), c = makeLayer(10, 10, { id: 'c' });
    let provider!: ContextProvider<typeof drawingContext>;
    const context = {
      state: makeState({ layers: [a, b, c], activeLayerId: 'a', layersPanelOpen: true }),
      isMobile: false,
      reorderLayer: (id: string, to: number) => {
        const layers = context.state.layers.filter(l => l.id !== id);
        layers.splice(to, 0, context.state.layers.find(l => l.id === id)!);
        context.state = { ...context.state, layers };
        provider.setValue({ ...context });
        // A browser drops focus from a node that moves; jsdom doesn't.
        (panel.shadowRoot!.activeElement as HTMLElement | null)?.blur();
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
        'Normal', 'Darken', 'Multiply', 'Color Burn', 'Lighten', 'Screen', 'Color Dodge', 'Overlay', 'Soft Light', 'Hard Light',
        'Difference', 'Exclusion', 'Hue', 'Saturation', 'Color', 'Luminosity',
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
