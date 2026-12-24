// The breadcrumb line above the form: `Page name › document › field › field`. The first step is the page's name, and a press
// on it shows the page's list (the caller closes the document). The document step is the document's readable name and
// scrolls to the top of the form; a field step calls `reveal` of the shared expand state (opens the containers above it,
// scrolls, focuses the first control). The last step is where you are, so it is plain text with `aria-current`, not a link.
// A field is shown on the page from its own "Show in preview" button in the form, which asks the shell to scroll the frame.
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
import { type DocumentSession, switchOf } from '../model/document-session.ts';
import { pathKeyOf } from '../model/expand-state.ts';
import { fieldPathOf, isMarkdown } from '../model/field-values.ts';
import type { Strings } from '../strings/strings.ts';

export interface BreadcrumbsProps {
  readonly session: DocumentSession;
  /** The page's name (its address while the name is not known): the first step. */
  readonly pageName: string;
  /** Shows the page's list: the first step's press. */
  readonly onPageList: () => void;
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

/** The field path the focus last was on, and the open it was seen in. */
interface Seen {
  readonly generation: number | undefined;
  readonly path: readonly FieldSegment[];
}

const NO_PATH: readonly FieldSegment[] = [];

export function Breadcrumbs({
  session,
  pageName,
  onPageList,
  strings,
  nameOf,
}: BreadcrumbsProps) {
  const open = session.current.value;
  // The path is kept with the open it was seen in: another open (even of the same key) shows the document alone again.
  const [seen, setSeen] = useState<Seen | undefined>(undefined);
  useEffect(() => {
    const onFocusIn = (event: FocusEvent): void => {
      const target = event.target;
      if (!(target instanceof Element) || target.closest(FORM) === null) return;
      const path = focusedPathOf(target);
      if (path !== undefined)
        setSeen({ generation: session.current.peek()?.generation, path });
    };
    document.addEventListener('focusin', onFocusIn);
    return () => document.removeEventListener('focusin', onFocusIn);
  }, [session]);
  if (open === undefined) return null;
  const focused =
    seen !== undefined && seen.generation === open.generation
      ? seen.path
      : NO_PATH;
  // The field drawn as the switch is named by the switch's label, not by its key.
  const onSite = switchOf(open);
  const switchId =
    onSite === undefined
      ? undefined
      : pathKeyOf(fieldPathOf(isMarkdown(open.format), onSite.rule.field));
  const steps: Step[] = [
    {
      id: 'document',
      label: nameOf?.(open.key) ?? open.key,
      act: () =>
        document.querySelector(FORM)?.scrollIntoView?.({ block: 'start' }),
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
        id: pathKeyOf(crumb.path),
        label:
          pathKeyOf(crumb.path) === switchId ? strings.showOnSite : crumb.label,
        act: () => session.expand.reveal(crumb.path, 'form'),
      }),
    ),
  ];
  return (
    <Trail
      steps={steps}
      pageName={pageName}
      onPageList={onPageList}
      strings={strings}
    />
  );
}

interface TrailProps {
  readonly steps: readonly Step[];
  readonly pageName: string;
  readonly onPageList: () => void;
  readonly strings: Strings;
}

/**
 * The line itself, drawn while a document is open. It stays on one line, so its height never changes with the focus. A trail with
 * three steps or more that overflows is folded (the steps between the first and the last become one "…" button), and a trail the
 * user showed in full wraps. What was measured and what was shown belong to the trail they were found for (its key, and for the
 * measure its width too), so a new trail or width starts again from the whole trail without an effect to reset anything.
 */
function Trail({ steps, pageName, onPageList, strings }: TrailProps) {
  const [width, setWidth] = useState(0);
  const [foldedFor, setFoldedFor] = useState<string | undefined>(undefined);
  const [shownFor, setShownFor] = useState<string | undefined>(undefined);
  const nav = useRef<HTMLElement>(null);
  const trail = useRef<HTMLOListElement>(null);
  const firstHidden = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const line = nav.current;
    if (line === null || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) =>
      setWidth(entries[0]?.contentRect.width ?? 0),
    );
    observer.observe(line);
    return () => observer.disconnect();
  }, []);
  const trailKey = JSON.stringify(steps.map((step) => [step.id, step.label]));
  const measureKey = `${trailKey}|${width}`;
  const expanded = shownFor === trailKey;
  const folding = !expanded && foldedFor === measureKey;
  useLayoutEffect(() => {
    const line = trail.current;
    if (expanded || folding || steps.length < 3 || line === null) return;
    if (line.scrollWidth > line.clientWidth) setFoldedFor(measureKey);
  }, [measureKey, expanded, folding]);
  // Pressing "…" puts the focus on the first step it showed. The effect runs only when a press sets the trail shown, so coming back to
  // the same trail later does not take the focus again.
  useLayoutEffect(() => {
    if (shownFor !== undefined) firstHidden.current?.focus();
  }, [shownFor]);
  const last = steps.length - 1;
  // A folded trail may be wider than the line only by its document step, which then shrinks with an ellipsis (its title has the full name).
  const lineClass = expanded
    ? undefined
    : folding
      ? 'is-one-line is-folded'
      : 'is-one-line';
  const more = (
    <li key="more">
      <button
        type="button"
        aria-label={strings.breadcrumbMore}
        onClick={() => setShownFor(trailKey)}
      >
        …
      </button>
    </li>
  );
  const item = (step: Step, index: number) => (
    <li
      key={step.id}
      aria-current={index === last ? 'location' : undefined}
      class={index === last ? undefined : 'crumb-step'}
      title={index === last ? step.label : undefined}
    >
      {index === last ? (
        step.label
      ) : (
        <button
          type="button"
          title={step.label}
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
      <ol ref={trail} class={lineClass}>
        <li>
          <button
            type="button"
            class="crumb-root"
            title={pageName}
            onClick={() => onPageList()}
          >
            {pageName}
          </button>
        </li>
        {steps.map((step, index) => {
          if (!folding || index === 0 || index === last)
            return item(step, index);
          return index === 1 ? more : null;
        })}
      </ol>
    </nav>
  );
}
