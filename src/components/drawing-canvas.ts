import { LitElement, html, css } from 'lit';
import { customElement, query, state } from 'lit/decorators.js';
import { ContextConsumer } from '@lit/context';
import { drawingContext, type DrawingContextValue } from '../contexts/drawing-context.js';
import type { Point, HistoryEntry, Layer, LayerSnapshot, ShapeType } from '../types.js';
import { isShapeTool } from '../tools/shapes.js';
import { StampStrokeEngine } from '../engine/stamp-stroke.js';
import { blendsInMemory, paintStroke } from '../engine/stroke-buffer-pool.js';
import { stabilizerTimeConstant } from '../engine/stabilizer.js';
import { symmetryTransforms, NO_SYMMETRY, type SymmetryTransform } from '../engine/symmetry.js';
import { drawSymmetricShape, symmetricShapeRegion } from '../tools/symmetric-shapes.js';
import { SymmetryOverlay, usesSymmetry } from './symmetry-overlay.js';
import { blendModeToCompositeOp } from '../engine/types.js';
import type { BrushDescriptor } from '../engine/types.js';
import { tintAlphaMask } from '../engine/canvas-pool.js';
import { createThrottledScheduler } from '../utils/raf-throttle.js';
import { normalizePointerPressure, pointerTilt, pointerTwist } from '../utils/pointer-pressure.js';
import { getDefaultDescriptor } from '../engine/brush-presets.js';
import type { Mask } from '../engine/mask.js';
import { transformSelection } from '../engine/mask-ops.js';
import { planSymmetricFill } from '../tools/symmetric-fill.js';
import { drawSelectionRect } from '../tools/select.js';
import { drawCropOverlay, hitTestCropHandle, parseAspectRatio, constrainCropToRatio, type CropRect, type CropHandle } from '../tools/crop.js';
import { drawText, measureTextBlock, buildFontString, LINE_HEIGHT } from '../tools/text.js';
import { TransformManager } from '../transform/transform-manager.js';
import { HANDLE_CONFIG_TOUCH } from '../transform/transform-types.js';
import { detectContentBounds } from '../transform/transform-math.js';
import { MAX_LAYER_PATCHES } from '../utils/layer-patches.js';
import { createLayerCanvas } from '../utils/canvas-helpers.js';
import { readTileChanges, changedPixelPatch, diffBounds, cropImageData, type PixelRect } from '../utils/image-diff.js';
import { historyByteBudget, historyCost, historyThatFits } from '../utils/history-size.js';
import { focusEditor } from '../utils/focus-editor.js';
import { takeDismissingPress } from '../utils/dismissing-press.js';
import type { DocumentTransform } from '../utils/document-transform.js';
import { symmetryChange, transformSymmetry } from '../utils/document-symmetry.js';
import { exportFileBaseName } from '../utils/export-image.js';
import { OPAQUE_VIEW, sizeViewCanvas, viewBackingSize, viewCanvasSize } from '../utils/view-canvas.js';
import { MAX_ZOOM, fitZoom, minZoom } from '../utils/zoom.js';
import './resize-dialog.js';
import type { ResizeDialog } from './resize-dialog.js';

/**
 * A forced entry for an operation that changed nothing stores one identical
 * pixel twice. Writing it back could only revert later, unrecorded changes to
 * that pixel, so undo/redo skip it.
 */
function isNoOpPatch(entry: Extract<HistoryEntry, { type: 'patch' }>): boolean {
  return entry.before.width === 1 && entry.before.height === 1 && !diffBounds(entry.before, entry.after);
}

function replayPatch(layers: readonly Layer[], entry: Extract<HistoryEntry, { type: 'patch' }>, side: 'before' | 'after') {
  const layer = layers.find(l => l.id === entry.layerId);
  if (!layer || (!entry.parts && isNoOpPatch(entry))) return;
  const ctx = layer.canvas.getContext('2d')!;
  for (const patch of [entry, ...(entry.parts ?? [])]) ctx.putImageData(patch[side], patch.x, patch.y);
}

/** A pointer release at (clientX, clientY), standing in for one that was missed. */
function releasedAt(e: PointerEvent, clientX: number, clientY: number): PointerEvent {
  return {
    pointerId: e.pointerId, pointerType: e.pointerType, isPrimary: e.isPrimary,
    button: 0, buttons: 0, clientX, clientY, pressure: 0,
    tiltX: e.tiltX, tiltY: e.tiltY, twist: e.twist, width: e.width, height: e.height,
    timeStamp: e.timeStamp, altKey: e.altKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey,
    preventDefault: () => e.preventDefault(),
  } as PointerEvent;
}

/** The samples a pointermove stands for, oldest first: its coalesced events where the browser reports them. */
function coalescedSamples(e: PointerEvent): PointerEvent[] {
  const samples = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
  return samples.length > 0 ? samples : [e];
}

@customElement('drawing-canvas')
export class DrawingCanvas extends LitElement {
  static override styles = css`
    :host {
      display: block;
      flex: 1;
      overflow: hidden;
      position: relative;
      background: #3a3a3a;
    }

    canvas {
      display: block;
      touch-action: none;
    }

    #main {
      background: transparent;
      cursor: crosshair;
    }

    :host(.drop-target) #main {
      outline: 3px dashed #4a90d9;
      outline-offset: -3px;
    }

    /* Crop has no keyboard on touch devices, so the commit/cancel actions
       live on the canvas instead of behind Enter/Escape. */
    .crop-actions {
      position: absolute;
      left: 50%;
      bottom: 1rem;
      transform: translateX(-50%);
      display: flex;
      gap: 0.5rem;
      padding: 0.375rem;
      border-radius: 0.625rem;
      background: rgba(30, 30, 30, 0.92);
      border: 1px solid #555;
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.45);
    }

    .crop-actions .hint {
      display: flex;
      align-items: center;
      padding: 0 0.5rem;
      color: #ddd;
      font-size: 0.875rem;
      white-space: nowrap;
    }

    .crop-actions button {
      display: inline-flex;
      align-items: center;
      gap: 0.375rem;
      min-height: 44px;
      padding: 0 0.875rem;
      border: 1px solid #555;
      border-radius: 0.5rem;
      background: #3a3a3a;
      color: #ddd;
      font-family: inherit;
      font-size: 0.875rem;
      cursor: pointer;
      touch-action: manipulation;
    }

    .crop-actions button.apply {
      background: #2f7d32;
      border-color: #3f9e43;
      color: #fff;
    }
  `;

  private _ctx = new ContextConsumer(this, {
    context: drawingContext,
    subscribe: true,
  });

  private get ctx(): DrawingContextValue {
    return this._ctx.value!;
  }

  @query('#main') mainCanvas!: HTMLCanvasElement;
  @query('#preview') previewCanvas!: HTMLCanvasElement;
  @query('resize-dialog') private _resizeDialog!: ResizeDialog;

  private _checkerboardPattern: CanvasPattern | null = null;
  private _resizeObserver: ResizeObserver | null = null;
  private _lastLayers: Layer[] | null = null;
  private _inChildMode = false;
  private _drawing = false;
  private _lastPoint: Point | null = null;
  private _startPoint: Point | null = null;

  // --- Pan state ---
  private _panX = 0;
  private _panY = 0;
  private _panning = false;
  private _panStartX = 0;
  private _panStartY = 0;
  private _panStartOffsetX = 0;
  private _panStartOffsetY = 0;
  private _panPointerId = -1;
  /** The pan `_resizeToFit` last set, and what rounding took off it. */
  private _resizePan = { x: NaN, y: NaN, dx: 0, dy: 0 };

  // --- Move tool state ---
  private _moveTempCanvas: HTMLCanvasElement | null = null;
  private _moveStartPoint: Point | null = null;

  // --- Zoom state ---
  private _zoom = 1;
  private static readonly ZOOM_STEP = 1.1;

  // --- Multi-touch state ---
  private _pointers = new Map<number, { x: number; y: number; type: string }>();
  /** Touches that landed during a pen stroke: a resting palm, ignored until they lift. */
  private _palmPointers = new Set<number>();
  /** The two pointers a pinch is following; when that pair changes it starts afresh. */
  private _pinchPair = '';
  private _pinching = false;
  private _lastPinchDist = 0;
  private _lastPinchMidX = 0;
  private _lastPinchMidY = 0;

  // --- Floating selection / transform state ---
  private _transformManager: TransformManager | null = null;
  /** Inserted content is not present on the layer until commit; lifted content is. */
  private _transformContentMode: 'lifted' | 'inserted' = 'lifted';
  private _clipboard: ImageData | null = null;
  private _clipboardOrigin: Point | null = null;
  private _clipboardRotation = 0;
  /** Our latest write to the system clipboard: whether it got there, once settled. */
  private _systemClipboardWrite: Promise<boolean> | null = null;

  private _engine = new StampStrokeEngine();
  /** The transforms the stroke or shape under way is laid under, as symmetry was when it began. */
  private _strokeSymmetry: SymmetryTransform[] = [];
  /** Where a shape being drawn has got to, to draw its preview again when the view moves. */
  private _shapeEnd: Point | null = null;
  private _symmetryOverlay = new SymmetryOverlay({
    settings: () => this._ctx.value?.state?.symmetry,
    view: () => ({
      zoom: this._zoom, panX: this._panX, panY: this._panY, width: this._vw, height: this._vh,
      docWidth: this._docWidth, docHeight: this._docHeight,
    }),
    available: () => {
      const tool = this._ctx.value?.state?.activeTool;
      return !!tool && usesSymmetry(tool) && !this._transformManager && !this._cropRect && !this._altSampling;
    },
    movable: () => !this.ctx.state.childMode,
    setCentre: (centre) => this.ctx.setSymmetry?.({ centre }),
    changed: () => { this._renderPreview(); this.requestUpdate(); },
  });
  /** The view the guides on the preview canvas were drawn for (SymmetryOverlay.key); '' when none are. */
  private _guidesKey = '';
  private _tintPreviewCanvas: HTMLCanvasElement | null = null;
  /** Viewport-size scratch for compositing the active layer with its float merged in. */
  private _transformViewCanvas: HTMLCanvasElement | null = null;
  private _strokeTintCanvas: HTMLCanvasElement | null = null;
  private _samplingDirty = true;
  /** Coalesces gesture-driven composites into at most one per animation frame. */
  private _compositeScheduler = createThrottledScheduler(() => this._composite(this._compositeContentPending));
  /**
   * Wheel and pinch deliver many events per frame on some devices, and each
   * viewport-change re-renders the navigator and schedules a save; coalesce
   * them to one per frame.
   */
  private _viewportChangeScheduler = createThrottledScheduler(() => this._dispatchViewportChange());
  private _viewportChangePending = false;
  /** A scheduled composite follows a change to layer (or transform) content, not just the view. */
  private _compositeContentPending = false;
  /** Cached mainCanvas bounding rect — avoids a forced layout on every pointer move. */
  private _canvasRect: DOMRect | null = null;
  /** Set when a new stroke starts so the stroke tint scratch canvas is fully cleared once. */
  private _strokeTintNeedsClear = true;
  /** `_tintPreviewCanvas` needs a full copy of the layer before this stroke's first merged frame. */
  private _tintPreviewNeedsCopy = true;
  private _samplingBuffer: HTMLCanvasElement | null = null;
  private _altSampling = false;

  private _lastPointerScreenX = 0;
  private _lastPointerScreenY = 0;
  private _pointerOnCanvas = false;

  /** When and where ✓/✗ last ended a float, to ignore the second press of a double-click. */
  private _floatButtonEnd: { time: number; x: number; y: number } | null = null;
  /**
   * A touch on a tool that acts on a tap (stamp, fill, eyedropper, a new text
   * box), held until the finger lifts: a second finger first makes it a
   * pinch, which must leave nothing behind.
   */
  private _pendingTap: { pointerId: number; down: PointerEvent } | null = null;
  /** A press that closed a popover, with its moves so far: nothing unless it turns into a drag, which then starts from it. */
  private _dismissingPress: { down: PointerEvent; moves: PointerEvent[] } | null = null;
  /** The held tap is being carried out now, after its finger lifted. */
  private _replayingTap = false;

  /** True when the current float was created via paste/drop — Escape discards + deletes layer */
  private _floatIsExternalImage = false;

  // Interaction state
  private _selectionDrawing = false;

  // --- Crop tool state ---
  private _cropRectValue: CropRect | null = null;
  private _cropDragging = false;
  private _cropHandle: CropHandle | null = null;
  private _cropDragOrigin: Point | null = null;
  private _cropRectOrigin: CropRect | null = null;
  /** The text caret before a press inside the text box, restored if it starts a pinch. */
  private _textSelectionBeforePress: [number, number] | null = null;
  /** The rect a new crop drag replaced, restored if that drag turns out to start a pinch. */
  private _cropRectBeforeNew: CropRect | null = null;
  /** Drives the on-canvas Apply/Cancel buttons. */
  @state() private _cropActionsVisible = false;

  private get _cropRect(): CropRect | null {
    return this._cropRectValue;
  }

  private set _cropRect(rect: CropRect | null) {
    this._cropRectValue = rect;
    this._updateCropActions();
  }

  /** Show the crop actions only for a usable rect that is not mid-drag. */
  private _updateCropActions() {
    const rect = this._cropRectValue;
    this._cropActionsVisible =
      rect !== null &&
      !this._cropDragging &&
      this._cropHandle === null &&
      Math.abs(rect.w) >= 1 &&
      Math.abs(rect.h) >= 1;
  }

  // --- Text tool state ---
  private _textEditing = false;
  private _textPosition: Point = { x: 0, y: 0 };
  private _textSelecting = false;
  private _textSelectAnchor = 0;
  private _textAreaEl: HTMLTextAreaElement | null = null;
  private _textCursorVisible = false;
  private _textCursorInterval = 0;

  // --- Document dimension accessors (from context state) ---
  private get _docWidth(): number {
    return this._ctx.value?.state.documentWidth ?? 800;
  }

  private get _docHeight(): number {
    return this._ctx.value?.state.documentHeight ?? 600;
  }

  // --- Public dimension accessors ---
  public getWidth() { return this._docWidth; }
  public getHeight() { return this._docHeight; }
  public invalidateSamplingBuffer() { this._samplingDirty = true; }
  private _fill: { plan: ReturnType<typeof planSymmetricFill>; ctx: CanvasRenderingContext2D; layerId: string } | null = null;
  private _fillTimer?: ReturnType<typeof setTimeout>;
  get fillPending() { return this._fill !== null; }

  private _advanceFill(flush: boolean) {
    const job = this._fill;
    if (!job) return;
    clearTimeout(this._fillTimer);
    const start = performance.now();
    try {
      do {
        const step = job.plan.next();
        if (step.done) {
          this._fill = null;
          const [first, ...parts] = step.value;
          if (first) {
            for (const patch of step.value) job.ctx.putImageData(patch.after, patch.x, patch.y);
            this._pushHistoryEntry({ type: 'patch', layerId: job.layerId, ...first, ...(parts.length ? { parts } : {}) });
            this.composite();
          } else {
            this.dispatchEvent(new Event('fill-pending-change', { bubbles: true, composed: true }));
          }
          return;
        }
      } while (flush || performance.now() - start < 6);
      this._fillTimer = setTimeout(() => this._advanceFill(false), 0);
    } catch (error) {
      this._fill = null;
      this.dispatchEvent(new Event('fill-pending-change', { bubbles: true, composed: true }));
      throw error;
    }
  }

  finishPendingFill() { this._advanceFill(true); }

  /** A pointer is down on the canvas (drawing, dragging, panning or pinching). */
  public isGestureActive() { return this._pointers.size > 0; }

  /**
   * Request a composite on the next animation frame. Use this for anything driven
   * by a continuous gesture (drawing, dragging, panning, zooming) so a burst of
   * pointer/wheel events produces one redraw per frame instead of one per event.
   * Discrete operations (undo, layer edits, commits) should call composite() directly.
   *
   * Pass `contentChanged = false` when no layer pixels changed (pan, zoom, or a
   * stroke still in the engine's buffer): listeners of `composited` then skip
   * redrawing thumbnails and minimaps that would come out the same.
   */
  public scheduleComposite(contentChanged = true) {
    if (contentChanged) {
      this._baseCacheKey = '';
      this._compositeContentPending = true;
    }
    this._compositeScheduler.schedule();
  }

  // --- Transform mode ---

  isTransformActive(): boolean {
    return this._transformManager !== null;
  }

  /**
   * While text is being edited, puts the keyboard back in it (a click on a
   * font control took it away). Returns whether text is being edited.
   */
  focusText(): boolean {
    if (!this._textEditing || !this._textAreaEl) return false;
    this._textAreaEl.focus({ preventScroll: true });
    return true;
  }

  /** Whether a text box is open for typing. */
  isTextEditing(): boolean {
    return this._textEditing;
  }

  /** Puts text still being typed onto its layer (before an export, say). */
  commitPendingText() {
    if (this._textEditing) this._commitText();
  }

  /** True while the text tool holds typed text that is not on a layer yet. */
  hasPendingText(): boolean {
    return this._textEditing && !!this._textAreaEl?.value;
  }

  private _dispatchPendingTextChange() {
    // Heard by drawing-app on this element; not part of the host API.
    this.dispatchEvent(new CustomEvent('pending-text-change', {
      detail: { pending: this.hasPendingText() },
    }));
    // Redo waits while text is typed (see redo()).
    if (this.hasPendingText() !== this._redoHeldByText) {
      this._redoHeldByText = this.hasPendingText();
      this._notifyHistory(false);
    }
  }

  private _redoHeldByText = false;

  enterTransformMode(): void {
    this.finishPendingFill();
    if (this._transformManager) return;
    // The float would hide the crop rectangle, which would stay armed.
    if (this._cropRect) this.cancelCrop();
    const state = this._ctx.value?.state;
    if (!state) return;
    const layer = state.layers.find(l => l.id === state.activeLayerId);
    if (!layer) return;
    const ctx = layer.canvas.getContext('2d')!;

    // No selection — transform entire layer content bounds
    const imageData = ctx.getImageData(0, 0, layer.canvas.width, layer.canvas.height);
    const bounds = detectContentBounds(imageData);
    if (!bounds) return;
    this._captureBeforeDraw();
    const regionData = ctx.getImageData(bounds.x, bounds.y, bounds.w, bounds.h);
    ctx.clearRect(0, 0, layer.canvas.width, layer.canvas.height);
    this._transformContentMode = 'lifted';
    this._transformManager = new TransformManager(
      regionData,
      bounds,
      this.previewCanvas,
      this._zoom,
      { x: this._panX, y: this._panY },
    );
    this.composite();
    this.requestUpdate();
    this._dispatchTransformChange();
    this._notifyHistory();
  }

  getTransformValues(): { x: number; y: number; width: number; height: number; rotation: number; skewX: number; skewY: number; flipH: boolean; flipV: boolean } | null {
    if (!this._transformManager) return null;
    const tm = this._transformManager;
    return {
      x: tm.x, y: tm.y, width: tm.width, height: tm.height,
      rotation: tm.rotation, skewX: tm.skewX, skewY: tm.skewY,
      flipH: tm.flipH, flipV: tm.flipV,
    };
  }

  setTransformValue(key: string, value: number | boolean): void {
    if (!this._transformManager) return;
    const tm = this._transformManager;
    switch (key) {
      case 'x': tm.x = value as number; break;
      case 'y': tm.y = value as number; break;
      case 'width': tm.width = value as number; break;
      case 'height': tm.height = value as number; break;
      case 'rotation': tm.rotation = value as number; break;
      case 'skewX': tm.skewX = value as number; break;
      case 'skewY': tm.skewY = value as number; break;
      case 'flipH': tm.flipH = !tm.flipH; break;
      case 'flipV': tm.flipV = !tm.flipV; break;
    }
    this.composite();
    this.requestUpdate();
    this._dispatchTransformChange();
  }

  commitTransform(): void {
    if (!this._transformManager) return;
    const state = this._ctx.value?.state;
    if (!state) return;
    const layer = state.layers.find(l => l.id === state.activeLayerId);
    if (!layer) return;

    const layerCtx = layer.canvas.getContext('2d')!;
    const isInsertion = this._transformContentMode === 'inserted';
    // Worked out already (a save stored the float merged): the same entry,
    // so the stack matches what is stored.
    const cached = this._floatCommitCache && this._floatCommitCache.key === this._floatCommitKey() ? this._floatCommitCache : null;
    this._floatCommitCache = null;
    let patch: { x: number; y: number; w: number; h: number; before: ImageData } | null = null;
    if (cached) {
      // Nothing to read: the entry is known.
    } else if (isInsertion) {
      const bounds = this._transformManager.getBounds();
      const x = Math.max(0, bounds.x);
      const y = Math.max(0, bounds.y);
      const right = Math.min(this._docWidth, bounds.x + bounds.w);
      const bottom = Math.min(this._docHeight, bounds.y + bounds.h);
      const w = right - x;
      const h = bottom - y;
      if (w > 0 && h > 0) {
        patch = { x, y, w, h, before: layerCtx.getImageData(x, y, w, h) };
      }
    }

    // Always commit the image back to the layer (or add it for an insertion).
    this._transformManager.commit(layer.canvas);

    // The history events below say so: a save may have stored just this.
    this._committingAsPreviewed = !!cached;
    try {
      if (cached) {
        if (cached.entry) this._pushHistoryEntry(cached.entry);
      } else if (isInsertion && patch) {
        const after = layerCtx.getImageData(patch.x, patch.y, patch.w, patch.h);
        const changed = diffBounds(patch.before, after);
        if (changed) {
          this._pushHistoryEntry({
            type: 'patch',
            layerId: layer.id,
            x: patch.x + changed.x,
            y: patch.y + changed.y,
            before: cropImageData(patch.before, changed),
            after: cropImageData(after, changed),
          });
        }
      } else if (this._transformManager.hasChanged() && this._beforeDrawCanvas) {
        const changed = this._readChangedPatch(layerCtx, undefined, true);
        if (changed) this._pushHistoryEntry({ type: 'patch', layerId: layer.id, ...changed });
      }
      this._beforeDrawCanvas = null;
      this._transformContentMode = 'lifted';
      this._floatIsExternalImage = false;

      this._transformManager.dispose();
      this._transformManager = null;
      this._clearPreview();
      this.composite();
      this.requestUpdate();
      this._dispatchTransformChange();
      // A no-op or fully off-canvas insertion does not push history, but ending
      // the transform still changes whether Undo/Redo should be enabled.
      this._notifyHistory();
    } finally {
      this._committingAsPreviewed = false;
    }
  }

  /** Set while a commit pushes what `previewFloatCommit` worked out (see history-change). */
  private _committingAsPreviewed = false;

  cancelTransform(): void {
    if (!this._transformManager) return;
    const state = this._ctx.value?.state;
    if (!state) return;
    const layer = state.layers.find(l => l.id === state.activeLayerId);
    if (!layer) return;

    if (this._floatIsExternalImage) {
      this.cancelExternalFloat();
      return;
    }

    const ctx = layer.canvas.getContext('2d')!;

    if (this._transformContentMode === 'inserted') {
      this._transformManager.cancel();
    } else if (this._beforeDrawCanvas) {
      this._restoreBeforeDraw(ctx);
    } else {
      const originalData = this._transformManager.cancel();
      const srcRect = this._transformManager.getSourceRect();
      ctx.putImageData(originalData, srcRect.x, srcRect.y);
    }

    this._transformManager.dispose();
    this._transformManager = null;
    this._floatCommitCache = null;
    this._beforeDrawCanvas = null;
    this._transformContentMode = 'lifted';
    this._clearPreview();
    this.composite();
    this.requestUpdate();
    this._dispatchTransformChange();
    this._notifyHistory();
  }

  // --- Viewport helpers ---
  /** The view's size in CSS pixels: what pan, zoom and everything drawn on the view canvases are measured in. */
  private get _vw(): number { return this.mainCanvas ? viewCanvasSize(this.mainCanvas).width : 800; }
  private get _vh(): number { return this.mainCanvas ? viewCanvasSize(this.mainCanvas).height : 600; }

  // --- Layer-aware helpers ---

  private get _brushDescriptor(): BrushDescriptor {
    const state = this.ctx.state as DrawingContextValue['state'] & { brushSize?: number };
    if (state.brush) {
      return state.brush;
    }
    const fallback = getDefaultDescriptor();
    return {
      ...fallback,
      size: state.brushSize ?? fallback.size,
    };
  }

  private _activeLayer(): Layer | undefined {
    const state = this._ctx.value?.state;
    return state?.layers.find(l => l.id === state.activeLayerId);
  }

  private _getActiveLayerCtx(): CanvasRenderingContext2D | null {
    const state = this._ctx.value?.state;
    if (!state) return null;
    const layer = state.layers.find(l => l.id === state.activeLayerId);
    return layer?.canvas.getContext('2d') ?? null;
  }

  public composite() {
    this._composite(true);
  }

