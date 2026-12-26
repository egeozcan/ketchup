import { vi } from 'vitest';
import { SelectionController, type SelectionPixels } from '../src/components/selection-controller.ts';
import { Mask } from '../src/engine/mask.ts';
import { DEFAULT_SELECT_OPTIONS, type SelectMode, type SelectOptions } from '../src/tools/selection-options.ts';
import type { Point, ToolType } from '../src/types.ts';
import { toView, uprightView } from '../src/utils/view.ts';

export type Pointer = 'mouse' | 'pen' | 'touch';
export const NONE = { shift: false, ctrl: false, alt: false };

/** A controller on a document of its own, in a view with that page's middle in its middle. */
export function setup({ width = 400, height = 300, zoom = 1, view = { width: 800, height: 600 } } = {}) {
  const at = uprightView(zoom, Math.round((view.width - width * zoom) / 2), Math.round((view.height - height * zoom) / 2));
  let selection: Mask | null = null, now = 0;
  const options: SelectOptions = { ...DEFAULT_SELECT_OPTIONS };
  /** What a layer's pixels are, by its id; `visible` for all that shows. */
  const pixels = new Map<string, SelectionPixels>();
  const host = {
    tool: vi.fn((): ToolType => 'select'),
    options: () => options,
    mode: vi.fn((): SelectMode => 'new'),
    layer: vi.fn((): { id: string; hidden: string | null } | null => ({ id: 'l1', hidden: null })),
    pixels: (id: string | null) => pixels.get(id ?? 'visible') ?? null,
    selection: () => selection,
    view: () => ({ ...at, ...view, docWidth: width, docHeight: height }),
    edited: () => 'l1',
    editable: () => true,
    select: vi.fn((mask: Mask | null) => {
      selection = mask?.bounds ? mask : null;
      controller.selectionChanged(selection);
    }),
    lift: vi.fn((..._: unknown[]) => true),
    changed: vi.fn(),
    workChanged: vi.fn(),
  };
  const controller = new SelectionController(host);
  controller.touchHandles = false;
  /** Where a document point is in the view. */
  const inView = (x: number, y: number): Point => toView(at, { x, y });
  return {
    controller, host, at, inView, options, pixels,
    bounds: () => selection?.bounds ?? null,
    selection: () => selection,
    /** Whether a pixel is wholly selected. */
    at255: (x: number, y: number) => selection?.at(x, y) === 255,
    set: (mask: Mask | null) => { selection = mask; host.select.mockClear(); },
    box: (x: number, y: number, w: number, h: number) => Mask.rect(width, height, { x, y, w, h }),
    /** Lets time pass between two presses, which are a second apart otherwise. */
    wait: (ms: number) => { now += ms - 1000; },
    /** Presses at a document point and goes `by` CSS pixels, by one or more ways, before letting go. */
    press(type: Pointer, x: number, y: number, by: [number, number][] = [], modifiers = NONE, during = modifiers) {
      const from = inView(x, y);
      now += 1000;
      controller.pointerDown(from, type, modifiers, now);
      for (const [dx, dy] of by) if (!controller.pointerMove({ x: from.x + dx, y: from.y + dy }, during)) return;
      controller.pointerUp();
    },
  };
}
