import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExportDialog, type ExportSource } from '../src/components/export-dialog.ts';
import { AppToolbar } from '../src/components/app-toolbar.ts';
import { DrawingApp } from '../src/components/drawing-app.ts';
import { encodeImage, summarizePixels, type PixelSummary } from '../src/utils/export-image.ts';
import { FileProblem, TOO_LARGE_FOR_PSD } from '../src/files/file-problem.ts';
import { loadPart } from '../src/utils/load-part.ts';
import type { PixelLayer } from '../src/types.ts';
import { makeAppCanvasStub, makeCanvas, makeGroup } from './helpers.ts';

// The encoder and the pixels it is asked about are the test's: jsdom has neither.
vi.mock('../src/utils/export-image.ts', async (original) => ({
  ...await original<typeof import('../src/utils/export-image.ts')>(),
  encodeImage: vi.fn(),
  summarizePixels: vi.fn(),
  supportedExportFormats: vi.fn(() => ['png', 'jpeg', 'webp']),
}));

beforeAll(() => {
  const proto = HTMLDialogElement.prototype as any;
  if (!Object.getOwnPropertyDescriptor(proto, 'open')) {
    Object.defineProperty(proto, 'open', { get() { return this.hasAttribute('open'); }, configurable: true });
  }
  if (!proto.showModal) {
    proto.showModal = function () { this.setAttribute('open', ''); };
    proto.close = function () {
      if (!this.open) return;
      this.removeAttribute('open');
      setTimeout(() => this.dispatchEvent(new Event('close')), 0);
    };
  }
});

/** A picture as summarizePixels sees it: painted all over and not on white, but for what is given. */
const look = (seen: Partial<PixelSummary> = {}): PixelSummary => ({ opaque: true, blank: false, plain: false, white: 0, whiteEdge: false, ...seen });
/** Ink on white paper. */
const DRAWN = look({ white: 0.9, whiteEdge: true });

interface Job { options: any; cancel: ReturnType<typeof vi.fn>; done: (size?: number) => void; fail: () => void }
let jobs: Job[] = [];
let downloads: { name: string; href: string }[] = [];

beforeEach(() => {
  jobs = [];
  downloads = [];
  localStorage.clear();
  sessionStorage.clear();
  vi.mocked(encodeImage).mockImplementation((_source, options) => {
    let done!: Job['done'], fail!: Job['fail'];
    const blob = new Promise<Blob>((resolve, reject) => {
      done = (size = 1234) => resolve(new Blob([new Uint8Array(size)], { type: `image/${options.format}` }));
      fail = () => reject(new Error('no'));
    });
    const cancel = vi.fn(() => fail());
    jobs.push({ options, cancel, done, fail });
    return { blob, cancel };
  });
  vi.mocked(summarizePixels).mockReturnValue(DRAWN);
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() }));
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push({ name: this.download, href: this.href });
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

const settle = (ms = 0) => new Promise(r => setTimeout(r, ms));

function source(overrides: Partial<ExportSource> = {}) {
  return {
    project: { id: 'p1', name: 'My sketch' },
    width: 800,
    height: 600,
    layers: [{ id: 'l1', name: 'Layer 1' }, { id: 'l2', name: 'Layer 2' }],
    render: vi.fn(() => makeCanvas(800, 600)),
    psd: vi.fn(async () => ({ notes: [], write: async () => new Blob([new Uint8Array(99)], { type: 'image/vnd.adobe.photoshop' }) })),
    saveCopy: vi.fn(),
    timeLapse: vi.fn(),
    reload: vi.fn(),
    ...overrides,
  };
}

async function open(src: ExportSource = source()) {
  const dialog = document.createElement('export-dialog') as ExportDialog;
  document.body.append(dialog);
  await dialog.updateComplete;
  dialog.show(src);
  await dialog.updateComplete;
  await settle(5);
  const root = dialog.shadowRoot!;
  const $ = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  return {
    dialog, src, $,
    el: $<HTMLDialogElement>('dialog'),
    pick: async (selector: string) => { $<HTMLInputElement>(selector).click(); await dialog.updateComplete; },
    size: () => $('.file-size').textContent,
    key: (target: HTMLElement, key: string) => target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, composed: true, cancelable: true })),
  };
}

