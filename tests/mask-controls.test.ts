import { ContextProvider } from '@lit/context';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppToolbar } from '../src/components/app-toolbar.ts';
import { DrawingCanvas } from '../src/components/drawing-canvas.ts';
import { LayersPanel } from '../src/components/layers-panel.ts';
import { ToolSettings } from '../src/components/tool-settings.ts';
import { drawingContext, type DrawingContextValue } from '../src/contexts/drawing-context.ts';
import { newLayerMask } from '../src/engine/layer-mask.ts';
import { Mask } from '../src/engine/mask.ts';
import type { DrawingState, Layer, LayerMask, ToolType } from '../src/types.ts';
import { makeAdjustment, makeLayer, makeState } from './helpers.ts';
import { stackOf } from './stack-text.ts';

// The controls of masks: in the layers list, where the colours are, on the
// trash button and on the canvas's chip.

const mask = (change: Partial<LayerMask> = {}): LayerMask => ({ ...newLayerMask(100, 100, null, false), ...change });

function stateOf(text: string, active: string, change: Record<string, Partial<Layer>> = {}, state: Partial<Omit<DrawingState, 'brush' | 'selectOptions'>> = {}) {
  const layers = stackOf(text, id => (id === 'adj' ? makeAdjustment(id, { type: 'x', settings: {} }) : makeLayer(100, 100, { id, name: id })))
    .map(layer => ({ ...layer, ...change[layer.id] }) as Layer);
  return makeState({ layers, activeLayerId: active, layersPanelOpen: true, ...state });
}

async function mount<E extends HTMLElement & { updateComplete: Promise<boolean> }>(el: E, state: DrawingState, more: Partial<DrawingContextValue> = {}) {
  const host = document.createElement('div');
  const context = {
    state, isMobile: false, gestures: { turn: true, snap: true }, projectList: [], saving: false, imageEditable: true, customBrushes: [],
    layerCommand: vi.fn(), setActiveLayer: vi.fn(), editMask: vi.fn(), selectMask: vi.fn(), selectLayerPixels: vi.fn(), setMaskColor: vi.fn(), setStrokeColor: vi.fn(),
    selectionCommand: vi.fn(), clearCanvas: vi.fn(), ...more,
  } as unknown as DrawingContextValue;
  const provider = new ContextProvider(host, { context: drawingContext, initialValue: context });
  host.append(el);
  document.body.append(host);
  await el.updateComplete;
  const root = el.shadowRoot!;
  return {
    el, root, context,
    row: (id: string) => root.querySelector<HTMLElement>(`.layer-row[data-layer-id="${id}"]`)!,
    async show(next: Partial<DrawingState>) { provider.setValue({ ...context, state: { ...state, ...next } }); await el.updateComplete; },
    done: () => host.remove(),
  };
}

afterEach(() => { document.body.replaceChildren(); vi.restoreAllMocks(); });

