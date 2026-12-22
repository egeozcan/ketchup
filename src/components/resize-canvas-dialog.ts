import { html, css, svg, type PropertyValues } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { live } from 'lit/directives/live.js';
import { EditorDialog } from './editor-dialog.js';
import type { DocumentInfo } from './resize-image-dialog.js';
import type { DocumentSize } from './document-presets.js';
import {
  LARGE_DOCUMENT_NOTE, MAX_DOCUMENT_SIDE, anchorOffset, documentSizeError, isLargeDocument, parseSide, sideError,
  type Anchor, type DocumentTransform,
} from '../utils/document-transform.js';

export type CanvasChange = Extract<DocumentTransform, { type: 'canvas' }>;

export interface CanvasDocumentInfo extends DocumentInfo {
  /** The drawing, small, transparent where it is. */
  thumbnail: HTMLCanvasElement;
  /** How opaque white on the bottom layer shows: its opacity, or 0 while it is hidden. */
  bottomOpacity: number;
  /** What added space is filled with unless the user says otherwise. */
  fill: 'white' | 'transparent';
  /** What "This screen" offers. */
  screen: DocumentSize;
}

const ANCHOR_NAMES = [
  ['Top left', 'Top', 'Top right'],
  ['Left', 'Center', 'Right'],
  ['Bottom left', 'Bottom', 'Bottom right'],
];

const PRESETS = [
  { label: '1024 \u00d7 768', width: 1024, height: 768 },
  { label: '1280 \u00d7 720', width: 1280, height: 720 },
  { label: '1920 \u00d7 1080', width: 1920, height: 1080 },
  { label: '1080 \u00d7 1920', width: 1080, height: 1920 },
  { label: 'A4', width: 794, height: 1123 },
];

interface Sides { left: number; right: number; top: number; bottom: number }

/** Amounts by side in words, as "20 px left and right, 5 px at the top"; '' for none. */
export function describeSides(s: Sides): string {
  const axis = (on: string, a: number, aName: string, b: number, bName: string) => {
    if (a === b) return a ? [`${a} px ${aName} and ${bName}`] : [];
    return [...(a ? [`${a} px ${on} ${aName}`] : []), ...(b ? [`${b} px ${on} ${bName}`] : [])];
  };
  if (s.left && s.left === s.right && s.left === s.top && s.left === s.bottom) return `${s.left} px on every side`;
  return [...axis('on the', s.left, 'left', s.right, 'right'), ...axis('at the', s.top, 'top', s.bottom, 'bottom')].join(', ');
}

/** Asks for the size of the canvas around the drawing, showing what that adds and cuts off. */
@customElement('resize-canvas-dialog')
export class ResizeCanvasDialog extends EditorDialog {
  static override styles = [EditorDialog.dialogStyles, css`
    :host {
      --dialog-width: 38rem;
    }
    .layout {
      display: grid;
      grid-template-columns: 17rem minmax(0, 1fr);
      grid-template-areas: 'size preview' 'anchor preview' 'fill preview';
      gap: 1rem 1.25rem;
    }
    .size { grid-area: size; }
    .anchor { grid-area: anchor; }
    .preview { grid-area: preview; }
    .fill { grid-area: fill; }
    .chips {
      margin-top: 0.625rem;
    }
    .preview {
      display: flex;
      flex-direction: column;
      min-height: 0;
    }
    .preview canvas {
      flex: 1 1 0;
      width: 100%;
      height: 0;
      min-height: 9rem;
      border-radius: 6px;
      background: #1e1e1e;
    }
    .anchors {
      display: grid;
      grid-template-columns: repeat(3, 2.25rem);
      grid-auto-rows: 2.25rem;
      width: max-content;
      gap: 2px;
      padding: 2px;
      border: 1px solid #555;
      border-radius: 6px;
      background: #1e1e1e;
    }
    .anchors button {
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 0;
      border: none;
      border-radius: 4px;
      background: #333;
      color: #999;
      cursor: pointer;
    }
    .anchors button:hover {
      background: #444;
      color: #ddd;
    }
    .anchors button[aria-checked='true'] {
      background: #5b8cf7;
      color: #fff;
    }
    /* Room for the warning, so that the dialog keeps its place as it comes and goes. */
    .outcome {
      min-height: 2.8125rem;
    }
    .warning {
      display: flex;
      gap: 0.4375rem;
      margin: 0.25rem 0 0;
      color: #ffc266;
      font-size: 0.8125rem;
    }
    .warning svg {
      flex: none;
      margin-top: 0.0625rem;
    }
    .hint {
      margin: 0.375rem 0 0;
      color: #aaa;
      font-size: 0.75rem;
    }
    .fill .choice {
      align-items: center;
    }
    .fill .choice input {
      margin-top: 0;
    }
    @media (max-width: 800px), (max-height: 500px), (pointer: coarse) {
      .anchors {
        grid-template-columns: repeat(3, 2.75rem);
        grid-auto-rows: 2.75rem;
      }
    }
    /* A phone on its side: the preview stays in view beside what scrolls. */
    @media (max-height: 500px) {
      .preview {
        position: sticky;
        top: 0;
        align-self: start;
      }
      .preview canvas {
        flex: none;
        height: calc(100vh - 12.5rem);
        height: calc(100dvh - 12.5rem);
        min-height: 5rem;
      }
      .chips {
        flex-wrap: nowrap;
        overflow-x: auto;
        scrollbar-width: thin;
      }
      .chip {
        flex: none;
      }
    }
    @media (max-width: 600px) {
      .layout {
        grid-template-columns: max-content minmax(0, 1fr);
        grid-template-areas: 'size size' 'anchor preview' 'fill fill';
        gap: 0.875rem;
      }
    }
  `];