describe('export-dialog', () => {
  it('opens on the plain PNG with Download focused, and downloads it under the project name', async () => {
    const downloaded = vi.fn();
    const { dialog, $, el, src, size } = await open(source({ downloaded }));
    expect(el.open).toBe(true);
    expect(dialog.shadowRoot!.activeElement).toBe($('button.primary'));
    expect(src.render).toHaveBeenLastCalledWith('#ffffff', new Set());
    expect(jobs).toHaveLength(1);
    expect(jobs[0].options).toEqual({ width: 800, height: 600, format: 'png', quality: 90, background: '#ffffff', clearWhite: false });
    expect($('#quality')).toBeNull();
    expect(size()).toBe('…');
    jobs[0].done(84_000);
    await settle();
    expect(size()).toBe('84 KB');
    $('button.primary').click();
    await settle();
    expect(downloads).toEqual([{ name: 'My sketch.png', href: 'blob:x' }]);
    expect(downloaded).toHaveBeenCalledWith('My sketch.png');
    // The image already encoded for its size is the one written.
    expect(jobs).toHaveLength(1);
    expect(dialog.open).toBe(false);
    expect(el.open).toBe(false);
  });

  it('downloads on Enter from any field, once the image is ready, and not on Escape', async () => {
    const { dialog, $, key } = await open();
    $<HTMLInputElement>('#name').value = 'a/b.png';
    $('#name').dispatchEvent(new Event('input'));
    key($('#name'), 'Enter');
    await dialog.updateComplete;
    expect($('button.primary').textContent).toBe('Exporting…');
    expect(downloads).toHaveLength(0);
    jobs[0].done();
    await settle();
    expect(downloads[0].name).toBe('a-b.png');

    const again = await open();
    const cancel = new Event('cancel', { cancelable: true });
    again.el.dispatchEvent(cancel);
    expect(cancel.defaultPrevented).toBe(true);
    expect(again.dialog.open).toBe(false);
    expect(jobs[1].cancel).toHaveBeenCalled();
    expect(downloads).toHaveLength(1);
  });

  it('never shows the size of settings since changed', async () => {
    const { $, pick, size } = await open();
    await pick('[name=format][value=jpeg]');
    expect(jobs[0].cancel).toHaveBeenCalled();
    jobs[0].done(999_000);
    await settle();
    expect(size()).toBe('…');
    for (const quality of ['80', '70', '60']) {
      $<HTMLInputElement>('#quality').value = quality;
      $('#quality').dispatchEvent(new Event('input'));
    }
    await settle(260);
    // One encoding for the run of changes, of the last.
    expect(jobs).toHaveLength(2);
    expect(jobs[1].options).toMatchObject({ format: 'jpeg', quality: 60 });
    expect(size()).toBe('…');
    jobs[1].done(5000);
    await settle();
    expect(size()).toBe('5 KB');
  });

  it('remembers the settings of the last export, but not of a cancelled one', async () => {
    let d = await open();
    await d.pick('[name=format][value=webp]');
    await d.pick('[name=scale][value="2"]');
    await d.pick('[name=transparent]');
    d.$<HTMLInputElement>('#name').value = 'other';
    d.$('#name').dispatchEvent(new Event('input'));
    d.$('button.primary').click();
    jobs.at(-1)!.done();
    await settle();
    expect(downloads[0].name).toBe('other.webp');

    d = await open();
    expect(d.$<HTMLInputElement>('[name=format]:checked').value).toBe('webp');
    expect(d.$<HTMLInputElement>('[name=scale]:checked').value).toBe('2');
    expect(d.$<HTMLInputElement>('[name=transparent]').checked).toBe(true);
    expect(d.$<HTMLInputElement>('#name').value).toBe('other');
    expect(jobs.at(-1)!.options).toMatchObject({ width: 1600, height: 1200, format: 'webp', clearWhite: true });
    await d.pick('[name=format][value=png]');
    d.$('button.cancel').click();

    d = await open();
    expect(d.$<HTMLInputElement>('[name=format]:checked').value).toBe('webp');
  });

  it('puts JPG on white and says why it cannot be transparent, keeping the choice for the others', async () => {
    const { $, src, pick, dialog } = await open();
    await pick('[name=transparent]');
    expect(src.render).toHaveBeenLastCalledWith(null, new Set());
    await pick('[name=format][value=jpeg]');
    const box = $<HTMLInputElement>('[name=transparent]');
    expect(box.disabled).toBe(true);
    expect(box.checked).toBe(false);
    expect(dialog.shadowRoot!.textContent).toContain("JPG can't be transparent");
    expect(src.render).toHaveBeenLastCalledWith('#ffffff', new Set());
    await pick('[name=format][value=png]');
    expect($<HTMLInputElement>('[name=transparent]').checked).toBe(true);
  });

  /** What the canvases rendered without the given layers look like. */
  function pixels(byLeftOut: Record<string, Partial<PixelSummary>>) {
    const canvases = new Map<HTMLCanvasElement, string>();
    vi.mocked(summarizePixels).mockImplementation(canvas => look({ opaque: false, ...byLeftOut[canvases.get(canvas)!] }));
    return source({
      render: vi.fn((_background: string | null, leaveOut: ReadonlySet<string>) => {
        const canvas = makeCanvas(800, 600);
        canvases.set(canvas, [...leaveOut].join());
        return canvas;
      }),
    });
  }

  it('leaves out a plain paper layer from a transparent export, saying so, and puts it back when asked', async () => {
    const src = pixels({ '': DRAWN, l2: { ...DRAWN, plain: true }, l1: {} });
    const { $, pick } = await open(src);
    expect($('[name=leave-out]')).toBeNull();
    await pick('[name=transparent]');
    // No white is left to speak of.
    expect($('[name=clear-white]')).toBeNull();
    expect($<HTMLInputElement>('[name=leave-out]').checked).toBe(true);
    expect($('[name=leave-out]').parentElement!.textContent).toContain('Leave out “Layer 1”');
    expect(src.render).toHaveBeenLastCalledWith(null, new Set(['l1']));
    await pick('[name=leave-out]');
    expect(src.render).toHaveBeenLastCalledWith(null, new Set());
    expect($('.transparency').textContent).toContain('Nothing is see-through yet: “Layer 1” fills the whole picture.');
  });

  it('takes no more than a plain layer for paper: a group, or one that others are clipped to, stays', async () => {
    const src = pixels({ '': DRAWN, l2: { ...DRAWN, plain: true }, l1: {} });
    src.layers = [{ id: 'l1', name: 'Layer 1', compound: true }, src.layers[1]];
    const { $, pick } = await open(src);
    await pick('[name=transparent]');
    expect($('[name=leave-out]')).toBeNull();
    expect(src.render).toHaveBeenLastCalledWith(null, new Set());
  });

  describe('a drawing as a PSD', () => {
  /** What makes a PSD, and is told by the test how far it is. */
  function psd(notes: string[] = []) {
    const files: { signal: AbortSignal; at: (done: number, total: number) => void; done: (size?: number) => void; fail: (err: unknown) => void }[] = [];
    const load = vi.fn<ExportSource['psd']>(async () => ({
      notes,
      write: ({ signal, onProgress }) => new Promise((resolve, reject) => {
        signal!.addEventListener('abort', () => reject(signal!.reason));
        files.push({ signal: signal!, at: onProgress!, done: (size = 2_100_000) => resolve(new Blob([new Uint8Array(size)], { type: 'image/vnd.adobe.photoshop' })), fail: reject });
      }),
    }));
    return { files, load };
  }
  const missing = (isUpdated: boolean) => loadPart<never>(() => Promise.reject(new TypeError('no')), { purpose: 'export as PSD', isUpdated });
  const PSD = 'input[value="psd"]';
  const hint = 'To go on in Ketchup, save a copy to a file: that keeps everything.';
  const text = (el: Element | null) => el?.textContent!.replace(/\s+/g, ' ').trim();
  const update = async (dialog: ExportDialog) => {
    await settle();
    await dialog.updateComplete;
  };

  it('has nothing to choose but its name, says what will be different, and downloads the file whose size it shows', async () => {
    const { files, load } = psd(['“Hair” becomes one layer.', 'Another.']);
    const { dialog, $, pick, size, src } = await open(source({ psd: load }));
    expect([load.mock.calls.length, $('.notes')]).toEqual([0, null]);
    await pick(PSD);
    expect(jobs[0].cancel).toHaveBeenCalled();
    expect([$('#quality'), $('.sizes'), $('#transparent')]).toEqual([null, null, null]);
    expect([text($('.name span')), size(), text($('.facts span'))]).toEqual(['.psd', '…', '800 × 600 px']);
    // As the drawing is, with what shows through where it does.
    expect(src.render).toHaveBeenLastCalledWith(null, new Set());
    await vi.waitFor(() => expect(files).toHaveLength(1));
    await dialog.updateComplete;
    expect([...$('.notes').children].map(text)).toEqual(['“Hair” becomes one layer.', 'Another.']);
    expect(text($('.notes + .hint'))).toBe(hint);
    files[0].done();
    await update(dialog);
    expect(size()).toBe('2.1 MB');
    $('button.primary').click();
    await settle();
    expect(downloads).toEqual([{ name: 'My sketch.psd', href: 'blob:x' }]);
    expect(vi.mocked(URL.createObjectURL).mock.lastCall![0]).toHaveProperty('size', 2_100_000);
    expect([files.length, jobs.length]).toEqual([1, 1]);
    // It is the format the next time, and nothing else is.
    dialog.show(source({ psd: load }));
    await dialog.updateComplete;
    expect($<HTMLInputElement>(PSD).checked).toBe(true);
    await vi.waitFor(() => expect(files).toHaveLength(2));
    expect(jobs).toHaveLength(1);
  });

  it('goes by none of what was chosen for an image, which is there again with that', async () => {
    const { files, load } = psd();
    const { dialog, $, pick } = await open(source({ psd: load }));
    await pick('input[value="2"]');
    $<HTMLButtonElement>('.custom-size').click();
    await dialog.updateComplete;
    $<HTMLInputElement>('#width').value = '';
    $('#width').dispatchEvent(new Event('input'));
    await pick(PSD);
    await vi.waitFor(() => expect(files).toHaveLength(1));
    files[0].done(10);
    await update(dialog);
    expect([text($('.facts span')), $('.file-size').textContent]).toEqual(['800 × 600 px', '10 bytes']);
    $('button.primary').click();
    await settle();
    expect(downloads).toHaveLength(1);
    dialog.show(source({ psd: load }));
    await dialog.updateComplete;
    await pick('input[value="png"]');
    expect(text($('.facts span'))).toBe('1600 × 1200 px');
  });

  it('is written on Enter, once, telling how far it is while that is waited for', async () => {
    const { files, load } = psd();
    const { dialog, $, pick, key } = await open(source({ psd: load }));
    await pick(PSD);
    await vi.waitFor(() => expect(files).toHaveLength(1));
    files[0].at(1, 4);
    await dialog.updateComplete;
    expect(text($('button.primary'))).toBe('Download');
    key($('#name'), 'Enter');
    await dialog.updateComplete;
    expect(text($('button.primary'))).toBe('Exporting… 25%');
    files[0].at(3, 4);
    await dialog.updateComplete;
    expect(text($('button.primary'))).toBe('Exporting… 75%');
    files[0].done();
    await settle();
    expect(downloads.map(d => d.name)).toEqual(['My sketch.psd']);
    expect(files).toHaveLength(1);
  });

  it.each([
    ['closed', async ({ $ }: Awaited<ReturnType<typeof open>>) => { $('button.cancel').click(); }],
    ['another format is chosen', async ({ pick }: Awaited<ReturnType<typeof open>>) => { await pick('input[value="webp"]'); }],
  ])('is no longer written once the dialog is %s', async (_, away) => {
    const { files, load } = psd(), shown = await open(source({ psd: load }));
    await shown.pick(PSD);
    await vi.waitFor(() => expect(files).toHaveLength(1));
    expect(files[0].signal.aborted).toBe(false);
    await away(shown);
    expect(files[0].signal.aborted).toBe(true);
    await update(shown.dialog);
    expect(shown.$('.error')).toBeNull();
    expect(downloads).toEqual([]);
  });

  it('is copied as a PNG', async () => {
    vi.stubGlobal('ClipboardItem', class { constructor(readonly items: Record<string, Promise<Blob>>) {} });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      write: async ([item]: { items: Record<string, Promise<Blob>> }[]) => { await item.items['image/png']; },
    } });
    const { load } = psd();
    const { $, pick, dialog } = await open(source({ psd: load }));
    await pick(PSD);
    $('button.copy').click();
    expect(jobs.at(-1)!.options).toMatchObject({ format: 'png', width: 800, height: 600, clearWhite: false });
    jobs.at(-1)!.done();
    await update(dialog);
    expect(text($('button.copy'))).toContain('Copied');
  });

  it('leads to a copy that keeps everything', async () => {
    const { load } = psd(), src = source({ psd: load }), { dialog, $, pick } = await open(src);
    await pick(PSD);
    $<HTMLButtonElement>('.link').click();
    expect(dialog.open).toBe(false);
    expect(src.saveCopy).toHaveBeenCalledTimes(1);
  });

  it('leads to the time-lapse where there is one, from any format', async () => {
    const timeLapse = vi.fn(), { dialog, $, pick } = await open(source({ timeLapse: () => { timeLapse(dialog.open); } })), button = () => $('.time-lapse');
    expect(button()).toBeNull();
    // The recording may be read only after that.
    dialog.hasTimeLapse = true;
    await pick('input[value=jpeg]');
    expect(text(button())).toBe('Make a time-lapse video…');
    button().click();
    // The viewer is a dialog as well.
    expect([timeLapse.mock.calls, downloads.length]).toEqual([[[false]], 0]);
  });

  it('says so where what makes it can\u2019t be loaded, and tries again; the others are still to be had', async () => {
    const { files, load } = psd();
    load.mockImplementationOnce(() => missing(false));
    const { dialog, $, pick, size, key } = await open(source({ psd: load }));
    await pick(PSD);
    await vi.waitFor(() => expect($('.problem')).not.toBeNull());
    expect(text($('.problem p'))).toBe("This part of Ketchup couldn't be loaded. Check your connection and try again, or reload Ketchup.");
    expect([size(), $('.notes'), $('.link'), $('button.primary').getAttribute('aria-disabled')]).toEqual(['', null, null, 'true']);
    $('button.primary').click();
    key($('#name'), 'Enter');
    await update(dialog);
    expect([downloads.length, load.mock.calls.length, dialog.open]).toEqual([0, 1, true]);
    await pick('input[value="jpeg"]');
    expect([$('.problem'), $('button.primary').getAttribute('aria-disabled')]).toEqual([null, 'false']);
    await vi.waitFor(() => expect(jobs.at(-1)!.options.format).toBe('jpeg'));
    load.mockImplementationOnce(() => missing(false));
    await pick(PSD);
    await vi.waitFor(() => expect($('.problem')).not.toBeNull());
    expect(text($('.problem button'))).toBe('Try again');
    $('.problem button').click();
    await vi.waitFor(() => expect(files).toHaveLength(1));
    await dialog.updateComplete;
    expect([$('.problem'), text($('.hint'))]).toEqual([null, hint]);
    files[0].done();
    await update(dialog);
    expect(size()).toBe('2.1 MB');
  });

  it('asks for a reload where Ketchup has been updated meanwhile', async () => {
    const { load } = psd();
    load.mockImplementation(() => missing(true));
    const src = source({ psd: load }), { $, pick } = await open(src);
    await pick(PSD);
    await vi.waitFor(() => expect($('.problem')).not.toBeNull());
    expect(text($('.problem'))).toBe('Ketchup was updated. Reload it to export as PSD. Reload');
    $('.problem button').click();
    expect(src.reload).toHaveBeenCalledTimes(1);
  });

  it('says that a drawing is too large for one, with nothing to download', async () => {
    const { files, load } = psd(), { dialog, $, pick } = await open(source({ psd: load }));
    await pick(PSD);
    await vi.waitFor(() => expect(files).toHaveLength(1));
    files[0].fail(new FileProblem(TOO_LARGE_FOR_PSD));
    await update(dialog);
    expect([text($('.problem')), $('.problem button'), $('button.primary').getAttribute('aria-disabled')]).toEqual(['This drawing is too large for a PSD.', null, 'true']);
  });

  it.each([
    [new RangeError('no'), "There isn't enough memory to make the PSD."],
    [new Error('no'), "Couldn't make the PSD. Try again, or choose another format."],
  ])('says why it failed (%s), and is made afresh on another press', async (err, message) => {
    const { files, load } = psd(), { dialog, $, pick, size } = await open(source({ psd: load }));
    await pick(PSD);
    await vi.waitFor(() => expect(files).toHaveLength(1));
    files[0].fail(err);
    await update(dialog);
    expect([text($('.error')), size()]).toEqual([message, '']);
    $('button.primary').click();
    await vi.waitFor(() => expect(files).toHaveLength(2));
    files[1].done();
    await settle();
    expect(downloads).toHaveLength(1);
  });
});

