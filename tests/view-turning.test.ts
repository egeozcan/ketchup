import { describe, expect, it } from 'vitest';
import { viewCommandForKey } from '../src/components/view-commands.ts';
import { DragTurn, FingerTurn, caught, degreesText, nextStep, typedAngle, viewText } from '../src/utils/view-turning.ts';

// What two fingers, a drag, the keys and the angle field turn the view by.

const about = (x: number, y: number, r: number, degrees: number) => ({ x: x + r * Math.cos(degrees * Math.PI / 180), y: y + r * Math.sin(degrees * Math.PI / 180) });
/** Two fingers so far apart that go round by `degrees` in a hundred steps: how far they had gone when the view began to turn, and its angle at the end. */
function fingers(apart: number, degrees: number, angle = 0) {
  const at = (by: number) => [about(300, 200, apart / 2, 180 + by), about(300, 200, apart / 2, by)] as const;
  const turn = new FingerTurn(...at(0), { angle });
  let begun: number | null = null, now: number | null = null;
  for (let i = 1; i <= 100; i++) {
    now = turn.to(...at(degrees * i / 100));
    if (now !== null) begun ??= degrees * i / 100;
  }
  return { begun, now };
}
const beginsAt = (at: number | null, degrees: number) => {
  expect(at).toBeGreaterThan(degrees - 0.01);
  expect(at).toBeLessThan(degrees + 0.55);
};

describe('two fingers', () => {
  it.each([[100, 32.1], [200, 16.05], [300, 10.7], [600, 10]])('%i px apart turn the view once they went %f° round', (apart, begins) => {
    beginsAt(fingers(apart, 50).begun, begins);
    beginsAt(-fingers(apart, -50).begun!, begins);
  });

  it('turn it from there, so that nothing jumps', () => {
    const from = (angle: number, apart: number, degrees: number) => {
      const { begun, now } = fingers(apart, degrees, angle);
      return { now, unsnapped: angle + degrees - begun! };
    };
    // Within 5° of upright the page lies there.
    expect(fingers(200, 16).now).toBeNull();
    expect(from(0, 200, 21).now).toBe(0);
    for (const degrees of [25, 47, -47]) {
      const { now, unsnapped } = from(0, 200, degrees);
      expect(now).toBeCloseTo(unsnapped, 9);
    }
    // From -30° over a quarter turn, and from 100° round to the other side.
    expect(from(-30, 300, 122).now).toBe(90);
    const round = from(100, 300, 165);
    expect(round.now).toBeCloseTo(round.unsnapped - 360, 9);
  });

  it('need less where the page lies at an angle of its own, but not at a quarter turn', () => {
    beginsAt(fingers(300, 20, 30).begun, 4);
    beginsAt(fingers(100, 20, 30).begun, 11.46);
    for (const quarter of [90, 180, -90]) beginsAt(fingers(300, 20, quarter).begun, 10.7);
  });

  it('go by the least distance they had, and not by a turn that they took back', () => {
    const p = { x: 0, y: 0 }, turn = new FingerTurn(p, { x: 300, y: 0 }, { angle: 0 });
    // They come together to 60 px, and go apart again: a pinch that isn't quite straight.
    expect(turn.to(p, about(0, 0, 60, 9))).toBeNull();
    expect(turn.to(p, about(0, 0, 300, 15))).toBeNull();
    expect(turn.to(p, about(0, 0, 300, -15))).toBeNull();
    expect(turn.to(p, about(0, 0, 300, 50))).toBeNull();
    expect(turn.to(p, about(0, 0, 300, 54))).toBe(0);
    expect(turn.to(p, about(0, 0, 300, 74))).toBeCloseTo(20);
  });
});

