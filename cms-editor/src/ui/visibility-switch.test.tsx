// @vitest-environment happy-dom
import { signal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { en } from '../strings/en.ts';
import {
  VisibilitySwitch,
  type VisibilitySwitchProps,
} from './visibility-switch.tsx';

function drawn(props: Partial<VisibilitySwitchProps> = {}) {
  const onChange = vi.fn();
  const root = document.createElement('div');
  render(
    <VisibilitySwitch
      id="field-draft"
      label="Draft"
      path={['draft']}
      source={{
        documentKey: 'blog/a',
        generation: 1,
        changedAt: () => signal(false),
      }}
      shown
      hasPage
      always={false}
      disabled={false}
      strings={en}
      onChange={onChange}
      {...props}
    />,
    root,
  );
  const button = root.querySelector<HTMLButtonElement>('button[role="switch"]');
  if (button === null) throw new Error('no switch');
  const state = root.querySelector('.visibility-state')?.textContent;
  return { root, button, state, onChange };
}

describe('VisibilitySwitch', () => {
  it('is on for a shown document, named by its label and described by its state', () => {
    const { button, state, onChange } = drawn();
    expect(button.getAttribute('aria-checked')).toBe('true');
    expect(button.textContent).toBe('Show this page on the site');
    expect(button.id).toBe('field-draft');
    expect(button.getAttribute('aria-describedby')).toBe('field-draft-state');
    expect(button.hasAttribute('aria-disabled')).toBe(false);
    expect(state).toBe('Visitors will see it once you publish.');
    button.click();
    expect(onChange).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('is off for a hidden document, and turns it on', () => {
    const { button, state, onChange } = drawn({ shown: false });
    expect(button.getAttribute('aria-checked')).toBe('false');
    expect(state).toBe("Visitors won't see it once you publish.");
    button.click();
    expect(onChange).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('stays focusable and does nothing for a document that is always shown', () => {
    const { button, state, onChange } = drawn({ always: true });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.disabled).toBe(false);
    expect(state).toBe('The site always shows this page.');
    button.click();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("leaves out the field's help text for a document that is always shown", () => {
    const { root, button } = drawn({ always: true, description: 'Help' });
    expect(root.querySelector('#field-draft-help')).toBeNull();
    expect(button.getAttribute('aria-describedby')).toBe('field-draft-state');
    expect(root.textContent).not.toContain('Help');
  });

  it('does nothing while disabled', () => {
    const { button, onChange } = drawn({ disabled: true });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    button.click();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("adds the field's help text to the description, and shows its error", () => {
    const { root, button } = drawn({ description: 'Help', error: 'Wrong' });
    expect(button.getAttribute('aria-describedby')).toBe(
      'field-draft-state field-draft-help',
    );
    expect(root.querySelector('#field-draft-help')?.textContent).toBe('Help');
    expect(root.querySelector('[role="alert"]')?.textContent).toBe('Wrong');
    const box = root.querySelector('.visibility');
    expect(box?.getAttribute('data-invalid')).toBe('true');
    expect(box?.hasAttribute('data-field-path')).toBe(true);
  });

  it('carries no error and no bubble state at rest', () => {
    const { root } = drawn();
    expect(root.querySelector('.visibility-row')?.className).toBe(
      'visibility-row',
    );
    const box = root.querySelector('.visibility');
    expect(box?.hasAttribute('data-invalid')).toBe(false);
    expect(root.querySelector('[role="alert"]')).toBeNull();
  });

  it('marks a changed value beside the switch, outside its name', () => {
    const { root, button } = drawn({
      source: {
        documentKey: 'blog/a',
        generation: 1,
        changedAt: () => signal(true),
      },
    });
    expect(root.querySelector('.visibility-row > .draft-dot')).not.toBeNull();
    expect(button.querySelector('.draft-dot')).toBeNull();
  });

  it('says "Show on the site" for a document with no page of its own', () => {
    expect(drawn({ hasPage: false }).button.textContent).toBe(
      'Show on the site',
    );
  });
});

describe("VisibilitySwitch's bubble", () => {
  // Lines of 18 px and a text of 54 px: a help text of three lines, which folds behind its button.
  const LONG = 'A help text of three drawn lines.';

  beforeEach(() => {
    vi.stubGlobal('getComputedStyle', () => ({ lineHeight: '18px' }));
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(54);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  });

  /** The switch in the page, its effects run, with the timers under the test's control. */
  function mounted(props: Partial<VisibilitySwitchProps> = {}) {
    vi.useFakeTimers();
    let view: ReturnType<typeof drawn> | undefined;
    void act(() => {
      view = drawn(props);
    });
    if (view === undefined) throw new Error('not drawn');
    // Focus only moves inside the page, so the switch is put there.
    document.body.append(view.root);
    const row = view.root.querySelector('.visibility-row');
    const pass = (ms: number): void => {
      void act(() => {
        vi.advanceTimersByTime(ms);
      });
    };
    const has = (name: string) => row?.classList.contains(name) === true;
    const press = (): void => {
      void act(() => view?.button.click());
    };
    const pressEscape = (): void => {
      void act(() => {
        document.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
        );
      });
    };
    return { ...view, pass, has, press, pressEscape };
  }

  it('holds the state, then the field help, apart from the button', () => {
    const { root } = drawn({ description: 'Help' });
    const bubble = root.querySelector('.visibility-row > .visibility-bubble');
    // The help text's id is on the text inside its paragraph, so the button is not part of what it names.
    expect(
      [...(bubble?.children ?? [])].map(
        (child) => child.querySelector('[id]')?.id ?? child.id,
      ),
    ).toEqual(['field-draft-state', 'field-draft-help']);
  });

  it('shows for 4 seconds after a press, counted from the newest one', () => {
    const { has, press, pass } = mounted();
    expect(has('is-pressed')).toBe(false);
    press();
    pass(3000);
    press();
    pass(3999);
    expect(has('is-pressed')).toBe(true);
    pass(1);
    expect(has('is-pressed')).toBe(false);
  });

  it('shows after a press of a locked switch too, which changes nothing', () => {
    const { has, press, onChange } = mounted({ always: true });
    press();
    expect(has('is-pressed')).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('hides on Escape, until the switch is focused again', () => {
    const { has, press, pressEscape, button } = mounted();
    press();
    pressEscape();
    expect(has('is-pressed')).toBe(false);
    expect(has('is-dismissed')).toBe(true);
    void act(() => {
      button.dispatchEvent(new FocusEvent('focus'));
    });
    expect(has('is-dismissed')).toBe(false);
  });

  it('shows the bubble again when focus moves into it after Escape', () => {
    const { root, has, press, pressEscape } = mounted({ description: LONG });
    press();
    pressEscape();
    expect(has('is-dismissed')).toBe(true);
    const toggle = root.querySelector<HTMLButtonElement>(
      '.field-description-toggle',
    );
    void act(() => toggle?.focus());
    expect(document.activeElement).toBe(toggle);
    expect(has('is-dismissed')).toBe(false);
  });

  it('moves the focus from the bubble to the switch on Escape, and leaves the bubble hidden', () => {
    const { root, button, has, press, pressEscape } = mounted({
      description: LONG,
    });
    press();
    const toggle = root.querySelector<HTMLButtonElement>(
      '.field-description-toggle',
    );
    void act(() => toggle?.focus());
    pressEscape();
    expect(document.activeElement).toBe(button);
    expect(has('is-dismissed')).toBe(true);
    expect(has('is-pressed')).toBe(false);
  });

  it('keeps the bubble while its help text is open, and counts 4 seconds after it folds again', () => {
    const { root, has, press, pass } = mounted({ description: LONG });
    press();
    pass(4000);
    expect(has('is-pressed')).toBe(false);
    const toggle = root.querySelector<HTMLButtonElement>(
      '.field-description-toggle',
    );
    void act(() => toggle?.click());
    pass(10_000);
    expect(has('is-pressed')).toBe(true);
    void act(() => toggle?.click());
    pass(3999);
    expect(has('is-pressed')).toBe(true);
    pass(1);
    expect(has('is-pressed')).toBe(false);
  });

  it('leaves no timer behind when it goes away', () => {
    const { root, press } = mounted();
    press();
    void act(() => render(null, root));
    expect(vi.getTimerCount()).toBe(0);
  });
});
