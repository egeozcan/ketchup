import { LitElement, html, css, nothing } from 'lit';
import { createThrottledScheduler } from '../utils/raf-throttle.js';
import { customElement, state } from 'lit/decorators.js';
import { repeat } from 'lit/directives/repeat.js';
import { ContextConsumer } from '@lit/context';
import { drawingContext, type DrawingContextValue } from '../contexts/drawing-context.js';
import { isPixelLayer, type GroupLayer, type Layer, type PixelLayer } from '../types.js';
import { BLEND_MODE_LABELS, type GroupBlendMode } from '../engine/types.js';
import { isShown, itemOf, stepPlace, type Place } from '../engine/layer-tree.js';
import { focusEditor, keyIsForEditorOf } from '../utils/focus-editor.js';
import { markDismissingPress } from '../utils/dismissing-press.js';
import { IS_MAC, MOD_KEY } from '../utils/platform.js';
import { modeForKeys } from '../tools/selection-options.js';
import { LAYER_COMMANDS, LAYER_MENU, layerCommandLabel, layerCommandTitle, type LayerCommand } from './layer-commands.js';

@customElement('layers-panel')
export class LayersPanel extends LitElement {
  static override styles = css`
    :host {
      display: flex;
      flex-direction: column;
      font-family: system-ui, -apple-system, sans-serif;
      font-size: 0.8125rem;
      color: #ddd;
      user-select: none;
    }

    /* ── Panel (expanded) ─────────────────────── */
    .panel {
      display: flex;
      flex-direction: column;
      flex: 1;
      overflow: hidden;
    }

    .panel.collapsed {
    }

    /* ── Collapsed strip ──────────────────────── */
    .collapsed-strip {
      display: flex;
      flex-direction: column;
      align-items: center;
      width: 32px;
      height: 100%;
      padding-top: 8px;
      gap: 4px;
    }

    .expand-btn {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 24px;
      height: 24px;
      border: none;
      border-radius: 6px;
      background: transparent;
      color: #bbb;
      cursor: pointer;
      font-size: 0.75rem;
      padding: 0;
    }

    .expand-btn:hover {
      background: #444;
      color: #fff;
    }

    .vertical-label {
      writing-mode: vertical-rl;
      text-orientation: mixed;
      color: #888;
      font-size: 0.6875rem;
      letter-spacing: 0.05em;
      margin-top: 6px;
    }

    /* ── Header ───────────────────────────────── */
    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 6px 8px;
      border-bottom: 1px solid #444;
      flex-shrink: 0;
    }

    .header-title {
      font-weight: 600;
      font-size: 0.8125rem;
    }

    .collapse-btn {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 2px;
      border: none;
      border-radius: 6px;
      background: transparent;
      color: #aaa;
      cursor: pointer;
      font-size: 0.6875rem;
      padding: 2px 6px;
      white-space: nowrap;
    }

    .collapse-btn:hover {
      background: #444;
      color: #fff;
    }

    /* ── Layer list ────────────────────────────── */
    .layer-list {
      flex: 1;
      overflow-y: auto;
      overflow-x: hidden;
      scrollbar-width: thin;
      scrollbar-color: #555 transparent;
    }

    /* ── Layer row ─────────────────────────────── */
    .layer-row {
      position: relative;
      display: flex;
      flex-direction: column;
      padding: 6px 8px;
      min-height: 44px;
      background: #3a3a3a;
      border-bottom: 1px solid #333;
      cursor: pointer;
      transition: background 0.1s ease;
      touch-action: none;
    }

    .layer-row.dragging {
      opacity: 0.4;
    }

    .layer-row.drop-above::before {
      content: '';
      position: absolute;
      top: -1px;
      left: 0;
      right: 0;
      height: 2px;
      background: #5b8cf7;
    }

    .layer-row.drop-below::after {
      content: '';
      position: absolute;
      bottom: -1px;
      left: 0;
      right: 0;
      height: 2px;
      background: #5b8cf7;
    }

    .layer-row:hover {
      background: #424242;
    }

    .layer-row.active {
      background: #3a3a5c;
    }

    .layer-row-main {
      display: flex;
      align-items: center;
      gap: 4px;
      min-height: 24px;
      cursor: grab;
    }

    .layer-row-main:active {
      cursor: grabbing;
    }

    /* ── Visibility button ─────────────────────── */
    .vis-btn {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 24px;
      height: 24px;
      border: none;
      border-radius: 4px;
      background: transparent;
      color: #bbb;
      cursor: pointer;
      padding: 0;
      flex-shrink: 0;
    }

    .vis-btn:hover {
      background: #555;
      color: #fff;
    }

    .vis-btn.hidden {
      color: #666;
    }

    .vis-btn svg {
      width: 14px;
      height: 14px;
    }

    /* ── Lock transparency button ──────────────── */
    .lock-btn {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 24px;
      height: 24px;
      border: none;
      border-radius: 4px;
      background: transparent;
      color: #666;
      cursor: pointer;
      padding: 0;
      flex-shrink: 0;
    }

    .lock-btn:hover {
      background: #555;
      color: #fff;
    }

    .lock-btn[aria-pressed='true'] {
      color: #f2c14e;
    }

    .lock-btn svg {
      width: 14px;
      height: 14px;
    }

    /* ── What a layer is in or on ───────────────── */
    .layer-row.unseen .layer-name,
    .layer-row.unseen .layer-thumb,
    .layer-row.unseen .layer-icon {
      opacity: 0.45;
    }

    .fold-btn {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 24px;
      height: 24px;
      border: none;
      border-radius: 4px;
      background: transparent;
      color: #bbb;
      cursor: pointer;
      padding: 0;
      flex-shrink: 0;
      font-size: 0.625rem;
    }

    .fold-btn:hover {
      background: #555;
      color: #fff;
    }

    .layer-icon {
      width: 20px;
      height: 20px;
      flex-shrink: 0;
      color: #bbb;
    }

    .clip-mark {
      flex-shrink: 0;
      color: #aaa;
      font-size: 0.75rem;
    }

    /* ── Layer thumbnail ──────────────────────── */
    .layer-thumb {
      width: 48px;
      height: 36px;
      border-radius: 3px;
      border: 1px solid #555;
      flex-shrink: 0;
    }

    /* ── Layer name ─────────────────────────────── */
    .layer-name {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-size: 0.75rem;
      line-height: 22px;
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

    /* ── Reorder buttons ───────────────────────── */
    /* Every button in the row is at least 24px square (WCAG 2.5.8 target
       size); no other spacing keeps two stacked arrows clear of each other. */
    .reorder-btns {
      display: flex;
      flex-direction: column;
      gap: 0px;
      flex-shrink: 0;
    }

    .reorder-btn {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 24px;
      height: 24px;
      border: none;
      border-radius: 3px;
      background: transparent;
      color: #888;
      cursor: pointer;
      font-size: 0.5rem;
      padding: 0;
      line-height: 1;
    }

    .reorder-btn:hover:not([aria-disabled="true"]) {
      background: #555;
      color: #fff;
    }

    /* Not :disabled: a button at the end of the list keeps keyboard focus
       (it would jump to the other one, and a repeated key move it back). */
    .reorder-btn[aria-disabled="true"] {
      opacity: 0.25;
      cursor: default;
    }

    /* ── Opacity slider ────────────────────────── */
    .opacity-row {
      display: flex;
      align-items: center;
      gap: 6px;
      margin-top: 4px;
      padding-left: 26px;
    }

    .opacity-row input[type="range"] {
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

    /* ── Action bar ────────────────────────────── */
    .action-bar {
      display: flex;
      justify-content: center;
      gap: 6px;
      padding: 6px 8px;
      border-top: 1px solid #444;
      flex-shrink: 0;
    }

    .action-btn {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      border: none;
      border-radius: 6px;
      background: transparent;
      color: #bbb;
      cursor: pointer;
      font-size: 0.6875rem;
      padding: 4px 10px;
      font-family: inherit;
      transition: all 0.15s ease;
    }

    .action-btn:hover:not(:disabled) {
      background: #444;
      color: #fff;
    }

    .action-btn:disabled {
      opacity: 0.3;
      cursor: default;
    }

    .action-btn svg {
      width: 14px;
      height: 14px;
    }

    /* ── Menus ─────────────────────────────────── */
    /* The context menu and that of the ⋯ button, put in place by _fitMenu. */
    .menu {
      position: fixed;
      z-index: 300;
      box-sizing: border-box;
      max-height: 100vh;
      max-height: 100dvh;
      overflow-y: auto;
      background: #2a2a2a;
      border: 1px solid #555;
      border-radius: 6px;
      padding: 4px 0;
      min-width: 160px;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.4);
    }

    .menu button {
      display: block;
      width: 100%;
      padding: 6px 14px;
      border: none;
      background: transparent;
      color: #ddd;
      font-size: 0.8125rem;
      font-family: inherit;
      text-align: left;
      cursor: pointer;
    }

    .menu button:hover:not(:disabled) {
      background: #5b8cf7;
      color: #fff;
    }

    .menu button:disabled {
      color: #666;
      cursor: default;
    }

    .menu hr {
      margin: 4px 0;
      border: none;
      border-top: 1px solid #444;
    }

    /* ── Mobile bottom sheet ───────────────────── */
    .sheet-backdrop {
      display: none;
      position: fixed;
      inset: 0;
      background: rgba(0, 0, 0, 0.4);
      z-index: 200;
    }

    .sheet-backdrop.open {
      display: block;
    }

    .sheet {
      position: fixed;
      bottom: 0;
      left: 0;
      right: 0;
      max-height: 90vh;
      background: #2c2c2c;
      border-radius: 16px 16px 0 0;
      z-index: 201;
      display: flex;
      flex-direction: column;
      transition: transform 0.3s ease;
      transform: translateY(100%);
      will-change: transform;
      padding-bottom: env(safe-area-inset-bottom);
    }

    .sheet-handle {
      display: flex;
      justify-content: center;
      padding: 8px 0;
      cursor: grab;
      touch-action: none;
    }

    .sheet-handle-bar {
      width: 36px;
      height: 4px;
      border-radius: 2px;
      background: #666;
    }

    .sheet-content {
      flex: 1;
      overflow-y: auto;
      touch-action: pan-y;
      -webkit-overflow-scrolling: touch;
    }

    .rename-btn {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 28px;
      height: 28px;
      border: none;
      border-radius: 4px;
      background: transparent;
      color: #888;
      cursor: pointer;
      padding: 0;
      flex-shrink: 0;
    }

    .rename-btn:hover {
      background: #444;
      color: #ddd;
    }

    .blend-mode-select {
      width: 100%;
      background: #444;
      color: #ddd;
      border: 1px solid #555;
      border-radius: 4px;
      padding: 2px 4px;
      font-size: 0.75rem;
      cursor: pointer;
    }
  `;

