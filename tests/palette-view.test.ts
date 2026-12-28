import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ColourSwatches } from '../src/components/colour-swatches.ts';
import type { PaletteView } from '../src/components/palette-view.ts';
import { PALETTE_KEY } from '../src/storage/local-palettes.ts';
import type { Palette } from '../src/storage/types.ts';
import { StorageQuotaError } from '../src/storage/errors.ts';
import { MockBackend } from '../src/storage/testing/mock-backend.ts';
import { COLOUR_SETTINGS_KEY } from '../src/utils/colour-settings.ts';
import { BASIC, MAX_COLOURS, NO_ROOM_FOR_PALETTES, PALETTE_FULL } from '../src/utils/palettes.ts';
import { openColours } from './colour-panel.ts';
import { installWholeApp } from './whole-app.ts';

// Palettes in the colour panel of the whole editor.

installWholeApp();

const RED = '#ff0000', GREEN = '#00ff00', BLUE = '#0000ff', GREY = '#777777';
/** Swatches of 30 px, nine to a row, from the window's corner on. */
const SIZE = 30, COLUMNS = 9;

beforeEach(() => {
  const placeOf = (el: HTMLElement) => ([...el.parentElement?.querySelectorAll('button') ?? []] as HTMLElement[]).indexOf(el);
  for (const [name, of] of Object.entries({
    offsetLeft: (el: HTMLElement) => (placeOf(el) % COLUMNS) * SIZE, offsetTop: (el: HTMLElement) => Math.floor(placeOf(el) / COLUMNS) * SIZE,
    offsetWidth: () => SIZE, offsetHeight: () => SIZE,
  })) vi.spyOn(HTMLElement.prototype, name as 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) { return this.closest('.grid') ? of(this) : 0; });
  HTMLElement.prototype.scrollIntoView = vi.fn();
});

const sunset = (hexes = [RED, GREEN, BLUE]): Palette => ({ id: 'sunset', name: 'Sunset', colours: hexes.map(hex => ({ hex })), changed: 1 });

/** The panel, opened by a press, with this palette open in it; the keyboard is at one of its colours if that was `reached` by Tab. */
async function panel({ palettes = [sunset()], open = palettes[0]?.id, reached, backend = new MockBackend(), prepare }: {
  palettes?: Palette[]; open?: string; reached?: number; backend?: MockBackend; prepare?: (s: Awaited<ReturnType<typeof openColours>>) => Promise<void>;
} = {}) {
  await backend.palettes.put(palettes);
  if (open) localStorage.setItem(COLOUR_SETTINGS_KEY, JSON.stringify({ recent: [], numbers: false, palette: open }));
  const s = await openColours({ stored: backend });
  await prepare?.(s);
  s.press(s.bar().shadowRoot.querySelector('.color-trigger'));
  await s.drawn();
  const view = () => s.picker()!.shadowRoot!.querySelector('palette-view') as PaletteView, find = <T extends HTMLElement = HTMLElement>(selector: string) => view().shadowRoot!.querySelector<T>(selector);
  const swatches = () => find('colour-swatches') as ColourSwatches, buttons = () => [...swatches().shadowRoot!.querySelectorAll('button')];
  const click = async (el: HTMLElement) => { s.press(el); await s.drawn(); };
  const items = () => [...view().shadowRoot!.querySelectorAll<HTMLElement>('.menu button')];
  const says = {
    ...s, backend, view, find, swatches, buttons, items, click,
    hexes: () => buttons().map(button => button.title),
    names: () => [...view().shadowRoot!.querySelectorAll('option')].map(option => (option.selected ? `[${option.textContent}]` : option.textContent)),
    note: () => find('.note')!.textContent!.trim(),
    spoken: () => find('.spoken')!.textContent,
    stored: async () => Object.fromEntries((await backend.palettes.list()).map(({ name, colours }) => [name, colours.map(({ hex }) => hex)])),
    async choose(label: string, menu: HTMLElement | null = find('.more')) {
      if (menu) await click(menu);
      await click(items().find(item => item.textContent === label)!);
    },
    async point(type: string, x: number, y: number, more: PointerEventInit = {}) {
      const target = buttons()[Math.floor(y / SIZE) * COLUMNS + Math.floor(x / SIZE)] ?? swatches().shadowRoot!.querySelector('.grid')!;
      target.dispatchEvent(new PointerEvent(type, { bubbles: true, composed: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, pointerId: 1, pointerType: 'mouse', clientX: x, clientY: y, ...more }));
      await s.app.updateComplete;
      await swatches().updateComplete;
    },
    held: () => { const held = swatches().shadowRoot!.querySelector('.held'); return held && !!held.querySelector('svg'); },
  };
  if (reached !== undefined) {
    await s.key('Tab');
    buttons()[reached].focus();
    await s.drawn();
  }
  return says;
}

