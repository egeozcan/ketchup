import { describe, expect, it, vi } from 'vitest';
import { MAX_OPEN_BYTES, MAX_OPEN_STEPS, OpenSteps } from '../src/components/open-work.ts';
import { collectBlobRefsFromEntry } from '../src/storage/project-service.ts';
import type { DrawingContextValue } from '../src/contexts/drawing-context.ts';
import { newLayerMask } from '../src/engine/layer-mask.ts';
import { stateBlobRefs, type BlobRef } from '../src/storage/types.ts';
import type { Layer } from '../src/types.ts';
import { covers, storedEditor } from './editor.ts';
import { gradientEditor } from './gradient-editor.ts';
import { makeLayer } from './helpers.ts';
import { installLiquify, liquifyEditor, machine, paint, withLiquify, type LiquifyEditor, type Point } from './liquify-editor.ts';
import { inHand } from './selection-editor.ts';
import { drawing, H, stackEditor, W } from './stack-editor.ts';

// What a tool leaves open, by the one of Liquify: how it is stored, and how it
// ends.

installLiquify();

const ONE: Point[] = [[20, 20], [44, 26]], TWO: Point[] = [[24, 40], [50, 30]];

/** The names of all blobs that a drawing has in storage, and of those that anything stored speaks of. */
async function blobs({ backend, state, records }: Pick<LiquifyEditor, 'backend' | 'state' | 'records'>) {
  const named = new Set<BlobRef>(stateBlobRefs(await state()));
  for (const { entry } of await records()) collectBlobRefsFromEntry(entry, named);
  // (A small picture's as well, if there was one.)
  const there = [...(backend.blobs as unknown as { _blobs: Map<BlobRef, Blob> })._blobs.keys()], [project] = await backend.projects.list();
  if (project.thumbnailRef) named.add(project.thumbnailRef);
  return [there.sort(), [...named].sort()];
}

const leaves = (s: LiquifyEditor) => {
  const e = new Event('beforeunload', { cancelable: true });
  s.app._onBeforeUnload(e);
  return !e.defaultPrevented;
};

describe('the states of open work', () => {
  it('are the first and those of the last steps, as many as there is room for', () => {
    const steps = new OpenSteps<number>(0, states => states.length), back = () => {
      const seen = [steps.now];
      for (; steps.last !== undefined; seen.push(steps.now)) steps.back();
      return seen;
    };
    for (let i = 1; i <= 50; i++) steps.push(i);
    const seen = back();
    expect(seen).toHaveLength(MAX_OPEN_STEPS + 2);
    expect([seen[0], seen.at(-2), seen.at(-1)]).toEqual([50, 10, 0]);
    steps.forth();
    steps.push(99);
    expect([steps.next, back()]).toEqual([undefined, [99, 10, 0]]);
    // However large they are, there are the last two and the first.
    const large = new OpenSteps<number>(0, states => states.length * MAX_OPEN_BYTES / 2);
    for (let i = 1; i <= 5; i++) large.push(i);
    expect([large.last, large.now]).toEqual([4, 5]);
    large.back();
    expect(large.last).toBe(0);
  });
});

