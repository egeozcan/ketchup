// src/utils/content-box.ts
//
// Where a layer has anything at all. To read each of a group's layers whole
// for that would take 64 MB for every 4096², and longer than this.

import { detectContentBounds } from '../transform/transform-math.js';
import { allocateLayerCanvas } from './document-transform.js';
import type { PixelRect } from './image-diff.js';

/** A layer of up to so many pixels is read whole. */
const SMALL = 1024 * 1024;
/** Halvings before the box is looked for, and the side of what a pixel stands for after them. */
const HALVINGS = 3;
const BLOCK = 1 << HALVINGS;

/** What was found last on each canvas, and what it held then. */
const found = new WeakMap<HTMLCanvasElement, { holds: string; box: PixelRect | null }>();

/**
 * The smallest box with every pixel of a layer's canvas in it that isn't
 * wholly transparent, exactly, since what it missed would stay behind when
 * the layer is transformed; null if there is none. Kept for as long as the
 * canvas `holds` the same: that names the layer with its revision, since a
 * canvas may become another layer's (`shiftLayers`). Throws a RangeError if
 * there is no memory for it.
 */
export function contentBox(canvas: HTMLCanvasElement, holds: string): PixelRect | null {
  const known = found.get(canvas);
  if (known?.holds === holds) return known.box;
  const box = findBox(canvas);
  found.set(canvas, { holds, box });
  return box;
}

/** Whether that is known already, and so takes no time. */
export const knowsContentBox = (canvas: HTMLCanvasElement, holds: string): boolean => found.get(canvas)?.holds === holds;

function findBox(canvas: HTMLCanvasElement): PixelRect | null {
  const { width, height } = canvas, ctx = canvas.getContext('2d')!;
  if (width * height <= SMALL) return detectContentBounds(ctx.getImageData(0, 0, width, height));
  const rough = roughBox(canvas);
  if (!rough) return null;
  // Each side of the rough box has something in it, so the exact one is in the blocks along it.
  const read = (x: number, y: number, w: number, h: number) => (
    detectContentBounds(ctx.getImageData(x, y, Math.min(w, width - x), Math.min(h, height - y)))!);
  const left = rough.x * BLOCK, top = rough.y * BLOCK, w = rough.w * BLOCK, h = rough.h * BLOCK;
  const lastColumn = left + w - BLOCK, lastRow = top + h - BLOCK;
  const x = left + read(left, top, BLOCK, h).x, y = top + read(left, top, w, BLOCK).y;
  const right = read(lastColumn, top, BLOCK, h), bottom = read(left, lastRow, w, BLOCK);
  return { x, y, w: lastColumn + right.x + right.w - x, h: lastRow + bottom.y + bottom.h - y };
}

/**
 * The box in blocks of eight pixels a side. Each halving lays the four pixels
 * that become one over each other, unblended, so however faint a single one
 * of them is, something of it is there; averaged, it could round to nothing.
 */
function roughBox(canvas: HTMLCanvasElement): PixelRect | null {
  let from = canvas;
  try {
    for (let i = 0; i < HALVINGS; i++) {
      const { width, height } = from, half = allocateLayerCanvas(Math.ceil(width / 2), Math.ceil(height / 2)), ctx = half.getContext('2d')!;
      ctx.imageSmoothingEnabled = false;
      for (const x of [-0.25, 0.25]) for (const y of [-0.25, 0.25]) ctx.drawImage(from, x, y, width / 2, height / 2);
      if (from !== canvas) from.width = from.height = 0;
      from = half;
    }
    return detectContentBounds(from.getContext('2d')!.getImageData(0, 0, from.width, from.height));
  } finally {
    if (from !== canvas) from.width = from.height = 0;
  }
}
