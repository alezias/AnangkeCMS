// @vitest-environment happy-dom

import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { en } from '../../strings/en.ts';
import { es } from '../../strings/es.ts';
import { targetOf } from '../reveal-target.ts';
import type { FieldProps } from './field-props.ts';
import { PublicImageField } from './public-image-field.tsx';

const PREVIEW = 'http://preview.localhost:4401';

const REFUSED =
  'Enter an address that starts with https://. Addresses that start with http:, javascript: or data: cannot be used.';
const NOT_COPIED =
  'The path could not be copied. Select it and copy it yourself.';

/** The props of a public image field, with what the test gives. */
function propsOf(overrides: Partial<FieldProps> = {}): FieldProps {
  return {
    id: 'field-image',
    label: 'Image',
    value: undefined,
    required: false,
    nullable: false,
    disabled: false,
    note: undefined,
    error: undefined,
    options: [],
    dateTime: false,
    collection: undefined,
    thumbnail: undefined,
    previewOrigin: PREVIEW,
    services: {
      uploadImage: () => Promise.reject(new Error('not used')),
      listCollection: () => Promise.reject(new Error('not used')),
      listPublicImages: () =>
        Promise.resolve({
          ok: true,
          body: {
            files: [{ path: '/images/a.png', size: 1 }],
            truncated: false,
          },
        }),
    },
    strings: en,
    onChange: () => undefined,
    ...overrides,
  };
}

const roots: HTMLElement[] = [];

/** Renders the field into an element on the page and returns it. */
function mount(props: FieldProps): HTMLElement {
  const root = document.createElement('div');
  document.body.append(root);
  roots.push(root);
  render(<PublicImageField {...props} />, root);
  return root;
}

/** Lets Preact render what the last change put on the page, and run its effects. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 30));

/** The name of a button: its text, or its label where it is an icon. */
const nameOf = (item: HTMLButtonElement) =>
  item.getAttribute('aria-label') ?? item.textContent;

/** The button with this name. */
function button(root: ParentNode, name: string): HTMLButtonElement {
  const found = [...root.querySelectorAll('button')].find(
    (item) => nameOf(item) === name,
  );
  if (found === undefined) throw new Error(`no button ${name}`);
  return found;
}

const hasButton = (root: ParentNode, name: string) =>
  [...root.querySelectorAll('button')].some((item) => nameOf(item) === name);

/** Types into an input, as a user does. */
async function type(input: HTMLInputElement, text: string): Promise<void> {
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await settled();
}

/** Chooses the first image of the open picker, and confirms. */
async function chooseFirst(root: HTMLElement): Promise<void> {
  // The list arrives after the dialog opens, and on a busy machine later than a fixed wait.
  const first = await vi.waitFor(() => {
    const radio = root.querySelector<HTMLInputElement>('input[type="radio"]');
    if (radio === null) throw new Error('no image to choose');
    return radio;
  });
  first.dispatchEvent(new Event('change', { bubbles: true }));
  await settled();
  button(root, 'Use this image').click();
  await settled();
}

beforeEach(() => {
  // happy-dom may lack the modal methods of a dialog.
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
});

afterEach(() => {
  for (const root of roots.splice(0)) {
    render(null, root);
    root.remove();
  }
  vi.unstubAllGlobals();
});

describe('PublicImageField: a local path', () => {
  const local = () =>
    mount(
      propsOf({
        value: '/images/a.png',
        thumbnail: `${PREVIEW}/images/a.png`,
      }),
    );

  it('shows the thumbnail, and the path as read-only text, not an input', () => {
    const root = local();
    const thumbnail = root.querySelector<HTMLImageElement>('img.thumbnail');
    expect(thumbnail?.getAttribute('src')).toBe(`${PREVIEW}/images/a.png`);
    expect(thumbnail?.getAttribute('alt')).toBe('Thumbnail of /images/a.png');
    expect(root.querySelector('.path')?.textContent).toBe('/images/a.png');
    expect(root.querySelector('input[type="text"]')).toBeNull();
    expect(root.querySelector('.external')).toBeNull();
  });

  it('puts the label on the Choose image button, and groups the actions under the field name', () => {
    const root = local();
    expect(root.querySelector('label')?.getAttribute('for')).toBe(
      'field-image',
    );
    const choose = root.querySelector('button#field-image');
    expect(choose?.textContent).toBe('Choose image');
    expect(choose?.getAttribute('aria-label')).toBe('Choose image');
    const group = choose?.closest('[role="group"]');
    expect(group?.getAttribute('aria-label')).toBe('Image');
    expect(group?.querySelectorAll('button')).toHaveLength(4);
  });

  it('shows the missing hint when the thumbnail does not load, and only then', async () => {
    const root = local();
    expect(root.querySelector('.hint')).toBeNull();
    root.querySelector('img.thumbnail')?.dispatchEvent(new Event('error'));
    await settled();
    expect(root.querySelector('.hint')?.textContent).toBe('file not found');
  });

  it('has no thumbnail when the preview is not known', () => {
    const root = mount(propsOf({ value: '/images/a.png' }));
    expect(root.querySelector('img')).toBeNull();
    expect(root.querySelector('.path')?.textContent).toBe('/images/a.png');
  });
});

