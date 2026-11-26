import type { PixelRect } from '../utils/image-diff.js';

export const LINE_HEIGHT = 1.2;

export function buildFontString(
  fontSize: number,
  fontFamily: string,
  bold: boolean,
  italic: boolean,
): string {
  const family = fontFamily.includes(' ') ? `'${fontFamily}'` : fontFamily;
  return `${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}${fontSize}px ${family}`;
}

/**
 * Render multi-line text onto a canvas context.
 * Each line is split at '\n' and offset vertically by fontSize * LINE_HEIGHT.
 */
export function drawText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  fontSize: number,
  fontFamily: string,
  bold: boolean,
  italic: boolean,
  color: string,
  beforeDraw?: (bounds?: PixelRect) => void,
): void {
  if (!text) return;
  ctx.save();
  ctx.font = buildFontString(fontSize, fontFamily, bold, italic);
  ctx.fillStyle = color;
  ctx.textBaseline = 'top';
  const lineHeight = fontSize * LINE_HEIGHT;
  const lines = text.split('\n');
  if (beforeDraw) {
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    for (const [i, line] of lines.entries()) {
      const baseline = y + i * lineHeight;
      const m = ctx.measureText(line);
      left = Math.min(left, x - m.actualBoundingBoxLeft);
      right = Math.max(right, x + m.actualBoundingBoxRight);
      top = Math.min(top, baseline - m.actualBoundingBoxAscent);
      bottom = Math.max(bottom, baseline + m.actualBoundingBoxDescent);
    }
    // Include the antialiased edge. Older contexts can lack ink metrics.
    beforeDraw([left, top, right, bottom].every(Number.isFinite)
      ? { x: left - 2, y: top - 2, w: right - left + 4, h: bottom - top + 4 } : undefined);
  }
  for (const [i, line] of lines.entries()) ctx.fillText(line, x, y + i * lineHeight);
  ctx.restore();
}

/**
 * Measure the bounding box of a multi-line text block.
 * Returns max line width, total height, and per-line widths.
 */
export function measureTextBlock(
  ctx: CanvasRenderingContext2D,
  text: string,
  fontSize: number,
  fontFamily: string,
  bold: boolean,
  italic: boolean,
): { width: number; height: number; lineWidths: number[] } {
  ctx.save();
  ctx.font = buildFontString(fontSize, fontFamily, bold, italic);
  ctx.textBaseline = 'top';
  const lines = text.split('\n');
  const lineHeight = fontSize * LINE_HEIGHT;
  const lineWidths = lines.map(line => ctx.measureText(line).width);
  let width = 0;
  for (const w of lineWidths) { if (w > width) width = w; }
  // Always at least one line tall even if text is empty
  const height = Math.max(1, lines.length) * lineHeight;
  ctx.restore();
  return { width, height, lineWidths };
}
