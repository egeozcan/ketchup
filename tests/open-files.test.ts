import type { CSSResult } from 'lit';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfirmDialog } from '../src/components/confirm-dialog.ts';
import { DrawingApp } from '../src/components/drawing-app.ts';
import { OpenFileDialog } from '../src/components/open-file-dialog.ts';
import { TimeLapseDialog } from '../src/components/time-lapse-dialog.ts';
import { readPictureFile } from '../src/files/open-file.ts';
import { StorageQuotaError } from '../src/storage/errors.ts';
import type { PixelLayer } from '../src/types.ts';
import type { SerializedPixelLayer } from '../src/utils/storage-serialization.ts';
import * as canvasHelpers from '../src/utils/canvas-helpers.ts';
import { HeldBlobs } from '../src/utils/project-contents.ts';
import { freshTools, toolSettingsRecord } from '../src/utils/tool-settings-record.ts';
import { ownBrush } from './contents.ts';
import { dialogOf, drag, fileOf, filesOf, picture, press, project, type App } from './files-app.ts';
import { avif, big, frame, jpeg, little, of, segment, text } from './picture-headers.ts';
import { installPictures, png } from './pictures.ts';
import { SIDE, backendOf, installWholeApp, settle, start } from './whole-app.ts';

// Files opened by the person: from the file chooser, dropped, and from the
// system, in the whole app.

installWholeApp();
let decode: ReturnType<typeof installPictures>;
beforeEach(() => { decode = installPictures(); });

const app = async () => {
  const s = await start(await backendOf());
  return { s, files: filesOf(s) };
};
/** Everything there is of the open project, the list and storage, to see that it is as it was. */
const all = async (s: App) => ({
  name: s.name(), looks: s.looks(), names: await s.names(), blobs: [...(await s.app._backend.blobs.listRefs?.() ?? [])].sort(), listed: s.app._projectList.map((p: { name: string }) => p.name),
});
const loadImage = (image: HTMLCanvasElement | null) => vi.spyOn(canvasHelpers, 'loadImage').mockImplementation(async () => {
  if (!image) throw new Error('No picture');
  return Object.assign(image, { naturalWidth: image.width, naturalHeight: image.height }) as unknown as HTMLImageElement;
});
const canvasOf = (width: number, height: number) => {
  const canvas = document.createElement('canvas');
  Object.assign(canvas, { width, height });
  canvas.getContext('2d')!.putImageData(new ImageData(width, height), 0, 0);
  return canvas;
};
const places: [string, (s: App) => EventTarget][] = [
  ['the canvas', s => s.app.canvas.mainCanvas],
  ['a panel', s => s.app.shadowRoot.querySelector('layers-panel')],
  ['the toolbar', s => s.app.shadowRoot.querySelector('app-toolbar')],
  ['what is beside the app', () => document.body],
];

it.each([
  ['a notice', DrawingApp, '.notices span'], ['a screen over the drawing', DrawingApp, '.read-only'], ['a question', ConfirmDialog, 'p'],
])('%s breaks within a name that has no spaces, or its buttons would be off a phone\u2019s screen', (_what, { styles }, selector) => {
  // (jsdom lays nothing out: that they are on it was looked at in a browser.)
  const { cssText } = styles as CSSResult, at = cssText.indexOf(`\n    ${selector} {`);
  expect(at).toBeGreaterThan(0);
  expect(cssText.slice(at, cssText.indexOf('}', at))).toContain('overflow-wrap: anywhere;');
});

it('is open once it is on the canvas, though the list can\u2019t be read then', async () => {
  const { s, files } = await app(), dialog = s.app.shadowRoot.querySelector('open-file-dialog'), fail = vi.spyOn(dialog, 'fail'), warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const file = await fileOf(await project('Dragon', 2)), list = vi.spyOn(s.app._backend.projects, 'list').mockRejectedValue(new Error('Just now not'));
  await files.pick(file);
  expect(list).toHaveBeenCalled();
  list.mockRestore();
  expect([s.name(), s.layers().length, s.notice()!.querySelector('span')!.textContent]).toEqual(['Dragon', 2, 'Opened \u201cDragon\u201d.']);
  expect(fail).not.toHaveBeenCalled();
  expect(s.app._projectList.map(({ name }: { name: string }) => name)).toEqual(['Dragon', 'Untitled']);
  warn.mockRestore();
});

