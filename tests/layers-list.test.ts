import { ContextProvider } from '@lit/context';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LayersPanel } from '../src/components/layers-panel.ts';
import { drawingContext, type DrawingContextValue } from '../src/contexts/drawing-context.ts';
import type { Layer } from '../src/types.ts';
import { makeState } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { stackEditor, stackNames } from './stack-editor.ts';

// The layers list of the real app, by mouse, touch and keyboard, with what it
// does to a real stack.

beforeEach(() => { installPixelCanvas(); });
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

async function list(text: string, { mobile = false, ...options }: { mobile?: boolean } & Parameters<typeof stackEditor>[1] = {}) {
  const s = await stackEditor(text, options), panel = new LayersPanel();
  // Stands in for the app, which takes the focus where the panel has no more use for it.
  const editor = document.createElement('div'), sheet = editor.attachShadow({ mode: 'open' });
  editor.tabIndex = 0;
  const value = () => ({ ...s.ctx(), isMobile: mobile }) as DrawingContextValue;
  s.app.willUpdate();
  const provider = new ContextProvider(editor, { context: drawingContext, initialValue: value() });
  Object.defineProperty(s.app, '_layersPanel', { value: panel });
  sheet.append(panel);
  document.body.append(editor);
  const root = panel.shadowRoot!;
  /** Has the app's changes shown, as it would itself. */
  const shown = async () => {
    for (let i = 0; i < 2; i++) {
      s.app.willUpdate();
      panel.compact = s.app._structured;
      provider.setValue(value());
      await panel.updateComplete;
    }
  };
  await shown();
  const row = (id: string) => [...root.querySelectorAll<HTMLElement>('.layer-row')].find(r => r.dataset.layerId === id)!;
  const click = async (el: Element, held: MouseEventInit = {}) => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, cancelable: true, detail: 1, ...held }));
    await shown();
  };
  const marked = () => [...root.querySelectorAll<HTMLElement>('.layer-row.marked')].map(r => r.dataset.layerId).join(' ');
  return {
    ...s, panel, root, editor, shown, row, click, marked,
    names: () => stackNames(s),
    name: (id: string) => row(id).querySelector<HTMLButtonElement>('.layer-name')!,
    ids: () => [...root.querySelectorAll<HTMLElement>('.layer-row')].map(r => r.dataset.layerId),
    press: (id: string, held?: MouseEventInit) => click(row(id).querySelector('.layer-name')!, held),
    button: (what: string) => root.querySelector<HTMLButtonElement>(`.action-bar [data-command="${what}"], .action-bar [title="${what}"]`)!,
    bar: () => [...root.querySelectorAll('.action-bar .caption')].map(c => c.textContent).join(' '),
    item: (label: string) => [...root.querySelectorAll<HTMLButtonElement>('.menu button')].find(b => (b.querySelector('span') ?? b).textContent!.trim() === label)!,
    heading: () => root.querySelector('.header-title')!.textContent,
    said: () => root.querySelector('.sr-only[role=status]')!.textContent,
    /** A key where the focus is, and whether the panel used it. */
    async type(key: string, held: KeyboardEventInit = {}) {
      const used = !(root.activeElement ?? editor).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, composed: true, cancelable: true, ...held }));
      await shown();
      return used;
    },
    focused: () => {
      const el = root.activeElement;
      return el ? `${el.closest<HTMLElement>('.layer-row')?.dataset.layerId ?? ''} ${el.classList[0] ?? el.querySelector('span')?.textContent}`.trim() : document.activeElement === editor ? 'editor' : 'nothing';
    },
  };
}

