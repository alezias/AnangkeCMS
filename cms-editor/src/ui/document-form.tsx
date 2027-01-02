// The form of the open document: one widget per visible field of the tree, the body, and
// "Other fields" as json. The form holds no value: it reads the draft through the session and writes back through it. A 422
// marks the fields it names; an empty required field is marked before any round trip.

import { computed, type ReadonlySignal } from '@preact/signals';
import {
  branchOf,
  codeSourceOf,
  codeTextOf,
  type FieldNode,
  type FieldSegment,
  type FieldTree,
  isHidden,
  isRefusedKey,
} from 'cms-contract';
import type { ComponentChildren } from 'preact';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'preact/hooks';
import type { FieldError } from 'preview-protocol';
import { failureSentenceOf } from '../api/messages.ts';
import { carryAdds, noteAdd } from '../model/add-numbers.ts';
import { bodyViewOf } from '../model/body-view.ts';
import type { ClickTarget } from '../model/click-also.ts';
import type { DocumentNames } from '../model/document-names.ts';
import { type DocumentSession, switchOf } from '../model/document-session.ts';
import { sameValue } from '../model/draft-store.ts';
import { type ExpandState, pathKeyOf } from '../model/expand-state.ts';
import {
  type ErrorTree,
  errorTreeOf,
  messageOf,
  signatureOf,
} from '../model/field-errors.ts';
import {
  idOf,
  idOfBlockDescription,
  idOfBody,
  idOfChild,
  idOfDescription,
  idOfItemDescription,
  idOfRow,
} from '../model/field-ids.ts';
import {
  answerOf,
  fieldMarkOf,
  type PreviewPath,
  type ShownFields,
} from '../model/field-map.ts';
import { tagTextOf } from '../model/field-tag.ts';
import {
  clearedValueOf,
  dataOf,
  fieldPathOf,
  isEmptyValue,
  isMarkdown,
  isMissingRequired,
  isRemovable,
  otherKeysOf,
  schemaDefaultOf,
} from '../model/field-values.ts';
import {
  type ImageMarks,
  type ImageState,
  imageMarksOf,
  isImageMarked,
  NO_IMAGE_STATE,
} from '../model/image-marks.ts';
import { addItemLabelOf, lowerInitial } from '../model/item-add-label.ts';
import { type Origin, pageFollows } from '../model/landing.ts';
import { type TextShape, textShapeOf } from '../model/long-text.ts';
import { asItem, missingIn, savedRowsOf } from '../model/missing.ts';
import { keyOf, newBlockOf, startOf } from '../model/new-block.ts';
import type { OtherTabEdits } from '../model/other-tab-edits.ts';
import {
  type FieldPath,
  getPath,
  isEmptyGroup,
  setPath,
} from '../model/paths.ts';
import {
  type PreviewControl,
  type PreviewSize,
  sizeNameOf,
} from '../model/preview-width.ts';
import { referenceIdOf } from '../model/reference-choices.ts';
import { refusalWords, rowRefusal } from '../model/refusal.ts';
import {
  blockTagOf,
  hasFieldFrame,
  hasRowBody,
  rowTitleOf,
} from '../model/row-title.ts';
import { holdsUpload } from '../model/staged-upload.ts';
import { thumbnailAddressOf } from '../model/thumbnail.ts';
import { createPlaceCheck, createRedoSlot } from '../model/undo-button.ts';
import { usageButtonsOf } from '../model/usage-places.ts';
import type { ScrollAsk, ScrollOutcome } from '../preview/controller.ts';
import { createSizeSearch } from '../preview/size-search.ts';
import type { Strings } from '../strings/strings.ts';
import { cardOf, pulseArrival } from './arrival-pulse.ts';
import { BodyGate } from './body-gate.tsx';
import { DocumentDelete } from './document-delete.tsx';
import { DocumentHeading } from './document-heading.tsx';
import { useChangedMark } from './draft-mark.tsx';
import { CodeContext, FieldDescription } from './fields/field-frame.tsx';
import type {
  FieldPreview,
  FieldProps,
  FieldServices,
} from './fields/field-props.ts';
import { fitGrowingAreasIn } from './fields/growing-area.tsx';
import { WIDGETS, widgetOf } from './fields/registry.ts';
import { hasRequiredField } from './fields/required-check.ts';
import { createRowKeys, type RowKeys } from './fields/row-keys.ts';
import { firstEmptyRequiredOf } from './fields/union.ts';
import { FirstSave, type FormSave } from './first-save.tsx';
import { FormBar } from './form-bar.tsx';
import { Icon } from './icons.tsx';
import { InlineRow, ListRow, RowButtons, type RowSource } from './list-row.tsx';
import {
  landedControlOf,
  landInBand,
  openedBlockOf,
  targetOf,
} from './reveal-target.ts';
import { redoHeld, type UndoSource, useUndoButton } from './undo-button.tsx';
import { VisibilitySwitch } from './visibility-switch.tsx';

export interface DocumentFormProps {
  readonly session: DocumentSession;
  /** Deletes the open document, once the user confirms. Without it the form offers no delete. */
  readonly onRemove?: ((key: string) => void) | undefined;
  /** Opens the field a place of a delete names: the shell reveals it as a click does. */
  readonly onOpenPlace?: ((target: ClickTarget) => void) | undefined;
  /** The fields the last refused draft names (the shell's `draftErrors`). */
  readonly errors: readonly FieldError[];
  /** The open document has a page of its own, so its switch speaks of the page. */
  readonly hasPage?: boolean;
  /** No page of the site was found that shows the document: a line above the form says so. */
  readonly noPage?: boolean;
  /** A line over the fields: how a new page gets into a menu. */
  readonly hint?: string | undefined;
  /** The way back to the list, on the bar that stays at the top. Without it there is no bar. */
  readonly back?: ComponentChildren;
  /** Takes the preview to the document's own page. Without it the heading offers no link to it. */
  readonly onSeePage?: (() => void) | undefined;
  /** The document is one the page's list puts under "Shared across the site". */
  readonly shared?: boolean;
  /** For a text field's value: what opens the page the value names, or undefined when it names none. Without it the form
   *  offers no Go to this page button. */
  readonly goToPage?: ((text: string) => (() => void) | undefined) | undefined;
  /** The page's last render drew this MDX document's built text, not the one it has now. */
  readonly unshownText?: boolean;
  /** What the page's last render says about images: the image fields it marks. Undefined: none are marked. */
  readonly images?: ImageState;
  /** The origin of the preview, where a public image's thumbnail is read from. */
  readonly previewOrigin: string | undefined;
  /** The requests the widgets make: an image upload, and a reference's choices. */
  readonly services: FieldServices;
  readonly strings: Strings;
  /** The fields the page's last probe located; undefined before one answers. */
  readonly shown?: ShownFields | undefined;
  /** Asks the page to scroll to a field. Without it the form offers no Show in preview button and scrolls nowhere. */
  readonly onScrollTo?: (
    document: string,
    path: PreviewPath,
    ask?: ScrollAsk,
  ) => Promise<ScrollOutcome>;
  /** Outlines the field with the focus in the page; with no path, clears the outline. `tag` is the text of the outline's tag;
   *  `chosen` the document that a reference field names. */
  readonly onHighlight?: (
    document: string,
    path?: PreviewPath,
    tag?: string,
    chosen?: string,
  ) => void;
  /** The size of the preview, for a field that shows only at another one. Without it the form offers no other size. */
  readonly preview?: PreviewControl;
  /** The last click in the preview, a new value for each: one ends the search for another size, whether or not it finds a
   *  field. */
  readonly previewClick?: ReadonlySignal<unknown>;
  /** Tells the page that a list item of the document moved. */
  readonly onMoved?: (
    document: string,
    path: PreviewPath,
    from: PreviewPath,
  ) => void;
  /** Tells the shell that a list item of the document was added. */
  readonly onAdded?:
    | ((document: string, path: PreviewPath) => void)
    | undefined;
  /** The documents another tab has written while this tab holds them dirty. Without it the form shows no such notice. */
  readonly otherTab?: OtherTabEdits | undefined;
  /** A Save is running: it ends the offer of a Redo. */
  readonly saving?: boolean;
  /** The editor's Save, offered again at the end of a document that was never saved. Without it the form has no such line. */
  readonly save?: FormSave | undefined;
  /** The readable name of a document, or undefined while it is not known: the heading shows it, with the key under it. */
  readonly nameOf?: ((key: string) => string | undefined) | undefined;
  /** Names a document from its fields, while the list does not name it. */
  readonly nameFrom?: DocumentNames['nameFrom'];
}

