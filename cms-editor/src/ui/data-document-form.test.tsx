// @vitest-environment happy-dom
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { render } from 'preact';
import { describe, expect, it } from 'vitest';
import type { FetchLike } from '../api/api.ts';
import { createDocumentSession } from '../model/document-session.ts';
import { createDraftStore } from '../model/draft-store.ts';
import { en } from '../strings/en.ts';
import { DocumentForm } from './document-form.tsx';
import type { FieldServices } from './fields/field-props.ts';

// The data documents of the sample site (no schema entry; copied to cms-server/test/fixtures/data-config, as Stryker's sandbox
// leaves the sample out) open as typed forms. Read by a relative path: the editor never imports another package's files.
// editor never imports another package's files.
const CONFIG = path.resolve(
  import.meta.dirname,
  '../../../cms-server/test/fixtures/data-config',
);

const failure = {
  ok: false as const,
  failure: { kind: 'network' as const, status: 0, text: 'no server' },
};
const services: FieldServices = {
  uploadImage: () => Promise.resolve(failure),
  listPublicImages: () => Promise.reject(new Error('not used')),
  listCollection: () => Promise.resolve(failure),
};

/** The form of a sample data document, opened through a session that serves the file's own value. */
async function formOf(name: string, schemaless: unknown[] = []) {
  const value: unknown = JSON.parse(
    await readFile(path.join(CONFIG, name), 'utf8'),
  );
  return formFor(name, value, schemaless);
}