describe('PublicImageField: an empty value', () => {
  it('shows the two actions in one row, and no path, no thumbnail and no icons', () => {
    const root = mount(propsOf({ value: undefined }));
    expect(root.querySelector('.image-line')).toBeNull();
    expect(root.querySelector('img')).toBeNull();
    expect(button(root, 'Choose image').disabled).toBe(false);
    expect(button(root, 'Web address').disabled).toBe(false);
    expect(hasButton(root, 'Clear')).toBe(false);
    expect(hasButton(root, 'Copy path')).toBe(false);
  });

  it('disables the actions of a disabled field, and keeps Copy path for a value', () => {
    const root = mount(propsOf({ value: '/images/a.png', disabled: true }));
    expect(button(root, 'Choose image').disabled).toBe(true);
    expect(button(root, 'Web address').disabled).toBe(true);
    expect(button(root, 'Clear').disabled).toBe(true);
    expect(button(root, 'Copy path').disabled).toBe(false);
  });
});

describe('PublicImageField: an external address', () => {
  const address = 'https://cdn.example.com:8443/photos/a.png?v=2';

  it('shows the host, the badge and an Open link, and no thumbnail', () => {
    const root = mount(propsOf({ value: address }));
    expect(root.querySelector('.badge')?.textContent).toBe('External image');
    expect(root.querySelector('.host')?.textContent).toBe(
      'cdn.example.com:8443',
    );
    const link = root.querySelector('a');
    expect(link?.textContent).toBe('Open');
    expect(link?.getAttribute('href')).toBe(address);
    expect(link?.getAttribute('target')).toBe('_blank');
    expect(link?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link?.getAttribute('aria-label')).toBe(
      'Open the image on cdn.example.com:8443 in a new tab',
    );
    expect(root.querySelector('img')).toBeNull();
    expect(root.querySelector('.external')?.getAttribute('data-tip')).toBe(
      address,
    );
  });

  it('never draws an image for an external value, whatever thumbnail it is given', () => {
    const root = mount(
      propsOf({ value: address, thumbnail: `${PREVIEW}${address}` }),
    );
    expect(root.querySelector('img')).toBeNull();
    expect(root.querySelector('.hint')).toBeNull();
  });

  it.each([
    'https://user:pw@cdn.example.com/a.png',
    'https://cdn.example.com/a b.png',
    'http://cdn.example.com/a.png',
    '//cdn.example.com/a.png',
    '/images/../a.png',
  ])('never draws an image for %j, whatever thumbnail it is given', (value) => {
    const root = mount(
      propsOf({ value, thumbnail: `${PREVIEW}/images/a.png` }),
    );
    expect(root.querySelector('img')).toBeNull();
    expect(root.querySelector('.badge')).toBeNull();
  });

  it.each([
    'http://cdn.example.com/a.png',
    '//cdn.example.com/a.png',
    'images/a.png',
    'javascript:alert(1)',
  ])('keeps %s as read-only text, with no badge and no link', (value) => {
    const root = mount(propsOf({ value }));
    expect(root.querySelector('.path')?.textContent).toBe(value);
    expect(root.querySelector('.badge')).toBeNull();
    expect(root.querySelector('a')).toBeNull();
    expect(root.querySelector('img')).toBeNull();
  });
});

