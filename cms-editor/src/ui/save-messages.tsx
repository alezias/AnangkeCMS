// What the last Save or publish said, above the two buttons. What Save refused of a document's fields is one list: under
// one heading, each document by its name with its own Discard, and each field as a link to it. Discard asks first, in the
// place of that document's lines.
import { Fragment } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Message } from '../api/messages.ts';
import { pathKeyOf } from '../model/expand-state.ts';
import type { Strings } from '../strings/strings.ts';
import { AskBox, useEscape } from './ask-box.tsx';

export interface SaveMessagesProps {
  readonly messages: readonly Message[];
  /** Whether a message is a line of the list: a refusal of a document's value. */
  readonly refuses: (message: Message) => boolean;
  readonly nameOf?: ((key: string) => string | undefined) | undefined;
  /** Opens the field a line names. */
  readonly onOpen: (key: string, path: Message['path']) => void;
  /** Discards a document's draft, for good. True when it is gone. */
  readonly onDiscard: (key: string) => Promise<boolean>;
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
          class={
            message.check !== undefined || message.text.includes('\n')
              ? 'save-message several-lines'
              : 'save-message'
          }
          role={message.level === 'error' ? 'alert' : 'status'}
          title={message.title}
        >
          {message.check !== undefined ? (
            <CheckedNames check={message.check} onOpen={props.onOpen} />
          ) : message.field === undefined || message.named ? (
            message.text
          ) : (
            `${props.nameOf?.(message.field) ?? message.field}: ${message.text}`
          )}
        </p>
      ))}
      {refused.size > 0 && (
        <p class="refused-heading">{strings.notSavedCheck}</p>
      )}
      {[...refused].map(([key, lines], index) => (
        <RefusedDocument
          {...props}
          key={key}
          id={`refused-ask-${index}`}
          document={key}
          lines={lines}
        />
      ))}
    </>
  );
}

/** A refused publish: what is new or deleted, by name, and under it what the site says. */
function CheckedNames(props: {
  readonly check: NonNullable<Message['check']>;
  readonly onOpen: SaveMessagesProps['onOpen'];
}) {
  const { lead, names, more, says } = props.check;
  return (
    <>
      {`${lead} `}
      {names.map(({ name, key }, index) => (
        // Two documents can have one name: each is told apart by its place.
        <Fragment key={`${index}:${name}`}>
          {index > 0 && ', '}
          {key === undefined ? (
            name
          ) : (
            <button
              type="button"
              class="btn-text delete-place"
              onClick={() => props.onOpen(key, [])}
            >
              {name}
            </button>
          )}
        </Fragment>
      ))}
      {more === undefined ? '.' : ` ${more}.`}
      {says !== undefined && <small>{says}</small>}
    </>
  );
}

/** One document of the list: its name, its Discard or the question of it, and its lines. */
function RefusedDocument(
  props: SaveMessagesProps & {
    readonly id: string;
    readonly document: string;
    readonly lines: readonly Message[];
  },
) {
  const { strings, document: key } = props;
  const name = props.nameOf?.(key) ?? key;
  /** The height of what the question takes the place of; undefined with nothing asked. */
  const [asked, setAsked] = useState<number>();
  const holder = useRef<HTMLDivElement>(null);
  const discard = useRef<HTMLButtonElement>(null);
  const cancelled = useRef(false);
  // A save or a publish takes the question away.
  useEffect(() => {
    if (props.busy) setAsked(undefined);
  }, [props.busy]);
  useLayoutEffect(() => {
    if (cancelled.current) discard.current?.focus();
    cancelled.current = false;
  }, [asked]);
  const cancel = (): void => {
    cancelled.current = true;
    setAsked(undefined);
  };
  const confirm = async (): Promise<void> => {
    setAsked(undefined);
    if (!(await props.onDiscard(key))) discard.current?.focus();
  };
  useEscape(asked, holder, cancel, () => setAsked(undefined));
  return (
    <div
      class="refused"
      ref={holder}
      // The question comes under the pointer: the second click of a double click does nothing here.
      onClickCapture={(event) => {
        if (event.detail > 1) event.stopPropagation();
      }}
    >
      {asked === undefined ? (
        <>
          <div class="refused-document">
            <span>{name}</span>
            <button
              type="button"
              class="btn-text"
              ref={discard}
              disabled={props.busy}
              aria-label={`${strings.discardDraft}: ${name}`}
              onClick={() => setAsked(holder.current?.offsetHeight)}
            >
              {strings.discardDraft}
            </button>
          </div>
          {props.lines.map((line, index) => (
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
        </>
      ) : (
        <AskBox
          id={props.id}
          question={{
            text: strings.askDiscardOne(name),
            confirmLabel: strings.discardDraft,
            cancelLabel: strings.cancel,
            widestLink: strings.discardDraft,
            height: asked,
            confirm: () => void confirm(),
            cancel,
          }}
        />
      )}
    </div>
  );
}
