import { vi } from 'vitest';
import type { Adjustment } from '../src/engine/adjustments.ts';
import { getDefaultDescriptor } from '../src/engine/brush-presets.ts';
import type { Mask } from '../src/engine/mask.ts';
import { NO_GUIDES } from '../src/engine/guides.ts';
import { NO_SYMMETRY } from '../src/engine/symmetry.ts';
import type { BrushDescriptor, BrushDynamics, BrushJitter, BrushScatter, BrushColorDynamics, BrushFade, BrushTexture, InkDescriptor, TipDescriptor } from '../src/engine/types.ts';
import { DEFAULT_LIQUIFY } from '../src/tools/liquify-settings.ts';
import { DEFAULT_GRADIENT } from '../src/utils/gradients.ts';
import { DEFAULT_SMUDGE } from '../src/tools/smudge-settings.ts';
import { DEFAULT_SELECT_OPTIONS, type SelectOptions } from '../src/tools/selection-options.ts';
import type { AdjustmentLayer, DrawingState, GroupLayer, PixelLayer } from '../src/types.ts';
import { uprightView } from '../src/utils/view.ts';

type BrushOverrides = Omit<Partial<BrushDescriptor>, 'tip' | 'ink' | 'dynamics' | 'jitter' | 'scatter' | 'color' | 'fade' | 'texture'> & {
  tip?: Partial<TipDescriptor>;
  ink?: Partial<InkDescriptor>;
  dynamics?: Partial<BrushDynamics>;
  jitter?: Partial<BrushJitter>;
  scatter?: Partial<BrushScatter>;
  color?: Partial<BrushColorDynamics>;
  fade?: Partial<BrushFade>;
  texture?: Partial<BrushTexture>;
};

export function makeBrush(overrides: BrushOverrides = {}): BrushDescriptor {
  const base = getDefaultDescriptor();
  return {
    ...base,
    ...overrides,
    tip: {
      ...base.tip,
      ...(overrides.tip ?? {}),
    },
    ink: {
      ...base.ink,
      ...(overrides.ink ?? {}),
    },
    dynamics: {
      ...base.dynamics,
      ...(overrides.dynamics ?? {}),
    },
    jitter: {
      ...base.jitter,
      ...(overrides.jitter ?? {}),
    },
    scatter: {
      ...base.scatter,
      ...(overrides.scatter ?? {}),
    },
    color: {
      ...base.color,
      ...(overrides.color ?? {}),
    },
    fade: {
      ...base.fade,
      ...(overrides.fade ?? {}),
    },
    texture: {
      ...base.texture,
      ...(overrides.texture ?? {}),
    },
  };
}

export function makeCanvas(width = 100, height = 100): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

export function makeLayer(
  width = 100,
  height = 100,
  overrides: Partial<PixelLayer> = {},
): PixelLayer {
  const canvas = overrides.canvas ?? document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return {
    ...overrides,
    id: overrides.id ?? 'l1',
    name: overrides.name ?? 'Layer 1',
    visible: overrides.visible ?? true,
    opacity: overrides.opacity ?? 1,
    blendMode: overrides.blendMode ?? 'normal',
    alphaLocked: overrides.alphaLocked ?? false,
    canvas,
  };
}

export function makeGroup(id: string, overrides: Partial<GroupLayer> = {}): GroupLayer {
  return { kind: 'group', id, name: id, visible: true, opacity: 1, blendMode: 'pass-through', ...overrides };
}

export function makeAdjustment(id: string, adjustment: Adjustment, overrides: Partial<AdjustmentLayer> = {}): AdjustmentLayer {
  return { kind: 'adjustment', id, name: id, visible: true, opacity: 1, blendMode: 'normal', adjustment, ...overrides };
}