describe('Make white see-through', () => {
    const box = ($: Awaited<ReturnType<typeof open>>['$']) => $<HTMLInputElement>('[name=clear-white]');
    const last = () => jobs.at(-1)!.options.clearWhite;

    it('is the way for a drawing on its paper, saying what goes with it', async () => {
      const src = pixels({ '': DRAWN, l2: DRAWN, l1: { blank: true } });
      const { $, pick } = await open(src);
      await pick('[name=transparent]');
      expect($('[name=leave-out]')).toBeNull();
      expect(box($).checked).toBe(true);
      expect($('.transparency').textContent).toContain('White inside the drawing goes too, and pale colours turn partly see-through.');
      await settle(220);
      expect(jobs.at(-1)!.options).toMatchObject({ background: '#ffffff', clearWhite: true });
      expect(src.render).toHaveBeenLastCalledWith(null, new Set());
      const renders = vi.mocked(src.render).mock.calls.length;
      await pick('[name=clear-white]');
      expect($('.transparency').textContent).toContain('Nothing is see-through yet: “Layer 1” fills the whole picture.');
      await settle(220);
      expect(last()).toBe(false);
      // The picture itself is the same.
      expect(src.render).toHaveBeenCalledTimes(renders);
      await pick('[name=clear-white]');
      // On white after all.
      await pick('[name=transparent]');
      await settle(220);
      expect(jobs.at(-1)!.options).toMatchObject({ background: '#ffffff', clearWhite: false });
    });

    it('starts unticked where the edge is not paper', async () => {
      const { $, pick } = await open(pixels({ '': { opaque: true, white: 0.3 }, l2: { opaque: true, white: 0.3 }, l1: { blank: true } }));
      await pick('[name=transparent]');
      expect(box($).checked).toBe(false);
    });

    it('comes first for a drawn-on layer that could also be left out', async () => {
      const { $, pick } = await open(pixels({ '': DRAWN, l2: DRAWN, l1: {} }));
      await pick('[name=transparent]');
      expect($<HTMLInputElement>('[name=leave-out]').checked).toBe(false);
      expect(box($).checked).toBe(true);
    });

    it('is only offered for white that remains without the paper', async () => {
      const { $, pick } = await open(pixels({ '': DRAWN, l2: { ...DRAWN, plain: true }, l1: { white: 0.2 } }));
      await pick('[name=transparent]');
      expect($<HTMLInputElement>('[name=leave-out]').checked).toBe(true);
      expect(box($).checked).toBe(false);
    });

    it('is only offered where a drawing on white has see-through areas already', async () => {
      const { $ } = await open(pixels({ '': { ...DRAWN, opaque: false } }));
      expect($<HTMLInputElement>('[name=transparent]').checked).toBe(true);
      expect(box($).checked).toBe(false);
      expect(last()).toBe(false);
    });

    it('goes for a layer over the paper that fills the picture too, where leaving out does nothing', async () => {
      const { $, pick } = await open(pixels({ '': DRAWN, l2: { ...DRAWN, plain: true }, l1: DRAWN }));
      await pick('[name=transparent]');
      expect($('[name=leave-out]')).toBeNull();
      expect(box($).checked).toBe(true);
    });

    it('as chosen by hand is kept for that project only', async () => {
      const src = () => pixels({ '': DRAWN, l2: DRAWN, l1: {} });
      let d = await open(src());
      await d.pick('[name=transparent]');
      await d.pick('[name=clear-white]');
      await d.pick('[name=leave-out]');
      d.$('button.primary').click();
      jobs.at(-1)!.done();
      await settle();
      d = await open(src());
      expect(box(d.$).checked).toBe(false);
      expect(d.$<HTMLInputElement>('[name=leave-out]').checked).toBe(true);
      d = await open({ ...src(), project: { id: 'p2', name: 'Other' } });
      await d.pick('[name=transparent]');
      expect(box(d.$).checked).toBe(true);
      expect(d.$<HTMLInputElement>('[name=leave-out]').checked).toBe(false);
    });

    it('takes no white in another project unasked, but does again in the one it was done in', async () => {
      const src = () => pixels({ '': DRAWN, l2: DRAWN, l1: { blank: true } });
      let d = await open(src());
      await d.pick('[name=transparent]');
      d.$('button.primary').click();
      jobs.at(-1)!.done();
      await settle();
      d = await open({ ...src(), project: { id: 'p2', name: 'Other' } });
      expect(d.$<HTMLInputElement>('[name=transparent]').checked).toBe(false);
      expect(last()).toBe(false);
      d.$('button.primary').click();
      jobs.at(-1)!.done();
      await settle();
      d = await open(src());
      expect(d.$<HTMLInputElement>('[name=transparent]').checked).toBe(true);
      expect(last()).toBe(true);
    });
  });

  it('cannot be transparent where it is painted all over and not on white, and says so', async () => {
    localStorage.setItem('ketchup-export', '{"transparent":true}');
    const painted = () => pixels({ '': look(), l2: look(), l1: { blank: true } });
    const { $, src } = await open(painted());
    const box = $<HTMLInputElement>('[name=transparent]');
    expect([box.checked, box.disabled]).toEqual([false, true]);
    expect($('.transparency').textContent).toContain('Nothing can be made see-through: the whole picture is painted, and not on white.');
    expect(src.render).toHaveBeenLastCalledWith('#ffffff', new Set());
    // What is remembered for other drawings stays.
    jobs[0].done();
    $('button.primary').click();
    await settle();
    expect((await open()).$<HTMLInputElement>('[name=transparent]').checked).toBe(true);
  });

  it('exporting a drawing it does nothing for leaves the remembered setting as it is', async () => {
    localStorage.setItem('ketchup-export', '{"transparent":true}');
    const { $ } = await open(pixels({ '': look({ white: 0.3 }), l2: look({ white: 0.3 }), l1: { blank: true } }));
    expect($<HTMLInputElement>('[name=transparent]').checked).toBe(false);
    jobs[0].done();
    $('button.primary').click();
    await settle();
    expect(JSON.parse(localStorage.getItem('ketchup-export')!).transparent).toBe(true);
    expect((await open()).$<HTMLInputElement>('[name=transparent]').checked).toBe(true);
  });

  it('does not carry a choice about white over once the drawing has see-through areas', async () => {
    let d = await open(pixels({ '': look({ white: 0.3 }), l2: look({ white: 0.3 }), l1: { blank: true } }));
    await d.pick('[name=transparent]');
    await d.pick('[name=clear-white]');
    d.$('button.primary').click();
    jobs.at(-1)!.done();
    await settle();
    d = await open(pixels({ '': { opaque: false, white: 0.3 } }));
    expect(d.$<HTMLInputElement>('[name=clear-white]').checked).toBe(false);
  });

  it('does not start ticked, as last time, where that alone would do nothing', async () => {
    localStorage.setItem('ketchup-export', '{"transparent":true}');
    const { $, pick } = await open(pixels({ '': look({ white: 0.3 }), l2: look({ white: 0.3 }), l1: { blank: true } }));
    const box = $<HTMLInputElement>('[name=transparent]');
    expect([box.checked, box.disabled]).toEqual([false, false]);
    await pick('[name=transparent]');
    expect($('[name=clear-white]')).not.toBeNull();
  });

  describe('of a drawing with see-through areas', () => {
    beforeEach(() => {
      vi.mocked(summarizePixels).mockReturnValue(look({ opaque: false }));
    });

    it('keeps them unless told not to, saying when they are filled', async () => {
      const { $, src, pick, dialog } = await open();
      const text = () => dialog.shadowRoot!.textContent!;
      expect(vi.mocked(src.render).mock.calls[0]).toEqual([null, new Set(), 1024]);
      expect($<HTMLInputElement>('[name=transparent]').checked).toBe(true);
      expect(jobs[0].options.background).toBeNull();
      expect(text()).not.toContain('filled with white');
      await pick('[name=transparent]');
      expect(text()).toContain('See-through areas will be filled with white.');
      await pick('[name=format][value=jpeg]');
      expect(text()).toContain("JPG can't be transparent: see-through areas will be filled with white. Choose PNG or WebP to keep them.");
      await pick('[name=format][value=png]');
      expect($<HTMLInputElement>('[name=transparent]').checked).toBe(false);
    });

    it('remembers an untick for such drawings only, and is not itself remembered for opaque ones', async () => {
      const exported = async (d: Awaited<ReturnType<typeof open>>) => {
        d.$('button.primary').click();
        jobs.at(-1)!.done();
        await settle();
      };
      const see = (opaque: boolean) => vi.mocked(summarizePixels).mockReturnValue(opaque ? DRAWN : look({ opaque }));
      const ticked = (d: Awaited<ReturnType<typeof open>>) => d.$<HTMLInputElement>('[name=transparent]').checked;
      // Exported transparent by itself: an opaque drawing after it isn't.
      await exported(await open());
      see(true);
      let d = await open();
      expect(ticked(d)).toBe(false);
      await d.pick('[name=transparent]');
      await exported(d);
      see(false);
      d = await open();
      expect(ticked(d)).toBe(true);
      await d.pick('[name=transparent]');
      await exported(d);
      expect(ticked(await open())).toBe(false);
      see(true);
      expect(ticked(await open())).toBe(true);
    });
  });

  describe('Custom size', () => {
    const type = async (d: Awaited<ReturnType<typeof open>>, id: string, value: string) => {
      const input = d.$<HTMLInputElement>(id);
      input.value = value;
      input.dispatchEvent(new Event('input'));
      await d.dialog.updateComplete;
    };

    it('takes either side, the other following', async () => {
      let d = await open();
      await d.pick('[name=scale][value="2"]');
      d.$('button.custom-size').click();
      await settle();
      expect(d.$<HTMLInputElement>('#width').value).toBe('1600');
      expect(d.$('[name=scale]:checked')).toBeNull();
      expect(d.dialog.shadowRoot!.activeElement).toBe(d.$('#width'));
      await type(d, '#width', '500');
      expect(d.$<HTMLInputElement>('#height').value).toBe('375');
      await type(d, '#height', '1001');
      expect(d.$<HTMLInputElement>('#width').value).toBe('1335');
      expect(d.$('.facts').textContent).toContain('1335 × 1001 px');
      d.$('button.primary').click();
      expect(jobs.at(-1)!.options).toMatchObject({ width: 1335, height: 1001 });
      jobs.at(-1)!.done();
      await settle();
      expect(downloads).toHaveLength(1);
    });

    it('is offered again for that project, unless the document has another shape or it no longer fits', async () => {
      const exported = async (d: Awaited<ReturnType<typeof open>>) => {
        d.$('button.primary').click();
        jobs.at(-1)!.done();
        await settle();
      };
      const chosen = (d: Awaited<ReturnType<typeof open>>) => d.$<HTMLInputElement>('#height')?.value ?? `${d.$<HTMLInputElement>('[name=scale]:checked').value}x`;
      let d = await open();
      await d.pick('[name=scale][value="2"]');
      d.$('button.custom-size').click();
      await settle();
      await type(d, '#height', '1001');
      await exported(d);
      d = await open();
      expect([d.$<HTMLInputElement>('#width').value, chosen(d)]).toEqual(['1335', '1001']);
      expect(jobs.at(-1)!.options).toMatchObject({ width: 1335, height: 1001 });
      // Renamed, or with its image resized, it is the same drawing.
      expect(chosen(await open(source({ project: { id: 'p1', name: 'Renamed' }, width: 1600, height: 1200 })))).toBe('1001');
      expect(chosen(await open(source({ width: 600, height: 800 })))).toBe('1x');
      // Another project has the scale chosen last.
      expect(chosen(await open(source({ project: { id: 'p2', name: 'My sketch' } })))).toBe('2x');
      sessionStorage.setItem('ketchup-export-projects', '{"p1":{"size":{"side":"width","width":40000,"height":30000}}}');
      expect(chosen(await open())).toBe('1x');
      // A scale chosen instead ends it.
      sessionStorage.setItem('ketchup-export-projects', '{"p1":{"size":{"side":"width","width":400,"height":300}}}');
      d = await open();
      await d.pick('[name=scale][value="3"]');
      await exported(d);
      expect(chosen(await open())).toBe('3x');
    });

    it('says what is wrong with it and exports nothing until it is right', async () => {
      const d = await open();
      d.$('button.custom-size').click();
      await settle();
      const count = jobs.length;
      for (const [id, value, says] of [
        ['#width', '', 'Enter a width'], ['#width', '0', 'at least 1'], ['#height', '99999', 'at most 16384'],
        // The side that follows is the one past the limit.
        ['#height', '14000', '18667 × 14000 can\'t be made: the longest side can be at most 16384 px.'],
      ]) {
        await type(d, id, value);
        expect(d.$('#size-problem').textContent).toContain(says);
        expect(d.$(id).getAttribute('aria-invalid')).toBe('true');
        expect(d.size()).toBe('');
        d.$('button.primary').click();
        d.key(d.$(id), 'Enter');
        d.$('button.copy').click();
        expect(d.dialog.shadowRoot!.activeElement).toBe(d.$(id));
      }
      await settle(220);
      expect(jobs).toHaveLength(count);
      expect(downloads).toHaveLength(0);
      await d.pick('[name=scale][value="1"]');
      expect(d.$('#width')).toBeNull();
      expect(d.size()).toBe('…');
    });
  });

  it('ignores an Enter still held from the button that opened it, and one that ends an IME composition', async () => {
    const { $ } = await open();
    jobs[0].done();
    await settle();
    const enter = (target: HTMLElement, init: KeyboardEventInit) => {
      const e = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...init });
      target.dispatchEvent(e);
      return e.defaultPrevented;
    };
    // Prevented on the button too: it would click it.
    expect(enter($('button.primary'), { repeat: true })).toBe(true);
    enter($('#name'), { keyCode: 229 } as KeyboardEventInit);
    enter($('#name'), { isComposing: true });
    await settle();
    expect(downloads).toHaveLength(0);
    enter($('#name'), {});
    await settle();
    expect(downloads).toHaveLength(1);
  });

  it('disables sizes past the limits with the reason, falling back from a remembered one', async () => {
    localStorage.setItem('ketchup-export', JSON.stringify({ scale: 3 }));
    const { $, dialog } = await open(source({ width: 9000, height: 100 }));
    expect($<HTMLInputElement>('[name=scale]:checked').value).toBe('1');
    expect($<HTMLInputElement>('[name=scale][value="2"]').disabled).toBe(true);
    expect($<HTMLInputElement>('[name=scale][value="0.5"]').disabled).toBe(false);
    expect(dialog.shadowRoot!.textContent).toContain("2× and 3× aren't available: the longest side can be at most 16384 px.");
  });

  it('says when an image could not be made, and tries again', async () => {
    const { $, dialog, size } = await open();
    jobs[0].fail();
    await settle();
    expect($('.error').textContent).toContain("Couldn't make this image");
    expect(size()).toBe('');
    $('button.primary').click();
    await settle();
    expect(jobs).toHaveLength(2);
    expect($('.error')).toBeNull();
    jobs[1].fail();
    await settle();
    expect($('.error')).not.toBeNull();
    expect(dialog.open).toBe(true);
    expect(downloads).toHaveLength(0);
  });

  it('exports nothing once dismissed while the image was being made', async () => {
    const { dialog, $ } = await open();
    $('button.primary').click();
    dialog.dismiss();
    jobs[0].done();
    await settle();
    expect(downloads).toHaveLength(0);
    expect(dialog.open).toBe(false);
  });

  it('keeps its keys from the app and gives focus back', async () => {
    const before = document.createElement('button');
    document.body.append(before);
    before.focus();
    const { el, $, key, dialog } = await open();
    const heard = vi.fn();
    document.body.addEventListener('keydown', heard);
    for (const k of ['Escape', 'b', 'Delete']) key($('#name'), k);
    key(el, 'b');
    expect(heard).not.toHaveBeenCalled();
    dialog.dismiss();
    expect(document.activeElement).toBe(before);
  });

  describe('Copy image', () => {
    let written: any[];
    beforeEach(() => {
      written = [];
      vi.stubGlobal('ClipboardItem', class { constructor(public items: Record<string, Promise<Blob>>) {} });
    });
    const clipboard = (write: (items: any[]) => Promise<void>) =>
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { write } });

    it('writes a PNG at the chosen size within the press, whatever the format', async () => {
      clipboard(async (items) => { written = items; await items[0].items['image/png']; });
      const { $, pick, dialog } = await open();
      await pick('[name=format][value=jpeg]');
      await pick('[name=scale][value="0.5"]');
      $('button.copy').click();
      // Asked for before the image exists (Safari's rule).
      expect(written).toHaveLength(1);
      const job = jobs.at(-1)!;
      expect(job.options).toMatchObject({ width: 400, height: 300, format: 'png', background: '#ffffff' });
      job.done();
      await settle();
      await dialog.updateComplete;
      expect($('button.copy').textContent).toContain('Copied');
      expect(dialog.open).toBe(true);
    });

    it('explains a refusal', async () => {
      clipboard(() => Promise.reject(new DOMException('no', 'NotAllowedError')));
      const { $ } = await open();
      $('button.copy').click();
      await settle();
      expect($('.error').textContent).toContain("didn't allow copying");
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
      $('button.copy').click();
      await settle();
      expect($('.error').textContent).toContain("can't copy images");
    });
  });

  it('offers Share only on touch devices that take files, and lets the user back out of it', async () => {
    expect((await open()).$('button.share')).toBeNull();
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const share = vi.fn().mockRejectedValueOnce(new DOMException('', 'AbortError')).mockResolvedValue(undefined);
    Object.assign(navigator, { canShare: () => true, share });
    try {
      const { $, dialog } = await open();
      jobs.at(-1)!.done();
      $('button.share').click();
      await settle();
      expect(share.mock.calls[0][0].files[0].name).toBe('My sketch.png');
      expect($('.error')).toBeNull();
      expect(dialog.open).toBe(true);
      $('button.share').click();
      await settle();
      expect(dialog.open).toBe(false);
    } finally {
      delete (navigator as any).canShare;
      delete (navigator as any).share;
    }
  });
});

