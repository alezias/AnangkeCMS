// @vitest-environment happy-dom
// The field side of the preview map: the Show in preview button and its answers, the field marks, and scroll on an
// explicit focus only.
import { render } from 'preact';
import { act } from 'preact/test-utils';
import {
  type EditorMessage,
  PROTOCOL_VERSION,
  type ShownMessage,
} from 'preview-protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FetchLike } from '../api/api.ts';
import { createDocumentSession } from '../model/document-session.ts';
import { createDraftStore } from '../model/draft-store.ts';
import { type PreviewPath, shownFieldsOf } from '../model/field-map.ts';
import {
  createPreviewControl,
  type PreviewControl,
  type PreviewSize,
} from '../model/preview-width.ts';
import {
  createPreviewController,
  type ScrollOutcome,
} from '../preview/controller.ts';
import { en } from '../strings/en.ts';
import { DocumentForm, type DocumentFormProps } from './document-form.tsx';
import type { FieldServices } from './fields/field-props.ts';

/** The shown map of a page that answers for each document, by default that an element shows each field its body has. */
const answeredOf = (
  path: string,
  documents: ShownMessage['documents'],
  complete: boolean,
) =>
  shownFieldsOf(
    path,
    Object.fromEntries(
      Object.entries(documents).map(([key, found]) => [
        key,
        { own: found.body, ...found },
      ]),
    ),
    complete,
  );

const SERVICES: FieldServices = {
  uploadImage: () => Promise.reject(new Error('not used')),
  listPublicImages: () => Promise.reject(new Error('not used')),
  listCollection: () => Promise.reject(new Error('not used')),
};

const SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    description: { type: 'string' },
    meta: { type: 'string' },
    flag: { type: 'boolean' },
    image: { type: 'string', cms: 'image' },
  },
};

const POSTS_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    body: { type: 'string', ui: { label: 'Frontmatter body' } },
  },
};

const TREE_SCHEMA = {
  type: 'object',
  properties: {
    variant: { type: 'string', enum: ['plain', 'dark'] },
    hide: { type: 'boolean' },
    seo: { type: 'object', properties: { title: { type: 'string' } } },
    other: { type: 'object', properties: { title: { type: 'string' } } },
    sections: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          cta: { type: 'object', properties: { label: { type: 'string' } } },
        },
      },
    },
  },
};

const SHOP_SCHEMA = {
  type: 'object',
  properties: {
    heading: { type: 'string' },
    product: { type: 'string', cms: 'reference', collection: 'products' },
    also: {
      type: 'array',
      items: { type: 'string', cms: 'reference', collection: 'products' },
    },
  },
};

const NOTES_SCHEMA = {
  type: 'object',
  properties: {
    words: { type: 'array', items: { type: 'string' } },
    people: {
      type: 'array',
      items: { type: 'string', cms: 'reference', collection: 'people' },
    },
  },
};

const VALUES: Record<string, unknown> = {
  'notes/one': { words: ['one', 'two'], people: ['ana', 'marco'] },
  'shop/one': { heading: 'Shop', product: 'a', also: ['b'] },
  'tree/one': {
    variant: 'plain',
    hide: false,
    seo: { title: 'Seo' },
    other: { title: 'Elsewhere' },
    sections: [{ title: 'First', cta: { label: 'Go' } }],
  },
  'pages/one': {
    title: 'Title',
    description: 'Description',
    meta: 'Meta',
    flag: true,
  },
  'pages/two': { title: 'Other', description: '', meta: '', flag: false },
  'pages/blank': {
    title: 'Other',
    description: '',
    meta: 'Unrendered',
    flag: false,
  },
  'pages/md': { data: { title: 'Markdown' }, body: 'A body' },
  'posts/a': {
    data: { title: 'Post', body: 'Frontmatter body' },
    body: 'Rendered body',
  },
  'data:src/config/site.json': { title: 'Config', settings: {} },
  'pages/links': {
    title: 'Title',
    description: '/blog',
    meta: '',
    flag: false,
    image: '/blog',
  },
};

function pagesFetch(): FetchLike {
  return async (url) => {
    if (url === '/api/schema')
      return Response.json({
        collections: [
          { name: 'pages', schema: SCHEMA },
          { name: 'posts', schema: POSTS_SCHEMA },
          { name: 'tree', schema: TREE_SCHEMA },
          { name: 'shop', schema: SHOP_SCHEMA },
          { name: 'notes', schema: NOTES_SCHEMA },
        ],
      });
    const key = decodeURIComponent(url.split('key=')[1] ?? '');
    return Response.json({
      key,
      file: `src/content/${key}.json`,
      format: key === 'pages/md' || key.startsWith('posts/') ? 'md' : 'json',
      editable: true,
      buildTime: false,
      revision: `r-${key}`,
      value: VALUES[key],
    });
  };
}

const roots: HTMLElement[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    render(null, root);
    root.remove();
  }
});

/** Lets Preact render the last change and run its effects. */
const settled = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

async function formOf(
  key: string,
  options: {
    readonly shown?: ReturnType<typeof shownFieldsOf>;
    readonly onScrollTo?: (
      document: string,
      path: PreviewPath,
    ) => Promise<ScrollOutcome>;
    readonly goToPage?: DocumentFormProps['goToPage'];
    readonly onHighlight?: DocumentFormProps['onHighlight'];
    readonly services?: FieldServices;
    readonly preview?: PreviewControl;
  } = {},
) {
  const session = createDocumentSession({
    fetchImpl: pagesFetch(),
    store: createDraftStore(),
    changed: vi.fn(),
  });
  await session.open(key);
  const root = document.createElement('div');
  document.body.append(root);
  roots.push(root);
  const onScrollTo =
    options.onScrollTo ?? vi.fn(async (): Promise<ScrollOutcome> => 'yes');
  const draw = (shown = options.shown) =>
    render(
      <DocumentForm
        session={session}
        errors={[]}
        previewOrigin={undefined}
        services={options.services ?? SERVICES}
        strings={en}
        shown={shown}
        onScrollTo={onScrollTo}
        goToPage={options.goToPage}
        {...(options.onHighlight && { onHighlight: options.onHighlight })}
        {...(options.preview && { preview: options.preview })}
      />,
      root,
    );
  draw();
  return { root, session, onScrollTo, draw };
}

