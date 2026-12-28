import type { Adjustment } from './engine/adjustments.js';
import type { BlendMode, BrushDescriptor, GroupBlendMode } from './engine/types.js';
import type { Mask } from './engine/mask.js';
import type { DocumentTransform } from './utils/document-transform.js';
import type { GuideChange } from './utils/document-guides.js';
import type { SymmetryChange } from './utils/document-symmetry.js';
import type { GuideSettings } from './engine/guides.js';
import type { SymmetrySettings } from './engine/symmetry.js';
import type { SelectMode, SelectOptions } from './tools/selection-options.js';
import type { LiquifySettings } from './tools/liquify-settings.js';
import type { SmudgeSettings } from './tools/smudge-settings.js';
import type { GradientSettings } from './utils/gradients.js';

export const SHAPE_TOOLS = [
  'rectangle',
  'circle',
  'line',
  'triangle',
  'diamond',
  'pentagon',
  'hexagon',
  'star',
  'heart',
  'arrow',
] as const;

export type ShapeType = typeof SHAPE_TOOLS[number];

export const TOOLS = [
  ...SHAPE_TOOLS,
  'select',
  'move',
  'pencil',
  'eraser',
  'smudge',
  'liquify',
  'fill',
  'gradient',
  'stamp',
  'text',
  'hand',
  'crop',
  'eyedropper',
] as const;

export type ToolType = typeof TOOLS[number];

export interface Point {
  x: number;
  y: number;
}

export interface FloatingSelection {
  /** Original pixel content — never mutated, used as resize source */
  originalImageData: ImageData;
  /** Current position + size (updated on move/resize) */
  currentRect: { x: number; y: number; w: number; h: number };
  /** Cached render of originalImageData at currentRect size */
  tempCanvas: HTMLCanvasElement;
  /** Rotation angle in radians (clockwise) */
  rotation: number;
}

interface LayerBase {
  id: string;
  name: string;
  visible: boolean;
  opacity: number;
  /** The group it is in; absent at the top level. */
  parent?: string;
  /** Shows only where the layer below it, or the one that is clipped to in turn, has pixels; a filter is for the one directly below it alone (`baseOf`). */
  clipped?: boolean;
  mask?: LayerMask;
}

/** A layer with pixels of its own. The only kind stored records had once, so it is the one without a `kind`. */
export interface PixelLayer extends LayerBase {
  kind?: undefined;
  blendMode: BlendMode;
  /** Lock transparent pixels: brush strokes recolour existing pixels but never change a pixel's alpha. */
  alphaLocked: boolean;
  canvas: HTMLCanvasElement;
}

export interface GroupLayer extends LayerBase {
  kind: 'group';
  blendMode: GroupBlendMode;
  /** Folded in the layers list. */
  closed?: boolean;
}

/** Changes the colours of what is below it. */
export interface AdjustmentLayer extends LayerBase {
  kind: 'adjustment';
  blendMode: BlendMode;
  adjustment: Adjustment;
}

export type Layer = PixelLayer | GroupLayer | AdjustmentLayer;

/** What of a layer shows, and how much. Immutable, as its mask is: a change is another one. */
export interface LayerMask {
  mask: Mask;
  /** What holds beyond the document. */
  outside: 0 | 255;
  enabled: boolean;
  /** Moves with its layer. */
  linked: boolean;
}

/** A pixel layer as history holds it: with its pixels at that time in place of its canvas. */
export type PixelLayerSnapshot = Omit<PixelLayer, 'canvas'> & { imageData: ImageData };
export type LayerSnapshot = PixelLayerSnapshot | GroupLayer | AdjustmentLayer;

export const isPixelLayer = (layer: Layer): layer is PixelLayer => !layer.kind;

/** A layer's place in an order of all of them, bottom first. */
export interface StackPlace {
  id: string;
  parent?: string;
  clipped?: boolean;
}

/** A layer that was copied, as history holds it: whenever the step is redone, `copyOf` is again just as it was copied. */
export interface LayerCopy {
  id: string;
  name: string;
  copyOf: string;
}

/** What of a layer can change without its pixels or its place in the list doing so. */
export interface LayerProps {
  clipped?: boolean;
  maskEnabled?: boolean;
  maskLinked?: boolean;
  adjustment?: Adjustment;
}

export interface DrawingState {
  activeTool: ToolType;
  strokeColor: string;
  fillColor: string;
  useFill: boolean;
  brush: BrushDescriptor;
  activePreset: string;
  isPresetModified: boolean;
  stampImage: HTMLImageElement | null;
  activeStampId: string | null;
  stampSize: number;
  smudge: SmudgeSettings;
  liquify: LiquifySettings;
  gradient: GradientSettings;
  /** Which of its stops is being set, by its number; for the session, not stored. */
  gradientStop: number;
  /** How far a pixel may be from the tapped one, 0 to 255 in each channel, for the fill tool to take it. */
  fillTolerance: number;
  /** What the select tool selects with, and how. */
  selectOptions: SelectOptions;
  /** What it does to what is selected already; for the session, not stored. */
  selectMode: SelectMode;
  /**
   * Bottom first. A group stands directly above the last thing in it, and what
   * is in it is contiguous below it (see `engine/layer-tree.ts`). Where a
   * layer's place, clipping, visibility, opacity or mode changes, or a mask
   * comes, goes or is turned on or off, this is a new array before the next
   * draw, since trees are kept by array.
   */
  layers: Layer[];
  activeLayerId: string;
  /**
   * The active layer's mask is being edited, not the layer (`editedMask` in
   * `engine/layer-mask.ts` says where paint goes); for a group only what moves
   * or takes pixels asks. Every way of choosing a layer but its mask's picture
   * ends it. Not stored, nor are the next two.
   */
  editMask: boolean;
  /** What is painted on masks, a grey: black hides, white shows. */
  maskColor: string;
  /** The canvas shows the mask being edited in place of the drawing. */
  maskAlone: boolean;
  layersPanelOpen: boolean;
  documentWidth: number;
  documentHeight: number;
  cropAspectRatio: string;
  fontFamily: string;
  fontSize: number;
  fontBold: boolean;
  fontItalic: boolean;
  eyedropperSampleAll: boolean;
  /** How far the brush trails the pointer to steady it, 0–100 % (0 = off). */
  stabilizer: number;
  /** Symmetry drawing: brush, eraser and shape strokes repeated about a centre; saved with the project. */
  symmetry: SymmetrySettings;
  /** Perspective and grids, which strokes and figures follow; saved with the project. */
  guides: GuideSettings;
  childMode: boolean;
}