describe('the file name typed', () => {
  const type = (input: HTMLInputElement, value: string) => {
    input.value = value;
    input.dispatchEvent(new Event('input'));
  };
  const nameFor = async (project: ExportSource['project']) => (await open(source({ project }))).$<HTMLInputElement>('#name').value;
  const download = async (name: string, project = { id: 'p1', name: 'My sketch' }) => {
    const { $ } = await open(source({ project }));
    type($<HTMLInputElement>('#name'), name);
    jobs.at(-1)!.done();
    $('button.primary').click();
    await settle();
  };

  it('is offered again for that project only, until the project is renamed', async () => {
    await download('my pic.png');
    expect(downloads.at(-1)!.name).toBe('my pic.png');
    expect(await nameFor({ id: 'p1', name: 'My sketch' })).toBe('my pic');
    expect(await nameFor({ id: 'p2', name: 'My sketch' })).toBe('My sketch');
    expect(await nameFor({ id: 'p1', name: 'Renamed' })).toBe('Renamed');
    expect(await nameFor(null)).toBe('drawing');
  });

  it('is forgotten when cleared or put back to the project\'s', async () => {
    for (const name of ['', 'My sketch']) {
      await download('my pic');
      await download(name);
      expect(sessionStorage.getItem('ketchup-export-projects')).toBe('{"p1":{}}');
      expect(await nameFor({ id: 'p1', name: 'My sketch' })).toBe('My sketch');
    }
  });

  it('is not kept from an export that was cancelled, nor read from a damaged entry', async () => {
    const { dialog, $ } = await open();
    type($<HTMLInputElement>('#name'), 'my pic');
    dialog.dismiss();
    expect(await nameFor({ id: 'p1', name: 'My sketch' })).toBe('My sketch');
    for (const stored of ['{', 'null', '{"p1":"x"}', '{"p1":{"projectName":"My sketch","fileName":3,"size":7,"leftOut":1,"clearWhite":"no"}}']) {
      sessionStorage.setItem('ketchup-export-projects', stored);
      expect(await nameFor({ id: 'p1', name: 'My sketch' }), stored).toBe('My sketch');
    }
  });
});

