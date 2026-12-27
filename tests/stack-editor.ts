import { isPixelLayer, type Layer } from '../src/types.ts';
import { hashImageData } from '../src/utils/image-diff.ts';
import { covers, type openEditor } from './editor.ts';
import { makeAdjustment, makeLayer } from './helpers.ts';
import { H, selectionEditor, W, type SelectionEditor } from './selection-editor.ts';
import { stackOf, textOf } from './stack-text.ts';

// The real app and canvas with a stack of layers that `stackOf` reads from a
// line of text, on contexts that keep their pixels.

type Editor = Pick<ReturnType<typeof openEditor>, 'app' | 'canvas'>;

const COLOURS = [[200, 40, 20, 255], [20, 60, 220, 160], [40, 180, 90, 255], [230, 200, 120, 200], [120, 20, 160, 255]];

/** A layer with a rectangle of a colour and at a place of its own (the `i`-th). */
export function painted(id: string, i: number) {
  const layer = makeLayer(W, H, { id, name: id }), image = new ImageData(50, 40), colour = COLOURS[i % COLOURS.length];
  for (let p = 0; p < image.data.length; p++) image.data[p] = colour[p % 4];
  layer.canvas.getContext('2d')!.putImageData(image, 5 + (i * 17) % 60, 5 + (i * 11) % 40);
  return layer;
}

/** What a text calls `adj…` is an adjustment nobody knows, `noise…`, `blur…` and `cells…` are filters, and all else is a layer with something on it. */
const named = (id: string, i: () => number): Layer => (
  id.startsWith('adj') ? makeAdjustment(id, { type: 'negative', settings: {} }) : id.startsWith('noise') ? makeAdjustment(id, { type: 'noise', settings: { amount: 60, colour: true } })
    : id.startsWith('blur') ? makeAdjustment(id, { type: 'blur', settings: { radius: 4, keepOutline: false } }) : id.startsWith('cells') ? makeAdjustment(id, { type: 'pixelate', settings: { size: 6, keepOutline: true } })
      : painted(id, i()));

/** The editor, stored and shown at 100%, with this stack, some of it with other settings; `active` is active, else the first. */
export async function stackEditor(
  text: string,
  { active, change = {}, ...options }: { active?: string; change?: Record<string, Partial<Layer>> } & Parameters<typeof selectionEditor>[0] = {},
) {
  const s = await selectionEditor({ live: true, ...options });
  let n = 0;
  const layers = stackOf(text, id => named(id, () => n++))
    .map(layer => ({ ...layer, ...change[layer.id] }) as Layer);
  s.app._state = { ...s.app._state, layers, activeLayerId: active ?? layers[0].id };
  s.canvas.composite();
  // What a new array of layers is to a save, which goes by what was painted.
  s.app._markDirty();
  return { ...s, ctx: () => s.app._buildContextValue(), text: () => stackText(s) };
}

export type StackEditor = Awaited<ReturnType<typeof stackEditor>>;

/** How the layers stand, and which is active. */
export const stackText = ({ app }: Editor) => `${textOf(app._state.layers)} (${app._state.activeLayerId})`;
/** The same by name, where ids are made up on the way. */
export const stackNames = ({ app }: Editor) => (
  `${textOf(app._state.layers, 'name')} (${app._state.layers.find((l: Layer) => l.id === app._state.activeLayerId)?.name})`);

/** All there is to a drawing, to compare. */
export function drawing({ app, canvas }: Editor) {
  const { layers, activeLayerId, documentWidth, documentHeight } = app._state;
  return {
    size: [documentWidth, documentHeight], activeLayerId, selected: covers(canvas.selection),
    layers: layers.map((layer: Layer) => {
      const { mask, ...rest } = layer, covered = mask && { ...mask, mask: covers(mask.mask) };
      if (!isPixelLayer(layer)) return { ...rest, mask: covered };
      const { canvas: pixels, ...meta } = layer;
      return {
        ...meta, mask: covered, size: [pixels.width, pixels.height],
        pixels: hashImageData(pixels.getContext('2d')!.getImageData(0, 0, pixels.width, pixels.height)),
      };
    }),
  };
}

/** The picture as it is made anew. */
export const picture = ({ canvas }: Editor) => {
  const flat = canvas.renderFlattened(null);
  return flat.getContext('2d')!.getImageData(0, 0, flat.width, flat.height).data.slice();
};
/** The most that two pictures are apart in a value. */
export const apart = (a: Uint8ClampedArray, b: Uint8ClampedArray) => (
  a.length === b.length ? a.reduce((most, v, i) => Math.max(most, Math.abs(v - b[i])), 0) : 255);

export { H, W, type SelectionEditor };
