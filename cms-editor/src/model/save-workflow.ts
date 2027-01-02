import {
  computed,
  type ReadonlySignal,
  type Signal,
  signal,
} from '@preact/signals';
import type {
  ChangedDocument,
  ConflictingDocument,
  FieldTree,
  SaveRequest,
  StatusAnswerBody,
} from 'cms-contract';
import type { FieldError } from 'preview-protocol';
import {
  type ApiFailure,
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
  issueText,
  type Message,
  type NewOrDeleted,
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
import { hiddenDepthOf } from './breadcrumbs.ts';
import { type ConflictField, conflictFieldOf } from './conflict-fields.ts';
import { type NameContextOf, shownName } from './document-names.ts';
import { type DraftEntry, type DraftStore, sameValue } from './draft-store.ts';
import { pathKeyOf } from './expand-state.ts';
import { isMarkdown } from './field-values.ts';
import { discriminatorsOf } from './layout-kept.ts';
import { mergeValues } from './merge.ts';
import { heldWords } from './number-text.ts';
import type { FieldPath } from './paths.ts';
import { createPreviewWait } from './preview-wait.ts';
import { refusalLine } from './refusal.ts';

/** The documents that a refused check says are named and not there. */
const missingTargetsOf = (
  errors: readonly { readonly target?: string | undefined }[],
): string[] => errors.flatMap((issue) => issue.target ?? []);

/** How long a finished Save or Publish keeps its past-tense label before its button is idle again. */
export const CONFIRM_MS = 4000;

/** How long a refused save waits before the status bar says so: a second try that answers sooner is not announced. */
export const WAIT_NOTICE_MS = 1500;

/** What a publish said under the buttons, until the next edit, save, publish, delete, discard or undo: the commit it made (null
 *  when there was nothing to publish) and the time its answer came, as an ISO date. */
export interface PublishedNote {
  readonly commit: string | null;
  readonly at: string;
}

/** Why Publish is off, or the reasons it can be: the first that applies, in the order the user can act on them. */
export type PublishBlock =
  | 'signed-out'
  | 'restoring'
  | 'busy'
  | 'conflict'
  | 'unsaved'
  | 'nothing';

/** Whether the list of saved changes is the server's: not yet answered, answered, or the newest read failed or found only
 *  files that cannot be listed. Only a known list may be counted: an empty one that is not known says nothing about what
 *  is saved. */
export type ChangesState = 'unknown' | 'known' | 'failed';

interface Conflict extends ConflictingDocument {
  /** The fields to choose between. Without them the choice is for the whole document. */
  readonly fields?: readonly ConflictField[];
}

export interface SaveWorkflow {
  readonly busy: ReadonlySignal<boolean>;
  readonly canSave: ReadonlySignal<boolean>;
  readonly canPublish: ReadonlySignal<boolean>;
  /** The cause that disables Publish, or undefined while it is enabled. */
  readonly publishBlock: ReadonlySignal<PublishBlock | undefined>;
  /** Where the last Save is: in flight, finished (its confirmation shows), refused, or idle. */
  readonly saveState: ReadonlySignal<ActionPhase>;
  /** True while a save waits for the preview to check it, once the wait is long enough to be said. */
  readonly waitsForPreview: ReadonlySignal<boolean>;
  /** Where the last Publish is, with the same phases. */
  readonly publishState: ReadonlySignal<ActionPhase>;
  readonly messages: ReadonlySignal<readonly Message[]>;
  /** The last publish's line under the buttons, until an edit or another action ends it; undefined when none. */
  readonly published: ReadonlySignal<PublishedNote | undefined>;
  readonly changes: ReadonlySignal<readonly ChangedDocument[]>;
  readonly changesState: ReadonlySignal<ChangesState>;
  readonly conflicts: ReadonlySignal<readonly Conflict[]>;
  /** The key whose delete is waiting for its answer, or undefined. */
  readonly removing: ReadonlySignal<string | undefined>;
  /** A document's name, as its form shows it: never the key. The messages above the buttons use it. */
  nameOf(key: string): string;
  /** Ends the publish line: a discard calls it, as the edits and the other actions do. */
  changed(): void;
  /** Drops the error messages next to a document: a discard supersedes the save error it had. Other messages stay. */
  clearErrors(key: string): void;
  /** A document was edited: the error messages Save made of its value are worked out again. */
  edited(key: string): Promise<void>;
  /** Whether a message is Save's refusal of a document's value, which the list of what to check holds. */
  refuses(message: Message): boolean;
  refreshChanges(): Promise<void>;
  /** The count of changed files and of overwritten documents of a status answer. A new one reads the saved changes again,
   *  since another tab or a sync can change them. */
  changesetCounted(size: number | null, overwritten: number | null): void;
  addConflict(conflict: ConflictingDocument): void;
  /** `keep` and `discard` choose a side for the fields both changed, and join every other; `drop` discards the whole
   *  draft. */
  resolve(key: string, choice: 'keep' | 'discard' | 'drop'): Promise<void>;
  /** Takes saved changes back to the published version: the named documents, or every saved change with `'all'`. Their
   *  unsaved changes go too. True when the undo happened; a refusal says why in the messages, and a list out of date is read
   *  again. Not while a save or a publish runs. `accepted` is called at the server's yes, when the undone documents have
   *  left the list, before their published values are read. */
  undo(
    scope: readonly string[] | 'all',
    accepted?: () => void,
  ): Promise<boolean>;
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

const at = (level: Message['level'], text: string): Message => ({
  level,
  text,
});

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
  /** The required fields a draft value leaves empty, by their paths: Save refuses it, and the form marks them. It is given
   *  the value Save would send, so a later edit cannot change the verdict of the request. Undefined: the check could not
   *  be made. */
  readonly requiredEmpty?: (
    document: string,
    value: unknown,
  ) => Promise<readonly FieldPath[] | undefined>;
  /** Marks the fields a save refused with a 422. */
  readonly onInvalid?: (errors: readonly FieldError[]) => void;
  /** The documents a save was accepted for: their marks from a refused save are gone. */
  readonly onAccepted?: (documents: readonly string[]) => void;
  readonly persist: (key: string) => void;
  readonly refresh: () => Promise<void>;
  readonly resolved?: (key: string) => void;
  /** The field tree of a draft, which names the fields of a conflict. */
  readonly treeOf?: (
    key: string,
    value: unknown,
  ) => Promise<
    | {
        readonly tree: FieldTree;
        readonly format: string;
        readonly rootDiscriminator?: string;
      }
    | undefined
  >;
  /** A change saved elsewhere was joined into a draft, which now stands on `saved`. */
  readonly joined?: (
    key: string,
    revision: string | null,
    saved: unknown,
  ) => void;
  /** A conflicted draft was discarded: called when the discard commits, so writes made before it are dropped. */
  readonly discarded?: (key: string) => void;
  /** A document was deleted: called when the delete commits, so its form closes. */
  readonly removed?: (key: string) => void;
  /** A saved change was undone and the document's unsaved changes were dropped with it: called after the draft is back to
   *  the published value, so the shell and the form are told as for a discard. */
  readonly reverted?: (key: string) => void;
  /** The name the list gives a document, which the messages show. */
  readonly nameOf?: (key: string) => string | undefined;
  /** What names a document no list has, beside its draft's values. */
  readonly contextOf?: NameContextOf;
  /** Reads the lists that name these documents, when they were not read yet. */
  readonly readNames?: (keys: readonly string[]) => Promise<unknown>;
  /** A save was accepted and asked for a build. */
  readonly onRebuildAsked?: () => void;
  /** The newest answer of GET /api/status. With it, a save the preview could not check is sent again once it can. */
  readonly previewStatus?: () => StatusAnswerBody | undefined;
  /** The time in milliseconds, for the limit of that wait. The default is `Date.now`. */
  readonly now?: () => number;
  /** Runs `run` after `ms` and returns a function that cancels it. The default is `setTimeout`. */
  readonly schedule?: (run: () => void, ms: number) => () => void;
  /** True while the server refuses the editor's requests for lack of a session: Save and Publish then do nothing. */
  readonly signedOut?: ReadonlySignal<boolean>;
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
  const waitsForPreview = signal(false);
  const messages = signal<readonly Message[]>([]);
  const publishedNote = signal<PublishedNote | undefined>(undefined);
  const changes = signal<readonly ChangedDocument[]>([]);
  const changesState = signal<ChangesState>('unknown');
  /** The newest read of the saved changes: the answer of an older one is dropped. */
  let newestRead = 0;
  /** The last counts the status gave: the changed files, and the documents whose save replaced an upstream change. */
  let counted:
    | { readonly size: number; readonly overwritten: number }
    | undefined;
  /** The count changed while a request ran: the list is read when it ends. */
  let readOwed = false;
  /** A read the user asked for is still owed its failure alert: a background read that supersedes it must not hide it. */
  let alertOwed = false;
  const conflicts = signal<readonly Conflict[]>([]);
  /** Something saved elsewhere was taken into a draft, and the user has not been told. */
  let joinedElsewhere = false;
  /** The key whose delete is in flight, or undefined: its open form takes no edit until the answer. */
  const removingKey = signal<string | undefined>(undefined);
  function put(conflict: Conflict) {
    conflicts.value = [
      ...conflicts.peek().filter((item) => item.key !== conflict.key),
      conflict,
    ];
  }
  function dropConflict(key: string) {
    conflicts.value = conflicts.peek().filter((item) => item.key !== key);
  }
  /** The line that says what was joined, once. */
  function joinedLine(): Message[] {
    if (!joinedElsewhere) return [];
    joinedElsewhere = false;
    return [at('ok', strings().joinedElsewhere)];
  }
  /** The saved copy of a conflicted document, read when the refusal did not bring its value. */
  async function savedCopy({ key, revision, value }: ConflictingDocument) {
    if (revision === null || value !== undefined)
      return { ok: true as const, body: { revision, value } };
    return getDocument(deps.fetchImpl, key);
  }
  /** Joins the draft of a document with its saved copy, preferring one side for the fields both changed. */
  async function compare(
    key: string,
    saved: unknown,
    prefer: 'mine' | 'theirs',
  ) {
    const value = deps.store.entry(key)?.peek().value;
    const described = await deps.treeOf?.(key, value);
    return {
      described,
      // The draft as it is after the wait: it may have been edited meanwhile.
      ...mergeValues(
        deps.store.startedFrom(key),
        deps.store.entry(key)?.peek().value,
        saved,
        prefer,
        described && [
          ...discriminatorsOf(described.tree),
          // Two types of document are one question, as two types of block are.
          ...(described.rootDiscriminator === undefined
            ? []
            : [described.rootDiscriminator]),
        ],
      ),
    };
  }
  /** A conflict has ended: the draft is stored, and the form is told. */
  function done(key: string) {
    deps.persist(key);
    dropConflict(key);
    deps.resolved?.(key);
  }
  /** The draft now stands on the saved copy. */
  function take(
    key: string,
    revision: string | null,
    saved: unknown,
    value: unknown,
  ) {
    deps.store.rebase(key, revision, saved, value);
    deps.joined?.(key, revision, saved);
    done(key);
  }
  /** Compares a conflicted draft with what is saved now. With no field both changed, the two are joined; else the conflict
   *  names those fields. A deleted document is left as it is. True when nothing is left to ask. */
  async function settle(conflict: ConflictingDocument): Promise<boolean> {
    const { key } = conflict;
    // Without a saved copy and a draft there is nothing to compare: the choice is for the whole document.
    const answer =
      conflict.revision === null || deps.store.entry(key) === undefined
        ? undefined
        : await savedCopy(conflict);
    if (!answer?.ok || answer.body.value === undefined) {
      put(conflict);
      return false;
    }
    const { revision, value: saved } = answer.body;
    const started = deps.store.startedFrom(key);
    const { value, asked, described } = await compare(key, saved, 'mine');
    if (asked.length === 0) {
      joinedElsewhere ||= !sameValue(started, saved);
      take(key, revision, saved, value);
      changed();
      return true;
    }
    ask({ key, revision, value: saved }, { described, asked });
    return false;
  }
  /** Puts the notice of a conflict: the fields to choose between, or none when only the whole document can be chosen. */
  function ask(
    conflict: ConflictingDocument,
    {
      described,
      asked,
    }: Pick<Awaited<ReturnType<typeof compare>>, 'described' | 'asked'>,
  ) {
    const { key, revision, value } = conflict;
    // A path that names no field, such as the whole front matter, leaves only the choice for the whole document.
    const fields =
      described &&
      asked.every((path) => path.length > hiddenDepthOf(described.format, path))
        ? asked.map((path) =>
            conflictFieldOf(described.tree, described.format, value, path),
          )
        : [];
    put({ key, revision, value, ...(fields.length > 0 && { fields }) });
  }
  /** A conflict found outside a Save, such as a restored draft of a document that changed. */
  const addConflict = (conflict: ConflictingDocument) => {
    void settle(conflict).then((joined) => {
      if (joined) messages.value = [...messages.peek(), ...joinedLine()];
    });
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
    } else if (answer.failure.code !== 'signed-out') {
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
  /** The counts are only compared with the counts before them: the count of files is not the count of documents, since an
   *  image is a file too. A sync can replace an upstream change of a saved document without changing the count of files, so
   *  the overwritten count is compared as well. The first counts tell something only when one of them is above zero and the
   *  list has no documents. */
  function changesetCounted(size: number | null, overwritten: number | null) {
    if (size === null || overwritten === null) return;
    const before = counted;
    counted = { size, overwritten };
    if (before?.size === size && before.overwritten === overwritten) return;
    const news =
      before !== undefined ||
      ((size > 0 || overwritten > 0) && changes.peek().length === 0);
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
  function marked(set: WeakSet<Message>, message: Message): Message {
    set.add(message);
    return message;
  }
  /** Drops these messages of one document, and those of them that name none, but for the lines of the fields in `still`. */
  function drop(
    key: string,
    set: WeakSet<Message>,
    still: ReadonlySet<string> = new Set(),
  ) {
    const shown = messages.peek();
    const kept = shown.filter(
      (message) =>
        !set.has(message) ||
        (message.field !== key && message.field !== undefined) ||
        // A line with no path speaks of the document: it stays while any field is empty.
        (message.path === undefined
          ? still.size > 0
          : still.has(pathKeyOf(message.path))),
    );
    // An edit that ends no message draws nothing again.
    if (kept.length !== shown.length) messages.value = kept;
  }
  /** A document was edited: what Save said of its value goes, so no message outlives its cause. A line of an empty
   *  required field stays while the check still finds that field empty; the site's own check needs the next Save. */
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
    if (empty !== undefined && deps.store.entry(key)?.peek() === entry)
      drop(key, ofRequired, new Set(empty.map(pathKeyOf)));
  }
  /** A document's name in a message, as its form shows it. */
  const nameOf = (key: string): string =>
    shownName(
      key,
      deps.nameOf?.(key),
      deps.store.entry(key)?.peek().value,
      deps.contextOf?.(key),
    );
  /** Reads the lists of the documents a message names, when they were not read yet, so the message names them as their form
   *  does. A list that fails to read leaves the names as they are: the message is shown all the same. */
  const readNamed = async (keys: readonly string[]): Promise<void> => {
    if (keys.length === 0) return;
    try {
      await deps.readNames?.(keys);
    } catch {
      // The names stay as the lists have them.
    }
  };
  /** The documents a refusal names beside its own, as users of one or as a missing reference, may be of a list never read:
   *  they are read first, so they have their titles. */
  const readReferrers = async (failure: ApiFailure): Promise<void> => {
    if (failure.code === 'referenced-by')
      await readNamed(failure.body.referrers);
    if (failure.code === 'invalid')
      await readNamed(missingTargetsOf(failure.body.errors));
  };
  /** The names of the documents deleted here: once one is gone, no list and no draft holds its name. */
  const removedNames = new Map<string, string>();
  /** The documents of `sent` that a publish creates or deletes, each with its name. */
  const newOrDeletedOf = (sent: readonly ChangedDocument[]): NewOrDeleted[] =>
    sent
      .filter((change) => change.status !== 'modified')
      .map(({ key, status, value }) => {
        const deleted = status === 'deleted';
        const name =
          (deleted ? removedNames.get(key) : undefined) ??
          shownName(
            key,
            deps.nameOf?.(key),
            deps.store.entry(key)?.peek().value ?? value,
          );
        return { key, name, deleted };
      });
  /** The documents a failed publish names: the referrers of a refusal, the documents of an invalid answer, and for a failed
   *  build the documents of `sent` that are new or deleted. */
  const namedByFailure = (
    failure: ApiFailure,
    sent: readonly ChangedDocument[],
  ): readonly string[] => {
    if (failure.code === 'build-failed')
      return newOrDeletedOf(sent).map((document) => document.key);
    if (failure.code === 'referenced-by') return failure.body.referrers;
    if (failure.code === 'invalid')
      return [
        ...failure.body.errors.map((issue) => issue.key),
        ...missingTargetsOf(failure.body.errors),
      ];
    return [];
  };
  /** The lines of a document the check or the site refused, each naming its field. When the document cannot be described,
   *  the plain message `otherwise` stands for them all. */
  async function refusedLines(
    key: string,
    value: unknown,
    refused: readonly {
      readonly path: FieldPath;
      readonly message?: string;
      /** Said as they are, whatever the draft holds. */
      readonly words?: string;
      /** The path is one of the schema's, which for a Markdown document names a field of its front matter. */
      readonly ofSchema?: boolean;
    }[],
    otherwise: (message: string | undefined) => Message,
  ): Promise<Message[]> {
    if (refused.length === 0) return [];
    const described = await deps.treeOf?.(key, value);
    // With no field to name, the lines of several fields would read the same: one says it.
    if (described === undefined) return [otherwise(refused[0]?.message)];
    return refused.map(({ path: given, message, words, ofSchema }) => {
      // The value holds the front matter under `data`. A property can have that name too, so the path's own first name
      // does not say which of the two it starts from.
      const path =
        ofSchema === true && given.length > 0 && isMarkdown(described.format)
          ? ['data', ...given]
          : given;
      return {
        level: 'error' as const,
        field: key,
        path,
        ...refusalLine(described, value, path, message, strings(), words),
      };
    });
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
      !deps.signedOut?.value &&
      deps.ready.value &&
      (deps.restored?.value ?? true) &&
      !busy.value &&
      conflicts.value.length === 0 &&
      deps.store.dirtyKeysChanged().value.length > 0
    );
  });
  const publishBlock = computed((): PublishBlock | undefined => {
    version.value;
    if (deps.signedOut?.value) return 'signed-out';
    if (!(deps.restored?.value ?? true)) return 'restoring';
    if (busy.value) return 'busy';
    if (conflicts.value.length > 0) return 'conflict';
    if (deps.store.dirtyKeysChanged().value.length > 0) return 'unsaved';
    if (changesState.value === 'known' && changes.value.length === 0)
      return 'nothing';
    return undefined;
  });
  const canPublish = computed(() => publishBlock.value === undefined);
  /** A save is done. With something refused beside it, the button does not say "saved": it is idle again, and the
   *  message says what was saved. */
  async function accepted(rebuild: boolean, whole = true) {
    changesOutdated();
    changed();
    if (!disposed && whole) saveConfirmation.show();
    if (rebuild) deps.onRebuildAsked?.();
    await deps.refresh();
    await refreshChanges();
  }
  /** Sends the save. While the answer is that the preview could not check it, which is said before anything is written, the
   *  same request waits and is sent again. Any other answer, and no answer, is returned as it comes. */
  async function saveWhenChecked(request: SaveRequest) {
    let answer = await saveChanges(deps.fetchImpl, request);
    const status = deps.previewStatus;
    let wait: (() => Promise<boolean>) | undefined;
    let stopNotice: (() => void) | undefined;
    while (
      status !== undefined &&
      !answer.ok &&
      answer.failure.code === 'preview-unavailable'
    ) {
      if (wait === undefined) {
        wait = createPreviewWait({
          status,
          schedule,
          now: deps.now ?? Date.now,
        });
        stopNotice = schedule(() => {
          waitsForPreview.value = true;
        }, WAIT_NOTICE_MS);
      }
      if (!(await wait())) break;
      answer = await saveChanges(deps.fetchImpl, request);
    }
    stopNotice?.();
    waitsForPreview.value = false;
    return answer;
  }
  /** One save of the dirty documents. True when it was refused only for changes that are now joined, so it can be sent
   *  again; `first` is false for that second try, which does not ask for a third. */
  async function send(first: boolean): Promise<boolean> {
    const failed = new Set(deps.renderFailed?.peek() ?? []);
    const pending = new Set(deps.store.dirtyKeys());
    const dirty = [...deps.store.entries()].filter(([document]) =>
      pending.has(document),
    );
    // A document of a page whose newest render failed is not saved: the preview has no render of its value.
    const refusals = dirty
      .filter(([document]) => failed.has(document))
      .map(([document]) =>
        marked(ofValue, renderFailedMessage(document, strings())),
      );
    // A document with a text a field has not written is not saved: its draft holds the value from before that text.
    const unwritten = new Set<string>();
    for (const [document, entry] of dirty) {
      const held = deps.store.heldTexts(document);
      if (held.length === 0 || failed.has(document)) continue;
      unwritten.add(document);
      const lines = await refusedLines(
        document,
        entry.value,
        held.map(({ path, text }) => ({
          path,
          words: heldWords(text, strings()),
        })),
        (): Message => ({
          level: 'error',
          field: document,
          text: heldWords(held[0]?.text ?? '', strings()),
        }),
      );
      for (const line of lines) refusals.push(marked(ofValue, line));
    }
    // A document that leaves a required field empty is not saved: the site's check accepts an empty text.
    const candidates = dirty.filter(
      ([document]) => !failed.has(document) && !unwritten.has(document),
    );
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
      .filter((_, index) => (verdicts[index]?.length ?? 0) > 0)
      .map(([document]) => document);
    const unchecked = candidates
      .filter(
        (_, index) =>
          deps.requiredEmpty !== undefined && verdicts[index] === undefined,
      )
      .map(([document]) => document);
    for (const [index, [document, entry]] of candidates.entries()) {
      const paths = verdicts[index] ?? [];
      // A document with nothing missing is not waited for.
      if (paths.length === 0) continue;
      const lines = await refusedLines(
        document,
        entry.value,
        paths.map((path) => ({ path })),
        () => requiredEmptyMessage(document, strings()),
      );
      for (const line of lines) refusals.push(marked(ofRequired, line));
    }
    refusals.push(
      ...unchecked.map((document) =>
        marked(ofValue, requiredUncheckedMessage(document, strings())),
      ),
    );
    const sent = dirty.filter(
      ([document]) =>
        !failed.has(document) &&
        !unwritten.has(document) &&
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
    const versions = new Map(dirty);
    /** A refusal of a value that was edited since says nothing of the value there is now. */
    const current = (list: readonly Message[]) =>
      list.filter(
        (message) =>
          !(ofValue.has(message) || ofRequired.has(message)) ||
          message.field === undefined ||
          stillSubmitted(deps.store, versions, message.field),
      );
    if (changes.length === 0) {
      messages.value = [...current(refusals), ...joinedLine()];
      // The draft that was to be sent again is now what is saved: the save is done.
      if (!first && refusals.length === 0) await accepted(false);
      return false;
    }
    const answer = await saveWhenChecked({ changes });
    if (!answer.ok) {
      // A create the server refuses as a conflict is the `exists` refusal: a new document has no saved value to keep or discard.
      const created = new Set(
        changes
          .filter((change) => change.baseRevision === null)
          .map((change) => change.document),
      );
      let again = false;
      if (answer.failure.code === 'conflict') {
        const { documents } = answer.failure.body;
        const found = documents.filter(({ key }) => !created.has(key));
        const settled: boolean[] = [];
        for (const conflict of found) settled.push(await settle(conflict));
        again =
          found.length > 0 &&
          found.length === documents.length &&
          !settled.includes(false);
        if (again && first) return true;
      }
      await readReferrers(answer.failure);
      if (answer.failure.code === 'invalid')
        deps.onInvalid?.(
          answer.failure.body.errors
            // A document edited during the request is no longer the value that was refused: its mark would be stale,
            // and the document stays dirty for the next Save to check.
            .filter((issue) => stillSubmitted(deps.store, submitted, issue.key))
            .map((issue) => ({
              key: issue.key,
              path: [...issue.path],
              // The field says it in the editor's words, as the list of messages does.
              message: issueText(issue, strings(), nameOf),
            })),
        );
      let answered = saveFailureMessages(
        answer.failure,
        created,
        strings(),
        nameOf,
      );
      if (
        answer.failure.code === 'invalid' &&
        answer.failure.body.errors.length > 0
      ) {
        const lines: Message[] = [];
        for (const issue of answer.failure.body.errors) {
          const words = issueText(issue, strings(), nameOf);
          lines.push(
            ...(await refusedLines(
              issue.key,
              submitted.get(issue.key)?.value,
              // Only the image rewrite names its refusal with a code, and its path is already one of the value's.
              [
                {
                  path: issue.path,
                  message: words,
                  // A missing reference is the schema's own refusal, so its path is one of the schema's.
                  ofSchema:
                    issue.code === undefined ||
                    issue.code === 'reference-missing',
                },
              ],
              () => ({ level: 'error', field: issue.key, text: words }),
            )),
          );
        }
        answered = lines;
      }
      if (answer.failure.code === 'invalid')
        for (const message of answered) ofValue.add(message);
      messages.value = [
        ...current([...refusals, ...answered]),
        ...(again ? [at('error', strings().saveChangedAgain)] : []),
        ...joinedLine(),
      ];
      return false;
    }
    const refused = current(refusals);
    // Beside a refusal, what was saved is said first: without it the refusal reads as if nothing had been.
    const saved =
      refused.length === 0
        ? []
        : [
            at(
              'ok',
              strings().savedToo(
                changes.map(({ document }) => nameOf(document)),
              ),
            ),
          ];
    messages.value = [
      ...saved,
      ...refused,
      ...saveMessages(answer.body, strings()),
      ...joinedLine(),
    ];
    for (const change of changes) {
      if (!Object.hasOwn(answer.body.revisions, change.document)) continue;
      const revision = answer.body.revisions[change.document];
      if (revision === undefined) continue;
      deps.store.saved(change.document, revision, change.data);
      deps.persist(change.document);
    }
    deps.onAccepted?.(changes.map((change) => change.document));
    await accepted(answer.body.rebuild, refused.length === 0);
    return false;
  }
  return {
    nameOf,
    busy,
    canSave,
    canPublish,
    publishBlock,
    saveState,
    waitsForPreview,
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
    refuses: (message) => ofValue.has(message) || ofRequired.has(message),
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
        const answer = await savedCopy(conflict);
        if (!answer.ok) {
          messages.value = failureMessages(answer.failure, strings());
          return;
        }
        const { revision, value } = answer.body;
        // Without fields the choice is for the whole document: discarding keeps nothing of the draft.
        const whole = conflict.fields === undefined && choice === 'discard';
        if (
          choice === 'drop' ||
          whole ||
          revision === null ||
          value === undefined ||
          deps.store.entry(key) === undefined
        ) {
          deps.store.saved(key, revision, value);
          if (choice !== 'keep') deps.store.discard(key);
          done(key);
        } else {
          const side = choice === 'keep' ? 'mine' : 'theirs';
          const merged = await compare(key, value, side);
          // The draft may have been edited under the notice. A field that is now to choose and is not named there would
          // lose one side unseen: the notice names it first, and the choice waits for the next press.
          const named = new Set(
            conflict.fields?.map(({ path }) => pathKeyOf(path)),
          );
          if (
            conflict.fields &&
            merged.asked.some((path) => !named.has(pathKeyOf(path)))
          ) {
            ask({ key, revision, value }, merged);
            return;
          }
          take(key, revision, value, merged.value);
        }
        if (choice !== 'keep') deps.discarded?.(key);
        changed();
        await deps.refresh();
      } finally {
        settled();
      }
    },
    async undo(scope, accepted) {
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
          await readReferrers(answer.failure);
          messages.value = undoFailureMessages(
            answer.failure,
            strings(),
            deletedKeysOf(changes.peek()),
            nameOf,
          );
          return false;
        }
        // The undo happened, so a document whose published value cannot be read is not left on its old base: its draft is
        // forgotten, its unsaved changes go as the question said, and its form closes, so its next open reads the server.
        messages.value = [];
        // The undone rows leave at once: a read of the list that started before the yes would bring them back.
        const gone = new Set(undone.map((change) => change.key));
        newestRead += 1;
        changes.value = changes
          .peek()
          .filter((change) => !gone.has(change.key));
        changesState.value = 'known';
        // A new document goes at once, with its row: one made again under its key while the others are read is not it.
        for (const change of undone)
          if (change.status === 'created') forgetDraft(change.key);
        accepted?.();
        // The published values are read side by side.
        const reads = new Map(
          await Promise.all(
            undone
              .filter(
                ({ key, status }) =>
                  status !== 'created' && deps.store.entry(key) !== undefined,
              )
              .map(
                async ({ key }) =>
                  [key, await getDocument(deps.fetchImpl, key)] as const,
              ),
          ),
        );
        const unread: Message[] = [];
        for (const change of undone) {
          // The published value was read back: the draft is then back to it, as a discard makes it.
          const published = reads.get(change.key);
          if (published === undefined) continue;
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
        dropConflictsOf(gone);
        forgetCount();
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
      joinedElsewhere = false;
      try {
        // Refused over changes that could all be joined: the save goes on by itself, once.
        if (await send(true)) await send(false);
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
            // A stale base is a conflict, joined or asked as a save's is: the next Delete sends the current revision.
            if (answer.failure.code === 'conflict')
              for (const conflict of answer.failure.body.documents)
                await settle(conflict);
            await readReferrers(answer.failure);
            messages.value = [
              ...deleteFailureMessages(answer.failure, strings(), nameOf),
              ...joinedLine(),
            ];
            return;
          }
          rebuild = answer.body.rebuild;
        }
        // Read before the draft goes: a new document is named by it.
        const deleted = nameOf(key);
        removedNames.set(key, deleted);
        deps.store.forget(key);
        deps.persist(key);
        deps.removed?.(key);
        messages.value = [deletedMessage(deleted, strings())];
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
      // The strip starts empty: the messages of the last action are old news, and a publish's own answer replaces them.
      messages.value = [];
      publishedNote.value = undefined;
      // The saved changes this publish sends: a save made elsewhere while it runs does not change what it says.
      const sent = changes.peek();
      try {
        const answer = await publishChanges(
          deps.fetchImpl,
          deps.failedReads?.(),
        );
        // The warnings and the invalid issues name their documents, so their lists are read first.
        await readNamed(
          answer.ok
            ? [...answer.body.overwritten, ...answer.body.renamed].map(
                (entry) => entry.key,
              )
            : namedByFailure(answer.failure, sent),
        );
        const own = answer.ok
          ? publishWarnings(answer.body, strings(), nameOf)
          : publishFailureMessages(
              answer.failure,
              strings(),
              nameOf,
              newOrDeletedOf(sent),
            );
        messages.value = own;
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
