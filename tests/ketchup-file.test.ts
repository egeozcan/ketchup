import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Mask } from '../src/engine/mask.ts';
import { ADJUSTMENTS } from '../src/engine/adjustments.ts';
import { NO_GUIDES, firstPlacement } from '../src/engine/guides.ts';
import { checkContents, describeParts, withoutParts } from '../src/files/check-contents.ts';
import { FileProblem } from '../src/files/file-problem.ts';
import { KETCHUP_TYPE, readKetchupFile, writeKetchupFile } from '../src/files/ketchup-file.ts';
import { stateBlobRefs, type BlobRef, type ProjectStateRecord } from '../src/storage/types.ts';
import * as canvasHelpers from '../src/utils/canvas-helpers.ts';
import { imageDataToBlob } from '../src/utils/canvas-helpers.ts';
import { DEFAULT_GRADIENT } from '../src/utils/gradients.ts';
import * as historySize from '../src/utils/history-size.ts';
import { HeldBlobs, mapBlobRefs, newProjectState, type ProjectContents } from '../src/utils/project-contents.ts';
import { deserializeLayers } from '../src/utils/storage-serialization.ts';
import { contentsOf, everything, expectSame, GRADIENT, GUIDES, H, image, ownBrush, PATTERN_ID, pixels, storeMask, TIP_ID, W } from './contents.ts';
import { HEAD, put, takeApart, type Json } from './file-parts.ts';
import { installStreams, readBlob } from './helpers.ts';
import { installPictures, crc32, png } from './pictures.ts';
import { installPixelCanvas } from './pixel-canvas.ts';

// The file of a project: that it gives back what was put in, whatever that
// is, and that whatever else is in one opens or is refused in good order.

beforeEach(() => {
  installStreams();
  installPixelCanvas();
  installPictures();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Reads a file as opening does, up to where it would be stored. */
async function open(file: Blob) {
  const project = await readKetchupFile(file);
  return { ...project, parts: await checkContents(project.contents) };
}

const problem = async (reading: Promise<unknown>): Promise<string> => {
  const error = await reading.then(() => null, e => e);
  expect(error).toBeInstanceOf(FileProblem);
  expect(error.name).toBe('FileProblem');
  return error.message;
};
const DAMAGED = "This file is damaged and can't be opened.";
const NEWER = 'This file was made by a newer Ketchup. Reload Ketchup to update it, then open the file again.';

/** A small project's file, changed in its manifest. */
async function changed(edit: (project: Json, manifest: Json, blobs: Uint8Array[]) => void, contents?: ProjectContents) {
  const { manifest, blobs } = await takeApart(await writeKetchupFile(contents ?? await simple()));
  edit(manifest.projects[0], manifest, blobs);
  return put(manifest, blobs);
}
async function simple(width = W, height = H) {
  const blobs = new HeldBlobs();
  return contentsOf([await pixels('a', blobs, 1, width, height), await pixels('b', blobs, 2, width, height)], blobs, width, height);
}

/** The lines for what `everything` has beside the older kinds of adjustment. */
const MORE_ADJUSTMENTS = { feature: 'more-adjustments', says: 'noise and newer adjustments', essential: false }, FILTERS = { feature: 'filters', says: 'filters', essential: false };
const NEWER_KINDS = [MORE_ADJUSTMENTS, FILTERS];

describe('a project with everything there is', () => {
  it('comes out of a file as it went in, and gives the same file again', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_766_000_000_000);
    const contents = await everything(), file = await writeKetchupFile(contents);
    expect(file.type).toBe(KETCHUP_TYPE);
    const { contents: got, unknown, leftOut, parts } = await open(file);
    expect([unknown, leftOut, parts]).toEqual([[], [], []]);
    expect(got.meta).toEqual(contents.meta);
    await expectSame(got, contents);
    // Each blob once, however many name it, and none that nothing does.
    expect(got.blobs.size).toBe(contents.blobs.size);
    const [a, b] = [await takeApart(await writeKetchupFile(got)), await takeApart(file)];
    expect(a.manifest).toEqual(b.manifest);
    expect(a.blobs).toEqual(b.blobs);
  });

  it('has names of its own for its blobs, so that it can lie beside what it is a copy of', async () => {
    const file = await writeKetchupFile(await everything());
    const [a, b] = [await open(file), await open(file)];
    expect([...a.contents.blobs.keys()].filter(ref => b.contents.blobs.has(ref))).toEqual([]);
  });

  it('is laid out as the plan says, since hosts read some of it', async () => {
    const contents = await everything(), file = await writeKetchupFile(contents);
    const { manifest, blobs } = await takeApart(file);
    expect(Object.keys(manifest)).toEqual(['app', 'saved', 'kind', 'needs', 'blobs', 'projects', 'brushes']);
    expect([manifest.app, manifest.kind, manifest.needs, manifest.projects.length]).toEqual(['Ketchup', 'project', NEWER_KINDS, 1]);
    expect(new Date(manifest.saved).toISOString()).toBe(manifest.saved);
    const [project] = manifest.projects;
    expect(Object.keys(project)).toEqual(['id', 'name', 'createdAt', 'updatedAt', 'state', 'stamps', 'thumbnail']);
    expect(manifest.blobs[project.thumbnail][1]).toBe('image/png');
    expect(blobs[project.thumbnail]).toEqual(new Uint8Array(await readBlob(contents.blobs.get(contents.thumbnailRef!)!)));
  });

  it('has its blobs named by mapBlobRefs as by stateBlobRefs', async () => {
    const contents = await everything(), refs = new Set<BlobRef>();
    mapBlobRefs({ ...contents, stamps: [], thumbnailRef: null, brushes: { tips: [], patterns: [], presets: [] } }, ref => refs.add(ref));
    expect([...refs].sort()).toEqual([...new Set(stateBlobRefs({ ...contents.state, projectId: '', historyIndex: -1 } as ProjectStateRecord))].sort());
    expect(refs.size).toBeGreaterThan(30);
  });

  /**
   * A new field in a project's state is lost by `normalizeState` until it is
   * there too. Say it there, in the fixture and here; and if a build without
   * it would show such a drawing wrongly, give the file a line of `needs`.
   */
  it('knows every field of a state', async () => {
    const { state } = await everything();
    const fields = (value: object): string => Object.keys(value).sort().join(' ');
    type Known = Record<keyof Required<ProjectContents['state']>, true>;
    const known = {
      activeBeforeChild: true, activeLayerId: true, canvasHeight: true, canvasWidth: true, layers: true, layersPanelOpen: true,
      panX: true, panY: true, selection: true, symmetryBeforeChild: true, toolSettings: true, viewportHeight: true, viewportWidth: true, viewTurn: true, zoom: true,
    } satisfies Known; // one more doesn't compile
    expect(fields(state)).toBe(fields(known));
    expect([...new Set(state.layers.flatMap(layer => Object.keys(layer)))].sort()).toEqual([
      'adjustment', 'alphaLocked', 'blendMode', 'clipped', 'closed', 'id', 'imageBlobRef', 'kind', 'mask', 'name', 'opacity',
      'parent', 'patches', 'pixelHash', 'visible',
    ]);
    expect(state.layers.filter(({ kind }) => kind === 'adjustment').length).toBe(ADJUSTMENTS.size + 2);
  });

  it('opens as the layers it was saved from', async () => {
    const contents = await everything(), { contents: got } = await open(await writeKetchupFile(contents));
    const load = ({ state, blobs }: ProjectContents) => {
      const held = new HeldBlobs();
      for (const [ref, blob] of blobs) held.blobs.set(ref, blob);
      return deserializeLayers(state.layers, W, H, held, { strict: true });
    };
    const [a, b] = [await load(got), await load(contents)];
    expect(a.layers.map(({ id }) => id)).toEqual(b.layers.map(({ id }) => id));
    const all = (layer: any) => layer.canvas && [...layer.canvas.getContext('2d').getImageData(0, 0, W, H).data.subarray(0, 4000)].join();
    expect(a.layers.map(all)).toEqual(b.layers.map(all));
  });
});

