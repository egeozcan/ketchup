import type { Point } from '../types.js';
import {
  type HandleConfig, type TransformState, type TransformInteraction,
  type PerspectiveCorners, type TransformRect, type GrabKind, type HitKind, type TransformModifiers,
  HANDLE_CONFIG_DESKTOP, HANDLE_CONFIG_TOUCH, MIN_TRANSFORM_SIZE,
} from './transform-types.js';
import {
  boundsOf, composeMatrix, docToLocal, localToDoc, getTransformCenter,
  snapAngle, getPerspectiveDestCorners, warpBeyond, warpPerspective,
} from './transform-math.js';
import { releaseGpuSource, warpPerspectiveGpu } from './perspective-gl.js';
import { Warp } from './warp.js';
import { viewCanvasSize } from '../utils/view-canvas.js';
import { applyView, asSeen, onPage, toView, type View } from '../utils/view.js';
import {
  hitTestHandle, hitTestRotationHandle, isInsideTransform,
  getCommitCancelPositions,
  drawHandles, drawRotationHandle as drawRotationHandleUI, drawCommitCancelButtons, getCursorForPoint,
  getHandleCursor, getDocHandlePositions, getRotationHandlePos, gripsOf, type Grip,
} from './transform-handles.js';

/** Copies of the float are full resolution unless absurdly large (corners dragged far off). */
const WARP_SNAPSHOT_PIXELS = 8192 * 8192;

const CORNERS = ['nw', 'ne', 'se', 'sw'] as const;

let nextManagerId = 1;

export class TransformManager {
  private readonly _id = nextManagerId++;
  // --- Source data ---
  private _sourceImageData: ImageData | null;
  private _sourceRect: TransformRect;
  private _sourceCanvas: HTMLCanvasElement | null = null;

  // --- Transform state ---
  private _state: TransformState;
  private _initialState: TransformState;

  // --- Perspective ---
  private _perspectiveCorners: PerspectiveCorners = {
    nw: { x: 0, y: 0 }, ne: { x: 0, y: 0 }, se: { x: 0, y: 0 }, sw: { x: 0, y: 0 },
  };
  private _perspectiveActive = false;
  /** The source in perspective. */
  private _warp: Warp | null = null;
  /** The warps of what goes along with the float (`warp`), whose previews change with it. */
  private _others = new Set<Warp>();

  // --- Interaction ---
  private _interaction: TransformInteraction = { type: 'idle' };
  private _handleConfig: HandleConfig;
  private _underlay: ((ctx: CanvasRenderingContext2D, float: TransformManager) => void) | undefined;
  private _showHandles: boolean;
  private _covered: () => number;

  // --- Rendering ---
  private _previewCanvas: HTMLCanvasElement;
  private _view: View;
  private get _zoom(): number { return this._view.zoom; }

  constructor(
    /**
     * Null where nothing was lifted: this then draws the box and its handles
     * alone, and whoever made it what goes with that (`documentMatrix`). There
     * is no perspective then.
     */
    source: ImageData | null,
    sourceRect: TransformRect,
    previewCanvas: HTMLCanvasElement,
    view: View,
    /**
     * `touch`: laid out for a finger from the start; `handles`: see
     * `showHandles`; `underlay` draws, in document pixels, what goes under the
     * box and handles (also as this is constructed); `covered` is how much of
     * the view lies under something else at its right edge, in CSS pixels.
     */
    { touch = false, handles = true, underlay, covered = () => 0 }: {
      touch?: boolean; handles?: boolean; underlay?: (ctx: CanvasRenderingContext2D, float: TransformManager) => void; covered?: () => number;
    } = {},
  ) {
    this._underlay = underlay;
    this._handleConfig = touch ? HANDLE_CONFIG_TOUCH : HANDLE_CONFIG_DESKTOP;
    this._showHandles = handles;
    this._covered = covered;
    this._sourceImageData = source;
    this._sourceRect = sourceRect;
    this._previewCanvas = previewCanvas;
    this._view = view;

    if (source) {
      this._sourceCanvas = document.createElement('canvas');
      this._sourceCanvas.width = source.width;
      this._sourceCanvas.height = source.height;
      const ctx = this._sourceCanvas.getContext('2d');
      if (!ctx) throw new RangeError('This browser cannot make a canvas for what floats');
      ctx.putImageData(source, 0, 0);
      this._warp = new Warp(source, this._warpReady);
    }

    this._state = {
      x: sourceRect.x,
      y: sourceRect.y,
      width: sourceRect.w,
      height: sourceRect.h,
      rotation: 0,
      skewX: 0,
      skewY: 0,
      scaleX: 1,
      scaleY: 1,
    };
    this._initialState = { ...this._state };

    this.renderPreview();
  }

  // --- Public getters/setters for numeric panel ---

  get x(): number { return this._state.x; }
  set x(v: number) { this._state.x = v; this._onChange(); }

