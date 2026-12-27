import { LitElement, html, css, nothing, svg } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { repeat } from 'lit/directives/repeat.js';
import { ContextConsumer } from '@lit/context';
import { drawingContext, type DrawingContextValue } from '../contexts/drawing-context.js';
import type { DrawingState, ToolType } from '../types.js';
import { storageBackendContext, projectServiceContext } from '../storage/storage-context.js';
import type { StampEntry } from '../storage/types.js';
import type { PressureCurveName, TipShape, OrientationMode, BrushDescriptor, BrushDynamics, BrushJitter, BrushPreset, BrushBlendMode, BrushTexture, TextureMode } from '../engine/types.js';
import { BRUSH_BLEND_MODE_LABELS, TEXTURE_MODE_LABELS } from '../engine/types.js';
import { BRUSH_PRESETS, MAX_SCATTER, MAX_SCATTER_COUNT, colorDynamicsActive, copyDescriptor, MIN_AIRBRUSH_RATE, MAX_AIRBRUSH_RATE, MIN_BRUSH_SIZE, MAX_BRUSH_SIZE, normalizeAirbrushRate } from '../engine/brush-presets.js';
import { texturePatternList } from '../engine/brush-texture.js';
import { editedMask } from '../engine/layer-mask.js';
import { getDefaultTipDescriptor, getTipCapabilities } from '../engine/brush-capabilities.js';
import { isTipMissing, tipMaskRevision } from '../engine/tip-images.js';
import { tipFootprint, tipGenerators } from '../engine/tip-generators.js';
import type { BrushTipMeta } from '../storage/types.js';
import { StampStrokeEngine, tiltStretch } from '../engine/stamp-stroke.js';
import { getStampThumbnailUrl, removeStampThumbnail } from '../utils/stamp-thumbnail-cache.js';
import { MAX_STAMP_SIZE, MIN_STAMP_SIZE } from '../tools/stamp-size.js';
import { GRADIENT_KINDS, type GradientKind } from '../engine/gradient.js';
import { LIQUIFY_WAYS, type LiquifyWay } from '../engine/liquify.js';
import { MAX_LIQUIFY_SIZE, MIN_LIQUIFY_SIZE } from '../tools/liquify-settings.js';
import { MAX_SMUDGE_SIZE, MIN_SMUDGE_SIZE } from '../tools/smudge-settings.js';
import { SHAPE_TOOLS, isShapeTool } from '../tools/shapes.js';
import { CROP_RATIOS } from '../tools/crop.js';
import { FONT_FAMILIES, MAX_FONT_SIZE, MIN_FONT_SIZE } from '../tools/text.js';
import { copyIcon, familyOf, liquifyWayIcons, projectsIcon, toolIcons, toolLabels, toolShortcuts, trashIcon } from './tool-icons.js';
import { askToDelete, projectCommands, shortcutOf, stateOf, type ProjectCommand, type ProjectCommandInfo } from './project-commands.js';
import { usesSymmetry } from './symmetry-overlay.js';
import { guideStyles, linesButton, renderGuideControls } from './guides-panel.js';
import { renderSymmetryControls, symmetryStyles } from './symmetry-panel.js';
import { SELECTION_COMMANDS, type SelectionCommand } from './selection-commands.js';
import { renderSelectionCommands, renderSelectionControls, renderSelectionHint, selectionStyles } from './selection-panel.js';
import { MAX_STAMP_BYTES, MAX_STAMP_SIDE } from '../files/check-contents.js';
import { pictureSize } from '../files/sniff.js';
import { MAX_NAME_LENGTH } from '../utils/project-contents.js';
import { focusEditor, keyIsForEditorOf, leaveByEnter } from '../utils/focus-editor.js';
import { markDismissingPress } from '../utils/dismissing-press.js';
import { MIN_OPACITY, cssOf, gradientPaint, nameOfStops, stopsAlong, uses } from '../utils/gradients.js';
import { inOneStep } from '../utils/held-key.js';
import { moveInMenu } from '../utils/menu-keys.js';
import { openPalette } from '../utils/palettes.js';
import { roomBelow, visiblePart } from '../utils/room-below.js';
import { hasSize, toolSize } from '../utils/tool-settings-record.js';
import { hasColour, takesPaint } from './color-picker.js';
import type { ColourUse } from './colour-pick.js';
import './colour-swatches.js';
import './gradient-panel.js';
import './image-menu.js';
import './view-controls.js';

/** How the brush preview's imagined pen leans: toward the viewer, across the mostly level stroke, so tilt shows. */
const PREVIEW_TILT = { tiltX: 0, tiltY: 50 };

/** How many colours of the open palette the phone's sheet has. */
const SHEET_SWATCHES = 18;

/** How much room, in CSS pixels, the colour panel takes with a row or two of recent colours and those of Basic all below the wheel, and how wide a sheet has to be for them to go beside it. */
const PICKER_HEIGHT = 598;
const PICKER_HEIGHT_TOUCH = 743;
const PICKER_BESIDE = 560;
/** What a heading above it takes in a panel. */
const HEADING_HEIGHT = 52;

const renameIcon = svg`<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"/></svg>`;

const uploadIcon = svg`<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/></svg>`;

/** Icon for the desktop "Brush settings" panel trigger. */
const slidersIcon = svg`<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/></svg>`;

/** Built-in preset groups, in the order the picker lists them. */
const PRESET_CATEGORIES: { id: BrushPreset['category']; label: string }[] = [
  { id: 'basic', label: 'Basic' },
  { id: 'artistic', label: 'Artistic' },
  { id: 'effects', label: 'Effects' },
];

const LIQUIFY_WAY_LABELS: Record<LiquifyWay, { label: string; title: string }> = {
  push: { label: 'Push', title: 'Drag to push things along' },
  'twirl-right': { label: 'Twirl right', title: 'Hold to turn things to the right, with Alt to the left' },
  'twirl-left': { label: 'Twirl left', title: 'Hold to turn things to the left, with Alt to the right' },
  pinch: { label: 'Pinch', title: 'Hold to draw things together, with Alt to blow them up' },
  bloat: { label: 'Bloat', title: 'Hold to blow things up, with Alt to draw them together' },
  restore: { label: 'Restore', title: 'Rub over what is bent to straighten it again' },
};

const GRADIENT_KIND_LABELS: Record<GradientKind, { label: string; title: string }> = {
  linear: { label: 'Linear', title: 'from one side to the other' },
  radial: { label: 'Radial', title: 'from the middle outwards' },
  reflected: { label: 'Reflected', title: 'the same to both sides' },
  angle: { label: 'Angle', title: 'once round' },
};

const reverseIcon = svg`<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 4l4 4-4 4M21 8H4M7 20l-4-4 4-4M3 16h17"/></svg>`;

type SettingsPanel = 'color' | 'gradient' | 'brush' | 'smudge' | 'stamp' | 'symmetry' | 'selection';

type BrushPage = 'stroke' | 'tip' | 'stylus' | 'shape' | 'scatter' | 'color' | 'texture' | 'ink';

/** Brush settings pages, in the order Photoshop's Brush Settings panel lists its sections. */
const BRUSH_PAGES: { id: BrushPage; label: string }[] = [
  { id: 'stroke', label: 'Stroke' },
  { id: 'tip', label: 'Tip' },
  { id: 'stylus', label: 'Stylus' },
  { id: 'shape', label: 'Shape' },
  { id: 'scatter', label: 'Scatter' },
  { id: 'color', label: 'Colour' },
  { id: 'texture', label: 'Texture' },
  { id: 'ink', label: 'Ink' },
];

/** Whether shapes are filled, the brush varies towards the second colour, or a stop of the gradient has it, so that there are two to choose. */
function hasTwoColours({ activeTool, useFill, brush, gradient }: DrawingState): boolean {
  if (activeTool === 'gradient') return uses(gradient.stops, 'fill');
  return enclosesArea(activeTool) ? useFill : activeTool === 'pencil' && brush.color.fgBg > 0;
}

const enclosesArea = (tool: ToolType): boolean => isShapeTool(tool) && tool !== 'line';

/** Whether a page has settings that change how the brush paints, so its tab can say so without being opened. */
function brushPageInUse(page: BrushPage, b: BrushDescriptor): boolean {
  switch (page) {
    case 'stylus': return b.pressureSize || b.pressureOpacity || b.dynamics.tilt > 0;
    case 'shape': return b.dynamics.sizeVelocity !== 0 || b.dynamics.flowVelocity !== 0 ||
      b.fade.taperStart > 0 || b.fade.sizeLength > 0 ||
      b.jitter.size > 0 || b.jitter.angle > 0 || b.jitter.roundness > 0 || b.jitter.flow > 0;
    case 'scatter': return b.scatter.amount > 0 || b.scatter.count > 1;
    case 'color': return colorDynamicsActive(b.color);
    case 'texture': return b.texture.pattern !== 'none';
    case 'ink': return b.ink.depletion > 0 || b.ink.buildup > 0 || b.ink.wetness > 0;
    default: return false;
  }
}

