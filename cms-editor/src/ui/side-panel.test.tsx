// @vitest-environment happy-dom
import { collectionName } from 'cms-contract';
import { render } from 'preact';
import { describe, expect, it, vi } from 'vitest';
import { type ShownFields, shownFieldsOf } from '../model/field-map.ts';
import { en } from '../strings/en.ts';
import { SidePanel, type SidePanelProps } from './side-panel.tsx';

/** Lets the effects run: Preact runs an effect after a frame, so two frames pass first. */
async function flush(): Promise<void> {
  for (let frame = 0; frame < 2; frame += 1) {
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );
  }
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

/** The keys of the items of a list. */
function keysIn(
  list: Element | null | undefined,
): (string | null | undefined)[] {
  return [...(list?.querySelectorAll('li') ?? [])].map((item) =>
    item.getAttribute('data-key'),
  );
}

/** The keys listed under the group whose heading has the given id. */
function listedUnder(root: HTMLElement, heading: string) {
  return keysIn(root.querySelector(`section[aria-labelledby="${heading}"]`));
}

describe('SidePanel with the content tree', () => {
  const content = {
    readSchema: vi.fn(async () => ({
      ok: false as const,
      failure: { kind: 'network' as const, status: 0, text: 'offline' },
    })),
    listCollection: vi.fn(async () => ({
      ok: false as const,
      failure: { kind: 'network' as const, status: 0, text: 'offline' },
    })),
    errored: [],
    onOpen: vi.fn(),
  };

  it('shows the page list in the first tab and the content tree in the second', () => {
    const root = document.createElement('div');
    render(
      <SidePanel
        documents={['blog/a']}
        dirtyDocuments={['blog/a']}
        strings={en}
        onOpen={vi.fn()}
        content={content}
      />,
      root,
    );
    const tabs = [...root.querySelectorAll('[role="tab"]')];
    expect(tabs.map((tab) => tab.textContent)).toStrictEqual([
      'By page',
      'All site content',
    ]);
    expect(tabs.map((tab) => tab.getAttribute('aria-selected'))).toStrictEqual([
      'true',
      'false',
    ]);
    const panels = [...root.querySelectorAll('[role="tabpanel"]')];
    expect(panels.map((panel) => panel.hasAttribute('hidden'))).toStrictEqual([
      false,
      true,
    ]);
    expect(panels[0]?.querySelector('ul')).not.toBeNull();
    expect(panels[1]?.querySelector('.content-tree')).not.toBeNull();
    expect(root.querySelector('aside')?.getAttribute('aria-label')).toBe(
      'Documents on this page',
    );
  });

  it('shows the second tab when it is chosen, and reads the schema then and not before', async () => {
    const root = document.createElement('div');
    const schema = vi.fn(content.readSchema);
    const draw = (tab: 'page' | 'all') =>
      render(
        <SidePanel
          documents={['blog/a']}
          strings={en}
          onOpen={vi.fn()}
          content={{ ...content, readSchema: schema }}
          tab={tab}
        />,
        root,
      );
    draw('page');
    expect(schema).not.toHaveBeenCalled();
    draw('all');
    await flush();
    expect(schema).toHaveBeenCalledTimes(1);
    expect(
      [...root.querySelectorAll('[role="tab"]')].map((tab) => [
        tab.getAttribute('aria-selected'),
        tab.getAttribute('tabindex'),
      ]),
    ).toStrictEqual([
      ['false', '-1'],
      ['true', '0'],
    ]);
    expect(
      [...root.querySelectorAll('[role="tabpanel"]')].map((panel) =>
        panel.hasAttribute('hidden'),
      ),
    ).toStrictEqual([true, false]);
  });

  it.each([
    ['ArrowRight', 'page', 'all'],
    ['ArrowRight', 'all', 'page'],
    ['ArrowLeft', 'all', 'page'],
    ['ArrowLeft', 'page', 'all'],
    ['End', 'page', 'all'],
    ['Home', 'all', 'page'],
  ] as const)(
    'moves from the %s tab key on %s to %s, and focuses it',
    (key, from, to) => {
      const root = document.createElement('div');
      document.body.append(root);
      const onTab = vi.fn();
      render(
        <SidePanel
          documents={[]}
          strings={en}
          onOpen={vi.fn()}
          content={content}
          tab={from}
          onTab={onTab}
        />,
        root,
      );
      const event = new KeyboardEvent('keydown', {
        key,
        bubbles: true,
        cancelable: true,
      });
      root.querySelector(`#list-tab-${from}`)?.dispatchEvent(event);
      expect(onTab).toHaveBeenCalledExactlyOnceWith(to);
      expect(event.defaultPrevented).toBe(true);
      expect(document.activeElement?.id).toBe(`list-tab-${to}`);
      root.remove();
    },
  );

  it('leaves the other keys of a tab alone, and chooses a tab by a click', () => {
    const root = document.createElement('div');
    const onTab = vi.fn();
    render(
      <SidePanel
        documents={[]}
        strings={en}
        onOpen={vi.fn()}
        content={content}
        onTab={onTab}
      />,
      root,
    );
    const event = new KeyboardEvent('keydown', {
      key: 'ArrowDown',
      bubbles: true,
      cancelable: true,
    });
    root.querySelector('#list-tab-page')?.dispatchEvent(event);
    expect(onTab).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    root.querySelector<HTMLElement>('#list-tab-all')?.click();
    expect(onTab).toHaveBeenCalledExactlyOnceWith('all');
  });

  it('hides the whole list view while a document is open, and keeps it drawn', () => {
    const root = document.createElement('div');
    render(
      <SidePanel
        documents={['blog/a']}
        strings={en}
        onOpen={vi.fn()}
        content={content}
        hidden
      />,
      root,
    );
    expect(root.querySelector('aside')?.hasAttribute('hidden')).toBe(true);
    expect(root.querySelectorAll('li')).toHaveLength(1);
  });

  it('draws the page picker inside the first tab, above its list', () => {
    const root = document.createElement('div');
    render(
      <SidePanel
        documents={['blog/a']}
        picker={<p class="picker">Home</p>}
        strings={en}
        onOpen={vi.fn()}
        content={content}
      />,
      root,
    );
    const first = root.querySelector('#list-panel-page')?.firstElementChild;
    expect(first?.className).toBe('picker');
    expect(root.querySelectorAll('.picker')).toHaveLength(1);
  });

  it('shows no content tree when the panel is given none', () => {
    const root = document.createElement('div');
    render(<SidePanel documents={[]} strings={en} onOpen={vi.fn()} />, root);
    expect(root.querySelector('.content-tree')).toBeNull();
  });
});

