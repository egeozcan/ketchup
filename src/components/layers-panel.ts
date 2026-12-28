import { LitElement, html, svg, css, nothing } from 'lit';
import { createThrottledScheduler } from '../utils/raf-throttle.js';
import { customElement, property, state } from 'lit/decorators.js';
import { repeat } from 'lit/directives/repeat.js';
import { ContextConsumer } from '@lit/context';
import { drawingContext, type DrawingContextValue } from '../contexts/drawing-context.js';
import { isPixelLayer, type Layer } from '../types.js';
import { ADJUSTMENTS, isFilter } from '../engine/adjustments.js';
import { maskPicture } from '../engine/layer-mask.js';
import { itemOf, stepPlace, type Place } from '../engine/layer-tree.js';
import type { Mask } from '../engine/mask.js';
import { focusEditor, keyIsForEditorOf } from '../utils/focus-editor.js';
import { markDismissingPress } from '../utils/dismissing-press.js';
import { fitMenu } from '../utils/fit-menu.js';
import { moveInMenu } from '../utils/menu-keys.js';
import { IS_MAC } from '../utils/platform.js';
import { MAX_NAME_LENGTH } from '../utils/project-contents.js';
import { modeForKeys } from '../tools/selection-options.js';
import {
  LAYER_COMMANDS, layerCommandForKey, layerCommandLabel, layerCommandRefusal, layerCommandTitle, layerMenu, maskCommandFor, type LayerCommand,
} from './layer-commands.js';
import { LayerDrag, listScrolls, ROW_BUTTONS, type Drop } from './layer-drag.js';
import { adjustmentIcon, FILTER_INSET, insetOf, layerRowStyles, MASK_ALONE_ENDS, renderLayerRow, type LayerListLook, type LayerRowHost } from './layer-row.js';

const icon = (body: ReturnType<typeof svg>) => svg`
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

const more = icon(svg`<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>`);
const done = icon(svg`<path d="M5 12.5l5 5 9-11"/>`);

/** The commands that have a button below the list: with a word under it on the phone, where there are no tooltips. */
const BUTTONS: Partial<Record<LayerCommand, { word: string; icon: ReturnType<typeof icon> }>> = {
  'add': { word: 'Add', icon: icon(svg`<path d="M12 5v14M5 12h14"/>`) },
  'group': { word: 'Group', icon: icon(svg`<path d="M3 6a1 1 0 0 1 1-1h5l2 3h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/>`) },
  'add-mask': { word: 'Mask', icon: icon(svg`<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="12" cy="12" r="3.5"/>`) },
  'merge': { word: 'Merge', icon: icon(svg`<path d="M12 3v11M7 9.5l5 5 5-5M5 20h14"/>`) },
  'duplicate': { word: 'Duplicate', icon: icon(svg`<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>`) },
  'delete': { word: 'Delete', icon: icon(svg`<path d="M3 6h18M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>`) },
};

/** The bar's buttons, but for that with the adjustments, and those it has while layers are being chosen. */
const BAR: readonly LayerCommand[] = ['add', 'group', 'add-mask', 'delete'];
const CHOOSING_BAR: readonly LayerCommand[] = ['group', 'merge', 'duplicate', 'delete'];

const ADD_ADJUSTMENT = 'Add an adjustment or filter';

/** What is said when layers have been moved: where they are now. */
function whereMoved(before: readonly Layer[], after: readonly Layer[], ids: readonly string[]): string {
  // The topmost is in none of the others.
  const id = ids.at(-1)!, was = itemOf(before, id), now = itemOf(after, id);
  if (!was || !now) return '';
  const from = was.parent?.layer, to = now.parent?.layer;
  // (What lies on a layer lies on its filters, too.)
  const beside = after.filter(layer => layer.parent === to?.id && (layer === now.layer || !(ids.includes(layer.id) || (isFilter(layer) && layer.clipped && !isFilter(now.layer)))));
  const below = beside[beside.indexOf(now.layer) - 1];
  const where = from?.id !== to?.id ? (to ? `in ${to.name}` : `out of ${from!.name}`)
    : below ? `above ${below.name}` : to ? `at the bottom of ${to.name}` : 'at the bottom';
  const base = now.base?.layer, onBase = isFilter(now.layer) ? 'working on' : 'clipped to';
  const clipping = base && base.id !== was.base?.layer.id ? `, ${onBase} ${base.name}` : was.base && !base ? ', no longer clipped' : '';
  return `${ids.length > 1 ? `${ids.length} layers` : now.layer.name}, now ${where}${clipping}`;
}

