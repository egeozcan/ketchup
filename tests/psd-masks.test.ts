import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MASK_TILE, MASK_TILE_BYTES, Mask } from '../src/engine/mask.ts';
import { multiply, rasterise, soften } from '../src/engine/mask-ops.ts';
import { bool, doub, long, obj, settings, unit, Out, type V } from './abr-writer.ts';
import { installStreams } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { opened, type Opened } from './psd-opened.ts';
import { box, outline, painted, plain, rgbc, type LayerSpec, type MaskSpec, type PathSpec, type PsdSpec, type Rect } from './psd-writer.ts';

// The masks and the shapes of a PSD, of pixels and of outlines.

beforeEach(() => {
  installStreams();
  installPixelCanvas();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const W = 60, H = 40, PAGE: Rect = [0, 0, W, H];
const paper = plain('Paper', PAGE, [250, 240, 230]), red = plain('Red', PAGE, [200, 0, 0]);
const open = (layers: LayerSpec[], more: Partial<PsdSpec> = {}) => opened({ width: W, height: H, layers: [paper, ...layers], ...more });
const vmsk = (paths: PathSpec[], more?: Parameters<typeof outline>[3]) => outline(W, H, paths, more);

/** What covers a page as `at` says, before anything is done to it. */
const covered = (at: (x: number, y: number) => number) => (
  Mask.tiles(W, H, [Uint8Array.from({ length: MASK_TILE_BYTES }, (_, i) => (i % MASK_TILE < W && i / MASK_TILE < H ? at(i % MASK_TILE, Math.floor(i / MASK_TILE)) : 0))]));
const finish = <T>(job: Generator<void, T>): T => {
  for (;;) {
    const { done, value } = job.next();
    if (done) return value;
  }
};
const isAll = (mask: Mask, level: number) => mask.tiles.every(tile => tile === level);
const levels = (mask: Mask) => [...mask.read(0, 0, mask.width, mask.height)];
function expectNear(found: Mask, wanted: Mask, by = 1) {
  const [a, b] = [levels(found), levels(wanted)];
  expect(a.length).toBe(b.length);
  let most = 0;
  a.forEach((v, i) => { most = Math.max(most, Math.abs(v - b[i])); });
  expect(most).toBeLessThanOrEqual(by);
}
const dense = (mask: Mask, density: number) => covered((x, y) => Math.round(255 - (255 - mask.at(x, y)) * density / 255));
const soft = (mask: Mask, feather: number) => finish(soften(mask, 2 * feather, 'edge'));
const inBox = ([l, t, r, b]: Rect, inside = 255, around = 0) => covered((x, y) => (x >= l && x < r && y >= t && y < b ? inside : around));
const filled = ([l, t, r, b]: Rect, v: number) => new Array((r - l) * (b - t)).fill(v);

const HOLE: Rect = [10, 5, 30, 25], WINDOW: Rect = [20, 10, 50, 35];
/** What Photoshop makes of a mask of pixels and an outline: both together, without density and feather. */
const both = (looks: Partial<MaskSpec> = {}, flags = 0): Partial<LayerSpec> => ({
  mask: {
    rect: PAGE, px: levels(inBox(WINDOW)).map((v, i) => (i % W >= 10 && i % W < 30 && i >= 5 * W && i < 25 * W ? 0 : v)), around: 0, flags: 8,
    own: { rect: HOLE, px: filled(HOLE, 0), around: 255, flags }, ...looks,
  },
  blocks: { vmsk: vmsk([box(20, 10, 50, 35)]) },
});

describe('a mask of pixels', () => {
  it('is its rectangle on the colour around it, which holds beyond the page too', async () => {
    const file = await open([{ ...red, mask: { rect: HOLE, px: filled(HOLE, 77), around: 255 } }, { ...red, name: 'Other', mask: { rect: HOLE, px: filled(HOLE, 200) } }]);
    expectNear(file.mask('Red'), inBox(HOLE, 77, 255), 0);
    expectNear(file.mask('Other'), inBox(HOLE, 200, 0), 0);
    expect([file.layerMask('Red'), file.layerMask('Other')]).toMatchObject([{ outside: 255, enabled: true, linked: true }, { outside: 0, enabled: true, linked: true }]);
    expect([file.looks, file.becomes, file.also]).toEqual([[], [], []]);
  });

  it('may be off, unlinked, off the page in part or altogether, and larger than the page on the other colour', async () => {
    const large: Rect = [-5, -5, W + 5, H + 5];
    const file = await open([
      { ...red, mask: { rect: HOLE, px: filled(HOLE, 77), flags: 2 } }, { ...red, name: 'Free', mask: { rect: HOLE, px: filled(HOLE, 77), flags: 1 } },
      { ...red, name: 'Partly', mask: { rect: [-10, -10, 10, 10], px: Array.from({ length: 400 }, (_, i) => i % 256) } },
      { ...red, name: 'Beyond', mask: { rect: [-10, -10, 0, 10], px: filled([-10, -10, 0, 10], 9), around: 255 } },
      { ...red, name: 'Large', mask: { rect: large, px: filled(large, 255), around: 0 } }, { ...red, name: 'Void', mask: { rect: [0, 0, 0, 0], around: 0 } },
    ]);
    expect(file.layerMask('Red')).toMatchObject({ enabled: false, linked: true });
    expect(file.layerMask('Free')).toMatchObject({ enabled: true, linked: false });
    expectNear(file.mask('Partly'), covered((x, y) => (x < 10 && y < 10 ? ((y + 10) * 20 + x + 10) % 256 : 0)), 0);
    expect(isAll(file.mask('Beyond'), 255)).toBe(true);
    expect(isAll(file.mask('Large'), 255)).toBe(true);
    expect(file.layerMask('Large').outside).toBe(0);
    expect(isAll(file.mask('Void'), 0)).toBe(true);
    expect([file.looks, file.also]).toEqual([[], []]);
  });

  it('is as deep as the file, whatever it is packed in', async () => {
    const px = Array.from({ length: 600 }, (_, i) => i / 600), rect: Rect = [10, 5, 40, 25];
    for (const [depth, most] of [[8, 255], [16, 65535], [32, 1]] as const) {
      for (const compression of [0, 1, 2, 3] as const) {
        const deep = plain('Deep', PAGE, [0, 0, 0].map(v => v * most), most), channels = px.map(v => (depth === 32 ? v : Math.round(v * most)));
        const file = await opened({ width: W, height: H, depth, layers: [{ ...deep, compression, mask: { rect, px: channels } }] });
        expectNear(file.mask('Deep'), covered((x, y) => (x >= 10 && x < 40 && y >= 5 && y < 25 ? px[(y - 5) * 30 + x - 10] * 255 : 0)));
      }
    }
  });

  it('gets its feather and then its density', async () => {
    const file = await open([
      { ...red, mask: { rect: HOLE, px: filled(HOLE, 0), around: 255, density: 128, feather: 4 } }, { ...red, name: 'Faint', mask: { rect: HOLE, px: filled(HOLE, 255), density: 51 } },
      { ...red, name: 'Soft', mask: { rect: HOLE, px: filled(HOLE, 255), feather: 2.5 } }, { ...red, name: 'None', mask: { rect: HOLE, px: filled(HOLE, 255), density: 0 } },
    ]);
    expectNear(file.mask('Red'), dense(soft(inBox(HOLE, 0, 255), 4), 128));
    expectNear(file.mask('Faint'), inBox(HOLE, 255, 204));
    expectNear(file.mask('Soft'), soft(inBox(HOLE), 2.5));
    expect(isAll(file.mask('None'), 255)).toBe(true);
    expect(file.also).toEqual(['Density and feather are worked into the masks of “None”, “Soft”, “Faint” and “Red”']);
    expect(['Red', 'Faint', 'Soft', 'None'].map(name => file.layerMask(name).outside)).toEqual([255, 255, 0, 255]);
  });

  it('has none for a feather that is no number above 0, and at most 250', async () => {
    const mask = (feather: number): LayerSpec => ({ ...red, name: `${feather}`, mask: { rect: HOLE, px: filled(HOLE, 255), feather } });
    const file = await open([mask(-1), mask(NaN), mask(0), mask(251), mask(-Infinity)]);
    for (const name of ['-1', 'NaN', '0', '-Infinity']) expectNear(file.mask(name), inBox(HOLE), 0);
    expect(file.looks).toEqual(['The mask of “251” is feathered by 250 pixels, not by 251']);
    expect(file.also).toEqual(['Density and feather are worked into the mask of “251”']);
  });
});

describe('an outline as a mask', () => {
  it('is drawn, whether or not Photoshop has made pixels of it', async () => {
    const window = vmsk([box(20, 10, 50, 35)]), wanted = inBox(WINDOW), rendered: MaskSpec = { rect: PAGE, px: filled(PAGE, 99), flags: 8 };
    const file = await open([{ ...red, blocks: { vmsk: window } }, { ...red, name: 'Made', blocks: { vsms: window }, mask: rendered }, { ...red, name: 'Free', blocks: { vmsk: vmsk([box(20, 10, 50, 35)], { flags: 2 }) } }]);
    for (const name of ['Red', 'Made', 'Free']) expectNear(file.mask(name), wanted, 0);
    expect([file.layerMask('Red'), file.layerMask('Free')]).toMatchObject([{ outside: 0, linked: true }, { outside: 0, linked: false }]);
    expect(file.becomes).toEqual(['The vector masks of “Free”, “Made” and “Red” become pixels']);
    expect(file.looks).toEqual([]);
  });

  it('gets the density and feather that are its own', async () => {
    const file = await open([{ ...red, blocks: { vmsk: vmsk([box(20, 10, 50, 35)]) }, mask: { rect: PAGE, px: filled(PAGE, 0), flags: 8, density: 1, feather: 9, vectorDensity: 200, vectorFeather: 3 } }]);
    expectNear(file.mask('Red'), dense(soft(inBox(WINDOW), 3), 200));
    expect(file.also).toEqual(['Density and feather are worked into the mask of “Red”']);
  });

  it('that is all of the page, or off, is none', async () => {
    const file = await open([
      { ...red, blocks: { vmsk: vmsk([], { startsWhole: true }) } }, { ...red, name: 'Off', blocks: { vmsk: vmsk([box(1, 1, 5, 5)], { flags: 4 }) }, mask: { rect: PAGE, px: filled(PAGE, 0), flags: 8 } },
      { ...red, name: 'Nothing', blocks: { vmsk: vmsk([]) } }, { ...red, name: 'Turned', blocks: { vmsk: vmsk([box(20, 10, 50, 35)], { flags: 1 }) } },
    ]);
    expect([file.layer('Red').mask, file.layer('Off').mask]).toEqual([undefined, undefined]);
    expect(isAll(file.mask('Nothing'), 0)).toBe(true);
    expectNear(file.mask('Turned'), inBox(WINDOW, 0, 255), 0);
    expect(file.layerMask('Turned').outside).toBe(255);
    expect(file.also).toEqual(["The mask of “Off” that is turned off isn't kept"]);
  });

  it('is multiplied with a mask of pixels, each with its own density and feather', async () => {
    const looks = { density: 150, feather: 2, vectorDensity: 220, vectorFeather: 5 };
    const file = await open([{ ...red, ...both() }, { ...red, name: 'Soft', ...both(looks) }]);
    expectNear(file.mask('Red'), multiply(inBox(HOLE, 0, 255), inBox(WINDOW)), 0);
    expectNear(file.mask('Soft'), multiply(dense(soft(inBox(HOLE, 0, 255), 2), 150), dense(soft(inBox(WINDOW), 5), 220)), 2);
    // Around the page each is as its density leaves it: 255 and 35, of which the product is less than half.
    expect(file.layerMask('Soft').outside).toBe(0);
    expect(file.layerMask('Red')).toMatchObject({ enabled: true, linked: true, outside: 0 });
  });

  it('serves alone where the one of pixels is off or empty, and the other way round', async () => {
    const empty = { ...both().mask!, own: { rect: [0, 0, 0, 0] as Rect, around: 255 } }, off = { ...both(), blocks: { vmsk: vmsk([box(20, 10, 50, 35)], { flags: 4 }) } };
    const file = await open([{ ...red, ...both({}, 2) }, { ...red, name: 'Empty', ...both(), mask: empty }, { ...red, name: 'Outline off', ...off }, { ...red, name: 'Unlinked', ...both({}, 1) }]);
    expectNear(file.mask('Red'), inBox(WINDOW), 0);
    expectNear(file.mask('Empty'), inBox(WINDOW), 0);
    expectNear(file.mask('Outline off'), inBox(HOLE, 0, 255), 0);
    expect(file.layerMask('Unlinked').linked).toBe(false);
    expect(file.also).toEqual(["The masks of “Outline off” and “Red” that are turned off aren't kept"]);
    expect(file.becomes).toEqual(['The vector masks of “Unlinked”, “Empty” and “Red” become pixels']);
  });

  it("does so on a group and an adjustment", async () => {
    const file = await open([{ name: 'Group', children: [red], ...both() }, { name: 'Invert', ...both(), blocks: { nvrt: [], ...both().blocks } }]);
    for (const name of ['Group', 'Invert']) expectNear(file.mask(name), multiply(inBox(HOLE, 0, 255), inBox(WINDOW)), 0);
  });

  it("that can't be drawn leaves what Photoshop made of both", async () => {
    const damaged = vmsk([box(20, 10, 50, 35)]).slice(0, 6), rendered = both();
    const file = await open([
      { ...red, ...rendered, blocks: { vmsk: damaged } }, { ...red, name: 'Soft', ...both({ feather: 3 }), blocks: { vmsk: damaged } }, { ...red, name: 'Lost', blocks: { vmsk: damaged } },
    ]);
    expectNear(file.mask('Red'), multiply(inBox(HOLE, 0, 255), inBox(WINDOW)), 0);
    expectNear(file.mask('Soft'), multiply(inBox(HOLE, 0, 255), inBox(WINDOW)), 0);
    expect(file.layer('Lost').mask).toBeUndefined();
    expect(file.looks).toEqual(["The outline of “Lost” can't be drawn, and is missing", 'Density and feather of the mask of “Soft” are missing']);
  });
});

describe('an outline', () => {
  const drawn = async (paths: PathSpec[], more?: Parameters<typeof outline>[3]) => (await open([{ ...red, blocks: { vmsk: vmsk(paths, more) } }])).mask('Red');
  const A = [5, 5, 30, 25] as const, B = [20, 15, 50, 35] as const, C = [25, 0, 28, 40] as const;
  const inside = ([l, t, r, b]: readonly number[], x: number, y: number) => x >= l && x < r && y >= t && y < b;

  it.each([
    [0, 'excluded', (a: boolean, b: boolean) => a !== b], [1, 'added', (a: boolean, b: boolean) => a || b], [2, 'subtracted', (a: boolean, b: boolean) => a && !b], [3, 'intersected', (a: boolean, b: boolean) => a && b],
  ])('%s: is %s', async (how, _, by) => {
    // The first of all does so to an empty page, or to a full one where it takes away.
    const first = (a: boolean) => (how < 2 ? a : how === 2 ? !a : a);
    expectNear(await drawn([box(...A, how), box(...B, how), box(...C, how)]), covered((x, y) => (by(by(first(inside(A, x, y)), inside(B, x, y)), inside(C, x, y)) ? 255 : 0)), 0);
    expectNear(await drawn([box(...A, 1), box(...B, how)]), covered((x, y) => (by(inside(A, x, y), inside(B, x, y)) ? 255 : 0)), 0);
  });

  it('has holes where paths belong together, and hides nothing beyond the page only where it just takes away from it', async () => {
    expectNear(await drawn([box(5, 5, 50, 35, 1), box(10, 10, 20, 20, -1), box(12, 12, 15, 15, -1)]), covered((x, y) => (
      inside([5, 5, 50, 35], x, y) && (!inside([10, 10, 20, 20], x, y) || inside([12, 12, 15, 15], x, y)) ? 255 : 0)), 0);
    const outside = async (paths: PathSpec[], flags = 0) => (await open([{ ...red, blocks: { vmsk: vmsk(paths, { flags }) } }])).layerMask('Red').outside;
    expect(await Promise.all([outside([box(...A, 2)]), outside([box(...A, 2), box(...B, 1)]), outside([box(...A, 2), box(...B, 3)]), outside([box(...A, 1)]), outside([box(...A, 1)], 1)])).toEqual([255, 255, 0, 0, 255]);
  });

  it('is as curved as it says, closed or not', async () => {
    const k = 0.5522847498, r = 14, x = 30, y = 20, c = k * r;
    const circle: PathSpec['knots'] = [
      [x - c, y - r, x, y - r, x + c, y - r], [x + r, y - c, x + r, y, x + r, y + c], [x + c, y + r, x, y + r, x - c, y + r], [x - r, y + c, x - r, y, x - r, y - c],
    ];
    const round = rasterise(W, H, Array.from({ length: 2000 }, (_, i) => ({ x: x + r * Math.cos(i * Math.PI / 1000), y: y + r * Math.sin(i * Math.PI / 1000) })), true);
    // (It is drawn in straight lines, up to 0.02 pixels off.)
    expectNear(await drawn([{ knots: circle }]), round, 5);
    const half = await drawn([{ knots: circle.slice(0, 3), isOpen: true }]);
    expectNear(half, covered((px, py) => (px >= x ? round.at(px, py) : 0)), 5);
  });

  it('too long to draw is left out in good time, and named', async () => {
    const said = ["The outline of “Red” can't be drawn, and is missing"], times = [];
    const zigzag = (count: number, w: number, h: number): PathSpec => ({ knots: Array.from({ length: count }, (_, i) => [(i * 37) % w, i % 2 ? h : 0] as const) });
    for (const [paths, w, h] of [
      [Array.from({ length: 1001 }, (_, i) => box(i % 50, 1, i % 50 + 1, 3)), W, H], [[zigzag(100_001, W, H)], W, H], [Array.from({ length: 900 }, () => zigzag(6, 4000, 4000)), 4000, 4000],
    ] as const) {
      const start = performance.now(), file = await opened({ width: w, height: h, layers: [{ ...plain('Red', [0, 0, 2, 2], [1, 2, 3]), blocks: { vmsk: outline(w, h, paths) } }] });
      times.push(performance.now() - start);
      expect(file.looks).toEqual(said);
      expect(file.layer('Red').mask).toBeUndefined();
    }
    expect(Math.max(...times)).toBeLessThan(5000);
    // One less of each is drawn.
    const file = await open([{ ...red, blocks: { vmsk: vmsk(Array.from({ length: 1000 }, (_, i) => box(i % 50, 1, i % 50 + 1, 3))) } }]);
    expect(file.looks).toEqual([]);
    expectNear(file.mask('Red'), inBox([0, 1, 50, 3]), 0);
  }, 20_000);
});

describe('shapes', () => {
  const filledWith = (colour: V) => settings('null', { 'Clr ': colour }), green = filledWith(rgbc(10, 200, 30)), gradient = settings('null', { Type: long(1) });
  const stroke = (fillEnabled: boolean, strokeEnabled = true) => settings('strokeStyle', { strokeEnabled: bool(strokeEnabled), fillEnabled: bool(fillEnabled), strokeStyleLineWidth: unit('#Pnt', 4) });
  const path = vmsk([box(20, 10, 50, 35)]), GREEN = [10, 200, 30, 255], NONE = [0, 0, 0, 0];
  /** Its pixels as Photoshop has them: the stroke is around the outline. */
  const drawnShape = painted('Shape', [18, 8, 52, 37], (x, y) => (x < 20 || x >= 50 || y < 10 || y >= 35 ? [0, 0, 99, 255] : [10, 200, 30, 255]));
  const at = (file: Opened, ...places: [number, number][]) => places.map(([x, y]) => file.pixel('Shape', x, y));

  it('keep the pixels they have, with the stroke, and no mask of their outline', async () => {
    for (const blocks of <LayerSpec['blocks'][]>[
      { SoCo: green, vmsk: path }, { SoCo: green, vmsk: path, vstk: stroke(true) }, { vscg: [...new Out().raw('SoCo').parts, ...green], vsms: path, vstk: stroke(true) },
      { SoCo: green, vmsk: path, vstk: stroke(false) }, { GdFl: gradient, vmsk: path }, { PtFl: gradient, vmsk: path },
    ]) {
      const file = await open([{ ...drawnShape, blocks }]);
      expect(at(file, [19, 9], [30, 20], [17, 20])).toEqual([[0, 0, 99, 255], GREEN, NONE]);
      expect(file.layer('Shape').mask).toBeUndefined();
      expect([file.looks, file.becomes, file.also]).toEqual([[], ['The shape “Shape” becomes pixels'], []]);
    }
  });

  it('keep a mask of pixels beside', async () => {
    const file = await open([{ ...drawnShape, blocks: { SoCo: green, vmsk: path }, mask: { ...both().mask! } }]);
    expect(at(file, [19, 9])).toEqual([[0, 0, 99, 255]]);
    expectNear(file.mask('Shape'), inBox(HOLE, 0, 255), 0);
    expect(file.becomes).toEqual(['The shape “Shape” becomes pixels']);
  });

  it('are drawn in their colour where the file has no pixels of them', async () => {
    const hole = vmsk([box(20, 10, 50, 35), box(30, 20, 40, 30, -1)]);
    const file = await open([{ name: 'Shape', blocks: { SoCo: green, vmsk: hole } }]);
    expect(at(file, [20, 10], [49, 34], [30, 20], [39, 29], [19, 10], [50, 34])).toEqual([GREEN, GREEN, NONE, NONE, NONE, NONE]);
    expect([file.looks, file.becomes]).toEqual([[], ['The shape “Shape” becomes pixels']]);
    const deep = await opened({ width: W, height: H, depth: 32, layers: [{ name: 'Shape', blocks: { SoCo: filledWith(rgbc(127.5, 0, 255)), vmsk: path } }] });
    // Half the light is 188 of 255 on a screen.
    expect(at(deep, [30, 20])).toEqual([[188, 0, 255, 255]]);
  });

  it('lose a stroke that the file has no pixels of, and say so', async () => {
    const hint = 'Saved from Photoshop in 8 bit, with “Maximise compatibility” on, the file has what is missing for want of pixels';
    const file = await open([{ name: 'Shape', blocks: { SoCo: green, vmsk: path, vstk: stroke(true) } }]);
    expect(at(file, [30, 20], [19, 9])).toEqual([GREEN, NONE]);
    expect(file.looks).toEqual(['The stroke of “Shape” is missing', hint]);
    const alone = await open([{ name: 'Shape', blocks: { SoCo: green, vmsk: path, vstk: stroke(false) } }]);
    expect(alone.pixels('Shape').every(v => v === 0)).toBe(true);
    expect([alone.looks, alone.becomes]).toEqual([['The stroke of “Shape” is missing', hint], []]);
    const none = await open([{ name: 'Shape', blocks: { SoCo: green, vmsk: path, vstk: stroke(false, false) } }]);
    expect([none.looks, none.becomes]).toEqual([[], []]);
  });

  it('of a gradient or a pattern without pixels are left out, and named', async () => {
    for (const [key, what] of [['GdFl', 'gradient'], ['PtFl', 'pattern']]) {
      const file = await open([{ name: 'Shape', blocks: { [key]: gradient, vmsk: path } }]);
      expect(file.pixels('Shape').every(v => v === 0)).toBe(true);
      expect(file.looks[0]).toBe(`“Shape” is missing: the file has no pixels of its ${what}`);
    }
  });

  it('without paths are fills: a page of their colour, with their mask', async () => {
    for (const blocks of <LayerSpec['blocks'][]>[{ SoCo: green }, { SoCo: green, vmsk: vmsk([], { startsWhole: true }) }]) {
      const file = await open([{ name: 'Shape', blocks, mask: { rect: HOLE, px: filled(HOLE, 0), around: 255 } }]);
      expect(at(file, [0, 0], [59, 39], [15, 10])).toEqual([GREEN, GREEN, GREEN]);
      expectNear(file.mask('Shape'), inBox(HOLE, 0, 255), 0);
      expect(file.becomes).toEqual(['The fill layer “Shape” becomes pixels']);
    }
    // One that shows nothing, as its first record says so.
    expect(isAll((await open([{ name: 'Shape', blocks: { SoCo: green, vmsk: vmsk([]) } }])).mask('Shape'), 0)).toBe(true);
  });

  it('with a soft outline are drawn where they are plain, and lose that edge where they are not', async () => {
    const mask: MaskSpec = { rect: PAGE, px: filled(PAGE, 255), flags: 8, vectorFeather: 3, vectorDensity: 200 };
    const plainly = await open([{ ...drawnShape, blocks: { SoCo: green, vmsk: path }, mask }]), wanted = dense(soft(inBox(WINDOW), 3), 200);
    expectNear(covered((x, y) => plainly.pixel('Shape', x, y)[3]), wanted);
    expect(at(plainly, [30, 20])[0].slice(0, 3)).toEqual(GREEN.slice(0, 3));
    expect(plainly.looks).toEqual([]);
    for (const blocks of <LayerSpec['blocks'][]>[{ GdFl: gradient, vmsk: path }, { SoCo: green, vmsk: path, vstk: stroke(true) }]) {
      const file = await open([{ ...drawnShape, blocks, mask }]);
      expect(at(file, [19, 9])).toEqual([[0, 0, 99, 255]]);
      expect(file.looks).toEqual(['The soft edge of “Shape” is missing']);
    }
  });

  it("whose outline can't be drawn keep their pixels, or are left out and never cover the page", async () => {
    const damaged = path.slice(0, 5);
    expect((await open([{ ...drawnShape, blocks: { SoCo: green, vmsk: damaged } }])).looks).toEqual([]);
    const file = await open([{ name: 'Shape', blocks: { SoCo: green, vmsk: damaged } }]);
    expect(file.pixels('Shape').every(v => v === 0)).toBe(true);
    expect(file.looks).toEqual(["The outline of “Shape” can't be drawn, and is missing"]);
  });

  it('have colours of every kind that is made of numbers', async () => {
    const colours: [string, V, number[]][] = [
      ['floats', obj('RGBC', { redFloat: doub(1), greenFloat: doub(0.5), blueFloat: doub(0) }), [255, 128, 0]], ['HSB', obj('HSBC', { 'H   ': unit('#Ang', 210), Strt: doub(50), Brgh: doub(80) }), [102, 153, 204]],
      ['grey', obj('Grsc', { 'Gry ': doub(40) }), [153, 153, 153]], ['inks', obj('CMYC', { 'Cyn ': doub(0), Mgnt: doub(0), 'Ylw ': doub(0), Blck: doub(0) }), [255, 255, 255]],
      ['Lab', obj('LbCl', { Lmnc: doub(50), 'A   ': doub(0), 'B   ': doub(0) }), [119, 119, 119]], ['red in Lab', obj('LbCl', { Lmnc: doub(54.29), 'A   ': doub(80.8), 'B   ': doub(69.9) }), [255, 0, 0]],
    ];
    for (const [name, colour, wanted] of colours) {
      const [found] = at(await open([{ name: 'Shape', blocks: { SoCo: filledWith(colour) } }]), [0, 0]);
      wanted.forEach((v, i) => expect(Math.abs(found[i] - v), `${name}: ${found}`).toBeLessThanOrEqual(1));
    }
    const other = await open([{ name: 'Shape', blocks: { SoCo: filledWith(obj('BkCl', { 'Nm  ': doub(1) })) } }]);
    expect(other.looks[0]).toBe('“Shape” is missing: the file has no pixels of its colour');
  });
});