  private _ctx = new ContextConsumer(this, {
    context: drawingContext,
    subscribe: true,
  });

  private get ctx(): DrawingContextValue {
    return this._ctx.value!;
  }

  /**
   * Redrawing every layer thumbnail means downscaling every full-size layer canvas.
   * A stroke composites once per frame, so throttle thumbnails to a slower cadence —
   * the trailing run guarantees they still catch up once the gesture ends.
   */
  private _thumbnailScheduler = createThrottledScheduler(() => this._updateThumbnails(), 250);

  private _onComposited = (e: Event) => {
    // Pan, zoom and in-progress strokes recomposite without touching layer pixels.
    if ((e as CustomEvent<{ contentChanged?: boolean } | null>).detail?.contentChanged === false) return;
    // What changed is the active layer (a gesture draws on it before history
    // records anything) or a layer whose revision moved; the rest keep their
    // thumbnails. A composite from something without revisions redraws all.
    const source = e.target as { getLayerRevision?: (layerId: string) => string } | null;
    this._revisionSource = typeof source?.getLayerRevision === 'function' ? source as { getLayerRevision(layerId: string): string } : null;
    const activeId = this._ctx.value?.state.activeLayerId;
    if (activeId) this._thumbTouched.add(activeId);
    this._thumbnailScheduler.schedule();
  };