describe('a layer with a mask, in the list', () => {
  const pictures = (row: HTMLElement) => [...row.querySelectorAll('.pic-btn')].map(b => [b.getAttribute('aria-label'), b.getAttribute('aria-pressed'), b.classList.contains('edited')]);

  it('has two pictures to press, of which the one being edited has the ring', async () => {
    const s = await mount(new LayersPanel(), stateOf('a b', 'a', { a: { mask: mask() } }));
    expect(pictures(s.row('a'))).toEqual([['Edit layer a', 'true', true], ['Edit mask of a', 'false', false]]);
    expect(pictures(s.row('b'))).toEqual([]);
    await s.show({ editMask: true });
    expect(pictures(s.row('a'))).toEqual([['Edit layer a', 'false', false], ['Edit mask of a', 'true', true]]);
    expect(s.row('a').querySelector('.layer-name .sr-only')!.textContent).toContain('mask being edited');
    // Not the active one: neither.
    await s.show({ activeLayerId: 'b' });
    expect(pictures(s.row('a')).map(([, pressed]) => pressed)).toEqual(['false', 'false']);
  });

  it('is a group with its folder, or an adjustment with its mask alone', async () => {
    const s = await mount(new LayersPanel(), stateOf('a g[b] adj', 'g', { g: { mask: mask() }, adj: { mask: mask() } }));
    expect(pictures(s.row('g'))).toEqual([['Whole group g', 'true', true], ['Edit mask of g', 'false', false]]);
    await s.show({ activeLayerId: 'adj' });
    expect(pictures(s.row('adj'))).toEqual([['Edit mask of adj', 'true', true]]);
  });

  it('is chosen with its mask by one press on that, and else with its pixels', async () => {
    const s = await mount(new LayersPanel(), stateOf('a b', 'b', { a: { mask: mask() } })), { editMask, setActiveLayer, selectMask, selectLayerPixels } = s.context;
    const press = (what: string, held = {}) => s.row('a').querySelector(what)!.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, detail: 1, ...held }));
    press('.mask-thumb');
    expect(editMask).toHaveBeenLastCalledWith('a', true);
    press('.layer-thumb');
    expect(editMask).toHaveBeenLastCalledWith('a', false);
    press('.layer-name');
    expect(setActiveLayer).toHaveBeenLastCalledWith('a');
    press('.mask-thumb', { ctrlKey: true });
    press('.mask-thumb', { ctrlKey: true, shiftKey: true });
    press('.mask-thumb', { ctrlKey: true, altKey: true });
    expect(vi.mocked(selectMask).mock.calls).toEqual([['a', 'new'], ['a', 'add'], ['a', 'subtract']]);
    press('.layer-thumb', { ctrlKey: true });
    expect(selectLayerPixels).toHaveBeenLastCalledWith('a', 'new');
    expect(editMask).toHaveBeenCalledTimes(2);
    // With Shift a picture marks as the rest of the row does.
    press('.mask-thumb', { shiftKey: true });
    expect((s.el as LayersPanel).markedLayers).toEqual(['a', 'b']);
  });

  it('has a row of buttons where it is active', async () => {
    const s = await mount(new LayersPanel(), stateOf('a g[b]', 'a', { a: { mask: mask() }, g: { mask: mask({ enabled: false }) } }));
    const buttons = () => [...s.root.querySelectorAll<HTMLButtonElement>('.mask-btns button')];
    const says = () => buttons().map(b => [b.title, b.getAttribute('aria-pressed'), b.getAttribute('aria-disabled')]);
    expect(says()).toEqual([
      ['Turn mask off', 'true', 'false'], ['Show mask alone', 'false', 'false'], ['Invert mask', null, 'false'],
      ['Keep mask in place when the layer moves', 'true', 'false'], ['Select from mask', null, 'false'],
      ['Apply mask: delete what it hides', null, 'false'], ['Delete mask', null, 'false'],
    ]);
    for (const b of buttons()) b.click();
    expect(vi.mocked(s.context.layerCommand).mock.calls).toEqual(
      ['toggle-mask', 'show-mask', 'invert-mask', 'link-mask', 'select-mask', 'apply-mask', 'delete-mask'].map(command => [command, ['a']]));
    expect(s.row('g').querySelector('.mask-off')).not.toBeNull();
    await s.show({ activeLayerId: 'g', editMask: true, maskAlone: true });
    expect(says()).toEqual([
      ['Turn mask on', 'false', 'false'], ['Show the drawing again', 'true', 'false'], ['Invert mask', null, 'false'],
      ['Keep mask in place when the layer moves', 'true', 'false'], ['Select from mask', null, 'false'],
      ['Delete mask', null, 'false'],
    ]);
  });

  it('has the same by name in the menus, in place of adding one', async () => {
    const s = await mount(new LayersPanel(), stateOf('a b adj', 'a', { a: { mask: mask() }, adj: { mask: mask({ enabled: false, linked: false }) } }));
    const menu = async (id: string) => {
      s.row(id).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      await s.el.updateComplete;
      const items = [...s.root.querySelectorAll<HTMLButtonElement>('.menu [role=menuitem]')], from = items.findIndex(b => /to layer below|below to clip/.test(b.textContent! + b.title));
      return items.slice(from + 1, items.findIndex(b => b.textContent!.includes('Merge')));
    };
    const texts = (items: HTMLButtonElement[]) => items.map(b => b.querySelector('span')!.textContent + (b.title && `: ${b.title}`));
    const items = await menu('a');
    expect(texts(items)).toEqual([
      'Turn mask off', 'Show mask alone', 'Invert mask', 'Keep mask in place when the layer moves', 'Select from mask', 'Apply mask', 'Delete mask',
    ]);
    items[2].click();
    expect(s.context.layerCommand).toHaveBeenLastCalledWith('invert-mask', ['a']);
    await s.show({ editMask: true, maskAlone: true });
    expect(texts(await menu('a'))[1]).toBe('Show the drawing again');
    await s.show({ activeLayerId: 'b', editMask: false, maskAlone: false });
    expect(texts(await menu('b'))).toEqual(['Add mask', 'Add mask that hides']);
    await s.show({ activeLayerId: 'adj' });
    expect(texts(await menu('adj'))).toEqual([
      'Turn mask on', 'Show mask alone', 'Invert mask', 'Move mask with layer', 'Select from mask', 'Apply mask: Only a layer with pixels can take its mask in', 'Delete mask',
    ]);
  });

  it('draws the mask\'s picture when that is another, and no layer for it', async () => {
    const state = stateOf('a b', 'a', { a: { mask: mask() } }), s = await mount(new LayersPanel(), state);
    const of = (what: string) => s.row('a').querySelector<HTMLCanvasElement>(what)!.getContext('2d')!;
    const put = vi.spyOn(of('.mask-thumb'), 'putImageData').mockClear(), draw = vi.spyOn(of('.layer-thumb'), 'drawImage').mockClear();
    await s.show({ editMask: true });
    expect(put).not.toHaveBeenCalled();
    // As painting on it leaves it: in the same layer.
    state.layers[0].mask = mask({ mask: Mask.rect(100, 100, { x: 0, y: 0, w: 50, h: 100 }) });
    await s.show({ editMask: true });
    expect([put.mock.calls.length, draw.mock.calls.length]).toEqual([1, 0]);
    const { data } = put.mock.calls[0][0];
    expect([data[0], data[47 * 4]]).toEqual([255, 0]);
  });

  it('draws both later where the browser has no room for their canvases', async () => {
    const context = vi.mocked(HTMLCanvasElement.prototype.getContext).getMockImplementation()!;
    let full = true;
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement, ...args: unknown[]) {
      return full && this.matches('.layer-thumb, .mask-thumb') ? null : (context as (...args: unknown[]) => unknown).apply(this, args);
    } as typeof HTMLCanvasElement.prototype.getContext);
    const s = await mount(new LayersPanel(), stateOf('a b', 'a', { a: { mask: mask() } }));
    full = false;
    const of = (what: string) => s.row('a').querySelector<HTMLCanvasElement>(what)!.getContext('2d')!;
    const put = vi.spyOn(of('.mask-thumb'), 'putImageData').mockClear(), draw = vi.spyOn(of('.layer-thumb'), 'drawImage').mockClear();
    // Each once, though nothing about the layers is another.
    await s.show({});
    await s.show({});
    expect(put).toHaveBeenCalledTimes(1);
    expect(draw.mock.calls.length).toBeGreaterThan(0);
  });
});

