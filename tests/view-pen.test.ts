import { describe, expect, it } from 'vitest';
import { penOnPage, pointerTilt } from '../src/utils/pointer-pressure.ts';
import { asSeen } from '../src/utils/view.ts';

const rad = Math.PI / 180;

/** How the pen leans over the page, worked out from where it stands in the room. */
const onPageByAzimuth = (altitude: number, azimuth: number, angle: number, mirrored: boolean) => {
  const turned = azimuth - angle;
  return pointerTilt({ pointerType: 'pen', altitudeAngle: altitude * rad, azimuthAngle: (mirrored ? 180 - turned : turned) * rad });
};

describe('a pen in a view that is turned or mirrored', () => {
  it('leans over the page as it does over the screen, turned back, at any angle', () => {
    for (const mirrored of [false, true]) for (const [altitude, azimuth] of [[30, 0], [60, 45], [45, 200], [20, 290], [80, 133]]) {
      const input = { pointerType: 'pen', altitudeAngle: altitude * rad, azimuthAngle: azimuth * rad };
      for (let angle = -179; angle <= 180; angle += 1) {
        const expected = onPageByAzimuth(altitude, azimuth, angle, mirrored);
        // From the angles themselves and from the tilts most browsers give.
        for (const from of [input, { pointerType: 'pen', ...pointerTilt(input) }]) {
          const { tiltX, tiltY } = penOnPage(from, { angle, mirrored });
          expect(tiltX).toBeCloseTo(expected.tiltX, 6);
          expect(tiltY).toBeCloseTo(expected.tiltY, 6);
        }
      }
    }
  });

  it('has its barrel turned on the page by as much less as the page is, and mirrored the other way round', () => {
    const tip = { x: 1, y: 0 }, turn = (p: { x: number; y: number }, degrees: number) =>
      ({ x: p.x * Math.cos(degrees * rad) - p.y * Math.sin(degrees * rad), y: p.x * Math.sin(degrees * rad) + p.y * Math.cos(degrees * rad) });
    for (const mirrored of [false, true]) for (let angle = -175; angle <= 180; angle += 5) for (const barrel of [0, 40, 359]) {
      const { twist } = penOnPage({ pointerType: 'pen', tiltX: 0, tiltY: 0, twist: barrel }, { angle, mirrored });
      expect(twist).toBeGreaterThanOrEqual(0);
      expect(twist).toBeLessThan(360);
      // What it draws looks turned by as much as the hand turned it.
      const seen = asSeen({ angle, mirrored }, turn(tip, twist)), hand = turn({ x: mirrored ? -1 : 1, y: 0 }, barrel);
      expect(seen.x).toBeCloseTo(hand.x, 9);
      expect(seen.y).toBeCloseTo(hand.y, 9);
    }
  });

  it('that lies flat still has a lean, and an upright one none', () => {
    const { tiltX, tiltY } = penOnPage({ pointerType: 'pen', tiltX: 90, tiltY: 0 }, { angle: 90, mirrored: false });
    expect(tiltX).toBeCloseTo(0, 6);
    expect(tiltY).toBeCloseTo(-89.9, 6);
    expect(penOnPage({ pointerType: 'pen', tiltX: 0, tiltY: 0 }, { angle: 17, mirrored: true })).toMatchObject({ tiltX: expect.closeTo(0, 9), tiltY: expect.closeTo(0, 9) });
  });

  it('is what it says upright, as a mouse and a finger are at any angle', () => {
    expect(penOnPage({ pointerType: 'pen', tiltX: 90, tiltY: -12.5, twist: 77 }, { angle: 0, mirrored: false })).toEqual({ tiltX: 90, tiltY: -12.5, twist: 77 });
    for (const pointerType of ['mouse', 'touch']) {
      expect(penOnPage({ pointerType, tiltX: 30, tiltY: 20, twist: 50 }, { angle: 100, mirrored: true })).toEqual({ tiltX: 0, tiltY: 0, twist: 0 });
    }
  });
});
