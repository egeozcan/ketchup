import { LitElement, html, css } from 'lit';
import { customElement, property, query } from 'lit/decorators.js';
import { blendModeToCompositeOp } from '../engine/types.js';
import { symmetryCentre, NO_SYMMETRY, type SymmetrySettings } from '../engine/symmetry.js';
import type { Layer } from '../types.js';
import { drawGuides } from './symmetry-overlay.js';

const MAX_WIDTH = 116, MAX_HEIGHT = 92;

/**
 * The drawing, small, with symmetry's lines on it: on a phone the settings
 * cover the canvas, where the lines would otherwise show what a change did.
 */
@customElement('symmetry-preview')
export class SymmetryPreview extends LitElement {
  static override styles = css`
    :host {
      display: block;
      flex: none;
      line-height: 0;
    }

    canvas {
      border-radius: 0.25rem;
      box-shadow: 0 0 0 1px #555;
      background: repeating-conic-gradient(#ddd 0 25%, #fff 0 50%) 0 0 / 10px 10px;
    }
  `;

  @property({ attribute: false }) layers: readonly Layer[] = [];
  @property({ attribute: false }) symmetry: SymmetrySettings = NO_SYMMETRY;
  @property({ type: Number }) docWidth = 1;
  @property({ type: Number }) docHeight = 1;
  @query('canvas') private _canvas!: HTMLCanvasElement;

  override render() {
    return html`<canvas aria-hidden="true"></canvas>`;
  }

  override updated() {
    const canvas = this._canvas;
    const scale = Math.min(MAX_WIDTH / this.docWidth, MAX_HEIGHT / this.docHeight);
    const w = Math.max(1, Math.round(this.docWidth * scale)), h = Math.max(1, Math.round(this.docHeight * scale));
    const density = Math.min(3, window.devicePixelRatio || 1);
    canvas.width = Math.round(w * density);
    canvas.height = Math.round(h * density);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(density, density);
    for (const layer of this.layers) {
      if (!layer.visible) continue;
      ctx.globalAlpha = layer.opacity;
      ctx.globalCompositeOperation = blendModeToCompositeOp(layer.blendMode);
      ctx.drawImage(layer.canvas, 0, 0, w, h);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    const c = symmetryCentre(this.symmetry, this.docWidth, this.docHeight);
    drawGuides(ctx, this.symmetry, c.x * scale, c.y * scale, w + h, 3);
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'symmetry-preview': SymmetryPreview;
  }
}
