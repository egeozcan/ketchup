import { describe, expect, it, vi } from 'vitest';
import { getDefaultDescriptor } from '../src/engine/brush-presets.ts';
import { Mask } from '../src/engine/mask.ts';
import { NO_SYMMETRY } from '../src/engine/symmetry.ts';
import * as ketchupFile from '../src/files/ketchup-file.ts';
import { StorageQuotaError } from '../src/storage/errors.ts';
import type { ProjectMeta } from '../src/storage/types.ts';
import { isPixelLayer, type Layer, type PixelLayer } from '../src/types.ts';
import * as canvasHelpers from '../src/utils/canvas-helpers.ts';
import * as historySize from '../src/utils/history-size.ts';
import * as ownBlobs from '../src/utils/own-blob.ts';
import { withoutUnnamed, type ProjectContents } from '../src/utils/project-contents.ts';
import { covers } from './editor.ts';
import { installPictures, png } from './pictures.ts';
import { backendOf, installWholeApp, PAGE, room, settle, SIDE, start } from './whole-app.ts';

// `exportProject` and `openProject`, and with them what every call of a host
// does that replaces the document: in the whole app, embedded and not.

installWholeApp();

type Editor = Awaited<ReturnType<typeof start>>;

/** An embedded editor with a document of `count` layers, steps to undo and to redo, and something selected. */
async function drawn(count = 2, name = 'Host\u2019s') {
  const s = await start();
  await s.app.newDocument(SIDE, SIDE, { name, background: null });
  for (let i = 0; i < count; i++) {
    if (i > 0) s.context().addLayer();
    s.draw(i + 1);
  }
  s.draw(50);
  s.app.canvas.setSelection(Mask.rect(SIDE, SIDE, { x: 5, y: 0, w: 50, h: 20 }));
  s.draw(60);
  s.context().undo();
  return s;
}

/** All that a host or a person could see of the document. */
const everythingOf = (s: Editor) => JSON.stringify([
  s.looks(), covers(s.app.canvas.selection), s.app.modified, s.name(), s.app._currentProject.id, s.app._state.activeLayerId,
  s.app._state.documentWidth, s.app._state.documentHeight, s.app.canvas.getViewport(), s.app._readOnly, s.app._noCanvas,
]);

const pixelsOf = (layers: Layer[]) => layers.map(layer => (
  isPixelLayer(layer) ? [...layer.canvas.getContext('2d')!.getImageData(0, 0, layer.canvas.width, layer.canvas.height).data].join() : layer.kind));

/** A file of what an editor has open, with something changed in it. */
async function fileOf(s: Editor, change: (contents: ProjectContents) => ProjectContents | void = () => {}): Promise<Blob> {
  const { contents } = await s.app._liveContents();
  return ketchupFile.writeKetchupFile(withoutUnnamed(change(contents) ?? contents));
}

