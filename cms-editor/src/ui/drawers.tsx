// The two drawers at the foot of the panel: every document with unsaved changes, and every saved change that waits for a
// publish, from any page. Which drawers are open is kept while the editor is open. A discard is asked about first, in the
// place of the drawer's rows: there is one question at a time, and it offers no undo.

import { effect, type ReadonlySignal } from '@preact/signals';
import type { ChangedDocument } from 'cms-contract';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { ChangesState } from '../model/save-workflow.ts';
import type { Strings } from '../strings/strings.ts';
import { Drawer } from './drawer.tsx';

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
}

/** What is asked: about one document, or about all. */
interface Asking {
  readonly key: string | undefined;
  readonly height: number;
}

const DRAWER = '.drawer-unsaved';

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
}: DrawersProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState({ unsaved: false, saved: false });
  const [asking, setAsking] = useState<Asking | undefined>(undefined);
  /** How many discards were confirmed: each is announced. */
  const [discards, setDiscards] = useState(0);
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

  // The question goes away when its document is no longer unsaved.
  const asked =
    asking !== undefined &&
    unsavedNote === undefined &&
    (asking.key === undefined || unsaved.includes(asking.key))
      ? asking
      : undefined;
  useEffect(() => {
    if (asking !== undefined && asked === undefined) setAsking(undefined);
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

  const linkOf = (key: string | undefined): string =>
    key === undefined
      ? `${DRAWER} .drawer-all`
      : `${DRAWER} li[data-key="${CSS.escape(key)}"] .drawer-link`;

  const ask = (key: string | undefined): void => {
    if (blocked) return;
    const body = wrap.current?.querySelector<HTMLElement>(
      `${DRAWER} .drawer-body`,
    );
    setAsking({ key, height: body?.offsetHeight ?? 0 });
  };
  const cancel = (): void => {
    if (asked === undefined) return;
    setAsking(undefined);
    setFocus([linkOf(asked.key)]);
  };
  const confirm = async (): Promise<void> => {
    if (asked === undefined || blocked) return;
    const keys = asked.key === undefined ? unsaved : [asked.key];
    const at = asked.key === undefined ? -1 : unsaved.indexOf(asked.key);
    const near = at === -1 ? [] : [unsaved[at + 1], unsaved[at - 1]];
    setAsking(undefined);
    if (await onDiscard(keys)) setDiscards((count) => count + 1);
    // A discard that failed keeps its row, and the focus goes back to its link; else to the next row's, the previous one's,
    // and at last to the line.
    setFocus([
      linkOf(asked.key),
      ...near.filter((key) => key !== undefined).map(linkOf),
      `${DRAWER} .drawer-toggle`,
      `${DRAWER} .drawer-note`,
    ]);
  };

  // Escape cancels from anywhere in the editor. It moves the focus only from the drawers, or from nowhere: someone who
  // went on to a field of the form keeps it. A dialog, and whatever took the key before, keep their Escape. The listener is
  // set as the question is drawn: a deferred effect would miss a key pressed right after.
  useLayoutEffect(() => {
    if (asked === undefined) return;
    const cancelOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if ((event.target as Element).closest('dialog') !== null) return;
      event.preventDefault();
      const active = document.activeElement;
      if (active === document.body || wrap.current?.contains(active)) cancel();
      else setAsking(undefined);
    };
    document.addEventListener('keydown', cancelOnEscape);
    return () => document.removeEventListener('keydown', cancelOnEscape);
  }, [asked]);

  const toggle = (id: 'unsaved' | 'saved'): void => {
    if (id === 'unsaved' && open.unsaved) setAsking(undefined);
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
          press: ask,
        }}
        all={{ label: strings.discardAll, press: () => ask(undefined) }}
        blocked={blocked}
        question={
          asked === undefined
            ? undefined
            : {
                text:
                  asked.key === undefined
                    ? strings.askDiscardAll(unsaved.length)
                    : strings.askDiscardOne(nameOf?.(asked.key) ?? asked.key),
                confirmLabel:
                  asked.key === undefined
                    ? strings.discardAll
                    : strings.discardDraft,
                cancelLabel: strings.cancel,
                widestLink: strings.discardAll,
                height: asked.height,
                confirm: () => void confirm(),
                cancel,
              }
        }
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
        rows={saved.map(({ key, status }) => ({
          key,
          tag: status === 'modified' ? undefined : strings.changeStates[status],
          openable: status !== 'deleted',
        }))}
        open={open.saved}
        onToggle={() => toggle('saved')}
        openDocument={openDocument}
        nameOf={nameOf}
        onOpen={onOpen}
      />
      <p role="status" class="visually-hidden">
        {discards > 0 && <span key={discards}>{strings.discardedLine}</span>}
      </p>
    </div>
  );
}