function fieldRow(root: HTMLElement, label: string): HTMLElement {
  const row = [...root.querySelectorAll<HTMLElement>('.field')].find(
    (item) => item.querySelector('.label')?.firstChild?.textContent === label,
  );
  if (row === undefined) throw new Error(`no field ${label}`);
  return row;
}

describe('the preview map in the field rows', () => {
  it('puts Show in preview only on a row with a body locator, and marks the other rows', async () => {
    const shown = answeredOf(
      '/pages/one',
      {
        'pages/one': {
          body: [['title']],
          head: [['meta']],
          allocated: [['title'], ['meta'], ['description']],
        },
      },
      true,
    );
    const { root } = await formOf('pages/one', { shown });
    const title = fieldRow(root, 'Title');
    expect(title.querySelector('button')?.getAttribute('aria-label')).toBe(
      en.showInPreview,
    );
    expect(title.querySelector('.field-mark')).toBeNull();
    expect(
      fieldRow(root, 'Meta').querySelector('.field-mark')?.textContent,
    ).toBe(en.usedInMetadata);
    expect(fieldRow(root, 'Meta').querySelector('button')).toBeNull();
    expect(
      fieldRow(root, 'Description').querySelector('.field-mark')?.textContent,
    ).toBe(en.notShownOnPage);
    expect(fieldRow(root, 'Description').querySelector('button')).toBeNull();
    expect(fieldRow(root, 'Flag').querySelector('.field-mark')).toBeNull();
  });

  it('gives no not-shown mark to a Markdown body the probe did not tokenize, and marks a tokenized body without a locator', async () => {
    const codeOnly = answeredOf(
      '/pages/md',
      { 'pages/md': { body: [], head: [], allocated: [] } },
      true,
    );
    const first = await formOf('pages/md', { shown: codeOnly });
    expect(
      fieldRow(first.root, 'Body').querySelector('.field-mark'),
    ).toBeNull();

    const paragraph = answeredOf(
      '/pages/md',
      { 'pages/md': { body: [], head: [], allocated: [['body']] } },
      true,
    );
    const second = await formOf('pages/md', { shown: paragraph });
    expect(
      fieldRow(second.root, 'Body').querySelector('.field-mark')?.textContent,
    ).toBe(en.notShownOnPage);
  });

  it('gives no not-shown mark to an untokenized inferred field of a data document, while a json field keeps no mark', async () => {
    const shown = answeredOf(
      '/data',
      {
        'data:src/config/site.json': {
          body: [],
          head: [],
          allocated: [],
        },
      },
      true,
    );
    const { root } = await formOf('data:src/config/site.json', { shown });
    expect(fieldRow(root, 'Title').querySelector('.field-mark')).toBeNull();
    const settings = fieldRow(root, 'Settings');
    expect(settings.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe(
      '{}',
    );
    expect(settings.querySelector('.field-mark')).toBeNull();
  });

  it('gives no not-shown mark to an empty string, and marks an allocated string the page did not render', async () => {
    const shown = answeredOf(
      '/pages/blank',
      {
        'pages/blank': {
          body: [['title']],
          head: [],
          allocated: [['title'], ['meta']],
        },
      },
      true,
    );
    const { root } = await formOf('pages/blank', { shown });
    expect(
      fieldRow(root, 'Description').querySelector('.field-mark'),
    ).toBeNull();
    expect(
      fieldRow(root, 'Meta').querySelector('.field-mark')?.textContent,
    ).toBe(en.notShownOnPage);
  });

  it('gives no not-shown mark when the probe was incomplete, and never marks an image without a locator', async () => {
    const incomplete = answeredOf(
      '/pages/one',
      { 'pages/one': { body: [], head: [] } },
      false,
    );
    const first = await formOf('pages/one', { shown: incomplete });
    expect(
      fieldRow(first.root, 'Title').querySelector('.field-mark'),
    ).toBeNull();
    const complete = answeredOf(
      '/pages/one',
      { 'pages/one': { body: [], head: [], allocated: [['description']] } },
      true,
    );
    const second = await formOf('pages/one', { shown: complete });
    expect(
      fieldRow(second.root, 'Description').querySelector('.field-mark')
        ?.textContent,
    ).toBe(en.notShownOnPage);
    expect(
      fieldRow(second.root, 'Image').querySelector('.field-mark'),
    ).toBeNull();
  });

  it('sends scroll-to for a field and shows hidden, not found, and nothing extra for found', async () => {
    const shown = answeredOf(
      '/pages/one',
      { 'pages/one': { body: [['title']], head: [] } },
      true,
    );
    const onScrollTo = vi
      .fn<(document: string, path: PreviewPath) => Promise<ScrollOutcome>>()
      .mockResolvedValueOnce('hidden')
      .mockResolvedValueOnce('no')
      .mockResolvedValueOnce('yes');
    const { root } = await formOf('pages/one', { shown, onScrollTo });
    const button = fieldRow(root, 'Title').querySelector<HTMLButtonElement>(
      '[data-preview-action="show"]',
    );
    if (button === null) throw new Error('no Show in preview button');
    button.click();
    await settled();
    expect(onScrollTo).toHaveBeenCalledExactlyOnceWith(
      'pages/one',
      ['title'],
      undefined,
    );
    expect(
      fieldRow(root, 'Title').querySelector('[role="status"]')?.textContent,
    ).toBe(en.hiddenOnPage);
    button.click();
    await settled();
    expect(
      fieldRow(root, 'Title').querySelector('[role="status"]')?.textContent,
    ).toBe(en.notFoundOnPage);
    button.click();
    await settled();
    expect(fieldRow(root, 'Title').querySelector('[role="status"]')).toBeNull();
  });

  it('says nothing about a field that the part around it stands for when the page answers that it did not find it', async () => {
    const shown = answeredOf(
      '/pages/one',
      {
        'pages/one': {
          body: [['title']],
          head: [],
          parts: [[]],
        },
      },
      true,
    );
    const onScrollTo = vi.fn(async (): Promise<ScrollOutcome> => 'no');
    const { root } = await formOf('pages/one', { shown, onScrollTo });
    const button = fieldRow(root, 'Description').querySelector('button');
    if (button === null) throw new Error('no Show in preview button');
    button.click();
    await settled();
    expect(onScrollTo).toHaveBeenCalledExactlyOnceWith(
      'pages/one',
      ['description'],
      undefined,
    );
    expect(
      fieldRow(root, 'Description').querySelector('[role="status"]'),
    ).toBeNull();
  });

  it('scrolls on a focus only for a shown field, ignores the Show button focus, and on typing asks only for a field out of view', async () => {
    const shown = answeredOf(
      '/pages/one',
      { 'pages/one': { body: [['title']], head: [] } },
      true,
    );
    const onScrollTo = vi.fn(
      async (_document: string, _path: PreviewPath): Promise<ScrollOutcome> =>
        'yes',
    );
    const { root } = await formOf('pages/one', { shown, onScrollTo });
    const title = fieldRow(root, 'Title').querySelector('input');
    if (title === null) throw new Error('no title input');
    title.focus();
    await settled();
    expect(onScrollTo).toHaveBeenCalledExactlyOnceWith(
      'pages/one',
      ['title'],
      undefined,
    );
    onScrollTo.mockClear();
    title.value = 'Changed';
    title.dispatchEvent(new Event('input', { bubbles: true }));
    await settled();
    expect(onScrollTo).toHaveBeenCalledExactlyOnceWith('pages/one', ['title'], {
      ifAway: true,
    });
    onScrollTo.mockClear();

    const description = fieldRow(root, 'Description').querySelector('input');
    if (description === null) throw new Error('no description input');
    description.focus();
    await settled();
    expect(onScrollTo).not.toHaveBeenCalled();

    const button = fieldRow(root, 'Title').querySelector<HTMLButtonElement>(
      '[data-preview-action="show"]',
    );
    if (button === null) throw new Error('no Show in preview button');
    button.focus();
    button.click();
    await settled();
    expect(onScrollTo).toHaveBeenCalledExactlyOnceWith(
      'pages/one',
      ['title'],
      undefined,
    );
  });

  it('scrolls the preview when a reveal focuses a shown field, as from the breadcrumb', async () => {
    const shown = answeredOf(
      '/pages/one',
      { 'pages/one': { body: [['title']], head: [] } },
      true,
    );
    const onScrollTo = vi.fn(
      async (_document: string, _path: PreviewPath): Promise<ScrollOutcome> =>
        'yes',
    );
    const { session } = await formOf('pages/one', { shown, onScrollTo });
    session.expand.reveal(['title'], 'form');
    await settled();
    expect(onScrollTo).toHaveBeenCalledExactlyOnceWith(
      'pages/one',
      ['title'],
      undefined,
    );
  });

  it('does not scroll the page when a reveal that a click on the page asked for focuses a shown field', async () => {
    const shown = answeredOf(
      '/pages/one',
      { 'pages/one': { body: [['title']], head: [] } },
      true,
    );
    const onScrollTo = vi.fn(
      async (_document: string, _path: PreviewPath): Promise<ScrollOutcome> =>
        'yes',
    );
    const { root, session } = await formOf('pages/one', { shown, onScrollTo });
    session.expand.reveal(['title'], 'page');
    await settled();
    expect(onScrollTo).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(
      fieldRow(root, 'Title').querySelector('input'),
    );
    // The next focus is the user's own, and the page follows it.
    const description = fieldRow(root, 'Description').querySelector('input');
    description?.focus();
    await settled();
    expect(onScrollTo).not.toHaveBeenCalled();
    fieldRow(root, 'Title').querySelector('input')?.focus();
    await settled();
    expect(onScrollTo).toHaveBeenCalledExactlyOnceWith(
      'pages/one',
      ['title'],
      undefined,
    );
  });

  it('does not scroll the page when a reveal that came with a navigation focuses a shown field', async () => {
    const shown = answeredOf(
      '/pages/one',
      { 'pages/one': { body: [['title']], head: [] } },
      true,
    );
    const onScrollTo = vi.fn(
      async (_document: string, _path: PreviewPath): Promise<ScrollOutcome> =>
        'yes',
    );
    const { session } = await formOf('pages/one', { shown, onScrollTo });
    session.expand.reveal(['title'], 'navigation');
    await settled();
    expect(onScrollTo).not.toHaveBeenCalled();
  });

  it('asks for the outline of the field with the focus, also from a click on the page, and clears it on leaving', async () => {
    const onHighlight = vi.fn();
    const { root, session } = await formOf('pages/one', { onHighlight });
    onHighlight.mockClear();
    session.expand.reveal(['title'], 'page');
    await settled();
    // Without a probe answer no field has a position in the body, so each field's tag goes with its outline.
    expect(onHighlight).toHaveBeenLastCalledWith(
      'pages/one',
      ['title'],
      'Title: Title',
    );
    fieldRow(root, 'Description').querySelector('input')?.focus();
    expect(onHighlight.mock.calls.slice(-2)).toStrictEqual([
      ['pages/one'],
      ['pages/one', ['description'], 'Description: Description'],
    ]);
    (document.activeElement as HTMLElement).blur();
    expect(onHighlight).toHaveBeenLastCalledWith('pages/one');
    // The heading is no field.
    root.querySelector<HTMLElement>('[data-document-heading]')?.focus();
    expect(onHighlight).toHaveBeenLastCalledWith('pages/one', undefined);
  });

  it.each([
    ['words', 'input, textarea'],
    ['people', 'select'],
  ])(
    'takes the outline away as an arrow of a row of one value moves it, until a field takes the focus: %s',
    async (list, control) => {
      const onHighlight = vi.fn();
      const services: FieldServices = {
        ...SERVICES,
        listCollection: async () => ({
          ok: true,
          status: 200,
          body: {
            documents: ['ana', 'marco'].map((id) => ({
              key: `people/${id}`,
              revision: `r-${id}`,
              format: 'json' as const,
              editable: true,
              buildTime: false,
              title: id,
            })),
          },
        }),
      };
      const { root, draw } = await formOf('notes/one', {
        onHighlight,
        services,
      });
      const rows = () => [
        ...root.querySelectorAll<HTMLElement>(
          `[data-path='["${list}"]'] > .list-rows > .list-row`,
        ),
      ];
      const lastPath = () => onHighlight.mock.lastCall?.[1];
      rows()[0]?.querySelector<HTMLElement>(control)?.focus();
      expect(lastPath()).toStrictEqual([list, 0]);
      const down = rows()[0]?.querySelector<HTMLButtonElement>('.row-down');
      down?.focus();
      expect(lastPath()).toBeUndefined();
      onHighlight.mockClear();
      await act(() => down?.click());
      await act(() => draw());
      // The focus is on an arrow of the row at its new place.
      expect(document.activeElement?.closest('.list-row')).toBe(rows()[1]);
      expect(
        onHighlight.mock.calls.filter(([, path]) => path !== undefined),
      ).toStrictEqual([]);
      rows()[1]?.querySelector<HTMLElement>(control)?.focus();
      expect(lastPath()).toStrictEqual([list, 1]);
    },
  );

  it.each([
    ['with', [['description']]],
    ['with no', []],
  ])(
    'gives the outline of a field %s place of its own a tag, which follows its value as it is typed',
    async (_name, body) => {
      const shown = answeredOf(
        '/pages/one',
        { 'pages/one': { body, head: [] } },
        true,
      );
      const onHighlight = vi.fn();
      const { root } = await formOf('pages/one', { shown, onHighlight });
      const description = fieldRow(root, 'Description').querySelector('input');
      if (description === null) throw new Error('no description input');
      onHighlight.mockClear();
      description.focus();
      expect(onHighlight).toHaveBeenLastCalledWith(
        'pages/one',
        ['description'],
        'Description: Description',
      );
      description.value = 'Changed';
      description.dispatchEvent(new Event('input', { bubbles: true }));
      await settled();
      expect(onHighlight).toHaveBeenLastCalledWith(
        'pages/one',
        ['description'],
        'Description: Changed',
      );
    },
  );

  it('gives the outline of an image and of a body a tag too', async () => {
    const onHighlight = vi.fn();
    const body = await formOf('pages/md', { onHighlight });
    onHighlight.mockClear();
    body.root.querySelector<HTMLTextAreaElement>('#body-field')?.focus();
    expect(onHighlight).toHaveBeenLastCalledWith(
      'pages/md',
      ['body'],
      'Body: A body',
    );
    const image = await formOf('pages/one', { onHighlight });
    onHighlight.mockClear();
    fieldRow(image.root, 'Image')
      .querySelector<HTMLElement>('input, button')
      ?.focus();
    expect(onHighlight).toHaveBeenLastCalledWith(
      'pages/one',
      ['image'],
      'Image',
    );
  });

  it('gives the outline the tag of the value that Undo puts back', async () => {
    const onHighlight = vi.fn();
    const { root } = await formOf('pages/one', { onHighlight });
    const row = fieldRow(root, 'Description');
    const description = row.querySelector('input');
    if (description === null) throw new Error('no description input');
    description.focus();
    description.value = 'Changed';
    description.dispatchEvent(new Event('input', { bubbles: true }));
    await settled();
    const undo = [...row.querySelectorAll('button')].find((button) =>
      (button.getAttribute('aria-label') ?? button.textContent)?.includes(
        'Undo',
      ),
    );
    if (undo === undefined) throw new Error('no undo button');
    undo.click();
    await settled();
    expect(onHighlight).toHaveBeenLastCalledWith(
      'pages/one',
      ['description'],
      'Description: Description',
    );
  });

  it('tags a switch with yes or no in lower case, and a field with an empty value with its label alone', async () => {
    const onHighlight = vi.fn();
    const { root } = await formOf('pages/one', { onHighlight });
    onHighlight.mockClear();
    fieldRow(root, 'Flag').querySelector('input')?.focus();
    expect(onHighlight).toHaveBeenLastCalledWith(
      'pages/one',
      ['flag'],
      'Flag: yes',
    );
    const second = await formOf('pages/two', { onHighlight });
    onHighlight.mockClear();
    fieldRow(second.root, 'Description').querySelector('input')?.focus();
    expect(onHighlight).toHaveBeenLastCalledWith(
      'pages/two',
      ['description'],
      'Description',
    );
  });

  it('leaves no mark when its document closes while a field has the focus, also after the page loads again', async () => {
    const post = vi.fn<(message: EditorMessage) => void>();
    const controller = createPreviewController({
      post,
      schedule: () => () => {},
    });
    const ready = {
      type: 'preview:ready',
      path: '/',
      protocol: PROTOCOL_VERSION,
    };
    const { root, session } = await formOf('pages/one', {
      onHighlight: controller.highlight,
    });
    controller.handle(ready);
    fieldRow(root, 'Description').querySelector('input')?.focus();
    expect(post).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: 'editing', path: ['description'] }),
    );
    await act(() => session.close());
    await settled();
    expect(post).toHaveBeenLastCalledWith({
      type: 'preview:highlight',
      kind: 'none',
    });
    post.mockClear();
    controller.handle(ready);
    expect(post.mock.calls.map(([message]) => message.type)).not.toContain(
      'preview:highlight',
    );
  });

  it('uses the body preview path for the Markdown body row', async () => {
    const shown = answeredOf(
      '/pages/md',
      { 'pages/md': { body: [['body']], head: [] } },
      true,
    );
    const onScrollTo = vi.fn(
      async (_document: string, _path: PreviewPath): Promise<ScrollOutcome> =>
        'yes',
    );
    const { root } = await formOf('pages/md', { shown, onScrollTo });
    const body = root.querySelector<HTMLTextAreaElement>('#body-field');
    if (body === null) throw new Error('no body field');
    const button = fieldRow(root, 'Body').querySelector('button');
    if (button === null) throw new Error('no Show in preview button');
    button.click();
    await settled();
    expect(onScrollTo).toHaveBeenCalledExactlyOnceWith(
      'pages/md',
      ['body'],
      undefined,
    );
  });

  it('puts Show in preview on the Markdown body and a frontmatter field named body at their draft paths', async () => {
    const onScrollTo = vi.fn(
      async (_document: string, _path: PreviewPath): Promise<ScrollOutcome> =>
        'yes',
    );
    const both = answeredOf(
      '/posts/a',
      {
        'posts/a': {
          body: [['body'], ['data', 'body']],
          head: [],
          allocated: [['body'], ['data', 'body']],
        },
      },
      true,
    );
    const { root } = await formOf('posts/a', { shown: both, onScrollTo });
    const front = fieldRow(root, 'Frontmatter body');
    const body = fieldRow(root, 'Body');
    expect(front.querySelector('.field-mark')).toBeNull();
    expect(body.querySelector('.field-mark')).toBeNull();
    const frontButton = front.querySelector('button');
    const bodyButton = body.querySelector('button');
    if (frontButton === null) throw new Error('no frontmatter button');
    if (bodyButton === null) throw new Error('no body button');
    frontButton.click();
    await settled();
    expect(onScrollTo).toHaveBeenLastCalledWith(
      'posts/a',
      ['data', 'body'],
      undefined,
    );
    bodyButton.click();
    await settled();
    expect(onScrollTo).toHaveBeenLastCalledWith('posts/a', ['body'], undefined);
  });

  it('marks a frontmatter field named body as not shown while the Markdown body is located', async () => {
    const onlyBody = answeredOf(
      '/posts/a',
      {
        'posts/a': {
          body: [['body']],
          head: [],
          allocated: [['body'], ['data', 'body']],
        },
      },
      true,
    );
    const { root } = await formOf('posts/a', { shown: onlyBody });
    const hiddenFront = fieldRow(root, 'Frontmatter body');
    expect(hiddenFront.querySelector('.field-mark')?.textContent).toBe(
      en.notShownOnPage,
    );
    expect(hiddenFront.querySelector('button')).toBeNull();
    expect(fieldRow(root, 'Body').querySelector('.field-mark')).toBeNull();
    expect(fieldRow(root, 'Body').querySelector('button')).not.toBeNull();
  });

  it('marks the Markdown body as not shown while a frontmatter field named body is located', async () => {
    const onlyFront = answeredOf(
      '/posts/a',
      {
        'posts/a': {
          body: [['data', 'body']],
          head: [],
          allocated: [['body'], ['data', 'body']],
        },
      },
      true,
    );
    const { root } = await formOf('posts/a', { shown: onlyFront });
    expect(
      fieldRow(root, 'Frontmatter body').querySelector('.field-mark'),
    ).toBeNull();
    const hiddenBody = fieldRow(root, 'Body');
    expect(hiddenBody.querySelector('.field-mark')?.textContent).toBe(
      en.notShownOnPage,
    );
    expect(hiddenBody.querySelector('button')).toBeNull();
  });
});

