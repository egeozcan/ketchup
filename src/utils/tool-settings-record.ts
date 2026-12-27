// What a project holds of the tools: as a new one has them, as a record of
// them, and as they are read back, from storage or a file.

import { copyDescriptor, getDefaultDescriptor, normalizeBrushDescriptor } from '../engine/brush-presets.js';
import { NO_GUIDES, normalizeGuides } from '../engine/guides.js';
import { normalizeStabilizer } from '../engine/stabilizer.js';
import { NO_SYMMETRY, normalizeSymmetry } from '../engine/symmetry.js';
import type { BrushDescriptor } from '../engine/types.js';
import type { ToolSettings } from '../storage/types.js';
import { CROP_RATIOS } from '../tools/crop.js';
import { DEFAULT_FILL_TOLERANCE, normalizeFillTolerance } from '../tools/fill.js';
import { DEFAULT_LIQUIFY, normalizeLiquify } from '../tools/liquify-settings.js';
import { DEFAULT_SELECT_OPTIONS, normalizeSelectOptions } from '../tools/selection-options.js';
import { isShapeTool } from '../tools/shapes.js';
import { DEFAULT_SMUDGE, normalizeSmudge } from '../tools/smudge-settings.js';
import { DEFAULT_STAMP_SIZE, normalizeStampSize } from '../tools/stamp-size.js';
import { FONT_FAMILIES, MAX_FONT_SIZE, MIN_FONT_SIZE } from '../tools/text.js';
import { TOOLS, type DrawingState, type ToolType } from '../types.js';
import { DEFAULT_GRADIENT, normalizeGradient } from './gradients.js';

/** The part of the drawing's state that is about its tools and is stored. */
export type ToolState = Pick<DrawingState,
  | 'activeTool' | 'strokeColor' | 'fillColor' | 'useFill' | 'brush' | 'activePreset' | 'isPresetModified' | 'stampSize' | 'smudge' | 'liquify' | 'gradient'
  | 'fillTolerance' | 'selectOptions' | 'cropAspectRatio' | 'fontFamily' | 'fontSize' | 'fontBold' | 'fontItalic'
  | 'eyedropperSampleAll' | 'stabilizer' | 'symmetry' | 'guides' | 'childMode'>;

/** Whether there is a size to set with a tool: how wide it draws, or what it reaches. (That of text is the font's.) */
export function hasSize(tool: ToolType): boolean {
  return tool === 'pencil' || tool === 'eraser' || tool === 'smudge' || tool === 'liquify' || tool === 'stamp' || isShapeTool(tool);
}

/** Whose size the keys, the ring at the pointer and the bar mean: that of the tool in use. */
export function toolSize({ activeTool, brush, smudge, liquify, stampSize }: Pick<DrawingState, 'activeTool' | 'brush' | 'smudge' | 'liquify' | 'stampSize'>): number {
  return activeTool === 'smudge' ? smudge.size : activeTool === 'liquify' ? liquify.size : activeTool === 'stamp' ? stampSize : brush.size;
}

/** The tools of a new document. */
export function freshTools(): ToolState {
  return {
    activeTool: 'pencil',
    strokeColor: '#000000',
    fillColor: '#ff0000',
    useFill: false,
    brush: getDefaultDescriptor(),
    activePreset: 'round',
    isPresetModified: false,
    stampSize: DEFAULT_STAMP_SIZE,
    smudge: { ...DEFAULT_SMUDGE },
    liquify: { ...DEFAULT_LIQUIFY },
    gradient: DEFAULT_GRADIENT,
    fillTolerance: DEFAULT_FILL_TOLERANCE,
    selectOptions: { ...DEFAULT_SELECT_OPTIONS },
    cropAspectRatio: 'free',
    fontFamily: 'sans-serif',
    fontSize: 24,
    fontBold: false,
    fontItalic: false,
    eyedropperSampleAll: true,
    stabilizer: 0,
    symmetry: { ...NO_SYMMETRY },
    guides: NO_GUIDES,
    childMode: false,
  };
}

