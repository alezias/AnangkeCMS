// @vitest-environment happy-dom
import { render } from 'preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PageSwitch } from './page-switch.tsx';

describe('PageSwitch', () => {
  let root: HTMLElement;
  afterEach(() => {
    render(null, root);
    root.remove();
  });

  const draw = (disabled: boolean) => {
    const show = vi.fn();
    root = document.body.appendChild(document.createElement('div'));
    render(
      <PageSwitch
        label="See it on"
        disabled={disabled}
        names={['Latest news', 'Sleep better']}
        paths={['/news', '/blog/sleep']}
        shown="/news/"
        onShow={show}
      />,
      root,
    );
    return { show, buttons: [...root.querySelectorAll('button')] };
  };

  it('is a group named by its label, with the page in the preview marked', () => {
    const { buttons } = draw(false);
    const group = root.querySelector('[role="group"]');
    expect(group?.getAttribute('aria-label')).toBe('See it on');
    expect(group?.querySelector('p')?.textContent).toBe('See it on');
    expect(buttons.map((button) => button.className)).toEqual([
      'btn-filled',
      'btn-outlined',
    ]);
    expect(
      buttons.map((button) => [
        button.textContent,
        button.title,
        button.getAttribute('aria-current'),
        button.getAttribute('aria-disabled'),
        button.querySelector('svg') !== null,
      ]),
    ).toEqual([
      ['Latest news', 'Latest news', 'page', null, true],
      ['Sleep better', 'Sleep better', null, null, true],
    ]);
  });

  it('shows the page pressed', () => {
    const { show, buttons } = draw(false);
    buttons[1]?.click();
    expect(show.mock.calls).toEqual([['/blog/sleep']]);
  });

  it('asks for no page while the preview cannot be asked, and stays focusable', () => {
    const { show, buttons } = draw(true);
    buttons[1]?.click();
    expect(show).not.toHaveBeenCalled();
    expect(
      buttons.map((button) => [
        button.disabled,
        button.getAttribute('aria-disabled'),
      ]),
    ).toEqual([
      [false, 'true'],
      [false, 'true'],
    ]);
  });
});
