// @vitest-environment happy-dom
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { en } from '../../strings/en.ts';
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

  it('writes a number on change, and the empty text or null for a cleared box', async () => {
    const onChange = vi.fn();
    const box = await mount(propsOf({ onChange }));
    box.value = '4.5';
    box.dispatchEvent(new Event('change'));
    expect(onChange).toHaveBeenLastCalledWith(4.5);
    box.value = '';
    box.dispatchEvent(new Event('change'));
    expect(onChange).toHaveBeenLastCalledWith('');
  });

  it('writes a complete number as it is typed, before the change event', async () => {
    const onChange = vi.fn();
    const box = await mount(propsOf({ onChange }));
    box.value = '4.5';
    box.dispatchEvent(new Event('input'));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith(4.5);
  });

  it('waits for the change event for an empty or half-typed text', async () => {
    const onChange = vi.fn();
    const box = await mount(propsOf({ onChange }));
    for (const text of ['', '-', '1e', '1e400']) {
      box.value = text;
      box.dispatchEvent(new Event('input'));
    }
    expect(onChange).not.toHaveBeenCalled();
    box.value = '';
    box.dispatchEvent(new Event('change'));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith('');
  });

  it('writes null for a cleared box of a nullable field', async () => {
    const onChange = vi.fn();
    const box = await mount(propsOf({ onChange, nullable: true }));
    box.value = '';
    box.dispatchEvent(new Event('change'));
    expect(onChange).toHaveBeenLastCalledWith(null);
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

  it('keeps an empty box that waits for the change event when the form is drawn again with the number it stood for', async () => {
    const root = document.createElement('div');
    mounted.push(root);
    document.body.append(root);
    await draw(root, propsOf({ value: 3 }));
    const box = input(root);
    box.value = '';
    box.dispatchEvent(new Event('input'));
    await draw(root, propsOf({ value: 3 }));
    expect(input(root)).toBe(box);
    expect(input(root).value).toBe('');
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

  it('keeps the number a half-typed text stood for, when two inputs come before the form is drawn', async () => {
    const root = document.createElement('div');
    mounted.push(root);
    document.body.append(root);
    await draw(root, propsOf({ value: 0 }));
    const box = input(root);
    box.value = '5';
    box.dispatchEvent(new Event('input'));
    box.value = '';
    box.dispatchEvent(new Event('input'));
    await draw(root, propsOf({ value: 5 }));
    expect(input(root)).toBe(box);
    expect(input(root).value).toBe('');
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
