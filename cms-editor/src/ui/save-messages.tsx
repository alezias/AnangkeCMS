// What the last Save or publish said, above the two buttons. What Save refused of a document's fields is one list: under
// one heading, each document by its name with its own Discard, and each field as a link to it.
import type { Message } from '../api/messages.ts';
import { pathKeyOf } from '../model/expand-state.ts';
import type { Strings } from '../strings/strings.ts';

export interface SaveMessagesProps {
  readonly messages: readonly Message[];
  /** Whether a message is a line of the list: a refusal of a document's value. */
  readonly refuses: (message: Message) => boolean;
  readonly nameOf?: ((key: string) => string | undefined) | undefined;
  /** Opens the field a line names. */
  readonly onOpen: (key: string, path: Message['path']) => void;
  readonly onDiscard: (key: string) => void;
  /** While a request of the editor runs, a Discard would be refused: its button rests. */
  readonly busy: boolean;
  readonly strings: Strings;
}

export function SaveMessages(props: SaveMessagesProps) {
  const { strings } = props;
  const refused = new Map<string, Message[]>();
  const others: Message[] = [];
  for (const message of props.messages) {
    const key = message.field;
    if (key === undefined || !props.refuses(message)) others.push(message);
    else refused.set(key, [...(refused.get(key) ?? []), message]);
  }
  return (
    <>
      {others.map((message, index) => (
        <p
          key={`${index}:${message.text}`}
          role={message.level === 'error' ? 'alert' : 'status'}
          title={message.title}
        >
          {message.field === undefined
            ? message.text
            : `${props.nameOf?.(message.field) ?? message.field}: ${message.text}`}
        </p>
      ))}
      {refused.size > 0 && (
        <p class="refused-heading">{strings.notSavedCheck}</p>
      )}
      {[...refused].map(([key, lines]) => {
        const name = props.nameOf?.(key) ?? key;
        return (
          <div key={key} class="refused">
            <div class="refused-document">
              <span>{name}</span>
              <button
                type="button"
                class="btn-text"
                disabled={props.busy}
                aria-label={`${strings.discardDraft}: ${name}`}
                onClick={() => props.onDiscard(key)}
              >
                {strings.discardDraft}
              </button>
            </div>
            {lines.map((line, index) => (
              // Two rows can have one name: a line is told apart by its place.
              <p key={`${index}:${pathKeyOf(line.path ?? [])}`} role="alert">
                {line.name ? (
                  <>
                    <button
                      type="button"
                      class="btn-text delete-place"
                      onClick={() => props.onOpen(key, line.path)}
                    >
                      {line.name}
                    </button>
                    {line.text.slice(line.name.length)}
                  </>
                ) : (
                  line.text
                )}
              </p>
            ))}
          </div>
        );
      })}
    </>
  );
}
