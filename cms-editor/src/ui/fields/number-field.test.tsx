// @vitest-environment happy-dom
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { en } from '../../strings/en.ts';
import { es } from '../../strings/es.ts';
import type { FieldProps } from './field-props.ts';
import { NumberField } from './scalar-fields.tsx';

const mounted: HTMLElement[] = [];

function propsOf(overrides: Partial<FieldProps> = {}): FieldProps {
  return {
    id: 'n',
    label: 'Order',
    value: 3,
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
    ...overrides,
  };
}

async function mount(props: FieldProps): Promise<HTMLInputElement> {
  const root = document.createElement('div');
  mounted.push(root);
  document.body.append(root);
  await act(() => {
    render(<NumberField {...props} />, root);
  });
  return input(root);
}

async function draw(root: HTMLElement, props: FieldProps): Promise<void> {
  await act(() => {
    render(<NumberField {...props} />, root);
  });
}

function input(root: HTMLElement): HTMLInputElement {
  const found = root.querySelector('input');
  if (found === null) throw new Error('no input');
  return found;
}

function rootOf(): HTMLElement {
  const root = document.createElement('div');
  mounted.push(root);
  document.body.append(root);
  return root;
}

function unreadOf({
  scope = '1/a',
  text,
}: {
  scope?: string;
  text?: string;
} = {}) {
  return { scope, text, hold: vi.fn() };
}

async function type(box: HTMLInputElement, text: string): Promise<void> {
  await act(() => {
    box.value = text;
    box.dispatchEvent(new Event('input'));
  });
}

function messageOf(box: HTMLInputElement): string | undefined {
  return (
    box.closest('.field')?.querySelector('.error')?.textContent ?? undefined
  );
}

function choicesIn(box: HTMLInputElement): HTMLButtonElement[] {
  return [
    ...(box
      .closest('.field')
      ?.querySelectorAll<HTMLButtonElement>('button.number-choice') ?? []),
  ];
}

afterEach(async () => {
  for (const root of mounted.splice(0)) {
    await act(() => {
      render(null, root);
    });
    root.remove();
  }
});

