import { expect } from 'vitest';
import { ADJUSTMENTS } from '../src/engine/adjustments.ts';
import { getDefaultDescriptor } from '../src/engine/brush-presets.ts';
import { Mask, greyMask } from '../src/engine/mask.ts';
import { ellipsePoints, rasterise, soften } from '../src/engine/mask-ops.ts';
import { BLEND_MODE_LABELS } from '../src/engine/types.ts';
import type { BlobRef, SerializedLayer, SerializedMask } from '../src/storage/types.ts';
import { encodeMask } from '../src/utils/mask-codec.ts';
import { imageDataToBlob } from '../src/utils/canvas-helpers.ts';
import type { FilmSource } from '../src/time-lapse/film.ts';
import { HeldBlobs, mapBlobRefs, timeLapseContents, withoutUnnamed, type ProjectContents, type StoredBrushes } from '../src/utils/project-contents.ts';
import { serializeLayerMask } from '../src/utils/storage-serialization.ts';
import type { GuideSettings } from '../src/engine/guides.ts';
import type { GradientSettings } from '../src/utils/gradients.ts';
import { freshTools, toolSettingsRecord } from '../src/utils/tool-settings-record.ts';
import { readBlob } from './helpers.ts';
import { png } from './pictures.ts';

// Projects as they are stored, for what copies, writes and reads them.

/** Wide enough for two blocks of a mask. */
export const W = 1100, H = 40;

/** An image that isn't opaque, as those are stored raw, whatever this browser does. */
export function image(width: number, height: number, n: number): ImageData {
  const image = new ImageData(width, height);
  for (let i = 0; i < image.data.length; i += 4) image.data.set([n, (i / 4) % 251, (i >> 9) & 255, 200], i);
  return image;
}

export async function storeMask(mask: Mask, blobs: HeldBlobs): Promise<SerializedMask> {
  const { blob, ...stored } = await encodeMask(mask);
  return blob ? { ...stored, blobRef: await blobs.put(blob) } : stored;
}

const run = <T,>(steps: Generator<void, T>): T => {
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value;
  }
};
export const oval = (x: number, width = W, height = H) => rasterise(width, height, ellipsePoints({ x, y: 2, w: 900, h: 35 }), true);

/** The parts of a project of these layers. */
export function contentsOf(layers: SerializedLayer[], blobs: HeldBlobs, width = W, height = H): ProjectContents {
  return {
    meta: { id: 'dragon', name: 'Dragon', createdAt: 1_700_000_000_000, updatedAt: 1_700_000_100_000 },
    state: {
      toolSettings: toolSettingsRecord(freshTools()), canvasWidth: width, canvasHeight: height, layers,
      activeLayerId: layers.find(layer => layer.imageBlobRef)?.id ?? '', layersPanelOpen: true,
    },
    stamps: [], thumbnailRef: null, brushes: { tips: [], patterns: [], presets: [] }, timeLapse: null, blobs: blobs.blobs,
  };
}

export const pixels = async (id: string, blobs: HeldBlobs, n = 1, width = W, height = H): Promise<SerializedLayer> => ({
  id, name: id, visible: true, opacity: 1, blendMode: 'normal', alphaLocked: false, imageBlobRef: await blobs.put(await imageDataToBlob(image(width, height, n))),
});

export const TIP_ID = 't'.repeat(128), PATTERN_ID = 'p'.repeat(100);

/** The user's own brush, with a sampled tip and an imported pattern. */
export async function ownBrush(blobs: HeldBlobs): Promise<StoredBrushes> {
  const grey = (w: number, h: number) => greyMask(Uint8Array.from({ length: w * h }, (_, i) => (i * 37) % 256), w, h);
  const base = getDefaultDescriptor();
  return {
    tips: [{ id: TIP_ID, name: 'Leaf', spacing: 0.4, createdAt: 1_600_000_000_000, group: 'Leaves.abr', mask: await storeMask(grey(300, 20), blobs) }],
    patterns: [{ id: PATTERN_ID, name: 'Canvas', createdAt: 1_600_000_000_001, heights: await storeMask(grey(17, 290), blobs) }],
    presets: [{
      id: 'leaf', name: 'Leaf', tipId: TIP_ID, createdAt: 1_600_000_000_002, group: 'Leaves.abr',
      descriptor: { ...base, tip: { ...base.tip, shape: 'image', imageId: TIP_ID }, texture: { ...base.texture, pattern: PATTERN_ID, depth: 0.5 } },
    }],
  };
}

/** Points moved by hand, far from the page, and a grid; off, as whatever is on is said in the file (see there). */
export const GRADIENT: GradientSettings = {
  kind: 'angle', stops: [{ at: 0, colour: 'fill', alpha: 1 }, { at: 0.3, colour: '#12ab9f', alpha: 0.25 }, { at: 1, colour: 'stroke', alpha: 0 }], reverse: true, opacity: 0.4,
};
export const GUIDES: GuideSettings = {
  on: false, kind: 'three', lines: false, follow: false,
  placed: {
    one: { points: [{ x: 7, y: -3 }], angle: 12.5, spacing: 0 },
    three: { points: [{ x: -90_000, y: 40 }, { x: 512.25, y: 41 }, { x: 20, y: 1_000_000 }], angle: 0, spacing: 0 },
    isometric: { points: [{ x: 3, y: 4 }], angle: -29, spacing: 33.3 },
  },
};

