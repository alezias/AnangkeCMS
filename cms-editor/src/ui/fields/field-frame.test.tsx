// @vitest-environment happy-dom
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { en } from '../../strings/en.ts';
import {
  CodeContext,
  FieldFrame,
  type FieldFrameProps,
} from './field-frame.tsx';
import type { FieldPreview, FieldProps } from './field-props.ts';

const mounted: HTMLElement[] = [];

function propsOf(overrides: Partial<FieldFrameProps> = {}): FieldFrameProps {
  return {
    id: 'address',
    label: 'Address',
    value: '/blog',
    required: false,
    nullable: false,
    disabled: false,
    note: undefined,
    error: undefined,
    options: [],
    dateTime: false,
    collection: undefined,
    thumbnail: undefined,
    previewOrigin: undefined,
    services: {} as FieldProps['services'],
    strings: en,
    onChange: vi.fn(),
    children: <input id="address" />,
    ...overrides,
  };
}

async function mount(props: FieldFrameProps): Promise<HTMLElement> {
  const root = document.createElement('div');
  mounted.push(root);
  document.body.append(root);
  await act(() => {
    render(<FieldFrame {...props} />, root);
  });
  return root;
}

/** Mounts the frame under the values of its codes: `codes` names the value each code draws, and a code it lacks stays as written. */
async function mountWithCodes(
  props: FieldFrameProps,
  codes: Record<string, string>,
): Promise<HTMLElement> {
  const root = document.createElement('div');
  mounted.push(root);
  document.body.append(root);
  const codeText = (name: string) =>
    Object.hasOwn(codes, name) ? codes[name] : undefined;
  await act(() => {
    render(
      <CodeContext.Provider value={codeText}>
        <FieldFrame {...props} />
      </CodeContext.Provider>,
      root,
    );
  });
  return root;
}

afterEach(async () => {
  for (const root of mounted.splice(0)) {
    await act(() => {
      render(null, root);
    });
    root.remove();
  }
});

describe('the Go to this page button of a field', () => {
  it('is absent when the field names no page', async () => {
    const root = await mount(propsOf());
    expect(root.querySelector('button')).toBeNull();
  });

  it('opens the page when it is pressed, and is marked as a preview action', async () => {
    const onGoToPage = vi.fn();
    const root = await mount(propsOf({ onGoToPage }));
    const button = root.querySelector<HTMLButtonElement>('button');
    expect(button?.textContent).toBe('Go to this page');
    expect(button?.getAttribute('data-preview-action')).toBe('go');
    await act(() => {
      button?.click();
    });
    expect(onGoToPage).toHaveBeenCalledTimes(1);
  });
});

describe('a field that the page hides at the size of the preview', () => {
  it('has a note, and a link that shows the field as the icon does', async () => {
    const onShow = vi.fn();
    const root = await mount(
      propsOf({
        preview: {
          mark: undefined,
          hasBody: true,
          result: 'size',
          sizeLink: 'See it in Mobile',
          onShow,
        },
      }),
    );
    expect(root.querySelector('[role="status"]')?.textContent).toBe(
      'Not visible at this screen size.',
    );
    const link = root.querySelector<HTMLButtonElement>(
      '[data-preview-action="size"]',
    );
    expect(link?.textContent).toBe('See it in Mobile');
    link?.click();
    expect(onShow).toHaveBeenCalledOnce();
  });

  it('has neither once the page has no place for it', async () => {
    const root = await mount(
      propsOf({
        preview: {
          mark: undefined,
          hasBody: false,
          result: 'size',
          onShow: vi.fn(),
        },
      }),
    );
    expect(root.querySelector('.note')).toBeNull();
  });
});

