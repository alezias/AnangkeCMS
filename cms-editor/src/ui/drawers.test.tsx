// @vitest-environment happy-dom
import { signal } from '@preact/signals';
import type { ChangedDocument } from 'cms-contract';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { en } from '../strings/en.ts';
import { Drawers, type DrawersProps } from './drawers.tsx';

const mounted: HTMLElement[] = [];

const SAVED: readonly ChangedDocument[] = [
  { key: 'blog/m', status: 'modified', baseRevision: 'r', revision: 'r2' },
  { key: 'blog/new', status: 'created', baseRevision: null, revision: 'r3' },
  { key: 'blog/gone', status: 'deleted', baseRevision: 'r', revision: null },
];

async function mount(override: Partial<DrawersProps> = {}) {
  const busy = signal(false);
  let props: DrawersProps = {
    unsaved: ['blog/a', 'blog/b', 'blog/c'],
    restoring: false,
    restorePending: false,
    restoreFailed: false,
    saved: SAVED,
    savedState: 'known',
    onRetry: vi.fn(),
    busy,
    strings: en,
    onOpen: vi.fn(),
    onDiscard: vi.fn(async () => true),
    onUndo: vi.fn(async () => true),
    ...override,
  };
  const root = document.createElement('div');
  mounted.push(root);
  document.body.append(root);
  const draw = (next: Partial<DrawersProps> = {}) => {
    props = { ...props, ...next };
    render(<Drawers {...props} />, root);
  };
  const update = async (next: Partial<DrawersProps> = {}) => {
    await act(() => {
      draw(next);
    });
  };
  await update();
  return { root, busy, draw, update };
}

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('not found');
  return value;
}

const find = (root: HTMLElement, selector: string) =>
  must(root.querySelector<HTMLElement>(selector));
const linesOf = (root: HTMLElement) =>
  [...root.querySelectorAll('.drawer-heading')].map((line) => line.textContent);
const questionOf = (root: HTMLElement) =>
  root.querySelector('.drawer-ask p')?.textContent;

async function press(root: HTMLElement, selector: string): Promise<void> {
  await act(async () => {
    find(root, selector).click();
  });
}

const openUnsaved = (root: HTMLElement) =>
  press(root, '.drawer-unsaved .drawer-toggle');
const linkOf = (key: string) =>
  `.drawer-unsaved li[data-key="${key}"] .drawer-link`;
const RED = '.drawer-ask .btn-danger-filled';
const CANCEL = '.drawer-cancel';

afterEach(async () => {
  for (const root of mounted.splice(0)) {
    await act(() => {
      render(null, root);
    });
    root.remove();
  }
});

