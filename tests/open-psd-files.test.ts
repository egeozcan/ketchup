import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as loading from '../src/utils/load-part.ts';
import { isPixelLayer, type Layer } from '../src/types.ts';
import { dialogOf, drag, filesOf, type App } from './files-app.ts';
import { installPictures } from './pictures.ts';
import { limitCanvases } from './pixel-canvas.ts';
import { channelsOf, painted, plain, psdFile, type LayerSpec, type PsdSpec, type Rect } from './psd-writer.ts';
import { PAGE as PAGE_BYTES, SIDE, backendOf, installWholeApp, settle, start } from './whole-app.ts';

// PSDs in the whole app: opened by a person, and by a host, and exported.

vi.mock(import('../src/utils/load-part.ts'), async load => ({ ...await load() }));

installWholeApp();
beforeEach(() => { installPictures(); });

const PAGE: Rect = [0, 0, SIDE, SIDE], PAPER = [250, 240, 230];
const paper = plain('Paper', PAGE, PAPER);
const red = (name: string, more: LayerSpec = {}): LayerSpec => ({ ...plain(name, [10, 10, 60, 40], [200, 30, 20]), ...more });
const isRed = (x: number, y: number) => x >= 10 && x < 60 && y >= 10 && y < 40;
/** What the two look like together. */
const whole = channelsOf(PAGE, (x, y) => (isRed(x, y) ? [200, 30, 20] : PAPER));
const clean: PsdSpec = { width: SIDE, height: SIDE, layers: [paper, red('Ink')], picture: whole };
/** Its text becomes pixels, and nothing else is lost. */
const lossy: PsdSpec = { ...clean, layers: [paper, red('Title', { blocks: { TySh: [0, 1] } })] };
/** Half of its ink is missing, which only shows as it is read. */
const damaged: PsdSpec = { ...clean, layers: [paper, red('Ink', { data: { [-1]: [0, 0, ...new Array(200).fill(255)] } })] };

const called = async (spec: PsdSpec, name = 'poster.psd', type = '') => new File([await psdFile(spec)], name, { type });
const app = async () => {
  const s = await start(await backendOf());
  return { s, files: filesOf(s), ...dialogOf(s, 'open-file-dialog') };
};
type Opening = Awaited<ReturnType<typeof app>>;
/** With its report up. */
async function reported(spec: PsdSpec) {
  const a = await app();
  a.files.choose(await called(spec));
  await vi.waitFor(() => expect(a.button('Open')).toBeTruthy());
  return a;
}
const readToTheEnd = ({ text }: Opening) => vi.waitFor(() => expect(text()).not.toContain('Reading layer'));
const names = (s: App) => s.layers().map(layer => layer.name);
const pixel = (layer: Layer, x: number, y: number) => {
  if (!isPixelLayer(layer)) throw new Error('It has no pixels');
  const { data } = layer.canvas.getContext('2d')!.getImageData(x, y, 1, 1);
  return data[3] ? [...data] : [0, 0, 0, 0];
};
const noticeText = (s: App) => s.notice()?.querySelector('span')!.textContent;
const noticeButton = (s: App) => s.notice()?.querySelector<HTMLButtonElement>('.notice-action') ?? null;

