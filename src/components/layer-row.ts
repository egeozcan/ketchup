// src/components/layer-row.ts
//
// The rows of the layers list.

import { css, html, nothing, svg, type TemplateResult } from 'lit';
import type { DrawingContextValue } from '../contexts/drawing-context.js';
import { ADJUSTMENTS, adjustmentLabel, isFilter, whyWithoutEffect } from '../engine/adjustments.js';
import { depthOf, isAtEnd, isShown, itemOf } from '../engine/layer-tree.js';
import { BLEND_MODE_LABELS, type GroupBlendMode } from '../engine/types.js';
import { quoted } from '../files/file-problem.js';
import { isPixelLayer, type Layer } from '../types.js';
import { inOneStep } from '../utils/held-key.js';
import { MOD_KEY } from '../utils/platform.js';
import { layerCommandRefusal, layerCommandTitle, type LayerCommand, type MaskCommand } from './layer-commands.js';

const icon = (body: ReturnType<typeof svg>) => svg`
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

const eyeOpen = icon(svg`<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>`);
const eyeClosed = icon(svg`<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/>`);
const lockOpen = icon(svg`<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.5-2"/>`);
const lockClosed = icon(svg`<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>`);
const folder = icon(svg`<path d="M3 6a1 1 0 0 1 1-1h5l2 3h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/>`);
export const adjustmentIcon = icon(svg`<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/>`);
const filterIcon = icon(svg`<path d="M10 5l1.9 5.1L17 12l-5.1 1.9L10 19l-1.9-5.1L3 12l5.1-1.9z" fill="currentColor"/><path d="M18.5 3.5v5M16 6h5M18.5 16v4M16.5 18h4"/>`);
/** The mask's own buttons, and one that is turned off crossed out. */
const maskIcons = {
  toggle: icon(svg`<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="12" cy="12" r="3.5"/>`),
  alone: icon(svg`<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M12 5h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-7z" fill="currentColor"/>`),
  invert: icon(svg`<path d="M7 4v14M3.5 14.5L7 18l3.5-3.5M17 20V6M13.5 9.5L17 6l3.5 3.5"/>`),
  link: icon(svg`<path d="M10 14l4-4M8.5 11L6 13.5a3.2 3.2 0 0 0 4.5 4.5L13 15.5M11 8.5L13.5 6a3.2 3.2 0 0 1 4.5 4.5L15.5 13"/>`),
  select: icon(svg`<rect x="4" y="5" width="16" height="14" rx="1" stroke-dasharray="3.4 2.6"/>`),
  apply: icon(svg`<path d="M5 12.5l5 5 9-11"/>`),
  delete: icon(svg`<path d="M4 6h16M18 6l-1 14H7L6 6M9 6V3h6v3"/>`),
};
const pen = icon(svg`<path d="M17 3l4 4L8 20H4v-4z"/>`);
const marked = icon(svg`<circle cx="12" cy="12" r="10" fill="#5b8cf7" stroke="#5b8cf7"/><path d="M7.5 12.5l3 3 6-6.5" stroke="#fff" stroke-width="2.5"/>`);
const unmarked = icon(svg`<circle cx="12" cy="12" r="10"/>`);
/** Down to the layer below, to which it is clipped, or which it works on. */
const clip = icon(svg`<path d="M5 5h10v13M10 13.5l5 5 5-5"/>`);

/** How far a row is set in for the groups it is in: less for each once that goes on. */
export const insetOf = (depth: number): number => 12 * Math.min(depth, 2) + 4 * Math.max(0, depth - 2);
/** And so much more for a filter that is for a clipped layer alone. */
export const FILTER_INSET = 10;

