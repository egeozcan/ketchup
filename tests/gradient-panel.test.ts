import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GRADIENT_KINDS } from '../src/engine/gradient.ts';
import { DEFAULT_GRADIENT, GRADIENTS, GRADIENTS_KEY, MAX_STOPS, type GradientSettings, type GradientStop } from '../src/utils/gradients.ts';
import { openColours } from './colour-panel.ts';
import { installWholeApp } from './whole-app.ts';

// What there is to set of a gradient, in the whole editor: the bar's controls,
// the panel with the stops and those to choose from, and the picker for one.

installWholeApp();

/** Where the strip stands on the page: 200 px from its first place to its last. */
const LEFT = 112, WIDE = 200, TOP = 50;

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const [x, y, w, h] = this.localName === 'gradient-stops' ? [LEFT - 12, TOP, WIDE + 24, 40] : [0, 0, 0, 0];
    return { x, y, left: x, top: y, width: w, height: h, right: x + w, bottom: y + h } as DOMRect;
  });
});

const stop = (at: number, colour: string, alpha = 1): GradientStop => ({ at, colour, alpha });
const THREE = [stop(0, '#ff0000'), stop(0.5, '#00ff00'), stop(1, 'fill', 0)];

async function open(gradient: Partial<GradientSettings> = {}, { isMobile = false, stored = false } = {}) {
  const s = await openColours({ stored }), { app } = s;
  if (isMobile) {
    app._isMobile = true;
    app._state = { ...app._state, layersPanelOpen: false };
  }
  await s.tool('gradient');
  s.context().setGradient(gradient);
  await s.drawn();
  if (isMobile) {
    s.press(s.deep('app-toolbar', 'button.active'));
    await s.drawn();
  }
  const within = (el: any, selector: string) => [...(el?.shadowRoot?.querySelectorAll(selector) ?? [])] as HTMLElement[];
  const panel = () => s.bar()?.shadowRoot.querySelector('gradient-panel') ?? null, strip = () => within(panel(), 'gradient-stops')[0];
  const named = (label: string, el: any = panel()) => within(el, 'button, input, [role=slider]')
    .find(at => (at.getAttribute('aria-label') ?? at.textContent!.trim()) === label) as HTMLInputElement;
  const thumbs = () => within(strip(), '[role=slider]');
  const press = async (el: HTMLElement) => {
    s.press(el);
    await s.drawn();
  };
  const at = async (type: string, x: number, y = TOP + 10, more: PointerEventInit = {}) => {
    strip().dispatchEvent(new PointerEvent(type, { bubbles: true, composed: true, cancelable: true, button: 0, pointerId: 1, pointerType: 'mouse', clientX: LEFT + x, clientY: y, ...more }));
    await s.drawn();
  };
  const step = async (el: HTMLElement, type: string, more: KeyboardEventInit & { key?: string } = {}) => {
    el.dispatchEvent(type.startsWith('key') ? new KeyboardEvent(type, { bubbles: true, composed: true, cancelable: true, ...more }) : new Event(type, { bubbles: true, composed: true }));
    await s.drawn();
  };
  const show = async () => {
    await press(s.bar().shadowRoot.querySelector('.gradient-trigger'));
    expect(panel()).not.toBeNull();
  };
  await show();
  return {
    ...s, show, panel, strip, named, thumbs, press, at, step, within,
    now: () => app._state.gradient as GradientSettings,
    stop: () => app._state.gradientStop as number,
    inBar: (label: string) => named(label, s.bar()),
    presets: () => within(panel(), '.preset'),
    note: () => within(panel(), '.note')[0].textContent!.trim(),
    spoken: () => within(strip(), '[role=status]')[0].textContent,
    tell: () => thumbs().map(el => `${el.getAttribute('aria-label')}: ${el.getAttribute('aria-valuetext')}${el.getAttribute('aria-current') === 'true' ? ' *' : ''}`),
  };
}

