// The questions a drawer asks before it undoes saved changes. Each says what will happen, and when the documents also have
// unsaved changes, that those go too. The texts are the strings of the page's language; this module only picks them.

import type { ChangedDocument } from 'cms-contract';
import type { Strings } from '../strings/strings.ts';

/** The question before one saved change is undone: a created document is removed, a deleted one comes back, and a changed one
 *  goes back to its published version. `unsaved` is true when the document also has unsaved changes. */
export function undoQuestionOf(
  change: ChangedDocument,
  name: string,
  unsaved: boolean,
  strings: Strings,
): string {
  const question =
    change.status === 'created'
      ? strings.askUndoNew(name)
      : change.status === 'deleted'
        ? strings.askUndoDeleted(name)
        : strings.askUndoChanged(name);
  return unsaved ? `${question} ${strings.undoUnsavedLostOne}` : question;
}

/** The question before all saved changes are undone: by the number of documents, and when any of them also has unsaved
 *  changes, the sentence about them. The sentence's "its" or "their" follows the number of documents the question names, not
 *  the number of them that are unsaved. */
export function undoAllQuestionOf(
  count: number,
  unsavedCount: number,
  strings: Strings,
): string {
  const question = strings.askUndoAll(count);
  if (unsavedCount === 0) return question;
  return `${question} ${count === 1 ? strings.undoUnsavedLostOne : strings.undoUnsavedLostMany}`;
}
