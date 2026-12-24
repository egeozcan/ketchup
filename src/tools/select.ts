import type { PixelRect } from '../utils/image-diff.js';
import type { Point } from '../types.js';

/**
 * The box being dragged out, along the inside of its edge and dashed as the
 * outline will be that takes its place. All in the view's CSS pixels.
 */
export function drawSelectionBox(ctx: CanvasRenderingContext2D, { x, y, w, h }: PixelRect) {
  ctx.save();
  ctx.lineWidth = 1;
  for (const [colour, offset] of [['#000', 0], ['#fff', 4]] as const) {
    ctx.strokeStyle = colour;
    ctx.setLineDash([4, 4]);
    ctx.lineDashOffset = offset;
    ctx.strokeRect(Math.round(x) + 0.5, Math.round(y) + 0.5, Math.max(0, Math.round(w) - 1), Math.max(0, Math.round(h) - 1));
  }
  ctx.restore();
}

const LABEL_FONT = '12px system-ui, sans-serif';
const LABEL_HEIGHT = 20;
const LABEL_PADDING = 6;

/**
 * `text` on a dark tag beside the pointer at `at`, or, as a finger covers
 * that, above it; always within the view's width × height.
 */
export function drawPointerLabel(
  ctx: CanvasRenderingContext2D, text: string, at: Point, touch: boolean, width: number, height: number,
) {
  ctx.save();
  ctx.font = LABEL_FONT;
  ctx.textBaseline = 'middle';
  const w = Math.ceil(ctx.measureText(text).width) + LABEL_PADDING * 2;
  const [left, top] = touch ? [at.x - w / 2, at.y - 44 - LABEL_HEIGHT] : [at.x + 14, at.y + 14];
  const x = Math.round(Math.max(4, Math.min(width - w - 4, left)));
  // Below the finger where there is no room above it.
  const y = Math.round(top < 4 && touch ? at.y + 44 : Math.max(4, Math.min(height - LABEL_HEIGHT - 4, top)));
  ctx.fillStyle = 'rgba(30, 30, 30, 0.88)';
  ctx.beginPath();
  ctx.roundRect(x, y, w, LABEL_HEIGHT, 4);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.fillText(text, x + LABEL_PADDING, y + LABEL_HEIGHT / 2 + 0.5);
  ctx.restore();
}