@customElement('tool-settings')
export class ToolSettings extends LitElement {
  static override styles = [css`
    :host {
      display: flex;
      align-items: center;
      background: #333;
      /* Right padding keeps controls clear of the saving indicator */
      padding: 0.375rem 2.75rem 0.375rem 1rem;
      column-gap: 1rem;
      row-gap: 0.25rem;
      color: #ddd;
      font-family: system-ui, sans-serif;
      font-size: 0.8125rem;
      flex-wrap: wrap;
      min-height: 2.75rem;
      position: relative;
    }

    .section {
      display: flex;
      align-items: center;
      gap: 0.5rem;
    }

    label {
      color: #aaa;
      white-space: nowrap;
    }

    input[type="range"] {
      width: 6.25rem;
      accent-color: #5b8cf7;
    }

    .size-value {
      min-width: 1.5rem;
      text-align: center;
    }

    .stamp-size-input {
      width: 4.5rem;
      min-height: 2rem;
      box-sizing: border-box;
      border: 1px solid #555;
      border-radius: 0.25rem;
      background: #222;
      color: #ddd;
      padding: 0.25rem 0.375rem;
    }

    .checkbox-label {
      display: flex;
      align-items: center;
      gap: 0.25rem;
      cursor: pointer;
      color: #aaa;
    }

    .checkbox-label input {
      accent-color: #5b8cf7;
    }

    /* The one in use, or where it will be. */
    .stamp-chip {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 1.5rem;
      height: 1.5rem;
    }

    .stamp-chip img {
      width: 100%;
      height: 100%;
      object-fit: contain;
      border-radius: 0.125rem;
      background: repeating-conic-gradient(#b5b5b5 0 25%, #fff 0 50%) 0 0 / 8px 8px;
    }

    .choose-image {
      align-self: flex-start;
    }

    .choose-image:disabled,
    .stamp-thumb:disabled,
    .stamp-delete:disabled {
      opacity: 0.55;
      cursor: wait;
    }

    .separator {
      width: 0.0625rem;
      height: 1.5rem;
      background: #555;
    }

    .stamps {
      display: flex;
      flex-wrap: wrap;
      gap: 0.25rem;
    }

    /* Five beside each other, or three with room for a finger on what removes them. */
    .stamp-panel {
      width: max-content;
    }

    .stamp-panel .stamps {
      max-width: 15rem;
    }

    /* The sheet has other things below them. */
    :host([mobile]) .stamps {
      flex-wrap: nowrap;
      width: 100%;
      overflow-x: auto;
      scrollbar-width: none;
    }

    .stamps::-webkit-scrollbar {
      display: none;
    }

    .stamp-thumb-wrap {
      position: relative;
      flex-shrink: 0;
      overflow: hidden;
      border-radius: 0.25rem;
    }

    .stamp-thumb {
      width: 2.75rem;
      height: 2.75rem;
      border-radius: 0.25rem;
      border: 0.125rem solid transparent;
      object-fit: contain;
      background: #222;
      cursor: pointer;
      display: block;
      padding: 0;
      box-sizing: border-box;
    }

    .stamp-thumb img {
      width: 100%;
      height: 100%;
      object-fit: contain;
      display: block;
    }

    .stamp-thumb:hover {
      border-color: #888;
    }

    .stamp-thumb.active {
      border-color: #5b8cf7;
    }

    .stamp-delete {
      position: absolute;
      top: -0.125rem;
      right: -0.125rem;
      width: 1.5rem;
      height: 1.5rem;
      border-radius: 50%;
      background: #444;
      color: #fff;
      border: none;
      font-size: 0.875rem;
      line-height: 1.5rem;
      text-align: center;
      cursor: pointer;
      padding: 0;
      z-index: 1;
    }

    @media (hover: hover) and (pointer: fine) {
      .stamp-delete {
        opacity: 0;
        pointer-events: none;
      }

      .stamp-thumb-wrap:hover .stamp-delete,
      .stamp-thumb-wrap:focus-within .stamp-delete {
        opacity: 1;
        pointer-events: auto;
      }
    }

    @media (hover: none), (pointer: coarse) {
      .stamp-panel .stamps {
        max-width: 18rem;
      }

      .stamp-thumb-wrap {
        display: flex;
        gap: 0.125rem;
        overflow: visible;
      }

      .stamp-delete {
        position: static;
        width: 2.75rem;
        height: 2.75rem;
        border-radius: 0.25rem;
        line-height: 2.75rem;
      }
    }

    .stamp-delete:hover {
      background: #e55;
    }

    .stamp-message {
      max-width: 18rem;
      margin: 0;
      color: #aaa;
      font-size: 0.75rem;
    }

    .stamp-message.error {
      color: #ff8a8a;
    }

    .stamp-message:empty {
      display: none;
    }

    .project-section {
      position: relative;
    }

    .project-dropdown-wrap {
      position: relative;
    }

    .project-name-btn {
      background: #444;
      color: #ddd;
      border: 1px solid #555;
      border-radius: 0.25rem;
      padding: 0.25rem 0.5rem;
      cursor: pointer;
      font-size: 0.8125rem;
      display: flex;
      align-items: center;
      gap: 0.25rem;
      max-width: 12rem;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .project-name-btn:hover {
      background: #555;
    }

    /* In place of the name where there is no room for that. */
    .project-name-btn > svg {
      display: none;
    }

    .project-name,
    .brush-dropdown-btn .name {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .brush-dropdown-btn .name {
      max-width: 8rem;
    }

    .dropdown-arrow {
      font-size: 0.625rem;
      opacity: 0.7;
    }

    .project-dropdown {
      position: absolute;
      top: 100%;
      left: 0;
      margin-top: 0.25rem;
      background: #3a3a3a;
      border: 1px solid #555;
      border-radius: 0.375rem;
      width: 17rem;
      /* What is below the list stays in view, however many projects there are and however low the window is. */
      max-height: min(28rem, calc(100vh - 4rem));
      display: flex;
      flex-direction: column;
      z-index: 100;
      box-shadow: 0 4px 12px rgba(0,0,0,0.4);
      padding: 0.25rem 0;
    }

    .project-items {
      min-height: 0;
      overflow-y: auto;
      overscroll-behavior: contain;
    }

    .project-item {
      display: flex;
      align-items: center;
      padding: 0.375rem 0.5rem;
      gap: 0.25rem;
    }

    .project-item.active {
      background: #4a4a4a;
    }

    .project-item-name {
      flex: 1;
      min-width: 0;
      cursor: pointer;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      padding: 0.25rem 0;
      border: none;
      background: none;
      color: inherit;
      font: inherit;
      text-align: left;
    }

    .project-item-name:hover {
      color: #fff;
    }

    .project-item-action {
      background: none;
      border: none;
      color: #bbb;
      cursor: pointer;
      padding: 0;
      border-radius: 0.25rem;
      line-height: 0;
      width: 1.75rem;
      height: 1.75rem;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }

    .project-item-action:hover,
    .project-item-action:focus-visible {
      color: #fff;
      background: #555;
    }

    .project-item-action.delete:hover,
    .project-item-action.delete:focus-visible {
      color: #ff8080;
      background: #5a3434;
    }

    .project-rename-input {
      flex: 1;
      background: #2a2a2a;
      border: 1px solid #5b8cf7;
      border-radius: 0.1875rem;
      color: #ddd;
      padding: 0.125rem 0.25rem;
      font-size: 0.8125rem;
      outline: 2px solid transparent;
    }

    .project-dropdown-divider {
      height: 1px;
      background: #555;
      margin: 0.25rem 0;
    }

    .project-command {
      display: flex;
      flex: none;
      align-items: center;
      gap: 0.5rem;
      width: 100%;
      height: auto;
      padding: 0.4375rem 0.625rem;
      border: none;
      border-radius: 0;
      background: none;
      color: #ddd;
      font: inherit;
      font-size: 0.8125rem;
      text-align: left;
      cursor: pointer;
    }

    .project-command svg {
      flex: none;
      color: #8bb0ff;
    }

    .project-command span {
      flex: 1;
    }

    .project-command kbd,
    .project-command small {
      color: #999;
      font: inherit;
      font-size: 0.75rem;
    }

    .project-command:hover {
      background: #4a4a4a;
      color: #fff;
    }

    .project-command[aria-disabled='true'],
    .project-item-action[aria-disabled='true'] {
      opacity: 0.45;
      cursor: default;
    }

    .saving-indicator {
      position: absolute;
      top: 0.75rem;
      right: 1rem;
      color: #888;
      width: 1.25rem;
      height: 1.25rem;
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .saving-indicator svg {
      width: 100%;
      height: 100%;
      animation: spin 1s linear infinite;
    }

    @keyframes spin {
      100% { transform: rotate(360deg); }
    }

    .list-select {
      background: #444;
      color: #ddd;
      border: 1px solid #555;
      border-radius: 0.25rem;
      padding: 0.25rem 0.375rem;
      font-size: 0.8125rem;
      cursor: pointer;
    }

    .font-size-input {
      width: 3.5rem;
      background: #444;
      color: #ddd;
      border: 1px solid #555;
      border-radius: 0.25rem;
      padding: 0.25rem 0.375rem;
      font-size: 0.8125rem;
      text-align: center;
    }

    .font-toggle {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 1.75rem;
      height: 1.75rem;
      background: #444;
      color: #ddd;
      border: 1px solid #555;
      border-radius: 0.25rem;
      cursor: pointer;
      font-size: 0.8125rem;
      padding: 0;
    }

    .font-toggle.active {
      background: #5b8cf7;
      color: #fff;
      border-color: #5b8cf7;
    }

    /* Brush preset dropdown */
    .brush-dropdown-wrap {
      position: relative;
      width: 100%;
    }

    .brush-dropdown-btn {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      width: 100%;
      padding: 0.25rem 0.5rem;
      background: #2a2a2a;
      border: 1px solid #555;
      border-radius: 0.375rem;
      cursor: pointer;
      color: #ddd;
      font-size: 0.8125rem;
    }

    .brush-dropdown-btn:hover {
      border-color: #888;
    }

    .brush-dropdown-btn img {
      width: 80px;
      height: 24px;
      border-radius: 0.125rem;
      object-fit: cover;
    }

    .brush-dropdown-btn .chevron {
      margin-left: auto;
      font-size: 0.625rem;
      color: #888;
    }

    /* As wide as a preview and a full name need, not as narrow as the button. */
    .brush-dropdown-panel {
      position: absolute;
      top: 100%;
      left: 0;
      width: 22.5rem;
      max-width: calc(100vw - 1rem);
      box-sizing: border-box;
      z-index: 50;
      background: #333;
      border: 1px solid #555;
      border-radius: 0.375rem;
      margin-top: 0.125rem;
      max-height: min(30rem, calc(100vh - 6rem));
      overflow-y: auto;
      overscroll-behavior: contain;
      padding: 0.25rem 0;
      box-shadow: 0 4px 12px rgba(0,0,0,0.4);
    }

    :host([mobile]) .brush-dropdown-panel {
      width: auto;
      right: 0;
    }

    .brush-dropdown-item {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      width: 100%;
      padding: 0.375rem 0.5rem;
      background: none;
      border: none;
      cursor: pointer;
      color: #ccc;
      font-size: 0.8125rem;
      text-align: left;
    }

    .brush-dropdown-item span {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .brush-dropdown-row {
      display: flex;
      align-items: center;
    }
    .brush-dropdown-row .brush-dropdown-item {
      flex: 1;
      min-width: 0;
    }
    .brush-dropdown-delete {
      background: none;
      border: none;
      color: #999;
      cursor: pointer;
      padding: 0.25rem 0.5rem;
      font-size: 1rem;
      line-height: 1;
    }
    .brush-dropdown-delete:hover {
      color: #f88;
    }
    .brush-dropdown-heading {
      padding: 0.375rem 0.5rem 0.25rem;
      font-size: 0.6875rem;
      font-weight: 600;
      letter-spacing: 0.04em;
      color: #999;
      text-transform: uppercase;
      border-top: 1px solid #444;
    }

    .brush-dropdown-heading:first-child {
      border-top: none;
    }

    /* Imported groups are named after their files, so keep the name as typed. */
    .brush-dropdown-heading.group-heading .group-toggle {
      text-transform: none;
      letter-spacing: normal;
      font-weight: normal;
      font-size: 0.75rem;
    }
    .brush-dropdown-heading.group-heading {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0;
    }
    .group-toggle {
      flex: 1;
      min-width: 0;
      background: none;
      border: none;
      color: inherit;
      font: inherit;
      text-transform: inherit;
      text-align: left;
      padding: 0.25rem 0.5rem;
      cursor: pointer;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .import-progress {
      width: 100%;
      height: 0.5rem;
    }
    .tip-grid {
      display: flex;
      flex-wrap: wrap;
      gap: 0.25rem;
      max-height: 7.5rem;
      overflow-y: auto;
    }
    .tip-cell {
      position: relative;
    }
    .tip-cell > button.tip-pick {
      display: block;
      width: 2.5rem;
      height: 2.5rem;
      padding: 0;
      background: #fff;
      border: 2px solid #555;
      border-radius: 0.25rem;
      cursor: pointer;
    }
    .tip-cell > button.tip-pick.active {
      border-color: #7ab8ff;
    }
    .tip-cell > button.tip-pick img {
      width: 100%;
      height: 100%;
      object-fit: contain;
      display: block;
    }
    .tip-cell > button.tip-delete {
      position: absolute;
      top: -0.25rem;
      right: -0.25rem;
      width: 1rem;
      height: 1rem;
      padding: 0;
      border-radius: 50%;
      background: #222;
      color: #ddd;
      border: 1px solid #666;
      font-size: 0.75rem;
      line-height: 1;
      cursor: pointer;
    }
    .tip-message {
      font-size: 0.75rem;
      color: #bbb;
    }
    .tip-message.error {
      color: #f99;
    }
    .brush-dropdown-item:hover {
      background: #444;
    }

    .brush-dropdown-item.active {
      background: #3a3a4a;
      color: #5b8cf7;
    }

    .brush-dropdown-item img {
      flex: none;
      width: 120px;
      height: 36px;
      border-radius: 0.25rem;
      object-fit: cover;
      overflow: hidden;
    }

    .brush-dropdown-item img.tip-thumb {
      width: 56px;
    }

    /* Pill-button shape selector */
    .pill-row {
      display: flex;
      flex-wrap: wrap;
      gap: 0.25rem;
    }

    .pill-btn {
      background: #444;
      color: #bbb;
      border: 1px solid #555;
      border-radius: 1rem;
      padding: 0.15rem 0.5rem;
      cursor: pointer;
      font-size: 0.75rem;
      white-space: nowrap;
      height: auto;
    }

    .pill-btn:hover {
      background: #555;
      color: #ddd;
    }

    .pill-btn.active {
      background: #5b8cf7;
      color: #fff;
      border-color: #5b8cf7;
    }

    .shape-picker {
      display: flex;
      flex-wrap: wrap;
      gap: 0.25rem;
    }

    .shape-option {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 2rem;
      height: 2rem;
      padding: 0.35rem;
      border: 1px solid #555;
      border-radius: 0.375rem;
      background: #444;
      color: #bbb;
      cursor: pointer;
    }

    .shape-option:hover {
      background: #555;
      color: #fff;
    }

    .shape-option.active {
      background: #5b8cf7;
      border-color: #77a1ff;
      color: #fff;
    }

    .shape-option svg {
      width: 1.125rem;
      height: 1.125rem;
    }

    /* Dimmed control */

    /* Transform numeric panel */
    .transform-section {
      display: flex;
      flex-direction: column;
      gap: 0.2rem;
    }

    .transform-section > label {
      font-size: 0.6875rem;
      color: #888;
      white-space: nowrap;
    }

    .transform-row {
      display: flex;
      align-items: center;
      gap: 0.25rem;
    }

    .transform-input {
      width: 4rem;
      background: #2a2a2a;
      border: 1px solid #555;
      border-radius: 0.25rem;
      color: #ddd;
      padding: 0.2rem 0.3rem;
      font-size: 0.75rem;
      text-align: center;
      outline: 2px solid transparent;
      -moz-appearance: textfield;
    }

    .transform-input::-webkit-inner-spin-button,
    .transform-input::-webkit-outer-spin-button {
      -webkit-appearance: none;
      margin: 0;
    }

    .transform-input:focus {
      border-color: #5b8cf7;
    }

    .transform-suffix {
      color: #888;
      font-size: 0.75rem;
    }

    .flip-btn {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 1.75rem;
      /* Any higher makes the bar higher, and lifting pixels would shift the canvas under the drag. */
      height: 1.625rem;
      background: #444;
      color: #ddd;
      border: 1px solid #555;
      border-radius: 0.25rem;
      cursor: pointer;
      font-size: 0.75rem;
      padding: 0;
    }

    .flip-btn:hover {
      background: #555;
    }

    .flip-btn.active {
      background: #5b8cf7;
      color: #fff;
      border-color: #5b8cf7;
    }

    .aspect-lock-btn {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 1.25rem;
      height: 1.25rem;
      background: none;
      border: 1px solid #555;
      border-radius: 0.25rem;
      color: #888;
      cursor: pointer;
      padding: 0;
      font-size: 0.6875rem;
      flex-shrink: 0;
    }

    .aspect-lock-btn:hover {
      border-color: #888;
      color: #ddd;
    }

    .aspect-lock-btn.active {
      border-color: #5b8cf7;
      color: #5b8cf7;
    }

    /* ── Desktop settings panels (color, brush) ── */
    .panel-wrap {
      position: relative;
    }

    .panel-trigger {
      display: flex;
      align-items: center;
      gap: 0.375rem;
      height: 2rem;
      padding: 0 0.5rem;
      background: #2a2a2a;
      border: 1px solid #555;
      border-radius: 0.375rem;
      color: #ddd;
      cursor: pointer;
      font-size: 0.8125rem;
      white-space: nowrap;
    }

    .panel-trigger:hover,
    .panel-trigger.open {
      border-color: #888;
    }

    .panel-trigger:focus-visible,
    .brush-page-btn:focus-visible {
      outline: 2px solid #5b8cf7;
      outline-offset: 1px;
    }

    .panel-trigger .chevron {
      font-size: 0.625rem;
      color: #888;
    }

    .mask-ends {
      display: flex;
    }

    .mask-ends button {
      padding: 0.25rem 0.5rem;
      border: 1px solid #555;
      background: #444;
      color: #ddd;
      font: inherit;
      font-size: 0.8125rem;
      cursor: pointer;
    }

    .mask-ends button:first-child {
      border-radius: 0.25rem 0 0 0.25rem;
    }

    .mask-ends button:last-child {
      margin-left: -1px;
      border-radius: 0 0.25rem 0.25rem 0;
    }

    .mask-ends button:hover {
      background: #555;
    }

    .mask-ends button.active {
      position: relative;
      border-color: #5b8cf7;
      background: #5b8cf7;
      color: #fff;
    }

    .color-chip {
      position: relative;
      width: 1.25rem;
      height: 1.25rem;
    }

    .color-chip span {
      position: absolute;
      inset: 0;
      border-radius: 0.1875rem;
      box-shadow: inset 0 0 0 1px rgba(255,255,255,0.25);
      forced-color-adjust: none;
    }

    /* Two colours, the fill's behind the stroke's, in the same room. */
    .color-chip.two span:first-child {
      inset: 0.375rem 0 0 0.375rem;
    }

    .color-chip.two span:last-child {
      inset: 0 0.375rem 0.375rem 0;
      box-shadow: inset 0 0 0 1px rgba(255,255,255,0.25), 0 0 0 1.5px #2a2a2a;
    }

    /* A button with nothing but the colour, that opens the panel for it. */
    .colour-button {
      flex: none;
      justify-content: center;
      width: 1.75rem;
      height: 1.75rem;
      padding: 0;
    }

    .settings-panel {
      outline: none;
      position: absolute;
      top: 100%;
      left: 0;
      margin-top: 0.25rem;
      z-index: 100;
      background: #3a3a3a;
      border: 1px solid #555;
      border-radius: 0.5rem;
      box-shadow: 0 4px 12px rgba(0,0,0,0.4);
      padding: 0.75rem;
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      /* (Once it is there it is told how high it may be: _fitPanels.) */
      max-width: calc(100vw - 1rem);
      overflow-y: auto;
      overscroll-behavior: contain;
    }

    /* As wide as the picker is. */
    .color-panel {
      width: max-content;
      padding: 12px 15px;
    }

    .brush-panel {
      width: 34rem;
    }

    .smudge-panel {
      width: 20rem;
    }

    /* Each kind as it is, from the first colour to nothing: lines would hardly tell them apart. */
    .kind {
      flex: none;
      box-sizing: border-box;
      width: 22px;
      height: 22px;
      border: 1px solid currentColor;
      border-radius: 4px;
      background: linear-gradient(90deg, currentColor, transparent);
      forced-color-adjust: none;
    }

    [data-kind='radial'] .kind {
      background: radial-gradient(circle, currentColor, transparent 72%);
    }

    [data-kind='reflected'] .kind {
      background: linear-gradient(90deg, transparent, currentColor, transparent);
    }

    [data-kind='angle'] .kind {
      background: conic-gradient(currentColor, transparent);
    }

    .gradient-chip {
      width: 5rem;
      height: 1.125rem;
      border-radius: 0.1875rem;
      box-shadow: 0 0 0 1px #777;
      background: repeating-conic-gradient(#b5b5b5 0 25%, #fff 0 50%) 0 0 / 12px 12px;
      overflow: hidden;
      forced-color-adjust: none;
    }

    .gradient-chip > span {
      display: block;
      height: 100%;
    }

    .reverse.active {
      background: #5b8cf7;
      border-color: #5b8cf7;
      color: #fff;
    }

    .family {
      gap: 0;
    }

    .family .panel-trigger svg {
      width: 1.125rem;
      height: 1.125rem;
    }

    .family .panel-trigger:first-child {
      border-radius: 0.375rem 0 0 0.375rem;
    }

    .family .panel-trigger:not(:first-child) {
      margin-left: -1px;
      border-radius: 0;
    }

    .family .panel-trigger:last-child {
      border-radius: 0 0.375rem 0.375rem 0;
    }

    .family [aria-checked="true"] {
      position: relative;
      border-color: #5b8cf7;
      background: #5b8cf7;
      color: #fff;
    }

    .panel-heading {
      color: #999;
      font-size: 0.6875rem;
      font-weight: 600;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      margin-top: 0.25rem;
    }

    .panel-heading:first-child {
      margin-top: 0;
    }

    /* Slider rows line up as label | slider | value columns. */
    .brush-panel .section {
      display: grid;
      grid-template-columns: 5.5rem minmax(0, 1fr) 3rem;
      align-items: center;
      gap: 0.5rem;
    }

    .brush-panel .section > input[type="range"] {
      width: 100%;
    }

    .brush-panel .section > .size-value {
      text-align: right;
    }

    .brush-panel .section > .checkbox-label {
      grid-column: 1 / -1;
    }

    .brush-panel .section > select {
      grid-column: 2 / -1;
      justify-self: start;
    }

    .brush-panel .section > .pill-row {
      grid-column: 2 / -1;
    }

    /* Brush settings: a column of page tabs beside the page on show. */
    .brush-settings {
      display: grid;
      grid-template-columns: 6.5rem minmax(0, 1fr);
      gap: 0.75rem;
      min-height: 17rem;
    }

    .brush-pages {
      display: flex;
      flex-direction: column;
      gap: 0.125rem;
      padding-right: 0.5rem;
      border-right: 1px solid #4a4a4a;
    }

    .brush-page-btn {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.25rem;
      background: none;
      border: none;
      border-radius: 0.25rem;
      padding: 0.375rem 0.5rem;
      color: #aaa;
      cursor: pointer;
      font-size: 0.8125rem;
      text-align: left;
      white-space: nowrap;
    }

    .brush-page-btn:hover {
      background: #444;
      color: #ddd;
    }

    .brush-page-btn.active {
      background: #5b8cf7;
      color: #fff;
    }

    .page-dot {
      flex: none;
      width: 0.375rem;
      height: 0.375rem;
      border-radius: 50%;
      background: #5b8cf7;
    }

    .brush-page-btn.active .page-dot {
      background: #fff;
    }

    .brush-page {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      min-width: 0;
    }

    /* Narrower desktop windows: keep the bar on one row. */
    @media (max-width: 1500px) {
      :host(:not([mobile])) {
        column-gap: 0.75rem;
      }

      :host(:not([mobile])) input[type="range"] {
        width: 5rem;
      }

      :host(:not([mobile])) .brush-panel input[type="range"] {
        width: 100%;
      }
    }

    /* A gradient on a mask has more than others beside that paint. */
    @media (max-width: 1560px) {
      :host(:not([mobile])) .mask-paint ~ .panel-wrap .gradient-chip {
        width: 3rem;
      }

      :host(:not([mobile])) .mask-paint ~ .panel-wrap :is(.gradient-trigger .chevron, .reverse span, .brush-trigger-label) {
        display: none;
      }
    }

    /* A long name would take the room that this paint needs. */
    @media (max-width: 1600px) {
      :host(:not([mobile])) .project-section:has(~ .mask-paint) .project-name-btn {
        max-width: 6.5rem;
      }
    }

    /* What there is to select with, or the numbers of a transform, need more room than other tools' settings. */
    @media (max-width: 1460px) {
      :host(:not([mobile])) :is(.tight, .close) .project-name-btn {
        max-width: 6.5rem;
      }
    }

    @media (max-width: 1400px) {
      .tight .project-name {
        display: none;
      }

      .tight .project-name-btn > svg {
        display: block;
      }
    }

    @media (max-width: 1400px) {
      :host(:not([mobile])) .brush-trigger-label {
        display: none;
      }
    }

    /* The paint of a mask needs more room than a colour, which this gives it. */
    @media (max-width: 1360px) {
      .mask-paint ~ .panel-wrap .symmetry-trigger-label {
        display: none;
      }
    }

    @media (max-width: 1240px) {
      :host(:not([mobile])) .transform-input {
        width: 3rem;
      }

      .family .panel-trigger span {
        display: none;
      }
    }

    /* So do Liquify's six ways, where the bar is at its narrowest. */
    @media (max-width: 1100px) {
      .liquify-ways ~ .panel-wrap .symmetry-trigger-label {
        display: none;
      }
    }

    @media (max-width: 1060px) {
      .project-section:has(~ .mask-paint) .project-name {
        display: none;
      }

      .project-section:has(~ .mask-paint) .project-name-btn > svg {
        display: block;
      }
    }

    /* It takes the place of one small button. */
    :host(:not([mobile])) .mask-paint > input[type="range"] {
      width: 4rem;
    }

    @media (max-width: 1160px) {
      :host(:not([mobile])) {
        padding-left: 0.5rem;
      }

      :host(:not([mobile])) .project-name-btn {
        max-width: 6.5rem;
      }

      /* Each group has its heading. */
      :host(:not([mobile])) .transform-section + .separator {
        display: none;
      }
    }

    @media (max-width: 1200px) {
      :host(:not([mobile])) .brush-dropdown-btn img {
        width: 40px;
      }

      :host(:not([mobile])) .brush-dropdown-btn .chevron {
        display: none;
      }

      :host(:not([mobile])) .shape-picker {
        gap: 0.125rem;
      }

      :host(:not([mobile])) .shape-option {
        width: 1.75rem;
      }

      :host(:not([mobile])) .section > input[type="range"] {
        width: 3.5rem;
      }

      :host(:not([mobile])) .mask-paint .size-value {
        display: none;
      }

      :host(:not([mobile])) .mask-ends button {
        padding: 0.25rem 0.375rem;
      }

      :host(:not([mobile])) .gradient-kinds:has(~ .mask-paint) .select-btn {
        width: 1.75rem;
      }
    }

    /* ── Inside mobile popover ─────────────────── */
    :host([mobile]) {
      flex-direction: column;
      align-items: flex-start;
      padding: 0;
      row-gap: 0.5rem;
      min-height: 0;
      background: transparent;
      touch-action: manipulation;
      /* The saving indicator goes into the sheet's corner. */
      position: static;
    }

    :host([mobile]) .saving-indicator {
      top: 0.1875rem;
      right: 0.1875rem;
      width: 0.875rem;
      height: 0.875rem;
    }

    :host([mobile]) .section {
      width: 100%;
      min-width: 0;
    }

    :host([mobile]) .brush-settings {
      grid-template-columns: minmax(0, 1fr);
      width: 100%;
      min-height: 0;
    }

    :host([mobile]) .brush-pages {
      flex-direction: row;
      overflow-x: auto;
      scrollbar-width: none;
      padding: 0 0 0.375rem;
      border-right: none;
      border-bottom: 1px solid #4a4a4a;
    }

    :host([mobile]) .brush-page-btn {
      min-height: 2.75rem;
      padding: 0 0.75rem;
    }

    :host([mobile]) .separator {
      display: none;
    }

    :host([mobile]) input[type="range"] {
      flex: 1;
      min-width: 0;
      width: 0;
    }

    :host([mobile]) :is(.stamp-size-input, .choose-image, .font-toggle, .list-select, .font-size-input) {
      min-height: 2.75rem;
    }

    :host([mobile]) .font-toggle {
      width: 2.75rem;
    }

    :host([mobile]) .colour-button {
      width: 2.75rem;
      height: 2.75rem;
    }

    :host([mobile]) .colour-button .color-chip {
      width: 1.75rem;
      height: 1.75rem;
    }

    :host([mobile]) colour-swatches {
      flex: 1;
      min-width: 0;
    }

    .page-heading {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      width: 100%;
      font-size: 0.875rem;
      font-weight: 600;
    }

    .page-heading button {
      display: flex;
      align-items: center;
      gap: 0.25rem;
      min-height: 2.75rem;
      padding: 0 0.75rem 0 0.25rem;
      border: none;
      border-radius: 0.375rem;
      background: none;
      color: #8fb8ff;
      font: inherit;
      font-weight: 400;
      cursor: pointer;
    }

    /* Only the wheel is below it then. */
    .page-heading:has(+ color-picker[wide]) {
      position: absolute;
      z-index: 1;
      width: 264px;
    }
  `, symmetryStyles, guideStyles, selectionStyles];

