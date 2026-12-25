import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Mask } from '../src/engine/mask.ts';
import { getDefaultDescriptor } from '../src/engine/brush-presets.ts';
import { BrushLibrary } from '../src/engine/brush-library.ts';
import type { StorageBackend } from '../src/storage/types.ts';
import type { Layer, LayerMask } from '../src/types.ts';
import * as canvasHelpers from '../src/utils/canvas-helpers.ts';
import { hashImageData, type PixelRect } from '../src/utils/image-diff.ts';
import { mapBlobRefs, readGrey, storedContents, type ProjectContents } from '../src/utils/project-contents.ts';
import { deserializeLayers, deserializeMask } from '../src/utils/storage-serialization.ts';
import { blobsOf } from './contents.ts';
import { installStreams, readBlob } from './helpers.ts';
import { png } from './pictures.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { drawing, H, stackEditor, W, type StackEditor } from './stack-editor.ts';

// The open project taken out of the app as it is (`_liveContents`), beside
// what a save stores of it.

beforeEach(() => {
  installStreams();
  installPixelCanvas();
});
afterEach(() => vi.restoreAllMocks());

/** The state of a project with its blobs' bytes in place of their names, and without the names that masks get each time they are encoded. */
async function inBytes(contents: ProjectContents) {
  const bytes = await blobsOf(contents);
  const { state } = mapBlobRefs(contents, ref => bytes.get(ref)!);
  return JSON.parse(JSON.stringify(state, function (this: { bytes?: number }, key, value) {
    return key === 'id' && this.bytes !== undefined ? 'mask' : value;
  }));
}

/** A project's drawing with its pixels and coverage decoded, to compare with `drawing()` of an editor. */
async function drawn({ state, blobs }: ProjectContents) {
  const store = { get: async (ref: string) => blobs.get(ref as never)! } as unknown as StorageBackend['blobs'];
  const { layers, missing, maskLost } = await deserializeLayers(state.layers, state.canvasWidth, state.canvasHeight, store, { strict: true });
  expect(missing || maskLost).toBe(false);
  const selection = state.selection ? await deserializeMask(state.selection, store, new Map()) : null;
  return drawing({
    app: { _state: { layers, activeLayerId: state.activeLayerId, documentWidth: state.canvasWidth, documentHeight: state.canvasHeight } },
    canvas: { selection },
  } as never);
}

const contentsOf = async (s: StackEditor): Promise<ProjectContents> => (await s.app._liveContents()).contents;
const layer = (s: StackEditor, id: string): Layer => s.app._state.layers.find((l: Layer) => l.id === id);
const maskOf = (rect: PixelRect): LayerMask => ({ mask: Mask.rect(W, H, rect), outside: 0, enabled: true, linked: true });
const dot = (s: StackEditor, id: string, n: number) => {
  s.app._state = { ...s.app._state, activeLayerId: id };
  s.fill(n, n, 4, 3, [n, 7, 9, 200]);
};

