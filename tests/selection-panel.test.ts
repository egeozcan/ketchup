import { ContextProvider } from '@lit/context';
import { render } from 'lit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppToolbar } from '../src/components/app-toolbar.ts';
import { LayersPanel } from '../src/components/layers-panel.ts';
import { ToolSettings } from '../src/components/tool-settings.ts';
import { drawingContext, type DrawingContextValue } from '../src/contexts/drawing-context.ts';
import type { SelectMode, SelectOptions } from '../src/tools/selection-options.ts';
import { makeLayer, makeState } from './helpers.ts';

const platform = vi.hoisted(() => ({ IS_MAC: false }));
vi.mock('../src/utils/platform.ts', () => ({ MOD_KEY: 'Ctrl+', get IS_MAC() { return platform.IS_MAC; } }));

// The controls of the select tool: in the bar, in the phone's sheet, and in
// the layers panel.

afterEach(() => {
  platform.IS_MAC = false;
  document.body.replaceChildren();
});

function settings(selectOptions: Partial<SelectOptions> = {}, { selectMode = 'new', ...more }: { selectMode?: SelectMode } & Record<string, unknown> = {}) {
  const el = new ToolSettings(), setSelectOptions = vi.fn(), setSelectMode = vi.fn();
  (el as any)._ctx = { value: { state: makeState({ activeTool: 'select', selectOptions, selectMode }), isMobile: false, selection: null, setSelectOptions, setSelectMode, ...more } };
  const root = document.createElement('div');
  render(el.render(), root, { host: el });
  const all = <T extends Element>(selector: string) => [...root.querySelectorAll<T & HTMLElement>(selector)];
  return { root, all, setSelectOptions, setSelectMode, pressed: () => all('[aria-pressed=true]').map(b => b.dataset.shape ?? b.dataset.mode) };
}

describe('the select tool\'s bar and sheet', () => {
  it('have the five shapes and four modes, with their keys in the titles', () => {
    for (const isMobile of [false, true]) {
      const s = settings({ shape: 'lasso' }, { selectMode: 'subtract', isMobile });
      expect(s.all('[data-shape]').map(b => b.title)).toEqual(['Rectangle', 'Ellipse', 'Lasso (F)', 'Polygon', 'Wand (W)']);
      expect(s.all('[data-mode]').map(b => b.title)).toEqual([
        'New selection', 'Add to selection (Shift)', 'Subtract from selection (Alt)', 'Intersect with selection (Shift+Alt)',
      ]);
      expect(s.pressed()).toEqual(['lasso', 'subtract']);
      s.all('[data-shape=wand]')[0].click();
      s.all('[data-mode=add]')[0].click();
      expect(s.setSelectOptions.mock.calls).toEqual([[{ shape: 'wand' }]]);
      expect(s.setSelectMode.mock.calls).toEqual([['add']]);
    }
  });

  it('have the options that count for the shape', () => {
    const options = (shape: SelectOptions['shape']) => settings({ shape }).all<HTMLInputElement>('.select-check input, input[type=range]')
      .map(i => i.getAttribute('aria-label') ?? i.closest('label')!.textContent!.trim());
    expect(options('rectangle')).toEqual([]);
    for (const shape of ['ellipse', 'lasso', 'polygon'] as const) expect(options(shape)).toEqual(['Smooth edge']);
    expect(options('wand')).toEqual(['Wand tolerance', 'Smooth edge', 'Connected', 'All layers']);

    const s = settings({ shape: 'wand', tolerance: 40, connected: false });
    const [range] = s.all<HTMLInputElement>('input[type=range]');
    expect(range.value).toBe('40');
    range.value = '41';
    range.dispatchEvent(new Event('input'));
    const boxes = s.all<HTMLInputElement>('input[type=checkbox]');
    expect(boxes.map(b => b.checked)).toEqual([true, false, false]);
    for (const box of boxes) {
      box.checked = !box.checked;
      box.dispatchEvent(new Event('change'));
    }
    expect(s.setSelectOptions.mock.calls).toEqual([[{ tolerance: 41 }], [{ smooth: false }], [{ connected: true }], [{ allLayers: true }]]);
  });

  it('say how to begin while nothing is selected, and can make a brush of what is', () => {
    const hint = (shape: SelectOptions['shape']) => settings({ shape }).all('.select-hint')[0].textContent;
    expect(hint('ellipse')).toBe('Drag to select, then drag inside to move');
    expect(hint('polygon')).toMatch(/corners/);
    expect(hint('wand')).toMatch(/colour/);
    const s = settings({}, { selection: { bounds: { x: 0, y: 0, w: 5, h: 5 }, everything: false } });
    expect(s.all('.select-hint')).toEqual([]);
    expect(s.root.textContent).toContain('Define brush');
    // A float has its own.
    expect(settings({}, { transformActive: true, getTransformValues: () => null }).all('[data-shape]')).toEqual([]);
  });

  it('show on the tool\'s button which shape it is', () => {
    const icon = (shape: SelectOptions['shape'], isMobile: boolean) => {
      const toolbar = new AppToolbar();
      (toolbar as any)._ctx = { value: { state: makeState({ activeTool: 'select', selectOptions: { shape } }), isMobile, projectList: [], currentProject: null } };
      const root = document.createElement('div');
      render((toolbar as any).render(), root, { host: toolbar });
      return root.querySelector('button[title^=Select] svg')!.innerHTML;
    };
    for (const isMobile of [false, true]) {
      expect(new Set((['rectangle', 'ellipse', 'lasso', 'polygon', 'wand'] as const).map(shape => icon(shape, isMobile))).size).toBe(5);
    }
  });
});

