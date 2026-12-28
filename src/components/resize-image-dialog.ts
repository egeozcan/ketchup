import { html, css } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { live } from 'lit/directives/live.js';
import { EditorDialog, type Refusal } from './editor-dialog.js';
import { resizedAdjustment } from '../engine/adjustments.js';
import { listed, quoted } from '../files/file-problem.js';
import type { Layer } from '../types.js';
import {
  LARGE_DOCUMENT_NOTE, MAX_DOCUMENT_SIDE, documentSizeError, isLargeDocument, parseSide, sideError,
} from '../utils/document-transform.js';

export interface ImageScale { width: number; height: number; smooth: boolean }

/** The document a size dialog asks about. */
export interface DocumentInfo { width: number; height: number; layers: number }

const PERCENTAGES = [50, 200];

/** Asks for the size to stretch or shrink the whole drawing to. */
@customElement('resize-image-dialog')
export class ResizeImageDialog extends EditorDialog {
  static override styles = [EditorDialog.dialogStyles, css`
    .shortcuts {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 0.5rem;
      margin-top: 0.625rem;
    }
    .keep {
      display: inline-flex;
      align-items: center;
      gap: 0.4375rem;
      margin-right: auto;
      min-height: 1.875rem;
      padding-right: 0.375rem;
      border-radius: 4px;
      color: #ddd;
      font-size: 0.8125rem;
      cursor: pointer;
    }
    /* Room for the word on enlarging, so that the dialog keeps its place as it comes and goes. */
    .result {
      min-height: 2.8em;
    }
    @media (max-width: 800px), (max-height: 500px), (pointer: coarse) {
      .keep {
        min-height: 2.75rem;
      }
    }
  `];

  protected override readonly _firstField = '#width';

  @state() private _info: DocumentInfo = { width: 1, height: 1, layers: 1 };
  @state() private _width = '';
  @state() private _height = '';
  @state() private _locked = true;
  @state() private _smooth = true;
  private _layers: readonly Layer[] = [];
  private _onApply: (scale: ImageScale) => Refusal = () => null;

  /** Asks; `apply` does it, or says why it can't, which keeps the dialog open. `layers` are those whose filters grow and shrink along. */
  show(info: DocumentInfo, apply: (scale: ImageScale) => Refusal, layers: readonly Layer[] = []) {
    this._info = info;
    this._layers = layers;
    this._onApply = apply;
    this._width = String(info.width);
    this._height = String(info.height);
    this._locked = true;
    this._smooth = true;
    this._show();
  }

  private _type(side: 'width' | 'height', value: string) {
    this._failure = null;
    if (side === 'width') this._width = value;
    else this._height = value;
    if (this._locked) this._follow(side);
  }

  /** Sets the other side to keep the drawing's proportions. */
  private _follow(side: 'width' | 'height') {
    const n = parseSide(side === 'width' ? this._width : this._height);
    if (!n) return;
    const { width, height } = this._info;
    if (side === 'width') this._height = String(Math.max(1, Math.round((n * height) / width)));
    else this._width = String(Math.max(1, Math.round((n * width) / height)));
  }

  private _percentSize(percent: number) {
    const side = (n: number) => Math.max(1, Math.round((n * percent) / 100));
    return { width: side(this._info.width), height: side(this._info.height) };
  }

  private _fits(width: number, height: number) {
    return width <= MAX_DOCUMENT_SIDE && height <= MAX_DOCUMENT_SIDE
      && !documentSizeError(width, height, this._info.layers, this._info);
  }

  private get _errors() {
    const width = sideError('Width', this._width);
    const height = sideError('Height', this._height);
    const both = width || height ? null
      : documentSizeError(Number(this._width), Number(this._height), this._info.layers, this._info);
    return { width, height, both };
  }

  /** The filters that can't go along to another size, by what stops them. */
  private _leftBehind(width: number, height: number): string[] {
    const by = Math.sqrt((width * height) / (this._info.width * this._info.height)), names = new Map<string, string[]>();
    for (const layer of by === 1 ? [] : this._layers) {
      const short = layer.kind === 'adjustment' ? resizedAdjustment(layer.adjustment, by).short : null;
      if (short) names.set(short, [...names.get(short) ?? [], quoted(layer.name)]);
    }
    return [...names].map(([short, of]) => `${listed(of)} can't ${by > 1 ? 'grow' : 'shrink'} along: ${of.length > 1 ? 'their' : 'its'} ${short}.`);
  }

