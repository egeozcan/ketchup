// What the layers of a PSD make, by a few hundred of the page's pixels along
// each side, and whether that is what the file's own picture shows.

import type { Layer } from '../../types.js';
import { freeCanvas, makeLayerCanvas } from '../../utils/canvas-helpers.js';
import type { Slices } from '../../utils/slices.js';
import { descendants, layersBelow, stackTree } from '../layer-tree.js';
import { placed } from '../stack-draft.js';
import { renderStack } from '../stack-renderer.js';
import { liveSource } from '../stack-source.js';

/** How many rows of it are drawn at a time. */
const ROWS_AT_ONCE = 16;

/** What a stack looks like whose layers are of this size, on nothing. */
export async function pictureOf(layers: readonly Layer[], width: number, height: number, slices: Slices): Promise<ImageData> {
  const canvas = makeLayerCanvas(width, height), ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const items = stackTree(layers), source = liveSource(width, height, null, layers);
  try {
    for (let y = 0; y < height; y += ROWS_AT_ONCE) {
      renderStack(ctx, items, { x: 0, y, w: width, h: Math.min(ROWS_AT_ONCE, height - y) }, source);
      await slices.pause();
    }
    return ctx.getImageData(0, 0, width, height);
  } finally {
    freeCanvas(canvas);
  }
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
export async function paintsOnNothing(layers: readonly Layer[], id: string, width: number, height: number, slices: Slices): Promise<boolean> {
  const layer = layers.find(layer => layer.id === id)!;
  const itself = await pictureOf([...descendants(layers, id), placed(layer, undefined, false)], width, height, slices);
  const below = await pictureOf(layersBelow(layers, id), width, height, slices);
  for (let i = 3; i < itself.data.length; i += 4) if (itself.data[i] > 5 && below.data[i] < 250) return true;
  return false;
}