@customElement('layers-panel')
export class LayersPanel extends LitElement {
  static override styles = [layerRowStyles, css`
    :host {
      display: flex;
      flex-direction: column;
      font-family: system-ui, -apple-system, sans-serif;
      font-size: 0.8125rem;
      color: #ddd;
      -webkit-user-select: none;
      user-select: none;
      -webkit-touch-callout: none;
    }

    .sr-only {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }

    /* ── Panel (expanded) ─────────────────────── */
    .panel {
      display: flex;
      flex-direction: column;
      flex: 1;
      overflow: hidden;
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
      min-height: 0;
      overflow-y: auto;
      overflow-x: hidden;
      overscroll-behavior: contain;
      scrollbar-width: thin;
      scrollbar-color: #555 transparent;
    }

    /* Nothing that is drawn while a row is dragged makes it longer. */
    .rows {
      position: relative;
      overflow: hidden;
    }

    /* Where what is dragged would go, as far in as it will be there. */
    .drop-line {
      position: absolute;
      right: 0;
      z-index: 2;
      height: 2px;
      margin-top: -1px;
      background: #5b8cf7;
      pointer-events: none;
    }

    .drop-line::before {
      content: '';
      position: absolute;
      top: -3px;
      left: -4px;
      box-sizing: border-box;
      width: 8px;
      height: 8px;
      border: 2px solid #5b8cf7;
      border-radius: 50%;
      background: #2c2c2c;
    }

    /* ── Action bar ────────────────────────────── */
    .action-bar {
      display: flex;
      justify-content: space-evenly;
      padding: 4px 2px;
      border-top: 1px solid #444;
      flex-shrink: 0;
    }

    .action-btn {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      box-sizing: border-box;
      min-width: 32px;
      height: 28px;
      border: none;
      border-radius: 6px;
      background: transparent;
      color: #bbb;
      cursor: pointer;
      font-size: 0.6875rem;
      padding: 0 6px;
      font-family: inherit;
      transition: background 0.15s ease, color 0.15s ease;
    }

    .action-btn[aria-expanded='true'] {
      background: #444;
      color: #fff;
    }

    /* (By touch it would stay after the tap.) */
    @media (hover: hover) {
      .action-btn:hover:not([aria-disabled='true']) {
        background: #444;
        color: #fff;
      }
    }

    /* Not :disabled, or the keyboard would lose its place. */
    .action-btn[aria-disabled='true'] {
      opacity: 0.3;
      cursor: default;
    }

    .action-btn svg {
      width: 16px;
      height: 16px;
    }

    .caption {
      display: none;
    }

    [data-command='done'] .caption {
      display: inline;
    }

    .touch .action-bar {
      padding: 4px 4px calc(4px + env(safe-area-inset-bottom));
    }

    .touch .action-btn {
      flex: 1;
      flex-direction: column;
      gap: 3px;
      height: 48px;
      padding: 0;
    }

    .touch .action-btn svg {
      width: 20px;
      height: 20px;
    }

    .touch .caption {
      display: inline;
    }

    /* ── Menus ─────────────────────────────────── */
    /* The context menu and those of the bar's buttons, put in place by _fitMenu. */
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
      column-gap: 0;
    }

    .menu .menu-heading {
      break-after: avoid;
    }

    .menu button {
      break-inside: avoid;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 24px;
      width: 100%;
      min-height: 28px;
      padding: 4px 14px;
      border: none;
      background: transparent;
      color: #ddd;
      font-size: 0.8125rem;
      font-family: inherit;
      text-align: left;
      white-space: nowrap;
      cursor: pointer;
    }

    .menu button:focus {
      outline: none;
    }

    .menu button:hover,
    .menu button:focus-visible {
      background: #5b8cf7;
      color: #fff;
    }

    .menu button[aria-disabled='true'] {
      background: none;
      color: #777;
      cursor: default;
    }

    .menu button[aria-disabled='true']:focus-visible {
      background: #3a3a3a;
    }

    .menu kbd {
      color: #999;
      font: inherit;
      font-size: 0.75rem;
    }

    .menu button:hover kbd,
    .menu button:focus-visible kbd {
      color: inherit;
    }

    .menu [aria-disabled='true'] kbd {
      visibility: hidden;
    }

    .touch .menu button {
      min-height: 40px;
    }

    /* The sidebar of a wide touch screen: a tablet, or a phone on its side. */
    @media (pointer: coarse) {
      .panel .action-btn,
      .panel .menu button {
        min-height: 36px;
      }
    }

    .refusal {
      flex-shrink: 0;
      padding: 8px 12px;
      border-top: 1px solid #444;
      background: #4a3a20;
      color: #ffe2b0;
    }

    .menu-heading {
      padding: 6px 12px 2px;
      color: #999;
      font-size: 0.6875rem;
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

    /* Only the list in it scrolls, so that its buttons stay in reach. */
    .sheet-content {
      display: flex;
      flex: 1;
      flex-direction: column;
      min-height: 0;
    }
  `];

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

  private _onDocClick = () => this._closeMenus();

  private _onDocPointerDown = (e: PointerEvent) => {
    if (this._menuOpen && !e.composedPath().includes(this)) markDismissingPress(e);
  };

  private _onDocKeyDown = (e: KeyboardEvent) => {
    // A layer name being edited takes its own Escape.
    if (e.key !== 'Escape' || this._editingLayerId || !keyIsForEditorOf(this, e)) return;
    // Seen first (capture) and kept from the app, which would take it to
    // cancel a float as well: a drag, a menu, the marks and the phone's sheet
    // end, one at a time.
    if (this._drag.moving) this._drag.cancel();
    else if (this._menuOpen) this._closeMenus(true);
    // (Typed text is nearer to hand than the marks.)
    else if (this._marks && !(e.composedPath()[0] instanceof HTMLTextAreaElement)) this._endMarking();
    else if (this._sheetOpen) this.closeSheet();
    else return;
    e.stopPropagation();
    // Nor (preventDefault) a host dialog's close request.
    e.preventDefault();
  };

