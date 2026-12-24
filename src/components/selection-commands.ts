/** What can be done to the selection and with what it holds (`ctx.selectionCommand`). */
export type SelectionCommand =
  | 'all' | 'layer-pixels' | 'deselect' | 'reselect' | 'invert'
  | 'transform' | 'copy' | 'cut' | 'paste' | 'duplicate' | 'fill' | 'delete';

/**
 * The command a key press is the shortcut of; `selected`: whether anything is
 * selected now (Shift+D goes back and forth between that and what was).
 * Layouts that put another letter on a key are followed, as for the tools.
 */
export function selectionCommandForKey(e: KeyboardEvent, selected: boolean): SelectionCommand | undefined {
  const key = e.key.toLowerCase();
  if (e.altKey) {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return undefined;
    return key === 'delete' || key === 'backspace' ? 'fill' : undefined;
  }
  if (e.ctrlKey || e.metaKey) {
    switch (key) {
      case 'a': return e.shiftKey ? 'layer-pixels' : 'all';
      case 't': return 'transform';
      case 'c': return 'copy';
      case 'x': return 'cut';
      case 'v': return 'paste';
      case 'd': return 'duplicate';
    }
    return undefined;
  }
  if (key === 'delete' || key === 'backspace') return 'delete';
  if (!e.shiftKey) return undefined;
  if (key === 'd') return selected ? 'deselect' : 'reselect';
  return key === 'i' ? 'invert' : undefined;
}

/** Which way an arrow key moves what is selected, in document pixels: by 1, with Shift by 10. */
export function nudgeForKey(e: KeyboardEvent): { x: number; y: number } | undefined {
  if (e.ctrlKey || e.metaKey || e.altKey) return undefined;
  const by = e.shiftKey ? 10 : 1;
  switch (e.key) {
    case 'ArrowLeft': return { x: -by, y: 0 };
    case 'ArrowRight': return { x: by, y: 0 };
    case 'ArrowUp': return { x: 0, y: -by };
    case 'ArrowDown': return { x: 0, y: by };
  }
  return undefined;
}