describe('SidePanel', () => {
  it('lists a dirty document once, in its page group, with no discard of its own', () => {
    const root = document.createElement('div');
    render(
      <SidePanel
        documents={['blog/a']}
        dirtyDocuments={['blog/a', 'blog/elsewhere']}
        strings={en}
        onOpen={vi.fn()}
      />,
      root,
    );
    expect(root.querySelector('[role="tablist"]')).toBeNull();
    expect(
      [...root.querySelectorAll('button')].map((button) => button.textContent),
    ).toStrictEqual(['blog/a']);
    expect(root.querySelector('button .draft-dot')).not.toBeNull();
  });

  it('puts the own document first under This page, the data documents under Shared, with a note', () => {
    const root = document.createElement('div');
    render(
      <SidePanel
        documents={['blog/a', 'blog/b', 'data:src/config/menu.json']}
        own="blog/b"
        strings={en}
        onOpen={vi.fn()}
      />,
      root,
    );
    expect(listedUnder(root, 'list-group-this-page')).toStrictEqual([
      'blog/b',
      'blog/a',
    ]);
    expect(listedUnder(root, 'list-group-shared')).toStrictEqual([
      'data:src/config/menu.json',
    ]);
    expect(root.querySelector('section.list-group-shared')).not.toBeNull();
    expect(
      root.querySelector('#list-group-shared')?.getAttribute('data-tip'),
    ).toBe('Also used on other pages.');
    expect(
      root
        .querySelector('#list-group-shared')
        ?.getAttribute('aria-describedby'),
    ).toBe('list-group-shared-note');
    expect(root.querySelector('#list-group-shared-note')?.textContent).toBe(
      'Also used on other pages.',
    );
    expect(
      root.querySelector('#list-group-shared-note')?.hasAttribute('hidden'),
    ).toBe(true);
  });

  it('shows no group that has no document: no This page without a page document', () => {
    const root = document.createElement('div');
    render(
      <SidePanel
        documents={['data:src/x.json']}
        strings={en}
        onOpen={vi.fn()}
      />,
      root,
    );
    expect(root.querySelector('#list-group-this-page')).toBeNull();
    expect(root.querySelector('#list-group-shared')).not.toBeNull();
  });

  it('says the page reads no documents when the render read none', () => {
    const root = document.createElement('div');
    render(<SidePanel documents={[]} strings={en} onOpen={vi.fn()} />, root);
    expect(root.querySelector('aside')?.getAttribute('aria-label')).toBe(
      'Documents on this page',
    );
    expect(root.querySelector('ul')).toBeNull();
    expect(root.querySelector('p')?.textContent).toBe(
      'This page reads no documents.',
    );
  });

  it('says nothing about the documents while the page has not rendered', () => {
    const root = document.createElement('div');
    render(
      <SidePanel
        documents={[]}
        rendered={false}
        strings={en}
        onOpen={vi.fn()}
      />,
      root,
    );
    expect(root.querySelector('aside > p')).toBeNull();
    expect(root.textContent).not.toContain(en.noDocuments);
  });

  it('says the page reads no documents once it has rendered and reads none', () => {
    const root = document.createElement('div');
    render(
      <SidePanel documents={[]} rendered strings={en} onOpen={vi.fn()} />,
      root,
    );
    expect(root.querySelector('aside > p')?.textContent).toBe(en.noDocuments);
  });

  it('lists each document key of the page, in the order it was read', () => {
    const root = document.createElement('div');
    render(
      <SidePanel
        documents={['authors/ana', 'blog/blog-1']}
        strings={en}
        onOpen={vi.fn()}
      />,
      root,
    );
    const items = [...root.querySelectorAll('li')];
    expect(items.map((item) => item.textContent)).toStrictEqual([
      'authors/ana',
      'blog/blog-1',
    ]);
    expect(items.map((item) => item.dataset.key)).toStrictEqual([
      'authors/ana',
      'blog/blog-1',
    ]);
    expect(root.querySelector('p')).toBeNull();
  });

  it('calls onOpen with the key of the document whose button is pressed', () => {
    const root = document.createElement('div');
    const onOpen = vi.fn();
    render(
      <SidePanel
        documents={['authors/ana', 'blog/blog-1']}
        strings={en}
        onOpen={onOpen}
      />,
      root,
    );
    const buttons = root.querySelectorAll('li button');
    expect(buttons).toHaveLength(2);
    (buttons[1] as HTMLButtonElement).click();
    expect(onOpen).toHaveBeenCalledExactlyOnceWith('blog/blog-1');
  });

  it('has no note above the list, whatever the page reads', () => {
    const root = document.createElement('div');
    render(
      <SidePanel documents={['post/a']} strings={en} onOpen={vi.fn()} />,
      root,
    );
    expect(root.querySelector('p.note')).toBeNull();
  });
});

