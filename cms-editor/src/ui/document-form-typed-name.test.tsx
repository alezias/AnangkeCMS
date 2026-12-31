// @vitest-environment happy-dom
// A document that was never saved is named as its title is typed, in the heading and on Delete. From its first Save on,
// both take the saved name, as for any other document.
import { signal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { FetchLike } from '../api/api.ts';
import { createDocumentSession } from '../model/document-session.ts';
import { createDraftStore } from '../model/draft-store.ts';
import { en } from '../strings/en.ts';
import { DocumentForm } from './document-form.tsx';
import type { FieldServices } from './fields/field-props.ts';

const failure = {
  ok: false as const,
  failure: { kind: 'network' as const, status: 0, text: 'no server' },
};
const services: FieldServices = {
  uploadImage: () => Promise.resolve(failure),
  listPublicImages: () => Promise.reject(new Error('not used')),
  listCollection: () => Promise.resolve(failure),
};

const SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    subtitle: { type: 'string' },
  },
};

const fetchImpl: FetchLike = async (url) => {
  if (url === '/api/schema')
    return Response.json({
      collections: [
        {
          name: 'talks',
          loader: { kind: 'glob', pattern: '**/*.json' },
          schema: SCHEMA,
        },
      ],
    });
  return Response.json({
    key: 'talks/autumn',
    format: 'json',
    editable: true,
    revision: 'r1',
    buildTime: false,
    value: { title: 'Autumn' },
  });
};

async function formOf(open: 'new' | 'saved', canSave = true) {
  const store = createDraftStore();
  const session = createDocumentSession({
    fetchImpl,
    store,
    changed: () => undefined,
  });
  const key = open === 'new' ? 'talks/spring' : 'talks/autumn';
  if (open === 'new') await session.create(key, 'Spring');
  else await session.open(key);
  const root = document.body.appendChild(document.createElement('div'));
  const onSave = vi.fn();
  const save = { canSave: signal(canSave), save: onSave };
  const draw = (saving: boolean) =>
    act(() =>
      render(
        <DocumentForm
          session={session}
          errors={[]}
          previewOrigin={undefined}
          services={services}
          strings={en}
          saving={saving}
          save={save}
          onRemove={vi.fn()}
        />,
        root,
      ),
    );
  await draw(false);
  const heading = () =>
    root.querySelector('[data-document-heading]')?.textContent;
  const button = () =>
    root.querySelector<HTMLButtonElement>('.form-delete button');
  const control = (label: string) => {
    const field = [...root.querySelectorAll('.field')].find(
      (item) => item.querySelector('.label')?.firstChild?.textContent === label,
    );
    return field?.querySelector('input, textarea') as HTMLInputElement;
  };
  const type = async (text: string, label = 'Title') => {
    const input = control(label);
    input.focus();
    await act(() => {
      input.value = text;
      input.dispatchEvent(new Event('input'));
    });
  };
  /** A Save that succeeded: the draft is the saved value, and the form is drawn again. */
  const succeed = async () => {
    await draw(true);
    await act(() => store.saved(key, 'r2', store.entry(key)?.peek().value));
    await draw(false);
  };
  const names = () => [heading(), button()?.textContent, button()?.title];
  const ask = async () => {
    button()?.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await act(() => undefined);
    return root.querySelector('.form-delete p')?.textContent;
  };
  /** The draft becomes the saved value while the Save still runs, and nothing above the form draws it again. */
  const accept = async () => {
    await draw(true);
    await act(() => store.saved(key, 'r2', store.entry(key)?.peek().value));
  };
  return {
    root,
    session,
    control,
    type,
    save: succeed,
    accept,
    names,
    ask,
    draw,
    onSave,
  };
}

const named = (name: string) => [name, en.deleteDocument(name), name];

