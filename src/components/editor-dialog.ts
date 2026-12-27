import { LitElement, html, css, nothing, type TemplateResult } from 'lit';
import { state } from 'lit/decorators.js';
import { live } from 'lit/directives/live.js';
import { focusEditor } from '../utils/focus-editor.js';
import { unlessDropped } from '../utils/before-long-work.js';
import { ring, ringStyles } from './busy-sign.js';

/** Why what a form asks for can't be done, or null once it is, which for something long is yet to come. */
export type Refusal = string | null | Promise<string | null>;

/**
 * A modal form of the editor's own (sizes for the image, the canvas or a new
 * project): a titled `<dialog>` in the editor's shadow tree whose body scrolls
 * between a fixed heading and fixed buttons, so these stay in reach on short
 * screens, and which sits at the bottom of a phone's. Escape or Cancel closes
 * it, Enter applies it from anywhere but a button, its keys are never the
 * app's shortcuts, and focus goes back to the editor.
 */
export abstract class EditorDialog extends LitElement {
  static dialogStyles = css`
    ${ringStyles}
    dialog {
      box-sizing: border-box;
      width: var(--dialog-width, 26rem);
      max-width: calc(100vw - 32px);
      max-height: calc(100vh - 32px);
      max-height: calc(100dvh - 32px);
      background: #2a2a2a;
      color: #ddd;
      color-scheme: dark;
      border: 1px solid #555;
      border-radius: 10px;
      padding: 0;
      box-shadow: 0 12px 40px rgba(0, 0, 0, 0.55);
      font-family: system-ui, -apple-system, sans-serif;
      font-size: 0.875rem;
      line-height: 1.4;
    }
    dialog[open] {
      display: flex;
      flex-direction: column;
    }
    dialog::backdrop {
      background: rgba(0, 0, 0, 0.5);
    }
    dialog:focus {
      outline: none;
    }
    header {
      flex: none;
      padding: 1rem 1.25rem 0;
    }
    h2 {
      margin: 0;
      font-size: 1.0625rem;
      font-weight: 600;
      color: #f0f0f0;
    }
    .subtitle {
      margin: 0.125rem 0 0;
      color: #aaa;
      font-size: 0.8125rem;
    }
    .body {
      flex: 1 1 auto;
      min-height: 0;
      overflow-y: auto;
      overscroll-behavior: contain;
      padding: 1rem 1.25rem;
      display: flex;
      flex-direction: column;
      gap: 1rem;
    }
    footer {
      flex: none;
      display: flex;
      justify-content: flex-end;
      gap: 0.5rem;
      padding: 0.75rem 1.25rem;
      border-top: 1px solid #3d3d3d;
    }
    button {
      font: inherit;
    }
    footer button {
      min-height: 2.25rem;
      padding: 0 1rem;
      border-radius: 6px;
      border: 1px solid #555;
      background: #3a3a3a;
      color: #e0e0e0;
      font-size: 0.8125rem;
      cursor: pointer;
    }
    footer button:hover {
      background: #4a4a4a;
    }
    footer button.primary {
      background: #5b8cf7;
      border-color: #5b8cf7;
      color: #fff;
    }
    footer button.primary:hover {
      background: #4a7be6;
    }
    footer button[aria-disabled='true'] {
      opacity: 0.5;
      cursor: default;
    }
    /* While what it asked for is done it is the sign of that, and nothing in it can be used. */
    footer button.primary.working {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 0.5rem;
      opacity: 1;
    }
    .body[aria-disabled='true'] {
      opacity: 0.6;
    }
    .said {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
    button:focus-visible,
    input:focus-visible,
    .choice:has(:focus-visible) {
      outline: 2px solid #8bb0ff;
      outline-offset: 1px;
    }
    .choice input:focus-visible {
      outline: none;
    }

    .field-label,
    .group-label {
      display: block;
      margin-bottom: 0.3125rem;
      color: #aaa;
      font-size: 0.75rem;
    }
    input[type='text'],
    input[type='number'] {
      box-sizing: border-box;
      width: 100%;
      min-height: 2.125rem;
      background: #1e1e1e;
      border: 1px solid #555;
      border-radius: 6px;
      color: #eee;
      padding: 0 0.5rem;
      font: inherit;
    }
    input[aria-invalid='true'] {
      border-color: #ff8a8a;
    }
    .size-row {
      display: flex;
      align-items: flex-end;
      gap: 0.5rem;
    }
    .size-row > label {
      flex: 1 1 0;
      min-width: 0;
    }
    .size-row .times,
    .size-row .unit {
      line-height: 2.125rem;
      color: #888;
    }
    .swap {
      flex: none;
      display: flex;
      align-items: center;
      justify-content: center;
      width: 2.125rem;
      height: 2.125rem;
      padding: 0;
      border: none;
      border-radius: 6px;
      background: none;
      color: #aaa;
      cursor: pointer;
    }
    .swap:hover {
      background: #3a3a3a;
      color: #eee;
    }
    .error {
      margin: 0.375rem 0 0;
      color: #ff9d9d;
      font-size: 0.8125rem;
    }
    .chips {
      display: flex;
      flex-wrap: wrap;
      gap: 0.375rem;
    }
    .chip {
      min-height: 1.875rem;
      padding: 0 0.625rem;
      border: 1px solid #555;
      border-radius: 6px;
      background: #3a3a3a;
      color: #ddd;
      font-size: 0.8125rem;
      white-space: nowrap;
      cursor: pointer;
    }
    .chip:hover {
      background: #4a4a4a;
    }
    .chip:disabled {
      opacity: 0.45;
      cursor: default;
    }
    .chip.active {
      border-color: #5b8cf7;
      background: #2f3d5e;
      color: #fff;
    }
    input[type='checkbox'],
    input[type='radio'] {
      accent-color: #5b8cf7;
      width: 1rem;
      height: 1rem;
      margin: 0;
      flex: none;
    }
    .choices {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 0.5rem;
    }
    .choice {
      display: flex;
      align-items: flex-start;
      gap: 0.5rem;
      padding: 0.5rem 0.625rem;
      border: 1px solid #555;
      border-radius: 6px;
      cursor: pointer;
    }
    .choice:hover {
      border-color: #888;
    }
    .choice.active {
      border-color: #5b8cf7;
      background: #2f3d5e;
    }
    .choice input {
      margin-top: 0.1875rem;
    }
    .fill-choice {
      align-items: center;
    }
    .fill-choice input {
      margin-top: 0;
    }
    .choice small {
      display: block;
      color: #aaa;
      font-size: 0.75rem;
    }
    .choice.active small {
      color: #c3cce0;
    }
    .result {
      margin: 0;
      color: #aaa;
      font-size: 0.8125rem;
    }
    .result strong {
      color: #eee;
      font-weight: 600;
    }
    .bar {
      height: 0.375rem;
      overflow: hidden;
      border-radius: 0.1875rem;
      background: #1e1e1e;
    }
    .bar div {
      height: 100%;
      border-radius: inherit;
      background: #5b8cf7;
      /* No transition: each new number would begin it anew, and the bar stay behind until the last. */
    }

    @media (max-width: 800px), (max-height: 500px), (pointer: coarse) {
      footer button,
      .chip,
      input[type='text'],
      input[type='number'] {
        min-height: 2.75rem;
      }
      .choice {
        box-sizing: border-box;
        min-height: 2.75rem;
      }
      .size-row .times,
      .size-row .unit {
        line-height: 2.75rem;
      }
      .chip {
        min-width: 2.75rem;
      }
      .swap {
        width: 2.75rem;
        height: 2.75rem;
      }
      /* Below 16px, iOS zooms the page to a focused field. */
      input[type='text'],
      input[type='number'] {
        font-size: 1rem;
      }
    }
    /* A sheet at the bottom of a phone held upright. */
    @media (max-width: 600px) and (min-height: 501px) {
      dialog {
        width: 100%;
        max-width: none;
        margin: auto 0 0;
        border-radius: 14px 14px 0 0;
        border-width: 1px 0 0;
      }
      footer {
        padding-bottom: calc(0.75rem + env(safe-area-inset-bottom));
      }
      footer button {
        flex: 1;
        font-size: 0.9375rem;
      }
    }
    @media (max-height: 500px) {
      dialog {
        max-height: calc(100vh - 12px);
        max-height: calc(100dvh - 12px);
      }
      header {
        padding-top: 0.625rem;
      }
      .body {
        padding-top: 0.625rem;
        padding-bottom: 0.625rem;
      }
      footer {
        padding-top: 0.375rem;
        padding-bottom: 0.375rem;
      }
    }
  `;

