// What the preview's probe render says about where a document's fields show on the page. The form uses it for the
// "Show in preview" button and the field marks; click-to-field uses it to know whether a field can be scrolled to.
// Pure: the shown message is copied into Maps, so a document key stays a key and never reaches a prototype.
import type { FieldNode, FieldSegment } from 'cms-contract';
import {
  type FieldPath,
  type Landmark,
  type ShownMessage,
  stepOf,
} from 'preview-protocol';

/** A draft-value path into a document, from the root. */
export type PreviewPath = readonly FieldSegment[];

/** The landmark elements in the order a row lists its places. */
const PLACE_ORDER: readonly Landmark[] = [
  'header',
  'nav',
  'main',
  'aside',
  'footer',
];

/** The field paths of one document the probe located in the page body and in its head (metadata), the paths it
 *  allocated a token for, and the ones it knows nothing about. `own`, `parts` and `unsure` are the page's answers for the
 *  document the editor asked about. `places` holds the landmarks that hold one of its located body fields, each once and in
 *  PLACE_ORDER. */
interface ShownDocument {
  readonly body: FieldPath[];
  readonly head: FieldPath[];
  readonly allocated: FieldPath[];
  readonly skipped: FieldPath[];
  readonly own?: FieldPath[];
  readonly parts?: FieldPath[];
  readonly unsure?: FieldPath[];
  readonly places: readonly Landmark[];
}

/** One preview:shown answer, with document keys held in a Map. */
export interface ShownFields {
  readonly path: string;
  readonly documents: ReadonlyMap<string, ShownDocument>;
  /** False when the probe failed, timed out or was capped: no field is marked as not shown then. */
  readonly complete: boolean;
  /** True when the probe gave no answer at all, so the page's fields were never searched. */
  readonly failed?: true;
}

/** A quiet note a field row shows about whether the page shows the field. */
export type FieldMark = 'not-shown' | 'metadata';

/** Whether two field paths name the same field. */
export function sameFieldPath(a: PreviewPath, b: PreviewPath): boolean {
  return (
    a.length === b.length && a.every((segment, index) => segment === b[index])
  );
}

/** The page's answers of an entry, when it has them. */
const answersOf = (
  found: ShownMessage['documents'][string],
): Pick<ShownDocument, 'own' | 'parts' | 'unsure'> =>
  found.own
    ? {
        own: found.own,
        parts: found.parts ?? [],
        unsure: found.unsure ?? [],
      }
    : {};

/** The shown map of a preview:shown answer. Each path is copied so later changes to the message cannot alter it. */
export function shownFieldsOf(
  path: string,
  documents: ShownMessage['documents'],
  complete: boolean,
): ShownFields {
  const entries = new Map<string, ShownDocument>();
  for (const [document, found] of Object.entries(documents)) {
    entries.set(document, {
      body: found.body.map((item) => [...item]),
      head: found.head.map((item) => [...item]),
      allocated: (found.allocated ?? []).map((item) => [...item]),
      skipped: (found.skipped ?? []).map((item) => [...item]),
      ...answersOf(found),
      places: PLACE_ORDER.filter(
        (place) => (found.landmarks?.[place]?.length ?? 0) > 0,
      ),
    });
  }
  // A probe that found nothing still completes, and a capped one names the fields it read.
  const failed =
    !complete &&
    [...entries.values()].every(
      ({ body, allocated }) => !body.length && !allocated.length,
    );
  return { path, documents: entries, complete, ...(failed && { failed }) };
}

/** The places a document's row shows: the landmarks that hold one of its located fields, each once and in PLACE_ORDER.
 *  Empty when the probe named none, and when it has not answered for the page yet. */
export function placesOf(
  shown: ShownFields | undefined,
  document: string,
): readonly Landmark[] {
  return shown?.documents.get(document)?.places ?? [];
}

/** The shown map without its negative claims: each document keeps its body locators and the places
 *  the page answers with, and nothing is said about its head or its unlocated tokens, so no field is marked not shown or used in metadata. The body locators still drive "Show in
 *  preview", whose answer comes from the bridge. */
export function withoutNegativeClaims(shown: ShownFields): ShownFields {
  const documents = new Map<string, ShownDocument>();
  for (const [key, found] of shown.documents)
    documents.set(key, { ...found, head: [], allocated: found.body });
  return { ...shown, documents, complete: false };
}

/** Whether the page body and head have a locator for this field of this document. */
export function locatorsOf(
  shown: ShownFields | undefined,
  document: string,
  path: PreviewPath,
): { readonly body: boolean; readonly head: boolean } {
  const found = shown?.documents.get(document);
  const has = (paths: readonly PreviewPath[] | undefined): boolean =>
    paths?.some((item) => sameFieldPath(item, path)) ?? false;
  return { body: has(found?.body), head: has(found?.head) };
}

/** What the page answers for this field of this document: an element shows it (also one that nobody sees now), the part
 *  around it stands for it, the page has it in its head only, it is nowhere on the page, or nothing is known. The page's
 *  outline follows the same answer. `root` is the length of the path that every field of the document starts with. */
export function answerOf(
  shown: ShownFields | undefined,
  document: string,
  path: PreviewPath,
  root: number,
): ReturnType<typeof stepOf> {
  const found = shown?.documents.get(document);
  return found && stepOf(found, path, root);
}

/** The kinds the probe maps to a token when it has a value to map. Some texts of a data: document (an image path, a size,
 *  a color) and an empty string are left untokened on purpose, so the not-shown mark still needs the probe's allocated list. An image()
 *  field without a locator is left out of the not-shown mark: the probe leaves an unresolved or empty image untokened,
 *  and the image marks say what happened to it. */
export function isMappableNode(node: FieldNode): boolean {
  switch (node.kind) {
    case 'string':
    case 'text':
      return true;
    default:
      return false;
  }
}

/** The mark of a field row from the page's answer, or undefined for none: a field the page has in its head only is used in
 *  its metadata, and a field it shows nowhere is not shown, when the probe was complete and maps fields of this kind. */
export function fieldMarkOf(
  answer: ReturnType<typeof stepOf>,
  complete: boolean,
  node: FieldNode,
): FieldMark | undefined {
  if (answer === 'head') return 'metadata';
  return answer === 'absent' &&
    complete &&
    (isMappableNode(node) || node.kind === 'markdown')
    ? 'not-shown'
    : undefined;
}