describe('SidePanel: the documents the page does not show', () => {
  /** A complete probe of the page's documents: a shown one with a body locator, a head-only one, and a read one with
   *  tokens and no locator. */
  function probed(complete = true) {
    return shownFieldsOf(
      '/homes/saas',
      {
        'post/a': { body: [['title']], head: [], allocated: [['title']] },
        'post/b': {
          body: [],
          head: [['description']],
          allocated: [['description']],
        },
        'post/c': { body: [], head: [], allocated: [['title']] },
        'post/d': { body: [], head: [], allocated: [['title']] },
        'post/e': { body: [], head: [], allocated: [['title']] },
      },
      complete,
    );
  }

  const READS = ['post/a', 'post/b', 'post/c', 'post/d', 'post/e'];

  it('lists the shown documents, puts the head-only one in a closed group, and leaves out the rest', () => {
    const root = document.createElement('div');
    render(
      <SidePanel
        documents={READS}
        evidence={probed()}
        strings={en}
        onOpen={vi.fn()}
      />,
      root,
    );
    expect(listedUnder(root, 'list-group-this-page')).toStrictEqual(['post/a']);
    expect(root.querySelector('section.list-group-shared')).toBeNull();
    const groups = [...root.querySelectorAll('aside > details')];
    expect(
      groups.map((group) => group.querySelector('summary')?.textContent),
    ).toStrictEqual(["In the page's information: 1"]);
    expect(groups.map((group) => group.hasAttribute('open'))).toStrictEqual([
      false,
    ]);
    expect(keysIn(groups[0]?.querySelector('ul'))).toStrictEqual(['post/b']);
    expect(root.querySelector('[data-key="post/c"]')).toBeNull();
    expect(root.querySelector('[data-key="post/d"]')).toBeNull();
    expect(root.querySelector('[data-key="post/e"]')).toBeNull();
  });

  it('lists every read document, with no group, when the probe is not complete', () => {
    const root = document.createElement('div');
    render(
      <SidePanel
        documents={READS}
        evidence={probed(false)}
        strings={en}
        onOpen={vi.fn()}
      />,
      root,
    );
    expect(listedUnder(root, 'list-group-this-page')).toStrictEqual(READS);
    expect(root.querySelectorAll('details')).toHaveLength(0);
  });

  it('lists every read document, with no group, when there is no probe answer', () => {
    const root = document.createElement('div');
    render(<SidePanel documents={READS} strings={en} onOpen={vi.fn()} />, root);
    expect(listedUnder(root, 'list-group-this-page')).toStrictEqual(READS);
    expect(root.querySelectorAll('details')).toHaveLength(0);
  });

  it('never leaves out the open document or a document with a draft', () => {
    const root = document.createElement('div');
    render(
      <SidePanel
        documents={READS}
        dirtyDocuments={['post/d']}
        openDocument="post/e"
        evidence={probed()}
        strings={en}
        onOpen={vi.fn()}
      />,
      root,
    );
    expect(listedUnder(root, 'list-group-this-page')).toStrictEqual([
      'post/a',
      'post/d',
      'post/e',
    ]);
    const groups = [...root.querySelectorAll('aside > details')];
    expect(keysIn(groups[0]?.querySelector('ul'))).toStrictEqual(['post/b']);
  });

  it('shows the no-documents line only when no document is listed, and opens a document of a group', () => {
    const onOpen = vi.fn();
    const root = document.createElement('div');
    render(
      <SidePanel
        documents={READS}
        evidence={probed()}
        strings={en}
        onOpen={onOpen}
      />,
      root,
    );
    expect(root.querySelector('aside > p')).toBeNull();
    const button = root.querySelector<HTMLButtonElement>(
      'aside details li[data-key="post/b"] > button',
    );
    button?.click();
    expect(onOpen).toHaveBeenCalledExactlyOnceWith('post/b');
    const none = document.createElement('div');
    render(<SidePanel documents={[]} strings={en} onOpen={vi.fn()} />, none);
    expect(none.querySelector('aside > p')?.textContent).toBe(en.noDocuments);
  });

  it('lists the open document between collapsed ones in the read order, and the rest after it', () => {
    const root = document.createElement('div');
    render(
      <SidePanel
        documents={['post/a', 'post/b', 'post/c', 'post/d', 'data:src/x.json']}
        evidence={shownFieldsOf(
          '/homes/saas',
          {
            'post/a': { body: [], head: [], allocated: [['title']] },
            'post/b': { body: [['title']], head: [], allocated: [['title']] },
            'post/c': { body: [], head: [], allocated: [['title']] },
            'post/d': { body: [], head: [], allocated: [['title']] },
          },
          true,
        )}
        openDocument="post/c"
        strings={en}
        onOpen={vi.fn()}
      />,
      root,
    );
    expect(listedUnder(root, 'list-group-this-page')).toStrictEqual([
      'post/b',
      'post/c',
    ]);
    expect(listedUnder(root, 'list-group-shared')).toStrictEqual([
      'data:src/x.json',
    ]);
    expect(root.querySelector('aside > details')).toBeNull();
  });

  it('has no main list when every read document is left out, and shows the no-documents line', () => {
    const root = document.createElement('div');
    render(
      <SidePanel
        documents={['post/c', 'post/d']}
        evidence={shownFieldsOf(
          '/homes/saas',
          {
            'post/c': { body: [], head: [], allocated: [['title']] },
            'post/d': { body: [], head: [], allocated: [['title']] },
          },
          true,
        )}
        strings={en}
        onOpen={vi.fn()}
      />,
      root,
    );
    expect(root.querySelector('section.list-group')).toBeNull();
    expect(root.querySelector('aside > details')).toBeNull();
    expect(root.querySelector('aside > p')?.textContent).toBe(en.noDocuments);
  });
});

