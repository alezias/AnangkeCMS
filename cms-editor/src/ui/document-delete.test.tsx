// @vitest-environment happy-dom
import { render } from 'preact';
import { describe, expect, it, vi } from 'vitest';
import { en } from '../strings/en.ts';
import { DocumentDelete } from './document-delete.tsx';

function mount(nameOf?: (key: string) => string | undefined) {
  const onRemove = vi.fn();
  const root = document.createElement('div');
  render(
    <DocumentDelete
      documentKey="blog/a"
      nameOf={nameOf}
      onRemove={onRemove}
      strings={en}
    />,
    root,
  );
  const buttons = () =>
    [...root.querySelectorAll('button')].map((button) => button.textContent);
  const classes = () =>
    [...root.querySelectorAll('button')].map((button) => button.className);
  const click = (text: string) =>
    [...root.querySelectorAll('button')]
      .find((button) => button.textContent === text)
      ?.click();
  return { root, onRemove, buttons, classes, click };
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('DocumentDelete', () => {
  it('draws Delete as red text, and the confirmed Delete as the one filled red call to action next to a Cancel of its size', async () => {
    const { classes, click } = mount();
    expect(classes()).toEqual(['btn-danger-text']);
    click(en.deleteDocument);
    await settled();
    expect(classes()).toEqual(['btn-cta btn-danger-filled', 'btn-cta']);
  });

  it('shows only Delete until it is pressed, then the confirmation with its two buttons', async () => {
    const { root, buttons, click, onRemove } = mount();
    expect(buttons()).toEqual([en.deleteDocument]);
    expect(root.querySelector('p')).toBeNull();
    click(en.deleteDocument);
    await settled();
    expect(buttons()).toEqual([en.confirmDeleteAction, en.cancel]);
    expect(root.querySelector('p')?.getAttribute('role')).toBe('alert');
    expect(onRemove).not.toHaveBeenCalled();
  });

  it('names the document by its readable name, or by its key while it has none', async () => {
    const named = mount((key) => (key === 'blog/a' ? 'A post' : undefined));
    named.click(en.deleteDocument);
    await settled();
    expect(named.root.querySelector('p')?.textContent).toBe(
      en.confirmDelete('A post'),
    );
    const unnamed = mount(() => undefined);
    unnamed.click(en.deleteDocument);
    await settled();
    expect(unnamed.root.querySelector('p')?.textContent).toBe(
      en.confirmDelete('blog/a'),
    );
  });

  it('removes the document on confirm, and goes back to Delete on cancel without removing', async () => {
    const confirmed = mount();
    confirmed.click(en.deleteDocument);
    await settled();
    confirmed.click(en.confirmDeleteAction);
    expect(confirmed.onRemove).toHaveBeenCalledTimes(1);
    expect(confirmed.onRemove).toHaveBeenCalledWith('blog/a');
    const cancelled = mount();
    cancelled.click(en.deleteDocument);
    await settled();
    cancelled.click(en.cancel);
    await settled();
    expect(cancelled.buttons()).toEqual([en.deleteDocument]);
    expect(cancelled.onRemove).not.toHaveBeenCalled();
  });
});
