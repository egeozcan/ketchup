import { LitElement, html, css, nothing } from 'lit';
import { customElement, property, query, state } from 'lit/decorators.js';
import { ContextConsumer } from '@lit/context';
import { drawingContext, type DrawingContextValue, type TransformValues } from '../contexts/drawing-context.js';
import {
  isPixelLayer, type GroupLayer, type HistoryEntry, type Layer, type LayerMask, type LayerSnapshot, type MaskChange, type MaskStep, type PatchStep, type PixelLayer, type Point,
  type SelectionChange, type ShapeType, type ToolType,
} from '../types.js';
import { isShapeTool, regularEnd } from '../tools/shapes.js';
import { StampStrokeEngine, type PathPoint, type StrokeOptions } from '../engine/stamp-stroke.js';
import { SmudgeSurface, brushTip, roundTip, smudgeBrush } from '../engine/smudge.js';
import { WorkTiles } from '../engine/work-tiles.js';
import { LiquifyWork } from '../tools/liquify-tool.js';
import { ASKS_FOR_DRAG, GradientWork, MIN_LENGTH, gradientOf, lengthOf, sameLaid, type LaidGradient } from '../tools/gradient-tool.js';
import { wayOfPress } from '../tools/liquify-settings.js';
import { freshSeed } from '../engine/rng.js';
import { describeShape, type CleanShape } from '../engine/clean-shape.js';
import { blendsInMemory, paintStroke } from '../engine/stroke-buffer-pool.js';
import { stabilizerTimeConstant } from '../engine/stabilizer.js';
import { symmetryTransforms, NO_SYMMETRY, type SymmetryTransform } from '../engine/symmetry.js';
import { guideOf, NO_GUIDES, type Guide, type Quad } from '../engine/guides.js';
import { drawGuidedShape, drawSymmetricShape, guidedShapeBoxes, shapeRegion, symmetricShapeBoxes, type GuidedShape } from '../tools/symmetric-shapes.js';
import { ColourPick, type ColourUse, type PickEnded } from './colour-pick.js';
import { drawLoupe, loupeBeside, loupePixels, LOUPE_HEIGHT, LOUPE_SIZE } from './loupe.js';
import { GuideOverlay } from './guide-overlay.js';
import { GuidePoints } from './guide-points.js';
import { GuidedFigure, GuidedStroke, PlaneName, followsGuides } from './guide-following.js';
import { SymmetryOverlay, usesSymmetry, type SymmetryView } from './symmetry-overlay.js';
import { TRANSFORMING, WORKING, nudgeForKey, type EdgeCommand, type SelectionCommand } from './selection-commands.js';
import { SelectionController, type SelectionPixels } from './selection-controller.js';
import { SelectionAnts } from './selection-ants.js';
import { HoldToSnap, Regularity } from './hold-to-snap.js';
import { noteStep, undoneStep, type OpenChange, type OpenWork } from './open-work.js';
import { GradientDrag, drawGradientHandles, gradientGrips, handlesKey, partAt, type GradientSize } from './gradient-handles.js';
import { GradientPreview } from './gradient-preview.js';
import { toolLabels } from './tool-icons.js';
import type { BrushDescriptor, GroupBlendMode } from '../engine/types.js';
import { tintAlphaMask, type AnyCanvas, type Ctx2D } from '../engine/canvas-pool.js';
import { createThrottledScheduler } from '../utils/raf-throttle.js';
import { copied, shifted, type LongWork } from '../utils/before-long-work.js';
import { normalizePointerPressure, penOnPage } from '../utils/pointer-pressure.js';
import { getDefaultDescriptor } from '../engine/brush-presets.js';
import { toolSize } from '../utils/tool-settings-record.js';
import { Mask } from '../engine/mask.js';
import { fromImageAt, greyCoverage, invert, transformSelection, translate, type PixelSource } from '../engine/mask-ops.js';
import { MaskLimit, drawLimited, lands, paintLimited, removePixels, takenPixels, type Painted } from '../engine/mask-limit.js';
import { editedMask, maskBox, maskContent, patchMask, transformLayerMask, translateMask, uniformMask, withMask } from '../engine/layer-mask.js';
import { MaskSurface, takeMask } from '../engine/mask-surface.js';
import { histogramOf, type Histogram } from '../engine/histogram.js';
import { FilterCells } from '../engine/filter-cells.js';
import { flatLayers, insideOf, isShown, itemOf, layersBelow, lookOf, numberOf, paintPlace } from '../engine/layer-tree.js';
import { pixelsBroughtBack, remakeLayers, restoreStack, withProps } from '../utils/layer-ops.js';
import { goingWith, movedLive, movedMasks, oneStep, prepareMove, shiftLayers } from '../utils/move-layers.js';
import { contentBox, knowsContentBox } from '../utils/content-box.js';
import { snapshotLayer } from '../utils/layer-snapshot.js';
import type { LiveContent, LivePart } from '../engine/stack-source.js';
import type { PsdDrawing } from '../engine/psd/index.js';
import { StackView } from './stack-view.js';
import { STACK_TILE, giveSurface, partOfLayer, takeSurface, tilesOf } from '../engine/stack-renderer.js';
import { strokePaths, type StrokePath, type StrokeTrace } from '../time-lapse/stroke-path.js';
import { DEFAULT_FILL_TOLERANCE, layerPixels } from '../tools/fill.js';
import type { SelectMode } from '../tools/selection-options.js';
import { flattenedPixels } from '../tools/wand.js';
import { whatHidesLayer, whatHidesPaint, type PaintedPatch } from '../tools/unseen-paint.js';
import { planSymmetricFill } from '../tools/symmetric-fill.js';
import { cropGrips, drawCropOverlay, hitTestCropHandle, parseAspectRatio, constrainCropToRatio, type CropRect, type CropHandle } from '../tools/crop.js';
import { drawText, isBlankText, measureTextBlock, buildFontString, textBounds, textLineBoxes, LINE_HEIGHT } from '../tools/text.js';
import { TransformManager } from '../transform/transform-manager.js';
import { committedMasks, maskCompanions, Together, type MaskCompanion } from '../transform/companions.js';
import { HANDLE_SIDES, resizeCursor } from '../transform/transform-handles.js';
import { HANDLE_CONFIG_TOUCH, clickSlop, keepsFloat, type TransformModifiers, type TransformRect } from '../transform/transform-types.js';
import { detectContentBounds } from '../transform/transform-math.js';
import { MAX_LAYER_PATCHES } from '../utils/layer-patches.js';
import { contextOf, createLayerCanvas, freeCanvas, loadImage } from '../utils/canvas-helpers.js';
import { readTileChanges, changedPixelPatch, diffBounds, cropImageData, intersectRect, unionRect, type PixelRect } from '../utils/image-diff.js';
import { historyByteBudget, historyCost, historyThatFits } from '../utils/history-size.js';
import { hexOf, oppositeGrey } from '../utils/colour.js';
import { GRADIENTS, changedStop, gradientPaint, hexOfStop, sameStops, uses } from '../utils/gradients.js';
import { isForFocused, passOn } from '../utils/focus-origin.js';
import { heardOfFollowing, heardOfSnapping } from '../utils/gesture-settings.js';
import { isUnseenStep } from '../utils/unseen-step.js';
import { focusEditor } from '../utils/focus-editor.js';
import { HeldPointers } from '../utils/held-pointers.js';
import { isDismissingPress, takeDismissingPress } from '../utils/dismissing-press.js';
import { allocateLayerCanvas, transformPoint, untransformPoint, type DocumentTransform } from '../utils/document-transform.js';
import { guideChange, transformGuides } from '../utils/document-guides.js';
import { symmetryChange, transformSymmetry } from '../utils/document-symmetry.js';
import { exportFileBaseName } from '../utils/export-image.js';
import { UNREADABLE_PICTURE } from '../files/file-problem.js';
import { nameOfFile } from '../files/open-file.js';
import { OPAQUE_VIEW, sizeViewCanvas, viewBackingSize, viewCanvasSize } from '../utils/view-canvas.js';
import {
  applyView, asUpright, isSquare, isUpright, laidAt, middleShown, mirrorAbout, offPixels, onPixels, pageBox, placed, sameView, shownShare, stepOf, toDocument,
  toView, turnAbout, uprightView, viewLinear, visibleRect, zoomAbout, type View, type WholeView,
} from '../utils/view.js';
import { DragTurn, FingerTurn, nextStep, viewText } from '../utils/view-turning.js';
import { MAX_ZOOM, fitZoom, minZoom } from '../utils/zoom.js';
import { beginParts, TurnedFrames, type Frame, type UnderWay } from './turned-frames.js';
import { TURN_CURSOR, viewCommandForKey, type ViewCommand } from './view-commands.js';
import './resize-dialog.js';
import './view-badge.js';
import type { ResizeDialog } from './resize-dialog.js';

/**
 * A forced entry for an operation that changed nothing stores one identical
 * pixel twice. Writing it back could only revert later, unrecorded changes to
 * that pixel, so undo/redo skip it.
 */
function isNoOpPatch(entry: PatchStep): boolean {
  return entry.before.width === 1 && entry.before.height === 1 && !diffBounds(entry.before, entry.after);
}

function replayPatch(layers: readonly Layer[], entry: PatchStep, side: 'before' | 'after') {
  const layer = layers.find(l => l.id === entry.layerId);
  if (!layer || (!entry.parts && isNoOpPatch(entry))) return;
  const patches = [entry, ...(entry.parts ?? [])];
  if (entry.onMask) {
    if (layer.mask) {
      const mask = patchMask(layer.mask.mask, patches.map(patch => ({ x: patch.x, y: patch.y, image: patch[side] })));
      layer.mask = { ...layer.mask, mask };
    }
  } else if (isPixelLayer(layer)) {
    const ctx = layer.canvas.getContext('2d')!;
    for (const patch of patches) ctx.putImageData(patch[side], patch.x, patch.y);
  }
}

/** A layer as committing the work in progress would leave it (`committedLayers`). */
export interface CommittedLayer {
  /** With the mask it would have; its canvas is the live one. */
  layer: Layer;
  pixels: CommittedPixels | null;
}

export interface CommittedPixels {
  /** Whether they are still what they were when this was asked for, and so what `read` gives. */
  isCurrent(): boolean;
  /** Reads them back whole. */
  read(): ImageData;
}

/** What a step of undo or redo needs, made before anything is done. */
interface PreparedStep {
  /** The layers each entry brings back. */
  layers: Map<HistoryEntry, Layer[]>;
  /** A canvas for the layers that go by whole pixels (`shiftLayers`). */
  spare: HTMLCanvasElement | null;
}

/** What a tool draws on, or takes from: a layer's own pixels, or its mask in grey. */
interface Target {
  layer: Layer;
  /** The layer's mask as it is without what is under way, where that is drawn on; else null. */
  mask: LayerMask | null;
  ctx: CanvasRenderingContext2D;
  alphaLocked: boolean;
}

/** The step that these changes of what a target shows are, of which there is one at least. */
const patchStep = ({ layer, mask }: Pick<Target, 'layer' | 'mask'>, [first, ...parts]: readonly Pick<PatchStep, 'x' | 'y' | 'before' | 'after'>[]): PatchStep => ({
  type: 'patch', layerId: layer.id, ...first, ...(mask ? { onMask: true } : {}), ...(parts.length ? { parts } : {}),
});

const NO_MASKS: ReadonlyMap<string, MaskCompanion> = new Map();

/** A drag of the Move tool. */
interface Move {
  start: Point;
  /** How far, in whole pixels. */
  by: Point;
  /** What is moved, a layer or its mask, as it was; null for a group, none of which is touched before it is let go of. */
  from: HTMLCanvasElement | null;
  /** How far its own canvas shows it moved: in the stack's picture, not until it is let go of. */
  shown: Point;
}

/** What a brush stroke was begun with: with that and the same samples it is the same again. */
interface StrokeStart {
  brush: BrushDescriptor;
  color: string;
  eraser: boolean;
  options: StrokeOptions;
}

/** A smudge under way. Its layer or mask is as it was until it ends; `_workCopy` shows what comes of it. */
interface Smudging {
  surface: SmudgeSurface;
  /** What is selected, or null. */
  mask: Mask | null;
  /** As its press had them: others may be set while it is still being laid. */
  finger: boolean;
  allLayers: boolean;
}

/** The tools that paint, take off, pull along or bend where the pointer goes. */
const isStrokeTool = (tool: ToolType): boolean => tool === 'pencil' || tool === 'eraser' || tool === 'smudge' || tool === 'liquify';

/** So many ms of a frame may go into the dabs of a smudge, or into bending, as the picture is still to be drawn; and so many into the last of it as it is let go of. */
const DABS_MS = 10, LET_GO_MS = 30;
/** How often one that goes on after that is shown: to draw it may take as long as a frame's dabs. */
const GROWS_MS = 100;

/** The most pixels of one turn of the wheel that count for the zoom, which makes a notch a fifth larger or smaller; and those of a line, where a browser counts in these. */
const WHEEL_NOTCH = 20, WHEEL_LINE = 16;

/** The colours a stroke has painted, if it has. */
const coloursOf = ({ brush, color, eraser, options }: StrokeStart): string[] =>
  (eraser || brush.blendMode === 'clear' ? [] : [color, ...(brush.color.fgBg > 0 && options.secondaryColor ? [options.secondaryColor] : [])]);

/** How bright a colour picked is, as the grey that a mask takes it for. */
function greyOf(r: number, g: number, b: number): string {
  const [grey] = greyCoverage({ data: new Uint8ClampedArray([r, g, b, 255]) } as ImageData);
  return hexOf(grey, grey, grey);
}

/** A layer's name as the chip has room for it. */
const inShort = (name: string) => (name.length > 24 ? `${name.slice(0, 23).trimEnd()}\u2026` : name);

/** The modifier keys held at an event; Cmd counts as Ctrl. */
const modifiersOf = (e: PointerEvent | KeyboardEvent): TransformModifiers => ({ shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey });

const NO_PIXELS_TO_MOVE = 'Choose one layer to move its pixels';
const NO_PIXELS_TO_PAINT = 'Choose a layer to paint on';
/** The name of a layer that something pasted comes on. */
const PASTED = 'Pasted Image';
/** So many characters of text that is typed ahead are shown. */
const TYPED_SHOWN = 20;
const EMPTY_AREA = 'The selected area of this layer is empty';
/** How much of a stamp shows at the pointer. */
const STAMP_CURSOR_ALPHA = 0.55;
const ONLY_SELECTED = 'Only the selected area can be painted';
const HIDDEN_ALREADY = 'The mask hides all of this already';
const NOTHING_ON_MASK = 'There is nothing on this mask to move';
const NOTHING_TO_TRANSFORM = 'There is nothing here to transform';
const NOTHING_TO_BEND = 'There is nothing here to bend';
const NOTHING_TO_SMUDGE = 'There is nothing here to smudge';
const NO_MEMORY = "There isn't enough memory for this";

/** What the chip says for as long as it is so: text or a stamp stands where nothing is selected, or text was put away (`_textAway`). */
const UNPLACED = {
  text: 'This text is outside the selection',
  stamp: 'This stamp is outside the selection',
  away: "Your text isn't in the drawing yet",
};

/** How far from the edges of the view the chip stands, in CSS pixels. */
const CHIP_MARGIN = 12;
/** The largest part of a document that is shown in its own pixels when a layer is compared: as many as take a tenth of a second or two. */
const FULL_LOOK_PIXELS = 1 << 22;
/** How large a picture a histogram is counted from. */
const HISTOGRAM_SIDE = 256;

/** The lowest zoom while the guides' points are edited, which can lie many pages off. */
const POINTS_MIN_ZOOM = 0.02;

/** How much shows of the part of a shape, text or stamp that the selection will cut off. */
const CUT_OFF_ALPHA = 0.25;

/** For how long the chip offers a snapped stroke as it was drawn the first time, when it says what that was, in ms. */
const FIRST_TOLD_MS = 10_000;
/** And for how long open work that was called off can be brought back. */
const BRING_BACK_MS = 15_000;

/** What is said while a stroke is laid that takes long, and how much work it counts as then: more than any there is no sign for. */
const DRAWING = 'Drawing\u2026', BENDING = 'Bending\u2026', LAYING = 'Drawing the gradient\u2026', LONG = Number.MAX_SAFE_INTEGER;

/** A shape that is dragged, as it is drawn: from where it began to `end`, or, on a plane of the guides, between four corners. */
interface DrawnShape {
  tool: ShapeType;
  end: Point;
  quad: Quad | null;
}

/** Where the dabs of a stroke have been laid, for each of those who redo only that. */
type Stamps = Record<'display' | 'merged' | 'picture', PixelRect[]>;
type StrokePreview = NonNullable<ReturnType<StampStrokeEngine['getStrokePreview']>>;
const noStamps = (): Stamps => ({ display: [], merged: [], picture: [] });
/** So many boxes are kept for one who doesn't ask; more become one. */
const MAX_STAMPED = 64;

const NOWHERE: PixelRect = { x: 0, y: 0, w: 0, h: 0 };

/** One box round all of a region. */
const around = (region: PixelRect | PixelRect[]): PixelRect => (Array.isArray(region) ? region.reduce(unionRect) : region);

/** `rect` rounded out to whole pixels. */
function roundOut({ x, y, w, h }: PixelRect): PixelRect {
  const left = Math.floor(x), top = Math.floor(y);
  return { x: left, y: top, w: Math.ceil(x + w) - left, h: Math.ceil(y + h) - top };
}

/** The box around `rect` as a transform has it lie. */
function boxUnder({ a, b, c, d, e, f }: Pick<DOMMatrix, 'a' | 'b' | 'c' | 'd' | 'e' | 'f'>, { x, y, w, h }: PixelRect): PixelRect {
  return {
    x: x * a + y * c + e + Math.min(0, w * a) + Math.min(0, h * c),
    y: x * b + y * d + f + Math.min(0, w * b) + Math.min(0, h * d),
    w: w * Math.abs(a) + h * Math.abs(c),
    h: w * Math.abs(b) + h * Math.abs(d),
  };
}

/** How many of its bitmap's pixels a view canvas under the view's transform has to a document pixel. */
function scaleOf(ctx: CanvasRenderingContext2D): number {
  const { a, b } = ctx.getTransform();
  return Math.hypot(a, b);
}

/** Runs `task` when the browser has nothing better to do. (Safari has no such call.) */
const whenIdle = (task: () => void) => {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(task, { timeout: 500 });
  else setTimeout(task, 50);
};

/** Whether a press is the second of a double click that began with one that ended so. */
const repeats = (ended: { time: number; x: number; y: number } | null, e: PointerEvent): boolean =>
  ended !== null && e.timeStamp - ended.time < 400 && Math.hypot(e.clientX - ended.x, e.clientY - ended.y) < 6;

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

/** Where the canvas is on the screen, and its size in the view. */
interface CanvasPlace {
  rect: DOMRect;
  w: number;
  h: number;
}

/** A press that has to wait for a selection still being worked out, with all that came of it so far, to be played back then. */
interface HeldPress {
  pointerId: number;
  /** Each with where the canvas was on the screen, which another tool's bar may have moved since. */
  events: { type: 'down' | 'move' | 'up'; event: PointerEvent; view: View; place: CanvasPlace }[];
  /** The tool, colours and settings it was made with. */
  context: DrawingContextValue;
  /** The document as a whole hasn't been changed since as long as this is its epoch. */
  epoch: number;
  /** It turned into a pinch, or was called off. */
  dropped: boolean;
  /** What has been typed since for the text box it will open, once that is complete. */
  typed?: Typed;
}

/** The text of a text box, and what is selected in it. */
interface Typed {
  text: string;
  caret: [number, number];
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

    /* The guides' lines, at the display's resolution. */
    #guides {
      position: absolute;
      top: 0;
      left: 0;
      transform-origin: 0 0;
      pointer-events: none;
    }

    /* A shape under way is on the canvas above theirs, but lies below them as it will on its layer. */
    :host(.shaping) #guides {
      z-index: 1;
    }

    /* A bitmap pixel for each CSS pixel, so that the dashes are that wide on any screen. */
    #ants {
      position: absolute;
      top: 0;
      left: 0;
      transform-origin: 0 0;
      image-rendering: pixelated;
      pointer-events: none;
    }

    /* Of a colour that is picked while something else is under way, which stays as it is. */
    #loupe {
      position: absolute;
      top: 0;
      left: 0;
      z-index: 2;
      pointer-events: none;
    }

    .selection-chip {
      position: absolute;
      left: 12px;
      bottom: 12px;
      z-index: 1;
      display: flex;
      align-items: center;
      gap: 0.5rem;
      box-sizing: border-box;
      min-height: 30px;
      max-width: calc(100% - 24px - var(--covered, 0px));
      padding-left: 0.625rem;
      border: 1px solid #555;
      border-radius: 0.5rem;
      background: rgba(30, 30, 30, 0.92);
      color: #ddd;
      font-size: 0.8125rem;
      text-wrap: balance;
      user-select: none;
      -webkit-user-select: none;
    }

    .selection-chip > :last-child:not(.buttons) {
      padding-right: 0.625rem;
    }

    /* What it says breaks before a button's label does. */
    .selection-chip .buttons {
      display: flex;
      flex: none;
      align-self: stretch;
      max-width: calc(100% - 4.5rem);
    }

    /* What is typed for a box that opens after it. */
    .selection-chip .typed {
      color: #fff;
      overflow-wrap: anywhere;
    }

    .selection-chip .swatch {
      flex: none;
      width: 1.125rem;
      height: 1.125rem;
      border-radius: 0.1875rem;
      box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.3);
      forced-color-adjust: none;
    }

    .selection-chip .mark {
      flex: none;
      width: 9px;
      height: 9px;
      border: 1px dashed #ddd;
    }

    /* Of a mask: one half shows, the other is hidden. */
    .selection-chip .mark.mask {
      border-style: solid;
      background: linear-gradient(90deg, #fff 50%, #000 50%);
    }

    .selection-chip button {
      display: inline-flex;
      align-items: center;
      align-self: stretch;
      gap: 0.375rem;
      padding: 0 0.625rem;
      border: none;
      border-left: 1px solid #555;
      background: none;
      color: #8fb8ff;
      font: inherit;
      cursor: pointer;
      touch-action: manipulation;
    }

    .selection-chip button:hover {
      color: #fff;
    }

    .selection-chip button:disabled {
      color: #777;
      cursor: default;
    }

    /* On a phone the hand and the toolbar are at the bottom. */
    .selection-chip.top {
      left: calc(50% - var(--covered, 0px) / 2);
      bottom: auto;
      top: 12px;
      min-height: 40px;
      transform: translateX(-50%);
      width: max-content;
    }

    /* What it says and more than one button don't fit side by side there. */
    .selection-chip.top.long {
      display: grid;
      grid-template-columns: auto 1fr;
      row-gap: 0;
      padding-left: 0;
    }

    .selection-chip.top.long .mark {
      margin-left: 0.75rem;
    }

    .selection-chip.top.long .text {
      padding: 0.5rem 0.75rem 0.5rem 0;
    }

    .selection-chip.top.long .buttons {
      grid-column: 1 / -1;
      max-width: none;
      min-height: 40px;
      border-top: 1px solid #555;
    }

    .selection-chip.top.long button {
      flex: auto;
      justify-content: center;
      white-space: nowrap;
    }

    .selection-chip.top.long button:first-child {
      border-left: none;
    }

    :host(.pressed) .selection-chip {
      opacity: 0.35;
      pointer-events: none;
    }

    /* This is said to whoever holds it. */
    :host(.pressed) .selection-chip.held {
      opacity: 1;
    }

    .selection-chip > .text:first-child {
      padding-left: 0.125rem;
    }

    .selection-chip.top.long > .text:first-child {
      grid-column: 1 / -1;
      padding-left: 0.75rem;
    }

    /* On a phone the chip and the notices are at the top. */
    view-badge {
      position: absolute;
      left: 12px;
      top: 12px;
      z-index: 1;
    }

    view-badge.bottom {
      top: auto;
      bottom: calc(12px + var(--covered-below, 0px));
    }

    /* (It says the angle meanwhile, so it doesn't fade.) */
    :host(.pressed) view-badge {
      pointer-events: none;
    }

    .visually-hidden {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }

    /* Crop has no keyboard on touch devices, so the commit/cancel actions
       live on the canvas instead of behind Enter/Escape. */
    .crop-actions {
      position: absolute;
      left: calc(50% - var(--covered, 0px) / 2);
      bottom: calc(16px + var(--covered-below, 0px));
      transform: translateX(-50%);
      display: flex;
      gap: 0.5rem;
      padding: 0.375rem;
      border-radius: 0.625rem;
      background: rgba(30, 30, 30, 0.92);
      border: 1px solid #555;
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.45);
    }

    /* What is under it may be what somebody bends. */
    :host(.pressed) .crop-actions.open {
      opacity: 0.35;
      pointer-events: none;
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

    /* An end of a gradient, for whom comes to it by key. */
    .crop-actions button.end:not(:focus) {
      position: absolute;
      width: 1px;
      height: 1px;
      min-height: 0;
      padding: 0;
      border: 0;
      overflow: hidden;
      clip-path: inset(50%);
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

  /** How far the editor of an adjustment reaches over the view from its right edge, in CSS pixels. What the canvas shows besides the drawing keeps clear of it. */
  @property({ attribute: false }) covered = 0;
  /** How far down that reaches, just now. */
  @property({ attribute: false }) coveredTo: () => number = () => 0;
  /** How far that reaches over the view from below, where it is a sheet. */
  @property({ attribute: false }) coveredBelow = 0;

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

  // --- The view ---
  /** How the drawing is looked at. A value: another view is another object. */
  private _view = uprightView(1, 0, 0);
  private get _zoom() { return this._view.zoom; }
  private set _zoom(zoom: number) { this._view = { ...this._view, zoom }; }
  private get _panX() { return this._view.panX; }
  private set _panX(panX: number) { this._view = { ...this._view, panX }; }
  private get _panY() { return this._view.panY; }
  private set _panY(panY: number) { this._view = { ...this._view, panY }; }
  /** The view that was last put on whole pixels, and what that took off its pan. */
  private _rest: WholeView = { view: this._view, dx: 0, dy: 0 };

  // --- Pan state ---
  private _panning = false;
  private _panStartX = 0;
  private _panStartY = 0;
  private _panStartOffsetX = 0;
  private _panStartOffsetY = 0;
  private _panPointerId = -1;

  // --- Turning the view by a gesture ---
  /** The drag about the middle of the view that turns it. */
  private _dragTurn: { drag: DragTurn; pointerId: number } | null = null;
  /** What two fingers have turned; null where they don't. */
  private _fingerTurn: FingerTurn | null = null;
  /** The gesture under way has turned the view, which goes on whole pixels again at its end. */
  private _turnsView = false;
  /** Space is down, so that a press pans, or with Shift turns the view, whatever the tool. */
  private _spaceHeld = false;

  // --- Move tool state ---
  private _move: Move | null = null;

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
  /** The box with its handles, and what floats in it, if that is anything (`_float`). */
  private _transformManager: TransformManager | null = null;
  /** A group, or an empty layer's mask, that goes by that box without having been lifted. */
  private _together: Together | null = null;
  /** The masks linked to the layer whose pixels float and to its filters, by whose they are. */
  private _masksAlong = NO_MASKS;
  /** Inserted content is not present on the layer until commit; lifted content is. */
  private _transformContentMode: 'lifted' | 'inserted' = 'lifted';
  /**
   * What becomes of the selection, which stays as it was while there is a
   * float, when that is committed: it goes along (lifted and duplicated
   * pixels), ends (pasted ones), or stays (a stamp, or nothing is selected).
   */
  private _floatSelection: 'follow' | 'end' | 'stay' = 'stay';
  /** The press still down lifted the float; if it turns into a pinch, the float goes with it. */
  private _liftedByPress = false;
  private _clipboard: ImageData | null = null;
  private _clipboardOrigin: Point | null = null;
  /** Our latest write to the system clipboard: whether it got there, once settled. */
  private _systemClipboardWrite: Promise<boolean> | null = null;

  private _engine = new StampStrokeEngine();
  /** The transforms the stroke or shape under way is laid under, as symmetry was when it began. */
  private _strokeSymmetry: SymmetryTransform[] = [];
  /** Gives what follows a stroke's way for the drawing's recording, or null; none without a recorder. */
  newTrace: (() => StrokeTrace | null) | null = null;
  /** Has a sign painted before what takes long; without it that is done at once. */
  longWork: LongWork | null = null;
  /** That of the stroke under way, and the way it took, until its step is recorded. */
  private _trace: StrokeTrace | null = null;
  private _strokePath: StrokePath | null = null;
  /** What the stroke or shape under way is limited by, as it was selected when it began. */
  private _strokeLimit: MaskLimit | null = null;
  /** How the brush stroke under way was begun. */
  private _stroke: StrokeStart | null = null;
  /** That it snaps to a figure if it is held at its end; null where it doesn't. */
  private _hold: HoldToSnap | null = null;
  /** What the chip says of the figure that is held. */
  private _heldText: string | null = null;
  /** Whether a figure or a shape under way is to be regular. */
  private _regular = new Regularity(() => {
    if (!this._drawing) return;
    this._hold?.update();
    this._followDrag();
    const { activeTool } = this.ctx.state;
    if (this._shapeTo && isShapeTool(activeTool)) this._renderShapePreview(activeTool, this._shapeTo);
  });
  /** That the brush stroke, or the shape, under way follows the guides, as they were when it began; null where it doesn't. */
  private _guided: GuidedStroke | null = null;
  private _guidedFigure: GuidedFigure | null = null;
  /** What the chip says of the plane that the shape lies on. */
  private _planeName = new PlaneName(() => this.requestUpdate(), (text, before) => this._sayStatus(text, before));
  /** Where the pointer has got to with a shape being drawn, and what is drawn of it. */
  private _shapeTo: Point | null = null;
  private _shapeDrawn: DrawnShape | null = null;
  private _symmetryOverlay = new SymmetryOverlay({
    settings: () => this._ctx.value?.state?.symmetry,
    view: () => this._pageInView,
    available: () => this._linesAvailable,
    movable: () => !this.ctx.state.childMode && !this._guidePoints.editing,
    setCentre: (centre) => this.ctx.setSymmetry?.({ centre }),
    changed: () => { this._renderPreview(); this.requestUpdate(); },
  });
  private _guideOverlay = new GuideOverlay({
    canvas: () => this.renderRoot?.querySelector<HTMLCanvasElement>('#guides') ?? null,
    guide: () => (this.isConnected && this._showsGuides ? this._guidePoints.dragged ?? this._guide : null),
    view: () => this._pageInView,
    density: () => this._density,
    available: () => this._linesAvailable,
    beyond: () => this._guidePoints.editing,
  });
  private _guidePoints = new GuidePoints({
    settings: () => this.ctx.state.guides,
    view: () => this._pageInView,
    right: () => this._vw - this.covered,
    taken: () => [this._placeActions()].filter(box => box !== null),
    set: change => this.ctx.setGuides(change),
    changed: () => { this._renderPreview(); this._guideOverlay.update(); this.requestUpdate(); },
    ended: () => this._guidePointsEnded(),
  });
  /** The view as it was before the points were edited, which it is again after that, and the tool then in use. */
  private _beforeGuidePoints: { view: View; width: number; height: number; tool: ToolType } | null = null;
  /** The view the guides and the selection's handles on the preview canvas were drawn for (_overlayKey); '' when none are. */
  private _guidesKey = '';
  private _selectionTool = new SelectionController({
    tool: () => this.ctx.state.activeTool,
    options: () => this.ctx.state.selectOptions,
    mode: () => this.ctx.state.selectMode,
    selection: () => this._shownSelection,
    view: () => ({
      ...this._view, width: this._vw, height: this._vh,
      docWidth: this._docWidth, docHeight: this._docHeight,
    }),
    layer: () => {
      const layer = this._activeLayer();
      return layer ? { id: layer.id, hidden: whatHidesLayer(this.ctx.state.layers, layer.id) } : null;
    },
    pixels: layerId => this._selectionPixels(layerId),
    edited: () => `${this.ctx.state.activeLayerId} ${this.ctx.state.editMask}`,
    editable: () => !this._transformManager && this.ctx.imageEditable !== false,
    select: mask => this.setSelection(mask),
    lift: (kind, from, modifiers) => {
      if (!this._liftSelection()) return false;
      this._liftedByPress = true;
      this._transformManager!.grab(kind, from, modifiers);
      return true;
    },
    changed: () => { this._renderPreview(); this.requestUpdate(); },
    workChanged: () => this._notifyHistory(false),
  });
  private _ants = new SelectionAnts({
    canvas: () => this.renderRoot?.querySelector<HTMLCanvasElement>('#ants') ?? null,
    mask: () => !this.isConnected || this._floatHidesSelection ? null : this._selectionTool.outlined,
    view: () => {
      const { x, y } = toView(this._view, this._selectionTool.outlineOffset);
      return { ...this._view, panX: x, panY: y, width: this._vw, height: this._vh };
    },
    marching: () => !this._drawing && !this._move && this._ctx.value?.imageEditable !== false,
    shaded: () => this._shadesSelection,
  });
  private _pick = new ColourPick({
    view: () => this._pageInView,
    colourAt: p => this._sampleColor(p.x, p.y),
    show: loupe => this._showLoupe(loupe),
    centreOn: p => this.centreOn(p),
    taken: (of, colour) => {
      const name = this._pickFor(of);
      if (of === 'stop') {
        const { gradient: { stops }, gradientStop } = this.ctx.state;
        this.ctx.setGradient({ stops: changedStop(stops, gradientStop, { colour }) });
      } else if (of === 'fill') this.ctx.setFillColor(colour);
      else if (of === 'stroke') this.ctx.setStrokeColor(colour);
      this._selectionTool.say(`${name[0].toUpperCase()}${name.slice(1)}: ${colour}`, { swatch: colour });
      // The keyboard goes back to where it was.
      if (!this.focusText()) focusEditor(this);
    },
    tell: text => this.announce(text),
    changed: () => {
      if (!this.mainCanvas || !this._ctx.value) return;
      const text = this._pickText;
      this.announce(text ? `${text}. Or go there with the arrow keys and press Enter` : '');
      if (!this.isGestureActive()) this._showCursor();
      this._renderPreview();
      this.requestUpdate();
    },
  });
  private _shadesSelection = false;
  private _heldPointers = new HeldPointers();
  /** The picture where the layers make more than one laid on the other (`_flat`). */
  private _stackView = new StackView({
    layers: () => this._ctx.value?.state.layers ?? [],
    size: () => ({ width: this._docWidth, height: this._docHeight }),
    revision: id => this.getLayerRevision(id),
    editsSince: (id, revision) => this.getEditsSince(id, revision),
    live: exact => this._liveContent(exact),
    // (A slider can also be held by a key.)
    held: () => this.isHeld || (this._openStep !== null && !this._openWork),
    stroking: () => this._apart !== null || (this._drawing && this._engine.getStrokePreview() !== null),
    changed: () => this.scheduleComposite(false),
    onWhole: () => { this.dispatchEvent(new Event('picture-whole')); },
  });
  /** The group for which the picture is kept, though its layers may be flat now, until another layer is active. */
  private _pictureFor: string | null = null;
  /** A shape, text or float as it will be laid, for that picture: made once for what `key` and `scale` say. */
  private _livePainted: { key: string; scale: number; painted: Painted | null; canvas?: AnyCanvas } | null = null;
  /** The `key` of what was live in that picture last. */
  private _liveShown = '';
  /** The layer, or the mask, that is worked on, of the document's size, with what is under way in it: erasing, say, which can't be drawn after it, or smudging. */
  private _workCopy: HTMLCanvasElement | null = null;
  /** The open work whose layer or mask that shows, from one press to the next, or for a gradient what was there before it. */
  private _workHolds: OpenWork | null = null;
  /** Viewport-size scratch for compositing the active layer with its float merged in. */
  private _transformViewCanvas: HTMLCanvasElement | null = null;
  private _strokeTintCanvas: HTMLCanvasElement | null = null;
  /** Scratch like the view's canvases, on which a shape, text or stamp is limited before it is shown; there only while one is under way. */
  private _limitedViewCanvas: HTMLCanvasElement | null = null;
  private _samplingDirty = true;
  /** Coalesces gesture-driven composites into at most one per animation frame. */
  private _compositeScheduler = createThrottledScheduler(() => {
    let isLeft = false;
    if (this._apart && !this.laysOn) {
      const goesOn = this._passTime(performance.now());
      isLeft = this._layDabs(DABS_MS) || (goesOn && this._apart !== null);
    }
    this._composite(this._compositeContentPending);
    if (isLeft) this.scheduleComposite(false);
  });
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
  /** What that was when it was last dropped. */
  private _canvasRectBefore: DOMRect | null = null;
  /** Set when a new stroke starts so the stroke tint scratch canvas is fully cleared once. */
  private _strokeTintNeedsClear = true;
  /** That needs all of the layer copied anew before this stroke's first frame. */
  private _workIsStale = true;
  private _samplingBuffer: HTMLCanvasElement | null = null;
  /** The few pixels round the pointer, where the picture is the stack's. */
  private _loupe: HTMLCanvasElement | null = null;
  private _altSampling = false;

  private _lastPointerScreenX = 0;
  private _lastPointerScreenY = 0;
  private _pointerOnCanvas = false;
  /** The ring of the brush, or the stamp under the pointer, may be on the preview canvas. */
  private _cursorDrawn = false;

  /** When and where ✓/✗ last ended a float, to ignore the second press of a double-click. */
  private _floatButtonEnd: { time: number; x: number; y: number } | null = null;
  /** Likewise of the press that picked a colour. */
  private _pickEnd: { time: number; x: number; y: number } | null = null;
  /**
   * A touch on a tool that acts on a tap (stamp, fill, eyedropper, a new text
   * box), held until the finger lifts: a second finger first makes it a
   * pinch, which must leave nothing behind.
   */
  private _pendingTap: { pointerId: number; down: PointerEvent } | null = null;
  /**
   * A press of which it isn't known yet what it is, with its moves so far. One
   * that turns into a drag starts from it. One let go of before does nothing
   * if it closed a popover, and what a tap does with `taps`: in Child Mode a
   * finger may be a pinch's first, which mustn't choose or add a layer.
   */
  private _undecidedPress: { down: PointerEvent; moves: PointerEvent[]; taps: boolean } | null = null;
  /** That is being acted on now. */
  private _pressDecided = false;
  /** The layer that Child Mode added for the press under way, which goes again if that turns out to start a pinch after all. */
  private _addedByPress: string | null = null;
  /** The held tap is being carried out now, after its finger lifted. */
  private _replayingTap = false;
  /** The press still down that waits for what is being selected; those let go of wait too, in line with the commands (`whenSettled`). */
  private _heldPress: HeldPress | null = null;
  /** A press that waited is being played back now, */
  private _playingBack = false;
  /** Where the canvas was as the event that is played back was made. */
  private _placeThen: CanvasPlace | null = null;
  /** with this for the text box it opens. */
  private _playedText: Typed | null = null;
  /** The press that waits whose text box what is typed now is for: the text field takes it already. */
  private _typingFor: HeldPress | null = null;
  /** Shift, Ctrl (or Cmd) and Alt as last seen held: the select tool's cursor goes by them. */
  private _modifiers: TransformModifiers = { shift: false, ctrl: false, alt: false };

  /** True when the current float was created via paste/drop — Escape discards + deletes layer */
  private _floatIsExternalImage = false;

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
    const was = this._cropRectValue;
    this._cropRectValue = rect;
    // Heard by drawing-app: what lies over the canvas would cover its handles.
    if (!was !== !rect) this.dispatchEvent(new CustomEvent('crop-set', { detail: rect !== null }));
    this._updateCropActions();
  }

  /** Show the crop actions only for a usable rect that is not mid-drag. */
  private _updateCropActions() {
    const rect = this._cropRectValue, visible = this._cropActionsVisible;
    this._cropActionsVisible =
      rect !== null &&
      !this._cropDragging &&
      this._cropHandle === null &&
      Math.abs(rect.w) >= 1 &&
      Math.abs(rect.h) >= 1;
    if (this._cropActionsVisible && !visible) this._closeSheet();
  }

  /** What waits to be applied or called off isn't left behind the sheet with an adjustment, on an upright phone (beside its box there is room). */
  private _closeSheet() {
    const ctx = this._ctx.value;
    if (ctx?.isMobile && ctx.adjusting && !this.covered) ctx.editAdjustment(null);
  }

  // --- Text tool state ---
  private _textEditing = false;
  private _textPosition: Point = { x: 0, y: 0 };
  private _textSelecting = false;
  private _textSelectAnchor = 0;
  private _textAreaEl: HTMLTextAreaElement | null = null;
  private _textCursorVisible = false;
  private _textCursorInterval = 0;
  /** Typed text of which nothing could land, all of it outside the selection, while another tool is in use: Text brings it back as it was. */
  private _textAway: Typed & { position: Point } | null = null;
  /** The text (`_textKey`) a commit found nothing of in the selection, though a box round a line of it reaches in. */
  private _textMissed = '';
  /** What the chip says lies where nothing is selected, or waits for the text tool; see `UNPLACED`. */
  private _unplaced: keyof typeof UNPLACED | null = null;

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
  private _fill: { plan: ReturnType<typeof planSymmetricFill>; target: Target; colour: string } | null = null;
  private _fillTimer?: ReturnType<typeof setTimeout>;
  /** Whether paint is still being worked out that isn't on its layer yet, and is no pointer's any more: a fill, or a stroke that was let go of. */
  get paintPending() { return this._fill !== null || this.laysOn; }

  /**
   * Where Child Mode's bucket looks for its area, if not on the layer it
   * paints on: in the picture, where that layer has little at the tap, so that
   * an outline on any layer holds it.
   */
  private _pictureAround(layer: PixelLayer, x: number, y: number): PixelSource | undefined {
    const { layers } = this.ctx.state;
    if (!layers.some(other => other !== layer && isPixelLayer(other) && isShown(layers, other.id))) return undefined;
    const [, , , alpha] = layer.canvas.getContext('2d')!.getImageData(x, y, 1, 1).data;
    return alpha >= 128 ? undefined : flattenedPixels(layers, this._docWidth, this._docHeight);
  }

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
          if (step.value.length) {
            this._layPatches(job.target, step.value);
            this.composite();
            this._hasPainted(job.target, job.colour);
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
      if (!(error instanceof RangeError)) throw error;
      this._noMemory(error);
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

  /** Whether that is of a group with all in it, or of masks alone: nothing floats then. */
  public get transformsGroup(): boolean { return this._together !== null; }

  /** Has a transform of that kind done, or, without the memory for it, called off, as anything else that goes on to other work: `committedLayers` leaves it out. A float stays. */
  public finishGroupTransform() {
    if (this._together) this._endTransform();
  }

  /**
   * While text is being edited, puts the keyboard back in it (a click on a
   * font control took it away), or typed ahead. Returns whether it is.
   */
  focusText(): boolean {
    if ((!this._textEditing && !this._typingFor) || !this._textAreaEl) return false;
    this._textAreaEl.focus({ preventScroll: true });
    return true;
  }

  /** Whether a text box is open for typing. */
  isTextEditing(): boolean {
    return this._textEditing;
  }

  /** Whether what is typed is for a text box that is still to open. */
  get isTypingAhead(): boolean { return this._typingFor !== null; }

  /** The end of what was typed for it, which the chip shows, as there is no box to see it in yet. */
  private get _typedAhead(): string {
    const typed = this._typingFor ? [...this._textAreaEl!.value.replace(/\s+/g, ' ')] : [];
    return typed.length > TYPED_SHOWN ? `\u2026${typed.slice(-TYPED_SHOWN).join('')}` : typed.join('');
  }

  /** Puts text still being typed onto its layer (before an export, say). */
  commitPendingText() {
    if (this._textEditing) this._commitText();
  }

  /** Escape while text is typed: finishes it, or, where nothing of it would land, ends the selection that keeps it out. */
  escapeText() {
    if (this._textEditing && !this._commitText()) this.deselect();
  }

  /** True while the text tool holds typed text that is not on a layer yet. */
  hasPendingText(): boolean {
    return this._textEditing && !isBlankText(this._textAreaEl?.value ?? '');
  }

  /** Whether there is typed text that is not on a layer yet, being edited or put away for lying outside the selection. */
  hasUnplacedText(): boolean {
    return this._textAway !== null || this.hasPendingText();
  }

  /** Typed text that is not on a layer yet, for `restoreText`; null if there is none. */
  public unplacedText(): DrawingCanvas['_textAway'] {
    if (!this.hasPendingText()) return this._textAway;
    return { ...this._typed(), position: this._textPosition };
  }

  /** Has such text wait for its place again, open if the text tool is in use, in the document it was typed on. */
  public restoreText(text: NonNullable<DrawingCanvas['_textAway']>) {
    this._textAway = text;
    this._syncText(false);
    if (this._textAway) this._dispatchPendingTextChange();
  }

  /** Drops typed text that is not on a layer yet. */
  public discardText() {
    const away = this._textAway !== null;
    this._textAway = null;
    if (this._textEditing) this._endTextEditing();
    else if (away) this._dispatchPendingTextChange();
  }

  private _dispatchPendingTextChange() {
    this._updateUnplaced();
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

  /**
   * Ctrl/Cmd+T: lifts the selected pixels, or without a selection, or with
   * everything selected, what the layer has on it.
   */
  enterTransformMode(): void {
    this.finishPendingFill();
    if (this._transformManager) return;
    // The float would hide the crop rectangle, which would stay armed.
    if (this._cropRect) this.cancelCrop();
    const selection = this._shownSelection;
    if (selection && !selection.everything) {
      this._liftSelection();
      return;
    }
    if (!this._takePlace(false)) return;
    const after = selection ? 'end' : 'stay', group = this._groupToTake();
    if (group) {
      this._transformTogether(group, after);
      return;
    }
    const target = this._targetToChange();
    if (target) this._orPutBack(() => this._liftAll(target, after));
  }

  /** Has all there is on a layer float, or on its mask, or, where there is nothing on it, what goes along with it transformed. */
  private _liftAll(target: Target, after: 'end' | 'stay') {
    const { ctx, mask, layer } = target;
    const { width, height } = ctx.canvas;
    let image: ImageData, rect: PixelRect;
    if (mask) {
      // What differs from its outside is what there is on it, and leaves that behind.
      const content = maskContent(mask);
      if (!content) {
        this._selectionTool.say(NOTHING_ON_MASK);
        return;
      }
      ({ image, rect } = content);
      if (!this._captureBeforeLift()) return;
      this._emptyMask(target, rect);
      this._takeDrawn(target, [rect]);
    } else {
      const bounds = detectContentBounds(ctx.getImageData(0, 0, width, height));
      if (!bounds) {
        this._transformTogether(layer, after);
        return;
      }
      rect = bounds;
      if (!this._captureBeforeLift()) return;
      image = ctx.getImageData(rect.x, rect.y, rect.w, rect.h);
      ctx.clearRect(0, 0, width, height);
    }
    this._startFloat(image, rect, 'lifted', after, this._takeMasksAlong(target));
  }

  /** Keeps the layer as it is before something floats over it; false, after saying so, where there is no memory for that. */
  private _captureBeforeLift(): boolean {
    try {
      this._captureBeforeDraw();
      return true;
    } catch (err) {
      if (!(err instanceof RangeError)) throw err;
      this._noMemory(err);
      return false;
    }
  }

  /** For `_startFloat`: has the masks that go with a layer as a whole go along, where it isn't its mask that floats. */
  private _takeMasksAlong({ layer, mask }: Target) {
    return (float: TransformManager) => {
      if (!mask) this._masksAlong = maskCompanions(goingWith(this.ctx.state.layers, layer.id).masks, float);
    };
  }

  /** The active group, if it is that which moving and transforming mean, and not its mask. */
  private _groupToTake(): GroupLayer | null {
    const { layers, activeLayerId } = this.ctx.state, layer = layers.find(({ id }) => id === activeLayerId);
    return layer?.kind === 'group' && !this._edited(true) ? layer : null;
  }

  /** What a layer's canvas holds just now, for `contentBox`. */
  private _holds = ({ id }: PixelLayer) => `${id}|${this.getLayerRevision(id)}`;

  /**
   * Transforms a group with everything in it, hidden layers too, or the mask
   * linked to a layer that has nothing on it: in the box of all the pixels,
   * else of all there is on the masks. Nothing is lifted for it.
   */
  private _transformTogether(item: Layer, selection: 'end' | 'stay') {
    if (this._refusesHidden(item)) return;
    const going = goingWith(this.ctx.state.layers, item.id), boxes = new Map<string, PixelRect>();
    let box: PixelRect | null = null;
    try {
      for (const layer of going.layers) {
        const own = contentBox(layer.canvas, this._holds(layer));
        if (own) boxes.set(layer.id, own);
      }
      for (const own of boxes.size ? boxes.values() : going.masks.map(({ mask }) => maskBox(mask))) box = box && own ? unionRect(box, own) : box ?? own;
    } catch (err) {
      this._noMemory(err);
      return;
    }
    if (!box) {
      this._selectionTool.say(NOTHING_TO_TRANSFORM);
      return;
    }
    this._startFloat(null, box, 'lifted', selection, box => { this._together = new Together(item.id, item.kind === 'group', going, boxes, box); });
  }

  /** Says that something wasn't done as there is no memory for it. */
  private _noMemory(err: unknown) {
    console.error('Not enough memory:', err);
    this._selectionTool.say(NO_MEMORY);
  }

  /**
   * Makes `image` the float, its corner at `rect`'s: see
   * `_transformContentMode` and `_floatSelection` for the rest. `along` says
   * what goes with it. Where there is no memory for one there is none: what
   * was taken off the layer for it is put back, and it is said.
   */
  private _startFloat(
    image: ImageData | null, rect: TransformRect, mode: 'lifted' | 'inserted', selection: 'follow' | 'end' | 'stay',
    along?: (float: TransformManager) => void,
  ) {
    this._putTextAway();
    this._selectionTool.dropOffer();
    this._transformContentMode = mode;
    this._floatSelection = selection;
    this._floatCommitCache = null;
    try {
      this._transformManager = new TransformManager(
        image, rect, this.previewCanvas, this._view,
        { touch: this._selectionTool.touchHandles, handles: this._ctx.value?.state.activeTool !== 'move', underlay: this._drawFloatCutOff, covered: () => this.covered },
      );
      along?.(this._transformManager);
    } catch (err) {
      if (!(err instanceof RangeError)) throw err;
      const ctx = mode === 'lifted' && this._beforeDrawCanvas ? this._target()?.ctx : null;
      if (ctx) this._restoreBeforeDraw(ctx);
      if (this._floatIsExternalImage) this.cancelExternalFloat();
      else this._endFloat();
      this._beforeDrawCanvas = null;
      this._clearPreview();
      this._noMemory(err);
      return;
    }
    this._closeSheet();
    this.composite();
    this.requestUpdate();
    this._dispatchTransformChange();
    const target = image && mode === 'inserted' ? this._edited() : null;
    if (target) this._sayIfUnseen(target, { x: rect.x, y: rect.y, before: null, after: image! });
    // Undo can now cancel it. There is nothing to save yet for pixels only
    // lifted, which until they are moved are where they were.
    this._notifyHistory(mode === 'inserted');
  }

  /** What floats: pixels lifted off a layer or its mask, or inserted. Null, too, while only a box is there, for what goes `_together`. */
  private get _float(): TransformManager | null {
    return this._together ? null : this._transformManager;
  }

  /** What cuts the float off: only a stamp is limited, as a brush is. Lifted and pasted pixels are what was selected. */
  private get _floatLimit(): MaskLimit | null {
    return this._transformContentMode === 'inserted' && this._floatSelection === 'stay' ? this._limit : null;
  }

  /** Puts the float on `canvas`, its layer or a copy of that, as committing it does. */
  private _layFloat(canvas: HTMLCanvasElement) {
    const tm = this._transformManager!, limit = this._floatLimit;
    if (limit) drawLimited(canvas.getContext('2d')!, tm.getBounds(), limit, this._drawWholeFloat);
    else tm.commit(canvas);
  }

  /** Draws the float as `TransformManager.commit` does, with nothing cut off but at the document's edges. */
  private _drawWholeFloat = (ctx: Ctx2D) => {
    this._transformManager!.renderTransformed(ctx as CanvasRenderingContext2D, { x: 0, y: 0, w: this._docWidth, h: this._docHeight });
  };

  /** Draws the float in the view, as far as it will land. */
  private _drawFloatInView(ctx: CanvasRenderingContext2D, tm: TransformManager) {
    const limit = this._floatLimit;
    if (limit) this._drawLimitedInView(ctx, tm.getBounds(), limit, view => tm.renderTransformed(view));
    else tm.renderTransformed(ctx);
  }

  /** Draws what the selection will cut off a stamp, faintly, under the box and handles on the preview canvas. */
  private _drawFloatCutOff = (ctx: CanvasRenderingContext2D, tm: TransformManager) => {
    const limit = this._floatLimit, edited = this._edited();
    if (!limit || !edited || !isShown(this.ctx.state.layers, edited.layer.id)) return;
    ctx.save();
    ctx.globalAlpha = CUT_OFF_ALPHA * (edited.mask ? 1 : edited.layer.opacity);
    this._ifRoom(() => tm.renderTransformed(ctx));
    ctx.restore();
    limit.erase(ctx);
  };

  /** What is selected of what `ctx` has on it, cropped to the selection's bounds; null, after saying so, when there is nothing there. */
  private _takeSelected(ctx: CanvasRenderingContext2D, selection: Mask): ImageData | null {
    const image = takenPixels(ctx, selection);
    if (detectContentBounds(image)) return image;
    this._selectionTool.say(EMPTY_AREA);
    return null;
  }

  /** Whether `layer` can't be changed as it doesn't show, after saying why. */
  private _refusesHidden(layer: Layer): boolean {
    const why = whatHidesLayer(this.ctx.state.layers, layer.id);
    if (why) this._selectionTool.say(why);
    return why !== null;
  }

  /**
   * What is to be changed: by default for what moves or takes pixels, with
   * `paints` for what paints. Null, after saying so, where there is nothing
   * to do that to, or it doesn't show, or there is no memory for it.
   */
  private _targetToChange({ paints = false } = {}): Target | null {
    const edited = this._edited(!paints);
    if (!edited) this._selectionTool.say(paints ? NO_PIXELS_TO_PAINT : NO_PIXELS_TO_MOVE);
    return edited && !this._refusesHidden(edited.layer) ? this._target(!paints) : null;
  }

  /**
   * Takes the selected pixels off the layer, or its mask, as the float. Where
   * there are none, or on a hidden layer, it does nothing but say so, and
   * returns false.
   */
  private _liftSelection(): boolean {
    const selection = this._shownSelection, target = selection && this._targetToChange();
    if (!selection || !target) return false;
    const image = this._orPutBack(() => this._takeSelected(target.ctx, selection));
    if (!image || !this._captureBeforeLift()) return false;
    const isTaken = this._orPutBack(() => {
      removePixels(target.ctx, selection);
      this._takeDrawn(target, [selection.bounds!]);
      return true;
    });
    if (!isTaken) return false;
    // With everything selected it is the layer that is lifted, and not a part of it.
    this._startFloat(image, selection.bounds!, 'lifted', 'follow', selection.everything ? this._takeMasksAlong(target) : undefined);
    return this._transformManager !== null;
  }

  getTransformValues(): TransformValues | null {
    if (!this._transformManager) return null;
    const tm = this._transformManager;
    return {
      x: tm.x, y: tm.y, width: tm.width, height: tm.height,
      rotation: tm.rotation, skewX: tm.skewX, skewY: tm.skewY,
      flipH: tm.flipH, flipV: tm.flipV, boxOnly: this._float === null,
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

  /**
   * Puts the float on its layer, or does to a group what was done to its box,
   * and has the selection go with it. With `deselect` that ends in the same
   * step, as for a click beside the float. Where there is no memory for all of
   * it, nothing is done but to say so, and it goes on.
   */
  commitTransform({ deselect = false } = {}): void {
    this.longWork?.runWaiting();
    const tm = this._transformManager;
    if (!tm) return;
    let live: LiveContent | null, done: { entry: HistoryEntry | null; cached?: boolean; missed?: boolean } | null;
    try {
      live = this._liveContent(true);
      done = this._together ? this._commitTogether(this._together) : this._commitFloat(tm);
    } catch (err) {
      if (!(err instanceof RangeError)) throw err;
      this._noMemory(err);
      return;
    }
    if (!done) return;
    let { entry } = done;
    const placed = entry && this._transformContentMode === 'inserted' ? this._edited() : null;
    deselect &&= this._floatSelection !== 'stay' && this._selection !== null;
    if (deselect) {
      const selection = { before: this._selection, after: null };
      entry = entry && entry.type !== 'selection' ? { ...entry, selection } : { type: 'selection', selection };
    }

    // The history events below say so: a save may have stored just this.
    this._committingAsPreviewed = !!done.cached && !deselect;
    try {
      this._beforeDrawCanvas = null;
      this._endFloat();
      if (entry) this._pushHistoryEntry(entry);
      // (What was stored before is on its layer as it was drawn there, not as the picture has it.)
      if (live && entry && entry.type !== 'selection' && !done.cached) this._stackView.settleAll(live, true);
      this._clearPreview();
      this.composite();
      this._dispatchTransformChange();
      // A no-op or fully off-canvas insertion does not push history, but ending
      // the transform still changes whether Undo/Redo should be enabled.
      this._notifyHistory();
      if (done.missed) this._selectionTool.say(ONLY_SELECTED);
      else if (placed) this._sayIfUnseen(placed, true);
    } finally {
      this._committingAsPreviewed = false;
    }
  }

  /** Commits it because somebody said so, by ✓, Enter or a press beside it, rather than on the way to something else. */
  public acceptTransform(options?: { deselect: boolean }) {
    this._soon(TRANSFORMING, () => this.commitTransform(options), this.unfinishedPixels);
  }

  /** How many pixels are gone through as what is being transformed is put down, as `finishWork` does. */
  public get unfinishedPixels(): number {
    if (this._together) return this._together.pixels({ x: 0, y: 0, w: this._docWidth, h: this._docHeight });
    const region = this._float && !this._isFloatUnmoved() ? this._floatRegion() : null;
    return region ? region.w * region.h : 0;
  }

  /** How many pixels a selection command goes through, with those that it finishes on its way, by `LongWork`'s measure. */
  public pixelsFor(command: SelectionCommand): number {
    const selection = this._shownSelection, page = this._docWidth * this._docHeight;
    const area = (box: PixelRect | null | undefined) => (box ? box.w * box.h : 0), selected = area(selection?.bounds);
    switch (command) {
      // A browser lets something be copied only within the press itself, so none of these can wait for a sign.
      case 'copy':
      case 'cut':
      case 'duplicate':
        return 0;
      case 'delete':
        return this._transformManager ? area(this._float?.getSourceRect()) : selected;
      case 'fill':
        return this.unfinishedPixels + selected;
      case 'transform': {
        if (this._transformManager) return 0;
        if (selection && !selection.everything) return selected;
        const group = this._groupToTake();
        return group ? copied(goingWith(this.ctx.state.layers, group.id).layers.filter(layer => !knowsContentBox(layer.canvas, this._holds(layer))).length * page) : page;
      }
      default:
        return this.unfinishedPixels;
    }
  }

  /** `LongWork.soon`, where there is one. */
  private _soon(label: string, work: () => void, size: number): void | Promise<void> {
    if (this.longWork) return this.longWork.soon(label, work, size);
    work();
  }

  /** Commits the transform, or calls it off if there is no memory for that: what is done next wants it ended. */
  private _endTransform() {
    this.commitTransform();
    if (this._transformManager) this.cancelTransform();
  }

  /** What has been done to a group, or an empty layer's mask, is done to its layers; throws a RangeError, with none of them touched, if there is no memory for it. */
  private _commitTogether(together: Together): { entry: HistoryEntry | null } {
    const done = together.prepare(this.ctx.state.layers, this._holds);
    if (!done) return { entry: null };
    done.carryOut();
    const { entry } = done;
    return { entry: this._floatSelection === 'end' && this._selection ? { ...entry, selection: { before: this._selection, after: null } } : entry };
  }

  /** Lays the float on its layer, with the mask that goes along. */
  private _commitFloat(tm: TransformManager): { entry: HistoryEntry | null; cached: boolean; missed: boolean } | null {
    const target = this._target();
    if (!target) return null;
    const { ctx, layer } = target;
    // Before a pixel is laid, as there may be no memory for it.
    const along = committedMasks(this._masksAlong);
    // Worked out already (a save stored the float merged): the same entry,
    // so the stack matches what is stored.
    const cached = this._floatCommitCache && this._floatCommitCache.key === this._floatCommitKey() ? this._floatCommitCache : null;
    this._floatCommitCache = null;
    let entry: HistoryEntry | null;
    if (this._isFloatUnmoved()) {
      this._restoreBeforeDraw(ctx);
      entry = null;
    } else if (cached?.mask) {
      // That very mask, whose blocks may be stored.
      this._maskSurface!.sync(cached.mask.mask);
      layer.mask = cached.mask;
      entry = cached.entry;
    } else if (cached) {
      // Those very pixels too: another canvas needn't have smoothed them as
      // this one would, and Redo or a reload would bring others back.
      if (this._transformContentMode === 'lifted') this._restoreBeforeDraw(ctx);
      ({ entry } = cached);
      const laid = entry?.type === 'several' ? entry.steps.find(step => step.type === 'patch') : entry;
      if (laid?.type === 'patch') ctx.putImageData(laid.after, laid.x, laid.y);
    } else {
      const region = this._floatRegion();
      const before = region && this._readUnderFloat(ctx, region);
      try {
        this._layFloat(ctx.canvas);
        if (region) this._takeDrawn(target, [region]);
        entry = this._floatCommitEntry(target, region, before, region && ctx.getImageData(region.x, region.y, region.w, region.h));
      } catch (err) {
        this._takeFloatOff(target, region, before);
        throw err;
      }
      this._keepMask(target);
    }
    for (const other of this.ctx.state.layers) if (along.has(other.id)) other.mask = along.get(other.id)!;
    const limit = entry ? null : this._floatLimit;
    return { entry, cached: cached !== null, missed: limit !== null && !lands(tm.getBounds(), limit, this._drawWholeFloat) };
  }

  /** Has the float's layer as it was before the float was laid on it, if what that did can't be recorded: it goes on floating. */
  private _takeFloatOff(target: Target, region: PixelRect | null, before: ImageData | null) {
    const { ctx, mask } = target, { width, height } = ctx.canvas;
    if (this._transformContentMode === 'inserted') {
      if (region && before) ctx.putImageData(before, region.x, region.y);
      return;
    }
    this._restoreBeforeDraw(ctx);
    const { x, y, w, h } = this._transformManager!.getSourceRect();
    if (this._floatSelection === 'follow') removePixels(ctx, this._selection!);
    else if (mask) this._emptyMask(target, { x, y, w, h });
    else ctx.clearRect(0, 0, width, height);
    this._takeDrawn(target, [{ x, y, w, h }]);
  }

  /** Lets go of the float, wherever its pixels are now. */
  private _endFloat() {
    for (const mask of this._masksAlong.values()) mask.dispose();
    this._together?.dispose();
    this._transformManager?.dispose();
    this._transformManager = null;
    this._masksAlong = NO_MASKS;
    this._together = null;
    this._transformContentMode = 'lifted';
    this._floatSelection = 'stay';
    this._floatIsExternalImage = false;
    this._floatCommitCache = null;
    this._liftedByPress = false;
    this.requestUpdate();
  }

  /**
   * Whether the float is lifted pixels where they were lifted from. It is
   * then shown, saved and committed as the layer was before: with a soft edge
   * the hole and the float over it don't add up to that.
   */
  private _isFloatUnmoved(): boolean {
    const tm = this._float;
    return tm !== null && this._transformContentMode === 'lifted' && this._beforeDrawCanvas !== null && !tm.hasChanged();
  }

  /** The pixels of the document a commit of the float can change: where it is, and where it was lifted from; null for none. */
  private _floatRegion(): PixelRect | null {
    const tm = this._transformManager!;
    const { x, y, w, h } = tm.getBounds();
    let x0 = x, y0 = y, x1 = x + w, y1 = y + h;
    if (this._transformContentMode === 'lifted') {
      const from = tm.getSourceRect();
      x0 = Math.min(x0, from.x);
      y0 = Math.min(y0, from.y);
      x1 = Math.max(x1, from.x + from.w);
      y1 = Math.max(y1, from.y + from.h);
    }
    x0 = Math.max(0, x0);
    y0 = Math.max(0, y0);
    x1 = Math.min(this._docWidth, x1);
    y1 = Math.min(this._docHeight, y1);
    if (x1 <= x0 || y1 <= y0) return null;
    const region = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, limit = this._floatLimit;
    return limit ? intersectRect(region, limit.bounds) : region;
  }

  /** `region` of the float's layer as it was before there was a float; null if that isn't known. */
  private _readUnderFloat(layerCtx: CanvasRenderingContext2D, { x, y, w, h }: PixelRect): ImageData | null {
    // An inserted float has changed nothing yet.
    const from = this._transformContentMode === 'inserted' ? layerCtx : this._beforeDrawCanvas?.getContext('2d');
    return from?.getImageData(x, y, w, h) ?? null;
  }

  /** The selection as committing the float leaves it. */
  private _selectionAfterFloat(): Mask | null {
    const selection = this._selection;
    if (!selection || this._floatSelection === 'stay') return selection;
    if (this._floatSelection === 'end') return null;
    const tm = this._transformManager!, move = tm.wholePixelMove();
    if (move) {
      const moved = translate(selection, move.x, move.y);
      return moved.bounds ? moved : null;
    }
    // Drawn as the pixels are, so that its edge comes out where theirs does.
    const bounds = tm.getBounds();
    const x = Math.max(0, bounds.x), y = Math.max(0, bounds.y);
    const w = Math.min(this._docWidth, bounds.x + bounds.w) - x, h = Math.min(this._docHeight, bounds.y + bounds.h) - y;
    if (w <= 0 || h <= 0) return null;
    const from = tm.getSourceRect();
    const coverage = selection.read(from.x, from.y, from.w, from.h), image = new ImageData(from.w, from.h);
    for (let i = 0; i < coverage.length; i++) image.data[i * 4 + 3] = coverage[i];
    const drawn = fromImageAt(this._docWidth, this._docHeight, tm.commitCoverage(image, { x, y, w, h }), x, y);
    return drawn.bounds ? drawn : null;
  }

  /** Set while a commit pushes what `previewFloatCommit` worked out (see history-change). */
  private _committingAsPreviewed = false;

  cancelTransform(): void {
    if (!this._transformManager) return;
    if (this._floatIsExternalImage) {
      this.cancelExternalFloat();
      return;
    }
    // (Nothing of what only goes along has been touched.)
    const float = this._float, ctx = float && this._target()?.ctx;
    if (float) {
      if (!ctx) return;
      if (this._transformContentMode === 'inserted') {
        float.cancel();
      } else if (this._beforeDrawCanvas) {
        this._restoreBeforeDraw(ctx);
      } else {
        const originalData = float.cancel()!;
        const srcRect = float.getSourceRect();
        ctx.putImageData(originalData, srcRect.x, srcRect.y);
      }
    }

    this._endFloat();
    this._beforeDrawCanvas = null;
    this._clearPreview();
    this.composite();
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

  /** The active layer, if it is one with pixels. */
  private _activeLayer(): PixelLayer | undefined {
    const state = this._ctx.value?.state;
    const layer = state?.layers.find(l => l.id === state.activeLayerId);
    return layer && isPixelLayer(layer) ? layer : undefined;
  }

  /**
   * The layer that paint goes to, or with `takes` that things are taken from,
   * and its mask if it is that which is painted on or taken from (`editedMask`).
   * Null where there is neither. Wherever things can be taken, paint goes too.
   */
  private _edited(takes = false): Pick<Target, 'layer' | 'mask'> | null {
    const state = this._ctx.value?.state, edited = state ? editedMask(state) : null;
    if (edited && (edited.taken || !takes)) return edited;
    const layer = this._activeLayer();
    return layer ? { layer, mask: null } : null;
  }

  /** The same with what it is drawn on, which for a mask is made here; null, after saying so, too, where there is no memory for that. */
  private _target(takes = false): Target | null {
    const edited = this._edited(takes);
    if (!edited) return null;
    const { layer, mask } = edited;
    if (!mask) return { layer, mask, ctx: (layer as PixelLayer).canvas.getContext('2d')!, alphaLocked: (layer as PixelLayer).alphaLocked };
    const surface = this._surfaceFor(layer.id, mask.mask);
    if (surface) return { layer, mask, ctx: surface.ctx, alphaLocked: false };
    this._selectionTool.say(NO_MEMORY);
    return null;
  }

  /** What masks are drawn on, there from the first press or command that does until that mask isn't edited any more. */
  private _maskSurface: MaskSurface | null = null;
  /** The layer whose mask that is. */
  private _surfaceOf = '';

  private _surfaceFor(layerId: string, mask: Mask): MaskSurface | null {
    if (this._maskSurface && !this._maskSurface.fits(mask)) this._freeSurface();
    try {
      this._maskSurface ??= new MaskSurface(mask);
    } catch (err) {
      console.error('Could not make a canvas for the mask:', err);
      return null;
    }
    // (During a gesture the layer keeps the mask it began with.)
    if (this._maskSurface.of !== mask) this._maskSurface.sync(mask);
    this._surfaceOf = layerId;
    return this._maskSurface;
  }

  private _freeSurface() {
    this._maskSurface?.release();
    this._maskSurface = null;
  }

  /** What was drawn within `region` of a target is there to be read: on a mask as the greys it counts as (`takeMask`). */
  private _takeDrawn({ mask }: Target, region: readonly PixelRect[]) {
    if (mask) this._maskSurface!.take(region);
  }

  /** Makes what the target shows the layer's mask, if that is what it is. */
  private _keepMask({ layer, mask }: Target) {
    const surface = this._maskSurface;
    if (!mask || !surface || surface.shows === surface.of) return;
    layer.mask = { ...mask, mask: surface.shows };
    surface.keep();
  }

  /** Leaves within `rect` of a mask what is outside of it. */
  private _emptyMask({ ctx, mask }: Target, { x, y, w, h }: PixelRect) {
    ctx.fillStyle = mask!.outside ? '#ffffff' : '#000000';
    ctx.fillRect(x, y, w, h);
  }

  /** Records what has been drawn on a target, and has the layer keep its mask as that leaves it. */
  private _pushPatches(
    target: Target, patches: Pick<PatchStep, 'x' | 'y' | 'before' | 'after'>[], selection?: SelectionChange, masks: readonly Omit<MaskStep, 'type'>[] = [],
  ) {
    this._keepMask(target);
    const entry: HistoryEntry = { ...oneStep([patchStep(target, patches)], masks)!, ...(selection ? { selection } : {}) };
    if (this._strokePath) strokePaths.set(entry, this._strokePath);
    this._pushHistoryEntry(entry);
  }

  /** Puts what was worked out apart on a target, and records it. Without the memory for that it throws, and all is as it was. */
  private _layPatches(target: Target, patches: { x: number; y: number; before: ImageData; after: ImageData }[]) {
    const put = (side: 'before' | 'after') => { for (const patch of patches) target.ctx.putImageData(patch[side], patch.x, patch.y); };
    put('after');
    try {
      this._takeDrawn(target, patches.map(({ x, y, after }) => ({ x, y, w: after.width, h: after.height })));
    } catch (err) {
      put('before');
      this._maskSurface?.restored();
      throw err;
    }
    this._pushPatches(target, patches);
  }

  /** Has the picture take over what was live on the target as just committed (`StackView.settle`). */
  private _settle({ layer, mask }: Pick<Target, 'layer' | 'mask'>, how: Parameters<StackView['settle']>[2]) {
    this._stackView.settle(layer, mask ? 'mask' : 'pixels', how);
  }

  /** The colours to paint with: on a mask its grey, for lines and what they enclose. */
  private get _paint(): { stroke: string; fill: string } {
    const { strokeColor, fillColor, maskColor } = this.ctx.state;
    return this._edited()?.mask ? { stroke: maskColor, fill: maskColor } : { stroke: strokeColor, fill: fillColor };
  }

  /**
   * Says so if nothing shows of what was just painted on a layer, or is or was
   * `placed` there, as masks or its base hide all of it.
   */
  private _sayIfUnseen({ layer, mask }: Pick<Target, 'layer' | 'mask'>, placed: PaintedPatch | boolean = false) {
    const entry = this._openStep ?? this._history[this._historyIndex];
    if (mask || this.ctx.state.childMode) return;
    const patches = typeof placed === 'object' ? [placed] : entry?.type === 'patch' ? [entry, ...(entry.parts ?? [])] : [];
    const { layers } = this.ctx.state;
    const why = (placed ? whatHidesLayer(layers, layer.id) : null)
      ?? (isPixelLayer(layer) ? whatHidesPaint(layers, layer, patches, this._docWidth, this._docHeight, placed ? 'placed' : 'painted') : null);
    if (why) this._selectionTool.say(why);
  }

  /** Paint of these colours has just got onto a target. */
  private _hasPainted(target: Pick<Target, 'layer' | 'mask'>, ...colours: string[]) {
    this._sayIfUnseen(target);
    if (!target.mask) this._tellPainted(colours);
  }

  private _tellPainted(colours: readonly string[]) {
    // Heard by drawing-app on this element; not part of the host API.
    if (!this.ctx.state.childMode && colours.length) this.dispatchEvent(new CustomEvent('painted', { detail: colours }));
  }

  /**
   * The layers that are to be drawn one on the other, where that is all there
   * is to the picture (`flatLayers`); null where it takes the stack's view.
   * That is kept for a group once it is needed until another layer is active:
   * a slider dragged through 100% and back shouldn't have every layer
   * flattened anew each time, for a way of drawing that is there for strokes.
   * (Not if it has no room in memory, once nothing is moving in it any more.)
   * And it is taken while paint goes to a mask, which shows only in there.
   */
  private _flat(): readonly PixelLayer[] | null {
    const { layers, activeLayerId } = this._ctx.value?.state ?? { layers: [], activeLayerId: '' };
    if (this._edited()?.mask) return null;
    const flat = flatLayers(layers), moves = this._groupMoved !== null;
    if (this._pictureFor !== activeLayerId) this._pictureFor = null;
    if (moves || (!flat && itemOf(layers, activeLayerId)?.layer.kind === 'group')) this._pictureFor = activeLayerId;
    else if (this._stackView.cramped) this._pictureFor = null;
    return this._pictureFor === null ? flat : null;
  }

  /** The group that is just being shown moved or transformed. */
  private get _groupMoved(): string | null {
    if (this._together) return this._together.group;
    const move = this._move;
    return move && !move.from && (move.by.x || move.by.y) ? this.ctx.state.activeLayerId : null;
  }

  /** The mask that is shown alone, as the one layer there is to draw; null if it is the drawing that shows. */
  private _alone(): readonly PixelLayer[] | null {
    const edited = this._ctx.value?.state.maskAlone ? this._edited(true) : null;
    // (With no memory for it the drawing shows, too.)
    const surface = edited?.mask && this._surfaceFor(edited.layer.id, edited.mask.mask);
    if (!surface) return null;
    if (this._aloneLayer?.[0].canvas !== surface.canvas) {
      this._aloneLayer = [{ id: edited.layer.id, name: '', visible: true, opacity: 1, blendMode: 'normal', alphaLocked: false, canvas: surface.canvas }];
    }
    return this._aloneLayer;
  }

  private _aloneLayer: PixelLayer[] | null = null;

  public get showsMaskAlone(): boolean { return this._alone() !== null; }

  /** The layer without which the picture is shown just now, to compare, and how it looks then. */
  private _without: string | null = null;
  private _viewWithout: { canvas: HTMLCanvasElement; key: string } | null = null;

  /** Shows the picture without this layer for as long as it is compared with that, until null is given. It is but a look: nothing else has the layer gone. */
  public showWithout(layerId: string | null) {
    if (layerId === this._without) return;
    this._without = layerId;
    if (layerId === null) this._freeViewWithout();
    if (this.hasUpdated) this.scheduleComposite(false);
  }

  public get isComparing(): boolean { return this._without !== null; }

  private _freeViewWithout() {
    if (this._viewWithout) this._viewWithout.canvas.width = this._viewWithout.canvas.height = 0;
    this._viewWithout = null;
  }

  /** What is visible of the document without that layer, made for the one look, so that the picture stays as it is for afterwards. */
  private _drawWithout(displayCtx: CanvasRenderingContext2D, visible: PixelRect) {
    const { layers } = this.ctx.state, { x, y, w, h } = visible;
    if (!w || !h) return;
    // Its own pixels, unless they are so many that it would take a while.
    const scale = w * h <= FULL_LOOK_PIXELS ? 1 : Math.min(1, scaleOf(displayCtx));
    const key = [this._without, numberOf(layers), x, y, w, h, scale, ...layers.map(({ id }) => this.getLayerRevision(id))].join(' ');
    if (this._viewWithout?.key !== key) {
      this._freeViewWithout();
      const canvas = createLayerCanvas(Math.ceil(w * scale), Math.ceil(h * scale)), ctx = canvas.getContext('2d')!;
      const others = layers.map(layer => (layer.id === this._without ? { ...layer, visible: false } : layer));
      ctx.translate(-x * scale, -y * scale);
      if (scale === 1) this._stackView.drawPart(ctx, visible, others);
      else this._stackView.drawReduced(ctx, this._docWidth * scale, this._docHeight * scale, others);
      this._viewWithout = { canvas, key };
    }
    const { canvas } = this._viewWithout!;
    displayCtx.drawImage(canvas, x, y, canvas.width / scale, canvas.height / scale);
  }

  private _histogram: { key: string; made: Histogram | null } | null = null;

  /** How much there is of each value in what an adjustment works on, by a small picture of that; null where there is nothing. */
  public histogramBelow(layerId: string): Histogram | null {
    const below = layersBelow(this._ctx.value?.state.layers ?? [], layerId);
    const key = [layerId, this._docWidth, this._docHeight, ...below.map(layer => `${lookOf(layer)} ${this.getLayerRevision(layer.id)}`)].join('|');
    if (this._histogram?.key !== key) {
      const reduce = Math.min(1, HISTOGRAM_SIDE / Math.max(this._docWidth, this._docHeight));
      const w = Math.max(1, Math.round(this._docWidth * reduce)), h = Math.max(1, Math.round(this._docHeight * reduce));
      let made: Histogram | null = null;
      if (below.some(layer => layer.visible)) {
        const canvas = createLayerCanvas(w, h), ctx = canvas.getContext('2d', { willReadFrequently: true })!;
        if (reduce < 1) this._stackView.drawReduced(ctx, w, h, below);
        else this._stackView.drawPart(ctx, { x: 0, y: 0, w, h }, below);
        made = histogramOf(ctx.getImageData(0, 0, w, h).data);
        canvas.width = canvas.height = 0;
      }
      this._histogram = { key, made: made?.rgb.some(count => count > 0) ? made : null };
    }
    return this._histogram.made;
  }

  /** Whether what is under way shows in the stack's picture, and not over layers that are drawn one on the other. */
  private get _showsPicture(): boolean { return !this._alone() && !this._flat(); }

  /** Whether there is memory to show the mask that is edited alone; says so if not. */
  public canShowMask(): boolean { return this._target(true) !== null; }

  public composite() {
    this._composite(true);
  }

  /**
   * Settles once the drawing as it is now is on the screen: drawn, with
   * nothing left to make of its picture, and two frames more, in which the
   * browser gets the canvases there. Also where the canvas leaves the page.
   */
  public async whenShown(): Promise<void> {
    const frame = () => new Promise<void>(resolve => { requestAnimationFrame(() => resolve()); });
    await this.updateComplete;
    do await frame(); while (this.isConnected && this._showsPicture && !this._stackView.isWhole);
    await frame();
    await frame();
  }

  /** Taken out of the page: it isn't told then of what changes, and the layers it knows of may be freed. A return draws it anew. */
  private _isAway = false;

  private _composite(contentChanged: boolean) {
    if (!this.mainCanvas || this._isAway) return;
    // (The frame that was due would have done more than this: gone on with a stroke that is laid bit by bit, or bent for as long as it is held.)
    const isDue = this._compositeScheduler.cancel() && this._apart !== null && !this.laysOn;
    this._compositeContentPending = false;
    const displayCtx = this.mainCanvas.getContext('2d', OPAQUE_VIEW)!;
    if (!this._transformManager && !this._gradient?.held && this._transformViewCanvas) {
      // Free the scratch canvas once the transform, or what is held of a gradient, has ended.
      this._transformViewCanvas.width = this._transformViewCanvas.height = 0;
      this._transformViewCanvas = null;
    }
    const isTurned = !isSquare(this._view);
    if (!isTurned) this._turnedFrames.forget();
    if (isTurned || isUpright(this._view)) this._freeSquare();
    if (isTurned) this._paintTurned(displayCtx, contentChanged);
    else if (isUpright(this._view)) this._paintView(displayCtx, { view: this._view, width: this._vw, height: this._vh }, contentChanged);
    else this._paintSquare(displayCtx, contentChanged);

    this._syncOverlays();
    this.dispatchEvent(new CustomEvent('composited', {
      bubbles: true, composed: true,
      detail: { contentChanged },
    }));
    if (contentChanged) this.invalidateSamplingBuffer();
    if (isDue) this.scheduleComposite(false);
  }

  /** On which a view at a quarter turn, or only mirrored, is painted upright; there only in such a view. */
  private _squareCanvas: HTMLCanvasElement | null = null;

  /**
   * Paints a square view upright, by the very path of an upright one, and lays
   * the picture on the display as the page lies, which only moves whole
   * pixels. (Drawing layers at a quarter turn runs across the rows of each.)
   */
  private _paintSquare(displayCtx: CanvasRenderingContext2D, contentChanged: boolean) {
    const { width, height } = displayCtx.canvas, { a, b, c, d } = viewLinear(this._view), across = a !== 0;
    const canvas = this._squareCanvas ??= document.createElement('canvas'), w = across ? width : height, h = across ? height : width;
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const painted = asUpright(this._view, this._vw, this._vh), ctx = canvas.getContext('2d', OPAQUE_VIEW);
    if (!ctx) {
      // Without memory for it, slowly.
      this._freeSquare();
      this._paintView(displayCtx, { view: this._view, width: this._vw, height: this._vh }, contentChanged);
      return;
    }
    ctx.setTransform(w / painted.width, 0, 0, h / painted.height, 0, 0);
    this._paintView(ctx, painted, contentChanged);
    displayCtx.save();
    displayCtx.setTransform(a, b, c, d, laidAt(a, c, w, h), laidAt(b, d, w, h));
    displayCtx.imageSmoothingEnabled = false;
    displayCtx.drawImage(canvas, 0, 0);
    displayCtx.restore();
  }

  private _freeSquare() {
    if (this._squareCanvas) this._squareCanvas.width = this._squareCanvas.height = 0;
    this._squareCanvas = null;
  }

  /** What is being painted: the display's view, or the upright one that is laid on it turned; of a view at an angle maybe only what is within `clip`, in the bitmap's pixels. */
  private _painted: { view: View; width: number; height: number; clip?: PixelRect } = { view: this._view, width: 0, height: 0 };

  /** Paints a view of the drawing on a canvas of that size, in CSS pixels. */
  private _paintView(displayCtx: CanvasRenderingContext2D, painted: DrawingCanvas['_painted'], contentChanged: boolean) {
    this._painted = painted;
    // Clear entire viewport with workspace background
    displayCtx.fillStyle = '#3a3a3a';
    displayCtx.fillRect(0, 0, painted.width, painted.height);

    // To the document's pixels
    displayCtx.save();
    // (Whatever fails on the way, as a canvas may be refused for want of memory: the next frame begins from there.)
    try {
      applyView(displayCtx, painted.view);

      const alone = this._without === null ? this._alone() : null, flat = alone ?? this._flat();
      if (flat) this._compositeFlat(displayCtx, flat, contentChanged);
      else this._compositeStack(displayCtx);
      if (alone && this._paintsInColour) {
        // Only its brightness will count, by the formula this blends with.
        displayCtx.globalCompositeOperation = 'saturation';
        displayCtx.fillStyle = '#808080';
        displayCtx.fillRect(0, 0, this._docWidth, this._docHeight);
        displayCtx.globalCompositeOperation = 'source-over';
      }

      // Document border
      displayCtx.strokeStyle = 'rgba(0,0,0,0.3)';
      displayCtx.lineWidth = 1;
      displayCtx.strokeRect(-0.5, -0.5, this._docWidth + 1, this._docHeight + 1);
    } finally {
      displayCtx.restore();
    }
  }

  /** Whether what is under way may have other colours than the grey a mask is painted with. */
  private get _paintsInColour(): boolean {
    return this._transformManager !== null ? this._transformContentMode === 'inserted' : this._drawing && this._engine.getStrokePreview()?.color === null;
  }

  // --- At an angle: only what has changed ---

  private _turnedFrames = new TurnedFrames(() => this.scheduleComposite(false), () => this.isHeld);

  /** Paints a view at an angle, by what has changed in it if the display shows it already. */
  private _paintTurned(displayCtx: CanvasRenderingContext2D, contentChanged: boolean) {
    const frame = this._frameNow(), { size } = frame;
    const parts = this._turnedFrames.next(frame, (view, before) => {
      const changed = this._changedSince(before, frame, { view, ...size }, scaleOf(displayCtx) * view.zoom);
      // Whatever it is that somebody says has changed, it shows.
      return contentChanged && !changed?.length && !before.underWay && !frame.underWay ? null : changed;
    });
    if (!parts) {
      this._paintView(displayCtx, { view: this._view, ...size }, contentChanged);
      return;
    }
    beginParts(displayCtx, parts);
    try {
      this._paintView(displayCtx, { view: parts.view, ...size, clip: parts.clip.length ? parts.clip.reduce(unionRect) : NOWHERE }, contentChanged);
    } finally {
      displayCtx.restore();
    }
  }

  private _frameNow(): Frame {
    const { layers, activeLayerId } = this.ctx.state, { width, height } = this.mainCanvas, alone = this._alone(), flat = alone ?? this._flat();
    // The picture of a stack finds out for itself what of the layers is another.
    const looks = flat ? [activeLayerId, alone && numberOf(this._edited(true)!.mask!.mask), alone && this._paintsInColour, ...layers.map(lookOf)] : ['stack'];
    return {
      view: this._view, size: { width: this._vw, height: this._vh }, bitmap: { width, height },
      key: [this._docWidth, this._docHeight, this._without, ...looks].join('|'),
      revisions: flat && layers.map(({ id }) => this.getLayerRevision(id)),
      underWay: this._underWay(flat !== null),
    };
  }

  /** What isn't on its layer yet, as far as `_changedSince` doesn't know of it. */
  private _underWay(isFlat: boolean): UnderWay | null {
    const float = this._float, move = this._move;
    // (In the picture of a stack a float is, too, but for what is beyond the page.)
    if (float) return { what: float, at: [float.getBounds()], from: [float.getSourceRect()] };
    if (!isFlat) return null;
    if (move?.from) {
      const { x, y } = move.by, box = this._boxOfMoved(move.from);
      return { what: move, at: box ? [{ ...box, x: box.x + x, y: box.y + y }] : [], from: box ? [box] : [] };
    }
    const held = this._gradient?.held;
    if (held) return { what: held, at: [this._limit?.bounds ?? this._page], fresh: [] };
    const bounds = this._apart ? this._apartBounds : this._drawing ? this._engine.getStrokePreview()?.bounds : null;
    return bounds ? { what: this._stamped, at: [bounds], fresh: this._takeStamped('display') } : null;
  }

  /** Where a layer that is moved had anything as that began; the whole page where there is no memory to find out. */
  private _boxOfMoved(from: HTMLCanvasElement): PixelRect | null {
    const layer = this._activeLayer(), page = { x: 0, y: 0, w: this._docWidth, h: this._docHeight };
    if (!layer || this._edited()?.mask) return page;
    try {
      return contentBox(from, this._holds(layer));
    } catch {
      return page;
    }
  }

  /** Where the pixels of the drawing are others than in the frame before, as far as they are on their layers or in the picture of the stack; null: anywhere. */
  private _changedSince(before: Frame, now: Frame, painted: DrawingCanvas['_painted'], scale: number): PixelRect[] | null {
    if (this._without !== null) return null;
    if (!now.revisions || !before.revisions) return this._stackView.update(scale, this._pageShown(painted));
    const changed: PixelRect[] = [];
    for (const [i, { id }] of this.ctx.state.layers.entries()) {
      const was = before.revisions[i];
      if (was === now.revisions[i]) continue;
      const edits = this.getEditsSince(id, was);
      if (!edits) return null;
      changed.push(...edits);
    }
    return changed;
  }

  /** What `painted` shows of the page, rounded out to its pixels. */
  private _pageShown({ view, width, height }: DrawingCanvas['_painted']): PixelRect {
    return intersectRect(roundOut(visibleRect(view, width, height)), { x: 0, y: 0, w: this._docWidth, h: this._docHeight }) ?? NOWHERE;
  }

  /** Draws layers that only lie one on the other, all of them in Normal. */
  private _compositeFlat(displayCtx: CanvasRenderingContext2D, layers: readonly PixelLayer[], contentChanged: boolean) {
    // (Under a mask shown alone the navigator goes on with the picture.)
    if (layers !== this._aloneLayer) this._stackView.free();
    this._layMove();
    const { layers: all, activeLayerId } = this._ctx.value?.state ?? { layers: [], activeLayerId: null };
    const held = this._gradient?.held ?? null, dynamic = this._drawing || this._float || held;
    // One that isn't among them (a group, say) has them all under it.
    let activeIndex = layers.findIndex(l => l.id === activeLayerId);
    if (activeIndex < 0 && all.some(l => l.id === activeLayerId)) activeIndex = layers.length;
    const count = dynamic ? Math.max(0, activeIndex) : layers.length;
    // Use the same flattened groups in cached and live frames so filtering
    // around the active layer stays consistent as a stroke starts or ends.
    const stacks = this._layerStacks(layers, activeIndex);
    if (contentChanged) this._baseCacheKey = '';
    const cached = this._drawCachedBase(displayCtx, layers, count, activeIndex, stacks);
    if (!cached) this._drawCheckerboard(displayCtx);
    if (!cached && stacks?.below) displayCtx.drawImage(stacks.below, 0, 0);
    for (let i = cached ? count : 0; i < layers.length; i++) {
      const layer = layers[i];
      if (!layer.visible) continue;
      if (stacks && ((i < activeIndex && stacks.below) || (i > activeIndex && stacks.above))) continue;
      displayCtx.globalAlpha = layer.opacity;
      const floating = layer.id === activeLayerId ? this._float : null;
      const asBefore = floating && this._isFloatUnmoved();
      const transform = asBefore ? null : floating;
      // Commit merges the float onto its layer with source-over. Source-over is
      // associative, so on an opaque layer the float can follow the layer
      // straight onto the display; otherwise the layer's opacity must apply to
      // the merged result, so they are merged first.
      const mergeTransform = transform !== null && layer.opacity < 1;
      // Show the in-progress stroke on top of the layer it is being drawn into.
      // Only the region the stroke has actually touched (preview.bounds) is
      // reprocessed each frame — a long stroke still repaints one rect, not the page.
      const preview = this._drawing && layer.id === activeLayerId
        ? this._engine.getStrokePreview()
        : null;
      const b = preview?.bounds ?? null;
      // A symmetric stroke's box is soon most of the document: only what each
      // copy touched since the last frame is redone (everything else is still
      // as it was tinted or merged then). So is a limited stroke's, where every
      // pixel redone costs a pass more, and that of one laid anew, which has to
      // go from where it was before.
      const limit = preview?.limit ?? null;
      const regions = b && (limit || this._strokeSymmetry.length > 1 || this._engine.relaid) ? this._takeStamped('merged') : null;

      if (mergeTransform) {
        const isDrawn = this._ifRoom(() => {
          this._drawMergedInView(displayCtx, layer.canvas, ctx => this._drawFloatInView(ctx, transform));
          return true;
        });
        if (!isDrawn) displayCtx.drawImage(layer.canvas, 0, 0);
      } else if (held && layer.id === activeLayerId) {
        const isDrawn = this._ifRoom(() => {
          this._drawMergedInView(displayCtx, this._beforeGradient(), ctx => this._drawHeldInView(ctx, held));
          return true;
        });
        if (!isDrawn) displayCtx.drawImage(layer.canvas, 0, 0);
      } else if (preview && b) {
        // Source-over is associative, so a plain stroke on an opaque layer can
        // go straight to the display. Erasing cannot: its destination-out would
        // punch through the checkerboard and workspace behind the document, so
        // it merges onto a temp copy of the layer first. Partial layer opacity
        // also has to merge, because the stroke's own opacity must be applied
        // before the layer's is, and so do the brush's own mode and an
        // alpha-locked layer.
        const canDrawDirect = !preview.eraser && preview.mode === 'normal' && !preview.alphaLocked && layer.opacity >= 1;

        if (canDrawDirect) {
          displayCtx.drawImage(layer.canvas, 0, 0);
          const strokeSrc = this._ifRoom(() => this._strokeToLay(preview, b, regions));
          if (regions) this._workIsStale = true;
          if (strokeSrc) {
            displayCtx.globalAlpha = preview.opacity;
            displayCtx.drawImage(strokeSrc, b.x, b.y, b.w, b.h, b.x, b.y, b.w, b.h);
            displayCtx.globalAlpha = layer.opacity;
          }
        } else {
          // Draw the combined layer+stroke preview instead of the raw layer
          displayCtx.drawImage(this._ifRoom(() => this._layerWithStroke(layer, preview, b, regions)) ?? layer.canvas, 0, 0);
        }
      } else {
        const apart = layer.id === activeLayerId ? this._workedApart() : null;
        displayCtx.drawImage(asBefore ? this._beforeDrawCanvas! : apart ?? layer.canvas, 0, 0);
      }

      if (transform) {
        if (!mergeTransform) {
          this._ifRoom(() => this._drawFloatInView(displayCtx, transform));
        } else if (!this._floatLimit) {
          // The merged copy stops at the document edge; still show the float
          // beyond it while it is being positioned, as on a normal layer.
          this._ifRoom(() => this._drawFloatOffPage(displayCtx, transform));
        }
      }
      displayCtx.globalAlpha = 1.0;
    }
    if ((!cached || dynamic) && stacks?.above) displayCtx.drawImage(stacks.above, 0, 0);
  }

  /**
   * What a frame shows by way of a canvas of its own. Where there is no memory
   * for that (null) this one does without, and the next begins anew.
   */
  private _ifRoom<T>(make: () => T): T | null {
    try {
      return make();
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      this._strokeTintCanvas = null;
      this._workIsStale = true;
      this._turnedFrames.forget();
      return null;
    }
  }

  /** The stroke under way as it is laid on the display right after its layer: tinted, and limited to what is selected. */
  private _strokeToLay(preview: StrokePreview, b: PixelRect, regions: readonly PixelRect[] | null): HTMLCanvasElement {
    const { color, limit } = preview, stroke = preview.canvas as HTMLCanvasElement;
    if (color === null && !limit) return stroke;
    // The stroke's first frame tints it all, on a canvas made or emptied for it.
    const stale = regions && this._strokeTintCanvas && !this._strokeTintNeedsClear ? regions : [b];
    for (const r of stale) this._tintStrokeRegion(stroke, r, color, limit);
    return this._strokeTintCanvas!;
  }

  /** The layer with the stroke under way merged onto it, as the commit will do that. */
  private _layerWithStroke(layer: PixelLayer, preview: StrokePreview, b: PixelRect, regions: readonly PixelRect[] | null): HTMLCanvasElement {
    const tintCtx = this._workOn(), { limit } = preview;
    tintCtx.globalCompositeOperation = 'source-over';

    // Start with the layer content. The layer doesn't change until the
    // stroke commits, and the stroke's bounds only grow, so after one full
    // copy per stroke only the stroke's region needs refreshing.
    // A stroke blended in memory costs per pixel, so there only what the
    // latest dabs touched is redone: the buffer is as the last frame saw
    // it everywhere else, and the copy already holds that frame's result.
    let stale: readonly PixelRect[] = regions ?? (blendsInMemory(preview) ? this._takeStamped('merged') : [b]);
    const fresh = this._workIsStale;
    if (fresh) {
      tintCtx.clearRect(0, 0, this._docWidth, this._docHeight);
      tintCtx.drawImage(layer.canvas, 0, 0);
      this._workIsStale = false;
      stale = [b];
    }

    // The same call commit makes, so the preview shows what commit writes:
    // erasing, the brush's mode and the layer's alpha lock all apply here.
    // (An eraser's coverage is never tinted, and used as is unless limited.)
    for (const r of stale) {
      if (!fresh) {
        tintCtx.clearRect(r.x, r.y, r.w, r.h);
        tintCtx.drawImage(layer.canvas, r.x, r.y, r.w, r.h, r.x, r.y, r.w, r.h);
      }
      const color = preview.eraser ? null : preview.color;
      const strokeSrc = color === null && !limit
        ? preview.canvas
        : this._tintStrokeRegion(preview.canvas as HTMLCanvasElement, r, color, limit);
      paintStroke(tintCtx, strokeSrc, r, preview);
    }

    tintCtx.globalAlpha = 1;
    tintCtx.globalCompositeOperation = 'source-over';
    return tintCtx.canvas;
  }

  /** What draws on `_workCopy`, which is made here if need be; throws where there is no memory for it. */
  private _workOn(): CanvasRenderingContext2D {
    if (this._workCopy?.width !== this._docWidth || this._workCopy.height !== this._docHeight) {
      this._workCopy = document.createElement('canvas');
      this._workCopy.width = this._docWidth;
      this._workCopy.height = this._docHeight;
      this._workIsStale = true;
    }
    return contextOf(this._workCopy);
  }

  /** Draws any other stack by the picture its view keeps, in which what isn't on its layer yet is in that layer's place. */
  private _compositeStack(displayCtx: CanvasRenderingContext2D) {
    this._freeFlat();
    this._drawCheckerboard(displayCtx);
    const { layers, activeLayerId } = this.ctx.state, tm = this._float, visible = this._pageShown(this._painted);
    if (layers.some(layer => layer.id === this._without)) this._drawWithout(displayCtx, visible);
    else this._stackView.draw(displayCtx, scaleOf(displayCtx), visible);
    this._liveShown = this._livePart()?.key ?? '';
    const edited = this._edited();
    if (tm && edited && !edited.mask && !this._floatLimit && !this._isFloatUnmoved() && isShown(layers, activeLayerId)) {
      displayCtx.globalAlpha = edited.layer.opacity;
      this._drawFloatOffPage(displayCtx, tm);
      displayCtx.globalAlpha = 1;
    }
  }

  /** Shows the part of a float that is beyond the document's edges, where its layer ends, while it is being positioned. */
  private _drawFloatOffPage(ctx: CanvasRenderingContext2D, tm: TransformManager) {
    const { x, y, w, h } = tm.getBounds();
    if (x >= 0 && y >= 0 && x + w <= this._docWidth && y + h <= this._docHeight) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(-1e6, -1e6, 2e6, 2e6);
    ctx.rect(0, 0, this._docWidth, this._docHeight);
    ctx.clip('evenodd');
    try {
      tm.renderTransformed(ctx);
    } finally {
      ctx.restore();
    }
  }

  // --- The drawing as it is committed, for its recording ---

  /** Whether a pointer is down, wherever on the page. */
  public get isHeld(): boolean {
    return this._pointers.size > 0 || this._heldPointers.any;
  }

  /** For how many ms none has been. */
  public get quietFor(): number {
    return this.isHeld ? 0 : this._heldPointers.quietFor;
  }

  /** Whether the layers hold all there is to see of the drawing, and nobody is about to change them: nothing is held, floats, is being filled or set. */
  public get isSettled(): boolean {
    return !this.isHeld && !this._drawing && !this._move
      && !this._transformManager && !this._openStep && !this._gradient?.held && !this._fill && !(this._textEditing && this.hasPendingText() && !this._flat());
  }

  /** Whether there is no picture for `drawCommitted` to take from, and it makes what it draws each time. */
  public get makesCommitted(): boolean {
    return !this._flat() && (this._stackView.cramped || this._ctx.value?.state.maskAlone === true);
  }

  /**
   * Draws `rect` of the drawing as its layers have it, see-through, with its
   * corner at the origin of `ctx`. Only while it `isSettled`. Where the picture
   * of its stack is still being made there, nothing is drawn, and it returns
   * false (`picture-whole` says when there is nothing left to make of that),
   * unless it is wanted `now`.
   */
  public drawCommitted(ctx: CanvasRenderingContext2D, rect: PixelRect, now = false): boolean {
    const { x, y, w, h } = rect, flat = this._flat();
    if (!flat) {
      const makes = this.makesCommitted;
      if (!makes && this._stackView.drawMade(ctx, rect)) return true;
      if (!makes && !now) return false;
      ctx.save();
      ctx.translate(-x, -y);
      try {
        this._stackView.drawPart(ctx, rect);
      } finally {
        ctx.restore();
      }
      return true;
    }
    this._drawFlat(ctx, rect, flat);
    return true;
  }

  /** Draws `rect` of flat layers as they are drawn for the display (`_compositeFlat`), and from the same two copies, which an editor out of its page has let go of; the active one as it is on `activeCanvas`, if that is given. */
  private _drawFlat(ctx: CanvasRenderingContext2D, rect: PixelRect, flat: readonly PixelLayer[], activeCanvas?: HTMLCanvasElement) {
    const { x, y, w, h } = rect, at = flat.findIndex(({ id }) => id === this.ctx.state.activeLayerId), active = at < 0 ? flat.length : at;
    const stacks = this._isAway ? null : this._layerStacks(flat, active);
    const draw = (layers: readonly PixelLayer[], copy: HTMLCanvasElement | null | undefined, own?: HTMLCanvasElement) => {
      if (copy) ctx.drawImage(copy, x, y, w, h, 0, 0, w, h);
      else for (const { canvas, opacity, visible } of layers) {
        if (!visible) continue;
        ctx.globalAlpha = opacity;
        for (const tile of tilesOf(rect, STACK_TILE)) {
          const part = partOfLayer(own ?? canvas, tile);
          ctx.drawImage(part.image, 0, 0, tile.w, tile.h, tile.x - x, tile.y - y, tile.w, tile.h);
          part.done?.();
        }
        ctx.globalAlpha = 1;
      }
    };
    draw(flat.slice(0, active), stacks?.below);
    draw(flat.slice(active, active + 1), null, activeCanvas);
    draw(flat.slice(active + 1), stacks?.above);
  }

  /** Whether the picture of the drawing's stack is made, or it has none: `drawnAsShown` then has little to do. */
  public get isPictureMade(): boolean {
    return !!this._flat() || this._stackView.isMade({ x: 0, y: 0, w: this._docWidth, h: this._docHeight });
  }

  /**
   * The drawing as it is on screen, see-through and with what isn't committed
   * yet: `draw` draws a part of it with its corner at the origin of a context,
   * from the picture of its stack where that is made, else anew. That may be
   * done bit by bit for as long as it `isCurrent`; `done` ends it.
   */
  public drawnAsShown(): { draw(ctx: CanvasRenderingContext2D, rect: PixelRect): void; isCurrent(): boolean; done(): void } {
    this.finishPendingFill();
    const { layers, activeLayerId } = this.ctx.state, flat = this._flat();
    const state = () => [this.ctx.state.layers, this._beforeDrawCanvas, this._apart, this._transformManager?.getStateKey(), ...layers.flatMap(({ id, mask }) => [this.getLayerRevision(id), mask?.mask])];
    const was = state(), isCurrent = () => state().every((part, i) => part === was[i]), cells = new FilterCells({ width: this._docWidth, height: this._docHeight });
    if (!flat) return {
      draw: (ctx, rect) => {
        if (this._stackView.drawMade(ctx, rect)) return;
        ctx.save();
        ctx.translate(-rect.x, -rect.y);
        this._stackView.drawPart(ctx, rect, undefined, undefined, cells);
        ctx.restore();
      },
      isCurrent, done: () => {},
    };
    const active = flat.find(({ id }) => id === activeLayerId), canvas = active && this._layerWithTransform(active, activeLayerId);
    const isOwn = !!canvas && canvas !== active.canvas && canvas !== this._beforeDrawCanvas;
    return {
      draw: (ctx, rect) => this._drawFlat(ctx, rect, flat, canvas),
      isCurrent, done: () => { if (isOwn) freeCanvas(canvas); },
    };
  }

  /** Lets go of the canvases that only drawing flat layers takes. */
  private _freeFlat() {
    this._releaseLayerStacks();
    for (const canvas of [this._baseCache, this._samplingBuffer]) if (canvas) canvas.width = canvas.height = 0;
    this._baseCache = this._samplingBuffer = null;
    this._baseCacheKey = '';
    if (this._apart || this._openWork || !this._workCopy) return;
    this._workCopy.width = this._workCopy.height = 0;
    this._workCopy = null;
  }

  // --- What is live in the stack's picture ---

  /** What isn't on its layer yet, for the picture to have it in the layer's place; `exact`: as committing it would leave it, not as a preview that has to be quick. */
  private _liveContent(exact = false): LiveContent | null {
    if (this._together) return this._together.live(exact);
    const group = this._groupMoved;
    if (group !== null) return movedLive(goingWith(this.ctx.state.layers, group), this._move!.by, group);
    const edited = this._edited(), part = edited && this._livePart(exact);
    if (!part) return null;
    const { layer: { id }, mask } = edited;
    if (mask) return { of: layer => (layer.id === id ? { mask: part } : null) };
    // With the masks that go along, of which nothing is touched on the way.
    const parts = new Map<string, { pixels?: LivePart; mask?: LivePart }>([[id, { pixels: part }]]);
    const along: Iterable<readonly [string, LivePart | null]> = this._move
      ? goingWith(this.ctx.state.layers, id).masks.map(layer => [layer.id, { key: part.key, region: null, offset: this._move!.by }] as const)
      : [...this._masksAlong].map(([id, companion]) => [id, companion.live(exact)] as const);
    for (const [id, mask] of along) if (mask) parts.set(id, { ...parts.get(id), mask });
    return { of: layer => parts.get(layer.id) ?? null };
  }

  private _livePart(exact = false): LivePart | null {
    if (!this._edited() || this._together) return null;
    if (this._move) return this._move.from && this._liveMove(this._move, this._move.from);
    if (this._transformManager) return this._liveFloat(this._transformManager, exact);
    if (this._textEditing) return this.hasPendingText() ? this._liveText() : null;
    if (this._apart) return this._liveApart();
    if (this._gradient) return this._gradient.held && this._liveGradient(this._gradient, this._gradient.held);
    if (!this._drawing) return null;
    const { activeTool } = this.ctx.state;
    return isShapeTool(activeTool) && this._shapeDrawn ? this._liveShape(this._shapeDrawn) : this._liveStroke();
  }

  /** The stroke under way, laid by the call its commit makes. */
  private _liveStroke(): LivePart | null {
    const preview = this._engine.getStrokePreview(), bounds = preview?.bounds;
    if (!preview || !bounds) return null;
    const { eraser, limit } = preview, stroke = preview.canvas as HTMLCanvasElement, { relaid } = this._engine;
    return {
      key: 'stroke', region: relaid ? this._engine.touched() : [bounds], fresh: () => this._takeStamped('picture'), relaid, reads: blendsInMemory(preview),
      draw: (ctx, rect) => {
        const r = intersectRect(rect, bounds);
        if (!r) return;
        const color = eraser ? null : preview.color;
        paintStroke(ctx, color === null && !limit ? stroke : this._tintStrokeRegion(stroke, r, color, limit), r, preview, rect);
      },
    };
  }

  private _liveApart(): LivePart | null {
    const bounds = this._apartBounds;
    return bounds && {
      key: 'stroke', region: [bounds], fresh: () => this._takeStamped('picture'), replaces: true,
      draw: ctx => ctx.drawImage(this._workedApart() ?? this._target()!.ctx.canvas, 0, 0),
    };
  }

  /** The gradient that is held, on what was there before the one that is laid. */
  private _liveGradient(work: GradientWork, held: LaidGradient): LivePart {
    const limit = this._limit, page = this._page, isLaid = work.now !== null, { alphaLocked } = this._target()!;
    return {
      key: `gradient ${numberOf(held)}`, region: [limit?.bounds ?? page], replaces: isLaid,
      draw: (ctx, rect, scale) => {
        const at = intersectRect(rect, limit?.bounds ?? page);
        if (isLaid) ctx.drawImage(this._beforeGradient(), 0, 0);
        if (!at) return;
        const last = this._livePainted?.canvas, painted = limit && paintLimited(at, { width: page.w, height: page.h }, limit, on => this._drawHeld(on, held, at), scale, last);
        ctx.save();
        if (alphaLocked) ctx.globalCompositeOperation = 'source-atop';
        if (!limit) this._drawHeld(ctx, held, at);
        else if (painted) {
          // (The canvas is there for the next tile.)
          this._livePainted = { key: '', scale, painted: null, canvas: painted.canvas };
          ctx.drawImage(painted.canvas as HTMLCanvasElement, painted.x, painted.y, painted.canvas.width / scale, painted.canvas.height / scale);
        }
        ctx.restore();
      },
    };
  }

  /** The box round all that has been laid of a stroke that is worked out apart. */
  private get _apartBounds(): PixelRect | null {
    const bending = this._bending;
    return bending ? bending.box : this._engine.getDirtyBounds();
  }

  /** Where the stroke's dabs have been laid that each of those who redo no more than that hasn't been told of yet; another for each stroke. */
  private _stamped = noStamps();

  /**
   * Where the stroke's dabs have been laid since `reader` last asked, but for
   * copies that may overlap in one box: the display, the layer's copy that it
   * is merged on, or the picture of the stack. The engine forgets what it has
   * told, as does Liquify, so nothing else may ask them.
   */
  private _takeStamped(reader: keyof Stamps): PixelRect[] {
    const stamped = this._stamped;
    const laid = this._bending?.takeFresh() ?? this._engine.takePreviewRegions() ?? [this._engine.takePreviewDelta()].filter(r => r !== null);
    for (const key of ['display', 'merged', 'picture'] as const) {
      const all = [...stamped[key], ...laid];
      // One that nobody asks for mustn't grow with the stroke.
      stamped[key] = key !== reader && all.length > MAX_STAMPED ? [all.reduce(unionRect)] : all;
    }
    const mine = stamped[reader];
    stamped[reader] = [];
    return mine;
  }

  /** The layer moved by whole pixels. It is only read elsewhere, unless its canvas already shows it on the way. */
  private _liveMove({ by, shown }: Move, from: HTMLCanvasElement): LivePart {
    const { x, y } = by, moved = { key: `move ${x},${y}`, region: null };
    // (Nor does the layer's mask change on the way.)
    if (this._edited()?.mask || (!shown.x && !shown.y)) return { ...moved, offset: by };
    return { ...moved, replaces: true, draw: ctx => ctx.drawImage(from, x, y) };
  }

  private _liveFloat(tm: TransformManager, exact: boolean): LivePart | null {
    const cut = this._transformContentMode === 'lifted' ? tm.getSourceRect() : undefined, onMask = this._edited()?.mask;
    if (this._isFloatUnmoved()) {
      // The layer has its mask as it was all along.
      if (onMask) return null;
      return { key: 'unmoved', region: [], cut, replaces: true, draw: ctx => ctx.drawImage(this._beforeDrawCanvas!, 0, 0) };
    }
    const page = { x: 0, y: 0, w: this._docWidth, h: this._docHeight };
    const limit = this._floatLimit, bounds = tm.getBounds(), lands = intersectRect(bounds, limit?.bounds ?? page);
    const key = `${this._floatStateKey()}|${exact ? 1 : tm.getPreviewScale()}`;
    const draw = (ctx: Ctx2D) => (exact ? tm.renderTransformed(ctx as CanvasRenderingContext2D, page) : tm.renderTransformed(ctx as CanvasRenderingContext2D));
    const part = this._livePaint(key, [lands, cut], bounds, limit, draw);
    if (onMask) return cut ? { ...part, under: this._maskSurface!.shows } : part;
    return { ...part, cut };
  }

  private _liveShape(shape: DrawnShape): LivePart {
    const { stroke, fill } = this._paint, { useFill } = this.ctx.state, region = this._shapeRegion(shape);
    const corners = shape.quad ?? [this._startPoint!, shape.end];
    const key = [shape.tool, ...corners.flatMap(({ x, y }) => [x, y]), stroke, fill, useFill, this._brushDescriptor.size, this._strokeLimit && this._selectionRevision].join('|');
    return this._livePaint(key, [this._withinLimit(region)].flat(), around(region), this._strokeLimit, ctx => this._drawShape(ctx, shape));
  }

  private _liveText(): LivePart {
    const { stroke } = this._paint, typed = this._typedText(), limit = this._limit;
    const page = { x: 0, y: 0, w: this._docWidth, h: this._docHeight };
    const inked = textBounds(this.previewCanvas.getContext('2d')!, ...typed) ?? page;
    return this._livePaint(
      `${this._textKey()}|${stroke}`, [intersectRect(roundOut(inked), limit?.bounds ?? page)], inked, limit, ctx => drawText(ctx, ...typed, stroke));
  }

  /**
   * What `draw`, the function that commits it, paints within `box`. It is
   * drawn on a canvas of its own, from which the tiles of the picture take
   * their parts: cut into tiles it would come out otherwise along its edges.
   */
  private _livePaint(
    key: string, region: readonly (PixelRect | null | undefined)[], box: PixelRect, limit: MaskLimit | null, draw: (ctx: Ctx2D) => void,
  ): LivePart {
    return {
      key,
      region: region.filter(r => !!r && r.w > 0 && r.h > 0) as PixelRect[],
      draw: (ctx, _, scale) => {
        const last = this._livePainted;
        if (last?.key !== key || last.scale !== scale) {
          const painted = paintLimited(box, { width: this._docWidth, height: this._docHeight }, limit, draw, scale, last?.canvas);
          this._livePainted = { key, scale, painted, canvas: painted?.canvas ?? last?.canvas };
        }
        const painted = this._livePainted!.painted;
        if (painted) ctx.drawImage(painted.canvas as HTMLCanvasElement, painted.x, painted.y, painted.canvas.width / scale, painted.canvas.height / scale);
      },
      drawStrip: (ctx, rect) => {
        const at = intersectRect(rect, box), painted = at && paintLimited(at, { width: this._docWidth, height: this._docHeight }, limit, draw);
        if (painted) ctx.drawImage(painted.canvas as HTMLCanvasElement, painted.x, painted.y);
      },
    };
  }

  /** Has the picture show a shape or text as it is now, which the preview canvas does over flat layers. */
  private _showLive() {
    if (this._showsPicture && (this._livePart()?.key ?? '') !== this._liveShown) this.scheduleComposite(false);
  }

  private _layerStacksKey: { layers: readonly Layer[]; activeIndex: number; revisions: string } | null = null;
  private _layerStackBelow: HTMLCanvasElement | null = null;
  private _layerStackAbove: HTMLCanvasElement | null = null;

  /**
   * The visible layers under and over the active one, each group flattened
   * into one document-size canvas. Source-over is associative, so drawing a
   * flattened group gives what drawing its layers one by one does (up to
   * rounding and resampling). One of fewer than two visible layers has no copy
   * (null) and is drawn as it is, as is one that there is no canvas for.
   *
   * The copies are rebuilt when the layers array, the active layer, the
   * document size or the pixel revision of a layer in them changes. Gestures
   * draw on the active layer before history records anything, which is why
   * it is never in a copy; any other layer's pixels change only with a
   * revision bump (see getLayerRevision) or a new layers array.
   */
  private _layerStacks(
    layers: readonly PixelLayer[],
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

  private _flattenLayers(group: readonly PixelLayer[], reuse: HTMLCanvasElement | null): HTMLCanvasElement | null {
    const visible = group.filter(l => l.visible);
    if (visible.length < 2) {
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
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      freeCanvas(canvas);
      return null;
    }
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
   * Copy `bounds` of a stroke buffer into a scratch canvas, tint it with `color`
   * (not without one: an eraser's coverage, or a buffer that has its colours) and
   * keep what `limit` lets through, as StrokeBufferPool.commit does. Returns the
   * scratch canvas. Work is clipped to `bounds`: outside it the scratch canvas is
   * as earlier regions left it, and transparent where there was none, cleared once
   * when the stroke began.
   */
  private _tintStrokeRegion(
    source: HTMLCanvasElement,
    bounds: { x: number; y: number; w: number; h: number },
    color: string | null,
    limit: MaskLimit | null,
  ): HTMLCanvasElement {
    const w = this._docWidth;
    const h = this._docHeight;
    if (!this._strokeTintCanvas || this._strokeTintCanvas.width !== w || this._strokeTintCanvas.height !== h) {
      this._strokeTintCanvas = document.createElement('canvas');
      this._strokeTintCanvas.width = w;
      this._strokeTintCanvas.height = h;
      this._strokeTintNeedsClear = false; // a fresh canvas is already blank
    }
    const ctx = contextOf(this._strokeTintCanvas);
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
    if (color !== null) tintAlphaMask(ctx, color, w, h);
    ctx.restore();
    limit?.apply(ctx, bounds);

    return this._strokeTintCanvas;
  }

  private _baseCache: HTMLCanvasElement | null = null;
  private _baseCacheKey = '';

  /** The guides that are on, which a child neither sees nor follows. */
  private get _guide(): Guide | null {
    const state = this._ctx.value?.state;
    return state?.guides && !state.childMode ? guideOf(state.guides) : null;
  }

  /** Alt held over the canvas picks colours, which the lines aren't to be in the way of. */
  private _sampleByAlt(on: boolean) {
    if (on === this._altSampling) return;
    this._altSampling = on;
    this._guideOverlay.update();
  }

  /** Whether there is a canvas for their lines, which other tools only hide. */
  private get _showsGuides(): boolean {
    return this._guide !== null && (this.ctx.state.guides.lines || this._guidePoints.editing);
  }

  /** Whether symmetry's lines and those of the guides may show: a tool that goes by them, and nothing else over the page. */
  private get _linesAvailable(): boolean {
    const tool = this._ctx.value?.state?.activeTool;
    return !!tool && usesSymmetry(tool) && !this._transformManager && !this._cropRect && !this._altSampling;
  }

  private get _pageInView(): SymmetryView {
    return { ...this._view, width: this._vw, height: this._vh, docWidth: this._docWidth, docHeight: this._docHeight };
  }

  /** The points and the horizon get handles on the canvas until that is ended (the settings panel's "Edit points"). */
  public editGuidePoints() {
    this.finishWork();
    if (!this._guide || !this._guidePoints.start()) return;
    this._beforeGuidePoints = { view: this._view, width: this._vw, height: this._vh, tool: this.ctx.state.activeTool };
    // Its keys are heard there, and the button that asked is going away.
    focusEditor(this);
  }

  private _guidePointsEnded() {
    const before = this._beforeGuidePoints;
    this._beforeGuidePoints = null;
    if (before) {
      const { view, width, height } = before;
      this._view = { ...view, panX: view.panX + Math.trunc((this._vw - width) / 2), panY: view.panY + Math.trunc((this._vh - height) / 2) };
      this._viewMoved();
      this._dispatchViewportChange();
    }
    this._renderPreview();
    if (this._ctx.value) this.mainCanvas.style.cursor = this._toolCursor();
    // The lines too, once what was put back is there.
    this.requestUpdate();
  }

  private _symmetryTransforms(): SymmetryTransform[] {
    return symmetryTransforms(this.ctx.state.symmetry ?? NO_SYMMETRY, this._docWidth, this._docHeight);
  }

  /** What the guides and the selection's handles on the preview canvas depend on. */
  private get _overlayKey(): string {
    const gradient = this._shownGradient;
    const keys = [this._symmetryOverlay.key, this._selectionTool.key, this._guidePoints.key, gradient ? handlesKey(gradient, this._view, this._gradientSize) : ''];
    return keys.some(key => key) ? keys.join('|') : '';
  }

  /** Empties the preview canvas but for the symmetry guides and the selection's handles, which lie under whatever is drawn on it next. */
  private _clearPreview() {
    const ctx = this.previewCanvas?.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, this._vw, this._vh);
    this.classList.remove('shaping');
    this._cursorDrawn = false;
    this._freeLimitedView();
    this._drawOverlays(ctx);
  }

  private _drawOverlays(ctx: CanvasRenderingContext2D) {
    this._guidesKey = this._overlayKey;
    if (this._symmetryOverlay.key) this._symmetryOverlay.draw(ctx);
    if (this._selectionTool.key) this._selectionTool.draw(ctx);
    if (this._guidePoints.editing) this._guidePoints.draw(ctx);
    const gradient = this._shownGradient;
    if (gradient) drawGradientHandles(ctx, gradient, this._view, this._gradientSize);
  }

  /** Every pan, zoom and resize composites, so this keeps guides, handles and outline on the document through them all. */
  private _syncOverlays() {
    // A float's own overlay replaced the ones on the preview canvas.
    if (this._transformManager) this._guidesKey = '';
    else if (this._overlayKey !== this._guidesKey) this._renderPreview();
    this._placeOnView();
    this._ants.update();
    this._guideOverlay.update();
    this._pick.update();
  }

  /** The symmetry's centre goes where the next press on the canvas is let go (the settings panel's "Move centre"). */
  public placeSymmetryCentre() {
    this._guidePoints.finish();
    this._symmetryOverlay.startPlacing();
    // Its keys are heard there, and the button that asked is going away.
    focusEditor(this);
  }

  /** A key while the guides' points are edited: arrows move the handle used last, Enter keeps all as it is, and Escape puts it back. */
  public onGuidePointsKey(e: KeyboardEvent): boolean {
    const points = this._guidePoints;
    if (!points.editing || e.ctrlKey || e.metaKey || e.altKey) return false;
    const from = e.composedPath()[0];
    if (e.key === 'Escape') {
      if (points.dragging) points.cancelDrag();
      else points.cancel();
      return true;
    }
    if (e.key === 'Enter') {
      // On a button of the bar it presses that.
      if (from instanceof HTMLButtonElement) return false;
      // Still held from pressing "Edit points".
      if (!e.repeat && !points.dragging) points.finish();
      return true;
    }
    const step = this.stepOf(e.key);
    if (!step || from instanceof HTMLInputElement || from instanceof HTMLSelectElement) return false;
    points.nudge(step, e.shiftKey);
    return true;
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
    const step = this.stepOf(e.key);
    if (!step || from instanceof HTMLInputElement || from instanceof HTMLSelectElement) return false;
    const by = e.shiftKey ? 10 : 1;
    overlay.nudge(step.x * by, step.y * by);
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
    ctx: CanvasRenderingContext2D, layers: readonly PixelLayer[], count: number, activeIndex: number,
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
    // The page's box as it lies in the view, from its origin: to the right of that and below, when upright.
    const page = boxUnder({ a: m.a, b: m.b, c: m.c, d: m.d, e: 0, f: 0 }, { x: 0, y: 0, w: this._docWidth, h: this._docHeight });
    const left = Math.floor(page.x), top = Math.floor(page.y);
    if (page.w + page.x - left + phaseX > w || page.h + page.y - top + phaseY > h) return false;
    const key = [count, w, h, m.a, m.b, m.c, m.d, phaseX, phaseY].join(',');
    if (key !== this._baseCacheKey) {
      // For a part of the view all of it would take longer than drawing that.
      if (this._painted.clip) return false;
      const canvas = this._baseCache ??= document.createElement('canvas');
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      const base = canvas.getContext('2d', OPAQUE_VIEW);
      if (!base) return false;
      base.setTransform(1, 0, 0, 1, 0, 0);
      base.fillStyle = '#3a3a3a';
      base.fillRect(0, 0, w, h);
      base.setTransform(m.a, m.b, m.c, m.d, phaseX - left, phaseY - top);
      this._drawCheckerboard(base);
      if (stacks?.below) base.drawImage(stacks.below, 0, 0);
      for (let i = stacks?.below ? activeIndex : 0; i < count; i++) {
        if (i > activeIndex && stacks?.above) break;
        const layer = layers[i];
        if (!layer.visible) continue;
        base.globalAlpha = layer.opacity;
        base.drawImage(layer.canvas, 0, 0);
      }
      base.globalAlpha = 1;
      if (count === layers.length && stacks?.above) base.drawImage(stacks.above, 0, 0);
      this._baseCacheKey = key;
    }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this._baseCache!, dx + left, dy + top);
    ctx.restore();
    return true;
  }

  private _getCheckerboardPattern(ctx: CanvasRenderingContext2D): CanvasPattern | string {
    if (!this._checkerboardPattern) {
      const tile = document.createElement('canvas');
      tile.width = 20;
      tile.height = 20;
      const tileCtx = tile.getContext('2d');
      // Without memory for it, plain for this once.
      if (!tileCtx) return '#ffffff';
      tileCtx.fillStyle = '#ffffff';
      tileCtx.fillRect(0, 0, 20, 20);
      tileCtx.fillStyle = '#e0e0e0';
      tileCtx.fillRect(10, 0, 10, 10);
      tileCtx.fillRect(0, 10, 10, 10);
      this._checkerboardPattern = ctx.createPattern(tile, 'repeat')!;
    }
    return this._checkerboardPattern;
  }

  override willUpdate(changed: Map<string, unknown>) {
    if (changed.has('covered')) this.style.setProperty('--covered', `${this.covered}px`);
    if (changed.has('coveredBelow')) this.style.setProperty('--covered-below', `${this.coveredBelow}px`);
    const layers = this._ctx.value?.state.layers ?? null;
    if (layers && layers !== this._lastLayers) {
      this._lastLayers = layers;
      // Defer composite to after render so the display canvas exists
      if (this.mainCanvas) {
        this.composite();
      }
    }

    // Shown or not, a float's handles go by the tool; so do those of the selection.
    if (this._transformManager && this._ctx.value) this._transformManager.showHandles = this._ctx.value.state.activeTool !== 'move';

    this._syncText();
    this._syncMask();
    this._syncGradient();

    // Update cursor based on active tool. A transform sets its own on pointer
    // moves; ending it requests an update, which restores the tool's.
    if (this.mainCanvas && this._ctx.value && !this._transformManager) {
      this.mainCanvas.style.cursor = this._toolCursor();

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
      // It has no selection for the result to go to.
      if (childMode) this._selectionTool.jobs.cancel();
      this._notifyHistory(false);
    }

    if (this._ctx.value && (childMode || this._ctx.value.imageEditable === false)) this._pick.callOff();
    // Not to be edited here any more: what is only half selected is dropped.
    if (this._ctx.value?.imageEditable === false) {
      this._selectionTool.cancel();
      this._selectionTool.drop();
      this.shadeSelection(false);
    }

    // Symmetry turned off, or the tool changed, while its centre was being placed.
    if (this._symmetryOverlay.placing && !this._symmetryOverlay.visible) this._symmetryOverlay.cancel(true);
    // Other guides now, or none, another tool, or nothing here is to be changed any more.
    if (this._guidePoints.editing && this._ctx.value && (!this._guidePoints.valid || this._ctx.value.state.childMode
      || this._ctx.value.imageEditable === false || this._ctx.value.state.activeTool !== this._beforeGuidePoints?.tool)) this._guidePoints.finish();
    this._renderPreview();
    if (this._ctx.value) {
      this._prepareLimit();
      this._updateUnplaced();
    }
  }

  override updated() {
    this._ants.update();
    this._guideOverlay.update();
    // (Its canvas is there only now.)
    this._pick.update();
    // The bar with their buttons, which they keep off, is there only now.
    if (this._guidePoints.editing && this._overlayKey !== this._guidesKey) this._renderPreview();
    this._placeOnView();
  }

  /**
   * Has the chip and the badge keep off handles and buttons, which they would
   * take the presses of, never under a finger, but once that lifts.
   */
  private _placeOnView() {
    const badge = this.shadowRoot?.querySelector('view-badge');
    if (badge?.show(this._view)) void badge.updateComplete.then(() => this._placeOnView());
    if (this._pointers.size > 0) return;
    const buttons = this._placeActions(), chip = this._placeChip(buttons);
    if (badge && !isUpright(this._view)) this._placeBadge(badge, chip, buttons);
  }

  /** What can be pressed on the canvas. */
  private _grips(): PixelRect[] {
    const crop = this._cropRect ? cropGrips(this._cropRect, this._view, this._selectionTool.touchHandles ? HANDLE_CONFIG_TOUCH.hitRadius : undefined) : [];
    const gradient = this._shownGradient;
    return [...this._selectionTool.grips(), ...this._symmetryOverlay.grips(), ...(this._transformManager?.grips() ?? []), ...crop]
      .map(({ x, y, r }) => ({ x: x - r, y: y - r, w: 2 * r, h: 2 * r })).concat(this._guidePoints.boxes(), gradient ? gradientGrips(gradient, this._view, this._gradientSize) : []);
  }

  /**
   * Has something at a side of the view cover none of `grips`: it goes on from
   * its place at the top, or without `down` at the bottom (`last`), along that side
   * as far as that takes, or stays there where there is no room. Returns where it is.
   */
  private _placeAlong(el: HTMLElement, x: number, down: boolean, grips: readonly PixelRect[], last = this._vh - this.coveredBelow - CHIP_MARGIN - el.offsetHeight): PixelRect {
    const { offsetWidth: w, offsetHeight: h } = el, home = down ? CHIP_MARGIN : last;
    const beside = grips.filter(at => at.x < x + w && at.x + at.w > x);
    let y = home;
    for (let at; (at = beside.find(at => at.y < y + h && at.y + at.h > y)); ) y = down ? at.y + at.h + 1 : at.y - h - 1;
    if (y < CHIP_MARGIN || y > last) y = home;
    el.style.translate = `0 ${y - home}px`;
    return { x, y, w, h };
  }

  /** On a phone from the top down, else from the bottom up. */
  private _placeChip(buttons: PixelRect | null): PixelRect | null {
    const chip = this.shadowRoot?.querySelector<HTMLElement>('.selection-chip'), down = this.ctx.isMobile;
    // (The buttons of a crop are there with it only as a colour is picked.)
    const room = () => this._grips().concat(buttons ?? []);
    const place = (x: number, maxWidth = '') => {
      if (chip!.style.maxWidth !== maxWidth) chip!.style.maxWidth = maxWidth;
      return this._placeAlong(chip!, x, down, room());
    };
    let at = !chip ? null : down ? place((this._vw - this.covered - chip.offsetWidth) / 2)
      // Below the box with the settings of an adjustment the whole side is its.
      : place(CHIP_MARGIN, this.covered ? 'calc(100% - 24px)' : '');
    if (at && !down && this.covered && at.x + at.w > this._vw - this.covered && at.y < this.coveredTo()) at = place(CHIP_MARGIN);
    // One that had to go most of the way up leaves room below it.
    let taken = !at ? 0 : down ? at.y + at.h : at.y > this._vh / 2 ? this._vh - at.y : 0;
    // On a phone these are at the other side.
    if (!down && buttons && buttons.y > this._vh / 2) taken = Math.max(taken, this._vh - buttons.y);
    if (taken !== this._edgeTaken) {
      this._edgeTaken = taken;
      // Heard by drawing-app, whose notices stand clear of it; not part of the host API.
      this.dispatchEvent(new CustomEvent('edge-taken', { detail: { taken } }));
    }
    return at;
  }

  /** At the other end of that side, clear of the chip and a crop's buttons as well. */
  private _placeBadge(badge: HTMLElement, chip: PixelRect | null, buttons: PixelRect | null) {
    const grips = this._grips();
    if (chip) grips.push(chip);
    if (buttons) grips.push(buttons);
    this._placeAlong(badge, CHIP_MARGIN, !this.ctx.isMobile, grips);
  }

  /**
   * The buttons of a crop, of "Move centre", of "Edit points" or of what is
   * open, at the lower edge of the view; those of a gradient above a handle
   * of it that is there, or nobody could take hold of one at the end of a page.
   */
  private _placeActions(): PixelRect | null {
    const buttons = this.shadowRoot?.querySelector<HTMLElement>('.crop-actions');
    if (!buttons) return null;
    const gradient = this._shownGradient, grips = gradient ? gradientGrips(gradient, this._view, this._gradientSize) : [];
    return this._placeAlong(buttons, (this._vw - this.covered - buttons.offsetWidth) / 2, false, grips, buttons.offsetTop);
  }

  /** The cursor of the tool in use, where the pointer is, without a float. */
  private _toolCursor(): string {
    if (this._spaceHeld && !this._panning) return this._modifiers.shift ? TURN_CURSOR : 'grab';
    if (this._pick.on && !this._panning) return 'crosshair';
    if (this._selectionTool.jobs.busy && !this._panning) return 'progress';
    if (this._guidePoints.editing && !this._panning) return this._guidePoints.cursorAt({ x: this._lastPointerScreenX, y: this._lastPointerScreenY });
    switch (this.ctx.state.activeTool) {
      case 'hand': return this._panning ? 'grabbing' : 'grab';
      case 'move': return 'move';
      case 'text': return 'text';
      case 'select': return this._selectionTool.cursorAt({ x: this._lastPointerScreenX, y: this._lastPointerScreenY }, this._modifiers);
      case 'gradient': {
        const laid = this._shownGradient, at = { x: this._lastPointerScreenX, y: this._lastPointerScreenY };
        return this._gradientDrag ? (this._gradientDrag.part === null ? 'crosshair' : 'move') : laid && partAt(laid, this._view, at, this._gradientSize) !== null ? 'move' : 'crosshair';
      }
      default: return 'crosshair';
    }
  }

  override firstUpdated() {
    const view = this._measureView();
    const vw = view?.width ?? 800;
    const vh = view?.height ?? 600;
    this._laidOut = view !== null;
    this._sizeViewCanvases(vw, vh, view?.scale ?? DrawingCanvas._devicePixelRatio());

    // Center document in viewport, shrinking it to fit small screens
    this._view = this._centred({ ...this._view, zoom: Math.max(this._minZoom, Math.min(this._zoom, this._fitZoom())) });

    this._observeSize();

    // White-fill the initial default layer. Safe even when a project will be loaded
    // because Lit guarantees child firstUpdated fires before parent firstUpdated, so
    // this runs before drawing-app._loadProject(). _loadProject replaces the layers
    // array with entirely new Layer objects (new canvases), discarding this default one.
    // For new projects, this provides the expected white background.
    const layerCtx = this._activeLayer()?.canvas.getContext('2d');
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

  /** Device pixels per CSS pixel. */
  private _density = 1;

  /** Sizes the display and preview canvases to the view, at device resolution. */
  private _sizeViewCanvases(width: number, height: number, scale: number) {
    this._density = scale;
    sizeViewCanvas(this.mainCanvas, width, height, scale, true);
    this._turnedFrames.forget();
    sizeViewCanvas(this.previewCanvas, width, height, scale);
    this._guidesKey = '';
  }

  /** `view` with the middle of the page, as it lies there, in the middle. */
  private _centred(view: View): View {
    const { x, y, w, h } = pageBox(view, this._docWidth, this._docHeight), { zoom } = view;
    return onPixels({ ...view, panX: (this._vw - w * zoom) / 2 - x * zoom, panY: (this._vh - h * zoom) / 2 - y * zoom }).view;
  }

  /** Center the document in the viewport */
  public centerDocument() {
    if (!this.mainCanvas) return;
    this._view = this._centred(this._view);
    this._viewMoved(true);
    this._dispatchViewportChange();
  }

  /** What shows the drawing, or things on it, goes by the view as it is now: in the next frame, or at once with `now`. */
  private _viewMoved(now = false) {
    this._transformManager?.updateViewport(this._view);
    if (now) this.composite();
    else this.scheduleComposite(false);
    if (this._textEditing) this._renderTextPreview();
    if (this._cropRect) this._drawCropPreview();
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
    const { dx: restX, dy: restY } = this._restNow();
    const exactX = this._panX + restX + (newWidth - oldWidth) / 2;
    const exactY = this._panY + restY + (newHeight - oldHeight) / 2;
    if (this.isGestureActive()) {
      // Under a finger or a button held, the document stays where it is on the
      // screen, or a drag would carry things off by as much as the layout
      // moves it: the bar may take a second line as a drag lifts pixels. The
      // centre is carried to the next resize too, when that line goes again.
      const { left, top } = this._canvasRectBefore ?? this._getCanvasRect(), rect = this._getCanvasRect(), k = this._clientScale(rect);
      const dx = Math.round((left - rect.left) * k.x), dy = Math.round((top - rect.top) * k.y);
      this._panX += dx;
      this._panY += dy;
      this._panStartOffsetX += dx;
      this._panStartOffsetY += dy;
      this._rest = { view: this._view, dx: exactX - this._panX, dy: exactY - this._panY };
    } else {
      this._rest = onPixels({ ...this._view, panX: exactX, panY: exactY });
      this._view = this._rest.view;
    }
    if (whole) {
      this._wholeView = this._view;
      this._refitOnRelease = true;
    }

    // Pattern is tied to canvas context, must recreate
    this._checkerboardPattern = null;

    this._redrawView(true);
    this._dispatchViewportChange();
  }

  /** What rounding took off the pan, each way in which the view hasn't moved since. */
  private _restNow(): { dx: number; dy: number } {
    const { view, dx, dy } = this._rest, now = this._view;
    const isTurned = view.angle !== now.angle || view.mirrored !== now.mirrored;
    return { dx: isTurned || view.panX !== now.panX ? 0 : dx, dy: isTurned || view.panY !== now.panY ? 0 : dy };
  }

  /** Repaints the display and preview canvases after a resize cleared them. */
  private _redrawView(contentChanged: boolean) {
    this._transformManager?.updateViewport(this._view);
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

  /** Another revision for a layer whose pixels are others within these regions. */
  private _noteEdits(id: string, regions: PixelRect[]) {
    const from = this.getLayerRevision(id), edits = this._recentEdits.get(id) ?? [];
    this._layerRevisions.set(id, (this._layerRevisions.get(id) ?? 0) + 1);
    edits.push({ from, to: this.getLayerRevision(id), regions });
    if (edits.length > MAX_LAYER_PATCHES) edits.shift();
    this._recentEdits.set(id, edits);
  }

  private _bumpLayerRevisions(entry: HistoryEntry) {
    /** Another revision for a layer all of whose pixels may be others. */
    const bump = (id: string) => {
      this._recentEdits.delete(id);
      this._layerRevisions.set(id, (this._layerRevisions.get(id) ?? 0) + 1);
    };
    switch (entry.type) {
      case 'patch': {
        // A mask is known by itself: it is another one for each change.
        if (entry.onMask) break;
        this._noteEdits(entry.layerId, [entry, ...(entry.parts ?? [])].map(p => ({ x: p.x, y: p.y, w: p.after.width, h: p.after.height })));
        break;
      }
      case 'draw':
      case 'transform':
        bump(entry.layerId);
        break;
      case 'move':
        for (const { layerId } of entry.layers) bump(layerId);
        break;
      case 'several':
        for (const step of entry.steps) this._bumpLayerRevisions(step);
        break;
      case 'visibility':
      case 'opacity':
      case 'rename':
      case 'blend-mode':
      case 'alpha-lock':
      case 'reorder':
      case 'props':
      case 'mask':
        break;
      case 'add-layer':
      case 'delete-layer':
      case 'merge':
      case 'stack':
        // Those that come, go or are replaced; the others keep their pixels.
        new Set((entry.type === 'merge' ? [...entry.beforeLayers, ...entry.afterLayers]
          : entry.type === 'stack' ? [...entry.removed, ...entry.added] : [entry.layer]).map(l => l.id)).forEach(bump);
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
  /** Counts the changes of what is selected, for keys of what depends on it. */
  private _selectionRevision = 0;

  public get selection(): Mask | null { return this._selection; }
  /** What is selected, or was before the selection ended; null if nothing has been since the document was opened. */
  public get lastSelection(): Mask | null { return this._lastSelection; }

  /**
   * What is selected as far as anything here shows it or acts on it: nothing
   * in Child Mode, which has no selection. It is there again on leaving that.
   */
  private get _shownSelection(): Mask | null {
    return this._ctx.value?.state.childMode ? null : this._selection;
  }

  private _maskLimit: MaskLimit | null = null;
  /** The selection whose canvas in `_maskLimit` was asked for ahead of its first use. */
  private _limitPreparedFor: Mask | null = null;

  /**
   * What keeps the tools to the selected area. Null with nothing selected,
   * with everything, and in Child Mode: then they work as if there were no
   * selections.
   */
  private get _limit(): MaskLimit | null {
    const mask = this._shownSelection;
    if (!mask || mask.everything) return null;
    if (this._maskLimit) this._maskLimit.update(mask);
    else this._maskLimit = new MaskLimit(mask);
    return this._maskLimit;
  }

  /** Has the limit's canvas ready before a tool that needs it is used, and keeps none for the others. */
  private _prepareLimit() {
    const { activeTool } = this.ctx.state;
    const uses = activeTool === 'pencil' || activeTool === 'eraser' || activeTool === 'text' || activeTool === 'stamp' || isShapeTool(activeTool)
      || this._floatLimit !== null;
    const mask = uses ? this._shownSelection : null;
    // Every time: a command such as Fill may have made one since.
    if (!mask) this._maskLimit?.release();
    if (mask === this._limitPreparedFor) return;
    this._limitPreparedFor = mask;
    if (mask) whenIdle(() => { if (this._limitPreparedFor === mask && this.isConnected) this._limit?.prepare(); });
  }

  /** Its pixels are lifted, or pasted ones are about to end it: the float has its own box. A stamp leaves it showing. */
  private get _floatHidesSelection(): boolean {
    return this._transformManager !== null && this._floatSelection !== 'stay';
  }

  /** What was edited when this was last told about it, `_editing`. */
  private _toldOf = '';

  /** The layer edited, and how: another text whenever paint goes elsewhere, or the canvas shows something else. */
  private get _editing(): string {
    const { activeLayerId, editMask, maskAlone } = this.ctx.state, edited = this._edited();
    return edited?.mask ? `mask ${edited.layer.id} ${editMask} ${maskAlone}` : `layer ${activeLayerId}`;
  }

  /** Follows a change of whether a layer or its mask is edited. */
  private _syncMask() {
    if (!this._ctx.value) return;
    this._selectionTool.hushOld();
    const edited = this._edited(), editing = this._editing, before = this._toldOf;
    if (this._maskSurface && (!edited?.mask || edited.layer.id !== this._surfaceOf)) this._freeSurface();
    if (editing === before) return;
    this._toldOf = editing;
    // (Paint goes to a group's mask all the same, but what moves is all of it.)
    if (edited?.mask) this._selectionTool.status = editedMask(this.ctx.state)!.taken ? `Editing the mask of ${edited.layer.name}` : `Editing ${edited.layer.name} with its mask`;
    // (Of another layer the list says that it is the active one.)
    else if (edited && before.startsWith(`mask ${edited.layer.id} `)) this._selectionTool.status = `Editing ${edited.layer.name}`;
    // It is drawn in another way, or something else is.
    if (this.mainCanvas && (edited?.mask || before.startsWith('mask'))) this.composite();
  }

  /** What the chip says of a mask that paint goes to; null where it goes to none. */
  private get _maskChip(): { text: string; alone?: boolean; off: boolean; back: string | null } | null {
    const state = this._ctx.value?.state, edited = state && editedMask(state);
    if (!edited) return null;
    const { layer, mask, taken } = edited, off = !mask.enabled, name = inShort(layer.name);
    // First of all why the drawing isn't there.
    if (state.maskAlone && taken) return { alone: true, text: this._shownSelection ? 'Mask alone \u00b7 Selection' : `Only the mask of \u201c${name}\u201d`, off: false, back: null };
    return {
      off,
      text: this._shownSelection ? `${off ? 'Mask is off' : 'Mask'} \u00b7 Selection`
        : off ? `Mask of \u201c${name}\u201d is off`
        : layer.kind === 'group' && !taken ? `${name}: paint goes on its mask`
        : `Mask of \u201c${name}\u201d`,
      // An adjustment has nothing else to edit, and of a group it is edited all the same.
      back: layer.kind === 'adjustment' || !taken ? null : layer.kind === 'group' ? 'Whole group' : 'Edit layer',
    };
  }

  /**
   * Whether the chip shows: something is selected, or paint goes to a mask,
   * and no work that has buttons of its own hides that, or there is a message.
   */
  private get _chipShown(): boolean {
    if (!this._ctx.value || this._ctx.value.state.childMode || this._ctx.value.imageEditable === false) return false;
    if (this._pick.on || this._selectionTool.swatch) return true;
    if (this._cropRect || this._symmetryOverlay.placing || this._guidePoints.editing) return false;
    if (this._heldText !== null || this._planeName.text !== null) return true;
    const { message, corners, jobs } = this._selectionTool;
    if (this._floatHidesSelection) return message !== null;
    return message !== null || corners > 0 || jobs.busy || this._shownSelection !== null || this._textAway !== null || this._maskChip !== null;
  }
  /** Whether the chip has more than one button beside what it says, which on a phone go on a line of their own. */
  private get _chipIsLong(): boolean {
    if (this._pick.on) return false;
    const { message, offer, corners, moving, jobs } = this._selectionTool;
    if (offer) return this._shownSelection !== null || message!.length > 40;
    if (message !== null || corners || moving || jobs.busy) return false;
    if (this._unplaced) return this._unplaced !== 'stamp';
    const mask = this._maskChip;
    return mask !== null && +!!mask.alone + +mask.off + +(mask.back !== null) + +(this._shownSelection !== null) > 1;
  }
  /** How much of the view it, or a crop's buttons, take at the side that has the notices, the phone's top and else the bottom, as drawing-app knows. */
  private _edgeTaken = 0;

  /** Works out again what the chip says of text or a stamp outside the selection, after a change of either. */
  private _updateUnplaced() {
    const now = this._findUnplaced(), before = this._unplaced;
    if (now === before) return;
    this._unplaced = now;
    if (now) {
      this._selectionTool.hush();
      this._selectionTool.status = UNPLACED[now];
    }
    // Said again later, it is news again.
    else if (this._selectionTool.status === UNPLACED[before!]) this._selectionTool.status = '';
    this.requestUpdate();
  }

  private _findUnplaced(): keyof typeof UNPLACED | null {
    if (!this._ctx.value) return null;
    if (this._transformManager) {
      const limit = this._floatLimit;
      if (limit && !limit.mask.touches(this._transformManager.getBounds())) return 'stamp';
    } else if (this.hasPendingText()) {
      const limit = this._limit;
      if (!limit) return null;
      const lines = textLineBoxes(this.previewCanvas.getContext('2d')!, ...this._typedText());
      return this._textMissed === this._textKey() || !lines.some(box => limit.mask.touches(box)) ? 'text' : null;
    }
    return this._textAway ? 'away' : null;
  }

  /** Selects what `mask`, of the document's size, covers, as an undo step of its own; null or an empty mask selects nothing. */
  public setSelection(mask: Mask | null) {
    this.longWork?.runWaiting();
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
    this._selectionRevision++;
    if (next) this._lastSelection = next;
    this._selectionTool.selectionChanged(next);
    // A stamp waiting to be put down is cut off elsewhere now, or not at all.
    if (this._transformManager) {
      this.invalidateSamplingBuffer();
      this.scheduleComposite(false);
    }
    this._updateUnplaced();
    // Heard by drawing-app on this element; not part of the host API.
    this.dispatchEvent(new CustomEvent('selection-change'));
  }

  /**
   * The selection as it was on one side of `entry`, just undone or redone;
   * none where that isn't of the document's size: a crop stored without its
   * selection, or a damaged record.
   */
  private _restoreSelection(entry: HistoryEntry, side: 'before' | 'after') {
    const mask = entry.selection ? entry.selection[side] : this._selection;
    const { width, height } = this._documentSizeAt(this._history.indexOf(entry) + (side === 'after' ? 1 : 0));
    this._replaceSelection(mask?.width === width && mask.height === height ? mask : null);
  }

  /** The document's size before the entry at `index` of history, whose crops tell. The context has a new one only after the app's next update. */
  private _documentSizeAt(index: number): { width: number; height: number } {
    let size = { width: this._docWidth, height: this._docHeight };
    for (const [i, entry] of this._history.entries()) {
      if (entry.type !== 'crop') continue;
      if (i >= index) return { width: entry.beforeWidth, height: entry.beforeHeight };
      size = { width: entry.afterWidth, height: entry.afterHeight };
    }
    return size;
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
    for (const surface of [this._beforeDrawBuffer, this._samplingBuffer, this._workCopy, this._strokeTintCanvas]) {
      if (surface && surface !== this._beforeDrawCanvas) surface.width = surface.height = 0;
    }
    // Text that found no place in the other document has none in this one.
    this.discardText();
    this._freeLimitedView();
    this._freeSurface();
    this._stackView.free();
    this._maskLimit?.release();
    this._limitPreparedFor = null;
    this._openStep = null;
    this._endOpen();
    this._histogram = null;
    // The view that was before isn't one of this document.
    this._beforeGuidePoints = null;
    this._guidePoints.finish();
    this._pick.callOff();
    this._history = entries;
    this._historyIndex = Math.max(-1, Math.min(index, entries.length - 1));
    this._replaceSelection(selection);
    // The other document's isn't one to go back to, even at the same size.
    this._lastSelection = this._selection;
    this._selectionTool.reset();
    this.shadeSelection(false);
    this._notifyHistory();
  }

  /**
   * The active layer, or its mask's surface if that is edited, as it was when
   * the current undoable operation began, or null when none is pending. It is
   * a canvas copy rather than an ImageData readback, so starting an operation
   * never stalls on a full-document getImageData; only the region that changed
   * is read back when the history entry is recorded.
   */
  private _beforeDrawCanvas: HTMLCanvasElement | null = null;
  /** Reused backing store for _beforeDrawCanvas. */
  private _beforeDrawBuffer: HTMLCanvasElement | null = null;

  /** Call before a drawing operation starts (pointerdown) */
  private _captureBeforeDraw() {
    const ctx = this._target()?.ctx;
    if (!ctx) return;
    const { width, height } = ctx.canvas;
    let buffer = this._beforeDrawBuffer;
    if (!buffer || buffer.width !== width || buffer.height !== height) {
      buffer = createLayerCanvas(width, height);
      // Before anything is drawn or taken off that this should be able to put back.
      if (!buffer.getContext('2d')) throw new RangeError(`This browser cannot make a canvas of ${width} by ${height} pixels`);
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
    if (ctx === this._maskSurface?.ctx) this._maskSurface.restored();
  }

  /** Has what was drawn on since `_captureBeforeDraw()` as it was, and that operation over. */
  private _putBack() {
    const ctx = this._beforeDrawCanvas && this._target()?.ctx;
    if (ctx) this._restoreBeforeDraw(ctx);
    this._beforeDrawCanvas = null;
  }

  /**
   * Draws on the layer or its mask, with `_captureBeforeDraw()` before or in
   * it, and records that. Where there isn't the memory for all of it, up to
   * the last reading back, everything is as it was, and that is said: null.
   */
  private _orPutBack<T>(draw: () => T): T | null {
    try {
      return draw();
    } catch (err) {
      if (!(err instanceof RangeError)) throw err;
      this._putBack();
      this._noMemory(err);
      return null;
    }
  }

  /**
   * Call after a drawing operation completes (pointerup). Records only the
   * rectangle that changed, not the whole layer. `region` bounds where the
   * operation can have drawn, when the caller knows it, so only that much of
   * the document is read back and compared. `selection` is what the operation
   * did to what is selected, for the same step, and `along` what it does to
   * layers' masks, which they get here. Returns whether there is one. Without
   * the memory for it it throws, with nothing recorded: see `_orPutBack`.
   */
  private _pushDrawHistory(
    force = false, region?: PixelRect | PixelRect[], selection?: SelectionChange, along: ReturnType<typeof movedMasks> = [],
  ): boolean {
    const target = this._beforeDrawCanvas && this._target();
    if (!target || !this._beforeDrawCanvas) return false;
    const { ctx } = target;
    this._takeDrawn(target, region ? [region].flat() : [{ x: 0, y: 0, w: this._docWidth, h: this._docHeight }]);
    const patches = Array.isArray(region)
      ? readTileChanges(this._beforeDrawCanvas.getContext('2d')!, ctx, region)
      : [this._readChangedPatch(ctx, region, false)].filter(p => p !== null);
    const [first, ...parts] = patches;
    if (selection?.before === selection?.after) selection = undefined;
    const patch = first ?? (force && !selection && !along.length ? this._readChangedPatch(ctx, { x: 0, y: 0, w: 1, h: 1 }, true) : null);
    this._beforeDrawCanvas = null;
    const masks = along.map(({ layer, before, after }) => {
      layer.mask = after;
      return { layerId: layer.id, before, after };
    });
    if (patch) this._pushPatches(target, [patch, ...parts], selection, masks);
    else if (masks.length) this._pushHistoryEntry({ ...oneStep([], masks)!, ...(selection ? { selection } : {}) });
    else if (selection) this._pushHistoryEntry({ type: 'selection', selection });
    return patch !== null || masks.length > 0 || selection !== undefined;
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
    if (sparse) return this._withinLimit(sparse);
    const bounds = this._engine.getDirtyBounds();
    if (!bounds) return { x: 0, y: 0, w: 0, h: 0 };
    // Margin for anti-aliased stamp edges.
    const pad = 2;
    return this._withinLimit({ x: bounds.x - pad, y: bounds.y - pad, w: bounds.w + pad * 2, h: bounds.h + pad * 2 });
  }

  /** `region` as far as the stroke or shape under way can change it. */
  private _withinLimit(region: PixelRect | PixelRect[]): PixelRect | PixelRect[] {
    const limit = this._strokeLimit;
    if (!limit) return region;
    if (Array.isArray(region)) return region.map(r => intersectRect(r, limit.bounds)).filter(r => r !== null);
    return intersectRect(region, limit.bounds) ?? { x: 0, y: 0, w: 0, h: 0 };
  }

  /**
   * Ends the brush stroke or shape drag under way: a stroke goes onto its
   * layer and into history (a shape, which only its release draws, is
   * dropped). `force` records a stroke that changed nothing too, but never one
   * under a selection, where that is one beside it. Returns whether there was
   * a stroke.
   */
  private _endStroke(force = false): boolean {
    if (this._smudging) {
      this._endSmudge(this._smudging);
      return true;
    }
    if (this._bending) {
      this._endBending(this._bending);
      return true;
    }
    if (this._gradientDrag) {
      this._endDrag();
      return true;
    }
    const target = this._target(), { _hold: hold, _stroke: stroke } = this;
    const snapped = hold?.finish() ?? null;
    this._dropHold();
    const wasStroke = this._beforeDrawCanvas !== null;
    const region = target ? this._orPutBack(() => this._commitStroke(target.ctx)) ?? undefined : undefined;
    // What couldn't be laid isn't laid with the next.
    if (!region) this._engine.cancel();
    const limit = this._strokeLimit, followed = this._guided?.chosen === true;
    this._dropStroke();
    this._strokePath = this._trace?.end(this._strokeSymmetry) ?? null;
    this._trace = null;
    const recorded = this._orPutBack(() => this._pushDrawHistory(force && !limit, region));
    this._strokePath = null;
    // The picture has all of it but the last dabs.
    if (recorded && target) this._settle(target, { redo: this._takeStamped('picture') });
    if (recorded && region && target) this._hasPainted(target, ...coloursOf(stroke!));
    if (limit && region && recorded === false && !this._engine.landed()) this._selectionTool.say(ONLY_SELECTED);
    // (That it can't be seen comes first.)
    if (snapped && recorded && this._selectionTool.message === null) this._offerAsDrawn(snapped, stroke!, hold!);
    if (followed && recorded && this._selectionTool.message === null) this._tellOfFollowing();
    return wasStroke;
  }

  /** Nothing is being drawn any more. */
  private _dropStroke() {
    this._drawing = this._laysOn = false;
    this._lastPoint = this._startPoint = null;
    this._strokeLimit = this._stroke = this._smudging = null;
    this._guided = this._guidedFigure = null;
    this._planeName.end();
  }

  /** Begins a stroke of the brush, that of a press or the very one there was; false, after saying so, where there is no memory for it. */
  private _beginStroke(stroke: StrokeStart): boolean {
    return this._begin(() => {
      this._captureBeforeDraw();
      return stroke;
    });
  }

  private _begin(start: () => StrokeStart): boolean {
    const begun = this._orPutBack(() => {
      const stroke = this._stroke = start();
      this._trace = this.newTrace?.() ?? null;
      this._engine.begin(stroke.brush, stroke.color, stroke.eraser, this._docWidth, this._docHeight, { ...stroke.options, trace: this._trace });
      return true;
    });
    if (!begun) {
      this._engine.cancel();
      this._dropStroke();
      return false;
    }
    // The tint scratch canvas is only cleared inside the previous stroke's bounds,
    // so wipe it once per stroke before reusing it.
    this._strokeTintNeedsClear = true;
    this._workIsStale = true;
    this._stamped = noStamps();
    return true;
  }

  // --- Smudging and Liquify: a stroke that is worked out apart from its layer, which gets it as it ends ---

  private _smudging: Smudging | null = null;
  /** The presses made while one that was let go of is still being laid; they are played back after that. */
  private _pressesAfter: HeldPress[] = [];
  private _laysOn = false;

  /** Whether one that was let go of is still being laid, a slice a frame. */
  public get laysOn(): boolean { return this._laysOn; }

  /** Whether that goes on as this tool is chosen, which is for the presses to come: one whose presses go the same way. */
  public laysOnWith(tool: ToolType): boolean { return this.laysOn && isStrokeTool(tool); }

  /** The press of Liquify under way. */
  private get _bending(): LiquifyWork | null {
    const work = this._openWork;
    return work instanceof LiquifyWork && work.isPressed ? work : null;
  }

  /** What is under way of that kind, `_workCopy` showing what has come of it. */
  private get _apart(): Smudging | LiquifyWork | null { return this._smudging ?? this._bending; }

  /** Begins one; false, after saying so, where there is no memory for it. */
  private _beginSmudge(target: Target): boolean {
    const { smudge: { size, strength, softness, brushTip: takesTip, finger, allLayers }, brush, stabilizer } = this.ctx.state;
    const soft = softness / 100, mask = this._limit?.mask ?? null, { width, height } = target.ctx.canvas, color = this._paint.stroke;
    const cells = new FilterCells({ width, height });
    return this._begin(() => {
      this._workOn();
      const tiles = new WorkTiles(width, height, (x, y, w, h) => target.ctx.getImageData(x, y, w, h));
      const surface = new SmudgeSurface(tiles, {
        tip: takesTip ? brushTip(brush.tip, size, soft) : roundTip(size, soft), size, strength: strength / 100, finger: finger ? color : null,
        // (A mask is smudged in its own greys: the drawing is something else.)
        seen: allLayers && !target.mask ? new WorkTiles(width, height, (x, y, w, h) => this._readSeen({ x, y, w, h }, cells)) : null,
        mask, alphaLocked: target.alphaLocked,
      });
      this._smudging = { surface, mask, finger, allLayers };
      return {
        brush: smudgeBrush(size, soft, takesTip ? brush.tip : getDefaultDescriptor().tip), color, eraser: false,
        options: { surface, stabilizerMs: stabilizerTimeConstant(stabilizer), symmetry: this._strokeSymmetry, viewScale: this._screenScale() },
      };
    });
  }

  /** Part of a tile of the drawing as it is seen, without what is under way. `cells`: what far filters see of that. */
  private _readSeen(rect: PixelRect, cells: FilterCells): ImageData {
    const made = takeSurface(rect, 'read'), { ctx } = made, flat = this._flat();
    ctx.save();
    try {
      if (flat) this._drawFlat(ctx, rect, flat);
      else {
        ctx.translate(-rect.x, -rect.y);
        this._stackView.drawPart(ctx, rect, this.ctx.state.layers, null, cells);
      }
      return ctx.getImageData(0, 0, rect.w, rect.h);
    } finally {
      ctx.restore();
      giveSurface(made);
    }
  }

  /** Lays what waits of the stroke for about `ms`, and gives whether any is left. Without the memory for it the stroke is off. */
  private _layDabs(ms: number): boolean {
    try {
      return this._bending ? this._bending.lay(ms) : this._engine.layWaiting(ms);
    } catch (err) {
      if (!(err instanceof RangeError)) throw err;
      this._callOffStroke();
      this._noMemory(err);
      return false;
    }
  }

  /** The layer or mask as such a stroke has it by now; null without one, or where a frame has no memory for that. */
  private _workedApart(): HTMLCanvasElement | null {
    const { _smudging: smudging, _bending: bending } = this;
    if (!smudging && !bending) return null;
    return this._ifRoom(() => {
      const ctx = this._workOn(), isStale = this._workIsStale;
      let parts = this._takeStamped('merged');
      if (isStale) {
        ctx.clearRect(0, 0, this._docWidth, this._docHeight);
        ctx.drawImage(this._target()!.ctx.canvas, 0, 0);
        this._workIsStale = false;
        this._workHolds = bending;
        parts = bending ? [bending.box].filter(box => box !== null) : this._engine.touched();
      }
      if (bending) bending.put(ctx, parts);
      else smudging!.surface.tiles.put(ctx, parts, smudging!.mask);
      return ctx.canvas;
    });
  }

  /**
   * The pointer is let go of: what still waits is laid, at once if that is
   * soon done, else a slice a frame under a sign. Until then the stroke counts
   * as under way, though it belongs to no pointer any more.
   */
  private _letGoOfApart(apart: Smudging | LiquifyWork) {
    if (this._smudging) this._engine.endPath();
    // (From here on a pointer only passes over it.)
    this._lastPoint = null;
    const isLeft = this._layDabs(LET_GO_MS);
    if (this._apart !== apart) return;
    if (!isLeft || !this.longWork) {
      this._endStroke();
      this.composite();
      return;
    }
    this._laysOn = true;
    // There is something for Undo to call off, and that isn't saved.
    this._notifyHistory(false);
    let shown = performance.now();
    this.longWork.goOn(this._bending ? BENDING : DRAWING, {
      go: ms => {
        const isLeft = this._layDabs(ms), now = performance.now();
        if (ms !== Infinity && now - shown >= GROWS_MS) {
          this._composite(false);
          shown = now;
        }
        return isLeft;
      },
      end: isCut => {
        // (There may have been no memory for the rest.)
        if (this._apart === apart) {
          if (isCut) this._dropWaiting();
          this._endStroke();
          this.composite();
        }
        this._endOfToolBefore();
        if (isCut) this._dropPressesAfter();
        // One of them may be a stroke that goes on in turn.
        while (this._pressesAfter.length && !this.laysOn) this._playBack(this._pressesAfter.shift()!);
      },
    });
  }

  /** What Liquify has open ends where another tool was chosen while its last press was being laid. */
  private _endOfToolBefore() {
    if (!this.laysOn && this._openWork && !this.keepsOpen(this.ctx.state.activeTool)) this.recordOpenStep();
  }

  private _dropPressesAfter() {
    for (const press of this._pressesAfter) this._dropHeld(press);
    this._pressesAfter = [];
  }

  /** The page is going away: what isn't laid yet of a stroke that is still held, isn't any more. */
  public cutStroke() {
    if (this._apart) this._dropWaiting();
  }

  private _dropWaiting() {
    if (this._bending) this._bending.dropWaiting();
    else this._engine.dropWaiting();
  }

  /** Calls off a stroke that is still being laid, with the presses that wait for it; false where there is none. */
  public callOffLaying(): boolean {
    if (!this.laysOn) return false;
    this.longWork!.callOff();
    this._dropPressesAfter();
    this._callOffStroke();
    this._endOfToolBefore();
    return true;
  }

  /** Puts what the smudge has come to on its layer or mask, with what still waits of it, and records it. */
  private _endSmudge({ surface, mask, finger, allLayers }: Smudging) {
    const { laysOn } = this, target = this._target(), stroke = this._stroke!, followed = this._guided?.chosen === true;
    const changes = target && this._orPutBack(() => {
      this._engine.commit(target.ctx);
      return surface.tiles.changes(mask);
    });
    if (!changes) this._engine.cancel();
    this._strokePath = this._trace?.end(this._strokeSymmetry) ?? null;
    this._trace = null;
    this._dropStroke();
    const recorded = changes?.length ? this._orPutBack(() => {
      this._layPatches(target!, changes);
      return true;
    }) : null;
    this._strokePath = null;
    if (recorded) {
      // The picture has all of it but the last dabs.
      this._settle(target!, { redo: this._takeStamped('picture') });
      this._hasPainted(target!, ...(finger ? [stroke.color] : []));
      if (followed && this._selectionTool.message === null) this._tellOfFollowing();
      return;
    }
    if (laysOn) this._notifyHistory(false);
    if (changes?.length !== 0) return;
    if (surface.landed === false) this._selectionTool.say(ONLY_SELECTED);
    else if (surface.hasMoved) this._sayNothingToSmudge(target!, surface.tiles.laid(), allLayers);
  }

  /** Says that there was nothing to smear in `parts`, and where that is because the paint is on other layers, offers to pick it up from those. */
  private _sayNothingToSmudge(target: Target, parts: readonly PixelRect[], allLayers: boolean) {
    if (!parts.length) return;
    const cells = new FilterCells(target.ctx.canvas), isOneColour = ({ data }: ImageData) => {
      const pixels = new Uint32Array(data.buffer);
      return pixels.every(pixel => pixel === pixels[0]);
    };
    const isElsewhere = !target.mask && !target.alphaLocked && !allLayers && this._ifRoom(() => (
      parts.every(({ x, y, w, h }) => new Uint32Array(target.ctx.getImageData(x, y, w, h).data.buffer).every(pixel => pixel === 0))
        && parts.some(part => !isOneColour(this._readSeen(part, cells)))
    ));
    const run = () => {
      this._selectionTool.say('Smudge picks up from all layers now');
      this.ctx.setSmudge({ allLayers: true });
    };
    this._selectionTool.say(NOTHING_TO_SMUDGE, isElsewhere ? { offer: { of: 'Smudge', label: 'All layers', run } } : {});
  }

  /** The stroke or shape under way is gone, and its layer as it was. */
  private _callOffStroke() {
    const { laysOn } = this;
    this._stopAirbrush();
    this._dropHold();
    this._engine.cancel();
    this._trace = null;
    if (!this._drawing) return;
    this._dropBending();
    this._dropDrag();
    this._dropStroke();
    this._putBack();
    // Clear shape preview
    this._clearPreview();
    if (laysOn) this._notifyHistory(false);
    this.composite();
  }

  // --- Liquify ---

  /** Up to when a press that time bends for has done that; null while it doesn't, as another window has the keyboard. */
  private _bentUntil: number | null = null;

  /** Begins a press, in the work that is open or with it; false, after saying so, where there is no memory for it. */
  private _beginBending(target: Target, e: PointerEvent, { x, y }: Point): boolean {
    const { way, size, strength } = this.ctx.state.liquify;
    const begun = this._orPutBack(() => {
      this._workOn();
      // (Of a slider that another finger holds, say, whose step this one would take the place of.)
      if (!(this._openWork instanceof LiquifyWork)) this.recordOpenStep();
      // Whatever it is on is what is edited: another layer would have ended it.
      const open = this._openWork, work = open instanceof LiquifyWork ? open : new LiquifyWork({
        width: this._docWidth, height: this._docHeight, read: (...rect) => this._target()!.ctx.getImageData(...rect),
        selection: this._limit?.mask ?? null, alphaLocked: target.alphaLocked,
      });
      work.begin({ way: wayOfPress(way, { altKey: e.altKey, mirrored: this._view.mirrored }), size, strength: strength / 100, symmetry: this._strokeSymmetry }, { x, y, pressure: normalizePointerPressure(e) });
      if (work !== open) {
        this._openWork = work;
        this._openMask = target.mask;
      }
      return true;
    });
    if (!begun) {
      this._dropStroke();
      return false;
    }
    this._workIsStale ||= this._workHolds !== this._openWork;
    this._stamped = noStamps();
    this._bentUntil = e.timeStamp;
    return true;
  }

  /** Lets time go by for the press under way, and says whether it bends for that. */
  private _passTime(now: number): boolean {
    const bending = this._bending;
    if (!bending?.goesByTime || this._bentUntil === null) return false;
    bending.pass(now - this._bentUntil);
    this._bentUntil = now;
    return true;
  }

  /** The press is let go of: what has come of it goes on the layer or mask. */
  private _endBending(work: LiquifyWork) {
    const { laysOn } = this, isDone = this._changeOpen(work, () => work.release());
    if (isDone) {
      if (this._openStep) this._sayIfUnseen(this._edited()!);
      return;
    }
    // (Null: there wasn't the memory for it.)
    const missed = isDone === false ? this._orPutBack(() => work.missed) : null;
    this._dropBending();
    this._dropStroke();
    if (missed) this._selectionTool.say(missed === 'unselected' ? ONLY_SELECTED : NOTHING_TO_BEND);
    if (laysOn) this._notifyHistory(false);
  }

  /** A press of which nothing is kept, and what was open for that alone. */
  private _dropBending() {
    const work = this._bending;
    if (!work) return;
    work.drop();
    this._workHolds = null;
    if (!work.canUndo && !work.canRedo) this._openWork = this._openMask = null;
  }

  // --- Open work: what a tool leaves open on a layer or a mask, to be gone on with ---

  /** That, whose result is on the layer, and `_openStep` with it; it may have come to nothing, or been undone. */
  private _openWork: OpenWork | null = null;
  /** The mask that it is on, as that was before. */
  private _openMask: LayerMask | null = null;

  /** What is left open, but for a press that has only begun it. */
  private get _isOpen(): boolean { return this._openWork !== null && (this._openWork.canUndo || this._openWork.canRedo); }

  /** Whether there is work left open that can be gone on with after a while with this tool. */
  public keepsOpen(tool: ToolType): boolean { return this._openWork !== null && (tool === 'hand' || tool === this._openWork.tool); }

  /**
   * The one way in which its result changes: what `make` gives goes on the
   * layer or mask, and the held step is another. Returns whether there is such
   * a change; null where there isn't the memory for it, which is said, with
   * everything as it was.
   */
  private _changeOpen(work: OpenWork, make: () => OpenChange | null): boolean | null {
    const target = this._target();
    if (!target) return null;
    const { layer, mask, ctx } = target;
    let change: OpenChange | null = null;
    const put = (on: CanvasRenderingContext2D, side: 'before' | 'after') => {
      for (const { x, y, rect, ...images } of change!.parts) on.putImageData(images[side], x, y, rect.x - x, rect.y - y, rect.w, rect.h);
    };
    try {
      change = make();
      if (!change) return false;
      put(ctx, 'after');
      this._takeDrawn(target, change.parts.map(({ rect }) => rect));
    } catch (err) {
      if (!(err instanceof RangeError)) throw err;
      if (change) {
        put(ctx, 'before');
        this._maskSurface?.restored();
      }
      this._noMemory(err);
      return null;
    }
    // (What was shown of a gradient was hardly more than a sketch of it.)
    const redo = this._bending ? this._takeStamped('picture') : this._gradient?.held ? [this._limit?.bounds ?? this._page] : [], { parts, patches } = change;
    if (this._workHolds === work && !this._workIsStale && work !== this._gradient) put(contextOf(this._workCopy!), 'after');
    change.done();
    this._dropStroke();
    if (!mask) this._noteEdits(layer.id, parts.map(({ rect }) => rect));
    else if (patches.length) this._keepMask(target);
    else {
      // The very one again, which may be stored.
      this._maskSurface!.sync(this._openMask!.mask);
      layer.mask = this._openMask!;
    }
    const step = this._openStep = patches.length ? patchStep(target, patches) : null;
    if (step) noteStep(step, work);
    if (!work.canRedo) work.newest = step;
    this._settle(target, { redo });
    this._selectionTool.hush();
    // Heard by drawing-app on this element, which stores it; not part of the host API.
    this.dispatchEvent(new Event('open-step'));
    this._notifyHistory(false);
    this.requestUpdate();
    this.composite();
    return true;
  }

  /** Has Undo or Redo go through its single changes. False where Undo is for the drawing's last step. */
  private _stepOpen(way: 'undo' | 'redo'): boolean {
    const work = this._openWork;
    if (!work) return false;
    if (this._bending || this._gradientDrag) {
      if (way === 'undo') this._callOffStroke();
      else this._endStroke();
      return true;
    }
    this._layHeld();
    // (There is nothing that Redo could do but end it, and with it the steps it is for.)
    if (!(way === 'undo' ? work.canUndo : work.canRedo)) return way === 'redo';
    this._soon(way === 'undo' ? 'Undoing\u2026' : 'Redoing\u2026', () => {
      if (this._changeOpen(work, () => work[way]())) this._tellOfGradient();
    }, work.pixels(way));
    return true;
  }

  public get hasOpenWork(): boolean { return this._openWork !== null; }

  /** Keeps it, as one step. */
  public acceptOpenWork() {
    this.longWork?.runWaiting();
    const work = this._openWork, before = this._history[this._historyIndex];
    this.recordOpenStep();
    if (!work || this._history[this._historyIndex] === before) return;
    // The row that spoke of it is gone, and the page looks as it did. (Said twice in a row, it has to be another text.)
    const said = `${toolLabels[work.tool]} kept`;
    this.announce(this._selectionTool.status === said ? `${said}\u00a0` : said);
  }

  /** Calls it off, or no more than the press under way. For a while it can be brought back. */
  public cancelOpenWork() {
    this.longWork?.runWaiting();
    const work = this._openWork, wasDragged = this._bending !== null || this._gradientDrag !== null;
    if (wasDragged) this._callOffStroke();
    else if (work) {
      if (!this._changeOpen(work, () => work.cancel())) return;
      this._endOpen();
      this._notifyHistory(false);
      const label = toolLabels[work.tool];
      this._selectionTool.say(`${label} called off`, { offer: { of: label, label: 'Bring back', run: () => this._bringBack(work) }, ms: BRING_BACK_MS });
    }
  }

  private _bringBack(work: OpenWork) {
    // (Of a slider that is still held by a key.)
    this.recordOpenStep();
    if (this.ctx.state.activeTool !== work.tool) this.ctx.setTool(work.tool);
    this._openWork = work;
    this._openMask = this._edited()?.mask ?? null;
    if (this._changeOpen(work, () => work.resume())) this._tellOfGradient();
    else this._endOpen();
  }

  private _resetOpenWork() {
    this.longWork?.runWaiting();
    const work = this._openWork;
    if (work?.reset) this._changeOpen(work, () => work.reset!());
  }

  /** It is over, and nothing is held of it. */
  private _endOpen() {
    this._openWork = this._openMask = this._workHolds = this._gradientDrag = this._gradientSet = null;
    this._gradientPreview.free();
    this.requestUpdate();
  }

  // --- Gradients ---

  /** Whether a control is held that sets the gradient. */
  @property({ attribute: false }) setsGradient = false;
  /** An arrow key is, that moves one of its ends. */
  private _nudgesGradient = false;
  private _gradientDrag: GradientDrag | null = null;
  /** What the bar had it set to when that was looked at last. */
  private _gradientSet: Omit<LaidGradient, 'line'> | null = null;
  /** Its handles are for what pressed last. */
  private _gradientSize: GradientSize = 'mouse';
  private _gradientPreview = new GradientPreview();

  private get _gradient(): GradientWork | null {
    return this._openWork instanceof GradientWork ? this._openWork : null;
  }

  /** The one whose handles are on the canvas. */
  private get _shownGradient(): LaidGradient | null {
    return this._ctx.value?.state.activeTool === 'gradient' && !this._pick.on ? this._gradient?.shown ?? null : null;
  }

  private get _page(): PixelRect { return { x: 0, y: 0, w: this._docWidth, h: this._docHeight }; }

  /** All that a gradient is but its line, as it is set. */
  private get _gradientSettings(): Omit<LaidGradient, 'line'> {
    const { state } = this.ctx;
    return { ...state.gradient, paint: gradientPaint(state) };
  }

  /** Nothing is laid yet, but it is open from here on. */
  private _openGradient(target: Target): GradientWork {
    // (As with Liquify, a slider's.)
    if (!this._gradient) this.recordOpenStep();
    const work = this._gradient ?? new GradientWork({
      width: this._docWidth, height: this._docHeight, read: (...rect) => this._target()!.ctx.getImageData(...rect),
      selection: this._limit?.mask ?? null, alphaLocked: target.alphaLocked, isMask: target.mask !== null,
    });
    if (work !== this._openWork) {
      this._openWork = work;
      this._openMask = target.mask;
    }
    this._gradientSet = this._gradientSettings;
    return work;
  }

  /** A press takes hold of a part of the gradient that is there, or begins another. */
  private _takeHold(target: Target, e: PointerEvent, p: Point) {
    this._layHeld();
    const { now } = this._openGradient(target), size = this._gradientSize = e.pointerType === 'touch' ? 'touch' : 'mouse';
    const part = now && partAt(now, this._view, this._clientToView(e.clientX, e.clientY), size);
    this._gradientDrag = new GradientDrag(part, p, now, this._gradientSettings, clickSlop(e.pointerType));
    if (typeof part === 'number') this.ctx.setGradient({}, part);
    this._renderPreview();
  }

  /** Shows the gradient as the drag has it by now. */
  private _followDrag() {
    const drag = this._gradientDrag, work = this._gradient;
    if (!drag || !work) return;
    const { laid = null, stop } = drag.shown(this._regular.on, this._view) ?? {};
    if (laid === work.held) return;
    work.held = laid;
    // The bar has its stops, too.
    if (laid && stop !== undefined) this.ctx.setGradient({ stops: laid.stops }, stop);
    this._renderPreview();
    this.scheduleComposite(false);
  }

  /** The drag is let go of: what has come of it is laid. */
  private _endDrag() {
    const isClick = this._gradientDrag?.part === null && !this._gradient?.held;
    this._gradientDrag = null;
    if (!this._layHeld()) this._dropStroke();
    this._dropNothing();
    if (isClick && !this._gradient) this._selectionTool.say(ASKS_FOR_DRAG);
  }

  /** The drag is taken back. */
  private _dropDrag() {
    const drag = this._gradientDrag, work = this._gradient;
    this._gradientDrag = null;
    if (!drag || !work) return;
    work.held = null;
    if (typeof drag.part === 'number') this.ctx.setGradient({ stops: drag.was!.stops }, drag.part);
    this._dropNothing();
  }

  /** What was opened for a press of which nothing came is open no more. */
  private _dropNothing() {
    const work = this._gradient;
    if (work && !work.canUndo && !work.canRedo) this._endOpen();
  }

  /** Lays the gradient as it is shown, if anything of it is held. Returns whether there was such a change. */
  private _layHeld(): boolean {
    const work = this._gradient, held = work?.held;
    if (!work || !held || this._gradientDrag) return false;
    this._nudgesGradient = false;
    const isLaid = this._changeOpen(work, () => work.lay(held));
    if (isLaid) {
      const { layer, alphaLocked } = this._target()!;
      if (this._openStep) this._sayIfUnseen(this._edited()!);
      else if (alphaLocked && work.wasEmpty) this._selectionTool.say(`The transparent pixels of \u201c${layer.name}\u201d are locked, and there are no others here`);
      return true;
    }
    // It lies like that already, or there wasn't the memory for it.
    work.held = null;
    if (isLaid === null) this._tellOfGradient();
    this._renderPreview();
    this.scheduleComposite(false);
    return false;
  }

  /** Has the bar set to the gradient that is laid by now, after Undo, say. */
  private _tellOfGradient() {
    const now = this._gradient?.now;
    if (!now) return;
    const { kind, stops, reverse, opacity, paint: { stroke, fill } } = now, set = this._gradientSettings.paint;
    this.ctx.setGradient({ kind, stops, reverse, opacity });
    const [isStroke, isFill] = [uses(stops, 'stroke') && set.stroke !== stroke, uses(stops, 'fill') && set.fill !== fill];
    if (this._edited()?.mask) {
      if (isStroke || isFill) this.ctx.setMaskColor(isStroke ? stroke : oppositeGrey(fill));
      return;
    }
    if (isStroke) this.ctx.setStrokeColor(stroke);
    if (isFill) this.ctx.setFillColor(fill);
  }

  /** What is set otherwise by now shows on the gradient that is open, and is laid once no control is held any more. */
  private _syncGradient() {
    const work = this._gradient, was = this._gradientSet;
    // (After a drag it is looked at again.)
    if (!work || this._gradientDrag || !this._ctx.value) return;
    const set = this._gradientSettings, { shown } = work;
    this._gradientSet = set;
    if (shown && was) {
      const { line } = shown, to = { ...set, line };
      if (!sameLaid(to, { ...was, line }) && !sameLaid(to, shown)) {
        work.held = to;
        this.scheduleComposite(false);
      }
    }
    if (work.held && !this.setsGradient && !this._nudgesGradient && !this.longWork?.waiting) this._soon(LAYING, () => { this._layHeld(); }, work.size);
  }

  /** Lays one from the top to the bottom of what is selected, or of the page. */
  public layGradient() {
    if (this._openWork || this.isGestureActive()) return;
    const target = this._targetToChange({ paints: true });
    if (!target) return;
    const { x, y, w, h } = this._limit?.bounds ?? this._page, middle = x + w / 2, work = this._openGradient(target);
    // (What is that low has it from side to side.)
    const line = h >= MIN_LENGTH ? { from: { x: middle, y }, to: { x: middle, y: y + h } } : { from: { x, y: y + h / 2 }, to: { x: x + Math.max(w, MIN_LENGTH), y: y + h / 2 } };
    work.held = { ...this._gradientSettings, line };
    this.composite();
    this._soon(LAYING, () => {
      this._layHeld();
      this._dropNothing();
    }, work.size);
  }

  /** The arrow keys move the end whose button has the focus, for as long as one is held as one change. */
  private _onEndKey = (e: KeyboardEvent) => {
    // Pressing one does nothing, so Enter keeps the gradient, as Done says it does.
    if (e.key === 'Enter') passOn(e);
    const work = this._gradient, by = nudgeForKey(e, this._view), { end } = (e.currentTarget as HTMLElement).dataset as { end: 'from' | 'to' };
    if (!work?.shown || !by) return;
    e.preventDefault();
    // Nor is it to move what is selected.
    e.stopPropagation();
    this.longWork?.runWaiting();
    if (this.isGestureActive()) return;
    const { line } = work.shown, { x, y } = line[end], moved = { ...line, [end]: { x: x + by.x, y: y + by.y } };
    if (lengthOf(moved) < MIN_LENGTH) return;
    this._nudgesGradient = true;
    work.held = { ...work.shown, line: moved };
    this._renderPreview();
    this.scheduleComposite(false);
  };

  private _onEndKeyUp = (e: Event) => {
    const work = this._gradient, { end, name } = (e.currentTarget as HTMLElement).dataset as { end: 'from' | 'to'; name: string };
    if (!this._nudgesGradient || !work?.held) return;
    const { x, y } = work.held.line[end];
    this.announce(`${name} at ${Math.round(x)}, ${Math.round(y)}`);
    this._soon(LAYING, () => { this._layHeld(); }, work.size);
  };

  /** The layer or mask as it was before the gradient that is laid, if one is. */
  private _beforeGradient(): HTMLCanvasElement {
    const work = this._gradient!, { canvas } = this._target()!.ctx;
    if (!work.now) return canvas;
    const ctx = this._workOn();
    if (this._workIsStale || this._workHolds !== work) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(canvas, 0, 0);
      work.putBefore(ctx);
      this._workIsStale = false;
      this._workHolds = work;
    }
    return ctx.canvas;
  }

  /** Draws the gradient that is held within a part of the page, without anything that limits it. */
  private _drawHeld(ctx: Ctx2D, held: LaidGradient, rect: PixelRect) {
    this._gradientPreview.draw(ctx, () => gradientOf(held, this._edited()?.mask !== null), held, rect, {
      all: this._limit?.bounds ?? this._page, seen: this._pageShown(this._painted), finest: 1 / (this._zoom * this._density),
    });
  }

  /** The same on the display, right after its layer, as it will be laid there. */
  private _drawHeldInView(ctx: CanvasRenderingContext2D, held: LaidGradient) {
    const limit = this._limit, seen = this._pageShown(this._painted), rect = limit ? intersectRect(seen, limit.bounds) : seen;
    if (!rect) return;
    ctx.save();
    if (this._target()!.alphaLocked) ctx.globalCompositeOperation = 'source-atop';
    if (limit) this._drawLimitedInView(ctx, rect, limit, on => this._drawHeld(on, held, rect));
    else this._drawHeld(ctx, held, rect);
    ctx.restore();
  }

  /** Its colours count as painted with once it is kept, but for those that come with a gradient that is always there. */
  private _hasLaid({ stops, paint }: LaidGradient) {
    const isOurs = GRADIENTS.some(preset => sameStops(preset.stops, stops));
    const own = stops.filter(({ colour, alpha }) => alpha > 0 && (!isOurs || colour === 'stroke' || colour === 'fill'));
    this._tellPainted([...new Set(own.map(stop => hexOfStop(stop, paint)))]);
  }

  /** Where the pen is on the page, and how it is held. */
  private _sampleOf(e: PointerEvent, { x, y } = this._getDocPoint(e)): PathPoint {
    return { x, y, pressure: normalizePointerPressure(e), timestamp: e.timeStamp, ...penOnPage(e, this._view) };
  }

  private _strokeTo({ x, y, pressure, timestamp, ...pen }: PathPoint) {
    this._engine.stroke(x, y, pressure, this._stroke!.brush.ink.wetness > 0 ? this._target()?.ctx : undefined, timestamp, pen);
  }

  /** Pixels of the screen per pixel of the document, through a host's CSS zoom too. */
  private _screenScale(): number {
    return this._zoom / this._clientScale(this._getCanvasRect()).x;
  }

  /** Has the stroke that has just begun snap to a figure if it is held at its end. */
  private _watchHold({ pointerType }: PointerEvent) {
    this._dropHold();
    // Holding an airbrush builds up paint, a child hasn't asked for anything, and along a guide a stroke is a clean line as it is.
    if (!this._ctx.value?.gestures?.snap || this.ctx.state.childMode || this._engine.airbrushActive || this._guided) return;
    this._hold = new HoldToSnap({
      scale: () => this._screenScale(),
      regular: () => this._regular.on,
      drawing: () => !this._altSampling,
      lay: (path, work) => {
        this._trace = this.newTrace?.() ?? null;
        return this._engine.relay(path, this._trace, work);
      },
      layOn: work => this._engine.layOn(work),
      redraw: samples => {
        this._trace = this.newTrace?.() ?? null;
        this._engine.restart(this._trace);
        for (const p of samples) this._strokeTo(p);
      },
      show: () => this._composite(false),
      drawLine: () => this._renderPreview(),
      say: () => this._sayHeld(),
    }, pointerType === 'touch' || pointerType === 'pen' ? pointerType : 'mouse');
  }

  private _dropHold() {
    this._hold?.drop();
    this._hold = null;
    this._sayHeld();
  }

  private _sayHeld() {
    const text = this._hold?.text ?? null;
    if (text === this._heldText) return;
    this._sayStatus(text, this._heldText);
    this._heldText = text;
  }

  /** Tells screen readers `text`, or null that what they were told is over, so that it is news again another time. */
  private _sayStatus(text: string | null, before: string | null) {
    if (this._selectionTool.status === before) this._selectionTool.status = '';
    if (text) this._selectionTool.status = text;
    this.requestUpdate();
  }

  /** Escape, while a figure is held: the stroke is as it was drawn. Returns whether there was one. */
  public callOffSnap(): boolean {
    const hold = this._hold;
    if (!hold?.held) return false;
    this._soon(DRAWING, () => hold.callOff(), hold.isLong ? LONG : 0);
    return true;
  }

  /** Says what a stroke has become, with the way back to what it was. */
  private _offerAsDrawn(shape: CleanShape, stroke: StrokeStart, { asDrawn, isLong }: HoldToSnap) {
    const { article, name } = describeShape(shape), step = this._history[this._historyIndex], is = `Snapped to ${article} ${name}`;
    const offer = { of: 'Shape', label: 'As drawn', run: () => this._soon(DRAWING, () => this._drawAgain(step, stroke, asDrawn), isLong ? LONG : 0) };
    if (heardOfSnapping(this.ctx.embedded)) this._selectionTool.say(is, { offer });
    else this._selectionTool.say(`${is}. Hold at the end of a stroke to snap it. You can turn this off in the brush\u2019s settings.`, { offer, ms: FIRST_TOLD_MS });
  }

  /** Says once why strokes are straight all of a sudden: somebody may only have wanted lines to look at. */
  private _tellOfFollowing() {
    if (!this.ctx.state.guides.follow || heardOfFollowing(this.ctx.embedded)) return;
    const run = () => {
      this._selectionTool.hush();
      this._selectionTool.status = 'Strokes don\u2019t follow the guides any more';
      this.ctx.setGuides({ follow: false });
    };
    this._selectionTool.say(`Strokes follow the guides${this._selectionTool.touchHandles ? '' : '. Shift at the start draws freely'}`, {
      offer: { of: 'Guides', label: 'Don\u2019t follow', run }, ms: FIRST_TOLD_MS,
    });
  }

  /** In place of the step that was made of it, records the stroke as it was drawn. */
  private _drawAgain(step: HistoryEntry, stroke: StrokeStart, samples: readonly PathPoint[]) {
    this.finishWork();
    if (this._history[this._historyIndex] !== step) return;
    this.undo();
    this.longWork?.runWaiting();
    // It may have been called off for want of memory.
    if (this._history[this._historyIndex] === step) return;
    this._drawing = true;
    this._strokeSymmetry = [...stroke.options.symmetry!];
    this._strokeLimit = stroke.options.limit!;
    if (!this._beginStroke(stroke)) return;
    for (const p of samples) this._strokeTo(p);
    this._endStroke();
    this._selectionTool.status = 'As drawn';
    this.composite();
    this.requestUpdate();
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

  /**
   * The step that something still being set, by a slider that is held, will be
   * once it is let go of, or what a tool leaves open (`_openWork`) once that is
   * kept. Whatever comes before that records it first: another step, the end
   * of all work, Undo but for open work, which has its own.
   */
  private _openStep: HistoryEntry | null = null;

  public get openStep(): HistoryEntry | null { return this._openStep; }

  /** Says what that step is by now; null: nothing has changed after all. */
  public holdStep(entry: HistoryEntry | null) {
    // (Open work of which there is anything has been recorded by now.)
    if (this._openWork) this.recordOpenStep();
    this._openStep = entry;
  }

  public recordOpenStep() {
    // A press is let go of, whatever comes of it.
    if (this._bending || this._gradientDrag) this._endStroke();
    this._layHeld();
    const entry = this._openStep, work = this._openWork, laid = this._openMask ? null : this._gradient?.now;
    // (Open work has no other steps than of pixels.)
    const undone = work && undoneStep(entry as PatchStep | null, work.newest);
    this._openStep = null;
    if (work) this._endOpen();
    if (!entry && !work) return;
    // What was open is on its layer as a save may have stored it, step and all.
    this._committingAsPreviewed = work !== null;
    try {
      if (entry) {
        this.finishPendingFill();
        this._pushHistoryEntry(entry, work !== null);
      }
      if (undone) this._keepUndone(undone);
      if (undone || !entry) this._notifyHistory(undone !== null);
    } finally {
      this._committingAsPreviewed = false;
    }
    if (entry && laid) this._hasLaid(laid);
  }

  /**
   * What was undone of open work that has ended is a step for Redo: history is
   * as if it had been recorded, and undone after that. For room it may cost the
   * oldest step, as any other does, but no more than that, and never the one
   * that has just been kept: rather there is no Redo.
   */
  private _keepUndone(step: PatchStep) {
    const { history, trimmed } = this._historyWith(step);
    if (trimmed > 1 || history.at(-2) !== this._history[this._historyIndex]) return;
    this._history = history;
    this._historyIndex = history.length - 2;
    this._historyTrimmed += trimmed;
  }

  /** `isNoted`: the layers' revisions have counted it already. */
  private _pushHistoryEntry(entry: HistoryEntry, isNoted = false) {
    this.recordOpenStep();
    const { history, trimmed } = this._historyWith(entry);
    this._history = history;
    if (!isNoted) this._bumpLayerRevisions(entry);
    this._historyIndex = history.length - 1;
    this._historyTrimmed += trimmed;
    if (entry.selection) this._replaceSelection(entry.selection.after);
    if (entry.type === 'crop') this._moveText(entry, 'after');
    // Something did come of this, whatever was in the way before.
    this._selectionTool.hush();
    this._notifyHistory(true, entry.type === 'selection');
  }

  /**
   * The stack as pushing `entry` leaves it: redo entries go, and the oldest
   * there is no more room for (`historyThatFits`), always keeping the newest
   * so the last change can be undone. `trimmed` counts those that changed the
   * drawing.
   */
  private _historyWith(entry: HistoryEntry, after = this._history.slice(0, this._historyIndex + 1)): { history: HistoryEntry[]; trimmed: number } {
    const stack = [...after, entry];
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
  private _floatCommitCache: { key: string; entry: HistoryEntry | null; mask?: LayerMask } | null = null;

  private _floatCommitKey(): string | null {
    const edited = this._float && this._edited();
    if (!edited) return null;
    const { layer: { id }, mask } = edited;
    return `${id}|${mask ? `mask ${numberOf(mask)}` : this.getLayerRevision(id)}|${this._docWidth}x${this._docHeight}`
      + `|${this._transformContentMode}|${this._floatStateKey()}`;
  }

  /** Changes with whatever changes what committing the float writes on its layer. */
  private _floatStateKey(): string {
    return this._transformManager!.getStateKey() + (this._floatLimit ? `|${this._selectionRevision}` : '');
  }

  /**
   * The history entry committing the float pushes, null for none: `before`
   * and `after` are the layer within `region`, all it can change, on either
   * side of the commit; the masks that go along are in the same entry. A lifted
   * float that was changed always makes one.
   */
  private _floatCommitEntry(
    { layer, mask: edited }: Pick<Target, 'layer' | 'mask'>, region: PixelRect | null, before: ImageData | null, after: ImageData | null,
  ): HistoryEntry | null {
    const at = { type: 'patch' as const, layerId: layer.id, ...(edited ? { onMask: true as const } : {}) };
    const patch = region && before && after ? changedPixelPatch(before, after, region.x, region.y) : null;
    const selected = { before: this._selection, after: this._selectionAfterFloat() };
    const selection = selected.before === selected.after ? null : selected;
    const masks = [...this._masksAlong].map(([layerId, along]) => ({ layerId, before: along.before, after: along.committed() }))
      .filter(({ before, after }) => before !== after);
    const step = oneStep(patch ? [{ ...at, ...patch }] : [], masks);
    if (step) return { ...step, ...(selection ? { selection } : {}) };
    if (selection) return { type: 'selection', selection };
    if (this._transformContentMode === 'inserted' || !region || !before || !after) return null;
    const pixel = { x: 0, y: 0, w: 1, h: 1 };
    return { ...at, x: region.x, y: region.y, before: cropImageData(before, pixel), after: cropImageData(after, pixel) };
  }

  /**
   * The float's layer as committing the float would leave it, the live one
   * untouched, with the history entry that commit would push: its pixels (read
   * back whole), or, where the float is on its mask, that alone. Null without
   * a float. Throws if the layer can't be had.
   */
  public previewFloatCommit():
    ({ layerId: string; entry: HistoryEntry | null } & ({ imageData: ImageData; mask?: undefined } | { imageData?: undefined; mask: LayerMask })) | null {
    const key = this._floatCommitKey(), edited = key !== null && this._edited();
    if (!edited) return null;
    const { layer: { id: layerId }, mask } = edited, cached = this._floatCommitCache?.key === key ? this._floatCommitCache : null;
    if (mask && cached?.mask) return { layerId, mask: cached.mask, entry: cached.entry };
    if (this._isFloatUnmoved()) {
      this._floatCommitCache = { key, entry: null };
      if (mask) return { layerId, mask, entry: null };
      const { width, height } = this._beforeDrawCanvas!;
      return { layerId, imageData: this._beforeDrawCanvas!.getContext('2d')!.getImageData(0, 0, width, height), entry: null };
    }
    const target = this._target();
    if (!target) throw new RangeError(NO_MEMORY);
    const { canvas } = target.ctx, { width, height } = canvas;
    const merged = createLayerCanvas(width, height);
    const mergedCtx = merged.getContext('2d')!;
    mergedCtx.drawImage(canvas, 0, 0);
    // The very drawing commitTransform does, so the pixels are the same.
    this._layFloat(merged);
    const region = cached ? null : this._floatRegion(), before = region && this._readUnderFloat(target.ctx, region);
    const entryWith = (after: ImageData | null) => (cached ? cached.entry : this._floatCommitEntry(edited, region, before, after));
    try {
      if (mask) {
        const { shows } = this._maskSurface!, changed = region ? takeMask(mergedCtx, shows, [region]) : shows;
        const entry = entryWith(region && mergedCtx.getImageData(region.x, region.y, region.w, region.h));
        this._floatCommitCache = { key, entry, mask: { ...mask, mask: changed } };
        return { layerId, mask: this._floatCommitCache.mask!, entry };
      }
      const imageData = mergedCtx.getImageData(0, 0, width, height), entry = entryWith(region && cropImageData(imageData, region));
      this._floatCommitCache = { key, entry };
      return { layerId, imageData, entry };
    } finally {
      merged.width = merged.height = 0;
    }
  }

  /** The masks that committing the float leaves layers with, by these: the one it is on, or those that go along. Throws like `previewFloatCommit`. */
  public previewFloatMasks(): ReadonlyMap<string, LayerMask> {
    const edited = this._float && this._edited();
    return edited?.mask ? new Map([[edited.layer.id, this.previewFloatCommit()!.mask!]]) : committedMasks(this._masksAlong);
  }

  /**
   * The drawing's layers as committing what is in the works would leave them,
   * for whoever takes the drawing away as a whole: a float is on its layer or
   * mask, and a layer that is being dragged is where it was. The transform of
   * a group is left out, as by a save, so it is to be finished first
   * (`finishGroupTransform`). The masks are there at once, the pixels when they
   * are asked for, so that only one layer's need be in memory at a time.
   */
  public committedLayers(): CommittedLayer[] {
    const floatMasks = this.previewFloatMasks(), revisionOf = (id: string) => {
      const float = this.getFloatKey();
      return `${this.getLayerRevision(id)}|${float?.layerId === id && !float.onMask ? float.key : ''}`;
    };
    return this.ctx.state.layers.map((layer): CommittedLayer => {
      const { id } = layer, mask = floatMasks.get(id) ?? layer.mask;
      const committed = { ...layer, mask };
      if (!isPixelLayer(layer)) return { layer: committed, pixels: null };
      const { canvas } = layer, revision = revisionOf(id);
      return {
        layer: committed,
        pixels: {
          isCurrent: () => revisionOf(id) === revision && this.ctx.state.layers.some(l => isPixelLayer(l) && l.id === id && l.canvas === canvas),
          read: () => this._readCommitted(id, canvas),
        },
      };
    });
  }

  /**
   * The drawing as it shows, for a file of another program: a float is on its
   * layer or mask, and a transform of a group done (which `committedLayers`
   * leaves out, as a save does). Its pixels are read from the layers' own
   * canvases while the file is written, so that goes on only as long as it
   * `isCurrent`. Throws where there is no memory for a float.
   */
  public drawingAsShown(): PsdDrawing {
    this.finishPendingFill();
    const { layers } = this.ctx.state, tm = this._transformManager, edited = this._edited();
    const masks = this._together?.committedMasks() ?? this.previewFloatMasks();
    let live = this._together?.live(true) ?? null;
    // (A drag that is under way isn't done: then the layer is what it was before.)
    const before = this._beforeDrawCanvas, id = edited && !edited.mask ? edited.layer.id : null;
    const part = this._together || id === null ? null
      : tm ? this._liveFloat(tm, true)
      : before && { key: 'before', region: [], replaces: true, draw: (ctx: CanvasRenderingContext2D) => ctx.drawImage(before, 0, 0) };
    if (part) live = { of: layer => (layer.id === id ? { pixels: part } : null) };
    const state = () => [!!this._beforeDrawCanvas, this._transformManager?.getStateKey(), ...layers.map(layer => this.getLayerRevision(layer.id))].join(' '), was = state();
    return {
      width: this._docWidth, height: this._docHeight,
      layers: layers.map(layer => (masks.has(layer.id) ? { ...layer, mask: masks.get(layer.id) } : layer)),
      live: live && { of: layer => {
        const pixels = live.of(layer)?.pixels;
        return pixels ? { pixels } : null;
      } },
      isCurrent: () => {
        const now = this.ctx.state.layers;
        return state() === was && layers.every(layer => !isPixelLayer(layer) || now.some(l => l.id === layer.id && isPixelLayer(l) && l.canvas === layer.canvas));
      },
    };
  }

  private _readCommitted(id: string, canvas: HTMLCanvasElement): ImageData {
    const edited = this._edited();
    if (edited?.layer.id === id && !edited.mask) {
      const float = this.previewFloatCommit();
      if (float?.imageData) return float.imageData;
      // A drag may show it moved already, on its own canvas.
      if (this._beforeDrawCanvas) canvas = this._beforeDrawCanvas;
    }
    return canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
  }

  /**
   * History, index and selection as committing the float, and recording what
   * is just being set (`openStep`), would leave them (as they are, without
   * either or when the commit pushes nothing): what a save storing the float
   * merged into its layer stores, so stored layers, history and selection
   * agree should the page never get to commit it.
   */
  public getHistoryAsCommitted(): { history: HistoryEntry[]; index: number; selection: Mask | null } {
    const stack = this._openStep ? this._historyWith(this._openStep).history : this._history.slice(0, this._historyIndex + 1);
    const key = this._floatCommitKey();
    let entry: HistoryEntry | null | undefined;
    if (key) {
      entry = this._floatCommitCache?.key === key ? this._floatCommitCache.entry : this.previewFloatCommit()?.entry;
    }
    if (!entry && !this._openStep) return { history: this.getHistory(), index: this._historyIndex, selection: this._selection };
    const { history } = entry ? this._historyWith(entry, stack) : { history: stack };
    return { history, index: history.length - 1, selection: entry?.selection ? entry.selection.after : this._selection };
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
      case 'props':
      case 'mask':
        return entry.layerId;
      case 'add-layer':
      case 'delete-layer':
        return entry.layer.id;
      case 'reorder':
      case 'selection':
      case 'crop':
      case 'merge':
      case 'stack':
      case 'move':
      case 'several':
        return null;
    }
  }

  /**
   * The entries Undo takes back now, newest first, or with `forward` those
   * Redo brings back. That is one, except in Child Mode, which shows nothing
   * but the picture: there a step has to change that, and goes past others
   * (`isUnseenStep`) to get to it. Redo takes along those that follow too, so that it
   * leaves everything as Undo found it.
   */
  private _nextStep(forward: boolean): HistoryEntry[] {
    const at = this._historyIndex + 1;
    const ahead = forward ? this._history.slice(at) : this._history.slice(0, at).reverse();
    if (!this._ctx.value?.state.childMode) return ahead.slice(0, 1);
    const drawn = ahead.findIndex(entry => !isUnseenStep(entry));
    if (drawn < 0) return [];
    let end = drawn + 1;
    while (forward && ahead[end] && isUnseenStep(ahead[end])) end++;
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
          canUndo: this._nextStep(false).length > 0 || this._openWork?.canUndo === true || this._transformManager !== null || this._selectionTool.unfinished || this.laysOn,
          canRedo: this._openWork ? this._openWork.canRedo : this._nextStep(true).length > 0 && !this.hasPendingText() && !this._floatHoldsWork() && !this._selectionTool.unfinished,
          stackChanged,
          selectionOnly,
          // The float was committed exactly as previewFloatCommit merged it,
          // or open work as it is: its entry (if any) the one getHistoryAsCommitted gave.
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
    this._updateUnplaced();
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
    if (this.callOffLaying()) return;
    this.longWork?.runWaiting();
    this.finishPendingFill();
    if (this._stepOpen('undo')) return;
    this.recordOpenStep();
    // What is under way is what it takes back.
    if (this._selectionTool.jobs.cancel() || this._selectionTool.cancel()) return;
    if (this._selectionTool.corners) {
      this._selectionTool.undoCorner();
      return;
    }
    if (this._selectionTool.drop()) return;
    // Finalize any in-progress text/brush/shape/move so it becomes its own
    // history entry before we undo. Without this, the undo modifies the
    // layer under the stroke, corrupting _beforeDrawCanvas and the history.
    if (this._textEditing) {
      this._commitText();
    }
    // If nothing came of it (a shape, which only its release draws, paint all
    // of it outside the selection, or no memory), it is gone, and the step
    // before it isn't meant.
    if (this._smudging && this._layDabs(LET_GO_MS)) {
      // To lay all of it only to take it back would be to wait for nothing.
      this._callOffStroke();
      return;
    }
    if (this._drawing || this._move) {
      const before = this._history, moves = !this._move || this._move.by.x !== 0 || this._move.by.y !== 0;
      if (this._drawing) {
        this._endStroke();
        this._clearPreview();
        this.composite();
      } else this._endMove();
      if (moves && this._history === before) return;
    }
    const size = this.unfinishedPixels + this._stepPixels(this._nextStep(false), 'before');
    this._soon('Undoing\u2026', () => this._takeStepBack(), size);
  }

  private _takeStepBack() {
    // A live float is committed and that step undone, so nothing is lost for
    // good: Redo puts it back. (A float that changed nothing just ends, and so
    // does a transform there is no memory for.)
    if (this._transformManager) {
      const before = this._history;
      this._endTransform();
      if (this._history === before) return;
    }
    const step = this._nextStep(false), made = this._prepareStep(step, 'before');
    if (!made) return;
    this._historyIndex -= step.length;
    this._replay(step, 'before', made);
  }

  /** How many pixels a step takes, by `LongWork`'s measure. */
  private _stepPixels(step: readonly HistoryEntry[], side: 'before' | 'after'): number {
    return copied(step.reduce((n, entry) => n + pixelsBroughtBack(entry, side, this._docWidth * this._docHeight), 0));
  }

  public redo() {
    this.longWork?.runWaiting();
    this.finishPendingFill();
    if (this._stepOpen('redo')) return;
    this.recordOpenStep();
    // Committing typed text would be a new step, which ends the redo stack:
    // Redo waits until the text is done. So for a float holding work (see
    // `_floatHoldsWork`); one that changed nothing just ends below. And while
    // something is being selected, which will be a step of its own.
    if (this.hasPendingText() || this._floatHoldsWork() || this._selectionTool.unfinished) return;
    this._selectionTool.cancel();
    if (this._textEditing) {
      this._commitText();
    }
    if (this._drawing) {
      const wasStroke = this._endStroke();
      this._clearPreview();
      this.composite();
      if (!wasStroke) return;
    }
    if (this._move) this._endMove();
    const next = this._nextStep(true);
    if (!next.length) return;
    if (this._transformManager) {
      this.cancelTransform();
    }
    this._soon('Redoing\u2026', () => {
      const step = this._nextStep(true), made = this._prepareStep(step, 'after');
      if (!made) return;
      this._historyIndex += step.length;
      this._replay(step, 'after', made);
    }, this._stepPixels(next, 'after'));
  }

  /**
   * Makes what a step needs before anything of it is done: the layers it
   * brings back, and the canvas that moving layers takes. Where there is no
   * memory for one of them, Undo or Redo does nothing, and the app says so.
   * Null then.
   */
  private _prepareStep(step: HistoryEntry[], side: 'before' | 'after'): PreparedStep | null {
    let spare: HTMLCanvasElement | null = null;
    try {
      if (step.some(entry => entry.type === 'move' && entry.layers.length)) spare = allocateLayerCanvas(this._docWidth, this._docHeight);
      return { layers: remakeLayers(step, side, this._ctx.value?.state.layers ?? []), spare };
    } catch (err) {
      if (spare) spare.width = spare.height = 0;
      this._changeFailed(err);
      return null;
    }
  }

  /** Has the app say that a change failed before any of it was done. */
  private _changeFailed(err: unknown) {
    this.dispatchEvent(new CustomEvent('change-failed', { bubbles: true, composed: true, detail: err }));
  }

  /** Takes the document to one side of each of `entries` in turn, with what `_prepareStep` made for them. */
  private _replay(entries: HistoryEntry[], side: 'before' | 'after', { layers: made, spare }: PreparedStep) {
    if (!entries.length) return;
    // It was about how things were: a layer that was hidden, say.
    this._selectionTool.hush();
    for (const entry of entries) {
      this._applyEntry(entry, side, made.get(entry) ?? [], spare);
      this._restoreSelection(entry, side);
      this._bumpLayerRevisions(entry);
      if (entry.type !== 'crop') continue;
      this._moveText(entry, side);
      // A crop rectangle drawn on the other size of document no longer fits it.
      if (this._cropRect) this.cancelCrop();
    }
    const selectionOnly = entries.every(e => e.type === 'selection');
    if (!selectionOnly) this.composite();
    this._notifyHistory(true, selectionOnly);
  }

  /**
   * Takes the document to one side of an entry. What changes the stack of
   * layers the app does (`layer-undo`), at once, so the next entry finds it.
   */
  private _applyEntry(entry: HistoryEntry, side: 'before' | 'after', made: Layer[], spare: HTMLCanvasElement | null) {
    const layers = this._ctx.value?.state.layers;
    if (!layers) return;
    const undone = side === 'before';
    const tell = (detail: Record<string, unknown>) => this.dispatchEvent(new CustomEvent('layer-undo', { bubbles: true, composed: true, detail }));
    const change = (id: string, set: (layer: Layer) => void) => {
      const layer = layers.find(l => l.id === id);
      if (!layer) return;
      set(layer);
      tell({ action: 'refresh' });
    };
    const setMasks = (changes: readonly ({ layerId: string } & MaskChange)[]) => {
      if (!changes.length) return;
      const masks = new Map(changes.map(change => [change.layerId, change[side]]));
      tell({ action: 'stack', layers: layers.map(layer => (masks.has(layer.id) ? withMask(layer, masks.get(layer.id)!) : layer)) });
    };
    switch (entry.type) {
      case 'draw':
      case 'transform': {
        const layer = layers.find(l => l.id === entry.layerId);
        if (layer && isPixelLayer(layer)) layer.canvas.getContext('2d')!.putImageData(entry[side], 0, 0);
        break;
      }
      case 'patch':
        replayPatch(layers, entry, side);
        if (entry.mask) setMasks([{ layerId: entry.layerId, ...entry.mask }]);
        break;
      case 'mask':
        setMasks([entry]);
        break;
      case 'several':
        for (const step of entry.steps) if (step.type === 'patch') replayPatch(layers, step, side);
        setMasks(entry.steps.flatMap(step => (step.type === 'mask' ? [step] : step.mask ? [{ layerId: step.layerId, ...step.mask }] : [])));
        break;
      case 'move': {
        const moved = layers.filter(isPixelLayer).filter(({ id }) => entry.layers.some(({ layerId }) => layerId === id));
        if (moved.length) shiftLayers(moved, undone ? -entry.dx : entry.dx, undone ? -entry.dy : entry.dy, spare!);
        for (const { layerId, strips } of undone ? entry.layers : []) {
          const ctx = moved.find(({ id }) => id === layerId)?.canvas.getContext('2d');
          for (const { x, y, image } of ctx ? strips : []) ctx!.putImageData(image, x, y);
        }
        setMasks(entry.masks);
        break;
      }
      case 'add-layer':
      case 'delete-layer':
        if (undone === (entry.type === 'add-layer')) {
          tell({ action: 'remove-layer', layerId: entry.layer.id, active: entry.type === 'add-layer' ? entry.active : undefined });
        } else {
          // One added with another than that below it active was active itself.
          tell({ action: 'restore-layer', layer: made[0], index: entry.index, activate: entry.type === 'add-layer' && entry.active !== undefined });
        }
        break;
      case 'reorder':
        tell({
          action: 'reorder',
          fromIndex: undone ? entry.toIndex : entry.fromIndex, toIndex: undone ? entry.fromIndex : entry.toIndex,
        });
        break;
      case 'visibility':
        change(entry.layerId, layer => { layer.visible = entry[side]; });
        break;
      case 'opacity':
        change(entry.layerId, layer => { layer.opacity = entry[side]; });
        break;
      case 'rename':
        change(entry.layerId, layer => { layer.name = entry[side]; });
        break;
      case 'blend-mode':
        change(entry.layerId, layer => { (layer as { blendMode: GroupBlendMode }).blendMode = entry[side]; });
        break;
      case 'alpha-lock':
        change(entry.layerId, layer => { if (isPixelLayer(layer)) layer.alphaLocked = entry[side]; });
        break;
      case 'props':
        tell({ action: 'stack', layers: layers.map(layer => (layer.id === entry.layerId ? withProps(layer, entry[side]) : layer)) });
        break;
      case 'crop': {
        // Measured on the document as it was.
        this._symmetryOverlay.cancel(true);
        this._guidePoints.finish();
        const from = this.ctx.state;
        tell({
          action: 'crop-restore',
          layers: made,
          width: undone ? entry.beforeWidth : entry.afterWidth,
          height: undone ? entry.beforeHeight : entry.afterHeight,
          keepView: entry.keepView === true,
          change: entry.change, symmetry: entry.symmetry, guides: entry.guides, undone,
        });
        // The way back brings what was changed since as well, though it may not
        // have fitted here: a spacing has its limits, a centre stays on the page.
        const [before, after] = undone ? [this.ctx.state, from] : [from, this.ctx.state];
        if (from.guides) entry.guides = guideChange(before.guides, after.guides);
        // (In Child Mode the symmetry is that mode's own, and what the entry says is of the one put away.)
        if (from.symmetry && !from.childMode) entry.symmetry = symmetryChange(before.symmetry, after.symmetry);
        break;
      }
      case 'merge':
        tell({
          action: 'stack-replace',
          layers: made,
          order: undone ? entry.beforeOrder : entry.afterOrder,
          activeLayerId: undone ? entry.previousActiveLayerId : entry.afterActiveLayerId,
        });
        break;
      case 'stack':
        tell({
          action: 'stack',
          layers: restoreStack(layers, entry, side, made),
          activeLayerId: undone ? entry.previousActiveLayerId : entry.afterActiveLayerId,
        });
        break;
      case 'selection': break; // (see _restoreSelection)
      default: entry satisfies never;
    }
  }

  /** Empties what is painted on, or with a selection that much of it: of a layer the pixels go, a mask hides everything. */
  public clearCanvas() {
    this.finishPendingFill();
    // Finalize any in-progress brush stroke before clearing
    if (this._drawing) this._endStroke(true);
    this.finishWork();
    if (this._shownSelection) {
      const target = this._targetToChange({ paints: true });
      if (target) this._eraseSelected(target, this._selection);
      return;
    }
    const edited = this._edited();
    if (!edited) {
      this._selectionTool.say(NO_PIXELS_TO_PAINT);
      return;
    }
    const { layer, mask } = edited;
    if (mask) {
      if (mask.mask.bounds) this._replaceMask(layer, { ...mask, mask: uniformMask(this._docWidth, this._docHeight, 0) });
      else this._selectionTool.say(HIDDEN_ALREADY);
      return;
    }
    this._orPutBack(() => {
      this._captureBeforeDraw();
      this._target()?.ctx.clearRect(0, 0, this._docWidth, this._docHeight);
      this._pushDrawHistory(true);
    });
    this.composite();
  }

  /** Gives a layer another mask in place of the one it has, as an undo step. */
  private _replaceMask(layer: Layer, after: LayerMask) {
    this._pushMask(layer, after);
    this.composite();
  }

  private _pushMask(layer: Layer, after: LayerMask) {
    const before = layer.mask!;
    layer.mask = after;
    this._pushHistoryEntry({ type: 'mask', layerId: layer.id, before, after });
  }

  /**
   * Draws a layer with what `draw` lays on it, the float by source-over, say,
   * as commit will, through `ctx`'s current blend mode and alpha. The merge
   * happens at viewport resolution in a scratch canvas sharing `ctx`'s
   * transform, so a drag costs no more than drawing the two separately, and
   * the merged result is clipped to the document, as the layer is.
   */
  private _drawMergedInView(ctx: CanvasRenderingContext2D, layer: HTMLCanvasElement, draw: (ctx: CanvasRenderingContext2D) => void): void {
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
    const lw = layer.width, lh = layer.height;
    const shown = intersectRect(roundOut(boxUnder(m, { x: 0, y: 0, w: lw, h: lh })), this._painted.clip ?? { x: 0, y: 0, w: width, h: height });
    if (!shown) return;
    const { x: rx, y: ry, w: rw, h: rh } = shown;
    const sctx = contextOf(scratch);
    sctx.setTransform(1, 0, 0, 1, 0, 0);
    sctx.clearRect(rx, ry, rw, rh);
    sctx.setTransform(m);
    sctx.save();
    sctx.beginPath();
    sctx.rect(0, 0, lw, lh);
    sctx.clip();
    try {
      sctx.drawImage(layer, 0, 0);
      draw(sctx);
    } finally {
      sctx.restore();
    }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(scratch, rx, ry, rw, rh, rx, ry, rw, rh);
    ctx.restore();
  }

  /**
   * The layer as it will be once the active transform commits: a new canvas
   * with the floating content merged in as its commit does, for flattening
   * and sampling at document resolution. Other layers, and every layer with no
   * transform, come back as is.
   */
  private _layerWithTransform(layer: PixelLayer, activeLayerId: string | null): HTMLCanvasElement {
    if (!this._float || layer.id !== activeLayerId) return layer.canvas;
    if (this._isFloatUnmoved()) return this._beforeDrawCanvas!;
    const merged = createLayerCanvas(layer.canvas.width, layer.canvas.height);
    const ctx = merged.getContext('2d')!;
    ctx.drawImage(layer.canvas, 0, 0);
    drawLimited(ctx, this._float.getBounds(), this._floatLimit, this._drawWholeFloat);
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
    const layers = leaveOut?.size ? state?.layers.map(l => (leaveOut.has(l.id) ? { ...l, visible: false } : l)) : undefined;
    // (Without some of its layers a flat stack is still one.)
    const flat = this._flat() && flatLayers(layers ?? state?.layers ?? []);
    if (!flat) {
      if (reduce < 1) this._stackView.drawReduced(exportCtx, width, height, layers);
      else if (layers) this._stackView.drawPart(exportCtx, { x: 0, y: 0, w: width, h: height }, layers);
      else this._stackView.drawWhole(exportCtx);
      return exportCanvas;
    }
    const activeLayerId = state?.activeLayerId ?? null;
    for (const layer of flat) {
      if (!layer.visible) continue;
      exportCtx.globalAlpha = layer.opacity;
      // Includes active transform content at its z-position
      const content = this._layerWithTransform(layer, activeLayerId);
      if (reduce < 1) exportCtx.drawImage(content, 0, 0, width, height);
      else exportCtx.drawImage(content, 0, 0);
      exportCtx.globalAlpha = 1.0;
    }
    return exportCanvas;
  }

  /** Draws all layers together, reduced to `width` × `height`, for the navigator and other small pictures of the drawing. */
  public drawSmall(ctx: CanvasRenderingContext2D, width: number, height: number) {
    const flat = this._flat();
    if (!flat) {
      this._stackView.drawReduced(ctx, width, height);
      return;
    }
    for (const layer of flat) {
      if (!layer.visible) continue;
      ctx.globalAlpha = layer.opacity;
      ctx.drawImage(layer.canvas, 0, 0, width, height);
    }
    ctx.globalAlpha = 1;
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

  private get _place(): CanvasPlace { return { rect: this._getCanvasRect(), w: this._vw, h: this._vh }; }

  private _invalidateCanvasRect = () => {
    if (this._canvasRect) this._canvasRectBefore = this._canvasRect;
    this._canvasRect = null;
  };

  /** Convert viewport pointer position to document coordinates */
  private _getDocPoint(e: PointerEvent): Point {
    return toDocument(this._view, this._clientToView(e.clientX, e.clientY));
  }

  /**
   * View (CSS) pixels per client pixel. 1 unless a host's CSS `zoom` (or a
   * transform) scales the editor, when the canvas is shown at another size
   * than its own CSS size.
   */
  private _clientScale(rect: DOMRect, w = this._vw, h = this._vh): Point {
    return {
      x: rect.width > 0 && w > 0 ? w / rect.width : 1,
      y: rect.height > 0 && h > 0 ? h / rect.height : 1,
    };
  }

  /** Client position as a position in the display canvas's own pixels. */
  private _clientToView(clientX: number, clientY: number): Point {
    const { rect, w, h } = this._placeThen ?? this._place;
    const k = this._clientScale(rect, w, h);
    return { x: (clientX - rect.left) * k.x, y: (clientY - rect.top) * k.y };
  }

  // --- Panning ---

  private _startPan(e: PointerEvent) {
    this._panning = true;
    this._panStartX = e.clientX;
    this._panStartY = e.clientY;
    this._panStartOffsetX = this._panX;
    this._panStartOffsetY = this._panY;
    this._panPointerId = e.pointerId;
    this._capture(e);
    this.mainCanvas.style.cursor = 'grabbing';
  }

  private _updatePan(e: PointerEvent) {
    if (!this._panning) return;
    const k = this._clientScale(this._getCanvasRect());
    this._panX = this._panStartOffsetX + (e.clientX - this._panStartX) * k.x;
    this._panY = this._panStartOffsetY + (e.clientY - this._panStartY) * k.y;
    this._viewMoved();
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
    if (this._ctx.value) this.mainCanvas.style.cursor = this._toolCursor();
    this._dispatchViewportChange();
  }

  // --- Turning ---

  /** Whether the page may lie at another angle by keys, buttons and the like: not while a press is under way, which draws or drags in the view as it is. */
  private get _canTurn(): boolean {
    return !!this.mainCanvas && !this.isGestureActive();
  }

  /** What the keys and buttons do to the view. Nothing of the drawing changes. */
  public viewCommand(command: ViewCommand) {
    if (!this._canTurn) return;
    const { angle, mirrored } = this._view, middle = this._middle;
    switch (command) {
      case 'fit': this.zoomToFit(); return;
      case 'mirror': this._layPage(v => mirrorAbout(v, middle.x)); return;
      case 'turn-left': this.turnView(nextStep(angle, -1)); return;
      case 'turn-right': this.turnView(nextStep(angle, 1)); return;
      case 'upright': if (!isUpright(this._view)) this._layPage(v => turnAbout(mirrored ? mirrorAbout(v, middle.x) : v, middle, 0));
    }
  }

  /** Turns the page to an angle about the middle of the view; `quiet` where the control says it itself. */
  public turnView(angle: number, { quiet = false } = {}) {
    if (this._canTurn && angle !== this._view.angle) this._layPage(v => turnAbout(v, this._middle, angle), quiet);
  }

  private get _middle(): Point { return { x: this._vw / 2, y: this._vh / 2 }; }

  private _layPage(change: (view: View) => View, quiet = false) {
    this._rest = onPixels(change(offPixels({ view: this._view, ...this._restNow() })));
    this._view = this._rest.view;
    this._viewMoved(true);
    this._dispatchViewportChange();
    if (!quiet) this._sayView();
  }

  private _sayView() {
    this._selectionTool.status = viewText(this._view);
    this.requestUpdate();
  }

  /** Turns it within a gesture, at whose end `_settleView` has a square view on whole pixels again. */
  private _turnWithGesture(at: Point, angle: number) {
    if (angle === this._view.angle) return;
    if (!this._turnsView) this._view = offPixels({ view: this._view, ...this._restNow() });
    this._turnsView = true;
    this._view = turnAbout(this._view, at, angle);
  }

  private _settleView() {
    if (!this._turnsView) return;
    this._turnsView = false;
    this._rest = onPixels(this._view);
    this._view = this._rest.view;
    this._viewMoved();
    this._dispatchViewportChange();
    this._sayView();
  }

  private _startTurn(e: PointerEvent) {
    this._dragTurn = { drag: new DragTurn(this._middle, this._clientToView(e.clientX, e.clientY), this._view), pointerId: e.pointerId };
    this._capture(e);
    this.mainCanvas.style.cursor = TURN_CURSOR;
  }

  private _updateTurn(e: PointerEvent) {
    this._turnWithGesture(this._middle, this._dragTurn!.drag.to(this._clientToView(e.clientX, e.clientY)));
    this._viewMoved();
    this._scheduleViewportChange();
  }

  private _endTurn() {
    if (!this._dragTurn) return;
    try { this.mainCanvas.releasePointerCapture(this._dragTurn.pointerId); } catch { /* already released */ }
    this._dragTurn = null;
    if (this._ctx.value) this.mainCanvas.style.cursor = this._toolCursor();
    this._settleView();
  }

  /** With Space down a press on the canvas pans, or with Shift turns the view, and never reaches a tool. One that is under way already goes on as it is. */
  public holdSpace(held: boolean) {
    if (held === this._spaceHeld) return;
    this._spaceHeld = held;
    if (!this.mainCanvas || !this._ctx.value || this.isGestureActive()) return;
    if (held) {
      this._selectionTool.hover(null);
      this._pick.leave();
      this._clearEyedropperPreview();
    }
    this._showCursor();
    // The ring of the brush goes and comes back.
    this._renderPreview();
  }

  /** The cursor where the pointer is, for what a press would do there now. */
  private _showCursor() {
    const at = { x: this._lastPointerScreenX, y: this._lastPointerScreenY };
    this.mainCanvas.style.cursor = this._transformManager && !this._spaceHeld && !this._pick.on ? this._transformCursor(toDocument(this._view, at)) : this._toolCursor();
  }

  private _onWheel = (e: WheelEvent) => {
    if (e.ctrlKey || e.metaKey) {
      // Zoom anchored to cursor position
      e.preventDefault();
      if (e.deltaY === 0) return; // Pure horizontal scroll — don't zoom
      // A pinch on a trackpad comes as many small steps, but a notch of a
      // mouse's wheel as one of 100 pixels or more. As a power, one in and one
      // out come to nothing.
      const pixels = e.deltaMode ? e.deltaY * WHEEL_LINE : e.deltaY, by = Math.exp(-Math.max(-WHEEL_NOTCH, Math.min(WHEEL_NOTCH, pixels)) / 100);
      const newZoom = Math.min(MAX_ZOOM, Math.max(this._minZoom, this._zoom * by));
      if (newZoom === this._zoom) return;

      this._view = zoomAbout(this._view, this._clientToView(e.clientX, e.clientY), newZoom);
      this._viewMoved();
      this._dispatchZoomChange(true);
      return;
    }

    // Plain wheel → pan
    e.preventDefault();
    // Wheel deltas are client pixels; the pan is in display-canvas pixels.
    const k = this._clientScale(this._getCanvasRect());
    this._panX -= e.deltaX * k.x;
    this._panY -= e.deltaY * k.y;
    this._viewMoved();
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

  /** Show the whole document upright: 100% when it fits, otherwise fit it to the viewport. */
  public resetView() {
    this._view = { ...this._view, angle: 0, mirrored: false };
    this.showWholePage();
  }

  /** The same with the page lying as it does. */
  public showWholePage() {
    if (!this.mainCanvas) return;
    this._setCenteredZoom(Math.min(1, this._fitZoom()));
    this._wholeView = this._view;
    this._refitOnRelease = false;
  }

  /** The view as `showWholePage` left it, and whether a resize during a gesture put off showing the whole again. */
  private _wholeView: View | null = null;
  private _refitOnRelease = false;

  /** Whether the view hasn't been moved since it showed the whole document. */
  private _showsWhole(): boolean {
    return !this._wholeView || sameView(this._wholeView, this._view);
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
    const { w, h } = pageBox(this._view, this._docWidth, this._docHeight);
    return fitZoom(this._vw, this._vh, w, h);
  }

  /** The view may already be lower (the window grew, the document was cropped): zooming out then stops there, not further in. */
  private get _minZoom(): number {
    const { w, h } = pageBox(this._view, this._docWidth, this._docHeight);
    return Math.min(this._zoom, minZoom(this._vw, this._vh, w, h), this._guidePoints.editing ? POINTS_MIN_ZOOM : Infinity);
  }

  private _setCenteredZoom(zoom: number) {
    this._view = this._centred({ ...this._view, zoom: Math.min(MAX_ZOOM, Math.max(this._minZoom, zoom)) });
    this._viewMoved(true);
    this._dispatchZoomChange();
  }

  public getZoom(): number { return this._zoom; }

  /** `toKeep`: to come back to another time, which where the guides' points are being edited is the view from before, as one goes far out for them. */
  public getViewport({ toKeep = false } = {}): View { return (toKeep && this._beforeGuidePoints?.view) || this._view; }

  /** Whether the display canvas has been sized from real layout, not the 800×600 fallback. */
  private _laidOut = false;

  /** The display canvas size in CSS pixels, saved with the viewport so a restore can tell the screen changed. */
  public getViewportSize(): { width: number; height: number } | null {
    return this._laidOut ? { width: this._vw, height: this._vh } : null;
  }

  /**
   * Restore a saved view. When it was saved on a noticeably different screen
   * size (a desktop project opened on a phone), or it would leave most of the
   * document off-screen, show the whole document instead, at its angle.
   */
  public restoreViewport(saved: View, savedSize?: { width: number; height: number }) {
    // Measured now, not when the size observer next reports: the layout may
    // have just changed (the phone layout chosen as the document loads).
    this._resizeToFit();
    if (savedSize && this._laidOut) {
      if (!DrawingCanvas._similarSize(savedSize, { width: this._vw, height: this._vh })) {
        this._view = { ...this._view, angle: saved.angle, mirrored: saved.mirrored };
        this.showWholePage();
        return;
      }
      // Keep the same document point at the centre, as a window resize does,
      // a square view on whole pixels. A half pixel either way is dropped, not
      // rounded up, or reloads at sizes an odd pixel apart would creep the
      // view along.
      const ox = (this._vw - savedSize.width) / 2, oy = (this._vh - savedSize.height) / 2;
      const exact = { ...saved, panX: saved.panX + ox, panY: saved.panY + oy };
      const view = isSquare(saved)
        ? { ...saved, panX: Math.round(saved.panX + Math.trunc(ox)), panY: Math.round(saved.panY + Math.trunc(oy)) } : exact;
      this.setViewport(view);
      // The canvas often resizes again (the tool bar settling to the saved
      // tool's height), which takes the view back to where it was saved.
      this._rest = { view, dx: exact.panX - view.panX, dy: exact.panY - view.panY };
    } else {
      this.setViewport(saved);
    }
    if (shownShare(this._view, this._docWidth, this._docHeight, this._vw, this._vh) < 0.5) this.showWholePage();
  }

  private static _similarSize(a: { width: number; height: number }, b: { width: number; height: number }): boolean {
    const close = (x: number, y: number) => Math.abs(x - y) <= Math.max(x, y) * 0.2;
    return close(a.width, b.width) && close(a.height, b.height);
  }

  /** Pans until a document point is in the middle. */
  public centreOn(p: Point) {
    this.setViewport(placed(this._view, p, { x: this._vw / 2, y: this._vh / 2 }));
  }

  /** Where an arrow key goes on the page as it is seen (see `stepOf` in `view.ts`). */
  public stepOf(key: string): Point | null { return stepOf(this._view, key); }

  /** Without an angle, or whether it is mirrored, the page goes on lying as it does. */
  public setViewport(view: Pick<View, 'zoom' | 'panX' | 'panY'> & Partial<View>) {
    this._view = { ...this._view, angle: view.angle ?? this._view.angle, mirrored: view.mirrored ?? this._view.mirrored };
    const zoom = Math.min(MAX_ZOOM, Math.max(this._minZoom, view.zoom));
    let { panX, panY } = view;
    // A zoom not allowed here keeps what was in the middle there.
    const scale = zoom / view.zoom;
    if (scale !== 1 && Number.isFinite(scale)) {
      panX = this._vw / 2 - (this._vw / 2 - panX) * scale;
      panY = this._vh / 2 - (this._vh / 2 - panY) * scale;
    }
    this._view = { ...this._view, zoom, panX, panY };
    this._viewMoved();
    this._dispatchViewportChange();
  }

  private _zoomToCenter(newZoom: number) {
    const clamped = Math.min(MAX_ZOOM, Math.max(this._minZoom, newZoom));
    if (clamped === this._zoom) return;

    this._view = zoomAbout(this._view, { x: this._vw / 2, y: this._vh / 2 }, clamped);
    this._viewMoved(true);
    this._dispatchZoomChange();
  }

  // --- Eyedropper helpers ---

  /** What all layers make together on white, to read or show the part of it round a document pixel: a canvas, and where on it the document's corner is. */
  private _sampleAround(x: number, y: number): { ctx: CanvasRenderingContext2D; left: number; top: number } {
    const flat = this._flat();
    if (flat) return { ctx: this._ensureSamplingBuffer(flat), left: 0, top: 0 };
    const { ctx, rect, page } = this._loupeAround(x, y);
    if (page) {
      ctx.setTransform(1, 0, 0, 1, -rect.x, -rect.y);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(page.x, page.y, page.w, page.h);
      this._stackView.drawPart(ctx, page);
    }
    return { ctx, left: -rect.x, top: -rect.y };
  }

  /** What a colour that is being picked is for, as whoever paints with it calls it. */
  private _pickFor(of: ColourUse): string {
    const { activeTool } = this.ctx.state;
    if (of === 'stop' || of === 'map') return 'stop';
    return of === 'fill' || activeTool === 'fill' ? 'fill' : activeTool === 'text' ? 'text' : 'stroke';
  }

  /** What the chip says while a colour is being picked. */
  private get _pickText(): string | null {
    const { of, missed } = this._pick;
    if (!of) return null;
    const asks = `${this._selectionTool.touchHandles ? 'Tap' : 'Click'} the colour for the ${this._pickFor(of)}`;
    return missed ? `${this._noColour}. ${asks}` : asks;
  }

  /** The next press on the canvas gives the stroke or the fill its colour, or `ended` one, whatever is under way. */
  public pickColour(of: ColourUse, ended?: PickEnded) {
    if (this.isGestureActive() || this.ctx.state.childMode || this.ctx.imageEditable === false) {
      ended?.(null);
      return;
    }
    this._pick.start(of, ended);
    // Its keys are heard there, and the button that asked is going away.
    focusEditor(this);
  }

  public get isPicking(): boolean { return this._pick.on; }

  public callOffPick() { this._pick.callOff(); }

  /**
   * A key while a colour is being picked. Arrows show the loupe and move it,
   * Enter takes what it shows, and Escape calls the picking off, as does any
   * other key, which then does what it does. Modifiers and the keys of the
   * view leave it waiting. Returns whether the key was the pick's.
   */
  public onPickKey(e: KeyboardEvent): boolean {
    if (!this._pick.on) return false;
    const from = e.composedPath()[0], command = e.ctrlKey || e.metaKey;
    // A button that somebody went to by other ways than a press, its Cancel say, has them.
    if (isForFocused(e) && (e.key === 'Enter' || e.key === ' ')) return false;
    if (!command && !e.altKey) {
      if (e.key === 'Enter') {
        // (Still held from pressing the button that asked.)
        if (!e.repeat) this._pick.confirm();
        return true;
      }
      const step = this.stepOf(e.key), by = e.shiftKey ? 10 : 1;
      if (step) {
        // A slider of the navigator has them for the view.
        if (from instanceof HTMLInputElement) return false;
        this._pick.nudge({ x: step.x * by, y: step.y * by });
        return true;
      }
    }
    const isOfView = viewCommandForKey(e) || e.key === ' ' || (command && ['0', '=', '+', '-'].includes(e.key));
    if (isOfView || ['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock'].includes(e.key)) return false;
    this._pick.callOff();
    return e.key === 'Escape';
  }

  /** The loupe of a pick has a small canvas of its own, so that what is on the preview canvas stays there: typed text, a float's box, a crop. */
  private _showLoupe(loupe: { p: Point; at: Point } | null) {
    const canvas = this.shadowRoot?.querySelector<HTMLCanvasElement>('#loupe');
    if (!canvas) return;
    canvas.hidden = !loupe;
    if (!loupe) return;
    // With its border.
    sizeViewCanvas(canvas, LOUPE_SIZE + 2, LOUPE_HEIGHT + 2, this._density);
    this._drawLoupe(canvas.getContext('2d')!, loupe.p, { x: 1, y: 1 });
    canvas.style.translate = `${Math.round(loupe.at.x) - 1}px ${Math.round(loupe.at.y) - 1}px`;
  }

  /** An empty canvas for what the loupe shows round a document pixel: `rect` of the document, of which `page` is on it. */
  private _loupeAround(x: number, y: number): { ctx: CanvasRenderingContext2D; rect: PixelRect; page: PixelRect | null } {
    const ctx = (this._loupe ??= document.createElement('canvas')).getContext('2d', { willReadFrequently: true })!;
    const cells = loupePixels(this._view);
    ctx.canvas.width = ctx.canvas.height = cells;
    const rect = { x: x - (cells - 1) / 2, y: y - (cells - 1) / 2, w: cells, h: cells };
    return { ctx, rect, page: intersectRect(rect, { x: 0, y: 0, w: this._docWidth, h: this._docHeight }) };
  }

  private _ensureSamplingBuffer(layers: readonly PixelLayer[]): CanvasRenderingContext2D {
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
      const activeLayerId = this._ctx.value?.state.activeLayerId ?? null;
      for (const layer of layers) {
        if (!layer.visible) continue;
        ctx.globalAlpha = layer.opacity;
        // Includes active transform content at its z-position
        ctx.drawImage(this._layerWithTransform(layer, activeLayerId), 0, 0);
      }
      ctx.globalAlpha = 1;
      this._samplingDirty = false;
    }
    return ctx;
  }

  /** Whether colours are picked from the whole picture: with "this layer", too, where that has no pixels. */
  private get _samplesPicture(): boolean {
    // A mask shown alone is what there is to see.
    const { eyedropperSampleAll, maskAlone } = this.ctx.state, edited = this._edited();
    return !edited || (eyedropperSampleAll && !(maskAlone && edited.mask));
  }

  /** What there is to say where there is no colour to pick. */
  private get _noColour(): string { return `No colour there${this._samplesPicture ? '' : ' on this layer'}`; }

  /** Paints on with a colour picked from the drawing, or says that there is none, once in a drag. */
  private _pickColor(p: Point) {
    const color = this._sampleColor(p.x, p.y), nothing = this._noColour, isSaid = this._selectionTool.message === nothing;
    if (!color) {
      if (!isSaid) this._selectionTool.say(nothing);
      return;
    }
    if (isSaid) this._selectionTool.hush();
    if (this._edited()?.mask) this.ctx.setMaskColor(color);
    else this.ctx.setStrokeColor(color);
  }

  /** The colour to paint with that a place in the drawing gives, on a mask a grey; null for none. */
  private _sampleColor(docX: number, docY: number): string | null {
    // The document pixel under the pointer.
    const x = Math.floor(docX);
    const y = Math.floor(docY);
    if (x < 0 || y < 0 || x >= this._docWidth || y >= this._docHeight) return null;

    const mask = this._edited()?.mask;
    if (this._samplesPicture) {
      const { ctx, left, top } = this._sampleAround(x, y);
      const [r, g, b] = ctx.getImageData(x + left, y + top, 1, 1).data;
      return mask ? greyOf(r, g, b) : hexOf(r, g, b);
    }
    if (mask) {
      const grey = mask.mask.at(x, y);
      return hexOf(grey, grey, grey);
    }
    const [r, g, b, alpha] = this._activeLayer()!.canvas.getContext('2d')!.getImageData(x, y, 1, 1).data;
    if (alpha === 0) return null;
    const a = alpha / 255, onWhite = (v: number) => Math.round(v * a + 255 * (1 - a));
    return hexOf(onWhite(r), onWhite(g), onWhite(b));
  }

  /** What colours are picked from round a document pixel, for the loupe to show: a canvas, and where on it the document's corner is. */
  private _sampledAround(x: number, y: number): { ctx: CanvasRenderingContext2D; left: number; top: number } {
    if (this._samplesPicture) return this._sampleAround(x, y);
    const mask = this._edited()?.mask;
    if (!mask) return { ctx: this._activeLayer()!.canvas.getContext('2d')!, left: 0, top: 0 };
    const { ctx, rect, page } = this._loupeAround(x, y);
    if (page) {
      const image = new ImageData(page.w, page.h), coverage = mask.mask.read(page.x, page.y, page.w, page.h);
      for (let i = 0; i < coverage.length; i++) image.data.set([coverage[i], coverage[i], coverage[i], 255], i * 4);
      ctx.putImageData(image, page.x - rect.x, page.y - rect.y);
    }
    return { ctx, left: -rect.x, top: -rect.y };
  }

  private _renderEyedropperPreview(e: PointerEvent) {
    const previewCtx = this.previewCanvas.getContext('2d')!;
    previewCtx.clearRect(0, 0, this._vw, this._vh);
    this._guidesKey = '';
    this._drawLoupe(previewCtx, this._getDocPoint(e), loupeBeside(this._clientToView(e.clientX, e.clientY), this._vw));
  }

  /**
   * Draws the loupe at `at` for a point of the document. Its cells are
   * document pixels, read from what is picked from: the flattened document or
   * the active layer (not the display canvas, whose device pixels differ from
   * them by zoom and devicePixelRatio).
   */
  private _drawLoupe(ctx: CanvasRenderingContext2D, p: Point, at: Point) {
    const colour = this._sampleColor(p.x, p.y), pixel = { x: Math.floor(p.x), y: Math.floor(p.y) };
    const { ctx: source, left, top } = this._sampledAround(pixel.x, pixel.y);
    drawLoupe(ctx, at, pixel, this._view, { canvas: source.canvas, left, top }, colour);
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

  /** On macOS Ctrl+click opens it, and a transform and the selection's handles and outline use Ctrl+drag. */
  private _onContextMenu = (e: Event) => {
    if (this._transformManager || this._pick.on
      || (this._ctx.value?.state.activeTool === 'select' && (this._shownSelection || this._selectionTool.corners))) e.preventDefault();
  };

  /** Shift, Alt or Ctrl pressed or let go of while the mouse rests: the select tool's cursor says what a press would do now. */
  private _onModifierKey = (e: KeyboardEvent) => {
    if (!['Shift', 'Alt', 'Control', 'Meta'].includes(e.key)) return;
    this._modifiers = modifiersOf(e);
    if (this._drawing) this._regular.shift(e.shiftKey, e.timeStamp);
    if (this._spaceHeld && !this.isGestureActive()) {
      this._showCursor();
      return;
    }
    if (!this._pointerOnCanvas || this._transformManager || this._ctx.value?.state.activeTool !== 'select') return;
    this._selectionTool.hover({ x: this._lastPointerScreenX, y: this._lastPointerScreenY }, e.shiftKey);
    this.mainCanvas.style.cursor = this._toolCursor();
  };

  private _onWindowBlur = () => {
    this._stopAirbrush();
    this._bentUntil = null;
    this._engine.suspendAirbrush();
    this._sampleByAlt(false);
    this._modifiers = { shift: false, ctrl: false, alt: false };
    this._regular.shift(false, performance.now());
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
    const { activeTool, smudge } = this.ctx.state, brush = this._brushDescriptor, smudges = activeTool === 'smudge';
    if (!isStrokeTool(activeTool)) return;
    const brushSize = toolSize(this.ctx.state), hardness = smudges ? 1 - smudge.softness / 100 : activeTool === 'liquify' ? 1 : brush.hardness;

    const previewCtx = this.previewCanvas.getContext('2d')!;

    const cx = this._lastPointerScreenX;
    const cy = this._lastPointerScreenY;
    const outerRadius = (brushSize / 2) * this._zoom;

    // Over a handle, or while the centre is placed or the guides' points are edited, a press doesn't paint.
    if (this._guidePoints.editing || this._symmetryOverlay.cursorAt({ x: cx, y: cy })) return;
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
    if (hardness < 1 && (brush.tip.shape !== 'image' || (smudges && !smudge.brushTip))) {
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
    let x = this._lastPointerScreenX - w / 2;
    let y = this._lastPointerScreenY - h / 2;
    const limit = this._limit;
    if (limit) this._drawCutStamp(previewCtx, img, scale, limit);

    previewCtx.save();
    if (!isUpright(this._view)) {
      // It will lie as the page does.
      const { a, b, c, d } = viewLinear(this._view);
      previewCtx.transform(a, b, c, d, this._lastPointerScreenX, this._lastPointerScreenY);
      x = -w / 2;
      y = -h / 2;
    }
    if (!limit) {
      previewCtx.globalAlpha = STAMP_CURSOR_ALPHA;
      previewCtx.drawImage(img, x, y, w, h);
      previewCtx.globalAlpha = 1;
    }
    previewCtx.strokeStyle = 'rgba(255,255,255,0.9)';
    previewCtx.lineWidth = 1;
    previewCtx.setLineDash([4, 3]);
    previewCtx.strokeRect(x - 0.5, y - 0.5, w + 1, h + 1);
    previewCtx.restore();
  }

  /** The stamp at the pointer, with what the selection will cut off shown as of any stamp. */
  private _drawCutStamp(ctx: CanvasRenderingContext2D, img: HTMLImageElement, scale: number, limit: MaskLimit) {
    const at = toDocument(this._view, { x: this._lastPointerScreenX, y: this._lastPointerScreenY });
    const w = Math.max(1, img.naturalWidth * scale), h = Math.max(1, img.naturalHeight * scale), x = at.x - w / 2, y = at.y - h / 2;
    // What limits it would take what lies under it off too.
    ctx.clearRect(0, 0, this._vw, this._vh);
    ctx.save();
    applyView(ctx, this._view);
    this._drawLimitedInView(ctx, { x, y, w, h }, limit, view => {
      view.globalAlpha = STAMP_CURSOR_ALPHA;
      view.drawImage(img, x, y, w, h);
    }, 'all');
    ctx.restore();
    this._drawOverlays(ctx);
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

    if (isStrokeTool(activeTool) || activeTool === 'eyedropper' || activeTool === 'stamp') {
      this._clearPreview();

      if (this._altSampling || this._spaceHeld || this._pick.on || activeTool === 'eyedropper') {
        return;
      }

      // (One that is still being laid has nothing to do with the pointer.)
      const isDrawn = this._drawing && !this.laysOn;
      this._cursorDrawn = !isDrawn;
      if (activeTool === 'stamp') {
        this._renderStampCursor();
      } else if (!isDrawn) {
        this._renderBrushCursor();
      } else if (this._hold?.line) {
        this._renderFigure(previewCtx, this._hold.line);
      }
    } else if (activeTool === 'select') {
      this._clearPreview();
    } else if (this._guidesKey || this._overlayKey || this._symmetryOverlay.visible || activeTool === 'fill' || this._cursorDrawn) {
      // (Fill has its rings to clear even when no guides show, and the ring of the brush is there until another tool comes.)
      // The guides come and go with the shape tools too, over the shape being drawn.
      if (this._drawing && this._shapeTo && isShapeTool(activeTool)) this._renderShapePreview(activeTool, this._shapeTo);
      else this._clearPreview();
      // Text that was put away is back just as the handles of the selection go.
      if (this._textEditing) this._renderTextPreview();
      const at = { x: this._lastPointerScreenX, y: this._lastPointerScreenY };
      if (activeTool === 'fill' && this._pointerOnCanvas && !this._spaceHeld && !this._pick.on && !this._guidePoints.editing && !this._symmetryOverlay.cursorAt(at)) {
        this._renderCopyRings(previewCtx, this._symmetryOverlay.copiesOf(at), 4);
      }
    }
  }

  /** A thin line where the figure that is held is by now, until the brush has laid it there. */
  private _renderFigure(ctx: CanvasRenderingContext2D, points: readonly Point[]) {
    ctx.save();
    ctx.beginPath();
    for (const p of points) {
      const { x, y } = toView(this._view, p);
      ctx.lineTo(x, y);
    }
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(0,0,0,0.7)';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }

  /** The shape under way with the pointer at `to`. */
  private _shapeWith(tool: ShapeType, to: Point): DrawnShape {
    const figure = this._guidedFigure;
    if (figure && tool === 'line') return { tool, end: figure.lineTo(to), quad: null };
    if (figure && (tool === 'rectangle' || tool === 'circle')) {
      return { tool, end: to, quad: figure.quadTo(to, { width: this._docWidth, height: this._docHeight }, this._regular.on) };
    }
    return { tool, end: this._regular.on ? regularEnd(tool, this._startPoint!, to) : to, quad: null };
  }

  private _renderShapePreview(tool: ShapeType, to: Point) {
    this._shapeTo = to;
    const shape = this._shapeDrawn = this._shapeWith(tool, to);
    if (shape.quad) this._planeName.show(this._guidedFigure!.planeAt(to));
    const limit = this._strokeLimit;
    const previewCtx = this.previewCanvas.getContext('2d')!;
    previewCtx.clearRect(0, 0, this._vw, this._vh);
    this._cursorDrawn = false;
    this.classList.add('shaping');
    // Preview on overlay with pan transform
    previewCtx.save();
    applyView(previewCtx, this._view);
    const draw = (ctx: Ctx2D) => this._drawShape(ctx, shape), inPicture = this._showsPicture;
    if (limit) {
      // Beyond the page too, where the preview of a shape goes on as well.
      const box = around(this._shapeBoxes(shape));
      this._drawLimitedInView(previewCtx, box, limit, draw, inPicture ? 'cut off' : 'all');
    } else if (!inPicture) {
      draw(previewCtx);
    }
    previewCtx.restore();
    // Symmetry's lines lie over it, as they will once it is let go of. (What limits it would have taken those under it off too.)
    this._drawOverlays(previewCtx);
    if (inPicture) this._showLive();
  }

  /**
   * Lays what `draw` paints within `region` (document pixels) on `target`, a
   * view canvas under a transform that maps those, as a commit under `limit`
   * leaves it. It is drawn once, on a scratch canvas like `target`, limited
   * there, and laid with `target`'s own blend mode and alpha. `all` is for a
   * `target` that is still empty there: what the limit holds back then shows
   * faintly, so that paint of alpha a comes out as a × (m + 0.25 × (1 − m))
   * under coverage m. So is `cut off`, which shows that and nothing else.
   */
  private _drawLimitedInView(
    target: CanvasRenderingContext2D, region: PixelRect, limit: MaskLimit, draw: (ctx: CanvasRenderingContext2D) => void,
    show: 'what lands' | 'cut off' | 'all' = 'what lands',
  ) {
    const { width, height } = target.canvas, m = target.getTransform();
    // The bitmap's pixels it takes, with those its smoothed edge may reach. Only they are worked on.
    const lies = boxUnder(m, region), inView = roundOut({ x: lies.x - 1, y: lies.y - 1, w: lies.w + 2, h: lies.h + 2 });
    const box = intersectRect(inView, { x: 0, y: 0, w: width, h: height });
    if (!box) return;
    const { x, y, w, h } = box;
    const scratch = this._limitedViewCanvas ??= document.createElement('canvas');
    if (scratch.width !== width || scratch.height !== height) {
      scratch.width = width;
      scratch.height = height;
    }
    const ctx = scratch.getContext('2d');
    if (!ctx) {
      // Without memory for it nothing shows this once: it is only a preview.
      freeCanvas(scratch);
      return;
    }
    const lay = () => {
      target.setTransform(1, 0, 0, 1, 0, 0);
      target.drawImage(scratch, x, y, w, h, x, y, w, h);
      target.setTransform(m);
    };
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(x, y, w, h);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.setTransform(m);
    ctx.save();
    draw(ctx);
    ctx.restore();
    target.save();
    if (show !== 'what lands') {
      target.setTransform(1, 0, 0, 1, 0, 0);
      target.beginPath();
      target.rect(x, y, w, h);
      target.clip();
      target.globalAlpha = CUT_OFF_ALPHA;
      lay();
      target.globalAlpha = 1;
      limit.erase(target);
      // The two parts add up where the limit is soft.
      target.globalCompositeOperation = 'lighter';
    }
    if (show !== 'cut off') limit.apply(ctx);
    ctx.restore();
    if (show !== 'cut off') lay();
    target.restore();
  }

  /** Lets go of the scratch canvases for what is limited or live once that has ended. */
  private _freeLimitedView() {
    if (this._drawing || this._textEditing || this._transformManager) return;
    // The cursor of a stamp is drawn anew with each move.
    if (this._pointerOnCanvas && this.ctx.state.activeTool === 'stamp' && this._limit) return;
    for (const canvas of [this._limitedViewCanvas, this._livePainted?.canvas]) if (canvas) canvas.width = canvas.height = 0;
    this._limitedViewCanvas = null;
    this._livePainted = null;
  }

  /** The shape under way, with its symmetry copies: the same call for the preview and the layer. */
  private _drawShape(ctx: Ctx2D, { tool, end, quad }: DrawnShape) {
    const { stroke, fill } = this._paint, how = [stroke, fill, this.ctx.state.useFill, this._brushDescriptor.size] as const;
    if (quad) drawGuidedShape(ctx as CanvasRenderingContext2D, this._strokeSymmetry, tool as GuidedShape, quad, ...how);
    else drawSymmetricShape(ctx as CanvasRenderingContext2D, this._strokeSymmetry, tool, this._startPoint!, end, ...how);
  }

  /** The box around each of its copies, whether that is on the page or not. */
  private _shapeBoxes({ tool, end, quad }: DrawnShape): PixelRect[] {
    const { size } = this._brushDescriptor;
    return quad ? guidedShapeBoxes(this._strokeSymmetry, tool as GuidedShape, quad, size) : symmetricShapeBoxes(this._strokeSymmetry, this._startPoint!, end, size);
  }

  /** Where the shape under way can paint. */
  private _shapeRegion(shape: DrawnShape): PixelRect | PixelRect[] {
    return shapeRegion(this._shapeBoxes(shape), this._docWidth, this._docHeight);
  }

  // --- Pointer events ---

  /** Has the pointer's events come here wherever it goes until it is let go of, which for a press being played back it may have been. */
  private _capture(e: PointerEvent) {
    if (this._replayingTap) return;
    try { this.mainCanvas.setPointerCapture(e.pointerId); } catch { /* already gone */ }
  }

  private _onPointerDown(e: PointerEvent) {
    this.longWork?.runSoon();
    this.finishPendingFill();
    this.shadeSelection(false);
    // (One that may come to nothing is no press yet.)
    if (!isDismissingPress(e)) this._selectionTool.dropOffer();
    // Re-measure once per gesture: panels and toolbars may have shifted the canvas
    // since the last pointer interaction.
    this._invalidateCanvasRect();
    this._modifiers = modifiersOf(e);
    if (!this._replayingTap && !this._playingBack) {
      // A touch while a pen is down is a resting palm, not a second finger.
      if (e.pointerType === 'touch' && [...this._pointers.values()].some(p => p.type === 'pen')) {
        this._palmPointers.add(e.pointerId);
        return;
      }
      // Beside one that holds a figure it says that this is to be regular, and is no pinch.
      if (e.pointerType === 'touch' && this._hold?.takesFinger) {
        this._regular.finger(e.pointerId, true, e.timeStamp);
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
        this._undecidedPress = null;
        this._endPinch();
      }
      // A primary pointer means no other of its kind is down: any still
      // listed lost its release (lifted off the canvas, say). What it drew or
      // moved ends where it was, as a step of its own, or that could never be
      // undone, or would be gone.
      if (e.isPrimary) {
        if ([...this._pointers.values()].some(({ type }) => type === e.pointerType)) this.finishStroke();
        for (const [id, p] of this._pointers) {
          if (id !== e.pointerId && p.type === e.pointerType) this._pointers.delete(id);
        }
        if (this._pointers.size < 2) this._endPinch();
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
          this._capture(e);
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

    if (this._spaceHeld && !this._replayingTap && !this._pressDecided && !this._playingBack) {
      if (e.shiftKey) this._startTurn(e);
      else this._startPan(e);
      return;
    }

    // A colour is being picked: whatever lies here, the press is for that.
    if (this._pick.on && !this._replayingTap && !this._pressDecided && !this._playingBack) {
      // Text being typed gets its keyboard back as the finger lifts, which what the browser makes of the tap would take away.
      e.preventDefault();
      this._capture(e);
      this._pick.press(e.pointerId, this._clientToView(e.clientX, e.clientY));
      return;
    }

    // The press that closes a popover would paint where it lands. (A float's ✓/✗ is meant all the same.)
    // So would the second of a double click that picked a colour, wherever that is.
    const picks = repeats(this._pickEnd, e);
    if (!this._replayingTap && !this._pressDecided && (picks || (takeDismissingPress(e) && !this._transformManager?.hitTestButton(this._getDocPoint(e))))) {
      this._undecidedPress = { down: e, moves: [], taps: false };
      this._capture(e);
      // Text being typed keeps its field, as below.
      if (this.ctx.state.activeTool === 'text') e.preventDefault();
      return;
    }

    if (this.laysOn || this._waitsForSelection(e)) {
      this._holdPress(e);
      return;
    }

    const tm = this._transformManager;
    const hand = this.ctx.state.activeTool === 'hand';
    // The selection's handles, where they show, judge the press as they were drawn first.
    const selects = !tm && (this.ctx.state.activeTool === 'select' || (this.ctx.state.activeTool === 'move' && this._shownSelection !== null));
    if (!selects) this._selectionTool.touchHandles = e.pointerType === 'touch';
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
      tm.onPointerDown(p, modifiersOf(e), clickSlop(e.pointerType));
      this._capture(e);
      return;
    }

    const { activeTool } = this.ctx.state;

    // While the guides' points are edited a press is on one of their handles, or pans.
    if (this._guidePoints.editing) {
      if (this._guidePoints.pointerDown(this._clientToView(e.clientX, e.clientY), e.pointerType === 'touch')) {
        this._capture(e);
        this.mainCanvas.style.cursor = this._toolCursor();
      } else {
        this._startPan(e);
      }
      return;
    }

    // The symmetry's centre: one of its handles, or "Move centre". Before the tap tools: it is dragged,
    // so it needs the press itself, not one played back when the finger has gone.
    if (!this._replayingTap && this._symmetryOverlay.pointerDown(this._clientToView(e.clientX, e.clientY), e.pointerType === 'touch')) {
      this._capture(e);
      return;
    }

    if (e.pointerType === 'touch' && !this._replayingTap && (
      activeTool === 'stamp' || activeTool === 'fill' || activeTool === 'eyedropper'
      // A new text box, or committing one by tapping outside it.
      || (activeTool === 'text' && (!this._textEditing || !this._isInTextBox(this._getDocPoint(e)))))) {
      // Keeps the text box's textarea focusable, as below.
      if (activeTool === 'text') e.preventDefault();
      // The second press of a double-click on ✓/✗ is judged when it lands,
      // not when the finger lifts (a held press would outlast the window).
      if (activeTool === 'stamp' && this._repeatsFloatButton(e)) return;
      this._pendingTap = { pointerId: e.pointerId, down: e };
      return;
    }

    // Alt-hold eyedropper modifier for drawing tools
    if (this._picksByAlt(e)) {
      this._sampleByAlt(true);
      this._pickColor(this._getDocPoint(e));
      return;
    }

    // Hand tool → pan
    if (activeTool === 'hand') {
      this._startPan(e);
      return;
    }

    if (activeTool === 'crop') {
      this._capture(e);
      const p = this._getDocPoint(e);
      this._handleCropPointerDown(p, e.pointerType === 'touch');
      return;
    }

    // Eyedropper tool → sample color
    if (activeTool === 'eyedropper') {
      this._pickColor(this._getDocPoint(e));
      return;
    }

    // Selecting changes no layer, so it works on a hidden one too; what would
    // change it (lifting) says why it doesn't.
    if (selects) {
      if (activeTool === 'select' && this._repeatsFloatButton(e)) return;
      // Child Mode shows no selection, so none is made there either.
      if (this.ctx.state.childMode) return;
      this._capture(e);
      this._selectionTool.pointerDown(this._clientToView(e.clientX, e.clientY), e.pointerType, modifiersOf(e), e.timeStamp);
      return;
    }

    // All tools below change the active layer's pixels or its mask: not of one that is hidden or has neither
    if (this._needsPlace && e.pointerType === 'touch' && !this._replayingTap && !this._playingBack && !this._pressDecided) {
      this._undecidedPress = { down: e, moves: [], taps: true };
      this._capture(e);
      return;
    }
    const { layers } = this.ctx.state;
    this._addedByPress = null;
    if (!this._takePlace(activeTool !== 'eraser' && activeTool !== 'move')) return;
    if (this.ctx.state.layers.length > layers.length) this._addedByPress = this.ctx.state.activeLayerId;

    // Move tool → translate the active layer, its mask, or a group
    if (activeTool === 'move') {
      const group = this._groupToTake(), nowhere = { x: 0, y: 0 };
      if (group ? this._refusesHidden(group) : !this._targetToChange()) return;
      this._capture(e);
      // The layer as it was is what gets moved: the copy captured for
      // history, which nothing writes to until the move ends.
      if (!group && !this._captureBeforeLift()) return;
      this._move = { start: this._getDocPoint(e), by: nowhere, from: group ? null : this._beforeDrawCanvas, shown: nowhere };
      return;
    }
    const target = this._targetToChange({ paints: true });
    if (!target) return;

    // A held tap's pointer is gone by the time it is carried out.
    this._capture(e);
    const p = this._getDocPoint(e);

    if (activeTool === 'fill') {
      // The document pixel under the pointer.
      const fx = Math.floor(p.x);
      const fy = Math.floor(p.y);
      if (fx >= 0 && fy >= 0 && fx < this._docWidth && fy < this._docHeight) {
        const selection = this._limit?.mask ?? null;
        if (selection && selection.at(fx, fy) === 0) this._selectionTool.say(ONLY_SELECTED);
        else {
          const { fillTolerance, childMode } = this.ctx.state;
          this._fill = {
            plan: planSymmetricFill(
              target.ctx, fx, fy, this._symmetryTransforms(), this._paint.stroke,
              // Child Mode has no setting for it.
              childMode ? DEFAULT_FILL_TOLERANCE : fillTolerance, target.alphaLocked, selection,
              childMode ? this._pictureAround(target.layer as PixelLayer, fx, fy) : undefined),
            target,
            colour: this._paint.stroke,
          };
          this._advanceFill(false);
          if (this._fill) this.dispatchEvent(new Event('fill-pending-change', { bubbles: true, composed: true }));
        }
      }
      return;
    }

    if (activeTool === 'stamp') {
      if (this._repeatsFloatButton(e)) return;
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
        );
      } else {
        this._selectionTool.say('Choose an image to stamp with first');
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
            // Brings up a phone's keyboard, if it was away.
            this._textAreaEl.focus({ preventScroll: true });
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
      this._openText({ text: '', caret: [0, 0], ...this._playedText, position: p });
      if (this._playedText) this._dispatchPendingTextChange();
      return;
    }

    this._drawing = true;
    this._lastPoint = p;
    this._startPoint = p;
    this._shapeDrawn = this._shapeTo = null;
    this._strokeSymmetry = this._symmetryTransforms();
    this._strokeLimit = this._limit;
    // Shift that says whether this follows the guides counts for nothing else until it is pressed anew.
    const { guides = NO_GUIDES } = this.ctx.state, guide = followsGuides(activeTool) ? this._guide : null;
    const follows = guide && guides.follow !== e.shiftKey ? guide : null, isStroke = isStrokeTool(activeTool), scale = () => this._screenScale();
    this._guided = follows && isStroke ? new GuidedStroke(follows, p, scale) : null;
    this._guidedFigure = follows && !isStroke ? new GuidedFigure(follows, p, scale) : null;
    this._regular.begin(e.shiftKey, guide !== null);

    if (activeTool === 'smudge') {
      this._clearPreview();
      if (!this._beginSmudge(target)) return;
      this._strokeTo(this._sampleOf(e, p));
      if (this._layDabs(DABS_MS)) this.scheduleComposite(false);
      this.composite();
    } else if (activeTool === 'gradient') {
      this._takeHold(target, e, p);
    } else if (activeTool === 'liquify') {
      this._clearPreview();
      if (this._beginBending(target, e, p)) this.scheduleComposite(false);
    } else if (isStroke) {
      // Clear the brush cursor ring from the preview canvas before drawing starts
      this._clearPreview();
      const { stroke, fill } = this._paint;
      let brush = this._brushDescriptor, color = stroke, eraser = activeTool === 'eraser';
      if (eraser && target.mask) {
        // There is nothing to take off a mask: it paints the opposite, plainly.
        eraser = false;
        color = oppositeGrey(stroke);
        brush = { ...brush, blendMode: 'normal', ink: { ...brush.ink, wetness: 0 }, color: getDefaultDescriptor().color };
      }
      const begun = this._beginStroke({
        brush, color, eraser,
        options: {
          seed: freshSeed(),
          stabilizerMs: stabilizerTimeConstant(this.ctx.state.stabilizer),
          secondaryColor: fill,
          alphaLocked: target.alphaLocked,
          symmetry: this._strokeSymmetry,
          limit: this._strokeLimit,
          viewScale: this._screenScale(),
        },
      });
      if (!begun) return;
      this._watchHold(e);
      const at = this._sampleOf(e, p);
      this._hold?.moveTo(at);
      this._strokeTo(at);
      this._startAirbrush();
      this.composite();
    }
  }

  /**
   * Whether a press has to wait for a selection that is still being worked
   * out: all that paint, move or select do; those that only look, or draw a
   * crop rectangle, don't.
   */
  private _waitsForSelection(e: PointerEvent): boolean {
    if (!this._selectionTool.jobs.running || this._playingBack || this._replayingTap) return false;
    const { activeTool } = this.ctx.state;
    return activeTool !== 'hand' && activeTool !== 'crop' && activeTool !== 'eyedropper' && !this._picksByAlt(e);
  }

  /** Whether Alt has the pointer pick a colour, as it has with a tool that paints in one. */
  private _picksByAlt({ altKey }: PointerEvent): boolean {
    const { activeTool, smudge } = this.ctx.state;
    return altKey && activeTool !== 'liquify' && (activeTool === 'smudge' ? smudge.finger : isStrokeTool(activeTool));
  }

  private _holdPress(e: PointerEvent) {
    this._capture(e);
    // Text being typed keeps its field, as with a press that acts at once.
    if (this.ctx.state.activeTool === 'text') e.preventDefault();
    const press: HeldPress = { pointerId: e.pointerId, events: [], context: this.ctx, epoch: this._revisionEpoch, dropped: false };
    this._heldPress = press;
    this._recordHeld('down', e);
    // (A finger's box opens as that lifts.)
    if (e.pointerType !== 'touch') this._typeAhead(press);
    if (this.laysOn) {
      this._pressesAfter.push(press);
      return;
    }
    this._selectionTool.jobs.whenSettled(() => {
      this.longWork?.runWaiting();
      this._playBack(press);
    }, () => this._dropHeld(press));
  }

  /** Adds an event to the press that waits, with the view it was made in and where that was. */
  private _recordHeld(type: 'down' | 'move' | 'up', event: PointerEvent) {
    this._heldPress!.events.push({ type, event, view: this._view, place: this._place });
  }

  private _dropHeld(press: HeldPress | null) {
    if (!press) return;
    press.dropped = true;
    if (this._heldPress === press) this._heldPress = null;
    if (this._typingFor === press) this._stopTypingAhead();
  }

  /**
   * Has the text field take what is typed from now on, for the box that a
   * press which waits will open: within that press, or a phone wouldn't bring
   * up its keyboard. One after that lies beside that box, and closes it.
   */
  private _typeAhead(press: HeldPress) {
    if (press.context.state.activeTool !== 'text' || this._textEditing || !this._textAreaEl) return;
    if (this._typingFor) {
      this._stopTypingAhead();
      return;
    }
    this._typingFor = press;
    this._textAreaEl.value = '';
    this._textAreaEl.focus({ preventScroll: true });
  }

  /** The box is as it is by now: what else is typed isn't for it. */
  private _stopTypingAhead() {
    if (!this._typingFor) return;
    this._typingFor.typed = this._typed();
    this._typingFor = null;
    this._emptyTextField();
    this.requestUpdate();
  }

  /** What is in the text field. */
  private _typed(): Typed {
    const { value: text, selectionStart, selectionEnd } = this._textAreaEl!;
    return { text, caret: [selectionStart, selectionEnd] };
  }

  /**
   * Does what a press that waited would have done, by handling its events
   * now, each in the view it was made in, with the tool and settings of the
   * press. If its pointer is still down, the rest follows as it comes.
   */
  private _playBack(press: HeldPress) {
    const released = this._heldPress !== press;
    if (!released) this._heldPress = null;
    // Another document, or one of another size, has other pixels under it.
    if (press.dropped || press.epoch !== this._revisionEpoch) {
      this._dropHeld(press);
      return;
    }
    // What is typed stays in the field, which may be in the middle of a composition.
    this._playedText = this._typingFor === press ? this._typed() : press.typed ?? null;
    this._asAsked(press.context, () => {
      const { _view, _pointers, _panning, _dragTurn, _pinching, _lastPointerScreenX, _lastPointerScreenY, _heldPress } = this;
      this._playingBack = true;
      // Whatever pointers do at the moment (they may pan, or hold the next press, which a mouse makes under the same id) is nothing to it.
      Object.assign(this, { _pointers: new Map(), _panning: false, _dragTurn: null, _pinching: false, _heldPress: null });
      let clock = press.events[0].event.timeStamp;
      // An airbrush builds up while it is held, too, and Liquify may bend on.
      const passTime = (until: number) => {
        for (; clock < until; clock += 16) {
          if (this._drawing && this._engine.airbrushActive) this._engine.tick(clock);
          if (this._passTime(clock)) this._layDabs(Infinity);
        }
        clock = until;
      };
      try {
        for (const { type, event, view, place } of press.events) {
          this._view = view;
          this._placeThen = place;
          passTime(event.timeStamp);
          this._regular.passTime(event.timeStamp);
          if (type === 'down') this._onPointerDown(event);
          else if (type === 'move') this._onPointerMove(event);
          else this._onPointerUp(event);
        }
        if (!released) passTime(performance.now());
      } finally {
        this._playingBack = false;
        this._placeThen = null;
        Object.assign(this, { _view, _pointers, _panning, _dragTurn, _pinching, _lastPointerScreenX, _lastPointerScreenY, _heldPress });
        // A float it made is where the view was then.
        this._transformManager?.updateViewport(_view);
      }
    });
    this._playedText = null;
    if (this._typingFor === press) {
      this._typingFor = null;
      // No box came of it: on a layer that can't be painted on, say.
      if (!this._textEditing) this._emptyTextField();
    }
    this._renderPreview();
    this.composite();
  }

  /**
   * Runs what had to wait as it would have run when it was asked for: on the
   * layer that was active then, with the tool, colours and settings of then.
   * Work is finished on the way there and back, as going to another layer or
   * tool finishes it, or a float would come down on a layer it isn't from.
   * Does nothing, and returns false, if that layer is gone.
   */
  private _asAsked(asked: DrawingContextValue, run: () => void): boolean {
    const now = this._ctx.value;
    if (!now?.state.layers.some(l => l.id === asked.state.activeLayerId)) return false;
    const { layers, documentWidth, documentHeight } = now.state;
    const goTo = (to: DrawingContextValue) => {
      const { activeLayerId, activeTool, editMask } = this._ctx.value!.state, { state } = to;
      if (state.activeLayerId !== activeLayerId || state.editMask !== editMask
        || (state.activeTool !== activeTool && !(keepsFloat(state.activeTool) && this._transformManager) && !this.laysOnWith(state.activeTool))) {
        this._selectionTool.finish();
        // A crop being set up meanwhile is nothing to it.
        this.finishWork({ keepCrop: true });
      }
      this._ctx.value = to;
    };
    const then = { ...asked, state: { ...asked.state, layers, documentWidth, documentHeight } };
    // Nor is what was meant for a mask anything to the layer it is gone from.
    if (editedMask(asked.state) && !editedMask(then.state)) return false;
    goTo(then);
    try {
      run();
    } finally {
      // It may have added a layer to work on, which `now` doesn't know of.
      const latest = this._ctx.value;
      goTo(latest && latest !== then ? latest : now);
    }
    return true;
  }

  /** Whether a press is the second of a double-click on a float's ✓ or ✗, which means nothing to the tool under it. */
  private _repeatsFloatButton(e: PointerEvent): boolean {
    const ended = this._floatButtonEnd;
    this._floatButtonEnd = null;
    return repeats(ended, e);
  }

  private _onPointerMove(e: PointerEvent) {
    if (this._palmPointers.has(e.pointerId)) return;
    // A mouse release never seen (a context menu took it, say) leaves a
    // gesture running with no button held: end it where it was last pressed.
    const tracked = this._pointers.get(e.pointerId);
    if (e.pointerType === 'mouse' && e.buttons === 0 && tracked) {
      this._onPointerUp(releasedAt(e, tracked.x, tracked.y));
      this._pointersChanged();
      return;
    }
    // A stroke that is being put back as it was drawn goes on from there.
    if (tracked && this._drawing) this.longWork?.runSoon();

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
    this._modifiers = modifiersOf(e);

    const held = this._undecidedPress;
    if (held && held.down.pointerId === e.pointerId) {
      // Its release went unseen (the canvas was out of the page): it is over.
      if (!tracked) {
        this._undecidedPress = null;
        return;
      }
      held.moves.push(e);
      // A finger or pen tap drifts more than a click.
      if (Math.hypot(e.clientX - held.down.clientX, e.clientY - held.down.clientY) > (e.pointerType === 'mouse' ? 4 : 10)) {
        this._actOnPress(held);
      }
      return;
    }

    if (this._heldPress?.pointerId === e.pointerId) {
      this._recordHeld('move', e);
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

    if (this._dragTurn) {
      this._updateTurn(e);
      return;
    }

    // Nothing that shows what a tool would do here.
    if (this._spaceHeld && !tracked) {
      this._showCursor();
      return;
    }

    if (!this._playingBack && (this._pick.on || this._pick.has(e.pointerId))) {
      this._pick.move(e.pointerId, view, e.pointerType === 'touch');
      return;
    }

    if (this._symmetryOverlay.dragging) {
      this._symmetryOverlay.pointerMove(view);
      return;
    }

    if (this._guidePoints.editing) {
      this._guidePoints.pointerMove(view);
      this.mainCanvas.style.cursor = this._toolCursor();
      return;
    }

    // Once it lifts pixels this very move is the float's.
    if (this._selectionTool.pressed
      && this._selectionTool.pointerMove(view, modifiersOf(e), coalescedSamples(e).map(s => this._clientToView(s.clientX, s.clientY)))) return;

    // TransformManager intercepts all pointer events when active
    if (this._transformManager) {
      const p = this._getDocPoint(e);
      const modifiers = modifiersOf(e);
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
        this._pickColor(this._getDocPoint(e));
      };

      if (activeTool === 'eyedropper') {
        this._renderEyedropperPreview(e);
        pickHere();
        return;
      }

      if (this._altSampling || this._picksByAlt(e)) {
        // What is picked from has to be there.
        if (this.laysOn) this.longWork!.runWaiting();
        this._sampleByAlt(e.altKey);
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

    if (activeTool === 'move' && this._move) {
      // (Let go of, it only waits to be put down.)
      if (!tracked) return;
      const p = this._getDocPoint(e);
      let dx = p.x - this._move.start.x;
      let dy = p.y - this._move.start.y;
      // Shift constrains to dominant axis
      if (e.shiftKey) {
        if (Math.abs(dx) > Math.abs(dy)) {
          dy = 0;
        } else {
          dx = 0;
        }
      }
      this._move.by = { x: Math.round(dx), y: Math.round(dy) };
      const flat = this._flat() !== null;
      if (flat) this._layMove();
      this.scheduleComposite(flat);
      return;
    }

    if (activeTool === 'select') {
      if (e.pointerType !== 'touch') this._selectionTool.hover(view, e.shiftKey);
      this.mainCanvas.style.cursor = this._toolCursor();
      return;
    }

    if (activeTool === 'stamp') {
      this._renderPreview();
      return;
    }

    // Render brush cursor when hovering (not drawing)
    if ((!this._drawing || this.laysOn) && (isStrokeTool(activeTool) || activeTool === 'fill')) {
      this._renderPreview();
    }
    if (!this._drawing && usesSymmetry(activeTool)) {
      this.mainCanvas.style.cursor = this._symmetryOverlay.cursorAt(view) ?? this._toolCursor();
    } else if (activeTool === 'gradient') this.mainCanvas.style.cursor = this._toolCursor();

    if (!this._drawing || !this._lastPoint) return;
    const p = this._getDocPoint(e);
    this._regular.shift(e.shiftKey, e.timeStamp);

    if (this._gradientDrag) {
      this._gradientDrag.moveTo(p, this._view);
      this._followDrag();
    } else if (this._bending) {
      for (const sample of coalescedSamples(e)) {
        this._bending.moveTo({ ...(sample === e ? p : this._getDocPoint(sample)), pressure: normalizePointerPressure(sample) });
      }
      this._bentUntil ??= e.timeStamp;
      this._lastPoint = p;
      this.scheduleComposite(false);
    } else if (isStrokeTool(activeTool)) {
      let drawn = false;
      // A fast pen reports several samples per frame; feed the brush each one
      // rather than letting the spline guess the curve between frames.
      // Samples that don't move still count: their time lets the stabilizer
      // catch up, and their pressure may be a lift.
      for (const sample of coalescedSamples(e)) {
        const at = this._sampleOf(sample, sample === e ? p : undefined);
        if (this._hold && !this._hold.moveTo(at)) continue;
        const to = this._guided ? this._guided.follow(at) : at;
        if (!to) continue;
        this._strokeTo(to);
        drawn = true;
      }
      this._lastPoint = p;
      // A blur stopped the loop; a pen still moving brings it back.
      this._startAirbrush();
      // The stroke stays in the engine's buffer until pointerup; the layer is unchanged.
      if (drawn) this.scheduleComposite(false);
    } else if (isShapeTool(activeTool)) {
      this._renderShapePreview(activeTool, p);
    }
  }

  /** Has a press do what it would have done at once, and its moves so far. */
  private _actOnPress({ down, moves }: NonNullable<DrawingCanvas['_undecidedPress']>) {
    this._undecidedPress = null;
    this._pressDecided = true;
    try {
      this._onPointerDown(down);
    } finally {
      this._pressDecided = false;
    }
    for (const move of moves) this._onPointerMove(move);
  }

  /**
   * Child Mode shows no layers, so what paints, moves or pastes there first
   * has the app choose one on which that shows, or with `mayAdd` add one.
   * Returns whether there is such a layer; elsewhere what is active is meant.
   */
  private _takePlace(mayAdd: boolean): boolean {
    return !this._needsPlace || this.ctx.takePaintPlace(mayAdd);
  }

  private get _needsPlace(): boolean {
    const { childMode, layers, activeLayerId } = this.ctx.state;
    return childMode && paintPlace(layers, activeLayerId) !== activeLayerId;
  }

  /** What the pointer is over once a gesture ends, while a transform is still active. */
  private _refreshTransformCursor(e: PointerEvent) {
    if (this._transformManager && !this._spaceHeld) this.mainCanvas.style.cursor = this._transformCursor(this._getDocPoint(e));
  }

  /** The cursor over `p` during a transform; under the hand tool, which only pans, the float's own except on ✓/✗. */
  private _transformCursor(p: Point): string {
    const cursor = this._transformManager!.getCursor(p);
    return this.ctx.state.activeTool === 'hand' && cursor !== 'pointer' ? 'grab' : cursor;
  }

  private _onPointerUp(e: PointerEvent) {
    if (this._endPalm(e)) return;
    if (this._drawing) this.longWork?.runSoon();
    // Remove pointer from tracking
    this._pointers.delete(e.pointerId);
    this._refitIfReleased();

    // End pinch mode when fewer than 2 pointers
    if (this._pinching) {
      if (this._pointers.size < 2) this._endPinch();
      return;
    }

    if (!this._ctx.value) return;

    if (!this._playingBack && this._pick.release(e.pointerId, this._clientToView(e.clientX, e.clientY), e.pointerType === 'touch')) {
      if (!this._pick.on) this._pickEnd = { time: e.timeStamp, x: e.clientX, y: e.clientY };
      return;
    }

    if (this._heldPress?.pointerId === e.pointerId) {
      this._recordHeld('up', e);
      if (e.pointerType === 'touch') this._typeAhead(this._heldPress);
      this._heldPress = null;
      return;
    }

    const undecided = this._undecidedPress;
    if (undecided?.down.pointerId === e.pointerId) {
      if (undecided.taps) {
        this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
        this._actOnPress(undecided);
        this._onPointerUp(e);
      } else {
        this._undecidedPress = null;
        this._renderPreview();
      }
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
      const { rect: r } = this._placeThen ?? this._place;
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
    if (this._panning || this._dragTurn) {
      this._endPan();
      this._endTurn();
      this._refreshTransformCursor(e);
      return;
    }

    if (this._symmetryOverlay.dragging) {
      this._symmetryOverlay.pointerUp();
      return;
    }

    if (this._guidePoints.dragging) {
      this._guidePoints.pointerUp();
      this.mainCanvas.style.cursor = this._toolCursor();
      return;
    }

    if (this._selectionTool.pressed) {
      // Where it was let go of counts, though no move reported it.
      this._onPointerMove(e);
      if (this._selectionTool.pressed) {
        this._selectionTool.pointerUp();
        this.mainCanvas.style.cursor = this._toolCursor();
        return;
      }
    }

    // TransformManager intercepts all pointer events when active
    this._liftedByPress = false;
    if (this._transformManager) {
      const p = this._getDocPoint(e);
      const result = this._transformManager.onPointerUp(p);
      if (result === 'commit' || result === 'commit-button') {
        this.acceptTransform({ deselect: result === 'commit' });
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

    if (this._gradientDrag) {
      // (Nor does it matter to one that is being laid that a pointer lifts.)
      if (!this._lastPoint) return;
      this._gradientDrag.moveTo(this._getDocPoint(e), this._view);
      this._followDrag();
      this._lastPoint = null;
      const work = this._gradient;
      this._soon(LAYING, () => {
        this._endStroke();
        this.composite();
      }, work?.held ? work.size : 0);
      this.mainCanvas.style.cursor = this._toolCursor();
      return;
    }

    // If a brush/shape stroke was in progress but the tool changed mid-stroke
    // (e.g. via keyboard shortcut), finalize the orphaned stroke now.
    // Select, stamp, move, hand, and fill never set _drawing, so _drawing
    // being true here means the tool switched away from a brush/shape tool.
    if (this._drawing && !isStrokeTool(activeTool) && !isShapeTool(activeTool)) {
      this._endStroke(true);
      this.composite();
      return;
    }

    // Same for a move drag. A click without one (or a drag back to the start)
    // changes nothing and records nothing.
    if (this._move) {
      this._soon('Moving\u2026', () => this._endMove(activeTool !== 'move'), this._movedPixels);
      return;
    }

    // Stamp transforms are handled by the TransformManager intercept above.

    if (!this._drawing) return;

    if (this._apart) {
      // (Nor does it matter to one that is being laid that a pointer lifts.)
      if (this.laysOn) return;
      // Time owed since the last frame is still owed.
      this._passTime(e.timeStamp);
      this._letGoOfApart(this._apart);
      return;
    }
    if (isShapeTool(activeTool)) this._commitShape(activeTool, this._getDocPoint(e));
    else {
      // Time owed since the last frame is still owed: density follows the clock, not the frames.
      if (this._engine.airbrushActive) this._engine.tick(e.timeStamp);
      if (this._hold?.letGo()) {
        // (Until it is there the pointer only passes over it.)
        this._lastPoint = null;
        this._soon(DRAWING, () => {
          this._endStroke();
          this.composite();
        }, LONG);
        return;
      }
      this._endStroke();
    }
    this.composite();
  }

  /** Has the canvas of the layer being moved show it where it is now. */
  private _layMove() {
    const move = this._move, target = move?.from && move.shown !== move.by ? this._target() : null;
    if (!move || !target) return;
    const page = { x: 0, y: 0, w: this._docWidth, h: this._docHeight };
    if (target.mask) this._emptyMask(target, page);
    else target.ctx.clearRect(0, 0, page.w, page.h);
    target.ctx.drawImage(move.from!, move.by.x, move.by.y);
    move.shown = move.by;
  }

  /** How many pixels are gone through as that is let go of. */
  private get _movedPixels(): number {
    const { by, from } = this._move!, { layers, activeLayerId } = this.ctx.state, page = this._docWidth * this._docHeight;
    if (!by.x && !by.y) return 0;
    return from ? page : shifted(goingWith(layers, activeLayerId).layers.length * page);
  }

  /**
   * Lets go of what is being moved where it is; `force` records that of a
   * layer even if it is where it was. If there is no memory for it, it is back
   * there.
   */
  private _endMove(force = false) {
    const { by, from } = this._move!, live = this._liveContent(true);
    try {
      if (from) this._endLayerMove(force);
      else if (by.x || by.y) this._endGroupMove(by);
    } catch (err) {
      if (!(err instanceof RangeError)) throw err;
      this._callOffMove();
      this._noMemory(err);
      return;
    }
    this._move = null;
    if (live) this._stackView.settleAll(live);
    this.composite();
  }

  private _endLayerMove(force: boolean) {
    const target = this._target(), { by: { x, y }, shown } = this._move!;
    if (!target) {
      this._beforeDrawCanvas = null;
      return;
    }
    if (target.mask) {
      // Shown alone its surface may have moved along; the mask itself is moved in one go.
      if (shown.x || shown.y) this._restoreBeforeDraw(target.ctx);
      this._beforeDrawCanvas = null;
      if (x || y) this._pushMask(target.layer, translateMask(target.mask, x, y));
      return;
    }
    // Before a pixel is laid, as there may be no memory for it.
    const along = movedMasks(goingWith(this.ctx.state.layers, target.layer.id), { x, y });
    this._layMove();
    this._pushDrawHistory(force, undefined, undefined, along);
  }

  private _endGroupMove(by: Point) {
    const moved = prepareMove(goingWith(this.ctx.state.layers, this.ctx.state.activeLayerId), by, this._holds);
    if (!moved) return;
    moved.carryOut();
    this._pushHistoryEntry(moved.entry);
  }

  /** What is being moved is back where it was. */
  private _callOffMove() {
    this._putBack();
    this._move = null;
    this.composite();
  }

  /** Draws the shape under way, let go of with the pointer at `to`, on its layer. */
  private _commitShape(tool: ShapeType, to: Point) {
    const shape = this._shapeWith(tool, to), target = this._target(), { key } = this._liveShape(shape), start = this._startPoint!;
    if (target) {
      const region = this._shapeRegion(shape), limit = this._strokeLimit, box = around(region);
      const draw = (ctx: Ctx2D) => this._drawShape(ctx, shape);
      const recorded = this._orPutBack(() => {
        // (A shape is only drawn as it is let go of.)
        this._captureBeforeDraw();
        drawLimited(target.ctx, box, limit, draw);
        return this._pushDrawHistory(false, this._withinLimit(region));
      });
      if (recorded) {
        this._settle(target, { key, rough: true });
        const { stroke, fill } = this._paint;
        this._hasPainted(target, stroke, ...(this.ctx.state.useFill && tool !== 'line' ? [fill] : []));
      // (A mere click draws nothing anywhere.)
      } else if (recorded === false && limit && (to.x !== start.x || to.y !== start.y) && !lands(box, limit, draw)) {
        this._selectionTool.say(ONLY_SELECTED);
      }
    }
    this._dropStroke();
    this._clearPreview();
  }

  private _onPointerEnter = (e: PointerEvent) => {
    // (The first move of one that is there comes right after this.)
    if (e.pointerType === 'mouse' && !this._heldPointers.hasMouse) return;
    this._pointerOnCanvas = true;
    const view = this._clientToView(e.clientX, e.clientY);
    this._lastPointerScreenX = view.x;
    this._lastPointerScreenY = view.y;
    this._renderPreview();
  };

  private _onPointerLeave(e: PointerEvent) {
    this._pointerOnCanvas = false;
    if (!this._pointers.has(e.pointerId)) this._pick.leave();
    this._selectionTool.hover(null);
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

  /** Whether that was only a palm, or a finger beside one that holds a figure. */
  private _endPalm({ pointerId, timeStamp }: PointerEvent): boolean {
    this._regular.finger(pointerId, false, timeStamp);
    return this._palmPointers.delete(pointerId);
  }

  private _onPointerCancel(e: PointerEvent) {
    if (this._endPalm(e)) return;
    this._pointers.delete(e.pointerId);
    this._refitIfReleased();
    if (this._pendingTap?.pointerId === e.pointerId) this._pendingTap = null;
    if (this._undecidedPress?.down.pointerId === e.pointerId) this._undecidedPress = null;
    if (this._pinching) {
      if (this._pointers.size < 2) this._endPinch();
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

    this._pick.letGo();
    if (this._heldPress?.pointerId === pointerId) this._dropHeld(this._heldPress);

    // Cancel brush/shape strokes, but for one that was let go of
    if (!this.laysOn) this._callOffStroke();

    this._symmetryOverlay.cancel();
    this._guidePoints.cancelDrag();
    this._selectionTool.cancel();
    // The pixels a pinch's first finger lifted go back with it, and the layer goes that was added for its paint.
    if (this._liftedByPress && revert) this.cancelTransform();
    this._liftedByPress = false;
    const last = this._history[this._historyIndex];
    if (revert && last?.type === 'add-layer' && last.layer.id === this._addedByPress) this._takeLayerBack(last.layer.id);
    this._addedByPress = null;

    // Cancel panning
    if (this._panning) {
      this._endPan();
    }
    this._endTurn();

    // End a transform gesture where it is (or was, for a pinch), so a finger
    // left on the screen stops driving it and a drafted warp is redone in full.
    if (this._transformManager?.cancelInteraction(revert)) {
      this.composite();
    }

    // Cancel move tool drag
    if (this._move) this._callOffMove();

    // A caret placed (or text selected) by a pinch's first finger goes back.
    if (this._textSelecting) {
      this._textSelecting = false;
      if (revert && this._textAreaEl && this._textSelectionBeforePress) {
        [this._textAreaEl.selectionStart, this._textAreaEl.selectionEnd] = this._textSelectionBeforePress;
        this._renderTextPreview();
      }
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
    this._undecidedPress = null;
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
    this._startFingerTurn();
  }

  private _endPinch() {
    this._pinching = false;
    this._fingerTurn = null;
    this._settleView();
  }

  private _startFingerTurn() {
    const { state, gestures } = this._ctx.value ?? {}, [p, q] = this._pinchPoints();
    this._fingerTurn = gestures?.turn && !state!.childMode ? new FingerTurn(p, q, this._view) : null;
  }

  /** Where the first two fingers are in the view. */
  private _pinchPoints(): Point[] {
    return [...this._pointers.values()].slice(0, 2).map(({ x, y }) => this._clientToView(x, y));
  }

  /** Process a pinch/pan gesture frame: update zoom, pan and angle */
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
      this._startFingerTurn();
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
      // Anchor zoom to the midpoint between the two fingers
      this._view = zoomAbout(this._view, this._clientToView(midX, midY), Math.min(MAX_ZOOM, Math.max(this._minZoom, this._zoom * scale)));
    }

    const [p, q] = this._pinchPoints(), angle = this._fingerTurn?.to(p, q) ?? null;
    if (angle !== null) this._turnWithGesture(this._clientToView(midX, midY), angle);

    this._lastPinchDist = dist;
    this._lastPinchMidX = midX;
    this._lastPinchMidY = midY;

    this._viewMoved();
    this._dispatchZoomChange(true);
  }

  // --- Crop helpers ---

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
        this.mainCanvas.style.cursor = resizeCursor(this._view, HANDLE_SIDES[handle]);
      } else if (handle === 'move') {
        this.mainCanvas.style.cursor = 'move';
      } else {
        this.mainCanvas.style.cursor = 'crosshair';
      }
    }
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
    applyView(previewCtx, this._view);
    drawCropOverlay(previewCtx, this._cropRect, this._docWidth, this._docHeight, this._view);
    previewCtx.restore();
  }

  /** Commit the active crop, with what is selected, once that is worked out. */
  public commitCrop() {
    this.whenSettled(() => this._soon('Cropping\u2026', () => this._applyCrop(),
      this.unfinishedPixels + this.ctx.state.layers.filter(isPixelLayer).length * this._docWidth * this._docHeight));
  }

  /**
   * Trims all layers, pushes history and dispatches the change of size. All of
   * it is made before the first layer is touched: where there is no memory for
   * that nothing is cropped, the app says so, and the rectangle stays.
   */
  private _applyCrop() {
    this.finishPendingFill();
    // Enter in the middle of a drag lets go of the frame, which is on whole pixels only then.
    if (this._cropDragging || this._cropHandle !== null) this._handleCropPointerUp();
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
    if (this._transformManager) this._endTransform();
    if (this._textEditing) this._commitText();
    const change: DocumentTransform = {
      type: 'canvas', width: rect.w, height: rect.h, x: 0 - rect.x, y: 0 - rect.y, fill: 'transparent',
    };
    const beforeWidth = this._docWidth;
    const beforeHeight = this._docHeight;
    const layers = state.layers.filter(layer => isPixelLayer(layer) || layer.mask), cropped: Layer[] = [];
    let selection: SelectionChange, beforeLayers: LayerSnapshot[], afterLayers: LayerSnapshot[];
    try {
      selection = { before: this._selection, after: transformSelection(this._selection, change) };
      beforeLayers = layers.map(l => snapshotLayer(l));
      for (const layer of layers) {
        const next: Layer = layer.mask ? { ...layer, mask: transformLayerMask(layer.mask, change) } : { ...layer };
        if (isPixelLayer(next)) {
          const image = next.canvas.getContext('2d')!.getImageData(rect.x, rect.y, rect.w, rect.h);
          next.canvas = allocateLayerCanvas(rect.w, rect.h);
          next.canvas.getContext('2d')!.putImageData(image, 0, 0);
        }
        cropped.push(next);
      }
      afterLayers = cropped.map(l => snapshotLayer(l));
    } catch (err) {
      for (const layer of cropped) if (isPixelLayer(layer)) layer.canvas.width = layer.canvas.height = 0;
      this._changeFailed(err);
      return;
    }
    // (The array of layers is refreshed with the size, below.)
    for (const [i, layer] of layers.entries()) {
      const next = cropped[i];
      if (next.mask) layer.mask = next.mask;
      if (isPixelLayer(layer) && isPixelLayer(next)) layer.canvas = next.canvas;
    }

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
      ...(state.guides && { guides: guideChange(state.guides, transformGuides(state.guides, beforeWidth, beforeHeight, change)) }),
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
    this._undecidedPress = null;
    this._endPinch();
    this._pointersChanged();
  }

  /**
   * Finishes a stroke, a shape or a layer move still under way as if it had
   * been let go of where it is, so that what reads the layers next has it. A
   * float stays, and so does a drag of one.
   */
  public finishStroke() {
    this.longWork?.runWaiting();
    // A press that has only closed a popover so far doesn't start one either.
    this._undecidedPress = null;
    this._layHeld();
    if (!this._drawing && !this._move) return;
    const [held] = this._pointers;
    if (!held) return;
    const [pointerId, { x, y, type }] = held;
    try { this.mainCanvas.releasePointerCapture(pointerId); } catch { /* not captured */ }
    this._onPointerUp(releasedAt({
      pointerId, pointerType: type, isPrimary: true, timeStamp: performance.now(), preventDefault() {},
    } as unknown as PointerEvent, x, y));
    this.longWork?.runWaiting();
  }

  /** The frame of the crop being set up; null without one. */
  public get cropFrame(): CropRect | null {
    return this._cropRect && { ...this._cropRect };
  }

  /** Goes on with a crop that an opening cut short which came to nothing. */
  public setCropFrame(frame: CropRect) {
    if (this._ctx.value?.state.activeTool !== 'crop') return;
    this._cropRect = { ...frame };
    this._drawCropPreview();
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

    this._startFloat(imageData, { x, y, w, h }, 'inserted', 'stay');
  }

  /**
   * Whether the user is in the middle of something a reload would cut short
   * though nothing of it is in history yet: a crop being set up, a selection
   * being drawn, moved or worked out, typed text, a resize dialog asking about
   * a dropped image, a group that has been transformed, or what a tool has left open.
   */
  public hasInteractionInProgress(): boolean {
    return !!this.longWork?.waiting || this._cropRect !== null || this._guidePoints.editing || this._selectionTool.pressed || this._selectionTool.unfinished
      || this.hasUnplacedText() || this.isAsking || this._openWork !== null
      // (What was done to a float is stored with it.)
      || (this._together !== null && this._floatHoldsWork());
  }

  /** Whether a dropped or pasted image is too large, and how it is to come in is being asked. */
  public get isAsking(): boolean {
    return !!this._resizeDialog?.asking;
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
    this.longWork?.runWaiting();
    // It ends the selection, so not one that comes only after it.
    const pending = this.selectionSettled(), came = this._documentGeneration;
    if (pending) {
      await pending;
      // Nor may it cut short a stroke begun meanwhile, and still being made.
      while (this.isGestureActive()) await new Promise(resolve => requestAnimationFrame(resolve));
      if (came !== this._documentGeneration || !this.isConnected || this._isInert()) return;
    }
    this._selectionTool.finish();
    // Commit any active transform first
    if (this._transformManager) await this._soon(TRANSFORMING, () => this._endTransform(), this.unfinishedPixels);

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

    // Before there is a layer for it, as there may be no memory for it.
    let imageData: ImageData;
    try {
      const src = createLayerCanvas(w, h).getContext('2d');
      if (!src) throw new RangeError(`This browser cannot make a canvas of ${w} by ${h} pixels`);
      src.drawImage(img, 0, 0, w, h);
      imageData = src.getImageData(0, 0, w, h);
    } catch (err) {
      if (!(err instanceof RangeError)) throw err;
      this._noMemory(err);
      return;
    }

    // Create new layer via context. A paste ends the selection, here in the
    // step that adds the layer, which cancelling the image takes back.
    if (this.ctx.addLayer(name, { endsSelection: this._shownSelection !== null, image: true }) === null) return;
    await this.updateComplete;

    // Preserve the established undo barrier for deleting an uncommitted
    // external-image float. Committing it still stores only a bounded patch.
    this._floatIsExternalImage = true;
    if (!this._captureBeforeLift()) {
      this.cancelExternalFloat();
      return;
    }

    // Centred on the part of the document in view (all of it, when all is),
    // so it lands on screen when zoomed in on a corner.
    const { x: cx, y: cy } = middleShown(this._view, this._docWidth, this._docHeight, this._vw, this._vh);
    // Inside the document where it fits (a sliver of it in view would
    // hang it off the edge, where commit clips it).
    const within = (v: number, size: number, doc: number) => (size <= doc ? Math.min(Math.max(v, 0), doc - size) : v);
    const x = within(Math.round(cx - w / 2), w, this._docWidth);
    const y = within(Math.round(cy - h / 2), h, this._docHeight);

    this._startFloat(imageData, { x, y, w, h }, 'inserted', 'stay');
  }

  // --- Public selection API (ctx.selectionCommand) ---

  /**
   * The selected pixels, or the float's as shown and clipped to the document,
   * for sampling a brush tip from them. Read only: nothing is lifted,
   * committed or pushed to history. Null when there are none.
   */
  public getSelectedImage(): ImageData | null {
    if (this._refusesTogether()) return null;
    if (this._transformManager) {
      const snapshot = this._clippedFloatSnapshot();
      if (!snapshot) return null;
      try {
        return snapshot.canvas.getContext('2d')!.getImageData(0, 0, snapshot.w, snapshot.h);
      } catch (err) {
        console.error('Reading the selection failed', err);
        return null;
      }
    }
    return this._copySelected()?.image ?? null;
  }

  /** A copy of what is selected of the active layer, or of its mask if that is edited; null, having said so, where there is nothing, or when nothing is selected. */
  private _copySelected(): { image: ImageData; x: number; y: number } | null {
    const selection = this._shownSelection;
    if (!selection) return null;
    if (!this._edited(true)) {
      this._selectionTool.say(NO_PIXELS_TO_MOVE);
      return null;
    }
    try {
      const target = this._target(true), image = target && this._takeSelected(target.ctx, selection);
      return image && { image, x: selection.bounds!.x, y: selection.bounds!.y };
    } catch (err) {
      console.error('Reading the selection failed', err);
      return null;
    }
  }

  /** Whether what is being transformed isn't lifted pixels, which copying, deleting and the like are for; says so then. */
  private _refusesTogether(): boolean {
    if (this._together) this._selectionTool.say(this._edited(true) ? EMPTY_AREA : NO_PIXELS_TO_MOVE);
    return this._together !== null;
  }

  /** Puts the selected pixels on the clipboards. With a float it is that, as shown, which then goes onto its layer. */
  public copySelection() {
    if (this._refusesTogether()) return;
    if (!this._transformManager) {
      if (!this._shownSelection) return;
      this.finishWork({ keepCrop: true });
      this._copySelectedToClipboard();
      return;
    }
    this._copyFloatToClipboard();
    // Commit so the document matches what the user copied and the transform
    // remains undoable through the normal history entry.
    this.commitTransform();
    this._notifyHistory();
  }

  private _copySelectedToClipboard(): boolean {
    const copy = this._copySelected();
    if (!copy) return false;
    this._clipboard = copy.image;
    this._clipboardOrigin = { x: copy.x, y: copy.y };
    const canvas = createLayerCanvas(copy.image.width, copy.image.height);
    canvas.getContext('2d')!.putImageData(copy.image, 0, 0);
    this._writeToSystemClipboard(canvas);
    return true;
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

  /** Copies the selected pixels and takes them off, in one step that also ends the selection. */
  public cutSelection() {
    if (this._refusesTogether()) return;
    if (!this._transformManager) {
      if (!this._shownSelection) return;
      this.finishWork({ keepCrop: true });
      const target = this._targetToChange();
      if (target && this._copySelectedToClipboard()) this._eraseSelected(target, null);
      return;
    }
    // Copy, then delete the float rather than commit it: clearing what it
    // covers after a commit would also clear everything else in its bounds
    // (it may be rotated or warped) and whatever it was moved over.
    // Nothing copied (off the document, or too large): keep the float.
    if (!this._copyFloatToClipboard()) return;
    this._deleteFloat(true);
  }

  /** Makes the copied pixels a float where they were copied from. The selection ends when that is committed. */
  public pasteSelection() {
    this._soon(TRANSFORMING, () => this.whenSettled(() => this._pasteCopied(), { onLayer: true }), this.unfinishedPixels);
  }

  private _pasteCopied() {
    this.finishPendingFill();
    this._selectionTool.finish();
    if (!this._clipboard || !this._clipboardOrigin) return;
    this.commitPendingText();
    // The float would hide the crop rectangle, which would stay armed.
    if (this._cropRect) this.cancelCrop();
    if (this._transformManager) this._endTransform();
    const ends = this._shownSelection !== null, { layers } = this.ctx.state;
    // Where neither the active layer's pixels nor its mask take them they come
    // on a layer of their own, as an image from outside does, which goes with
    // them if they are dropped.
    if (!this._takePlace(true) || (!this._edited(true) && this.ctx.addLayer(PASTED, { endsSelection: ends, image: true }) === null)) return;
    if (!this._target()) return;
    this._floatIsExternalImage = !layers.some(layer => layer.id === this.ctx.state.activeLayerId);
    // Keep the pre-paste snapshot until the float is either committed or
    // deleted. Deleting a pasted float is a deliberate, undoable action.
    if (!this._beforeDrawCanvas && !this._captureBeforeLift()) {
      this.cancelExternalFloat();
      return;
    }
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
    this._startFloat(imageData, { x, y, w, h }, 'inserted', ends && !this._floatIsExternalImage ? 'end' : 'stay');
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
        const img = await loadImage(blob).catch(() => null);
        if (!img) continue;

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
        if (!this.isGestureActive()) await this._handleExternalImage(img, PASTED);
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

  /** Has the chip say why something can't be done. */
  public say(message: string) {
    this._selectionTool.say(message);
  }

  /** Tells a screen reader what a command has done that nothing with the keyboard's focus tells of. */
  public announce(text: string) {
    this._selectionTool.status = text;
    this.requestUpdate();
  }

  /** What is selected of a layer's pixels, on a canvas of the document's size; null, after saying so, if that is nothing. */
  public selectedPart(layerId: string): HTMLCanvasElement | null {
    const layer = this.ctx.state.layers.find(l => l.id === layerId), selection = this._shownSelection;
    if (!selection || !layer || !isPixelLayer(layer)) return null;
    const image = this._takeSelected(layer.canvas.getContext('2d')!, selection);
    if (!image) return null;
    const canvas = allocateLayerCanvas(this._docWidth, this._docHeight);
    canvas.getContext('2d')!.putImageData(image, selection.bounds!.x, selection.bounds!.y);
    return canvas;
  }

  /** Selects the whole document. */
  public selectAll() {
    if (this.ctx.state.childMode) return;
    this.finishWork();
    if (this._selection?.everything) return;
    const w = this._docWidth, h = this._docHeight;
    this.setSelection(Mask.rect(w, h, { x: 0, y: 0, w, h }));
  }

  /**
   * Selects a layer's pixels by how opaque they are, or adds them to the
   * selection, takes them from it, or keeps only what is in both. The layer
   * needn't be the active one, which it is unless it is given, nor shown.
   */
  public selectLayerPixels(layerId = this.ctx.state.activeLayerId, how: SelectMode = 'new') {
    if (this.ctx.state.childMode) return;
    this.finishWork();
    this._selectionTool.selectLayer(layerId, how);
  }

  /** Selects what a layer's mask shows, or combines that with the selection, as `selectLayerPixels` does with pixels. */
  public selectMask(layerId: string, how: SelectMode) {
    if (this.ctx.state.childMode) return;
    this.finishWork();
    const mask = this.ctx.state.layers.find(l => l.id === layerId)?.mask;
    if (mask) this._selectionTool.selectMask(mask.mask, how);
  }

  /** Changes with what layers look like together. */
  private _pictureKey(layers: readonly Layer[]): string {
    return layers.filter(l => isShown(layers, l.id)).map(l => `${lookOf(l)} ${this.getLayerRevision(l.id)}`).join('|');
  }

  /** The pixels of a layer, of a group's layers together, or of all that is visible, for a selection to be made of. */
  private _selectionPixels(layerId: string | null): SelectionPixels | null {
    if (layerId === null) {
      return {
        source: flattenedPixels(this.ctx.state.layers, this._docWidth, this._docHeight),
        key: () => this._pictureKey(this.ctx.state.layers),
      };
    }
    const layer = () => this.ctx.state.layers.find(l => l.id === layerId), read = layer();
    if (read?.kind === 'group') {
      const inside = () => insideOf(this.ctx.state.layers, layerId);
      return { source: flattenedPixels(inside(), this._docWidth, this._docHeight), key: () => this._pictureKey(inside()) };
    }
    if (!read || !isPixelLayer(read)) return null;
    // How it is shown matters only to how it looks among the others.
    return { source: layerPixels(read.canvas.getContext('2d')!), key: () => (layer() ? this.getLayerRevision(layerId) : '') };
  }

  /**
   * Runs what needs to know what is selected: at once, or when a selection
   * still being worked out is there. With `onLayer`, for what reads or changes
   * the active layer, it is then done where and how it was asked for
   * (`_asAsked`). If it never comes to that, as the selection is called off
   * or the layer is gone, `dropped` is called.
   */
  public whenSettled(run: () => void, { onLayer = false, dropped }: { onLayer?: boolean; dropped?: () => void } = {}) {
    this.longWork?.runWaiting();
    const { jobs } = this._selectionTool, asked = this._ctx.value;
    // (What waited in line before it may have begun something long.)
    const inTurn = (run: () => void) => jobs.whenSettled(() => {
      this.longWork?.runWaiting();
      run();
    }, dropped);
    if (onLayer && jobs.running && asked) inTurn(() => { if (!this._asAsked(asked, run)) dropped?.(); });
    else inTurn(run);
  }

  /** Drops what waits for that. */
  public dropWaiting() {
    this._selectionTool.jobs.dropWaiting();
  }

  /** Resolves when nothing is being selected any more and what waited for it is done; null if that is so now. */
  public selectionSettled(): Promise<void> | null {
    const { jobs } = this._selectionTool;
    return jobs.running ? jobs.settled() : null;
  }

  /** Selects what the polygon under way encloses, or what a moved outline does, as going on to anything else does. */
  public finishSelecting() { this._selectionTool.finish(); }

  /** Forgets the polygon, or where the outline has been moved to. */
  public dropSelecting() { this._selectionTool.drop(); }

  /**
   * A key for what is being selected: Escape calls it off, Enter closes a
   * polygon or keeps a moved outline, Backspace takes a polygon's last corner
   * back. (Arrow keys move the outline by `nudgeSelection`.)
   */
  public onSelectingKey(e: KeyboardEvent): boolean {
    const tool = this._selectionTool;
    if (e.key === 'Escape') return tool.callOff();
    if ((!tool.corners && !tool.moving) || e.ctrlKey || e.metaKey || e.altKey) return false;
    if (e.key === 'Enter') {
      // On a button (the chip's Cancel, say) it presses that.
      if (e.composedPath()[0] instanceof HTMLButtonElement) return false;
      if (!e.repeat && (tool.moving || tool.corners >= 3)) tool.finish();
      return true;
    }
    if (tool.moving || (e.key !== 'Backspace' && e.key !== 'Delete')) return false;
    tool.undoCorner();
    return true;
  }

  /**
   * Ends the selection. Lifted or pasted pixels are put down with it, in one
   * step; a text box or a placed stamp stays open as it is.
   */
  public deselect() {
    if (this._floatHidesSelection) this.commitTransform({ deselect: true });
    else if (this._shownSelection) this.setSelection(null);
  }

  /** Selects again what was selected last, if the document still has the size it was made for. */
  public reselect() {
    const last = this._lastSelection;
    if (this.ctx.state.childMode || this._selection || last?.width !== this._docWidth || last.height !== this._docHeight) return;
    this.finishWork();
    this.setSelection(last);
  }

  /** Selects what isn't selected; everything, if nothing is. */
  public invertSelection() {
    if (this.ctx.state.childMode) return;
    this.finishWork();
    if (this._selection) this.setSelection(invert(this._selection));
    else this.selectAll();
  }

  /** Has the outline alone moved, by drags anywhere and the arrow keys, until that is finished or dropped. */
  public moveOutline() {
    if (!this._shownSelection) return;
    this.finishWork();
    this._selectionTool.startMoving();
  }

  /** Keeps the outline where that has got it, if it is under way: another shape or tool is asked for. */
  public finishMoving() { this._selectionTool.finishMoving(); }

  /** Moves the edge of what is selected out or in, or softens it, by the amount in the select tool's options. */
  public changeEdge(how: EdgeCommand) {
    if (!this._shownSelection) return;
    this.finishWork();
    this._selectionTool.changeEdge(how);
  }

  /** Has what isn't selected shaded by how little it is, as the outline hardly shows a soft edge: until the next press here at the latest. */
  public shadeSelection(on: boolean) {
    if (on === this._shadesSelection) return;
    this._shadesSelection = on;
    this._ants.update();
  }

  /** Whether a selection is being worked out for long enough to show it. */
  public get selectionBusy(): boolean { return this._selectionTool.jobs.busy; }

  /** Whether there is something for the arrow keys to move: selected pixels, if only in a moment, or a float. */
  public get canNudge(): boolean {
    return this._transformManager !== null || this._shownSelection !== null || this._selectionTool.jobs.running;
  }

  /** Moves the float by whole pixels, lifting the selected ones first if there is none; during "Move outline", that. */
  public nudgeSelection(dx: number, dy: number) {
    if (this._selectionTool.moving) {
      this._selectionTool.moveBy({ x: dx, y: dy });
      return;
    }
    if (!this._transformManager) {
      if (!this._shownSelection) return;
      this.finishWork();
      if (!this._liftSelection()) return;
    }
    this._transformManager!.nudge(dx, dy);
    this.invalidateSamplingBuffer();
    this.scheduleComposite(false);
    this._dispatchTransformChange();
  }

  /** Has a copy of the selected pixels float in place, or of the float; without either it pastes. */
  public duplicateInPlace() {
    if (this._refusesTogether()) return;
    if (!this._transformManager) {
      this.finishWork();
      if (!this._shownSelection) {
        this.pasteSelection();
        return;
      }
      const copy = this._targetToChange() && this._copySelected();
      if (!copy) return;
      // Deleting the duplicate is an explicit undo step, matching paste.
      if (!this._captureBeforeLift()) return;
      this._startFloat(copy.image, this._shownSelection.bounds!, 'inserted', 'follow');
      return;
    }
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
    this._writeToSystemClipboard(snapshot.canvas);

    // Commit the first copy back to the layer, then create a new active
    // transform for the duplicate using the rasterized transformed content.
    // What was selected of the first is selected of the second.
    const follows = this._floatSelection === 'follow';
    this.commitTransform();
    if (this._transformManager) return;
    // Deleting the duplicate is an explicit undo step, matching paste.
    if (!this._captureBeforeLift()) return;
    this._startFloat(
      imageData, { x: snapshot.x, y: snapshot.y, w: snapshot.w, h: snapshot.h },
      'inserted', follows && this._selection ? 'follow' : 'stay');
  }

  /** Takes the float off, or the selected pixels, whose area stays selected. */
  public deleteSelection() {
    this.finishPendingFill();
    if (this._refusesTogether()) return;
    if (this._transformManager) {
      this._deleteFloat();
      return;
    }
    if (!this._shownSelection) return;
    this.finishWork({ keepCrop: true });
    const target = this._targetToChange({ paints: true });
    if (target) this._eraseSelected(target, this._selection);
  }

  /** Fills the selected area of the active layer, or of its mask, with the brush's colour. */
  public fillSelection() {
    // Pasted pixels end the selection, whose outline is hidden meanwhile.
    if (!this._shownSelection || (this._transformManager && this._floatSelection === 'end')) return;
    this.finishWork({ keepCrop: true });
    const selection = this._shownSelection, target = selection && this._targetToChange({ paints: true });
    if (!selection || !target) return;
    const { x, y, w, h } = selection.bounds!, { stroke } = this._paint;
    const recorded = this._orPutBack(() => {
      this._captureBeforeDraw();
      drawLimited(target.ctx, { x, y, w, h }, this._limit, ctx => {
        ctx.fillStyle = stroke;
        ctx.fillRect(x, y, w, h);
      }, target.alphaLocked ? 'source-atop' : 'source-over');
      return this._pushDrawHistory(false, { x, y, w, h });
    });
    if (recorded) {
      this.composite();
      this._hasPainted(target, stroke);
    } else if (recorded === false && target.alphaLocked) {
      // Of that colour already, or nothing there that the lock would let it colour, which this says.
      this._takeSelected(target.ctx, selection);
    }
  }

  /**
   * Takes the selected pixels off a layer, or hides what is selected on its
   * mask, as a step after which `after` is selected; says so if there is
   * nothing there to take.
   */
  private _eraseSelected(target: Target, after: Mask | null) {
    const selection = this._selection!, recorded = this._orPutBack(() => {
      this._captureBeforeDraw();
      removePixels(target.ctx, selection);
      return this._pushDrawHistory(false, selection.bounds!, { before: selection, after });
    });
    if (recorded) this.composite();
    else if (recorded === false) this._selectionTool.say(target.mask ? HIDDEN_ALREADY : EMPTY_AREA);
  }

  /** Drops the float for good, as a step of its own. The selection is where its commit would leave it, or ends. */
  private _deleteFloat(deselect = false) {
    // A pasted or dropped image goes with the layer it came on, as with Escape.
    if (this._floatIsExternalImage) {
      this.cancelExternalFloat();
      return;
    }
    const inserted = this._transformContentMode === 'inserted';
    // A newly inserted stamp has no pre-existing layer mutation, so Delete is
    // equivalent to cancelling it. Pasted floats retain a before snapshot so
    // their deletion stays as an explicit undo step.
    if (inserted && !this._beforeDrawCanvas) {
      this.cancelTransform();
      return;
    }
    // A paste taken off again hasn't ended the selection.
    const kept = inserted && this._floatSelection === 'end';
    const after = kept ? this._selection : deselect && this._floatSelection === 'follow' ? null : this._selectionAfterFloat();
    // The hole is all that changed on the layer; nothing under pixels only inserted.
    const region = inserted ? { x: 0, y: 0, w: 1, h: 1 } : this._transformManager!.getSourceRect();
    if (!this._beforeDrawCanvas && !this._captureBeforeLift()) return;
    // Discard the transform content by NOT putting it back on the layer.
    this._endFloat();
    // Push history so the deletion is undoable. (Or it is back where it was lifted from.)
    this._orPutBack(() => this._pushDrawHistory(true, region, { before: this._selection, after }));
    this._clearPreview();
    this.composite();
    this._dispatchTransformChange();
    this._notifyHistory();
  }

  /** Escape with nothing else to call off: ends the selection. False when there was none, or something is under way. */
  public escapeSelection(): boolean {
    if (this.isGestureActive() || !this._shownSelection || this._transformManager) return false;
    this.setSelection(null);
    return true;
  }

  /**
   * Finishes work in progress, as anything that goes on to other work asks:
   * typed text, a stroke, a layer move and a float go onto their layer, a
   * polygon is selected, a moved outline is where it is now, and a crop being
   * set up is dropped, and the guides' points are where they are now; with
   * `keepCrop`, for a save that isn't the end of the work, those four are kept as they are. A selection being worked out goes
   * on. What is selected stays, and so does text of which nothing could land,
   * all of it outside the selection, unless this is `final`: the project is
   * going away from here. What a tool has left open is recorded, but with
   * `keepOpen`, for what only stores the drawing or looks at it, it is no more
   * than let go of.
   */
  public finishWork({ keepCrop = false, keepOpen = false, final = false } = {}) {
    this.longWork?.runWaiting();
    this.finishPendingFill();
    if (!keepOpen || !this._openWork) this.recordOpenStep();
    else this._layHeld();
    this._symmetryOverlay.cancel(true);
    if (!keepCrop || final) {
      this._pick.callOff();
      this._guidePoints.finish();
    }
    if (this._textEditing) {
      this._commitText();
    }
    if (final) {
      this.discardText();
      this._selectionTool.jobs.cancel();
    }

    // Cancel any pending crop rect
    if (this._cropRect && !keepCrop) {
      this.cancelCrop();
    }

    // Finalize any in-progress brush/shape stroke so _drawing doesn't
    // leak into the next tool and cause stale history entries.
    if (this._drawing) {
      // The brush stroke is committed too; left in the engine, it would land on
      // the layer at the next commit with no history entry of its own.
      this._endStroke();
      // Clear the preview canvas — shape tools draw live previews there
      // that would otherwise persist as ghost outlines.
      this._clearPreview();
      this.composite();
    }
    if (this._move) this._endMove();
    // A drag that hasn't selected anything yet doesn't.
    this._selectionTool.cancel();
    if (!keepCrop) this._selectionTool.finish();
    if (this._transformManager) this._endTransform();
  }

  /**
   * Cancel an external image float: discard without drawing, delete the empty layer.
   * Called exclusively by the Escape handler in drawing-app for external image floats.
   * finishWork() always commits the float instead, which is right for
   * switches of tool, layer, project, etc.
   */
  public cancelExternalFloat() {
    if (!this._floatIsExternalImage) return;
    this._endFloat();
    this._beforeDrawCanvas = null;
    this._clearPreview();
    this._dispatchTransformChange();
    this._takeLayerBack(this.ctx.state.activeLayerId);
  }

  /**
   * Takes away a layer that was only added for what is called off: its
   * add-layer entry goes, with any later ones of it (rename, visibility,
   * opacity), so that the undo stack is as if there had been none.
   */
  private _takeLayerBack(layerId: string) {
    let active: string | undefined;
    if (this._historyIndex >= 0) {
      let addLayerIdx = -1;
      for (let i = this._historyIndex; i >= 0; i--) {
        const entry = this._history[i];
        if (entry.type === 'add-layer' && entry.layer.id === layerId) {
          addLayerIdx = i;
          break;
        }
      }
      const added = this._history[addLayerIdx];
      if (added?.type === 'add-layer') {
        active = added.active;
        const before = this._history.slice(0, addLayerIdx);
        const inspected = this._history.slice(addLayerIdx, this._historyIndex + 1);
        const kept = inspected.filter(entry => {
          const entryLayerId = this._getEntryLayerId(entry);
          return entryLayerId === null || entryLayerId !== layerId;
        });
        this._history = [...before, ...kept];
        this._historyIndex = this._history.length - 1;
        // What was selected when it came is again.
        const { selection } = added;
        if (selection) this._replaceSelection(selection.before);
      }
    }

    // Remove the layer without pushing a delete-layer history entry.
    this.dispatchEvent(new CustomEvent('layer-undo', {
      bubbles: true, composed: true,
      detail: { action: 'remove-layer', layerId, active },
    }));
    this.composite();
    this._notifyHistory();
  }

  /** Whether an external image float is active (used by drawing-app for Escape handling) */
  public get hasExternalFloat(): boolean {
    return this._floatIsExternalImage && this._transformManager !== null;
  }

  /** The float's layer and a key that changes with what committing the float writes on it, or `onMask` on its mask alone, without rendering it. */
  public getFloatKey(): { layerId: string; key: string; onMask: boolean } | null {
    const edited = this._float && this._edited();
    return edited && { layerId: edited.layer.id, key: this._floatStateKey(), onMask: edited.mask !== null };
  }

  /** Adds a picture from outside as a layer of its own, still to be moved into place. */
  public async dropPicture(file: File): Promise<void> {
    let image: HTMLImageElement;
    try {
      image = await loadImage(file);
    } catch (err) {
      console.warn('Could not read a dropped picture:', err);
      this.say(UNREADABLE_PICTURE);
      return;
    }
    await this._handleExternalImage(image, nameOfFile(file));
  }

  override connectedCallback() {
    super.connectedCallback();
    this._isAway = false;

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
      } else if (this._typingFor) this.requestUpdate();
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
    window.addEventListener('blur', this._onWindowBlur);
    this._heldPointers.connect();
    window.addEventListener('keydown', this._onModifierKey, true);
    window.addEventListener('keyup', this._onModifierKey, true);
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
      // The page's keyboard isn't the text's to take now.
      this._syncText(false);
      this._limitPreparedFor = null;
      this._prepareLimit();
      this._ants.update();
      this._guideOverlay.update();
    }
  }

  override disconnectedCallback() {
    this.longWork?.runWaiting();
    this.finishPendingFill();
    super.disconnectedCallback();
    this._isAway = true;
    // Text that couldn't be put on its layer waits for a return.
    this._putTextAway();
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
    this._dropHold();
    this._pick.callOff();
    this._selectionTool.dropOffer();
    this._compositeScheduler.cancel();
    this._releaseLayerStacks();
    // drawing-app flushes a pending viewport change from its own disconnect,
    // before deciding whether to save; by now it would only re-arm a save.
    this._viewportChangeScheduler.cancel();
    this._viewportChangePending = false;
    if (this._transformManager) {
      this._endFloat();
    }
    // (It may leave under a pointer that doesn't.)
    this._pointerOnCanvas = false;
    this._freeLimitedView();
    this._freeSurface();
    this._freeSquare();
    this._turnedFrames.forget();
    this._stackView.free();
    this._freeViewWithout();
    this._maskLimit?.release();
    this._ants.stop();
    this._guideOverlay.stop();
    this._guidePoints.cancelDrag();
    this._selectionTool.jobs.cancel();
    this._selectionTool.cancel();
    if (this._transformViewCanvas) {
      this._transformViewCanvas.width = this._transformViewCanvas.height = 0;
      this._transformViewCanvas = null;
    }
    this._pointers.clear();
    this._pointersChanged();
    this._pendingTap = null;
    this._undecidedPress = null;
    this._endPinch();
    this._panning = false;
    this._panPointerId = -1;
    this._dragTurn = null;
    this._spaceHeld = false;
    this.removeEventListener('wheel', this._onWheel);
    window.removeEventListener('blur', this._onWindowBlur);
    this._heldPointers.disconnect();
    window.removeEventListener('keydown', this._onModifierKey, true);
    window.removeEventListener('keyup', this._onModifierKey, true);
    document.removeEventListener('copy', this._onOtherCopy, true);
    document.removeEventListener('cut', this._onOtherCopy, true);
    window.removeEventListener('resize', this._invalidateCanvasRect);
    window.removeEventListener('scroll', this._invalidateCanvasRect, true);
  }

  /** What is typed in the open box, where, and in which font: what the functions of `tools/text.ts` take. */
  private _typedText(): [text: string, x: number, y: number, fontSize: number, fontFamily: string, bold: boolean, italic: boolean] {
    const { fontSize, fontFamily, fontBold, fontItalic } = this.ctx.state;
    return [this._textAreaEl?.value ?? '', this._textPosition.x, this._textPosition.y, fontSize, fontFamily, fontBold, fontItalic];
  }

  /** Changes with whatever decides whether the typed text would land. */
  private _textKey(): string {
    return [...this._typedText(), this._selectionRevision].join('|');
  }

  /**
   * Puts the hidden text field below a point of the page, as an input method
   * opens its window there. Not by touch, or the page would be scrolled for it
   * as the keyboard comes up.
   */
  private _placeTextArea(p: Point) {
    const isMoved = !this._selectionTool.touchHandles, at = isMoved ? toView(this._view, p) : { x: 0, y: 0 };
    const within = (n: number, size: number) => `${Math.max(0, Math.min(size - 1, Math.round(n)))}px`;
    Object.assign(this._textAreaEl!.style, { position: isMoved ? 'absolute' : 'fixed', left: within(at.x, this._vw), top: within(at.y, this._vh) });
  }

  /** Re-render the text preview on the overlay canvas with cursor and bounding box. */
  private _renderTextPreview() {
    if (!this._textEditing || !this._textAreaEl || !this.previewCanvas) return;
    const previewCtx = this.previewCanvas.getContext('2d')!;
    previewCtx.clearRect(0, 0, this._vw, this._vh);

    const state = this.ctx.state;
    const text = this._textAreaEl.value;
    const { fontFamily, fontSize, fontBold, fontItalic } = state, { stroke } = this._paint;

    previewCtx.save();
    applyView(previewCtx, this._view);

    // Draw text, first of all: what limits it would take the caret off too
    const limit = isBlankText(text) ? null : this._limit;
    const typed = this._typedText(), inPicture = this._showsPicture;
    if (limit) {
      const box = textBounds(previewCtx, ...typed) ?? { x: 0, y: 0, w: this._docWidth, h: this._docHeight };
      this._drawLimitedInView(previewCtx, box, limit, ctx => drawText(ctx, ...typed, stroke), inPicture ? 'cut off' : 'all');
    } else if (!inPicture) {
      drawText(previewCtx, ...typed, stroke);
    }
    if (inPicture) this._showLive();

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
      previewCtx.fillStyle = stroke;
      previewCtx.fillRect(pos.x, pos.y, 2 / this._zoom, fontSize);
    }
    const caret = offsetToPos(selEnd);
    this._placeTextArea({ x: caret.x, y: caret.y + fontSize });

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
    if (!this._textEditing && !this._typingFor) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (this._textEditing) this.escapeText();
      else this._dropHeld(this._typingFor);
    } else if (e.key === 'Tab') {
      // Prevent Tab from moving focus out of the hidden textarea
      e.preventDefault();
    }
  }

  /**
   * Puts the typed text on its layer and closes the box, or just closes one
   * with nothing to see in it. Text of which nothing would land, all of it
   * outside the selection, stays as it is in its box. Returns whether the box
   * is closed.
   */
  private _commitText(): boolean {
    if (!this.hasPendingText()) {
      if (this._textEditing) this._endTextEditing();
      return true;
    }
    if (!this._edited()) this._selectionTool.say(NO_PIXELS_TO_PAINT);
    const target = this._target();
    if (!target) return false;
    const { ctx } = target, { stroke } = this._paint;
    const typed = this._typedText(), limit = this._limit;
    const draw = (ctx: Ctx2D) => drawText(ctx, ...typed, stroke);
    const page = { x: 0, y: 0, w: ctx.canvas.width, h: ctx.canvas.height };
    const inked = textBounds(ctx, ...typed) ?? page;
    const box = intersectRect(roundOut(inked), limit ? limit.bounds : page);
    let before: ImageData | null = null, patch: ReturnType<typeof changedPixelPatch> = null;
    try {
      before = box && ctx.getImageData(box.x, box.y, box.w, box.h);
      drawLimited(ctx, inked, limit, draw);
      if (box) this._takeDrawn(target, [box]);
      patch = before && changedPixelPatch(before, ctx.getImageData(box!.x, box!.y, box!.w, box!.h), box!.x, box!.y);
    } catch (err) {
      if (!(err instanceof RangeError)) throw err;
      // It stays in its box, and the layer as it was.
      if (before) ctx.putImageData(before, box!.x, box!.y);
      this._maskSurface?.restored();
      this._noMemory(err);
      return false;
    }
    if (patch) {
      const { key } = this._liveText();
      this._pushPatches(target, [patch]);
      this._settle(target, { key, rough: true });
      this._hasPainted(target, stroke);
    } else if (limit && !lands(inked, limit, draw)) {
      this._textMissed = this._textKey();
      this._updateUnplaced();
      return false;
    }
    this._endTextEditing();
    this.composite();
    return true;
  }

  /** Opens a text box to type in. */
  private _openText({ text, position, caret }: NonNullable<DrawingCanvas['_textAway']>, focus = true) {
    this._textPosition = position;
    this._textEditing = true;
    if (this._textAreaEl) {
      // (Typed ahead, it is there already.)
      if (this._textAreaEl.value !== text) this._textAreaEl.value = text;
      if (!this._typingFor) this._textAreaEl.setSelectionRange(...caret);
      if (focus) this._textAreaEl.focus({ preventScroll: true });
    }
    this._startTextCursorBlink();
    this._renderTextPreview();
  }

  /**
   * Text that couldn't be finished, all of it outside the selection, leaves
   * the screen with the text tool, or for a float, and is back as it was when
   * that tool is in use again.
   */
  private _syncText(focus = true) {
    const inUse = this._ctx.value?.state.activeTool === 'text' && !this._transformManager;
    if (!inUse) {
      this._stopTypingAhead();
      this._putTextAway();
    } else if (this._textAway && !this._textEditing && this.previewCanvas) {
      const text = this._textAway;
      this._textAway = null;
      this._openText(text, focus);
      this._dispatchPendingTextChange();
    }
  }

  private _putTextAway() {
    if (!this._textEditing) return;
    this._textAway = this.unplacedText();
    this._endTextEditing();
  }

  /** Has unfinished text go where the drawing under it goes as the whole document is turned, flipped, cut or scaled, or that is undone. */
  private _moveText({ change, beforeWidth, beforeHeight, afterWidth, afterHeight }: Extract<HistoryEntry, { type: 'crop' }>, side: 'before' | 'after') {
    const width = side === 'before' ? beforeWidth : afterWidth, height = side === 'before' ? beforeHeight : afterHeight;
    const moved = (p: Point): Point => {
      const to = change ? (side === 'before' ? untransformPoint : transformPoint)(p, beforeWidth, beforeHeight, change) : p;
      // Where some of it shows, if its place was cut off.
      const edge = this.ctx.state.fontSize;
      return { x: Math.max(0, Math.min(to.x, width - edge)), y: Math.max(0, Math.min(to.y, height - edge)) };
    };
    if (this._textEditing) this._textPosition = moved(this._textPosition);
    if (this._textAway) this._textAway = { ...this._textAway, position: moved(this._textAway.position) };
  }

  private _endTextEditing() {
    this._textEditing = false;
    this._showLive();
    this._textMissed = '';
    this._stopTextCursorBlink();
    this._emptyTextField();
    this._dispatchPendingTextChange();
    this._clearPreview();
  }

  private _emptyTextField() {
    if (!this._textAreaEl) return;
    this._textAreaEl.value = '';
    // Give the keyboard back to the app (its shortcuts listen there), not
    // the page; unless the user already moved focus somewhere else.
    if (this.shadowRoot?.activeElement === this._textAreaEl) focusEditor(this);
    this._textAreaEl.blur();
  }

  /**
   * Says that something is selected, which may be out of view, and is the way
   * out without a keyboard; that paint goes to a mask, with the way back from
   * that; and of text or a stamp that it lies outside, or of text that it
   * waits. A message that is news takes the place of that. What is being
   * selected or moved is finished or called off here.
   */
  private _renderChip() {
    const picking = this._pickText;
    if (picking) return html`
      <div class="selection-chip ${this.ctx.isMobile ? 'top' : ''}" role="group" aria-label="Colour">
        <span class="text">${picking}</span>
        <span class="buttons"><button type="button" title="Cancel (Esc)" @mousedown=${this._keepFocus} @click=${this._onPickCancel}>Cancel</button></span>
      </div>
    `;
    const held = this._heldText ?? this._planeName.text, { offer, swatch, corners, moving, jobs: { busy } } = this._selectionTool, message = held ?? this._selectionTool.message;
    const unplaced = message || corners || moving || busy ? null : this._unplaced;
    const mask = message || corners || moving || busy || unplaced ? null : this._maskChip;
    const text = busy ? html`${WORKING}${this._typedAhead ? html` <bdi class="typed">${this._typedAhead}</bdi>` : nothing}`
      : message ?? (corners ? 'Polygon' : moving ? 'Drag to move the outline' : unplaced ? UNPLACED[unplaced] : mask?.text ?? 'Selection');
    const button = (label: string, title: string, onClick: (e: Event) => void, close = false, disabled = false) => html`
      <button type="button" title=${title || nothing} ?disabled=${disabled} @mousedown=${this._keepFocus} @click=${onClick}>
        ${label}${close ? html`<span aria-hidden="true">\u2715</span>` : nothing}
      </button>
    `;
    const cancel = button('Cancel', 'Cancel (Esc)', this._onChipCancel);
    const buttons = held ? [] : busy ? [cancel] : corners ? [
      button('Done', 'Select it (Enter, or a double click)', this._onChipDone, false, corners < 3),
      button('Undo point', 'Undo point (Backspace)', this._onChipUndoPoint),
      cancel,
    ] : moving ? [button('Done', 'Keep it here (Enter)', this._onChipDone), cancel] : [
      offer ? button(offer.label, '', e => this._fromChip(e, offer.run)) : nothing,
      unplaced === 'away' ? button('Edit text', '', this._onChipEditText) : nothing,
      mask?.alone ? button('Show drawing', '', this._onChipShowDrawing) : nothing,
      mask?.off ? button('Turn on', 'Turn mask on', this._onChipTurnOn) : nothing,
      mask?.back ? button(mask.back, `${mask.back} (Shift+M)`, this._onChipEditLayer) : nothing,
      this._shownSelection && !this._floatHidesSelection && !this._cropRect ? button('Deselect', 'Deselect (Esc)', this._onChipDeselect, !unplaced && !mask && !offer) : nothing,
      unplaced === 'text' || unplaced === 'away' ? button('Discard text', '', this._onChipDiscardText) : nothing,
    ].filter(b => b !== nothing);
    return html`
      <div
        class="selection-chip ${this.ctx.isMobile ? 'top' : ''} ${this._chipIsLong ? 'long' : ''} ${held ? 'held' : ''}"
        role="group" aria-label=${held ? 'Shape' : offer ? offer.of : swatch ? 'Colour' : mask ? 'Mask' : 'Selection'}
      >
        ${held || offer ? nothing : swatch ? html`<span class="swatch" style="background:${swatch}" aria-hidden="true"></span>` : html`<span class="mark ${mask ? 'mask' : ''}" aria-hidden="true"></span>`}
        <span class="text">${text}</span>
        ${buttons.length ? html`<span class="buttons">${buttons}</span>` : nothing}
      </div>
    `;
  }

  /** A press on the chip leaves the keyboard where it is: in text being typed, say. */
  private _keepFocus = (e: Event) => e.preventDefault();

  private _onPickCancel = (e: Event) => {
    this._pick.callOff();
    this._fromChip(e, () => this.focusText());
  };

  private _onChipDeselect = (e: Event) => this._fromChip(e, () => this.ctx.selectionCommand('deselect'));

  private _onChipTurnOn = (e: Event) => this._fromChip(e, () => this.ctx.layerCommand('toggle-mask'));

  private _onChipShowDrawing = (e: Event) => this._fromChip(e, () => this.ctx.layerCommand('show-mask'));

  private _onChipEditLayer = (e: Event) => this._fromChip(e, () => this.ctx.editMask(this.ctx.state.activeLayerId, false));

  private _onChipDone = (e: Event) => this._fromChip(e, () => this._selectionTool.finish());

  private _onOpenDone = (e: Event) => this._fromChip(e, () => this.acceptOpenWork());

  private _onOpenCancel = (e: Event) => this._fromChip(e, () => this.cancelOpenWork());

  private _onOpenReset = () => this._resetOpenWork();

  private _onPointsDone = (e: Event) => this._fromChip(e, () => this._guidePoints.finish());

  private _onPointsCancel = (e: Event) => this._fromChip(e, () => this._guidePoints.cancel());

  private _onPointsReset = () => this._guidePoints.reset();

  private _onChipUndoPoint = (e: Event) => this._fromChip(e, () => this._selectionTool.undoCorner());

  private _onChipCancel = (e: Event) => this._fromChip(e, () => this._selectionTool.callOff());

  private _onChipDiscardText = (e: Event) => this._fromChip(e, () => this.discardText());

  private _onChipEditText = () => {
    // Within the press, or a phone wouldn't bring up its keyboard.
    this._textAreaEl?.focus({ preventScroll: true });
    this.ctx.setTool('text');
  };

  private _onBadge = (e: Event) => this._fromChip(e, () => this.ctx.viewCommand('upright'));

  /** Does what a button of the chip, or the view's badge, says. Pressed by key, that had the keyboard, and it goes. */
  private _fromChip(e: Event, run: () => void) {
    const focused = this.shadowRoot?.activeElement === e.currentTarget;
    run();
    if (focused && !this.focusText()) focusEditor(this);
  }

  /** A pointer went down or up: meanwhile the chip is out of its way, and the outline stands still under a stroke. */
  private _pointersChanged() {
    this.classList.toggle('pressed', this._pointers.size > 0);
    this._placeOnView();
    this._ants.update();
  }

  override render() {
    return html`
      <canvas
        id="main"
        @pointerenter=${this._onPointerEnter}
        @pointerdown=${(e: PointerEvent) => { this._onPointerDown(e); this._pointersChanged(); }}
        @pointermove=${(e: PointerEvent) => { this._pointerOnCanvas = true; this._onPointerMove(e); }}
        @pointerup=${(e: PointerEvent) => { this._onPointerUp(e); this._pointersChanged(); }}
        @pointerleave=${(e: PointerEvent) => { this._onPointerLeave(e); this._pointersChanged(); }}
        @pointercancel=${(e: PointerEvent) => { this._onPointerCancel(e); this._pointersChanged(); }}
        @contextmenu=${this._onContextMenu}
        @dragstart=${(e: Event) => e.preventDefault()}
      ></canvas>
      ${this._showsGuides ? html`<canvas id="guides"></canvas>` : nothing}
      ${this._shownSelection ? html`<canvas id="ants"></canvas>` : nothing}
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
      ${this._guidePoints.editing ? html`
        <div class="crop-actions" role="group" aria-label="Edit points">
          <span class=${this.ctx.isMobile ? 'visually-hidden' : 'hint'} role="status">${this._guidePoints.said ?? (this.ctx.state.guides.kind === 'one' ? 'Drag the point, the horizon, or its ends to lean it' : 'Drag the points or the horizon')}</span>
          <button class="apply" type="button" title="Keep them there (Enter)" @click=${this._onPointsDone}>Done</button>
          <button type="button" title="Put them back (Esc)" @click=${this._onPointsCancel}>Cancel</button>
          <button type="button" title="Where they were at first" @click=${this._onPointsReset}>Reset</button>
        </div>
      ` : ''}
      ${this._isOpen && !this._symmetryOverlay.placing ? html`
        <div class="crop-actions open" role="group" aria-label=${toolLabels[this._openWork!.tool]}>
          ${this._gradient ? ([['from', 'Start'], ['to', 'End']] as const).map(([end, name]) => html`
            <button type="button" class="end" data-end=${end} data-name=${name} title="Move it with the arrow keys" aria-label="${name} of the gradient, moved by the arrow keys"
              @keydown=${this._onEndKey} @keyup=${this._onEndKeyUp} @blur=${this._onEndKeyUp}>${name}</button>`) : nothing}
          <span class=${this.ctx.isMobile ? 'visually-hidden' : 'hint'} role="status">${this._openWork!.hint}</span>
          <button class="apply" type="button" title="Keep it as one step (Enter)" @click=${this._onOpenDone}>Done</button>
          <button type="button" title="Call all of it off (Esc)" @click=${this._onOpenCancel}>Cancel</button>
          ${this._openWork!.reset ? html`<button type="button" title="Take all of it back and go on" @click=${this._onOpenReset}>Reset</button>` : nothing}
        </div>
      ` : nothing}
      ${this._pick.on ? html`<canvas id="loupe" hidden></canvas>` : nothing}
      ${this._chipShown ? this._renderChip() : nothing}
      <view-badge class=${this._ctx.value?.isMobile ? 'bottom' : ''} @upright=${this._onBadge}></view-badge>
      <span class="visually-hidden" role="status">${this._ctx.value?.state.childMode && this._selectionTool.tellsOfSelection ? '' : this._selectionTool.status}</span>
      <resize-dialog></resize-dialog>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'drawing-canvas': DrawingCanvas;
  }
}
