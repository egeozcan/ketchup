import { LitElement, css, html, nothing } from 'lit';
import { customElement, property } from 'lit/decorators.js';

/**
 * A ring that turns while the page can do nothing else: the browser moves
 * what only a transform moves, or fades, by itself.
 */
export const ringStyles = css`
  .ring {
    flex: none;
    box-sizing: border-box;
    width: 1.125rem;
    height: 1.125rem;
    border: 2.5px solid rgba(255, 255, 255, 0.3);
    border-top-color: #fff;
    border-radius: 50%;
    animation: turn 0.9s linear infinite;
    will-change: transform;
  }
  @keyframes turn {
    to { transform: rotate(1turn); }
  }
  @media (prefers-reduced-motion: reduce) {
    .ring {
      animation: none;
    }
  }
`;

export const ring = html`<span class="ring" aria-hidden="true"></span>`;

/** Says in the middle of the canvas what is being done that takes long (`LongWork`). */
@customElement('busy-sign')
export class BusySign extends LitElement {
  static override styles = [ringStyles, css`
    :host {
      position: absolute;
      inset: 0;
      /* Over a phone's sheets, from which layers are merged. */
      z-index: 310;
      display: flex;
      align-items: center;
      justify-content: center;
      pointer-events: none;
    }
    .sign {
      display: flex;
      align-items: center;
      gap: 0.625rem;
      padding: 0.625rem 1.125rem 0.625rem 0.75rem;
      border-radius: 2rem;
      background: rgba(20, 20, 20, 0.92);
      box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.25), 0 6px 24px rgba(0, 0, 0, 0.45);
      color: #fff;
      font-size: 0.9375rem;
      white-space: nowrap;
      /* What is done sooner than it looked goes by without a flash. (Not by a delay, after which Safari would have the busy page begin it.) */
      animation: come 0.3s both;
      will-change: opacity;
    }
    @keyframes come {
      0%, 50% { opacity: 0; }
    }
  `];

  /** What it says; null while nothing is being done. */
  @property({ attribute: false }) says: string | null = null;

  override render() {
    // (There all the time, or a screen reader wouldn't hear of what comes into it.)
    return html`<div role="status">${this.says === null ? nothing : html`<span class="sign">${ring}${this.says}</span>`}</div>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'busy-sign': BusySign;
  }
}
