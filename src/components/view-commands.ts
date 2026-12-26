import { svg, type SVGTemplateResult } from 'lit';
import { MOD_KEY } from '../utils/platform.js';

/** What can be done to how the page lies in the view, which changes nothing of the drawing. */
export type ViewCommand = 'turn-left' | 'turn-right' | 'mirror' | 'upright' | 'fit';

export interface ViewCommandInfo {
  label: string;
  /** On a button that has its icon as well. */
  short: string;
  title: string;
  icon: SVGTemplateResult;
}

const icon = (paths: SVGTemplateResult) => svg`<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;

const TURNED = svg`<path d="M8.7 22L5.6 10.6l9-2.6 3.3 11.4z"/><path d="M19.2 8A8.6 8.6 0 0 0 8 3.6"/><path d="M10.9 1.4L7.6 3.7l2.6 2.9"/>`;

export const VIEW_COMMANDS: Readonly<Record<ViewCommand, ViewCommandInfo>> = {
  // The page at an angle, and the way it goes (not Undo's and Redo's arrows, nor Rotate's square corner).
  'turn-left': { label: 'Turn view left', short: 'Left', title: 'Turn the view left (4)', icon: icon(TURNED) },
  'turn-right': { label: 'Turn view right', short: 'Right', title: 'Turn the view right (6)', icon: icon(svg`<g transform="matrix(-1 0 0 1 24 0)">${TURNED}</g>`) },
  // As in a glass: the one side solid, the other its outline.
  mirror: { label: 'Mirror view', short: 'Mirror', title: 'Mirror the view (N). Shift+H flips the image itself', icon: icon(svg`<path d="M12 2.5v19"/><path d="M8.5 6v12H3z" fill="currentColor"/><path d="M15.5 6v12H21z"/>`) },
  upright: { label: 'Turn view upright', short: 'Upright', title: 'Turn the view upright (5)', icon: icon(svg`<rect x="5" y="3" width="14" height="18" rx="1"/><path d="M12 16.5v-9M8.5 11L12 7.5l3.5 3.5"/>`) },
  // (Its key is among those of the zoom, in the app.)
  fit: { label: 'Fit page in view', short: 'Fit', title: `Show the whole page (${MOD_KEY}0)`, icon: icon(svg`<rect x="8" y="8" width="8" height="8" rx="1"/><path d="M3 8V4a1 1 0 0 1 1-1h4M16 3h4a1 1 0 0 1 1 1v4M21 16v4a1 1 0 0 1-1 1h-4M8 21H4a1 1 0 0 1-1-1v-4"/>`) },
};

/** The cursor while a drag turns the view: an arc with arrows, black with a white edge so that it shows on anything. */
export const TURN_CURSOR = (() => {
  const lines = 'M4 14a9 9 0 0 1 16 0M4 8v6h6M20 8v6h-6';
  const image = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" fill="none" stroke-linecap="round" stroke-linejoin="round">`
    + `<path d="${lines}" stroke="#fff" stroke-width="4.5"/><path d="${lines}" stroke="#000" stroke-width="2"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(image)}") 12 12, grab`;
})();

/**
 * The command a key press is the shortcut of. The digits go by their place on
 * the keyboard, as some layouts have them with Shift only. With Ctrl or Cmd
 * they choose a tab of the browser.
 */
export function viewCommandForKey(e: KeyboardEvent): ViewCommand | undefined {
  if (e.ctrlKey || e.metaKey || e.altKey) return undefined;
  if (!e.shiftKey && e.key.toLowerCase() === 'n') return 'mirror';
  switch ((!e.shiftKey && /^Digit(\d)$/.exec(e.code)?.[1]) || e.key) {
    case '4': return 'turn-left';
    case '5': return 'upright';
    case '6': return 'turn-right';
  }
}