describe('a PSD that a person opens', () => {
  it('opens at once if nothing is lost, chosen or dropped, whatever it is called', async () => {
    const { s, files, dialog } = await app();
    for (const [i, file] of [await called(clean), await called(clean, 'cat.png', 'image/png')].entries()) {
      await (i ? files.drop(document.body, file) : files.pick(file));
      expect(s.name()).toBe(['poster', 'cat'][i]);
      expect(names(s)).toEqual(['Paper', 'Ink']);
      expect([pixel(s.layers()[1], 10, 10), pixel(s.layers()[1], 9, 9)]).toEqual([[200, 30, 20, 255], [0, 0, 0, 0]]);
      expect(noticeText(s)).toBe(`Opened \u201c${file.name}\u201d.`);
      expect([noticeButton(s), dialog.open, s.app.canvas.getHistory()]).toEqual([null, false, []]);
    }
    expect(await s.names()).toEqual(['Untitled', 'cat', 'poster']);
  });

  it('names what doesn\u2019t show in a notice that goes by itself', async () => {
    const { s, files } = await app();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    try {
      await files.pick(await called({ ...clean, resources: { 1025: [0] } }));
      expect(noticeText(s)).toBe('Opened \u201cposter.psd\u201d. Paths aren\'t kept.');
      expect(noticeButton(s)!.textContent).toBe('What differs');
      await vi.advanceTimersByTimeAsync(10_100);
      await s.app.updateComplete;
      expect(s.notice()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows what is lost before it is a project, and opens as it is chosen', async () => {
    const a = await reported(lossy), { s, dialog, text, button, files } = a;
    expect(text()).toContain('100 \u00d7 100 \u00b7 2 layers');
    expect(text()).toContain('The text \u201cTitle\u201d becomes pixels: you can paint on it but not edit the words');
    await readToTheEnd(a);
    // They are the same, so what might make them differ isn't spoken of.
    expect(text()).not.toMatch(/differs|shade off/);
    expect(await s.names()).toEqual(['Untitled']);
    button('Open').click();
    await files.done();
    expect([s.name(), names(s), dialog.open]).toEqual(['poster', ['Paper', 'Title'], false]);
    expect(noticeText(s)).toBe('Opened \u201cposter.psd\u201d. Some of it isn\'t as it was in the file.');
  });

  it.each([
    ['text, whose edges can differ', { blocks: { TySh: [0, 1] } }, 'Soft edges of the text \u201cTitle\u201d can be a shade off', false],
    ['nothing that is known', {}, '', true],
  ])('says why its pictures differ: %s', async (_why, more, reason, isUnexplained) => {
    const picture = channelsOf(PAGE, (x, y) => (isRed(x, y) ? [20, 30, 200] : PAPER));
    const a = await reported({ ...clean, layers: [paper, red('Title', more)], picture });
    await readToTheEnd(a);
    expect(a.text()).toContain(`As it opens here${isUnexplained ? '. It differs from the saved picture' : ''}`);
    expect(a.text().includes('It differs')).toBe(isUnexplained);
    expect(a.text()).toContain(reason);
  });

  it('shows a damaged layer once it is found, though *Open* was pressed, and opens at the next', async () => {
    const { s, text, button, files, dialog } = await app(), ask = dialog.askPsd.bind(dialog);
    // Pressed as soon as it is there.
    vi.spyOn(dialog, 'askPsd').mockImplementationOnce(report => {
      const answer = ask(report);
      dialog._apply();
      return answer;
    });
    files.choose(await called({ ...damaged, layers: [damaged.layers![0], { ...damaged.layers![1], blocks: { TySh: [0, 1] } }] }));
    await vi.waitFor(() => expect(text()).toContain('The layer \u201cInk\u201d is damaged, and part of it is missing'));
    expect(text()).toMatch(/Looks different.*Becomes pixels/);
    expect(dialog.shadowRoot.querySelectorAll('canvas')).toHaveLength(2);
    expect(s.name()).toBe('Untitled');
    button('Open').click();
    await files.done();
    expect(s.name()).toBe('poster');
    expect([pixel(s.layers()[1], 10, 10), pixel(s.layers()[1], 10, 30)]).toEqual([[200, 30, 20, 255], [0, 0, 0, 0]]);
    expect(noticeText(s)).toContain('Some of it isn');
  });

  it('as one picture has the transparency that is saved in it', async () => {
    const half = channelsOf(PAGE, (x, y) => [200, 30, 20, isRed(x, y) ? 128 : 0]);
    const { s, button, files, dialog } = await reported({ ...lossy, channels: 4, isNegative: true, picture: half } as PsdSpec);
    const [, flat] = dialog.shadowRoot.querySelectorAll('input[type=radio]') as NodeListOf<HTMLInputElement>;
    flat.dispatchEvent(new Event('change'));
    button('Open').click();
    await files.done();
    expect(names(s)).toEqual(['poster']);
    expect([pixel(s.layers()[0], 10, 10), pixel(s.layers()[0], 0, 0)]).toEqual([[200, 30, 20, 128], [0, 0, 0, 0]]);
    expect(noticeText(s)).toBe('Opened \u201cposter.psd\u201d as one picture.');
  });

  it('without layers opens at once, and says what its picture loses until that is dismissed', async () => {
    const { s, files, dialog } = await app();
    await files.pick(await called({ width: SIDE, height: SIDE, mode: 4, picture: [0, 1, 2, 3].map(() => new Array(SIDE * SIDE).fill(255)) }));
    expect([s.name(), names(s), dialog.open]).toEqual(['poster', ['poster'], false]);
    expect(noticeText(s)).toBe('Opened \u201cposter.psd\u201d. Colours are approximate: this is a file for print.');
    expect(noticeButton(s)).not.toBeNull();
  });

  it.each<[string, (a: Opening) => void]>([
    ['*Cancel*', a => a.button('Cancel').click()],
    ['another project', a => a.s.context().createProject('Other', SIDE, SIDE)],
    ['the editor going', a => a.s.app.remove()],
  ])('is left at its report by %s, with everything as it was', async (_what, leave) => {
    const a = await reported(lossy), looks = a.s.looks(), before = await a.s.names();
    leave(a);
    await a.files.done();
    await vi.waitFor(() => expect(a.dialog.open).toBe(false));
    await settle();
    expect((await a.s.names()).filter(name => name !== 'Other')).toEqual(before);
    if (_what === '*Cancel*') expect([a.s.looks(), a.s.notice()]).toEqual([looks, null]);
  });

  it.each([
    ['Lab', { mode: 9, channels: 3 }, "Ketchup can't open pictures in Lab colour."],
    ['nothing in it', { layers: undefined, picture: undefined }, 'There is nothing in this file that Ketchup can read.'],
  ])('is refused with the reason: %s', async (_what, more, reason) => {
    const { s, files, text } = await app();
    await files.pick(await called({ ...clean, ...more }));
    expect(text()).toContain("Couldn't open poster.psd");
    expect(text()).toContain(reason);
    expect(await s.names()).toEqual(['Untitled']);
  });
});

describe('what differs, once it is open', () => {
  it('is shown again by the notice, with the pictures, until that goes', async () => {
    const a = await reported(lossy), { s, button, files, text, dialog } = a;
    button('Open').click();
    await files.done();
    for (let i = 0; i < 2; i++) {
      noticeButton(s)!.click();
      await dialog.updateComplete;
      expect(text()).toContain('The text \u201cTitle\u201d becomes pixels');
      expect(dialog.shadowRoot.querySelectorAll('canvas')).toHaveLength(2);
      button('Close').click();
      expect(dialog.open).toBe(false);
      expect(s.notice()).not.toBeNull();
    }
    s.notice()!.querySelector<HTMLButtonElement>('[aria-label=Dismiss]')!.click();
    await s.app.updateComplete;
    expect([s.notice(), s.app._noticeButton]).toEqual([null, null]);
  });

  it('is never shown in place of another file that is on its way', async () => {
    const { s, button, files, dialog } = await reported(lossy);
    button('Open').click();
    await files.done();
    const begin = dialog.start.bind(dialog), press = noticeButton(s)!;
    // Before anything of that shows.
    vi.spyOn(dialog, 'start').mockImplementationOnce(name => {
      const signal = begin(name);
      press.click();
      return signal;
    });
    await files.pick(await called(clean, 'next.psd'));
    expect(s.name()).toBe('next');
  });

  it('goes with its notice as another project opens', async () => {
    const { s, button, files, dialog } = await reported(lossy);
    button('Open').click();
    await files.done();
    noticeButton(s)!.click();
    await s.create('Other');
    expect([s.notice(), s.app._noticeButton, dialog.open]).toEqual([null, null, false]);
  });
});

describe('a PSD there isn\u2019t the memory for', () => {
  it('isn\u2019t one whose small pictures alone find no room beside the open drawing, which makes way once this is opened', async () => {
    const { s, files, dialog, text, button } = await app(), warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let isFull = true;
    const canvases = limitCanvases(0, () => isFull);
    files.choose(await called(lossy));
    await vi.waitFor(() => expect(button('Open')).toBeTruthy());
    await readToTheEnd({ text } as Opening);
    expect([dialog.shadowRoot.querySelectorAll('canvas[data-picture=saved]').length, canvases.refused > 1]).toEqual([1, true]);
    expect(text()).toContain('The text \u201cTitle\u201d');
    expect(text()).not.toContain('memory');
    isFull = false;
    button('Open').click();
    await files.done();
    expect([s.name(), names(s), s.app._state.documentWidth]).toEqual(['poster', ['Paper', 'Title'], SIDE]);
    expect(pixel(s.layers()[1], 10, 10)).toEqual([200, 30, 20, 255]);
    warn.mockRestore();
  });

  it('leaves the open project as it was, and is offered smaller', async () => {
    const { s, files, text, button } = await app();
    await s.create('Mine');
    s.draw(5);
    await s.save();
    const before = s.looks().split('#')[0];
    // Once it is read and opened, the open one makes way for it; still its third layer has no canvas. (At half size they aren't counted.)
    limitCanvases(2 * PAGE_BYTES, canvas => s.app._openingFile !== null && canvas.height === SIDE && canvas.dataset.picture === undefined);
    files.choose(await called({ ...clean, layers: [paper, red('Ink'), red('More')] }));
    await vi.waitFor(() => expect(text()).toContain("There wasn't enough memory to open it"));
    expect([s.name(), s.looks().split('#')[0]]).toEqual(['Mine', before]);
    expect(await s.names()).toEqual(['Mine', 'Untitled']);
    expect(text()).toContain('at half size, 50 \u00d7 50');
    button('Open').click();
    await files.done();
    expect([s.name(), names(s), s.app._state.documentWidth, s.app._state.documentHeight]).toEqual(['poster', ['Paper', 'Ink', 'More'], 50, 50]);
    expect(await s.names()).toEqual(['Mine', 'Untitled', 'poster']);
    expect(pixel(s.layers()[1], 5, 5)).toEqual([200, 30, 20, 255]);
    noticeButton(s)!.click();
    await settle();
    expect(text()).toContain('It was opened at half size, 50 \u00d7 50. There wasn\'t enough memory to open it');
  });
});

describe('the part that reads PSDs', () => {
  const fail = (isUpdated: boolean) => vi.spyOn(loading, 'loadPart').mockRejectedValueOnce(new loading.NotLoaded(isUpdated ? 'Ketchup was updated.' : 'Check your connection.', isUpdated, null));

  it('may not be there: it can be tried again', async () => {
    const { s, files, text, button } = await app();
    const load = fail(false);
    await files.pick(await called(clean));
    expect(load).toHaveBeenLastCalledWith(expect.any(Function), { purpose: 'open Photoshop files', isUpdated: false });
    expect(text()).toContain('Check your connection.');
    button('Try again').click();
    await settle();
    await files.done();
    expect(s.name()).toBe('poster');
  });

  it('or be gone after an update, for which a reload helps', async () => {
    const { s, files, button } = await app(), reload = vi.spyOn(s.app, '_reloadForUpdate').mockResolvedValue(undefined);
    s.app.updateReady();
    const load = fail(true);
    await files.pick(await called(clean));
    expect(load).toHaveBeenLastCalledWith(expect.any(Function), { purpose: 'open Photoshop files', isUpdated: true });
    expect(s.name()).toBe('Untitled');
    button('Reload').click();
    expect(reload).toHaveBeenCalled();
  });
});

describe('where a PSD may be dropped', () => {
  it('is said of one the system takes for a picture, too', async () => {
    const { s } = await app(), file = await called(clean, 'poster.psd', 'image/vnd.adobe.photoshop');
    drag('dragover', document.body, [file]);
    await s.app.updateComplete;
    expect(s.app.shadowRoot.querySelector('.drop-frame').textContent).toContain('Drop to open');
  });

  it('is nowhere in an embedded editor, or in Child Mode', async () => {
    const s = await start(), files = filesOf(s);
    await files.drop(s.app.canvas, await called(clean));
    expect(noticeText(s)).toContain('This page opens and saves the drawing');
    expect(names(s)).toEqual(['Layer 1']);

    const child = await app();
    child.s.app._state = { ...child.s.app._state, childMode: true };
    await child.files.drop(document.body, await called(clean));
    expect([child.s.name(), child.s.notice()]).toEqual(['Untitled', null]);
  });
});

describe('`openProject` with a PSD', () => {
  it('opens it with its layers, and says all that is lost', async () => {
    const s = await start();
    expect(await s.app.openProject(await called(clean))).toEqual({ notes: [] });
    expect([s.name(), names(s), s.app.modified, s.app.canvas.getHistory()]).toEqual(['poster', ['Paper', 'Ink'], false, []]);
    const text = 'The text \u201cTitle\u201d becomes pixels: you can paint on it but not edit the words.';
    expect(await s.app.openProject(new Blob([await called(lossy)]))).toEqual({ notes: [text] });
    expect(s.name()).toBe('Untitled');
    expect(await s.app.openProject(await called(damaged), { name: 'Mine' })).toEqual({ notes: ['The layer \u201cInk\u201d is damaged, and part of it is missing.'] });
    expect([s.name(), dialogOf(s, 'open-file-dialog').dialog.open]).toEqual(['Mine', false]);
  });

  it('or as one picture', async () => {
    const s = await start();
    expect(await s.app.openProject(await called(lossy), { psd: 'flat' })).toEqual({ notes: [] });
    expect([names(s), pixel(s.layers()[0], 10, 10)]).toEqual([['poster'], [200, 30, 20, 255]]);
  });

  it('rejects with the document as it was', async () => {
    const s = await start();
    s.draw(7);
    const before = [s.looks(), s.app.modified, s.name()], stop = new AbortController(), reason = new Error('Never mind');
    const none = { ...clean, picture: undefined };
    await expect(s.app.openProject(await called(none), { psd: 'flat' })).rejects.toMatchObject({ name: 'FileProblem', message: 'This file was saved without its picture.' });
    await expect(s.app.openProject(await called({ ...clean, mode: 9 }))).rejects.toMatchObject({ name: 'FileProblem', message: "Ketchup can't open pictures in Lab colour." });
    const off = s.app.openProject(await called(clean), { signal: stop.signal });
    stop.abort(reason);
    await expect(off).rejects.toBe(reason);
    vi.spyOn(loading, 'loadPart').mockRejectedValueOnce(new loading.NotLoaded('Gone', false, null));
    await expect(s.app.openProject(await called(clean))).rejects.toMatchObject({ name: 'FileProblem', message: 'Gone' });
    expect([s.looks(), s.app.modified, s.name()]).toEqual(before);
  });
});

describe('a PSD that is exported', () => {
  /** The export dialog of a drawing that was opened, on PSD; and what is downloaded. */
  async function exporting(spec: PsdSpec) {
    const { s, files } = await app(), downloads: File[] = [];
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (file: File) => { downloads.push(file); return 'blob:x'; }, revokeObjectURL: () => {} }));
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    await files.pick(await called(spec));
    s.context().saveCanvas();
    const shown = dialogOf(s, 'export-dialog'), root = shown.dialog.shadowRoot as ShadowRoot;
    await shown.dialog.updateComplete;
    root.querySelector<HTMLInputElement>('[value=psd]')!.click();
    return { s, files, ...shown, root, downloads, sized: () => vi.waitFor(() => expect(root.querySelector('.file-size')!.textContent).toMatch(/\d/)) };
  }
  const group: PsdSpec = { ...clean, layers: [paper, { name: 'Things', children: [red('Ink')] }] };

  it('opens again as the same drawing', async () => {
    const { s, files, button, downloads, sized, root } = await exporting(group);
    await sized();
    const steps = s.app.canvas.getHistory().length;
    button('Download').click();
    await vi.waitFor(() => expect(downloads).toHaveLength(1));
    await s.app.updateComplete;
    expect([downloads[0].name, downloads[0].type]).toEqual(['poster.psd', 'image/vnd.adobe.photoshop']);
    expect(noticeText(s)).toBe('Exported \u201cposter.psd\u201d. Look in your downloads.');
    expect([root.querySelector('dialog')!.open, s.app.canvas.getHistory().length]).toEqual([false, steps]);
    await files.pick(new File([downloads[0]], 'again.psd'));
    expect([s.name(), names(s)]).toEqual(['again', ['Paper', 'Ink', 'Things']]);
    expect(s.layers()[1].parent).toBe(s.layers()[2].id);
    expect([pixel(s.layers()[0], 0, 0), pixel(s.layers()[1], 10, 10), pixel(s.layers()[1], 9, 9)]).toEqual([[250, 240, 230, 255], [200, 30, 20, 255], [0, 0, 0, 0]]);
  });

  it('leads to a copy that Ketchup can go on with', async () => {
    const { s, dialog, button } = await exporting(clean);
    button('save a copy to a file').click();
    const copy = dialogOf(s, 'save-file-dialog');
    await vi.waitFor(() => expect(copy.dialog._copy).toBeTruthy());
    expect([dialog.open, copy.dialog.open]).toEqual([false, true]);
  });

  it('needs a part that may not be there, and the images don\u2019t', async () => {
    const s = await start(await backendOf()), reload = vi.spyOn(s.app, '_reloadForUpdate').mockResolvedValue(undefined);
    s.context().saveCanvas();
    const { dialog, text, button } = dialogOf(s, 'export-dialog'), root = dialog.shadowRoot as ShadowRoot;
    await dialog.updateComplete;
    vi.spyOn(loading, 'loadPart').mockRejectedValueOnce(new loading.NotLoaded('Ketchup was updated. Reload it to export as PSD.', true, null));
    root.querySelector<HTMLInputElement>('[value=psd]')!.click();
    await vi.waitFor(() => expect(text()).toContain('Reload it to export as PSD.'));
    expect(button('Download').getAttribute('aria-disabled')).toBe('true');
    button('Reload').click();
    expect(reload).toHaveBeenCalledTimes(1);
    root.querySelector<HTMLInputElement>('[value=png]')!.click();
    await dialog.updateComplete;
    expect([text().includes('Reload'), button('Download').getAttribute('aria-disabled')]).toEqual([false, 'false']);
  });
});
