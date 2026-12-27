import { svg } from 'lit';
import { SHAPE_TOOLS, type ToolType } from '../types.js';
import type { LiquifyWay } from '../engine/liquify.js';
import type { SelectionShape } from '../tools/selection-options.js';

/**
 * Friendly, recognizable SVG icons for every tool.
 * Each icon is a 24x24 viewBox SVG template.
 */
export const toolIcons: Record<ToolType, ReturnType<typeof svg>> = {
  // Select — dashed marquee (MS Paint style)
  select: svg`
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" stroke-linejoin="miter">
      <rect x="4" y="4" width="16" height="16" stroke-dasharray="4 4" />
    </svg>`,

  // Move — four-directional arrow (move layer content)
  move: svg`
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <polyline points="5 9 2 12 5 15"/>
      <polyline points="9 5 12 2 15 5"/>
      <polyline points="15 19 12 22 9 19"/>
      <polyline points="19 9 22 12 19 15"/>
      <line x1="2" y1="12" x2="22" y2="12"/>
      <line x1="12" y1="2" x2="12" y2="22"/>
    </svg>`,

  // Pencil — classic pencil shape
  pencil: svg`
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"/>
    </svg>`,

  // Eraser — rectangular eraser
  eraser: svg`
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"/>
      <path d="M22 21H7"/>
      <path d="m5 11 9 9"/>
    </svg>`,

  // Smudge — a finger, and what it leaves behind as it goes along
  smudge: svg`
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M11 14.7V4.5a2 2 0 0 1 4 0V11l3.9.9a2.8 2.8 0 0 1 2.1 2.7V16a6 6 0 0 1-6 6h-.5a6 6 0 0 1-4.5-2L7 16.5a1.8 1.8 0 0 1 2.7-2.4z"/>
      <path d="M2 3.5h5M3.5 8h3.5"/>
    </svg>`,

  // Liquify — lines that something has pushed out of the way
  liquify: svg`
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M2 5h3c4 0 3.5 6.5 7 6.5S15 5 19 5h3"/>
      <path d="M2 12h2c4.5 0 4.5 4.5 8 4.5s3.5-4.5 8-4.5h2"/>
      <path d="M2 19h3c3.5 0 4.5 2 7 2s3.5-2 7-2h3"/>
    </svg>`,

  // Line — diagonal line
  line: svg`
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
      <line x1="5" y1="19" x2="19" y2="5"/>
    </svg>`,

  // Rectangle — simple rectangle
  rectangle: svg`
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <rect x="3" y="3" width="18" height="18" rx="2"/>
    </svg>`,

  // Circle — simple circle/ellipse
  circle: svg`
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2">
      <circle cx="12" cy="12" r="10"/>
    </svg>`,

  // Triangle
  triangle: svg`
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M12 3L22 21H2z"/>
    </svg>`,

  diamond: svg`
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M12 2L22 12 12 22 2 12z"/>
    </svg>`,

  pentagon: svg`
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M12 2L22 9.3 18.2 21H5.8L2 9.3z"/>
    </svg>`,

  hexagon: svg`
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M7 2H17L22 12 17 22H7L2 12z"/>
    </svg>`,

  star: svg`
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M12 2.5l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5-5.8-3-5.8 3 1.1-6.5-4.7-4.6 6.5-.9z"/>
    </svg>`,

  heart: svg`
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8l1.1 1.1L12 21.2l7.8-7.7 1.1-1.1a5.5 5.5 0 0 0-.1-7.8z"/>
    </svg>`,

  arrow: svg`
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M3 9h10V4l8 8-8 8v-5H3z"/>
    </svg>`,

  // Fill — paint bucket
  fill: svg`
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="m19 11-8-8-8.6 8.6a2 2 0 0 0 0 2.8l5.2 5.2c.8.8 2 .8 2.8 0L19 11Z"/>
      <path d="m5 2 5 5"/>
      <path d="M2 13h15"/>
      <path d="M22 20a2 2 0 1 1-4 0c0-1.6 1.7-2.4 2-4 .3 1.6 2 2.4 2 4Z"/>
    </svg>`,

  // Gradient — a line between two places, and what lies along it going from full to nothing
  gradient: svg`
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <rect x="3" y="4" width="18" height="16" rx="2"/>
      <path d="M4 5h5v14H4z" fill="currentColor" stroke="none"/>
      <path d="M12 7v10M15 7v10M18 7v10" stroke-dasharray="1 3.5"/>
    </svg>`,

  // Stamp — rubber stamp
  stamp: svg`
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M2 22h20"/>
      <path d="M6 12v-4c0-2.2 1.8-4 4-4h4c2.2 0 4 1.8 4 4v4"/>
      <path d="M6 12h12a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-2a2 2 0 0 1 2-2Z"/>
      <path d="M9 13v-1"/>
      <path d="M15 13v-1"/>
    </svg>`,

  // Eyedropper — color picker
  eyedropper: svg`
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="m2 22 1-1h3l9-9"/>
      <path d="M3 21v-3l9-9"/>
      <path d="m15 6 3.4-3.4a2.1 2.1 0 1 1 3 3L18 9"/>
      <path d="m15 6 3 3"/>
    </svg>`,

  // Text — capital T letterform
  text: svg`
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <polyline points="4 7 4 4 20 4 20 7"/>
      <line x1="12" y1="4" x2="12" y2="21"/>
      <line x1="8" y1="21" x2="16" y2="21"/>
    </svg>`,

  // Hand — pan/drag tool
  hand: svg`
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M18 11V6a2 2 0 0 0-4 0v1"/>
      <path d="M14 10V4a2 2 0 0 0-4 0v6"/>
      <path d="M10 10.5V6a2 2 0 0 0-4 0v8"/>
      <path d="M18 8a2 2 0 0 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"/>
    </svg>`,

  // Crop — overlapping L-shaped corners
  crop: svg`
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M6 2v4H2"/>
      <path d="M6 6h12v12"/>
      <path d="M18 22v-4h4"/>
      <path d="M2 6h4v12h12"/>
    </svg>`,
};

