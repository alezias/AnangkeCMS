// Turns a shape into the page a person sees and its marker render, and builds the page map as the bridge would: from the
// positions of the marker render that still hold on the page.
import type { ProbeKind, ProbeToken } from 'preview-protocol';
import {
  buildLocators,
  elementHash,
  elementKey,
  hashPositions,
  showsValue,
} from '../../src/client/locate.ts';
import { evidenceOf } from '../../src/client/page-evidence.ts';
import { type Hit, hitsOf } from '../../src/client/page-hits.ts';
import {
  buildPageMap,
  type MapInput,
  type PageMap,
} from '../../src/client/page-map.ts';
import type { Field } from '../../src/client/page-nodes.ts';
import type { Shape } from './shapes.ts';

/** The field at an address such as `events/a#days.0.title`. */
export const fieldOf = (address: string): Field => {
  const [document = '', path = ''] = address.split('#');
  return {
    document,
    path:
      path === ''
        ? []
        : path.split('.').map((key) => (/^\d+$/.test(key) ? Number(key) : key)),
  };
};
export const addressOf = ({ document, path }: Field): string =>
  `${document}#${path.join('.')}`;

/** The value of a field: a text that no other field has. */
const contentOf = (address: string, kind: string): string => {
  const words = address.split(/[^a-z0-9]+/i);
  if (kind === 'link') return `/go/${words.join('-')}`;
  return kind === 'image' ? `/${words.join('-')}.png` : words.join(' ');
};

const SLOT = /\{([^{}]*?#[^{}:]*)(?::(\w+))?\}/g;

/** The fields with a text on the page of a shape. */
export const textsOf = (shape: Shape): string[] => [
  ...new Set(
    Array.from(shape.html.matchAll(SLOT), ([, address = '', kind]) =>
      kind === undefined ? address : '',
    ).filter(Boolean),
  ),
];

/** The page map in both directions: with `at`, from an element to what it shows. */
export interface BothWays extends PageMap {
  at(element: Element): Hit | undefined;
}

export function bothWays(input: MapInput): BothWays {
  const map = buildPageMap(input);
  return { ...map, at: hitsOf(input, map) };
}

export interface ShownPage {
  map: BothWays;
  /** What the map is built from. */
  input: MapInput;
  /** The answer for a field: the step, and the id or the name of the element. */
  answer(address: string): string;
  /** The same answer, with the element's place in the page: two elements can have the same name. */
  exact(address: string): string;
  /** What a click on the element with an id is for. */
  click(id: string): string;
}

/** Draws a shape in the document and builds its map. `draft` has the values a person typed since the marker render. */
export function pageOf(
  shape: Shape,
  hidden: (element: Element) => boolean,
  draft: Readonly<Record<string, string>> = {},
): ShownPage {
  const nowOf = (address: string, kind: string): string =>
    draft[address] ?? contentOf(address, kind);
  const tokens: Record<string, ProbeToken> = {};
  const html = shape.html.replace(SLOT, (_, address: string, kind = 'string') =>
    nowOf(address, kind),
  );
  const marked = (shape.marked ?? shape.html).replace(
    SLOT,
    (_, address: string, kind: ProbeKind = 'string') => {
      const token = `xcms${Object.keys(tokens).length + 1}x`;
      const field = fieldOf(address);
      tokens[token] = {
        ...field,
        kind,
        ...(field.path[0] === 'data' && { frontmatter: true }),
      };
      const value = contentOf(address, kind);
      if (kind === 'markdown') return `${token} ${value}`;
      return kind === 'string' ? `${value} ${token}` : `${value}#${token}`;
    },
  );
  document.body.innerHTML = html;
  for (const [id, text] of Object.entries(shape.scripted ?? {}))
    (document.getElementById(id) as Element).textContent = text;

  const located = buildLocators(window, `<body>${marked}</body>`, tokens);
  const hashes = hashPositions(
    window,
    `<body>${html}</body>`,
    [...located.values()].flatMap(({ locators }) => locators),
    `<body>${marked}</body>`,
  );
  const found = evidenceOf(document, {
    tokens,
    located,
    trusted: (element, locator, { kind, ...field }) =>
      hashes.get(elementKey(locator.tagName, locator.indexes)) ===
        elementHash(element) &&
      showsValue(
        element,
        kind,
        nowOf(addressOf(field), kind),
        locator.attribute,
      ),
    marked: (mark) => (mark === 'none' ? undefined : fieldOf(mark)),
  });
  const input: MapInput = {
    ...found,
    body: document.body,
    own: shape.own,
    head: (shape.head ?? []).map(fieldOf),
    references: Object.entries(shape.refs ?? {}).map(([from, target]) => ({
      ...fieldOf(from),
      target,
    })),
    hidden,
  };
  const map = bothWays(input);
  const answer = (address: string, suffix = (_: Element): string => '') => {
    const { document: key, path } = fieldOf(address);
    const { step, element } = map.resolve(key, path);
    return element
      ? `${step} ${element.id || element.localName}${suffix(element)}`
      : step;
  };
  return {
    map,
    input,
    answer: (address) => answer(address),
    exact: (address) =>
      answer(
        address,
        (element) =>
          ` ${Array.from(document.querySelectorAll('*')).indexOf(element)}`,
      ),
    click(id) {
      const hit = map.at(document.getElementById(id) as Element);
      return hit ? addressOf(hit.node) : '';
    },
  };
}
