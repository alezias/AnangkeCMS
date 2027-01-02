// The messages the editor shows for each answer of a save, a delete and a publish, and for each failed request. A message has
// a level, which the page colors, and a field when it belongs next to one document's form. The module names no DOM type and
// holds no text of its own: each text is a key of `Strings`, read when the message is made. Text the server wrote passes
// through as it came.
import type { ErrorFields, PublishBody, SaveBody } from 'cms-contract';
import { en } from '../strings/en.ts';
import type { Strings } from '../strings/strings.ts';
import type { ApiFailure, CodedFailure } from './api.ts';

type MessageLevel = 'ok' | 'warning' | 'error';

export interface Message {
  readonly level: MessageLevel;
  readonly text: string;
  /** The key of the document whose form the message belongs next to. */
  readonly field?: string;
  /** `text` itself names that document, so no name goes in front of it. */
  readonly named?: true;
  /** The field of that document a refusal is about, by its path in the value. */
  readonly path?: readonly (string | number)[];
  /** The words of that field's name, which `text` starts with: the link to it. */
  readonly name?: string;
  /** The tooltip of the message: the full text of a short one (the commit of a publish). */
  readonly title?: string;
  /** A refused publish that names what is new or deleted: how the words of `text` are drawn. */
  readonly check?: PublishCheck;
}

interface PublishCheck {
  readonly lead: string;
  /** The first names. One with a `key` is a link that opens that document. */
  readonly names: readonly { readonly name: string; readonly key?: string }[];
  /** How many more there are, in words. */
  readonly more?: string;
  /** The error of the build, when it gave one. */
  readonly says?: string;
}

/** A document that a publish creates or deletes, with its name. */
export interface NewOrDeleted {
  readonly key: string;
  readonly name: string;
  readonly deleted: boolean;
}

/** How many names the refusal of a publish gives before it counts the rest. */
const NAMES_SHOWN = 3;

function at(level: MessageLevel, text: string, field?: string): Message {
  return field === undefined ? { level, text } : { level, text, field };
}

/** An error of one document whose sentence names it. */
function naming(text: string, field: string): Message {
  return { level: 'error', text, field, named: true };
}

/** How a message names a document. The caller gives the form's name; the default, the key, is for a caller with none. */
type NameOf = (key: string) => string;

const byKey: NameOf = (key) => key;

/** A path into a document, put in front of the text: `links.0.url: Invalid url`. */
function withPath(text: string, path: readonly (string | number)[]): string {
  return path.length === 0 ? text : `${path.join('.')}: ${text}`;
}

/** The text of a warning code of a save, or the fallback for a code this editor has no text for. Keys from the server are
 *  compared, not looked up in an object, so a code like `constructor` is not found by accident. */
function warningText(code: string, strings: Strings): string {
  return code === 'public-image-missing'
    ? strings.publicImageMissingWarning
    : strings.warningFallback(code);
}

/** The text of a validation issue: this editor's own text for a code it knows, and the server's message for any other. */
export function issueText(
  issue: { readonly code?: string | undefined; readonly message: string },
  strings: Strings,
): string {
  if (issue.code === 'media-collision') return strings.mediaCollisionIssue;
  if (issue.code === 'staged-image-missing')
    return strings.stagedImageMissingIssue;
  return issue.message;
}

/** The messages of a saved answer: each warning (warnings never block a save), next to its document. The save itself is the
 *  Save button's state and the live line under it, which say whether a build follows. */
export function saveMessages(body: SaveBody, strings: Strings = en): Message[] {
  return body.warnings.map((warning) =>
    at(
      'warning',
      withPath(warningText(warning.code, strings), warning.path),
      warning.key,
    ),
  );
}

/** The refusal of a dirty document of a page whose render failed: Save waits until the page renders again. */
export function renderFailedMessage(
  key: string,
  strings: Strings = en,
): Message {
  return at('error', strings.saveRenderRefused, key);
}

/** The refusal of a dirty document that leaves a required field empty: the form marks the field. */
export function requiredEmptyMessage(
  key: string,
  strings: Strings = en,
): Message {
  return at('error', strings.saveRequiredEmpty, key);
}

/** The refusal of a dirty document whose required fields could not be checked: the draft stays, and Save can be tried again. */
export function requiredUncheckedMessage(
  key: string,
  strings: Strings = en,
): Message {
  return at('error', strings.saveRequiredUnchecked, key);
}