/**
 * What was selected before a step and after it; null for nothing. Each side is
 * all of it rather than a difference, so undo stays right when steps around
 * this one are gone.
 */
export interface SelectionChange {
  before: Mask | null;
  after: Mask | null;
}

/** What is so of the masks as a drawing opens, or once another layer is chosen. */
export const NO_MASK_EDITED = { editMask: false, maskColor: '#000000', maskAlone: false } satisfies Partial<DrawingState>;

/** A layer's mask before a step and after it; null for none. */
export interface MaskChange {
  before: LayerMask | null;
  after: LayerMask | null;
}

/** What changed within a rectangle of a layer, or several. */
export interface PatchStep {
  type: 'patch'; layerId: string; parts?: { x: number; y: number; before: ImageData; after: ImageData }[]; x: number; y: number; before: ImageData; after: ImageData;
  /** The pixels are the layer's mask's, in grey, and not its own. */
  onMask?: true;
  /** The layer's mask, where the step changes that too. */
  mask?: MaskChange;
}

/** The layer gets a mask or loses it, or has another one: the pixels stay as they are. */
export type MaskStep = { type: 'mask'; layerId: string } & MaskChange;

/** Pixels that a step took off the page, and where they were. */
export interface PixelStrip {
  x: number;
  y: number;
  image: ImageData;
}

export type HistoryEntry = (
  | { type: 'draw'; layerId: string; before: ImageData; after: ImageData }
  | PatchStep
  /** `active`: what was active before, where that isn't the layer below it. */
  | { type: 'add-layer'; layer: LayerSnapshot; index: number; active?: string }
  | { type: 'delete-layer'; layer: LayerSnapshot; index: number }
  | { type: 'reorder'; fromIndex: number; toIndex: number }
  | { type: 'visibility'; layerId: string; before: boolean; after: boolean }
  | { type: 'opacity'; layerId: string; before: number; after: number }
  | { type: 'rename'; layerId: string; before: string; after: string }
  | {
      type: 'crop';
      beforeLayers: LayerSnapshot[];
      afterLayers: LayerSnapshot[];
      beforeWidth: number;
      beforeHeight: number;
      afterWidth: number;
      afterHeight: number;
      /** What was done to the document (a crop is a smaller canvas), so points on it can follow; absent in entries stored without it. */
      change?: DocumentTransform;
      /** Made by the crop tool, which leaves the view where it is, as do its undo and redo; other changes of size bring the whole document into view. */
      keepView?: boolean;
      /** Where symmetry's lines were before and after, which undo and redo put back. */
      symmetry?: SymmetryChange;
      /** The same of perspective guides and grids. */
      guides?: GuideChange;
    }
  | {
      type: 'merge';
      /** With orders present, snapshots contain only the replaced layers. */
      beforeOrder?: string[];
      afterOrder?: string[];
      beforeLayers: LayerSnapshot[];
      afterLayers: LayerSnapshot[];
      previousActiveLayerId: string;
      afterActiveLayerId: string;
    }
  | { type: 'alpha-lock'; layerId: string; before: boolean; after: boolean }
  | { type: 'blend-mode'; layerId: string; before: GroupBlendMode; after: GroupBlendMode }
  | MaskStep
  /**
   * Layers that were moved together by whole pixels. Moving them back puts all
   * of them where they were, but for what had left the page: the strips.
   */
  | {
      type: 'move'; dx: number; dy: number;
      layers: { layerId: string; strips: PixelStrip[] }[];
      masks: ({ layerId: string } & MaskChange)[];
    }
  /** What one step did to several layers, a part for each. */
  | { type: 'several'; steps: (PatchStep | MaskStep)[] }
  /** Both sides name the same properties. */
  | { type: 'props'; layerId: string; before: LayerProps; after: LayerProps }
  | {
      type: 'stack';
      /** Every layer there is, before and after. */
      beforeOrder: StackPlace[];
      afterOrder: StackPlace[];
      /** What the step takes away, or replaces, as it was. */
      removed: LayerSnapshot[];
      added: (LayerSnapshot | LayerCopy)[];
      previousActiveLayerId: string;
      afterActiveLayerId: string;
    }
  | { type: 'transform'; layerId: string; before: ImageData; after: ImageData }
  /** Only what is selected changed; the drawing is as it was. */
  | { type: 'selection'; selection: SelectionChange }
) & {
  /** What the step did to the selection besides, which undo and redo put back after its own part. */
  selection?: SelectionChange;
};
