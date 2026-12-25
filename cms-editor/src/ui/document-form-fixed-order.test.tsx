// @vitest-environment happy-dom
// A set that looks like a list says "Fixed order" where a list has its buttons, with the longer text on hover: in a
// group's heading, or above the fields of a list row. No other group says it.
import { render } from 'preact';
import { describe, expect, it, vi } from 'vitest';
import { createDocumentSession } from '../model/document-session.ts';
import { createDraftStore } from '../model/draft-store.ts';
import { en } from '../strings/en.ts';
import { DocumentForm } from './document-form.tsx';
import type { FieldServices } from './fields/field-props.ts';

const object = (properties: Record<string, unknown>) => ({
  type: 'object',
  properties,
});
const card = object({ title: { type: 'string' } });
const set = object({ whatsapp: card, phone: card, address: card });
const part = { title: 'A' };
const value = { whatsapp: part, phone: part, address: part };

async function formOf(): Promise<HTMLElement> {
  const session = createDocumentSession({
    fetchImpl: async (url) =>
      Response.json(
        url === '/api/schema'
          ? {
              collections: [
                {
                  name: 'pages',
                  schema: object({
                    cards: set,
                    rows: { type: 'array', items: set },
                    buttons: object({ main: card, other: card }),
                  }),
                },
              ],
            }
          : {
              key: 'pages/home',
              format: 'json',
              editable: true,
              revision: 'r1',
              buildTime: false,
              value: {
                cards: value,
                rows: [value],
                buttons: { main: part, other: part },
              },
            },
      ),
    store: createDraftStore(),
    changed: vi.fn(),
  });
  await session.open('pages/home');
  const root = document.createElement('div');
  const failure = {
    ok: false as const,
    failure: { kind: 'network' as const, status: 0, text: 'no server' },
  };
  const services: FieldServices = {
    uploadImage: () => Promise.resolve(failure),
    listPublicImages: () => Promise.reject(new Error('not used')),
    listCollection: () => Promise.resolve(failure),
  };
  render(
    <DocumentForm
      session={session}
      errors={[]}
      previewOrigin={undefined}
      services={services}
      strings={en}
    />,
    root,
  );
  return root;
}

const textOf = (root: HTMLElement, id: string | null | undefined) =>
  root.querySelector(`[id="${id}"]`)?.textContent;

describe('DocumentForm: a set that looks like a list', () => {
  it('says Fixed order in the set’s heading, and nowhere for another group', async () => {
    const root = await formOf();
    const marks = [...root.querySelectorAll('.fixed-order')];
    expect(marks.map((mark) => mark.firstChild?.nodeName)).toStrictEqual([
      'svg',
      'svg',
    ]);
    expect(marks.map((mark) => mark.textContent)).toStrictEqual([
      `Fixed order${en.fixedOrderHint}`,
      `Fixed order${en.fixedOrderHint}`,
    ]);
    const [heading] = marks;
    const summary = heading?.parentElement;
    expect(summary?.tagName).toBe('SUMMARY');
    expect(summary?.parentElement?.getAttribute('data-path')).toBe('["cards"]');
    expect(heading?.querySelector('span')?.textContent).toBe(
      "The site decides which ones appear here and in what order. To change that, ask the site's developer.",
    );
    expect(textOf(root, summary?.getAttribute('aria-describedby'))).toBe(
      en.fixedOrderHint,
    );
    // The heading takes the focus, so the words inside it do not.
    expect(heading?.getAttribute('tabindex')).toBeNull();
    expect(heading?.getAttribute('aria-describedby')).toBeNull();
    expect(root.querySelectorAll('summary[aria-describedby]')).toHaveLength(1);
  });

  it('says it above the fields of a list row, where the words take the focus', async () => {
    const root = await formOf();
    const mark = [...root.querySelectorAll('.fixed-order')][1];
    expect(mark?.closest('.list-row')).not.toBeNull();
    expect(mark?.getAttribute('tabindex')).toBe('0');
    expect(textOf(root, mark?.getAttribute('aria-describedby'))).toBe(
      en.fixedOrderHint,
    );
  });
});