describe('the rows', () => {
  it('of a plain drawing have a big picture, a lock and arrows each', async () => {
    const s = await list('a b c', { active: 'b' });
    expect(s.root.querySelector('.compact')).toBeNull();
    for (const id of ['a', 'b', 'c']) {
      expect([...s.row(id).querySelectorAll('.layer-row-main > *')].map(el => el.classList[1] ?? el.classList[0]), id)
        .toEqual(['vis-btn', 'layer-pic', 'layer-name', 'lock-btn', 'reorder-btns']);
    }
    // What the active one has below that; the button is new.
    const below = [...s.row('b').querySelectorAll('.opacity-row')].map(r => [...r.children].map(el => (el.classList[1] ?? el.classList[0] ?? el.localName)));
    expect(below).toEqual([['blend-mode-select', 'clip-btn'], ['input', 'opacity-value']]);
    expect(s.root.querySelectorAll('.opacity-row')).toHaveLength(2);
    expect(s.bar()).toBe('Add Group Mask Adjust Delete More');
  });

  it('are small from the first structure on, with lock and arrows in the active one, until another document opens', async () => {
    const s = await list('a b c', { active: 'b', change: { a: { alphaLocked: true } } });
    s.ctx().layerCommand('clip');
    await s.shown();
    expect(!!s.root.querySelector('.panel.compact')).toBe(true);
    const has = (what: string) => s.ids().filter(id => s.row(id!).querySelector(what));
    expect([has('.lock-btn'), has('.reorder-btn'), has('.lock-badge')]).toEqual([['b'], ['b'], ['a']]);
    expect(s.name('a').textContent).toContain('transparent pixels locked');
    await s.press('a');
    expect([has('.lock-btn'), has('.reorder-btn'), has('.lock-badge')]).toEqual([['a'], ['a'], []]);
    // Without the structure it stays, or the list would jump with every undo.
    s.canvas.undo();
    await s.shown();
    expect(s.app._structured).toBe(true);
    s.app._markSaved();
    await s.shown();
    expect(s.app._structured).toBe(false);
    expect(s.root.querySelector('.compact')).toBeNull();
  });

  it('are as big as ever in the phone\'s sheet', async () => {
    const s = await list('a g[b]', { mobile: true });
    expect(s.app._structured).toBe(true);
    expect(s.root.querySelector('.compact')).toBeNull();
    expect(s.row('b').querySelectorAll('.lock-btn, .reorder-btn, .rename-btn')).toHaveLength(4);
  });

  it('go less far in from the third group on', async () => {
    const s = await list('g[h[i[j[a]]]]');
    expect(['g', 'h', 'i', 'j', 'a'].map(id => parseInt(s.row(id).style.paddingLeft) || 8)).toEqual([8, 20, 32, 36, 40]);
  });

  it('of a filter say what it works on, and stand further in where that is clipped itself', async () => {
    const s = await list('a+noise+b+noise2 g[c+noise3] noise4 adj', { active: 'a' });
    expect(['noise', 'noise2', 'noise3', 'noise4'].map(id => s.name(id).textContent)).toEqual([
      'noise, works on a', 'noise2, works on b', 'noise3, in g, works on c', 'noise4',
    ]);
    expect(['noise', 'noise2', 'noise4'].map(id => s.row(id).querySelector('.clip-mark')?.getAttribute('title') ?? null)).toEqual([
      'Works on \u201ca\u201d', 'Works on \u201cb\u201d', null,
    ]);
    const inset = (id: string) => parseInt(s.row(id).style.paddingLeft) || 8;
    expect([inset('noise'), inset('b'), inset('noise2'), inset('c'), inset('noise3')]).toEqual([8, 8, 18, 20, 20]);
    // Other pictures than those of adjustments.
    const icon = (id: string) => s.row(id).querySelector('.adjust-btn svg')?.innerHTML;
    s.ctx().addAdjustment('levels');
    await s.shown();
    expect(icon('noise')).toBe(icon('noise4'));
    expect(icon(s.app._state.activeLayerId)).not.toBe(icon('noise'));
  });

  it('have names that are buttons, and say where a layer is', async () => {
    const s = await list('a g[b+c]', { active: 'a' });
    expect([...s.root.querySelectorAll('[role=list] > [role=listitem]')]).toHaveLength(4);
    expect(['a', 'g', 'b', 'c'].map(id => s.name(id).textContent)).toEqual(['a', 'g', 'b, in g', 'c, in g, clipped to b']);
    expect(['a', 'c'].map(id => s.name(id).getAttribute('aria-current'))).toEqual(['true', null]);
    expect(s.name('b').title).toBe('b');
    await s.press('c');
    expect(s.app._state.activeLayerId).toBe('c');
    expect(['a', 'c'].map(id => s.name(id).getAttribute('aria-current'))).toEqual([null, 'true']);
    // Every button says which layer it is for.
    const labels = [...s.root.querySelectorAll('.layer-row button:not(.layer-name)')].map(b => b.getAttribute('aria-label'));
    expect(labels).toContain('Hide c');
    expect(labels).toContain('Move c up');
    expect(labels.every(Boolean)).toBe(true);
  });

  it('show that a closed group holds the active layer', async () => {
    const s = await list('g[h[a]] b', { active: 'a' });
    await s.click(s.row('h').querySelector('.fold-btn')!);
    expect(s.ids()).toEqual(['b', 'g', 'h']);
    expect(['b', 'g', 'h'].filter(id => s.row(id).classList.contains('holds-active'))).toEqual(['h']);
    expect(s.app._state.activeLayerId).toBe('a');
  });

  it('get their pictures when a group opens, and the others aren\'t made again', async () => {
    const s = await list('a g[b c]', { change: { g: { closed: true } as Partial<Layer> } });
    // As after anything was drawn.
    (s.panel as any)._onComposited({ target: { getLayerRevision: () => '1' } });
    (s.panel as any)._updateThumbnails();
    const drawn = vi.spyOn(s.panel as any, '_drawMiniCheckerboard');
    s.ctx().setGroupClosed('g', false);
    await s.shown();
    expect(drawn).toHaveBeenCalledTimes(2);
    s.ctx().setGroupClosed('g', true);
    await s.shown();
    expect(drawn).toHaveBeenCalledTimes(2);
  });

  it('are scrolled to where the active one is', async () => {
    const s = await list('a b c d e f', { active: 'f' }), box = s.root.querySelector<HTMLElement>('.layer-list')!;
    let scrollTop = 0;
    Object.defineProperty(box, 'scrollTop', { get: () => scrollTop, set: v => { scrollTop = v; } });
    box.getBoundingClientRect = () => ({ top: 100, bottom: 200 }) as DOMRect;
    for (const [i, id] of s.ids().entries()) s.row(id!).getBoundingClientRect = () => ({ top: 100 + i * 50 - scrollTop, bottom: 150 + i * 50 - scrollTop }) as DOMRect;
    await s.press('e');
    expect(scrollTop).toBe(0);
    s.ctx().setActiveLayer('b');
    await s.shown();
    expect(scrollTop).toBe(150);
    s.ctx().setActiveLayer('d');
    await s.shown();
    expect(scrollTop).toBe(100);
    // Not while people look around in it.
    scrollTop = 0;
    await s.shown();
    expect(scrollTop).toBe(0);
    // A mask, whose buttons make the row a higher one, brings all of it in view.
    s.ctx().layerCommand('add-mask');
    await s.shown();
    expect(scrollTop).toBe(50);
  });
});