describe('a drag about the middle', () => {
  const middle = { x: 200, y: 100 };
  it('turns the page by the way the pointer goes round, any number of times', () => {
    const drag = new DragTurn(middle, about(200, 100, 90, 40), { angle: 15 });
    expect(drag.to(about(200, 100, 90, 40))).toBe(15);
    expect(drag.to(about(200, 100, 50, 80))).toBeCloseTo(55);
    expect(drag.to(about(200, 100, 50, 118))).toBe(90);
    expect(drag.to(about(200, 100, 50, 260))).toBeCloseTo(-125);
    expect(drag.to(about(200, 100, 50, 0))).toBeCloseTo(-25);
    expect(drag.to(about(200, 100, 50, 23))).toBe(0);
  });

  it('waits near the middle, and goes on from where the pointer comes out', () => {
    const drag = new DragTurn(middle, middle, { angle: 0 });
    expect(drag.to(about(200, 100, 23, 90))).toBe(0);
    expect(drag.to(about(200, 100, 60, 90))).toBe(0);
    expect(drag.to(about(200, 100, 60, 120))).toBeCloseTo(30);
    expect(drag.to(about(200, 100, 5, 0))).toBeCloseTo(30);
    expect(drag.to(about(200, 100, 60, -60))).toBeCloseTo(30);
    expect(drag.to(about(200, 100, 60, -50))).toBeCloseTo(40);
  });
});

it('goes to the next multiple of 15° each way', () => {
  expect([0, 7, 15, 14.9999999, 172, 180, -180, -15].map(a => nextStep(a, 1))).toEqual([15, 15, 30, 30, 180, -165, -165, 0]);
  expect([0, 7, 15, 15.0000001, -172, 180, -165].map(a => nextStep(a, -1))).toEqual([-15, 0, 0, 0, 180, 165, 180]);
});

it('catches upright and the quarter turns within 5°', () => {
  expect([4.9, -5, 5.1, 86, 95.1, 176, -176, -94].map(caught)).toEqual([0, 0, 5.1, 90, 95.1, 180, 180, -90]);
});

it('says angles as they are read, and never 0° of a page that is turned', () => {
  expect([17, 17.4, -16.6, 0, 0.3, -0.02, 0.02, 179.7].map(a => degreesText(a))).toEqual(['17°', '17°', '−17°', '0°', '0.3°', '−0.1°', '0.1°', '180°']);
  expect([17, 17.44, -16.6, 0].map(a => degreesText(a, true))).toEqual(['17°', '17.4°', '−16.6°', '0°']);
  expect(viewText({ angle: 0, mirrored: false })).toBe('View upright');
  expect(viewText({ angle: 0, mirrored: true })).toBe('View mirrored');
  expect(viewText({ angle: -15, mirrored: false })).toBe('View turned by −15°');
  expect(viewText({ angle: 90, mirrored: true })).toBe('View mirrored and turned by 90°');
});

it('reads angles as people type them', () => {
  expect(['17', ' 17° ', '−17.25', '-3,5', '270', '-180', '1e3', '', '°', 'north', '1 7'].map(typedAngle))
    .toEqual([17, 17, -17.2, -3.5, -90, 180, -80, null, null, null, null]);
});

it('has its keys by their place, whatever a layout prints on them, and leaves the browser its tabs', () => {
  const key = (code: string, key: string, more: KeyboardEventInit = {}) => viewCommandForKey(new KeyboardEvent('keydown', { code, key, ...more }));
  expect([key('Digit4', '4'), key('Digit5', '5'), key('Digit6', '6'), key('KeyN', 'n')]).toEqual(['turn-left', 'upright', 'turn-right', 'mirror']);
  // French: digits only with Shift, and what the key gives without it.
  expect([key('Digit4', '\''), key('Digit4', '4', { shiftKey: true }), key('Numpad6', '6')]).toEqual(['turn-left', 'turn-left', 'turn-right']);
  expect([key('Digit4', '$', { shiftKey: true }), key('KeyN', 'N', { shiftKey: true }), key('Digit7', '7')]).toEqual([undefined, undefined, undefined]);
  for (const held of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) expect([key('Digit5', '5', held), key('KeyN', 'n', held)]).toEqual([undefined, undefined]);
});