interface FieldMapProps extends RowSource, UndoSource {
  /** The file of the open document, which an image() field's relative path starts from. */
  readonly file: string | undefined;
  /** The value at a path of the open document as it was saved, for the choices made when a field first appears. */
  readonly savedAt: (path: FieldPath) => unknown;
  /** A field's text that is not written, and how to keep it or let it go. */
  readonly heldText: (path: FieldPath) => string | undefined;
  readonly holdText: (path: FieldPath, text: string | undefined) => void;
  /** Whether the saved document holds an upload's file anywhere (see `holdsUpload`). */
  readonly savedHolds: (address: string) => boolean;
  readonly shown: ShownFields | undefined;
  /** The length of the path that every field of the document starts with. */
  readonly root: number;
  readonly goToPage: DocumentFormProps['goToPage'];
  readonly resultOf: (previewPathKey: string) => ScrollOutcome | undefined;
  /** The words of the link to a size that shows the field. */
  readonly sizeLinkOf: (previewPathKey: string) => string;
  /** Shows the field in the preview, at another size when only that shows it. */
  readonly onShow: (path: PreviewPath) => void;
  /** A field's control, Undo or Redo wrote a change. `tag` is the field's outline tag with the new value, when the field
   *  has one, and `chosen` the document a reference field names now. With `still` the preview does not move. */
  readonly edited: (
    path: PreviewPath,
    previewPathKey: string,
    tag?: string | undefined,
    chosen?: string | undefined,
    still?: boolean,
  ) => void;
  /** The text of the outline's tag of each field, by preview path key. */
  readonly tags: Map<string, string>;
  /** The readable name of a document, for a reference's tag. */
  readonly nameOf: DocumentFormProps['nameOf'];
  /** A list item was added at `path`. */
  readonly added: (path: PreviewPath) => void;
  /** The list item at `from` is at `path` now. */
  readonly moved: (path: PreviewPath, from: PreviewPath) => void;
}

interface ScrollState {
  readonly generation: number | undefined;
  readonly results: ReadonlyMap<string, ScrollOutcome>;
}

/** The sizes found for one document on one page, by preview path key: the size that shows a field, or null when none does. */
interface FoundSizes {
  readonly page: string | undefined;
  readonly document?: string;
  readonly sizes: ReadonlyMap<string, PreviewSize | null>;
}

const NO_OPTIONS: readonly string[] = [];
const BODY_PREVIEW_PATH: PreviewPath = ['body'];

