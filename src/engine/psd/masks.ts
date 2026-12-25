// The masks of a layer in a PSD, of which it may have one of pixels and an
// outline, each with a density and a feather of its own, made into one.

import type { LayerMask } from '../../types.js';
import type { Slices } from '../../utils/slices.js';
import { Mask, MASK_TILE, MASK_TILE_BYTES, greyMask, normaliseTile, tilesAlong, type MaskTile } from '../mask.js';
import { areaInside, multiply, soften, softenKernel } from '../mask-ops.js';
import { FileBytes, openChannel } from './channels.js';
import type { Plane } from './colour.js';
import { PSD_LIMITS } from './limits.js';
import type { NoteKind } from './notes.js';
import { drawOutline, flattened, isWholeBeyond, isWholePage, type Outline } from './outline.js';
import { readRows, type Grid, type Page } from './page.js';
import { NO_LOOK, type MaskLook, type MaskPart, type PsdChannel, type PsdRecord, type PsdRect, type PsdStructure } from './read.js';

/** An outline that can be drawn, or that there is one which can't: it is damaged or beyond the limits. */
export type GivenOutline = Outline | 'undrawable';

/** What the mask of a layer is made of. */
export interface MaskParts {
  pixels: { channel: PsdChannel; part: MaskPart; look: MaskLook } | null;
  outline: { outline: Outline; look: MaskLook } | null;
  /** Shows nothing outside of this, as an artboard does. */
  frame: PsdRect | null;
  enabled: boolean;
  linked: boolean;
}

/** Bits of a mask's flags. */
export const UNLINKED = 1, OFF = 2;
const OF_OUTLINE = 8;

/** Whether something is set for a mask's edge. */
export const isSoft = ({ density, feather }: MaskLook) => density < 255 || feather > 0;
/** Nothing is in its rectangle, and nothing hidden around it. */
const hasNothing = ({ rect: { left, right }, around }: MaskPart) => around === 255 && right <= left;

/**
 * Which masks a layer has, if any. `outline` is its own, null without one or
 * where it isn't a mask but the edge of a shape (`isEdge`).
 */
export function maskPartsOf(
  { channels, mask }: PsdRecord, outline: GivenOutline | null, isEdge: boolean, say: (kind: NoteKind, detail?: string) => void,
): MaskParts | null {
  const channel = (id: number) => channels.find(channel => channel.id === id), shown = channel(-2), own = channel(-3);
  let pixels: MaskParts['pixels'] = null, vector: MaskParts['outline'] = null;
  if (mask?.own && own) pixels = { channel: own, part: mask.own, look: mask.user };
  // What Photoshop made of all there are, but without density and feather, serves only where the outline doesn't.
  else if (mask && shown && !(outline && mask.shown.flags & OF_OUTLINE)) pixels = { channel: shown, part: mask.shown, look: mask.user };
  if (!isEdge && outline === 'undrawable') {
    if (mask && shown && mask.shown.flags & OF_OUTLINE) {
      if (isSoft(mask.vector) || (pixels && isSoft(mask.user))) say('maskLook');
      pixels = { channel: shown, part: { ...mask.shown, flags: mask.shown.flags & ~OFF }, look: NO_LOOK };
    } else {
      say('outline');
    }
  } else if (!isEdge && outline && outline !== 'undrawable') {
    if (outline.isOff) say('maskOff');
    else if (!isWholePage(outline)) vector = { outline, look: mask?.vector ?? NO_LOOK };
  }
  if (pixels && vector) {
    if (pixels.part.flags & OFF) say('maskOff');
    if (pixels.part.flags & OFF || (hasNothing(pixels.part) && mask?.shown.flags && mask.shown.flags & OF_OUTLINE)) pixels = null;
  }
  if (!pixels && !vector) return null;
  if (vector) say('vectorMask');
  const looks = [pixels, vector].flatMap(part => part?.look ?? []), feather = Math.max(...looks.map(({ feather }) => feather));
  if (looks.some(isSoft)) say('worked');
  if (feather > PSD_LIMITS.maxFeather) say('feather', String(Math.round(feather)));
  return {
    pixels, outline: vector, frame: null, enabled: !pixels || (pixels.part.flags & OFF) === 0,
    linked: pixels ? (pixels.part.flags & UNLINKED) === 0 : vector!.outline.isLinked,
  };
}