  private _revisionSource: { getLayerRevision(layerId: string): string } | null = null;
  /** Layers that were active at a content change since their thumbnails were last drawn. */
  private _thumbTouched = new Set<string>();
  /** What each thumbnail canvas was last drawn from. */
  private _thumbDrawn = new WeakMap<HTMLCanvasElement, { canvas: HTMLCanvasElement; key: string }>();

  private _onDocClick = () => {
    this._closeContextMenu();
    this._dropdownOpen = false;
  };

  private _onDocPointerDown = (e: PointerEvent) => {
    if ((this._contextMenuOpen || this._dropdownOpen) && !e.composedPath().includes(this)) markDismissingPress(e);
  };

  private _onDocKeyDown = (e: KeyboardEvent) => {
    // A layer name being edited takes its own Escape.
    if (e.key !== 'Escape' || this._editingLayerId || !keyIsForEditorOf(this, e)) return;
    // Seen first (capture) and kept from the app, which would take it to
    // cancel a float as well: a menu closes, or else the phone's sheet.
    // Nor (preventDefault) a host dialog's close request.
    if (this._contextMenuOpen || this._dropdownOpen) {
      e.stopPropagation();
      e.preventDefault();
      this._closeContextMenu();
      this._dropdownOpen = false;
    } else if (this._sheetOpen) {
      e.stopPropagation();
      e.preventDefault();
      this.closeSheet();
    }
  };

  override connectedCallback() {
    super.connectedCallback();
    // composited event bubbles from sibling drawing-canvas through the shared shadow root
    (this.getRootNode() as ShadowRoot | Document).addEventListener('composited', this._onComposited);
    window.addEventListener('resize', this._onResize);
    document.addEventListener('click', this._onDocClick);
    document.addEventListener('pointerdown', this._onDocPointerDown, true);
    document.addEventListener('keydown', this._onDocKeyDown, true);
  }

  override disconnectedCallback() {
    super.disconnectedCallback();
    (this.getRootNode() as ShadowRoot | Document).removeEventListener('composited', this._onComposited);
    this._thumbnailScheduler.cancel();
    window.removeEventListener('resize', this._onResize);
    document.removeEventListener('click', this._onDocClick);
    document.removeEventListener('pointerdown', this._onDocPointerDown, true);
    document.removeEventListener('keydown', this._onDocKeyDown, true);
  }

  @state() private _sheetOpen = false;
  @state() private _sheetY = 0;
  private _sheetDragging = false;
  private _syncingSheet = false;
  private _sheetDragStartY = 0;
  private _sheetDragStartTranslate = 0;
  private _sheetSnapHalf = 0;
  private _sheetSnapFull = 0;
  private _sheetDragTimestamps: { y: number; t: number }[] = [];

  @state() private _contextMenuOpen = false;
  @state() private _contextMenuX = 0;
  @state() private _contextMenuY = 0;
  @state() private _dropdownOpen = false;

  /** The layer id currently in rename mode */
  @state() private _editingLayerId: string | null = null;

  /** The layer id currently being dragged */
  @state() private _draggedLayerId: string | null = null;

  private _dragPointerId: number | null = null;
  private _dragStartY = 0;
  private _dragCurrentY = 0;
  private _dragThreshold = 5;
  private _dragActivated = false;

  /** Track opacity value before drag for undo */
  private _opacityBefore: number | null = null;

  // ── SVG icons ──────────────────────────────

  private _eyeOpen = html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>`;

  private _eyeClosed = html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`;

  private _plusIcon = html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`;

  private _trashIcon = html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>`;

  private _folderIcon = html`<svg class="layer-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M3 6a1 1 0 0 1 1-1h5l2 3h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/></svg>`;
  private _adjustmentIcon = html`<svg class="layer-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/></svg>`;

