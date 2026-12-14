// @vitest-environment happy-dom
// The body of a Markdown or MDX document in the form (3.10g): the five states the site's body hint and the text give, and the
// body kept as it is whatever the form shows.
import { options, render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FetchLike } from '../api/api.ts';
import { createDocumentSession } from '../model/document-session.ts';
import { createDraftStore } from '../model/draft-store.ts';
import { en } from '../strings/en.ts';
import { DocumentForm } from './document-form.tsx';
import type { FieldServices } from './fields/field-props.ts';

const SCHEMA = { type: 'object', properties: { title: { type: 'string' } } };

/** A body of both line-break kinds, and a trailing newline: the save must keep every byte. */
const AWKWARD = 'First line\r\nSecond line\n\nLast line\r\n';

/** The documents of the fake CMS: one collection per hint, so each document is the same but for what its collection says. */
function docOf(key: string, format: 'md' | 'mdx', body: string | undefined) {
  return {
    key,
    format,
    editable: true,
    revision: 'r1',
    buildTime: false,
    value: { data: { title: 'T' }, ...(body === undefined ? {} : { body }) },
  };
}

/** A Markdown document with empty frontmatter, in a collection with no schema: its form infers the one json field of the file. */
function bareOf(key: string, body: string) {
  return {
    ...docOf(key, 'md', body),
    value: { data: {}, body },
  };
}

function fakeFetch(): FetchLike {
  const docs: Record<string, unknown> = {
    'plain/full': docOf('plain/full', 'md', 'Some text'),
    'plain/empty': docOf('plain/empty', 'md', ''),
    'plain/absent': docOf('plain/absent', 'md', undefined),
    'plain/mdx-empty': docOf('plain/mdx-empty', 'mdx', ''),
    'shown/empty': docOf('shown/empty', 'md', ''),
    'shown/full': docOf('shown/full', 'md', 'Some text'),
    'hidden/empty': docOf('hidden/empty', 'md', ''),
    'hidden/absent': docOf('hidden/absent', 'md', undefined),
    'hidden/full': docOf('hidden/full', 'md', 'Some text'),
    'hidden/mdx-full': docOf('hidden/mdx-full', 'mdx', 'Some text'),
    'hidden/awkward': docOf('hidden/awkward', 'md', AWKWARD),
    'plain/awkward': docOf('plain/awkward', 'md', AWKWARD),
    'bare/empty': bareOf('bare/empty', ''),
    'bare/full': bareOf('bare/full', 'Some text'),
    'bareshown/empty': bareOf('bareshown/empty', ''),
    'barehidden/empty': bareOf('barehidden/empty', ''),
    'barehidden/full': bareOf('barehidden/full', 'Some text'),
  };
  return async (url) => {
    if (url === '/api/schema')
      return Response.json({
        collections: [
          { name: 'plain', schema: SCHEMA },
          { name: 'shown', schema: SCHEMA, body: 'shown' },
          { name: 'hidden', schema: SCHEMA, body: 'hidden' },
          { name: 'bareshown', body: 'shown' },
          { name: 'barehidden', body: 'hidden' },
        ],
      });
    const doc = docs[decodeURIComponent(url.split('key=')[1] ?? '')];
    return doc === undefined
      ? Response.json(
          { error: 'unknown-document', message: 'No' },
          { status: 404 },
        )
      : Response.json(doc);
  };
}

function servicesStub(): FieldServices {
  return {
    uploadImage: () => Promise.reject(new Error('not used')),
    listPublicImages: () => Promise.reject(new Error('not used')),
    listCollection: () => Promise.reject(new Error('not used')),
  };
}

async function formOf(key: string) {
  const session = createDocumentSession({
    fetchImpl: fakeFetch(),
    store: createDraftStore(),
    changed: vi.fn(),
  });
  await session.open(key);
  const root = document.createElement('div');
  document.body.append(root);
  render(
    <DocumentForm
      session={session}
      errors={[]}
      previewOrigin={undefined}
      services={servicesStub()}
      strings={en}
    />,
    root,
  );
  return { root, session };
}

const bodyOf = (root: HTMLElement) =>
  root.querySelector<HTMLTextAreaElement>('textarea[id="body-field"]');
const buttonOf = (root: HTMLElement) =>
  [...root.querySelectorAll('button')].find(
    (item) => item.textContent === en.addBodyText,
  );
const collapsedOf = (root: HTMLElement) =>
  root.querySelector<HTMLDetailsElement>('details.body-collapsed');
/** Lets Preact render what the last change put on the page: with its renders on the microtask queue (see beforeEach), a few
 *  turns of it are enough, and no clock is read. */
const rendered = async () => {
  for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
};

function typeInto(control: HTMLElement, text: string) {
  (control as HTMLTextAreaElement).value = text;
  control.dispatchEvent(new Event('input'));
}