  /** What it is in while it is anywhere (it can't be asked for once it has left). */
  private _root: ShadowRoot | Document | null = null;

  override connectedCallback() {
    super.connectedCallback();
    // composited event bubbles from sibling drawing-canvas through the shared shadow root
    this._root = this.getRootNode() as ShadowRoot | Document;
    this._root.addEventListener('composited', this._onComposited);
    window.addEventListener('resize', this._onResize);
    document.addEventListener('click', this._onDocClick);
    document.addEventListener('pointerdown', this._onDocPointerDown, true);
    document.addEventListener('keydown', this._onDocKeyDown, true);
  }

  override disconnectedCallback() {
    super.disconnectedCallback();
    this._root?.removeEventListener('composited', this._onComposited);
    this._thumbnailScheduler.cancel();
    this._listObserver?.disconnect();
    this._observedList = null;
    this._drag.cancel();
    this._closeMenus();
    this._sayRefusal('');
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

  /**
   * Whether a drawing has more to it than plain layers: a small picture and
   * few buttons a row then, so that what is deep in it keeps room for a name.
   * (The app says so, which gives the panel its width. The phone's sheet has
   * room enough.)
   */
  @property({ type: Boolean }) compact = false;

  @state() private _contextMenuOpen = false;
  @state() private _contextMenuX = 0;
  @state() private _contextMenuY = 0;
  @state() private _dropdownOpen = false;
  @state() private _adjustmentsOpen = false;

  /** The layer id currently in rename mode */
  @state() private _editingLayerId: string | null = null;

  /** The layers that are marked besides or instead of the active one, for the commands and for dragging. */
  @state() private _marks: ReadonlySet<string> | null = null;
  /** Set while presses on rows mark them ("Select layers"). */
  @state() private _choosing = false;
  /** The layer that was active when marking began; another ends it. */
  private _markedFrom: string | null = null;

  /** What is spoken of what can only be seen. */
  @state() private _status = '';
  /** Why a command can't be used, on the phone, where the sheet covers what the drawing would say. */
  @state() private _refusal = '';
  private _refusalTimer = 0;

  // ── Inline rename ──────────────────────────

  /** Whether the name was a button with the keyboard's focus, which it gets back. */
  private _renamedByKey = false;

  private _startRename(layerId: string, byKey = false) {
    this._editingLayerId = layerId;
    this._renamedByKey = byKey;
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
    if (e.key !== 'Enter' && e.key !== 'Escape') return;
    // Enter would go on to press what gets the focus, and Escape to a host's dialog.
    e.preventDefault();
    if (e.key === 'Enter') this._commitRename(layerId, e.target as HTMLInputElement);
    else this._editingLayerId = null;
    // The input goes; focus would fall to the page.
    if (this._renamedByKey) void this.updateComplete.then(() => this._focusName(layerId));
    else focusEditor(this);
  }

  private _onRenameBlur(layerId: string, e: FocusEvent) {
    this._commitRename(layerId, e.target as HTMLInputElement);
  }

  // ── Moving layers ──────────────────────────

  /** A move the app has been asked for, and the button it was asked with, if that has the focus. */
  private _moved: { ids: readonly string[]; before: readonly Layer[]; button?: string } | null = null;

  private _move(ids: readonly string[], place: Place, button?: string) {
    this._moved = { ids, before: this.ctx.state.layers, button };
    // Where nothing moves, a later change of the stack isn't this one.
    if (!this.ctx.moveLayers(ids, place)) this._moved = null;
  }

  /** Moves a layer a row up or down, into open groups and out again. */
  private _step(id: string, up: boolean, e: Event) {
    const place = stepPlace(this.ctx.state.layers, id, up), button = e.currentTarget as HTMLButtonElement | null;
    // The button pressed loses the focus with the row's move.
    if (place) this._move([id], place, button && this.shadowRoot?.activeElement === button ? button.title : undefined);
  }

  /** Once a moved row is drawn in its new place, its button is focused again. */
  private _afterMove() {
    const moved = this._moved;
    if (!moved || this.ctx.state.layers === moved.before) return;
    this._moved = null;
    const row = this._rowOf(moved.ids[0]);
    if (!row) return;
    if (moved.button) row.querySelector<HTMLButtonElement>(`.reorder-btn[title="${moved.button}"]`)?.focus({ preventScroll: true });
    this._scrollTo(row);
  }

  private _drag = new LayerDrag({
    layers: () => this.ctx.state.layers,
    list: () => this._list,
    idsFor: id => this._idsFor(id),
    dropLayers: (ids, place) => this._move(ids, place),
    openGroup: id => this.ctx.setGroupClosed(id, false),
    requestUpdate: () => this.requestUpdate(),
  });

  private _onListPointerUp = (e: PointerEvent) => {
    this._drag.onPointerUp(e);
    this._leaveName();
  };

  // ── Marking several ────────────────────────

  /** The marked layers, or null without any: what a command, by shortcut too, is for instead of the active one. */
  get markedLayers(): readonly string[] | null {
    const marks = this._marks;
    return marks && this.ctx.state.layers.filter(({ id }) => marks.has(id)).map(({ id }) => id);
  }

  /** What a command is for that a row was used for: all that are marked with it, or it alone. */
  private _idsFor(id: string): readonly string[] {
    return this._marks?.has(id) ? this.markedLayers! : [id];
  }

  private get _commandIds(): readonly string[] {
    return this.markedLayers ?? [this.ctx.state.activeLayerId];
  }

  private _mark(ids: Iterable<string>) {
    const marks = new Set(ids), active = this.ctx.state.activeLayerId;
    this._markedFrom = active;
    // The active one alone is what there is without marks.
    this._marks = this._choosing || marks.size > (marks.has(active) ? 1 : 0) ? marks : null;
  }

  private _toggleMark(id: string) {
    const marks = new Set(this._marks ?? [this.ctx.state.activeLayerId]);
    if (!marks.delete(id) || !this._marks) marks.add(id);
    this._mark(marks);
  }

  /** Marks the rows from the active one to this one, or this one alone if that isn't listed. */
  private _markTo(id: string, also: Iterable<string>) {
    const rows = this._rows.map(layer => layer.id), to = rows.indexOf(id), from = rows.indexOf(this.ctx.state.activeLayerId);
    this._mark([...also, ...rows.slice(Math.min(from < 0 ? to : from, to), Math.max(from, to) + 1)]);
  }

  /** By key, the focus goes on to the rows, and back to where it came from at the end. */
  private _startChoosing(byKey: boolean) {
    this._choosing = true;
    this._mark(this._commandIds);
    if (byKey) void this.updateComplete.then(() => this._focusName(this.ctx.state.activeLayerId));
  }

  private _stopChoosing(byKey: boolean) {
    this._endMarking();
    if (byKey) void this.updateComplete.then(() => this.shadowRoot?.querySelector<HTMLElement>('.more-btn')?.focus());
  }

  private _endMarking() {
    this._marks = this._markedFrom = null;
    this._choosing = false;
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
    // A phone that is turned, or whose keyboard comes for a name.
    const row = this._ctx.value && this._rowOf(this._editingLayerId ?? this.ctx.state.activeLayerId);
    if (row) this._scrollTo(row);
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

  // ── Menus ──────────────────────────────────

  private get _menuOpen(): boolean {
    return this._contextMenuOpen || this._dropdownOpen || this._adjustmentsOpen;
  }

  /** Whether the open menu was opened by key: the focus goes back to where that was. */
  private _menuByKey = false;

  private _onContextMenu(id: string, e: MouseEvent) {
    e.preventDefault();
    // A long press by touch is a hold here (LayerDrag), and the ⋯ menu has all of it. (Not every browser says what an event was made with.)
    if (((e as PointerEvent).pointerType || this._drag.pressedWith) === 'touch') return;
    if (!this._marks?.has(id)) {
      this._endMarking();
      this._selectLayer(id);
    }
    this._contextMenuX = e.clientX;
    this._contextMenuY = e.clientY;
    this._showMenu('context', e.button !== 2 && !e.ctrlKey);
  }

  private _showMenu(which: 'context' | 'dropdown' | 'adjustments', byKey: boolean) {
    this._contextMenuOpen = which === 'context';
    this._dropdownOpen = which === 'dropdown';
    this._adjustmentsOpen = which === 'adjustments';
    this._menuByKey = byKey;
    void this.updateComplete.then(() => this._menuItems[0]?.focus({ preventScroll: true }));
  }

  private get _menuItems(): HTMLButtonElement[] {
    return [...this.shadowRoot?.querySelectorAll<HTMLButtonElement>('.menu button') ?? []];
  }

  private _closeMenus(restoreFocus = false) {
    if (!this._menuOpen) return;
    const back = this._contextMenuOpen ? '.active .layer-name' : '.action-bar [aria-expanded="true"]';
    const from = this.shadowRoot?.querySelector<HTMLElement>(back);
    this._contextMenuOpen = this._dropdownOpen = this._adjustmentsOpen = false;
    if (!restoreFocus) return;
    if (this._menuByKey) from?.focus();
    else focusEditor(this);
  }

  private _onMenuKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Tab') {
      // On from where it was opened, since the item goes.
      this._menuByKey = true;
      this._closeMenus(true);
      return;
    }
    // The shortcuts it shows are the app's, and work in it too.
    if (layerCommandForKey(e, [], [])) this._closeMenus(true);
    else moveInMenu(e, this._menuItems);
  };


