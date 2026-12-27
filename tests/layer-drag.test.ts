import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dropAt, LayerDrag, type RowBox } from '../src/components/layer-drag.ts';
import { isFilter } from '../src/engine/adjustments.ts';
import { baseOf, depthOf, isAtEnd, itemOf, movesWith, placeAt, repairStack, stepPlace, type Place } from '../src/engine/layer-tree.ts';
import type { Layer } from '../src/types.ts';
import { makeAdjustment, makeLayer } from './helpers.ts';
import { stackOf, textOf } from './stack-text.ts';

/** A stack from a line of text, with these groups closed. In it f, f2 and so on are filters. */
const stack = (text: string, closed: string[] = []) => stackOf(text, id => (/^f\d*$/.test(id) ? makeAdjustment(id, { type: 'noise', settings: {} }) : makeLayer(4, 4, { id })))
  .map(layer => (closed.includes(layer.id) ? { ...layer, closed: true } as Layer : layer));

/** The rows of the list: the topmost first, 40 px each, with pictures 12 px further in for each group. */
function rowsOf(layers: readonly Layer[]): RowBox[] {
  const folded = (id: string) => {
    for (let up = itemOf(layers, id)?.parent; up; up = up.parent) if ((up.layer as { closed?: boolean }).closed) return true;
    return false;
  };
  return layers.filter(({ id }) => !folded(id)).reverse().map(({ id }, i) => ({ id, top: 40 * i, bottom: 40 * i + 40, picture: 36 + 12 * depthOf(layers, id) }));
}

/** Drops with the pointer this far down a row: how the stack is then, and what was shown of it before. */
function drop(layers: readonly Layer[], ids: string[], row: string, down: number, x = 200) {
  const rows = rowsOf(layers), box = rows.find(({ id }) => id === row)!;
  const found = dropAt(layers, rows, ids, x, box.top + 40 * down);
  return found && [textOf(placeAt(layers, ids, found.place)), found.into ?? `${found.y / 40}:${found.depth}${found.clipped ? '+' : ''}`];
}

/** Small stacks, each its own mix of groups, clipping and closed groups, and with filters too if it says so. */
function* mixed(count: number, filters = false) {
  let seed = 7;
  const next = (n: number) => (seed = (seed * 1103515245 + 12345) % 2 ** 31) >> 8 & 0xffff ? (seed >> 8) % n : 0;
  for (let i = 0; i < count; i++) {
    let n = 0;
    const closed: string[] = [];
    const list = (depth: number): string => Array.from({ length: 1 + next(3) }, (_, at) => {
      const id = `${filters && at > 0 && next(3) === 0 ? 'f' : 'l'}${n++}`, isGroup = id[0] === 'l' && depth < 3 && next(3) === 0;
      if (isGroup && next(4) === 0) closed.push(id);
      return `${at === 0 ? '' : next(3) === 0 ? '+' : ' '}${id}${isGroup ? `[${next(4) === 0 ? '' : list(depth + 1)}]` : ''}`;
    }).join('');
    yield repairStack(stack(list(0), closed));
  }
}

