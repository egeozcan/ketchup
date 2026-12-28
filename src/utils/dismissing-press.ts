// A press outside an open popover closes it. On the canvas that press would
// also draw, so whoever closes tells the canvas, which acts on it only once it
// turns into a drag. A listener on the document in the capture phase sees the
// press before the canvas does, and the event object is the same.

const dismissing = new WeakSet<Event>();

export function markDismissingPress(e: PointerEvent) {
  dismissing.add(e);
}

export const isDismissingPress = (e: PointerEvent): boolean => dismissing.has(e);

/** Whether `e` closed a popover; true only the first time, so the press can be carried out later. */
export function takeDismissingPress(e: PointerEvent): boolean {
  return dismissing.delete(e);
}
