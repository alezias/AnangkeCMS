// @vitest-environment happy-dom
// A blocked list (a read-only document, or a refused key) disables every control in its rows through the row body's fieldset,
// also a control of a widget that ignores its own `disabled` prop.
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FetchLike } from '../api/api.ts';
import { createDocumentSession } from '../model/document-session.ts';
import { createDraftStore } from '../model/draft-store.ts';
import { en } from '../strings/en.ts';
import { DocumentForm } from './document-form.tsx';
import type { FieldServices } from './fields/field-props.ts';

// The text widget is a stub that never reads `disabled`: its input is enabled unless a fieldset above it is disabled.
vi.mock('./fields/scalar-fields.tsx', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('./fields/scalar-fields.tsx')>();
  return {
    ...actual,
    TextLineField: (props: { id: string; value: unknown }) => (
      <input id={props.id} class="stub" value={String(props.value ?? '')} />
    ),
  };
});

const SERVICES: FieldServices = {
  uploadImage: () => Promise.reject(new Error('not used')),
  listPublicImages: () => Promise.reject(new Error('not used')),
  listCollection: () => Promise.reject(new Error('not used')),
};

const SCHEMA = {
  type: 'object',
  properties: {
    cards: {
      type: 'array',
      items: { type: 'object', properties: { title: { type: 'string' } } },
    },
  },
};

function fetchOf(readOnly: boolean): FetchLike {
  return async (url) =>
    url === '/api/schema'
      ? Response.json({
          collections: [
            {
              name: 'pages',
              schema: SCHEMA,
              ...(readOnly ? { readOnly } : {}),
            },
          ],
        })
      : Response.json({
          key: 'pages/one',
          file: 'src/content/pages/one.json',
          format: 'json',
          editable: true,
          buildTime: false,
          revision: 'r1',
          value: { cards: [{ title: 'One' }, { title: 'Two' }] },
        });
}

const roots: HTMLElement[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    render(null, root);
    root.remove();
  }
});

async function formOf(readOnly: boolean): Promise<HTMLElement> {
  const session = createDocumentSession({
    fetchImpl: fetchOf(readOnly),
    store: createDraftStore(),
    changed: vi.fn(),
  });
  await session.open('pages/one');
  const root = document.createElement('div');
  document.body.append(root);
  roots.push(root);
  await act(() => {
    render(
      <DocumentForm
        session={session}
        errors={[]}
        previewOrigin={undefined}
        services={SERVICES}
        strings={en}
      />,
      root,
    );
  });
  return root;
}

/** The nearest fieldset above a control: the browser disables a control inside one that is disabled (happy-dom does not). */
function fieldsetOf(control: Element | null): HTMLFieldSetElement | null {
  return control?.closest('fieldset') ?? null;
}

describe('a row body in a blocked list', () => {
  it('is a disabled fieldset around the control of a widget that ignores `disabled`, in a read-only document', async () => {
    const root = await formOf(true);
    const bodies = [...root.querySelectorAll<HTMLElement>('.row-body')];
    expect(bodies).toHaveLength(2);
    for (const body of bodies) {
      expect(body.tagName).toBe('FIELDSET');
      expect((body as HTMLFieldSetElement).disabled).toBe(true);
      const stub = body.querySelector('input.stub');
      // The widget left its own input enabled; the body's fieldset is the nearest one above it, and it is disabled.
      expect((stub as HTMLInputElement).disabled).toBe(false);
      expect(fieldsetOf(stub)).toBe(body);
    }
  });

  it('keeps the body enabled in an editable document, and the toggle usable in both', async () => {
    const editable = await formOf(false);
    for (const body of editable.querySelectorAll<HTMLFieldSetElement>(
      '.row-body',
    )) {
      expect(body.disabled).toBe(false);
      expect(fieldsetOf(body.querySelector('input.stub'))).toBe(body);
    }
    const locked = await formOf(true);
    for (const toggle of locked.querySelectorAll<HTMLButtonElement>(
      '.row-toggle',
    )) {
      expect(toggle.disabled).toBe(false);
      expect(toggle.closest('fieldset[disabled]')).toBeNull();
    }
  });

  it('keeps the closed body in the page, hidden', async () => {
    const root = await formOf(true);
    for (const body of root.querySelectorAll<HTMLElement>('.row-body'))
      expect(body.hidden).toBe(true);
  });
});
