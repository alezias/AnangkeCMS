// The picker of the image widgets: a native modal dialog with a search box and a paged grid of images. The grid is a
// radio group, so the arrow keys move through it with no script; the choice is made with "Use this image". The dialog's
// own behaviour gives the rest: focus moves in, Escape closes it and focus returns to the button that opened it.
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { ApiResult } from '../../api/api.ts';
import { type FailureWording, failureSentenceOf } from '../../api/messages.ts';
import {
  matchingFiles,
  PAGE_SIZE,
  pageCountOf,
  pageOf,
  pageOfIndex,
} from '../../model/public-images.ts';
import type { FieldProps } from './field-props.ts';

/** One image the picker offers. */
interface PickerImage {
  /** What the field takes when this image is chosen. */
  readonly id: string;
  /** The caption under the picture. */
  readonly name: string;
  /** The text the search reads, percent-encoded or not. */
  readonly path: string;
  /** The address of the picture; undefined draws none. */
  readonly src: string | undefined;
}

/** What the picker shows while it loads the listing, and after. */
type Listing =
  | { readonly state: 'loading' }
  | { readonly state: 'failed'; readonly failure: FailureWording }
  | {
      readonly state: 'ready';
      readonly files: readonly PickerImage[];
      readonly truncated: boolean;
    };

export interface ImagePickerProps {
  /** The value the field holds now: its image starts selected, when the listing has it. */
  readonly current: string;
  /** Reads the images to choose from. */
  readonly load: () => Promise<
    ApiResult<{
      readonly files: readonly PickerImage[];
      readonly truncated: boolean;
    }>
  >;
  /** The line under the title: where a new picture comes from. */
  readonly help: string;
  /** What the picker says when there is no image to choose. */
  readonly empty: string;
  /** The name of the grid for assistive technology. */
  readonly listLabel: string;
  readonly strings: FieldProps['strings'];
  /** The user chose the image with this id. */
  readonly onChoose: (id: string) => void;
  /** The dialog closed, by any way. */
  readonly onClose: () => void;
  /** Another way to pick, under the images. `close` closes the dialog. */
  readonly other?: (close: () => void) => ComponentChildren;
}

