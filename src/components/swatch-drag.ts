import { EdgeScroll } from '../utils/edge-scroll.js';

/** What a hold needs of the swatches. */
export interface SwatchDragHost {
  /** What they stand in, in rows. */
  grid(): HTMLElement;
  /** The buttons, in their order. */
  buttons(): HTMLElement[];
  /** The colour is taken, as by a click. */
  take(at: number): void;
  openMenu(at: number): void;
  arrange(from: number, to: number): void;
  requestUpdate(): void;
}

/** A swatch that is picked up. */
export interface HeldSwatch {
  from: number;
  /** Where it would go, let go of now. */
  to: number;
  /** The middle of it, from the grid's corner. */
  x: number;
  y: number;
  /** Not moved, it opens its menu once it is let go of. */
  isRipe: boolean;
}

/** How far a mouse moves before it drags, and how far what is held may stray and still count as in its place. */
const SLOP = 5;
const HOLD_SLOP = 8;
/** After so long a finger has picked it up, and after so long, which systems take for a long press, it asks for the menu. */
const HOLD_MS = 300;
const RIPE_MS = 500;

/**
 * A press on a swatch that can be put elsewhere. A mouse drags it at once; a
 * finger or pen, whose swipe scrolls, picks it up by holding it. Let go of
 * where it was that still takes the colour, however slow it was, and only a
 * long press opens the menu. By timers of our own, as not every system tells
 * a page of one.
 */
export class SwatchDrag {
  held: HeldSwatch | null = null;
  /** What the last press was made with. */
  pressedWith = '';

  private _press: { at: number; id: number; x: number; y: number; waits: boolean; button: HTMLElement } | null = null;
  private _moved = false;
  private _x = 0;
  private _y = 0;
  private _timer = 0;
  /** What a browser makes of the press that has just ended isn't a click. */
  private _ended = false;
  private _scroll = new EdgeScroll({
    scroller: () => (this.held ? scrollerOf(this._host.grid()) : null), y: () => this._y, scrolled: () => this._aim(),
  });

  constructor(private _host: SwatchDragHost) {}

  onPointerDown = (e: PointerEvent) => {
    this.pressedWith = e.pointerType;
    if (this.held) return;
    this._ended = false;
    this._forget();
    if (e.button !== 0) return;
    const path = e.composedPath(), at = this._host.buttons().findIndex(button => path.includes(button));
    if (at < 0) return;
    const waits = e.pointerType === 'touch' || e.pointerType === 'pen';
    this._press = { at, id: e.pointerId, x: e.clientX, y: e.clientY, waits, button: this._host.buttons()[at] };
    this._x = e.clientX;
    this._y = e.clientY;
    if (waits) this._timer = window.setTimeout(() => this._pickUp(), HOLD_MS);
  };

  onPointerMove = (e: PointerEvent) => {
    const press = this._press;
    if (!press || e.pointerId !== press.id) return;
    this._x = e.clientX;
    this._y = e.clientY;
    const strayed = Math.hypot(e.clientX - press.x, e.clientY - press.y);
    if (this.held) {
      this._moved ||= strayed > HOLD_SLOP || !press.waits;
      if (this._moved) this._aim();
    } else if (e.buttons === 0 || (press.waits && strayed > HOLD_SLOP)) {
      // Let go of beside it, or a swipe.
      this._forget();
    } else if (!press.waits && strayed >= SLOP) {
      this._pickUp();
      this._moved = true;
      this._aim();
    }
  };

  onPointerUp = (e: PointerEvent) => {
    if (e.pointerId !== this._press?.id) return;
    const { held, _moved: moved } = this;
    // It is a click, which takes the colour.
    if (!held) return this._forget();
    this.cancel();
    if (moved) {
      if (held.to !== held.from) this._host.arrange(held.from, held.to);
    } else if (held.isRipe) this._host.openMenu(held.from);
    else this._host.take(held.from);
  };

  /** The browser took the touch away, to scroll with. */
  onPointerCancel = (e: PointerEvent) => {
    if (e.pointerId === this._press?.id) this.cancel();
  };

