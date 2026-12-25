/** The fields that a key is turning, and whether it has changed them yet. */
const turned = new WeakMap<EventTarget, boolean>();

const TURNING_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End']);

/**
 * Sets something by a slider or a number field, in one step however long a key
 * is held: each repeat brings a `change` of its own, as if it were let go of,
 * so by key only letting go of the key, or leaving the field, is `done`. For
 * the field's `input` (of a slider), `change`, `keydown`, `keyup` and `blur`.
 */
export function inOneStep(set: (field: HTMLInputElement, done: boolean) => void) {
  return (e: Event) => {
    const field = e.currentTarget as HTMLInputElement;
    if (e.type === 'keydown') {
      if (TURNING_KEYS.has((e as KeyboardEvent).key) && !turned.has(field)) turned.set(field, false);
    } else if (e.type === 'input') {
      set(field, false);
    } else if (e.type === 'change') {
      const byKey = turned.has(field);
      if (byKey) turned.set(field, true);
      set(field, !byKey);
    } else {
      const changed = turned.get(field);
      turned.delete(field);
      if (changed) set(field, true);
    }
  };
}
