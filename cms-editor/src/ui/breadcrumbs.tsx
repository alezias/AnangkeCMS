// The trail on the form's top bar: the steps of the focused field, `field › field`, empty until a field has the focus. The
// document's name is before it. A field step calls `reveal` of the shared
// expand state (opens the containers above it, scrolls, focuses the first control). The last step is where you are, so it is
// plain text with `aria-current`, not a link.
// A field is shown on the page from its own "Show in preview" button in the form, which asks the shell to scroll the frame.
// When the trail does not fit on one line, its steps shrink, and those between the first and the last fold into one "…"
// button that shows them in place when pressed (a button, not a menu, so Tab, Enter and Space are all it needs). The trail
// is measured again when the width or the steps change.
// Which field path: the field that has the focus inside the form, updated on `focusin`. When the focus leaves the form the line
// keeps the last path (the simpler choice: it still says where the user was, and a click on a step does not blank the line
// before it acts). It starts again, empty, when another document opens.

import type { FieldSegment } from 'cms-contract';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  fieldCrumbsOf,
  focusedPathOf,
  hiddenDepthOf,
  stepLabelsOf,
} from '../model/breadcrumbs.ts';
import { type DocumentSession, switchOf } from '../model/document-session.ts';
import { pathKeyOf } from '../model/expand-state.ts';
import { dataOf, fieldPathOf, isMarkdown } from '../model/field-values.ts';
import type { Strings } from '../strings/strings.ts';

export interface BreadcrumbsProps {
  readonly session: DocumentSession;
  readonly strings: Strings;
  /** The path the line shows in place of the focused field's: what is at the top of the view, while the focused field is
   *  out of it. */
  readonly at?: readonly FieldSegment[] | undefined;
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

export function Breadcrumbs({ session, strings, at }: BreadcrumbsProps) {
  const open = session.current.value;
  // The path is kept with the open it was seen in: another open (even of the same key) shows the document alone again.
  const [seen, setSeen] = useState<Seen | undefined>(undefined);
  useEffect(() => {
    const onFocusIn = (event: FocusEvent): void => {
      const target = event.target;
      // The line's own steps are no field.
      if (
        !(target instanceof Element) ||
        target.closest(FORM) === null ||
        target.closest('.breadcrumbs') !== null
      )
        return;
      const path = focusedPathOf(target);
      if (path !== undefined)
        setSeen({ generation: session.current.peek()?.generation, path });
    };
    document.addEventListener('focusin', onFocusIn);
    return () => document.removeEventListener('focusin', onFocusIn);
  }, [session]);
  if (open === undefined) return null;
  const focused =
    at ??
    (seen !== undefined && seen.generation === open.generation
      ? seen.path
      : NO_PATH);
  // The switch sits in the form's heading, not in its body, so the focus on it adds no step.
  const onSite = switchOf(open);
  const onSwitch =
    onSite !== undefined &&
    pathKeyOf(focused) ===
      pathKeyOf(fieldPathOf(isMarkdown(open.format), onSite.rule.field));
  const shown = onSwitch ? NO_PATH : focused;
  const hidden = hiddenDepthOf(open.format, shown);
  const steps: Step[] = fieldCrumbsOf(
    shown,
    { item: strings.breadcrumbItem, emptyName: strings.breadcrumbEmptyName },
    hidden,
    stepLabelsOf(
      open.tree.fields,
      shown.slice(hidden),
      // Read without subscribing: typing does not draw the trail again.
      dataOf(isMarkdown(open.format), session.value.peek()),
    ),
  ).map(
    (crumb): Step => ({
      id: pathKeyOf(crumb.path),
      label: crumb.label,
      act: () => session.expand.reveal(crumb.path, 'form'),
    }),
  );
  return <Trail steps={steps} strings={strings} />;
}

interface TrailProps {
  readonly steps: readonly Step[];
  readonly strings: Strings;
}

/**
 * The line itself, drawn while a document is open. It stays on one line, so its height never changes with the focus. A trail with
 * two steps or more that overflows is folded (the steps between the first and the last become one "…" button), and a trail the
 * user showed in full wraps. What was measured and what was shown belong to the trail they were found for (its key, and for the
 * measure its width too), so a new trail or width starts again from the whole trail without an effect to reset anything.
 */
function Trail({ steps, strings }: TrailProps) {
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
    if (expanded || folding || steps.length < 2 || line === null) return;
    if (line.scrollWidth > line.clientWidth) setFoldedFor(measureKey);
  }, [measureKey, expanded, folding]);
  // Pressing "…" puts the focus on the first step it showed. The effect runs only when a press sets the trail shown, so coming back to
  // the same trail later does not take the focus again.
  useLayoutEffect(() => {
    if (shownFor !== undefined) firstHidden.current?.focus();
  }, [shownFor]);
  const last = steps.length - 1;
  // A folded trail's first step shrinks with an ellipsis when it must (its title has the full name).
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
      // A trail shown in full can be wider than its line: a Tab to the current step scrolls to it.
      tabIndex={expanded && index === last ? 0 : undefined}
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
  // A browser leaves a step that is partly in view where it is, so the line that scrolls brings the focused one in whole.
  const reveal = (event: FocusEvent) => {
    if (event.target instanceof Element)
      event.target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  return (
    <nav aria-label={strings.breadcrumbLabel} class="breadcrumbs" ref={nav}>
      <ol
        ref={trail}
        class={lineClass}
        onFocusCapture={expanded ? reveal : undefined}
      >
        {steps.map((step, index) => {
          if (!folding || index === 0 || index === last)
            return item(step, index);
          return index === 1 ? more : null;
        })}
      </ol>
    </nav>
  );
}
