import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdjustmentEditor } from '../src/components/adjustment-editor.ts';
import type { ColorPicker } from '../src/components/color-picker.ts';
import type { CurveEditor } from '../src/components/curve-editor.ts';
import { DrawingApp } from '../src/components/drawing-app.ts';
import type { GradientStops, StopsChangeEvent } from '../src/components/gradient-stops.ts';
import { Mask } from '../src/engine/mask.ts';
import type { AdjustmentLayer, Layer } from '../src/types.ts';
import type { GradientStop } from '../src/utils/gradients.ts';
import { makeAdjustment } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';

// The editor of adjustments in the app as it stands on a page: when it is
// there and who has the keyboard's focus, its fields, and the curve.

beforeEach(() => {
  installPixelCanvas({ matrices: true });
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  // Every box is this large: 256 of the 255 steps there are in a curve or a strip, less one.
  vi.spyOn(SVGElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 255, 255));
  HTMLElement.prototype.setPointerCapture = () => {};
});
afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const at = (type: string, x: number, y: number, more: PointerEventInit = {}) => new PointerEvent(type, {
  bubbles: true, composed: true, cancelable: true, pointerId: 1, isPrimary: true, pointerType: 'mouse', button: type === 'pointermove' ? -1 : 0, clientX: x, clientY: y, ...more,
});

/** The app with a drawing of one layer and these adjustments on it, the last active, on a page. */
async function mounted(types: string[] = [], { mobile = false, low = false } = {}) {
  const app = new DrawingApp() as any;
  app.embedded = true;
  app.tabIndex = 0;
  app._lowWindow = null;
  app._isLow = low;
  document.body.append(app);
  await app.whenReady();
  await app.newDocument(60, 40);
  // At 100%, in the corner of a view that has a size, which nothing has here.
  Object.defineProperties(app.canvas, { _vw: { value: 200 }, _vh: { value: 150 } });
  Object.assign(app.canvas, { _zoom: 1, _panX: 0, _panY: 0 });
  const settled = async () => { for (let i = 0; i < 4; i++) { await app.updateComplete; await Promise.resolve(); } };
  app._updateMobileLayout(mobile ? 390 : 1280);
  await settled();
  for (const type of types) {
    app._addAdjustment(type);
    await settled();
  }
  const root: ShadowRoot = app.shadowRoot, active = (): Layer => app._state.layers.find((l: Layer) => l.id === app._state.activeLayerId);
  const editor = () => root.querySelector<AdjustmentEditor>('adjustment-editor');
  const inEditor = <E extends Element = HTMLElement>(selector: string) => editor()!.shadowRoot!.querySelector<E>(selector)!;
  const s = {
    app, settled, editor, active, inEditor,
    panel: () => root.querySelector('layers-panel') as HTMLElement & { updateComplete: Promise<boolean> },
    icon: () => root.querySelector('layers-panel')!.shadowRoot!.querySelector<HTMLButtonElement>('.active .adjust-btn'),
    settings: () => (active() as AdjustmentLayer).adjustment.settings as any,
    types: () => app.canvas.getHistory().map((e: { type: string }) => e.type),
    async choose(id: string) { app._buildContextValue().setActiveLayer(id); await settled(); },
    async click(el: Element, detail = 1) {
      el.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, cancelable: true, detail }));
      await settled();
    },
    /** Types into a number field, or moves a slider, and lets go of it. */
    async set(field: HTMLInputElement, value: string, done = true) {
      field.value = value;
      if (field.type === 'range') field.dispatchEvent(new Event('input', { bubbles: true }));
      if (done) field.dispatchEvent(new Event('change', { bubbles: true }));
      await settled();
    },
    field: (name: string) => [...editor()!.shadowRoot!.querySelectorAll<HTMLInputElement>(`input[aria-label="${name}"]`)],
    /** What has the keyboard's focus, however deep. */
    focused() {
      let el = document.activeElement;
      while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
      return el as HTMLElement | null;
    },
    async key(key: string, more: KeyboardEventInit = {}) {
      const used = !s.focused()!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, composed: true, cancelable: true, ...more }));
      await settled();
      return used;
    },
  };
  return s;
}
type Mounted = Awaited<ReturnType<typeof mounted>>;