describe('exportProject and openProject', () => {
  it('take a document out and in again, with all there is to it but its history', async () => {
    const a = await drawn(3), b = await start();
    a.context().setLayerOpacity(a.layers()[1].id, 0.4, true);
    a.context().setStrokeColor('#a1b2c3');
    a.app.canvas._zoom = 3;
    const file = await a.app.exportProject();
    expect(file.type).toBe('application/x-ketchup');
    await expect(b.app.openProject(file)).resolves.toEqual({ notes: [] });

    expect(b.name()).toBe('Host\u2019s');
    expect(pixelsOf(b.layers())).toEqual(pixelsOf(a.layers()));
    const about = (s: Editor) => s.layers().map(({ id, name, opacity, visible, blendMode }) => ({ id, name, opacity, visible, blendMode }));
    expect(about(b)).toEqual(about(a));
    expect(b.app._state.activeLayerId).toBe(a.app._state.activeLayerId);
    expect(b.app._state.strokeColor).toBe('#a1b2c3');
    expect(covers(b.app.canvas.selection)).toBe(covers(a.app.canvas.selection));
    expect(b.app.canvas.getHistory()).toEqual([]);
    expect(b.app.modified).toBe(false);
    // One in, the one before gone.
    expect(await b.names()).toEqual(['Host\u2019s']);
    // It is the whole page that shows, not the view it was exported in.
    expect(b.app.canvas.getViewport().zoom).toBe(1);
    // And it can be drawn on, and goes out again.
    b.draw(77);
    expect(b.app.modified).toBe(true);
    const again = await start();
    await again.app.openProject(await b.app.exportProject());
    expect(pixelsOf(again.layers())).toEqual(pixelsOf(b.layers()));
  });

  it('commits what is in the works to the file and the document alike', async () => {
    const s = await drawn();
    await s.app.updateComplete;
    s.context().selectionCommand('transform');
    await s.app.updateComplete;
    expect(s.app.canvas.isTransformActive()).toBe(true);
    s.app.canvas.setTransformValue('x', 40);
    const { opacity } = s.layers()[0];
    s.context().setLayerOpacity(s.layers()[0].id, 0.6);
    expect(s.app.canvas.openStep).not.toBeNull();
    const steps = s.app.canvas.getHistoryIndex(), file = await s.app.exportProject();
    expect(s.app.canvas.isTransformActive()).toBe(false);
    expect(s.app.canvas.openStep).toBeNull();
    expect(s.app.canvas.getHistoryIndex()).toBe(steps + 2);
    const other = await start();
    await other.app.openProject(file);
    expect(pixelsOf(other.layers())).toEqual(pixelsOf(s.layers()));
    expect([opacity, other.layers()[0].opacity]).toEqual([1, 0.6]);
    expect(covers(other.app.canvas.selection)).toBe(covers(s.app.canvas.selection));
  });

  it('has a name of the host\u2019s choosing, and nothing of Child Mode, which is for the host to set', async () => {
    const a = await drawn(2), b = await start();
    const [first, second] = a.layers().map(({ id }) => id);
    const file = await fileOf(a, contents => {
      contents.state.toolSettings.childMode = true;
      Object.assign(contents.state, { activeLayerId: second, activeBeforeChild: first, symmetryBeforeChild: { ...NO_SYMMETRY, mode: 'four', angle: 20 } });
    });
    await b.app.openProject(file, { name: 'Mine' });
    expect(b.name()).toBe('Mine');
    expect(b.app._state.childMode).toBe(false);
    expect(b.app._state.activeLayerId).toBe(first);
    expect(b.app._state.symmetry).toEqual({ ...NO_SYMMETRY, mode: 'four', angle: 20 });
    expect([b.app._activeBeforeChild, b.app._symmetryBeforeChild]).toEqual([null, null]);
  });

  it('keeps the recent stamps there are where the file has none, and else has the file\u2019s', async () => {
    installPictures();
    const a = await drawn(1), b = await start();
    const stampsOf = async ({ app }: Editor) => (await app._backend.stamps.list(app._currentProject.id)).map((stamp: { createdAt: number }) => stamp.createdAt);
    await b.app._backend.stamps.add(b.app._currentProject.id, png(2, 2), 7);
    await b.app.openProject(await a.app.exportProject());
    expect(await stampsOf(b)).toEqual([7]);
    await a.app._backend.stamps.add(a.app._currentProject.id, png(3, 3), 1234);
    await b.app.openProject(await a.app.exportProject());
    expect(await stampsOf(b)).toEqual([1234]);
  });

  it('runs in order with the other calls, each for the document of its turn', async () => {
    installPictures();
    const s = await drawn(1, 'One'), other = await drawn(2, 'Two'), file = await other.app.exportProject();
    const [one, , , two, , blank] = await Promise.all([
      s.app.exportProject(),
      s.app.openProject(file),
      s.app.openProject(new Blob(['no project'])).then(() => { throw new Error('opened'); }, (err: Error) => err.name),
      s.app.exportProject(),
      s.app.newDocument(30, 20, { name: 'Three' }),
      s.app.exportProject(),
    ]);
    const names = await Promise.all([one, two, blank].map(async blob => (await ketchupFile.readKetchupFile(blob)).contents));
    expect(names.map(({ meta, state }) => [meta.name, state.layers.length, state.canvasWidth])).toEqual([['One', 1, SIDE], ['Two', 2, SIDE], ['Three', 1, 30]]);
  });

  it('marks what markSaved() records, as exportImage does', async () => {
    const s = await drawn(2), changes: boolean[] = [];
    s.app.addEventListener('modified-change', (e: CustomEvent) => changes.push(e.detail.modified));
    expect(s.app.modified).toBe(true);
    const file = await s.app.exportProject();
    expect(s.app.modified).toBe(true);
    // Drawn on while the host was storing it.
    s.draw(80);
    s.app.markSaved(file);
    expect(s.app.modified).toBe(true);
    s.context().undo();
    expect(s.app.modified).toBe(false);
    expect(changes).toEqual([false]);
    s.draw(81);
    await s.app.exportProject();
    s.app.markSaved();
    expect(s.app.modified).toBe(false);
  });

  it('says once that nothing is modified any more, where it takes the place of what was', async () => {
    const s = await drawn(1), changes: boolean[] = [], file = await (await drawn(2)).app.exportProject();
    s.app.addEventListener('modified-change', (e: CustomEvent) => changes.push(e.detail.modified));
    await s.app.openProject(file);
    expect(changes).toEqual([false]);
  });

  it('says what of a newer Ketchup is missing, and what couldn\u2019t be had of the brush', async () => {
    const a = await drawn(1), b = await start(), file = await fileOf(a);
    const read = ketchupFile.readKetchupFile;
    vi.spyOn(ketchupFile, 'readKetchupFile').mockImplementation(async (...args) => (
      { ...await read(...args), unknown: ['live filters on 2 layers', 'smudges'], leftOut: ['Leaf'] }));
    const { notes } = await b.app.openProject(file);
    expect(notes).toEqual([
      'This file was made by a newer Ketchup. Without the update these are missing: live filters on 2 layers and smudges.',
      'The brush \u201cLeaf\u201d in this file couldn\u2019t be read, so a plain one takes its place.'.replace('\u2019', '\''),
    ]);
  });

  describe('the brush of a file', () => {
    async function withBrush() {
      const s = await drawn(1);
      const [preset] = await s.app._library.add([{ name: 'Leaf', mask: { width: 9, height: 4, alpha: new Uint8Array(36).fill(90) }, descriptor: getDefaultDescriptor() }]);
      s.context().selectPreset(preset.id);
      return { s, preset, file: await s.app.exportProject() };
    }

    it('is added to the library once, and paints', async () => {
      const { preset, file } = await withBrush(), other = await start();
      for (let i = 0; i < 2; i++) {
        expect((await other.app.openProject(file)).notes).toEqual([]);
        expect(other.app._library.presets.map(({ id }: { id: string }) => id)).toEqual([preset.id]);
        expect(other.app._library.tips.map(({ id }: { id: string }) => id)).toEqual([preset.tipId]);
      }
      expect(other.app._state.activePreset).toBe(preset.id);
      expect(other.app._state.brush.tip).toMatchObject({ shape: 'image', imageId: preset.tipId });
      await expect(other.app._library.ensureTip(preset.tipId)).resolves.toBe(true);
    });

    it('is a note where it can\u2019t be added, and the project is open all the same', async () => {
      const { s, file } = await withBrush(), other = await start();
      vi.spyOn(other.app._library, 'addMissing').mockRejectedValue(new StorageQuotaError('full'));
      expect((await other.app.openProject(file)).notes).toEqual(["This project's brush couldn't be added, so a plain one takes its place."]);
      expect(pixelsOf(other.layers())).toEqual(pixelsOf(s.layers()));
    });

    it('isn\u2019t added by an opening that fails', async () => {
      const { file } = await withBrush(), other = await drawn(1), before = everythingOf(other);
      vi.spyOn(other.app, '_showStored').mockRejectedValueOnce(new Error('broken'));
      await expect(other.app.openProject(file)).rejects.toMatchObject({ name: 'FileProblem' });
      expect(other.app._library.presets).toEqual([]);
      expect(everythingOf(other)).toBe(before);
    });
  });
});

