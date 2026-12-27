import { svg, type SVGTemplateResult } from 'lit';
import type { DocumentTransform } from '../utils/document-transform.js';

/** What the image menu offers for the whole document. */
export type ImageCommand =
  | 'resize-image' | 'resize-canvas' | 'rotate-left' | 'rotate-right' | 'flip-horizontal' | 'flip-vertical';

const icon = (paths: SVGTemplateResult) => svg`<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;

interface ImageCommandInfo {
  id: ImageCommand;
  label: string;
  shortcut?: string;
  /** What else its tooltip says. */
  about?: string;
  icon: SVGTemplateResult;
}

/** In menu order, for the desktop menu (`image-menu`) and the phone's More menu. */
export const IMAGE_COMMANDS: ImageCommandInfo[] = [
  // A small frame growing into a large one.
  { id: 'resize-image', label: 'Resize image\u2026', icon: icon(svg`<rect x="3" y="13" width="8" height="8" rx="1"/><path d="M3 9V4a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1h-5"/><path d="M13 11l4-4M13.5 7H17v3.5"/>`) },
  // The drawing within a dashed, larger canvas.
  { id: 'resize-canvas', label: 'Resize canvas\u2026', icon: icon(svg`<rect x="8" y="8" width="8" height="8" rx="1"/><path d="M3 7V4a1 1 0 0 1 1-1h3M17 3h3a1 1 0 0 1 1 1v3M21 17v3a1 1 0 0 1-1 1h-3M7 21H4a1 1 0 0 1-1-1v-3"/>`) },
  // A page and the way its top edge turns (not Undo's and Redo's arrows).
  { id: 'rotate-left', label: 'Rotate left', shortcut: 'Shift+L', icon: icon(svg`<rect x="11" y="11" width="10" height="10" rx="1"/><path d="M14 5h-3a6 6 0 0 0-6 6v3"/><path d="M2 11.5l3 3 3-3"/>`) },
  { id: 'rotate-right', label: 'Rotate right', shortcut: 'Shift+R', icon: icon(svg`<rect x="3" y="11" width="10" height="10" rx="1"/><path d="M10 5h3a6 6 0 0 1 6 6v3"/><path d="M16 11.5l3 3 3-3"/>`) },
  { id: 'flip-horizontal', label: 'Flip horizontally', shortcut: 'Shift+H', about: 'Flips the image itself. N only mirrors the view', icon: icon(svg`<path d="M12 3v18" stroke-dasharray="2 3"/><path d="M8 7v10H3z"/><path d="M16 7v10h5z"/>`) },
  { id: 'flip-vertical', label: 'Flip vertically', shortcut: 'Shift+V', icon: icon(svg`<path d="M3 12h18" stroke-dasharray="2 3"/><path d="M7 8h10V3z"/><path d="M7 16h10v5z"/>`) },
];

export function titleOf({ label, shortcut, about }: ImageCommandInfo): string {
  return `${label}${shortcut ? ` (${shortcut})` : ''}${about ? `. ${about}` : ''}`;
}

/** The commands that act at once, without asking anything. */
export const IMMEDIATE_TRANSFORMS: Partial<Record<ImageCommand, DocumentTransform>> = {
  'rotate-left': { type: 'rotate', clockwise: false },
  'rotate-right': { type: 'rotate', clockwise: true },
  'flip-horizontal': { type: 'flip', axis: 'horizontal' },
  'flip-vertical': { type: 'flip', axis: 'vertical' },
};

/** The command a key press is the shortcut of. (With Shift, as the letters alone choose tools.) */
export function imageCommandForKey(e: KeyboardEvent): ImageCommand | undefined {
  if (!e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return undefined;
  const pressed = `Shift+${e.key.toUpperCase()}`;
  return IMAGE_COMMANDS.find(c => c.shortcut === pressed)?.id;
}
