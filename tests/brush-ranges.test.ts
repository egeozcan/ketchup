import { afterEach, describe, expect, it, vi } from 'vitest';
import { ContextProvider } from '@lit/context';
import { ToolSettings } from '../src/components/tool-settings.ts';
import { drawingContext, type DrawingContextValue } from '../src/contexts/drawing-context.ts';
import { getDefaultTipDescriptor } from '../src/engine/brush-capabilities.ts';
import { toBrushPreset } from '../src/engine/brush-library.ts';
import { BRUSH_PRESETS, copyDescriptor, getDefaultDescriptor, normalizeBrushDescriptor } from '../src/engine/brush-presets.ts';
import { TIP_SHAPES, type BrushDescriptor, type TipDescriptor, type TipShape } from '../src/engine/types.ts';
import type { UserBrushPreset } from '../src/storage/types.ts';
import { makeState } from './helpers.ts';

/** Every number of a brush and where it has to lie; `tip.spread` goes by the shape. */
const NUMBERS: Record<string, [min: number, max: number]> = {
  size: [1, 150], opacity: [0, 1], flow: [0, 1], hardness: [0, 1], spacing: [0.05, 1], airbrushRate: [5, 60],
  'tip.aspect': [1, 10], 'tip.angle': [-360, 360], 'tip.bristles': [1, 20], 'tip.spread': [0, 200],
  'ink.depletion': [0, 1], 'ink.depletionLength': [1, 5000], 'ink.buildup': [0, 1], 'ink.wetness': [0, 1],
  'dynamics.sizeVelocity': [-1, 1], 'dynamics.flowVelocity': [-1, 1], 'dynamics.minSize': [0, 1], 'dynamics.tilt': [0, 1],
  'jitter.size': [0, 1], 'jitter.angle': [0, 1], 'jitter.roundness': [0, 1], 'jitter.flow': [0, 1],
  'scatter.amount': [0, 5], 'scatter.count': [1, 16], 'scatter.countJitter': [0, 1],
  'color.hue': [0, 1], 'color.saturation': [0, 1], 'color.brightness': [0, 1], 'color.purity': [-1, 1], 'color.fgBg': [0, 1],
  'fade.sizeLength': [0, 5000], 'fade.taperStart': [0, 5000],
  'texture.scale': [0.1, 4], 'texture.depth': [0, 1],
};
const SWITCHES = [
  'pressureSize', 'pressureOpacity', 'airbrush', 'scatter.bothAxes', 'color.fgBgPressure', 'color.perTip',
  'texture.invert', 'texture.depthPressure', 'texture.perTip',
];
const NAMES: Record<string, string[]> = {
  pressureCurve: ['linear', 'light', 'heavy'],
  'tip.shape': [...TIP_SHAPES],
  'tip.orientation': ['fixed', 'direction', 'tilt', 'twist'],
  'fade.sizeUnit': ['distance', 'dabs'],
  'texture.mode': ['multiply', 'subtract', 'height'],
  'texture.pattern': ['none', 'charcoal'],
  blendMode: ['normal', 'multiply'],
};

const leaves = (value: object, path = ''): string[] => Object.entries(value).flatMap(([key, of]) =>
  of && typeof of === 'object' ? leaves(of, `${path}${key}.`) : [path + key]);
const at = (value: object, path: string): unknown => path.split('.').reduce<any>((of, key) => of?.[key], value);
/** The brush with one field replaced. */
const withField = (brush: BrushDescriptor, path: string, value: unknown): BrushDescriptor => {
  const copy = structuredClone(brush) as any, [first, second] = path.split('.');
  if (second) copy[first][second] = value;
  else copy[first] = value;
  return copy;
};
const fan = (): BrushDescriptor => ({ ...getDefaultDescriptor(), tip: getDefaultTipDescriptor('fan') });

/** The two ways stored brushes come in. */
const READ: [string, (stored: BrushDescriptor) => BrushDescriptor][] = [
  ['a project\u2019s brush', normalizeBrushDescriptor],
  ['a preset', descriptor => toBrushPreset({ id: 'p', name: 'P', descriptor, createdAt: 0 } as UserBrushPreset).descriptor],
];