describe('SidePanel names', () => {
  function rows(nameOf?: (key: string) => string | undefined): string[] {
    const root = document.createElement('div');
    render(
      <SidePanel
        documents={['blog/a', 'blog/b', 'data:src/config/menu.json']}
        strings={en}
        onOpen={vi.fn()}
        nameOf={nameOf}
      />,
      root,
    );
    return [...root.querySelectorAll('li[data-key] > button')].map(
      (button) => button.textContent ?? '',
    );
  }

  it('shows each document by its name with its key under it, and by its key where the name is not known', () => {
    expect(
      rows((key) =>
        key === 'blog/a'
          ? 'First post'
          : key.startsWith('data:')
            ? 'Menu'
            : undefined,
      ),
    ).toStrictEqual(['First post blog/a', 'blog/b', 'Menu']);
  });

  it('shows the path of a shared document only when another shared one has its name', () => {
    const root = document.createElement('div');
    render(
      <SidePanel
        documents={[
          'data:src/config/menu.json',
          'data:src/footer/menu.json',
          'data:src/site.json',
        ]}
        dirtyDocuments={['data:src/site.json']}
        strings={en}
        onOpen={vi.fn()}
        nameOf={(key) => (key.endsWith('menu.json') ? 'Menu' : 'Site')}
      />,
      root,
    );
    expect(
      [...root.querySelectorAll('li button')].map((row) => row.textContent),
    ).toStrictEqual(['Menu config/menu.json', 'Menu footer/menu.json', 'Site']);
  });

  it('shows the keys when it is given no names', () => {
    expect(rows()).toStrictEqual([
      'blog/a',
      'blog/b',
      'data:src/config/menu.json',
    ]);
  });
});