/**
 * The messages of a refused save. A conflict on a document the save sent as a new one (`created`, a create whose path the
 * server already holds) is the `exists` refusal: the server answers that create with a conflict. Any other conflict has no
 * message here: the page joins the two changes, or asks in its own notice.
 */
export function saveFailureMessages(
  failure: ApiFailure,
  created: ReadonlySet<string>,
  strings: Strings = en,
  nameOf: NameOf = byKey,
): Message[] {
  if (failure.code !== 'conflict')
    return failureMessages(failure, strings, nameOf);
  return failure.body.documents
    .filter((doc) => created.has(doc.key))
    .map((doc) => naming(existsText(nameOf(doc.key), strings), doc.key));
}

/** The messages of a failed request. */
export function failureMessages(
  failure: ApiFailure,
  strings: Strings = en,
  nameOf: NameOf = byKey,
): Message[] {
  if (failure.code === undefined)
    return [at('error', plainText(failure, strings))];
  return codedMessages(failure, strings, nameOf);
}

function plainText(failure: ApiFailure, strings: Strings): string {
  switch (failure.kind) {
    case 'network':
      return strings.saveNetworkFailed;
    case 'shape':
      return strings.saveShapeFailed;
    case 'http':
      return strings.saveHttpFailed(failure.status, failure.text);
  }
}

function codedMessages(
  failure: CodedFailure,
  strings: Strings,
  nameOf: NameOf,
): Message[] {
  switch (failure.code) {
    // The page answers a conflict itself: it joins the two changes, or asks in its own notice.
    case 'conflict':
    // Signed out is one line above the buttons, not a message of the request that found it out.
    case 'signed-out':
      return [];
    case 'invalid':
      if (failure.body.errors.length === 0)
        return [at('error', strings.saveInvalid)];
      return failure.body.errors.map((issue) =>
        at('error', withPath(issueText(issue, strings), issue.path), issue.key),
      );
    case 'exists':
      return [
        naming(existsText(nameOf(failure.body.key), strings), failure.body.key),
      ];
    case 'fixed-collection':
      return [
        naming(
          strings.saveFixedCollection(nameOf(failure.body.key)),
          failure.body.key,
        ),
      ];
    case 'file-missing':
    case 'read-only':
    case 'unwritable':
    case 'unreadable':
    case 'duplicate-key':
    case 'outside-site':
    case 'pattern-mismatch':
      return [at('error', failure.body.message, failure.body.key)];
    case 'referenced-by':
      return [
        naming(
          referrersText(failure.body, 'save', strings, nameOf),
          failure.body.document,
        ),
      ];
    case 'save-failed':
      return [at('error', strings.saveFailed)];
    case 'save-committed':
      return [at('error', strings.saveCommitted)];
    case 'busy':
    case 'preview-unavailable':
      return [at('error', strings.saveNotDone)];
    case 'no-bundle':
      return [at('error', strings.saveNoBundle)];
    // A publish is running. The same code answers a save made during one.
    case 'publish-in-progress':
      return [at('error', strings.saveDuringPublish)];
    case 'internal_error':
      return [at('error', strings.internalError)];
    default:
      return [
        at('error', strings.saveHttpFailed(failure.status, failure.text)),
      ];
  }
}

/** The text of a failed request for a page message: `what (status): text` for an answer, `what: text` when no answer came or it was not the contract's. */
export function failureText(what: string, failure: ApiFailure): string {
  return failure.kind === 'http'
    ? `${what} (${failure.status}): ${failure.text}`
    : `${what}: ${failure.text}`;
}

/** The kind, text and code of a failure, as the places that show it take them. */
export type FailureWording = Pick<ApiFailure, 'kind' | 'text' | 'code'>;

/** The sentence that shows a failure. A request with no answer shows the plain request text alone, so the browser's own
 *  error is not shown, and `internal_error` has its own sentence, which stands alone; any other failure shows its text in
 *  `sentence`. */
export function failureSentenceOf(
  failure: FailureWording,
  sentence: (text: string) => string,
  strings: Strings = en,
): string {
  if (failure.kind === 'network') return strings.requestFailed;
  return failure.code === 'internal_error'
    ? strings.internalError
    : sentence(failure.text);
}

