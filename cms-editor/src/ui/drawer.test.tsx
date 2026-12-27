// @vitest-environment happy-dom
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Question } from './ask-box.tsx';
import { Drawer, type DrawerProps } from './drawer.tsx';

const mounted: HTMLElement[] = [];

async function draw(override: Partial<DrawerProps> = {}) {
  const props: DrawerProps = {
    id: 'unsaved',
    title: 'Title (2)',
    rows: [
      { key: 'blog/a', openable: true },
      { key: 'data:src/config/menu.json', openable: true },
    ],
    open: true,
    onToggle: vi.fn(),
    onOpen: vi.fn(),
    ...override,
  };
  const root = document.createElement('div');
  mounted.push(root);
  document.body.append(root);
  await act(() => {
    render(<Drawer {...props} />, root);
  });
  return { root, props };
}

const ACTION = {
  label: 'Discard',
  nameFor: (name: string) => `Discard ${name}`,
  press: () => undefined,
};

const QUESTION: Question = {
  text: 'Sure?',
  confirmLabel: 'Discard',
  cancelLabel: 'Cancel',
  widestLink: 'Discard all',
  height: 64,
  confirm: () => undefined,
  cancel: () => undefined,
};

const rowsOf = (root: HTMLElement) =>
  [...root.querySelectorAll('li')].map((row) => row.textContent);

afterEach(async () => {
  for (const root of mounted.splice(0)) {
    await act(() => {
      render(null, root);
    });
    root.remove();
  }
});

describe('Drawer', () => {
  it('has a line that is a heading with a button, which says what it opens', async () => {
    const onToggle = vi.fn();
    const { root } = await draw({ onToggle, open: false });
    const toggle = root.querySelector<HTMLButtonElement>('h2 > button');
    expect(toggle?.textContent).toBe('Title (2)');
    expect(toggle?.getAttribute('aria-expanded')).toBe('false');
    expect(toggle?.getAttribute('aria-controls')).toBe('drawer-unsaved');
    const body = root.querySelector<HTMLElement>('#drawer-unsaved');
    expect(body?.hidden).toBe(true);
    expect(rowsOf(root)).toStrictEqual([]);
    toggle?.click();
    expect(onToggle).toHaveBeenCalledOnce();
  });

  it('shows the rows when open: the name, and the path beside a name that is not the key', async () => {
    const names = new Map([['data:src/config/menu.json', 'Menu']]);
    const onOpen = vi.fn();
    const { root } = await draw({
      nameOf: (key) => names.get(key),
      openDocument: 'blog/a',
      onOpen,
    });
    expect(root.querySelector<HTMLElement>('#drawer-unsaved')?.hidden).toBe(
      false,
    );
    expect(rowsOf(root)).toStrictEqual(['blog/a', 'Menu config/menu.json']);
    const rows = [...root.querySelectorAll('li')];
    // The open document is named on the button that takes the focus, and its row is tinted.
    expect(
      rows.map((row) =>
        row.querySelector('.drawer-open')?.getAttribute('aria-current'),
      ),
    ).toStrictEqual(['true', null]);
    expect(
      rows.map((row) => row.classList.contains('is-current')),
    ).toStrictEqual([true, false]);
    expect(root.querySelector('li[aria-current]')).toBeNull();
    root.querySelectorAll<HTMLButtonElement>('button.drawer-open')[1]?.click();
    expect(onOpen).toHaveBeenCalledExactlyOnceWith('data:src/config/menu.json');
  });

  it('shows a deleted document’s name as text, with its word, and no link without an action', async () => {
    const { root } = await draw({
      id: 'saved',
      rows: [{ key: 'blog/gone', tag: 'Deleted', openable: false }],
    });
    expect(root.querySelector('li button')).toBeNull();
    expect(rowsOf(root)).toStrictEqual(['blog/goneDeleted']);
  });

  it('names each link by its document, and presses it with the key', async () => {
    const press = vi.fn();
    const { root } = await draw({
      action: { ...ACTION, press },
      nameOf: () => 'Menu',
    });
    const link = root.querySelector<HTMLButtonElement>('li .drawer-link');
    expect(link?.getAttribute('aria-label')).toBe('Discard Menu');
    expect(link?.hasAttribute('aria-disabled')).toBe(false);
    link?.click();
    expect(press).toHaveBeenCalledExactlyOnceWith('blog/a');
  });

  it('says it is off while blocked', async () => {
    const { root } = await draw({
      action: ACTION,
      all: { label: 'Discard all', press: vi.fn() },
      blocked: true,
    });
    expect(
      [...root.querySelectorAll('.drawer-link')].map((link) =>
        link.getAttribute('aria-disabled'),
      ),
    ).toStrictEqual(['true', 'true', 'true']);
  });

  it('shows the link of the line only while open', async () => {
    const all = { label: 'Discard all', press: vi.fn() };
    const closed = await draw({ all, open: false });
    expect(closed.root.querySelector('.drawer-all')).toBeNull();
    const open = await draw({ all });
    open.root.querySelector<HTMLButtonElement>('.drawer-all')?.click();
    expect(all.press).toHaveBeenCalledOnce();
  });

  it('with a note, shows quiet text that can take focus and no button, list or link', async () => {
    const { root } = await draw({
      note: 'Nothing here',
      noteAction: <button type="button">Again</button>,
      all: { label: 'Discard all', press: vi.fn() },
    });
    const note = root.querySelector('#drawer-note-unsaved');
    expect(note?.textContent).toBe('Nothing here');
    expect(note?.getAttribute('tabindex')).toBe('-1');
    expect(
      [...root.querySelectorAll('button')].map((button) => button.textContent),
    ).toStrictEqual(['Again']);
    expect(root.querySelector<HTMLElement>('#drawer-unsaved')?.hidden).toBe(
      true,
    );
  });

  it('puts the question in the place of the rows, at their height, with the focus on Cancel', async () => {
    const confirm = vi.fn();
    const cancel = vi.fn();
    const all = { label: 'Discard all', press: vi.fn() };
    const { root } = await draw({
      all,
      action: ACTION,
      question: { ...QUESTION, confirm, cancel },
    });
    expect(rowsOf(root)).toStrictEqual([]);
    const ask = root.querySelector<HTMLElement>('.drawer-ask');
    expect(ask?.style.minHeight).toBe('64px');
    expect(ask?.querySelector('p')?.textContent).toBe('Sure?');
    const [red, safe] = [...(ask?.querySelectorAll('button') ?? [])];
    expect(red?.className).toContain('btn-danger-filled');
    expect(safe?.getAttribute('data-widest')).toBe('Discard all');
    expect(document.activeElement).toBe(safe);
    // The link of the line keeps its place and is not the link the focus can go back to yet.
    expect(root.querySelector('.drawer-all')).toBeNull();
    expect(root.querySelector('.drawer-line .is-gone')?.textContent).toBe(
      'Discard all',
    );
    red?.click();
    safe?.click();
    expect(confirm).toHaveBeenCalledOnce();
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('shows no question in a closed drawer', async () => {
    const { root } = await draw({ open: false, question: QUESTION });
    expect(root.querySelector('.drawer-ask')).toBeNull();
  });

  it('brings the open document’s row into view when it opens', async () => {
    const seen: (string | null)[] = [];
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
      seen.push(this.getAttribute('data-key'));
    };
    try {
      await draw({ openDocument: 'blog/a' });
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
    }
    expect(seen).toStrictEqual(['blog/a']);
  });
});
