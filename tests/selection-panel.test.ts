import { ContextProvider } from '@lit/context';
import { render } from 'lit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppToolbar } from '../src/components/app-toolbar.ts';
import { LayersPanel } from '../src/components/layers-panel.ts';
import { ToolSettings } from '../src/components/tool-settings.ts';
import { drawingContext, type DrawingContextValue } from '../src/contexts/drawing-context.ts';
import { SELECTION_COMMANDS, type SelectionCommand } from '../src/components/selection-commands.ts';
import type { SelectMode, SelectOptions } from '../src/tools/selection-options.ts';
import type { ToolType } from '../src/types.ts';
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

  it('say how to begin while nothing is selected', () => {
    const hint = (shape: SelectOptions['shape']) => settings({ shape }).all('.select-hint')[0].textContent;
    expect(hint('ellipse')).toBe('Drag to select, then drag inside to move');
    expect(hint('polygon')).toMatch(/corners/);
    expect(hint('wand')).toMatch(/colour/);
    // A drag inside adds then, or subtracts.
    const adding = (shape: SelectOptions['shape']) => settings({ shape }, { selectMode: 'add' }).all('.select-hint')[0].textContent;
    expect([adding('lasso'), adding('wand')]).toEqual(['Drag to select', hint('wand')]);
    // What is gone once something is selected mustn't pull anything along: on the bar it comes last, on a phone it stays.
    const selected = { selection: { bounds: { x: 0, y: 0, w: 5, h: 5 }, everything: false } };
    const order = settings().all('[data-panel=selection], .select-hint').map(el => el.className.includes('hint'));
    expect(order).toEqual([false, true]);
    expect(settings({}, selected).all('.select-hint')).toEqual([]);
    expect(settings({}, { ...selected, isMobile: true }).all('.select-hint').length).toBe(1);
    // A float has its own.
    expect(settings({}, { transformActive: true, getTransformValues: () => null }).all('[data-shape], [data-panel]')).toEqual([]);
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

const SELECTED = { bounds: { x: 0, y: 0, w: 320, h: 200 }, everything: false };

/** The settings on a page, with the Selection panel open, or on a phone the sheet with it in. */
async function commands(context: Record<string, unknown> = {}, { shape = 'rectangle', activeTool = 'select', ...options }: Partial<SelectOptions> & { activeTool?: ToolType } = {}) {
  // As the app's, which hears the keys no panel keeps.
  const host = document.createElement('div'), heard = vi.fn();
  host.tabIndex = 0;
  host.attachShadow({ mode: 'open' });
  document.body.append(host);
  host.addEventListener('keydown', e => heard(e.key));
  const setSelectOptions = vi.fn(), selectionCommand = vi.fn(), endShading = vi.fn(), defineBrushFromSelection = vi.fn(async () => null);
  const value = {
    state: makeState({ activeTool, selectOptions: { shape, ...options } }), isMobile: false, selection: null, selectionBusy: false, canReselect: false,
    setSelectOptions, selectionCommand, endShading, defineBrushFromSelection, getTransformValues: () => null, ...context,
  } as unknown as DrawingContextValue;
  const inner = document.createElement('div');
  host.shadowRoot!.append(inner);
  const provider = new ContextProvider(inner, { context: drawingContext, initialValue: value });
  const el = new ToolSettings();
  inner.append(el);
  await el.updateComplete;
  const root = el.shadowRoot!;
  const trigger = () => root.querySelector<HTMLButtonElement>('[data-panel=selection] .panel-trigger');
  trigger()?.click();
  await el.updateComplete;
  const button = (id: string) => root.querySelector<HTMLButtonElement>(`[data-command=${id}]`)!;
  return {
    host, el, root, trigger, button, heard, setSelectOptions, selectionCommand, endShading, defineBrushFromSelection,
    panel: () => root.querySelector<HTMLElement>('#selection-panel'),
    all: () => [...root.querySelectorAll<HTMLButtonElement>('[data-command]')],
    off: () => [...root.querySelectorAll<HTMLButtonElement>('[data-command][aria-disabled=true]')].map(b => b.dataset.command),
    amount: () => root.querySelector<HTMLInputElement>('.edge-amount input[type=number]')!,
    async change(more: Record<string, unknown>) {
      provider.setValue({ ...provider.value, ...more } as DrawingContextValue);
      await el.updateComplete;
    },
  };
}

const COMMANDS = [
  'all', 'layer-pixels', 'invert', 'move-outline', 'reselect', 'grow', 'shrink', 'soften',
  'transform', 'copy', 'cut', 'duplicate', 'paste', 'fill', 'delete', 'brush',
];

describe('the Selection panel', () => {
  it('has every command, in the bar\'s panel and in the phone\'s sheet, with its key in its title', async () => {
    for (const isMobile of [false, true]) {
      const s = await commands({ isMobile, selection: SELECTED });
      const deselect = COMMANDS.map(id => (id === 'reselect' ? 'deselect' : id));
      expect(s.all().map(b => b.dataset.command)).toEqual(deselect);
      expect(s.root.textContent).toContain('Selected: 320 \u00d7 200');
      expect(s.off()).toEqual([]);
      expect(s.button('cut').title).toBe('Cut (Ctrl+X)');
      expect(s.button('fill').title).toContain('(Alt+Backspace)');
      for (const id of deselect.slice(0, -1).filter(id => !SELECTION_COMMANDS[id as SelectionCommand].onCanvas)) s.button(id).click();
      expect(s.selectionCommand.mock.calls.flat()).toEqual(['all', 'layer-pixels', 'invert', 'deselect', 'grow', 'shrink', 'soften', 'copy', 'cut', 'fill', 'delete']);
      s.button('brush').click();
      expect(s.defineBrushFromSelection).toHaveBeenCalled();
      await vi.waitFor(async () => { await s.el.updateComplete; expect(s.root.textContent).toContain('Brush added'); });
      await s.change({ selection: null });
      expect(s.all().map(b => b.dataset.command)).toEqual(COMMANDS);
      expect(s.root.textContent).toContain('Nothing selected');
    }
  });

  it('leaves what can\'t be used where it is, for the keyboard, but it does nothing', async () => {
    const s = await commands({ selection: SELECTED });
    s.button('cut').focus();
    s.button('cut').click();
    await s.change({ selection: null });
    expect(s.off()).toEqual(['move-outline', 'reselect', 'grow', 'shrink', 'soften', 'copy', 'cut', 'duplicate', 'fill', 'delete', 'brush']);
    expect(s.root.activeElement).toBe(s.button('cut'));
    s.selectionCommand.mockClear();
    for (const id of s.off()) s.button(id!).click();
    expect(s.selectionCommand).not.toHaveBeenCalled();
    expect(s.defineBrushFromSelection).not.toHaveBeenCalled();
    await s.change({ canReselect: true });
    expect(s.off()).not.toContain('reselect');
    // While one is worked out, no other change of the edge.
    await s.change({ selection: SELECTED, selectionBusy: true });
    expect(s.off()).toEqual(['grow', 'shrink', 'soften']);
    expect(s.root.textContent).toContain('Working\u2026');
  });

  it('has the amount as slider and number, and the page\'s edge, which is ticked for good with everything selected', async () => {
    const s = await commands({ selection: SELECTED }, { amount: 40 });
    const slider = s.root.querySelector<HTMLInputElement>('.edge-amount input[type=range]')!, box = () => s.root.querySelector<HTMLInputElement>('.edge-check input')!;
    expect([slider.value, slider.min, slider.max, s.amount().value, box().checked]).toEqual(['40', '1', '200', '40', false]);
    slider.value = '55';
    slider.dispatchEvent(new Event('input'));
    s.amount().value = '12';
    s.amount().dispatchEvent(new Event('change'));
    // Enter takes the number and leaves the keyboard here, for the button that is wanted next.
    s.amount().focus();
    s.amount().value = '13';
    s.amount().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true }));
    s.amount().value = '';
    s.amount().dispatchEvent(new Event('change'));
    expect(s.setSelectOptions.mock.calls).toEqual([[{ amount: 55 }], [{ amount: 12 }], [{ amount: 13 }], [{ amount: 40 }]]);
    expect(s.root.activeElement).toBe(s.amount());
    expect(s.panel()).not.toBeNull();
    box().click();
    expect(s.setSelectOptions).toHaveBeenLastCalledWith({ atPageEdge: true });
    await s.change({ selection: { ...SELECTED, everything: true } });
    expect([box().checked, box().disabled]).toEqual([true, true]);
    expect(s.off()).toEqual(['grow']);
    await s.change({ selection: SELECTED });
    expect([box().checked, box().disabled]).toEqual([false, false]);
  });

  it('closes for what goes on on the canvas, where the keyboard goes too, as the phone\'s sheet does', async () => {
    for (const isMobile of [false, true]) {
      for (const id of ['move-outline', 'transform', 'duplicate', 'paste'] as const) {
        const s = await commands({ isMobile, selection: SELECTED }), closed = vi.fn();
        s.el.addEventListener('close-popover', closed);
        s.button(id).focus();
        s.button(id).click();
        await s.el.updateComplete;
        expect(s.selectionCommand.mock.calls).toEqual([[id]]);
        expect(closed).toHaveBeenCalledTimes(isMobile ? 1 : 0);
        expect(s.panel()).toBeNull();
        expect(document.activeElement).toBe(s.host);
        s.host.remove();
      }
    }
  });

  it('is closed by Escape, which does nothing else, by a press beside it, another tool and a float, and says so', async () => {
    const s = await commands({ selection: SELECTED });
    s.button('grow').focus();
    s.button('grow').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true, cancelable: true }));
    await s.el.updateComplete;
    expect([s.panel(), s.heard.mock.calls.length]).toEqual([null, 0]);
    expect(s.root.activeElement).toBe(s.trigger());
    expect(s.endShading).toHaveBeenCalledTimes(1);

    s.trigger()!.click();
    await s.el.updateComplete;
    document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, composed: true }));
    await s.el.updateComplete;
    expect([s.panel(), s.endShading.mock.calls.length]).toEqual([null, 2]);

    // A float has its values in the place of the button, so the keyboard goes to the editor.
    s.trigger()!.click();
    await s.el.updateComplete;
    s.button('copy').focus();
    await s.change({ transformActive: true });
    await s.el.updateComplete;
    expect([s.panel(), s.trigger(), s.endShading.mock.calls.length]).toEqual([null, null, 3]);
    expect(document.activeElement).toBe(s.host);
  });

  it('is there for the select tool alone, without the last one\'s news of a brush', async () => {
    const s = await commands({ selection: SELECTED });
    s.button('brush').click();
    await vi.waitFor(async () => { await s.el.updateComplete; expect(s.panel()!.textContent).toContain('Brush added'); });
    s.trigger()!.click();
    await s.el.updateComplete;
    s.trigger()!.click();
    await s.el.updateComplete;
    expect(s.panel()!.textContent).not.toContain('Brush added');
    expect((await commands({}, { activeTool: 'pencil' })).trigger()).toBeNull();
  });
});

