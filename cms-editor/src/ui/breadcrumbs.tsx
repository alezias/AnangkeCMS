// The breadcrumb line above the form: `Page /path › document › field › field`. The document step is the document's readable
// name and scrolls to the top of the form; a field step calls `reveal` of the shared expand state (opens the containers above
// it, scrolls, focuses the first control). The last step is where you are, so it is plain text with `aria-current`, not a link.
// The page step is plain text, and stays in the list for assistive technology: it has no action of its own. A field is shown
// on the page from its own "Show in preview" button in the form, which asks the shell to scroll the frame.
// When the trail does not fit on one line, the steps between the first and the last fold into one "…" button that shows them
// in place when pressed (a button, not a menu, so Tab, Enter and Space are all it needs). The trail is measured again when the
// width or the steps change.
// Which field path: the field that has the focus inside the form, updated on `focusin`. When the focus leaves the form the line
// keeps the last path (the simpler choice: it still says where the user was, and a click on a step does not blank the line
// before it acts). It starts again at the document when another document opens.

import type { FieldSegment } from 'cms-contract';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  fieldCrumbsOf,
  focusedPathOf,
  hiddenDepthOf,
} from '../model/breadcrumbs.ts';
import type { DocumentSession } from '../model/document-session.ts';
import type { Strings } from '../strings/strings.ts';

export interface BreadcrumbsProps {
  readonly session: DocumentSession;
  /** The page the frame shows, from the shell's view. */
  readonly page: string | undefined;
  readonly strings: Strings;
  /** The readable name of a document, or undefined while it is not known (the step then shows the key). */
  readonly nameOf?: ((key: string) => string | undefined) | undefined;
}

/** The form the focus is in, found by the class the form's section carries. */
const FORM = 'section.form';

/** One step of the trail: what it shows, and what a press does. */
interface Step {
  readonly id: string;
  readonly label: string;
  readonly act: () => void;
}

export function Breadcrumbs({
  session,
  page,
  strings,
  nameOf,
}: BreadcrumbsProps) {
  const open = session.current.value;
  // The path is kept with the open it was seen in: another open (even of the same key) shows the document alone again.
  const [seen, setSeen] = useState<{
    readonly generation: number | undefined;
    readonly path: readonly FieldSegment[];
  }>({ generation: undefined, path: [] });
  const [width, setWidth] = useState(0);
  const [folded, setFolded] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const nav = useRef<HTMLElement>(null);
  const trail = useRef<HTMLOListElement>(null);
  const firstHidden = useRef<HTMLButtonElement>(null);
  const focusHidden = useRef(false);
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
  const shown = open !== undefined;
  useEffect(() => {
    const line = nav.current;
    if (line === null || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) =>
      setWidth(entries[0]?.contentRect.width ?? 0),
    );
    observer.observe(line);
    return () => observer.disconnect();
  }, [shown]);
  const steps: Step[] =
    open === undefined
      ? []
      : [
          {
            id: 'document',
            label: nameOf?.(open.key) ?? open.key,
            act: () =>
              document
                .querySelector(FORM)
                ?.scrollIntoView?.({ block: 'start' }),
          },
          ...fieldCrumbsOf(
            focused,
            {
              item: strings.breadcrumbItem,
              emptyName: strings.breadcrumbEmptyName,
            },
            hiddenDepthOf(open.format, focused),
          ).map(
            (crumb): Step => ({
              id: JSON.stringify(crumb.path),
              label: crumb.label,
              act: () => session.expand.reveal(crumb.path),
            }),
          ),
        ];
  // A new trail or a new width starts again from the whole trail, which is then measured (the next effect). Steps the user
  // showed stay shown when only the width changes, so a scrollbar that appears does not fold them again.
  const trailKey = steps.map((step) => `${step.id}:${step.label}`).join('\n');
  useLayoutEffect(() => {
    setExpanded(false);
  }, [trailKey]);
  useLayoutEffect(() => {
    setFolded(false);
  }, [trailKey, width]);
  useLayoutEffect(() => {
    const line = trail.current;
    if (line === null || folded || expanded || steps.length < 3) return;
    if (line.scrollWidth > line.clientWidth) setFolded(true);
  }, [trailKey, width, folded, expanded]);
  useLayoutEffect(() => {
    if (!expanded || !focusHidden.current) return;
    focusHidden.current = false;
    firstHidden.current?.focus();
  }, [expanded]);
  if (open === undefined) return null;
  const folding = folded && !expanded;
  const last = steps.length - 1;
  const more = (
    <li key="more">
      <button
        type="button"
        aria-label={strings.breadcrumbMore}
        onClick={() => {
          focusHidden.current = true;
          setExpanded(true);
        }}
      >
        …
      </button>
    </li>
  );
  const item = (step: Step, index: number) => (
    <li key={step.id} aria-current={index === last ? 'location' : undefined}>
      {index === last ? (
        step.label
      ) : (
        <button
          type="button"
          {...(index === 1 ? { ref: firstHidden } : {})}
          onClick={step.act}
        >
          {step.label}
        </button>
      )}
    </li>
  );
  return (
    <nav aria-label={strings.breadcrumbLabel} class="breadcrumbs" ref={nav}>
      <ol
        ref={trail}
        class={steps.length >= 3 && !expanded ? 'is-one-line' : undefined}
      >
        {page !== undefined && (
          <li>
            {strings.breadcrumbPage} <span class="crumb-page">{page}</span>
          </li>
        )}
        {steps.map((step, index) => {
          if (!folding || index === 0 || index === last)
            return item(step, index);
          return index === 1 ? more : null;
        })}
      </ol>
    </nav>
  );
}
