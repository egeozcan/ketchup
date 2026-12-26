import { LitElement, css, html, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { degreesText, viewText } from '../utils/view-turning.js';
import { isUpright, type View } from '../utils/view.js';

/**
 * Says on the canvas that the page is turned or mirrored, with a needle that
 * points to its top; there only while it is. Pressing it fires `upright`.
 */
@customElement('view-badge')
export class ViewBadge extends LitElement {
  static override styles = css`
    button {
      display: flex;
      align-items: center;
      gap: 0.375rem;
      box-sizing: border-box;
      height: 32px;
      margin: 0;
      padding: 0 0.625rem 0 0.5rem;
      border: 1px solid #555;
      border-radius: 0.5rem;
      background: rgba(30, 30, 30, 0.92);
      color: #ddd;
      font: 0.8125rem system-ui, -apple-system, sans-serif;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      cursor: pointer;
      touch-action: manipulation;
      user-select: none;
      -webkit-user-select: none;
    }

    button:hover {
      color: #fff;
    }

    svg {
      flex: none;
    }

    @media (pointer: coarse) {
      button {
        height: 44px;
        padding: 0 0.875rem 0 0.75rem;
      }
    }
  `;

  @state() private _lies: Pick<View, 'angle' | 'mirrored'> = { angle: 0, mirrored: false };

  /** The canvas says how the page lies, on each frame of a turn. Returns whether that is another way. */
  show({ angle, mirrored }: View): boolean {
    if (angle === this._lies.angle && mirrored === this._lies.mirrored) return false;
    this._lies = { angle, mirrored };
    return true;
  }

  override render() {
    const { angle, mirrored } = this._lies;
    if (isUpright(this._lies)) return nothing;
    const says = [angle === 0 ? '' : degreesText(angle), mirrored ? 'Mirrored' : ''].filter(Boolean).join(', ');
    // The focus stays where it was, as with the chip: in text being typed, say.
    return html`
      <button
        type="button"
        title="Turn the view upright (5)"
        aria-label=${`${viewText(this._lies)}. Turn upright`}
        @mousedown=${(e: Event) => e.preventDefault()}
        @click=${() => this.dispatchEvent(new CustomEvent('upright'))}
      >
        <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
          <circle cx="10" cy="10" r="9" fill="none" stroke="#888" stroke-width="1"/>
          <g transform=${`rotate(${angle} 10 10)`}><path d="M10 2.5l3 7.5h-6z" fill="#ff8a80"/><path d="M10 17.5l3-7.5h-6z" fill="#ddd"/></g>
        </svg>
        <span>${says}</span>
      </button>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'view-badge': ViewBadge;
  }
}