export const layerRowStyles = css`
  .layer-row {
    position: relative;
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    padding: 6px 8px;
    min-height: 61px;
    background: #3a3a3a;
    border-bottom: 1px solid #333;
    cursor: pointer;
    transition: background 0.1s ease;
    touch-action: none;
  }

  /* A finger scrolls the list, and picks a row up by holding it (LayerDrag). */
  .layer-list.scrolls .layer-row {
    touch-action: pan-y;
  }

  .compact .layer-row {
    min-height: 45px;
  }

  @media (hover: hover) {
    .layer-row:hover {
      background: #424242;
    }
  }

  .layer-row.active {
    background: #3a3a5c;
  }

  /* The active layer is in this group, which is closed. */
  .layer-row.holds-active {
    background: #37374a;
  }

  .layer-row.marked {
    background: #35507e;
  }

  .layer-row.active.marked {
    background: #3f5a94;
  }

  .layer-row.dragging {
    opacity: 0.4;
  }

  .layer-row.lifted {
    z-index: 1;
    opacity: 0.85;
    transform: scale(1.03);
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.5);
  }

  .layer-row.drop-into {
    outline: 2px solid #5b8cf7;
    outline-offset: -2px;
  }

  .layer-row-main {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 4px;
    min-height: 24px;
    cursor: grab;
  }

  .layer-row-main:active {
    cursor: grabbing;
  }

  /* Every button in a row is at least 24px square (WCAG 2.5.8 target size);
     no other spacing keeps two stacked arrows clear of each other. */
  .row-btn {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    width: 24px;
    height: 24px;
    padding: 0;
    border: none;
    border-radius: 4px;
    background: transparent;
    color: #bbb;
    font-size: 0.625rem;
    line-height: 1;
    cursor: pointer;
  }

  /* (By touch it would stay after the tap.) */
  @media (hover: hover) {
    .row-btn:hover:not([aria-disabled='true']) {
      background: #555;
      color: #fff;
    }
  }

  /* Not :disabled: a button that can't be used just now keeps the keyboard
     focus (at the end of the list it would jump to the other arrow, and a
     repeated key move the layer back). */
  .row-btn[aria-disabled='true'] {
    opacity: 0.25;
    cursor: default;
  }

  .row-btn svg {
    width: 14px;
    height: 14px;
  }

  .vis-btn.hidden,
  .lock-btn {
    color: #888;
  }

  .lock-btn[aria-pressed='true'] {
    color: #f2c14e;
  }

  .clip-btn {
    border: 1px solid #555;
  }

  .clip-btn[aria-pressed='true'] {
    border-color: #5b8cf7;
    background: #5b8cf7;
    color: #fff;
  }

  .mark-box {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    color: #999;
  }

  .mark-box svg {
    width: 18px;
    height: 18px;
  }

  /* What the active layer is called has to be read, also where it doesn't show. */
  .layer-row.unseen:not(.active) .layer-name,
  .layer-row.unseen .layer-pic {
    opacity: 0.45;
  }

  .clip-mark {
    flex: none;
    width: 10px;
    margin-right: -2px;
    color: #aaa;
  }

  .clip-mark svg {
    display: block;
    width: 12px;
    height: 12px;
  }

  /* ── The picture, or what stands in its place ─ */
  .layer-pic {
    position: relative;
    display: flex;
    flex: none;
    align-items: center;
    color: #bbb;
  }

  .layer-thumb,
  .mask-thumb {
    display: block;
    width: 48px;
    height: 36px;
    border-radius: 3px;
    border: 1px solid #555;
  }

  .compact .layer-thumb,
  .compact .mask-thumb {
    width: 32px;
    height: 24px;
  }

  .layer-icon {
    display: flex;
  }

  /* With a mask, a layer's picture and that of its mask are buttons, and the one being edited has the ring. */
  .pic-btn {
    position: relative;
    display: flex;
    flex: none;
    padding: 0;
    border: none;
    border-radius: 3px;
    background: none;
    color: inherit;
    cursor: pointer;
  }

  .pic-btn + .pic-btn {
    margin-left: 4px;
  }

  .pic-btn.edited {
    box-shadow: 0 0 0 2px #fff;
  }

  .pic-btn:focus-visible {
    outline: 2px solid #5b8cf7;
    outline-offset: 2px;
  }

  .mask-off::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: 3px;
    background:
      linear-gradient(to top right, transparent calc(50% - 1.5px), #e5484d calc(50% - 1.5px) calc(50% + 1.5px), transparent calc(50% + 1.5px)),
      linear-gradient(to bottom right, transparent calc(50% - 1.5px), #e5484d calc(50% - 1.5px) calc(50% + 1.5px), transparent calc(50% + 1.5px));
  }

  .layer-icon svg,
  .adjust-btn svg {
    width: 20px;
    height: 20px;
  }

  .adjust-btn[aria-expanded='true'] {
    color: #8fb0ff;
  }

  /* What there is to know of a layer that nothing can be done with. */
  .layer-note {
    padding-left: 26px;
    color: #e0b060;
    font-size: 0.6875rem;
  }

  .lock-badge {
    position: absolute;
    right: -2px;
    bottom: -2px;
    width: 10px;
    height: 10px;
    padding: 1px;
    border-radius: 3px;
    background: #2c2c2c;
    color: #f2c14e;
  }

  .lock-badge svg {
    display: block;
    width: 10px;
    height: 10px;
  }

  /* ── The name ───────────────────────────────── */
  .layer-name {
    /* What it says to screen readers alone stays inside, or it would make the row wider. */
    position: relative;
    flex: 1;
    min-width: 0;
    overflow: hidden;
    padding: 0;
    border: none;
    border-radius: 2px;
    background: none;
    color: inherit;
    font: inherit;
    font-size: 0.75rem;
    line-height: 22px;
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
    cursor: inherit;
  }

  .layer-name:focus-visible {
    outline: 2px solid #5b8cf7;
  }

  .layer-name-input {
    flex: 1;
    min-width: 0;
    font-size: 0.75rem;
    background: #222;
    border: 1px solid #5b8cf7;
    border-radius: 3px;
    color: #ddd;
    padding: 1px 4px;
    outline: 2px solid transparent;
    font-family: inherit;
  }

  .reorder-btns {
    display: flex;
    flex: none;
    flex-direction: column;
  }

  .reorder-btn {
    color: #888;
    font-size: 0.5rem;
  }

  /* ── What the active layer has besides ──────── */
  .opacity-row {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 4px;
    padding-left: 26px;
  }

  .opacity-row .reorder-btns {
    flex-direction: row;
  }

  .opacity-row input[type='range'] {
    flex: 1;
    height: 4px;
    accent-color: #5b8cf7;
    min-width: 0;
  }

  .opacity-value {
    font-size: 0.6875rem;
    color: #aaa;
    min-width: 28px;
    text-align: right;
  }

  .mask-btns {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-top: 4px;
    padding-left: 26px;
  }

  .mask-btns .row-btn {
    border: 1px solid #555;
  }

  /* A tablet, or a phone on its side: as large as goes into one line. */
  @media (pointer: coarse) {
    .mask-btns .row-btn {
      flex: 1 0 27px;
      max-width: 36px;
      height: 32px;
    }
  }

  .mask-btns [aria-pressed='true'] {
    border-color: #5b8cf7;
    background: #5b8cf7;
    color: #fff;
  }

  .blend-mode-select {
    flex: 1;
    min-width: 0;
    background: #444;
    color: #ddd;
    border: 1px solid #555;
    border-radius: 4px;
    padding: 2px 4px;
    font-size: 0.75rem;
    cursor: pointer;
  }

  /* ── On the phone ───────────────────────────── */
  .touch .fold-btn {
    width: 30px;
    height: 44px;
    margin: -4px 0;
    font-size: 0.75rem;
  }

  .touch .adjust-btn {
    width: 32px;
    height: 44px;
    margin: -4px 0;
  }

  .touch .rename-btn {
    width: 28px;
    height: 28px;
  }

  .touch .clip-btn,
  .touch .mask-btns .row-btn {
    width: 36px;
    height: 32px;
  }

  .touch .blend-mode-select {
    height: 32px;
  }
`;

