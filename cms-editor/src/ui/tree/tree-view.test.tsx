// @vitest-environment happy-dom
import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TreeItem } from './tree-nodes.ts';
import { TreeView } from './tree-view.tsx';

type Item = TreeItem<Item>;

/** Three roots: a and c are parents (a has a nested parent a2), b is a leaf. */
function sampleTree(): Item[] {
  return [
    {
      id: 'a',
      label: 'Alpha',
      children: [
        { id: 'a1', label: 'Apple' },
        {
          id: 'a2',
          label: 'Apricot',
          children: [{ id: 'a2x', label: 'Almond' }],
        },
      ],
    },
    { id: 'b', label: 'Bravo' },
    { id: 'c', label: 'Charlie', children: [{ id: 'c1', label: 'Cherry' }] },
  ];
}

let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
});

afterEach(() => {
  render(null, host);
  host.remove();
  vi.useRealTimers();
});

/** Lets Preact run the render that a state change scheduled. */
function tick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function itemById(id: string): HTMLElement {
  const el = host.querySelector<HTMLElement>(`[data-tree-id="${id}"]`);
  if (el === null) throw new Error(`no treeitem ${id}`);
  return el;
}

function treeItems(): HTMLElement[] {
  return [...host.querySelectorAll<HTMLElement>('[role="treeitem"]')];
}

/** The id of the focused treeitem, or undefined when focus is elsewhere. */
function focusedId(): string | undefined {
  const active = document.activeElement;
  return active instanceof HTMLElement &&
    active.getAttribute('role') === 'treeitem'
    ? active.dataset.treeId
    : undefined;
}

/** Sends a keydown to `target` and lets the render run. True when the key was not cancelled. */
async function press(
  target: Element,
  key: string,
  init: KeyboardEventInit = {},
): Promise<boolean> {
  const notCancelled = target.dispatchEvent(
    new KeyboardEvent('keydown', {
      key,
      bubbles: true,
      cancelable: true,
      ...init,
    }),
  );
  await tick();
  return notCancelled;
}

describe('TreeView: roles and ARIA values', () => {
  it('names the tree, sets the level, set size and position, and puts aria-expanded on parents only', () => {
    render(<TreeView aria-label="Content" items={sampleTree()} />, host);
    expect(
      host.querySelector('[role="tree"]')?.getAttribute('aria-label'),
    ).toBe('Content');
    const alpha = itemById('a');
    expect(alpha.getAttribute('aria-level')).toBe('1');
    expect(alpha.getAttribute('aria-setsize')).toBe('3');
    expect(alpha.getAttribute('aria-posinset')).toBe('1');
    expect(alpha.getAttribute('aria-expanded')).toBe('false');
    expect(itemById('c').getAttribute('aria-posinset')).toBe('3');
    expect(itemById('b').hasAttribute('aria-expanded')).toBe(false);
    expect(host.querySelector('.tree-group')).toBeNull();
  });

  it('puts the children of an open parent in a group, one level down', () => {
    render(
      <TreeView
        aria-label="Content"
        items={sampleTree()}
        defaultExpanded={new Set(['a'])}
      />,
      host,
    );
    const group = itemById('a').querySelector('.tree-group');
    expect(group).not.toBeNull();
    expect(itemById('a').getAttribute('aria-expanded')).toBe('true');
    expect(itemById('a1').closest('.tree-group')).toBe(group);
    expect(itemById('a1').getAttribute('aria-level')).toBe('2');
    expect(itemById('a1').getAttribute('aria-setsize')).toBe('2');
    expect(itemById('a2').getAttribute('aria-posinset')).toBe('2');
  });

  it('marks the selected row with aria-selected, and no other', () => {
    render(
      <TreeView aria-label="Content" items={sampleTree()} selectedId="b" />,
      host,
    );
    expect(
      treeItems().map((el) => [
        el.dataset.treeId,
        el.getAttribute('aria-selected'),
      ]),
    ).toStrictEqual([
      ['a', 'false'],
      ['b', 'true'],
      ['c', 'false'],
    ]);
    expect(
      itemById('b')
        .querySelector('.tree-row')
        ?.classList.contains('is-selected'),
    ).toBe(true);
  });

  it('renders no treeitems for no items', () => {
    render(<TreeView aria-label="Content" items={[]} />, host);
    expect(treeItems()).toStrictEqual([]);
  });
});