describe('the editor of adjustments', () => {
  it('opens with one that is added, beside the canvas, whose chip keeps clear of it', async () => {
    const s = await mounted();
    expect(s.editor()).toBeNull();
    s.app._addAdjustment('levels');
    await s.settled();
    expect(s.inEditor('.name').textContent).toBe('Levels');
    expect(s.editor()!.sheet).toBe(false);
    expect(s.app.canvas.style.getPropertyValue('--covered')).toBe('280px');
    expect(s.icon()!.getAttribute('aria-expanded')).toBe('true');
    await s.choose(s.app._state.layers[0].id);
    expect(s.editor()).toBeNull();
    expect(s.app.canvas.style.getPropertyValue('--covered')).toBe('0px');
  });

  it('goes with another kind of layer and comes back, but stays closed once closed', async () => {
    const s = await mounted(['levels']), [paper, levels] = s.app._state.layers.map((l: Layer) => l.id);
    await s.choose(paper);
    await s.choose(levels);
    expect(s.editor()).not.toBeNull();
    await s.click(s.inEditor('[aria-label="Close"]'));
    expect(s.editor()).toBeNull();
    await s.choose(paper);
    await s.choose(levels);
    expect(s.editor()).toBeNull();
    expect(s.icon()!.getAttribute('aria-expanded')).toBe('false');
    await s.click(s.icon()!);
    expect(s.editor()).not.toBeNull();
    await s.click(s.icon()!);
    expect(s.editor()).toBeNull();
    // Adding one opens it too.
    s.app._addAdjustment('curves');
    await s.settled();
    expect(s.inEditor('.name').textContent).toBe('Curves');
  });

  it('takes the focus where it was opened by key, and gives it back to the icon', async () => {
    const s = await mounted(['color-balance']);
    expect(s.focused()?.closest('adjustment-editor')).toBeFalsy();
    await s.click(s.inEditor('[aria-label="Close"]'));
    s.icon()!.focus();
    await s.click(s.icon()!, 0);
    expect(s.focused()!.textContent!.trim()).toBe('Shadows');
    expect(await s.key('Escape')).toBe(true);
    expect(s.editor()).toBeNull();
    expect(s.focused()).toBe(s.icon());
  });

  it('gives the focus to the drawing where it was opened otherwise, or goes by itself', async () => {
    const s = await mounted(['levels']);
    s.inEditor<HTMLButtonElement>('[aria-label="Close"]').focus();
    await s.key('Escape');
    expect(document.activeElement).toBe(s.app);
    expect(s.app.shadowRoot.activeElement).toBeNull();
    await s.click(s.icon()!);
    s.field('Input black')[0].focus();
    s.app.canvas.undo();
    await s.settled();
    expect(s.editor()).toBeNull();
    expect(document.activeElement).toBe(s.app);
  });

  it('isn\'t there in Child Mode, in a tab that only shows the project, or for a kind not known here', async () => {
    const s = await mounted(['levels']), { layers } = s.app._state;
    s.app._state = { ...s.app._state, childMode: true };
    await s.settled();
    expect(s.editor()).toBeNull();
    s.app._state = { ...s.app._state, childMode: false };
    s.app._readOnly = true;
    await s.settled();
    expect(s.editor()).toBeNull();
    s.app._readOnly = false;
    await s.settled();
    expect(s.editor()).not.toBeNull();
    s.app._state = { ...s.app._state, layers: [layers[0], makeAdjustment(layers[1].id, { type: 'mist', settings: {} }, { name: 'Mist' })] };
    await s.settled();
    expect(s.editor()).toBeNull();
    const row = s.panel().shadowRoot!.querySelector('.layer-row.active')!;
    expect(row.querySelector('.adjust-btn')).toBeNull();
    expect(row.querySelector('.layer-note')!.textContent).toBe('Unknown adjustment');
    s.app._state = { ...s.app._state, layers: [layers[0], makeAdjustment(layers[1].id, { type: 'psd:blwh', settings: { block: 'AAE=' } }, { name: 'Grey' })] };
    await s.settled();
    const note = s.panel().shadowRoot!.querySelector<HTMLElement>('.layer-row.active .layer-note')!;
    expect([note.textContent, note.title]).toEqual(['Black and white, from Photoshop', 'Ketchup has no such adjustment. It is kept, but changes nothing here.']);
  });
});

describe('on a phone', () => {
  /** A finger put down at 20, 20 and lifted there. */
  const touch = async (s: Mounted, x: number, y: number) => {
    const canvas = s.app.canvas.mainCanvas as HTMLCanvasElement;
    canvas.dispatchEvent(at('pointerdown', 20, 20, { pointerType: 'touch' }));
    canvas.dispatchEvent(at('pointermove', x, y, { pointerType: 'touch' }));
    canvas.dispatchEvent(at('pointerup', x, y, { pointerType: 'touch' }));
    canvas.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, clientX: x, clientY: y }));
    await s.settled();
  };

  it('is a sheet in place of the list, to which it leads back', async () => {
    const s = await mounted([], { mobile: true });
    s.app._buildContextValue().toggleLayersPanel();
    s.app._addAdjustment('levels');
    await s.settled();
    expect(s.editor()!.sheet).toBe(true);
    expect(s.app._state.layersPanelOpen).toBe(false);
    expect(s.app.canvas.style.getPropertyValue('--covered')).toBe('0px');
    await s.click(s.inEditor('.back'));
    expect([s.editor(), s.app._state.layersPanelOpen]).toEqual([null, true]);
    // Choosing it in the list has it back, and choosing another layer keeps the list.
    const [paper, levels] = s.app._state.layers.map((l: Layer) => l.id), name = (id: string) => s.panel().shadowRoot!.querySelector(`[data-layer-id="${id}"] .layer-name`)!;
    await s.click(name(paper));
    expect([s.editor(), s.app._state.layersPanelOpen]).toEqual([null, true]);
    await s.click(name(levels));
    expect(s.editor()!.sheet).toBe(true);
    expect(s.app._state.layersPanelOpen).toBe(false);
  });

  it('is closed by a tap on the drawing, which paints nothing, and not by a drag, which does', async () => {
    const s = await mounted(['levels'], { mobile: true }), before = s.types();
    s.app._state = { ...s.app._state, activeTool: 'rectangle', useFill: true };
    await s.settled();
    await touch(s, 45, 35);
    expect(s.editor()).not.toBeNull();
    expect(s.types()).toEqual([...before, 'patch']);
    expect((s.active() as AdjustmentLayer).mask!.mask.at(30, 22)).toBeLessThan(255);
    s.app._state = { ...s.app._state, activeTool: 'fill', maskColor: '#808080' };
    await s.settled();
    await touch(s, 21, 21);
    expect(s.editor()).toBeNull();
    expect(s.types()).toEqual([...before, 'patch']);
    // Then a tap is a tap again.
    await touch(s, 21, 21);
    await vi.waitFor(() => expect(s.types()).toEqual([...before, 'patch', 'patch']));
  });

  it('makes room for what waits to be applied: a crop, and what floats', async () => {
    const s = await mounted(['levels'], { mobile: true }), ctx = () => s.app._buildContextValue(), id = s.active().id;
    ctx().setTool('crop');
    await s.settled();
    await touch(s, 45, 35);
    expect([!!s.editor(), s.app.canvas._cropActionsVisible]).toEqual([false, true]);
    // It can be opened again beside it, and one that is called off leaves it open.
    ctx().editAdjustment(id);
    s.app.canvas.cancelCrop();
    await s.settled();
    expect(s.editor()!.sheet).toBe(true);
    ctx().setTool('select');
    await s.settled();
    s.app.canvas.setSelection(Mask.rect(60, 40, { x: 5, y: 5, w: 30, h: 20 }));
    s.app.canvas._liftSelection();
    await s.settled();
    expect([!!s.editor(), s.app.canvas.isTransformActive()]).toEqual([false, true]);
  });

  it('is out of the way of a crop\u2019s handles for as long as that is set up, and says so to whoever asks for it', async () => {
    const s = await mounted(['levels']), { canvas } = s.app, id = s.active().id;
    s.app._buildContextValue().setTool('crop');
    await s.settled();
    expect(!!s.editor()).toBe(true);
    canvas._cropRect = { x: 1, y: 1, w: 20, h: 10 };
    await s.settled();
    expect([s.editor(), canvas.style.getPropertyValue('--covered')]).toEqual([null, '0px']);
    s.app._buildContextValue().editAdjustment(id);
    await s.settled();
    expect([s.editor(), s.app._notice]).toEqual([null, 'The settings show again once the crop is applied or cancelled.']);
    canvas.cancelCrop();
    await s.settled();
    expect(!!s.editor()).toBe(true);
  });

  it('leaves the chip the whole side of the view where that is below it', async () => {
    const s = await mounted(['levels']), { canvas } = s.app, chip = document.createElement('div');
    // In a view of 200 × 150: as wide as it may be, and higher where that isn't much.
    const narrow = () => chip.style.maxWidth === '';
    Object.defineProperties(chip, { offsetWidth: { get: () => (narrow() ? 176 - canvas.covered : 176) }, offsetHeight: { get: () => (narrow() ? 60 : 30) } });
    const find = canvas.shadowRoot.querySelector.bind(canvas.shadowRoot);
    vi.spyOn(canvas.shadowRoot, 'querySelector').mockImplementation(((what: string) => (what === '.selection-chip' ? chip : find(what))) as any);
    let end = 100;
    canvas.coveredTo = () => end;
    canvas.covered = 80;
    expect(canvas._placeChip()).toEqual({ x: 12, y: 108, w: 176, h: 30 });
    end = 110;
    expect(canvas._placeChip()).toEqual({ x: 12, y: 78, w: 96, h: 60 });
    canvas.covered = 0;
    expect([canvas._placeChip(), chip.style.maxWidth]).toEqual([{ x: 12, y: 78, w: 176, h: 60 }, '']);
  });

  it('is the box where the window is low, and stays open beside what is painted', async () => {
    const s = await mounted(['levels'], { mobile: true, low: true }), before = s.types();
    s.app._state = { ...s.app._state, activeTool: 'fill' };
    await s.settled();
    expect(s.editor()!.sheet).toBe(false);
    expect(s.app.canvas.style.getPropertyValue('--covered')).toBe('280px');
    await touch(s, 21, 21);
    await vi.waitFor(() => expect(s.types()).toEqual([...before, 'patch']));
    expect(s.editor()).not.toBeNull();
  });

  it('starts closed, and doesn\'t come back by itself', async () => {
    const s = await mounted(['levels'], { mobile: true }), [paper, levels] = s.app._state.layers.map((l: Layer) => l.id);
    await s.choose(paper);
    await s.choose(levels);
    expect(s.editor()).toBeNull();
    // A window made wide again has it as it was there.
    s.app._updateMobileLayout(1280);
    await s.settled();
    expect(s.editor()).not.toBeNull();
  });
});

