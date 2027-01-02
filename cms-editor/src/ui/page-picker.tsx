// The page picker: a button with the page's name that opens a popup with the site's fixed pages and a box to type an
// address. Actions come as rows above the pages; one that is chosen takes the popup's place. In the list, the arrow keys move and wrap, Home and End go to the ends, and only one page is in the tab order.
// Escape, or focus leaving the picker, closes the popup.

import { normalizePagePath } from 'cms-contract';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { sitePathOf } from '../model/address.ts';
import type { Strings } from '../strings/strings.ts';

/** A row above the pages that asks for more in the popup. */
interface PageAction {
  readonly id: string;
  readonly label: string;
  /** The mark before the label; a plus when absent. */
  readonly icon?: string;
  /** What takes the popup's place. `close` closes the popup. */
  readonly panel: (close: () => void) => ComponentChildren;
}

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
  readonly actions?: readonly PageAction[] | undefined;
  /** Shows the page at a path of the site. `typed` is true for an address a person wrote, which may carry the site's
   *  base; a listed page is written without it. */
  readonly onChoose: (path: string, typed: boolean) => void;
}

const NO_ACTIONS: readonly PageAction[] = [];

export function PagePicker({
  name,
  path,
  pages,
  origin,
  liveOrigin,
  disabled = false,
  strings,
  onChoose,
  actions = NO_ACTIONS,
}: PagePickerProps) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [text, setText] = useState('');
  const [refused, setRefused] = useState(false);
  /** The action that has taken the popup's place. */
  const [chosen, setChosen] = useState<string | undefined>(undefined);
  const menu = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const listed = ['/', ...pages.filter((page) => page !== '/')];
  const current =
    path === undefined
      ? -1
      : listed.findIndex(
          (page) => normalizePagePath(page) === normalizePagePath(path),
        );
  // The rows above the pages come first in the list's order.
  const above = actions.length;
  const rows = above + listed.length;
  const chosenAction = actions.find((action) => action.id === chosen);
  const focusPage = (at: number): void => {
    setActive(at);
    list.current?.querySelectorAll('button')[at]?.focus();
  };
  // The popup opens with the focus on the page the preview is on, else on the first one.
  useEffect(() => {
    if (open) focusPage(above + Math.max(current, 0));
  }, [open]);
  const show = (): void => {
    setText('');
    setRefused(false);
    setChosen(undefined);
    setActive(above + Math.max(current, 0));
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
        ? (active + 1) % rows
        : event.key === 'ArrowUp'
          ? (active + rows - 1) % rows
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? rows - 1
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
          ref={menu}
          aria-label={chosenAction?.label ?? strings.choosePage}
          tabIndex={-1}
        >
          {chosenAction !== undefined ? (
            chosenAction.panel(close)
          ) : (
            <>
              <ul ref={list} onKeyDown={onListKeyDown}>
                {actions.map((action, at) => (
                  <li key={`action:${action.id}`} class="page-action">
                    <button
                      type="button"
                      title={action.label}
                      tabIndex={at === active ? 0 : -1}
                      onClick={() => {
                        // The list goes: the focus must stay inside the popup, or it closes.
                        menu.current?.focus();
                        setChosen(action.id);
                      }}
                    >
                      <span aria-hidden="true">{action.icon ?? '＋'}</span>{' '}
                      <span class="page-action-label">{action.label}</span>
                    </button>
                  </li>
                ))}
                {listed.map((page, at) => (
                  <li key={page}>
                    <button
                      type="button"
                      data-page={page}
                      aria-current={at === current ? 'page' : undefined}
                      tabIndex={above + at === active ? 0 : -1}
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
              <form class="page-typed" onSubmit={submit} noValidate>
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
                    aria-describedby={
                      refused ? 'page-address-error' : undefined
                    }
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
            </>
          )}
        </div>
      )}
    </div>
  );
}