  protected override readonly _firstField = '#width';

  @state() private _info: CanvasDocumentInfo | null = null;
  @state() private _width = '';
  @state() private _height = '';
  @state() private _anchor: Anchor = { col: 1, row: 1 };
  @state() private _fill: 'white' | 'transparent' = 'white';
  /** The last size typed that could be had, which the preview goes on showing. */
  private _shownSize = { width: 1, height: 1 };
  private _onApply: (change: CanvasChange) => string | null = () => null;
  private _previewSize: ResizeObserver | null = null;

  /** Asks; `apply` does it, or returns why it can't, which keeps the dialog open. */
  show(info: CanvasDocumentInfo, apply: (change: CanvasChange) => string | null) {
    this._info = info;
    this._onApply = apply;
    this._width = String(info.width);
    this._height = String(info.height);
    this._anchor = { col: 1, row: 1 };
    this._fill = info.fill;
    this._show();
  }

  private get _errors() {
    const width = sideError('Width', this._width);
    const height = sideError('Height', this._height);
    const both = width || height || !this._info ? null
      : documentSizeError(Number(this._width), Number(this._height), this._info.layers, this._info);
    return { width, height, both };
  }

  protected override _apply() {
    const info = this._info;
    if (!info) return;
    const errors = this._errors;
    if (errors.width || errors.height || errors.both) {
      this.renderRoot.querySelector<HTMLInputElement>(errors.width || !errors.height ? '#width' : '#height')?.focus();
      return;
    }
    const width = Number(this._width), height = Number(this._height);
    const same = width === info.width && height === info.height;
    this._failure = same ? null : this._onApply({
      type: 'canvas', width, height, fill: this._fill,
      ...anchorOffset(this._anchor, info.width, info.height, width, height),
    });
    if (!this._failure) this._close();
  }

  protected override _close() {
    if (!this.open) return;
    super._close();
    this._previewSize?.disconnect();
    this._previewSize = null;
    this._info = null;
  }

  private _setSize(width: number, height: number) {
    this._failure = null;
    this._width = String(width);
    this._height = String(height);
  }

