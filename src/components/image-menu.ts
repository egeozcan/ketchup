import { LitElement, html, css } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { ContextConsumer } from '@lit/context';
import { drawingContext } from '../contexts/drawing-context.js';
import { IMAGE_COMMANDS, type ImageCommand } from './image-commands.js';
import { focusEditor, keyIsForEditorOf } from '../utils/focus-editor.js';
import { markDismissingPress } from '../utils/dismissing-press.js';

/** The desktop bar's document size, a button that opens what can be done to the whole image. */
@customElement('image-menu')
export class ImageMenu extends LitElement {
  static override styles = css`
    :host {
      position: relative;
      display: inline-flex;
    }
    .trigger {
      display: flex;
      align-items: center;
      gap: 0.375rem;
      height: 2rem;
      padding: 0 0.5rem;
      background: #2a2a2a;
      border: 1px solid #555;
      border-radius: 0.375rem;
      color: #ddd;
      font: inherit;
      font-size: 0.8125rem;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      cursor: pointer;
    }
    .trigger:hover:enabled,
    .trigger.open {
      border-color: #888;
    }
    .trigger:disabled {
      color: #888;
      cursor: default;
    }
    .trigger:focus-visible {
      outline: 2px solid #5b8cf7;
      outline-offset: 1px;
    }
    .chevron {
      font-size: 0.625rem;
      color: #888;
    }
    .menu {
      position: absolute;
      top: 100%;
      left: 0;
      z-index: 100;
      box-sizing: border-box;
      min-width: 13rem;
      margin-top: 0.25rem;
      padding: 0.25rem;
      background: #3a3a3a;
      border: 1px solid #555;
      border-radius: 0.5rem;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.4);
    }
    .heading {
      padding: 0.375rem 0.5rem 0.25rem;
      color: #999;
      font-size: 0.6875rem;
      font-weight: 600;
      letter-spacing: 0.04em;
      text-transform: uppercase;
    }
    .divider {
      height: 1px;
      margin: 0.25rem;
      background: #505050;
    }
    .item {
      display: flex;
      align-items: center;
      gap: 0.625rem;
      width: 100%;
      min-height: 2rem;
      padding: 0 0.625rem 0 0.5rem;
      border: none;
      border-radius: 0.25rem;
      background: none;
      color: #ddd;
      font: inherit;
      font-size: 0.8125rem;
      text-align: left;
      white-space: nowrap;
      cursor: pointer;
    }
    .item svg {
      flex: none;
      color: #aaa;
    }
    .item:hover,
    .item:focus {
      background: #505050;
      color: #fff;
      outline: none;
    }
    .item:focus-visible {
      outline: 2px solid #5b8cf7;
      outline-offset: -2px;
    }
    @media (pointer: coarse) {
      .item {
        min-height: 2.75rem;
      }
    }
  `;

  @state() private _open = false;

  private _ctx = new ContextConsumer(this, { context: drawingContext, subscribe: true });

  private get _trigger(): HTMLButtonElement | null {
    return this.renderRoot.querySelector('.trigger');
  }

  private get _items(): HTMLButtonElement[] {
    return [...this.renderRoot.querySelectorAll<HTMLButtonElement>('.item')];
  }

  override willUpdate() {
    // Another tab took the project, or a document is being opened.
    if (this._open && this._ctx.value?.imageEditable === false) this._hide();
  }

  override disconnectedCallback() {
    super.disconnectedCallback();
    this._hide();
  }

  private _show(focus: 'first' | 'last' = 'first') {
    if (this._open) return;
    this._open = true;
    document.addEventListener('pointerdown', this._onOutsidePointer, true);
    document.addEventListener('keydown', this._onEscape, true);
    void this.updateComplete.then(() => this._items.at(focus === 'first' ? 0 : -1)?.focus());
  }

  private _hide() {
    if (!this._open) return;
    this._open = false;
    document.removeEventListener('pointerdown', this._onOutsidePointer, true);
    document.removeEventListener('keydown', this._onEscape, true);
  }

  private _onOutsidePointer = (e: PointerEvent) => {
    if (e.composedPath().includes(this)) return;
    markDismissingPress(e);
    this._hide();
  };

  /** Escape closes the menu wherever focus is, and only that (the app would also cancel a float). */
  private _onEscape = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !keyIsForEditorOf(this, e)) return;
    e.stopPropagation();
    // Nor (preventDefault) a host dialog's close request.
    e.preventDefault();
    this._hide();
    this._trigger?.focus();
  };

  private _onTriggerKeydown(e: KeyboardEvent) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    e.stopPropagation();
    this._show(e.key === 'ArrowDown' ? 'first' : 'last');
  }

  private _onMenuKeydown(e: KeyboardEvent) {
    if (e.key === 'Tab') {
      // On from the button, since the item goes.
      this._trigger?.focus();
      this._hide();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const items = this._items;
    const at = items.indexOf(this.shadowRoot!.activeElement as HTMLButtonElement);
    let to: number | null = null;
    if (e.key === 'ArrowDown') to = (at + 1) % items.length;
    else if (e.key === 'ArrowUp') to = (at <= 0 ? items.length : at) - 1;
    else if (e.key === 'Home') to = 0;
    else if (e.key === 'End') to = items.length - 1;
    else if (e.key.length === 1 && e.key !== ' ') {
      // The next item starting with that letter.
      const letter = e.key.toLowerCase();
      const next = [...items.slice(at + 1), ...items.slice(0, at + 1)]
        .find(item => item.textContent!.trim().toLowerCase().startsWith(letter));
      if (next) to = items.indexOf(next);
    } else if (e.key !== 'Enter' && e.key !== ' ') {
      return;
    }
    // In the menu these are its keys, not the app's shortcuts.
    e.stopPropagation();
    if (to === null) return;
    e.preventDefault();
    items[to]?.focus();
  }

  private _choose(e: MouseEvent, id: ImageCommand) {
    this._hide();
    // By key, back to the button, to go on from there; by mouse, to the
    // editor. (A dialog takes focus next, and gives it to the editor.)
    if (e.detail === 0 || !focusEditor(this)) this._trigger?.focus();
    this._ctx.value?.imageCommand?.(id);
  }

  override render() {
    const ctx = this._ctx.value;
    if (!ctx) return html``;
    return html`
      <button
        class="trigger ${this._open ? 'open' : ''}"
        title="Image size, rotate and flip"
        aria-label="Image size, rotate and flip"
        aria-describedby="size"
        aria-haspopup="menu"
        aria-expanded=${this._open ? 'true' : 'false'}
        ?disabled=${ctx.imageEditable === false}
        @click=${() => { if (this._open) this._hide(); else this._show(); }}
        @keydown=${this._onTriggerKeydown}
      >
        <span id="size">${ctx.state.documentWidth} \u00d7 ${ctx.state.documentHeight}</span>
        <span class="chevron" aria-hidden="true">&#9660;</span>
      </button>
      ${this._open ? html`
        <div class="menu" role="menu" aria-label="Whole image" @keydown=${this._onMenuKeydown}>
          <div class="heading" aria-hidden="true">Whole image</div>
          ${IMAGE_COMMANDS.map(({ id, label, icon }) => html`
            ${id === 'rotate-left' || id === 'flip-horizontal' ? html`<div class="divider" role="separator"></div>` : ''}
            <button class="item" role="menuitem" tabindex="-1" @click=${(e: MouseEvent) => this._choose(e, id)}
            >${icon}${label}</button>
          `)}
        </div>
      ` : ''}
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'image-menu': ImageMenu;
  }
}
