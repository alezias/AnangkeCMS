// @vitest-environment happy-dom
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PanelSeparator } from './panel-separator.tsx';

const page = document.createElement('main');
document.body.append(page);

async function mount(
  props: {
    initialWidth?: number;
    hidden?: boolean;
    onWidth?: (w: number) => void;
  } = {},
) {
  await act(() => {
    render(
      <PanelSeparator
        initialWidth={props.initialWidth ?? 416}
        hidden={props.hidden ?? false}
        label="Resize panel"
        {...(props.onWidth === undefined ? {} : { onWidth: props.onWidth })}
      />,
      page,
    );
  });
  const separator = page.querySelector<HTMLElement>('[role="separator"]');
  if (separator === null) throw new Error('no separator');
  return separator;
}

async function key(
  separator: HTMLElement,
  name: string,
): Promise<KeyboardEvent> {
  const event = new KeyboardEvent('keydown', {
    key: name,
    bubbles: true,
    cancelable: true,
  });
  await act(() => {
    separator.dispatchEvent(event);
  });
  return event;
}

async function pointer(
  separator: HTMLElement,
  type: string,
  clientX = 0,
  button = 0,
) {
  const event = new MouseEvent(type, {
    clientX,
    button,
    bubbles: true,
    cancelable: true,
  });
  Object.defineProperty(event, 'pointerId', { value: 1 });
  await act(() => {
    separator.dispatchEvent(event);
  });
}

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', {
    value: 1440,
    configurable: true,
  });
});

afterEach(async () => {
  await act(() => {
    render(null, page);
  });
  page.removeAttribute('data-resizing');
  page.style.removeProperty('--panel-width');
});

describe('the panel separator', () => {
  it('is a focusable vertical separator with its values, and sets the width on the page', async () => {
    const separator = await mount();
    expect(separator.getAttribute('aria-orientation')).toBe('vertical');
    expect(separator.getAttribute('aria-label')).toBe('Resize panel');
    expect(separator.getAttribute('aria-valuenow')).toBe('416');
    expect(separator.getAttribute('aria-valuemin')).toBe('320');
    expect(separator.getAttribute('aria-valuemax')).toBe('720');
    expect(separator.tabIndex).toBe(0);
    expect(page.style.getPropertyValue('--panel-width')).toBe('416px');
  });

  it('moves by 16 px on the arrows, to the limits on Home and End, and keeps each width', async () => {
    const onWidth = vi.fn();
    const separator = await mount({ onWidth });
    expect((await key(separator, 'ArrowRight')).defaultPrevented).toBe(true);
    expect(separator.getAttribute('aria-valuenow')).toBe('432');
    await key(separator, 'ArrowLeft');
    await key(separator, 'ArrowLeft');
    expect(separator.getAttribute('aria-valuenow')).toBe('400');
    await key(separator, 'Home');
    expect(separator.getAttribute('aria-valuenow')).toBe('320');
    await key(separator, 'ArrowLeft');
    expect(separator.getAttribute('aria-valuenow')).toBe('320');
    await key(separator, 'End');
    expect(separator.getAttribute('aria-valuenow')).toBe('720');
    await key(separator, 'ArrowRight');
    expect(separator.getAttribute('aria-valuenow')).toBe('720');
    expect(page.style.getPropertyValue('--panel-width')).toBe('720px');
    expect(onWidth).toHaveBeenLastCalledWith(720);
    expect((await key(separator, 'a')).defaultPrevented).toBe(false);
  });

  it('drags with pointer capture, stops the frame taking the pointer, and keeps the width at the end', async () => {
    const onWidth = vi.fn();
    const separator = await mount({ onWidth });
    const capture = vi.fn();
    separator.setPointerCapture = capture;
    await pointer(separator, 'pointerdown', 416);
    expect(capture).toHaveBeenCalledWith(1);
    expect(page.hasAttribute('data-resizing')).toBe(true);
    await pointer(separator, 'pointermove', 500);
    expect(separator.getAttribute('aria-valuenow')).toBe('500');
    expect(onWidth).not.toHaveBeenCalled();
    await pointer(separator, 'pointermove', 9000);
    expect(separator.getAttribute('aria-valuenow')).toBe('720');
    await pointer(separator, 'pointermove', 10);
    expect(separator.getAttribute('aria-valuenow')).toBe('320');
    await pointer(separator, 'pointermove', 450);
    await pointer(separator, 'pointerup');
    expect(page.hasAttribute('data-resizing')).toBe(false);
    expect(onWidth).toHaveBeenCalledTimes(1);
    expect(onWidth).toHaveBeenCalledWith(450);
    await pointer(separator, 'pointermove', 600);
    expect(separator.getAttribute('aria-valuenow')).toBe('450');
  });

  it('ignores a move with no drag and a press of another button', async () => {
    const separator = await mount();
    await pointer(separator, 'pointermove', 600);
    await pointer(separator, 'pointerdown', 0, 2);
    expect(page.hasAttribute('data-resizing')).toBe(false);
    expect(separator.getAttribute('aria-valuenow')).toBe('416');
  });

  it('holds the width to half of the window again when the window shrinks, and gives it back when it grows', async () => {
    const separator = await mount({ initialWidth: 700 });
    expect(separator.getAttribute('aria-valuenow')).toBe('700');
    Object.defineProperty(window, 'innerWidth', {
      value: 1000,
      configurable: true,
    });
    await act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(separator.getAttribute('aria-valuenow')).toBe('500');
    expect(separator.getAttribute('aria-valuemax')).toBe('500');
    expect(page.style.getPropertyValue('--panel-width')).toBe('500px');
    Object.defineProperty(window, 'innerWidth', {
      value: 1440,
      configurable: true,
    });
    await act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(separator.getAttribute('aria-valuenow')).toBe('700');
  });

  it('is out of the page while the panel is hidden', async () => {
    const separator = await mount({ hidden: true });
    expect(separator.hidden).toBe(true);
  });
});
