import { html, css, svg, nothing, type TemplateResult } from 'lit';
import { live } from 'lit/directives/live.js';
import type { DrawingContextValue } from '../contexts/drawing-context.js';
import {
  MAX_EDGE_AMOUNT, MIN_EDGE_AMOUNT, SELECTION_SHAPES, SELECT_MODES, type SelectMode, type SelectOptions,
} from '../tools/selection-options.js';
import { SELECTION_COMMANDS, WORKING, commandTitle, type SelectionCommand } from './selection-commands.js';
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

const dashedBox = svg`<path d="M4 4h16v16H4z" stroke-dasharray="4 2.4" stroke-dashoffset="2"/>`;

const commandIcons: Record<SelectionCommand, ReturnType<typeof svg>> = {
  'all': icon(svg`${dashedBox}<path d="M8.5 8.5h7v7h-7z" fill="currentColor"/>`),
  // A sheet, and the outline of what is drawn on it.
  'layer-pixels': icon(svg`<path d="M12 9l9 5-9 5-9-5z"/><circle cx="12" cy="6.5" r="4" stroke-width="1.75" stroke-dasharray="2.4 1.8"/>`),
  'invert': icon(svg`<path d="M3 3h18v18H3z"/><path d="M4 4h16v16H4zM12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10z" fill="currentColor" fill-rule="evenodd" stroke="none"/>`),
  'move-outline': icon(svg`<path d="M3 3h12v12H3z" stroke-dasharray="3 2.3" stroke-dashoffset="1.5"/><path d="M12 12l9 9M21 15.5V21h-5.5"/>`),
  'deselect': icon(svg`${dashedBox}<path d="M9 9l6 6M15 9l-6 6"/>`),
  'reselect': icon(svg`${dashedBox}<path d="M8 12.2l2.8 2.8L16 9.5"/>`),
  'grow': icon(svg`<path d="M8.5 8.5h7v7h-7z" fill="currentColor"/><path d="M4 7.5V4h3.5M16.5 4H20v3.5M20 16.5V20h-3.5M7.5 20H4v-3.5"/>`),
  'shrink': icon(svg`<path d="M4 4h16v16H4z" stroke-width="1.5" stroke-dasharray="2 3"/><path d="M8.5 8.5h7v7h-7z" fill="currentColor"/>`),
  // Solid in the middle, less and less further out.
  'soften': icon(svg`<circle cx="12" cy="12" r="3.5" fill="currentColor"/><circle cx="12" cy="12" r="6.75" stroke-width="1.75" opacity="0.6"/><circle cx="12" cy="12" r="10" stroke-width="1.75" opacity="0.3"/>`),
  'transform': icon(svg`<path d="M5 5h14v14H5z" stroke-width="1.5"/><path d="M3 3h4v4H3zM17 3h4v4h-4zM17 17h4v4h-4zM3 17h4v4H3z" fill="currentColor" stroke="none"/>`),
  'copy': icon(svg`<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>`),
  'cut': icon(svg`<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4L8.1 15.9M14.5 14.5L20 20M8.1 8.1L12 12"/>`),
  'duplicate': icon(svg`<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M15 12.5v5M12.5 15h5"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>`),
  'paste': icon(svg`<path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/>`),
  'fill': icon(svg`<path d="M3 11.5L11 3.5l8.5 8.5-7 7a2 2 0 0 1-2.8 0L3 12.5a.7.7 0 0 1 0-1z"/><path d="M3.5 12h16"/><path d="M21 16c1 1.5 1.5 2.3 1.5 3a1.5 1.5 0 0 1-3 0c0-.7.5-1.5 1.5-3z" fill="currentColor" stroke-width="1"/>`),
  'delete': icon(svg`<path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>`),
};

const brushIcon = icon(svg`<path d="M9.5 14.5L20 4M9 14a4 4 0 0 1 1.5 5.5C9 21.5 5.5 21.5 3 20.5c1.8-.8 1.7-2 2-3.5A3.5 3.5 0 0 1 9 14z"/>`);

const hints: Partial<Record<SelectOptions['shape'], string>> = {
  polygon: 'Click to set its corners, Enter to finish',
  wand: 'Click a colour to select its area',
};