describe('the Go to this page button in the field rows', () => {
  it('is offered on a text field whose value names a page, and never on an image field', async () => {
    const onGo = vi.fn();
    const goToPage = vi.fn((text: string) =>
      text === '/blog' ? onGo : undefined,
    );
    const { root } = await formOf('pages/links', { goToPage });
    const goButton = (label: string) =>
      fieldRow(root, label).querySelector<HTMLButtonElement>(
        'button[data-preview-action=go]',
      );
    expect(goButton('Description')?.textContent).toBe(en.goToPage);
    expect(goButton('Title')).toBeNull();
    expect(goButton('Image')).toBeNull();
    await act(() => {
      goButton('Description')?.click();
    });
    expect(onGo).toHaveBeenCalledTimes(1);
  });

  it('is not offered without a goToPage', async () => {
    const { root } = await formOf('pages/links');
    expect(fieldRow(root, 'Description').querySelector('button')).toBeNull();
  });
});

const TREE_SHOWN = [
  ['variant'],
  ['hide'],
  ['seo', 'title'],
  ['sections', 0, 'title'],
  ['sections', 0, 'cta', 'label'],
];

/** The page has an element for each group too. */
const TREE_OWN = [
  ...TREE_SHOWN,
  ['seo'],
  ['sections', 0],
  ['sections', 0, 'cta'],
];