describe('SidePanel: the Hidden tag', () => {
  function must<T>(value: T | null): T {
    if (value === null) throw new Error('not found');
    return value;
  }

  const NAMES: Record<string, string> = {
    'blog/a': 'Alpha',
    'blog/b': 'Bravo',
    'blog/c': 'Charlie',
  };

  function rowsOf(hiddenOf?: (key: string) => boolean): HTMLElement {
    const root = document.createElement('div');
    render(
      <SidePanel
        documents={['blog/a', 'blog/b', 'blog/c']}
        dirtyDocuments={['blog/a']}
        strings={en}
        onOpen={vi.fn()}
        nameOf={(key) => NAMES[key]}
        hiddenOf={hiddenOf}
      />,
      root,
    );
    return root;
  }

  it('shows the tag on the key line of each row the site hides, after the key, and on no other row', () => {
    const root = rowsOf((key) => key !== 'blog/b');
    const row = (key: string) =>
      must(root.querySelector<HTMLElement>(`li[data-key="${key}"]`));
    const tag = must(
      row('blog/a').querySelector('.doc-id [data-badge="hidden"]'),
    );
    expect(tag.textContent).toBe('Hidden');
    expect(
      row('blog/a').querySelector('.doc-name [data-badge="hidden"]'),
    ).toBeNull();
    expect(row('blog/b').querySelector('[data-badge="hidden"]')).toBeNull();
    expect(row('blog/c').querySelector('[data-badge="hidden"]')).not.toBeNull();
  });

  it('keeps the unsaved dot before the name, and reads a row as its name, its key, then the tag', () => {
    const root = rowsOf((key) => key === 'blog/a');
    const button = must(
      root.querySelector<HTMLElement>('li[data-key="blog/a"] > button'),
    );
    const name = must(button.querySelector('.doc-name'));
    expect(name.firstElementChild).toBe(
      must(button.querySelector('.draft-dot')),
    );
    expect(name.textContent).toBe('Alpha');
    expect(button.textContent).toBe('Alpha blog/a Hidden');
  });

  it('shows no tag when it is given no answer of the site', () => {
    const root = rowsOf();
    expect(root.querySelector('[data-badge="hidden"]')).toBeNull();
    expect(root.querySelectorAll('.draft-dot')).toHaveLength(1);
  });
});

describe('SidePanel while the address shows no page', () => {
  it('says so in place of the list, and offers the home page', () => {
    const onHomePage = vi.fn();
    const root = document.createElement('div');
    render(
      <SidePanel
        documents={[]}
        picker={<p class="picker">/blgo</p>}
        noPage
        onHomePage={onHomePage}
        strings={en}
        onOpen={vi.fn()}
      />,
      root,
    );
    expect(root.querySelector('aside')?.firstElementChild?.textContent).toBe(
      '/blgo',
    );
    expect(root.querySelector('.no-page p')?.textContent).toBe(en.noPageAt);
    expect(root.textContent).not.toContain(en.noDocuments);
    root.querySelector<HTMLButtonElement>('.no-page button')?.click();
    expect(onHomePage).toHaveBeenCalledOnce();
  });
});

