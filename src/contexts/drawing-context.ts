import { createContext } from '@lit/context';
import type { DrawingState, ToolType } from '../types.js';
import type { ProjectMeta, BrushTipMeta, Palette } from '../storage/types.js';
import type { GuideSettings } from '../engine/guides.js';
import type { SymmetrySettings } from '../engine/symmetry.js';
import type { ColourUse, PickEnded } from '../components/colour-pick.js';
import type { ConfirmOptions } from '../components/confirm-dialog.js';
import type { ImageCommand } from '../components/image-commands.js';
import type { LayerCommand } from '../components/layer-commands.js';
import type { ProjectCommand } from '../components/project-commands.js';
import type { SelectionCommand } from '../components/selection-commands.js';
import type { ViewCommand } from '../components/view-commands.js';
import type { Adjustment } from '../engine/adjustments.js';
import type { Histogram } from '../engine/histogram.js';
import type { Place } from '../engine/layer-tree.js';
import type { SelectMode, SelectOptions } from '../tools/selection-options.js';
import type { LiquifySettings } from '../tools/liquify-settings.js';
import type { SmudgeSettings } from '../tools/smudge-settings.js';
import type { ColourSettings } from '../utils/colour-settings.js';
import type { GestureSettings } from '../utils/gesture-settings.js';
import type { GradientPreset, GradientSettings, GradientStop } from '../utils/gradients.js';
import type { PixelRect } from '../utils/image-diff.js';
import type { View } from '../utils/view.js';
import type { BrushDescriptor, GroupBlendMode, TipDescriptor, InkDescriptor, BrushDynamics, BrushJitter, BrushScatter, BrushColorDynamics, BrushFade, BrushTexture, BrushPreset } from '../engine/types.js';

export interface AddLayerOptions {
  /** In the same undo step nothing is selected any more (a paste). */
  endsSelection?: boolean;
  /** It is for an image, and goes where that shows (`imagePlace`). */
  image?: boolean;
}

/** Of the transform that is active. */
export interface TransformValues {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  skewX: number;
  skewY: number;
  flipH: boolean;
  flipV: boolean;
  /** It is of a group, say: there are no lifted pixels, for what else those are good for. */
  boxOnly?: boolean;
}

