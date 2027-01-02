// @vitest-environment happy-dom

import type { MediaBody, SourceMediaBody } from 'cms-contract';
import { render } from 'preact';
import { describe, expect, it, vi } from 'vitest';
import type { ApiResult } from '../../api/api.ts';
import { en } from '../../strings/en.ts';
import { targetOf } from '../reveal-target.ts';
import type { FieldProps, FieldServices } from './field-props.ts';
import { ImageField } from './image-field.tsx';

const MEDIA: MediaBody = {
  id: 'abc',
  url: 'http://cms.localhost:4400/media/staging/abc.png',
  width: 1,
  height: 1,
  format: 'png',
};

/** The props of an image field, with what the test gives; the services are fakes. */
function propsOf(
  overrides: Partial<FieldProps> & Pick<FieldProps, 'services'>,
): FieldProps {
  return {
    id: 'field-avatar',
    label: 'Avatar',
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
    strings: en,
    onChange: () => undefined,
    ...overrides,
  };
}

/** A services object whose upload is `upload`; the list is not used by an image field. */
function servicesWith(
  upload: (file: Blob) => Promise<ApiResult<MediaBody>>,
): FieldServices {
  return {
    uploadImage: upload,
    listPublicImages: () => Promise.reject(new Error('not used')),
    listCollection: () => Promise.reject(new Error('not used')),
  };
}

/** Renders the field into a detached element and returns it. */
function mount(props: FieldProps): HTMLElement {
  const root = document.createElement('div');
  render(<ImageField {...props} />, root);
  return root;
}

/** Lets Preact render what the last change put on the page. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Chooses a file in the field's file input, as the browser does, and sends its change event. */
function choose(root: HTMLElement, file: File): void {
  const input = root.querySelector<HTMLInputElement>('input[type="file"]');
  if (input === null) throw new Error('no file input');
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new Event('change'));
}

/** The name of a button: its text, or its label where it is an icon. */
const nameOf = (item: HTMLButtonElement) =>
  item.getAttribute('aria-label') ?? item.textContent;

/** The button with this name. */
function button(root: HTMLElement, name: string): HTMLButtonElement {
  const found = [...root.querySelectorAll('button')].find(
    (item) => nameOf(item) === name,
  );
  if (found === undefined) throw new Error(`no button ${name}`);
  return found;
}