  get y(): number { return this._state.y; }
  set y(v: number) { this._state.y = v; this._onChange(); }

  get width(): number { return Math.abs(this._state.width * this._state.scaleX); }
  set width(v: number) {
    if (v <= 0) return;
    // The box itself, about its middle, as a handle resize does, so X and Y
    // keep describing it (scale only carries a flip); a warp stretches with it.
    const s = this._state, k = v / this.width;
    s.x += (s.width - s.width * k) / 2;
    s.width *= k;
    for (const corner of CORNERS) this._perspectiveCorners[corner].x *= k;
    this._onChange();
  }

  get height(): number { return Math.abs(this._state.height * this._state.scaleY); }
  set height(v: number) {
    if (v <= 0) return;
    const s = this._state, k = v / this.height;
    s.y += (s.height - s.height * k) / 2;
    s.height *= k;
    for (const corner of CORNERS) this._perspectiveCorners[corner].y *= k;
    this._onChange();
  }

  get rotation(): number { return (this._state.rotation * 180) / Math.PI; }
  set rotation(deg: number) {
    this._state.rotation = (deg * Math.PI) / 180;
    this._onChange();
  }

  get skewX(): number { return this._state.skewX; }
  set skewX(v: number) { this._state.skewX = Math.max(-89, Math.min(89, v)); this._onChange(); }

  get skewY(): number { return this._state.skewY; }
  set skewY(v: number) { this._state.skewY = Math.max(-89, Math.min(89, v)); this._onChange(); }

  get flipH(): boolean { return this._state.scaleX < 0; }
  set flipH(v: boolean) {
    const shouldBeNeg = v;
    const isNeg = this._state.scaleX < 0;
    if (shouldBeNeg !== isNeg) {
      this._state.scaleX = -this._state.scaleX;
      this._onChange();
    }
  }

  get flipV(): boolean { return this._state.scaleY < 0; }
  set flipV(v: boolean) {
    const shouldBeNeg = v;
    const isNeg = this._state.scaleY < 0;
    if (shouldBeNeg !== isNeg) {
      this._state.scaleY = -this._state.scaleY;
      this._onChange();
    }
  }

  get perspectiveActive(): boolean { return this._perspectiveActive; }

  get touchMode(): boolean { return this._handleConfig === HANDLE_CONFIG_TOUCH; }

  setTouchMode(touch: boolean): void {
    this._handleConfig = touch ? HANDLE_CONFIG_TOUCH : HANDLE_CONFIG_DESKTOP;
    this.renderPreview();
  }

  /**
   * Without handles (the move tool's) the float has only its box and its
   * buttons: a drag from anywhere but those moves it, and a click does nothing.
   * The buttons stay where they are with handles, so they don't jump with the tool.
   */
  get showHandles(): boolean { return this._showHandles; }
  set showHandles(show: boolean) {
    if (show === this._showHandles) return;
    this._showHandles = show;
    this.renderPreview();
  }

  // --- Pointer event handlers ---

  /**
   * `slop`: how far (viewport pixels) a press outside may move and still be a
   * click that commits; the layout's own (by default) fits a mouse or finger,
   * a pen drifts more than a mouse.
   */
  onPointerDown(docPoint: Point, modifiers: TransformModifiers, slop = this._handleConfig.outsideDragThreshold): void {
    const button = this.buttonAt(docPoint);
    if (button) {
      this.pressButton(button);
      return;
    }
    const kind = this.hitKind(docPoint) as Exclude<HitKind, 'commit' | 'cancel'>;
    if (kind === 'outside') this._interaction = { type: 'outside-pending', startPoint: docPoint, slop };
    else if (!this._showHandles) this._interaction = { type: 'move-pending', startPoint: docPoint, slop };
    else this.grab(kind, docPoint, modifiers);
  }

  /**
   * Starts a drag of `kind` from a point, wherever that is and whatever is
   * drawn there: for a press whose meaning was settled before this float
   * existed (the drag that lifts selected pixels).
   */
  grab(kind: GrabKind, docPoint: Point, modifiers: TransformModifiers): void {
    switch (kind) {
      case 'inside':
        this._interaction = { type: 'moving', startPoint: docPoint, startX: this._state.x, startY: this._state.y };
        return;
      case 'rotate': {
        const center = getTransformCenter(this._state);
        const startAngle = Math.atan2(docPoint.y - center.y, docPoint.x - center.x);
        this._interaction = { type: 'rotating', startAngle, startRotation: this._state.rotation };
        return;
      }
    }
    if (!modifiers.ctrl || (kind.length === 2 && !this._warp)) {
      this._interaction = {
        type: 'resizing', handle: kind,
        origin: { point: docPoint, state: { ...this._state } },
      };
    } else if (kind === 'nw' || kind === 'ne' || kind === 'se' || kind === 'sw') {
      this._perspectiveActive = true;
      this._interaction = {
        type: 'perspective', corner: kind, startPoint: docPoint,
        startOffset: { ...this._perspectiveCorners[kind] },
      };
    } else {
      this._interaction = {
        type: 'skewing', edge: kind, startPoint: docPoint,
        startSkewX: this._state.skewX, startSkewY: this._state.skewY,
      };
    }
  }