/** Whether a mask is sure to hide nothing, without a look at its pixels. */
export const hidesNothing = (parts: MaskParts | null): boolean => (
  !parts || !parts.enabled || (!parts.outline && !parts.frame && (!parts.pixels || hasNothing(parts.pixels.part) || parts.pixels.look.density === 0)));

/** How far a feather reaches on a page, in its pixels. */
const featherOn = (page: Page, { feather }: MaskLook) => 2 * Math.min(feather, PSD_LIMITS.maxFeather) / page.scale;

/** At most so many tiles of a mask will have bytes of their own: known before anything is drawn. */
export async function tilesOf({ pixels, outline, frame }: MaskParts, page: Page, slices: Slices): Promise<number> {
  const cols = tilesAlong(page.width), rows = tilesAlong(page.height), found = new Set<number>();
  const looks = [pixels, outline].flatMap(part => part?.look ?? []);
  // What was nothing is something then, everywhere.
  if (looks.some(({ density }) => density < 255)) return cols * rows;
  const add = (tiles: Iterable<number>, look?: MaskLook) => {
    const feather = look ? featherOn(page, look) : 0, around = feather > 0 ? Math.ceil(softenKernel(feather).reach / MASK_TILE) : 0;
    for (const tile of tiles) {
      const col = tile % cols, row = Math.floor(tile / cols);
      for (let y = Math.max(0, row - around); y <= Math.min(rows - 1, row + around); y++) {
        for (let x = Math.max(0, col - around); x <= Math.min(cols - 1, col + around); x++) found.add(y * cols + x);
      }
    }
  };
  if (pixels) add(tilesUnder(pixels.part.rect, page), pixels.look);
  if (frame) add(tilesUnder(frame, page));
  if (outline) add((await slices.run(flattened(outline.outline, page.exact)))?.tiles ?? [], outline.look);
  return found.size;
}

/** The tiles of the mask of a page that a rectangle in the file is on. */
function* tilesUnder(rect: PsdRect, page: Page): Generator<number> {
  const box = page.boxOf(rect), cols = tilesAlong(page.width);
  if (!box) return;
  for (let y = Math.floor(box.y / MASK_TILE); y * MASK_TILE < box.y + box.h; y++) {
    for (let x = Math.floor(box.x / MASK_TILE); x * MASK_TILE < box.x + box.w; x++) yield y * cols + x;
  }
}

/** What a mask takes in memory, once it has been stored and read again. */
export const bytesOf = ({ tiles }: Mask): number => tiles.filter(tile => typeof tile !== 'number').length * MASK_TILE_BYTES;

/** What a layer's mask is, on its page and by the pixels of a grid, and whether all of it could be read. */
export interface MadeMask {
  mask: LayerMask;
  small: LayerMask;
  isWhole: boolean;
}

export async function makeMask(parts: MaskParts, page: Page, grid: Grid, { file, header }: PsdStructure, slices: Slices): Promise<MadeMask> {
  const { pixels, outline, frame, enabled, linked } = parts;
  let mask: Mask | null = null, small: Mask | null = null, beyond = 255, isWhole = true;
  const add = async (next: Mask, look: MaskLook, around: number, ofFile?: Mask) => {
    const made = await withFeather(next, look, page, slices), shown = withDensity(made, look);
    // One of pixels has fine edges, which are others where the page is smaller, so it is seen by those of the file as a layer is.
    const seen = ofFile && made === next ? withDensity(ofFile, look) : grid.mask(shown, page);
    [mask, small] = mask && small ? [multiply(mask, shown), multiply(small, seen)] : [shown, seen];
    beyond *= dense(around, look.density) / 255;
  };
  if (pixels) {
    const drawn = await drawPixels(pixels.channel, pixels.part, page, grid, { file, header }, slices);
    isWhole = drawn.isWhole;
    await add(drawn.mask, pixels.look, pixels.part.around, drawn.small);
  }
  if (outline) {
    const flat = await slices.run(flattened(outline.outline, page.exact));
    if (flat) await add(await slices.run(drawOutline(flat, page.width, page.height)), outline.look, isWholeBeyond(outline.outline) ? 255 : 0);
  }
  if (frame) {
    const [left, top, right, bottom] = [frame.left, frame.top, frame.right, frame.bottom].map(v => v / page.scale);
    const corners = [{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }];
    await add(await slices.run(areaInside(page.width, page.height, [corners], { rule: 'nonzero' })), NO_LOOK, 0);
  }
  const others = { outside: beyond >= 128 ? 255 : 0, enabled, linked } as const;
  return { mask: { mask: mask!, ...others }, small: { mask: small!, ...others }, isWhole };
}