describe('the help text of a field: at most two drawn lines', () => {
  // Lines of 18 px: a text of 36 px is two lines, one of 54 px is three.
  const TWO_LINES = 36;
  const THREE_LINES = 54;
  let resized: ResizeObserverCallback = () => undefined;

  beforeEach(() => {
    vi.stubGlobal('getComputedStyle', () => ({ lineHeight: '18px' }));
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: ResizeObserverCallback) {
          resized = callback;
        }
        observe(): void {}
        disconnect(): void {}
      },
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function drawnHeight(height: number) {
    return vi
      .spyOn(HTMLElement.prototype, 'scrollHeight', 'get')
      .mockReturnValue(height);
  }

  it('draws no button for a text of two lines', async () => {
    drawnHeight(TWO_LINES);
    const root = await mount(propsOf({ description: 'Two lines.' }));
    expect(root.querySelector('button')).toBeNull();
    expect(root.querySelector('.field-description')?.className).toBe(
      'field-description',
    );
  });

  it('folds a text of three lines behind a button named with the label, outside the text', async () => {
    drawnHeight(THREE_LINES);
    const root = await mount(propsOf({ description: 'Three lines.' }));
    const text = root.querySelector('[id="address%help"]');
    const button = root.querySelector<HTMLButtonElement>('button');
    expect(root.querySelector('.field-description')?.className).toBe(
      'field-description is-folded',
    );
    expect(text?.textContent).toBe('Three lines.');
    expect(text?.className).toBe('field-description-text');
    expect(text?.contains(button ?? null)).toBe(false);
    expect(button?.textContent).toBe('Show more');
    expect(button?.getAttribute('aria-label')).toBe('Show more: Address');
    expect(button?.getAttribute('aria-expanded')).toBe('false');
    expect(button?.getAttribute('aria-controls')).toBe('address%help');
  });

  it('opens the whole text on the button, and folds it again', async () => {
    drawnHeight(THREE_LINES);
    const root = await mount(propsOf({ description: 'Three lines.' }));
    const button = root.querySelector<HTMLButtonElement>('button');
    await act(() => {
      button?.click();
    });
    expect(button?.textContent).toBe('Show less');
    expect(button?.getAttribute('aria-expanded')).toBe('true');
    expect(root.querySelector('.field-description')?.className).toBe(
      'field-description is-open',
    );
    await act(() => {
      button?.click();
    });
    expect(button?.textContent).toBe('Show more');
    expect(root.querySelector('.field-description')?.className).toBe(
      'field-description is-folded',
    );
  });

  it('counts the lines again when the width changes', async () => {
    const height = drawnHeight(THREE_LINES);
    const root = await mount(propsOf({ description: 'Text.' }));
    expect(root.querySelector('button')).not.toBeNull();
    height.mockReturnValue(TWO_LINES);
    await act(() => {
      resized([], {} as ResizeObserver);
    });
    expect(root.querySelector('button')).toBeNull();
    height.mockReturnValue(THREE_LINES);
    await act(() => {
      resized([], {} as ResizeObserver);
    });
    expect(root.querySelector('button')?.textContent).toBe('Show more');
  });

  it('draws no button for a hidden text, and keeps it for aria-describedby', async () => {
    drawnHeight(THREE_LINES);
    const root = await mount(
      propsOf({ description: 'Three lines.', descriptionHidden: true }),
    );
    expect(
      root.querySelector('.field-description')?.hasAttribute('hidden'),
    ).toBe(true);
    expect(root.querySelector('button')).toBeNull();
    expect(root.querySelector('[id="address%help"]')?.textContent).toBe(
      'Three lines.',
    );
  });

  it('keeps the required mark and the error beside a folded text', async () => {
    drawnHeight(THREE_LINES);
    const root = await mount(
      propsOf({
        description: 'Three lines.',
        required: true,
        error: 'Required.',
      }),
    );
    expect(root.querySelector('.required')?.textContent).toBe('*');
    expect(root.querySelector('.error')?.textContent).toBe('Required.');
  });

  it('counts the lines once when the browser has no ResizeObserver', async () => {
    vi.stubGlobal('ResizeObserver', undefined);
    drawnHeight(THREE_LINES);
    const root = await mount(propsOf({ description: 'Three lines.' }));
    expect(root.querySelector('button')?.textContent).toBe('Show more');
  });

  it('draws each code with its value beside it, and folds a long text with codes like any other', async () => {
    drawnHeight(THREE_LINES);
    const root = await mountWithCodes(
      propsOf({
        description:
          'Ship from {store}, above {threshold}, {threshold}, {ghost}.',
      }),
      { store: 'Shop', threshold: '30' },
    );
    const chips = [...root.querySelectorAll('.code-value')];
    expect(chips.map((chip) => chip.textContent)).toEqual([
      '{store} Shop',
      '{threshold} 30',
      '{threshold} 30',
    ]);
    expect(root.querySelector('[id="address%help"]')?.textContent).toBe(
      'Ship from {store} Shop, above {threshold} 30, {threshold} 30, {ghost}.',
    );
    expect(root.querySelector('.field-description')?.className).toBe(
      'field-description is-folded',
    );
    expect(root.querySelector('button')?.textContent).toBe('Show more');
  });

  it('draws a code without a value as it is written, and never as HTML', async () => {
    drawnHeight(TWO_LINES);
    const root = await mountWithCodes(
      propsOf({ description: '{tag} <b>x</b> {tag}' }),
      { tag: '<i>y</i>' },
    );
    expect(root.querySelector('.code-value i')).toBeNull();
    expect(root.querySelector('.code-value b')?.textContent).toBe('<i>y</i>');
    expect(root.querySelector('[id="address%help"]')?.textContent).toBe(
      '{tag} <i>y</i> <b>x</b> {tag} <i>y</i>',
    );
  });
});

