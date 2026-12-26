// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { boxOf } from './landing.ts';
import { type Box, createOutline, outlineBox } from './outline.ts';

/** happy-dom has no layout: every element has a box, but for one whose own style says it has none, and a template. */
const withLayout = (): void => {
  vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function (
    this: Element,
  ) {
    const { display } = (this as HTMLElement).style;
    const none =
      display === 'contents' ||
      display === 'none' ||
      this.tagName === 'TEMPLATE';
    return (none ? [] : [{}]) as unknown as DOMRectList;
  });
};

const box = (
  left: number,
  top: number,
  right: number,
  bottom: number,
): Box => ({
  left,
  top,
  right,
  bottom,
});

describe('outlineBox', () => {
  it('grows the element by the gap on each side', () => {
    expect(outlineBox(box(20, 30, 120, 60), [], 800)).toStrictEqual(
      box(13, 23, 127, 67),
    );
  });

  it('keeps the dark edge inside the sides of the view, and not inside its top and bottom', () => {
    expect(outlineBox(box(0, 0, 800, 40), [], 800)).toStrictEqual(
      box(3, -7, 797, 47),
    );
  });

  it('surrounds what every clip leaves of the element', () => {
    expect(
      outlineBox(
        box(20, 30, 320, 90),
        [box(50, -Infinity, 200, Infinity), box(-Infinity, 40, Infinity, 70)],
        800,
      ),
    ).toStrictEqual(box(43, 33, 207, 77));
  });

  it.each([
    ['a clip to its left', box(0, 0, 20, 600)],
    ['a clip to its right', box(120, 0, 600, 600)],
    ['a clip above it', box(0, 0, 600, 30)],
    ['a clip below it', box(0, 60, 600, 600)],
  ])('is undefined for %s', (_name, clip) => {
    expect(outlineBox(box(20, 30, 120, 60), [clip], 800)).toBeUndefined();
  });

  it('is undefined for an element of no size', () => {
    expect(outlineBox(box(20, 30, 20, 30), [], 800)).toBeUndefined();
  });
});

