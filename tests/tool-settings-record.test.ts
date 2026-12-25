import { describe, expect, it } from 'vitest';
import { getPresetById } from '../src/engine/brush-presets.ts';
import type { ToolSettings } from '../src/storage/types.ts';
import { TOOLS } from '../src/types.ts';
import { freshTools, toolSettingsRecord, toolsFromRecord, type ToolState } from '../src/utils/tool-settings-record.ts';

const read = (given: unknown) => toolsFromRecord(given, 300, 200);

describe('the tools of a project', () => {
  it('come back from their record as they were', () => {
    const tools: ToolState = {
      activeTool: 'crop', strokeColor: '#1a2B3c', fillColor: '#ffffff', useFill: true, brush: getPresetById('chisel')!.descriptor, activePreset: 'chisel', isPresetModified: true,
      stampSize: 77, fillTolerance: 5, selectOptions: { ...freshTools().selectOptions, tolerance: 9 }, cropAspectRatio: '16:9', fontFamily: 'serif', fontSize: 80,
      fontBold: true, fontItalic: true, eyedropperSampleAll: false, stabilizer: 4,
      symmetry: { mode: 'kaleidoscope', slices: 9, mirrorSlices: false, centre: { x: 4, y: 5 }, angle: -30, guides: false }, childMode: true,
    };
    const record = JSON.parse(JSON.stringify(toolSettingsRecord(tools)));
    expect(read(record)).toEqual(tools);
    for (const activeTool of TOOLS) expect(read({ ...record, activeTool }).activeTool).toBe(activeTool);
  });

  it('share nothing with their record', () => {
    const tools = freshTools(), record = toolSettingsRecord(tools);
    (record.symmetry as { angle: number }).angle = 5;
    (record as ToolSettings & { dynamics: { minSize: number } }).dynamics.minSize = 0.77;
    expect(tools).toEqual(freshTools());
  });

  it.each<[string, unknown]>([
    ['nothing', undefined], ['null', null], ['text', 'x'], ['a list', []], ['nothing in it', {}],
    ['what no control could set', {
      activeTool: 'marker', strokeColor: 'url(https://example.com/x)', fillColor: '#fff', useFill: 'yes', brushSize: 'x', activePreset: 'x'.repeat(129), isPresetModified: 1, stampSize: 'big',
      fillTolerance: NaN, selectOptions: 5, cropAspectRatio: '7:3', fontFamily: 'x; } body {', fontSize: '80', fontBold: 0, fontItalic: null, eyedropperSampleAll: 2, stabilizer: {}, symmetry: { mode: 'x' }, childMode: 'x',
    }],
  ])('are those of a new document where a record holds %s', (_what, given) => {
    expect(read(given)).toEqual(freshTools());
  });

  it('are kept within what their controls allow', () => {
    const { fontSize, stampSize, brush, symmetry } = read({ fontSize: 1e9, stampSize: -5, brushSize: 1e9, symmetry: { mode: 'four', centre: { x: 1e9, y: -1 }, slices: 1000 } });
    expect(fontSize).toBe(200);
    expect(stampSize).toBeGreaterThan(0);
    expect(brush.size).toBeLessThan(1000);
    expect(symmetry.centre).toEqual({ x: 300, y: 0 });
  });
});