/** A form of the tree document, with its page calls recorded. */
async function treeForm(answer: ScrollOutcome = 'yes') {
  const onScrollTo = vi.fn(
    async (
      _document: string,
      _path: PreviewPath,
      _ask?: object,
    ): Promise<ScrollOutcome> => answer,
  );
  const onHighlight = vi.fn();
  const shown = answeredOf(
    '/tree/one',
    { 'tree/one': { body: TREE_SHOWN, head: [], own: TREE_OWN } },
    true,
  );
  const { root, session } = await formOf('tree/one', {
    shown,
    onScrollTo,
    onHighlight,
  });
  const control = <Element extends HTMLElement>(
    label: string,
    selector: string,
  ): Element => {
    const found = fieldRow(root, label).querySelector<Element>(selector);
    if (found === null) throw new Error(`no control in ${label}`);
    return found;
  };
  const press = async (target: HTMLElement): Promise<void> => {
    target.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    target.focus();
    await settled();
  };
  const type = async (
    target: HTMLInputElement | HTMLSelectElement,
    value: string,
    event = 'input',
  ): Promise<void> => {
    target.value = value;
    target.dispatchEvent(new Event(event, { bubbles: true }));
    await settled();
  };
  return { root, session, onScrollTo, onHighlight, control, press, type };
}