  private _lockOpen = html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.5-2"/></svg>`;
  private _lockClosed = html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>`;

  // ── Lock transparency toggle ───────────────

  private _toggleAlphaLock(layer: PixelLayer, e: Event) {
    e.stopPropagation();
    this.ctx.setLayerAlphaLocked(layer.id, !layer.alphaLocked);
  }

  // ── Visibility toggle ──────────────────────

  private _toggleVisibility(layer: Layer, e: Event) {
    e.stopPropagation();
    this.ctx.setLayerVisibility(layer.id, !layer.visible);
  }

  // ── Inline rename ──────────────────────────

  private _startRename(layerId: string, e: Event) {
    e.stopPropagation();
    this._editingLayerId = layerId;
  }

  private _commitRename(layerId: string, input: HTMLInputElement) {
    if (this._editingLayerId !== layerId) return;
    const newName = input.value.trim();
    if (newName && newName !== this._getLayerById(layerId)?.name) {
      this.ctx.renameLayer(layerId, newName);
    }
    this._editingLayerId = null;
  }

  private _onRenameKeyDown(layerId: string, e: KeyboardEvent) {
    // Stop all keydown events from reaching the app-level shortcut handler
    // (Backspace/Delete triggers deleteSelection, Ctrl+Z triggers undo, etc.)
    e.stopPropagation();
    if (e.key === 'Enter') {
      this._commitRename(layerId, e.target as HTMLInputElement);
      // The input goes; focus would fall to the page.
      focusEditor(this);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      this._editingLayerId = null;
      focusEditor(this);
    }
  }

  private _onRenameBlur(layerId: string, e: FocusEvent) {
    this._commitRename(layerId, e.target as HTMLInputElement);
  }

  // ── Reorder ────────────────────────────────

  /** Moves a layer a row up or down, into open groups and out again. */
  private _step(layer: Layer, up: boolean, e: Event) {
    e.stopPropagation();
    const { layers } = this.ctx.state, place = stepPlace(layers, layer.id, up);
    if (!place) return;
    // The button pressed loses the focus with the row's move.
    const button = e.currentTarget as HTMLButtonElement | null;
    if (button && this.shadowRoot?.activeElement === button) this._focusAfterMove = { layerId: layer.id, title: button.title, layers };
    this.ctx.moveLayers([layer.id], place);
  }

  private _focusAfterMove: { layerId: string; title: string; layers: readonly Layer[] } | null = null;

  /** Once the moved row is drawn in its new place, focus its button again. */
  private _restoreMoveFocus() {
    const pending = this._focusAfterMove;
    if (!pending || this.ctx.state.layers === pending.layers) return;
    this._focusAfterMove = null;
    const row = this.shadowRoot?.querySelector(`[data-layer-id="${pending.layerId}"]`);
    row?.querySelector<HTMLButtonElement>(`.reorder-btn[title="${pending.title}"]`)?.focus();
  }

  // ── Pointer-based reorder ─────────────────

  private _onReorderPointerDown(layer: Layer, e: PointerEvent) {
    if (e.button !== 0) return;
    // A control in the row (the opacity slider, say) has a drag of its own.
    if ((e.composedPath()[0] as Element).closest?.('input, select, button, textarea')) return;
    this._draggedLayerId = layer.id;
    this._dragPointerId = e.pointerId;
    this._dragStartY = e.clientY;
    this._dragCurrentY = e.clientY;
    this._dragActivated = false;
    this._dragTarget = e.currentTarget as HTMLElement;
  }

  private _dragTarget: HTMLElement | null = null;

  private _onReorderPointerMove(e: PointerEvent) {
    if (this._dragPointerId !== e.pointerId || !this._draggedLayerId) return;
    this._dragCurrentY = e.clientY;

    if (!this._dragActivated) {
      if (Math.abs(this._dragCurrentY - this._dragStartY) < this._dragThreshold) return;
      this._dragActivated = true;
      if (this._dragTarget) {
        this._dragTarget.setPointerCapture(e.pointerId);
      }
    }

    this._clearDropIndicators();
    const rows = this.shadowRoot?.querySelectorAll('.layer-row');
    if (!rows) return;

    for (const row of rows) {
      const rect = (row as HTMLElement).getBoundingClientRect();
      if (this._dragCurrentY >= rect.top && this._dragCurrentY <= rect.bottom) {
        const midY = rect.top + rect.height / 2;
        if (this._dragCurrentY < midY) {
          row.classList.add('drop-above');
        } else {
          row.classList.add('drop-below');
        }
        break;
      }
    }
  }

  private _onReorderPointerUp(e: PointerEvent) {
    if (this._dragPointerId !== e.pointerId) return;

    const draggedId = this._draggedLayerId;
    if (!draggedId || !this._dragActivated) {
      this._clearDragState();
      return;
    }

    const rows = this.shadowRoot?.querySelectorAll('.layer-row');
    if (!rows) {
      this._clearDragState();
      return;
    }

    let targetId: string | null = null;
    let dropAbove = false;

    for (const row of rows) {
      const rect = (row as HTMLElement).getBoundingClientRect();
      if (this._dragCurrentY >= rect.top && this._dragCurrentY <= rect.bottom) {
        targetId = (row as HTMLElement).dataset.layerId ?? null;
        const midY = rect.top + rect.height / 2;
        dropAbove = this._dragCurrentY < midY;
        break;
      }
    }

    if (targetId && targetId !== draggedId) this.ctx.moveLayers([draggedId], this._placeBeside(targetId, dropAbove));

    this._clearDragState();
  }

  /** The place above or below a row: below an open group's it is the top in that. */
  private _placeBeside(id: string, above: boolean): Place {
    const { layers } = this.ctx.state, layer = this._getLayerById(id), parent = layer?.parent ?? null;
    if (above) return { parent, above: id };
    if (layer?.kind === 'group' && !layer.closed) return { parent: id, above: layers.filter(l => l.parent === id).at(-1)?.id ?? null };
    const beside = layers.filter(l => (l.parent ?? null) === parent);
    return { parent, above: beside[beside.findIndex(l => l.id === id) - 1]?.id ?? null };
  }

  private _onReorderPointerCancel(_e: PointerEvent) {
    this._clearDragState();
  }

  private _clearDropIndicators() {
    const rows = this.shadowRoot?.querySelectorAll('.layer-row');
    rows?.forEach(row => row.classList.remove('drop-above', 'drop-below'));
  }

  private _clearDragState() {
    this._draggedLayerId = null;
    this._dragPointerId = null;
    this._dragActivated = false;
    this._dragTarget = null;
    this._clearDropIndicators();
  }

  // ── Mobile bottom sheet ─────────────────────

  openSheet() {
    this._sheetSnapFull = 0;
    this._sheetY = 0;
    this._sheetOpen = true;
    this.updateComplete.then(() => this._measureSnaps());
  }

  private _measureSnaps() {
    const sheet = this.shadowRoot?.querySelector('.sheet') as HTMLElement;
    const h = sheet ? sheet.offsetHeight : window.innerHeight * 0.9;
    this._sheetSnapHalf = Math.floor(h * 0.5);
  }

  closeSheet() {
    this._sheetOpen = false;
    this._sheetY = 0;
    if (!this._syncingSheet && this.ctx?.state.layersPanelOpen) {
      this.ctx.toggleLayersPanel();
    }
  }

  private _onResize = () => {
    if (this._sheetOpen && !this._sheetDragging) {
      this._recalcSnapPoints();
    }
  };

  private _recalcSnapPoints() {
    const sheet = this.shadowRoot?.querySelector('.sheet') as HTMLElement;
    const h = sheet ? sheet.offsetHeight : window.innerHeight * 0.9;
    const oldSnapHalf = this._sheetSnapHalf;
    this._sheetSnapFull = 0;
    this._sheetSnapHalf = Math.floor(h * 0.5);
    if (oldSnapHalf > 0) {
      if (this._sheetY === oldSnapHalf) {
        this._sheetY = this._sheetSnapHalf;
      } else if (this._sheetY === this._sheetSnapFull) {
        // already correct
      } else {
        const distToHalf = Math.abs(this._sheetY - this._sheetSnapHalf);
        const distToFull = Math.abs(this._sheetY - this._sheetSnapFull);
        this._sheetY = distToHalf < distToFull ? this._sheetSnapHalf : this._sheetSnapFull;
      }
    }
  }

  private _onSheetHandlePointerDown(e: PointerEvent) {
    this._sheetDragging = true;
    this._sheetDragStartY = e.clientY;
    this._sheetDragStartTranslate = this._sheetY;
    this._sheetDragTimestamps = [{ y: e.clientY, t: Date.now() }];
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  }

  private _onSheetHandlePointerMove(e: PointerEvent) {
    if (!this._sheetDragging) return;
    const dy = e.clientY - this._sheetDragStartY;
    const newY = Math.max(this._sheetSnapFull, this._sheetDragStartTranslate + dy);
    this._sheetY = newY;
    this._sheetDragTimestamps.push({ y: e.clientY, t: Date.now() });
    if (this._sheetDragTimestamps.length > 5) this._sheetDragTimestamps.shift();
  }

  private _onSheetHandlePointerUp(_e: PointerEvent) {
    if (!this._sheetDragging) return;
    this._sheetDragging = false;

    const samples = this._sheetDragTimestamps;
    let velocity = 0;
    if (samples.length >= 2) {
      const last = samples[samples.length - 1];
      const prev = samples[samples.length - 2];
      const dt = last.t - prev.t;
      if (dt > 0) velocity = (last.y - prev.y) / dt;
    }

    const dismissThreshold = window.innerHeight * 0.75;
    if (this._sheetY > dismissThreshold || velocity > 0.5) {
      this.closeSheet();
      return;
    }

    const distToHalf = Math.abs(this._sheetY - this._sheetSnapHalf);
    const distToFull = Math.abs(this._sheetY - this._sheetSnapFull);
    this._sheetY = distToHalf < distToFull ? this._sheetSnapHalf : this._sheetSnapFull;
  }

  private _onSheetHandlePointerCancel(_e: PointerEvent) {
    if (!this._sheetDragging) return;
    this._sheetDragging = false;
    const distToHalf = Math.abs(this._sheetY - this._sheetSnapHalf);
    const distToFull = Math.abs(this._sheetY - this._sheetSnapFull);
    this._sheetY = distToHalf < distToFull ? this._sheetSnapHalf : this._sheetSnapFull;
  }

  // ── Opacity ────────────────────────────────

  private _onOpacityPointerDown(layer: Layer) {
    this._opacityBefore = layer.opacity;
  }

  private _onOpacityInput(layerId: string, e: Event) {
    // Capture the "before" value on the first input event if pointerdown
    // didn't fire (keyboard-driven slider changes skip pointerdown).
    if (this._opacityBefore === null) {
      const layer = this._getLayerById(layerId);
      if (layer) this._opacityBefore = layer.opacity;
    }
    const value = Number((e.target as HTMLInputElement).value) / 100;
    this.ctx.setLayerOpacity(layerId, value);
  }

  private _onOpacityChange(layerId: string, e: Event) {
    const after = Number((e.target as HTMLInputElement).value) / 100;
    const before = this._opacityBefore;
    this._opacityBefore = null;
    if (before !== null && before !== after) {
      this.dispatchEvent(new CustomEvent('commit-opacity', {
        bubbles: true,
        composed: true,
        detail: { layerId, before, after },
      }));
    }
  }

  // ── Context menu ───────────────────────────

  private _onContextMenu(e: MouseEvent, layerId: string) {
    e.preventDefault();
    this._selectLayer(layerId);
    this._contextMenuX = e.clientX;
    this._contextMenuY = e.clientY;
    this._contextMenuOpen = true;
    this._dropdownOpen = false;
  }

  private _closeContextMenu() {
    this._contextMenuOpen = false;
  }

  /** Puts the open menu where it belongs, by the pointer or above its button, but inside the window. */
  private _fitMenu() {
    const menu = this.shadowRoot?.querySelector<HTMLElement>('.menu');
    if (!menu) return;
    // Straight onto the element: the menu is already drawn, and this needs no second render.
    menu.style.left = menu.style.top = '0';
    // Where that is: inside the phone's sheet, which is transformed, `fixed`
    // is relative to the sheet, not the window.
    const { left, top, width, height } = menu.getBoundingClientRect();
    let x = this._contextMenuX, y = this._contextMenuY;
    if (!this._contextMenuOpen) {
      const bar = this.shadowRoot!.querySelector('.action-bar')!.getBoundingClientRect();
      x = bar.right - width;
      y = bar.top - 4 - height;
    }
    menu.style.left = `${Math.max(0, Math.min(x, window.innerWidth - width)) - left}px`;
    menu.style.top = `${Math.max(0, Math.min(y, window.innerHeight - height)) - top}px`;
  }

  // ── Helpers ────────────────────────────────

  private _getLayerById(id: string): Layer | undefined {
    return this.ctx.state.layers.find(l => l.id === id);
  }

  private _selectLayer(id: string) {
    this.ctx.setActiveLayer(id);
  }

  /** Makes the layer the active one; on its thumbnail with Ctrl or Cmd, selects its pixels instead. (On a Mac, Ctrl opens the menu.) */
  private _onRowClick(id: string, e: MouseEvent) {
    const held = IS_MAC ? e.metaKey : e.ctrlKey;
    if (!held || !(e.composedPath()[0] as Element).classList?.contains('layer-thumb')) this._selectLayer(id);
    else this.ctx.selectLayerPixels(id, modeForKeys({ shift: e.shiftKey, alt: e.altKey }) ?? 'new');
  }

  // ── Render ─────────────────────────────────

  override render() {
    if (!this._ctx.value) return html``;

    if (this.ctx.isMobile) {
      return this._renderMobileSheet();
    }

    const { layersPanelOpen } = this.ctx.state;

    if (!layersPanelOpen) {
      return html`
        <div class="panel collapsed">
          <div class="collapsed-strip">
            <button
              class="expand-btn"
              title="Show layers"
              @click=${() => this.ctx.toggleLayersPanel()}
            >&#9654;</button>
            <span class="vertical-label">Layers</span>
          </div>
        </div>
      `;
    }

    return html`
      <div class="panel">
        ${this._renderLayersList()}
      </div>
    `;
  }

  private _renderMobileSheet() {
    const sheetStyle = this._sheetOpen
      ? `transform: translateY(${this._sheetY}px);${this._sheetDragging ? 'transition:none;' : ''}`
      : `transform: translateY(100%);`;

    return html`
      <div
        class="sheet-backdrop ${this._sheetOpen ? 'open' : ''}"
        @click=${() => this.closeSheet()}
      ></div>
      <div
        class="sheet ${this._sheetOpen ? 'open' : ''}"
        style=${sheetStyle}
      >
        <div
          class="sheet-handle"
          @pointerdown=${(e: PointerEvent) => this._onSheetHandlePointerDown(e)}
          @pointermove=${(e: PointerEvent) => this._onSheetHandlePointerMove(e)}
          @pointerup=${(e: PointerEvent) => this._onSheetHandlePointerUp(e)}
          @pointercancel=${(e: PointerEvent) => this._onSheetHandlePointerCancel(e)}
        >
          <div class="sheet-handle-bar"></div>
        </div>
        <div class="sheet-content">
          ${this._renderLayersList()}
        </div>
      </div>
    `;
  }

  private _renderLayersList() {
    const { layers, activeLayerId } = this.ctx.state;
    // Top of the list is the topmost, last in the array. What is in a closed group isn't listed.
    const folded = (layer: Layer): boolean => {
      const group = layers.find(l => l.id === layer.parent);
      return !!group && ((group as GroupLayer).closed === true || folded(group));
    };
    const rows = layers.filter(layer => !folded(layer)).reverse();

    return html`
      <div class="header">
        <span class="header-title">Layers</span>
        <button
          class="collapse-btn"
          title="Hide layers"
          @click=${() => this.ctx.toggleLayersPanel()}
        >&#9664; hide</button>
      </div>