describe('what a stored brush may say', () => {
  it('covers every field there is', () => {
    expect(new Set([...Object.keys(NUMBERS), ...SWITCHES, ...Object.keys(NAMES)])).toEqual(new Set(leaves(fan())));
  });

  it.each(READ)('%s: every number is a number within its range', (_, read) => {
    for (const [path, [min, max]] of Object.entries(NUMBERS)) {
      const fallback = at(fan(), path) ?? at(getDefaultDescriptor(), path);
      for (const value of [3e8, 1e300, max + 0.01, max, min, min - 0.01, -5, -3e8]) {
        const got = at(read(withField(fan(), path, value)), path) as number;
        const clamped = Math.max(min, Math.min(max, value));
        expect(got, `${path} of ${value}`).toBe(/bristles|count$/.test(path) ? Math.round(clamped) : clamped);
      }
      for (const value of [NaN, Infinity, -Infinity, '7', 'x', true, null, {}, [3]]) {
        const got = at(read(withField(fan(), path, value)), path) as number | undefined;
        expect(got ?? fallback, `${path} of ${String(value)}`).toBe(fallback);
      }
    }
  });

  it.each(READ)('%s: switches are switches, and names are of what there is', (_, read) => {
    for (const path of SWITCHES) {
      for (const value of [true, false]) expect(at(read(withField(fan(), path, value)), path)).toBe(value);
      for (const value of ['yes', 1, 0, null, {}]) expect(at(read(withField(fan(), path, value)), path), path).toBe(at(getDefaultDescriptor(), path));
    }
    for (const [path, names] of Object.entries(NAMES)) {
      for (const value of [1, null, {}, ['fixed'], '__proto__', 'constructor', 'toString']) {
        // (A pattern that isn't there paints without grain: any name goes.)
        if (path === 'texture.pattern' && typeof value === 'string') continue;
        expect(names, `${path} of ${String(value)}`).toContain(at(read(withField(fan(), path, value)), path));
      }
    }
  });

  it('counts bristles whole, and spreads other tips by less than a fan', () => {
    const tip = (stored: Partial<TipDescriptor>) => normalizeBrushDescriptor({ tip: stored as TipDescriptor }).tip;
    expect(tip({ shape: 'splatter', bristles: 300_000_000, spread: 3e8 })).toMatchObject({ bristles: 20, spread: 2 });
    expect(tip({ shape: 'splatter', bristles: 7.6, spread: 'x' as never })).toMatchObject({ bristles: 8, spread: 0.8 });
    expect(tip({ shape: 'fan', bristles: 'x' as never, spread: 170 })).toMatchObject({ bristles: 8, spread: 170 });
  });

  it('makes a brush of whatever there is', () => {
    for (const stored of [undefined, null, 'x', 7, [], {}, { tip: null, ink: null, texture: 4, fade: 'x' }]) {
      expect(normalizeBrushDescriptor(stored as never)).toEqual(getDefaultDescriptor());
    }
  });
});

describe('the brushes there are', () => {
  afterEach(() => document.body.replaceChildren());

  it('leaves every preset, and every tip as it is chosen, unchanged', () => {
    const brushes = [...BRUSH_PRESETS.map(p => p.descriptor), ...TIP_SHAPES.map(shape => ({
      ...getDefaultDescriptor(), tip: { ...getDefaultTipDescriptor(shape), ...(shape === 'image' ? { imageId: 'an-id' } : {}) },
    }))];
    for (const brush of brushes) expect(normalizeBrushDescriptor(brush)).toEqual(copyDescriptor(brush));
  });

  it.each(TIP_SHAPES.map(shape => [shape]))('leaves both ends of every control unchanged, with the %s tip', async (shape: TipShape) => {
    // Everything that shows only with something else on.
    let brush: BrushDescriptor = {
      ...getDefaultDescriptor(), flow: 0.5, airbrush: true, pressureSize: true, pressureOpacity: true,
      tip: { ...getDefaultTipDescriptor(shape), ...(shape === 'image' ? { imageId: 'an-id' } : {}) },
      ink: { depletion: 0.5, depletionLength: 500, buildup: 0, wetness: 0 },
      scatter: { amount: 1, bothAxes: true, count: 3, countJitter: 0.5 },
      texture: { pattern: 'charcoal', scale: 1, depth: 0.5, mode: 'multiply', invert: false, depthPressure: true, perTip: true },
    };
    const start = brush, set = (change: Partial<BrushDescriptor>) => { brush = { ...brush, ...change }; };
    const part = (key: 'tip' | 'ink' | 'dynamics' | 'jitter' | 'scatter' | 'color' | 'fade' | 'texture') =>
      (change: object) => set({ [key]: { ...brush[key], ...change } });
    const host = document.createElement('div');
    new ContextProvider(host, {
      context: drawingContext,
      initialValue: {
        state: makeState({ activeTool: 'pencil', brush }), isMobile: false, gestures: { turn: true, snap: true }, projectList: [], saving: false,
        setStabilizer: () => {}, setBrush: set, setBrushSize: (size: number) => set({ size }),
        setBrushTip: part('tip'), setBrushInk: part('ink'), setBrushDynamics: part('dynamics'), setBrushJitter: part('jitter'),
        setBrushScatter: part('scatter'), setBrushColorDynamics: part('color'), setBrushFade: part('fade'), setBrushTexture: part('texture'),
      } as unknown as DrawingContextValue,
    });
    const settings = new ToolSettings();
    host.append(settings);
    document.body.append(host);
    await settings.updateComplete;
    const root = settings.shadowRoot!;
    root.querySelector<HTMLButtonElement>('button[aria-label="Brush settings"]')!.click();
    await settings.updateComplete;

    let tried = 0;
    const stays = () => {
      expect(normalizeBrushDescriptor(brush)).toEqual(brush);
      if (brush !== start) tried++;
      brush = start;
    };
    for (const tab of [...root.querySelectorAll<HTMLButtonElement>('.brush-panel [role="tab"]')]) {
      tab.click();
      await settings.updateComplete;
      const controls = [...root.querySelectorAll<HTMLInputElement>('.brush-panel input[type="range"], input[aria-label="Brush size"], input[aria-label="Brush opacity"]')];
      for (const control of controls) {
        for (const end of [control.min, control.max]) {
          control.value = end;
          control.dispatchEvent(new Event('input', { bubbles: true }));
          stays();
        }
      }
      for (const select of root.querySelectorAll<HTMLSelectElement>('.brush-panel select')) {
        for (const { value } of [...select.options]) {
          select.value = value;
          select.dispatchEvent(new Event('change', { bubbles: true }));
          stays();
        }
      }
    }
    expect(tried).toBeGreaterThan(50);
  });
});