const AWAY = { ifAway: true };

describe('the preview comes back to the field being edited', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('asks again on a press in the field with the focus, and not on the press that focuses it', async () => {
    const { control, press, onScrollTo } = await treeForm();
    const input = control<HTMLInputElement>('Title', 'input');
    await press(input);
    expect(onScrollTo.mock.calls).toStrictEqual([
      ['tree/one', ['seo', 'title'], undefined],
    ]);
    await press(input);
    expect(onScrollTo.mock.calls.slice(1)).toStrictEqual([
      ['tree/one', ['seo', 'title'], AWAY],
    ]);
  });

  it('asks only for its own scroll on a press of Show in preview in the field with the focus', async () => {
    const { control, press, onScrollTo } = await treeForm();
    await press(control<HTMLInputElement>('Title', 'input'));
    onScrollTo.mockClear();
    const show = control<HTMLButtonElement>('Title', '[data-preview-action]');
    for (let pressed = 0; pressed < 2; pressed++) {
      show.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      show.focus();
      show.click();
      await settled();
    }
    expect(onScrollTo.mock.calls).toStrictEqual([
      ['tree/one', ['seo', 'title'], undefined],
      ['tree/one', ['seo', 'title'], undefined],
    ]);
  });

  it('asks once for a burst of changes, and again after a pause of 1.5 s', async () => {
    let now = 10_000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const { control, press, type, onScrollTo } = await treeForm();
    const input = control<HTMLInputElement>('Title', 'input');
    await press(input);
    onScrollTo.mockClear();
    await type(input, 'a');
    now += 1499;
    await type(input, 'ab');
    now += 1499;
    await type(input, 'abc');
    expect(onScrollTo.mock.calls).toStrictEqual([
      ['tree/one', ['seo', 'title'], AWAY],
    ]);
    now += 1500;
    await type(input, 'abcd');
    expect(onScrollTo).toHaveBeenCalledTimes(2);
  });

  it('asks for a select and for a switch, each as its own burst', async () => {
    const { control, press, type, onScrollTo } = await treeForm();
    const select = control<HTMLSelectElement>('Variant', 'select');
    await press(select);
    await type(select, select.options[1]?.value ?? '', 'change');
    const flag = control<HTMLInputElement>('Hide', 'input');
    await press(flag);
    flag.click();
    await settled();
    expect(
      onScrollTo.mock.calls.filter(([, , ask]) => ask !== undefined),
    ).toStrictEqual([
      ['tree/one', ['variant'], AWAY],
      ['tree/one', ['hide'], AWAY],
    ]);
  });

  it('asks nothing for a change of a field without the focus', async () => {
    const { control, type, onScrollTo } = await treeForm();
    await type(control<HTMLInputElement>('Title', 'input'), 'Changed');
    expect(onScrollTo).not.toHaveBeenCalled();
  });

  it('shows what the answer says in the row', async () => {
    const { control, press, type, onScrollTo, root } = await treeForm();
    const input = control<HTMLInputElement>('Title', 'input');
    await press(input);
    onScrollTo.mockResolvedValue('hidden');
    await type(input, 'Changed');
    expect(
      fieldRow(root, 'Title').querySelector('[role="status"]')?.textContent,
    ).toBe(en.hiddenOnPage);
    onScrollTo.mockResolvedValue('yes');
    await press(input);
    expect(fieldRow(root, 'Title').querySelector('[role="status"]')).toBeNull();
  });
});