  /** Asking. */
  @state() private _open = false;
  /** Why applying it failed. */
  @state() protected _failure: string | null = null;
  /** What it asked for is being done. */
  @state() private _working = false;

  /** Whether it is on screen, waiting for an answer. */
  get open(): boolean {
    return this._open;
  }

  /** Closes it without doing anything (what it was about went away). */
  dismiss() {
    this._close();
  }

  /** What the first field (or button) to take focus matches. */
  protected abstract readonly _firstField: string;
  /** Does what the form says and closes it, or says why it can't. */
  protected abstract _apply(): void;

  /** Whether it has a use of its own for a key, wherever in it that was pressed, which it does then. */
  protected _takesKey(_e: KeyboardEvent): boolean {
    return false;
  }

  /** Closes it, or says why that couldn't be done. If the answer is yet to come it stands as it is until then. */
  protected async _conclude(answer: Refusal) {
    if (answer instanceof Promise) {
      this._working = true;
      try {
        answer = await answer;
      } catch (err) {
        unlessDropped(err);
        return;
      } finally {
        this._working = false;
      }
    }
    this._failure = answer;
    if (answer === null) this._close();
  }

  protected _show() {
    this._failure = null;
    this._open = true;
    void this.updateComplete.then(() => {
      const dialog = this._dialog;
      if (!dialog || !this._open) return;
      if (!this.isConnected) { this._open = false; return; }
      if (!dialog.open) dialog.showModal();
      this._fitAboveKeyboard();
      window.visualViewport?.addEventListener('resize', this._fitAboveKeyboard);
      this._takeFocus();
    });
  }

