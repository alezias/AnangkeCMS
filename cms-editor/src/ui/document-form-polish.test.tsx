// @vitest-environment happy-dom
import { render } from 'preact';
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
  required: ['title', 'pick', 'settings', 'entries'],
  properties: {
    title: { type: 'string' },
    subtitle: { type: 'string' },
    exact: { type: 'string' },
    multi: { type: 'string' },
    forced: { type: 'string', ui: { widget: 'textarea' } },
    pick: { type: 'string', enum: ['a', 'b'] },
    mood: { anyOf: [{ type: 'string', enum: ['a', 'b'] }, { type: 'null' }] },
    settings: { type: 'object', properties: { name: { type: 'string' } } },
    entries: { type: 'array', items: { type: 'string' } },
    box: { type: 'object', properties: { note: { type: 'string' } } },
    lines: { type: 'array', items: { type: 'string' } },
  },
};

const LONG = 'x'.repeat(61);
const VALUE = {
  title: 'Short',
  subtitle: LONG,
  exact: 'y'.repeat(60),
  multi: 'one\ntwo',
  forced: 'f',
  settings: { name: 'n' },
  entries: [],
  box: { note: LONG },
  lines: ['tiny', LONG],
};

const documentFetch: FetchLike = async (url) => {
  if (url === '/api/schema')
    return Response.json({
      collections: [
        {
          name: 'blog',
          loader: { kind: 'glob', pattern: '**/*.json' },
          schema: SCHEMA,
        },
      ],
    });
  return Response.json({
    key: 'blog/a',
    format: 'json',
    editable: true,
    revision: 'r1',
    buildTime: false,
    value: VALUE,
  });
};

