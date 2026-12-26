import {
  computed,
  type ReadonlySignal,
  type Signal,
  signal,
} from '@preact/signals';
import type { ChangedDocument, ConflictingDocument } from 'cms-contract';
import type { FieldError } from 'preview-protocol';
import {
  type FetchLike,
  getChanges,
  getDocument,
  publishChanges,
  saveChanges,
  undoChanges,
} from '../api/api.ts';
import {
  deletedMessage,
  deleteFailureMessages,
  failureMessages,
  type Message,
  publishFailureMessages,
  publishWarnings,
  renderFailedMessage,
  requiredEmptyMessage,
  requiredUncheckedMessage,
  saveFailureMessages,
  saveMessages,
  undoFailureMessages,
} from '../api/messages.ts';
import { en } from '../strings/en.ts';
import type { Strings } from '../strings/strings.ts';
import type { ActionPhase } from './action-states.ts';
import type { DraftEntry, DraftStore } from './draft-store.ts';

/** How long a finished Save or Publish keeps its past-tense label before its button is idle again. */
export const CONFIRM_MS = 4000;

/** What a publish said under the buttons, until the next edit, save, publish, delete, discard or undo: the commit it made (null
 *  when there was nothing to publish) and the time its answer came, as an ISO date. */
export interface PublishedNote {
  readonly commit: string | null;
  readonly at: string;
}

/** Why Publish is off, or the reasons it can be: the first that applies, in the order the user can act on them. */
export type PublishBlock =
  | 'restoring'
  | 'busy'
  | 'conflict'
  | 'unsaved'
  | 'nothing';

/** Whether the list of saved changes is the server's: not yet answered, answered, or the newest read failed or found only
 *  files that cannot be listed. Only a known list may be counted: an empty one that is not known says nothing about what
 *  is saved. */
export type ChangesState = 'unknown' | 'known' | 'failed';

export interface SaveWorkflow {
  readonly busy: ReadonlySignal<boolean>;
  readonly canSave: ReadonlySignal<boolean>;
  readonly canPublish: ReadonlySignal<boolean>;
  /** The cause that disables Publish, or undefined while it is enabled. */
  readonly publishBlock: ReadonlySignal<PublishBlock | undefined>;
  /** Where the last Save is: in flight, finished (its confirmation shows), refused, or idle. */
  readonly saveState: ReadonlySignal<ActionPhase>;
  /** Where the last Publish is, with the same phases. */
  readonly publishState: ReadonlySignal<ActionPhase>;
  readonly messages: ReadonlySignal<readonly Message[]>;
  /** The last publish's line under the buttons, until an edit or another action ends it; undefined when none. */
  readonly published: ReadonlySignal<PublishedNote | undefined>;
  /** Ends the publish line: a discard calls it, as the edits and the other actions do. */
  readonly changes: ReadonlySignal<readonly ChangedDocument[]>;
  readonly changesState: ReadonlySignal<ChangesState>;
  readonly conflicts: ReadonlySignal<readonly ConflictingDocument[]>;
  /** The key whose delete is waiting for its answer, or undefined. */
  readonly removing: ReadonlySignal<string | undefined>;
  changed(): void;
  /** Drops the error messages next to a document: a discard supersedes the save error it had. Other messages stay. */
  clearErrors(key: string): void;
  /** A document was edited: the error messages Save made of its value are worked out again. */
  edited(key: string): Promise<void>;
  refreshChanges(): Promise<void>;
  /** The count of changed files of a status answer. A new one reads the saved changes again, since another tab or a sync
   *  can change them. */
  changesetCounted(size: number | null): void;
  addConflict(conflict: ConflictingDocument): void;
  resolve(key: string, choice: 'keep' | 'discard'): Promise<void>;
  /** Takes saved changes back to the published version: the named documents, or every saved change with `'all'`. Their
   *  unsaved changes go too. True when the undo happened; a refusal says why in the messages, and a list out of date is read
   *  again. Not while a save or a publish runs. */
  undo(scope: readonly string[] | 'all'): Promise<boolean>;
  save(): Promise<void>;
  /** Deletes a document: the server removes its file at once (it is not part of a Save), and its draft is dropped. A
   *  document another one refers to is not deleted; the messages name the referrers. */
  remove(key: string): Promise<void>;
  publish(): Promise<void>;
  /** Called when the editor is torn down. Clears the confirmation timers and returns both buttons to idle. A request still in flight
   *  applies its result, but shows no confirmation and starts no timer. */
  dispose(): void;
}