describe('ImageField: the image widget', () => {
  it('has the file name and the Clear icon in one row, then Upload image alone, and no visible file box', () => {
    const root = mount(
      propsOf({
        value: '/images/a.png',
        description: 'Help',
        services: servicesWith(() => Promise.reject(new Error('unused'))),
      }),
    );
    const row = root.querySelector('[role="group"]');
    expect(row?.getAttribute('aria-label')).toBe('Avatar');
    expect(
      [...(row?.querySelectorAll('button') ?? [])].map((item) => [
        nameOf(item),
        item.type,
      ]),
    ).toStrictEqual([
      ['Clear', 'button'],
      ['Upload image', 'button'],
    ]);
    expect(root.querySelector('.image-line')?.textContent).toBe('a.png');
    const upload = button(root, 'Upload image');
    expect(upload.id).toBe('field-avatar');
    expect(upload.getAttribute('aria-label')).toBe('Upload image');
    expect(upload.getAttribute('aria-describedby')).toBe('field-avatar%help');
    expect(root.querySelector('label')?.htmlFor).toBe('field-avatar');
    const input = root.querySelector<HTMLInputElement>('input[type="file"]');
    expect(input?.hidden).toBe(true);
    expect(input?.accept).toBe(
      'image/png,image/jpeg,image/webp,image/avif,image/gif',
    );
    // A reveal is answered by Upload image: the Clear icon comes first in the row, but a press of Enter would clear the image.
    root.setAttribute('data-field-path', '["avatar"]');
    const form = document.createElement('section');
    form.append(root);
    expect(
      targetOf(form, { kind: 'field', path: ['avatar'], origin: 'form' })
        ?.focusOn,
    ).toBe(button(root, 'Upload image'));
  });

  it('opens the file box from the Upload image button', () => {
    const root = mount(
      propsOf({
        services: servicesWith(() => Promise.reject(new Error('unused'))),
      }),
    );
    const input = root.querySelector<HTMLInputElement>('input[type="file"]');
    if (input === null) throw new Error('no file input');
    const opened = vi.spyOn(input, 'click').mockImplementation(() => undefined);
    button(root, 'Upload image').click();
    expect(opened).toHaveBeenCalledTimes(1);
  });

  it('turns both buttons off in a disabled field', () => {
    const root = mount(
      propsOf({
        value: '/images/a.png',
        disabled: true,
        services: servicesWith(() => Promise.reject(new Error('unused'))),
      }),
    );
    expect(button(root, 'Upload image').disabled).toBe(true);
    expect(button(root, 'Clear').disabled).toBe(true);
  });

  it('shows the thumbnail of the value and the value as text', () => {
    const root = mount(
      propsOf({
        value: '/images/a.png',
        thumbnail: 'http://preview.localhost:4401/images/a.png',
        services: servicesWith(() => Promise.reject(new Error('unused'))),
      }),
    );
    const thumbnail = root.querySelector<HTMLImageElement>('img.thumbnail');
    expect(thumbnail?.getAttribute('src')).toBe(
      'http://preview.localhost:4401/images/a.png',
    );
    expect(thumbnail?.getAttribute('alt')).toBe('Thumbnail of /images/a.png');
    expect(thumbnail?.getAttribute('loading')).toBe('lazy');
    const value = root.querySelector('p.value');
    expect(value?.textContent).toBe('a.png');
    expect(value?.getAttribute('title')).toBe('/images/a.png');
  });

  it('leaves the name alone when a picture of the working copy does not load', async () => {
    const root = mount(
      propsOf({
        value: '../../assets/gone.png',
        thumbnail: '/api/media/file?from=a.md&path=gone.png',
        services: servicesWith(() => Promise.reject(new Error('unused'))),
      }),
    );
    root.querySelector('img.thumbnail')?.dispatchEvent(new Event('error'));
    await settled();
    expect(root.querySelector('img.thumbnail')).toBeNull();
    expect(root.querySelector('p.hint')).toBeNull();
    expect(root.querySelector('p.value')?.textContent).toBe('gone.png');
  });

  it('shows a value with no folder as it is', () => {
    const root = mount(
      propsOf({
        value: 'a.png',
        services: servicesWith(() => Promise.reject(new Error('unused'))),
      }),
    );
    expect(root.querySelector('p.value')?.textContent).toBe('a.png');
  });

  it('shows the file not found hint when the thumbnail fails, and a new value clears it', async () => {
    const missing = 'http://preview.localhost:4401/images/missing.png';
    const root = mount(
      propsOf({
        value: '/images/missing.png',
        thumbnail: missing,
        services: servicesWith(() => Promise.reject(new Error('unused'))),
      }),
    );
    root.querySelector('img.thumbnail')?.dispatchEvent(new Event('error'));
    await settled();
    expect(root.querySelector('p.hint')?.textContent).toBe('file not found');

    render(
      <ImageField
        {...propsOf({
          value: '/images/a.png',
          thumbnail: 'http://preview.localhost:4401/images/a.png',
          services: servicesWith(() => Promise.reject(new Error('unused'))),
        })}
      />,
      root,
    );
    await settled();
    expect(root.querySelector('p.hint')).toBeNull();
  });

  it('shows no thumbnail and no value text for an empty field', () => {
    const root = mount(
      propsOf({ services: servicesWith(() => Promise.reject(new Error('x'))) }),
    );
    expect(root.querySelector('img.thumbnail')).toBeNull();
    expect(root.querySelector('p.value')).toBeNull();
  });

  it('uploads the chosen file and writes the URL of its answer to the field', async () => {
    const upload = vi.fn(() =>
      Promise.resolve({ ok: true as const, body: MEDIA }),
    );
    const onChange = vi.fn();
    const root = mount(propsOf({ services: servicesWith(upload), onChange }));
    const file = new File(['png'], 'a.png', { type: 'image/png' });
    choose(root, file);
    await settled();
    expect(upload).toHaveBeenCalledWith(file);
    expect(onChange).toHaveBeenCalledWith(MEDIA.url);
  });

  it('says that the upload is running, and turns the buttons off meanwhile', async () => {
    let finish: (answer: ApiResult<MediaBody>) => void = () => undefined;
    const pending = new Promise<ApiResult<MediaBody>>((resolve) => {
      finish = resolve;
    });
    const root = mount(
      propsOf({ value: '/a.png', services: servicesWith(() => pending) }),
    );
    choose(root, new File(['png'], 'a.png', { type: 'image/png' }));
    await settled();
    expect(root.querySelector('[role="status"]')?.textContent).toBe(
      'Uploading the image…',
    );
    expect(button(root, 'Upload image').disabled).toBe(true);
    expect(button(root, 'Clear').disabled).toBe(true);
    finish({ ok: true, body: MEDIA });
    await settled();
    expect(root.querySelector('[role="status"]')).toBeNull();
    expect(button(root, 'Upload image').disabled).toBe(false);
    expect(button(root, 'Clear').disabled).toBe(false);
  });

  it.each([
    {
      failure: {
        kind: 'http',
        status: 415,
        text: 'Supported types: image/png',
        code: 'media-type',
        body: { error: 'media-type', message: 'Supported types: image/png' },
      },
      words: 'Use a PNG, JPEG, WebP, AVIF or GIF image.',
    },
    {
      failure: {
        kind: 'http',
        status: 413,
        text: 'Image must be between 1 byte and 10 MB',
        code: 'media-size',
        body: {
          error: 'media-size',
          message: 'Image must be between 1 byte and 10 MB',
        },
      },
      words: 'The image is over 10 MB. Use a smaller one.',
    },
    {
      failure: {
        kind: 'http',
        status: 415,
        text: 'Not a readable image',
        code: 'media-unreadable',
        body: { error: 'media-unreadable', message: 'Not a readable image' },
      },
      words: 'The file is not an image that can be read.',
    },
  ] as const)(
    'shows the words of the refusal $failure.code, and writes nothing',
    async ({ failure, words }) => {
      const onChange = vi.fn();
      const root = mount(
        propsOf({
          onChange,
          services: servicesWith(() =>
            Promise.resolve<ApiResult<MediaBody>>({ ok: false, failure }),
          ),
        }),
      );
      choose(root, new File(['png'], 'a.png', { type: 'image/png' }));
      await settled();
      expect(onChange).not.toHaveBeenCalled();
      expect(root.querySelector('p.error')?.textContent).toBe(words);
    },
  );

  it('shows the server text of a failure with no code, after the upload words', async () => {
    const root = mount(
      propsOf({
        services: servicesWith(() =>
          Promise.resolve<ApiResult<MediaBody>>({
            ok: false,
            failure: { kind: 'network', status: 0, text: 'offline' },
          }),
        ),
      }),
    );
    choose(root, new File(['png'], 'a.png', { type: 'image/png' }));
    await settled();
    expect(root.querySelector('p.error')?.textContent).toBe(
      'Could not reach the server.',
    );
  });

  it('says a refused upload with the text of its answer', async () => {
    const services = servicesWith(() =>
      Promise.resolve<ApiResult<MediaBody>>({
        ok: false,
        failure: { kind: 'http', status: 500, text: 'The site is down' },
      }),
    );
    const root = mount(propsOf({ value: '/images/a.png', services }));
    choose(root, new File(['png'], 'a.png', { type: 'image/png' }));
    await settled();
    expect(root.querySelector('p.error')?.textContent).toBe(
      'The image was not uploaded: The site is down',
    );
  });

  it('drops a refusal when the value changes, and does not bring it back', async () => {
    const services = servicesWith(() =>
      Promise.resolve<ApiResult<MediaBody>>({
        ok: false,
        failure: { kind: 'network', status: 0, text: 'offline' },
      }),
    );
    const root = mount(propsOf({ value: '/images/a.png', services }));
    choose(root, new File(['png'], 'a.png', { type: 'image/png' }));
    await settled();
    expect(root.querySelector('p.error')?.textContent).toBe(
      'Could not reach the server.',
    );

    // The same value again keeps the message: nothing changed.
    render(
      <ImageField {...propsOf({ value: '/images/a.png', services })} />,
      root,
    );
    await settled();
    expect(root.querySelector('p.error')?.textContent).toBe(
      'Could not reach the server.',
    );

    // A changed value (a Clear, or an Undo that moves it) ends the message, and an Undo back to the value does not bring it back.
    render(
      <ImageField {...propsOf({ value: '/images/b.png', services })} />,
      root,
    );
    await settled();
    expect(root.querySelector('p.error')).toBeNull();
    render(
      <ImageField {...propsOf({ value: '/images/a.png', services })} />,
      root,
    );
    await settled();
    expect(root.querySelector('p.error')).toBeNull();
  });

  it('writes null when it clears a nullable image, and an empty text when it does not', () => {
    const onChange = vi.fn();
    const nullable = mount(
      propsOf({
        value: '/images/a.png',
        nullable: true,
        onChange,
        services: servicesWith(() => Promise.reject(new Error('x'))),
      }),
    );
    button(nullable, 'Clear').click();
    expect(onChange).toHaveBeenLastCalledWith(null);

    const plain = mount(
      propsOf({
        value: '/images/a.png',
        onChange,
        services: servicesWith(() => Promise.reject(new Error('x'))),
      }),
    );
    button(plain, 'Clear').click();
    expect(onChange).toHaveBeenLastCalledWith('');
  });

  it('shows Upload image alone in an empty field, with no row above it', () => {
    const root = mount(
      propsOf({ services: servicesWith(() => Promise.reject(new Error('x'))) }),
    );
    expect(root.querySelector('.image-line')).toBeNull();
    expect(
      [...root.querySelectorAll('button')].map((item) => nameOf(item)),
    ).toStrictEqual(['Upload image']);
    expect(button(root, 'Upload image').disabled).toBe(false);
  });

  it('puts the focus on Upload image after Clear, since the Clear icon goes with the value', () => {
    const onChange = vi.fn();
    const root = mount(
      propsOf({
        value: '/images/a.png',
        onChange,
        services: servicesWith(() => Promise.reject(new Error('x'))),
      }),
    );
    // The focus can only go to a control of the page.
    document.body.append(root);
    button(root, 'Clear').focus();
    button(root, 'Clear').click();
    expect(onChange).toHaveBeenLastCalledWith('');
    expect(document.activeElement).toBe(button(root, 'Upload image'));
    root.remove();
  });

  it('has no Clear icon of its own in a list of single images, where the row has the Remove', () => {
    const root = mount(
      propsOf({
        value: '/images/a.png',
        rowEnd: <u class="buttons" />,
        services: servicesWith(() => Promise.reject(new Error('x'))),
      }),
    );
    expect(
      [...root.querySelectorAll('button')].some(
        (item) => nameOf(item) === 'Clear',
      ),
    ).toBe(false);
    expect(
      [...root.querySelectorAll('button')].map((item) => nameOf(item)),
    ).toStrictEqual(['Upload image']);
    expect(root.querySelector('.image-line')?.textContent).toBe('a.png');
  });

  it('takes an optional key away: undefined, for a removable field, also for an empty text', () => {
    const onChange = vi.fn();
    const root = mount(
      propsOf({
        value: '',
        removable: true,
        onChange,
        services: servicesWith(() => Promise.reject(new Error('x'))),
      }),
    );
    button(root, 'Clear').click();
    expect(onChange.mock.calls).toStrictEqual([[undefined]]);
  });
  it.each([
    ['a saved document that does not hold it', () => false],
    ['a field given no check', undefined],
  ])(
    'says in place of a staging address that the image is not saved: %s',
    (_name, savedHolds) => {
      const root = mount(
        propsOf({
          value: MEDIA.url,
          thumbnail: MEDIA.url,
          savedHolds,
          services: servicesWith(() => Promise.reject(new Error('unused'))),
        }),
      );
      expect(
        [...root.querySelectorAll('p.value')].map((item) => item.textContent),
      ).toStrictEqual(['New image, not saved yet']);
      expect(root.textContent).not.toContain('/media/staging/');
      expect(root.querySelector('img.thumbnail')?.getAttribute('alt')).toBe(
        'Thumbnail of Avatar',
      );
    },
  );

  it('shows no address and no text for a staging address that the saved document holds, whatever its place', () => {
    const savedHolds = vi.fn(() => true);
    const root = mount(
      propsOf({
        value: MEDIA.url,
        thumbnail: MEDIA.url,
        savedHolds,
        services: servicesWith(() => Promise.reject(new Error('unused'))),
      }),
    );
    expect(savedHolds.mock.calls).toStrictEqual([[MEDIA.url]]);
    expect(root.querySelector('p.value')).toBeNull();
    expect(root.querySelector('img.thumbnail')?.getAttribute('alt')).toBe(
      'Thumbnail of Avatar',
    );
  });

  it('shows the file name of a field that holds no staging address, whatever the saved document holds', () => {
    const savedHolds = vi.fn(() => false);
    const root = mount(
      propsOf({
        value: '/images/a.png',
        savedHolds,
        services: servicesWith(() => Promise.reject(new Error('unused'))),
      }),
    );
    expect(savedHolds.mock.calls).toStrictEqual([]);
    expect(
      [...root.querySelectorAll('p.value')].map((item) => item.textContent),
    ).toStrictEqual(['a.png']);
  });
});

