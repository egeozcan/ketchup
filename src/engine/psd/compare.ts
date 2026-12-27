// What the layers of a PSD make, by a few hundred of the page's pixels along
// each side, and whether that is what the file's own picture shows.

import type { Layer } from '../../types.js';
import type { Slices } from '../../utils/slices.js';
import { descendants, layersBelow, stackTree } from '../layer-tree.js';
import { MASK_TILE } from '../mask.js';
import { placed } from '../stack-draft.js';
import { giveSurface, maskCoverage, renderStack, takeSurface, tilesOf, type StackSource } from '../stack-renderer.js';

/** Layers of a small size, without a canvas: `images` has the pixels of each, by its id, that has any. */
export interface SmallLayers {
  layers: readonly Layer[];
  images: ReadonlyMap<string, ImageData>;
  width: number;
  height: number;
}

/**
 * Only what is drawn at the moment is on canvases, those that all pictures are
 * made with: a drawing that is open meanwhile may leave a page no room for one
 * more of each layer (384 MB for all of them on an iPad).
 */
const sourceOf = ({ images, width, height }: SmallLayers): StackSource => ({
  // (They are single pixels of the page's, not averages, so nothing on them is weaker.)
  width, height, page: { width, height }, scale: 1,
  pixels({ id, canvas }, rect) {
    const image = images.get(id), { x, y, w, h } = rect;
    if (!image) return { image: canvas, x, y };
    const part = takeSurface(rect);
    part.ctx.putImageData(image, -x, -y, x, y, w, h);
    return { image: part.canvas, x, y, done: () => giveSurface(part) };
  },
  coverage: ({ mask }, rect) => (mask?.enabled ? maskCoverage(mask.mask, rect) : 255),
});

/** How many rows of it are drawn at a time. */
const ROWS_AT_ONCE = 16;

/** What a stack of them looks like, on nothing. A RangeError without room for a handful of scratch canvases. */
export async function pictureOf(small: SmallLayers, slices: Slices, layers = small.layers): Promise<ImageData> {
  const { width, height } = small, picture = new ImageData(width, height), items = stackTree(layers), source = sourceOf(small);
  for (const rect of tilesOf({ x: 0, y: 0, w: width, h: height }, MASK_TILE, ROWS_AT_ONCE)) {
    const { x, y, w, h } = rect, made = takeSurface(rect, 'read');
    made.ctx.save();
    made.ctx.translate(-x, -y);
    renderStack(made.ctx, items, rect, source);
    made.ctx.restore();
    const { data } = made.ctx.getImageData(0, 0, w, h);
    giveSurface(made);
    for (let row = 0; row < h; row++) picture.data.set(data.subarray(row * w * 4, (row + 1) * w * 4), ((y + row) * width + x) * 4);
    await slices.pause();
  }
  return picture;
}

export function onWhite({ data, width, height }: ImageData): ImageData {
  const flat = new ImageData(width, height);
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    for (let c = 0; c < 3; c++) flat.data[i + c] = data[i + c] * a / 255 + 255 - a;
    flat.data[i + 3] = 255;
  }
  return flat;
}

/** Up to so many levels of 255 pictures may differ on average and still be the same, and up to so many in all but one pixel of 200. */
const MEAN = 1.5, MOST = 12, MORE_THAN_MOST = 1 / 200;

export function isSamePicture({ data: a }: ImageData, { data: b }: ImageData): boolean {
  let sum = 0, over = 0;
  for (let i = 0; i < a.length; i += 4) {
    const off = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
    sum += off;
    if (off > MOST) over++;
  }
  const pixels = a.length / 4;
  return sum <= pixels * MEAN && over <= pixels * MORE_THAN_MOST;
}

/** Whether a layer paints where nothing is below it. */
export async function paintsOnNothing(small: SmallLayers, id: string, slices: Slices): Promise<boolean> {
  const { layers } = small, layer = layers.find(layer => layer.id === id)!;
  const itself = await pictureOf(small, slices, [...descendants(layers, id), placed(layer, undefined, false)]);
  const below = await pictureOf(small, slices, layersBelow(layers, id));
  for (let i = 3; i < itself.data.length; i += 4) if (itself.data[i] > 5 && below.data[i] < 250) return true;
  return false;
}
