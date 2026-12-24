// @vitest-environment happy-dom
import { signal } from '@preact/signals';
import { render } from 'preact';
import { describe, expect, it, vi } from 'vitest';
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
      path={['draft']}
      source={{
        documentKey: 'blog/a',
        generation: 1,
        changedAt: () => signal(false),
      }}
      shown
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
    expect(button.textContent).toBe('Show on the site');
    expect(button.id).toBe('field-draft');
    expect(button.getAttribute('aria-describedby')).toBe('field-draft-state');
    expect(button.hasAttribute('aria-disabled')).toBe(false);
    expect(state).toBe('Visitors will see this document once it is published.');
    button.click();
    expect(onChange).toHaveBeenCalledExactlyOnceWith(false);
  });

  it('is off for a hidden document, and turns it on', () => {
    const { button, state, onChange } = drawn({ shown: false });
    expect(button.getAttribute('aria-checked')).toBe('false');
    expect(state).toBe(
      "Visitors won't see this document after you publish. It stays here, and you can show it again at any time.",
    );
    button.click();
    expect(onChange).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('stays focusable and does nothing for a document that is always shown', () => {
    const { button, state, onChange } = drawn({ always: true });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.disabled).toBe(false);
    expect(state).toBe(
      'This page is always shown. The site has no way to hide it.',
    );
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
});
