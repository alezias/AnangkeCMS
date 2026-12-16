// @vitest-environment happy-dom
// The breadcrumb line: the path it builds from the focused field, and what each step does.
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FetchLike } from '../api/api.ts';
import { createDocumentSession } from '../model/document-session.ts';
import { createDraftStore } from '../model/draft-store.ts';
import { en } from '../strings/en.ts';
import { Breadcrumbs } from './breadcrumbs.tsx';
import { DocumentForm } from './document-form.tsx';
import type { FieldServices } from './fields/field-props.ts';

const SERVICES: FieldServices = {
  uploadImage: () => Promise.reject(new Error('not used')),
  listPublicImages: () => Promise.reject(new Error('not used')),
  listCollection: () => Promise.reject(new Error('not used')),
};

const SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    metadata: {
      type: 'object',
      properties: {
        openGraph: {
          type: 'object',
          properties: { image: { type: 'string' } },
        },
      },
    },
    blocks: {
      type: 'array',
      items: {
        oneOf: [
          {
            type: 'object',
            required: ['type'],
            properties: {
              type: { const: 'text' },
              heading: { type: 'string' },
            },
          },
        ],
        cmsDiscriminator: 'type',
      },
    },
    tags: { type: 'array', items: { type: 'string' } },
  },
};

const VALUE = {
  title: 'T',
  metadata: { openGraph: { image: 'i' } },
  blocks: [
    { type: 'text', heading: 'H0' },
    { type: 'text', heading: 'H1' },
  ],
  tags: ['x', 'y'],
};

const DOCS_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    data: {
      type: 'object',
      properties: { title: { type: 'string' } },
    },
    box: {
      type: 'object',
      properties: {
        hero: {
          oneOf: [
            {
              type: 'object',
              properties: {
                type: { const: 'plain' },
                title: { type: 'string' },
              },
            },
          ],
          cmsDiscriminator: 'type',
        },
      },
    },
  },
};

const fetchImpl: FetchLike = async (url) => {
  if (url === '/api/schema')
    return Response.json({
      collections: [
        { name: 'post', schema: SCHEMA },
        { name: 'docs', schema: DOCS_SCHEMA },
      ],
    });
  const key = decodeURIComponent(url.split('key=')[1] ?? '');
  if (key === 'docs/md')
    return Response.json({
      key,
      file: `src/content/${key}.md`,
      format: 'md',
      editable: true,
      buildTime: false,
      revision: 'r',
      value: {
        data: { title: 'Top title', data: { title: 'Front title' } },
        body: 'Body',
      },
    });
  if (key === 'docs/broken')
    return Response.json({
      key,
      file: `src/content/${key}.json`,
      format: 'json',
      editable: true,
      buildTime: false,
      revision: 'r',
      value: { title: 'Top title', box: { hero: { type: 'nope' } } },
    });
  return Response.json({
    key,
    file: `src/content/${key}.json`,
    format: 'json',
    editable: true,
    buildTime: false,
    revision: 'r',
    value: VALUE,
  });
};

const roots: HTMLElement[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    render(null, root);
    root.remove();
  }
});

const settled = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

async function mounted(
  page: string | null = '/homes/saas',
  key = 'post/landing',
) {
  const session = createDocumentSession({
    fetchImpl,
    store: createDraftStore(),
    changed: vi.fn(),
  });
  const root = document.createElement('div');
  document.body.append(root);
  roots.push(root);
  const show = (path: string | undefined) =>
    render(
      <>
        <Breadcrumbs session={session} page={path} strings={en} />
        <DocumentForm
          session={session}
          errors={[]}
          previewOrigin={undefined}
          services={SERVICES}
          strings={en}
        />
      </>,
      root,
    );
  show(page ?? undefined);
  await session.open(key);
  await settled();
  return { root, session, show };
}

function focusOn(root: HTMLElement, selector: string): void {
  const control = root.querySelector<HTMLElement>(selector);
  if (control === null) throw new Error(`no ${selector}`);
  control.focus();
  // happy-dom moves the focus without the `focusin` a browser sends.
  control.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
}

const stepsOf = (root: HTMLElement) =>
  [...root.querySelectorAll('nav li')].map((item) => item.textContent);