/** The select tool's shapes; dashed as the outline is, and the rectangle as the tool's own icon. */
export const selectionShapeIcons: Record<SelectionShape, ReturnType<typeof svg>> = {
  rectangle: toolIcons.select,

  ellipse: svg`
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2">
      <circle cx="12" cy="12" r="9" stroke-dasharray="4 3.07"/>
    </svg>`,

  // Lasso — a loop of rope with its loose end
  lasso: svg`
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M7.4 15.6C4.7 14.6 3 12.8 3 10.5 3 6.9 7 4 12 4s9 2.9 9 6.5-4 6.5-9 6.5c-1 0-2-.1-2.9-.3"/>
      <circle cx="7.2" cy="16.8" r="2"/>
      <path d="M7.4 18.8c.3 1.4-.5 2.4-1.9 3"/>
    </svg>`,

  // Polygon — straight sides from corner to corner, not yet closed
  polygon: svg`
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M15.5 19.5 5.5 18 4 7l9 3.5L20 4v11"/>
      <circle cx="19" cy="18.5" r="2" fill="currentColor"/>
    </svg>`,

  wand: svg`
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M3 21 13.5 10.5"/>
      <path d="M16 2v3M16 11v3M10 8h3M19 8h3M20.2 3.8l-2 2M11.8 3.8l2 2M20.2 12.2l-2-2"/>
    </svg>`,
};

