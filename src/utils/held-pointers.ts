/**
 * Which pointers are down, wherever on the page: someone dragging a slider in
 * a panel is as busy as with one on the canvas.
 */
export class HeldPointers {
  private _down = new Map<number, string>();

  get any(): boolean { return this._down.size > 0; }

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
  };

  /** A list or menu of the browser's own can swallow the release. */
  private _onMove = (e: PointerEvent) => {
    if (e.buttons === 0) this._down.delete(e.pointerId);
  };

  private _onEnd = (e: PointerEvent) => { this._down.delete(e.pointerId); };

  private _forget = () => { this._down.clear(); };
}