      <div class="layer-list">
        ${repeat(rows, layer => layer.id, layer => this._renderLayerRow(layer, layers, activeLayerId))}
      </div>

      ${this._contextMenuOpen ? html`
        <div class="menu context-menu" @click=${(e: Event) => e.stopPropagation()}>
          ${this._renderCommands()}
        </div>
      ` : nothing}

      ${this._dropdownOpen ? html`
        <div class="menu dropdown-menu" @click=${(e: Event) => e.stopPropagation()}>
          ${this._renderCommands()}
        </div>
      ` : nothing}
      <div class="action-bar">
        <button
          class="action-btn"
          title="Add layer"
          @click=${() => this.ctx.layerCommand('add')}
        >${this._plusIcon} Add</button>
        <button
          class="action-btn"
          title=${LAYER_COMMANDS.delete.refusal(layers, [activeLayerId]) ?? 'Delete layer'}
          ?disabled=${LAYER_COMMANDS.delete.refusal(layers, [activeLayerId]) !== null}
          @click=${() => this.ctx.layerCommand('delete')}
        >${this._trashIcon} Delete</button>
        <button
          class="action-btn"
          title="More actions"
          @click=${(e: Event) => { e.stopPropagation(); this._closeContextMenu(); this._dropdownOpen = !this._dropdownOpen; }}
        >&#8943;</button>
      </div>
    `;
  }

  /** The commands for the active layer, as a menu has them. */
  private _renderCommands() {
    const { layers, activeLayerId } = this.ctx.state, ids = [activeLayerId];
    const run = (command: LayerCommand) => {
      this._closeContextMenu();
      this._dropdownOpen = false;
      this.ctx.layerCommand(command);
    };
    // Only a group can be ungrouped, and that says so.
    const shown = (command: LayerCommand) => command !== 'ungroup' || LAYER_COMMANDS.ungroup.refusal(layers, ids) === null;
    return LAYER_MENU.map((part, i) => html`
      ${i > 0 ? html`<hr />` : nothing}
      ${part.filter(shown).map(command => html`
        <button
          title=${layerCommandTitle(command, layers, ids)}
          ?disabled=${LAYER_COMMANDS[command].refusal(layers, ids) !== null}
          @click=${() => run(command)}
        >${layerCommandLabel(command, layers, ids)}</button>
      `)}
    `);
  }

  private _renderModes(layer: Layer, layers: Layer[]) {
    const item = itemOf(layers, layer.id);
    // Such a group is laid as one layer all the same (`stackTree`).
    const whole = !!item?.base || !!item?.clipped.length;
    const modes: [GroupBlendMode, string][] = [
      ...(layer.kind === 'group' ? [['pass-through', whole ? 'Pass through (as Normal)' : 'Pass through'] as [GroupBlendMode, string]] : []),
      ...Object.entries(BLEND_MODE_LABELS) as [GroupBlendMode, string][],
    ];
    return modes.map(([value, label]) => html`<option value=${value} .selected=${layer.blendMode === value}>${label}</option>`);
  }

  private _renderLayerRow(layer: Layer, layers: Layer[], activeLayerId: string) {
    const isActive = layer.id === activeLayerId;
    const isTop = stepPlace(layers, layer.id, true) === null;
    const isBottom = stepPlace(layers, layer.id, false) === null;
    const item = itemOf(layers, layer.id);
    let depth = 0;
    for (let up = item?.parent; up; up = up.parent) depth++;
    const isEditing = this._editingLayerId === layer.id;

    return html`
      <div
        class="layer-row ${isActive ? 'active' : ''} ${this._draggedLayerId === layer.id ? 'dragging' : ''} ${layer.visible && !isShown(layers, layer.id) ? 'unseen' : ''}"
        style=${depth ? `padding-left: ${8 + 12 * depth}px` : nothing}
        data-layer-id=${layer.id}
        @click=${(e: MouseEvent) => this._onRowClick(layer.id, e)}
        @contextmenu=${(e: MouseEvent) => this._onContextMenu(e, layer.id)}
        @pointerdown=${(e: PointerEvent) => this._onReorderPointerDown(layer, e)}
        @pointermove=${(e: PointerEvent) => this._onReorderPointerMove(e)}
        @pointerup=${(e: PointerEvent) => this._onReorderPointerUp(e)}
        @pointercancel=${(e: PointerEvent) => this._onReorderPointerCancel(e)}
      >
        <div
          class="layer-row-main"
        >
          <button
            class="vis-btn ${layer.visible ? '' : 'hidden'}"
            title=${layer.visible ? 'Hide layer' : 'Show layer'}
            @click=${(e: Event) => this._toggleVisibility(layer, e)}
          >
            ${layer.visible ? this._eyeOpen : this._eyeClosed}
          </button>

