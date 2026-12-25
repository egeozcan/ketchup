import { svg, type SVGTemplateResult } from 'lit';
import type { DrawingContextValue } from '../contexts/drawing-context.js';
import { MOD_KEY } from '../utils/platform.js';
import { backupIcon, copyIcon, folderIcon } from './tool-icons.js';

/** What the menus offer for projects, below the list of them. */
export type ProjectCommand = 'new' | 'open' | 'save-copy' | 'back-up';

export interface ProjectCommandInfo {
  id: ProjectCommand;
  label: string;
  /** Where there is little room for it (the phone's two columns, and its screen over the drawing). */
  short: string;
  /** What is pressed with Ctrl or Cmd. */
  key?: string;
  icon: SVGTemplateResult;
}

/** In menu order, for the desktop's project menu, the phone's More menu and its screen over a drawing that can't be edited. */
export const PROJECT_COMMANDS: readonly ProjectCommandInfo[] = [
  { id: 'new', label: 'New project', short: 'New project', icon: svg`<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>` },
  { id: 'open', label: 'Open a file\u2026', short: 'Open a file\u2026', key: 'O', icon: folderIcon },
  { id: 'save-copy', label: 'Save a copy to a file\u2026', short: 'Save a copy\u2026', key: 'Shift+S', icon: copyIcon(18) },
  { id: 'back-up', label: 'Back up all projects\u2026', short: 'Back up all\u2026', icon: backupIcon },
];

export const shortcutOf = ({ key }: ProjectCommandInfo): string | undefined => key && MOD_KEY + key;

/** The letter a key types, or has where the layout types no Latin ones. */
export const letterOf = ({ key, code }: KeyboardEvent): string => (
  /^[a-z]$/i.test(key) ? key.toUpperCase() : /^Key[A-Z]$/.test(code) ? code[3] : '');

/** The command a key press is the shortcut of. */
export function projectCommandForKey(e: KeyboardEvent): ProjectCommand | undefined {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return undefined;
  const pressed = `${e.shiftKey ? 'Shift+' : ''}${letterOf(e)}`;
  return PROJECT_COMMANDS.find(({ key }) => key === pressed)?.id;
}

/** Deletes a project of the list once that is confirmed; whether it was. */
export async function askToDelete(ctx: DrawingContextValue, id: string): Promise<boolean> {
  const name = ctx.projectList.find(p => p.id === id)?.name ?? 'this project';
  const confirmed = await ctx.confirm({
    message: `Delete \u201c${name}\u201d? This cannot be undone.`,
    confirmLabel: 'Delete',
    danger: true,
  });
  if (confirmed) ctx.deleteProject(id);
  return confirmed;
}
