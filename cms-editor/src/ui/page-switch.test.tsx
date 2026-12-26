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
    const show = [vi.fn(), vi.fn()];
    root = document.body.appendChild(document.createElement('div'));
    render(
      <PageSwitch
        label="See it on"
        disabled={disabled}
        pages={[
          { name: 'Latest news', current: true, show: show[0] as () => void },
          { name: 'Sleep better', current: false, show: show[1] as () => void },
        ]}
      />,
      root,
    );
    return { show, buttons: [...root.querySelectorAll('button')] };
  };

  it('is a group named by its label, with the page in the preview marked', () => {
    const { buttons } = draw(false);
    const group = root.querySelector('[role="group"]');
    const label = group?.getAttribute('aria-labelledby') ?? '';
    expect(document.getElementById(label)?.textContent).toBe('See it on');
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
    expect(show.map((call) => call.mock.calls.length)).toEqual([0, 1]);
  });

  it('asks for no page while the preview cannot be asked, and stays focusable', () => {
    const { show, buttons } = draw(true);
    buttons[1]?.click();
    expect(show[1]).not.toHaveBeenCalled();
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
