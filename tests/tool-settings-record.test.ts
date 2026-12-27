import { describe, expect, it } from 'vitest';
import { getPresetById } from '../src/engine/brush-presets.ts';
import { firstPlacement } from '../src/engine/guides.ts';
import type { ToolSettings } from '../src/storage/types.ts';
import { TOOLS } from '../src/types.ts';
import { freshTools, toolSettingsRecord, toolSize, toolsFromRecord, type ToolState } from '../src/utils/tool-settings-record.ts';

const read = (given: unknown) => toolsFromRecord(given, 300, 200);

describe('the tools of a project', () => {
  it('come back from their record as they were', () => {
    const tools: ToolState = {
      activeTool: 'crop', strokeColor: '#1a2B3c', fillColor: '#ffffff', useFill: true, brush: getPresetById('chisel')!.descriptor, activePreset: 'chisel', isPresetModified: true,
      stampSize: 77, smudge: { size: 333, strength: 7, softness: 91, brushTip: true, finger: true, allLayers: true }, liquify: { way: 'twirl-left', size: 999, strength: 3 },
      gradient: { kind: 'angle', stops: [{ at: 0.1, colour: '#1a2b3c', alpha: 0.35 }, { at: 0.1, colour: 'fill', alpha: 1 }, { at: 0.9, colour: 'stroke', alpha: 0 }], reverse: true, opacity: 0.07 }, fillTolerance: 5, selectOptions: { ...freshTools().selectOptions, tolerance: 9 }, cropAspectRatio: '16:9', fontFamily: 'serif', fontSize: 80,
      fontBold: true, fontItalic: true, eyedropperSampleAll: false, stabilizer: 4,
      symmetry: { mode: 'kaleidoscope', slices: 9, mirrorSlices: false, centre: { x: 4, y: 5 }, angle: -30, guides: false },
      guides: { on: false, kind: 'grid', lines: false, follow: false, placed: { grid: { points: [{ x: 1.5, y: -20 }], angle: -30, spacing: 37.5 }, three: firstPlacement('three', 300, 200) } },
      childMode: true,
    };
    const record = JSON.parse(JSON.stringify(toolSettingsRecord(tools)));
    expect(read(record)).toEqual(tools);
    for (const activeTool of TOOLS) expect(read({ ...record, activeTool }).activeTool).toBe(activeTool);
  });

  it('share nothing with their record', () => {
    const tools = freshTools(), record = toolSettingsRecord(tools);
    (record.symmetry as { angle: number }).angle = 5;
    (record.smudge as { size: number }).size = 5;
    (record.liquify as { size: number }).size = 5;
    (record.gradient as { stops: { at: number }[] }).stops[1].at = 0.5;
    (record.guides as { placed: Record<string, unknown> }).placed.grid = 5;
    (record as ToolSettings & { dynamics: { minSize: number } }).dynamics.minSize = 0.77;
    expect(tools).toEqual(freshTools());
  });

  it.each<[string, unknown]>([
    ['nothing', undefined], ['null', null], ['text', 'x'], ['a list', []], ['nothing in it', {}],
    ['what no control could set', {
      activeTool: 'marker', strokeColor: 'url(https://example.com/x)', fillColor: '#fff', useFill: 'yes', brushSize: 'x', activePreset: 'x'.repeat(129), isPresetModified: 1, stampSize: 'big',
      smudge: { size: NaN, strength: '7', softness: null, brushTip: 1, finger: 'yes', allLayers: {} }, liquify: { way: 'melt', size: '300', strength: NaN },
      gradient: { kind: 'conic', stops: [{ at: 0, colour: '#000000', alpha: 1 }, { at: 'x', colour: 'url(x)', alpha: 1 }], reverse: 'yes', opacity: '1' },
      fillTolerance: NaN, selectOptions: 5, cropAspectRatio: '7:3', fontFamily: 'x; } body {', fontSize: '80', fontBold: 0, fontItalic: null, eyedropperSampleAll: 2, stabilizer: {}, symmetry: { mode: 'x' },
      guides: { on: 1, kind: 'five', lines: 0, follow: null, placed: { grid: { points: [], angle: 0, spacing: 20 }, one: 'x' } }, childMode: 'x',
    }],
  ])('are those of a new document where a record holds %s', (_what, given) => {
    expect(read(given)).toEqual(freshTools());
  });

  it('are kept within what their controls allow', () => {
    const { fontSize, stampSize, brush, symmetry, smudge, liquify, gradient } = read({
      gradient: { kind: 'radial', stops: [{ at: 7, colour: '#ABCDEF', alpha: -1 }, { at: -1, colour: 'fill', alpha: 9 }], reverse: false, opacity: 0 }, smudge: { size: 1e9, strength: 0, softness: -3.4 }, liquify: { way: 'bloat', size: 3, strength: 101 }, fontSize: 1e9, stampSize: -5, brushSize: 1e9, symmetry: { mode: 'four', centre: { x: 1e9, y: -1 }, slices: 1000 } });
    expect(fontSize).toBe(200);
    expect(stampSize).toBeGreaterThan(0);
    expect(smudge).toEqual({ size: 500, strength: 1, softness: 0, brushTip: false, finger: false, allLayers: false });
    expect(liquify).toEqual({ way: 'bloat', size: 20, strength: 100 });
    expect(gradient).toEqual({ kind: 'radial', stops: [{ at: 0, colour: 'fill', alpha: 1 }, { at: 1, colour: '#abcdef', alpha: 0 }], reverse: false, opacity: 0.01 });
    expect(brush.size).toBeLessThan(1000);
    expect(symmetry.centre).toEqual({ x: 300, y: 0 });
  });

  it('say whose size is meant', () => {
    const tools = { ...freshTools(), stampSize: 77 };
    expect((['pencil', 'eraser', 'heart', 'smudge', 'liquify', 'stamp'] as const).map(activeTool => toolSize({ ...tools, activeTool }))).toEqual([4, 4, 4, 40, 200, 77]);
  });

  it('have guides where the page has them, which they are given if they are on and their place is damaged', () => {
    const { guides } = read({ guides: { on: true, kind: 'two', placed: { two: { points: [{ x: 'a', y: 0 }, { x: 1, y: 1 }], angle: 0, spacing: 0 }, grid: { points: [{ x: 3, y: 4 }], angle: 0, spacing: 1e9 } } } });
    expect(guides).toEqual({ on: true, kind: 'two', lines: true, follow: true, placed: { two: firstPlacement('two', 300, 200), grid: { points: [{ x: 3, y: 4 }], angle: 0, spacing: 1024 } } });
  });
});