  @state() private _aspectLock = false;
  @state() private _recentStamps: StampEntry[] = [];
  @state() private _stampBusy = false;
  @state() private _stampMessage = '';
  @state() private _stampMessageError = false;
  @state() private _projectDropdownOpen = false;
  /** The brush settings page on show; kept while the panel closes, as Photoshop's Brush Settings does. */
  @state() private _brushPage: BrushPage = 'stroke';
  @state() private _brushDropdownOpen = false;
  @state() private _tipMessage = '';
  @state() private _tipMessageError = false;
  /** Imported groups open in the preset picker; they start closed, since one file can hold thousands of brushes. */
  @state() private _openGroups = new Set<string>();
  /** 0..1 while a brush file is being imported, else null. */
  @state() private _importProgress: number | null = null;
  private _tipThumbUrls = new Map<string, string>();
  /** Which desktop settings panel is open, if any. */
  @state() private _openPanel: SettingsPanel | null = null;
  /** Whose colour the picker is at, in the panel or on its page of the phone's sheet. */
  @state() private _colourOf: ColourUse = 'stroke';
  /** It was opened for the fill, so both can be chosen there whatever the tool does with them. */
  private _openedAtFill = false;
  /** The page that the phone's sheet shows in place of the tool's settings: the picker, or the gradient's stops. (Those have the picker as a page of their own, here and in the panel: `_colourOf`.) */
  @state() private _page: 'colour' | 'gradient' | null = null;
  /** The tool as it was opened. */
  private _colourTool: ToolType | null = null;
  /** What gets the focus as Escape closes the panel: the editor after a key, or a button that isn't the panel's own. Null for that one. */
  private _panelBack: 'editor' | HTMLElement | null = null;
  /** How far down the sheet was before that page, and whose button opened it. */
  private _sheetBefore: { scrollTop: number; opener: ColourUse | 'gradient' } | null = null;
  /** What gets the focus once a panel that had it, and what opened it, are gone from the bar. */
  private _refocusAfterClose: 'editor' | 'bar' | null = null;
  private _previewCache = new Map<string, string>();
  private _tipPreviewCache = new Map<string, string>();
  private _customPreviewKey = '';
  private _customPreviewUrl = '';
  private _previewCanvas: HTMLCanvasElement | null = null;
  private _previewSampleCanvas: HTMLCanvasElement | null = null;
  private _previewStrokeCanvas: HTMLCanvasElement | null = null;
  private _previewEngine = new StampStrokeEngine();
  @state() private _renamingProjectId: string | null = null;
  private _thumbUrls = new Map<string, string>();
  private _lastProjectId: string | null = null;
  private _stampLoadVersion = 0;

  private _ctx = new ContextConsumer(this, {
    context: drawingContext,
    subscribe: true,
  });

  private _storageCtx = new ContextConsumer(this, { context: storageBackendContext, subscribe: true });
  private _serviceCtx = new ContextConsumer(this, { context: projectServiceContext, subscribe: true });

  private get ctx(): DrawingContextValue {
    return this._ctx.value!;
  }

  override connectedCallback() {
    super.connectedCallback();
    // Stamps loaded on first willUpdate when projectId is available
    document.addEventListener('keydown', this._onDropdownEscape, true);
    document.addEventListener('pointerdown', this._onDropdownOutsidePointer, true);
    window.addEventListener('resize', this._fitPanels);
  }

  override willUpdate() {
    this.toggleAttribute('mobile', this._ctx.value?.isMobile ?? false);
    // A tool or layout switch can remove the open panel's trigger; drop the
    // panel and its outside-press listener with it.
    if (this._openPanel && !this._panelAvailable(this._openPanel)) {
      // A shortcut pressed inside the panel would otherwise drop focus to
      // <body>, where later shortcuts no longer reach the app.
      const wrap = this._openPanelWrap();
      if (wrap?.contains(this.shadowRoot!.activeElement)) this._refocusAfterClose = this._panelBack === 'editor' ? 'editor' : 'bar';
      this._closePanel();
    }
    if (this._ctx.value) {
      this._followTool(this._ctx.value.state);
      // The phone's sheet has the first of the open one.
      const { isMobile, colours, palettes, loadPalettes } = this._ctx.value;
      if (isMobile && colours?.palette && palettes === null) loadPalettes();
    }
    this.toggleAttribute('page', this._page !== null);
    const projectId = this._ctx.value?.currentProject?.id ?? null;
    if (projectId && projectId !== this._lastProjectId) {
      this._lastProjectId = projectId;
      // Remove the previous project's actions synchronously. Thumbnail
      // decoding can take time, and stale select/delete buttons must never be
      // usable against the newly active project.
      this._recentStamps = [];
      this._thumbUrls.clear();
      this._stampMessage = '';
      this._stampMessageError = false;
      this._loadStamps(projectId);
    }
  }

  override disconnectedCallback() {
    super.disconnectedCallback();
    document.removeEventListener('keydown', this._onDropdownEscape, true);
    document.removeEventListener('pointerdown', this._onDropdownOutsidePointer, true);
    window.removeEventListener('resize', this._fitPanels);
    this._closeDropdown();
    document.removeEventListener('click', this._onBrushDropdownOutsideClick);
    this._closePanel();
    this._stampLoadVersion++;
    this._thumbUrls.clear();
    // Thumbnails load again if it comes back (moved in the DOM).
    this._lastProjectId = null;
  }

  private async _loadStamps(projectId: string) {
    const backend = this._storageCtx.value;
    if (!backend) return;
    const loadVersion = ++this._stampLoadVersion;
    try {
      const stamps = await backend.stamps.list(projectId);
      if (this._lastProjectId !== projectId || loadVersion !== this._stampLoadVersion) return;
      this._recentStamps = stamps;

      const currentIds = new Set(stamps.map(s => s.id));
      for (const id of this._thumbUrls.keys()) {
        if (!currentIds.has(id)) this._thumbUrls.delete(id);
      }

      // Decode originals one at a time to cap peak memory, then retain only
      // small session-cached thumbnails.
      for (const stamp of stamps) {
        if (this._lastProjectId !== projectId || loadVersion !== this._stampLoadVersion) return;
        if (!this._thumbUrls.has(stamp.id)) {
          this._thumbUrls.set(stamp.id, await getStampThumbnailUrl(backend, stamp));
          // _thumbUrls is not reactive; refresh the row as each thumbnail is
          // ready instead of holding back the entire list.
          if (this._lastProjectId === projectId && loadVersion === this._stampLoadVersion) {
            this._recentStamps = [...stamps];
          }
        }
      }

      if (this._lastProjectId === projectId && loadVersion === this._stampLoadVersion) {
        this._recentStamps = stamps;
      }
    } catch (error) {
      if (this._lastProjectId === projectId && loadVersion === this._stampLoadVersion) {
        this._stampMessage = error instanceof Error ? error.message : 'Could not load recent stamps.';
        this._stampMessageError = true;
      }
    }
  }

  /** The picker goes where the tool has no colour, and to the stroke's where another one has no fill. */
  private _followTool(state: DrawingState) {
    if (this._page && !(this.ctx.isMobile && (this._page === 'colour' ? hasColour(state) : state.activeTool === 'gradient'))) this._leavePage(false);
    if (this._colourTool === null || !(this._page === 'colour' || this._openPanel === 'color') || state.activeTool === this._colourTool) return;
    this._colourTool = state.activeTool;
    this._openedAtFill = false;
    if (!hasTwoColours(state)) this._colourOf = 'stroke';
  }

  private _onSize(e: Event) {
    const size = Number((e.target as HTMLInputElement).value), { activeTool } = this.ctx.state;
    if (activeTool === 'stamp') this.ctx.setStampSize(size);
    else if (activeTool === 'smudge') this.ctx.setSmudge({ size });
    else if (activeTool === 'liquify') this.ctx.setLiquify({ size });
    else this.ctx.setBrushSize(size);
  }

  private _onFillTolerance(e: Event) {
    this.ctx.setFillTolerance(Number((e.target as HTMLInputElement).value));
  }

  private _onUseFill(e: Event) {
    this.ctx.setUseFill((e.target as HTMLInputElement).checked);
  }

  private _uploadStamp = () => {
    const projectId = this._ctx.value?.currentProject?.id;
    if (!projectId) return;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.multiple = true;
    input.onchange = async () => {
      const files = input.files;
      if (!files || files.length === 0) return;
      // Re-read projectId at resolution time in case user switched projects
      const currentProjectId = this._ctx.value?.currentProject?.id;
      if (!currentProjectId) return;
      const service = this._serviceCtx.value;
      if (!service) return;
      const fits = ({ width, height }: { width: number; height: number }) => width <= MAX_STAMP_SIDE && height <= MAX_STAMP_SIDE;
      let lastEntry: StampEntry | null = null;
      let added = 0;
      let skipped = 0;
      this._stampBusy = true;
      this._stampMessage = `Importing ${files.length === 1 ? files[0].name : `${files.length} images`}…`;
      this._stampMessageError = false;
      try {
        for (const file of files) {
          if (this._ctx.value?.currentProject?.id !== currentProjectId) break;
          let isUsable = file.size <= MAX_STAMP_BYTES;
          try {
            if (isUsable) {
              // One whose header says that it is too large isn't even decoded.
              const size = await pictureSize(file);
              isUsable = !size || fits(size);
            }
            if (isUsable) {
              const bitmap = await createImageBitmap(file);
              isUsable = fits(bitmap);
              bitmap.close();
            }
          } catch {
            isUsable = false;
          }
          if (!isUsable) {
            skipped++;
            continue;
          }
          lastEntry = await service.addStamp(currentProjectId, file);
          added++;
        }
        await this._loadStamps(currentProjectId);
        if (lastEntry && this._lastProjectId === currentProjectId) {
          this._stampBusy = false;
          await this._selectStamp(lastEntry, false);
        }
        this._stampMessage = added > 0
          ? `${added} ${added === 1 ? 'stamp' : 'stamps'} added${skipped ? `; ${skipped} skipped (10 MB / 4096 px limit).` : '.'}`
          : 'No stamps were added. Use a valid image up to 10 MB and 4096 px per side.';
        this._stampMessageError = added === 0;
        if (added && !skipped) {
          this._stampMessage = '';
          this._leaveStamps();
        }
      } catch (error) {
        this._stampMessage = error instanceof Error ? error.message : 'Could not add the stamp.';
        this._stampMessageError = true;
      } finally {
        this._stampBusy = false;
        // Without any to choose from there was no panel to say it in.
        if (this._stampMessage && this._openPanel !== 'stamp' && this._panelAvailable('stamp')) this._togglePanel('stamp');
      }
    };
    input.click();
  };

  /** One was chosen: the panel, if it is that, has done its part, and the keyboard goes on on the drawing. */
  private _leaveStamps() {
    if (this._openPanel !== 'stamp') return;
    this._closePanel();
    focusEditor(this);
  }