describe('the button for clipping', () => {
  it('clips the active layer and lets it go, and says why it can\'t', async () => {
    const s = await list('a b', { active: 'b' }), button = () => s.root.querySelector<HTMLButtonElement>('.clip-btn')!;
    const reads = () => [button().title.replace(/ \(.*/, ''), button().getAttribute('aria-pressed'), button().getAttribute('aria-disabled')];
    expect(reads()).toEqual(['Clip to layer below', 'false', 'false']);
    await s.click(button());
    expect(s.names()).toBe('a+b (b)');
    expect(reads()).toEqual(['Release from layer below', 'true', 'false']);
    expect(s.row('b').querySelector('.clip-mark')).not.toBeNull();
    await s.click(button());
    expect(s.names()).toBe('a b (b)');
    await s.press('a');
    expect(reads()).toEqual(['There is no layer below to clip to', 'false', 'true']);
    await s.click(button());
    expect(s.message()).toBe('There is no layer below to clip to');
    expect(s.names()).toBe('a b (a)');
  });
});

describe('marking several layers', () => {
  it('is by Ctrl+click besides the active one, and ends with a plain click', async () => {
    const s = await list('a b c d', { active: 'b' });
    await s.press('d', { ctrlKey: true });
    expect([s.marked(), s.heading(), s.app._state.activeLayerId]).toEqual(['d b', '2 layers marked', 'b']);
    await s.press('a', { ctrlKey: true });
    expect(s.marked()).toBe('d b a');
    expect(['a', 'c'].map(id => s.name(id).getAttribute('aria-pressed'))).toEqual(['true', 'false']);
    await s.press('d', { ctrlKey: true });
    expect(s.marked()).toBe('b a');
    // The active one too can be left out.
    await s.press('b', { ctrlKey: true });
    expect([s.marked(), s.heading()]).toEqual(['a', '1 layer marked']);
    await s.press('b', { ctrlKey: true });
    await s.press('a', { ctrlKey: true });
    expect([s.marked(), s.heading()]).toEqual(['', 'Layers']);
    await s.press('b', { ctrlKey: true });
    expect(s.marked()).toBe('');
    await s.press('c', { ctrlKey: true });
    await s.press('b');
    expect([s.marked(), s.app._state.activeLayerId]).toEqual(['', 'b']);
  });

  it('is by Shift+click up to a row, of those that are listed', async () => {
    const s = await list('a g[b c] h[d] e', { active: 'c', change: { h: { closed: true } as Partial<Layer> } });
    await s.press('e', { shiftKey: true });
    expect(s.marked()).toBe('e h g c');
    // Always from the active one, so it can be made shorter.
    await s.press('a', { shiftKey: true });
    expect(s.marked()).toBe('c b a');
    await s.press('b', { shiftKey: true });
    expect(s.marked()).toBe('c b');
    await s.press('e', { shiftKey: true, ctrlKey: true });
    expect(s.marked()).toBe('e h g c b');
  });

  it('is what the bar, the shortcuts and a menu on a marked row are for', async () => {
    const s = await list('a b c d', { active: 'a' });
    await s.press('c', { ctrlKey: true });
    expect(s.button('delete').title).toBe('Delete 2 layers');
    await s.click(s.button('group'));
    expect(s.names()).toBe('b Group 1[a c] d (Group 1)');
    expect(s.marked()).toBe('');

    s.canvas.undo();
    await s.shown();
    await s.press('b', { ctrlKey: true });
    s.key('j', { ctrlKey: true });
    await s.shown();
    expect([s.app._state.layers.length, s.marked()]).toEqual([6, '']);
    s.canvas.undo();
    await s.shown();

    await s.press('d', { ctrlKey: true });
    s.row('d').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, composed: true, cancelable: true, button: 2 }));
    await s.shown();
    expect([s.marked(), s.app._state.activeLayerId]).toEqual(['d a', 'a']);
    await s.click(s.item('Merge marked layers'));
    expect(s.app._state.layers).toHaveLength(3);
    // On another row it is for that, and the marks end.
    s.canvas.undo();
    await s.shown();
    await s.press('d', { ctrlKey: true });
    s.row('b').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, composed: true, cancelable: true, button: 2 }));
    await s.shown();
    expect([s.marked(), s.app._state.activeLayerId]).toEqual(['', 'b']);
  });

  it('is ended by another active layer, one that goes, and the panel closing', async () => {
    const s = await list('a b c', { active: 'a' }), mark = async () => {
      await s.press('b', { ctrlKey: true });
      expect(s.marked()).toBe('b a');
    };
    await mark();
    s.ctx().setActiveLayer('c');
    await s.shown();
    expect(s.marked()).toBe('');
    s.ctx().setActiveLayer('a');
    await s.shown();
    await mark();
    s.ctx().layerCommand('delete', ['b']);
    await s.shown();
    expect([s.marked(), s.heading()]).toEqual(['', 'Layers']);
    s.canvas.undo();
    s.ctx().setActiveLayer('a');
    await s.shown();
    await mark();
    s.ctx().toggleLayersPanel();
    await s.shown();
    s.ctx().toggleLayersPanel();
    await s.shown();
    expect(s.marked()).toBe('');
    expect(s.panel.markedLayers).toBeNull();
    // Hiding one, or painting, leaves them.
    await mark();
    s.ctx().setLayerVisibility('b', false);
    s.fill(1, 1, 2, 2, [1, 2, 3, 255]);
    await s.shown();
    expect(s.marked()).toBe('b a');
  });

  it('is by touch once "Select layers" was chosen, with buttons for it until done', async () => {
    const s = await list('a b c d', { active: 'a', mobile: true });
    expect(s.bar()).toBe('Add Group Mask Adjust Delete More');
    await s.click(s.button('More actions'));
    await s.click(s.item('Select layers'));
    expect([s.marked(), s.bar()]).toEqual(['a', 'Group Merge Duplicate Delete Done']);
    expect(s.root.querySelectorAll('.mark-box')).toHaveLength(4);
    await s.press('c');
    await s.click(s.row('d'));
    expect([s.marked(), s.app._state.activeLayerId]).toEqual(['d c a', 'a']);
    // None at all, which the sheet says itself, over what the drawing would say.
    for (const id of ['a', 'c', 'd']) await s.press(id);
    expect([s.marked(), s.heading(), s.button('group').getAttribute('aria-disabled')]).toEqual(['', '0 layers marked', 'true']);
    await s.click(s.button('group'));
    expect(s.root.querySelector('.refusal')!.textContent).toBe('Choose a layer first');
    expect(s.message()).toBeNull();
    await s.press('b');
    await s.press('c');
    await s.click(s.button('group'));
    expect([s.names(), s.bar(), s.root.querySelector('.refusal')]).toEqual(['a Group 1[b c] d (Group 1)', 'Add Group Mask Adjust Delete More', null]);
    await s.click(s.button('More actions'));
    await s.click(s.item('Select layers'));
    await s.click(s.button('done'));
    expect([s.marked(), s.bar()]).toEqual(['', 'Add Group Mask Adjust Delete More']);
  });
});