describe('Drawers: the two lines', () => {
  it.each([
    ['several', {}, ['Unsaved changes (3)', 'Saved, not published (3)']],
    [
      'one',
      { unsaved: ['blog/a'], saved: SAVED.slice(0, 1) },
      ['Unsaved changes (1)', 'Saved, not published (1)'],
    ],
    [
      'zero',
      { unsaved: [], saved: [] },
      ['No unsaved changes', 'Nothing waiting to publish'],
    ],
    [
      'not known',
      {
        unsaved: [],
        restoring: true,
        saved: [],
        savedState: 'unknown' as const,
      },
      ['Restoring your unsaved changes…', 'Looking for saved changes…'],
    ],
    [
      'being restored',
      { restoring: true, restorePending: true },
      ['Restoring your unsaved changes…', 'Saved, not published (3)'],
    ],
    [
      'restored in part, after a read that failed',
      { restoring: true, savedState: 'failed' as const },
      ['Unsaved changes (3)', 'The saved changes could not be read.'],
    ],
    [
      'that the unsaved changes could not be restored, when nothing was',
      { unsaved: [], restoring: true, restoreFailed: true },
      [
        'Your unsaved changes could not be restored.',
        'Saved, not published (3)',
      ],
    ],
    [
      'restoring again, while a read that failed is tried again',
      {
        unsaved: [],
        restoring: true,
        restorePending: true,
        restoreFailed: true,
      },
      ['Restoring your unsaved changes…', 'Saved, not published (3)'],
    ],
    [
      'what is unsaved, after a restore that failed in part',
      { restoring: true, restoreFailed: true },
      ['Unsaved changes (3)', 'Saved, not published (3)'],
    ],
  ])('says %s', async (_name, props, lines) => {
    const { root } = await mount(props);
    expect(linesOf(root)).toStrictEqual(lines);
  });

  it('offers Try again after a failed read only', async () => {
    const onRetry = vi.fn();
    const { root, update } = await mount({ savedState: 'failed', onRetry });
    await press(root, '.drawer-saved .drawer-line > button');
    expect(onRetry).toHaveBeenCalledOnce();
    await update({ savedState: 'unknown' });
    expect(root.querySelector('.drawer-saved button')).toBeNull();
  });

  it('keeps both closed at first, opens each on its own, and closes it again', async () => {
    const { root } = await mount();
    const openRows = () =>
      [...root.querySelectorAll('.drawer-body')].map(
        (body) => body.querySelectorAll('li').length,
      );
    expect(openRows()).toStrictEqual([0, 0]);
    await openUnsaved(root);
    expect(openRows()).toStrictEqual([3, 0]);
    await press(root, '.drawer-saved .drawer-toggle');
    expect(openRows()).toStrictEqual([3, 3]);
    await openUnsaved(root);
    expect(openRows()).toStrictEqual([0, 3]);
  });

  it('shows the status words of the saved changes, a deleted name as text, and an Undo on every row', async () => {
    const { root } = await mount();
    await press(root, '.drawer-saved .drawer-toggle');
    const rows = [...root.querySelectorAll('.drawer-saved li')];
    expect(
      rows.map((row) => row.querySelector('.drawer-open')?.textContent),
    ).toStrictEqual(['blog/m', 'blog/new', 'blog/gone']);
    expect(
      rows.map((row) => row.querySelector('.drawer-tag')?.textContent ?? null),
    ).toStrictEqual([null, en.changeStates.created, en.changeStates.deleted]);
    expect(
      rows.map((row) =>
        row.querySelector('.drawer-link')?.getAttribute('aria-label'),
      ),
    ).toStrictEqual(['Undo blog/m', 'Undo blog/new', 'Undo blog/gone']);
  });

  it('puts the line under a saved change that replaced one made elsewhere, and under no deleted one', async () => {
    const { root } = await mount({
      saved: [
        {
          key: 'blog/m',
          status: 'modified',
          baseRevision: 'r',
          revision: 'r2',
          overwritten: 'c0ffee1',
        },
        {
          key: 'blog/gone',
          status: 'deleted',
          baseRevision: 'r',
          revision: null,
          overwritten: 'c0ffee1',
        },
        {
          key: 'blog/plain',
          status: 'modified',
          baseRevision: 'r',
          revision: 'r4',
        },
      ],
    });
    await press(root, '.drawer-saved .drawer-toggle');
    const rows = [...root.querySelectorAll('.drawer-saved li')];
    expect(
      rows.map(
        (row) => row.querySelector('.drawer-row-note')?.textContent ?? null,
      ),
    ).toStrictEqual([en.overwrittenLine, null, null]);
    expect(rows.map((row) => row.classList.contains('has-note'))).toStrictEqual(
      [true, false, false],
    );
  });

  it('takes the line away when the list no longer says the change was replaced', async () => {
    const { root, update } = await mount({
      saved: [
        {
          key: 'blog/m',
          status: 'modified',
          baseRevision: 'r',
          revision: 'r2',
          overwritten: 'c0ffee1',
        },
      ],
    });
    await press(root, '.drawer-saved .drawer-toggle');
    expect(find(root, '.drawer-saved .drawer-row-note').textContent).toBe(
      en.overwrittenLine,
    );
    await update({
      saved: [
        {
          key: 'blog/m',
          status: 'modified',
          baseRevision: 'r',
          revision: 'r2',
        },
      ],
    });
    expect(root.querySelector('.drawer-saved .drawer-row-note')).toBeNull();
  });

  it('closes a drawer that empties, so it does not open by itself later', async () => {
    const { root, update } = await mount();
    await openUnsaved(root);
    await update({ unsaved: [] });
    await update({ unsaved: ['blog/z'] });
    expect(
      find(root, '.drawer-unsaved .drawer-toggle').getAttribute(
        'aria-expanded',
      ),
    ).toBe('false');
  });

  it('keeps the saved drawer open while the list is read again', async () => {
    const { root, update } = await mount();
    await press(root, '.drawer-saved .drawer-toggle');
    await update({ saved: [], savedState: 'unknown' });
    await update({ saved: SAVED, savedState: 'known' });
    expect(root.querySelectorAll('.drawer-saved li')).toHaveLength(3);
  });

  it('ignores the second click of a double click', async () => {
    const onOpen = vi.fn();
    const { root } = await mount({ onOpen });
    await openUnsaved(root);
    const row = find(root, '.drawer-unsaved button.drawer-open');
    await act(() => {
      row.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    });
    expect(onOpen).not.toHaveBeenCalled();
    await act(() => {
      row.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    });
    expect(onOpen).toHaveBeenCalledExactlyOnceWith('blog/a');
  });
});

