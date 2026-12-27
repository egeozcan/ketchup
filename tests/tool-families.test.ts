import { ContextProvider } from '@lit/context';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppToolbar } from '../src/components/app-toolbar.ts';
import { TOOL_GROUPS, familyOf, familyTitle, toolForShortcut, toolLabels, toolShortcuts } from '../src/components/tool-icons.ts';
import { ToolSettings } from '../src/components/tool-settings.ts';
import { drawingContext, type DrawingContextValue } from '../src/contexts/drawing-context.ts';
import { DEFAULT_SMUDGE, type SmudgeSettings } from '../src/tools/smudge-settings.ts';
import { TOOLS, type DrawingState } from '../src/types.ts';
import { isShapeTool } from '../src/tools/shapes.ts';
import { newLayerMask } from '../src/engine/layer-mask.ts';
import { makeLayer, makeState } from './helpers.ts';

// Tools that share a button of the rail, and what the bar and the phone's
// sheet have for the Smudge tool.

afterEach(() => {
  document.body.replaceChildren();
  // (Those that a test put into the table.)
  for (const group of TOOL_GROUPS) for (const family of group) if (!family.some(isShapeTool)) family.length = 1;
});

async function show<T extends AppToolbar | ToolSettings>(element: T, state: Partial<DrawingState>, more: Partial<DrawingContextValue> = {}) {
  const host = document.createElement('div'), value = {
    state: makeState(state), isMobile: false, gestures: { turn: true, snap: true }, projectList: [], saving: false, timeLapse: null,
    setTool: vi.fn(), setSmudge: vi.fn(), setBrushSize: vi.fn(), setStampSize: vi.fn(), setStabilizer: vi.fn(), ...more,
  } as unknown as DrawingContextValue;
  const provider = new ContextProvider(host, { context: drawingContext, initialValue: value });
  host.append(element);
  document.body.append(host);
  await element.updateComplete;
  return {
    root: element.shadowRoot!, ctx: value, element,
    async set(change: Partial<DrawingState>) {
      value.state = { ...value.state, ...change };
      provider.setValue({ ...value });
      await element.updateComplete;
    },
  };
}

describe('the families of tools', () => {
  it('have every tool once, with a key of its own', () => {
    const all = TOOL_GROUPS.flat(2);
    expect([...all].sort()).toEqual([...TOOLS].sort());
    expect(new Set(Object.values(toolShortcuts)).size).toBe(TOOLS.length);
    for (const tool of TOOLS) {
      expect(familyOf(tool)).toContain(tool);
      const [key, shift] = toolShortcuts[tool].split('+').reverse();
      expect(toolForShortcut(key.toLowerCase(), shift === 'Shift')).toBe(tool);
      expect(toolForShortcut(key, shift === 'Shift')).toBe(tool);
      expect(toolForShortcut(key, shift !== 'Shift')).not.toBe(tool);
    }
    expect(toolForShortcut('z')).toBe('smudge');
    expect(familyTitle(['smudge'])).toBe('Smudge (Z)');
  });

  it('have one button in the rail each, which has the tool used last and names them all', async () => {
    const families = TOOL_GROUPS.flat(), withEraser = familyOf('eraser') as string[];
    // As two that are to come will share theirs.
    withEraser.push('smudge');
    TOOL_GROUPS[1].splice(TOOL_GROUPS[1].indexOf(familyOf('pencil') as never) + 2, 1);
    try {
      const { root, set, ctx } = await show(new AppToolbar(), { activeTool: 'pencil' });
      const buttons = () => [...root.querySelectorAll<HTMLButtonElement>('.tools button')], shared = () => root.querySelector<HTMLButtonElement>('.tools .family')!;
      expect(buttons()).toHaveLength(families.length - 1);
      expect(root.querySelectorAll('.tools .family')).toHaveLength(1);
      expect([shared().title, shared().getAttribute('aria-label'), shared().getAttribute('aria-pressed')]).toEqual(['Eraser (E), Smudge (Z)', 'Eraser, Smudge', 'false']);
      shared().click();
      expect(ctx.setTool).toHaveBeenLastCalledWith('eraser');
      const icon = shared().innerHTML;
      await set({ activeTool: 'smudge' });
      expect(shared().getAttribute('aria-pressed')).toBe('true');
      expect(shared().innerHTML).not.toBe(icon);
      await set({ activeTool: 'pencil' });
      shared().click();
      expect(ctx.setTool).toHaveBeenLastCalledWith('smudge');
    } finally {
      TOOL_GROUPS[1].push(['smudge']);
    }
  });

  it('are chosen between in the bar, by pointer and arrow keys', async () => {
    (familyOf('smudge') as string[]).push('stamp');
    const { root, ctx, set } = await show(new ToolSettings(), { activeTool: 'smudge' });
    const group = root.querySelector('[role=radiogroup]')!, radios = () => [...group.querySelectorAll<HTMLButtonElement>('[role=radio]')];
    expect(radios().map(b => [b.getAttribute('aria-label'), b.title, b.getAttribute('aria-checked'), b.tabIndex])).toEqual([
      ['Smudge', 'Smudge (Z)', 'true', 0], ['Stamp', `Stamp (${toolShortcuts.stamp})`, 'false', -1],
    ]);
    radios()[1].click();
    expect(ctx.setTool).toHaveBeenLastCalledWith('stamp');
    for (const key of ['ArrowRight', 'ArrowLeft']) {
      vi.mocked(ctx.setTool).mockClear();
      radios()[0].dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      expect(ctx.setTool).toHaveBeenCalledWith('stamp');
      expect(root.activeElement).toBe(radios()[1]);
    }
    // On the phone each has its button in the sheet.
    await set({ activeTool: 'pencil' });
    expect(root.querySelector('[role=radiogroup]')).toBeNull();
  });

  it('have nothing to choose between where there is one of them, or shapes, which have a picker', async () => {
    for (const activeTool of ['pencil', 'smudge', 'rectangle'] as const) {
      const { root } = await show(new ToolSettings(), { activeTool });
      expect(root.querySelector('[role=radiogroup]'), activeTool).toBeNull();
    }
    const { root } = await show(new AppToolbar(), { activeTool: 'pencil' });
    expect(root.querySelector('.tools .family')).toBeNull();
    const smudge = root.querySelector<HTMLButtonElement>('.tools button[aria-label="Smudge"]')!;
    expect(smudge.title).toBe('Smudge (Z)');
    expect(smudge.previousElementSibling!.getAttribute('aria-label')).toBe('Eraser');
  });
});

