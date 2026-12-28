import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Mask, MASK_TILE_BYTES } from '../src/engine/mask.ts';
import { ellipsePoints, rasterise } from '../src/engine/mask-ops.ts';
import { StorageNotFoundError } from '../src/storage/errors.ts';
import { ProjectService } from '../src/storage/project-service.ts';
import { MockBackend } from '../src/storage/testing/mock-backend.ts';
import { createBlobRef, stateBlobRefs, type BlobRef, type ProjectStateRecord, type SerializedHistoryEntry, type SerializedLayer } from '../src/storage/types.ts';
import type { HistoryEntry, Layer, LayerMask, LayerSnapshot } from '../src/types.ts';
import { historyCost, historyThatFits, serializedHistoryCost } from '../src/utils/history-size.ts';
import { deserializeLayers, deserializeHistoryEntry, serializeHistoryEntry, serializeLayerMask, serializeLayerMeta } from '../src/utils/storage-serialization.ts';
import { covers } from './editor.ts';
import { installStreams, makeAdjustment, makeGroup } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { drawing, H, stackEditor, stackText, W } from './stack-editor.ts';

// What is stored of groups, clipping, masks and adjustments, and what becomes
// of it where storage lost or never had a part of that.

beforeEach(() => {
  installStreams();
  installPixelCanvas();
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const oval = (x: number, width = W, height = H) => rasterise(width, height, ellipsePoints({ x, y: 2, w: 40, h: 60 }), true);
const masked = (mask: Mask, rest: Partial<LayerMask> = {}): LayerMask => ({ mask, outside: 0, enabled: true, linked: true, ...rest });
const blobs = (backend: MockBackend): Map<BlobRef, Blob> => (backend.blobs as any)._blobs;
const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => {});

/** An editor with all kinds of layers, saved. */
async function everything() {
  const s = await stackEditor('a g[b+c h[d]]+adj e', {
    active: 'c',
    change: {
      a: { mask: masked(oval(3), { linked: false }) } as Partial<Layer>,
      g: { mask: masked(oval(30), { outside: 255, enabled: false }), opacity: 0.5, closed: true } as Partial<Layer>,
      h: { blendMode: 'multiply', mask: masked(oval(30), { outside: 255 }) } as Partial<Layer>,
      adj: { adjustment: { type: 'later', settings: { level: 3, curve: [[0, 1]] } }, mask: masked(oval(9)), opacity: 0.25 } as Partial<Layer>,
    },
  });
  await s.save();
  const layers = async () => (await s.state()).layers;
  /** Has what is stored be otherwise. */
  const change = async (edit: (state: ProjectStateRecord) => void) => {
    const state = structuredClone(await s.state());
    edit(state);
    await s.backend.state.save(state);
  };
  return { ...s, layers, change, backend: s.backend as MockBackend };
}

describe('a stack with everything there is', () => {
  it('is stored and opened again as it is, a kind of adjustment nobody knows included', async () => {
    const s = await everything();
    const next = await s.reload();
    expect(drawing(next)).toEqual(drawing(s));
    expect(next.app._notice).toBe('');
    // Its records hold a picture where there is one.
    const kinds = (await s.layers()).map(({ id, kind, imageBlobRef }) => [id, kind, typeof imageBlobRef]);
    expect(kinds).toEqual([
      ['a', undefined, 'string'], ['b', undefined, 'string'], ['c', undefined, 'string'], ['d', undefined, 'string'],
      ['h', 'group', 'undefined'], ['g', 'group', 'undefined'], ['adj', 'adjustment', 'undefined'], ['e', undefined, 'string'],
    ]);
  });

  it('writes again only what is another than at the last save, also after a reload', async () => {
    const s = await everything(), put = vi.spyOn(s.backend.blobs, 'put');
    for (const again of [false, true]) {
      const editor = again ? await s.reload() : s;
      editor.app._renderThumbnail = async () => null;
      const before = await s.layers(), opacity = again ? 0.7 : 0.6;
      put.mockClear();
      editor.app._buildContextValue().setLayerOpacity('g', opacity, true);
      await editor.save();
      expect(put).not.toHaveBeenCalled();
      expect(await s.layers()).toEqual(before.map(layer => (layer.id === 'g' ? { ...layer, opacity } : layer)));
      // Another mask is written, and only that; what it was before goes.
      editor.app._state = {
        ...editor.app._state, layers: editor.app._state.layers.map((l: Layer) => (l.id === 'a' ? { ...l, mask: masked(oval(again ? 60 : 50)) } : l)),
      };
      editor.app._markDirty();
      await editor.save();
      expect(put).toHaveBeenCalledTimes(1);
      const [old, now] = [before, await s.layers()].map(layers => layers[0].mask!.blocks[0]!.blobRef!);
      expect([blobs(s.backend).has(old), blobs(s.backend).has(now)]).toEqual([false, true]);
    }
  });

  it('has just the blobs that its records point at, and none once the project is deleted', async () => {
    const s = await everything();
    s.ctx().layerCommand('delete', ['g']);
    s.ctx().layerCommand('duplicate', ['a']);
    await s.save();
    const refs = new Set<BlobRef>();
    const collect = (value: unknown) => {
      if (typeof value !== 'object' || value === null) return;
      for (const [key, v] of Object.entries(value)) {
        if ((key === 'blobRef' || key === 'imageBlobRef') && typeof v === 'string') refs.add(createBlobRef(v));
        else collect(v);
      }
    };
    collect(await s.state());
    collect((await s.records()).map(r => r.entry));
    expect(new Set(stateBlobRefs(await s.state())).size).toBe((await s.layers()).filter(l => l.imageBlobRef).length + (await s.layers()).filter(l => l.mask).length);
    const thumbnail = (await s.backend.projects.get(s.project.id))?.thumbnailRef;
    if (thumbnail) refs.add(thumbnail);
    expect([...blobs(s.backend).keys()].sort()).toEqual([...refs].sort());
    const service = new ProjectService(s.backend);
    expect(await service.collectGarbage()).toBe(0);
    expect([...blobs(s.backend).keys()].sort()).toEqual([...refs].sort());
    await service.deleteProject(s.project.id);
    expect(blobs(s.backend).size).toBe(0);
  });

  it('keeps blobs of masks that other steps have too when one of them goes', async () => {
    const s = await everything();
    // Two steps with the very same mask in them: each has a blob of its own.
    s.ctx().layerCommand('delete', ['a']);
    s.canvas.undo();
    s.ctx().setLayerVisibility('e', false);
    s.ctx().layerCommand('delete', ['a']);
    await s.save();
    const maskOf = (e: SerializedHistoryEntry) => (e.type === 'stack' ? e.removed[0]?.mask?.mask : e.type === 'delete-layer' ? e.layer.mask?.mask : undefined);
    s.canvas.undo();
    s.ctx().layerCommand('group', ['a']);
    s.ctx().layerCommand('delete', ['a']);
    await s.save();
    const [last] = (await s.records()).map(r => maskOf(r.entry)).filter(m => m !== undefined).slice(-1);
    expect(blobs(s.backend).has(last.blobRef!)).toBe(true);
    const next = await s.reload();
    next.canvas.undo();
    expect(covers(next.app._state.layers.find((l: Layer) => l.id === 'a').mask.mask)).toBe(covers(oval(3)));
  });
});

describe('a mask in blocks', () => {
  const WIDE = 2100, HIGH = 1100, COLS = Math.ceil(WIDE / 256);
  const noise = (seed: number) => Uint8Array.from({ length: MASK_TILE_BYTES }, (_, i) => (i * seed) & 255);
  /** A mask with data in these tiles, given by column and row, and 255 elsewhere. */
  const large = (...parts: [number, number, Uint8Array][]) => {
    const tiles = new Array(COLS * Math.ceil(HIGH / 256)).fill(255);
    for (const [col, row, tile] of parts) tiles[row * COLS + col] = tile;
    return Mask.tiles(WIDE, HIGH, tiles);
  };

  it('is written block by block, and only those that were painted on', async () => {
    const backend = new MockBackend(), [a, b, c] = [noise(3), noise(5), noise(7)];
    const put = vi.spyOn(backend.blobs, 'put');
    // In the first block, the second, and the last, at the bottom right.
    const one = large([0, 0, a], [4, 1, b], [8, 4, a]);
    const first = await serializeLayerMask(masked(one, { outside: 255 }), backend.blobs);
    expect(first.blocks.map(block => block && [block.width, block.height])).toEqual([[1024, 1024], [1024, 1024], null, null, null, [52, 76]]);
    expect(put).toHaveBeenCalledTimes(3);

    const two = large([0, 0, a], [4, 1, c], [8, 4, a]), saved = { mask: one, stored: first };
    const second = await serializeLayerMask(masked(two, { outside: 255 }), backend.blobs, saved, first);
    expect(put).toHaveBeenCalledTimes(4);
    expect(second.blocks.map((block, i) => block === first.blocks[i])).toEqual([true, false, true, true, true, true]);
    // One that isn't in storage any more, or was left by another save, is no use.
    const elsewhere = structuredClone(second);
    elsewhere.blocks[0]!.blobRef = createBlobRef('another');
    const third = await serializeLayerMask(masked(two, { outside: 255 }), backend.blobs, { mask: two, stored: second }, elsewhere);
    expect(put).toHaveBeenCalledTimes(5);
    expect(third.blocks[0]!.blobRef).not.toBe(second.blocks[0]!.blobRef);

    const record: SerializedLayer = { ...serializeLayerMeta(makeGroup('g')), mask: third };
    const { layers, maskLost } = await deserializeLayers([record], WIDE, HIGH, backend.blobs);
    expect(maskLost).toBe(false);
    expect(covers(layers[0].mask!.mask)).toBe(covers(two));
  });

  it('is all of one kind without a blob', async () => {
    const backend = new MockBackend(), put = vi.spyOn(backend.blobs, 'put');
    const { blocks } = await serializeLayerMask(masked(Mask.rect(WIDE, HIGH, { x: 0, y: 0, w: 1024, h: HIGH })), backend.blobs);
    expect(put).not.toHaveBeenCalled();
    expect(blocks.map(block => block !== null)).toEqual([true, false, false, true, false, false]);
  });
});

describe('what storage lost', () => {
  const LOST = 'Part of a layer’s mask couldn’t be read.';

  it.each<[string, (s: Awaited<ReturnType<typeof everything>>, ref: BlobRef) => unknown]>([
    ['isn\'t there', (s, ref) => blobs(s.backend).delete(ref)],
    ['is damaged', (s, ref) => blobs(s.backend).set(ref, new Blob([new Uint8Array(40)]))],
    ['has a record that makes no sense', s => s.change(state => { (state.layers[0].mask!.blocks as unknown[])[0] = { kind: 'wrong' }; })],
    ['has no list of its blocks', s => s.change(state => { delete (state.layers[0].mask as { blocks?: unknown }).blocks; })],
    ['is of another size', s => s.change(state => { state.layers[0].mask!.width = 4000; })],
  ])('of a mask, where a block %s, shows as beyond the page, and is told', async (_, lose) => {
    const s = await everything();
    quiet();
    await lose(s, (await s.layers())[0].mask!.blocks[0]!.blobRef!);
    const next = await s.reload(), was = drawing(s), is = drawing(next);
    expect(next.app._notice).toBe(LOST);
    expect(is.layers.slice(1)).toEqual(was.layers.slice(1));
    expect(is.layers[0]).toEqual({ ...was.layers[0], mask: { ...was.layers[0].mask, mask: covers(Mask.tiles(W, H, [0])) } });
    // Which is then how it is, and told no more.
    next.draw(1);
    await next.save();
    expect((await s.reload()).app._notice).toBe('');
  });

  it.each(['NotReadableError', 'NotFoundError', 'Error'])('may be there again: a block failing with a %s fails the load, and what is stored stays', async name => {
    const s = await everything(), stored = JSON.stringify(await s.state()), errors = quiet();
    const ref = (await s.layers())[0].mask!.blocks[0]!.blobRef!, get = s.backend.blobs.get.bind(s.backend.blobs);
    vi.spyOn(s.backend.blobs, 'get').mockImplementation(async asked => {
      if (asked === ref) throw new DOMException('not now', name);
      return get(asked);
    });
    const { app } = await stackEditor('x', {});
    app._backend = s.backend;
    app._projectService = new ProjectService(s.backend);
    app._projects = [s.project];
    app._currentProject = s.project;
    await app._loadProject(s.project.id);
    expect(errors).toHaveBeenCalled();
    // The work goes on in a project of its own; nothing is saved over this one.
    expect(app._currentProject?.id).not.toBe(s.project.id);
    expect(JSON.stringify(await s.state())).toBe(stored);
  });

  it('of the structure, as with a host\'s backend that stores only what it knows, leaves the pixels at the top level', async () => {
    const s = await everything();
    // As a build of before would write its records.
    await s.change(state => {
      state.layers = state.layers.map(({ id, name, visible, opacity, blendMode, alphaLocked, imageBlobRef }) => (
        { id, name, visible, opacity, blendMode, alphaLocked, imageBlobRef }) as SerializedLayer);
    });
    const next = await s.reload();
    expect(stackText(next)).toBe('a b c d e (c)');
    expect(next.app._notice).toBe('Some groups or adjustments of this drawing couldn’t be read and are missing.');
    next.draw(1);
    await next.save();
    expect((await s.reload()).app._notice).toBe('');
  });

  it('of a layer takes the filters along that were for it alone, and says which', async () => {
    const s = await stackEditor('a+noise+b+noise2+noise3 g[c+noise4] d', { active: 'a', change: { noise2: { name: 'Soft' }, noise3: { name: 'Grain' }, noise4: { name: 'Speckles' } } });
    await s.save();
    /** Without the image of this one as well. */
    const without = async (id: string) => {
      const state = structuredClone(await s.state());
      state.layers = state.layers.map(layer => (layer.id === id ? { ...layer, imageBlobRef: undefined } as SerializedLayer : layer));
      await s.backend.state.save(state);
      const next = await s.reload();
      return [stackText(next), next.app._notice];
    };
    const some = 'Some groups or adjustments of this drawing couldn’t be read and are missing.';
    expect(await without('c')).toEqual(['a+noise+b+noise2+noise3 g[] d (a)', `${some} “Speckles”, which was for them, is gone too.`]);
    expect(await without('b')).toEqual(['a+noise g[] d (a)', `${some} “Soft”, “Grain” and “Speckles”, which were for them, are gone too.`]);
  });

  it('of all layers with pixels leaves an empty one to paint on', async () => {
    const s = await everything();
    await s.change(state => { state.layers = state.layers.filter(l => l.kind); });
    const next = await s.reload(), { layers, activeLayerId } = next.app._state;
    expect(layers.filter((l: Layer) => !l.kind)).toHaveLength(1);
    expect(layers.find((l: Layer) => l.id === activeLayerId).kind).toBeUndefined();
    expect(next.layer().canvas.width).toBe(W);
  });

  it('of every layer fails the load rather than start afresh over it', async () => {
    const s = await everything();
    await s.change(state => { state.layers = state.layers.filter(l => l.kind).map(({ kind: _, ...rest }) => rest); });
    const stored = JSON.stringify(await s.state()), { app } = await stackEditor('x', {});
    quiet();
    app._backend = s.backend;
    app._projectService = new ProjectService(s.backend);
    app._currentProject = s.project;
    await app._loadProject(s.project.id);
    expect(app._currentProject?.id).not.toBe(s.project.id);
    expect(JSON.stringify(await s.state())).toBe(stored);
  });

  it('or mixed up is put in order, with every layer', async () => {
    const s = await everything();
    await s.change(state => {
      const by = Object.fromEntries(state.layers.map(l => [l.id, l]));
      by.b.parent = 'nowhere';
      by.g.parent = 'h';
      by.h.parent = 'g';
      by.a.clipped = true;
      state.layers.reverse();
    });
    const next = await s.reload();
    expect(next.app._state.layers.map((l: Layer) => l.id).sort()).toEqual(['a', 'adj', 'b', 'c', 'd', 'e', 'g', 'h']);
    expect(next.app._notice).toBe('');
  });

  it('or wrote a setting that isn\'t one gets a sound value', async () => {
    const { layers } = await deserializeLayers([
      { id: 'g', name: 'g', visible: true, opacity: 1, kind: 'group', parent: 3, clipped: 'yes', closed: 1 } as unknown as SerializedLayer,
      { id: 'adj', name: 'adj', visible: true, opacity: 1, kind: 'adjustment', adjustment: 'much' } as unknown as SerializedLayer,
    ], W, H, new MockBackend().blobs);
    expect(layers).toEqual([
      makeGroup('g'),
      makeAdjustment('adj', { type: '', settings: {} }),
    ]);
  });
});

/** An entry with its pixels and masks spelt out, to compare. */
const spelt = (entry: HistoryEntry) => JSON.parse(JSON.stringify(entry, (key, value) => (
  value instanceof Mask ? covers(value) : value instanceof ImageData ? [value.width, value.height, [...value.data].join()] : value)));

describe('a step of the stack in storage', () => {
  const snapshot = (id: string, mask?: LayerMask): LayerSnapshot => ({
    id, name: id, visible: true, opacity: 1, blendMode: 'normal', alphaLocked: false, imageData: new ImageData(W, H), ...(mask ? { mask } : {}),
  });
  const step = (): Extract<HistoryEntry, { type: 'stack' }> => ({
    type: 'stack',
    beforeOrder: [{ id: 'a' }, { id: 'b', clipped: true }],
    afterOrder: [{ id: 'a' }, { id: 'c', parent: 'g' }, { id: 'd', parent: 'g', clipped: true }, { id: 'g' }],
    removed: [snapshot('b', masked(oval(5)))],
    added: [snapshot('c'), { id: 'd', name: 'a copy', copyOf: 'a' }, { ...makeGroup('g'), closed: true, mask: masked(oval(9), { outside: 255 }) }],
    previousActiveLayerId: 'b', afterActiveLayerId: 'g',
  });

  it('comes back as it was', async () => {
    const { blobs } = new MockBackend(), entry = step();
    expect(spelt(await deserializeHistoryEntry(structuredClone(await serializeHistoryEntry(entry, blobs)), blobs))).toEqual(spelt(entry));
    const props: HistoryEntry = { type: 'props', layerId: 'a', before: { clipped: false }, after: { clipped: true } };
    expect(await deserializeHistoryEntry(await serializeHistoryEntry(props, blobs), blobs)).toEqual(props);
  });

  it.each<[string, (entry: any) => void]>([
    ['no order', e => { delete e.beforeOrder; }],
    ['a layer twice in its order', e => { e.afterOrder.push({ id: 'a' }); }],
    ['a layer added that isn\'t in its order', e => { e.afterOrder.splice(1, 1); }],
    ['a copy of a layer that wasn\'t there', e => { e.added[1].copyOf = 'z'; }],
    ['an active layer that isn\'t there', e => { e.afterActiveLayerId = 'b'; }],
    ['a layer that comes from nowhere', e => { e.afterOrder.push({ id: 'z' }); }],
    ['a layer without its pixels', e => { delete e.removed[0].imageData; }],
    ['no list', e => { e.added = {}; }],
  ])('with %s is malformed', async (_, damage) => {
    const { blobs } = new MockBackend(), record = structuredClone(await serializeHistoryEntry(step(), blobs));
    damage(record);
    await expect(deserializeHistoryEntry(record, blobs)).rejects.toMatchObject({ name: 'MalformedRecordError' });
  });

  it('that lost a blob goes with what is older, and the drawing stays', async () => {
    const s = await stackEditor('a g[b]', { active: 'b' });
    s.ctx().layerCommand('clip', ['g']);
    s.ctx().layerCommand('delete', ['b']);
    s.ctx().layerCommand('clip', ['g']);
    await s.save();
    quiet();
    const [, record] = await s.records(), { entry } = record;
    const ref = (entry.type === 'stack' ? entry.removed[0] : entry.type === 'delete-layer' ? entry.layer : null)!.imageData!.blobRef!;
    blobs(s.backend as MockBackend).delete(ref);
    const next = await s.reload();
    expect(drawing(next)).toEqual(drawing(s));
    expect(next.types()).toEqual(['props']);
    expect(new StorageNotFoundError('x').name).toBe('StorageNotFoundError');
  });

  it('counts the pixels it holds, and masks once for all steps', () => {
    const shared = oval(5), size = W * H * 4;
    const entry = (mask: Mask): HistoryEntry => ({ type: 'delete-layer', index: 0, layer: snapshot('a', masked(mask)) });
    const [cost, same, other] = [entry(shared), entry(shared), entry(oval(50))].map(historyCost);
    expect(historyCost(step()).bytes).toBe(2 * size);
    expect([...cost.layerMasks.values()]).toEqual([MASK_TILE_BYTES]);
    const room = 2 * size + MASK_TILE_BYTES;
    expect(historyThatFits([cost, same], 1, room)).toEqual([true, true]);
    expect(historyThatFits([cost, other], 1, room)).toEqual([false, true]);
  });

  it('counts the same as stored', async () => {
    const { blobs } = new MockBackend(), stored = serializedHistoryCost(await serializeHistoryEntry(step(), blobs));
    expect(stored.bytes).toBe(historyCost(step()).bytes);
    expect([...stored.layerMasks.values()].every(bytes => bytes > 0) && stored.layerMasks.size).toBe(2);
    expect(serializedHistoryCost({ type: 'stack' } as never)).toMatchObject({ bytes: 0, layerMasks: new Map() });
  });
});

describe('a step of layers that went together in storage', () => {
  const image = (w: number, h: number, level = 7) => new ImageData(new Uint8ClampedArray(w * h * 4).fill(level), w, h);
  const change = (x = 5) => ({ before: masked(oval(x), { outside: 255, linked: false }), after: masked(oval(x + 9), { outside: 255, linked: false }) });
  const move = (): Extract<HistoryEntry, { type: 'move' }> => ({
    type: 'move', dx: -7, dy: 3,
    layers: [{ layerId: 'a', strips: [{ x: 0, y: 4, image: image(7, 20) }, { x: 9, y: 77, image: image(30, 3, 90) }] }, { layerId: 'b', strips: [] }],
    masks: [{ layerId: 'a', ...change() }, { layerId: 'g', ...change(20) }],
  });
  const patch = (layerId: string) => ({ type: 'patch' as const, layerId, x: 3, y: 4, before: image(10, 12), after: image(10, 12, 200) });
  const several = (): Extract<HistoryEntry, { type: 'several' }> => ({
    type: 'several', steps: [patch('a'), { ...patch('b'), mask: change() }, { type: 'mask', layerId: 'g', ...change(20) }],
  });
  const both = (): HistoryEntry => ({ ...patch('a'), mask: change(), selection: { before: oval(3), after: null } });

  it.each([['move', move], ['several', several], ['patch with a mask', both]])('comes back as it was: %s', async (_, make) => {
    const { blobs } = new MockBackend(), entry = make();
    expect(spelt(await deserializeHistoryEntry(structuredClone(await serializeHistoryEntry(entry, blobs)), blobs))).toEqual(spelt(entry));
  });

  it.each([['move', move, 4 * (7 * 20 + 30 * 3), 4], ['several', several, 4 * 4 * 10 * 12, 4], ['patch with a mask, and what is selected', both, 2 * 4 * 10 * 12 + MASK_TILE_BYTES, 2]])(
    'counts the pixels and masks it holds, the same as stored: %s', async (_, make, bytes, masks) => {
      const entry = make(), cost = historyCost(entry), stored = serializedHistoryCost(await serializeHistoryEntry(entry, new MockBackend().blobs));
      expect([cost.bytes, stored.bytes]).toEqual([bytes, bytes]);
      expect([[...cost.layerMasks.values()].reduce((sum, n) => sum + n, 0), stored.layerMasks.size]).toEqual([masks * MASK_TILE_BYTES, masks]);
    });

  it.each<[string, () => HistoryEntry, (entry: any) => void]>([
    ['no distance', move, e => { delete e.dx; }],
    ['half a pixel', move, e => { e.dy = 0.5; }],
    ['no layers', move, e => { delete e.layers; }],
    ['a layer without a name', move, e => { delete e.layers[1].layerId; }],
    ['no strips', move, e => { e.layers[1].strips = null; }],
    ['a strip from nowhere', move, e => { delete e.layers[0].strips[0].x; }],
    ['a strip without its pixels', move, e => { delete e.layers[0].strips[1].image; }],
    ['no masks', move, e => { delete e.masks; }],
    ['a mask of no layer', move, e => { delete e.masks[0].layerId; }],
    ['a mask that isn\'t one', move, e => { e.masks[1].after = { outside: 3 }; }],
    ['no parts', several, e => { e.steps = {}; }],
    ['a part of another kind', several, e => { e.steps[0] = move(); }],
    ['a part without its pixels', several, e => { delete e.steps[1].after; }],
    ['a part whose mask isn\'t one', several, e => { e.steps[2].before = 5; }],
    ['nothing for a mask', both, e => { e.mask.after = 5; }],
  ])('with %s is malformed', async (_, make, damage) => {
    const { blobs } = new MockBackend(), record = structuredClone(await serializeHistoryEntry(make(), blobs));
    damage(record);
    await expect(deserializeHistoryEntry(record, blobs)).rejects.toMatchObject({ name: 'MalformedRecordError' });
  });

  it('keeps its blobs for as long as it is there, and lets go of them', async () => {
    const s = await stackEditor('a g[b c]', { active: 'g', change: { b: { mask: masked(oval(30)) } } as Record<string, Partial<Layer>> });
    s.canvas.enterTransformMode();
    s.canvas.nudgeSelection(-30, 0);
    s.canvas.commitTransform();
    s.canvas.enterTransformMode();
    s.canvas.setTransformValue('width', s.canvas.getTransformValues()!.width + 1);
    s.canvas.nudgeSelection(1, 0);
    s.canvas.commitTransform();
    expect(s.types()).toEqual(['move', 'several']);
    await s.save();
    const service = new ProjectService(s.backend), kept = blobs(s.backend as MockBackend).size;
    expect(await service.collectGarbage()).toBe(0);
    expect(blobs(s.backend as MockBackend).size).toBe(kept);
    const next = await s.reload();
    for (const back of [true, true, false, false]) {
      for (const { canvas } of [s, next]) canvas[back ? 'undo' : 'redo']();
      expect(drawing(next)).toEqual(drawing(s));
    }
    await service.deleteProject(s.project.id);
    expect(blobs(s.backend as MockBackend).size).toBe(0);
  });

  it('that lost a blob goes with what is older, and the drawing stays', async () => {
    const s = await stackEditor('a g[b c]', { active: 'g' });
    s.canvas.enterTransformMode();
    s.canvas.nudgeSelection(-30, 0);
    s.canvas.commitTransform();
    s.ctx().setLayerVisibility('a', false);
    await s.save();
    const [{ entry }] = await s.records();
    quiet();
    blobs(s.backend as MockBackend).delete((entry as Extract<SerializedHistoryEntry, { type: 'move' }>).layers.flatMap(l => l.strips)[0].image.blobRef!);
    const next = await s.reload();
    expect(drawing(next)).toEqual(drawing(s));
    expect(next.types()).toEqual(['visibility']);
  });
});