describe('SidePanel places of the shared rows', () => {
  const NAMES: Readonly<Record<string, string>> = {
    'data:src/config/layout.json': 'Layout',
    'data:src/config/menu.json': 'Menu',
    'data:src/config/social.json': 'Social',
    'data:src/config/plain.json': 'Plain',
  };
  const nameOf = (key: string): string | undefined => NAMES[key];
  const sharedKeys = Object.keys(NAMES);

  /** The text of each row of the shared group, in order. */
  function sharedRows(root: HTMLElement): (string | null)[] {
    return [...root.querySelectorAll('.list-group-shared li button')].map(
      (row) => row.textContent,
    );
  }

  it('names the places after each shared row name, in the order header, navigation, main, sidebar, footer, each once', () => {
    const root = document.createElement('div');
    render(
      <SidePanel
        documents={sharedKeys}
        strings={en}
        onOpen={vi.fn()}
        nameOf={nameOf}
        evidence={shownFieldsOf(
          '/',
          {
            'data:src/config/layout.json': {
              body: [['a'], ['b'], ['c'], ['d'], ['e']],
              head: [],
              landmarks: {
                footer: [['e']],
                aside: [['d']],
                main: [['c']],
                nav: [['b']],
                header: [['a'], ['b']],
              },
            },
            'data:src/config/menu.json': {
              body: [['a']],
              head: [],
              landmarks: { footer: [['a']], header: [['a']] },
            },
            'data:src/config/social.json': {
              body: [['a']],
              head: [],
              landmarks: { footer: [['a']] },
            },
          },
          true,
        )}
      />,
      root,
    );
    expect(sharedRows(root)).toStrictEqual([
      'Layout · header, navigation, main, sidebar, footer',
      'Menu · header, footer',
      'Social · footer',
      'Plain',
    ]);
  });

  it('drops the places when the page changes or no probe has answered, and shows the places of the new page', () => {
    const root = document.createElement('div');
    const draw = (evidence: ShownFields | undefined) =>
      render(
        <SidePanel
          documents={sharedKeys}
          strings={en}
          onOpen={vi.fn()}
          nameOf={nameOf}
          evidence={evidence}
        />,
        root,
      );
    draw(
      shownFieldsOf(
        '/',
        {
          'data:src/config/menu.json': {
            body: [['a']],
            head: [],
            landmarks: { footer: [['a']], header: [['a']] },
          },
          'data:src/config/social.json': {
            body: [['a']],
            head: [],
            landmarks: { footer: [['a']] },
          },
        },
        true,
      ),
    );
    expect(sharedRows(root)).toStrictEqual([
      'Layout',
      'Menu · header, footer',
      'Social · footer',
      'Plain',
    ]);
    draw(undefined);
    expect(sharedRows(root)).toStrictEqual([
      'Layout',
      'Menu',
      'Social',
      'Plain',
    ]);
    draw(
      shownFieldsOf(
        '/contact',
        {
          'data:src/config/social.json': {
            body: [['x']],
            head: [],
            landmarks: { main: [['x']] },
          },
        },
        true,
      ),
    );
    expect(sharedRows(root)).toStrictEqual([
      'Layout',
      'Menu',
      'Social · main',
      'Plain',
    ]);
  });

  it('gives no place to a row of This page, even when the probe located its document', () => {
    const root = document.createElement('div');
    render(
      <SidePanel
        documents={['blog/a', 'data:src/config/menu.json']}
        own="blog/a"
        strings={en}
        onOpen={vi.fn()}
        nameOf={nameOf}
        evidence={shownFieldsOf(
          '/',
          {
            'blog/a': {
              body: [['a']],
              head: [],
              landmarks: { footer: [['a']] },
            },
          },
          true,
        )}
      />,
      root,
    );
    expect(
      [...root.querySelectorAll('#list-group-this-page ~ ul button')].map(
        (row) => row.textContent,
      ),
    ).toStrictEqual(['blog/a']);
    expect(root.querySelectorAll('.row-place')).toHaveLength(0);
  });

  it('keeps the changed mark first, then the name, then the place, whose separator is hidden from assistive technology', () => {
    const root = document.createElement('div');
    render(
      <SidePanel
        documents={['data:src/config/menu.json']}
        dirtyDocuments={['data:src/config/menu.json']}
        strings={en}
        onOpen={vi.fn()}
        nameOf={nameOf}
        evidence={shownFieldsOf(
          '/',
          {
            'data:src/config/menu.json': {
              body: [['a']],
              head: [],
              landmarks: { footer: [['a']] },
            },
          },
          true,
        )}
      />,
      root,
    );
    const row = root.querySelector('li[data-key] button');
    expect(
      [...(row?.children ?? [])].map((child) => child.className),
    ).toStrictEqual(['draft-dot', 'row-name', 'row-place']);
    expect(root.querySelector('.row-name')?.textContent).toBe('Menu');
    expect(root.querySelector('.row-place')?.textContent).toBe('· footer');
    expect(root.querySelector('.row-sep')?.getAttribute('aria-hidden')).toBe(
      'true',
    );
  });

  it('keeps the path of a namesake before its places', () => {
    const root = document.createElement('div');
    render(
      <SidePanel
        documents={['data:src/config/menu.json', 'data:src/footer/menu.json']}
        strings={en}
        onOpen={vi.fn()}
        nameOf={() => 'Menu'}
        evidence={shownFieldsOf(
          '/',
          {
            'data:src/config/menu.json': {
              body: [['a']],
              head: [],
              landmarks: { footer: [['a']] },
            },
          },
          true,
        )}
      />,
      root,
    );
    expect(sharedRows(root)).toStrictEqual([
      'Menu config/menu.json · footer',
      'Menu footer/menu.json',
    ]);
  });
});