describe('a file that was cut or changed', () => {
  /** How much was inflated, and how many canvases were made. */
  function watch() {
    const asked = { inflated: 0, canvases: 0 }, Native = globalThis.DecompressionStream;
    vi.stubGlobal('DecompressionStream', class {
      readonly writable: WritableStream;
      readonly readable: ReadableStream;
      constructor(format: CompressionFormat) {
        const stream = new Native(format);
        this.writable = stream.writable;
        this.readable = stream.readable.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, controller) {
            asked.inflated += chunk.length;
            controller.enqueue(chunk);
          },
        }) as never);
      }
    });
    const create = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((name: string) => {
      if (name === 'canvas') asked.canvases++;
      return create(name);
    }) as never);
    return asked;
  }

  it('opens or is refused in words, wherever it is cut', async () => {
    const contents = await everything(), file = await writeKetchupFile(contents), { manifest } = await takeApart(file);
    const length = file.size - manifest.blobs.reduce((n: number, [size]: [number]) => n + size, 0);
    const cuts = new Set([0, 1, 4, 7, 8, 9, 12, 16, 19, 20, 21, length - 1, length]);
    let at = length;
    for (const [size] of manifest.blobs) cuts.add(at += size);
    cuts.delete(file.size);
    let x = 7;
    for (let i = 0; i < 200; i++) cuts.add((x = (x * 1103515245 + 12345) % 2147483648) % file.size);
    for (const cut of cuts) {
      const said = await problem(readKetchupFile(file.slice(0, cut)));
      if (cut < 8) expect(said).toBe("Ketchup can't open this kind of file");
      else expect(said).toMatch(/^This file is incomplete(: [\d.,]+ (bytes|KB|MB) of it are missing)?\. Copy or download it again\.$/);
      if (cut >= length) expect(said).toContain(' of it are missing');
    }
    // More than there should be does no harm.
    expect((await open(new Blob([file, 'x'.repeat(100)]))).parts).toEqual([]);
  });

  it('opens or is refused in words, whatever bytes in it are changed', async () => {
    const files = await Promise.all([everything(), simple(), simple(), simple()].map(async contents => (
      new Uint8Array(await readBlob(await writeKetchupFile(await contents))))));
    const asked = watch();
    await open(new Blob([files[0] as BlobPart]));
    const largest = asked.inflated;
    asked.inflated = asked.canvases = 0;
    vi.mocked(createImageBitmap).mockClear();
    let x = 99, opened = 0;
    const next = (n: number) => (x = (x * 1103515245 + 12345) % 2147483648) % n;
    for (let i = 0; i < 2000; i++) {
      const copy = files[i % 4].slice(), length = HEAD + new DataView(copy.buffer).getUint32(12);
      // In the head, in the manifest and among the blobs, one or a few at a time.
      for (let n = 1 + next(4); n > 0; n--) copy[i % 10 === 0 ? next(HEAD) : i % 10 < 3 ? next(length) : length + next(copy.length - length)] = next(256);
      try {
        await open(new Blob([copy]));
        opened++;
      } catch (error) {
        expect(error).toBeInstanceOf(FileProblem);
      }
    }
    expect(opened).toBeGreaterThan(1000);
    // No more than the pixels and masks of an untouched one, and no canvas but those that this browser makes of a picture.
    expect(asked.inflated / 2000).toBeLessThan(largest);
    expect(asked.inflated).toBeGreaterThan(0);
    expect(asked.canvases).toBe(vi.mocked(createImageBitmap).mock.settledResults.filter(({ type }) => type === 'fulfilled').length);
  }, 120_000);
});