describe('the bar', () => {
  it('has the four kinds, the strip, Reverse and the opacity, and no symmetry or guides', async () => {
    const s = await open(), root = s.bar().shadowRoot, kinds = () => [...root.querySelectorAll('.gradient-kinds button')] as HTMLElement[];
    expect(kinds().map(el => [el.getAttribute('aria-label'), el.getAttribute('aria-pressed')])).toEqual([['Linear', 'true'], ['Radial', 'false'], ['Reflected', 'false'], ['Angle', 'false']]);
    for (const [i, kind] of GRADIENT_KINDS.entries()) {
      await s.press(kinds()[i]);
      expect([s.now().kind, kinds()[i].getAttribute('aria-pressed')]).toEqual([kind, 'true']);
    }
    expect(root.querySelector('.gradient-trigger').getAttribute('aria-label')).toBe('Gradient, Stroke to transparent');
    await s.press(s.inBar('Reverse'));
    expect([s.now().reverse, s.inBar('Reverse').getAttribute('aria-pressed')]).toEqual([true, 'true']);
    expect(root.querySelector('.gradient-trigger').getAttribute('aria-label')).toBe('Gradient, Transparent to stroke');
    expect([...root.querySelectorAll('[data-panel]')].map((el: any) => el.dataset.panel)).toEqual(['color', 'gradient']);
    // Both colours show only where both are used.
    const label = () => root.querySelector('[data-panel=color] .panel-trigger').getAttribute('aria-label');
    expect(label()).toBe('Colour, #000000');
    s.context().setGradient({ stops: GRADIENTS[1].stops });
    await s.drawn();
    expect(label()).toBe('Colour, stroke #000000, fill #ff0000');
  });

  it('holds the opacity while the slider is dragged, or a key of it is down', async () => {
    const s = await open(), slider = s.inBar('Opacity of the gradient');
    expect([slider.min, slider.max, slider.value]).toEqual(['1', '100', '100']);
    slider.value = '40';
    await s.step(slider, 'input');
    expect([s.now().opacity, s.app._gradientHeld]).toEqual([0.4, true]);
    await s.step(slider, 'change');
    expect(s.app._gradientHeld).toBe(false);
    await s.step(slider, 'keydown', { key: 'ArrowLeft' });
    slider.value = '39';
    await s.step(slider, 'input');
    await s.step(slider, 'change');
    expect([s.now().opacity, s.app._gradientHeld]).toEqual([0.39, true]);
    await s.step(slider, 'keyup', { key: 'ArrowLeft' });
    expect(s.app._gradientHeld).toBe(false);
    // Whatever becomes of the control, nothing is held with another tool.
    slider.value = '20';
    await s.step(slider, 'input');
    await s.tool('pencil');
    expect(s.app._gradientHeld).toBe(false);
  });

  it('has Fill and Gradient to choose between, with the arrow keys', async () => {
    const s = await open(), radios = () => [...s.bar().shadowRoot.querySelectorAll('[role=radio]')] as HTMLElement[];
    expect(radios().map(el => el.getAttribute('aria-label'))).toEqual(['Fill', 'Gradient']);
    await s.step(radios()[1], 'keydown', { key: 'ArrowLeft' });
    expect(s.app._state.activeTool).toBe('fill');
  });
});