export function DocumentForm({
  session,
  onRemove,
  onOpenPlace,
  errors,
  images = NO_IMAGE_STATE,
  previewOrigin,
  services,
  strings,
  shown,
  onScrollTo,
  onHighlight,
  preview,
  previewClick,
  onMoved,
  onAdded,
  otherTab,
  nameOf,
  nameFrom,
  hasPage = false,
  noPage = false,
  hint,
  back,
  onSeePage,
  shared,
  goToPage,
  unshownText,
  saving = false,
  save,
}: DocumentFormProps) {
  const open = session.current.value;
  const failure = session.failure.value;
  // The state of the containers is the session's: it starts again when another document opens.
  const { expand } = session;
  const formEl = useRef<HTMLElement>(null);
  // Opening a document, or another one in its place, moves the focus to its heading. A redraw of the same document does not.
  // A reveal already asked for names a field to focus (a click in Edit, a match): that field takes the focus, and the heading
  // never does, so no order of the two effects can leave the focus on the heading. The heading is still owed the focus, and gets
  // it if the field the reveal named is not in the form.
  const headed = useRef<string | undefined>(undefined);
  const headingOwed = useRef(false);
  // When the field with the focus changed last. Changes less than 1.5 s apart are one burst, as for the outline's flash.
  const changedAt = useRef(-Infinity);
  // The side a reveal comes from, held only while the reveal moves the focus: the focus event it causes is answered by it.
  const revealOrigin = useRef<Origin | undefined>(undefined);
  const openKey = open?.key;
  const focusHeading = (): void =>
    formEl.current
      ?.querySelector<HTMLElement>('[data-document-heading]')
      ?.focus();
  // A focused field that is removed may report no focusout: the outline in the page is cleared as the form leaves its
  // document or goes away.
  useLayoutEffect(
    () => () => {
      if (openKey !== undefined) onHighlight?.(openKey);
    },
    [openKey, onHighlight],
  );
  useLayoutEffect(() => {
    if (openKey === headed.current) return;
    headed.current = openKey;
    // A heading owed to an earlier open, whose reveal something else answered or cleared, is not owed to this one.
    headingOwed.current = false;
    if (openKey === undefined) return;
    if (expand.request.peek() !== undefined) headingOwed.current = true;
    else focusHeading();
  }, [openKey]);
  // `reveal` has opened the containers above a field: once they are rendered open, the field is scrolled to and focused. The
  // form looks in its own tree, and acts only on the request that is still the newest when the effect runs.
  const requested = expand.request.value;
  useEffect(() => {
    if (requested === undefined || expand.request.peek() !== requested) return;
    const form = formEl.current;
    const target = form === null ? undefined : targetOf(form, requested);
    // A part that is asked for as a whole is shown by its heading row alone, and by its box in the page.
    const part = requested.kind === 'field' && requested.part === true;
    const card =
      target === undefined
        ? null
        : part
          ? (target.scrollTo.closest<HTMLElement>('.row-head') ??
            target.scrollTo)
          : cardOf(target.scrollTo);
    if (target !== undefined && form !== null) {
      const landed = landedControlOf(target, card);
      // The rows that were closed when the form was drawn hold growing areas that were fitted to no height: they are fitted now,
      // so that the landing measures the text as it shows.
      const opened = openedBlockOf(landed, form);
      if (opened !== undefined) fitGrowingAreasIn(opened);
      landInBand(landed, card);
    }
    if (target?.focusOn !== undefined) {
      revealOrigin.current = requested.origin;
      try {
        target.focusOn.focus({ preventScroll: true });
      } finally {
        revealOrigin.current = undefined;
      }
    } else if (headingOwed.current) focusHeading();
    headingOwed.current = false;
    // A row that is shown closed is tinted for as long as it is chosen: it takes no passing wash.
    const shut =
      requested.kind === 'field' &&
      requested.shut === true &&
      card?.matches('.row-head') === true;
    if (card !== null && !shut) pulseArrival(card);
    if (part && target !== undefined && openKey !== undefined)
      onHighlight?.(openKey, requested.path);
    expand.answered(requested);
  }, [requested, expand]);
  // The data of the document as it opened: it names the heading until the names arrive. It is read once per open, so typing
  // in a title does not rename the heading, and a name that arrives later replaces the text without moving the form.
  const openedData = useRef<
    { generation: number; data: unknown; unsaved: boolean } | undefined
  >(undefined);
  // The name of a document that was never saved follows its title as it is typed. The form does not read it, so a new
  // name draws the heading and Delete only.
  const typed = useMemo(
    () => (openKey === undefined ? undefined : session.typedName(openKey)),
    [session, openKey, open?.generation],
  );
  // Whether it is still unsaved: the form reads this, which changes once, so it takes the saved fields at the Save itself.
  const unsaved = useMemo(
    () => typed && computed(() => typed.value !== undefined),
    [typed],
  );
  if (open !== undefined && openedData.current?.generation !== open.generation)
    openedData.current = {
      generation: open.generation,
      data: dataOf(isMarkdown(open.format), session.value.peek()),
      unsaved: typed?.peek() !== undefined,
    };
  // The scroll answers of this open document, by preview path key. A new open keeps no answer of the old one.
  const [scrollState, setScrollState] = useState<ScrollState>({
    generation: undefined,
    results: new Map(),
  });
  const [foundSizes, setFoundSizes] = useState<FoundSizes>({
    page: undefined,
    sizes: new Map(),
  });
  const search = useMemo(() => preview && createSizeSearch(preview), [preview]);
  // A new answer of the page ends a search that runs.
  useLayoutEffect(() => () => search?.end(), [search, shown]);
  // Another document or page, and a press anywhere in the editor, also stop one that the page has not asked for yet.
  useLayoutEffect(() => () => search?.drop(), [search, openKey, shown?.path]);
  useLayoutEffect(() => {
    const press = (): void => search?.drop();
    document.addEventListener('pointerdown', press, true);
    return () => document.removeEventListener('pointerdown', press, true);
  }, [search]);
  // A press in the page never reaches this document.
  useLayoutEffect(
    () => previewClick?.subscribe(() => search?.drop()),
    [search, previewClick],
  );
  const size = preview?.settings.value.size;
  // What the page answered holds for the size it had. A search that ends brings that size back.
  const answeredSize = useRef(size);
  useLayoutEffect(() => {
    if (search?.running() || size === answeredSize.current) return;
    answeredSize.current = size;
    setScrollState((previous) =>
      previous.results.size
        ? { generation: undefined, results: new Map() }
        : previous,
    );
  }, [size, search]);
  const tags = useMemo(() => new Map<string, string>(), [openKey]);
  const redo = useMemo(() => createRedoSlot(redoHeld), []);
  useLayoutEffect(() => () => redo.end(), [redo]);
  useLayoutEffect(() => {
    if (saving) redo.end();
  }, [saving]);
  // Counts the undone changes, so each one is read out, also the same line twice.
  const [undone, setUndone] = useState(0);
  // The panel shows the form only while a document is open, and its own line says a failed open: with none open there is nothing to draw.
  if (open === undefined) return null;

  const value = session.value.value;
  const markdown = isMarkdown(open.format);
  // A Markdown frontmatter field's path starts with `data`, which is no group.
  const root = +markdown;
  // A code's value is the one the session holds for the document it reads from (its draft, or its saved value, once this
  // session has read it), else the value that document had when this one opened (the server's answer).
  const codeText = (name: string): string | undefined => {
    const code = Object.hasOwn(open.placeholders ?? {}, name)
      ? open.placeholders?.[name]
      : undefined;
    if (code === undefined) return undefined;
    const source = codeSourceOf(code.from);
    const path = source.path.split('.');
    if (source.key === open.key)
      return codeTextOf(getPath(dataOf(markdown, value), path));
    const held = session.heldValue(source.key);
    if (held === undefined) return code.text;
    return codeTextOf(
      getPath(dataOf(isMarkdown(held.format), held.value), path),
    );
  };
  const { tree } = open;
  // A document with one field of the whole file (path '') is edited as one json field (a Markdown document's frontmatter), with no other fields; its body keeps its own field.
  const whole = tree.fields.length === 1 && tree.fields[0]?.key === undefined;
  // A form whose delete is waiting for its answer is read-only until the answer: an edit then would be lost with the document.
  const disabled =
    tree.readOnly !== undefined ||
    open.unreadable !== undefined ||
    session.removing.value;
  const readOnly =
    tree.readOnly === 'collection'
      ? strings.readOnlyCollection
      : tree.readOnly === 'format'
        ? strings.readOnlyFormat
        : undefined;
  const errorTree = errorTreeOf(errors, open.key);
  const marks = imageMarksOf(images, open.key);
  /** A JSON box commit can repair a value that did not fit its field: the form shows the tree of the repaired value. */
  const rebuildTree = (): void => {
    session.rebuildTree?.(open.generation);
  };
  // A document with a field read at build time says so once, above its fields.
  const buildNote = buildNoteText(tree.note, strings);
  // A root union whose value names no type is edited as one JSON field, and the note says which key names the type.
  const rootNote =
    tree.rootFallback === undefined
      ? undefined
      : strings.rootFallbackNote(tree.rootFallback.discriminator);
  /** The value at a top-level field's key (the whole value for the whole file). Keys are looked up, never walked into. */
  const valueAt = (key: string | undefined): unknown =>
    key === undefined
      ? dataOf(markdown, value)
      : getPath(dataOf(markdown, value), [key]);
  const results: ReadonlyMap<string, ScrollOutcome> =
    scrollState.generation === open.generation
      ? scrollState.results
      : new Map();
  const { key: documentKey, generation } = open;
  /** The page's answer for a field of the document. */
  const stepAt = (path: PreviewPath) =>
    answerOf(shown, documentKey, path, root);
  const sizes: FoundSizes['sizes'] =
    foundSizes.page === shown?.path && foundSizes.document === documentKey
      ? foundSizes.sizes
      : new Map();
  const answered = (previewPathKey: string, result: ScrollOutcome): void =>
    setScrollState((previous) => {
      const same = previous.generation === generation;
      // An answer that shows nothing new draws no form again: this runs while the user types.
      if (same && previous.results.get(previewPathKey) === result)
        return previous;
      const results = new Map(same ? previous.results : []);
      results.set(previewPathKey, result);
      return { generation, results };
    });
  /** Looks for a size that shows the field, and keeps what it finds until the page changes. */
  const searchSize = async (
    previewPathKey: string,
    request: () => Promise<ScrollOutcome>,
  ): Promise<void> => {
    const found = await search?.run(request, sizes.get(previewPathKey));
    if (found === undefined) return;
    setFoundSizes({
      page: shown?.path,
      document: documentKey,
      sizes: new Map(sizes).set(previewPathKey, found),
    });
    if (found) {
      answeredSize.current = found;
      setScrollState({ generation, results: new Map() });
    }
    // The link goes with the answer: the focus stays in its field.
    const link = document.activeElement;
    if (link?.getAttribute('data-preview-action') === 'size')
      link
        .closest('.field')
        ?.querySelector('label')
        ?.control?.focus({ preventScroll: true });
    answered(previewPathKey, found ? 'yes' : 'hidden');
  };
  /** Asks the page to scroll to a field that has a place there, and keeps its answer for the field row. With `anySize` the
   *  preview takes another size when only that shows the field. */
  const scrollPreview = (
    previewPath: PreviewPath,
    ask?: ScrollAsk,
    anySize = false,
  ): void => {
    const previewPathKey = pathKeyOf(previewPath);
    const step = stepAt(previewPath);
    // The answers for a document that just opened come after its first focus: the page then decides.
    const found = shown?.documents.get(documentKey);
    const asks =
      step === 'own' || step === 'near' || (found && found.own === undefined);
    if (onScrollTo === undefined || !asks) return;
    const request = () => onScrollTo(documentKey, previewPath, ask);
    // The page can take its time: the person may have gone on by the time it answers.
    const stillWanted = anySize ? search?.want() : undefined;
    setScrollState((previous) => {
      // Asked again while the field is edited, the answer it has stays until another comes.
      if (
        ask ||
        anySize ||
        previous.generation !== generation ||
        !previous.results.has(previewPathKey)
      )
        return previous;
      const next = new Map(previous.results);
      next.delete(previewPathKey);
      return { generation, results: next };
    });
    void request().then((result) => {
      // The page scrolls to the part around a field only while its answers still hold, so for a field that nothing shows by
      // itself a 'no' does not say that the page lacks the field.
      if (result === 'no' && step !== 'own') return;
      if (result === 'size' && stillWanted?.())
        void searchSize(previewPathKey, request);
      else answered(previewPathKey, result);
    });
  };
  /** Asks the page to come back to the field being edited, if the user scrolled it out of view. */
  const comeBack = (path: PreviewPath): void =>
    scrollPreview(path, { ifAway: true });
  const fieldMap: FieldMapProps = {
    draft: session.value,
    saved: session.savedValue(open.key),
    redo,
    undone: () => setUndone((count) => count + 1),
    savedAt: (path) => session.savedAt(open.key, path),
    heldText: (path) => session.heldText(open.key, path),
    holdText: (path, text) => session.holdText(open.key, path, text),
    savedHolds: (address) =>
      holdsUpload(session.savedValue(open.key).value, address),
    shown,
    root,
    goToPage,
    documentKey: open.key,
    file: open.file,
    moved: (path, from) => onMoved?.(open.key, path, from),
    added: (path) => onAdded?.(open.key, path),
    generation: open.generation,
    changedAt: (path) => session.changedAt(open.key, path),
    titleAt: (path, item) =>
      computed(() => rowTitleOf(item, getPath(session.value.value, path))),
    resultOf: (previewPathKey) => {
      const result = results.get(previewPathKey);
      return result === 'size' &&
        (!search || sizes.get(previewPathKey) === null)
        ? 'hidden'
        : result;
    },
    sizeLinkOf: (previewPathKey) => {
      const found = sizes.get(previewPathKey);
      return found
        ? strings.seeAtSize(sizeNameOf(found, strings).split(' (')[0] ?? '')
        : strings.tryAnotherSize;
    },
    onShow: (previewPath) => scrollPreview(previewPath, undefined, true),
    edited: (previewPath, previewPathKey, tag, chosen, still) => {
      search?.drop();
      // An upload can end after the focus went elsewhere: the preview stays with the user.
      const row = fieldRowOf(document.activeElement);
      if (row?.getAttribute('data-preview-path') !== previewPathKey) return;
      // The tag of the field follows its value as it is typed.
      if (tag !== undefined) highlightField(previewPath, tag, chosen);
      if (still) return;
      const at = performance.now();
      if (at - changedAt.current >= 1500) comeBack(previewPath);
      changedAt.current = at;
    },
    tags,
    nameOf,
  };
  /** The field row a focus is in. The buttons of a list row are not a field's, also in the frame of a row of one value:
   *  a press moves or removes the row, and the path the field had is another item's by then. */
  const fieldRowOf = (target: EventTarget | null): HTMLElement | null =>
    target instanceof Element && !target.closest('.row-actions')
      ? target.closest<HTMLElement>('.field')
      : null;
  /** The field row a focus is in, by its preview path; undefined for anything else in the form. */
  const focusedPath = (target: EventTarget | null): PreviewPath | undefined => {
    const row = fieldRowOf(target);
    return row !== null && formEl.current?.contains(row) === true
      ? previewPathOf(row.getAttribute('data-preview-path'))
      : undefined;
  };
  /** The chosen document of the field row a focus is in, when it has one. */
  const chosenOfFocus = (target: EventTarget | null): string | undefined =>
    fieldRowOf(target)?.getAttribute('data-chosen') ?? undefined;
  /** Outlines the field at `path` in the page, with the tag and the chosen document its row has. */
  const highlightField = (
    path: PreviewPath | undefined,
    tag?: string,
    chosen?: string,
  ): void =>
    chosen
      ? onHighlight?.(open.key, path, tag, chosen)
      : tag === undefined
        ? onHighlight?.(open.key, path)
        : onHighlight?.(open.key, path, tag);
  /** Ends the tint of a row when `chosen` is not on its heading. */
  const untintUnless = (chosen: EventTarget | null): void => {
    const held = expand.tinted.peek();
    if (held === undefined) return;
    const row = (chosen as Element).closest('.row-head')?.parentElement;
    if (row?.getAttribute('data-path') !== pathKeyOf(held)) expand.untint();
  };
  /** A focus on a field outlines it in the page, wherever it came from. A focus on a field the body shows scrolls the preview to it; typing keeps the focus and never scrolls. A focus that a reveal
   *  from the page caused does not: the page is where the user acted, and stays as it is. */
  const onFocusIn = (event: FocusEvent): void => {
    search?.drop();
    untintUnless(event.target);
    const path = focusedPath(event.target);
    highlightField(
      path,
      path && tags.get(pathKeyOf(path)),
      chosenOfFocus(event.target),
    );
    changedAt.current = -Infinity;
    if (
      path === undefined ||
      !pageFollows(revealOrigin.current ?? 'form') ||
      (event.target as Element).closest('[data-preview-action]') !== null
    )
      return;
    scrollPreview(path);
  };
  /** A press in the field that has the focus already brings no focus event. */
  const onPointerDown = (event: PointerEvent): void => {
    untintUnless(event.target);
    const target = event.target as HTMLElement;
    const path = focusedPath(target);
    // Show in preview asks for its own scroll.
    if (
      path &&
      !target.dataset.previewAction &&
      target.closest('.field')?.contains(document.activeElement)
    )
      comeBack(path);
  };
  /** A press or a key that opens a list item or a group shows the whole of it in the page, when the page has a place
   *  for it. Read before the toggle acts, so it is still closed. */
  const onToggleOpen = (event: Event): void => {
    const toggle = (event.target as Element).closest(
      'details[data-path]:not([open])>summary,.row-toggle[aria-expanded=false]',
    );
    const path = previewPathOf(
      toggle?.closest('[data-path]')?.getAttribute('data-path') ?? null,
    );
    if (!path || stepAt(path) !== 'own') return;
    onHighlight?.(open.key, path);
    void onScrollTo?.(open.key, path);
  };
  /** The value at a path of the draft now: a write reads it, so writes made before a render build on each other. */
  const storedAt = (path: FieldPath) => (): unknown =>
    getPath(session.value.peek(), path);
  const others = whole
    ? []
    : otherKeysOf(
        dataOf(markdown, value),
        new Set(
          tree.fields.flatMap((node) =>
            node.key === undefined ? [] : [node.key],
          ),
        ),
      );

  // The switch of the heading, and the body of the form without the field it takes.
  const onSite = switchOf(open);
  const visibility = onSite?.rule;
  const lifted = onSite?.lifted;
  const bodyFields = tree.fields.filter(
    (node) => !node.hidden && node !== lifted,
  );
  // The star's meaning ends the first field's label line. A group's line is its frame's, so there it has a line of its own.
  const first = bodyFields[0]?.kind;
  const legendClass =
    first === undefined ||
    first === 'group' ||
    first === 'list' ||
    first === 'union'
      ? 'required-legend'
      : 'required-legend is-inline';
  // The 422 message above the form: the document's own, and any that no top-level field takes.
  const unplaced = whole
    ? undefined
    : messageOf(errorTree, [...keysShownOf(tree.fields), ...others]);
  const topMessage =
    unplaced === undefined
      ? undefined
      : refusalWords(unplaced, undefined, undefined, strings);
  // The saved value of each field tells which rows of a list are new. A document never saved has none. It is not followed:
  // a save changes no value the form shows, and the form is drawn again as the save ends.
  const savedData = dataOf(markdown, fieldMap.saved.peek());

  // What names the document while the list does not. One opened before its first Save takes its saved fields from that
  // Save on: the ones it opened with are older than what was saved.
  const namedBy =
    openedData.current?.unsaved === true && unsaved?.value === false
      ? savedData
      : openedData.current?.data;

  const form = (
    <section
      class="form"
      data-document={open.key}
      ref={formEl}
      onFocusIn={onFocusIn}
      onFocusOut={(event) => {
        search?.drop();
        onHighlight?.(open.key);
        // With nothing taking the focus, a row that moves keeps its tint.
        if (event.relatedTarget !== null) untintUnless(event.relatedTarget);
      }}
      onPointerDown={onPointerDown}
      onClickCapture={onToggleOpen}
    >
      {failure !== undefined && (
        <p role="alert" data-open-failure>
          {failureSentenceOf(
            failure,
            (text) => strings.documentFailed(text),
            strings,
          )}
        </p>
      )}
      <DocumentHeading
        documentKey={open.key}
        nameOf={nameOf}
        nameFrom={nameFrom}
        fields={namedBy}
        typed={typed}
        bar={
          back === undefined
            ? undefined
            : (name) => (
                <FormBar
                  session={session}
                  strings={strings}
                  name={name}
                  back={back}
                />
              )
        }
        onSeePage={onSeePage}
        {...(shared === undefined ? {} : { shared })}
        strings={strings}
      >
        {visibility !== undefined && (
          <VisibilitySwitch
            key={open.key}
            id={idOf(visibility.field)}
            label={lifted?.label ?? visibility.field}
            path={fieldPathOf(markdown, visibility.field)}
            source={fieldMap}
            shown={!isHidden(visibility, dataOf(markdown, value))}
            hasPage={hasPage}
            always={visibility.always}
            disabled={disabled}
            description={lifted?.description}
            error={
              refusedOf(
                errorTree.within.get(visibility.field),
                [],
                lifted,
                valueAt(visibility.field),
                strings,
              ) ??
              (!visibility.always &&
              lifted?.required === true &&
              isMissingRequired(lifted, valueAt(visibility.field))
                ? strings.requiredField
                : undefined)
            }
            strings={strings}
            onChange={(shown) => session.setShown(shown, open.generation)}
          />
        )}
      </DocumentHeading>
      {hint !== undefined && <p class="new-page-hint">{hint}</p>}
      {noPage && <h3 class="no-page">{strings.noPageShowsThis}</h3>}
      {open.restoredChanged && <p role="alert">{strings.draftChanged}</p>}
      {otherTab?.has(open.key) === true && (
        <p role="status">{strings.editedInAnotherTab}</p>
      )}
      {open.unreadable !== undefined && (
        <p role="alert">{strings.documentUnreadable(open.unreadable)}</p>
      )}
      {readOnly !== undefined && <p role="note">{readOnly}</p>}
      {buildNote !== undefined && <p role="note">{buildNote}</p>}
      {rootNote !== undefined && <p role="note">{rootNote}</p>}
      {topMessage !== undefined && <p role="alert">{topMessage}</p>}
      {/* The fields of a root union's type are described by its note: a group with no name of its own. A fieldset would take the
          form's border and padding. */}
      {/* biome-ignore lint/a11y/useSemanticElements: see above */}
      <div
        key={open.key}
        role={tree.description === undefined ? undefined : 'group'}
        aria-describedby={
          tree.description === undefined ? undefined : ROOT_DESCRIPTION_ID
        }
      >
        <RootDescription
          id={ROOT_DESCRIPTION_ID}
          text={tree.description}
          documentKey={open.key}
          nameOf={nameOf}
          strings={strings}
        />
        {hasRequiredField({ ...tree, fields: bodyFields }) && (
          <p class={legendClass}>{strings.requiredLegend}</p>
        )}
        {bodyFields.map((node) => (
          <FieldView
            key={node.path}
            id={idOf(node.path)}
            path={fieldPathOf(markdown, node.key)}
            fieldMap={fieldMap}
            expand={expand}
            node={node}
            imageMarks={marks}
            value={valueAt(node.key)}
            before={
              node.key === undefined
                ? savedData
                : getPath(savedData, [node.key])
            }
            inAdded={savedData === undefined}
            messages={
              node.key === undefined
                ? errorTree
                : errorTree.within.get(node.key)
            }
            disabled={disabled}
            previewOrigin={previewOrigin}
            services={services}
            strings={strings}
            onChange={(next) =>
              session.write(
                fieldPathOf(markdown, node.key),
                next,
                open.generation,
              )
            }
            onJsonCommit={rebuildTree}
            readStored={storedAt(fieldPathOf(markdown, node.key))}
          />
        ))}
        {tree.body !== undefined && (
          <BodyGate
            view={bodyViewOf(tree.bodyHint, getPath(value, ['body']))}
            disabled={disabled}
            strings={strings}
          >
            <FieldView
              key="body"
              id={idOfBody()}
              path={BODY_PREVIEW_PATH}
              fieldMap={fieldMap}
              expand={expand}
              node={
                unshownText || unsaved?.value === true
                  ? tree.body
                  : withoutPreviewNote(tree.body)
              }
              value={getPath(value, ['body'])}
              messages={undefined}
              disabled={disabled}
              previewOrigin={previewOrigin}
              services={services}
              strings={strings}
              onChange={(next) =>
                session.write(['body'], next, open.generation)
              }
              onJsonCommit={rebuildTree}
              readStored={storedAt(['body'])}
            />
          </BodyGate>
        )}
        {others.length > 0 && (
          <fieldset>
            <legend>{strings.otherFields}</legend>
            {others.map((key) => (
              <FieldView
                key={key}
                id={idOf(key)}
                path={fieldPathOf(markdown, key)}
                fieldMap={fieldMap}
                expand={expand}
                node={{
                  kind: 'json',
                  path: key,
                  key,
                  label: key,
                  hidden: false,
                }}
                value={valueAt(key)}
                messages={errorTree.within.get(key)}
                disabled={disabled}
                previewOrigin={previewOrigin}
                services={services}
                strings={strings}
                onChange={(next) =>
                  session.write(
                    fieldPathOf(markdown, key),
                    next,
                    open.generation,
                  )
                }
                onJsonCommit={rebuildTree}
                readStored={storedAt(fieldPathOf(markdown, key))}
              />
            ))}
          </fieldset>
        )}
      </div>
      {/* Always in the form, so what is put in it is read out. */}
      <div role="log" class="visually-hidden">
        {undone > 0 && <p key={undone}>{strings.changeUndone}</p>}
      </div>
      {/* At the end, where Delete is for the other documents. */}
      {open.fixed === true && <p role="note">{strings.fixedDocumentNote}</p>}
      {typed !== undefined && save !== undefined && (
        <FirstSave
          typed={typed}
          save={save}
          saving={saving}
          strings={strings}
        />
      )}
      {open.removable === true && onRemove !== undefined && (
        <DocumentDelete
          key={open.key}
          documentKey={open.key}
          nameOf={nameOf}
          nameFrom={nameFrom}
          fields={namedBy}
          typed={typed}
          onRemove={onRemove}
          onOpen={onOpenPlace}
          usersOf={(key) =>
            usageButtonsOf(session, key, {
              item: strings.itemTitle,
              join: strings.fieldPathLabel,
            })
          }
          strings={strings}
        />
      )}
    </section>
  );
  return <CodeContext.Provider value={codeText}>{form}</CodeContext.Provider>;
}