const SOURCE: SourceMediaBody = {
  files: [
    { file: 'src/assets/first.png', path: '../assets/first.png' },
    {
      file: 'src/assets/mark.svg',
      path: '../assets/mark.svg',
      media: { url: 'u', width: 4, height: 3, format: 'svg' },
    },
  ],
  truncated: false,
};

/** Services with a list of the images of the site, and what was registered with the preview. */
function sourceServices(body: SourceMediaBody = SOURCE) {
  const list = vi.fn(() => Promise.resolve({ ok: true as const, body }));
  const use = vi.fn();
  const services: FieldServices = {
    ...servicesWith(() => Promise.resolve({ ok: true, body: MEDIA })),
    sourceImages: { list, use },
  };
  return { services, list, use };
}

/** Lets the dialog open and its listing arrive. */
const opened = () => new Promise((resolve) => setTimeout(resolve, 30));

/** Renders the field on the page, so that focus and the dialog work. */
function mounted(props: FieldProps): HTMLElement {
  const root = document.createElement('div');
  document.body.append(root);
  render(<ImageField {...props} />, root);
  return root;
}

function pick(root: HTMLElement, value: string): void {
  const radio = root.querySelector<HTMLInputElement>(
    `input[type="radio"][value="${value}"]`,
  );
  if (radio === null) throw new Error(`no image ${value}`);
  radio.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('ImageField: a choice among the images of the site', () => {
  it('has Choose image, then Upload image, and Choose image is the control of the field', () => {
    const { services } = sourceServices();
    const root = mount(propsOf({ services, description: 'Help' }));
    expect(
      [...root.querySelectorAll('button')].map((item) => [
        nameOf(item),
        item.type,
        item.id,
        item.getAttribute('aria-describedby'),
      ]),
    ).toStrictEqual([
      ['Choose image', 'button', 'field-avatar', 'field-avatar%help'],
      ['Upload image', 'button', '', null],
    ]);
    expect(button(root, 'Choose image').getAttribute('aria-haspopup')).toBe(
      'dialog',
    );
  });

  it('offers the images, writes the path of the chosen one and registers the file the bundle lacks', async () => {
    const { services, list, use } = sourceServices();
    const onChange = vi.fn();
    const root = mounted(
      propsOf({
        services,
        onChange,
        documentKey: 'blog/a',
        value: '../assets/first.png',
      }),
    );
    button(root, 'Choose image').click();
    await opened();
    expect(list).toHaveBeenCalledWith('blog/a', '../assets/first.png');
    const dialog = root.querySelector('dialog') as HTMLDialogElement;
    expect(dialog.open).toBe(true);
    expect(dialog.querySelector('p#picker-help')?.textContent).toBe(
      'To add a new one, use Upload image.',
    );
    expect(
      dialog.querySelector('[role="radiogroup"]')?.getAttribute('aria-label'),
    ).toBe('Images of the site');
    expect(
      [...dialog.querySelectorAll('.picker-name')].map(
        (item) => item.textContent,
      ),
    ).toStrictEqual(['first.png', 'mark.svg']);
    // The image the field holds starts selected, and its thumbnail is read from the working copy.
    expect(dialog.querySelector<HTMLInputElement>('input:checked')?.value).toBe(
      '../assets/first.png',
    );
    expect(dialog.querySelector('img')?.getAttribute('src')).toBe(
      '/api/media/file?from=.&path=src%2Fassets%2Ffirst.png',
    );
    pick(dialog, '../assets/mark.svg');
    await opened();
    button(dialog as unknown as HTMLElement, 'Use this image').click();
    await opened();
    expect(use).toHaveBeenCalledExactlyOnceWith('src/assets/mark.svg', {
      url: 'u',
      width: 4,
      height: 3,
      format: 'svg',
    });
    expect(onChange).toHaveBeenCalledExactlyOnceWith('../assets/mark.svg');
    expect(root.querySelector('dialog')).toBeNull();
    root.remove();
  });

  it('registers nothing for an image the bundle holds, and finds one by the folder', async () => {
    const { services, use } = sourceServices();
    const onChange = vi.fn();
    const root = mounted(propsOf({ services, onChange }));
    button(root, 'Choose image').click();
    await opened();
    const search = root.querySelector(
      'input[type="search"]',
    ) as HTMLInputElement;
    search.value = 'assets first';
    search.dispatchEvent(new Event('input'));
    await opened();
    expect(root.querySelectorAll('input[type="radio"]')).toHaveLength(1);
    pick(root, '../assets/first.png');
    await opened();
    button(root, 'Use this image').click();
    expect(onChange).toHaveBeenCalledWith('../assets/first.png');
    expect(use).not.toHaveBeenCalled();
    root.remove();
  });

  it('shows the thumbnail of the choice in a document that has no file yet', async () => {
    const { services } = sourceServices();
    let value = '';
    const root = document.createElement('div');
    document.body.append(root);
    const draw = () =>
      render(
        <ImageField
          {...propsOf({
            services,
            value,
            onChange: (next) => {
              value = next as string;
              draw();
            },
          })}
        />,
        root,
      );
    draw();
    button(root, 'Choose image').click();
    await opened();
    pick(root, '../assets/first.png');
    await opened();
    button(root, 'Use this image').click();
    await opened();
    expect(root.querySelector('img.thumbnail')?.getAttribute('src')).toBe(
      '/api/media/file?from=.&path=src%2Fassets%2Ffirst.png',
    );
    // Another value has no use for it.
    value = '../assets/other.png';
    draw();
    await opened();
    expect(root.querySelector('img.thumbnail')).toBeNull();
    root.remove();
  });

  it('keeps the choice when the form draws the field again while the dialog is open', async () => {
    const { services } = sourceServices();
    const onChange = vi.fn();
    const root = mounted(propsOf({ services, onChange }));
    button(root, 'Choose image').click();
    await opened();
    render(
      <ImageField {...propsOf({ services, onChange, note: 'A note' })} />,
      root,
    );
    await opened();
    pick(root, '../assets/first.png');
    await opened();
    button(root, 'Use this image').click();
    expect(onChange).toHaveBeenCalledExactlyOnceWith('../assets/first.png');
    root.remove();
  });

  it('says that there is nothing to choose', async () => {
    const { services } = sourceServices({ ...SOURCE, files: [] });
    const root = mounted(propsOf({ services }));
    button(root, 'Choose image').click();
    await opened();
    expect(root.querySelector('dialog')?.textContent).toContain(
      'There are no images to choose.',
    );
    root.remove();
  });

  it('writes nothing when the dialog is cancelled', async () => {
    const { services } = sourceServices();
    const onChange = vi.fn();
    const root = mounted(propsOf({ services, onChange }));
    button(root, 'Choose image').click();
    await opened();
    button(root, 'Cancel').click();
    await opened();
    expect(onChange).not.toHaveBeenCalled();
    expect(root.querySelector('dialog')).toBeNull();
    root.remove();
  });

  it('puts the focus on Choose image after Clear, and turns both off in a disabled field', () => {
    const { services } = sourceServices();
    const root = mounted(propsOf({ services, value: '../assets/first.png' }));
    button(root, 'Clear').click();
    expect(document.activeElement).toBe(button(root, 'Choose image'));
    root.remove();
    const disabled = mount(propsOf({ services, disabled: true }));
    expect(button(disabled, 'Choose image').disabled).toBe(true);
    expect(button(disabled, 'Upload image').disabled).toBe(true);
  });

  it('keeps the upload beside the choice', async () => {
    const { services } = sourceServices();
    const onChange = vi.fn();
    const root = mount(propsOf({ services, onChange }));
    choose(root, new File(['png'], 'a.png', { type: 'image/png' }));
    await settled();
    expect(onChange).toHaveBeenCalledWith(MEDIA.url);
  });
});

describe('ImageField upload while signed out', () => {
  it('says nothing under the field', async () => {
    const upload = vi.fn(() =>
      Promise.resolve<ApiResult<MediaBody>>({
        ok: false,
        failure: {
          kind: 'http',
          status: 401,
          text: 'You are signed out.',
          code: 'signed-out',
          body: { error: 'signed-out', message: 'You are signed out.' },
        },
      }),
    );
    const root = mount(propsOf({ services: servicesWith(upload) }));
    choose(root, new File(['png'], 'a.png', { type: 'image/png' }));
    await settled();
    expect(upload).toHaveBeenCalledOnce();
    expect(root.querySelector('p.error')).toBeNull();
  });
});