describe('the strip with the stops', () => {
  it('names each of them, and where it is', async () => {
    const s = await open({ stops: THREE });
    expect(s.tell()).toEqual(['Stop 1 of 3, red: 0% *', 'Stop 2 of 3, green: 50%', 'Stop 3 of 3, transparent: 100%']);
    // As they come out along the line.
    s.context().setGradient({ reverse: true });
    await s.drawn();
    expect(s.tell()).toEqual(['Stop 1 of 3, transparent: 0%', 'Stop 2 of 3, green: 50%', 'Stop 3 of 3, red: 100% *']);
  });

  it('gets another by a press between them, which goes with the pointer, past others too', async () => {
    const s = await open({ stops: THREE });
    await s.at('pointerdown', 50);
    expect([s.now().stops, s.stop(), s.app._gradientHeld, s.spoken()]).toEqual([[THREE[0], stop(0.25, '#808000'), THREE[1], THREE[2]], 1, true, 'Added stop 2 of 4']);
    await s.at('pointermove', 60);
    await s.at('pointermove', 160);
    expect([s.now().stops[2], s.stop()]).toEqual([stop(0.8, '#808000'), 2]);
    await s.at('pointerup', 160);
    expect([s.app._gradientHeld, s.focused().getAttribute('aria-label')]).toEqual([false, 'Stop 3 of 4, dark yellow']);
    // And the other way round with Reverse: where the pointer is.
    s.context().setGradient({ stops: THREE, reverse: true }, 0);
    await s.drawn();
    await s.at('pointerdown', 50);
    await s.at('pointerup', 50);
    expect(s.now().stops[2].at).toBe(0.75);
  });

  it('has one that is dragged off removed, and back as the pointer is, but keeps the last two', async () => {
    const s = await open({ stops: THREE });
    await s.at('pointerdown', 100);
    expect(s.stop()).toBe(1);
    await s.at('pointermove', 102, TOP + 90);
    expect(s.now().stops).toEqual([THREE[0], THREE[2]]);
    await s.at('pointermove', 120, TOP + 20);
    expect(s.now().stops[1]).toEqual({ ...THREE[1], at: 0.6 });
    await s.at('pointermove', 120, TOP - 60);
    await s.at('pointerup', 120, TOP - 60);
    expect([s.now().stops, s.spoken()]).toEqual([[THREE[0], THREE[2]], 'Removed a stop, 2 left']);
    await s.at('pointerdown', 0);
    await s.at('pointermove', 20, TOP + 90);
    await s.at('pointerup', 20, TOP + 90);
    expect(s.now().stops).toEqual([{ ...THREE[0], at: 0.1 }, THREE[2]]);
  });

  it('is as it was where the press is called off', async () => {
    const s = await open({ stops: THREE });
    for (const x of [30, 100]) {
      await s.at('pointerdown', x);
      await s.at('pointermove', x + 40);
      expect(s.now().stops).not.toEqual(THREE);
      await s.at('pointercancel', x + 40);
      expect([s.now().stops, s.app._gradientHeld]).toEqual([THREE, false]);
    }
  });

  it('only chooses one that is pressed without going anywhere, by a finger from further off', async () => {
    const s = await open({ stops: THREE });
    await s.at('pointerdown', 104);
    await s.at('pointermove', 106);
    await s.at('pointerup', 106);
    expect([s.now().stops, s.stop()]).toEqual([THREE, 1]);
    await s.at('pointerdown', 18, TOP, { pointerType: 'touch' });
    await s.at('pointerup', 18, TOP, { pointerType: 'touch' });
    expect([s.now().stops, s.stop()]).toEqual([THREE, 0]);
    await s.at('pointerdown', 18, TOP);
    await s.at('pointerup', 18, TOP);
    expect(s.now().stops).toHaveLength(4);
  });

  it('is all there by keyboard: 1 % a step, 10 with Shift, one change for as long as a key is held', async () => {
    const s = await open({ stops: THREE }), held = () => s.app._gradientHeld;
    s.thumbs()[1].focus();
    await s.drawn();
    expect(s.stop()).toBe(1);
    const key = async (type: 'keydown' | 'keyup', name: string, more = {}) => s.step(s.focused(), type, { key: name, ...more });
    for (let i = 0; i < 3; i++) await key('keydown', 'ArrowRight', { repeat: i > 0 });
    expect([s.now().stops[1].at, held()]).toEqual([0.53, true]);
    await key('keyup', 'ArrowRight');
    expect(held()).toBe(false);
    await key('keydown', 'ArrowDown', { shiftKey: true });
    await key('keyup', 'ArrowDown');
    expect(s.now().stops[1].at).toBe(0.43);
    // Past the next, with the focus along.
    await key('keydown', 'End');
    await key('keyup', 'End');
    await key('keydown', 'Home');
    expect([s.now().stops.map(({ colour }) => colour), s.stop(), s.thumbs().indexOf(s.focused())]).toEqual([['#ff0000', '#00ff00', 'fill'], 1, 1]);
    await key('keyup', 'Home');
    // What it takes is not for the drawing.
    const clear = vi.spyOn(s.canvas, 'deleteSelection');
    await key('keydown', 'Delete');
    expect([s.now().stops.length, s.spoken()]).toEqual([2, 'Removed a stop, 2 left']);
    await key('keydown', 'Backspace');
    expect([s.now().stops.length, s.spoken()]).toEqual([2, 'It takes two stops']);
    expect(clear).not.toHaveBeenCalled();
    // Whoever leaves with a key down has let go.
    await key('keydown', 'ArrowLeft');
    expect(held()).toBe(true);
    s.inBar('Reverse').focus();
    await s.drawn();
    expect(held()).toBe(false);
  });

  it('has buttons that add and remove one, and say why not', async () => {
    const s = await open({ stops: [THREE[0], THREE[2]] });
    const remove = () => s.named('Remove this stop'), add = () => s.named('Add a stop');
    expect([remove().getAttribute('aria-disabled'), add().getAttribute('aria-disabled')]).toEqual(['true', 'false']);
    await s.press(remove());
    expect([s.now().stops.length, s.note()]).toEqual([2, 'It takes two stops.']);
    await s.press(add());
    expect(s.now().stops[1]).toEqual(stop(0.5, '#ff0000', 0.5));
    while (s.now().stops.length < MAX_STOPS) await s.press(add());
    await s.press(add());
    expect([s.now().stops.length, s.note(), add().getAttribute('aria-disabled')]).toEqual([MAX_STOPS, 'There can be 16 stops.', 'true']);
    // Nor does a press on the strip.
    const before = s.now();
    await s.at('pointerdown', 150);
    await s.at('pointerup', 150);
    expect(s.now().stops).toEqual(before.stops);
    await s.press(remove());
    expect(s.now().stops).toHaveLength(MAX_STOPS - 1);
  });
});