interface FieldViewProps {
  readonly id: string;
  /** Where the field sits in the draft: the segments its open state and the preview map use. */
  readonly path: readonly FieldSegment[];
  readonly fieldMap: FieldMapProps;
  /** The open state of the containers of this document. */
  readonly expand: ExpandState;
  readonly node: FieldNode;
  readonly value: unknown;
  /** The value this field came from in the saved document: what tells a list's added rows from its saved ones. */
  readonly before?: unknown;
  /** The field is inside something added since the last save, which alone says that a Save keeps it. */
  readonly inAdded?: boolean;
  /** The 422 messages inside this field, from the last refused draft: its own, and those of its children. */
  readonly messages: ErrorTree | undefined;
  readonly disabled: boolean;
  readonly previewOrigin: string | undefined;
  readonly strings: Strings;
  readonly onChange: (value: unknown) => void;
  /** Called after a JSON box commits a parsed value: the field's kind may now fit its schema. */
  readonly onJsonCommit: () => void;
  /** The value this field holds in the draft right now, read at the time of a write. */
  readonly readStored: () => unknown;
  /** The image marks of the document the render read; undefined: none. */
  readonly imageMarks?: ImageMarks | undefined;
  /** The field sits in an optional group that holds no value: its required fields are not missing, so none is marked. */
  readonly inAbsentGroup?: boolean;
  /** The field sits in a list row that was added after the document opened: its text has no saved value to choose its shape from. */
  readonly fresh?: boolean;
  /** The field is the item of a list row that holds fields: the row draws the header and the wrapper, so this draws the notes and
   *  the item's fields only. */
  readonly bare?: boolean;
  /** The item of a list of simple values: its place (the first is 1) and the buttons drawn at the end of its line. */
  readonly row?:
    | { readonly position: number; readonly end: ComponentChildren }
    | undefined;
  readonly services: FieldServices;
  /** True while a list above is rearranged: nothing inside it has an Undo button. */
  readonly covered?: ReadonlySignal<boolean> | undefined;
  /** Counts the values an Undo or Redo put back above this field: a widget with a text of its own reads its value again. */
  readonly putBack?: number;
}

