// @vitest-environment happy-dom
import { render } from 'preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { en } from '../strings/en.ts';
import { PagePicker, type PagePickerProps } from './page-picker.tsx';

/** Lets the render and its effects run: Preact runs an effect after a frame, so two frames pass first. */
async function settle(): Promise<void> {
  for (let frame = 0; frame < 2; frame += 1) {
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );
  }
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

function mount(props: Partial<PagePickerProps> = {}) {
  const onChoose = vi.fn();
  const root = document.createElement('div');
  document.body.append(root);
  render(
    <PagePicker
      name="Contact"
      path="/contact/"
      pages={['/', '/contact', '/faq']}
      origin="http://preview.localhost:4321"
      strings={en}
      onChoose={onChoose}
      {...props}
    />,
    root,
  );
  return { root, onChoose };
}

const must = <T extends Element>(element: T | null): T => {
  if (element === null) throw new Error('not drawn');
  return element;
};
const buttonOf = (root: HTMLElement) =>
  must(root.querySelector<HTMLButtonElement>('.page-button'));
const rows = (root: HTMLElement) => [
  ...root.querySelectorAll<HTMLButtonElement>('[data-page]'),
];
const focused = () => document.activeElement?.getAttribute('data-page');

async function opened(props: Partial<PagePickerProps> = {}) {
  const mounted = mount(props);
  buttonOf(mounted.root).click();
  await settle();
  return mounted;
}

function press(key: string): void {
  document.activeElement?.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
  );
}

async function typed(root: HTMLElement, value: string): Promise<void> {
  const input = must(root.querySelector('input'));
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
  must(root.querySelector('form')).dispatchEvent(
    new Event('submit', { bubbles: true, cancelable: true }),
  );
  await settle();
}

describe('PagePicker', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it('is a button with the page name, closed until it is pressed', () => {
    const { root } = mount();
    expect(buttonOf(root).textContent).toBe('Contact');
    expect(buttonOf(root).getAttribute('aria-expanded')).toBe('false');
    expect(root.querySelector('[role="dialog"]')).toBeNull();
  });

  it('lists the home page first and marks and focuses the current page', async () => {
    const { root } = await opened({ pages: ['/contact', '/faq'] });
    expect(rows(root).map((row) => row.textContent)).toStrictEqual([
      'Home /',
      '/contact',
      '/faq',
    ]);
    expect(
      rows(root).map((row) => row.getAttribute('aria-current')),
    ).toStrictEqual([null, 'page', null]);
    expect(focused()).toBe('/contact');
  });

  it.each([
    ['ArrowDown', '/faq'],
    ['ArrowUp', '/'],
    ['Home', '/'],
    ['End', '/faq'],
  ])('moves with %s to %s', async (key, page) => {
    await opened();
    press(key);
    await settle();
    expect(focused()).toBe(page);
  });

  it('keeps only the page it is on in the tab order', async () => {
    const { root } = await opened();
    press('ArrowDown');
    await settle();
    expect(rows(root).map((row) => row.tabIndex)).toStrictEqual([-1, -1, 0]);
  });

  it('chooses a page, closes, and gives the button the focus', async () => {
    const { root, onChoose } = await opened();
    must(root.querySelector<HTMLElement>('[data-page="/faq"]')).click();
    await settle();
    expect(onChoose).toHaveBeenCalledExactlyOnceWith('/faq', false);
    expect(root.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(buttonOf(root));
  });

  it('closes on Escape and chooses nothing', async () => {
    const { root, onChoose } = await opened();
    press('Escape');
    await settle();
    expect(root.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(buttonOf(root));
    expect(onChoose).not.toHaveBeenCalled();
  });

  it('closes when the focus leaves it', async () => {
    const { root } = await opened();
    const outside = document.createElement('button');
    document.body.append(outside);
    outside.focus();
    await settle();
    expect(root.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(outside);
  });

  it('goes to a typed address of this site', async () => {
    const { root, onChoose } = await opened();
    await typed(root, 'blog/my-post');
    expect(onChoose).toHaveBeenCalledExactlyOnceWith('/blog/my-post', true);
  });

  it('takes a pasted address of the live site, by its path', async () => {
    const { root, onChoose } = await opened({
      liveOrigin: 'https://example.com',
    });
    await typed(root, 'https://example.com/faq?a=1');
    expect(onChoose).toHaveBeenCalledExactlyOnceWith('/faq?a=1', true);
  });

  it('refuses another origin until the address is changed', async () => {
    const { root, onChoose } = await opened();
    await typed(root, 'https://example.com/faq');
    expect(root.querySelector('[role="alert"]')?.textContent).toBe(
      en.otherSite,
    );
    const input = must(root.querySelector('input'));
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(onChoose).not.toHaveBeenCalled();
    input.value = '/faq';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    expect(root.querySelector('[role="alert"]')).toBeNull();
  });

  it('does nothing for an empty address', async () => {
    const { root, onChoose } = await opened();
    await typed(root, '   ');
    expect(onChoose).not.toHaveBeenCalled();
    expect(root.querySelector('[role="alert"]')).toBeNull();
  });

  it('cannot be opened while disabled', async () => {
    const { root } = await opened({ disabled: true });
    expect(root.querySelector('[role="dialog"]')).toBeNull();
  });
});