  private _composite(contentChanged: boolean) {
    if (!this.mainCanvas) return;
    this._compositeScheduler.cancel();
    this._compositeContentPending = false;
    const displayCtx = this.mainCanvas.getContext('2d', OPAQUE_VIEW)!;
    const vw = this._vw;
    if (!this._transformManager && this._transformViewCanvas) {
      // Free the scratch canvas once the transform has ended.
      this._transformViewCanvas.width = this._transformViewCanvas.height = 0;
      this._transformViewCanvas = null;
    }
    const vh = this._vh;

    // Clear entire viewport with workspace background
    displayCtx.fillStyle = '#3a3a3a';
    displayCtx.fillRect(0, 0, vw, vh);

    // Translate to document position
    displayCtx.save();
    displayCtx.translate(this._panX, this._panY);
    displayCtx.scale(this._zoom, this._zoom);

    const layers = this._ctx.value?.state.layers ?? [];
    const activeLayerId = this._ctx.value?.state.activeLayerId ?? null;
    const dynamic = this._drawing || this._transformManager;
    const activeIndex = layers.findIndex(l => l.id === activeLayerId);
    const count = dynamic ? Math.max(0, activeIndex) : layers.length;
    // Use the same flattened groups in cached and live frames so filtering
    // around the active layer stays consistent as a stroke starts or ends.
    const stacks = this._layerStacks(layers, activeIndex);
    if (contentChanged) this._baseCacheKey = '';
    const cached = this._drawCachedBase(displayCtx, layers, count, activeIndex, stacks);
    if (!cached) this._drawCheckerboard(displayCtx);
    const hasBlend = layers.some(l => l.visible && l.blendMode !== 'normal');
    if (!cached && stacks?.below) displayCtx.drawImage(stacks.below, 0, 0);
    for (let i = cached ? count : 0; i < layers.length; i++) {
      const layer = layers[i];
      if (!layer.visible) continue;
      if (stacks && ((i < activeIndex && stacks.below) || (i > activeIndex && stacks.above))) continue;
      displayCtx.globalAlpha = layer.opacity;
      const transform = this._transformManager && layer.id === activeLayerId ? this._transformManager : null;
      // Commit merges the float onto its layer with source-over. Source-over is
      // associative, so on a normal, opaque layer the float can follow the layer
      // straight onto the display; otherwise the layer's blend mode and opacity
      // must apply to the merged result, so they are merged first.
      const mergeTransform = transform !== null && (layer.blendMode !== 'normal' || layer.opacity < 1);
      if (hasBlend) {
        displayCtx.globalCompositeOperation = blendModeToCompositeOp(layer.blendMode);
      }
      // Show the in-progress stroke on top of the layer it is being drawn into.
      // Only the region the stroke has actually touched (preview.bounds) is
      // reprocessed each frame — a long stroke still repaints one rect, not the page.
      const preview = this._drawing && layer.id === activeLayerId
        ? this._engine.getStrokePreview()
        : null;
      const b = preview?.bounds ?? null;
      // A symmetric stroke's box is soon most of the document: only what each
      // copy touched since the last frame is redone (everything else is still
      // as it was tinted or merged then).
      const regions = b && this._engine.takePreviewRegions();

      if (mergeTransform) {
        this._drawLayerWithTransformInView(displayCtx, layer, transform);
      } else if (preview && b) {
        // Source-over is associative, so a plain stroke on an opaque, normally
        // blended layer can go straight to the display. Erasing cannot: its
        // destination-out would punch through the checkerboard and workspace
        // behind the document, so it merges onto a temp copy of the layer first.
        // Partial layer opacity and blend modes also have to merge, because the
        // stroke's own opacity must be applied before the layer's is, and so do
        // the brush's own mode and an alpha-locked layer.
        const canDrawDirect = !preview.eraser && preview.mode === 'normal' && !preview.alphaLocked && layer.opacity >= 1 && layer.blendMode === 'normal';

        if (canDrawDirect) {
          displayCtx.drawImage(layer.canvas, 0, 0);
          let strokeSrc = preview.canvas as HTMLCanvasElement;
          if (preview.color !== null) {
            // The stroke's first frame tints it all, on a canvas made or emptied for it.
            const stale = regions && this._strokeTintCanvas && !this._strokeTintNeedsClear ? regions : [b];
            for (const r of stale) this._tintStrokeRegion(preview.canvas as HTMLCanvasElement, r, preview.color);
            strokeSrc = this._strokeTintCanvas!;
          }
          if (regions) this._tintPreviewNeedsCopy = true;
          displayCtx.globalAlpha = preview.opacity;
          displayCtx.drawImage(strokeSrc, b.x, b.y, b.w, b.h, b.x, b.y, b.w, b.h);
          displayCtx.globalAlpha = layer.opacity;
        } else {
          if (!this._tintPreviewCanvas || this._tintPreviewCanvas.width !== this._docWidth || this._tintPreviewCanvas.height !== this._docHeight) {
            this._tintPreviewCanvas = document.createElement('canvas');
            this._tintPreviewCanvas.width = this._docWidth;
            this._tintPreviewCanvas.height = this._docHeight;
            this._tintPreviewNeedsCopy = true;
          }
          const tintCtx = this._tintPreviewCanvas.getContext('2d')!;
          tintCtx.globalCompositeOperation = 'source-over';

          // Start with the layer content. The layer doesn't change until the
          // stroke commits, and the stroke's bounds only grow, so after one full
          // copy per stroke only the stroke's region needs refreshing.
          // A stroke blended in memory costs per pixel, so there only what the
          // latest dabs touched is redone: the buffer is as the last frame saw
          // it everywhere else, and the copy already holds that frame's result.
          const delta = this._engine.takePreviewDelta();
          let stale = regions ?? (blendsInMemory(preview) ? delta && [delta] : [b]) ?? [];
          const fresh = this._tintPreviewNeedsCopy;
          if (fresh) {
            tintCtx.clearRect(0, 0, this._docWidth, this._docHeight);
            tintCtx.drawImage(layer.canvas, 0, 0);
            this._tintPreviewNeedsCopy = false;
            stale = [b];
          }

          // The same call commit makes, so the preview shows what commit writes:
          // erasing, the brush's mode and the layer's alpha lock all apply here.
          // (An eraser's coverage is used as is, never tinted.)
          for (const r of stale) {
            if (!fresh) {
              tintCtx.clearRect(r.x, r.y, r.w, r.h);
              tintCtx.drawImage(layer.canvas, r.x, r.y, r.w, r.h, r.x, r.y, r.w, r.h);
            }
            const strokeSrc = preview.eraser || preview.color === null
              ? preview.canvas
              : this._tintStrokeRegion(preview.canvas as HTMLCanvasElement, r, preview.color);
            paintStroke(tintCtx, strokeSrc, r, preview);
          }

          tintCtx.globalAlpha = 1;
          tintCtx.globalCompositeOperation = 'source-over';

          // Draw the combined layer+stroke preview instead of the raw layer
          displayCtx.drawImage(this._tintPreviewCanvas, 0, 0);
        }
      } else {
        displayCtx.drawImage(layer.canvas, 0, 0);
      }

      if (transform) {
        if (mergeTransform) {
          // The merged copy stops at the document edge; still show the float
          // beyond it while it is being positioned, as on a normal layer.
          const fb = transform.getBounds();
          const inside = fb.x >= 0 && fb.y >= 0 && fb.x + fb.w <= this._docWidth && fb.y + fb.h <= this._docHeight;
          if (!inside) {
            displayCtx.save();
            displayCtx.beginPath();
            displayCtx.rect(-1e6, -1e6, 2e6, 2e6);
            displayCtx.rect(0, 0, this._docWidth, this._docHeight);
            displayCtx.clip('evenodd');
            transform.renderTransformed(displayCtx);
            displayCtx.restore();
          }
        } else {
          transform.renderTransformed(displayCtx);
        }
      }
      if (hasBlend) {
        displayCtx.globalCompositeOperation = 'source-over';
      }
      displayCtx.globalAlpha = 1.0;
    }
    if ((!cached || dynamic) && stacks?.above) displayCtx.drawImage(stacks.above, 0, 0);

    // Document border
    displayCtx.strokeStyle = 'rgba(0,0,0,0.3)';
    displayCtx.lineWidth = 1;
    displayCtx.strokeRect(-0.5, -0.5, this._docWidth + 1, this._docHeight + 1);

    displayCtx.restore();

    this._syncSymmetryGuides();
    this.dispatchEvent(new CustomEvent('composited', {
      bubbles: true, composed: true,
      detail: { contentChanged },
    }));
    if (contentChanged) this.invalidateSamplingBuffer();
  }

  private _layerStacksKey: { layers: readonly Layer[]; activeIndex: number; revisions: string } | null = null;
  private _layerStackBelow: HTMLCanvasElement | null = null;
  private _layerStackAbove: HTMLCanvasElement | null = null;

  /**
   * The visible layers under and over the active one, each group flattened
   * into one document-size canvas. Source-over is associative, so drawing a
   * flattened group gives what drawing its layers one by one does (up to
   * rounding and resampling), but only for normally blended layers: a group
   * holding a blend mode, or fewer than two visible layers, has no copy
   * (null) and is drawn layer by layer.
   *
   * The copies are rebuilt when the layers array, the active layer, the
   * document size or the pixel revision of a layer in them changes. Gestures
   * draw on the active layer before history records anything, which is why
   * it is never in a copy; any other layer's pixels change only with a
   * revision bump (see getLayerRevision) or a new layers array.
   */
  private _layerStacks(
    layers: readonly Layer[],
    activeIndex: number,
  ): { below: HTMLCanvasElement | null; above: HTMLCanvasElement | null } | null {
    if (activeIndex < 0) {
      this._releaseLayerStacks();
      return null;
    }
    let revisions = `${this._docWidth}x${this._docHeight}`;
    for (let i = 0; i < layers.length; i++) {
      if (i !== activeIndex) revisions += `|${this.getLayerRevision(layers[i].id)}`;
    }
    const key = this._layerStacksKey;
    if (!key || key.layers !== layers || key.activeIndex !== activeIndex || key.revisions !== revisions) {
      this._baseCacheKey = '';
      this._layerStackBelow = this._flattenLayers(layers.slice(0, activeIndex), this._layerStackBelow);
      this._layerStackAbove = this._flattenLayers(layers.slice(activeIndex + 1), this._layerStackAbove);
      this._layerStacksKey = { layers, activeIndex, revisions };
    }
    return { below: this._layerStackBelow, above: this._layerStackAbove };
  }

