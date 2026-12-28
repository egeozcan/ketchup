/**
 * Which pointers are down, wherever on the page: someone dragging a slider in
 * a panel is as busy as with one on the canvas.
 */
export class HeldPointers {
  private _down = new Map<number, string>();
  /** When one last went down or was let go of. */
  private _at = -Infinity;
  /** Whether a mouse has moved here: browsers also tell of one that isn't there, on a phone, and has it in the page's corner. */
  hasMouse = false;

  get any(): boolean { return this._down.size > 0; }

  /** For how many ms none has been down; endlessly long before the first. */
  get quietFor(): number { return this.any ? 0 : performance.now() - this._at; }

  connect() {
    window.addEventListener('pointerdown', this._onDown, true);
    window.addEventListener('pointermove', this._onMove, true);
    window.addEventListener('pointerup', this._onEnd, true);
    window.addEventListener('pointercancel', this._onEnd, true);
    window.addEventListener('blur', this._forget);
  }

  disconnect() {
    window.removeEventListener('pointerdown', this._onDown, true);
    window.removeEventListener('pointermove', this._onMove, true);
    window.removeEventListener('pointerup', this._onEnd, true);
    window.removeEventListener('pointercancel', this._onEnd, true);
    window.removeEventListener('blur', this._forget);
    this._forget();
  }

  private _onDown = (e: PointerEvent) => {
    // The first of its kind to go down: what is left of others was let go of unseen.
    if (e.isPrimary) for (const [id, type] of this._down) if (type === e.pointerType) this._down.delete(id);
    this._down.set(e.pointerId, e.pointerType);
    this._at = performance.now();
  };

  /** A list or menu of the browser's own can swallow the release. */
  private _onMove = (e: PointerEvent) => {
    if (e.pointerType === 'mouse') this.hasMouse = true;
    if (e.buttons === 0) this._onEnd(e);
  };

  private _onEnd = (e: PointerEvent) => {
    if (this._down.delete(e.pointerId)) this._at = performance.now();
  };

  private _forget = () => {
    if (this.any) this._at = performance.now();
    this._down.clear();
  };
}
