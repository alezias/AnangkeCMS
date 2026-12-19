import { describe, expect, it } from 'vitest';
import { previewBoxOf } from './preview-fit.ts';

describe('the preview box', () => {
  it('shows the frame at its real size when it is not wider than the pane', () => {
    expect(previewBoxOf(768, true, { width: 992, height: 600 })).toStrictEqual({
      scale: 1,
      frameWidth: 768,
      frameHeight: 600,
      boxWidth: 768,
      boxHeight: 600,
    });
  });

  it('never scales up: a pane exactly as wide as the frame keeps scale 1', () => {
    const box = previewBoxOf(1024, true, { width: 1024, height: 500 });
    expect(box.scale).toBe(1);
    expect(box.boxWidth).toBe(1024);
  });

  it('scales a wider frame down to the pane, and makes it tall enough to fill the pane after scaling', () => {
    const box = previewBoxOf(1024, true, { width: 512, height: 400 });
    expect(box).toStrictEqual({
      scale: 0.5,
      frameWidth: 1024,
      frameHeight: 800,
      boxWidth: 512,
      boxHeight: 400,
    });
  });

  it('keeps the box inside a pane of a fractional width', () => {
    const box = previewBoxOf(768, true, { width: 500.9, height: 300 });
    expect(box.boxWidth).toBe(500);
    expect(box.scale).toBe(500 / 768);
    expect(box.frameHeight).toBe(300 / (500 / 768));
  });

  it('shows the real size when Fit is off, however narrow the pane is', () => {
    expect(
      previewBoxOf(1024, false, { width: 300, height: 400 }),
    ).toStrictEqual({
      scale: 1,
      frameWidth: 1024,
      frameHeight: 400,
      boxWidth: 1024,
      boxHeight: 400,
    });
  });

  it.each([0, 0.5])(
    'does not scale a pane that is not measured yet (width %s)',
    (width) => {
      const box = previewBoxOf(1024, true, { width, height: 0 });
      expect(box.scale).toBe(1);
      expect(box.boxWidth).toBe(1024);
    },
  );

  it('scales a mobile frame never: 390 px fits any pane of 390 px or more', () => {
    expect(previewBoxOf(390, true, { width: 390, height: 100 }).scale).toBe(1);
    expect(previewBoxOf(390, true, { width: 320, height: 100 }).scale).toBe(
      320 / 390,
    );
  });
});