  /** Begins at the top, as it opens or shows something else. */
  protected _takeFocus() {
    this.renderRoot.querySelector('.body')?.scrollTo?.(0, 0);
    // On touch, a focused field brings up the keyboard, over the choices
    // that may be all that is wanted: the dialog itself takes focus.
    const first = this.renderRoot.querySelector<HTMLInputElement>(this._firstField);
    if (first && !window.matchMedia?.('(pointer: coarse)')?.matches) {
      first.focus();
      first.select?.();
    } else {
      this._dialog?.focus();
    }
  }

  /** Escape was pressed. */
  protected _cancel() {
    this._close();
  }

  protected _close() {
    if (!this._open) return;
    this._open = false;
    window.visualViewport?.removeEventListener('resize', this._fitAboveKeyboard);
    const dialog = this._dialog;
    const hadFocus = !!dialog && !!this.shadowRoot?.activeElement;
    if (dialog?.open) dialog.close();
    if (hadFocus) focusEditor(this);
  }

  private get _dialog(): HTMLDialogElement | null {
    return this.renderRoot.querySelector('dialog');
  }

  /** Keeps it, buttons included, above an on-screen keyboard, which covers the page rather than resizing it. */
  private _fitAboveKeyboard = () => {
    const dialog = this._dialog;
    const view = window.visualViewport;
    if (!dialog || !view) return;
    const covered = window.innerHeight - view.height * view.scale;
    const keyboard = covered > 80 && view.scale === 1;
    dialog.style.maxHeight = keyboard ? `${Math.floor(view.height - 8)}px` : '';
    dialog.style.marginBottom = keyboard ? `${Math.ceil(covered)}px` : '';
  };

  override disconnectedCallback() {
    super.disconnectedCallback();
    // Moved in the DOM, a modal comes back neither modal nor in view.
    this._close();
  }

