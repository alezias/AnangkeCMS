// The kinds New page offers, and what follows Create. The preview goes to the new page once the draft can be drawn, and until
// then, or when it cannot show the page, a line takes its place: the fields to fill in, or that a publish comes first. A page
// of a kind with no permalink is first asked for its address, which the site's own code gives for the draft. The line about
// menus stays over the form until the first save. All of it lasts while the editor is open.
import { effect } from '@preact/signals';
import {
  type DraftPageBody,
  type FieldSegment,
  type PageKindsBody,
  type SchemaBody,
  samePage,
  withBase,
} from 'cms-contract';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { ApiResult } from '../api/api.ts';
import type { DocumentSession } from '../model/document-session.ts';
import {
  fieldNamesOf,
  type NamedDocument,
  outcomeOf,
  type PageKind,
  pageKindsOf,
  unfilledOf,
} from '../model/new-page.ts';
import type { Shell, ShellView } from '../shell/shell.ts';
import type { Strings } from '../strings/strings.ts';
import { ASK_AGAIN_MS } from './use-document-page.ts';

/** How long a draft rests before its address is asked for. */
export const ADDRESS_PAUSE_MS = 600;

/** The requests New page makes of the server. */
export interface NewPageRequests {
  readonly kinds: () => Promise<ApiResult<PageKindsBody>>;
  readonly address: (
    key: string,
    value: unknown,
  ) => Promise<ApiResult<DraftPageBody>>;
}

interface Asked {
  readonly key: string;
  /** With the site's base. Undefined until the site has said it, for a kind with no permalink. */
  readonly path: string | undefined;
  /** `waiting`: to be asked for once nothing is left to fill in. `later`: it was asked for and did not show. `left`: the
   *  person asked for another page, so the preview is theirs. */
  readonly stage: 'waiting' | 'asked' | 'later' | 'left';
  /** It did not show the last time either, so the line that says so stays while it is asked for again. */
  readonly again: boolean;
  /** The frame's loads when it was last asked for: only a later one says whether it showed. */
  readonly loads: number;
  /** The build the frame was on then: it is asked for again only on another one. */
  readonly build: string | undefined;
  /** The pages the person had asked for then. */
  readonly navigations: number;
}

/** The line that takes the preview's place. */
type NewPageCover =
  | { readonly kind: 'fill'; readonly fields: string }
  | { readonly kind: 'later' };

/** The answer for a draft whose address is not told: the fields to fill in, or none. */
interface Untold {
  readonly key: string;
  readonly fields: string;
}