describe('the list\'s mask button', () => {
  it('makes a mask, with Alt one that hides, and goes to and fro once there is one', async () => {
    const s = await mount(new LayersPanel(), stateOf('a b', 'a', { b: { mask: mask() } }));
    const button = () => s.root.querySelector<HTMLButtonElement>('.action-bar [data-command="add-mask"]')!;
    const press = (altKey = false) => button().dispatchEvent(new MouseEvent('click', { bubbles: true, altKey }));
    expect([button().title, button().getAttribute('aria-label')]).toEqual(['Add mask (Shift+M). With Alt it hides.', 'Add mask']);
    press();
    press(true);
    await s.show({ activeLayerId: 'b' });
    expect(button().title).toBe('Switch between layer and mask (Shift+M)');
    press(true);
    expect(vi.mocked(s.context.layerCommand).mock.calls).toEqual([['add-mask', ['a']], ['add-hiding-mask', ['a']], ['switch-mask', ['b']]]);
  });
});

describe('what a mask is painted with', () => {
  const bar = async (state: Partial<DrawingState>, isMobile = false) => mount(new ToolSettings(), stateOf('a', 'a', { a: { mask: mask() } }, state as never), { isMobile });

  it('takes the place of the colours, for every tool that has them', async () => {
    for (const activeTool of ['pencil', 'rectangle', 'line', 'fill', 'text', 'eyedropper'] satisfies ToolType[]) {
      for (const isMobile of [false, true]) {
        const plain = await bar({ activeTool }, isMobile), colours = isMobile ? 'colour-swatches' : '.color-trigger';
        expect([!!plain.root.querySelector(colours), !!plain.root.querySelector('.mask-paint')]).toEqual([true, false]);
        await plain.show({ editMask: true });
        expect([!!plain.root.querySelector(colours), !!plain.root.querySelector('.mask-paint')]).toEqual([false, true]);
        plain.done();
      }
    }
    const eraser = await bar({ activeTool: 'eraser', editMask: true });
    expect(eraser.root.querySelector('.mask-paint')).toBeNull();
  });

  it('has the project\'s name give way in narrower windows, with all the shapes or a gradient beside it', async () => {
    const s = await mount(new ToolSettings(), stateOf('a', 'a', { a: { mask: mask() } })), room = () => s.root.querySelector('.project-section')!.classList;
    for (const [activeTool, on, off] of [['rectangle', 'tight', ''], ['gradient', 'close', ''], ['pencil', '', '']] as const) {
      for (const editMask of [true, false]) {
        await s.show({ activeTool, editMask });
        expect(['tight', 'close'].find(name => room().contains(name)) ?? '', `${activeTool} ${editMask}`).toBe(editMask ? on : off);
      }
    }
  });

  it('is to hide, to show or something between', async () => {
    const s = await bar({ activeTool: 'pencil', editMask: true, maskColor: '#000000' });
    const buttons = () => [...s.root.querySelectorAll<HTMLButtonElement>('.mask-paint button')], slider = () => s.root.querySelector<HTMLInputElement>('.mask-paint input')!;
    expect(buttons().map(b => [b.textContent, b.getAttribute('aria-pressed')])).toEqual([['Hide', 'true'], ['Show', 'false']]);
    expect(slider().value).toBe('0');
    buttons()[1].click();
    slider().value = '40';
    slider().dispatchEvent(new Event('input'));
    slider().value = '100';
    slider().dispatchEvent(new Event('input'));
    expect(vi.mocked(s.context.setMaskColor).mock.calls).toEqual([['#ffffff'], ['#666666'], ['#ffffff']]);
    await s.show({ editMask: true, maskColor: '#666666' });
    expect([slider().value, buttons().map(b => b.getAttribute('aria-pressed')), s.root.querySelector('.mask-paint .size-value')!.textContent]).toEqual(['40', ['false', 'false'], '40%']);
  });

  it('is what a shape is filled with, too, so there is no colour for that', async () => {
    const s = await bar({ activeTool: 'rectangle', useFill: true });
    expect(s.root.querySelector('button[title="Fill colour"]')).not.toBeNull();
    await s.show({ editMask: true });
    expect(s.root.querySelector('button[title="Fill colour"]')).toBeNull();
  });
});

