// @vitest-environment happy-dom
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ItemBubble, type ItemQuestion } from './item-bubble.tsx';

const roots: HTMLElement[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) {
    render(null, root);
    root.remove();
  }
  for (const node of [...document.body.children]) node.remove();
});

const tick = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 0));

/** A bubble drawn after a button that had the focus, as the preview frame has it after a click. */
async function mount() {
  const opener = document.createElement('button');
  const root = document.createElement('div');
  document.body.append(opener, root);
  opener.focus();
  roots.push(root);
  const question: ItemQuestion = {
    x: 10,
    y: 20,
    id: 1,
    title: 'Mint tea',
    kind: 'Product',
    edit: { label: 'Edit', hint: 'Everywhere', run: vi.fn() },
    change: { label: 'Change', hint: 'Here', run: vi.fn() },
    close: vi.fn(),
  };
  await act(async () => {
    render(
      <ItemBubble
        question={question}
        point={{ x: 100, y: 40 }}
        box={{ width: 800, height: 600 }}
      />,
      root,
    );
  });
  const dialog = root.querySelector<HTMLElement>('[role="dialog"]');
  if (dialog === null) throw new Error('no dialog');
  return {
    opener,
    root,
    dialog,
    question,
    buttons: [...root.querySelectorAll('button')],
  };
}

const textOf = (id: string | null | undefined): string | null | undefined =>
  id === null || id === undefined
    ? undefined
    : document.getElementById(id)?.textContent;

const press = (key: string): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
  });
  document.activeElement?.dispatchEvent(event);
  return event;
};

describe('ItemBubble', () => {
  it('is a dialog named by the item and its kind, with two buttons named and described by their texts', async () => {
    const { dialog, buttons } = await mount();
    expect(textOf(dialog.getAttribute('aria-labelledby'))).toBe(
      'Mint tea · Product',
    );
    expect(
      buttons.map((button) => [
        textOf(button.getAttribute('aria-labelledby')),
        textOf(button.getAttribute('aria-describedby')),
        button.type,
        button.querySelector('path')?.getAttribute('d')?.slice(0, 5),
      ]),
    ).toStrictEqual([
      ['Edit', 'Everywhere', 'button', 'M4 20'],
      ['Change', 'Here', 'button', 'M4 8h'],
    ]);
  });

  it('takes the focus on its first choice and sits under the click', async () => {
    const { buttons, dialog } = await mount();
    expect(document.activeElement).toBe(buttons[0]);
    expect(dialog.style.left).toBe('86px');
    expect(dialog.style.top).toBe('52px');
    expect(dialog.dataset.side).toBe('below');
  });

  it('runs the choice pressed', async () => {
    const { buttons, question } = await mount();
    buttons[1]?.click();
    expect(question.change.run).toHaveBeenCalledTimes(1);
    expect(question.edit.run).not.toHaveBeenCalled();
    buttons[0]?.click();
    expect(question.edit.run).toHaveBeenCalledTimes(1);
  });

  it('closes on Escape and gives the focus back, and leaves other keys alone', async () => {
    const { opener, question } = await mount();
    expect(press('a').defaultPrevented).toBe(false);
    expect(question.close).not.toHaveBeenCalled();
    expect(press('Escape').defaultPrevented).toBe(true);
    expect(question.close).toHaveBeenCalled();
    expect(document.activeElement).toBe(opener);
  });

  it('closes on a press elsewhere and not on one inside it', async () => {
    const { opener, buttons, question } = await mount();
    buttons[1]?.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(question.close).not.toHaveBeenCalled();
    opener.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(question.close).toHaveBeenCalledTimes(1);
  });

  it('closes when the focus leaves it, not while it moves inside', async () => {
    const { opener, buttons, dialog, question } = await mount();
    buttons[1]?.focus();
    await tick();
    dialog.focus();
    await tick();
    expect(question.close).not.toHaveBeenCalled();
    opener.focus();
    await tick();
    expect(question.close).toHaveBeenCalledTimes(1);
  });

  it('can take the focus itself, out of the Tab order, for a press on its title', async () => {
    const { dialog } = await mount();
    expect(dialog.getAttribute('tabindex')).toBe('-1');
  });

  it('closes when the focus goes into the preview frame, which names no element', async () => {
    const { buttons, question } = await mount();
    const frame = document.createElement('div');
    vi.spyOn(document, 'activeElement', 'get').mockReturnValue(frame);
    buttons[0]?.dispatchEvent(
      new FocusEvent('focusout', { bubbles: true, relatedTarget: null }),
    );
    await tick();
    expect(question.close).toHaveBeenCalledTimes(1);
  });

  it('stays while the window loses the focus, which stays on its choice', async () => {
    const { buttons, question } = await mount();
    buttons[0]?.dispatchEvent(
      new FocusEvent('focusout', { bubbles: true, relatedTarget: null }),
    );
    await tick();
    expect(question.close).not.toHaveBeenCalled();
  });

  it('asks nothing of a focus that left as it was taken away', async () => {
    const { opener, root, question } = await mount();
    opener.focus();
    await act(async () => render(null, root));
    await tick();
    expect(question.close).not.toHaveBeenCalled();
  });

  it('stops listening once it is gone', async () => {
    const { opener, root, question } = await mount();
    await act(async () => render(null, root));
    opener.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    press('Escape');
    expect(question.close).not.toHaveBeenCalled();
  });
});
