// src/utils/room-below.ts

/**
 * How much of what lies below the top of a panel can be seen, in CSS pixels:
 * to the end of the window, or, as the editor may sit in a page of somebody
 * else's, to where an element around it cuts off what stands out of it (a
 * frame with rounded corners, say).
 */
export function roomBelow(panel: Element): number {
  let end = window.innerHeight;
  for (let at = parentOf(panel); at && at !== document.body && at !== document.documentElement; at = parentOf(at)) {
    if (/hidden|clip|auto|scroll/.test(getComputedStyle(at).overflowY)) end = Math.min(end, at.getBoundingClientRect().bottom);
  }
  return end - panel.getBoundingClientRect().top;
}

/** The element around one as it is laid out, across shadow roots and slots. */
function parentOf(element: Element): Element | null {
  const parent = element.assignedSlot ?? element.parentNode;
  return parent instanceof ShadowRoot ? parent.host : parent as Element | null;
}