describe('opening a list item or a group', () => {
  const summaryOf = (root: HTMLElement, path: string): HTMLElement => {
    const found = root.querySelector<HTMLElement>(
      `details[data-path='${path}'] > summary`,
    );
    if (found === null) throw new Error(`no group ${path}`);
    return found;
  };
  const toggleOf = (root: HTMLElement): HTMLElement => {
    const found = root.querySelector<HTMLElement>('.row-toggle');
    if (found === null) throw new Error('no row');
    return found;
  };
  /** The calls that carry a path: a focus with none only clears the outline. */
  const marked = (onHighlight: ReturnType<typeof vi.fn>) =>
    onHighlight.mock.calls.filter(([, path]) => path !== undefined);

  it('outlines a list item and scrolls to it, and does nothing as it closes', async () => {
    const { root, onScrollTo, onHighlight } = await treeForm();
    toggleOf(root).click();
    await settled();
    expect(onScrollTo.mock.calls).toStrictEqual([
      ['tree/one', ['sections', 0]],
    ]);
    expect(marked(onHighlight)).toStrictEqual([['tree/one', ['sections', 0]]]);
    toggleOf(root).click();
    await settled();
    expect(onScrollTo).toHaveBeenCalledOnce();
  });

  it('does the same for a group, also one inside a list item, as it opens and not as it closes', async () => {
    const { root, onScrollTo } = await treeForm();
    toggleOf(root).click();
    await settled();
    onScrollTo.mockClear();
    const summary = summaryOf(root, '["sections",0,"cta"]');
    summary.click();
    await settled();
    expect(onScrollTo).not.toHaveBeenCalled();
    summary.click();
    await settled();
    expect(onScrollTo.mock.calls).toStrictEqual([
      ['tree/one', ['sections', 0, 'cta']],
    ]);
  });

  it('does nothing for a group the page does not show', async () => {
    const { root, onScrollTo, onHighlight } = await treeForm();
    const summary = summaryOf(root, '["other"]');
    summary.click();
    summary.click();
    await settled();
    expect(onScrollTo).not.toHaveBeenCalled();
    expect(marked(onHighlight)).toStrictEqual([]);
  });

  it('asks a page whose check failed for nothing, on a press, a change or an opening', async () => {
    const onScrollTo = vi.fn(async (): Promise<ScrollOutcome> => 'yes');
    const { root } = await formOf('tree/one', {
      shown: answeredOf('/tree/one', {}, false),
      onScrollTo,
    });
    const input = fieldRow(root, 'Title').querySelector('input');
    if (input === null) throw new Error('no title input');
    input.focus();
    input.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    input.value = 'Changed';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    toggleOf(root).click();
    await settled();
    expect(onScrollTo).not.toHaveBeenCalled();
  });

  it('does nothing on a focus of a closed one, or for one that a reveal opens', async () => {
    const { root, session, onScrollTo, onHighlight } = await treeForm();
    toggleOf(root).focus();
    await settled();
    expect(onScrollTo).not.toHaveBeenCalled();
    session.expand.open(['sections', 0]);
    await settled();
    expect(toggleOf(root).getAttribute('aria-expanded')).toBe('true');
    expect(onScrollTo).not.toHaveBeenCalled();
    expect(marked(onHighlight)).toStrictEqual([]);
  });
});