describe('the fields', () => {
  it('take a number in place of the one that is there after a press, and a caret after the next', async () => {
    const s = await mounted(['brightness-contrast']), [, number] = s.field('Brightness'), select = vi.spyOn(number, 'select');
    const press = async () => {
      number.dispatchEvent(at('pointerdown', 0, 0));
      number.focus();
      await s.click(number);
    };
    await press();
    expect(select).toHaveBeenCalledTimes(1);
    await press();
    expect(select).toHaveBeenCalledTimes(1);
    // Enter is the end of it, and the shortcuts are heard again.
    await s.key('Enter');
    expect(s.focused()).toBe(s.app);
    await press();
    expect(select).toHaveBeenCalledTimes(2);
  });

  it('make one step of a slider that is held, and of each number typed', async () => {
    const s = await mounted(['brightness-contrast']), [slider, number] = s.field('Brightness');
    for (const value of ['10', '25', '40']) await s.set(slider, value, false);
    expect([s.settings().brightness, number.value]).toEqual([40, '40']);
    expect(s.types()).toEqual(['stack']);
    await s.set(slider, '40');
    expect(s.types()).toEqual(['stack', 'props']);
    await s.set(number, '-250');
    expect([s.settings().brightness, number.value, slider.value]).toEqual([-100, '-100', '-100']);
    expect(s.types()).toHaveLength(3);
    // More than there is room for once more, or nothing at all: the field says what holds.
    for (const typed of ['-300', '']) {
      await s.set(number, typed);
      expect(number.value).toBe('-100');
    }
    expect(s.types()).toHaveLength(3);
  });

  it('make one step of an arrow key, however long it is held', async () => {
    const s = await mounted(['brightness-contrast']);
    const key = (field: HTMLInputElement, type: string, more: KeyboardEventInit = {}) => field.dispatchEvent(new KeyboardEvent(type, { key: 'ArrowRight', bubbles: true, composed: true, ...more }));
    for (const field of s.field('Brightness')) {
      const { brightness } = s.settings(), steps = s.types().length;
      // As in a browser, where each repeat brings both events.
      for (let i = 1; i <= 40; i++) {
        key(field, 'keydown', { repeat: i > 1 });
        await s.set(field, String(brightness + i));
      }
      expect([s.settings().brightness, s.types().length]).toEqual([brightness + 40, steps]);
      key(field, 'keyup');
      expect(s.types()).toHaveLength(steps + 1);
      // Nor is one that changes nothing a step.
      key(field, 'keydown');
      key(field, 'keyup');
      expect(s.types()).toHaveLength(steps + 1);
    }
    // Leaving the field ends it too, as where the window loses the keyboard.
    const [slider] = s.field('Contrast');
    key(slider, 'keydown');
    await s.set(slider, '1');
    expect([s.app.canvas.openStep === null, s.types().length]).toEqual([false, 3]);
    slider.dispatchEvent(new FocusEvent('blur'));
    expect([s.app.canvas.openStep === null, s.types().length]).toEqual([true, 4]);
    for (const brightness of [80, 40, 0]) {
      s.app.canvas.undo();
      await s.settled();
      if (brightness !== 80) expect(s.settings()).toEqual({ brightness, contrast: 0 });
    }
  });

  it('are taken back by Reset, as one step, which is off with nothing set', async () => {
    const s = await mounted(['brightness-contrast']), reset = s.inEditor('[aria-label="Reset"]');
    expect(reset.getAttribute('aria-disabled')).toBe('true');
    await s.click(reset);
    expect(s.types()).toEqual(['stack']);
    await s.set(s.field('Contrast')[1], '30');
    await s.click(reset);
    expect(s.settings()).toEqual({ brightness: 0, contrast: 0 });
    expect(s.types()).toEqual(['stack', 'props', 'props']);
    expect(reset.getAttribute('aria-disabled')).toBe('true');
  });

  it('keep the values of each tone of the colour balance as another is shown', async () => {
    const s = await mounted(['color-balance']), tab = (name: string) => [...s.editor()!.shadowRoot!.querySelectorAll('button')].find(b => b.textContent!.trim() === name)!;
    expect(tab('Midtones').getAttribute('aria-pressed')).toBe('true');
    const red = () => s.field('Cyan to red')[1];
    await s.set(red(), '30');
    await s.click(tab('Shadows'));
    expect(red().value).toBe('0');
    await s.set(red(), '-20');
    await s.click(tab('Highlights'));
    await s.set(s.field('Yellow to blue')[1], '5');
    await s.click(tab('Midtones'));
    expect(red().value).toBe('30');
    await s.click(tab('Shadows'));
    expect(red().value).toBe('-20');
    expect(s.settings()).toEqual({ shadows: [-20, 0, 0], midtones: [30, 0, 0], highlights: [0, 0, 5], keepBrightness: true });
    expect(tab('Shadows').getAttribute('aria-label')).toBe('Shadows, changed');
    await s.set(red(), '0');
    expect(tab('Shadows').getAttribute('aria-label')).toBe('Shadows');
  });

  it('of Colorize are its own, and those without it stay for when it is off', async () => {
    const s = await mounted(['hue-saturation']);
    await s.set(s.field('Hue')[1], '90');
    const box = s.inEditor<HTMLInputElement>('input[type="checkbox"]');
    box.click();
    await s.settled();
    expect([s.field('Hue')[1].value, s.field('Saturation')[1].value, s.field('Saturation')[0].min]).toEqual(['0', '25', '0']);
    await s.set(s.field('Hue')[1], '-40');
    box.click();
    await s.settled();
    expect(s.field('Hue')[1].value).toBe('90');
    expect(s.settings()).toMatchObject({ hue: 90, colorize: false, tint: { hue: -40, saturation: 25 } });
  });

  it('of hue and saturation keep the order that a drawing was made with, until they are reset', async () => {
    const s = await mounted(['hue-saturation']), reset = () => s.inEditor<HTMLButtonElement>('[aria-label="Reset"]');
    expect(s.settings()).toMatchObject({ lightnessFirst: true });
    // As one was stored before there was an order, and hasn't been touched.
    const { lightnessFirst: _new, ...old } = s.settings(), { layers } = s.app._state;
    s.app._state = { ...s.app._state, layers: [layers[0], { ...layers[1], adjustment: { type: 'hue-saturation', settings: old } }] };
    await s.settled();
    expect(reset().getAttribute('aria-disabled')).toBe('true');
    await s.set(s.field('Lightness')[1], '30');
    await s.set(s.field('Saturation')[1], '40');
    expect(s.settings()).toMatchObject({ saturation: 40, lightness: 30, lightnessFirst: false });
    // Through nothing, too.
    await s.set(s.field('Lightness')[1], '0');
    await s.set(s.field('Lightness')[1], '10');
    expect(s.settings()).toMatchObject({ saturation: 40, lightness: 10, lightnessFirst: false });
    await s.click(reset());
    expect(s.settings()).toMatchObject({ saturation: 0, lightness: 0, lightnessFirst: true });
    await s.set(s.field('Lightness')[1], '10');
    expect(s.settings()).toMatchObject({ lightness: 10, lightnessFirst: true });
    s.app.canvas.undo();
    s.app.canvas.undo();
    await s.settled();
    expect(s.settings()).toMatchObject({ saturation: 40, lightness: 10, lightnessFirst: false });
  });

  it('of the levels hold black below white, for each colour by itself', async () => {
    const s = await mounted(['levels']);
    await s.set(s.field('Input white')[0], '100');
    await s.set(s.field('Input black')[0], '200');
    expect(s.settings().rgb).toMatchObject({ black: 99, white: 100 });
    await s.click([...s.editor()!.shadowRoot!.querySelectorAll('button')].find(b => b.textContent!.trim() === 'G')!);
    expect(s.field('Input black')[0].value).toBe('0');
    await s.set(s.field('Midtones')[0], '1.7');
    await s.set(s.field('Output black')[0], '20');
    expect(s.settings().green).toEqual({ black: 0, gamma: 1.7, white: 255, outBlack: 20, outWhite: 255 });
    expect(s.field('Midtones')[0].value).toBe('1.70');
  });

  it('of the levels are also dragged below the histogram', async () => {
    const s = await mounted(['levels']), strip = s.inEditor('.levels');
    vi.spyOn(strip, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 255, 100));
    const drag = async (from: number, ...to: number[]) => {
      strip.dispatchEvent(at('pointerdown', from, 90));
      for (const x of to) strip.dispatchEvent(at('pointermove', x, 90));
      expect(s.app.canvas.openStep).not.toBeNull();
      strip.dispatchEvent(at('pointerup', to.at(-1)!, 90));
      await s.settled();
    };
    await drag(3, 20, 43);
    expect(s.settings().rgb.black).toBe(40);
    await drag(255, 200, 240);
    expect(s.settings().rgb.white).toBe(240);
    // The grey that becomes the middle one, a quarter of the way.
    await drag(140, 100, 90);
    expect(s.settings().rgb.gamma).toBeCloseTo(2, 1);
    // Not past the other.
    await drag(240, 20);
    expect(s.settings().rgb).toMatchObject({ black: 40, white: 41 });
    expect(s.types()).toEqual(['stack', 'props', 'props', 'props', 'props']);
    // Called off, it is as it was.
    strip.dispatchEvent(at('pointerdown', 41, 90));
    strip.dispatchEvent(at('pointermove', 200, 90));
    expect(s.settings().rgb.white).toBe(200);
    strip.dispatchEvent(at('pointercancel', 200, 90));
    expect(s.settings().rgb.white).toBe(41);
    expect(s.types()).toHaveLength(5);
  });

  it('of Posterise run over what looks different, and take any number of levels', async () => {
    const s = await mounted(['posterize']), [slider, number] = s.field('Levels');
    expect([s.settings(), slider.value, slider.max, slider.getAttribute('aria-valuetext')]).toEqual([{ levels: 4 }, '2', '20', '4']);
    await s.set(slider, '20');
    expect([s.settings(), number.value]).toEqual([{ levels: 255 }, '255']);
    await s.set(slider, '13');
    expect(s.settings()).toEqual({ levels: 24 });
    // One in between: the slider stands before it, and goes on to the next.
    await s.set(number, '27');
    expect([s.settings(), slider.value, slider.getAttribute('aria-valuetext')]).toEqual([{ levels: 27 }, '13', '27']);
    await s.set(number, '900');
    expect([s.settings(), number.value]).toEqual([{ levels: 255 }, '255']);
  });

  it('of a threshold are a mark below the histogram of brightness, and its number', async () => {
    const s = await mounted(['threshold']), strip = s.inEditor('.levels'), [number] = s.field('White from');
    expect([number.value, strip.querySelectorAll('.mark').length]).toEqual(['128', 1]);
    vi.spyOn(strip, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 255, 100));
    // Not from anywhere.
    strip.dispatchEvent(at('pointerdown', 60, 50));
    expect(s.settings()).toEqual({ level: 128 });
    strip.dispatchEvent(at('pointerdown', 130, 50));
    strip.dispatchEvent(at('pointermove', 72, 50));
    expect(s.settings()).toEqual({ level: 70 });
    strip.dispatchEvent(at('pointermove', -40, 50));
    strip.dispatchEvent(at('pointerup', -40, 50));
    await s.settled();
    expect([s.settings(), number.value, s.types()]).toEqual([{ level: 1 }, '1', ['stack', 'props']]);
    await s.set(number, '200');
    expect([s.settings(), s.types().length]).toEqual([{ level: 200 }, 3]);
  });

  it('of noise are how much, and whether in colour', async () => {
    const s = await mounted(['noise']);
    expect(s.settings()).toEqual({ amount: 12, colour: false });
    await s.set(s.field('Amount')[0], '40');
    s.inEditor<HTMLInputElement>('.check input').click();
    await s.settled();
    expect([s.settings(), s.types()]).toEqual([{ amount: 40, colour: true }, ['stack', 'props', 'props']]);
    await s.click(s.inEditor('[aria-label="Reset"]'));
    expect(s.settings()).toEqual({ amount: 12, colour: false });
  });

  it('of a Blur are its radius, finely where it is small, and whether the outline stays', async () => {
    const s = await mounted(['blur']), [slider, number] = s.field('Radius');
    expect([s.settings(), slider.getAttribute('aria-valuetext'), number.value, number.step]).toEqual([{ radius: 6, keepOutline: false }, '6', '6.0', '0.1']);
    // From end to end, each stop a radius that can be typed too.
    const stops: number[] = [];
    for (let i = +slider.min; i <= +slider.max; i++) {
      await s.set(slider, String(i));
      stops.push(s.settings().radius);
    }
    expect([stops[0], stops[1], stops.at(-1)]).toEqual([0.3, 0.4, 100]);
    expect(stops.every((stop, i) => Math.round(stop * 10) / 10 === stop && (!i || stop > stops[i - 1]))).toBe(true);
    expect(stops.length).toBeGreaterThan(80);
    await s.set(number, '2.75');
    expect([s.settings().radius, number.value]).toEqual([2.8, '2.8']);
    await s.set(number, '0');
    expect([s.settings().radius, slider.value]).toEqual([0.3, '0']);
    s.inEditor<HTMLInputElement>('.check input').click();
    await s.settled();
    expect([s.inEditor('.check').textContent, s.settings()]).toEqual(['Keep the outline', { radius: 0.3, keepOutline: true }]);
    await s.click(s.inEditor('[aria-label="Reset"]'));
    expect(s.settings()).toEqual({ radius: 6, keepOutline: false });
  });

  it('of Sharpen and Pixelate are how much and how far, and how large, in whole pixels', async () => {
    const s = await mounted(['sharpen', 'pixelate']), [size, typed] = s.field('Size');
    expect(s.settings()).toEqual({ size: 12, keepOutline: false });
    await s.set(size, size.max);
    expect([s.settings().size, typed.value]).toEqual([256, '256']);
    await s.set(typed, '7.6');
    expect([s.settings().size, typed.value, size.getAttribute('aria-valuetext')]).toEqual([8, '8', '8']);
    s.inEditor<HTMLInputElement>('.check input').click();
    await s.settled();
    expect(s.settings()).toEqual({ size: 8, keepOutline: true });
    await s.choose(s.app._state.layers.find((l: Layer) => l.kind === 'adjustment' && l.adjustment.type === 'sharpen').id);
    expect(s.settings()).toEqual({ amount: 100, radius: 1.5 });
    await s.set(s.field('Amount')[1], '900');
    await s.set(s.field('Radius')[0], s.field('Radius')[0].max);
    expect([s.settings(), s.inEditor('.check')]).toEqual([{ amount: 300, radius: 5 }, null]);
  });

  describe('of a gradient map', () => {
    const strip = (s: Mounted) => s.inEditor<GradientStops>('gradient-stops');
    const button = (s: Mounted, label: string) => [...s.editor()!.shadowRoot!.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent!.trim()) === label)!;
    const colours = (s: Mounted) => s.settings().stops.map((stop: GradientStop) => `${stop.colour} ${stop.at}`);
    /** What the strip gives, as while something is dragged on it. */
    const change = async (s: Mounted, detail: StopsChangeEvent['detail']) => {
      strip(s).dispatchEvent(new CustomEvent('stops-change', { detail }));
      await s.settled();
    };

    it('are its stops, which are added, moved and taken away, each a step', async () => {
      const s = await mounted(['gradient-map']);
      expect(colours(s)).toEqual(['#000000 0', '#ffffff 1']);
      expect(button(s, 'Remove this stop').getAttribute('aria-disabled')).toBe('true');
      await s.click(button(s, 'Remove this stop'));
      expect(s.inEditor('[role=alert]').textContent).toBe('It takes two stops.');
      await s.click(button(s, 'Add a stop'));
      expect([colours(s), strip(s).chosen, s.editor()!.shadowRoot!.querySelector('[role=alert]')]).toEqual([['#000000 0', '#808080 0.5', '#ffffff 1'], 1, null]);
      await s.set(s.field('Position of the stop, in percent')[0], '30');
      expect(colours(s)).toEqual(['#000000 0', '#808080 0.3', '#ffffff 1']);
      await s.set(s.field('Position of the stop, in percent')[0], '100');
      expect([colours(s), s.types()]).toEqual([['#000000 0', '#808080 1', '#ffffff 1'], ['stack', 'props', 'props', 'props']]);
      await s.click(button(s, 'Remove this stop'));
      expect(colours(s)).toEqual(['#000000 0', '#ffffff 1']);
      await change(s, { stops: [{ at: 0, colour: '#000000', alpha: 1 }, { at: 0.7, colour: '#ffffff', alpha: 1 }], stop: 1, done: false });
      expect([s.settings().stops[1].at, s.types().length]).toEqual([0.7, 5]);
      await change(s, { stops: [{ at: 0, colour: '#000000', alpha: 1 }, { at: 0.8, colour: '#ffffff', alpha: 1 }], stop: 1, done: true });
      expect([s.settings().stops[1].at, s.types().length]).toEqual([0.8, 6]);
    });

    it('lie on the strip as they do from dark to bright, turned round too', async () => {
      const s = await mounted(['gradient-map']);
      s.inEditor<HTMLInputElement>('.check input').click();
      await s.settled();
      expect([s.settings().reverse, strip(s).stops.map(({ colour }) => colour), strip(s).chosen]).toEqual([true, ['#ffffff', '#000000'], 1]);
      await change(s, { stops: [{ at: 0.2, colour: '#ffffff', alpha: 1 }, { at: 1, colour: '#000000', alpha: 1 }], stop: 0, done: true });
      expect([colours(s), strip(s).chosen, strip(s).stops[0].at]).toEqual([['#000000 0', '#ffffff 0.8'], 0, 0.2]);
    });

    it('have the picker in their place for a stop\u2019s colour, which is one step for each thing held', async () => {
      const s = await mounted(['gradient-map']), stroke = s.app._state.strokeColor;
      await s.click(button(s, 'Colour of the stop, #000000'));
      const picker = s.inEditor<ColorPicker>('color-picker'), give = async (colour: string, done: boolean) => {
        picker.dispatchEvent(new CustomEvent('colour-change', { detail: { colour, done } }));
        await s.settled();
      };
      expect([picker.of, picker.given, picker.small, s.editor()!.shadowRoot!.querySelector('gradient-stops')]).toEqual(['map', '#000000', true, null]);
      expect(s.focused()!.textContent).toBe('Back');
      await give('#102030', false);
      await give('#405060', false);
      expect([picker.given, s.types()]).toEqual(['#405060', ['stack']]);
      await give('#405060', true);
      expect([colours(s)[0], s.types(), s.app._state.strokeColor]).toEqual(['#405060 0', ['stack', 'props'], stroke]);
      // Escape goes back first, then closes.
      expect(await s.key('Escape')).toBe(true);
      expect(s.focused()!.getAttribute('aria-label')).toBe('Colour of the stop, #405060');
      await s.key('Escape');
      expect(s.editor()).toBeNull();
    });

    it('take a colour from the drawing, for which the box makes room, or none where that is called off', async () => {
      const s = await mounted(['gradient-map']), pick = async () => {
        s.inEditor('color-picker').dispatchEvent(new CustomEvent('pick-from-drawing'));
        await s.settled();
      };
      await s.click(button(s, 'Colour of the stop, #000000'));
      await pick();
      expect([s.app.canvas.isPicking, s.editor()!.hasAttribute('picking')]).toEqual([true, true]);
      s.app.canvas.callOffPick();
      await s.settled();
      expect([s.editor()!.hasAttribute('picking'), colours(s)[0]]).toEqual([false, '#000000 0']);
      await pick();
      vi.spyOn(s.app.canvas as any, '_sampleColor').mockReturnValue('#336699');
      s.app.canvas._pick._take({ pixel: { x: 3, y: 3 } });
      await s.settled();
      expect([s.editor()!.hasAttribute('picking'), colours(s)[0], s.types()]).toEqual([false, '#336699 0', ['stack', 'props']]);
      expect(s.app.canvas._selectionTool.message).toBe('Stop: #336699');
    });
  });

  it('of a filter say what it works on and change that, and work it in for good', async () => {
    const s = await mounted(), layers = () => s.app._state.layers.map((l: Layer) => `${l.clipped ? '+' : ''}${l.name}`).join(' ');
    const button = (label: string) => [...s.editor()!.shadowRoot!.querySelectorAll('button')].find(b => b.textContent!.trim() === label)!;
    const look = () => ['This layer', 'All below', 'Apply to layer'].map(label => button(label)).map(b => b.getAttribute('aria-pressed') ?? b.getAttribute('aria-disabled')).join(' ');
    const says = () => s.inEditor('.scope span').textContent;
    s.app._buildContextValue().addLayer('Figure');
    await s.settled();
    s.app._addAdjustment('noise');
    await s.settled();
    expect([layers(), look(), says()]).toEqual(['Layer 1 Figure +Noise', 'true false false', 'Works on \u201cFigure\u201d']);
    await s.click(button('This layer'));
    expect(s.types()).toEqual(['add-layer', 'stack']);
    await s.click(button('All below'));
    expect([layers(), look(), says()]).toEqual(['Layer 1 Figure Noise', 'false true true', 'Works on everything below']);
    // What can't be used says why.
    await s.click(button('Apply to layer'));
    expect([s.inEditor('[role=alert]').textContent, s.types().length]).toEqual(['It works on several layers. Choose \u201cThis layer\u201d first, or merge them', 3]);
    await s.click(button('This layer'));
    expect([layers(), s.editor()!.shadowRoot!.querySelector('[role=alert]')]).toEqual(['Layer 1 Figure +Noise', null]);
    await s.click(button('Apply to layer'));
    expect([layers(), s.active().name, s.editor()]).toEqual(['Layer 1 Figure', 'Figure', null]);
    // An adjustment has none of that.
    s.app._addAdjustment('levels');
    await s.settled();
    expect(button('This layer')).toBeUndefined();
  });

  it('show another adjustment from the start, and not what was held of the last', async () => {
    const s = await mounted(['levels', 'levels']), [, first, second] = s.app._state.layers.map((l: Layer) => l.id);
    await s.click([...s.editor()!.shadowRoot!.querySelectorAll('button')].find(b => b.textContent!.trim() === 'B')!);
    const field = s.field('Input black')[0];
    await s.choose(first);
    expect(s.inEditor('.on').textContent!.trim()).toBe('RGB');
    expect(field.isConnected).toBe(false);
    expect(s.app._state.layers.find((l: Layer) => l.id === second).adjustment.settings).toEqual(s.settings());
  });

  it('has the drawing shown without the layer while Compare is held, by pointer or key', async () => {
    const s = await mounted(['invert']), button = s.inEditor('[aria-label^="Compare"]'), comparing = () => s.app.canvas.isComparing;
    button.dispatchEvent(at('pointerdown', 5, 5));
    expect(comparing()).toBe(true);
    button.dispatchEvent(new Event('lostpointercapture'));
    expect(comparing()).toBe(false);
    button.focus();
    expect(await s.key(' ')).toBe(true);
    expect(comparing()).toBe(true);
    button.dispatchEvent(new KeyboardEvent('keyup', { key: ' ' }));
    expect(comparing()).toBe(false);
    // Let go of while Cmd is down, of which a Mac doesn't tell.
    await s.key(' ');
    button.dispatchEvent(new KeyboardEvent('keyup', { key: 'Meta' }));
    expect(comparing()).toBe(false);
    await s.key('Enter');
    expect(comparing()).toBe(true);
    await s.key('Escape');
    expect([s.editor(), comparing()]).toEqual([null, false]);
    expect(s.types()).toEqual(['stack']);
  });

  it('has the histogram once it opens, and again a while after a change below', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const s = await mounted(['levels']), histogram = () => s.inEditor<SVGPathElement>('.histogram')?.getAttribute('d');
    vi.advanceTimersByTime(1);
    await s.settled();
    const first = histogram();
    expect(first).toMatch(/^M0 100/);
    const read = vi.spyOn(s.app.canvas, 'histogramBelow');
    // (As with anything that is drawn there and is no step yet.)
    const [paper] = s.app._state.layers;
    paper.canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(60 * 40 * 4).fill(90), 60, 40), 0, 0);
    s.app.canvas._layerRevisions.set(paper.id, 7);
    for (let i = 0; i < 3; i++) s.app.canvas.composite();
    vi.advanceTimersByTime(249);
    expect(read).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    await s.settled();
    expect(read).toHaveBeenCalledTimes(1);
    expect(histogram()).not.toBe(first);
    // Panning changes nothing.
    s.app.canvas._composite(false);
    vi.advanceTimersByTime(1000);
    expect(read).toHaveBeenCalledTimes(1);
  });
});