  /** Returns whether the transform changed (it doesn't while merely hovering). */
  onPointerMove(docPoint: Point, modifiers: TransformModifiers): boolean {
    switch (this._interaction.type) {
      case 'moving': this._handleMove(docPoint, modifiers); return true;
      case 'resizing': this._handleResize(docPoint, modifiers); return true;
      case 'rotating': this._handleRotate(docPoint, modifiers); return true;
      case 'skewing': this._handleSkew(docPoint); return true;
      case 'perspective': this._handlePerspective(docPoint); return true;
      case 'outside-pending':
      case 'move-pending': {
        const { type, startPoint, slop } = this._interaction;
        if (Math.hypot(docPoint.x - startPoint.x, docPoint.y - startPoint.y) * this._zoom <= slop) return false;
        // From where it was pressed, as if it had been a drag all along.
        this.grab(type === 'move-pending' ? 'inside' : 'rotate', startPoint, modifiers);
        return this.onPointerMove(docPoint, modifiers);
      }
    }
    return false;
  }

  onPointerUp(docPoint: Point): 'commit' | 'cancel-button' | 'commit-button' | null {
    const inter = this._interaction;
    this._interaction = { type: 'idle' };
    // A button acts only when both pressed and released on it: a drag that
    // merely ends over one (they follow the corners) must not commit or
    // throw away the transform.
    if (inter.type === 'button') {
      const onIt = Math.hypot(docPoint.x - inter.center.x, docPoint.y - inter.center.y) <= inter.radius;
      return onIt ? `${inter.button}-button` : null;
    }
    if (inter.type === 'outside-pending') {
      // Pressed just beside a button and released on it: a click on it.
      const button = this.hitTestButton(docPoint);
      return button ? `${button}-button` : 'commit';
    }
    return null;
  }

  /** The commit or cancel button at a point, as drawn now. */
  hitTestButton(docPoint: Point): 'commit' | 'cancel' | null {
    return this.buttonAt(docPoint)?.button ?? null;
  }

  /** The commit or cancel button at a point, as drawn now, with where it is. */
  buttonAt(docPoint: Point): { button: 'commit' | 'cancel'; center: Point; radius: number } | null {
    const { commitCenter, cancelCenter, buttonRadius } = this.getButtons();
    if (Math.hypot(docPoint.x - commitCenter.x, docPoint.y - commitCenter.y) <= buttonRadius) {
      return { button: 'commit', center: commitCenter, radius: buttonRadius };
    }
    if (Math.hypot(docPoint.x - cancelCenter.x, docPoint.y - cancelCenter.y) <= buttonRadius) {
      return { button: 'cancel', center: cancelCenter, radius: buttonRadius };
    }
    return null;
  }

  /**
   * Starts a press on a button found by `buttonAt` (perhaps before the layout
   * moved: a typed value applied by this very press); its release must land
   * on the button where it was.
   */
  pressButton(found: { button: 'commit' | 'cancel'; center: Point; radius: number }): void {
    this._interaction = { type: 'button', ...found };
  }

  /**
   * Where ✓ and ✗ are: out from the top-right corner as shown, or, where that
   * is off screen (a phone has no Escape key) or over a handle, out from
   * another corner; inside the float at a corner when it is big enough on
   * screen to leave its handles and middle clear; else pulled onscreen from
   * any of those to where they are clear; failing all, where they cover least.
   */
  getButtons(): { commitCenter: Point; cancelCenter: Point; buttonRadius: number } {
    const b = this._placeButtons();
    // ✓ then ✗ in reading order, left to right or top to bottom, as they
    // usually sit (from a left-hand corner, or on a float turned around,
    // they'd come out the other way).
    const { commitCenter, cancelCenter } = b, c = asSeen(this._view, commitCenter), x = asSeen(this._view, cancelCenter);
    return x.x + x.y < c.x + c.y ? { ...b, commitCenter: cancelCenter, cancelCenter: commitCenter } : b;
  }