  /** Puts the open menu where it belongs: by the pointer or above its button. */
  private _fitMenu() {
    const menu = this.shadowRoot?.querySelector<HTMLElement>('.menu');
    if (!menu) return;
    // In a low window it goes on beside itself: nobody would see that it scrolls,
    // least of all where a heading's items begin below.
    for (const columns of [1, 2, 3]) {
      menu.style.columnCount = columns > 1 ? `${columns}` : '';
      if (menu.scrollHeight <= menu.clientHeight && menu.scrollWidth <= menu.clientWidth) break;
    }
    fitMenu(menu, (width, height) => {
      if (this._contextMenuOpen) return { x: this._contextMenuX, y: this._contextMenuY };
      const bar = this.shadowRoot!.querySelector('.action-bar')!.getBoundingClientRect();
      const button = this.shadowRoot!.querySelector('.action-bar [aria-expanded="true"]')?.getBoundingClientRect();
      return { x: this._adjustmentsOpen && button ? (button.left + button.right - width) / 2 : bar.right - width, y: bar.top - 4 - height };
    });
  }

  /** Does a command, with the marked layers or else the active one, or says why it can't be done. */
  private _run(command: LayerCommand, ids = this._commandIds) {
    const refusal = layerCommandRefusal(command, this.ctx.state.layers, ids);
    // The phone's sheet covers what the drawing says.
    const covered = refusal !== null && this.ctx.isMobile;
    this._sayRefusal(covered ? refusal : '');
    if (!covered) this.ctx.layerCommand(command, ids);
  }