describe('where layers are dropped', () => {
  it('is the gap nearest to the pointer, or the top of the group whose row it is on', () => {
    const s = stack('a g[b c] d');
    expect(drop(s, ['a'], 'd', 0.2)).toEqual(['g[b c] d a', '0:0']);
    expect(drop(s, ['a'], 'd', 0.8)).toEqual(['g[b c] a d', '1:0']);
    expect(drop(s, ['a'], 'g', 0.2)).toEqual(['g[b c] a d', '1:0']);
    expect(drop(s, ['a'], 'g', 0.3)).toEqual(['g[b c a] d', 'g']);
    expect(drop(s, ['a'], 'g', 0.7)).toEqual(['g[b c a] d', 'g']);
    expect(drop(s, ['a'], 'g', 0.8)).toEqual(['g[b c a] d', '2:1']);
    expect(drop(s, ['a'], 'c', 0.8)).toEqual(['g[b a c] d', '3:1']);
    expect(drop(s, ['d'], 'a', 0.9)).toEqual(['d a g[b c]', '5:0']);
    // Beyond the ends of the list.
    expect(drop(s, ['a'], 'd', -3)).toEqual(['g[b c] d a', '0:0']);
    expect(drop(s, ['d'], 'a', 9)).toEqual(['d a g[b c]', '5:0']);
  });

  it('is in or below a group at its end, by how far left the pointer is, one group out for each step', () => {
    const s = stack('a g[h[b c]] d'), at = (x: number) => drop(s, ['d'], 'b', 0.8, x);
    // The picture of the row above, b, begins at 60.
    expect(at(200)).toEqual(['a g[h[d b c]]', '5:2']);
    expect(at(60)).toEqual(['a g[h[d b c]]', '5:2']);
    expect(at(59)).toEqual(['a g[d h[b c]]', '5:1']);
    expect(at(48)).toEqual(['a g[d h[b c]]', '5:1']);
    expect(at(47)).toEqual(['a d g[h[b c]]', '5:0']);
    expect(at(-100)).toEqual(['a d g[h[b c]]', '5:0']);
    // From the other side of the gap it is the same.
    expect(drop(s, ['d'], 'a', 0.2, 59)).toEqual(['a g[d h[b c]]', '5:1']);
    // Where the group goes on it can't be out of it.
    expect(drop(s, ['d'], 'c', 0.8, 0)).toEqual(['a g[h[b d c]]', '4:2']);
    // The last in the list may be in a group too.
    expect(drop(stack('g[a b] c'), ['c'], 'a', 0.8)).toEqual(['g[c a b]', '4:1']);
    expect(drop(stack('g[a b] c'), ['c'], 'a', 0.8, 40)).toEqual(['c g[a b]', '4:0']);
  });

  it('takes its own row for gone, so that a layer comes out of a group that it is the last thing in', () => {
    const s = stack('a g[b c]');
    expect(drop(s, ['b'], 'b', 0.8, 40)).toEqual(['a b g[c]', '3:0']);
    expect(drop(s, ['b'], 'b', 0.2, 40)).toEqual(['a b g[c]', '2:0']);
    expect(drop(s, ['b'], 'b', 0.8)).toBeNull();
    expect(drop(stack('a g[b]'), ['b'], 'b', 0.5, 0)).toEqual(['a b g[]', '2:0']);
    // An open group with nothing in it, and a closed one.
    expect(drop(stack('a g[] b'), ['b'], 'g', 0.9)).toEqual(['a g[b]', '2:1']);
    expect(drop(stack('a g[] b'), ['b'], 'g', 0.9, 20)).toEqual(['a b g[]', '2:0']);
    expect(drop(stack('a g[c] b', ['g']), ['b'], 'g', 0.9)).toEqual(['a b g[c]', '2:0']);
    expect(drop(stack('a g[c] b', ['g']), ['b'], 'g', 0.5)).toEqual(['a g[c b]', 'g']);
  });

  it('is nowhere that would change nothing, nor in itself or ten groups deep', () => {
    const s = stack('a g[b h[c]] d');
    // Also below a group, where a press that slips a little must not put it in there.
    for (const down of [0, 0.4, 0.6, 1]) expect(drop(s, ['a'], 'a', down)).toBeNull();
    expect(drop(s, ['a'], 'b', 0.9)).toEqual(['g[a b h[c]] d', '5:1']);
    expect(drop(s, ['d'], 'g', 0.1)).toBeNull();
    for (const row of ['g', 'h', 'c', 'b']) expect(drop(s, ['g'], row, 0.5), row).toBeNull();
    const deep = stack('x g1[g2[g3[g4[g5[g6[g7[g8[g9[g10[a]]]]]]]]]] y[b]');
    expect(drop(deep, ['y'], 'g10', 0.5)).toBeNull();
    expect(drop(deep, ['x'], 'g10', 0.5)?.[1]).toBe('g10');
    expect(dropAt([], [], ['a'], 0, 0)).toBeNull();
  });

  it('goes with what is clipped, and says where it will be clipped', () => {
    const s = stack('a b+c d');
    expect(drop(s, ['d'], 'c', 0.8)).toEqual(['a b+d+c', '2:0+']);
    expect(drop(s, ['b'], 'd', 0.1)).toEqual(['a d b+c', '0:0']);
    expect(drop(s, ['b'], 'c', 0.5)).toBeNull();
    // Several, from anywhere, stand together after.
    expect(drop(stack('a g[b c] d e'), ['a', 'c', 'e'], 'd', 0.9)).toEqual(['g[b] a c e d', '2:0']);
    expect(drop(stack('a g[b c] d'), ['g', 'c', 'a'], 'd', 0.1)).toEqual(['d a g[b c]', '0:0']);
  });

  it('is for a filter the nearest layer below the gap, with the line where it will stand', () => {
    const s = stack('a+f b+c+f2+d');
    // Of the layers clipped to b, c has one already; the rows are d, f2, c, b, f, a.
    expect(drop(s, ['f'], 'd', 0.2)).toEqual(['a b+c+f2+d+f', '0:0+']);
    expect(drop(s, ['f'], 'd', 0.8)).toEqual(['a b+c+f2+f+d', '1:0+']);
    expect(drop(s, ['f'], 'f2', 0.8)).toEqual(['a b+c+f+f2+d', '2:0+']);
    expect(drop(s, ['f'], 'c', 0.8)).toEqual(['a b+f+c+f2+d', '3:0+']);
    // Below the lowest there is none.
    expect(drop(s, ['f'], 'a', 0.9)).toBeNull();
    expect(drop(stack('a+f g[b] h[]'), ['f'], 'h', 0.5)).toBeNull();
    // At a group's lower end it is only out of that.
    expect(drop(stack('a g[b c+f]'), ['f'], 'b', 0.9)).toEqual(['a+f g[b c]', '4:0+']);
    // One for all below is that wherever it goes, but between clipped layers.
    expect(drop(stack('a b f'), ['f'], 'b', 0.8)).toEqual(['a f b', '2:0']);
    expect(drop(stack('a b+c f'), ['f'], 'c', 0.8)).toEqual(['a b+f+c', '2:0+']);
    const found = dropAt(s, rowsOf(s), ['f'], 200, 30);
    expect([found?.clipped, found?.onClipped, dropAt(s, rowsOf(s), ['f'], 200, 110)?.onClipped]).toEqual([true, true, false]);
  });

  it('is for a layer above the filters of the one below, where the line is then', () => {
    const s = stack('a+f+f2 b c');
    expect(drop(s, ['c'], 'a', 0.1)).toEqual(['a+f+f2 c b', '2:0']);
    expect(drop(s, ['c'], 'f', 0.1)).toEqual(['a+f+f2 c b', '2:0']);
    expect(drop(s, ['c'], 'a', 0.9)).toEqual(['c a+f+f2 b', '5:0']);
    expect(drop(s, ['b'], 'f', 0.5)).toBeNull();
    expect(drop(s, ['a'], 'c', 0.1)).toEqual(['b c a+f+f2', '0:0']);
  });

  it.each([false, true])('is what the line shows, and every place there is has one (filters: %s)', filters => {
    let drops = 0;
    for (const layers of mixed(60, filters)) {
      const rows = rowsOf(layers);
      for (const { id } of rows) {
        const moving = movesWith(layers, [id]), reached = new Set([textOf(layers)]), said = `${id} in ${textOf(layers)}`;
        for (let y = 5; y < rows.length * 40; y += 10) {
          for (let x = 0; x <= 96; x += 12) {
            const found = dropAt(layers, rows, [id], x, y);
            if (!found) continue;
            const after = placeAt(layers, [id], found.place), layer = after.find(l => l.id === id)!;
            reached.add(textOf(after));
            if (isFilter(layer) && baseOf(layers, id)) expect(baseOf(after, id), said).not.toBeNull();
            expect(found.onClipped, said).toBe(baseOf(after, id)?.clipped === true);
            expect([found.depth, found.clipped], said).toEqual([depthOf(after, id), !!layer.clipped]);
            if (found.into !== null) {
              expect(layer.parent, said).toBe(found.into);
              continue;
            }
            // Of what is dragged and goes along, the first row is below the one that the line is below.
            const above = rows.filter(row => row.bottom <= found.y && !moving.has(row.id)).at(-1)?.id;
            const now = rowsOf(after).map(row => row.id);
            expect(now[now.findIndex(row => moving.has(row)) - 1], said).toBe(above);
            drops++;
          }
        }
        const open = [null, ...rows.filter(row => { const l = itemOf(layers, row.id)!.layer; return l.kind === 'group' && !l.closed; }).map(row => row.id)];
        for (const parent of open) {
          for (const above of [null, ...layers.filter(l => (l.parent ?? null) === parent).map(l => l.id)]) {
            const place: Place = { parent, above };
            expect(reached, `${said}: ${JSON.stringify(place)}`).toContain(textOf(placeAt(layers, [id], place)));
          }
        }
      }
    }
    expect(drops).toBeGreaterThan(1000);
  });

  it('leaves the buttons for up and down off only where there is no further step', () => {
    for (const layers of [...mixed(200), ...mixed(200, true)]) {
      for (const { id } of layers) {
        for (const up of [true, false]) expect(isAtEnd(layers, id, up), `${id} ${up} in ${textOf(layers)}`).toBe(stepPlace(layers, id, up) === null);
      }
    }
    expect(isAtEnd([], 'a', true)).toBe(true);
  });
});