  private _placeButtons(): { commitCenter: Point; cancelCenter: Point; buttonRadius: number } {
    type Buttons = { commitCenter: Point; cancelCenter: Point; buttonRadius: number };
    const corners = this._getCorners();
    const config = this._handleConfig, zoom = this._zoom;
    const order = [1, 0, 2, 3] as const;
    const outside = order.map(corner => getCommitCancelPositions(corners, config, zoom, corner));
    const r = outside[0].buttonRadius;
    // The view's edges, along its own axes (`asSeen`) from the document's origin, in document pixels.
    const { panX, panY } = this._view, seen = (p: Point) => asSeen(this._view, p);
    const left = -panX / zoom, top = -panY / zoom;
    const { width, height } = viewCanvasSize(this._previewCanvas);
    const right = (width - this._covered() - panX) / zoom;
    const bottom = (height - panY) / zoom;
    // On touch, kept back from the screen's edges too where they can be: a
    // finger there is taken by the toolbar beside the canvas.
    const m = r + (this.touchMode ? 12 / zoom : 0);
    const x0 = left + m, y0 = top + m, x1 = Math.max(x0, right - m), y1 = Math.max(y0, bottom - m);
    const fits = (p: Point, edge = m) => {
      const { x, y } = seen(p);
      return x >= left + edge && x <= right - edge && y >= top + edge && y <= bottom - edge;
    };
    // Buttons are hit first, so none may cover a drawn handle, the rotation
    // handle or the float's middle (to move it by).
    const center = {
      x: (corners[0].x + corners[1].x + corners[2].x + corners[3].x) / 4,
      y: (corners[0].y + corners[1].y + corners[2].y + corners[3].y) / 4,
    };
    const keepClear = [
      ...Object.values(getDocHandlePositions(corners)), getRotationHandlePos(corners, config, zoom), center,
    ];
    const reach = r + config.size / 2 / zoom;
    const clearance = (b: Buttons) => Math.min(...[b.commitCenter, b.cancelCenter]
      .flatMap(c => keepClear.map(t => Math.hypot(t.x - c.x, t.y - c.y))));
    const usable = (b: Buttons, edge = m) => fits(b.commitCenter, edge) && fits(b.cancelCenter, edge) && clearance(b) >= reach;
    // Mirrored into the float through their corner, for a float too big on
    // screen to leave room outside it.
    const inside = outside.map((b, i): Buttons => {
      const c = corners[order[i]];
      const mirror = (p: Point) => ({ x: 2 * c.x - p.x, y: 2 * c.y - p.y });
      return { commitCenter: mirror(b.commitCenter), cancelCenter: mirror(b.cancelCenter), buttonRadius: r };
    });
    // Pulled onto the screen, both by the same shift so they stay side by side.
    const pull = (b: Buttons): Buttons => {
      const shift = (v: number, w: number, lo: number, hi: number) => {
        const dv = Math.min(Math.max(v, lo), hi) - v, dw = Math.min(Math.max(w, lo), hi) - w;
        return Math.abs(dv) > Math.abs(dw) ? dv : dw;
      };
      const c = seen(b.commitCenter), x = seen(b.cancelCenter);
      const by = onPage(this._view, { x: shift(c.x, x.x, x0, x1), y: shift(c.y, x.y, y0, y1) });
      return {
        commitCenter: { x: b.commitCenter.x + by.x, y: b.commitCenter.y + by.y },
        cancelCenter: { x: b.cancelCenter.x + by.x, y: b.cancelCenter.y + by.y },
        buttonRadius: r,
      };
    };
    const pulled = [...outside, ...inside].map(pull);
    const found = outside.find(b => usable(b))
      // Beside the float, nearer the screen's edge, rather than on it.
      ?? outside.find(b => usable(b, r))
      ?? [...inside, ...pulled].find(b => usable(b));
    if (found) return found;
    // Nowhere clear (a tiny float wedged into a corner of the screen): on
    // screen wherever covers least.
    return pulled.reduce((best, b) => (clearance(b) > clearance(best) ? b : best));
  }

  /**
   * Ends a gesture whose pointer was cancelled, leaving the transform where it
   * got to, or (`revert`, as when the finger turns out to start a pinch) where
   * it was when grabbed. Returns whether one was in progress.
   */
  cancelInteraction(revert = false): boolean {
    const inter = this._interaction;
    if (inter.type === 'idle') return false;
    this._interaction = { type: 'idle' };
    if (revert) {
      const s = this._state;
      switch (inter.type) {
        case 'moving': s.x = inter.startX; s.y = inter.startY; break;
        case 'resizing': if (inter.origin.state) Object.assign(s, inter.origin.state); break;
        case 'rotating': s.rotation = inter.startRotation; break;
        case 'skewing': s.skewX = inter.startSkewX; s.skewY = inter.startSkewY; break;
        case 'perspective': this._perspectiveCorners[inter.corner] = { ...inter.startOffset }; break;
      }
      this._onChange();
    }
    return true;
  }

  /** Moves the float by whole document pixels (the arrow keys). */
  nudge(dx: number, dy: number): void {
    this._state.x += dx;
    this._state.y += dy;
    this._onChange();
  }

  // --- Private interaction handlers ---