describe('a drawing with open work', () => {
  it('is stored after each press as Done would leave it, with nothing left behind', async () => {
    const s = await liquifyEditor(), before = drawing(s);
    const stored = async (steps: number) => {
      await s.save();
      const again = await s.reload(), [there, named] = await blobs(s);
      // (Undo there is only looked at: a slow machine would get to storing it beside what comes next.)
      again.app._markDirty = () => undefined;
      expect(drawing(again)).toEqual(drawing(s));
      expect(again.canvas.getHistory().length).toBe(steps);
      expect(there).toEqual(named);
      again.canvas.undo();
      expect(drawing(again)).toEqual(before);
    };
    s.bend(ONE);
    await stored(1);
    s.bend(TWO);
    await stored(1);
    s.canvas.undo();
    await stored(1);
    s.reset();
    await stored(0);
    s.canvas.undo();
    await stored(1);
    s.cancel();
    await stored(0);
    // (Its pixels had been stored, and are gone from there.)
    s.chip().press('Bring back');
    await stored(1);
    s.canvas.undo();
    await stored(0);
    s.canvas.redo();
    s.keep();
    await stored(1);
    expect((await s.records()).map(({ entry }) => entry.type)).toEqual(['patch']);
  });

  it.each(['a layer', 'a mask'])('has nothing encoded by a save after Done that the one before had: %s', async on => {
    const s = await liquifyEditor();
    // (The small picture for the list of projects is made with each save that has a change.)
    s.app._renderThumbnail = async () => null;
    if (on === 'a mask') {
      s.select(30, 10, 12, 60);
      s.app._buildContextValue().layerCommand('add-mask');
      s.set({ editMask: true, activeTool: 'liquify' });
    }
    await s.save();
    s.bend(ONE);
    expect(leaves(s)).toBe(false);
    await s.save();
    // Storage has it all, so there is nothing to ask about; nor is there once it is kept.
    expect([s.app._hasUnsavedWork(), leaves(s), s.open()[0]]).toEqual([false, true, true]);
    const put = vi.spyOn(s.backend.blobs, 'put'), steps = s.steps(), records = await s.records();
    s.keep();
    expect([s.steps(), s.app._hasUnsavedWork(), leaves(s)]).toEqual([steps + 1, false, true]);
    await s.save();
    expect(put).not.toHaveBeenCalled();
    expect(await s.records()).toEqual(records);
    expect(drawing(await s.reload())).toEqual(drawing(s));
  });

  it('has its own redo steps back in storage after Cancel', async () => {
    const s = await liquifyEditor();
    s.fill(60, 50, 20, 20, [10, 200, 90, 255]);
    s.fill(80, 60, 20, 20, [200, 200, 90, 255]);
    const after = drawing(s);
    s.canvas.undo();
    const before = drawing(s);
    s.bend(ONE);
    await s.save();
    expect(await s.records()).toHaveLength(2);
    s.cancel();
    await s.save();
    const again = await s.reload();
    expect([again.canvas.getHistory().length, again.canvas.getHistoryIndex(), drawing(again)]).toEqual([2, 0, before]);
    again.canvas.redo();
    expect(drawing(again)).toEqual(after);
  });

  it('has only the pixels of a press encoded by the save after it, however much was bent before', async () => {
    const size = 1100, make = () => {
      const layer = makeLayer(size, size, { id: 'a', name: 'a' }), image = new ImageData(size, size), words = new Uint32Array(image.data.buffer);
      for (let i = 0; i < words.length; i++) words[i] = 0xc0000000 | (i % size >> 3) * 0x030205 ^ (i / size >> 3) * 0x050103;
      layer.canvas.getContext('2d')!.putImageData(image, 0, 0);
      return layer;
    };
    const s = withLiquify(inHand(await storedEditor(() => [make()]), { tool: 'liquify', live: true }) as unknown as Awaited<ReturnType<typeof stackEditor>>, { size: 100 });
    // (Compositing is looked at elsewhere.)
    s.c.composite = s.c.scheduleComposite = vi.fn();
    s.app._renderThumbnail = async () => null;
    s.app._markDirty();
    await s.save();
    for (let i = 0; i < 4; i++) for (let k = 0; k < 4; k++) s.bend([[128 + i * 256, 128 + k * 256], [148 + i * 256, 138 + k * 256]]);
    await s.save();
    expect(s.canvas.openStep).toMatchObject({ type: 'patch', parts: { length: 15 } });
    const put = vi.spyOn(s.backend.blobs, 'put');
    s.bend([[900, 900], [910, 900]]);
    await s.save();
    // The pixels on the layer, and the tile as it is now: all others, and what there was before, have been stored.
    expect(put).toHaveBeenCalledTimes(2);
    const [there, named] = await blobs(s), again = await s.reload();
    expect(there).toEqual(named);
    expect(drawing(again)).toEqual(drawing(s));
    s.cancel();
    again.canvas.undo();
    expect(drawing(again)).toEqual(drawing(s));
  });

  it('loses nothing by a save that failed', async () => {
    const s = await liquifyEditor();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    s.bend(ONE);
    await s.save();
    const first = drawing(s);
    s.bend(TWO);
    for (const what of ['history', 'state'] as const) {
      const fail = what === 'history' ? vi.spyOn(s.backend.history, 'updateEntries') : vi.spyOn(s.backend.state, 'save');
      fail.mockRejectedValueOnce(new Error('full'));
      await s.app._save(true);
      expect(s.app._saveFailed).toBe(true);
      expect(drawing(await s.reload())).toEqual(first);
      expect(leaves(s)).toBe(false);
    }
    await s.save();
    expect(drawing(await s.reload())).toEqual(drawing(s));
    const [there, named] = await blobs(s);
    expect(there).toEqual(named);
  });

  it('is saved with a press under way as it was before that', async () => {
    const s = await liquifyEditor();
    s.bend(ONE);
    const one = drawing(s);
    s.press(TWO);
    paint();
    await s.app._save(true);
    expect([drawing(await s.reload()), s.c._openWork.isPressed]).toEqual([one, true]);
    s.send('Up', ...TWO.at(-1)!);
    await s.save();
    expect(drawing(await s.reload())).toEqual(drawing(s));
  });
});