describe('DocumentForm: the name of a document that was never saved', () => {
  it('follows the title as it is typed, in the heading and on Delete, and the field keeps the focus', async () => {
    const { control, type, names, root } = await formOf('new');
    expect(names()).toEqual(named('Spring'));
    const input = control('Title');
    await type('Summer');
    expect(names()).toEqual(named('Summer'));
    expect(control('Title')).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(root.querySelector('.doc-id')?.textContent).toBe('talks/spring');
  });

  it('keeps the last name while the title is empty, though another field has text', async () => {
    const { type, names } = await formOf('new');
    await type('In the orchard', 'Subtitle');
    await type('Summer');
    await type('');
    expect(names()).toEqual(named('Summer'));
    await type('   ');
    expect(names()).toEqual(named('Summer'));
    await type('Winter');
    expect(names()).toEqual(named('Winter'));
  });

  it('asks only whether to delete it', async () => {
    const { type, ask } = await formOf('new');
    await type('Summer');
    expect(await ask()).toBe(en.confirmDeleteNew('Summer'));
  });

  it('waits for the next Save once it was saved', async () => {
    const { type, save, names, ask } = await formOf('new');
    await type('Summer');
    await save();
    expect(names()).toEqual(named('Summer'));
    await type('Winter');
    expect(names()).toEqual(named('Summer'));
    await save();
    expect(names()).toEqual(named('Winter'));
    expect(await ask()).toBe(en.confirmDelete('Winter'));
  });

  it('has the saved name as soon as the draft is saved, while the Save still runs', async () => {
    const { type, accept, names, ask } = await formOf('new');
    await type('Summer');
    await accept();
    expect(names()).toEqual(named('Summer'));
    expect(await ask()).toBe(en.confirmDelete('Summer'));
  });

  it('does not follow the title of a saved document', async () => {
    const { type, names, ask } = await formOf('saved');
    await type('Winter');
    expect(names()).toEqual(named('Autumn'));
    expect(await ask()).toBe(en.confirmDelete('Autumn'));
  });

  it('gives a long name whole on Delete, with a bin before it', async () => {
    const { type, names, root } = await formOf('new');
    const long = 'A very long name of a talk '.repeat(6).trim();
    await type(long);
    expect(names()).toEqual(named(long));
    const button = root.querySelector('.form-delete button');
    expect(button?.firstElementChild?.tagName.toLowerCase()).toBe('svg');
    expect(button?.lastElementChild?.tagName).toBe('SPAN');
  });
});

describe('DocumentForm: Save before Delete, on a document that was never saved', () => {
  const line = (root: HTMLElement) => root.querySelector('.first-save');

  it('says the document is to be saved, with a Save button, right before Delete', async () => {
    const { root, onSave } = await formOf('new');
    expect(line(root)?.querySelector('span')?.textContent).toBe(en.saveToKeep);
    expect(line(root)?.querySelector('.drawer-dot')).not.toBeNull();
    expect(line(root)?.nextElementSibling?.className).toBe('form-delete');
    const button = line(root)?.querySelector('button');
    expect(button?.textContent).toBe(en.save);
    expect(button?.getAttribute('aria-disabled')).toBe('false');
    expect(button?.getAttribute('aria-busy')).toBeNull();
    button?.click();
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it('shows a Save that is running, and one that is not allowed', async () => {
    const { root, draw } = await formOf('new', false);
    const button = () => line(root)?.querySelector('button');
    expect(button()?.getAttribute('aria-disabled')).toBe('true');
    await draw(true);
    expect(button()?.getAttribute('aria-busy')).toBe('true');
    expect(button()?.querySelector('.progress-mark')).not.toBeNull();
  });

  it('is gone from the first Save on, and gives its focus to the name', async () => {
    const { root, type, save } = await formOf('new');
    line(root)?.querySelector('button')?.focus();
    await save();
    expect(line(root)).toBeNull();
    expect(document.activeElement).toBe(
      root.querySelector('[data-document-heading]'),
    );
    await type('Winter');
    expect(line(root)).toBeNull();
  });

  it('is not on a saved document', async () => {
    const { root, type } = await formOf('saved');
    await type('Winter');
    expect(line(root)).toBeNull();
  });
});