describe('the chosen stop', () => {
  it('has its position, opacity and colour: one of the drawing\'s, or its own', async () => {
    const s = await open({ stops: THREE }), place = () => s.named('Position of the stop, in percent'), opacity = () => s.named('Opacity of the stop');
    await s.at('pointerdown', 100);
    await s.at('pointerup', 100);
    expect([place().value, opacity().value, s.named('Own\u2026').getAttribute('aria-pressed')]).toEqual(['50', '100', 'true']);
    place().value = '120';
    await s.step(place(), 'change');
    expect([s.now().stops[s.stop()], place().value]).toEqual([{ ...THREE[1], at: 1 }, '100']);
    opacity().value = '30';
    await s.step(opacity(), 'input');
    expect([s.now().stops[s.stop()].alpha, s.app._gradientHeld]).toEqual([0.3, true]);
    await s.step(opacity(), 'change');
    expect(s.app._gradientHeld).toBe(false);
    await s.press(s.named('Fill'));
    expect([s.now().stops[s.stop()].colour, s.named('Fill').getAttribute('aria-pressed')]).toEqual(['fill', 'true']);
    await s.press(s.named('Stroke'));
    expect(s.now().stops[s.stop()].colour).toBe('stroke');
  });

  it.each([['the bar\'s panel', false], ['a page of the phone\'s sheet', true]])('gets a colour in the app\'s own picker, in %s, with a way back', async (_, isMobile) => {
    // (Both of the drawing's colours are in it, which are switched between only on their own page.)
    const s = await open({ stops: [THREE[0], stop(1, 'fill')] }, { isMobile }), root = () => s.bar().shadowRoot;
    await s.press(s.named('Own\u2026'));
    expect([s.panel(), s.picker()!.of, root().querySelector('.page-heading').textContent.replace(/\s+/g, ' ').trim()]).toEqual([null, 'stop', 'Back Colour of the stop']);
    const field = s.picker()!.shadowRoot!.querySelector<HTMLInputElement>('input[aria-label=Hex]')!;
    expect([field.value.toLowerCase(), s.picker()!.shadowRoot!.querySelector('[role=tablist]')]).toEqual(['#ff0000', null]);
    field.value = '#123456';
    await s.step(field, 'input');
    expect([s.now().stops[0], s.app._state.strokeColor]).toEqual([stop(0, '#123456'), '#000000']);
    await s.press(root().querySelector('.page-heading button'));
    expect([s.picker(), s.focused().classList.contains('own')]).toEqual([null, true]);
    if (isMobile) {
      await s.press(root().querySelector('.page-heading button'));
      expect([s.panel(), root().querySelector('.gradient-trigger')]).toEqual([null, s.focused()]);
    } else {
      await s.step(s.focused(), 'keydown', { key: 'Escape' });
      expect([s.panel(), s.app._state.activeTool]).toEqual([null, 'gradient']);
    }
  });

  it('can be picked from the drawing', async () => {
    const s = await open({ stops: THREE });
    await s.press(s.named('Own\u2026'));
    await s.press(s.picker()!.shadowRoot!.querySelector('.pick')!);
    expect([s.canvas.isPicking, s.picker(), s.panel()]).toEqual([true, null, null]);
    s.canvas._pick._host.taken('stop', '#abcdef');
    await s.drawn();
    expect(s.now().stops[0].colour).toBe('#abcdef');
  });
});

