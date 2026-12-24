// @vitest-environment happy-dom
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { en } from '../../strings/en.ts';
import { FieldFrame, type FieldFrameProps } from './field-frame.tsx';
import type { FieldProps } from './field-props.ts';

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
