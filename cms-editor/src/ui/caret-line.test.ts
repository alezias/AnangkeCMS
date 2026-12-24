// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { caretBottomOf, placeCaret } from './caret-line.ts';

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

describe('the box that lays out the text before a caret', () => {
  function layout(lineHeight: string): HTMLTextAreaElement {
    const element = area();
    element.setSelectionRange(5, 5);
    Object.defineProperty(element, 'clientWidth', { value: 300 });
    Object.defineProperty(element, 'clientTop', { value: 2 });
    Object.defineProperty(element, 'scrollTop', {
      value: 30,
      writable: true,
      configurable: true,
    });
    vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({
      top: 1000,
    } as DOMRect);
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockReturnValue(400);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(16);
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({
      getPropertyValue: (name: string) =>
        name === 'font-size' ? '13px' : name === 'tab-size' ? '4' : '',
      lineHeight,
      paddingLeft: '10px',
      paddingRight: '6px',
    } as unknown as CSSStyleDeclaration);
    return element;
  }

  const mirrors = () =>
    document.body.querySelectorAll<HTMLDivElement>('div[aria-hidden="true"]');

  it('gives the bottom of the line in the viewport', () => {
    // 1000 + 2 + (400 + 8 + 10) - 30
    expect(caretBottomOf(layout('20px'))).toBe(1390);
  });

  it('takes the height of the mark for a line height that is not a length', () => {
    // 1000 + 2 + (400 + 8 + 8) - 30
    expect(caretBottomOf(layout('normal'))).toBe(1388);
  });

  it('holds the text before the caret, at the width and styles of the area', () => {
    const element = layout('20px');
    caretBottomOf(element);
    caretBottomOf(element);
    expect(mirrors()).toHaveLength(1);
    const box = mirrors()[0];
    expect(box?.textContent).toBe('one\nt\u200b');
    expect(box?.style.width).toBe('284px');
    expect(box?.style.getPropertyValue('font-size')).toBe('13px');
    expect(box?.style.getPropertyValue('tab-size')).toBe('4');
  });

  it('copies every style that sets where lines break', () => {
    const element = layout('20px');
    const read = vi.fn((_name: string) => '');
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({
      getPropertyValue: read,
      lineHeight: '20px',
      paddingLeft: '0',
      paddingRight: '0',
    } as unknown as CSSStyleDeclaration);
    caretBottomOf(element);
    expect(read.mock.calls.map(([name]) => name)).toEqual([
      'font-family',
      'font-size',
      'font-style',
      'font-weight',
      'font-stretch',
      'font-variant',
      'letter-spacing',
      'line-height',
      'tab-size',
      'text-indent',
      'text-transform',
      'word-spacing',
      'padding-top',
      'padding-right',
      'padding-bottom',
      'padding-left',
    ]);
  });

  it('puts the line in the middle of an area that is down the page and already scrolled', () => {
    const element = layout('20px');
    Object.defineProperty(element, 'clientHeight', { value: 100 });
    placeCaret(element, 5);
    // The line's bottom is 418 below the top of the text; half the area is taken off.
    expect(element.scrollTop).toBe(368);
  });

  it('is hidden, takes no room and breaks lines as a text area does', () => {
    caretBottomOf(layout('20px'));
    const style = mirrors()[0]?.style;
    expect(
      [
        'position',
        'top',
        'left',
        'visibility',
        'contain',
        'box-sizing',
        'white-space',
        'overflow-wrap',
      ].map((name) => style?.getPropertyValue(name)),
    ).toEqual([
      'fixed',
      expect.stringMatching(/^0(px)?$/),
      expect.stringMatching(/^0(px)?$/),
      'hidden',
      'strict',
      'content-box',
      'pre-wrap',
      'break-word',
    ]);
  });
});