describe('the palettes in the panel', () => {
  it('aren\'t read before that is opened first', async () => {
    const backend = new MockBackend(), list = vi.spyOn(backend.palettes, 'list');
    const s = await openColours({ stored: backend });
    expect([list.mock.calls.length, s.context().palettes]).toEqual([0, null]);
    s.press(s.bar().shadowRoot.querySelector('.color-trigger'));
    await s.drawn();
    expect([list.mock.calls.length, s.context().palettes]).toEqual([1, []]);
  });

  it('are a list with Basic first, of which the one that was open is open again', async () => {
    const p = await panel({ palettes: [sunset(), { id: 'a', name: 'apples', colours: [{ hex: RED, name: 'Gala' }], changed: 1 }] });
    expect([p.names(), p.hexes()]).toEqual([['Basic', 'apples', '[Sunset]'], [RED, GREEN, BLUE]]);
    const list = p.find<HTMLSelectElement>('select')!;
    list.value = 'a';
    list.dispatchEvent(new Event('change'));
    await p.drawn();
    expect([p.names(), p.hexes(), p.buttons()[0].getAttribute('aria-label')]).toEqual([['Basic', '[apples]', 'Sunset'], [`Gala (${RED})`], `Gala, ${RED}`]);
    expect(JSON.parse(localStorage.getItem(COLOUR_SETTINGS_KEY)!).palette).toBe('a');
    list.value = 'basic';
    list.dispatchEvent(new Event('change'));
    await p.drawn();
    expect([p.hexes().length, JSON.parse(localStorage.getItem(COLOUR_SETTINGS_KEY)!)]).toEqual([18, { recent: [], numbers: false }]);
  });

  it('have the present colour marked, which a press on another changes', async () => {
    const p = await panel();
    expect(p.buttons().map(button => button.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'false']);
    await p.click(p.buttons()[1]);
    expect([p.app._state.strokeColor, p.buttons().map(button => button.getAttribute('aria-pressed')), p.items()]).toEqual([GREEN, ['false', 'true', 'false'], []]);
  });

  it('take in the present colour once, which is shown and told where it is there already', async () => {
    const p = await panel();
    await p.click(p.find('.add')!);
    expect([p.hexes(), await p.stored(), p.spoken()]).toEqual([[RED, GREEN, BLUE, '#000000'], { Sunset: [RED, GREEN, BLUE, '#000000'] }, 'Added #000000, 4 colours']);
    await p.click(p.find('.add')!);
    expect([p.hexes().length, p.note(), p.buttons().map(button => button.className)]).toEqual([4, '#000000 is in it already.', ['', '', '', 'flash']]);
  });

  it('are full at some point', async () => {
    const p = await panel();
    // (A thousand buttons take jsdom some seconds.)
    (p.view() as any)._palette = sunset(Array(MAX_COLOURS).fill(RED));
    await p.click(p.find('.add')!);
    expect([p.hexes().length, p.note(), (await p.stored()).Sunset]).toEqual([3, PALETTE_FULL, [RED, GREEN, BLUE]]);
  });

  it('beside Basic, which always stays as it is, and says so', async () => {
    const p = await panel({ palettes: [] });
    const refused = async () => { expect([p.note(), await p.stored()]).toEqual(['Basic always stays as it is.Copy to a new palette', {}]); };
    expect(p.find('.add')!.getAttribute('aria-disabled')).toBe('true');
    await p.click(p.find('.add')!);
    await refused();
    await p.click(p.find('.more')!);
    expect(p.items().filter(item => item.getAttribute('aria-disabled') === 'true').map(item => item.textContent)).toEqual(['Edit colours', 'Rename', 'Delete palette\u2026']);
    await p.click(p.items().find(item => item.textContent === 'Rename')!);
    await refused();
    // No press on one moves it, and its menu is the browser's.
    await p.point('pointerdown', 15, 15);
    await p.point('pointermove', 75, 15);
    expect(p.held()).toBeNull();
    await p.point('pointerup', 75, 15);
    await p.click(p.find('.note button')!);
    expect([p.names(), p.hexes(), await p.stored()]).toEqual([['Basic', '[Basic 2]'], BASIC.colours.map(({ hex }) => hex), { 'Basic 2': BASIC.colours.map(({ hex }) => hex) }]);
    await p.click(p.find('.add')!);
    // Black is in it.
    expect(p.note()).toBe('#000000 is in it already.');
  });

  it('can be made, named, renamed and deleted', async () => {
    const p = await panel({ palettes: [] });
    await p.choose('New palette');
    const field = () => p.find<HTMLInputElement>('.name')!;
    expect([p.focused() === field(), field().value, p.find('.hint')!.textContent]).toEqual([true, 'Palette', 'There are no colours in it yet. + adds the present one.']);
    field().value = '  Night  sky ';
    // Its keys are typed.
    const heard = vi.fn();
    p.app.addEventListener('keydown', heard);
    await p.key('b');
    await p.key('Enter');
    expect([heard.mock.calls.length, p.names(), p.focused().localName, await p.stored()]).toEqual([0, ['Basic', '[Night sky]'], 'select', { 'Night sky': [] }]);
    await p.choose('Rename');
    field().value = 'Something else';
    await p.key('Escape');
    expect([!!p.picker(), field(), p.names()]).toEqual([true, null, ['Basic', '[Night sky]']]);
    await p.choose('Rename');
    field().value = 'basic';
    field().blur();
    await p.drawn();
    expect(p.names()).toEqual(['Basic', '[basic 2]']);
    // Where the panel closes meanwhile, what was typed counts.
    await p.choose('Rename');
    field().value = 'Dusk';
    p.bar()._closePanel();
    await p.drawn();
    expect([p.picker(), await p.stored()]).toEqual([null, { Dusk: [] }]);
    await p.click(p.bar().shadowRoot.querySelector('.color-trigger'));
    // Empty, there is nothing to ask about.
    await p.choose('Delete palette\u2026');
    expect([p.names(), p.hexes().length, p.note(), await p.stored()]).toEqual([['[Basic]'], 18, 'Deleted \u201cDusk\u201d.', {}]);
  });

  it('are deleted only once that is confirmed, with the panel open under the question', async () => {
    const p = await panel(), question = () => p.app.shadowRoot.querySelector('confirm-dialog').shadowRoot;
    await p.choose('Delete palette\u2026');
    expect(question().querySelector('p').textContent).toBe('Delete the palette \u201cSunset\u201d with its 3 colours?');
    await p.click(question().querySelector('.cancel'));
    expect([p.names(), p.focused()]).toEqual([['Basic', '[Sunset]'], p.find('.more')]);
    await p.choose('Delete palette\u2026');
    await p.click(question().querySelector('.danger'));
    expect([p.names(), await p.stored()]).toEqual([['[Basic]'], {}]);
  });

  it('say so where there is no room for a change, and are as they were', async () => {
    const p = await panel();
    vi.spyOn(p.backend.palettes, 'put').mockRejectedValue(new StorageQuotaError('full'));
    await p.click(p.find('.add')!);
    expect([p.hexes(), p.note()]).toEqual([[RED, GREEN, BLUE], NO_ROOM_FOR_PALETTES]);
  });

  it('are Basic where the open one is deleted by another tab', async () => {
    const p = await panel();
    await p.backend.palettes.delete(['sunset']);
    window.dispatchEvent(new StorageEvent('storage', { key: 'ketchup-other' }));
    await p.drawn();
    expect(p.names()).toEqual(['Basic', '[Sunset]']);
    window.dispatchEvent(new StorageEvent('storage', { key: `${PALETTE_KEY}sunset` }));
    await p.drawn();
    expect([p.names(), p.hexes().length]).toEqual([['[Basic]'], 18]);
  });
});

