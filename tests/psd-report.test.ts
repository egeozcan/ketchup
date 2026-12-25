import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../src/components/open-file-dialog.ts';
import type { PsdNotes } from '../src/engine/psd/index.ts';
import type { PsdReport, PsdWay } from '../src/files/open-psd.ts';
import { polyfillModalDialogs } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';

// What the dialog for opening files shows of a PSD, and how it is used.

beforeEach(() => {
  installPixelCanvas();
  polyfillModalDialogs();
});
afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const said = (notes: Partial<PsdNotes> = {}): PsdNotes => ({ looks: [], becomes: [], also: [], ...notes });
const lines = (count: number, what = 'Line') => Array.from({ length: count }, (_, i) => `${what} ${i + 1}`);
/** A picture in one colour. */
const image = (r: number, g: number, b: number) => new ImageData(new Uint8ClampedArray(new Array(12).fill([r, g, b, 255]).flat()), 4, 3);
const way = (as: PsdWay['as'], scale = 1, isRisky = false): PsdWay => ({ as, scale, width: Math.ceil(4000 / scale), height: Math.ceil(3000 / scale), isRisky });
const report = (more: Partial<PsdReport> = {}): PsdReport => ({
  fileName: 'poster.psd', width: 4000, height: 3000, layerCount: 24, saved: image(250, 0, 0), ours: null, reading: 'Reading layer 12 of 30', differs: false,
  notes: said({ looks: ['A shadow is missing'], becomes: ['A text becomes pixels'] }), lead: null, ways: [way('layers'), way('flat')], whyOne: null, ...more,
});

function mounted() {
  const dialog = document.createElement('open-file-dialog'), root = () => dialog.shadowRoot as ShadowRoot;
  document.body.append(dialog);
  const all = <T extends HTMLElement>(selector: string) => [...root().querySelectorAll<T>(selector)], textOf = (el: Element) => el.textContent!.replace(/\s+/g, ' ').trim();
  const says = {
    dialog, all,
    shown: async () => { await dialog.updateComplete; await dialog.updateComplete; },
    signal: dialog.start('poster.psd'),
    texts: (selector: string) => all(selector).map(textOf),
    button: (label: string) => all('button').find(b => textOf(b) === label)!,
    async press(label: string) {
      says.button(label).click();
      await says.shown();
    },
    focused: () => root().activeElement && textOf(root().activeElement!),
    spoken: () => textOf(root().querySelector('.spoken')!),
    /** The lists by their headings, as far as they are unfolded. */
    lists: () => Object.fromEntries(all('.notes').map(section => [textOf(section.querySelector('h3')!), [...section.querySelectorAll('li')].map(textOf)])),
    colours: () => all<HTMLCanvasElement>('canvas').map(canvas => [...canvas.getContext('2d')!.getImageData(3, 2, 1, 1).data].slice(0, 3).join()),
    async enter(on: EventTarget = root().querySelector('dialog')!) {
      on.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true, cancelable: true }));
      await says.shown();
    },
  };
  return says;
}

/** With a report up, and what is answered. */
async function asked(of: PsdReport = report()) {
  const d = mounted(), answers: (PsdWay | null)[] = [];
  void d.dialog.askPsd(of).then(answer => answers.push(answer));
  await d.shown();
  return { ...d, answers };
}

