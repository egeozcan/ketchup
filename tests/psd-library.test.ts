import { writePsdUint8Array, type Layer, type PixelData, type Psd, type WriteOptions } from 'ag-psd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readPsd } from '../src/engine/psd/index.ts';
import { isPixelLayer, type AdjustmentLayer, type GroupLayer, type Layer as OurLayer } from '../src/types.ts';
import { installStreams } from './helpers.ts';
import { installPixelCanvas } from './pixel-canvas.ts';
import { opened } from './psd-opened.ts';

// PSDs written by the library that most web pages write theirs with, `ag-psd`,
// so that what is understood of the format here isn't only our own reading of it.

beforeEach(() => {
  installStreams();
  installPixelCanvas();
});
afterEach(() => vi.unstubAllGlobals());

const W = 24, H = 16;

function image(width: number, height: number, at: (x: number, y: number) => number[]): PixelData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set(at(i % width, Math.floor(i / width)), i * 4);
  return { width, height, data };
}
/** Pixels that differ from each other everywhere, some see-through. */
const varied = (x: number, y: number) => [x * 9, y * 14, (x * y) % 200, 55 + (x * 31 + y * 57) % 200];
const plain = (name: string, colour: number[], more: Partial<Layer> = {}): Layer => ({ name, left: 0, top: 0, imageData: image(W, H, () => colour), ...more });
const fileOf = (children: Layer[], options: WriteOptions = {}, more: Partial<Psd> = {}) =>
  new Blob([writePsdUint8Array({ width: W, height: H, imageData: image(W, H, () => [255, 255, 255, 255]), children, ...more }, { noBackground: true, ...options }) as BlobPart]);