/** What Liquify does. A turn is an arrow round a point; the rest are arrows on what they move. */
export const liquifyWayIcons: Record<LiquifyWay, ReturnType<typeof svg>> = {
  push: svg`
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M2 12h11M9.5 8.5 13 12l-3.5 3.5"/>
      <path d="M14.5 3c0 4.5 5 5 5 9s-5 4.5-5 9"/>
    </svg>`,

  'twirl-right': svg`
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M20 5v5h-5"/>
      <path d="M19.4 10A8 8 0 1 0 20 13"/>
      <path d="M12 9.5a2.5 2.5 0 1 1-2.5 2.5"/>
    </svg>`,

  'twirl-left': svg`
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M4 5v5h5"/>
      <path d="M4.6 10A8 8 0 1 1 4 13"/>
      <path d="M12 9.5a2.5 2.5 0 1 0 2.5 2.5"/>
    </svg>`,

  pinch: svg`
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="m3 3 6.5 6.5M9.5 5v4.5H5M21 3l-6.5 6.5M14.5 5v4.5H19M3 21l6.5-6.5M9.5 19v-4.5H5M21 21l-6.5-6.5M14.5 19v-4.5H19"/>
    </svg>`,

  bloat: svg`
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M9.5 9.5 3 3M3 7.5V3h4.5M14.5 9.5 21 3M21 7.5V3h-4.5M9.5 14.5 3 21M3 16.5V21h4.5M14.5 14.5 21 21M21 16.5V21h-4.5"/>
    </svg>`,

  // Restore — what is bent, straight again
  restore: svg`
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M3 5c3 0 3 3.5 6 3.5S12 2 15 2s3 3 6 3"/>
      <path d="M12 10.5V17M9 14l3 3 3-3"/>
      <path d="M3 21h18"/>
    </svg>`,
};

export const selectionShapeLabels: Record<SelectionShape, string> = {
  rectangle: 'Rectangle',
  ellipse: 'Ellipse',
  lasso: 'Lasso',
  polygon: 'Polygon',
  wand: 'Wand',
};

/** Those that have one choose the select tool too; it alone comes with the shape it last had. */
export const selectionShapeShortcuts: Partial<Record<SelectionShape, string>> = {
  lasso: 'F',
  wand: 'W',
};

export function selectionShapeForShortcut(key: string): SelectionShape | undefined {
  return (Object.keys(selectionShapeShortcuts) as SelectionShape[]).find(shape => selectionShapeShortcuts[shape] === key.toUpperCase());
}

/** Stable toolbar icon for the combined geometric-shapes tool. */
export const shapesIcon = svg`
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M12 2.5 17 10H7z"/>
    <circle cx="6.5" cy="17" r="4"/>
    <rect x="13" y="13" width="8" height="8" rx="1"/>
  </svg>`;

/** A closed folder: the projects, where there is no room for the name of the open one. */
export const projectsIcon = svg`
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M20 20H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2z"/>
  </svg>`;

/** A folder with an arrow out of it: opens a file. */
export const folderIcon = svg`
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M8 20H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-4"/>
    <path d="M12 21v-9M8.5 15 12 11.5l3.5 3.5"/>
  </svg>`;

/** A sheet with an arrow down: a copy of a project as a file. */
export const copyIcon = (size: number) => svg`
  <svg viewBox="0 0 24 24" width=${size} height=${size} fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
    <path d="M12 9v8M8.5 13.5 12 17l3.5-3.5"/>
  </svg>`;

/** A box with a lid: all projects in one file. */
export const backupIcon = svg`
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M2 4h20v5H2zM4 9v11h16V9M10 13h4"/>
  </svg>`;

/** A stack of discs: what the browser stores. */
export const storageIcon = svg`
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <ellipse cx="12" cy="5" rx="8" ry="3"/>
    <path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>
  </svg>`;

/** A painter's palette. */
export const paletteIcon = svg`
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M12 3a9 9 0 1 0 0 18c1.4 0 2-1 1.7-2.2-.4-1.6.6-2.8 2.3-2.8h2c1.8 0 3-1.3 3-3.5C21 7 17 3 12 3z"/>
    <circle cx="7.5" cy="12" r="0.75" fill="currentColor"/><circle cx="10" cy="7.75" r="0.75" fill="currentColor"/><circle cx="15" cy="8" r="0.75" fill="currentColor"/>
  </svg>`;

/** A play triangle with an arrow around it: how a drawing came about. */
export const timeLapseIcon = svg`
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M20.5 13a8.5 8.5 0 1 1-2-7L21 8.5M21 3.5v5h-5"/>
    <path d="M10 8.5v7l5.5-3.5z" fill="currentColor"/>
  </svg>`;

export const trashIcon = svg`<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>`;