  private _handleMove(docPoint: Point, modifiers: { shift: boolean }): void {
    const inter = this._interaction;
    if (inter.type !== 'moving') return;
    // Whole pixels, as the Move tool moves: a fractional offset would
    // resample (blur) everything on commit.
    let dx = Math.round(docPoint.x - inter.startPoint.x);
    let dy = Math.round(docPoint.y - inter.startPoint.y);
    if (modifiers.shift) {
      if (Math.abs(dx) > Math.abs(dy)) { dy = 0; } else { dx = 0; }
    }
    this._state.x = inter.startX + dx;
    this._state.y = inter.startY + dy;
    this._onChange();
  }

  private _handleResize(docPoint: Point, modifiers: { shift: boolean; alt: boolean }): void {
    const inter = this._interaction;
    if (inter.type !== 'resizing') return;
    const { handle, origin } = inter;
    const start = origin.state;
    // In the float's own space as grabbed, where the opposite edge stays put,
    // or with Alt the middle, the opposite edge moving as far the other way.
    const from = docToLocal(origin.point, start), to = docToLocal(docPoint, start);
    const sides = modifiers.alt ? 2 : 1;
    const dx = (to.x - from.x) * sides, dy = (to.y - from.y) * sides;
    // The new extent, negative once dragged past the opposite edge (a flip).
    let newW = start.width, newH = start.height;
    if (handle.includes('e')) newW = start.width + dx;
    if (handle.includes('w')) newW = start.width - dx;
    if (handle.includes('s')) newH = start.height + dy;
    if (handle.includes('n')) newH = start.height - dy;
    if (modifiers.shift && (handle === 'nw' || handle === 'ne' || handle === 'se' || handle === 'sw')) {
      const aspect = start.width / start.height;
      if (Math.abs(newW / newH) > aspect) newH = (newH < 0 ? -1 : 1) * Math.abs(newW) / aspect;
      else newW = (newW < 0 ? -1 : 1) * Math.abs(newH) * aspect;
    }
    const minSize = MIN_TRANSFORM_SIZE / this._zoom;
    if (Math.abs(newW) < minSize) newW = newW < 0 ? -minSize : minSize;
    if (Math.abs(newH) < minSize) newH = newH < 0 ? -minSize : minSize;
    // The new box's middle in that space: half the new extent from the
    // anchored edge (or the old middle along an axis not being resized).
    const middle = { x: start.width / 2, y: start.height / 2 };
    if (!modifiers.alt) {
      if (handle.includes('e')) middle.x = newW / 2;
      if (handle.includes('w')) middle.x = start.width - newW / 2;
      if (handle.includes('s')) middle.y = newH / 2;
      if (handle.includes('n')) middle.y = start.height - newH / 2;
    }
    const mid = localToDoc(middle, start);
    // composeMatrix pivots on the middle, so placing that keeps everything else.
    this._state.width = Math.abs(newW);
    this._state.height = Math.abs(newH);
    this._state.scaleX = newW < 0 ? -start.scaleX : start.scaleX;
    this._state.scaleY = newH < 0 ? -start.scaleY : start.scaleY;
    this._state.x = mid.x - this._state.width / 2;
    this._state.y = mid.y - this._state.height / 2;
    this._onChange();
  }

  private _handleRotate(docPoint: Point, modifiers: { shift: boolean }): void {
    const inter = this._interaction;
    if (inter.type !== 'rotating') return;
    const center = getTransformCenter(this._state);
    const currentAngle = Math.atan2(docPoint.y - center.y, docPoint.x - center.x);
    let newRotation = inter.startRotation + (currentAngle - inter.startAngle);
    if (modifiers.shift) { newRotation = snapAngle(newRotation, Math.PI / 12); }
    this._state.rotation = newRotation;
    this._onChange();
  }

  private _handleSkew(docPoint: Point): void {
    const inter = this._interaction;
    if (inter.type !== 'skewing') return;
    const dx = docPoint.x - inter.startPoint.x;
    const dy = docPoint.y - inter.startPoint.y;
    if (inter.edge === 'n' || inter.edge === 's') {
      const sign = inter.edge === 'n' ? -1 : 1;
      this._state.skewX = Math.max(-89, Math.min(89, inter.startSkewX + sign * dx * 0.5));
    } else {
      const sign = inter.edge === 'w' ? -1 : 1;
      this._state.skewY = Math.max(-89, Math.min(89, inter.startSkewY + sign * dy * 0.5));
    }
    this._onChange();
  }

  private _handlePerspective(docPoint: Point): void {
    const inter = this._interaction;
    if (inter.type !== 'perspective') return;
    // From where the corner was when grabbed, not where it started out; the
    // offset is in the float's own space, so the corner follows the pointer.
    const from = docToLocal(inter.startPoint, this._state), to = docToLocal(docPoint, this._state);
    this._perspectiveCorners[inter.corner] = {
      x: inter.startOffset.x + to.x - from.x,
      y: inter.startOffset.y + to.y - from.y,
    };
    this._onChange();
  }