describe('what stands in a manifest', () => {
  it.each([
    ['nothing', () => ''], ['no JSON', () => '{"app":'], ['a list', () => '[]'], ['null', () => 'null'],
    ['letters that are none', () => '{"app":"\\'],
  ])('is refused as damaged where it is %s', async (_what, text) => {
    expect(await problem(readKetchupFile(put(text())))).toBe(DAMAGED);
  });

  it.each<[string, (project: Json, manifest: Json, blobs: Uint8Array[]) => void]>([
    ['no projects', (_, m) => { m.projects = []; }],
    ['two projects', (p, m) => { m.projects.push(p); }],
    ['no state', p => { delete p.state; }],
    ['another kind', (_, m) => { m.kind = 'other'; }],
    ['blobs without a size', (_, m) => { m.blobs[0] = ['x']; }],
    ['a blob of a negative size', (_, m) => { m.blobs[0][0] = -1; }],
    ['blobs of more than any file', (_, m) => { m.blobs[0][0] = m.blobs[1][0] = 2 ** 53 - 1; }],
    ['a page without a width', p => { p.state.canvasWidth = 0; }],
    ['a page of half pixels', p => { p.state.canvasWidth = 10.5; }],
    ['a page wider than any', p => { p.state.canvasWidth = 16385; }],
    ['no layers', p => { p.state.layers = []; }],
    ['layers that are none', p => { p.state.layers = [null]; }],
    ['only a group', p => { p.state.layers = [{ kind: 'group', id: 'g', name: 'g' }]; }],
    ['a layer without an image', p => { delete p.state.layers[0].imageBlobRef; }],
    ['more layers than there can be', p => { p.state.layers = Array(1001).fill(p.state.layers[0]); }],
    ['an image that is not among the blobs', p => { p.state.layers[0].imageBlobRef = 99; }],
    ['an image by another name than a number', p => { p.state.layers[0].imageBlobRef = '0'; }],
    ['a hundred thousand patches of the page', p => { p.state.layers[0].patches = Array(100_000).fill({ x: 0, y: 0, width: W, height: H, blobRef: 0 }); }],
    ['a patch beyond the page', p => { p.state.layers[0].patches = [{ x: 1, y: 0, width: W, height: H, blobRef: 0 }]; }],
    ['a mask of another size', p => { p.state.layers[0].mask = { width: W, height: H + 1, blocks: [null, null] }; }],
    ['a mask of thousands of blocks', p => { p.state.layers[0].mask = { width: W, height: H, blocks: Array(5000).fill(null) }; }],
    ['a block of another size', p => { p.state.layers[0].mask = { width: W, height: H, blocks: [{ width: 5, height: 5, blobRef: 0 }, null] }; }],
    ['more stamps than there can be', p => { p.stamps = Array(21).fill({ blob: 0, createdAt: 1 }); }],
  ])('is refused as damaged with %s', async (_what, edit) => {
    expect(await problem(readKetchupFile(await changed(edit)))).toBe(DAMAGED);
  });

  it('says of a backup what it is', async () => {
    expect(await problem(readKetchupFile(await changed((_, m) => { m.kind = 'backup'; })))).toBe('This is a backup of several projects, not a single one.');
  });

  it('is refused where its checksum is another, or its version newer', async () => {
    const { manifest, blobs } = await takeApart(await writeKetchupFile(await simple()));
    expect(await problem(readKetchupFile(put(manifest, blobs, { crc: 1 })))).toBe(DAMAGED);
    expect(await problem(readKetchupFile(put(manifest, blobs, { version: 0 })))).toBe(DAMAGED);
    expect(await problem(readKetchupFile(put(manifest, blobs, { version: 2 })))).toBe(NEWER);
    // As of a file sent as text.
    const bytes = new Uint8Array(await readBlob(put(manifest, blobs)));
    expect(await problem(readKetchupFile(new Blob([bytes.subarray(0, 4), new Uint8Array([10]), bytes.subarray(6)])))).toBe(DAMAGED);
    expect(await problem(readKetchupFile(new Blob(['%PDF-1.7 and more'])))).toBe("Ketchup can't open this kind of file");
  });

  it('is refused unread where there is too much in it', async () => {
    const parse = vi.spyOn(JSON, 'parse');
    const files = [
      put(`{"blobs":[${'{},'.repeat((64 * 1024 * 1024 - 100) / 3)}{}]}`),
      put(`{"blobs":[],"x":${'['.repeat(5000)}${']'.repeat(5000)}}`),
    ];
    for (const file of files) expect(await problem(readKetchupFile(file))).toBe(DAMAGED);
    expect(parse).not.toHaveBeenCalled();
    parse.mockRestore();
    // While what stands in a name counts for nothing.
    const name = `${'[{,"\\'.repeat(819)}x`;
    const { contents } = await open(await changed(p => { p.name = name; p.state.layers[0].name = name; p.state.layers[1].more = 'y"[,'.repeat(200_000); }));
    expect([contents.meta.name, contents.state.layers[0].name]).toEqual([name, name]);
  });

  it('gives what is odd the value it is likest', async () => {
    const now = Date.now();
    const { contents } = await open(await changed((p, m) => {
      m.saved = 'yesterday';
      m.brushes = undefined;
      Object.assign(p, { id: 5, name: null, createdAt: 'x', updatedAt: 1e300, thumbnail: null });
      Object.assign(p.state, { activeLayerId: 'c', selection: { width: 1, height: 1, blobRef: 0 }, layersPanelOpen: 'no', zoom: 1, panX: 1 });
      Object.assign(p.state.toolSettings, { strokeColor: 'url(https://example.com/x)', fillColor: 7, activeTool: 'marker', fontFamily: 'x; y', stampSize: 1e9, brushSize: 'big' });
      Object.assign(p.state.layers[0], { id: 'b', name: 7, visible: 'x', opacity: 9, blendMode: 'constructor', parent: 'b', clipped: 1, kind: 'shape', canvas: 'x', more: { a: 1 }, big: 'x'.repeat(2 ** 20) });
      delete p.state.layers[1].name;
    }));
    const { state, meta } = contents, [a, b] = state.layers;
    expect(meta).toEqual({ name: 'Untitled', createdAt: expect.any(Number), updatedAt: expect.any(Number) });
    expect(meta.updatedAt).toBeGreaterThanOrEqual(now);
    expect(a).toEqual({ id: 'b', name: 'Layer 1', visible: true, opacity: 1, blendMode: 'normal', alphaLocked: false, parent: 'b', imageBlobRef: a.imageBlobRef });
    expect(b).toMatchObject({ name: 'Layer 2' });
    expect(b.id).toHaveLength(36);
    expect(state).toMatchObject({ activeLayerId: 'b', layersPanelOpen: true });
    expect([state.selection, state.zoom, state.panX]).toEqual([undefined, undefined, undefined]);
    expect(state.toolSettings).toMatchObject({ strokeColor: '#000000', fillColor: '#ff0000', activeTool: 'pencil', fontFamily: 'sans-serif', stampSize: 1600 });
    expect(JSON.stringify(state)).not.toContain('example.com');
  });

  it('has a page whose angle can\u2019t be read lie upright, where it was', async () => {
    const turned = async (viewTurn: unknown) => {
      const { contents: { state } } = await open(await changed(p => Object.assign(p.state, { zoom: 2, panX: -5, panY: 7, viewportWidth: 300, viewportHeight: 200, viewTurn })));
      expect(state).toMatchObject({ zoom: 2, panX: -5, panY: 7, viewportWidth: 300, viewportHeight: 200 });
      return 'viewTurn' in state ? state.viewTurn : 'none';
    };
    const sound = { angle: 17.25, mirrored: false, panX: 40, panY: -3 };
    expect(await turned(sound)).toEqual(sound);
    expect(await turned({ ...sound, angle: 377.25, more: 1 })).toEqual(sound);
    expect(await turned({ ...sound, angle: 0, mirrored: true })).toEqual({ ...sound, angle: 0, mirrored: true });
    for (const odd of [
      undefined, null, 17, [17], 'x', {}, { ...sound, angle: '17' }, { ...sound, angle: null }, { ...sound, mirrored: 1 }, { ...sound, panX: 1e9 },
      { ...sound, panY: undefined }, { ...sound, angle: 360 }, // which is upright
    ]) expect(await turned(odd), JSON.stringify(odd)).toBe('none');
    // Without a view there is none to turn.
    const { contents: { state } } = await open(await changed(p => Object.assign(p.state, { zoom: 'x', panX: 1, panY: 1, viewTurn: sound })));
    expect('viewTurn' in state).toBe(false);
  });

  it('keeps what it doesn\u2019t know of a layer, a megabyte at most', async () => {
    const more = { depth: [1, { a: 'b' }] };
    const { contents } = await open(await changed(p => { p.state.layers[0].more = more; p.state.layers[1].more = 'x'.repeat(2 ** 20); }));
    expect(contents.state.layers.map(layer => (layer as Json).more)).toEqual([more, undefined]);
  });

  it.each([[5], [''], ['x'.repeat(2 ** 20)], ['same'], [null]])('has ids that can be used in place of %.20s', async id => {
    const { contents: { state } } = await open(await changed(p => {
      p.state.layers = [{ ...p.state.layers[0], id }, { ...p.state.layers[1], id }, { kind: 'group', id: 'g', name: 'g' }].map((l, i) => (i === 1 ? { ...l, parent: 'g' } : l));
      p.state.activeLayerId = id;
    }));
    const ids = state.layers.map(layer => layer.id);
    expect(new Set(ids).size).toBe(3);
    expect(ids.every(id => typeof id === 'string' && id.length > 0 && id.length <= 64)).toBe(true);
    expect([state.activeLayerId, state.layers[1].parent]).toEqual([ids[0], 'g']);
  });

  it('has a blob of its own for each stamp and the thumbnail, which delete theirs, though layers may share one', async () => {
    const { contents: { state, stamps, thumbnailRef, blobs } } = await open(await changed((p, m) => {
      m.blobs.push([png(3, 3).size, 'image/png']);
      p.stamps = [{ blob: 2, createdAt: 1 }, { blob: 2, createdAt: 2 }];
      p.thumbnail = 2;
      p.state.layers = [2, 0, 0].map((imageBlobRef, i) => ({ ...p.state.layers[0], id: `l${i}`, imageBlobRef }));
    }).then(async file => new Blob([file, await readBlob(png(3, 3))])));
    const refs = [state.layers[0].imageBlobRef, state.layers[1].imageBlobRef, stamps[0].blobRef, stamps[1].blobRef, thumbnailRef];
    expect(new Set(refs).size).toBe(5);
    expect([...blobs.keys()].sort()).toEqual([...refs].sort());
    expect(state.layers[2].imageBlobRef).toBe(state.layers[1].imageBlobRef);
  });

  it.each([['tomorrow'], [-1], [1e300], [Date.UTC(2099, 0)], [1.5], [null]])('has dates that have been in place of %s', async date => {
    const { contents: { meta, stamps } } = await open(await changed((p, m) => {
      Object.assign(p, { createdAt: date, updatedAt: date });
      m.saved = '2025-12-24T10:00:00.000Z';
      m.blobs.push([png(3, 3).size, 'image/png']);
      p.stamps = [{ blob: m.blobs.length - 1, createdAt: date }];
    }).then(async file => new Blob([file, await readBlob(png(3, 3))])));
    const saved = Date.parse('2025-12-24T10:00:00.000Z');
    expect([meta.createdAt, meta.updatedAt, stamps[0].createdAt]).toEqual([saved, saved, saved]);
  });
});