describe('a reference field and the preview', () => {
  const services: FieldServices = {
    ...SERVICES,
    listCollection: async () => ({
      ok: true,
      status: 200,
      body: {
        documents: ['a', 'b'].map((id) => ({
          key: `products/${id}`,
          title: id.toUpperCase(),
        })),
      } as never,
    }),
  };

  async function shopForm(own: string[][]) {
    const onHighlight = vi.fn();
    const onScrollTo = vi.fn(
      async (
        _document: string,
        _path: PreviewPath,
        _ask?: object,
      ): Promise<ScrollOutcome> => 'yes',
    );
    const shown = answeredOf(
      '/shop',
      { 'shop/one': { body: [], head: [], own } },
      true,
    );
    const { root } = await formOf('shop/one', {
      shown,
      onHighlight,
      onScrollTo,
      services,
    });
    await settled();
    const row = fieldRow(root, 'Product');
    const select = row.querySelector('select') as HTMLSelectElement;
    return { root, row, select, onHighlight, onScrollTo };
  }

  it('sends the chosen document of a row in a list of references', async () => {
    const { root, onHighlight } = await shopForm([]);
    const select = root.querySelector<HTMLSelectElement>('.row-field select');
    select?.focus();
    await settled();
    expect(select?.closest('.row-field')?.getAttribute('data-chosen')).toBe(
      'products/b',
    );
    expect(onHighlight).toHaveBeenLastCalledWith(
      'shop/one',
      ['also', 0],
      expect.any(String),
      'products/b',
    );
  });

  it('marks the chosen document on a focus and on a change, and scrolls to the field where the page has a place for it', async () => {
    const { row, select, onHighlight, onScrollTo } = await shopForm([
      ['product'],
    ]);
    select.focus();
    await settled();
    expect(onHighlight).toHaveBeenLastCalledWith(
      'shop/one',
      ['product'],
      'Product: a',
      'products/a',
    );
    expect(onScrollTo.mock.calls).toStrictEqual([
      ['shop/one', ['product'], undefined],
    ]);
    onScrollTo.mockClear();
    row.querySelector<HTMLElement>('[data-preview-action="show"]')?.click();
    await settled();
    expect(onScrollTo.mock.calls).toStrictEqual([
      ['shop/one', ['product'], undefined],
    ]);
    onScrollTo.mockClear();
    select.focus();
    select.value = 'b';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await settled();
    expect(onHighlight).toHaveBeenLastCalledWith(
      'shop/one',
      ['product'],
      'Product: b',
      'products/b',
    );
    expect(onScrollTo.mock.calls).toStrictEqual([
      ['shop/one', ['product'], AWAY],
    ]);
  });

  it('does not ask a page that has no place for the field', async () => {
    const { row, select, onScrollTo } = await shopForm([]);
    select.focus();
    await settled();
    expect(row.querySelector('[data-preview-action="show"]')).toBeNull();
    expect(onScrollTo).not.toHaveBeenCalled();
  });
});

