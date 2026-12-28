import { LitElement, html, css, nothing, type PropertyValues } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import {
  MAX_STOPS, cssOf, cssOfStop, movedStop, nameOfStop, sameStops, stopAt, withStop, withoutStop, type GradientPaint, type GradientStop, type StopsChange,
} from '../utils/gradients.js';

/** What of the strip's width is beside the gradient on either side, so that a stop at its end can be taken hold of, in CSS pixels. */
const BESIDE = 12;
/** How far from a stop a press may land, by mouse and by touch. */
const HIT = { mouse: 9, touch: 20 };
/** How far a press goes before it moves the stop it is on. */
const SLOP = { mouse: 2, touch: 6 };
/** So far above or below the strip a stop comes off. */
const OFF = 36;

/** `done` once nothing is held any more that brought it. */
export type StopsChangeEvent = CustomEvent<StopsChange & { done: boolean }>;

interface Drag {
  id: number;
  /** The stops with the one that is dragged, as they were then, and those there were before the press. */
  was: StopsChange;
  before: StopsChange;
  now: StopsChange;
  from: number;
  slop: number;
  moves: boolean;
}

/**
 * A gradient as a strip with its stops, which are added, moved and taken away
 * on it: by `stops-change`, again and again while one is dragged or a key is
 * held. Whoever has the gradient gives it back as it is then.
 */
@customElement('gradient-stops')
export class GradientStops extends LitElement {
  static override styles = css`
    :host {
      display: block;
      position: relative;
      height: 46px;
      touch-action: none;
      user-select: none;
      -webkit-user-select: none;
      -webkit-touch-callout: none;
      cursor: copy;
      forced-color-adjust: none;
    }

    :host([full]) {
      cursor: default;
    }

    .strip {
      position: absolute;
      inset: 0 0 auto;
      height: 24px;
      border-radius: 4px;
      box-shadow: 0 0 0 1px #555;
      background: repeating-conic-gradient(#b5b5b5 0 25%, #fff 0 50%) 0 0 / 12px 12px;
      overflow: hidden;
      pointer-events: none;
    }

    .strip > div {
      height: 100%;
    }

    .stops {
      position: absolute;
      inset: 0 12px;
      pointer-events: none;
    }

    .stop {
      position: absolute;
      top: 20px;
      box-sizing: border-box;
      width: 16px;
      height: 20px;
      margin-left: -8px;
      border: 2px solid #ddd;
      border-radius: 8px 8px 4px 4px;
      background: linear-gradient(var(--colour), var(--colour)), repeating-conic-gradient(#b5b5b5 0 25%, #fff 0 50%) 0 0 / 8px 8px;
      box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.65);
      outline: none;
    }

    .stop[aria-current='true'] {
      z-index: 1;
      border-color: #fff;
      box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.65), 0 0 0 3px #5b8cf7;
    }

    .stop:focus-visible {
      z-index: 2;
      outline: 2px solid #fff;
      outline-offset: 3px;
    }

    .spoken {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }

    @media (pointer: coarse) {
      :host {
        height: 66px;
      }

      .strip {
        height: 32px;
      }

      .stop {
        top: 27px;
        width: 22px;
        height: 28px;
        margin-left: -11px;
      }
    }
  `;

  /** In their order from left to right. */
  @property({ attribute: false }) stops: readonly GradientStop[] = [];
  @property({ attribute: false }) paint: GradientPaint = { stroke: '#000000', fill: '#ffffff' };
  /** The number of the one that is being set. */
  @property({ type: Number }) chosen = 0;

  @state() private _spoken = '';
  private _drag: Drag | null = null;
  /** The key that moves a stop is held. */
  private _keyHeld = false;
  /** The chosen one gets the focus as it has changed. */
  private _follows = false;

  override connectedCallback() {
    super.connectedCallback();
    this.addEventListener('pointerdown', this._onDown);
    this.addEventListener('pointermove', this._onMove);
    this.addEventListener('pointerup', this._onUp);
    this.addEventListener('pointercancel', this._onCancel);
    this.addEventListener('lostpointercapture', this._onCancel);
  }

  override disconnectedCallback() {
    super.disconnectedCallback();
    this._drag = null;
    this._keyHeld = false;
  }

  override willUpdate() {
    this.toggleAttribute('full', this.stops.length >= MAX_STOPS);
  }

  override updated(changed: PropertyValues<this>) {
    if (!this._follows || !(changed.has('stops') || changed.has('chosen'))) return;
    this._follows = false;
    this._focusOn(this.chosen);
  }

  private _focusOn(stop: number) {
    this.renderRoot.querySelectorAll<HTMLElement>('.stop')[stop]?.focus({ preventScroll: true });
  }

  private _change({ stops, stop }: StopsChange, done: boolean) {
    this._follows = stop !== this.chosen || !sameStops(stops, this.stops);
    if (this._drag) this._drag.now = { stops, stop };
    this.dispatchEvent(new CustomEvent('stops-change', { detail: { stops, stop, done } }) satisfies StopsChangeEvent);
  }

  /** Adds one halfway to the next stop, or to the one before the last. False where there can be no more. */
  add(): boolean {
    const { stops, chosen } = this, a = stops[Math.min(chosen, stops.length - 2)], b = stops[Math.min(chosen, stops.length - 2) + 1];
    const more = withStop(stops, stopAt(stops, (a.at + b.at) / 2, this.paint));
    if (more) this._add(more, true);
    return more !== null;
  }

  private _add(more: StopsChange, done: boolean) {
    this._change(more, done);
    this._spoken = `Added stop ${more.stop + 1} of ${more.stops.length}`;
  }

