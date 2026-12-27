import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Adjustment } from '../src/engine/adjustments.ts';
import { newLayerMask } from '../src/engine/layer-mask.ts';
import { Mask } from '../src/engine/mask.ts';
import { stackTree } from '../src/engine/layer-tree.ts';
import { renderStack } from '../src/engine/stack-renderer.ts';
import { liveSource } from '../src/engine/stack-source.ts';
import { whatHidesPaint, type PaintedPatch } from '../src/tools/unseen-paint.ts';
import type { AdjustmentLayer, Layer, PixelLayer } from '../src/types.ts';
import type { PixelRect } from '../src/utils/image-diff.ts';
import { makeAdjustment, makeCanvas, makeGroup, makeLayer } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';

// What is said of paint that a filter leaves nothing of (whatHidesPaint), and
// whether that is so in the picture. What masks and bases hide is tried on the
// app itself, in mask-editing.test.ts.

const W = 900, H = 700, PAGE: PixelRect = { x: 0, y: 0, w: W, h: H };
const blur = (radius: number, rest: Partial<Omit<AdjustmentLayer, 'kind'>> = {}, keepOutline = false) => (
  makeAdjustment('f', { type: 'blur', settings: { radius, keepOutline } }, { name: 'Blur', clipped: true, ...rest }));
const cells = (size: number, keepOutline = false) => makeAdjustment('f', { type: 'pixelate', settings: { size, keepOutline } } as Adjustment, { name: 'Pixelate', clipped: true });
const DOT = { x: 430, y: 340, w: 20, h: 20 }, LINE = { x: 100, y: 300, w: 600, h: 3 }, BROAD = { x: 100, y: 300, w: 600, h: 40 };
const FAINT = '“Blur” makes what you painted here too faint to see';

beforeEach(() => installPixelCanvas());
afterEach(() => vi.restoreAllMocks());

/** Paints a box on a layer and gives what history has of it. */
function paint(layer: PixelLayer, { x, y, w, h }: PixelRect, colour = '#ffffff'): PaintedPatch {
  const ctx = layer.canvas.getContext('2d')!, before = ctx.getImageData(x, y, w, h);
  ctx.fillStyle = colour;
  ctx.fillRect(x, y, w, h);
  return { x, y, before, after: ctx.getImageData(x, y, w, h) };
}
const filled = (id: string, colour: string | null, rest: Partial<PixelLayer> = {}) => {
  const layer = { ...makeLayer(W, H, { id }), name: id, ...rest } as PixelLayer;
  if (colour) paint(layer, PAGE, colour);
  return layer;
};
const said = (layers: Layer[], id: string, ...at: PixelRect[]) => {
  const layer = layers.find(l => l.id === id) as PixelLayer;
  return whatHidesPaint(layers, layer, at.map(box => paint(layer, box)), W, H);
};
/** How much of white paint on black is to be seen in the picture, at most. */
function brightest(layers: Layer[]) {
  const canvas = makeCanvas(W, H), ctx = canvas.getContext('2d')!;
  renderStack(ctx, stackTree(layers), PAGE, liveSource(W, H, null, layers));
  const { data } = ctx.getImageData(0, 0, W, H);
  let most = 0;
  for (let i = 0; i < data.length; i += 4) most = Math.max(most, data[i] * data[i + 3] / 255);
  return most;
}

