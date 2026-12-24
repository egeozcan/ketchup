import { describe, expect, it } from 'vitest';
import { nudgeForKey, selectionCommandForKey } from '../src/components/selection-commands.ts';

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

  it('nudge by one pixel, with Shift by ten', () => {
    expect(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].map(name => nudgeForKey(key(name))))
      .toEqual([{ x: -1, y: 0 }, { x: 1, y: 0 }, { x: 0, y: -1 }, { x: 0, y: 1 }]);
    expect(nudgeForKey(key('ArrowUp', { shiftKey: true }))).toEqual({ x: 0, y: -10 });
    expect(nudgeForKey(key('ArrowUp', { ctrlKey: true }))).toBeUndefined();
    expect(nudgeForKey(key('ArrowUp', { altKey: true }))).toBeUndefined();
    expect(nudgeForKey(key('Home'))).toBeUndefined();
  });
});