function previewOf(overrides: Partial<FieldPreview> = {}): FieldPreview {
  return {
    mark: undefined,
    hasBody: true,
    result: undefined,
    onShow: vi.fn(),
    ...overrides,
  };
}

describe('the Show in preview icon of a field', () => {
  it('sits in the field, named and tipped with its words, and is absent for a field with no body', async () => {
    const root = await mount(propsOf({ preview: previewOf() }));
    const icon = root.querySelector('.field > .preview-icon');
    expect(icon?.tagName).toBe('BUTTON');
    expect(icon?.getAttribute('aria-label')).toBe(en.showInPreview);
    expect(icon?.getAttribute('data-tip')).toBe(en.showInPreview);
    expect(icon?.getAttribute('data-preview-action')).toBe('show');
    const none = await mount(
      propsOf({ preview: previewOf({ hasBody: false }) }),
    );
    expect(none.querySelector('.preview-icon')).toBeNull();
    expect(none.querySelector('.field-preview')).toBeNull();
  });

  it('asks for one scroll on each press, and leaves the focus to the control', async () => {
    const preview = previewOf();
    const root = await mount(propsOf({ preview }));
    root.querySelector<HTMLButtonElement>('.preview-icon')?.click();
    expect(preview.onShow).toHaveBeenCalledOnce();
    expect(root.querySelector('input')?.id).toBe('address');
  });

  it('draws the note of a page that hides the field, or has no such field, under the field', async () => {
    const hidden = await mount(
      propsOf({ preview: previewOf({ result: 'hidden' }) }),
    );
    expect(
      hidden.querySelector('.field > .note[role="status"]')?.textContent,
    ).toBe(en.hiddenOnPage);
    const missing = await mount(
      propsOf({ preview: previewOf({ result: 'no' }) }),
    );
    expect(
      missing.querySelector('.field > .note[role="status"]')?.textContent,
    ).toBe(en.notFoundOnPage);
    const answered = await mount(
      propsOf({ preview: previewOf({ result: 'hidden' }), label: 'Title' }),
    );
    expect(answered.querySelector('[role="status"]')).not.toBeNull();
    const none = await mount(propsOf({ preview: previewOf() }));
    expect(none.querySelector('[role="status"]')).toBeNull();
  });

  it('ends a row of one value, after its mark and Undo, and names the control by its label alone', async () => {
    const root = await mount(
      propsOf({
        label: 'Tags 2',
        description: 'Tag note',
        descriptionHidden: true,
        preview: previewOf({ result: 'hidden' }),
        mark: <i class="mark" />,
        undo: <b class="undo" />,
        rowEnd: <u class="buttons" />,
      }),
    );
    expect(
      [...(root.querySelector('.row-end')?.children ?? [])].map(
        (child) => child.className,
      ),
    ).toStrictEqual(['row-mark', 'undo', 'preview-icon', 'buttons']);
    expect(root.querySelector('.row-mark > .mark')).not.toBeNull();
    expect(root.querySelector('.label-line')).toBeNull();
    const name = root.querySelector('label.row-mark');
    expect(name?.textContent).toBe('Tags 2');
    expect(name?.getAttribute('for')).toBe('address');
    expect(
      root
        .querySelector('.row-control > .field-description')
        ?.hasAttribute('hidden'),
    ).toBe(true);
    expect(root.querySelector('.row-notes > .note')?.textContent).toBe(
      en.hiddenOnPage,
    );
  });

  it('draws no icon at the end of a row with no body', async () => {
    const root = await mount(
      propsOf({
        label: 'Tags 1',
        preview: previewOf({ hasBody: false }),
        rowEnd: <u class="buttons" />,
      }),
    );
    expect(root.querySelector('.preview-icon')).toBeNull();
    expect(root.querySelector('.row-notes')?.children).toHaveLength(0);
  });
});
