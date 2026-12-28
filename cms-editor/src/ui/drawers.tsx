// The two drawers at the foot of the panel: every document with unsaved changes, and every saved change that waits for a
// publish, from any page. Which drawers are open is kept while the editor is open. A discard or an undo is asked about
// first, in the place of its drawer's rows: there is one question at a time.

import { effect, type ReadonlySignal } from '@preact/signals';
import type { ChangedDocument } from 'cms-contract';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { ChangesState } from '../model/save-workflow.ts';
import type { Strings } from '../strings/strings.ts';
import { type Question, useEscape } from './ask-box.tsx';
import { Drawer, type DrawerId } from './drawer.tsx';
import { undoAllQuestionOf, undoQuestionOf } from './undo-question.ts';

export interface DrawersProps {
  /** The documents with a dirty draft. */
  readonly unsaved: readonly string[];
  /** True while the drafts of the last visit are not restored yet, so `unsaved` may be too short. */
  readonly restoring: boolean;
  /** True while they are being read, not after a read that failed. */
  readonly restorePending: boolean;
  /** True when the newest read of them failed for some document. */
  readonly restoreFailed: boolean;
  readonly saved: readonly ChangedDocument[];
  readonly savedState: ChangesState;
  /** Reads the saved changes again, after a failed read. */
  readonly onRetry: () => void;
  /** True while a save or a publish runs. */
  readonly busy: ReadonlySignal<boolean>;
  readonly openDocument?: string | undefined;
  readonly nameOf?: ((key: string) => string | undefined) | undefined;
  readonly strings: Strings;
  readonly onOpen: (key: string) => void;
  /** Discards the drafts of these documents. True when each is gone. */
  readonly onDiscard: (keys: readonly string[]) => Promise<boolean>;
  /** Undoes the saved changes of these documents, or of all of them. True when they are undone. */
  readonly onUndo: (scope: readonly string[] | 'all') => Promise<boolean>;
}

/** What is asked, in which drawer: about one document, or about all. */
interface Asking {
  readonly drawer: DrawerId;
  readonly key: string | undefined;
  /** For a question about all: the documents it was asked for. */
  readonly documents: string;
  readonly height: number;
}

/** What the live line under the drawers says: a count of each announcement, so the same line twice is read out again. */
interface Announcement {
  readonly text: string;
  readonly id: number;
}

const linkOf = (drawer: DrawerId, key: string | undefined): string =>
  key === undefined
    ? `.drawer-${drawer} .drawer-all`
    : `.drawer-${drawer} li[data-key="${CSS.escape(key)}"] .drawer-link`;

