import { LitElement, html, css, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { ContextConsumer } from '@lit/context';
import { drawingContext } from '../contexts/drawing-context.js';
import { IMAGE_COMMANDS, imageCommandForKey, type ImageCommand } from './image-commands.js';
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
    .trigger svg {
      flex: none;
    }
    .word + .size {
      color: #aaa;
    }
    /* Where the bar is full, the picture says it alone, so that the bar stays on one row. */
    @media (max-width: 1080px) {
      .word {
        display: none;
      }
      .word + .size {
        color: inherit;
      }
    }
    .chevron {
      font-size: 0.625rem;
      color: #888;
    }
    @media (max-width: 1180px) {
      .chevron {
        display: none;
      }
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
    .item .label {
      flex: 1;
    }
    .item kbd {
      margin-left: 1rem;
      color: #999;
      font: inherit;
      font-size: 0.75rem;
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
    // The shortcuts it shows work in it too.
    const command = imageCommandForKey(e);
    if (command) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) this._run(command, true);
      return;
    }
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

  private _run(id: ImageCommand, byKey: boolean) {
    this._hide();
    // By key, back to the button, to go on from there; by mouse, to the
    // editor. (A dialog takes focus next, and gives it to the editor.)
    if (byKey || !focusEditor(this)) this._trigger?.focus();
    this._ctx.value?.imageCommand?.(id);
  }

  override render() {
    const ctx = this._ctx.value;
    if (!ctx) return html``;
    const size = `${ctx.state.documentWidth} \u00d7 ${ctx.state.documentHeight}`;
    return html`
      <button
        class="trigger ${this._open ? 'open' : ''}"
        title="Image: resize, rotate or flip it (Shift+H flips it)"
        aria-label=${`Image, ${size}: resize, rotate or flip it`}
        aria-haspopup="menu"
        aria-expanded=${this._open ? 'true' : 'false'}
        ?disabled=${ctx.imageEditable === false}
        @click=${() => { if (this._open) this._hide(); else this._show(); }}
        @keydown=${this._onTriggerKeydown}
      >
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M4 18l5-4 3 2.5 4-4.5 5 5"/></svg>
        <span class="word">Image</span>
        <span class="size">${size}</span>
        <span class="chevron" aria-hidden="true">&#9660;</span>
      </button>
      ${this._open ? html`
        <div class="menu" role="menu" aria-label="Whole image" @keydown=${this._onMenuKeydown}>
          <div class="heading" aria-hidden="true">Whole image</div>
          ${IMAGE_COMMANDS.map(({ id, label, shortcut, icon }) => html`
            ${id === 'rotate-left' || id === 'flip-horizontal' ? html`<div class="divider" role="separator"></div>` : ''}
            <button class="item" role="menuitem" tabindex="-1" aria-keyshortcuts=${shortcut ?? nothing} @click=${(e: MouseEvent) => this._run(id, e.detail === 0)}
            >${icon}<span class="label">${label}</span>${shortcut ? html`<kbd aria-hidden="true">${shortcut}</kbd>` : ''}</button>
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
