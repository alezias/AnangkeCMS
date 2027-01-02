// @vitest-environment happy-dom

import type { PublicMediaFile } from 'cms-contract';
import { render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiResult } from '../../api/api.ts';
import { en } from '../../strings/en.ts';
import {
  PublicImagePicker,
  type PublicImagePickerProps,
} from './public-image-picker.tsx';

type Answer = ApiResult<{
  files: readonly PublicMediaFile[];
  truncated: boolean;
}>;

/** `count` files, /images/img-001.png and on. */
function filesOf(count: number): PublicMediaFile[] {
  return Array.from({ length: count }, (_, n) => ({
    path: `/images/img-${String(n + 1).padStart(3, '0')}.png`,
    size: n + 1,
  }));
}

const okWith = (files: PublicMediaFile[], truncated = false): Answer => ({
  ok: true,
  body: { files, truncated },
});

const roots: HTMLElement[] = [];

/** Renders the picker with the answers of the listing, in order. */
function mount(
  answers: Answer[],
  overrides: Partial<PublicImagePickerProps> = {},
): { root: HTMLElement; list: ReturnType<typeof vi.fn> } {
  const list = vi.fn(() => Promise.resolve(answers.shift() as Answer));
  const root = document.createElement('div');
  document.body.append(root);
  roots.push(root);
  render(
    <PublicImagePicker
      current=""
      services={{
        uploadImage: () => Promise.reject(new Error('not used')),
        listCollection: () => Promise.reject(new Error('not used')),
        listPublicImages: list,
      }}
      strings={en}
      onChoose={() => undefined}
      onClose={() => undefined}
      {...overrides}
    />,
    root,
  );
  return { root, list };
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 30));

function button(root: ParentNode, name: string): HTMLButtonElement {
  const found = [...root.querySelectorAll('button')].find(
    (item) => item.textContent === name,
  );
  if (found === undefined) throw new Error(`no button ${name}`);
  return found;
}

const names = (root: ParentNode) =>
  [...root.querySelectorAll('.picker-name')].map((item) => item.textContent);

/** The names of the images that carry the Selected mark. */
const markedNames = (root: ParentNode) =>
  [...root.querySelectorAll('.picker-mark')].map(
    (mark) => mark.closest('label')?.querySelector('.picker-name')?.textContent,
  );

function pick(root: ParentNode, name: string): void {
  const radio = [
    ...root.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
  ].find((item) => item.closest('label')?.textContent?.includes(name));
  if (radio === undefined) throw new Error(`no image ${name}`);
  radio.dispatchEvent(new Event('change', { bubbles: true }));
}

function search(root: ParentNode, text: string): void {
  const input = root.querySelector<HTMLInputElement>('input[type="search"]');
  if (input === null) throw new Error('no search');
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

let showModal: ReturnType<typeof vi.fn<() => void>>;
beforeEach(() => {
  showModal = vi.fn<() => void>(function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  });
  HTMLDialogElement.prototype.showModal = showModal;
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
});

