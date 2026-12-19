// @vitest-environment happy-dom
// The breadcrumb line: the path it builds from the focused field, and what each step does.
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
  nameOf?: (key: string) => string | undefined,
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
        <Breadcrumbs
          session={session}
          page={path}
          strings={en}
          nameOf={nameOf}
        />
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

  it('is a labelled nav with an ordered list: the page as plain text, then the document, plain text when it is the last step', async () => {
    const { root } = await mounted();
    const nav = root.querySelector('nav');
    expect(nav?.getAttribute('aria-label')).toBe('Breadcrumb');
    expect(nav?.querySelector('ol')).not.toBeNull();
    expect(stepsOf(root)).toStrictEqual(['Page /homes/saas', 'post/landing']);
    const items = [...root.querySelectorAll('nav li')];
    expect(items[0]?.querySelector('button')).toBeNull();
    expect(items[1]?.querySelector('button')).toBeNull();
    expect(items[1]?.textContent).toBe('post/landing');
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

  it('scrolls to the top of the form from the document step, a button once a field step follows', async () => {
    const { root } = await mounted();
    focusOn(root, '#field-title');
    await settled();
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
    const { root, session } = await mounted('/p', 'docs/md');
    focusOn(root, '#field-title');
    await settled();
    // The `data` level of the file is not a step; the last step is plain text.
    expect(stepsOf(root).slice(2)).toStrictEqual(['title']);
    expect(root.querySelectorAll('nav button')).toHaveLength(1);

    // A field of the front matter that is itself named `data` is a step like any other.
    focusOn(root, '#field-data-title');
    await settled();
    expect(stepsOf(root).slice(2)).toStrictEqual(['data', 'title']);
    const reveal = vi.spyOn(session.expand, 'reveal');
    await act(async () => {
      [...root.querySelectorAll<HTMLButtonElement>('nav button')]
        .find((button) => button.textContent === 'data')
        ?.click();
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    expect(reveal).toHaveBeenCalledWith(['data', 'data']);
    expect(document.activeElement?.id).toBe('field-data-title');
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
    const heroStep = [
      ...root.querySelectorAll<HTMLButtonElement>('nav button'),
    ].find((button) => button.textContent === 'hero');
    if (heroStep === undefined) throw new Error('no hero step');
    await act(async () => {
      heroStep.click();
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    expect(document.activeElement?.id).toBe('field-box-hero');
    expect(document.activeElement).toBe(
      root.querySelector('textarea#field-box-hero'),
    );
  });
});

describe('Breadcrumbs with names', () => {
  it('shows the readable name of the document, and its key while the name is not known', async () => {
    const named = await mounted('/p', 'post/landing', (key) =>
      key === 'post/landing' ? 'The landing page' : undefined,
    );
    expect(stepsOf(named.root)).toStrictEqual(['Page /p', 'The landing page']);
    const unknown = await mounted('/p', 'post/landing', () => undefined);
    expect(stepsOf(unknown.root)).toStrictEqual(['Page /p', 'post/landing']);
  });

  it('keeps the readable name as the document step when a field step follows, and the step still scrolls to the form', async () => {
    const { root } = await mounted('/p', 'post/landing', () => 'The landing');
    focusOn(root, '#field-title');
    await settled();
    expect(stepsOf(root)).toStrictEqual(['Page /p', 'The landing', 'title']);
    const form = root.querySelector<HTMLElement>('section.form');
    const scroll = vi.fn();
    if (form !== null) form.scrollIntoView = scroll;
    root.querySelector<HTMLButtonElement>('nav button')?.click();
    expect(scroll).toHaveBeenCalledWith({ block: 'start' });
  });
});

describe('Breadcrumbs that do not fit', () => {
  const widthOf = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    'scrollWidth',
  );
  const clientOf = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    'clientWidth',
  );
  /** The width the trail would need, and the width there is. The trail is the one list that is kept on one line. */
  let needs = 500;
  let has = 100;

  beforeEach(() => {
    needs = 500;
    has = 100;
    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList.contains('is-one-line') ? needs : 0;
      },
    });
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList.contains('is-one-line') ? has : 0;
      },
    });
  });

  afterEach(() => {
    for (const [name, descriptor] of [
      ['scrollWidth', widthOf],
      ['clientWidth', clientOf],
    ] as const) {
      if (descriptor === undefined)
        Reflect.deleteProperty(HTMLElement.prototype, name);
      else Object.defineProperty(HTMLElement.prototype, name, descriptor);
    }
    vi.unstubAllGlobals();
  });

  const MORE = 'Show the steps in between';

  async function deep() {
    const mount = await mounted();
    focusOn(mount.root, '#field-blocks-1-heading');
    await settled();
    return mount;
  }

  it('folds the steps between the first and the last into one button', async () => {
    const { root } = await deep();
    expect(stepsOf(root)).toStrictEqual([
      'Page /homes/saas',
      'post/landing',
      '…',
      'heading',
    ]);
    const more = root.querySelector<HTMLButtonElement>(
      `button[aria-label="${MORE}"]`,
    );
    expect(more?.type).toBe('button');
    expect(more?.textContent).toBe('…');
  });

  it('keeps the page and the document as they are, and the last step plain text that is current', async () => {
    const { root } = await deep();
    const items = [...root.querySelectorAll('nav li')];
    expect(items[0]?.querySelector('button')).toBeNull();
    expect(items[1]?.querySelector('button')?.textContent).toBe('post/landing');
    expect(items[3]?.querySelector('button')).toBeNull();
    expect(items[3]?.getAttribute('aria-current')).toBe('location');
    expect(items[2]?.getAttribute('aria-current')).toBeNull();
  });

  it('shows the steps in place when the button is pressed, and moves the focus to the first of them', async () => {
    const { root } = await deep();
    const more = root.querySelector<HTMLButtonElement>(
      `button[aria-label="${MORE}"]`,
    );
    more?.focus();
    expect(document.activeElement).toBe(more);
    more?.click();
    await settled();
    expect(stepsOf(root)).toStrictEqual([
      'Page /homes/saas',
      'post/landing',
      'blocks',
      'Item 2',
      'heading',
    ]);
    expect(root.querySelector(`button[aria-label="${MORE}"]`)).toBeNull();
    expect(document.activeElement?.textContent).toBe('blocks');
    expect(
      root.querySelector('nav ol')?.classList.contains('is-one-line'),
    ).toBe(false);
  });

  it('does not take the focus when the steps show again because the line was measured, only when the button was pressed', async () => {
    const { root } = await deep();
    needs = 50;
    focusOn(root, '#field-tags-0');
    await settled();
    expect(root.querySelector(`button[aria-label="${MORE}"]`)).toBeNull();
    expect(document.activeElement?.id).toBe('field-tags-0');
  });

  it('does not fold a trail that fits, and keeps it on one line', async () => {
    const { root } = await mounted();
    needs = 50;
    focusOn(root, '#field-blocks-1-heading');
    await settled();
    expect(
      root.querySelector('nav ol')?.classList.contains('is-one-line'),
    ).toBe(true);
    expect(stepsOf(root)).toStrictEqual([
      'Page /homes/saas',
      'post/landing',
      'blocks',
      'Item 2',
      'heading',
    ]);
  });

  it('does not fold a trail of two steps, however narrow the line, and lets it wrap', async () => {
    const { root } = await mounted();
    focusOn(root, '#field-title');
    await settled();
    expect(stepsOf(root)).toStrictEqual([
      'Page /homes/saas',
      'post/landing',
      'title',
    ]);
    expect(root.querySelector(`button[aria-label="${MORE}"]`)).toBeNull();
    expect(
      root.querySelector('nav ol')?.classList.contains('is-one-line'),
    ).toBe(false);
  });

  it('keeps one line only while there are steps to fold', async () => {
    const { root } = await mounted();
    expect(
      root.querySelector('nav ol')?.classList.contains('is-one-line'),
    ).toBe(false);
  });

  it('folds again for the next trail, which is measured on its own', async () => {
    const { root } = await deep();
    root
      .querySelector<HTMLButtonElement>(`button[aria-label="${MORE}"]`)
      ?.click();
    await settled();
    focusOn(root, '#field-metadata-openGraph-image');
    await settled();
    expect(stepsOf(root)).toStrictEqual([
      'Page /homes/saas',
      'post/landing',
      '…',
      'image',
    ]);
  });

  it('measures the trail again when the width of the line changes, and leaves shown steps shown', async () => {
    let observe: ResizeObserverCallback = () => undefined;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: ResizeObserverCallback) {
          observe = callback;
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    const { root } = await deep();
    const resize = async (width: number) => {
      await act(async () => {
        observe(
          [{ contentRect: { width } } as ResizeObserverEntry],
          {} as ResizeObserver,
        );
      });
    };
    expect(stepsOf(root)).toContain('…');
    needs = 50;
    await resize(600);
    expect(stepsOf(root)).not.toContain('…');
    needs = 500;
    await resize(300);
    expect(stepsOf(root)).toContain('…');
    root
      .querySelector<HTMLButtonElement>(`button[aria-label="${MORE}"]`)
      ?.click();
    await settled();
    await resize(250);
    expect(stepsOf(root)).toStrictEqual([
      'Page /homes/saas',
      'post/landing',
      'blocks',
      'Item 2',
      'heading',
    ]);
  });

  it('watches the line while the breadcrumbs show, and stops when they go away', async () => {
    const observed = vi.fn();
    const disconnect = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe(target: Element) {
          observed(target.className);
        }
        unobserve() {}
        disconnect() {
          disconnect();
        }
      },
    );
    const { root } = await mounted();
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 150));
    });
    expect(observed).toHaveBeenCalledWith('breadcrumbs');
    const before = disconnect.mock.calls.length;
    await act(async () => {
      render(null, root);
    });
    expect(disconnect.mock.calls.length).toBe(before + 1);
  });
});
