// The page picker: a button with the page's name that opens a popup with the site's fixed pages and a box to type an
// address. In the list, the arrow keys move and wrap, Home and End go to the ends, and only one page is in the tab order.
// Escape, or focus leaving the picker, closes the popup.

import { useEffect, useRef, useState } from 'preact/hooks';
import { sitePathOf } from '../model/address.ts';
import { normalizePagePath } from '../model/page-owner.ts';
import type { Strings } from '../strings/strings.ts';

export interface PagePickerProps {
  /** The name of the page the preview is on: the button's text. */
  readonly name: string;
  /** The path the preview is on, to mark it in the list. */
  readonly path: string | undefined;
  /** The site's fixed pages, as paths. The home page is listed first whether or not it is among them. */
  readonly pages: readonly string[];
  /** The preview's origin: an address of another origin is refused. */
  readonly origin: string | undefined;
  /** The origin of the live site, whose pasted addresses name the same pages. */
  readonly liveOrigin?: string | undefined;
  /** True while the preview cannot be asked for a page. */
  readonly disabled?: boolean;
  readonly strings: Strings;
  /** Shows the page at a path of the site. `typed` is true for an address a person wrote, which may carry the site's
   *  base; a listed page is written without it. */
  readonly onChoose: (path: string, typed: boolean) => void;
}

export function PagePicker({
  name,
  path,
  pages,
  origin,
  liveOrigin,
  disabled = false,
  strings,
  onChoose,
}: PagePickerProps) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [text, setText] = useState('');
  const [refused, setRefused] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const listed = ['/', ...pages.filter((page) => page !== '/')];
  const current =
    path === undefined
      ? -1
      : listed.findIndex(
          (page) => normalizePagePath(page) === normalizePagePath(path),
        );
  const focusPage = (at: number): void => {
    setActive(at);
    list.current?.querySelectorAll('button')[at]?.focus();
  };
  // The popup opens with the focus on the page the preview is on, else on the first one.
  useEffect(() => {
    if (open) focusPage(Math.max(current, 0));
  }, [open]);
  const show = (): void => {
    setText('');
    setRefused(false);
    setActive(Math.max(current, 0));
    setOpen(true);
  };
  const close = (): void => {
    setOpen(false);
    button.current?.focus();
  };
  const choose = (page: string, typed: boolean): void => {
    close();
    onChoose(page, typed);
  };
  const onListKeyDown = (event: KeyboardEvent): void => {
    const next =
      event.key === 'ArrowDown'
        ? (active + 1) % listed.length
        : event.key === 'ArrowUp'
          ? (active + listed.length - 1) % listed.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? listed.length - 1
              : undefined;
    if (next === undefined) return;
    event.preventDefault();
    focusPage(next);
  };
  const submit = (event: Event): void => {
    event.preventDefault();
    if (text.trim() === '') return;
    const page = sitePathOf(text, origin, liveOrigin);
    if (page === undefined) setRefused(true);
    else choose(page, true);
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it hears Escape and the focus leaving from the controls inside it
    <div
      class="page-picker"
      onFocusOut={(event) => {
        const next = event.relatedTarget;
        if (next instanceof Node && event.currentTarget.contains(next)) return;
        setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return;
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
    >
      <button
        type="button"
        ref={button}
        class="page-button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-description={strings.choosePage}
        title={name}
        disabled={disabled}
        onClick={() => (open ? close() : show())}
      >
        <span class="page-button-name">{name}</span>
        <span class="page-button-mark" aria-hidden="true" />
      </button>
      {open && (
        <div
          class="page-menu"
          role="dialog"
          aria-label={strings.choosePage}
          tabIndex={-1}
        >
          <ul ref={list} onKeyDown={onListKeyDown}>
            {listed.map((page, at) => (
              <li key={page}>
                <button
                  type="button"
                  data-page={page}
                  aria-current={at === current ? 'page' : undefined}
                  tabIndex={at === active ? 0 : -1}
                  onClick={() => choose(page, false)}
                >
                  {page === '/' ? (
                    <>
                      {strings.homeName} <span class="row-path">/</span>
                    </>
                  ) : (
                    page
                  )}
                </button>
              </li>
            ))}
          </ul>
          <form onSubmit={submit} noValidate>
            <label for="page-address">{strings.typeAddress}</label>
            <div class="page-address">
              <input
                id="page-address"
                type="text"
                autoComplete="off"
                spellcheck={false}
                placeholder="/blog/my-post"
                aria-label={strings.addressLabel}
                aria-invalid={refused}
                aria-describedby={refused ? 'page-address-error' : undefined}
                value={text}
                onInput={(event) => {
                  setText(event.currentTarget.value);
                  setRefused(false);
                }}
              />
              <button type="submit">{strings.showAddress}</button>
            </div>
            {refused && (
              <p id="page-address-error" role="alert">
                {strings.otherSite}
              </p>
            )}
          </form>
        </div>
      )}
    </div>
  );
}