/** What the command to show a mask alone is called while one is. */
export const MASK_ALONE_ENDS = 'Show the drawing again';

/** What a row has to do that the context doesn't do for it. */
export interface LayerRowHost {
  readonly ctx: DrawingContextValue;
  /** What a command from this row is for: this layer, or all that are marked with it. */
  idsFor(id: string): readonly string[];
  /** Does a command with those. */
  run(command: LayerCommand, id: string): void;
  /** Does one with this layer alone, whatever is marked. */
  runHere(command: LayerCommand, id: string): void;
  /** A press on the row or its name, and on anything in it that isn't a control. */
  onRowClick(id: string, e: MouseEvent): void;
  onNameKeyDown(id: string, e: KeyboardEvent): void;
  onContextMenu(id: string, e: MouseEvent): void;
  startRename(id: string): void;
  /** The field for the name, while it is being changed. */
  renderRename(layer: Layer): TemplateResult;
  /** Moves the layer a row up or down. */
  step(id: string, up: boolean, e: Event): void;
}

/** How the list is shown just now. */
export interface LayerListLook {
  /** Small pictures, and all but the most needed buttons in the active row alone, so that names keep their room. */
  compact: boolean;
  /** The layers that are marked, if that is being done. */
  marks: ReadonlySet<string> | null;
  /** Presses on rows mark them, and each has a box that says whether it is. */
  choosing: boolean;
  /** The one whose name is being changed. */
  renaming: string | null;
  /** What is being dragged, whether it was picked up by holding it, and the group it would go into. */
  moving: ReadonlySet<string> | null;
  lifted: boolean;
  into: string | null;
}

