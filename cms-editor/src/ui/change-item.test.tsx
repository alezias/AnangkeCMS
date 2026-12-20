// @vitest-environment happy-dom
import type { ChangedDocument } from 'cms-contract';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { en } from '../strings/en.ts';
import { es } from '../strings/es.ts';
import type { Strings } from '../strings/strings.ts';
import { ChangeItem, SavedChanges } from './change-item.tsx';

function text(nameOf?: (key: string) => string | undefined): string | null {
  const root = document.createElement('div');
  render(
    <ChangeItem
      change={{ key: 'blog/a', status: 'modified', baseRevision: 'r' }}
      nameOf={nameOf}
      strings={en}
    />,
    root,
  );
  return root.querySelector('li')?.textContent ?? null;
}

describe('ChangeItem', () => {
  it('names the document and says what happened to it', () => {
    expect(text(() => 'First post')).toBe(
      `First post: ${en.changeStates.modified}`,
    );
  });

  it('uses the key while the name is not known, or when it is given no names', () => {
    expect(text(() => undefined)).toBe(`blog/a: ${en.changeStates.modified}`);
    expect(text()).toBe(`blog/a: ${en.changeStates.modified}`);
  });
});

const CHANGES: readonly ChangedDocument[] = [
  { key: 'blog/a', status: 'modified', baseRevision: 'r' },
  { key: 'blog/b', status: 'created', baseRevision: null },
];

const roots: HTMLElement[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    render(null, root);
    root.remove();
  }
});

function chipOf(
  changes: readonly ChangedDocument[],
  strings: Strings = en,
): {
  readonly root: HTMLElement;
  readonly draw: (next: readonly ChangedDocument[]) => Promise<void>;
} {
  const root = document.createElement('div');
  document.body.append(root);
  roots.push(root);
  const draw = (next: readonly ChangedDocument[]) =>
    act(() => {
      render(
        <>
          <button type="button" id="outside">
            outside
          </button>
          <SavedChanges changes={next} strings={strings} />
        </>,
        root,
      );
    });
  void draw(changes);
  return { root, draw };
}

const chipButton = (root: HTMLElement) =>
  root.querySelector<HTMLButtonElement>('button.saved-chip');
const listOf = (root: HTMLElement) =>
  root.querySelector<HTMLElement>('#saved-changes-list');