  private _flattenLayers(group: readonly Layer[], reuse: HTMLCanvasElement | null): HTMLCanvasElement | null {
    const visible = group.filter(l => l.visible);
    if (visible.length < 2 || visible.some(l => l.blendMode !== 'normal')) {
      if (reuse) reuse.width = reuse.height = 0;
      return null;
    }
    let canvas = reuse;
    if (!canvas || canvas.width !== this._docWidth || canvas.height !== this._docHeight) {
      if (canvas) canvas.width = canvas.height = 0;
      canvas = document.createElement('canvas');
      canvas.width = this._docWidth;
      canvas.height = this._docHeight;
    }
    const ctx = canvas.getContext('2d')!;
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const layer of visible) {
      ctx.globalAlpha = layer.opacity;
      ctx.drawImage(layer.canvas, 0, 0);
    }
    ctx.globalAlpha = 1;
    return canvas;
  }

  private _releaseLayerStacks() {
    for (const canvas of [this._layerStackBelow, this._layerStackAbove]) {
      if (canvas) canvas.width = canvas.height = 0;
    }
    this._layerStackBelow = this._layerStackAbove = null;
    this._layerStacksKey = null;
  }

  /**
   * Copy `bounds` of an alpha-mask stroke buffer into a scratch canvas and tint it
   * with `color`, returning the scratch canvas. Work is clipped to `bounds`, and the
   * caller is expected to read back only that region: outside it the scratch canvas
   * is transparent, cleared once when the stroke began.
   */
  private _tintStrokeRegion(
    source: HTMLCanvasElement,
    bounds: { x: number; y: number; w: number; h: number },
    color: string,
  ): HTMLCanvasElement {
    const w = this._docWidth;
    const h = this._docHeight;
    if (!this._strokeTintCanvas || this._strokeTintCanvas.width !== w || this._strokeTintCanvas.height !== h) {
      this._strokeTintCanvas = document.createElement('canvas');
      this._strokeTintCanvas.width = w;
      this._strokeTintCanvas.height = h;
      this._strokeTintNeedsClear = false; // a fresh canvas is already blank
    }
    const ctx = this._strokeTintCanvas.getContext('2d')!;
    if (this._strokeTintNeedsClear) {
      ctx.clearRect(0, 0, w, h);
      this._strokeTintNeedsClear = false;
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(bounds.x, bounds.y, bounds.w, bounds.h);
    ctx.clip();
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(bounds.x, bounds.y, bounds.w, bounds.h);
    ctx.drawImage(source, bounds.x, bounds.y, bounds.w, bounds.h, bounds.x, bounds.y, bounds.w, bounds.h);
    // Clipped so source-in only erases inside the region we just rewrote
    tintAlphaMask(ctx, color, w, h);
    ctx.restore();

    return this._strokeTintCanvas;
  }

  private _baseCache: HTMLCanvasElement | null = null;
  private _baseCacheKey = '';

  private _symmetryTransforms(): SymmetryTransform[] {
    return symmetryTransforms(this.ctx.state.symmetry ?? NO_SYMMETRY, this._docWidth, this._docHeight);
  }

  /** Empties the preview canvas but for the symmetry guides, which lie under whatever is drawn on it next. */
  private _clearPreview() {
    const ctx = this.previewCanvas?.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, this._vw, this._vh);
    this._guidesKey = this._symmetryOverlay.key;
    if (this._guidesKey) this._symmetryOverlay.draw(ctx);
  }

  /** Every pan, zoom and resize composites, so this keeps the guides on the document through them all. */
  private _syncSymmetryGuides() {
    // A float's own overlay replaced them.
    if (this._transformManager) this._guidesKey = '';
    else if (this._symmetryOverlay.key !== this._guidesKey) this._renderPreview();
  }

  /** The symmetry's centre goes where the next press on the canvas is let go (the settings panel's "Move centre"). */
  public placeSymmetryCentre() {
    this._symmetryOverlay.startPlacing();
    // Its keys are heard there, and the button that asked is going away.
    focusEditor(this);
  }

  /** A key while the centre is being placed: arrows move it, Enter keeps it. (Escape cancels, with finishWork.) */
  public onSymmetryCentreKey(e: KeyboardEvent): boolean {
    const overlay = this._symmetryOverlay;
    if (!overlay.placing || overlay.dragging || e.ctrlKey || e.metaKey || e.altKey) return false;
    const from = e.composedPath()[0];
    if (e.key === 'Enter') {
      // On a button (the hint's own Cancel) it presses that.
      if (from instanceof HTMLButtonElement) return false;
      // Still held from pressing "Move centre".
      if (!e.repeat) overlay.confirm();
      return true;
    }
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!step || from instanceof HTMLInputElement || from instanceof HTMLSelectElement) return false;
    const by = e.shiftKey ? 10 : 1;
    overlay.nudge(step[0] * by, step[1] * by);
    return true;
  }

  /** Whether Escape has a move of the symmetry's centre to end. */
  public get isMovingSymmetryCentre(): boolean {
    return this._symmetryOverlay.placing || this._symmetryOverlay.dragging;
  }

  private _drawCheckerboard(ctx: CanvasRenderingContext2D) {
    // Draw checkerboard within document bounds
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, this._docWidth, this._docHeight);
    ctx.clip();
    const pattern = this._getCheckerboardPattern(ctx);
    ctx.fillStyle = pattern;
    ctx.fillRect(0, 0, this._docWidth, this._docHeight);
    ctx.restore();
  }

  private _drawCachedBase(
    ctx: CanvasRenderingContext2D, layers: Layer[], count: number, activeIndex: number,
    stacks: ReturnType<DrawingCanvas['_layerStacks']>,
  ): boolean {
    if (count < 2) return false;
    const m = ctx.getTransform();
    const w = ctx.canvas.width, h = ctx.canvas.height;
    // On small views the extra backing store and blit cost more than drawing the stacks.
    if (w * h < 256 * 256 || w * h > 8 * 1024 * 1024 || Math.max(w, h) > 8192) return false;
    // Rasterize the entire fitted document at a stable device-pixel origin.
    // Including integer pan in the raster transform can change filtering by a
    // few channel values even at identical scale and subpixel phase. Apply the
    // integer part only when copying, including on a fresh content render.
    const dx = Math.floor(m.e), dy = Math.floor(m.f);
    const phaseX = m.e - dx, phaseY = m.f - dy;
    if (this._docWidth * m.a + phaseX > w || this._docHeight * m.d + phaseY > h) return false;
    const key = [count, w, h, m.a, m.d, phaseX, phaseY].join(',');
    if (key !== this._baseCacheKey) {
      const canvas = this._baseCache ??= document.createElement('canvas');
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      const base = canvas.getContext('2d', OPAQUE_VIEW);
      if (!base) return false;
      base.setTransform(1, 0, 0, 1, 0, 0);
      base.fillStyle = '#3a3a3a';
      base.fillRect(0, 0, w, h);
      base.setTransform(m.a, 0, 0, m.d, phaseX, phaseY);
      this._drawCheckerboard(base);
      if (stacks?.below) base.drawImage(stacks.below, 0, 0);
      for (let i = stacks?.below ? activeIndex : 0; i < count; i++) {
        if (i > activeIndex && stacks?.above) break;
        const layer = layers[i];
        if (!layer.visible) continue;
        base.globalAlpha = layer.opacity;
        base.globalCompositeOperation = blendModeToCompositeOp(layer.blendMode);
        base.drawImage(layer.canvas, 0, 0);
      }
      base.globalAlpha = 1;
      base.globalCompositeOperation = 'source-over';
      if (count === layers.length && stacks?.above) base.drawImage(stacks.above, 0, 0);
      this._baseCacheKey = key;
    }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this._baseCache!, dx, dy);
    ctx.restore();
    return true;
  }

  private _getCheckerboardPattern(ctx: CanvasRenderingContext2D): CanvasPattern {
    if (!this._checkerboardPattern) {
      const tile = document.createElement('canvas');
      tile.width = 20;
      tile.height = 20;
      const tileCtx = tile.getContext('2d')!;
      tileCtx.fillStyle = '#ffffff';
      tileCtx.fillRect(0, 0, 20, 20);
      tileCtx.fillStyle = '#e0e0e0';
      tileCtx.fillRect(10, 0, 10, 10);
      tileCtx.fillRect(0, 10, 10, 10);
      this._checkerboardPattern = ctx.createPattern(tile, 'repeat')!;
    }
    return this._checkerboardPattern;
  }

  override willUpdate() {
    const layers = this._ctx.value?.state.layers ?? null;
    if (layers && layers !== this._lastLayers) {
      this._lastLayers = layers;
      // Defer composite to after render so the display canvas exists
      if (this.mainCanvas) {
        this.composite();
      }
    }

    // Update cursor based on active tool. A transform sets its own on pointer
    // moves; ending it requests an update, which restores the tool's.
    if (this.mainCanvas && this._ctx.value && !this._transformManager) {
      const tool = this._ctx.value.state.activeTool;
      if (tool === 'hand') {
        this.mainCanvas.style.cursor = this._panning ? 'grabbing' : 'grab';
      } else if (tool === 'move') {
        this.mainCanvas.style.cursor = 'move';
      } else if (tool === 'text') {
        this.mainCanvas.style.cursor = 'text';
      } else {
        this.mainCanvas.style.cursor = 'crosshair';
      }

      // Re-render text preview when context state changes during editing
      // (e.g., user changes font family/size/bold/italic/color mid-edit)
      if (this._textEditing) {
        this._renderTextPreview();
      }
    }

    // Child Mode passes over steps that only changed the selection, so what
    // Undo and Redo have left to do changes with it.
    const childMode = this._ctx.value?.state.childMode === true;
    if (childMode !== this._inChildMode) {
      this._inChildMode = childMode;
      this._notifyHistory(false);
    }

    // Symmetry turned off, or the tool changed, while its centre was being placed.
    if (this._symmetryOverlay.placing && !this._symmetryOverlay.visible) this._symmetryOverlay.cancel(true);
    this._renderPreview();
  }

  override firstUpdated() {
    const view = this._measureView();
    const vw = view?.width ?? 800;
    const vh = view?.height ?? 600;
    this._laidOut = view !== null;
    this._sizeViewCanvases(vw, vh, view?.scale ?? DrawingCanvas._devicePixelRatio());

    // Center document in viewport, shrinking it to fit small screens
    this._zoom = Math.max(this._minZoom, Math.min(this._zoom, this._fitZoom()));
    this._panX = Math.round((vw - this._docWidth * this._zoom) / 2);
    this._panY = Math.round((vh - this._docHeight * this._zoom) / 2);

    this._observeSize();

    // White-fill the initial default layer. Safe even when a project will be loaded
    // because Lit guarantees child firstUpdated fires before parent firstUpdated, so
    // this runs before drawing-app._loadProject(). _loadProject replaces the layers
    // array with entirely new Layer objects (new canvases), discarding this default one.
    // For new projects, this provides the expected white background.
    const layerCtx = this._getActiveLayerCtx();
    if (layerCtx) {
      layerCtx.fillStyle = '#ffffff';
      layerCtx.fillRect(0, 0, this._docWidth, this._docHeight);
    }
    this.composite();
    this._dispatchViewportChange();

    // Append hidden textarea for text tool
    if (this._textAreaEl) {
      this.shadowRoot!.appendChild(this._textAreaEl);
    }
  }

  private _observeSize() {
    this._resizeObserver = new ResizeObserver(() => {
      this._invalidateCanvasRect();
      this._resizeToFit();
    });
    this._resizeObserver.observe(this);
    this._watchDevicePixelRatio();
  }

  private static _devicePixelRatio(): number {
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio : 1;
    return Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  }

  private _dprQuery: MediaQueryList | null = null;

  /**
   * Re-measures when the device pixel ratio changes (the window moved to
   * another screen, or the page zoomed without resizing this element),
   * which no size observer reports.
   */
  private _watchDevicePixelRatio() {
    this._unwatchDevicePixelRatio();
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia(`(resolution: ${DrawingCanvas._devicePixelRatio()}dppx)`);
    query.addEventListener?.('change', this._onDevicePixelRatioChange);
    this._dprQuery = query;
  }

  private _unwatchDevicePixelRatio() {
    this._dprQuery?.removeEventListener?.('change', this._onDevicePixelRatioChange);
    this._dprQuery = null;
  }

  private _onDevicePixelRatioChange = () => {
    if (!this.isConnected) return;
    this._watchDevicePixelRatio();
    this._invalidateCanvasRect();
    this._resizeToFit();
  };

  /**
   * The element's size in its own CSS pixels, and how many device pixels
   * each covers. A host's CSS `zoom` scales the client rect, not the
   * element's own pixels (the computed size), so the two are measured apart.
   */
  private _measureView(): { width: number; height: number; scale: number } | null {
    const rect = this.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) return null;
    let cssW = rect.width, cssH = rect.height;
    if (this.isConnected) {
      const cs = getComputedStyle(this);
      const w = parseFloat(cs.width), h = parseFloat(cs.height);
      if (w > 0 && h > 0) { cssW = w; cssH = h; }
    }
    const width = Math.floor(cssW), height = Math.floor(cssH);
    if (width <= 0 || height <= 0) return null;
    return { width, height, scale: DrawingCanvas._devicePixelRatio() * (rect.width / cssW) };
  }

  /** Sizes the display and preview canvases to the view, at device resolution. */
  private _sizeViewCanvases(width: number, height: number, scale: number) {
    sizeViewCanvas(this.mainCanvas, width, height, scale, true);
    sizeViewCanvas(this.previewCanvas, width, height, scale);
    this._guidesKey = '';
  }

  /** Center the document in the viewport */
  public centerDocument() {
    if (!this.mainCanvas) return;
    this._panX = Math.round((this._vw - this._docWidth * this._zoom) / 2);
    this._panY = Math.round((this._vh - this._docHeight * this._zoom) / 2);
    this._transformManager?.updateViewport(this._zoom, { x: this._panX, y: this._panY });
    this.composite();
    if (this._textEditing) this._renderTextPreview();
    if (this._cropRect) this._drawCropPreview();
    this._dispatchViewportChange();
  }

  private _resizeToFit() {
    const view = this._measureView();
    if (!view) return;

    const newWidth = view.width;
    const newHeight = view.height;
    this._laidOut = true;
    const oldWidth = this._vw;
    const oldHeight = this._vh;
    const sameSize = oldWidth === newWidth && oldHeight === newHeight;
    const backing = viewBackingSize(newWidth, newHeight, view.scale);
    if (sameSize && backing.width === this.mainCanvas.width && backing.height === this.mainCanvas.height) return;

    // Resize display and preview canvases to viewport size only
    this._sizeViewCanvases(newWidth, newHeight, view.scale);
    if (sameSize) {
      // Only the resolution changed (another screen): the view stays put.
      this._checkerboardPattern = null;
      this._redrawView(false);
      return;
    }

    // In Child Mode, which has no navigator to find the way back, a view that
    // showed the whole document still does. One pinched in stays where it is,
    // and nothing moves under a finger: that waits until it lifts.
    const whole = this._ctx.value?.state.childMode && this._showsWhole();
    if (whole && !this.isGestureActive()) {
      this._checkerboardPattern = null;
      this.resetView();
      return;
    }

    // Adjust pan to keep the center stable, on whole pixels (a half-pixel pan
    // would blur the document at 100%). What rounding took off is carried to
    // the next resize, so resizing back returns to the same pan instead of
    // drifting a pixel each time; any other pan change drops it.
    const exactX = this._panX + (this._panX === this._resizePan.x ? this._resizePan.dx : 0) + (newWidth - oldWidth) / 2;
    const exactY = this._panY + (this._panY === this._resizePan.y ? this._resizePan.dy : 0) + (newHeight - oldHeight) / 2;
    this._panX = Math.round(exactX);
    this._panY = Math.round(exactY);
    this._resizePan = { x: this._panX, y: this._panY, dx: exactX - this._panX, dy: exactY - this._panY };
    if (whole) {
      this._wholeView = { zoom: this._zoom, x: this._panX, y: this._panY };
      this._refitOnRelease = true;
    }

    // Pattern is tied to canvas context, must recreate
    this._checkerboardPattern = null;

    this._redrawView(true);
    this._dispatchViewportChange();
  }

  /** Repaints the display and preview canvases after a resize cleared them. */
  private _redrawView(contentChanged: boolean) {
    this._transformManager?.updateViewport(this._zoom, { x: this._panX, y: this._panY });
    if (contentChanged) this.composite();
    else this._composite(false);
    if (this._textEditing) this._renderTextPreview();
    if (this._cropRect) this._drawCropPreview();
  }

  // --- History ---
  private _history: HistoryEntry[] = [];
  /** Bumped by `setHistory`, as each document is opened or started. */
  private _documentGeneration = 0;
  private _historyIndex = -1;
  /**
   * Entries dropped off the bottom of the stack at its limits, ever; the
   * states before them can no longer be undone to. Ones that only changed the
   * selection don't count: the drawing was the same before them.
   */
  private _historyTrimmed = 0;

  // --- Public history access for persistence ---
  /** Returns a shallow copy of the history array. Note: entries contain shared
   *  mutable references (e.g. ImageData in 'patch' entries). Callers that need
   *  isolation should snapshot data synchronously before any async work. */
  public getHistory(): HistoryEntry[] { return [...this._history]; }
  public getHistoryIndex(): number { return this._historyIndex; }
  public getHistoryTrimmedCount(): number { return this._historyTrimmed; }

  /**
   * Per-layer pixel revisions, for persistence: a layer whose revision is the
   * one it had when it was stored still holds the stored pixels, so a save
   * needn't read it back. Bumped when history records a pixel change to the
   * layer or replays it. Merges affect only the layers they replace. Cropping
   * and opening a document invalidate all layer revisions. Pixels that
   * are only lifted into a float don't count; callers treat the float's layer
   * as changed.
   */
  private _layerRevisions = new Map<string, number>();
  private _revisionEpoch = 0;
  // Geometry only. Keeping old ImageData here would bypass the history memory budget.
  private _recentEdits = new Map<string, { from: string; to: string; regions: PixelRect[] }[]>();

  getEditsSince(id: string, revision: string): PixelRect[] | null {
    const edits = this._recentEdits.get(id) ?? [];
    const start = edits.findIndex(e => e.from === revision);
    if (start < 0 || edits.at(-1)?.to !== this.getLayerRevision(id)) return null;
    const regions = new Map<string, PixelRect>();
    for (const edit of edits.slice(start)) {
      for (const r of edit.regions) regions.set([r.x, r.y, r.w, r.h].join(','), r);
    }
    return [...regions.values()];
  }
  public getLayerRevision(layerId: string): string {
    return `${this._revisionEpoch}:${this._layerRevisions.get(layerId) ?? 0}`;
  }
  private _bumpLayerRevisions(entry: HistoryEntry) {
    switch (entry.type) {
      case 'patch': {
        const id = entry.layerId;
        const from = this.getLayerRevision(id);
        this._layerRevisions.set(id, (this._layerRevisions.get(id) ?? 0) + 1);
        const edits = this._recentEdits.get(id) ?? [];
        const regions = [entry, ...(entry.parts ?? [])].map(p => ({ x: p.x, y: p.y, w: p.after.width, h: p.after.height }));
        edits.push({ from, to: this.getLayerRevision(id), regions });
        if (edits.length > MAX_LAYER_PATCHES) edits.shift();
        this._recentEdits.set(id, edits);
        break;
      }
      case 'draw':
      case 'transform':
        this._recentEdits.delete(entry.layerId);
        this._layerRevisions.set(entry.layerId, (this._layerRevisions.get(entry.layerId) ?? 0) + 1);
        break;
      case 'visibility':
      case 'opacity':
      case 'rename':
      case 'blend-mode':
      case 'alpha-lock':
      case 'reorder':
        break;
      case 'add-layer':
      case 'delete-layer':
      case 'merge':
        for (const id of entry.type === 'merge'
          ? new Set([...entry.beforeLayers, ...entry.afterLayers].map(l => l.id))
          : [entry.layer.id]) {
          this._recentEdits.delete(id);
          this._layerRevisions.set(id, (this._layerRevisions.get(id) ?? 0) + 1);
        }
        break;
      case 'crop':
        this._recentEdits.clear();
        this._revisionEpoch++;
        break;
      case 'selection':
        break;
      default:
        // A new kind of entry has to say here which layers' pixels it changes.
        entry satisfies never;
    }
  }

  /** What is selected: all of the document's coverage, or null for nothing (never an empty mask). */
  private _selection: Mask | null = null;
  /** The last selection there was in this document. */
  private _lastSelection: Mask | null = null;

  public get selection(): Mask | null { return this._selection; }
  /** What is selected, or was before the selection ended; null if nothing has been since the document was opened. */
  public get lastSelection(): Mask | null { return this._lastSelection; }

  /** Selects what `mask`, of the document's size, covers, as an undo step of its own; null or an empty mask selects nothing. */
  public setSelection(mask: Mask | null) {
    const after = mask?.bounds ? mask : null;
    this.finishPendingFill();
    if (after === this._selection) return;
    this._pushHistoryEntry({ type: 'selection', selection: { before: this._selection, after } });
  }

  /** Makes `mask` what is selected; the caller sees to history. */
  private _replaceSelection(mask: Mask | null) {
    const next = mask?.bounds ? mask : null;
    if (next === this._selection) return;
    this._selection = next;
    if (next) this._lastSelection = next;
    // Heard by drawing-app on this element; not part of the host API.
    this.dispatchEvent(new CustomEvent('selection-change'));
  }

  /** The selection as it was on one side of `entry`, just undone or redone. */
  private _restoreSelection(entry: HistoryEntry, side: 'before' | 'after') {
    let mask = entry.selection ? entry.selection[side] : this._selection;
    if (entry.type === 'crop' && mask) {
      // A crop stored without its selection, or with one that makes no sense:
      // what is selected mustn't outlive the size it was made for. That is the
      // entry's, as the context has the new one only after the app's next update.
      const [width, height] = side === 'before' ? [entry.beforeWidth, entry.beforeHeight] : [entry.afterWidth, entry.afterHeight];
      if (mask.width !== width || mask.height !== height) mask = null;
    }
    this._replaceSelection(mask);
  }

  /** Takes over a document's undo stack, with `index` its current entry and `selection` what is selected in it. */
  public setHistory(entries: HistoryEntry[], index: number, selection: Mask | null = null) {
    this.finishPendingFill();
    // A document was opened or started: a drop still asking how to fit the
    // old one is dropped.
    this._documentGeneration++;
    this._revisionEpoch++;
    this._resizeDialog?.dismiss();
    this._baseCacheKey = '';
    if (this._baseCache) this._baseCache.width = this._baseCache.height = 0;
    this._recentEdits.clear();
    this._layerRevisions.clear();
    this._releaseLayerStacks();
    this._engine.releaseBuffer();
    for (const surface of [this._beforeDrawBuffer, this._samplingBuffer, this._tintPreviewCanvas, this._strokeTintCanvas]) {
      if (surface && surface !== this._beforeDrawCanvas) surface.width = surface.height = 0;
    }
    this._history = entries;
    this._historyIndex = Math.max(-1, Math.min(index, entries.length - 1));
    this._replaceSelection(selection);
    // The other document's isn't one to go back to, even at the same size.
    this._lastSelection = this._selection;
    this._notifyHistory();
  }

  /**
   * The active layer as it was when the current undoable operation began, or
   * null when none is pending. It is a canvas copy rather than an ImageData
   * readback, so starting an operation never stalls on a full-document
   * getImageData; only the region that changed is read back when the history
   * entry is recorded.
   */
  private _beforeDrawCanvas: HTMLCanvasElement | null = null;
  /** Reused backing store for _beforeDrawCanvas. */
  private _beforeDrawBuffer: HTMLCanvasElement | null = null;

  /** Call before a drawing operation starts (pointerdown) */
  private _captureBeforeDraw() {
    const ctx = this._getActiveLayerCtx();
    if (!ctx) return;
    const { width, height } = ctx.canvas;
    let buffer = this._beforeDrawBuffer;
    if (!buffer || buffer.width !== width || buffer.height !== height) {
      buffer = createLayerCanvas(width, height);
      this._beforeDrawBuffer = buffer;
    }
    const bufferCtx = buffer.getContext('2d')!;
    bufferCtx.clearRect(0, 0, width, height);
    bufferCtx.drawImage(ctx.canvas, 0, 0);
    this._beforeDrawCanvas = buffer;
  }

  /** Put the pixels captured by _captureBeforeDraw() back onto `ctx`. */
  private _restoreBeforeDraw(ctx: CanvasRenderingContext2D) {
    const snapshot = this._beforeDrawCanvas;
    if (!snapshot) return;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.drawImage(snapshot, 0, 0);
    ctx.restore();
  }

  /**
   * Call after a drawing operation completes (pointerup). Records only the
   * rectangle that changed, not the whole layer. `region` bounds where the
   * operation can have drawn, when the caller knows it, so only that much of
   * the document is read back and compared.
   */
  private _pushDrawHistory(force = false, region?: PixelRect | PixelRect[]) {
    const state = this._ctx.value?.state;
    const ctx = this._getActiveLayerCtx();
    if (!ctx || !state || !this._beforeDrawCanvas) return;
    const patches = Array.isArray(region)
      ? readTileChanges(this._beforeDrawCanvas.getContext('2d')!, ctx, region)
      : [this._readChangedPatch(ctx, region, false)].filter(p => p !== null);
    const [first, ...parts] = patches;
    const patch = first ?? (force ? this._readChangedPatch(ctx, { x: 0, y: 0, w: 1, h: 1 }, true) : null);
    this._beforeDrawCanvas = null;
    if (!patch) return;
    this._pushHistoryEntry({ type: 'patch', layerId: state.activeLayerId, ...patch, ...(parts.length ? { parts } : {}) });
  }

  /**
   * Compare the captured before-snapshot with the layer inside `region`
   * (default: the whole document) and return the smallest before/after patch
   * covering every changed pixel. Returns null when nothing changed, unless
   * `force` asks for an entry anyway, in which case it is a no-op 1x1 patch.
   */
  private _readChangedPatch(
    ctx: CanvasRenderingContext2D,
    region: PixelRect | undefined,
    force: boolean,
  ): { x: number; y: number; before: ImageData; after: ImageData } | null {
    const snapshot = this._beforeDrawCanvas!;
    const width = Math.min(snapshot.width, ctx.canvas.width);
    const height = Math.min(snapshot.height, ctx.canvas.height);
    const r = region ?? { x: 0, y: 0, w: width, h: height };
    const x = Math.max(0, Math.floor(r.x));
    const y = Math.max(0, Math.floor(r.y));
    const w = Math.min(width, Math.ceil(r.x + r.w)) - x;
    const h = Math.min(height, Math.ceil(r.y + r.h)) - y;
    const snapshotCtx = snapshot.getContext('2d')!;

    if (w > 0 && h > 0) {
      const before = snapshotCtx.getImageData(x, y, w, h);
      const after = ctx.getImageData(x, y, w, h);
      const patch = changedPixelPatch(before, after, x, y);
      if (patch) return patch;
    }
    if (!force || width <= 0 || height <= 0) return null;
    return { x: 0, y: 0, before: snapshotCtx.getImageData(0, 0, 1, 1), after: ctx.getImageData(0, 0, 1, 1) };
  }

  /**
   * Commit the in-progress brush stroke to the layer. Returns the region it
   * can have changed, for _pushDrawHistory(), or undefined when no stroke was
   * in progress (the change, if any, is then not bounded by a stroke).
   */
  private _commitStroke(layerCtx: CanvasRenderingContext2D): PixelRect | PixelRect[] | undefined {
    this._stopAirbrush();
    if (!this._engine.commit(layerCtx)) return undefined;
    const sparse = this._engine.sparseRegions();
    if (sparse) return sparse;
    const bounds = this._engine.getDirtyBounds();
    if (!bounds) return { x: 0, y: 0, w: 0, h: 0 };
    // Margin for anti-aliased stamp edges.
    const pad = 2;
    return { x: bounds.x - pad, y: bounds.y - pad, w: bounds.w + pad * 2, h: bounds.h + pad * 2 };
  }

  /**
   * The airbrush loop: one requestAnimationFrame at a time, only while a brush
   * stroke whose brush is an airbrush is under way. Each frame asks the engine
   * for the dabs time owes (it counts time, not frames) and redoes the preview
   * as a move does. It ends itself when the stroke is gone, and every end of a
   * stroke (commit, cancel, blur, leaving the document) stops it outright.
   */
  private _airbrushFrame = 0;

  private _startAirbrush() {
    if (this._airbrushFrame || !this._drawing || !this._engine.airbrushActive) return;
    this._airbrushFrame = requestAnimationFrame(this._onAirbrushFrame);
  }

  private _stopAirbrush() {
    if (!this._airbrushFrame) return;
    cancelAnimationFrame(this._airbrushFrame);
    this._airbrushFrame = 0;
  }

  private _onAirbrushFrame = (now: number) => {
    this._airbrushFrame = 0;
    const { activeTool } = this.ctx.state;
    if (!this._drawing || !this._engine.airbrushActive || (activeTool !== 'pencil' && activeTool !== 'eraser')) return;
    // In-progress frames change no layer pixels, as with movement.
    if (this._engine.tick(now) > 0) this.scheduleComposite(false);
    this._airbrushFrame = requestAnimationFrame(this._onAirbrushFrame);
  };

  /** Called by drawing-app for changes it has made to the layers or the whole document; a selection the entry carries becomes the current one. */
  public pushLayerOperation(entry: HistoryEntry) {
    this.finishPendingFill();
    this._pushHistoryEntry(entry);
  }

  private _pushHistoryEntry(entry: HistoryEntry) {
    const { history, trimmed } = this._historyWith(entry);
    this._history = history;
    this._bumpLayerRevisions(entry);
    this._historyIndex = history.length - 1;
    this._historyTrimmed += trimmed;
    if (entry.selection) this._replaceSelection(entry.selection.after);
    this._notifyHistory(true, entry.type === 'selection');
  }

  /**
   * The stack as pushing `entry` leaves it: redo entries go, and the oldest
   * there is no more room for (`historyThatFits`), always keeping the newest
   * so the last change can be undone. `trimmed` counts those that changed the
   * drawing.
   */
  private _historyWith(entry: HistoryEntry): { history: HistoryEntry[]; trimmed: number } {
    const stack = [...this._history.slice(0, this._historyIndex + 1), entry];
    const fits = historyThatFits(stack.map(historyCost), stack.length - 1, historyByteBudget());
    return {
      history: stack.filter((_, i) => fits[i]),
      trimmed: stack.filter((e, i) => !fits[i] && e.type !== 'selection').length,
    };
  }

  /**
   * What committing the float would push, worked out once per float state
   * (layer revision, document size and `TransformManager.getStateKey`), so a
   * save that stores the float merged into its layer stores this entry with
   * it, and a commit of the float as saved pushes this very entry.
   */
  private _floatCommitCache: { key: string; entry: HistoryEntry | null } | null = null;

  private _floatCommitKey(): string | null {
    const layerId = this._ctx.value?.state.activeLayerId;
    if (!this._transformManager || !layerId) return null;
    return `${layerId}|${this.getLayerRevision(layerId)}|${this._docWidth}x${this._docHeight}`
      + `|${this._transformContentMode}|${this._transformManager.getStateKey()}`;
  }

  /**
   * The history entry committing the float would push, given its whole layer
   * as the commit leaves it (`after`); mirrors `commitTransform`.
   */
  private _floatCommitEntry(layer: Layer, after: ImageData): HistoryEntry | null {
    const tm = this._transformManager!;
    if (this._transformContentMode === 'inserted') {
      const bounds = tm.getBounds();
      const x = Math.max(0, bounds.x);
      const y = Math.max(0, bounds.y);
      const w = Math.min(this._docWidth, bounds.x + bounds.w) - x;
      const h = Math.min(this._docHeight, bounds.y + bounds.h) - y;
      if (w <= 0 || h <= 0) return null;
      // The layer under an inserted float is as it was before it.
      const before = layer.canvas.getContext('2d')!.getImageData(x, y, w, h);
      const region = cropImageData(after, { x, y, w, h });
      const patch = changedPixelPatch(before, region, x, y);
      return patch && { type: 'patch', layerId: layer.id, ...patch };
    }
    const snapshot = this._beforeDrawCanvas;
    if (!tm.hasChanged() || !snapshot) return null;
    // As _readChangedPatch(ctx, undefined, true): the whole layer, and a
    // no-op 1x1 entry when nothing differs.
    const width = Math.min(snapshot.width, after.width);
    const height = Math.min(snapshot.height, after.height);
    if (width <= 0 || height <= 0) return null;
    const before = snapshot.getContext('2d')!.getImageData(0, 0, width, height);
    const region = cropImageData(after, { x: 0, y: 0, w: width, h: height });
    const changed = diffBounds(before, region) ?? { x: 0, y: 0, w: 1, h: 1 };
    return {
      type: 'patch', layerId: layer.id, x: changed.x, y: changed.y,
      before: cropImageData(before, changed), after: cropImageData(region, changed),
    };
  }

  /**
   * The float's layer as committing the float would leave it (read back
   * whole, the live layer untouched), with the history entry that commit
   * would push; null without a float. Throws if the layer can't be had.
   */
  public previewFloatCommit(): { layerId: string; imageData: ImageData; entry: HistoryEntry | null } | null {
    const key = this._floatCommitKey();
    const state = this._ctx.value?.state;
    const layer = state?.layers.find(l => l.id === state.activeLayerId);
    if (!key || !layer) return null;
    const merged = createLayerCanvas(layer.canvas.width, layer.canvas.height);
    const mergedCtx = merged.getContext('2d')!;
    mergedCtx.drawImage(layer.canvas, 0, 0);
    // The very drawing commitTransform does, so the pixels are the same.
    this._transformManager!.commit(merged);
    const imageData = mergedCtx.getImageData(0, 0, merged.width, merged.height);
    merged.width = merged.height = 0;
    const entry = this._floatCommitCache?.key === key
      ? this._floatCommitCache.entry
      : this._floatCommitEntry(layer, imageData);
    this._floatCommitCache = { key, entry };
    return { layerId: layer.id, imageData, entry };
  }

  /**
   * History and index as committing the float would leave them (as they are,
   * without a float or when its commit pushes nothing): what a save storing
   * the float merged into its layer stores, so stored layers and history
   * agree should the page never get to commit it.
   */
  public getHistoryAsCommitted(): { history: HistoryEntry[]; index: number } {
    const key = this._floatCommitKey();
    let entry: HistoryEntry | null | undefined;
    if (key) {
      entry = this._floatCommitCache?.key === key ? this._floatCommitCache.entry : this.previewFloatCommit()?.entry;
    }
    if (!entry) return { history: this.getHistory(), index: this._historyIndex };
    const { history } = this._historyWith(entry);
    return { history, index: history.length - 1 };
  }

  /** Extract the layer ID referenced by a history entry, or null if not layer-specific. */
  private _getEntryLayerId(entry: HistoryEntry): string | null {
    switch (entry.type) {
      case 'draw':
      case 'patch':
      case 'visibility':
      case 'opacity':
      case 'rename':
      case 'blend-mode':
      case 'alpha-lock':
      case 'transform':
        return entry.layerId;
      case 'add-layer':
      case 'delete-layer':
        return entry.layer.id;
      case 'reorder':
      case 'selection':
        return null;
      case 'crop':
      case 'merge':
        return null;
    }
  }

  /**
   * The entries Undo takes back now, newest first, or with `forward` those
   * Redo brings back. That is one, except in Child Mode, where nothing shows
   * what is selected: there a step has to change the drawing, and goes past
   * ones that only changed the selection to get to it. Redo takes along those
   * that follow too, so that it leaves everything as Undo found it.
   */
  private _nextStep(forward: boolean): HistoryEntry[] {
    const at = this._historyIndex + 1;
    const ahead = forward ? this._history.slice(at) : this._history.slice(0, at).reverse();
    if (!this._ctx.value?.state.childMode) return ahead.slice(0, 1);
    const drawn = ahead.findIndex(e => e.type !== 'selection');
    if (drawn < 0) return [];
    let end = drawn + 1;
    while (forward && ahead[end]?.type === 'selection') end++;
    return ahead.slice(0, end);
  }

  /**
   * `stackChanged = false`: only whether Undo applies changed (a float
   * started). `selectionOnly`: it did change, but the drawing didn't.
   */
  private _notifyHistory(stackChanged = true, selectionOnly = false) {
    this.dispatchEvent(
      new CustomEvent('history-change', {
        bubbles: true,
        composed: true,
        detail: {
          canUndo: this._nextStep(false).length > 0 || this._transformManager !== null,
          canRedo: this._nextStep(true).length > 0 && !this.hasPendingText() && !this._floatHoldsWork(),
          stackChanged,
          selectionOnly,
          // The float was committed exactly as previewFloatCommit merged it,
          // its entry (if any) the one getHistoryAsCommitted gave.
          committedAsPreviewed: this._committingAsPreviewed,
        },
      }),
    );
  }

  /**
   * A float that would put something on its layer (a paste, or a lifted part
   * moved or reshaped): committing it is a new step, which ends the redo
   * stack, and dropping it loses it, so Redo waits (as for typed text).
   */
  private _floatHoldsWork(): boolean {
    const tm = this._transformManager;
    return !!tm && (this._transformContentMode === 'inserted' || tm.hasChanged());
  }

  private _redoHeldByFloat = false;

  private _dispatchTransformChange() {
    if (this._floatHoldsWork() !== this._redoHeldByFloat) {
      this._redoHeldByFloat = this._floatHoldsWork();
      this._notifyHistory(false);
    }
    this.dispatchEvent(new CustomEvent('transform-change', {
      bubbles: true,
      composed: true,
      detail: {
        active: this._transformManager !== null,
        values: this.getTransformValues(),
      },
    }));
  }

  private _transformValuesEqual(
    a: ReturnType<DrawingCanvas['getTransformValues']>,
    b: ReturnType<DrawingCanvas['getTransformValues']>,
  ): boolean {
    if (a === b) return true;
    if (!a || !b) return false;
    return a.x === b.x &&
      a.y === b.y &&
      a.width === b.width &&
      a.height === b.height &&
      a.rotation === b.rotation &&
      a.skewX === b.skewX &&
      a.skewY === b.skewY &&
      a.flipH === b.flipH &&
      a.flipV === b.flipV;
  }

  public undo() {
    this.finishPendingFill();
    // Finalize any in-progress text/brush/shape/move so it becomes its own
    // history entry before we undo. Without this, the undo modifies the
    // layer under the stroke, corrupting _beforeDrawCanvas and the history.
    if (this._textEditing) {
      this._commitText();
    }
    if (this._drawing) {
      // Commit the engine's stroke buffer to the layer before capturing history
      const layerCtx = this._getActiveLayerCtx();
      const region = layerCtx ? this._commitStroke(layerCtx) : undefined;
      this._drawing = false;
      this._lastPoint = null;
      this._startPoint = null;
      const hadBeforeData = this._beforeDrawCanvas !== null;
      this._pushDrawHistory(false, region);
      this._clearPreview();
      this.composite();
      if (!hadBeforeData) return;
    }
    if (this._moveTempCanvas) {
      this._moveTempCanvas = null;
      this._moveStartPoint = null;
      this._pushDrawHistory();
      this.composite();
    }
    // A live float is committed and that step undone, so nothing is lost for
    // good: Redo puts it back. (A float that changed nothing just ends.)
    if (this._transformManager) {
      const before = this._history;
      this.commitTransform();
      if (this._history === before) return;
    }
    const step = this._nextStep(false);
    this._historyIndex -= step.length;
    this._replay(step, 'before');
  }

  public redo() {
    this.finishPendingFill();
    // Committing typed text would be a new step, which ends the redo stack:
    // Redo waits until the text is done. So for a float holding work (see
    // `_floatHoldsWork`); one that changed nothing just ends below.
    if (this.hasPendingText() || this._floatHoldsWork()) return;
    if (this._textEditing) {
      this._commitText();
    }
    if (this._drawing) {
      const layerCtx = this._getActiveLayerCtx();
      const region = layerCtx ? this._commitStroke(layerCtx) : undefined;
      this._drawing = false;
      this._lastPoint = null;
      this._startPoint = null;
      const hadBeforeData = this._beforeDrawCanvas !== null;
      this._pushDrawHistory(false, region);
      this._clearPreview();
      this.composite();
      if (!hadBeforeData) return;
    }
    if (this._moveTempCanvas) {
      this._moveTempCanvas = null;
      this._moveStartPoint = null;
      this._pushDrawHistory();
      this.composite();
    }
    const step = this._nextStep(true);
    if (!step.length) return;
    if (this._transformManager) {
      this.cancelTransform();
    }
    this._historyIndex += step.length;
    this._replay(step, 'after');
  }

  /** Takes the document to one side of each of `entries` in turn. */
  private _replay(entries: HistoryEntry[], side: 'before' | 'after') {
    if (!entries.length) return;
    for (const entry of entries) {
      if (side === 'before') this._applyUndo(entry);
      else this._applyRedo(entry);
      this._restoreSelection(entry, side);
      this._bumpLayerRevisions(entry);
      // A crop rectangle drawn on the other size of document no longer fits it.
      if (entry.type === 'crop' && this._cropRect) this.cancelCrop();
    }
    const selectionOnly = entries.every(e => e.type === 'selection');
    if (!selectionOnly) this.composite();
    this._notifyHistory(true, selectionOnly);
  }

  private _applyUndo(entry: HistoryEntry) {
    const state = this._ctx.value?.state;
    if (!state) return;
    switch (entry.type) {
      case 'draw':
      case 'transform': {
        const layer = state.layers.find(l => l.id === entry.layerId);
        if (layer) layer.canvas.getContext('2d')!.putImageData(entry.before, 0, 0);
        break;
      }
      case 'patch': {
        replayPatch(state.layers, entry, 'before');
        break;
      }
      case 'add-layer': {
        this.dispatchEvent(new CustomEvent('layer-undo', {
          bubbles: true, composed: true,
          detail: { action: 'remove-layer', layerId: entry.layer.id },
        }));
        break;
      }
      case 'delete-layer': {
        this.dispatchEvent(new CustomEvent('layer-undo', {
          bubbles: true, composed: true,
          detail: { action: 'restore-layer', snapshot: entry.layer, index: entry.index },
        }));
        break;
      }
      case 'reorder': {
        this.dispatchEvent(new CustomEvent('layer-undo', {
          bubbles: true, composed: true,
          detail: { action: 'reorder', fromIndex: entry.toIndex, toIndex: entry.fromIndex },
        }));
        break;
      }
      case 'visibility': {
        const layer = state.layers.find(l => l.id === entry.layerId);
        if (layer) {
          layer.visible = entry.before;
          this.dispatchEvent(new CustomEvent('layer-undo', {
            bubbles: true, composed: true,
            detail: { action: 'refresh' },
          }));
        }
        break;
      }
      case 'opacity': {
        const layer = state.layers.find(l => l.id === entry.layerId);
        if (layer) {
          layer.opacity = entry.before;
          this.dispatchEvent(new CustomEvent('layer-undo', {
            bubbles: true, composed: true,
            detail: { action: 'refresh' },
          }));
        }
        break;
      }
      case 'rename': {
        const layer = state.layers.find(l => l.id === entry.layerId);
        if (layer) {
          layer.name = entry.before;
          this.dispatchEvent(new CustomEvent('layer-undo', {
            bubbles: true, composed: true,
            detail: { action: 'refresh' },
          }));
        }
        break;
      }
      case 'blend-mode': {
        const layer = state.layers.find(l => l.id === entry.layerId);
        if (layer) {
          (layer as unknown as Record<string, unknown>).blendMode = entry.before;
          this.dispatchEvent(new CustomEvent('layer-undo', {
            bubbles: true, composed: true,
            detail: { action: 'refresh' },
          }));
        }
        break;
      }
      case 'alpha-lock': {
        const layer = state.layers.find(l => l.id === entry.layerId);
        if (layer) {
          layer.alphaLocked = entry.before;
          this.dispatchEvent(new CustomEvent('layer-undo', {
            bubbles: true, composed: true,
            detail: { action: 'refresh' },
          }));
        }
        break;
      }
      case 'crop': {
        // Measured on the document as it was.
        this._symmetryOverlay.cancel(true);
        this.dispatchEvent(new CustomEvent('layer-undo', {
          bubbles: true, composed: true,
          detail: {
            action: 'crop-restore',
            layers: entry.beforeLayers,
            width: entry.beforeWidth,
            height: entry.beforeHeight,
            keepView: entry.keepView === true,
            change: entry.change, symmetry: entry.symmetry, undone: true,
          },
        }));
        break;
      }
      case 'merge': {
        this.dispatchEvent(new CustomEvent('layer-undo', {
          bubbles: true, composed: true,
          detail: {
            action: 'stack-replace',
            layers: entry.beforeLayers,
            order: entry.beforeOrder,
            activeLayerId: entry.previousActiveLayerId,
          },
        }));
        break;
      }
      case 'selection': break; // (see _restoreSelection)
    }
  }

  private _applyRedo(entry: HistoryEntry) {
    const state = this._ctx.value?.state;
    if (!state) return;
    switch (entry.type) {
      case 'draw':
      case 'transform': {
        const layer = state.layers.find(l => l.id === entry.layerId);
        if (layer) layer.canvas.getContext('2d')!.putImageData(entry.after, 0, 0);
        break;
      }
      case 'patch': {
        replayPatch(state.layers, entry, 'after');
        break;
      }
      case 'add-layer': {
        this.dispatchEvent(new CustomEvent('layer-undo', {
          bubbles: true, composed: true,
          detail: { action: 'restore-layer', snapshot: entry.layer, index: entry.index },
        }));
        break;
      }
      case 'delete-layer': {
        this.dispatchEvent(new CustomEvent('layer-undo', {
          bubbles: true, composed: true,
          detail: { action: 'remove-layer', layerId: entry.layer.id },
        }));
        break;
      }
      case 'reorder': {
        this.dispatchEvent(new CustomEvent('layer-undo', {
          bubbles: true, composed: true,
          detail: { action: 'reorder', fromIndex: entry.fromIndex, toIndex: entry.toIndex },
        }));
        break;
      }
      case 'visibility': {
        const layer = state.layers.find(l => l.id === entry.layerId);
        if (layer) {
          layer.visible = entry.after;
          this.dispatchEvent(new CustomEvent('layer-undo', {
            bubbles: true, composed: true,
            detail: { action: 'refresh' },
          }));
        }
        break;
      }
      case 'opacity': {
        const layer = state.layers.find(l => l.id === entry.layerId);
        if (layer) {
          layer.opacity = entry.after;
          this.dispatchEvent(new CustomEvent('layer-undo', {
            bubbles: true, composed: true,
            detail: { action: 'refresh' },
          }));
        }
        break;
      }
      case 'rename': {
        const layer = state.layers.find(l => l.id === entry.layerId);
        if (layer) {
          layer.name = entry.after;
          this.dispatchEvent(new CustomEvent('layer-undo', {
            bubbles: true, composed: true,
            detail: { action: 'refresh' },
          }));
        }
        break;
      }
      case 'blend-mode': {
        const layer = state.layers.find(l => l.id === entry.layerId);
        if (layer) {
          (layer as unknown as Record<string, unknown>).blendMode = entry.after;
          this.dispatchEvent(new CustomEvent('layer-undo', {
            bubbles: true, composed: true,
            detail: { action: 'refresh' },
          }));
        }
        break;
      }
      case 'alpha-lock': {
        const layer = state.layers.find(l => l.id === entry.layerId);
        if (layer) {
          layer.alphaLocked = entry.after;
          this.dispatchEvent(new CustomEvent('layer-undo', {
            bubbles: true, composed: true,
            detail: { action: 'refresh' },
          }));
        }
        break;
      }
      case 'crop': {
        // Measured on the document as it was.
        this._symmetryOverlay.cancel(true);
        this.dispatchEvent(new CustomEvent('layer-undo', {
          bubbles: true, composed: true,
          detail: {
            action: 'crop-restore',
            layers: entry.afterLayers,
            width: entry.afterWidth,
            height: entry.afterHeight,
            keepView: entry.keepView === true,
            change: entry.change, symmetry: entry.symmetry,
          },
        }));
        break;
      }
      case 'merge': {
        this.dispatchEvent(new CustomEvent('layer-undo', {
          bubbles: true, composed: true,
          detail: {
            action: 'stack-replace',
            layers: entry.afterLayers,
            order: entry.afterOrder,
            activeLayerId: entry.afterActiveLayerId,
          },
        }));
        break;
      }
      case 'selection': break; // (see _restoreSelection)
    }
  }

  public clearCanvas() {
    this.finishPendingFill();
    // Finalize any in-progress brush stroke before clearing
    if (this._drawing) {
      const layerCtx = this._getActiveLayerCtx();
      const region = layerCtx ? this._commitStroke(layerCtx) : undefined;
      this._drawing = false;
      this._lastPoint = null;
      this._startPoint = null;
      this._pushDrawHistory(true, region);
    }
    this.finishWork();
    this._captureBeforeDraw();
    const ctx = this._getActiveLayerCtx();
    if (ctx) {
      ctx.clearRect(0, 0, this._docWidth, this._docHeight);
    }
    this._pushDrawHistory(true);
    this.composite();
  }

  /**
   * Draws `layer` with the floating transform merged in by source-over, as
   * commit will, through `ctx`'s current blend mode and alpha. The merge
   * happens at viewport resolution in a scratch canvas sharing `ctx`'s
   * transform, so a drag costs no more than drawing the two separately, and
   * the merged result is clipped to the document, as the layer is.
   */
  private _drawLayerWithTransformInView(ctx: CanvasRenderingContext2D, layer: Layer, tm: TransformManager): void {
    const { width, height } = ctx.canvas;
    let scratch = this._transformViewCanvas;
    if (!scratch) scratch = this._transformViewCanvas = document.createElement('canvas');
    if (scratch.width !== width || scratch.height !== height) {
      scratch.width = width;
      scratch.height = height;
    }
    // Only the document's on-screen rectangle is ever drawn in, so only it is
    // cleared and copied.
    const m = ctx.getTransform();
    const lw = layer.canvas.width, lh = layer.canvas.height;
    const xs = [m.e, m.a * lw + m.e, m.c * lh + m.e, m.a * lw + m.c * lh + m.e];
    const ys = [m.f, m.b * lw + m.f, m.d * lh + m.f, m.b * lw + m.d * lh + m.f];
    const rx = Math.max(0, Math.floor(Math.min(...xs))), ry = Math.max(0, Math.floor(Math.min(...ys)));
    const rw = Math.min(width, Math.ceil(Math.max(...xs))) - rx;
    const rh = Math.min(height, Math.ceil(Math.max(...ys))) - ry;
    if (rw <= 0 || rh <= 0) return;
    const sctx = scratch.getContext('2d')!;
    sctx.setTransform(1, 0, 0, 1, 0, 0);
    sctx.clearRect(rx, ry, rw, rh);
    sctx.setTransform(m);
    sctx.save();
    sctx.beginPath();
    sctx.rect(0, 0, lw, lh);
    sctx.clip();
    sctx.drawImage(layer.canvas, 0, 0);
    tm.renderTransformed(sctx);
    sctx.restore();
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(scratch, rx, ry, rw, rh, rx, ry, rw, rh);
    ctx.restore();
  }

  /**
   * The layer as it will be once the active transform commits: a new canvas
   * with the floating content merged in by source-over, as
   * `TransformManager.commit` does, for flattening and sampling at document
   * resolution. Other layers, and every layer with no transform, come back as is.
   */
  private _layerWithTransform(layer: Layer, activeLayerId: string | null): HTMLCanvasElement {
    if (!this._transformManager || layer.id !== activeLayerId) return layer.canvas;
    const merged = createLayerCanvas(layer.canvas.width, layer.canvas.height);
    const ctx = merged.getContext('2d')!;
    ctx.drawImage(layer.canvas, 0, 0);
    this._transformManager.renderTransformed(ctx, { x: 0, y: 0, w: merged.width, h: merged.height });
    return merged;
  }

  /**
   * Flattens every visible layer (plus any active transform at its layer's
   * z-position) onto a new canvas at document size, without the checkerboard.
   * `background` fills the canvas first; `null` keeps transparency. Layers
   * whose ids are in `leaveOut` are skipped, as hidden ones are. With
   * `maxSide`, a larger document comes out reduced to that, for a quick look.
   */
  public renderFlattened(background: string | null = '#ffffff', leaveOut?: ReadonlySet<string>, maxSide = Infinity): HTMLCanvasElement {
    this.finishPendingFill();
    const exportCanvas = document.createElement('canvas');
    const reduce = Math.min(1, maxSide / Math.max(this._docWidth, this._docHeight));
    const width = exportCanvas.width = Math.max(1, Math.round(this._docWidth * reduce));
    const height = exportCanvas.height = Math.max(1, Math.round(this._docHeight * reduce));
    const exportCtx = exportCanvas.getContext('2d')!;
    // Averages the pixels it reduces, so a thin gap isn't skipped.
    if (reduce < 1) exportCtx.imageSmoothingQuality = 'medium';
    if (background) {
      exportCtx.fillStyle = background;
      exportCtx.fillRect(0, 0, width, height);
    }
    const state = this._ctx.value?.state;
    const layers = state?.layers ?? [];
    const activeLayerId = state?.activeLayerId ?? null;
    for (const layer of layers) {
      if (!layer.visible || leaveOut?.has(layer.id)) continue;
      exportCtx.globalAlpha = layer.opacity;
      exportCtx.globalCompositeOperation = blendModeToCompositeOp(layer.blendMode);
      // Includes active transform content at its z-position
      const content = this._layerWithTransform(layer, activeLayerId);
      if (reduce < 1) exportCtx.drawImage(content, 0, 0, width, height);
      else exportCtx.drawImage(content, 0, 0);
      exportCtx.globalCompositeOperation = 'source-over';
      exportCtx.globalAlpha = 1.0;
    }
    return exportCanvas;
  }

  public saveCanvas() {
    // Composite onto a temp canvas without checkerboard for clean export
    const exportCanvas = this.renderFlattened('#ffffff');
    const link = document.createElement('a');
    link.download = `${exportFileBaseName(this._ctx.value?.currentProject?.name)}.png`;
    link.href = exportCanvas.toDataURL('image/png');
    link.click();
  }

  // --- Coordinate conversion ---

  /**
   * Bounding rect of the display canvas, cached between layout changes.
   * getBoundingClientRect() forces a layout flush and the pointer handlers call it
   * several times per event; the cache is dropped whenever the canvas can have moved.
   */
  private _getCanvasRect(): DOMRect {
    if (!this._canvasRect) {
      this._canvasRect = this.mainCanvas.getBoundingClientRect();
    }
    return this._canvasRect;
  }

  private _invalidateCanvasRect = () => { this._canvasRect = null; };

  /** Convert viewport pointer position to document coordinates */
  private _getDocPoint(e: PointerEvent): Point {
    const rect = this._getCanvasRect();
    const k = this._clientScale(rect);
    return {
      x: ((e.clientX - rect.left) * k.x - this._panX) / this._zoom,
      y: ((e.clientY - rect.top) * k.y - this._panY) / this._zoom,
    };
  }

  /**
   * View (CSS) pixels per client pixel. 1 unless a host's CSS `zoom` (or a
   * transform) scales the editor, when the canvas is shown at another size
   * than its own CSS size.
   */
  private _clientScale(rect: DOMRect): Point {
    const w = this._vw, h = this._vh;
    return {
      x: rect.width > 0 && w > 0 ? w / rect.width : 1,
      y: rect.height > 0 && h > 0 ? h / rect.height : 1,
    };
  }

  /** Client position as a position in the display canvas's own pixels. */
  private _clientToView(clientX: number, clientY: number): Point {
    const rect = this._getCanvasRect();
    const k = this._clientScale(rect);
    return { x: (clientX - rect.left) * k.x, y: (clientY - rect.top) * k.y };
  }

  private _clientToDoc(clientX: number, clientY: number): Point {
    const rect = this._getCanvasRect();
    const k = this._clientScale(rect);
    return {
      x: ((clientX - rect.left) * k.x - this._panX) / this._zoom,
      y: ((clientY - rect.top) * k.y - this._panY) / this._zoom,
    };
  }

  // --- Panning ---

  private _startPan(e: PointerEvent) {
    this._panning = true;
    this._panStartX = e.clientX;
    this._panStartY = e.clientY;
    this._panStartOffsetX = this._panX;
    this._panStartOffsetY = this._panY;
    this._panPointerId = e.pointerId;
    this.mainCanvas.setPointerCapture(e.pointerId);
    this.mainCanvas.style.cursor = 'grabbing';
  }

  private _updatePan(e: PointerEvent) {
    if (!this._panning) return;
    const k = this._clientScale(this._getCanvasRect());
    this._panX = this._panStartOffsetX + (e.clientX - this._panStartX) * k.x;
    this._panY = this._panStartOffsetY + (e.clientY - this._panStartY) * k.y;
    this._transformManager?.updateViewport(this._zoom, { x: this._panX, y: this._panY });
    this.scheduleComposite(false);
    if (this._textEditing) this._renderTextPreview();
    if (this._cropRect) this._drawCropPreview();
  }

  private _endPan() {
    if (!this._panning) return;
    const pointerId = this._panPointerId;
    this._panning = false;
    this._panPointerId = -1;
    // Release pointer capture
    if (pointerId >= 0 && this.mainCanvas) {
      try { this.mainCanvas.releasePointerCapture(pointerId); } catch { /* already released */ }
    }
    // Restore cursor to match the active tool
    if (this._ctx.value) {
      const tool = this._ctx.value.state.activeTool;
      if (tool === 'hand') {
        this.mainCanvas.style.cursor = 'grab';
      } else if (tool === 'move') {
        this.mainCanvas.style.cursor = 'move';
      } else {
        this.mainCanvas.style.cursor = 'crosshair';
      }
    }
    this._dispatchViewportChange();
  }

  private _onWheel = (e: WheelEvent) => {
    if (e.ctrlKey || e.metaKey) {
      // Zoom anchored to cursor position
      e.preventDefault();
      if (e.deltaY === 0) return; // Pure horizontal scroll — don't zoom
      const rect = this._getCanvasRect();
      const k = this._clientScale(rect);
      const viewportX = (e.clientX - rect.left) * k.x;
      const viewportY = (e.clientY - rect.top) * k.y;

      const docX = (viewportX - this._panX) / this._zoom;
      const docY = (viewportY - this._panY) / this._zoom;

      // Scale zoom factor by delta magnitude for smooth pinch-to-zoom.
      // Clamp delta to avoid huge jumps from mouse wheel acceleration.
      const delta = Math.max(-5, Math.min(5, -e.deltaY * 0.01));
      const newZoom = Math.min(
        MAX_ZOOM,
        Math.max(
          this._minZoom,
          this._zoom * (1 + delta),
        ),
      );
      if (newZoom === this._zoom) return;

      this._panX = viewportX - docX * newZoom;
      this._panY = viewportY - docY * newZoom;
      this._zoom = newZoom;

      this._transformManager?.updateViewport(this._zoom, { x: this._panX, y: this._panY });
      this.scheduleComposite(false);
      if (this._textEditing) this._renderTextPreview();
      if (this._cropRect) this._drawCropPreview();
      this._dispatchZoomChange(true);
      return;
    }

    // Plain wheel → pan
    e.preventDefault();
    // Wheel deltas are client pixels; the pan is in display-canvas pixels.
    const k = this._clientScale(this._getCanvasRect());
    this._panX -= e.deltaX * k.x;
    this._panY -= e.deltaY * k.y;
    this._transformManager?.updateViewport(this._zoom, { x: this._panX, y: this._panY });
    this.scheduleComposite(false);
    if (this._textEditing) this._renderTextPreview();
    if (this._cropRect) this._drawCropPreview();
    this._scheduleViewportChange();
  };

  /** `coalesce` defers viewport-change to the next frame, for continuous gestures. */
  private _dispatchZoomChange(coalesce = false) {
    this.dispatchEvent(new CustomEvent('zoom-change', {
      bubbles: true,
      composed: true,
      detail: { zoom: this._zoom },
    }));
    if (coalesce) {
      this._scheduleViewportChange();
    } else {
      this._dispatchViewportChange();
    }
  }

  private _scheduleViewportChange() {
    this._viewportChangePending = true;
    this._viewportChangeScheduler.schedule();
  }

  /** Dispatch a coalesced viewport-change now rather than on the next frame. */
  public flushViewportChange() {
    if (this._viewportChangePending) this._dispatchViewportChange();
  }

  private _dispatchViewportChange() {
    this._viewportChangeScheduler.cancel();
    this._viewportChangePending = false;
    this.dispatchEvent(new CustomEvent('viewport-change', {
      bubbles: true,
      composed: true,
    }));
  }

  public zoomIn() {
    this._zoomToCenter(this._zoom * DrawingCanvas.ZOOM_STEP);
  }

  public zoomOut() {
    this._zoomToCenter(this._zoom / DrawingCanvas.ZOOM_STEP);
  }

  /** Show the whole document: 100% when it fits, otherwise fit it to the viewport. */
  public resetView() {
    if (!this.mainCanvas) return;
    this._setCenteredZoom(Math.min(1, this._fitZoom()));
    this._wholeView = { zoom: this._zoom, x: this._panX, y: this._panY };
    this._refitOnRelease = false;
  }

  /** The view as `resetView` left it, and whether a resize during a gesture put off showing the whole again. */
  private _wholeView: { zoom: number; x: number; y: number } | null = null;
  private _refitOnRelease = false;

  /** Whether the view hasn't been moved since it showed the whole document. */
  private _showsWhole(): boolean {
    const view = this._wholeView;
    return !view || (view.zoom === this._zoom && view.x === this._panX && view.y === this._panY);
  }

  /** Once the last finger's release has been dealt with, does what a resize left for then. */
  private _refitIfReleased() {
    if (!this._refitOnRelease || this.isGestureActive()) return;
    this._refitOnRelease = false;
    queueMicrotask(() => {
      if (this._ctx.value?.state.childMode && this._showsWhole() && !this.isGestureActive()) this.resetView();
    });
  }

  /** As `resetView`, in the space the canvas has now (the layout may have just changed, unreported yet). */
  public showWholeDocument() {
    this._resizeToFit();
    this.resetView();
  }

  /**
   * Shows the whole of a document whose size just changed, centred: at the
   * zoom it had, unless that no longer fits it or shows it smaller than needed.
   */
  public frameDocument() {
    if (!this.mainCanvas) return;
    if (this._ctx.value?.state.childMode) { this.resetView(); return; }
    const fit = this._fitZoom();
    this._setCenteredZoom(Math.min(fit, Math.max(this._zoom, Math.min(1, fit))));
  }

  public zoomToFit() {
    this._setCenteredZoom(this._fitZoom());
  }

  private _fitZoom(): number {
    return fitZoom(this._vw, this._vh, this._docWidth, this._docHeight);
  }

  /** The view may already be lower (the window grew, the document was cropped): zooming out then stops there, not further in. */
  private get _minZoom(): number {
    return Math.min(this._zoom, minZoom(this._vw, this._vh, this._docWidth, this._docHeight));
  }

  private _setCenteredZoom(zoom: number) {
    this._zoom = Math.min(MAX_ZOOM, Math.max(this._minZoom, zoom));
    this._panX = Math.round((this._vw - this._docWidth * this._zoom) / 2);
    this._panY = Math.round((this._vh - this._docHeight * this._zoom) / 2);
    this._transformManager?.updateViewport(this._zoom, { x: this._panX, y: this._panY });
    this.composite();
    if (this._textEditing) this._renderTextPreview();
    if (this._cropRect) this._drawCropPreview();
    this._dispatchZoomChange();
  }

  public getZoom(): number { return this._zoom; }

  public getViewport(): { zoom: number; panX: number; panY: number } {
    return { zoom: this._zoom, panX: this._panX, panY: this._panY };
  }

  /** Whether the display canvas has been sized from real layout, not the 800×600 fallback. */
  private _laidOut = false;

  /** The display canvas size in CSS pixels, saved with the viewport so a restore can tell the screen changed. */
  public getViewportSize(): { width: number; height: number } | null {
    return this._laidOut ? { width: this._vw, height: this._vh } : null;
  }

  /**
   * Restore a saved view. When it was saved on a noticeably different screen
   * size (a desktop project opened on a phone), or it would leave most of the
   * document off-screen, show the whole document instead.
   */
  public restoreViewport(
    zoom: number,
    panX: number,
    panY: number,
    savedSize?: { width: number; height: number },
  ) {
    // Measured now, not when the size observer next reports: the layout may
    // have just changed (the phone layout chosen as the document loads).
    this._resizeToFit();
    if (savedSize && this._laidOut) {
      if (!DrawingCanvas._similarSize(savedSize, { width: this._vw, height: this._vh })) {
        this.resetView();
        return;
      }
      // Keep the same document point at the centre, as a window resize does,
      // on whole pixels. A half pixel either way is dropped, not rounded up,
      // or reloads at sizes an odd pixel apart would creep the view along.
      const ox = (this._vw - savedSize.width) / 2, oy = (this._vh - savedSize.height) / 2;
      const exactX = panX + ox, exactY = panY + oy;
      panX = Math.round(panX + Math.trunc(ox));
      panY = Math.round(panY + Math.trunc(oy));
      this.setViewport(zoom, panX, panY);
      // The canvas often resizes again (the tool bar settling to the saved
      // tool's height), which takes the view back to where it was saved.
      this._resizePan = { x: panX, y: panY, dx: exactX - panX, dy: exactY - panY };
    } else {
      this.setViewport(zoom, panX, panY);
    }
    if (this._visibleDocumentFraction() < 0.5) this.resetView();
  }

  private static _similarSize(a: { width: number; height: number }, b: { width: number; height: number }): boolean {
    const close = (x: number, y: number) => Math.abs(x - y) <= Math.max(x, y) * 0.2;
    return close(a.width, b.width) && close(a.height, b.height);
  }

  /**
   * How much of the document is on screen, relative to the most that could
   * be: the whole document when it is smaller than the viewport, otherwise a
   * viewport's worth of it.
   */
  private _visibleDocumentFraction(): number {
    const docW = this._docWidth * this._zoom;
    const docH = this._docHeight * this._zoom;
    const visW = Math.max(0, Math.min(this._vw, this._panX + docW) - Math.max(0, this._panX));
    const visH = Math.max(0, Math.min(this._vh, this._panY + docH) - Math.max(0, this._panY));
    const possible = Math.min(docW, this._vw) * Math.min(docH, this._vh);
    return possible > 0 ? (visW * visH) / possible : 0;
  }

  public setViewport(zoom: number, panX: number, panY: number) {
    this._zoom = Math.min(MAX_ZOOM, Math.max(this._minZoom, zoom));
    // A zoom not allowed here keeps what was in the middle there.
    const scale = this._zoom / zoom;
    if (scale !== 1 && Number.isFinite(scale)) {
      panX = this._vw / 2 - (this._vw / 2 - panX) * scale;
      panY = this._vh / 2 - (this._vh / 2 - panY) * scale;
    }
    this._panX = panX;
    this._panY = panY;
    this._transformManager?.updateViewport(this._zoom, { x: this._panX, y: this._panY });
    this.scheduleComposite(false);
    if (this._textEditing) this._renderTextPreview();
    if (this._cropRect) this._drawCropPreview();
    this._dispatchViewportChange();
  }

  private _zoomToCenter(newZoom: number) {
    const clamped = Math.min(MAX_ZOOM, Math.max(this._minZoom, newZoom));
    if (clamped === this._zoom) return;

    const cx = this._vw / 2;
    const cy = this._vh / 2;
    const docX = (cx - this._panX) / this._zoom;
    const docY = (cy - this._panY) / this._zoom;

    this._panX = cx - docX * clamped;
    this._panY = cy - docY * clamped;
    this._zoom = clamped;

    this._transformManager?.updateViewport(this._zoom, { x: this._panX, y: this._panY });
    this.composite();
    if (this._textEditing) this._renderTextPreview();
    if (this._cropRect) this._drawCropPreview();
    this._dispatchZoomChange();
  }

  // --- Eyedropper helpers ---

  private _ensureSamplingBuffer(): CanvasRenderingContext2D {
    if (!this._samplingBuffer || this._samplingBuffer.width !== this._docWidth || this._samplingBuffer.height !== this._docHeight) {
      this._samplingBuffer = document.createElement('canvas');
      this._samplingBuffer.width = this._docWidth;
      this._samplingBuffer.height = this._docHeight;
      this._samplingDirty = true;
    }
    const ctx = this._samplingBuffer.getContext('2d', { willReadFrequently: true })!;
    if (this._samplingDirty) {
      ctx.clearRect(0, 0, this._docWidth, this._docHeight);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, this._docWidth, this._docHeight);
      const layers = this._ctx.value?.state.layers ?? [];
      const activeLayerId = this._ctx.value?.state.activeLayerId ?? null;
      for (const layer of layers) {
        if (!layer.visible) continue;
        ctx.globalAlpha = layer.opacity;
        ctx.globalCompositeOperation = blendModeToCompositeOp(layer.blendMode);
        // Includes active transform content at its z-position
        ctx.drawImage(this._layerWithTransform(layer, activeLayerId), 0, 0);
        ctx.globalCompositeOperation = 'source-over';
      }
      ctx.globalAlpha = 1;
      this._samplingDirty = false;
    }
    return ctx;
  }

  private _sampleColor(docX: number, docY: number): string | null {
    const x = Math.round(docX);
    const y = Math.round(docY);
    if (x < 0 || y < 0 || x >= this._docWidth || y >= this._docHeight) return null;

    const sampleAll = this.ctx.state.eyedropperSampleAll;

    if (sampleAll) {
      const ctx = this._ensureSamplingBuffer();
      const data = ctx.getImageData(x, y, 1, 1).data;
      return `#${data[0].toString(16).padStart(2, '0')}${data[1].toString(16).padStart(2, '0')}${data[2].toString(16).padStart(2, '0')}`;
    } else {
      const layerCtx = this._getActiveLayerCtx();
      if (!layerCtx) return null;
      const data = layerCtx.getImageData(x, y, 1, 1).data;
      if (data[3] === 0) return null;
      if (data[3] < 255) {
        const a = data[3] / 255;
        const r = Math.round(data[0] * a + 255 * (1 - a));
        const g = Math.round(data[1] * a + 255 * (1 - a));
        const b = Math.round(data[2] * a + 255 * (1 - a));
        return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
      }
      return `#${data[0].toString(16).padStart(2, '0')}${data[1].toString(16).padStart(2, '0')}${data[2].toString(16).padStart(2, '0')}`;
    }
  }

  private _renderEyedropperPreview(e: PointerEvent) {
    const previewCtx = this.previewCanvas.getContext('2d')!;
    previewCtx.clearRect(0, 0, this._vw, this._vh);
    this._guidesKey = '';

    const docPoint = this._getDocPoint(e);
    const color = this._sampleColor(docPoint.x, docPoint.y);

    // The loupe's cells are document pixels, read from what is picked from:
    // the flattened document or the active layer (not the display canvas,
    // whose device pixels differ from them by zoom and devicePixelRatio).
    const sampleAll = this.ctx.state.eyedropperSampleAll;
    const sourceCanvas = sampleAll ? this._ensureSamplingBuffer().canvas : this._getActiveLayerCtx()?.canvas;

    const GRID_SIZE = 88;
    const SWATCH_HEIGHT = 24;
    const TOTAL_HEIGHT = GRID_SIZE + SWATCH_HEIGHT + 4;
    const OFFSET = 20;

    const view = this._clientToView(e.clientX, e.clientY);
    let destX = view.x + OFFSET;
    let destY = view.y - OFFSET - TOTAL_HEIGHT;

    if (destX + GRID_SIZE > this._vw) destX = destX - GRID_SIZE - 2 * OFFSET;
    if (destY < 0) destY = destY + TOTAL_HEIGHT + 2 * OFFSET;

    previewCtx.save();
    previewCtx.imageSmoothingEnabled = false;

    if (sourceCanvas) {
      const srcX = Math.round(docPoint.x);
      const srcY = Math.round(docPoint.y);
      previewCtx.drawImage(sourceCanvas, srcX - 5, srcY - 5, 11, 11, destX, destY, GRID_SIZE, GRID_SIZE);
    }

    previewCtx.restore();

    // Grid lines
    previewCtx.strokeStyle = 'rgba(255,255,255,0.3)';
    previewCtx.lineWidth = 0.5;
    const cellSize = GRID_SIZE / 11;
    for (let i = 0; i <= 11; i++) {
      const x = destX + i * cellSize;
      const y = destY + i * cellSize;
      previewCtx.beginPath();
      previewCtx.moveTo(x, destY);
      previewCtx.lineTo(x, destY + GRID_SIZE);
      previewCtx.stroke();
      previewCtx.beginPath();
      previewCtx.moveTo(destX, y);
      previewCtx.lineTo(destX + GRID_SIZE, y);
      previewCtx.stroke();
    }

    // Center crosshair
    const cx = destX + 5 * cellSize;
    const cy = destY + 5 * cellSize;
    previewCtx.strokeStyle = '#fff';
    previewCtx.lineWidth = 1.5;
    previewCtx.strokeRect(cx, cy, cellSize, cellSize);

    // Border
    previewCtx.strokeStyle = '#555';
    previewCtx.lineWidth = 1;
    previewCtx.strokeRect(destX - 0.5, destY - 0.5, GRID_SIZE + 1, TOTAL_HEIGHT + 1);

    // Color swatch and hex label
    if (color) {
      previewCtx.fillStyle = color;
      previewCtx.fillRect(destX, destY + GRID_SIZE + 2, SWATCH_HEIGHT, SWATCH_HEIGHT);
      previewCtx.fillStyle = '#fff';
      previewCtx.font = '11px monospace';
      previewCtx.fillText(color.toUpperCase(), destX + SWATCH_HEIGHT + 6, destY + GRID_SIZE + 16);
    }
  }

  private _clearEyedropperPreview() {
    this._clearPreview();
  }

  /** Blurs a focused form field elsewhere in the app, applying a value typed in it. */
  private _blurFocusedField() {
    let el: Element | null = document.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    if (el !== this._textAreaEl && (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement)) {
      // Typing goes on into the text being edited (a font size was set, say),
      // or else to the app, whose shortcuts listen there (a touch drag, unlike
      // a click, focuses nothing itself).
      if (this._textEditing) this._textAreaEl?.focus();
      else focusEditor(this);
      el.blur();
    }
  }

  private _isInTextBox(p: Point): boolean {
    const box = this._getTextBoundingBox();
    return p.x >= box.x && p.x <= box.x + box.w && p.y >= box.y && p.y <= box.y + box.h;
  }

  /** On macOS Ctrl+click opens it, and a transform uses Ctrl+drag. */
  private _onContextMenu = (e: Event) => {
    if (this._transformManager) e.preventDefault();
  };

  private _onWindowBlur = () => {
    this._stopAirbrush();
    this._engine.suspendAirbrush();
    this._altSampling = false;
    this._clearEyedropperPreview();
    // Something may be copied elsewhere now; see paste().
    this._systemClipboardWrite = null;
  };

  /** Text copied in a field or on the page (our own copy shortcuts fire no copy event): see paste(). */
  private _onOtherCopy = () => {
    this._systemClipboardWrite = null;
  };

  // --- Brush cursor / preview ---

  private _renderBrushCursor() {
    if (!this._pointerOnCanvas) return;
    if (this._altSampling) return;
    const { activeTool } = this.ctx.state;
    const brush = this._brushDescriptor;
    const brushSize = brush.size;
    const hardness = brush.hardness;
    if (activeTool !== 'pencil' && activeTool !== 'eraser') return;

    const previewCtx = this.previewCanvas.getContext('2d')!;

    const cx = this._lastPointerScreenX;
    const cy = this._lastPointerScreenY;
    const outerRadius = (brushSize / 2) * this._zoom;

    // Over a handle or while placing the centre, a press doesn't paint.
    if (this._symmetryOverlay.cursorAt({ x: cx, y: cy })) return;
    // Where symmetry will repeat the stroke, a fainter ring each; a dot when
    // there are so many that large rings would hide the drawing.
    const copies = this._symmetryOverlay.copiesOf({ x: cx, y: cy });
    this._renderCopyRings(previewCtx, copies, Math.max(1.5, copies.length > 7 ? Math.min(3, outerRadius) : outerRadius));

    // Outer ring: black + white (inverted outline)
    previewCtx.beginPath();
    previewCtx.arc(cx, cy, outerRadius, 0, Math.PI * 2);
    previewCtx.strokeStyle = 'rgba(0,0,0,0.7)';
    previewCtx.lineWidth = 1.5;
    previewCtx.stroke();
    previewCtx.beginPath();
    previewCtx.arc(cx, cy, outerRadius, 0, Math.PI * 2);
    previewCtx.strokeStyle = 'rgba(255,255,255,0.7)';
    previewCtx.lineWidth = 0.75;
    previewCtx.stroke();

    // Inner dashed ring for hardness
    // A sampled tip has its own edge, which the hardness doesn't shape.
    if (hardness < 1 && brush.tip.shape !== 'image') {
      const innerRadius = outerRadius * hardness;
      previewCtx.beginPath();
      previewCtx.arc(cx, cy, innerRadius, 0, Math.PI * 2);
      previewCtx.setLineDash([3, 3]);
      previewCtx.strokeStyle = 'rgba(255,255,255,0.5)';
      previewCtx.lineWidth = 0.75;
      previewCtx.stroke();
      previewCtx.setLineDash([]);
    }
  }

  private _renderCopyRings(ctx: CanvasRenderingContext2D, copies: readonly Point[], radius: number) {
    for (const p of copies) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(0,0,0,0.3)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.45)';
      ctx.lineWidth = 0.75;
      ctx.stroke();
    }
  }

  private _renderStampCursor() {
    if (!this._pointerOnCanvas || this._transformManager) return;
    const img = this.ctx.state.stampImage;
    if (!img || img.naturalWidth <= 0 || img.naturalHeight <= 0) return;

    const previewCtx = this.previewCanvas.getContext('2d')!;
    const size = this.ctx.state.stampSize;
    const scale = size / Math.max(img.naturalWidth, img.naturalHeight);
    const w = Math.max(1, img.naturalWidth * scale) * this._zoom;
    const h = Math.max(1, img.naturalHeight * scale) * this._zoom;
    const x = this._lastPointerScreenX - w / 2;
    const y = this._lastPointerScreenY - h / 2;

    previewCtx.save();
    previewCtx.globalAlpha = 0.55;
    previewCtx.drawImage(img, x, y, w, h);
    previewCtx.globalAlpha = 1;
    previewCtx.strokeStyle = 'rgba(255,255,255,0.9)';
    previewCtx.lineWidth = 1;
    previewCtx.setLineDash([4, 3]);
    previewCtx.strokeRect(x - 0.5, y - 0.5, w + 1, h + 1);
    previewCtx.restore();
  }

  private _renderPreview() {
    const previewCtx = this.previewCanvas?.getContext('2d');
    if (!previewCtx) return;
    // TransformManager owns the preview canvas while a float is active. Any
    // general preview refresh must delegate to it so the outline and handles
    // remain populated after reactive updates or canvas clears.
    if (this._transformManager) {
      this._transformManager.renderPreview();
      return;
    }

    const { activeTool } = this.ctx.state;

    if (activeTool === 'pencil' || activeTool === 'eraser' || activeTool === 'eyedropper' || activeTool === 'stamp') {
      this._clearPreview();

      if (this._altSampling || activeTool === 'eyedropper') {
        return;
      }

      if (activeTool === 'stamp') {
        this._renderStampCursor();
      } else if (!this._drawing) {
        this._renderBrushCursor();
      }
    } else if (this._guidesKey || this._symmetryOverlay.visible || activeTool === 'fill') {
      // (Fill has its rings to clear even when no guides show.)
      // The guides come and go with the shape tools too, under the shape being drawn.
      if (this._drawing && this._shapeEnd && isShapeTool(activeTool)) this._renderShapePreview(activeTool, this._shapeEnd);
      else this._clearPreview();
      const at = { x: this._lastPointerScreenX, y: this._lastPointerScreenY };
      if (activeTool === 'fill' && this._pointerOnCanvas && !this._symmetryOverlay.cursorAt(at)) {
        this._renderCopyRings(previewCtx, this._symmetryOverlay.copiesOf(at), 4);
      }
    }
  }

  private _renderShapePreview(tool: ShapeType, end: Point) {
    this._shapeEnd = end;
    this._clearPreview();
    // Preview on overlay with pan transform
    const previewCtx = this.previewCanvas.getContext('2d')!;
    previewCtx.save();
    previewCtx.translate(this._panX, this._panY);
    previewCtx.scale(this._zoom, this._zoom);
    this._drawShape(previewCtx, tool, end);
    previewCtx.restore();
  }

  /** The shape under way, with its symmetry copies: the same call for the preview and the layer. */
  private _drawShape(ctx: CanvasRenderingContext2D, tool: ShapeType, end: Point) {
    const { strokeColor, fillColor, useFill } = this.ctx.state;
    drawSymmetricShape(ctx, this._strokeSymmetry, tool, this._startPoint!, end, strokeColor, fillColor, useFill, this._brushDescriptor.size);
  }

  // --- Pointer events ---

  private _onPointerDown(e: PointerEvent) {
    this.finishPendingFill();
    // Re-measure once per gesture: panels and toolbars may have shifted the canvas
    // since the last pointer interaction.
    this._invalidateCanvasRect();
    if (!this._replayingTap) {
      // A touch while a pen is down is a resting palm, not a second finger.
      if (e.pointerType === 'touch' && [...this._pointers.values()].some(p => p.type === 'pen')) {
        this._palmPointers.add(e.pointerId);
        return;
      }
      // A pen landing while touches are down: they are a resting palm. Undo
      // what they started and ignore them until they lift.
      if (e.pointerType === 'pen') {
        for (const [id, p] of this._pointers) {
          if (p.type !== 'touch') continue;
          this._cancelCurrentTool(id, true);
          this._pointers.delete(id);
          this._palmPointers.add(id);
        }
        this._pendingTap = null;
        this._dismissingPress = null;
        this._pinching = false;
      }
      // A primary pointer means no other of its kind is down: any still
      // listed lost its release (lifted off the canvas, say).
      if (e.isPrimary) {
        for (const [id, p] of this._pointers) {
          if (id !== e.pointerId && p.type === e.pointerType) this._pointers.delete(id);
        }
        if (this._pointers.size < 2) this._pinching = false;
      }
      // A value typed in a panel field applies when the field blurs, which
      // this press would only do after this handler; apply it first. It may
      // move the float: the press means what was on screen.
      if (e.button === 0) {
        const tm = this._transformManager;
        const p = this._getDocPoint(e);
        const drawn = tm && { kind: tm.hitKind(p), button: tm.buttonAt(p), values: this.getTransformValues() };
        this._blurFocusedField();
        // Off the float, a press that applied a value shows it rather than
        // committing it unseen.
        if (tm && drawn && tm === this._transformManager && (drawn.kind !== tm.hitKind(p)
          || (drawn.kind === 'outside' && !this._transformValuesEqual(drawn.values, this.getTransformValues())))) {
          this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
          // A button as drawn still acts on release; anything else, the float
          // has moved out from under, so this press only applied the value.
          if (drawn.button) tm.pressButton(drawn.button);
          this.mainCanvas.setPointerCapture(e.pointerId);
          return;
        }
      }
    }
    // Track all active pointers for multi-touch
    this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });

    // Two fingers → enter pinch/pan mode
    if (this._pointers.size === 2) {
      this._enterPinchMode(e);
      return;
    }

    // More than 2 fingers → ignore
    if (this._pointers.size > 2) return;

    if (!this._ctx.value) return;

    // Middle mouse button → always pan
    if (e.button === 1) {
      e.preventDefault();
      this._startPan(e);
      return;
    }

    if (e.button !== 0) {
      // Not a gesture we track (e.g. right-click, whose pointerup a context
      // menu can swallow); don't leave it counted as a pointer down.
      this._pointers.delete(e.pointerId);
      return;
    }

    // The press that closes a popover would paint where it lands. (A float's ✓/✗ is meant all the same.)
    if (!this._replayingTap && takeDismissingPress(e) && !this._transformManager?.hitTestButton(this._getDocPoint(e))) {
      this._dismissingPress = { down: e, moves: [] };
      this.mainCanvas.setPointerCapture(e.pointerId);
      // Text being typed keeps its field, as below.
      if (this.ctx.state.activeTool === 'text') e.preventDefault();
      return;
    }

    const tm = this._transformManager;
    const hand = this.ctx.state.activeTool === 'hand';
    // Touch gets bigger handles and buttons, laid out differently; a first
    // tap on the ✓/✗ drawn for the mouse still means them.
    if (tm && e.pointerType === 'touch' && !tm.touchMode && !tm.hitTestButton(this._getDocPoint(e))) {
      const p = this._getDocPoint(e);
      const drawn = tm.hitKind(p);
      tm.setTouchMode(true);
      // The bigger touch layout puts something else under the finger than
      // what was on screen: this tap only switches layouts. (Under the hand
      // tool, which pans everywhere else, only a button counts.)
      if (hand ? tm.hitTestButton(p) : tm.hitKind(p) !== drawn) return;
    }

    // The hand tool pans, a float or not; only the float's ✓/✗ still take a
    // press (a pasted or dropped float can be active under it).
    if (tm && hand && !tm.hitTestButton(this._getDocPoint(e))) {
      this._startPan(e);
      return;
    }

    // TransformManager intercepts all pointer events when active
    if (tm) {
      const p = this._getDocPoint(e);
      const modifiers = { shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey };
      // A pen tap drifts more than a click.
      tm.onPointerDown(p, modifiers, e.pointerType === 'pen' ? HANDLE_CONFIG_TOUCH.outsideDragThreshold : undefined);
      if (!this._replayingTap) this.mainCanvas.setPointerCapture(e.pointerId);
      return;
    }

    const { activeTool } = this.ctx.state;

    // The symmetry's centre: one of its handles, or "Move centre". Before the tap tools: it is dragged,
    // so it needs the press itself, not one played back when the finger has gone.
    if (!this._replayingTap && this._symmetryOverlay.pointerDown(this._clientToView(e.clientX, e.clientY), e.pointerType === 'touch')) {
      this.mainCanvas.setPointerCapture(e.pointerId);
      return;
    }

    if (e.pointerType === 'touch' && !this._replayingTap && (
      activeTool === 'stamp' || activeTool === 'fill' || activeTool === 'eyedropper'
      // A new text box, or committing one by tapping outside it.
      || (activeTool === 'text' && (!this._textEditing || !this._isInTextBox(this._getDocPoint(e)))))) {
      // Keeps the text box's textarea focusable, as below.
      if (activeTool === 'text') e.preventDefault();
      if (activeTool === 'stamp') {
        // The second press of a double-click on ✓/✗ is judged when it lands,
        // not when the finger lifts (a held press would outlast the window).
        const ended = this._floatButtonEnd;
        this._floatButtonEnd = null;
        if (ended && e.timeStamp - ended.time < 400
            && Math.hypot(e.clientX - ended.x, e.clientY - ended.y) < 6) return;
      }
      this._pendingTap = { pointerId: e.pointerId, down: e };
      return;
    }

    // Alt-hold eyedropper modifier for drawing tools
    if (e.altKey && (activeTool === 'pencil' || activeTool === 'eraser')) {
      this._altSampling = true;
      const p = this._getDocPoint(e);
      const color = this._sampleColor(p.x, p.y);
      if (color) this.ctx.setStrokeColor(color);
      return;
    }

    // Hand tool → pan
    if (activeTool === 'hand') {
      this._startPan(e);
      return;
    }

    if (activeTool === 'crop') {
      this.mainCanvas.setPointerCapture(e.pointerId);
      const p = this._getDocPoint(e);
      this._handleCropPointerDown(p, e.pointerType === 'touch');
      return;
    }

    // Eyedropper tool → sample color
    if (activeTool === 'eyedropper') {
      const p = this._getDocPoint(e);
      const color = this._sampleColor(p.x, p.y);
      if (color) this.ctx.setStrokeColor(color);
      return;
    }

    // Block drawing on invisible layers — all tools below modify the active layer
    const activeLayer = this.ctx.state.layers.find(l => l.id === this.ctx.state.activeLayerId);
    if (activeLayer && !activeLayer.visible) return;

    // Move tool → translate active layer
    if (activeTool === 'move') {
      this.mainCanvas.setPointerCapture(e.pointerId);
      if (this._transformManager) this.commitTransform();
      const p = this._getDocPoint(e);
      this._captureBeforeDraw();
      const layerCtx = this._getActiveLayerCtx();
      if (!layerCtx) return;
      // The layer as it was is what gets moved: the copy just captured for
      // history, which nothing writes to until the move ends.
      this._moveTempCanvas = this._beforeDrawCanvas;
      this._moveStartPoint = p;
      return;
    }

    // A held tap's pointer is gone by the time it is carried out.
    if (!this._replayingTap) this.mainCanvas.setPointerCapture(e.pointerId);
    const p = this._getDocPoint(e);

    if (activeTool === 'select') {
      this._handleSelectPointerDown(p);
      return;
    }

    if (activeTool === 'fill') {
      // Apply the fill to the nearest document pixel.
      const fx = Math.round(p.x);
      const fy = Math.round(p.y);
      if (fx >= 0 && fy >= 0 && fx < this._docWidth && fy < this._docHeight) {
        const layerCtx = this._getActiveLayerCtx();
        if (layerCtx) {
          this._fill = { plan: planSymmetricFill(layerCtx, fx, fy, this._symmetryTransforms(), this.ctx.state.strokeColor, undefined, this._activeLayer()?.alphaLocked === true),
            ctx: layerCtx, layerId: this.ctx.state.activeLayerId };
          this._advanceFill(false);
          if (this._fill) this.dispatchEvent(new Event('fill-pending-change', { bubbles: true, composed: true }));
        }
      }
      return;
    }

    if (activeTool === 'stamp') {
      const ended = this._floatButtonEnd;
      this._floatButtonEnd = null;
      if (ended && e.timeStamp - ended.time < 400
          && Math.hypot(e.clientX - ended.x, e.clientY - ended.y) < 6) return;
      // TransformManager intercept above handles active transforms.
      // Commit any active transform, then place a new stamp.
      if (this._transformManager) this.commitTransform();
      if (this.ctx.state.stampImage) {
        this._clearPreview();
        this._createStampAsTransform(
          this.ctx.state.stampImage,
          p.x,
          p.y,
          this.ctx.state.stampSize,
          e.pointerType === 'touch',
        );
      }
      return;
    }

    if (activeTool === 'text') {
      // Prevent mousedown compatibility event from stealing focus from
      // the hidden textarea. Without this, the browser's default mousedown
      // behavior blurs the textarea, causing keyboard shortcuts to fire
      // instead of typing into the text tool.
      e.preventDefault();
      if (this._textEditing) {
        // Check if click is inside the text bounding box -> place caret / start selection
        const box = this._getTextBoundingBox();
        if (p.x >= box.x && p.x <= box.x + box.w && p.y >= box.y && p.y <= box.y + box.h) {
          const offset = this._pointToTextOffset(p);
          if (this._textAreaEl) {
            // Put back if this finger turns out to start a pinch.
            this._textSelectionBeforePress = [this._textAreaEl.selectionStart, this._textAreaEl.selectionEnd];
            this._textAreaEl.selectionStart = offset;
            this._textAreaEl.selectionEnd = offset;
          }
          this._textSelectAnchor = offset;
          this._textSelecting = true;
          this._startTextCursorBlink();
          this._renderTextPreview();
          return;
        }
        // Click outside -> commit current text
        this._commitText();
        return;
      }
      // Start new text session
      this._textPosition = p;
      this._textEditing = true;
      if (this._textAreaEl) {
        this._textAreaEl.value = '';
        this._textAreaEl.focus();
      }
      this._startTextCursorBlink();
      this._renderTextPreview();
      return;
    }

    this._drawing = true;
    this._lastPoint = p;
    this._startPoint = p;
    this._shapeEnd = null;
    this._strokeSymmetry = this._symmetryTransforms();

    if (activeTool === 'pencil' || activeTool === 'eraser') {
      // Clear the brush cursor ring from the preview canvas before drawing starts
      this._clearPreview();
      this._captureBeforeDraw();
      const desc = this._brushDescriptor;
      const color = this.ctx.state.strokeColor;
      const eraser = this.ctx.state.activeTool === 'eraser';
      this._engine.begin(desc, color, eraser, this._docWidth, this._docHeight, {
        stabilizerMs: stabilizerTimeConstant(this.ctx.state.stabilizer),
        secondaryColor: this.ctx.state.fillColor,
        alphaLocked: this._activeLayer()?.alphaLocked === true,
        symmetry: this._strokeSymmetry,
        // Client (screen) pixels per document pixel, through a host's CSS zoom too.
        viewScale: this._zoom / this._clientScale(this._getCanvasRect()).x,
      });
      // The tint scratch canvas is only cleared inside the previous stroke's bounds,
      // so wipe it once per stroke before reusing it.
      this._strokeTintNeedsClear = true;
      this._tintPreviewNeedsCopy = true;
      const layerCtx = desc.ink.wetness > 0 ? this._getActiveLayerCtx() ?? undefined : undefined;
      this._engine.stroke(p.x, p.y, normalizePointerPressure(e), layerCtx, e.timeStamp, { ...pointerTilt(e), twist: pointerTwist(e) });
      this._startAirbrush();
      this.composite();
    }
  }

  private _onPointerMove(e: PointerEvent) {
    if (this._palmPointers.has(e.pointerId)) return;
    // A mouse release never seen (a context menu took it, say) leaves a
    // gesture running with no button held: end it where it was last pressed.
    const tracked = this._pointers.get(e.pointerId);
    if (e.pointerType === 'mouse' && e.buttons === 0 && tracked) {
      this._onPointerUp(releasedAt(e, tracked.x, tracked.y));
      return;
    }

    // While another pointer is down, a pen or mouse merely hovering moves
    // nothing (the gesture under way would follow it).
    if (!tracked && this._pointers.size > 0) return;

    // Update pointer position
    if (tracked) {
      this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: tracked.type });
    }

    const view = this._clientToView(e.clientX, e.clientY);
    this._lastPointerScreenX = view.x;
    this._lastPointerScreenY = view.y;

    const held = this._dismissingPress;
    if (held && held.down.pointerId === e.pointerId) {
      // Its release went unseen (the canvas was out of the page): it is over.
      if (!tracked) {
        this._dismissingPress = null;
        return;
      }
      held.moves.push(e);
      // A finger or pen tap drifts more than a click.
      if (Math.hypot(e.clientX - held.down.clientX, e.clientY - held.down.clientY) > (e.pointerType === 'mouse' ? 4 : 10)) {
        this._dismissingPress = null;
        this._onPointerDown(held.down);
        for (const move of held.moves) this._onPointerMove(move);
      }
      return;
    }

    // Handle pinch/pan gesture
    if (this._pinching) {
      this._updatePinch();
      return;
    }

    if (!this._ctx.value) return;

    // A middle-button pan, also during a transform.
    if (this._panning) {
      this._updatePan(e);
      return;
    }

    if (this._symmetryOverlay.dragging) {
      this._symmetryOverlay.pointerMove(view);
      return;
    }

    // TransformManager intercepts all pointer events when active
    if (this._transformManager) {
      const p = this._getDocPoint(e);
      const modifiers = { shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey };
      const before = this.getTransformValues();
      const changed = this._transformManager.onPointerMove(p, modifiers);
      // On the canvas itself, whose own cursor would hide the host's. The
      // next update resets it once the transform ends.
      this.mainCanvas.style.cursor = this._transformCursor(p);
      if (changed) {
        // The float isn't on its layer until commit, so layer pixels (and the
        // thumbnails drawn from them) stay as they are; only the sampling
        // buffer, which merges the float in, goes stale.
        this.invalidateSamplingBuffer();
        this.scheduleComposite(false);
        const after = this.getTransformValues();
        if (!this._transformValuesEqual(before, after)) {
          this._dispatchTransformChange();
        }
      }
      return;
    }

    {
      const activeTool = this.ctx.state.activeTool;

      // Held down and dragged, a mouse or pen picks where the loupe is, so
      // what it's let go on is the colour, as with a finger (which picks as
      // it lifts).
      const pickHere = () => {
        // Not when Alt comes down in the middle of a stroke.
        if (!tracked || e.pointerType === 'touch' || !(e.buttons & 1) || this._drawing) return;
        const p = this._getDocPoint(e);
        const color = this._sampleColor(p.x, p.y);
        if (color) this.ctx.setStrokeColor(color);
      };

      if (activeTool === 'eyedropper') {
        this._renderEyedropperPreview(e);
        pickHere();
        return;
      }

      if (this._altSampling || (e.altKey && (activeTool === 'pencil' || activeTool === 'eraser'))) {
        this._altSampling = e.altKey;
        if (!e.altKey) {
          this._clearEyedropperPreview();
          return;
        }
        this._renderEyedropperPreview(e);
        pickHere();
        return;
      }
    }

    if (this._textSelecting) {
      const p = this._getDocPoint(e);
      const offset = this._pointToTextOffset(p);
      if (this._textAreaEl) {
        const anchor = this._textSelectAnchor;
        this._textAreaEl.selectionStart = Math.min(anchor, offset);
        this._textAreaEl.selectionEnd = Math.max(anchor, offset);
      }
      this._renderTextPreview();
      return;
    }

    const { activeTool } = this.ctx.state;

    if (activeTool === 'crop') {
      this._handleCropPointerMove(e);
      return;
    }

    if (activeTool === 'move' && this._moveTempCanvas && this._moveStartPoint) {
      const p = this._getDocPoint(e);
      let dx = p.x - this._moveStartPoint.x;
      let dy = p.y - this._moveStartPoint.y;
      // Shift constrains to dominant axis
      if (e.shiftKey) {
        if (Math.abs(dx) > Math.abs(dy)) {
          dy = 0;
        } else {
          dx = 0;
        }
      }
      const layerCtx = this._getActiveLayerCtx();
      if (layerCtx) {
        layerCtx.clearRect(0, 0, this._docWidth, this._docHeight);
        layerCtx.drawImage(this._moveTempCanvas, Math.round(dx), Math.round(dy));
        this.scheduleComposite();
      }
      return;
    }

    if (activeTool === 'select') {
      this._handleSelectPointerMove(e);
      return;
    }

    if (activeTool === 'stamp') {
      this._renderPreview();
      return;
    }

    // Render brush cursor when hovering (not drawing)
    if (!this._drawing && (activeTool === 'pencil' || activeTool === 'eraser' || activeTool === 'fill')) {
      this._renderPreview();
    }
    if (!this._drawing && usesSymmetry(activeTool)) {
      this.mainCanvas.style.cursor = this._symmetryOverlay.cursorAt(view) ?? 'crosshair';
    }

    if (!this._drawing || !this._lastPoint) return;
    const p = this._getDocPoint(e);

    if (activeTool === 'pencil' || activeTool === 'eraser') {
      const desc = this._brushDescriptor;
      const layerCtx = desc.ink.wetness > 0 ? this._getActiveLayerCtx() ?? undefined : undefined;
      // A fast pen reports several samples per frame; feed the brush each one
      // rather than letting the spline guess the curve between frames.
      // Samples that don't move still count: their time lets the stabilizer
      // catch up, and their pressure may be a lift.
      for (const sample of coalescedSamples(e)) {
        const sp = sample === e ? p : this._getDocPoint(sample);
        this._engine.stroke(sp.x, sp.y, normalizePointerPressure(sample), layerCtx, sample.timeStamp, { ...pointerTilt(sample), twist: pointerTwist(sample) });
      }
      this._lastPoint = p;
      // A blur stopped the loop; a pen still moving brings it back.
      this._startAirbrush();
      // The stroke stays in the engine's buffer until pointerup; the layer is unchanged.
      this.scheduleComposite(false);
    } else if (isShapeTool(activeTool)) {
      this._renderShapePreview(activeTool, p);
    }
  }

  /** What the pointer is over once a gesture ends, while a transform is still active. */
  private _refreshTransformCursor(e: PointerEvent) {
    if (this._transformManager) this.mainCanvas.style.cursor = this._transformCursor(this._getDocPoint(e));
  }

  /** The cursor over `p` during a transform; under the hand tool, which only pans, the float's own except on ✓/✗. */
  private _transformCursor(p: Point): string {
    const cursor = this._transformManager!.getCursor(p);
    return this.ctx.state.activeTool === 'hand' && cursor !== 'pointer' ? 'grab' : cursor;
  }

  private _onPointerUp(e: PointerEvent) {
    if (this._palmPointers.delete(e.pointerId)) return;
    // Remove pointer from tracking
    this._pointers.delete(e.pointerId);
    this._refitIfReleased();

    // End pinch mode when fewer than 2 pointers
    if (this._pinching) {
      if (this._pointers.size < 2) {
        this._pinching = false;
      }
      return;
    }

    if (!this._ctx.value) return;

    if (this._dismissingPress?.down.pointerId === e.pointerId) {
      this._dismissingPress = null;
      this._renderPreview();
      return;
    }

    const tap = this._pendingTap;
    if (tap && tap.pointerId === e.pointerId) {
      this._pendingTap = null;
      // The eyedropper samples, and a stamp (previewed under the finger) lands,
      // where the finger lifts; the rest act where it landed, unless it slid
      // off into a drag.
      const tool = this.ctx.state.activeTool;
      const slid = Math.hypot(e.clientX - tap.down.clientX, e.clientY - tap.down.clientY) > 10;
      const r = this._getCanvasRect();
      const onCanvas = e.clientX >= r.left && e.clientX <= r.left + r.width && e.clientY >= r.top && e.clientY <= r.top + r.height;
      const act = tool === 'eyedropper' || tool === 'stamp' ? (onCanvas ? e : null) : slid ? null : tap.down;
      if (act) {
        this._replayingTap = true;
        try {
          this._onPointerDown(act);
        } finally {
          this._replayingTap = false;
          this._pointers.delete(e.pointerId);
        }
      }
      return;
    }

    // A middle-button pan, also during a transform.
    if (this._panning) {
      this._endPan();
      this._refreshTransformCursor(e);
      return;
    }

    if (this._symmetryOverlay.dragging) {
      this._symmetryOverlay.pointerUp();
      return;
    }

    // TransformManager intercepts all pointer events when active
    if (this._transformManager) {
      const p = this._getDocPoint(e);
      const result = this._transformManager.onPointerUp(p);
      if (result === 'commit' || result === 'commit-button') {
        this.commitTransform();
      } else if (result === 'cancel-button') {
        this.cancelTransform();
      }
      // The second click of a double-click on ✓/✗ lands on the canvas, where
      // the stamp tool would drop a stray stamp.
      if (result === 'commit-button' || result === 'cancel-button') {
        this._floatButtonEnd = { time: e.timeStamp, x: e.clientX, y: e.clientY };
      }
      this.composite();
      this._refreshTransformCursor(e);
      return;
    }

    if (this._textSelecting) {
      this._textSelecting = false;
      return;
    }

    const { activeTool } = this.ctx.state;

    if (activeTool === 'crop') {
      this._handleCropPointerUp();
      return;
    }

    // If a brush/shape stroke was in progress but the tool changed mid-stroke
    // (e.g. via keyboard shortcut), finalize the orphaned stroke now.
    // Select, stamp, move, hand, and fill never set _drawing, so _drawing
    // being true here means the tool switched away from a brush/shape tool.
    if (this._drawing && activeTool !== 'pencil' &&
        activeTool !== 'eraser' && !isShapeTool(activeTool)) {
      const layerCtx = this._getActiveLayerCtx();
      const region = layerCtx ? this._commitStroke(layerCtx) : undefined;
      this._drawing = false;
      this._lastPoint = null;
      this._startPoint = null;
      this._pushDrawHistory(true, region);
      this.composite();
      return;
    }

    // Same for the move tool: if a move drag was in progress but the tool
    // changed, finalize it so the partial move is recorded in history.
    if (this._moveTempCanvas && activeTool !== 'move') {
      this._moveTempCanvas = null;
      this._moveStartPoint = null;
      this._pushDrawHistory(true);
      this.composite();
      return;
    }

    if (activeTool === 'move' && this._moveTempCanvas) {
      this._moveTempCanvas = null;
      this._moveStartPoint = null;
      // Records the layer as last rendered; a click without a drag (or a drag
      // back to the start) changes nothing and records nothing.
      this._pushDrawHistory();
      this.composite();
      return;
    }

    if (activeTool === 'select') {
      this._handleSelectPointerUp(e);
      return;
    }

    // Stamp transforms are handled by the TransformManager intercept above.

    if (!this._drawing) return;
    const p = this._getDocPoint(e);

    let region: PixelRect | PixelRect[] | undefined;
    if (isShapeTool(activeTool)) {
      // Capture before draw for shapes (they only commit on pointerup)
      this._captureBeforeDraw();
      // Commit shape to active layer
      const layerCtx = this._getActiveLayerCtx();
      if (layerCtx) {
        region = symmetricShapeRegion(this._strokeSymmetry, this._startPoint!, p, this._brushDescriptor.size, this._docWidth, this._docHeight);
        this._drawShape(layerCtx, activeTool, p);
      }
      this._clearPreview();
    }

    // Commit engine stroke buffer to layer before capturing history
    if (activeTool === 'pencil' || activeTool === 'eraser') {
      const layerCtx = this._getActiveLayerCtx();
      if (layerCtx) {
        // Time owed since the last frame is still owed: density follows the clock, not the frames.
        if (this._engine.airbrushActive) this._engine.tick(e.timeStamp);
        region = this._commitStroke(layerCtx);
      }
    }

    this._drawing = false;
    this._lastPoint = null;
    this._startPoint = null;
    this._pushDrawHistory(false, region);
    this.composite();
  }

  private _onPointerEnter = (e: PointerEvent) => {
    this._pointerOnCanvas = true;
    const view = this._clientToView(e.clientX, e.clientY);
    this._lastPointerScreenX = view.x;
    this._lastPointerScreenY = view.y;
    this._renderPreview();
  };

  private _onPointerLeave(e: PointerEvent) {
    this._pointerOnCanvas = false;
    this._renderPreview();
    if (this._pinching) {
      return;
    }
    // Only a pointer still down has a gesture to end (a lifted palm's leave
    // follows its release).
    if (!this._pointers.has(e.pointerId)) return;
    // If this pointer is captured, pointerleave is spurious — the real
    // end-of-interaction will arrive as pointerup or pointercancel.
    try {
      if (this.mainCanvas.hasPointerCapture(e.pointerId)) {
        return;
      }
    } catch {
      // hasPointerCapture can throw if canvas is not in DOM
    }
    this._onPointerUp(e);
  }

  private _onPointerCancel(e: PointerEvent) {
    if (this._palmPointers.delete(e.pointerId)) return;
    this._pointers.delete(e.pointerId);
    this._refitIfReleased();
    if (this._pendingTap?.pointerId === e.pointerId) this._pendingTap = null;
    if (this._dismissingPress?.down.pointerId === e.pointerId) this._dismissingPress = null;
    if (this._pinching) {
      if (this._pointers.size < 2) {
        this._pinching = false;
      }
    } else {
      // Single-pointer cancel: discard any in-progress tool operation
      this._cancelCurrentTool(e.pointerId);
    }
  }

  /**
   * Cancel any in-progress tool operation and release pointer capture.
   * Called when a second pointer arrives (entering pinch/pan mode).
   */
  /** `revert`: the gesture turned out to be a pinch's first finger, so undo what it started. */
  private _cancelCurrentTool(pointerId: number, revert = false) {
    // Release pointer capture if held
    try { this.mainCanvas.releasePointerCapture(pointerId); } catch { /* not captured */ }

    // Cancel brush/shape strokes
    this._stopAirbrush();
    this._engine.cancel();
    if (this._drawing) {
      this._drawing = false;
      this._lastPoint = null;
      this._startPoint = null;
      // Restore layer to before the stroke
      if (this._beforeDrawCanvas) {
        const layerCtx = this._getActiveLayerCtx();
        if (layerCtx) {
          this._restoreBeforeDraw(layerCtx);
        }
        this._beforeDrawCanvas = null;
      }
      // Clear shape preview
      this._clearPreview();
      this.composite();
    }

    this._symmetryOverlay.cancel();

    // Cancel panning
    if (this._panning) {
      this._endPan();
    }

    // End a transform gesture where it is (or was, for a pinch), so a finger
    // left on the screen stops driving it and a drafted warp is redone in full.
    if (this._transformManager?.cancelInteraction(revert)) {
      this.composite();
    }

    // Cancel move tool drag
    if (this._moveTempCanvas) {
      if (this._beforeDrawCanvas) {
        const layerCtx = this._getActiveLayerCtx();
        if (layerCtx) {
          this._restoreBeforeDraw(layerCtx);
        }
        this._beforeDrawCanvas = null;
      }
      this._moveTempCanvas = null;
      this._moveStartPoint = null;
      this.composite();
    }

    // A caret placed (or text selected) by a pinch's first finger goes back.
    if (this._textSelecting) {
      this._textSelecting = false;
      if (revert && this._textAreaEl && this._textSelectionBeforePress) {
        [this._textAreaEl.selectionStart, this._textAreaEl.selectionEnd] = this._textSelectionBeforePress;
        this._renderTextPreview();
      }
    }

    // Cancel selection drawing (but keep existing float)
    if (this._selectionDrawing) {
      this._selectionDrawing = false;
      this._clearPreview();
    }

    // Cancel crop drag (keep existing rect, normalized so it stays committable;
    // for a pinch, the rect as it was before)
    const wasCropGesture = this._cropDragging || this._cropHandle !== null;
    if (revert && this._cropDragging) this._cropRect = this._cropRectBeforeNew;
    else if (revert && this._cropHandle !== null && this._cropRectOrigin) this._cropRect = { ...this._cropRectOrigin };
    this._cropDragging = false;
    this._cropHandle = null;
    this._cropDragOrigin = null;
    this._cropRectOrigin = null;
    if (wasCropGesture && this._cropRect) {
      const ratio = parseAspectRatio(this._ctx.value?.state.cropAspectRatio ?? 'free');
      const rect = this._normalizeCropRect(this._cropRect, ratio);
      this._cropRect = rect.w < 1 || rect.h < 1 ? null : rect;
      if (this._cropRect) {
        this._drawCropPreview();
      } else {
        this._clearCropPreview();
      }
    }
    this._updateCropActions();
  }

  /** Enter pinch/pan mode: cancel current tool, initialize pinch tracking */
  private _enterPinchMode(e: PointerEvent) {
    // A held tap becomes the pinch's first finger: nothing to carry out.
    this._pendingTap = null;
    this._dismissingPress = null;
    // Undo whatever the first finger had started.
    for (const [id] of this._pointers) {
      if (id !== e.pointerId) {
        this._cancelCurrentTool(id, true);
        break;
      }
    }
    // Both fingers' releases must come here, even off the canvas, or a
    // finger would stay counted as down.
    for (const id of this._pointers.keys()) {
      try { this.mainCanvas.setPointerCapture(id); } catch { /* already gone */ }
    }
    this._pinchPair = [...this._pointers.keys()].slice(0, 2).join();

    this._pinching = true;
    const pts = [...this._pointers.values()];
    const dx = pts[1].x - pts[0].x;
    const dy = pts[1].y - pts[0].y;
    this._lastPinchDist = Math.hypot(dx, dy);
    this._lastPinchMidX = (pts[0].x + pts[1].x) / 2;
    this._lastPinchMidY = (pts[0].y + pts[1].y) / 2;
  }

  /** Process a pinch/pan gesture frame: update zoom and pan */
  private _updatePinch() {
    const pts = [...this._pointers.values()];
    if (pts.length < 2) return;
    // A third finger took over from a lifted one: start from where they are.
    const pair = [...this._pointers.keys()].slice(0, 2).join();
    if (pair !== this._pinchPair) {
      this._pinchPair = pair;
      this._lastPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      this._lastPinchMidX = (pts[0].x + pts[1].x) / 2;
      this._lastPinchMidY = (pts[0].y + pts[1].y) / 2;
      return;
    }

    const dx = pts[1].x - pts[0].x;
    const dy = pts[1].y - pts[0].y;
    const dist = Math.hypot(dx, dy);
    const midX = (pts[0].x + pts[1].x) / 2;
    const midY = (pts[0].y + pts[1].y) / 2;

    // Pan: delta of midpoint (applied first so zoom anchor uses already-panned state)
    const k = this._clientScale(this._getCanvasRect());
    const panDx = (midX - this._lastPinchMidX) * k.x;
    const panDy = (midY - this._lastPinchMidY) * k.y;
    this._panX += panDx;
    this._panY += panDy;

    // Zoom: ratio of current distance to previous distance
    if (this._lastPinchDist > 0) {
      const scale = dist / this._lastPinchDist;
      const { x: viewportX, y: viewportY } = this._clientToView(midX, midY);

      // Anchor zoom to the midpoint between the two fingers
      const docX = (viewportX - this._panX) / this._zoom;
      const docY = (viewportY - this._panY) / this._zoom;

      const newZoom = Math.min(
        MAX_ZOOM,
        Math.max(this._minZoom, this._zoom * scale),
      );

      this._panX = viewportX - docX * newZoom;
      this._panY = viewportY - docY * newZoom;
      this._zoom = newZoom;
    }

    this._lastPinchDist = dist;
    this._lastPinchMidX = midX;
    this._lastPinchMidY = midY;

    this._transformManager?.updateViewport(this._zoom, { x: this._panX, y: this._panY });
    this.scheduleComposite(false);
    if (this._textEditing) this._renderTextPreview();
    if (this._cropRect) this._drawCropPreview();
    this._dispatchZoomChange(true);
  }

  // --- Selection helpers ---

  private _handleSelectPointerDown(p: Point) {
    // If a transform is active, the TransformManager intercept in _onPointerDown
    // handles it. As a safety net, commit any lingering transform.
    if (this._transformManager) {
      this.commitTransform();
    }
    this._selectionDrawing = true;
    this._startPoint = p;
  }

  private _handleCropPointerDown(p: Point, touch = false) {
    this._cropRectBeforeNew = null;
    if (this._cropRect) {
      // Fingers get handles of the size transforms give them.
      const handle = hitTestCropHandle(this._cropRect, p, this._zoom, touch ? HANDLE_CONFIG_TOUCH.hitRadius : undefined);
      if (handle && handle !== 'move') {
        this._cropHandle = handle;
        this._cropDragOrigin = { x: p.x, y: p.y };
        this._cropRectOrigin = { ...this._cropRect };
        this._updateCropActions();
        return;
      }
      if (handle === 'move') {
        this._cropHandle = 'move';
        this._cropDragOrigin = { x: p.x, y: p.y };
        this._cropRectOrigin = { ...this._cropRect };
        this._updateCropActions();
        return;
      }
    }
    this._cropRectBeforeNew = this._cropRect;
    this._cropRect = { x: p.x, y: p.y, w: 0, h: 0 };
    this._cropDragging = true;
    this._cropDragOrigin = { x: p.x, y: p.y };
  }

  private _handleSelectPointerMove(e: PointerEvent) {
    // Active transforms are handled by the TransformManager intercept in _onPointerMove.
    // This method only handles drawing a new selection rectangle.
    if (this._selectionDrawing && this._startPoint) {
      const p = this._getDocPoint(e);
      const previewCtx = this.previewCanvas.getContext('2d')!;
      previewCtx.clearRect(0, 0, this._vw, this._vh);
      const x = Math.min(this._startPoint.x, p.x);
      const y = Math.min(this._startPoint.y, p.y);
      const w = Math.abs(p.x - this._startPoint.x);
      const h = Math.abs(p.y - this._startPoint.y);
      previewCtx.save();
      previewCtx.translate(this._panX, this._panY);
      previewCtx.scale(this._zoom, this._zoom);
      drawSelectionRect(previewCtx, x, y, w, h, 0);
      previewCtx.restore();
    }
  }

  private _handleSelectPointerUp(e: PointerEvent) {
    if (this._selectionDrawing && this._startPoint) {
      this._selectionDrawing = false;
      const p = this._getDocPoint(e);
      const rawLeft = Math.min(this._startPoint.x, p.x);
      const rawTop = Math.min(this._startPoint.y, p.y);
      const rawRight = Math.max(this._startPoint.x, p.x);
      const rawBottom = Math.max(this._startPoint.y, p.y);
      this._startPoint = null;

      // Clamp selection bounds to document so getImageData never receives
      // out-of-range coordinates.
      const selX = Math.max(0, Math.min(this._docWidth, rawLeft));
      const selY = Math.max(0, Math.min(this._docHeight, rawTop));
      const selRight = Math.max(0, Math.min(this._docWidth, rawRight));
      const selBottom = Math.max(0, Math.min(this._docHeight, rawBottom));
      const selW = selRight - selX;
      const selH = selBottom - selY;

      if (selW < 2 || selH < 2) {
        this._clearPreview();
        return;
      }

      // Round endpoints first, then derive dimensions so the lifted region
      // exactly covers the rounded pixel boundaries.
      const rx = Math.round(selX);
      const ry = Math.round(selY);
      const rw = Math.round(selRight) - rx;
      const rh = Math.round(selBottom) - ry;
      if (rw < 1 || rh < 1) {
        this._clearPreview();
        return;
      }

      // Lift selection to TransformManager
      const state = this._ctx.value?.state;
      if (!state) return;
      const layer = state.layers.find(l => l.id === state.activeLayerId);
      if (layer && rw > 0 && rh > 0) {
        const ctx = layer.canvas.getContext('2d')!;
        this._captureBeforeDraw();
        const regionData = ctx.getImageData(rx, ry, rw, rh);
        ctx.clearRect(rx, ry, rw, rh);
        this._transformContentMode = 'lifted';
        this._transformManager = new TransformManager(
          regionData,
          { x: rx, y: ry, w: rw, h: rh },
          this.previewCanvas,
          this._zoom,
          { x: this._panX, y: this._panY },
        );
        // Drawn by a finger, it gets finger-sized handles from the start.
        if (e.pointerType === 'touch') this._transformManager.setTouchMode(true);
        this.composite();
        this.requestUpdate();
        this._dispatchTransformChange();
        // Undo can now cancel the float (nothing to save yet).
        this._notifyHistory(false);
      }
    }
  }

  private _handleCropPointerMove(e: PointerEvent) {
    const p = this._getDocPoint(e);
    const ratio = parseAspectRatio(this.ctx.state.cropAspectRatio);

    if (this._cropDragging && this._cropDragOrigin) {
      let rect: CropRect = {
        x: this._cropDragOrigin.x,
        y: this._cropDragOrigin.y,
        w: p.x - this._cropDragOrigin.x,
        h: p.y - this._cropDragOrigin.y,
      };
      if (ratio) {
        rect = constrainCropToRatio(rect, ratio, 'draw');
      }
      this._cropRect = rect;
      this._drawCropPreview();
      return;
    }

    if (this._cropHandle && this._cropDragOrigin && this._cropRectOrigin) {
      const dx = p.x - this._cropDragOrigin.x;
      const dy = p.y - this._cropDragOrigin.y;
      const orig = this._cropRectOrigin;

      if (this._cropHandle === 'move') {
        let nx = orig.x + dx;
        let ny = orig.y + dy;
        const nw = Math.abs(orig.w);
        const nh = Math.abs(orig.h);
        nx = Math.max(0, Math.min(nx, this._docWidth - nw));
        ny = Math.max(0, Math.min(ny, this._docHeight - nh));
        this._cropRect = { x: nx, y: ny, w: nw, h: nh };
      } else {
        let rect = this._resizeCropRect(orig, this._cropHandle, dx, dy);
        if (ratio) {
          rect = constrainCropToRatio(rect, ratio, this._cropHandle);
        }
        this._cropRect = rect;
      }
      this._drawCropPreview();
      return;
    }

    if (this._cropRect) {
      const handle = hitTestCropHandle(this._cropRect, p, this._zoom);
      if (handle && handle !== 'move') {
        this.mainCanvas.style.cursor = this._cropHandleCursor(handle);
      } else if (handle === 'move') {
        this.mainCanvas.style.cursor = 'move';
      } else {
        this.mainCanvas.style.cursor = 'crosshair';
      }
    }
  }

  private _cropHandleCursor(handle: CropHandle): string {
    const cursors: Record<string, string> = {
      nw: 'nwse-resize', n: 'ns-resize', ne: 'nesw-resize', e: 'ew-resize',
      se: 'nwse-resize', s: 'ns-resize', sw: 'nesw-resize', w: 'ew-resize',
    };
    return cursors[handle] ?? 'crosshair';
  }

  private _resizeCropRect(orig: CropRect, handle: CropHandle, dx: number, dy: number): CropRect {
    let { x, y, w, h } = orig;
    switch (handle) {
      case 'nw': x += dx; y += dy; w -= dx; h -= dy; break;
      case 'n':  y += dy; h -= dy; break;
      case 'ne': w += dx; y += dy; h -= dy; break;
      case 'e':  w += dx; break;
      case 'se': w += dx; h += dy; break;
      case 's':  h += dy; break;
      case 'sw': x += dx; w -= dx; h += dy; break;
      case 'w':  x += dx; w -= dx; break;
    }
    return { x, y, w, h };
  }

  private _handleCropPointerUp() {
    const cropRatio = parseAspectRatio(this.ctx.state.cropAspectRatio);
    if (this._cropDragging && this._cropRect) {
      this._cropRect = this._normalizeCropRect(this._cropRect, cropRatio);
      if (this._cropRect.w < 1 || this._cropRect.h < 1) {
        this._cropRect = null;
      }
    }
    this._cropDragging = false;
    this._cropHandle = null;
    this._cropDragOrigin = null;
    this._cropRectOrigin = null;
    if (this._cropRect) {
      this._cropRect = this._normalizeCropRect(this._cropRect, cropRatio);
      if (this._cropRect.w < 1 || this._cropRect.h < 1) {
        this._cropRect = null;
      }
    }
    this._updateCropActions();
    if (this._cropRect) {
      this._drawCropPreview();
    } else {
      this._clearCropPreview();
    }
  }

  private _normalizeCropRect(rect: CropRect, ratio?: number | null): CropRect {
    let { x, y, w, h } = rect;
    if (w < 0) { x += w; w = -w; }
    if (h < 0) { y += h; h = -h; }
    // If no explicit ratio was provided, derive from the rect's current dimensions
    if (ratio === undefined && h > 0 && w > 0) {
      ratio = w / h;
    }
    if (x < 0) { w += x; x = 0; }
    if (y < 0) { h += y; y = 0; }
    const maxW = this._docWidth - x;
    const maxH = this._docHeight - y;
    const wClamped = w > maxW;
    const hClamped = h > maxH;
    w = Math.min(w, maxW);
    h = Math.min(h, maxH);
    if (ratio && (wClamped || hClamped)) {
      if (wClamped && hClamped) {
        // Both clamped: pick whichever produces the smaller rect that fits
        const hFromW = w / ratio;
        const wFromH = h * ratio;
        if (hFromW <= maxH) {
          h = hFromW;
        } else if (wFromH <= maxW) {
          w = wFromH;
        } else {
          // Both overflow — shrink to fit both constraints
          if (w / h > ratio) {
            w = h * ratio;
          } else {
            h = w / ratio;
          }
        }
      } else if (wClamped) {
        h = w / ratio;
      } else {
        w = h * ratio;
      }
      // Re-clamp after ratio adjustment
      w = Math.min(w, this._docWidth - x);
      h = Math.min(h, this._docHeight - y);
    }
    const rx = Math.round(x), ry = Math.round(y);
    let rw = Math.round(w), rh = Math.round(h);
    rw = Math.min(rw, this._docWidth - rx);
    rh = Math.min(rh, this._docHeight - ry);
    return { x: rx, y: ry, w: rw, h: rh };
  }

  private _drawCropPreview() {
    if (!this.previewCanvas || !this._cropRect) return;
    const previewCtx = this.previewCanvas.getContext('2d')!;
    previewCtx.clearRect(0, 0, this._vw, this._vh);
    previewCtx.save();
    previewCtx.translate(this._panX, this._panY);
    previewCtx.scale(this._zoom, this._zoom);
    drawCropOverlay(previewCtx, this._cropRect, this._docWidth, this._docHeight, this._zoom);
    previewCtx.restore();
  }

  /** Commit the active crop: trim all layers, push history, dispatch dimension change. */
  public commitCrop() {
    this.finishPendingFill();
    if (!this._cropRect) return;
    // Within the document (it may have changed size under the rectangle).
    const x = Math.max(0, this._cropRect.x), y = Math.max(0, this._cropRect.y);
    const rect = {
      x, y,
      w: Math.min(this._docWidth, this._cropRect.x + this._cropRect.w) - x,
      h: Math.min(this._docHeight, this._cropRect.y + this._cropRect.h) - y,
    };
    if (rect.w < 1 || rect.h < 1) return;
    const state = this._ctx.value?.state;
    if (!state) return;
    // Work in progress goes onto its layer first: a lifted float has left a
    // hole there, which the crop's undo snapshot would otherwise keep.
    if (this._transformManager) this.commitTransform();
    if (this._textEditing) this._commitText();
    const change: DocumentTransform = {
      type: 'canvas', width: rect.w, height: rect.h, x: 0 - rect.x, y: 0 - rect.y, fill: 'transparent',
    };
    const selection = { before: this._selection, after: transformSelection(this._selection, change) };

    // Snapshot before-state
    const beforeWidth = this._docWidth;
    const beforeHeight = this._docHeight;
    const beforeLayers: LayerSnapshot[] = state.layers.map(l => {
      const ctx = l.canvas.getContext('2d')!;
      return {
        id: l.id, name: l.name, visible: l.visible, opacity: l.opacity, blendMode: l.blendMode, alphaLocked: l.alphaLocked === true,
        imageData: ctx.getImageData(0, 0, l.canvas.width, l.canvas.height),
      };
    });

    // Crop each layer's canvas
    for (const layer of state.layers) {
      const ctx = layer.canvas.getContext('2d')!;
      const cropped = ctx.getImageData(rect.x, rect.y, rect.w, rect.h);
      const newCanvas = createLayerCanvas(rect.w, rect.h);
      newCanvas.getContext('2d')!.putImageData(cropped, 0, 0);
      layer.canvas = newCanvas;
    }

    // Snapshot after-state BEFORE dispatching event (avoids coupling with drawing-app state updates)
    const afterLayers: LayerSnapshot[] = state.layers.map(l => {
      const ctx = l.canvas.getContext('2d')!;
      return {
        id: l.id, name: l.name, visible: l.visible, opacity: l.opacity, blendMode: l.blendMode, alphaLocked: l.alphaLocked === true,
        imageData: ctx.getImageData(0, 0, l.canvas.width, l.canvas.height),
      };
    });

    // Dispatch dimension change to drawing-app (also triggers layers array refresh)
    this.dispatchEvent(new CustomEvent('crop-commit', {
      bubbles: true, composed: true,
      detail: { width: rect.w, height: rect.h, change },
    }));

    // Push crop history entry
    const entry: HistoryEntry = {
      type: 'crop',
      beforeLayers,
      afterLayers,
      beforeWidth,
      beforeHeight,
      afterWidth: rect.w,
      afterHeight: rect.h,
      change,
      selection,
      keepView: true,
      ...(state.symmetry && { symmetry: symmetryChange(state.symmetry, transformSymmetry(state.symmetry, beforeWidth, beforeHeight, change)) }),
    };
    this._pushHistoryEntry(entry);

    // Clear crop state and recomposite
    this._cropRect = null;
    this._clearCropPreview();
    this.composite();
  }

  /**
   * Ends every gesture under way (a stroke, a drag, a pinch) as a cancelled
   * one, so what it started is undone and nothing is left half done for a
   * save to capture. Pointer releases that follow find nothing to end.
   */
  public cancelGesture() {
    for (const id of [...this._pointers.keys()]) this._cancelCurrentTool(id, true);
    this._pointers.clear();
    this._palmPointers.clear();
    this._pendingTap = null;
    this._dismissingPress = null;
    this._pinching = false;
  }

  /**
   * Finishes a stroke, a shape or a layer move still under way as if it had
   * been let go of where it is, so that what reads the layers next has it. A
   * float stays, and so does a drag of one.
   */
  public finishStroke() {
    // A press that has only closed a popover so far doesn't start one either.
    this._dismissingPress = null;
    if (!this._drawing && !this._moveTempCanvas) return;
    const [held] = this._pointers;
    if (!held) return;
    const [pointerId, { x, y, type }] = held;
    try { this.mainCanvas.releasePointerCapture(pointerId); } catch { /* not captured */ }
    this._onPointerUp(releasedAt({
      pointerId, pointerType: type, isPrimary: true, timeStamp: performance.now(), preventDefault() {},
    } as unknown as PointerEvent, x, y));
  }

  /** Cancel the active crop, clearing the overlay. */
  public cancelCrop() {
    if (!this._cropRect) return;
    this._cropRect = null;
    this._cropDragging = false;
    this._cropHandle = null;
    this._cropDragOrigin = null;
    this._cropRectOrigin = null;
    this._clearCropPreview();
  }

  private _onApplyCropClick = () => {
    this.commitCrop();
  };

  private _onCancelCropClick = () => {
    this.cancelCrop();
  };

  /** Whether a crop rect is currently active (used by drawing-app for keyboard dispatch). */
  public get hasCropRect(): boolean {
    return this._cropRect !== null;
  }

  private _clearCropPreview() {
    this._clearPreview();
  }

  // --- Stamp as TransformManager ---

  private _createStampAsTransform(
    img: HTMLImageElement,
    centerX: number,
    centerY: number,
    size: number,
    touch = false,
  ) {
    if (img.naturalWidth <= 0 || img.naturalHeight <= 0) return;
    const scale = size / Math.max(img.naturalWidth, img.naturalHeight);
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const x = Math.round(centerX - w / 2);
    const y = Math.round(centerY - h / 2);

    const src = document.createElement('canvas');
    src.width = w;
    src.height = h;
    src.getContext('2d')!.drawImage(img, 0, 0, w, h);
    const imageData = src.getContext('2d')!.getImageData(0, 0, w, h);

    this._transformContentMode = 'inserted';
    this._transformManager = new TransformManager(
      imageData,
      { x, y, w, h },
      this.previewCanvas,
      this._zoom,
      { x: this._panX, y: this._panY },
    );
    this._transformManager.setTouchMode(touch);
    this.composite();
    this.requestUpdate();
    this._dispatchTransformChange();
    this._notifyHistory();
  }

  /**
   * Whether the user is in the middle of something a reload would cut short
   * though nothing of it is in history yet: a crop being set up, a selection
   * being dragged out, or a resize dialog asking about a dropped image.
   */
  public hasInteractionInProgress(): boolean {
    return this._cropRect !== null || this._selectionDrawing || !!this._resizeDialog?.asking;
  }

  /** Closes a resize dialog still asking about a dropped image (the editor went inert). */
  public dismissResizeDialog() {
    this._resizeDialog?.dismiss();
  }

  /** Whether the editor sits in an inert subtree, as when a tab is read-only. */
  private _isInert(): boolean {
    for (let node: Node | null = this; node; node = node.parentNode ?? (node as ShadowRoot).host ?? null) {
      if (node instanceof Element && node.hasAttribute('inert')) return true;
    }
    return false;
  }

  /**
   * Shared handler for external images from paste or drag-and-drop.
   * Creates a new layer, optionally shows resize dialog, places a TransformManager.
   */
  private async _handleExternalImage(img: HTMLImageElement, name: string) {
    // Commit any active transform first
    if (this._transformManager) this.commitTransform();

    let w = img.naturalWidth;
    let h = img.naturalHeight;
    const canvasW = this._docWidth;
    const canvasH = this._docHeight;

    // Show resize dialog if image exceeds canvas
    if (w > canvasW || h > canvasH) {
      const generation = this._documentGeneration;
      const shouldScale = await this._resizeDialog.show(w, h, canvasW, canvasH);
      // Another document, or an editor taken away while it asked.
      if (generation !== this._documentGeneration || !this.isConnected) return;
      // Handed over to another tab meanwhile: the editor is read-only (inert).
      if (this._isInert()) return;
      if (shouldScale) {
        const scale = Math.min(canvasW / w, canvasH / h);
        w = Math.round(w * scale);
        h = Math.round(h * scale);
      }
    }

    // Create new layer via context
    this.ctx.addLayer(name);
    await this.updateComplete;

    // Preserve the established undo barrier for deleting an uncommitted
    // external-image float. Committing it still stores only a bounded patch.
    this._captureBeforeDraw();

    // Create the TransformManager for the external image
    this._floatIsExternalImage = true;
    // Centred on the part of the document in view (all of it, when all is),
    // so it lands on screen when zoomed in on a corner.
    const vx0 = Math.max(0, -this._panX / this._zoom), vx1 = Math.min(this._docWidth, (this._vw - this._panX) / this._zoom);
    const vy0 = Math.max(0, -this._panY / this._zoom), vy1 = Math.min(this._docHeight, (this._vh - this._panY) / this._zoom);
    const cx = vx1 > vx0 ? (vx0 + vx1) / 2 : this._docWidth / 2;
    const cy = vy1 > vy0 ? (vy0 + vy1) / 2 : this._docHeight / 2;
    // Inside the document where it fits (a sliver of it in view would
    // hang it off the edge, where commit clips it).
    const within = (v: number, size: number, doc: number) => (size <= doc ? Math.min(Math.max(v, 0), doc - size) : v);
    const x = within(Math.round(cx - w / 2), w, this._docWidth);
    const y = within(Math.round(cy - h / 2), h, this._docHeight);

    const src = document.createElement('canvas');
    src.width = w;
    src.height = h;
    src.getContext('2d')!.drawImage(img, 0, 0, w, h);
    const imageData = src.getContext('2d')!.getImageData(0, 0, w, h);

    this._transformContentMode = 'inserted';
    this._transformManager = new TransformManager(
      imageData,
      { x, y, w, h },
      this.previewCanvas,
      this._zoom,
      { x: this._panX, y: this._panY },
    );
    this.composite();
    this.requestUpdate();
    this._dispatchTransformChange();
    this._notifyHistory();
  }

  // --- Public selection API (for keyboard shortcuts) ---

  /**
   * The pixels of the selection (the float) as shown, clipped to the document,
   * for sampling a brush tip from them. Read only: nothing is committed or
   * pushed to history. Null when there is no selection or nothing of it is on
   * the document.
   */
  public getFloatImage(): ImageData | null {
    if (!this._transformManager) return null;
    const snapshot = this._clippedFloatSnapshot();
    if (!snapshot) return null;
    try {
      return snapshot.canvas.getContext('2d')!.getImageData(0, 0, snapshot.w, snapshot.h);
    } catch (err) {
      console.error('Reading the selection failed', err);
      return null;
    }
  }

  public copySelection() {
    if (!this._transformManager) return;
    this._copyFloatToClipboard();
    // Commit so the document matches what the user copied and the transform
    // remains undoable through the normal history entry.
    this.commitTransform();
    this._notifyHistory();
  }

  /** Puts the float, as shown, on the clipboards. */
  private _copyFloatToClipboard(): boolean {
    const snapshot = this._clippedFloatSnapshot();
    if (!snapshot) return false;
    try {
      this._clipboard = snapshot.canvas.getContext('2d')!.getImageData(0, 0, snapshot.w, snapshot.h);
    } catch (err) {
      console.error('Copy failed', err);
      return false;
    }
    this._clipboardOrigin = { x: snapshot.x, y: snapshot.y };
    this._clipboardRotation = 0;
    this._writeToSystemClipboard(snapshot.canvas);
    return true;
  }

  /**
   * The float as shown, clipped to the document (only that part survives a
   * commit, and a float dragged far outside could otherwise ask for too large
   * a canvas); null when nothing of it is on the document or it can't be made.
   */
  private _clippedFloatSnapshot() {
    try {
      return this._transformManager!.snapshot({ x: 0, y: 0, w: this._docWidth, h: this._docHeight });
    } catch (err) {
      console.error('Float snapshot failed', err);
      return null;
    }
  }

  private _writeToSystemClipboard(canvas: HTMLCanvasElement) {
    // Absent outside secure contexts (plain HTTP); the internal clipboard still works.
    if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') return;
    const png = new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('PNG encoding failed'))), 'image/png');
    });
    // Started now, within the shortcut's user activation (Safari requires
    // it), with the image to follow; paste waits for it.
    this._systemClipboardWrite = navigator.clipboard
      .write([new ClipboardItem({ 'image/png': png })])
      .then(() => true, () => false);
  }

  public cutSelection() {
    if (!this._transformManager) return;
    // Copy, then delete the float rather than commit it: clearing what it
    // covers after a commit would also clear everything else in its bounds
    // (it may be rotated or warped) and whatever it was moved over.
    // Nothing copied (off the document, or too large): keep the float.
    if (!this._copyFloatToClipboard()) return;
    this.deleteSelection();
  }

  public pasteSelection() {
    this.finishPendingFill();
    if (!this._clipboard || !this._clipboardOrigin) return;
    // The float would hide the crop rectangle, which would stay armed.
    if (this._cropRect) this.cancelCrop();
    if (this._transformManager) this.commitTransform();
    // Keep the pre-paste snapshot until the float is either committed or
    // deleted. Deleting a pasted float is a deliberate, undoable action.
    if (!this._beforeDrawCanvas) this._captureBeforeDraw();
    const w = this._clipboard.width;
    const h = this._clipboard.height;

    // Clamp origin so the pasted content is at least partially inside the
    // document (the clipboard may have been copied before a document resize).
    const x = Math.max(0, Math.min(this._clipboardOrigin.x, this._docWidth - 1));
    const y = Math.max(0, Math.min(this._clipboardOrigin.y, this._docHeight - 1));

    const imageData = new ImageData(
      new Uint8ClampedArray(this._clipboard.data),
      w, h,
    );

    this._transformContentMode = 'inserted';
    this._transformManager = new TransformManager(
      imageData,
      { x, y, w, h },
      this.previewCanvas,
      this._zoom,
      { x: this._panX, y: this._panY },
    );
    if (this._clipboardRotation) {
      this._transformManager.rotation = (this._clipboardRotation * 180) / Math.PI;
    }
    this.composite();
    this.requestUpdate();
    this._dispatchTransformChange();
    this._notifyHistory();
  }

  public async paste() {
    // Until our own copy reaches the system clipboard, that still holds what
    // was there before; if it never gets there, the internal clipboard is the
    // latest copy (until the window loses focus, when one may be made elsewhere).
    const ours = this._systemClipboardWrite;
    if (ours && !(await ours)) {
      if (!this.isGestureActive()) this.pasteSelection();
      return;
    }
    let read = false;
    try {
      const items = await navigator.clipboard.read();
      read = true;
      for (const item of items) {
        const imageType = item.types.find(t => t.startsWith('image/'));
        if (!imageType) continue;
        const blob = await item.getType(imageType);

        // Decode the blob to check dimensions
        const url = URL.createObjectURL(blob);
        let img: HTMLImageElement;
        try {
          img = await new Promise<HTMLImageElement>((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = () => reject(new Error('Image load failed'));
            el.src = url;
          });
          URL.revokeObjectURL(url);
        } catch {
          URL.revokeObjectURL(url);
          continue;
        }

        // If we have an internal clipboard with matching dimensions,
        // use it to preserve selection state (rotation, position).
        // Blob-size comparison is unreliable since browsers re-encode PNGs.
        if (this._clipboard &&
            img.naturalWidth === this._clipboard.width &&
            img.naturalHeight === this._clipboard.height) {
          if (!this.isGestureActive()) this.pasteSelection();
          return;
        }

        // External content — decode and handle. A stroke or drag begun while
        // the clipboard was read would be cut short; let the paste go instead.
        if (!this.isGestureActive()) await this._handleExternalImage(img, 'Pasted Image');
        return;
      }
    } catch {
      // Clipboard API denied — fall back to internal
    }

    // No image on the system clipboard. The internal clipboard's is the latest
    // copy if that couldn't be read, or if nothing can have been copied
    // elsewhere since ours; otherwise (text copied in another window, say)
    // pasting it would bring back something older.
    if ((!read || ours) && !this.isGestureActive()) this.pasteSelection();
  }

  public selectAll() {
    this.finishPendingFill();
    if (this._transformManager) this.commitTransform();

    const state = this._ctx.value?.state;
    if (!state) return;
    const layer = state.layers.find(l => l.id === state.activeLayerId);
    if (!layer) return;
    const ctx = layer.canvas.getContext('2d')!;

    const w = this._docWidth;
    const h = this._docHeight;
    const imageData = ctx.getImageData(0, 0, w, h);
    const bounds = detectContentBounds(imageData);
    if (!bounds) return;

    this._captureBeforeDraw();
    const regionData = ctx.getImageData(bounds.x, bounds.y, bounds.w, bounds.h);
    ctx.clearRect(bounds.x, bounds.y, bounds.w, bounds.h);
    this._transformContentMode = 'lifted';
    this._transformManager = new TransformManager(
      regionData,
      bounds,
      this.previewCanvas,
      this._zoom,
      { x: this._panX, y: this._panY },
    );
    this.composite();
    this.requestUpdate();
    this._dispatchTransformChange();
    // Undo can now cancel the float (nothing to save yet).
    this._notifyHistory(false);
  }

  public selectAllCanvas() {
    this.finishPendingFill();
    if (this._transformManager) this.commitTransform();

    const state = this._ctx.value?.state;
    if (!state) return;
    const layer = state.layers.find(l => l.id === state.activeLayerId);
    if (!layer) return;
    const ctx = layer.canvas.getContext('2d')!;

    const w = this._docWidth;
    const h = this._docHeight;
    this._captureBeforeDraw();
    const regionData = ctx.getImageData(0, 0, w, h);
    ctx.clearRect(0, 0, w, h);
    this._transformContentMode = 'lifted';
    this._transformManager = new TransformManager(
      regionData,
      { x: 0, y: 0, w, h },
      this.previewCanvas,
      this._zoom,
      { x: this._panX, y: this._panY },
    );
    this.composite();
    this.requestUpdate();
    this._dispatchTransformChange();
    // Undo can now cancel the float (nothing to save yet).
    this._notifyHistory(false);
  }

  public duplicateInPlace() {
    if (this._transformManager) {
      const snapshot = this._clippedFloatSnapshot();
      if (!snapshot) return;
      let imageData: ImageData;
      try {
        imageData = snapshot.canvas.getContext('2d')!.getImageData(0, 0, snapshot.w, snapshot.h);
      } catch (err) {
        console.error('Duplicate failed', err);
        return;
      }

      // Store the transformed result in the clipboard. Neither the clipboard
      // nor a TransformManager writes to its ImageData, so the duplicate below
      // shares this one rather than each copying a possibly huge buffer.
      this._clipboard = imageData;
      this._clipboardOrigin = { x: snapshot.x, y: snapshot.y };
      this._clipboardRotation = 0;
      this._writeToSystemClipboard(snapshot.canvas);

      // Commit the first copy back to the layer, then create a new active
      // transform for the duplicate using the rasterized transformed content.
      this.commitTransform();
      // Deleting the duplicate is an explicit undo step, matching paste.
      this._captureBeforeDraw();
      this._transformContentMode = 'inserted';
      this._transformManager = new TransformManager(
        imageData,
        { x: snapshot.x, y: snapshot.y, w: snapshot.w, h: snapshot.h },
        this.previewCanvas,
        this._zoom,
        { x: this._panX, y: this._panY },
      );
      this.composite();
      this.requestUpdate();
      this._dispatchTransformChange();
      this._notifyHistory();
    } else {
      // No active transform — paste from internal clipboard if available
      this.pasteSelection();
    }
  }

  public deleteSelection() {
    this.finishPendingFill();
    if (!this._transformManager) return;
    // A pasted or dropped image goes with the layer it came on, as with Escape.
    if (this._floatIsExternalImage) {
      this.cancelExternalFloat();
      return;
    }
    // A newly inserted stamp has no pre-existing layer mutation, so Delete is
    // equivalent to cancelling it. Pasted floats retain a before snapshot so
    // their deletion stays as an explicit undo step.
    if (this._transformContentMode === 'inserted' && !this._beforeDrawCanvas) {
      this.cancelTransform();
      return;
    }
    // Cancel the transform (discards the lifted content, restoring before-draw state
    // if available). Then push a history entry for the deletion.
    if (!this._beforeDrawCanvas) {
      this._captureBeforeDraw();
    }
    // Discard the transform content by NOT putting it back on the layer.
    this._transformManager.dispose();
    this._transformManager = null;
    this._floatCommitCache = null;
    this._transformContentMode = 'lifted';
    // Push history so the deletion is undoable.
    this._pushDrawHistory(true);
    this._clearPreview();
    this.composite();
    this.requestUpdate();
    this._dispatchTransformChange();
    this._notifyHistory();
  }

  /**
   * Finishes work in progress, as anything that goes on to other work asks:
   * typed text, a stroke, a layer move and a float go onto their layer, and a
   * crop being set up is dropped unless `keepCrop`. What is selected stays.
   */
  public finishWork({ keepCrop = false } = {}) {
    this.finishPendingFill();
    this._symmetryOverlay.cancel(true);
    if (this._textEditing) {
      this._commitText();
    }

    // Cancel any pending crop rect
    if (this._cropRect && !keepCrop) {
      this.cancelCrop();
    }

    // Finalize any in-progress brush/shape stroke so _drawing doesn't
    // leak into the next tool and cause stale history entries.
    if (this._drawing) {
      // Commit the brush stroke too; left in the engine, it would land on the
      // layer at the next commit with no history entry of its own.
      const layerCtx = this._getActiveLayerCtx();
      const region = layerCtx ? this._commitStroke(layerCtx) : undefined;
      this._drawing = false;
      this._lastPoint = null;
      this._startPoint = null;
      this._pushDrawHistory(false, region);
      // Clear the preview canvas — shape tools draw live previews there
      // that would otherwise persist as ghost outlines.
      this._clearPreview();
      this.composite();
    }
    if (this._moveTempCanvas) {
      this._moveTempCanvas = null;
      this._moveStartPoint = null;
      this._pushDrawHistory();
      this.composite();
    }
    // Cancel any in-progress selection drag (before a float is created)
    if (this._selectionDrawing) {
      this._selectionDrawing = false;
      this._startPoint = null;
      this._clearPreview();
    }
    if (this._transformManager) this.commitTransform();
  }

  /**
   * Cancel an external image float: discard without drawing, delete the empty layer.
   * Called exclusively by the Escape handler in drawing-app for external image floats.
   * finishWork() always commits the float instead, which is right for
   * switches of tool, layer, project, etc.
   */
  public cancelExternalFloat() {
    if (!this._floatIsExternalImage || !this._transformManager) return;
    const layerId = this.ctx.state.activeLayerId;
    this._transformManager.dispose();
    this._transformManager = null;
    this._floatCommitCache = null;
    this._floatIsExternalImage = false;
    this._transformContentMode = 'lifted';
    this._selectionDrawing = false;
    this._beforeDrawCanvas = null;
    this._clearPreview();
    this._dispatchTransformChange();

    // Roll back the add-layer entry and any subsequent entries that target
    // this layer (rename, visibility, opacity, etc.), so canceling leaves
    // the undo stack clean as if the paste never happened.
    if (this._historyIndex >= 0) {
      let addLayerIdx = -1;
      for (let i = this._historyIndex; i >= 0; i--) {
        const entry = this._history[i];
        if (entry.type === 'add-layer' && entry.layer.id === layerId) {
          addLayerIdx = i;
          break;
        }
      }
      if (addLayerIdx >= 0) {
        const before = this._history.slice(0, addLayerIdx);
        const inspected = this._history.slice(addLayerIdx, this._historyIndex + 1);
        const kept = inspected.filter(entry => {
          const entryLayerId = this._getEntryLayerId(entry);
          return entryLayerId === null || entryLayerId !== layerId;
        });
        this._history = [...before, ...kept];
        this._historyIndex = this._history.length - 1;
      }
    }

    // Remove the layer without pushing a delete-layer history entry.
    this.dispatchEvent(new CustomEvent('layer-undo', {
      bubbles: true, composed: true,
      detail: { action: 'remove-layer', layerId },
    }));
    this.composite();
    this._notifyHistory();
  }

  /** Whether an external image float is active (used by drawing-app for Escape handling) */
  public get hasExternalFloat(): boolean {
    return this._floatIsExternalImage && this._transformManager !== null;
  }

  /** The float's layer and a key that changes with the float (see `TransformManager.getStateKey`), without rendering it. */
  public getFloatKey(): { layerId: string; key: string } | null {
    const layerId = this._ctx.value?.state.activeLayerId;
    if (!this._transformManager || !layerId) return null;
    return { layerId, key: this._transformManager.getStateKey() };
  }

  private _onDragOver = (e: DragEvent) => {
    e.preventDefault();
  };

  private _onDragEnter = (e: DragEvent) => {
    e.preventDefault();
    this.classList.add('drop-target');
  };

  private _onDragLeave = (e: DragEvent) => {
    // Only remove if leaving the host element (not entering a child)
    if (e.relatedTarget && this.contains(e.relatedTarget as Node)) return;
    this.classList.remove('drop-target');
  };

  private _onDrop = async (e: DragEvent) => {
    e.preventDefault();
    this.classList.remove('drop-target');
    if (!e.dataTransfer?.files.length) return;

    for (const file of Array.from(e.dataTransfer.files)) {
      if (!file.type.startsWith('image/')) continue;
      const url = URL.createObjectURL(file);
      const name = file.name.replace(/\.[^.]+$/, '') || 'Dropped Image';
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('Image load failed'));
          el.src = url;
        });
        URL.revokeObjectURL(url);
        await this._handleExternalImage(img, name);
      } catch {
        URL.revokeObjectURL(url);
      }
      return; // Use first image file
    }
  };

  override connectedCallback() {
    super.connectedCallback();

    // Create hidden textarea for text tool input
    const ta = document.createElement('textarea');
    // Keep textarea in-viewport (Firefox won't fire selectionchange for
    // off-screen elements) but visually hidden via clip-rect + opacity.
    ta.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;border:0;padding:0;margin:0;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;';
    ta.setAttribute('autocomplete', 'off');
    ta.setAttribute('autocorrect', 'off');
    ta.setAttribute('autocapitalize', 'off');
    ta.setAttribute('spellcheck', 'false');
    ta.setAttribute('aria-label', 'Text');
    // Focused while text is edited; not a stop for Tab, where it would take
    // keys meant for the app.
    ta.tabIndex = -1;
    ta.addEventListener('input', () => {
      if (this._textEditing) {
        this._startTextCursorBlink();
        this._renderTextPreview();
        this._dispatchPendingTextChange();
      }
    });
    ta.addEventListener('keydown', (e) => this._onTextKeydown(e));
    ta.addEventListener('selectionchange', () => {
      if (this._textEditing) {
        this._startTextCursorBlink();
        this._renderTextPreview();
      }
    });
    this._textAreaEl = ta;

    this.addEventListener('wheel', this._onWheel, { passive: false });
    this.addEventListener('dragover', this._onDragOver);
    this.addEventListener('dragenter', this._onDragEnter);
    this.addEventListener('dragleave', this._onDragLeave);
    this.addEventListener('drop', this._onDrop);
    window.addEventListener('blur', this._onWindowBlur);
    document.addEventListener('copy', this._onOtherCopy, true);
    document.addEventListener('cut', this._onOtherCopy, true);
    window.addEventListener('resize', this._invalidateCanvasRect);
    // Any scroll in an ancestor can move the canvas without resizing it.
    window.addEventListener('scroll', this._invalidateCanvasRect, true);

    // Moved in the DOM (or back after being taken out): what leaving undid,
    // and what first render did, is set up again.
    if (this.hasUpdated) {
      this.shadowRoot!.appendChild(ta);
      this._observeSize();
      // A composite scheduled before it left was dropped as it went.
      this.scheduleComposite(false);
      if (this._cropRect) this._drawCropPreview();
    }
  }

  override disconnectedCallback() {
    this.finishPendingFill();
    super.disconnectedCallback();
    if (this._textCursorInterval) {
      clearInterval(this._textCursorInterval);
      this._textCursorInterval = 0;
    }
    if (this._textAreaEl) {
      this._textAreaEl.remove();
      this._textAreaEl = null;
    }
    this._resizeObserver?.disconnect();
    this._resizeObserver = null;
    this._unwatchDevicePixelRatio();
    this._stopAirbrush();
    this._compositeScheduler.cancel();
    this._releaseLayerStacks();
    // drawing-app flushes a pending viewport change from its own disconnect,
    // before deciding whether to save; by now it would only re-arm a save.
    this._viewportChangeScheduler.cancel();
    this._viewportChangePending = false;
    if (this._transformManager) {
      this._transformManager.dispose();
      this._transformManager = null;
      this._transformContentMode = 'lifted';
      this._floatIsExternalImage = false;
    }
    if (this._transformViewCanvas) {
      this._transformViewCanvas.width = this._transformViewCanvas.height = 0;
      this._transformViewCanvas = null;
    }
    this._pointers.clear();
    this._pendingTap = null;
    this._dismissingPress = null;
    this._pinching = false;
    this._panning = false;
    this._panPointerId = -1;
    this.removeEventListener('wheel', this._onWheel);
    this.removeEventListener('dragover', this._onDragOver);
    this.removeEventListener('dragenter', this._onDragEnter);
    this.removeEventListener('dragleave', this._onDragLeave);
    this.removeEventListener('drop', this._onDrop);
    window.removeEventListener('blur', this._onWindowBlur);
    document.removeEventListener('copy', this._onOtherCopy, true);
    document.removeEventListener('cut', this._onOtherCopy, true);
    window.removeEventListener('resize', this._invalidateCanvasRect);
    window.removeEventListener('scroll', this._invalidateCanvasRect, true);
  }

  /** Re-render the text preview on the overlay canvas with cursor and bounding box. */
  private _renderTextPreview() {
    if (!this._textEditing || !this._textAreaEl || !this.previewCanvas) return;
    const previewCtx = this.previewCanvas.getContext('2d')!;
    previewCtx.clearRect(0, 0, this._vw, this._vh);

    const state = this.ctx.state;
    const text = this._textAreaEl.value;
    const { fontFamily, fontSize, fontBold, fontItalic, strokeColor } = state;

    previewCtx.save();
    previewCtx.translate(this._panX, this._panY);
    previewCtx.scale(this._zoom, this._zoom);

    // Draw text
    drawText(
      previewCtx,
      text,
      this._textPosition.x,
      this._textPosition.y,
      fontSize,
      fontFamily,
      fontBold,
      fontItalic,
      strokeColor,
    );

    // Measure for cursor and bounding box
    const metrics = measureTextBlock(previewCtx, text, fontSize, fontFamily, fontBold, fontItalic);
    const lineHeight = fontSize * LINE_HEIGHT;

    // Compute cursor/selection positions
    const selStart = this._textAreaEl.selectionStart ?? 0;
    const selEnd = this._textAreaEl.selectionEnd ?? selStart;
    const lines = text.split('\n');

    previewCtx.font = buildFontString(fontSize, fontFamily, fontBold, fontItalic);
    previewCtx.textBaseline = 'top';

    // Helper: convert a character offset to { line, x, y }
    const offsetToPos = (offset: number) => {
      let count = 0;
      for (let i = 0; i < lines.length; i++) {
        if (count + lines[i].length >= offset) {
          const col = offset - count;
          const prefix = lines[i].substring(0, col);
          return {
            line: i,
            x: this._textPosition.x + previewCtx.measureText(prefix).width,
            y: this._textPosition.y + i * lineHeight,
          };
        }
        count += lines[i].length + 1;
      }
      // Past end — put on last line
      const lastLine = lines.length - 1;
      return {
        line: lastLine,
        x: this._textPosition.x + previewCtx.measureText(lines[lastLine]).width,
        y: this._textPosition.y + lastLine * lineHeight,
      };
    };

    if (selStart !== selEnd) {
      // Draw selection highlight
      previewCtx.fillStyle = 'rgba(99, 102, 241, 0.3)';
      const startPos = offsetToPos(selStart);
      const endPos = offsetToPos(selEnd);

      if (startPos.line === endPos.line) {
        // Single-line selection
        previewCtx.fillRect(startPos.x, startPos.y, endPos.x - startPos.x, lineHeight);
      } else {
        // Multi-line selection
        // First line: from start to end of line
        const firstLineWidth = previewCtx.measureText(lines[startPos.line]).width;
        previewCtx.fillRect(
          startPos.x, startPos.y,
          this._textPosition.x + firstLineWidth - startPos.x, lineHeight,
        );
        // Middle lines: full width
        for (let i = startPos.line + 1; i < endPos.line; i++) {
          const w = previewCtx.measureText(lines[i]).width;
          previewCtx.fillRect(
            this._textPosition.x, this._textPosition.y + i * lineHeight,
            w, lineHeight,
          );
        }
        // Last line: from start of line to end position
        previewCtx.fillRect(
          this._textPosition.x, endPos.y,
          endPos.x - this._textPosition.x, lineHeight,
        );
      }
    } else if (this._textCursorVisible) {
      // Draw blinking caret
      const pos = offsetToPos(selStart);
      previewCtx.fillStyle = strokeColor;
      previewCtx.fillRect(pos.x, pos.y, 2 / this._zoom, fontSize);
    }

    // Draw bounding box (dashed border for drag affordance)
    const padding = 4 / this._zoom;
    const boxX = this._textPosition.x - padding;
    const boxY = this._textPosition.y - padding;
    const boxW = Math.max(metrics.width, fontSize) + padding * 2;
    const boxH = metrics.height + padding * 2;

    previewCtx.strokeStyle = 'rgba(99, 102, 241, 0.6)';
    previewCtx.lineWidth = 1 / this._zoom;
    previewCtx.setLineDash([4 / this._zoom, 4 / this._zoom]);
    previewCtx.strokeRect(boxX, boxY, boxW, boxH);

    previewCtx.restore();
  }

  /** Get the bounding box of the current text block in document space. */
  private _getTextBoundingBox(): { x: number; y: number; w: number; h: number } {
    const state = this.ctx.state;
    const text = this._textAreaEl?.value ?? '';
    const previewCtx = this.previewCanvas.getContext('2d')!;
    const metrics = measureTextBlock(
      previewCtx, text,
      state.fontSize, state.fontFamily, state.fontBold, state.fontItalic,
    );
    const padding = 4 / this._zoom;
    return {
      x: this._textPosition.x - padding,
      y: this._textPosition.y - padding,
      w: Math.max(metrics.width, state.fontSize) + padding * 2,
      h: metrics.height + padding * 2,
    };
  }

  /** Convert a document-space point to a character offset in the current text. */
  private _pointToTextOffset(docPoint: Point): number {
    if (!this._textAreaEl) return 0;
    const state = this.ctx.state;
    const text = this._textAreaEl.value;
    const lines = text.split('\n');
    const { fontSize, fontFamily, fontBold, fontItalic } = state;
    const lineHeight = fontSize * LINE_HEIGHT;
    const ctx = this.previewCanvas.getContext('2d')!;
    ctx.save();
    ctx.font = buildFontString(fontSize, fontFamily, fontBold, fontItalic);
    ctx.textBaseline = 'top';

    // Find which line the point is on
    const relY = docPoint.y - this._textPosition.y;
    let lineIdx = Math.floor(relY / lineHeight);
    lineIdx = Math.max(0, Math.min(lineIdx, lines.length - 1));

    // Find character position within the line via binary search
    const line = lines[lineIdx];
    const relX = docPoint.x - this._textPosition.x;
    let best = 0;
    for (let i = 0; i <= line.length; i++) {
      const w = ctx.measureText(line.substring(0, i)).width;
      if (i > 0) {
        const prevW = ctx.measureText(line.substring(0, i - 1)).width;
        const mid = (prevW + w) / 2;
        if (relX >= mid) best = i;
      } else if (relX < 0) {
        best = 0;
      }
    }

    ctx.restore();

    // Convert line + col to absolute offset
    let offset = 0;
    for (let i = 0; i < lineIdx; i++) {
      offset += lines[i].length + 1; // +1 for \n
    }
    return offset + best;
  }

  private _startTextCursorBlink() {
    this._textCursorVisible = true;
    if (this._textCursorInterval) clearInterval(this._textCursorInterval);
    this._textCursorInterval = window.setInterval(() => {
      this._textCursorVisible = !this._textCursorVisible;
      this._renderTextPreview();
    }, 530);
  }

  private _stopTextCursorBlink() {
    if (this._textCursorInterval) {
      clearInterval(this._textCursorInterval);
      this._textCursorInterval = 0;
    }
    this._textCursorVisible = false;
  }

  private _onTextKeydown(e: KeyboardEvent) {
    if (!this._textEditing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (this._textAreaEl && this._textAreaEl.value.length > 0) {
        this._commitText();
      } else {
        this._cancelText();
      }
    } else if (e.key === 'Tab') {
      // Prevent Tab from moving focus out of the hidden textarea
      e.preventDefault();
    }
  }

  private _commitText() {
    if (!this._textEditing || !this._textAreaEl) return;
    const text = this._textAreaEl.value;
    if (!text) {
      this._cancelText();
      return;
    }

    const state = this.ctx.state;
    const layerCtx = this._getActiveLayerCtx();
    if (layerCtx) {
      let before: ImageData | undefined;
      let x = 0, y = 0;
      drawText(
        layerCtx,
        text,
        this._textPosition.x,
        this._textPosition.y,
        state.fontSize,
        state.fontFamily,
        state.fontBold,
        state.fontItalic,
        state.strokeColor,
        (bounds = { x: 0, y: 0, w: layerCtx.canvas.width, h: layerCtx.canvas.height }) => {
          x = Math.max(0, Math.floor(bounds.x));
          y = Math.max(0, Math.floor(bounds.y));
          const w = Math.min(layerCtx.canvas.width, Math.ceil(bounds.x + bounds.w)) - x;
          const h = Math.min(layerCtx.canvas.height, Math.ceil(bounds.y + bounds.h)) - y;
          if (w > 0 && h > 0) before = layerCtx.getImageData(x, y, w, h);
        },
      );
      if (before) {
        const after = layerCtx.getImageData(x, y, before.width, before.height);
        const patch = changedPixelPatch(before, after, x, y);
        if (patch) this._pushHistoryEntry({ type: 'patch', layerId: state.activeLayerId, ...patch });
      }
      this.composite();
    } else {
      this._beforeDrawCanvas = null;
    }
    this._endTextEditing();
  }

  private _cancelText() {
    this._endTextEditing();
  }

  private _endTextEditing() {
    this._textEditing = false;
    this._stopTextCursorBlink();
    if (this._textAreaEl) {
      this._textAreaEl.value = '';
      // Give the keyboard back to the app (its shortcuts listen there), not
      // the page; unless the user already moved focus somewhere else.
      if (this.shadowRoot?.activeElement === this._textAreaEl) focusEditor(this);
      this._textAreaEl.blur();
    }
    this._dispatchPendingTextChange();
    this._clearPreview();
  }

  override render() {
    return html`
      <canvas
        id="main"
        @pointerenter=${this._onPointerEnter}
        @pointerdown=${this._onPointerDown}
        @pointermove=${this._onPointerMove}
        @pointerup=${this._onPointerUp}
        @pointerleave=${this._onPointerLeave}
        @pointercancel=${this._onPointerCancel}
        @contextmenu=${this._onContextMenu}
      ></canvas>
      <canvas
        id="preview"
        @warp-ready=${() => this.scheduleComposite(false)}
        style="position:absolute;top:0;left:0;pointer-events:none;"
      ></canvas>
      ${this._cropActionsVisible ? html`
        <div class="crop-actions" role="group" aria-label="Crop actions">
          <button class="apply" type="button" title="Apply crop (Enter)" @click=${this._onApplyCropClick}>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg>
            Apply
          </button>
          <button type="button" title="Cancel crop (Esc)" @click=${this._onCancelCropClick}>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>
            Cancel
          </button>
        </div>
      ` : ''}
      ${this._symmetryOverlay.placing ? html`
        <div class="crop-actions" role="group" aria-label="Move centre">
          <span class="hint" role="status">${this._symmetryOverlay.nudged
            ? `Centre at ${+this._symmetryOverlay.nudged.x.toFixed(1)}, ${+this._symmetryOverlay.nudged.y.toFixed(1)}`
            : this.ctx.isMobile ? 'Tap where the centre should go' : 'Click where the centre should go, or use the arrow keys and Enter'}</span>
          ${this._symmetryOverlay.nudged ? html`<button class="apply" type="button" title="Keep it here (Enter)" @click=${() => this._symmetryOverlay.confirm()}>Done</button>` : ''}
          <button type="button" title="Leave the centre where it was (Esc)" @click=${() => this._symmetryOverlay.cancel(true)}>Cancel</button>
        </div>
      ` : ''}
      <resize-dialog></resize-dialog>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'drawing-canvas': DrawingCanvas;
  }
}