describe('the menus', () => {
  const contextMenu = async (s: Awaited<ReturnType<typeof list>>, id: string, init: Record<string, unknown>) => {
    const e = new MouseEvent('contextmenu', { bubbles: true, composed: true, cancelable: true, ...init });
    if (init.pointerType) Object.defineProperty(e, 'pointerType', { value: init.pointerType });
    s.name(id).dispatchEvent(e);
    await s.shown();
    return e.defaultPrevented;
  };

  it('don\'t open by a long press, which holds a row', async () => {
    const s = await list('a b', { active: 'a' });
    expect(await contextMenu(s, 'b', { pointerType: 'touch' })).toBe(true);
    expect([s.root.querySelector('.menu'), s.app._state.activeLayerId]).toEqual([null, 'a']);
    // Where the event doesn't say, by what the row was pressed with.
    s.row('b').dispatchEvent(Object.assign(new MouseEvent('pointerdown', { bubbles: true, composed: true }), { pointerType: 'touch', pointerId: 1 }));
    expect(await contextMenu(s, 'b', { button: 2 })).toBe(true);
    expect(s.root.querySelector('.menu')).toBeNull();
    expect(await contextMenu(s, 'b', { button: 2, pointerType: 'mouse' })).toBe(true);
    expect([!!s.root.querySelector('.context-menu'), s.app._state.activeLayerId]).toEqual([true, 'b']);
  });

  it('are gone through by keyboard, and give the focus back', async () => {
    const s = await list('a b c', { active: 'c' });
    s.name('c').focus();
    await contextMenu(s, 'c', { button: -1 });
    expect(s.root.querySelector('.menu')!.getAttribute('role')).toBe('menu');
    expect(s.focused()).toBe('Duplicate');
    await s.type('ArrowDown');
    await s.type('ArrowDown');
    expect(s.focused()).toBe('Clip to layer below');
    await s.type('End');
    expect(s.focused()).toBe('Select pixels');
    await s.type('m');
    expect(s.focused()).toBe('Merge down');
    expect(await s.type('Escape')).toBe(true);
    expect([s.root.querySelector('.menu'), s.focused()]).toEqual([null, 'c layer-name']);

    const more = s.button('More actions');
    more.focus();
    await s.type('ArrowDown');
    expect([more.getAttribute('aria-expanded'), s.focused()]).toEqual(['true', 'Duplicate']);
    await s.type('g');
    await s.click(s.root.activeElement!, { detail: 0 });
    expect(s.names()).toBe('a b Group 1[c] (Group 1)');
    expect(s.root.activeElement).toBe(more);
    // By mouse the keys go back to the drawing.
    await s.click(more);
    await s.click(s.item('Ungroup'));
    expect([s.names(), s.focused()]).toEqual(['a b c (c)', 'editor']);
  });

  it('list the adjustments there are, by mouse and by keyboard, each of which adds a layer of its kind', async () => {
    const s = await list('a b', { active: 'a' }), adjust = s.button('Add an adjustment or filter');
    await s.click(adjust);
    const kinds = [...s.root.querySelectorAll('.menu [role="menuitem"]')].map(b => b.textContent!.trim());
    expect(kinds).toEqual(['Brightness and contrast', 'Levels', 'Curves', 'Hue and saturation', 'Colour balance', 'Invert', 'Posterise', 'Threshold', 'Gradient map', 'Blur', 'Sharpen', 'Noise', 'Pixelate']);
    expect([...s.root.querySelectorAll('.menu [role="group"]')].map(g => [g.getAttribute('aria-label'), g.querySelectorAll('button').length])).toEqual([['Adjustments', 9], ['Filters', 4]]);
    await s.click(s.item('Curves'));
    expect([s.root.querySelector('.menu'), s.names(), s.focused()]).toEqual([null, 'a Curves b (Curves)', 'editor']);
    adjust.focus();
    await s.type('ArrowDown');
    expect([adjust.getAttribute('aria-expanded'), s.button('More actions').getAttribute('aria-expanded')]).toEqual(['true', 'false']);
    await s.type('End');
    for (let i = 0; i < 4; i++) await s.type('ArrowUp');
    await s.click(s.root.activeElement!, { detail: 0 });
    expect(s.names()).toBe('a Curves Gradient map b (Gradient map)');
    // A filter is for the active layer alone.
    await s.press('b');
    await s.click(adjust);
    await s.click(s.item('Noise'));
    expect(s.names()).toBe('a Curves Gradient map b+Noise (Noise)');
    // The other menu ends this one.
    await s.click(adjust);
    await s.click(s.button('More actions'));
    expect(s.root.querySelector('.menu')!.getAttribute('aria-label')).toBe('Layer commands');
    expect(adjust.getAttribute('aria-expanded')).toBe('false');
  });

  it('say why a command can\'t be used, and keep the shortcuts they show', async () => {
    const s = await list('a b', { active: 'a' });
    await s.click(s.button('More actions'));
    const merge = s.item('Merge down');
    expect([merge.disabled, merge.getAttribute('aria-disabled'), merge.title]).toEqual([false, 'true', 'There is no layer below to merge with']);
    expect(s.item('Group').querySelector('kbd')!.textContent).toBe('Ctrl+G');
    await s.click(merge);
    expect([s.message(), s.steps()]).toEqual(['There is no layer below to merge with', 0]);
    await s.click(s.button('More actions'));
    // It is the app that listens for it.
    expect(await s.type('g', { ctrlKey: true })).toBe(false);
    expect(s.root.querySelector('.menu')).toBeNull();
  });
});