export interface DrawingContextValue {
  state: DrawingState;
  setTool: (tool: ToolType) => void;
  setStrokeColor: (color: string) => void;
  setFillColor: (color: string) => void;
  /** What this browser remembers of colours, whatever the drawing. */
  colours: ColourSettings;
  setColours: (change: Partial<ColourSettings>) => void;
  /** The person's palettes, whatever the drawing, beside Basic; null until they have been read, which `loadPalettes` does. */
  palettes: readonly Palette[] | null;
  loadPalettes: () => void;
  /** Adds palettes, or puts them in the place of those with their ids. They are there at once; resolves to why they can't stay, for people, or null. */
  putPalettes: (palettes: readonly Palette[]) => Promise<string | null>;
  deletePalette: (id: string) => Promise<string | null>;
  /** Makes a palette of the colours in the drawing as it is on screen, or in a picture, and opens it. Resolves to what came of it, for people. */
  paletteFrom: (picture: File | null) => Promise<string>;
  /** Adds the palettes of a file and opens the first. Resolves to what came of it, for people. */
  importPalettes: (file: File) => Promise<string>;
  /** Hands the browser a file of one to download; resolves to why that couldn't be, or null. */
  exportPalette: (palette: Palette, format: 'gpl' | 'ase') => Promise<string | null>;
  /**
   * Has the next press on the canvas give the stroke, the fill or the
   * gradient's stop its colour, or `ended` one for something else. Whoever asks
   * closes the panel over the canvas first.
   */
  pickFromDrawing: (of: ColourUse, ended?: PickEnded) => void;
  setUseFill: (useFill: boolean) => void;
  setBrushSize: (size: number) => void;
  setStampSize: (size: number) => void;
  setFillTolerance: (tolerance: number) => void;
  /** Changes some of the Smudge tool's settings. */
  setSmudge: (change: Partial<SmudgeSettings>) => void;
  /** The same of the Liquify tool's, which leaves open what has been bent so far. */
  setLiquify: (change: Partial<LiquifySettings>) => void;
  /** The same of the Gradient tool's, of which one that is open is made anew by it; `stop` is the one that is being set from then on. */
  setGradient: (change: Partial<GradientSettings>, stop?: number) => void;
  /** Whether a control is held that sets the gradient, or a colour of it: until it is let go of, the one that is open is only shown so. */
  holdGradient: (isHeld: boolean) => void;
  /** The person's own gradients, whatever the drawing. */
  gradients: readonly GradientPreset[];
  /** Keeps a gradient as one of them, or as the one it `was` before that was removed; gives why that couldn't be, for people, or null. */
  saveGradient: (stops: readonly GradientStop[], was?: GradientPreset) => string | null;
  /** The same of removing one. */
  removeGradient: (id: string) => string | null;
  /** Changes some of the select tool's settings. */
  setSelectOptions: (options: Partial<SelectOptions>) => void;
  setSelectMode: (mode: SelectMode) => void;
  setStampImage: (img: HTMLImageElement | null, stampId?: string | null) => void;
  undo: () => void;
  redo: () => void;
  /** Clears the active layer, or with `allLayers` every layer (one undo step; only Layer 1 remains, white). */
  clearCanvas: (allLayers?: boolean) => void;
  /** Turns or flips the whole document (one undo step), or opens the dialog that asks for its new size. */
  imageCommand: (command: ImageCommand) => void;
  /** Turns, mirrors or fits the page in the view, by a key or a button; nothing of the drawing changes. Ignored mid-gesture and in Child Mode. */
  viewCommand: (command: ViewCommand) => void;
  /** Turns it to an angle in degrees; `quiet` where the control tells screen readers itself. */
  turnView: (angle: number, options?: { quiet?: boolean }) => void;
  /** What gestures do in this browser, whatever the drawing. */
  gestures: GestureSettings;
  setGestures: (change: Partial<GestureSettings>) => void;
  /** Does something to the selection, or with the selected pixels or the float: by the command's key or a button. Ignored mid-gesture. */
  selectionCommand: (command: SelectionCommand) => void;
  /** Has what isn't selected shaded no more, as it is after a change of the selection's edge: the panel for that has been closed. */
  endShading: () => void;
  /** Selects a layer's pixels, or combines them with the selection, without making it the active layer. */
  selectLayerPixels: (layerId: string, how: SelectMode) => void;
  /** Draws all layers together on `target`, reduced to `width` × `height`. */
  drawSmall: (target: CanvasRenderingContext2D, width: number, height: number) => void;
  /** False while the document can't be changed here (read-only, or another being opened). */
  imageEditable: boolean;
  /** Save: opens the export dialog standalone (in Child Mode, downloads a PNG), asks the host (`save-request`) when embedded. */
  saveCanvas: () => void;
  /** A host page owns the document; project management is its business. See `DrawingApp.embedded`. */
  embedded: boolean;
  // Layer operations
  /**
   * Adds an empty layer and makes it active: above the active one, or in an
   * open group on top of what is in it; in Child Mode on top of everything.
   * Returns its id, or null, with a notice, where there is no memory for it.
   */
  addLayer: (name?: string, options?: AddLayerOptions) => string | null;
  /**
   * Child Mode: chooses the layer that paint shows on (`paintPlace`), or with
   * `mayAdd` adds one if there is none. Returns whether that is active now.
   */
  takePaintPlace: (mayAdd: boolean) => boolean;
  /** Does something with these layers, or else with the active one; where it can't, the canvas says why. */
  layerCommand: (command: LayerCommand, ids?: readonly string[]) => void;
  /** Moves layers, with what is in them and clipped to them, to another place in the list. Returns whether anything moved. */
  moveLayers: (ids: readonly string[], place: Place) => boolean;
  /** Folds a group in the list, or opens it. No undo step. */
  setGroupClosed: (id: string, closed: boolean) => void;
  setActiveLayer: (id: string) => void;
  /** Chooses a layer and whether its mask is edited or itself; for a group that is what Move and Transform take. */
  editMask: (id: string, onMask: boolean) => void;
  /** What is painted on masks, a grey. */
  setMaskColor: (color: string) => void;
  /** Selects what a layer's mask shows, or combines that with the selection, without making it the active layer. */
  selectMask: (layerId: string, how: SelectMode) => void;
  /**
   * Adds an adjustment layer of a kind (`ADJUSTMENTS`), where a new layer goes
   * and with a mask, of what is selected if anything is, and opens its editor.
   * That takes the keyboard's focus if this was done `byKey`.
   */
  addAdjustment: (type: string, byKey?: boolean) => void;
  /** Changes an adjustment's settings: again and again while a slider is held, and `done` once it is let go of, which makes one undo step of it all. */
  setAdjustment: (id: string, settings: Adjustment['settings'], done: boolean) => void;
  /** The adjustment whose editor is open. */
  adjusting: string | null;
  /** Opens the editor of an adjustment, which becomes the active layer, or closes it (null). */
  editAdjustment: (id: string | null, byKey?: boolean) => void;
  /** Has the canvas show the drawing without this layer, to compare, until null is given. */
  showWithout: (id: string | null) => void;
  /** How much there is of each value in what an adjustment works on; null where there is nothing. */
  histogramBelow: (id: string) => Histogram | null;
  setLayerVisibility: (id: string, visible: boolean) => void;
  /** Sets it again and again while the slider is held, and with `done` once it is let go of, as with `setAdjustment`. */
  setLayerOpacity: (id: string, opacity: number, done: boolean) => void;
  renameLayer: (id: string, name: string) => void;
  toggleLayersPanel: () => void;
  setCropAspectRatio: (ratio: string) => void;
  setFontFamily: (family: string) => void;
  setFontSize: (size: number) => void;
  setFontBold: (bold: boolean) => void;
  setFontItalic: (italic: boolean) => void;
  setBrush: (partial: Partial<BrushDescriptor>) => void;
  setBrushTip: (tip: Partial<TipDescriptor>) => void;
  setBrushInk: (ink: Partial<InkDescriptor>) => void;
  setBrushDynamics: (dynamics: Partial<BrushDynamics>) => void;
  setBrushJitter: (jitter: Partial<BrushJitter>) => void;
  setBrushScatter: (scatter: Partial<BrushScatter>) => void;
  setBrushColorDynamics: (color: Partial<BrushColorDynamics>) => void;
  setBrushFade: (fade: Partial<BrushFade>) => void;
  setBrushTexture: (texture: Partial<BrushTexture>) => void;
  selectPreset: (presetId: string) => void;
  /** The user's sampled brush tips (shared by every project); empty where the backend keeps none. */
  userTips: BrushTipMeta[];
  /** The user's custom presets, listed under "Custom". */
  userPresets: BrushPreset[];
  /** Makes a custom brush from the selected pixels, or the float's, and chooses it. Resolves to a message when it can't, else null. */
  defineBrushFromSelection: () => Promise<string | null>;
  /** Makes a custom brush from an image file and selects it. Resolves to a message when it can't, else null. */
  defineBrushFromFile: (file: Blob, name?: string) => Promise<string | null>;
  /**
   * Loads the images of the custom presets, so their previews show the tip (only
   * the active brush's is loaded otherwise). With `groups`, only those headings'
   * presets ('' is the ungrouped "Custom" ones): an imported file can hold
   * thousands, which are read when its heading is opened.
   */
  loadUserTips: (groups?: string[]) => void;
  /** Imports the brushes of a Photoshop .abr file as a group named after it. Resolves to a message to show, and whether it went through. */
  importBrushFile: (file: File, onProgress?: (fraction: number) => void) => Promise<{ ok: boolean; message: string }>;
  /** Deletes every brush of an import, after asking. */
  deleteUserGroup: (group: string) => Promise<void>;
  /** Paints with a library tip, keeping the rest of the brush. */
  selectUserTip: (tipId: string) => void;
  deleteUserPreset: (presetId: string) => Promise<void>;
  /** Deletes a tip and the presets made on it (after asking). */
  deleteUserTip: (tipId: string) => Promise<void>;
  setLayerBlendMode: (id: string, mode: GroupBlendMode) => void;
  setLayerAlphaLocked: (id: string, locked: boolean) => void;
  setEyedropperSampleAll: (v: boolean) => void;
  setStabilizer: (percent: number) => void;
  setSymmetry: (symmetry: Partial<SymmetrySettings>) => void;
  /** Off, or on again with the mode it last had; `first` is what to turn on when it had none since the editor opened. */
  toggleSymmetry: () => void;
  /** Lets the next press on the canvas put the symmetry's centre where it lands. */
  placeSymmetryCentre: () => void;
  setGuides: (guides: Partial<GuideSettings>) => void;
  /** Perspective or grid off, or on again, of the kind that is chosen. */
  toggleGuides: () => void;
  /** Has the vanishing points dragged about on the canvas until that is done or called off. */
  editGuidePoints: () => void;
  /** Asks a yes/no question in the editor's own modal dialog (not `window.confirm`); resolves true to go ahead. */
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  canUndo: boolean;
  canRedo: boolean;
  // Project operations
  currentProject: ProjectMeta | null;
  projectList: ProjectMeta[];
  saving: boolean;
  isMobile: boolean;
  switchProject: (id: string) => void;
  createProject: (name: string, width: number, height: number, background?: 'white' | 'transparent') => void;
  /** Opens the dialog for a new project, for a file to open, or for a copy in a file, of the open project or of `projectId`. */
  projectCommand: (command: ProjectCommand, projectId?: string) => void;
  /** The project is being switched, replaced or handed over: nothing comes of a project command. */
  betweenProjects: boolean;
  /**
   * The open drawing's recording: whether it is `on` (null where this tab
   * doesn't know, as it doesn't edit the drawing), whether there is anything to
   * watch, and whether it waits, as storage is too full for it. Null where
   * there is none to offer. The same object until one of these changes.
   */
  timeLapse: { on: boolean | null; hasSteps: boolean; lacksRoom?: boolean } | null;
  deleteProject: (id: string) => void;
  renameProject: (id: string, name: string) => void;
  /** What is selected: the box round it in document pixels, and whether that is the whole document in full. Null when nothing is. */
  selection: { bounds: PixelRect; everything: boolean } | null;
  /** Whether a selection is being worked out for long enough to show it. */
  selectionBusy: boolean;
  /** Whether there is an earlier selection to go back to, with nothing selected now. */
  canReselect: boolean;
  /** True when the TransformManager is active */
  transformActive: boolean;
  /** Whether a crop is being set up. Left out where nothing says. */
  cropping?: boolean;
  /** Get current transform values for numeric panel, or null if not in transform mode */
  getTransformValues: () => TransformValues | null;
  /** Set a transform value from the numeric panel */
  setTransformValue: (key: string, value: number | boolean) => void;
  setChildMode: (on: boolean) => void;
}

export const drawingContext = createContext<DrawingContextValue>('drawing-context');

/**
 * How the document lies in the view. It changes on every frame of a pan, zoom
 * or turn, so it has a context of its own: only what shows the viewport (the
 * navigator) re-renders then, not every consumer of the drawing context.
 */
export interface ViewportValue extends View {
  viewportWidth: number;
  viewportHeight: number;
}

export const viewportContext = createContext<ViewportValue>('drawing-viewport');