export function makeState(
  overrides: Omit<Partial<DrawingState>, 'brush' | 'selectOptions'> & { brush?: BrushOverrides; selectOptions?: Partial<SelectOptions> } = {},
): DrawingState {
  const documentWidth = overrides.documentWidth ?? 100;
  const documentHeight = overrides.documentHeight ?? 100;
  const layers = overrides.layers ?? [makeLayer(documentWidth, documentHeight)];
  const brush = makeBrush(overrides.brush);
  return {
    activeTool: overrides.activeTool ?? 'select',
    strokeColor: overrides.strokeColor ?? '#000000',
    fillColor: overrides.fillColor ?? '#ff0000',
    useFill: overrides.useFill ?? false,
    brush,
    activePreset: overrides.activePreset ?? 'round',
    isPresetModified: overrides.isPresetModified ?? false,
    stampImage: overrides.stampImage ?? null,
    activeStampId: overrides.activeStampId ?? null,
    stampSize: overrides.stampSize ?? 120,
    smudge: { ...DEFAULT_SMUDGE, ...overrides.smudge },
    liquify: { ...DEFAULT_LIQUIFY, ...overrides.liquify },
    gradient: { ...DEFAULT_GRADIENT, ...overrides.gradient },
    gradientStop: overrides.gradientStop ?? 0,
    fillTolerance: overrides.fillTolerance ?? 32,
    selectOptions: { ...DEFAULT_SELECT_OPTIONS, ...overrides.selectOptions },
    selectMode: overrides.selectMode ?? 'new',
    layers,
    activeLayerId: overrides.activeLayerId ?? layers[0]?.id ?? '',
    editMask: overrides.editMask ?? false,
    maskColor: overrides.maskColor ?? '#000000',
    maskAlone: overrides.maskAlone ?? false,
    layersPanelOpen: overrides.layersPanelOpen ?? true,
    documentWidth,
    documentHeight,
    cropAspectRatio: overrides.cropAspectRatio ?? 'free',
    fontFamily: overrides.fontFamily ?? 'sans-serif',
    fontSize: overrides.fontSize ?? 24,
    fontBold: overrides.fontBold ?? false,
    fontItalic: overrides.fontItalic ?? false,
    eyedropperSampleAll: overrides.eyedropperSampleAll ?? true,
    stabilizer: overrides.stabilizer ?? 0,
    symmetry: overrides.symmetry ?? { ...NO_SYMMETRY },
    guides: overrides.guides ?? NO_GUIDES,
    childMode: overrides.childMode ?? false,
  };
}

export function attachCanvasElements(
  canvas: object,
  width = 100,
  height = 100,
): { mainCanvas: HTMLCanvasElement; previewCanvas: HTMLCanvasElement } {
  const mainCanvas = document.createElement('canvas');
  mainCanvas.width = width;
  mainCanvas.height = height;
  Object.defineProperty(mainCanvas, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({ left: 0, top: 0, width, height }),
  });
  Object.defineProperty(mainCanvas, 'setPointerCapture', {
    configurable: true,
    value: vi.fn(),
  });
  Object.defineProperty(mainCanvas, 'releasePointerCapture', {
    configurable: true,
    value: vi.fn(),
  });
  Object.defineProperty(mainCanvas, 'style', {
    configurable: true,
    value: { cursor: '' },
  });
  Object.defineProperty(canvas, 'mainCanvas', {
    configurable: true,
    value: mainCanvas,
  });

  const previewCanvas = document.createElement('canvas');
  previewCanvas.width = width;
  previewCanvas.height = height;
  Object.defineProperty(canvas, 'previewCanvas', {
    configurable: true,
    value: previewCanvas,
  });

  return { mainCanvas, previewCanvas };
}