describe('the layers panel', () => {
  async function panel() {
    const host = document.createElement('div'), selectLayerPixels = vi.fn(), setActiveLayer = vi.fn(), layerCommand = vi.fn();
    const layers = [makeLayer(20, 20, { id: 'a' }), makeLayer(20, 20, { id: 'b' })];
    const value = { state: makeState({ layers, activeLayerId: 'a', layersPanelOpen: true }), isMobile: false, selectLayerPixels, setActiveLayer, layerCommand } as unknown as DrawingContextValue;
    new ContextProvider(host, { context: drawingContext, initialValue: value });
    const el = new LayersPanel();
    host.append(el);
    document.body.append(host);
    await el.updateComplete;
    const root = el.shadowRoot!;
    return {
      el, root, selectLayerPixels, setActiveLayer, layerCommand,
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
    // On the name Ctrl+click marks the layer besides the active one, and so does Shift+click anywhere.
    p.click('.layer-thumb', { shiftKey: true });
    p.click('.layer-name', { ctrlKey: true });
    expect(p.setActiveLayer).not.toHaveBeenCalled();
    p.click('.layer-thumb', { metaKey: true });
    expect(p.selectLayerPixels).toHaveBeenCalledTimes(4);
    expect(p.setActiveLayer.mock.calls).toEqual([['b']]);
    platform.IS_MAC = true;
    p.click('.layer-thumb', { metaKey: true });
    expect(p.selectLayerPixels).toHaveBeenCalledTimes(5);
  });

  it('has it in both menus', async () => {
    const p = await panel();
    p.root.querySelector('[data-layer-id=a]')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, composed: true }));
    await p.el.updateComplete;
    const item = (menu: string) => [...p.root.querySelectorAll<HTMLButtonElement>(`${menu} button`)].find(b => b.textContent === 'Select pixels')!;
    item('.context-menu').click();
    await p.el.updateComplete;
    expect(p.root.querySelector('.context-menu')).toBeNull();
    p.root.querySelector<HTMLButtonElement>('[title="More actions"]')!.click();
    await p.el.updateComplete;
    item('.dropdown-menu').click();
    await p.el.updateComplete;
    expect(p.root.querySelector('.dropdown-menu')).toBeNull();
    expect(p.layerCommand.mock.calls).toEqual([['select-pixels', ['a']], ['select-pixels', ['a']]]);
  });
});
