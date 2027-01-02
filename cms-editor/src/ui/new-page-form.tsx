// The small form of New page: the kind (not asked when there is one), the title, and the address the page will have, with a
// link that edits its last part. The id rules and the refusal of a taken id are the ones of New document; an address that is
// already a page's is refused in the same words. A copy of a page asks the same, under its own heading and in the folder of
// the page it copies.
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { existsText } from '../api/messages.ts';
import { idOfTitle } from '../model/document-actions.ts';
import { newPageAddress, type PageKind } from '../model/new-page.ts';
import type { Strings } from '../strings/strings.ts';
import { type CollectionList, useFreeKey } from './use-free-key.ts';

interface NewPage {
  /** `collection/id`. */
  readonly key: string;
  readonly title: string;
  readonly type?: string | undefined;
  /** The address the page will have, with the site's base, when the kind has a permalink. */
  readonly path: string | undefined;
}

export interface NewPageFormProps {
  readonly strings: Strings;
  /** At least one. */
  readonly kinds: readonly PageKind[];
  readonly base: string | undefined;
  /** The form's name and heading; New page's when absent. */
  readonly heading?: string | undefined;
  /** What the id starts with, before what the title gives: a folder with its closing slash. */
  readonly folder?: string | undefined;
  /** Whether an address, with the site's base, is already that of a page. */
  readonly isTaken: (address: string) => boolean;
  readonly listCollection: CollectionList;
  readonly openCount?: (() => number) | undefined;
  /** The name of a page with this key that was never saved; its id is taken too. */
  readonly unsavedName?: ((key: string) => string | undefined) | undefined;
  readonly onCreate: (page: NewPage) => void;
  readonly onCancel: () => void;
}

export function NewPageForm({
  strings,
  kinds,
  base,
  heading = strings.newPage,
  folder = '',
  isTaken,
  listCollection,
  openCount,
  unsavedName,
  onCreate,
  onCancel,
}: NewPageFormProps) {
  // The kind shown first stays the choice: a kind that arrives before it in the list must not take its place.
  const [collection, setCollection] = useState(() => kinds[0]?.collection);
  const [title, setTitle] = useState('');
  const [chosen, setChosen] = useState<string | undefined>(undefined);
  /** What the address box holds once Change opens it. */
  const [typed, setTyped] = useState<string | undefined>(undefined);
  const { refusal, busy, freeKey, refuse, clearRefusal, drop } = useFreeKey(
    strings,
    listCollection,
    openCount,
    unsavedName,
  );
  const form = useRef<HTMLFormElement>(null);
  const titleBox = useRef<HTMLInputElement>(null);
  const addressBox = useRef<HTMLInputElement>(null);
  const kind = kinds.find((item) => item.collection === collection) ?? kinds[0];
  // Only a kind with a permalink has an address to change.
  const changing = typed !== undefined && kind?.permalink !== undefined;
  useLayoutEffect(() => {
    form.current?.querySelector<HTMLElement>('select, input')?.focus();
  }, []);
  useLayoutEffect(() => {
    if (!changing) return;
    addressBox.current?.focus();
    addressBox.current?.select();
  }, [changing]);
  if (kind === undefined) return null;
  const types = kind.types;
  const type =
    chosen !== undefined && types.includes(chosen) ? chosen : types[0];
  // An emptied box gives the id back to the title.
  const id = idOfTitle(changing ? typed : '') || idOfTitle(title);
  // No title, no id: the folder alone names no document.
  const fullId = id === '' ? '' : `${folder}${id}`;
  const address =
    fullId === '' ? undefined : newPageAddress(kind, fullId, base);

  async function submit(event: Event): Promise<void> {
    event.preventDefault();
    if (kind === undefined) return;
    const key = await freeKey(kind.collection, fullId);
    if (key === undefined) return;
    const path = newPageAddress(kind, fullId, base);
    // Another page at the same address would be shown in place of the new one.
    if (path !== undefined && isTaken(path)) {
      refuse(existsText(path, strings));
      return;
    }
    onCreate({ key, title: title.trim(), type, path });
  }

  return (
    <form
      class="new-page"
      ref={form}
      aria-label={heading}
      onSubmit={(event) => void submit(event)}
    >
      <h2>{heading}</h2>
      {kinds.length > 1 && (
        <label>
          <span>{strings.newPageKind}</span>
          <select
            value={kind.collection}
            onChange={(event) => {
              setCollection(event.currentTarget.value);
              clearRefusal();
            }}
          >
            {kinds.map((item) => (
              <option key={item.collection} value={item.collection}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {types.length > 0 && (
        <label>
          <span>{strings.documentType}</span>
          <select
            value={type}
            onChange={(event) => setChosen(event.currentTarget.value)}
          >
            {types.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        <span>{strings.newDocumentTitle}</span>
        <input
          type="text"
          ref={titleBox}
          value={title}
          onInput={(event) => {
            setTitle(event.currentTarget.value);
            clearRefusal();
          }}
        />
      </label>
      {address !== undefined && (
        <p class="new-page-address">
          <span>{strings.newPageAddress(address)}</span>{' '}
          {!changing && (
            <button
              type="button"
              class="btn-text"
              onClick={() => {
                // The button goes: the focus must stay inside the form, or the menu that holds it closes.
                titleBox.current?.focus();
                setTyped(id);
              }}
            >
              {strings.changeAddress}
            </button>
          )}
        </p>
      )}
      {changing && (
        <input
          type="text"
          ref={addressBox}
          aria-label={strings.addressName}
          autoComplete="off"
          spellcheck={false}
          value={typed}
          onInput={(event) => {
            setTyped(event.currentTarget.value);
            clearRefusal();
          }}
        />
      )}
      {refusal !== undefined && <p role="alert">{refusal}</p>}
      <div class="new-page-actions">
        <button
          type="submit"
          class="btn-cta btn-filled"
          aria-busy={busy || undefined}
        >
          {strings.createDocument}
        </button>
        <button
          type="button"
          class="btn-cta"
          onClick={() => {
            drop();
            onCancel();
          }}
        >
          {strings.cancel}
        </button>
      </div>
    </form>
  );
}
