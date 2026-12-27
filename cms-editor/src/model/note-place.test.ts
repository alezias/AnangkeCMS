import { describe, expect, it } from 'vitest';
import { notePlaceOf } from './note-place.ts';

const BOX = { width: 800, height: 600 };
const NOTE = { width: 160, height: 30 };

describe('notePlaceOf', () => {
  it.each([
    [
      'under the click, the arrow on it',
      { x: 400, y: 300 },
      { left: 386, top: 312, arrow: 14, side: 'below' },
    ],
    [
      'at the corner, for a click with no place',
      { x: 0, y: 0 },
      { left: 0, top: 12, arrow: 8, side: 'below' },
    ],
    [
      'inside the right side, the arrow still on the click',
      { x: 790, y: 300 },
      { left: 640, top: 312, arrow: 150, side: 'below' },
    ],
    [
      'under a click that just leaves room',
      { x: 400, y: 558 },
      { left: 386, top: 570, arrow: 14, side: 'below' },
    ],
    [
      'over a click that leaves none',
      { x: 400, y: 559 },
      { left: 386, top: 517, arrow: 14, side: 'above' },
    ],
  ])('goes %s', (_name, point, place) => {
    expect(notePlaceOf(point, BOX, NOTE)).toStrictEqual(place);
  });

  it('starts at the top of a short frame when a click half way down leaves room neither way', () => {
    const place = notePlaceOf(
      { x: 400, y: 150 },
      { width: 800, height: 300 },
      { width: 160, height: 280 },
    );
    expect(place).toStrictEqual({
      left: 386,
      top: 0,
      arrow: 14,
      side: 'above',
    });
  });
});