describe('createOutline', () => {
  const frames: FrameRequestCallback[] = [];

  afterEach(() => {
    frames.length = 0;
    vi.restoreAllMocks();
    document.body.innerHTML = '';
    document.querySelector('avc-outline')?.remove();
  });

  /** An outline over one element whose rectangle the test sets, with the frames and the flashes recorded. */
  function made(reduced = false) {
    withLayout();
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((frame) =>
      frames.push(frame),
    );
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query) =>
        ({
          matches: reduced && query === '(prefers-reduced-motion: reduce)',
        }) as MediaQueryList,
    );
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(800);
    document.body.innerHTML = '<h1>Title</h1>';
    const title = document.querySelector('h1') as Element;
    const rect = { left: 20, top: 30, right: 120, bottom: 60 };
    title.getBoundingClientRect = () => ({ ...rect }) as DOMRect;
    const outline = createOutline(window as Window & typeof globalThis, boxOf);
    const flash = vi.fn();
    const drawn = (): HTMLElement | null =>
      document.querySelector<HTMLElement>('avc-outline');
    const geometry = (): string[] => {
      const { display, left, top, width, height } = drawn()?.style ?? {};
      return [display, left, top, width, height] as string[];
    };
    let time = 0;
    vi.spyOn(window.performance, 'now').mockImplementation(() => time);
    const wait = (ms: number): void => {
      time += ms;
    };
    const show = (
      next: Element | undefined,
      why?: 'field' | 'positions',
      text?: string,
    ): void => {
      outline.show(next, why, text);
      const element = drawn();
      if (element) element.animate = flash;
    };
    return { title, rect, show, wait, drawn, geometry, flash };
  }

  /** The tag of the drawn box, or undefined when the box has none. */
  const tagOf = (drawn: () => HTMLElement | null) =>
    drawn()?.querySelector<HTMLElement>('avc-tag');

  it('draws one box outside the body, which takes no pointer events and leaves the body as it was', () => {
    const { title, show, drawn, geometry } = made();
    const before = document.body.outerHTML;
    show(title, 'field');
    expect(drawn()?.parentElement).toBe(document.documentElement);
    expect(drawn()?.style.pointerEvents).toBe('none');
    expect(drawn()?.style.position).toBe('fixed');
    expect(geometry()).toStrictEqual([
      'block',
      '13px',
      '23px',
      '114px',
      '44px',
    ]);
    expect(document.body.outerHTML).toBe(before);
    show(title);
    expect(document.querySelectorAll('avc-outline')).toHaveLength(1);
  });

  it('draws a 3 px orange line with a dark edge of 3 px, and 4 px between the element and the line', () => {
    const { title, show, drawn } = made();
    show(title, 'field');
    expect(drawn()?.style.cssText).toContain('3px solid');
    expect(drawn()?.style.cssText).toContain('0 0 0 3px');
    // The element starts at 20: the line is 3 px wide and 4 px from it.
    expect(drawn()?.style.left).toBe('13px');
  });

  it('puts the tag above the top left corner of the box when there is room, with its text, hidden from assistive technology', () => {
    const { title, rect, show, drawn } = made();
    rect.top = 60;
    rect.bottom = 90;
    show(title, 'field', 'Ancla: por-que');
    const tag = tagOf(drawn);
    expect(tag?.textContent).toBe('Ancla: por-que');
    expect(tag?.getAttribute('aria-hidden')).toBe('true');
    expect(tag?.style.display).toBe('block');
    expect(tag?.style.pointerEvents).toBe('none');
    expect(tag?.style.left).toBe('-6px');
    expect(tag?.style.top).toBe('auto');
    expect(tag?.style.bottom).toBe('calc(100% + 6px)');
  });

  it('puts the tag inside the top left corner of the box when no room is left above it', () => {
    const { title, show, drawn } = made();
    // The box starts at 23 px from the top of the view, and a tag needs 26 px above it.
    show(title, 'field', 'Ancla: por-que');
    const tag = tagOf(drawn);
    expect(tag?.style.display).toBe('block');
    expect(tag?.style.left).toBe('0px');
    expect(tag?.style.top).toBe('0px');
    expect(tag?.style.bottom).toBe('auto');
  });

  it('keeps the tag in view while the top of the box is above the view, no lower than the box', () => {
    const { title, rect, show, drawn } = made();
    rect.top = -500;
    rect.bottom = 400;
    show(title, 'field', 'Ancla: por-que');
    // The box starts 507 px above the top of the view.
    expect(tagOf(drawn)?.style.top).toBe('507px');
    rect.bottom = 5;
    show(title, 'field', 'Ancla: por-que');
    // The box ends 12 px into the view: the tag stops at its bottom.
    expect(tagOf(drawn)?.style.top).toBe('493px');
  });

  it('draws no tag for a box with no text, and hides the tag with its box', () => {
    const { title, show, drawn } = made();
    show(title, 'field');
    expect(tagOf(drawn)?.style.display).toBe('none');
    show(title, 'field', 'Ancla');
    expect(tagOf(drawn)?.style.display).toBe('block');
    show(undefined, 'field');
    expect(drawn()?.style.display).toBe('none');
    expect(tagOf(drawn)?.style.display).toBe('none');
  });

  it('takes the text of the element it is given, and keeps it while the box keeps its element', () => {
    const { title, show, drawn } = made();
    show(title, 'field', 'Ancla: a');
    show(title, undefined, 'Ancla: ab');
    expect(tagOf(drawn)?.textContent).toBe('Ancla: ab');
    show(undefined, 'positions');
    expect(tagOf(drawn)?.textContent).toBe('Ancla: ab');
    expect(tagOf(drawn)?.style.display).toBe('block');
  });

  it('moves the tag inside the box on the frame in which the box reaches the top of the view', () => {
    const { title, rect, show, drawn } = made();
    rect.top = 60;
    rect.bottom = 90;
    show(title, 'field', 'Ancla');
    expect(tagOf(drawn)?.style.top).toBe('auto');
    rect.top = 30;
    rect.bottom = 60;
    frames.at(-1)?.(0);
    expect(tagOf(drawn)?.style.top).toBe('0px');
  });

  it('follows its element on each frame, until it is cleared', () => {
    const { title, rect, show, geometry } = made();
    show(title, 'field');
    rect.top = 130;
    rect.bottom = 160;
    frames.at(-1)?.(0);
    expect(geometry()).toStrictEqual([
      'block',
      '13px',
      '123px',
      '114px',
      '44px',
    ]);
    const asked = frames.length;
    show(undefined, 'field');
    expect(geometry()[0]).toBe('none');
    frames.at(-1)?.(0);
    expect(frames).toHaveLength(asked);
  });

  it('keeps its element while no other is found, and hides once that one has left the page', () => {
    const { title, show, geometry } = made();
    show(title, 'field');
    show(undefined);
    expect(geometry()[0]).toBe('block');
    title.remove();
    show(undefined);
    expect(geometry()[0]).toBe('none');
  });

  it('flashes when what its element shows has changed, and only then', () => {
    const { title, show, wait, flash } = made();
    show(title, 'field');
    show(title);
    expect(flash).not.toHaveBeenCalled();
    title.textContent = 'Another';
    show(title);
    expect(flash).toHaveBeenCalledTimes(1);
    expect(flash.mock.calls[0]?.[1]).toStrictEqual({
      duration: 1400,
      easing: 'ease-out',
    });
    wait(1500);
    title.textContent = 'A third';
    show(undefined);
    expect(flash).toHaveBeenCalledTimes(2);
  });

  it('flashes when the element that replaced it shows something else, and not for another field', () => {
    const { title, show, flash } = made();
    show(title, 'field');
    const other = document.createElement('p');
    other.textContent = 'Other';
    document.body.append(other);
    show(other, 'field');
    expect(flash).not.toHaveBeenCalled();
    const next = document.createElement('p');
    next.textContent = 'New';
    other.replaceWith(next);
    show(next);
    expect(flash).toHaveBeenCalledTimes(1);
  });

  it('flashes once for changes that follow each other, and again after a pause', () => {
    const { title, show, wait, flash } = made();
    show(title, 'field');
    const change = (after: number, text: string): void => {
      wait(after);
      title.textContent = text;
      show(title);
    };
    change(0, 'A');
    change(300, 'Ab');
    change(300, 'Abc');
    expect(flash).toHaveBeenCalledTimes(1);
    // Long after the flash began, and not after the last change.
    change(1400, 'Abcd');
    expect(flash).toHaveBeenCalledTimes(1);
    change(1500, 'Abcde');
    expect(flash).toHaveBeenCalledTimes(2);
  });

  it('does not flash when new positions give another element, which the next render is compared with', () => {
    const { title, show, flash } = made();
    show(title, 'field');
    const own = document.createElement('p');
    own.textContent = 'Own';
    document.body.append(own);
    show(own, 'positions');
    show(own);
    expect(flash).not.toHaveBeenCalled();
    own.textContent = 'Changed';
    show(own);
    expect(flash).toHaveBeenCalledTimes(1);
  });

  it('stays steady for a visitor who prefers reduced motion', () => {
    const { title, show, flash, geometry } = made(true);
    show(title, 'field');
    title.textContent = 'Another';
    show(title);
    expect(flash).not.toHaveBeenCalled();
    expect(geometry()[0]).toBe('block');
  });

  it('cuts the box to the ancestors that cut off their overflow', () => {
    const { title, show, geometry } = made();
    const section = document.createElement('section');
    section.style.overflowX = 'hidden';
    section.style.overflowY = 'hidden';
    section.getBoundingClientRect = () =>
      ({ left: 0, top: 0, right: 80, bottom: 50 }) as DOMRect;
    document.body.append(section);
    section.append(title);
    show(title, 'field');
    expect(geometry()).toStrictEqual(['block', '13px', '23px', '74px', '34px']);
  });
});