describe('Breadcrumbs', () => {
  it('shows nothing before a document is open', async () => {
    const session = createDocumentSession({
      fetchImpl,
      store: createDraftStore(),
      changed: vi.fn(),
    });
    const root = document.createElement('div');
    render(<Breadcrumbs session={session} page="/p" strings={en} />, root);
    expect(root.querySelector('nav')).toBeNull();
  });

  it('is a labelled nav with an ordered list: the page as plain text, then the document as a button', async () => {
    const { root } = await mounted();
    const nav = root.querySelector('nav');
    expect(nav?.getAttribute('aria-label')).toBe('Breadcrumb');
    expect(nav?.querySelector('ol')).not.toBeNull();
    expect(stepsOf(root)).toStrictEqual(['Page /homes/saas', 'post/landing']);
    const items = [...root.querySelectorAll('nav li')];
    expect(items[0]?.querySelector('button')).toBeNull();
    expect(items[1]?.querySelector('button')?.textContent).toBe('post/landing');
    expect(items[1]?.getAttribute('aria-current')).toBe('location');
    expect(items[0]?.getAttribute('aria-current')).toBeNull();
  });

  it('leaves out the page step when the page is not known', async () => {
    const { root } = await mounted(null);
    expect(stepsOf(root)).toStrictEqual(['post/landing']);
  });

  it('follows a page change', async () => {
    const { root, show } = await mounted();
    show('/other');
    await settled();
    expect(stepsOf(root)).toStrictEqual(['Page /other', 'post/landing']);
  });

  it('adds the nested field path of the focused control, the last step marked current', async () => {
    const { root } = await mounted();
    focusOn(root, '#field-metadata-openGraph-image');
    await settled();
    expect(stepsOf(root)).toStrictEqual([
      'Page /homes/saas',
      'post/landing',
      'metadata',
      'openGraph',
      'image',
    ]);
    const items = [...root.querySelectorAll('nav li')];
    expect(
      items.map((item) => item.getAttribute('aria-current')),
    ).toStrictEqual([null, null, null, null, 'location']);
  });

  it('names a list item by its position and a union block by its row and its field', async () => {
    const { root } = await mounted();
    focusOn(root, '#field-blocks-1-heading');
    await settled();
    expect(stepsOf(root).slice(2)).toStrictEqual([
      'blocks',
      'Item 2',
      'heading',
    ]);
    focusOn(root, '#field-tags-0');
    await settled();
    expect(stepsOf(root).slice(2)).toStrictEqual(['tags', 'Item 1']);
  });

  it('keeps the last path when the focus leaves the form, and starts again at the document for another document', async () => {
    const { root, session } = await mounted();
    focusOn(root, '#field-title');
    await settled();
    const outside = document.createElement('button');
    document.body.append(outside);
    outside.focus();
    outside.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    await settled();
    outside.remove();
    expect(stepsOf(root).slice(2)).toStrictEqual(['title']);
    await session.open('post/second');
    await settled();
    expect(stepsOf(root)).toStrictEqual(['Page /homes/saas', 'post/second']);
  });

  it('scrolls to the top of the form from the document step', async () => {
    const { root } = await mounted();
    const form = root.querySelector<HTMLElement>('section.form');
    const scroll = vi.fn();
    if (form !== null) form.scrollIntoView = scroll;
    root.querySelectorAll<HTMLButtonElement>('nav button')[0]?.click();
    expect(scroll).toHaveBeenCalledWith({ block: 'start' });
  });

  it('reveals the container of a field step through the shared expand state: opens it and focuses its first control', async () => {
    const { root, session } = await mounted();
    focusOn(root, '#field-metadata-openGraph-image');
    await settled();
    for (const group of root.querySelectorAll('details')) {
      group.open = false;
      group.dispatchEvent(new Event('toggle'));
    }
    await settled();
    const reveal = vi.spyOn(session.expand, 'reveal');
    const step = [
      ...root.querySelectorAll<HTMLButtonElement>('nav button'),
    ].find((button) => button.textContent === 'openGraph');
    step?.click();
    await settled();
    expect(reveal).toHaveBeenCalledWith(['metadata', 'openGraph']);
    expect(session.expand.entryOf(['metadata']).value.open).toBe(true);
    expect(root.querySelector('details')?.open).toBe(true);
    expect(document.activeElement?.id).toBe('field-metadata-openGraph-image');
  });

  it('keeps Item n when the focus is on a row action of a list', async () => {
    const { root } = await mounted();
    focusOn(root, 'button[aria-label="Move item 1 down"]');
    await settled();
    expect(stepsOf(root).slice(2)).toStrictEqual(['blocks', 'Item 1']);
    focusOn(root, 'button[aria-label="Remove item 2"]');
    await settled();
    expect(stepsOf(root).slice(2)).toStrictEqual(['blocks', 'Item 2']);
  });

  it('shows a field with an empty key under a name', async () => {
    const { root } = await mounted();
    const field = root.querySelector('.field');
    field?.setAttribute('data-field-path', '[""]');
    const input = field?.querySelector('input');
    input?.focus();
    input?.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    await settled();
    expect(stepsOf(root).slice(2)).toStrictEqual(['(empty name)']);
  });

  it('reveal of an Item step lands inside that item: scrolls to it and focuses its first control', async () => {
    const { root } = await mounted();
    focusOn(root, '#field-blocks-0-heading');
    await settled();
    const second = root.querySelector<HTMLElement>('#field-blocks-1-heading');
    const scroll = vi.fn();
    if (second !== null) second.scrollIntoView = scroll;
    // The step names the second item.
    focusOn(root, '#field-blocks-1-heading');
    await settled();
    const outside = document.createElement('button');
    document.body.append(outside);
    outside.focus();
    outside.remove();
    [...root.querySelectorAll<HTMLButtonElement>('nav button')]
      .find((button) => button.textContent === 'Item 2')
      ?.click();
    await settled();
    expect(scroll).toHaveBeenCalledOnce();
    const block = root.querySelector('[data-path=\'["blocks",1]\']');
    expect(block?.contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.id).toBe('field-blocks-1-heading');
  });

  it('reveals a list item and a union block row by their own paths', async () => {
    const { root, session } = await mounted();
    focusOn(root, '#field-blocks-1-heading');
    await settled();
    const reveal = vi.spyOn(session.expand, 'reveal');
    const buttons = [...root.querySelectorAll<HTMLButtonElement>('nav button')];
    buttons.find((button) => button.textContent === 'Item 2')?.click();
    buttons.find((button) => button.textContent === 'blocks')?.click();
    expect(reveal.mock.calls).toStrictEqual([[['blocks', 1]], [['blocks']]]);
  });

  it('reveals the exact Markdown field for a top-level title and a group data.title', async () => {
    const { root } = await mounted('/p', 'docs/md');
    focusOn(root, '#field-title');
    await settled();
    expect(stepsOf(root).slice(2)).toStrictEqual(['data', 'title']);
    const titleButtons = () =>
      [...root.querySelectorAll<HTMLButtonElement>('nav button')].filter(
        (button) => button.textContent === 'title',
      );
    await act(async () => {
      titleButtons().at(-1)?.click();
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    expect(document.activeElement?.id).toBe('field-title');

    focusOn(root, '#field-data-title');
    await settled();
    expect(stepsOf(root).slice(2)).toStrictEqual(['data', 'data', 'title']);
    await act(async () => {
      titleButtons().at(-1)?.click();
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    expect(document.activeElement?.id).toBe('field-data-title');
    expect(document.activeElement).toBe(
      root.querySelector('#field-data-title'),
    );
  });

  it('reveals the ancestor json editor from a nested field breadcrumb step', async () => {
    const { root } = await mounted('/p', 'docs/broken');
    const form = root.querySelector('section.form');
    if (form === null) throw new Error('no form');
    const nested = document.createElement('span');
    nested.tabIndex = -1;
    nested.setAttribute('data-field-path', '["box","hero","title"]');
    form.append(nested);
    nested.focus();
    nested.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    await settled();
    expect(stepsOf(root).slice(2)).toStrictEqual(['box', 'hero', 'title']);
    const titleStep = [
      ...root.querySelectorAll<HTMLButtonElement>('nav button'),
    ].find((button) => button.textContent === 'title');
    if (titleStep === undefined) throw new Error('no title step');
    await act(async () => {
      titleStep.click();
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    expect(document.activeElement?.id).toBe('field-box-hero');
    expect(document.activeElement).toBe(
      root.querySelector('textarea#field-box-hero'),
    );
  });
});