describe('TreeView: roving tabindex and focus', () => {
  it('gives exactly one treeitem tabindex 0, the first, and none to the tree itself', () => {
    render(<TreeView aria-label="Content" items={sampleTree()} />, host);
    expect(host.querySelector('[role="tree"]')?.hasAttribute('tabindex')).toBe(
      false,
    );
    expect(host.querySelectorAll('[tabindex="0"]')).toHaveLength(1);
    expect(itemById('a').getAttribute('tabindex')).toBe('0');
    expect(itemById('b').getAttribute('tabindex')).toBe('-1');
  });

  it('moves the focus and the tab stop with the arrow keys', async () => {
    render(<TreeView aria-label="Content" items={sampleTree()} />, host);
    await press(itemById('a'), 'ArrowDown');
    expect(focusedId()).toBe('b');
    expect(itemById('b').getAttribute('tabindex')).toBe('0');
    expect(itemById('a').getAttribute('tabindex')).toBe('-1');
    await press(itemById('b'), 'End');
    expect(focusedId()).toBe('c');
    expect(host.querySelectorAll('[tabindex="0"]')).toHaveLength(1);
  });

  it('cancels the keys it acts on, but not a key it does not, nor a shortcut with a modifier', async () => {
    render(<TreeView aria-label="Content" items={sampleTree()} />, host);
    expect(await press(itemById('a'), 'Escape')).toBe(true);
    expect(await press(itemById('a'), 'ArrowDown', { ctrlKey: true })).toBe(
      true,
    );
    expect(focusedId()).toBeUndefined();
    expect(await press(itemById('a'), 'ArrowDown')).toBe(false);
    expect(focusedId()).toBe('b');
  });

  it('moves focus to a row by its first letter, and a timed-out buffer starts again', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const items: Item[] = [
      { id: 'apple', label: 'Apple' },
      { id: 'banana', label: 'Banana' },
    ];
    render(<TreeView aria-label="Content" items={items} />, host);
    await press(itemById('apple'), 'b');
    expect(focusedId()).toBe('banana');
    // Within the timeout "ba" is one search, and Banana starts with it: the focus stays.
    await press(itemById('banana'), 'a');
    expect(focusedId()).toBe('banana');
    vi.setSystemTime(Date.now() + 600);
    await press(itemById('banana'), 'a');
    expect(focusedId()).toBe('apple');
  });

  it('a nested row acts on a key once: the keys it handles do not reach the page', async () => {
    render(
      <TreeView
        aria-label="Content"
        items={sampleTree()}
        defaultExpanded={new Set(['a'])}
      />,
      host,
    );
    const page = vi.fn();
    host.addEventListener('keydown', page);
    await press(itemById('a1'), 'z');
    await press(itemById('a1'), 'ArrowDown');
    expect(page).not.toHaveBeenCalled();
    expect(await press(itemById('a'), 'Escape')).toBe(true);
    expect(page).toHaveBeenCalledTimes(1);
  });

  it('leaves the focus where it is when no row matches a typed letter', async () => {
    render(<TreeView aria-label="Content" items={sampleTree()} />, host);
    await press(itemById('a'), 'z');
    expect(focusedId()).toBeUndefined();
  });
});