describe('what a file is, whatever its name and type say', () => {
  const brushes = new File([of(big(6, 2), big(2, 2), text('8BIMsamp'))], 'Leaves.abr');

  it.each(places)('a project dropped on %s opens as one of its own', async (_where, on) => {
    const { s, files } = await app();
    await files.drop(on(s), await fileOf(await project('Dragon', 2), 'whatever.bin'));
    expect(s.name()).toBe('Dragon');
    expect(s.layers()).toHaveLength(2);
    expect(await s.names()).toEqual(['Dragon', 'Untitled']);
    expect(s.app._projectList[0].name).toBe('Dragon');
    expect(s.notice()!.querySelector('span')!.textContent).toBe('Opened \u201cDragon\u201d.');
    expect(s.app.canvas.getHistory()).toEqual([]);
  });

  it.each(places)('a picture dropped on %s becomes a layer', async (_where, on) => {
    const { s, files } = await app();
    loadImage(canvasOf(20, 10));
    await files.drop(on(s), picture('Cat.png', 20, 10));
    expect(s.name()).toBe('Untitled');
    expect(s.layers().map(l => l.name)).toEqual(['Layer 1', 'Cat']);
    expect(await s.names()).toEqual(['Untitled']);
  });

  it('a large picture is stored as a PNG, which takes a fraction of the time, and says how far it is', async () => {
    const steps: number[] = [], file = new File([png(1100, 1000, [1, 2, 3, 255])], 'Cat.png');
    const { contents: { state, blobs } } = await readPictureFile(file, { onStep: (_step, share) => { steps.push(share); } });
    const [layer] = state.layers as SerializedPixelLayer[];
    expect(blobs.get(layer.imageBlobRef)!.type).toBe('image/png');
    expect(await canvasHelpers.blobToImageData(blobs.get(layer.imageBlobRef)!, 1100, 1000).then(({ data }) => [...data.slice(0, 4)])).toEqual([1, 2, 3, 255]);
    expect(steps.at(-1)).toBe(1);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
  });

  it.each<[string, () => File, string]>([
    ['brushes', () => brushes, 'Import brushes from the brush menu'],
    ['text', () => new File(['hello there'], 'notes.txt'), "Ketchup can't open this kind of file"],
    ['nothing', () => new File([], 'empty.ketchup'), "Ketchup can't open this kind of file"],
  ])('says what to do with %s, chosen or dropped', async (_what, make, notice) => {
    const { s, files } = await app();
    const before = await all(s);
    await files.pick(make());
    expect(s.notice()!.textContent).toContain(notice);
    s.app._notice = 'Something else';
    await files.drop(document.body, make());
    expect(s.notice()!.textContent).toContain(notice);
    expect(await all(s)).toEqual(before);
    expect(decode).not.toHaveBeenCalled();
    expect(dialogOf(s, 'open-file-dialog').dialog.open).toBe(false);
  });

  it('a picture that is chosen opens as a project of its size, like a new one', async () => {
    const { s, files } = await app();
    s.app._state = { ...s.app._state, activeTool: 'eraser', strokeColor: '#123456' };
    await files.pick(picture('Cat  photo.of a dog.png', 40, 30));
    expect(s.name()).toBe('Cat photo.of a dog');
    expect(s.layers().map(l => l.name)).toEqual(['Cat photo.of a dog']);
    expect(s.app._state).toMatchObject({ documentWidth: 40, documentHeight: 30, activeTool: 'pencil', strokeColor: '#000000' });
    const { canvas } = s.layers()[0] as { canvas: HTMLCanvasElement };
    expect([...canvas.getContext('2d')!.getImageData(39, 29, 1, 1).data]).toEqual([200, 40, 20, 255]);
    expect(s.app._projectList[0].thumbnailRef).not.toBeNull();
  });

  it.each<[string, () => File]>([
    ['an SVG as Inkscape writes them', () => new File(['<?xml version="1.0"?>\n<!-- Created with Inkscape -->\n<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"/>'], 'Cat')],
    ['a kind this build doesn\u2019t know', () => new File([of(text('JXL2'), Array(30).fill(7))], 'Cat.jxl', { type: 'image/jxl' })],
  ])('takes %s for a picture', async (_what, make) => {
    const { s, files } = await app();
    decode.mockRejectedValue(new DOMException('no', 'InvalidStateError'));
    loadImage(canvasOf(20, 10));
    await files.pick(make());
    expect(s.name()).toBe('Cat');
    expect(s.app._state).toMatchObject({ documentWidth: 20, documentHeight: 10 });
    await files.drop(document.body, make());
    expect(s.name()).toBe('Cat');
    expect(s.layers().map(l => l.name)).toEqual(['Cat', 'Cat']);
  });

  it('says that a picture can\u2019t be read, and leaves all as it was', async () => {
    const { s, files } = await app();
    loadImage(null);
    const before = await all(s), broken = () => new File([png(5, 5).slice(0, 40)], 'Cat.png'), { dialog, text, button } = dialogOf(s, 'open-file-dialog');
    await files.pick(broken());
    expect(text()).toContain("Couldn't open Cat.png");
    expect(text()).toContain("This browser can't read this picture.");
    button('Close').click();
    expect(dialog.open).toBe(false);
    await files.drop(document.body, broken());
    expect(s.app.canvas.shadowRoot.textContent).toContain("This browser can't read this picture.");
    expect(await all(s)).toEqual(before);
  });

  it.each<[string, Blob]>([
    ['PNG', png(23000, 23000, null)],
    ['JPEG with 60 KB of a camera\u2019s before its size', jpeg(segment(0xe1, 60_000), frame(0xc0, 23000, 23000))],
    ['GIF', of(text('GIF89a'), little(23000, 2), little(23000, 2), Array(20).fill(0))],
    ['AVIF', avif([...big(20), ...text('ispe'), ...big(0), ...big(23000), ...big(23000)])],
  ])('never decodes a %s that is too large', async (_what, blob) => {
    const { s, files } = await app();
    const image = loadImage(null), before = await all(s);
    await files.pick(new File([blob], 'huge'));
    expect(dialogOf(s, 'open-file-dialog').text()).toContain('This picture is too large: it has 23000 \u00d7 23000 pixels, and a side can have 16384.');
    expect(decode).not.toHaveBeenCalled();
    expect(image).not.toHaveBeenCalled();
    expect(await all(s)).toEqual(before);
  });
});