  private _onKeydown = (e: KeyboardEvent) => {
    // Typed here, a key is no shortcut of the app's or its host's.
    e.stopPropagation();
    if (this._takesKey(e)) e.preventDefault();
    if (e.key !== 'Enter') return;
    // A held key (from the menu that opened it, say) presses nothing, a focused button included.
    if (e.repeat) e.preventDefault();
    // Nor does one that ends an IME composition; Safari sends that one after the composition, as key 229.
    if (e.repeat || e.isComposing || e.keyCode === 229) return;
    const target = e.composedPath()[0] as HTMLElement;
    // A button does its own thing, and so does what unfolds a part; a radio's is done by selecting it.
    if (target.localName === 'summary' || (target instanceof HTMLButtonElement && target.getAttribute('role') !== 'radio')) return;
    e.preventDefault();
    this._goAhead();
  };

  /** Not once more while it is being done, nor when that has just closed it. */
  private _goAhead() {
    if (this._open && !this._working) this._apply();
  }

  /** White or transparent, under `label`. */
  protected _renderFill(label: string, chosen: 'white' | 'transparent', choose: (fill: 'white' | 'transparent') => void) {
    const choice = (value: 'white' | 'transparent', name: string) => html`
      <label class="choice fill-choice ${chosen === value ? 'active' : ''}">
        <input type="radio" name="fill" .checked=${live(chosen === value)} @change=${() => choose(value)} />
        <span>${name}</span>
      </label>`;
    return html`<div role="radiogroup" aria-labelledby="fill-label">
      <span id="fill-label" class="group-label">${label}</span>
      <div class="choices">
        ${choice('white', 'White')}
        ${choice('transparent', 'Transparent')}
      </div>
    </div>`;
  }

  /** Between a width and a height field: turns the size on its side. */
  protected _renderSwap(swap: () => void) {
    return html`<button type="button" class="swap" aria-label="Swap width and height" title="Swap width and height" @click=${swap}>
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 4L3 8l4 4M3 8h18M17 12l4 4-4 4M21 16H3"/></svg>
    </button>`;
  }

  /** How far something is that takes long. */
  protected _renderBar(label: string, share: number) {
    return html`
      <div class="bar" role="progressbar" aria-label=${label} aria-valuemin="0" aria-valuemax="100" aria-valuenow=${Math.round(share * 100)}>
        <div style="width: ${share * 100}%"></div>
      </div>
    `;
  }

  /** The dialog around `body`; `apply` labels the button that goes ahead, or is all the buttons there are. `doing` is what that button says while it is done. */
  protected _renderDialog(title: string, subtitle: string | null, body: TemplateResult, apply: string | TemplateResult, doing = '') {
    const { _working: working } = this;
    return html`
      <dialog
        tabindex="-1"
        aria-labelledby="title"
        aria-describedby=${subtitle ? 'subtitle' : 'title'}
        @cancel=${(e: Event) => { e.preventDefault(); this._cancel(); }}
        @close=${(e: Event) => { if (this._open && !(e.target as HTMLDialogElement).open) this._close(); }}
        @keydown=${this._onKeydown}
      >
        ${this._open ? html`
          <header>
            <h2 id="title">${title}</h2>
            ${subtitle ? html`<p id="subtitle" class="subtitle">${subtitle}</p>` : ''}
          </header>
          <div class="body" aria-disabled=${working ? 'true' : nothing}>
            ${body}
            ${this._failure ? html`<p class="error" role="alert" style="margin:0">${this._failure}</p>` : ''}
          </div>
          <footer>
            ${typeof apply === 'string' ? html`
              <button type="button" class="cancel" aria-disabled=${working ? 'true' : nothing} @click=${() => this._close()}>Cancel</button>
              <button type="button" class="primary ${working ? 'working' : ''}" aria-disabled=${working ? 'true' : nothing}
                @click=${() => this._goAhead()}>${working ? html`${ring}${doing}` : apply}</button>
              <span class="said" role="status">${working ? doing : ''}</span>
            ` : apply}
          </footer>
        ` : ''}
      </dialog>
    `;
  }
}
