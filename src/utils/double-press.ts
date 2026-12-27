import { markDismissingPress } from './dismissing-press.js';

const WITHIN_MS = 400;
/** How far apart the two may be, in CSS pixels: a finger doesn't come down where it did. */
const slop = (pointerType: string) => (pointerType === 'mouse' ? 6 : 30);

/** What has buttons that come and go: a dialog, and the canvas, over which those lie of what is under way on it, and the chip's. */
const hasPassing = (node: EventTarget) => node instanceof HTMLDialogElement || (node instanceof HTMLElement && node.localName === 'drawing-canvas');

/**
 * A double click, or tap, on such a button is one press to the person, but
 * by the second something else may be in its place: another button, or, where
 * the dialog has closed, a tool or the drawing. So the second does nothing
 * then, and on the canvas only draws if it turns into a drag, as a press that
 * closes a popover does. (Where the button is still there it gets both.)
 */
export class DoublePresses {
  private _first: { button: HTMLButtonElement; x: number; y: number; time: number } | null = null;
  /** The press under way is such a second one. */
  private _isSecond = false;

  /** Of what is in `_editor`. */
  constructor(private _editor: HTMLElement) {}

  /** Before anything else hears of the press. */
  listen() {
    window.addEventListener('pointerdown', this._onPointerDown, true);
    window.addEventListener('click', this._onClick, true);
  }

  stop() {
    window.removeEventListener('pointerdown', this._onPointerDown, true);
    window.removeEventListener('click', this._onClick, true);
    this._first = null;
    this._isSecond = false;
  }

  private _onPointerDown = (e: PointerEvent) => {
    const first = this._first, path = e.composedPath();
    this._isSecond = first !== null && path.includes(this._editor) && !path.includes(first.button)
      && e.timeStamp - first.time < WITHIN_MS && Math.hypot(e.clientX - first.x, e.clientY - first.y) < slop(e.pointerType);
    if (this._isSecond) markDismissingPress(e);
  };

  private _onClick = (e: MouseEvent) => {
    // By a key, or made by a script.
    if (e.detail === 0) return;
    if (this._isSecond) {
      this._isSecond = false;
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    const path = e.composedPath(), within = path.findIndex(hasPassing);
    const button = path.includes(this._editor) ? path.slice(0, Math.max(0, within)).find(node => node instanceof HTMLButtonElement) : undefined;
    this._first = button ? { button, x: e.clientX, y: e.clientY, time: e.timeStamp } : null;
  };
}
