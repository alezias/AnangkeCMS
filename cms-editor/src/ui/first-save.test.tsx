// @vitest-environment happy-dom
import { signal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { es } from '../strings/es.ts';
import { FirstSave } from './first-save.tsx';

describe('FirstSave', () => {
  it('shows while there is a typed name, and leaves a focus elsewhere where it is', async () => {
    const typed = signal<string | undefined>('Primavera');
    const save = { canSave: signal(true), save: vi.fn() };
    const root = document.body.appendChild(document.createElement('div'));
    const other = document.body.appendChild(document.createElement('input'));
    await act(() =>
      render(
        <FirstSave typed={typed} save={save} saving={false} strings={es} />,
        root,
      ),
    );
    expect(root.textContent).toBe('Falta guardarGuardar');
    other.focus();
    await act(() => {
      typed.value = undefined;
    });
    expect(root.textContent).toBe('');
    expect(document.activeElement).toBe(other);
  });

  /** The line in a form with its heading, and what takes it away. */
  const inForm = async () => {
    const typed = signal<string | undefined>('Primavera');
    const save = { canSave: signal(true), save: vi.fn() };
    document.body.innerHTML =
      '<section class="form"><h2 data-document-heading tabindex="-1"></h2><div></div></section><input>';
    const root = document.querySelector('section.form > div') as HTMLElement;
    await act(() =>
      render(
        <FirstSave typed={typed} save={save} saving={false} strings={es} />,
        root,
      ),
    );
    const heading = document.querySelector('h2') as HTMLElement;
    return {
      button: root.querySelector('button') as HTMLButtonElement,
      elsewhere: document.querySelector('input') as HTMLInputElement,
      focus: vi.spyOn(heading, 'focus'),
      go: () =>
        act(() => {
          typed.value = undefined;
        }),
    };
  };

  it("gives its button's focus to the heading, without a scroll", async () => {
    const { button, focus, go } = await inForm();
    button.focus();
    await go();
    expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
  });

  it('leaves the heading alone when the focus is not on its button', async () => {
    const { elsewhere, focus, go } = await inForm();
    elsewhere.focus();
    await go();
    expect(focus).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(elsewhere);
  });
});