describe('Drawers: asking before a discard', () => {
  it('asks about one document by its name, and about all by their count', async () => {
    const { root } = await mount({
      nameOf: (key) => (key === 'blog/b' ? 'Menu' : undefined),
    });
    await openUnsaved(root);
    await press(root, linkOf('blog/b'));
    expect(questionOf(root)).toBe(
      'Discard the unsaved changes in Menu? This cannot be undone.',
    );
    expect(find(root, RED).textContent).toBe('Discard');
    await press(root, CANCEL);
    await press(root, '.drawer-all');
    expect(questionOf(root)).toBe(
      'Discard the unsaved changes in 3 documents? This cannot be undone.',
    );
    expect(find(root, RED).textContent).toBe('Discard all');
  });

  it('takes the question about a document away when it is no longer unsaved', async () => {
    const { root, update } = await mount();
    await openUnsaved(root);
    await press(root, linkOf('blog/a'));
    await update({ unsaved: ['blog/z'] });
    expect(questionOf(root)).toBeUndefined();
    await update({ unsaved: ['blog/a'] });
    expect(questionOf(root)).toBeUndefined();
  });

  it('has one question at a time, and closing the drawer takes it away', async () => {
    const { root } = await mount();
    await openUnsaved(root);
    await press(root, linkOf('blog/a'));
    expect(root.querySelectorAll('.drawer-ask')).toHaveLength(1);
    await openUnsaved(root);
    await openUnsaved(root);
    expect(questionOf(root)).toBeUndefined();
    expect(root.querySelectorAll('.drawer-unsaved li')).toHaveLength(3);
  });

  it('drops the question when a save starts, even one that has ended by the next draw', async () => {
    const { root, busy } = await mount();
    await openUnsaved(root);
    await press(root, linkOf('blog/a'));
    await act(() => {
      busy.value = true;
      busy.value = false;
    });
    expect(questionOf(root)).toBeUndefined();
  });

  it.each([
    ['a save runs', { busy: signal(true) }],
    ['the drafts are restored', { restoring: true }],
  ])('asks nothing while %s', async (_name, props) => {
    const { root } = await mount(props);
    await openUnsaved(root);
    expect(find(root, linkOf('blog/a')).getAttribute('aria-disabled')).toBe(
      'true',
    );
    await press(root, linkOf('blog/a'));
    await press(root, '.drawer-all');
    expect(questionOf(root)).toBeUndefined();
  });

  it('keeps everything on Cancel and on Escape, and puts the focus back on the link pressed', async () => {
    const onDiscard = vi.fn(async () => true);
    const { root } = await mount({ onDiscard });
    await openUnsaved(root);
    await press(root, linkOf('blog/b'));
    await press(root, CANCEL);
    expect(document.activeElement).toBe(find(root, linkOf('blog/b')));
    await press(root, '.drawer-all');
    expect(document.activeElement).toBe(find(root, CANCEL));
    const esc = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    await act(() => {
      find(root, CANCEL).dispatchEvent(esc);
    });
    expect(esc.defaultPrevented).toBe(true);
    expect(questionOf(root)).toBeUndefined();
    expect(document.activeElement).toBe(find(root, '.drawer-all'));
    expect(onDiscard).not.toHaveBeenCalled();
  });

  it('takes an Escape as soon as the question shows, before anything deferred has run', async () => {
    const { root } = await mount();
    await openUnsaved(root);
    // No act: it would run the deferred effects, which a fast key press does not wait for.
    find(root, linkOf('blog/a')).click();
    await Promise.resolve();
    await Promise.resolve();
    expect(document.activeElement).toBe(find(root, CANCEL));
    const esc = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    find(root, CANCEL).dispatchEvent(esc);
    expect(esc.defaultPrevented).toBe(true);
  });

  it('leaves Escape and the other keys alone without a question', async () => {
    const { root } = await mount();
    const esc = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    await act(() => {
      find(root, '.drawer-toggle').dispatchEvent(esc);
    });
    expect(esc.defaultPrevented).toBe(false);
    await openUnsaved(root);
    await press(root, linkOf('blog/a'));
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true });
    await act(() => {
      find(root, CANCEL).dispatchEvent(tab);
    });
    expect(questionOf(root)).toBeDefined();
  });

  it.each([
    ['the next row’s link', 'blog/b', ['blog/a', 'blog/c'], 'blog/c'],
    [
      'the previous one for the last row',
      'blog/c',
      ['blog/a', 'blog/b'],
      'blog/b',
    ],
  ])(
    'discards one, announces it, and focuses %s',
    async (_name, key, left, next) => {
      let draw: (props: Partial<DrawersProps>) => void = () => undefined;
      const onDiscard = vi.fn(async () => {
        draw({ unsaved: left });
        return true;
      });
      const app = await mount({ onDiscard });
      draw = app.draw;
      await openUnsaved(app.root);
      expect(find(app.root, '[role="status"]').textContent).toBe('');
      await press(app.root, linkOf(key));
      await press(app.root, RED);
      expect(onDiscard).toHaveBeenCalledExactlyOnceWith([key]);
      expect(find(app.root, '[role="status"]').textContent).toBe(
        'Changes discarded.',
      );
      expect(document.activeElement).toBe(find(app.root, linkOf(next)));
    },
  );

  it('discards all that are unsaved when confirmed, and focuses the line that is left', async () => {
    let draw: (props: Partial<DrawersProps>) => void = () => undefined;
    const onDiscard = vi.fn(async () => {
      draw({ unsaved: [] });
      return true;
    });
    const app = await mount({ onDiscard });
    draw = app.draw;
    await openUnsaved(app.root);
    await press(app.root, '.drawer-all');
    await press(app.root, RED);
    expect(onDiscard).toHaveBeenCalledExactlyOnceWith([
      'blog/a',
      'blog/b',
      'blog/c',
    ]);
    expect(document.activeElement).toBe(find(app.root, '#drawer-note-unsaved'));
  });

  it('announces nothing for a discard that failed, and puts the focus back on its link', async () => {
    const { root } = await mount({ onDiscard: vi.fn(async () => false) });
    await openUnsaved(root);
    await press(root, linkOf('blog/b'));
    await press(root, RED);
    expect(find(root, '[role="status"]').textContent).toBe('');
    expect(document.activeElement).toBe(find(root, linkOf('blog/b')));
  });
});