/** The items of a list value: a value that is not an array has none. */
function arrayOf(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

/** The form's own help text, its button named with the document's readable name. It reads the name itself, so a name that
 *  arrives draws this text again and not the whole form. */
function RootDescription({
  id,
  text,
  documentKey,
  nameOf,
  strings,
}: {
  readonly id: string;
  readonly text: string | undefined;
  readonly documentKey: string;
  readonly nameOf: DocumentFormProps['nameOf'];
  readonly strings: Strings;
}) {
  return (
    <FieldDescription
      id={id}
      text={text}
      label={nameOf?.(documentKey) ?? documentKey}
      strings={strings}
    />
  );
}

/** One field: its widget, with the props its node and value give it. */
function FieldView({
  id,
  path,
  fieldMap,
  expand,
  node,
  value,
  before,
  inAdded = false,
  messages,
  disabled,
  previewOrigin,
  strings,
  onChange,
  onJsonCommit,
  readStored,
  imageMarks,
  inAbsentGroup = false,
  fresh = false,
  bare = false,
  row,
  services,
  covered,
  putBack = 0,
}: FieldViewProps) {
  // The keys of a list's rows, each kept by the array value it belongs to. Made when the list is first shown.
  const rowKeys = useRef<RowKeys | undefined>(undefined);
  const savedDocument = useRef(fieldMap.saved);
  savedDocument.current = fieldMap.saved;
  const places = useRef<ReturnType<typeof createPlaceCheck> | undefined>(
    undefined,
  );
  // Counts the values this field's own Undo and Redo put back.
  const ownPutBack = useRef(0);
  const putBackNow = (): number => putBack + ownPutBack.current;
  const openedRows = useRef<
    | { readonly generation: number; readonly keys: ReadonlySet<number> }
    | undefined
  >(undefined);
  // The dot for a changed field, or for a container with a change inside. It comes from the draft's own signal, not from this render.
  const mark = useChangedMark(fieldMap, path, pathKeyOf(path), strings);
  // How a one-line text is drawn is chosen from the saved value when the field first appears in an open of the document, and
  // kept: the control never changes under the cursor, however the text is edited.
  const shape = useRef<
    { readonly generation: number; readonly shape: TextShape } | undefined
  >(undefined);
  let chosen = shape.current;
  if (chosen?.generation !== fieldMap.generation) {
    chosen = {
      generation: fieldMap.generation,
      shape:
        node.kind === 'string' && node.publicImage !== true && !fresh
          ? textShapeOf(fieldMap.savedAt(path))
          : 'line',
    };
    shape.current = chosen;
  }
  // The field a new block focuses. It is set only when the add was written (see the button). The request ends when
  // the add is undone, or at the first render that shows the row, found or not: a later longer list takes no focus. An
  // effect of an earlier render may run after the click, when the store has the row but the DOM does not: it waits.
  const focusNext = useRef<{ id: string; rows: number } | undefined>(undefined);
  useEffect(() => {
    const next = focusNext.current;
    if (next === undefined) return;
    if (arrayOf(readStored()).length < next.rows) {
      focusNext.current = undefined;
      return;
    }
    if (arrayOf(value).length < next.rows) return;
    focusNext.current = undefined;
    document.getElementById(next.id)?.focus();
  });
  // A key the editor refuses cannot be written: its field is read-only and says why, and an edit is not sent.
  const refused = node.key !== undefined && isRefusedKey(node.key);
  // The fields inside this one are not marked when it is read-only, or when it is an optional or nullable group that holds
  // no value: Save checks none of them either.
  const quiet =
    inAbsentGroup ||
    refused ||
    (node.kind === 'group' &&
      ((node.required !== true && isEmptyValue(value)) ||
        (node.nullable === true && value === null)));
  const isBlock = node.kind === 'union' && branchOf(node, value) !== undefined;
  // True while a list above, or this list, is rearranged. The list's own check runs only when the list changes.
  const below = useMemo(() => {
    if (node.kind !== 'list') return covered;
    if (rowKeys.current === undefined)
      rowKeys.current = createRowKeys(() => savedDocument.current.peek());
    places.current ??= createPlaceCheck(rowKeys.current);
    const check = places.current;
    const { item } = node;
    const typeOf =
      item.kind === 'union'
        ? (row: unknown) => branchOf(item, row)?.type
        : undefined;
    const current = computed(() => getPath(fieldMap.draft.value, path));
    const saved = computed(() => getPath(fieldMap.saved.value, path));
    return computed(
      () =>
        covered?.value === true ||
        check(
          current.value,
          saved.value,
          !sameValue(current.value, saved.value),
          typeOf,
        ),
    );
  }, [
    fieldMap.documentKey,
    fieldMap.generation,
    pathKeyOf(path),
    node.kind,
    covered,
  ]);
  // How this field or list writes what its Undo and Redo put back; set below, by the branch that draws it.
  const writeValue = useRef<(next: unknown) => void>(() => undefined);
  const undo = useUndoButton({
    source: fieldMap,
    path,
    none: node.kind === 'group' || isBlock,
    covered,
    rearranged: node.kind === 'list' ? below : undefined,
    label: node.label,
    disabled: disabled || refused,
    controlId: node.kind === 'list' ? undefined : id,
    write: (next) => {
      ownPutBack.current += 1;
      writeValue.current(next);
    },
    strings,
  });
  // A union value that names no branch is not a block: it is edited as json, with the note that says so.
  const block = node.kind === 'union' ? branchOf(node, value) : undefined;
  const unfit =
    node.kind === 'union' &&
    block === undefined &&
    value !== undefined &&
    value !== null;
  // A marked image field says why it has a placeholder in place of its note.
  const marked = isImageMarked(node, value, imageMarks);
  const note = refused
    ? strings.refusedKey
    : marked
      ? strings.imagePlaceholder
      : noteText(unfit ? 'value-mismatch' : node.note, strings);
  // The 422 messages this field shows: its own, and any that none of its visible children takes.
  const shown: FieldSegment[] =
    node.kind === 'group'
      ? keysShownOf(node.fields)
      : node.kind === 'union' && block !== undefined
        ? keysShownOf(block.fields)
        : node.kind === 'list'
          ? arrayOf(value).map((_, index) => index)
          : [];
  // The 422 message names the failure, so it comes first; an empty required field with none is marked as before.
  const error = refused
    ? undefined
    : (refusedOf(messages, shown, node, value, strings) ??
      (node.required === true &&
      !inAbsentGroup &&
      isMissingRequired(node, value)
        ? strings.requiredField
        : undefined));
  // A group the user closed stays closed on re-render, so a 422 that names a field inside it opens it again. Its
  // state is the document's shared one, by path: a request to open writes a new entry, which the group applies.
  const describedById =
    node.description === undefined ? undefined : idOfDescription(id);
  const groupEl = useRef<HTMLDetailsElement>(null);
  const expansion = expand.entryOf(path, !bare).value;
  useLayoutEffect(() => {
    if (groupEl.current !== null) groupEl.current.open = expansion.open;
  }, [expansion]);
  // The group reopens when the 422 under it changes (a new path or message), not on every render: the signature of its
  // messages is the same across unrelated renders, so a collapse the user made is kept.
  const nestedResult =
    node.kind === 'group' || bare ? signatureOf(messages) : '';
  useLayoutEffect(() => {
    if (nestedResult === '') return;
    // A click on the page says which rows are open: a row drawn for it stays closed, with its refusal under its heading.
    if (bare && expand.request.peek()?.origin === 'page') return;
    expand.open(path);
    // The group shows it in this commit; the entry written above is applied by the next render.
    if (groupEl.current !== null) groupEl.current.open = true;
  }, [nestedResult]);
  if (node.kind === 'group') {
    const orderId = `${id}-order`;
    // "Fixed order" sits where a list has its buttons, with its longer text in a note that shows on hover. A row's body has
    // no heading, so there the words take the focus themselves.
    const order = node.fixedOrder && (
      <span
        class="fixed-order"
        tabIndex={bare ? 0 : undefined}
        aria-describedby={bare ? orderId : undefined}
      >
        <Icon name="lock" />
        {strings.fixedOrder}
        <span id={orderId}>{strings.fixedOrderHint}</span>
      </span>
    );
    const inside = (
      <>
        {bare && order}
        <FieldDescription
          id={idOfDescription(id)}
          text={node.description}
          label={node.label}
          strings={strings}
        />
        {note !== undefined && <p class="note">{note}</p>}
        {error !== undefined && (
          <p class="error" role="alert">
            {error}
          </p>
        )}
        {node.fields
          .filter((child) => !child.hidden)
          .map((child) => {
            const key = keyOf(child);
            return (
              <FieldView
                key={key}
                id={idOfChild(id, key)}
                path={[...path, key]}
                fieldMap={fieldMap}
                expand={expand}
                node={child}
                imageMarks={imageMarks}
                inAbsentGroup={quiet}
                fresh={fresh}
                covered={covered}
                putBack={putBackNow()}
                value={getPath(value, [key])}
                before={getPath(before, [key])}
                inAdded={inAdded}
                messages={messages?.within.get(key)}
                disabled={disabled || refused}
                previewOrigin={previewOrigin}
                services={services}
                strings={strings}
                onChange={(next) => {
                  // A refused key writes nothing: setPath would throw for it, and so for any key under it.
                  if (refused) return;
                  const group = setPath(readStored(), [key], next);
                  // A group that a removed value leaves empty goes back to how it was saved: absent, or null. A list item
                  // that was not saved stays.
                  if (next !== undefined || !isEmptyGroup(group)) {
                    onChange(group);
                    return;
                  }
                  const saved = fieldMap.savedAt(path);
                  const gone =
                    saved === null ||
                    (saved === undefined && typeof path.at(-1) === 'string');
                  onChange(gone ? saved : group);
                }}
                onJsonCommit={onJsonCommit}
                readStored={() => getPath(readStored(), [key])}
              />
            );
          })}
      </>
    );
    if (bare) return inside;
    return (
      <details
        data-path={pathKeyOf(path)}
        aria-describedby={describedById}
        open={expansion.open}
        ref={groupEl}
        onToggle={(event) => expand.set(path, event.currentTarget.open)}
      >
        <summary aria-describedby={node.fixedOrder ? orderId : undefined}>
          <Icon name="chevron" class="chevron" />
          {node.label}
          {mark}
          {order}
        </summary>
        {inside}
      </details>
    );
  }
  if (node.kind === 'list') {
    const items = arrayOf(value);
    if (rowKeys.current === undefined)
      rowKeys.current = createRowKeys(() => savedDocument.current.peek());
    const registry = rowKeys.current;
    // The keys of the rows the list shows now. They belong to this array: an array the form has not seen has new keys.
    const keys = registry.keysOf(items);
    // The rows the list had when it was first shown in this open of the document: a row added later is new.
    if (openedRows.current?.generation !== fieldMap.generation)
      openedRows.current = {
        generation: fieldMap.generation,
        keys: new Set(keys),
      };
    const opened = openedRows.current.keys;
    const blocked = disabled || refused;
    // A write records the keys of the array it stores before it writes, so the render after it, and a handler before that
    // render, find each row by its key. A refused key writes nothing: setPath would throw for it.
    const writeRows = (
      next: readonly unknown[],
      nextKeys: readonly number[],
    ): boolean => {
      if (refused) return false;
      // The state of each row follows the row to its new place, and a removed row's is dropped.
      const rows = arrayOf(readStored());
      const before = registry.keysOf(rows);
      const from = nextKeys.map((rowKey) => before.indexOf(rowKey));
      expand.moveRows(path, from);
      carryAdds(rows, next, from);
      registry.record(next, nextKeys);
      onChange(next);
      return true;
    };
    // The stored rows, their keys, and the place of the row with this key (-1: the stored value has no such row).
    const storedRows = (rowKey: number) => {
      const rows = arrayOf(readStored());
      const rowKeysNow = registry.keysOf(rows);
      return { rows, rowKeysNow, at: rowKeysNow.indexOf(rowKey) };
    };
    // Puts a whole list in place, from the list's Undo or Redo. Rows keep the keys that array had, so their state follows.
    writeValue.current = (next) => {
      if (Array.isArray(next)) writeRows(next, registry.keysOf(next));
      else if (!refused) {
        expand.moveRows(path, []);
        onChange(next);
      }
    };
    // The row that is added opens, so its fields can be filled in.
    const addRow = (row: unknown) => {
      const rows = arrayOf(readStored());
      const next = [...rows, row];
      noteAdd(rows, next);
      const written = writeRows(next, [
        ...registry.keysOf(rows),
        registry.fresh(),
      ]);
      if (written) {
        expand.set([...path, rows.length], true);
        fieldMap.added([...path, rows.length]);
      }
    };
    // The row with this key moves by `delta` places among the stored rows. A row the stored value lacks, or a move past
    // an end, writes nothing.
    const moveBy = (rowKey: number, delta: number) => {
      const { rows, rowKeysNow, at } = storedRows(rowKey);
      const to = at + delta;
      if (at === -1 || to < 0 || to >= rows.length) return false;
      const written = writeRows(
        moveItem(rows, at, to),
        moveItem(rowKeysNow, at, to),
      );
      if (written) fieldMap.moved([...path, to], [...path, at]);
      return written;
    };
    // The row with this key is removed. A row the stored value lacks writes nothing.
    const removeRow = (rowKey: number) => {
      const { rows, rowKeysNow, at } = storedRows(rowKey);
      if (at === -1) return;
      writeRows(
        rows.filter((_, i) => i !== at),
        rowKeysNow.filter((_, i) => i !== at),
      );
    };
    // The rows of a union are added by block type: one button for each branch.
    const unionItem = node.item.kind === 'union' ? node.item : undefined;
    // An item with fields is a row with a header and a body; an item of one value is drawn in place.
    const withBody = hasRowBody(node.item);
    const Row = withBody ? ListRow : InlineRow;
    // An item of one value drawn by a field frame has its row's buttons drawn by the frame, at its end. An item drawn without
    // a frame (a list of lists) has them drawn by its row, and its own help text by the list it is.
    const framed = hasFieldFrame(node.item);
    const itemNode = asItem(node.item);
    const savedRows = savedRowsOf(items, before, node.item);
    const { minItems = 0, maxItems } = node;
    const full = maxItems !== undefined && items.length >= maxItems;
    // A list of one length is added to only while it is shorter and removed from only while it is longer, so that an entry
    // that is missing or one too many can still be put right.
    const noAdd = node.fixedLength === true && full;
    const noRemove = node.fixedLength === true && items.length <= minItems;
    const limits = limitsText(minItems, maxItems, strings);
    const limitsId = limits === undefined ? undefined : `${id}-limits`;
    return (
      <fieldset
        data-path={pathKeyOf(path)}
        aria-describedby={describedById}
        aria-labelledby={`${id}-name`}
      >
        <legend>
          {/* The list is named by these words alone, not by the button beside them. */}
          <span id={`${id}-name`}>
            {node.label}
            {mark}
          </span>
          {limits !== undefined && (
            <span class="list-limits" id={limitsId}>
              {limits}
            </span>
          )}
          {undo}
        </legend>
        <FieldDescription
          id={idOfDescription(id)}
          text={node.description}
          label={node.label}
          strings={strings}
        />
        {framed && (
          <FieldDescription
            id={idOfItemDescription(id)}
            text={node.item.description}
            label={node.label}
            strings={strings}
          />
        )}
        {note !== undefined && <p class="note">{note}</p>}
        {error !== undefined && (
          <p class="error" role="alert">
            {error}
          </p>
        )}
        {items.length > 0 && (
          <div class="list-rows">
            {items.map((item, index) => {
              // The row's key as it is now. A row keeps its key when it moves, so a write made later finds the row by it.
              const rowKey = keys[index] ?? -1;
              const rowPath = [...path, index];
              const rowId = idOfRow(id, index);
              // A row of one value has no chip: it stays on one line, and an empty one says so under its field.
              const added = !inAdded && savedRows[index] === undefined;
              const missing = withBody
                ? missingIn(itemNode, item, [], true).length
                : 0;
              const chip =
                missing > 0
                  ? strings.toFillIn(missing)
                  : added && withBody
                    ? strings.saveToKeep
                    : undefined;
              const onRemove = noRemove ? undefined : () => removeRow(rowKey);
              return (
                <Row
                  key={rowKey}
                  source={fieldMap}
                  expand={expand}
                  strings={strings}
                  item={node.item}
                  path={rowPath}
                  id={rowId}
                  index={index}
                  count={items.length}
                  blockTag={
                    unionItem === undefined
                      ? undefined
                      : blockTagOf(branchOf(unionItem, item))
                  }
                  describedBy={rowDescribedBy(node.item, item, rowId)}
                  disabled={blocked}
                  onMove={(delta) => moveBy(rowKey, delta)}
                  onRemove={onRemove}
                  framed={framed}
                  chip={chip}
                  refusal={
                    withBody
                      ? rowRefusal(
                          itemNode,
                          item,
                          messages?.within.get(index),
                          strings,
                        )
                      : undefined
                  }
                >
                  <FieldView
                    id={rowId}
                    path={rowPath}
                    fieldMap={fieldMap}
                    expand={expand}
                    node={itemNode}
                    imageMarks={imageMarks}
                    inAbsentGroup={quiet}
                    fresh={fresh || !opened.has(rowKey)}
                    covered={below}
                    putBack={putBackNow()}
                    bare={withBody}
                    row={
                      framed
                        ? {
                            position: index + 1,
                            end: (
                              <RowButtons
                                strings={strings}
                                index={index}
                                count={items.length}
                                disabled={blocked}
                                onMove={(delta) => moveBy(rowKey, delta)}
                                onRemove={onRemove}
                              />
                            ),
                          }
                        : undefined
                    }
                    value={item}
                    before={savedRows[index]}
                    inAdded={inAdded || added}
                    messages={messages?.within.get(index)}
                    disabled={blocked}
                    previewOrigin={previewOrigin}
                    services={services}
                    strings={strings}
                    onChange={(next) => {
                      const { rows, rowKeysNow, at } = storedRows(rowKey);
                      if (at !== -1)
                        writeRows(
                          rows.map((entry, i) => (i === at ? next : entry)),
                          rowKeysNow,
                        );
                    }}
                    onJsonCommit={onJsonCommit}
                    readStored={() => {
                      const { rows, at } = storedRows(rowKey);
                      return at === -1 ? undefined : rows[at];
                    }}
                  />
                </Row>
              );
            })}
          </div>
        )}
        {noAdd ? null : unionItem === undefined ? (
          <button
            type="button"
            disabled={blocked || full}
            aria-describedby={limitsId}
            data-tip={full ? strings.listFull(maxItems) : undefined}
            onClick={() => addRow(startOf(node.item))}
          >
            <Icon name="plus" />
            {addItemLabelOf(
              strings,
              node.label,
              // An item with its own label (its schema title) is named by it; one without takes its list's label.
              node.item.label === node.label ? undefined : node.item.label,
            )}
          </button>
        ) : (
          unionItem.branches.map((branch) => (
            <button
              key={branch.type}
              type="button"
              disabled={blocked || full}
              aria-describedby={limitsId}
              data-tip={full ? strings.listFull(maxItems) : undefined}
              onClick={() => {
                // The new block is the last row; its first empty required field takes the focus. The request is
                // kept only when the write made the row: a refused add asks for nothing.
                const empty = firstEmptyRequiredOf(unionItem, branch);
                const rows = items.length + 1;
                addRow(newBlockOf(unionItem, branch));
                focusNext.current =
                  empty !== undefined && arrayOf(readStored()).length >= rows
                    ? {
                        id: empty.reduce(idOfChild, idOfRow(id, items.length)),
                        rows,
                      }
                    : undefined;
              }}
            >
              <Icon name="plus" />
              {branch.title === undefined
                ? strings.addBlock(
                    lowerInitial(blockTagOf(branch) ?? branch.type),
                  )
                : strings.addTitledItem(lowerInitial(branch.title))}
            </button>
          ))
        )}
      </fieldset>
    );
  }
  // A block: the fields of its branch, without the discriminator, which is set when the block is added.
  if (node.kind === 'union' && block !== undefined) {
    const inside = (
      <>
        {!bare && (
          <FieldDescription
            id={idOfDescription(id)}
            text={node.description}
            label={node.label}
            strings={strings}
          />
        )}
        <FieldDescription
          id={idOfBlockDescription(id)}
          text={block.description}
          label={strings.blockType(
            lowerInitial(blockTagOf(block) ?? block.type),
          )}
          strings={strings}
        />
        {note !== undefined && <p class="note">{note}</p>}
        {error !== undefined && (
          <p class="error" role="alert">
            {error}
          </p>
        )}
        {block.fields
          .filter((child) => !child.hidden)
          .map((child) => {
            const key = keyOf(child);
            return (
              <FieldView
                key={key}
                id={idOfChild(id, key)}
                path={[...path, key]}
                fieldMap={fieldMap}
                expand={expand}
                node={child}
                imageMarks={imageMarks}
                inAbsentGroup={quiet}
                fresh={fresh}
                covered={covered}
                putBack={putBackNow()}
                value={getPath(value, [key])}
                before={getPath(before, [key])}
                inAdded={inAdded}
                messages={messages?.within.get(key)}
                disabled={disabled || refused}
                previewOrigin={previewOrigin}
                services={services}
                strings={strings}
                onChange={(next) => {
                  // A refused key writes nothing: setPath would throw for it, and so for any key under it.
                  if (!refused) onChange(setPath(readStored(), [key], next));
                }}
                onJsonCommit={onJsonCommit}
                readStored={() => getPath(readStored(), [key])}
              />
            );
          })}
      </>
    );
    if (bare) return inside;
    return (
      <fieldset
        data-path={pathKeyOf(path)}
        aria-describedby={
          [
            node.description === undefined ? undefined : idOfDescription(id),
            block.description === undefined
              ? undefined
              : idOfBlockDescription(id),
          ]
            .filter((described) => described !== undefined)
            .join(' ') || undefined
        }
      >
        <legend>
          {strings.blockType(lowerInitial(blockTagOf(block) ?? block.type))}
          {mark}
        </legend>
        {inside}
      </fieldset>
    );
  }
  const previewPath = path;
  const previewPathKey = pathKeyOf(previewPath);
  /** The collection a reference points at; undefined for the other kinds. */
  const collection = node.kind === 'reference' ? node.collection : undefined;
  /** The key of the document that a reference value names; undefined for another field and for an empty reference. */
  const chosenOf = (next: unknown): string | undefined => {
    const id = collection && referenceIdOf(next);
    return id ? `${collection}/${id}` : undefined;
  };
  const picked = chosenOf(value);
  const answer = answerOf(
    fieldMap.shown,
    fieldMap.documentKey,
    previewPath,
    fieldMap.root,
  );
  /** The text of the field's outline tag for a value. The page draws it only when no element that is seen shows the field. */
  const tagWith = (next: unknown): string =>
    tagTextOf(node, next, strings, fieldMap.nameOf);
  fieldMap.tags.set(previewPathKey, tagWith(value));
  const preview: FieldPreview = {
    mark: fieldMarkOf(answer, fieldMap.shown?.complete === true, node),
    hasBody: answer === 'own' || answer === 'near',
    result: fieldMap.resultOf(previewPathKey),
    sizeLink: fieldMap.sizeLinkOf(previewPathKey),
    onShow: () => fieldMap.onShow(previewPath),
    chosen: picked,
  };
  const widget = widgetOf(node);
  const Widget = WIDGETS[widget];
  const change: (value: unknown) => void =
    node.kind === 'number' && node.inferred === true
      ? // A blank number of a document with no schema keeps its number: nothing says the field may be empty.
        (next) => {
          if (next !== '') onChange(next);
        }
      : widget === 'json'
        ? (next) => {
            onChange(next);
            onJsonCommit();
          }
        : onChange;
  // An Undo or a Redo changes the tag too, and asks the page for no scroll. For a reference the page still moves to the
  // restored item when that is out of view.
  writeValue.current = (next) => {
    change(next);
    fieldMap.edited(
      previewPath,
      previewPathKey,
      tagWith(next),
      chosenOf(next),
      true,
    );
  };
  const removable = isRemovable(node) && typeof path.at(-1) === 'string';
  const edit = (given: unknown): void => {
    // A widget that empties its field sends the empty text or null; one rule says what that writes. A json box writes
    // what its text says.
    const next =
      widget !== 'json' && (given === '' || given === null)
        ? clearedValueOf({
            nullable: node.nullable === true,
            removable,
            saved: before,
          })
        : given;
    change(next);
    fieldMap.edited(previewPath, previewPathKey, tagWith(next), chosenOf(next));
  };
  const props: FieldProps = {
    undo,
    putBack: putBackNow(),
    id,
    schemaDefault: schemaDefaultOf(node),
    pathKey: pathKeyOf(path),
    previewPathKey,
    preview,
    label: row === undefined ? node.label : `${node.label} ${row.position}`,
    description: node.description,
    descriptionHidden: row !== undefined,
    rowEnd: row?.end,
    mark,
    value,
    // A field in an optional group that holds nothing is not marked: Save checks none of it either.
    required: node.required === true && !inAbsentGroup,
    // A line break can only come from elsewhere here, and a one-line control would drop it at the next key.
    textShape:
      chosen.shape !== 'area' && typeof value === 'string' && /\n/.test(value)
        ? 'area'
        : chosen.shape,
    nullable: node.nullable === true,
    // An item of a list ends its path with its index: it is emptied, never taken away.
    removable,
    ...(node.kind === 'number'
      ? {
          integer: node.integer === true,
          step: node.multipleOf,
          limits: node,
          unread: {
            scope: `${fieldMap.generation}/${fieldMap.documentKey}`,
            text: fieldMap.heldText(path),
            hold: (text: string | undefined) => fieldMap.holdText(path, text),
          },
        }
      : {}),
    savedHolds: node.kind === 'image' ? fieldMap.savedHolds : undefined,
    documentKey: fieldMap.documentKey,
    onGoToPage:
      typeof value === 'string' &&
      widget !== 'image' &&
      widget !== 'public-image'
        ? fieldMap.goToPage?.(value)
        : undefined,
    disabled: disabled || refused,
    note,
    error,
    options: node.kind === 'enum' ? node.options : NO_OPTIONS,
    dateTime: node.kind === 'date' && node.dateTime === true,
    collection,
    thumbnail: thumbnailAddressOf(node, value, previewOrigin, fieldMap.file),
    services,
    strings,
    onChange: refused ? () => undefined : edit,
  };
  return <Widget {...props} />;
}

/** The id of the form's own help text, the description of a root union's chosen type. */
const ROOT_DESCRIPTION_ID = 'form-help';

/** The ids of the help text a list row's body is described by: its group's own, or its union block's. Undefined when the row
 *  has none. */
function rowDescribedBy(
  item: FieldNode,
  value: unknown,
  rowId: string,
): string | undefined {
  if (item.kind === 'group')
    return item.description === undefined ? undefined : idOfDescription(rowId);
  if (item.kind !== 'union') return undefined;
  return branchOf(item, value)?.description === undefined
    ? undefined
    : idOfBlockDescription(rowId);
}

/** The message of a refusal this field shows, in the editor's words. */
function refusedOf(
  messages: ErrorTree | undefined,
  shown: readonly FieldSegment[],
  node: FieldNode | undefined,
  value: unknown,
  strings: Strings,
): string | undefined {
  const message = messageOf(messages, shown);
  return message === undefined
    ? undefined
    : refusalWords(message, node, value, strings);
}

/** The limits of a list, said beside its name; undefined for a list with none. */
function limitsText(
  min: number,
  max: number | undefined,
  strings: Strings,
): string | undefined {
  if (max === undefined) return min > 0 ? strings.atLeast(min) : undefined;
  if (min === max) return strings.exactly(max);
  return min > 0 ? strings.listRange(min, max) : strings.atMost(max);
}

/** The keys of the visible fields of a container: the segments its 422 messages are shown under. */
function keysShownOf(fields: readonly FieldNode[]): FieldSegment[] {
  return fields.flatMap((child) =>
    child.hidden || child.key === undefined ? [] : [child.key],
  );
}

function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  const result = [...items];
  [result[from], result[to]] = [result[to] as T, result[from] as T];
  return result;
}

