import { LitElement, html, css, svg, nothing, type PropertyValues } from 'lit';
import { customElement, property, query, state } from 'lit/decorators.js';
import { colourName, isLight } from '../utils/colour.js';
import { isForFocused } from '../utils/focus-origin.js';
import { moved } from '../utils/palettes.js';
import { SwatchDrag } from './swatch-drag.js';

const tick = svg`<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7"/></svg>`;
/** It will open its menu. */
const dots = svg`<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="3" cy="8" r="1.5"/><circle cx="8" cy="8" r="1.5"/><circle cx="13" cy="8" r="1.5"/></svg>`;

const FLASH_MS = 900;

/**
 * Colours to take one from, by a press (`take`, with the colour). They are one
 * stop for Tab, from which arrow keys go on. Those keys, Enter, Space and
 * Delete are theirs only where Tab or the like brought the focus here: after a
 * press they go where they went before, on in the text or to what is selected.
 *
 * Of a palette that can be changed (`arranges`) it also says what is to become
 * of one, which it doesn't do itself: `arrange` with the places it goes `from`
 * and `to`, by dragging it or Alt with an arrow key, `remove` and `open-menu`
 * with its place.
 */
@customElement('colour-swatches')
export class ColourSwatches extends LitElement {
  static override styles = css`
    :host {
      --swatch: 28px;
      --target: 28px;
      --gap: 1.5px;
      display: block;
    }

    /* In the phone's sheet beside its button: as large as they were. */
    :host([size='small']) {
      --swatch: 24px;
      --target: 24px;
      --gap: 2px;
    }

    .grid {
      position: relative;
      display: grid;
      grid-template-columns: repeat(auto-fill, var(--target));
      gap: var(--gap);
      user-select: none;
      -webkit-user-select: none;
      -webkit-touch-callout: none;
    }

    button {
      display: flex;
      align-items: center;
      justify-content: center;
      width: var(--target);
      height: var(--target);
      margin: 0;
      padding: 0;
      border: none;
      background: none;
      cursor: pointer;
      touch-action: manipulation;
      -webkit-tap-highlight-color: transparent;
    }

    span {
      display: flex;
      align-items: center;
      justify-content: center;
      box-sizing: border-box;
      width: var(--swatch);
      height: var(--swatch);
      border-radius: 4px;
      box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.18);
      forced-color-adjust: none;
    }

    @media (hover: hover) {
      button:hover span {
        box-shadow: inset 0 0 0 2px #999;
      }
    }

    /* The colour there is now. */
    button[aria-pressed='true'] span {
      box-shadow: inset 0 0 0 2px #5b8cf7, inset 0 0 0 3px #fff;
    }

    button:focus-visible {
      position: relative;
      z-index: 1;
      outline: none;
    }

    button:focus-visible span,
    .flash span {
      outline: 2px solid #fff;
      outline-offset: 1px;
      box-shadow: 0 0 0 1px #000;
    }

    .flash {
      position: relative;
      z-index: 1;
    }

    .flash span {
      animation: flash 0.15s 4 alternate ease-in-out;
    }

    @keyframes flash {
      to {
        scale: 1.25;
      }
    }

    /* Where the one that is held would go. */
    .place span {
      background: none !important;
      box-shadow: inset 0 0 0 1px #888;
    }

    .held {
      position: absolute;
      z-index: 2;
      margin: calc(var(--swatch) / -2);
      scale: 1.2;
      box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.4), 0 3px 8px rgba(0, 0, 0, 0.6);
      pointer-events: none;
    }

    .grid:has(.held) button {
      cursor: grabbing;
    }

    @media (prefers-reduced-motion: reduce) {
      .flash span {
        animation: none;
      }
    }

    /* (What is touched here gets the rest of that touch, and the tick goes as its colour is picked up.) */
    svg {
      width: 14px;
      height: 14px;
      pointer-events: none;
    }

    @media (pointer: coarse) {
      :host(:not([size='small'])) {
        --swatch: 36px;
        --target: 44px;
        --gap: 0px;
      }
    }
  `;

