// What the preview's probe render says about where a document's fields show on the page. The form uses it for the
// "Show in preview" button and the field marks; click-to-field uses it to know whether a field can be scrolled to.
// Pure: the shown message is copied into Maps, so a document key stays a key and never reaches a prototype.
import type { FieldNode, FieldSegment } from 'cms-contract';
import type { Landmark, ShownMessage } from 'preview-protocol';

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
 *  allocated a token for, the ones that a nearby located field stands for, and the ones it knows nothing about. `places`
 *  holds the landmarks that hold one of its located body fields, each once and in PLACE_ORDER. */
interface ShownDocument {
  readonly body: readonly PreviewPath[];
  readonly head: readonly PreviewPath[];
  readonly allocated: readonly PreviewPath[];
  readonly relative: readonly PreviewPath[];
  readonly skipped: readonly PreviewPath[];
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
      relative: (found.relative ?? []).map((item) => [...item]),
      skipped: (found.skipped ?? []).map((item) => [...item]),
      places: PLACE_ORDER.filter(
        (place) => (found.landmarks?.[place]?.length ?? 0) > 0,
      ),
    });
  }
  // A probe that found nothing still completes, and a capped one names its documents.
  const failed = !complete && entries.size === 0;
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

/** The shown map without its negative claims: each document keeps its body locators and the fields
 *  a nearby one stands for, and nothing is said about its head or
 *  its unlocated tokens, so no field is marked not shown or used in metadata. The body locators still drive "Show in
 *  preview", whose answer comes from the bridge. */
export function withoutNegativeClaims(shown: ShownFields): ShownFields {
  const documents = new Map<string, ShownDocument>();
  for (const [key, found] of shown.documents)
    documents.set(key, {
      body: found.body,
      head: [],
      allocated: found.body,
      relative: found.relative,
      skipped: found.skipped,
      places: found.places,
    });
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

/** Whether the page can scroll to this field: the body has a locator for it, or for a field near it in the same list item
 *  or group. The form offers "Show in preview" and scrolls to it on a focus. */
export function hasBodyLocator(
  shown: ShownFields | undefined,
  document: string,
  path: PreviewPath,
): boolean {
  return (
    locatorsOf(shown, document, path).body || hasRelative(shown, document, path)
  );
}

/** Whether the page can scroll to what a field stands for. For a field that names the document `chosen`: the page has a
 *  field of that document, or a text of the list item or group the field is in; `root` is the length of the path that every
 *  field of the open document starts with. Any other field is `hasBodyLocator`'s. */
export function canShow(
  shown: ShownFields | undefined,
  document: string,
  path: PreviewPath,
  chosen: string | undefined,
  root: number,
): boolean {
  return chosen
    ? !!shown?.documents.get(chosen)?.body.length ||
        !!shown?.documents.get(document)?.body.some((other) => {
          const depth = path.findIndex((part, index) => part !== other[index]);
          return depth > root && typeof path[depth] === 'string';
        })
    : hasBodyLocator(shown, document, path);
}

/** Whether a nearby located field stands for this field of this document. */
function hasRelative(
  shown: ShownFields | undefined,
  document: string,
  path: PreviewPath,
): boolean {
  return (
    shown?.documents
      .get(document)
      ?.relative.some((item) => sameFieldPath(item, path)) ?? false
  );
}

/** Whether the probe allocated a token for this field of this document, whether or not the page located it. */
function allocatedOf(
  shown: ShownFields,
  document: string,
  path: PreviewPath,
): boolean {
  return (
    shown.documents
      .get(document)
      ?.allocated.some((item) => sameFieldPath(item, path)) ?? false
  );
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

/** Whether the probe named this field of this document as skipped: a field the probe leaves alone, for example one a
 *  client script reads. */
function skippedOf(
  shown: ShownFields,
  document: string,
  path: PreviewPath,
): boolean {
  return (
    shown.documents
      .get(document)
      ?.skipped.some((item) => sameFieldPath(item, path)) ?? false
  );
}

/** The mark of a field row, or undefined for none: a body locator shows it (no mark), a head-only locator says it is
 *  used in page metadata, a nearby located field stands for it (no mark), and a mapped field the page did not show says it is not shown, only when the probe was
 *  complete, allocated a token for that path and did not name it as skipped. A skipped field has no mark, even when it is allocated.
 *  Without an allocated token its mark is unknown. */
export function fieldMarkOf(
  shown: ShownFields | undefined,
  document: string,
  path: PreviewPath,
  node: FieldNode,
): FieldMark | undefined {
  if (shown === undefined) return undefined;
  const locators = locatorsOf(shown, document, path);
  if (locators.body) return undefined;
  if (locators.head) return 'metadata';
  if (!shown.complete || hasRelative(shown, document, path)) return undefined;
  if (skippedOf(shown, document, path)) return undefined;
  if (!isMappableNode(node) && node.kind !== 'markdown') return undefined;
  return allocatedOf(shown, document, path) ? 'not-shown' : undefined;
}
