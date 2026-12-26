/**
 * Puts a menu (`position: fixed`), which is drawn already, where `at` says by
 * its size, but inside the window. Straight onto the element, which needs no
 * second render.
 */
export function fitMenu(menu: HTMLElement, at: (width: number, height: number) => { x: number; y: number }) {
  menu.style.left = menu.style.top = '0';
  // Where that is: in a sheet that is transformed, `fixed` is relative to the
  // sheet, not the window.
  const { left, top, width, height } = menu.getBoundingClientRect(), { x, y } = at(width, height);
  menu.style.left = `${Math.max(0, Math.min(x, window.innerWidth - width)) - left}px`;
  menu.style.top = `${Math.max(0, Math.min(y, window.innerHeight - height)) - top}px`;
}