function renderModes(layer: Layer, layers: readonly Layer[]) {
  const item = itemOf(layers, layer.id);
  // Such a group is laid as one layer all the same (`stackTree`).
  const whole = !!item?.base || !!item?.clipped.length;
  const modes: [GroupBlendMode, string][] = [
    ...(layer.kind === 'group' ? [['pass-through', whole ? 'Pass through (as Normal)' : 'Pass through'] as [GroupBlendMode, string]] : []),
    ...Object.entries(BLEND_MODE_LABELS) as [GroupBlendMode, string][],
  ];
  return modes.map(([value, label]) => html`<option value=${value} .selected=${layer.blendMode === value}>${label}</option>`);
}

const PICTURE_TITLE = `${MOD_KEY}click selects this layer's pixels. With Shift it adds them, with Alt it subtracts them.`;
const MASK_TITLE = `Edit the mask (Shift+M). ${MOD_KEY}click selects what it shows; with Shift that is added, with Alt subtracted.`;

/** What of a layer is edited: of the active one with a mask, which of its two pictures has the ring. */
function ringOf(layer: Layer, { ctx }: LayerRowHost): 'layer' | 'mask' | null {
  const { activeLayerId, editMask } = ctx.state;
  if (layer.id !== activeLayerId || !layer.mask) return null;
  return editMask || layer.kind === 'adjustment' ? 'mask' : 'layer';
}

/** A layer's picture, a button if there is a mask to choose instead of it. */
function pictureButton(layer: Layer, host: LayerRowHost, picture: TemplateResult) {
  if (!layer.mask || layer.kind === 'adjustment') return picture;
  const edited = ringOf(layer, host) === 'layer';
  return html`
    <button class="pic-btn ${edited ? 'edited' : ''}" aria-pressed=${String(edited)}
      aria-label=${`${layer.kind === 'group' ? 'Whole group' : 'Edit layer'} ${layer.name}`}
    >${picture}</button>`;
}

function renderMask(layer: Layer, host: LayerRowHost) {
  if (!layer.mask) return nothing;
  const edited = ringOf(layer, host) === 'mask', { enabled } = layer.mask;
  return html`
    <button class="pic-btn mask-pic ${edited ? 'edited' : ''} ${enabled ? '' : 'mask-off'}" data-mask aria-pressed=${String(edited)}
      aria-label=${`Edit mask of ${layer.name}${enabled ? '' : ', turned off'}`} title=${MASK_TITLE}
    ><canvas class="mask-thumb" width="48" height="36"></canvas></button>`;
}

/** What can be done with the active layer's mask. */
function renderMaskCommands(layer: Layer, host: LayerRowHost) {
  if (!layer.mask) return nothing;
  const button = (command: MaskCommand, picture: ReturnType<typeof icon>, label: string, pressed?: boolean, title = label) => html`
    <button class="row-btn" data-command=${command} aria-label=${label} aria-pressed=${pressed === undefined ? nothing : String(pressed)}
      title=${layerCommandRefusal(command, host.ctx.state.layers, [layer.id]) ?? title}
      aria-disabled=${layerCommandRefusal(command, host.ctx.state.layers, [layer.id]) === null ? 'false' : 'true'}
      @click=${() => host.runHere(command, layer.id)}
    >${picture}</button>`;
  const { enabled, linked } = layer.mask, { maskAlone } = host.ctx.state;
  return html`
    <div class="mask-btns" role="group" aria-label=${`Mask of ${layer.name}`}>
      ${button('toggle-mask', maskIcons.toggle, 'Use mask', enabled, enabled ? 'Turn mask off' : 'Turn mask on')}
      ${button('show-mask', maskIcons.alone, 'Show mask alone', maskAlone, maskAlone ? MASK_ALONE_ENDS : 'Show mask alone')}
      ${button('invert-mask', maskIcons.invert, 'Invert mask')}
      ${button('link-mask', maskIcons.link, 'Move with layer', linked, linked ? 'Keep mask in place when the layer moves' : 'Move mask with layer')}
      ${button('select-mask', maskIcons.select, 'Select from mask')}
      ${layer.kind ? nothing : button('apply-mask', maskIcons.apply, 'Apply mask', undefined, 'Apply mask: delete what it hides')}
      ${button('delete-mask', maskIcons.delete, 'Delete mask')}
    </div>`;
}