/** The text of a document that is already there: the content tree's refusal of a new document, and the server's `exists`. */
export function existsText(name: string, strings: Strings = en): string {
  return strings.documentExists(name);
}

/** The message of a document deleted: the Save section shows it, as it shows a save's answer. */
export function deletedMessage(name: string, strings: Strings = en): Message {
  return at('ok', strings.documentDeleted(name));
}

/** The messages of a delete that did not happen: a document other documents refer to names them, and any other failure is the save's text. */
export function deleteFailureMessages(
  failure: ApiFailure,
  strings: Strings = en,
  nameOf: NameOf = byKey,
): Message[] {
  if (failure.code === 'referenced-by')
    return [
      naming(
        referrersText(failure.body, 'delete', strings, nameOf),
        failure.body.document,
      ),
    ];
  if (failure.code === 'conflict')
    return failure.body.documents.map((doc) =>
      at('error', strings.deleteChanged, doc.key),
    );
  return failureMessages(failure, strings, nameOf);
}

/** The messages of an undo that did not happen. A list out of date says so (the page reads it again); a publish that runs, a
 *  document other documents use, and a shared file that cannot be read each have their own text. A failure with no code, or
 *  `internal_error`, may have been committed, so it says the undo could not be confirmed. Any other coded failure leaves the saved changes as they
 *  were. `deleted` are the documents the undo would leave deleted: a referrer that needs one of them is named with it. The
 *  documents are shown with `nameOf`'s names; the keys stay where a message marks its field. */
export function undoFailureMessages(
  failure: ApiFailure,
  strings: Strings = en,
  deleted: readonly string[] = [],
  nameOf: NameOf = byKey,
): Message[] {
  if (failure.code === undefined || failure.code === 'internal_error')
    return [at('error', strings.undoUnconfirmed)];
  switch (failure.code) {
    case 'signed-out':
      return [];
    case 'conflict':
      return [at('error', strings.undoStale)];
    case 'publish-in-progress':
      return [at('error', strings.undoDuringPublish)];
    case 'referenced-by': {
      const { body } = failure;
      const [referrer] = body.referrers;
      const text =
        !body.needsDeveloper &&
        referrer !== undefined &&
        deleted.includes(body.document)
          ? strings.referencedByDeletedUndo(
              nameOf(referrer),
              nameOf(body.document),
            )
          : referrersText(body, 'undo', strings, nameOf);
      return [at('error', text)];
    }
    case 'unreadable':
      return [at('error', strings.undoUnreadable(nameOf(failure.body.key)))];
    default:
      return [at('error', strings.undoNotDone)];
  }
}

/** The text of a `referenced-by` refusal: the document is used by others, which change first. `again` is the action to repeat. */
function referrersText(
  body: ErrorFields<'referenced-by'>,
  again: 'save' | 'publish' | 'delete' | 'undo',
  strings: Strings,
  nameOf: NameOf,
): string {
  const document = nameOf(body.document);
  const referrers = body.referrers.map(nameOf);
  if (body.needsDeveloper)
    return strings.referencedByDeveloper(document, referrers);
  switch (again) {
    case 'save':
      return strings.referencedBySave(document, referrers);
    case 'publish':
      return strings.referencedByPublish(document, referrers);
    case 'delete':
      return strings.referencedByDelete(document, referrers);
    case 'undo':
      return strings.referencedByUndo(document, referrers);
  }
}

/** The messages of a publish that answered 200, for the strip above the buttons: each warning. The commit, or "nothing to
 *  publish", is not one of them: the editor says it under the buttons (see the save workflow's published note). */
export function publishWarnings(
  body: PublishBody,
  strings: Strings = en,
  nameOf: NameOf = byKey,
): Message[] {
  const overwritten = body.overwritten.map((entry) =>
    at(
      'warning',
      strings.publishOverwrote(nameOf(entry.key), entry.commit.slice(0, 7)),
    ),
  );
  // A rename duplicate would be pushed by the next publish, so the warning asks for a check first.
  const renamed = body.renamed.map((entry) =>
    at(
      'warning',
      strings.publishRenamed(nameOf(entry.key), entry.from, entry.to),
    ),
  );
  const skipped =
    body.buildCheckSkipped === undefined
      ? []
      : [at('warning', strings.publishBuildCheckSkipped)];
  return [...overwritten, ...renamed, ...skipped];
}