describe('newer adjustments in a file', () => {
  it('are there as they were, and it is said what an older build shows without', async () => {
    const contents = await everything(), { layers } = contents.state, known = ['brightness-contrast', 'levels', 'curves', 'hue-saturation', 'color-balance', 'invert'];
    const needs = async (kinds: (type: string) => boolean) => {
      const some = layers.filter(({ adjustment }) => !adjustment || kinds(adjustment.type));
      const file = await writeKetchupFile({ ...contents, state: { ...contents.state, layers: some } }), { contents: got, unknown } = await open(file);
      expect(unknown).toEqual([]);
      expect(got.state.layers.map(({ adjustment }) => adjustment)).toEqual(some.map(({ adjustment }) => adjustment));
      return (await takeApart(file)).manifest.needs;
    };
    expect(await needs(type => known.includes(type))).toEqual([]);
    for (const [kind] of [...ADJUSTMENTS].filter(([type]) => !known.includes(type))) {
      expect(await needs(type => type === kind)).toEqual([['blur', 'sharpen', 'pixelate'].includes(kind) ? FILTERS : MORE_ADJUSTMENTS]);
    }
  });
});

describe('guides in a file', () => {
  it('are where they were, and only while they are on is it said what an older build goes without', async () => {
    const contents = await everything(), tools = contents.state.toolSettings;
    expect(tools.guides).toEqual(GUIDES);
    const needs = async (guides: unknown) => {
      const file = await writeKetchupFile({ ...contents, state: { ...contents.state, toolSettings: { ...tools, guides } } });
      const { contents: got, unknown } = await open(file);
      expect(unknown).toEqual([]);
      return [(await takeApart(file)).manifest.needs, got.state.toolSettings.guides];
    };
    expect(await needs(GUIDES)).toEqual([NEWER_KINDS, GUIDES]);
    const on = { ...GUIDES, on: true };
    expect(await needs(on)).toEqual([[{ feature: 'guides', says: 'the perspective guides or grid', essential: false }, ...NEWER_KINDS], on]);
    // One from before there were any.
    expect(await needs(undefined)).toEqual([NEWER_KINDS, NO_GUIDES]);
    // From anywhere: whatever isn't one is as if it had never been placed.
    expect((await needs({ on: true, kind: 'five', lines: 'x', placed: { one: { points: [{ x: 1e300, y: null }] }, grid: { points: [{ x: 1, y: 2 }], angle: 500, spacing: 1e9 }, __proto__: 5 } }))[1])
      .toMatchObject({ on: true, kind: 'one', lines: true, follow: true, placed: { one: firstPlacement('one', W, H), grid: { points: [{ x: 1, y: 2 }], spacing: 1024 } } });
  });
});