  private async _selectStamp(entry: StampEntry, showStatus = true) {
    const backend = this._storageCtx.value;
    const capturedProjectId = this._ctx.value?.currentProject?.id ?? null;
    if (!backend || this._stampBusy || !capturedProjectId ||
        entry.projectId !== capturedProjectId || this._lastProjectId !== capturedProjectId) return;
    this._stampBusy = true;
    if (showStatus) {
      this._stampMessage = 'Loading stamp…';
      this._stampMessageError = false;
    }
    try {
      const blob = await backend.blobs.get(entry.blobRef);
      const url = URL.createObjectURL(blob);
      let img: HTMLImageElement;
      try {
        img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const candidate = new Image();
          candidate.onload = () => resolve(candidate);
          candidate.onerror = () => reject(new Error('The stamp image could not be decoded.'));
          candidate.src = url;
        });
      } finally {
        URL.revokeObjectURL(url);
      }
      if (this._lastProjectId !== capturedProjectId ||
          this._ctx.value?.currentProject?.id !== capturedProjectId) return;
      this.ctx.setStampImage(img, entry.id);
      if (showStatus) {
        this._stampMessage = '';
        this._leaveStamps();
      }
    } catch (error) {
      this._stampMessage = error instanceof Error ? error.message : 'Could not load the stamp.';
      this._stampMessageError = true;
    } finally {
      this._stampBusy = false;
    }
  }

  private async _deleteStamp(entry: StampEntry, e: Event) {
    e.stopPropagation();
    const projectId = this._ctx.value?.currentProject?.id;
    if (!projectId || entry.projectId !== projectId || this._lastProjectId !== projectId) return;
    const backend = this._storageCtx.value;
    if (!backend) return;
    try {
      await backend.stamps.delete(entry.id);
      removeStampThumbnail(entry.id);
      if (this._ctx.value?.currentProject?.id !== projectId || this._lastProjectId !== projectId) return;
      if (this.ctx.state.activeStampId === entry.id) {
        this.ctx.setStampImage(null, null);
      }
      await this._loadStamps(projectId);
      this._stampMessage = 'Stamp removed.';
      this._stampMessageError = false;
    } catch (error) {
      this._stampMessage = error instanceof Error ? error.message : 'Could not remove the stamp.';
      this._stampMessageError = true;
    }
  }

  private _closeDropdown() {
    if (this._projectDropdownOpen) {
      this._projectDropdownOpen = false;
      document.removeEventListener('click', this._onDocumentClick);
    }
  }

  private _toggleProjectDropdown() {
    if (this._projectDropdownOpen) {
      this._closeDropdown();
    } else {
      this._projectDropdownOpen = true;
      document.addEventListener('click', this._onDocumentClick);
    }
  }

  /** The dropdowns close at the click this press ends in. */
  private _onDropdownOutsidePointer = (e: PointerEvent) => {
    const open = this._projectDropdownOpen ? '.project-dropdown-wrap' : this._brushDropdownOpen ? '.brush-dropdown-wrap' : null;
    const wrap = open && this.shadowRoot?.querySelector(open);
    if (wrap && !e.composedPath().includes(wrap)) markDismissingPress(e);
  };

  /** Escape closes an open dropdown, and only that (the app would also cancel a float). */
  private _onDropdownEscape = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || (!this._projectDropdownOpen && !this._brushDropdownOpen) || !keyIsForEditorOf(this, e)) return;
    // A project name being edited in the dropdown takes its own Escape.
    if (this._renamingProjectId) return;
    // Nor (preventDefault) a host dialog's close request.
    e.stopPropagation();
    e.preventDefault();
    const root = this.shadowRoot, wrap = root?.querySelector(this._projectDropdownOpen ? '.project-dropdown-wrap' : '.brush-dropdown-wrap');
    // What has the focus in it goes: on from the button.
    if (wrap?.contains(root!.activeElement)) wrap.querySelector('button')!.focus();
    this._closeDropdown();
    this._closeBrushDropdown();
  };

  private _onSelectProject(id: string) {
    this._closeDropdown();
    this.ctx.switchProject(id);
  }

  private _onProjectCommand(command: ProjectCommand, id?: string) {
    if (this.ctx.betweenProjects) return;
    this._closeDropdown();
    this.ctx.projectCommand(command, id);
  }

  /** Arrow keys go from name to name and on to the commands, past the buttons of each row, which Tab is for. */
  private _onProjectKeydown(e: KeyboardEvent) {
    moveInMenu(e, this._projectMenuItems);
  }

  private get _projectMenuItems(): HTMLElement[] {
    const root = this.shadowRoot!, focused = root.activeElement as HTMLElement | null;
    const rows = [...root.querySelectorAll('.project-item')].map(row => (
      row.contains(focused) ? focused! : row.querySelector<HTMLElement>('.project-item-name')!));
    return [...rows, ...root.querySelectorAll<HTMLElement>('.project-command')];
  }

  /** They go into it from the button too, and open it for that, as those of the Image menu do. */
  private _onProjectButtonKeydown(e: KeyboardEvent) {
    const isOpen = this._projectDropdownOpen, isLast = e.key === 'ArrowUp' || (isOpen && e.key === 'End');
    if (e.ctrlKey || e.metaKey || e.altKey || !(isLast || e.key === 'ArrowDown' || (isOpen && e.key === 'Home'))) return;
    e.preventDefault();
    e.stopPropagation();
    if (!isOpen) this._toggleProjectDropdown();
    void this.updateComplete.then(() => this._projectMenuItems.at(isLast ? -1 : 0)?.focus());
  }

  private async _onDeleteProject(e: Event, id: string) {
    e.stopPropagation();
    if (await askToDelete(this.ctx, id)) this._closeDropdown();
  }

  private _startRename(e: Event, id: string) {
    e.stopPropagation();
    this._renamingProjectId = id;
    this.updateComplete.then(() => {
      const input = this.shadowRoot?.querySelector('.project-rename-input') as HTMLInputElement | null;
      if (input) {
        input.focus();
        input.select();
      }
    });
  }

  private _onRenameKeydown(e: KeyboardEvent, id: string) {
    e.stopPropagation();
    if (e.key === 'Enter') {
      this._commitRename(e, id);
      // The input goes; focus would fall to the page.
      focusEditor(this);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      this._renamingProjectId = null;
      focusEditor(this);
    }
  }

  private _commitRename(e: Event, id: string) {
    if (this._renamingProjectId !== id) return;
    const input = e.target as HTMLInputElement;
    const name = input.value.trim();
    if (name) {
      this.ctx.renameProject(id, name);
    }
    this._renamingProjectId = null;
  }

  private _onDocumentClick = (e: MouseEvent) => {
    if (this._projectDropdownOpen) {
      const path = e.composedPath();
      const dropdown = this.shadowRoot?.querySelector('.project-dropdown-wrap');
      if (dropdown && !path.includes(dropdown)) {
        this._closeDropdown();
      }
    }
  };

  private _showsShapeOptions(): boolean {
    return enclosesArea(this.ctx.state.activeTool);
  }

  private _generatePreview(preset: BrushPreset, eraser = false): string {
    // A sampled tip's image may arrive after the first preview, which showed it round.
    const cacheKey = `${eraser ? 'eraser' : 'paint'}:${preset.id}:${tipMaskRevision(preset.descriptor.tip.imageId)}`;
    const cached = this._previewCache.get(cacheKey);
    if (cached) return cached;

    const url = this._generateDescriptorPreview(preset.descriptor, eraser);
    this._previewCache.set(cacheKey, url);
    return url;
  }

  /**
   * The brush's tip on its own, as Photoshop's brush picker shows it: its shape
   * at its angle, light on dark as the stroke previews are, fitted to the box.
   * A sampled tip whose image hasn't loaded yet shows an empty box until it has.
   */
  private _tipPreview(d: BrushDescriptor): string {
    const tip = d.tip;
    const key = [tip.shape, tip.imageId ?? '', tipMaskRevision(tip.imageId), d.hardness.toFixed(2), tip.aspect,
      tip.orientation === 'fixed' ? tip.angle : 0, tip.bristles ?? '', tip.spread ?? ''].join(':');
    const cached = this._tipPreviewCache.get(key);
    if (cached) return cached;

    // Drawn at 1.5x the 56x36 box, wide since sampled tips are often strokes themselves.
    const W = 84, H = 54, pad = 4;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#2a2a2a';
    ctx.fillRect(0, 0, W, H);
    if (!isTipMissing(tip)) {
      // Fit the turned footprint, not the upright one, so a slanted tip isn't clipped.
      const angle = tip.orientation === 'fixed' ? tip.angle * Math.PI / 180 : 0;
      const { w, h } = tipFootprint(H, tip);
      const cos = Math.abs(Math.cos(angle)), sin = Math.abs(Math.sin(angle));
      const k = Math.min((W - 2 * pad) / (w * cos + h * sin), (H - 2 * pad) / (w * sin + h * cos));
      // Generated at twice the drawn size, so the downscale keeps soft edges and fine detail smooth.
      const src = tipGenerators[tip.shape](Math.max(2, Math.round(Math.max(w, h) * k * 2)), d.hardness, tip);
      const tint = document.createElement('canvas');
      tint.width = src.width;
      tint.height = src.height;
      const tctx = tint.getContext('2d')!;
      tctx.drawImage(src as HTMLCanvasElement, 0, 0);
      tctx.globalCompositeOperation = 'source-in';
      tctx.fillStyle = '#cccccc';
      tctx.fillRect(0, 0, tint.width, tint.height);
      ctx.translate(W / 2, H / 2);
      ctx.rotate(angle);
      ctx.drawImage(tint, -w * k / 2, -h * k / 2, w * k, h * k);
    }
    const url = canvas.toDataURL();
    this._tipPreviewCache.set(key, url);
    return url;
  }

  private _generateCustomPreview(descriptor: BrushDescriptor, eraser = false): string {
    const key = `${eraser ? 'eraser' : 'paint'}:${tipMaskRevision(descriptor.tip.imageId)}:${JSON.stringify(descriptor)}`;
    if (key === this._customPreviewKey) return this._customPreviewUrl;

    this._customPreviewKey = key;
    this._customPreviewUrl = this._generateDescriptorPreview(descriptor, eraser);
    return this._customPreviewUrl;
  }

  private _generateDescriptorPreview(descriptor: BrushDescriptor, eraser = false): string {
    const W = 160, H = 48;
    const canvas = this._previewCanvas ??= document.createElement('canvas');
    if (canvas.width !== W) canvas.width = W;
    if (canvas.height !== H) canvas.height = H;
    const ctx = canvas.getContext('2d')!;
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, W, H);

    // Dark background
    ctx.fillStyle = '#2a2a2a';
    ctx.fillRect(0, 0, W, H);

    // With scatter the dab shrinks to leave room for the spread, keeping the ratio the slider sets.
    const scatterRoom = 12;
    const fitted = Math.max(2, Math.min(18, 2 + Math.log2(Math.max(1, descriptor.size)) * 2.5));
    // A sampled tip's character is its shape, which a dab under 18px long (its long side) loses to a
    // sliver: show it as large as the preview allows while the S-curve keeps some swing, as
    // Photoshop's stroke preview does. Drawn shapes keep the size scale, which tells a fine brush
    // from a broad one.
    const image = descriptor.tip.shape === 'image';
    const minSwing = 8;
    // How far a dab of size 1 reaches up and down from the path: all the way round if it turns.
    const { w: unitW, h: unitH } = tipFootprint(1, descriptor.tip);
    const angle = descriptor.tip.angle * Math.PI / 180;
    const turns = descriptor.tip.orientation !== 'fixed' || descriptor.jitter.angle > 0;
    const unitReach = turns ? Math.hypot(unitW, unitH) / 2 : (Math.abs(unitW * Math.sin(angle)) + Math.abs(unitH * Math.cos(angle))) / 2;
    const previewSize = image
      ? Math.max(2, Math.min(W / 3, (H / 2 - 2 - minSwing) / (unitReach + descriptor.scatter.amount)))
      : descriptor.scatter.amount > 0 ? Math.max(2, Math.min(fitted, scatterRoom / descriptor.scatter.amount)) : fitted;
    // The preview strokes an empty canvas, where a mode such as Behind would show nothing.
    const d: BrushDescriptor = { ...copyDescriptor(descriptor), size: previewSize, blendMode: 'normal' };

    // Generate S-curve points — keep amplitude small enough that
    // the largest stamp (previewSize) stays fully within the canvas
    const padX = 8;
    // Half the largest stamp, as long as the preview's lean stretches it, + margin.
    const maxTipR = (image ? previewSize * unitReach : previewSize / 2) * tiltStretch(PREVIEW_TILT.tiltX, PREVIEW_TILT.tiltY, d.dynamics.tilt).stretch + 2;
    const room = Math.max(0, H / 2 - maxTipR);
    const amplitude = Math.max(2, (room - d.scatter.amount * previewSize) * 0.8);
    const cy = H / 2;
    const totalLen = W - padX * 2;

    // The sample layer is not displayed. It exists so wet brushes pick up
    // meaningful colors while the engine paints onto a transparent target.
    const sampleCanvas = this._previewSampleCanvas ??= document.createElement('canvas');
    if (sampleCanvas.width !== W) sampleCanvas.width = W;
    if (sampleCanvas.height !== H) sampleCanvas.height = H;
    const sampleCtx = sampleCanvas.getContext('2d')!;
    sampleCtx.globalAlpha = 1;
    sampleCtx.globalCompositeOperation = 'source-over';
    sampleCtx.clearRect(0, 0, W, H);
    sampleCtx.fillStyle = '#ef6c57';
    sampleCtx.fillRect(0, 0, W / 2, H);
    sampleCtx.fillStyle = '#5b8cf7';
    sampleCtx.fillRect(W / 2, 0, W / 2, H);

    const strokeCanvas = this._previewStrokeCanvas ??= document.createElement('canvas');
    if (strokeCanvas.width !== W) strokeCanvas.width = W;
    if (strokeCanvas.height !== H) strokeCanvas.height = H;
    const strokeCtx = strokeCanvas.getContext('2d')!;
    strokeCtx.globalAlpha = 1;
    strokeCtx.globalCompositeOperation = 'source-over';
    strokeCtx.clearRect(0, 0, W, H);
    if (eraser) {
      strokeCtx.fillStyle = '#cccccc';
      strokeCtx.fillRect(0, 0, W, H);
    }
    // A fixed seed, so the preview changes only with the settings, not with a fresh roll of the jitter.
    // Grey shows no change of hue, so a brush that varies colour is previewed in two vivid ones.
    const varies = !eraser && colorDynamicsActive(d.color);
    this._previewEngine.begin(d, varies ? '#e8a23a' : '#cccccc', eraser, W, H, { seed: 1, secondaryColor: varies ? '#3a8ce8' : undefined });

    let timestamp = 0;

    for (let x = padX; x <= W - padX; x += 1) {
      const t = (x - padX) / totalLen;
      const y = cy + amplitude * Math.sin(t * Math.PI * 2);
      const pressure = 0.4 + 0.6 * Math.sin(t * Math.PI);
      // Slow the middle of the preview so buildup has something observable to
      // respond to while preserving the same geometric path.
      timestamp += t > 0.35 && t < 0.65 ? 4 : 1;
      const layerCtx = !eraser && d.ink.wetness > 0 ? sampleCtx : undefined;
      this._previewEngine.stroke(x, y, pressure, layerCtx, timestamp, PREVIEW_TILT);
    }
    this._previewEngine.commit(strokeCtx);

    // Composite onto the dark background
    ctx.drawImage(strokeCanvas, 0, 0);

    return canvas.toDataURL();
  }

  override updated() {
    const refocus = this._refocusAfterClose;
    if (refocus) {
      this._refocusAfterClose = null;
      const next = refocus === 'bar' ? this.shadowRoot?.querySelector<HTMLElement>('.panel-trigger, .project-name-btn') : null;
      if (next) next.focus();
      else focusEditor(this);
    }
    this._fitPanels();
  }

  /** Keeps what the bar has open where it can be seen: its last item sits near the right edge, and a host may cut off what stands out of the editor. */
  private _fitPanels = () => {
    if (!this._ctx.value) return;
    this._layPicker();
    if (this.ctx.isMobile) return;
    const margin = 8;
    const height = (list: HTMLElement) => `${Math.max(160, roomBelow(list) - margin)}px`;
    const brushes = this.shadowRoot!.querySelector<HTMLElement>('.brush-dropdown-panel');
    if (brushes) brushes.style.maxHeight = `min(30rem, ${height(brushes)})`;
    const panel = this._openPanelWrap()?.querySelector<HTMLElement>('.settings-panel');
    if (!panel) return;
    const seen = visiblePart(panel);
    panel.style.left = '';
    panel.style.maxWidth = `${seen.right - seen.left - 2 * margin}px`;
    const rect = panel.getBoundingClientRect();
    const overflow = rect.right - (seen.right - margin);
    if (overflow > 0) {
      // Shift left, but never past the left edge of what can be seen.
      panel.style.left = `${-Math.min(overflow, Math.max(0, rect.left - seen.left - margin))}px`;
    }
    panel.style.maxHeight = height(panel);
  };

  /**
   * Has the colour picker put its swatches beside the wheel where they don't
   * all fit below it. That is settled as it opens and for another width, but
   * not as the window gets lower: a keyboard on the screen does that, which is
   * there for a field that must stay where it is.
   */
  private _layPicker() {
    const picker = this.shadowRoot!.querySelector('color-picker'), width = window.innerWidth;
    if (picker === this._laid.picker && width === this._laid.width) return;
    this._laid = { picker, width };
    if (!picker) return;
    let below: number, beside: number;
    if (this.ctx.isMobile) {
      // The sheet goes up from the toolbar to a bit below the editor's top.
      const sheet = this.parentElement;
      below = Math.min(window.innerHeight, (sheet?.offsetParent as HTMLElement | null)?.clientHeight ?? Infinity) - 72;
      beside = sheet?.clientWidth ?? 0;
    } else {
      // A panel has an edge around the picker, and stays clear of what would cut it off.
      const panel = picker.parentElement!, { left, right, bottom } = visiblePart(panel);
      below = bottom - panel.getBoundingClientRect().top - (this._colourOf === 'stop' ? HEADING_HEIGHT : 0);
      beside = right - left - 48;
    }
    picker.toggleAttribute('wide', beside >= PICKER_BESIDE && below < (window.matchMedia?.('(pointer: coarse)').matches ? PICKER_HEIGHT_TOUCH : PICKER_HEIGHT));
  }

  /** The picker that was last told, and in what width of the window. */
  private _laid: { picker: Element | null; width: number } = { picker: null, width: 0 };

  /** Whether the desktop bar currently renders the given panel's trigger. */
  private _panelAvailable(panel: SettingsPanel): boolean {
    const ctx = this._ctx.value;
    if (!ctx || ctx.isMobile) return false;
    const tool = ctx.state.activeTool;
    if (panel === 'symmetry') return usesSymmetry(tool);
    if (panel === 'selection') return tool === 'select' && !ctx.transformActive;
    if (panel === 'brush') return tool === 'pencil' || tool === 'eraser';
    if (panel === 'smudge' || panel === 'gradient' || panel === 'stamp') return tool === panel;
    return hasColour(ctx.state);
  }

  /** `O`: opens the picker with the keyboard at its ring, or closes it. False where the tool has no colour. */
  toggleColour(): boolean {
    if (!this._ctx.value || !hasColour(this.ctx.state)) return false;
    if (this._openPanel === 'color') {
      this._closePanel();
      focusEditor(this);
    } else {
      this.openColour('stroke', { back: 'editor', toRing: true });
    }
    return true;
  }

  /** Whether the phone's sheet shows the page with the picker. */
  get showsColourPage(): boolean { return this._page === 'colour'; }

  /** Opens the picker for a colour: the bar's panel, or a page of the phone's sheet. `back` has the focus as Escape closes the panel, and `toRing` brings that to the ring now. */
  openColour(of: ColourUse, { back = null, toRing = false }: { back?: ToolSettings['_panelBack']; toRing?: boolean } = {}) {
    if (this.ctx.isMobile) this._showPage('colour', of);
    else if (this._openPanel !== 'color') {
      this._closePanel();
      this._togglePanel('color');
    }
    this._colourOf = of;
    this._openedAtFill = of === 'fill';
    this._colourTool = this.ctx.state.activeTool;
    this._panelBack = back;
    void this._pageShown().then(page => {
      if (toRing) this.shadowRoot!.querySelector('color-picker')?.focusRing();
      // What was pressed has gone.
      else page?.focus({ preventScroll: true });
    });
  }

  private _showPage(page: 'colour' | 'gradient', opener: ColourUse | 'gradient') {
    if (!this._page) this._sheetBefore = { scrollTop: this.parentElement?.scrollTop ?? 0, opener };
    this._page = page;
  }

  /** Once a page is there, from its top on: gives its *Back*, if there is one. */
  private async _pageShown(): Promise<HTMLElement | null> {
    await this.updateComplete;
    const back = this.shadowRoot!.querySelector<HTMLElement>('.page-heading button');
    if (back && this._page && this.parentElement) this.parentElement.scrollTop = 0;
    return back;
  }

  /** The gradient's stops and those to choose from: the bar's panel, or a page of the phone's sheet. */
  private _onGradientButton = () => {
    if (!this.ctx.isMobile) this._togglePanel('gradient');
    else {
      this._showPage('gradient', 'gradient');
      void this._pageShown().then(back => back?.focus({ preventScroll: true }));
    }
  };

  /** The picker for the chosen stop, in the place of the stops. */
  private _onStopColour = () => {
    this._colourOf = 'stop';
    void this._pageShown().then(back => back?.focus({ preventScroll: true }));
  };

  /** Back to the gradient's stops, or else to the tool's settings, as they were left. */
  private _leavePage(toOpener = true) {
    if (this._colourOf === 'stop') {
      this._colourOf = 'stroke';
      if (toOpener) {
        void this.updateComplete.then(() => this.shadowRoot!.querySelector('gradient-panel')?.focusColour());
        return;
      }
    }
    this._page = null;
    const before = this._sheetBefore;
    this._sheetBefore = null;
    if (toOpener && before) void this.updateComplete.then(() => {
      if (this.parentElement) this.parentElement.scrollTop = before.scrollTop;
      this.shadowRoot!.querySelector<HTMLElement>(`[data-opens="${before.opener}"]`)?.focus({ preventScroll: true });
    });
  }

  /** The fill's colour, by the button beside "Fill". Pressed by key it takes the keyboard along, as the panel is elsewhere in the bar. */
  private _onFillButton = (e: MouseEvent) => {
    const isKey = e.detail === 0;
    if (this._openPanel === 'color' && this._colourOf === 'fill') this._closePanel();
    else this.openColour('fill', { back: e.currentTarget as HTMLElement, toRing: isKey && !this.ctx.isMobile });
  };

  /** Whether a node belongs to the open panel: it is in it, or of the colours', the button beside "Fill", which opens and closes them too, or a question about a palette. */
  private _isOfPanel(node: EventTarget | null): boolean {
    if (this._openPanel === 'color' && node instanceof Element && node.matches('.fill-button, confirm-dialog')) return true;
    return node instanceof Node && this._openPanelWrap()?.contains(node) === true;
  }

  private _togglePanel(panel: SettingsPanel) {
    if (this._openPanel === panel) {
      this._closePanel();
      return;
    }
    this._openPanel = panel;
    // What came of the last brush made there is no news any more.
    if (panel === 'selection') this._showTipMessage(null);
    document.addEventListener('pointerdown', this._onPanelOutsidePointer, true);
    document.addEventListener('keydown', this._onPanelEscape, true);
  }

  private _closePanel() {
    if (this._openPanel === null) return;
    if (this._openPanel === 'selection') this._ctx.value?.endShading?.();
    // It has been read.
    if (this._openPanel === 'stamp' && !this._stampBusy) this._stampMessage = '';
    this._openPanel = this._panelBack = null;
    this._colourOf = 'stroke';
    this._openedAtFill = false;
    document.removeEventListener('pointerdown', this._onPanelOutsidePointer, true);
    document.removeEventListener('keydown', this._onPanelEscape, true);
  }

  private _openPanelWrap(): HTMLElement | null {
    if (this._openPanel === null) return null;
    return this.shadowRoot?.querySelector<HTMLElement>(`.panel-wrap[data-panel="${this._openPanel}"]`) ?? null;
  }

  private _onPanelOutsidePointer = (e: PointerEvent) => {
    if (!this._openPanelWrap() || e.composedPath().some(node => this._isOfPanel(node))) return;
    markDismissingPress(e);
    this._closePanel();
  };

  /**
   * Escape closes the open panel wherever focus is (some browsers don't focus
   * a clicked button), and keeps it from also reaching canvas shortcuts.
   */
  private _onPanelEscape = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || this._openPanel === null || !keyIsForEditorOf(this, e)) return;
    e.stopPropagation();
    e.preventDefault();
    const wrap = this._openPanelWrap(), back = this._panelBack;
    const focusInside = !!wrap && e.composedPath().includes(wrap);
    this._closePanel();
    if (!focusInside) return;
    if (back === 'editor') focusEditor(this);
    else (back ?? wrap!.querySelector<HTMLButtonElement>('.panel-trigger'))?.focus();
  };

  /**
   * Tabbing out of a panel closes it. Native pickers blur with no target. (A
   * press on a panel's text or label focuses the panel itself, hence its
   * tabindex; it would focus drawing-app, which is out of the panel.)
   */
  private _onPanelFocusOut = (e: FocusEvent) => {
    const next = e.relatedTarget as Node | null;
    if (!next) return;
    const wrap = e.currentTarget as HTMLElement;
    if (!wrap.contains(next) && !this._isOfPanel(next)) this._closePanel();
  };

  /** The colour a button opens the picker for, or both. */
  private _renderChip(stroke: string, fill?: string) {
    return html`<span class="color-chip ${fill ? 'two' : ''}">${fill ? html`<span style="background:${fill}"></span>` : nothing}<span style="background:${stroke}"></span></span>`;
  }

  /** The fill's colour, which its button opens the picker for. */
  private _renderFillButton(onClick: (e: MouseEvent) => void, className = '') {
    const { fillColor } = this.ctx.state, isOpen = this._openPanel === 'color' && this._colourOf === 'fill';
    return html`
      <button class="panel-trigger colour-button ${className} ${isOpen ? 'open' : ''}" data-opens="fill" title="Fill colour" aria-label=${`Fill colour, ${fillColor}`}
        aria-haspopup="dialog" aria-expanded=${String(isOpen)} @click=${onClick}>${this._renderChip(fillColor)}</button>`;
  }

  private _onPickFromDrawing = () => {
    // The drawing is what is to be seen now.
    this._closePanel();
    if (this.ctx.isMobile) this.dispatchEvent(new CustomEvent('close-popover', { bubbles: true, composed: true }));
  };

  private _renderPicker() {
    return html`
      <color-picker of=${this._colourOf} ?both=${this._colourOf !== 'stop' && (this._openedAtFill || hasTwoColours(this.ctx.state))}
        @of-change=${(e: CustomEvent<ColourUse>) => { this._colourOf = e.detail; }} @pick-from-drawing=${this._onPickFromDrawing}></color-picker>`;
  }

  /** On the phone a button that opens the picker, and colours that are only a press away; on the bar a button with its panel. */
  private _renderColour() {
    const { state, isMobile } = this.ctx, { strokeColor, fillColor } = state, fill = hasTwoColours(state) ? fillColor : undefined;
    const label = fill ? `Colour, stroke ${strokeColor}, fill ${fill}` : `Colour, ${strokeColor}`;
    if (isMobile) {
      const { colours } = openPalette(this.ctx.palettes, this.ctx.colours?.palette);
      return html`
        <div class="section">
          <label>Colour</label>
          <button class="panel-trigger colour-button" data-opens="stroke" title="Choose a colour" aria-label=${label} aria-haspopup="true"
            @click=${() => this.openColour('stroke')}>${this._renderChip(strokeColor, fill)}</button>
          <colour-swatches role="group" aria-label="Colours" size="small" .colours=${colours.slice(0, SHEET_SWATCHES).map(({ hex }) => hex)} present=${strokeColor}
            @take=${(e: CustomEvent<string>) => this.ctx.setStrokeColor(e.detail)}></colour-swatches>
        </div>
      `;
    }
    const open = this._openPanel === 'color';
    return html`
      <div class="section panel-wrap" data-panel="color" @focusout=${this._onPanelFocusOut}>
        <button
          class="panel-trigger color-trigger ${open ? 'open' : ''}"
          title="Colour (O)"
          aria-label=${label}
          aria-haspopup="dialog"
          aria-controls="color-panel"
          aria-expanded=${open ? 'true' : 'false'}
          @click=${this._onColourTrigger}
        >
          ${this._renderChip(strokeColor, fill)}
          <span class="chevron">&#9660;</span>
        </button>
        ${open ? html`
          <div id="color-panel" class="settings-panel color-panel" role="dialog" tabindex="-1" aria-label="Colour"
            @keydown=${(e: KeyboardEvent) => this.shadowRoot!.querySelector('color-picker')?.takeUndo(e)}>${this._renderPicker()}</div>
        ` : nothing}
      </div>
    `;
  }

  private _onColourTrigger = () => {
    if (this._openPanel === 'color') this._closePanel();
    else this.openColour('stroke');
  };

  /** The page of the phone's sheet, in place of the tool's settings. */
  private _renderPage() {
    if (this._page === 'gradient') return this._renderStops();
    return html`${this._renderHeading('Colour')}${this._renderPicker()}`;
  }

  private _renderHeading(title: string) {
    return html`
      <div class="page-heading">
        <button @click=${() => this._leavePage()}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>
          Back
        </button>
        <span>${title}</span>
      </div>`;
  }

  /** The stops, or the picker for one of them. */
  private _renderStops() {
    if (this._colourOf === 'stop') return html`${this._renderHeading('Colour of the stop')}${this._renderPicker()}`;
    return html`
      ${this.ctx.isMobile ? this._renderHeading('Gradient') : nothing}
      <gradient-panel @open-colour=${this._onStopColour}></gradient-panel>`;
  }

  private _renderGradientKinds() {
    const { kind } = this.ctx.state.gradient;
    return html`
      <div class="select-group gradient-kinds" role="group" aria-label="Kind of gradient">
        ${GRADIENT_KINDS.map(one => {
          const { label, title } = GRADIENT_KIND_LABELS[one];
          return html`
            <button class="select-btn ${one === kind ? 'active' : ''}" data-kind=${one} title=${`${label}: ${title}`}
              aria-label=${label} aria-pressed=${one === kind ? 'true' : 'false'} @click=${() => this.ctx.setGradient({ kind: one })}
            ><i class="kind" aria-hidden="true"></i><span>${label}</span></button>`;
        })}
      </div>
      <div class="separator"></div>`;
  }

  /** The gradient as a strip, which opens its stops, and what is said of all of it. */
  private _renderGradient() {
    const { state, isMobile } = this.ctx, { gradient } = state, { reverse } = gradient, stops = stopsAlong(gradient);
    const isOpen = this._openPanel === 'gradient', opacity = Math.round(gradient.opacity * 100);
    const slide = inOneStep(({ valueAsNumber }, done) => {
      this.ctx.holdGradient(!done);
      this.ctx.setGradient({ opacity: valueAsNumber / 100 });
    });
    return html`
      <div class="section panel-wrap" data-panel="gradient" @focusout=${this._onPanelFocusOut}>
        ${isMobile ? html`<label>Stops</label>` : nothing}
        <button class="panel-trigger gradient-trigger ${isOpen ? 'open' : ''}" data-opens="gradient" title="Stops and gradients to choose from"
          aria-label=${`Gradient, ${nameOfStops(stops)}`} aria-haspopup="dialog" aria-controls=${isMobile ? nothing : 'gradient-panel'}
          aria-expanded=${isMobile ? nothing : String(isOpen)} @click=${this._onGradientButton}>
          <span class="gradient-chip"><span style="background:${cssOf(stops, gradientPaint(state))}"></span></span>
          <span class="chevron">&#9660;</span>
        </button>
        ${isOpen ? html`
          <div id="gradient-panel" class="settings-panel color-panel" role="dialog" tabindex="-1" aria-label="Gradient"
            @keydown=${(e: KeyboardEvent) => this.shadowRoot!.querySelector('color-picker')?.takeUndo(e)}>${this._renderStops()}</div>` : nothing}
        <button class="panel-trigger reverse ${reverse ? 'active' : ''}" title="Reverse: the other way round" aria-label="Reverse" aria-pressed=${String(reverse)}
          @click=${() => this.ctx.setGradient({ reverse: !reverse })}>${reverseIcon}<span>Reverse</span></button>
      </div>
      <div class="separator"></div>
      <div class="section">
        <label>Opacity</label>
        <input type="range" min=${MIN_OPACITY * 100} max="100" aria-label="Opacity of the gradient" .value=${String(opacity)}
          @input=${slide} @change=${slide} @keydown=${slide} @keyup=${slide} @blur=${slide} />
        <span class="size-value">${opacity}%</span>
      </div>`;
  }

  /** What a mask is painted with, in place of the colours: a grey, as how much it lets show. */
  private _renderMaskPaint() {
    const shows = parseInt(this.ctx.state.maskColor.slice(1, 3), 16);
    const set = (level: number) => this.ctx.setMaskColor(`#${level.toString(16).padStart(2, '0').repeat(3)}`);
    const slide = inOneStep(({ valueAsNumber }, done) => {
      this.ctx.holdGradient?.(!done);
      set(Math.round(valueAsNumber * 2.55));
    });
    const button = (label: string, level: number, title: string) => html`
      <button class=${shows === level ? 'active' : ''} aria-pressed=${String(shows === level)} title=${title} @click=${() => set(level)}>${label}</button>`;
    return html`
      <div class="section mask-paint" role="group" aria-label="Paint on the mask">
        <div class="mask-ends">
          ${button('Hide', 0, 'Paint hides the layer (the eraser brings it back)')}
          ${button('Show', 255, 'Paint brings the layer back (the eraser hides it)')}
        </div>
        <input type="range" min="0" max="100" aria-label="How much of the layer shows where you paint"
          title=${`Shows ${Math.round(shows / 2.55)}% of the layer where you paint`}
          .value=${String(Math.round(shows / 2.55))}
          @input=${slide} @change=${slide} @keydown=${slide} @keyup=${slide} @blur=${slide} />
        <span class="size-value">${Math.round(shows / 2.55)}%</span>
      </div>`;
  }

  /**
   * Symmetry and guides: a button with a panel on the desktop bar; on a phone
   * their tiles, straight in the tool's sheet, which "Move centre" and "Edit
   * points" close to show the canvas.
   */
  private _renderSymmetry() {
    if (this.ctx.isMobile) {
      const close = () => this.dispatchEvent(new CustomEvent('close-popover', { bubbles: true, composed: true }));
      return html`
        <div class="symmetry-section">
          <label>Symmetry</label>
          ${renderSymmetryControls(this.ctx, close)}
        </div>
        <div class="symmetry-section">
          <label>Perspective and grids</label>
          ${renderGuideControls(this.ctx, close)}
        </div>
      `;
    }
    const open = this._openPanel === 'symmetry', { on, icon, title, label } = linesButton(this._ctx.value);
    return html`
      <div class="section panel-wrap" data-panel="symmetry" @focusout=${this._onPanelFocusOut}>
        <button
          class="panel-trigger symmetry-trigger ${open ? 'open' : ''} ${on ? 'on' : ''}"
          title=${title}
          aria-label=${label}
          aria-haspopup="dialog"
          aria-controls="symmetry-panel"
          aria-expanded=${open ? 'true' : 'false'}
          @click=${() => this._togglePanel('symmetry')}
        >
          ${icon}
          <span class="symmetry-trigger-label">Guides</span>
          <span class="chevron">&#9660;</span>
        </button>
        ${open ? html`
          <div id="symmetry-panel" class="settings-panel symmetry-panel" role="dialog" tabindex="-1" aria-label="Symmetry and guides">
            <div class="panel-heading">Symmetry</div>
            ${renderSymmetryControls(this.ctx, () => this._closePanel())}
            <div class="panel-heading">Perspective and grids</div>
            ${renderGuideControls(this.ctx, () => this._closePanel())}
          </div>
        ` : nothing}
      </div>
    `;
  }

  /** What a selection can be changed by and used for: a button with a panel on the desktop bar, on a phone straight in the tool's sheet. */
  private _renderSelection() {
    const commands = () => renderSelectionCommands(this.ctx, {
      run: this._runSelectionCommand, defineBrush: this._defineFromSelection, brushMessage: this._renderTipMessage(),
    });
    if (this.ctx.isMobile) return commands();
    const open = this._openPanel === 'selection';
    return html`
      <div class="separator"></div>
      <div class="section panel-wrap" data-panel="selection" @focusout=${this._onPanelFocusOut}>
        <button
          class="panel-trigger ${open ? 'open' : ''}"
          title="Change the selection, or do something with the selected pixels"
          aria-haspopup="dialog"
          aria-controls="selection-panel"
          aria-expanded=${open ? 'true' : 'false'}
          @click=${() => this._togglePanel('selection')}
        >Selection <span class="chevron" aria-hidden="true">&#9660;</span></button>
        ${open ? html`
          <div id="selection-panel" class="settings-panel selection-panel" role="dialog" tabindex="-1" aria-label="Selection">${commands()}</div>
        ` : nothing}
      </div>
    `;
  }

  private _runSelectionCommand = (command: SelectionCommand) => {
    if (SELECTION_COMMANDS[command].onCanvas) {
      // The keyboard goes on there, too.
      if (this.ctx.isMobile) this.dispatchEvent(new CustomEvent('close-popover', { bubbles: true, composed: true }));
      this._closePanel();
      focusEditor(this);
    }
    this.ctx.selectionCommand(command);
  };

  private _toggleBrushDropdown() {
    this._brushDropdownOpen = !this._brushDropdownOpen;
    if (this._brushDropdownOpen) {
      this.ctx.loadUserTips?.(['', ...this._openGroups]);
      // Close on outside click
      requestAnimationFrame(() => {
        document.addEventListener('click', this._onBrushDropdownOutsideClick);
      });
    } else {
      document.removeEventListener('click', this._onBrushDropdownOutsideClick);
    }
  }

  private _closeBrushDropdown() {
    this._brushDropdownOpen = false;
    document.removeEventListener('click', this._onBrushDropdownOutsideClick);
  }

  private _onBrushDropdownOutsideClick = (e: MouseEvent) => {
    const path = e.composedPath();
    const wrap = this.shadowRoot?.querySelector('.brush-dropdown-wrap');
    if (wrap && !path.includes(wrap)) {
      this._closeBrushDropdown();
    }
  };

  private _selectPreset(presetId: string) {
    this.ctx.selectPreset(presetId);
    this._closeBrushDropdown();
  }

  private _renderTransformSettings() {
    const vals = this._ctx.value?.getTransformValues();
    if (!vals) {
      return html`<div class="section"><label>No transform active</label></div>`;
    }
    const { x, y, width, height, rotation, skewX, skewY, flipH, flipV, boxOnly } = vals;
    const set = (key: string, value: number | boolean) => this._ctx.value?.setTransformValue(key, value);

    const onNumericInput = (key: string, suffix?: string) => (e: Event) => {
      const input = e.target as HTMLInputElement;
      const raw = input.value;
      const num = suffix === '°' ? parseFloat(raw) : parseFloat(raw);
      if (!isNaN(num)) {
        if (key === 'width' && this._aspectLock && width !== 0) {
          const ratio = height / width;
          set('width', num);
          set('height', Math.round(num * ratio * 10) / 10);
        } else if (key === 'height' && this._aspectLock && height !== 0) {
          const ratio = width / height;
          set('height', num);
          set('width', Math.round(num * ratio * 10) / 10);
        } else {
          set(key, num);
        }
      }
      // Show what was applied (a skew clamps to ±89, a non-positive size is
      // ignored); the binding alone wouldn't rewrite a value it already set,
      // and forcing it on every render would wipe a value mid-typing.
      const applied = this._ctx.value?.getTransformValues()?.[key as 'x'];
      if (typeof applied === 'number') input.value = String(Math.round(applied * 10) / 10);
    };

    return html`
      <div class="transform-section">
        <label>Position</label>
        <div class="transform-row">
          <span class="transform-suffix">X</span>
          <input class="transform-input" @keydown=${leaveByEnter} type="number" step="0.1"
            .value=${String(Math.round(x * 10) / 10)}
            aria-label="X position" @change=${onNumericInput('x')} />
          <span class="transform-suffix">Y</span>
          <input class="transform-input" @keydown=${leaveByEnter} type="number" step="0.1"
            .value=${String(Math.round(y * 10) / 10)}
            aria-label="Y position" @change=${onNumericInput('y')} />
        </div>
      </div>
      <div class="separator"></div>
      <div class="transform-section">
        <label>Size</label>
        <div class="transform-row">
          <span class="transform-suffix">W</span>
          <input class="transform-input" @keydown=${leaveByEnter} type="number" step="0.1" min="1"
            .value=${String(Math.round(width * 10) / 10)}
            aria-label="Width" @change=${onNumericInput('width')} />
          <button
            class="aspect-lock-btn ${this._aspectLock ? 'active' : ''}"
            title="Lock aspect ratio"
            @click=${() => { this._aspectLock = !this._aspectLock; }}
          >
            <svg viewBox="0 0 10 14" width="10" height="14" fill="none" stroke="currentColor" stroke-width="1.5">
              ${this._aspectLock
                ? html`<rect x="1" y="5" width="8" height="8" rx="1"/><path d="M3 5V3.5a2 2 0 1 1 4 0V5"/>`
                : html`<rect x="1" y="5" width="8" height="8" rx="1"/><path d="M3 5V3.5a2 2 0 1 1 4 0V4" stroke-dasharray="2 1"/>`}
            </svg>
          </button>
          <span class="transform-suffix">H</span>
          <input class="transform-input" @keydown=${leaveByEnter} type="number" step="0.1" min="1"
            .value=${String(Math.round(height * 10) / 10)}
            aria-label="Height" @change=${onNumericInput('height')} />
        </div>
      </div>
      <div class="separator"></div>
      <div class="transform-section">
        <label>Rotation</label>
        <div class="transform-row">
          <input class="transform-input" @keydown=${leaveByEnter} type="number" step="0.1"
            .value=${String(Math.round(rotation * 10) / 10)}
            aria-label="Rotation in degrees" @change=${onNumericInput('rotation', '°')} />
          <span class="transform-suffix">°</span>
        </div>
      </div>
      <div class="separator"></div>
      <div class="transform-section">
        <label>Skew</label>
        <div class="transform-row">
          <span class="transform-suffix">X</span>
          <input class="transform-input" @keydown=${leaveByEnter} type="number" step="0.1"
            .value=${String(Math.round(skewX * 10) / 10)}
            aria-label="Horizontal skew in degrees" @change=${onNumericInput('skewX', '°')} />
          <span class="transform-suffix">°</span>
          <span class="transform-suffix" style="margin-left:0.25rem;">Y</span>
          <input class="transform-input" @keydown=${leaveByEnter} type="number" step="0.1"
            .value=${String(Math.round(skewY * 10) / 10)}
            aria-label="Vertical skew in degrees" @change=${onNumericInput('skewY', '°')} />
          <span class="transform-suffix">°</span>
        </div>
      </div>
      <div class="separator"></div>
      <div class="transform-section">
        <label>Flip</label>
        <div class="transform-row">
          <button
            class="flip-btn ${flipH ? 'active' : ''}"
            title="Flip Horizontal"
            @click=${() => set('flipH', true)}
          >
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5">
              <path d="M8 2v12M2 5l4 3-4 3M14 5l-4 3 4 3"/>
            </svg>
          </button>
          <button
            class="flip-btn ${flipV ? 'active' : ''}"
            title="Flip Vertical"
            @click=${() => set('flipV', true)}
          >
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5">
              <path d="M2 8h12M5 2l3 4 3-4M5 14l3-4 3 4"/>
            </svg>
          </button>
        </div>
      </div>
      ${boxOnly ? nothing : html`
        <div class="separator"></div>
        ${this._renderDefineBrush()}
      `}
    `;
  }

  /** For the lifted pixels. (Selected ones have it in the Selection panel.) */
  private _renderDefineBrush() {
    return html`
      <div class="transform-section">
        <label>Brush</label>
        <div class="transform-row">
          <button
            class="pill-btn"
            title="Make a brush tip from the selection: dark parts paint, light and transparent parts don't."
            @click=${this._defineFromSelection}
          >Define brush</button>
        </div>
        ${this._renderTipMessage()}
      </div>
    `;
  }

  private _renderTipMessage() {
    return this._tipMessage
      ? html`<div class="tip-message ${this._tipMessageError ? 'error' : ''}" role="status">${this._tipMessage}</div>`
      : nothing;
  }

  private _showTipMessage(message: string | null, ok = '') {
    this._tipMessage = message ?? ok;
    this._tipMessageError = message !== null;
  }

  private _defineFromSelection = async () => {
    this._showTipMessage(null);
    this._showTipMessage(await this.ctx.defineBrushFromSelection(), 'Brush added to Custom.');
  };

  private _defineFromFile = async (e: Event) => {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    // Cleared so choosing the same file again fires change.
    input.value = '';
    if (!file) return;
    this._showTipMessage(null);
    this._showTipMessage(await this.ctx.defineBrushFromFile(file, file.name), 'Brush added to Custom.');
  };

  private _importBrushes = async (e: Event) => {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file || this._importProgress !== null) return;
    this._showTipMessage(null);
    this._importProgress = 0;
    try {
      const { ok, message } = await this.ctx.importBrushFile(file, f => { this._importProgress = f; });
      this._showTipMessage(ok ? null : message, ok ? message : '');
    } finally {
      this._importProgress = null;
    }
  };

  private _toggleGroup(group: string) {
    const open = new Set(this._openGroups);
    if (open.has(group)) open.delete(group);
    else {
      open.add(group);
      this.ctx.loadUserTips?.([group]);
    }
    this._openGroups = open;
  }

  /** The custom presets of the picker: the user's own under "Custom", then each import under its file's name, closed until opened. */
  private _renderCustomPresets(userPresets: BrushPreset[]) {
    const own = userPresets.filter(p => !p.group);
    const groups = [...new Set(userPresets.flatMap(p => (p.group ? [p.group] : [])))];
    return html`
      ${own.length > 0 ? html`
        <div class="brush-dropdown-heading">Custom</div>
        ${own.map(preset => this._renderPresetRow(preset, true))}
      ` : nothing}
      ${groups.map(group => {
        const open = this._openGroups.has(group);
        const members = userPresets.filter(p => p.group === group);
        return html`
          <div class="brush-dropdown-heading group-heading">
            <button class="group-toggle" aria-expanded=${open ? 'true' : 'false'} title=${group}
              @click=${() => this._toggleGroup(group)}>
              <span aria-hidden="true">${open ? '▾' : '▸'}</span> ${group} (${members.length})
            </button>
            <button class="brush-dropdown-delete" title="Delete these brushes" aria-label=${`Delete brushes imported from ${group}`}
              @click=${() => { void this.ctx.deleteUserGroup(group); }}>&times;</button>
          </div>
          ${open ? members.map(preset => this._renderPresetRow(preset, true)) : nothing}
        `;
      })}
    `;
  }

  /** A small picture of a library tip: its mask in black on white, as sampled brushes are drawn. */
  private _tipThumbUrl(tip: BrushTipMeta): string {
    const cached = this._tipThumbUrls.get(tip.id);
    if (cached) return cached;
    const { width, height, alpha } = tip.thumb;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d')!;
    const img = ctx.createImageData(width, height);
    for (let i = 0, p = 0; i < alpha.length; i++, p += 4) {
      img.data[p] = img.data[p + 1] = img.data[p + 2] = 255 - alpha[i];
      img.data[p + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    const url = canvas.toDataURL();
    this._tipThumbUrls.set(tip.id, url);
    return url;
  }

  private _renderTipLibrary() {
    // Imported tips are browsed through their group in the preset picker.
    const tips = (this.ctx.userTips ?? []).filter(t => !t.group);
    const imageId = this.ctx.state.brush.tip.shape === 'image' ? this.ctx.state.brush.tip.imageId : undefined;
    return html`
      <div class="section">
        <label>Custom</label>
        <div class="pill-row">
          <button class="pill-btn" title="Make a brush tip from an image: dark parts paint, light and transparent parts don't."
            @click=${(e: Event) => ((e.currentTarget as HTMLElement).nextElementSibling as HTMLInputElement | null)?.click()}
          >From image…</button>
          <input type="file" accept="image/*" hidden aria-label="Image to make a brush tip from" @change=${this._defineFromFile} />
          <button class="pill-btn" ?disabled=${this._importProgress !== null}
            title="Import the brushes of a Photoshop brush file (.abr): tips, spacing, dynamics, scattering, texture and colour settings."
            @click=${(e: Event) => ((e.currentTarget as HTMLElement).nextElementSibling as HTMLInputElement | null)?.click()}
          >Import brushes (.abr)…</button>
          <input type="file" accept=".abr" hidden aria-label="Photoshop brush file to import" @change=${this._importBrushes} />
        </div>
      </div>
      ${this._importProgress !== null ? html`
        <progress class="import-progress" max="1" .value=${this._importProgress} aria-label="Importing brushes"></progress>
      ` : nothing}
      ${this._renderTipMessage()}
      ${tips.length > 0 ? html`
        <div class="tip-grid" role="list">
          ${tips.map(tip => html`
            <div class="tip-cell" role="listitem">
              <button class="tip-pick ${imageId === tip.id ? 'active' : ''}" title=${tip.name} aria-label=${`Use tip ${tip.name}`}
                aria-pressed=${imageId === tip.id ? 'true' : 'false'}
                @click=${() => this.ctx.selectUserTip(tip.id)}>
                <img src=${this._tipThumbUrl(tip)} alt="" />
              </button>
              <button class="tip-delete" title="Delete tip" aria-label=${`Delete tip ${tip.name}`}
                @click=${() => { void this.ctx.deleteUserTip(tip.id); }}>&times;</button>
            </div>
          `)}
        </div>
      ` : nothing}
    `;
  }

  private _renderPresetRow(preset: BrushPreset, deletable: boolean) {
    const { state } = this.ctx;
    const eraser = state.activeTool === 'eraser';
    return html`
      <div class="brush-dropdown-row">
        <button
          class="brush-dropdown-item ${state.activePreset === preset.id && !state.isPresetModified ? 'active' : ''}"
          @click=${() => this._selectPreset(preset.id)}
        >
          <img class="tip-thumb" src=${this._tipPreview(preset.descriptor)} alt="" />
          <img src=${this._generatePreview(preset, eraser)} alt="" />
          <span>${preset.name}</span>
        </button>
        ${deletable ? html`
          <button class="brush-dropdown-delete" title="Delete brush" aria-label=${`Delete brush ${preset.name}`}
            @click=${() => { void this.ctx.deleteUserPreset(preset.id); }}>&times;</button>
        ` : nothing}
      </div>
    `;
  }

  /** Arrow keys, Home and End move between the brush settings tabs, as a tablist's keyboard pattern expects. */
  private _onBrushTabKey(e: KeyboardEvent, ids: BrushPage[]) {
    const at = ids.indexOf(this._brushPage);
    const step = ({ ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 } as Record<string, number>)[e.key];
    let next: number;
    if (step !== undefined) next = (Math.max(0, at) + step + ids.length) % ids.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = ids.length - 1;
    else return;
    e.preventDefault();
    this._brushPage = ids[next];
    void this.updateComplete.then(() =>
      this.shadowRoot?.querySelector<HTMLElement>(`#brush-tab-${ids[next]}`)?.focus());
  }

  /**
   * Secondary brush controls, one page at a time behind a list of tabs. On
   * desktop they live in the "Brush settings" panel so the bar stays one
   * row; the mobile sheet shows them inline, with the tabs in a strip.
   */
  private _renderBrushDetails() {
    const { brush, activeTool, childMode } = this.ctx.state;
    const tipCapabilities = getTipCapabilities(brush.tip.shape);
    const tipDefaults = getDefaultTipDescriptor(brush.tip.shape);
    const speedControl = (label: string, key: keyof BrushDynamics, hint: string) => {
      const value = Math.round(brush.dynamics[key] * 100);
      return html`
        <div class="section">
          <label title=${hint}>${label}</label>
          <input type="range" min="-100" max="100" aria-label=${label} .value=${String(value)}
            @input=${(e: Event) => this.ctx.setBrushDynamics({ [key]: Number((e.target as HTMLInputElement).value) / 100 })} />
          <span class="size-value">${value > 0 ? '+' : ''}${value}%</span>
        </div>
      `;
    };
    const fadeControl = (label: string, key: 'taperStart' | 'sizeLength', max: number, hint: string) => {
      const value = Math.round(brush.fade[key]);
      return html`
        <div class="section">
          <label title=${hint}>${label}</label>
          <input type="range" min="0" max=${max} step="5" aria-label=${label} .value=${String(Math.min(max, value))}
            @input=${(e: Event) => this.ctx.setBrushFade({ [key]: Number((e.target as HTMLInputElement).value) })} />
          <span class="size-value">${value > 0 ? `${value}${key === 'sizeLength' && brush.fade.sizeUnit === 'dabs' ? ' dabs' : 'px'}` : 'Off'}</span>
        </div>
      `;
    };
    const jitterControl = (label: string, key: keyof BrushJitter, hint: string) => {
      const value = Math.round(brush.jitter[key] * 100);
      return html`
        <div class="section">
          <label title=${hint}>${label}</label>
          <input type="range" min="0" max="100" aria-label=${`${label} jitter`} .value=${String(value)}
            @input=${(e: Event) => this.ctx.setBrushJitter({ [key]: Number((e.target as HTMLInputElement).value) / 100 })} />
          <span class="size-value">${value}%</span>
        </div>
      `;
    };
    const scatterSlider = (label: string, key: 'amount' | 'count' | 'countJitter', hint: string, min: number, max: number, show: number, toValue: (v: number) => number) => html`
      <div class="section">
        <label title=${hint}>${label}</label>
        <input type="range" min=${min} max=${max} aria-label=${`${label} scatter`} .value=${String(show)}
          @input=${(e: Event) => this.ctx.setBrushScatter({ [key]: toValue(Number((e.target as HTMLInputElement).value)) })} />
        <span class="size-value">${key === 'count' ? show : `${show}%`}</span>
      </div>
    `;
    const colorSlider = (label: string, key: 'hue' | 'saturation' | 'brightness' | 'purity' | 'fgBg', hint: string, min = 0) => html`
      <div class="section">
        <label title=${hint}>${label}</label>
        <input type="range" min=${min} max="100" aria-label=${`${label} colour`} .value=${String(Math.round(brush.color[key] * 100))}
          @input=${(e: Event) => this.ctx.setBrushColorDynamics({ [key]: Number((e.target as HTMLInputElement).value) / 100 })} />
        <span class="size-value">${Math.round(brush.color[key] * 100)}%</span>
      </div>
    `;
    const colorSwitch = (label: string, key: 'fgBgPressure' | 'perTip', hint: string) => html`
      <div class="section">
        <label class="checkbox-label" title=${hint}>
          <input type="checkbox" aria-label=${`${label} colour`} .checked=${brush.color[key]}
            @change=${(e: Event) => this.ctx.setBrushColorDynamics({ [key]: (e.target as HTMLInputElement).checked })} />
          ${label}
        </label>
      </div>
    `;
    const textureSlider = (label: string, key: 'scale' | 'depth', hint: string, min: number, max: number) => html`
      <div class="section">
        <label title=${hint}>${label}</label>
        <input type="range" min=${min} max=${max} aria-label=${`${label} texture`} .value=${String(Math.round(brush.texture[key] * 100))}
          @input=${(e: Event) => this.ctx.setBrushTexture({ [key]: Number((e.target as HTMLInputElement).value) / 100 })} />
        <span class="size-value">${Math.round(brush.texture[key] * 100)}%</span>
      </div>
    `;
    const textureSwitch = (label: string, key: 'invert' | 'depthPressure' | 'perTip', hint: string) => html`
      <div class="section">
        <label class="checkbox-label" title=${hint}>
          <input type="checkbox" aria-label=${`${label} texture`} .checked=${brush.texture[key]}
            @change=${(e: Event) => this.ctx.setBrushTexture({ [key]: (e.target as HTMLInputElement).checked } as Partial<BrushTexture>)} />
          ${label}
        </label>
      </div>
    `;
    const pages: Record<BrushPage, () => unknown> = {
      stroke: () => html`
      ${activeTool !== 'eraser' ? html`
      <div class="section">
        <label title="How the stroke combines with the layer. Behind paints only under what is already there; Clear erases. On a layer with its transparency locked, Behind and Clear do nothing.">Mode</label>
        <select class="list-select" aria-label="Brush mode" .value=${brush.blendMode}
          @change=${(e: Event) => this.ctx.setBrush({ blendMode: (e.target as HTMLSelectElement).value as BrushBlendMode })}>
          ${(Object.keys(BRUSH_BLEND_MODE_LABELS) as BrushBlendMode[]).map(m => html`<option value=${m} ?selected=${brush.blendMode === m}>${BRUSH_BLEND_MODE_LABELS[m]}</option>`)}
        </select>
      </div>
      ` : nothing}
      <div class="section">
        <label>Flow</label>
        <input type="range" aria-label="Brush flow" min="1" max="100" .value=${String(Math.round(brush.flow * 100))}
          @input=${(e: Event) => this.ctx.setBrush({ flow: Number((e.target as HTMLInputElement).value) / 100 })} />
        <span class="size-value">${Math.round(brush.flow * 100)}%</span>
      </div>
      <div class="section">
        <label class="checkbox-label" title="Keep laying dabs while the pen is held still or moves slowly, so paint builds up toward the opacity. Needs a flow under 100%.">
          <input type="checkbox" aria-label="Airbrush" .checked=${brush.airbrush}
            @change=${(e: Event) => this.ctx.setBrush({ airbrush: (e.target as HTMLInputElement).checked })} />
          Airbrush
        </label>
      </div>
      ${brush.airbrush ? html`
      <div class="section">
        <label title="How many dabs a held airbrush lays per second.">Rate</label>
        <input type="range" aria-label="Airbrush rate" min=${MIN_AIRBRUSH_RATE} max=${MAX_AIRBRUSH_RATE} .value=${String(Math.round(brush.airbrushRate))}
          @input=${(e: Event) => this.ctx.setBrush({ airbrushRate: normalizeAirbrushRate(Number((e.target as HTMLInputElement).value)) })} />
        <span class="size-value">${Math.round(brush.airbrushRate)}/s</span>
      </div>
      ` : nothing}
      ${this._renderStabilizer()}
      ${childMode ? nothing : html`
      <div class="section">
        <label class="checkbox-label" title="Hold still at the end of a stroke, and a line, circle, rectangle or the like becomes a clean one. For this browser, whatever the brush.">
          <input type="checkbox" .checked=${this.ctx.gestures.snap}
            @change=${(e: Event) => this.ctx.setGestures({ snap: (e.target as HTMLInputElement).checked })} />
          Hold to snap to a shape${brush.airbrush ? ' (not with airbrushes)' : nothing}
        </label>
      </div>
      `}
      `,
      tip: () => html`
      <div class="section">
        <label>Tip</label>
        <div class="pill-row">
          ${(['round', 'flat', 'chisel', 'calligraphy', 'fan', 'splatter'] as TipShape[]).map(shape => html`
            <button
              class="pill-btn ${brush.tip.shape === shape ? 'active' : ''}"
              @click=${() => {
                if (brush.tip.shape !== shape) {
                  this.ctx.setBrushTip(getDefaultTipDescriptor(shape));
                }
              }}
            >${shape.charAt(0).toUpperCase() + shape.slice(1)}</button>
          `)}
        </div>
      </div>
      ${this._renderTipLibrary()}
      ${tipCapabilities.hardness ? html`<div class="section">
        <label>Hardness</label>
        <input type="range" aria-label="Brush hardness" min="0" max="100" .value=${String(Math.round(brush.hardness * 100))}
          @input=${(e: Event) => this.ctx.setBrush({ hardness: Number((e.target as HTMLInputElement).value) / 100 })} />
        <span class="size-value">${Math.round(brush.hardness * 100)}%</span>
      </div>` : nothing}
      <div class="section">
        <label>Spacing</label>
        <input type="range" min="5" max="100" aria-label="Spacing" .value=${String(Math.round(brush.spacing * 100))}
          @input=${(e: Event) => this.ctx.setBrush({ spacing: Number((e.target as HTMLInputElement).value) / 100 })} />
        <span class="size-value">${Math.round(brush.spacing * 100)}%</span>
      </div>
      ${tipCapabilities.aspect ? html`
      <div class="section">
        <label>Aspect</label>
        <input type="range" min="1" max="6" step="0.5" .value=${String(brush.tip.aspect)}
          @input=${(e: Event) => this.ctx.setBrushTip({ aspect: Number((e.target as HTMLInputElement).value) })} />
        <span class="size-value">${brush.tip.aspect}</span>
      </div>
      ` : nothing}
      ${tipCapabilities.rotation ? html`
      <div class="section">
        <label>${brush.tip.orientation === 'fixed' ? 'Angle' : 'Offset'}</label>
        <input type="range" min="0" max="360" .value=${String(brush.tip.angle)}
          @input=${(e: Event) => this.ctx.setBrushTip({ angle: Number((e.target as HTMLInputElement).value) })} />
        <span class="size-value">${brush.tip.angle}&deg;</span>
      </div>
      <div class="section">
        <label>Orient</label>
        <select class="list-select" aria-label="Tip orientation" .value=${brush.tip.orientation}
          @change=${(e: Event) => this.ctx.setBrushTip({ orientation: (e.target as HTMLSelectElement).value as OrientationMode })}>
          <option value="fixed">Fixed</option>
          <option value="direction">Direction</option>
          <option value="tilt">Pen tilt</option>
          <option value="twist">Pen rotation</option>
        </select>
      </div>
      ` : nothing}
      ${tipCapabilities.bristles ? html`
        <div class="section">
          <label>Bristles</label>
          <input type="range" min="1" max="20" .value=${String(brush.tip.bristles ?? tipDefaults.bristles)}
            @input=${(e: Event) => this.ctx.setBrushTip({ bristles: Number((e.target as HTMLInputElement).value) })} />
          <span class="size-value">${brush.tip.bristles ?? tipDefaults.bristles}</span>
        </div>
        <div class="section">
          <label>Spread</label>
          <input type="range" min="0" max="200" .value=${String(Math.round((brush.tip.spread ?? tipDefaults.spread!) * (brush.tip.shape === 'fan' ? 1 : 100)))}
            @input=${(e: Event) => {
              const v = Number((e.target as HTMLInputElement).value);
              this.ctx.setBrushTip({ spread: brush.tip.shape === 'fan' ? v : v / 100 });
            }} />
          <span class="size-value">${brush.tip.shape === 'fan'
            ? (brush.tip.spread ?? tipDefaults.spread)
            : Math.round((brush.tip.spread ?? tipDefaults.spread!) * 100) + '%'}</span>
        </div>
      ` : nothing}
      `,
      stylus: () => html`
      <div class="section">
        <label class="checkbox-label" title="Affects pressure-sensitive pen or stylus input; mouse input uses full pressure.">
          <input type="checkbox" .checked=${brush.pressureSize}
            @change=${(e: Event) => this.ctx.setBrush({ pressureSize: (e.target as HTMLInputElement).checked })} />
          Stylus Size
        </label>
      </div>
      <div class="section">
        <label class="checkbox-label" title="Affects pressure-sensitive pen or stylus input; mouse input uses full pressure.">
          <input type="checkbox" .checked=${brush.pressureOpacity}
            @change=${(e: Event) => this.ctx.setBrush({ pressureOpacity: (e.target as HTMLInputElement).checked })} />
          Stylus Opacity
        </label>
      </div>
      <div class="section">
        <label title="Stretches dabs along the way a tilting pen or stylus leans; upright, mouse and touch input are unaffected.">Stylus Tilt</label>
        <input type="range" min="0" max="100" aria-label="Stylus tilt" .value=${String(Math.round(brush.dynamics.tilt * 100))}
          @input=${(e: Event) => this.ctx.setBrushDynamics({ tilt: Number((e.target as HTMLInputElement).value) / 100 })} />
        <span class="size-value">${Math.round(brush.dynamics.tilt * 100)}%</span>
      </div>
      ${(brush.pressureSize || brush.pressureOpacity) ? html`
      <div class="section">
        <label title="Maps pressure-sensitive pen or stylus input; mouse input uses full pressure.">Stylus Curve</label>
        <select class="list-select" aria-label="Stylus curve" .value=${brush.pressureCurve}
          @change=${(e: Event) => this.ctx.setBrush({ pressureCurve: (e.target as HTMLSelectElement).value as PressureCurveName })}>
          <option value="linear">Linear</option>
          <option value="light">Light</option>
          <option value="heavy">Heavy</option>
        </select>
      </div>
      ` : nothing}
      `,
      shape: () => html`
      ${brush.pressureSize || brush.fade.sizeLength > 0 || brush.fade.taperStart > 0 ? html`
      <div class="section">
        <label title="How thick the lightest touch draws, as a share of the size; also the smallest size the taper and size fade reach.">Minimum Size</label>
        <input type="range" min="0" max="100" aria-label="Minimum size" .value=${String(Math.round(brush.dynamics.minSize * 100))}
          @input=${(e: Event) => this.ctx.setBrushDynamics({ minSize: Number((e.target as HTMLInputElement).value) / 100 })} />
        <span class="size-value">${Math.round(brush.dynamics.minSize * 100)}%</span>
      </div>
      ` : nothing}
      ${speedControl('Size by speed', 'sizeVelocity', 'Positive: dabs grow the faster you draw. Negative: they shrink.')}
      ${speedControl('Flow by speed', 'flowVelocity', 'Positive: ink flows more the faster you draw. Negative: less.')}
      ${fadeControl('Taper start', 'taperStart', 500, 'The dab grows from its smallest size to full over this distance at the start of each stroke, to a point. The smallest size is set by Minimum Size.')}
      ${fadeControl('Size fade', 'sizeLength', 2000, 'The dab shrinks along the stroke, reaching its smallest size at this distance. Flow fades with Depletion under Ink.')}
      ${jitterControl('Size', 'size', 'How much smaller than the brush size each dab can randomly be.')}
      ${jitterControl('Angle', 'angle', 'How far each dab can randomly turn, as a share of a full turn.')}
      ${jitterControl('Roundness', 'roundness', 'How much each dab can randomly be squashed across its axis.')}
      ${jitterControl('Flow', 'flow', 'How much fainter than the brush flow each dab can randomly be. The stroke opacity still caps the result.')}
      `,
      scatter: () => html`
      ${scatterSlider('Scatter', 'amount', 'How far dabs can land from the stroke, to either side, as a share of the brush size.', 0, MAX_SCATTER * 100, Math.round(brush.scatter.amount * 100), v => v / 100)}
      <div class="section">
        <label class="checkbox-label" title="Scatter along the stroke as well as across it.">
          <input type="checkbox" aria-label="Both axes" .checked=${brush.scatter.bothAxes}
            @change=${(e: Event) => this.ctx.setBrushScatter({ bothAxes: (e.target as HTMLInputElement).checked })} />
          Both axes
        </label>
      </div>
      ${scatterSlider('Count', 'count', 'How many dabs are laid at each step of the stroke.', 1, MAX_SCATTER_COUNT, brush.scatter.count, v => v)}
      ${scatterSlider('Count jitter', 'countJitter', 'How many dabs a step can randomly lose, as a share of the count.', 0, 100, Math.round(brush.scatter.countJitter * 100), v => v / 100)}
      `,
      color: () => html`
      ${colorSlider('Hue', 'hue', 'How far each dab\'s hue can randomly turn, up to half a turn either way. Needs a colour that is not grey.')}
      ${colorSlider('Saturation', 'saturation', 'How much more or less colourful each dab can randomly be.')}
      ${colorSlider('Brightness', 'brightness', 'How much lighter or darker each dab can randomly be.')}
      ${colorSlider('Purity', 'purity', 'Makes the whole stroke less colourful (toward grey at -100%) or more.', -100)}
      ${editedMask(this.ctx.state) ? nothing : html`
        ${colorSlider('FG/BG', 'fgBg', 'How far each dab can randomly move from the stroke colour toward the fill colour.')}
        <div class="section">
          <label title="The colour FG/BG moves each dab toward; it is also the fill colour of shapes.">Fill colour</label>
          ${this._renderFillButton(() => this.openColour('fill', { back: 'editor', toRing: true }))}
        </div>
        ${colorSwitch('Pressure', 'fgBgPressure', 'Let pen pressure set the mix instead of chance: light pressure goes toward the fill colour. A mouse always presses fully.')}
      `}
      ${colorSwitch('Per tip', 'perTip', 'Vary the colour at every dab. Off picks one variation for the whole stroke.')}
      `,
      texture: () => html`
      <div class="section">
        <label title="The paper grain that holes the paint. It stays fixed on the canvas, so a second pass over a spot shows the same grain.">Pattern</label>
        <select class="list-select" aria-label="Texture pattern" .value=${brush.texture.pattern}
          @change=${(e: Event) => this.ctx.setBrushTexture({ pattern: (e.target as HTMLSelectElement).value })}>
          <option value="none" ?selected=${brush.texture.pattern === 'none'}>None</option>
          ${texturePatternList().map(p => html`<option value=${p.id} ?selected=${brush.texture.pattern === p.id}>${p.label}</option>`)}
        </select>
      </div>
      ${textureSlider('Scale', 'scale', 'How large the grain is.', 10, 400)}
      ${textureSlider('Depth', 'depth', 'How strongly the grain holes the paint.', 0, 100)}
      <div class="section">
        <label title="Multiply thins the paint by the grain. Subtract takes the grain off the paint, so thin strokes break up first. Height only lets paint into the pits once the stroke is heavy.">Mode</label>
        <select class="list-select" aria-label="Texture mode" .value=${brush.texture.mode}
          @change=${(e: Event) => this.ctx.setBrushTexture({ mode: (e.target as HTMLSelectElement).value as TextureMode })}>
          ${(Object.keys(TEXTURE_MODE_LABELS) as TextureMode[]).map(m => html`<option value=${m} ?selected=${brush.texture.mode === m}>${TEXTURE_MODE_LABELS[m]}</option>`)}
        </select>
      </div>
      ${textureSwitch('Invert', 'invert', 'Swap the grain\'s peaks and pits.')}
      ${textureSwitch('Per tip', 'perTip', 'Grain every dab on its own. Off grains the stroke as a whole, so overlapping dabs do not fill the pits in.')}
      ${brush.texture.perTip ? textureSwitch('Depth by pressure', 'depthPressure', 'Let pen pressure scale the depth of each dab: light pressure shows less grain. A mouse always presses fully.') : nothing}
      `,
      ink: () => html`
      <div class="section">
        <label title="Fades the flow along the stroke (Photoshop's flow fade); at 100% it reaches nothing at the length below.">Depletion</label>
        <input type="range" min="0" max="100" .value=${String(Math.round(brush.ink.depletion * 100))}
          @input=${(e: Event) => this.ctx.setBrushInk({ depletion: Number((e.target as HTMLInputElement).value) / 100 })} />
        <span class="size-value">${Math.round(brush.ink.depletion * 100)}%</span>
      </div>
      ${brush.ink.depletion > 0 ? html`
        <div class="section">
          <label>Depl. Len</label>
          <input type="range" min="100" max="2000" .value=${String(brush.ink.depletionLength)}
            @input=${(e: Event) => this.ctx.setBrushInk({ depletionLength: Number((e.target as HTMLInputElement).value) })} />
          <span class="size-value">${brush.ink.depletionLength}px</span>
        </div>
      ` : nothing}
      ${(brush.flow < 1 || brush.pressureOpacity || brush.dynamics.flowVelocity !== 0) ? html`
      <div class="section">
        <label>Buildup</label>
        <input type="range" min="0" max="100" .value=${String(Math.round(brush.ink.buildup * 100))}
          @input=${(e: Event) => this.ctx.setBrushInk({ buildup: Number((e.target as HTMLInputElement).value) / 100 })} />
        <span class="size-value">${Math.round(brush.ink.buildup * 100)}%</span>
      </div>
      ` : nothing}
      ${activeTool !== 'eraser' ? html`
      <div class="section">
        <label>Wetness</label>
        <input type="range" min="0" max="100" .value=${String(Math.round(brush.ink.wetness * 100))}
          @input=${(e: Event) => this.ctx.setBrushInk({ wetness: Number((e.target as HTMLInputElement).value) / 100 })} />
        <span class="size-value">${Math.round(brush.ink.wetness * 100)}%</span>
      </div>
      ` : nothing}
      `,
    };
    const shown = BRUSH_PAGES.filter(p => p.id !== 'color' || activeTool !== 'eraser');
    const page = shown.some(p => p.id === this._brushPage) ? this._brushPage : 'stroke';
    return html`
      <div class="brush-settings">
        <div class="brush-pages" role="tablist" aria-label="Brush settings pages" aria-orientation=${this.ctx.isMobile ? 'horizontal' : 'vertical'}>
          ${shown.map(p => html`
            <button class="brush-page-btn ${p.id === page ? 'active' : ''}" role="tab" id=${`brush-tab-${p.id}`}
              aria-selected=${p.id === page ? 'true' : 'false'} aria-controls="brush-page"
              tabindex=${p.id === page ? '0' : '-1'}
              @click=${() => { this._brushPage = p.id; }}
              @keydown=${(e: KeyboardEvent) => this._onBrushTabKey(e, shown.map(t => t.id))}
            >${p.label}${brushPageInUse(p.id, brush) ? html`<span class="page-dot" title="In use"></span>` : nothing}</button>
          `)}
        </div>
        <div class="brush-page" id="brush-page" role="tabpanel" aria-labelledby=${`brush-tab-${page}`}>
          ${pages[page]()}
        </div>
      </div>
    `;
  }

  /** One for all tools that follow the pointer. */
  private _renderStabilizer() {
    const percent = Math.round(this.ctx.state.stabilizer);
    return html`
      <div class="section">
        <label title="Steadies the line: it trails the pointer, more so the higher this is.">Stabilizer</label>
        <input type="range" min="0" max="100" aria-label="Stabilizer" .value=${String(percent)}
          @input=${(e: Event) => this.ctx.setStabilizer(Number((e.target as HTMLInputElement).value))} />
        <span class="size-value">${percent}%</span>
      </div>`;
  }

  /** What a press does. */
  private _renderLiquifyWays() {
    const { way } = this.ctx.state.liquify;
    return html`
      <div class="select-group liquify-ways" role="group" aria-label="What a press does">
        ${LIQUIFY_WAYS.map(one => {
          const { label, title } = LIQUIFY_WAY_LABELS[one];
          return html`
            <button class="select-btn ${one === way ? 'active' : ''}" data-way=${one} title=${`${label}: ${title.charAt(0).toLowerCase()}${title.slice(1)}`}
              aria-label=${label} aria-pressed=${one === way ? 'true' : 'false'} @click=${() => this.ctx.setLiquify({ way: one })}
            >${liquifyWayIcons[one]}<span>${label}</span></button>`;
        })}
      </div>
      <div class="separator"></div>`;
  }

  /** How strongly, and the like, a tool works on what is there. */
  private _renderPercent(name: string, label: string, percent: number, min: number, title: string, set: (percent: number) => void) {
    return html`
      <div class="section">
        <label title=${title}>${label}</label>
        <input type="range" min=${min} max="100" aria-label=${name} .value=${String(percent)}
          @input=${(e: Event) => set(Number((e.target as HTMLInputElement).value))} />
        <span class="size-value">${percent}%</span>
      </div>`;
  }

  /** What of the Smudge tool isn't in the bar. */
  private _renderSmudgeDetails() {
    const { smudge } = this.ctx.state, onMask = editedMask(this.ctx.state) !== null;
    const option = (label: string, key: 'brushTip' | 'finger' | 'allLayers', title: string, note = '') => html`
      <div class="section">
        <label class="checkbox-label" title=${title}>
          <input type="checkbox" .checked=${smudge[key]} @change=${(e: Event) => this.ctx.setSmudge({ [key]: (e.target as HTMLInputElement).checked })} />
          ${label}${note}
        </label>
      </div>`;
    return html`
      ${this._renderPercent('Smudge softness', 'Softness', smudge.softness, 0, 'How gently it fades out towards its edge', softness => this.ctx.setSmudge({ softness }))}
      ${option('Tip of the brush', 'brushTip', 'Smudge with the shape of the chosen brush\u2019s tip in place of a round one')}
      ${option('Finger painting', 'finger', onMask ? 'Begin with the mask\u2019s paint on your finger' : 'Begin with the stroke colour on your finger')}
      ${option('All layers', 'allLayers', 'Pick up all that shows, and put it on this layer: to smudge on an empty layer above the drawing', onMask ? ' (not on a mask)' : '')}
      ${this._renderStabilizer()}`;
  }

  /** What there isn't room for in the bar: in a panel behind a button, or on a phone straight in the sheet. */
  private _renderDetails(panel: 'brush' | 'smudge', title: string, details: () => unknown) {
    if (this.ctx.isMobile) return details();
    const isOpen = this._openPanel === panel;
    return html`
      <div class="section panel-wrap" data-panel=${panel} @focusout=${this._onPanelFocusOut}>
        <button
          class="panel-trigger ${isOpen ? 'open' : ''}"
          title=${title}
          aria-label=${title}
          aria-haspopup="dialog"
          aria-controls=${`${panel}-panel`}
          aria-expanded=${isOpen ? 'true' : 'false'}
          @click=${() => this._togglePanel(panel)}
        >
          ${slidersIcon}
          <span class="brush-trigger-label">${title}</span>
          <span class="chevron">&#9660;</span>
        </button>
        ${isOpen ? html`
          <div id=${`${panel}-panel`} class="settings-panel brush-panel ${panel}-panel" role="dialog" tabindex="-1" aria-label=${title}>${details()}</div>
        ` : nothing}
      </div>`;
  }

  /** The bar's button for the stamp in use, with a panel to choose another; straight to a file where there is none yet. */
  private _renderStampButton() {
    const { activeStampId, stampImage } = this.ctx.state, picture = activeStampId && this._thumbUrls.get(activeStampId);
    const isOpen = this._openPanel === 'stamp', choose = !isOpen && !this._recentStamps.length && !this._stampMessage;
    return html`
      <div class="section panel-wrap" data-panel="stamp" @focusout=${this._onPanelFocusOut}>
        <button class="panel-trigger stamp-trigger ${isOpen ? 'open' : ''}" title=${choose ? 'Choose an image to stamp with' : 'Choose a stamp'}
          aria-label=${choose ? 'Choose image' : stampImage ? 'Stamp in use, choose another' : 'Choose a stamp'}
          aria-haspopup=${choose ? nothing : 'dialog'} aria-controls=${choose ? nothing : 'stamp-panel'} aria-expanded=${choose ? nothing : String(isOpen)}
          ?disabled=${this._stampBusy && !isOpen} @click=${choose ? this._uploadStamp : () => this._togglePanel('stamp')}>
          <span class="stamp-chip">${picture && stampImage ? html`<img src=${picture} alt="" />` : uploadIcon}</span>
          ${choose ? 'Choose image\u2026' : html`${stampImage ? nothing : 'Choose a stamp'}<span class="chevron">&#9660;</span>`}
        </button>
        ${isOpen ? html`
          <div id="stamp-panel" class="settings-panel stamp-panel" role="dialog" tabindex="-1" aria-label="Stamps">${this._renderStamps()}</div>` : nothing}
      </div>
      <div class="separator"></div>`;
  }

  /** The recent ones, a button for others, and what became of the last. */
  private _renderStamps() {
    const { activeStampId } = this.ctx.state;
    return html`
      ${this._recentStamps.length ? html`
        <div class="stamps" role="group" aria-label="Recent stamps">
          ${this._recentStamps.map((s, index) => html`
            <div class="stamp-thumb-wrap">
              <button class="stamp-thumb ${activeStampId === s.id ? 'active' : ''}"
                aria-label=${`Select recent stamp ${index + 1}`} aria-pressed=${activeStampId === s.id ? 'true' : 'false'} title=${`Select recent stamp ${index + 1}`}
                ?disabled=${this._stampBusy} @click=${() => this._selectStamp(s)}
              ><img src=${this._thumbUrls.get(s.id) ?? ''} alt="" loading="lazy" decoding="async" /></button>
              <button class="stamp-delete" aria-label=${`Delete recent stamp ${index + 1}`} title=${`Delete recent stamp ${index + 1}`}
                ?disabled=${this._stampBusy} @click=${(e: Event) => this._deleteStamp(s, e)}>&times;</button>
            </div>`)}
        </div>` : nothing}
      <button class="panel-trigger choose-image" title="Choose one or more images to stamp with" ?disabled=${this._stampBusy} @click=${this._uploadStamp}
      >${uploadIcon}<span>Choose image\u2026</span></button>
      <p class="stamp-message ${this._stampMessageError ? 'error' : ''}" role="status" aria-live="polite">${this._stampMessage}</p>`;
  }

  /** What to do on the drawing, for the tools that have little to set: the last on the bar, where there is room, and in the phone's sheet. */
  private _renderHint() {
    const { isMobile, state, selection } = this.ctx, { activeTool } = state, click = isMobile ? 'Tap' : 'Click';
    let hint = '';
    if (activeTool === 'move') hint = `Drag to move ${selection ? 'what is selected' : state.editMask ? 'the mask' : 'the layer'}`;
    else if (activeTool === 'crop') hint = 'Drag a frame around what is to stay';
    else if (activeTool === 'text') hint = `${click} where the text is to begin`;
    else if (activeTool === 'eyedropper') hint = `${click} a colour in the drawing to take it`;
    else if (activeTool === 'stamp' && state.stampImage) hint = `${click} the drawing to place the stamp`;
    return hint ? html`<div class="select-hint" role="status"><span>${hint}</span></div>` : nothing;
  }

  /** Between the tools that share a button of the rail. (On a phone each has its own in the sheet, and shapes have their picker.) */
  private _renderFamily(tool: ToolType) {
    const family = familyOf(tool);
    if (this.ctx.isMobile || family.length < 2 || isShapeTool(tool)) return nothing;
    return html`
      <div class="section family" role="radiogroup" aria-label="Tool" @keydown=${(e: KeyboardEvent) => this._onFamilyKey(e, family)}>
        ${family.map(one => html`
          <button class="panel-trigger" role="radio" aria-checked=${one === tool ? 'true' : 'false'} tabindex=${one === tool ? 0 : -1}
            title=${`${toolLabels[one]} (${toolShortcuts[one]})`} aria-label=${toolLabels[one]} @click=${() => this.ctx.setTool(one)}
          >${toolIcons[one]}<span>${toolLabels[one]}</span></button>`)}
      </div>
      <div class="separator"></div>`;
  }

  private _onFamilyKey(e: KeyboardEvent, family: readonly ToolType[]) {
    const step = ({ ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 } as Record<string, number>)[e.key];
    if (step === undefined) return;
    e.preventDefault();
    const next = (family.indexOf(this.ctx.state.activeTool) + step + family.length) % family.length;
    this.ctx.setTool(family[next]);
    (e.currentTarget as HTMLElement).querySelectorAll('button')[next].focus();
  }

  private _renderProjectCommand(command: ProjectCommandInfo) {
    const state = stateOf(command, this.ctx);
    return html`
      <button class="project-command" aria-disabled=${this.ctx.betweenProjects} aria-label=${state ? `${command.label}, ${state.toLowerCase()}` : nothing}
        @click=${() => this._onProjectCommand(command.id)}>
        ${command.icon}<span>${command.label}</span>${command.key ? html`<kbd>${shortcutOf(command)}</kbd>` : ''}${state ? html`<small>${state}</small>` : ''}
      </button>
    `;
  }

  /** How much of the project's name goes, in narrower windows, for a tool whose settings need the room. */
  private get _roomForName(): 'tight' | 'close' | '' {
    const { state } = this.ctx, { activeTool } = state, onMask = editedMask(state) !== null;
    return activeTool === 'select' || (onMask && isShapeTool(activeTool)) ? 'tight' : activeTool === 'liquify' || (onMask && activeTool === 'gradient') ? 'close' : '';
  }

  /** The first of the bar with every tool: the project's menu, but not embedded, and the image's. */
  private _renderDocumentMenus() {
    const name = this.ctx.currentProject?.name ?? 'Untitled';
    return html`
      ${this.ctx.embedded ? nothing : html`
        <div class="section project-section ${this._roomForName}">
          <div class="project-dropdown-wrap">
            <button class="project-name-btn" aria-label=${`Project ${name}`} aria-expanded=${this._projectDropdownOpen} title=${name}
              @click=${this._toggleProjectDropdown} @keydown=${this._onProjectButtonKeydown}>
              ${projectsIcon}
              <span class="project-name">${name}</span>
              <span class="dropdown-arrow">&#9662;</span>
            </button>
            ${this._projectDropdownOpen ? html`
              <div class="project-dropdown" @keydown=${this._onProjectKeydown}>
                <div class="project-items">
                  ${repeat(this.ctx.projectList, p => p.id, p => html`
                    <div class="project-item ${p.id === this.ctx.currentProject?.id ? 'active' : ''}">
                      ${this._renamingProjectId === p.id ? html`
                        <input
                          class="project-rename-input"
                          aria-label="Project name"
                          maxlength=${MAX_NAME_LENGTH}
                          .value=${p.name}
                          @keydown=${(e: KeyboardEvent) => this._onRenameKeydown(e, p.id)}
                          @blur=${(e: FocusEvent) => this._commitRename(e, p.id)}
                        />
                      ` : html`
                        <button class="project-item-name" title=${p.name} aria-current=${p.id === this.ctx.currentProject?.id} @click=${() => this._onSelectProject(p.id)}>${p.name}</button>
                        <button
                          class="project-item-action"
                          title="Save a copy to a file"
                          aria-label=${`Save a copy of ${p.name} to a file`}
                          aria-disabled=${this.ctx.betweenProjects}
                          @click=${() => this._onProjectCommand('save-copy', p.id)}
                        >${copyIcon(16)}</button>
                        <button
                          class="project-item-action"
                          title="Rename project"
                          aria-label=${`Rename ${p.name}`}
                          @click=${(e: Event) => this._startRename(e, p.id)}
                        >${renameIcon}</button>
                        <button
                          class="project-item-action delete"
                          title="Delete project"
                          aria-label=${`Delete ${p.name}`}
                          @click=${(e: Event) => this._onDeleteProject(e, p.id)}
                        >${trashIcon}</button>
                      `}
                    </div>
                  `)}
                </div>
                <div class="project-dropdown-divider"></div>
                ${projectCommands(this.ctx).map(command => this._renderProjectCommand(command))}
              </div>
            ` : ''}
          </div>
        </div>
      `}
      <image-menu class="document-size"></image-menu>
      <div class="separator"></div>
    `;
  }

  override render() {
    if (!this._ctx.value) return html``;

    const state = this.ctx.state;
    const { useFill, activeTool, stampSize, brush, smudge, liquify } = state;
    const userPresets = this.ctx.userPresets ?? [];
    const knownPreset = BRUSH_PRESETS.find(p => p.id === state.activePreset)
      ?? userPresets.find(p => p.id === state.activePreset);
    const activePreset = knownPreset ?? BRUSH_PRESETS[0];
    // A custom preset deleted (here or in another tab) leaves its settings in use, as a brush of no preset.
    const presetModified = state.isPresetModified || (!knownPreset && state.activePreset !== 'round');
    if (this._brushDropdownOpen) this.ctx.loadUserTips?.(['', ...this._openGroups]);

    if (this._page) return this._renderPage();

    // Select tool: a float's values, or what to select with
    if (activeTool === 'select') {
      const menus = this.ctx.isMobile ? nothing : this._renderDocumentMenus();
      if (this._ctx.value.transformActive) {
        return html`${menus}${this._renderTransformSettings()}`;
      }
      return html`
        ${menus}
        ${renderSelectionControls(this.ctx)}
        ${this._renderSelection()}
        ${this.ctx.isMobile ? nothing : renderSelectionHint(this.ctx)}
      `;
    }
    const isMobile = this.ctx.isMobile, onMask = editedMask(state) !== null;
    // It paints nothing: in place of colour and size, how the page lies in the view.
    if (activeTool === 'hand') {
      return html`${isMobile ? nothing : this._renderDocumentMenus()}<view-controls place=${isMobile ? 'sheet' : 'bar'}></view-controls>`;
    }
    const size = toolSize(state), [min, max, sizeLabel] = activeTool === 'stamp' ? [MIN_STAMP_SIZE, MAX_STAMP_SIZE, 'Stamp size']
      : activeTool === 'smudge' ? [MIN_SMUDGE_SIZE, MAX_SMUDGE_SIZE, 'Smudge size']
      : activeTool === 'liquify' ? [MIN_LIQUIFY_SIZE, MAX_LIQUIFY_SIZE, 'Liquify size'] : [MIN_BRUSH_SIZE, MAX_BRUSH_SIZE, 'Brush size'];

    return html`
      ${!isMobile ? html`
        ${this._renderDocumentMenus()}
      ` : ''}

      ${this._renderFamily(activeTool)}

      ${isShapeTool(activeTool) ? html`
        <div class="section">
          <label class="shape-label">Shape</label>
          <div class="shape-picker" role="group" aria-label="Shape">
            ${SHAPE_TOOLS.map(shape => html`
              <button
                class="shape-option ${activeTool === shape ? 'active' : ''}"
                data-shape=${shape}
                title=${`${toolLabels[shape]} (${toolShortcuts[shape]})`}
                aria-label=${`Select ${toolLabels[shape]} shape`}
                aria-pressed=${activeTool === shape ? 'true' : 'false'}
                @click=${() => this.ctx.setTool(shape)}
              >${toolIcons[shape]}</button>
            `)}
          </div>
        </div>
        <div class="separator"></div>
      ` : nothing}

      ${activeTool === 'liquify' ? this._renderLiquifyWays() : activeTool === 'gradient' ? this._renderGradientKinds()
        : activeTool !== 'stamp' ? nothing : isMobile ? this._renderStamps() : this._renderStampButton()}

      ${takesPaint(state) ? html`
      ${onMask ? this._renderMaskPaint() : this._renderColour()}

      <div class="separator"></div>
      ` : nothing}

      ${activeTool === 'fill' ? html`
      <div class="section">
        <label title="How different a colour may be and still be filled">Tolerance</label>
        <input
          type="range"
          min="0"
          max="255"
          aria-label="Fill tolerance"
          title="How different a colour may be and still be filled"
          .value=${String(state.fillTolerance)}
          @input=${this._onFillTolerance}
        />
        <span class="size-value">${state.fillTolerance}</span>
      </div>
      ` : activeTool === 'gradient' ? this._renderGradient() : hasSize(activeTool) ? html`
      <div class="section">
        <label>${activeTool === 'stamp' ? 'Stamp size' : 'Size'}</label>
        <input
          type="range"
          min=${min}
          max=${max}
          aria-label=${sizeLabel}
          .value=${String(size)}
          @input=${this._onSize}
        />
        ${activeTool === 'stamp'
          ? html`
              <input
                class="stamp-size-input"
                type="number"
                min=${MIN_STAMP_SIZE}
                max=${MAX_STAMP_SIZE}
                step="1"
                aria-label="Stamp size in pixels"
                title="Stamp size in pixels"
                .value=${String(stampSize)}
                @change=${this._onSize}
                @keydown=${leaveByEnter}
              />
            `
          : html`<span class="size-value">${size}</span>`}
      </div>
      ` : nothing}

      ${(activeTool === 'pencil' || activeTool === 'eraser') ? html`
        <div class="separator"></div>
        <div class="section">
          <div class="brush-dropdown-wrap">
            <button class="brush-dropdown-btn" @click=${() => this._toggleBrushDropdown()}>
              <img src=${presetModified
                ? this._generateCustomPreview(brush, activeTool === 'eraser')
                : this._generatePreview(activePreset, activeTool === 'eraser')} alt="" />
              <span class="name">${knownPreset || !presetModified ? activePreset.name : 'Custom'}${presetModified ? ' *' : ''}</span>
              <span class="chevron">&#9660;</span>
            </button>
            ${this._brushDropdownOpen ? html`
              <div class="brush-dropdown-panel">
                ${PRESET_CATEGORIES.map(({ id, label }) => html`
                  <div class="brush-dropdown-heading">${label}</div>
                  ${BRUSH_PRESETS.filter(p => p.category === id).map(preset => this._renderPresetRow(preset, false))}
                `)}
                ${this._renderCustomPresets(userPresets)}
              </div>
            ` : nothing}
          </div>
        </div>
        <div class="separator"></div>
        <div class="section">
          <label>Opacity</label>
          <input type="range" aria-label="Brush opacity" min="0" max="100" .value=${String(Math.round(brush.opacity * 100))}
            @input=${(e: Event) => this.ctx.setBrush({ opacity: Number((e.target as HTMLInputElement).value) / 100 })} />
          <span class="size-value">${Math.round(brush.opacity * 100)}%</span>
        </div>
        ${this._renderDetails('brush', 'Brush settings', () => this._renderBrushDetails())}
      ` : nothing}

      ${activeTool === 'smudge' ? html`
        ${this._renderPercent('Smudge strength', 'Strength', smudge.strength, 1, 'How far paint is pulled along: at 100% it never runs out', strength => this.ctx.setSmudge({ strength }))}
        <div class="separator"></div>
        ${this._renderDetails('smudge', 'Smudge settings', () => this._renderSmudgeDetails())}
      ` : nothing}

      ${activeTool === 'liquify' ? this._renderPercent(
        'Liquify strength', 'Strength', liquify.strength, 1, 'How quickly things give way', strength => this.ctx.setLiquify({ strength })) : nothing}

      ${activeTool === 'eyedropper' ? html`
        <div class="section">
          <label class="checkbox-label">
            <input type="checkbox" .checked=${state.eyedropperSampleAll}
              @change=${(e: Event) => this.ctx.setEyedropperSampleAll((e.target as HTMLInputElement).checked)} />
            Sample all layers
          </label>
        </div>
      ` : nothing}

      ${this._showsShapeOptions()
        ? html`
            <div class="separator"></div>
            <div class="section">
              <label class="checkbox-label">
                <input type="checkbox" .checked=${useFill} @change=${this._onUseFill} />
                Fill
              </label>
              ${useFill && !onMask ? this._renderFillButton(this._onFillButton, 'fill-button') : ''}
            </div>
          `
        : ''}

      ${usesSymmetry(activeTool) ? this._renderSymmetry() : nothing}

      ${activeTool === 'crop'
        ? html`
            <div class="section">
              <label>Ratio</label>
              <select
                .value=${this.ctx.state.cropAspectRatio}
                @change=${(e: Event) => this.ctx.setCropAspectRatio((e.target as HTMLSelectElement).value)}
                class="list-select"
                aria-label="Ratio"
              >
                ${CROP_RATIOS.map(ratio => html`<option value=${ratio} ?selected=${this.ctx.state.cropAspectRatio === ratio}>${ratio === 'free' ? 'Free' : ratio}</option>`)}
              </select>
            </div>
          `
        : ''}

      ${activeTool === 'text'
        ? html`
            <div class="section">
              <label>Font</label>
              <select
                class="list-select"
                aria-label="Font"
                .value=${this.ctx.state.fontFamily}
                @change=${(e: Event) => this.ctx.setFontFamily((e.target as HTMLSelectElement).value)}
              >
                ${Object.entries(FONT_FAMILIES).map(([family, label]) => html`<option value=${family} ?selected=${this.ctx.state.fontFamily === family}>${label}</option>`)}
              </select>
            </div>
            <div class="section">
              <label>Size</label>
              <input
                class="font-size-input"
                type="number"
                aria-label="Font size"
                min=${MIN_FONT_SIZE}
                max=${MAX_FONT_SIZE}
                .value=${String(this.ctx.state.fontSize)}
                @change=${(e: Event) => this.ctx.setFontSize(Number((e.target as HTMLInputElement).value))}
                @keydown=${leaveByEnter}
              />
              <button
                class="font-toggle ${this.ctx.state.fontBold ? 'active' : ''}"
                title="Bold"
                aria-pressed=${this.ctx.state.fontBold ? 'true' : 'false'}
                @click=${() => this.ctx.setFontBold(!this.ctx.state.fontBold)}
              ><strong>B</strong></button>
              <button
                class="font-toggle ${this.ctx.state.fontItalic ? 'active' : ''}"
                title="Italic"
                aria-pressed=${this.ctx.state.fontItalic ? 'true' : 'false'}
                @click=${() => this.ctx.setFontItalic(!this.ctx.state.fontItalic)}
              ><em>I</em></button>
            </div>
          `
        : ''}

      ${this._renderHint()}

      ${this.ctx.saving
        ? html`
            <div class="saving-indicator" role="img" aria-label="Saving">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M21 12a9 9 0 1 1-6.219-8.56"></path>
              </svg>
            </div>
          `
        : ''}
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'tool-settings': ToolSettings;
  }
}