/** A body's node without the note that says its preview comes with a publish: the page shows the text it has now. */
function withoutPreviewNote(node: FieldNode): FieldNode {
  if (node.note !== 'body-preview-after-publish') return node;
  const { note: _, ...shown } = node;
  return shown as FieldNode;
}

/** The text of a field's note, or undefined for no note. */
function noteText(
  note: FieldNode['note'],
  strings: Strings,
): string | undefined {
  switch (note) {
    case 'body-preview-after-publish':
      return strings.bodyPreviewAfterPublish;
    case 'value-mismatch':
      return strings.valueMismatch;
    case undefined:
      return undefined;
  }
}

/** The preview path a field row carries in its marker, or undefined when the marker is not one. */
function previewPathOf(text: string | null): PreviewPath | undefined {
  if (text === null) return undefined;
  try {
    const parsed: unknown = JSON.parse(text);
    return Array.isArray(parsed) &&
      parsed.every(
        (segment) => typeof segment === 'string' || typeof segment === 'number',
      )
      ? (parsed as PreviewPath)
      : undefined;
  } catch {
    return undefined;
  }
}

/** The text of the document's build-time note: the whole file, or some of its fields only. */
function buildNoteText(
  note: FieldTree['note'],
  strings: Strings,
): string | undefined {
  switch (note) {
    case 'whole':
      return strings.appliesAfterRebuild;
    case 'some':
      return strings.appliesAfterRebuildSome;
    case undefined:
      return undefined;
  }
}