it('draws no picture of a layer anew with the steps of an adjustment\'s sliders', async () => {
  const s = await list('a b adj', { active: 'adj' }), draw = vi.spyOn(s.panel as any, '_updateThumbnails');
  s.ctx().setAdjustment('adj', { much: 1 }, false);
  s.ctx().addAdjustment('levels');
  await s.shown();
  expect(draw).toHaveBeenCalledTimes(1);
  draw.mockClear();
  for (const black of [10, 20, 30]) {
    s.ctx().setAdjustment(s.app._state.activeLayerId, { rgb: { black } }, false);
    await s.shown();
  }
  expect(draw).not.toHaveBeenCalled();
  s.ctx().setLayerOpacity('a', 0.5, true);
  await s.shown();
  expect(draw).toHaveBeenCalledTimes(1);
});

it('makes one step of all that the opacity slider is dragged through, and one of each arrow key on it', async () => {
  const s = await list('a b c', { active: 'b' }), slider = () => s.row('b').querySelector<HTMLInputElement>('input[type=range]')!;
  const opacities = () => s.canvas.getHistory().map(e => (e.type === 'opacity' ? `${e.layerId} ${e.before} ${e.after}` : e.type));
  const set = async (value: string, type = 'input') => {
    slider().value = value;
    slider().dispatchEvent(new Event(type, { bubbles: true }));
    await s.shown();
  };
  await set('80');
  await set('40');
  expect([s.app._state.layers[1].opacity, opacities()]).toEqual([0.4, []]);
  await set('40', 'change');
  expect(opacities()).toEqual(['b 1 0.4']);
  // By key both events come with each press, and with each repeat of one that is held.
  const key = (type: string) => slider().dispatchEvent(new KeyboardEvent(type, { key: 'ArrowLeft', bubbles: true }));
  for (const held of [['39'], ['38.6', '38.3', '38']]) {
    for (const value of held) {
      key('keydown');
      for (const type of ['input', 'change']) await set(value, type);
    }
    key('keyup');
  }
  expect(opacities()).toEqual(['b 1 0.4', 'b 0.4 0.39', 'b 0.39 0.38']);
  // Dragged back to where it was, it was nothing.
  await set('70');
  await set('38');
  await set('38', 'change');
  expect(opacities()).toHaveLength(3);
});

