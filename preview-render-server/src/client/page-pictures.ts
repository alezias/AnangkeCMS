// The pictures of the page that show a field by its path. A picture path of a JSON data file gets no marker, since site
// code may look the file up by it, so the field is found by address: a picture of the page whose own address is the
// field's value. A path that the site builds or hashes is not found.
import {
  isFieldPath,
  isObject,
  type PictureField,
  type ProbePictures,
} from 'preview-protocol';

import { type Evidence, type Field, once, push, upFrom } from './page-nodes.ts';

/** A picture of the page that shows a field: the element that has the address, and the one a person sees. */
export interface AddressedPicture extends Field {
  element: Element;
  holder: Element;
  attribute: string;
}

/** Whether a probe's `pictures` has the shape the page reads. */
export function isProbePictures(value: unknown): value is ProbePictures {
  return (
    isObject(value) &&
    (value.base === undefined || typeof value.base === 'string') &&
    Array.isArray(value.fields) &&
    value.fields.every(
      (field) =>
        isObject(field) &&
        typeof field.document === 'string' &&
        typeof field.value === 'string' &&
        isFieldPath(field.path),
    )
  );
}

const decoded = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** A value or an address that stands by itself, so a `base` goes before none of it. */
const ABSOLUTE = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

/** By address, the fields whose value it is: as written, or under the site's base. */
function byAddress({
  base = '/',
  fields,
}: ProbePictures): Map<string, PictureField[]> {
  const root = decoded(base.replace(/\/*$/, '/'));
  const found = new Map<string, PictureField[]>();
  for (const field of fields) {
    const value = decoded(field.value.trim());
    const addresses = new Set([value]);
    if (!ABSOLUTE.test(value)) addresses.add(root + value.replace(/^\//, ''));
    for (const address of addresses) push(found, address, field);
  }
  return found;
}

/** The address an attribute names: for one of Astro's image endpoint, the picture it is given. */
function addressOf(written: string, base: string): string {
  const root = base.replace(/\/*$/, '/');
  const query = written.startsWith(root)
    ? /^_image\/?\?(.*)$/.exec(written.slice(root.length))?.[1]
    : undefined;
  return decoded(new URLSearchParams(query).get('href') ?? written);
}

/** The addresses an element's picture attributes name. A `srcset` has one before each size. */
function writtenOn(holder: Element): { attribute: string; written: string }[] {
  const names = holder.localName === 'video' ? ['poster'] : ['src', 'srcset'];
  return names.flatMap((attribute) => {
    const value = holder.getAttribute(attribute) ?? '';
    const written =
      attribute === 'srcset'
        ? Array.from(
            value.matchAll(/[\s,]*(\S*[^\s,])(?:\s+[^,]*)?/g),
            (match) => match[1] as string,
          )
        : [value];
    return written.map((one) => ({ attribute, written: one }));
  });
}

const LANDMARKS = 'header, nav, main, aside, footer';

/** The key of the part at the first `length` steps of a path. */
const partKey = ({ document, path }: Field, length = path.length - 1): string =>
  JSON.stringify([document, path.slice(0, length)]);

/** The elements that show something under each of these parts, read in one pass over the evidence. */
function shownUnder(
  parts: ReadonlySet<string>,
  evidence: readonly Evidence[],
): Map<string, Evidence[]> {
  const found = new Map<string, Evidence[]>();
  for (const one of evidence) {
    if (one.presence === 'carrier') continue;
    for (let length = 0; length <= one.path.length; length++) {
      const key = partKey(one, length);
      if (parts.has(key)) push(found, key, one);
    }
  }
  return found;
}

/** By element, the field whose part is all that it shows of these fields' parts, or null for several. A piece of the page
 *  counts for the deepest of the parts it is in. */
function ownersOf(
  fields: readonly PictureField[],
  under: ReadonlyMap<string, readonly Evidence[]>,
  body: Element,
): Map<Element, PictureField | null> {
  const parts = new Map<string, PictureField[]>();
  for (const field of fields) push(parts, partKey(field), field);
  const owners = new Map<Element, PictureField | null>();
  for (const [key, [first, second]] of parts) {
    const owner = second ? null : (first as PictureField);
    const depth = (first as PictureField).path.length - 1;
    for (const piece of under.get(key) ?? []) {
      let deeper = piece.path.length;
      while (deeper > depth && !parts.has(partKey(piece, deeper))) deeper--;
      if (deeper > depth) continue;
      let mark = owner;
      for (const node of upFrom(piece.element, body)) {
        const now = owners.get(node);
        // What is around an element shows all that it shows, so nothing changes further out.
        if (now === mark || now === null) break;
        if (now !== undefined) mark = null;
        owners.set(node, mark);
      }
    }
  }
  return owners;
}

/** Of fields with one value, the only one whose part (the list item, group or document that holds it) shows something
 *  around a picture: in the nearest element around it that shows any of their parts, no further out than its outermost
 *  landmark. The evidence is read once for all pictures and fields. */
function fieldFinder(
  body: Element,
  byValue: ReadonlyMap<string, readonly PictureField[]>,
  evidence: readonly Evidence[],
): (
  fields: readonly PictureField[],
  element: Element,
) => PictureField | undefined {
  const under = once<void, Map<string, Evidence[]>>(() =>
    shownUnder(
      new Set(
        [...byValue.values()].flatMap((fields) =>
          fields.length > 1 ? fields.map((field) => partKey(field)) : [],
        ),
      ),
      evidence,
    ),
  );
  const owners = once((fields: readonly PictureField[]) =>
    ownersOf(fields, under(), body),
  );
  return (fields, element) => {
    if (fields.length === 1) return fields[0];
    for (const node of upFrom(element, body)) {
      const owner = owners(fields).get(node);
      if (owner !== undefined) return owner ?? undefined;
      if (node.matches(LANDMARKS) && !node.parentElement?.closest(LANDMARKS))
        break;
    }
    return undefined;
  };
}

/** The pictures of the page that show one of these fields. A picture that already has a field by its position keeps only
 *  that one. `evidence` is what the page shows besides, and `seen` gives the element that a person sees for one. */
export function addressedPictures(
  body: Element,
  pictures: ProbePictures | undefined,
  evidence: readonly Evidence[],
  seen: (holder: Element) => Element,
): AddressedPicture[] {
  if (!pictures) return [];
  const fields = byAddress(pictures);
  const fieldAround = fieldFinder(body, fields, evidence);
  const taken = new Set(
    evidence.flatMap((one) =>
      one.presence === 'picture' ? [one.element] : [],
    ),
  );
  return Array.from(
    body.querySelectorAll('img, source, video[poster]'),
  ).flatMap((holder) => {
    const element = seen(holder);
    if (taken.has(element)) return [];
    const found = new Map<PictureField, string>();
    for (const { attribute, written } of writtenOn(holder)) {
      const same = fields.get(addressOf(written, pictures.base ?? '/'));
      const field = same && fieldAround(same, element);
      if (field && !found.has(field)) found.set(field, attribute);
    }
    return Array.from(found, ([{ document, path }, attribute]) => ({
      document,
      path,
      element,
      holder,
      attribute,
    }));
  });
}