  private _onAnchorKeydown(e: KeyboardEvent) {
    const move: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
    };
    const step = move[e.key];
    if (!step) return;
    e.preventDefault();
    const to = (n: number, d: number) => Math.min(2, Math.max(0, n + d)) as 0 | 1 | 2;
    this._anchor = { col: to(this._anchor.col, step[0]), row: to(this._anchor.row, step[1]) };
    void this.updateComplete.then(() => this.renderRoot.querySelector<HTMLElement>('.anchors [aria-checked="true"]')?.focus());
  }

  /** What each side gains and loses, for the size on show. */
  private _sides(info: DocumentInfo) {
    const { width, height } = this._shownSize;
    const { x, y } = anchorOffset(this._anchor, info.width, info.height, width, height);
    const by = { left: x, top: y, right: width - info.width - x, bottom: height - info.height - y };
    const part = (f: (n: number) => number): Sides => ({
      left: f(by.left), right: f(by.right), top: f(by.top), bottom: f(by.bottom),
    });
    return { x, y, added: part(n => Math.max(0, n)), cut: part(n => Math.max(0, -n)) };
  }

  override willUpdate() {
    const { width, height, both } = this._errors;
    if (!width && !height && !both) this._shownSize = { width: parseSide(this._width)!, height: parseSide(this._height)! };
  }

  override updated(_changed: PropertyValues) {
    const canvas = this.renderRoot.querySelector<HTMLCanvasElement>('.preview canvas');
    if (canvas && !this._previewSize && typeof ResizeObserver !== 'undefined') {
      this._previewSize = new ResizeObserver(() => this._drawPreview());
      this._previewSize.observe(canvas);
    }
    this._drawPreview();
  }

  private _drawPreview() {
    const canvas = this.renderRoot.querySelector<HTMLCanvasElement>('.preview canvas');
    const info = this._info;
    if (!canvas || !info || !canvas.clientWidth || !canvas.clientHeight) return;
    const dpr = window.devicePixelRatio || 1;
    const cw = canvas.clientWidth, ch = canvas.clientHeight;
    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(ch * dpr);
    const ctx = canvas.getContext('2d')!;
    ctx.scale(dpr, dpr);

    const { width, height } = this._shownSize;
    const { x, y } = this._sides(info);
    const left = Math.min(0, x), top = Math.min(0, y);
    const w = Math.max(width, x + info.width) - left, h = Math.max(height, y + info.height) - top;
    const margin = 10;
    const scale = Math.min((cw - 2 * margin) / w, (ch - 2 * margin) / h);
    const px = (n: number) => (cw - w * scale) / 2 + (n - left) * scale;
    const py = (n: number) => (ch - h * scale) / 2 + (n - top) * scale;
    const rect = (r: { x: number; y: number; w: number; h: number }): [number, number, number, number] =>
      [px(r.x), py(r.y), Math.max(1, r.w * scale), Math.max(1, r.h * scale)];
    const page = rect({ x: 0, y: 0, w: width, h: height });
    const drawing = rect({ x, y, w: info.width, h: info.height });
    const clip = (draw: () => void, ...paths: [number, number, number, number][]) => {
      ctx.save();
      ctx.beginPath();
      for (const p of paths) ctx.rect(...p);
      ctx.clip('evenodd');
      draw();
      ctx.restore();
    };
    const checks = () => {
      const size = 6;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, cw, ch);
      ctx.fillStyle = '#ccc';
      for (let r = 0; r * size < ch; r++) {
        for (let c = r % 2; c * size < cw; c += 2) ctx.fillRect(c * size, r * size, size, size);
      }
    };
    const drawDrawing = () => {
      checks();
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(info.thumbnail, ...drawing);
    };

    // The page as it will be: what is added, then the drawing.
    clip(() => {
      checks();
      if (this._fill === 'white') {
        ctx.globalAlpha = info.bottomOpacity;
        ctx.fillStyle = '#fff';
        ctx.fillRect(...page);
      }
    }, page);
    clip(() => clip(drawDrawing, drawing), page);
    // What is cut off: the drawing outside the page, faded under red stripes.
    clip(() => clip(() => {
      drawDrawing();
      ctx.fillStyle = 'rgba(30, 20, 20, 0.62)';
      ctx.fillRect(...drawing);
      ctx.strokeStyle = 'rgba(255, 90, 90, 0.75)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (let d = -ch; d < cw; d += 7) { ctx.moveTo(d, ch); ctx.lineTo(d + ch, 0); }
      ctx.stroke();
    }, [0, 0, cw, ch], page), drawing);
    // Where the drawing ends and the added space begins.
    clip(() => {
      ctx.strokeStyle = '#777';
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(...drawing);
    }, page);
    ctx.strokeStyle = '#5b8cf7';
    ctx.lineWidth = 2;
    ctx.strokeRect(page[0] - 1, page[1] - 1, page[2] + 2, page[3] + 2);
  }

  override render() {
    const info = this._info;
    if (!info) return this._renderDialog('Resize canvas', null, html``, 'Resize');
    const errors = this._errors;
    const error = errors.width ?? errors.height ?? errors.both;
    const { width, height } = this._shownSize;
    const sides = this._sides(info);
    const added = describeSides(sides.added), cut = describeSides(sides.cut);
    const w = Number(this._width), h = Number(this._height);
    const square = Math.max(info.width, info.height);
    const presets = [
      { label: 'This screen', ...info.screen },
      ...(info.width !== info.height ? [{ label: 'Square', width: square, height: square }] : []),
      ...PRESETS,
    ];
    const field = (side: 'width' | 'height', label: string, value: string, bad: boolean) => html`
      <label>
        <span class="field-label">${label}</span>
        <input id=${side} type="number" inputmode="numeric" min="1" max=${MAX_DOCUMENT_SIDE} step="1"
          .value=${live(value)} aria-invalid=${bad ? 'true' : 'false'} aria-describedby="size-error"
          @input=${(e: Event) => {
            const typed = (e.target as HTMLInputElement).value;
            this._failure = null;
            if (side === 'width') this._width = typed;
            else this._height = typed;
          }} />
      </label>`;
    const fill = (value: 'white' | 'transparent', name: string) => html`
      <label class="choice ${this._fill === value ? 'active' : ''}">
        <input type="radio" name="fill" .checked=${live(this._fill === value)} @change=${() => { this._fill = value; }} />
        <span>${name}</span>
      </label>`;
    return this._renderDialog('Resize canvas', 'Adds or trims space around it; the drawing stays the same size', html`
      <div class="layout">
        <div class="size">
          <div class="size-row">
            ${field('width', 'Width', this._width, !!(errors.width || errors.both))}
            ${this._renderSwap(() => {
              this._failure = null;
              [this._width, this._height] = [this._height, this._width];
            })}
            ${field('height', 'Height', this._height, !!(errors.height || errors.both))}
            <span class="unit">pixels</span>
          </div>
          <p id="size-error" class="error" role="alert" ?hidden=${!error}>${error}</p>
          <div class="chips" role="group" aria-label="Common sizes">
            ${presets.map(p => html`
              <button type="button" class="chip ${w === p.width && h === p.height ? 'active' : ''}"
                title=${`${p.width} \u00d7 ${p.height}`}
                @click=${() => this._setSize(p.width, p.height)}
              >${p.label}</button>`)}
          </div>
        </div>
        <div class="anchor">
          <span id="anchor-label" class="group-label">Place the drawing</span>
          <div class="anchors" role="radiogroup" aria-labelledby="anchor-label" @keydown=${this._onAnchorKeydown}>
            ${ANCHOR_NAMES.map((names, row) => names.map((name, col) => {
              const chosen = this._anchor.col === col && this._anchor.row === row;
              return html`<button type="button" role="radio" aria-checked=${chosen ? 'true' : 'false'}
                aria-label=${name} title=${name} tabindex=${chosen ? '0' : '-1'}
                @click=${() => { this._anchor = { col, row } as Anchor; }}
              >${chosen
                ? svg`<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 17l5-5 4 4 3-3 6 5"/></svg>`
                : svg`<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><circle cx="12" cy="12" r="2.5"/></svg>`}</button>`;
            }))}
          </div>
        </div>
        <div class="preview">
          <span class="group-label">Preview</span>
          <canvas role="img" aria-label=${`The drawing on a ${width} by ${height} canvas. ${added ? `Adds ${added}. ` : ''}${cut ? `Cuts off ${cut}.` : ''}`}></canvas>
        </div>
        <div class="fill" role="radiogroup" aria-labelledby="fill-label">
          <span id="fill-label" class="group-label">Added space</span>
          <div class="choices">
            ${fill('white', 'White')}
            ${fill('transparent', 'Transparent')}
          </div>
          ${this._fill === 'white' && added && info.bottomOpacity === 0
            ? html`<p class="hint">The bottom layer gets the white. It is hidden, so you won't see it yet.</p>` : ''}
        </div>
      </div>
      <div class="outcome" role="status">
        <p class="result">
          <strong>${width} \u00d7 ${height}</strong>${width === info.width && height === info.height
            ? ', the same as now' : html`, was ${info.width} \u00d7 ${info.height}`}${added ? html`. Adds ${added}.` : ''}
          ${isLargeDocument(width, height) ? html`<br />${LARGE_DOCUMENT_NOTE}` : ''}
        </p>
        ${cut ? html`<p class="warning">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3L2 20h20z"/><path d="M12 10v4M12 17v.01"/></svg>
          <span>Part of the drawing will be cut off: ${cut}.</span>
        </p>` : ''}
      </div>
    `, 'Resize');
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'resize-canvas-dialog': ResizeCanvasDialog;
  }
}