const dense = (v: number, density: number) => Math.round(255 - (255 - v) * density / 255);

/** A mask with what is set for its edge: first the feather, then the density. */
export const withLook = async (mask: Mask, look: MaskLook, page: Page, slices: Slices): Promise<Mask> => withDensity(await withFeather(mask, look, page, slices), look);

async function withFeather(mask: Mask, look: MaskLook, page: Page, slices: Slices): Promise<Mask> {
  const feather = featherOn(page, look);
  // (From beyond the page nothing comes in.)
  return feather > 0 ? slices.run(soften(mask, feather, 'edge')) : mask;
}

function withDensity(mask: Mask, { density }: MaskLook): Mask {
  if (density === 255) return mask;
  const levels = Uint8Array.from({ length: 256 }, (_, v) => dense(v, density)), nothing = new Uint8Array(MASK_TILE_BYTES).fill(levels[0]);
  return Mask.tiles(mask.width, mask.height, mask.tiles.map(tile => (tile === 0 ? nothing : tile === 255 ? 255 : tile.map(v => levels[v]))));
}

/** The mask of a channel, which holds what is within its rectangle, on the page and by the pixels of the grid. */
async function drawPixels(
  channel: PsdChannel, { rect, around }: MaskPart, page: Page, grid: Grid, { file, header }: Pick<PsdStructure, 'file' | 'header'>, slices: Slices,
): Promise<{ mask: Mask; small: Mask; isWhole: boolean }> {
  const { width, height, scale } = page, cols = tilesAlong(width), level = around ? 255 : 0;
  const tiles: MaskTile[] = new Array(cols * tilesAlong(height)).fill(level), box = page.boxOf(rect), on = page.onPage(rect);
  const seen = new Uint8Array(grid.width * grid.height).fill(level);
  const result = (isWhole: boolean) => ({ mask: Mask.tiles(width, height, tiles), small: greyMask(seen, grid.width, grid.height), isWhole });
  if (!box || !on) return result(true);
  const across = rect.right - rect.left, bytes = new FileBytes(file, channel);
  const reader = await openChannel(bytes, channel, across, rect.bottom - rect.top, header, slices);
  if (!reader || reader === 'damaged') return result(false);
  // What the pixels of the file in each of the page's are more, or less, than what is around the rectangle, as some of them may be.
  const sums = new Float64Array(box.w), most = header.depth > 8 ? 65535 : 255, base = level ? most : 0;
  const finishRow = (y: number) => {
    const top = y - y % MASK_TILE, first = Math.floor(top / MASK_TILE) * cols, rows = page.rowsIn(y), isLast = y % MASK_TILE === MASK_TILE - 1 || y === box.y + box.h - 1;
    for (let col = Math.floor(box.x / MASK_TILE), x = box.x; x < box.x + box.w; col++) {
      let tile = tiles[first + col];
      if (typeof tile === 'number') tile = new Uint8Array(MASK_TILE_BYTES).fill(level);
      const end = Math.min(box.x + box.w, (col + 1) * MASK_TILE);
      for (let at = (y - top) * MASK_TILE + x - col * MASK_TILE; x < end; x++, at++) {
        tile[at] = level + sums[x - box.x] * 255 / (most * rows * page.columnsIn(x)) + 0.5;
      }
      // (As each is done rather than all at once, which takes a while.)
      tiles[first + col] = isLast ? normaliseTile(tile, Math.min(MASK_TILE, width - col * MASK_TILE), Math.min(MASK_TILE, height - top)) : tile;
    }
    sums.fill(0);
  };
  return result(await readRows([reader], rect, page, header, slices, (y, rows, [plane]) => {
    for (let row = 0; row < rows; row++) {
      grid.takeLevels(seen, y + row, rect.left, plane.subarray(row * across, (row + 1) * across), most);
      let cell = 0, left = scale - on.left % scale;
      for (let at = row * across + on.left - rect.left, end = at + on.right - on.left; at < end; at++) {
        sums[cell] += plane[at] - base;
        if (--left === 0) {
          left = scale;
          cell++;
        }
      }
      if ((y + row + 1) % scale === 0 || y + row + 1 === on.bottom) finishRow(Math.floor((y + row) / scale));
    }
  }));
}