function renderPicture(layer: Layer, host: LayerRowHost, withBadge: boolean) {
  const { ctx } = host;
  if (layer.kind === 'group') {
    return html`
      <button class="row-btn fold-btn" aria-label=${`Layers in ${layer.name}`} aria-expanded=${layer.closed ? 'false' : 'true'}
        title=${layer.closed ? 'Show what is in this group' : 'Fold this group'}
        @click=${() => ctx.setGroupClosed(layer.id, !layer.closed)}
      >${layer.closed ? '\u25b8' : '\u25be'}</button>
      ${pictureButton(layer, host, html`<span class="layer-icon" data-pixels title=${PICTURE_TITLE}>${folder}</span>`)}`;
  }
  if (layer.kind === 'adjustment') {
    const label = adjustmentLabel(layer.adjustment), open = ctx.adjusting === layer.id;
    // Settings of a kind that isn't known can't be shown.
    if (!ADJUSTMENTS.has(layer.adjustment.type)) return html`<span class="layer-icon" title=${label}>${adjustmentIcon}</span>`;
    return html`
      <button class="row-btn adjust-btn" aria-label=${`Settings of ${layer.name}`} aria-expanded=${open ? 'true' : 'false'}
        title=${`${label}: ${open ? 'hide' : 'show'} the settings`}
        @click=${(e: MouseEvent) => ctx.editAdjustment(open ? null : layer.id, e.detail === 0)}
      >${isFilter(layer) ? filterIcon : adjustmentIcon}</button>`;
  }
  return html`
    ${pictureButton(layer, host, html`<canvas class="layer-thumb" data-pixels width="48" height="36" title=${PICTURE_TITLE}></canvas>`)}
    ${withBadge && layer.alphaLocked ? html`<span class="lock-badge" title="Transparent pixels are locked">${lockClosed}</span>` : nothing}`;
}