  /** Seen before the buttons do. */
  onClick = (e: MouseEvent) => {
    // (By key there is no press before it.)
    if (this._ended && e.detail !== 0) e.stopPropagation();
    this._ended = false;
  };

  /** What is held doesn't scroll the panel, which only a listener that was there from the start, and isn't passive, can say. */
  onTouchMove = (e: TouchEvent) => {
    if (this.held && e.cancelable) e.preventDefault();
  };

  /** Nor is what was held tapped as it is let go of: that would be on what lies there by then, the menu it has just opened. */
  onTouchEnd = (e: TouchEvent) => {
    if (this._ended && e.cancelable) e.preventDefault();
  };

  /** Ends it with everything where it was. */
  cancel() {
    const { held, _press: press } = this;
    this._forget();
    if (!held) return;
    this._scroll.stop();
    window.removeEventListener('keydown', this._onKeyDown, true);
    this.held = null;
    this._ended = true;
    const grid = this._host.grid();
    if (press && grid.hasPointerCapture?.(press.id)) grid.releasePointerCapture(press.id);
    this._host.requestUpdate();
  }

  private _onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    // The panel stays.
    e.stopPropagation();
    e.preventDefault();
    this.cancel();
  };

  private _pickUp() {
    const { at, id, button, waits } = this._press!, { offsetLeft, offsetTop, offsetWidth, offsetHeight } = button;
    clearTimeout(this._timer);
    this._moved = false;
    this.held = { from: at, to: at, x: offsetLeft + offsetWidth / 2, y: offsetTop + offsetHeight / 2, isRipe: false };
    this._host.grid().setPointerCapture?.(id);
    window.addEventListener('keydown', this._onKeyDown, true);
    if (waits) {
      navigator.vibrate?.(10);
      this._timer = window.setTimeout(() => {
        if (this._moved || !this.held) return;
        this.held = { ...this.held, isRipe: true };
        this._host.requestUpdate();
      }, RIPE_MS - HOLD_MS);
    }
    this._scroll.start();
    this._host.requestUpdate();
  }

  /** Has it where the pointer is, within the grid, and finds the place that it would take there. */
  private _aim() {
    const buttons = this._host.buttons(), { held } = this;
    if (!held || !this._moved || !buttons.length) return;
    const { left, top } = this._host.grid().getBoundingClientRect(), [first] = buttons, last = buttons.at(-1)!;
    const inRow = buttons.findIndex(button => button.offsetTop > first.offsetTop), columns = inRow < 0 ? buttons.length : inRow;
    const wide = columns > 1 ? buttons[1].offsetLeft - first.offsetLeft : first.offsetWidth, high = inRow < 0 ? first.offsetHeight : buttons[inRow].offsetTop - first.offsetTop;
    const middle = (button: HTMLElement) => ({ x: button.offsetLeft + button.offsetWidth / 2, y: button.offsetTop + button.offsetHeight / 2 });
    const x = within(this._x - left, middle(first).x, middle(buttons[columns - 1]).x), y = within(this._y - top, middle(first).y, middle(last).y);
    const to = Math.min(buttons.length - 1, Math.round((y - middle(first).y) / high) * columns + Math.round((x - middle(first).x) / wide));
    this.held = { ...held, to, x, y, isRipe: false };
    this._host.requestUpdate();
  }

  /** Forgets a press nothing has come of. */
  private _forget() {
    clearTimeout(this._timer);
    this._press = null;
  }
}

const within = (n: number, least: number, most: number) => Math.max(least, Math.min(most, n));

/** What an element scrolls in, through the shadow trees it is in. */
function scrollerOf(el: Node): HTMLElement | null {
  for (let node: Node | null = el; node; node = (node as Element).assignedSlot ?? node.parentNode ?? (node instanceof ShadowRoot ? node.host : null)) {
    if (node instanceof HTMLElement && node.scrollHeight > node.clientHeight + 1 && ['auto', 'scroll'].includes(getComputedStyle(node).overflowY)) return node;
  }
  return null;
}
