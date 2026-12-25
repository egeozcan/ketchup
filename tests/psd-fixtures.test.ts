import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixture } from './fixture.ts';
import { installStreams } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { opened, type Opened } from './psd-opened.ts';

// Files that Photoshop wrote (`fixtures/psd/README.md` says whose), each with
// the picture that it made of them. How they compare was found with all 648
// that the plan counts; these are held to that.

const open = async (name: string): Promise<Opened> => opened(await fixture(`psd/${name}`));

/** How far the layers are from Photoshop's picture: by how many levels on average, and the share of pixels that are off by more than 12. */
async function distance({ plan, result }: Opened): Promise<[mean: number, off: number]> {
  const ours = result.picture!.data, theirs = (await plan.saved())!.data;
  expect(ours.length).toBe(theirs.length);
  let sum = 0, off = 0;
  for (let i = 0; i < ours.length; i += 4) {
    const by = Math.max(...[0, 1, 2].map(c => Math.abs(ours[i + c] - theirs[i + c])));
    sum += by;
    if (by > 12) off++;
  }
  return [sum / (ours.length / 4), off / (ours.length / 4)];
}

beforeEach(() => {
  installStreams();
  installPixelCanvas();
});
afterEach(() => vi.unstubAllGlobals());

describe('files from Photoshop', () => {
  it.each([
    ['layer_mask_data.psd', 0.6], ['mask-density-layervectormask.psd', 0.1], ['mask-feather-fill-21.psd', 0.1], ['mask-feather-user-21-vector-10.psd', 0.1],
    ['adjustment_clipping.psd', 0.1], ['passthrough_fill_adjustment.psd', 0.4], ['stroke-outer.psd', 0], ['soft-light.psd', 0.3], ['pass-through.psd', 0.2],
    ['16bit5x5.psd', 0], ['32bit5x5.psb', 0], ['4x4_8bit_grayscale.psd', 0.7], ['4x4_8bit_duotone.psd', 0.5], ['north_america_newspaper.psd', 0.7],
    ['noise-gradient-cmyk.psd', 0], ['artboard-duplicate.psd', 0.1],
  ])('%s looks as there', async (name, most) => {
    const file = await open(name), [mean, off] = await distance(file);
    expect(mean).toBeLessThanOrEqual(most);
    expect(off).toBeLessThan(0.005);
    expect(file.result.matches).toBe(true);
  }, 20_000);

  it.each([
    // What was cut shows only by drawing it, so these don't ask first.
    ['adjustment_clip_normal.psd', false, '“Black clip” was cut to what is below it, and shows beyond that now'],
    ['adjustment_clip_huesaturation.psd', false, '“Black clip” was cut to what is below it, and shows beyond that now'],
    ['clipping-mask4.psd', true, '“Rectangle 2” uses Lighter colour, shown as Lighten'],
  ])('%s doesn\'t, and says why (known at once: %s)', async (name, certain, why) => {
    const file = await open(name);
    expect(file.result.matches).toBe(false);
    expect(file.looks[0]).toBe(why);
    expect(file.plan.certain).toBe(certain);
  });

  it('keep their layers, with what each is', async () => {
    const all: Record<string, string> = {};
    for (const name of ['adjustment_clipping.psd', 'passthrough_fill_adjustment.psd', 'clipping-mask4.psd', 'pass-through.psd', 'artboard-duplicate.psd']) all[name] = (await open(name)).stack;
    expect(all).toMatchInlineSnapshot(`
      {
        "adjustment_clipping.psd": "Gradient Fill 1 Gradient Fill 2+Curves 1+Curves 1 copy+Curves 2 Curves 3 Curves 4",
        "artboard-duplicate.psd": "Artboard 1[Background Layer 1 seed pixel shape rect smart text] Artboard 1 copy[Background Layer 1 copy seed copy pixel copy shape copy rect copy smart copy text copy]",
        "clipping-mask4.psd": "Layer 0 Group 1[Rectangle 1]+Rectangle 2",
        "pass-through.psd": "Group 1[Ellipse 1] Group 2[Ellipse 2] Group 3[Ellipse 3]",
        "passthrough_fill_adjustment.psd": "Background Layer 1 Group 1[Layer 1 copy Exposure 1]",
      }
    `);
  }, 20_000);

  it('say what became of the rest', async () => {
    const said = async (name: string) => {
      const { looks, becomes, also } = await open(name);
      return { looks, becomes, also };
    };
    expect(await said('artboard-duplicate.psd')).toMatchInlineSnapshot(`
      {
        "also": [
          "Paths aren't kept",
        ],
        "becomes": [
          "The texts “text copy” and “text” become pixels: you can paint on them but not edit the words",
          "The shapes “rect copy”, “shape copy”, “rect” and “shape” become pixels",
          "The smart objects “smart copy” and “smart” become pixels",
        ],
        "looks": [],
      }
    `);
    expect(await said('stroke-color-descriptors-gray.psd')).toMatchInlineSnapshot(`
      {
        "also": [
          "The print resolution of 150 ppi isn't kept",
        ],
        "becomes": [
          "The shapes “Rectangle 2” and “Rectangle 1” become pixels",
        ],
        "looks": [
          "Colours were converted from Dot Gain 15%, so soft edges are a shade off",
        ],
      }
    `);
    expect(await said('mask-feather-user-21-vector-10.psd')).toMatchInlineSnapshot(`
      {
        "also": [
          "Density and feather are worked into the mask of “Yellow”",
          "Paths aren't kept",
        ],
        "becomes": [
          "The vector mask of “Yellow” becomes pixels",
        ],
        "looks": [],
      }
    `);
    expect(await said('32bit5x5.psb')).toMatchInlineSnapshot(`
      {
        "also": [],
        "becomes": [],
        "looks": [
          "This file has 32 bits per colour: what is brighter than white is cut off, and soft edges mix a little differently",
        ],
      }
    `);
  }, 20_000);
});

