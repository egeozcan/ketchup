import { html, css, svg, nothing, type TemplateResult } from 'lit';
import type { DrawingContextValue } from '../contexts/drawing-context.js';
import { SELECTION_SHAPES, SELECT_MODES, type SelectMode, type SelectOptions } from '../tools/selection-options.js';
import { selectionShapeIcons, selectionShapeLabels, selectionShapeShortcuts } from './tool-icons.js';

const icon = (body: ReturnType<typeof svg>) => svg`
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

/** What is selected after a second square is drawn over a first, filled. */
const modeIcons: Record<SelectMode, ReturnType<typeof svg>> = {
  new: icon(svg`<path d="M5 5h14v14H5z" fill="currentColor"/>`),
  add: icon(svg`<path d="M3 3h12v6h6v12H9v-6H3z" fill="currentColor"/>`),
  subtract: icon(svg`<path d="M3 3h12v6H9v6H3z" fill="currentColor"/><path d="M15 9h6v12H9v-6" stroke-width="1.5" stroke-dasharray="2 3"/>`),
  intersect: icon(svg`<path d="M9 9h6v6H9z" fill="currentColor"/><path d="M15 9V3H3v12h6M15 9h6v12H9v-6" stroke-width="1.5" stroke-dasharray="2 3"/>`),
};

const modeLabels: Record<SelectMode, { short: string; label: string; keys?: string }> = {
  new: { short: 'New', label: 'New selection' },
  add: { short: 'Add', label: 'Add to selection', keys: 'Shift' },
  subtract: { short: 'Subtract', label: 'Subtract from selection', keys: 'Alt' },
  intersect: { short: 'Intersect', label: 'Intersect with selection', keys: 'Shift+Alt' },
};

const withKeys = (label: string, keys: string | undefined) => (keys ? `${label} (${keys})` : label);

type Switch = 'smooth' | 'connected' | 'allLayers';

const switches: Record<Switch, { label: string; title: string; icon: ReturnType<typeof svg> }> = {
  smooth: {
    label: 'Smooth edge',
    title: 'Smooth edge: pixels the outline runs through are partly selected. Off for pixel art.',
    icon: icon(svg`<path d="M3 20C12 20 12 4 21 4"/><path d="M3 14c4 0 5-3 6-6M15 16c1-3 2-6 6-6" stroke-width="1.5" stroke-dasharray="2 3"/>`),
  },
  connected: {
    label: 'Connected',
    title: 'Connected: only pixels that hang together with the one you click, not all like it',
    icon: icon(svg`<path d="M9.5 14.5l5-5"/><path d="M11 6.5l1.5-1.5a4.6 4.6 0 0 1 6.5 6.5L17.5 13"/><path d="M13 17.5L11.5 19A4.6 4.6 0 0 1 5 12.5L6.5 11"/>`),
  },
  allLayers: {
    label: 'All layers',
    title: 'All layers: goes by the drawing as it looks, not by the active layer alone',
    icon: icon(svg`<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 12.5l9 5 9-5M3 17l9 5 9-5" stroke-width="1.75"/>`),
  },
};

const hints: Partial<Record<SelectOptions['shape'], string>> = {
  polygon: 'Click to set its corners, Enter to finish',
  wand: 'Click a colour to select its area',
};

/** The select tool's shapes, modes and options, for the desktop bar and the phone's tool sheet. */
export function renderSelectionControls(ctx: DrawingContextValue): TemplateResult {
  const { selectOptions: options, selectMode } = ctx.state, { shape } = options;
  const check = (key: Switch) => html`
    <label class="select-check ${options[key] ? 'on' : ''}" title=${switches[key].title}>
      <input type="checkbox" .checked=${options[key]}
        @change=${(e: Event) => ctx.setSelectOptions({ [key]: (e.target as HTMLInputElement).checked })} />
      ${switches[key].icon}
      <span>${switches[key].label}</span>
    </label>
  `;
  return html`
    <div class="select-group" role="group" aria-label="Shape">
      ${SELECTION_SHAPES.map(s => {
        const label = selectionShapeLabels[s];
        return html`
          <button class="select-btn ${s === shape ? 'active' : ''}" data-shape=${s} title=${withKeys(label, selectionShapeShortcuts[s])}
            aria-label=${label} aria-pressed=${s === shape ? 'true' : 'false'} @click=${() => ctx.setSelectOptions({ shape: s })}
          >${selectionShapeIcons[s]}<span>${label}</span></button>
        `;
      })}
    </div>
    <div class="separator"></div>
    <div class="select-group" role="group" aria-label="What it does to the selection">
      ${SELECT_MODES.map(mode => {
        const { short, label, keys } = modeLabels[mode];
        return html`
          <button class="select-btn ${mode === selectMode ? 'active' : ''}" data-mode=${mode} title=${withKeys(label, keys)}
            aria-label=${label} aria-pressed=${mode === selectMode ? 'true' : 'false'} @click=${() => ctx.setSelectMode(mode)}
          >${modeIcons[mode]}<span>${short}</span></button>
        `;
      })}
    </div>
    ${shape === 'rectangle' ? nothing : html`
      <div class="separator"></div>
      ${shape === 'wand' ? html`
        <div class="section select-tolerance">
          <label title="How different a colour may be and still be selected">Tolerance</label>
          <input type="range" min="0" max="255" aria-label="Wand tolerance" title="How different a colour may be and still be selected"
            .value=${String(options.tolerance)}
            @input=${(e: Event) => ctx.setSelectOptions({ tolerance: Number((e.target as HTMLInputElement).value) })} />
          <span class="size-value">${options.tolerance}</span>
        </div>
      ` : nothing}
      <div class="select-checks">
        ${check('smooth')}
        ${shape === 'wand' ? html`${check('connected')}${check('allLayers')}` : nothing}
      </div>
    `}
    ${ctx.selection ? nothing : html`<div class="select-hint ${shape === 'wand' ? 'wide' : ''}">${hints[shape] ?? 'Drag to select, then drag inside to move'}</div>`}
  `;
}