describe('Drawers: the focus and Escape', () => {
  const escapeOn = async (target: Element) => {
    const event = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    await act(() => {
      target.dispatchEvent(event);
    });
    return event;
  };
  const focusOn = (element: HTMLElement) => {
    element.focus();
    expect(document.activeElement).toBe(element);
  };
  const outside = (tag: string): HTMLElement => {
    const holder = document.createElement(tag);
    const input = document.createElement('input');
    holder.append(input);
    mounted.push(holder);
    document.body.append(holder);
    return input;
  };

  it('keeps the focus on the line when Try again goes, and on the button when the list is read', async () => {
    let draw: (props: Partial<DrawersProps>) => void = () => undefined;
    const app = await mount({
      savedState: 'failed',
      onRetry: () => draw({ savedState: 'unknown' }),
    });
    draw = app.draw;
    const retry = find(app.root, '.drawer-saved .drawer-line > button');
    focusOn(retry);
    await press(app.root, '.drawer-saved .drawer-line > button');
    expect(document.activeElement).toBe(find(app.root, '#drawer-note-saved'));
    await app.update({ savedState: 'known' });
    expect(document.activeElement).toBe(
      find(app.root, '.drawer-saved .drawer-toggle'),
    );
  });

  it('gives the focus to the line when a save takes the question away', async () => {
    const { root, busy } = await mount();
    await openUnsaved(root);
    await press(root, linkOf('blog/a'));
    await act(() => {
      busy.value = true;
    });
    expect(document.activeElement).toBe(
      find(root, '.drawer-unsaved .drawer-toggle'),
    );
  });

  it.each([
    ['its row', ['blog/a'], '.drawer-unsaved .drawer-toggle'],
    ['the last row', [], '#drawer-note-unsaved'],
  ])('gives the focus to the line when %s goes', async (_name, left, line) => {
    const { root, update } = await mount();
    await openUnsaved(root);
    focusOn(find(root, linkOf('blog/b')));
    await update({ unsaved: left });
    expect(document.activeElement).toBe(find(root, line));
  });

  it('leaves the focus outside the drawers when their rows go', async () => {
    const { update } = await mount();
    const input = outside('div');
    focusOn(input);
    await update({ unsaved: [] });
    expect(document.activeElement).toBe(input);
  });

  it('cancels on Escape from anywhere, and leaves the focus where the user is', async () => {
    const { root } = await mount();
    await openUnsaved(root);
    await press(root, linkOf('blog/b'));
    const input = outside('div');
    focusOn(input);
    expect((await escapeOn(input)).defaultPrevented).toBe(true);
    expect(questionOf(root)).toBeUndefined();
    expect(document.activeElement).toBe(input);
    expect((await escapeOn(input)).defaultPrevented).toBe(false);
  });

  it('puts the focus on the link pressed after Escape with the focus nowhere', async () => {
    const { root } = await mount();
    await openUnsaved(root);
    await press(root, linkOf('blog/b'));
    (document.activeElement as HTMLElement).blur();
    await escapeOn(document.body);
    expect(document.activeElement).toBe(find(root, linkOf('blog/b')));
  });

  it('leaves an Escape that something else takes: a dialog, or a handler before it', async () => {
    const { root } = await mount();
    await openUnsaved(root);
    await press(root, linkOf('blog/a'));
    const inDialog = outside('dialog');
    expect((await escapeOn(inDialog)).defaultPrevented).toBe(false);
    const taken = outside('div');
    taken.addEventListener('keydown', (event) => event.preventDefault());
    await escapeOn(taken);
    expect(questionOf(root)).toBeDefined();
  });
});