describe('the order of the colours', () => {
  it('changes by dragging one with the mouse, which takes no colour', async () => {
    const p = await panel({ palettes: [sunset(Array.from({ length: 11 }, (_, i) => `#0000${10 + i}`))] });
    await p.point('pointerdown', 15, 15);
    await p.point('pointermove', 19, 15);
    expect(p.held()).toBeNull();
    // Down to the second row, over its second.
    await p.point('pointermove', 50, 40);
    expect(p.held()).toBe(false);
    expect(p.hexes().map(hex => hex.slice(-2))).toEqual(['11', '12', '13', '14', '15', '16', '17', '18', '19', '20', '10']);
    await p.point('pointerup', 50, 40);
    p.buttons()[10].dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, detail: 1 }));
    await p.drawn();
    expect([p.held(), (await p.stored()).Sunset.map(hex => hex.slice(-2)), p.app._state.strokeColor, p.spoken()]).toEqual([
      null, ['11', '12', '13', '14', '15', '16', '17', '18', '19', '20', '10'], '#000000', 'Moved to 11 of 11']);
    // The next click is one again.
    await p.click(p.buttons()[0]);
    expect(p.app._state.strokeColor).toBe('#000011');
  });

  it('stays as it was after Escape, and where one is let go of in its place', async () => {
    const p = await panel(), put = vi.spyOn(p.backend.palettes, 'put');
    await p.point('pointerdown', 15, 15);
    await p.point('pointermove', 75, 15);
    expect(p.hexes()).toEqual([GREEN, BLUE, RED]);
    await p.key('Escape');
    expect([p.hexes(), p.held(), !!p.picker()]).toEqual([[RED, GREEN, BLUE], null, true]);
    await p.point('pointerup', 75, 15);
    await p.point('pointerdown', 15, 15);
    await p.point('pointermove', 75, 15);
    await p.point('pointermove', 16, 15);
    await p.point('pointerup', 16, 15);
    expect([p.hexes(), put.mock.calls.length]).toEqual([[RED, GREEN, BLUE], 0]);
  });

  describe('by touch', () => {
    const touch = { pointerType: 'touch' };
    beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); });

    /** A finger that is put on the first one and lies there for so long. */
    async function hold(ms: number) {
      vi.useRealTimers();
      const p = await panel(), vibrate = vi.fn();
      Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true });
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      await p.point('pointerdown', 15, 15, touch);
      vi.advanceTimersByTime(ms);
      await p.swatches().updateComplete;
      const release = async (x = 15, y = 15) => {
        await p.point('pointerup', x, y, touch);
        vi.useRealTimers();
        await p.drawn();
      };
      return { ...p, vibrate, release };
    }

    it('one that is held for 300 ms rises, and let go of there gives its colour however slow that was', async () => {
      const p = await hold(290);
      expect([p.held(), p.vibrate.mock.calls]).toEqual([null, []]);
      vi.advanceTimersByTime(20);
      await p.swatches().updateComplete;
      expect([p.held(), p.vibrate.mock.calls]).toEqual([false, [[10]]]);
      // Within its circle it stays.
      await p.point('pointermove', 20, 19, touch);
      expect(p.hexes()).toEqual([RED, GREEN, BLUE]);
      await p.release(20, 19);
      expect([p.app._state.strokeColor, p.items(), p.hexes()]).toEqual([RED, [], [RED, GREEN, BLUE]]);
    });

    it('after 500 ms it shows that it opens its menu, and does', async () => {
      const p = await hold(510);
      expect(p.held()).toBe(true);
      await p.release();
      expect([p.app._state.strokeColor, p.items().map(item => item.textContent)]).toEqual(['#000000', ['Replace with present colour', 'Move right', 'Remove']]);
      // Of what a browser makes of a long press itself nothing comes.
      const e = new MouseEvent('contextmenu', { bubbles: true, composed: true, cancelable: true });
      p.buttons()[1].dispatchEvent(e);
      expect(e.defaultPrevented).toBe(true);
    });

    it('that release isn\'t a tap as well, which would be on the menu that has come up under the finger', async () => {
      const p = await hold(510), lift = () => p.buttons()[0].dispatchEvent(new Event('touchend', { bubbles: true, composed: true, cancelable: true }));
      await p.release();
      expect([p.items().length, lift()]).toEqual([3, false]);
      // One that takes the colour is.
      await p.point('pointerdown', 15, 15, touch);
      await p.point('pointerup', 15, 15, touch);
      expect(lift()).toBe(true);
    });

    it('it goes where the finger takes it, also from the menu\'s time on, and the panel doesn\'t scroll with it', async () => {
      const p = await hold(510), scrolls = () => p.buttons()[0].dispatchEvent(new Event('touchmove', { bubbles: true, composed: true, cancelable: true }));
      await p.point('pointermove', 75, 15, touch);
      expect([p.hexes(), p.held(), scrolls()]).toEqual([[GREEN, BLUE, RED], false, false]);
      await p.release(75, 15);
      expect([p.hexes(), p.items(), scrolls()]).toEqual([[GREEN, BLUE, RED], [], true]);
    });

    it('a swipe before that scrolls', async () => {
      const p = await hold(100);
      await p.point('pointermove', 15, 40, touch);
      vi.advanceTimersByTime(1000);
      await p.swatches().updateComplete;
      expect(p.held()).toBeNull();
      await p.point('pointercancel', 15, 80, touch);
      await p.release(15, 80);
      expect([p.hexes(), p.app._state.strokeColor, p.items()]).toEqual([[RED, GREEN, BLUE], '#000000', []]);
    });
  });

  it('where one can\'t hold: Edit colours has a press open the menu until Done', async () => {
    const p = await panel(), done = () => p.find<HTMLElement>('.line:not(.note) button');
    await p.choose('Edit colours');
    await p.click(p.buttons()[1]);
    expect([p.app._state.strokeColor, p.items().map(item => item.textContent)]).toEqual(['#000000', ['Replace with present colour', 'Move left', 'Move right', 'Remove']]);
    await p.click(p.items()[2]);
    expect(p.hexes()).toEqual([RED, BLUE, GREEN]);
    await p.choose('Replace with present colour', p.buttons()[0]);
    expect([p.hexes(), await p.stored()]).toEqual([['#000000', BLUE, GREEN], { Sunset: ['#000000', BLUE, GREEN] }]);
    await p.click(done()!);
    await p.click(p.buttons()[1]);
    expect([p.app._state.strokeColor, p.items(), done()]).toEqual([BLUE, [], null]);
    // The panel closing ends it, too.
    await p.choose('Edit colours');
    await p.key('Escape');
    await p.click(p.bar().shadowRoot.querySelector('.color-trigger'));
    expect(done()).toBeNull();
  });

  it('a menu opens by the right button, and closes by a press elsewhere, Escape or as the panel scrolls', async () => {
    const p = await panel(), open = async () => {
      const e = new MouseEvent('contextmenu', { bubbles: true, composed: true, cancelable: true, button: 2 });
      p.buttons()[1].dispatchEvent(e);
      await p.drawn();
      expect([e.defaultPrevented, p.items().length, p.focused()]).toEqual([true, 4, p.items()[0]]);
    };
    await open();
    await p.key('Escape');
    expect([p.items(), !!p.picker(), p.focused()]).toEqual([[], true, p.buttons()[1]]);
    await open();
    window.dispatchEvent(new Event('scroll'));
    await p.drawn();
    expect(p.items()).toEqual([]);
    await open();
    p.find('select')!.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }));
    await p.drawn();
    expect(p.items()).toEqual([]);
    // The button of the other one closes it as well as it opens it.
    await p.click(p.find('.more')!);
    expect(p.items()).toHaveLength(9);
    await p.click(p.find('.more')!);
    expect(p.items()).toEqual([]);
  });
});