describe('the gradient in a file', () => {
  it('is the one that was in use, or the usual one, and nothing that an older build has to be told of', async () => {
    const contents = await everything(), tools = contents.state.toolSettings;
    const comesBack = async (gradient: unknown) => {
      const file = await writeKetchupFile({ ...contents, state: { ...contents.state, toolSettings: { ...tools, gradient } } });
      expect((await takeApart(file)).manifest.needs).toEqual(NEWER_KINDS);
      return (await open(file)).contents.state.toolSettings.gradient;
    };
    expect([tools.gradient, await comesBack(GRADIENT)]).toEqual([GRADIENT, GRADIENT]);
    expect(await comesBack(undefined)).toEqual(DEFAULT_GRADIENT);
    expect(await comesBack({ ...GRADIENT, kind: 'spiral', stops: [{ at: 0.5, colour: 'url(x)' }], opacity: 1e9 })).toEqual({ ...DEFAULT_GRADIENT, reverse: true });
  });
});

describe('what a file needs', () => {
  const withNeeds = (needs: unknown) => changed((_, m) => { m.needs = needs; });
  const line = (rest: object) => ({ feature: 'live-filters', says: 'live filters on 2 layers', essential: false, ...rest });

  it('is told of where the drawing can do without', async () => {
    expect((await open(await withNeeds([line({}), line({ says: ` a\n  b${'c'.repeat(1e6)}` }), line({ says: 5 })]))).unknown)
      .toEqual(['live filters on 2 layers', `a b${'c'.repeat(197)}`, 'live-filters']);
    expect((await open(await withNeeds(undefined))).unknown).toEqual([]);
  });

  it('refuses the file where it is essential, or doesn\u2019t say', async () => {
    for (const essential of [true, undefined, 'no']) expect(await problem(open(await withNeeds([line({}), line({ essential })])))).toBe(NEWER);
  });

  it('is damaged where it is more than there can be', async () => {
    for (const needs of ['x', [5], [line({ feature: 'x'.repeat(65) })], Array(101).fill(line({}))]) {
      expect(await problem(open(await withNeeds(needs)))).toBe(DAMAGED);
    }
    expect(await problem(open(await withNeeds(Array(400_000).fill(line({})))))).toBe(DAMAGED);
  });
});