describe('NumberField', () => {
  it('shows the number of the draft, and the empty text for a draft without one', async () => {
    expect((await mount(propsOf({ value: 3 }))).value).toBe('3');
    expect((await mount(propsOf({ value: undefined }))).value).toBe('');
    expect((await mount(propsOf({ value: 'x' }))).value).toBe('');
  });

  it('is a text box with the keyboard of its kind of number', async () => {
    const decimal = await mount(propsOf());
    expect([decimal.type, decimal.inputMode]).toEqual(['text', 'decimal']);
    const whole = await mount(propsOf({ integer: true }));
    expect(whole.inputMode).toBe('numeric');
  });

  it('shows a number with the decimal sign of the editor, and asks nothing about it', async () => {
    const box = await mount(propsOf({ value: 1.125, strings: es }));
    expect(box.value).toBe('1,125');
    expect(box.getAttribute('aria-invalid')).toBeNull();
    expect((await mount(propsOf({ value: 1.125 }))).value).toBe('1.125');
  });

  it.each<[string, number]>([
    ['4.5', 4.5],
    ['12,50', 12.5],
    ['1.250,00', 1250],
    ['-3', -3],
  ])('writes %s as it is typed', async (text, number) => {
    const onChange = vi.fn();
    const box = await mount(propsOf({ onChange }));
    await type(box, text);
    expect(onChange).toHaveBeenCalledExactlyOnceWith(number);
  });

  it('says an emptied box is empty at once', async () => {
    const onChange = vi.fn();
    const box = await mount(propsOf({ onChange }));
    await type(box, '');
    expect(onChange).toHaveBeenCalledExactlyOnceWith('');
  });

  it.each(['-', '1e', '1.250.00'])(
    'waits for the box to be left before it says %s is no number',
    async (text) => {
      const onChange = vi.fn();
      const unread = unreadOf();
      const box = await mount(propsOf({ onChange, unread }));
      await type(box, text);
      expect(messageOf(box)).toBeUndefined();
      expect(unread.hold).toHaveBeenLastCalledWith(text);
      await act(() => {
        box.dispatchEvent(new Event('change'));
      });
      expect(messageOf(box)).toBe(en.notANumber);
      expect(onChange).not.toHaveBeenCalled();
    },
  );

  it('says at once that a text is no number, and lets it go when a number is typed', async () => {
    const onChange = vi.fn();
    const unread = unreadOf();
    const box = await mount(propsOf({ onChange, unread }));
    await type(box, '1.2.3');
    expect(messageOf(box)).toBe(en.notANumber);
    expect(box.getAttribute('aria-invalid')).toBe('true');
    expect(box.value).toBe('1.2.3');
    await type(box, '1.2');
    expect(messageOf(box)).toBeUndefined();
    expect(unread.hold).toHaveBeenLastCalledWith(undefined);
    expect(onChange).toHaveBeenCalledExactlyOnceWith(1.2);
  });

  it.each<[number, string, number]>([
    [0, '1250', 1250],
    [1, '1,25', 1.25],
  ])(
    'asks which number a text is that reads two ways, and writes choice %s',
    async (index, label, number) => {
      const onChange = vi.fn();
      const unread = unreadOf();
      const root = rootOf();
      const props = propsOf({ onChange, unread, strings: es });
      await draw(root, props);
      const box = input(root);
      await type(box, '1.250');
      expect(messageOf(box)).toBe('¿Cuál es? 1250 · 1,25');
      expect(onChange).not.toHaveBeenCalled();
      expect(unread.hold).toHaveBeenLastCalledWith('1.250');
      const choice = choicesIn(box)[index];
      expect(choice?.textContent).toBe(label);
      await act(() => {
        choice?.click();
      });
      expect(onChange).toHaveBeenCalledExactlyOnceWith(number);
      expect(unread.hold).toHaveBeenLastCalledWith(undefined);
      await draw(root, { ...props, value: number });
      expect(box.value).toBe(label);
      expect(messageOf(box)).toBeUndefined();
      expect(document.activeElement).toBe(box);
    },
  );

  it('asks nothing of a whole number', async () => {
    const onChange = vi.fn();
    const box = await mount(propsOf({ onChange, integer: true }));
    await type(box, '1.250');
    expect(onChange).toHaveBeenCalledExactlyOnceWith(1250);
    expect(messageOf(box)).toBeUndefined();
  });

  it('asks again when the form is drawn anew over a held text', async () => {
    const unread = unreadOf({ text: '1.250' });
    const box = await mount(propsOf({ unread }));
    expect(box.value).toBe('1.250');
    expect(choicesIn(box)).toHaveLength(2);
    expect(unread.hold).toHaveBeenLastCalledWith('1.250');
  });

  it('says a held partial text is no number when it is drawn anew', async () => {
    const box = await mount(propsOf({ unread: unreadOf({ text: '-' }) }));
    expect(messageOf(box)).toBe(en.notANumber);
  });

  it('takes the held text of the document the box is drawn for', async () => {
    const root = rootOf();
    await draw(root, propsOf({ unread: unreadOf({ text: '1.250' }) }));
    await draw(root, propsOf({ unread: unreadOf({ scope: '2/b' }) }));
    expect(input(root).value).toBe('3');
    expect(messageOf(input(root))).toBeUndefined();
  });

  it('lets a number that changes elsewhere win over a held text', async () => {
    const root = rootOf();
    const unread = unreadOf();
    await draw(root, propsOf({ unread }));
    await type(input(root), 'abc');
    await draw(root, propsOf({ unread, value: 8 }));
    expect(input(root).value).toBe('8');
    expect(messageOf(input(root))).toBeUndefined();
  });

  it('lets a value that was put back win over a held text', async () => {
    const root = rootOf();
    const unread = unreadOf();
    await draw(root, propsOf({ unread, putBack: 0 }));
    await type(input(root), '1.250');
    await draw(root, propsOf({ unread, putBack: 1 }));
    expect(input(root).value).toBe('3');
    expect(unread.hold).toHaveBeenLastCalledWith(undefined);
    expect(messageOf(input(root))).toBeUndefined();
  });

  it('keeps a held text of a box that is first drawn after a value was put back', async () => {
    const unread = unreadOf({ text: '1.250' });
    const box = await mount(propsOf({ unread, putBack: 2 }));
    expect(box.value).toBe('1.250');
  });

  it.each<[string, Partial<FieldProps>, number]>([
    ['ArrowUp', {}, 4],
    ['ArrowDown', {}, 2],
    ['ArrowUp', { step: 0.1, value: 0.2 }, 0.3],
    ['ArrowDown', { value: undefined }, -1],
  ])('changes the number with %s by the step', async (key, over, next) => {
    const onChange = vi.fn();
    const box = await mount(propsOf({ onChange, ...over }));
    const event = new KeyboardEvent('keydown', { key, cancelable: true });
    await act(() => {
      box.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(true);
    expect(onChange).toHaveBeenCalledExactlyOnceWith(next);
    expect(box.value).toBe(String(next));
  });

  it('drops the text when the form is drawn again without it, as after a discard', async () => {
    const root = rootOf();
    await draw(root, propsOf({ unread: unreadOf() }));
    await type(input(root), 'abc');
    await draw(root, propsOf({ unread: unreadOf({ scope: '2/a' }) }));
    expect(input(root).value).toBe('3');
    expect(input(root).getAttribute('aria-invalid')).toBeNull();
  });

  it.each<[string, KeyboardEventInit, Partial<FieldProps>]>([
    [
      'an arrow past the maximum',
      { key: 'ArrowUp' },
      { limits: { maximum: 3 } },
    ],
    [
      'an arrow past the minimum',
      { key: 'ArrowDown' },
      { limits: { minimum: 3 } },
    ],
    ['another key', { key: 'ArrowLeft' }, {}],
    ['a key with Shift', { key: 'ArrowUp', shiftKey: true }, {}],
    ['a key with Ctrl', { key: 'ArrowUp', ctrlKey: true }, {}],
    ['a key with Alt', { key: 'ArrowUp', altKey: true }, {}],
    ['a key with Command', { key: 'ArrowUp', metaKey: true }, {}],
    ['a disabled box', { key: 'ArrowUp' }, { disabled: true }],
    ['a held text', { key: 'ArrowUp' }, { unread: unreadOf({ text: '-' }) }],
  ])('writes nothing for %s', async (_name, press, over) => {
    const onChange = vi.fn();
    const box = await mount(propsOf({ onChange, ...over }));
    await act(() => {
      box.dispatchEvent(new KeyboardEvent('keydown', press));
    });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('keeps the text typed since the last change when the form is drawn again with the draft number', async () => {
    const root = document.createElement('div');
    mounted.push(root);
    document.body.append(root);
    const props = propsOf({ value: 3 });
    await draw(root, props);
    const box = input(root);
    // The browser reports "1" for the text "1."; a stand-in text shows the draw leaving the text alone.
    box.value = '1.5';
    box.dispatchEvent(new Event('input'));
    await draw(root, { ...props, value: 1.5 });
    expect(input(root).value).toBe('1.5');
    expect(input(root)).toBe(box);
  });

  it('keeps the text typed as a complete number is written, when the form is drawn again with that number', async () => {
    const root = document.createElement('div');
    mounted.push(root);
    document.body.append(root);
    await draw(root, propsOf({ value: 3 }));
    const box = input(root);
    box.value = '1.50';
    box.dispatchEvent(new Event('input'));
    await draw(root, propsOf({ value: 1.5 }));
    expect(input(root)).toBe(box);
    expect(input(root).value).toBe('1.50');
  });

  it('puts the draft number in the box again once the text is committed, and when the draft changes elsewhere', async () => {
    const root = document.createElement('div');
    mounted.push(root);
    document.body.append(root);
    await draw(root, propsOf({ value: 3 }));
    const box = input(root);
    box.value = '1.5';
    box.dispatchEvent(new Event('input'));
    box.dispatchEvent(new Event('change'));
    await draw(root, propsOf({ value: 7 }));
    expect(input(root).value).toBe('7');
  });

  it('does not keep text for a field that was never typed in', async () => {
    const root = document.createElement('div');
    mounted.push(root);
    document.body.append(root);
    await draw(root, propsOf({ value: 3 }));
    input(root).value = '9';
    await draw(root, propsOf({ value: 4 }));
    expect(input(root).value).toBe('4');
  });

  it('keeps the text typed as negative zero is written, when the form is drawn again with a zero that reads the same', async () => {
    const root = document.createElement('div');
    mounted.push(root);
    document.body.append(root);
    await draw(root, propsOf({ value: 0 }));
    const box = input(root);
    box.value = '-0';
    box.dispatchEvent(new Event('input'));
    await draw(root, propsOf({ value: 0 }));
    expect(input(root)).toBe(box);
    expect(input(root).value).toBe('-0');
    box.value = '-0.5';
    box.dispatchEvent(new Event('input'));
    await draw(root, propsOf({ value: -0.5 }));
    expect(input(root).value).toBe('-0.5');
  });

  it('shows a number that changes from outside while the box holds typed text, and keeps typing from there', async () => {
    const root = document.createElement('div');
    mounted.push(root);
    document.body.append(root);
    await draw(root, propsOf({ value: 3 }));
    const box = input(root);
    box.value = '1.5';
    box.dispatchEvent(new Event('input'));
    await draw(root, propsOf({ value: 8 }));
    expect(input(root).value).toBe('8');
    // The new text is typed over again: it is held against the number that is now the draft's.
    input(root).value = '8.5';
    input(root).dispatchEvent(new Event('input'));
    await draw(root, propsOf({ value: 8.5 }));
    expect(input(root).value).toBe('8.5');
  });

  it('keeps the text typed however often the form is drawn with the number the last typing wrote', async () => {
    const root = document.createElement('div');
    mounted.push(root);
    document.body.append(root);
    await draw(root, propsOf({ value: 3 }));
    const box = input(root);
    box.value = '3.0';
    box.dispatchEvent(new Event('input'));
    box.value = '3.05';
    box.dispatchEvent(new Event('input'));
    await draw(root, propsOf({ value: 3.05 }));
    await draw(root, propsOf({ value: 3.05 }));
    expect(input(root).value).toBe('3.05');
  });
});