describe('Drawers: the undo of saved changes', () => {
  const openSaved = (root: HTMLElement) =>
    press(root, '.drawer-saved .drawer-toggle');
  const savedLinkOf = (key: string) =>
    `.drawer-saved li[data-key="${key}"] .drawer-link`;

  it('asks about a saved change by its name, with a red Undo, and Cancel keeps it', async () => {
    const { root } = await mount({
      nameOf: (key) => (key === 'blog/m' ? 'Menu' : undefined),
    });
    await openSaved(root);
    await press(root, savedLinkOf('blog/m'));
    expect(questionOf(root)).toBe(
      'Undo the saved changes in Menu? The published version will come back. This cannot be undone.',
    );
    expect(find(root, RED).textContent).toBe('Undo');
    await press(root, CANCEL);
    expect(questionOf(root)).toBeUndefined();
    expect(document.activeElement).toBe(find(root, savedLinkOf('blog/m')));
  });

  it('asks each kind of saved change its own question', async () => {
    const { root } = await mount();
    await openSaved(root);
    await press(root, savedLinkOf('blog/new'));
    expect(questionOf(root)).toBe(
      'Undo the new document blog/new? It will be removed. This cannot be undone.',
    );
    await press(root, CANCEL);
    await press(root, savedLinkOf('blog/gone'));
    expect(questionOf(root)).toBe(
      'Undo the deletion of blog/gone? The published version will come back.',
    );
  });

  it('says the unsaved changes of the document go too, when it has some', async () => {
    const { root } = await mount({ unsaved: ['blog/m'] });
    await openSaved(root);
    await press(root, savedLinkOf('blog/m'));
    expect(questionOf(root)).toBe(
      'Undo the saved changes in blog/m? The published version will come back. This cannot be undone. Its unsaved changes will be lost too.',
    );
  });

  it('asks about all saved changes by their count, and confirms with Undo all', async () => {
    const onUndo = vi.fn(async () => true);
    const { root } = await mount({ onUndo });
    await openSaved(root);
    await press(root, '.drawer-saved .drawer-all');
    expect(questionOf(root)).toBe(
      'Undo the saved changes in 3 documents? Their published versions will come back. This cannot be undone.',
    );
    expect(find(root, RED).textContent).toBe('Undo all');
    await press(root, RED);
    expect(onUndo).toHaveBeenCalledExactlyOnceWith('all', expect.any(Function));
  });

  it('undoes the one document when confirmed, announces it, and focuses the next row', async () => {
    let draw: (props: Partial<DrawersProps>) => void = () => undefined;
    const onUndo = vi.fn(async () => {
      draw({ saved: SAVED.slice(1) });
      return true;
    });
    const app = await mount({ onUndo });
    draw = app.draw;
    await openSaved(app.root);
    await press(app.root, savedLinkOf('blog/m'));
    await press(app.root, RED);
    expect(onUndo).toHaveBeenCalledExactlyOnceWith(
      ['blog/m'],
      expect.any(Function),
    );
    expect(find(app.root, '[role="status"]').textContent).toBe(
      'Saved changes undone.',
    );
    expect(document.activeElement).toBe(
      find(app.root, savedLinkOf('blog/new')),
    );
  });

  it('announces nothing for an undo that failed, and puts the focus back on its link', async () => {
    const { root } = await mount({ onUndo: vi.fn(async () => false) });
    await openSaved(root);
    await press(root, savedLinkOf('blog/m'));
    await press(root, RED);
    expect(find(root, '[role="status"]').textContent).toBe('');
    expect(document.activeElement).toBe(find(root, savedLinkOf('blog/m')));
  });

  it('takes the question away when its document leaves the saved list', async () => {
    const { root, update } = await mount();
    await openSaved(root);
    await press(root, savedLinkOf('blog/m'));
    await update({ saved: SAVED.slice(1) });
    expect(questionOf(root)).toBeUndefined();
  });

  it('asks nothing while a save or a publish runs', async () => {
    const { root, busy } = await mount();
    await openSaved(root);
    await act(() => {
      busy.value = true;
    });
    await press(root, savedLinkOf('blog/m'));
    expect(questionOf(root)).toBeUndefined();
  });

  it('has one question at a time, in the drawer that was asked', async () => {
    const { root } = await mount();
    await openUnsaved(root);
    await press(root, linkOf('blog/b'));
    await openSaved(root);
    await press(root, savedLinkOf('blog/m'));
    expect(root.querySelectorAll('.drawer-ask')).toHaveLength(1);
    expect(find(root, '.drawer-saved .drawer-ask p').textContent).toBe(
      'Undo the saved changes in blog/m? The published version will come back. This cannot be undone.',
    );
  });
});

