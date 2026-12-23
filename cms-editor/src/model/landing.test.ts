import { describe, expect, it } from 'vitest';
import {
  BAND_BOTTOM,
  BAND_TOP,
  fitsBand,
  landingShift,
  pageFollows,
} from './landing.ts';

// A view 1000 high at the top of the window: its band is 150 to 750, 600 high.
const VIEW = { top: 0, height: 1000 };

describe('the comfort band', () => {
  it('runs from 15 % to 75 % of the visible height', () => {
    expect(BAND_TOP).toBe(0.15);
    expect(BAND_BOTTOM).toBe(0.75);
  });
});

describe('fitsBand', () => {
  it('takes a target up to the height of the band, wherever it is', () => {
    expect(fitsBand({ top: 5000, height: 599 }, VIEW)).toBe(true);
    expect(fitsBand({ top: 5000, height: 600 }, VIEW)).toBe(true);
    expect(fitsBand({ top: 150, height: 601 }, VIEW)).toBe(false);
  });
});

describe('landingShift', () => {
  it('moves nothing for a target fully inside the band', () => {
    expect(landingShift({ top: 300, height: 100 }, VIEW)).toBe(0);
  });

  it('moves nothing for a target that touches both edges of the band', () => {
    expect(landingShift({ top: 150, height: 600 }, VIEW)).toBe(0);
    expect(landingShift({ top: 150, height: 100 }, VIEW)).toBe(0);
    expect(landingShift({ top: 650, height: 100 }, VIEW)).toBe(0);
  });

  it('centers a shorter target that is below the band', () => {
    // Centered: its top at 150 + (600 - 100) / 2 = 400, so the content moves up by 1600.
    expect(landingShift({ top: 2000, height: 100 }, VIEW)).toBe(1600);
  });

  it('centers a shorter target that is above the band', () => {
    expect(landingShift({ top: -500, height: 100 }, VIEW)).toBe(-900);
  });

  it('centers a target that sticks out of the band by a pixel', () => {
    expect(landingShift({ top: 149, height: 100 }, VIEW)).toBe(149 - 400);
    expect(landingShift({ top: 651, height: 100 }, VIEW)).toBe(651 - 400);
  });

  it('puts the top of a taller target at the start of the band', () => {
    expect(landingShift({ top: 2000, height: 900 }, VIEW)).toBe(1850);
    expect(landingShift({ top: -300, height: 900 }, VIEW)).toBe(-450);
  });

  it('moves nothing for a taller target whose top is already at the start of the band', () => {
    expect(landingShift({ top: 150, height: 900 }, VIEW)).toBe(0);
  });

  it('puts a target that is exactly as tall as the band at the band', () => {
    expect(landingShift({ top: 500, height: 600 }, VIEW)).toBe(350);
  });

  it('measures the band from the top of the view, not from the window', () => {
    const view = { top: 200, height: 400 };
    // Band: 260 to 500. A target of 40 high is centered with its top at 360.
    expect(landingShift({ top: 300, height: 40 }, view)).toBe(0);
    expect(landingShift({ top: 1000, height: 40 }, view)).toBe(640);
  });

  it('moves nothing where nothing is measured', () => {
    expect(landingShift({ top: 0, height: 0 }, { top: 0, height: 0 })).toBe(0);
  });
});

describe('pageFollows', () => {
  it('asks the page to move only for what the user did in the form', () => {
    expect(pageFollows('form')).toBe(true);
    expect(pageFollows('page')).toBe(false);
    expect(pageFollows('navigation')).toBe(false);
  });
});