  @property({ attribute: false }) colours: readonly string[] = [];
  /** What they are called, where they have names of their own. */
  @property({ attribute: false }) names: readonly (string | undefined)[] = [];
  @property() present = '';
  @property({ reflect: true }) size: 'small' | 'normal' = 'normal';
  @property({ type: Boolean }) arranges = false;
  /** A press opens the menu in place of taking the colour. */
  @property({ type: Boolean }) editing = false;
  /** Which of them the keyboard is at. */
  @state() private _at: number | null = null;
  @state() private _flashing: number | null = null;
  @query('.grid') private _grid!: HTMLElement;
  private _flashTimer = 0;

  private _drag = new SwatchDrag({
    grid: () => this._grid,
    buttons: () => this._buttons,
    take: at => this._take(at),
    openMenu: at => this._tell('open-menu', at),
    arrange: (from, to) => this._tell('arrange', { from, to }),
    requestUpdate: () => this.requestUpdate(),
  });

  override willUpdate(changed: PropertyValues<this>) {
    // Changed under the hand that has one of them.
    if (changed.has('colours')) this._drag.cancel();
  }

  override disconnectedCallback() {
    super.disconnectedCallback();
    this._drag.cancel();
    clearTimeout(this._flashTimer);
  }

  private get _buttons(): HTMLButtonElement[] {
    return [...this.renderRoot.querySelectorAll('button')];
  }

  /** The one that Tab goes to. */
  private get _stop(): number {
    return this._at !== null && this._at < this.colours.length ? this._at : Math.max(0, this.colours.indexOf(this.present));
  }

  /** The button of one of them. */
  buttonAt(at: number): HTMLElement | undefined {
    return this._buttons[at];
  }

  /** Brings the keyboard to one, or to the last if there are fewer now. False where there is none. */
  focusAt(at: number): boolean {
    const button = this.buttonAt(Math.min(at, this.colours.length - 1));
    button?.focus();
    return button !== undefined;
  }

  /** Brings one into view. */
  show(at: number) {
    this.buttonAt(at)?.scrollIntoView({ block: 'nearest' });
  }

  /** Shows which one it is. */
  flash(at: number) {
    this.show(at);
    clearTimeout(this._flashTimer);
    this._flashing = at;
    this._flashTimer = window.setTimeout(() => { this._flashing = null; }, FLASH_MS);
  }