  private _sayRefusal(refusal: string) {
    clearTimeout(this._refusalTimer);
    this._refusal = refusal;
    if (!refusal) return;
    this._status = refusal;
    this._refusalTimer = window.setTimeout(() => { this._refusal = ''; }, 5000);
  }

  // ── The list ───────────────────────────────

  private get _list(): HTMLElement | null {
    return this.shadowRoot?.querySelector<HTMLElement>('.layer-list') ?? null;
  }

  private _rowOf(id: string): HTMLElement | undefined {
    return [...this._list?.querySelectorAll<HTMLElement>('.layer-row') ?? []].find(row => row.dataset.layerId === id);
  }

  /** What is listed, from the top: the last in the array first, and not what is in a closed group. */
  private get _rows(): Layer[] {
    const { layers } = this.ctx.state;
    const isFolded = (layer: Layer): boolean => {
      for (let up = itemOf(layers, layer.id)?.parent; up; up = up.parent) if (up.layer.kind === 'group' && up.layer.closed) return true;
      return false;
    };
    return layers.filter(layer => !isFolded(layer)).reverse();
  }

  /** Scrolls the list, and nothing around it, until a row can be seen. */
  private _scrollTo(row: HTMLElement) {
    const list = this._list;
    if (!list) return;
    const { top, bottom } = list.getBoundingClientRect(), box = row.getBoundingClientRect();
    if (box.top < top) list.scrollTop -= top - box.top;
    else if (box.bottom > bottom) list.scrollTop += Math.min(box.bottom - bottom, box.top - top);
  }

  private _listObserver: ResizeObserver | null = null;
  private _observedList: HTMLElement | null = null;

  /** Has the list know whether there is more in it than it shows: a finger scrolls it then. */
  private _watchList() {
    const list = this._list;
    if (typeof ResizeObserver === 'undefined' || list === this._observedList) return;
    this._listObserver?.disconnect();
    this._observedList = list;
    if (!list) return;
    this._listObserver = new ResizeObserver(() => list.classList.toggle('scrolls', listScrolls(list)));
    for (const el of [list, list.querySelector('.rows')!]) this._listObserver.observe(el);
  }

  // ── Helpers ────────────────────────────────

  private _getLayerById(id: string): Layer | undefined {
    return this.ctx.state.layers.find(l => l.id === id);
  }

  private _selectLayer(id: string) {
    this.ctx.setActiveLayer(id);
  }

  private _focusName(id: string | undefined) {
    if (id !== undefined) this._rowOf(id)?.querySelector<HTMLElement>('.layer-name')?.focus();
  }

  /** Has the button that opens an adjustment's editor take the keyboard's focus, if it is there. */
  focusAdjustment(id: string): boolean {
    const button = this._rowOf(id)?.querySelector<HTMLElement>('.adjust-btn');
    button?.focus();
    return !!button && this.shadowRoot!.activeElement === button;
  }

  /** A press on a name or a picture, buttons for the keyboard's sake, leaves the keys with the drawing. */
  private _leaveName() {
    if (this.shadowRoot?.activeElement?.matches(ROW_BUTTONS)) focusEditor(this);
  }

  /**
   * Makes the layer the active one, and on one of the two pictures of a layer
   * with a mask that the one being edited. With Ctrl or Cmd it is marked
   * besides that, or on a picture what that shows is selected; with Shift all
   * rows up to it are marked. (On a Mac, Ctrl opens the menu.)
   */
  private _onRowClick(id: string, e: MouseEvent) {
    // By the path of the press: what it began on may be gone by now, as the picture on a button that has done its work already.
    const path = e.composedPath().filter((node): node is Element => node instanceof Element), control = path.find(node => node.matches('button, input, select'));
    if (control && !control.matches(ROW_BUTTONS)) return;
    // (By key it has no number of clicks.)
    if (e.detail > 0) this._leaveName();
    const held = IS_MAC ? e.metaKey : e.ctrlKey, onMask = !!control?.matches('[data-mask]');
    const how = modeForKeys({ shift: e.shiftKey, alt: e.altKey }) ?? 'new';
    if (held && onMask) this.ctx.selectMask(id, how);
    else if (held && path.some(node => node.matches('[data-pixels]'))) this.ctx.selectLayerPixels(id, how);
    else if (e.shiftKey) this._markTo(id, held || this._choosing ? this._marks ?? [] : []);
    else if (held || this._choosing) this._toggleMark(id);
    else {
      this._endMarking();
      if (control?.matches('.pic-btn')) this.ctx.editMask(id, onMask);
      else this._selectLayer(id);
      // On a phone, where there is no room beside the list, its settings come in place of that.
      const layer = this._getLayerById(id);
      if (this.ctx.isMobile && layer?.kind === 'adjustment' && ADJUSTMENTS.has(layer.adjustment.type)) this.ctx.editAdjustment(id, e.detail === 0);
    }
  }