describe('PublicImagePicker: the dialog', () => {
  it('opens as a native modal dialog, named by its title, with the search box first', async () => {
    const { root } = mount([okWith(filesOf(2))]);
    await settled();
    const dialog = root.querySelector('dialog');
    expect(showModal).toHaveBeenCalledTimes(1);
    expect(dialog?.getAttribute('aria-labelledby')).toBe('picker-title');
    expect(dialog?.getAttribute('role')).toBeNull();
    expect(dialog?.getAttribute('aria-modal')).toBeNull();
    expect(root.querySelector('#picker-title')?.textContent).toBe(
      'Choose an image',
    );
    const field = dialog?.querySelector('input');
    expect(field?.getAttribute('type')).toBe('search');
    expect(field?.getAttribute('aria-label')).toBe('Search images');
    expect(field?.hasAttribute('autofocus')).toBe(true);
  });

  it.each([
    ['with images', filesOf(2)],
    ['with none', []],
  ])(
    'says where a new picture goes, as the description of the dialog: %s',
    async (_name, files) => {
      const { root } = mount([okWith(files)]);
      await settled();
      expect(
        root.querySelector('dialog')?.getAttribute('aria-describedby'),
      ).toBe('picker-help');
      expect(root.querySelector('#picker-help')?.textContent).toBe(
        'To add a new one, use Upload image.',
      );
    },
  );

  it('tells its owner when it closes, by any way', async () => {
    const onClose = vi.fn();
    const { root } = mount([okWith(filesOf(1))], { onClose });
    await settled();
    root.querySelector('dialog')?.dispatchEvent(new Event('close'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('cancels with a method=dialog form button', async () => {
    const { root } = mount([okWith(filesOf(1))]);
    await settled();
    const cancel = button(root, 'Cancel');
    expect(cancel.getAttribute('type')).toBe('submit');
    expect(cancel.closest('form')?.getAttribute('method')).toBe('dialog');
  });

  it('draws Use this image as the filled call to action, and Cancel beside it at the same size', async () => {
    const { root } = mount([okWith(filesOf(1))]);
    await settled();
    expect(button(root, 'Use this image').className).toBe('btn-cta btn-filled');
    expect(button(root, 'Cancel').className).toBe('btn-cta');
  });
});

describe('PublicImagePicker: the listing', () => {
  it('says it is loading, then shows the grid', async () => {
    const { root } = mount([okWith(filesOf(2))]);
    expect(root.querySelector('[role="status"]')?.textContent).toBe(
      'Loading images…',
    );
    await settled();
    expect(root.textContent).not.toContain('Loading images…');
    expect(names(root)).toStrictEqual(['img-001.png', 'img-002.png']);
    expect(
      root.querySelector('[role="radiogroup"]')?.getAttribute('aria-label'),
    ).toBe('Images in the public folder');
    expect(root.querySelector('.picker-count')?.textContent).toBe(
      'Showing 1 to 2 of 2',
    );
  });

  it('draws each image as a lazy thumbnail from the CMS, with its name as the caption', async () => {
    const { root } = mount([okWith([{ path: '/images/b%20c.png', size: 1 }])]);
    await settled();
    const image = root.querySelector('img');
    expect(image?.getAttribute('src')).toBe('/media/public/images/b%20c.png');
    expect(image?.getAttribute('alt')).toBe('');
    expect(image?.getAttribute('loading')).toBe('lazy');
    expect(image?.getAttribute('decoding')).toBe('async');
    expect(names(root)).toStrictEqual(['b c.png']);
    expect(
      root.querySelector('input[type="radio"]')?.getAttribute('value'),
    ).toBe('/images/b%20c.png');
  });

  it('lists the images in the form of the value the field holds', async () => {
    const { list } = mount([okWith([])], { current: '/docs/images/a.png' });
    await settled();
    expect(list).toHaveBeenCalledExactlyOnceWith('/docs/images/a.png');
  });

  it('says a listing the server refused with the text of its answer', async () => {
    const { root } = mount([
      {
        ok: false,
        failure: { kind: 'http', status: 500, text: 'The site is down' },
      },
    ]);
    await settled();
    expect(root.querySelector('[role="alert"]')?.textContent).toBe(
      'The images could not be loaded: The site is down',
    );
  });

  it('shows a failure, and reads the listing again on Try again', async () => {
    const { root, list } = mount([
      { ok: false, failure: { kind: 'network', status: 0, text: 'offline' } },
      okWith(filesOf(1)),
    ]);
    await settled();
    expect(root.querySelector('[role="alert"]')?.textContent).toBe(
      'Could not reach the server.',
    );
    expect(root.querySelector('.picker-grid')).toBeNull();
    button(root, 'Try again').click();
    await settled();
    expect(list).toHaveBeenCalledTimes(2);
    expect(root.querySelector('[role="alert"]')).toBeNull();
    expect(names(root)).toStrictEqual(['img-001.png']);
  });

  it('says so when the public folder has no images', async () => {
    const { root } = mount([okWith([])]);
    await settled();
    expect(root.querySelector('dialog p:not(#picker-help)')?.textContent).toBe(
      'There are no images in the public folder.',
    );
    expect(root.querySelector('.picker-grid')).toBeNull();
    expect(root.querySelector('.picker-pages')).toBeNull();
  });

  it('says the list is cut when the server truncated it, and only then', async () => {
    const { root } = mount([okWith(filesOf(3), true)]);
    await settled();
    expect(root.querySelector('.note')?.textContent).toBe(
      'The list stops at 3 images, so some images are not shown.',
    );
    const whole = mount([okWith(filesOf(3))]);
    await settled();
    expect(whole.root.querySelector('.note')).toBeNull();
  });
});

describe('PublicImagePicker: search and pages', () => {
  it('filters as the user types, and says when nothing matches', async () => {
    const { root } = mount([
      okWith([
        { path: '/images/cat.png', size: 1 },
        { path: '/images/dog.png', size: 1 },
      ]),
    ]);
    await settled();
    search(root, 'CAT');
    await settled();
    expect(names(root)).toStrictEqual(['cat.png']);
    expect(root.querySelector('.picker-count')?.textContent).toBe(
      'Showing 1 to 1 of 1',
    );
    search(root, ' fish ');
    await settled();
    expect(root.querySelector('[role="status"]')?.textContent).toBe(
      'No images match "fish".',
    );
    expect(root.querySelector('.picker-grid')).toBeNull();
  });

  it('pages 24 at a time, with Previous off on the first page and Next off on the last', async () => {
    const { root } = mount([okWith(filesOf(30))]);
    await settled();
    expect(names(root)).toHaveLength(24);
    expect(root.querySelector('.picker-count')?.textContent).toBe(
      'Showing 1 to 24 of 30',
    );
    expect(root.querySelector('.picker-pages span')?.textContent).toBe(
      'Page 1 of 2',
    );
    expect(button(root, 'Previous page').disabled).toBe(true);
    expect(button(root, 'Next page').disabled).toBe(false);
    button(root, 'Next page').click();
    await settled();
    expect(names(root)).toStrictEqual(
      filesOf(30)
        .slice(24)
        .map((file) => file.path.slice(8)),
    );
    expect(root.querySelector('.picker-count')?.textContent).toBe(
      'Showing 25 to 30 of 30',
    );
    expect(root.querySelector('.picker-pages span')?.textContent).toBe(
      'Page 2 of 2',
    );
    expect(button(root, 'Next page').disabled).toBe(true);
    button(root, 'Previous page').click();
    await settled();
    expect(root.querySelector('.picker-pages span')?.textContent).toBe(
      'Page 1 of 2',
    );
  });

  it('goes back to the first page when the search changes', async () => {
    const { root } = mount([okWith(filesOf(30))]);
    await settled();
    button(root, 'Next page').click();
    await settled();
    search(root, 'img');
    await settled();
    expect(root.querySelector('.picker-pages span')?.textContent).toBe(
      'Page 1 of 2',
    );
  });
});

describe('PublicImagePicker: a choice that leaves the screen', () => {
  it('shows the pending file name beside the confirm button, and nothing when none is chosen', async () => {
    const { root } = mount([okWith(filesOf(2))]);
    await settled();
    expect(root.querySelector('.picker-pending')).toBeNull();
    pick(root, 'img-002.png');
    await settled();
    expect(root.querySelector('.picker-pending')?.textContent).toBe(
      'Selected: img-002.png',
    );
    expect(root.querySelector('.picker-pending')?.getAttribute('role')).toBe(
      'status',
    );
  });

  it('drops the choice when a search leaves it off the page, and disables the confirm button', async () => {
    const onChoose = vi.fn();
    const { root } = mount([okWith(filesOf(5))], { onChoose });
    await settled();
    pick(root, 'img-005.png');
    await settled();
    await search(root, 'img-001');
    expect(names(root)).toStrictEqual(['img-001.png']);
    expect(root.querySelector('.picker-pending')).toBeNull();
    expect(button(root, 'Use this image').disabled).toBe(true);
    // The choice does not come back when the search is cleared.
    await search(root, '');
    expect(root.querySelector('.picker-mark')).toBeNull();
    expect(button(root, 'Use this image').disabled).toBe(true);
    expect(onChoose).not.toHaveBeenCalled();
  });

  it('keeps the choice when a search still shows it', async () => {
    const { root } = mount([okWith(filesOf(5))]);
    await settled();
    pick(root, 'img-002.png');
    await settled();
    await search(root, 'img-00');
    expect(markedNames(root)).toStrictEqual(['img-002.png']);
    expect(button(root, 'Use this image').disabled).toBe(false);
    expect(root.querySelector('.picker-pending')?.textContent).toBe(
      'Selected: img-002.png',
    );
  });

  it('drops the choice when a search finds nothing, and when the search is typed back', async () => {
    const { root } = mount([okWith(filesOf(3))]);
    await settled();
    pick(root, 'img-002.png');
    await settled();
    await search(root, 'zzz');
    expect(root.querySelector('.picker-grid')).toBeNull();
    expect(button(root, 'Use this image').disabled).toBe(true);
    expect(root.querySelector('.picker-pending')).toBeNull();
    await search(root, 'img');
    expect(root.querySelector('.picker-mark')).toBeNull();
    expect(button(root, 'Use this image').disabled).toBe(true);
  });

  it('drops the choice when the page changes, in both directions', async () => {
    const { root } = mount([okWith(filesOf(30))]);
    await settled();
    pick(root, 'img-001.png');
    await settled();
    button(root, 'Next page').click();
    await settled();
    expect(root.querySelector('.picker-pending')).toBeNull();
    expect(button(root, 'Use this image').disabled).toBe(true);
    pick(root, 'img-025.png');
    await settled();
    button(root, 'Previous page').click();
    await settled();
    expect(root.querySelector('.picker-pending')).toBeNull();
    expect(button(root, 'Use this image').disabled).toBe(true);
    expect(root.querySelector('.picker-mark')).toBeNull();
  });
});

describe('PublicImagePicker: a search typed while the listing loads', () => {
  it('does not select the current image when the search excludes it, nor change the page', async () => {
    const root = document.createElement('div');
    document.body.append(root);
    roots.push(root);
    let resolve: (answer: Answer) => void = () => undefined;
    const list = vi.fn(
      () =>
        new Promise<Answer>((done) => {
          resolve = done;
        }),
    );
    render(
      <PublicImagePicker
        current="/images/img-040.png"
        services={{
          uploadImage: () => Promise.reject(new Error('not used')),
          listCollection: () => Promise.reject(new Error('not used')),
          listPublicImages: list,
        }}
        strings={en}
        onChoose={() => undefined}
        onClose={() => undefined}
      />,
      root,
    );
    await settled();
    await search(root, 'img-00');
    resolve(okWith(filesOf(60)));
    await settled();
    expect(root.querySelector('.picker-pages span')?.textContent).toBe(
      'Page 1 of 1',
    );
    expect(markedNames(root)).toStrictEqual([]);
    expect(root.querySelector('.picker-pending')).toBeNull();
    expect(button(root, 'Use this image').disabled).toBe(true);
  });

  it('leaves a search with no result without a choice', async () => {
    const root = document.createElement('div');
    document.body.append(root);
    roots.push(root);
    let resolve: (answer: Answer) => void = () => undefined;
    render(
      <PublicImagePicker
        current="/images/img-002.png"
        services={{
          uploadImage: () => Promise.reject(new Error('not used')),
          listCollection: () => Promise.reject(new Error('not used')),
          listPublicImages: () =>
            new Promise<Answer>((done) => {
              resolve = done;
            }),
        }}
        strings={en}
        onChoose={() => undefined}
        onClose={() => undefined}
      />,
      root,
    );
    await settled();
    await search(root, 'zzz');
    resolve(okWith(filesOf(3)));
    await settled();
    expect(root.querySelector('.picker-grid')).toBeNull();
    expect(button(root, 'Use this image').disabled).toBe(true);
    expect(root.querySelector('.picker-pending')).toBeNull();
  });

  it('selects the current image when the search shows it on the first page, and keeps the page', async () => {
    const root = document.createElement('div');
    document.body.append(root);
    roots.push(root);
    let resolve: (answer: Answer) => void = () => undefined;
    render(
      <PublicImagePicker
        current="/images/img-002.png"
        services={{
          uploadImage: () => Promise.reject(new Error('not used')),
          listCollection: () => Promise.reject(new Error('not used')),
          listPublicImages: () =>
            new Promise<Answer>((done) => {
              resolve = done;
            }),
        }}
        strings={en}
        onChoose={() => undefined}
        onClose={() => undefined}
      />,
      root,
    );
    await settled();
    await search(root, 'img-00');
    resolve(okWith(filesOf(60)));
    await settled();
    expect(markedNames(root)).toStrictEqual(['img-002.png']);
    expect(button(root, 'Use this image').disabled).toBe(false);
    expect(root.querySelector('.picker-pages span')?.textContent).toBe(
      'Page 1 of 1',
    );
  });

  it('does not select a current image that the search shows only on a later page', async () => {
    const root = document.createElement('div');
    document.body.append(root);
    roots.push(root);
    let resolve: (answer: Answer) => void = () => undefined;
    render(
      <PublicImagePicker
        current="/images/img-030.png"
        services={{
          uploadImage: () => Promise.reject(new Error('not used')),
          listCollection: () => Promise.reject(new Error('not used')),
          listPublicImages: () =>
            new Promise<Answer>((done) => {
              resolve = done;
            }),
        }}
        strings={en}
        onChoose={() => undefined}
        onClose={() => undefined}
      />,
      root,
    );
    await settled();
    await search(root, 'img');
    resolve(okWith(filesOf(60)));
    await settled();
    expect(root.querySelector('.picker-pages span')?.textContent).toBe(
      'Page 1 of 3',
    );
    expect(markedNames(root)).toStrictEqual([]);
    expect(button(root, 'Use this image').disabled).toBe(true);
  });
});

describe('PublicImagePicker: the choice', () => {
  it('starts with nothing chosen, and Use this image off', async () => {
    const { root } = mount([okWith(filesOf(2))]);
    await settled();
    expect(button(root, 'Use this image').disabled).toBe(true);
    expect(root.querySelector('.picker-mark')).toBeNull();
    expect(
      [...root.querySelectorAll<HTMLInputElement>('input[type="radio"]')].some(
        (radio) => radio.checked,
      ),
    ).toBe(false);
  });

  it('marks the chosen image with the word Selected and a check, and moves it', async () => {
    const { root } = mount([okWith(filesOf(2))]);
    await settled();
    pick(root, 'img-002.png');
    await settled();
    expect(
      [...root.querySelectorAll('.picker-mark')].map(
        (mark) => mark.textContent,
      ),
    ).toStrictEqual(['✓ Selected']);
    expect(markedNames(root)).toStrictEqual(['img-002.png']);
    expect(button(root, 'Use this image').disabled).toBe(false);
    pick(root, 'img-001.png');
    await settled();
    expect(markedNames(root)).toStrictEqual(['img-001.png']);
  });

  it('gives the chosen path to its owner and closes the dialog', async () => {
    const onChoose = vi.fn();
    const onClose = vi.fn();
    const { root } = mount([okWith(filesOf(2))], { onChoose, onClose });
    await settled();
    pick(root, 'img-002.png');
    await settled();
    button(root, 'Use this image').click();
    expect(onChoose).toHaveBeenCalledExactlyOnceWith('/images/img-002.png');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(root.querySelector('dialog')?.hasAttribute('open')).toBe(false);
  });

  it('starts with the current image selected, on its page', async () => {
    const { root } = mount([okWith(filesOf(60))], {
      current: '/images/img-030.png',
    });
    await settled();
    expect(root.querySelector('.picker-pages span')?.textContent).toBe(
      'Page 2 of 3',
    );
    expect(markedNames(root)).toStrictEqual(['img-030.png']);
    expect(button(root, 'Use this image').disabled).toBe(false);
  });

  it('starts with nothing selected when the current value is not listed', async () => {
    const { root } = mount([okWith(filesOf(2))], {
      current: '/images/gone.png',
    });
    await settled();
    expect(root.querySelector('.picker-mark')).toBeNull();
    expect(root.querySelector('.picker-pages span')?.textContent).toBe(
      'Page 1 of 1',
    );
  });

  it('does nothing when the choose button is pressed with no selection', async () => {
    const onChoose = vi.fn();
    const { root } = mount([okWith(filesOf(1))], { onChoose });
    await settled();
    const choose = button(root, 'Use this image');
    choose.disabled = false;
    choose.click();
    expect(onChoose).not.toHaveBeenCalled();
  });
});

describe('PublicImagePicker: only the images scroll', () => {
  const images = (root: ParentNode): HTMLElement => {
    const found = root.querySelector<HTMLElement>('.picker-images');
    if (found === null) throw new Error('no images part');
    return found;
  };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps the search and the count above the images and the buttons below them', async () => {
    const { root } = mount([okWith(filesOf(30), true)]);
    await settled();
    expect(
      [...(root.querySelector('dialog')?.children ?? [])].map(
        (part) => part.className,
      ),
    ).toStrictEqual([
      'picker-top',
      'picker-images',
      'picker-address',
      'picker-bottom',
    ]);
    expect(root.querySelector('.picker-top .picker-search')).not.toBeNull();
    expect(root.querySelector('.picker-top .picker-count')).not.toBeNull();
    expect(images(root).querySelector('.picker-grid')).not.toBeNull();
    expect(images(root).querySelector('.note')).not.toBeNull();
    const bottom = root.querySelector('.picker-bottom');
    expect(bottom?.querySelector('.picker-pages')).not.toBeNull();
    expect(bottom?.querySelector('.picker-actions')).not.toBeNull();
  });

  it.each([
    ['loading', [okWith([])], 'Loading images…', false],
    ['nothing in the folder', [okWith([])], 'no images in the public', true],
  ])(
    'says %s in the place of the images',
    async (_name, answers, text, wait) => {
      const { root } = mount(answers);
      if (wait) await settled();
      expect(images(root).textContent).toContain(text);
    },
  );

  it.each([
    ['another page', (root: ParentNode) => button(root, 'Next page').click()],
    ['a new search', (root: ParentNode) => search(root, 'img')],
  ])('starts at the top after %s', async (_name, act) => {
    const { root } = mount([okWith(filesOf(30))]);
    await vi.waitFor(() => button(root, 'Next page'));
    images(root).scrollTop = 200;
    act(root);
    expect(images(root).scrollTop).toBe(0);
  });

  it('starts at the top after the page before', async () => {
    const { root } = mount([okWith(filesOf(30))]);
    await vi.waitFor(() => button(root, 'Next page'));
    button(root, 'Next page').click();
    await vi.waitFor(() => button(root, 'Previous page'));
    images(root).scrollTop = 200;
    button(root, 'Previous page').click();
    expect(images(root).scrollTop).toBe(0);
  });

  it('brings the tile of the chosen image into view, on open and at each new choice', async () => {
    const into = vi
      .spyOn(HTMLElement.prototype, 'scrollIntoView')
      .mockImplementation(() => undefined);
    const brought = () =>
      into.mock.contexts.map(
        (tile) =>
          (tile as HTMLElement).querySelector('.picker-name')?.textContent,
      );
    const { root } = mount([okWith(filesOf(30))], {
      current: '/images/img-027.png',
    });
    await vi.waitFor(() => expect(brought().at(-1)).toBe('img-027.png'), 5_000);
    expect(into).toHaveBeenLastCalledWith({ block: 'nearest' });
    into.mockClear();
    pick(root, 'img-028.png');
    await vi.waitFor(
      () => expect(brought()).toStrictEqual(['img-028.png']),
      5_000,
    );
    into.mockClear();
    const gone = mount([okWith(filesOf(30))], { current: '/images/gone.png' });
    // The tile is brought into view as the pictures are drawn, so once they show there is nothing left to wait for.
    await vi.waitFor(
      () => expect(names(gone.root)).toContain('img-001.png'),
      5_000,
    );
    expect(into).not.toHaveBeenCalled();
    // Room for each wait above: the limit of a test would end it before theirs.
  }, 20_000);
});

describe('PublicImagePicker: Use a web address', () => {
  const REFUSED =
    'Enter an address that starts with https://. Addresses that start with http:, javascript: or data: cannot be used.';

  /** Opens the address box of a picker, and returns its input. */
  async function open(root: HTMLElement): Promise<HTMLInputElement> {
    button(root, 'Use a web address').click();
    await settled();
    const input = root.querySelector<HTMLInputElement>('input[type="url"]');
    if (input === null) throw new Error('no address input');
    return input;
  }

  async function type(input: HTMLInputElement, text: string): Promise<void> {
    input.value = text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await settled();
  }

  function key(input: HTMLInputElement, name: string): KeyboardEvent {
    const event = new KeyboardEvent('keydown', {
      key: name,
      bubbles: true,
      cancelable: true,
    });
    input.dispatchEvent(event);
    return event;
  }

  it('opens and closes the box with its button, marks it expanded and focuses the input', async () => {
    const { root } = mount([okWith([])]);
    await settled();
    const toggle = button(root, 'Use a web address');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(root.querySelector('input[type="url"]')).toBeNull();
    const input = await open(root);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(input.getAttribute('placeholder')).toBe('https://');
    expect(input.closest('label')?.textContent).toBe('Web address');
    expect(document.activeElement).toBe(input);
    toggle.click();
    await settled();
    expect(root.querySelector('input[type="url"]')).toBeNull();
  });

  it('offers the address also when the listing failed', async () => {
    const { root } = mount([
      { ok: false, failure: { kind: 'network', text: 'gone' } } as Answer,
    ]);
    await settled();
    expect(await open(root)).not.toBeNull();
  });

  it.each([
    ['  https://cdn.example.com/a.png ', 'https://cdn.example.com/a.png'],
    ['HTTPS://CDN.Example.COM/A.png', 'https://cdn.example.com/A.png'],
  ])('hands over %j in its normal form, and closes', async (typed, value) => {
    const onChoose = vi.fn();
    const onClose = vi.fn();
    const { root } = mount([okWith([])], { onChoose, onClose });
    await type(await open(root), typed);
    button(root, 'Use this address').click();
    expect(onChoose).toHaveBeenCalledExactlyOnceWith(value);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('takes Enter, without submitting, and no other key', async () => {
    const onChoose = vi.fn();
    const { root } = mount([okWith([])], { onChoose });
    const input = await open(root);
    await type(input, 'https://cdn.example.com/a.png');
    expect(key(input, 'a').defaultPrevented).toBe(false);
    expect(onChoose).not.toHaveBeenCalled();
    expect(key(input, 'Enter').defaultPrevented).toBe(true);
    expect(onChoose).toHaveBeenCalledOnce();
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
  ])('refuses %j with a plain message and hands over nothing', async (text) => {
    const onChoose = vi.fn();
    const { root } = mount([okWith([])], { onChoose });
    const input = await open(root);
    await type(input, text);
    button(root, 'Use this address').click();
    await settled();
    expect(onChoose).not.toHaveBeenCalled();
    expect(root.querySelector('[role="alert"]')?.textContent).toBe(REFUSED);
    expect(input.getAttribute('aria-invalid')).toBe('true');
  });

  it('drops the message when the user types again, and when the box closes', async () => {
    const { root } = mount([okWith([])]);
    await settled();
    const input = await open(root);
    await type(input, 'http://a');
    button(root, 'Use this address').click();
    await settled();
    await type(input, 'https://a');
    expect(root.querySelector('[role="alert"]')).toBeNull();
    expect(input.getAttribute('aria-invalid')).toBeNull();
    await type(input, 'http://a');
    button(root, 'Use this address').click();
    await settled();
    button(root, 'Use a web address').click();
    await settled();
    expect(root.querySelector('[role="alert"]')).toBeNull();
    expect((await open(root)).value).toBe('');
  });
});