describe('the item of a list and its tint', () => {
  const frames: FrameRequestCallback[] = [];

  afterEach(() => {
    frames.length = 0;
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
    document.querySelector('avc-moved')?.remove();
  });

  function made(reduced = false) {
    withLayout();
    vi.useFakeTimers();
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((frame) =>
      frames.push(frame),
    );
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query) =>
        ({
          matches: reduced && query === '(prefers-reduced-motion: reduce)',
        }) as MediaQueryList,
    );
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(800);
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(600);
    const animate = vi.fn();
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
      function (this: Element) {
        const top = Number(this.getAttribute('data-top') ?? 0);
        const bottom = Number(this.getAttribute('data-bottom') ?? top + 50);
        return { left: 20, top, right: 220, bottom } as DOMRect;
      },
    );
    Element.prototype.animate = animate;
    document.body.innerHTML =
      '<ul><li data-top="10">One</li><li data-top="100">Two</li></ul>';
    const outline = createOutline(window as Window & typeof globalThis, boxOf);
    const layers = (): HTMLElement[] => [
      ...document.querySelectorAll<HTMLElement>('avc-moved'),
    ];
    const arrow = (): string =>
      (layers()[0]!.firstElementChild as SVGElement).style.transform;
    return { outline, layers, arrow, animate };
  }

  it.each([
    ['where the two items part', [[0, 1, 0]], [[0, 0, 0]], [0, 1]],
    [
      'the holder of every field of the item',
      [
        [0, 1, 0, 0],
        [0, 1, 1],
      ],
      [[0, 0, 0]],
      [0, 1],
    ],
    ['the field itself, with no other item', [[0, 1]], [], [0, 1]],
    ['nothing for an item with no place', [], [[0, 0]], undefined],
    ['nothing when one item holds the other', [[0, 1]], [[0, 1, 0]], undefined],
    ['nothing for the whole body', [[0], [1]], [], undefined],
  ])('is %s', (_name, own, other, place) => {
    expect(made().outline.itemOf(own, other)).toStrictEqual(place);
  });

  it('tints the element at a place, with an arrow as the move went, and removes the tint', () => {
    const { outline, layers, arrow, animate } = made();
    const items = document.querySelectorAll('li');
    expect(outline.tint([0, 1], false)).toBe(items[1]);
    const [layer] = layers();
    expect(layer?.parentElement).toBe(document.documentElement);
    expect(layer?.style.pointerEvents).toBe('none');
    expect([layer?.style.display, layer?.style.top]).toStrictEqual([
      'grid',
      '100px',
    ]);
    expect(arrow()).toBe('rotate(180deg)');
    expect(animate.mock.calls[0]?.[1]).toStrictEqual({
      duration: 1500,
      easing: 'ease-out',
      fill: 'forwards',
    });
    outline.tint([0, 0], true);
    expect(layers()).toHaveLength(1);
    expect(arrow()).not.toBe('rotate(180deg)');
    vi.advanceTimersByTime(1500);
    expect(layers()).toStrictEqual([]);
  });

  it('keeps inside the view on a block taller than it', () => {
    const { outline, layers } = made();
    const item = document.querySelectorAll('li')[0] as Element;
    item.setAttribute('data-top', '-100');
    item.setAttribute('data-bottom', '900');
    outline.tint([0, 0], true);
    expect([layers()[0]?.style.top, layers()[0]?.style.height]).toStrictEqual([
      '0px',
      '600px',
    ]);
  });

  it('stays with the place when the site moves the elements, and moves a running tint without restarting it', () => {
    const { outline, layers, animate } = made();
    const list = document.querySelector('ul') as Element;
    const [one, two] = [...list.children] as [Element, Element];
    outline.tint([0, 1], false);
    list.prepend(two);
    frames.at(-1)?.(0);
    expect(layers()[0]?.style.top).toBe('10px');
    expect(outline.tint([0, 0])).toBe(two);
    expect(animate).toHaveBeenCalledTimes(1);
    list.append(one);
    expect(outline.tint([0, 1])).toBe(one);
  });

  /** The second item of the list is a wrapper with no box around `inner`. */
  const wrapped = (inner: string): Element => {
    const item = document.querySelectorAll('li')[1] as Element;
    item.outerHTML = `<div style="display:contents">${inner}</div>`;
    return document.querySelector('ul')?.children[1] as Element;
  };

  it('tints the one element with a box inside a wrapper with none, however deep, and returns it', () => {
    const { outline, layers } = made();
    wrapped(
      '<template></template><div style="display:contents"><li data-top="100">Two</li></div>',
    );
    const inner = document.querySelector('[data-top="100"]');
    expect(outline.tint([0, 1], false)).toBe(inner);
    expect([layers()[0]?.style.display, layers()[0]?.style.top]).toStrictEqual([
      'grid',
      '100px',
    ]);
  });

  it('tints nothing for a wrapper with two elements with a box', () => {
    const { outline, layers } = made();
    wrapped('<b>One</b><i>Two</i>');
    expect(outline.tint([0, 1], false)).toBeUndefined();
    expect(layers()[0]?.style.display).toBe('none');
  });

  it('draws the outline on the element inside a wrapper, or else on what holds the wrapper', () => {
    const { outline } = made();
    const drawn = () =>
      document.querySelector<HTMLElement>('avc-outline')?.style;
    outline.show(wrapped('<li data-top="100">Two</li>'), 'field');
    expect([drawn()?.display, drawn()?.top]).toStrictEqual(['block', '93px']);
    const list = document.querySelector('ul') as Element;
    list.setAttribute('data-top', '40');
    list.lastElementChild!.innerHTML = '<b>One</b><i>Two</i>';
    outline.show(list.lastElementChild!, 'field');
    expect([drawn()?.display, drawn()?.top]).toStrictEqual(['block', '33px']);
    document.body.innerHTML =
      '<div style="display:contents"><b>One</b><i>Two</i></div>';
    outline.show(document.body.firstElementChild!, 'field');
    expect(drawn()?.display).toBe('none');
    document.querySelector('avc-outline')?.remove();
  });

  it('removes a running tint when it is ended', () => {
    const { outline, layers } = made();
    outline.tint([0, 1], false);
    outline.end();
    expect(layers()).toStrictEqual([]);
    expect(outline.tint([0, 1])).toBeUndefined();
  });

  it('starts no tint to move once the last one is gone', () => {
    const { outline, layers } = made();
    expect(outline.tint([0, 1])).toBeUndefined();
    expect(layers()).toStrictEqual([]);
  });

  it('keeps the tint as it is, then drops it, for a visitor who prefers reduced motion', () => {
    const { outline, animate } = made(true);
    outline.tint([0, 1], false);
    expect(animate.mock.calls[0]?.[1]).toMatchObject({
      easing: 'steps(1,end)',
    });
  });
});