  /** From a name, the keyboard goes to the others, folds groups and changes the name. */
  private _onNameKeyDown(id: string, e: KeyboardEvent) {
    this._drag.pressedWith = '';
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const rows = this._rows, at = rows.findIndex(layer => layer.id === id), layer = rows[at];
    if (!layer) return;
    const group = layer.kind === 'group' ? layer : null;
    switch (e.key) {
      case 'ArrowUp': this._focusName(rows[at - 1]?.id); break;
      case 'ArrowDown': this._focusName(rows[at + 1]?.id); break;
      case 'Home': this._focusName(rows[0].id); break;
      case 'End': this._focusName(rows.at(-1)!.id); break;
      case 'ArrowLeft':
        if (group && !group.closed) this.ctx.setGroupClosed(id, true);
        else this._focusName(layer.parent);
        break;
      case 'ArrowRight': if (group) this.ctx.setGroupClosed(id, false); break;
      case 'F2': this._startRename(id, true); break;
      default: return;
    }
    // Otherwise arrow keys move the drawing's pixels.
    e.preventDefault();
    e.stopPropagation();
  }

  // ── Render ─────────────────────────────────

  private get _compact(): boolean {
    return this.compact && !this.ctx.isMobile;
  }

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
      <div class="panel ${this._compact ? 'compact' : ''}">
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
        class="sheet touch ${this._sheetOpen ? 'open' : ''}"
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

  private _rowHost(): LayerRowHost {
    return {
      ctx: this.ctx,
      idsFor: id => this._idsFor(id),
      run: (command, id) => this._run(command, this._idsFor(id)),
      runHere: (command, id) => this._run(command, [id]),
      onRowClick: (id, e) => this._onRowClick(id, e),
      onNameKeyDown: (id, e) => this._onNameKeyDown(id, e),
      onContextMenu: (id, e) => this._onContextMenu(id, e),
      startRename: id => this._startRename(id),
      renderRename: layer => html`
        <input
          class="layer-name-input"
          maxlength=${MAX_NAME_LENGTH}
          aria-label="Layer name"
          .value=${layer.name}
          @keydown=${(e: KeyboardEvent) => this._onRenameKeyDown(layer.id, e)}
          @blur=${(e: FocusEvent) => this._onRenameBlur(layer.id, e)}
        />`,
      step: (id, up, e) => this._step(id, up, e),
    };
  }

  private _renderLayersList() {
    const { moving, lifted, drop } = this._drag, { layers } = this.ctx.state, count = this._marks?.size;
    const look: LayerListLook = {
      compact: this._compact, marks: this._marks, choosing: this._choosing, renaming: this._editingLayerId, moving, lifted, into: drop?.into ?? null,
    };
    const host = this._rowHost();

    return html`
      <div class="header">
        <span class="header-title">${count === undefined ? 'Layers' : count === 1 ? '1 layer marked' : `${count} layers marked`}</span>
        <button
          class="collapse-btn"
          title="Hide layers"
          @click=${() => this.ctx.toggleLayersPanel()}
        >&#9664; hide</button>
      </div>

      <div class="layer-list"
        @pointerdown=${this._drag.onPointerDown}
        @pointermove=${this._drag.onPointerMove}
        @pointerup=${this._onListPointerUp}
        @pointercancel=${this._drag.onPointerCancel}
        @click=${this._drag.onClick}
        @touchmove=${this._drag.onTouchMove}
      >
        <div class="rows">
          <div role="list" aria-label="Layers, the topmost first">
            ${repeat(this._rows, layer => layer.id, layer => renderLayerRow(layer, layers, host, look))}
          </div>
          ${drop && drop.into === null ? html`<div class="drop-line" style=${this._lineStyle(drop)}></div>` : nothing}
        </div>
      </div>

      ${this._menuOpen ? html`
        <div class="menu ${this._contextMenuOpen ? 'context-menu' : 'dropdown-menu'}" role="menu" aria-label=${this._adjustmentsOpen ? ADD_ADJUSTMENT : 'Layer commands'}
          @click=${(e: Event) => e.stopPropagation()}
          @contextmenu=${(e: Event) => e.preventDefault()}
          @keydown=${this._onMenuKeyDown}
        >${this._adjustmentsOpen ? this._renderAdjustments() : this._renderCommands()}</div>
      ` : nothing}
      ${this._refusal ? html`<div class="refusal" aria-hidden="true">${this._refusal}</div>` : nothing}
      <div class="action-bar" role="group" aria-label="Layer commands">${this._renderBar()}</div>
      <span class="sr-only" role="status">${this._status}</span>
    `;
  }