describe('PublicImageField: the copy button', () => {
  it('copies the path and says so', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const root = mount(propsOf({ value: '/images/a.png' }));
    expect(root.querySelector('[role="status"]')).toBeNull();
    button(root, 'Copy path').click();
    await settled();
    expect(writeText).toHaveBeenCalledWith('/images/a.png');
    expect(root.querySelector('[role="status"]')?.textContent).toBe(
      'Path copied',
    );
  });

  it('says the path was not copied when the clipboard refuses', async () => {
    vi.stubGlobal('navigator', {
      clipboard: { writeText: () => Promise.reject(new Error('denied')) },
    });
    const root = mount(propsOf({ value: '/images/a.png' }));
    button(root, 'Copy path').click();
    await settled();
    expect(root.querySelector('[role="status"]')?.textContent).toBe(NOT_COPIED);
  });

  it('says so when the browser has no clipboard', async () => {
    vi.stubGlobal('navigator', {});
    const root = mount(propsOf({ value: '/images/a.png' }));
    button(root, 'Copy path').click();
    await settled();
    expect(root.querySelector('[role="status"]')?.textContent).toBe(NOT_COPIED);
  });
});

describe('PublicImageField: Clear', () => {
  it('writes the empty text for a required field, and null for a nullable one', () => {
    const onChange = vi.fn();
    button(
      mount(propsOf({ value: '/images/a.png', onChange })),
      'Clear',
    ).click();
    expect(onChange).toHaveBeenLastCalledWith('');
    button(
      mount(propsOf({ value: '/images/a.png', nullable: true, onChange })),
      'Clear',
    ).click();
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it('forgets a copy message', async () => {
    vi.stubGlobal('navigator', {
      clipboard: { writeText: () => Promise.resolve() },
    });
    const root = mount(propsOf({ value: '/images/a.png' }));
    button(root, 'Copy path').click();
    await settled();
    expect(root.querySelector('[role="status"]')).not.toBeNull();
    button(root, 'Clear').click();
    await settled();
    expect(root.querySelector('[role="status"]')).toBeNull();
  });
});

describe('PublicImageField: Use a web address', () => {
  /** Opens the web address form of a field and returns its input. */
  async function open(root: HTMLElement): Promise<HTMLInputElement> {
    button(root, 'Web address').click();
    await settled();
    const input = root.querySelector<HTMLInputElement>('.address input');
    if (input === null) throw new Error('no address input');
    return input;
  }

  it('opens and closes the form with its button, and marks it expanded', async () => {
    const root = mount(propsOf());
    expect(root.querySelector('.address')).toBeNull();
    expect(button(root, 'Web address').getAttribute('aria-expanded')).toBe(
      'false',
    );
    const input = await open(root);
    expect(input.getAttribute('placeholder')).toBe('https://');
    expect(root.querySelector('.address label')?.textContent).toContain(
      'Web address',
    );
    expect(button(root, 'Web address').getAttribute('aria-expanded')).toBe(
      'true',
    );
    button(root, 'Web address').click();
    await settled();
    expect(root.querySelector('.address')).toBeNull();
  });

  it('writes an https address, closes the form and shows no error', async () => {
    const onChange = vi.fn();
    const root = mount(propsOf({ onChange }));
    await type(await open(root), '  https://cdn.example.com/a.png ');
    button(root, 'Use this address').click();
    await settled();
    expect(onChange).toHaveBeenCalledExactlyOnceWith(
      'https://cdn.example.com/a.png',
    );
    expect(root.querySelector('.address')).toBeNull();
    expect(root.querySelector('.error')).toBeNull();
  });

  it('saves the normalized form of an address, with the scheme and host in lower case', async () => {
    const onChange = vi.fn();
    const root = mount(propsOf({ onChange }));
    await type(await open(root), 'HTTPS://CDN.Example.COM/A.png');
    button(root, 'Use this address').click();
    await settled();
    expect(onChange).toHaveBeenCalledExactlyOnceWith(
      'https://cdn.example.com/A.png',
    );
  });

  it('writes the address when Enter is pressed in the input', async () => {
    const onChange = vi.fn();
    const root = mount(propsOf({ onChange }));
    const input = await open(root);
    await type(input, 'https://cdn.example.com/a.png');
    const enter = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    });
    input.dispatchEvent(enter);
    await settled();
    expect(enter.defaultPrevented).toBe(true);
    expect(onChange).toHaveBeenCalledExactlyOnceWith(
      'https://cdn.example.com/a.png',
    );
  });

  it('does not take another key for Enter', async () => {
    const onChange = vi.fn();
    const root = mount(propsOf({ onChange }));
    const input = await open(root);
    await type(input, 'https://cdn.example.com/a.png');
    const other = new KeyboardEvent('keydown', {
      key: 'a',
      bubbles: true,
      cancelable: true,
    });
    input.dispatchEvent(other);
    await settled();
    expect(other.defaultPrevented).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each([
    'http://cdn.example.com/a.png',
    'javascript:alert(1)',
    'data:image/png;base64,AAAA',
    'cdn.example.com/a.png',
    '/images/a.png',
    'https://user:secret@example.com/a.png',
    'https://example.com/a\u0000.png',
    'https://example.com/a\u007f.png',
    'https://exa mple.com/a.png',
    'https://example.com/a\tb.png',
    '',
  ])('refuses %j with a plain message and writes nothing', async (text) => {
    const onChange = vi.fn();
    const root = mount(propsOf({ onChange }));
    const input = await open(root);
    await type(input, text);
    button(root, 'Use this address').click();
    await settled();
    expect(onChange).not.toHaveBeenCalled();
    expect(root.querySelector('.error')?.textContent).toBe(REFUSED);
    expect(input.getAttribute('aria-invalid')).toBe('true');
  });

  it('drops the message when the user types again, and when the form closes', async () => {
    const root = mount(propsOf());
    const input = await open(root);
    await type(input, 'http://a');
    button(root, 'Use this address').click();
    await settled();
    expect(root.querySelector('.error')).not.toBeNull();
    await type(input, 'https://a');
    await settled();
    expect(root.querySelector('.error')).toBeNull();
    expect(input.getAttribute('aria-invalid')).toBeNull();
    await type(input, 'http://a');
    button(root, 'Use this address').click();
    await settled();
    button(root, 'Cancel').click();
    await settled();
    expect(root.querySelector('.error')).toBeNull();
    expect(root.querySelector('.address')).toBeNull();
    expect((await open(root)).value).toBe('');
  });

  it('shows the error of the field until an address is refused, then the refusal', async () => {
    const root = mount(propsOf({ error: 'Required' }));
    expect(root.querySelector('.error')?.textContent).toBe('Required');
    const input = await open(root);
    await type(input, 'http://a');
    button(root, 'Use this address').click();
    await settled();
    expect(root.querySelector('.error')?.textContent).toBe(REFUSED);
  });
});

describe('PublicImageField: Choose image', () => {
  it('opens the picker, and writes the chosen path', async () => {
    const onChange = vi.fn();
    const root = mount(propsOf({ onChange }));
    expect(root.querySelector('dialog')).toBeNull();
    button(root, 'Choose image').click();
    await vi.waitFor(() =>
      expect(root.querySelector('dialog')?.hasAttribute('open')).toBe(true),
    );
    await chooseFirst(root);
    expect(onChange).toHaveBeenCalledExactlyOnceWith('/images/a.png');
    expect(root.querySelector('dialog')).toBeNull();
  });

  it('closes the picker without a change when it is dismissed', async () => {
    const onChange = vi.fn();
    const root = mount(propsOf({ onChange }));
    button(root, 'Choose image').click();
    await settled();
    root.querySelector('dialog')?.dispatchEvent(new Event('close'));
    await settled();
    expect(root.querySelector('dialog')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('forgets a copy message when an image is chosen', async () => {
    vi.stubGlobal('navigator', {
      clipboard: { writeText: () => Promise.resolve() },
    });
    const root = mount(propsOf({ value: '/images/old.png' }));
    button(root, 'Copy path').click();
    await settled();
    expect(root.querySelector('.note[role="status"]')).not.toBeNull();
    button(root, 'Choose image').click();
    await settled();
    await chooseFirst(root);
    expect(root.querySelector('.note[role="status"]')).toBeNull();
  });
});

describe('PublicImageField: the two rows', () => {
  it('has the path, the copy icon and the Clear icon in the first row, then the two buttons, in the order of the keyboard', () => {
    const root = mount(propsOf({ value: '/images/a.png' }));
    const line = root.querySelector('.image-line');
    expect(
      [...(line?.children ?? [])].map((item) => item.className || item.tagName),
    ).toStrictEqual([
      'path',
      'btn-icon image-icon',
      'btn-icon-danger image-icon',
    ]);
    expect(
      [...root.querySelectorAll('button')].map((item) => nameOf(item)),
    ).toStrictEqual(['Copy path', 'Clear', 'Choose image', 'Web address']);
  });

  it('puts the focus on Choose image after Clear, since the Clear icon goes with the value', () => {
    const onChange = vi.fn();
    const root = mount(propsOf({ value: '/images/a.png', onChange }));
    button(root, 'Clear').focus();
    button(root, 'Clear').click();
    expect(onChange).toHaveBeenLastCalledWith('');
    expect(document.activeElement).toBe(button(root, 'Choose image'));
  });

  it('is answered by Choose image on a reveal, not by the copy icon or the Clear icon before it', () => {
    const form = document.createElement('section');
    const holder = document.createElement('div');
    holder.setAttribute('data-field-path', '["image"]');
    form.append(holder);
    document.body.append(form);
    roots.push(form);
    render(
      <PublicImageField {...propsOf({ value: '/images/a.png' })} />,
      holder,
    );
    expect(
      targetOf(form, { kind: 'field', path: ['image'], origin: 'form' })
        ?.focusOn,
    ).toBe(button(form, 'Choose image'));
  });

  it('keeps the whole of a long path in its tooltip, and the file name is the end of the text', () => {
    const long =
      '/images/services/the-long-folder-name/service-slide-number-12.png';
    const root = mount(propsOf({ value: long }));
    const path = root.querySelector('.path');
    expect(path?.getAttribute('data-tip')).toBe(long);
    expect(path?.textContent).toBe(long);
    expect(root.querySelector('.path bdi')?.textContent).toBe(long);
  });

  it('draws no copy icon and no Clear in a list of single images, where the row has the Remove, and only the two buttons', () => {
    const root = mount(
      propsOf({
        value: '/images/a.png',
        rowEnd: <u class="buttons" />,
      }),
    );
    expect(root.querySelector('.image-line .btn-icon')).toBeNull();
    expect(hasButton(root, 'Copy path')).toBe(false);
    expect(hasButton(root, 'Clear')).toBe(false);
    expect(
      [...root.querySelectorAll('button')].map((item) => nameOf(item)),
    ).toStrictEqual(['Choose image', 'Web address']);
  });

  it('shows only the host of a web image in a list, as the link that opens it, with its whole address in the tooltip', () => {
    const web = 'https://cdn.example.com:8443/photos/a.png?v=2';
    const root = mount(propsOf({ value: web, rowEnd: <u class="buttons" /> }));
    expect(root.querySelector('.badge')).toBeNull();
    expect(root.querySelector('.host')).toBeNull();
    expect(root.querySelectorAll('a')).toHaveLength(1);
    const link = root.querySelector('a');
    expect(link?.textContent).toBe('cdn.example.com:8443');
    expect(link?.getAttribute('href')).toBe(web);
    expect(link?.getAttribute('target')).toBe('_blank');
    expect(link?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link?.getAttribute('aria-label')).toBe(
      'Open the image on cdn.example.com:8443 in a new tab',
    );
    expect(root.querySelector('.external')?.getAttribute('data-tip')).toBe(web);
  });

  it('names the host link of a web image in a list in Spanish', () => {
    const root = mount(
      propsOf({
        value: 'https://cdn.example.com:8443/photos/a.png?v=2',
        rowEnd: <u class="buttons" />,
        strings: es,
      }),
    );
    expect(root.querySelector('a')?.textContent).toBe('cdn.example.com:8443');
    expect(root.querySelector('a')?.getAttribute('aria-label')).toBe(
      es.openExternalNamed('cdn.example.com:8443'),
    );
  });

  it('keeps the Clear icon of a required field, and draws only the two buttons of an empty one', () => {
    const onChange = vi.fn();
    const filled = mount(
      propsOf({ value: '/images/a.png', required: true, onChange }),
    );
    expect(hasButton(filled, 'Clear')).toBe(true);
    const empty = mount(propsOf({ value: undefined, required: true }));
    expect(empty.querySelector('.image-line')).toBeNull();
    expect(
      [...empty.querySelectorAll('button')].map((item) => nameOf(item)),
    ).toStrictEqual(['Choose image', 'Web address']);
  });

  it('writes the same words in Spanish: the copy and Clear icons by their labels, and the address button', () => {
    const root = mount(propsOf({ value: '/images/a.png', strings: es }));
    expect(
      [...root.querySelectorAll('button')].map((item) => nameOf(item)),
    ).toStrictEqual([
      'Copiar ruta',
      'Quitar',
      'Elegir imagen',
      'Dirección web',
    ]);
    expect(root.querySelector('.path bdi')?.textContent).toBe('/images/a.png');
  });
});
