import { html } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { live } from 'lit/directives/live.js';
import { EditorDialog } from './editor-dialog.js';
import { documentPresets, type DocumentSize } from './document-presets.js';
import { LARGE_DOCUMENT_NOTE, isLargeDocument, sideError } from '../utils/document-transform.js';
import { MAX_NAME_LENGTH } from '../utils/project-contents.js';

/** Longest side offered for a new, blank project. */
const MAX_NEW_PROJECT_SIDE = 8192;

export interface NewProjectDefaults {
  /** A name no project has yet. */
  name: string;
  /** What "This screen" offers. */
  screen: DocumentSize;
  /** Whether that is the size to begin with (on a phone), rather than the first preset. */
  startWithScreen: boolean;
}

/** Asks for a new project's name and size (from the desktop's project list and the phone's More menu). */
@customElement('new-project-dialog')
export class NewProjectDialog extends EditorDialog {
  static override styles = [EditorDialog.dialogStyles];

  protected override readonly _firstField = '.new-project-name-input';

  @state() private _name = '';
  @state() private _width = '';
  @state() private _height = '';
  @state() private _background: 'white' | 'transparent' = 'white';
  private _defaults: NewProjectDefaults | null = null;
  /** The press under way is what brings the focus to the name. */
  private _focusingName = false;
  private _onCreate: (name: string, width: number, height: number, background: 'white' | 'transparent') => void = () => {};

  show(defaults: NewProjectDefaults, create: (name: string, width: number, height: number, background: 'white' | 'transparent') => void) {
    this._onCreate = create;
    this._defaults = defaults;
    this._name = defaults.name;
    this._background = 'white';
    this._setSize(defaults.startWithScreen ? defaults.screen : documentPresets[0]);
    this._show();
  }

  private _setSize({ width, height }: DocumentSize) {
    this._width = String(width);
    this._height = String(height);
  }

  private get _errors() {
    return {
      width: sideError('Width', this._width, MAX_NEW_PROJECT_SIDE),
      height: sideError('Height', this._height, MAX_NEW_PROJECT_SIDE),
    };
  }

  protected override _apply() {
    const errors = this._errors;
    if (errors.width || errors.height) {
      this.renderRoot.querySelector<HTMLInputElement>(errors.width ? '#width' : '#height')?.focus();
      return;
    }
    this._close();
    this._onCreate(this._name.trim() || this._defaults?.name || 'Untitled', Number(this._width), Number(this._height), this._background);
  }

  override render() {
    const errors = this._errors;
    const error = errors.width ?? errors.height;
    const large = !error && isLargeDocument(Number(this._width), Number(this._height));
    const field = (side: 'width' | 'height', label: string, value: string, set: (v: string) => void) => html`
      <label>
        <span class="field-label">${label}</span>
        <input id=${side} class="dialog-size-input" type="number" inputmode="numeric" min="1" max=${MAX_NEW_PROJECT_SIDE} step="1"
          .value=${live(value)} aria-invalid=${errors[side] ? 'true' : 'false'} aria-describedby="size-error"
          @input=${(e: Event) => set((e.target as HTMLInputElement).value)} />
      </label>`;
    return this._renderDialog('New Project', null, html`
      <label>
        <span class="field-label">Name</span>
        <input class="new-project-name-input" type="text" autocomplete="off" maxlength=${MAX_NAME_LENGTH} .value=${live(this._name)}
          @pointerdown=${(e: Event) => { this._focusingName = this.shadowRoot?.activeElement !== e.target; }}
          @click=${(e: Event) => {
            // The suggested name is there to be typed over (a press would put the caret in it).
            if (this._focusingName && this._name === this._defaults?.name) (e.target as HTMLInputElement).select();
          }}
          @input=${(e: Event) => { this._name = (e.target as HTMLInputElement).value; }} />
      </label>
      <div role="group" aria-labelledby="size-label">
        <span id="size-label" class="group-label">Canvas size</span>
        <div class="chips">
          ${[...(this._defaults ? [{ label: 'This screen', ...this._defaults.screen }] : []), ...documentPresets].map(p => html`
            <button type="button" title=${`${p.width} \u00d7 ${p.height}`}
              class="chip dialog-preset-btn ${String(p.width) === this._width && String(p.height) === this._height ? 'active' : ''}"
              @click=${() => this._setSize(p)}
            >${p.label}</button>
          `)}
        </div>
      </div>
      <div>
        <div class="size-row">
          ${field('width', 'Width', this._width, v => { this._width = v; })}
          ${this._renderSwap(() => { [this._width, this._height] = [this._height, this._width]; })}
          ${field('height', 'Height', this._height, v => { this._height = v; })}
          <span class="unit">pixels</span>
        </div>
        <p id="size-error" class="error" role="alert" ?hidden=${!error}>${error}</p>
        <p class="result" role="status" style="margin-top:0.375rem" ?hidden=${!large}>${large ? LARGE_DOCUMENT_NOTE : ''}</p>
      </div>
      ${this._renderFill('Background', this._background, background => { this._background = background; })}
    `, 'Create');
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'new-project-dialog': NewProjectDialog;
  }
}