export function Drawers({
  unsaved,
  restoring,
  restorePending,
  restoreFailed,
  saved,
  savedState,
  onRetry,
  busy,
  openDocument,
  nameOf,
  strings,
  onOpen,
  onDiscard,
  onUndo,
}: DrawersProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState({ unsaved: false, saved: false });
  const [asking, setAsking] = useState<Asking | undefined>(undefined);
  /** The last discard or undo that was confirmed: its line is read out. */
  const [announced, setAnnounced] = useState<Announcement | undefined>(
    undefined,
  );
  /** Where the focus goes after a draw: the first of these that exists. */
  const [focus, setFocus] = useState<readonly string[] | undefined>(undefined);
  const blocked = busy.value || restoring;

  // A save or a publish takes the question away, even one that ends before the next draw.
  useEffect(
    () =>
      effect(() => {
        if (busy.value) setAsking(undefined);
      }),
    [busy],
  );

  const unsavedNote =
    restoring && (restorePending || unsaved.length === 0)
      ? restoreFailed && !restorePending
        ? strings.unsavedNotRestored
        : strings.restoringUnsaved
      : unsaved.length === 0
        ? strings.noUnsaved
        : undefined;
  const savedNote =
    savedState === 'unknown'
      ? strings.lookingForSaved
      : savedState === 'failed'
        ? strings.savedNotRead
        : saved.length === 0
          ? strings.nothingToPublish
          : undefined;
  // An emptied drawer is closed, so it does not open by itself when a row comes back.
  useEffect(() => {
    if (unsaved.length === 0)
      setOpen((current) => ({ ...current, unsaved: false }));
    if (savedState === 'known' && saved.length === 0)
      setOpen((current) => ({ ...current, saved: false }));
  }, [unsaved.length, saved.length, savedState]);

  const noteOf = (drawer: DrawerId): string | undefined =>
    drawer === 'unsaved' ? unsavedNote : savedNote;
  const keysOf = (drawer: DrawerId): readonly string[] =>
    drawer === 'unsaved' ? unsaved : saved.map((change) => change.key);
  /** The documents a drawer lists, in any order; a saved one with its revision and whether it has unsaved changes, which
   *  an undo takes too. */
  const documentsOf = (drawer: DrawerId): string =>
    JSON.stringify(
      drawer === 'unsaved'
        ? [...unsaved].sort()
        : saved
            .map(({ key, revision }) =>
              JSON.stringify([key, revision, unsaved.includes(key)]),
            )
            .sort(),
    );
  // A question goes away when its document is no longer in its drawer's list, and one about all when the list is no longer
  // of the documents it was asked for: the red button never does more, or other, than what was asked.
  const asked =
    asking !== undefined &&
    noteOf(asking.drawer) === undefined &&
    (asking.key === undefined
      ? asking.documents === documentsOf(asking.drawer)
      : keysOf(asking.drawer).includes(asking.key))
      ? asking
      : undefined;
  // Read before the draw takes the question away: only a focus that is inside it goes back to the link about all.
  const heldByAll =
    asking !== undefined &&
    asking.key === undefined &&
    asked === undefined &&
    wrap.current
      ?.querySelector(`.drawer-${asking.drawer} .drawer-ask`)
      ?.contains(document.activeElement) === true;
  useLayoutEffect(() => {
    if (asking === undefined || asked !== undefined) return;
    setAsking(undefined);
    if (heldByAll)
      setFocus([
        linkOf(asking.drawer, undefined),
        `.drawer-${asking.drawer} .drawer-toggle`,
        `.drawer-${asking.drawer} .drawer-note`,
      ]);
  }, [asking, asked]);

  useLayoutEffect(() => {
    if (focus === undefined) return;
    setFocus(undefined);
    for (const selector of focus) {
      const target = wrap.current?.querySelector<HTMLElement>(selector);
      if (target) {
        target.focus();
        return;
      }
    }
  }, [focus]);

  const ask = (drawer: DrawerId, key: string | undefined): void => {
    if (blocked) return;
    const body = wrap.current?.querySelector<HTMLElement>(
      `.drawer-${drawer} .drawer-body`,
    );
    setAsking({
      drawer,
      key,
      documents: documentsOf(drawer),
      height: body?.offsetHeight ?? 0,
    });
  };
  const cancel = (): void => {
    if (asked === undefined) return;
    setAsking(undefined);
    setFocus([linkOf(asked.drawer, asked.key)]);
  };
  const confirm = async (): Promise<void> => {
    if (asked === undefined || blocked) return;
    const { drawer, key } = asked;
    const list = keysOf(drawer);
    const at = key === undefined ? -1 : list.indexOf(key);
    const near = at === -1 ? [] : [list[at + 1], list[at - 1]];
    setAsking(undefined);
    if (drawer === 'unsaved') {
      if (await onDiscard(key === undefined ? list : [key]))
        setAnnounced((last) => ({
          text: strings.discardedLine,
          id: (last?.id ?? 0) + 1,
        }));
    } else if (await onUndo(key === undefined ? 'all' : [key])) {
      setAnnounced((last) => ({
        text: strings.undoneLine,
        id: (last?.id ?? 0) + 1,
      }));
    }
    // A discard or an undo that failed keeps its row, and the focus goes back to its link; else to the next row's, the
    // previous one's, and at last to the drawer's line.
    setFocus([
      linkOf(drawer, key),
      ...near
        .filter((next) => next !== undefined)
        .map((next) => linkOf(drawer, next)),
      `.drawer-${drawer} .drawer-toggle`,
      `.drawer-${drawer} .drawer-note`,
    ]);
  };
  /** The question of a drawer, when one is asked of it: the drawer's own words and button. */
  const questionOf = (drawer: DrawerId): Question | undefined => {
    if (asked === undefined || asked.drawer !== drawer) return undefined;
    const { key, height } = asked;
    const confirmAsked = () => void confirm();
    if (drawer === 'unsaved')
      return {
        text:
          key === undefined
            ? strings.askDiscardAll(unsaved.length)
            : strings.askDiscardOne(nameOf?.(key) ?? key),
        confirmLabel:
          key === undefined ? strings.discardAll : strings.discardDraft,
        cancelLabel: strings.cancel,
        widestLink: strings.discardAll,
        height,
        confirm: confirmAsked,
        cancel,
      };
    const unsavedSaved = saved.filter((change) =>
      unsaved.includes(change.key),
    ).length;
    const change =
      key === undefined ? undefined : saved.find((item) => item.key === key);
    if (key !== undefined && change === undefined) return undefined;
    return {
      text:
        change === undefined
          ? undoAllQuestionOf(saved.length, unsavedSaved, strings)
          : undoQuestionOf(
              change,
              nameOf?.(change.key) ?? change.key,
              unsaved.includes(change.key),
              strings,
            ),
      confirmLabel: key === undefined ? strings.undoAll : strings.undoDiscard,
      cancelLabel: strings.cancel,
      widestLink: strings.undoAll,
      height,
      confirm: confirmAsked,
      cancel,
    };
  };

  useEscape(asked, wrap, cancel, () => setAsking(undefined));

  const toggle = (id: DrawerId): void => {
    if (open[id] && asking?.drawer === id) setAsking(undefined);
    setOpen((current) => ({ ...current, [id]: !current[id] }));
  };

  return (
    <div
      class="drawers"
      ref={wrap}
      // The rows come under the pointer when a drawer opens: the second click of a double click does nothing here.
      onClickCapture={(event) => {
        if (event.detail > 1) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
    >
      <Drawer
        id="unsaved"
        title={strings.unsavedGroup(unsaved.length)}
        note={unsavedNote}
        rows={unsaved.map((key) => ({ key, openable: true }))}
        open={open.unsaved}
        onToggle={() => toggle('unsaved')}
        openDocument={openDocument}
        nameOf={nameOf}
        onOpen={onOpen}
        action={{
          label: strings.discardDraft,
          nameFor: strings.discardNamed,
          press: (key) => ask('unsaved', key),
        }}
        all={{
          label: strings.discardAll,
          press: () => ask('unsaved', undefined),
        }}
        blocked={blocked}
        question={questionOf('unsaved')}
      />
      <Drawer
        id="saved"
        title={strings.savedGroup(saved.length)}
        note={savedNote}
        noteAction={
          savedState === 'failed' && (
            <button
              type="button"
              class="btn-text drawer-link"
              onClick={onRetry}
            >
              {strings.tryAgain}
            </button>
          )
        }
        rows={saved.map(({ key, status, overwritten }) => ({
          key,
          tag: status === 'modified' ? undefined : strings.changeStates[status],
          openable: status !== 'deleted',
          // A deleted document has no line: the words speak of a saved version, and a deletion is not one.
          note:
            overwritten === undefined || status === 'deleted'
              ? undefined
              : strings.overwrittenLine,
        }))}
        open={open.saved}
        onToggle={() => toggle('saved')}
        openDocument={openDocument}
        nameOf={nameOf}
        onOpen={onOpen}
        action={{
          label: strings.undoDiscard,
          nameFor: strings.undoNamed,
          press: (key) => ask('saved', key),
        }}
        all={{ label: strings.undoAll, press: () => ask('saved', undefined) }}
        blocked={blocked}
        question={questionOf('saved')}
      />
      <p role="status" class="visually-hidden">
        {announced && <span key={announced.id}>{announced.text}</span>}
      </p>
    </div>
  );
}