describe('Drawers: a question about all belongs to the documents it was asked for', () => {
  const later = (at: number, revision: string): readonly ChangedDocument[] =>
    SAVED.map((change, index) =>
      index === at ? { ...change, revision } : change,
    );

  const askAll = async (drawer: 'unsaved' | 'saved') => {
    const onDiscard = vi.fn(async () => true);
    const onUndo = vi.fn(async () => true);
    const app = await mount({ onDiscard, onUndo });
    await press(app.root, `.drawer-${drawer} .drawer-toggle`);
    await press(app.root, `.drawer-${drawer} .drawer-all`);
    return { ...app, onDiscard, onUndo };
  };

  it.each([
    [
      'unsaved',
      'a document comes',
      { unsaved: ['blog/a', 'blog/b', 'blog/c', 'blog/d'] },
    ],
    ['unsaved', 'a document goes', { unsaved: ['blog/a', 'blog/b'] }],
    [
      'unsaved',
      'a document takes the place of another',
      { unsaved: ['blog/a', 'blog/b', 'blog/d'] },
    ],
    [
      'saved',
      'a document comes',
      {
        saved: [
          ...SAVED,
          {
            key: 'blog/d',
            status: 'modified' as const,
            baseRevision: 'r',
            revision: 'r5',
          },
        ],
      },
    ],
    ['saved', 'a document goes', { saved: SAVED.slice(1) }],
    ['saved', 'a document gets another revision', { saved: later(1, 'r9') }],
  ] as const)(
    'closes it in the %s drawer when %s, with nothing done and the focus on its link',
    async (drawer, _name, change) => {
      const { root, update, onDiscard, onUndo } = await askAll(drawer);
      expect(document.activeElement).toBe(find(root, CANCEL));
      await update(change);
      expect(questionOf(root)).toBeUndefined();
      expect(document.activeElement).toBe(
        find(root, `.drawer-${drawer} .drawer-all`),
      );
      expect(onDiscard).not.toHaveBeenCalled();
      expect(onUndo).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['unsaved', { unsaved: ['blog/a', 'blog/b', 'blog/c', 'blog/d'] }],
    ['saved', { saved: later(0, 'r9') }],
  ] as const)(
    'leaves the focus of the %s drawer in a field the person is typing in',
    async (drawer, change) => {
      const { root, update } = await askAll(drawer);
      const input = document.createElement('input');
      mounted.push(input);
      document.body.append(input);
      input.focus();
      await update(change);
      expect(questionOf(root)).toBeUndefined();
      expect(document.activeElement).toBe(input);
    },
  );

  it('closes the question about all saved changes at the first unsaved edit of one, not at more typing', async () => {
    const { root, update } = await mount({ unsaved: ['blog/m'] });
    await press(root, '.drawer-saved .drawer-toggle');
    await press(root, '.drawer-saved .drawer-all');
    await update({ unsaved: ['blog/m'] });
    await update({ unsaved: ['blog/m', 'blog/a'] });
    expect(questionOf(root)).toBeDefined();
    await update({ unsaved: ['blog/m', 'blog/a', 'blog/new'] });
    expect(questionOf(root)).toBeUndefined();
    expect(document.activeElement).toBe(
      find(root, '.drawer-saved .drawer-all'),
    );
  });

  it('gives the focus to the line when the documents of the question are all gone', async () => {
    const { root, update } = await askAll('unsaved');
    await update({ unsaved: [] });
    expect(document.activeElement).toBe(find(root, '#drawer-note-unsaved'));
  });

  it.each([
    ['unsaved', { unsaved: ['blog/c', 'blog/b', 'blog/a'] }],
    ['saved', { saved: [...SAVED].reverse() }],
  ] as const)(
    'keeps it in the %s drawer while the documents are the same',
    async (drawer, change) => {
      const { root, update } = await askAll(drawer);
      const asked = questionOf(root);
      await update(change);
      expect(questionOf(root)).toBe(asked);
      expect(asked).toContain('3 documents');
    },
  );

  it.each([
    [
      'unsaved',
      linkOf('blog/a'),
      { unsaved: ['blog/a', 'blog/b', 'blog/c', 'blog/d'] },
    ],
    [
      'saved',
      '.drawer-saved li[data-key="blog/m"] .drawer-link',
      { saved: later(0, 'r9') },
    ],
  ] as const)(
    'keeps a question about one document of the %s drawer',
    async (drawer, link, change) => {
      const { root, update } = await mount();
      await press(root, `.drawer-${drawer} .drawer-toggle`);
      await press(root, link);
      await update(change);
      expect(questionOf(root)).toBeDefined();
    },
  );
});