  private _tell(type: string, detail: unknown) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }

  private _take(at: number) {
    if (this.editing) this._tell('open-menu', at);
    else this._tell('take', this.colours[at]);
  }

  /** Whose an event is. */
  private _whose(e: Event): number {
    const path = e.composedPath();
    return this._buttons.findIndex(button => path.includes(button));
  }

  private _onClick = (e: Event) => {
    const at = this._whose(e);
    if (at >= 0) this._take(at);
  };

  private _onFocus = (e: Event) => {
    const at = this._whose(e);
    if (at >= 0) this._at = at;
  };

  private _onContextMenu = (e: MouseEvent) => {
    if (!this.arranges) return;
    e.preventDefault();
    // By touch it is a hold here. (Not every browser says what an event was made with.)
    const { pointerType = '' } = e as PointerEvent, madeWith = pointerType || this._drag.pressedWith, at = this._whose(e);
    if (madeWith === 'touch' || (madeWith === 'pen' && e.button !== 2)) return;
    this._drag.cancel();
    if (at >= 0) this._tell('open-menu', at);
  };

  private _onKey = (e: KeyboardEvent) => {
    if (!isForFocused(e) || e.ctrlKey || e.metaKey) return;
    const buttons = this._buttons, at = this._whose(e), to = this._goal(e.key, at, buttons);
    // (Alt with Backspace fills what is selected.)
    const isRemoval = e.key === 'Delete' || (e.key === 'Backspace' && !e.altKey), opensMenu = e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey);
    if (to === null && !isRemoval && e.key !== 'Enter' && e.key !== ' ' && !(opensMenu && this.arranges)) return;
    // They end here, also where nothing comes of them.
    e.stopPropagation();
    // The browser presses a button by these.
    if (e.key === 'Enter' || e.key === ' ') return;
    // (Alt with an arrow leaves the page otherwise.)
    e.preventDefault();
    if (to !== null && !e.altKey) buttons[to]?.focus();
    if (!this.arranges) return;
    if (opensMenu) this._tell('open-menu', at);
    // (Held down, it would empty the palette.)
    else if (isRemoval && !e.repeat) this._tell('remove', at);
    else if (to !== null && e.altKey && to !== at) this._tell('arrange', { from: at, to });
  };

  /** Where a key goes to from the one at `at`; null for another key. */
  private _goal(key: string, at: number, buttons: readonly HTMLElement[]): number | null {
    const last = buttons.length - 1;
    switch (key) {
      case 'ArrowLeft': return Math.max(0, at - 1);
      case 'ArrowRight': return Math.min(last, at + 1);
      case 'Home': return 0;
      case 'End': return last;
      case 'ArrowUp':
      case 'ArrowDown': {
        // As many as there are in a row.
        const top = buttons[0].offsetTop, next = buttons.findIndex(b => b.offsetTop > top), row = next < 0 ? buttons.length : next;
        const to = at + (key === 'ArrowUp' ? -row : row);
        return to < 0 || to > last ? at : to;
      }
    }
    return null;
  }

  private _renderSwatch(at: number, i: number, isPlace: boolean, isStop: boolean) {
    const hex = this.colours[at], name = this.names[at], isPresent = hex === this.present;
    return html`
      <button
        type="button"
        class=${isPlace ? 'place' : i === this._flashing ? 'flash' : ''}
        title=${name ? `${name} (${hex})` : hex}
        aria-label=${`${name ?? colourName(hex)}, ${hex}`}
        aria-pressed=${String(isPresent)}
        aria-keyshortcuts=${this.arranges ? 'Alt+ArrowLeft Alt+ArrowRight Delete Shift+F10' : nothing}
        tabindex=${isStop ? '0' : '-1'}
      ><span style="background:${hex};color:${isLight(hex) ? '#000' : '#fff'}">${isPresent && !isPlace ? tick : nothing}</span></button>
    `;
  }

  private _renderHeld() {
    const { held } = this._drag;
    if (!held) return nothing;
    const hex = this.colours[held.from];
    return html`<span class="held" style="left:${held.x}px;top:${held.y}px;background:${hex};color:${isLight(hex) ? '#000' : '#fff'}">${held.isRipe ? dots : nothing}</span>`;
  }

  override render() {
    const { held } = this._drag, places = this.colours.map((_, i) => i), order = held ? moved(places, held.from, held.to) : places;
    const drag = this.arranges ? this._drag : null, stop = this._stop;
    return html`
      <div class="grid" @click=${this._onClick} @keydown=${this._onKey} @focusin=${this._onFocus} @contextmenu=${this._onContextMenu}
        @pointerdown=${drag?.onPointerDown} @pointermove=${drag?.onPointerMove} @pointerup=${drag?.onPointerUp} @pointercancel=${drag?.onPointerCancel}
        >${order.map((at, i) => this._renderSwatch(at, i, held?.to === i, i === stop))}${this._renderHeld()}</div>
    `;
  }

  override firstUpdated() {
    this._grid.addEventListener('click', this._drag.onClick, true);
    this._grid.addEventListener('touchmove', this._drag.onTouchMove, { passive: false });
    this._grid.addEventListener('touchend', this._drag.onTouchEnd, { passive: false });
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'colour-swatches': ColourSwatches;
  }
}