/** The record of them, which shares nothing with the state. */
export function toolSettingsRecord(tools: ToolState): ToolSettings & { brushSize: number } {
  const { size, ...brush } = copyDescriptor(tools.brush);
  return {
    activeTool: tools.activeTool,
    strokeColor: tools.strokeColor,
    fillColor: tools.fillColor,
    useFill: tools.useFill,
    brushSize: size,
    stampSize: tools.stampSize,
    smudge: { ...tools.smudge },
    liquify: { ...tools.liquify },
    gradient: structuredClone(tools.gradient),
    fillTolerance: tools.fillTolerance,
    selectOptions: { ...tools.selectOptions },
    ...brush,
    activePreset: tools.activePreset,
    isPresetModified: tools.isPresetModified,
    cropAspectRatio: tools.cropAspectRatio,
    fontFamily: tools.fontFamily,
    fontSize: tools.fontSize,
    fontBold: tools.fontBold,
    fontItalic: tools.fontItalic,
    eyedropperSampleAll: tools.eyedropperSampleAll,
    stabilizer: tools.stabilizer,
    symmetry: { ...tools.symmetry },
    guides: structuredClone(tools.guides),
    childMode: tools.childMode,
  };
}

/** The brush of a record, which holds its fields among the others. */
export const brushOfRecord = (stored: ToolSettings): BrushDescriptor => (
  normalizeBrushDescriptor({ ...stored, size: stored.brushSize } as Partial<BrushDescriptor>));

/** Longest id of a preset that a record may name. */
const MAX_PRESET_ID_LENGTH = 128;

const isColor = (value: unknown): value is string => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);

/**
 * The tools that a record is of, for a document of this size. Each is one that
 * its control could have set, whatever the record says: it may come from a
 * file, or from a build that had other tools ('marker' was one).
 */
export function toolsFromRecord(given: unknown, width: number, height: number): ToolState {
  const s = (given && typeof given === 'object' ? given : {}) as Partial<Record<keyof ToolSettings, unknown>>;
  const fresh = freshTools();
  const one = <T,>(value: unknown, of: readonly T[], otherwise: T): T => (of.includes(value as T) ? value as T : otherwise);
  const isOn = (value: unknown, otherwise: boolean) => (typeof value === 'boolean' ? value : otherwise);
  return {
    activeTool: one(s.activeTool, TOOLS, fresh.activeTool),
    strokeColor: isColor(s.strokeColor) ? s.strokeColor : fresh.strokeColor,
    fillColor: isColor(s.fillColor) ? s.fillColor : fresh.fillColor,
    useFill: isOn(s.useFill, fresh.useFill),
    brush: brushOfRecord(s as ToolSettings),
    activePreset: typeof s.activePreset === 'string' && s.activePreset.length <= MAX_PRESET_ID_LENGTH ? s.activePreset : fresh.activePreset,
    isPresetModified: isOn(s.isPresetModified, fresh.isPresetModified),
    stampSize: normalizeStampSize(s.stampSize),
    smudge: normalizeSmudge(s.smudge),
    liquify: normalizeLiquify(s.liquify),
    gradient: normalizeGradient(s.gradient),
    fillTolerance: normalizeFillTolerance(s.fillTolerance),
    selectOptions: normalizeSelectOptions(s.selectOptions),
    cropAspectRatio: one(s.cropAspectRatio, CROP_RATIOS, fresh.cropAspectRatio),
    fontFamily: one(s.fontFamily, Object.keys(FONT_FAMILIES), fresh.fontFamily),
    fontSize: typeof s.fontSize === 'number' && Number.isFinite(s.fontSize) ? Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, s.fontSize)) : fresh.fontSize,
    fontBold: isOn(s.fontBold, fresh.fontBold),
    fontItalic: isOn(s.fontItalic, fresh.fontItalic),
    eyedropperSampleAll: isOn(s.eyedropperSampleAll, fresh.eyedropperSampleAll),
    stabilizer: normalizeStabilizer(s.stabilizer),
    symmetry: normalizeSymmetry(s.symmetry, width, height),
    guides: normalizeGuides(s.guides, width, height),
    childMode: isOn(s.childMode, fresh.childMode),
  };
}