  /** Takes the chosen one away. False where there are only as many as it takes. */
  remove(): boolean {
    const fewer = withoutStop(this.stops, this.chosen);
    if (!fewer) return false;
    this._change(fewer, true);
    this._spoken = `Removed a stop, ${fewer.stops.length} left`;
    return true;
  }

  // ── The pointer ───────────────────────────────────────────

  /** Where the pointer is: along the strip, and how far above or below it. */
  private _placeOf(e: PointerEvent): { at: number; off: number } {
    const { left, right, top, bottom } = this.getBoundingClientRect();
    return { at: (e.clientX - left - BESIDE) / (right - left - 2 * BESIDE), off: Math.max(top - e.clientY, e.clientY - bottom) };
  }

  private _onDown = (e: PointerEvent) => {
    if (e.button !== 0 || this._drag) return;
    const { stops, chosen } = this, { at } = this._placeOf(e), size = e.pointerType === 'touch' ? 'touch' : 'mouse';
    const width = this.getBoundingClientRect().width - 2 * BESIDE;
    // Of those in one place it is the chosen one, or the one that can go from there.
    const near = stops.map((stop, i) => ({ i, off: Math.abs(stop.at - at) * width })).filter(({ off }) => off <= HIT[size])
      .sort((a, b) => a.off - b.off || Number(b.i === chosen) - Number(a.i === chosen) || (at < 0.5 ? b.i - a.i : a.i - b.i))[0];
    const before = { stops, stop: near ? near.i : chosen };
    const added = near ? null : withStop(stops, stopAt(stops, Math.max(0, Math.min(1, at)), this.paint));
    if (!near && !added) return;
    // The focus goes to the stop, and not to what is around the strip.
    e.preventDefault();
    this._drag = { id: e.pointerId, was: added ?? before, before, now: before, from: e.clientX, slop: SLOP[size], moves: added !== null };
    try { this.setPointerCapture(e.pointerId); } catch { /* already gone */ }
    if (added) this._add(added, false);
    else if (near.i !== chosen) this._change(before, false);
    else this._focusOn(chosen);
  };

  private _onMove = (e: PointerEvent) => {
    const drag = this._drag;
    if (drag?.id !== e.pointerId) return;
    const { at, off } = this._placeOf(e), { was } = drag;
    if (!drag.moves && Math.abs(e.clientX - drag.from) <= drag.slop && off <= OFF) return;
    drag.moves = true;
    this._change((off > OFF && withoutStop(was.stops, was.stop)) || movedStop(was.stops, was.stop, Math.round(at * 1000) / 1000), false);
  };

  private _onUp = (e: PointerEvent) => {
    const drag = this._drag;
    if (drag?.id !== e.pointerId) return;
    this._drag = null;
    this._change(drag.now, true);
    if (drag.now.stops.length < drag.was.stops.length) this._spoken = `Removed a stop, ${drag.now.stops.length} left`;
  };

  private _onCancel = (e: PointerEvent) => {
    const drag = this._drag;
    if (drag?.id !== e.pointerId) return;
    this._drag = null;
    this._change(drag.before, true);
  };

  // ── The keyboard ──────────────────────────────────────────

  private _onFocus(stop: number) {
    if (stop !== this.chosen && !this._drag && !this._follows) this._change({ stops: this.stops, stop }, true);
  }

  private _onKey(e: KeyboardEvent, stop: number) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const { at } = this.stops[stop], by = e.shiftKey ? 0.1 : 0.01;
    const to = ({
      ArrowRight: at + by, ArrowUp: at + by, ArrowLeft: at - by, ArrowDown: at - by, PageUp: at + 0.1, PageDown: at - 0.1, Home: 0, End: 1,
    } as Record<string, number>)[e.key];
    const removes = e.key === 'Delete' || e.key === 'Backspace';
    if (to === undefined && !removes) return;
    // Nor is Delete for what is selected.
    e.preventDefault();
    e.stopPropagation();
    if (removes) {
      if (!e.repeat && !this.remove()) this._spoken = 'It takes two stops';
      return;
    }
    this._keyHeld = true;
    this._change(movedStop(this.stops, stop, Math.round(to * 100) / 100), false);
  }

  private _onKeyUp = () => {
    if (!this._keyHeld) return;
    this._keyHeld = false;
    this._change({ stops: this.stops, stop: this.chosen }, true);
  };

  private _onBlur = () => {
    // (As a stop goes past another the focus only goes along.)
    if (!this._follows) this._onKeyUp();
  };

  // ──────────────────────────────────────────────────────────

  override render() {
    const { stops, paint, chosen } = this;
    if (!stops.length) return nothing;
    return html`
      <div class="strip"><div style="background:${cssOf(stops, paint, BESIDE)}"></div></div>
      <div class="stops" role="group" aria-label="Stops">
        ${stops.map((stop, i) => html`
          <div class="stop" role="slider" tabindex="0" aria-orientation="horizontal" aria-current=${String(i === chosen)}
            aria-label=${`Stop ${i + 1} of ${stops.length}, ${nameOfStop(stop)}`}
            aria-valuemin="0" aria-valuemax="100" aria-valuenow=${Math.round(stop.at * 100)} aria-valuetext="${Math.round(stop.at * 100)}%"
            style="left:${stop.at * 100}%;--colour:${cssOfStop(stop, paint)}"
            @focus=${() => this._onFocus(i)} @blur=${this._onBlur} @keydown=${(e: KeyboardEvent) => this._onKey(e, i)} @keyup=${this._onKeyUp}></div>`)}
      </div>
      <span class="spoken" role="status">${this._spoken}</span>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'gradient-stops': GradientStops;
  }
}