/** The collections whose entries have pages, asked again while the server is still finding out, and for each new build. */
function usePagedCollections(
  requests: NewPageRequests | undefined,
  build: string | undefined,
): ReadonlySet<string> {
  const [names, setNames] = useState<ReadonlySet<string>>(new Set<string>());
  useEffect(() => {
    if (requests === undefined) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async (): Promise<void> => {
      const answer = await requests.kinds();
      if (!live) return;
      if (answer.ok) setNames(new Set(answer.body.collections));
      if (!answer.ok || answer.body.pending === true)
        timer = setTimeout(() => void ask(), ASK_AGAIN_MS);
    };
    void ask();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [build]);
  return names;
}

interface NewPageState {
  /** The kinds offered. */
  readonly kinds: readonly PageKind[];
  /** A new page was made: `path` is its address, with the site's base, when it is already known. */
  start(key: string, path: string | undefined): void;
  /** Asks again for the page of the open new page, and says true; false for any other page, which is shown as usual. */
  seeAgain(path: string): boolean;
  /** Whether the open document takes the line about menus. */
  readonly hint: boolean;
  readonly cover: NewPageCover | undefined;
  /** The new page's address, with the site's base, while a line stands in its place. */
  readonly address: string | undefined;
}

export function useNewPage({
  session,
  shell,
  view,
  saved,
  strings,
  entries,
  base,
  requests,
}: {
  readonly session: DocumentSession;
  readonly shell: Shell;
  readonly view: ShellView;
  /** Whether the open document has been saved. */
  readonly saved: boolean;
  readonly strings: Strings;
  /** The schema's collections, by name. */
  readonly entries:
    | ReadonlyMap<string, SchemaBody['collections'][number]>
    | undefined;
  readonly base: string | undefined;
  /** Without it no kind without a permalink is offered. */
  readonly requests: NewPageRequests | undefined;
}): NewPageState {
  const paged = usePagedCollections(requests, view.frameBuild);
  const kinds = useMemo(
    () => pageKindsOf([...(entries?.values() ?? [])], paged),
    [entries, paged],
  );
  const [untold, setUntold] = useState<Untold | undefined>(undefined);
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

  // A page with no address yet asks for it once nothing is left to fill in, and again whenever the draft has rested after a
  // change, until the site can say it.
  const unaddressed =
    waiting && page.path === undefined && unfilled?.fields === ''
      ? page.key
      : undefined;
  /** The request for an address that is under way: the site lists its pages for each, so there is only one at a time. */
  const asking = useRef<Promise<unknown> | undefined>(undefined);
  useEffect(() => {
    if (unaddressed === undefined || requests === undefined) return;
    let live = true;
    let busy = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const rest = (ms: number): void => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        void ask();
      }, ms);
    };
    const ask = async (): Promise<void> => {
      // The one under way asks for the newest value when it answers.
      if (busy) return;
      busy = true;
      await asking.current;
      if (!live) return;
      const value = session.value.peek();
      const request = requests.address(unaddressed, value);
      asking.current = request;
      const answer = await request;
      busy = false;
      if (!live) return;
      // An answer for a draft that has changed since is dropped. While it still changes, the pause asks.
      if (session.value.peek() !== value) {
        if (timer === undefined) void ask();
        return;
      }
      // A request that failed says nothing of the draft: it is made again, with no line meanwhile.
      if (!answer.ok) {
        setUntold(undefined);
        rest(ASK_AGAIN_MS);
        return;
      }
      const { path, errors = [] } = answer.body;
      if (path !== undefined) {
        setPage((now) =>
          now?.key === unaddressed
            ? { ...now, path: withBase(base, path) }
            : now,
        );
        return;
      }
      const now = session.current.peek();
      setUntold({
        key: unaddressed,
        fields: now === undefined ? '' : namesOf({ ...now, value }, errors),
      });
    };
    const stop = effect(() => {
      // Read so that each change of the draft starts the pause again.
      session.value.value;
      rest(ADDRESS_PAUSE_MS);
    });
    return () => {
      live = false;
      stop();
      clearTimeout(timer);
    };
  }, [unaddressed, view.frameBuild, strings]);

  useEffect(() => {
    if (page === undefined || !here || page.stage === 'left') return;
    if (shell.navigations() !== page.navigations) {
      setPage({ ...page, stage: 'left' });
      return;
    }
    if (page.stage === 'waiting' || page.path === undefined) return;
    const outcome = outcomeOf(view, page.path, page.loads);
    if (outcome === 'shown') setPage(undefined);
    else if (page.stage === 'asked' && outcome === 'elsewhere')
      setPage({ ...page, stage: 'later' });
    // The site was built again, as after a publish: the page is asked for once more. A load of the same build is not a
    // reason to: the answer would be the same, again and again.
    else if (page.stage === 'later' && view.frameBuild !== page.build)
      setPage({ ...page, stage: 'waiting', again: true });
  }, [view, page, here]);

  useEffect(() => {
    if (!waiting || page.path === undefined || view.frameText !== undefined)
      return;
    if (unfilled?.key !== page.key || unfilled.fields !== '') return;
    // A page the person asked for meanwhile is not taken from them.
    if (shell.navigations() !== page.navigations) return;
    const { frameLoads: loads, frameBuild: build } = shell.view.peek();
    shell.openPage(page.path);
    setPage({
      ...page,
      stage: 'asked',
      loads,
      build,
      navigations: shell.navigations(),
    });
  }, [waiting, page?.path, unfilled, view.frameText]);

  const coverOf = (): NewPageCover | undefined => {
    if (!here || page.stage === 'left' || view.frameText !== undefined)
      return undefined;
    const later = page.again ? ({ kind: 'later' } as const) : undefined;
    if (page.stage === 'later') return { kind: 'later' };
    if (page.stage === 'waiting') {
      if (unfilled?.key === page.key && unfilled.fields !== '')
        return { kind: 'fill', fields: unfilled.fields };
      if (page.path !== undefined || untold?.key !== page.key) return later;
      return untold.fields === ''
        ? { kind: 'later' }
        : { kind: 'fill', fields: untold.fields };
    }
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

  const cover = coverOf();
  return {
    kinds,
    start(key, path) {
      made.current.add(key);
      setUnfilled(undefined);
      setUntold(undefined);
      setPage({
        key,
        path,
        stage: 'waiting',
        again: false,
        loads: 0,
        build: undefined,
        navigations: shell.navigations(),
      });
    },
    seeAgain(path) {
      if (page?.path === undefined || !here || !samePage(path, page.path))
        return false;
      setPage({
        ...page,
        stage: 'waiting',
        // The line stays while the page is asked for again, so the page the frame is on does not show through.
        again: page.stage === 'later' || page.again,
        navigations: shell.navigations(),
      });
      return true;
    },
    hint: openKey !== undefined && !saved && made.current.has(openKey),
    cover,
    address: cover === undefined ? undefined : page?.path,
  };
}
