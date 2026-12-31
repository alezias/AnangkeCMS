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
});
