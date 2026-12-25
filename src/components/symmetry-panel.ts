import { html, css, svg, nothing, type TemplateResult } from 'lit';
import { live } from 'lit/directives/live.js';
import type { DrawingContextValue } from '../contexts/drawing-context.js';
import { NO_SYMMETRY, SYMMETRY_MODES, MIN_SLICES, MAX_SLICES, type SymmetryMode, type SymmetrySettings } from '../engine/symmetry.js';
import { SYMMETRY_SHORTCUT, usesSymmetry } from './symmetry-overlay.js';
import './symmetry-preview.js';

const icon = (body: ReturnType<typeof svg>) => svg`
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const axis = (d: string) => svg`<path d=${d} stroke-width="1.5" stroke-dasharray="2 3"/>`;

/** What each mode does to one mark, drawn small. */
export const symmetryIcons: Record<SymmetryMode, ReturnType<typeof svg>> = {
  off: icon(svg`<circle cx="12" cy="12" r="8"/><path d="M6.5 17.5l11-11"/>`),
  horizontal: icon(svg`${axis('M12 2v20')}<path d="M8.5 5v14H2.5z"/><path d="M15.5 5v14h6z" fill="currentColor"/>`),
  vertical: icon(svg`${axis('M2 12h20')}<path d="M5 8.5h14V2.5z"/><path d="M5 15.5h14v6z" fill="currentColor"/>`),
  four: icon(svg`${axis('M12 2v20')}${axis('M2 12h20')}<path d="M8.5 3v5.5H3z" fill="currentColor"/><path d="M15.5 3v5.5H21z"/><path d="M8.5 21v-5.5H3z"/><path d="M15.5 21v-5.5H21z" fill="currentColor"/>`),
  kaleidoscope: icon(svg`${[0, 60, 120, 180, 240, 300].map(a => svg`<ellipse cx="12" cy="6" rx="2.6" ry="4" stroke-width="1.75" transform=${`rotate(${a} 12 12)`}/>`)}`),
};

const resetIcon = icon(svg`<path d="M4 4v5h5"/><path d="M4.5 9A8 8 0 1 1 4 13"/>`);

/** The mirror toggle of the children's bar. */
export const butterflyIcon = icon(svg`<path d="M12 7v12"/><path d="M12 7c-.5-2-1.5-3.5-3-4M12 7c.5-2 1.5-3.5 3-4"/><path d="M12 12C10 7 6 5 3.5 6.5 1.5 8 3 13 7 13.5 4.5 14.5 4.5 19 7 19.5c2.5.5 4.5-3 5-6"/><path d="M12 12c2-5 6-7 8.5-5.5C22.5 8 21 13 17 13.5c2.5 1 2.5 5.5 0 6-2.5.5-4.5-3-5-6"/>`);

export const symmetryLabels: Record<SymmetryMode, string> = {
  off: 'Off',
  horizontal: 'Left/Right',
  vertical: 'Up/Down',
  four: 'Four-way',
  kaleidoscope: 'Kaleidoscope',
};

const descriptions: Record<SymmetryMode, string> = {
  off: 'Draw without symmetry',
  horizontal: 'Mirror what you draw left to right',
  vertical: 'Mirror what you draw top to bottom',
  four: 'Mirror what you draw left to right and top to bottom',
  kaleidoscope: 'Repeat what you draw in slices around the centre',
};

/** The settings in a context value; off where a host or a test leaves them out. */
export function symmetryOf(ctx: DrawingContextValue | undefined): SymmetrySettings {
  return ctx?.state?.symmetry ?? NO_SYMMETRY;
}

/** Whether what is drawn now would be repeated. */
export function symmetryInUse(ctx: DrawingContextValue | undefined): boolean {
  return !!ctx?.state && symmetryOf(ctx).mode !== 'off' && usesSymmetry(ctx.state.activeTool);
}

/** The bar button's tooltip: the mode, and the shortcut. */
export function symmetryTitle(s: SymmetrySettings): string {
  const key = SYMMETRY_SHORTCUT.toUpperCase();
  return s.mode === 'off' ? `Symmetry (${key} turns it on)` : `Symmetry: ${symmetryLabels[s.mode]} (${key} turns it off)`;
}

/** How near (degrees) a dragged angle jumps to one of the eighths of a turn. */
const ANGLE_SNAP = 3;

/** The slider's angle: dragged, it catches at every 45 degrees; the arrow keys reach every degree. */
function angleFrom(input: HTMLInputElement): number {
  const angle = Number(input.value), eighth = Math.round(angle / 45) * 45;
  return input.dataset.dragged !== undefined && Math.abs(angle - eighth) <= ANGLE_SNAP ? eighth : angle;
}

/** The symmetry settings, for the desktop panel and the phone's tool sheet. `onPlace` runs as "Move centre" hands over to the canvas. */
export function renderSymmetryControls(ctx: DrawingContextValue, onPlace: () => void): TemplateResult {
  const s = symmetryOf(ctx);
  return html`
    <div class="symmetry-tiles" role="group" aria-label="Symmetry">
      ${SYMMETRY_MODES.map(mode => html`
        <button
          class="symmetry-tile ${s.mode === mode ? 'active' : ''}"
          data-mode=${mode}
          title=${descriptions[mode]}
          aria-label=${symmetryLabels[mode]}
          aria-pressed=${s.mode === mode ? 'true' : 'false'}
          @click=${() => ctx.setSymmetry({ mode })}
        >
          ${symmetryIcons[mode]}
          <span>${mode === 'kaleidoscope' ? html`Kaleido<wbr>scope` : symmetryLabels[mode]}</span>
        </button>
      `)}
    </div>
    ${s.mode !== 'off' ? html`
      <div class="symmetry-adjust">
        ${ctx.isMobile ? html`<symmetry-preview .layers=${ctx.state.layers} .drawSmall=${ctx.drawSmall} .symmetry=${s}
          .docWidth=${ctx.state.documentWidth} .docHeight=${ctx.state.documentHeight}></symmetry-preview>` : nothing}
        <div class="symmetry-sliders">
          ${s.mode === 'kaleidoscope' ? html`
            <div class="symmetry-row">
              <label for="symmetry-slices">Slices</label>
              <input id="symmetry-slices" type="range" min=${MIN_SLICES} max=${MAX_SLICES} step="1" .value=${String(s.slices)}
                @input=${(e: Event) => ctx.setSymmetry({ slices: Number((e.target as HTMLInputElement).value) })} />
              <span class="size-value">${s.slices}</span>
            </div>
          ` : nothing}
          <div class="symmetry-row">
            <label for="symmetry-angle">Angle</label>
            <input id="symmetry-angle" type="range" min="-90" max="90" step="1" .value=${live(String(Math.round(s.angle || 0)))}
              title="Tilts the mirror lines"
              aria-valuetext=${`${Math.round(s.angle || 0)} degrees`}
              @pointerdown=${(e: Event) => { (e.target as HTMLElement).dataset.dragged = ''; }}
              @keydown=${(e: Event) => { delete (e.target as HTMLElement).dataset.dragged; }}
              @input=${(e: Event) => ctx.setSymmetry({ angle: angleFrom(e.target as HTMLInputElement) })} />
            <span class="size-value">${Math.round(s.angle || 0)}\u00b0</span>
            <button class="symmetry-reset" title="Straight again (0\u00b0)" aria-label="Reset angle"
              ?disabled=${!s.angle} @click=${() => ctx.setSymmetry({ angle: 0 })}>${resetIcon}</button>
          </div>
        </div>
      </div>
      <div class="symmetry-row symmetry-checks">
        ${s.mode === 'kaleidoscope' ? html`
          <label class="checkbox-label symmetry-check" title="Each slice also holds its own mirror image, as in a real kaleidoscope">
            <input type="checkbox" .checked=${s.mirrorSlices}
              @change=${(e: Event) => ctx.setSymmetry({ mirrorSlices: (e.target as HTMLInputElement).checked })} />
            Mirror slices
          </label>
        ` : nothing}
        <label class="checkbox-label symmetry-check" title="The lines on the drawing (they are never exported)">
          <input type="checkbox" .checked=${s.guides !== false}
            @change=${(e: Event) => ctx.setSymmetry({ guides: (e.target as HTMLInputElement).checked })} />
          Show guides
        </label>
      </div>
      <div class="symmetry-row">
        <button class="symmetry-btn" title="Then click or tap the drawing where the centre should be, or use the arrow keys" @click=${() => { onPlace(); ctx.placeSymmetryCentre(); }}>Move centre</button>
        ${s.centre ? html`<button class="symmetry-btn" title="Back to the middle of the drawing" @click=${() => ctx.setSymmetry({ centre: null })}>Reset centre</button>` : nothing}
      </div>
    ` : nothing}
  `;
}

export const symmetryStyles = css`
  .panel-trigger.on {
    background: #5b8cf7;
    border-color: #77a1ff;
    color: #fff;
  }

  .panel-trigger.on .chevron {
    color: #fff;
  }

  .symmetry-trigger svg {
    width: 1.125rem;
    height: 1.125rem;
  }

  .symmetry-panel {
    width: 25rem;
    max-width: calc(100vw - 1rem);
  }

  .symmetry-section {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    width: 100%;
  }

  .symmetry-tiles {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr)) minmax(0, 1.3fr);
    gap: 0.375rem;
    width: 100%;
  }

  .symmetry-tile {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.25rem;
    min-height: 3.5rem;
    padding: 0.375rem 0.125rem;
    border: 1px solid #555;
    border-radius: 0.375rem;
    background: #444;
    color: #ccc;
    font-family: inherit;
    font-size: 0.6875rem;
    line-height: 1.15;
    text-align: center;
    cursor: pointer;
  }

  @media (hover: hover) {
    .symmetry-tile:hover,
    .symmetry-btn:hover,
    .symmetry-reset:hover:enabled {
      background: #555;
      color: #fff;
    }
  }

  .symmetry-tile.active {
    background: #5b8cf7;
    border-color: #77a1ff;
    color: #fff;
  }

  .symmetry-tile:focus-visible,
  .symmetry-reset:focus-visible,
  .symmetry-btn:focus-visible {
    outline: 2px solid #9dbbff;
    outline-offset: 1px;
  }

  .symmetry-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }

  .symmetry-row input[type="range"] {
    flex: 1;
    min-width: 0;
  }

  .symmetry-adjust {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    width: 100%;
  }

  .symmetry-sliders {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 0.5rem;
    min-width: 0;
  }

  .symmetry-sliders .symmetry-row {
    flex-wrap: nowrap;
  }

  .symmetry-sliders label {
    min-width: 2.5rem;
  }

  .symmetry-checks {
    column-gap: 1.25rem;
  }

  .symmetry-reset {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 1.75rem;
    height: 1.75rem;
    padding: 0;
    border: none;
    border-radius: 0.375rem;
    background: none;
    color: #ccc;
    cursor: pointer;
  }

  .symmetry-reset svg {
    width: 1rem;
    height: 1rem;
  }

  .symmetry-reset:disabled {
    opacity: 0.3;
    cursor: default;
  }

  .symmetry-btn {
    padding: 0.375rem 0.75rem;
    border: 1px solid #555;
    border-radius: 0.375rem;
    background: #444;
    color: #ddd;
    font-family: inherit;
    font-size: 0.8125rem;
    cursor: pointer;
  }

  /* Room for the button, label and all, on one row (see the narrower steps in tool-settings). */
  @media (max-width: 1320px) {
    :host(:not([mobile])) {
      column-gap: 0.5rem;
    }

    :host(:not([mobile])) .section > input[type="range"] {
      width: 4rem;
    }

    :host(:not([mobile])) .brush-panel .section > input[type="range"] {
      width: 100%;
    }

    :host(:not([mobile])) .panel-trigger .chevron,
    :host(:not([mobile])) .shape-label {
      display: none;
    }
  }

  :host([mobile]) .symmetry-reset {
    width: 2.75rem;
    height: 2.75rem;
    margin: -0.375rem 0;
  }

  :host([mobile]) .symmetry-btn,
  :host([mobile]) .symmetry-check {
    min-height: 2.75rem;
  }
`;
