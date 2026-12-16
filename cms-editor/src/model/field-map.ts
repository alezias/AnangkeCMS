// What the preview's probe render says about where a document's fields show on the page. The form uses it for the
// "Show in preview" button and the field marks; click-to-field uses it to know whether a field can be scrolled to.
// Pure: the shown message is copied into Maps, so a document key stays a key and never reaches a prototype.
import type { FieldNode, FieldSegment } from 'cms-contract';
import type { ShownMessage } from 'preview-protocol';

/** A path into a document's data, from the root: the shape the field tree's own paths carry. */
export type PreviewPath = readonly FieldSegment[];

/** The field paths of one document the probe located in the page body and in its head (metadata), and the paths it
 *  allocated a token for. */
interface ShownDocument {
  readonly body: readonly PreviewPath[];
  readonly head: readonly PreviewPath[];
  readonly allocated: readonly PreviewPath[];
}

/** One preview:shown answer, with document keys held in a Map. */
export interface ShownFields {
  readonly path: string;
  readonly documents: ReadonlyMap<string, ShownDocument>;
  /** False when the probe failed, timed out or was capped: no field is marked as not shown then. */
  readonly complete: boolean;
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
    });
  }
  return { path, documents: entries, complete };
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

/** Whether the page body has a locator for this field: the form offers "Show in preview" and scrolls to it on a focus. */
export function hasBodyLocator(
  shown: ShownFields | undefined,
  document: string,
  path: PreviewPath,
): boolean {
  return locatorsOf(shown, document, path).body;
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

/** The kinds the probe always maps to a token. An image() field without a locator is left out of the not-shown mark: the
 *  probe leaves an unresolved or empty image untokened, and the image marks say what happened to it. A Markdown field
 *  is mapped only when its body has a mappable line, so it is handled by whether the probe allocated a token. */
export function isMappableNode(node: FieldNode): boolean {
  switch (node.kind) {
    case 'string':
    case 'text':
      return true;
    default:
      return false;
  }
}

/** The mark of a field row, or undefined for none: a body locator shows it (no mark), a head-only locator says it is
 *  used in page metadata, and an unmapped mappable field says it is not shown, only when the probe was complete. A
 *  Markdown field is marked not shown only when the probe allocated a token for it; without one its mark is unknown. */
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
  if (!shown.complete) return undefined;
  if (node.kind === 'markdown')
    return allocatedOf(shown, document, path) ? 'not-shown' : undefined;
  return isMappableNode(node) ? 'not-shown' : undefined;
}