describe('what was undone of it', () => {
  type Hands = { s: LiquifyEditor; lay: (points: Point[]) => void };
  const tools: [string, () => Promise<Hands>][] = [
    ['Liquify', async () => { const s = await liquifyEditor(); return { s, lay: s.bend }; }],
    ['Gradient', async () => { const s = await gradientEditor(); return { s, lay: points => s.lay(points) }; }],
    ['Gradient on a mask', async () => {
      const s = await gradientEditor('a b', { change: { a: { mask: newLayerMask(W, H, null, false) } } });
      return { s, lay: points => {
        s.set({ editMask: true });
        s.lay(points);
      } };
    }],
  ];
  const WAYS: Point[][] = [ONE, TWO, [[60, 30], [90, 60]]];

  /** The drawing after a step of its own, and after each of three changes to the work that is open then. */
  async function begun(make: () => Promise<Hands>) {
    const { s, lay } = await make(), states = [drawing(s)];
    s.fill(24, 24, 30, 30, [10, 200, 90, 255]);
    states.push(drawing(s));
    for (const way of WAYS) {
      lay(way);
      states.push(drawing(s));
    }
    return { s, lay, states };
  }

  it.each(tools)('comes back with Redo however far Undo went past it: %s', async (_, make) => {
    const { s, states } = await begun(make), { canvas } = s;
    for (const state of states.slice(0, -1).reverse()) {
      canvas.undo();
      expect(drawing(s)).toEqual(state);
    }
    expect([s.done(), s.open()]).toEqual([0, [false, false, true]]);
    for (const state of [states[1], states.at(-1)]) {
      canvas.redo();
      expect(drawing(s)).toEqual(state);
    }
    expect([s.done(), s.open()]).toEqual([2, [false, true, false]]);
    canvas.undo();
    expect(drawing(s)).toEqual(states[1]);
  });

  it.each(tools.flatMap(([name, make]) => [0, 1, 2].map(left => [name, left, make] as const)))(
    'is a step that can be redone where the work ends in another way: %s with %i left', async (_, left, make) => {
      const { s, states } = await begun(make), { canvas } = s, undone = states[1 + left];
      for (let i = left; i < 3; i++) canvas.undo();
      s.app._setTool('pencil');
      expect([drawing(s), s.done(), s.open()]).toEqual([undone, left ? 2 : 1, [false, true, true]]);
      // It is stored as well.
      await s.save();
      const [there, named] = await blobs(s), again = await s.reload();
      expect(there).toEqual(named);
      expect(drawing(again)).toEqual(undone);
      for (const { canvas } of [s, again]) canvas.redo();
      expect([drawing(s), drawing(again), s.open()[2]]).toEqual([states.at(-1), states.at(-1), false]);
      canvas.undo();
      expect(drawing(s)).toEqual(undone);
      // Another step ends it, as it does any other that was undone.
      s.set({ editMask: false });
      s.fill(60, 50, 20, 20, [200, 20, 90, 255]);
      expect([s.steps(), s.open()[2]]).toEqual([left ? 3 : 2, false]);
    });

  it.each(tools)('has images of its own in storage, also where a save had taken those of the state it leads on from: %s', async (_, make) => {
    const { s, lay } = await make(), { canvas } = s, named = async () => (
      (await s.records()).map(({ entry }) => { const refs = new Set<BlobRef>(); collectBlobRefsFromEntry(entry, refs); return [...refs]; }));
    lay(ONE);
    const one = drawing(s);
    await s.save();
    lay([...ONE, [60, 40]]);
    canvas.undo();
    s.app._setTool('pencil');
    await s.save();
    const refs = await named();
    expect(refs).toHaveLength(2);
    expect(new Set(refs.flat()).size).toBe(refs.flat().length);
    // As another step takes its place, the first keeps what it has.
    s.set({ editMask: false });
    s.fill(60, 50, 20, 20, [200, 20, 90, 255]);
    await s.save();
    const again = await s.reload();
    again.canvas.undo();
    expect(drawing(again)).toEqual(one);
    again.canvas.undo();
    again.canvas.redo();
    expect(drawing(again)).toEqual(one);
  });

  it('makes room for itself among the oldest steps, as others do', async () => {
    const s = await liquifyEditor();
    for (let i = 0; i < 50; i++) s.fill(i, 0, 1, 1, [i, 0, 0, 255]);
    s.bend(ONE);
    const bent = drawing(s);
    s.canvas.undo();
    s.canvas.undo();
    expect([s.steps(), s.done()]).toEqual([50, 48]);
    s.canvas.redo();
    s.canvas.redo();
    expect([drawing(s), s.done()]).toEqual([bent, 50]);
  });

  it('gives way where there isn\'t the room for it beside what is kept', async () => {
    const s = await liquifyEditor(), before = drawing(s), MB = 1024 * 1024;
    s.fill(60, 50, 20, 20, [10, 200, 90, 255]);
    const filled = drawing(s);
    s.bend(ONE);
    const one = drawing(s);
    s.bend(TWO);
    s.canvas.undo();
    // (It couldn't be stored like that.)
    s.app._save = async () => undefined;
    // As large as on a large page: the two steps come to 600 MB, of 512.
    for (const { after } of [s.c._openStep, s.c._openWork.newest]) Object.defineProperty(after.data, 'byteLength', { value: 200 * MB });
    s.keep();
    expect([s.steps(), s.done(), drawing(s), s.open()]).toEqual([2, 2, one, [false, true, false]]);
    for (const state of [filled, before]) {
      s.canvas.undo();
      expect(drawing(s)).toEqual(state);
    }
  });

  it('costs no more than the oldest step', async () => {
    const s = await liquifyEditor(), MB = 1024 * 1024, sized = (image: ImageData, mb: number) => Object.defineProperty(image.data, 'byteLength', { value: mb * MB });
    // (It couldn't be stored like that.)
    s.app._save = async () => undefined;
    for (const x of [60, 70, 80]) s.fill(x, 50, 10, 10, [10, x, 90, 255]);
    for (const step of s.canvas.getHistory()) sized((step as { after: ImageData }).after, 130);
    s.bend(ONE);
    s.bend(TWO);
    s.canvas.undo();
    // All that is done has room, 490 MB of 512, and two of it had to go for these 200.
    for (const { after } of [s.c._openStep, s.c._openWork.newest]) sized(after, 100);
    s.keep();
    expect([s.steps(), s.done(), s.open()]).toEqual([4, 4, [false, true, false]]);
  });

  it('never names what the step before it names in storage', async () => {
    const s = await liquifyEditor(), image = (grey: number) => new ImageData(new Uint8ClampedArray(4 * 4 * 4).fill(grey), 4, 4);
    const step = (before: ImageData, after: ImageData) => ({ type: 'patch', layerId: 'a', x: 0, y: 0, before, after }) as const;
    const was = image(10), is = image(200), names = async () => (
      (await s.records()).map(({ entry }) => { const refs = new Set<BlobRef>(); collectBlobRefsFromEntry(entry, refs); return [...refs]; }));
    s.canvas.pushLayerOperation(step(was, is));
    await s.save();
    const [first] = await names();
    // What takes its place has its images, and so has what was undone after that.
    s.c._history = [];
    s.c._historyIndex = -1;
    s.canvas.pushLayerOperation(step(was, is));
    s.canvas.pushLayerOperation(step(is, was));
    await s.save();
    const [one, two] = await names();
    expect([one, two.length, one.filter(ref => two.includes(ref))]).toEqual([first, 2, []]);
    const [there, named] = await blobs(s);
    expect(there).toEqual(named);
  });
});

