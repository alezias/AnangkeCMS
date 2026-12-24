// @vitest-environment happy-dom
// The breadcrumb line: the path it builds from the focused field, and what each step does.
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FetchLike } from '../api/api.ts';
import { createDocumentSession } from '../model/document-session.ts';
import { createDraftStore } from '../model/draft-store.ts';
import { en } from '../strings/en.ts';
import { cardOf } from './arrival-pulse.ts';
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
  document.documentElement.scrollTop = 0;
  for (const root of roots.splice(0)) {
    render(null, root);
    root.remove();
  }
});

/** Puts the card of a field far below the window, so that showing it has to scroll the page by a known amount. */
function placeBelow(field: HTMLElement | null): void {
  const card = field === null ? null : cardOf(field);
  if (card !== null)
    card.getBoundingClientRect = () =>
      ({ top: 5000, bottom: 5040, height: 40 }) as DOMRect;
}

const settled = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

async function mounted(
  page = '/homes/saas',
  key = 'post/landing',
  nameOf?: (key: string) => string | undefined,
  onPageList: () => void = vi.fn(),
) {
  const session = createDocumentSession({
    fetchImpl,
    store: createDraftStore(),
    changed: vi.fn(),
  });
  const root = document.createElement('div');
  document.body.append(root);
  roots.push(root);
  const show = (pageName: string) =>
    render(
      <>
        <Breadcrumbs
          session={session}
          pageName={pageName}
          onPageList={onPageList}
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
  show(page);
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

/** The buttons after the first item, the page name: the document step and the field steps that are buttons. */
const stepButtonsOf = (root: HTMLElement) => [
  ...root.querySelectorAll<HTMLButtonElement>(
    'nav li:not(:first-child) button',
  ),
];

describe('Breadcrumbs', () => {
  it('shows nothing before a document is open', async () => {
    const session = createDocumentSession({
      fetchImpl,
      store: createDraftStore(),
      changed: vi.fn(),
    });
    const root = document.createElement('div');
    render(
      <Breadcrumbs
        session={session}
        pageName="/p"
        onPageList={vi.fn()}
        strings={en}
      />,
      root,
    );
    expect(root.querySelector('nav')).toBeNull();
  });

  it('is a labelled nav with an ordered list: the page name as a button, then the document, plain text when it is the last step', async () => {
    const { root } = await mounted();
    const nav = root.querySelector('nav');
    expect(nav?.getAttribute('aria-label')).toBe('Breadcrumb');
    expect(nav?.querySelector('ol')).not.toBeNull();
    expect(stepsOf(root)).toStrictEqual(['/homes/saas', 'post/landing']);
    const items = [...root.querySelectorAll('nav li')];
    expect(items[0]?.querySelector('button')?.textContent).toBe('/homes/saas');
    expect(items[1]?.querySelector('button')).toBeNull();
    expect(items[1]?.textContent).toBe('post/landing');
    expect(items[1]?.getAttribute('aria-current')).toBe('location');
    expect(items[0]?.getAttribute('aria-current')).toBeNull();
  });

  it('shows the page list when the page name is pressed, and the document stays open', async () => {
    const onPageList = vi.fn();
    const { root, session } = await mounted(
      '/homes/saas',
      'post/landing',
      undefined,
      onPageList,
    );
    root.querySelector<HTMLButtonElement>('nav button')?.click();
    expect(onPageList).toHaveBeenCalledExactlyOnceWith();
    expect(session.current.peek()?.key).toBe('post/landing');
  });

  it('follows a page change', async () => {
    const { root, show } = await mounted();
    show('/other');
    await settled();
    expect(stepsOf(root)).toStrictEqual(['/other', 'post/landing']);
  });

  it('adds the nested field path of the focused control, the last step marked current', async () => {
    const { root } = await mounted();
    focusOn(root, '#field-metadata-openGraph-image');
    await settled();
    expect(stepsOf(root)).toStrictEqual([
      '/homes/saas',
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
    expect(stepsOf(root)).toStrictEqual(['/homes/saas', 'post/second']);
  });

  it('scrolls to the top of the form from the document step, a button once a field step follows', async () => {
    const { root } = await mounted();
    focusOn(root, '#field-title');
    await settled();
    const form = root.querySelector<HTMLElement>('section.form');
    const scroll = vi.fn();
    if (form !== null) form.scrollIntoView = scroll;
    stepButtonsOf(root)[0]?.click();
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
    expect(reveal).toHaveBeenCalledWith(['metadata', 'openGraph'], 'form');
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
    placeBelow(second);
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
    expect(document.documentElement.scrollTop).toBeGreaterThan(0);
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
    expect(reveal.mock.calls).toStrictEqual([
      [['blocks', 1], 'form'],
      [['blocks'], 'form'],
    ]);
  });

  it('reveals the exact Markdown field for a top-level title and a group data.title', async () => {
    const { root, session } = await mounted('/p', 'docs/md');
    focusOn(root, '#field-title');
    await settled();
    // The `data` level of the file is not a step; the last step is plain text.
    expect(stepsOf(root).slice(2)).toStrictEqual(['title']);
    expect(stepButtonsOf(root)).toHaveLength(1);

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
    expect(reveal).toHaveBeenCalledWith(['data', 'data'], 'form');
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

describe('Breadcrumbs when a control that is not a field is pressed', () => {
  /** A button inside the form that is in no field, as Close, Save and Show in preview are. */
  function focusOnLooseButton(root: HTMLElement): void {
    const form = root.querySelector('section.form');
    if (form === null) throw new Error('no form');
    const button = document.createElement('button');
    button.type = 'button';
    button.id = 'loose';
    form.append(button);
    focusOn(root, '#loose');
  }

  /** What decides the height of the line: its steps, whether it stays on one line, and which step is current. */
  const shapeOf = (root: HTMLElement) => ({
    steps: stepsOf(root),
    oneLine: root.querySelector('nav ol')?.classList.contains('is-one-line'),
    current: [...root.querySelectorAll('nav li')].map((item) =>
      item.getAttribute('aria-current'),
    ),
  });

  it('keeps the field step of the last field, so the line does not change under the pointer', async () => {
    const { root } = await mounted();
    focusOn(root, '#field-title');
    await settled();
    const before = shapeOf(root);
    expect(before.steps).toStrictEqual([
      '/homes/saas',
      'post/landing',
      'title',
    ]);
    focusOnLooseButton(root);
    await settled();
    expect(shapeOf(root)).toStrictEqual(before);
  });

  it('keeps a long trail, with its fold, as it was when such a control is pressed', async () => {
    const { root } = await mounted();
    focusOn(root, '#field-blocks-1-heading');
    await settled();
    const before = shapeOf(root);
    focusOnLooseButton(root);
    await settled();
    expect(shapeOf(root)).toStrictEqual(before);
    expect(before.oneLine).toBe(true);
  });

  it('keeps the line on one line, whatever the focus has been on, so a long name cannot make it two lines', async () => {
    const { root } = await mounted(
      '/p',
      'post/landing',
      () =>
        'A name of a document that is very long indeed, longer than the line',
    );
    const lines = [shapeOf(root).oneLine];
    focusOn(root, '#field-title');
    await settled();
    lines.push(shapeOf(root).oneLine);
    focusOnLooseButton(root);
    await settled();
    lines.push(shapeOf(root).oneLine);
    expect(lines).toStrictEqual([true, true, true]);
  });

  it('still clears the path when the focus moves to a text control that is in no field', async () => {
    const { root } = await mounted();
    focusOn(root, '#field-title');
    await settled();
    const form = root.querySelector('section.form');
    const area = document.createElement('textarea');
    area.id = 'body-like';
    form?.append(area);
    focusOn(root, '#body-like');
    await settled();
    expect(stepsOf(root)).toStrictEqual(['/homes/saas', 'post/landing']);
  });
});

describe('Breadcrumbs with names', () => {
  it('shows the readable name of the document, and its key while the name is not known', async () => {
    const named = await mounted('/p', 'post/landing', (key) =>
      key === 'post/landing' ? 'The landing page' : undefined,
    );
    expect(stepsOf(named.root)).toStrictEqual(['/p', 'The landing page']);
    const unknown = await mounted('/p', 'post/landing', () => undefined);
    expect(stepsOf(unknown.root)).toStrictEqual(['/p', 'post/landing']);
  });

  it('keeps the readable name as the document step when a field step follows, and the step still scrolls to the form', async () => {
    const { root } = await mounted('/p', 'post/landing', () => 'The landing');
    focusOn(root, '#field-title');
    await settled();
    expect(stepsOf(root)).toStrictEqual(['/p', 'The landing', 'title']);
    const form = root.querySelector<HTMLElement>('section.form');
    const scroll = vi.fn();
    if (form !== null) form.scrollIntoView = scroll;
    stepButtonsOf(root)[0]?.click();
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
  /** How many times the trail was measured: the width it needs is read once per measure. */
  let reads = 0;

  beforeEach(() => {
    needs = 500;
    has = 100;
    reads = 0;
    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', {
      configurable: true,
      get(this: HTMLElement) {
        if (this.tagName === 'OL') reads += 1;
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
      '/homes/saas',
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
    expect(items[0]?.querySelector('button')?.textContent).toBe('/homes/saas');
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
      '/homes/saas',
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
      '/homes/saas',
      'post/landing',
      'blocks',
      'Item 2',
      'heading',
    ]);
  });

  it('does not fold a trail of two steps, however narrow the line, and keeps it on one line', async () => {
    const { root } = await mounted();
    focusOn(root, '#field-title');
    await settled();
    expect(stepsOf(root)).toStrictEqual([
      '/homes/saas',
      'post/landing',
      'title',
    ]);
    expect(root.querySelector(`button[aria-label="${MORE}"]`)).toBeNull();
    expect(
      root.querySelector('nav ol')?.classList.contains('is-one-line'),
    ).toBe(true);
  });

  it('keeps even a trail of one step on one line, so its height does not change when the focus moves to a field', async () => {
    const { root } = await mounted();
    const line = () =>
      root.querySelector('nav ol')?.classList.contains('is-one-line');
    expect(line()).toBe(true);
    focusOn(root, '#field-title');
    await settled();
    expect(line()).toBe(true);
  });

  it('names the last step in full in its title, which a long name clips', async () => {
    const { root } = await mounted(
      '/p',
      'post/landing',
      () => 'A very long name of a document',
    );
    const items = [...root.querySelectorAll('nav li')];
    expect(items.map((item) => item.getAttribute('title'))).toStrictEqual([
      null,
      'A very long name of a document',
    ]);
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
      '/homes/saas',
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
      '/homes/saas',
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
  /** A marker for a field path no schema gives, inside the form, to focus: the trail then names this path. */
  function pathMarker(root: HTMLElement, path: string, id: string): void {
    const form = root.querySelector('section.form');
    if (form === null) throw new Error('no form');
    const marker = document.createElement('span');
    marker.id = id;
    marker.tabIndex = -1;
    marker.setAttribute('data-field-path', path);
    form.append(marker);
  }

  it('folds a trail of exactly three steps, and no fewer', async () => {
    const { root } = await mounted();
    focusOn(root, '#field-tags-0');
    await settled();
    expect(stepsOf(root)).toStrictEqual([
      '/homes/saas',
      'post/landing',
      '…',
      'Item 1',
    ]);
  });

  it('folds all the steps between the first and the last into the one button, however many there are', async () => {
    const { root } = await mounted();
    pathMarker(root, '["a","b","c","d"]', 'deep');
    focusOn(root, '#deep');
    await settled();
    expect(stepsOf(root)).toStrictEqual([
      '/homes/saas',
      'post/landing',
      '…',
      'd',
    ]);
    expect(root.querySelectorAll(`button[aria-label="${MORE}"]`)).toHaveLength(
      1,
    );
  });

  it('measures a trail once, and again only when the trail or its width changes', async () => {
    const { root } = await deep();
    expect(reads).toBe(1);
    await settled();
    expect(reads).toBe(1);
    root
      .querySelector<HTMLButtonElement>(`button[aria-label="${MORE}"]`)
      ?.click();
    await settled();
    // The trail is shown in full: it is not measured, and not folded again.
    expect(reads).toBe(1);
    expect(stepsOf(root)).not.toContain('…');
  });

  it('does not measure a trail of two steps, or of one, however narrow the line is', async () => {
    const { root } = await mounted();
    expect(reads).toBe(0);
    focusOn(root, '#field-title');
    await settled();
    expect(stepsOf(root)).toHaveLength(3);
    expect(reads).toBe(0);
  });

  it('folds again when the document gets another name, because the trail is another: it is measured on its own', async () => {
    const session = createDocumentSession({
      fetchImpl,
      store: createDraftStore(),
      changed: vi.fn(),
    });
    const root = document.createElement('div');
    document.body.append(root);
    roots.push(root);
    const show = (name: string) =>
      render(
        <>
          <Breadcrumbs
            session={session}
            pageName="/p"
            onPageList={vi.fn()}
            strings={en}
            nameOf={() => name}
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
    show('First name');
    await session.open('post/landing');
    await settled();
    focusOn(root, '#field-blocks-1-heading');
    await settled();
    root
      .querySelector<HTMLButtonElement>(`button[aria-label="${MORE}"]`)
      ?.click();
    await settled();
    expect(stepsOf(root)).not.toContain('…');
    show('Second name');
    await settled();
    expect(stepsOf(root)).toStrictEqual(['/p', 'Second name', '…', 'heading']);
  });

  describe('the classes that let a folded trail shrink its document step', () => {
    const classesOf = (root: HTMLElement) =>
      root.querySelector('nav ol')?.getAttribute('class');
    const stepClasses = (root: HTMLElement) =>
      [...root.querySelectorAll('nav li')].map((item) =>
        item.getAttribute('class'),
      );

    it('marks the line folded only while it is folded', async () => {
      const { root } = await mounted();
      expect(classesOf(root)).toBe('is-one-line');
      focusOn(root, '#field-blocks-1-heading');
      await settled();
      expect(classesOf(root)).toBe('is-one-line is-folded');
      root
        .querySelector<HTMLButtonElement>(`button[aria-label="${MORE}"]`)
        ?.click();
      await settled();
      expect(classesOf(root)).toBeNull();
    });

    it('does not mark a trail that fits as folded', async () => {
      const { root } = await mounted();
      needs = 50;
      focusOn(root, '#field-blocks-1-heading');
      await settled();
      expect(classesOf(root)).toBe('is-one-line');
    });

    it('marks each step that is a button, and not the page, the fold button or the current step', async () => {
      const { root } = await deep();
      // The page, the document, the fold button and the current step.
      expect(stepClasses(root)).toStrictEqual([null, 'crumb-step', null, null]);
    });

    it('gives each step that is a button its full text as a title, and not the fold button', async () => {
      const { root } = await mounted(
        '/p',
        'post/landing',
        () => 'A document with a name that is long',
      );
      focusOn(root, '#field-blocks-1-heading');
      await settled();
      const titles = [...root.querySelectorAll('nav li button')].map((button) =>
        button.getAttribute('title'),
      );
      expect(titles).toStrictEqual([
        '/p',
        'A document with a name that is long',
        null,
      ]);
    });
  });

  it('shows a different trail with the same names in full again only when it is pressed, because it is another trail', async () => {
    const { root } = await mounted();
    pathMarker(root, '["blocks",0,"x"]', 'by-number');
    pathMarker(root, '["blocks","Item 1","x"]', 'by-name');
    focusOn(root, '#by-number');
    await settled();
    const line = () =>
      root.querySelector('nav ol')?.classList.contains('is-one-line');
    root
      .querySelector<HTMLButtonElement>(`button[aria-label="${MORE}"]`)
      ?.click();
    await settled();
    expect(line()).toBe(false);
    focusOn(root, '#by-name');
    await settled();
    // The names are the same, the paths are not: this is a new trail, folded again and on one line.
    expect(stepsOf(root)).toStrictEqual([
      '/homes/saas',
      'post/landing',
      '…',
      'x',
    ]);
    expect(line()).toBe(true);
  });

  describe('the observer of the width', () => {
    function observerStub() {
      const calls = {
        constructed: 0,
        observed: [] as Element[],
        disconnected: 0,
      };
      let report: ResizeObserverCallback = () => undefined;
      vi.stubGlobal(
        'ResizeObserver',
        class {
          constructor(callback: ResizeObserverCallback) {
            calls.constructed += 1;
            report = callback;
          }
          observe(target: Element) {
            calls.observed.push(target);
          }
          unobserve() {}
          disconnect() {
            calls.disconnected += 1;
          }
        },
      );
      return {
        calls,
        report: (entries: { contentRect: { width: number } }[]) =>
          act(async () => {
            report(entries as ResizeObserverEntry[], {} as ResizeObserver);
          }),
      };
    }

    it('watches the line once, however often the trail is drawn again', async () => {
      const stub = observerStub();
      const { root } = await mounted();
      focusOn(root, '#field-title');
      await settled();
      focusOn(root, '#field-tags-0');
      await settled();
      await new Promise<void>((resolve) => setTimeout(resolve, 150));
      expect(stub.calls.constructed).toBe(1);
      expect(stub.calls.observed.map((line) => line.className)).toStrictEqual([
        'breadcrumbs',
      ]);
    });

    it('does not measure again for a report with no entry, or for the width the line already had', async () => {
      const stub = observerStub();
      const { root } = await deep();
      expect(reads).toBe(1);
      await stub.report([]);
      expect(reads).toBe(1);
      await stub.report([{ contentRect: { width: 0 } }]);
      expect(reads).toBe(1);
      expect(stepsOf(root)).toContain('…');
    });

    it('measures again for a width it did not have', async () => {
      const stub = observerStub();
      await deep();
      await stub.report([{ contentRect: { width: 321 } }]);
      expect(reads).toBe(2);
    });

    it('works with no ResizeObserver in the browser: the trail is drawn, and folded by what was measured at the start', async () => {
      vi.stubGlobal('ResizeObserver', undefined);
      const { root } = await deep();
      expect(stepsOf(root)).toContain('…');
    });
  });
});

describe('Breadcrumbs and the focus of the page', () => {
  /** A form somewhere in the page, with a control in it, that a test can focus without the Breadcrumbs' own form. */
  function looseForm(parent: HTMLElement = document.body): HTMLElement {
    const form = document.createElement('section');
    form.className = 'form';
    form.innerHTML =
      '<div data-field-path=\'["title"]\'><input id="loose-in-form"></div>';
    parent.append(form);
    return form;
  }

  const sessionOf = () =>
    createDocumentSession({
      fetchImpl,
      store: createDraftStore(),
      changed: vi.fn(),
    });

  function focusIn(target: EventTarget): void {
    target.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
  }

  it('listens to the focus of the page while it is shown, and not after it is gone', async () => {
    const session = sessionOf();
    const peek = vi.spyOn(session.current, 'peek');
    const root = document.createElement('div');
    document.body.append(root);
    await act(async () => {
      render(
        <Breadcrumbs
          session={session}
          pageName="/p"
          onPageList={vi.fn()}
          strings={en}
        />,
        root,
      );
    });
    await session.open('post/landing');
    await settled();
    const form = looseForm();
    peek.mockClear();
    focusIn(form.querySelector('input') as Element);
    expect(peek).toHaveBeenCalledTimes(1);
    await act(async () => {
      render(null, root);
    });
    focusIn(form.querySelector('input') as Element);
    expect(peek).toHaveBeenCalledTimes(1);
    form.remove();
    root.remove();
  });

  it('listens with the session it has now: another session takes the place of the first', async () => {
    const first = sessionOf();
    const second = sessionOf();
    const peekFirst = vi.spyOn(first.current, 'peek');
    const peekSecond = vi.spyOn(second.current, 'peek');
    const root = document.createElement('div');
    document.body.append(root);
    await act(async () => {
      render(
        <Breadcrumbs
          session={first}
          pageName="/p"
          onPageList={vi.fn()}
          strings={en}
        />,
        root,
      );
    });
    await act(async () => {
      render(
        <Breadcrumbs
          session={second}
          pageName="/p"
          onPageList={vi.fn()}
          strings={en}
        />,
        root,
      );
    });
    const form = looseForm();
    peekFirst.mockClear();
    peekSecond.mockClear();
    focusIn(form.querySelector('input') as Element);
    expect(peekFirst).not.toHaveBeenCalled();
    expect(peekSecond).toHaveBeenCalledTimes(1);
    form.remove();
    await act(async () => {
      render(null, root);
    });
    root.remove();
  });

  it('leaves the path as it is for a focus outside the form, even on a text control', async () => {
    const { root } = await mounted();
    focusOn(root, '#field-title');
    await settled();
    const outside = document.createElement('input');
    document.body.append(outside);
    focusIn(outside);
    await settled();
    outside.remove();
    expect(stepsOf(root).slice(2)).toStrictEqual(['title']);
  });

  it('ignores a focus event whose target is not an element', async () => {
    const { root } = await mounted();
    focusOn(root, '#field-title');
    await settled();
    const errors: string[] = [];
    const onError = (event: ErrorEvent) => errors.push(event.message);
    window.addEventListener('error', onError);
    try {
      document.dispatchEvent(new FocusEvent('focusin'));
      window.dispatchEvent(new FocusEvent('focusin'));
    } finally {
      window.removeEventListener('error', onError);
    }
    await settled();
    expect(errors).toStrictEqual([]);
    expect(stepsOf(root).slice(2)).toStrictEqual(['title']);
  });

  describe('the document step', () => {
    async function withFieldStep() {
      const mount = await mounted();
      focusOn(mount.root, '#field-title');
      await settled();
      const button = stepButtonsOf(mount.root)[0];
      if (button === undefined) throw new Error('no document step');
      return { ...mount, button };
    }

    /** What an error in the press would be reported as: the press itself does not throw into the test. */
    function errorsDuring(press: () => void): string[] {
      const errors: string[] = [];
      const onError = (event: ErrorEvent) => errors.push(event.message);
      window.addEventListener('error', onError);
      try {
        press();
      } catch (error) {
        errors.push(String(error));
      } finally {
        window.removeEventListener('error', onError);
      }
      return errors;
    }

    it('scrolls the form to its top, with the start of the form at the top of the view', async () => {
      const { root, button } = await withFieldStep();
      const scroll = vi.fn();
      const form = root.querySelector<HTMLElement>('section.form');
      if (form !== null) form.scrollIntoView = scroll;
      button.click();
      expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: 'start' });
    });

    it('does nothing, and fails nowhere, where the form cannot scroll', async () => {
      const { root, button } = await withFieldStep();
      Object.defineProperty(
        root.querySelector('section.form'),
        'scrollIntoView',
        {
          value: undefined,
          configurable: true,
        },
      );
      expect(errorsDuring(() => button.click())).toStrictEqual([]);
    });

    it('does nothing, and fails nowhere, when the form is gone', async () => {
      const { root, button } = await withFieldStep();
      root.querySelector('section.form')?.remove();
      expect(errorsDuring(() => button.click())).toStrictEqual([]);
    });

    it('reveals the field step it is told, from the step of that field', async () => {
      const { root, session } = await mounted();
      focusOn(root, '#field-metadata-openGraph-image');
      await settled();
      const reveal = vi.spyOn(session.expand, 'reveal');
      const step = [
        ...root.querySelectorAll<HTMLButtonElement>('nav button'),
      ].find((button) => button.textContent === 'metadata');
      step?.click();
      expect(reveal).toHaveBeenCalledExactlyOnceWith(['metadata'], 'form');
    });
  });
});

describe('Breadcrumbs of the switch that shows a document on the site', () => {
  const properties = {
    draft: { type: 'boolean' },
    seo: { type: 'object', properties: { draft: { type: 'boolean' } } },
  };

  async function crumbsOf(
    selector: string,
    format: 'md' | 'json',
    data: Record<string, unknown>,
  ) {
    const session = createDocumentSession({
      fetchImpl: async (url) =>
        Response.json(
          url === '/api/schema'
            ? {
                collections: [
                  { name: 'post', schema: { type: 'object', properties } },
                ],
              }
            : {
                key: 'post/a',
                format,
                editable: true,
                buildTime: false,
                revision: 'r',
                value: format === 'md' ? { data, body: '' } : data,
              },
        ),
      store: createDraftStore(),
      changed: vi.fn(),
    });
    const root = document.createElement('div');
    document.body.append(root);
    roots.push(root);
    render(
      <>
        <Breadcrumbs
          session={session}
          pageName="Home"
          onPageList={vi.fn()}
          strings={en}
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
    await session.open('post/a');
    await settled();
    await act(() => focusOn(root, selector));
    return stepsOf(root);
  }

  it.each(['md', 'json'] as const)(
    'names the field of a %s document by the label of the switch',
    async (format) => {
      const steps = await crumbsOf('button[role="switch"]', format, {
        draft: false,
      });
      expect(steps.at(-1)).toBe('Show on the site');
      expect(steps).not.toContain('draft');
    },
  );

  it('keeps the key of a field named like it inside a group', async () => {
    const steps = await crumbsOf('#field-seo-draft', 'json', {
      seo: { draft: false },
    });
    expect(steps.slice(-2)).toEqual(['seo', 'draft']);
  });

  it('keeps the key when the value is no boolean and the field stays in the form', async () => {
    const steps = await crumbsOf('#field-draft', 'json', { draft: 'yes' });
    expect(steps.at(-1)).toBe('draft');
  });
});
