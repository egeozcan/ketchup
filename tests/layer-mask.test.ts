import { describe, expect, it } from 'vitest';
import {
  editedMask, invertLayerMask, maskBox, maskContent, maskPicture, newLayerMask, patchMask, sameMask, transformLayerMask, translateMask, uniformMask, withMask,
} from '../src/engine/layer-mask.ts';
import { Mask } from '../src/engine/mask.ts';
import type { Layer, LayerMask } from '../src/types.ts';
import { makeAdjustment, makeGroup, makeLayer, makeState } from './helpers.ts';

const W = 300, H = 280;
/** A soft ramp across a mask that isn't a whole number of tiles large. */
const ramp = () => {
  const data = new Uint8Array(256 * 256).map((_, i) => i % 256);
  return Mask.tiles(W, H, [data, 0, 255, data]);
};
const layerMask = (mask: Mask, outside: 0 | 255 = 0): LayerMask => ({ mask, outside, enabled: true, linked: true });
const all = (mask: Mask) => mask.read(0, 0, mask.width, mask.height);
const near = (a: number, b: number) => Math.abs(a - b) <= 1;

describe('a new layer mask', () => {
  const selected = Mask.rect(W, H, { x: 10, y: 20, w: 30, h: 40 });
  const says = ({ mask, outside, enabled, linked }: LayerMask) => [mask.at(20, 30), mask.at(200, 200), outside, enabled, linked];

  it('shows or hides everything, or what is selected, and goes on so beyond the document', () => {
    expect(says(newLayerMask(W, H, null, false))).toEqual([255, 255, 255, true, true]);
    expect(says(newLayerMask(W, H, null, true))).toEqual([0, 0, 0, true, true]);
    expect(says(newLayerMask(W, H, selected, false))).toEqual([255, 0, 0, true, true]);
    expect(says(newLayerMask(W, H, selected, true))).toEqual([0, 255, 255, true, true]);
  });

  it('keeps the soft edges of a selection to the byte', () => {
    expect(newLayerMask(W, H, ramp(), false).mask).toStrictEqual(ramp());
    expect(all(newLayerMask(W, H, ramp(), true).mask)).toEqual(all(ramp()).map(v => 255 - v));
  });
});

describe('a layer mask', () => {
  it('comes and goes without another property left behind', () => {
    const layer: Layer = makeLayer(W, H), mask = newLayerMask(W, H, null, false);
    expect(withMask(layer, mask)).toEqual({ ...layer, mask });
    expect('mask' in withMask(withMask(layer, mask), null)).toBe(false);
  });

  it('is inverted beyond the document too, and twice is itself', () => {
    const mask = layerMask(ramp(), 255), once = invertLayerMask(mask);
    expect([once.outside, once.mask.at(3, 0), once.enabled, once.linked]).toEqual([0, 252, true, true]);
    expect(all(invertLayerMask(once).mask)).toEqual(all(mask.mask));
    expect(invertLayerMask(once).outside).toBe(255);
  });

  it('moved brings in what was outside of it', () => {
    for (const outside of [0, 255] as const) {
      const { mask } = translateMask(layerMask(ramp(), outside), 7, -5);
      expect([mask.at(0, 100), mask.at(100, H - 1)]).toEqual([outside, outside]);
      expect([mask.at(17, 100), mask.at(200, 3)]).toEqual([10, 193]);
    }
    const still = layerMask(ramp());
    expect(translateMask(still, 0, 0)).toBe(still);
  });

  it('on a larger canvas goes on as it was made, and four turns bring it back', () => {
    for (const outside of [0, 255] as const) {
      const mask = layerMask(ramp(), outside);
      const grown = transformLayerMask(mask, { type: 'canvas', width: W + 20, height: H + 10, x: 10, y: 5, fill: 'transparent' }).mask;
      expect([grown.width, grown.height, grown.at(0, 0), grown.at(W + 19, H + 9), grown.at(20, 50)]).toEqual([W + 20, H + 10, outside, outside, 10]);
      let turned = mask;
      for (let i = 0; i < 4; i++) turned = transformLayerMask(turned, { type: 'rotate', clockwise: true });
      expect(all(turned.mask)).toEqual(all(mask.mask));
      expect(turned.outside).toBe(outside);
    }
  });
});