describe('the layers panel', () => {
  async function panel() {
    const host = document.createElement('div'), selectLayerPixels = vi.fn(), setActiveLayer = vi.fn();
    const layers = [makeLayer(20, 20, { id: 'a' }), makeLayer(20, 20, { id: 'b' })];
    const value = { state: makeState({ layers, activeLayerId: 'a', layersPanelOpen: true }), isMobile: false, selectLayerPixels, setActiveLayer } as unknown as DrawingContextValue;
    new ContextProvider(host, { context: drawingContext, initialValue: value });
    const el = new LayersPanel();
    host.append(el);
    document.body.append(host);
    await el.updateComplete;
    const root = el.shadowRoot!;
    return {
      el, root, selectLayerPixels, setActiveLayer,
      click: (selector: string, held: MouseEventInit = {}) =>
        root.querySelector(`[data-layer-id=b] ${selector}`)!.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, ...held })),
    };
  }

  it('selects a layer\'s pixels by Ctrl+click on its thumbnail, and leaves the active layer', async () => {
    const p = await panel();
    p.click('.layer-thumb', { ctrlKey: true });
    p.click('.layer-thumb', { ctrlKey: true, shiftKey: true });
    p.click('.layer-thumb', { ctrlKey: true, altKey: true });
    p.click('.layer-thumb', { ctrlKey: true, altKey: true, shiftKey: true });
    expect(p.selectLayerPixels.mock.calls).toEqual([['b', 'new'], ['b', 'add'], ['b', 'subtract'], ['b', 'intersect']]);
    expect(p.setActiveLayer).not.toHaveBeenCalled();
    p.click('.layer-thumb', { shiftKey: true });
    p.click('.layer-name', { ctrlKey: true });
    p.click('.layer-thumb', { metaKey: true });
    expect(p.selectLayerPixels).toHaveBeenCalledTimes(4);
    expect(p.setActiveLayer.mock.calls).toEqual([['b'], ['b'], ['b']]);
    platform.IS_MAC = true;
    p.click('.layer-thumb', { metaKey: true });
    expect(p.selectLayerPixels).toHaveBeenCalledTimes(5);
  });

  it('has it in both menus', async () => {
    const p = await panel();
    p.root.querySelector('[data-layer-id=a]')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, composed: true }));
    await p.el.updateComplete;
    const item = (menu: string) => [...p.root.querySelectorAll<HTMLButtonElement>(`${menu} button`)].find(b => b.textContent === 'Select Pixels')!;
    item('.context-menu').click();
    await p.el.updateComplete;
    expect(p.root.querySelector('.context-menu')).toBeNull();
    p.root.querySelector<HTMLButtonElement>('[title="More actions"]')!.click();
    await p.el.updateComplete;
    item('.dropdown-menu').click();
    await p.el.updateComplete;
    expect(p.root.querySelector('.dropdown-menu')).toBeNull();
    expect(p.selectLayerPixels.mock.calls).toEqual([['a', 'new'], ['a', 'new']]);
  });
});