describe('TreeView: selection and expansion', () => {
  it('calls onSelect with the row id on Enter and on Space, and not on an arrow key', async () => {
    const onSelect = vi.fn();
    render(
      <TreeView
        aria-label="Content"
        items={sampleTree()}
        onSelect={onSelect}
      />,
      host,
    );
    await press(itemById('a'), 'ArrowDown');
    expect(onSelect).not.toHaveBeenCalled();
    await press(itemById('b'), 'Enter');
    await press(itemById('b'), ' ');
    expect(onSelect.mock.calls).toStrictEqual([['b'], ['b']]);
  });

  it('opens a closed parent with ArrowRight, and reports the new expansion', async () => {
    const onExpandedChange = vi.fn();
    render(
      <TreeView
        aria-label="Content"
        items={sampleTree()}
        onExpandedChange={onExpandedChange}
      />,
      host,
    );
    await press(itemById('a'), 'ArrowRight');
    expect(itemById('a').getAttribute('aria-expanded')).toBe('true');
    expect(itemById('a1').getAttribute('aria-level')).toBe('2');
    expect(onExpandedChange.mock.calls).toStrictEqual([[new Set(['a'])]]);
  });

  it('with expanded given, keeps the parent as the caller holds it', async () => {
    const onExpandedChange = vi.fn();
    render(
      <TreeView
        aria-label="Content"
        items={sampleTree()}
        expanded={new Set<string>()}
        onExpandedChange={onExpandedChange}
      />,
      host,
    );
    await press(itemById('a'), 'ArrowRight');
    expect(onExpandedChange.mock.calls).toStrictEqual([[new Set(['a'])]]);
    expect(itemById('a').getAttribute('aria-expanded')).toBe('false');
    render(
      <TreeView
        aria-label="Content"
        items={sampleTree()}
        expanded={new Set(['a'])}
        onExpandedChange={onExpandedChange}
      />,
      host,
    );
    await tick();
    expect(itemById('a').getAttribute('aria-expanded')).toBe('true');
  });

  it('a click selects and focuses the row, and opens a parent', async () => {
    const onSelect = vi.fn();
    render(
      <TreeView
        aria-label="Content"
        items={sampleTree()}
        onSelect={onSelect}
      />,
      host,
    );
    itemById('a').querySelector<HTMLElement>('.tree-row')?.click();
    await tick();
    expect(onSelect.mock.calls).toStrictEqual([['a']]);
    expect(itemById('a').getAttribute('aria-expanded')).toBe('true');
    expect(focusedId()).toBe('a');
  });
});

describe('TreeView: row labels', () => {
  it('shows what renderLabel returns, and keeps the full label in title', () => {
    render(
      <TreeView
        aria-label="Content"
        items={sampleTree()}
        renderLabel={(item) => `${item.label} (${item.children?.length ?? 0})`}
      />,
      host,
    );
    expect(itemById('a').querySelector('.tree-label')?.textContent).toBe(
      'Alpha (2)',
    );
    expect(
      itemById('a').querySelector('.tree-label')?.getAttribute('title'),
    ).toBe('Alpha');
    expect(itemById('b').querySelector('.tree-label')?.textContent).toBe(
      'Bravo (0)',
    );
  });
});

describe('TreeView: events without a listener, and the toggle classes', () => {
  it('cancels a handled key and stops it before a parent listener, and works with no onSelect', async () => {
    const seen = vi.fn();
    host.addEventListener('keydown', seen);
    render(<TreeView aria-label="Content" items={sampleTree()} />, host);
    itemById('b').focus();
    await tick();
    const notCancelled = await press(itemById('b'), 'Enter');
    expect(notCancelled).toBe(false);
    expect(seen).not.toHaveBeenCalled();
    // A typeahead key is cancelled when it finds a row, and stopped either way.
    expect(await press(itemById('b'), 'c')).toBe(false);
    expect(seen).not.toHaveBeenCalled();
    expect(await press(itemById('c'), 'z')).toBe(true);
    expect(seen).not.toHaveBeenCalled();
  });

  it('stops a click before a parent listener and selects with no onSelect', async () => {
    const seen = vi.fn();
    host.addEventListener('click', seen);
    render(<TreeView aria-label="Content" items={sampleTree()} />, host);
    itemById('b').querySelector<HTMLElement>('.tree-row')?.click();
    await tick();
    expect(seen).not.toHaveBeenCalled();
    expect(focusedId()).toBe('b');
  });

  it('marks a leaf, a closed parent and an open parent by their toggle class', () => {
    render(
      <TreeView
        aria-label="Content"
        items={sampleTree()}
        defaultExpanded={new Set(['a'])}
      />,
      host,
    );
    const toggle = (id: string) =>
      itemById(id).querySelector('.tree-toggle')?.className;
    expect(toggle('b')).toBe('tree-toggle is-leaf');
    expect(toggle('c')).toBe('tree-toggle');
    expect(toggle('a')).toBe('tree-toggle is-open');
  });
});