/** A project with everything that there can be in one. */
export async function everything(): Promise<ProjectContents> {
  const blobs = new HeldBlobs(), layer = (id: string, n?: number, width?: number, height?: number) => pixels(id, blobs, n, width, height);
  const masked = async (x: number, rest = {}) => (
    { mask: await serializeLayerMask({ mask: oval(x), outside: 0, enabled: true, linked: true, ...rest }, blobs) });
  const patch = async (x: number, y: number, width: number, height: number) => (
    { x, y, width, height, blobRef: await blobs.put(await imageDataToBlob(image(width, height, x))) });
  const patches = [await patch(0, 0, 30, 20), await patch(W - 9, H - 5, 9, 5), await patch(10, 10, 1, 1)];
  const paper = await layer('paper'), old = { ...await layer('old'), imageBlobRef: await blobs.put(png(W, H)) };
  const layers: SerializedLayer[] = [
    { ...paper, alphaLocked: true, patches, pixelHash: '1a2b3c' },
    { ...old, name: 'n'.repeat(4000), clipped: true, ...await masked(3, { linked: false }) },
    { ...await layer('small', 4, 20, 10), name: 'a\u0000b\n\u202e"[{,}]"\\', visible: false, opacity: 0.25, ...await masked(200, { outside: 255, enabled: false }) },
    { ...paper, id: 'twin', name: 'Same picture', parent: 'inner' },
    { id: 'inner', name: 'Inner', kind: 'group', visible: true, opacity: 1, blendMode: 'multiply', parent: 'outer', ...await masked(9) },
    ...await Promise.all(Object.keys(BLEND_MODE_LABELS).map(async (blendMode, i) => (
      { ...await layer(`mode ${i}`, i, 3, 3), blendMode, parent: 'outer' }))),
    ...await Promise.all([...ADJUSTMENTS].map(async ([type, { neutral }], i): Promise<SerializedLayer> => ({
      id: `adj ${type}`, name: type, kind: 'adjustment', visible: true, opacity: 0.5, blendMode: 'normal', parent: 'outer', clipped: i === 0 || undefined,
      adjustment: { type, settings: { ...neutral as object } }, ...await masked(20 * i, { outside: 255 }),
    }) as SerializedLayer)),
    { id: 'outer', name: 'Outer', kind: 'group', closed: true, visible: true, opacity: 1, blendMode: 'pass-through' },
    { id: 'later', name: 'Later', kind: 'adjustment', visible: true, opacity: 1, blendMode: 'normal', adjustment: { type: 'later', settings: { level: 3, curve: [[0, 1]] }, more: { a: [null] } } as never },
    { id: 'psd', name: 'Black & White', kind: 'adjustment', visible: true, opacity: 1, blendMode: 'normal', adjustment: { type: 'psd:blwh', settings: { block: 'QUJD'.repeat(9000) } } },
  ].map(record => JSON.parse(JSON.stringify(record))); // without what is `undefined`, as a backend has it
  const contents = contentsOf(layers, blobs);
  const brushes = await ownBrush(blobs), { descriptor } = brushes.presets[0];
  const tools = { ...freshTools(), brush: descriptor, activePreset: 'leaf', strokeColor: '#12ab9F', activeTool: 'fill' as const, symmetry: { mode: 'kaleidoscope' as const, slices: 7, mirrorSlices: true, centre: { x: 7.5, y: 3 }, angle: 30, guides: false }, guides: GUIDES, gradient: GRADIENT };
  const stamps = [];
  for (let i = 0; i < 20; i++) stamps.push({ blobRef: await blobs.put(png(4 + i, 5)), createdAt: 1_650_000_000_000 - i });
  return withoutUnnamed({
    ...contents, brushes, stamps, thumbnailRef: await blobs.put(png(256, 100)),
    state: {
      ...contents.state, toolSettings: toolSettingsRecord(tools), activeLayerId: 'small', activeBeforeChild: 'twin',
      symmetryBeforeChild: { mode: 'four', slices: 5, mirrorSlices: false, centre: { x: 3, y: 4.5 }, angle: -12, guides: false },
      selection: await storeMask(run(soften(oval(100), 6, 'empty')), blobs), layersPanelOpen: false,
      zoom: 0.5, panX: -30.5, panY: 12, viewTurn: { angle: -17.5, mirrored: true, panX: 610.25, panY: 41 }, viewportWidth: 1280, viewportHeight: 800,
    },
  });
}

/** What is in each of a project's blobs. */
export async function blobsOf(contents: ProjectContents): Promise<Map<BlobRef, string>> {
  const bytes = new Map<BlobRef, string>();
  for (const [ref, blob] of contents.blobs) bytes.set(ref, `${blob.type} ${new TextDecoder('latin1').decode(await readBlob(blob))}`);
  return bytes;
}

/** That two projects are the same but for the names of their blobs. */
export async function expectSame(got: ProjectContents, wanted: ProjectContents) {
  const [g, w] = [await blobsOf(got), await blobsOf(wanted)];
  const inBytes = (contents: ProjectContents, bytes: Map<BlobRef, string>) => mapBlobRefs(contents, ref => bytes.get(ref) ?? `lost ${ref}`);
  expect(inBytes(got, g)).toEqual(inBytes(wanted, w));
  expect([...g.values()].sort()).toEqual([...w.values()].sort());
}

/** The same project with a recording, of which `isOff` says that it goes no further. */
export async function recordedAs(contents: ProjectContents, source: FilmSource | null, isOff = false): Promise<ProjectContents> {
  const own = new HeldBlobs(), timeLapse = await timeLapseContents(() => ({ source, isOff }), own);
  return { ...contents, timeLapse, blobs: new Map([...contents.blobs, ...own.blobs]) };
}