describe('a PSD that ag-psd wrote', () => {
  it.each([['packed', {}], ['zipped', { compress: true }], ['large', { psb: true }], ['large and zipped', { psb: true, compress: true }]] as [string, WriteOptions][])('has its pixels, %s', async (_, options) => {
    const file = await opened(fileOf([plain('Paper', [240, 230, 220, 255]), { name: 'Bild «ö» 絵', left: 5, top: 3, imageData: image(12, 9, varied) }], options));
    expect(file.stack).toBe('Paper Bild «ö» 絵');
    expect(file.pixel('Paper', 20, 15)).toEqual([240, 230, 220, 255]);
    const pixels = file.pixels('Bild «ö» 絵');
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const isIn = x >= 5 && x < 17 && y >= 3 && y < 12;
      expect([...pixels.slice((y * W + x) * 4, (y * W + x) * 4 + 4)]).toEqual(isIn ? varied(x - 5, y - 3) : [0, 0, 0, 0]);
    }
    expect([file.looks, file.becomes, file.also]).toEqual([[], [], []]);
  });

  it('has its layers where they stand, with what they are set to', async () => {
    const file = await opened(fileOf([
      plain('Paper', [255, 255, 255, 255], { transparencyProtected: true }), { name: 'Group', opened: false, opacity: 0.6, blendMode: 'multiply', children: [
        plain('Base', [200, 0, 0, 255], { hidden: true }), plain('Clip', [0, 0, 200, 128], { clipping: true, blendMode: 'overlay' }), { name: 'Through', opened: true, blendMode: 'pass through', children: [plain('Deep', [1, 2, 3, 250], { opacity: 0.5 })] },
      ] }, plain('Half', [9, 9, 9, 200], { fillOpacity: 0.5 }),
    ]));
    expect(file.stack).toBe('Paper Group[Base+Clip Through[Deep]] Half');
    const set = (layer: OurLayer) => ({ visible: layer.visible, opacity: Math.round(layer.opacity * 100) / 100, blendMode: layer.blendMode, clipped: !!layer.clipped, alphaLocked: isPixelLayer(layer) && layer.alphaLocked }), usual = { visible: true, opacity: 1, blendMode: 'normal', clipped: false, alphaLocked: false };
    expect(Object.fromEntries(file.layers.map(layer => [layer.name, set(layer)]))).toEqual({
      Paper: { ...usual, alphaLocked: true }, Group: { ...usual, opacity: 0.6, blendMode: 'multiply' }, Base: { ...usual, visible: false },
      Clip: { ...usual, clipped: true, blendMode: 'overlay' }, Through: { ...usual, blendMode: 'pass-through' }, Deep: { ...usual, opacity: 0.5 }, Half: { ...usual, opacity: 0.5 },
    });
    expect(['Group', 'Through'].map(name => !!(file.layer(name) as GroupLayer).closed)).toEqual([true, false]);
  });

  it('has its masks, of pixels and of outlines', async () => {
    const corner = (x: number, y: number) => ({ linked: true, points: [x, y, x, y, x, y] });
    const file = await opened(fileOf([
      plain('Masked', [200, 0, 0, 255], { mask: { left: 4, top: 2, defaultColor: 255, imageData: image(6, 5, x => [x * 40, x * 40, x * 40, 255]) } }),
      plain('Off', [200, 0, 0, 255], { mask: { left: 0, top: 0, defaultColor: 0, disabled: true, imageData: image(5, 5, () => [255, 255, 255, 255]) } }),
      plain('Cut', [200, 0, 0, 255], { vectorMask: { paths: [{ open: false, operation: 'combine', fillRule: 'non-zero', knots: [corner(6, 4), corner(18, 4), corner(18, 12), corner(6, 12)] }] } }),
    ]));
    expect([file.mask('Masked').at(4, 2), file.mask('Masked').at(6, 3), file.mask('Masked').at(0, 0)]).toEqual([0, 80, 255]);
    expect(file.layerMask('Masked')).toMatchObject({ enabled: true, outside: 255 });
    expect(file.layerMask('Off')).toMatchObject({ enabled: false, outside: 0 });
    expect([file.mask('Off').at(3, 3), file.mask('Off').at(9, 9)]).toEqual([255, 0]);
    expect([file.mask('Cut').at(5, 8), file.mask('Cut').at(6, 4), file.mask('Cut').at(17, 11), file.mask('Cut').at(18, 11)]).toEqual([0, 255, 255, 0]);
    expect(file.becomes).toEqual(['The vector mask of “Cut” becomes pixels']);
  });

  it('has its adjustments, by the numbers in them', async () => {
    const levels = { shadowInput: 12, highlightInput: 230, shadowOutput: 5, highlightOutput: 250, midtoneInput: 1.2 }, none = { shadowInput: 0, highlightInput: 255, shadowOutput: 0, highlightOutput: 255, midtoneInput: 1 };
    const range = (a: number, b: number, c: number, d: number) => ({ a, b, c, d, hue: 0, saturation: 0, lightness: 0 });
    const file = await opened(fileOf([
      plain('Paper', [120, 90, 60, 255]),
      { name: 'Levels', adjustment: { type: 'levels', channels: [levels, none, none, none] } },
      { name: 'Curves', adjustment: { type: 'curves', channels: [[{ input: 0, output: 10 }, { input: 128, output: 150 }, { input: 255, output: 240 }]] } },
      { name: 'Hue', adjustment: { type: 'hue/saturation', master: { hue: -40, saturation: 25, lightness: 10 }, reds: range(315, 345, 15, 45), yellows: range(15, 45, 75, 105), greens: range(75, 105, 135, 165), cyans: range(135, 165, 195, 225), blues: range(195, 225, 255, 285), magentas: range(255, 285, 315, 345) } },
      { name: 'Invert', adjustment: { type: 'invert' } }, { name: 'Threshold', adjustment: { type: 'threshold', level: 100 } }, { name: 'Posterise', adjustment: { type: 'posterize', levels: 6 } },
      { name: 'Map', adjustment: {
        type: 'gradient map', name: 'Two', gradientType: 'solid', reverse: true, smoothness: 0, colorStops: [{ color: { r: 255, g: 0, b: 10 }, location: 0.25, midpoint: 0.5 }, { color: { r: 0, g: 90, b: 255 }, location: 1, midpoint: 0.5 }],
        opacityStops: [{ opacity: 1, location: 0, midpoint: 0.5 }, { opacity: 1, location: 1, midpoint: 0.5 }],
      } },
      { name: 'Vibrance', adjustment: { type: 'vibrance', vibrance: 20, saturation: 5 } },
    ]));
    const kept = (name: string) => (file.layer(name) as AdjustmentLayer).adjustment, straight = [[0, 0], [255, 255]], still = { black: 0, white: 255, gamma: 1, outBlack: 0, outWhite: 255 };
    expect(kept('Levels')).toEqual({ type: 'levels', settings: { rgb: { black: 12, white: 230, gamma: 1.2, outBlack: 5, outWhite: 250 }, red: still, green: still, blue: still } });
    expect(kept('Curves')).toEqual({ type: 'curves', settings: { rgb: [[0, 10], [128, 150], [255, 240]], red: straight, green: straight, blue: straight } });
    expect(kept('Hue')).toMatchObject({ type: 'hue-saturation', settings: { hue: -40, saturation: 25, lightness: 10, colorize: false, lightnessFirst: true } });
    expect(kept('Invert')).toEqual({ type: 'invert', settings: {} });
    expect(kept('Threshold')).toEqual({ type: 'threshold', settings: { level: 100 } });
    expect(kept('Posterise')).toEqual({ type: 'posterize', settings: { levels: 6 } });
    expect(kept('Map')).toEqual({ type: 'gradient-map', settings: { reverse: true, stops: [{ at: 0.25, colour: '#ff000a', alpha: 1 }, { at: 1, colour: '#005aff', alpha: 1 }] } });
    expect(kept('Vibrance')).toMatchObject({ type: 'psd:vibA' });
    expect(file.looks).toEqual(['“Vibrance” changes nothing: Ketchup has no “Vibrance”']);
  });

  it('says what it can\'t keep: fills, texts and effects', async () => {
    const file = await opened(fileOf([
      plain('Paper', [255, 255, 255, 255]), { name: 'Fill', vectorFill: { type: 'color', color: { r: 10, g: 200, b: 30 } } },
      plain('Text', [0, 0, 0, 128], { text: { text: 'Hello' } }), plain('Shadow', [5, 5, 5, 200], { effects: { dropShadow: [{ enabled: true, size: { units: 'Pixels', value: 3 }, color: { r: 0, g: 0, b: 0 }, opacity: 0.5 }] } }),
      plain('None', [5, 5, 5, 200], { effects: { disabled: true, dropShadow: [{ enabled: true, size: { units: 'Pixels', value: 3 } }] } }),
    ]));
    expect(file.pixel('Fill', 23, 15)).toEqual([10, 200, 30, 255]);
    expect(file.looks).toEqual(['Drop shadow on “Shadow” is missing']);
    expect(file.becomes).toEqual(['The text “Text” becomes pixels: you can paint on it but not edit the words', 'The fill layer “Fill” becomes pixels']);
  });

  it('opens as its picture too', async () => {
    const plan = await readPsd(fileOf([plain('A', [1, 2, 3, 255])], {}, { imageData: image(W, H, (x, y) => [x * 9, y * 14, 7, 255]) })), { contents } = await plan.flat();
    expect(contents.state.layers).toHaveLength(1);
    expect(plan.hasPicture).toBe(true);
    const small = (await plan.saved())!;
    expect([small.width, small.height, ...small.data.slice((3 * W + 5) * 4, (3 * W + 5) * 4 + 4)]).toEqual([W, H, 45, 42, 7, 255]);
  });
});