  private _renderBar() {
    const { layers } = this.ctx.state, ids = this._commandIds;
    // The mask's button does what its key does: the layer may have one already.
    const commandOf = (shown: LayerCommand, alt = false) => (shown === 'add-mask' ? maskCommandFor(layers, ids, alt) : shown);
    const button = (shown: LayerCommand) => {
      const command = commandOf(shown);
      return html`
        <button class="action-btn" data-command=${shown}
          title=${layerCommandTitle(command, layers, ids) + (command === 'add-mask' && !layerCommandRefusal(command, layers, ids) ? '. With Alt it hides.' : '')}
          aria-label=${layerCommandLabel(command, layers, ids)}
          aria-disabled=${layerCommandRefusal(command, layers, ids) === null ? 'false' : 'true'}
          @click=${(e: MouseEvent) => this._run(commandOf(shown, e.altKey))}
        >${BUTTONS[shown]!.icon}<span class="caption">${BUTTONS[shown]!.word}</span></button>`;
    };
    if (this._choosing) {
      return html`
        ${CHOOSING_BAR.map(button)}
        <button class="action-btn" data-command="done" title="Stop choosing layers (Escape)"
          @click=${(e: MouseEvent) => this._stopChoosing(e.detail === 0)}
        >${done}<span class="caption">Done</span></button>`;
    }
    const menuButton = (which: 'dropdown' | 'adjustments', name: string, title: string, word: string, picture: ReturnType<typeof icon>) => {
      const open = which === 'dropdown' ? this._dropdownOpen : this._adjustmentsOpen;
      return html`
        <button class="action-btn ${name}" title=${title} aria-label=${title} aria-haspopup="menu" aria-expanded=${open ? 'true' : 'false'}
          @keydown=${(e: KeyboardEvent) => {
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
            e.preventDefault();
            e.stopPropagation();
            if (!open) this._showMenu(which, true);
          }}
          @click=${(e: MouseEvent) => {
            e.stopPropagation();
            if (open) this._closeMenus(true);
            else this._showMenu(which, e.detail === 0);
          }}
        >${picture}<span class="caption">${word}</span></button>`;
    };
    return html`
      ${BAR.slice(0, -1).map(button)}
      ${menuButton('adjustments', 'adjustments-btn', ADD_ADJUSTMENT, 'Adjust', adjustmentIcon)}
      ${BAR.slice(-1).map(button)}
      ${menuButton('dropdown', 'more-btn', 'More actions', 'More', more)}`;
  }

  /** What an item of a menu does, once that is closed. */
  private _fromMenu(e: MouseEvent, then: () => void) {
    if (e.detail === 0) this._menuByKey = true;
    this._closeMenus(true);
    then();
  }

  private _renderAdjustments() {
    const part = (heading: string, filters: boolean) => html`
      <div role="group" aria-label=${heading}>
        <div class="menu-heading" aria-hidden="true">${heading}</div>
        ${[...ADJUSTMENTS].filter(([, kind]) => kind.isFilter === filters).map(([type, { label }]) => html`
          <button role="menuitem" tabindex="-1" data-adjustment=${type}
            @click=${(e: MouseEvent) => this._fromMenu(e, () => this.ctx.addAdjustment(type, e.detail === 0))}
          >${label}</button>`)}
      </div>`;
    return [part('Adjustments', false), part('Filters', true)];
  }

  /** The commands for the marked layers or the active one, as a menu has them. */
  private _renderCommands() {
    const { layers, activeLayerId, maskAlone } = this.ctx.state, ids = this._commandIds;
    const label = (command: LayerCommand) => (
      command === 'show-mask' && maskAlone && ids[0] === activeLayerId ? MASK_ALONE_ENDS : layerCommandLabel(command, layers, ids));
    return html`
      ${layerMenu(layers, ids).map((part, i) => html`
        ${i > 0 ? html`<hr />` : nothing}
        ${part.map(command => html`
          <button role="menuitem" tabindex="-1"
            title=${layerCommandRefusal(command, layers, ids) ?? nothing}
            aria-disabled=${layerCommandRefusal(command, layers, ids) === null ? 'false' : 'true'}
            @click=${(e: MouseEvent) => this._fromMenu(e, () => this._run(command))}
          ><span>${label(command)}</span>${
            LAYER_COMMANDS[command].keys && !this.ctx.isMobile ? html`<kbd>${LAYER_COMMANDS[command].keys}</kbd>` : nothing}</button>
        `)}
      `)}
      ${this._dropdownOpen ? html`
        <button role="menuitem" tabindex="-1" title="Press the layers that a command or a drag is for"
          @click=${(e: MouseEvent) => this._fromMenu(e, () => this._startChoosing(e.detail === 0))}
        ><span>Select layers</span></button>` : nothing}
    `;
  }

  /** The line begins where the picture of what goes there will. */
  private _lineStyle({ y, depth, clipped, onClipped }: Drop): string {
    const { top: start, height } = this.shadowRoot!.querySelector('.rows')!.getBoundingClientRect();
    // At the very ends all of it still shows.
    const top = Math.min(Math.max(y - start, 1), height - 1);
    return `top: ${top}px; left: ${36 + insetOf(depth) + (clipped ? 12 : 0) + (onClipped ? FILTER_INSET : 0)}px`;
  }

  // ── Around each update ─────────────────────

  /** The layer whose name, or what of its mask may go, had the keyboard's focus before this update. */
  private _focusedName: string | undefined;

