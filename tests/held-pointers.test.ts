import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HeldPointers } from '../src/utils/held-pointers.ts';

describe('HeldPointers', () => {
  const held = new HeldPointers();
  const send = (type: string, init: { pointerId?: number; pointerType?: string; isPrimary?: boolean; buttons?: number } = {}, target: EventTarget = document.body) => {
    const e = new Event(type, { bubbles: true });
    Object.assign(e, { pointerId: 1, pointerType: 'mouse', isPrimary: true, buttons: type === 'pointerdown' || type === 'pointermove' ? 1 : 0, ...init });
    target.dispatchEvent(e);
  };
  beforeEach(() => held.connect());
  afterEach(() => held.disconnect());

  it('knows of a pointer that is down anywhere on the page, though the press goes no further', () => {
    const slider = document.createElement('input');
    slider.addEventListener('pointerdown', e => e.stopPropagation());
    document.body.append(slider);
    expect(held.any).toBe(false);
    send('pointerdown', {}, slider);
    expect(held.any).toBe(true);
    send('pointermove');
    expect(held.any).toBe(true);
    send('pointerup');
    expect(held.any).toBe(false);
    slider.remove();
  });

  it('counts fingers one by one', () => {
    send('pointerdown', { pointerId: 5, pointerType: 'touch' });
    send('pointerdown', { pointerId: 6, pointerType: 'touch', isPrimary: false });
    send('pointerup', { pointerId: 5, pointerType: 'touch' });
    expect(held.any).toBe(true);
    send('pointercancel', { pointerId: 6, pointerType: 'touch' });
    expect(held.any).toBe(false);
  });

  it('isn\'t left with one whose release nobody saw', () => {
    // A list of the browser\'s own took it: the pointer moves again with no button down.
    send('pointerdown');
    send('pointermove', { buttons: 0 });
    expect(held.any).toBe(false);
    // The first finger of the next touch.
    send('pointerdown', { pointerId: 5, pointerType: 'touch' });
    send('pointerdown', { pointerId: 9, pointerType: 'touch' });
    send('pointerup', { pointerId: 9, pointerType: 'touch' });
    expect(held.any).toBe(false);
    // The window went to the back.
    send('pointerdown');
    window.dispatchEvent(new Event('blur'));
    expect(held.any).toBe(false);
  });

  it('knows for how long none has been down', () => {
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const pressed = new HeldPointers();
    pressed.connect();
    expect(pressed.quietFor).toBe(Infinity);
    send('pointerdown');
    now += 300;
    expect(pressed.quietFor).toBe(0);
    send('pointerup');
    // (A mouse that only moves presses nothing.)
    now += 50;
    send('pointermove', { buttons: 0 });
    expect(pressed.quietFor).toBe(50);
    for (const end of [() => send('pointermove', { buttons: 0 }), () => window.dispatchEvent(new Event('blur')), () => send('pointercancel')]) {
      send('pointerdown');
      now += 200;
      end();
      now += 20;
      expect(pressed.quietFor).toBe(20);
    }
    pressed.disconnect();
    vi.restoreAllMocks();
  });

  it('forgets all, and hears of nothing, once disconnected', () => {
    send('pointerdown');
    held.disconnect();
    expect(held.any).toBe(false);
    send('pointerdown');
    expect(held.any).toBe(false);
  });
});
