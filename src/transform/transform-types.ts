import type { Point, ToolType } from '../types.js';

/** Which handle the user is dragging */
export type HandleType = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

/** What a drag can take hold of: a handle, the rotation handle, or the content itself. */
export type GrabKind = HandleType | 'rotate' | 'inside';

/** What a press at some point means, with the commit and cancel buttons and the space around. */
export type HitKind = GrabKind | 'commit' | 'cancel' | 'outside';

/** Tools that leave an active float as it is when chosen. */
export function keepsFloat(tool: ToolType): boolean {
  return tool === 'select' || tool === 'hand' || tool === 'move';
}

/** Modifier keys held; `ctrl` is Cmd on a Mac too. */
export interface TransformModifiers { shift: boolean; ctrl: boolean; alt: boolean }

/** Current interaction mode within the transform */
export type TransformInteraction =
  | { type: 'idle' }
  /** Pressed where every drag moves (`showHandles` off), and not yet dragged. */
  | { type: 'move-pending'; startPoint: Point; slop: number }
  | { type: 'moving'; startPoint: Point; startX: number; startY: number }
  /** Measured against the state when grabbed, so the opposite edge stays put. */
  | { type: 'resizing'; handle: HandleType; origin: { point: Point; state: TransformState } }
  | { type: 'rotating'; startAngle: number; startRotation: number }
  | { type: 'skewing'; edge: 'n' | 'e' | 's' | 'w'; startPoint: Point; startSkewX: number; startSkewY: number }
  | { type: 'perspective'; corner: 'nw' | 'ne' | 'se' | 'sw'; startPoint: Point; startOffset: Point }
  | { type: 'outside-pending'; startPoint: Point; slop: number }
  /**
   * Pressed on the commit or cancel button, which acts only if released on it
   * too (where it was when pressed: a typed value applied on blur may move it).
   */
  | { type: 'button'; button: 'commit' | 'cancel'; center: Point; radius: number };

/** Bounding rect in document space */
export interface TransformRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Individual transform parameters — composed into a DOMMatrix on every change */
export interface TransformState {
  /** Position of top-left corner in document pixels */
  x: number;
  y: number;
  /** Size in document pixels */
  width: number;
  height: number;
  /** Rotation in radians (clockwise) */
  rotation: number;
  /** Skew angles in degrees */
  skewX: number;
  skewY: number;
  /** Scale factors (negative = flipped) */
  scaleX: number;
  scaleY: number;
}

/**
 * Per-corner offsets for perspective warp, in the float's own (untransformed)
 * space, so the warp turns, flips and scales with the rest of the transform.
 */
export interface PerspectiveCorners {
  nw: Point;
  ne: Point;
  se: Point;
  sw: Point;
}

/** Handle visual configuration (adapts for touch) */
export interface HandleConfig {
  /** Visual size of handle in viewport pixels */
  size: number;
  /** Hit area radius in viewport pixels */
  hitRadius: number;
  /** Whether to draw as circle (touch) or square (desktop) */
  shape: 'square' | 'circle';
  /** Rotation handle stem length in viewport pixels */
  rotationStemLength: number;
  /**
   * How far (viewport pixels) a press may move and still be a click (one
   * outside a float commits it) rather than a drag (which rotates it).
   */
  outsideDragThreshold: number;
}

export const HANDLE_CONFIG_DESKTOP: HandleConfig = {
  size: 8,
  hitRadius: 6,
  shape: 'square',
  rotationStemLength: 30,
  outsideDragThreshold: 3,
};

export const HANDLE_CONFIG_TOUCH: HandleConfig = {
  size: 20,
  hitRadius: 20,
  shape: 'circle',
  rotationStemLength: 50,
  outsideDragThreshold: 10,
};

/**
 * How far (CSS pixels on screen) a press may move and still be a click, for
 * everything that tells a click from a drag. A pen drifts as a finger does.
 */
export function clickSlop(pointerType: string): number {
  return (pointerType === 'mouse' ? HANDLE_CONFIG_DESKTOP : HANDLE_CONFIG_TOUCH).outsideDragThreshold;
}

/** Minimum size in document pixels (before zoom) during resize */
export const MIN_TRANSFORM_SIZE = 4;