export const actionIcons = {
  undo: svg`
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <polyline points="1 4 1 10 7 10"/>
      <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/>
    </svg>`,

  redo: svg`
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <polyline points="23 4 23 10 17 10"/>
      <path d="M20.49 15a9 9 0 1 1-2.13-9.36L23 10"/>
    </svg>`,

  save: svg`
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
      <polyline points="7 10 12 15 17 10"/>
      <line x1="12" y1="15" x2="12" y2="3"/>
    </svg>`,

  clear: svg`
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M3 6h18"/>
      <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/>
      <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>
    </svg>`,

  exitChildMode: svg`
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/>
      <polyline points="10 17 15 12 10 7"/>
      <line x1="15" y1="12" x2="3" y2="12"/>
    </svg>`,
};

/** A second tool of a family has its first one's with Shift, written `Shift+Z`. */
export const toolShortcuts: Record<ToolType, string> = {
  select: 'V',
  move: 'M',
  hand: 'H',
  pencil: 'B',
  eraser: 'E',
  smudge: 'Z',
  liquify: 'Shift+Z',
  line: 'L',
  rectangle: 'U',
  circle: 'C',
  triangle: 'T',
  diamond: 'D',
  pentagon: 'P',
  hexagon: 'K',
  star: 'A',
  heart: 'J',
  arrow: 'Q',
  fill: 'G',
  gradient: 'Shift+G',
  stamp: 'S',
  text: 'X',
  crop: 'R',
  eyedropper: 'I',
};

const shortcutToTool = new Map<string, ToolType>(
  (Object.entries(toolShortcuts) as [ToolType, string][]).map(([tool, key]) => [key, tool]),
);

export function toolForShortcut(key: string, shift = false): ToolType | undefined {
  return shortcutToTool.get((shift ? 'Shift+' : '') + key.toUpperCase());
}

export const toolLabels: Record<ToolType, string> = {
  select: 'Select',
  move: 'Move',
  pencil: 'Pencil',
  eraser: 'Eraser',
  smudge: 'Smudge',
  liquify: 'Liquify',
  line: 'Line',
  rectangle: 'Rectangle',
  circle: 'Circle',
  triangle: 'Triangle',
  diamond: 'Diamond',
  pentagon: 'Pentagon',
  hexagon: 'Hexagon',
  star: 'Star',
  heart: 'Heart',
  arrow: 'Arrow',
  fill: 'Fill',
  gradient: 'Gradient',
  stamp: 'Stamp',
  text: 'Text',
  hand: 'Hand (Pan)',
  crop: 'Crop',
  eyedropper: 'Eyedropper',
};

/** Tools available in child mode — single source of truth. */
export const CHILD_TOOLS: readonly ToolType[] = ['pencil', 'eraser', 'rectangle', 'circle', 'triangle', 'fill'] as const;
export const CHILD_TOOL_SET: ReadonlySet<string> = new Set(CHILD_TOOLS);
/** Tools it hasn't by any way: where Select, say, comes with a float, these aren't chosen by a key or a file either. */
export const NEVER_IN_CHILD_MODE: ReadonlySet<ToolType> = new Set(['smudge', 'liquify', 'gradient']);

/**
 * The tools in the order of the rail and of the phone's bar, group by group,
 * and in those by families: tools that are variations of one another share a
 * button of the rail, which has the one used last, and are chosen between in
 * the bar. In the phone's sheet each has a button of its own.
 */
export const TOOL_GROUPS: ToolType[][][] = [
  [['select'], ['move'], ['crop'], ['hand']],
  [['pencil'], ['eraser'], ['smudge', 'liquify']],
  [[...SHAPE_TOOLS]],
  [['fill', 'gradient'], ['stamp'], ['text'], ['eyedropper']],
];

/** All that a tool shares its button with, itself too. */
export const familyOf = (tool: ToolType): readonly ToolType[] => TOOL_GROUPS.flat().find(family => family.includes(tool))!;

/** What such a button says: "Smudge (Z), Liquify (Shift+Z)". */
export const familyTitle = (family: readonly ToolType[]): string => family.map(tool => `${toolLabels[tool]} (${toolShortcuts[tool]})`).join(', ');
