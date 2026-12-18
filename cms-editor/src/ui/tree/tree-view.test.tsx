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

function must<T>(value: T | null): T {
  if (value === null) throw new Error('not found');
  return value;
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

/** The tab stops of the tree: the treeitems with tabindex 0. */
function tabStops(): string[] {
  return treeItems()
    .filter((el) => el.getAttribute('tabindex') === '0')
    .map((el) => el.dataset.treeId ?? '');
}

/** A focus-out from a row, as the browser sends it (it bubbles to the tree) when focus moves to `next` (null: to nothing in particular). */
function blurRow(id: string, next: Element | null): void {
  itemById(id).dispatchEvent(
    new FocusEvent('focusout', { relatedTarget: next, bubbles: true }),
  );
}

describe('TreeView: indentation, clicks, keys that select, and focus after a collapse', () => {
  it('indents each level by 1rem from a quarter rem', () => {
    render(
      <TreeView
        aria-label="Content"
        items={sampleTree()}
        expanded={new Set(['a', 'a2'])}
        onExpandedChange={vi.fn()}
      />,
      host,
    );
    const paddingOf = (id: string) =>
      itemById(id).querySelector<HTMLElement>('.tree-row')?.style
        .paddingInlineStart;
    expect(paddingOf('a')).toBe('0.25rem');
    expect(paddingOf('a1')).toBe('1.25rem');
    expect(paddingOf('a2x')).toBe('2.25rem');
  });

  it('a click on the tree itself, outside every row, changes nothing', () => {
    const onExpandedChange = vi.fn();
    const onSelect = vi.fn();
    render(
      <TreeView
        aria-label="Content"
        items={sampleTree()}
        onExpandedChange={onExpandedChange}
        onSelect={onSelect}
      />,
      host,
    );
    host.querySelector<HTMLElement>('[role="tree"]')?.click();
    expect(onExpandedChange).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('calls onSelect only for Enter and Space, not for an arrow, and not for Enter with no row', async () => {
    const onSelect = vi.fn();
    render(
      <TreeView
        aria-label="Content"
        items={sampleTree()}
        selectedId="b"
        onSelect={onSelect}
      />,
      host,
    );
    await press(itemById('b'), 'ArrowDown');
    expect(onSelect).not.toHaveBeenCalled();
    render(
      <TreeView aria-label="Content" items={[]} onSelect={onSelect} />,
      host,
    );
    const empty = host.querySelector<HTMLElement>('[role="tree"]');
    empty?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('does not report an expansion when a key leaves it as it was', async () => {
    const onExpandedChange = vi.fn();
    render(
      <TreeView
        aria-label="Content"
        items={sampleTree()}
        onExpandedChange={onExpandedChange}
      />,
      host,
    );
    await press(itemById('b'), 'ArrowDown');
    expect(onExpandedChange).not.toHaveBeenCalled();
  });

  it('a timed buffer is still one search at exactly the timeout, and starts again after it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const items: Item[] = [
      { id: 'apple', label: 'Apple' },
      { id: 'banana', label: 'Banana' },
    ];
    render(<TreeView aria-label="Content" items={items} />, host);
    await press(itemById('apple'), 'b');
    expect(focusedId()).toBe('banana');
    vi.setSystemTime(Date.now() + 500);
    await press(itemById('banana'), 'a');
    expect(focusedId()).toBe('banana');
  });

  it('keeps the focus outside the tree when a collapse removes the row that had the focus', async () => {
    render(
      <TreeView
        aria-label="Content"
        items={sampleTree()}
        expanded={new Set(['a'])}
        onExpandedChange={vi.fn()}
      />,
      host,
    );
    itemById('a1').focus();
    const outside = document.createElement('button');
    document.body.append(outside);
    outside.focus();
    render(
      <TreeView
        aria-label="Content"
        items={sampleTree()}
        expanded={new Set()}
        onExpandedChange={vi.fn()}
      />,
      host,
    );
    await tick();
    expect(document.activeElement).toBe(outside);
    outside.remove();
  });

  it('moves focus to the nearest row that is still shown when a collapse hides the focused row', async () => {
    const tree: Item[] = [
      {
        id: 'a',
        label: 'Alpha',
        children: [
          {
            id: 'a2',
            label: 'Apricot',
            children: [{ id: 'a2x', label: 'Almond' }],
          },
        ],
      },
    ];
    render(
      <TreeView
        aria-label="Content"
        items={tree}
        expanded={new Set(['a', 'a2'])}
        onExpandedChange={vi.fn()}
      />,
      host,
    );
    itemById('a2x').focus();
    render(
      <TreeView
        aria-label="Content"
        items={tree}
        expanded={new Set()}
        onExpandedChange={vi.fn()}
      />,
      host,
    );
    await tick();
    expect(focusedId()).toBe('a');
  });

  it('shows an expandable parent with no children as one row, however it is expanded', () => {
    render(
      <TreeView
        aria-label="Content"
        items={[{ id: 'lazy', label: 'Lazy', expandable: true }]}
        expanded={new Set(['lazy'])}
        onExpandedChange={vi.fn()}
      />,
      host,
    );
    expect(treeItems().map((item) => item.dataset.treeId)).toStrictEqual([
      'lazy',
    ]);
  });
});

describe('TreeView: the tab stop on entry', () => {
  it('enters a tree opened with a selected second row on that row, not on the first', () => {
    render(
      <TreeView aria-label="Content" items={sampleTree()} selectedId="b" />,
      host,
    );
    expect(tabStops()).toStrictEqual(['b']);
  });

  it('enters at the first row when the selected row is hidden under a closed parent', () => {
    render(
      <TreeView aria-label="Content" items={sampleTree()} selectedId="a1" />,
      host,
    );
    expect(tabStops()).toStrictEqual(['a']);
  });

  it('has no tab stop for a tree with no rows', () => {
    render(<TreeView aria-label="Content" items={[]} selectedId="a" />, host);
    expect(tabStops()).toStrictEqual([]);
  });

  it('re-enters on the selected row after focus left, not on the row it left on', async () => {
    render(
      <TreeView aria-label="Content" items={sampleTree()} selectedId="c" />,
      host,
    );
    itemById('c').focus();
    await tick();
    await press(itemById('c'), 'ArrowUp');
    expect(focusedId()).toBe('b');
    expect(tabStops()).toStrictEqual(['b']);
    // Focus leaves the tree: nothing receives it.
    blurRow('b', null);
    await tick();
    expect(tabStops()).toStrictEqual(['c']);
  });

  it('keeps the tab stop on the row with focus while focus moves between rows', async () => {
    render(
      <TreeView aria-label="Content" items={sampleTree()} selectedId="a" />,
      host,
    );
    itemById('a').focus();
    await tick();
    await press(itemById('a'), 'ArrowDown');
    expect(tabStops()).toStrictEqual(['b']);
    // A blur whose focus goes to another row of the tree is not a leave.
    blurRow('b', itemById('c'));
    await tick();
    expect(tabStops()).toStrictEqual(['b']);
  });

  it('a blur to an element outside the tree hands the tab stop back to the selected row', async () => {
    render(
      <TreeView aria-label="Content" items={sampleTree()} selectedId="a" />,
      host,
    );
    const outside = document.createElement('button');
    host.append(outside);
    itemById('a').focus();
    await tick();
    await press(itemById('a'), 'End');
    expect(tabStops()).toStrictEqual(['c']);
    blurRow('c', outside);
    await tick();
    expect(tabStops()).toStrictEqual(['a']);
  });

  it('a selection changed from outside moves the tab stop while focus is outside', async () => {
    render(
      <TreeView aria-label="Content" items={sampleTree()} selectedId="a" />,
      host,
    );
    expect(tabStops()).toStrictEqual(['a']);
    render(
      <TreeView aria-label="Content" items={sampleTree()} selectedId="c" />,
      host,
    );
    await tick();
    expect(tabStops()).toStrictEqual(['c']);
    expect(host.querySelectorAll('[tabindex="0"]')).toHaveLength(1);
  });

  it('a selection changed from outside leaves the tab stop on the row that has focus', async () => {
    render(
      <TreeView aria-label="Content" items={sampleTree()} selectedId="a" />,
      host,
    );
    itemById('b').focus();
    await tick();
    render(
      <TreeView aria-label="Content" items={sampleTree()} selectedId="c" />,
      host,
    );
    await tick();
    expect(tabStops()).toStrictEqual(['b']);
    expect(itemById('c').getAttribute('aria-selected')).toBe('true');
  });
});

describe('TreeView: focus across a collapse', () => {
  it('moves focus to the parent when its child row is removed by a controlled collapse', async () => {
    const props = { 'aria-label': 'Content', items: sampleTree() };
    render(
      <TreeView
        {...props}
        expanded={new Set(['a'])}
        onExpandedChange={vi.fn()}
      />,
      host,
    );
    itemById('a1').focus();
    await tick();
    expect(focusedId()).toBe('a1');
    render(
      <TreeView
        {...props}
        expanded={new Set<string>()}
        onExpandedChange={vi.fn()}
      />,
      host,
    );
    await tick();
    expect(focusedId()).toBe('a');
    expect(tabStops()).toStrictEqual(['a']);
  });

  it('moves focus to the nearest row still shown, not to the top of the tree', async () => {
    const props = { 'aria-label': 'Content', items: sampleTree() };
    render(
      <TreeView
        {...props}
        expanded={new Set(['a', 'a2'])}
        onExpandedChange={vi.fn()}
      />,
      host,
    );
    itemById('a2x').focus();
    await tick();
    render(
      <TreeView
        {...props}
        expanded={new Set(['a'])}
        onExpandedChange={vi.fn()}
      />,
      host,
    );
    await tick();
    expect(focusedId()).toBe('a2');
  });

  it('keeps focus outside the tree where it is when a collapse removes rows', async () => {
    const props = { 'aria-label': 'Content', items: sampleTree() };
    const outside = document.createElement('button');
    host.append(outside);
    render(
      <TreeView
        {...props}
        expanded={new Set(['a'])}
        onExpandedChange={vi.fn()}
      />,
      host,
    );
    outside.focus();
    render(
      <TreeView
        {...props}
        expanded={new Set<string>()}
        onExpandedChange={vi.fn()}
      />,
      host,
    );
    await tick();
    expect(document.activeElement).toBe(outside);
  });

  it('leaves focus alone when the focused row is still shown after a render', async () => {
    render(
      <TreeView
        aria-label="Content"
        items={sampleTree()}
        defaultExpanded={new Set(['a'])}
      />,
      host,
    );
    itemById('a1').focus();
    await tick();
    render(
      <TreeView
        aria-label="Content"
        items={sampleTree()}
        defaultExpanded={new Set(['a'])}
      />,
      host,
    );
    await tick();
    expect(focusedId()).toBe('a1');
  });

  it('moves focus to the first row when the data no longer has the focused row', async () => {
    const props = { 'aria-label': 'Content' };
    render(
      <TreeView
        {...props}
        items={sampleTree()}
        defaultExpanded={new Set(['a'])}
      />,
      host,
    );
    itemById('a1').focus();
    await tick();
    render(
      <TreeView
        {...props}
        items={sampleTree().filter((item) => item.id !== 'a')}
      />,
      host,
    );
    await tick();
    expect(focusedId()).toBe('b');
  });

  it('takes no focus when the data is emptied while a row had it', async () => {
    render(
      <TreeView
        aria-label="Content"
        items={sampleTree()}
        defaultExpanded={new Set(['a'])}
      />,
      host,
    );
    itemById('a1').focus();
    await tick();
    render(<TreeView aria-label="Content" items={[]} />, host);
    await tick();
    expect(tabStops()).toStrictEqual([]);
    expect(focusedId()).toBeUndefined();
  });
});

describe('TreeView: an IME composition', () => {
  it('ignores an Enter that confirms composed text, and a letter typed while composing', async () => {
    const onSelect = vi.fn();
    render(
      <TreeView
        aria-label="Content"
        items={sampleTree()}
        onSelect={onSelect}
      />,
      host,
    );
    const composing = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
      isComposing: true,
    });
    expect(itemById('a').dispatchEvent(composing)).toBe(true);
    expect(
      itemById('a').dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'b',
          bubbles: true,
          cancelable: true,
          isComposing: true,
        }),
      ),
    ).toBe(true);
    await tick();
    expect(onSelect).not.toHaveBeenCalled();
    expect(focusedId()).toBeUndefined();
    expect(itemById('a').getAttribute('aria-expanded')).toBe('false');
  });

  it('ignores a key with the composition key code of older browsers (229)', async () => {
    const onSelect = vi.fn();
    render(
      <TreeView
        aria-label="Content"
        items={sampleTree()}
        onSelect={onSelect}
      />,
      host,
    );
    const legacy = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(legacy, 'keyCode', { value: 229 });
    expect(itemById('a').dispatchEvent(legacy)).toBe(true);
    await tick();
    expect(onSelect).not.toHaveBeenCalled();
    // The same key outside a composition selects.
    await press(itemById('a'), 'Enter');
    expect(onSelect.mock.calls).toStrictEqual([['a']]);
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

describe('TreeView actions', () => {
  it('draws the action of a row after its label, outside the label, and nothing for a row whose action is null', () => {
    render(
      <TreeView
        aria-label="Tree"
        items={sampleTree()}
        renderAction={(item) =>
          item.id === 'b' ? <button type="button">Go {item.id}</button> : null
        }
      />,
      host,
    );
    const row = must(itemById('b').querySelector('.tree-row'));
    expect([...row.children].map((child) => child.className)).toEqual([
      'tree-toggle is-leaf',
      'tree-label',
      '',
    ]);
    expect(row.lastElementChild?.textContent).toBe('Go b');
    expect(host.querySelectorAll('button')).toHaveLength(1);
  });
});