describe('paint under a filter that spreads it', () => {
  it.each([
    ['a dot', DOT, 30, null], ['a dot', DOT, 100, FAINT], ['a line', LINE, 12, null], ['a line', LINE, 30, null], ['a line', LINE, 100, FAINT],
    ['a broad stroke', BROAD, 100, null], ['a dot in the corner', { x: 0, y: 0, w: 20, h: 20 }, 60, null],
  ] as const)('is said to be too faint where it is: %s, %o, under a Blur of %i', (_, at, radius, says) => {
    for (const [colour, rest] of [[null, {}], ['#000000', {}], ['#000000', { clipped: false }]] as const) {
      const layers = [filled('a', colour), blur(radius, rest)];
      expect(said(layers, 'a', at)).toBe(says);
      expect(brightest(layers) < 5).toBe(says !== null);
    }
  });

  it('is found to show in the first square that is looked at', () => {
    const layers = [filled('a', null), blur(20)], layer = layers[0] as PixelLayer, { after, ...patch } = paint(layer, { x: 0, y: 0, w: 860, h: 650 });
    let asked = 0;
    const watched = { width: after.width, height: after.height, get data() { asked++; return after.data; } } as ImageData;
    expect(whatHidesPaint(layers, layer, [{ ...patch, after: watched }], W, H)).toBeNull();
    // Of 42 squares it is that and the three beside it, for each of which the pixels are asked for three times.
    expect(asked).toBe(2 + 4 * 3);
  });

  it('is looked for in all parts of a step together', () => {
    const layers = [filled('a', null), blur(100)];
    // Alone nothing of any of them would be seen.
    const dots = Array.from({ length: 30 }, (_, i) => ({ x: 400 + (i % 6) * 24, y: 300 + Math.floor(i / 6) * 24, w: 12, h: 12 }));
    expect(said(layers, 'a', dots[0])).toBe(FAINT);
    expect(said(layers, 'a', ...dots)).toBeNull();
  });

  it('shows with the outline kept where there is nothing around it, and not in a filled layer', () => {
    expect(said([filled('a', null), blur(100, {}, true)], 'a', DOT)).toBeNull();
    expect(said([filled('a', '#000000'), blur(100, {}, true)], 'a', DOT)).toBe(FAINT);
    // One for all below goes by all that is there.
    expect(said([filled('paper', '#000000'), filled('a', null), blur(100, { clipped: false }, true)], 'a', DOT)).toBe(FAINT);
    expect(said([filled('paper', '#000000'), filled('a', null), blur(100, {}, true)], 'a', DOT)).toBeNull();
    // Nor is it the layer that has what is only about to be put on it.
    const layer = filled('a', null), after = new ImageData(20, 20);
    after.data.fill(255);
    expect(whatHidesPaint([layer, blur(100, {}, true)], layer, [{ x: 430, y: 340, before: null, after }], W, H, 'placed')).toBeNull();
    expect(whatHidesPaint([layer, blur(100)], layer, [{ x: 430, y: 340, before: null, after }], W, H, 'placed')).toBe('“Blur” makes what you placed here too faint to see');
  });

  it('is said so of Pixelate, too', () => {
    const thin = { x: 100, y: 300, w: 600, h: 1 };
    expect(said([filled('a', null), cells(100)], 'a', thin)).toBe('“Pixelate” makes what you painted here too faint to see');
    expect(said([filled('a', null), cells(100)], 'a', BROAD)).toBeNull();
    expect(said([filled('a', null), cells(3)], 'a', thin)).toBeNull();
  });

  it('shows where the filter doesn’t work, or not fully, or only lies over it', () => {
    const at = (rest: Partial<Omit<AdjustmentLayer, 'kind'>>) => said([filled('a', null), blur(100, rest)], 'a', DOT);
    const mask = (box: PixelRect) => ({ mask: { ...newLayerMask(W, H, null, false), mask: Mask.rect(W, H, box) } });
    expect(at({})).toBe(FAINT);
    expect([at({ visible: false }), at({ opacity: 0.9 }), at({ blendMode: 'screen' }), at(mask({ x: 0, y: 0, w: 435, h: H }))]).toEqual([null, null, null, null]);
    expect(at(mask({ x: 0, y: 0, w: 500, h: H }))).toBe(FAINT);
    expect(said([filled('a', null), makeAdjustment('f', { type: 'sharpen', settings: { amount: 100, radius: 5 } }, { clipped: true })], 'a', DOT)).toBeNull();
  });

  it('is what the last thing on its way outwards that lets none through is said to do', () => {
    const none = { mask: { ...newLayerMask(W, H, null, true) } };
    expect(said([filled('a', null, none), blur(100)], 'a', DOT)).toBe('The mask hides what you painted here');
    expect(said([filled('a', null, { parent: 'g' }), makeGroup('g', { ...none, name: 'g' }), blur(100)], 'a', DOT)).toBe('The mask of "g" hides what you painted here');
    expect(said([filled('a', null, { parent: 'g' }), makeGroup('g', { name: 'g' }), blur(100)], 'a', DOT)).toBe(FAINT);
    expect(said([filled('a', null, { parent: 'g' }), makeGroup('g', { name: 'g' }), blur(100, { clipped: false })], 'a', DOT)).toBe(FAINT);
    // What is for its base alone has nothing to do with it.
    expect(said([filled('a', '#000000'), blur(100), filled('b', null, { clipped: true })], 'b', DOT)).toBeNull();
    expect(said([filled('a', null), blur(2), filled('b', null, { clipped: true }), blur(100, { id: 'f2' })], 'b', DOT)).toBe(FAINT);
  });
});
