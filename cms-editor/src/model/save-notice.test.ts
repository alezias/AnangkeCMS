import { describe, expect, it } from 'vitest';
import { type SaveNoticeInput, saveNoticeOf } from './save-notice.ts';

const NONE: SaveNoticeInput = {
  error: false,
  conflict: false,
  feedback: false,
  busy: false,
  unsaved: false,
  restoring: false,
  discard: false,
};

describe('saveNoticeOf', () => {
  it('draws nothing when no notice applies', () => {
    expect(saveNoticeOf(NONE)).toBeUndefined();
  });

  it.each([
    ['unsaved', 'unsaved'],
    ['restoring', 'restoring'],
    ['discard', 'discard'],
  ] as const)(
    'draws the %s notice alone when it is the only one',
    (flag, notice) => {
      expect(saveNoticeOf({ ...NONE, [flag]: true })).toBe(notice);
    },
  );

  it('gives an error the place of every notice, so no line is added to it', () => {
    const everything: SaveNoticeInput = {
      error: true,
      conflict: true,
      feedback: true,
      busy: false,
      unsaved: true,
      restoring: true,
      discard: true,
    };
    expect(saveNoticeOf(everything)).toBeUndefined();
    expect(
      saveNoticeOf({ ...NONE, error: true, unsaved: true }),
    ).toBeUndefined();
  });

  it('draws a conflict before the feedback, the unsaved change and the discard reason', () => {
    expect(
      saveNoticeOf({
        ...NONE,
        conflict: true,
        feedback: true,
        unsaved: true,
        discard: true,
      }),
    ).toBe('conflict');
  });

  it('draws the feedback before the unsaved change and the discard reason', () => {
    expect(
      saveNoticeOf({ ...NONE, feedback: true, unsaved: true, discard: true }),
    ).toBe('feedback');
  });

  it('draws nothing while a request is busy, unless there is feedback to show', () => {
    expect(
      saveNoticeOf({ ...NONE, busy: true, unsaved: true, discard: true }),
    ).toBeUndefined();
    expect(saveNoticeOf({ ...NONE, busy: true, feedback: true })).toBe(
      'feedback',
    );
  });

  it('draws the unsaved change before the restoring hint and the discard reason', () => {
    expect(
      saveNoticeOf({ ...NONE, unsaved: true, restoring: true, discard: true }),
    ).toBe('unsaved');
  });

  it('draws the restoring hint before the discard reason', () => {
    expect(saveNoticeOf({ ...NONE, restoring: true, discard: true })).toBe(
      'restoring',
    );
  });
});
