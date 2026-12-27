// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { blurCommitOf, commitFocusedBox } from './blur-commit.ts';

afterEach(() => {
  document.body.innerHTML = '';
});

function focused(html: string): HTMLElement {
  document.body.innerHTML = html;
  const element = document.body.firstElementChild as HTMLElement;
  element.focus();
  return element;
}

describe('blurCommitOf', () => {
  it.each(['date', 'datetime-local'])('names a %s box', (type) => {
    const box = focused(`<input type="${type}">`);
    expect(blurCommitOf(box)).toBe(box);
  });

  it.each([
    '<input type="text">',
    '<input type="text" inputmode="decimal">',
    '<textarea></textarea>',
    '<button></button>',
  ])('names no %s', (html) => {
    expect(blurCommitOf(focused(html))).toBeUndefined();
  });

  it('names nothing when no element is focused', () => {
    expect(blurCommitOf(null)).toBeUndefined();
  });
});

describe('commitFocusedBox', () => {
  it('takes the focus off a date box, so it writes its value', () => {
    const box = focused('<input type="date">');
    const blurred = vi.fn();
    box.addEventListener('blur', blurred);
    commitFocusedBox();
    expect(blurred).toHaveBeenCalledTimes(1);
  });

  it('leaves the focus where it is in a text box', () => {
    const box = focused('<input type="text">');
    commitFocusedBox();
    expect(document.activeElement).toBe(box);
  });
});