describe('dragging a row', () => {
  /** A list 40 px a row, of which `height` shows, at the top left of the window. */
  function setUp(text: string, { height = 1000, closed = [] as string[], marked = [] as string[] } = {}) {
    let layers: Layer[] = stack(text, closed);
    const list = document.createElement('div'), captured: number[] = [];
    let scrollTop = 0;
    const rows = () => rowsOf(layers);
    Object.defineProperties(list, {
      clientHeight: { get: () => height }, scrollHeight: { get: () => rows().length * 40 },
      scrollTop: { get: () => scrollTop, set: v => { scrollTop = Math.max(0, Math.min(v, rows().length * 40 - height)); } },
      setPointerCapture: { value: (id: number) => captured.push(id) }, hasPointerCapture: { value: (id: number) => captured.includes(id) },
      releasePointerCapture: { value: (id: number) => captured.splice(captured.indexOf(id), 1) },
      getBoundingClientRect: { value: () => ({ top: 0, bottom: height }) },
    });
    const draw = () => list.replaceChildren(...rows().map(({ id, top, bottom, picture }) => {
      const row = document.createElement('div');
      row.className = 'layer-row';
      row.dataset.layerId = id;
      row.innerHTML = '<span class="layer-pic"></span><button class="layer-name"></button><button class="eye"></button><input type="range">';
      row.getBoundingClientRect = () => ({ top: top - scrollTop, bottom: bottom - scrollTop }) as DOMRect;
      row.firstElementChild!.getBoundingClientRect = () => ({ left: picture }) as DOMRect;
      return row;
    }));
    draw();
    document.body.append(list);
    const dropped = vi.fn(), openGroup = vi.fn((id: string) => {
      layers = layers.map(l => (l.id === id ? { ...l, closed: undefined } as Layer : l));
      draw();
    });
    const drag = new LayerDrag({
      layers: () => layers, list: () => list, idsFor: id => (marked.includes(id) ? marked : [id]), dropLayers: dropped, openGroup, requestUpdate: () => {},
    });
    const send = (type: string, target: Element, init: Record<string, unknown>) => {
      const e = new MouseEvent(type, { bubbles: true, composed: true, cancelable: true, ...init });
      for (const [key, value] of Object.entries({ pointerId: 1, pointerType: 'mouse', ...init })) if (!(key in MouseEvent.prototype)) Object.defineProperty(e, key, { value });
      target.dispatchEvent(e);
      return e;
    };
    list.addEventListener('pointerdown', drag.onPointerDown);
    list.addEventListener('pointermove', drag.onPointerMove);
    list.addEventListener('pointerup', drag.onPointerUp);
    list.addEventListener('pointercancel', drag.onPointerCancel);
    list.addEventListener('click', drag.onClick, true);
    list.addEventListener('touchmove', drag.onTouchMove);
    const row = (id: string) => list.querySelector<HTMLElement>(`[data-layer-id="${id}"]`)!;
    const pointer = (pointerType: string) => ({
      down: (id: string, y: number, on: string | null = null, more = {}) => send('pointerdown', on ? row(id).querySelector(on)! : row(id), { clientX: 200, clientY: y, buttons: 1, pointerType, ...more }),
      move: (y: number, x = 200, more = {}) => send('pointermove', list, { clientX: x, clientY: y, buttons: 1, pointerType, ...more }),
      up: (y: number, x = 200) => send('pointerup', list, { clientX: x, clientY: y, buttons: 0, pointerType }),
      cancel: () => send('pointercancel', list, { pointerType }),
    });
    return {
      drag, list, dropped, openGroup, captured, row, send, mouse: pointer('mouse'), touch: pointer('touch'), pen: pointer('pen'),
      touchMove: () => send('touchmove', list, {}).defaultPrevented, setLayers: (next: Layer[]) => { layers = next; draw(); },
    };
  }

  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'] }); });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  });

  it('moves it with the mouse, once that has gone a little way, to where the line was', () => {
    const s = setUp('a b c');
    s.mouse.down('c', 10);
    s.mouse.move(13);
    expect(s.drag.moving).toBeNull();
    s.mouse.move(60);
    expect([[...s.drag.moving!], s.drag.lifted, s.captured]).toEqual([['c'], false, [1]]);
    s.mouse.move(110);
    expect(s.drag.drop).toMatchObject({ y: 120, depth: 0, into: null });
    s.mouse.up(110);
    expect(s.dropped.mock.calls).toEqual([[['c'], { parent: null, above: null }]]);
    expect([s.drag.moving, s.drag.drop, s.captured]).toEqual([null, null, []]);
  });

  it('drags by the name, which is a button, but by no control', () => {
    const s = setUp('a b c');
    for (const [on, drags] of [['.eye', false], ['input', false], ['.layer-name', true], [null, true]] as const) {
      s.mouse.down('c', 10, on);
      s.mouse.move(110);
      expect(!!s.drag.moving, String(on)).toBe(drags);
      s.drag.cancel();
    }
    // Nor with another button, or one that was let go of elsewhere.
    s.mouse.down('c', 10, null, { button: 2 });
    s.mouse.move(110);
    expect(s.drag.moving).toBeNull();
    s.mouse.down('c', 10);
    s.mouse.move(110, 200, { buttons: 0 });
    s.mouse.move(112);
    expect(s.drag.moving).toBeNull();
    expect(s.dropped).not.toHaveBeenCalled();
  });

  it('keeps the click at its end from choosing a row, but no other', () => {
    const s = setUp('a b c'), clicked = vi.fn();
    s.list.addEventListener('click', clicked);
    const click = (detail: number) => s.send('click', s.row('b'), { detail });
    s.mouse.down('c', 10);
    s.mouse.move(110);
    s.mouse.up(110);
    click(1);
    expect(clicked).not.toHaveBeenCalled();
    click(1);
    expect(clicked).toHaveBeenCalledTimes(1);
    // Nor is one by key, without any press before it.
    s.mouse.down('c', 10);
    s.mouse.move(110);
    s.mouse.up(110);
    click(0);
    expect(clicked).toHaveBeenCalledTimes(2);
    s.mouse.down('c', 10);
    s.mouse.up(10);
    click(1);
    expect(clicked).toHaveBeenCalledTimes(3);
  });

  it('takes along all that are marked with it', () => {
    const s = setUp('a b g[c]+d e', { marked: ['a', 'g'] });
    s.mouse.down('g', 90);
    s.mouse.move(2);
    expect([...s.drag.moving!].sort()).toEqual(['a', 'c', 'd', 'g']);
    s.mouse.up(2);
    expect(s.dropped).toHaveBeenLastCalledWith(['a', 'g'], { parent: null, above: 'e' });
    // Another row goes alone.
    s.mouse.down('b', 170);
    s.mouse.move(2);
    s.mouse.up(2);
    expect(s.dropped).toHaveBeenLastCalledWith(['b'], { parent: null, above: 'e' });
  });

  it('is at once by touch where the whole list shows, and a swipe where it doesn\'t', () => {
    const fits = setUp('a b c');
    fits.touch.down('c', 10);
    fits.touch.move(60);
    expect(!!fits.drag.moving).toBe(true);
    expect(fits.touchMove()).toBe(true);

    for (const by of ['touch', 'pen'] as const) {
      const s = setUp('a b c d e f', { height: 100 });
      s[by].down('f', 10);
      s[by].move(30);
      vi.advanceTimersByTime(1000);
      s[by].move(80);
      expect(s.drag.moving).toBeNull();
      expect(s.touchMove()).toBe(false);
      s[by].up(80);
      expect(s.dropped).not.toHaveBeenCalled();
    }
    // The mouse has a wheel for that.
    const s = setUp('a b c d e f', { height: 100 });
    s.mouse.down('f', 10);
    s.mouse.move(30);
    expect(!!s.drag.moving).toBe(true);
  });

  it('picks a row up that a finger holds, and then the list no longer scrolls with it', () => {
    const vibrate = vi.fn(), s = setUp('a b c d e f', { height: 200 });
    vi.stubGlobal('navigator', { ...navigator, vibrate });
    s.touch.down('f', 10);
    s.touch.move(14);
    vi.advanceTimersByTime(299);
    expect([s.drag.moving, s.touchMove()]).toEqual([null, false]);
    vi.advanceTimersByTime(1);
    expect([[...s.drag.moving!], s.drag.lifted, s.touchMove()]).toEqual([['f'], true, true]);
    expect(vibrate).toHaveBeenCalledTimes(1);
    s.touch.move(110);
    s.touch.up(110);
    expect(s.dropped.mock.calls).toEqual([[['f'], { parent: null, above: 'c' }]]);
    expect([s.drag.lifted, s.touchMove()]).toEqual([false, false]);
    // Let go of before that it is a tap.
    s.touch.down('f', 10);
    s.touch.up(10);
    vi.advanceTimersByTime(1000);
    expect(s.drag.moving).toBeNull();
  });

  it('puts the row back if the browser takes the touch away', () => {
    const s = setUp('a b c d e f', { height: 200 });
    s.touch.down('f', 10);
    vi.advanceTimersByTime(300);
    s.touch.move(110);
    expect(s.drag.drop).not.toBeNull();
    s.touch.cancel();
    expect([s.drag.moving, s.drag.drop, s.touchMove()]).toEqual([null, null, false]);
    s.touch.up(110);
    expect(s.dropped).not.toHaveBeenCalled();
    // While it was only waiting, too.
    s.touch.down('f', 10);
    s.touch.cancel();
    vi.advanceTimersByTime(1000);
    expect(s.drag.moving).toBeNull();
  });

  it('opens a closed group that it stays over for a while, and goes on into it', () => {
    const s = setUp('a g[b] c', { closed: ['g'] });
    s.mouse.down('c', 10);
    s.mouse.move(60);
    vi.advanceTimersByTime(400);
    s.mouse.move(100);
    vi.advanceTimersByTime(1000);
    expect(s.openGroup).not.toHaveBeenCalled();
    s.mouse.move(60);
    vi.advanceTimersByTime(300);
    s.mouse.move(62);
    vi.advanceTimersByTime(299);
    expect(s.openGroup).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(s.openGroup.mock.calls).toEqual([['g']]);
    s.mouse.up(118);
    expect(s.dropped).toHaveBeenLastCalledWith(['c'], { parent: 'g', above: null });
    // Not once it is over.
    s.setLayers(stack('a g[b] c', ['g']));
    s.mouse.down('c', 10);
    s.mouse.move(60);
    s.mouse.up(60);
    vi.advanceTimersByTime(1000);
    expect(s.openGroup).toHaveBeenCalledTimes(1);
  });

  it('scrolls near the ends of the list, with the line going on to what comes', () => {
    const s = setUp('a b c d e f g h i j', { height: 200 });
    s.mouse.down('j', 10);
    s.mouse.move(195);
    expect(s.drag.drop!.place).toEqual({ parent: null, above: 'e' });
    vi.advanceTimersByTime(2000);
    expect(s.list.scrollTop).toBe(200);
    expect(s.drag.drop!.place).toEqual({ parent: null, above: null });
    s.mouse.move(100);
    vi.advanceTimersByTime(500);
    expect(s.list.scrollTop).toBe(200);
    s.mouse.move(5);
    vi.advanceTimersByTime(2000);
    expect(s.list.scrollTop).toBe(0);
    s.drag.cancel();
    s.mouse.move(195);
    vi.advanceTimersByTime(500);
    expect(s.list.scrollTop).toBe(0);
  });

  it('ends without a word where what is dragged is gone, and leaves other pointers alone', () => {
    const s = setUp('a b c');
    s.mouse.down('c', 10);
    s.mouse.move(110);
    s.touch.move(10, 200, { pointerId: 2 });
    expect(s.drag.drop!.y).toBe(120);
    s.touch.down('a', 90, null, { pointerId: 2 });
    expect(!!s.drag.moving).toBe(true);
    s.setLayers(stack('a b'));
    s.drag.aim();
    expect(s.drag.moving).toBeNull();
    s.mouse.up(110);
    expect(s.dropped).not.toHaveBeenCalled();
  });
});