describe('the memory that a file would take', () => {
  /** A project of layers that say they are of this size, as no one has the pixels for them. */
  const claimed = async (count: number, side: number, edit: (project: Json) => void = () => {}) => changed(p => {
    const [layer] = p.state.layers;
    Object.assign(p.state, { canvasWidth: side, canvasHeight: side });
    p.state.layers = Array.from({ length: count }, (_, i) => ({ ...layer, id: `l${i}` }));
    edit(p);
  });

  it('is asked about past the budget and refused past four gigabytes, with nothing decoded', async () => {
    const inflate = vi.spyOn(canvasHelpers, 'inflateTo');
    vi.spyOn(historySize, 'openingBudget').mockReturnValue(100 * 2 ** 20);
    const small = await readKetchupFile(await claimed(1, 5000)), large = await readKetchupFile(await claimed(2, 5000));
    expect([small.isLarge, small.bytes, large.isLarge, large.bytes]).toEqual([false, 1e8, true, 2e8]);
    expect(await problem(readKetchupFile(await claimed(5, 16384)))).toBe('This project is too large: its layers would take 5.4 GB.');
    expect(inflate).not.toHaveBeenCalled();
  });

  it('counts masks, also those of adjustments alone and of a blob that thousands name', async () => {
    vi.spyOn(historySize, 'openingBudget').mockReturnValue(2 ** 30);
    const side = 8192, blobs = new HeldBlobs(), tiles = Mask.tiles(1024, 1024, Array.from({ length: 16 }, (_, i) => new Uint8Array(65536).fill(i + 1)));
    const block = await storeMask(tiles, blobs);
    const contents = await simple(64, 64);
    contents.blobs.set(block.blobRef!, blobs.blobs.get(block.blobRef!)!);
    contents.state.selection = { ...block, width: 64, height: 64 }; // only so that the blob is in the file
    // The writer looks at it too: so it is put in by hand.
    delete contents.state.selection;
    const { manifest, blobs: parts } = await takeApart(await writeKetchupFile({ ...contents, blobs: new Map([...contents.blobs].slice(0, 2)) }));
    const bytes = new Uint8Array(await readBlob(blobs.blobs.get(block.blobRef!)!));
    manifest.blobs.push([bytes.length, 'application/octet-stream']);
    const { blobRef: _ref, ...record } = block, [layer] = manifest.projects[0].state.layers;
    const masked = (count: number) => {
      Object.assign(manifest.projects[0].state, {
        canvasWidth: side, canvasHeight: side,
        layers: [layer, ...Array.from({ length: count }, (_, i) => ({
          id: `adj${i}`, name: 'x', kind: 'adjustment', adjustment: { type: 'negative', settings: {} },
          mask: { outside: 0, enabled: true, linked: true, width: side, height: side, blocks: Array(64).fill({ ...record, blobRef: 2 }) },
        }))],
      });
      return put(manifest, [...parts, bytes]);
    };
    const some = await readKetchupFile(masked(4)), many = await readKetchupFile(masked(20));
    expect([some.bytes, some.isLarge]).toEqual([2 ** 28 + 4 * 2 ** 26, false]);
    expect([many.bytes, many.isLarge]).toEqual([2 ** 28 + 20 * 2 ** 26, true]);
    expect(await problem(readKetchupFile(masked(70)))).toMatch(/^This project is too large/);
    expect(await checkContents(many.contents)).toEqual([]);
  });

  it('refuses what takes far more to open than it is worth', async () => {
    // 1000 layers of a pixel, each with an image that says it is of 1000 × 1000.
    const blobs = new HeldBlobs(), head = new DataView(new ArrayBuffer(16));
    [0x4b544348, 1, 1000, 1000].forEach((n, i) => head.setUint32(i * 4, n));
    const ref = await blobs.put(new Blob([head.buffer]));
    const layer = await pixels('a', blobs, 1, 1, 1);
    const contents = contentsOf(Array.from({ length: 1000 }, (_, i) => ({ ...layer, id: `l${i}`, imageBlobRef: ref })), blobs, 1, 1);
    blobs.blobs.delete(layer.imageBlobRef!);
    expect(await problem(writeKetchupFile(contents))).toBe("This project couldn't be saved as a file.");
  });
});