describe('opening a project', () => {
  it('is called as in the file, or by the next name that is free', async () => {
    const { s, files } = await app();
    const file = await fileOf(await project('Dragon'));
    for (const name of ['Dragon', 'Dragon 2', 'Dragon 3']) {
      await files.pick(file);
      expect(s.name()).toBe(name);
    }
    await files.pick(await fileOf(await project('Dragon 2')));
    expect(s.name()).toBe('Dragon 4');
    // A number that is a name's own stays.
    for (const name of ['Level 3', 'Level 3 2']) {
      await files.pick(await fileOf(await project('Level 3')));
      expect(s.name()).toBe(name);
    }
  });

  it('stores the open one first', async () => {
    const { s, files } = await app();
    const { id } = s.app._currentProject;
    s.draw(3);
    const looks = s.looks();
    await files.pick(await fileOf(await project()));
    expect(s.name()).toBe('Dragon');
    await s.open(s.app._projectList.find((p: { id: string }) => p.id === id));
    expect(s.looks()).toBe(looks);
  });

  it('says which brush came along, until that is dismissed, and once', async () => {
    const { s, files } = await app();
    const contents = await project(), held = new HeldBlobs();
    for (const [ref, blob] of contents.blobs) held.blobs.set(ref, blob);
    const brushes = await ownBrush(held), { descriptor } = brushes.presets[0];
    const file = await fileOf({ ...contents, brushes, state: { ...contents.state, toolSettings: toolSettingsRecord({ ...freshTools(), brush: descriptor, activePreset: 'leaf' }) }, blobs: held.blobs });
    await files.pick(file);
    expect(s.notice()!.textContent).toContain('Opened \u201cDragon\u201d. Its brush \u201cLeaf\u201d was added to your brushes.');
    expect(s.app._library.presets.map((p: { name: string }) => p.name)).toEqual(['Leaf']);
    // A passing one doesn't take its place.
    s.app._showPassingNotice('Exported');
    await s.app.updateComplete;
    expect(s.notice()!.textContent).toContain('Leaf');
    await files.pick(file);
    expect(s.name()).toBe('Dragon 2');
    expect(s.notice()!.querySelector('span')!.textContent).toBe('Opened \u201cDragon 2\u201d.');
  });

  it('opens the first of several that can be, and says so', async () => {
    const { s, files } = await app();
    await files.pick(new File(['hello there'], 'notes.txt'), await fileOf(await project('Dragon')), await fileOf(await project('Cat')));
    expect(s.name()).toBe('Dragon');
    expect(s.notice()!.textContent).toContain('Ketchup opens one file at a time: this is \u201cDragon.ketchup\u201d.');
    loadImage(canvasOf(20, 10));
    await files.drop(document.body, picture('a.png'), picture('b.png'));
    expect(s.layers().map(l => l.name)).toEqual(['Dragon 0', 'a']);
    expect(s.notice()!.textContent).toContain('this is \u201ca.png\u201d');
  });

  it('asks about what is damaged before anything is stored or left', async () => {
    const { s, files } = await app();
    const contents = await project('Dragon', 2), [ref, blob] = [...contents.blobs][1];
    contents.blobs.set(ref, blob.slice(0, -20));
    const file = await fileOf(contents), before = await all(s), { dialog, text, button } = dialogOf(s, 'open-file-dialog');
    files.choose(file);
    await vi.waitFor(() => expect(text()).toContain('Part of this file is damaged. The layer \u201cDragon 1\u201d will be empty.'));
    expect(await all(s)).toEqual(before);
    button('Cancel').click();
    await files.done();
    expect(dialog.open).toBe(false);
    expect(await all(s)).toEqual(before);

    files.choose(file);
    await vi.waitFor(() => expect(button('Open anyway')).toBeDefined());
    button('Open anyway').click();
    await files.done();
    expect(s.name()).toBe('Dragon');
    expect(s.layers()).toHaveLength(2);
    expect(dialog.open).toBe(false);
  });

  it('says why where there is no room, with everything as it was', async () => {
    const { s, files } = await app();
    s.draw(3);
    await s.save();
    const before = await all(s), { text } = dialogOf(s, 'open-file-dialog');
    vi.spyOn(s.app._backend, 'addProject').mockRejectedValue(new StorageQuotaError('full'));
    await files.pick(await fileOf(await project()));
    expect(text()).toMatch(/Couldn't open Dragon.ketchup.*There isn't enough room in this browser for this project \([\d.]+ KB\)\. Delete a project/);
    expect(await all(s)).toEqual(before);
    expect(s.app._switching).toBe(false);
  });

  it('asks over its own dialog whether to lose what can\u2019t be stored, and leaves it at a no', async () => {
    const { s, files } = await app();
    vi.spyOn(s.app._backend.state, 'save').mockRejectedValue(new Error('busy'));
    s.draw(3);
    const before = await all(s), { dialog } = dialogOf(s, 'open-file-dialog'), confirm = s.app.shadowRoot.querySelector('confirm-dialog');
    const showsBelow: boolean[] = [], show = confirm.show.bind(confirm);
    confirm.show = (options: object) => { showsBelow.push(dialog.open); return show(options); };
    files.choose(await fileOf(await project()));
    await vi.waitFor(() => expect(confirm.open).toBe(true));
    expect(showsBelow).toEqual([true]);
    confirm.dismiss();
    await files.done();
    expect(dialog.open).toBe(false);
    expect(await all(s)).toEqual(before);
    s.app._clearSaveError();
  });
});

