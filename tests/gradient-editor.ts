import { expect } from 'vitest';
import type { Layer } from '../src/types.ts';
import { DEFAULT_GRADIENT, type GradientSettings } from '../src/utils/gradients.ts';
import { liquifyEditor, type Point } from './liquify-editor.ts';
import type { stackEditor } from './stack-editor.ts';

// The real app and canvas with the Gradient tool in hand.

type Options = NonNullable<Parameters<typeof stackEditor>[1]> & { gradient?: Partial<GradientSettings> };

export const WAY: Point[] = [[20, 15], [50, 30], [95, 70]];

export async function gradientEditor(text = 'a b', { gradient = {}, ...options }: Options = {}, make?: typeof stackEditor) {
  return withGradient(await liquifyEditor(text, { tool: 'gradient', ...options }, make), gradient);
}

/** What there is of an editor, with the tool in hand. */
export function withGradient<E extends Awaited<ReturnType<typeof liquifyEditor>>>(s: E, gradient: Partial<GradientSettings> = {}) {
  const { app, c } = s;
  s.set({ activeTool: 'gradient', gradient: { ...DEFAULT_GRADIENT, ...gradient } });
  /** What the canvas does as it hears of another state. */
  const hear = () => {
    c.setsGradient = app._gradientHeld;
    c._syncGradient();
  };
  type Context = ReturnType<typeof s.ctx>;
  type Change = (ctx: Context, i: number) => void;
  return {
    ...s, hear,
    ctx: () => app._buildContextValue() as Context,
    /** Drags from the first of these points to the last. */
    lay(points = WAY, held: Parameters<typeof s.press>[1] = {}) {
      s.press(points, held);
      s.send('Up', ...points.at(-1)!, held);
      hear();
    },
    /** Sets something of it, by a press on a button. */
    turn(change: Partial<GradientSettings>, stop?: number) {
      app._buildContextValue().setGradient(change, stop);
      hear();
    },
    /** Holds a control through these changes and lets go of it. */
    hold(...changes: Change[]) {
      changes.forEach((change, i) => {
        app._buildContextValue().holdGradient(true);
        change(app._buildContextValue(), i);
        hear();
      });
      app._buildContextValue().holdGradient(false);
      hear();
    },
    work: () => c._gradient,
    now: () => c._gradient?.now ?? null,
    held: () => c._gradient?.held ?? null,
    line: () => {
      const line = c._gradient?.now?.line;
      return line && [line.from.x, line.from.y, line.to.x, line.to.y];
    },
    /** What the mask of a layer has, as one byte for each pixel. */
    maskOf(id: string) {
      const { mask } = app._state.layers.find((l: Layer) => l.id === id).mask;
      return Uint8Array.from({ length: mask.width * mask.height }, (_, i) => mask.at(i % mask.width, Math.floor(i / mask.width)));
    },
  };
}
export type GradientEditor = Awaited<ReturnType<typeof gradientEditor>>;

/** The most that two pictures are apart in a value, and on average. */
export function off(a: ArrayLike<number>, b: ArrayLike<number>): [number, number] {
  expect(a.length).toBe(b.length);
  let most = 0, all = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i] - b[i]);
    most = Math.max(most, d);
    all += d;
  }
  return [most, all / a.length];
}
