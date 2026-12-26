import { LitElement, html, css, svg, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { colourName, isLight } from '../utils/colour.js';
import { isForFocused } from '../utils/focus-origin.js';

/** Today's and every day's eighteen. */
export const BASIC_COLOURS: readonly string[] = [
  '#000000', '#ffffff', '#ff0000', '#ff6600', '#ffcc00',
  '#33cc33', '#0099ff', '#6633ff', '#cc33cc', '#996633',
  '#ff9999', '#ffcc99', '#ffff99', '#99ff99', '#99ccff',
  '#cc99ff', '#cccccc', '#666666',
];

const tick = svg`<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7"/></svg>`;

/**
 * Colours to take one from, by a press (`take`, with the colour). They are one
 * stop for Tab, from which arrow keys go on. Those keys, Enter, Space and
 * Delete are theirs only where Tab or the like brought the focus here: after a
 * press they go where they went before, on in the text or to what is selected.
 */
@customElement('colour-swatches')
export class ColourSwatches extends LitElement {
  static override styles = css`
    :host {
      --swatch: 28px;
      --target: 28px;
      display: grid;
      grid-template-columns: repeat(auto-fill, var(--target));
      gap: 1.5px;
    }

    /* In the phone's sheet beside its button: as large as they were. */
    :host([size='small']) {
      --swatch: 24px;
      --target: 24px;
      gap: 2px;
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

    button:focus-visible span {
      outline: 2px solid #fff;
      outline-offset: 1px;
      box-shadow: 0 0 0 1px #000;
    }

    svg {
      width: 14px;
      height: 14px;
    }

    @media (pointer: coarse) {
      :host(:not([size='small'])) {
        --swatch: 36px;
        --target: 44px;
        gap: 0;
      }
    }
  `;

  @property({ attribute: false }) colours: readonly string[] = [];
  @property() present = '';
  @property({ reflect: true }) size: 'small' | 'normal' = 'normal';
  /** Which of them the keyboard is at. */
  @state() private _at: number | null = null;

  /** The one that Tab goes to. */
  private get _stop(): number {
    return this._at !== null && this._at < this.colours.length ? this._at : Math.max(0, this.colours.indexOf(this.present));
  }

  private _onKey = (e: KeyboardEvent) => {
    if (!isForFocused(e) || e.ctrlKey || e.metaKey) return;
    const buttons = [...this.renderRoot.querySelectorAll('button')], at = buttons.indexOf(e.currentTarget as HTMLButtonElement);
    const to = this._goal(e.key, at, buttons);
    // (Alt with Backspace fills what is selected.)
    const isTheirs = to !== null || e.key === 'Enter' || e.key === ' ' || e.key === 'Delete' || (e.key === 'Backspace' && !e.altKey);
    if (!isTheirs) return;
    // They end here, also where nothing comes of them.
    e.stopPropagation();
    // The browser presses a button by these.
    if (e.key === 'Enter' || e.key === ' ') return;
    // (Alt with an arrow leaves the page otherwise.)
    e.preventDefault();
    if (to !== null && !e.altKey) buttons[to]?.focus();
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

  override render() {
    const stop = this._stop;
    return this.colours.map((hex, i) => {
      const isPresent = hex === this.present;
      return html`
        <button
          type="button"
          title=${hex}
          aria-label=${`${colourName(hex)}, ${hex}`}
          aria-pressed=${String(isPresent)}
          tabindex=${i === stop ? '0' : '-1'}
          @focus=${() => { this._at = i; }}
          @keydown=${this._onKey}
          @click=${() => this.dispatchEvent(new CustomEvent('take', { detail: hex }))}
        ><span style="background:${hex};color:${isLight(hex) ? '#000' : '#fff'}">${isPresent ? tick : nothing}</span></button>
      `;
    });
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'colour-swatches': ColourSwatches;
  }
}