describe('the gradients to choose from', () => {
  it('are six and the person\'s own, each shown as it would come out', async () => {
    const s = await open();
    expect(s.presets().map(el => [el.textContent!.trim(), el.getAttribute('aria-pressed')])).toEqual([
      ['Stroke to transparent', 'true'], ['Stroke to fill', 'false'], ['Black to white', 'false'], ['Rainbow', 'false'], ['Sunset', 'false'], ['Sky', 'false'],
    ]);
    await s.press(s.inBar('Reverse'));
    s.context().setGradient({ opacity: 0.5, kind: 'angle' });
    await s.press(s.presets()[2]);
    // The rest of what is set stays as it was.
    expect(s.now()).toEqual({ kind: 'angle', stops: GRADIENTS[2].stops, reverse: true, opacity: 0.5 });
    expect(s.presets()[2].querySelector<HTMLElement>('.swatch div')!.getAttribute('style')).toContain('#ffffffff 0%, #000000ff 100%');
    expect(s.presets()[2].getAttribute('aria-pressed')).toBe('true');
  });

  it('get another by Save, which is removed in its menu and can be put back', async () => {
    const s = await open({ stops: THREE }, { stored: true });
    await s.press(s.named('Save'));
    expect([s.note(), s.presets()[6].textContent!.trim()]).toEqual(['Saved.', 'Red to transparent']);
    await s.press(s.named('Save'));
    expect([s.note(), s.presets().length]).toEqual(['It is there already.', 7]);
    const menu = () => s.within(s.panel(), '[role=menu]')[0];
    s.presets()[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await s.drawn();
    expect(menu()).toBeUndefined();
    s.presets()[6].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await s.drawn();
    expect([menu().getAttribute('aria-label'), s.focused().textContent]).toEqual(['Red to transparent', 'Remove']);
    // Escape is for the menu first.
    await s.key('Escape');
    expect([menu(), s.panel() !== null, s.focused()]).toEqual([undefined, true, s.presets()[6]]);
    s.presets()[6].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await s.drawn();
    await s.press(s.focused());
    expect([s.presets().length, s.note()]).toEqual([6, 'Removed “Red to transparent”.Put back']);
    expect(JSON.parse(localStorage.getItem(GRADIENTS_KEY)!)).toEqual([]);
    await s.press(s.named('Put back'));
    expect([s.presets()[6].textContent!.trim(), s.note()]).toEqual(['Red to transparent', '']);
    expect(JSON.parse(localStorage.getItem(GRADIENTS_KEY)!)[0].stops).toEqual(THREE);
  });

  it('have the menu under a finger that stays, which is no press then', async () => {
    const s = await open({ stops: THREE });
    await s.press(s.named('Save'));
    s.context().setGradient({ stops: DEFAULT_GRADIENT.stops });
    await s.drawn();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const own = s.presets()[6], finger = (type: string, x = 5) => own.dispatchEvent(new PointerEvent(type, { bubbles: true, composed: true, pointerType: 'touch', pointerId: 4, clientX: x, clientY: 5 }));
    finger('pointerdown');
    finger('pointermove', 30);
    vi.advanceTimersByTime(600);
    expect((s.panel() as any)._menu).toBeNull();
    finger('pointerdown');
    vi.advanceTimersByTime(600);
    finger('pointerup');
    own.click();
    vi.useRealTimers();
    await s.drawn();
    expect([(s.panel() as any)._menu !== null, s.now().stops]).toEqual([true, DEFAULT_GRADIENT.stops]);
    // The next press counts again, wherever it is.
    await s.press(s.presets()[3]);
    expect([(s.panel() as any)._menu, s.now().stops]).toEqual([null, GRADIENTS[3].stops]);
  });

  it('say so where one can\'t be stored', async () => {
    const s = await open({ stops: THREE }, { stored: true });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    await s.press(s.named('Save'));
    set.mockRestore();
    expect([s.note(), s.presets().length]).toEqual(["Couldn't save this gradient", 6]);
  });

  it('are heard of from other tabs, and embedded kept nowhere', async () => {
    const own = { id: 'x', name: 'Mine', stops: THREE };
    const s = await open({}, { stored: true });
    localStorage.setItem(GRADIENTS_KEY, JSON.stringify([own]));
    window.dispatchEvent(new StorageEvent('storage', { key: GRADIENTS_KEY }));
    await s.drawn();
    expect(s.presets().at(-1)!.textContent!.trim()).toBe('Mine');
    const embedded = await open({ stops: THREE });
    expect(embedded.app.embedded).toBe(true);
    expect(embedded.presets()).toHaveLength(6);
    const before = localStorage.getItem(GRADIENTS_KEY);
    await embedded.press(embedded.named('Save'));
    expect([embedded.presets().length, localStorage.getItem(GRADIENTS_KEY)]).toEqual([7, before]);
  });
});
