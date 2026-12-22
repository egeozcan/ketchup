import { html } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { live } from 'lit/directives/live.js';
import { EditorDialog } from './editor-dialog.js';
import { documentPresets } from './document-presets.js';
import { sideError } from '../utils/document-transform.js';

/** Longest side offered for a new, blank project. */
const MAX_NEW_PROJECT_SIDE = 8192;

/** Asks for a new project's name and size (from the desktop's project list and the phone's More menu). */
@customElement('new-project-dialog')
export class NewProjectDialog extends EditorDialog {
  static override styles = [EditorDialog.dialogStyles];

  protected override readonly _firstField = '.new-project-name-input';

  @state() private _name = 'Untitled';
  @state() private _width = '800';
  @state() private _height = '600';
  private _onCreate: (name: string, width: number, height: number) => void = () => {};

  show(create: (name: string, width: number, height: number) => void) {
    this._onCreate = create;
    this._name = 'Untitled';
    this._width = '800';
    this._height = '600';
    this._show();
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
    this._onCreate(this._name.trim() || 'Untitled', Number(this._width), Number(this._height));
  }

  override render() {
    const errors = this._errors;
    const error = errors.width ?? errors.height;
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
        <input class="new-project-name-input" type="text" autocomplete="off" .value=${live(this._name)}
          @input=${(e: Event) => { this._name = (e.target as HTMLInputElement).value; }} />
      </label>
      <div role="group" aria-labelledby="size-label">
        <span id="size-label" class="group-label">Canvas size</span>
        <div class="chips">
          ${documentPresets.map(p => html`
            <button type="button"
              class="chip dialog-preset-btn ${String(p.width) === this._width && String(p.height) === this._height ? 'active' : ''}"
              @click=${() => { this._width = String(p.width); this._height = String(p.height); }}
            >${p.label}</button>
          `)}
        </div>
      </div>
      <div>
        <div class="size-row">
          ${field('width', 'Width', this._width, v => { this._width = v; })}
          <span class="times" aria-hidden="true">\u00d7</span>
          ${field('height', 'Height', this._height, v => { this._height = v; })}
          <span class="unit">pixels</span>
        </div>
        <p id="size-error" class="error" role="alert" ?hidden=${!error}>${error}</p>
      </div>
    `, 'Create');
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'new-project-dialog': NewProjectDialog;
  }
}