export function makeAppCanvasStub(overrides: Record<string, unknown> = {}) {
  return {
    undo: vi.fn(),
    redo: vi.fn(),
    copySelection: vi.fn(),
    cutSelection: vi.fn(),
    paste: vi.fn(),
    pasteSelection: vi.fn(),
    pasteExternalImage: vi.fn(),
    deleteSelection: vi.fn(),
    finishWork: vi.fn(),
    cancelCrop: vi.fn(),
    dismissResizeDialog: vi.fn(),
    commitCrop: vi.fn(),
    cancelExternalFloat: vi.fn(),
    cancelTransform: vi.fn(),
    commitTransform: vi.fn(),
    enterTransformMode: vi.fn(),
    zoomToFit: vi.fn(),
    zoomIn: vi.fn(),
    zoomOut: vi.fn(),
    setHistory: vi.fn(),
    centerDocument: vi.fn(),
    restoreViewport: vi.fn(),
    resetView: vi.fn(),
    frameDocument: vi.fn(),
    showWholeDocument: vi.fn(),
    composite: vi.fn(),
    whenShown: vi.fn(async () => {}),
    pushLayerOperation: vi.fn(),
    openStep: null,
    holdStep: vi.fn(),
    recordOpenStep: vi.fn(),
    isTransformActive: vi.fn(() => false),
    hasPendingText: vi.fn(() => false),
    hasUnplacedText: vi.fn(() => false),
    discardText: vi.fn(),
    escapeText: vi.fn(),
    hasInteractionInProgress: vi.fn(() => false),
    commitPendingText: vi.fn(),
    getTransformValues: vi.fn(() => null),
    setTransformValue: vi.fn(),
    getFloatKey: vi.fn(() => null),
    previewFloatCommit: vi.fn(() => null),
    previewFloatMasks: vi.fn(() => new Map()),
    getHistoryAsCommitted: vi.fn(() => ({ history: [], index: -1, selection: null })),
    getViewport: vi.fn(() => uprightView(1, 0, 0)),
    getViewportSize: vi.fn(() => ({ width: 800, height: 600 })),
    getHistory: vi.fn(() => []),
    getHistoryIndex: vi.fn(() => -1),
    getHistoryTrimmedCount: vi.fn(() => 0),
    selection: null as Mask | null,
    setSelection: vi.fn(),
    getLayerRevision: vi.fn(() => 0),
    cancelGesture: vi.fn(),
    isGestureActive: vi.fn(() => false),
    isTextEditing: vi.fn(() => false),
    focusText: vi.fn(),
    flushViewportChange: vi.fn(),
    selectAll: vi.fn(),
    deselect: vi.fn(),
    reselect: vi.fn(),
    invertSelection: vi.fn(),
    fillSelection: vi.fn(),
    canNudge: false,
    nudgeSelection: vi.fn(),
    escapeSelection: vi.fn(() => false),
    getSelectedImage: vi.fn(() => null),
    duplicateInPlace: vi.fn(),
    clearCanvas: vi.fn(),
    saveCanvas: vi.fn(),
    finishStroke: vi.fn(),
    renderFlattened: vi.fn(() => makeCanvas(4, 4)),
    mainCanvas: null,
    hasClipboardData: false,
    hasCropRect: false,
    hasExternalFloat: false,
    ...overrides,
  };
}

export function makeTransformManagerStub(overrides: Record<string, unknown> = {}) {
  return {
    x: 0,
    y: 0,
    width: 1,
    height: 1,
    rotation: 0,
    skewX: 0,
    skewY: 0,
    flipH: false,
    flipV: false,
    updateViewport: vi.fn(),
    renderTransformed: vi.fn(),
    dispose: vi.fn(),
    cancel: vi.fn(() => new ImageData(1, 1)),
    commit: vi.fn(),
    showHandles: true,
    hasChanged: vi.fn(() => true),
    wholePixelMove: vi.fn(() => ({ x: 1, y: 0 })),
    grab: vi.fn(),
    nudge: vi.fn(),
    getSourceRect: vi.fn(() => ({ x: 0, y: 0, w: 1, h: 1 })),
    getBounds: vi.fn(() => ({ x: 0, y: 0, w: 1, h: 1 })),
    getStateKey: vi.fn(() => ''),
    getPreviewScale: vi.fn(() => 1),
    onPointerDown: vi.fn(() => true),
    onPointerMove: vi.fn(() => false),
    onPointerUp: vi.fn(() => null),
    cancelInteraction: vi.fn(() => false),
    getCursor: vi.fn(() => 'move'),
    ...overrides,
  };
}

/** jsdom has no modal dialogs: enough of one for the tests (close fires later, as in browsers). */
export function polyfillModalDialogs() {
  const proto = HTMLDialogElement.prototype as any;
  if (!Object.getOwnPropertyDescriptor(proto, 'open')) {
    Object.defineProperty(proto, 'open', { get() { return this.hasAttribute('open'); }, configurable: true });
  }
  if (!proto.showModal) {
    proto.showModal = function () { this.setAttribute('open', ''); };
    proto.close = function () {
      if (!this.open) return;
      this.removeAttribute('open');
      setTimeout(() => this.dispatchEvent(new Event('close')), 0);
    };
  }
}

const NativeCompression = globalThis.CompressionStream;
const NativeDecompression = globalThis.DecompressionStream;

/** jsdom's Blob has no `stream()`, which stored pixels and masks need; give it one, and restore the real streams. */
export function installStreams() {
  vi.stubGlobal('CompressionStream', NativeCompression);
  vi.stubGlobal('DecompressionStream', NativeDecompression);
  if (typeof Blob.prototype.stream !== 'function') {
    Blob.prototype.stream = function (this: Blob) {
      const blob = this;
      return new ReadableStream({
        async start(controller) {
          controller.enqueue(new Uint8Array(await readBlob(blob)));
          controller.close();
        },
      });
    };
  }
}

export function readBlob(blob: Blob): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}