describe('what only looks elsewhere', () => {
  it.each([
    ['hiding the page', s => {
      const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
      s.app._onVisibilityChange();
      hidden.mockReturnValue(false);
      s.app._onVisibilityChange();
    }],
    ['leaving it for the cache', s => s.app._onPageHide()],
    ['being asked whether to leave', s => { leaves(s); }],
    ['a host that saves', s => {
      s.app.embedded = true;
      s.app._requestSave();
      s.app.embedded = false;
    }],
  ] as [string, (s: LiquifyEditor) => void][])('leaves it open with its presses, but for ending the one under way: %s', async (_, look) => {
    const s = await liquifyEditor(), before = drawing(s), saved = vi.spyOn(s.app, '_save');
    s.bend(ONE);
    s.press(TWO);
    paint();
    look(s);
    expect([s.c._openWork.isPressed, s.open(), s.steps()]).toEqual([false, [true, true, false], 0]);
    await Promise.all(saved.mock.results.map(({ value }) => value));
    await s.save();
    const again = await s.reload();
    expect([drawing(again), again.canvas.getHistory().length]).toEqual([drawing(s), 1]);
    s.send('Up', ...TWO.at(-1)!);
    s.canvas.undo();
    s.canvas.undo();
    expect([drawing(s), s.open()]).toEqual([before, [true, false, true]]);
  });

  it('cuts off what isn\'t laid yet of a press as the page goes away', async () => {
    const s = await liquifyEditor(), whole = await liquifyEditor();
    whole.bend(TWO);
    machine.cost = 4;
    s.press(TWO);
    paint();
    s.app._onPageHide();
    machine.cost = 0;
    expect([s.canvas.laysOn, s.open()]).toEqual([false, [true, true, false]]);
    expect(drawing(s)).not.toEqual(drawing(whole));
    await s.save();
    expect(drawing(await s.reload())).toEqual(drawing(s));
  });

  it('gives a host the drawing as it is, and says by that whether it was modified since', async () => {
    const s = await liquifyEditor(), { app } = s, flags: boolean[] = [];
    app._markSaved();
    app.addEventListener('modified-change', (e: CustomEvent) => flags.push(e.detail.modified));
    s.bend(ONE);
    expect(app.modified).toBe(true);
    // Taken back in one way or another it is what it was.
    s.canvas.undo();
    expect(app.modified).toBe(false);
    s.canvas.redo();
    s.cancel();
    expect(app.modified).toBe(false);
    s.chip().press('Bring back');
    expect(app.modified).toBe(true);
    s.reset();
    expect(app.modified).toBe(false);
    s.canvas.undo();
    // Saved with it: Done changes nothing, but calling it off does.
    app.markSaved();
    expect(app.modified).toBe(false);
    s.bend(TWO);
    expect(app.modified).toBe(true);
    app.markSaved();
    s.keep();
    expect(app.modified).toBe(false);
    s.bend(ONE);
    app.markSaved();
    s.cancel();
    expect(app.modified).toBe(true);
    s.chip().press('Bring back');
    expect(app.modified).toBe(false);
    s.canvas.undo();
    expect(app.modified).toBe(true);
    expect(flags).toEqual([true, false, true, false, true, false, true, false, true, false, true, false, true, false, true]);
  });

  it.each([
    ['Liquify', async () => { const s = await liquifyEditor(); return { s, lay: s.bend }; }],
    ['Gradient', async () => { const s = await gradientEditor(); return { s, lay: (points: Point[]) => s.lay(points) }; }],
  ])('is not modified where it is back in the state that a host has: %s', async (_, make) => {
    const { s, lay } = await make(), { app, canvas } = s, sides = () => [app.modified, drawing(s)];
    lay(ONE);
    app.markSaved();
    const saved = drawing(s);
    lay(TWO);
    expect(app.modified).toBe(true);
    canvas.undo();
    expect(sides()).toEqual([false, saved]);
    canvas.undo();
    expect(app.modified).toBe(true);
    canvas.redo();
    expect(sides()).toEqual([false, saved]);
    canvas.redo();
    expect(app.modified).toBe(true);
    canvas.undo();
    // As a step of the drawing, too.
    canvas.acceptOpenWork();
    expect([...sides(), s.types(), s.done()]).toEqual([false, saved, ['patch', 'patch'], 1]);
    canvas.undo();
    expect(app.modified).toBe(true);
    canvas.redo();
    expect(app.modified).toBe(false);
    // What had been undone of it by then is another state, and one that a host may have had.
    canvas.redo();
    expect(app.modified).toBe(true);
    // The same once more is another.
    canvas.undo();
    lay(ONE);
    expect(app.modified).toBe(true);
  });
});

