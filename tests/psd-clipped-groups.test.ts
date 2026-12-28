import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stackTree } from '../src/engine/layer-tree.ts';
import { Mask } from '../src/engine/mask.ts';
import { psdNotes, writePsd } from '../src/engine/psd/index.ts';
import { renderStack } from '../src/engine/stack-renderer.ts';
import { liveSource } from '../src/engine/stack-source.ts';
import type { Layer, LayerMask } from '../src/types.ts';
import { installStreams, makeCanvas, makeLayer } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { opened } from './psd-opened.ts';
import { stackOf } from './stack-text.ts';

// What becomes of a clipped group in a PSD, which Photoshop hasn't, and what
// is said of that and of all else that other programs show otherwise.

beforeEach(() => {
  installStreams();
  installPixelCanvas();
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(done => done(null));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const W = 20, H = 12;
const COLOURS = [[200, 40, 20, 255], [20, 60, 220, 160], [40, 180, 90, 255], [230, 200, 120, 200], [120, 20, 160, 255]];

/** Layers as `stackOf` reads them, named by their ids with spaces for underscores, each with a rectangle of its own; `change` some of them. */
function drawing(text: string, change: Record<string, Partial<Layer> | object> = {}): Layer[] {
  let n = 0;
  return stackOf(text, id => {
    const layer = makeLayer(W, H, { id }), image = new ImageData(12, 8), i = n++;
    for (let p = 0; p < image.data.length; p++) image.data[p] = COLOURS[i % COLOURS.length][p % 4];
    layer.canvas.getContext('2d')!.putImageData(image, (i * 3) % 8, (i * 2) % 4);
    return layer;
  }).map(layer => ({ ...layer, name: layer.id.replaceAll('_', ' '), ...change[layer.id] }) as Layer);
}
const mask = (more: Partial<LayerMask> = {}): LayerMask => ({ mask: Mask.rect(W, H, { x: 3, y: 2, w: 9, h: 6 }), outside: 0, enabled: true, linked: true, ...more });
const HIDDEN = { visible: false }, invert = { kind: 'adjustment', canvas: undefined, adjustment: { type: 'invert', settings: {} } };

const picture = (layers: readonly Layer[]) => {
  const ctx = makeCanvas(W, H).getContext('2d')!;
  renderStack(ctx, stackTree(layers), { x: 0, y: 0, w: W, h: H }, liveSource(W, H, null, layers));
  return ctx.getImageData(0, 0, W, H).data;
};
/** The layers as a file of them has them, having looked that it shows the same; hidden ones in brackets. */
async function inFile(layers: readonly Layer[]): Promise<string> {
  const file = await opened((await writePsd({ width: W, height: H, layers }))!), [a, b] = [picture(layers), picture(file.layers)];
  for (let i = 0; i < a.length; i++) {
    // Colours by how much of them there is.
    const share = i % 4 === 3 ? 255 : a[i | 3];
    expect(Math.abs(a[i] - b[i]) * share / 255, `value ${i}`).toBeLessThanOrEqual(2);
  }
  const names = new Map(file.layers.map(({ id, name, visible }) => [id, visible ? name : `(${name})`]));
  const text = (items: ReturnType<typeof stackTree>): string => items.map(({ layer, children, clipped }) => (
    names.get(layer.id) + (layer.kind === 'group' ? `[${text(children)}]` : '') + clipped.map(over => `+${text([over])}`).join(''))).join(' ');
  return text(stackTree(file.layers));
}
const CLIPPED = 'Some programs, Krita among them, show clipped layers unclipped.', NONE = 'Photoshop has no clipped groups. ';

describe('a clipped group in a PSD', () => {
  it('is its layers one by one where that looks the same', async () => {
    const layers = drawing('Paper Head+Shading[One Two Three] Top', { Two: { opacity: 0.5, mask: mask() }, Shading: { blendMode: 'normal' } });
    expect(await inFile(layers)).toBe('Paper Head+One+Two+Three Top');
    expect(psdNotes(layers)).toEqual([`${NONE}The 3 layers of “Shading” are clipped to “Head” one by one, which looks the same.`, CLIPPED]);
  });

  it('takes along those that are hidden, and those of groups in it', async () => {
    const layers = drawing('Head+Shading[One Off Inner[Two Deep[Three]]]', { Off: { ...HIDDEN, blendMode: 'multiply' }, Deep: { ...HIDDEN, blendMode: 'normal' } });
    expect(await inFile(layers)).toBe('Head+One+(Off)+Two+(Three)');
    expect(psdNotes(layers)).toEqual([`${NONE}The 4 layers of “Shading” are clipped to “Head” one by one, which looks the same.`, CLIPPED]);
  });

  it('has them all hidden if it is, and says so', async () => {
    const layers = drawing('Head+Shading[One Two Three]', { Shading: HIDDEN, Two: HIDDEN });
    expect(await inFile(layers)).toBe('Head+(One)+(Two)+(Three)');
    expect(psdNotes(layers)).toEqual([`${NONE}The 3 layers of “Shading” are clipped to “Head” one by one, which looks the same. All 3 are hidden, as the group is.`]);
    expect(psdNotes(drawing('Head+Pair[One Two]', { Pair: HIDDEN }))).toEqual([expect.stringContaining('The 2 layers of “Pair” are clipped to “Head” one by one, which looks the same. Both are hidden, as the group is.')]);
    expect(psdNotes(drawing('Head+Lone[One]', { Lone: HIDDEN }))).toEqual([expect.stringContaining('The layer in “Lone” is clipped to “Head” itself, which looks the same. It is hidden, as the group is.')]);
  });

  it('loses a mask that is off, and says so', async () => {
    const layers = drawing('Head+Shading[One Inner[Two]]', { Shading: { mask: mask({ enabled: false }) }, Inner: { mask: mask({ enabled: false }) } });
    expect(await inFile(layers)).toBe('Head+One+Two');
    expect(psdNotes(layers)[0]).toBe(`${NONE}The 2 layers of “Shading” are clipped to “Head” one by one, which looks the same. Its mask, which is off, isn't kept. The mask of “Inner”, which is off, isn't kept.`);
  });

  it.each<[string, string, Record<string, object>]>([
    ['in another mode', 'Paper Head+Hair[One Two]', { Hair: { blendMode: 'multiply' } }],
    ['with opacity', 'Paper Head+Hair[One Two]', { Hair: { opacity: 0.4 } }],
    ['with a mask', 'Paper Head+Hair[One Two]', { Hair: { mask: mask() } }],
    ['with a layer in another mode', 'Paper Head+Hair[One Two]', { Two: { blendMode: 'screen' } }],
    ['with an adjustment in it', 'Paper Head+Hair[One Two]', { Two: invert }],
    ['with a layer clipped in it', 'Paper Head+Hair[One+Two]', {}],
    ['with a group in another mode in it', 'Paper Head+Hair[One Inner[Two]]', { Inner: { blendMode: 'screen' } }],
    ['with nothing in it', 'Paper Head+Hair[]', {}],
  ])('is one layer %s', async (_, text, change) => {
    const layers = drawing(text, change);
    expect(await inFile(layers)).toBe('Paper Head+Hair');
    expect(psdNotes(layers)).toEqual([`${NONE}“Hair” becomes one layer, clipped to “Head”, which looks the same.`, CLIPPED]);
  });

  it('keeps what is set for that layer, but not what is hidden in it, which it says', async () => {
    const own = mask({ outside: 255 }), layers = drawing('Head+Hair[One Sketch Notes[A B]]', { Hair: { opacity: 0.4, blendMode: 'screen', mask: own }, Sketch: HIDDEN, Notes: HIDDEN });
    const file = await opened((await writePsd({ width: W, height: H, layers }))!);
    expect(file.stack).toBe('Head+Hair');
    expect(file.layer('Hair')).toMatchObject({ opacity: 0.4, blendMode: 'screen', clipped: true, visible: true });
    expect(file.layerMask('Hair')).toMatchObject({ outside: 255 });
    expect(file.mask('Hair').read(0, 0, W, H)).toEqual(own.mask.read(0, 0, W, H));
    expect(psdNotes(layers)[0]).toBe(`${NONE}“Hair” becomes one layer, clipped to “Head”, which looks the same. Its hidden layers “Sketch” and “Notes” aren't kept.`);
    expect(psdNotes(drawing('Head+Hair[One Sketch]', { Hair: { opacity: 0.4 }, Sketch: HIDDEN }))[0]).toContain("Its hidden layer “Sketch” isn't kept.");
  });

  it('has a hidden one in it by the same rules', async () => {
    const layers = drawing('Head+Shading[One Off[Two Three]]', { Off: { ...HIDDEN, blendMode: 'multiply' } });
    expect(await inFile(layers)).toBe('Head+One+(Off)');
    expect(psdNotes(layers)[0]).toBe(`${NONE}The 2 layers of “Shading” are clipped to “Head” one by one, which looks the same. “Off” in it becomes one layer.`);
  });

  it('is told of once for each', async () => {
    const layers = drawing('Head+Shading[One Two]+Hair[Three] Body+Shirt[Four]', { Hair: { opacity: 0.5 } });
    expect(await inFile(layers)).toBe('Head+One+Two+Hair Body+Four');
    expect(psdNotes(layers)).toEqual([
      `${NONE}The 2 layers of “Shading” are clipped to “Head” one by one, which looks the same.`, '“Hair” becomes one layer, clipped to “Head”, which looks the same.',
      'The layer in “Shirt” is clipped to “Body” itself, which looks the same.', CLIPPED,
    ]);
  });
});

describe('filters in a PSD, which has none', () => {
  const noise = { kind: 'adjustment', canvas: undefined, adjustment: { type: 'noise', settings: { amount: 40, colour: true } } };
  const lost = (names: string, more = '; “Apply to layer” first to keep it in the layers.') => `${names} is a filter, which a PSD can't keep as a layer. The file's own picture has it${more}`;

  it('are named, with what helps where they are for one layer', () => {
    expect(psdNotes(drawing('Paper Ink+Grain', { Grain: noise }))).toEqual([lost('“Grain”')]);
    expect(psdNotes(drawing('Paper+Grain', { Grain: { ...noise, visible: false } }))).toEqual(["“Grain” is a filter, which a PSD can't keep, and is left out."]);
    expect(psdNotes(drawing('Paper Ink+Grain', { Grain: noise, Ink: HIDDEN }))).toEqual(["“Grain” is a filter, which a PSD can't keep, and is left out."]);
    // Over all it is for one too if there is no more, or nothing else shows.
    expect(psdNotes(drawing('Paper Ink Grain', { Grain: noise, Ink: HIDDEN }))).toEqual([lost('“Grain”')]);
    expect(psdNotes(drawing('Paper Ink Grain', { Grain: noise }))).toEqual([lost('“Grain”', ", but its layers don't.")]);
    expect(psdNotes(drawing('Paper Hair[Ink]+Grain', { Grain: noise }))).toEqual([expect.stringContaining('“Hair” becomes a Normal group'), lost('“Grain”', ", but its layers don't.")]);
    expect(psdNotes(drawing('Paper+Grain Ink+Fine+Coarse', { Grain: noise, Fine: noise, Coarse: noise }))).toEqual([
      "“Grain”, “Fine” and “Coarse” are filters, which a PSD can't keep as layers. The file's own picture has them; “Apply to layer” first to keep them in the layers."]);
  });

  it('are worked into a clipped group, as its mask lets it through', async () => {
    const layers = drawing('Paper Head+Hair[One Two]+Grain+Off+Top', { Hair: { mask: mask(), opacity: 0.6, blendMode: 'multiply' }, Grain: noise, Off: { ...noise, visible: false } });
    expect(await inFile(layers)).toBe('Paper Head+Hair+Top');
    expect(psdNotes(layers)).toEqual([
      `${NONE}“Hair” becomes one layer, clipped to “Head”, which looks the same.`, "“Off” is a filter, which a PSD can't keep, and is left out.", CLIPPED,
    ]);
    const file = await opened((await writePsd({ width: W, height: H, layers }))!);
    expect(file.layer('Hair')).toMatchObject({ opacity: 0.6, blendMode: 'multiply' });
    expect(file.layer('Hair').mask).toBeUndefined();
  });

  it('keep a clipped group in one layer, and what is hidden in it out of that', async () => {
    const layers = drawing('Paper Head+Hair[One Inner[Two]+Grain Hid[Three]+Fine]', { Hair: { blendMode: 'normal' }, Grain: noise, Fine: noise, Hid: HIDDEN });
    expect(await inFile(layers)).toBe('Paper Head+Hair');
    expect(psdNotes(layers)[0]).toBe(`${NONE}“Hair” becomes one layer, clipped to “Head”, which looks the same. Its hidden layers “Hid” and “Fine” aren't kept.`);
    // Without the one that shows the group comes apart, and what is hidden in it keeps its own.
    const loose = drawing('Paper Head+Hair[One Hid[Three]+Fine]', { Hair: { blendMode: 'normal' }, Fine: noise, Hid: HIDDEN });
    expect(await inFile(loose)).toBe('Paper Head+One+(Hid)');
    expect(psdNotes(loose)[0]).toBe(`${NONE}The 2 layers of “Hair” are clipped to “Head” one by one, which looks the same. “Hid” in it becomes one layer.`);
    expect(psdNotes(loose)).toHaveLength(2);
  });
});

describe('what is said of a drawing as a PSD', () => {
  it('is nothing where nothing is lost', () => {
    expect(psdNotes(drawing('Paper Group[One Two] Top', { One: { blendMode: 'multiply', mask: mask() }, Top: HIDDEN }))).toEqual([]);
    // Nor of what doesn't show anyway.
    expect(psdNotes(drawing('Paper Group[Adj One+Two]', { Group: HIDDEN, Adj: invert }))).toEqual([]);
  });

  it('is that a passed-through group is made on its own where something is clipped to it', async () => {
    const layers = drawing('Paper Head[One Two]+Ink', { Two: { blendMode: 'multiply' } });
    expect(await inFile(layers)).toBe('Paper Head[One Two]+Ink');
    expect(psdNotes(layers)).toEqual(['“Head” becomes a Normal group, which looks the same.', CLIPPED]);
    expect(psdNotes(drawing('Head[One]+Ink Body[Two]+Coat'))[0]).toBe('“Head” and “Body” become Normal groups, which looks the same.');
    expect(psdNotes(drawing('Paper Head[One Two]+Ink', { Ink: HIDDEN }))).toEqual([]);
  });

  it('is what other programs do with adjustments, and Photoshop with some of them', () => {
    const adjusted = (type: string, settings: object) => drawing('Paper Warm', { Warm: { ...invert, adjustment: { type, settings } } });
    const LEFT_OUT = 'Some programs, Krita among them, leave out adjustment layers.';
    expect(psdNotes(adjusted('invert', {}))).toEqual([LEFT_OUT]);
    expect(psdNotes(adjusted('color-balance', { midtones: [20, 0, -10] }))).toEqual(['Colour balance in “Warm” may look different in Photoshop.', LEFT_OUT]);
    const OLDER = '“Warm” looks different in Photoshop. Reset it in Ketchup and set it again to have it match.';
    expect(psdNotes(adjusted('hue-saturation', { saturation: 20, lightness: 10 }))).toEqual([OLDER, LEFT_OUT]);
    expect(psdNotes(adjusted('hue-saturation', { colorize: true, tint: { hue: 20, saturation: 20, lightness: 10 } }))).toEqual([OLDER, LEFT_OUT]);
    // Only one of the two, or in the order that Photoshop has.
    for (const settings of [{ saturation: 20 }, { hue: 40, lightness: 10 }, { saturation: 20, lightness: 10, lightnessFirst: true }]) {
      expect(psdNotes(adjusted('hue-saturation', settings))).toEqual([LEFT_OUT]);
    }
    expect(psdNotes(adjusted('psd:vibA', { block: '' }))).toEqual(['“Warm” does nothing in Ketchup, but shows in Photoshop.', LEFT_OUT]);
    expect(psdNotes(adjusted('sepia', {}))).toEqual(["“Warm” is an adjustment that this Ketchup doesn't know, and is left out."]);
  });

  it('names several together', () => {
    const balance = { ...invert, adjustment: { type: 'color-balance', settings: {} } };
    expect(psdNotes(drawing('Paper Warm Cold+Ink', { Warm: balance, Cold: balance }))[0]).toBe('Colour balance in “Warm” and “Cold” may look different in Photoshop.');
    expect(psdNotes(drawing('Paper+Ink Warm', { Warm: invert }))).toEqual(['Some programs, Krita among them, show clipped layers unclipped and leave out adjustment layers.']);
  });
});
