// The one notice the save bar shows under its buttons: the one for the next action, by priority. A pure function: the
// state of the bar goes in, the key of the notice comes out, and the view maps each key to its text. The others stay in the
// page for the screen reader (and for the button's description), but are not drawn.

/** The notice under the buttons: a draft conflict, the line of the preview's update (or of an undo), an unsaved change, a
 *  publish that waits for its drafts to restore, or what the last publish said. */
export type SaveNotice =
  | 'conflict'
  | 'feedback'
  | 'unsaved'
  | 'restoring'
  | 'published';

export interface SaveNoticeInput {
  /** The last action left an error message in the bar. */
  readonly error: boolean;
  /** Publish waits for a draft conflict to be resolved. */
  readonly conflict: boolean;
  /** A discard can be undone. The Undo is newer than an error the last action left, so it is drawn over that error. */
  readonly undo: boolean;
  /** The action line has its text: the preview is updating. */
  readonly feedback: boolean;
  /** Save or Publish is running: its button shows it. */
  readonly busy: boolean;
  /** Publish waits for a save of the unsaved drafts. */
  readonly unsaved: boolean;
  /** Publish waits for the drafts to be restored. */
  readonly restoring: boolean;
  /** The last publish said what it made (or that there was nothing to publish), and no edit or action has ended that. */
  readonly published: boolean;
}

/** The notice to draw, or undefined when none applies. An error message already says what went wrong, so it takes the
 *  place of every notice below it, except an Undo: a discard made after the error is the newer event. A conflict is what
 *  the user must resolve before anything else. What a publish said is the last one: any other notice takes its place. */
export function saveNoticeOf(input: SaveNoticeInput): SaveNotice | undefined {
  if (input.error && !input.undo) return undefined;
  if (input.conflict) return 'conflict';
  if (input.feedback || input.undo) return 'feedback';
  if (input.restoring) return 'restoring';
  if (input.busy) return undefined;
  if (input.unsaved) return 'unsaved';
  if (input.published) return 'published';
  return undefined;
}