  // --- Rendering ---

  renderPreview(): void {
    const ctx = this._previewCanvas.getContext('2d')!;
    const { width: w, height: h } = viewCanvasSize(this._previewCanvas);
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    applyView(ctx, this._view);

    this._underlay?.(ctx, this);
    const corners = this._getCorners();

    ctx.save();
    ctx.lineWidth = 1 / this._zoom;
    ctx.setLineDash([6 / this._zoom, 6 / this._zoom]);
    ctx.strokeStyle = '#ffffff';
    ctx.lineDashOffset = 0;
    ctx.beginPath();
    ctx.moveTo(corners[0].x, corners[0].y);
    for (let i = 1; i < 4; i++) ctx.lineTo(corners[i].x, corners[i].y);
    ctx.closePath();
    ctx.stroke();
    ctx.strokeStyle = '#3b82f6';
    ctx.lineDashOffset = 4 / this._zoom;
    ctx.beginPath();
    ctx.moveTo(corners[0].x, corners[0].y);
    for (let i = 1; i < 4; i++) ctx.lineTo(corners[i].x, corners[i].y);
    ctx.closePath();
    ctx.stroke();
    ctx.restore();

    if (this._showHandles) {
      drawHandles(ctx, corners, this._handleConfig, this._zoom);
      drawRotationHandleUI(ctx, corners, this._handleConfig, this._zoom);
    }
    drawCommitCancelButtons(ctx, this.getButtons(), this._view);

    ctx.restore();
  }

  /**
   * Draws the transformed content for preview. Given `fullResolutionIn`, the
   * part inside it is drawn exactly as `commit` would write it; a perspective
   * warp may then be left out beyond it, so pass the target's whole area.
   */
  renderTransformed(ctx: CanvasRenderingContext2D, fullResolutionIn?: TransformRect): void {
    if (fullResolutionIn) this._render(ctx, fullResolutionIn, Infinity);
    // Only a perspective warp has a budget (checking it may set up the GPU).
    else this._render(ctx, null, this._perspectiveActive ? this._warpPixelBudget() : Infinity);
  }

  /** Draws the transformed content; a perspective warp limited as in `Warp.get`. */
  private _render(ctx: CanvasRenderingContext2D, clip: TransformRect | null, maxWarpPixels: number): void {
    if (!this._sourceCanvas) return;
    if (this._perspectiveActive) {
      this._warp!.draw(ctx, this._getCorners(), clip, maxWarpPixels);
    } else {
      const matrix = this._matrix();
      ctx.save();
      ctx.transform(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f);
      ctx.drawImage(this._sourceCanvas, 0, 0, this._state.width, this._state.height);
      ctx.restore();
    }
  }

  /** Whether the pointer is changing it, so that its preview has to be quick. */
  get dragging(): boolean {
    const { type } = this._interaction;
    return type !== 'idle' && type !== 'button' && type !== 'outside-pending' && type !== 'move-pending';
  }

  /** Most pixels the preview warp may compute right now. */
  private _warpPixelBudget(): number {
    return this._warp!.budget(this.dragging);
  }

  private _warpReady = () => { this._previewCanvas.dispatchEvent(new Event('warp-ready')); };

  /** The warp of another image, which goes along with this float: a preview of it is left off and announced as the float's own is. Whoever asks for it lets go of it with `dropWarp`. */
  warp(image: ImageData): Warp {
    const warp = new Warp(image, this._warpReady);
    this._others.add(warp);
    return warp;
  }

  dropWarp(warp: Warp) {
    this._others.delete(warp);
    warp.dispose();
  }

  /**
   * The transformed content on a canvas of its own bounds — only the part
   * inside `clip` if given, null if none of it is. A perspective warp is at
   * full resolution (unclipped, unless larger than WARP_SNAPSHOT_PIXELS).
   */
  snapshot(): { canvas: HTMLCanvasElement; x: number; y: number; w: number; h: number };
  snapshot(clip: TransformRect): { canvas: HTMLCanvasElement; x: number; y: number; w: number; h: number } | null;
  snapshot(clip?: TransformRect): { canvas: HTMLCanvasElement; x: number; y: number; w: number; h: number } | null {
    const bounds = this._getSnapshotBounds();
    if (clip) {
      const right = Math.min(bounds.x + bounds.w, clip.x + clip.w);
      const bottom = Math.min(bounds.y + bounds.h, clip.y + clip.h);
      bounds.x = Math.max(bounds.x, clip.x);
      bounds.y = Math.max(bounds.y, clip.y);
      bounds.w = right - bounds.x;
      bounds.h = bottom - bounds.y;
      if (bounds.w <= 0 || bounds.h <= 0) return null;
    }
    const canvas = document.createElement('canvas');
    canvas.width = bounds.w;
    canvas.height = bounds.h;
    const ctx = canvas.getContext('2d')!;
    ctx.save();
    ctx.translate(-bounds.x, -bounds.y);
    this._render(ctx, clip ?? null, clip ? Infinity : WARP_SNAPSHOT_PIXELS);
    ctx.restore();
    return { canvas, ...bounds };
  }