describe('the brush of a file', () => {
  const withBrush = async (edit: (brushes: Json, manifest: Json) => void) => {
    const contents = await simple(), blobs = new HeldBlobs(), brushes = await ownBrush(blobs);
    for (const [ref, blob] of blobs.blobs) contents.blobs.set(ref, blob);
    return changed((_, m) => edit(m.brushes, m), { ...contents, brushes });
  };

  it('keeps ids as long as an import makes them', async () => {
    const { contents: { brushes }, leftOut } = await open(await withBrush(() => {}));
    expect([brushes.tips[0].id, brushes.patterns[0].id, brushes.presets[0].tipId, leftOut]).toEqual([TIP_ID, PATTERN_ID, TIP_ID, []]);
  });

  it.each<[string, (brushes: Json) => void, number[]]>([
    ['a tip larger than any', b => { Object.assign(b.tips[0].mask, { width: 8192, height: 8192 }); }, [0, 1, 0]],
    ['a tip whose id is too long', b => { b.tips[0].id += 't'; }, [0, 1, 0]],
    ['a second tip', b => { b.tips.push({ ...b.tips[0], id: 'other', name: 'Leaf' }); }, [1, 1, 1]],
    ['a pattern that is built in', b => { b.patterns[0].id = 'paper'; }, [1, 0, 0]],
    ['a pattern larger than any', b => { b.patterns[0].heights.width = 1025; }, [1, 0, 0]],
    ['a preset of another tip', b => { b.presets[0].descriptor.tip.imageId = 'x'; }, [1, 1, 0]],
    ['a second preset', b => { b.presets.push(b.presets[0]); }, [1, 1, 1]],
  ])('leaves out and names %s', async (_what, edit, left) => {
    const { contents: { brushes }, leftOut, parts } = await open(await withBrush(edit));
    expect([brushes.tips.length, brushes.patterns.length, brushes.presets.length]).toEqual(left);
    expect(leftOut).toContain(leftOut.includes('Canvas') ? 'Canvas' : 'Leaf');
    expect(parts).toEqual([]);
  });

  it('is damaged where it isn\u2019t even a list', async () => {
    expect(await problem(open(await withBrush(b => { b.tips = 'x'; })))).toBe(DAMAGED);
    expect(await problem(open(await withBrush((_, m) => { m.brushes = 5; })))).toBe(DAMAGED);
  });
});