describe('DocumentForm: the body of a Markdown document (3.10g)', () => {
  // The focus test looks the field up by its id on the document, so no form of an earlier test may stay on it.
  const debounced = options.debounceRendering;
  beforeEach(() => {
    options.debounceRendering = queueMicrotask;
  });
  afterEach(() => {
    if (debounced === undefined)
      Reflect.deleteProperty(options, 'debounceRendering');
    else options.debounceRendering = debounced;
    document.body.replaceChildren();
  });

  it.each(['plain/full', 'shown/full'])(
    'shows the text area of a body with text, in %s',
    async (key) => {
      const { root } = await formOf(key);
      expect(bodyOf(root)?.value).toBe('Some text');
      expect(buttonOf(root)).toBeUndefined();
      expect(collapsedOf(root)).toBeNull();
    },
  );

  it.each(['plain/empty', 'plain/absent', 'plain/mdx-empty'])(
    'offers a button, and no text area, for an empty body with no hint, in %s',
    async (key) => {
      const { root } = await formOf(key);
      expect(buttonOf(root)?.getAttribute('type')).toBe('button');
      expect(bodyOf(root)).toBeNull();
      expect(root.textContent).not.toContain('Body');
    },
  );

  it('reveals the text area and focuses it when the button is clicked, and leaves the draft as it was', async () => {
    const { root, session } = await formOf('plain/empty');
    const before = session.value.value;
    buttonOf(root)?.click();
    await vi.waitFor(() => expect(bodyOf(root)).not.toBeNull());
    // The focus is set by an effect, which runs after the paint.
    await vi.waitFor(() => expect(document.activeElement).toBe(bodyOf(root)));
    expect(buttonOf(root)).toBeUndefined();
    expect(session.value.value).toStrictEqual(before);
  });

  it('keeps the text area while the author types the first text and deletes it again', async () => {
    const { root, session } = await formOf('plain/empty');
    buttonOf(root)?.click();
    await vi.waitFor(() => expect(bodyOf(root)).not.toBeNull());
    typeInto(bodyOf(root) as HTMLElement, 'x');
    await rendered();
    expect(bodyOf(root)?.value).toBe('x');
    typeInto(bodyOf(root) as HTMLElement, '');
    await rendered();
    expect(bodyOf(root)).not.toBeNull();
    expect(buttonOf(root)).toBeUndefined();
    expect(session.value.value).toStrictEqual({
      data: { title: 'T' },
      body: '',
    });
  });

  it('shows the text area of an empty body when the site says its page shows it', async () => {
    const { root } = await formOf('shown/empty');
    expect(bodyOf(root)?.value).toBe('');
    expect(buttonOf(root)).toBeUndefined();
  });

  it.each(['hidden/empty', 'hidden/absent'])(
    'shows no body field at all for an empty body its page never shows, in %s',
    async (key) => {
      const { root } = await formOf(key);
      expect(bodyOf(root)).toBeNull();
      expect(buttonOf(root)).toBeUndefined();
      expect(collapsedOf(root)).toBeNull();
    },
  );

  it.each(['hidden/full', 'hidden/mdx-full'])(
    'keeps the text of a body its page never shows, collapsed under a note, in %s',
    async (key) => {
      const { root } = await formOf(key);
      const details = collapsedOf(root);
      expect(details?.open).toBe(false);
      expect(details?.querySelector('summary')?.textContent).toBe(
        'This page does not show this text',
      );
      expect(bodyOf(root)?.value).toBe('Some text');
      expect(details?.contains(bodyOf(root))).toBe(true);
    },
  );

  it('keeps a collapsed body while the author empties it', async () => {
    const { root, session } = await formOf('hidden/full');
    typeInto(bodyOf(root) as HTMLElement, '');
    await rendered();
    expect(bodyOf(root)).not.toBeNull();
    expect(session.value.value).toStrictEqual({
      data: { title: 'T' },
      body: '',
    });
  });

  it('keeps the focused text area of a body that opened with text while the author clears it, and takes the retyped text', async () => {
    const { root, session } = await formOf('plain/full');
    const body = bodyOf(root) as HTMLTextAreaElement;
    body.focus();
    typeInto(body, '');
    await rendered();
    expect(bodyOf(root)).toBe(body);
    expect(document.activeElement).toBe(body);
    expect(buttonOf(root)).toBeUndefined();
    typeInto(body, 'again');
    await rendered();
    expect(bodyOf(root)).toBe(body);
    expect(session.value.value).toStrictEqual({
      data: { title: 'T' },
      body: 'again',
    });
  });

  it.each([
    ['bare/empty', 'add'],
    ['bare/full', 'field'],
    ['bareshown/empty', 'field'],
    ['barehidden/empty', 'none'],
    ['barehidden/full', 'collapsed'],
  ])(
    'applies the body states to a Markdown document with no schema and no frontmatter, %s: %s',
    async (key, view) => {
      const { root, session } = await formOf(key);
      const expected = {
        add: [false, true, false],
        field: [true, false, false],
        none: [false, false, false],
        collapsed: [true, false, true],
      }[view];
      expect([
        bodyOf(root) !== null,
        buttonOf(root) !== undefined,
        collapsedOf(root) !== null,
      ]).toStrictEqual(expected);
      // The frontmatter is the one json field: it edits `data`, and leaves the body as it is.
      const json = root.querySelector<HTMLTextAreaElement>(
        'textarea:not([id="body-field"])',
      );
      expect(json?.value).toBe('{}');
      typeInto(json as HTMLElement, '{"a":1}');
      const value = session.value.value as { data: unknown; body?: string };
      expect(value.data).toStrictEqual({ a: 1 });
      expect(value.body).toBe(key.endsWith('/full') ? 'Some text' : '');
    },
  );

  it.each(['hidden/awkward', 'plain/awkward'])(
    'keeps the body byte for byte when the title is edited, in %s',
    async (key) => {
      const { root, session } = await formOf(key);
      const title = root.querySelector<HTMLInputElement>('input');
      typeInto(title as HTMLElement, 'New');
      expect(session.value.value).toStrictEqual({
        data: { title: 'New' },
        body: AWKWARD,
      });
    },
  );

  it.each(['hidden/empty', 'hidden/absent', 'plain/empty', 'plain/absent'])(
    'does not add a body to the draft that had none, when the title is edited, in %s',
    async (key) => {
      const { root, session } = await formOf(key);
      const before = session.value.value as { body?: string };
      typeInto(root.querySelector('input') as HTMLElement, 'New');
      expect(session.value.value).toStrictEqual({
        data: { title: 'New' },
        ...('body' in before ? { body: before.body } : {}),
      });
    },
  );
});