describe('a file that Ketchup wrote', () => {
  // In a browser, where it was compared by what psd-tools and ImageMagick make of it, too.
  it('opens as it was exported, but for what a PSD can\'t have', async () => {
    const file = await open('everything.psd'), [mean, off] = await distance(file);
    // In Chrome all of its pixels are within 2, and 99.7 % within 1; the canvas here rounds in another way.
    expect(mean).toBeLessThanOrEqual(0.7);
    expect([off, file.result.matches]).toEqual([0, true]);
    expect(file.stack).toMatchInlineSnapshot(`"Paper Himmel über Köln Wiese Figure[Body+Light+Dark+Try+Hair] Kugel 球[Ball+Spot+Tint] Leaves[Leaf Leaf 2]+Veins Bright Curve Levels Warm Negative Σημείωση 😀 Leer Nothing[] Hidden Black and white"`);
    expect([file.looks, file.becomes, file.also]).toMatchInlineSnapshot(`
      [
        [
          "“Black and white” changes nothing: Ketchup has no “Black and white”",
          "Colour balance in “Warm” may look different",
        ],
        [],
        [],
      ]
    `);
    expect(file.layers.map(layer => [
      layer.name, layer.kind === 'adjustment' ? layer.adjustment.type : layer.blendMode, layer.opacity, ...(layer.visible ? [] : ['hidden']),
      ...(layer.mask ? [`mask ${layer.mask.outside}${layer.mask.enabled ? '' : ' off'}${layer.mask.linked ? '' : ' unlinked'}`] : []),
    ].join(' '))).toMatchInlineSnapshot(`
      [
        "Paper normal 1",
        "Himmel über Köln normal 1 mask 255 unlinked",
        "Wiese multiply 0.8",
        "Body normal 1",
        "Light normal 1",
        "Dark normal 0.7",
        "Try normal 1 hidden",
        "Hair multiply 0.75 mask 0",
        "Figure pass-through 1",
        "Ball normal 1",
        "Spot soft-light 1",
        "Tint hue-saturation 0.5",
        "Kugel 球 hard-light 0.9",
        "Leaf normal 1",
        "Leaf 2 overlay 1",
        "Leaves normal 1",
        "Veins normal 1",
        "Bright brightness-contrast 1 mask 0",
        "Curve curves 0.8",
        "Levels levels 1",
        "Warm color-balance 1",
        "Negative invert 1 mask 0",
        "Σημείωση 😀 normal 1",
        "Leer normal 1",
        "Nothing pass-through 1",
        "Hidden normal 1 hidden",
        "Black and white psd:blwh 1",
      ]
    `);
  });
});