describe('SidePanel with the names of the render', () => {
  const products = Array.from(
    { length: 120 },
    (_, at) => `products/item-${at}`,
  );
  const productsLine = en.collectionLine(collectionName('products'), 120);

  it('folds the named entries of a collection of 120 into a line that opens All site content on it', () => {
    const onCollection = vi.fn();
    const root = document.createElement('div');
    render(
      <SidePanel
        documents={['homepage/index', ...products]}
        evidence={undefined}
        own="homepage/index"
        named={['homepage/index', ...products]}
        onCollection={onCollection}
        strings={en}
        onOpen={vi.fn()}
      />,
      root,
    );
    expect(listedUnder(root, 'list-group-this-page')).toStrictEqual([
      'homepage/index',
      null,
    ]);
    const line = root.querySelector<HTMLButtonElement>(
      'li.collection-line > button',
    );
    expect(line?.textContent).toBe(productsLine);
    line?.click();
    expect(onCollection).toHaveBeenCalledWith('products');
  });

  it('names a line with the label the site gives its collection, and the name from its folder until the label is known', () => {
    const root = document.createElement('div');
    const labelOf = (collection: string) =>
      collection === 'products' ? 'Articles' : undefined;
    render(
      <SidePanel
        documents={['homepage/index', ...products]}
        evidence={undefined}
        own="homepage/index"
        named={['homepage/index', ...products]}
        collectionLabelOf={labelOf}
        onCollection={vi.fn()}
        strings={en}
        onOpen={vi.fn()}
      />,
      root,
    );
    expect(root.querySelector('li.collection-line > button')?.textContent).toBe(
      en.collectionLine('Articles', 120),
    );
    render(
      <SidePanel
        documents={['homepage/index', ...products]}
        evidence={undefined}
        own="homepage/index"
        named={['homepage/index', ...products]}
        collectionLabelOf={() => undefined}
        onCollection={vi.fn()}
        strings={en}
        onOpen={vi.fn()}
      />,
      root,
    );
    expect(root.querySelector('li.collection-line > button')?.textContent).toBe(
      productsLine,
    );
  });

  it('lists a collection the site shares under "Shared across the site", named or not', () => {
    const root = document.createElement('div');
    render(
      <SidePanel
        documents={['blog/a', 'settings/site']}
        evidence={undefined}
        own={undefined}
        named={['blog/a']}
        sharedCollections={new Set(['settings'])}
        onOpen={vi.fn()}
        strings={en}
      />,
      root,
    );
    expect(listedUnder(root, 'list-group-shared')).toStrictEqual([
      'settings/site',
    ]);
    expect(listedUnder(root, 'list-group-this-page')).toStrictEqual(['blog/a']);
  });

  it('shows each collection read without names as one line under This page, whatever its size, and opens All site content with it', () => {
    const onCollection = vi.fn();
    const root = document.createElement('div');
    render(
      <SidePanel
        documents={['homepage/index', 'blog/a', 'blog/b', ...products]}
        evidence={undefined}
        own="homepage/index"
        named={['homepage/index']}
        onCollection={onCollection}
        strings={en}
        onOpen={vi.fn()}
      />,
      root,
    );
    expect(listedUnder(root, 'list-group-this-page')).toStrictEqual([
      'homepage/index',
      null,
      null,
    ]);
    expect(root.querySelector('details')).toBeNull();
    const lines = [
      ...root.querySelectorAll<HTMLButtonElement>(
        'li.collection-line > button',
      ),
    ];
    expect(lines.map((line) => line.textContent)).toStrictEqual([
      en.collectionLine(collectionName('blog'), 2),
      productsLine,
    ]);
    lines[0]?.click();
    expect(onCollection).toHaveBeenCalledExactlyOnceWith('blog');
  });

  it('shows a line for the entries read without a name until a complete probe answers, and their rows once it does', () => {
    const posts = Array.from({ length: 12 }, (_, at) => `blog/post-${at}`);
    const root = document.createElement('div');
    const panel = (evidence?: ShownFields) => (
      <SidePanel
        documents={['homepage/index', ...posts]}
        evidence={evidence}
        own="homepage/index"
        named={['homepage/index']}
        onCollection={vi.fn()}
        strings={en}
        onOpen={vi.fn()}
      />
    );
    render(panel(), root);
    expect(listedUnder(root, 'list-group-this-page')).toStrictEqual([
      'homepage/index',
      null,
    ]);
    expect(root.querySelector('li.collection-line > button')?.textContent).toBe(
      en.collectionLine(collectionName('blog'), 12),
    );

    render(
      panel(
        shownFieldsOf(
          '/',
          Object.fromEntries(
            posts.map((key, at) => [
              key,
              at < 2
                ? { body: [['title']], head: [], allocated: [['title']] }
                : { body: [], head: [], allocated: [['title']] },
            ]),
          ),
          true,
        ),
      ),
      root,
    );
    expect(listedUnder(root, 'list-group-this-page')).toStrictEqual([
      'homepage/index',
      'blog/post-0',
      'blog/post-1',
    ]);
    expect(root.querySelector('li.collection-line')).toBeNull();
  });

  it('shows the names of the render without a line when a collection has 12 named entries or fewer', () => {
    const twelve = products.slice(0, 12);
    const root = document.createElement('div');
    render(
      <SidePanel
        documents={twelve}
        evidence={undefined}
        own={undefined}
        named={twelve}
        onCollection={vi.fn()}
        strings={en}
        onOpen={vi.fn()}
      />,
      root,
    );
    expect(listedUnder(root, 'list-group-this-page')).toStrictEqual(twelve);
    expect(root.querySelectorAll('li.collection-line')).toHaveLength(0);
  });

  it('opens the shared group with five rows or fewer, starts it closed above five, and counts its rows in the heading', () => {
    const data = (count: number) =>
      Array.from({ length: count }, (_, at) => `data:src/d${at}.json`);
    const shared = (count: number) => {
      const root = document.createElement('div');
      render(
        <SidePanel
          documents={data(count)}
          evidence={undefined}
          strings={en}
          onOpen={vi.fn()}
        />,
        root,
      );
      return root.querySelector('section.list-group-shared');
    };
    const five = shared(5);
    expect(five?.querySelector('details')?.hasAttribute('open')).toBe(true);
    expect(five?.querySelector('h3')?.textContent).toBe(
      'Shared across the site: 5',
    );
    const six = shared(6);
    expect(six?.querySelector('details')?.hasAttribute('open')).toBe(false);
    expect(six?.querySelector('h3')?.textContent).toBe(
      'Shared across the site: 6',
    );
  });

  it('opens a longer shared group when one of its rows has a draft or is the open document', () => {
    const data = Array.from({ length: 7 }, (_, at) => `data:src/d${at}.json`);
    const openWith = (
      props: Pick<SidePanelProps, 'dirtyDocuments' | 'openDocument'>,
    ) => {
      const root = document.createElement('div');
      render(
        <SidePanel
          documents={data}
          evidence={undefined}
          strings={en}
          onOpen={vi.fn()}
          {...props}
        />,
        root,
      );
      return root
        .querySelector('section.list-group-shared details')
        ?.hasAttribute('open');
    };
    expect(openWith({})).toBe(false);
    expect(openWith({ dirtyDocuments: data.slice(3, 4) })).toBe(true);
    expect(openWith({ openDocument: data[5] })).toBe(true);
  });

  it('does not list the own document of another page, which the page reads and does not show', () => {
    const root = document.createElement('div');
    render(
      <SidePanel
        documents={['blog/post', 'homepage/index']}
        evidence={undefined}
        own="blog/post"
        named={['blog/post', 'homepage/index']}
        elsewhere={new Set(['homepage/index'])}
        onCollection={vi.fn()}
        strings={en}
        onOpen={vi.fn()}
      />,
      root,
    );
    expect(listedUnder(root, 'list-group-this-page')).toStrictEqual([
      'blog/post',
    ]);
    expect(root.querySelector('aside details')).toBeNull();
    expect(root.querySelector('[data-key="homepage/index"]')).toBeNull();
  });
});
