import type { ChangedDocument } from 'cms-contract';
import { describe, expect, it } from 'vitest';
import { en } from '../strings/en.ts';
import { undoAllQuestionOf, undoQuestionOf } from './undo-question.ts';

const change = (status: ChangedDocument['status']): ChangedDocument => ({
  key: 'blog/menu',
  status,
  baseRevision: status === 'created' ? null : 'r1',
  revision: status === 'deleted' ? null : 'r2',
});

describe('undoQuestionOf', () => {
  it.each([
    [
      'modified',
      'Undo the saved changes in Menu? The published version will come back. This cannot be undone.',
    ],
    [
      'created',
      'Undo the new document Menu? It will be removed. This cannot be undone.',
    ],
    [
      'deleted',
      'Undo the deletion of Menu? The published version will come back.',
    ],
  ] as const)(
    'asks the question of a %s document, by its name',
    (status, text) => {
      expect(undoQuestionOf(change(status), 'Menu', false, en)).toBe(text);
    },
  );

  it('adds the sentence about the unsaved changes that go too', () => {
    expect(undoQuestionOf(change('modified'), 'Menu', true, en)).toBe(
      'Undo the saved changes in Menu? The published version will come back. This cannot be undone. Its unsaved changes will be lost too.',
    );
  });
});

describe('undoAllQuestionOf', () => {
  it('asks for all by their count, with no sentence when none has unsaved changes', () => {
    expect(undoAllQuestionOf(3, 0, en)).toBe(
      'Undo the saved changes in 3 documents? Their published versions will come back. This cannot be undone.',
    );
  });

  it('says the unsaved changes of one document go too, in the singular', () => {
    expect(undoAllQuestionOf(1, 1, en)).toBe(
      'Undo the saved changes in 1 document? Its published version will come back. This cannot be undone. Its unsaved changes will be lost too.',
    );
  });

  it('says the unsaved changes of one document go too, in the plural when the question is about several', () => {
    expect(undoAllQuestionOf(3, 1, en)).toBe(
      'Undo the saved changes in 3 documents? Their published versions will come back. This cannot be undone. Their unsaved changes will be lost too.',
    );
  });

  it('says the unsaved changes of several documents go too, in the plural', () => {
    expect(undoAllQuestionOf(3, 2, en)).toBe(
      'Undo the saved changes in 3 documents? Their published versions will come back. This cannot be undone. Their unsaved changes will be lost too.',
    );
  });
});