describe('what can\u2019t be opened', () => {
  const other = async (change?: Parameters<typeof fileOf>[1]) => fileOf(await drawn(3), change);

  it.each<[string, string, (s: Editor) => Promise<Blob>]>([
    ['another kind of file', "Ketchup can't open this kind of file", async () => new Blob(['%PDF-1.4 and so on'])],
    ['an empty one', "Ketchup can't open this kind of file", async () => new Blob([])],
    ['one cut short', 'This file is incomplete: 10 bytes of it are missing. Copy or download it again.', async () => {
      const file = await other();
      return file.slice(0, file.size - 10);
    }],
    ['damaged pixels', 'Part of this file is damaged: the layer \u201cLayer 2\u201d.', () => other(({ blobs, state }) => {
      const ref = state.layers[1].imageBlobRef!, blob = blobs.get(ref)!;
      blobs.set(ref, new Blob([blob.slice(0, blob.size / 2)], { type: blob.type }));
    })],
    ['one that goes while it is looked through', "The file couldn't be read to the end. Is it still there?", async () => {
      vi.spyOn(canvasHelpers, 'checkImage').mockRejectedValueOnce(new DOMException('gone', 'NotFoundError'));
      return other();
    }],
    ['one that goes while it is stored', "The file couldn't be read to the end. Is it still there?", async () => {
      vi.spyOn(ownBlobs, 'ownBlob').mockRejectedValueOnce(new DOMException('gone', 'NotFoundError'));
      return other();
    }],
    ['no room in storage', "There isn't enough room in this browser for this project", async s => {
      const add = s.app._backend.addProject.bind(s.app._backend);
      s.app._backend.addProject = async () => {
        s.app._backend.addProject = add;
        throw new StorageQuotaError('full');
      };
      return other();
    }],
    ['no memory for its layers', 'This project is too large for this device.', async s => {
      // Beside the open one, nor alone.
      vi.spyOn(s.app, '_readStored').mockRejectedValueOnce(new RangeError('no canvas')).mockRejectedValueOnce(new RangeError('no canvas'));
      return other();
    }],
    ['whatever else', "This file couldn't be opened.", async s => {
      vi.spyOn(s.app, '_showStored').mockRejectedValueOnce(new TypeError('oops'));
      return other();
    }],
  ])('rejects %s, with the document as it was', async (_what, message, make) => {
    const s = await drawn(2), file = await make(s), before = everythingOf(s);
    const changes: boolean[] = [];
    s.app.addEventListener('modified-change', (e: CustomEvent) => changes.push(e.detail.modified));
    const err = await s.app.openProject(file).then(() => null, (e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe('FileProblem');
    expect(err.message).toContain(message);
    expect(everythingOf(s)).toBe(before);
    expect(await s.names()).toEqual(['Host\u2019s']);
    expect(changes).toEqual([]);
    expect(s.app._replacing).toBe(false);
    // It can be gone on with.
    s.context().redo();
    s.draw(70);
    s.context().undo();
    await s.app.openProject(await other());
    expect(s.layers()).toHaveLength(3);
  });

  it.each([
    ['before it is its turn', 0], ['while its parts are checked', 1], ['while it is stored', 2], ['while it loads', 3],
  ])('is called off %s without a trace', async (_what, at) => {
    const s = await drawn(2), file = await other(), before = everythingOf(s), cancel = new AbortController();
    const abort = () => cancel.abort(new DOMException('No more', 'AbortError'));
    if (at === 0) abort();
    if (at === 1) {
      const check = canvasHelpers.checkImage;
      vi.spyOn(canvasHelpers, 'checkImage').mockImplementation((...args) => { abort(); return check(...args); });
    }
    if (at === 2) {
      const add = s.app._backend.addProject.bind(s.app._backend);
      s.app._backend.addProject = (...args: unknown[]) => { abort(); return add(...args); };
    }
    if (at === 3) {
      const read = s.app._readStored.bind(s.app);
      s.app._readStored = (...args: unknown[]) => { abort(); return read(...args); };
    }
    await expect(s.app.openProject(file, { signal: cancel.signal })).rejects.toMatchObject({ name: 'AbortError', message: 'No more' });
    expect(everythingOf(s)).toBe(before);
    expect(await s.names()).toEqual(['Host\u2019s']);
  });
});

describe('a host with room for only so many canvases', () => {
  /** Calls that open a document of `n` pages, by each way there is. */
  async function calls(n = 4) {
    installPictures();
    const source = await drawn(n), file = await source.app.exportProject(), looks = pixelsOf(source.layers());
    source.app.remove();
    await settle();
    const picture = png(n * SIDE, SIDE), isWide = (s: Editor) => expect(s.app._state.documentWidth).toBe(n * SIDE);
    return [
      { open: (s: Editor) => s.app.openProject(file), check: (s: Editor) => expect(pixelsOf(s.layers())).toEqual(looks) },
      { open: (s: Editor) => s.app.newDocument(n * SIDE, SIDE), check: isWide },
      { open: (s: Editor) => s.app.openImage(picture), check: isWide },
    ];
  }

  it.each([['by the budget', 6], ['as the browser refuses what the budget had room for', 1000]])(
    'opens what fits only alone, one after another, %s', async (_what, budget) => {
      const all = await calls(), s = await drawn(4), canvases = room(1000, 1000, s);
      canvases.limit = 6.5 * PAGE;
      vi.mocked(historySize.openingBudget).mockReturnValue(budget * PAGE);
      for (const i of [0, 1, 2, 0, 0, 2, 1, 0]) {
        await all[i].open(s);
        all[i].check(s);
        expect(await s.names()).toHaveLength(1);
        expect(s.app._kept).toBeNull();
      }
      expect(canvases.refused > 0).toBe(budget === 1000);
    });

  it.each([0, 1, 2])('goes back to the document there was, pixels, steps and marks, where call %i fits not even alone', async i => {
    const all = await calls(9), s = await drawn(4);
    const saved = await s.app.exportProject();
    s.app.markSaved(saved);
    s.draw(33);
    const later = await s.app.exportProject();
    s.draw(34);
    const before = everythingOf(s), canvases = room(1000, 1000, s);
    s.app.canvas.composite();
    canvases.limit = canvases.taken() + 2.5 * PAGE;
    const changes: boolean[] = [];
    s.app.addEventListener('modified-change', (e: CustomEvent) => changes.push(e.detail.modified));
    // Its own canvases, which are made anew, fit once it is let go of.
    const [{ canvas }] = s.layers() as PixelLayer[];
    const err = await all[i].open(s).then(() => null, (e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect(canvas.width).toBe(0);
    expect(err!.message).toMatch([/too large for this device/, /cannot make a 900\u00d7100 canvas/, /cannot open a 900\u00d7100 image/][i]);
    expect(everythingOf(s)).toBe(before);
    expect(changes).toEqual([]);
    canvases.limit = 1000 * PAGE;
    // The steps are the document's, and the marks that were taken of it count.
    s.context().undo();
    s.app.markSaved(later);
    expect(s.app.modified).toBe(false);
    s.context().undo();
    expect(s.app.modified).toBe(true);
    s.context().redo();
    s.context().redo();
    expect(everythingOf(s)).toBe(before);
    // And another call finds all as it was.
    await all[0].open(s);
    all[0].check(s);
  });

  it('keeps the document where there isn\u2019t the memory for the way back either, and opens it with Try again', async () => {
    const all = await calls(), s = await drawn(4), before = everythingOf(s), { app } = s;
    const canvases = room(1000, 0, s);
    canvases.limit = 0.5 * PAGE;
    await expect(all[0].open(s)).rejects.toMatchObject({ name: 'FileProblem' });
    await app.updateComplete;
    expect([app._readOnly, app._noCanvas, app.modified]).toEqual([true, true, true]);
    expect(s.screen()!.textContent).toContain('There isn\'t enough memory to open \u201cHost\u2019s\u201d just now. It is kept as long as this page is open.');
    await expect(app.exportProject()).rejects.toThrow('enough memory');
    await expect(app.exportImage()).rejects.toThrow('enough memory');
    expect(await s.names()).toEqual(['Host\u2019s']);

    // Still not.
    s.buttons()[0].click();
    await vi.waitFor(() => expect(app._projectLoads).toBe(0));
    await app.updateComplete;
    expect([app._noCanvas, app.modified]).toEqual([true, true]);
    // Nor for another call, which leaves it as it is.
    await expect(all[1].open(s)).rejects.toThrow('cannot make');
    expect([app._noCanvas, app.modified, s.name()]).toEqual([true, true, 'Host\u2019s']);

    canvases.limit = 1000 * PAGE;
    await app.updateComplete;
    s.buttons()[0].click();
    await vi.waitFor(() => expect(app._noCanvas || app._readOnly).toBe(false));
    await settle();
    expect(everythingOf(s)).toBe(before);
    expect(app._kept).toBeNull();
    s.context().redo();
    s.context().undo();
    expect(everythingOf(s)).toBe(before);
  });

  it('opens another document from there', async () => {
    const all = await calls(), s = await drawn(4), canvases = room(1000, 0, s);
    canvases.limit = 0.5 * PAGE;
    await expect(all[0].open(s)).rejects.toThrow();
    canvases.limit = 1000 * PAGE;
    for (const { open, check } of all) {
      await open(s);
      check(s);
      expect([s.app._readOnly, s.app.modified, s.app._kept]).toEqual([false, false, null]);
    }
    expect(await s.names()).toHaveLength(1);
  });

  // It would be told that the document is unchanged.
  it('gets no error once the new document is open, as only the list can\u2019t be read', async () => {
    const all = await calls(2), s = await start(), warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const { open, check } of all) {
      const list = vi.spyOn(s.app._backend.projects, 'list').mockRejectedValue(new Error('Just now not'));
      await open(s);
      expect(list).toHaveBeenCalled();
      list.mockRestore();
      check(s);
      expect(s.app._projectList[0]).toEqual(s.app._currentProject);
      expect(await s.names()).toEqual([s.name()]);
    }
    warn.mockRestore();
  });

  it('decodes no image that its header says is too large', async () => {
    installPictures();
    const s = await drawn(1), before = everythingOf(s), decode = vi.mocked(createImageBitmap);
    decode.mockClear();
    await expect(s.app.openImage(png(16385, 10))).rejects.toThrow('Document size 16385\u00d710 is outside');
    expect(decode).not.toHaveBeenCalled();
    expect(everythingOf(s)).toBe(before);
  });
});

describe('standalone', () => {
  it('stores the project that is opened, first in the list, beside the one before', async () => {
    const source = await drawn(2, 'From a file'), file = await fileOf(source, ({ meta }) => { meta.createdAt = 1000; });
    const backend = await backendOf(), s = await start(backend);
    await s.create('Before');
    s.draw(3);
    await s.app.openProject(file);
    await s.save();
    const list = await backend.projects.list();
    expect(list[0].name).toBe('From a file');
    expect(list[0].id).toBe(s.app._currentProject.id);
    expect(list[0].id).not.toBe(source.app._currentProject.id);
    expect(list.map(({ name }) => name)).toContain('Before');
    expect(s.app._projectList[0].name).toBe('From a file');
    expect((list[0] as ProjectMeta).createdAt).toBe(1000);
    const looks = pixelsOf(s.layers());
    await s.open(list.find(({ name }) => name === 'Before')!);
    await s.open(list[0]);
    expect(pixelsOf(s.layers())).toEqual(looks);
  });

  it('leaves the list and storage as they were where that fails', async () => {
    const file = await (await drawn(2)).app.exportProject();
    const backend = await backendOf(), s = await start(backend);
    await s.create('Before');
    s.draw(3);
    await s.save();
    const looks = s.looks(), names = await s.names(), blobs = new Set((backend.blobs as any)._blobs.keys());
    vi.spyOn(s.app, '_showStored').mockRejectedValueOnce(new Error('broken'));
    await expect(s.app.openProject(file)).rejects.toMatchObject({ name: 'FileProblem' });
    await settle();
    expect(s.looks()).toBe(looks);
    expect(await s.names()).toEqual(names);
    expect(new Set((backend.blobs as any)._blobs.keys())).toEqual(blobs);
    // And it goes on being stored.
    s.draw(9);
    await s.save();
    expect(s.app._saveFailed).toBe(false);
  });
});
