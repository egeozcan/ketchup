// src/utils/room-below.ts

export interface VisiblePart { left: number; right: number; bottom: number }

/**
 * Where what opens at `panel` can be seen, in CSS pixels of the window: all
 * over it, or, as the editor may sit in a page of somebody else's, only as far
 * as an element around it lets stand out (a frame with rounded corners, say).
 */
export function visiblePart(panel: Element): VisiblePart {
  const part = { left: 0, right: window.innerWidth, bottom: window.innerHeight };
  let { position } = getComputedStyle(panel);
  for (let at = parentOf(panel); at && at !== document.body && at !== document.documentElement; at = parentOf(at)) {
    const style = getComputedStyle(at);
    // Only what an element is placed in cuts it off, which isn't all that is around it.
    if (style.display === 'contents' || !holds(style, position)) continue;
    const { left, right, bottom } = at.getBoundingClientRect();
    if (CUTS_OFF.test(style.overflowX)) {
      part.left = Math.max(part.left, left);
      part.right = Math.min(part.right, right);
    }
    if (CUTS_OFF.test(style.overflowY)) part.bottom = Math.min(part.bottom, bottom);
    if (isOnTop(at)) break;
    ({ position } = style);
  }
  return part;
}

/** How much of what lies below the top of a panel can be seen, in CSS pixels. */
export function roomBelow(panel: Element): number {
  return visiblePart(panel).bottom - panel.getBoundingClientRect().top;
}

const CUTS_OFF = /hidden|clip|auto|scroll/;

/** Whether an element of that `position` is placed in, or goes along with, one around it that has this style. */
function holds(style: CSSStyleDeclaration, position: string): boolean {
  if (position !== 'fixed' && position !== 'absolute') return true;
  if (position === 'absolute' && style.position && style.position !== 'static') return true;
  const isSet = (value: string | undefined) => !!value && value !== 'none';
  return isSet(style.transform) || isSet(style.perspective) || isSet(style.filter) || isSet(style.backdropFilter)
    || /transform|perspective|filter/.test(style.willChange) || /paint|layout|strict|content/.test(style.contain);
}

/** Whether the browser shows an element over the whole page, whatever is around it. */
function isOnTop(element: Element): boolean {
  return [':modal', ':popover-open', ':fullscreen'].some(state => {
    try {
      return element.matches(state);
    } catch {
      // Not every browser knows each of them.
      return false;
    }
  });
}

/** The element around one as it is laid out, across shadow roots and slots. */
function parentOf(element: Element): Element | null {
  const parent = element.assignedSlot ?? element.parentNode;
  return parent instanceof ShadowRoot ? parent.host : parent as Element | null;
}