describe('what of a project can\u2019t be read', () => {
  /** The same with one of its blobs damaged, or another in its place. */
  async function damaged(which: (contents: ProjectContents) => BlobRef, make: (blob: Blob) => Promise<Blob> | Blob = async blob => {
    const bytes = new Uint8Array(await readBlob(blob)).slice(), at = Math.floor(bytes.length * 0.6);
    for (let i = at; i < Math.min(bytes.length, at + 40); i++) bytes[i] ^= 0x5a;
    return new Blob([bytes], { type: blob.type });
  }) {
    const contents = await everything(), ref = which(contents);
    contents.blobs.set(ref, await make(contents.blobs.get(ref)!));
    // As it is in storage it goes into the file, and is found on the way out.
    const project = await readKetchupFile(await writeKetchupFile(contents));
    return { ...project, parts: await checkContents(project.contents) };
  }
  const layer = (contents: ProjectContents, id: string) => contents.state.layers.find(l => l.id === id)!;

  it.each<[string, (contents: ProjectContents) => BlobRef, string]>([
    ['a layer', c => layer(c, 'mode 3').imageBlobRef!, 'the layer \u201cmode 3\u201d'],
    ['a picture that two layers share', c => layer(c, 'paper').imageBlobRef!, 'the layers \u201cpaper\u201d and \u201cSame picture\u201d'],
    ['an old picture', c => layer(c, 'old').imageBlobRef!, `the layer \u201c${'n'.repeat(60)}\u2026\u201d`],
    ['a patch', c => layer(c, 'paper').patches![1].blobRef, 'the layer \u201cpaper\u201d'],
    ['a block of a mask', c => layer(c, 'inner').mask!.blocks[0]!.blobRef!, 'a part of the mask of \u201cInner\u201d'],
    ['the selection', c => c.state.selection!.blobRef!, 'what was selected'],
    ['a stamp', c => c.stamps[2].blobRef, 'a recent stamp'],
    ['the tip', c => c.brushes.tips[0].mask.blobRef!, 'the brush \u201cLeaf\u201d'],
    ['the pattern', c => c.brushes.patterns[0].heights.blobRef!, 'the brush \u201cLeaf\u201d'],
  ])('is found, named and taken out where it is %s', async (_what, which, named) => {
    const { contents, parts } = await damaged(which);
    expect(describeParts(parts)).toBe(named);
    const rest = await withoutParts(contents, parts);
    expect(await checkContents(rest)).toEqual([]);
    // All else is as it was, each layer in its place.
    const about = ({ state }: ProjectContents) => state.layers.map(({ id, name, parent, clipped, kind }) => ({ id, name, parent, clipped, kind }));
    expect(about(rest)).toEqual(about(contents));
    // It can be saved again, and names just the blobs it has.
    await expectSame((await open(await writeKetchupFile(rest))).contents, rest);
    expect(contents.blobs.size - rest.blobs.size).toBeGreaterThanOrEqual(-1);
  });

  it('leaves a clipped layer on its base, which is blank', async () => {
    const { contents, parts } = await damaged(c => layer(c, 'paper').imageBlobRef!);
    const { state, blobs } = await withoutParts(contents, parts), held = new HeldBlobs();
    for (const [ref, blob] of blobs) held.blobs.set(ref, blob);
    const { layers } = await deserializeLayers(state.layers, W, H, held, { strict: true });
    const [paper, old] = layers as any[];
    expect([old.clipped, paper.alphaLocked, paper.canvas.width]).toEqual([true, true, W]);
    expect(paper.canvas.getContext('2d').getImageData(0, 0, W, H).data.every((v: number) => v === 0)).toBe(true);
    expect(state.layers[0]).not.toHaveProperty('patches');
    expect(state.layers[0]).not.toHaveProperty('pixelHash');
  });

  it('is none of what a browser says of a file it can\u2019t read just now', async () => {
    const { contents } = await readKetchupFile(await writeKetchupFile(await everything()));
    vi.spyOn(canvasHelpers, 'checkImage').mockRejectedValue(new DOMException('gone', 'NotReadableError'));
    await expect(checkContents(contents)).rejects.toThrow('gone');
  });

  it('refuses a project of which nothing is left', async () => {
    const contents = await simple();
    for (const ref of contents.blobs.keys()) contents.blobs.set(ref, new Blob());
    expect(await problem(checkContents(contents))).toBe(DAMAGED);
  });

  it.each<[string, (contents: ProjectContents) => BlobRef, () => Blob | Promise<Blob>, string]>([
    ['a patch', c => layer(c, 'paper').patches![0].blobRef, () => imageDataToBlob(image(29, 20, 1)), 'layer'],
    ['a mask', c => layer(c, 'inner').mask!.blocks[0]!.blobRef!, async () => {
      const blobs = new HeldBlobs();
      return blobs.get((await storeMask(Mask.tiles(1024, 41, Array(4).fill(new Uint8Array(65536).fill(7))), blobs)).blobRef!);
    }, 'mask'],
    ['a stamp', c => c.stamps[0].blobRef, () => png(4097, 1, null), 'stamp'],
    ['a layer that is no picture', c => layer(c, 'mode 3').imageBlobRef!, () => new Blob(['GIF89a and so on, which no layer is'], { type: 'image/png' }), 'layer'],
    ['a layer of an unknown version', c => layer(c, 'mode 3').imageBlobRef!, () => new Blob([new Uint8Array([0x4b, 0x54, 0x43, 0x48, 0, 0, 0, 9, 0, 0, 0, 3, 0, 0, 0, 3])]), 'layer'],
  ])('is so of %s of another size or kind than its record says', async (_what, which, make, kind) => {
    const { parts } = await damaged(which, make);
    expect(parts.map(part => part.kind)).toEqual([kind]);
  });

  it('is no matter where it is the thumbnail, which the next save makes anew', async () => {
    for (const make of [undefined, () => png(1025, 1, null), () => new Blob()]) {
      const { contents, parts } = await damaged(c => c.thumbnailRef!, make);
      expect([contents.thumbnailRef, parts]).toEqual([null, []]);
    }
  });

  it('is looked for in each blob once, and told of in layers', async () => {
    const { contents } = await readKetchupFile(await writeKetchupFile(await everything()));
    const check = vi.spyOn(canvasHelpers, 'checkImage'), told: number[] = [];
    await checkContents(contents, { onProgress: (done, total) => { expect(total).toBe(contents.state.layers.length); told.push(done); } });
    expect(new Set(check.mock.calls.map(([blob]) => blob)).size).toBe(check.mock.calls.length);
    expect(told).toEqual([...told].sort((a, b) => a - b));
    expect(told.at(-1)).toBe(contents.state.layers.length);
  });

  it('stops where the signal is given', async () => {
    const { contents } = await readKetchupFile(await writeKetchupFile(await everything())), stop = new AbortController();
    const check = checkContents(contents, { signal: stop.signal, onProgress: () => stop.abort() });
    await expect(check).rejects.toMatchObject({ name: 'AbortError' });
    await expect(readKetchupFile(await writeKetchupFile(contents), { signal: stop.signal })).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('a new project of layers', () => {
  it('has the tools of a new one and its top layer that shows active', async () => {
    const blobs = new HeldBlobs(), [a, b, c] = [await pixels('a', blobs), await pixels('b', blobs), await pixels('c', blobs)];
    const group = { id: 'g', name: 'g', kind: 'group' as const, visible: false, opacity: 1, blendMode: 'normal' };
    const state = newProjectState([a, b, { ...c, parent: 'g' }, group], W, H);
    expect(state).toMatchObject({ activeLayerId: 'b', canvasWidth: W, canvasHeight: H, layersPanelOpen: true });
    expect(state).not.toHaveProperty('zoom');
    expect(newProjectState([{ ...a, visible: false }], W, H).activeLayerId).toBe('a');
    const contents = { ...contentsOf([], blobs), state };
    await expectSame((await open(await writeKetchupFile(contents))).contents, contents);
  });
});