it('draws only the picture of the layer whose opacity a slider changes, and none for one that moves', async () => {
  const s = await list('a b c', { active: 'b' });
  (s.panel as any)._onComposited({ target: s.canvas, detail: { contentChanged: true } });
  (s.panel as any)._thumbnailScheduler.cancel();
  (s.panel as any)._updateThumbnails();
  const draw = vi.spyOn(s.panel as any, '_drawMiniCheckerboard');
  for (const opacity of [0.9, 0.8, 0.7]) {
    s.ctx().setLayerOpacity('b', opacity, true);
    await s.shown();
  }
  expect(draw).toHaveBeenCalledTimes(3);
  s.ctx().moveLayers(['a'], { parent: null, above: 'c' });
  await s.shown();
  expect(s.ids()).toEqual(['a', 'c', 'b']);
  expect(draw).toHaveBeenCalledTimes(3);
});

describe('Escape', () => {
  it('ends a drag, a menu, the marks and the sheet, one at a time', async () => {
    const s = await list('a b c', { active: 'a', mobile: true });
    await s.click(s.button('More actions'));
    await s.click(s.item('Select layers'));
    await s.press('b');
    await contextOf(s, 'b');
    const row = s.row('b'), pointer = (type: string, clientY: number) => row.dispatchEvent(Object.assign(
      new MouseEvent(type, { bubbles: true, composed: true, clientX: 200, clientY, buttons: 1 }), { pointerId: 1, pointerType: 'mouse' }));
    pointer('pointerdown', 0);
    pointer('pointermove', 50);
    await s.shown();
    const left = () => [!!s.root.querySelector('.dragging'), !!s.root.querySelector('.menu'), s.marked() !== '', s.root.querySelector('.sheet')!.classList.contains('open')];
    expect(left()).toEqual([true, true, true, true]);
    for (const rest of [[false, true, true, true], [false, false, true, true], [false, false, false, true], [false, false, false, false]]) {
      expect(await s.type('Escape')).toBe(true);
      expect(left()).toEqual(rest);
    }
    // Then it is the drawing's.
    expect(await s.type('Escape')).toBe(false);
  });

  const contextOf = async (s: Awaited<ReturnType<typeof list>>, id: string) => {
    s.row(id).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, composed: true, cancelable: true, button: 2 }));
    await s.shown();
  };

  it('ends text being typed before the marks', async () => {
    const s = await list('a b', { active: 'a' }), field = document.createElement('textarea');
    s.editor.shadowRoot!.append(field);
    await s.press('b', { ctrlKey: true });
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true, cancelable: true }));
    await s.shown();
    expect(s.marked()).toBe('b a');
  });
});