  /**
   * Changes whenever what `snapshot()` would draw does: this float, its box,
   * and its warp. The pixels it holds never change, so a save can skip reading
   * back a layer it already stored under the same key.
   */
  getStateKey(): string {
    const s = this._state;
    const corners = this._perspectiveActive
      ? CORNERS.map(c => `${this._perspectiveCorners[c].x},${this._perspectiveCorners[c].y}`).join(';')
      : '';
    return `${this._id}:${s.x},${s.y},${s.width},${s.height},${s.rotation},${s.skewX},${s.skewY},${s.scaleX},${s.scaleY}:${corners}`;
  }

  /** The share of its full resolution at which `renderTransformed` draws a preview just now: less than 1 for a warp that is being made. */
  getPreviewScale(): number {
    return (this._perspectiveActive && this._warp?.get(this._getCorners(), null, this._warpPixelBudget())?.scale) || 1;
  }

  // --- Lifecycle ---

  commit(layerCanvas: HTMLCanvasElement): void {
    const ctx = layerCanvas.getContext('2d')!;
    if (this._perspectiveActive) {
      // Only what lands on the layer: the full warp of a corner dragged far
      // outside the document could be too large a canvas to allocate.
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      this._warp?.draw(ctx, this._getCorners(), { x: 0, y: 0, w: layerCanvas.width, h: layerCanvas.height }, Infinity);
      ctx.restore();
    } else if (this._sourceCanvas) {
      const matrix = this._matrix();
      ctx.save();
      ctx.setTransform(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f);
      ctx.drawImage(this._sourceCanvas, 0, 0, this._state.width, this._state.height);
      ctx.restore();
    }
  }

  /**
   * Another image of the float's own size (the coverage it was cut out with)
   * laid out as `commit` lays the float, by the same drawing: what it comes
   * out as within `region` of the document (whole pixels).
   */
  commitCoverage(image: ImageData, region: TransformRect): ImageData {
    const out = document.createElement('canvas');
    out.width = region.w;
    out.height = region.h;
    const ctx = out.getContext('2d')!;
    if (this._perspectiveActive) {
      const corners = getPerspectiveDestCorners(this._state, this._perspectiveCorners);
      const onGpu = warpPerspectiveGpu(image, corners, region, ctx);
      releaseGpuSource(image);
      if (!onGpu) return warpPerspective(image, corners, region);
    } else {
      const source = document.createElement('canvas'), matrix = this._matrix();
      source.width = image.width;
      source.height = image.height;
      source.getContext('2d')!.putImageData(image, 0, 0);
      ctx.setTransform(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e - region.x, matrix.f - region.y);
      ctx.drawImage(source, 0, 0, this._state.width, this._state.height);
      source.width = source.height = 0;
    }
    const result = ctx.getImageData(0, 0, region.w, region.h);
    out.width = out.height = 0;
    return result;
  }

  cancel(): ImageData | null {
    return this._sourceImageData;
  }

  /**
   * Where what the float does to its box puts any pixel of the document: what
   * goes along with it goes by this. (Not in perspective: see `beyond`.)
   */
  documentMatrix(): DOMMatrix {
    const m = this._matrix(), { x, y, w, h } = this._sourceRect, across = this._state.width / w, down = this._state.height / h;
    const a = m.a * across, b = m.b * across, c = m.c * down, d = m.d * down;
    return new DOMMatrix([a, b, c, d, m.e - a * x - c * y, m.f - b * x - d * y]);
  }

  /** Whether it is laid by its four corners, and not by a matrix. */
  get inPerspective(): boolean { return this._perspectiveActive; }

  /** In perspective, how much of a rectangle of the document goes along with the float, and where its corners come to lie (`warpBeyond`). */
  beyond(rect: TransformRect): ReturnType<typeof warpBeyond> {
    return warpBeyond(this._sourceRect, this._getCorners(), rect);
  }

  hasChanged(): boolean {
    const s = this._state, i = this._initialState;
    return s.x !== i.x || s.y !== i.y || this._isReshaped();
  }

  /** How far it has been moved, if by whole pixels and nothing else has been done to it; else null. */
  wholePixelMove(): Point | null {
    const dx = this._state.x - this._initialState.x, dy = this._state.y - this._initialState.y;
    return Number.isInteger(dx) && Number.isInteger(dy) && !this._isReshaped() ? { x: dx, y: dy } : null;
  }