describe('what there is to set for the Smudge tool', () => {
  const smudge: SmudgeSettings = { ...DEFAULT_SMUDGE, size: 60, strength: 70, softness: 20 };
  const input = (root: ParentNode, label: string) => root.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  const boxes = (root: ParentNode) => new Map([...root.querySelectorAll<HTMLLabelElement>('.checkbox-label')].map(label => [label.textContent!.trim().replace(/\s+/g, ' '), label.querySelector('input')!]));

  it('is size and strength in the bar, and the rest in a panel', async () => {
    const { root, ctx, element } = await show(new ToolSettings(), { activeTool: 'smudge', smudge });
    const size = input(root, 'Smudge size'), strength = input(root, 'Smudge strength');
    expect([size.min, size.max, size.value]).toEqual(['2', '500', '60']);
    expect([strength.min, strength.max, strength.value]).toEqual(['1', '100', '70']);
    size.value = '300';
    size.dispatchEvent(new Event('input'));
    strength.value = '5';
    strength.dispatchEvent(new Event('input'));
    expect(vi.mocked(ctx.setSmudge).mock.calls).toEqual([[{ size: 300 }], [{ strength: 5 }]]);
    expect([ctx.setBrushSize, ctx.setStampSize].map(set => vi.mocked(set).mock.calls.length)).toEqual([0, 0]);
    expect(input(root, 'Smudge softness')).toBeNull();
    root.querySelector<HTMLButtonElement>('[data-panel=smudge] button')!.click();
    await element.updateComplete;
    const panel = root.querySelector<HTMLElement>('#smudge-panel')!;
    expect(panel.getAttribute('aria-label')).toBe('Smudge settings');
    const softness = input(panel, 'Smudge softness');
    expect([softness.min, softness.max, softness.value]).toEqual(['0', '100', '20']);
    softness.value = '90';
    softness.dispatchEvent(new Event('input'));
    expect(ctx.setSmudge).toHaveBeenLastCalledWith({ softness: 90 });
    expect([...boxes(panel).keys()]).toEqual(['Tip of the brush', 'Finger painting', 'All layers']);
    for (const [label, key] of [['Tip of the brush', 'brushTip'], ['Finger painting', 'finger'], ['All layers', 'allLayers']] as const) {
      const box = boxes(panel).get(label)!;
      expect(box.checked).toBe(false);
      box.checked = true;
      box.dispatchEvent(new Event('change'));
      expect(ctx.setSmudge).toHaveBeenLastCalledWith({ [key]: true });
    }
    input(panel, 'Stabilizer').value = '30';
    input(panel, 'Stabilizer').dispatchEvent(new Event('input'));
    expect(ctx.setStabilizer).toHaveBeenLastCalledWith(30);
  });

  it('has a colour only with paint on the finger, and on a mask the mask\'s', async () => {
    const { root, set } = await show(new ToolSettings(), { activeTool: 'smudge', smudge });
    const colour = () => root.querySelector('[data-panel=color]'), grey = () => root.querySelector('.mask-paint');
    expect([colour(), grey()]).toEqual([null, null]);
    await set({ smudge: { ...smudge, finger: true } });
    expect(colour()).not.toBeNull();
    const layer = { ...makeLayer(20, 20, { id: 'a' }), mask: newLayerMask(20, 20, null, true) };
    await set({ layers: [layer], activeLayerId: 'a', editMask: true });
    expect([colour(), grey() !== null]).toEqual([null, true]);
    await set({ smudge });
    expect([colour(), grey()]).toEqual([null, null]);
  });

  it('is all in the sheet on a phone, and says what a mask knows nothing of', async () => {
    const layer = { ...makeLayer(20, 20, { id: 'a' }), mask: newLayerMask(20, 20, null, true) };
    const { root, set } = await show(new ToolSettings(), { activeTool: 'smudge', smudge, layers: [layer], activeLayerId: 'a' }, { isMobile: true });
    for (const label of ['Smudge size', 'Smudge strength', 'Smudge softness', 'Stabilizer']) expect(input(root, label), label).not.toBeNull();
    expect(boxes(root).has('All layers')).toBe(true);
    await set({ editMask: true });
    expect(boxes(root).has('All layers (not on a mask)')).toBe(true);
    expect(toolLabels.smudge).toBe('Smudge');
  });
});