describe('the keyboard in the list', () => {
  it('goes from name to name, folds groups and chooses', async () => {
    const s = await list('a g[b c] d', { active: 'd' });
    s.name('d').focus();
    for (const [key, at] of [['ArrowDown', 'g'], ['ArrowDown', 'c'], ['ArrowUp', 'g'], ['End', 'a'], ['ArrowDown', 'a'], ['Home', 'd'], ['ArrowUp', 'd']] as const) {
      // Or the drawing's pixels would move.
      expect(await s.type(key), key).toBe(true);
      expect(s.focused(), key).toBe(`${at} layer-name`);
    }
    s.name('c').focus();
    await s.type('ArrowLeft');
    expect(s.focused()).toBe('g layer-name');
    await s.type('ArrowLeft');
    expect(s.ids()).toEqual(['d', 'g', 'a']);
    await s.type('ArrowRight');
    expect(s.ids()).toEqual(['d', 'g', 'c', 'b', 'a']);
    expect([s.app._state.activeLayerId, s.focused()]).toEqual(['d', 'g layer-name']);
    // Enter is a click without a number, and leaves the focus.
    await s.press('g', { detail: 0 });
    expect([s.app._state.activeLayerId, s.focused()]).toEqual(['g', 'g layer-name']);
    // The app's own keys go on to it.
    expect(await s.type('z', { ctrlKey: true })).toBe(false);
    expect(await s.type('ArrowDown', { shiftKey: true })).toBe(false);
  });

  it('leaves the name for the drawing after a press with the mouse', async () => {
    const s = await list('a b', { active: 'a' });
    s.name('b').focus();
    await s.press('b');
    expect(s.focused()).toBe('editor');
  });

  it('changes a name with F2 and goes back to it', async () => {
    const s = await list('a b', { active: 'a' });
    s.name('b').focus();
    await s.type('F2');
    expect(s.focused()).toBe('b layer-name-input');
    (s.root.activeElement as HTMLInputElement).value = 'Sky';
    // Used up, or it would go on to press the name that gets the focus.
    expect(await s.type('Enter')).toBe(true);
    expect([s.names(), s.focused()]).toEqual(['a Sky (a)', 'b layer-name']);
  });

  it('stays on a button that was pressed, even at the end of the list, and is told where the layer went', async () => {
    const s = await list('a g[b] c', { active: 'a' });
    const up = () => s.row('a').querySelector<HTMLButtonElement>('[title="Move up"]')!;
    up().focus();
    const said: string[] = [];
    for (let i = 0; i < 6; i++) {
      await s.click(s.root.activeElement!, { detail: 0 });
      expect([s.focused(), (s.root.activeElement as HTMLElement).title]).toEqual(['a row-btn', 'Move up']);
      said.push(`${s.names()}: ${s.said()}`);
    }
    expect(said).toEqual([
      'g[a b] c (a): a, now in g', 'g[b a] c (a): a, now above b', 'g[b] a c (a): a, now out of g', 'g[b] c a (a): a, now above c',
      'g[b] c a (a): a, now above c', 'g[b] c a (a): a, now above c',
    ]);
    expect(up().getAttribute('aria-disabled')).toBe('true');
  });

  it('is told what a filter works on as it goes from layer to layer', async () => {
    const s = await list('a b+noise c+d', { active: 'noise' }), said: string[] = [];
    for (const up of [true, true, true, false]) {
      (s.panel as any)._step('noise', up, {});
      await s.shown();
      said.push(`${s.names()}: ${s.said()}`);
    }
    expect(said).toEqual([
      'a b c+noise+d (noise): noise, now above c, working on c', 'a b c+d+noise (noise): noise, now above d, working on d',
      'a b c+d+noise (noise): noise, now above d, working on d', 'a b c+noise+d (noise): noise, now above c, working on c',
    ]);
    // What goes above a layer goes above its filters, and is told of that.
    (s.panel as any)._move(['b'], { parent: null, above: 'c' });
    await s.shown();
    expect([s.names(), s.said()]).toEqual(['a c+noise+b+d (noise)', 'b, now above c, clipped to c']);
  });

  it('is told of clipping, of the ends, and of several', async () => {
    const s = await list('a b+c d', { active: 'd' });
    const move = async (id: string, up: boolean) => {
      (s.panel as any)._step(id, up, {});
      await s.shown();
      return s.said();
    };
    expect(await move('d', false)).toBe('d, now above b, clipped to b');
    expect(await move('d', false)).toBe('d, now above a, no longer clipped');
    expect(await move('d', false)).toBe('d, now at the bottom');
    (s.panel as any)._move(['a', 'd'], { parent: null, above: 'b' });
    await s.shown();
    expect(s.said()).toMatch(/^2 layers, now above/);
  });
});