export const selectionStyles = css`
  .select-group {
    display: flex;
    gap: 0.125rem;
  }

  .select-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    width: 34px;
    height: 2rem;
    padding: 0;
    border: 1px solid #555;
    border-radius: 0.375rem;
    background: #444;
    color: #bbb;
    font-family: inherit;
    cursor: pointer;
  }

  .select-btn svg,
  .select-check svg {
    flex: none;
    width: 1.125rem;
    height: 1.125rem;
  }

  @media (hover: hover) {
    .select-btn:hover {
      background: #555;
      color: #fff;
    }
  }

  .select-btn.active {
    background: #5b8cf7;
    border-color: #77a1ff;
    color: #fff;
  }

  .select-btn:focus-visible {
    outline: 2px solid #9dbbff;
    outline-offset: 1px;
  }

  .select-checks {
    display: flex;
    gap: 0.75rem;
  }

  .select-check {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    cursor: pointer;
  }

  .select-check input {
    accent-color: #5b8cf7;
  }

  .select-check svg,
  :host(:not([mobile])) .select-btn span {
    display: none;
  }

  .select-hint {
    color: #888;
    font-size: 0.75rem;
  }

  :host(:not([mobile])) .select-tolerance > input[type="range"] {
    width: 72px;
  }

  /* The wand has the most options, and leaves room for its hint only here. */
  @media (max-width: 1399px) {
    :host(:not([mobile])) .select-hint.wide {
      display: none;
    }
  }

  /* No room for words: each option is a button that stays down. */
  @media (max-width: 1199px) {
    :host(:not([mobile])) .select-hint {
      display: none;
    }

    :host(:not([mobile])) .select-checks {
      gap: 0.125rem;
    }

    :host(:not([mobile])) .select-check {
      position: relative;
      justify-content: center;
      box-sizing: border-box;
      width: 34px;
      height: 2rem;
      border: 1px solid #555;
      border-radius: 0.375rem;
      background: #444;
      color: #bbb;
    }

    :host(:not([mobile])) .select-check.on {
      background: #5b8cf7;
      border-color: #77a1ff;
      color: #fff;
    }

    :host(:not([mobile])) .select-check:focus-within {
      outline: 2px solid #9dbbff;
      outline-offset: 1px;
    }

    :host(:not([mobile])) .select-check svg {
      display: block;
    }

    :host(:not([mobile])) .select-check span {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }

    :host(:not([mobile])) .select-check input {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      margin: 0;
      opacity: 0;
      cursor: pointer;
    }
  }

  :host([mobile]) .select-group {
    display: grid;
    grid-auto-columns: minmax(0, 1fr);
    grid-auto-flow: column;
    gap: 0.375rem;
    width: 100%;
  }

  :host([mobile]) .select-btn {
    flex-direction: column;
    gap: 0.25rem;
    width: auto;
    height: auto;
    min-height: 3.25rem;
    padding: 0.375rem 0.125rem;
    color: #ccc;
    font-size: 0.6875rem;
    line-height: 1.15;
  }

  :host([mobile]) .select-btn.active {
    color: #fff;
  }

  :host([mobile]) .select-checks {
    flex-wrap: wrap;
    column-gap: 1.25rem;
    row-gap: 0;
    width: 100%;
  }

  :host([mobile]) .select-check {
    min-height: 2.75rem;
  }
`;