describe('SavedChanges', () => {
  it('shows nothing when nothing is saved', () => {
    const { root } = chipOf([]);
    expect(root.querySelector('.saved-changes')).toBeNull();
  });

  it('says how many documents are saved and not published, in each language', () => {
    expect(chipButton(chipOf(CHANGES).root)?.textContent).toBe(
      '2 saved, not published',
    );
    expect(chipButton(chipOf(CHANGES.slice(0, 1), es).root)?.textContent).toBe(
      '1 guardado, sin publicar',
    );
  });

  it('is a button with aria-expanded that starts closed, with the list hidden', () => {
    const { root } = chipOf(CHANGES);
    const chip = chipButton(root);
    expect(chip?.tagName).toBe('BUTTON');
    expect(chip?.getAttribute('type')).toBe('button');
    expect(chip?.getAttribute('aria-expanded')).toBe('false');
    expect(chip?.getAttribute('aria-controls')).toBe('saved-changes-list');
    expect(listOf(root)?.hasAttribute('hidden')).toBe(true);
  });

  it('opens and closes the list when the chip is pressed, and the list names the chip', async () => {
    const { root } = chipOf(CHANGES);
    await act(() => chipButton(root)?.click());
    expect(chipButton(root)?.getAttribute('aria-expanded')).toBe('true');
    expect(listOf(root)?.hasAttribute('hidden')).toBe(false);
    expect(listOf(root)?.getAttribute('aria-labelledby')).toBe(
      chipButton(root)?.id,
    );
    expect(
      [...(listOf(root)?.querySelectorAll('li') ?? [])].map(
        (item) => item.textContent,
      ),
    ).toStrictEqual([
      `blog/a: ${en.changeStates.modified}`,
      `blog/b: ${en.changeStates.created}`,
    ]);
    await act(() => chipButton(root)?.click());
    expect(chipButton(root)?.getAttribute('aria-expanded')).toBe('false');
    expect(listOf(root)?.hasAttribute('hidden')).toBe(true);
  });

  it('closes on Escape from the list and gives the focus back to the chip', async () => {
    const { root } = chipOf(CHANGES);
    await act(() => chipButton(root)?.click());
    const list = listOf(root);
    document.getElementById('outside')?.focus();
    const escapeKey = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    await act(() => {
      list?.dispatchEvent(escapeKey);
    });
    expect(escapeKey.defaultPrevented).toBe(true);
    expect(chipButton(root)?.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(chipButton(root));
  });

  it('takes an Escape pressed as soon as the open list is drawn, before any passive effect has run', async () => {
    const { root } = chipOf(CHANGES);
    // No act: its flush would run the passive effects first. Two microtasks draw the open list and run its layout effects.
    chipButton(root)?.click();
    await Promise.resolve();
    await Promise.resolve();
    expect(chipButton(root)?.getAttribute('aria-expanded')).toBe('true');
    const key = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    chipButton(root)?.dispatchEvent(key);
    await Promise.resolve();
    await Promise.resolve();
    expect(key.defaultPrevented).toBe(true);
    expect(chipButton(root)?.getAttribute('aria-expanded')).toBe('false');
  });

  it('leaves the focus and the key alone when Escape comes with the list closed, and for other keys', async () => {
    const { root } = chipOf(CHANGES);
    document.getElementById('outside')?.focus();
    const key = (name: string) =>
      new KeyboardEvent('keydown', {
        key: name,
        bubbles: true,
        cancelable: true,
      });
    const closed = key('Escape');
    await act(() => {
      chipButton(root)?.dispatchEvent(closed);
    });
    expect(closed.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(document.getElementById('outside'));
    await act(() => chipButton(root)?.click());
    const other = key('a');
    await act(() => {
      chipButton(root)?.dispatchEvent(other);
    });
    expect(chipButton(root)?.getAttribute('aria-expanded')).toBe('true');
  });

  it('closes when a press lands outside, and stays open for a press inside', async () => {
    const { root } = chipOf(CHANGES);
    await act(() => chipButton(root)?.click());
    await act(() => {
      listOf(root)?.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(chipButton(root)?.getAttribute('aria-expanded')).toBe('true');
    await act(() => {
      document
        .getElementById('outside')
        ?.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    expect(chipButton(root)?.getAttribute('aria-expanded')).toBe('false');
  });

  it('closes when the focus moves out of the chip and its list, and not while it stays in', async () => {
    const { root } = chipOf(CHANGES);
    await act(() => chipButton(root)?.click());
    const leave = (to: Element | null) =>
      act(() => {
        chipButton(root)?.dispatchEvent(
          new FocusEvent('focusout', { bubbles: true, relatedTarget: to }),
        );
      });
    await leave(listOf(root));
    expect(chipButton(root)?.getAttribute('aria-expanded')).toBe('true');
    await leave(null);
    expect(chipButton(root)?.getAttribute('aria-expanded')).toBe('true');
    await leave(document.getElementById('outside'));
    expect(chipButton(root)?.getAttribute('aria-expanded')).toBe('false');
  });

  it('disappears when nothing is saved any more, and comes back closed', async () => {
    const { root, draw } = chipOf(CHANGES);
    await act(() => chipButton(root)?.click());
    await draw([]);
    expect(root.querySelector('.saved-changes')).toBeNull();
    await draw(CHANGES);
    expect(chipButton(root)?.getAttribute('aria-expanded')).toBe('false');
  });
});