describe('a drag that takes longer than the project can be changed', () => {
  it('moves nothing', async () => {
    const s = await list('a b', { active: 'a' });
    s.app._readOnly = true;
    s.ctx().moveLayers(['a'], { parent: null, above: 'b' });
    expect(s.names()).toBe('a b (a)');
    s.app._readOnly = false;
    s.ctx().moveLayers(['a'], { parent: null, above: 'b' });
    expect(s.names()).toBe('b a (a)');
  });

  it('says nothing of where the layer is, nor with the next change of the list', async () => {
    const s = await list('a b', { active: 'a' });
    s.app._readOnly = true;
    (s.panel as any)._move(['a'], { parent: null, above: 'b' });
    s.app._readOnly = false;
    s.ctx().setLayerOpacity('b', 0.5, true);
    await s.shown();
    expect([s.names(), s.said()]).toEqual(['a b (a)', '']);
  });
});

it('leaves the stack of a document that has just opened alone', async () => {
  const s = await list('a b', { active: 'a' });
  await s.press('b', { ctrlKey: true });
  await s.click(s.button('More actions'));
  await s.click(s.item('Select layers'));
  s.app._state = { ...makeState({ layers: s.app._state.layers.map((l: Layer) => ({ ...l, id: `${l.id}2` })) }) };
  await s.shown();
  expect([s.marked(), s.bar()]).toEqual(['', 'Add Group Mask Adjust Delete More']);
});