describe('what goes elsewhere', () => {
  it.each([
    ['another project', s => s.app._beginSwitch(1)],
    ['an editor that is taken off its page', s => s.canvas.finishWork({ keepCrop: true })],
    ['a lost lock', s => s.canvas.finishWork({ keepCrop: true, final: true })],
    ['storage that is upgraded elsewhere', s => s.app._onStorageVersionChange()],
  ] as [string, (s: LiquifyEditor) => unknown][])('has it kept as one step: %s', async (_, go) => {
    const s = await liquifyEditor(), before = drawing(s);
    s.app._storeBeforeLeaving = async () => s.save();
    s.bend(ONE);
    s.press(TWO);
    await go(s);
    await s.app._storeBeforeLeaving();
    expect([s.c._openWork, s.canvas.openStep, s.types()]).toEqual([null, null, ['patch']]);
    const again = await s.reload();
    expect([drawing(again), again.canvas.getHistory().length]).toEqual([drawing(s), 1]);
    again.canvas.undo();
    expect(drawing(again)).toEqual(before);
  });

  it.each(['liquify', 'gradient'] as const)('has the step of a slider recorded that is still held as it is begun with (%s)', async tool => {
    const s = await liquifyEditor(), before = drawing(s), context = () => s.app._buildContextValue();
    s.tool(tool);
    context().setLayerOpacity('a', 0.4, false);
    s.drag(20, 20, 40, 10);
    expect([s.types(), s.canvas.openStep!.type]).toEqual([['opacity'], 'patch']);
    context().setLayerOpacity('a', 0.7, true);
    expect(s.types()).toEqual(['opacity', 'patch', 'opacity']);
    for (let i = 0; i < 3; i++) s.canvas.undo();
    expect(drawing(s)).toEqual(before);
  });

  it.each(['liquify', 'gradient'] as const)('has the step of a slider recorded that a key holds as it is brought back, and stays open as that is let go of (%s)', async tool => {
    const s = await liquifyEditor(), before = drawing(s), context = () => s.app._buildContextValue();
    s.tool(tool);
    s.drag(20, 20, 40, 10);
    const laid = drawing(s).layers;
    s.key('Escape');
    context().setLayerOpacity('b', 0.4, false);
    s.chip().press('Bring back');
    expect([s.types(), s.canvas.openStep!.type]).toEqual([['opacity'], 'patch']);
    // It says what it is by now once more.
    context().setLayerOpacity('b', 0.4, true);
    expect([s.types(), s.c.hasOpenWork, drawing(s).layers[0]]).toEqual([['opacity'], true, laid[0]]);
    s.keep();
    for (let i = 0; i < 2; i++) s.canvas.undo();
    expect(drawing(s)).toEqual(before);
  });

  it.each([
    ['eye', (ctx, id) => ctx.setLayerVisibility(id, false)], ['blend mode', (ctx, id) => ctx.setLayerBlendMode(id, 'screen')], ['name', (ctx, id) => ctx.renameLayer(id, 'Other')],
    ['opacity', (ctx, id) => ctx.setLayerOpacity(id, 0.5, false)], ['settings', (ctx, id) => ctx.setAdjustment(id, { amount: 90, colour: false }, false)],
  ] as [string, (ctx: DrawingContextValue, id: string) => void][])('has what is held of a gradient on a mask stay there as the layer has another %s', async (_, change) => {
    for (const isFirst of [true, false]) {
      const s = await liquifyEditor('a noise', { active: 'noise', change: { noise: { mask: newLayerMask(W, H, null, false) } } }), before = drawing(s);
      const mask = () => covers(s.app._state.layers.find((l: Layer) => l.id === 'noise').mask.mask), whole = mask();
      s.tool('gradient');
      if (!isFirst) s.drag(20, 20, 60, 40);
      s.press([[60, 40], [30, 50]]);
      // The canvas hears of another state only as the app is drawn again.
      s.c._ctx.value = { ...s.c._ctx.value };
      change(s.app._buildContextValue(), 'noise');
      s.c._ctx.value = undefined;
      const laid = mask();
      expect(laid).not.toBe(whole);
      s.send('Up', 30, 50);
      const steps = s.done();
      while (s.done()) s.canvas.undo();
      expect(drawing(s)).toEqual(before);
      while (s.done() < steps) s.canvas.redo();
      expect(mask()).toBe(laid);
    }
  });

  it('drops it where another document is shown', async () => {
    const s = await liquifyEditor();
    s.bend(ONE);
    s.canvas.setHistory([], -1);
    expect([s.c._openWork, s.canvas.openStep, s.steps()]).toEqual([null, null, 0]);
  });
});
