import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ContextProvider } from '@lit/context';
import { ColorPicker, type ColourChangeEvent } from '../src/components/color-picker.ts';
import type { ColourUse } from '../src/components/colour-pick.ts';
import type { ColourSwatches } from '../src/components/colour-swatches.ts';
import { drawingContext, type DrawingContextValue } from '../src/contexts/drawing-context.ts';
import { hexOf, hsvOfRgb, rgbOf, rgbOfHsv, ringAt, squareAt } from '../src/utils/colour.ts';
import type { ColourSettings } from '../src/utils/colour-settings.ts';
import { FocusOrigin } from '../src/utils/focus-origin.ts';
import { makeState } from './helpers.ts';

// The colour picker by itself, with an app that keeps the two colours.

/** Where the wheel stands on the page, in CSS pixels: its ring from here on, with the square 60 further in. */
const LEFT = 300, TOP = 80;
let density = 1;
let origin: FocusOrigin | null = null;

beforeEach(() => {
  density = 1;
  vi.spyOn(window, 'devicePixelRatio', 'get').mockImplementation(() => density);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const [x, side] = this.matches('.ring') ? [0, 264] : this.matches('.square') ? [60, 144] : [-14, 292];
    return { left: LEFT + x, top: TOP + x, width: side, height: side, right: LEFT + x + side, bottom: TOP + x + side } as DOMRect;
  });
});
afterEach(() => {
  origin?.unlisten();
  origin = null;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

async function open({ stroke = '#000000', fill = '#ff0000', of = 'stroke' as ColourUse, both = false, isMobile = false, colours = { recent: [], numbers: false } as ColourSettings } = {}) {
  const host = document.createElement('div');
  const set: string[] = [], keys: string[] = [];
  let context = {
    state: makeState({ activeTool: 'pencil', strokeColor: stroke, fillColor: fill }), isMobile, colours,
    setStrokeColor: (hex: string) => { set.push(hex); update({ state: { ...context.state, strokeColor: hex } }); },
    setFillColor: (hex: string) => { set.push(`fill ${hex}`); update({ state: { ...context.state, fillColor: hex } }); },
    setColours: (change: Partial<ColourSettings>) => update({ colours: { ...context.colours, ...change } }),
    pickFromDrawing: vi.fn(),
  } as unknown as DrawingContextValue;
  const provider = new ContextProvider(host, { context: drawingContext, initialValue: context });
  // As the app does, it hands on what it has been told only once it is drawn anew itself: a picker that asks to be so by itself may come first.
  const update = (change: Partial<DrawingContextValue>) => {
    context = { ...context, ...change };
    void Promise.resolve().then(() => provider.setValue(context));
  };
  const picker = new ColorPicker();
  picker.of = of;
  picker.both = both;
  picker.addEventListener('of-change', e => { picker.of = (e as CustomEvent<ColourUse>).detail; });
  host.append(picker);
  document.body.append(host);
  // What the app would have heard.
  host.addEventListener('keydown', e => keys.push(e.key));
  origin?.unlisten();
  origin = new FocusOrigin(host, () => false, () => {});
  origin.listen();
  const root = picker.shadowRoot!, drawn = async () => { for (let i = 0; i < 3; i++) await picker.updateComplete; };
  await drawn();
  const find = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const named = <T extends HTMLElement = HTMLInputElement>(label: string, type = '') => [...root.querySelectorAll<T>(`[aria-label="${label}"]${type}`)].at(-1)!;
  const focused = () => { let el = document.activeElement; while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement; return el as HTMLElement; };
  const at = (type: string, x: number, y: number, more: PointerEventInit = {}) => {
    find('.wheel').dispatchEvent(new PointerEvent(type, { bubbles: true, composed: true, button: 0, pointerId: 1, clientX: x, clientY: y, ...more }));
  };
  return {
    picker, root, find, named, focused, drawn, set, keys, update,
    context: () => context,
    hsv: () => (picker as any)._now.hsv as { h: number; s: number; v: number },
    colour: () => context.state.strokeColor,
    /** A press at a place in CSS pixels from the ring's corner, and moves from there. */
    async press(...way: [number, number][]) {
      way.forEach(([x, y], i) => at(i ? 'pointermove' : 'pointerdown', LEFT + x, TOP + y));
      await drawn();
    },
    async release() { at('pointerup', 0, 0); await drawn(); },
    at,
    async key(key: string, more: KeyboardEventInit = {}) {
      const e = new KeyboardEvent('keydown', { key, bubbles: true, composed: true, cancelable: true, ...more });
      focused().dispatchEvent(e);
      await drawn();
      return e;
    },
    async type(field: HTMLInputElement, value: string, type = 'change') {
      field.value = value;
      field.dispatchEvent(new Event(type, { bubbles: true }));
      await drawn();
    },
    texts: () => [...root.querySelectorAll<HTMLElement>('.wheel input')].map(el => `${el.getAttribute('aria-label')} ${el.getAttribute('aria-valuetext')}`),
    /** The recent ones, if there are any, and those of the palette. */
    swatches: () => [root, root.querySelector('palette-view')!.shadowRoot!].flatMap(within => [...within.querySelectorAll('colour-swatches')]) as ColourSwatches[],
  };
}
const middle = 132;

describe('the wheel', () => {
  it.each([1, 1.25, 1.5, 2])('gives the colour of the pixel that is pressed, at %d device pixels to one of CSS', async ratio => {
    density = ratio;
    const p = await open({ stroke: '#3366cc' }), n = 144 * ratio, { h } = p.hsv();
    expect([p.find<HTMLCanvasElement>('.square').width, p.find<HTMLCanvasElement>('.ring').width]).toEqual([n, 264 * ratio]);
    for (const [x, y] of [[0, 0], [17.4, 99.9], [143.99, 0.5], [70, 143]]) {
      await p.press([60 + x, 60 + y]);
      expect(p.colour()).toBe(hexOf(...rgbOfHsv({ h, ...squareAt(Math.floor(x * ratio), Math.floor(y * ratio), n) })));
      await p.release();
    }
    const { s, v } = p.hsv(), x = 250.3, y = 90;
    await p.press([x, y]);
    expect(p.hsv()).toEqual({ h: ringAt(Math.floor(x * ratio), Math.floor(y * ratio), 264 * ratio), s, v });
  });

  it('has black, white and the hue at its fullest in its corners, by a press and by a drag beyond them', async () => {
    const p = await open({ stroke: '#00ff00' });
    for (const [to, hex] of [[[60, 60], '#ffffff'], [[203.9, 60], '#00ff00'], [[60, 203.9], '#000000'], [[203.9, 203.9], '#000000']] as [[number, number], string][]) {
      await p.press(to);
      expect(p.colour()).toBe(hex);
      await p.release();
      await p.press([middle, middle], [middle + (to[0] - middle) * 4, middle + (to[1] - middle) * 4]);
      expect(p.colour()).toBe(hex);
      await p.release();
    }
  });

  it('takes a finger a bit beside the ring for the ring\'s, all else within for the square\'s, and stays with what the press was on', async () => {
    const p = await open({ stroke: '#804040' }), hue = () => Math.round(p.hsv().h);
    // Right of the middle: the ring goes from 106 to 132.
    for (const [r, isRing] of [[102, true], [106, true], [132, true], [145.9, true], [147, false], [101, false]] as [number, boolean][]) {
      p.update({ state: { ...p.context().state, strokeColor: '#804040' } });
      await p.drawn();
      await p.press([middle + r, middle]);
      expect([r, hue()]).toEqual([r, isRing ? 90 : 0]);
      await p.release();
    }
    // At 101 it was the square's, whose edge that is; at 147 nothing's.
    expect(p.hsv().s).toBe(1);
    // From the ring through the square and out again.
    await p.press([middle, 10], [middle + 50, middle], [middle - 400, middle]);
    expect([hue(), p.hsv().s]).toEqual([270, 1]);
    await p.release();
    await p.press([middle, middle], [middle, -300]);
    expect([hue(), p.hsv().v]).toEqual([270, 1]);
    // Let go of, it follows no more, and another finger doesn't join in.
    await p.release();
    p.at('pointermove', LEFT + 70, TOP + 190);
    expect(p.hsv().v).toBe(1);
    await p.press([middle, middle]);
    const { set } = p, before = set.length;
    p.at('pointerdown', LEFT + 70, TOP + 70, { pointerId: 2 });
    p.at('pointermove', LEFT + 70, TOP + 70, { pointerId: 2 });
    expect(set.length).toBe(before);
  });

  it('paints the square only for another hue, and both again for other device pixels', async () => {
    const p = await open({ stroke: '#3366cc' });
    const painted = () => ['.ring', '.square'].map(of => vi.mocked(p.find<HTMLCanvasElement>(of).getContext('2d')!.putImageData).mock.calls.length);
    expect(painted()).toEqual([1, 1]);
    await p.press([100, 100], [120, 130]);
    await p.release();
    expect(painted()).toEqual([1, 1]);
    await p.press([middle, 10]);
    expect(painted()).toEqual([1, 2]);
    density = 2;
    window.dispatchEvent(new Event('resize'));
    expect(painted()).toEqual([2, 3]);
  });

  it('keeps the hue through grey, and the saturation too through black', async () => {
    const p = await open({ stroke: '#3366cc' }), { h } = p.hsv();
    await p.press([60 + 100, 60 + 40], [60 + 100, 400]);
    expect([p.colour(), p.hsv().h, p.hsv().s]).toEqual(['#000000', h, 100 / 143]);
    await p.press([60 + 100, 60 + 40]);
    await p.release();
    await p.press([0 + 60, 60 + 70]);
    expect([p.hsv().h, p.hsv().s]).toEqual([h, 0]);
    // Set by something else to a colour that has its own.
    p.update({ state: { ...p.context().state, strokeColor: '#00ff00' } });
    await p.drawn();
    expect(p.hsv()).toEqual({ h: 120, s: 1, v: 1 });
  });

  it.each([['#000000', [60, 203.9]], ['#ffffff', [60, 60]]] as [string, [number, number]][])('keeps the hue of the ring as the marker is dragged out of its corner, from %s, and what the ring is turned to of a colour that is nearly none', async (stroke, corner) => {
    const p = await open({ stroke }), [x, y] = corner, h = ringAt(200, 37, 264);
    const press = async (...way: [number, number][]) => {
      // Each move is drawn before the next comes.
      for (const [i, [x, y]] of way.entries()) {
        p.at(i ? 'pointermove' : 'pointerdown', LEFT + x, TOP + y);
        await p.drawn();
      }
      await p.release();
    };
    await press([200, 37]);
    expect([p.colour(), p.hsv().h]).toEqual([stroke, h]);
    const seen: number[] = [];
    for (const n of [0, 1, 2, 5, 40, 143]) {
      p.at(n ? 'pointermove' : 'pointerdown', LEFT + x + n, TOP + y - (y > 100 ? n : 0));
      await p.drawn();
      seen.push(p.hsv().h);
    }
    await p.release();
    expect([p.colour(), ...seen]).toEqual([hexOf(...rgbOfHsv({ h, s: 1, v: 1 })), ...seen.map(() => h)]);
    // Of so few steps that its bytes say little of the hue.
    p.update({ state: { ...p.context().state, strokeColor: '#1a1a1c' } });
    await p.drawn();
    await press([200, 37]);
    expect(p.hsv().h).toBe(h);
  });

  it.each([['#000000', 'Black'], ['#ffffff', 'White'], ['#777777', 'Grey']])('says of %s, as the ring is turned, that %s has no hue, and keeps the one chosen for the square', async (hex, name) => {
    const p = await open({ stroke: hex }), note = `${name} has no hue. Now choose in the square.`, swollen = () => p.find('.square-marker').classList.contains('swollen');
    expect([p.find('.note').textContent, swollen()]).toEqual(['', false]);
    await p.press([middle + 119, middle]);
    expect([p.colour(), p.set, p.find('.note').textContent, swollen(), p.texts()[0]]).toEqual([hex, [], note, true, `Hue 90°, lime. ${note}`]);
    await p.release();
    expect([p.find('.note').textContent, swollen()]).toEqual([note, false]);
    await p.press([203.9, 60]);
    expect([p.colour(), p.find('.note').textContent]).toEqual([hexOf(...rgbOfHsv({ h: ringAt(251, middle, 264), s: 1, v: 1 })), '']);
  });
});

describe('by keyboard', () => {
  it('are sliders with names and values: the ring, and one stop for the square', async () => {
    const p = await open({ stroke: '#3366cc' });
    expect(p.texts()).toEqual(['Hue 220°, blue', 'Saturation 75%', 'Brightness 80%']);
    expect([...p.root.querySelectorAll<HTMLInputElement>('.wheel input')].map(el => [el.type, el.min, el.max, el.value, el.tabIndex])).toEqual([
      ['range', '0', '359', '220', 0], ['range', '0', '100', '75', 0], ['range', '0', '100', '80', -1],
    ]);
    expect(p.root.querySelector('[role=group][aria-label="Saturation and brightness"]')!.querySelectorAll('input')).toHaveLength(2);
    p.picker.focusRing();
    await p.drawn();
    expect(p.focused()).toBe(p.named('Hue', '.hue-input'));
  });

  it('arrow keys turn the ring, round and round, by 1, with Shift by 10, and to its ends', async () => {
    const p = await open({ stroke: '#ff0000' }), hue = () => p.hsv().h;
    p.picker.focusRing();
    await p.drawn();
    const steps: [string, KeyboardEventInit, number][] = [
      ['ArrowRight', {}, 1], ['ArrowUp', { shiftKey: true }, 11], ['ArrowLeft', {}, 10], ['ArrowDown', { shiftKey: true }, 0], ['ArrowLeft', {}, 359],
      ['ArrowRight', { shiftKey: true }, 9], ['PageDown', {}, 359], ['PageUp', {}, 9], ['End', {}, 359], ['Home', {}, 0],
    ];
    for (const [key, more, to] of steps) {
      const e = await p.key(key, more);
      expect([key, hue(), e.defaultPrevented]).toEqual([key, to, true]);
    }
    expect(p.keys).toEqual([]);
    // Any other goes on to the app: a tool's key, say.
    await p.key('b');
    await p.key('ArrowLeft', { altKey: true });
    expect([p.keys, hue()]).toEqual([['b', 'ArrowLeft'], 0]);
  });

  it('in the square ← and → change the saturation, ↑ and ↓ the brightness, whichever has the focus, which goes along', async () => {
    const p = await open({ stroke: '#3366cc' }), now = () => [p.hsv().s, p.hsv().v, p.focused().getAttribute('aria-label')];
    p.named('Saturation', '.s-input').focus();
    await p.key('ArrowRight');
    expect(now()).toEqual([0.76, 0.8, 'Saturation']);
    await p.key('ArrowUp', { shiftKey: true });
    expect(now()).toEqual([0.76, 0.9, 'Brightness']);
    expect([...p.root.querySelectorAll<HTMLInputElement>('.wheel [role=group] input')].map(el => el.tabIndex)).toEqual([-1, 0]);
    await p.key('End');
    expect(now()).toEqual([0.76, 1, 'Brightness']);
    await p.key('ArrowDown');
    await p.key('ArrowLeft', { shiftKey: true });
    expect(now()).toEqual([0.66, 0.99, 'Saturation']);
    await p.key('Home');
    await p.key('ArrowLeft');
    expect(now()).toEqual([0, 0.99, 'Saturation']);
    expect([Math.round(p.hsv().h), p.keys]).toEqual([220, []]);
  });

  it('they go on from where a press was', async () => {
    const p = await open({ stroke: '#ff0000' });
    await p.press([middle + 119, middle]);
    await p.release();
    expect(p.focused()).toBe(p.find('.hue-input'));
    await p.key('ArrowRight');
    expect(p.hsv().h).toBe(91);
    await p.press([middle, middle]);
    await p.release();
    expect(p.focused()).toBe(p.find('.s-input'));
  });

  it('a screen reader sets them as sliders', async () => {
    const p = await open({ stroke: '#ff0000' });
    await p.type(p.find('.hue-input'), '240', 'input');
    await p.type(p.find('.v-input'), '50', 'input');
    expect([p.colour(), p.texts()]).toEqual(['#000080', ['Hue 240°, blue', 'Saturation 100%', 'Brightness 50%']]);
  });
});

describe('numbers', () => {
  const numbers = { recent: [], numbers: true };

  it('come and go by their button, which is remembered', async () => {
    const p = await open(), button = () => p.find('.numbers-button');
    expect([button().getAttribute('aria-expanded'), p.find('.numbers')]).toEqual(['false', null]);
    button().click();
    await p.drawn();
    expect([button().getAttribute('aria-expanded'), p.context().colours.numbers, !!p.find('.numbers')]).toEqual(['true', true, true]);
  });

  it('are rounded, and one typed changes that one alone, the others being what they really are', async () => {
    const p = await open({ stroke: '#123456', colours: numbers }), real = hsvOfRgb(rgbOf('#123456'));
    const fields = () => [...p.root.querySelectorAll<HTMLInputElement>('.numbers input[type=number]')].map(el => [el.getAttribute('aria-label'), el.value].join(' '));
    expect(fields()).toEqual(['Hue, in degrees 210', 'Saturation, in percent 79', 'Brightness, in percent 34', 'Red 18', 'Green 52', 'Blue 86']);
    // What a field says already is no change, though the colour is another by these rounded numbers.
    await p.type(p.named('Saturation, in percent'), '79');
    expect(p.set).toEqual([]);
    await p.type(p.named('Brightness, in percent'), '50');
    expect(p.hsv()).toEqual({ ...real, v: 0.5 });
    await p.type(p.named('Hue, in degrees'), '360');
    expect(p.hsv()).toEqual({ h: 0, s: real.s, v: 0.5 });
    await p.type(p.named('Saturation, in percent'), '1000');
    expect(p.hsv()).toEqual({ h: 0, s: 1, v: 0.5 });
    await p.type(p.named('Green'), '7');
    expect(p.colour()).toBe('#800700');
    await p.type(p.named('Blue'), '-3');
    expect([p.colour(), p.named('Blue').value]).toEqual(['#800700', '0']);
    for (const wrong of ['', 'x']) {
      await p.type(p.named('Red'), wrong);
      expect([p.colour(), p.named('Red').value]).toEqual(['#800700', '128']);
    }
  });

  it('have sliders', async () => {
    const p = await open({ stroke: '#123456', colours: numbers }), slider = (label: string) => p.named(label, '[type=range]');
    await p.type(slider('Brightness'), '100', 'input');
    expect(p.hsv()).toEqual({ ...hsvOfRgb(rgbOf('#123456')), v: 1 });
    expect([slider('Hue').getAttribute('aria-valuetext'), slider('Brightness').getAttribute('aria-valuetext')]).toEqual(['210°', '100%']);
  });

  it('keep the hue of a grey', async () => {
    const p = await open({ stroke: '#3366cc', colours: numbers });
    await p.type(p.named('Saturation, in percent'), '0');
    expect(p.named('Hue, in degrees').value).toBe('220');
    await p.type(p.named('Hue, in degrees'), '20');
    expect([p.colour(), p.find('.note').textContent]).toEqual(['#cccccc', 'Grey has no hue. Now choose in the square.']);
    await p.type(p.named('Saturation, in percent'), '50');
    expect(p.hsv()).toEqual({ h: 20, s: 0.5, v: 0.8 });
  });
});

describe('hex', () => {
  it('takes six digits as they are typed, three once that is over, and nothing else', async () => {
    const p = await open(), field = p.named('Hex'), marked = () => field.getAttribute('aria-invalid');
    field.focus();
    await p.type(field, '12AB34', 'input');
    expect([p.colour(), field.value]).toEqual(['#12ab34', '12AB34']);
    field.dispatchEvent(new Event('change'));
    await p.drawn();
    expect(field.value).toBe('#12ab34');
    await p.type(field, '#f0c', 'input');
    expect([p.colour(), marked()]).toEqual(['#12ab34', null]);
    field.dispatchEvent(new Event('change'));
    await p.drawn();
    expect([p.colour(), field.value]).toEqual(['#ff00cc', '#ff00cc']);
    await p.type(field, '#f0cz', 'input');
    expect([p.colour(), field.value, marked()]).toEqual(['#ff00cc', '#f0cz', 'true']);
    field.blur();
    await p.drawn();
    expect([p.colour(), field.value, marked()]).toEqual(['#ff00cc', '#ff00cc', null]);
  });
});

describe('beside the wheel', () => {
  it('before is what there was as it opened, for each of the two, and a press goes back to it', async () => {
    const p = await open({ stroke: '#3366cc', fill: '#ffcc00', both: true });
    const halves = () => [p.find('.before').getAttribute('aria-label'), p.find('.now').getAttribute('aria-label')];
    await p.press([60, 60]);
    await p.release();
    expect(halves()).toEqual(['Before: Blue, #3366cc. Go back to it', 'Now: White, #ffffff']);
    p.find('.before').click();
    await p.drawn();
    expect([p.colour(), halves()[1]]).toEqual(['#3366cc', 'Now: Blue, #3366cc']);
    p.find('#tab-fill').click();
    await p.drawn();
    expect(halves()).toEqual(['Before: Yellow, #ffcc00. Go back to it', 'Now: Yellow, #ffcc00']);
  });

  it('Stroke and Fill are tabs, where there are two', async () => {
    const one = await open();
    expect([one.root.querySelector('[role=tablist]'), one.root.querySelector('[role=tabpanel]')]).toEqual([null, null]);
    document.body.replaceChildren();
    const p = await open({ stroke: '#3366cc', fill: '#ffcc00', of: 'fill', both: true }), tabs = () => [...p.root.querySelectorAll<HTMLElement>('[role=tab]')].map(t => [t.textContent, t.getAttribute('aria-selected'), t.tabIndex]);
    expect(tabs()).toEqual([['Stroke', 'false', -1], ['Fill', 'true', 0]]);
    await p.press([60, 60]);
    await p.release();
    expect(p.set).toEqual(['fill #ffffff']);
    // Reached by key, after that press.
    await p.key('Tab');
    p.find('#tab-fill').focus();
    await p.key('ArrowLeft');
    expect([p.picker.of, p.focused().id, p.keys]).toEqual(['stroke', 'tab-stroke', ['Tab']]);
    await p.key('End');
    expect([p.picker.of, p.focused().id]).toEqual(['fill', 'tab-fill']);
  });

  it('asks for a pick from the drawing for the colour it is at, after its panel has gone', async () => {
    const p = await open({ of: 'fill', both: true }), said: string[] = [];
    p.picker.addEventListener('pick-from-drawing', () => said.push('closed'));
    vi.mocked(p.context().pickFromDrawing).mockImplementation(of => { said.push(of); });
    p.named<HTMLButtonElement>('Pick from the drawing').click();
    expect(said).toEqual(['closed', 'fill']);
  });

  it('gives a colour that the app keeps none of to whoever shows it, and says when nothing is held any more', async () => {
    const p = await open({ of: 'map' }), said: string[] = [];
    p.picker.given = '#336699';
    p.picker.small = true;
    p.picker.addEventListener('colour-change', e => {
      const { colour, done } = (e as ColourChangeEvent).detail;
      said.push(`${colour}${done ? ' done' : ''}`);
      p.picker.given = colour;
    });
    await p.drawn();
    expect(p.named('Hex').value).toBe('#336699');
    const { width } = p.find<HTMLCanvasElement>('.ring'), { width: side } = p.find<HTMLCanvasElement>('.square'), inset = (width - side) / 2;
    expect([width, side]).toEqual([232, 120]);
    vi.mocked(Element.prototype.getBoundingClientRect).mockImplementation(function (this: Element) {
      const [x, size] = this.matches('.ring') ? [0, width] : this.matches('.square') ? [inset, side] : [-14, width + 28];
      return new DOMRect(LEFT + x, TOP + x, size, size);
    });
    // In the corner for black, and up to the one for white.
    await p.press([inset, inset + side - 0.1], [inset, inset]);
    expect(said).toEqual(['#000000', '#ffffff']);
    await p.release();
    expect(said).toEqual(['#000000', '#ffffff', '#ffffff done']);
    p.named('Hex').value = '#123456';
    p.named('Hex').dispatchEvent(new Event('input'));
    p.named('Hex').dispatchEvent(new Event('change'));
    await p.drawn();
    expect([said.at(-1), p.set]).toEqual(['#123456 done', []]);
    p.named<HTMLButtonElement>('Pick from the drawing').click();
    expect(p.context().pickFromDrawing).not.toHaveBeenCalled();
  });

  it('has the recent colours, if there are any, and the eighteen there have always been', async () => {
    const p = await open({ stroke: '#ff6600' });
    expect(p.swatches().map(s => s.colours.length)).toEqual([18]);
    p.update({ colours: { recent: ['#12ab34', '#ff6600'], numbers: false } });
    await p.drawn();
    const [recent, basic] = p.swatches(), buttons = (s: ColourSwatches) => [...s.shadowRoot!.querySelectorAll('button')];
    await basic.updateComplete;
    expect(recent.colours).toEqual(['#12ab34', '#ff6600']);
    expect(basic.colours).toEqual([
      '#000000', '#ffffff', '#ff0000', '#ff6600', '#ffcc00', '#33cc33', '#0099ff', '#6633ff', '#cc33cc', '#996633',
      '#ff9999', '#ffcc99', '#ffff99', '#99ff99', '#99ccff', '#cc99ff', '#cccccc', '#666666',
    ]);
    // The one there is now has a tick, and says so.
    expect(buttons(basic).filter(b => b.getAttribute('aria-pressed') === 'true').map(b => [b.getAttribute('aria-label'), !!b.querySelector('svg')])).toEqual([['Orange, #ff6600', true]]);
    buttons(recent)[0].click();
    await p.drawn();
    expect(p.colour()).toBe('#12ab34');
  });
});

describe('with the swatches beside the wheel', () => {
  it('has the numbers after them, for the eye and the keyboard alike, and brings them into view as they open', async () => {
    const p = await open({ colours: { recent: ['#12ab34'], numbers: false } });
    const order = () => [...p.find('.below').children].map(e => e.id || e.className || e.localName);
    expect(order()).toEqual(['numbers-button', 'recent', 'colour-swatches', 'palette-view']);
    p.picker.toggleAttribute('wide', true);
    await p.drawn();
    expect(order()).toEqual(['recent', 'colour-swatches', 'palette-view', 'numbers-button']);
    const shown = vi.fn();
    Element.prototype.scrollIntoView = shown;
    p.find('.numbers-button').click();
    await vi.waitFor(() => expect(shown).toHaveBeenCalledOnce());
    expect([order(), shown.mock.contexts[0]]).toEqual([['recent', 'colour-swatches', 'palette-view', 'numbers-button', 'numbers'], p.find('#numbers')]);
    p.find('.numbers-button').click();
    await p.drawn();
    expect(order()).toHaveLength(4);
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  });
});

describe('a swatch', () => {
  async function reached(how: 'by key' | 'by press') {
    const p = await open({ stroke: '#ff0000' }), [basic] = p.swatches();
    await basic.updateComplete;
    const buttons = [...basic.shadowRoot!.querySelectorAll('button')];
    if (how === 'by press') buttons[2].dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }));
    buttons[2].focus();
    if (how === 'by press') buttons[2].dispatchEvent(new Event('pointerup', { bubbles: true, composed: true }));
    return { ...p, buttons, at: () => buttons.indexOf(p.focused() as HTMLButtonElement) };
  }

  it('is one stop for Tab, that of the colour there is, from which arrow keys go on', async () => {
    const p = await reached('by key');
    // Two rows of nine.
    p.buttons.forEach((b, i) => Object.defineProperty(b, 'offsetTop', { value: Math.floor(i / 9) * 30 }));
    expect(p.buttons.map(b => b.tabIndex).filter(n => n === 0)).toHaveLength(1);
    expect(p.buttons[2].tabIndex).toBe(0);
    const ways: [string, number][] = [['ArrowRight', 3], ['ArrowDown', 12], ['ArrowDown', 12], ['ArrowLeft', 11], ['ArrowUp', 2], ['ArrowUp', 2], ['End', 17], ['ArrowRight', 17], ['Home', 0], ['ArrowLeft', 0]];
    for (const [key, to] of ways) {
      const e = await p.key(key);
      expect([key, p.at(), e.defaultPrevented]).toEqual([key, to, true]);
    }
    expect([p.keys, p.set, p.buttons[0].tabIndex]).toEqual([[], [], 0]);
  });

  it('reached by key has Enter, Space, Delete and Alt with an arrow for itself, and leaves the app all others', async () => {
    const p = await reached('by key'), prevented: boolean[] = [];
    for (const [key, more] of [['Enter'], [' '], ['Delete'], ['Backspace'], ['ArrowLeft', { altKey: true }]] as [string, KeyboardEventInit?][]) prevented.push((await p.key(key, more)).defaultPrevented);
    // By the first two the browser presses it.
    expect([p.keys, prevented, p.at()]).toEqual([[], [false, false, true, true, true], 2]);
    await p.key('Backspace', { altKey: true });
    await p.key('z', { ctrlKey: true });
    await p.key('b');
    expect(p.keys).toEqual(['Backspace', 'z', 'b']);
  });

  it('that was pressed leaves them all to the app', async () => {
    const p = await reached('by press'), keys = ['Enter', ' ', 'ArrowRight', 'Delete', 'Backspace'];
    const prevented: boolean[] = [];
    for (const key of keys) prevented.push((await p.key(key)).defaultPrevented);
    expect([p.keys, prevented, p.at()]).toEqual([keys, keys.map(() => false), 2]);
  });
});
