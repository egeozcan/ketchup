// The loupe that shows the pixels of the drawing round the one whose colour
// is picked, and that colour.

import type { Point } from '../types.js';
import { isSquare, isUpright, viewLinear, type View } from '../utils/view.js';

/** The part of the document round a pixel that it shows. */
const PIXELS = 11;
/** So many it takes to fill its square at any angle. */
const PIXELS_TURNED = 17;

/** So many pixels a side it needs of what colours are picked from, the one picked in the middle. */
export const loupePixels = (view: View): number => (isSquare(view) ? PIXELS : PIXELS_TURNED);

/** The side of the square with the pixels, in CSS pixels; below it are the colour and its name. */
export const LOUPE_SIZE = 88;
const SWATCH = 24;
export const LOUPE_HEIGHT = LOUPE_SIZE + SWATCH + 4;
/** How far it keeps from the pointer. */
const OFFSET = 20;

/** Where it goes for a pointer at `at` in a view of this width: above it, to its right, or where there is no room below it and to its left. */
export function loupeBeside(at: Point, viewWidth: number): Point {
  let x = at.x + OFFSET, y = at.y - OFFSET - LOUPE_HEIGHT;
  if (x + LOUPE_SIZE > viewWidth) x = x - LOUPE_SIZE - 2 * OFFSET;
  if (y < 0) y = y + LOUPE_HEIGHT + 2 * OFFSET;
  return { x, y };
}

/**
 * Draws it at `at`, in CSS pixels, for the document pixel `pixel`: `source`
 * is what colours are picked from, whose own corner is `left`, `top` from the
 * document's, and `colour` what is picked there, if anything.
 */
export function drawLoupe(
  ctx: CanvasRenderingContext2D, at: Point, pixel: Point, view: View,
  { canvas, left, top }: { canvas: HTMLCanvasElement; left: number; top: number }, colour: string | null,
) {
  // They lie as they do in the view: the middle one in the middle, and at an
  // angle more of them, for the corners.
  const cellSize = LOUPE_SIZE / PIXELS, cells = loupePixels(view), half = (cells - 1) / 2;
  const gridSize = cells * cellSize, gridX = at.x + (LOUPE_SIZE - gridSize) / 2, gridY = at.y + (LOUPE_SIZE - gridSize) / 2;
  ctx.save();
  if (!isUpright(view)) {
    ctx.beginPath();
    ctx.rect(at.x, at.y, LOUPE_SIZE, LOUPE_SIZE);
    ctx.clip();
    const { a, b, c, d } = viewLinear(view), middle = { x: at.x + LOUPE_SIZE / 2, y: at.y + LOUPE_SIZE / 2 };
    ctx.transform(a, b, c, d, middle.x - a * middle.x - c * middle.y, middle.y - b * middle.x - d * middle.y);
  }
  // What is see-through is so on a ground of its own, not on the page behind.
  ctx.fillStyle = '#fff';
  ctx.fillRect(gridX, gridY, gridSize, gridSize);
  ctx.fillStyle = '#ddd';
  ctx.beginPath();
  for (let i = 0; i < 4 * cells * cells; i++) {
    const x = i % (2 * cells), y = Math.floor(i / (2 * cells));
    if ((x + y) % 2) ctx.rect(gridX + x * cellSize / 2, gridY + y * cellSize / 2, cellSize / 2, cellSize / 2);
  }
  ctx.fill();
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(canvas, pixel.x + left - half, pixel.y + top - half, cells, cells, gridX, gridY, gridSize, gridSize);
  ctx.restore();

  // Grid lines
  ctx.strokeStyle = 'rgba(255,255,255,0.3)';
  ctx.lineWidth = 0.5;
  for (let i = 0; i <= cells; i++) {
    const x = gridX + i * cellSize;
    const y = gridY + i * cellSize;
    ctx.beginPath();
    ctx.moveTo(x, gridY);
    ctx.lineTo(x, gridY + gridSize);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(gridX, y);
    ctx.lineTo(gridX + gridSize, y);
    ctx.stroke();
  }

  // The pixel in the middle, on any ground
  for (const [strokeStyle, lineWidth] of [['rgba(0,0,0,0.6)', 3.5], ['#fff', 1.5]] as const) {
    Object.assign(ctx, { strokeStyle, lineWidth });
    ctx.strokeRect(gridX + half * cellSize, gridY + half * cellSize, cellSize, cellSize);
  }
  ctx.restore();

  // Border
  ctx.strokeStyle = '#555';
  ctx.lineWidth = 1;
  ctx.strokeRect(at.x - 0.5, at.y - 0.5, LOUPE_SIZE + 1, LOUPE_HEIGHT + 1);

  // The colour and its digits, on a dark strip: white on white paper, or a mask, they couldn't be read.
  ctx.fillStyle = '#333';
  ctx.fillRect(at.x, at.y + LOUPE_SIZE, LOUPE_SIZE, SWATCH + 4);
  if (colour) {
    ctx.fillStyle = colour;
    ctx.fillRect(at.x, at.y + LOUPE_SIZE + 2, SWATCH, SWATCH);
  }
  ctx.fillStyle = '#fff';
  ctx.font = '11px monospace';
  ctx.fillText(colour ? colour.toUpperCase() : 'No colour', at.x + (colour ? SWATCH + 6 : 14), at.y + LOUPE_SIZE + 16);
}
