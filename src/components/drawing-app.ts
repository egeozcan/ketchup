import { LitElement, html, css, type PropertyValues } from 'lit';
import { customElement, property, query, state } from 'lit/decorators.js';
import { ContextProvider } from '@lit/context';
import { drawingContext, viewportContext, type AddLayerOptions, type DrawingContextValue, type ViewportValue } from '../contexts/drawing-context.js';
import type { BlendMode, BrushDescriptor, GroupBlendMode, TipDescriptor, InkDescriptor, BrushDynamics, BrushJitter, BrushScatter, BrushColorDynamics, BrushFade, BrushTexture } from '../engine/types.js';
import { copyDescriptor, getPresetById, MAX_BRUSH_SIZE, MIN_BRUSH_SIZE } from '../engine/brush-presets.js';
import { BrushLibrary, toBrushPreset } from '../engine/brush-library.js';
import { AbrParseError } from '../engine/abr/errors.js';
import type * as Psd from '../engine/psd/index.js';
import type * as PaletteFromPicture from '../engine/palette-from-picture.js';
import type { Samples } from '../engine/palette-from-picture.js';
import type { TipMask } from '../engine/tip-mask.js';
import type { Mask } from '../engine/mask.js';
import { transformSelection } from '../engine/mask-ops.js';
import { getDefaultTipDescriptor } from '../engine/brush-capabilities.js';
import { maskFromImageData, maskFromImageFile } from '../utils/tip-from-image.js';
import {
  isPixelLayer, NO_MASK_EDITED, type DrawingState, type HistoryEntry, type Layer, type LayerMask, type LayerSnapshot, type PixelLayer,
  type PixelLayerSnapshot, type ToolType,
} from '../types.js';
import type { CommittedPixels, DrawingCanvas } from './drawing-canvas.js';
import { isSameStep } from './open-work.js';
import { IndexedDBBackend, MemoryBackend, ProjectService, StorageQuotaError, StorageClosedError, collectBlobRefsFromEntry, storageBackendContext, projectServiceContext } from '../storage/index.js';
import type { StorageBackend, BlobStore, BlobRef, ProjectMeta as StorageProjectMeta, ProjectHistoryRecord, ProjectStateRecord, SerializedImageData, SerializedLayer, SerializedLayerMask, SerializedMask, TimeLapseStore } from '../storage/types.js';
import type { Palette, PaletteStore } from '../storage/types.js';
import { stateBlobRefs } from '../storage/types.js';
import { PALETTE_KEY } from '../storage/local-palettes.js';
import { MemoryPaletteStore } from '../storage/memory/index.js';
import { roomFor, withRoom, type MakeRoom } from '../storage/room.js';
import { timely } from '../storage/timely-store.js';
import { createLayerCanvas, canvasToBlob, freeCanvas, hasPaper, imageDataToBlob, makeLayerCanvas } from '../utils/canvas-helpers.js';
import {
  FIRST_PAGE, HeldBlobs, addProjectIfRoom, brushInUse, noBrushes, storedContents, storedSize, timeLapseContents, withoutRecording, withoutUnnamed,
  type ProjectContents, type StoredState, type TimeLapseChoice,
} from '../utils/project-contents.js';
import { makeBackup, restoreBackup, roomInStorage, summaryOf } from '../files/backup.js';
import { readKetchupFile, writeKetchupFile, type KetchupBackup } from '../files/ketchup-file.js';
import { checkContents, describeParts, whatIsLost, withoutParts } from '../files/check-contents.js';
import { BRUSH_NOT_ADDED, FileProblem, NOTHING_RECORDED, NOT_READ, NO_ROOM_FOR_TIME_LAPSE, TIME_LAPSE_NOT_DELETED, UNKNOWN_KIND, asFileProblem, brushUnread, listed, noRoomFor, partsDamaged, quoted, timeLapsesCanGo, withoutFeatures } from '../files/file-problem.js';
import { decodePictureFile, nameOfFile, readPictureFile, readProjectFile, type ReadProject } from '../files/open-file.js';
import { noticeOf, openPsd, openPsdUnasked, type PsdKind, type ReadPsd } from '../files/open-psd.js';
import { fileKind, pictureSize, type FileKind } from '../files/sniff.js';
import { NotLoaded, loadPart } from '../utils/load-part.js';
import {
  addAdjustment, addCopy, addLayer, addMask, applyFilter, applyMask, clearLayers, deleteLayers, deleteMask, duplicateLayers, flattenLayers, groupLayers,
  invertMask, mergeLayers, mergeVisible, moveLayers, putBack, toggleClipping, toggleMask, toggleMaskLink, ungroupLayers,
  type StackChange, type StackEntry,
} from '../utils/layer-ops.js';
import { snapshotLayer } from '../utils/layer-snapshot.js';
import { freshTools, hasSize, toolSettingsRecord, toolSize, toolsFromRecord } from '../utils/tool-settings-record.js';
import { ago, sortableDay } from '../utils/dates.js';
import { downloadFile } from '../utils/download.js';
import { EXPORT_FORMATS, exportFileBaseName, formatFileSize } from '../utils/export-image.js';
import { Slices, type SliceOptions } from '../utils/slices.js';
import { freeName, freeProjectName } from '../utils/free-name.js';
import { ADJUSTMENTS, isFilter, resizedAdjustment, sameAdjustment, type Adjustment } from '../engine/adjustments.js';
import { descendants, imagePlace, isShown, paintPlace, repairStack, stackTree, whiteAround, type Place } from '../engine/layer-tree.js';
import { planLayerPatches } from '../utils/layer-patches.js';
import { hashImageData } from '../utils/image-diff.js';
import { hashImageDataOffThread } from '../utils/hash-worker.js';
import { historyByteBudget, historyThatFits, openingBudget, serializedHistoryCost } from '../utils/history-size.js';
import { OpeningMark, forgetOpening, openingIsMarked, openingWasTold, tellOfOpening } from '../utils/opening-mark.js';
import {
  serializeLayerFromImageData, serializeLayerMask, serializeLayerMeta, deserializeLayers, serializeImages,
  serializeHistoryEntry, deserializeHistoryEntry, serializeMask, deserializeMask,
  isCorruptRecord, withWholePage, MalformedRecordError, type LayersOptions, type LoadedMasks, type SavedLayerMask, type SerializedPixelLayer,
} from '../utils/storage-serialization.js';
import { selectionShapeForShortcut, toolForShortcut, CHILD_TOOL_SET, NEVER_IN_CHILD_MODE } from './tool-icons.js';
import type { CropRect } from '../tools/crop.js';
import { normalizeStampSize } from '../tools/stamp-size.js';
import { MAX_FONT_SIZE, MIN_FONT_SIZE } from '../tools/text.js';
import { normalizeStabilizer } from '../engine/stabilizer.js';
import { normalizeFillTolerance } from '../tools/fill.js';
import { normalizeSelectOptions, type SelectMode, type SelectOptions, type SelectionShape } from '../tools/selection-options.js';
import { normalizeLiquify, type LiquifySettings } from '../tools/liquify-settings.js';
import { GRADIENTS_KEY, GradientShelf, missingGradients, normalizeGradient, type GradientPreset, type GradientSettings, type GradientStop } from '../utils/gradients.js';
import { normalizeSmudge, type SmudgeSettings } from '../tools/smudge-settings.js';
import { normalizeGuides, type GuideSettings } from '../engine/guides.js';
import { NO_SYMMETRY, normalizeSymmetry, type SymmetryMode, type SymmetrySettings } from '../engine/symmetry.js';
import { guideChange, restoreGuides, transformGuides } from '../utils/document-guides.js';
import { restoreSymmetry, symmetryChange, transformSymmetry, turnedMode } from '../utils/document-symmetry.js';
import { DoublePresses } from '../utils/double-press.js';
import { viewOfRecord, viewRecord } from '../utils/stored-view.js';
import { sameView, uprightView, zoomAbout, type View } from '../utils/view.js';
import { guideNames } from './guides-panel.js';
import { SYMMETRY_SHORTCUT, usesSymmetry } from './symmetry-overlay.js';
import './app-toolbar.js';
import './tool-settings.js';
import { generateUUID } from '../utils/uuid.js';
import { containsAcrossShadows, deepActiveElement, focusEditor } from '../utils/focus-editor.js';
import { FocusOrigin, isForFocused } from '../utils/focus-origin.js';
import { COLOUR_SETTINGS_KEY, loadColourSettings, NO_COLOUR_SETTINGS, storeColourSettings, withPainted, type ColourSettings } from '../utils/colour-settings.js';
import { PaletteShelf, countColours, missingPalettes, newPalette } from '../utils/palettes.js';
import { ALL_GESTURES, GESTURES_KEY, loadGestures, storeGestures, type GestureSettings } from '../utils/gesture-settings.js';
import './drawing-canvas.js';
import './layers-panel.js';
import type { LayersPanel } from './layers-panel.js';
import type { AppToolbar } from './app-toolbar.js';
import type { ToolSettings } from './tool-settings.js';
import { AdjustmentEditor } from './adjustment-editor.js';
import './navigator-panel.js';
import './confirm-dialog.js';
import './new-project-dialog.js';
import './resize-image-dialog.js';
import './resize-canvas-dialog.js';
import type { NewProjectDialog } from './new-project-dialog.js';
import { screenSize } from './document-presets.js';
import type { ResizeImageDialog } from './resize-image-dialog.js';
import type { ResizeCanvasDialog } from './resize-canvas-dialog.js';
import { IMMEDIATE_TRANSFORMS, imageCommandForKey, type ImageCommand } from './image-commands.js';
import { filtersLost, LAYER_COMMANDS, layerCommandDone, layerCommandForKey, layerCommandRefusal, type LayerCommand, type MaskCommand } from './layer-commands.js';
import { editedMask, transformLayerMask } from '../engine/layer-mask.js';
import { SELECTION_COMMANDS, TRANSFORMING, nudgeForKey, selectionCommandForKey, type SelectionCommand } from './selection-commands.js';
import { viewCommandForKey, type ViewCommand } from './view-commands.js';
import { keepsFloat } from '../transform/transform-types.js';
import {
  MAX_DOCUMENT_SIDE, canAllocateCanvas, documentSizeError, transformLayers, transformedSize,
  type DocumentTransform,
} from '../utils/document-transform.js';
import { LongWork, copied, unlessDropped } from '../utils/before-long-work.js';
import type { ColourUse, PickEnded } from './colour-pick.js';
import type { ConfirmDialog, ConfirmOptions } from './confirm-dialog.js';
import './export-dialog.js';
import type { ExportDialog } from './export-dialog.js';
import './save-file-dialog.js';
import type { CopyContents, SaveFileDialog } from './save-file-dialog.js';
import './open-file-dialog.js';
import type { OpenFileDialog } from './open-file-dialog.js';
import type { EditorDialog } from './editor-dialog.js';
import { FileDrops } from './file-drops.js';
import './storage-dialog.js';
import type { StorageDialog } from './storage-dialog.js';
import './time-lapse-dialog.js';
import './busy-sign.js';
import type { FilmParts, TimeLapseDialog } from './time-lapse-dialog.js';
import { TimeLapseRecorder, hasSteps } from '../time-lapse/recorder.js';
import { heldSource } from '../time-lapse/record-blobs.js';
import { bytesIn } from '../time-lapse/shorten.js';
import { RecordingKeeper, Taken } from '../time-lapse/keeper.js';
import { LONGEST_VIDEO, TIME_LAPSE_SETTINGS_KEY, loadTimeLapseSettings, storeTimeLapseSettings, type TimeLapseSettings } from '../time-lapse/settings.js';
import { standingPart } from '../time-lapse/history-place.js';
import { onBackground, type FilmSource } from '../time-lapse/film.js';
import { newPicture, paste, recordingSize, type Picture } from '../time-lapse/picture-codec.js';
import { Blocks } from '../time-lapse/blocks.js';
import { Capture } from '../time-lapse/capture.js';
import { ASKS_PERSON, KEEPING_KEY, askBrowser, browserFacts, describeKeeping, isKept, loadKeeping, noteKeeping, tellsPerson, whatToDo, type KeepingFacts } from '../utils/storage-keeping.js';
import { letterOf, projectCommandForKey, projectCommands, type ProjectCommand } from './project-commands.js';

/** A document state as the undo stack describes it; see `DrawingApp._savedDocument`. */
interface DocumentMark {
  top: HistoryEntry | null;
  trimmed: number;
  /** Which document this was: `DrawingApp._documentGeneration` when it was taken. */
  generation: number;
}

/** What stores a layer's saved blob: its pixel hash, and the canvas and revision it was stored from (see `getLayerRevision`). */
interface SavedLayerBlob {
  hash: string;
  patches?: SerializedLayer['patches'];
  blobRef: BlobRef;
  rev?: string | null;
  canvas?: HTMLCanvasElement;
}

/** Where a layer's pixels are stored. */
type StoredImage = Pick<SerializedPixelLayer, 'imageBlobRef' | 'patches'>;

/** The open project taken out of the app, and the document as it was then. */
interface LiveContents extends CopyContents {
  mark: DocumentMark;
}

/** What a layer's pixels were encoded to, by the layer's id. */
type CommittedImages = Map<string, { image: StoredImage; pixels: CommittedPixels }>;

/** A document that nothing stores, kept while another is to take its place, to go back to where that fails. */
interface KeptDocument {
  project: StorageProjectMeta;
  state: DrawingState;
  /** Its layers' pixels, once it was let go of to make room: their canvases are gone then. */
  images: { blobs: HeldBlobs; records: SerializedLayer[] } | null;
  history: HistoryEntry[];
  index: number;
  selection: Mask | null;
  counter: number;
  modified: boolean;
  saved: DocumentMark;
  generation: number;
  exported: DocumentMark | null;
  /** Typed text that isn't in the drawing yet. */
  text: ReturnType<DrawingCanvas['unplacedText']>;
  /** In Child Mode, what comes back as that ends. */
  beforeChild: { layer: string | null; symmetry: { settings: SymmetrySettings; last: SymmetryMode | null } | null };
  /** The layout and view it was shown in. */
  isMobile: boolean;
  desktopLayersPanelOpen: boolean | null;
  viewport: View;
  viewportSize: { width: number; height: number } | null;
}

const MOBILE_ENTER_WIDTH = 768;
const MOBILE_EXIT_WIDTH = 800;
/** In CSS pixels: the largest phones have some 480, the smallest tablets 600. */
const PHONE_SIDE = 500;

const MAX_DOCUMENT_DIMENSION = MAX_DOCUMENT_SIDE;

/** What only looks at the drawing, or has nothing to do with it, and needn't wait for something long that is yet to be done to it; and Undo, which may call that off. */
const LOOKS: ReadonlySet<keyof DrawingContextValue> = new Set([
  'undo', 'drawSmall', 'getTransformValues', 'histogramBelow', 'showWithout', 'loadPalettes', 'loadUserTips', 'endShading', 'viewCommand', 'turnView',
] as const);

/** What sets how the next stroke is to be, or something beside the drawing: one that is still being laid has all it needs from its press. (`setTool` says for itself what it can do meanwhile.) */
const FOR_WHAT_IS_NEXT: ReadonlySet<keyof DrawingContextValue> = new Set([
  'setTool', 'setStrokeColor', 'setFillColor', 'setMaskColor', 'setColours', 'setSmudge', 'setLiquify', 'setGradient', 'holdGradient', 'setFillTolerance', 'setUseFill',
  'setBrush', 'setBrushSize', 'setBrushTip', 'setBrushInk', 'setBrushDynamics', 'setBrushJitter', 'setBrushScatter', 'setBrushColorDynamics', 'setBrushFade', 'setBrushTexture',
  'selectPreset', 'selectUserTip', 'setStampSize', 'setStabilizer', 'setSymmetry', 'toggleSymmetry', 'setGuides', 'toggleGuides', 'setGestures', 'toggleLayersPanel',
  'putPalettes', 'deletePalette', 'exportPalette', 'saveGradient', 'removeGradient',
] as const);

/** Keys without a character of their own by which something is done to the drawing. */
const ACTING_KEYS: ReadonlySet<string> = new Set(['Enter', 'Escape', 'Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']);

function checkDocumentSize(width: number, height: number) {
  if (!(width > 0 && height > 0 && width <= MAX_DOCUMENT_DIMENSION && height <= MAX_DOCUMENT_DIMENSION)) {
    throw new RangeError(`Document size ${width}\u00d7${height} is outside 1\u2013${MAX_DOCUMENT_DIMENSION} pixels`);
  }
}

/** Whether a drawing reaches a corner of its document in full, as one with a background does. */
function hasOpaqueCorner(image: HTMLCanvasElement): boolean {
  const { width: w, height: h } = image;
  const ctx = image.getContext('2d')!;
  return [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]].some(([x, y]) => ctx.getImageData(x, y, 1, 1).data[3] > 250);
}

const sizeOfData = (data: Blob | ArrayBuffer): number => (data instanceof Blob ? data.size : data.byteLength);

const NO_ROOM_FOR_PROJECT = 'There is no room for a new project. Delete projects or brushes you no longer need.';

/** Ctrl/Cmd+S. */
const isSaveKey = (e: KeyboardEvent): boolean => (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && letterOf(e) === 'S';

/**
 * The compact layout is chosen by width, with hysteresis around the
 * breakpoint, and on a phone always: held sideways it can be wider than that,
 * but is so low that the rail would show two tools. iPads get the desktop
 * layout.
 */
export function shouldUseMobileLayout(width: number, currentlyMobile: boolean, isPhone = false): boolean {
  return isPhone || (currentlyMobile ? width <= MOBILE_EXIT_WIDTH : width < MOBILE_ENTER_WIDTH);
}

/** Whether this is a phone: by finger, and by the shorter side of its screen, which neither turning it nor its keyboard changes. */
function isPhone(): boolean {
  const side = Math.min(screen.width, screen.height);
  return side > 0 && side <= PHONE_SIDE && window.matchMedia?.('(pointer: coarse)').matches === true;
}

type CropRecord = Extract<ProjectHistoryRecord['entry'], { type: 'crop' }>;

/** Keep the same record identity and blob references on save and on reload. */
function savedHistoryRecord({ index, entryKey, entry, ...rest }: ProjectHistoryRecord) {
  return { index, entryKey, blobRefs: historyRecordBlobRefs({ index, entry, ...rest }), crop: entry?.type === 'crop' ? entry : undefined };
}

/** The blobs a stored history record points at; for a malformed one, every `blobRef` found in it. */
function historyRecordBlobRefs(record: ProjectHistoryRecord): BlobRef[] {
  const refs = new Set<BlobRef>();
  try {
    collectBlobRefsFromEntry(record.entry, refs);
  } catch {
    const visit = (value: unknown, depth: number) => {
      if (!value || typeof value !== 'object' || depth > 4) return;
      for (const [key, child] of Object.entries(value)) {
        if (key === 'blobRef' && typeof child === 'string') refs.add(child as BlobRef);
        else visit(child, depth + 1);
      }
    };
    visit(record.entry, 0);
  }
  return [...refs].filter(ref => typeof ref === 'string' && ref !== '');
}

/** Largest .abr file read (bigger libraries exist, but not for a browser to hold twice over). */
const MAX_ABR_FILE_BYTES = 512 * 1024 * 1024;

/** What can be opened as a project of its own. */
type OpenedKind = Exclude<FileKind, 'brushes'>;

/** What takes a while of opening a file, before anything of it is stored: the rest is its project being opened. */
const READING_SHARE = 0.6;

const TRY_AGAIN = 'Try again in a moment';
const KEEP_FIRST = 'First keep or discard the changes on screen';

/** What is said where a new document couldn't be made. */
const noDocumentNotice = (err: unknown) => (
  err instanceof RangeError ? "Couldn't make a canvas that large." : "Couldn't make the document.");

@customElement('drawing-app')
export class DrawingApp extends LitElement {
  static override styles = css`
    :host {
      display: flex;
      flex-direction: column;
      /* Focus comes back here when text or a rename ends by key, which would
         ring the whole editor; the controls inside show their own focus. */
      outline: none;
      /* The document's border-box rule does not cross the shadow boundary, so
         set it here: safe-area padding must fit inside the 100% height. */
      box-sizing: border-box;
      width: 100%;
      height: 100%;
      /* Keep the UI clear of the status bar and home indicator when installed
         to the home screen (viewport-fit=cover). */
      padding-top: env(safe-area-inset-top);
      padding-left: env(safe-area-inset-left);
      padding-right: env(safe-area-inset-right);
      background: #1e1e1e;
      font-family: system-ui, -apple-system, sans-serif;
      position: relative;
    }

    /* The mobile toolbar and layers panel pad their own bottom inset. */
    :host(:not([mobile])) {
      padding-bottom: env(safe-area-inset-bottom);
    }

    /* The layout lives here too, so a host page's own display rule on the
       element (display: block is common) can't undo it. */
    .app {
      position: relative;
      display: flex;
      flex-direction: column;
      flex: 1;
      width: 100%;
      height: 100%;
      min-height: 0;
      /* A stroke begun a little beside the canvas would select the text of bar
         and rail, and from then on each press on the canvas drag that about. */
      user-select: none;
      -webkit-user-select: none;
    }

    /* What is there to be read can still be copied. */
    .read-only,
    .notices span,
    .app > :is(confirm-dialog, new-project-dialog, resize-image-dialog, resize-canvas-dialog, export-dialog, save-file-dialog, open-file-dialog, storage-dialog, time-lapse-dialog) {
      user-select: text;
      -webkit-user-select: text;
    }

    .main-area {
      display: flex;
      flex: 1;
      min-height: 0;
      position: relative;
    }

    /* Inside the editor, so an embedded one doesn't cover its host page. */
    .save-banner {
      box-sizing: border-box;
      /* Between the tools and the panel. */
      max-width: 30rem;
      padding: 6px 12px;
      border-radius: 6px;
      background: #8b2c2c;
      color: #fff;
      font-size: 13px;
      pointer-events: none;
    }

    .save-banner.actionable {
      display: flex;
      align-items: center;
      gap: 8px 10px;
      pointer-events: auto;
    }

    .save-actions {
      display: flex;
      flex: none;
      gap: 8px;
    }

    .save-banner button {
      padding: 4px 10px;
      border: none;
      border-radius: 4px;
      background: rgba(255, 255, 255, 0.2);
      color: #fff;
      font-size: 13px;
      cursor: pointer;
    }

    .save-error {
      color: #ff8a8a;
    }

    /* Another tab is editing this project, or there isn't the memory for it: not editable here. */
    .read-only {
      position: absolute;
      inset: 0;
      z-index: 50;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: safe center;
      gap: 12px;
      padding: 16px;
      overflow-y: auto;
      overscroll-behavior: contain;
      background: rgba(30, 30, 30, 0.72);
      color: #eee;
      font-size: 14px;
      text-align: center;
      overflow-wrap: anywhere;
    }

    /* Most openings are done before this shows, which would be a flash of dark. */
    .read-only.opening {
      animation: come-in 0.15s 0.25s backwards;
    }

    @keyframes come-in {
      from { opacity: 0; }
    }

    /* Round all that takes a file, while one is dragged over it. */
    .drop-frame {
      position: absolute;
      inset: 0;
      z-index: 70;
      display: flex;
      align-items: center;
      justify-content: center;
      border: 3px dashed #4a90d9;
      pointer-events: none;
    }

    .drop-frame span {
      padding: 10px 18px;
      border-radius: 8px;
      background: #4a90d9;
      color: #fff;
      font-size: 16px;
    }

    .notices {
      position: absolute;
      left: 50%;
      bottom: 16px;
      transform: translateX(-50%);
      z-index: 60;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 8px;
      width: max-content;
      max-width: calc(100% - 32px);
      pointer-events: none;
    }

    .notices > * {
      pointer-events: auto;
    }

    .notice {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 8px 12px;
      border-radius: 6px;
      background: rgba(30, 30, 30, 0.92);
      color: #eee;
      font-size: 13px;
    }

    /* A long file name without a space in it would push the buttons, and itself, off a phone's screen. */
    .notices span {
      min-width: 0;
      overflow-wrap: anywhere;
    }

    .notice .notice-action {
      padding: 4px 10px;
      border-radius: 4px;
      background: #4a90d9;
      font-size: 13px;
      white-space: nowrap;
    }

    /* One that wants an answer: wide rather than high, since it stands over the drawing until it has one; on a phone like the save banner. */
    .asking {
      box-sizing: border-box;
      max-width: 42rem;
    }

    .asking .notice-action {
      min-height: 32px;
      transition: opacity 0.15s;
    }

    /* Presses go through it: its buttons don't look as if they took one. */
    .telling.passes {
      pointer-events: none;
    }

    .telling.passes .notice-action {
      opacity: 0.4;
    }

    @media (pointer: coarse) {
      .asking .notice-action {
        min-height: 44px;
        padding: 0 16px;
      }
    }

    .notice button {
      border: none;
      background: none;
      color: inherit;
      font-size: 16px;
      cursor: pointer;
    }

    .read-only-actions {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 8px;
    }

    .read-only button {
      padding: 8px 18px;
      border: none;
      border-radius: 6px;
      background: #4a90d9;
      color: #fff;
      font-size: 14px;
      cursor: pointer;
    }

    .read-only .other-way {
      flex: none;
      min-height: 40px;
      border: 1px solid rgba(255, 255, 255, 0.45);
      /* (The toolbar shows through the overlay under a long list's end.) */
      background: #262626;
    }

    drawing-canvas {
      flex: 1;
    }

    /* The canvas with the editor of adjustments over its top right corner. */
    .canvas-area {
      position: relative;
      display: flex;
      flex: 1;
      min-width: 0;
      min-height: 0;
    }

    .right-sidebar {
      display: flex;
      flex-direction: column;
      overflow: hidden;
      height: 100%;
      width: 200px;
      border-left: 1px solid #444;
      background: #2c2c2c;
      transition: width 0.2s ease;
    }

    .right-sidebar.structured {
      width: 256px;
    }

    .right-sidebar.collapsed {
      width: 32px;
    }

    .right-sidebar layers-panel {
      flex: 1;
      min-height: 0;
    }

    /* ── Mobile layout ─────────────────────────── */
    :host([mobile]) {
      flex-direction: column;
    }

    /* The tools are along the bottom there, and a notice must not keep them from being pressed. */
    :host([mobile]) .notices {
      top: 12px;
      bottom: auto;
    }

    :host([mobile]) :is(.save-banner, .asking) {
      max-width: none;
      /* Its buttons below the text, where that would be squeezed beside them. */
      flex-wrap: wrap;
      justify-content: flex-end;
    }

    :host([mobile]) :is(.save-banner, .asking) span {
      flex: 1 1 11rem;
    }

    :host([mobile]) .save-banner button {
      min-height: 36px;
    }

    :host([mobile]) .main-area {
      flex-direction: column;
    }

    :host([mobile]) .main-area app-toolbar {
      order: 1;
    }
  `;

  private _layerCounter = 0;

  /** A new layer; a RangeError where the browser has no canvas for it. */
  private _createLayer(width: number, height: number, canvas = makeLayerCanvas(width, height)): PixelLayer {
    this._layerCounter++;
    return {
      id: generateUUID(),
      name: `Layer ${this._layerCounter}`,
      visible: true,
      opacity: 1.0,
      blendMode: 'normal' as BlendMode,
      alphaLocked: false,
      canvas,
    };
  }

  @state() private _state!: DrawingState;
  @state() private _canUndo = false;
  @state() private _canRedo = false;
  /** What is selected, as the canvas last reported it. */
  @state() private _selection: DrawingContextValue['selection'] = null;
  @state() private _selectionBusy = false;
  /** How much of the canvas its chip and a crop's buttons take at the side where the notices are, which stand clear of them; 0 without. */
  @state() private _edgeTaken = 0;
  @state() private _saving = false;
  /** The view as last reported by the canvas; provided on its own context, so pan and zoom don't re-render the app. */
  private _viewport: ViewportValue = { ...uprightView(1, 0, 0), viewportWidth: 800, viewportHeight: 600 };
  private _viewportProvider!: ContextProvider<typeof viewportContext>;
  @state() private _currentProject: StorageProjectMeta | null = null;
  @state() private _projectList: StorageProjectMeta[] = [];
  @state() private _isMobile = false;
  private _mobileObserver: ResizeObserver | null = null;

  @property({ attribute: false })
  storageBackend?: StorageBackend;

  /**
   * The page hosting this element owns the document: it loads it with
   * `openImage()`/`newDocument()`, reads it back with `exportImage()`, and
   * keeps it wherever it keeps documents. Embedded, the element:
   *
   * - stores its working state in memory unless `storageBackend` is given,
   *   so nothing is left behind in the browser's IndexedDB;
   * - hides project switching, creation, renaming and deletion;
   * - answers Save (the toolbar button and Ctrl/Cmd+S) with a `save-request`
   *   event instead of downloading a PNG.
   *
   * Read once, when the element connects, so set it before inserting the
   * element (the `embedded` attribute in markup does that).
   */
  @property({ type: Boolean, reflect: true })
  embedded = false;

  /**
   * Embedded, records how the drawing comes about, as the app does by itself,
   * for `showTimeLapse()` and `exportTimeLapse()`: the picture as it changes,
   * also what is painted over or deleted later. It is kept beside the document,
   * in memory unless `storageBackend` stores it (`timeLapses`). Nobody is told
   * of it here, so tell those who draw. Turned off, it goes no further; what
   * there is stays until `deleteTimeLapse()` or the document goes.
   */
  @property({ type: Boolean, attribute: 'record-time-lapse' })
  recordTimeLapse = false;

  @state() private _storageState: 'loading' | 'ready' | 'error' = 'loading';
  /** Opening storage waits on another window still on an older build. */
  @state() private _storageBlocked = false;
  /** Another window (a newer build) is upgrading storage: this one stores its work and steps aside. */
  @state() private _updateRequired = false;
  /** ...and has closed it: nothing is saved here any more, only a reload edits again. */
  @state() private _storageClosed = false;
  /** A newer build of the app is ready (`updateReady`): offered as a reload. */
  @state() private _updateReady = false;
  /** The offer was dismissed (the reload while hidden still happens). */
  @state() private _updateNoticeDismissed = false;
  /** Reloads the page (replaced in tests). */
  private _reload = () => location.reload();
  @state() private _storageError?: string;
  @state() private _backend?: StorageBackend;
  /** True when we created the backend ourselves (not caller-supplied). Only dispose what we own. */
  private _ownsBackend = false;
  /**
   * False when embedded on the in-memory backend we created: the host keeps
   * the document and nothing ever reads that copy back, so autosaving it would
   * only spend CPU and memory on every edit.
   */
  private _autosave = true;
  @state() private _projectService?: ProjectService;

  private _initPromise?: Promise<void>;
  private _resolveReady!: () => void;
  private _rejectReady!: (err: unknown) => void;
  /** Settles once storage is open and the first document is on the canvas. */
  private _ready = new Promise<void>((resolve, reject) => {
    this._resolveReady = resolve;
    this._rejectReady = reject;
  });
  private _resolveUsable!: () => void;
  /** Settles once a file can be opened: when `_ready` does, or as the first project waits for another tab's save. */
  private _usable = new Promise<void>(resolve => { this._resolveUsable = resolve; });
  /**
   * The document the host last saved, as the undo stack described it: the
   * entry on top (null: nothing applied) and how many entries the stack had
   * dropped at its cap by then. The document is modified exactly when the top
   * differs, so undoing back to the saved state reads as unmodified, or when
   * the saved state was the bottom of a stack that has since dropped entries,
   * which no amount of undoing returns to.
   */
  private _savedDocument: DocumentMark = { top: null, trimmed: 0, generation: 0 };
  /** Counts documents opened or replaced, so a mark from an earlier one is recognised. */
  private _documentGeneration = 0;
  /** The open drawing has or had more than plain layers, for which the layers panel is wider and its rows are smaller until another opens. */
  @state() private _structured = false;
  /** The document as `exportImage` last rendered it; what `markSaved()` records. */
  private _exportedDocument: DocumentMark | null = null;
  /** The document each exported Blob was rendered from, for `markSaved(blob)`. */
  private _exportMarks = new WeakMap<Blob, DocumentMark>();
  private _lastReportedModified = false;
  /** Serializes `openImage`/`newDocument`, which each replace the whole document, and the renders of `exportImage`. */
  private _documentReplacement: Promise<unknown> = Promise.resolve();

  /** Longest side of the project thumbnail stored with each save. */
  private static readonly THUMBNAIL_SIZE = 256;
  /** Autosave waits at most this many debounce periods for a pointer gesture to end. */
  private static readonly MAX_SAVE_DEFERRALS = 20;
  private static readonly NON_TEXT_INPUT_TYPES = new Set([
    'button',
    'checkbox',
    'color',
    'file',
    'hidden',
    'image',
    'radio',
    'range',
    'reset',
    'submit',
  ]);

  private _dirty = false;
  /** Ends the save loop's pause between saves early (set only while it sleeps). */
  private _wakeSaveSleep: (() => void) | null = null;
  private _saveTimer: ReturnType<typeof setTimeout> | null = null;
  private _savePromise: Promise<void> | null = null;
  private _saveRequested = false;
  // A caller awaiting a flush waits for the entire loop, including writes
  // requested while a previous snapshot was being saved.
  private _flushingSave = false;
  private _dirtyVersion = 0;
  /** Bumped by every `'work'` dirty mark: anything that can change layer pixels. */
  private _contentVersion = 0;
  /** `_contentVersion` as of the last save's snapshot; equal means no layer changed since. */
  private _savedContentVersion = -1;
  /** `_contentVersion` as last loaded or written to storage; differing means work only here. */
  private _storedContentVersion = 0;
  /** The undo stack's current entry as last stored (null for none), by identity. */
  private _storedHistoryTop: HistoryEntry | null = null;
  /** `_contentVersion` that the stored project thumbnail shows; null forces a new one. */
  private _savedThumbVersion: number | null = null;
  /** A drawing change is waiting to be saved, so the next save shows the saving indicator. */
  private _unsavedWork = false;
  /**
   * History entries already in storage for the current project, by entry
   * identity, with the record index each was stored under and the blobs it
   * owns, and what was stored of one whose lines may change (`_planHistorySave`).
   * A save writes only new entries and deletes only the ones that left
   * the undo stack, instead of re-encoding the whole history each time the
   * oldest entry is evicted or redo entries are discarded.
   */
  private _savedHistory = new Map<HistoryEntry, { index: number; entryKey?: string; blobRefs: BlobRef[]; crop?: CropRecord }>();
  /** Record index for the next stored history entry; only grows, so stored order is stack order. */
  private _nextHistoryRecordIndex = 0;
  /** Storage may hold history this session knows nothing about; the next save replaces all of it. */
  private _historyNeedsRewrite = false;
  /**
   * Content hash and stored blob of each layer as of the last save, by layer
   * id. Autosave runs after every edit but usually only one layer changed, so
   * the others keep their stored PNG instead of being re-encoded.
   */
  private _savedLayerBlobs = new Map<string, SavedLayerBlob>();
  /** The layers' masks as of the last save, by layer id, and their stored records, of which the next one keeps what is still so. */
  private _savedLayerMasks = new Map<string, SavedLayerMask>();
  /** The selection as of the last save and its stored record, which the next one keeps while that is still what is selected. */
  private _savedSelection: { mask: Mask; stored: SerializedMask } | null = null;
  /** Project the bookkeeping above describes; a save to any other project rewrites its history. */
  private _trackedProjectId: string | null = null;
  /** Bumped whenever the bookkeeping is reset for a newly loaded project. */
  private _trackingGeneration = 0;
  /**
   * Project loads in progress. While `_currentProject` already names the new
   * project but the canvas still holds the old one, a save would write the old
   * project's layers and history into the new one, so saves wait.
   */
  private _projectLoads = 0;
  /**
   * The layers panel's desktop open state while the mobile layout forces the
   * sheet closed, so a phone-width session never overwrites the saved setting.
   * Null when not in the mobile layout.
   */
  private _desktopLayersPanelOpen: boolean | null = null;

  /**
   * Whether the editor of adjustments is open; it shows the active layer, if
   * that is one. On a phone, where it takes much of the screen, it is closed
   * to begin with and opened for each.
   */
  @state() private _adjusting = true;
  private _desktopAdjusting: boolean | null = null;
  /** It was opened by key, so the icon that does that gets the focus back. */
  private _adjustingByKey = false;
  /** It is about to go, and had the focus. */
  private _editorLeaves = false;
  @query('adjustment-editor') private _adjustmentEditor!: AdjustmentEditor | null;
  /** In a window this low a sheet at the bottom would leave the drawing no room. */
  private _lowWindow = typeof window.matchMedia === 'function' ? window.matchMedia('(max-height: 500px)') : null;
  @state() private _isLow = this._lowWindow?.matches ?? false;
  private _onLowWindow = () => { this._isLow = this._lowWindow!.matches; };

  @query('drawing-canvas') canvas!: DrawingCanvas;
  /** The desktop's bar, and what has it in a sheet on the phone. */
  @query('tool-settings') private _toolSettings!: ToolSettings | null;
  @query('app-toolbar') private _toolbar!: AppToolbar | null;
  @query('layers-panel') private _layersPanel!: LayersPanel | null;
  @query('confirm-dialog') private _confirmDialog!: ConfirmDialog | null;
  @query('new-project-dialog') private _newProjectDialog!: NewProjectDialog | null;
  @query('resize-image-dialog') private _resizeImageDialog!: ResizeImageDialog | null;
  @query('resize-canvas-dialog') private _resizeCanvasDialog!: ResizeCanvasDialog | null;
  @query('export-dialog') private _exportDialog!: ExportDialog | null;
  @query('save-file-dialog') private _saveFileDialog!: SaveFileDialog | null;
  @query('open-file-dialog') private _openFileDialog!: OpenFileDialog | null;
  @query('time-lapse-dialog') private _timeLapseDialog!: TimeLapseDialog | null;
  @query('storage-dialog') private _storageDialog!: StorageDialog | null;
  @query('input[type=file]') private _filePicker!: HTMLInputElement | null;

  /** Asks the user in the editor's own dialog; false if it can't be shown (storage not ready). */
  private _confirm(options: ConfirmOptions): Promise<boolean> {
    // The question stands over that dialog, not one that comes up later over the question.
    this._openFileDialog?.showIfBusy();
    return this._confirmDialog?.show(options) ?? Promise.resolve(false);
  }

  /** Closes the questions open about this document unanswered (it went read-only or was replaced). */
  private _dismissDialogs() {
    this.canvas?.dismissResizeDialog();
    this._confirmDialog?.dismiss();
    this._exportDialog?.dismiss();
    this._dismissForms();
  }

  private get _forms(): (EditorDialog | null)[] {
    return [this._newProjectDialog, this._resizeImageDialog, this._resizeCanvasDialog, this._saveFileDialog, this._openFileDialog, this._timeLapseDialog, this._storageDialog];
  }

  /**
   * Closes the editor's forms: what they were filled in for is going away. Not
   * the one that shows a file being opened by that very opening, nor, where a
   * project came `in`, those that were opened while it was waited for. What
   * restores from a backup has nothing to do with the open project, and only
   * goes as storage closes.
   */
  private _dismissForms(isIn = false) {
    this._longWork.runWaiting();
    const fileDialog = this._openFileDialog, isApart = this._openingFile !== null || (fileDialog?.hasBackup && !this._updateRequired);
    for (const form of this._forms) {
      if (!form || (isApart && form === fileDialog) || (isIn && this._waitedDuring.get(form) === this._enterGeneration)) continue;
      form.dismiss();
    }
  }

  /** For forms that were opened while another tab's save was waited for: which opening (`_enterGeneration`) that was. */
  private _waitedDuring = new WeakMap<EditorDialog, number>();

  /** To be told as one is opened. */
  private _noteWait(form: EditorDialog) {
    if (this._opening) this._waitedDuring.set(form, this._enterGeneration);
    else this._waitedDuring.delete(form);
  }

  /** What is being done that takes long, as the sign over the canvas says. */
  @state() private _doing: string | null = null;
  /** Has that sign painted before it is done. */
  private _longWork = new LongWork(label => { this._doing = label; });

  /** `LongWork.soon` with what the app does itself: `label` null where a dialog is the sign. */
  private _soon<T>(label: string | null, work: () => T, size: number): T | Promise<T> {
    let isLate = false;
    const answer = this._longWork.soon(label, () => {
      const done = work();
      // Whatever has it done ahead of its time goes on at once.
      if (isLate) this._provider.setValue(this._buildContextValue());
      return done;
    }, size);
    isLate = true;
    return answer;
  }

  /** Does what finishes the work in progress on its way to something else, which of a group being turned takes long. */
  private _soonDone(label: string, work: () => void, size = 0) {
    void this._soon(label, work, size + (this.canvas?.unfinishedPixels ?? 0));
  }

  private get _pagePixels(): number { return this._state.documentWidth * this._state.documentHeight; }

  private _provider!: ContextProvider<typeof drawingContext>;

  constructor() {
    super();
    // whenReady() callers see the failure; nobody awaiting it is not an error.
    this._ready.catch(() => {});
    const { width, height } = FIRST_PAGE, layer = this._createLayer(width, height, createLayerCanvas(width, height));
    this._state = {
      ...freshTools(),
      stampImage: null,
      activeStampId: null,
      selectMode: 'new',
      gradientStop: 0,
      layers: [layer],
      activeLayerId: layer.id,
      ...NO_MASK_EDITED,
      layersPanelOpen: true,
      documentWidth: width,
      documentHeight: height,
    };
    this._provider = new ContextProvider(this, {
      context: drawingContext,
      initialValue: this._buildContextValue(),
    });
    this._viewportProvider = new ContextProvider(this, {
      context: viewportContext,
      initialValue: this._viewport,
    });
  }

  private _drawSmall: DrawingContextValue['drawSmall'] = (target, width, height) => this.canvas?.drawSmall?.(target, width, height);

  private _pixelLayer(id: string): PixelLayer | undefined {
    return this._state.layers.filter(isPixelLayer).find(layer => layer.id === id);
  }

  private _onBeforeUnload = (e: BeforeUnloadEvent) => {
    // Embedded, the working copy is in memory and the host owns the document;
    // the host decides whether leaving needs a prompt (from `modified`).
    if (this.embedded) return;
    // Work another tab took the project from under is only on this page.
    if (this._stranded) {
      e.preventDefault();
      return;
    }
    // Storage closed for an upgrade before the work could be stored.
    if (this._storageClosed) {
      if (this._hasUnsavedWork()) e.preventDefault();
      return;
    }
    // Shown read-only, another tab has the work (one handing it over still saves).
    if (!this._ownsProject(this._currentProject?.id ?? '')) return;
    // Commit any active float so the layer canvas includes the selection content.
    // A crop being set up isn't work to commit; it stays (Stay on the prompt),
    // and so does what a tool has left open, which the save has as it is.
    this.canvas?.finishWork({ keepCrop: true, keepOpen: true });
    this.canvas?.flushViewportChange?.();
    if (this._dirty) {
      // Start the async save — it may or may not complete before unload.
      const unsaved = this._hasUnsavedWork();
      this._flushPendingSave();
      // Show the browser's "Leave site?" dialog so the save has time to
      // finish, but only for real work: a pan/zoom or setting change alone
      // (restoreViewport after a load marks dirty) isn't worth a prompt.
      if (unsaved) e.preventDefault();
    }
    // Typed text that lies outside the selection is nowhere but here.
    if (this.canvas?.hasUnplacedText?.()) e.preventDefault();
  };

  /** Page going away (also fires where beforeunload doesn't, e.g. mobile): write at once. */
  private _onPageHide = () => {
    // It takes seconds, which there may not be; and so may the rest of a stroke.
    this._longWork.drop();
    this.canvas?.cutStroke();
    if (!this._ownsProject(this._currentProject?.id ?? '')) return;
    this.canvas?.finishWork({ keepCrop: true, keepOpen: true });
    this.canvas?.flushViewportChange?.();
    if (this._dirty) this._flushPendingSave();
    if (this._recorder?.hasWork) void this._storeRecording();
  };

  private _onVisibilityChange = () => {
    // Back in view, shown read-only: the other tab may have closed.
    if (!document.hidden && this._readOnly) void this._editHere(false);
    if (document.hidden) {
      // Commit any active float so the layer canvas includes the selection
      // content; a crop being set up, or work a tool has left open, stays for
      // the user's return.
      this.canvas?.finishWork({ keepCrop: true, keepOpen: true });
      // A coalesced wheel/pinch viewport change waits for a frame, and hidden
      // pages don't render frames.
      this.canvas?.flushViewportChange?.();
      // When the page is hidden (tab switch, close, refresh), flush immediately.
      // This fires before beforeunload and gives the save more time to complete.
      if (this._dirty) this._flushPendingSave();
      if (this._recorder?.hasWork) void this._storeRecording();
      // An update waiting: a good moment to reload into it.
      if (this._updateReady || this._storageClosed) void this._reloadWhileHidden();
    }
  };

  /** Cancel the debounce timer and start a save immediately. */
  private _flushPendingSave() {
    if (this._saveTimer) {
      clearTimeout(this._saveTimer);
      this._saveTimer = null;
    }
    void this._save(true);
  }

  /**
   * The last flush of an editor leaving the document, tried again a few times
   * if it fails: the 60 s retry doesn't run while detached, and nothing else
   * would store the work. A return resumes the ordinary retry.
   */
  private async _flushWhileDetached() {
    const id = this._currentProject?.id;
    await this._flushPendingSaveAndWait();
    let delay = DrawingApp.SAVE_RETRY_MIN / 2;
    for (let i = 0; i < 4; i++) {
      if (this.isConnected || !this._saveError || !this._dirty || !id || !this._canSaveProject(id)) return;
      await new Promise<void>(resolve => setTimeout(resolve, delay));
      delay *= 2;
      if (this.isConnected) return;
      await this._flushPendingSaveAndWait();
    }
  }

  /** Cancel debounce and await save completion, including any in-flight save. */
  private async _flushPendingSaveAndWait() {
    if (this._saveTimer) {
      clearTimeout(this._saveTimer);
      this._saveTimer = null;
    }
    await this._save(true);
  }

  /** Stores all there is as the project is left: what is still to be recorded, the drawing, and of its recording what no save has taken along. */
  private async _storeBeforeLeaving() {
    if (this._recorder) await this._recorder.settle();
    if (this._savePromise || this._dirty) await this._flushPendingSaveAndWait();
    if (this._recorder?.hasWork) await this._storeTimeLapse();
  }

  /** The same for the recording alone, where the drawing can't wait for that: its last save is in, or on its way. */
  private async _storeRecording() {
    await this._recorder?.settle();
    await this._savesDone();
    if (this._recorder?.hasWork) await this._storeTimeLapse();
  }

  /**
   * Schedule an autosave. `kind` says what changed: `'work'` is a change to the
   * drawing itself (pixels, layers, history, document size) and shows the
   * saving indicator; `'setting'` (tool, colour, brush, panel state) and
   * `'viewport'` (pan/zoom) are saved quietly.
   */
  private _markDirty(kind: 'work' | 'setting' | 'viewport' = 'work') {
    // Only 'work' can change layer pixels (every pixel change lands in history,
    // whose history-change event marks 'work'); settings and viewport changes
    // let the next save reuse the stored layer blobs without reading them back.
    if (kind === 'work') this._contentVersion++;
    if (!this._autosave) return;
    if (kind === 'work') this._unsavedWork = true;
    this._dirty = true;
    this._dirtyVersion++;
    this._saveRequested = true;
    this._scheduleSave();
  }

  private _pixelEditInProgress() {
    return this.canvas?.isGestureActive?.() || this.canvas?.paintPending;
  }

  /**
   * Debounce an autosave. A save reads back and encodes layers on the main
   * thread, so while a pointer gesture is in progress it waits for the gesture
   * to end rather than stalling the stroke — up to a bound, so a pointer whose
   * pointerup never arrived can't hold saving off indefinitely.
   */
  private _scheduleSave(deferrals = 0) {
    if (this._saveTimer) clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => {
      this._saveTimer = null;
      // (Nor does it do without its sign what is just about to be done.)
      if (deferrals < DrawingApp.MAX_SAVE_DEFERRALS && (this._pixelEditInProgress() || this._longWork.waiting)) {
        this._scheduleSave(deferrals + 1);
        return;
      }
      void this._save();
    }, 500);
  }

  /** Whether this tab may save the project now (backend open, not stranded/gone/deleting, lock held for its content). */
  private _canSaveProject(id: string): boolean {
    return !!this._backend && !this._storageClosed && id !== this._unsavableProjectId && id !== this._deletingProject
      && !this._projectGone && this._ownsProject(id)
      && this._projectLock === this._contentLock;
  }

  /** Tries a failed save again after a pause that doubles up to a minute. */
  private _scheduleSaveRetry() {
    // A detached editor retries when it is back (connectedCallback).
    if (this._saveRetryTimer || !this._autosave || !this.isConnected) return;
    const delay = this._saveRetryDelay;
    this._saveRetryDelay = Math.min(delay * 2, DrawingApp.SAVE_RETRY_MAX);
    this._saveRetryTimer = setTimeout(() => {
      this._saveRetryTimer = null;
      const id = this._currentProject?.id;
      // Saving isn't possible (lock lost, project gone or unsavable): the
      // stranded/gone screens say so, and a retry would only return early.
      if (!this._dirty || !id || this._stranded || !this._canSaveProject(id)) {
        this._clearSaveError();
        return;
      }
      if (this._projectLoads > 0) { this._scheduleSaveRetry(); return; }
      if (!this._saveTimer && !this._savePromise) void this._save();
    }, delay);
  }

  private _cancelSaveRetry() {
    if (this._saveRetryTimer) clearTimeout(this._saveRetryTimer);
    this._saveRetryTimer = null;
    this._saveRetryDelay = DrawingApp.SAVE_RETRY_MIN;
  }

  private _clearSaveError() {
    this._saveError = false;
    this._lastSaveError = null;
    this._cancelSaveRetry();
  }

  /** Back online: a save that failed may work now, so try at once. */
  private _onOnline = () => this._retrySaveNow();

  /** Tries unsaved work again now (back online, space freed, or asked to). */
  private _retrySaveNow() {
    if (!this._dirty || !this._autosave || this._projectLoads > 0) return;
    this._cancelSaveRetry();
    if (!this._savePromise) this._scheduleSave();
  }

  /** The user's brush library, once storage is open (and the backend keeps one). */
  private _library?: BrushLibrary;
  private _userPresets() {
    return (this._library?.presets ?? []).map(toBrushPreset);
  }

  /** Loads the active brush's sampled tip, if it names one that isn't in memory, so strokes can paint with it. */
  private _syncTipImage() {
    const tip = this._state.brush.tip;
    const id = tip.shape === 'image' ? tip.imageId ?? null : null;
    // ensureTip shares a read under way and remembers a failed one until the library is loaded again, so asking on every update is cheap.
    // Also when it is loaded already (by another editor): the library then holds it too.
    if (id) void this._library?.ensureTip(id);
  }

  /** Brush changes being stored, and what is restored from a backup: a reload for an update, or closing storage, waits for them. */
  private _brushOps = new Set<Promise<unknown>>();

  private _trackBrushOp<T>(op: Promise<T>): Promise<T> {
    const tracked = op.finally(() => this._brushOps.delete(tracked));
    this._brushOps.add(tracked);
    return tracked;
  }

  private async _brushStorageMessage(err: unknown): Promise<string> {
    if (!(err instanceof StorageQuotaError)) return 'Could not store the brush.';
    const bytes = this.embedded ? 0 : await this._keeper.total().catch(() => 0);
    return bytes === 0 ? 'There is no room to store brushes. Delete some projects or brushes to make room.'
      : `There is no room to store brushes. Time-lapses take ${formatFileSize(bytes)}: delete some under Time-lapse in the ${this._menuOfProjects} menu, or projects or brushes you no longer need.`;
  }

  /** Stores a sampled tip with a brush made on the current one, and selects it. Resolves to a message on failure. */
  private async _defineBrush(mask: TipMask, name: string): Promise<string | null> {
    const library = this._library;
    if (!library) return 'Custom brushes are not available here.';
    try {
      const [preset] = await this._trackBrushOp(library.add([{ name, mask, descriptor: this._state.brush }]));
      this._buildContextValue().selectPreset(preset.id);
      return null;
    } catch (err) {
      console.error('Could not define the brush:', err);
      return this._brushStorageMessage(err);
    }
  }

  /** Reads a Photoshop brush file and stores its brushes as a group named after the file. */
  private _importBrushFile(file: File, onProgress?: (fraction: number) => void): Promise<{ ok: boolean; message: string }> {
    // Tracked from the read on, so a reload or storage upgrade doesn't cut in while the file is parsed.
    return this._trackBrushOp(this._readAndStoreBrushFile(file, onProgress));
  }

  private async _readAndStoreBrushFile(file: File, onProgress?: (fraction: number) => void): Promise<{ ok: boolean; message: string }> {
    const library = this._library;
    if (!library) return { ok: false, message: 'Custom brushes are not available here.' };
    if (file.size > MAX_ABR_FILE_BYTES) return { ok: false, message: 'That file is too large to import.' };
    try {
      // Only an import needs the .abr reader, so it is loaded then, not with the app.
      const { planAbrImport, logUnmapped } = await this._loadPart(() => import('../engine/abr/to-brushes.js'), 'import brushes');
      const plan = await planAbrImport(await file.arrayBuffer(), { onProgress: onProgress && (f => onProgress(0.9 * f)) });
      const group = file.name.replace(/\.[^.]*$/, '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Imported brushes';
      await library.importBrushes({ group, tips: plan.tips, brushes: plan.brushes, patterns: plan.patterns });
      onProgress?.(1);
      logUnmapped(file.name, plan.unmapped);
      const n = plan.brushes.length;
      return {
        ok: true,
        message: `Imported ${n} brush${n === 1 ? '' : 'es'}${plan.skipped > 0 ? `, ${plan.skipped} skipped` : ''}`,
      };
    } catch (err) {
      if (err instanceof AbrParseError || err instanceof FileProblem) return { ok: false, message: err.message };
      if (err instanceof StorageQuotaError) return { ok: false, message: await this._brushStorageMessage(err) };
      console.error('Could not import the brushes:', err);
      return { ok: false, message: err instanceof DOMException && err.name === 'NotReadableError' ? 'That file could not be read.' : 'Could not import the brushes.' };
    }
  }

  private _updateBrush(partial: Partial<BrushDescriptor>) {
    this._state = {
      ...this._state,
      brush: { ...this._state.brush, ...partial },
      isPresetModified: true,
    };
    this._markDirty('setting');
  }

  private _updateSmudge(change: Partial<SmudgeSettings>) {
    this._state = { ...this._state, smudge: normalizeSmudge(change, this._state.smudge) };
    this._markDirty('setting');
  }

  private _updateLiquify(change: Partial<LiquifySettings>) {
    this._state = { ...this._state, liquify: normalizeLiquify(change, this._state.liquify) };
    this._markDirty('setting');
  }

  /** Changes some of the gradient's settings; `stop` is the chosen one of its stops from then on. */
  private _updateGradient(change: Partial<GradientSettings>, stop = this._state.gradientStop) {
    const gradient = normalizeGradient(change, this._state.gradient);
    this._state = { ...this._state, gradient, gradientStop: Math.max(0, Math.min(gradient.stops.length - 1, stop)) };
    this._markDirty('setting');
  }

  /** A control is held that sets the gradient, or a colour of it. */
  @state() private _gradientHeld = false;

  private _updateStampSize(size: number) {
    const stampSize = normalizeStampSize(size, this._state.stampSize);
    if (stampSize === this._state.stampSize) return;
    this._state = { ...this._state, stampSize };
    this._markDirty('setting');
  }

  /**
   * Work out how stored history must change to match `entries`: which stored
   * records to delete and which entries to append after them. Falls back to a
   * full rewrite when storage holds unknown history, or when the stored
   * entries no longer lead the stack in stored order (not expected, since the
   * stack only drops entries from either end or filters them in place).
   */
  private _planHistorySave(projectId: string, entries: HistoryEntry[]) {
    const saved = this._savedHistory;
    let rewrite = this._historyNeedsRewrite ||
      this._trackedProjectId !== projectId ||
      !this._backend?.history.updateEntries;
    if (!rewrite) {
      let lastIndex = -1;
      let sawUnsaved = false;
      for (const entry of entries) {
        const record = saved.get(entry);
        if (!record) {
          sawUnsaved = true;
        } else if (sawUnsaved || record.index <= lastIndex) {
          rewrite = true;
          break;
        } else {
          lastIndex = record.index;
        }
      }
    }
    if (rewrite) {
      return { rewrite, remove: [...saved], replace: [], add: entries, firstIndex: 0 };
    }
    const live = new Set(entries);
    // Undo and Redo of a change of the page leave on its entry where the lines
    // of guides and symmetry were just before. Only that is stored anew, in
    // the same place and under the same key: what stands by it, the marks of a
    // time-lapse too, goes by those. A host's store may add before it deletes,
    // as ours did, and would lose the step, so there it stays as it was.
    const replace = !this._ownsBackend ? [] : entries.flatMap((entry): { entry: HistoryEntry; record: ProjectHistoryRecord }[] => {
      const { index, entryKey, crop } = saved.get(entry) ?? {};
      if (entry.type !== 'crop' || !crop || (entry.guides === crop.guides && entry.symmetry === crop.symmetry)) return [];
      const lines = { ...(entry.symmetry ? { symmetry: entry.symmetry } : {}), ...(entry.guides ? { guides: entry.guides } : {}) };
      return [{ entry, record: { projectId, index: index!, ...(entryKey ? { entryKey } : {}), entry: { ...crop, ...lines } } }];
    });
    return {
      rewrite,
      replace,
      remove: [...saved].filter(([entry]) => !live.has(entry)),
      add: entries.filter(entry => !saved.has(entry)),
      firstIndex: this._nextHistoryRecordIndex,
    };
  }

  /** What images of `patch` steps were stored as. Whether that is still there `_savedHistory` knows. */
  private _storedImages = new WeakMap<ImageData, SerializedImageData>();

  /**
   * A tool that leaves its work open has another step after each press, of
   * which most images are those of the one before. What takes the place of a
   * step names what that has stored: no two steps may ever name the same, so
   * of two that have an image (what is kept and what was undone) one does:
   * each is given only once.
   */
  private _knownStepImages({ rewrite, remove }: ReturnType<DrawingApp['_planHistorySave']>) {
    const theirs = new Set(rewrite ? [] : remove.flatMap(([, saved]) => saved.blobRefs)), made = new Map<ImageData, SerializedImageData>();
    return {
      made,
      get: (image: ImageData) => {
        const stored = this._storedImages.get(image);
        return stored && theirs.delete(stored.blobRef) ? stored : undefined;
      },
      set: (image: ImageData, stored: SerializedImageData) => made.set(image, stored),
    };
  }

  /** Update the stored-history bookkeeping once a planned history save has been written. */
  private _recordSavedHistory(
    projectId: string,
    plan: ReturnType<DrawingApp['_planHistorySave']>,
    records: ProjectHistoryRecord[],
  ) {
    this._trackedProjectId = projectId;
    if (plan.rewrite) this._savedHistory.clear();
    for (const [entry] of plan.remove) this._savedHistory.delete(entry);
    for (const { entry, record } of plan.replace) this._savedHistory.set(entry, savedHistoryRecord(record));
    plan.add.forEach((entry, i) => this._savedHistory.set(entry, savedHistoryRecord(records[i])));
    this._nextHistoryRecordIndex = plan.firstIndex + plan.add.length;
    this._historyNeedsRewrite = false;
  }

  /** Reset stored-history and layer-blob bookkeeping to match a freshly loaded project. */
  private _trackLoadedProject(
    projectId: string | null,
    history: HistoryEntry[],
    records: ProjectHistoryRecord[],
    layerBlobs = new Map<string, SavedLayerBlob>(),
    dropped: ProjectHistoryRecord[] = [],
    historyIndex = history.length - 1,
  ) {
    this._trackedProjectId = projectId;
    this._trackingGeneration++;
    this._savedHistory = new Map(history.map((entry, i) => [entry, savedHistoryRecord(records[i])]));
    // Those of an older build have none: their place names them, as in `historyKeys`.
    records.forEach(({ entryKey, index }, i) => this._entryKeys.set(history[i], entryKey ?? `#${index}`));
    // Stored entries the load left off the stack (over the memory budget, or
    // undecodable) are tracked under stand-in keys that are never on it, so
    // the next save deletes just them, as entries that left the stack,
    // rather than rewriting every kept one. Removal goes by index, so that
    // needs every stored index to be a distinct number; else it rewrites.
    const all = [...records, ...dropped];
    const indices = new Set(all.map(r => r.index));
    const distinct = indices.size === all.length && all.every(r => Number.isSafeInteger(r.index));
    for (const record of distinct ? dropped : []) {
      this._savedHistory.set({ type: 'dropped' } as unknown as HistoryEntry, savedHistoryRecord(record));
    }
    this._nextHistoryRecordIndex = all.reduce((next, r) => Math.max(next, Number.isSafeInteger(r.index) ? r.index + 1 : next), 0);
    this._historyNeedsRewrite = !distinct && dropped.length > 0;
    // What was just decoded onto the layers is what is stored, as of the
    // revisions history now reports.
    this._savedLayerBlobs = new Map([...layerBlobs].map(([id, saved]) => {
      const layer = this._pixelLayer(id);
      return [id, { ...saved, rev: layer ? this.canvas?.getLayerRevision(id) ?? null : null, canvas: layer?.canvas }];
    }));
    this._savedLayerMasks = new Map();
    this._savedSelection = null;
    // The first save after a load always reads the layers back.
    this._savedContentVersion = -1;
    this._storedContentVersion = this._contentVersion;
    // The entry at the stored index (as a save records it), not the stack's
    // last: with redo entries stored, the top is below them.
    this._storedHistoryTop = historyIndex >= 0 ? history[historyIndex] ?? null : null;
    this._savedThumbVersion = null;
    // Restoring history during the load isn't a new edit to show as saving.
    this._unsavedWork = false;
  }

  /**
   * Make `meta` the current project and run `load` to bring its content in.
   * No save runs until the load finishes, since until then the canvas still
   * holds the previous project. Once loaded, it reads as unmodified. `load` is
   * given the signal that calls it off: another project is opened meanwhile,
   * or `signal` says so.
   *
   * `stored` says that it brings in what storage holds (`_loadProject`): if
   * that fails the project is never saved over, and for want of memory it
   * stays the open one, with a way to try again. A fresh document's failure is
   * rethrown, with a blank one open in its place, unless `hasWayBack`: then
   * nothing is done about either, as `_enterOrReturn` will. With `retry` it is
   * a document that only this tab has: whatever it fails for, it stays the
   * open one, and that is the way to try again.
   */
  private async _enterProject(
    meta: StorageProjectMeta, load: (signal: AbortSignal) => Promise<void>, stored = false,
    { signal, hasWayBack = false, retry }: { signal?: AbortSignal; hasWayBack?: boolean; retry?: () => void } = {},
  ) {
    this._longWork.runWaiting();
    const generation = ++this._enterGeneration;
    // Before anything is let go of: a history that is emptied undoes nothing.
    this._endRecorder();
    this._blankPage = null;
    // Another project was opened meanwhile: this one's load must not land,
    // nor wait any longer for another tab's save.
    const superseded = () => generation !== this._enterGeneration;
    this._enterAbort?.abort();
    this._openingMark?.end();
    this._openingMark = null;
    const abort = this._enterAbort = new AbortController();
    const cancel = () => abort.abort(signal!.reason);
    signal?.addEventListener('abort', cancel);
    if (signal?.aborted) cancel();
    let mark: OpeningMark | null = null;
    let loadError: unknown = null;
    let isIn = false;
    this._projectLoads++;
    this._keptElsewhere = false;
    this._stranded = false;
    this._keepError = '';
    this._overlayProjects = false;
    this._projectGone = false;
    this._noCanvas = false;
    this._retryOpen = null;
    // A failure of the last project's saves isn't this one's.
    this._saveFailed = false;
    this._clearSaveError();
    try {
      // Back in the page, storage may still be reopening.
      if (this._backendReopen) await this._backendReopen;
      if (superseded()) return;
      // Found upgraded by a newer build meanwhile: nothing can load here.
      if (this._storageClosed) {
        this._currentProject = meta;
        this._readOnly = true;
        return;
      }
      this._currentProject = meta;
      // Opened unasked (at a start, or in place of a deleted one): what shows
      // meanwhile, a blank page at first, isn't there to be drawn on. Somebody
      // who doesn't want to wait can choose another.
      if (!this._switching && !this._replacing) this._shutWhileOpening();
      // One tab edits a project at a time: in another's, it's only shown.
      if (!(await this._lockProject(meta.id))) this._readOnly = true;
      // A tab that had it (and didn't answer in time to hand it over) may
      // still be writing a save.
      else await this._saveSettled(meta.id, abort.signal);
      if (superseded()) return;
      let noCanvas = false;
      if (stored && !this.embedded && this._ownsProject(meta.id)) mark = this._openingMark = new OpeningMark(meta.id);
      try {
        abort.signal.throwIfAborted();
        await load(abort.signal);
        isIn = this._currentProject?.id === meta.id;
      } catch (err) {
        if (superseded()) return;
        if (hasWayBack) throw err;
        if (retry || (stored && err instanceof RangeError && this._currentProject?.id === meta.id)) {
          // It is all in storage (or kept here), only too much for this device
          // just now: nothing takes its place, and nothing is saved over it.
          console.error('No memory to open the project:', err);
          this._unsavableProjectId = meta.id;
          this._retryOpen = retry ?? (() => this._switchTo(meta.id));
          this._dirty = false;
          noCanvas = true;
        } else {
          // Nothing of a new project is stored, so nothing is at risk: carry
          // on in a blank document of the default size and report the failure.
          // Over a stored one, whatever is on the canvas is never saved.
          console.error(stored ? 'Failed to open the project:' : 'Could not make the document:', err);
          if (stored) {
            this._unsavableProjectId = meta.id;
          } else {
            loadError = err;
            if (!this.embedded) this._notice = noDocumentNotice(err);
          }
          try {
            await this._resetToFreshProject();
          } catch (freshErr) {
            console.error('Could not start a blank document:', freshErr);
            noCanvas = true;
          }
        }
      }
      if (superseded()) return;
      // A load that failed carries on in a new project, which is ours.
      const current = this._currentProject ?? meta;
      if (current.id !== meta.id) await this._lockProject(current.id);
      this._contentLock = this._projectLock;
      // Editable once its own content is in, if still ours (another tab may
      // have asked for it meanwhile).
      this._noCanvas = noCanvas;
      this._readOnly = noCanvas || !this._ownsProject(current.id) || (this._lockHandedOver !== null && this._lockHandedOver === this._projectLock);
    } finally {
      signal?.removeEventListener('abort', cancel);
      this._projectLoads--;
      if (!superseded()) this._opening = false;
      // It is on the screen some time after it is in, unless the editor has left the page.
      if (isIn && mark && !superseded() && this.isConnected) void Promise.resolve(this.canvas?.whenShown()).then(() => mark?.end());
      else mark?.end();
      // Saves wait for loads to end; one may have come due meanwhile.
      if (this._projectLoads === 0 && this._dirty && !this._saveTimer && !this._savePromise) this._scheduleSave();
      this._syncRecorder();
      if (!superseded()) this._blankPage = null;
      // Taken out of the page meanwhile, or even before this began: then what
      // it did there was for the project before, and nothing would let go of
      // this one, nor store what was drawn on it while an earlier load ended.
      if (this._detached && this._projectLoads === 0) this._storeAndLeave();
    }
    if (superseded()) return;
    // Another document is open, however it was reached (the host API, or the
    // project menu when standalone): it is the saved one, and marks taken of
    // the previous one no longer apply.
    this._markSaved();
    this._rememberTabProject();
    if (loadError) throw loadError;
  }

  /** That of the project being opened, until it is on the screen. */
  private _openingMark: OpeningMark | null = null;
  /** "Try again" of a project that there wasn't the memory to open. */
  private _retryOpen: (() => void) | null = null;

  /**
   * Opens `meta`, a project made for this, by `load`. If that fails, or
   * `signal` calls it off, the project open before comes back and this one is
   * deleted, and the error goes on. `goBack` brings that one's document in
   * where storage doesn't have it.
   */
  private async _enterOrReturn(
    meta: StorageProjectMeta, load: (signal: AbortSignal) => Promise<void>,
    { stored = false, signal, goBack }: { stored?: boolean; signal?: AbortSignal; goBack?: () => Promise<void> } = {},
  ) {
    const previous = this._currentProject;
    const entering = this._enterProject(meta, load, stored, { signal, hasWayBack: previous !== null });
    const generation = this._enterGeneration;
    try {
      await entering;
      // Called off because another opening took its place, which ends this one without an error.
      if (generation !== this._enterGeneration) signal?.throwIfAborted();
    } catch (err) {
      if (previous && generation !== this._enterGeneration) {
        await this._projectService!.deleteProject(meta.id).catch(() => {});
      } else if (previous) {
        // Input was blocked, but a press may have begun before the block applied.
        this.canvas?.cancelGesture();
        // As stored now, not as it is on screen: its lock was let go of for
        // the other's, and it may have had to make room.
        await (goBack ? goBack() : this._returnTo(previous))
          .catch(backErr => console.error('Could not return to the previous document:', backErr));
        if (this._currentProject?.id !== meta.id) await this._projectService!.deleteProject(meta.id).catch(() => {});
      }
      // Without one to go back to it is open, in a blank document.
      this._announceProjects();
      this._projectList = await this._backend!.projects.list().catch(() => this._projectList);
      throw err;
    }
  }

  /**
   * Opens `previous` again, which another project was to take the place of,
   * with what isn't stored of how it was being worked on: whether a mask is
   * edited, or the next stroke would go to the layer, and the frame of a crop.
   */
  private async _returnTo(previous: StorageProjectMeta) {
    const left = this._leftWork;
    await this._enterProject(previous, () => this._loadProject(previous.id), true);
    if (left?.project !== previous.id || this._currentProject?.id !== previous.id || this._readOnly || this._noCanvas) return;
    const { activeLayerId, editMask, maskAlone, maskColor, cropFrame } = left;
    this._state = { ...this._state, maskColor };
    if (editMask && activeLayerId === this._state.activeLayerId) this._editMask(activeLayerId, true, maskAlone);
    if (cropFrame) this.canvas?.setCropFrame(cropFrame);
  }

  /** Opens a project by the person's choice, once the open one is stored. */
  private _switchTo(id: string) {
    const request = ++this._switchRequest;
    const doSwitch = async () => {
      if (!(await this._beginSwitch(request))) return;
      const meta = this._projectList.find(p => p.id === id), open = this._currentProject;
      if (!meta) return;
      const previous = open && open.id !== id ? this._projectList.find(p => p.id === open.id) : undefined;
      await this._enterProject(meta, () => this._loadProject(id, previous), true);
    };
    doSwitch()
      .catch(err => console.error('Switch project failed:', err))
      .finally(() => this._endSwitch(request));
  }

  /** Those projects of `list` that a page died of when they were opened last, but for one that a tab has by now. */
  private async _leftOpenings(list: StorageProjectMeta[]): Promise<StorageProjectMeta[]> {
    const marked = this.embedded ? [] : list.filter(p => openingIsMarked(p.id));
    if (marked.length === 0) return marked;
    const { held = [] } = await Promise.resolve(this._locks?.query?.()).catch(() => null) ?? {};
    return marked.filter(p => !held.some(lock => lock.name === `ketchup-project:${p.id}`));
  }

  /** The first of `list` that may be opened without having been chosen. */
  private async _firstToOpen(list: StorageProjectMeta[]): Promise<StorageProjectMeta | null> {
    const left = await this._leftOpenings(list);
    return list.find(p => !left.includes(p)) ?? null;
  }

  /** Makes a project, for which recordings of other drawings give their room where storage is full, and that `of` the one it is a copy of at last. */
  private async _createProject(name: string, copy: { of: string; taken: Taken } | null = null): Promise<StorageProjectMeta> {
    const { projects } = this._backend!, taken = copy?.taken ?? new Taken();
    try {
      return await withRoom(() => projects.create({ name, thumbnailRef: null }), () => 0, bytes => this._keeper.giveRoom(bytes, copy?.of ?? null, taken).catch(this._onNoRoom));
    } finally {
      if (!copy) this._sayTaken(taken, 'the new project');
    }
  }

  /** Makes a project with a blank document, where there is none to open. */
  private async _enterNewProject(load = async () => {
    await this._resetToFreshProject();
    this.canvas?.resetView();
  }) {
    const name = freeProjectName(this._projectList.map(p => p.name));
    const meta = await this._createProject(name);
    this._projectList = [meta, ...this._projectList];
    try {
      await this._enterProject(meta, load);
    } finally {
      this._announceProjects();
    }
    this._markDirty();
  }

  /** The project this tab had open before a reload (standalone). */
  private _readTabProject(): string | null {
    try {
      return sessionStorage.getItem('ketchup-tab-project');
    } catch {
      return null;
    }
  }

  private _rememberTabProject() {
    if (this.embedded || !this._currentProject) return;
    try {
      sessionStorage.setItem('ketchup-tab-project', this._currentProject.id);
    } catch {
      // Without session storage, a reload opens the project saved last.
    }
  }

  /** Shown while another tab of the standalone app has this project open for editing. */
  @state() private _readOnly = false;
  /** "Use here" asked the tab editing the project to let go, and it is saving first. */
  @state() private _waitingForTab = false;
  /** The project this tab holds the edit lock for, and how to let it go. */
  private _projectLock: { id: string; release: () => void } | null = null;
  /** The project lock the canvas content was loaded (or kept) under: saves are made only under it. */
  private _contentLock: { id: string; release: () => void } | null = null;
  /** Counts lock requests: one granted after another was made is let go at once. */
  private _lockRequest = 0;
  /** Ends a lock request queued behind the tab holding the lock. */
  private _lockWait: AbortController | null = null;
  /** Settles once the project lock this tab asked for last is held, or let go of as the browser sees it. */
  private _lockAsked: Promise<unknown> = Promise.resolve();
  /** Tabs of the app asking each other to hand a project over. */
  private _tabs: BroadcastChannel | null = null;
  /** Another tab asked for the project while this one was taking it back after a hand-over. */
  private _handOverAgain = false;
  /** What those tabs' `release`s were tagged with, so each is answered with its own. */
  private _handOverAgainAsks: (string | undefined)[] = [];
  /** The `release` tags the hand-over under way answers (every tab asking during it). */
  private _handOverAsks: string[] = [];
  /** `release` tags already answered `kept`: asked again by them, the failing save isn't retried. */
  private _keptAsks = new Set<string>();
  /** Saving to hand the project to the tab that asked for it. */
  @state() private _handingOver = false;
  /** The lock that goes over so: what is still loading under it isn't editable as it comes in. */
  private _lockHandedOver: DrawingApp['_projectLock'] = null;
  /** The tab editing the project couldn't save, so it kept the project. */
  @state() private _keptElsewhere = false;
  /** "Use here" got no answer from the tab editing the project; taking it is the user's call. */
  @state() private _otherTabSilent = false;
  private _forceTakeOver: (() => void) | null = null;
  /** Settles when the `_editHere` under way ends (so a wait it is in can be cancelled and awaited). */
  private _claimEnd: Promise<void> | null = null;
  /** "Keep as new project" was chosen during the `_editHere` under way: it ends without loading. */
  private _claimCancelled = false;
  /** The `_editHere` under way is taking the lock from its holder (cancelling that would lose it for both tabs). */
  private _stealing = false;
  /** Not even a blank document could be made: the tab holds the lock but has no canvas content to edit. */
  @state() private _noCanvas = false;
  /** The read-only overlay lists projects to open instead (phone layout). */
  @state() private _overlayProjects = false;
  /** Another tab took the project before this one stored its latest work, which is still here. */
  @state() private _stranded = false;
  /** Another tab deleted the project this tab shows (with `_stranded`, work of it isn't stored). */
  @state() private _projectGone = false;
  /** A short message about something that happened to the project list or the open project. */
  @state() private _notice = '';
  /** A button in the notice that says `of`, for as long as that shows, and with `stays` after a press too. */
  private _noticeButton: { of: string; label: string; press: () => void; stays?: boolean } | null = null;
  /** Saving that work as a new project. */
  @state() private _keeping = false;
  /** Waiting for a project that opens unasked, or that another tab is still saving. */
  @state() private _opening = false;
  /**
   * From the click on another project (or a new one) until its load ends: the
   * canvas and shortcuts are inert and "Opening the project…" shows.
   */
  @state() private _switching = false;
  /** Counts clicks to open a project, so only the latest goes ahead. */
  private _switchRequest = 0;
  /** A project this tab is deleting: it isn't saved, and its going isn't "deleted in another tab". */
  private _deletingProject: string | null = null;
  /** `openImage`/`newDocument` is replacing the document: the canvas takes no input, nor shortcuts. */
  @state() private _replacing = false;

  /**
   * Starts opening a project from a click: the editor goes inert and any
   * gesture under way is cancelled, then pending work is saved. Resolves true
   * if this is still the latest request (otherwise a newer one carries on).
   * `dropText`: typed text that couldn't land goes unasked, with a project
   * being deleted.
   */
  private async _beginSwitch(request: number, dropText = false): Promise<boolean> {
    // A file being read or opened was for another moment, unless this is for it.
    if (request !== this._openingFile && !this._openFileDialog?.hasBackup) this._openFileDialog?.dismiss();
    this._longWork.runWaiting();
    this._switching = true;
    // What happened to the last project isn't news about the next.
    this._notice = '';
    // A press still down would otherwise leave half a stroke for the save.
    this.canvas?.cancelGesture();
    // (Not all of the state, which has the layers.)
    const { activeLayerId, editMask, maskAlone, maskColor } = this._state;
    this._leftWork = this._currentProject && { project: this._currentProject.id, activeLayerId, editMask, maskAlone, maskColor, cropFrame: this.canvas?.cropFrame ?? null };
    // What was asked for before this still comes of a selection being worked out.
    if (!dropText && this._selectionSettled) await this._selectionSettled;
    // Commit any float so the save captures the layer with
    // the float content (no hole from a pending selection lift).
    this.canvas?.finishWork({ final: dropText });
    await this._storeBeforeLeaving();
    // Unsaved work would be lost by going on: ask first.
    // Work held on screen after a lost lock stays: its own screen offers to keep or drop it.
    if (this._stranded) {
      this._endSwitch(request);
      return false;
    }
    const text = this.canvas?.hasUnplacedText?.() ?? false, isInCopy = this._copyHasAll;
    if (((this._hasUnsavedWork() && !isInCopy) || text) && request === this._switchRequest) {
      const discard = await this._confirm({
        message: text && (isInCopy || !this._hasUnsavedEdits())
          ? "The text you typed isn't in the drawing yet. Discard it?"
          : "Changes couldn't be saved \u2014 discard them?",
        confirmLabel: 'Discard',
        danger: true,
      });
      // Taken from this tab while asking: its own screen offers to keep them.
      if (!discard || this._stranded) {
        this._endSwitch(request);
        return false;
      }
      this.canvas?.discardText?.();
    }
    return request === this._switchRequest;
  }

  /** Settles when a selection being worked out is there, and what waited for it is done, so that a save has both; null if there is none. */
  private get _selectionSettled(): Promise<void> | null {
    return this.canvas?.selectionSettled?.() ?? null;
  }

  /** Ends the opening started by `_beginSwitch` that didn't reach a load (or whose load ended). */
  private _endSwitch(request: number) {
    if (request !== this._switchRequest) return;
    this._switching = false;
    this._leftWork = null;
  }
  /** How the project was being worked on that is being left, for the way back (`_returnTo`). */
  private _leftWork: Pick<DrawingState, 'activeLayerId' | 'editMask' | 'maskAlone' | 'maskColor'> & { project: string; cropFrame: CropRect | null } | null = null;
  /** Counts project openings: one that a later opening replaced does nothing more. */
  private _enterGeneration = 0;
  /** Ends the latest opening's wait for another tab's save. */
  private _enterAbort: AbortController | null = null;
  /** Taking the project up here: getting its lock, then loading it. */
  @state() private _claiming = false;
  /** The last save failed, so its work is only here. */
  private _saveFailed = false;
  /** Saves are failing: shown until one succeeds, retried meanwhile with a growing pause. */
  @state() private _saveError = false;
  private _lastSaveError: unknown = null;
  private _saveRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private _saveRetryDelay = DrawingApp.SAVE_RETRY_MIN;
  private static readonly SAVE_RETRY_MIN = 2000;
  private static readonly STEAL_WAIT = 2000;
  private static readonly REASK_WAIT = 500;
  private static readonly MAX_REASKS = 3;
  private static readonly SAVE_RETRY_MAX = 60000;
  /** Why the last "Keep as a new project" failed, shown over the kept work. */
  @state() private _keepError = '';

  private get _locks(): LockManager | null {
    // Embedded editors keep their own documents; without Web Locks every tab
    // edits, as before.
    return this.embedded ? null : (navigator as Navigator & { locks?: LockManager }).locks ?? null;
  }

  /** Edits in the drawing that storage doesn't have yet. */
  private _hasUnsavedEdits() {
    return (this._dirty && this._contentVersion !== this._storedContentVersion) || !!this.canvas?.paintPending;
  }

  /** What a file has that was downloaded or shared of the open project: leaving that loses nothing then, though storage hasn't got it. */
  private _copied: { project: string; version: number } | null = null;

  private get _copyHasAll(): boolean {
    return this._copied?.project === this._currentProject?.id && this._copied?.version === this._contentVersion && !this.canvas?.paintPending;
  }

  /** Those, or text being typed. (Not text put away, which would keep an editor out of the page from letting go of its project.) */
  private _hasUnsavedWork() {
    return this._hasUnsavedEdits() || !!this.canvas?.hasPendingText?.();
  }

  /** Whether this tab may write project `id`: it holds its lock, or nothing is locked. */
  private _ownsProject(id: string) {
    return !this._locks || this._projectLock?.id === id;
  }

  /**
   * Takes the edit lock for a project, letting go of any other; resolves
   * whether this tab has it. `try` takes it only if free, `wait` queues
   * behind the tab holding it, `steal` takes it from that tab.
   */
  private _lockProject(id: string, mode: 'try' | 'wait' | 'steal' = 'try'): Promise<boolean> {
    if (this._projectLock?.id === id) {
      this._cancelLockRequests();
      return Promise.resolve(true);
    }
    this._releaseProjectLock();
    const locks = this._locks;
    if (!locks) return Promise.resolve(true);
    this._listenToTabs();
    const request = this._lockRequest;
    let options: LockOptions = { ifAvailable: true };
    if (mode === 'steal') {
      options = { steal: true };
    } else if (mode === 'wait') {
      this._lockWait = new AbortController();
      options = { signal: this._lockWait.signal };
    }
    let held: { id: string; release: () => void } | null = null;
    let asked: Promise<unknown> = Promise.resolve();
    // Asked once this tab's previous request has let go of whatever it gave
    // up (a grant not yet returned, a lock just released): asking for the
    // same project before then would find this tab's own lock in the way.
    // A steal doesn't wait on a request that never lets go (a grant stuck
    // behind a frozen callback): the lock is taken from whoever holds it.
    const turn = mode === 'steal'
      ? Promise.race([this._lockAsked, new Promise<void>(r => setTimeout(r, DrawingApp.STEAL_WAIT))])
      : this._lockAsked;
    const result = turn.then(() => new Promise<boolean>(resolve => {
      // Another project was asked for while this one waited its turn.
      if (request !== this._lockRequest) {
        resolve(false);
        return;
      }
      asked = locks.request(`ketchup-project:${id}`, options, lock => {
        // Not free, or another project was asked for since: settled below,
        // once let go.
        if (!lock || request !== this._lockRequest) return undefined;
        resolve(true);
        // Other tabs still waiting for it ask this one now.
        this._tabs?.postMessage({ type: 'taken', id });
        // Held until let go (another project, or handed over).
        return new Promise<void>(release => {
          held = { id, release };
          this._projectLock = held;
        });
      });
      asked.then(() => resolve(false), () => {
        // No longer waited for; or taken by another tab whose "Use here"
        // this one didn't answer: show it, don't save, but keep any work not
        // yet stored for the user to keep as a new project.
        resolve(false);
        if (!held || this._projectLock !== held) return;
        this._projectLock = null;
        this._readOnly = true;
        // A float moved since the last save is work too: onto its layer.
        this.canvas?.finishWork({ keepCrop: true, final: true });
        this._stranded = this._hasUnsavedWork();
      });
    }));
    this._lockAsked = result.then(() => asked).catch(() => undefined);
    return result;
  }

  /** Makes lock requests still pending moot: a grant is let go at once, a wait ends. */
  private _cancelLockRequests() {
    this._lockRequest++;
    this._lockWait?.abort();
    this._lockWait = null;
  }

  private _releaseProjectLock() {
    this._cancelLockRequests();
    this._projectLock?.release();
    this._projectLock = null;
  }

  /** Until `_enterProject` ends. */
  private _shutWhileOpening() {
    this.canvas?.cancelGesture();
    this._readOnly = true;
    this._opening = true;
  }

  /** Waits for a save of project `id` that another tab still has under way, shown and not editable meanwhile. */
  private async _saveSettled(id: string, signal: AbortSignal) {
    const locks = this._locks;
    if (!locks) return;
    const name = `ketchup-save:${id}`;
    if (await locks.request(name, { ifAvailable: true }, lock => !!lock)) return;
    if (signal.aborted) return;
    this._shutWhileOpening();
    // Which is long enough for something else to be done.
    this._resolveUsable();
    // Ended early by opening another project.
    await locks.request(name, { signal }, () => undefined).catch(() => undefined);
  }

  private _listenToTabs() {
    if (this._tabs || typeof BroadcastChannel === 'undefined') return;
    this._tabs = new BroadcastChannel('ketchup-projects');
    this._tabs.addEventListener('message', (e: MessageEvent) => {
      const { type, id, ask } = e.data ?? {};
      // A request already answered `kept`, asked again: still kept (no second failing save).
      if (type === 'release' && typeof ask === 'string' && this._keptAsks.has(ask)) return;
      // Another tab wants to edit what this one is editing.
      if (type === 'release' && this._projectLock?.id === id) void this._handOver(id, ask);
      // Asked while this tab takes the project back after a hand-over: asked again once it has.
      else if (type === 'release' && this._handingOver && this._currentProject?.id === id) {
        this._handOverAgain = true;
        this._handOverAgainAsks.push(typeof ask === 'string' ? ask : undefined);
      }
      // Another tab created, renamed or deleted a project.
      else if (type === 'projects') void this._refreshProjects();
      // Another tab added or deleted custom brushes.
      else if (type === 'brushes') void this._library?.reload();
      // Let go of by a tab whose editor left the page: edit it here again,
      // if this tab is the one in view (a hidden tab tries for a free lock
      // when it comes into view, so a background tab doesn't take the
      // project from an editor that is only briefly out of its page).
      else if (type === 'free' && this._readOnly && !this._projectLock && this._currentProject?.id === id
        && !this._detached && document.visibilityState === 'visible') void this._editHere(false);
    });
  }

  /**
   * Whether another tab has a request for project `id`'s lock pending (given
   * a moment to show up, since it asks as it posts `release`). Assumed if the
   * browser can't say.
   */
  private async _projectWanted(id: string): Promise<boolean> {
    const query = this._locks?.query?.bind(this._locks);
    if (!query) return true;
    try {
      for (let i = 0; i < 6; i++) {
        const { pending = [] } = await query();
        if (pending.some(lock => lock.name === `ketchup-project:${id}`)) return true;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      return false;
    } catch {
      return true;
    }
  }

  /**
   * Deletes project `id` unless a tab other than this one holds its edit
   * lock; resolves whether it did. The lock is held through the delete, so
   * no tab can start editing it in between.
   */
  private async _deleteUnlessOpenElsewhere(id: string): Promise<boolean> {
    const locks = this._locks;
    const remove = async () => {
      await this._projectService!.deleteProject(id);
      forgetOpening(id);
      return true;
    };
    if (!locks || this._projectLock?.id === id) return remove();
    return locks.request(`ketchup-project:${id}`, { ifAvailable: true }, lock => (lock ? remove() : false));
  }

  private _lastSaveAnnounce = 0;
  private _saveAnnounceTimer: ReturnType<typeof setTimeout> | undefined;

  /**
   * After a save, other tabs' project lists (thumbnail, order) are stale. Tell
   * them at most once per 5 s, with a trailing announcement. Receiving a
   * `projects` message only reloads the list; it never announces.
   */
  private _announceSavedThrottled() {
    if (this.embedded || this._saveAnnounceTimer !== undefined) return;
    const wait = Math.max(0, this._lastSaveAnnounce + 5000 - Date.now());
    this._saveAnnounceTimer = setTimeout(() => {
      this._saveAnnounceTimer = undefined;
      this._lastSaveAnnounce = Date.now();
      this._announceProjects();
    }, wait);
  }

  /** Tells other tabs that the list of projects changed. */
  private _announceProjects() {
    this._tabs?.postMessage({ type: 'projects' });
  }

  /**
   * Reloads the project list after another tab changed it, so renames reach
   * the open project and its deletion is noticed.
   */
  private async _refreshProjects() {
    if (!this._backend) return;
    let list: StorageProjectMeta[];
    try {
      list = await this._backend.projects.list();
    } catch {
      return;
    }
    this._projectList = list;
    const current = this._currentProject;
    if (!current || this._projectLoads > 0 || this.embedded) return;
    const fresh = list.find(p => p.id === current.id);
    if (fresh) {
      if (fresh.name !== current.name) this._currentProject = { ...current, name: fresh.name };
    // A list read before this tab created the project may lack it.
    } else if (!(await Promise.resolve().then(() => this._backend?.projects.get(current.id)).catch(() => current))) {
      void this._onProjectGone(current.id);
    }
  }

  /**
   * The project shown was deleted (by another tab). Work not stored stays on
   * screen to keep as a new project; otherwise another project opens.
   */
  private async _onProjectGone(id: string) {
    if (this._currentProject?.id !== id || this._projectLoads > 0 || this._projectGone || this.embedded
      || this._deletingProject === id) return;
    // A float moved since the last save is work too: onto its layer.
    this.canvas?.finishWork({ keepCrop: true, final: true });
    this._projectGone = true;
    this._stranded = this._hasUnsavedWork();
    if (this._stranded) {
      this._readOnly = true;
      return;
    }
    await this._openAfterGone();
  }

  /** Opens a project in place of one that was deleted, and says so. */
  private async _openAfterGone(deletedName?: string) {
    const backend = this._backend;
    if (!backend) return;
    // What they are for goes with it (`_enterProject` spares some).
    this._dismissDialogs();
    const gone = deletedName ?? this._currentProject?.name ?? 'The project';
    const list = await backend.projects.list();
    this._projectList = list;
    this._notice = `"${gone}" was deleted in another tab.`;
    const next = await this._firstToOpen(list);
    if (next) await this._enterProject(next, () => this._loadProject(next.id), true);
    else await this._enterNewProject();
  }

  /**
   * Hands the project to the tab that asked: answers at once (that tab then
   * waits however long the save takes), stops edits here, saves, and lets
   * go. A save that fails keeps the project here, with its work. `ask` tags
   * the request, and every answer to it carries the tag.
   */
  private async _handOver(id: string, ask?: string) {
    this._tabs?.postMessage({ type: 'releasing', id, ask });
    this._longWork.runWaiting();
    if (!this._handingOver) this._handOverAsks = [];
    if (typeof ask === 'string') this._handOverAsks.push(ask);
    if (this._handingOver) return;
    this._handingOver = true;
    this._handOverAgain = false;
    this._handOverAgainAsks = [];
    // A yes/no question answered after the flush below would change the
    // document once it is stored (and let go of): answered no now. (A
    // dropped image's resize question stays, inert, unless it ends read-only.)
    this._confirmDialog?.dismiss();
    try {
      const held = this._lockHandedOver = this._projectLock;
      this._readOnly = true;
      if (this._selectionSettled) await this._selectionSettled;
      this.canvas?.finishWork({ keepCrop: true });
      await this._storeBeforeLeaving();
      if (!held || this._projectLock !== held) return;
      if (this._dirty && this._saveFailed) {
        this._readOnly = this._noCanvas || this._projectLoads > 0;
        for (const kept of this._handOverAsks) this._keptAsks.add(kept);
        // Only the latest few can still be asking.
        for (const old of this._keptAsks) if (this._keptAsks.size > 32) this._keptAsks.delete(old);
        this._tabs?.postMessage({ type: 'kept', id, asks: this._handOverAsks });
        return;
      }
      // The tab that asked may have given up meanwhile: no one waiting, so
      // stay editable rather than leave the project to no one (and say so:
      // one whose request just hadn't shown up yet asks again).
      if (!(await this._projectWanted(id))) {
        if (this._projectLock === held) {
          this._readOnly = this._noCanvas || this._projectLoads > 0;
          this._tabs?.postMessage({ type: 'stayed', id, asks: this._handOverAsks });
        }
        return;
      }
      if (this._projectLock !== held) return;
      // Only content loaded under this very lock, with no load or stranded
      // state since, may be made writable again below.
      const contentIsHeld = this._contentLock === held && this._projectLoads === 0 && !this._stranded;
      this._releaseProjectLock();
      // The tab that asked is first in line; if it gave up since the check,
      // nobody holds the project, so this tab takes it back (saved: nothing
      // to reload) unless it has moved on meanwhile, or left the page (where
      // it would hold the project for no one; a return reloads it).
      if (contentIsHeld && !this._projectLock && this._readOnly && this._currentProject?.id === id && !this._claiming
        && !this._detached && !this._updateRequired
        && await this._lockProject(id) && this._currentProject?.id === id) {
        // Left the page while the lock was asked for.
        if (this._detached) {
          this._releaseProjectLock();
          return;
        }
        this._contentLock = this._projectLock;
        this._readOnly = this._noCanvas;
      }
    } finally {
      this._handingOver = false;
      this._lockHandedOver = null;
      // Another tab asked while the project was being taken back.
      const again = this._handOverAgain;
      const againAsks = this._handOverAgainAsks;
      this._handOverAgain = false;
      this._handOverAgainAsks = [];
      // Gone read-only for good: a dialog left open would answer for a
      // document this tab no longer edits (`updated` leaves it to here).
      // So with typed text that couldn't land, which stayed till now in case
      // the project did too.
      if (this._readOnly) {
        this._dismissDialogs();
        this.canvas?.discardText?.();
      }
      // Every tab that asked is answered with its own tag (the first call
      // starts the hand-over, the rest join it).
      if (again && this._projectLock?.id === id) for (const ask of againAsks) void this._handOver(id, ask);
    }
  }

  /**
   * Edits the project shown read-only here, from what was last saved: if
   * free (the other tab closed, when this one comes back into view), or
   * (`takeOver`, "Use here") once the other tab has saved and let go.
   */
  private async _editHere(takeOver: boolean) {
    const meta = this._currentProject;
    if (!meta || !this._readOnly || this._projectLock || this._claiming || this._updateRequired) return;
    // Work kept from a take-over goes only by the user's choice (and work
    // not stored is kept, not reloaded away).
    if (!takeOver && (this._stranded || this._hasUnsavedWork())) {
      this._stranded = true;
      return;
    }
    this._claiming = true;
    this._claimCancelled = false;
    this._stealing = false;
    let claimEnd!: () => void;
    this._claimEnd = new Promise<void>(resolve => { claimEnd = resolve; });
    if (takeOver) this._keptElsewhere = false;
    try {
      // A save of this tab's from before it lost the project ends first
      // (it can't write now).
      if (this._savePromise) await this._savePromise;
      // Shown from the start, so "Opening…" doesn't flash before the wait.
      if (takeOver) this._waitingForTab = true;
      let got: boolean;
      try {
        got = await this._lockProject(meta.id);
      } catch (err) {
        this._waitingForTab = false;
        throw err;
      }
      if (!got && takeOver && this._currentProject?.id === meta.id && !this._claimCancelled) {
        try {
          got = await this._takeOver(meta.id);
        } finally {
          this._waitingForTab = false;
        }
      } else {
        this._waitingForTab = false;
      }
      // Keep was chosen meanwhile: a lock got stays (Keep moves it to the copy),
      // and nothing is reloaded over the work Keep is saving.
      if (!got || this._claimCancelled) return;
      // Back in the page, storage may still be reopening (and find it upgraded).
      if (this._backendReopen) await this._backendReopen;
      // Taken out of the page during the wait (its storage may be closed):
      // let go, and a return edits it again (`connectedCallback`).
      if (this._detached || this._updateRequired) {
        if (this._ownsProject(meta.id)) {
          this._releaseProjectLock();
          // The tab that handed it over may be showing it to no one's lock.
          this._announceFree(meta.id);
        }
        return;
      }
      // Opened as it is now (renamed meanwhile, say). Another project opened
      // meanwhile has its own lock; one got for this project but not loaded
      // under is let go.
      const current = this._currentProject;
      if (current?.id !== meta.id) {
        if (this._ownsProject(meta.id)) this._releaseProjectLock();
        return;
      }
      await this._enterProject(current, () => this._loadProject(current.id), true);
    } finally {
      this._stealing = false;
      this._claiming = false;
      claimEnd();
    }
  }

  /**
   * Asks the tab editing project `id` to save and let go, and waits until it
   * has (or has closed). If it doesn't answer within 2 s, it may be frozen
   * in the background or just busy (a long save, a dialog); if it answers
   * but hasn't let go 15 s later, its save may be stuck: either way the
   * user can take the lock from it (`_forceTakeOver`). Resolves false if its save failed: it
   * keeps the project, and that work.
   */
  private _takeOver(id: string): Promise<boolean> {
    const tabs = this._tabs;
    if (!tabs) {
      this._stealing = true;
      return this._lockProject(id, 'steal');
    }
    return new Promise<boolean>(resolve => {
      let stealing = false;
      let released = false;
      let offered = false;
      let reasks = 0;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let reask: ReturnType<typeof setTimeout> | undefined;
      // Tags this request: answers to an earlier one (or another tab's) are told apart.
      const ask = Math.random().toString(36).slice(2);
      // An answer for this request, or for every tab asking (no tags).
      const forThis = (data: { ask?: unknown; asks?: unknown }) => (data.ask === undefined && !Array.isArray(data.asks))
        || data.ask === ask || (Array.isArray(data.asks) && data.asks.includes(ask));
      const answered = () => {
        clearTimeout(timer);
        clearTimeout(reask);
        this._otherTabSilent = false;
        this._forceTakeOver = null;
      };
      const onMessage = (e: MessageEvent) => {
        if (e.data?.id !== id) return;
        if (e.data.type === 'releasing') {
          // Answered again whenever it is asked again: the 15 s run from the
          // first answer, and an offer already made stays. Taking it anyway
          // already, or an answer to another request: nothing to wait for.
          if (released || stealing || !forThis(e.data)) return;
          released = true;
          clearTimeout(timer);
          // Saving to let go; if that seems stuck, taking over is offered
          // again (a save it has under way still lands first).
          if (!offered) timer = setTimeout(offerTakeOver, 15000);
        }
        // The holder saw no request of this tab's pending (it may not have
        // shown up yet) and kept the project: asked again a few times, it
        // hands over, however long its save took.
        else if (e.data.type === 'stayed') {
          if (stealing || !forThis(e.data) || reasks >= DrawingApp.MAX_REASKS) return;
          reasks++;
          clearTimeout(reask);
          reask = setTimeout(() => tabs.postMessage({ type: 'release', id, ask }), DrawingApp.REASK_WAIT);
        }
        // Another tab asking at the same time got it (unless this one is
        // already taking it).
        else if (e.data.type === 'taken') { if (!stealing) this._cancelLockRequests(); }
        // Ends the wait below.
        else if (e.data.type === 'kept') {
          if (stealing || !forThis(e.data)) return;
          this._keptElsewhere = true;
          this._cancelLockRequests();
        }
      };
      const done = (got: boolean) => {
        answered();
        tabs.removeEventListener('message', onMessage);
        resolve(got);
      };
      tabs.addEventListener('message', onMessage);
      // Granted once the other tab lets go, or closes.
      void this._lockProject(id, 'wait').then(got => {
        if (!stealing) done(got);
      });
      const request = this._lockRequest;
      const offerTakeOver = () => {
        // Unless something else was asked for since (which ended the wait).
        if (request !== this._lockRequest) return;
        offered = true;
        this._otherTabSilent = true;
        this._forceTakeOver = () => {
          stealing = true;
          this._stealing = true;
          answered();
          void this._lockProject(id, 'steal').then(done);
        };
      };
      timer = setTimeout(offerTakeOver, 2000);
      tabs.postMessage({ type: 'release', id, ask });
    });
  }

  /**
   * Saves what this tab shows, taken over by another tab before its latest
   * work was stored, as a new project, and edits that.
   */
  private async _keepAsNewProject() {
    const from = this._currentProject;
    // Waiting for the other tab ("Use here without them"): that ends first.
    if (this._claiming && this._claimEnd) {
      // Not while it is taking the lock: letting go of that grant would cost
      // the other tab its lock without this one getting it.
      this._claimCancelled = true;
      if (!this._stealing) this._cancelLockRequests();
      await this._claimEnd;
    }
    if (!from || !this._backend || this._claiming || !this._stranded) {
      // A lock the cancelled claim got isn't needed.
      if (from && this._readOnly && this._projectLock?.id === from.id) this._releaseProjectLock();
      return;
    }
    this._claiming = true;
    this._keeping = true;
    this._keepError = '';
    // Puts the kept work back on screen, as it was, when the copy fails.
    let rollback: (() => void) | null = null;
    let kept = false;
    const taken = new Taken();
    try {
      // This tab's save under way when the project was taken finishes, and
      // may store the work after all.
      if (this._savePromise) await this._savePromise;
      if (!this._stranded) return;
      let meta: StorageProjectMeta;
      try {
        meta = await this._createProject(`${from.name} (copy)`, { of: from.id, taken });
        this._copyKept = { id: meta.id, from, taken };
      } catch (err) {
        this._keepError = err instanceof StorageQuotaError
          ? 'Storage is full, so the copy could not be saved.'
          : 'The copy could not be saved.';
        throw err;
      }
      // Back to showing the kept work if the copy can't be saved: nothing is
      // given up (stranded, read-only) until its content is stored.
      const priorGone = this._projectGone;
      const undo = () => {
        this._currentProject = from;
        this._projectGone = priorGone;
        this._releaseProjectLock();
        this._contentLock = null;
        this._clearSaveError();
        this._saveFailed = false;
        // The work is only on screen again: stranded, and not stored anywhere.
        this._stranded = true;
        this._storedContentVersion = -1;
        this._dirty = true;
        this._trackedProjectId = null;
        this._trackingGeneration++;
        this._rememberTabProject();
        void this._projectService?.deleteProject(meta.id).catch(() => undefined);
        void this._backend?.projects.list().then(list => { this._projectList = list; }).catch(() => undefined);
      };
      rollback = undo;
      if (!(await this._lockProject(meta.id))) {
        void this._projectService?.deleteProject(meta.id).catch(() => undefined);
        return;
      }
      this._contentLock = this._projectLock;
      await this._carryStamps(from.id, meta.id);
      await this._carrySwitch(from.id, meta.id);
      this._currentProject = meta;
      this._projectList = await this._backend.projects.list().catch(() => [meta, ...this._projectList]);
      // All of it goes to the new project: the whole history, and every
      // layer encoded afresh.
      this._trackedProjectId = null;
      this._trackingGeneration++;
      this._savedHistory = new Map();
      this._nextHistoryRecordIndex = 0;
      this._savedLayerBlobs = new Map();
      this._savedLayerMasks = new Map();
      this._savedSelection = null;
      this._savedContentVersion = -1;
      this._savedThumbVersion = null;
      this._projectGone = false;
      this._saveFailed = false;
      this._keepError = '';
      this._markDirty();
      await this._flushPendingSaveAndWait();
      // Judged by whether the content is stored, not by how the save ended
      // (a failure after the writes still left the copy holding the work).
      if (this._hasUnsavedWork()) {
        this._keepError = this._lastSaveError instanceof StorageQuotaError
          ? 'Storage is full, so the copy could not be saved.'
          : 'The copy could not be saved.';
        undo();
        return;
      }
      kept = true;
      this._stranded = false;
      this._readOnly = false;
      this._overlayProjects = false;
      this._rememberTabProject();
      this._announceProjects();
    } catch (err) {
      console.error('Could not keep the work as a new project:', err);
      // A lock taken for the copy (after a steal, the only one this tab has)
      // would leave "Use here without them" with nothing to do.
      if (rollback && !kept) {
        this._keepError ||= 'The copy could not be saved.';
        (rollback as () => void)();
      }
    } finally {
      this._copyKept = null;
      this._sayTaken(taken, 'the copy', `the time-lapse of ${quoted(from.name)}`);
      this._claiming = false;
      this._keeping = false;
      // A save refused while this ran isn't scheduled by anything else.
      if (this._dirty && this._autosave && !this._stranded) this._scheduleSave();
    }
  }

  /**
   * Whether this tab holds project `id`'s lock as the browser sees it, which
   * may be ahead of `_projectLock`. Called holding the project's save lock.
   */
  private async _holdsProjectLock(id: string): Promise<boolean> {
    const locks = this._locks;
    if (!locks) return true;
    if (this._projectLock?.id !== id) return false;
    if (!locks.query) return true;
    try {
      const { held = [] } = await locks.query();
      const me = held.find(lock => lock.name === `ketchup-save:${id}`)?.clientId;
      return !!me && held.some(lock => lock.name === `ketchup-project:${id}` && lock.clientId === me);
    } catch {
      return true;
    }
  }

  /** Runs a save's writes for project `id` holding its save lock (when there are locks). */
  private _holdingSaveLock<T>(id: string, write: () => Promise<T>): Promise<T> {
    const locks = this._locks;
    return locks ? locks.request(`ketchup-save:${id}`, {}, write) as Promise<T> : write();
  }

  /**
   * The open project as it is now, with what is in the works as committing it
   * would leave it, for where storage can't have it: embedded, where nothing
   * is stored. `mark` is the document as it was then.
   *
   * One layer is read and encoded after another, so that one page of pixels
   * is in memory beside the drawing, and those that storage has as they are
   * aren't read at all. If someone changes one that is still to be read, all
   * begins again, and those that are left then are read in one go. What goes
   * along of its recording is what there is of that at the same moment, once
   * all that can be is recorded.
   */
  private async _liveContents(choice: TimeLapseChoice = {}, signal?: AbortSignal): Promise<LiveContents> {
    const opening = this._enterGeneration, held = new HeldBlobs(), images: CommittedImages = new Map();
    if (choice.timeLapse) await this._recorder?.settle(Infinity);
    for (const inOneGo of [false, true]) {
      if (opening !== this._enterGeneration) throw new Error('Another document was opened meanwhile');
      signal?.throwIfAborted();
      const contents = await this._contentsNow(held, images, inOneGo, choice, signal);
      if (contents) return contents;
    }
    throw new Error('A layer changed while it was read');
  }

  /** `images` has what was encoded so far. Null if a layer changed before it was read, which `inOneGo` none can. */
  private async _contentsNow(
    held: HeldBlobs, images: CommittedImages, inOneGo: boolean, { timeLapse, keepsSwitch }: TimeLapseChoice, signal?: AbortSignal,
  ): Promise<LiveContents | null> {
    // All of this belongs together, so nothing is waited for in between.
    const picture = this._wholePicture(), recorder = timeLapse || keepsSwitch ? this._recorder : null;
    const recording = recorder?.isOpen ? { source: timeLapse ? recorder.source() : null, isOff: !!keepsSwitch && recorder.ownSwitch === false } : null;
    const { id, name, createdAt } = this._currentProject!, { brush, activePreset } = this._state;
    const layers = this.canvas.committedLayers(), state = this._stateRecord();
    const { selection } = this.canvas.getHistoryAsCommitted(), mark = this._markDocument(), version = this._contentVersion;
    const left = layers.flatMap(({ layer, pixels }) => (
      isPixelLayer(layer) && pixels && !images.get(layer.id)?.pixels.isCurrent() ? [{ layer, pixels, rev: this._pixelRevision(layer.id) }] : []));
    const read = inOneGo ? left.map(({ pixels }) => pixels.read()) : [];

    if (!inOneGo) {
      await Promise.all(left.map(async ({ layer, pixels }) => {
        const image = await this._knownImage(layer, held);
        if (image) images.set(layer.id, { image, pixels });
      }));
    }
    for (const { layer: { id, canvas }, pixels, rev } of left) {
      if (images.get(id)?.pixels === pixels) continue;
      if (!inOneGo && !pixels.isCurrent()) return null;
      images.set(id, { pixels, image: await this._encodedImage(canvas, rev, read.shift() ?? pixels.read(), held) });
    }
    const records: SerializedLayer[] = [];
    for (const { layer } of layers) {
      const mask = layer.mask && await serializeLayerMask(layer.mask, held);
      records.push({ ...serializeLayerMeta(layer), ...images.get(layer.id)?.image, ...(mask ? { mask } : {}) });
    }
    const thumbnail = await picture, { stamps, isWhole } = await this._stampsOf(id, held);
    return {
      mark, version,
      lacksStamps: !isWhole,
      contents: withoutUnnamed({
        meta: { id, name, createdAt, updatedAt: Date.now() },
        state: { ...state, layers: records, ...(selection ? { selection: await serializeMask(selection, held) } : {}) },
        stamps,
        thumbnailRef: thumbnail && await held.put(thumbnail),
        brushes: this._library ? await brushInUse({ brush, activePreset }, this._library, held) : noBrushes(),
        timeLapse: recorder && await timeLapseContents(() => {
          if (!recording) throw new Error('The recording couldn\'t be opened');
          return recording;
        }, held, { signal }),
        blobs: held.blobs,
      }),
    };
  }

  /** What the pixels of layers were encoded to here, by their canvas, and at which revision: a host exports again and again, and what goes to make room is often just exported. */
  private _encoded = new WeakMap<HTMLCanvasElement, { rev: string | null; blob: Blob }>();

  private async _encodedImage(canvas: HTMLCanvasElement, rev: string | null, pixels: ImageData, into: HeldBlobs): Promise<StoredImage> {
    const blob = await imageDataToBlob(pixels);
    this._encoded.set(canvas, { rev, blob });
    return { imageBlobRef: await into.put(blob) };
  }

  /** What there is of a layer's pixels as they are now, from the last time or in storage, put in `into`; null if it is of others or can't be read any more. */
  private async _knownImage({ id, canvas }: PixelLayer, into: HeldBlobs): Promise<StoredImage | null> {
    const rev = this._pixelRevision(id), encoded = this._encoded.get(canvas), saved = this._savedLayerBlobs.get(id);
    if (rev === null) return null;
    if (encoded?.rev === rev) return { imageBlobRef: await into.put(encoded.blob) };
    if (saved?.canvas !== canvas || saved.rev !== rev) return null;
    const { blobRef, patches = [] } = saved;
    try {
      const [image, ...rest] = await Promise.all([blobRef, ...patches.map(patch => patch.blobRef)]
        .map(async ref => into.put(await this._backend!.blobs.get(ref))));
      return { imageBlobRef: image, ...(patches.length ? { patches: patches.map((patch, i) => ({ ...patch, blobRef: rest[i] })) } : {}) };
    } catch {
      return null;
    }
  }

  /** The recent stamps of a project, put in `into`, but for any that can't be read, and whether those are all: such a one is only one to pick again. */
  private async _stampsOf(projectId: string, into: HeldBlobs): Promise<{ stamps: ProjectContents['stamps']; isWhole: boolean }> {
    const { stamps, blobs } = this._backend!, found: ProjectContents['stamps'] = [];
    let isWhole = true;
    const unread = (err: unknown) => {
      isWhole = false;
      console.warn('Could not take a recent stamp along:', err);
    };
    for (const { blobRef, createdAt } of await stamps.list(projectId).catch(err => { unread(err); return []; })) {
      await blobs.get(blobRef).then(async blob => found.push({ blobRef: await into.put(blob), createdAt }), unread);
    }
    return { stamps: found, isWhole };
  }

  /** A small picture of the whole page, with what is in the works, whatever the view shows; null where there can't be one. */
  private _wholePicture(): Promise<Blob | null> {
    try {
      return canvasToBlob(this.canvas.renderFlattened('#ffffff', undefined, DrawingApp.THUMBNAIL_SIZE)).catch(() => null);
    } catch (err) {
      console.warn('Could not make a small picture of the drawing:', err);
      return Promise.resolve(null);
    }
  }

  /**
   * The same for the lists of projects, made with each save: as quickly as the
   * navigator's. What floats is on no layer yet, so with `hasFloat` that is
   * merged first.
   */
  private async _renderThumbnail(hasFloat: boolean): Promise<Blob | null> {
    if (!this.canvas) return null;
    if (hasFloat) return this._wholePicture();
    const { documentWidth, documentHeight } = this._state;
    const scale = Math.min(1, DrawingApp.THUMBNAIL_SIZE / Math.max(documentWidth, documentHeight));
    const thumb = document.createElement('canvas');
    const width = thumb.width = Math.max(1, Math.round(documentWidth * scale));
    const height = thumb.height = Math.max(1, Math.round(documentHeight * scale));
    const ctx = thumb.getContext('2d', { willReadFrequently: true })!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    this.canvas.drawSmall(ctx, width, height);
    return canvasToBlob(thumb).finally(() => freeCanvas(thumb));
  }

  /** What is recorded of the project beside its layers, what is selected and history. */
  private _stateRecord(): Omit<StoredState, 'layers' | 'selection'> {
    const { documentWidth, documentHeight, activeLayerId, layersPanelOpen } = this._state;
    return {
      toolSettings: toolSettingsRecord(this._state),
      canvasWidth: documentWidth,
      canvasHeight: documentHeight,
      activeLayerId,
      ...(this._activeBeforeChild !== null ? { activeBeforeChild: this._activeBeforeChild } : {}),
      ...(this._symmetryBeforeChild ? { symmetryBeforeChild: this._symmetryBeforeChild.settings } : {}),
      layersPanelOpen: this._desktopLayersPanelOpen ?? layersPanelOpen,
      ...viewRecord(this.canvas?.getViewport({ toKeep: true }) ?? uprightView(1, 0, 0), this.canvas?.getViewportSize() ?? null),
    };
  }

  /**
   * The revision that a layer's pixels have now. The float's layer, whose
   * lift leaves a hole history doesn't know of, adds the float's key: the same
   * layer revision under the same float is the same stored pixels, so an
   * autosave of an unmoved huge float reads nothing back.
   */
  private _pixelRevision(id: string, float = this.canvas?.getFloatKey() ?? null): string | null {
    const rev = this.canvas?.getLayerRevision(id) ?? null;
    return float && !float.onMask && id === float.layerId && rev !== null ? `${rev}|float:${float.key}` : rev;
  }

  private async _save(flushing = false) {
    // (A stroke that is still being laid is stored as one that is drawn is: not yet.)
    if (flushing) this._longWork.runWaiting();
    else this._longWork.runSoon();
    if (flushing) this.canvas?.finishPendingFill?.();
    if (this._savePromise) {
      if (flushing) {
        this._flushingSave = true;
        // Cut the pause between saves short so this flush writes at once.
        this._wakeSaveSleep?.();
      }
      if (this._dirty) this._saveRequested = true;
      await this._savePromise;
      if (flushing && this._isSaveOwed) await this._flushPendingSaveAndWait();
      return;
    }
    if (!this._currentProject || !this._dirty || this._projectLoads > 0) return;
    const savingId = this._currentProject.id;
    // Only under the lock the content was loaded under: a tab holding a lock
    // it never loaded under (or took back without reloading) has stale content.
    if (!this._canSaveProject(savingId)) {
      // Nothing can retry it now: the banner would stay up for good.
      if (this._saveError) this._clearSaveError();
      return;
    }

    const enterGeneration = this._enterGeneration;
    this._flushingSave = flushing;
    /** How often there was too little room, and what recordings gave to make some. */
    let rounds = 0;
    const kept = this._copyKept?.id === savingId ? this._copyKept : null, taken = kept?.taken ?? new Taken();
    /** Saves, and says whether to do so anew, as there wasn't the room for it but is some now. */
    const save = async (): Promise<boolean> => {
      let size = 0;
      this._saveFailed = false;
      if (this._backendReopen) {
        await this._backendReopen;
        // Nothing can retry a save the project is no longer this tab's for.
        if (this._saveError && !this._canSaveProject(savingId)) this._clearSaveError();
      }
      // Snapshots retaken before a write gets in; counted per write, so a long
      // run of passes that each got stored never adds up to a failure.
      let restarts = 0;
      // Hands the write to a save-lock request made before encoding (a flush);
      // settled with null if the run ends without reaching the write.
      let proceedWrite: ((write: (() => Promise<boolean>) | null) => void) | null = null;
      try {
        // Only while this tab still has the project ("Use here anyway" in
        // another tab takes it; the writes below check again).
        while (this._currentProject?.id === savingId && this._dirty && this._projectLoads === 0
          && this._ownsProject(savingId) && this._projectLock === this._contentLock) {
          const projectId = savingId;
          const dirtyVersionAtSnapshot = this._dirtyVersion;
          const contentVersionAtSnapshot = this._contentVersion;
          // A gesture can leave layers mid-change (a move drag shifts the layer
          // and may restore it without a history entry), so a snapshot taken
          // during one is stored but not trusted as the saved content.
          let snapshotTrusted = !this._pixelEditInProgress();
          const saveStartTime = Date.now();
          this._saveRequested = false;
          // Only drawing changes show the indicator; tool and viewport changes
          // save quietly so the spinner doesn't flash on every tool switch.
          if (this._unsavedWork) {
            this._unsavedWork = false;
            this._saving = true;
          }

          // Synchronously snapshot all mutable data before any awaits.
          // Tool settings and dimensions must be captured here so they stay
          // consistent with the layer snapshots if the user edits mid-save.
          const snapshot = this._stateRecord();
          // Groups and adjustments are only what their records say, and a
          // mask never changes: another one takes its place.
          const layerMetas = this._state.layers.map(serializeLayerMeta);
          const pixelLayers = this._state.layers.filter(isPixelLayer);

          // A float is stored as committing it would leave things: merged into
          // its layer, and history with the entry that commit would push
          // (getHistoryAsCommitted), so stored layers and history agree even
          // if the page goes before the float is committed.
          const float = this.canvas?.getFloatKey() ?? null;
          // One on a mask leaves its layer's pixels as they are; one of pixels
          // may have masks go along, the layer's and its filters'.
          const floatMasks = float && this.canvas!.previewFloatMasks();
          const floatKey = float?.onMask ? null : float;
          const layerMasks = this._state.layers.map(layer => floatMasks?.get(layer.id) ?? layer.mask);
          // Only the viewport moved since the last save and every layer still has
          // its stored blob: skip the full-canvas readback and hashing.
          const reuseSaved = !float
            && contentVersionAtSnapshot === this._savedContentVersion
            && this._trackedProjectId === projectId
            && pixelLayers.every(l => this._savedLayerBlobs.has(l.id));
          const layerRevs = pixelLayers.map(l => this._pixelRevision(l.id, floatKey));
          // A layer whose revision is the one it was stored under, on the same
          // canvas, still holds the stored pixels: it needn't be read back, so
          // only the layers an edit touched are read and hashed.
          const layerCanvases = pixelLayers.map(l => l.canvas);
          const layerUnchanged = pixelLayers.map((l, i) => {
            const saved = this._savedLayerBlobs.get(l.id);
            return layerRevs[i] !== null && !!saved && saved.rev === layerRevs[i] && saved.canvas === l.canvas
              && this._trackedProjectId === projectId;
          });
          // The float's layer as its commit would leave it, read from a copy so
          // the live canvas is untouched. One that can't be had fails the save
          // rather than storing the layer with a hole.
          const readLayerWithFloat = (layerId: string): ImageData => {
            const preview = this.canvas?.previewFloatCommit() ?? null;
            if (!preview?.imageData || preview.layerId !== layerId) throw new Error(`Could not read the float on layer ${layerId}`);
            return preview.imageData;
          };
          const deltas = pixelLayers.map((layer, i) => {
            const saved = this._savedLayerBlobs.get(layer.id);
            if (!snapshotTrusted || reuseSaved || layerUnchanged[i] || floatKey?.layerId === layer.id ||
                this._trackedProjectId !== projectId || saved?.canvas !== layer.canvas || !saved.rev) return null;
            const regions = this.canvas?.getEditsSince?.(layer.id, saved.rev);
            const { width, height } = layer.canvas;
            const plan = regions && planLayerPatches(regions, saved.patches ?? [], width, height);
            if (!plan) return null;
            const ctx = layer.canvas.getContext('2d')!;
            return {
              retained: plan.retained,
              updates: plan.reads.map(r => ({ x: r.x, y: r.y, data: ctx.getImageData(r.x, r.y, r.w, r.h) })),
            };
          });
          const layerSnapshots = pixelLayers.map((l, i) => {
            const { id } = l, meta = layerMetas.find(m => m.id === id)!;
            if (reuseSaved || layerUnchanged[i] || deltas[i]) return { id, meta, imageData: null as ImageData | null };
            if (floatKey && id === floatKey.layerId) {
              return { id, meta, imageData: readLayerWithFloat(id) as ImageData | null };
            }
            const ctx = l.canvas.getContext('2d')!;
            const imageData = ctx.getImageData(0, 0, l.canvas.width, l.canvas.height);
            return { id, meta, imageData: imageData as ImageData | null };
          });
          // Hashing a large layer is a pause of its own, so outside a flush
          // (which has no time for the trip) it goes to a worker while the
          // stored state is read below. That takes the snapshot's pixels
          // along (read back just above, so nothing else holds them): they are
          // back in the snapshot by the time anything reads them.
          const layerHashJobs = layerSnapshots.map((snap, i): Promise<string> | string => {
            if (deltas[i]) return '';
            if (!snap.imageData) return this._savedLayerBlobs.get(snap.id)!.hash;
            // The float's merged pixels belong to the canvas's cached preview of its commit: they stay here.
            if (this._flushingSave || (floatKey && snap.id === floatKey.layerId)) return hashImageData(snap.imageData);
            return hashImageDataOffThread(snap.imageData).then(hashed => {
              snap.imageData = hashed.imageData;
              return hashed.hash;
            });
          });
          for (const job of layerHashJobs) if (typeof job !== 'string') job.catch(() => {});
          const savedSelection = this._trackedProjectId === projectId ? this._savedSelection : null;
          const savedMasks = this._trackedProjectId === projectId ? this._savedLayerMasks : new Map<string, SavedLayerMask>();
          // With a float, as its commit would leave the stack (redo entries
          // gone, its entry on top) and the selection; the next save after it
          // is committed, moved or dropped replaces that entry like any other
          // change. So with a slider still held, whose value is in the layers.
          const committed = float || this.canvas?.openStep ? this.canvas!.getHistoryAsCommitted() : null;
          const snapshotSelection = (committed ? committed.selection : this.canvas?.selection) ?? null;
          const historySnapshot = committed?.history ?? this.canvas?.getHistory() ?? [];
          const historyIndex = committed?.index ?? this.canvas?.getHistoryIndex() ?? -1;
          // The recording goes as far as this drawing does, never further.
          const recorder = this._recorder, recordedSteps = recorder?.standing();
          const trackingGeneration = this._trackingGeneration;
          // The lock this snapshot was taken under: one lost and taken again
          // since (the project reloaded) isn't it.
          const lockAtSnapshot = this._projectLock;
          const historyPlan = this._planHistorySave(projectId, historySnapshot);
          const stepImages = this._knownStepImages(historyPlan);
          const clearExistingHistory = historyPlan.rewrite;
          // The plan retains a prefix, then appends newly serialized entries.
          // Capture their identities alongside the pixels, before any awaits.
          const retainedKeys = historySnapshot.slice(0, historySnapshot.length - historyPlan.add.length)
            .map(entry => {
              const saved = this._savedHistory.get(entry)!;
              return saved.entryKey ?? saved.index;
            });

          // A flush (page going away) has little time: request the save lock
          // and check the browser's view of the project lock now, alongside
          // the reads and encoding below, instead of after them.
          let earlyWrite: Promise<boolean> | null = null;
          if (this._flushingSave) {
            const gate = new Promise<(() => Promise<boolean>) | null>(resolve => { proceedWrite = resolve; });
            earlyWrite = this._holdingSaveLock(projectId, async () => {
              if (this._locks && !(await this._holdsProjectLock(projectId))) return false;
              const write = await gate;
              return write ? write() : false;
            });
            earlyWrite.catch(() => {});
          }

          // Capture the preview at snapshot time and encode it in parallel
          // with storage. Only metadata needs it, so a slow thumbnail cannot
          // delay writing the drawing and undo.
          const renderThumbnail = () => this._renderThumbnail(float !== null).catch(() => null);
          let thumbnailPromise = float || contentVersionAtSnapshot !== this._savedThumbVersion ? renderThumbnail() : null;

          // Capture old blob refs before serializing new ones, so we can reclaim them after save.
          const blobs = this._backend!.blobs;
          const [oldState, oldProject, oldHistoryEntries] = await Promise.all([
            this._backend!.state.get(projectId),
            this._backend!.projects.get(projectId),
            clearExistingHistory ? this._backend!.history.getEntries(projectId) : Promise.resolve([]),
          ]);

          // Abort if the project was deleted (e.g. by another tab or a custom backend).
          // Writing state/history for a missing project creates orphaned data.
          if (!oldProject) {
            // Embedded, nothing takes the work elsewhere (`_onProjectGone`), so
            // it stays unsaved: a failed save, banner and all, like any other.
            if (this.embedded) throw new Error('The project is no longer in storage');
            // Nothing can retry it now: the banner would stay up for good.
            this._clearSaveError();
            void this._onProjectGone(projectId);
            break;
          }

          const layerHashes = await Promise.all(layerHashJobs);
          const oldStateRefs = oldState ? stateBlobRefs(oldState) : [];
          // With a backend that drops these fields, only this knows of their blobs.
          for (const stored of [savedSelection?.stored, ...[...savedMasks.values()].flatMap(saved => saved.stored.blocks)]) {
            if (stored?.blobRef) oldStateRefs.push(stored.blobRef);
          }
          const oldThumbRef = oldProject.thumbnailRef ?? null;

          if (!oldThumbRef && !thumbnailPromise) thumbnailPromise = renderThumbnail();

          // Track blob refs as they're created during serialization so partial
          // failures (e.g. quota hit on the Nth blob) can still be rolled back.
          const pendingBlobRefs: BlobRef[] = [];
          size = 0;
          let serializationFailed = false;
          const trackingBlobs: BlobStore = {
            get: (ref) => blobs.get(ref),
            delete: (ref) => blobs.delete(ref),
            deleteMany: (refs) => blobs.deleteMany(refs),
            gc: blobs.gc ? (activeRefs) => blobs.gc!(activeRefs) : undefined,
            putMany: blobs.putMany && (async data => {
              size += data.reduce((sum, blob) => sum + sizeOfData(blob), 0);
              const refs = await blobs.putMany!(data);
              if (serializationFailed) await blobs.deleteMany(refs).catch(() => {});
              else pendingBlobRefs.push(...refs);
              return refs;
            }),
            async put(data: Blob | ArrayBuffer): Promise<BlobRef> {
              size += sizeOfData(data);
              const ref = await blobs.put(data);
              if (serializationFailed) await blobs.delete(ref).catch(() => {});
              else pendingBlobRefs.push(ref);
              return ref;
            },
          };

          // Async serialization from snapshots (not live canvas).
          // Uses trackingBlobs so every blobs.put() is recorded.
          let serializedLayers: (SerializedPixelLayer | null)[];
          let serializedMasks: (SerializedLayerMask | undefined)[];
          let selection: SerializedMask | null;
          let serializedEntries: ProjectHistoryRecord[];
          let restart = false;
          try {
            // Like a layer, it keeps its record while it is the same and still stored.
            const selectionStored = savedSelection?.mask === snapshotSelection
              && oldState?.selection?.id === savedSelection?.stored.id
              && oldState?.selection?.blobRef === savedSelection?.stored.blobRef;
            const selectionJob = selectionStored ? savedSelection!.stored
              : snapshotSelection && serializeMask(snapshotSelection, trackingBlobs);
            const layerJobs = Promise.all(
              layerSnapshots.map(async (snap, i): Promise<SerializedPixelLayer | null> => {
                // Unchanged since the last save and still referenced by the
                // stored state: keep the stored PNG rather than re-encoding it.
                const saved = this._savedLayerBlobs.get(snap.id);
                const old = oldState?.layers.find(l => l.id === snap.id);
                const sameBase = saved && old?.imageBlobRef === saved.blobRef &&
                  (old.patches?.length ?? 0) === (saved.patches?.length ?? 0) &&
                  (old.patches ?? []).every((p, j) => p.blobRef === saved.patches?.[j].blobRef &&
                    p.x === saved.patches[j].x && p.y === saved.patches[j].y &&
                    p.width === saved.patches[j].width && p.height === saved.patches[j].height);
                const delta = deltas[i];
                if (sameBase && delta) {
                  const images = await serializeImages(delta.updates.map(p => p.data), trackingBlobs);
                  const patches = delta.retained.concat(delta.updates.map(({ x, y }, j) => ({ x, y, ...images[j] })));
                  return { ...snap.meta, imageBlobRef: saved.blobRef, patches };
                }
                if (!delta && sameBase && saved.hash === layerHashes[i]) {
                  return { ...snap.meta, imageBlobRef: saved.blobRef, patches: saved.patches, pixelHash: old.pixelHash };
                }
                let imageData = snap.imageData;
                if (!imageData) {
                  // Reused, but the stored state no longer references our blob
                  // (e.g. another tab saved this project): encode the live layer,
                  // if it is still as snapshotted, else (an edit, or the float
                  // moved or committed meanwhile) it wouldn't match the history
                  // snapshotted with it, so this run starts over.
                  const live = this._pixelLayer(snap.id)?.canvas;
                  if (!live) throw new Error(`Layer ${snap.id} disappeared during save`);
                  const floatNow = this.canvas?.getFloatKey() ?? null;
                  const same = live === layerCanvases[i] && (layerRevs[i] !== null
                    ? this._pixelRevision(snap.id, floatNow) === layerRevs[i]
                    : this._contentVersion === contentVersionAtSnapshot && (floatNow?.onMask || floatNow?.layerId !== snap.id));
                  if (!same) {
                    restart = true;
                    return null;
                  }
                  imageData = floatNow?.layerId === snap.id && !floatNow.onMask
                    ? readLayerWithFloat(snap.id)
                    : live.getContext('2d')!.getImageData(0, 0, live.width, live.height);
                  // Record the hash of what is actually stored, so a later save
                  // can't match the old hash and keep these different pixels.
                  layerHashes[i] = hashImageData(imageData);
                  snapshotTrusted = false;
                }
                return { ...await serializeLayerFromImageData(snap.meta, imageData, trackingBlobs), pixelHash: layerHashes[i] };
              }),
            );
            const maskJobs = Promise.all(layerMasks.map((mask, i) => {
              const { id } = layerMetas[i];
              return mask && serializeLayerMask(mask, trackingBlobs, savedMasks.get(id), oldState?.layers.find(l => l.id === id)?.mask);
            }));
            [serializedLayers, serializedMasks, selection] = await Promise.all([layerJobs, maskJobs, selectionJob]);

            serializedEntries = await Promise.all(
              historyPlan.add.map(async (entry, i) => ({
                projectId,
                index: historyPlan.firstIndex + i,
                entryKey: this._entryKey(entry),
                entry: await serializeHistoryEntry(entry, trackingBlobs, stepImages),
              })),
            );
          } catch (serializeErr) {
            // Sibling encodes can still finish after Promise.all rejects.
            serializationFailed = true;
            if (pendingBlobRefs.length > 0) {
              blobs.deleteMany(pendingBlobRefs).catch(() => {});
            }
            throw serializeErr;
          }
          if (restart) {
            // A layer changed while this run waited; snapshot again (a run
            // taken over by changes this often gives up and retries later).
            blobs.deleteMany(pendingBlobRefs).catch(() => {});
            (proceedWrite as ((write: null) => void) | null)?.(null);
            proceedWrite = null;
            if (++restarts > 3) throw new Error('The drawing kept changing during the save');
            continue;
          }
          const pixelRecords = serializedLayers as SerializedPixelLayer[];
          const layers = layerMetas.map((meta, i): SerializedLayer => {
            const mask = serializedMasks[i];
            return { ...(meta.kind ? meta : pixelRecords.find(l => l.id === meta.id)!), ...(mask ? { mask } : {}) };
          });

          const stateRecord: ProjectStateRecord = {
            ...snapshot,
            projectId,
            layers,
            ...(selection ? { selection } : {}),
            historyIndex,
            historyKeys: [...retainedKeys, ...serializedEntries.map(r => r.entryKey!)],
          };

          // Thumbnail and blob cleanup run holding the save lock too, so a tab
          // taking the project over (which waits for it) finds them done.
          const finishWrite = async () => {
            // Update project metadata (thumbnail failure is non-fatal for data integrity)
            let newThumbRef = oldThumbRef;
            try {
              const thumbnail = await thumbnailPromise;
              if (thumbnail) {
                newThumbRef = await blobs.put(thumbnail);
                await this._backend!.projects.update(projectId, { thumbnailRef: newThumbRef });
                if (this._currentProject?.id === projectId && this._trackingGeneration === trackingGeneration) {
                  this._savedThumbVersion = snapshotTrusted ? contentVersionAtSnapshot : null;
                }
              } else {
                await this._backend!.projects.update(projectId, {});
              }
            } catch {
              // Thumbnail/metadata update failed — state+history are already saved,
              // cursors already advanced. Stale thumbnail is cosmetic.
              // Clean up orphaned thumbnail blob if it was written but update failed.
              if (newThumbRef !== oldThumbRef && newThumbRef) {
                blobs.delete(newThumbRef).catch(() => {});
              }
            }

            // Reclaim superseded blob refs (layers + selection + thumbnail + replaced history).
            // Best-effort: state and history are already stored, so nothing
            // here (a malformed stored record, say) may fail the save.
            try {
              const newStateRefs = new Set(stateBlobRefs(stateRecord));
              const staleRefs: BlobRef[] = oldStateRefs.filter(r => !newStateRefs.has(r));
              if (oldThumbRef && oldThumbRef !== newThumbRef) {
                staleRefs.push(oldThumbRef);
              }
              // Entries that left the undo stack no longer need their blobs,
              // but for those that a step in their place has taken over.
              if (!clearExistingHistory) {
                const taken = new Set(serializedEntries.flatMap(historyRecordBlobRefs));
                for (const [, saved] of historyPlan.remove) staleRefs.push(...saved.blobRefs.filter(ref => !taken.has(ref)));
              }
              // When history is fully rewritten, the old entries' blobs are orphaned.
              if (clearExistingHistory && oldHistoryEntries.length > 0) {
                const oldHistoryRefs = new Set<BlobRef>();
                for (const h of oldHistoryEntries) collectBlobRefsFromEntry(h?.entry, oldHistoryRefs);
                const newHistoryRefs = new Set<BlobRef>();
                for (const h of serializedEntries) collectBlobRefsFromEntry(h.entry, newHistoryRefs);
                for (const ref of oldHistoryRefs) {
                  if (!newHistoryRefs.has(ref)) staleRefs.push(ref);
                }
              }
              if (staleRefs.length > 0) {
                blobs.deleteMany(staleRefs).catch(() => {/* best-effort cleanup */});
              }
            } catch (cleanupErr) {
              console.warn('Blob cleanup after save failed:', cleanupErr);
            }
          };

          // Written holding the project's save lock, which a tab taking the
          // project over waits for before it loads, and only if this tab
          // still holds the project as the browser sees it: one blocked by a
          // dialog may not know yet that "Use here anyway" took it, and the
          // tab that took it may have loaded already.
          const writeState = async () => {
            if (this._projectLock !== lockAtSnapshot || this._trackingGeneration !== trackingGeneration) return false;
            if (!earlyWrite && this._locks && !(await this._holdsProjectLock(projectId))) return false;
            // State and history are separate writes. On history failure undo
            // the state write before reclaiming its pixels. Storage closing
            // for an upgrade waits for both (`writeTogether`).
            const backend = this._backend!;
            const writeBoth = async () => {
              let stateWritten = false;
              try {
                await backend.state.save(stateRecord);
                stateWritten = true;
                if (clearExistingHistory) {
                  await backend.history.replaceAll(projectId, serializedEntries);
                } else if (historyPlan.remove.length > 0 || historyPlan.replace.length > 0 || serializedEntries.length > 0) {
                  const replaced = historyPlan.replace.map(({ record }) => record);
                  // _planHistorySave only plans an incremental save when updateEntries exists.
                  await backend.history.updateEntries!(
                    projectId,
                    [...historyPlan.remove.map(([, saved]) => saved.index), ...replaced.map(({ index }) => index)],
                    [...replaced, ...serializedEntries],
                  );
                }
              } catch (saveErr) {
                if (stateWritten) {
                  try {
                    if (oldState) await backend.state.save(oldState);
                    else await backend.state.delete(projectId);
                  } catch (rollbackErr) {
                    // The new state may still be live. Leave the blobs for
                    // reference-based garbage collection instead of deleting pixels.
                    console.error('Failed to restore state after save failure:', rollbackErr);
                    throw saveErr;
                  }
                }
                blobs.deleteMany(pendingBlobRefs).catch(() => {});
                throw saveErr;
              }
            };
            await (backend.writeTogether ? backend.writeTogether(writeBoth) : writeBoth());
            await finishWrite();
            await recorder?.store(recordedSteps);
            return true;
          };
          const wrote = earlyWrite
            ? (proceedWrite!(writeState), await earlyWrite)
            : await this._holdingSaveLock(projectId, writeState);
          if (!wrote) {
            blobs.deleteMany(pendingBlobRefs).catch(() => {});
            // A retry refused because the lock went: nothing will retry it, so
            // drop the banner; otherwise (reloaded meanwhile) try again.
            if (this._saveError) {
              if (this._canSaveProject(projectId)) this._scheduleSaveRetry();
              else this._clearSaveError();
            }
            break;
          }

          // Record what is now stored immediately after state+history succeed.
          // If thumbnail/metadata fails later (e.g. QuotaExceededError), the
          // next autosave won't re-append the same history entries.
          if (this._currentProject?.id === projectId && this._trackingGeneration === trackingGeneration) {
            this._recordSavedHistory(projectId, historyPlan, serializedEntries);
            for (const [image, stored] of stepImages.made) this._storedImages.set(image, stored);
            this._savedLayerBlobs = new Map(layerSnapshots.map((snap, i) => (
              [snap.id, {
                hash: layerHashes[i],
                blobRef: pixelRecords[i].imageBlobRef, patches: pixelRecords[i].patches,
                rev: snapshotTrusted ? layerRevs[i] : null,
                canvas: layerCanvases[i],
              }]
            )));
            this._savedLayerMasks = new Map(layerMetas.flatMap(({ id }, i): [string, SavedLayerMask][] => {
              const mask = layerMasks[i], stored = serializedMasks[i];
              return mask && stored ? [[id, { mask: mask.mask, stored }]] : [];
            }));
            this._savedSelection = snapshotSelection && selection && { mask: snapshotSelection, stored: selection };
            this._savedContentVersion = snapshotTrusted ? contentVersionAtSnapshot : -1;
            this._storedContentVersion = contentVersionAtSnapshot;
            this._storedHistoryTop = historySnapshot[historyIndex] ?? null;
          }

          // Mark clean only if no new edits landed while this save was in flight.
          if (this._currentProject?.id === projectId) {
            if (this._dirtyVersion === dirtyVersionAtSnapshot) {
              this._dirty = false;
            }
          }
          this._clearSaveError();
          restarts = 0;

          // Best-effort: the content is stored by now, so a failed listing
          // mustn't read as a failed save.
          await this._backend!.projects.list().then(list => { this._projectList = list; }).catch(() => undefined);
          this._announceSavedThrottled();
          if (!this._flushingSave) void this._keepStored('save');

          // Keep saves at least this far apart (and the indicator, when shown,
          // up long enough not to flash), but skip the delay when flushing
          // (beforeunload/visibilitychange) to avoid data loss on page close.
          if (!this._flushingSave) {
            const elapsed = Date.now() - saveStartTime;
            if (elapsed < 1500) {
              await new Promise<void>(resolve => {
                const done = () => {
                  clearTimeout(timer);
                  if (this._wakeSaveSleep === done) this._wakeSaveSleep = null;
                  resolve();
                };
                const timer = setTimeout(done, 1500 - elapsed);
                this._wakeSaveSleep = done;
              });
            }
          }

          if (!this._saveRequested || !this._dirty) {
            break;
          }
          // Edits landed during this save. Unless flushing, let the debounce
          // pick them up so the next save also waits out a stroke in progress.
          if (!this._flushingSave && this._pixelEditInProgress()) {
            this._scheduleSave();
            break;
          }
        }
      } catch (err) {
        // A project since replaced is no news about this one; storage closed
        // for an upgrade can't be retried (its overlay says so).
        if (this._currentProject?.id === savingId && this._enterGeneration === enterGeneration && !this._storageClosed) {
          if (err instanceof StorageQuotaError && await this._keeper.giveRoom(roomFor(size, rounds), kept?.from.id ?? savingId, taken).catch(this._onNoRoom)) return true;
          this._saveFailed = true;
          this._lastSaveError = err;
          this._saveError = true;
          // Full storage stays full until something is deleted: the banner
          // says so, and the next edit, a deleted project or "Try again"
          // retries, rather than a timer encoding everything again for nothing.
          if (!(err instanceof StorageQuotaError)) this._scheduleSaveRetry();
        }
        if (err instanceof StorageQuotaError) {
          console.error('Storage quota exceeded. Consider deleting old projects to free space.');
        } else {
          console.error('Save failed:', err);
        }
      } finally {
        (proceedWrite as ((write: null) => void) | null)?.(null);
        this._saving = false;
        // Taken mid-save, but the save got the work in after all.
        if (this._stranded && !this._hasUnsavedWork()) this._stranded = false;
      }
      return false;
    };
    this._savePromise = (async () => {
      while (await save()) rounds++;
      if (!kept) this._sayTaken(taken, 'your drawing');
    })();

    try {
      await this._savePromise;
    } finally {
      this._flushingSave = false;
      this._savePromise = null;
      if (this._isSaveOwed && !this._saveTimer) this._scheduleSave();
    }
  }

  /** A save that was asked for while another was under way, which didn't do it: that was for the project before, or for this one as it was before it was loaded anew. */
  private get _isSaveOwed(): boolean {
    return this._saveRequested && this._dirty && !this._saveFailed && !this._saveRetryTimer;
  }

  private _isTextEntryTarget(e: KeyboardEvent): boolean {
    for (const node of e.composedPath()) {
      // What the host page wraps the editor in (its own modal dialog, say)
      // isn't where the key was typed.
      if (node === this) break;
      if (!(node instanceof HTMLElement)) continue;
      if (node.isContentEditable) return true;
      if (node instanceof HTMLTextAreaElement) return true;
      if (node instanceof HTMLInputElement && !DrawingApp.NON_TEXT_INPUT_TYPES.has(node.type)) return true;
      // Modal dialogs (e.g. resize-dialog) should swallow shortcuts so
      // tool switches and undo/redo don't fire while the dialog is open, with
      // the focus on a tick box in it too.
      if (node instanceof HTMLDialogElement && node.open) return true;
    }
    return false;
  }

  /** Tells which keys are for what has the focus, and the canvas of Space. */
  private _focusOrigin = new FocusOrigin(this, e => this._takesSpace(e), held => this.canvas?.holdSpace?.(held));

  /** Whether Space is the canvas's, to pan with. While text is typed there it is a character, whatever was pressed since, unless a colour is being picked. */
  private _takesSpace(e: KeyboardEvent): boolean {
    const path = e.composedPath(), at = path.indexOf(this);
    return (at >= 0 || this._isStrayKey(e)) && this._viewTurns && !this._isTextEntryTarget(e) && (!(this.canvas.isTextEditing?.() || this.canvas.isTypingAhead) || this.canvas.isPicking)
      && !path.slice(0, Math.max(0, at)).some(node => node instanceof HTMLElement && node.matches('[role=menu]'));
  }

  private _onCropCommit(e: CustomEvent) {
    const { width, height, change } = e.detail;
    const { documentWidth, documentHeight } = this._state;
    this._applyDocumentDimensions(width, height, change && this._linesAfter(change, documentWidth, documentHeight));
    // Force Lit re-render by creating new layers array reference
    // (layer.canvas was mutated in-place by drawing-canvas commitCrop)
    this._state = { ...this._state, layers: [...this._state.layers] };
    this._markDirty();
    // The crop goes on with them at once.
    this._provider.setValue(this._buildContextValue());
  }

  /** Whether the document may be changed now: not read-only, handed over, or about to be another. */
  private get _imageEditable(): boolean {
    return !(this._readOnly || this._handingOver || this._switching || this._replacing);
  }

  /** Whether the page can be laid at another angle: a child would have no way back. */
  private get _viewTurns(): boolean {
    return !!this.canvas && this._imageEditable && !this._state.childMode;
  }

  /** These, and the colours painted with, are kept embedded for as long as the page is open: what this site stores is the host's to say. */
  @state() private _gestures = ALL_GESTURES;

  private _setGestures(change: Partial<GestureSettings>) {
    this._gestures = { ...this._gestures, ...change };
    if (!this.embedded) storeGestures(this._gestures);
  }

  /** Another tab has set something. (No key: all of it was cleared.) */
  private _onGestureSettings = (e: StorageEvent) => {
    if (!this.embedded && (e.key === null || e.key === GESTURES_KEY)) this._gestures = loadGestures();
  };

  @state() private _colours = NO_COLOUR_SETTINGS;

  private _setColours(change: Partial<ColourSettings>) {
    this._colours = { ...this._colours, ...change };
    if (!this.embedded) storeColourSettings(this._colours);
  }

  private _onColourSettings = (e: StorageEvent) => {
    if (!this.embedded && (e.key === null || e.key === COLOUR_SETTINGS_KEY)) this._colours = loadColourSettings();
  };

  /** The person's gradients. (Whether this is embedded is known only once it is in a page.) */
  private _gradients = new GradientShelf(() => this.isConnected && !this.embedded, () => this.requestUpdate());

  private _onGradientsStored = (e: StorageEvent) => {
    if (e.key === null || e.key === GRADIENTS_KEY) this._gradients.reread();
  };

  private _givePaletteStore!: (store: PaletteStore) => void;
  /** The person's palettes. They are read as the colours are first opened, embedded with the first document. */
  private _palettes = new PaletteShelf(new Promise(resolve => { this._givePaletteStore = resolve; }), isNews => {
    this.requestUpdate();
    if (isNews) this.dispatchEvent(new CustomEvent('palettes-change', { bubbles: true, composed: true }));
  });

  /** Another tab has changed one. */
  private _onPalettesStored = (e: StorageEvent) => {
    if (e.key === null || e.key.startsWith(PALETTE_KEY)) void this._palettes.reread();
  };

  /** Adds palettes under names that none has yet, and opens the first, whose name it gives, or why that couldn't be. */
  private async _addPalettes(found: readonly Pick<Palette, 'name' | 'colours'>[]): Promise<{ name: string } | { problem: string }> {
    await this._palettes.load();
    const added: Palette[] = [];
    for (const { name, colours } of found) added.push(newPalette(name, colours, [...this._palettes.list!, ...added]));
    const problem = await this._palettes.put(added);
    if (problem) return { problem };
    this._setColours({ palette: added[0].id });
    return added[0];
  }

  private _loadPaletteFile() {
    return this._loadPart(() => import('../files/palette-file.js'), 'import and export palettes');
  }

  private async _importPalettes(file: File): Promise<string> {
    try {
      if (await fileKind(file) === 'picture') return 'This is a picture. \u201cFrom a picture\u2026\u201d takes its colours.';
      const { readPaletteFile } = await this._loadPaletteFile();
      const { palettes, notes } = await readPaletteFile(file, nameOfFile(file)), added = await this._addPalettes(palettes);
      if ('problem' in added) return added.problem;
      return [`Imported ${palettes.length > 1 ? `${palettes.length} palettes` : `the palette ${quoted(added.name)} with ${countColours(palettes[0].colours.length)}`}.`, ...notes].join(' ');
    } catch (err) {
      return (asFileProblem(err) as FileProblem).message;
    }
  }

  private async _exportPalette(palette: Palette, format: 'gpl' | 'ase'): Promise<string | null> {
    try {
      const { aseOf, gplOf } = await this._loadPaletteFile();
      downloadFile(new File([format === 'gpl' ? gplOf(palette) : aseOf(palette)], `${exportFileBaseName(palette.name)}.${format}`, { type: 'application/octet-stream' }));
      return null;
    } catch (err) {
      return (asFileProblem(err) as FileProblem).message;
    }
  }

  /** Makes a palette of a picture's colours, or of those of the drawing as it is on screen. */
  private async _paletteFrom(picture: File | null): Promise<string> {
    try {
      const part = await this._loadPart(() => import('../engine/palette-from-picture.js'), 'take colours from a picture');
      const hexes = part.coloursOf(await (picture ? this._samplesOfPicture(picture, part) : this._samplesOfDrawing(part)));
      if (!hexes.length) return picture ? 'There is no colour in this picture.' : 'There is no colour in the drawing yet.';
      const name = picture ? nameOfFile(picture) : this._currentProject?.name ?? 'Drawing';
      const added = await this._addPalettes([{ name, colours: hexes.map(hex => ({ hex })) }]);
      return 'problem' in added ? added.problem : `${countColours(hexes.length)} from ${picture ? quoted(picture.name) : 'the drawing'}.`;
    } catch (err) {
      return (asFileProblem(err) as FileProblem).message;
    }
  }

  /**
   * Has `draw` draw the strips of a picture that are looked at, each at the
   * origin, bit by bit, and reads them back all at once, as each reading may
   * bring all that they are drawn from out of the graphics card. Null where it
   * isn't current any more.
   */
  private async _samplesOf(
    { samplesOf, stripsOf, STRIP }: typeof PaletteFromPicture, width: number, height: number, draw: (ctx: CanvasRenderingContext2D, strip: { top: number; rows: number }) => void,
    slices: Slices, isCurrent = () => true,
  ): Promise<Samples | null> {
    const strips = stripsOf(height), canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = strips.length * STRIP;
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new RangeError('There is no memory for the strips of a picture');
      for (const [i, strip] of strips.entries()) {
        await slices.pause();
        if (!isCurrent()) return null;
        ctx.save();
        ctx.translate(0, i * STRIP);
        draw(ctx, strip);
        ctx.restore();
      }
      return samplesOf(width, strips, ctx.getImageData(0, 0, width, canvas.height).data);
    } finally {
      freeCanvas(canvas);
    }
  }

  private async _samplesOfPicture(file: File, part: typeof PaletteFromPicture): Promise<Samples> {
    const { image, width, height, close } = await decodePictureFile(file);
    try {
      return (await this._samplesOf(part, width, height, (ctx, { top, rows }) => ctx.drawImage(image, 0, top, width, rows, 0, 0, width, rows), new Slices()))!;
    } finally {
      close();
    }
  }

  /** Anew if somebody draws meanwhile, and the third time in one go. */
  private async _samplesOfDrawing(part: typeof PaletteFromPicture): Promise<Samples> {
    for (let tries = 1; ; tries++) {
      const { documentWidth: width, documentHeight: height } = this._state, shown = this.canvas.drawnAsShown();
      try {
        const samples = await this._samplesOf(
          part, width, height, (ctx, { top, rows }) => shown.draw(ctx, { x: 0, y: top, w: width, h: rows }), new Slices({ inOneGo: tries >= 3 }), shown.isCurrent);
        if (samples) return samples;
      } finally {
        shown.done();
      }
    }
  }

  private _onPainted(e: CustomEvent<string[]>) {
    const recent = withPainted(this._colours.recent, e.detail);
    if (recent !== this._colours.recent) this._setColours({ recent });
  }

  /** What is pressed anywhere but on the canvas and in the navigator, which only move the view, calls off a colour being picked, and does what it does. */
  private _onPressWhilePicking = (e: Event) => {
    if (!this.canvas?.isPicking) return;
    const path = e.composedPath();
    if (!path.slice(0, path.indexOf(this)).some(node => node instanceof Element && node.matches('navigator-panel, #main, .selection-chip, view-badge'))) this.canvas.callOffPick();
  };

  private _imageCommand(command: ImageCommand) {
    if (!this._imageEditable || !this.canvas) return;
    this._whenSettled(() => this._runImageCommand(command));
  }

  /** Runs what needs to know what is selected: at once, or when a selection still being worked out is there (`DrawingCanvas.whenSettled`). */
  private _whenSettled(run: () => void, options?: Parameters<DrawingCanvas['whenSettled']>[1]) {
    if (!this.canvas?.whenSettled) run();
    else if (options?.onLayer || !this._selectionSettled) this.canvas.whenSettled(run, options);
    else this.canvas.whenSettled(() => {
      run();
      // What waits behind it is done at once, before the next update would
      // tell the canvas of another size, or of layers in place of these.
      this._provider.setValue(this._buildContextValue());
    }, options);
  }

  private _runImageCommand(command: ImageCommand) {
    const transform = IMMEDIATE_TRANSFORMS[command];
    if (transform) {
      const say = (problem: string | null) => {
        if (problem) this._notice = problem;
      };
      const answer = this._transformDocument(transform, transform.type === 'flip' ? 'Flipping the image\u2026' : 'Turning the image\u2026');
      if (answer instanceof Promise) void answer.then(say, unlessDropped);
      else say(answer);
      return;
    }
    // What waits behind this would be done to the drawing under the dialog.
    this.canvas.dropWaiting?.();
    const { documentWidth: width, documentHeight: height, layers } = this._state;
    const info = { width, height, layers: layers.filter(isPixelLayer).length };
    // The sizes and the preview are those of the document it was opened for.
    const generation = this._documentGeneration, project = this._currentProject?.id;
    const apply = (t: DocumentTransform) =>
      generation === this._documentGeneration && project === this._currentProject?.id
        && width === this._state.documentWidth && height === this._state.documentHeight
        ? this._transformDocument(t)
        : 'The image changed since this was opened. Close it and open it again.';
    if (command === 'resize-image') {
      this._resizeImageDialog?.show(info, scale => apply({ type: 'scale', ...scale }), layers);
      return;
    }
    const thumbnail = this._documentThumbnail();
    this._resizeCanvasDialog?.show({
      ...info,
      thumbnail,
      white: whiteAround(layers),
      fill: hasOpaqueCorner(thumbnail) ? 'white' : 'transparent',
      screen: screenSize(this.canvas.getViewportSize()),
    }, apply);
  }

  /** The drawing as it looks, work in progress included, small and without a background. */
  private _documentThumbnail(): HTMLCanvasElement {
    return this.canvas.renderFlattened(null, undefined, 512);
  }

  /**
   * Turns, flips or resizes the whole document, hidden and locked layers
   * included, as one undo step (a 'crop' entry, which holds every layer
   * before and after with both sizes). Work in progress is committed first.
   * Gives why it couldn't be done, with the document as it was, or null: at
   * once where that is known, or it doesn't take long, else once it is done,
   * after a sign with `label`, or with none if who asks is that.
   */
  private _transformDocument(t: DocumentTransform, label: string | null = null): string | null | Promise<string | null> {
    if (!this._imageEditable || !this.canvas) return 'This image can\u2019t be changed here right now.';
    const { documentWidth: beforeWidth, documentHeight: beforeHeight } = this._state;
    const { width, height } = transformedSize(beforeWidth, beforeHeight, t), count = this._state.layers.filter(isPixelLayer).length;
    const problem = documentSizeError(width, height, count, { width: beforeWidth, height: beforeHeight });
    if (problem) return problem;
    const tooLarge = `This browser can\u2019t make an image of ${width} \u00d7 ${height} pixels with these layers. Nothing was changed.`;
    // Asked before anything is committed; what fits one layer may still fail for all, below.
    if (!canAllocateCanvas(width, height)) return tooLarge;
    return this._soon(
      label, () => this._carryOutTransform(t, width, height) ? null : tooLarge, count * Math.max(this._pagePixels, width * height) + (this.canvas.unfinishedPixels ?? 0));
  }

  /** Does what `_transformDocument` found nothing against, to a document of this size; false if there isn't the memory for it. */
  private _carryOutTransform(t: DocumentTransform, width: number, height: number): boolean {
    const { documentWidth: beforeWidth, documentHeight: beforeHeight } = this._state;
    this.canvas.finishWork();
    const layers = this._state.layers.filter(isPixelLayer);
    const selected = this.canvas.selection;
    let beforeLayers: PixelLayerSnapshot[], after: ReturnType<typeof transformLayers>, masks: Map<string, LayerMask>, stillSelected: Mask | null;
    try {
      masks = new Map(this._state.layers.flatMap(({ id, mask }) => (mask ? [[id, transformLayerMask(mask, t)] as const] : [])));
      beforeLayers = layers.map(layer => snapshotLayer(layer));
      after = transformLayers(layers, beforeLayers.map(l => l.imageData), t);
      stillSelected = transformSelection(selected, t);
    } catch (err) {
      console.error('Could not change the image:', err);
      return false;
    }
    const { symmetry, guides } = this._state;
    this._applyDocumentDimensions(width, height, this._linesAfter(t, beforeWidth, beforeHeight));
    if (this._lastSymmetryMode) this._lastSymmetryMode = turnedMode(this._lastSymmetryMode, t);
    const canvases = new Map(layers.map(({ id }, i) => [id, after[i].canvas]));
    const by = t.type === 'scale' ? Math.sqrt((width * height) / (beforeWidth * beforeHeight)) : 1;
    /** With all of it but its pixels as it is on the new page. */
    const changed = <L extends Layer | LayerSnapshot>(layer: L): L => {
      const next = layer.mask ? { ...layer, mask: masks.get(layer.id)! } : layer, was = layer.kind === 'adjustment' ? layer.adjustment : null;
      const adjustment = was && resizedAdjustment(was, by).adjustment;
      return adjustment === was ? next : { ...next, adjustment } as L;
    };
    // Groups change by their masks alone, adjustments by those and by what is a length on the page.
    const others = this._state.layers.filter(layer => !isPixelLayer(layer) && changed(layer) !== layer);
    this._state = {
      ...this._state,
      layers: this._state.layers.map(layer => changed(isPixelLayer(layer) ? { ...layer, canvas: canvases.get(layer.id)! } : layer)),
    };
    this.canvas.pushLayerOperation({
      type: 'crop',
      beforeLayers: [...beforeLayers, ...others.map(layer => snapshotLayer(layer))],
      afterLayers: [
        ...beforeLayers.map((l, i) => changed({ ...l, imageData: after[i].imageData })), ...others.map(layer => changed(snapshotLayer(layer))),
      ],
      beforeWidth,
      beforeHeight,
      afterWidth: width,
      afterHeight: height,
      change: t,
      selection: { before: selected, after: stillSelected },
      symmetry: symmetryChange(symmetry, this._state.symmetry),
      guides: guideChange(guides, this._state.guides),
    });
    this._markDirty();
    if (width !== beforeWidth || height !== beforeHeight) void this._frameDocument();
    return true;
  }

  /** Brings the whole document into view once the layout has followed a change of mode. */
  private async _frameInNewLayout() {
    await this.updateComplete;
    await Promise.all([...(this.renderRoot?.querySelectorAll<LitElement>('*') ?? [])].map(el => el.updateComplete));
    this.canvas?.showWholeDocument();
  }

  /** Brings the whole document into view once the canvas has its new size from the context. */
  private async _frameDocument() {
    await this.updateComplete;
    await this.canvas?.updateComplete;
    this.canvas?.frameDocument();
  }

  /** Whether a key press is one that a browser has a use of its own for, which it never gets to here, whether or not anything comes of it. */
  private _isKeptFromBrowser(e: KeyboardEvent): boolean {
    return isSaveKey(e) || (!this.embedded && projectCommandForKey(e) !== undefined);
  }

  /** Keeps such keys from the browser wherever in the editor they are pressed, dialogs and fields that keep their keys too. */
  private _onKeyDownCapture = (e: KeyboardEvent) => {
    if (this._isKeptFromBrowser(e)) e.preventDefault();
  };

  /** Whether a key was pressed in an open dialog of the editor's own. */
  private _isInOwnDialog(e: KeyboardEvent): boolean {
    const path = e.composedPath();
    return path.slice(0, Math.max(0, path.indexOf(this))).some(node => node instanceof HTMLDialogElement && node.open);
  }

  /** Runs what a key asks for, from a text field once the value typed there applies: the canvas knows it once both have updated. */
  private _commandFromKey(e: KeyboardEvent, run: () => void) {
    if (!(e.composedPath()[0] instanceof HTMLInputElement) || !this._isTextEntryTarget(e)) {
      run();
      return;
    }
    this.focus({ preventScroll: true });
    void this._onceUpdated(run);
  }

  /**
   * Whether a key leaves a stroke that is still being laid to itself: it only
   * looks at the drawing, sets something for the next stroke, is for the
   * control that has the keyboard, or does nothing by itself.
   */
  private _letsStrokeGoOn(e: KeyboardEvent): boolean {
    const { key } = e, letter = key.toLowerCase(), origin = e.composedPath()[0];
    if (viewCommandForKey(e) !== undefined) return true;
    if (e.ctrlKey || e.metaKey) return ['Shift', 'Control', 'Alt', 'Meta', '0', '=', '+', '-'].includes(key);
    if (key === ' ' || (key.length > 1 && !ACTING_KEYS.has(key)) || this._isTextEntryTarget(e) || (key === 'Enter' && isForFocused(e))) return true;
    if (key.startsWith('Arrow')) return origin instanceof HTMLInputElement || origin instanceof HTMLSelectElement;
    if (e.altKey || key.length > 1) return false;
    const tool = toolForShortcut(letter, e.shiftKey);
    return ['[', ']', '{', '}', SYMMETRY_SHORTCUT, 'o'].includes(letter) || (tool !== undefined && this.canvas.laysOnWith(tool));
  }

  private _onKeyDown = (e: KeyboardEvent) => {
    if (this._longWork.isGoingOn) {
      // What is still being laid of a stroke is what these are for.
      const takesBack = e.key === 'Escape' || ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z');
      if (takesBack && !this._isTextEntryTarget(e)) {
        e.preventDefault();
        this.canvas.callOffLaying();
        return;
      }
      if (!this._letsStrokeGoOn(e)) this._longWork.runWaiting();
    } else this._longWork.runWaiting();
    // Ctrl/Cmd+S saves (standalone, it exports: the drawing saves itself)
    // from anywhere, text fields included, rather than falling through to the
    // browser's "Save page as" (which it never does, even while the key is
    // otherwise ignored below).
    const saveKey = isSaveKey(e);
    if (this._isKeptFromBrowser(e)) e.preventDefault();
    // A colour that is being picked comes before all else.
    if (!this._isTextEntryTarget(e) && this.canvas?.onPickKey?.(e)) {
      e.preventDefault();
      return;
    }
    // A button that Tab or the like went to has Enter and Space, or Bold couldn't be had by key.
    const presses = isForFocused(e) && (e.key === 'Enter' || e.key === ' ');
    // (One then is the pick's own Cancel, and Enter isn't for a float.)
    if (presses && this.canvas?.isPicking) return;
    const projectCommand = this.embedded ? undefined : projectCommandForKey(e);
    if (projectCommand) {
      // These need no document that can be edited. A held key is one press.
      if (!e.repeat && !this._state.childMode && !this._isInOwnDialog(e)) this._commandFromKey(e, () => this._projectCommand(projectCommand));
      return;
    }
    // A file is on its way whose dialog, which takes the key, isn't there yet.
    if (e.key === 'Escape' && this._openFileDialog?.busy && !this._openFileDialog.open && !this._isTextEntryTarget(e)) {
      e.preventDefault();
      this._openFileDialog.dismiss();
      return;
    }
    // Shown here while another tab edits it: no edits by key either.
    if (this._readOnly || this._switching || this._replacing) return;
    if (saveKey) {
      // A held key repeats; one press is one save.
      if (e.repeat) return;
      if (this.embedded) this._requestSave();
      // Not from a dialog of the editor's, nor as a child's one-key download.
      else if (!this._state.childMode && !this._isInOwnDialog(e)) this._commandFromKey(e, () => {
        if (!this._readOnly && !this._switching && !this._replacing) this._requestSave();
      });
      return;
    }
    if (this._isTextEntryTarget(e)) {
      return;
    }
    // Typing meant for text being edited, after a click on Bold or a colour
    // took the keyboard: back into the text, where the key lands (a focus
    // moved during keydown takes the typed character), not a shortcut. Enter
    // and arrows move on in the text too, unless the focused control uses
    // them (a slider, the font list); Escape stays with what has focus.
    const origin = e.composedPath()[0];
    const usesKeys = origin instanceof HTMLInputElement || origin instanceof HTMLSelectElement;
    const typing = e.key.length === 1 || ['Backspace', 'Delete', 'Dead', 'Process'].includes(e.key);
    const moving = ['Enter', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key);
    // (Alt with Backspace or Delete takes off a word on a Mac.)
    const plain = !e.altKey || e.key === 'Backspace' || e.key === 'Delete';
    if (!e.ctrlKey && !e.metaKey && plain && !presses && (typing || (moving && !usesKeys)) && !this.canvas?.isPicking
      && this.canvas?.focusText?.()) {
      return;
    }
    if (e.key === 'Escape' && this.canvas?.hasExternalFloat) {
      e.preventDefault();
      this.canvas.cancelExternalFloat();
      return;
    }
    // The figure a stroke has snapped to goes back first of all.
    if ((e.key === 'Escape' && this.canvas?.callOffSnap?.()) || this.canvas?.onSelectingKey?.(e) || this.canvas?.onSymmetryCentreKey?.(e) || this.canvas?.onGuidePointsKey?.(e)) {
      e.preventDefault();
      return;
    }
    // What a tool has left open is kept, or called off: mid-press no more than that press, for however long the key is held.
    if ((e.key === 'Escape' || (e.key === 'Enter' && !presses)) && this.canvas?.hasOpenWork) {
      e.preventDefault();
      if (e.repeat) return;
      if (e.key === 'Enter') {
        if (this._state.activeTool === 'gradient') this._keptByEnter = e.timeStamp;
        this.canvas.acceptOpenWork();
      } else this.canvas.cancelOpenWork();
      return;
    }
    // Transform mode shortcuts
    if (e.key === 'Escape' && this.canvas?.isTransformActive()) {
      e.preventDefault();
      this.canvas.cancelTransform();
      return;
    }
    if (e.key === 'Enter' && this.canvas?.isTransformActive()) {
      e.preventDefault();
      this.canvas.acceptTransform();
      return;
    }
    const ctrl = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    const { activeTool } = this._state;
    const command = selectionCommandForKey(e, this._selection !== null);
    // Delete is for what is selected, or about to be, whatever the tool; without that it isn't taken, and nor is Fill.
    const selected = this._selection || this._selectionSettled;
    const takesDelete = selected || activeTool === 'select' || activeTool === 'stamp' || this.canvas?.isTransformActive();
    if (command && (command === 'fill' ? selected : command !== 'delete' || takesDelete)) {
      e.preventDefault();
      // Held down, these would go back and forth, or do the same again.
      if (!(e.repeat && ['all', 'layer-pixels', 'deselect', 'reselect', 'invert', 'fill'].includes(command))) this._selectionCommand(command);
      return;
    }
    const nudge = this.canvas ? nudgeForKey(e, this.canvas.getViewport()) : undefined;
    if (nudge && !usesKeys && !e.defaultPrevented && (activeTool === 'select' || activeTool === 'move') && this.canvas?.canNudge) {
      e.preventDefault();
      if (!this.canvas.isGestureActive()) this._whenSettled(() => this.canvas.nudgeSelection(nudge.x, nudge.y), { onLayer: true });
      return;
    }
    const on = this._layersPanel?.markedLayers ?? [this._state.activeLayerId], layerCommand = layerCommandForKey(e, this._state.layers, on);
    if (ctrl && key === 'z' && !e.shiftKey) {
      e.preventDefault();
      this.canvas?.undo();
    } else if (ctrl && (key === 'y' || (key === 'z' && e.shiftKey))) {
      e.preventDefault();
      this.canvas?.redo();
    } else if (ctrl && e.shiftKey && !e.altKey && key === 'e' && !this.embedded && !this._state.childMode) {
      e.preventDefault();
      if (!e.repeat) this._requestSave();
    } else if (layerCommand) {
      if (this._state.childMode) return;
      e.preventDefault();
      if (!e.repeat) this._layerCommand(layerCommand, on);
    } else if (e.key === 'Enter' && this._state.activeTool === 'crop' && this.canvas?.hasCropRect) {
      e.preventDefault();
      this.canvas.commitCrop();
    } else if (e.key === 'Enter' && this._state.activeTool === 'gradient' && !presses && !ctrl && !e.altKey && !e.shiftKey && !usesKeys) {
      e.preventDefault();
      if (!e.repeat && e.timeStamp - this._keptByEnter > 1000) this._whenSettled(() => this.canvas.layGradient(), { onLayer: true });
    } else if (e.key === 'Escape') {
      // Used here, it isn't also a host dialog's close request.
      if (this._state.activeTool === 'crop' && this.canvas?.hasCropRect) {
        e.preventDefault();
        this.canvas.cancelCrop();
      } else if (this.canvas?.hasExternalFloat) {
        e.preventDefault();
        this.canvas.cancelExternalFloat();
      } else {
        // Ending text being typed uses it too (focus was on Bold, say). With
        // nothing to end or call off it deselects.
        if (this.canvas?.isTextEditing?.()) {
          e.preventDefault();
          this.canvas.escapeText();
          return;
        }
        if (this.canvas?.isMovingSymmetryCentre) e.preventDefault();
        else if (this.canvas?.escapeSelection?.()) {
          e.preventDefault();
          return;
        }
        this.canvas?.finishWork();
      }
    } else if (e.key === '0' && ctrl) {
      e.preventDefault();
      this.canvas?.zoomToFit();
    } else if (ctrl && (e.key === '=' || e.key === '+')) {
      e.preventDefault();
      this.canvas?.zoomIn();
    } else if (ctrl && e.key === '-') {
      e.preventDefault();
      this.canvas?.zoomOut();
    } else if (!ctrl && !e.altKey && (key === '[' || key === ']')) {
      e.preventDefault();
      const { activeTool } = this._state, current = toolSize(this._state);
      // (Without one it would be the brush's that changed, unseen.)
      if (!hasSize(activeTool)) return;
      const size = key === ']' ? Math.max(current + 1, Math.round(current * 1.1)) : Math.min(current - 1, Math.round(current / 1.1));
      if (activeTool === 'stamp') this._updateStampSize(size);
      else if (activeTool === 'smudge') this._updateSmudge({ size });
      else if (activeTool === 'liquify') this._updateLiquify({ size });
      else this._updateBrush({ size: Math.max(MIN_BRUSH_SIZE, Math.min(MAX_BRUSH_SIZE, size)) });
    } else if (!ctrl && !e.altKey && (e.key === '{' || e.key === '}')) {
      e.preventDefault();
      if (this._state.activeTool === 'smudge') {
        this._updateSmudge({ softness: Math.round(this._state.smudge.softness / 10 + (e.key === '}' ? -1 : 1)) * 10 });
        return;
      }
      // (All others have none, and it would change the brush unseen.)
      if (this._state.activeTool !== 'pencil' && this._state.activeTool !== 'eraser') return;
      const current = this._state.brush.hardness;
      if (e.key === '}') {
        this._updateBrush({ hardness: Math.round(Math.min(1, current + 0.1) * 10) / 10 });
      } else {
        this._updateBrush({ hardness: Math.round(Math.max(0, current - 0.1) * 10) / 10 });
      }
    } else if (!ctrl && !e.altKey && !e.shiftKey && key === SYMMETRY_SHORTCUT) {
      // Only where it shows: under another tool nothing would say it is on.
      if (!usesSymmetry(this._state.activeTool) || e.repeat || this.canvas?.isGestureActive?.()) return;
      e.preventDefault();
      this._toggleSymmetry();
    } else if (!ctrl && !e.altKey && e.shiftKey && key === SYMMETRY_SHORTCUT) {
      if (!usesSymmetry(this._state.activeTool) || this._state.childMode || e.repeat || this.canvas?.isGestureActive?.()) return;
      e.preventDefault();
      this._toggleGuides();
    } else if (!ctrl && !e.altKey && !e.shiftKey && key === 'o') {
      if (e.repeat || this._state.childMode || this.canvas?.isGestureActive?.()) return;
      // Not taken where the tool has no colour.
      if ((this._isMobile ? this._toolbar : this._toolSettings)?.toggleColour()) e.preventDefault();
    } else if (viewCommandForKey(e)) {
      const turn = viewCommandForKey(e)!;
      if (!this._viewTurns) return;
      e.preventDefault();
      // Held down, the page would go to and fro in the mirror.
      if (!(e.repeat && turn === 'mirror')) this.canvas.viewCommand(turn);
    } else if (imageCommandForKey(e)) {
      // As the image menu, which Child Mode doesn't have; once per press.
      if (this._state.childMode || e.repeat || this.canvas?.isGestureActive?.()) return;
      e.preventDefault();
      this._imageCommand(imageCommandForKey(e)!);
    } else if (!ctrl && !e.altKey && key.length === 1) {
      const shape = e.shiftKey ? undefined : selectionShapeForShortcut(key);
      const tool = shape ? 'select' : toolForShortcut(key, e.shiftKey);
      // Child Mode has no select tool: with nothing selected, or shown to be, there is nothing it could do. Nor has it those that work on what is there, or lay a gradient.
      if (!tool || ((tool === 'select' || NEVER_IN_CHILD_MODE.has(tool)) && this._state.childMode)) return;
      if (shape || tool !== this._state.activeTool) e.preventDefault();
      if (tool !== this._state.activeTool) this._setTool(tool, shape);
      else if (shape) this._setSelectOptions({ shape });
    }
  };

  /** When Enter kept a gradient last: pressed twice it is not to lay another. */
  private _keptByEnter = -Infinity;

  private _setTool(tool: ToolType, shape?: SelectionShape) {
    if (this.canvas?.laysOnWith?.(tool)) {
      this.canvas.shadeSelection(false);
      this._state = { ...this._state, activeTool: tool };
      this._markDirty('setting');
      // The canvas goes by it as that stroke ends, which may be in this very turn.
      this._provider.setValue(this._buildContextValue());
      return;
    }
    const use = () => {
      this._useTool(tool);
      if (shape) this._setSelectOptions({ shape });
    };
    if (tool === this._state.activeTool || keepsFloat(tool)) use();
    else this._soonDone(TRANSFORMING, use);
  }

  private _useTool(tool: ToolType) {
    if (this._state.activeTool !== tool) {
      this.canvas?.cancelCrop();
      this.canvas?.shadeSelection?.(false);
      // The select tool is where a float is worked on (its numeric panel),
      // and the hand tool pans around it, so both keep an active float.
      // So does what a tool leaves open, for both of these but the select tool.
      if (!(keepsFloat(tool) && this.canvas?.isTransformActive())) this.canvas?.finishWork({ keepOpen: this.canvas.keepsOpen?.(tool) });
    }
    // Asked for again, the select tool is wanted for something else than "Move outline".
    else this.canvas?.finishMoving?.();
    this._state = { ...this._state, activeTool: tool };
    this._markDirty('setting');
  }

  private _setSelectOptions(change: Partial<SelectOptions>) {
    const selectOptions = normalizeSelectOptions(change, this._state.selectOptions);
    // As with another tool, what is under way is finished.
    if (selectOptions.shape !== this._state.selectOptions.shape) this.canvas?.finishSelecting?.();
    else if (change.shape) this.canvas?.finishMoving?.();
    this._state = { ...this._state, selectOptions };
    this._markDirty('setting');
  }

  /**
   * Whether the selection may be changed now. Mid-gesture (a stroke, a drag,
   * a float being moved) a command would start or end a float under it and
   * leave the gesture's pixels outside history.
   */
  private get _selectionEditable(): boolean {
    return !!this.canvas && this._imageEditable && !this.canvas.isGestureActive?.();
  }

  /** Does something to the selection, or with what is selected or floats. */
  private _selectionCommand(command: SelectionCommand) {
    if (!this._selectionEditable) return;
    // Child Mode shows no selection, so nothing there changes it.
    if (this._state.childMode && ['all', 'layer-pixels', 'deselect', 'reselect', 'invert', 'fill'].includes(command)) return;
    const { onLayer, says = TRANSFORMING } = SELECTION_COMMANDS[command];
    void this._soon(says, () => this._doSelectionCommand(command, onLayer), command === 'paste' ? 0 : this.canvas.pixelsFor?.(command) ?? 0);
  }

  private _doSelectionCommand(command: SelectionCommand, onLayer?: true) {
    // What a change of the edge has done to it shows until something else is
    // done, but for having it the other way round. (On from now, not from
    // when that is done: the panel may be closed by then.)
    if (command !== 'invert') this.canvas.shadeSelection?.(command === 'grow' || command === 'shrink' || command === 'soften');
    // Reads the clipboard first, which has to be within the key press; what comes of that waits.
    if (command === 'paste') {
      void this.canvas.paste();
      return;
    }
    // The select tool shows what comes of these: the handles, a float's
    // values. From now on, should the command have to wait: a tool chosen
    // meanwhile is the one that is wanted.
    if (['all', 'layer-pixels', 'move-outline', 'transform', 'duplicate'].includes(command) && this._state.activeTool !== 'select') {
      this.canvas.cancelCrop();
      // An active float is what gets transformed or duplicated, so it stays.
      if ((command !== 'transform' && command !== 'duplicate') || !this.canvas.isTransformActive()) this.canvas.finishWork();
      this._state = { ...this._state, activeTool: 'select' };
      this._markDirty('setting');
    }
    this._whenSettled(() => this._runSelectionCommand(command), { onLayer });
  }

  private _runSelectionCommand(command: Exclude<SelectionCommand, 'paste'>) {
    const canvas = this.canvas;
    if (command === 'deselect') canvas.dropSelecting?.();
    else canvas.finishSelecting?.();
    switch (command) {
      case 'all': canvas.selectAll(); break;
      case 'layer-pixels': canvas.selectLayerPixels(); break;
      case 'deselect': canvas.deselect(); break;
      case 'reselect': canvas.reselect(); break;
      case 'invert': canvas.invertSelection(); break;
      case 'move-outline': canvas.moveOutline(); break;
      case 'grow':
      case 'shrink':
      case 'soften': canvas.changeEdge(command); break;
      case 'transform': canvas.enterTransformMode(); break;
      case 'copy': canvas.copySelection(); break;
      case 'cut': canvas.cutSelection(); break;
      case 'duplicate': canvas.duplicateInPlace(); break;
      case 'fill': canvas.fillSelection(); break;
      case 'delete': canvas.deleteSelection(); break;
    }
  }

  private _clearAllLayers() {
    // Every layer at once, as one undo step: the added layers go and the
    // bottom one comes back blank: white, or see-through in a drawing
    // made without paper.
    this.canvas?.finishWork();
    this._changeStack(({ layers, activeLayerId, documentWidth, documentHeight }) => {
      const bottom = layers.find(isPixelLayer);
      return bottom ? clearLayers(
        layers, activeLayerId, { width: documentWidth, height: documentHeight }, hasPaper(bottom.canvas) ? '#ffffff' : null) : null;
    });
  }

  /** Embedded, the document to go back to while another is to take its place, and after that if there wasn't even the memory for it. */
  private _kept: KeptDocument | null = null;
  /** Those that stand in for a drawing that was let go of: a page of one pixel. */
  private _noLayers: readonly Layer[] | null = null;

  /** Frees the canvases of layers that aren't there any more: whoever needs their pixels again has them from history or storage. */
  private _freeLayers(layers: readonly Layer[]) {
    const kept = this._kept && !this._kept.images ? this._kept.state.layers : [];
    const used = new Set([...this._state.layers, ...kept].filter(isPixelLayer).map(({ canvas }) => canvas));
    for (const layer of layers) if (isPixelLayer(layer) && !used.has(layer.canvas)) freeCanvas(layer.canvas);
  }

  /**
   * Lets go of all that the open drawing takes, for another to be opened in
   * its place; false if there is none to let go of (any more). One that nothing
   * stores is kept as blobs. `signal` calls it off.
   */
  private async _letGoOfDocument(signal?: AbortSignal): Promise<boolean> {
    const { layers } = this._state, kept = this._kept;
    if (layers === this._noLayers) return false;
    if (kept && layers === kept.state.layers) {
      kept.images = await this._imagesOf(layers, signal);
    }
    // (Even this may get no context as long as the others are there.)
    const page = this._createLayer(1, 1, createLayerCanvas(1, 1)), noLayers = this._noLayers = [page];
    this._state = {
      ...this._state, layers: noLayers, activeLayerId: page.id, ...NO_MASK_EDITED, documentWidth: 1, documentHeight: 1, childMode: false,
    };
    await this.updateComplete;
    this.canvas?.setHistory([], -1);
    // It is stored, or what isn't was given up when the other was chosen.
    this._dirty = false;
    this._trackLoadedProject(null, [], []);
    this._freeLayers(layers);
    return true;
  }

  /** The pixels of these layers as blobs, read and encoded one after another; a `signal` that is aborted before they all are fails it. */
  private async _imagesOf(layers: readonly Layer[], signal?: AbortSignal): Promise<NonNullable<KeptDocument['images']>> {
    const blobs = new HeldBlobs(), records: SerializedLayer[] = [];
    for (const layer of layers) {
      if (!isPixelLayer(layer)) continue;
      const { canvas, id, name } = layer;
      const image = await this._knownImage(layer, blobs) ?? await this._encodedImage(
        canvas, this._pixelRevision(id), canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height), blobs);
      signal?.throwIfAborted();
      records.push({ id, name, visible: true, opacity: 1, ...image });
    }
    return { blobs, records };
  }

  /**
   * Gives what `make` does, which takes a canvas of this size for each of
   * `count` layers. Where they are too much for this device beside those of
   * the open drawing, that is let go of first; and as nobody can say what is
   * too much, also if a canvas is refused, whereupon `make` begins again. (Not
   * once `signal` has called it off: the drawing may be another opening's.)
   */
  private async _withRoom<T>(
    width: number, height: number, count: number, signal: AbortSignal | undefined, make: () => Promise<T>,
  ): Promise<T> {
    const open = this._state.layers.filter(isPixelLayer).reduce((bytes, { canvas }) => bytes + canvas.width * canvas.height * 4, 0);
    if (open + width * height * 4 * count > openingBudget(width, height)) await this._letGoOfDocument(signal);
    try {
      return await make();
    } catch (err) {
      if (!(err instanceof RangeError) || signal?.aborted || !(await this._letGoOfDocument(signal))) throw err;
      return make();
    }
  }

  /** Opens a blank document in the project that is being opened; a RangeError where the browser can't have one of this size. */
  private async _resetToFreshProject(width = FIRST_PAGE.width, height = FIRST_PAGE.height, background: string | null = '#ffffff') {
    // A later opening replaces this one.
    const signal = this._enterAbort?.signal;
    this.canvas?.finishWork();
    const layer = await this._withRoom(width, height, 1, signal, async () => {
      signal?.throwIfAborted();
      this._layerCounter = 0;
      return this._createLayer(width, height);
    });
    const replaced = this._state.layers;
    try {
      signal?.throwIfAborted();
      await this._showFreshDocument(layer, background, signal);
    } finally {
      this._freeLayers([...replaced, layer]);
    }
  }

  private async _showFreshDocument(layer: PixelLayer, background: string | null, signal?: AbortSignal) {
    const { width, height } = layer.canvas;
    this._state = {
      ...freshTools(),
      stampImage: null,
      activeStampId: null,
      selectMode: this._state.selectMode,
      gradientStop: 0,
      layers: [layer],
      activeLayerId: layer.id,
      ...NO_MASK_EDITED,
      // On phones the layers sheet would cover the toolbar, so start it closed.
      layersPanelOpen: !this._isMobile,
      documentWidth: width,
      documentHeight: height,
    };
    this._lastSymmetryMode = this._symmetryBeforeChild = this._activeBeforeChild = null;
    // Child mode, which kept the compact layout at any width, is off now.
    if (this._layoutWidth > 0) this._updateMobileLayout(this._layoutWidth);
    await this.updateComplete;
    signal?.throwIfAborted();
    this.canvas?.setHistory([], -1);
    if (background) {
      const ctx = layer.canvas.getContext('2d')!;
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, width, height);
    }
    this.canvas?.composite();
    this._blankPage = { background };
    this._dirty = false;
    // Storage may still hold history for this project (e.g. a load that
    // failed part-way), so the next save must replace it rather than append.
    this._trackLoadedProject(this._currentProject?.id ?? null, [], []);
    this._historyNeedsRewrite = true;
    if (this._isMobile) this._desktopLayersPanelOpen = true;
  }

  /**
   * Brings in what storage holds of the project that is being opened. Where
   * that can't be read, which leaves it as it is, a notice says so and the
   * `previous` one comes back, or without one work carries on in a new
   * project; only for want of memory, or if it is called off, this fails.
   */
  private async _loadProject(projectId: string, previous?: StorageProjectMeta) {
    // Opened by `_enterProject`: a later opening replaces this one.
    const generation = this._enterGeneration, signal = this._enterAbort?.signal;
    const superseded = () => generation !== this._enterGeneration;
    try {
      await this._loadStored(projectId, { signal });
    } catch (err) {
      if (superseded()) return;
      if (err instanceof RangeError || signal?.aborted) throw err;
      console.error('Failed to load project:', err);
      if (!this._isClosed(err)) this._sayUnreadable(projectId);
      if (previous) {
        await this._returnTo(previous);
        return;
      }
      // What is stored stays as it is: saving this blank document under its
      // id would replace it (and drop its images). Carry on in a new project,
      // or, if not even that can be made, without saving.
      try {
        const meta = await this._createProject(freeProjectName(this._projectList.map(p => p.name)));
        if (superseded()) {
          void this._projectService?.deleteProject(meta.id).catch(() => undefined);
          return;
        }
        this._currentProject = meta;
        this._projectList = await this._backend!.projects.list();
        // Opened over meanwhile: nothing opened this one, so it stays empty.
        if (superseded()) {
          void this._projectService?.deleteProject(meta.id)
            .then(() => this._backend?.projects.list()).then(list => { if (list) this._projectList = list; })
            .catch(() => undefined);
          return;
        }
      } catch (createErr) {
        console.error('Could not start a new project:', createErr);
        this._unsavableProjectId = projectId;
      }
      if (superseded()) return;
      await this._resetToFreshProject();
    }
  }

  /** Whether that is all there is to an error: another window updated storage, for which there is a screen, and nothing is wrong with what is stored. */
  private _isClosed(err: unknown): boolean {
    return this._storageClosed || err instanceof StorageClosedError;
  }

  /** Says that a stored project can't be opened, and offers what is left of it. */
  private _sayUnreadable(id: string) {
    const project = this._projectList.find(p => p.id === id) ?? this._currentProject;
    if (project?.id !== id) return;
    const notice = `${quoted(project.name)} couldn\u2019t be opened, as part of it can\u2019t be read. It is stored as it was.`;
    if (!this.embedded) this._noticeButton = { of: notice, label: 'Open what can be read', press: () => { void this._openWhatIsLeft(project); } };
    this._notice = notice;
  }

  /** Opens what can be read of a stored project beside it, as from a file saved of it. */
  private async _openWhatIsLeft({ id, name }: StorageProjectMeta) {
    let file: File;
    try {
      file = new File([await writeKetchupFile(await this._holdingSaveLock(id, () => (
        storedContents(this._backend!, id, this._library, { timeLapse: true, keepsSwitch: true }))))], name);
    } catch (err) {
      console.error('Could not read what is left of a project:', err);
      if (!this._isClosed(err)) this._say(`Nothing of ${quoted(name)} can be read.`);
      return;
    }
    await this.openFiles([file]);
  }

  /**
   * Opens what is stored of a project, or fails with nothing left of what it
   * made. It goes on without what is only a part (a mask's, the selection, a
   * record that is no layer), and says so, but with `strict` fails for each of
   * them, too. History has its own rules, by which a step that can't be read
   * never costs the project.
   */
  private async _loadStored(projectId: string, options: LayersOptions = {}) {
    const { strict = false, signal } = options;
    this.canvas?.finishWork();
    const stored = await this._backend!.state.get(projectId), record = stored && withWholePage(stored);
    signal?.throwIfAborted();
    if (!record) {
      if (strict) throw new MalformedRecordError('Nothing of the project is stored');
      // Deleted by another tab (a project not yet saved still has its entry).
      if (!(await this._backend!.projects.get(projectId).catch(() => ({})))) {
        signal?.throwIfAborted();
        await this._replaceDeletedProject(projectId);
        return;
      }
      signal?.throwIfAborted();
      await this._resetToFreshProject();
      return;
    }
    const { canvasWidth, canvasHeight } = record;
    const isSide = (side: number) => side > 0 && side <= MAX_DOCUMENT_SIDE;
    if (!isSide(canvasWidth) || !isSide(canvasHeight) || record.layers.length === 0) {
      if (strict) throw new MalformedRecordError(`The project is stored with ${record.layers.length} layers of ${canvasWidth}\u00d7${canvasHeight}`);
      if (record.layers.length > 0) console.error('Invalid canvas dimensions in saved state:', canvasWidth, canvasHeight);
      await this._resetToFreshProject();
      return;
    }
    const count = record.layers.filter(({ imageBlobRef }) => typeof imageBlobRef === 'string').length;
    const read = await this._withRoom(canvasWidth, canvasHeight, count, signal, () => this._readStored(projectId, record, options));
    const replaced = this._state.layers;
    try {
      signal?.throwIfAborted();
      await this._showStored(projectId, record, read, signal);
    } finally {
      // What was there, or, if this was called off before it took its place, what is new.
      this._freeLayers([...replaced, ...read.layers]);
    }
  }

  /** Decodes what is stored of a project, whose record this is; if that fails nothing is left of the canvases it made. */
  private async _readStored(projectId: string, record: ProjectStateRecord, options: LayersOptions) {
    const { canvasWidth, canvasHeight } = record, { strict = false, signal } = options;
    const blobs = this._backend!.blobs;
    const { layers, missing, lostFilters, maskLost } = await deserializeLayers(record.layers, canvasWidth, canvasHeight, blobs, options);
    try {
      if (layers.length === 0) throw new MalformedRecordError('None of the stored layers can be used');
      // There is always a layer to paint on.
      if (!layers.some(isPixelLayer)) layers.push(this._createLayer(canvasWidth, canvasHeight));

      const allHistoryRecords = await this._backend!.history.getEntries(projectId);
      // An interrupted save or failed rollback can leave the new pixels
      // paired with an old undo branch. Keep the pixels but never replay that
      // branch. The next successful save removes its records and blobs.
      const keys = record.historyKeys;
      const matchingHistory = keys === undefined || (Array.isArray(keys) &&
        keys.length === allHistoryRecords.length &&
        allHistoryRecords.every((r, i) => (r.entryKey ?? r.index) === keys[i]));
      const total = matchingHistory ? allHistoryRecords.length : 0;
      // The stored index counts from the oldest stored entry, kept or not.
      const storedIndex = Math.max(-1, Math.min(record.historyIndex ?? (total - 1), total - 1));
      // Decode only what the undo stack has room for, by the very limits it
      // was built under, one entry at a time so decoded pixels don't pile up
      // beyond them. What isn't decoded is dropped from the stack, so the
      // first save deletes it from storage too.
      const fits = historyThatFits(
        allHistoryRecords.slice(0, total).map(r => serializedHistoryCost(r.entry)), storedIndex, historyByteBudget());
      const masks: LoadedMasks = new Map();
      let loaded: { record: ProjectHistoryRecord; entry: HistoryEntry }[] = [];
      let loadedIndex = -1;
      for (let i = 0; i < total; i++) {
        if (!fits[i]) continue;
        const historyRecord = allHistoryRecords[i];
        signal?.throwIfAborted();
        try {
          loaded.push({ record: historyRecord, entry: await deserializeHistoryEntry(historyRecord.entry, blobs, masks) });
          if (i <= storedIndex) loadedIndex = loaded.length - 1;
        } catch (err) {
          // Only corrupt data is dropped; any other failure fails the load,
          // so history isn't deleted by a hiccup.
          if (!isCorruptRecord(err)) throw err;
          console.error('Dropping undecodable history entry:', err);
          // Only what was selected: every other step is right without it.
          if (historyRecord.entry?.type === 'selection') continue;
          // An undecodable entry costs the history, not the project: drop it
          // and everything older (or, for a redo entry, it and what follows).
          if (i > storedIndex) break;
          loaded = [];
          loadedIndex = -1;
        }
      }
      signal?.throwIfAborted();
      let selection: Mask | null = null;
      if (record.selection) {
        try {
          const mask = await deserializeMask(record.selection, blobs, masks);
          if (mask.width !== canvasWidth || mask.height !== canvasHeight) {
            throw new MalformedRecordError(`The selection is ${mask.width}\u00d7${mask.height} in size`);
          }
          selection = mask;
        } catch (err) {
          // Whatever the reason, an outline isn't worth the project.
          if (strict) throw err;
          console.error('Opening the project without its selection:', err);
        }
      }
      return { layers, missing, lostFilters, maskLost, allHistoryRecords, loaded, loadedIndex, selection };
    } catch (err) {
      this._freeLayers(layers);
      throw err;
    }
  }

  /** Puts what was read of a project in place of the open one. */
  private async _showStored(
    projectId: string,
    record: ProjectStateRecord,
    { layers, missing, lostFilters, maskLost, allHistoryRecords, loaded, loadedIndex, selection }: Awaited<ReturnType<DrawingApp['_readStored']>>,
    signal?: AbortSignal,
  ) {
    const history = loaded.map(l => l.entry), historyRecords = loaded.map(l => l.record);
    // Revisions identify an unedited decoded canvas even for legacy blobs without hashes.
    const layerBlobs = new Map(record.layers.flatMap(({ id, pixelHash, imageBlobRef, patches }): [string, SavedLayerBlob][] => (
      imageBlobRef ? [[id, { hash: pixelHash ?? '', blobRef: imageBlobRef, patches }]] : [])));

    // Restore layer counter to max existing layer number
    const maxNum = layers.reduce((max, l) => {
      const match = l.name.match(/^Layer (\d+)$/);
      return match ? Math.max(max, parseInt(match[1])) : max;
    }, 0);
    this._layerCounter = maxNum;
    // Validate activeLayerId — fall back to the first of those if the saved
    // ID doesn't match any loaded layer (e.g. data corruption).
    const validActiveId = layers.some(l => l.id === record.activeLayerId)
      ? record.activeLayerId
      : layers.find(isPixelLayer)!.id;
    this._state = {
      ...toolsFromRecord(record.toolSettings, record.canvasWidth, record.canvasHeight),
      stampImage: null,
      activeStampId: null,
      selectMode: this._state.selectMode,
      gradientStop: 0,
      layers,
      activeLayerId: validActiveId,
      ...NO_MASK_EDITED,
      layersPanelOpen: record.layersPanelOpen && !this._isMobile,
      documentWidth: record.canvasWidth,
      documentHeight: record.canvasHeight,
    };
    this._lastSymmetryMode = null;
    this._activeBeforeChild = record.activeBeforeChild ?? null;
    this._symmetryBeforeChild = !this._state.childMode || !record.symmetryBeforeChild ? null
      : { settings: normalizeSymmetry(record.symmetryBeforeChild, record.canvasWidth, record.canvasHeight), last: null };
    // The layout the view is restored into: the size observer may not have
    // reported yet, and a phone restored in the desktop layout gets reset.
    // Its content width, as the observer reports it (not the safe-area padding).
    const style = getComputedStyle(this);
    const width = this.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    if (width > 0) this._updateMobileLayout(width);
    if (this._isMobile) this._desktopLayersPanelOpen = record.layersPanelOpen;
    await this.updateComplete;
    signal?.throwIfAborted();
    this.canvas?.setHistory(history, loadedIndex, selection);
    this._dirty = false;
    const kept = new Set(historyRecords);
    this._trackLoadedProject(projectId, history, historyRecords, layerBlobs,
      allHistoryRecords.filter(r => !kept.has(r)), loadedIndex);
    this._savedLayerMasks = new Map(layers.flatMap(({ id, mask }): [string, SavedLayerMask][] => {
      const stored = record.layers.find(l => l.id === id)?.mask;
      return mask && stored ? [[id, { mask: mask.mask, stored }]] : [];
    }));
    this._savedSelection = selection && { mask: selection, stored: record.selection! };
    if (missing || maskLost) {
      this._notice = [
        missing && 'Some groups or adjustments of this drawing couldn\u2019t be read and are missing.',
        lostFilters.length > 0 && `${listed(lostFilters.map(quoted))}, which ${lostFilters.length > 1 ? 'were' : 'was'} for them, ${lostFilters.length > 1 ? 'are' : 'is'} gone too.`,
        maskLost && 'Part of a layer\u2019s mask couldn\u2019t be read.',
      ].filter(Boolean).join(' ');
    }
    // Loaded after all: what is stored is in, and saves go on over it.
    if (this._unsavableProjectId === projectId) this._unsavableProjectId = null;
    // Restore saved viewport or fall back to centering for legacy records
    const view = viewOfRecord(record);
    if (this._state.childMode) {
      // The whole of it always; the canvas also sees to that as its layout settles.
      this.canvas?.showWholeDocument();
    } else if (view) {
      const savedSize = record.viewportWidth != null && record.viewportHeight != null
        ? { width: record.viewportWidth, height: record.viewportHeight }
        : undefined;
      this.canvas?.restoreViewport(view, savedSize);
    } else {
      this.canvas?.resetView();
    }
  }

  /**
   * Carries on in another project (or a new one) in place of `projectId`,
   * which was deleted, and says so. Entered afresh, so the new project's lock
   * is taken before its content loads; this opening is superseded by it.
   */
  private async _replaceDeletedProject(projectId: string) {
    const gone = this._projectList.find(p => p.id === projectId)?.name ?? 'The project';
    await this._openAfterGone(gone);
  }

  /** A project whose stored data failed to load and must not be saved over. */
  private _unsavableProjectId: string | null = null;


  /** Set document dimensions without clearing history (used by crop commit/undo and whole-image changes); `lines` are symmetry's and the guides' as they lie on the document it becomes. */
  private _applyDocumentDimensions(width: number, height: number, lines?: Pick<DrawingState, 'symmetry' | 'guides'>) {
    this._state = { ...this._state, documentWidth: width, documentHeight: height, ...lines };
  }

  private _linesAfter(change: DocumentTransform, width: number, height: number): Pick<DrawingState, 'symmetry' | 'guides'> {
    const { symmetry, guides } = this._state;
    return { symmetry: transformSymmetry(symmetry, width, height, change), guides: transformGuides(guides, width, height, change) };
  }

  private _setGuides(change: Partial<GuideSettings>) {
    const { guides, documentWidth, documentHeight } = this._state;
    this._state = { ...this._state, guides: normalizeGuides({ ...guides, ...change }, documentWidth, documentHeight) };
    this._markDirty('setting');
  }

  private _toggleGuides() {
    const { on, kind } = this._state.guides;
    this._setGuides({ on: !on });
    this.canvas?.announce?.(`${guideNames[kind]} ${on ? 'off' : 'on'}`);
  }

  /** The mode the shortcut turns back on; null before it was ever on. */
  private _lastSymmetryMode: SymmetryMode | null = null;
  /** Symmetry as it was before Child Mode, whose butterfly is always the plain one; null outside it. */
  private _symmetryBeforeChild: { settings: SymmetrySettings; last: SymmetryMode | null } | null = null;

  private _toggleSymmetry() {
    if (this._state.symmetry.mode !== 'off') this._setSymmetry({ mode: 'off' });
    else this._setSymmetry(this._state.childMode ? { ...NO_SYMMETRY, mode: 'horizontal' } : { mode: this._lastSymmetryMode ?? 'horizontal' });
  }

  /** Child Mode has a butterfly down the middle, or nothing, and gives back what was set up before it. */
  private _symmetryForChildMode(on: boolean) {
    const before = this._symmetryBeforeChild;
    if (on) {
      this._symmetryBeforeChild = { settings: this._state.symmetry, last: this._lastSymmetryMode };
      this._setSymmetry({ ...NO_SYMMETRY, mode: this._state.symmetry.mode === 'off' ? 'off' : 'horizontal' });
    } else if (before) {
      this._symmetryBeforeChild = null;
      this._setSymmetry(before.settings);
      this._lastSymmetryMode = before.last;
    }
  }

  private _setSymmetry(symmetry: Partial<SymmetrySettings>) {
    const next = normalizeSymmetry({ ...this._state.symmetry, ...symmetry }, this._state.documentWidth, this._state.documentHeight);
    if (next.mode !== 'off') this._lastSymmetryMode = next.mode;
    else if (this._state.symmetry.mode !== 'off') this._lastSymmetryMode = this._state.symmetry.mode;
    this._state = { ...this._state, symmetry: next };
    this._markDirty('setting');
  }

  /**
   * Has what is held put on its layer before the layer list changes around it,
   * or it would go on one that is replaced by then, and commits a pasted or
   * dropped image's float. Cancelling that removes its layer and that layer's
   * history, and the indices of other reorders and deletions would then be off
   * by one.
   */
  private _settleForStack() {
    this.canvas?.finishStroke();
    if (this.canvas?.hasExternalFloat) this.canvas.commitTransform();
  }

  /**
   * Does to the stack what `make` makes of it: all of it as one undo step, or
   * where that fails, for lack of memory as a rule, nothing, and a notice says so.
   */
  private _changeStack(make: (state: DrawingState) => StackChange | null): boolean {
    let change: StackChange | null;
    try {
      change = make(this._state);
    } catch (err) {
      this._onChangeFailed(err);
      return false;
    }
    if (!change) return false;
    this._state = this._withRing({ ...this._state, layers: change.layers, activeLayerId: change.activeLayerId });
    this.canvas?.pushLayerOperation(change.entry);
    this._markDirty();
    return true;
  }

  /** `state` with its layer edited and not its mask, if another layer is active than now or that mask is gone. */
  private _withRing(state: DrawingState): DrawingState {
    const { layers, activeLayerId } = state;
    const stays = activeLayerId === this._state.activeLayerId && layers.some(l => l.id === activeLayerId && l.mask);
    return stays ? state : { ...state, editMask: false, maskAlone: false };
  }

  /** Makes a layer active, with what is painted on next its mask or itself. */
  private _editMask(id: string, onMask: boolean, alone = false) {
    const layer = this._state.layers.find(l => l.id === id), { activeLayerId, editMask, maskAlone } = this._state;
    if (!layer) return;
    onMask &&= !!layer.mask && !this._state.childMode;
    if (id === activeLayerId && onMask === editMask && alone === maskAlone) return;
    if (id !== activeLayerId || onMask !== editMask) this.canvas?.finishWork();
    this._state = { ...this._state, activeLayerId: id, editMask: onMask, maskAlone: alone && onMask };
    if (id !== activeLayerId) this._markDirty('setting');
  }

  /** Does something with a layer's mask. */
  private _maskCommand(command: MaskCommand, id: string) {
    const layer = this._state.layers.find(l => l.id === id)!, { activeLayerId, editMask, maskAlone, documentWidth, documentHeight } = this._state;
    const size = { width: documentWidth, height: documentHeight }, active = id === activeLayerId;
    switch (command) {
      case 'add-mask':
      case 'add-hiding-mask':
        this._whenSettled(() => {
          this.canvas?.finishWork();
          const selection = this.canvas?.selection ?? null, hides = command === 'add-hiding-mask';
          if (!this._changeStack(({ layers }) => addMask(layers, id, size, selection, hides))) return;
          // A group's paint goes there as it is; what is moved is still the group.
          if (layer.kind !== 'group') this._state = { ...this._state, editMask: true };
          this._state = { ...this._state, maskColor: hides || selection ? '#ffffff' : '#000000' };
        });
        return;
      case 'switch-mask':
        this._editMask(id, !(active && editMask));
        return;
      case 'show-mask':
        if (active && maskAlone) {
          this._editMask(id, true);
          return;
        }
        this._editMask(id, true, true);
        this._provider.setValue(this._buildContextValue());
        if (this.canvas && !this.canvas.canShowMask()) this._editMask(id, true);
        return;
      case 'select-mask':
        this._whenSettled(() => this.canvas.selectMask(id, 'new'));
        return;
    }
    this.canvas?.finishWork();
    const make = {
      'toggle-mask': toggleMask, 'invert-mask': invertMask, 'link-mask': toggleMaskLink, 'apply-mask': applyMask, 'delete-mask': deleteMask,
    }[command];
    this._changeStack(({ layers }) => make(layers, id));
  }

  /** A change of the layers, or a step back or forward, failed before any of it was done. (A canvas that can't be had is a RangeError.) */
  private _onChangeFailed(err: unknown) {
    console.error('Could not change the drawing:', err);
    this._notice = `${err instanceof RangeError ? 'There isn\u2019t enough memory for that' : 'That didn\u2019t work'}. Nothing was changed.`;
  }

  /** Adds an empty layer and makes it the active one: in Child Mode, which shows no layers, on top of all. Returns its id, or null. */
  private _addLayer(name?: string, { endsSelection = false, image = false }: AddLayerOptions = {}): string | null {
    this.canvas?.finishWork();
    const counted = this._layerCounter;
    const added = this._changeStack(({ layers, activeLayerId, childMode, documentWidth, documentHeight }) => {
      const layer = this._createLayer(documentWidth, documentHeight);
      if (name) layer.name = name;
      const change = addLayer(
        layers, activeLayerId, layer, childMode ? { parent: null, above: layers.at(-1)?.id ?? null } : image ? imagePlace(layers, activeLayerId) : undefined);
      const selected = endsSelection ? this.canvas?.selection : null;
      return selected ? { ...change, entry: { ...change.entry, selection: { before: selected, after: null } } } : change;
    });
    // The number in its own name wasn't used.
    if (!added || name) this._layerCounter = counted;
    if (!added) return null;
    // What it is for goes on at once.
    this._provider.setValue(this._buildContextValue());
    return this._state.activeLayerId;
  }

  /** The layer that was active before Child Mode first chose another by itself, to go back to on leaving. */
  private _activeBeforeChild: string | null = null;

  /** Whether Child Mode has the eraser in hand with nothing it could rub out: its button is disabled then, too. */
  private get _erasesNothing(): boolean {
    const { childMode, activeTool, layers, activeLayerId } = this._state;
    return childMode && activeTool === 'eraser' && paintPlace(layers, activeLayerId) === null;
  }

  private _takePaintPlace(mayAdd: boolean): boolean {
    const { layers, activeLayerId } = this._state, place = paintPlace(layers, activeLayerId);
    if (place === activeLayerId) return true;
    if (place === null ? !mayAdd || this._addLayer() === null : false) return false;
    this._activeBeforeChild ??= activeLayerId;
    if (place !== null) {
      this.canvas?.finishWork();
      this._state = { ...this._state, activeLayerId: place, editMask: false, maskAlone: false };
      this._markDirty('setting');
      this._provider.setValue(this._buildContextValue());
    }
    return true;
  }

  // --- Adjustments ---

  /** Where the box with its settings ends on the canvas. */
  private _coveredTo = () => {
    const box = this._adjustmentEditor;
    return box ? box.offsetTop + box.offsetHeight : 0;
  };

  /** How much of the canvas the phone's sheet with them takes, from below, beside the toolbar, which it lies over as well. */
  @state() private _sheetCovers = 0;
  private _onEditorResized = () => {
    this._sheetCovers = Math.max(0, (this._adjustmentEditor?.offsetHeight ?? 0) - (this._toolbar?.offsetHeight ?? 0));
  };

  /** A crop is being set up on the canvas. */
  @state() private _cropping = false;

  /** The box would cover a handle of that. (The phone's sheet closes as the crop's buttons come.) */
  private get _cropHidesBox(): boolean {
    return this._cropping && !(this._isMobile && !this._isLow);
  }

  /** The adjustment whose editor is shown. One of a kind not known here has none. */
  private get _adjusted(): string | null {
    const { layers, activeLayerId, childMode } = this._state;
    if (!this._adjusting || childMode || this._readOnly || this._switching || this._cropHidesBox) return null;
    const layer = layers.find(l => l.id === activeLayerId);
    return layer?.kind === 'adjustment' && ADJUSTMENTS.has(layer.adjustment.type) ? layer.id : null;
  }

  private _addAdjustment(type: string, byKey = false) {
    if (!this._imageEditable || this._state.childMode || this.canvas?.isGestureActive?.()) return;
    this._whenSettled(() => {
      this.canvas?.finishWork();
      const selection = this.canvas?.selection ?? null;
      if (!this._changeStack(({ layers, activeLayerId, documentWidth, documentHeight }) => (
        addAdjustment(layers, activeLayerId, type, { width: documentWidth, height: documentHeight }, selection)))) return;
      // As with any new mask.
      this._state = { ...this._state, maskColor: selection ? '#ffffff' : '#000000' };
      this._editAdjustment(this._state.activeLayerId, byKey);
    });
  }

  /**
   * The step under way of a slider that is held: while it is, every change is
   * seen but none recorded, and the canvas keeps the step it will be.
   */
  private _heldStep<T extends 'opacity' | 'props'>(type: T, layerId: string) {
    const open = this.canvas?.openStep;
    return open?.type === type && open.layerId === layerId ? open as Extract<HistoryEntry, { type: T }> : null;
  }

  /** Sets one thing of a layer, as a step of its own. */
  private _setOfLayer(id: string, to: Partial<Layer>, entry: HistoryEntry) {
    // What a tool or slider still holds goes on the layers there are now, and these are copies of them.
    this.canvas?.recordOpenStep();
    this._state = { ...this._state, layers: this._state.layers.map(l => (l.id === id ? { ...l, ...to } as Layer : l)) };
    this.canvas?.pushLayerOperation(entry);
    this._markDirty();
  }

  private _setOpacity(id: string, opacity: number, done: boolean) {
    const layer = this._state.layers.find(l => l.id === id);
    if (!layer || !this._imageEditable) return;
    const held = this._heldStep('opacity', id), before = held?.before ?? layer.opacity, after = Math.max(0, Math.min(1, Number.isFinite(opacity) ? opacity : 1));
    if (!held) {
      if (after === before) return;
      this.canvas?.recordOpenStep();
    }
    if (after !== layer.opacity) {
      this._state = { ...this._state, layers: this._state.layers.map(l => (l === layer ? { ...layer, opacity: after } : l)) };
      this._markDirty();
    }
    this.canvas?.holdStep(after === before ? null : { type: 'opacity', layerId: id, before, after });
    if (done) this.canvas?.recordOpenStep();
  }

  private _setAdjustment(id: string, settings: Adjustment['settings'], done: boolean) {
    const layer = this._state.layers.find(l => l.id === id);
    if (layer?.kind !== 'adjustment' || !this._imageEditable || this._state.childMode) return;
    const held = this._heldStep('props', id), before = held?.before.adjustment ?? layer.adjustment;
    // One that says the same stays the very one, or as it is let go of everything would be made again.
    const set = { ...before, settings }, after = [before, layer.adjustment].find(one => sameAdjustment(one, set)) ?? set;
    if (!held) {
      if (after === before) return;
      this.canvas?.recordOpenStep();
    }
    if (after !== layer.adjustment) {
      this._state = { ...this._state, layers: this._state.layers.map(l => (l === layer ? { ...layer, adjustment: after } : l)) };
      this._markDirty();
    }
    this.canvas?.holdStep(after === before ? null : { type: 'props', layerId: id, before: { adjustment: before }, after: { adjustment: after } });
    if (done) this.canvas?.recordOpenStep();
  }

  private _editAdjustment(id: string | null, byKey = false) {
    if (id === null) {
      // A slider that is held goes with it.
      this.canvas?.recordOpenStep();
      this._adjusting = false;
      return;
    }
    if (id !== this._state.activeLayerId) this._editMask(id, false);
    this._adjusting = true;
    this._adjustingByKey = byKey;
    if (this._cropHidesBox) this._say('The settings show again once the crop is applied or cancelled.');
    // The phone's sheet with the list would cover it.
    if (this._isMobile && this._state.layersPanelOpen) this._state = { ...this._state, layersPanelOpen: false };
    if (byKey) void this.updateComplete.then(() => this._adjustmentEditor?.focusFirst());
  }

  /**
   * Does something with layers: the marked ones, or else the active one. Mid-
   * gesture it does nothing, nor in Child Mode, which shows no layers.
   */
  private _layerCommand(command: LayerCommand, ids: readonly string[] = [this._state.activeLayerId]) {
    if (!this._imageEditable || this._state.childMode || this.canvas?.isGestureActive?.()) return;
    const refusal = layerCommandRefusal(command, this._state.layers, ids);
    if (refusal) {
      this.canvas?.say?.(refusal);
      return;
    }
    const { says, layers } = LAYER_COMMANDS[command].long ?? { says: TRANSFORMING, layers: () => 0 };
    this._soonDone(says, () => this._runLayerCommand(command, ids), layers(this._state.layers, ids) * this._pagePixels);
  }

  private _runLayerCommand(command: LayerCommand, ids: readonly string[]) {
    switch (command) {
      case 'add':
        this._addLayer();
        return;
      case 'select-pixels':
        this._whenSettled(() => this.canvas.selectLayerPixels(ids[0], 'new'));
        return;
      case 'duplicate':
        // Of what is selected, if that is yet to be known.
        this._whenSettled(() => {
          this.canvas?.finishWork();
          const { layers } = this._state;
          if (this._duplicate(ids)) this._announce(command, layers, ids);
        });
        return;
      case 'add-mask':
      case 'add-hiding-mask':
      case 'switch-mask':
      case 'select-mask':
      case 'toggle-mask':
      case 'show-mask':
      case 'invert-mask':
      case 'link-mask':
      case 'apply-mask':
      case 'delete-mask':
        this._maskCommand(command, ids[0]);
        return;
      case 'delete': {
        this._settleForStack();
        const { layers, activeLayerId } = this._state;
        // Work on a layer that stays goes on, but not on a group, of whose layers one may go.
        if (this.canvas?.transformsGroup || ids.some(id => id === activeLayerId || descendants(layers, id).some(layer => layer.id === activeLayerId))) this.canvas?.finishWork();
        break;
      }
      default:
        this.canvas?.finishWork();
    }
    const before = this._state.layers;
    const changed = this._changeStack(({ layers, activeLayerId, documentWidth, documentHeight }) => {
      const size = { width: documentWidth, height: documentHeight };
      switch (command) {
        case 'delete': return deleteLayers(layers, activeLayerId, ids);
        case 'group': return groupLayers(layers, activeLayerId, ids);
        case 'ungroup': return ungroupLayers(layers, activeLayerId, ids);
        case 'clip': return this._toggleClipping(layers, activeLayerId, ids);
        case 'apply-filter': return applyFilter(layers, activeLayerId, ids[0], size);
        case 'merge': return mergeLayers(layers, activeLayerId, ids, size);
        case 'merge-visible': return mergeVisible(layers, activeLayerId, size);
        case 'flatten': return flattenLayers(layers, activeLayerId, size);
      }
    });
    if (changed) this._announce(command, before, ids);
  }

  private _announce(command: LayerCommand, before: readonly Layer[], ids: readonly string[]) {
    const { layers, activeLayerId } = this._state, done = layerCommandDone(command, before, ids, layers, activeLayerId);
    if (!done) return;
    // A filter on a group that is no more leaves what was in that in view, looking otherwise.
    if (command === 'ungroup' && filtersLost(before, ids, layers).some(({ id, opacity }) => opacity > 0 && isShown(before, id))) {
      // (Another layer is active, which would take the message off.)
      this._provider.setValue(this._buildContextValue());
      this.canvas?.say?.(done);
    } else {
      this.canvas?.announce?.(done);
    }
  }

  /** The step by which a filter came to work on all below it: until something else is moved, it goes back by that to where it was. */
  private _loosened: { id: string; step: StackEntry } | null = null;

  /** Clips layers, or releases them; for a filter that is to work on one layer, or on all below. */
  private _toggleClipping(layers: readonly Layer[], activeId: string, ids: readonly string[]): StackChange | null {
    const [id] = ids, loosened = ids.length === 1 && this._loosened?.id === id ? this._loosened : null;
    const layer = layers.find(l => l.id === id), back = loosened && !layer?.clipped ? putBack(layers, activeId, loosened.step) : null;
    if (back) return back;
    const change = toggleClipping(layers, activeId, ids);
    // (Where it only stays where it was, clipping it again brings it back.)
    if (layer?.clipped && isFilter(layer)) this._loosened = ids.length === 1 && change?.entry.type === 'stack' ? { id, step: change.entry } : null;
    return change;
  }

  /** Copies layers, or of a single one with pixels only what is selected, if anything is. */
  private _duplicate(ids: readonly string[]): boolean {
    return this._changeStack(({ layers, activeLayerId }) => {
      const selection = this.canvas?.selection;
      if (ids.length > 1 || !this._pixelLayer(ids[0]) || !selection || selection.everything) return duplicateLayers(layers, activeLayerId, ids);
      const part = this.canvas.selectedPart(ids[0]);
      return part && addCopy(layers, activeLayerId, ids[0], part);
    });
  }

  private _buildContextValue(): DrawingContextValue {
    return this._longWork.comesFirst(this._contextValue(), LOOKS, FOR_WHAT_IS_NEXT);
  }

  private _contextValue(): DrawingContextValue {
    const lastSelection = this.canvas?.lastSelection;
    return {
      state: this._state,
      setTool: (tool: ToolType) => this._setTool(tool),
      setStrokeColor: (color: string) => {
        this._state = { ...this._state, strokeColor: color };
        this._markDirty('setting');
      },
      setFillColor: (color: string) => {
        this._state = { ...this._state, fillColor: color };
        this._markDirty('setting');
      },
      colours: this._colours,
      setColours: (change: Partial<ColourSettings>) => this._setColours(change),
      palettes: this._palettes.list,
      loadPalettes: () => { void this._palettes.load(); },
      putPalettes: palettes => this._palettes.put(palettes),
      deletePalette: id => this._palettes.delete(id),
      paletteFrom: picture => this._paletteFrom(picture),
      importPalettes: file => this._importPalettes(file),
      exportPalette: (palette, format) => this._exportPalette(palette, format),
      pickFromDrawing: (of: ColourUse, ended?: PickEnded) => this.canvas?.pickColour(of, ended),
      setUseFill: (useFill: boolean) => {
        this._state = { ...this._state, useFill };
        this._markDirty('setting');
      },
      setBrushSize: (size: number) => {
        const safe = Number.isNaN(size) ? this._state.brush.size : size;
        this._updateBrush({ size: Math.max(MIN_BRUSH_SIZE, Math.min(MAX_BRUSH_SIZE, safe)) });
      },
      setStampSize: (size: number) => {
        this._updateStampSize(size);
      },
      setSmudge: (change: Partial<SmudgeSettings>) => this._updateSmudge(change),
      setLiquify: (change: Partial<LiquifySettings>) => this._updateLiquify(change),
      setGradient: (change: Partial<GradientSettings>, stop?: number) => this._updateGradient(change, stop),
      holdGradient: (isHeld: boolean) => { this._gradientHeld = isHeld && this._state.activeTool === 'gradient'; },
      gradients: this._gradients.list,
      saveGradient: (stops: readonly GradientStop[], was?: GradientPreset) => this._gradients.save(stops, was),
      removeGradient: (id: string) => this._gradients.remove(id),
      setFillTolerance: (tolerance: number) => {
        this._state = { ...this._state, fillTolerance: normalizeFillTolerance(tolerance, this._state.fillTolerance) };
        this._markDirty('setting');
      },
      setSelectOptions: (options: Partial<SelectOptions>) => this._setSelectOptions(options),
      setSelectMode: (selectMode: SelectMode) => {
        this.canvas?.finishMoving?.();
        this._state = { ...this._state, selectMode };
      },
      setStampImage: (img: HTMLImageElement | null, stampId: string | null = null) => {
        this._state = { ...this._state, stampImage: img, activeStampId: img ? stampId : null };
        this._markDirty('setting');
      },
      undo: () => this.canvas?.undo(),
      redo: () => this.canvas?.redo(),
      clearCanvas: (allLayers = false) => {
        // Also reached from a confirm answered late: nothing changes in a
        // read-only, switching or replaced document.
        if (!this._imageEditable) return;
        const clear = () => {
          if (allLayers) this._whenSettled(() => this._clearAllLayers());
          else this._whenSettled(() => this.canvas?.clearCanvas(), { onLayer: true });
        };
        this._soonDone('Clearing\u2026', clear, allLayers ? copied(this._state.layers.filter(isPixelLayer).length * this._pagePixels) : this._pagePixels);
      },
      imageCommand: (command: ImageCommand) => this._imageCommand(command),
      viewCommand: (command: ViewCommand) => { if (this._viewTurns) this.canvas.viewCommand(command); },
      turnView: (angle: number, options?: { quiet?: boolean }) => { if (this._viewTurns) this.canvas.turnView(angle, options); },
      gestures: this._gestures,
      setGestures: (change: Partial<GestureSettings>) => this._setGestures(change),
      selectionCommand: (command: SelectionCommand) => this._selectionCommand(command),
      endShading: () => this.canvas?.shadeSelection?.(false),
      selectLayerPixels: (layerId: string, how: SelectMode) => {
        if (this._selectionEditable) this._soonDone(TRANSFORMING, () => this._whenSettled(() => this.canvas.selectLayerPixels(layerId, how)));
      },
      imageEditable: this._imageEditable,
      saveCanvas: () => this._requestSave(),
      drawSmall: this._drawSmall,
      embedded: this.embedded,
      // Layer operations
      addLayer: (name?: string, options?: AddLayerOptions) => this._addLayer(name, options),
      takePaintPlace: (mayAdd: boolean) => this._takePaintPlace(mayAdd),
      layerCommand: (command: LayerCommand, ids?: readonly string[]) => this._layerCommand(command, ids),
      moveLayers: (ids: readonly string[], place: Place) => {
        // A row may still be dragged when the project can't be changed any more.
        if (!this._imageEditable || this._state.childMode) return false;
        this._settleForStack();
        // What goes along with a group was settled as its transform began.
        if (this.canvas?.transformsGroup) this.canvas.finishWork();
        return this._changeStack(({ layers, activeLayerId }) => moveLayers(layers, activeLayerId, ids, place));
      },
      setGroupClosed: (id: string, closed: boolean) => {
        const group = this._state.layers.find(l => l.id === id);
        if (group?.kind !== 'group' || (group.closed === true) === closed) return;
        // Nothing of the picture changes, so the array it is kept for stays.
        if (closed) group.closed = true;
        else delete group.closed;
        this._state = { ...this._state };
        this._markDirty('setting');
      },
      setActiveLayer: (id: string) => {
        if (!this._state.layers.some(l => l.id === id)) return;
        if (id !== this._state.activeLayerId) this._soonDone(TRANSFORMING, () => this._editMask(id, false));
      },
      editMask: (id: string, onMask: boolean) => this._soonDone(TRANSFORMING, () => this._editMask(id, onMask)),
      addAdjustment: (type: string, byKey?: boolean) => this._soonDone(TRANSFORMING, () => this._addAdjustment(type, byKey)),
      setAdjustment: (id: string, settings: Adjustment['settings'], done: boolean) => this._setAdjustment(id, settings, done),
      adjusting: this._adjusted,
      editAdjustment: (id: string | null, byKey?: boolean) => this._editAdjustment(id, byKey),
      showWithout: (id: string | null) => this.canvas?.showWithout(id),
      histogramBelow: (id: string) => this.canvas?.histogramBelow(id) ?? null,
      setMaskColor: (maskColor: string) => { this._state = { ...this._state, maskColor }; },
      selectMask: (layerId: string, how: SelectMode) => {
        if (this._selectionEditable) this._soonDone(TRANSFORMING, () => this._whenSettled(() => this.canvas.selectMask(layerId, how)));
      },
      setLayerVisibility: (id: string, visible: boolean) => {
        const layer = this._state.layers.find(l => l.id === id);
        if (layer && layer.visible !== visible) this._setOfLayer(id, { visible }, { type: 'visibility', layerId: id, before: layer.visible, after: visible });
      },
      setLayerOpacity: (id: string, opacity: number, done: boolean) => this._setOpacity(id, opacity, done),
      renameLayer: (id: string, name: string) => {
        const layer = this._state.layers.find(l => l.id === id);
        if (layer && layer.name !== name) this._setOfLayer(id, { name }, { type: 'rename', layerId: id, before: layer.name, after: name });
      },
      setLayerBlendMode: (id: string, mode: GroupBlendMode) => {
        const layer = this._state.layers.find(l => l.id === id);
        if (!layer || layer.blendMode === mode || (mode === 'pass-through' && layer.kind !== 'group')) return;
        this._setOfLayer(id, { blendMode: mode } as Partial<Layer>, { type: 'blend-mode', layerId: id, before: layer.blendMode, after: mode });
      },
      setLayerAlphaLocked: (id: string, locked: boolean) => {
        const layer = this._pixelLayer(id), before = layer?.alphaLocked === true;
        if (layer && before !== locked) this._setOfLayer(id, { alphaLocked: locked }, { type: 'alpha-lock', layerId: id, before, after: locked });
      },
      toggleLayersPanel: () => {
        this._state = { ...this._state, layersPanelOpen: !this._state.layersPanelOpen };
        this._markDirty('setting');
      },
      setCropAspectRatio: (ratio: string) => {
        this._state = { ...this._state, cropAspectRatio: ratio };
        this._markDirty('setting');
      },
      setFontFamily: (family: string) => {
        this._state = { ...this._state, fontFamily: family };
        this._markDirty('setting');
      },
      setFontSize: (size: number) => {
        const safe = Number.isFinite(size) ? size : MIN_FONT_SIZE;
        this._state = { ...this._state, fontSize: Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, safe)) };
        this._markDirty('setting');
      },
      setFontBold: (bold: boolean) => {
        this._state = { ...this._state, fontBold: bold };
        this._markDirty('setting');
      },
      setFontItalic: (italic: boolean) => {
        this._state = { ...this._state, fontItalic: italic };
        this._markDirty('setting');
      },
      setBrush: (partial: Partial<BrushDescriptor>) => { this._updateBrush(partial); },
      setBrushTip: (tip: Partial<TipDescriptor>) => {
        this._updateBrush({ tip: { ...this._state.brush.tip, ...tip } });
      },
      setBrushInk: (ink: Partial<InkDescriptor>) => {
        this._updateBrush({ ink: { ...this._state.brush.ink, ...ink } });
      },
      setBrushDynamics: (dynamics: Partial<BrushDynamics>) => {
        this._updateBrush({ dynamics: { ...this._state.brush.dynamics, ...dynamics } });
      },
      setBrushJitter: (jitter: Partial<BrushJitter>) => {
        this._updateBrush({ jitter: { ...this._state.brush.jitter, ...jitter } });
      },
      setBrushScatter: (scatter: Partial<BrushScatter>) => {
        this._updateBrush({ scatter: { ...this._state.brush.scatter, ...scatter } });
      },
      setBrushColorDynamics: (color: Partial<BrushColorDynamics>) => {
        this._updateBrush({ color: { ...this._state.brush.color, ...color } });
      },
      setBrushFade: (fade: Partial<BrushFade>) => {
        this._updateBrush({ fade: { ...this._state.brush.fade, ...fade } });
      },
      setBrushTexture: (texture: Partial<BrushTexture>) => {
        this._updateBrush({ texture: { ...this._state.brush.texture, ...texture } });
      },
      selectPreset: (presetId: string) => {
        const preset = getPresetById(presetId) ?? this._userPresets().find(p => p.id === presetId);
        if (!preset) return;
        const desc = preset.descriptor;
        this._state = {
          ...this._state,
          brush: copyDescriptor(desc),
          activePreset: presetId,
          isPresetModified: false,
        };
        this._markDirty('setting');
      },
      userTips: this._library?.tips ?? [],
      userPresets: this._userPresets(),
      defineBrushFromSelection: async () => {
        const image = await new Promise<ImageData | null | undefined>(resolve => {
          this._whenSettled(() => {
            this.canvas?.finishSelecting?.();
            resolve(this.canvas?.getSelectedImage());
          }, { onLayer: true, dropped: () => resolve(null) });
        });
        if (!image) return 'Select part of the image first.';
        const mask = maskFromImageData(image);
        if (!mask) return 'The selection has nothing to paint with: it is all white or transparent.';
        return this._defineBrush(mask, `Brush ${this._userPresets().length + 1}`);
      },
      defineBrushFromFile: async (file: Blob, name?: string) => {
        let mask;
        try {
          mask = await maskFromImageFile(file);
        } catch {
          return 'That file could not be read as an image.';
        }
        if (!mask) return 'The image has nothing to paint with: it is all white or transparent.';
        return this._defineBrush(mask, name?.replace(/\.[^.]*$/, '').trim() || `Brush ${this._userPresets().length + 1}`);
      },
      loadUserTips: (groups?: string[]) => {
        const wanted = groups ? new Set(groups) : null;
        for (const p of this._library?.presets ?? []) {
          if (p.tipId && (!wanted || wanted.has(p.group ?? ''))) void this._library!.ensureTip(p.tipId);
        }
      },
      importBrushFile: (file: File, onProgress?: (fraction: number) => void) => this._importBrushFile(file, onProgress),
      deleteUserGroup: async (group: string) => {
        const count = this._library?.presets.filter(p => p.group === group).length ?? 0;
        if (count === 0) return;
        const ok = await this._confirm({
          message: `Delete the ${count === 1 ? 'brush' : `${count} brushes`} imported from "${group}"? Projects that use their tips will paint with a round tip.`,
          confirmLabel: 'Delete',
          danger: true,
        });
        if (!ok) return;
        try {
          await this._trackBrushOp(Promise.resolve(this._library?.removeGroup(group)));
        } catch (err) {
          this._notice = await this._brushStorageMessage(err);
        }
      },
      selectUserTip: (tipId: string) => {
        const meta = this._library?.tipMeta(tipId);
        if (!meta) return;
        this._updateBrush({
          tip: { ...getDefaultTipDescriptor('image'), imageId: tipId },
          spacing: meta.spacing,
        });
      },
      deleteUserPreset: async (presetId: string) => {
        // The tip goes with the last preset that uses it, and other projects' brushes with it.
        const tipId = this._library?.presets.find(p => p.id === presetId)?.tipId;
        if (tipId && !this._library!.presets.some(p => p.id !== presetId && p.tipId === tipId)) {
          const ok = await this._confirm({
            message: 'Delete this brush and its tip image? Projects that use the tip will paint with a round tip.',
            confirmLabel: 'Delete',
            danger: true,
          });
          if (!ok) return;
        }
        try {
          await this._trackBrushOp(Promise.resolve(this._library?.removePreset(presetId)));
        } catch (err) {
          this._notice = await this._brushStorageMessage(err);
        }
      },
      deleteUserTip: async (tipId: string) => {
        const uses = this._library?.presets.filter(p => p.tipId === tipId).length ?? 0;
        const ok = await this._confirm({
          message: uses > 0
            ? `Delete this tip and the ${uses === 1 ? 'brush' : `${uses} brushes`} made from it? Projects that use it will paint with a round tip.`
            : 'Delete this tip? Projects that use it will paint with a round tip.',
          confirmLabel: 'Delete',
          danger: true,
        });
        if (!ok) return;
        try {
          await this._trackBrushOp(Promise.resolve(this._library?.removeTip(tipId)));
        } catch (err) {
          this._notice = await this._brushStorageMessage(err);
        }
      },
      setEyedropperSampleAll: (v: boolean) => { this._state = { ...this._state, eyedropperSampleAll: v }; this._markDirty('setting'); },
      setStabilizer: (percent: number) => {
        this._state = { ...this._state, stabilizer: normalizeStabilizer(percent, this._state.stabilizer) };
        this._markDirty('setting');
      },
      setSymmetry: (symmetry: Partial<SymmetrySettings>) => this._setSymmetry(symmetry),
      toggleSymmetry: () => this._toggleSymmetry(),
      placeSymmetryCentre: () => this.canvas?.placeSymmetryCentre(),
      setGuides: (guides: Partial<GuideSettings>) => this._setGuides(guides),
      toggleGuides: () => this._toggleGuides(),
      editGuidePoints: () => this.canvas?.editGuidePoints(),
      confirm: (options: ConfirmOptions) => this._confirm(options),
      canUndo: this._canUndo,
      canRedo: this._canRedo,
      // Project operations
      currentProject: this._currentProject,
      projectList: this._projectList,
      saving: this._saving,
      isMobile: this._isMobile,
      switchProject: (id: string) => {
        if (id !== this._currentProject?.id) this._switchTo(id);
      },
      createProject: (name: string, width: number, height: number, background = 'white') => {
        const request = ++this._switchRequest;
        const doCreate = async () => {
          if (!(await this._beginSwitch(request))) return;
          // Announced once this tab has it open (and locked), not before: a
          // tab that listed it meanwhile could open it, and the delete below
          // doesn't check for that.
          const meta = await this._createProject(name).catch(err => {
            if (err instanceof StorageQuotaError) this._notice = [...(this._notice ? [this._notice] : []), NO_ROOM_FOR_PROJECT].join(' ');
            throw err;
          });
          this._projectList = await this._backend!.projects.list();
          if (request !== this._switchRequest) {
            // Never opened, so nothing is in it: don't leave an empty project behind.
            await this._projectService!.deleteProject(meta.id).catch(() => {});
            this._announceProjects();
            this._projectList = await this._backend!.projects.list();
            return;
          }
          try {
            await this._enterOrReturn(meta, async () => {
              await this._resetToFreshProject(width, height, background === 'white' ? '#ffffff' : null);
              this.canvas?.resetView();
            });
          } catch (err) {
            this._notice = noDocumentNotice(err);
            throw err;
          }
          this._announceProjects();
          this._markDirty();
        };
        doCreate()
          .catch(err => console.error('Create project failed:', err))
          .finally(() => this._endSwitch(request));
      },
      projectCommand: (command: ProjectCommand, projectId?: string) => this._projectCommand(command, projectId),
      betweenProjects: this._betweenProjects,
      timeLapse: this._timeLapse,
      deleteProject: (id: string) => {
        const deletingCurrent = id === this._currentProject?.id;
        const request = deletingCurrent ? ++this._switchRequest : this._switchRequest;
        const doDelete = async () => {
          if (deletingCurrent) {
            if (!(await this._beginSwitch(request, true))) return;
          } else {
            this.canvas?.finishWork();
            if (this._savePromise || this._dirty) await this._flushPendingSaveAndWait();
          }
          // Its own deletion isn't a deletion by another tab, and nothing saves it back.
          this._deletingProject = id;
          try {
            // Another tab editing it would lose what it has not stored.
            if (!(await this._deleteUnlessOpenElsewhere(id))) {
              this._notice = 'That project is open in another tab. Close it there to delete it.';
              return;
            }
            this._announceProjects();
            // The room it took may be what a failing save needed.
            if (!deletingCurrent && this._saveError) this._retrySaveNow();
            this._projectList = await this._backend!.projects.list();
            const next = await this._firstToOpen(this._projectList);
            if (request !== this._switchRequest && deletingCurrent) return;
            if (id === this._currentProject?.id) {
              if (next) await this._enterProject(next, () => this._loadProject(next.id), true);
              else await this._enterNewProject();
            }
          } finally {
            if (this._deletingProject === id) this._deletingProject = null;
          }
        };
        doDelete()
          .catch(err => console.error('Delete project failed:', err))
          .finally(() => { if (deletingCurrent) this._endSwitch(request); });
      },
      renameProject: (id: string, name: string) => {
        const doRename = async () => {
          const updated = await this._backend!.projects.update(id, { name });
          if (this._currentProject?.id === id) {
            this._currentProject = updated;
          }
          this._projectList = await this._backend!.projects.list();
          this._announceProjects();
        };
        doRename().catch(err => console.error('Rename project failed:', err));
      },
      selection: this._selection,
      selectionBusy: this._selectionBusy,
      canReselect: !this._selection && lastSelection?.width === this._state.documentWidth && lastSelection.height === this._state.documentHeight,
      transformActive: this.canvas?.isTransformActive() ?? false,
      cropping: this._cropping,
      getTransformValues: () => this.canvas?.getTransformValues() ?? null,
      setTransformValue: (key: string, value: number | boolean) => this.canvas?.setTransformValue(key, value),
      setChildMode: (on: boolean) => {
        const changed = on !== this._state.childMode, back = this._activeBeforeChild;
        if (changed) {
          this._symmetryForChildMode(on);
          if (!on && this._state.layers.some(l => l.id === back)) {
            this.canvas?.finishWork();
            this._state = { ...this._state, activeLayerId: back! };
          }
          this._activeBeforeChild = null;
          // What is under way on a mask ends there: none is edited in Child Mode.
          if (on && editedMask(this._state)) this.canvas?.finishWork();
          this._state = { ...this._state, editMask: false, maskAlone: false };
        }
        this._state = { ...this._state, childMode: on };
        this.canvas?.shadeSelection?.(false);
        // Leaving it on a wide screen: the full layout again.
        if (!on && this._layoutWidth > 0) this._updateMobileLayout(this._layoutWidth);
        // Switch to pencil when entering child mode if current tool isn't child-friendly
        if (on && !CHILD_TOOL_SET.has(this._state.activeTool)) {
          // As any tool switch does: a float, crop or text in progress ends.
          if (this.canvas?.isTransformActive()) this.canvas.commitTransform();
          this.canvas?.cancelCrop();
          this.canvas?.finishWork();
          this._state = { ...this._state, activeTool: 'pencil' };
        }
        this._markDirty('setting');
        // Its panel leaves the canvas another size, going and coming.
        if (changed) void this._frameInNewLayout();
      },
    };
  }

  override updated(changed: PropertyValues) {
    if (this._editorLeaves) {
      // The keyboard goes back to where it came from, or else to the drawing.
      this._editorLeaves = false;
      if (!this._adjustingByKey || !this._layersPanel?.focusAdjustment(this._state.activeLayerId)) this.focus({ preventScroll: true });
    }
    // A dialog left open over an editor that is now inert (read-only, or
    // switching) would answer for a document this tab no longer edits.
    // A hand-over may yet keep the project here (its save fails, or no one
    // is waiting): `_handOver` dismisses it once it is over, if read-only.
    // (A question asked while switching is the switch's own: see `_beginSwitch`.)
    // What was opened while another tab's save was waited for goes on as that ends.
    const came = (flag: '_readOnly' | '_switching' | '_handingOver' | '_replacing') => changed.has(flag) && this[flag];
    if (came('_readOnly') && !this._handingOver) this._dismissDialogs();
    else if (came('_switching')) {
      this.canvas?.dismissResizeDialog();
      this._dismissForms();
    }
    // A yes/no question is never left answerable over a read-only editor,
    // a hand-over or a document being replaced (its answer would land after).
    if (came('_readOnly') || came('_handingOver') || came('_replacing')) {
      this._confirmDialog?.dismiss();
      this._dismissForms();
    }
    if (this._tellsOfRecording) this._watchTelling();
    this._followTelling();
    // Nor is a document exported that is on its way out (a switch included).
    if (this._readOnly || this._handingOver || this._switching || this._replacing) this._exportDialog?.dismiss();
  }

  override willUpdate() {
    // Nothing edits again here after storage was upgraded elsewhere (a load
    // or hand-over under way may have made the tab editable since).
    if (this._updateRequired && !this._readOnly) this._readOnly = true;
    // (It may hold on to pictures.)
    if (this._noticeButton && this._noticeButton.of !== this._notice) this._noticeButton = null;
    this._syncTipImage();
    // In Child Mode the select tool is only there for a float (Ctrl/Cmd+T or a
    // paste), and nobody could tell why the canvas did nothing after that.
    // Others it hasn't at all, whatever a file says.
    if (this._state.childMode && ((this._state.activeTool === 'select' && this.canvas && !this.canvas.isTransformActive()) || NEVER_IN_CHILD_MODE.has(this._state.activeTool))) {
      this._state = { ...this._state, activeTool: 'pencil' };
    }
    if (this._state.activeTool !== 'gradient') this._gradientHeld = false;
    if (this._erasesNothing) this._state = { ...this._state, activeTool: 'pencil' };
    this._structured ||= this._state.layers.some(layer => layer.kind || layer.parent !== undefined || layer.clipped || layer.mask);
    // On a phone it doesn't come back by itself with the next one.
    if (this._isMobile && this._adjusting && this._state.layers.find(l => l.id === this._state.activeLayerId)?.kind !== 'adjustment') this._adjusting = false;
    this._editorLeaves = !this._adjusted && !!this._adjustmentEditor && this.shadowRoot!.activeElement === this._adjustmentEditor;
    this._syncRecorder();
    this._findTimeLapse();
    this._provider.setValue(this._buildContextValue());
    this.toggleAttribute('mobile', this._isMobile);
    // The overlay's project list belongs to one showing of the overlay.
    if (this._overlayProjects && !this._readOnly) this._overlayProjects = false;
  }

  private _onHistoryChange(e: CustomEvent) {
    this._recorder?.historyChanged();
    this._canUndo = e.detail.canUndo;
    this._canRedo = e.detail.canRedo;
    this._selectionBusy = this.canvas?.selectionBusy ?? false;
    // A float starting only makes Undo apply; nothing to save.
    if (e.detail.stackChanged !== false) {
      // A float committed just as the last save stored it merged (with the
      // entry its commit pushes, now on top): storage already has this, so
      // leaving needn't ask (the save still runs, finding nothing new).
      const history = e.detail.committedAsPreviewed ? this.canvas?.getHistory() : null;
      const top = history?.[this.canvas!.getHistoryIndex()];
      const stored = !!history && this._storedContentVersion === this._contentVersion
        && (top ?? null) === this._storedHistoryTop;
      // What is selected is saved, but isn't work that leaving would ask about.
      this._markDirty(e.detail.selectionOnly ? 'setting' : 'work');
      if (stored) this._storedContentVersion = this._contentVersion;
    }
    this._reportModified();
  }

  private _onSelectionChange() {
    const mask = this.canvas?.selection;
    this._selection = mask ? { bounds: mask.bounds!, everything: mask.everything } : null;
  }

  // ── The time-lapse ────────────────────────────────────────

  /** Records how the open drawing comes about, while this tab may save it (`_syncRecorder`). */
  private _recorder: TimeLapseRecorder | null = null;
  /** What the steps of history are stored under, given to each as soon as somebody asks: the recording names them by it, too. */
  private _entryKeys = new WeakMap<HistoryEntry, string>();
  /** The page that is being opened is a new one of this colour, on which nobody has painted. */
  private _blankPage: { background: string | null } | null = null;
  /** Until what was recorded after the last save is stored. */
  private _timeLapseTimer: ReturnType<typeof setTimeout> | null = null;
  /** Of the drawing that was recorded last, whether that was switched on or off for it. */
  private _lastSwitch: { projectId: string; on: boolean | undefined } | null = null;

  private _newTrace = () => this._recorder?.newTrace() ?? null;

  /** What the person has set about them, in all tabs: here too where localStorage is blocked. */
  @state() private _timeLapseSettings = loadTimeLapseSettings();
  /** What the context says of the recording. */
  private _timeLapse: DrawingContextValue['timeLapse'] = null;

  /** Whether drawings are recorded that nobody has switched that on or off for. Embedded that is for the host to say, not for this page's settings. */
  private get _recordsNew(): boolean {
    return this.embedded ? this.recordTimeLapse : this._timeLapseSettings.record;
  }

  private _setTimeLapse(change: Partial<TimeLapseSettings>) {
    this._timeLapseSettings = { ...this._timeLapseSettings, ...change };
    if (!this.embedded) storeTimeLapseSettings(this._timeLapseSettings);
    if (this._recorder) this._recorder.records = this._recordsNew;
  }

  /** Another tab has set something, or the editor is back in the page. */
  private _onTimeLapseSettings = (e?: StorageEvent) => {
    // (No key: all of it was cleared.)
    if (this.embedded || (e && e.key !== null && e.key !== TIME_LAPSE_SETTINGS_KEY)) return;
    const settings = loadTimeLapseSettings();
    // What is only held here, since nothing can be stored, still is so.
    if (!e && this._timeLapseSettings.told && !settings.told) return;
    this._timeLapseSettings = settings;
    if (e && settings.told) this._isTelling = false;
    if (this._recorder) this._recorder.records = this._recordsNew;
  };

  private get _timeLapses(): TimeLapseStore | undefined {
    try {
      return timely(this._backend?.timeLapses);
    } catch {
      // A backend that isn't open keeps nothing.
      return undefined;
    }
  }

  /** Finds out what there is to say of the recording; false if that is what was said already, which is the same object then, or each stroke would have all components render. */
  private _findTimeLapse(): boolean {
    const recorder = this._recorder?.isOpen ? this._recorder : null, was = this._timeLapse;
    const next = this.embedded || !this._timeLapses ? null
      : { on: recorder ? recorder.isOn : null, hasSteps: recorder?.hasSteps ?? false, ...(recorder?.lacksRoom ? { lacksRoom: true } : {}) };
    if (was?.on === next?.on && was?.hasSteps === next?.hasSteps && was?.lacksRoom === next?.lacksRoom) return false;
    this._timeLapse = next;
    return true;
  }

  // Nothing of a recording is stored before the person was told that drawings
  // are recorded, which is as soon as there is something that would be.

  /** They are being told, until they answer. */
  @state() private _isTelling = false;
  /** What says so has been on screen. */
  private _hasTold = false;
  private _tellingTimer: ReturnType<typeof setTimeout> | undefined;
  /** For how many seconds that was in view. */
  private _toldFor = 0;
  /** After so many it counts as read, and doesn't come back. */
  private static readonly READ_AFTER = 10;
  /** It comes once nothing has been pressed for so long: between two strokes of hatching or writing it would be in the way. */
  private static readonly TELLS_AFTER = 2000;
  /** For so long after it came or moved, and after each press on the canvas, presses go through it: nobody has read it sooner, and strokes that belong together follow sooner. */
  private static readonly PASSES_FOR = 700;
  private _passingTimer: ReturnType<typeof setTimeout> | undefined;
  /** The press under way on the canvas is on one of its buttons. */
  private _isForTelling = false;
  /** Where it was last. */
  private _toldAt = '';

  /** They have what they need to decide, in the notice or by looking at a recording: it goes, and what was recorded until then is like all else. */
  private _answered(change: Partial<TimeLapseSettings> = {}) {
    this._isTelling = false;
    this._stopTellingTimer();
    this._setTimeLapse({ ...change, told: true, unanswered: undefined });
  }

  /** Whether they have answered, or won't be told any more. */
  private get _knowsOfRecording(): boolean {
    return this.embedded || (this._timeLapseSettings.told && !this._isTelling);
  }

  /** Remembers what is recorded until then: only that goes where the answer is no, and nothing that came with a drawing from a file or was there before. */
  private _noteUnanswered({ projectId, ownFrom, hasUnstored }: TimeLapseRecorder) {
    const { unanswered } = this._timeLapseSettings;
    // (Of a drawing that is only looked at nothing will be stored.)
    if (this._knowsOfRecording || unanswered?.[projectId] || !hasUnstored) return;
    this._setTimeLapse({ unanswered: { ...unanswered, [projectId]: ownFrom } });
  }

  private get _tellsOfRecording(): boolean {
    return this._isTelling && !this._state.childMode && !this._readOnly && !this._switching && !this._replacing;
  }

  /** Tells them, unless they know, in the first pause that they make. (Of what a host records it is the host's to tell them.) */
  private _tellOfRecording = () => {
    if (this.embedded || this._isTelling || this._timeLapseSettings.told || !this._recorder?.hasUnstored) return;
    this._stopTellingTimer();
    const lacks = DrawingApp.TELLS_AFTER - this.canvas.quietFor;
    if (lacks > 0) this._tellingTimer = setTimeout(this._tellOfRecording, Math.max(200, lacks));
    else this._isTelling = true;
  };

  /**
   * Has presses go through that notice to the canvas for a moment. Whoever
   * draws while it comes, moves or stands there means the drawing, and must
   * neither answer it with a dot nor lose that.
   */
  private _letThrough(lasts = DrawingApp.PASSES_FOR) {
    const notice = this._isTelling ? this.renderRoot.querySelector('.telling') : null;
    if (!notice) return;
    clearTimeout(this._passingTimer);
    notice.classList.add('passes');
    this._passingTimer = setTimeout(() => {
      // (A palm may come down beside a pen.)
      if (this.canvas?.isHeld) this._letThrough(100);
      else notice.classList.remove('passes');
    }, lasts);
  }

  /**
   * A press on the canvas begins or ends. One on a button of that notice went
   * through it, but may well have been meant for it, by somebody who was too
   * quick. It doesn't put the time off, or pressing again would only draw again.
   */
  private _onCanvasPress = ({ type, clientX: x, clientY: y }: PointerEvent) => {
    if (type === 'pointerdown') this._isForTelling = [...this.renderRoot.querySelectorAll('.telling button')].some(button => {
      const { left, right, top, bottom } = button.getBoundingClientRect();
      return x >= left && x <= right && y >= top && y <= bottom;
    });
    if (!this._isForTelling) this._letThrough();
  };

  /** Finds out whether that notice has come or moved, or its buttons have. */
  private _followTelling() {
    const box = this._tellsOfRecording ? this.renderRoot.querySelector('.telling')?.getBoundingClientRect() : null, at = box ? [box.x, box.y, box.width, box.height].join() : '';
    if (at === this._toldAt) return;
    this._toldAt = at;
    this._letThrough();
  }

  private _stopTellingTimer() {
    clearTimeout(this._tellingTimer);
    this._tellingTimer = undefined;
  }

  /** Once it has been drawn, which it isn't in a hidden page, what was recorded is stored; and it is seen for how long it is there. */
  private _watchTelling() {
    if (this._timeLapseSettings.told || this._tellingTimer !== undefined) return;
    this._tellingTimer = setTimeout(() => {
      this._tellingTimer = undefined;
      if (this._tellsOfRecording && !this._forms.some(form => form?.open) && !this._exportDialog?.open && !document.hidden) this._toldFor++;
      if (this._toldFor >= DrawingApp.READ_AFTER) this._setTimeLapse({ told: true });
      else if (this._tellsOfRecording && this.isConnected) this._watchTelling();
    }, 1000);
    if (!this._hasTold) requestAnimationFrame(() => {
      if (this._hasTold || !this._tellsOfRecording) return;
      this._hasTold = true;
      void this._storeTimeLapse();
    });
  }

  /** Whether that question has been open in more drawings than this one, whose recordings go with the answer no. */
  private _asksOfOthers(): boolean {
    return Object.keys(this._timeLapseSettings.unanswered ?? {}).some(id => id !== this._currentProject?.id);
  }

  private _answerRecording(goesOn: boolean) {
    const { unanswered } = this._timeLapseSettings, others = this._asksOfOthers();
    this._answered(goesOn ? {} : { record: false });
    if (goesOn) return;
    this._say(`Not recording, and what was recorded before you answered is deleted${others ? ', in other drawings too' : ''}. You can turn it on under Time-lapse in the ${this._menuOfProjects} menu.`);
    void this._forgetRecordings(unanswered ?? {});
  }

  /** Switches the open drawing's off, and any other's that is on, and deletes what was recorded of them before that was answered. */
  private async _forgetRecordings(unanswered: Readonly<Record<string, number>>) {
    const recorder = this._recorder, from = recorder && unanswered[recorder.projectId];
    try {
      await recorder?.setOwnSwitch(false);
      if (from) await recorder.deleteAll(from);
      await this._storeTimeLapse();
      await this._keeper.stopOthers(unanswered);
    } catch (err) {
      console.warn('Could not delete a time-lapse:', err);
    }
    this.requestUpdate();
  }

  /** Has the open drawing be recorded, or no longer. */
  private async _recordThis(on: boolean) {
    const recorder = this._recorder;
    this._answered();
    await recorder?.setOwnSwitch(on);
    this.requestUpdate();
    await this._storeTimeLapse();
  }

  /** Has all those be recorded, or not, that haven't a switch of their own. The open one gets that now, as it is. */
  private async _recordNew(on: boolean) {
    const recorder = this._recorder;
    if (recorder && recorder.ownSwitch === undefined) await recorder.setOwnSwitch(recorder.isOn);
    this._answered({ record: on });
    await this._storeTimeLapse();
  }

  private async _deleteTimeLapse(name: string): Promise<'deleted' | 'kept' | 'failed'> {
    const recorder = this._recorder;
    const isSure = await this._confirm({
      message: `Delete how ${quoted(name)} was drawn? The drawing itself stays. This cannot be undone.`, confirmLabel: 'Delete', danger: true,
    });
    if (!isSure || !recorder || recorder !== this._recorder) return 'kept';
    return await this._deleteRecorded(recorder) ? 'deleted' : 'failed';
  }

  /** False if storage still has it, or may have: a recorder that was refused what is stored doesn't know of any. */
  private async _deleteRecorded(recorder: TimeLapseRecorder): Promise<boolean> {
    await recorder.deleteAll();
    await this._storeTimeLapse();
    if (this._findTimeLapse()) this.requestUpdate();
    return recorder.isOpen && !recorder.hasOrders;
  }

  /** All drawings go on being recorded, or not, as they were. */
  private async _deleteAllTimeLapses(drawings: number): Promise<'deleted' | 'kept' | 'failed'> {
    const isSure = await this._confirm({
      message: `Delete the time-lapses of ${drawings > 2 ? `all ${drawings} drawings` : drawings === 2 ? 'both drawings' : 'another drawing'}? The drawings themselves stay. This cannot be undone.`,
      confirmLabel: 'Delete all', danger: true,
    });
    if (!isSure) return 'kept';
    const areGone = await this._keeper.deleteOthers().catch(err => {
      console.warn('Could not delete all time-lapses:', err);
      return false;
    });
    const recorder = this._recorder, isGone = !recorder?.heads.length || await this._deleteRecorded(recorder);
    return areGone && isGone ? 'deleted' : 'failed';
  }

  /** How long the viewer waits for what is still to be recorded, at the most. */
  private static readonly TIME_LAPSE_PATIENCE = 10_000;
  /** How long a film waits for the picture of the drawing's stack before it has the drawing made for itself, which takes as long. */
  private static readonly PICTURE_PATIENCE = 2000;

  /** Shows how the open drawing came about, up to what is on screen: a float or a crop being set up stays. A tab that only shows a drawing which another edits plays what is stored of it. */
  private _showTimeLapse() {
    const dialog = this._timeLapseDialog, project = this._currentProject, recorder = this._hasContent ? this._recorder : null;
    if (!dialog || !project || dialog.open || !this._timeLapses) return;
    // Whoever looks at one knows, and has the switches there.
    if (this._isTelling) this._answered();
    if (recorder) {
      this.canvas.finishStroke();
      this.canvas.commitPendingText();
      this.canvas.finishPendingFill();
    }
    const { id, name } = project, { documentWidth: width, documentHeight: height } = this._state;
    this._noteWait(dialog);
    dialog.show({
      name,
      page: { width, height },
      open: () => this._filmOf(id, recorder, DrawingApp.TIME_LAPSE_PATIENCE),
      changes: recorder && { delete: () => this._deleteTimeLapse(name) },
      ours: this.embedded ? null : {
        record: on => { void this._recordThis(on); },
        recordNew: on => { void this._recordNew(on); },
        others: () => this._keeper.others(),
        deleteAll: drawings => this._deleteAllTimeLapses(drawings),
      },
      remember: look => this._setTimeLapse(look),
      videos: () => this._loadPart(() => import('../time-lapse/video/make-video.js'), 'make videos'),
      reload: () => { void this._reloadForUpdate(); },
    });
  }

  /** What there is to play of the open drawing, once what is still to be recorded is, or so many milliseconds have gone by. */
  private async _filmOf(id: string, recorder: TimeLapseRecorder | null, patience: number): Promise<FilmParts> {
    if (recorder && !this.canvas.isPictureMade) await Promise.race([this.canvas.whenShown(), new Promise(resolve => { setTimeout(resolve, DrawingApp.PICTURE_PATIENCE); })]);
    for (let tries = 1; ; tries++) {
      await recorder?.settle(patience);
      if (!recorder?.isOpen) return { source: await this._storedTimeLapse(id), isStored: () => true, last: null };
      const source = recorder.source(), last = hasSteps(source.records) ? await this._finishedPicture(new Slices({ inOneGo: tries >= 3 })) : null;
      if (last !== 'changed') return { source, isStored: () => recorder.isStored, last };
    }
  }

  /** The recording as far as the drawing goes that is stored beside it. */
  private async _storedTimeLapse(id: string): Promise<FilmSource> {
    const { state } = this._backend!, store = this._timeLapses!;
    const records = await this._holdingSaveLock(id, async () => {
      const header = await store.header(id);
      return header ? standingPart(store, header, await state.get(id)) : [];
    });
    return { records, record: n => store.record(id, n) };
  }

  /**
   * The drawing as it is on screen, see-through where it is that, taken as it
   * is recorded. What is reduced in another way, like a small copy of the
   * drawing, differs from what was recorded of it: it would be seen to change
   * as the film ends. 'changed' if somebody drew meanwhile, as beside a
   * host's export: what it ends in has to be what was recorded until then.
   */
  private async _finishedPicture(slices: Slices): Promise<Picture | 'changed'> {
    const page = { width: this._state.documentWidth, height: this._state.documentHeight }, { width, height } = recordingSize(page.width, page.height);
    const picture = newPicture(width, height), blocks = new Blocks(page, picture), capture = new Capture(page, picture), shown = this.canvas.drawnAsShown();
    try {
      for (let i = 0; i < blocks.count; i++) {
        await slices.pause();
        if (!shown.isCurrent()) return 'changed';
        const rect = blocks.rect(i);
        paste(picture, rect, capture.take(rect, (ctx, part) => {
          shown.draw(ctx, part);
          return true;
        })!);
      }
    } finally {
      capture.dispose();
      shown.done();
    }
    return picture;
  }

  private _entryKey(entry: HistoryEntry): string {
    let key = this._entryKeys.get(entry);
    if (!key) this._entryKeys.set(entry, key = generateUUID());
    return key;
  }

  /**
   * Has a recorder for as long as this tab may save the drawing on its canvas,
   * and none else. (One of a drawing that neither is recorded nor was does
   * nothing.) Being read-only doesn't end it: a tab that hands the project over
   * is that while it still saves. Called with every update, since all that
   * makes a difference here comes with one, or with the end of an opening.
   */
  private _syncRecorder() {
    const id = this._currentProject?.id;
    const isOurs = this._projectLoads === 0 && !this._stranded && id !== undefined && this._canSaveProject(id);
    if (this._recorder && (!isOurs || this._recorder.projectId !== id)) this._endRecorder();
    // (Out of the page there is nothing to come, and nobody to end one.)
    if (!isOurs || (this._detached && !this._recorder)) return;
    this._recorder ??= this._beginRecorder(id);
    if (!this._recorder) return;
    this._recorder.records = this._recordsNew;
    this._recorder.isPaused = this._state.childMode;
  }

  private _beginRecorder(projectId: string): TimeLapseRecorder | null {
    const { canvas, _timeLapses: store } = this;
    // (Where a host has nothing recorded there is nothing to follow history for. What it had recorded before it turned that off still follows it.)
    if (!canvas || !store || (this.embedded && !this._recordsNew)) return null;
    const recorder: TimeLapseRecorder = new TimeLapseRecorder({
      projectId,
      store,
      page: () => ({ width: this._state.documentWidth, height: this._state.documentHeight }),
      layers: () => this._state.layers,
      history: () => ({ entries: canvas.getHistory(), index: canvas.getHistoryIndex(), trimmed: canvas.getHistoryTrimmedCount() }),
      keyOf: entry => this._entryKey(entry),
      isSettled: () => canvas.isSettled,
      makesParts: () => canvas.makesCommitted,
      draw: (ctx, rect, now) => canvas.drawCommitted(ctx, rect, now),
      mayStore: () => this.embedded || this._hasTold || this._timeLapseSettings.told,
      opened: () => {
        if (this._findTimeLapse()) this.requestUpdate();
        this._keeper.look();
      },
      recorded: () => {
        if (this._findTimeLapse()) this.requestUpdate();
        this._noteUnanswered(recorder);
        this._tellOfRecording();
        // (Without saves everything counts as stored that is done.)
        if (!this._autosave) void recorder.store(recorder.standing());
        else this._timeLapseTimer ??= setTimeout(() => { void this._storeTimeLapse(); }, DrawingApp.TIME_LAPSE_PAUSE);
      },
      stored: () => {
        if (this._findTimeLapse()) this.requestUpdate();
        this._keeper.look();
      },
    }, { records: this._recordsNew, isPaused: this._state.childMode, ignoresSwitch: this.embedded, isApart: !this._timeLapseSettings.unanswered?.[projectId] && !this._knowsOfRecording, blank: this._blankPage ?? undefined });
    return recorder;
  }

  private static readonly TIME_LAPSE_PAUSE = 2000;

  private _stopTimeLapseTimer() {
    if (this._timeLapseTimer) clearTimeout(this._timeLapseTimer);
    this._timeLapseTimer = null;
  }

  private _endRecorder() {
    this._stopTimeLapseTimer();
    if (!this._recorder) return;
    this._keeper.rest();
    this._lastSwitch = { projectId: this._recorder.projectId, on: this._recorder.ownSwitch };
    this._recorder.end();
    this._recorder = null;
  }

  /** Stores what was recorded since of the steps that the last save had, where a save could store the drawing. */
  private async _storeTimeLapse() {
    this._stopTimeLapseTimer();
    const recorder = this._recorder;
    if (!recorder || !this._canSaveProject(recorder.projectId)) return;
    const { projectId } = recorder;
    try {
      if (!this._autosave) await recorder.store(recorder.standing());
      else await this._holdingSaveLock(projectId, async () => {
        if (await this._holdsProjectLock(projectId)) await recorder.store();
      });
    } catch (err) {
      console.warn('A time-lapse couldn\'t be stored:', err);
    }
  }

  /** Keeps all recordings within what they may take, and has them give their room to what matters more. */
  private _keeper = new RecordingKeeper((app => ({
    get store() { return app._timeLapses; },
    projects: () => app._backend!.projects.list(),
    get openProject() { return app._currentProject?.id ?? null; },
    get recorder() { return app._recorder; },
    isBusy: () => !!app.canvas?.isHeld || !!app._timeLapseDialog?.open,
    lost: (taken: Taken) => app._sayTaken(taken, null),
  }))(this));

  /** The copy that a drawing is kept as while that is done, and what recordings gave for it: at last that of the drawing itself. */
  private _copyKept: { id: string; from: StorageProjectMeta; taken: Taken } | null = null;

  /** Room could not be made. What was to be stored fails with its own error. */
  private _onNoRoom = (err: unknown): boolean => {
    console.warn('Time-lapses couldn\'t be deleted to make room:', err);
    return false;
  };

  /** Says what recordings gave to make room, if they did, until it is dismissed: there is less to watch now. */
  private _sayTaken(taken: Taken, purpose: string | null, own?: string) {
    const said = taken.say(purpose, own);
    if (said) this._notice = said;
  }

  private get _menuOfProjects(): string {
    return this._isMobile ? 'More' : 'project';
  }

  /** Has the project that keeps the work of another recorded, or not, as somebody said of that one. */
  private async _carrySwitch(from: string, to: string) {
    const on = this._lastSwitch?.projectId === from ? this._lastSwitch.on : undefined, store = this._timeLapses;
    if (on === undefined || !store) return;
    const header = { projectId: to, version: 1 as const, revision: 1, bytes: 0, on, records: [], steps: [] };
    await store.write({ header, from: null, cut: [], add: [] }).catch(err => console.warn('Could not keep whether the drawing is recorded:', err));
  }

  // ── Files ─────────────────────────────────────────────────

  /** The project is being switched, replaced or handed over: no other is made, opened or copied. (While another tab's save is waited for they can be.) */
  private get _betweenProjects(): boolean {
    return this._replacing || this._handingOver || (this._switching && !this._opening);
  }

  private _projectCommand(command: ProjectCommand, projectId?: string) {
    if (this.embedded || this._betweenProjects || (this._updateRequired && !this._storageClosed)) return;
    if (command === 'save-copy') this._saveCopy(projectId);
    else if (this._storageClosed) return;
    else if (command === 'storage') this._showStorage();
    // The rest leaves the open project, which this tab may only show, or stores and reads all of them.
    else if (this._stranded) this._say(KEEP_FIRST);
    else if (command === 'time-lapse') this._showTimeLapse();
    else if (command === 'back-up') this._backUpAll();
    else if (command === 'new') this._askForNewProject();
    else this._pickFile();
  }

  private _askForNewProject() {
    const dialog = this._newProjectDialog;
    if (!dialog || dialog.open) return;
    this._noteWait(dialog);
    dialog.show({
      name: freeProjectName(this._projectList.map(p => p.name)),
      screen: screenSize(this.canvas?.getViewportSize()),
      startWithScreen: this._isMobile,
    }, (...project) => this._buildContextValue().createProject(...project));
  }

  /** Whether the open project is what is on the canvas here, stored or not, and not what this tab only shows, or shows nothing of. */
  private get _hasContent(): boolean {
    return !this._noCanvas && this._projectLoads === 0
      && (!this._readOnly || this._stranded || (this._storageClosed && this._hasUnsavedWork()));
  }

  /** Offers a project as a file: the open one as it is on screen, any other as it is stored. */
  private _saveCopy(id = this._currentProject?.id) {
    const dialog = this._saveFileDialog, isOpen = id === this._currentProject?.id;
    const project = isOpen ? this._currentProject : this._projectList.find(p => p.id === id);
    if (!dialog || !project || dialog.open) return;
    const isLive = isOpen && this._hasContent;
    if (!isLive && this._storageClosed) return;
    this._soonDone(TRANSFORMING, () => this._showSaveCopy(dialog, project, isLive));
  }

  private _showSaveCopy(dialog: SaveFileDialog, project: StorageProjectMeta, isLive: boolean) {
    if (isLive) this._finishForFile();
    this._noteWait(dialog);
    dialog.show({
      project: { id: project.id, name: project.name },
      waitingFor: isLive ? 'Saving the project\u2026' : 'Reading the project\u2026',
      timeLapse: () => this._sizeOfTimeLapse(project.id, isLive),
      contents: async (timeLapse, signal) => {
        if (!isLive) {
          return this._holdingSaveLock(project.id, async () => ({ contents: await storedContents(this._backend!, project.id, this._library, { timeLapse }) }));
        }
        // What is stored needn't be encoded again.
        await this._storeForFile(project.id);
        signal.throwIfAborted();
        return this._liveContents({ timeLapse }, signal);
      },
      downloaded: name => this._sayDownloaded('Saved', name),
      isOut: ({ version }) => { if (version !== undefined) this._copied = { project: project.id, version }; },
    });
  }

  /** What a time-lapse takes that a file could have: 0 where there is nothing to watch. */
  private async _sizeOfTimeLapse(id: string, isLive: boolean): Promise<number> {
    // (A first step may be on its way still.)
    if (isLive && this._recorder && !hasSteps(this._recorder.heads)) await this._recorder.settle();
    const records = isLive ? this._recorder?.heads : (await this._timeLapses?.header(id))?.records;
    return records && hasSteps(records) ? bytesIn(records) : 0;
  }

  /** Text being typed is on screen, and so are a stroke another finger or the pen still draws and what is being done to a group. */
  private _finishForFile() {
    this.canvas.finishStroke();
    this.canvas.commitPendingText();
    this.canvas.finishGroupTransform();
  }

  /** Not tried where that fails: nothing of it would be there for a file. */
  private async _storeForFile(id: string) {
    if (!this._saveError && this._ownsProject(id)) await this._flushPendingSaveAndWait();
  }

  /** Offers all projects and what else is the person's own in one file: each project as it was stored last, once the open one is stored. */
  private _backUpAll() {
    const dialog = this._saveFileDialog;
    if (dialog && this._backend && !dialog.open) this._soonDone(TRANSFORMING, () => this._showBackUp(dialog, this._backend!));
  }

  private _showBackUp(dialog: SaveFileDialog, backend: StorageBackend) {
    const { _currentProject: open, _hasContent: isLive, _library: library } = this;
    if (isLive) this._finishForFile();
    this._noteWait(dialog);
    dialog.show({
      fileName: `Ketchup backup ${sortableDay()}`,
      waitingFor: 'Reading your projects\u2026',
      timeLapse: () => this._keeper.total(),
      backup: async (timeLapse, options) => {
        if (isLive && open) await this._storeForFile(open.id);
        let lacksStamps: boolean | undefined;
        const choice = { timeLapse, keepsSwitch: true };
        const backup = await makeBackup({
          projects: await backend.projects.list(), library, palettes: this._palettes, gradients: this._gradients,
          read: async ({ id }) => {
            if (!isLive || id !== open?.id || id !== this._currentProject?.id || !this._hasUnsavedWork()) {
              return this._holdingSaveLock(id, () => storedContents(backend, id, null, choice));
            }
            // What storage hasn't taken of the open one is on screen, and only there.
            const live = await this._liveContents(choice, options.signal);
            lacksStamps = live.lacksStamps;
            return live.contents;
          },
        }, options);
        return { ...backup, lacksStamps };
      },
      downloaded: name => this._sayDownloaded('Saved', name),
      isOut: () => noteKeeping({ lastBackup: Date.now() }),
    });
  }

  // ── Whether the browser keeps it ──────────────────────────

  /** What the person is being asked, or told, by a notice (`whatToDo`), until they answer. */
  @state() private _keepingAsked: 'ask-person' | 'tell-person' | null = null;
  private _keepingTimer: ReturnType<typeof setTimeout> | undefined;

  /** Whether drawings are stored in this browser, and not in a backend of a host's or for a host's page, who know what becomes of them. */
  private get _storesHere(): boolean {
    return this._ownsBackend && !this.embedded;
  }

  /** What there is to say of where drawings are stored. */
  private _showStorage() {
    const dialog = this._storageDialog;
    if (!dialog || dialog.open) return;
    this._noteWait(dialog);
    const browser = browserFacts();
    let isTriedAgain = false;
    void dialog.show({
      report: async () => {
        const [keeps, estimate, timeLapses] = await Promise.all([isKept(), Promise.resolve(navigator.storage?.estimate?.()).catch(() => undefined), this._keeper.total().catch(() => 0)]);
        const { lastBackup, tried } = loadKeeping();
        return {
          keeping: this._storesHere ? describeKeeping(keeps, isTriedAgain ? 'again' : tried !== undefined, browser) : null,
          used: this._storesHere ? estimate?.usage ?? null : null, room: estimate?.quota ?? null, timeLapses,
          lastBackup: lastBackup === undefined ? 'never' : ago(lastBackup),
        };
      },
      ask: () => {
        isTriedAgain = loadKeeping().tried !== undefined;
        return askBrowser();
      },
      backUp: () => this._projectCommand('back-up'),
    });
  }

  /** When the oldest project was made that somebody has drawn in; null without one. (One that came from a file and has no steps yet is still in that file.) */
  private async _drawnSince(): Promise<number | null> {
    const { projects, state } = this._backend!;
    for (const { id, createdAt } of (await projects.list()).sort((a, b) => a.createdAt - b.createdAt)) {
      const record = await state.get(id);
      if (record && (record.historyIndex >= 0 || record.layers.length > 1)) return createdAt;
    }
    return null;
  }

  /** Has the browser asked to keep what is stored, or the person, where that is due (`whatToDo`). */
  private async _keepStored(at: KeepingFacts['at']) {
    try {
      const facts = { ...browserFacts(), at, now: Date.now(), notes: loadKeeping(), isHosts: !this._storesHere, isChildMode: this._state.childMode };
      // Whether anything can come of it is known before storage is asked, which is after each save.
      if (!whatToDo({ ...facts, keeps: false, drawnSince: 0 })) return;
      const step = whatToDo({ ...facts, keeps: await isKept(), drawnSince: await this._drawnSince() });
      if (step === 'ask-browser') await askBrowser();
      else if (step) this._askOfKeeping(step);
    } catch (err) {
      console.warn('Could not find out whether the browser keeps what is stored:', err);
    }
  }

  /** Not if somebody has begun with something by now, or there is something else to read: then at another start. */
  private _askOfKeeping(step: 'ask-person' | 'tell-person') {
    if (this._notice || this._readOnly || this._switching || this._isAsking || this._openFileDialog?.busy || this.canvas.quietFor !== Infinity) return;
    this._keepingAsked = step;
    noteKeeping({ asked: Date.now() });
    // Whoever had the time to read it isn't asked again.
    const read = () => {
      if (document.hidden) this._keepingTimer = setTimeout(read, 1000);
      else noteKeeping({ answered: true });
    };
    this._keepingTimer = setTimeout(read, DrawingApp.READ_AFTER * 1000);
  }

  private _answerKeeping() {
    clearTimeout(this._keepingTimer);
    this._keepingAsked = null;
    noteKeeping({ answered: true });
  }

  /** Within the press, as the browser may put a question of its own then. */
  private async _haveItKept() {
    this._answerKeeping();
    this._say(await askBrowser() ? 'The browser keeps your drawings now, until you delete them.'
      : `The browser didn\u2019t agree. You can ask again under Storage in the ${this._menuOfProjects} menu.`);
  }

  /** Another tab has the answer. */
  private _onKeepingNoted = (e: StorageEvent) => {
    if (e.key !== KEEPING_KEY || !this._keepingAsked || !loadKeeping().answered) return;
    clearTimeout(this._keepingTimer);
    this._keepingAsked = null;
  };

  private get _asksOfKeeping(): boolean {
    return !!this._keepingAsked && !this._tellsOfRecording && !this._state.childMode && !this._readOnly && !this._switching && !this._replacing;
  }

  private _renderKeeping() {
    if (!this._asksOfKeeping) return '';
    const asks = this._keepingAsked === 'ask-person';
    return html`
      <div class="notice asking keeping" role="status">
        <span>${asks ? ASKS_PERSON : tellsPerson()}</span>
        <div class="save-actions">
          ${asks ? html`
            <button class="notice-action" @click=${() => { void this._haveItKept(); }}>Ask it to keep them</button>
            <button class="notice-action" @click=${() => this._answerKeeping()}>Not now</button>
          ` : html`
            <button class="notice-action" @click=${() => { this._answerKeeping(); this._projectCommand('back-up'); }}>Back up\u2026</button>
            <button class="notice-action" @click=${() => this._answerKeeping()}>OK</button>
          `}
        </div>
      </div>
    `;
  }

  private _pickFile() {
    const picker = this._filePicker;
    if (!picker || this._openFileDialog?.busy) return;
    // Touch devices don't know our type, and some of them grey out what isn't of those asked for.
    picker.accept = window.matchMedia?.('(pointer: fine)').matches ? '.ketchup,.psd,.psb,image/*' : '';
    picker.value = '';
    picker.click();
  }

  private _onFilePicked(e: Event) {
    void this.openFiles((e.target as HTMLInputElement).files!);
  }

  private _doublePresses = new DoublePresses(this);

  private _drops = new FileDrops({
    offer: isPicture => {
      if (this._isAsking || this._storageState !== 'ready' || this._updateRequired || (this._state.childMode && !isPicture)) return null;
      return isPicture || this.embedded ? '' : 'Drop to open';
    },
    drop: files => {
      if (!this._isAsking) void this.openFiles(files, { dropped: true });
    },
    requestUpdate: () => this.requestUpdate(),
  });

  /** Whether one of the editor's dialogs is up, which is about something else than what is dropped beside it. */
  private get _isAsking(): boolean {
    return this._forms.some(form => form?.open) || !!this._confirmDialog?.open || !!this._exportDialog?.open || !!this.canvas?.isAsking;
  }

  /** The switch that a file's project comes in by (`_switchRequest`), for as long as that takes. */
  private _openingFile: number | null = null;

  /**
   * Opens a file that the person has chosen, `dropped` on the app or opened
   * with it from the system, as a project of its own; what a file is, its bytes
   * say. A picture that is dropped becomes a layer of the open drawing. Of
   * several only the first that can be opened is. Whatever goes wrong is said
   * on screen, with everything as it was.
   */
  async openFiles(files: Iterable<File | { getFile(): Promise<File> }>, { dropped = false } = {}): Promise<void> {
    if (this._openFileDialog?.busy) return;
    const candidates = [...files];
    await this._usable;
    const dialog = this._openFileDialog;
    // Storage couldn't be opened, or is closed: the screen says so.
    if (!dialog || dialog.busy || this._updateRequired) return;
    let found: { file: File; kind: FileKind | null } | null;
    try {
      found = await this._firstToRead(candidates);
    } catch (err) {
      console.error('Could not read a file:', err);
      this._say(NOT_READ);
      return;
    }
    if (!found || dialog.busy) return;
    const { file, kind } = found, isLayer = dropped && kind === 'picture';
    if (this._state.childMode && dropped && !isLayer) return;
    const only = candidates.length > 1 ? `Ketchup opens one file at a time: this is ${quoted(file.name)}.` : '';
    // Of no drawing, so nothing that is so with this one matters.
    if (kind === 'palette') {
      this._say([await this._importPalettes(file), ...(only ? [only] : [])].join(' '));
      return;
    }
    const refusal = this._whyNotOpened(kind, isLayer);
    if (refusal) {
      this._say(refusal);
      return;
    }
    if (!isLayer) {
      await this._openFile(file, kind as OpenedKind, only);
      return;
    }
    await this.canvas.dropPicture(file);
    if (only) this._say(only);
  }

  /** The first of the files that can be opened, or else the first of all, and what it is. */
  private async _firstToRead(files: readonly (File | { getFile(): Promise<File> })[]): Promise<{ file: File; kind: FileKind | null } | null> {
    let first: { file: File; kind: FileKind | null } | null = null;
    for (const candidate of files) {
      const file = 'getFile' in candidate ? await candidate.getFile() : candidate, kind = await fileKind(file);
      if (kind === 'project' || kind === 'psd' || kind === 'picture' || kind === 'palette') return { file, kind };
      first ??= { file, kind };
    }
    return first;
  }

  private _whyNotOpened(kind: FileKind | null, isLayer: boolean): string | null {
    if (kind === 'brushes') return 'Import brushes from the brush menu';
    if (kind === null) return UNKNOWN_KIND;
    if (this.embedded && !isLayer) return 'This page opens and saves the drawing';
    if (this._stranded) return KEEP_FIRST;
    if (this._betweenProjects) return TRY_AGAIN;
    return isLayer && !this._imageEditable ? "This drawing can't be changed here just now" : null;
  }

  private async _openFile(file: File, kind: OpenedKind, only: string) {
    const dialog = this._openFileDialog!, signal = dialog.start(file.name);
    this._noteWait(dialog);
    const options = { signal, onStep: (step: string, share: number) => dialog.progress(step, share * READING_SHARE), ask: dialog.ask.bind(dialog) };
    let size = 0;
    const asks = this._askForRoom(dialog);
    const open = (read: ReadProject) => {
      size = storedSize(withoutRecording(read.contents));
      return this._openContents(read, {
        signal, makeRoom: asks(quoted(read.contents.meta.name), size),
        onProgress: (done, total) => (
          dialog.progress(`Opening layer ${Math.min(done + 1, total)} of ${total}`, READING_SHARE + (1 - READING_SHARE) * done / total)),
      });
    };
    try {
      if (kind === 'psd') {
        const plan = await this._planPsd(file, nameOfFile(file), signal);
        const done = await openPsd(plan, file.name, { ...options, ask: report => dialog.askPsd(report), tell: report => dialog.updatePsd(report) }, open);
        if (!done) {
          dialog.dismiss();
          return;
        }
        dialog.finish();
        this._sayOpened(done.read, [...(only ? [only] : []), ...done.opened]);
        return;
      }
      const read = kind === 'project' ? await readProjectFile(file, options) : await readPictureFile(file, options);
      if (!read) {
        dialog.dismiss();
        return;
      }
      if ('projects' in read) {
        await this._restoreFrom(read, signal);
        if (only) this._say(only);
        return;
      }
      const notes = await open(read);
      dialog.finish();
      if (only || notes.length) this._notice = [...(only ? [only] : []), ...notes].join(' ');
      else this._showPassingNotice(`Opened ${quoted(this._currentProject!.name)}.`);
    } catch (err) {
      if (signal.aborted) return;
      // It may even have been stored: a reload, which the screen asks for, shows that.
      if (this._isClosed(err)) {
        console.error('Storage was closed before the file was open:', err);
        dialog.dismiss();
        return;
      }
      dialog.fail((asFileProblem(err, { signal, size }) as FileProblem).message, !(err instanceof NotLoaded) ? null
        : err.isUpdated ? { label: 'Reload', press: () => { void this._reloadForUpdate(); } } : { label: 'Try again', press: () => { void this.openFiles([file]); } });
    }
  }

  /**
   * What makes room for something that comes from a file, by its name in a
   * sentence and its size: time-lapses of other drawings, if the person says so
   * when it is lacking for the first time. Never that of the open one, which
   * may be what they came for. Nobody is asked where that would be of no use.
   */
  private _askForRoom(dialog: OpenFileDialog): (what: string, size: number) => MakeRoom {
    const taken = new Taken();
    let answer: boolean | null = null;
    return (what, size) => async bytes => {
      if (answer === null) {
        const [others, free] = await Promise.all([this._keeper.others(), roomInStorage()]);
        if (others.bytes === 0 || (free !== null && size > free + others.bytes)) return false;
        answer = await dialog.ask({ sentences: [noRoomFor(what, size), timeLapsesCanGo(others.bytes)], goOn: 'Make room' });
      }
      return answer && this._keeper.giveRoom(bytes, null, taken).catch(this._onNoRoom);
    };
  }

  /** What few people need isn't there from the start. */
  private _loadPart<T>(load: () => Promise<T>, purpose: string): Promise<T> {
    return loadPart(load, { purpose, isUpdated: this._updateReady || this._updateRequired });
  }

  private _loadPsd(purpose: string) {
    return this._loadPart(() => import('../engine/psd/index.js'), purpose);
  }

  private async _planPsd(file: Blob, name: string, signal?: AbortSignal): Promise<Psd.PsdPlan> {
    const { readPsd } = await this._loadPsd('open Photoshop files');
    return readPsd(file, { name, signal });
  }

  /**
   * Writes a PSD of what `take` gives, a few milliseconds at a time. If that
   * is changed on the way it is taken anew and read in one go, or whoever goes
   * on drawing would never have one, or one of two moments.
   */
  private async _writePsd({ writePsd }: typeof Psd, take: () => Psd.PsdDrawing, options?: SliceOptions): Promise<Blob> {
    return await writePsd(take(), options) ?? (await writePsd(take(), { ...options, inOneGo: true }))!;
  }

  /** Says that a PSD is open, and `notes`; until it is dismissed if something of it was lost, with the report for whoever wonders what. */
  private _sayOpened(read: ReadPsd, notes: readonly string[]) {
    const { report } = read, { text, stays, hasMore } = noticeOf(read), notice = [text, ...notes].join(' ');
    if (stays || notes.length) this._notice = notice;
    else this._showPassingNotice(notice, hasMore ? 10_000 : undefined);
    if (!hasMore) return;
    const press = () => { if (!this._openFileDialog?.busy) this._openFileDialog?.showPsd(report); };
    this._noticeButton = { of: notice, label: 'What differs', press, stays: true };
  }

  private _pressNotice() {
    const { press, stays } = this._noticeButton!;
    if (!stays) this._notice = '';
    press();
  }

  /** Restores what the person chooses of a backup, beside what is here, and says what came of it. */
  private async _restoreFrom(backup: KetchupBackup, signal: AbortSignal) {
    const dialog = this._openFileDialog!, { _backend: backend, _library: library } = this;
    const [projects, free] = await Promise.all([backend!.projects.list(), roomInStorage(), this._palettes.load()]);
    const choice = await dialog.choose({
      backup, free, here: new Map(projects.map(({ id, updatedAt }) => [id, updatedAt])), lacksBrushes: library?.lacksAnyOf(backup.brushes) ?? false,
      lacksPalettes: missingPalettes(backup.palettes, this._palettes.list!).length > 0,
      lacksGradients: missingGradients(backup.gradients, this._gradients.list).length > 0,
    });
    if (!choice) return;
    const result = await this._trackBrushOp(restoreBackup(backup, choice, { backend: backend!, library, palettes: this._palettes, gradients: this._gradients }, {
      signal, onStep: (step, share) => dialog.progress(step, share), makeRoom: this._askForRoom(dialog),
    }));
    if (result.projects.length) {
      this._announceProjects();
      await this._refreshProjects();
      // With what they brought all recordings may take too much.
      this._keeper.lookAnew();
    }
    const isNothing = result.isCancelled && !result.projects.length && !result.brushes && !result.palettes && !result.gradients;
    if (isNothing) dialog.dismiss();
    // Closed in the middle (storage is, for one), it can't say what there is now.
    else if (!dialog.restored(result, id => this._buildContextValue().switchProject(id))) this._notice = `${summaryOf(result)}.`;
  }

  /** Opens the project of a file once the open one is stored. Gives what the person should know of it. */
  private async _openContents(
    { contents, leftOut }: ReadProject, options: { signal: AbortSignal; onProgress: LayersOptions['onProgress']; makeRoom: MakeRoom },
  ): Promise<string[]> {
    const request = ++this._switchRequest;
    this._openingFile = request;
    try {
      if (!(await this._beginSwitch(request))) this._openFileDialog!.dismiss();
      options.signal.throwIfAborted();
      const name = freeName(contents.meta.name, this._projectList.map(p => p.name));
      const { notes, added } = await this._storeAndEnter({ ...contents, meta: { ...contents.meta, name } }, options);
      await this._listOpened();
      return [
        ...(added || notes.includes(NO_ROOM_FOR_TIME_LAPSE) ? [`Opened ${quoted(name)}.`] : []),
        ...(added ? [`Its brush ${quoted(added)} was added to your brushes.`] : []),
        ...(leftOut.length ? [brushUnread(leftOut)] : []), ...notes,
      ];
    } finally {
      if (this._openingFile === request) this._openingFile = null;
      this._endSwitch(request);
    }
  }

  // ── Host API ──────────────────────────────────────────────
  // For pages that embed this element and keep the document themselves; see
  // `embedded`. Everything here also works on a standalone app.

  /** Resolves once storage is open and a document is on the canvas; rejects if storage failed. */
  whenReady(): Promise<void> {
    return this._ready;
  }

  /**
   * Replace the document with `source`, at the image's own size, on a single
   * layer, with empty history. The image is not composited over white, so its
   * transparency survives `exportImage({ background: null })`. Calls to this,
   * `newDocument` and `openProject` run one at a time, in the order they were made.
   */
  openImage(source: Blob, options: { name?: string } = {}): Promise<void> {
    return this._replaceDocumentInTurn(async () => {
      // Refused before it is decoded, where its header says how large it is:
      // a small file can hold an image of gigabytes.
      const size = await pictureSize(source);
      if (size) checkDocumentSize(size.width, size.height);
      const bitmap = await createImageBitmap(source);
      try {
        await this._replaceDocument(bitmap.width, bitmap.height, null, options.name ?? 'Untitled',
          (layer) => layer.canvas.getContext('2d')!.drawImage(bitmap, 0, 0),
          `This browser cannot open a ${bitmap.width}\u00d7${bitmap.height} image`);
      } finally {
        bitmap.close();
      }
    });
  }

  /** Replace the document with a blank one; `background: null` leaves it transparent. */
  newDocument(
    width: number,
    height: number,
    options: { name?: string; background?: string | null } = {},
  ): Promise<void> {
    return this._replaceDocumentInTurn(() => this._replaceDocument(
      width, height, options.background === undefined ? '#ffffff' : options.background, options.name ?? 'Untitled'));
  }

  /**
   * Replace the document with the project in a Ketchup file, or a PSD, layers,
   * masks and all, with empty history and the whole page in view. `notes` say
   * what the person should know of it, such as features of a newer Ketchup that
   * are missing, or what a PSD has that is lost here. A PSD that is too large is
   * made smaller, which they say too; `psd: 'flat'` opens the picture that is
   * saved in it as a single layer. A file's time-lapse comes in with
   * `recordTimeLapse`, and goes on from there. What can't be opened as it is rejects with
   * an error whose `name` is `FileProblem` and whose `message` is for people,
   * and leaves the document as it was; so does `signal`, with its reason.
   */
  openProject(source: Blob, options: { name?: string; psd?: PsdKind; signal?: AbortSignal } = {}): Promise<{ notes: string[] }> {
    const { name, psd = 'layers', signal } = options;
    const open = (contents: ProjectContents) => this._replaceWith(async (previous, goBack) => (
      this._storeAndEnter(await this._forHost(contents, name, previous), { signal, goBack })));
    return this._replaceDocumentInTurn(async () => {
      signal?.throwIfAborted();
      if (await fileKind(source) === 'psd') {
        let size = 0;
        try {
          const plan = await this._planPsd(source, name ?? (source instanceof File ? nameOfFile(source) : 'Untitled'), signal);
          return { notes: await openPsdUnasked(plan, psd, signal, async contents => {
            size = storedSize(contents);
            return (await open(contents)).notes;
          }) };
        } catch (err) {
          throw asFileProblem(err, { signal, size });
        }
      }
      const { contents: found, unknown, leftOut, bytes } = await readKetchupFile(source, { signal });
      try {
        const contents = this.embedded && !this.recordTimeLapse ? withoutRecording(found) : found, damaged = await checkContents(contents, { signal });
        // The drawing can do without its time-lapse.
        const lost = damaged.filter(({ kind }) => kind === 'time-lapse');
        if (damaged.length > lost.length) throw new FileProblem(partsDamaged(describeParts(damaged)));
        const { notes } = await open(lost.length ? await withoutParts(contents, lost) : contents);
        return { notes: [
          ...unknown.length ? [withoutFeatures(unknown)] : [], ...lost.length ? [whatIsLost(lost)] : [], ...leftOut.length ? [brushUnread(leftOut)] : [], ...notes,
        ] };
      } catch (err) {
        throw asFileProblem(err, { signal, size: bytes });
      }
    });
  }

  /**
   * A project from a file as a host gets it: whether a child paints is for the
   * host to say, the view of where it was saved doesn't matter, and a file
   * without recent stamps leaves the person those there are.
   */
  private async _forHost({ meta, state, ...contents }: ProjectContents, name = meta.name, previous: StorageProjectMeta | null): Promise<ProjectContents> {
    const { zoom: _zoom, panX: _x, panY: _y, viewTurn: _turn, viewportWidth: _width, viewportHeight: _height, activeBeforeChild, symmetryBeforeChild, ...rest } = state;
    const held = new HeldBlobs(), carries = this.embedded && previous !== null && contents.stamps.length === 0;
    const stamps = carries ? (await this._stampsOf(previous.id, held)).stamps : contents.stamps;
    return {
      ...contents,
      meta: { ...meta, name },
      state: { ...rest, toolSettings: { ...rest.toolSettings, childMode: false, symmetry: symmetryBeforeChild ?? rest.toolSettings.symmetry }, activeLayerId: activeBeforeChild ?? rest.activeLayerId },
      stamps,
      blobs: new Map([...contents.blobs, ...held.blobs]),
    };
  }

  /**
   * Flatten the visible layers into an encoded image. `background` defaults
   * to none (transparent), except for JPEG, which has no alpha and gets white.
   * Work in progress (a transform, a floating selection, text being typed) is
   * committed first, so the image is what the reader sees. It renders in call
   * order with `openImage`, `newDocument` and `openProject`: after the ones
   * called before it, and never the document of one called after. The rendered
   * state is what a later `markSaved()` records.
   *
   * As `image/vnd.adobe.photoshop` it has its layers, and neither a quality
   * nor a background.
   */
  async exportImage(options: { type?: string; quality?: number; background?: string | null } = {}): Promise<Blob> {
    const type = options.type ?? 'image/png';
    if (type === EXPORT_FORMATS.psd.mime) return this._exportPsd();
    const background = options.background !== undefined
      ? options.background
      : (type === 'image/jpeg' ? '#ffffff' : null);
    // Rendered in its turn, before this first await: an export renders the
    // document that was open when it was asked for, whatever the host opens next.
    const { canvas, mark } = await this._exportInTurn(async () => (
      { canvas: this.canvas.renderFlattened(background), mark: this._markDocument() }));
    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (!blob) {
          reject(new Error(`Could not encode the image as ${type}`));
          return;
        }
        this._markExported(blob, mark);
        resolve(blob);
      }, type, options.quality);
    });
  }

  private async _exportPsd(): Promise<Blob> {
    const loading = this._loadPsd('export as PSD');
    const { file, mark } = await this._exportInTurn(async () => {
      const part = await loading;
      // (What was begun meanwhile.)
      this.canvas.finishWork({ keepCrop: true, keepOpen: true });
      let mark!: DocumentMark;
      const file = await this._writePsd(part, () => {
        mark = this._markDocument();
        return this.canvas.drawingAsShown();
      });
      return { file, mark };
    });
    this._markExported(file, mark);
    return file;
  }

  /**
   * The document as a Ketchup file (`application/x-ketchup`), with its layers,
   * masks, adjustments, selection, recent stamps and brush, but not its
   * history, for `openProject` or the app to open again. Work in progress is
   * committed first and `markSaved()` records it, as with `exportImage`.
   * With `timeLapse` it also has what was recorded, which shows whoever opens
   * it all that was on the page as it was drawn.
   */
  async exportProject({ timeLapse = false }: { timeLapse?: boolean } = {}): Promise<Blob> {
    const { contents, mark } = await this._exportInTurn(() => this._liveContents({ timeLapse }));
    const file = await writeKetchupFile(contents);
    this._markExported(file, mark);
    return file;
  }

  /** Shows how the document came about, in the app's own viewer, where a video of it can be made. */
  showTimeLapse(): Promise<void> {
    return this._inTurn(async () => {
      if (!this._timeLapses) throw new FileProblem(NOTHING_RECORDED);
      this._showTimeLapse();
    });
  }

  /**
   * A video (MP4, without sound) of how the document came about: `seconds`
   * long, or shorter if it was drawn in less, and on `background` where the
   * page is see-through. Like the other exports it shows the document that is
   * open when it is called. `onProgress` is told how much of it is made, 0 to
   * 1. It rejects with a `FileProblem`, whose `message` is for people, where
   * nothing was recorded or this browser can't make videos, and with the reason
   * of `signal`.
   */
  async exportTimeLapse(
    { seconds = 30, background = 'white', signal, onProgress }: {
      seconds?: number; background?: 'white' | 'black'; signal?: AbortSignal; onProgress?: (share: number) => void;
    } = {},
  ): Promise<Blob> {
    if (!(seconds > 0)) throw new RangeError('A time-lapse has to take some seconds');
    const loading = this._loadPart(() => import('../time-lapse/video/make-video.js'), 'make videos'), level = background === 'black' ? 0 : 255;
    const [{ makeVideo }, { source, last }] = await Promise.all([loading, this._exportInTurn(async () => {
      signal?.throwIfAborted();
      const { id } = this._currentProject!, film = this._timeLapses ? await this._filmOf(id, this._recorder, Infinity) : null;
      if (!film || !hasSteps(film.source.records)) throw new FileProblem(NOTHING_RECORDED);
      // Whatever the host opens next, or the person draws, while the video is made.
      return { source: await heldSource(film.source, new Slices({ signal })), last: film.last && onBackground(film.last, level).picture };
    })]);
    const { file } = await makeVideo({ source, seconds: Math.min(seconds, LONGEST_VIDEO), background: level, last }, {
      signal, onProgress: (done, total) => onProgress?.(done / total),
    });
    return file;
  }

  /** Deletes what was recorded of the document, without asking. With `recordTimeLapse` it goes on from the picture as it is then. */
  deleteTimeLapse(): Promise<void> {
    return this._inTurn(async () => {
      const recorder = this._recorder;
      if (recorder ? await this._deleteRecorded(recorder) : !this._timeLapses) return;
      // Without one it is another tab's to do, if it isn't a host's.
      if (recorder || !this.embedded) throw new FileProblem(TIME_LAPSE_NOT_DELETED);
      await this._timeLapses!.delete(this._currentProject!.id);
    });
  }

  /** Runs an export among the host's calls that replace the document, with what was in the works on it. */
  private _exportInTurn<T>(run: () => Promise<T>): Promise<T> {
    return this._inTurn(async () => {
      // Not the empty page that stands in for it.
      if (this._noCanvas) throw new RangeError("There isn't enough memory to open the document");
      // A crop being set up isn't work to commit; it stays for the user, as
      // does what a tool has left open, which is on its layer as it is.
      this.canvas.finishWork({ keepCrop: true, keepOpen: true });
      return run();
    });
  }

  /** Runs something for the document that is open once the host's calls before it are done. */
  private _inTurn<T>(run: () => Promise<T>): Promise<T> {
    const turn = this._documentReplacement.then(async () => {
      await this._ready;
      return run();
    });
    this._documentReplacement = turn.then(() => {}, () => {});
    return turn;
  }

  /** Only an export the host received is one `markSaved()` may record. */
  private _markExported(file: Blob, mark: DocumentMark) {
    this._exportedDocument = mark;
    this._exportMarks.set(file, mark);
  }

  /**
   * The person's palettes, beside the one that is always there. Set, they take
   * the place of all there are: a site can offer its own colours, each as hex
   * digits (`#12ab34`; what is no colour is left out). `palettes-change` tells
   * that somebody has changed them here. Standalone there are none here before
   * the colours are first opened.
   */
  get palettes(): { name: string; colours: string[] }[] {
    return (this._palettes.list ?? []).map(({ name, colours }) => ({ name, colours: colours.map(({ hex }) => hex) }));
  }

  set palettes(palettes: readonly { name: string; colours: readonly string[] }[]) {
    this._palettes.replace(palettes);
  }

  /** True when the document differs from the one opened or last saved (see `markSaved`). */
  get modified(): boolean {
    this._longWork.runSoon();
    return this._isModified;
  }

  private get _isModified(): boolean {
    if (!this.canvas) return false;
    // What is on the canvas isn't the document meanwhile.
    if (this._kept) return this._kept.modified;
    if (this.canvas.paintPending) return true;
    if (this.canvas.isTransformActive() || this.canvas.hasUnplacedText()) return true;
    const top = this._historyTop();
    if (!isSameStep(top, this._savedDocument.top)) return true;
    return top === null && this.canvas.getHistoryTrimmedCount() !== this._savedDocument.trimmed;
  }

  /**
   * Record the host's copy as current. Given the Blob that `exportImage()` or
   * `exportProject()` returned, the document as that export has it, so changes
   * made while the host was storing it, and later exports that have not
   * landed, still read as modified. Without one, the last export's document,
   * or the document as it is now if nothing was exported since it was opened.
   * An export of a document that has since been replaced is ignored: it says
   * nothing about the one open now.
   */
  markSaved(exported?: Blob): void {
    this._longWork.runWaiting();
    const fromExport = exported ? this._exportMarks.get(exported) : undefined;
    if (fromExport && fromExport.generation !== this._documentGeneration) return;
    this._savedDocument = fromExport ?? this._exportedDocument ?? this._markDocument();
    this._exportedDocument = null;
    this._reportModified();
  }

  /** Show the whole new document: at 100% when it fits, zoomed out until it does otherwise. */
  private async _showWholeDocument() {
    // The canvas takes the new document size from context on its own update.
    await this.updateComplete;
    const canvas = this.canvas;
    if (!canvas) return;
    await canvas.updateComplete;
    canvas.resetView();
  }

  /** The last step that changed the drawing: selecting something doesn't modify a document. One that is held is on it already, and will be that very one. */
  private _historyTop(): HistoryEntry | null {
    if (this.canvas?.openStep) return this.canvas.openStep;
    const history = this.canvas?.getHistory() ?? [];
    for (let i = this.canvas?.getHistoryIndex() ?? -1; i >= 0; i--) {
      if (history[i] && history[i].type !== 'selection') return history[i];
    }
    return null;
  }

  private _markDocument(): DocumentMark {
    return {
      top: this._historyTop(),
      trimmed: this.canvas?.getHistoryTrimmedCount() ?? 0,
      generation: this._documentGeneration,
    };
  }

  /** A new document is open, and as it is now it is the saved one. */
  private _markSaved() {
    // A question about the document that was open no longer applies.
    this._confirmDialog?.dismiss();
    this._exportDialog?.dismiss();
    this._dismissForms(true);
    this._documentGeneration++;
    this._structured = false;
    this._adjusting = !this._isMobile;
    if (this._isMobile) this._desktopAdjusting = true;
    this._savedDocument = this._markDocument();
    this._exportedDocument = null;
    this._reportModified();
  }

  private _replaceDocumentInTurn<T>(replace: () => Promise<T>): Promise<T> {
    const turn = this._documentReplacement.then(async () => {
      await this._ready;
      const result = await replace();
      await this._showWholeDocument();
      this._markDirty();
      this._markSaved();
      return result;
    });
    // A failed replacement must not stop the ones queued behind it.
    this._documentReplacement = turn.then(() => {}, () => {});
    return turn;
  }

  /** Fires `modified-change` when `modified` flips. */
  private _reportModified() {
    const modified = this._isModified;
    if (modified === this._lastReportedModified) return;
    this._lastReportedModified = modified;
    this.dispatchEvent(new CustomEvent('modified-change', {
      detail: { modified },
      bubbles: true,
      composed: true,
    }));
  }

  private async _onceUpdated(run: () => void) {
    await this.updateComplete;
    await this.canvas?.updateComplete;
    if (this.isConnected) run();
  }

  /** Save, as the host sees it: embedded, the host is asked; standalone, the export dialog opens (in Child Mode, a PNG downloads). */
  private _requestSave() {
    if (!this.embedded) {
      // Text still being typed is on screen, and so is a stroke another
      // finger or the pen is drawing; the image has them too.
      this.canvas?.finishStroke();
      this.canvas?.commitPendingText();
      if (this._state.childMode) this.canvas?.saveCanvas();
      else this._showExportDialog();
      return;
    }
    // Commit a floating selection so the host exports what the reader sees.
    this.canvas?.finishWork({ keepCrop: true, keepOpen: true });
    this.dispatchEvent(new CustomEvent('save-request', { bubbles: true, composed: true }));
  }

  private _sayDownloaded(what: 'Exported' | 'Saved', fileName: string) {
    this._showPassingNotice(`${what} \u201c${fileName}\u201d. Look in your downloads.`);
  }

  /** Says why nothing came of what was just done, in place of whatever is still said. */
  private _say(text: string) {
    this._notice = '';
    this._showPassingNotice(text);
  }

  /** A notice that needs no answer, gone by itself; it doesn't take the place of one that may matter more. */
  private _showPassingNotice(text: string, forMs = 6000) {
    if (this._notice && this._notice !== this._passingNotice) return;
    clearTimeout(this._passingNoticeTimer);
    this._notice = this._passingNotice = text;
    this._passingNoticeTimer = window.setTimeout(() => {
      if (this._notice === text) this._notice = '';
    }, forMs);
  }

  /** A notice's button that goes with it hands the keyboard back to the editor, unless something else has taken it. */
  private _onNoticePressed = async (e: Event) => {
    const button = e.target as HTMLElement;
    await this.updateComplete;
    if (!button.isConnected && (deepActiveElement() ?? document.body) === document.body) focusEditor(this.renderRoot.firstChild!);
  };

  private _passingNotice = '';
  private _passingNoticeTimer = 0;

  /** Offers the document as it is now for export. It only reads it: a float or a crop being set up stays. */
  private _showExportDialog() {
    this._exportDialog?.show({
      project: this._currentProject && { id: this._currentProject.id, name: this._currentProject.name },
      width: this._state.documentWidth,
      height: this._state.documentHeight,
      layers: stackTree(this._state.layers).filter(({ layer }) => layer.visible).map(({ layer, clipped }) => ({
        id: layer.id, name: layer.name, compound: !isPixelLayer(layer) || clipped.some(over => over.layer.visible),
      })),
      render: (background, leaveOut, maxSide) => this.canvas.renderFlattened(background, leaveOut, maxSide),
      psd: async () => {
        const part = await this._loadPsd('export as PSD');
        return { notes: part.psdNotes(this._state.layers), write: options => this._writePsd(part, () => this.canvas.drawingAsShown(), options) };
      },
      saveCopy: () => this._saveCopy(),
      timeLapse: () => this._projectCommand('time-lapse'),
      reload: () => { void this._reloadForUpdate(); },
      downloaded: name => this._sayDownloaded('Exported', name),
    });
  }

  /** Start a new project holding a fresh document and make it current. */
  private async _replaceDocument(
    width: number,
    height: number,
    background: string | null,
    name: string,
    paint?: (layer: PixelLayer) => void,
    cannotFitMessage?: string,
  ) {
    width = Math.round(width);
    height = Math.round(height);
    checkDocumentSize(width, height);
    try {
      await this._replaceWith(async (previous, goBack) => {
        // Announced once this tab has it open (see createProject).
        const meta = await this._createProject(name);
        // Recent stamps are the user's, not the document's; they follow along
        // before the previous project, and its stamps, are discarded.
        if (this.embedded && previous) await this._carryStamps(previous.id, meta.id);
        await this._enterOrReturn(meta, async () => {
          await this._resetToFreshProject(width, height, background);
          // Painted while the load holds autosave off, so no save sees the blank layer.
          if (paint) {
            paint(this._state.layers.find(isPixelLayer)!);
            this._blankPage = null;
            this.canvas?.composite();
          }
        }, { goBack });
      });
    } catch (err) {
      const cannotFit = cannotFitMessage ?? `This browser cannot make a ${width}\u00d7${height} canvas`;
      throw err instanceof RangeError ? new RangeError(cannotFit, { cause: err }) : err;
    }
  }

  /**
   * Replaces the open document, asking nothing, by what `enter` opens in a
   * project of its own, given the way back for where that fails. Embedded, the
   * previous project is deleted: the host keeps the document, so keeping old
   * ones here would only hold their memory.
   */
  private async _replaceWith<T>(
    enter: (previous: StorageProjectMeta | null, goBack: (() => Promise<void>) | undefined) => Promise<T>,
  ): Promise<T> {
    // No input until the replacement (or the way back) is in: a stroke begun
    // on one document must not end on another's layer.
    this._replacing = true;
    // A question about the document being replaced is answered no.
    this._confirmDialog?.dismiss();
    try {
      // A press still down would otherwise leave half a stroke for the save.
      this.canvas?.cancelGesture();
      if (this._selectionSettled) await this._selectionSettled;
      this.canvas?.cancelCrop();
      this.canvas?.finishWork();
      await this._storeBeforeLeaving();
      const previous = this._currentProject;
      // Nothing stores the previous document without autosave (embedded, in
      // memory), so a failed replacement puts this very state back. (There is
      // one kept already if there wasn't even the memory for that last time.)
      const kept = this._kept ??= this._autosave || !previous || !this.canvas ? null : this._keepDocument(previous);
      // Typed text that isn't in the drawing yet is stored nowhere.
      const text = kept ? null : this.canvas?.unplacedText?.();
      const goBack = previous ? async () => {
        if (kept) return this._bringBack(kept);
        const back = this._enterProject(previous, () => this._loadProject(previous.id), true);
        // Counted as it starts: a later opening (switch, reload) bumps it.
        const generation = this._enterGeneration;
        await back;
        if (text && this._enterGeneration === generation && this._currentProject?.id === previous.id) this.canvas?.restoreText(text);
      } : undefined;
      const result = await enter(previous, goBack);
      this._kept = null;
      if (kept) this._freeLayers(kept.state.layers);
      this._announceProjects();
      if (this.embedded && previous) {
        // The new document is already on screen; failing to free the old one
        // only costs memory, and must not fail the replacement.
        try {
          await this._projectService!.deleteProject(previous.id);
        } catch (err) {
          console.warn('Could not discard the previous document:', err);
        }
      }
      await this._listOpened();
      return result;
    } finally {
      // Never reached the point of replacing it.
      if (this._kept && !this._noCanvas) this._kept = null;
      this._replacing = false;
    }
  }

  /** Reads the list with the project that has just been opened. That is done, so it mustn't seem to have failed if only this does. */
  private async _listOpened() {
    const { id } = this._currentProject!;
    this._projectList = await this._backend!.projects.list().catch(err => {
      console.warn('Could not read the list of projects:', err);
      return [this._currentProject!, ...this._projectList.filter(p => p.id !== id)];
    });
  }

  private _keepDocument(project: StorageProjectMeta): KeptDocument {
    const { canvas } = this;
    return {
      project,
      state: this._state,
      images: null,
      history: canvas.getHistory(),
      index: canvas.getHistoryIndex(),
      selection: canvas.selection,
      counter: this._layerCounter,
      modified: this.modified,
      saved: this._savedDocument,
      generation: this._documentGeneration,
      exported: this._exportedDocument,
      text: canvas.unplacedText?.() ?? null,
      beforeChild: { layer: this._activeBeforeChild, symmetry: this._symmetryBeforeChild },
      isMobile: this._isMobile,
      desktopLayersPanelOpen: this._desktopLayersPanelOpen,
      viewport: canvas.getViewport({ toKeep: true }),
      viewportSize: canvas.getViewportSize(),
    };
  }

  /**
   * Opens the document again that was kept while another was to take its
   * place. If there isn't the memory for that it stays kept, and the screen
   * that says so has this to try again.
   */
  private async _bringBack(kept: KeptDocument): Promise<void> {
    const retry = () => {
      this._opening = true;
      void this._bringBack(kept);
    };
    const back = this._enterProject(kept.project, signal => this._showKept(kept, signal), true, { retry });
    // Counted as it starts: a later opening (switch, reload) bumps it.
    const generation = this._enterGeneration;
    await back;
    if (this._noCanvas || this._enterGeneration !== generation) return;
    this._kept = null;
    // Still the document it was: edits since its last save stay unsaved, and
    // marks (and exports in flight) from before the attempt are valid again,
    // so the generation goes back too rather than moving on.
    this._documentGeneration = kept.generation;
    this._savedDocument = kept.saved;
    this._exportedDocument = kept.exported;
    this._reportModified();
    if (kept.text) this.canvas?.restoreText(kept.text);
  }

  private async _showKept(kept: KeptDocument, signal: AbortSignal) {
    if (kept.images) {
      // Whatever got as far as taking its place.
      await this._letGoOfDocument();
      const { records, blobs } = kept.images, { documentWidth, documentHeight } = kept.state;
      const { layers } = await deserializeLayers(records, documentWidth, documentHeight, blobs, { strict: true, signal });
      const canvases = new Map(layers.filter(isPixelLayer).map(({ id, canvas }) => [id, canvas]));
      kept.state = { ...kept.state, layers: kept.state.layers.map(layer => (isPixelLayer(layer) ? { ...layer, canvas: canvases.get(layer.id)! } : layer)) };
      kept.images = null;
    }
    this._layerCounter = kept.counter;
    // The layout it had (child mode keeps the compact one at any width), with
    // the desktop panel state that layout set aside, then as the width since
    // calls for; the view goes back into it.
    this._isMobile = kept.isMobile;
    this._desktopLayersPanelOpen = kept.desktopLayersPanelOpen;
    const failed = this._state.layers;
    this._state = kept.state;
    this._activeBeforeChild = kept.beforeChild.layer;
    this._symmetryBeforeChild = kept.beforeChild.symmetry;
    if (this._layoutWidth > 0) this._updateMobileLayout(this._layoutWidth);
    await this.updateComplete;
    await this.canvas?.updateComplete;
    this.canvas?.setHistory(kept.history, kept.index, kept.selection);
    this._freeLayers(failed);
    this.canvas?.composite();
    this.canvas?.restoreViewport(kept.viewport, kept.viewportSize ?? undefined);
    this._dirty = false;
    this._trackLoadedProject(kept.project.id, [], []);
    if (this._unsavableProjectId === kept.project.id) this._unsavableProjectId = null;
  }

  /**
   * Stores contents that were checked, or made just now, as a project of their
   * own and opens it, or fails with everything as it was: none in the list,
   * the document of before open again (`goBack`, as `_enterOrReturn` has it),
   * and no brush added. Gives what the person should know of it all the same,
   * and the name of the brush that came with it, if the library hadn't got it.
   */
  private async _storeAndEnter(
    contents: ProjectContents,
    { signal, onProgress, goBack, makeRoom }: { signal?: AbortSignal; onProgress?: LayersOptions['onProgress']; goBack?: () => Promise<void>; makeRoom?: MakeRoom } = {},
  ): Promise<{ notes: string[]; added: string | null }> {
    // One of its own, whatever it is a copy of, and first in the list, and in a new tab, as the one opened last.
    const { name, createdAt } = contents.meta;
    const { project: meta, lacksTimeLapse } = await addProjectIfRoom(this._backend!, { ...contents, meta: { name, createdAt } }, { signal, makeRoom });
    const notes = lacksTimeLapse ? [NO_ROOM_FOR_TIME_LAPSE] : [];
    await this._enterOrReturn(meta, loading => this._loadStored(meta.id, { strict: true, signal: loading, onProgress }), { stored: true, signal, goBack });
    this._announceProjects();
    const { brushes, blobs } = contents;
    if (brushes.presets.length === 0) return { notes, added: null };
    try {
      if (!this._library) throw new Error('There is no brush library');
      const [added] = await this._trackBrushOp(this._library.addMissing(brushes, blobs));
      return { notes, added: added?.name ?? null };
    } catch (err) {
      console.error('Could not add the brush of the project:', err);
      return { notes: [...notes, BRUSH_NOT_ADDED], added: null };
    }
  }

  /** Best effort: a stamp that cannot be copied is only a stamp to pick again. */
  private async _carryStamps(fromId: string, toId: string) {
    const held = new HeldBlobs();
    for (const { blobRef, createdAt } of (await this._stampsOf(fromId, held)).stamps) {
      await this._backend!.stamps.add(toId, held.blobs.get(blobRef)!, createdAt)
        .catch(err => console.warn('Could not keep a recent stamp:', err));
    }
  }

  private _onViewportChange() {
    if (this.canvas) {
      const next: ViewportValue = {
        ...this.canvas.getViewport(),
        viewportWidth: this.canvas.clientWidth,
        viewportHeight: this.canvas.clientHeight,
      };
      const prev = this._viewport;
      if (!sameView(next, prev) || next.viewportWidth !== prev.viewportWidth || next.viewportHeight !== prev.viewportHeight) {
        this._viewport = next;
        this._viewportProvider?.setValue(next);
      }
    }
    this._markDirty('viewport');
  }

  private _onTransformChange() {
    this.requestUpdate();
    this._reportModified();
  }

  private _onNavigatorPan(e: CustomEvent<{ x: number; y: number }>) {
    this.canvas?.centreOn(e.detail);
  }

  private _onNavigatorZoom(e: CustomEvent<{ zoom: number }>) {
    if (!this.canvas) return;
    // Center-anchored zoom: keep viewport center stable
    const middle = { x: this.canvas.clientWidth / 2, y: this.canvas.clientHeight / 2 };
    this.canvas.setViewport(zoomAbout(this.canvas.getViewport(), middle, e.detail.zoom));
  }

  private _onLayerUndo(e: CustomEvent) {
    const detail = e.detail, before = this._state;
    switch (detail.action) {
      case 'remove-layer': {
        const removedIdx = this._state.layers.findIndex(l => l.id === detail.layerId);
        const newLayers = [...repairStack(this._state.layers.filter(l => l.id !== detail.layerId))];
        if (newLayers.length === 0) return;
        // What was active before it came, or else the one below it.
        const next = newLayers.find(l => l.id === detail.active) ?? newLayers[Math.min(Math.max(0, removedIdx - 1), newLayers.length - 1)];
        const newActiveId = this._state.activeLayerId === detail.layerId ? next.id : this._state.activeLayerId;
        this._state = { ...this._state, layers: newLayers, activeLayerId: newActiveId };
        break;
      }
      case 'restore-layer': {
        const layer = detail.layer as Layer;
        const newLayers = [...this._state.layers];
        const idx = detail.index === -1 ? newLayers.length : detail.index;
        newLayers.splice(idx, 0, layer);
        const keepsActive = !detail.activate && newLayers.some(l => l.id === this._state.activeLayerId);
        this._state = { ...this._state, layers: newLayers, activeLayerId: keepsActive ? this._state.activeLayerId : layer.id };
        break;
      }
      case 'reorder': {
        const newLayers = [...this._state.layers];
        if (detail.fromIndex < 0 || detail.fromIndex >= newLayers.length ||
            detail.toIndex < 0 || detail.toIndex >= newLayers.length) break;
        const [moved] = newLayers.splice(detail.fromIndex, 1);
        newLayers.splice(detail.toIndex, 0, moved);
        this._state = { ...this._state, layers: newLayers };
        break;
      }
      case 'refresh': {
        // Force re-render by creating new layers array reference
        this._state = { ...this._state, layers: [...this._state.layers] };
        break;
      }
      case 'crop-restore': {
        const restored = detail.layers as Layer[];
        const width = detail.width as number;
        const height = detail.height as number;
        const newLayers = this._state.layers.map(layer => restored.find(({ id }) => id === layer.id) ?? layer);
        const { documentWidth, documentHeight } = this._state;
        const resized = width !== documentWidth || height !== documentHeight;
        const change: DocumentTransform | undefined = detail.change;
        const undone = detail.undone === true, now = { width: documentWidth, height: documentHeight }, size = { width, height };
        this._applyDocumentDimensions(width, height, {
          symmetry: restoreSymmetry(this._state.symmetry, detail, undone, now, size), guides: restoreGuides(this._state.guides, detail, undone, now, size),
        });
        if (this._lastSymmetryMode) this._lastSymmetryMode = turnedMode(this._lastSymmetryMode, change);
        if (this._symmetryBeforeChild) {
          const { settings, last } = this._symmetryBeforeChild;
          this._symmetryBeforeChild = {
            settings: restoreSymmetry(settings, detail, undone, now, size),
            last: last && turnedMode(last, change),
          };
        }
        this._state = { ...this._state, layers: newLayers };
        if (resized && (!detail.keepView || this._state.childMode)) void this._frameDocument();
        break;
      }
      case 'stack-replace': {
        const replaced = detail.layers as Layer[];
        const activeLayerId = detail.activeLayerId as string;
        const order = detail.order as string[] | undefined;
        if (order) {
          const byId = new Map([...this._state.layers, ...replaced].map(layer => [layer.id, layer]));
          const restored = order.map(id => byId.get(id));
          if (restored.some(layer => layer === undefined)) return;
          this._state = { ...this._state, layers: restored as Layer[], activeLayerId };
        } else {
          this._state = { ...this._state, layers: replaced, activeLayerId };
        }
        break;
      }
      case 'stack': {
        const layers = detail.layers as Layer[];
        const active = [detail.activeLayerId, this._state.activeLayerId].find(id => layers.some(layer => layer.id === id));
        this._state = { ...this._state, layers, activeLayerId: active ?? layers.at(-1)?.id ?? '' };
        break;
      }
    }
    if (this._state.activeLayerId !== before.activeLayerId || !this._state.layers.some(l => l.id === before.activeLayerId && l.mask)) {
      this._state = { ...this._state, editMask: false, maskAlone: false };
    }
    this._markDirty();
    // The step is drawn before the next update hands the layers on: with these, not with those it was made from.
    this._provider.setValue(this._buildContextValue());
  }

  private _updateMobileLayout(width: number) {
    this._layoutWidth = width;
    // Child mode keeps the compact layout at any width: a phone turned on its
    // side would otherwise show a child the whole app (projects, delete).
    const useMobileLayout = this._state.childMode || shouldUseMobileLayout(width, this._isMobile, isPhone());
    if (useMobileLayout === this._isMobile) return;

    this._isMobile = useMobileLayout;
    // The layers sheet covers the mobile toolbar; don't carry an open desktop
    // sidebar over into it.
    if (useMobileLayout) {
      this._desktopLayersPanelOpen = this._state.layersPanelOpen;
      this._state = { ...this._state, layersPanelOpen: false };
      this._desktopAdjusting = this._adjusting;
      this._adjusting = false;
    } else if (this._desktopLayersPanelOpen !== null) {
      this._state = { ...this._state, layersPanelOpen: this._desktopLayersPanelOpen };
      this._desktopLayersPanelOpen = null;
    }
    if (!useMobileLayout && this._desktopAdjusting !== null) {
      this._adjusting = this._desktopAdjusting;
      this._desktopAdjusting = null;
    }
  }

  /** The width the layout was last chosen for. */
  private _layoutWidth = 0;

  override connectedCallback() {
    super.connectedCallback();
    this._detached = false;
    // Standalone, the page is the editor: keys typed before any click are its.
    if (!this.embedded) this._strayKeysOurs = true;
    this._initStorage();
    // Back after a while away (a cached view, say): reopen what leaving closed.
    // A failing save's retry stopped while out of the document: resume.
    if (this._saveError && this._dirty) this._scheduleSaveRetry();
    // Back after letting go of the shared brush registries (see disconnectedCallback).
    if (this._library?.released && !(this._backendClosed && this._backend)) void this._library.reload();
    if (this._backendClosed && this._backend) {
      this._backendClosed = false;
      // The library may have changed meanwhile (other tabs say so only to open ones).
      const reopen = this._backend.init()
        .then(() => this._library?.reload())
        .catch(e => {
          // Another window upgraded storage while this editor was away.
          if (e instanceof StorageClosedError && e.versionChange) this._enterStorageClosed();
          else console.error('Could not reopen storage:', e);
        })
        .finally(() => { if (this._backendReopen === reopen) this._backendReopen = null; });
      this._backendReopen = reopen;
    }
    // Back after letting go of its project: edit it again, as now stored
    // (another tab may have changed it), if it's free.
    if (this._readOnly && !this._projectLock && this._projectLoads === 0) void this._editHere(false);
    // At once, as the observer tells of it only after a host's first document is there, which would be fitted into the other layout.
    if (this.clientWidth) this._updateMobileLayout(this.clientWidth);
    this._mobileObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        this._updateMobileLayout(entry.contentRect.width);
      }
      this._followTelling();
    });
    this._mobileObserver.observe(this);
    this.addEventListener('keydown', this._onKeyDownCapture, true);
    this.addEventListener('keydown', this._onKeyDown);
    this._lowWindow?.addEventListener('change', this._onLowWindow);
    if (this._lowWindow) this._onLowWindow();
    document.addEventListener('focusin', this._onDocumentFocusIn);
    document.addEventListener('keydown', this._onStrayKeyDown);
    document.addEventListener('pointerdown', this._onDocumentPointerDown, true);
    window.addEventListener('beforeunload', this._onBeforeUnload);
    window.addEventListener('online', this._onOnline);
    window.addEventListener('pagehide', this._onPageHide);
    window.addEventListener('storage', this._onTimeLapseSettings);
    window.addEventListener('storage', this._onGestureSettings);
    window.addEventListener('storage', this._onColourSettings);
    window.addEventListener('storage', this._onPalettesStored);
    window.addEventListener('storage', this._onGradientsStored);
    window.addEventListener('storage', this._onKeepingNoted);
    void this._palettes.reread();
    this._gradients.reread();
    // (Where nothing can be stored they are what they were as it was moved in the page.)
    if (!this.embedded) {
      const colours = loadColourSettings(), gestures = loadGestures();
      if (colours !== NO_COLOUR_SETTINGS) this._colours = colours;
      if (gestures !== ALL_GESTURES) this._gestures = gestures;
    }
    // (A screen reader presses without a pointer.)
    for (const type of ['pointerdown', 'click']) this.addEventListener(type, this._onPressWhilePicking, true);
    this._focusOrigin.listen();
    this._onTimeLapseSettings();
    document.addEventListener('visibilitychange', this._onVisibilityChange);
    // A host's page keeps what is dropped beside the editor.
    this._drops.listen(this.embedded ? this : window);
    this._doublePresses.listen();
  }

  /**
   * Whether keys pressed with nothing focused are the editor's: focus last
   * fell from something in it (a button that was disabled or removed, say)
   * rather than the user clicking away from it on the page.
   */
  private _strayKeysOurs = false;

  // Focus or a press anywhere says whose they are (another editor's, say).
  private _onDocumentFocusIn = (e: FocusEvent) => {
    this._strayKeysOurs = e.composedPath().includes(this);
  };

  private _onDocumentPointerDown = (e: PointerEvent) => {
    this._strayKeysOurs = e.composedPath().includes(this);
  };

  /** Whether a key that wasn't pressed in the editor is for it. */
  private _isStrayKey(e: KeyboardEvent): boolean {
    // Tab moves on from where focus was, as the browser does.
    if (!this._strayKeysOurs || e.defaultPrevented || e.key === 'Tab') return false;
    // Typed inside the editor: its own handler has it. (In a host component's
    // shadow tree, the target seen here is that component.)
    if ((this.getRootNode() as Document | ShadowRoot).activeElement === this || e.composedPath().includes(this)) return false;
    // Focus fell to the page, or to what holds the editor (a host's dialog,
    // or a host component whose shadow tree it is in).
    return e.target instanceof Node && containsAcrossShadows(e.target, this);
  }

  private _onStrayKeyDown = (e: KeyboardEvent) => {
    if (!this._isStrayKey(e)) return;
    // Standalone, not the browser's either while a dialog has the editor inert.
    if (!this.embedded && this._isKeptFromBrowser(e)) e.preventDefault();
    // Take the keyboard back, so later keys come straight here; an editor
    // that can't take it (hidden, inert, no tabindex) leaves keys alone.
    this.focus({ preventScroll: true });
    if ((this.getRootNode() as Document | ShadowRoot).activeElement !== this) return;
    this._onKeyDown(e);
  };

  private _initStorage() {
    if (this._initPromise) return;
    this._initPromise = this._doInitStorage();
  }

  private async _doInitStorage() {
    try {
      const callerSupplied = !!this.storageBackend;
      const backend = this.storageBackend ?? (this.embedded ? new MemoryBackend() : new IndexedDBBackend({
        onBlocked: (b) => { this._storageBlocked = b; },
        onVersionChange: () => this._onStorageVersionChange(),
      }));
      await backend.init();
      this._backend = backend;
      this._ownsBackend = !callerSupplied;
      this._autosave = !(this.embedded && !callerSupplied);
      this._projectService = new ProjectService(backend);
      this._givePaletteStore(backend.palettes ?? new MemoryPaletteStore());
      // A host may ask for them.
      if (this.embedded) await this._palettes.load();
      // Custom brushes are the user's, not a project's: loaded before any
      // project, so a brush restored with a sampled tip finds it.
      let brushStore;
      try { brushStore = backend.brushes; } catch { /* a backend that isn't open keeps none */ }
      if (brushStore) {
        const library = new BrushLibrary(brushStore, () => this.requestUpdate(), () => this._tabs?.postMessage({ type: 'brushes' }));
        this._library = library;
        await library.load().catch(err => console.error('Could not load custom brushes:', err));
      }
      // (The element keeps them.)
      new ContextProvider(this, {
        context: storageBackendContext,
        initialValue: this._backend,
      });
      new ContextProvider(this, {
        context: projectServiceContext,
        initialValue: this._projectService,
      });
      this._storageState = 'ready';
      // Bootstrap project list now that storage is ready.
      // Cannot rely on firstUpdated() because it fires after the first render,
      // which happens before this async init completes.
      await this._bootstrapProjects();
      this._markSaved();
      this._resolveReady();
    } catch (e) {
      this._rejectReady(e);
      console.error('Storage initialization failed:', e);
      this._storageState = 'error';
      this._storageError = e instanceof StorageClosedError && e.versionChange
        ? 'A newer version of Ketchup has updated local storage. Reload to use it.'
        : 'Could not open local storage. Try reloading or checking browser storage settings.';
    } finally {
      this._resolveUsable();
    }
  }

  private async _bootstrapProjects() {
    // (What this ends in is an opening.)
    this._shutWhileOpening();
    this._projectList = await this._backend!.projects.list();
    // A reloaded tab reopens its own project (another tab may be editing
    // the one saved last); a new tab opens the one saved last.
    const own = this.embedded ? null : this._readTabProject();
    const wanted = this._projectList.find(p => p.id === own) ?? this._projectList[0];
    const left = await this._leftOpenings(this._projectList);
    const first = left.includes(wanted) ? this._projectList.find(p => !left.includes(p)) : wanted;
    if (first) {
      await this._enterProject(first, () => this._loadProject(first.id), true);
    } else {
      try {
        await this._enterNewProject(async () => {
          // The first render may have measured a pre-mobile layout; fit to the real one.
          await this.updateComplete;
          await this.canvas?.updateComplete;
          this.canvas?.resetView();
          // The canvas has made it white, as the first page there is.
          this._blankPage = { background: '#ffffff' };
        });
      } catch (err) {
        // The editor already carries on in a blank document: not a reason to fail the app.
        console.error('Could not start the first project cleanly:', err);
      }
    }
    // Told each time that something opens in its place, and once of one that
    // was chosen where this one would have opened anyway.
    const closed = first === wanted ? left.find(p => !openingWasTold(p.id)) : wanted;
    if (closed) {
      tellOfOpening(closed.id);
      const notice = `\u201c${closed.name}\u201d didn\u2019t finish opening last time, so it was left closed.`;
      this._noticeButton = { of: notice, label: 'Try again', press: () => this._switchTo(closed.id) };
      this._notice = notice;
    }
    void this._keepStored('start');
  }

  override disconnectedCallback() {
    super.disconnectedCallback();
    this._detached = true;
    // Work in progress goes onto its layer while the canvas can still put it
    // there (it lets go of a float, a text box and a stroke as it leaves), and
    // in time for the save below. A crop being set up stays for a return.
    this.canvas?.finishWork({ keepCrop: true });
    this._mobileObserver?.disconnect();
    this._mobileObserver = null;
    this.removeEventListener('keydown', this._onKeyDownCapture, true);
    this.removeEventListener('keydown', this._onKeyDown);
    this._lowWindow?.removeEventListener('change', this._onLowWindow);
    document.removeEventListener('focusin', this._onDocumentFocusIn);
    document.removeEventListener('keydown', this._onStrayKeyDown);
    document.removeEventListener('pointerdown', this._onDocumentPointerDown, true);
    window.removeEventListener('beforeunload', this._onBeforeUnload);
    window.removeEventListener('online', this._onOnline);
    this._drops.stop();
    this._doublePresses.stop();
    this._cancelSaveRetry();
    window.removeEventListener('pagehide', this._onPageHide);
    window.removeEventListener('storage', this._onTimeLapseSettings);
    window.removeEventListener('storage', this._onGestureSettings);
    window.removeEventListener('storage', this._onColourSettings);
    window.removeEventListener('storage', this._onPalettesStored);
    window.removeEventListener('storage', this._onGradientsStored);
    window.removeEventListener('storage', this._onKeepingNoted);
    clearTimeout(this._keepingTimer);
    for (const type of ['pointerdown', 'click']) this.removeEventListener(type, this._onPressWhilePicking, true);
    this._focusOrigin.unlisten();
    this._stopTellingTimer();
    document.removeEventListener('visibilitychange', this._onVisibilityChange);
    // Deliver a coalesced wheel/pinch viewport change while it can still be saved.
    this.canvas?.flushViewportChange?.();
    // Flush any pending save, then dispose the backend only after the save
    // settles. dispose() closes the IDBDatabase, so calling it while _save()
    // still has open transactions would cause InvalidStateError and silently
    // drop the user's final edits.
    setTimeout(() => {
      if (this.isConnected) return;
      // The tips and patterns this editor registered are shared by every editor on the page: let go of them as it stays out.
      this._library?.release();
      // What it opened won't be on the screen, and nobody is to take it for what a page died of. (While that still loads, a page may.)
      if (this._projectLoads === 0) this._openingMark?.end();
    }, 0);
    if (this._dirty || this._savePromise || this._recorder?.hasWork) {
      this._storeAndLeave();
    } else {
      if (this._saveTimer) {
        clearTimeout(this._saveTimer);
        this._saveTimer = null;
      }
      // A move in the DOM reconnects at once; only an editor still out of
      // the document closes its storage and lets go of its project.
      setTimeout(() => this._leaveProject(), 0);
      if (this._ownsBackend) {
        const backend = this._backend;
        setTimeout(() => this._closeBackend(backend), 0);
      }
    }
  }

  /** Stores what there is, then lets go of the project and closes storage, if the editor is still out of the document. */
  private _storeAndLeave() {
    // Capture the backend ref and ownership flag now — if the element
    // reconnects before the save settles, _initStorage() will assign a
    // new backend and the finally callback must dispose the OLD one.
    const backendToDispose = this._ownsBackend ? this._backend : undefined;
    const savePromise = this._dirty
      ? this._flushWhileDetached()
      : this._savePromise ?? Promise.resolve();
    savePromise.finally(() => this._storeRecording()).finally(() => {
      this._leaveProject();
      this._closeBackend(backendToDispose);
    });
  }

  /**
   * Lets another tab edit the project, once out of the document with the
   * last save in; it's then only shown here until a return reloads it. Work
   * not stored (its save failed) keeps the project here.
   */
  private _leaveProject() {
    if (this.isConnected || !this._projectLock || this._hasUnsavedWork()) return;
    // A project loading (back briefly, gone again) is let go once it's in.
    if (this._projectLoads > 0) {
      setTimeout(() => this._leaveProject(), 100);
      return;
    }
    const id = this._projectLock.id;
    this._releaseProjectLock();
    this._announceFree(id);
    this._tabs?.close();
    this._tabs = null;
    this._readOnly = true;
  }

  /**
   * Tells other tabs that this one let go of project `id` with no one asking
   * for it (its editor left the page), once the browser has it free: a tab
   * showing it read-only (one that handed it over, say) edits it again.
   */
  private _announceFree(id: string) {
    if (!this._locks || typeof BroadcastChannel === 'undefined') return;
    void this._lockAsked.then(() => {
      const channel = new BroadcastChannel('ketchup-projects');
      channel.postMessage({ type: 'free', id });
      channel.close();
    });
  }

  /** Taken out of the document (and not back yet). */
  private _detached = false;
  /** Whether leaving the document closed our backend, which a return reopens. */
  private _backendClosed = false;
  private _backendReopen: Promise<void> | null = null;

  private _closeBackend(backend: StorageBackend | undefined) {
    if (!backend || this.isConnected) return;
    if (backend === this._backend) {
      // Work that couldn't be stored keeps storage open for another try
      // (and the project, `_leaveProject`).
      if (this._hasUnsavedWork()) return;
      // A project loading (back briefly, gone again) closes once it's in.
      if (this._projectLoads > 0) {
        setTimeout(() => this._closeBackend(backend), 100);
        return;
      }
    }
    // Reopening (back briefly, gone again): close once it's open.
    if (this._backendReopen) {
      void this._backendReopen.then(() => this._closeBackend(backend));
      return;
    }
    // A brush being stored finishes first.
    if (backend === this._backend && this._brushOps.size > 0) {
      void Promise.allSettled([...this._brushOps]).then(() => this._closeBackend(backend));
      return;
    }
    if (backend === this._backend) this._backendClosed = true;
    void backend.dispose();
  }

  /**
   * Another window (a newer build) wants to upgrade storage. Stops edits here,
   * stores what is under way, then (once this resolves the backend closes
   * the database) saves nothing more and lets go of the project, so the
   * upgrade goes ahead and that window can edit it. Only a reload, into the
   * newer build, edits here again.
   */
  private async _onStorageVersionChange() {
    if (this._updateRequired) return;
    this._updateRequired = true;
    this._readOnly = true;
    // Work in progress onto its layer, for the save below.
    this.canvas?.finishWork({ keepCrop: true, final: true });
    this.canvas?.flushViewportChange?.();
    try {
      await this._storeBeforeLeaving();
      await this._savesDone();
      // A brush being stored goes in before storage closes.
      await Promise.allSettled([...this._brushOps]);
      // Work kept from a take-over can't be stored in its project, and the
      // reload this window now needs would lose it: stored as a new project
      // while storage is still open (what "Keep them as a new project" does).
      if (this._stranded && !this._keeping) await this._keepAsNewProject();
    } finally {
      this._enterStorageClosed();
    }
  }

  /**
   * Storage is closed for a newer build's upgrade (now, or found so when
   * reopening it on a return to the page): nothing is saved or loaded here
   * any more, and the project is let go for the window that can edit it.
   */
  private _enterStorageClosed() {
    this._updateRequired = true;
    this._readOnly = true;
    this._storageClosed = true;
    this._clearSaveError();
    if (this._saveTimer) {
      clearTimeout(this._saveTimer);
      this._saveTimer = null;
    }
    this._releaseProjectLock();
    if (document.hidden) this._reloadIfIdle();
  }

  /**
   * A newer build of the app has taken over this page's service worker (the
   * standalone app's entry calls this). Reloads into it while the page is
   * hidden with nothing to lose (now, or the next time it is hidden);
   * meanwhile offers a reload.
   */
  updateReady() {
    if (this.embedded) return;
    this._updateReady = true;
    if (document.hidden) void this._reloadWhileHidden();
  }

  private get _showUpdateNotice() {
    return this._updateReady && !this._updateNoticeDismissed && !this._updateRequired;
  }

  /** Settles once no save of this tab's is under way. */
  private async _savesDone() {
    while (this._savePromise) await this._savePromise.catch(() => undefined);
  }

  /** The page was hidden with an update waiting: stores what is pending, then reloads if still hidden and idle. */
  private async _reloadWhileHidden() {
    if (!this._storageClosed) await this._storeBeforeLeaving();
    await this._savesDone();
    if (document.hidden) this._reloadIfIdle();
  }

  /** Reloads for an update if nothing would be lost or cut short by it. */
  private _reloadIfIdle() {
    if (!this._updateReady && !this._storageClosed) return;
    if (this._hasUnsavedWork() || this._savePromise || this._stranded || this._claiming || this._keeping
      || this._handingOver || this._projectLoads > 0 || (this._dirty && !this._storageClosed) || this._brushOps.size > 0
      || this._forms.some(form => form?.open) || this._openFileDialog?.busy
      // A crop being set up, a selection being dragged, a dropped image's resize dialog.
      || this.canvas?.hasInteractionInProgress?.() || this._exportDialog?.open) return;
    this._reload();
  }

  /** The update banner's and overlay's Reload: stores what it can first. */
  private async _reloadForUpdate() {
    if (this._selectionSettled) await this._selectionSettled;
    this.canvas?.finishWork({ keepCrop: true });
    this.canvas?.flushViewportChange?.();
    if (!this._storageClosed) await this._storeBeforeLeaving();
    await this._savesDone();
    // Work that couldn't be stored: the browser asks first (beforeunload).
    this._reload();
  }

  /** The read-only overlay's ways to another project (phone layout, whose menu is out of reach under it). */
  private _renderOverlayProjects() {
    const others = this._projectList.filter(p => p.id !== this._currentProject?.id);
    return html`
      ${others.length ? html`
        <button class="other-way" @click=${() => { this._overlayProjects = !this._overlayProjects; }}>Open another project</button>
        ${this._overlayProjects ? html`
          <div class="read-only-actions">
            ${others.map(p => html`
              <button @click=${() => { this._overlayProjects = false; this._buildContextValue().switchProject(p.id); }}>${p.name}</button>
            `)}
          </div>
        ` : ''}
      ` : ''}
      ${this.embedded || this._state.childMode ? '' : html`
        <div class="read-only-actions">
          ${projectCommands({ timeLapse: this._timeLapse }).map(({ id, short }) => html`<button class="other-way" @click=${() => this._projectCommand(id)}>${short}</button>`)}
        </div>
      `}
    `;
  }

  /** The way out for work that storage doesn't take. */
  private _renderSaveCopy() {
    return this.embedded ? '' : html`<button @click=${() => this._saveCopy()}>Save a copy to a file</button>`;
  }

  /** The read-only overlay's "Use here" (as `label`), and what follows a press. */
  private _renderClaim(label: string) {
    if (this._waitingForTab) {
      return this._otherTabSilent ? html`
        <p>The other tab hasn't let go yet. It may be busy (a dialog, a long save) or frozen in the background. Taking over keeps any changes it hasn't saved there, to keep as a new project.</p>
        <button @click=${() => this._forceTakeOver?.()}>Use here anyway</button>
      ` : html`<p>Waiting for the other tab to save…</p>`;
    }
    if (this._claiming) return html`<p>${this._keeping ? 'Saving them as a new project…' : 'Opening the project…'}</p>`;
    return html`<button @click=${() => this._editHere(true)}>${label}</button>`;
  }

  /** It heads the notices, which cover none of the controls: it can be there for long. */
  private _renderSaveBanner() {
    if (!this._saveError) return '';
    const isFull = this._lastSaveError instanceof StorageQuotaError;
    const saveCopy = this._state.childMode ? '' : this._renderSaveCopy();
    return html`
      <div class="save-banner ${isFull || saveCopy ? 'actionable' : ''}" role="alert">
        <span>${isFull ? `Couldn't save your work: storage is full.${this.embedded ? '' : ' Delete projects you no longer need to make room.'}`
          : "Couldn't save your work. Trying again\u2026"}</span>
        ${isFull || saveCopy ? html`
          <div class="save-actions">
            ${isFull ? html`<button @click=${() => this._retrySaveNow()}>Try again</button>` : ''}
            ${saveCopy}
          </div>
        ` : ''}
      </div>
    `;
  }

  override render() {
    if (this._storageState === 'loading') {
      return html`<div style="display:flex;align-items:center;justify-content:center;height:100%;color:#888;">${this._storageBlocked ? 'Close other Ketchup windows to finish updating' : 'Loading...'}</div>`;
    }
    if (this._storageState === 'error') {
      return html`<div style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:100%;color:#ff6b6b;gap:8px;">
        <p>Failed to initialize storage</p>
        <p style="font-size:0.85em;color:#999;">${this._storageError}</p>
      </div>`;
    }
    const adjusted = this._adjusted, isSheet = this._isMobile && !this._isLow;
    return html`<div class="app">
      ${!this._isMobile ? html`<tool-settings ?inert=${this._stranded || this._updateRequired || (this._switching && !this._opening)}></tool-settings>` : ''}
      <div class="main-area">
        ${this._readOnly || this._switching ? html`
          <div class="read-only ${!this._updateRequired && (this._opening || this._switching) ? 'opening' : ''}" role="alert">
            ${this._updateRequired ? html`
              ${this._storageClosed ? html`
                <p>Ketchup was updated in another window. Reload this one to keep editing.</p>
                ${this._hasUnsavedWork() ? html`<p class="save-error">Changes made here since the last save couldn't be stored.</p>` : ''}
                <div class="read-only-actions">
                  ${this._hasUnsavedWork() ? this._renderSaveCopy() : ''}
                  <button @click=${() => { void this._reloadForUpdate(); }}>Reload</button>
                </div>
              ` : html`<p>Ketchup was updated in another window. Saving your changes…</p>`}
            ` : this._opening || this._switching ? html`
              <p>Opening the project…</p>
              ${this._opening && this._isMobile ? this._renderOverlayProjects() : ''}
            ` : this._projectGone ? html`
              <p>This project was deleted in another tab.${this._stranded ? ' Changes made here since the last save are still here.' : ''}</p>
              ${this._keepError ? html`<p class="save-error">${this._keepError}</p>` : ''}
              <div class="read-only-actions">
                ${this._stranded ? html`<button ?disabled=${this._keeping} @click=${() => this._keepAsNewProject()}>Keep them as a new project</button>${this._renderSaveCopy()}` : ''}
                <button ?disabled=${this._keeping} @click=${() => { this._stranded = false; void this._openAfterGone().catch(err => console.error('Could not open another project:', err)); }}>${this._stranded ? 'Discard and open another project' : 'Open another project'}</button>
              </div>
            ` : this._stranded ? html`
              <p>Another tab took this project over before this tab saved its latest changes. They are still here.</p>
              ${this._keepError ? html`<p class="save-error">${this._keepError}</p>` : ''}
              ${this._waitingForTab ? html`
                ${this._renderClaim('')}
                <div class="read-only-actions">
                  <button @click=${() => this._keepAsNewProject()}>Keep them as a new project</button>
                  ${this._renderSaveCopy()}
                </div>
              ` : this._claiming ? this._renderClaim('') : html`
                <div class="read-only-actions">
                  <button @click=${() => this._keepAsNewProject()}>Keep them as a new project</button>
                  ${this._renderSaveCopy()}
                  ${this._renderClaim('Use here without them')}
                </div>
              `}
            ` : this._noCanvas ? html`
              ${this._retryOpen ? html`
                <p>There isn't enough memory to open \u201c${this._currentProject?.name}\u201d just now. ${
                  this._kept ? 'It is kept as long as this page is open.' : 'It is stored and safe.'}</p>
                <button @click=${this._retryOpen}>Try again</button>
              ` : html`<p>Couldn't make a document to edit. Open another project, or reload to try again.</p>`}
              ${this._isMobile ? this._renderOverlayProjects() : ''}
            ` : this._handingOver ? html`<p>Saving, for the tab that asked to edit this project…</p>` : html`
              <p>This project is open in another tab. Changes made there are saved; this tab only shows it.</p>
              ${this._keptElsewhere
                ? html`<p>That tab couldn't save its changes, so it keeps the project for now.</p>` : ''}
              ${this._renderClaim('Use here')}
              ${this._isMobile && !this._waitingForTab && !this._claiming ? this._renderOverlayProjects() : ''}
            `}
          </div>
        ` : ''}
        ${this._drops.offered !== null ? html`<div class="drop-frame">${this._drops.offered ? html`<span>${this._drops.offered}</span>` : ''}</div>` : ''}
        <app-toolbar ?inert=${this._readOnly || this._switching || this._replacing}></app-toolbar>
        <div class="canvas-area">
          ${this._notice || this._showUpdateNotice || this._saveError || this._tellsOfRecording || this._asksOfKeeping ? html`
            <div class="notices" style=${this._edgeTaken ? `${this._isMobile ? 'top' : 'bottom'}: ${this._edgeTaken + 8}px` : ''} @click=${this._onNoticePressed}>
              ${this._renderSaveBanner()}
              ${this._showUpdateNotice ? html`
                <div class="notice" role="status">
                  <span>A new version of Ketchup is ready.</span>
                  <button class="notice-action" @click=${() => { void this._reloadForUpdate(); }}>Reload</button>
                  <button aria-label="Dismiss" @click=${() => { this._updateNoticeDismissed = true; }}>×</button>
                </div>
              ` : ''}
              ${this._tellsOfRecording ? html`
                <div class="notice asking telling" role="status">
                  <span>Ketchup records how you draw, to watch again or share as a video: under Time-lapse in the ${this._menuOfProjects} menu. It stays on this device. \u201cDon't record\u201d also deletes what was recorded so far${this._asksOfOthers() ? ', in other drawings too' : ''}.</span>
                  <div class="save-actions">
                    <button class="notice-action" @click=${() => this._answerRecording(true)}>OK</button>
                    <button class="notice-action" @click=${() => this._answerRecording(false)}>Don't record</button>
                  </div>
                </div>
              ` : ''}
              ${this._renderKeeping()}
              ${this._notice ? html`
                <div class="notice" role="status">
                  <span>${this._notice}</span>
                  ${this._noticeButton?.of === this._notice ? html`
                    <button class="notice-action" @click=${() => this._pressNotice()}>${this._noticeButton.label}</button>
                  ` : ''}
                  <button aria-label="Dismiss" @click=${() => { this._notice = ''; }}>×</button>
                </div>
              ` : ''}
            </div>
          ` : ''}
          <drawing-canvas
            .covered=${adjusted && !isSheet ? AdjustmentEditor.COVERS : 0}
            .coveredTo=${this._coveredTo}
            .coveredBelow=${adjusted && isSheet ? this._sheetCovers : 0}
            .newTrace=${this._newTrace}
            .setsGradient=${this._gradientHeld}
            .longWork=${this._longWork}
            ?inert=${this._readOnly || this._switching || this._replacing}
            @pointerdown=${this._onCanvasPress}
            @pointerup=${this._onCanvasPress}
            @history-change=${this._onHistoryChange}
            @open-step=${() => this._markDirty()}
            @picture-whole=${() => this._recorder?.pictureIsWhole()}
            @selection-change=${this._onSelectionChange}
            @crop-set=${(e: CustomEvent<boolean>) => { this._cropping = e.detail; }}
            @edge-taken=${(e: CustomEvent<{ taken: number }>) => { this._edgeTaken = e.detail.taken; }}
            @layer-undo=${this._onLayerUndo}
            @painted=${this._onPainted}
            @change-failed=${(e: CustomEvent<unknown>) => this._onChangeFailed(e.detail)}
            @crop-commit=${this._onCropCommit}
            @transform-change=${this._onTransformChange}
            @pending-text-change=${this._reportModified}
            @fill-pending-change=${this._reportModified}
            @viewport-change=${this._onViewportChange}
          ></drawing-canvas>
          ${adjusted ? html`
            <adjustment-editor .layerId=${adjusted} ?sheet=${isSheet} ?inert=${this._replacing} @resized=${this._onEditorResized}></adjustment-editor>` : ''}
          <busy-sign .says=${this._doing}></busy-sign>
        </div>
        ${!this._isMobile ? html`
          <div class="right-sidebar ${this._structured ? 'structured' : ''} ${this._state.layersPanelOpen ? '' : 'collapsed'}" ?inert=${this._readOnly || this._switching}>
            <navigator-panel
              @navigator-pan=${this._onNavigatorPan}
              @navigator-zoom=${this._onNavigatorZoom}
            ></navigator-panel>
            <layers-panel ?compact=${this._structured}></layers-panel>
          </div>
        ` : ''}
      </div>
      ${this._isMobile && !this._state.childMode && !this._readOnly && !this._switching
        ? html`<layers-panel></layers-panel>` : ''}
      <confirm-dialog></confirm-dialog>
      <new-project-dialog></new-project-dialog>
      <resize-image-dialog></resize-image-dialog>
      <resize-canvas-dialog></resize-canvas-dialog>
      <export-dialog .hasTimeLapse=${this._timeLapse?.hasSteps ?? false}></export-dialog>
      <save-file-dialog></save-file-dialog>
      <open-file-dialog></open-file-dialog>
      <storage-dialog></storage-dialog>
      <time-lapse-dialog .settings=${this._timeLapseSettings} .recording=${this._timeLapse}></time-lapse-dialog>
      <input type="file" hidden tabindex="-1" aria-hidden="true" @change=${this._onFilePicked} />
    </div>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'drawing-app': DrawingApp;
  }
}