describe('the open project taken out of the app', () => {
  it('is what a save stores of it, whether or not there was one before', async () => {
    const s = await stackEditor('paper g[a+b adj1]', { active: 'b' });
    layer(s, 'b').mask = maskOf({ x: 3, y: 4, w: 50, h: 60 });
    layer(s, 'g').mask = { ...maskOf({ x: 0, y: 0, w: 90, h: 90 }), linked: false };
    dot(s, 'a', 20);
    s.select(10, 10, 30, 20);
    const before = await contentsOf(s);
    await s.save();
    const stored = await storedContents(s.backend, s.project.id);
    // (Which has a hash of what it read, for the next save to compare.)
    for (const record of stored.state.layers) delete record.pixelHash;
    const wanted = await inBytes(stored);
    expect(await inBytes(before)).toEqual(wanted);
    expect(await inBytes(await contentsOf(s))).toEqual(wanted);
    expect(before.meta).toMatchObject({ id: s.project.id, name: 'P', createdAt: s.project.createdAt });
    expect([...before.blobs.keys()].some(ref => stored.blobs.has(ref))).toBe(false);
  });

  it('reads and encodes only the layers that storage doesn\u2019t have as they are', async () => {
    const s = await stackEditor('a b c');
    await s.save();
    dot(s, 'a', 20);
    await s.save();
    const encode = vi.spyOn(canvasHelpers, 'imageDataToBlob');
    const { state } = await contentsOf(s);
    expect(encode).not.toHaveBeenCalled();
    // The one drawn on since is stored with a patch, and so it goes along.
    expect(state.layers.map(l => l.patches?.length ?? 0)).toEqual([1, 0, 0]);
    expect(await drawn(await contentsOf(s))).toEqual(drawing(s));

    dot(s, 'b', 30);
    expect(await drawn(await contentsOf(s))).toEqual(drawing(s));
    expect(encode).toHaveBeenCalledTimes(1);

    // The next time there is nothing left to encode.
    expect(await drawn(await contentsOf(s))).toEqual(drawing(s));
    expect(encode).toHaveBeenCalledTimes(1);

    // Nor does it take what can't be read any more.
    s.backend.blobs.get = () => Promise.reject(new DOMException('gone', 'NotReadableError'));
    expect(await drawn(await contentsOf(s))).toEqual(drawing(s));
    expect(encode).toHaveBeenCalledTimes(1 + 2);
  });

  it.each<[string, (s: StackEditor) => void]>([
    ['lifted pixels that were moved', s => {
      s.select(10, 10, 30, 20);
      s.drag(20, 20, 13, 9);
    }],
    ['lifted pixels that weren\u2019t', s => {
      s.select(10, 10, 30, 20);
      s.ctx().selectionCommand('transform');
    }],
    ['what is lifted off a mask', s => {
      layer(s, 'a').mask = maskOf({ x: 3, y: 4, w: 50, h: 60 });
      s.app._state = { ...s.app._state, editMask: true };
      s.select(10, 10, 30, 20);
      s.drag(20, 20, 13, 9);
    }],
    ['a layer whose mask goes along', s => {
      layer(s, 'a').mask = maskOf({ x: 3, y: 4, w: 50, h: 60 });
      s.ctx().selectionCommand('transform');
      s.canvas.setTransformValue('x', 30);
    }],
    ['a slider that is held', s => {
      s.ctx().setLayerOpacity('b', 0.35);
    }],
  ])('has %s as committing it leaves it', async (_what, begin) => {
    const s = await stackEditor('a b', { tool: 'select' });
    begin(s);
    const steps = s.types().length, contents = await contentsOf(s);
    // It is only looked at.
    expect(s.types()).toHaveLength(steps);
    s.canvas.finishWork();
    expect(await drawn(contents)).toEqual(drawing(s));
  });

  it('has a layer that is being dragged where it was', async () => {
    const s = await stackEditor('a b', { tool: 'move' }), before = drawing(s);
    s.send('Down', 20, 20);
    s.send('Move', 40, 30);
    s.canvas.composite();
    expect(await drawn(await contentsOf(s))).toEqual(before);
    s.send('Up', 40, 30);
    expect(drawing(s)).not.toEqual(before);
    expect(await drawn(await contentsOf(s))).toEqual(drawing(s));
  });

  it('has the layer to go back to after Child Mode', async () => {
    const s = await stackEditor('a b', { active: 'b' });
    s.app._activeBeforeChild = 'a';
    s.app._state = { ...s.app._state, childMode: true };
    const { state } = await contentsOf(s);
    expect(state).toMatchObject({ activeLayerId: 'b', activeBeforeChild: 'a', toolSettings: { childMode: true } });
  });

  describe('while someone goes on drawing', () => {
    /** Has `then` run as the `nth` image is encoded. */
    const during = (nth: number, then: () => void) => {
      const encode = canvasHelpers.imageDataToBlob;
      let n = 0;
      return vi.spyOn(canvasHelpers, 'imageDataToBlob').mockImplementation(async image => {
        if (++n === nth) then();
        return encode(image);
      });
    };

    it('begins again where a layer changes before it was read, and has all as it is then', async () => {
      const s = await stackEditor('a b c'), marks: unknown[] = [];
      const encode = during(1, () => {
        dot(s, 'c', 20);
        marks.push(s.app._markDocument());
      });
      const { contents, mark } = await s.app._liveContents();
      expect(await drawn(contents)).toEqual(drawing(s));
      expect(mark).toEqual(marks[0]);
      // What was read by then and is still the same isn't read twice.
      expect(encode).toHaveBeenCalledTimes(3);
      // Nothing of the first attempt is left in it.
      const refs = new Set<string>();
      mapBlobRefs(contents as ProjectContents, ref => refs.add(ref));
      expect(new Set(contents.blobs.keys())).toEqual(refs);
    });

    it('has all as it was when asked for where a layer changes that was read already', async () => {
      const s = await stackEditor('a b c'), before = drawing(s);
      during(2, () => dot(s, 'a', 20));
      expect((await drawn(await contentsOf(s))).layers).toEqual(before.layers);
    });

    it('reads what is left in one go the second time, whatever changes then', async () => {
      const s = await stackEditor('a b c');
      let wanted: ReturnType<typeof drawing> | null = null;
      let n = 0;
      const encode = canvasHelpers.imageDataToBlob;
      vi.spyOn(canvasHelpers, 'imageDataToBlob').mockImplementation(image => {
        dot(s, 'c', 20 + ++n);
        if (n === 2) wanted = drawing(s);
        return encode(image);
      });
      expect(await drawn(await contentsOf(s))).toEqual(wanted);
      expect(n).toBe(3);
    });

    it('fails where another document is opened meanwhile', async () => {
      const s = await stackEditor('a b');
      during(1, () => {
        s.app._enterGeneration++;
        s.app._state = { ...s.app._state, layers: s.app._state.layers.slice(0, 1) };
      });
      await expect(contentsOf(s)).rejects.toThrow('Another document was opened');
    });
  });

  describe('its picture', () => {
    const bytesOf = async ({ thumbnailRef, blobs }: ProjectContents) => (
      thumbnailRef && new Uint8ClampedArray(await readBlob(blobs.get(thumbnailRef)!)));

    /** Pictures of pixels as they are; how often there was one made is what is counted. */
    const uncompressed = () => vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, done) {
      done(new Blob([this.getContext('2d')!.getImageData(0, 0, this.width, this.height).data], { type: 'image/png' }));
    });
    const hashOf = (bytes: Uint8ClampedArray | null) => hashImageData(new ImageData(bytes as never, W, H));
    const page = (s: StackEditor) => hashOf(s.canvas.renderFlattened('#ffffff').getContext('2d')!.getImageData(0, 0, W, H).data);

    it('shows the whole page with what floats over it, whatever the view', async () => {
      const s = await stackEditor('a b', { tool: 'select' });
      Object.assign(s.canvas, { _zoom: 7, _panX: -300, _panY: 90 });
      s.select(10, 10, 30, 20);
      s.drag(20, 20, 13, 9);
      uncompressed();
      const picture = await bytesOf(await contentsOf(s));
      s.canvas.finishWork();
      expect(hashOf(picture)).toBe(page(s));
    });

    it('is the same in what a save stores, and made anew only for another drawing', async () => {
      const s = await stackEditor('a b', { tool: 'select' }), made = uncompressed();
      const stored = async () => {
        await s.save();
        return hashOf(await bytesOf(await storedContents(s.backend, s.project.id)));
      };
      dot(s, 'a', 20);
      Object.assign(s.canvas, { _zoom: 7, _panX: -300, _panY: 90 });
      expect(await stored()).toBe(page(s));
      const { length } = made.mock.calls;
      Object.assign(s.canvas, { _zoom: 0.3, _panX: 5, _panY: 9 });
      s.app._markDirty('viewport');
      expect(await stored()).toBe(page(s));
      expect(made).toHaveBeenCalledTimes(length);
      s.select(10, 10, 30, 20);
      s.drag(20, 20, 13, 9);
      expect(s.canvas.isTransformActive()).toBe(true);
      s.app._markDirty();
      const withFloat = await stored();
      expect(made.mock.calls.length).toBeGreaterThan(length);
      s.canvas.finishWork();
      expect(withFloat).toBe(page(s));
    });

    it.each([
      ['has no memory', () => vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(done => done(null))],
      ['can\u2019t be drawn', (s: StackEditor) => vi.spyOn(s.canvas, 'renderFlattened').mockImplementation(() => { throw new RangeError('no memory'); })],
    ])('is none, and no failure, where it %s', async (_what, breakIt) => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const s = await stackEditor('a b');
      breakIt(s);
      expect((await contentsOf(s)).thumbnailRef).toBeNull();
    });
  });

  it('has the recent stamps that can be read, and the brush in use', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const s = await stackEditor('a');
    for (let i = 1; i <= 3; i++) await s.backend.stamps.add(s.project.id, png(i, i), 1000 * i);
    const library = new BrushLibrary(s.backend.brushes!);
    await library.load();
    s.app._library = library;
    const [preset] = await library.add([{ name: 'Leaf', mask: { width: 5, height: 4, alpha: new Uint8Array(20).fill(90) }, descriptor: getDefaultDescriptor() }]);
    s.app._state = { ...s.app._state, brush: preset.descriptor, activePreset: preset.id };
    const [lost] = await s.backend.stamps.list(s.project.id), get = s.backend.blobs.get.bind(s.backend.blobs);
    s.backend.blobs.get = ref => (ref === lost.blobRef ? Promise.reject(new Error('gone')) : get(ref));
    const { stamps, brushes, blobs, state } = await contentsOf(s);
    expect(stamps.map(({ createdAt }) => createdAt)).toEqual([2000, 1000]);
    expect(await Promise.all(stamps.map(async ({ blobRef }) => (await readBlob(blobs.get(blobRef)!)).byteLength)))
      .toEqual(await Promise.all([2, 1].map(async i => (await readBlob(png(i, i))).byteLength)));
    expect(brushes.presets).toEqual([preset]);
    expect(brushes.tips.map(({ id, name }) => [id, name])).toEqual([[preset.tipId, 'Leaf']]);
    expect(state.toolSettings.tip!.imageId).toBe(preset.tipId);
    const { data } = await readGrey(brushes.tips[0].mask, blobs);
    expect([data.length, new Set(data)]).toEqual([20, new Set([90])]);
  });
});
