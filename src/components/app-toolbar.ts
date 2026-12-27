import { LitElement, html, css, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { ContextConsumer } from '@lit/context';
import { drawingContext, type DrawingContextValue } from '../contexts/drawing-context.js';
import type { ToolType } from '../types.js';
import { TOOL_GROUPS, familyOf, familyTitle, toolIcons, selectionShapeIcons, toolLabels, actionIcons, CHILD_TOOLS, shapesIcon, trashIcon } from './tool-icons.js';
import { askToDelete, projectCommands, stateOf, type ProjectCommand, type ProjectCommandInfo } from './project-commands.js';
import { MOD_KEY } from '../utils/platform.js';
import { isShapeTool } from '../tools/shapes.js';
import { editedMask } from '../engine/layer-mask.js';
import { paintPlace } from '../engine/layer-tree.js';
import { IMAGE_COMMANDS, titleOf } from './image-commands.js';
import './tool-settings.js';
import './view-controls.js';
import { hasColour } from './color-picker.js';
import { focusEditor, keyIsForEditorOf } from '../utils/focus-editor.js';
import { guideIcons, guideNames, guidesInUse, guidesOf } from './guides-panel.js';
import { butterflyIcon, symmetryIcons, symmetryInUse, symmetryLabels, symmetryOf } from './symmetry-panel.js';

/** All tools of each group, as the phone's sheet has them. */
const groupTools = (): ToolType[][] => TOOL_GROUPS.map(group => group.flat());
const groupOf = (tool: ToolType): number => groupTools().findIndex(tools => tools.includes(tool));

/** Bright, kid-friendly color palette with accessible names */
const childColors: { hex: string; name: string }[] = [
  { hex: '#000000', name: 'Black' },
  { hex: '#ffffff', name: 'White' },
  { hex: '#ff3b30', name: 'Red' },
  { hex: '#ff9500', name: 'Orange' },
  { hex: '#ffcc00', name: 'Yellow' },
  { hex: '#34c759', name: 'Green' },
  { hex: '#00c7be', name: 'Teal' },
  { hex: '#007aff', name: 'Blue' },
  { hex: '#5856d6', name: 'Indigo' },
  { hex: '#af52de', name: 'Purple' },
  { hex: '#ff2d55', name: 'Pink' },
  { hex: '#a2845e', name: 'Brown' },
];

/** Size presets for child mode */
const childSizes = [
  { label: 'S', value: 4 },
  { label: 'M', value: 16 },
  { label: 'L', value: 40 },
];

@customElement('app-toolbar')
export class AppToolbar extends LitElement {
  static override styles = css`
    :host {
      display: flex;
      flex-direction: column;
      background: #2c2c2c;
      padding: 8px;
      gap: 4px;
      width: 60px;
      box-sizing: border-box;
      overflow-x: hidden;
      overflow-y: auto;
      scrollbar-width: thin;
      scrollbar-color: #555 transparent;
    }

    /* The desktop's tools scroll between the top and the actions, which stay. */
    .rail {
      position: relative;
      flex: 0 1 auto;
      min-height: 96px;
      display: flex;
      margin: 0 -8px;
    }

    .tools {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 4px;
      padding-left: 8px;
      overflow-x: hidden;
      overflow-y: auto;
      overscroll-behavior: contain;
      scroll-padding: 32px 0;
      scrollbar-width: thin;
      scrollbar-color: #555 transparent;
    }

    /* As wide as the actions below, whatever a scrollbar takes beside them. */
    .tools > * {
      flex-shrink: 0;
      width: 44px;
    }

    .tools > .separator {
      width: 40px;
    }

    /* A usual laptop's height still shows every tool. */
    @media (max-height: 840px) {
      .tools {
        gap: 2px;
      }

      .tools .separator,
      :host(:not([mobile])) .action-group .separator {
        margin-block: 1px;
      }
    }

    /* A finger needs the rest, and has the rail scroll by a button instead. */
    @media (max-height: 840px) and (pointer: fine) {
      :host(:not([mobile])) button {
        height: 40px;
        padding-block: 8px;
      }
    }

    /* That other tools share its button. */
    .family {
      position: relative;
    }

    .family::after {
      content: '';
      position: absolute;
      right: 4px;
      bottom: 4px;
      border: 3px solid;
      border-color: transparent currentColor currentColor transparent;
    }

    /* More tools that way: the edge fades, under an arrow. */
    .rail.above::before,
    .rail.below::after {
      content: '';
      position: absolute;
      left: 0;
      right: 0;
      height: 32px;
      pointer-events: none;
      background:
        url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 8' fill='none' stroke='%23ddd' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M2 1.5l6 5 6-5'/%3E%3C/svg%3E") center bottom 2px / 14px 7px no-repeat,
        linear-gradient(transparent, #2c2c2c 65%);
    }

    .rail.above::before {
      top: 0;
      z-index: 1;
      transform: scaleY(-1);
    }

    .rail.below::after {
      bottom: 0;
    }

    .group {
      display: flex;
      flex-direction: column;
      gap: 2px;
    }

    .separator {
      height: 1px;
      background: #555;
      margin: 4px 2px;
    }

    button {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 44px;
      height: 44px;
      border: none;
      border-radius: 6px;
      background: transparent;
      color: #bbb;
      cursor: pointer;
      padding: 10px;
      transition: all 0.15s ease;
    }

    /* A tap leaves its button hovered on a touch screen. */
    @media (hover: hover) {
      button:hover {
        background: #444;
        color: #fff;
      }
    }

    button.active {
      background: #5b8cf7;
      color: #fff;
    }

    button:disabled {
      opacity: 0.3;
      cursor: default;
    }

    button:disabled:hover {
      background: transparent;
      color: #bbb;
    }

    button svg {
      width: 20px;
      height: 20px;
    }

    .action-group {
      flex-shrink: 0;
      margin-top: auto;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }

    /* ── Mobile bottom bar ─────────────────────── */
    :host([mobile]) {
      flex-direction: row;
      width: 100%;
      height: 48px;
      padding: 4px 8px;
      padding-bottom: calc(4px + env(safe-area-inset-bottom));
      align-items: center;
      justify-content: space-between;
      overflow: visible;
      border-top: 1px solid #444;
      touch-action: manipulation;
    }

    :host([mobile][child-mode]) {
      height: auto;
      padding: 8px 8px;
      padding-bottom: calc(8px + env(safe-area-inset-bottom));
      justify-content: center;
    }

    :host([mobile]) .group {
      flex-direction: row;
    }

    :host([mobile]) .separator {
      width: 1px;
      height: 24px;
      margin: 0 4px;
    }

    :host([mobile]) .action-group {
      flex-direction: row;
      margin-top: 0;
      margin-left: auto;
    }

    .popover {
      display: none;
    }

    :host([mobile]) .popover {
      display: flex;
      flex-direction: column;
      position: absolute;
      bottom: calc(52px + env(safe-area-inset-bottom));
      left: 8px;
      right: 8px;
      /* Of the editor, as an embedded one may be lower than the window: what is above it can be off the page. */
      max-height: calc(min(100dvh, 100%) - 72px - env(safe-area-inset-bottom));
      box-sizing: border-box;
      overflow-y: auto;
      overscroll-behavior: contain;
      background: #2c2c2c;
      border: 1px solid #555;
      border-radius: 12px;
      padding: 8px;
      gap: 8px;
      z-index: 100;
      touch-action: manipulation;
      box-shadow: 0 -4px 16px rgba(0,0,0,0.4);
    }

    .popover > * {
      flex-shrink: 0;
    }

    /* A page of the tool's settings takes the whole sheet. */
    .popover:has(tool-settings[page]) > :not(tool-settings) {
      display: none;
    }

    .popover-backdrop {
      display: none;
    }

    :host([mobile]) .popover-backdrop {
      display: block;
      position: fixed;
      inset: 0;
      z-index: 99;
    }

    .popover .sub-tools {
      display: grid;
      grid-auto-flow: column;
      grid-auto-columns: minmax(0, 1fr);
      gap: 4px;
      padding-bottom: 8px;
      border-bottom: 1px solid #444;
    }

    .popover .sub-tools button {
      flex-direction: column;
      gap: 2px;
      width: auto;
      min-height: 48px;
      font-size: 0.6875rem;
    }

    .popover-divider {
      height: 1px;
      background: #444;
    }

    .popover-label {
      font-size: 0.7rem;
      color: #888;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      padding: 0 4px;
    }

    .popover .image-commands,
    .popover .project-commands,
    .popover .pair {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 2px;
    }

    .popover .image-commands button.menu-btn,
    .popover .project-commands button.menu-btn {
      white-space: nowrap;
    }

    .popover .project-list {
      display: flex;
      flex-direction: column;
      gap: 2px;
      max-height: 40vh;
      overflow-y: auto;
    }

    .popover .project-item {
      display: flex;
      flex: none;
      border-radius: 6px;
      color: #bbb;
    }

    .popover .project-item:hover {
      background: #444;
    }

    .popover .project-item.current {
      background: #3a3a3a;
      color: #fff;
    }

    .popover .project-item button {
      width: auto;
      height: auto;
      min-height: 40px;
      border: none;
      border-radius: 6px;
      background: transparent;
      color: inherit;
      cursor: pointer;
    }

    .popover .project-open {
      display: flex;
      flex: 1;
      align-items: center;
      justify-content: flex-start;
      gap: 6px;
      min-width: 0;
      padding: 8px 10px;
      font-size: 0.85rem;
      text-align: left;
    }

    .popover .project-name {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .popover .project-item .project-delete {
      display: flex;
      flex: none;
      align-items: center;
      justify-content: center;
      width: 40px;
      padding: 0;
      color: #999;
    }

    .popover .project-item .check {
      width: 16px;
      flex-shrink: 0;
      color: #5b8cf7;
    }

    .popover button.menu-btn[aria-disabled='true'] {
      opacity: 0.45;
    }

    .popover button.menu-btn {
      display: flex;
      align-items: center;
      justify-content: flex-start;
      gap: 8px;
      width: 100%;
      height: auto;
      min-height: 44px;
      padding: 10px;
      font-size: 0.85rem;
      text-align: left;
      border-radius: 6px;
    }

    .popover button.menu-btn svg {
      flex-shrink: 0;
    }

    .popover button.menu-btn small {
      margin-left: auto;
      color: #999;
      font-size: 0.75rem;
    }

    /* Symmetry is on: said on the tool's button, since its sheet is closed. */
    .symmetry-badge {
      position: absolute;
      top: -2px;
      right: -4px;
      display: flex;
      padding: 2px;
      border-radius: 50%;
      background: #ff9500;
      color: #1c1c1c;
    }

    .symmetry-badge svg {
      width: 14px;
      height: 14px;
    }

    .guide-badge {
      top: auto;
      bottom: -2px;
    }

    /* ── Child Mode ───────────────────────────── */
    .child-bar {
      display: flex;
      flex-direction: column;
      width: 100%;
      gap: 6px;
    }

    .child-colors {
      display: flex;
      justify-content: center;
      gap: 6px;
      flex-wrap: wrap;
    }

    .child-color-btn {
      width: 36px;
      height: 36px;
      border-radius: 50%;
      border: 3px solid transparent;
      padding: 0;
      cursor: pointer;
      transition: transform 0.15s ease, border-color 0.15s ease;
    }

    @media (hover: hover) {
      .child-color-btn:hover {
        transform: scale(1.15);
      }
    }

    .child-color-btn.active {
      border-color: #fff;
      box-shadow: 0 0 0 2px #5b8cf7;
      transform: scale(1.15);
    }

    .child-tools-row {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      flex-wrap: wrap;
    }

    .child-tool-btn {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 48px;
      height: 48px;
      border: none;
      border-radius: 14px;
      background: #3a3a3a;
      color: #ccc;
      cursor: pointer;
      padding: 0;
      transition: all 0.15s ease;
    }

    .child-tool-btn svg {
      width: 22px;
      height: 22px;
    }

    @media (hover: hover) {
      .child-tool-btn:hover {
        background: #555;
        color: #fff;
      }
    }

    .child-tool-btn.active {
      background: #5b8cf7;
      color: #fff;
    }

    .child-tool-btn:disabled {
      opacity: 0.3;
      cursor: default;
    }

    .child-size-btn {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 40px;
      height: 48px;
      border: none;
      border-radius: 14px;
      background: #3a3a3a;
      color: #ccc;
      font-size: 0.85rem;
      font-weight: 700;
      cursor: pointer;
      padding: 0;
      transition: all 0.15s ease;
    }

    @media (hover: hover) {
      .child-size-btn:hover {
        background: #555;
        color: #fff;
      }
    }

    .child-size-btn.active {
      background: #ff9500;
      color: #fff;
    }

    .child-sep {
      width: 1px;
      height: 32px;
      background: #555;
      margin: 0 2px;
      flex-shrink: 0;
    }

    /* Two rows of tools, not three, on a phone. */
    @media (max-width: 420px) {
      .child-tools-row {
        gap: 3px;
      }

      .child-tool-btn {
        width: 45px;
      }

      .child-sep {
        display: none;
      }
    }

    .child-color-picker {
      width: 36px;
      height: 36px;
      border: none;
      border-radius: 50%;
      padding: 0;
      cursor: pointer;
      background: none;
    }
  `;

  @state() private _popoverGroup: number | null = null;
  @state() private _isFullscreen = false;
  private _lastToolPerGroup = new Map<number, ToolType>();
  private _lastOfFamily = new Map<readonly ToolType[], ToolType>();

  private _ctx = new ContextConsumer(this, {
    context: drawingContext,
    subscribe: true,
  });

  private get ctx(): DrawingContextValue {
    return this._ctx.value!;
  }

  /** Embedded, Save hands the image to the host page; standalone, it opens the export dialog (in Child Mode, downloads a PNG). */
  private get _saveLabel(): string {
    if (this.ctx.embedded) return 'Save';
    return this.ctx.state.childMode ? 'Export as PNG' : 'Export…';
  }

  private get _clearLabel(): string {
    // On a mask nothing goes, but it hides.
    if (editedMask(this.ctx.state)) return this.ctx.selection ? 'Hide what is selected on the mask' : 'Hide everything on the mask';
    return this.ctx.selection ? 'Clear selected pixels' : 'Clear layer';
  }

  private _onFullscreenChange = () => {
    this._isFullscreen = !!document.fullscreenElement;
  };

  private _toggleFullscreen = () => {
    if (document.fullscreenElement) {
      document.exitFullscreen();
    } else {
      document.documentElement.requestFullscreen();
    }
    this._closePopover();
  };

  override connectedCallback() {
    super.connectedCallback();
    document.addEventListener('fullscreenchange', this._onFullscreenChange);
    document.addEventListener('keydown', this._onPopoverEscape, true);
  }

  override disconnectedCallback() {
    super.disconnectedCallback();
    document.removeEventListener('fullscreenchange', this._onFullscreenChange);
    document.removeEventListener('keydown', this._onPopoverEscape, true);
  }

  /** Escape closes an open popover, and only that (the app would also cancel a float). */
  private _onPopoverEscape = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || this._popoverGroup === null || !keyIsForEditorOf(this, e)) return;
    // Nor (preventDefault) a host dialog's close request.
    e.stopPropagation();
    e.preventDefault();
    const hadFocus = this.shadowRoot?.querySelector('.popover')?.contains(this.shadowRoot.activeElement);
    this._closePopover();
    if (hadFocus) focusEditor(this);
  };

  /** `O` on the phone: opens the tool's sheet at the page with the picker, or closes it there. False where the tool has no colour. */
  toggleColour(): boolean {
    if (!this._ctx.value || !hasColour(this.ctx.state)) return false;
    const settings = () => this.shadowRoot!.querySelector('tool-settings');
    if (settings()?.showsColourPage) {
      this._closePopover();
      focusEditor(this);
      return true;
    }
    this._popoverGroup = groupOf(this.ctx.state.activeTool);
    // One sheet at a time.
    if (this.ctx.state.layersPanelOpen) this.ctx.toggleLayersPanel();
    void this.updateComplete.then(async () => {
      await settings()?.updateComplete;
      settings()?.openColour('stroke', { toRing: true });
    });
    return true;
  }

  override willUpdate() {
    this.toggleAttribute('mobile', this.ctx?.isMobile ?? false);
    this.toggleAttribute('child-mode', this.ctx?.state?.childMode ?? false);
    const activeTool = this.ctx?.state?.activeTool;
    if (activeTool) {
      this._lastToolPerGroup.set(groupOf(activeTool), activeTool);
      this._lastOfFamily.set(familyOf(activeTool), activeTool);
    }
    if (this.ctx?.state?.layersPanelOpen && this._popoverGroup !== null) {
      this._popoverGroup = null;
    }
  }

  private _railObserver: ResizeObserver | null = null;
  private _observedRail: Element | null = null;

  /** Shows on which sides of the desktop rail tools are scrolled out of view. */
  private _updateRail = () => {
    const tools = this.renderRoot.querySelector('.tools');
    if (!tools) return;
    const { scrollTop, scrollHeight, clientHeight } = tools;
    tools.parentElement!.classList.toggle('above', scrollTop > 1);
    tools.parentElement!.classList.toggle('below', scrollTop + clientHeight < scrollHeight - 1);
  };

  override updated() {
    // Another rail (or none, on a phone) after a change of layout.
    const tools = this.renderRoot.querySelector('.tools');
    if (typeof ResizeObserver === 'undefined' || tools === this._observedRail) return;
    this._railObserver ??= new ResizeObserver(this._updateRail);
    this._railObserver.disconnect();
    if (tools) this._railObserver.observe(tools);
    this._observedRail = tools;
  }

  /** The select tool's is the shape it selects with. */
  private _toolIcon(tool: ToolType) {
    return tool === 'select' ? selectionShapeIcons[this.ctx.state.selectOptions.shape] : toolIcons[tool];
  }

  private _selectTool(tool: ToolType) {
    this.ctx.setTool(tool);
  }

  override render() {
    if (!this._ctx.value) return html``;
    const { activeTool } = this.ctx.state;

    if (this.ctx.isMobile) {
      return this._renderMobile(activeTool);
    }

    return html`
      <div class="rail"><div class="tools" @scroll=${this._updateRail}>
      ${TOOL_GROUPS.map((group, i) => html`
          ${i > 0 ? html`<div class="separator"></div>` : ''}
          <div class="group">${group.map(family => this._renderFamily(family, activeTool))}</div>
        `)}
      </div></div>

      <div class="action-group">
        <div class="separator"></div>
        <button
          title=${`Undo (${MOD_KEY}Z)`}
          aria-label="Undo"
          ?disabled=${!this.ctx.canUndo}
          @click=${() => this.ctx.undo()}
        >
          ${actionIcons.undo}
        </button>
        <button
          title=${`Redo (${MOD_KEY}Shift+Z)`}
          aria-label="Redo"
          ?disabled=${!this.ctx.canRedo}
          @click=${() => this.ctx.redo()}
        >
          ${actionIcons.redo}
        </button>
        <button
          title=${this.ctx.embedded ? this._saveLabel : `${this._saveLabel} (${MOD_KEY}S)`}
          aria-label=${this._saveLabel}
          @click=${() => this.ctx.saveCanvas()}
        >
          ${actionIcons.save}
        </button>
        <button title=${this._clearLabel} aria-label=${this._clearLabel} @click=${() => this.ctx.clearCanvas()}>
          ${actionIcons.clear}
        </button>
      </div>
    `;
  }

  /** The button of a tool, or of several that share it: it has the one used last, which a press chooses. */
  private _renderFamily(family: readonly ToolType[], activeTool: ToolType) {
    const isActive = family.includes(activeTool), last = this._lastOfFamily.get(family) ?? family[0], isShapes = isShapeTool(last);
    return html`
      <button
        class="${isActive ? 'active' : ''} ${family.length > 1 && !isShapes ? 'family' : ''}"
        title=${isShapes ? 'Shapes (U)' : familyTitle(family)}
        aria-label=${isShapes ? 'Shapes' : family.map(tool => toolLabels[tool]).join(', ')}
        aria-pressed=${isActive}
        @click=${() => this._selectTool(last)}
      >${isShapes ? shapesIcon : this._toolIcon(last)}</button>`;
  }

  private _closestChildSize(brushSize: number): number {
    let best = childSizes[0].value;
    let bestDist = Math.abs(brushSize - best);
    for (const s of childSizes) {
      const d = Math.abs(brushSize - s.value);
      if (d < bestDist) { bestDist = d; best = s.value; }
    }
    return best;
  }

  private async _confirmClearCanvas() {
    if (await this.ctx.confirm({ message: 'Clear the whole drawing?', confirmLabel: 'Clear', danger: true })) {
      this.ctx.clearCanvas(true);
    }
  }

  private _renderChildMode(activeTool: ToolType) {
    const strokeColor = this.ctx.state.strokeColor;
    const brushSize = this.ctx.state.brush.size;
    const activeSize = this._closestChildSize(brushSize);
    const butterfly = symmetryOf(this.ctx).mode !== 'off';
    // On a layer that is only added once something is painted, there is nothing to erase yet.
    const nothingToErase = paintPlace(this.ctx.state.layers, this.ctx.state.activeLayerId) === null;

    return html`
      <div class="child-bar">
        <div class="child-colors">
          ${childColors.map(c => html`
            <button
              class="child-color-btn ${strokeColor === c.hex ? 'active' : ''}"
              style="background:${c.hex}${c.hex === '#ffffff' ? ';box-shadow:inset 0 0 0 1px #666' : ''}"
              aria-label=${c.name}
              @click=${() => this.ctx.setStrokeColor(c.hex)}
            ></button>
          `)}
          <input
            type="color"
            class="child-color-picker"
            .value=${strokeColor}
            @input=${(e: Event) => this.ctx.setStrokeColor((e.target as HTMLInputElement).value)}
            title="Pick a colour"
            aria-label="Pick a colour"
          />
        </div>

        <div class="child-tools-row">
          <button
            class="child-tool-btn"
            title="Undo"
            ?disabled=${!this.ctx.canUndo}
            @click=${() => this.ctx.undo()}
          >${actionIcons.undo}</button>
          <button
            class="child-tool-btn"
            title="Redo"
            ?disabled=${!this.ctx.canRedo}
            @click=${() => this.ctx.redo()}
          >${actionIcons.redo}</button>

          <div class="child-sep"></div>

          ${CHILD_TOOLS.map(tool => html`
            <button
              class="child-tool-btn ${activeTool === tool ? 'active' : ''}"
              title=${toolLabels[tool]}
              ?disabled=${tool === 'eraser' && nothingToErase}
              @click=${() => this._selectTool(tool)}
            >${toolIcons[tool]}</button>
          `)}

          <button
            class="child-tool-btn ${butterfly ? 'active' : ''}"
            title="Butterfly: draw both sides at once"
            aria-label="Butterfly mirror"
            aria-pressed=${butterfly ? 'true' : 'false'}
            @click=${() => this.ctx.toggleSymmetry()}
          >${butterflyIcon}</button>

          <div class="child-sep"></div>

          ${childSizes.map(s => html`
            <button
              class="child-size-btn ${activeSize === s.value ? 'active' : ''}"
              title="${s.label} brush"
              @click=${() => this.ctx.setBrushSize(s.value)}
            >${s.label}</button>
          `)}

          <div class="child-sep"></div>

          <button
            class="child-tool-btn"
            title=${this._saveLabel}
            aria-label=${this._saveLabel}
            @click=${() => this.ctx.saveCanvas()}
          >${actionIcons.save}</button>
          <button
            class="child-tool-btn"
            title="Clear canvas"
            @click=${() => this._confirmClearCanvas()}
          >${actionIcons.clear}</button>
          <button
            class="child-tool-btn"
            title="Exit Child Mode"
            @click=${() => this.ctx.setChildMode(false)}
          >${actionIcons.exitChildMode}</button>
        </div>
      </div>
    `;
  }

  private _renderMobile(activeTool: ToolType) {
    if (this.ctx.state.childMode) {
      return this._renderChildMode(activeTool);
    }

    return html`
      <!-- Undo/Redo at left -->
      <button
        title="Undo"
        ?disabled=${!this.ctx.canUndo}
        @click=${() => this.ctx.undo()}
      >${actionIcons.undo}</button>
      <button
        title="Redo"
        ?disabled=${!this.ctx.canRedo}
        @click=${() => this.ctx.redo()}
      >${actionIcons.redo}</button>

      <div class="separator"></div>

      <!-- Tool groups: show one representative button per group -->
      ${groupTools().map((group, i) => {
        // The one that a tap gives, which is the active one in its group.
        const displayTool = this._lastToolPerGroup.get(i) ?? group[0];
        const isActiveGroup = group.includes(activeTool);
        const isShapeGroup = isShapeTool(group[0]);
        const mirrored = isActiveGroup && symmetryInUse(this.ctx);
        const mode = symmetryOf(this.ctx).mode;
        const guided = isActiveGroup && guidesInUse(this.ctx), { kind } = guidesOf(this.ctx);
        const label = (isShapeGroup ? 'Shapes' : toolLabels[displayTool]) + (mirrored ? `, ${symmetryLabels[mode]} symmetry on` : '') + (guided ? `, ${guideNames[kind]} on` : '');

        return html`
          <button
            class=${isActiveGroup ? 'active' : ''}
            style=${mirrored || guided ? 'position:relative' : ''}
            title=${label}
            aria-label=${label}
            aria-expanded=${this._popoverGroup === i}
            aria-controls="mobile-tool-popover"
            @click=${() => this._onMobileToolTap(group, i)}
          >${isShapeGroup ? shapesIcon : this._toolIcon(displayTool)}${mirrored ? html`<span class="symmetry-badge">${symmetryIcons[mode]}</span>` : ''}${guided ? html`<span class="symmetry-badge guide-badge">${guideIcons[kind]}</span>` : ''}</button>
        `;
      })}

      <div class="separator"></div>

      <!-- Layers button -->
      <button
        title="Layers"
        @click=${() => { this._closePopover(); this.ctx.toggleLayersPanel(); }}
      >${html`<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>`}</button>

      <!-- More actions -->
      <button
        title="More"
        @click=${() => this._onMobileMoreTap()}
      ><svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg></button>

      <!-- Popover -->
      ${this._popoverGroup !== null ? html`
        <div class="popover-backdrop" @click=${() => this._closePopover()}></div>
        <div class="popover" id="mobile-tool-popover">
          ${this._renderPopoverContent(activeTool)}
        </div>
      ` : ''}
    `;
  }

  private _onMobileToolTap(group: ToolType[], groupIndex: number) {
    const { activeTool } = this.ctx.state;
    const isActiveGroup = group.includes(activeTool);

    if (isActiveGroup) {
      const newGroup = this._popoverGroup === groupIndex ? null : groupIndex;
      this._popoverGroup = newGroup;
      // Close layers sheet when opening a popover (mutual exclusion)
      if (newGroup !== null && this.ctx.state.layersPanelOpen) {
        this.ctx.toggleLayersPanel();
      }
    } else {
      this.ctx.setTool(this._lastToolPerGroup.get(groupIndex) ?? group[0]);
      this._popoverGroup = null;
    }
  }

  private _onMobileMoreTap() {
    const newGroup = this._popoverGroup === -1 ? null : -1;
    this._popoverGroup = newGroup;
    if (newGroup !== null && this.ctx.state.layersPanelOpen) {
      this.ctx.toggleLayersPanel();
    }
  }

  private _closePopover() {
    this._popoverGroup = null;
  }

  private _onProjectCommand(command: ProjectCommand) {
    if (this.ctx.betweenProjects) return;
    this._closePopover();
    this.ctx.projectCommand(command);
  }

  private _renderProjectCommand(command: ProjectCommandInfo) {
    const { id, short, icon } = command, state = stateOf(command, this.ctx);
    return html`
      <button class="menu-btn" aria-disabled=${this.ctx.betweenProjects} aria-label=${state ? `${short}, ${state.toLowerCase()}` : nothing} @click=${() => this._onProjectCommand(id)}>
        ${icon} ${short}${state ? html`<small>${state}</small>` : ''}
      </button>
    `;
  }

  private async _deleteProject(id: string) {
    if (await askToDelete(this.ctx, id)) this._closePopover();
  }

  private _stopCropActionKeydown(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.stopPropagation();
    }
  }

  private _dispatchCropShortcut(key: 'Enter' | 'Escape') {
    // Closed first: an open popover would take the Escape for itself.
    this._closePopover();
    this.dispatchEvent(new KeyboardEvent('keydown', {
      key,
      bubbles: true,
      composed: true,
    }));
  }

  private _renderPopoverContent(activeTool: ToolType) {
    if (this._popoverGroup === -1) {
      return html`
        <button class="menu-btn" @click=${() => {
          const groupIndex = groupOf(activeTool);
          this._onMobileToolTap(groupTools()[groupIndex], groupIndex);
        }}>Tool settings</button>
        <div class="popover-divider"></div>
        <span class="popover-label" id="view-label">View</span>
        <view-controls place="sheet" role="group" aria-labelledby="view-label"></view-controls>
        <div class="popover-divider"></div>
        <span class="popover-label" id="image-label">Whole image \u00b7 ${this.ctx.state.documentWidth} \u00d7 ${this.ctx.state.documentHeight}</span>
        <div class="image-commands" role="group" aria-labelledby="image-label">
          ${IMAGE_COMMANDS.map(command => html`
            <button class="menu-btn" title=${titleOf(command)} @click=${() => { this._closePopover(); this.ctx.imageCommand(command.id); }}>${command.icon} ${command.label}</button>
          `)}
        </div>
        <div class="popover-divider"></div>
        ${!this.ctx.embedded ? html`
        <span class="popover-label">Projects</span>
        <div class="project-list">
          ${this.ctx.projectList.map(p => {
            const isCurrent = p.id === this.ctx.currentProject?.id;
            return html`
              <div class="project-item ${isCurrent ? 'current' : ''}">
                <button class="project-open" aria-current=${isCurrent} @click=${() => { this.ctx.switchProject(p.id); this._closePopover(); }}>
                  <span class="check">${isCurrent ? '\u2713' : ''}</span>
                  <span class="project-name">${p.name}</span>
                </button>
                <button class="project-delete" aria-label=${`Delete ${p.name}`} @click=${() => this._deleteProject(p.id)}>${trashIcon}</button>
              </div>
            `;
          })}
        </div>
        <div class="project-commands">
          ${projectCommands(this.ctx).map(command => this._renderProjectCommand(command))}
        </div>
        <div class="popover-divider"></div>
        ` : ''}
        <div class="pair">
          <button class="menu-btn" @click=${() => { this.ctx.saveCanvas(); this._closePopover(); }}>${actionIcons.save} ${this._saveLabel}</button>
          <button class="menu-btn" @click=${() => { this.ctx.clearCanvas(); this._closePopover(); }}>${actionIcons.clear} ${this._clearLabel}</button>
          <button class="menu-btn" @click=${this._toggleFullscreen}>
            ${this._isFullscreen
              ? html`<svg viewBox="0 0 16 16" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M5 2v3H2M14 5h-3V2M11 14v-3h3M2 11h3v3"/></svg>`
              : html`<svg viewBox="0 0 16 16" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4"/></svg>`
            }
            ${this._isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
          </button>
          <button class="menu-btn" @click=${() => { this.ctx.setChildMode(true); this._closePopover(); }}>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/></svg>
            Child Mode
          </button>
        </div>
      `;
    }

    const group = groupTools()[this._popoverGroup!];
    if (!group) return html``;

    return html`
      ${group.length > 1 && !isShapeTool(group[0]) ? html`
        <div class="sub-tools">
          ${group.map(tool => html`
            <button
              class=${activeTool === tool ? 'active' : ''}
              title=${toolLabels[tool]}
              aria-pressed=${activeTool === tool ? 'true' : 'false'}
              @click=${() => { this.ctx.setTool(tool); this._lastToolPerGroup.set(this._popoverGroup!, tool); }}
            >${this._toolIcon(tool)}<span>${toolLabels[tool]}</span></button>
          `)}
        </div>
      ` : ''}
      ${activeTool === 'crop' && this.ctx.cropping ? html`
        <div class="pair">
          <button
            class="menu-btn"
            @keydown=${this._stopCropActionKeydown}
            @click=${() => this._dispatchCropShortcut('Enter')}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg>
            Apply crop
          </button>
          <button
            class="menu-btn"
            @keydown=${this._stopCropActionKeydown}
            @click=${() => this._dispatchCropShortcut('Escape')}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>
            Cancel crop
          </button>
        </div>
        <div class="popover-divider"></div>
      ` : ''}
      <tool-settings @close-popover=${this._closePopover}></tool-settings>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'app-toolbar': AppToolbar;
  }
}
