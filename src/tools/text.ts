import type { Ctx2D } from '../engine/canvas-pool.js';
import type { PixelRect } from '../utils/image-diff.js';

export const LINE_HEIGHT = 1.2;

/** The fonts there are to choose from, and their names in the list. */
export const FONT_FAMILIES: Record<string, string> = {
  'sans-serif': 'Sans-serif',
  'serif': 'Serif',
  'monospace': 'Monospace',
  'Arial': 'Arial',
  'Georgia': 'Georgia',
  'Courier New': 'Courier New',
  'Verdana': 'Verdana',
  'Times New Roman': 'Times New Roman',
};

export const MIN_FONT_SIZE = 8;
export const MAX_FONT_SIZE = 200;

export function buildFontString(
  fontSize: number,
  fontFamily: string,
  bold: boolean,
  italic: boolean,
): string {
  const family = fontFamily.includes(' ') ? `'${fontFamily}'` : fontFamily;
  return `${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}${fontSize}px ${family}`;
}

/** Whether there is anything to see of it: text of nothing but spaces and line breaks is none. */
export function isBlankText(text: string): boolean {
  return !/\S/.test(text);
}

/**
 * Render multi-line text onto a canvas context.
 * Each line is split at '\n' and offset vertically by fontSize * LINE_HEIGHT.
 */
export function drawText(
  ctx: Ctx2D,
  text: string,
  x: number,
  y: number,
  fontSize: number,
  fontFamily: string,
  bold: boolean,
  italic: boolean,
  color: string,
): void {
  if (!text) return;
  ctx.save();
  ctx.font = buildFontString(fontSize, fontFamily, bold, italic);
  ctx.fillStyle = color;
  ctx.textBaseline = 'top';
  const lineHeight = fontSize * LINE_HEIGHT;
  for (const [i, line] of text.split('\n').entries()) ctx.fillText(line, x, y + i * lineHeight);
  ctx.restore();
}

/**
 * The box of what drawText paints of each line, the smoothed edge aside; one
 * that isn't finite from an older context, which can lack these metrics.
 */
function inkBoxes(
  ctx: Ctx2D, text: string, x: number, y: number, fontSize: number, fontFamily: string, bold: boolean, italic: boolean,
): { line: string; width: number; left: number; top: number; right: number; bottom: number }[] {
  ctx.save();
  ctx.font = buildFontString(fontSize, fontFamily, bold, italic);
  ctx.textBaseline = 'top';
  const boxes = text.split('\n').map((line, i) => {
    const m = ctx.measureText(line), at = y + i * fontSize * LINE_HEIGHT;
    return {
      line, width: m.width,
      left: x - m.actualBoundingBoxLeft, right: x + m.actualBoundingBoxRight,
      top: at - m.actualBoundingBoxAscent, bottom: at + m.actualBoundingBoxDescent,
    };
  });
  ctx.restore();
  return boxes;
}

/** What drawText can paint within, the smoothed edge included; undefined where that can't be told. */
export function textBounds(
  ctx: Ctx2D, text: string, x: number, y: number, fontSize: number, fontFamily: string, bold: boolean, italic: boolean,
): PixelRect | undefined {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const box of inkBoxes(ctx, text, x, y, fontSize, fontFamily, bold, italic)) {
    left = Math.min(left, box.left);
    top = Math.min(top, box.top);
    right = Math.max(right, box.right);
    bottom = Math.max(bottom, box.bottom);
  }
  if (![left, top, right, bottom].every(Number.isFinite)) return undefined;
  return { x: left - 2, y: top - 2, w: right - left + 4, h: bottom - top + 4 };
}

/** Where there is something to see of the text: the box of each line that isn't blank. */
export function textLineBoxes(
  ctx: Ctx2D, text: string, x: number, y: number, fontSize: number, fontFamily: string, bold: boolean, italic: boolean,
): PixelRect[] {
  const lineHeight = fontSize * LINE_HEIGHT;
  return inkBoxes(ctx, text, x, y, fontSize, fontFamily, bold, italic).flatMap(({ line, width, left, top, right, bottom }, i) => {
    if (isBlankText(line)) return [];
    if (![left, top, right, bottom].every(Number.isFinite)) return [{ x, y: y + i * lineHeight, w: width, h: lineHeight }];
    return [{ x: left, y: top, w: right - left, h: bottom - top }];
  });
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
