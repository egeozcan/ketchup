// How large a PSD can be opened on this device.

import { MAX_DOCUMENT_PIXELS, MAX_DOCUMENT_SIDE } from '../../utils/document-transform.js';
import { openingBudget } from '../../utils/history-size.js';
import type { Slices } from '../../utils/slices.js';
import { MASK_TILE, MASK_TILE_BYTES } from '../mask.js';
import type { ListedLayer } from './make.js';
import { tilesOf } from './masks.js';
import { Page } from './page.js';
import type { PsdHeader } from './read.js';

/** What the layers of any project may take, however much of that is this device's share. */
const MOST_BYTES = MAX_DOCUMENT_PIXELS * 4;

/** Each stands for a page of 1/n. */
export interface Scales {
  /** With its layers, as what it takes is known before anything is made. */
  layered: number;
  /** The same if it might take as much as any project. */
  least: number;
  /** As one picture. */
  flat: number;
  /** The same if it might take as much as any project, which a page may. */
  leastFlat: number;
}

/** How many bytes the masks may take on a page beside so many canvases, less than 0 if those alone take too much. `isTried`: it may be all that any project may. */
export function roomForMasks(canvases: number, { width, height }: Page, isTried: boolean): number {
  const room = isTried ? MOST_BYTES : openingBudget(width, height), left = room - canvases * width * height * 4;
  // On a page of one tile a mask takes no less however small that is made.
  return left >= 0 && Math.max(width, height) <= MASK_TILE ? Infinity : left;
}

export const canvasesOf = (list: readonly ListedLayer[]): number => list.filter(({ layer }) => layer.kind === 'pixels').length;

/** The least for which a page is no larger than one can be. */
export const leastForSides = ({ width, height }: PsdHeader): number => Math.ceil(Math.max(width, height) / MAX_DOCUMENT_SIDE);

export async function scalesFor(list: readonly ListedLayer[], header: PsdHeader, slices: Slices): Promise<Scales> {
  const canvases = canvasesOf(list), from = leastForSides(header);
  const leastFrom = async (scale: number, isEnough: (page: Page) => boolean | Promise<boolean>) => {
    while (!await isEnough(new Page(header.width, header.height, scale))) scale++;
    return scale;
  };
  const least = await leastFrom(from, page => roomForMasks(canvases, page, true) >= 0);
  const layered = await leastFrom(least, async page => {
    let room = roomForMasks(canvases, page, false);
    for (const { layer: { mask } } of list) {
      if (room < 0 || room === Infinity) break;
      if (mask) room -= await tilesOf(mask, page, slices) * MASK_TILE_BYTES;
      await slices.pause();
    }
    return room >= 0;
  });
  return { layered, least, flat: await leastFrom(from, page => roomForMasks(1, page, false) >= 0), leastFlat: from };
}
