import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrushLibrary } from '../src/engine/brush-library.ts';
import { clearCustomTexturePatterns } from '../src/engine/brush-texture.ts';
import type { Mask } from '../src/engine/mask.ts';
import { stackTree } from '../src/engine/layer-tree.ts';
import { renderStack } from '../src/engine/stack-renderer.ts';
import { liveSource } from '../src/engine/stack-source.ts';
import { clearTipMasks } from '../src/engine/tip-images.ts';
import { restoreBackup } from '../src/files/backup.ts';
import { checkContents } from '../src/files/check-contents.ts';
import { openKetchupFile, readKetchupFile, writeKetchupFile } from '../src/files/ketchup-file.ts';
import { MemoryBackend } from '../src/storage/memory/index.ts';
import type { BlobRef, SerializedMask } from '../src/storage/types.ts';
import { isPixelLayer, type Layer } from '../src/types.ts';
import { blobToImageData } from '../src/utils/canvas-helpers.ts';
import { decodeMask } from '../src/utils/mask-codec.ts';
import { addProject, storedContents, type ProjectContents } from '../src/utils/project-contents.ts';
import { expectSame } from './contents.ts';
import { fixture } from './fixture.ts';
import { installStreams } from './helpers.ts';
import { crc32, installPictures } from './pictures.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { layersOf } from './psd-opened.ts';
import { stored } from './time-lapse-editor.ts';

// Files that the first build with files wrote, and the first with time-lapses
// one that has such (`fixtures/README.md`). People have such files, so every
// later build must open them: never make these anew, and never change what is
// expected here to suit a build. One may know more than this says of what it
// reads (hence `toMatchObject`), but not less.

