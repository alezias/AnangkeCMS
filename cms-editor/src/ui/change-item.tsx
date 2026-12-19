// One line of the saved changes: the document by its readable name (its key while the name is not known), and what happened to
// it. A component of its own so that a name arriving draws this line again and not the whole editor, whose form would lose the
// text of a field being typed in.
import type { ChangedDocument } from 'cms-contract';
import { changeMessage } from '../api/messages.ts';
import type { Strings } from '../strings/strings.ts';

export interface ChangeItemProps {
  readonly change: ChangedDocument;
  readonly nameOf?: ((key: string) => string | undefined) | undefined;
  readonly strings: Strings;
}

export function ChangeItem({ change, nameOf, strings }: ChangeItemProps) {
  return (
    <li>{changeMessage(change, strings.changeStates, nameOf?.(change.key))}</li>
  );
}
