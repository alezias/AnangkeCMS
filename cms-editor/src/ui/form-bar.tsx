// The slim bar that stays at the top of the form once the heading has scrolled away: the way back, the document's name and
// the section the person is in. It lies over the form from a slot of no height, so nothing in the form moves when it comes or
// goes, and while it does not show it is out of the tab order and hidden from assistive technology.
import type { FieldSegment } from 'cms-contract';
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { focusedPathOf } from '../model/breadcrumbs.ts';
import type { DocumentSession } from '../model/document-session.ts';
import type { Strings } from '../strings/strings.ts';
import { Breadcrumbs } from './breadcrumbs.tsx';

/** The bar's height, as the stylesheet sets it. */
export const BAR_HEIGHT = 44;

export interface FormBarProps {
  readonly session: DocumentSession;
  readonly strings: Strings;
  /** The document's name. */
  readonly name: string;
  /** The way back from the form. */
  readonly back: ComponentChildren;
}

/** What the bar shows: nothing, the trail of the focused field, or the trail of a path (as `pathKeyOf` writes it). */
type Shown = undefined | '' | string;

/**
 * What the bar shows for where the form is scrolled to. It shows once the heading's top has passed the top of the view. The
 * trail is the focused field's while that field is in view, else that of the innermost list item or group at the top.
 */
function shownOf(slot: HTMLElement, focused: Element | undefined): Shown {
  const form = slot.closest('section.form');
  const title = form?.querySelector('.doc-title')?.getBoundingClientRect();
  const top = slot.getBoundingClientRect().top;
  // A heading that is not laid out has not scrolled away.
  if (!form || !title || title.height === 0 || title.top > top - 1)
    return undefined;
  const covered = Math.max(
    top + BAR_HEIGHT,
    form.querySelector('.see-on')?.getBoundingClientRect().bottom ?? 0,
  );
  // The pane's bottom, or the window's where the page is what scrolls.
  const bottom = Math.min(
    window.innerHeight,
    form.parentElement?.getBoundingClientRect().bottom ?? 0,
  );
  if (focused?.isConnected) {
    const box = focused.getBoundingClientRect();
    if (box.bottom > covered && box.top < bottom) return '';
  }
  // The last one in the document's order is the innermost. A closed one has no box.
  const at = [...form.querySelectorAll('[data-path]')]
    .reverse()
    .find((item) => {
      const box = item.getBoundingClientRect();
      return box.top <= covered + 1 && box.bottom > covered + 1;
    });
  return at?.getAttribute('data-path') ?? '[]';
}

export function FormBar({ session, strings, name, back }: FormBarProps) {
  const slot = useRef<HTMLDivElement>(null);
  const focused = useRef<Element | undefined>(undefined);
  const [shown, setShown] = useState<Shown>(undefined);
  const update = (): void => {
    if (slot.current !== null) setShown(shownOf(slot.current, focused.current));
  };
  const generation = session.current.value?.generation;
  // Another document starts with no focused field.
  useLayoutEffect(() => {
    focused.current = undefined;
    update();
  }, [generation]);
  useEffect(() => {
    const onFocusIn = (event: FocusEvent): void => {
      const target = event.target;
      // A button that is no field (the bar's own, Show in preview) keeps the field that had the focus.
      if (
        target instanceof Element &&
        target.closest('section.form') !== null &&
        focusedPathOf(target) !== undefined
      )
        focused.current = target;
      update();
    };
    // Captured: a scroll of an element does not bubble, and the form scrolls in its pane or with the page.
    document.addEventListener('scroll', update, true);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      document.removeEventListener('scroll', update, true);
      document.removeEventListener('focusin', onFocusIn);
    };
  }, []);
  const at: readonly FieldSegment[] | undefined = shown
    ? (JSON.parse(shown) as FieldSegment[])
    : undefined;
  return (
    <div class="form-bar-slot" ref={slot}>
      <div class="form-bar" hidden={shown === undefined}>
        {shown !== undefined && (
          <>
            {back}
            <span class="bar-name" title={name}>
              {name}
            </span>
          </>
        )}
        {/* Drawn while the bar is hidden too, so it knows the field that had the focus. */}
        <Breadcrumbs session={session} strings={strings} at={at} />
      </div>
    </div>
  );
}