describe('the corner tag', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.querySelectorAll('avc-tag, avc-outline').forEach((node) => {
      node.remove();
    });
  });

  /** The tags on the page with no box: the corner tags, which are appended to the document element. */
  const corners = (): HTMLElement[] =>
    Array.from(document.querySelectorAll<HTMLElement>('avc-tag')).filter(
      (tag) => tag.parentElement === document.documentElement,
    );

  it('shows its text alone on the top left corner of the view, fixed, with no box, line or icon, hidden from assistive technology', () => {
    const outline = createOutline(window as Window & typeof globalThis, boxOf);
    outline.corner('Meta título: Guía', true);
    const [tag] = corners();
    expect(tag?.textContent).toBe('Meta título: Guía');
    expect(tag?.style.position).toBe('fixed');
    expect(tag?.style.left).toBe('0px');
    expect(tag?.style.top).toBe('0px');
    expect(tag?.style.display).toBe('block');
    expect(tag?.style.pointerEvents).toBe('none');
    expect(tag?.getAttribute('aria-hidden')).toBe('true');
    expect(document.querySelectorAll('avc-outline, avc-moved')).toHaveLength(0);
  });

  it('takes each new text in the same tag, and hides it for undefined', () => {
    const outline = createOutline(window as Window & typeof globalThis, boxOf);
    outline.corner('Meta título: Gu', true);
    outline.corner('Meta título: Guía', true);
    expect(corners().map((tag) => tag.textContent)).toStrictEqual([
      'Meta título: Guía',
    ]);
    outline.corner(undefined, true);
    expect(corners().map((tag) => tag.style.display)).toStrictEqual(['none']);
    expect(corners().map((tag) => tag.textContent)).toStrictEqual(['']);
    outline.corner('Publicada: no', true);
    expect(corners().map((tag) => tag.style.display)).toStrictEqual(['block']);
  });

  it('keeps a tag that shows through a change of its text while the positions are not known, with the new text', () => {
    const outline = createOutline(window as Window & typeof globalThis, boxOf);
    outline.corner('Publicada: no', true, 'positions');
    outline.corner('Publicada: Sí', false);
    expect(
      corners().map((tag) => [tag.textContent, tag.style.display]),
    ).toStrictEqual([['Publicada: Sí', 'block']]);
  });

  it('gives a new field no tag while its positions are not known, and shows it once they are', () => {
    const outline = createOutline(window as Window & typeof globalThis, boxOf);
    outline.corner('Publicada: no', true, 'positions');
    outline.corner('Meta título: Guía', false, 'field');
    expect(corners().map((tag) => tag.style.display)).toStrictEqual(['none']);
    outline.corner('Meta título: Guía', true, 'positions');
    expect(
      corners().map((tag) => [tag.textContent, tag.style.display]),
    ).toStrictEqual([['Meta título: Guía', 'block']]);
  });

  it('shows no tag, and appends none, for a text whose positions are not known and that is not shown yet', () => {
    const outline = createOutline(window as Window & typeof globalThis, boxOf);
    outline.corner('Meta título: Guía', false);
    expect(corners().every((tag) => tag.style.display === 'none')).toBe(true);
  });
});