describe('the progress of an opening', () => {
  it('shows after a moment, with how far it is, and can be called off at each stage', async () => {
    const { s, files } = await app();
    s.draw(3);
    await s.save();
    const file = await fileOf(await project('Dragon', 3)), before = await all(s), { dialog } = dialogOf(s, 'open-file-dialog');
    // The steps as they are told; each time it is called off at the next.
    const stages: string[] = [], progress = dialog.progress.bind(dialog);
    for (let i = 0; ; i++) {
      let told = 0;
      dialog.progress = (step: string, share: number) => {
        dialog._showNow();
        progress(step, share);
        if (told++ < i) return;
        stages.push(step);
        dialog._close();
      };
      await files.pick(file);
      await s.opened();
      if (told <= i) break;
      expect(await all(s), stages.at(-1)).toEqual(before);
      expect(dialog.open).toBe(false);
      expect(s.app._readOnly || s.app._noCanvas).toBe(false);
    }
    expect(new Set(stages)).toEqual(new Set([
      'Checking layer 2 of 3', 'Checking layer 3 of 3', 'Opening layer 2 of 3', 'Opening layer 3 of 3']));
    // Which was once too late: it is open.
    expect(s.name()).toBe('Dragon');
    expect(dialog.open).toBe(false);
  });

  it('is called off by Escape before it shows too, from the app and where nothing has the focus', async () => {
    const { s, files } = await app();
    s.draw(3);
    await s.save();
    const file = await fileOf(await project('Dragon', 3)), before = await all(s), { dialog } = dialogOf(s, 'open-file-dialog');
    const escape = (on: EventTarget) => {
      const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true, cancelable: true });
      on.dispatchEvent(event);
      return event.defaultPrevented;
    };
    s.app.tabIndex = 0;
    const progress = dialog.progress.bind(dialog);
    for (const [stage, on] of [['Checking layer 2 of 3', s.app], ['Opening layer 2 of 3', s.app], ['Opening layer 3 of 3', document.body]] as [string, EventTarget][]) {
      const taken: boolean[] = [];
      dialog.progress = (step: string, share: number) => {
        progress(step, share);
        if (step !== stage || taken.length) return;
        expect([dialog.open, dialog.busy]).toEqual([false, true]);
        taken.push(escape(on));
      };
      await files.pick(file);
      await s.opened();
      expect(taken, stage).toEqual([true]);
      expect(await all(s), stage).toEqual(before);
      expect([dialog.busy, dialog.open, s.app._readOnly]).toEqual([false, false, false]);
    }
    // Once it is open there is nothing to call off.
    delete dialog.progress;
    await files.pick(file);
    escape(s.app);
    expect(s.name()).toBe('Dragon');
  });

  it('called off late leaves the mask edited that was, and the frame of a crop where it was', async () => {
    const { s, files } = await app(), { dialog } = dialogOf(s, 'open-file-dialog');
    s.draw(3);
    s.context().layerCommand('add-mask');
    s.context().setMaskColor('#808080');
    s.context().setTool('crop');
    await s.app.updateComplete;
    const frame = { x: 1, y: 2, w: 3, h: 4 }, canvases = new Set(s.layers().map(l => (l as PixelLayer).canvas));
    s.app.canvas.setCropFrame(frame);
    const work = () => ({ ring: s.app._state.editMask, colour: s.app._state.maskColor, frame: s.app.canvas.cropFrame, buttons: s.app.canvas._cropActionsVisible });
    const before = work();
    expect(before).toEqual({ ring: true, colour: '#808080', frame, buttons: true });
    const progress = dialog.progress.bind(dialog);
    dialog.progress = (step: string, share: number) => {
      dialog._showNow();
      progress(step, share);
      if (step.startsWith('Opening layer')) dialog._close();
    };
    await files.pick(await fileOf(await project('Dragon', 3)));
    await s.opened();
    expect(s.name()).toBe('Untitled');
    // It was read from storage again.
    expect(s.layers().some(l => canvases.has((l as PixelLayer).canvas))).toBe(false);
    expect(work()).toEqual(before);
    expect(s.app._leftWork).toBeNull();
    // Of one that opens nothing goes on.
    delete dialog.progress;
    await files.pick(await fileOf(await project('Dragon', 3)));
    await s.opened();
    expect(s.name()).toBe('Dragon');
    expect(work()).toMatchObject({ ring: false, frame: null, buttons: false });
  });

  it('isn\u2019t shown for what is there at once, and a second file waits for no one', async () => {
    const { s, files } = await app();
    const { dialog } = dialogOf(s, 'open-file-dialog'), show = vi.spyOn(dialog, '_show');
    files.choose(await fileOf(await project('Dragon')));
    files.choose(await fileOf(await project('Cat')));
    await files.done();
    expect(await s.names()).toEqual(['Dragon', 'Untitled']);
    expect(show).not.toHaveBeenCalled();
  });

  it('is told in one go, for the eye and at most every few seconds for the ear', async () => {
    const { s } = await app();
    const { dialog } = dialogOf(s, 'open-file-dialog'), bar = () => dialog.shadowRoot.querySelector('[role=progressbar]');
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    try {
      const signal = dialog.start('Dragon.ketchup');
      vi.advanceTimersByTime(399);
      expect(dialog.open).toBe(false);
      vi.advanceTimersByTime(1);
      expect(dialog.open).toBe(true);
      const spoken = async () => { await dialog.updateComplete; return dialog.shadowRoot.querySelector('.spoken').textContent; };
      dialog.progress('Checking layer 1 of 9', 0.1);
      expect(await spoken()).toBe('Checking layer 1 of 9');
      dialog.progress('Checking layer 2 of 9', 0.25);
      // It never goes back.
      dialog.progress('Checking layer 2 of 9', 0.2);
      expect(await spoken()).toBe('Checking layer 1 of 9');
      expect([bar().getAttribute('aria-valuenow'), bar().firstElementChild.style.width]).toEqual(['25', '25%']);
      vi.advanceTimersByTime(5000);
      dialog.progress('Checking layer 7 of 9', 0.7);
      expect(await spoken()).toBe('Checking layer 7 of 9');
      expect(signal.aborted).toBe(false);
      dialog.finish();
      expect(signal.aborted).toBe(false);
      expect(dialog.open).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

it('has a bar that is as far as its number says, in every dialog, however quickly that changes', () => {
  for (const { styles } of [OpenFileDialog, TimeLapseDialog]) {
    const css = ([styles].flat(Infinity) as CSSResult[]).map(({ cssText }) => cssText).join('\n').replace(/\/\*.*?\*\//gs, '');
    const rules = [...css.matchAll(/([^{}]*\.bar\b[^{}]*)\{([^}]*)\}/g)];
    expect(rules.length).toBeGreaterThan(1);
    expect(rules.filter(([, , rule]) => /transition|animation/.test(rule))).toEqual([]);
  }
});

describe('where files aren\u2019t opened', () => {
  it('in Child Mode a drop only adds pictures, while a file from the system opens', async () => {
    const { s, files } = await app();
    s.app._state = { ...s.app._state, childMode: true };
    await s.app.updateComplete;
    const before = await all(s), file = await fileOf(await project());
    const over = drag('dragover', document.body, [file]);
    expect([over.defaultPrevented, over.dataTransfer.dropEffect]).toEqual([true, 'none']);
    for (const other of [file, new File(['hello there'], 'notes.txt')]) await files.drop(document.body, other);
    expect(await all(s)).toEqual(before);
    expect(s.notice()).toBeNull();
    loadImage(canvasOf(20, 10));
    await files.drop(document.body, picture());
    expect(s.layers().map(l => l.name)).toEqual(['Layer 1', 'Cat']);
    await s.app.openFiles([file]);
    expect(s.name()).toBe('Dragon');
  });

  it.each(['_switching', '_replacing', '_handingOver'])('between projects (%s) they are refused', async flag => {
    const { s, files } = await app();
    const before = await all(s), file = await fileOf(await project());
    s.app[flag] = true;
    expect(s.context().betweenProjects).toBe(true);
    await files.drop(document.body, file);
    expect(s.notice()!.textContent).toContain('Try again in a moment');
    s.app[flag] = false;
    expect(await all(s)).toEqual(before);
    expect(s.context().betweenProjects).toBe(false);
  });

  it('in a tab that only shows a project another can be opened, but no picture added', async () => {
    const { s, files } = await app();
    s.app._readOnly = true;
    await s.app.updateComplete;
    const before = await all(s);
    await files.drop(s.screen(), picture());
    expect(s.notice()!.textContent).toContain("This drawing can't be changed here just now");
    expect(await all(s)).toEqual(before);
    await files.drop(s.screen(), await fileOf(await project()));
    expect(s.name()).toBe('Dragon');
    expect(s.app._readOnly).toBe(false);
  });

  it('while work is kept on screen none is', async () => {
    const { s, files } = await app();
    Object.assign(s.app, { _readOnly: true, _stranded: true });
    await s.app.updateComplete;
    for (const file of [picture(), await fileOf(await project())]) {
      s.app._notice = '';
      await files.drop(s.screen(), file);
      expect(s.notice()!.textContent).toContain('First keep or discard the changes on screen');
    }
    expect(s.name()).toBe('Untitled');
    for (const command of ['open', 'new'] as const) {
      s.app._notice = '';
      const click = vi.spyOn(s.app._filePicker, 'click');
      s.context().projectCommand(command);
      expect(s.app._notice).toContain('First keep or discard');
      expect(click).not.toHaveBeenCalled();
      expect(dialogOf(s, 'new-project-dialog').dialog.open).toBe(false);
    }
  });

  it('embedded only pictures are taken, and the host\u2019s page keeps its own', async () => {
    const s = await start(), files = filesOf(s);
    const file = await fileOf(await project());
    expect(drag('dragover', document.body, [file]).defaultPrevented).toBe(false);
    expect(drag('drop', document.body, [file]).defaultPrevented).toBe(false);
    await files.drop(s.app.canvas, file);
    expect(s.notice()!.textContent).toContain('This page opens and saves the drawing');
    expect(await s.names()).toEqual(['Untitled']);
    loadImage(canvasOf(20, 10));
    await files.drop(s.app.canvas, picture());
    expect(s.layers().map(l => l.name)).toEqual(['Layer 1', 'Cat']);
    s.context().projectCommand('save-copy');
    expect(dialogOf(s, 'save-file-dialog').dialog.open).toBe(false);
  });

  it('nor beside a dialog, which isn\u2019t about them', async () => {
    const { s, files } = await app();
    s.context().projectCommand('new');
    await files.drop(document.body, await fileOf(await project()));
    expect(s.name()).toBe('Untitled');
    expect(dialogOf(s, 'new-project-dialog').dialog.open).toBe(true);
  });
});

describe('what is dragged over the window', () => {
  const frame = (s: App) => s.app.shadowRoot.querySelector('.drop-frame');

  it('shows where it can go, until it is gone', async () => {
    const { s } = await app();
    const over = async (...files: File[]) => {
      drag('dragover', document.body, files);
      await s.app.updateComplete;
      return frame(s)?.textContent;
    };
    expect(await over(new File([''], 'x.ketchup'))).toBe('Drop to open');
    // Its name isn't known yet, but the browser takes it for a picture.
    expect(await over(picture())).toBe('');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      drag('dragleave', document.body, [picture()]);
      vi.advanceTimersByTime(300);
      await over(picture());
      drag('dragleave', document.body, [picture()]);
      vi.advanceTimersByTime(300);
      await s.app.updateComplete;
      expect(frame(s)).not.toBeNull();
      vi.advanceTimersByTime(200);
      await s.app.updateComplete;
      expect(frame(s)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('is left to fields where it is text, and else kept from the browser', async () => {
    const { s } = await app();
    const field = document.createElement('input');
    s.app.shadowRoot.append(field);
    expect(drag('dragover', field, []).defaultPrevented).toBe(false);
    expect(drag('drop', field, []).defaultPrevented).toBe(false);
    const link = drag('dragover', document.body, [], ['text/uri-list']);
    expect([link.defaultPrevented, link.dataTransfer.dropEffect]).toEqual([true, 'none']);
    expect(drag('drop', document.body, []).defaultPrevented).toBe(true);
    await s.app.updateComplete;
    expect(frame(s)).toBeNull();
    // Somebody else's drag.
    document.body.addEventListener('dragover', e => { e.preventDefault(); Object.assign((e as DragEvent).dataTransfer!, { dropEffect: 'move' }); }, { once: true });
    expect(drag('dragover', document.body, []).dataTransfer.dropEffect).toBe('move');
  });

  it('is nothing to an app out of the page', async () => {
    const { s, files } = await app();
    s.app.remove();
    await settle();
    expect(drag('drop', document.body, [picture()]).defaultPrevented).toBe(false);
    await files.done();
    expect(s.app.openFiles).not.toHaveBeenCalled();
  });
});

describe('Ctrl/Cmd+O', () => {
  it('opens the file chooser once, which can choose the same file again', async () => {
    const { s } = await app();
    const picker = s.app._filePicker, click = vi.spyOn(picker, 'click').mockImplementation(() => {});
    expect(press(s.app, 'o')).toBe(true);
    expect(press(s.app, 'o', { repeat: true })).toBe(true);
    expect(click).toHaveBeenCalledTimes(1);
    expect(picker.accept).toBe('');
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(pointer: fine)', addEventListener() {}, removeEventListener() {} }));
    expect(press(s.app, 'O', { ctrlKey: false, metaKey: true })).toBe(true);
    expect(click).toHaveBeenCalledTimes(2);
    expect(picker.accept).toBe('.ketchup,.psd,.psb,image/*');
  });
});
