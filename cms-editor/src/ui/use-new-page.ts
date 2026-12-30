// What follows Create in New page. The preview goes to the new page once the draft can be drawn, and until then, or when it
// cannot show the page, a line takes its place: the fields to fill in, or that a publish comes first. The line about menus
// stays over the form until the first save. All of it lasts while the editor is open.
import { effect } from '@preact/signals';
import { type FieldSegment, samePage } from 'cms-contract';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { DocumentSession } from '../model/document-session.ts';
import {
  fieldNamesOf,
  type NamedDocument,
  outcomeOf,
  unfilledOf,
} from '../model/new-page.ts';
import type { Shell, ShellView } from '../shell/shell.ts';
import type { Strings } from '../strings/strings.ts';

interface Asked {
  readonly key: string;
  /** With the site's base. */
  readonly path: string;
  /** `waiting`: to be asked for once nothing is left to fill in. `later`: it was asked for and did not show. `left`: the
   *  person asked for another page, so the preview is theirs. */
  readonly stage: 'waiting' | 'asked' | 'later' | 'left';
  /** It did not show the last time either, so the line that says so stays while it is asked for again. */
  readonly again: boolean;
  /** The pages loaded when it was last asked for, or when it did not show. */
  readonly loads: number;
  /** The pages the person had asked for then. */
  readonly navigations: number;
}

/** The line that takes the preview's place. */
type NewPageCover =
  | { readonly kind: 'fill'; readonly fields: string }
  | { readonly kind: 'later' };

interface NewPageState {
  /** A new page was made: `path` is its address, with the site's base. */
  start(key: string, path: string): void;
  /** Asks again for the page of the open new page, and says true; false for any other page, which is shown as usual. */
  seeAgain(path: string): boolean;
  /** Whether the open document takes the line about menus. */
  readonly hint: boolean;
  readonly cover: NewPageCover | undefined;
}

export function useNewPage({
  session,
  shell,
  view,
  saved,
  strings,
}: {
  readonly session: DocumentSession;
  readonly shell: Shell;
  readonly view: ShellView;
  /** Whether the open document has been saved. */
  readonly saved: boolean;
  readonly strings: Strings;
}): NewPageState {
  const [page, setPage] = useState<Asked | undefined>(undefined);
  const made = useRef(new Set<string>());
  const open = session.current.value;
  const openKey = open?.key;
  const here = page !== undefined && page.key === openKey;
  /** The fields to fill in, for the page that waits for them. */
  const [unfilled, setUnfilled] = useState<
    { readonly key: string; readonly fields: string } | undefined
  >(undefined);

  const namesOf = (
    document: NamedDocument,
    paths: readonly (readonly FieldSegment[])[],
  ): string =>
    fieldNamesOf(document, paths, {
      item: strings.breadcrumbItem,
      address: strings.addressName,
      join: strings.fieldPathLabel,
    }).join(', ');

  // The value is read in an effect of its own, so typing draws the App again only when the fields to fill in change.
  const waiting = here && page.stage === 'waiting';
  useEffect(() => {
    if (!waiting) return;
    return effect(() => {
      const value = session.value.value;
      const now = session.current.peek();
      if (now === undefined) return;
      const document = { ...now, value };
      const fields = namesOf(document, unfilledOf(document));
      setUnfilled((before) =>
        before?.key === now.key && before.fields === fields
          ? before
          : { key: now.key, fields },
      );
    });
  }, [waiting, openKey, strings]);

  useEffect(() => {
    if (page === undefined || !here || page.stage === 'left') return;
    if (shell.navigations() !== page.navigations) {
      setPage({ ...page, stage: 'left' });
      return;
    }
    if (page.stage === 'waiting') return;
    const outcome = outcomeOf(view, page.path, page.loads);
    if (outcome === 'shown') setPage(undefined);
    else if (page.stage === 'asked' && outcome === 'elsewhere')
      setPage({ ...page, stage: 'later', loads: view.frameLoads });
    // The frame was loaded again, as after a publish and its build: the page is asked for once more.
    else if (page.stage === 'later' && view.frameLoads > page.loads)
      setPage({ ...page, stage: 'waiting', again: true });
  }, [view, page, here]);

  useEffect(() => {
    if (!waiting || view.frameText !== undefined) return;
    if (unfilled?.key !== page.key || unfilled.fields !== '') return;
    // A page the person asked for meanwhile is not taken from them.
    if (shell.navigations() !== page.navigations) return;
    const loads = shell.view.peek().frameLoads;
    shell.openPage(page.path);
    setPage({
      ...page,
      stage: 'asked',
      loads,
      navigations: shell.navigations(),
    });
  }, [waiting, unfilled, view.frameText]);

  const coverOf = (): NewPageCover | undefined => {
    if (!here || page.stage === 'left' || view.frameText !== undefined)
      return undefined;
    const later = page.again ? ({ kind: 'later' } as const) : undefined;
    if (page.stage === 'later') return { kind: 'later' };
    if (page.stage === 'waiting')
      return unfilled?.key === page.key && unfilled.fields !== ''
        ? { kind: 'fill', fields: unfilled.fields }
        : later;
    // The preview refused the draft: the fields it names are the ones to fill in.
    const errors = view.draftErrors.filter((error) => error.key === page.key);
    if (!view.lastValid || errors.length === 0 || open === undefined)
      return later;
    const fields = namesOf(
      { ...open, value: session.value.peek() },
      errors.map((error) => error.path),
    );
    return fields === '' ? later : { kind: 'fill', fields };
  };

  return {
    start(key, path) {
      made.current.add(key);
      setUnfilled(undefined);
      setPage({
        key,
        path,
        stage: 'waiting',
        again: false,
        loads: 0,
        navigations: shell.navigations(),
      });
    },
    seeAgain(path) {
      if (page === undefined || !here || !samePage(path, page.path))
        return false;
      setPage({
        ...page,
        stage: 'waiting',
        again: false,
        navigations: shell.navigations(),
      });
      return true;
    },
    hint: openKey !== undefined && !saved && made.current.has(openKey),
    cover: coverOf(),
  };
}