/**
 * How to begin. On the bar, where it goes once something is selected, it is
 * the last thing there: nothing may move from under the pointer with it.
 */
export function renderSelectionHint(ctx: DrawingContextValue): TemplateResult | typeof nothing {
  const { selectOptions: { shape }, selectMode } = ctx.state;
  if (ctx.selection && !ctx.isMobile) return nothing;
  // Only a new selection leaves a drag inside for moving.
  const drag = selectMode === 'new' ? 'Drag to select, then drag inside to move' : 'Drag to select';
  return html`<div class="select-hint"><span>${hints[shape] ?? drag}</span></div>`;
}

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
          >${selectionShapeIcons[s]}<span>${label.replace('Rect', 'Rect\u00ad')}</span></button>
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
    ${ctx.isMobile ? renderSelectionHint(ctx) : nothing}
  `;
}

/** What the Selection panel's buttons do. */
export interface SelectionActions {
  run: (command: SelectionCommand) => void;
  /** Makes a brush tip of the selected pixels. */
  defineBrush: () => void;
  /** What came of that. */
  brushMessage: unknown;
}

/**
 * All that can be done to the selection and with what it holds: the desktop's
 * Selection panel, and on a phone the rest of the tool's sheet.
 */
export function renderSelectionCommands(ctx: DrawingContextValue, { run, defineBrush, brushMessage }: SelectionActions): TemplateResult {
  const { selection, selectionBusy: busy, state: { selectOptions: options } } = ctx, everything = selection?.everything === true;
  // A button that can't be used stays where the keyboard is, or a keyboard
  // would be back at the start after Cut, or for a moment after each Grow.
  const button = (id: string, label: string, title: string, image: unknown, off: boolean, act: () => void) => html`
    <button class="command-btn" data-command=${id} title=${title} aria-disabled=${off ? 'true' : 'false'} @click=${() => { if (!off) act(); }}
    >${image}<span>${label}</span></button>
  `;
  const command = (id: SelectionCommand, off = !!SELECTION_COMMANDS[id].needsSelection && !selection) =>
    button(id, SELECTION_COMMANDS[id].label, commandTitle(id), commandIcons[id], off, () => run(id));
  const setAmount = (e: Event) => ctx.setSelectOptions({ amount: Number((e.target as HTMLInputElement).value) || options.amount });
  return html`
    <div class="selection-size">${busy ? WORKING
      : selection ? `Selected: ${selection.bounds.w} \u00d7 ${selection.bounds.h}` : 'Nothing selected'}</div>
    <div class="command-grid five" role="group" aria-label="Selection">
      ${command('all')}${command('layer-pixels')}${command('invert')}${command('move-outline')}
      ${selection ? command('deselect') : command('reselect', !ctx.canReselect)}
    </div>
    <div class="panel-heading" id="edge-heading">Edge</div>
    <div class="edge-amount">
      <label for="edge-amount">Amount</label>
      <input id="edge-amount" type="range" min=${MIN_EDGE_AMOUNT} max=${MAX_EDGE_AMOUNT} step="1" .value=${live(String(options.amount))}
        aria-valuetext=${`${options.amount} pixels`} @input=${setAmount} />
      <input class="transform-input" type="number" min=${MIN_EDGE_AMOUNT} max=${MAX_EDGE_AMOUNT} step="1" .value=${live(String(options.amount))}
        aria-label="Amount in pixels" @change=${setAmount} @keydown=${(e: KeyboardEvent) => { if (e.key === 'Enter') setAmount(e); }} />
      <span class="transform-suffix">px</span>
    </div>
    <label class="checkbox-label edge-check ${everything ? 'off' : ''}" title=${everything
      ? 'With everything selected, the page\'s edge is the only one there is'
      : 'Shrink and Soften the page\'s edge too. Off, a selection that reaches it stays full along it.'}>
      <input type="checkbox" .checked=${live(everything || options.atPageEdge)} ?disabled=${everything}
        @change=${(e: Event) => ctx.setSelectOptions({ atPageEdge: (e.target as HTMLInputElement).checked })} />
      Also at the page's edge
    </label>
    <div class="command-grid three" role="group" aria-labelledby="edge-heading">
      ${command('grow', !selection || busy || everything)}${command('shrink', !selection || busy)}${command('soften', !selection || busy)}
    </div>
    <div class="panel-heading" id="pixels-heading">Selected pixels</div>
    <div class="command-grid four" role="group" aria-labelledby="pixels-heading">
      ${(['transform', 'copy', 'cut', 'duplicate', 'paste', 'fill', 'delete'] as const).map(id => command(id))}
      ${button('brush', 'Define brush', 'Make a brush tip from the selection: dark parts paint, light and transparent parts don\'t.', brushIcon, !selection, defineBrush)}
    </div>
    ${brushMessage}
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
    color: #a0a0a0;
    font-size: 0.75rem;
  }

  /* On the bar it has what room is left, and shows if that is enough. So it never takes a row, however wide the editor is, and nothing moves as it comes and goes. */
  :host(:not([mobile])) .select-hint {
    flex: 1 1 0;
    min-width: 0;
    /* It takes the gap before it back, which would be a row's end too. */
    margin-left: -1rem;
    container-type: inline-size;
  }

  :host(:not([mobile])) .select-hint span {
    display: none;
    margin-left: 1rem;
    white-space: nowrap;
  }

  @container (min-width: 16.5rem) {
    :host(:not([mobile])) .select-hint span {
      display: block;
    }
  }

  :host(:not([mobile])) .select-tolerance > input[type="range"] {
    width: 72px;
  }

  /* The other buttons with a panel drop theirs where the bar is narrow; the select tool's has room. */
  :host(:not([mobile])) [data-panel="selection"] .panel-trigger .chevron {
    display: inline;
  }

  .selection-panel {
    width: 26.5rem;
    max-width: calc(100vw - 1rem);
    max-height: calc(100vh - 6rem);
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  .selection-size {
    font-variant-numeric: tabular-nums;
  }

  .command-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.375rem;
    width: 100%;
  }

  .command-btn {
    display: flex;
    align-items: center;
    gap: 0.375rem;
    box-sizing: border-box;
    min-height: 2rem;
    padding: 0 0.5rem;
    border: 1px solid #555;
    border-radius: 0.375rem;
    background: #444;
    color: #ddd;
    font-family: inherit;
    font-size: 0.8125rem;
    text-align: left;
    cursor: pointer;
  }

  .command-btn svg {
    flex: none;
    width: 1.125rem;
    height: 1.125rem;
    color: #bbb;
  }

  @media (hover: hover) {
    .command-btn:hover:not([aria-disabled="true"]) {
      background: #555;
      color: #fff;
    }
  }

  .command-btn:focus-visible {
    outline: 2px solid #9dbbff;
    outline-offset: 1px;
  }

  .command-btn[aria-disabled="true"] {
    opacity: 0.4;
    cursor: default;
  }

  .edge-amount {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    width: 100%;
  }

  .edge-amount input[type="range"],
  :host(:not([mobile])) .edge-amount input[type="range"] {
    flex: 1;
    min-width: 0;
  }

  .edge-check.off {
    opacity: 0.6;
    cursor: default;
  }

  /* No room for words: each option is a button that stays down. */
  @media (max-width: 1260px) {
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

  :host([mobile]) .command-grid.five {
    grid-template-columns: repeat(5, minmax(0, 1fr));
  }

  :host([mobile]) .command-grid.four {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }

  :host([mobile]) .command-btn {
    flex-direction: column;
    justify-content: center;
    gap: 0.25rem;
    min-height: 3.25rem;
    padding: 0.375rem 0.125rem;
    font-size: 0.6875rem;
    line-height: 1.15;
    text-align: center;
  }

  :host([mobile]) .selection-size,
  :host([mobile]) .command-grid + .panel-heading {
    margin-top: 0.5rem;
  }

  :host([mobile]) .edge-check,
  :host([mobile]) .edge-amount .transform-input {
    box-sizing: border-box;
    min-height: 2.75rem;
  }
`;
