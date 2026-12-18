// The breadcrumb line above the form: `Page /path › document › field › field`. The document step scrolls to
// the top of the form; a field step calls `reveal` of the shared expand state (opens the containers above it, scrolls, focuses
// the first control). The page step is plain text, and stays in the list for assistive technology: it has no action of its
// own. A field is shown on the page from its own "Show in preview" button in the form, which asks the shell to scroll the frame.
// Which field path: the field that has the focus inside the form, updated on `focusin`. When the focus leaves the form the line
// keeps the last path (the simpler choice: it still says where the user was, and a click on a step does not blank the line
// before it acts). It starts again at the document when another document opens.

import type { FieldSegment } from 'cms-contract';
import { useEffect, useState } from 'preact/hooks';
import { fieldCrumbsOf, focusedPathOf } from '../model/breadcrumbs.ts';
import type { DocumentSession } from '../model/document-session.ts';
import type { Strings } from '../strings/strings.ts';

export interface BreadcrumbsProps {
  readonly session: DocumentSession;
  /** The page the frame shows, from the shell's view. */
  readonly page: string | undefined;
  readonly strings: Strings;
}

/** The form the focus is in, found by the class the form's section carries. */
const FORM = 'section.form';

export function Breadcrumbs({ session, page, strings }: BreadcrumbsProps) {
  const open = session.current.value;
  // The path is kept with the open it was seen in: another open (even of the same key) shows the document alone again.
  const [seen, setSeen] = useState<{
    readonly generation: number | undefined;
    readonly path: readonly FieldSegment[];
  }>({ generation: undefined, path: [] });
  const generation = open?.generation;
  const focused = seen.generation === generation ? seen.path : [];
  useEffect(() => {
    const onFocusIn = (event: FocusEvent): void => {
      const target = event.target;
      if (target instanceof Element && target.closest(FORM) !== null)
        setSeen({
          generation: session.current.peek()?.generation,
          path: focusedPathOf(target),
        });
    };
    document.addEventListener('focusin', onFocusIn);
    return () => document.removeEventListener('focusin', onFocusIn);
  }, [session]);
  if (open === undefined) return null;
  const fields = fieldCrumbsOf(focused, {
    item: strings.breadcrumbItem,
    emptyName: strings.breadcrumbEmptyName,
  });
  const lastIsDocument = fields.length === 0;
  return (
    <nav aria-label={strings.breadcrumbLabel} class="breadcrumbs">
      <ol>
        {page !== undefined && (
          <li>
            {strings.breadcrumbPage} <span class="crumb-page">{page}</span>
          </li>
        )}
        <li aria-current={lastIsDocument ? 'location' : undefined}>
          <button
            type="button"
            onClick={() =>
              document.querySelector(FORM)?.scrollIntoView?.({ block: 'start' })
            }
          >
            {open.key}
          </button>
        </li>
        {fields.map((crumb, index) => (
          <li
            key={JSON.stringify(crumb.path)}
            aria-current={index === fields.length - 1 ? 'location' : undefined}
          >
            <button
              type="button"
              onClick={() => session.expand.reveal(crumb.path)}
            >
              {crumb.label}
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}
