// @vitest-environment happy-dom

import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiFailure } from '../../api/api.ts';
import { en } from '../../strings/en.ts';
import { es } from '../../strings/es.ts';
import { targetOf } from '../reveal-target.ts';
import type { FieldProps } from './field-props.ts';
import { PublicImageField } from './public-image-field.tsx';

const PREVIEW = 'http://preview.localhost:4401';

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
    expect(button(root, 'Upload image').disabled).toBe(false);
    expect(hasButton(root, 'Clear')).toBe(false);
    expect(hasButton(root, 'Copy path')).toBe(false);
  });

  it('disables the actions of a disabled field, and keeps Copy path for a value', () => {
    const root = mount(propsOf({ value: '/images/a.png', disabled: true }));
    expect(button(root, 'Choose image').disabled).toBe(true);
    expect(button(root, 'Upload image').disabled).toBe(true);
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

describe('PublicImageField: Upload image', () => {
  const FILE = new File(['x'], 'Team Photo.png', { type: 'image/png' });

  const answered = (path: string | undefined) => ({
    ok: true as const,
    body: {
      id: 'a'.repeat(64),
      url: 'http://cms.localhost/media/staging/a.png',
      width: 1,
      height: 1,
      format: 'png' as const,
      path,
    },
  });

  const refused = (failure: Partial<ApiFailure>) => ({
    ok: false as const,
    failure: {
      kind: 'http',
      status: 415,
      text: 'why',
      ...failure,
    } as ApiFailure,
  });

  /** A field whose uploads answer with `upload`. */
  function uploading(
    upload: FieldProps['services']['uploadImage'],
    overrides: Partial<FieldProps> = {},
  ): FieldProps {
    const props = propsOf(overrides);
    return { ...props, services: { ...props.services, uploadImage: upload } };
  }

  /** Picks a file in the field's hidden file box, as the computer's file box would. */
  async function pick(root: HTMLElement, file: File | undefined) {
    const box = root.querySelector<HTMLInputElement>('input[type="file"]');
    if (box === null) throw new Error('no file box');
    Object.defineProperty(box, 'files', {
      configurable: true,
      value: file === undefined ? [] : [file],
    });
    box.dispatchEvent(new Event('change', { bubbles: true }));
    await settled();
  }

  it('opens the file box, which is hidden and takes the types of an upload', () => {
    const root = mount(propsOf());
    const box = root.querySelector<HTMLInputElement>('input[type="file"]');
    const click = vi.fn();
    if (box !== null) box.click = click;
    button(root, 'Upload image').click();
    expect(click).toHaveBeenCalledOnce();
    expect(box?.hidden).toBe(true);
    expect(box?.getAttribute('accept')).toBe(
      'image/png,image/jpeg,image/webp,image/avif,image/gif',
    );
  });

  it.each([
    [undefined, ''],
    ['/images/old.png', '/images/old.png'],
  ])(
    'uploads for the value %j, and writes the path of the answer, not its URL',
    async (value, current) => {
      const upload = vi.fn(() =>
        Promise.resolve(answered('/images/team-photo-0a1b2c3d.png')),
      );
      const onChange = vi.fn();
      const root = mount(uploading(upload, { value, onChange }));
      await pick(root, FILE);
      expect(upload).toHaveBeenCalledExactlyOnceWith(FILE, {
        name: 'Team Photo.png',
        current,
      });
      expect(onChange).toHaveBeenCalledExactlyOnceWith(
        '/images/team-photo-0a1b2c3d.png',
      );
    },
  );

  it('says it is uploading, and takes no other change meanwhile', async () => {
    let answer: (value: ReturnType<typeof answered>) => void = () => undefined;
    const root = mount(
      uploading(
        () =>
          new Promise((resolve) => {
            answer = resolve;
          }),
        { value: '/images/a.png' },
      ),
    );
    await pick(root, FILE);
    expect(root.querySelector('p[role="status"]')?.textContent).toBe(
      'Uploading the image…',
    );
    for (const name of ['Choose image', 'Upload image', 'Clear'])
      expect(button(root, name).disabled).toBe(true);
    answer(answered('/images/b.png'));
    await settled();
    expect(root.querySelector('p[role="status"]')).toBeNull();
    for (const name of ['Choose image', 'Upload image', 'Clear'])
      expect(button(root, name).disabled).toBe(false);
  });

  it.each([
    ['media-type', 'Use a PNG, JPEG, WebP, AVIF or GIF image.'],
    ['media-size', 'The image is over 10 MB. Use a smaller one.'],
  ] as const)(
    'says why a %s upload was refused, and writes nothing',
    async (code, words) => {
      const onChange = vi.fn();
      const root = mount(
        uploading(() => Promise.resolve(refused({ code })), { onChange }),
      );
      await pick(root, FILE);
      expect(root.querySelector('.error')?.textContent).toBe(words);
      expect(onChange).not.toHaveBeenCalled();
    },
  );

  it('drops the refusal when the value changes', async () => {
    const root = mount(
      uploading(() => Promise.resolve(refused({ code: 'media-size' }))),
    );
    await pick(root, FILE);
    expect(root.querySelector('.error')).not.toBeNull();
    render(<PublicImageField {...propsOf({ value: '/images/a.png' })} />, root);
    await settled();
    expect(root.querySelector('.error')).toBeNull();
  });

  it('uploads nothing when no file is picked, and writes nothing for an answer with no path', async () => {
    const upload = vi.fn(() => Promise.resolve(answered(undefined)));
    const onChange = vi.fn();
    const root = mount(uploading(upload, { onChange }));
    await pick(root, undefined);
    expect(upload).not.toHaveBeenCalled();
    await pick(root, FILE);
    expect(upload).toHaveBeenCalledOnce();
    expect(onChange).not.toHaveBeenCalled();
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

  it('writes a web address typed in the dialog, and closes it', async () => {
    const onChange = vi.fn();
    const root = mount(propsOf({ onChange }));
    button(root, 'Choose image').click();
    await settled();
    button(root, 'Use a web address').click();
    await settled();
    const input = root.querySelector<HTMLInputElement>('input[type="url"]');
    if (input === null) throw new Error('no address input');
    await type(input, 'https://cdn.example.com/a.png');
    button(root, 'Use this address').click();
    await settled();
    expect(onChange).toHaveBeenCalledExactlyOnceWith(
      'https://cdn.example.com/a.png',
    );
    expect(root.querySelector('dialog')).toBeNull();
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
    ).toStrictEqual(['Copy path', 'Clear', 'Choose image', 'Upload image']);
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
    ).toStrictEqual(['Choose image', 'Upload image']);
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
    ).toStrictEqual(['Choose image', 'Upload image']);
  });

  it('writes the same words in Spanish: the copy and Clear icons by their labels, and the address button', () => {
    const root = mount(propsOf({ value: '/images/a.png', strings: es }));
    expect(
      [...root.querySelectorAll('button')].map((item) => nameOf(item)),
    ).toStrictEqual(['Copiar ruta', 'Quitar', 'Elegir imagen', 'Subir imagen']);
    expect(root.querySelector('.path bdi')?.textContent).toBe('/images/a.png');
  });
});
