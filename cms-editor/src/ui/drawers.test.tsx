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
  { key: 'blog/m', status: 'modified', baseRevision: 'r' },
  { key: 'blog/new', status: 'created', baseRevision: null },
  { key: 'blog/gone', status: 'deleted', baseRevision: 'r' },
];

async function mount(override: Partial<DrawersProps> = {}) {
  const busy = signal(false);
  let props: DrawersProps = {
    unsaved: ['blog/a', 'blog/b', 'blog/c'],
    restoring: false,
    restorePending: false,
    saved: SAVED,
    savedState: 'known',
    onRetry: vi.fn(),
    busy,
    strings: en,
    onOpen: vi.fn(),
    onDiscard: vi.fn(async () => true),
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

  it('shows the status words of the saved changes, a deleted name as text, and no action on their rows', async () => {
    const { root } = await mount();
    await press(root, '.drawer-saved .drawer-toggle');
    const rows = [...root.querySelectorAll('.drawer-saved li')];
    expect(rows.map((row) => row.textContent)).toStrictEqual([
      'blog/m',
      'blog/newCreated',
      'blog/goneDeleted',
    ]);
    expect(
      rows.map((row) => row.querySelectorAll('button').length),
    ).toStrictEqual([1, 1, 0]);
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

  it('follows the list: another count changes the text, and a document that is no longer unsaved takes it away', async () => {
    const { root, update } = await mount();
    await openUnsaved(root);
    await press(root, '.drawer-all');
    await update({ unsaved: ['blog/a'] });
    expect(questionOf(root)).toBe(
      'Discard the unsaved changes in 1 document? This cannot be undone.',
    );
    await press(root, CANCEL);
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
