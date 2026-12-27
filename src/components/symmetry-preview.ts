import { LitElement, html, css } from 'lit';
import { customElement, property, query } from 'lit/decorators.js';
import { guideLines, guideOf, NO_GUIDES, type GuideSettings } from '../engine/guides.js';
import { symmetryCentre, NO_SYMMETRY, type SymmetrySettings } from '../engine/symmetry.js';
import type { DrawingContextValue } from '../contexts/drawing-context.js';
import type { Layer } from '../types.js';
import { uprightView } from '../utils/view.js';
import { drawGuideLines } from './guide-overlay.js';
import { drawGuides } from './symmetry-overlay.js';

const MAX_WIDTH = 116, MAX_HEIGHT = 92;
/** So far apart are two of the guides' lines at least, in CSS pixels: closer than on the canvas, where they would be too few. */
const APART = 4;

/**
 * The drawing, small, with symmetry's lines and those of the guides on it: on
 * a phone the settings cover the canvas, where the lines would otherwise show
 * what a change did. They are there also where they are turned off on that.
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

  /** Drawn afresh for another one of these. */
  @property({ attribute: false }) layers: readonly Layer[] = [];
  @property({ attribute: false }) drawSmall?: DrawingContextValue['drawSmall'];
  @property({ attribute: false }) symmetry: SymmetrySettings = NO_SYMMETRY;
  @property({ attribute: false }) guides: GuideSettings = NO_GUIDES;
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
    this.drawSmall?.(ctx, w, h);
    const guide = guideOf(this.guides);
    if (guide) {
      const { docWidth: width, docHeight: height } = this, seen = [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }];
      drawGuideLines(ctx, guideLines(guide, { page: { width, height }, seen, scale, apart: APART }), uprightView(scale, 0, 0), density);
    }
    const c = symmetryCentre(this.symmetry, this.docWidth, this.docHeight);
    drawGuides(ctx, this.symmetry, c.x * scale, c.y * scale, w + h, 3);
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'symmetry-preview': SymmetryPreview;
  }
}