describe('by keyboard', () => {
  it('Alt with an arrow moves a colour, with the focus, and never leaves the page', async () => {
    const p = await panel({ palettes: [sunset([RED, GREEN, BLUE, ...Array.from({ length: 9 }, (_, i) => `#aaaaa${i}`)])], reached: 1 }), alt = { altKey: true };
    expect((await p.key('ArrowRight', alt)).defaultPrevented).toBe(true);
    expect([p.hexes().slice(0, 3), p.focused(), p.spoken()]).toEqual([[RED, BLUE, GREEN], p.buttons()[2], 'Moved to 3 of 12']);
    await p.key('ArrowDown', alt);
    expect([p.hexes()[11], p.focused()]).toEqual([GREEN, p.buttons()[11]]);
    await p.key('Home', alt);
    expect([p.hexes().slice(0, 2), p.focused()]).toEqual([[GREEN, RED], p.buttons()[0]]);
    const put = vi.spyOn(p.backend.palettes, 'put');
    expect((await p.key('ArrowLeft', alt)).defaultPrevented).toBe(true);
    expect([p.hexes()[0], put.mock.calls.length]).toEqual([GREEN, 0]);
  });

  it('Delete removes one, whose place the focus stays at, and Ctrl+Z puts back all, one after the other, before it undoes what was drawn', async () => {
    const p = await panel({ reached: 2, prepare: async s => { s.draw(1); s.draw(2); } }), drawn = p.looks(), undo = { ctrlKey: true, code: 'KeyZ' };
    await p.key('Delete');
    // Held down, it doesn't empty the palette.
    await p.key('Delete', { repeat: true });
    expect([p.hexes(), p.focused(), p.note(), p.spoken()]).toEqual([[RED, GREEN], p.buttons()[1], `Removed ${BLUE}Put back`, `Removed ${BLUE}. It can be put back.`]);
    await p.key('Home');
    await p.key('Backspace');
    await p.key('Delete');
    // The line has the focus where there is no colour left.
    expect([p.hexes(), p.focused().textContent, p.note(), await p.stored()]).toEqual([[], 'Put back', `Removed ${GREEN}Put back`, { Sunset: [] }]);
    await p.key('z', undo);
    expect([p.hexes(), p.focused()]).toEqual([[GREEN], p.buttons()[0]]);
    await p.key('\u044f', undo);
    expect([p.hexes(), p.focused()]).toEqual([[RED, GREEN], p.buttons()[0]]);
    await p.key('z', { metaKey: true });
    expect([p.hexes(), p.note(), p.focused(), p.looks(), await p.stored()]).toEqual([[RED, GREEN, BLUE], '', p.buttons()[2], drawn, { Sunset: [RED, GREEN, BLUE] }]);
    await p.key('z', undo);
    expect(p.looks()).not.toBe(drawn);
  });

  it('Ctrl+Z puts back one that was removed by mouse too, from wherever in the panel, but in a field it is for what was typed', async () => {
    const p = await panel({ prepare: async s => { s.draw(1); s.draw(2); } }), drawn = p.looks(), undo = { ctrlKey: true, code: 'KeyZ' };
    const remove = async (at: number) => {
      p.buttons()[at].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, composed: true, cancelable: true }));
      await p.drawn();
      await p.click(p.items().at(-1)!);
    };
    await remove(1);
    expect([p.hexes(), p.focused()]).toEqual([[RED, BLUE], p.buttons()[1]]);
    expect((await p.key('z', undo)).defaultPrevented).toBe(true);
    expect([p.hexes(), p.looks()]).toEqual([[RED, GREEN, BLUE], drawn]);
    const inPicker = (selector: string) => p.picker()!.shadowRoot!.querySelector<HTMLElement>(selector)!;
    for (const selector of ['.hue-input', '.pick']) {
      await remove(0);
      inPicker(selector).focus();
      await p.key('z', undo);
      expect([p.hexes(), p.looks()]).toEqual([[RED, GREEN, BLUE], drawn]);
    }
    // A press beside its controls leaves the focus on the panel around the picker.
    await remove(0);
    p.picker()!.closest<HTMLElement>('.settings-panel')!.focus();
    expect((await p.key('z', undo)).defaultPrevented).toBe(true);
    expect([p.hexes(), p.looks()]).toEqual([[RED, GREEN, BLUE], drawn]);
    await remove(0);
    inPicker('input[type=text]').focus();
    expect((await p.key('z', undo)).defaultPrevented).toBe(false);
    expect([p.hexes(), p.looks()]).toEqual([[GREEN, BLUE], drawn]);
    // With nothing to put back it is the drawing's, as everywhere.
    inPicker('.pick').focus();
    await p.key('z', undo);
    await p.key('z', undo);
    expect(p.hexes()).toEqual([RED, GREEN, BLUE]);
    expect(p.looks()).not.toBe(drawn);
  });

  it('what else changes the palette, here or in another tab, ends that', async () => {
    const p = await panel({ reached: 0 });
    await p.key('Delete');
    await p.key('ArrowRight', { altKey: true });
    expect([p.hexes(), p.note()]).toEqual([[BLUE, GREEN], '']);
    await p.key('Delete');
    expect(p.note()).toBe(`Removed ${GREEN}Put back`);
    await p.backend.palettes.put([{ ...sunset([GREY]), changed: 9e15 }]);
    window.dispatchEvent(new StorageEvent('storage', { key: null }));
    await p.drawn();
    expect([p.hexes(), p.note()]).toEqual([[GREY], '']);
  });

  it('the menu key opens its menu, from which arrows, letters and Tab go on, and no key is the drawing\'s', async () => {
    const p = await panel({ reached: 1, prepare: async s => { s.draw(1); s.canvas.selectAll(); } }), drawn = p.looks();
    for (const [name, more] of [['ContextMenu', {}], ['F10', { shiftKey: true }]] as const) {
      expect((await p.key(name, more)).defaultPrevented).toBe(true);
      expect(p.focused()).toBe(p.items()[0]);
      await p.key('Tab');
      expect([p.items(), p.focused()]).toEqual([[], p.buttons()[1]]);
    }
    await p.key('F10', { shiftKey: true });
    await p.key('ArrowUp');
    expect(p.focused().textContent).toBe('Remove');
    await p.key('Delete');
    await p.key('m');
    expect(p.focused().textContent).toBe('Move left');
    expect([p.looks(), p.hexes()]).toEqual([drawn, [RED, GREEN, BLUE]]);
    p.focused().click();
    await p.drawn();
    expect([p.hexes(), p.focused()]).toEqual([[GREEN, RED, BLUE], p.buttons()[0]]);
  });

  const selected = async (s: Awaited<ReturnType<typeof openColours>>) => {
    for (let i = 0; i < 9; i++) s.draw(i);
    s.canvas.selectAll();
  };
  it.each([
    ['something is selected', selected],
    ['text is typed', async (s: Awaited<ReturnType<typeof openColours>>) => {
      await s.tool('text');
      s.canvas._openText({ text: 'hello', position: { x: 5, y: 5 }, caret: [5, 5] });
    }],
  ])('the keys of a colour that Tab reached are its own while %s, and after a press on it the drawing\'s', async (_, prepare) => {
    const p = await panel({ reached: 1, prepare });
    const state = () => [p.looks(), !!p.canvas.selection, p.canvas._textEditing && p.canvas._textAreaEl.value, JSON.stringify(p.canvas.getTransformValues())], before = state();
    for (const [name, more] of [['ArrowLeft', { altKey: true }], ['Delete'], ['z', { ctrlKey: true, code: 'KeyZ' }], ['F10', { shiftKey: true }], ['Escape']] as [string, KeyboardEventInit?][]) {
      await p.key(name, more);
      expect([name, state()]).toEqual([name, before]);
    }
    expect(p.hexes()).toEqual([GREEN, RED, BLUE]);
    await p.click(p.buttons()[0]);
    await p.key('Delete');
    expect(await p.stored()).toEqual({ Sunset: [GREEN, RED, BLUE] });
  });

  it('goes with the tool that keeps pixels afloat, as that has no colour, and Delete is for them', async () => {
    const p = await panel({ reached: 1, prepare: selected });
    p.canvas._liftSelection();
    await p.tool('move');
    expect([p.picker(), p.bar().shadowRoot.querySelector('.color-trigger'), p.canvas.getTransformValues() !== null]).toEqual([null, null, true]);
    await p.key('Delete');
    expect([p.canvas.getTransformValues(), await p.stored()]).toEqual([null, { Sunset: [RED, GREEN, BLUE] }]);
  });
});

describe('on the phone', () => {
  it('the tool\'s sheet has the first eighteen of the open palette, which only give their colour', async () => {
    const backend = new MockBackend();
    await backend.palettes.put([sunset(Array.from({ length: 30 }, (_, i) => `#0000${10 + i}`))]);
    localStorage.setItem(COLOUR_SETTINGS_KEY, JSON.stringify({ recent: [], numbers: false, palette: 'sunset' }));
    const s = await openColours({ stored: backend });
    s.app._isMobile = true;
    s.app._state = { ...s.app._state, layersPanelOpen: false };
    await s.drawn();
    s.deep('app-toolbar').shadowRoot.querySelector('button.active').click();
    await s.drawn();
    const swatches = s.bar().shadowRoot.querySelector('colour-swatches'), [first] = swatches.shadowRoot.querySelectorAll('button');
    expect([swatches.colours.length, swatches.arranges, first.title]).toEqual([18, false, '#000010']);
    s.press(first);
    await s.drawn();
    expect(s.app._state.strokeColor).toBe('#000010');
  });
});
