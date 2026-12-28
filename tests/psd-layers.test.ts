import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { depthOf } from '../src/engine/layer-tree.ts';
import { MockBackend } from '../src/storage/testing/mock-backend.ts';
import type { BlobRef, SerializedLayer } from '../src/storage/types.ts';
import { ProjectService } from '../src/storage/project-service.ts';
import { isPixelLayer, type Layer } from '../src/types.ts';
import { MAX_NAME_LENGTH, addProject } from '../src/utils/project-contents.ts';
import { bool, doub, list, long, obj, settings, Out, type V } from './abr-writer.ts';
import { openEditor } from './editor.ts';
import { installStreams, makeLayer } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { opened, planOf, type Opened } from './psd-opened.ts';
import { plain, rgbc, type LayerSpec, type PsdSpec, type Rect } from './psd-writer.ts';

// What becomes of the layers of a PSD but for their pixels, masks and
// adjustments: how they stand, what is set for them and what is said of it.

beforeEach(() => {
  installStreams();
  installPixelCanvas();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const W = 16, H = 12, PAGE: Rect = [0, 0, W, H];
const of = (layers: LayerSpec[], more: Partial<PsdSpec> = {}): PsdSpec => ({ width: W, height: H, layers, ...more });
const paper = plain('Paper', PAGE, [250, 240, 230]);
const red = plain('Red', [2, 2, 10, 8], [200, 0, 0]), blue = plain('Blue', [6, 4, 14, 11], [0, 0, 200]);
const invert = (name: string, more: LayerSpec = {}): LayerSpec => ({ name, blocks: { nvrt: [] }, ...more });
/** Shows only the left half of the page. */
const left = { rect: [8, 0, W, H] as Rect, px: new Array(8 * H).fill(0), around: 255 };
const silent = (file: Opened) => expect([file.looks, file.becomes, file.also]).toEqual([[], [], []]);

describe('what is set for a layer', () => {
  it('goes along: its name, visibility, opacity and lock', async () => {
    const file = await opened(of([
      { ...red, name: 'Ünïcode 日本 🎨', opacity: 128, flags: 1 }, { ...blue, flags: 2 }, { ...red, name: 'Old', blocks: { lspf: [0, 0, 0, 1] } },
      { ...red, name: 'All', opacity: 0, blocks: { lspf: [128, 0, 0, 0] } }, { ...red, name: '  ' },
    ]));
    expect(file.layers.map(({ name, visible, opacity }) => [name, visible, opacity])).toEqual([
      ['Ünïcode 日本 🎨', true, 0.5], ['Blue', false, 1], ['Old', true, 1], ['All', true, 0], ['Layer', true, 1],
    ]);
    expect(file.layers.map(layer => isPixelLayer(layer) && layer.alphaLocked)).toEqual([true, false, true, true, false]);
    expect(file.also).toEqual(['Of the locks of “All”, only that of transparent pixels is kept']);
    expect(file.looks).toEqual([]);
  });

  it('names from before Unicode are read as the Mac wrote them, as they are where the other is too long', async () => {
    const short = { ...red, name: 'Caf\x8e', unicode: null }, long = { ...red, name: 'x'.repeat(MAX_NAME_LENGTH + 1000) };
    const names = (await opened(of([short, long]))).layers.map(({ name }) => name);
    expect(names[0]).toBe('Café');
    expect(names[1]).toBe('x'.repeat(200));
  });

  it('opacity is a whole percent where that is the very byte, and fill goes into it', async () => {
    const layers = Array.from({ length: 256 }, (_, opacity) => ({ ...plain(`${opacity}`, [0, 0, 1, 1], [0, 0, 0]), opacity }));
    const file = await opened(of([...layers, { ...red, opacity: 128, fill: 128 }]));
    const opacities = layers.map(({ name }) => file.layer(name!).opacity);
    expect(opacities.map(opacity => Math.round(opacity * 255))).toEqual(opacities.map((_, byte) => byte));
    for (let percent = 0; percent <= 100; percent++) expect(opacities[Math.round(percent * 255 / 100)]).toBe(percent / 100);
    expect(file.layer('Red').opacity).toBeCloseTo((128 / 255) ** 2);
  });

  it.each([
    ['norm', 'normal'], ['dark', 'darken'], ['mul ', 'multiply'], ['idiv', 'color-burn'], ['lite', 'lighten'], ['scrn', 'screen'], ['div ', 'color-dodge'], ['over', 'overlay'],
    ['sLit', 'soft-light'], ['hLit', 'hard-light'], ['diff', 'difference'], ['smud', 'exclusion'], ['hue ', 'hue'], ['sat ', 'saturation'], ['colr', 'color'], ['lum ', 'luminosity'],
  ])('mode %s is %s', async (mode, blendMode) => {
    const file = await opened(of([paper, { ...red, mode }]));
    expect(file.layer('Red').blendMode).toBe(blendMode);
    silent(file);
  });

  it.each([
    ['diss', 'normal', 'Dissolve, shown as Normal'], ['lbrn', 'multiply', 'Linear burn, shown as Multiply'], ['dkCl', 'darken', 'Darker colour, shown as Darken'],
    ['lddg', 'screen', 'Linear dodge (Add), shown as Screen'], ['lgCl', 'lighten', 'Lighter colour, shown as Lighten'], ['vLit', 'hard-light', 'Vivid light, shown as Hard light'],
    ['lLit', 'hard-light', 'Linear light, shown as Hard light'], ['pLit', 'hard-light', 'Pin light, shown as Hard light'], ['hMix', 'hard-light', 'Hard mix, shown as Hard light'],
    ['fsub', 'difference', 'Subtract, shown as Difference'], ['fdiv', 'color-dodge', 'Divide, shown as Colour dodge'], ['wxyz', 'normal', 'a blend mode of its own, shown as Normal'],
  ])('mode %s is the nearest there is, %s, and named', async (mode, blendMode, said) => {
    const file = await opened(of([paper, { ...red, mode }]));
    expect(file.layer('Red').blendMode).toBe(blendMode);
    expect(file.looks).toHaveLength(1);
    expect(file.looks[0].toLowerCase()).toBe(`“red” uses ${said}`.toLowerCase());
  });

  it('fill is another thing than opacity in eight modes', async () => {
    const said = async (layer: LayerSpec) => (await opened(of([paper, { ...red, ...layer }]))).looks.filter(line => line.includes('fill'));
    for (const mode of ['idiv', 'lbrn', 'div ', 'lddg', 'vLit', 'lLit', 'hMix', 'diff']) {
      expect(await said({ mode, fill: 100 }), mode).toEqual([expect.stringMatching(/^“Red” may look different: in .+, Photoshop treats fill apart from opacity$/)]);
      expect(await said({ mode }), mode).toEqual([]);
      expect(await said({ mode, blocks: { tsly: [0, 0, 0, 0] } }), mode).toHaveLength(1);
      expect(await said({ mode, blocks: { tsly: [1, 0, 0, 0] } }), mode).toEqual([]);
    }
    expect(await said({ mode: 'mul ', fill: 100 })).toEqual([]);
  });

  it('what has no place here is named', async () => {
    const ranges = [0, 0, 255, 255, 0, 0, 255, 255];
    const file = await opened(of([
      paper, { ...red, name: 'A', blocks: { knko: [1, 0, 0, 0] } }, { ...red, name: 'B', ranges: [...ranges, 10, 20, 255, 255, 0, 0, 255, 255] },
      { ...red, name: 'C', blocks: { brst: [0, 0, 0, 1] } }, { ...red, name: 'D', blocks: { lspf: [0, 0, 0, 6] } },
      { ...red, name: 'E', blocks: { lclr: [0, 1, 0, 0, 0, 0, 0, 0] } }, { ...red, name: 'F', ranges, blocks: { knko: [0, 0, 0, 0], brst: [], lspf: [0, 0, 0, 0], lclr: [0, 0, 0, 0, 0, 0, 0, 0] } },
    ]));
    expect(file.looks).toEqual(['Knockout of “A” is missing', '“Blend If” of “B” is missing', '“C” shows in all colours, not only in the channels chosen for it']);
    expect(file.also).toEqual(['Of the locks of “D”, only that of transparent pixels is kept', "Colour labels aren't kept"]);
  });

  it("Photoshop's Background is a layer like any other", async () => {
    const { channels: { [-1]: _alpha, ...colours } = {} } = paper, background = { name: 'Background', rect: PAGE, channels: colours, flags: 1, blocks: { lspf: [0, 0, 0, 7] } };
    const file = await opened(of([background, red]));
    expect(file.layer('Background')).toMatchObject({ alphaLocked: false, visible: true });
    expect(file.pixel('Background', 15, 11)).toEqual([250, 240, 230, 255]);
    silent(file);
  });
});

describe('groups', () => {
  it('nest, open or closed, with what is clipped', async () => {
    const file = await opened(of([
      paper, { name: 'Outer', closed: true, children: [red, { name: 'Inner', children: [blue, { ...red, name: 'On blue', clipped: true }] }, { ...red, name: 'On inner', clipped: true }] },
      { ...blue, name: 'Top' }, { ...red, name: 'On top', clipped: true }, { ...red, name: 'On top too', clipped: true },
    ]));
    expect(file.stack).toBe('Paper Outer[Red Inner[Blue+On blue]+On inner] Top+On top+On top too');
    expect([file.layer('Outer'), file.layer('Inner')].map(layer => layer.kind === 'group' && !!layer.closed)).toEqual([true, false]);
    silent(file);
  });

  it('take their mode from their divider, and from their record where that has none', async () => {
    const modeOf = async (group: LayerSpec) => {
      const file = await opened(of([paper, { name: 'Group', children: [red], ...group }]));
      silent(file);
      return file.layer('Group').blendMode;
    };
    expect(await modeOf({ groupMode: 'pass' })).toBe('pass-through');
    expect(await modeOf({ groupMode: 'pass', mode: 'mul ' })).toBe('pass-through');
    expect(await modeOf({ groupMode: 'norm' })).toBe('normal');
    expect(await modeOf({ groupMode: 'scrn', mode: 'norm' })).toBe('screen');
    expect(await modeOf({ groupMode: null, mode: 'mul ' })).toBe('multiply');
    expect(await modeOf({ groupMode: null, mode: 'pass' })).toBe('pass-through');
    expect(await modeOf({ groupMode: 'norm', blocks: { lsct: new Out().u32(3).parts, lsdk: new Out().u32(1).raw('8BIMdiff').parts } })).toBe('difference');
  });

  it('whose ends are missing are none', async () => {
    const end = { name: '</Layer group>', blocks: { lsct: [0, 0, 0, 3] } }, start = { name: 'Start', blocks: { lsct: [0, 0, 0, 1] } };
    expect((await opened(of([end, red, blue]))).stack).toBe('Red Blue');
    expect((await opened(of([red, start, blue]))).stack).toBe('Red Blue');
    expect((await opened(of([end, end, red, start, blue]))).stack).toBe('Start[Red] Blue');
  });

  it('beyond the tenth are taken apart, which is named where they did something', async () => {
    const deep = (groups: LayerSpec[]) => groups.reduceRight<LayerSpec[]>((children, group, i) => [plain(`L${i}`, PAGE, [i, 0, 0]), { name: `G${i}`, children, ...group }], [red]);
    const file = await opened(of(deep(new Array(12).fill({}))));
    expect(file.layers.filter(layer => layer.kind === 'group').map(({ name }) => name)).toEqual(['G9', 'G8', 'G7', 'G6', 'G5', 'G4', 'G3', 'G2', 'G1', 'G0']);
    expect(depthOf(file.layers, file.layer('Red').id)).toBe(10);
    expect(file.stack).toContain('G9[L10 L11 Red]');
    silent(file);
    for (const [group, isNamed] of [[{ opacity: 100 }, true], [{ groupMode: 'norm' }, true], [{ mask: left }, true], [{ closed: true }, false]] as const) {
      const { looks } = await opened(of(deep([...new Array(10).fill({}), group])));
      expect(looks).toEqual(isNamed ? ['The group “G10” is taken apart, as groups go at most 10 deep here'] : []);
    }
    const hidden = await opened(of(deep([...new Array(10).fill({}), { flags: 2 }])));
    expect(hidden.layer('Red').visible).toBe(false);
    expect(hidden.layer('L10').visible).toBe(true);
  });

  it('are the only layers of a file with something to paint on besides', async () => {
    const file = await opened(of([{ name: 'Empty', children: [] }, invert('Invert')]));
    expect(file.stack).toBe('Layer 1 Empty[] Invert');
    expect(file.pixels('Layer 1').every(v => v === 0)).toBe(true);
  });

  const multiply = { ...blue, name: 'Glow', mode: 'mul ' };
  it('passed through with something clipped to them, or Fill and an adjustment, mix apart, which is named', async () => {
    const inside = [red, multiply, invert('Invert')], said = ['“Glow” no longer mixes with what is below the group “Head”'];
    const clipped = await opened(of([paper, { name: 'Head', children: inside }, { ...red, name: 'Over', clipped: true }]));
    expect(clipped.layer('Head').blendMode).toBe('pass-through');
    expect(clipped.looks).toEqual(said);
    const faded = await opened(of([paper, { name: 'Head', children: inside, fill: 128 }]));
    expect(faded.layer('Head')).toMatchObject({ blendMode: 'normal', opacity: 128 / 255 });
    expect(faded.looks).toEqual(said);
    // Nothing of that where nothing clipped shows, where no adjustment does, or where the group is a picture of its own anyway.
    for (const layers of [
      [paper, { name: 'Head', children: inside }, { ...red, name: 'Over', clipped: true, flags: 2 }], [paper, { name: 'Head', children: [red, multiply], fill: 128 }],
      [paper, { name: 'Head', children: [red, multiply, invert('Invert', { flags: 2 })], fill: 128 }], [paper, { name: 'Head', children: inside, opacity: 128 }],
      [paper, { name: 'Head', children: inside, groupMode: 'norm', fill: 128 }, { ...red, name: 'Over', clipped: true }],
    ]) expect((await opened(of(layers))).looks).toEqual([]);
    // One in a group that is passed through as well counts, in one that isn't not.
    const nested = (groupMode: string) => opened(of([paper, { name: 'Head', children: [{ name: 'In', groupMode, children: inside }], fill: 128 }]));
    expect((await nested('pass')).looks).toEqual(said);
    expect((await nested('norm')).looks).toEqual([]);
  });

  it('are artboards with a rectangle and a colour', async () => {
    const artboard = (kind: number, colour?: V): LayerSpec => ({
      name: `Board ${kind}`, children: [red], blocks: { artb: settings('artboard', {
        artboardRect: obj('classFloatRect', { 'Top ': doub(1), Left: doub(4), Btom: doub(9), Rght: doub(12) }), artboardBackgroundType: long(kind), ...(colour ? { 'Clr ': colour } : {}),
      }) },
    });
    for (const [kind, colour, wanted] of [[1, undefined, [255, 255, 255, 255]], [2, undefined, [0, 0, 0, 255]], [4, rgbc(1, 2, 3), [1, 2, 3, 255]]] as const) {
      const file = await opened(of([paper, artboard(kind, colour)]));
      expect(file.stack).toBe(`Paper Board ${kind}[Background Red]`);
      expect(file.pixel('Background', 5, 5)).toEqual(wanted);
      expect([[4, 1], [11, 8], [3, 5], [12, 5], [5, 0], [5, 9]].map(([x, y]) => file.mask(`Board ${kind}`).at(x, y))).toEqual([255, 255, 0, 0, 0, 0]);
      expect(file.layerMask(`Board ${kind}`).outside).toBe(0);
      expect(file.looks).toEqual([]);
    }
    expect((await opened(of([paper, artboard(3)]))).stack).toBe('Paper Board 3[Red]');
  });
});

describe('what is clipped to an adjustment', () => {
  const over: LayerSpec[] = [{ ...red, clipped: true }, invert('Again', { clipped: true })];

  it('is on top of one that is plain', async () => {
    for (const more of [{}, { mask: { rect: [0, 0, 0, 0] as Rect, around: 255 } }, { mask: { ...left, flags: 2 } }, { mask: { ...left, flags: 16, density: 0 } }]) {
      const file = await opened(of([paper, invert('Tint', more), ...over]));
      expect(file.stack).toBe('Paper Tint Red Again');
      expect(file.looks).toEqual([]);
      expect(file.shown(3, 3)).toEqual([55, 255, 255]);
    }
  });

  it('is in a group with what limits it, for all of them', async () => {
    const file = await opened(of([paper, invert('Tint', { mask: left, opacity: 128 }), ...over, blue]));
    const group = file.layers.find(({ kind, name }) => name === 'Tint' && kind === 'group')!, tint = file.layers.find(({ kind, name }) => name === 'Tint' && kind === 'adjustment')!;
    expect(file.stack).toBe('Paper Tint[Tint Red Again] Blue');
    expect(group).toMatchObject({ blendMode: 'pass-through', opacity: 0.5, visible: true });
    expect([group.mask!.mask.at(0, 0), group.mask!.mask.at(8, 0)]).toEqual([255, 0]);
    expect(tint).toMatchObject({ opacity: 1, visible: true });
    expect(tint.mask).toBeUndefined();
    expect(file.also).toEqual(['“Tint” becomes a group that holds what was clipped to it']);
    expect(file.looks).toEqual([]);
    const hidden = await opened(of([paper, invert('Tint', { flags: 2 }), ...over]));
    expect(hidden.stack).toBe('Paper Tint[Tint Red Again]');
    expect(hidden.layers.at(-1)).toMatchObject({ visible: false });
    expect(hidden.shown(3, 3)).toEqual([250, 240, 230]);
  });

  it("doesn't get the mode of that, which is named", async () => {
    const file = await opened(of([paper, invert('Tint', { mode: 'mul ' }), ...over]));
    expect(file.stack).toBe('Paper Tint[Tint Red Again]');
    expect(file.layers.find(({ kind, name }) => name === 'Tint' && kind === 'adjustment')!.blendMode).toBe('multiply');
    expect(file.looks).toEqual(['Multiply of “Tint” no longer reaches what was clipped to it']);
    expect((await opened(of([paper, invert('Tint', { mode: 'mul ' }), { ...red, clipped: true, flags: 2 }]))).looks).toEqual([]);
  });

  it('stays clipped to the layer that both are clipped to', async () => {
    const file = await opened(of([paper, blue, invert('Tint', { clipped: true, opacity: 100 }), ...over]));
    // (Here nothing says that the second is a base: they are all clipped to the layer.)
    expect(file.stack).toBe('Paper Blue+Tint+Red+Again');
    silent(file);
  });

  it('that shows beyond what is below is named', async () => {
    const said = ['“Red” was cut to what is below it, and shows beyond that now'];
    const small = plain('Small', [4, 4, 8, 8], [9, 9, 9]), soft = plain('Soft', PAGE, [9, 9, 9], 128);
    expect((await opened(of([small, invert('Tint'), ...over]))).looks).toEqual(said);
    expect((await opened(of([soft, invert('Tint'), ...over]))).looks).toEqual(said);
    expect((await opened(of([small, plain('Fits', [0, 0, 11, 9], [1, 1, 1]), invert('Tint'), ...over]))).looks).toEqual([]);
    expect((await opened(of([paper, invert('Tint'), ...over]))).looks).toEqual([]);
  });

  it('is named where groups are too deep for one more', async () => {
    const inside = [paper, invert('Tint', { opacity: 100 }), ...over];
    const file = await opened(of(new Array(10).fill(0).reduce<LayerSpec[]>((children, _, i) => [{ name: `G${i}`, children }], inside)));
    expect(file.stack).toContain('G0[Paper Tint Red Again]');
    expect(file.looks).toEqual(['The group “Tint” is taken apart, as groups go at most 10 deep here']);
  });

  it('and to a layer with "Blend clipped layers as group" off is named', async () => {
    const file = await opened(of([paper, { ...blue, blocks: { clbl: [0, 0, 0, 0] } }, { ...red, clipped: true, mode: 'mul ' }]));
    expect(file.looks).toEqual(['What is clipped to “Blue” mixes with what is below in another way']);
    expect((await opened(of([paper, { ...blue, blocks: { clbl: [0, 0, 0, 0] } }, red]))).looks).toEqual([]);
  });
});

describe('effects', () => {
  const on = bool(true), effect = (enabled = on) => obj('x', { enab: enabled });
  const block = (items: Record<string, V>, versions = 2) => [...(versions === 2 ? [0, 0, 0, 0] : []), ...settings('null', items)];
  const older = (key: string, switchAt: number, isOn = 1) => new Out().raw('8BIM').raw(key).u32(switchAt + 1).zeros(switchAt).u8(isOn).parts;

  it('are named by the kinds that are on, whichever block has them', async () => {
    const said = async (blocks: LayerSpec['blocks'], more: LayerSpec = {}) => (await opened(of([paper, { ...red, blocks, ...more }]))).looks;
    expect(await said({ lfx2: block({ masterFXSwitch: on, DrSh: effect(), FrFX: effect(), SoFi: effect(bool(false)) }) })).toEqual(['Stroke and drop shadow on “Red” are missing']);
    expect(await said({ lfxs: block({ ebbl: effect() }) })).toEqual(['Bevel on “Red” is missing']);
    expect(await said({ lmfx: block({ frameFXMulti: list([effect(bool(false)), effect()]), innerShadowMulti: list([effect(bool(false))]) }) })).toEqual(['Stroke on “Red” is missing']);
    expect(await said({ lfx2: block({ masterFXSwitch: bool(false), DrSh: effect() }) })).toEqual([]);
    expect(await said({ lrFX: [0, 0, 0, 3, ...older('cmnS', 4), ...older('oglw', 30), ...older('bevl', 57, 0)] })).toEqual(['Outer glow on “Red” is missing']);
    expect(await said({ lrFX: [0, 0, 0, 2, ...older('cmnS', 4, 0), ...older('oglw', 30)] })).toEqual([]);
    // What newer ones say holds.
    expect(await said({ lfx2: block({ GrFl: effect() }), lrFX: [0, 0, 0, 1, ...older('dsdw', 38)] })).toEqual(['Gradient overlay on “Red” is missing']);
    // Not what is damaged.
    expect(await said({ lfx2: [0, 0], lmfx: block({ DrSh: effect() }) })).toEqual(['Drop shadow on “Red” is missing', "Effects on “Red” can't be read, and are missing if there are any"]);
    expect(await said({ lfx2: block({ DrSh: effect() }) }, { children: [blue] })).toEqual(['Drop shadow on “Red” is missing']);
  });

  it('that several layers have are said once, and apart for those that are hidden', async () => {
    const shadow = { lfx2: block({ DrSh: effect() }) };
    const file = await opened(of([paper, { ...red, blocks: shadow }, { ...blue, blocks: shadow }, { ...red, name: 'Ghost', flags: 2, blocks: shadow }, { name: 'Off', flags: 2, children: [{ ...red, name: 'Within', blocks: shadow }] }]));
    expect(file.looks).toEqual(['Drop shadow on “Blue” and “Red” is missing', 'Drop shadow on “Within” and “Ghost”, which are hidden, is missing']);
    const many = await opened(of([paper, ...new Array(3).fill({ ...red, blocks: shadow }), { ...blue, blocks: shadow }]));
    expect(many.looks).toEqual(['Drop shadow on “Blue” and “Red” (3 layers) is missing']);
  });

  it('are why the drawing looks different only where they show', async () => {
    const shadow = { lfx2: block({ DrSh: effect() }) }, white = [255, 255, 255].map(v => new Array(W * H).fill(v));
    const visible = await opened(of([paper, { ...red, blocks: shadow }], { picture: white })), hidden = await opened(of([paper, { ...red, blocks: shadow, flags: 2 }], { picture: white }));
    expect([visible.result.matches, hidden.result.matches]).toEqual([false, false]);
    expect(visible.plan.certain && hidden.plan.certain).toBe(true);
  });
});

describe('pixels that Photoshop makes of something else', () => {
  it('are pixels here, by name', async () => {
    const plain = settings('null', {}), file = await opened(of([
      paper, { ...red, name: 'Title', blocks: { TySh: [0, 1] } }, { ...red, name: 'Logo', blocks: { SoLd: [] } }, { ...red, name: 'Clip', blocks: { PxSD: [] } },
      { ...red, name: 'Fade', blocks: { GdFl: plain } }, { ...red, name: 'Dots', blocks: { PtFl: plain } }, { ...blue, name: 'Title', blocks: { TySh: [0, 1] } },
    ]));
    expect(file.becomes).toEqual([
      'The texts “Title” (2 layers) become pixels: you can paint on them but not edit the words', 'The fill layers “Dots” and “Fade” become pixels',
      'The smart object “Logo” becomes pixels', '“Clip”, which is video or 3D, becomes pixels',
    ]);
    expect(file.pixel('Fade', 3, 3)).toEqual([200, 0, 0, 255]);
    expect(file.looks).toEqual([]);
  });

  it('are named where the file has none', async () => {
    const plain = settings('null', {}), file = await opened(of([
      paper, { name: 'Title', blocks: { TySh: [0, 1] } }, { name: 'Logo', blocks: { SoLd: [] } }, { name: 'Fade', blocks: { GdFl: plain } }, { name: 'Dots', blocks: { PtFl: plain } },
      { name: 'Nothing' },
    ]));
    expect(file.looks).toEqual([
      '“Title” is missing: the file has no pixels of its text', '“Logo” is missing: the file has no pixels of its content', '“Fade” is missing: the file has no pixels of its gradient',
      '“Dots” is missing: the file has no pixels of its pattern',
      'Saved from Photoshop in 8 bit, with “Maximise compatibility” on, the file has what is missing for want of pixels',
    ]);
    expect(file.pixels('Title').every(v => v === 0)).toBe(true);
  });

  it('may have soft edges that are a shade off, said only where nothing else says why it looks different', async () => {
    const title = { ...red, name: 'Title', blocks: { TySh: [0, 1] } }, same = [250, 240, 230].map((v, c) => Array.from({ length: W * H }, (_, i) => {
      const x = i % W, y = Math.floor(i / W);
      return x >= 2 && x < 10 && y >= 2 && y < 8 ? [200, 0, 0][c] : v;
    }));
    const white = same.map(px => px.map(() => 255));
    expect((await opened(of([paper, title], { picture: same }))).result).toMatchObject({ matches: true, notes: { looks: [] } });
    expect((await opened(of([paper, title], { picture: white }))).result).toMatchObject({ matches: false, isUnexplained: false, notes: { looks: ['Soft edges of the text “Title” can be a shade off'] } });
    expect((await opened(of([paper, { ...title, blocks: { ...title.blocks, knko: [1] } }], { picture: white }))).looks).toEqual(['Knockout of “Title” is missing']);
    // What a hidden layer lacks is no reason, and without one that is known too.
    const hidden = { ...red, name: 'Old', flags: 2, blocks: { knko: [1] } };
    expect((await opened(of([paper, red, hidden], { picture: white }))).result).toMatchObject({ matches: false, isUnexplained: true, notes: { looks: ['Knockout of “Old”, which is hidden, is missing'] } });
    expect((await opened(of([paper, red], { picture: same }))).result).toMatchObject({ matches: true, isUnexplained: false });
  });
});

describe('what a file has besides its layers', () => {
  it('is named', async () => {
    const guides = new Out().u32(1).u32(576).u32(576).u32(1).u32(32).u8(0).parts, file = await opened(of([paper], {
      resources: { 1032: guides, 1005: new Out().u16(300).u16(0).u32(1).u16(300).u16(0).u32(1).parts, 1065: [0], 2001: [0], 1075: settings('null', { hasMotion: bool(true) }) },
      picture: [250, 240, 230, 9].map(v => new Array(W * H).fill(v)),
    }));
    expect(file.also).toEqual([expect.stringMatching(/^Guides, paths, layer comps and animations aren't kept$/), "The print resolution of 300 ppi isn't kept"]);
    silent(await opened(of([paper], { resources: { 1032: new Out().u32(1).u32(576).u32(576).u32(0).parts, 1005: [0, 72, 0, 0], 1060: [1, 2, 3], 1075: settings('null', { hasMotion: bool(false) }) } })));
    const { also } = await opened(of([paper], { resources: { 1025: [0], 1045: new Out().unicode('Sky').parts, 1053: [0, 0, 0, 7] }, picture: [250, 240, 230, 9].map(v => new Array(W * H).fill(v)) }));
    expect(also).toEqual(["Paths and saved selections aren't kept"]);
  });
});

describe('layers with little on them', () => {
  const pixelsOf = (layer: Layer) => isPixelLayer(layer) && [...layer.canvas.getContext('2d')!.getImageData(0, 0, W, H).data];
  const blobExists = (backend: MockBackend, ref: BlobRef) => backend.blobs.get(ref).then(() => true, () => false);

  it('share one blank page, through a save, an edit and until the project is deleted', async () => {
    const small = Array.from({ length: 5 }, (_, i) => plain(`${i}`, [i, i, i + 3, i + 2], [i, 100, 200])), big = plain('Big', [0, 0, 8, 7], [1, 2, 3]);
    const { contents } = await (await planOf(of([paper, ...small, big, { name: 'Empty' }]))).layers(), { layers } = contents.state;
    const refs = new Map(layers.map(layer => [layer.name, layer as SerializedLayer]));
    const blank = refs.get('Empty')!.imageBlobRef;
    for (const { name, rect } of small) {
      const { imageBlobRef, patches } = refs.get(name!)!;
      expect(imageBlobRef).toBe(blank);
      expect(patches).toEqual([{ x: rect![0], y: rect![1], width: 3, height: 2, blobRef: expect.anything() }]);
    }
    for (const name of ['Paper', 'Big']) expect(refs.get(name)).toMatchObject({ imageBlobRef: expect.not.stringMatching(`^${blank}$`) });
    expect(refs.get('Big')!.patches).toBeUndefined();
    // Each blob is there once, and none that nothing names.
    expect(contents.blobs.size).toBe(1 + 5 + 2 + (contents.thumbnailRef ? 1 : 0));

    const backend = new MockBackend(), project = await addProject(backend, contents);
    const open = async () => {
      const editor = openEditor(backend, [makeLayer(W, H)]);
      editor.app._currentProject = project;
      await editor.app._loadProject(project.id);
      return editor;
    };
    const editor = await open(), { app } = editor, stored = async () => (await backend.state.get(project.id))!.layers;
    const layerOf = (name: string) => (app._state.layers as Layer[]).find(layer => layer.name === name)!;
    const shared = (await stored()).find(({ name }) => name === 'Empty')!.imageBlobRef!;
    app._state = { ...app._state, activeLayerId: layerOf('1').id };
    editor.draw(5);
    await editor.save();
    // The one that was painted on may have a patch more, or a page of its own; the others still have theirs.
    const saved = await stored();
    expect(saved.filter(({ imageBlobRef }) => imageBlobRef === shared).length).toBeGreaterThanOrEqual(5);
    expect(await blobExists(backend, shared)).toBe(true);
    const again = await open();
    expect(pixelsOf(again.app._state.layers.find((layer: Layer) => layer.name === '3'))).toEqual(pixelsOf(layerOf('3')));
    expect(pixelsOf(again.app._state.layers.find((layer: Layer) => layer.name === '1'))).toEqual(pixelsOf(layerOf('1')));
    await new ProjectService(backend).deleteProject(project.id);
    expect(await blobExists(backend, shared)).toBe(false);
  });
});

describe('whether the person is asked before anything is read', () => {
  const sure = async (layers: LayerSpec[], more: Partial<PsdSpec> = {}) => (await planOf(of(layers, more))).certain;
  const layer = plain('A', PAGE, [1, 2, 3]);

  it('depends on what looks different, becomes pixels or has to be smaller', async () => {
    expect(await sure([layer])).toBe(false);
    for (const blocks of [{ lfx2: [0, 0, 0, 0, ...settings('null', { DrSh: obj('x', { enab: bool(true) }) })] }, { TySh: [] }, { SoLd: [] }, { vibA: settings('null', {}) }, { knko: [1] }] as LayerSpec['blocks'][]) expect(await sure([{ ...layer, blocks }])).toBe(true);
    expect(await sure([{ ...layer, mode: 'lddg' }])).toBe(true);
    expect(await sure([layer], { depth: 32 })).toBe(true);
    expect(await sure([layer], { width: 20_000 })).toBe(true);
    // Not an adjustment that Ketchup has, though.
    expect(await sure([{ ...layer, blocks: { thrs: [0, 128, 0, 0] } }])).toBe(false);
    // Nor what isn't kept, or may only look different.
    expect(await sure([{ ...layer, blocks: { lspf: [0, 0, 0, 2] } }], { depth: 16, resources: { 1005: [1, 44, 0, 0] } })).toBe(false);
    // As its picture a file without layers is all it was.
    expect(await sure([], { mode: 4, picture: new Array(4).fill(new Array(W * H).fill(90)) })).toBe(false);
  });
});
