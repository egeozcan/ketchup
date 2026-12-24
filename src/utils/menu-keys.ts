/**
 * Moves the focus among the items of an open menu: by arrow keys, Home and
 * End, or to the next one that starts with the letter typed. In a menu these
 * are its keys, as are Enter and Space, so the app gets none of them. Leaves
 * all others alone.
 */
export function moveInMenu(e: KeyboardEvent, items: readonly HTMLElement[]) {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const at = items.findIndex(item => (item.getRootNode() as Document | ShadowRoot).activeElement === item);
  let to: number | null = null;
  if (e.key === 'ArrowDown') to = (at + 1) % items.length;
  else if (e.key === 'ArrowUp') to = (at <= 0 ? items.length : at) - 1;
  else if (e.key === 'Home') to = 0;
  else if (e.key === 'End') to = items.length - 1;
  else if (e.key.length === 1 && e.key !== ' ') {
    const letter = e.key.toLowerCase();
    const next = [...items.slice(at + 1), ...items.slice(0, at + 1)]
      .find(item => item.textContent!.trim().toLowerCase().startsWith(letter));
    if (next) to = items.indexOf(next);
  } else if (e.key !== 'Enter' && e.key !== ' ') {
    return;
  }
  e.stopPropagation();
  if (to === null) return;
  e.preventDefault();
  items[to]?.focus();
}