/** The messages of a failed publish. A code of the publish stage has its own text; an answer with no code gets its status and
 *  text. `newOrDeleted` are the documents that the publish created or deleted: a failed build names them. */
export function publishFailureMessages(
  failure: ApiFailure,
  strings: Strings = en,
  nameOf: NameOf = byKey,
  newOrDeleted: readonly NewOrDeleted[] = [],
): Message[] {
  if (failure.code === undefined)
    return [at('error', plainPublishText(failure, strings))];
  return codedPublishMessages(failure, strings, nameOf, newOrDeleted);
}

/** The text of a failed publish with no code: no answer, an answer that is not the contract's, or another answer. */
function plainPublishText(failure: ApiFailure, strings: Strings): string {
  switch (failure.kind) {
    case 'network':
      return strings.publishNetworkFailed;
    case 'shape':
      return strings.publishShapeFailed;
    case 'http':
      return strings.publishHttpFailed(failure.status, failure.text);
  }
}

/** The refusal of a build that failed on a publish with new or deleted documents. */
function checkMessage(
  newOrDeleted: readonly NewOrDeleted[],
  error: string,
  strings: Strings,
): Message {
  const names = newOrDeleted
    .slice(0, NAMES_SHOWN)
    .map(({ key, name, deleted }) => (deleted ? { name } : { name, key }));
  const rest = newOrDeleted.length - names.length;
  const check: PublishCheck = {
    lead: strings.publishCheckNewOrDeleted,
    names,
    ...(rest > 0 ? { more: strings.publishMoreNames(rest) } : {}),
    ...(error ? { says: strings.publishSiteSays(error) } : {}),
  };
  const listed = names.map(({ name }) => name).join(', ');
  const more = check.more === undefined ? '' : ` ${check.more}`;
  const says = check.says === undefined ? '' : `\n${check.says}`;
  return {
    level: 'error',
    text: `${check.lead} ${listed}${more}.${says}`,
    check,
  };
}

/** The messages of a publish answer with a code of the table. Each code of the publish stage is listed, then a default. */
function codedPublishMessages(
  failure: CodedFailure,
  strings: Strings,
  nameOf: NameOf,
  newOrDeleted: readonly NewOrDeleted[],
): Message[] {
  switch (failure.code) {
    case 'signed-out':
      return [];
    case 'referenced-by':
      return [
        at('error', referrersText(failure.body, 'publish', strings, nameOf)),
      ];
    case 'invalid':
      if (failure.body.errors.length === 0)
        return [at('error', strings.publishInvalid)];
      return failure.body.errors.map((issue) =>
        at(
          'error',
          `${nameOf(issue.key)}: ${withPath(issueText(issue, strings), issue.path)}`,
        ),
      );
    case 'build-failed': {
      // A thrown error's class name stays; only a plain "Error: " prefix is dropped.
      const error = failure.body.firstError.replace(/^Error: /, '');
      if (newOrDeleted.length > 0)
        return [checkMessage(newOrDeleted, error, strings)];
      return [
        at(
          'error',
          error
            ? `${strings.publishBuildFailed}\n${error}`
            : strings.publishBuildFailed,
        ),
      ];
    }
    case 'push-failed':
      return [at('error', strings.publishPushFailed)];
    case 'push-rejected':
      return [at('error', strings.publishPushRejected)];
    case 'sync-failed':
      return [at('error', strings.publishSyncFailed)];
    case 'bundle-invalid':
    case 'publish-failed':
      return [at('error', strings.publishFailedUnexpectedly)];
    case 'busy':
      return [at('error', strings.publishBusy)];
    case 'build-in-progress':
      return [at('error', strings.publishPreviewUpdating)];
    case 'upstream-changed':
      return [at('error', strings.publishUpstreamChanged)];
    case 'publish-in-progress':
      return [at('error', strings.publishInProgress)];
    case 'remote-moved':
      return [at('error', strings.publishRemoteMoved)];
    case 'no-bundle':
      return [at('error', strings.publishNoBundle)];
    case 'internal_error':
      return [at('error', strings.internalError)];
    default:
      return [
        at('error', strings.publishHttpFailed(failure.status, failure.text)),
      ];
  }
}
