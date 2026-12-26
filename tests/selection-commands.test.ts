import { describe, expect, it } from 'vitest';
import { SELECTION_COMMANDS, commandTitle, nudgeForKey, selectionCommandForKey, type SelectionCommand } from '../src/components/selection-commands.ts';
import { uprightView } from '../src/utils/view.ts';

const key = (name: string, held: KeyboardEventInit = {}) => new KeyboardEvent('keydown', { key: name, ...held });

describe('the selection\'s keys', () => {
  it('are Ctrl or Cmd with a letter, and Delete', () => {
    for (const held of [{ ctrlKey: true }, { metaKey: true }]) {
      const command = (name: string) => selectionCommandForKey(key(name, held), false);
      expect(['a', 't', 'c', 'x', 'v', 'd'].map(command)).toEqual(['all', 'transform', 'copy', 'cut', 'paste', 'duplicate']);
      // Not Undo, Redo, Save, nor another program's.
      expect(['z', 'y', 's', 'i', 'Delete', '0'].map(command)).toEqual(Array(6).fill(undefined));
    }
    expect(selectionCommandForKey(key('A', { ctrlKey: true, shiftKey: true }), false)).toBe('layer-pixels');
    expect(['Delete', 'Backspace'].map(name => selectionCommandForKey(key(name), false))).toEqual(['delete', 'delete']);
    expect(selectionCommandForKey(key('c', { ctrlKey: true, altKey: true }), false)).toBeUndefined();
    // With Alt those two fill.
    expect(['Delete', 'Backspace'].map(name => selectionCommandForKey(key(name, { altKey: true }), true))).toEqual(['fill', 'fill']);
    for (const held of ['ctrlKey', 'metaKey', 'shiftKey']) {
      expect(selectionCommandForKey(key('Backspace', { altKey: true, [held]: true }), true)).toBeUndefined();
    }
  });

  it('are Shift+D, back and forth, and Shift+I; without Shift those are other letters', () => {
    expect(selectionCommandForKey(key('D', { shiftKey: true }), true)).toBe('deselect');
    expect(selectionCommandForKey(key('D', { shiftKey: true }), false)).toBe('reselect');
    expect(selectionCommandForKey(key('I', { shiftKey: true }), true)).toBe('invert');
    expect(selectionCommandForKey(key('d'), true)).toBeUndefined();
    expect(selectionCommandForKey(key('i'), true)).toBeUndefined();
    expect(selectionCommandForKey(key('H', { shiftKey: true }), true)).toBeUndefined();
  });

  it('are the ones their buttons name', () => {
    const named = (Object.keys(SELECTION_COMMANDS) as SelectionCommand[]).filter(id => SELECTION_COMMANDS[id].keys);
    for (const id of named) {
      const held = SELECTION_COMMANDS[id].keys!.split('+'), name = held.pop()!;
      const e = key(name, { ctrlKey: held.includes('Ctrl'), shiftKey: held.includes('Shift'), altKey: held.includes('Alt') });
      expect(selectionCommandForKey(e, id === 'deselect')).toBe(id);
      expect(commandTitle(id).endsWith(` (${SELECTION_COMMANDS[id].keys})`)).toBe(true);
    }
    expect((Object.keys(SELECTION_COMMANDS) as SelectionCommand[]).filter(id => !named.includes(id))).toEqual(['move-outline', 'grow', 'shrink', 'soften']);
  });

  it('nudge by one pixel, with Shift by ten', () => {
    const upright = uprightView(1, 0, 0);
    expect(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].map(name => nudgeForKey(key(name), upright)))
      .toEqual([{ x: -1, y: 0 }, { x: 1, y: 0 }, { x: 0, y: -1 }, { x: 0, y: 1 }]);
    expect(nudgeForKey(key('ArrowUp', { shiftKey: true }), upright)).toEqual({ x: 0, y: -10 });
    expect(nudgeForKey(key('ArrowUp', { ctrlKey: true }), upright)).toBeUndefined();
    expect(nudgeForKey(key('ArrowUp', { altKey: true }), upright)).toBeUndefined();
    expect(nudgeForKey(key('Home'), upright)).toBeUndefined();
  });
});