  private _isReshaped(): boolean {
    const s = this._state, i = this._initialState;
    return s.width !== i.width || s.height !== i.height ||
      s.rotation !== i.rotation || s.skewX !== i.skewX || s.skewY !== i.skewY ||
      s.scaleX !== i.scaleX || s.scaleY !== i.scaleY ||
      CORNERS.some(c => this._perspectiveCorners[c].x !== 0 || this._perspectiveCorners[c].y !== 0);
  }

  getState(): Readonly<TransformState> { return this._state; }
  getSourceRect(): Readonly<TransformRect> { return this._sourceRect; }
  getBounds(): { x: number; y: number; w: number; h: number } { return this._getSnapshotBounds(); }

  // --- Viewport ---

  updateViewport(view: View): void {
    this._view = view;
    this.renderPreview();
  }

  getCursor(docPoint: Point): string {
    const corners = this._getCorners();
    // While dragging, what is being dragged decides, wherever the pointer is.
    const inter = this._interaction;
    switch (inter.type) {
      case 'move-pending':
      case 'moving': return 'move';
      case 'rotating': return 'grabbing';
      case 'resizing': return getHandleCursor(inter.handle, corners, this._view);
      case 'skewing': return getHandleCursor(inter.edge, corners, this._view);
      case 'perspective': return getHandleCursor(inter.corner, corners, this._view);
      case 'button': return 'pointer';
    }
    if (this.hitTestButton(docPoint)) return 'pointer';
    return this._showHandles ? getCursorForPoint(docPoint, corners, this._handleConfig, this._view) : 'move';
  }

  // --- Private helpers ---

  private _onChange(): void {
    for (const warp of [this._warp, ...this._others]) warp?.cancelRefinement();
    this.renderPreview();
  }

  /**
   * The matrix the float is drawn and committed with: `composeMatrix`, moved
   * by under half a pixel so a float turned a whole number of quarter turns,
   * unskewed and of whole-pixel size, lands on whole pixels and is copied,
   * not resampled (a 111×70 float turned 90° about its middle has half-pixel
   * corners).
   */
  private _matrix(): DOMMatrix {
    const s = this._state;
    const m = composeMatrix(s);
    const quarters = s.rotation / (Math.PI / 2);
    const w = Math.abs(s.width * s.scaleX), h = Math.abs(s.height * s.scaleY);
    if (s.skewX !== 0 || s.skewY !== 0 || Math.abs(quarters - Math.round(quarters)) > 1e-9
      || Math.abs(w - Math.round(w)) > 1e-9 || Math.abs(h - Math.round(h)) > 1e-9) return m;
    const xs = [m.e, m.a * s.width + m.e, m.c * s.height + m.e, m.a * s.width + m.c * s.height + m.e];
    const ys = [m.f, m.b * s.width + m.f, m.d * s.height + m.f, m.b * s.width + m.d * s.height + m.f];
    const left = Math.min(...xs), top = Math.min(...ys);
    // Halves always round up, whatever floating-point error lands them on.
    const snap = (v: number) => Math.floor(v + 0.5 + 1e-7);
    m.e += snap(left) - left;
    m.f += snap(top) - top;
    return m;
  }

  /** The corners as shown (top-left, top-right, bottom-right, bottom-left), perspective included. */
  private _getCorners(): [Point, Point, Point, Point] {
    if (this._perspectiveActive) return getPerspectiveDestCorners(this._state, this._perspectiveCorners);
    // Where the pixels are drawn, so the outline, handles and bounds match them.
    const m = this._matrix(), { width: w, height: h } = this._state;
    const at = (x: number, y: number): Point => ({ x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f });
    return [at(0, 0), at(w, 0), at(w, h), at(0, h)];
  }

  /** Its handles, if they show, and buttons, for what must keep off them. */
  grips(): Grip[] {
    const { commitCenter, cancelCenter, buttonRadius } = this.getButtons();
    const buttons = [commitCenter, cancelCenter]
      .map(p => ({ ...toView(this._view, p), r: buttonRadius * this._zoom }));
    return this._showHandles ? [...buttons, ...gripsOf(this._getCorners(), this._handleConfig, this._view)] : buttons;
  }

  /** What a press at a point would grab, as laid out now. */
  hitKind(docPoint: Point): HitKind {
    const button = this.buttonAt(docPoint);
    if (button) return button.button;
    if (!this._showHandles) return 'inside';
    const corners = this._getCorners();
    if (hitTestRotationHandle(docPoint, corners, this._handleConfig, this._zoom)) return 'rotate';
    return hitTestHandle(docPoint, corners, this._handleConfig, this._zoom)
      ?? (isInsideTransform(docPoint, corners) ? 'inside' : 'outside');
  }

  private _getSnapshotBounds(): { x: number; y: number; w: number; h: number } {
    return boundsOf(this._getCorners());
  }

  dispose(): void {
    for (const warp of [this._warp, ...this._others]) warp?.dispose();
    this._others.clear();
  }
}
