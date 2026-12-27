// @vitest-environment happy-dom
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { en } from '../../strings/en.ts';
import type { FieldProps } from './field-props.ts';
import { CheckboxField, SelectField } from './scalar-fields.tsx';

const mounted: HTMLElement[] = [];

afterEach(() => {
  for (const root of mounted.splice(0)) {
    render(null, root);
    root.remove();
  }
});

function propsOf(overrides: Partial<FieldProps> = {}): FieldProps {
  return {
    id: 'f',
    label: 'Featured',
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
    previewOrigin: undefined,
    services: {} as FieldProps['services'],
    strings: en,
    onChange: vi.fn(),
    ...overrides,
  };
}

async function mountCheckbox(props: FieldProps): Promise<HTMLInputElement> {
  const root = document.createElement('div');
  mounted.push(root);
  document.body.append(root);
  await act(() => {
    render(<CheckboxField {...props} />, root);
  });
  const box = root.querySelector('input[type="checkbox"]');
  if (box === null) throw new Error('no checkbox');
  return box as HTMLInputElement;
}

async function mountSelect(props: FieldProps): Promise<HTMLSelectElement> {
  const root = document.createElement('div');
  mounted.push(root);
  document.body.append(root);
  await act(() => {
    render(<SelectField {...props} />, root);
  });
  const select = root.querySelector('select');
  if (select === null) throw new Error('no select');
  return select;
}

function valuesOf(select: HTMLSelectElement): string[] {
  return [...select.options].map((option) => option.value);
}

describe('CheckboxField: the schema default while the key is missing', () => {
  it('draws a true default as checked, and writes nothing', async () => {
    const onChange = vi.fn();
    const box = await mountCheckbox(propsOf({ schemaDefault: true, onChange }));
    expect(box.checked).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('writes the other value at one click', async () => {
    const onChange = vi.fn();
    const box = await mountCheckbox(propsOf({ schemaDefault: true, onChange }));
    box.click();
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange).toHaveBeenCalledWith(false);
  });

  it('stays unchecked with no default, and one click writes true', async () => {
    const onChange = vi.fn();
    const box = await mountCheckbox(propsOf({ onChange }));
    expect(box.checked).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
    box.click();
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('shows the saved value over the default', async () => {
    const box = await mountCheckbox(
      propsOf({ value: false, schemaDefault: true }),
    );
    expect(box.checked).toBe(false);
  });

  it('shows a nullable checkbox its default as Yes, and keeps its clear choice', async () => {
    const onChange = vi.fn();
    const root = document.createElement('div');
    mounted.push(root);
    document.body.append(root);
    await act(() => {
      render(
        <CheckboxField
          {...propsOf({ nullable: true, schemaDefault: true, onChange })}
        />,
        root,
      );
    });
    const select = root.querySelector('select');
    expect(select?.value).toBe('true');
    expect(onChange).not.toHaveBeenCalled();
    expect(valuesOf(select as HTMLSelectElement)).toStrictEqual([
      '',
      'true',
      'false',
    ]);
  });
});

describe('SelectField: the schema default while the key is missing', () => {
  const options = ['wide', 'narrow'];

  it('shows the default as chosen, offers no None, and writes nothing', async () => {
    const onChange = vi.fn();
    const select = await mountSelect(
      propsOf({
        options,
        removable: true,
        schemaDefault: 'narrow',
        onChange,
      }),
    );
    expect(select.value).toBe('narrow');
    expect(valuesOf(select)).toStrictEqual(options);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('writes the option picked over the default', async () => {
    const onChange = vi.fn();
    const select = await mountSelect(
      propsOf({ options, removable: true, schemaDefault: 'narrow', onChange }),
    );
    select.value = 'wide';
    select.dispatchEvent(new Event('change'));
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange).toHaveBeenCalledWith('wide');
  });

  it('keeps None, and shows no placeholder, with no default', async () => {
    const select = await mountSelect(propsOf({ options, removable: true }));
    expect(valuesOf(select)).toStrictEqual(['', 'wide', 'narrow']);
    expect(select.value).toBe('');
  });

  it('offers no None for an optional choice with a default, even over a saved value', async () => {
    const select = await mountSelect(
      propsOf({
        value: 'wide',
        options,
        removable: true,
        schemaDefault: 'narrow',
      }),
    );
    expect(valuesOf(select)).toStrictEqual(options);
    expect(select.value).toBe('wide');
  });

  it('offers None for a nullable choice with a default, with the default chosen while the key is missing', async () => {
    const select = await mountSelect(
      propsOf({ options, nullable: true, schemaDefault: 'narrow' }),
    );
    expect(valuesOf(select)).toStrictEqual(['', 'wide', 'narrow']);
    expect(select.value).toBe('narrow');
  });
});