describe('a field that shows only at another screen size', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** A form whose page shows Title only at `at`, and hides it at the other sizes. */
  async function sizedForm(
    at: PreviewSize | undefined,
    start: PreviewSize = 'desktop',
  ) {
    const keep = vi.fn();
    const preview = createPreviewControl({ size: start, fit: true }, keep);
    const onScrollTo = vi.fn(
      async (): Promise<ScrollOutcome> =>
        preview.settings.value.size === at ? 'yes' : 'size',
    );
    const shownAt = (path: string) =>
      answeredOf(
        path,
        {
          'pages/one': { body: [['title'], ['meta']], head: [] },
          'pages/two': { body: [['title'], ['meta']], head: [] },
        },
        true,
      );
    const form = await formOf('pages/one', {
      shown: shownAt('/pages/one'),
      onScrollTo,
      preview,
    });
    vi.useFakeTimers();
    const row = () => fieldRow(form.root, 'Title');
    const input = row().querySelector('input');
    if (input === null) throw new Error('no title input');
    // In short steps: the form is drawn between them, as it is in the browser.
    const pass = async (ms = 0) => {
      for (let left = ms; left >= 0; left -= 50)
        await act(async () => {
          await vi.advanceTimersByTimeAsync(Math.min(left, 50));
        });
    };
    const link = () =>
      row().querySelector<HTMLButtonElement>('[data-preview-action="size"]');
    const press = async (target: HTMLElement | null) => {
      target?.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      target?.focus();
      target?.click();
      await pass();
    };
    return {
      ...form,
      shownAt,
      preview,
      input,
      pass,
      link,
      press,
      show: () => row().querySelector<HTMLElement>('.preview-icon'),
      note: () => row().querySelector('[role="status"]')?.textContent,
      size: () => preview.settings.value.size,
      keep,
      onScrollTo,
    };
  }

  it('says so on a focus and offers another size, and changes no size by itself', async () => {
    const form = await sizedForm('mobile');
    form.input.focus();
    await form.pass(5000);
    expect(form.note()).toBe(en.notAtThisSize);
    expect(form.link()?.textContent).toBe(en.tryAnotherSize);
    form.input.value = 'Changed';
    form.input.dispatchEvent(new Event('input', { bubbles: true }));
    await form.pass(5000);
    expect(form.size()).toBe('desktop');
  });

  it('takes the size that shows the field on a press of the link, keeps the focus in the field and says nothing more', async () => {
    const form = await sizedForm('tablet');
    form.input.focus();
    await form.pass();
    await form.press(form.link());
    expect(form.size()).toBe('mobile');
    expect(form.note()).toBe(en.notAtThisSize);
    await form.pass(400);
    expect(form.size()).toBe('tablet');
    await form.pass(150);
    expect(form.size()).toBe('tablet');
    expect(form.note()).toBeUndefined();
    expect(document.activeElement).toBe(form.input);
  });

  it('names the size once it is known, until the page changes', async () => {
    const form = await sizedForm('mobile');
    await form.press(form.show());
    await form.pass(150);
    expect(form.size()).toBe('mobile');
    await act(() => form.preview.change({ size: 'desktop', fit: true }));
    form.input.focus();
    await form.pass();
    expect(form.link()?.textContent).toBe('See it in Mobile');
    await act(() => form.draw(form.shownAt('/other')));
    expect(form.link()?.textContent).toBe(en.tryAnotherSize);
  });

  it('goes back to its size and says the field is hidden when no size shows it, and offers no link again', async () => {
    const form = await sizedForm(undefined);
    form.input.focus();
    await form.pass();
    await form.press(form.link());
    await form.pass(5000);
    expect(form.size()).toBe('desktop');
    expect(form.note()).toBe(en.hiddenOnPage);
    expect(form.link()).toBeNull();
    expect(document.activeElement).toBe(form.input);
    fieldRow(form.root, 'Meta').querySelector('input')?.focus();
    form.input.focus();
    await form.pass();
    expect(form.note()).toBe(en.hiddenOnPage);
    expect(form.link()).toBeNull();
  });

  it.each<[string, (form: Awaited<ReturnType<typeof sizedForm>>) => unknown]>([
    [
      'a focus on another field',
      ({ root }) => fieldRow(root, 'Meta').querySelector('input')?.focus(),
    ],
    [
      'a press in the form',
      ({ root }) => {
        root
          .querySelector('[data-document-heading]')
          ?.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      },
    ],
    ['a new answer of the page', ({ draw, shownAt }) => draw(shownAt('/x'))],
    ['the end of the document', ({ session }) => session.close()],
  ])(
    'ends the search at %s, and goes back to the size it had, with none saved',
    async (_name, end) => {
      const form = await sizedForm(undefined);
      await form.press(form.show());
      expect(form.size()).toBe('mobile');
      await act(async () => {
        await end(form);
      });
      await form.pass(5000);
      expect(form.size()).toBe('desktop');
      expect(form.keep).not.toHaveBeenCalled();
    },
  );

  type Sized = Awaited<ReturnType<typeof sizedForm>>;

  /** Presses Show in preview with the focus in Title, and keeps the page's answer back until `answer` is called. */
  async function pressedAndWaiting(
    form: Sized,
    before: (input: HTMLInputElement) => void = () => undefined,
  ) {
    let answer: (found: ScrollOutcome) => void = () => undefined;
    form.input.focus();
    await form.pass();
    form.onScrollTo.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    before(form.input);
    // A click that moves no focus, so that what follows is the only thing the person does.
    form.show()?.click();
    await form.pass();
    return async () => {
      answer('size');
      await form.pass(5000);
    };
  }

  it.each<[string, (form: Sized) => unknown]>([
    [
      'the focus goes to another field',
      ({ root }) => fieldRow(root, 'Meta').querySelector('input')?.focus(),
    ],
    ['the focus leaves the form', ({ input }) => input.blur()],
    [
      'a value is typed',
      ({ input }) => {
        input.value = 'Changed';
        input.dispatchEvent(new Event('input', { bubbles: true }));
      },
    ],
    [
      'a press outside the form',
      () =>
        document.body.dispatchEvent(
          new Event('pointerdown', { bubbles: true }),
        ),
    ],
    [
      'the preview shows another page',
      ({ draw, shownAt }) => draw(shownAt('/x')),
    ],
    ['another document opens', ({ session }) => session.open('pages/two')],
  ])('starts no search for a late answer after %s', async (_name, goOn) => {
    const form = await sizedForm('mobile');
    const answer = await pressedAndWaiting(form);
    await act(async () => {
      await goOn(form);
    });
    await answer();
    expect(form.size()).toBe('desktop');
    expect(form.keep).not.toHaveBeenCalled();
  });

  it('starts no search for a late answer after a focus that comes from outside the form', async () => {
    const form = await sizedForm('mobile');
    // With no focus in the form at the press, only the focus that comes says that the person went on.
    const answer = await pressedAndWaiting(form, (input) => input.blur());
    await act(async () => {
      fieldRow(form.root, 'Meta').querySelector('input')?.focus();
    });
    await answer();
    expect(form.size()).toBe('desktop');
    expect(form.keep).not.toHaveBeenCalled();
  });

  it('starts the search for a late answer after the same page answered again', async () => {
    const form = await sizedForm('mobile');
    const answer = await pressedAndWaiting(form);
    await act(() => form.draw(form.shownAt('/pages/one')));
    await answer();
    expect(form.size()).toBe('mobile');
  });

  it('shows the width it had after Show and a focus on another field', async () => {
    const form = await sizedForm(undefined, 'tablet');
    await form.press(form.show());
    expect(form.size()).toBe('mobile');
    await act(async () => {
      fieldRow(form.root, 'Meta').querySelector('input')?.focus();
    });
    await form.pass(5000);
    expect(form.size()).toBe('tablet');
  });

  it('ends the search at an edit, and goes back to the size it had', async () => {
    const form = await sizedForm(undefined);
    form.input.focus();
    await form.pass();
    // Asked by a click that moves no focus, as in a browser that gives a pressed button none.
    form.show()?.click();
    await form.pass();
    expect(form.size()).toBe('mobile');
    form.input.value = 'Changed';
    form.input.dispatchEvent(new Event('input', { bubbles: true }));
    await form.pass(5000);
    expect(form.size()).toBe('desktop');
    expect(form.keep).not.toHaveBeenCalled();
    // What the page said at that size still holds.
    expect(form.note()).toBe(en.notAtThisSize);
  });

  it('knows nothing of the sizes for another document on the same page', async () => {
    const form = await sizedForm(undefined);
    form.input.focus();
    await form.pass();
    await form.press(form.link());
    await form.pass(5000);
    expect(form.link()).toBeNull();
    await act(() => form.session.open('pages/two'));
    await form.pass();
    fieldRow(form.root, 'Title').querySelector('input')?.focus();
    await form.pass();
    expect(form.note()).toBe(en.notAtThisSize);
    expect(form.link()?.textContent).toBe(en.tryAnotherSize);
  });

  it('drops the answer of a size the preview left', async () => {
    const form = await sizedForm('mobile');
    form.input.focus();
    await form.pass();
    expect(form.note()).toBe(en.notAtThisSize);
    await act(() => form.preview.change({ size: 'mobile', fit: true }));
    expect(form.note()).toBeUndefined();
  });

  it('says that the field is hidden, with no link, when the size cannot be changed', async () => {
    const { root } = await formOf('pages/one', {
      shown: answeredOf(
        '/pages/one',
        { 'pages/one': { body: [['title']], head: [] } },
        true,
      ),
      onScrollTo: async () => 'size',
    });
    const row = fieldRow(root, 'Title');
    row.querySelector<HTMLElement>('.preview-icon')?.click();
    await settled();
    expect(row.querySelector('[role="status"]')?.textContent).toBe(
      en.hiddenOnPage,
    );
    expect(row.querySelector('[data-preview-action="size"]')).toBeNull();
  });
});

describe('a document whose answers have not come yet', () => {
  it('asks the page to scroll to the field with the focus, and says nothing of a no', async () => {
    const onScrollTo = vi.fn(async (): Promise<ScrollOutcome> => 'no');
    const { root } = await formOf('pages/one', {
      shown: shownFieldsOf(
        '/pages/one',
        { 'pages/one': { body: [['title']], head: [] } },
        true,
      ),
      onScrollTo,
    });
    fieldRow(root, 'Title').querySelector('input')?.focus();
    await settled();
    expect(onScrollTo).toHaveBeenCalledExactlyOnceWith(
      'pages/one',
      ['title'],
      undefined,
    );
    expect(fieldRow(root, 'Title').querySelector('[role="status"]')).toBeNull();
  });
});