  override willUpdate() {
    if (!this._ctx.value) return;
    const { layers, activeLayerId, layersPanelOpen } = this.ctx.state;
    // Synchronize reactive sheet state before rendering so opening/closing the
    // panel is included in this update instead of scheduling a second one.
    if (this.ctx.isMobile && !this._syncingSheet) {
      this._syncingSheet = true;
      if (layersPanelOpen && !this._sheetOpen) {
        this.openSheet();
      } else if (!layersPanelOpen && this._sheetOpen) {
        this.closeSheet();
      }
      this._syncingSheet = false;
    }
    if (!layersPanelOpen) {
      this._drag.cancel();
      this._closeMenus();
    }
    if ((this._marks || this._choosing) && (!layersPanelOpen || activeLayerId !== this._markedFrom || this.markedLayers!.length < this._marks!.size)) {
      this._endMarking();
    }
    if (this._moved && layers !== this._moved.before) this._status = whereMoved(this._moved.before, layers, this._moved.ids);
    const focused = this.shadowRoot?.activeElement;
    this._focusedName = focused?.matches('.layer-name, .pic-btn:focus-visible, .mask-btns :focus-visible') ? focused.closest<HTMLElement>('.layer-row')?.dataset.layerId : undefined;
  }

  override updated(changed: Map<string, unknown>) {
    super.updated(changed);
    if (!this._ctx.value) return;
    if (['_contextMenuOpen', '_contextMenuX', '_contextMenuY', '_dropdownOpen', '_adjustmentsOpen'].some(k => changed.has(k))) this._fitMenu();
    if (changed.has('_editingLayerId')) {
      const input = this.shadowRoot!.querySelector<HTMLInputElement>('.layer-name-input');
      input?.focus();
      input?.select();
    }
    this._watchList();

    // Most context changes (a tool, a colour, a brush setting) re-render this
    // panel without touching a layer, so painting thumbnails on every update
    // would downscale every layer for nothing. Only a structural change (a row added,
    // removed, reordered, or rendered for the first time) needs them here, and
    // unfolding a group those of the rows that came;
    // content changes come through the throttled `composited` path instead.
    // (An adjustment, which has no picture, is another layer with each step of its sliders.)
    const { layers, activeLayerId } = this.ctx.state, last = this._lastThumbLayers;
    const restacked = layers.length !== last?.length
      || layers.some((layer, i) => layer !== last[i] && !(layer.kind === 'adjustment' && layer.id === last[i].id));
    if (restacked || [...this.shadowRoot!.querySelectorAll<HTMLCanvasElement>('.layer-thumb')].some(thumb => !this._thumbDrawn.has(thumb))) this._updateThumbnails();
    else this._updateMaskThumbnails();
    this._lastThumbLayers = layers;

    // (A mask that comes puts its buttons in the row.)
    const shown = activeLayerId + (this._getLayerById(activeLayerId)?.mask ? ' masked' : '');
    if (shown !== this._shownActive) {
      const row = this._rowOf(activeLayerId);
      if (row) this._scrollTo(row);
      this._shownActive = row && shown;
    }
    this._afterMove();
    // A row that moves in the list, or goes, takes the focus along.
    if (this._focusedName !== undefined && !this.shadowRoot!.activeElement) {
      this._focusName(this._rowOf(this._focusedName) ? this._focusedName : activeLayerId);
    }
    if (restacked) this._drag.aim();
  }

  /** The active layer that the list was last scrolled to, and whether it had a mask. */
  private _shownActive: string | undefined;

  private _lastThumbLayers: readonly Layer[] | null = null;

  /**
   * Draws the layer thumbnails. Each is a downscale of a full-size layer, so
   * only new ones and those whose layer changed are redrawn: the ones active
   * at a content change, and any whose canvas, size, opacity or pixel revision
   * is not what was last drawn.
   */
  private _updateThumbnails() {
    this._updateMaskThumbnails();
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
      if (revisions && !touched.has(layer.id) && drawn && drawn.canvas === layer.canvas && drawn.key === key) return;
      const ctx = thumb.getContext('2d');
      // Refused, as one is where canvases take all there is for them: with the next change, then.
      if (!ctx) return;
      this._thumbDrawn.set(thumb, { canvas: layer.canvas, key });
      ctx.clearRect(0, 0, thumb.width, thumb.height);
      // Mini checkerboard to show transparency
      this._drawMiniCheckerboard(ctx, thumb.width, thumb.height);
      // Scale layer content to thumbnail
      ctx.globalAlpha = layer.opacity;
      ctx.drawImage(layer.canvas, 0, 0, thumb.width, thumb.height);
      ctx.globalAlpha = 1.0;
    });
  }

  /** What each picture of a mask was last drawn from. */
  private _maskDrawn = new WeakMap<HTMLCanvasElement, Mask>();

  /** Draws the pictures of those masks that are others than they show: all that is read of one is a few thousand pixels. */
  private _updateMaskThumbnails() {
    for (const thumb of this.shadowRoot?.querySelectorAll<HTMLCanvasElement>('.mask-thumb') ?? []) {
      const mask = this._getLayerById(thumb.closest<HTMLElement>('[data-layer-id]')?.dataset.layerId ?? '')?.mask?.mask;
      if (!mask || this._maskDrawn.get(thumb) === mask) continue;
      const ctx = thumb.getContext('2d');
      if (!ctx) continue;
      this._maskDrawn.set(thumb, mask);
      ctx.putImageData(maskPicture(mask, thumb.width, thumb.height), 0, 0);
    }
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