/** Whether a document is still the entry Save submitted. The store replaces a document's entry object on every write, even a
 *  write that brings back an earlier value, so the entry's identity is the document's version. A value is not
 *  compared: a scalar edited 2 -> 3 -> 2 is equal to its submitted value again, and its late answer must not apply. */
function stillSubmitted(
  store: DraftStore,
  submitted: ReadonlyMap<string, DraftEntry>,
  document: string,
): boolean {
  const entry = submitted.get(document);
  return entry !== undefined && store.entry(document)?.peek() === entry;
}

/** The real timer: `setTimeout`, cancelled with `clearTimeout`. */
function scheduleTimeout(run: () => void, ms: number): () => void {
  const handle = setTimeout(run, ms);
  return () => clearTimeout(handle);
}

export function createSaveWorkflow(deps: {
  readonly fetchImpl: FetchLike;
  readonly store: DraftStore;
  readonly ready: ReadonlySignal<boolean>;
  readonly restored?: ReadonlySignal<boolean>;
  /** The documents of a page whose newest render failed: not saved, since the preview has no render of their value. */
  readonly renderFailed?: ReadonlySignal<readonly string[]>;
  /** What the pages whose last render failed had read, which the publish is told. */
  readonly failedReads?: () => readonly string[] | undefined;
  /** Whether a draft value leaves a required field empty: Save refuses it, and the form marks the field. It is given the value
   *  Save would send, so a later edit cannot change the verdict of the request. Undefined: the check could not be made. */
  readonly requiredEmpty?: (
    document: string,
    value: unknown,
  ) => Promise<boolean | undefined>;
  /** Marks the fields a save refused with a 422. */
  readonly onInvalid?: (errors: readonly FieldError[]) => void;
  /** The documents a save was accepted for: their marks from a refused save are gone. */
  readonly onAccepted?: (documents: readonly string[]) => void;
  readonly persist: (key: string) => void;
  readonly refresh: () => Promise<void>;
  readonly resolved?: (key: string) => void;
  /** A conflicted draft was discarded: called when the discard commits, so writes made before it are dropped. */
  readonly discarded?: (key: string) => void;
  /** A document was deleted: called when the delete commits, so its form closes. */
  readonly removed?: (key: string) => void;
  /** A saved change was undone and the document's unsaved changes were dropped with it: called after the draft is back to
   *  the published value, so the shell and the form are told as for a discard. */
  readonly reverted?: (key: string) => void;
  /** The name of a document, which the messages of an undo show. Without it the key is shown. */
  readonly nameOf?: (key: string) => string | undefined;
  /** A save was accepted and asked for a build. */
  readonly onRebuildAsked?: () => void;
  /** Runs `run` after `ms` and returns a function that cancels it. The default is `setTimeout`. */
  readonly schedule?: (run: () => void, ms: number) => () => void;
  /** The texts of the messages, read each time a message is made, so a change of language reaches the next one. The default is English. */
  readonly strings?: () => Strings;
}): SaveWorkflow {
  const schedule = deps.schedule ?? scheduleTimeout;
  const strings = deps.strings ?? (() => en);
  /** Set by dispose: a request that answers after it still applies its result, but shows no confirmation and starts no timer. */
  let disposed = false;
  const busy = signal(false);
  const saveState = signal<ActionPhase>('idle');
  const publishState = signal<ActionPhase>('idle');
  const messages = signal<readonly Message[]>([]);
  const publishedNote = signal<PublishedNote | undefined>(undefined);
  const changes = signal<readonly ChangedDocument[]>([]);
  const changesState = signal<ChangesState>('unknown');
  /** The newest read of the saved changes: the answer of an older one is dropped. */
  let newestRead = 0;
  /** The last count of changed files the status gave. */
  let counted: number | undefined;
  /** The count changed while a request ran: the list is read when it ends. */
  let readOwed = false;
  /** A read the user asked for is still owed its failure alert: a background read that supersedes it must not hide it. */
  let alertOwed = false;
  const conflicts = signal<readonly ConflictingDocument[]>([]);
  /** The key whose delete is in flight, or undefined: its open form takes no edit until the answer. */
  const removingKey = signal<string | undefined>(undefined);
  const addConflict = (conflict: ConflictingDocument) => {
    conflicts.value = [
      ...conflicts.peek().filter((item) => item.key !== conflict.key),
      conflict,
    ];
  };
  /** A read the user did not ask for leaves the message of their last action when it fails, unless a read the user asked for
   *  is owed its alert: that one is shown when the newest read fails. */
  async function readChanges(background: boolean) {
    const read = ++newestRead;
    if (!background) alertOwed = true;
    // A read after a failed one is looking again, and says so.
    if (changesState.peek() === 'failed') changesState.value = 'unknown';
    const answer = await getChanges(deps.fetchImpl);
    if (read !== newestRead) return;
    const alert = alertOwed;
    alertOwed = false;
    if (answer.ok) {
      const { documents, fileErrors } = answer.body;
      changes.value = documents;
      // Files that differ and cannot be listed are not "nothing to publish".
      changesState.value =
        documents.length === 0 && fileErrors.length > 0 ? 'failed' : 'known';
    } else {
      changesState.value = 'failed';
      if (!background || alert)
        messages.value = failureMessages(answer.failure, strings());
    }
  }
  const refreshChanges = () => readChanges(false);
  /** A save or a delete was accepted: a read that runs is out of date, and so is an empty list. */
  function changesOutdated() {
    newestRead += 1;
    if (changes.peek().length === 0) changesState.value = 'unknown';
  }
  /** The count is of files, not documents, so it is only compared with the count before it: an image can make the two
   *  differ for good. The first one tells something only when it has files and the list has none. */
  function changesetCounted(size: number | null) {
    if (size === null || size === counted) return;
    const news =
      counted !== undefined || (size > 0 && changes.peek().length === 0);
    counted = size;
    if (!news) return;
    if (busy.peek()) readOwed = true;
    else void readChanges(true);
  }
  /** This tab removed files from the changeset (a publish, a delete or an undo): the next count is compared with nothing, so a
   *  save of another tab that happens before the next status poll is read, not taken for the count this tab already saw. */
  function forgetCount() {
    counted = undefined;
  }
  /** Save's refusals of a document's value, which an edit of it may have made out of date; and, among them, those of an
   *  empty required field, which can be looked at again here. A conflict is not one: no edit ends it. */
  const ofValue = new WeakSet<Message>();
  const ofRequired = new WeakSet<Message>();
  /** The warnings and errors of a publish: the next publish drops them, and no other action does. */
  const ofPublish = new WeakSet<Message>();
  function marked(set: WeakSet<Message>, message: Message): Message {
    set.add(message);
    return message;
  }
  /** Drops these messages of one document, and those of them that name none. */
  function drop(key: string, set: WeakSet<Message>) {
    const shown = messages.peek();
    const kept = shown.filter(
      (message) =>
        !set.has(message) ||
        (message.field !== key && message.field !== undefined),
    );
    // An edit that ends no message draws nothing again.
    if (kept.length !== shown.length) messages.value = kept;
  }
  /** A document was edited: what Save said of its value goes, so no message outlives its cause. The one of an empty
   *  required field stays while the check still finds one; the site's own check needs the next Save. */
  async function edited(key: string) {
    drop(key, ofValue);
    const entry = deps.store.entry(key)?.peek();
    if (
      entry === undefined ||
      !messages
        .peek()
        .some((message) => message.field === key && ofRequired.has(message))
    )
      return;
    const empty = await deps.requiredEmpty?.(key, entry.value);
    // An edit made meanwhile has its own look at the newer value.
    if (empty === false && deps.store.entry(key)?.peek() === entry)
      drop(key, ofRequired);
  }
  /** Drops the error messages next to one document: a discard or an undo supersedes the save error it had. */
  function dropErrorsOf(key: string) {
    messages.value = messages
      .peek()
      .filter((message) => message.level !== 'error' || message.field !== key);
  }
  /** A draft an undo left with no published value to go back to: it is forgotten, its save is persisted as gone, and its form
   *  closes, as for a removed document. */
  function forgetDraft(key: string) {
    deps.store.forget(key);
    deps.persist(key);
    deps.removed?.(key);
  }
  /** The save conflicts of undone documents go: their drafts are gone or back to the published value, so a conflict left
   *  would keep Save and Publish off, and a keep or discard would write to a draft that no longer exists. */
  function dropConflictsOf(keys: ReadonlySet<string>) {
    const dropped = conflicts.peek().filter((item) => keys.has(item.key));
    if (dropped.length === 0) return;
    conflicts.value = conflicts.peek().filter((item) => !keys.has(item.key));
    for (const { key } of dropped) deps.resolved?.(key);
  }
  /** The keys of the documents that a saved change deleted: an undo that another deletion blocks names them. */
  function deletedKeysOf(list: readonly ChangedDocument[]): string[] {
    return list
      .filter((change) => change.status === 'deleted')
      .map((change) => change.key);
  }
  /** A request of this tab ended: the read the status asked for meanwhile starts. */
  function settled() {
    busy.value = false;
    if (!readOwed) return;
    readOwed = false;
    void readChanges(true);
  }
  /** A finished request keeps its past-tense label for CONFIRM_MS, then its button is idle. A new request or an edit ends it sooner. */
  function confirmation(state: Signal<ActionPhase>) {
    let stop: (() => void) | undefined;
    /** How many confirmations were shown or ended: a timer acts only while it is still the one shown. */
    let turn = 0;
    return {
      show() {
        stop?.();
        const mine = ++turn;
        state.value = 'done';
        stop = schedule(() => {
          if (mine === turn && state.peek() === 'done') state.value = 'idle';
        }, CONFIRM_MS);
      },
      end() {
        stop?.();
        stop = undefined;
        turn += 1;
        if (state.peek() === 'done') state.value = 'idle';
      },
    };
  }
  const saveConfirmation = confirmation(saveState);
  const publishConfirmation = confirmation(publishState);
  const version = signal(0);
  const changed = () => {
    // An edit after a save puts Save back: there is something new to save.
    saveConfirmation.end();
    // The publish line goes with any change of the drafts: an edit, a discard, or an accepted save, delete, undo or conflict.
    publishedNote.value = undefined;
    version.value += 1;
  };
  const canSave = computed(() => {
    version.value;
    return (
      deps.ready.value &&
      (deps.restored?.value ?? true) &&
      !busy.value &&
      conflicts.value.length === 0 &&
      deps.store.dirtyKeys().length > 0
    );
  });
  const publishBlock = computed((): PublishBlock | undefined => {
    version.value;
    if (!(deps.restored?.value ?? true)) return 'restoring';
    if (busy.value) return 'busy';
    if (conflicts.value.length > 0) return 'conflict';
    if (deps.store.dirtyKeys().length > 0) return 'unsaved';
    if (changesState.value === 'known' && changes.value.length === 0)
      return 'nothing';
    return undefined;
  });
  const canPublish = computed(() => publishBlock.value === undefined);
  return {
    busy,
    canSave,
    canPublish,
    publishBlock,
    saveState,
    publishState,
    messages,
    changes,
    changesState,
    conflicts,
    removing: removingKey,
    changed,
    clearErrors: dropErrorsOf,
    published: publishedNote,
    edited,
    addConflict,
    refreshChanges,
    changesetCounted,
    dispose() {
      disposed = true;
      saveConfirmation.end();
      publishConfirmation.end();
      saveState.value = 'idle';
      publishState.value = 'idle';
    },
    async resolve(key, choice) {
      const conflict = conflicts.peek().find((item) => item.key === key);
      if (conflict === undefined || busy.peek()) return;
      busy.value = true;
      try {
        let { revision, value } = conflict;
        if (revision !== null && value === undefined) {
          const answer = await getDocument(deps.fetchImpl, key);
          if (!answer.ok) {
            messages.value = failureMessages(answer.failure, strings());
            return;
          }
          revision = answer.body.revision;
          value = answer.body.value;
        }
        deps.store.saved(key, revision, value);
        if (choice === 'discard') {
          deps.store.discard(key);
          deps.discarded?.(key);
        }
        deps.persist(key);
        conflicts.value = conflicts.peek().filter((item) => item.key !== key);
        deps.resolved?.(key);
        changed();
        await deps.refresh();
      } finally {
        settled();
      }
    },
    async undo(scope) {
      if (busy.peek() || !(deps.restored?.peek() ?? true)) return false;
      if (scope !== 'all' && scope.length === 0) return false;
      const listed = changes.peek();
      const undone =
        scope === 'all'
          ? listed
          : listed.filter((change) => scope.includes(change.key));
      // A document the list does not hold is named with no revision: the answer is then a conflict, and the list is read again.
      const named = (
        scope === 'all'
          ? listed
          : scope.map((key) => ({
              key,
              revision:
                listed.find((change) => change.key === key)?.revision ?? null,
            }))
      ).map(({ key, revision }) => ({ document: key, revision }));
      busy.value = true;
      try {
        const answer = await undoChanges(
          deps.fetchImpl,
          scope === 'all'
            ? { all: true, documents: named }
            : { documents: named },
        );
        if (!answer.ok) {
          // A list out of date is read again, and so is one whose answer may have been committed (no code): the request is
          // not sent again with the revisions it named.
          if (
            answer.failure.code === undefined ||
            answer.failure.code === 'conflict'
          )
            await refreshChanges();
          messages.value = undoFailureMessages(
            answer.failure,
            strings(),
            deletedKeysOf(changes.peek()),
            (key) => deps.nameOf?.(key) ?? key,
          );
          return false;
        }
        // The undo happened, so a document whose published value cannot be read is not left on its old base: its draft is
        // forgotten, its unsaved changes go as the question said, and its form closes, so its next open reads the server.
        messages.value = [];
        const unread: Message[] = [];
        for (const change of undone) {
          if (change.status === 'created') {
            forgetDraft(change.key);
            continue;
          }
          if (deps.store.entry(change.key) === undefined) continue;
          // The published value is read back: the draft is then back to it, as a discard makes it.
          const published = await getDocument(deps.fetchImpl, change.key);
          if (!published.ok) {
            unread.push(...failureMessages(published.failure, strings()));
            forgetDraft(change.key);
            continue;
          }
          deps.store.saved(
            change.key,
            published.body.revision,
            published.body.value,
          );
          deps.store.discard(change.key);
          deps.persist(change.key);
          dropErrorsOf(change.key);
          deps.reverted?.(change.key);
        }
        messages.value = unread;
        dropConflictsOf(new Set(undone.map((change) => change.key)));
        forgetCount();
        changesOutdated();
        changed();
        if (answer.body.rebuild) deps.onRebuildAsked?.();
        await deps.refresh();
        await refreshChanges();
        return true;
      } finally {
        settled();
      }
    },
    async save() {
      if (!canSave.peek()) return;
      busy.value = true;
      saveConfirmation.end();
      saveState.value = 'running';
      try {
        const failed = new Set(deps.renderFailed?.peek() ?? []);
        const dirty = [...deps.store.entries()].filter(
          ([, entry]) => entry.dirty,
        );
        // A document of a page whose newest render failed is not saved: the preview has no render of its value.
        const refusals = dirty
          .filter(([document]) => failed.has(document))
          .map(([document]) =>
            marked(ofValue, renderFailedMessage(document, strings())),
          );
        // A document that leaves a required field empty is not saved: the site's check accepts an empty text.
        const candidates = dirty.filter(([document]) => !failed.has(document));
        // Without a check there is nothing to wait for, so the request starts at once.
        const verdicts =
          deps.requiredEmpty === undefined
            ? []
            : await Promise.all(
                candidates.map(([document, entry]) =>
                  deps.requiredEmpty?.(document, entry.value),
                ),
              );
        const empty = candidates
          .filter((_, index) => verdicts[index] === true)
          .map(([document]) => document);
        const unchecked = candidates
          .filter(
            (_, index) =>
              deps.requiredEmpty !== undefined && verdicts[index] === undefined,
          )
          .map(([document]) => document);
        refusals.push(
          ...empty.map((document) =>
            marked(ofRequired, requiredEmptyMessage(document, strings())),
          ),
          ...unchecked.map((document) =>
            marked(ofValue, requiredUncheckedMessage(document, strings())),
          ),
        );
        const sent = dirty.filter(
          ([document]) =>
            !failed.has(document) &&
            !empty.includes(document) &&
            !unchecked.includes(document),
        );
        const changes = sent.map(([document, entry]) => ({
          document,
          baseRevision: entry.baseRevision,
          data: entry.value,
        }));
        // The entry object each document is sent with: its version, checked when the answer comes.
        const submitted = new Map(sent);
        if (changes.length === 0) {
          messages.value = refusals;
          return;
        }
        const answer = await saveChanges(deps.fetchImpl, { changes });
        if (!answer.ok) {
          // A create the server refuses as a conflict is the `exists` refusal: a new document has no saved value to keep or discard.
          const created = new Set(
            changes
              .filter((change) => change.baseRevision === null)
              .map((change) => change.document),
          );
          if (answer.failure.code === 'conflict')
            for (const conflict of answer.failure.body.documents)
              if (!created.has(conflict.key)) addConflict(conflict);
          if (answer.failure.code === 'invalid')
            deps.onInvalid?.(
              answer.failure.body.errors
                // A document edited during the request is no longer the value that was refused: its mark would be stale,
                // and the document stays dirty for the next Save to check.
                .filter((issue) =>
                  stillSubmitted(deps.store, submitted, issue.key),
                )
                .map((issue) => ({
                  key: issue.key,
                  path: [...issue.path],
                  message: issue.message,
                })),
            );
          const answered = saveFailureMessages(
            answer.failure,
            created,
            strings(),
          );
          if (answer.failure.code === 'invalid')
            for (const message of answered) ofValue.add(message);
          messages.value = [...refusals, ...answered];
          return;
        }
        messages.value = [...refusals, ...saveMessages(answer.body, strings())];
        for (const change of changes) {
          if (!Object.hasOwn(answer.body.revisions, change.document)) continue;
          const revision = answer.body.revisions[change.document];
          if (revision === undefined) continue;
          deps.store.saved(change.document, revision, change.data);
          deps.persist(change.document);
        }
        deps.onAccepted?.(changes.map((change) => change.document));
        changesOutdated();
        changed();
        if (!disposed) saveConfirmation.show();
        if (answer.body.rebuild) deps.onRebuildAsked?.();
        await deps.refresh();
        await refreshChanges();
      } finally {
        settled();
        // A Save that did not finish (refused, failed, or with nothing to send) is an error: its button is idle again.
        if (saveState.peek() === 'running')
          saveState.value = disposed ? 'idle' : 'error';
      }
    },
    async remove(key) {
      const entry = deps.store.entry(key)?.peek();
      if (entry === undefined || busy.peek()) return;
      busy.value = true;
      removingKey.value = key;
      try {
        // A document the server does not have yet has no file there: dropping its draft is the whole delete.
        let rebuild = false;
        if (entry.baseRevision !== null) {
          const answer = await saveChanges(deps.fetchImpl, {
            changes: [
              {
                document: key,
                baseRevision: entry.baseRevision,
                deleted: true,
              },
            ],
          });
          if (!answer.ok) {
            // A stale base is a conflict the page resolves, as a save's is: after keep or discard, the next Delete sends the current revision.
            if (answer.failure.code === 'conflict')
              for (const conflict of answer.failure.body.documents)
                addConflict(conflict);
            messages.value = deleteFailureMessages(answer.failure, strings());
            return;
          }
          rebuild = answer.body.rebuild;
        }
        deps.store.forget(key);
        deps.persist(key);
        deps.removed?.(key);
        messages.value = [deletedMessage(key, strings())];
        forgetCount();
        changesOutdated();
        changed();
        // A delete can start a build, as a save does. The page is told before the status is read again, so a read that
        // started earlier does not end the update notice.
        if (rebuild) deps.onRebuildAsked?.();
        await deps.refresh();
        await refreshChanges();
      } finally {
        removingKey.value = undefined;
        settled();
      }
    },
    async publish() {
      if (!canPublish.peek()) return;
      busy.value = true;
      publishConfirmation.end();
      publishState.value = 'running';
      // The warnings and errors of the last publish are old news. The messages of saves and deletes are not this action's.
      messages.value = messages
        .peek()
        .filter((message) => !ofPublish.has(message));
      publishedNote.value = undefined;
      try {
        const answer = await publishChanges(
          deps.fetchImpl,
          deps.failedReads?.(),
        );
        const own = answer.ok
          ? publishWarnings(answer.body, strings())
          : publishFailureMessages(answer.failure, strings());
        messages.value = [
          ...messages.peek(),
          ...own.map((message) => marked(ofPublish, message)),
        ];
        if (answer.ok) {
          // The commit, or nothing to publish, is said under the buttons, not in the strip.
          publishedNote.value = {
            commit: answer.body.commit,
            at: new Date().toISOString(),
          };
          forgetCount();
          // A publish with nothing to publish keeps its message, and nothing was published, so there is no confirmation.
          if (answer.body.commit === null) publishState.value = 'idle';
          else if (!disposed) publishConfirmation.show();
          await deps.refresh();
          await refreshChanges();
        }
      } finally {
        settled();
        if (publishState.peek() === 'running')
          publishState.value = disposed ? 'idle' : 'error';
      }
    },
  };
}