describe('what a mask has on it', () => {
  it('is white where it shows on black, and black where it hides on white, each as strongly as it does', () => {
    const { image, rect } = maskContent(layerMask(Mask.rect(W, H, { x: 5, y: 6, w: 7, h: 8 })))!;
    expect([rect, [...image.data.slice(0, 4)]]).toEqual([{ x: 5, y: 6, w: 7, h: 8 }, [255, 255, 255, 255]]);
    const hidden = maskContent(layerMask(ramp(), 255))!;
    // The ramp reads 3 at x = 3: 252 of black laid on white is that again.
    expect([hidden.rect.x, [...hidden.image.data.slice(3 * 4, 4 * 4)]]).toEqual([0, [0, 0, 0, 252]]);
  });

  it('is nothing where it is the same all over', () => {
    expect(maskContent(newLayerMask(W, H, null, false))).toBeNull();
    expect(maskContent(newLayerMask(W, H, null, true))).toBeNull();
  });

  it('lies in the box in which it differs from what is outside of it, and can be had of any part', () => {
    const rect = { x: 250, y: 6, w: 30, h: 8 };
    for (const hides of [false, true]) {
      const mask = newLayerMask(W, H, Mask.rect(W, H, rect), hides), shade = hides ? 0 : 255;
      expect(maskBox(mask)).toEqual(rect);
      const part = maskContent(mask, { x: 248, y: 6, w: 4, h: 1 })!;
      expect([...part.image.data]).toEqual([0, 0, 0, 0, 0, 0, 0, 0, shade, shade, shade, 255, shade, shade, shade, 255]);
    }
    expect([maskBox(newLayerMask(W, H, null, true)), maskBox(newLayerMask(W, H, null, false))]).toEqual([null, null]);
  });
});

it('two masks are the same if they read the same, whatever their arrays', () => {
  const mask = layerMask(ramp()), copy = layerMask(ramp());
  expect(sameMask(mask, mask) && sameMask(mask, copy)).toBe(true);
  expect(sameMask(mask, { ...copy, outside: 255 })).toBe(false);
  expect(sameMask(mask, layerMask(patchMask(mask.mask, [{ x: 3, y: 3, image: new ImageData(new Uint8ClampedArray([9, 9, 9, 255]), 1, 1) }])))).toBe(false);
  expect(sameMask(newLayerMask(W, H, null, false), mask)).toBe(false);
});

describe('pixels put on a mask', () => {
  const grey = (w: number, h: number, level: number) => new ImageData(new Uint8ClampedArray(w * h * 4).map((_, i) => (i % 4 === 3 ? 255 : level)), w, h);

  it('change the tiles they reach, and no other', () => {
    const before = ramp(), after = patchMask(before, [{ x: -4, y: 40, image: grey(10, 3, 77) }]);
    expect([after.at(5, 41), after.at(6, 41), after.at(5, 43)]).toEqual([77, 6, 5]);
    expect(after.tiles.map((tile, i) => tile === before.tiles[i])).toEqual([false, true, true, true]);
    // The mask itself is a value.
    expect(before.at(5, 41)).toBe(5);
  });

  it('that are there already or off the document leave the very mask', () => {
    const mask = ramp();
    expect(patchMask(mask, [{ x: 260, y: 10, image: grey(5, 5, 0) }, { x: W, y: 0, image: grey(5, 5, 9) }])).toBe(mask);
  });
});

it('a mask\'s picture shows it small', () => {
  const at = (image: ImageData, x: number, y: number) => [...image.data.slice((y * image.width + x) * 4, (y * image.width + x) * 4 + 4)];
  const small = maskPicture(Mask.rect(W, H, { x: 0, y: 0, w: W / 2, h: H }), 48, 36);
  expect([at(small, 3, 3), at(small, 40, 30)]).toEqual([[255, 255, 255, 255], [0, 0, 0, 255]]);
  // A line narrower than a pixel of it shows, only fainter.
  const [level] = at(maskPicture(Mask.rect(4800, 3600, { x: 0, y: 1500, w: 4800, h: 40 }), 48, 36), 20, 15);
  expect(near(level, 85)).toBe(true);
});

describe('the mask that is edited', () => {
  const mask = newLayerMask(100, 100, null, false);
  const of = (layer: Layer, editMask: boolean, childMode = false) => {
    const edited = editedMask(makeState({ layers: [layer], activeLayerId: layer.id, editMask, childMode }));
    return edited && [edited.layer.id, edited.taken];
  };

  it('is a layer\'s only once that is chosen', () => {
    expect(of(makeLayer(100, 100, { mask }), false)).toBeNull();
    expect(of(makeLayer(100, 100, { mask }), true)).toEqual(['l1', true]);
    expect(of(makeLayer(100, 100), true)).toBeNull();
  });

  it('is a group\'s with either ring, which says what is moved, and always an adjustment\'s', () => {
    expect(of(makeGroup('g', { mask }), false)).toEqual(['g', false]);
    expect(of(makeGroup('g', { mask }), true)).toEqual(['g', true]);
    expect(of(makeAdjustment('a', { type: 'negative', settings: {} }, { mask }), false)).toEqual(['a', true]);
    expect(of(makeGroup('g'), true)).toBeNull();
  });

  it('is none in Child Mode', () => {
    expect(of(makeLayer(100, 100, { mask }), true, true)).toBeNull();
    expect(of(makeGroup('g', { mask }), false, true)).toBeNull();
  });
});

it('a mask of one level holds no pixels', () => {
  expect([uniformMask(W, H, 255).tiles, uniformMask(W, H, 0).tiles]).toEqual([[255, 255, 255, 255], [0, 0, 0, 0]]);
});