          ${item?.base ? html`<span class="clip-mark" title=${`Clipped to ${item.base.layer.name}`}>&#8628;</span>` : nothing}
          ${layer.kind === 'group' ? html`
            <button
              class="fold-btn"
              aria-label=${`Layers in ${layer.name}`}
              aria-expanded=${layer.closed ? 'false' : 'true'}
              title=${layer.closed ? 'Show what is in this group' : 'Fold this group'}
              @click=${(e: Event) => { e.stopPropagation(); this.ctx.setGroupClosed(layer.id, !layer.closed); }}
            >${layer.closed ? '\u25b8' : '\u25be'}</button>
            ${this._folderIcon}
          ` : layer.kind === 'adjustment' ? this._adjustmentIcon : html`<canvas class="layer-thumb" width="48" height="36"
            title=${`${MOD_KEY}click selects this layer's pixels. With Shift it adds them, with Alt it subtracts them.`}></canvas>`}

          ${isEditing
            ? html`<input
                class="layer-name-input"
                aria-label="Layer name"
                .value=${layer.name}
                @keydown=${(e: KeyboardEvent) => this._onRenameKeyDown(layer.id, e)}
                @blur=${(e: FocusEvent) => this._onRenameBlur(layer.id, e)}
                @click=${(e: Event) => e.stopPropagation()}
                ${this._autoFocusDirective()}
              />`
            : html`<span
                class="layer-name"
                @dblclick=${(e: Event) => this._startRename(layer.id, e)}
              >${layer.name}</span>`
          }

          ${this.ctx.isMobile ? html`
            <button
              class="rename-btn"
              title="Rename"
              @click=${(e: Event) => { e.stopPropagation(); this._startRename(layer.id, e); }}
            >
              <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5">
                <path d="M11.5 1.5l3 3L5 14H2v-3L11.5 1.5z"/>
              </svg>
            </button>
          ` : ''}

          ${isPixelLayer(layer) ? html`<button
            class="lock-btn"
            aria-label=${`Lock transparent pixels of ${layer.name}`}
            aria-pressed=${layer.alphaLocked ? 'true' : 'false'}
            title=${layer.alphaLocked ? 'Unlock transparent pixels' : 'Lock transparent pixels'}
            @click=${(e: Event) => this._toggleAlphaLock(layer, e)}
          >
            ${layer.alphaLocked ? this._lockClosed : this._lockOpen}
          </button>` : nothing}

          <div class="reorder-btns">
            <button
              class="reorder-btn"
              title="Move up"
              aria-disabled=${isTop ? 'true' : 'false'}
              @click=${(e: Event) => this._step(layer, true, e)}
            >&#9650;</button>
            <button
              class="reorder-btn"
              title="Move down"
              aria-disabled=${isBottom ? 'true' : 'false'}
              @click=${(e: Event) => this._step(layer, false, e)}
            >&#9660;</button>
          </div>
        </div>

        ${isActive
          ? html`
            <div class="opacity-row">
              <select class="blend-mode-select"
                aria-label=${`Blend mode of ${layer.name}`}
                @change=${(e: Event) => this.ctx.setLayerBlendMode(layer.id, (e.target as HTMLSelectElement).value as GroupBlendMode)}>
                ${this._renderModes(layer, layers)}
              </select>
            </div>
            <div class="opacity-row">
              <input
                type="range"
                min="0"
                max="100"
                aria-label=${`Opacity of ${layer.name}`}
                .value=${String(Math.round(layer.opacity * 100))}
                @pointerdown=${() => this._onOpacityPointerDown(layer)}
                @input=${(e: Event) => this._onOpacityInput(layer.id, e)}
                @change=${(e: Event) => this._onOpacityChange(layer.id, e)}
              />
              <span class="opacity-value">${Math.round(layer.opacity * 100)}%</span>
            </div>
          `
          : nothing}
      </div>
    `;
  }

  /**
   * Returns a lit directive-like callback that focuses the input
   * after it is rendered. We use updated() instead of a real directive
   * to keep things simple.
   */
  private _autoFocusDirective() {
    // We schedule focus for the next microtask so the element is in the DOM.
    requestAnimationFrame(() => {
      const input = this.shadowRoot?.querySelector<HTMLInputElement>('.layer-name-input');
      if (input) {
        input.focus();
        input.select();
      }
    });
    return nothing;
  }

  // ── Thumbnails ──────────────────────────────

  override willUpdate() {
    // Synchronize reactive sheet state before rendering so opening/closing the
    // panel is included in this update instead of scheduling a second one.
    if (this.ctx?.isMobile && !this._syncingSheet) {
      this._syncingSheet = true;
      if (this.ctx.state.layersPanelOpen && !this._sheetOpen) {
        this.openSheet();
      } else if (!this.ctx.state.layersPanelOpen && this._sheetOpen) {
        this.closeSheet();
      }
      this._syncingSheet = false;
    }
  }

  override updated(changed: Map<string, unknown>) {
    super.updated(changed);
    if (['_contextMenuOpen', '_contextMenuX', '_contextMenuY', '_dropdownOpen'].some(k => changed.has(k))) this._fitMenu();
    this._restoreMoveFocus();

    // Most context changes (a tool, a colour, a brush setting) re-render this
    // panel without touching a layer, so painting thumbnails on every update
    // would downscale every layer for nothing. Only a structural change — a row added,
    // removed, reordered, or rendered for the first time — needs them here;
    // content changes come through the throttled `composited` path instead.
    const layers = this._ctx.value?.state.layers ?? null;
    const rowCount = this.shadowRoot?.querySelectorAll('.layer-thumb').length ?? 0;
    if (layers !== this._lastThumbLayers || rowCount !== this._lastThumbRowCount) {
      this._lastThumbLayers = layers;
      this._lastThumbRowCount = rowCount;
      this._updateThumbnails(true);
    }
  }

  private _lastThumbLayers: readonly unknown[] | null = null;
  private _lastThumbRowCount = -1;

  /**
   * Draws the layer thumbnails. Each is a downscale of a full-size layer, so
   * unless `all` is set (the rows themselves changed) only those whose layer
   * changed are redrawn: the ones active at a content change, and any whose
   * canvas, size, opacity or pixel revision is not what was last drawn.
   */
  private _updateThumbnails(all = false) {
    const layers = this._ctx.value?.state.layers ?? [];
    const thumbnails = this.shadowRoot?.querySelectorAll<HTMLCanvasElement>('.layer-thumb');
    if (!thumbnails) return;
    const revisions = this._revisionSource;
    const touched = this._thumbTouched;
    this._thumbTouched = new Set();

    thumbnails.forEach(thumb => {
      const layer = layers.find(({ id }) => id === thumb.closest<HTMLElement>('[data-layer-id]')?.dataset.layerId);
      if (!layer || !isPixelLayer(layer)) return;
      const key = `${layer.id}|${revisions?.getLayerRevision(layer.id) ?? ''}|${layer.opacity}|${layer.canvas.width}x${layer.canvas.height}|${thumb.width}x${thumb.height}`;
      const drawn = this._thumbDrawn.get(thumb);
      if (!all && revisions && !touched.has(layer.id) && drawn && drawn.canvas === layer.canvas && drawn.key === key) return;
      this._thumbDrawn.set(thumb, { canvas: layer.canvas, key });
      const ctx = thumb.getContext('2d')!;
      ctx.clearRect(0, 0, thumb.width, thumb.height);
      // Mini checkerboard to show transparency
      this._drawMiniCheckerboard(ctx, thumb.width, thumb.height);
      // Scale layer content to thumbnail
      ctx.globalAlpha = layer.opacity;
      ctx.drawImage(layer.canvas, 0, 0, thumb.width, thumb.height);
      ctx.globalAlpha = 1.0;
    });
  }

  private _miniCheckerboardPattern: CanvasPattern | null = null;

  private _drawMiniCheckerboard(ctx: CanvasRenderingContext2D, w: number, h: number) {
    if (!this._miniCheckerboardPattern) {
      const size = 4;
      const tile = document.createElement('canvas');
      tile.width = size * 2;
      tile.height = size * 2;
      const tileCtx = tile.getContext('2d')!;
      tileCtx.fillStyle = '#ffffff';
      tileCtx.fillRect(0, 0, size * 2, size * 2);
      tileCtx.fillStyle = '#e0e0e0';
      tileCtx.fillRect(size, 0, size, size);
      tileCtx.fillRect(0, size, size, size);
      this._miniCheckerboardPattern = ctx.createPattern(tile, 'repeat')!;
    }
    ctx.fillStyle = this._miniCheckerboardPattern;
    ctx.fillRect(0, 0, w, h);
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'layers-panel': LayersPanel;
  }
}