describe('the report', () => {
  it('has the file\u2019s name and facts, both pictures, and the ways to open it', async () => {
    const d = await asked();
    expect(d.dialog.open).toBe(true);
    expect([d.texts('h2'), d.texts('.subtitle')]).toEqual([['poster.psd'], ['4000 \u00d7 3000 \u00b7 24 layers']]);
    expect(d.texts('figcaption')).toEqual(['As saved in the file', 'As it opens here']);
    // Until its layers are read that says how far that is, in the second one's place.
    expect(d.texts('.shown')).toEqual(['', 'Reading layer 12 of 30']);
    expect(d.colours()).toEqual(['250,0,0']);
    d.dialog.updatePsd(report({ reading: null, ours: image(0, 0, 250) }));
    await d.shown();
    expect([d.colours(), d.texts('.shown')]).toEqual([['250,0,0', '0,0,250'], ['', '']]);
    expect(d.texts('.choice')).toEqual(['With its layersso that each can be edited', 'As one pictureexactly as saved in the file']);
    expect(d.focused()).toBe('Open');
  });

  it('says of one layer and of none what there is', async () => {
    expect((await asked(report({ layerCount: 1 }))).texts('.subtitle')).toEqual(['4000 \u00d7 3000 \u00b7 1 layer']);
    expect((await asked(report({ layerCount: 0 }))).texts('.subtitle')).toEqual(['4000 \u00d7 3000']);
  });

  it('says in the caption that they differ only where nothing else does', async () => {
    const d = await asked();
    d.dialog.updatePsd(report({ reading: null, ours: image(0, 0, 250), differs: true }));
    await d.shown();
    expect(d.texts('figcaption')).toEqual(['As saved in the file', 'As it opens here. It differs from the saved picture']);
    expect(d.spoken()).toBe('It differs from the saved picture.');
  });

  it('is on its layers, and says so once it is to be opened as one picture', async () => {
    const notes = said({ looks: ['a'], becomes: ['b'], also: ['c'] }), d = await asked(report({ reading: null, ours: image(0, 0, 250), differs: true, notes }));
    const choose = async (i: number) => {
      d.all<HTMLInputElement>('.choice input')[i].click();
      await d.shown();
      return [d.texts('figcaption'), Object.keys(d.lists()), d.all('.shown')[1].getAttribute('aria-label')];
    };
    const layers = [['As saved in the file', 'As it opens here. It differs from the saved picture'], ['Looks different', 'Becomes pixels', 'Also not kept (1)'], 'As it opens here, larger'];
    expect(await choose(1)).toEqual([
      ['As saved in the file', 'With its layers. It differs from the saved picture'],
      ['Looks different with its layers', 'Becomes pixels with its layers', 'Also not kept (1)'], 'With its layers, larger']);
    expect(await choose(0)).toEqual(layers);
    // Where that is the only way, the lists are on it.
    d.dialog.updatePsd(report({ reading: null, ways: [way('flat')], notes }));
    await d.shown();
    expect([d.texts('figcaption'), Object.keys(d.lists())]).toEqual([['As saved in the file'], ['Looks different', 'Becomes pixels', 'Also not kept (1)']]);
  });

  it('shows one picture as large as it can be while that is pressed', async () => {
    const d = await asked(report({ reading: null, ours: image(0, 0, 250) }));
    const [, ours] = d.all<HTMLButtonElement>('.shown');
    ours.click();
    await d.shown();
    expect([d.colours(), d.texts('figcaption')]).toEqual([['0,0,250'], ['As it opens here']]);
    expect(d.all('.shown')[0].getAttribute('aria-pressed')).toBe('true');
    d.all('.shown')[0].click();
    await d.shown();
    expect(d.colours()).toEqual(['250,0,0', '0,0,250']);
    // It isn't there any more: both places come back.
    d.all('.shown')[1].click();
    d.dialog.updatePsd(report({ ours: null, reading: null }));
    await d.shown();
    expect(d.texts('figcaption')).toEqual(['As saved in the file']);
  });

  it('has the lists in their order, the last one folded, each only if it has something', async () => {
    const d = await asked(report({ notes: said({ looks: ['a'], becomes: ['b'], also: ['c', 'd'] }) }));
    expect(d.lists()).toEqual({ 'Looks different': ['a'], 'Becomes pixels': ['b'], 'Also not kept (2)': [] });
    const fold = d.button('Also not kept (2)');
    expect(fold.getAttribute('aria-expanded')).toBe('false');
    fold.click();
    await d.shown();
    expect([d.lists()['Also not kept (2)'], fold.getAttribute('aria-expanded')]).toEqual([['c', 'd'], 'true']);
    d.dialog.updatePsd(report({ notes: said({ also: ['c'] }) }));
    await d.shown();
    // It is all there is to say.
    expect(d.lists()).toEqual({ 'Also not kept': ['c'] });
  });

  it('shows six lines of a list, 200 once it is unfolded, and says how many more there are', async () => {
    const d = await asked(report({ notes: said({ looks: lines(6), becomes: lines(15), also: lines(230) }) }));
    expect(Object.values(d.lists()).map(list => list.length)).toEqual([6, 6, 0]);
    await d.press('\u2026 and 9 more');
    expect(d.lists()['Becomes pixels']).toEqual(lines(15));
    await d.press('Show fewer');
    expect(d.lists()['Becomes pixels']).toHaveLength(6);
    await d.press('Also not kept (230)');
    expect(d.lists()['Also not kept (230)']).toHaveLength(200);
    expect(d.texts('.notes p')).toEqual(['\u2026 and 30 more']);
  });

  it('tells those who can\u2019t see it what is new, but not all of much', async () => {
    const d = await asked(report({ lead: 'It is large.', notes: said({ looks: ['a', 'b'], becomes: ['c'], also: ['d'] }) }));
    expect(d.spoken()).toBe('It is large. a. b. c.');
    d.dialog.progress('Reading layer 13 of 30', 0.4);
    d.dialog.updatePsd(report({ lead: 'It is large.', notes: said({ looks: ['new', 'a', 'b'], becomes: ['c'] }) }));
    await d.shown();
    expect(d.spoken()).toBe('new.');
    // Nothing new, and that stands.
    d.dialog.updatePsd(report({ lead: 'It is large.', reading: 'x', notes: said({ looks: ['new', 'a', 'b'], becomes: ['c'] }) }));
    await d.shown();
    expect(d.spoken()).toBe('new.');
    expect((await asked(report({ notes: said({ looks: lines(9) }) }))).spoken()).toBe('Line 1. Line 2. Line 3. And 6 more.');
  });
});

