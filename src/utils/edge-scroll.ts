/** How near the ends of what scrolls it does, and how fast at the most, in pixels a second. */
const EDGE = 32;
const SCROLL_SPEED = 600;

export interface EdgeScrollHost {
  /** What scrolls; null once there is nothing to scroll for. */
  scroller(): HTMLElement | null;
  /** Where the pointer is, down the window. */
  y(): number;
  /** Told each time it has. */
  scrolled(): void;
}

/** While something is dragged, scrolls as the pointer is near an end of the list, the faster the nearer. */
export class EdgeScroll {
  private _frame = 0;

  constructor(private _host: EdgeScrollHost) {}

  start(last = performance.now()) {
    this._frame = requestAnimationFrame(now => {
      const scroller = this._host.scroller();
      if (!scroller) return;
      const { top, bottom } = scroller.getBoundingClientRect(), before = scroller.scrollTop, y = this._host.y();
      const near = (distance: number) => Math.min(1, Math.max(0, 1 - distance / EDGE));
      const by = (near(bottom - y) - near(y - top)) * SCROLL_SPEED * Math.min(50, now - last) / 1000;
      // Less than a pixel at a time might come to nothing.
      if (by) scroller.scrollTop = before + Math.sign(by) * Math.max(1, Math.abs(by));
      if (scroller.scrollTop !== before) this._host.scrolled();
      this.start(now);
    });
  }

  stop() {
    cancelAnimationFrame(this._frame);
  }
}
