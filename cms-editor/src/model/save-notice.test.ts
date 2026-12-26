import { describe, expect, it } from 'vitest';
import { type SaveNoticeInput, saveNoticeOf } from './save-notice.ts';

const NONE: SaveNoticeInput = {
  error: false,
  conflict: false,
  undo: false,
  feedback: false,
  busy: false,
  unsaved: false,
  restoring: false,
  published: false,
};

describe('saveNoticeOf', () => {
  it('draws nothing when no notice applies', () => {
    expect(saveNoticeOf(NONE)).toBeUndefined();
  });

  it.each([
    ['unsaved', 'unsaved'],
    ['restoring', 'restoring'],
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
      undo: false,
      feedback: true,
      busy: false,
      unsaved: true,
      restoring: true,
      published: true,
    };
    expect(saveNoticeOf(everything)).toBeUndefined();
    expect(
      saveNoticeOf({ ...NONE, error: true, unsaved: true }),
    ).toBeUndefined();
  });

  it('draws the Undo over an error, because a discard after the error is the newer event', () => {
    expect(saveNoticeOf({ ...NONE, error: true, undo: true })).toBe('feedback');
    expect(
      saveNoticeOf({
        ...NONE,
        error: true,
        undo: true,
        feedback: true,
        unsaved: true,
      }),
    ).toBe('feedback');
  });

  it('keeps a conflict above the Undo, and the Undo above the other notices', () => {
    expect(
      saveNoticeOf({ ...NONE, error: true, conflict: true, undo: true }),
    ).toBe('conflict');
    expect(
      saveNoticeOf({
        ...NONE,
        restoring: true,
        unsaved: true,
        undo: true,
      }),
    ).toBe('feedback');
  });

  it('draws a conflict before the feedback, the unsaved change', () => {
    expect(
      saveNoticeOf({
        ...NONE,
        conflict: true,
        feedback: true,
        unsaved: true,
      }),
    ).toBe('conflict');
  });

  it('draws the feedback before the unsaved change', () => {
    expect(saveNoticeOf({ ...NONE, feedback: true, unsaved: true })).toBe(
      'feedback',
    );
  });

  it('draws nothing while a request is busy, unless there is feedback to show', () => {
    expect(
      saveNoticeOf({ ...NONE, busy: true, unsaved: true }),
    ).toBeUndefined();
    expect(saveNoticeOf({ ...NONE, busy: true, feedback: true })).toBe(
      'feedback',
    );
  });

  it('draws what the last publish said alone, when no other notice applies', () => {
    expect(saveNoticeOf({ ...NONE, published: true })).toBe('published');
  });

  it('lets every other notice take the place of what the last publish said', () => {
    expect(saveNoticeOf({ ...NONE, published: true, undo: true })).toBe(
      'feedback',
    );
    expect(saveNoticeOf({ ...NONE, published: true, feedback: true })).toBe(
      'feedback',
    );
    expect(saveNoticeOf({ ...NONE, published: true, unsaved: true })).toBe(
      'unsaved',
    );
    expect(saveNoticeOf({ ...NONE, published: true, restoring: true })).toBe(
      'restoring',
    );
    expect(saveNoticeOf({ ...NONE, published: true, conflict: true })).toBe(
      'conflict',
    );
  });

  it('gives what the last publish said no place while an error or a busy request is there', () => {
    expect(
      saveNoticeOf({ ...NONE, published: true, error: true }),
    ).toBeUndefined();
    expect(
      saveNoticeOf({ ...NONE, published: true, busy: true }),
    ).toBeUndefined();
  });

  it('draws the restoring hint before the unsaved change, which waits for it', () => {
    expect(saveNoticeOf({ ...NONE, unsaved: true, restoring: true })).toBe(
      'restoring',
    );
  });
});