describe('Drawers: the wait for what was confirmed', () => {
  const openSaved = (root: HTMLElement) =>
    press(root, '.drawer-saved .drawer-toggle');
  const savedLinkOf = (key: string) =>
    `.drawer-saved li[data-key="${key}"] .drawer-link`;
  const pressEscape = () =>
    act(() => {
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    });
  /** An undo whose yes and end the test gives. */
  function heldUndo() {
    let accept: () => void = () => undefined;
    let end: (done: boolean) => void = () => undefined;
    const onUndo = vi.fn(
      (_scope: readonly string[] | 'all', accepted: () => void) => {
        accept = accepted;
        return new Promise<boolean>((resolve) => {
          end = resolve;
        });
      },
    );
    return {
      onUndo,
      accept: () => act(() => accept()),
      end: (done: boolean) =>
        act(async () => {
          end(done);
        }),
    };
  }
  const status = (root: HTMLElement) =>
    find(root, '.drawers [role="status"]').textContent;
  const buttonOf = (root: HTMLElement, selector: string) => {
    const button = find(root, selector);
    return [
      button.textContent,
      button.getAttribute('aria-disabled'),
      button.getAttribute('aria-busy'),
      button.querySelector('.progress-mark') !== null,
    ];
  };

  it('keeps the question with its words until the yes, and takes no press and no Escape', async () => {
    const undo = heldUndo();
    const { root, busy, update } = await mount({ onUndo: undo.onUndo });
    await openSaved(root);
    await press(root, savedLinkOf('blog/m'));
    const words = questionOf(root);
    await press(root, RED);
    await act(() => {
      busy.value = true;
    });
    // Typing meanwhile gives the document unsaved changes, which the words do not take up.
    await update({ unsaved: ['blog/m'] });
    await press(root, RED);
    await press(root, CANCEL);
    await pressEscape();
    expect(undo.onUndo).toHaveBeenCalledOnce();
    expect(questionOf(root)).toBe(words);
    expect(buttonOf(root, RED)).toStrictEqual([
      'Undoing…',
      'true',
      'true',
      true,
    ]);
    expect(find(root, CANCEL).getAttribute('aria-disabled')).toBe('true');
    expect(status(root)).toBe('');
  });

  it('moves the focus and reads the line out at the yes, with rows left', async () => {
    const undo = heldUndo();
    const { root, update } = await mount({ onUndo: undo.onUndo });
    await openSaved(root);
    await press(root, savedLinkOf('blog/m'));
    await press(root, RED);
    await update({ saved: SAVED.slice(1) });
    await undo.accept();
    expect(questionOf(root)).toBeUndefined();
    expect(status(root)).toBe('Saved changes undone.');
    expect(document.activeElement).toBe(find(root, savedLinkOf('blog/new')));
    // The end of the reads says and moves nothing more.
    const line = find(root, '.drawers [role="status"] span');
    find(root, '.drawer-saved .drawer-toggle').focus();
    await undo.end(true);
    expect(find(root, '.drawers [role="status"] span')).toBe(line);
    expect(document.activeElement).toBe(
      find(root, '.drawer-saved .drawer-toggle'),
    );
  });

  it.each([
    ['the yes', true],
    ['a refusal', false],
  ])(
    'leaves the focus where the person went meanwhile, at %s',
    async (_name, yes) => {
      const undo = heldUndo();
      const { root } = await mount({ onUndo: undo.onUndo });
      await openSaved(root);
      await press(root, savedLinkOf('blog/m'));
      await press(root, RED);
      const field = document.createElement('input');
      mounted.push(field);
      document.body.append(field);
      field.focus();
      if (yes) await undo.accept();
      else await undo.end(false);
      expect(root.querySelector('.drawer-ask')).toBeNull();
      expect(document.activeElement).toBe(field);
    },
  );

  it('moves the focus on from nowhere, as from the question', async () => {
    const undo = heldUndo();
    const { root } = await mount({ onUndo: undo.onUndo });
    await openSaved(root);
    await press(root, savedLinkOf('blog/m'));
    await press(root, RED);
    (document.activeElement as HTMLElement).blur();
    await undo.end(false);
    expect(document.activeElement).toBe(find(root, savedLinkOf('blog/m')));
  });

  it('closes the drawer at the yes when no row is left', async () => {
    const undo = heldUndo();
    const { root, update } = await mount({ onUndo: undo.onUndo });
    await openSaved(root);
    await press(root, '.drawer-saved .drawer-all');
    await press(root, RED);
    await update({ saved: [] });
    await undo.accept();
    expect(linesOf(root)[1]).toBe('Nothing waiting to publish');
    expect(root.querySelector('.drawer-ask')).toBeNull();
    expect(document.activeElement).toBe(
      find(root, '.drawer-saved .drawer-note'),
    );
  });

  it('brings the list back after a refusal, with nothing read out', async () => {
    const undo = heldUndo();
    const { root } = await mount({ onUndo: undo.onUndo });
    await openSaved(root);
    await press(root, savedLinkOf('blog/m'));
    await press(root, RED);
    await undo.end(false);
    expect(root.querySelector('.drawer-ask')).toBeNull();
    expect(root.querySelectorAll('.drawer-saved li')).toHaveLength(3);
    expect(status(root)).toBe('');
    expect(document.activeElement).toBe(find(root, savedLinkOf('blog/m')));
  });

  it('keeps the question of a drawer closed and opened again while it waits, and asks no other', async () => {
    const undo = heldUndo();
    const { root } = await mount({ onUndo: undo.onUndo });
    await openSaved(root);
    await openUnsaved(root);
    await press(root, savedLinkOf('blog/m'));
    await press(root, RED);
    await press(root, linkOf('blog/a'));
    await openSaved(root);
    await openSaved(root);
    expect(root.querySelectorAll('.drawer-ask')).toHaveLength(1);
    expect(buttonOf(root, RED)[0]).toBe('Undoing…');
  });

  it('keeps a discard question until it is done, with its own label and no ring', async () => {
    let end: (done: boolean) => void = () => undefined;
    const onDiscard = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          end = resolve;
        }),
    );
    const { root, busy, update } = await mount({ onDiscard });
    await openUnsaved(root);
    await press(root, '.drawer-unsaved .drawer-all');
    await press(root, RED);
    // A conflicted draft is discarded by the save workflow, which is busy for it.
    await act(() => {
      busy.value = true;
    });
    await update({ unsaved: ['blog/c'] });
    expect(questionOf(root)).toBe(en.askDiscardAll(3));
    expect(buttonOf(root, RED)).toStrictEqual([
      'Discard all',
      'true',
      'true',
      false,
    ]);
    await act(async () => {
      busy.value = false;
      end(true);
    });
    expect(root.querySelector('.drawer-ask')).toBeNull();
    expect(status(root)).toBe('Changes discarded.');
  });
});