describe('the choice', () => {
  it('is between two cards that keys go through, and Enter opens from anywhere', async () => {
    const d = await asked(), [layers, flat] = d.all<HTMLInputElement>('input[type=radio]');
    expect([layers.checked, flat.checked, layers.name === flat.name]).toEqual([true, false, true]);
    flat.checked = true;
    flat.dispatchEvent(new Event('change'));
    await d.shown();
    expect(d.all('.choice').map(card => card.classList.contains('active'))).toEqual([false, true]);
    // What is read meanwhile leaves it chosen.
    d.dialog.updatePsd(report({ reading: null, ours: image(0, 0, 9) }));
    await d.shown();
    expect(flat.checked).toBe(true);
    await d.enter(flat);
    expect(d.answers).toEqual([way('flat')]);
    // Now it is being opened.
    expect([d.texts('h2'), d.all('.subtitle').length, d.all('[role=progressbar]').length]).toEqual([['Opening poster.psd'], 0, 1]);
    expect(d.focused()).toBe('Cancel');
  });

  it('says how large each is where one isn\u2019t the file\u2019s size', async () => {
    const d = await asked(report({ lead: 'At full size it is too much.', ways: [way('layers', 2), way('layers', 1, true), way('flat')] }));
    expect(d.texts('.report > p')).toEqual(['At full size it is too much.']);
    expect(d.texts('.choice small')).toEqual(['at half size, 2000 \u00d7 1500', 'at full size, 4000 \u00d7 3000; may not open on this device', 'at full size, 4000 \u00d7 3000']);
    // Chosen by its size, and by its kind once that isn't there any more.
    d.all<HTMLInputElement>('input')[1].dispatchEvent(new Event('change'));
    d.dialog.updatePsd(report({ ways: [way('layers', 2), way('layers', 1, true), way('flat')] }));
    await d.shown();
    expect(d.all<HTMLInputElement>('input').map(({ checked }) => checked)).toEqual([false, true, false]);
    d.dialog.updatePsd(report({ ways: [way('layers', 3), way('flat')] }));
    await d.shown();
    expect(d.all<HTMLInputElement>('input').map(({ checked }) => checked)).toEqual([true, false]);
  });

  it('is none where there is one way, with the reason', async () => {
    const d = await asked(report({ ways: [way('flat', 2)], whyOne: 'Its layers are damaged, so it can only be opened as one picture.' }));
    expect(d.all('input')).toHaveLength(0);
    expect(d.texts('.ways')).toEqual(['Its layers are damaged, so it can only be opened as one picture. It will be opened at half size, 2000 \u00d7 1500.']);
    await d.press('Open');
    expect(d.answers).toEqual([way('flat', 2)]);
  });

  it('is kept as the report comes back', async () => {
    const d = await asked();
    d.all<HTMLInputElement>('input')[1].dispatchEvent(new Event('change'));
    await d.shown();
    await d.press('Open');
    const answers: (PsdWay | null)[] = [];
    void d.dialog.askPsd(report({ lead: 'There was no room.', ways: [way('layers'), way('flat', 2)] })).then(answer => answers.push(answer));
    await d.shown();
    expect([d.texts('h2'), d.spoken(), d.focused()]).toEqual([['poster.psd'], 'There was no room.', 'Open']);
    await d.press('Open');
    expect(answers).toEqual([way('flat', 2)]);
  });

  it('is called off by *Cancel*, Escape and whatever closes the dialog', async () => {
    for (const end of [
      (d: Awaited<ReturnType<typeof asked>>) => d.button('Cancel').click(),
      (d: Awaited<ReturnType<typeof asked>>) => d.all('dialog')[0].dispatchEvent(new Event('cancel', { cancelable: true })),
      (d: Awaited<ReturnType<typeof asked>>) => d.dialog.dismiss(),
    ]) {
      const d = await asked();
      end(d);
      await d.shown();
      expect([d.answers, d.dialog.open, d.signal.aborted, d.dialog.busy]).toEqual([[null], false, true, false]);
      // Nor is anything told to it from there on.
      d.dialog.updatePsd(report());
      await d.shown();
      expect(d.all('.report')).toHaveLength(0);
      expect(await d.dialog.askPsd(report())).toBeNull();
    }
  });
});