  protected override _apply() {
    const errors = this._errors;
    if (errors.width || errors.height || errors.both) {
      this.renderRoot.querySelector<HTMLInputElement>(errors.width || !errors.height ? '#width' : '#height')?.focus();
      return;
    }
    const width = Number(this._width), height = Number(this._height);
    const same = width === this._info.width && height === this._info.height;
    void this._conclude(same ? null : this._onApply({ width, height, smooth: this._smooth }));
  }

  override render() {
    const { width, height } = this._info;
    const errors = this._errors;
    const error = errors.width ?? errors.height ?? errors.both;
    const w = Number(this._width), h = Number(this._height);
    const percentX = (w / width) * 100, percentY = (h / height) * 100;
    const percent = (n: number) => `${n >= 10 ? Math.round(n) : Math.round(n * 10) / 10}%`;
    const field = (side: 'width' | 'height', label: string, value: string, bad: boolean) => html`
      <label>
        <span class="field-label">${label}</span>
        <input id=${side} type="number" inputmode="numeric" min="1" max=${MAX_DOCUMENT_SIDE} step="1"
          .value=${live(value)} aria-invalid=${bad ? 'true' : 'false'} aria-describedby="size-error"
          @input=${(e: Event) => this._type(side, (e.target as HTMLInputElement).value)} />
      </label>`;
    const choice = (smooth: boolean, name: string, about: string) => html`
      <label class="choice ${this._smooth === smooth ? 'active' : ''}">
        <input type="radio" name="scaling" .checked=${live(this._smooth === smooth)} @change=${() => { this._smooth = smooth; }} />
        <span>${name}<small>${about}</small></span>
      </label>`;
    return this._renderDialog('Resize image', 'Stretches or shrinks the drawing', html`
      <div>
        <div class="size-row">
          ${field('width', 'Width', this._width, !!(errors.width || errors.both))}
          <span class="times" aria-hidden="true">\u00d7</span>
          ${field('height', 'Height', this._height, !!(errors.height || errors.both))}
          <span class="unit">pixels</span>
        </div>
        <p id="size-error" class="error" role="alert" ?hidden=${!error}>${error}</p>
        <div class="shortcuts">
          <label class="keep">
            <input type="checkbox" .checked=${live(this._locked)}
              @change=${(e: Event) => {
                this._locked = (e.target as HTMLInputElement).checked;
                if (this._locked) this._follow('width');
              }} />
            Keep proportions
          </label>
          ${PERCENTAGES.map(p => {
            const size = this._percentSize(p);
            const fits = this._fits(size.width, size.height);
            return html`<button type="button" class="chip ${w === size.width && h === size.height ? 'active' : ''}"
              title=${fits ? `${size.width} \u00d7 ${size.height}` : `${size.width} \u00d7 ${size.height} is too large`}
              ?disabled=${!fits}
              @click=${() => { this._failure = null; this._width = String(size.width); this._height = String(size.height); }}
            >${p}%</button>`;
          })}
        </div>
      </div>
      <div role="radiogroup" aria-labelledby="scaling-label">
        <span id="scaling-label" class="group-label">Scaling</span>
        <div class="choices">
          ${choice(true, 'Smooth', 'Blends pixels, for drawings and photos')}
          ${choice(false, 'Pixelated', 'Keeps hard edges, for pixel art')}
        </div>
      </div>
      <p class="result" role="status">
        ${error ? html`Now ${width} \u00d7 ${height}`
          : w === width && h === height ? html`<strong>${w} \u00d7 ${h}</strong>, the same as now`
          : html`<strong>${w} \u00d7 ${h}</strong>, was ${width} \u00d7 ${height}
            (${percent(percentX) === percent(percentY) ? percent(percentX) : `${percent(percentX)} wide, ${percent(percentY)} high`})`}
        ${!error && (w > width || h > height) ? html`<br />Enlarging gives more pixels, but doesn't add detail.` : ''}
        ${!error && isLargeDocument(w, h) ? html`<br />${LARGE_DOCUMENT_NOTE}` : ''}
        ${error ? '' : this._leftBehind(w, h).map(line => html`<br />${line}`)}
      </p>
    `, 'Resize', 'Resizing\u2026');
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'resize-image-dialog': ResizeImageDialog;
  }
}