export function renderLayerRow(layer: Layer, layers: readonly Layer[], host: LayerRowHost, look: LayerListLook): TemplateResult {
  const { ctx } = host, { id, name } = layer, { compact, marks, moving } = look;
  const setOpacity = inOneStep(({ value }, done) => ctx.setLayerOpacity(id, Number(value) / 100, done));
  const { activeLayerId } = ctx.state, isActive = id === activeLayerId, isMarked = marks?.has(id) ?? false;
  const item = itemOf(layers, id), base = item?.base?.layer, group = item?.parent?.layer;
  const inset = insetOf(depthOf(layers, id)) + (item?.base?.base ? FILTER_INSET : 0), onBase = isFilter(layer) ? 'works on' : 'clipped to';
  let holdsActive = false;
  if (layer.kind === 'group' && layer.closed) {
    for (let up = itemOf(layers, activeLayerId)?.parent; up; up = up.parent) if (up.layer === layer) holdsActive = true;
  }
  const classes = [
    'layer-row', isActive && 'active', holdsActive && 'holds-active', isMarked && 'marked', moving?.has(id) && (look.lifted ? 'lifted' : 'dragging'),
    look.into === id && 'drop-into', layer.visible && !isShown(layers, id) && 'unseen',
  ].filter(Boolean).join(' ');

  const lock = isPixelLayer(layer) ? html`
    <button class="row-btn lock-btn" aria-label=${`Lock transparent pixels of ${name}`} aria-pressed=${layer.alphaLocked ? 'true' : 'false'}
      title=${layer.alphaLocked ? 'Unlock transparent pixels' : 'Lock transparent pixels'}
      @click=${() => ctx.setLayerAlphaLocked(id, !layer.alphaLocked)}
    >${layer.alphaLocked ? lockClosed : lockOpen}</button>` : nothing;
  const step = (up: boolean) => html`
    <button class="row-btn reorder-btn" title=${up ? 'Move up' : 'Move down'} aria-label=${`Move ${name} ${up ? 'up' : 'down'}`}
      aria-disabled=${isAtEnd(layers, id, up) ? 'true' : 'false'}
      @click=${(e: Event) => host.step(id, up, e)}
    >${up ? '\u25b2' : '\u25bc'}</button>`;
  const steps = () => html`<div class="reorder-btns">${step(true)}${step(false)}</div>`;

  return html`
    <div class=${classes} role="listitem" data-layer-id=${id} style=${inset ? `padding-left: ${8 + inset}px` : nothing}
      @click=${(e: MouseEvent) => host.onRowClick(id, e)}
      @contextmenu=${(e: MouseEvent) => host.onContextMenu(id, e)}
    >
      <div class="layer-row-main">
        ${look.choosing ? html`<span class="mark-box">${isMarked ? marked : unmarked}</span>` : html`
          <button class="row-btn vis-btn ${layer.visible ? '' : 'hidden'}" title=${layer.visible ? 'Hide layer' : 'Show layer'}
            aria-label=${`${layer.visible ? 'Hide' : 'Show'} ${name}`}
            @click=${() => ctx.setLayerVisibility(id, !layer.visible)}
          >${layer.visible ? eyeOpen : eyeClosed}</button>`}
        ${base ? html`<span class="clip-mark" title=${isFilter(layer) ? `Works on ${quoted(base.name)}` : `Clipped to ${base.name}`}>${clip}</span>` : nothing}
        <span class="layer-pic">${renderPicture(layer, host, compact && !isActive)}${renderMask(layer, host)}</span>
        ${look.renaming === id ? host.renderRename(layer) : html`
          <button class="layer-name" title=${name} aria-current=${isActive ? 'true' : nothing} aria-pressed=${marks ? String(isMarked) : nothing}
            aria-keyshortcuts="F2"
            @keydown=${(e: KeyboardEvent) => host.onNameKeyDown(id, e)}
            @dblclick=${() => host.startRename(id)}
          >${name}<span class="sr-only">${group ? `, in ${group.name}` : ''}${base ? `, ${onBase} ${base.name}` : ''}${
            ringOf(layer, host) === 'mask' ? ', mask being edited' : ''}${
            compact && !isActive && isPixelLayer(layer) && layer.alphaLocked ? ', transparent pixels locked' : ''}</span></button>`}
        ${ctx.isMobile ? html`
          <button class="row-btn rename-btn" title="Rename" aria-label=${`Rename ${name}`} @click=${() => host.startRename(id)}>${pen}</button>` : nothing}
        ${compact ? nothing : html`${lock}${steps()}`}
      </div>
      ${layer.kind === 'adjustment' && !ADJUSTMENTS.has(layer.adjustment.type) ? html`
        <div class="layer-note" title=${whyWithoutEffect(layer.adjustment)}>${adjustmentLabel(layer.adjustment)}</div>` : nothing}
      ${isActive ? html`
        <div class="opacity-row">
          <select class="blend-mode-select" aria-label=${`Blend mode of ${name}`}
            @change=${(e: Event) => ctx.setLayerBlendMode(id, (e.target as HTMLSelectElement).value as GroupBlendMode)}
          >${renderModes(layer, layers)}</select>
          <button class="row-btn clip-btn" title=${layerCommandTitle('clip', layers, host.idsFor(id))} aria-label="Clip to layer below"
            aria-pressed=${base ? 'true' : 'false'} aria-disabled=${layerCommandRefusal('clip', layers, host.idsFor(id)) === null ? 'false' : 'true'}
            @click=${() => host.run('clip', id)}
          >${clip}</button>
          ${compact ? lock : nothing}
        </div>
        <div class="opacity-row">
          <input type="range" min="0" max="100" aria-label=${`Opacity of ${name}`} .value=${String(Math.round(layer.opacity * 100))}
            @input=${setOpacity} @change=${setOpacity} @keydown=${setOpacity} @keyup=${setOpacity} @blur=${setOpacity}
          />
          <span class="opacity-value">${Math.round(layer.opacity * 100)}%</span>
          ${compact ? steps() : nothing}
        </div>
        ${renderMaskCommands(layer, host)}
      ` : nothing}
    </div>
  `;
}
