// The amber dot that says "changed", with the word for assistive technology as its name. `DraftDot` is the dot alone, for a row whose
// state the caller already knows. `ChangedMark` reads one signal of the draft store and draws the dot while it is true, so a
// keystroke draws again only the marks whose answer flips. `useChangedMark` makes the element once per field: a form that is
// drawn again on each keystroke hands Preact the very same element, so the mark is not drawn with it.
import type { ReadonlySignal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useMemo } from 'preact/hooks';
import type { FieldPath } from '../model/paths.ts';
import type { Strings } from '../strings/strings.ts';

export interface DraftDotProps {
  readonly strings: Pick<Strings, 'changedMark'>;
}

/** The dot, which reads out as "changed". It is an image with a name, not text, so the label or the row it sits in keeps its
 *  own text. The stylesheet draws the dot. */
export function DraftDot({ strings }: DraftDotProps) {
  return <span class="draft-dot" role="img" aria-label={strings.changedMark} />;
}

interface ChangedMarkProps {
  /** True while the field, or something inside the container, differs from the saved value. */
  readonly changed: ReadonlySignal<boolean>;
  readonly strings: Pick<Strings, 'changedMark'>;
}

function ChangedMark({ changed, strings }: ChangedMarkProps) {
  return changed.value ? <DraftDot strings={strings} /> : null;
}

/** What a form needs to mark a path of the open document. */
export interface MarkSource {
  /** The signal for a path of the open document. */
  readonly changedAt: (path: FieldPath) => ReadonlySignal<boolean>;
  readonly documentKey: string;
  /** Counts the opens of the document: a new open gets new signals. */
  readonly generation: number;
}

/** The mark of the field at `path`, as one element that stays the same while the document, the open and the language do. */
export function useChangedMark(
  source: MarkSource,
  path: FieldPath,
  pathKey: string,
  strings: Pick<Strings, 'changedMark'>,
): ComponentChildren {
  const { documentKey, generation } = source;
  return useMemo(
    () => <ChangedMark changed={source.changedAt(path)} strings={strings} />,
    [documentKey, generation, pathKey, strings],
  );
}
