import { ContextProvider } from '@lit/context';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppToolbar } from '../src/components/app-toolbar.ts';
import { TOOL_GROUPS, familyOf, familyTitle, toolForShortcut, toolLabels, toolShortcuts } from '../src/components/tool-icons.ts';
import { ToolSettings } from '../src/components/tool-settings.ts';
import { drawingContext, type DrawingContextValue } from '../src/contexts/drawing-context.ts';
import { LIQUIFY_WAYS } from '../src/engine/liquify.ts';
import { DEFAULT_SMUDGE, type SmudgeSettings } from '../src/tools/smudge-settings.ts';
import { TOOLS, type DrawingState } from '../src/types.ts';
import { newLayerMask } from '../src/engine/layer-mask.ts';
import { makeLayer, makeState } from './helpers.ts';

// Tools that share a button of the rail, and what the bar and the phone's
// sheet have for the Smudge and Liquify tools.

afterEach(() => {
  document.body.replaceChildren();
});

async function show<T extends AppToolbar | ToolSettings>(element: T, state: Partial<DrawingState>, more: Partial<DrawingContextValue> = {}) {
  const host = document.createElement('div'), value = {
    state: makeState(state), isMobile: false, gestures: { turn: true, snap: true }, projectList: [], saving: false, timeLapse: null,
    setTool: vi.fn(), setSmudge: vi.fn(), setLiquify: vi.fn(), setBrushSize: vi.fn(), setStampSize: vi.fn(), setStabilizer: vi.fn(), ...more,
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
    expect([toolForShortcut('z'), toolForShortcut('Z', true)]).toEqual(['smudge', 'liquify']);
    expect(familyTitle(['smudge'])).toBe('Smudge (Z)');
    expect(familyTitle(familyOf('smudge'))).toBe('Smudge (Z), Liquify (Shift+Z)');
    expect(familyTitle(familyOf('gradient'))).toBe('Fill (G), Gradient (Shift+G)');
  });

  it('have one button in the rail each, which has the tool used last and names them all', async () => {
    const { root, set, ctx } = await show(new AppToolbar(), { activeTool: 'pencil' });
    const buttons = () => [...root.querySelectorAll<HTMLButtonElement>('.tools button')], shared = (i = 0) => root.querySelectorAll<HTMLButtonElement>('.tools .family')[i];
    expect(buttons()).toHaveLength(TOOL_GROUPS.flat().length);
    expect(root.querySelectorAll('.tools .family')).toHaveLength(2);
    expect([shared().title, shared().getAttribute('aria-label'), shared().getAttribute('aria-pressed')]).toEqual(['Smudge (Z), Liquify (Shift+Z)', 'Smudge, Liquify', 'false']);
    expect(shared().previousElementSibling!.getAttribute('aria-label')).toBe('Eraser');
    shared().click();
    expect(ctx.setTool).toHaveBeenLastCalledWith('smudge');
    const icon = shared().innerHTML;
    await set({ activeTool: 'liquify' });
    expect(shared().getAttribute('aria-pressed')).toBe('true');
    expect(shared().innerHTML).not.toBe(icon);
    await set({ activeTool: 'pencil' });
    shared().click();
    expect(ctx.setTool).toHaveBeenLastCalledWith('liquify');
    expect([shared(1).title, buttons()[buttons().indexOf(shared(1)) + 1].getAttribute('aria-label')]).toEqual(['Fill (G), Gradient (Shift+G)', 'Stamp']);
    await set({ activeTool: 'gradient' });
    await set({ activeTool: 'pencil' });
    shared(1).click();
    expect(ctx.setTool).toHaveBeenLastCalledWith('gradient');
    expect(shared().innerHTML).not.toBe(icon);
  });

  it('are in one group of the phone’s bar, whose button shows the tool that a tap on it gives', async () => {
    const { root, set, ctx } = await show(new AppToolbar(), { activeTool: 'pencil' }, { isMobile: true });
    const first = root.querySelector<HTMLButtonElement>('button[aria-controls=mobile-tool-popover][aria-label=Pencil]')!, icon = first.innerHTML;
    const all = [...root.querySelectorAll<HTMLButtonElement>('button[aria-controls=mobile-tool-popover]')];
    await set({ activeTool: 'liquify' });
    const liquify = first.innerHTML;
    expect(liquify).not.toBe(icon);
    await set({ activeTool: 'gradient' });
    expect(all.map(b => b.getAttribute('aria-label'))).toEqual(['Select', 'Liquify', 'Shapes', 'Gradient']);
    expect([first.innerHTML, first.title, first.classList.contains('active')]).toEqual([liquify, 'Liquify', false]);
    first.click();
    expect(ctx.setTool).toHaveBeenLastCalledWith('liquify');
  });

  it('are chosen between in the bar, by pointer and arrow keys', async () => {
    const { root, ctx, set } = await show(new ToolSettings(), { activeTool: 'smudge' });
    const group = root.querySelector('[role=radiogroup]')!, radios = () => [...group.querySelectorAll<HTMLButtonElement>('[role=radio]')];
    expect(radios().map(b => [b.getAttribute('aria-label'), b.title, b.getAttribute('aria-checked'), b.tabIndex])).toEqual([
      ['Smudge', 'Smudge (Z)', 'true', 0], ['Liquify', 'Liquify (Shift+Z)', 'false', -1],
    ]);
    radios()[1].click();
    expect(ctx.setTool).toHaveBeenLastCalledWith('liquify');
    for (const key of ['ArrowRight', 'ArrowLeft']) {
      vi.mocked(ctx.setTool).mockClear();
      radios()[0].dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      expect(ctx.setTool).toHaveBeenCalledWith('liquify');
      expect(root.activeElement).toBe(radios()[1]);
    }
    // On the phone each has its button in the sheet.
    await set({ activeTool: 'pencil' });
    expect(root.querySelector('[role=radiogroup]')).toBeNull();
  });

  it('have nothing to choose between where there is one of them, or shapes, which have a picker', async () => {
    for (const activeTool of ['pencil', 'eraser', 'rectangle'] as const) {
      const { root } = await show(new ToolSettings(), { activeTool });
      expect(root.querySelector('[role=radiogroup]'), activeTool).toBeNull();
    }
    const { root } = await show(new AppToolbar(), { activeTool: 'pencil' });
    const eraser = root.querySelector<HTMLButtonElement>('.tools button[aria-label="Eraser"]')!;
    expect([eraser.title, eraser.classList.contains('family')]).toEqual(['Eraser (E)', false]);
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

describe('what there is to set for the Liquify tool', () => {
  const input = (root: ParentNode, label: string) => root.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;

  it.each([['the bar', false], ['the sheet of a phone', true]])('is all in %s: six ways, size and strength, and no colour', async (_, isMobile) => {
    const { root, ctx, set } = await show(new ToolSettings(), { activeTool: 'liquify', liquify: { way: 'pinch', size: 300, strength: 40 } }, { isMobile });
    const ways = () => [...root.querySelectorAll<HTMLButtonElement>('.liquify-ways button')];
    expect(ways().map(b => [b.getAttribute('aria-label'), b.getAttribute('aria-pressed')])).toEqual([
      ['Push', 'false'], ['Twirl right', 'false'], ['Twirl left', 'false'], ['Pinch', 'true'], ['Bloat', 'false'], ['Restore', 'false'],
    ]);
    for (const b of ways()) b.click();
    expect(vi.mocked(ctx.setLiquify).mock.calls.map(([change]) => change)).toEqual(LIQUIFY_WAYS.map(way => ({ way })));
    const size = input(root, 'Liquify size'), strength = input(root, 'Liquify strength');
    expect([size.min, size.max, size.value]).toEqual(['20', '1000', '300']);
    expect([strength.min, strength.max, strength.value]).toEqual(['1', '100', '40']);
    size.value = '900';
    size.dispatchEvent(new Event('input'));
    expect(ctx.setLiquify).toHaveBeenLastCalledWith({ size: 900 });
    strength.value = '75';
    strength.dispatchEvent(new Event('input'));
    expect(ctx.setLiquify).toHaveBeenLastCalledWith({ strength: 75 });
    expect([ctx.setBrushSize, ctx.setSmudge].map(set => vi.mocked(set).mock.calls.length)).toEqual([0, 0]);
    // Nor has it a mask's, or a stabilizer.
    const layer = { ...makeLayer(20, 20, { id: 'a' }), mask: newLayerMask(20, 20, null, true) };
    for (const change of [{}, { layers: [layer], activeLayerId: 'a', editMask: true }]) {
      await set(change);
      expect([root.querySelector('[data-panel=color]'), root.querySelector('.mask-paint'), input(root, 'Stabilizer')]).toEqual([null, null, null]);
    }
  });
});
