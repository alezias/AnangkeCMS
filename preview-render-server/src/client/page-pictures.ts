// The pictures of the page that show a field by its path. A picture path of a JSON data file gets no marker, since site
// code may look the file up by it, so the field is found by address: a picture of the page whose own address is the
// field's value. A path that the site builds or hashes is not found.
import {
  type FieldPath,
  isFieldPath,
  isObject,
  type PictureField,
  type ProbePictures,
} from 'preview-protocol';

import type { Evidence, Field } from './page-nodes.ts';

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
    for (const address of addresses)
      found.set(address, [...(found.get(address) ?? []), field]);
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

const startsWith = (path: FieldPath, part: FieldPath): boolean =>
  part.every((key, index) => path[index] === key);

/** Of fields with one value, the only one whose part (the list item, group or document that holds it) shows something
 *  around the picture: in the nearest element around it that shows any of their parts, no further out than its outermost
 *  landmark. A piece of the page counts for the deepest of the parts it is in. */
function fieldAround(
  fields: readonly PictureField[],
  element: Element,
  body: Element,
  evidence: readonly Evidence[],
): PictureField | undefined {
  if (fields.length === 1) return fields[0];
  const pieces = evidence.flatMap((one) => {
    if (one.presence === 'carrier') return [];
    const holding = fields.filter(
      ({ document, path }) =>
        document === one.document && startsWith(one.path, path.slice(0, -1)),
    );
    const deepest = Math.max(...holding.map(({ path }) => path.length));
    return holding
      .filter(({ path }) => path.length === deepest)
      .map((field) => ({ field, element: one.element }));
  });
  for (
    let node: Element | null = element;
    node && node !== body;
    node = node.parentElement
  ) {
    const found = new Set(
      pieces.flatMap((piece) =>
        node?.contains(piece.element) ? [piece.field] : [],
      ),
    );
    if (found.size > 0) return found.size === 1 ? [...found][0] : undefined;
    if (node.matches(LANDMARKS) && !node.parentElement?.closest(LANDMARKS))
      return undefined;
  }
  return undefined;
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
      const field = same && fieldAround(same, element, body, evidence);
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