describe('the bar while it is opened', () => {
  const share = (d: ReturnType<typeof mounted>) => d.all('[role=progressbar]')[0].getAttribute('aria-valuenow');

  it('goes on from where its layers are, and begins anew for the picture', async () => {
    for (const [as, shown] of [[0, '40'], [1, '0']] as const) {
      const d = await asked();
      d.dialog.progress('Reading layer 12 of 30', 0.4);
      d.all<HTMLInputElement>('input')[as].dispatchEvent(new Event('change'));
      await d.shown();
      await d.press('Open');
      expect(share(d)).toBe(shown);
    }
  });
});

describe('the report on a file that is open', () => {
  it('has all but the choice, and *Close* alone', async () => {
    const d = mounted();
    d.dialog.finish();
    d.dialog.showPsd(report({ ours: image(0, 0, 250), reading: null, differs: true, ways: [], lead: 'It was opened at half size, 2000 \u00d7 1500.' }));
    await d.shown();
    expect([d.dialog.open, d.dialog.busy, d.colours(), d.focused()]).toEqual([true, false, ['250,0,0', '0,0,250'], 'Close']);
    expect(d.texts('footer')).toEqual(['Close']);
    expect(d.texts('.report > p')).toEqual(['It was opened at half size, 2000 \u00d7 1500.']);
    expect(d.texts('figcaption')[1]).toContain('It differs');
    await d.enter();
    expect(d.dialog.open).toBe(false);
  });
});

describe('a failure', () => {
  it('has a button for what may help', async () => {
    const press = vi.fn(), d = await asked();
    d.dialog.fail('It is gone.', { label: 'Try again', press });
    await d.shown();
    expect([d.texts('h2'), d.texts('.error'), d.texts('footer button'), d.focused()]).toEqual([["Couldn't open poster.psd"], ['It is gone.'], ['Close', 'Try again'], 'Try again']);
    expect(d.answers).toEqual([null]);
    await d.press('Try again');
    expect([d.dialog.open, press.mock.calls.length]).toEqual([false, 1]);

    const other = mounted();
    other.dialog.fail('It is gone.', { label: 'Try again', press });
    await other.shown();
    await other.press('Close');
    other.dialog.start('b.psd');
    other.dialog.fail('It is damaged.');
    await other.shown();
    expect(other.texts('footer button')).toEqual(['Close']);
    expect(press).toHaveBeenCalledTimes(1);
  });
});