beforeEach(() => {
  installStreams();
  installPixelCanvas();
  installPictures();
});
afterEach(() => {
  clearTipMasks();
  clearCustomTexturePatterns();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const WIDTH = 160, HEIGHT = 120;
const sumOf = (bytes: Uint8Array | Uint8ClampedArray | Float64Array): string => crc32(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)).toString(16);
const covered = (mask: Mask): string => sumOf(mask.read(0, 0, mask.width, mask.height));

/** The coverage or heights that a record of `contents` names. */
const maskOf = ({ blobs }: ProjectContents, { blobRef, ...stored }: SerializedMask) => (
  decodeMask({ ...stored, ...(blobRef ? { blob: blobs.get(blobRef as BlobRef) } : {}) }));

/** What the layers show on white, every 15 pixels across and 22 down. */
function shown(layers: readonly Layer[]): string[] {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  renderStack(ctx, stackTree(layers), { x: 0, y: 0, w: WIDTH, h: HEIGHT }, liveSource(WIDTH, HEIGHT, null, layers));
  const { data } = ctx.getImageData(0, 0, WIDTH, HEIGHT), rows: string[] = [];
  for (let y = 5; y < HEIGHT; y += 22) {
    const row: string[] = [];
    for (let x = 5; x < WIDTH; x += 15) row.push([0, 1, 2].map(c => data[(y * WIDTH + x) * 4 + c].toString(16).padStart(2, '0')).join(''));
    rows.push(row.join(' '));
  }
  return rows;
}

const colours = (rows: readonly string[]): number[] => rows.flatMap(row => row.split(' ').flatMap(hex => [0, 2, 4].map(at => parseInt(hex.slice(at, at + 2), 16))));

/** What Chrome showed of it as it was made. */
const PICTURE = [
  'fefcfc fafdf7 eff6f3 dceded cae2e6 bed6e3 b0cae2 a3bfe1 99b6e1 9abae1 a2c7df',
  'feedf5 faeef1 f3ebec e7e8e8 dde3e4 d1e0e3 c9dde1 c2d7e1 bcd4e2 bbd6e1 bdddda',
  'fedced fadde7 b1764a e6b780 983a18 e3dfda e0e0d8 dae0d6 d6e1d2 369c32 d0e3c7',
  'fec9e3 facae0 e9a76c c35d3c bd543b eccfcd e8d0c6 e7c0fb ce8ceb dbd3b0 d7d5a7',
  'b98d69 b78e66 da7841 bc553b b7734a ae8f57 aa8f54 9d51d5 9a5bc6 a39048 9f9143',
  'b97d64 b77d61 b67d5e b37e5b af7e57 ae7e52 aa7e4e a97e4a a57f46 a37f43 6080c2',
];

/** Checks all that the project has, by what is in it rather than how it is kept. */
async function expectAllOf(contents: ProjectContents) {
  expect(await checkContents(contents)).toEqual([]);
  const { state } = contents;
  expect(contents.meta.name).toBe('Version 1 \u{1F345}');
  const layers = await layersOf(contents);
  const text = layers.map(layer => {
    const { name, visible, opacity, blendMode, clipped, parent, mask } = layer;
    return [
      name, isPixelLayer(layer) ? sumOf(layer.canvas.getContext('2d')!.getImageData(0, 0, WIDTH, HEIGHT).data) : layer.kind, blendMode,
      ...(visible ? [] : ['hidden']), ...(opacity === 1 ? [] : [`${opacity}`]), ...(clipped ? ['clipped'] : []),
      ...(isPixelLayer(layer) && layer.alphaLocked ? ['locked'] : []), ...(layer.kind === 'group' && layer.closed ? ['closed'] : []),
      ...(parent ? [`in ${layers.find(({ id }) => id === parent)!.name}`] : []),
      ...(mask ? [`mask ${covered(mask.mask)} ${mask.outside}${mask.enabled ? '' : ' off'}${mask.linked ? '' : ' unlinked'}`] : []),
    ].join(', ');
  });
  expect(text).toMatchInlineSnapshot(`
    [
      "Paper, ce2f1078, normal",
      "Himmel über Köln, 4f066994, normal, mask c87f3cee 255 unlinked",
      "Wiese, 43ff8f2, multiply, 0.8",
      "Body, b374746e, normal, in Figure",
      "Light, 3b920d2a, normal, in Shading",
      "Dark, 24e3edbf, normal, 0.7, in Shading",
      "Try, c43e92d2, normal, hidden, in Shading",
      "Shading, group, pass-through, clipped, in Figure, mask b68b55dd 255 off",
      "Strands, 56848a65, normal, in Hair",
      "Shine, 36da9e68, screen, in Hair",
      "Sketch, f9d40eb1, normal, hidden, in Hair",
      "Hair, group, multiply, 0.75, clipped, in Figure, mask f4ae6fe4 0",
      "Figure, group, pass-through",
      "Ball, 604897e1, normal, in Kugel 球",
      "Spot, fb55c0c, soft-light, clipped, locked, in Kugel 球",
      "Tint, adjustment, normal, 0.5, clipped, in Kugel 球",
      "Kugel 球, group, hard-light, 0.9, closed",
      "Leaf, ce5f18c3, normal, in Leaves",
      "Leaf 2, 4e5c553e, overlay, in Leaves",
      "Leaves, group, pass-through",
      "Veins, 8df2625, normal, clipped",
      "Bright, adjustment, normal, mask 29b1aaba 0",
      "Curve, adjustment, normal, 0.8",
      "Levels, adjustment, normal",
      "Warm, adjustment, normal",
      "Negative, adjustment, normal, mask 6ef8537a 0",
      "Σημείωση 😀, cc5dbfcd, normal",
      "Leer, 35b9ef0c, normal",
      "Nothing, group, pass-through",
      "Hidden, 71a3d9c, normal, hidden",
      "Black and white, adjustment, normal",
    ]
  `);
  expect(layers.flatMap(layer => (layer.kind === 'adjustment' ? [[layer.name, layer.adjustment.type, layer.adjustment.settings]] : []))).toMatchObject([
    ['Tint', 'hue-saturation', { hue: 60, saturation: 20, lightness: 0, colorize: false, lightnessFirst: true }],
    ['Bright', 'brightness-contrast', { brightness: 8, contrast: 12 }],
    ['Curve', 'curves', { rgb: [[0, 10], [120, 140], [255, 250]], red: [[0, 0], [100, 120], [255, 255]] }],
    ['Levels', 'levels', { rgb: { black: 5, gamma: 1.1, white: 250, outBlack: 0, outWhite: 255 } }],
    ['Warm', 'color-balance', { shadows: [5, 0, -5], midtones: [10, 0, -10], highlights: [0, 0, 0], keepBrightness: false }],
    ['Negative', 'invert', {}],
    ['Black and white', 'psd:blwh', { block: expect.stringMatching(/^[\w+/]{395}=$/) }],
  ]);

  // As good as the same: this canvas rounds in another way than Chrome's.
  const [got, wanted] = [colours(shown(layers)), colours(PICTURE)];
  expect(got.length).toBe(wanted.length);
  expect(Math.max(...got.map((value, i) => Math.abs(value - wanted[i])))).toBeLessThanOrEqual(2);

  expect(layers.find(({ id }) => id === state.activeLayerId)?.name).toBe('Body');
  expect(covered(await maskOf(contents, state.selection!))).toBe('102dd3db');
  expect(state).toMatchObject({ canvasWidth: WIDTH, canvasHeight: HEIGHT, layersPanelOpen: true });
  expect(state.toolSettings).toMatchObject({
    activeTool: 'select', strokeColor: '#308040', fillColor: '#ffd000', useFill: false, brushSize: 10, stampSize: 120, fillTolerance: 32,
    selectOptions: { shape: 'ellipse', smooth: true, tolerance: 32, connected: true, allLayers: false, amount: 4, atPageEdge: false }, opacity: 1, flow: 1, hardness: 1,
    spacing: 2 / 7, pressureSize: false, pressureOpacity: false, pressureCurve: 'linear', tip: { shape: 'image', aspect: 1, angle: 0, orientation: 'fixed' },
    ink: { depletion: 0, depletionLength: 500, buildup: 0, wetness: 0 }, dynamics: { sizeVelocity: 0, flowVelocity: 0, minSize: 0, tilt: 0 },
    jitter: { size: 0, angle: 0, roundness: 0, flow: 0 }, scatter: { amount: 0, bothAxes: false, count: 1, countJitter: 0 },
    color: { hue: 0, saturation: 0, brightness: 0, purity: 0, fgBg: 0, fgBgPressure: false, perTip: true }, fade: { sizeLength: 0, sizeUnit: 'distance', taperStart: 0 },
    texture: { pattern: 'abr-weave-1-fa9e3a99', scale: 1, depth: 0.6, mode: 'multiply', invert: false, depthPressure: false, perTip: false }, blendMode: 'normal',
    airbrush: false, airbrushRate: 20, isPresetModified: true, cropAspectRatio: 'free', fontFamily: 'sans-serif', fontSize: 24, fontBold: false, fontItalic: false,
    eyedropperSampleAll: true, stabilizer: 30, symmetry: { mode: 'kaleidoscope', slices: 7, mirrorSlices: true, centre: { x: 70.5, y: 61 }, angle: 15, guides: false },
    childMode: false,
  });

  const [stamp] = contents.stamps, picture = await blobToImageData(contents.blobs.get(stamp.blobRef)!, 24, 18);
  expect([contents.stamps.length, stamp.createdAt, [...picture.data.slice((9 * 24 + 12) * 4, (9 * 24 + 13) * 4)]]).toEqual([1, 1766600000000, [204, 51, 51, 255]]);
  expect(contents.blobs.get(contents.thumbnailRef!)).toMatchObject({ type: 'image/png' });
}

/** The brush that it was painted with, its tip and its texture. */
async function expectBrushOf(contents: ProjectContents) {
  const { tips: [tip], patterns: [pattern], presets: [preset] } = contents.brushes;
  expect([tip.name, tip.spacing, tip.group, covered(await maskOf(contents, tip.mask))]).toMatchInlineSnapshot(`
    [
      "Leaf",
      0.2857142857142857,
      "Leaves",
      "c5ff8229",
    ]
  `);
  expect([pattern.name, covered(await maskOf(contents, pattern.heights))]).toMatchInlineSnapshot(`
    [
      "Weave",
      "22e4fb4",
    ]
  `);
  expect(preset).toMatchObject({ name: 'Leaf', group: 'Leaves', tipId: tip.id, descriptor: { tip: { shape: 'image', imageId: tip.id }, texture: { pattern: pattern.id, depth: 0.6 } } });
  expect((contents.state.toolSettings as { activePreset: string }).activePreset).toBe(preset.id);
}

describe('files of version 1', () => {
  it('open: a project', async () => {
    const { contents, unknown, leftOut, isLarge } = await readKetchupFile(await fixture('version-1.ketchup'));
    expect([unknown, leftOut, isLarge]).toEqual([[], [], false]);
    await expectAllOf(contents);
    await expectBrushOf(contents);
    // And what this build writes of it is the same again.
    await expectSame((await readKetchupFile(await writeKetchupFile(contents))).contents, contents);
  });

  it('open: a backup', async () => {
    const backup = await openKetchupFile(await fixture('version-1-backup.ketchup'));
    if (!('projects' in backup)) throw new Error('It is one project');
    expect([backup.unknown, backup.leftOut, backup.projects.map(({ meta, isDamaged }) => [meta.name, isDamaged])]).toEqual([[], [], [['Small', false], ['Version 1 \u{1F345}', false]]]);
    const backend = new MemoryBackend();
    await backend.init();
    const library = new BrushLibrary(backend.brushes!);
    await library.load();
    const { projects, brushes } = await restoreBackup(backup, { projects: backup.projects, brushes: true }, { backend, library });
    expect([projects.length, brushes, library.presets.map(({ name }) => name)]).toEqual([2, 1, ['Leaf']]);
    const stored = await backend.projects.list(), named = (name: string) => storedContents(backend, stored.find(project => project.name === name)!.id);
    await expectAllOf(await named('Version 1 \u{1F345}'));
    const small = await named('Small'), [layer] = await layersOf(small);
    expect([small.state.canvasWidth, small.state.canvasHeight, isPixelLayer(layer) && sumOf(layer.canvas.getContext('2d')!.getImageData(0, 0, 24, 16).data)]).toMatchInlineSnapshot(`
      [
        24,
        16,
        "fd455598",
      ]
    `);
  });

  it('open: a project with a time-lapse, each of whose frames makes the very same picture', async () => {
    const file = await fixture('version-1-time-lapse.ketchup'), { contents, unknown } = await readKetchupFile(file);
    expect([sumOf(new Uint8Array(await file.arrayBuffer())), unknown, await checkContents(contents)]).toEqual(['8f42caef', [], []]);
    expect(contents.meta.name).toBe('Version 1 \u{1F39E}');
    expect(contents.timeLapse!.records.map(({ blobRef: _ref, ...head }) => Object.values(head).join(' '))).toMatchInlineSnapshot(`
      [
        "1 160 120 start 12 30677 3890 full",
        "2 60 80 page 5 7574 1233 half",
        "3 80 60 page 1 3414 0 picture",
        "4 120 160 page 3 14306 873 full",
        "5 120 160 on 5 27251 1608 full",
      ]
    `);
    const backend = new MemoryBackend();
    await backend.init();
    const { id } = await addProject(backend, contents), frames = await stored(backend, id);
    // What each took, the picture after it, and of its strokes how many points, all of them, how they are to grow, and in how many copies.
    expect(frames.map(({ ms, data, strokes }) => [ms, sumOf(data), ...strokes.map(({ x, y, reach, time, apart, solid, ms, symmetry }) => (
      [x.length, sumOf(Float64Array.of(...x, ...y, ...reach, ...time)), apart, solid, ms, ...(symmetry ? [symmetry.length] : [])].join('/')))].join(' '))).toMatchInlineSnapshot(`
        [
          "0 aa069491",
          "413 fcae05cb 54/21b5d602/1/60/413",
          "436 7ca70f11 27/e052647b/1/60/436/10",
          "300 8e8ea01a",
          "436 b59d0e32 36/cc8d9dab/1/0/436",
          "60 5be9e686 1/b847c808/1/0/60",
          "600 f76bd386",
          "300 ad769fee",
          "172 395f601d 15/d5687e46/1/100/86 15/a1f67fdc/1/100/86",
          "436 c6e2c80c 59/45bb8ccf/1/0/436",
          "300 7d01f87f",
          "437 59922803 40/647b8261/1/0/437",
          "0 f4ee31cc",
          "437 cae7378b 58/ef079f76/1/100/437",
          "60 80a2f411 1/44b45c2/1/100/60",
          "300 e5c00ce",
          "436 ab9327c5 43/ae1f0ab8/1/100/436",
          "0 682c1b6",
          "0 87f0fb34",
          "437 c87b6c52 76/56ab28e4/1/100/437",
          "436 1786b124 76/c46d69f6/1/100/436",
          "0 1786b124",
          "436 efb06a4 31/6107daa3/1/100/436/2",
          "436 754a9441 58/7ca6eaf1/1/100/436",
          "300 fb858996",
          "436 b6b14e14 60/c48171f9/1/100/436",
        ]
      `);

    // It ends in the drawing, as near as a recording is and as this canvas rounds.
    const layers = await layersOf(contents), { width, height, data } = frames.at(-1)!, canvas = document.createElement('canvas');
    Object.assign(canvas, { width, height });
    const ctx = canvas.getContext('2d')!;
    for (const layer of layers) if (isPixelLayer(layer)) ctx.drawImage(layer.canvas, 0, 0);
    const off = ctx.getImageData(0, 0, width, height).data.reduce((most, value, i) => Math.max(most, Math.abs(value - data[i])), 0);
    expect(layers.map(({ name }) => name)).toEqual(['Layer 1', 'Layer 2']);
    expect(off).toBeLessThanOrEqual(4);
    // What this build writes of it is the same again.
    await expectSame((await readKetchupFile(await writeKetchupFile(await storedContents(backend, id, null, { timeLapse: true })))).contents, contents);
  });
});