export function ImagePicker({
  current,
  load,
  help,
  empty,
  listLabel,
  strings,
  onChoose,
  onClose,
  other,
}: ImagePickerProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  // The part between the search and the buttons: the only one that scrolls.
  const images = useRef<HTMLDivElement>(null);
  const toTop = () => {
    if (images.current !== null) images.current.scrollTop = 0;
  };
  const [listing, setListing] = useState<Listing>({ state: 'loading' });
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<string | undefined>(undefined);
  // A new number runs the load again ("Try again").
  const [attempt, setAttempt] = useState(0);
  // The latest search, for the answer of a listing that arrives after the user has typed.
  const queryNow = useRef('');
  queryNow.current = query;

  // The dialog opens as a modal when it is first drawn. The browser closes it with Escape and puts focus back.
  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  // The chosen image is brought into view once it has drawn: as the listing shows the one the field holds, and as the arrow
  // keys choose another. Its "Selected" line makes its tile taller, so the focus alone would leave it under the edge.
  useLayoutEffect(() => {
    images.current
      ?.querySelector('input:checked')
      ?.closest('label')
      ?.scrollIntoView({ block: 'nearest' });
  }, [listing, selected]);

  useEffect(() => {
    let live = true;
    setListing({ state: 'loading' });
    void load().then((answer) => {
      if (!live) return;
      if (!answer.ok) {
        setListing({ state: 'failed', failure: answer.failure });
        return;
      }
      const { files, truncated } = answer.body;
      // The user may have typed a search while the listing loaded: the current image is selected only when that search
      // shows it on its first page, and an active search keeps its page. With no search, the page of the image opens.
      const searching = queryNow.current.trim() !== '';
      const index = matchingFiles(files, queryNow.current).findIndex(
        (file) => file.id === current,
      );
      if (index !== -1 && (!searching || index < PAGE_SIZE)) {
        setSelected(current);
        if (!searching) setPage(pageOfIndex(index));
      }
      setListing({ state: 'ready', files, truncated });
    });
    return () => {
      live = false;
    };
    // The listing is read again on a retry only; `current` and `load` do not change while the dialog is open.
  }, [attempt]);

  const files = listing.state === 'ready' ? listing.files : [];
  const found = matchingFiles(files, query);
  const pages = pageCountOf(found.length);
  const shown = pageOf(found, page);
  const here = Math.min(page, pages - 1);
  const first = here * PAGE_SIZE;

  const pending = files.find((file) => file.id === selected);

  const choose = () => {
    if (selected === undefined) return;
    onChoose(selected);
    dialog.current?.close();
  };

  return (
    <dialog
      ref={dialog}
      class="picker"
      aria-labelledby="picker-title"
      aria-describedby="picker-help"
      onClose={onClose}
    >
      <div class="picker-top">
        <h1 id="picker-title">{strings.pickerTitle}</h1>
        {/* The dialog only chooses: it says where a new picture goes. */}
        <p id="picker-help" class="field-description">
          {help}
        </p>
        <input
          type="search"
          class="picker-search"
          aria-label={strings.searchImages}
          placeholder={strings.searchImages}
          value={query}
          autofocus
          onInput={(event) => {
            const text = event.currentTarget.value;
            setQuery(text);
            setPage(0);
            toTop();
            // A choice that the new search leaves off the first page is not on screen, so it is dropped.
            const first = pageOf(matchingFiles(files, text), 0);
            if (!first.some((file) => file.id === selected))
              setSelected(undefined);
          }}
        />
        {found.length > 0 && (
          <p class="picker-count" role="status">
            {strings.showingRange(
              first + 1,
              first + shown.length,
              found.length,
            )}
          </p>
        )}
      </div>
      <div ref={images} class="picker-images">
        {listing.state === 'loading' && (
          <p role="status">{strings.imagesLoading}</p>
        )}
        {listing.state === 'failed' && (
          <div class="picker-failed">
            <p role="alert">
              {failureSentenceOf(
                listing.failure,
                (text) => strings.imagesFailed(text),
                strings,
              )}
            </p>
            <button type="button" onClick={() => setAttempt(attempt + 1)}>
              {strings.tryAgain}
            </button>
          </div>
        )}
        {listing.state === 'ready' && files.length === 0 && <p>{empty}</p>}
        {listing.state === 'ready' &&
          files.length > 0 &&
          found.length === 0 && (
            <p role="status">{strings.noMatchingImages(query.trim())}</p>
          )}
        {found.length > 0 && (
          <div class="picker-grid" role="radiogroup" aria-label={listLabel}>
            {shown.map((file) => (
              <label key={file.id} class="picker-item">
                <input
                  type="radio"
                  name="picker-image"
                  value={file.id}
                  checked={selected === file.id}
                  onChange={() => setSelected(file.id)}
                />
                {file.src !== undefined && (
                  <img src={file.src} alt="" loading="lazy" decoding="async" />
                )}
                <span class="picker-name">{file.name}</span>
                {selected === file.id && (
                  <span class="picker-mark">✓ {strings.selectedImage}</span>
                )}
              </label>
            ))}
          </div>
        )}
        {listing.state === 'ready' && listing.truncated && (
          <p class="note">{strings.listTruncated(files.length)}</p>
        )}
      </div>
      {other?.(() => dialog.current?.close())}
      <div class="picker-bottom">
        {found.length > 0 && (
          <nav class="picker-pages">
            <button
              type="button"
              disabled={here === 0}
              onClick={() => {
                setPage(here - 1);
                setSelected(undefined);
                toTop();
              }}
            >
              {strings.previousPage}
            </button>
            <span>{strings.pageOfPages(here + 1, pages)}</span>
            <button
              type="button"
              disabled={here === pages - 1}
              onClick={() => {
                setPage(here + 1);
                setSelected(undefined);
                toTop();
              }}
            >
              {strings.nextPage}
            </button>
          </nav>
        )}
        <form method="dialog" class="picker-actions">
          {pending !== undefined && (
            <span class="picker-pending" role="status">
              {strings.pendingImage(pending.name)}
            </span>
          )}
          <button type="submit" class="btn-cta">
            {strings.cancel}
          </button>
          <button
            type="button"
            class="btn-cta btn-filled"
            disabled={selected === undefined}
            onClick={choose}
          >
            {strings.useThisImage}
          </button>
        </form>
      </div>
    </dialog>
  );
}