/** The form of a data document that holds this value, with a restored draft when one is given. */
async function formFor(
  name: string,
  value: unknown,
  schemaless: unknown[] = [],
  draft?: unknown,
) {
  const key = `data:src/config/${name}`;
  const fetchImpl: FetchLike = async (url) =>
    url === '/api/schema'
      ? Response.json({ collections: schemaless })
      : Response.json({
          key,
          format: 'json',
          editable: true,
          revision: 'r1',
          buildTime: false,
          value,
        });
  const session = createDocumentSession({
    fetchImpl,
    store: createDraftStore(),
    changed: () => undefined,
    ...(draft === undefined
      ? {}
      : { storedDraft: () => ({ baseRevision: 'r1', value: draft }) }),
  });
  await session.open(key);
  const root = document.createElement('div');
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
  return { root, session, original: value };
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

function typeInto(control: Element, text: string) {
  (control as HTMLInputElement).value = text;
  control.dispatchEvent(new Event('input'));
}

/** The fieldset of a list, by its legend. */
function listOf(root: HTMLElement, legend: string, nth = 0): HTMLElement {
  const found = [...root.querySelectorAll<HTMLElement>('fieldset')].filter(
    (item) => item.querySelector(':scope > legend')?.textContent === legend,
  )[nth];
  if (found === undefined) throw new Error(`no list ${legend}`);
  return found;
}

function buttonsOf(parent: HTMLElement, name: string): HTMLButtonElement[] {
  return [...parent.querySelectorAll('button')].filter(
    (button) => button.textContent === name,
  );
}

describe('DocumentForm: a data document with no schema entry', () => {
  it.each(['config.json', 'menu.json', 'social.json', 'theme.json'])(
    'opens %s as typed fields, with no json box, and leaves its value as it was read',
    async (name) => {
      const { root, session, original } = await formOf(name);
      expect(root.querySelector('textarea.json')).toBeNull();
      expect(root.querySelectorAll('input').length).toBeGreaterThan(0);
      expect(session.value.value).toStrictEqual(original);
    },
  );

  it('edits one nested menu item and changes only that value', async () => {
    const { root, session, original } = await formOf('menu.json');
    const footer = listOf(root, 'Footer');
    const inputs = footer.querySelectorAll('input');
    // The first row's name, then the first text of its menu.
    expect((inputs[0] as HTMLInputElement).value).toBe('Company');
    const pricing = [...inputs].find(
      (input) => (input as HTMLInputElement).value === 'Quick Start',
    );
    if (pricing === undefined) throw new Error('item missing');
    typeInto(pricing, 'Start here');
    await settled();
    const expected = structuredClone(original) as {
      footer: { menu: { text: string }[] }[];
    };
    const row = expected.footer[0]?.menu[1];
    if (row === undefined) throw new Error('fixture changed');
    row.text = 'Start here';
    expect(session.value.value).toStrictEqual(expected);
  });

  it('draws the lists of menu.json as closed rows named by the first text of each item, a list inside a row too', async () => {
    const { root } = await formOf('menu.json');
    const rowsIn = (list: HTMLElement) => [
      ...list.querySelectorAll<HTMLElement>(':scope > .list-rows > .list-row'),
    ];
    const titles = (rows: HTMLElement[]) =>
      rows.map((row) => row.querySelector('.row-title')?.textContent);
    const main = rowsIn(listOf(root, 'Main'));
    expect(titles(main)).toStrictEqual([
      'Home',
      'Blog',
      'Pricing',
      'Contact',
      'FAQ',
      'Elements',
    ]);
    expect(
      main.map((row) =>
        row.querySelector(':scope > .row-body')?.hasAttribute('hidden'),
      ),
    ).toStrictEqual([true, true, true, true, true, true]);
    const company = rowsIn(listOf(root, 'Footer'))[0] as HTMLElement;
    expect(company.querySelector('.row-title')?.textContent).toBe('Company');
    expect(titles(rowsIn(listOf(company, 'Menu')))).toStrictEqual([
      'Pricing',
      'Quick Start',
    ]);
  });

  it('adds a main menu item with an empty value of each field, edits it and removes it', async () => {
    const { root, session, original } = await formOf('menu.json');
    const main = listOf(root, 'Main');
    buttonsOf(main, 'Add to Main')[0]?.click();
    await settled();
    const value = session.value.value as { main: unknown[] };
    expect(value.main).toHaveLength(7);
    expect(value.main[6]).toStrictEqual({ name: '', url: '' });
    const inputs = listOf(root, 'Main').querySelectorAll('input');
    typeInto(inputs[12] as Element, 'Docs');
    typeInto(inputs[13] as Element, '/docs');
    await settled();
    expect((session.value.value as { main: unknown[] }).main[6]).toStrictEqual({
      name: 'Docs',
      url: '/docs',
    });
    buttonsOf(listOf(root, 'Main'), 'Remove')[6]?.click();
    await settled();
    expect(session.value.value).toStrictEqual(original);
  });

  it('adds and removes an item of a footer menu, a list inside the items of a list', async () => {
    const { root, session } = await formOf('menu.json');
    const footer = listOf(root, 'Footer');
    const menu = listOf(footer, 'Menu');
    buttonsOf(menu, 'Add to Menu')[0]?.click();
    await settled();
    const rows = (session.value.value as { footer: { menu: unknown[] }[] })
      .footer;
    expect(rows[0]?.menu).toHaveLength(3);
    expect(rows[0]?.menu[2]).toStrictEqual({ text: '', url: '' });
    expect(rows[1]?.menu).toHaveLength(3);
    buttonsOf(listOf(listOf(root, 'Footer'), 'Menu'), 'Remove')[2]?.click();
    await settled();
    const after = (session.value.value as { footer: { menu: unknown[] }[] })
      .footer;
    expect(after[0]?.menu).toHaveLength(2);
  });

  it('keeps the colors and fonts of theme.json strings when they are edited', async () => {
    const { root, session, original } = await formOf('theme.json');
    const base = [...root.querySelectorAll('input')].find(
      (input) => input.value === '16',
    );
    if (base === undefined) throw new Error('font size missing');
    expect(base.type).toBe('text');
    typeInto(base, '18');
    await settled();
    const expected = structuredClone(original) as {
      fonts: { font_size: { base: string } };
    };
    expected.fonts.font_size.base = '18';
    expect(session.value.value).toStrictEqual(expected);
    for (const input of root.querySelectorAll('input'))
      expect(input.type).toBe('text');
  });

  it('writes a number of config.json as a number and the first boolean as a boolean', async () => {
    const { root, session, original } = await formOf('config.json');
    const number = root.querySelector<HTMLInputElement>(
      'input[inputmode="decimal"]',
    );
    if (number === null) throw new Error('number missing');
    number.value = '6';
    number.dispatchEvent(new Event('input'));
    const box = root.querySelector<HTMLInputElement>('input[type="checkbox"]');
    if (box === null) throw new Error('checkbox missing');
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    await settled();
    const value = session.value.value as {
      settings: { pagination: unknown };
      site: { trailing_slash: unknown };
    };
    expect(value.settings.pagination).toBe(6);
    expect(value.site.trailing_slash).toBe(true);
    expect(original).not.toStrictEqual(value);
  });
});

describe('DocumentForm: data documents', () => {
  it('keeps the number when its input is cleared, in a field and in a list row', async () => {
    const { root, session } = await formFor('x.json', {
      pagination: 4,
      sizes: [1, 2],
    });
    const inputs = [
      ...root.querySelectorAll<HTMLInputElement>('input[inputmode="decimal"]'),
    ];
    expect(inputs).toHaveLength(3);
    for (const input of inputs) {
      input.value = '';
      input.dispatchEvent(new Event('input'));
    }
    await settled();
    expect(session.value.value).toStrictEqual({
      pagination: 4,
      sizes: [1, 2],
    });
    const first = inputs[0];
    if (first === undefined) throw new Error('input missing');
    first.value = '7';
    first.dispatchEvent(new Event('input'));
    await settled();
    expect((session.value.value as { pagination: unknown }).pagination).toBe(7);
  });

  it('shows a restored draft value of another kind as json, and keeps it through an unrelated edit', async () => {
    const { root, session } = await formFor(
      'x.json',
      { site: 'x', title: 'a', box: { a: 'b' } },
      [],
      { site: 5, title: 'a', box: 'gone' },
    );
    const areas = [...root.querySelectorAll('textarea')].map((a) => a.value);
    expect(areas).toStrictEqual(['5', '"gone"']);
    const title = [...root.querySelectorAll('input')].find(
      (input) => input.value === 'a',
    );
    if (title === undefined) throw new Error('title missing');
    typeInto(title, 'b');
    await settled();
    expect(session.value.value).toStrictEqual({
      site: 5,
      title: 'b',
      box: 'gone',
    });
  });

  it('adds a row without the keys the form refuses', async () => {
    const value = JSON.parse(
      '{"rows":[{"name":"a","constructor":"c"},{"name":"b"}]}',
    );
    const { root, session } = await formFor('x.json', value);
    buttonsOf(listOf(root, 'Rows'), 'Add to Rows')[0]?.click();
    await settled();
    const rows = (session.value.value as { rows: object[] }).rows;
    expect(rows).toHaveLength(3);
    expect(Object.keys(rows[2] ?? {})).toStrictEqual(['name']);
    expect(Object.keys(rows[0] ?? {})).toStrictEqual(['name', 'constructor']);
  });

  it('gives a top-level key with a hyphen and a nested key its own control', async () => {
    const { root } = await formFor('x.json', {
      'seo-title': 'top',
      seo: { title: 'nested' },
    });
    const ids = [...root.querySelectorAll('input')].map((input) => input.id);
    expect(new Set(ids).size).toBe(2);
    for (const label of root.querySelectorAll('label')) {
      const target = root.querySelector(`[id="${label.htmlFor}"]`);
      expect(target).not.toBeNull();
    }
    const nested = [...root.querySelectorAll('label')].find(
      (label) =>
        (root.querySelector(`[id="${label.htmlFor}"]`) as HTMLInputElement)
          .value === 'nested',
    );
    expect(nested?.textContent).toContain('Title');
  });
});