async function formOf(
  options: {
    removable?: boolean;
    nameOf?: (key: string) => string | undefined;
  } = {},
) {
  const store = createDraftStore();
  const session = createDocumentSession({
    fetchImpl: documentFetch,
    store,
    changed: vi.fn(),
  });
  await session.open('blog/a');
  const onRemove = vi.fn();
  const root = document.createElement('div');
  render(
    <DocumentForm
      session={session}
      errors={[]}
      previewOrigin={undefined}
      services={services}
      strings={en}
      nameOf={options.nameOf}
      onRemove={options.removable === true ? onRemove : undefined}
    />,
    root,
  );
  return { root, session, onRemove };
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

function fieldOf(root: HTMLElement, label: string): HTMLElement {
  const field = [...root.querySelectorAll<HTMLElement>('.field')].find(
    (item) => item.querySelector('.label')?.firstChild?.textContent === label,
  );
  if (field === undefined) throw new Error(`no field ${label}`);
  return field;
}

function controlOf(root: HTMLElement, label: string) {
  const control = fieldOf(root, label).querySelector<
    HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
  >('input, textarea, select');
  if (control === null) throw new Error(`no control for ${label}`);
  return control;
}

function typeInto(control: HTMLElement, text: string) {
  (control as HTMLInputElement).value = text;
  control.dispatchEvent(new Event('input'));
}

function pasteInto(control: HTMLTextAreaElement, text: string) {
  const event = new Event('paste', { cancelable: true });
  Object.defineProperty(event, 'clipboardData', {
    value: { getData: () => text },
  });
  control.dispatchEvent(event);
  return event;
}

function keyDown(control: HTMLElement, key: string) {
  const event = new KeyboardEvent('keydown', { key, cancelable: true });
  control.dispatchEvent(event);
  return event;
}

describe('a string field chosen when the document opens', () => {
  it('opens a value over 60 characters, or with a line break, in a text area, and the rest in an input', async () => {
    const { root } = await formOf();
    expect(controlOf(root, 'Title').tagName).toBe('INPUT');
    expect(controlOf(root, 'Exact').tagName).toBe('INPUT');
    expect(controlOf(root, 'Subtitle').tagName).toBe('TEXTAREA');
    expect(controlOf(root, 'Multi').tagName).toBe('TEXTAREA');
    expect(controlOf(root, 'Forced').tagName).toBe('TEXTAREA');
  });

  it('keeps the input while typing past 60 characters, and the same element', async () => {
    const { root, session } = await formOf();
    const before = controlOf(root, 'Title');
    typeInto(before, 'z'.repeat(70));
    await settled();
    expect(controlOf(root, 'Title')).toBe(before);
    expect(before.tagName).toBe('INPUT');
    expect(session.value.value).toMatchObject({ title: 'z'.repeat(70) });
  });

  it('keeps the area when the text typed into it is cut below 60 characters', async () => {
    const { root } = await formOf();
    const before = controlOf(root, 'Subtitle');
    typeInto(before, 'short');
    await settled();
    expect(controlOf(root, 'Subtitle')).toBe(before);
    expect(before.tagName).toBe('TEXTAREA');
  });

  it('refuses Enter in an area chosen by length, and allows it where the saved value has a line break or the schema asks', async () => {
    const { root } = await formOf();
    expect(keyDown(controlOf(root, 'Subtitle'), 'Enter').defaultPrevented).toBe(
      true,
    );
    expect(keyDown(controlOf(root, 'Subtitle'), 'a').defaultPrevented).toBe(
      false,
    );
    expect(keyDown(controlOf(root, 'Multi'), 'Enter').defaultPrevented).toBe(
      false,
    );
    expect(keyDown(controlOf(root, 'Forced'), 'Enter').defaultPrevented).toBe(
      false,
    );
  });

  it('turns pasted line breaks into spaces in an area chosen by length, at the cursor', async () => {
    const { root, session } = await formOf();
    const area = controlOf(root, 'Subtitle') as HTMLTextAreaElement;
    area.setSelectionRange(2, 4);
    const event = pasteInto(area, 'a\r\nb\nc');
    expect(event.defaultPrevented).toBe(true);
    const expected = `xx${'a b c'}${LONG.slice(4)}`;
    expect(area.value).toBe(expected);
    expect(session.value.value).toMatchObject({ subtitle: expected });
    expect(area.selectionStart).toBe(7);
    expect(area.selectionEnd).toBe(7);
  });

  it('lets a paste without a line break through, and a paste into an area that keeps line breaks', async () => {
    const { root } = await formOf();
    expect(
      pasteInto(controlOf(root, 'Subtitle') as HTMLTextAreaElement, 'plain')
        .defaultPrevented,
    ).toBe(false);
    expect(
      pasteInto(controlOf(root, 'Multi') as HTMLTextAreaElement, 'a\nb')
        .defaultPrevented,
    ).toBe(false);
  });

  it('turns line breaks that arrive by input (a drop) into spaces', async () => {
    const { root, session } = await formOf();
    const area = controlOf(root, 'Subtitle');
    typeInto(area, 'a\nb');
    expect((area as HTMLTextAreaElement).value).toBe('a b');
    expect(session.value.value).toMatchObject({ subtitle: 'a b' });
  });

  it('does not refuse Enter while an input method is composing', async () => {
    const { root } = await formOf();
    const event = new KeyboardEvent('keydown', {
      key: 'Enter',
      isComposing: true,
      cancelable: true,
    });
    controlOf(root, 'Subtitle').dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });

  it('chooses from the saved value, not the draft: a long draft over a short saved value stays an input after the document opens again', async () => {
    const { root, session } = await formOf();
    typeInto(controlOf(root, 'Title'), 'z'.repeat(70));
    await settled();
    await session.open('blog/a');
    const again = document.createElement('div');
    render(
      <DocumentForm
        session={session}
        errors={[]}
        previewOrigin={undefined}
        services={services}
        strings={en}
      />,
      again,
    );
    expect(controlOf(again, 'Title').tagName).toBe('INPUT');
    expect((controlOf(again, 'Title') as HTMLInputElement).value).toBe(
      'z'.repeat(70),
    );
  });

  it('chooses inside groups and list rows from the saved value at their own path', async () => {
    const { root } = await formOf();
    expect(controlOf(root, 'Note').tagName).toBe('TEXTAREA');
    const rows = [
      ...(root
        .querySelector('fieldset[data-path]:last-of-type')
        ?.querySelectorAll('input, textarea') ?? []),
    ].map((control) => control.tagName);
    expect(rows).toEqual(['INPUT', 'TEXTAREA']);
  });

  it('opens a row added after the document opened as an input, even where a deleted saved row had long text', async () => {
    const { root } = await formOf();
    const list = () =>
      [...root.querySelectorAll('fieldset')].find(
        (item) => item.querySelector('legend')?.textContent === 'Lines',
      ) as HTMLElement;
    const buttonOf = (label: string) =>
      [...list().querySelectorAll('button')].find(
        (button) =>
          button.getAttribute('aria-label') === label ||
          button.textContent === label,
      ) as HTMLButtonElement;
    expect(
      [...list().querySelectorAll('input, textarea')].map((c) => c.tagName),
    ).toEqual(['INPUT', 'TEXTAREA']);
    buttonOf(en.removeItemAt(2)).click();
    await settled();
    buttonOf(en.addListItem('Lines')).click();
    await settled();
    expect(
      [...list().querySelectorAll('input, textarea')].map((c) => c.tagName),
    ).toEqual(['INPUT', 'INPUT']);
  });

  it('sizes the area to its text on each change, with the border added', async () => {
    const scrollHeight = vi
      .spyOn(HTMLElement.prototype, 'scrollHeight', 'get')
      .mockReturnValue(100);
    const { root } = await formOf();
    const area = controlOf(root, 'Multi') as HTMLTextAreaElement;
    expect(area.style.height).toBe('100px');
    scrollHeight.mockReturnValue(140);
    typeInto(area, 'a\nb\nc');
    await settled();
    expect(area.style.height).toBe('140px');
    scrollHeight.mockRestore();
  });

  it('keeps the caret where it was when line breaks that arrive by input are turned into spaces', async () => {
    const { root } = await formOf();
    const area = controlOf(root, 'Subtitle') as HTMLTextAreaElement;
    area.value = `${LONG.slice(0, 5)}a\nb${LONG.slice(5)}`;
    area.setSelectionRange(8, 8);
    area.dispatchEvent(new Event('input'));
    expect(area.value).toBe(`${LONG.slice(0, 5)}a b${LONG.slice(5)}`);
    expect([area.selectionStart, area.selectionEnd]).toEqual([8, 8]);
  });

  it('grows with its text, from one row to eight', async () => {
    const { root } = await formOf();
    const area = controlOf(root, 'Multi') as HTMLTextAreaElement;
    expect(area.getAttribute('rows')).toBe('1');
    expect(area.classList.contains('grow')).toBe(true);
  });
});

describe('required fields', () => {
  it('marks a required field with a star hidden from assistive technology and aria-required on its control', async () => {
    const { root } = await formOf();
    const star = fieldOf(root, 'Title').querySelector('.required');
    expect(star?.textContent).toBe('*');
    expect(star?.getAttribute('aria-hidden')).toBe('true');
    expect(controlOf(root, 'Title').getAttribute('aria-required')).toBe('true');
    expect(controlOf(root, 'Pick').getAttribute('aria-required')).toBe('true');
    expect(fieldOf(root, 'Subtitle').querySelector('.required')).toBeNull();
    expect(
      controlOf(root, 'Subtitle').getAttribute('aria-required'),
    ).toBeNull();
  });

  it('puts the star after the label text and keeps the word out of group and list headings', async () => {
    const { root } = await formOf();
    expect(fieldOf(root, 'Title').querySelector('.label')?.textContent).toBe(
      'Title*',
    );
    expect(root.querySelector('details summary')?.textContent).toBe('Settings');
    expect(root.querySelector('fieldset legend')?.textContent).toBe('Entries');
  });

  it('shows one line "* Required" at the top of a form that has a required field', async () => {
    const { root } = await formOf();
    const lines = root.querySelectorAll('.required-legend');
    expect(lines).toHaveLength(1);
    expect(lines[0]?.textContent).toBe('* Required');
    expect(en.requiredLegend).toBe('* Required');
  });
});

describe('a select with no choice', () => {
  it('shows the placeholder, and writes nothing until a choice is made', async () => {
    const { root, session } = await formOf();
    const select = controlOf(root, 'Pick') as HTMLSelectElement;
    expect(select.value).toBe('');
    const first = select.options[0];
    expect(first?.textContent).toBe('Choose an option');
    expect(first?.disabled).toBe(true);
    expect(session.value.value).not.toHaveProperty('pick');
    select.value = 'b';
    select.dispatchEvent(new Event('change'));
    await settled();
    expect(session.value.value).toMatchObject({ pick: 'b' });
    expect(
      [...(controlOf(root, 'Pick') as HTMLSelectElement).options].map(
        (option) => option.value,
      ),
    ).toEqual(['a', 'b']);
  });

  it('keeps the clear choice, and no placeholder, for a nullable select', async () => {
    const { root } = await formOf();
    const select = controlOf(root, 'Mood') as HTMLSelectElement;
    expect([...select.options].map((option) => option.textContent)).toEqual([
      'None',
      'a',
      'b',
    ]);
  });
});

describe('Delete', () => {
  it('is the last thing in the form, after the fields', async () => {
    const { root } = await formOf({ removable: true });
    const form = root.querySelector('section.form');
    expect(form?.lastElementChild?.classList.contains('form-delete')).toBe(
      true,
    );
    expect(root.querySelectorAll('.form-delete')).toHaveLength(1);
  });

  it('names the document by its readable name in the confirmation', async () => {
    const { root, onRemove } = await formOf({
      removable: true,
      nameOf: (key) => (key === 'blog/a' ? 'My first post' : undefined),
    });
    root.querySelector<HTMLButtonElement>('.form-delete button')?.click();
    await settled();
    expect(root.querySelector('.form-delete p')?.textContent).toBe(
      en.confirmDelete('My first post'),
    );
    root.querySelectorAll<HTMLButtonElement>('.form-delete button')[0]?.click();
    expect(onRemove).toHaveBeenCalledWith('blog/a');
  });

  it('names the document as its heading does while no list has its name', async () => {
    const { root } = await formOf({ removable: true });
    root.querySelector<HTMLButtonElement>('.form-delete button')?.click();
    await settled();
    expect(root.querySelector('.form-delete p')?.textContent).toBe(
      en.confirmDelete('Short'),
    );
  });
});