describe('the app and the export dialog', () => {
  function app() {
    const el = new DrawingApp();
    const stub = makeAppCanvasStub();
    Object.defineProperty(el, 'canvas', { configurable: true, value: stub });
    const dialog = { show: vi.fn(), dismiss: vi.fn(), open: false };
    Object.defineProperty(el, '_exportDialog', { configurable: true, value: dialog });
    return { el: el as any, stub, dialog };
  }

  it('opens it with the visible layers, after typed text went in, and leaves a float and a crop alone', () => {
    const { el, stub, dialog } = app();
    const [layer] = el._state.layers;
    el._state = { ...el._state, layers: [layer, { ...layer, id: 'hidden', visible: false }] };
    el._buildContextValue().saveCanvas();
    // A stroke another finger is drawing is in it too.
    expect(stub.finishStroke.mock.invocationCallOrder[0]).toBeLessThan(dialog.show.mock.invocationCallOrder[0]);
    expect(stub.commitPendingText.mock.invocationCallOrder[0]).toBeLessThan(dialog.show.mock.invocationCallOrder[0]);
    const src = dialog.show.mock.calls[0][0] as ExportSource;
    expect(src).toMatchObject({ width: 800, height: 600, layers: [{ id: layer.id, name: layer.name }] });
    const leaveOut = new Set([layer.id]);
    src.render(null, leaveOut, 1024);
    expect(stub.renderFlattened).toHaveBeenLastCalledWith(null, leaveOut, 1024);
    expect(stub.saveCanvas).not.toHaveBeenCalled();
    expect(stub.finishWork).not.toHaveBeenCalled();
    expect(stub.commitTransform).not.toHaveBeenCalled();
  });

  it('lists the stack\'s top level, saying which of it is more than a layer of pixels', () => {
    const { el, dialog } = app();
    const [layer] = el._state.layers as PixelLayer[], own = (id: string, rest: Partial<PixelLayer> = {}) => ({ ...layer, id, name: id, ...rest });
    el._state = { ...el._state, layers: [
      own('paper'), own('base'), own('over', { clipped: true }), own('alone'), own('unseen', { clipped: true, visible: false }),
      own('inside', { parent: 'group' }), makeGroup('group'), makeGroup('hidden', { visible: false }),
    ] };
    el._buildContextValue().saveCanvas();
    const { layers } = dialog.show.mock.calls[0][0] as ExportSource;
    expect(layers.map(({ id, compound }) => `${id}${compound ? ' +' : ''}`)).toEqual(['paper', 'base +', 'alone', 'group +']);
  });

  it('opens on Ctrl/Cmd+Shift+E, but not embedded, in Child Mode or while keys are ignored', () => {
    const press = (el: any, init: KeyboardEventInit = {}) => {
      const e = new KeyboardEvent('keydown', { key: 'E', ctrlKey: true, shiftKey: true, cancelable: true, ...init });
      el._onKeyDown(e);
      return e.defaultPrevented;
    };
    const { el, dialog } = app();
    expect(press(el)).toBe(true);
    expect(press(el, { ctrlKey: false, metaKey: true })).toBe(true);
    expect(dialog.show).toHaveBeenCalledTimes(2);
    press(el, { repeat: true });
    press(el, { shiftKey: false, key: 'e' });
    press(el, { altKey: true });
    el._readOnly = true;
    press(el);
    el._readOnly = false;
    el._state = { ...el._state, childMode: true };
    expect(press(el)).toBe(false);
    el._state = { ...el._state, childMode: false };
    el.embedded = true;
    expect(press(el)).toBe(false);
    expect(dialog.show).toHaveBeenCalledTimes(2);
    expect(el._state.activeTool).toBe('pencil');
  });

  describe('Ctrl/Cmd+S', () => {
    const press = (target: EventTarget, init: KeyboardEventInit = {}) => {
      const e = new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, composed: true, cancelable: true, ...init });
      target.dispatchEvent(e);
      return e.defaultPrevented;
    };
    /** With the app's own listeners, but not started: no storage, nothing rendered. */
    function listening() {
      const made = app();
      made.el.addEventListener('keydown', made.el._onKeyDownCapture, true);
      made.el.addEventListener('keydown', made.el._onKeyDown);
      const inside = <T extends HTMLElement>(node: T): T => {
        (made.el.shadowRoot ?? made.el.attachShadow({ mode: 'open' })).append(node);
        return node;
      };
      return { ...made, inside };
    }

    it('opens it, from a text field too, once for a held key', () => {
      const { el, dialog, inside } = listening();
      expect(press(el)).toBe(true);
      expect(press(el, { ctrlKey: false, metaKey: true, key: 'S' })).toBe(true);
      expect(press(inside(document.createElement('textarea')))).toBe(true);
      expect(dialog.show).toHaveBeenCalledTimes(3);
      expect(press(el, { repeat: true })).toBe(true);
      expect(dialog.show).toHaveBeenCalledTimes(3);
    });

    it('lets a value typed in a panel reach the canvas first', async () => {
      const { el, stub, dialog, inside } = listening();
      let canvasKnows!: () => void;
      Object.assign(stub, { updateComplete: new Promise<void>(done => { canvasKnows = done; }) });
      Object.defineProperties(el, { updateComplete: { value: Promise.resolve() }, isConnected: { value: true } });
      const field = inside(document.createElement('input'));
      field.type = 'number';
      expect(press(field)).toBe(true);
      await new Promise(done => setTimeout(done));
      expect(dialog.show).not.toHaveBeenCalled();
      canvasKnows();
      await vi.waitFor(() => expect(dialog.show).toHaveBeenCalledTimes(1));
      // Not once the tab has gone read-only meanwhile.
      press(field);
      el._readOnly = true;
      await new Promise(done => setTimeout(done));
      expect(dialog.show).toHaveBeenCalledTimes(1);
    });

    it('goes by the letter, or the key where the layout has no Latin ones', () => {
      const { el, dialog } = listening();
      expect(press(el, { key: '\u044b', code: 'KeyS' })).toBe(true);
      expect(dialog.show).toHaveBeenCalledTimes(1);
      // Another letter there, and other shortcuts.
      expect(press(el, { key: 'p', code: 'KeyS' })).toBe(false);
      expect(press(el, { altKey: true })).toBe(false);
      expect(dialog.show).toHaveBeenCalledTimes(1);
    });

    it('only keeps it from the browser in Child Mode, while keys are ignored and in dialogs', () => {
      const { el, stub, dialog, inside } = listening();
      el._state = { ...el._state, childMode: true };
      expect(press(el)).toBe(true);
      el._state = { ...el._state, childMode: false };
      for (const flag of ['_readOnly', '_switching', '_replacing']) {
        el[flag] = true;
        expect(press(el), flag).toBe(true);
        el[flag] = false;
      }
      const question = inside(document.createElement('dialog'));
      question.showModal();
      expect(press(question.appendChild(document.createElement('button')))).toBe(true);
      // One that keeps its keys, as this dialog, forms and questions do.
      const keeps = inside(document.createElement('div'));
      keeps.addEventListener('keydown', e => e.stopPropagation());
      expect(press(keeps)).toBe(true);
      expect(dialog.show).not.toHaveBeenCalled();
      expect(stub.saveCanvas).not.toHaveBeenCalled();
    });
  });

  it('downloads at once in Child Mode', () => {
    const { el, stub, dialog } = app();
    el._state = { ...el._state, childMode: true };
    el._buildContextValue().saveCanvas();
    expect(stub.saveCanvas).toHaveBeenCalledTimes(1);
    expect(dialog.show).not.toHaveBeenCalled();
  });

  it('dismisses it when the document goes read-only, switches or is replaced', () => {
    for (const flag of ['_readOnly', '_handingOver', '_switching', '_replacing']) {
      const { el, dialog } = app();
      el[flag] = true;
      el.updated(new Map([[flag, false]]));
      expect(dialog.dismiss, flag).toHaveBeenCalled();
    }
    const { el, dialog } = app();
    el._markSaved();
    expect(dialog.dismiss).toHaveBeenCalled();
  });

  it('names the button for what it does', () => {
    const label = (embedded: boolean, childMode: boolean) => {
      const toolbar = new AppToolbar();
      Object.defineProperty(toolbar, 'ctx', { configurable: true, value: { embedded, state: { childMode } } });
      return (toolbar as any)._saveLabel;
    };
    expect(label(false, false)).toBe('Export…');
    expect(label(false, true)).toBe('Export as PNG');
    expect(label(true, false)).toBe('Save');
  });
});