it('the trash button says that it hides, on a mask', async () => {
  const label = async (state: Partial<DrawingState>, selected: boolean) => {
    const s = await mount(new AppToolbar(), stateOf('a g[b]', 'a', { a: { mask: mask() }, g: { mask: mask() } }, { activeTool: 'pencil', ...state } as never), {
      selection: selected ? { everything: false } as never : null,
    });
    const found = [...s.root.querySelectorAll('button')].map(b => b.getAttribute('aria-label') ?? '').filter(l => /Clear|Hide/.test(l));
    s.done();
    return found;
  };
  expect(await label({}, false)).toEqual(['Clear layer']);
  expect(await label({}, true)).toEqual(['Clear selected pixels']);
  expect(await label({ editMask: true }, false)).toEqual(['Hide everything on the mask']);
  expect(await label({ editMask: true }, true)).toEqual(['Hide what is selected on the mask']);
  // A group's paint goes there whichever has the ring.
  expect(await label({ activeLayerId: 'g' }, false)).toEqual(['Hide everything on the mask']);
});

describe('the canvas\'s chip', () => {
  const chip = (state: DrawingState) => {
    const canvas = new DrawingCanvas() as unknown as { _ctx: unknown; _chipShown: boolean; _chipIsLong: boolean; _maskChip: { text: string } | null };
    Object.defineProperty(canvas, '_ctx', { value: { value: { state, isMobile: true } } });
    return { shown: canvas._chipShown, long: canvas._chipIsLong, says: canvas._maskChip?.text };
  };

  it('shows whatever the tool, cuts a long name short, and takes two lines on a phone for two buttons', () => {
    const name = 'A layer with a name nobody can remember';
    expect(chip(stateOf('a', 'a', { a: { mask: mask(), name } }, { editMask: true, activeTool: 'hand' }))).toEqual({
      shown: true, long: false, says: 'Mask of "A layer with a name nob…"' });
    expect(chip(stateOf('a', 'a', { a: { mask: mask({ enabled: false }) } }, { editMask: true }))).toEqual({ shown: true, long: true, says: 'Mask of "a" is off' });
    expect(chip(stateOf('a', 'a', { a: { mask: mask() } }))).toEqual({ shown: false, long: false, says: undefined });
  });
});
