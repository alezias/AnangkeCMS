// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { placeCaret } from './caret-line.ts';

afterEach(() => {
  vi.restoreAllMocks();
  document.body.textContent = '';
});

function area(): HTMLTextAreaElement {
  const element = document.createElement('textarea');
  element.value = 'one\ntwo';
  document.body.append(element);
  return element;
}

describe('a caret put in a text area', () => {
  it('only sets the caret of an area that is not drawn', () => {
    const element = area();
    element.scrollTop = 7;
    placeCaret(element, 4);
    expect([element.selectionStart, element.selectionEnd]).toEqual([4, 4]);
    expect(element.scrollTop).toBe(7);
  });

  it('scrolls the line of the caret to the middle of the area', () => {
    const element = area();
    Object.defineProperty(element, 'clientHeight', { value: 100 });
    // The box that lays out the text puts the caret's mark 400 below the top of the text.
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockReturnValue(400);
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({
      getPropertyValue: () => '',
      lineHeight: '20px',
      paddingLeft: '0',
      paddingRight: '0',
    } as unknown as CSSStyleDeclaration);
    placeCaret(element, 4);
    expect(element.scrollTop).toBe(360);
  });
});