describe('the curve', () => {
  async function curve() {
    const s = await mounted(['curves']), el = s.inEditor<CurveEditor>('curve-editor');
    const settled = async () => { for (let i = 0; i < 3; i++) { await s.settled(); await el.updateComplete; } };
    const root = el.shadowRoot!, graph = root.querySelector<HTMLElement>('.graph')!;
    const send = async (type: string, x: number, y: number, more?: PointerEventInit) => { graph.dispatchEvent(at(type, x, 255 - y, more)); await settled(); };
    await settled();
    return {
      ...s, root, send, settled,
      points: () => s.settings().rgb as [number, number][],
      async drag(...path: [number, number][]) {
        await send('pointerdown', ...path[0]);
        for (const p of path.slice(1)) await send('pointermove', ...p);
        await send('pointerup', ...path.at(-1)!);
      },
      buttons: () => [...root.querySelectorAll<HTMLButtonElement>('.point')],
      chosen: () => root.querySelector('.point.chosen')?.getAttribute('aria-label') ?? null,
      number: (name: string) => root.querySelector<HTMLInputElement>(`input[aria-label="${name} of the point"]`)!,
      button: (name: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="${name} point"]`)!,
      /** Presses a key and lets go of it. */
      async press(key: string, more?: KeyboardEventInit) {
        const used = await s.key(key, more);
        s.focused()?.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true, composed: true }));
        await settled();
        return used;
      },
    };
  }

  it('gets a point where it is pressed, which a drag moves, all in one step', async () => {
    const s = await curve();
    await s.send('pointerdown', 100, 150);
    expect(s.points()).toEqual([[0, 0], [100, 150], [255, 255]]);
    expect(s.types()).toEqual(['stack']);
    await s.send('pointermove', 120, 170);
    await s.send('pointermove', 130, 270);
    await s.send('pointerup', 130, 270);
    expect(s.points()).toEqual([[0, 0], [130, 255], [255, 255]]);
    expect(s.types()).toEqual(['stack', 'props']);
    expect(s.focused()).toBe(s.buttons()[1]);
    expect(s.chosen()).toBe('Point 2 of 3: from 130 to 255');
    // A press by itself on one that is there chooses it.
    await s.drag([4, 3]);
    expect(s.chosen()).toBe('Point 1 of 3: from 0 to 0');
    expect(s.types()).toHaveLength(2);
  });

  it('is taken hold of from further away with a finger', async () => {
    const s = await curve();
    await s.drag([15, 13], [25, 23]);
    expect(s.points()).toHaveLength(3);
    s.app.canvas.undo();
    await s.settled();
    await s.send('pointerdown', 15, 13, { pointerType: 'touch' });
    await s.send('pointermove', 25, 23, { pointerType: 'touch' });
    await s.send('pointerup', 25, 23, { pointerType: 'touch' });
    expect(s.points()).toEqual([[10, 10], [255, 255]]);
  });

  it('keeps a point between those beside it, and may have some at the edges', async () => {
    const s = await curve();
    await s.drag([100, 100], [100, 120]);
    await s.drag([200, 200], [200, 210]);
    await s.drag([100, 120], [240, 50]);
    expect(s.points()).toEqual([[0, 0], [199, 50], [200, 210], [255, 255]]);
    await s.drag([255, 255], [150, 240]);
    expect(s.points().at(-1)).toEqual([201, 240]);
    await s.drag([0, 0], [-10, 90]);
    expect(s.points()[0]).toEqual([0, 90]);
  });

  it('loses a point that is let go of outside, but for the last two', async () => {
    const s = await curve();
    await s.drag([100, 100], [100, 120]);
    await s.send('pointerdown', 100, 120);
    await s.send('pointermove', 100, -60);
    expect(s.points()).toEqual([[0, 0], [255, 255]]);
    // Back in, it is there again.
    await s.send('pointermove', 90, 60);
    expect(s.points()).toEqual([[0, 0], [90, 60], [255, 255]]);
    await s.send('pointermove', 400, 60);
    await s.send('pointerup', 400, 60);
    expect(s.points()).toEqual([[0, 0], [255, 255]]);
    expect(s.types()).toEqual(['stack', 'props', 'props']);
    expect(s.focused()).toBe(s.buttons()[0]);
    await s.drag([255, 255], [400, 400]);
    expect(s.points()).toHaveLength(2);
  });

  it('is as it was where a drag is called off, by the browser or with Escape', async () => {
    const s = await curve();
    await s.send('pointerdown', 100, 150);
    await s.send('pointercancel', 100, 150);
    expect(s.points()).toHaveLength(2);
    await s.send('pointerdown', 100, 150);
    await s.press('Escape');
    expect(s.points()).toHaveLength(2);
    expect(s.editor()).not.toBeNull();
    await s.send('pointermove', 120, 150);
    await s.send('pointerup', 120, 150);
    expect(s.points()).toHaveLength(2);
    expect(s.types()).toEqual(['stack']);
  });

  it('makes one step of an arrow key that is held on a point', async () => {
    const s = await curve();
    s.buttons()[0].focus();
    for (let i = 0; i < 30; i++) await s.key('ArrowUp', { repeat: i > 0 });
    expect([s.points()[0], s.types()]).toEqual([[0, 30], ['stack']]);
    s.buttons()[0].dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowUp', bubbles: true, composed: true }));
    expect(s.types()).toEqual(['stack', 'props']);
    // Its release anywhere else is none.
    s.buttons()[0].dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowUp', bubbles: true, composed: true }));
    expect(s.types()).toHaveLength(2);
  });

  it('is set by keys alone, each a step, which the app sees nothing of', async () => {
    const s = await curve(), nudge = vi.spyOn(s.app.canvas, 'nudgeSelection');
    await s.click(s.button('Add a'));
    await s.settled();
    expect(s.chosen()).toBe('Point 2 of 3: from 128 to 128');
    await s.press('ArrowUp');
    expect(await s.press('ArrowRight', { shiftKey: true })).toBe(true);
    expect(s.points()[1]).toEqual([138, 129]);
    expect(s.types()).toHaveLength(4);
    s.buttons()[0].focus();
    await s.press('ArrowDown');
    expect(s.points()[0]).toEqual([0, 0]);
    expect(s.types()).toHaveLength(4);
    s.buttons()[1].focus();
    await s.press('Delete');
    expect(s.points()).toHaveLength(2);
    expect(s.chosen()).toBe('Point 1 of 2: from 0 to 0');
    await s.press('Delete');
    expect(s.points()).toHaveLength(2);
    expect(s.root.querySelector('[role="status"]')!.textContent).toBe('A curve has two points at least');
    expect(nudge).not.toHaveBeenCalled();
    expect(await s.press('z', { ctrlKey: true })).toBe(true);
    expect(s.points()).toHaveLength(3);
  });

  it('is set by numbers, for the point that is chosen', async () => {
    const s = await curve();
    expect(s.number('Input').disabled).toBe(true);
    await s.click(s.button('Add a'));
    await s.settled();
    await s.set(s.number('Input'), '300');
    await s.set(s.number('Output'), '40');
    await s.settled();
    expect(s.points()[1]).toEqual([254, 40]);
    expect(s.number('Input').value).toBe('254');
    await s.click(s.button('Remove the'));
    expect(s.points()).toHaveLength(2);
  });

  it('has no more points than are stored', async () => {
    const s = await curve();
    for (let i = 0; i < 20; i++) { await s.click(s.button('Add a')); await s.settled(); }
    expect(s.points()).toHaveLength(16);
    const all = s.points();
    await s.drag([254, 20], [250, 30]);
    expect(s.points()).toBe(all);
    expect(s.root.querySelector('[role="status"]')!.textContent).toBe('A curve has 16 points at the most');
  });

  it('is one for each colour', async () => {
    const s = await curve();
    await s.drag([100, 150]);
    await s.click([...s.editor()!.shadowRoot!.querySelectorAll('button')].find(b => b.textContent!.trim() === 'R')!);
    await s.settled();
    expect([s.buttons().length, s.chosen()]).toEqual([2, null]);
    await s.drag([50, 90]);
    expect(s.settings()).toMatchObject({ rgb: [[0, 0], [100, 150], [255, 255]], red: [[0, 0], [50, 90], [255, 255]], green: [[0, 0], [255, 255]] });
  });
});
