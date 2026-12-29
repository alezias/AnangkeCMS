// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { boxOf } from './landing.ts';
import { elementAt } from './locate.ts';
import {
  type Box,
  createOutline,
  type HoverPlace,
  outlineBox,
  type Spot,
} from './outline.ts';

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

  it('keeps the box inside the sides of the view, and not inside its top and bottom', () => {
    expect(outlineBox(box(0, 0, 800, 40), [], 800)).toStrictEqual(
      box(3, -7, 797, 47),
    );
  });

  it('reaches both sides of the view with no gap, for a tint of an element as wide as the view', () => {
    expect(outlineBox(box(0, 30, 800, 60), [], 800, 0)).toStrictEqual(
      box(0, 30, 800, 60),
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
    const outline = createOutline(
      window as Window & typeof globalThis,
      boxOf,
      () => undefined,
      elementAt,
    );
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
      broken?: boolean,
    ): void => {
      outline.show(next, why, text, broken);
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

  it('draws a 3 px orange line with a dark edge of 1 px, and 4 px between the element and the line', () => {
    const { title, show, drawn } = made();
    show(title, 'field');
    expect(drawn()?.style.cssText).toContain('3px solid');
    expect(drawn()?.style.cssText).toContain('0 0 0 1px');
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

  it.each([
    ['above the box', 60, 800, 740, 200, '-136px'],
    ['inside its corner', 30, 800, 740, 200, '-136px'],
    ['on a phone', 60, 390, 300, 120, '-26px'],
    [
      'no further than the left side, for a tag wider than the view',
      60,
      390,
      300,
      500,
      '-296px',
    ],
    ['not at all when there is room', 60, 800, 200, 120, '-6px'],
  ])(
    'moves a tag that would leave the right side of the view to the left: %s',
    (_name, top, view, left, width, expected) => {
      const { title, rect, show, drawn } = made();
      Object.assign(rect, { left, right: left + 40, top, bottom: top + 30 });
      vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(view);
      vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(
        width,
      );
      vi.spyOn(HTMLElement.prototype, 'clientLeft', 'get').mockReturnValue(3);
      show(title, 'field', 'Ancla');
      expect(tagOf(drawn)?.style.left).toBe(expected);
    },
  );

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

  it('takes the text of the element it is given', () => {
    const { title, show, drawn } = made();
    show(title, 'field', 'Ancla: a');
    show(title, undefined, 'Ancla: ab');
    expect(tagOf(drawn)?.textContent).toBe('Ancla: ab');
    show(title, 'positions');
    expect(tagOf(drawn)?.textContent).toBe('');
    expect(tagOf(drawn)?.style.display).toBe('none');
  });

  it('breaks the line for a field that nobody sees now, and only for it', () => {
    const { title, show, drawn } = made();
    show(title, 'field', 'Ancla', true);
    expect(drawn()?.style.outline).toContain('dashed 3px');
    expect(drawn()?.style.outlineOffset).toBe('-3px');
    expect(drawn()?.style.borderColor).toBe('transparent');
    expect(drawn()?.style.display).toBe('block');
    show(title);
    expect(drawn()?.style.outline).toBe('');
    expect(drawn()?.style.display).toBe('block');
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

  it('hides when it is given no element', () => {
    const { title, show, geometry } = made();
    show(title, 'field');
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
    show(title);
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
    const outline = createOutline(
      window as Window & typeof globalThis,
      boxOf,
      () => undefined,
      elementAt,
    );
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
    const outline = createOutline(
      window as Window & typeof globalThis,
      boxOf,
      () => undefined,
      elementAt,
    );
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
    const outline = createOutline(
      window as Window & typeof globalThis,
      boxOf,
      () => undefined,
      elementAt,
    );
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
    const outline = createOutline(
      window as Window & typeof globalThis,
      boxOf,
      () => undefined,
      elementAt,
    );
    outline.corner('Publicada: no', true, 'positions');
    outline.corner('Publicada: Sí', false);
    expect(
      corners().map((tag) => [tag.textContent, tag.style.display]),
    ).toStrictEqual([['Publicada: Sí', 'block']]);
  });

  it('gives a new field no tag while its positions are not known, and shows it once they are', () => {
    const outline = createOutline(
      window as Window & typeof globalThis,
      boxOf,
      () => undefined,
      elementAt,
    );
    outline.corner('Publicada: no', true, 'positions');
    outline.corner('Meta título: Guía', false, 'field');
    expect(corners().map((tag) => tag.style.display)).toStrictEqual(['none']);
    outline.corner('Meta título: Guía', true, 'positions');
    expect(
      corners().map((tag) => [tag.textContent, tag.style.display]),
    ).toStrictEqual([['Meta título: Guía', 'block']]);
  });

  it('shows no tag, and appends none, for a text whose positions are not known and that is not shown yet', () => {
    const outline = createOutline(
      window as Window & typeof globalThis,
      boxOf,
      () => undefined,
      elementAt,
    );
    outline.corner('Meta título: Guía', false);
    expect(corners().every((tag) => tag.style.display === 'none')).toBe(true);
  });
});

describe('createOutline: the box under a resting pointer', () => {
  const frames: FrameRequestCallback[] = [];
  let time = 0;

  afterEach(() => {
    frames.length = 0;
    time = 0;
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
    for (const layer of document.querySelectorAll('avc-outline,avc-hover'))
      layer.remove();
  });

  /** A page of a card with a title and a note, and another paragraph, with the rest time on fake timers. */
  function made() {
    withLayout();
    vi.useFakeTimers();
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((frame) =>
      frames.push(frame),
    );
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    vi.spyOn(window, 'matchMedia').mockReturnValue({
      matches: false,
    } as MediaQueryList);
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(800);
    vi.spyOn(window.performance, 'now').mockImplementation(() => time);
    document.body.innerHTML =
      '<div id="card"><h1><em>Big</em> title</h1><span>note</span></div><p>other</p>';
    const get = (selector: string) =>
      document.querySelector(selector) as HTMLElement;
    for (const element of document.body.querySelectorAll('*'))
      element.getBoundingClientRect = () =>
        ({ left: 20, top: 30, right: 120, bottom: 60 }) as DOMRect;
    const outline = createOutline(
      window as Window & typeof globalThis,
      boxOf,
      () => undefined,
      elementAt,
    );
    const place = (selector: string, path = ['title']): HoverPlace => ({
      at: get(selector),
      document: 'blog/a',
      path,
    });
    const ask = vi.fn(
      (_target: Element, _x: number, _y: number): HoverPlace | undefined =>
        place('h1'),
    );
    /** A movement over an element, by default at a point inside the elements' box. */
    const move = (selector: string, x = 25, y = 35): void => {
      outline.point(
        { target: get(selector), clientX: x, clientY: y } as never,
        ask,
      );
    };
    const answer = (more: object = {}): void => {
      outline.hear({
        type: 'preview:hover-name',
        document: 'blog/a',
        path: ['title'],
        name: 'Title',
        ...more,
      });
    };
    const hover = () => document.querySelector<HTMLElement>('avc-hover');
    const shown = () => hover()?.style.display === 'block';
    const rest = () => vi.advanceTimersByTime(100);
    /** The box drawn for the title. */
    const draw = () => {
      move('h1');
      rest();
      answer();
    };
    return { outline, get, place, ask, move, answer, hover, shown, rest, draw };
  }

  it('keeps no name in the tag of a box it took away', () => {
    const { outline, hover, shown, draw } = made();
    draw();
    expect(hover()?.textContent).not.toBe('');
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(shown()).toBe(false);
    expect(hover()?.textContent).toBe('');
  });

  it('asks once, for the last place, when the pointer has rested 100 ms, and nothing while it moves', () => {
    const { ask, move, get } = made();
    move('p');
    vi.advanceTimersByTime(60);
    move('em', 7, 8);
    vi.advanceTimersByTime(60);
    move('h1', 9, 10);
    vi.advanceTimersByTime(99);
    expect(ask).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(ask.mock.calls).toEqual([[get('h1'), 9, 10]]);
  });

  it('asks again on a rest at a new point of the same element, and leaves the box of the same place as it is', () => {
    const { draw, move, rest, ask, shown, hover } = made();
    draw();
    const set = vi.spyOn(hover() as HTMLElement, 'append');
    const before = hover()?.getAttribute('style');
    move('h1', 30, 40);
    expect(shown()).toBe(true);
    rest();
    expect(ask).toHaveBeenCalledTimes(2);
    expect(shown()).toBe(true);
    expect(hover()?.getAttribute('style')).toBe(before);
    expect(set).not.toHaveBeenCalled();
  });

  it('draws nothing for an answer that comes after the pointer moved within the target', () => {
    const { move, rest, answer, shown } = made();
    move('h1');
    rest();
    move('h1', 26, 36);
    answer();
    expect(shown()).toBe(false);
  });

  it('goes from one field to the other under one link that covers both', () => {
    withLayout();
    const { outline, get, ask, place, move, rest, answer, hover, shown } =
      made();
    get('h1').getBoundingClientRect = () =>
      ({ left: 20, top: 40, right: 120, bottom: 70 }) as DOMRect;
    get('p').getBoundingClientRect = () =>
      ({ left: 20, top: 90, right: 120, bottom: 120 }) as DOMRect;
    // The target is the link for every point; what is beneath it goes by the point.
    ask.mockImplementation((_target, _x, y) =>
      y < 80 ? place('h1') : place('p', ['text']),
    );
    const name = () => hover()?.textContent;
    move('#card', 30, 50);
    rest();
    answer();
    expect(name()).toBe('Title');
    move('#card', 30, 100);
    expect(shown()).toBe(false);
    rest();
    answer({ path: ['text'], name: 'Text' });
    expect(shown()).toBe(true);
    expect(name()).toBe('Text');
    expect(hover()?.style.top).toBe('83px');
    move('#card', 30, 50);
    rest();
    answer();
    expect(name()).toBe('Title');
    outline.end();
  });

  it('draws the field a later rest finds on the same target, after a rest that found none', () => {
    const { ask, move, rest, answer, shown } = made();
    ask.mockReturnValueOnce(undefined);
    move('#card');
    rest();
    move('#card', 30, 40);
    rest();
    answer();
    expect(shown()).toBe(true);
  });

  it('draws nothing until the name comes, then line and name together', () => {
    const { move, rest, answer, hover, shown, get } = made();
    // Low enough that the tag has its room above the box.
    get('h1').getBoundingClientRect = () =>
      ({ left: 20, top: 40, right: 120, bottom: 70 }) as DOMRect;
    move('h1');
    rest();
    expect(hover()).toBeNull();
    answer();
    expect(shown()).toBe(true);
    expect(hover()?.parentElement).toBe(document.documentElement);
    expect(hover()?.style.pointerEvents).toBe('none');
    expect(hover()?.style.left).toBe('13px');
    expect(hover()?.style.width).toBe('114px');
    expect(hover()?.style.border).toContain('2px solid');
    const tag = hover()?.querySelector<HTMLElement>('avc-tag');
    expect(tag?.textContent).toBe('Title');
    expect(tag?.style.display).toBe('block');
    expect(tag?.style.opacity).toBe('.85');
    expect(tag?.style.left).toBe('-3px');
    expect(tag?.style.bottom).toBe('calc(100% + 3px)');
  });

  it.each([
    ['another document', { document: 'blog/b' }],
    ['another field', { path: ['description'] }],
    ['a name that is no text', { name: 1 }],
    ['another kind of message', { type: 'preview:hover' }],
  ])('draws nothing for an answer with %s', (_name, more) => {
    const { move, rest, answer, shown } = made();
    move('h1');
    rest();
    answer(more);
    expect(shown()).toBe(false);
  });

  it('draws nothing for a late answer, after the pointer moved on', () => {
    const { move, answer, shown, rest } = made();
    move('h1');
    rest();
    move('p');
    answer();
    expect(shown()).toBe(false);
  });

  it.each([[null], [undefined], ['text']])(
    'takes no harm from a message that is no object: %j',
    (message) => {
      const { outline, draw, shown } = made();
      draw();
      outline.hear(message);
      expect(shown()).toBe(true);
    },
  );

  it('draws nothing for an answer that no question waits for', () => {
    const { answer, shown } = made();
    answer();
    expect(shown()).toBe(false);
  });

  it('draws nothing when the page asked about no place', () => {
    const { ask, move, rest, answer, shown } = made();
    ask.mockReturnValue(undefined);
    move('h1');
    rest();
    answer();
    expect(shown()).toBe(false);
  });

  it.each([
    ['left of', 19, 35],
    ['right of', 121, 35],
    ['above', 25, 29],
    ['below', 25, 61],
  ])(
    'takes the box at once when the pointer is %s the element',
    (_side, x, y) => {
      const { draw, move, shown } = made();
      draw();
      move('em', 120, 60);
      expect(shown()).toBe(true);
      move('h1', x, y);
      expect(shown()).toBe(false);
    },
  );

  it('asks again on the way back to an element that was left', () => {
    const { draw, move, rest, ask } = made();
    draw();
    move('p', 5, 6);
    move('h1');
    rest();
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('takes the old box away as a rest finds another place in it', () => {
    const { draw, move, rest, shown, ask, place } = made();
    draw();
    ask.mockReturnValue(place('em'));
    move('em');
    rest();
    expect(shown()).toBe(false);
  });

  it('takes the old box away as a rest finds no place', () => {
    const { draw, move, rest, shown, ask } = made();
    draw();
    ask.mockReturnValue(undefined);
    move('em');
    rest();
    expect(shown()).toBe(false);
  });

  it.each([
    ['a press', () => new PointerEvent('pointerdown', { bubbles: true })],
    ['a key', () => new KeyboardEvent('keydown', { bubbles: true })],
    ['a scroll', () => new Event('scroll')],
    [
      'the pointer leaving the page',
      () => new PointerEvent('pointerout', { bubbles: true }),
    ],
  ])('goes at once on %s', (_name, event) => {
    const { draw, shown, get } = made();
    draw();
    get('h1').dispatchEvent(event());
    expect(shown()).toBe(false);
  });

  it('stays while the pointer goes from one element to another inside the page', () => {
    const { draw, shown, get } = made();
    draw();
    get('h1').dispatchEvent(
      new PointerEvent('pointerout', {
        bubbles: true,
        relatedTarget: get('em'),
      }),
    );
    expect(shown()).toBe(true);
  });

  it('asks nothing after a press that came before the pointer had rested', () => {
    const { move, get, rest, ask } = made();
    move('h1');
    get('h1').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    rest();
    expect(ask).not.toHaveBeenCalled();
  });

  it('goes when Edit turns off, and drops a question that waits', () => {
    const { outline, draw, shown, answer } = made();
    draw();
    outline.hear({ type: 'preview:edit-clicks', on: false });
    expect(shown()).toBe(false);
    answer();
    expect(shown()).toBe(false);
  });

  it('goes at a render or another field, also for a question that waits', () => {
    const { outline, draw, shown, move, rest, answer } = made();
    draw();
    outline.show(undefined);
    expect(shown()).toBe(false);
    move('p');
    move('h1');
    rest();
    outline.show(undefined, 'field');
    answer();
    expect(shown()).toBe(false);
  });

  it('goes at the end of a page', () => {
    const { outline, draw, shown } = made();
    draw();
    outline.end();
    expect(shown()).toBe(false);
  });

  it('draws nothing on the element being edited', () => {
    const { outline, get, move, rest, answer, shown } = made();
    outline.show(get('h1'), 'field');
    move('h1');
    rest();
    answer();
    expect(shown()).toBe(false);
  });

  it('draws over another element while one is being edited', () => {
    const { outline, get, draw, shown } = made();
    outline.show(get('p'), 'field');
    draw();
    expect(shown()).toBe(true);
  });

  it.each([
    ['inside', '#card', 'h1'],
    ['around', 'h1', '#card'],
  ])(
    'draws nothing %s the element whose change flashes, until the flash ends',
    (_name, edited, hovered) => {
      const { outline, get, ask, place, move, rest, answer, shown } = made();
      ask.mockReturnValue(place(hovered));
      outline.show(get(edited), 'field');
      time = 5000;
      get(edited).setAttribute('data-changed', '');
      outline.show(get(edited));
      move('h1');
      rest();
      answer();
      expect(shown()).toBe(false);
      time += 1400;
      move('p');
      move('h1');
      rest();
      answer();
      expect(shown()).toBe(true);
    },
  );

  it('draws nothing while the tint of a moved block shows, and takes a box that shows as the tint starts', () => {
    const { outline, draw, shown, move, rest, answer } = made();
    draw();
    outline.tint([0], true);
    expect(shown()).toBe(false);
    move('p');
    move('h1');
    rest();
    answer();
    expect(shown()).toBe(false);
    vi.advanceTimersByTime(1500);
    move('p');
    move('h1');
    rest();
    answer();
    expect(shown()).toBe(true);
  });

  it('follows its element each frame, and hides for one a patch took away', () => {
    const { draw, get, shown, hover } = made();
    draw();
    get('h1').getBoundingClientRect = () =>
      ({ left: 40, top: 50, right: 140, bottom: 80 }) as DOMRect;
    frames.at(-1)?.(0);
    expect(hover()?.style.left).toBe('33px');
    get('h1').remove();
    frames.at(-1)?.(16);
    expect(shown()).toBe(false);
  });
});

describe('the marks of the added items', () => {
  const frames: FrameRequestCallback[] = [];

  afterEach(() => {
    frames.length = 0;
    vi.restoreAllMocks();
    document.body.innerHTML = '';
    for (const layer of document.querySelectorAll(
      'avc-new,avc-tag,avc-moved,avc-outline',
    ))
      layer.remove();
  });

  const TWO = '<ul><li data-top="100">One</li><li data-top="200">Two</li></ul>';
  const FIRST = [[0, 0]];
  const SECOND = [[0, 1]];

  function made(editing?: boolean) {
    withLayout();
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((frame) =>
      frames.push(frame),
    );
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(800);
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(600);
    const scrolled = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
      function (this: Element) {
        const top = Number(this.getAttribute('data-top') ?? 0);
        return { left: 20, top, right: 220, bottom: top + 50 } as DOMRect;
      },
    );
    document.body.innerHTML = TWO;
    const reveal = vi.fn();
    const outline = createOutline(
      window as Window & typeof globalThis,
      boxOf,
      reveal,
      elementAt,
      editing,
    );
    const layers = (): HTMLElement[] => [
      ...document.querySelectorAll<HTMLElement>('avc-new'),
    ];
    const items = document.querySelectorAll('li');
    return { outline, layers, reveal, scrolled, items };
  }

  const spot = (more: Partial<Spot> = {}): Spot => ({
    document: 'pages/one',
    path: ['cards', 1],
    own: SECOND,
    other: FIRST,
    under: false,
    tag: 'New · 2 to fill in',
    ...more,
  });

  const geometry = ({ style }: HTMLElement): string[] => [
    style.top,
    style.height,
  ];

  it('draws no mark outside Edit, still goes to the new item, and draws them again in Edit', () => {
    const { outline, layers, reveal } = made(false);
    const lone = spot({ own: [], other: [], mark: 'line', tag: 'New: C' });
    outline.added([spot({ mark: 'open', go: 1 }), lone]);
    const shown = (): string[] => [
      ...[...document.querySelectorAll<HTMLElement>('avc-new')].map(
        (layer) => layer.style.display,
      ),
      ...[...document.querySelectorAll<HTMLElement>('avc-tag')].map(
        (tag) => tag.style.display,
      ),
    ];
    expect(shown()).toStrictEqual(['none', 'none', 'none']);
    expect(reveal).toHaveBeenCalledTimes(1);
    expect(layers()).toHaveLength(1);
    outline.hear({ type: 'preview:edit-clicks', on: true });
    frames.at(-1)?.(0);
    expect(shown()).toStrictEqual(['block', 'block', 'block']);
    outline.hear({ type: 'preview:edit-clicks', on: false });
    frames.at(-1)?.(0);
    expect(shown()).toStrictEqual(['none', 'none', 'none']);
  });

  it('draws a light tint over an item with something to fill in, with its tag and no outline', () => {
    const { outline, layers } = made();
    outline.added([spot({ mark: 'open' })]);
    const [layer] = layers();
    expect(geometry(layer!)).toStrictEqual(['200px', '50px']);
    expect(layer!.style.border).toBe('');
    expect(layer!.style.backgroundColor).toBe('rgb(242 140 40 / .18)');
    expect(layer!.style.display).toBe('block');
    expect(layer!.textContent).toBe('New · 2 to fill in');
    expect(document.querySelector('avc-moved')).toBeNull();
  });

  it('reaches both sides of the view with the tint of an item as wide as the view', () => {
    const { outline, layers, items } = made();
    items[1]!.getBoundingClientRect = () =>
      ({ left: 0, top: 200, right: 800, bottom: 250 }) as DOMRect;
    outline.added([spot({ mark: 'open' })]);
    expect(layers()[0]!.style.left).toBe('0px');
    expect(layers()[0]!.style.width).toBe('800px');
  });

  it('draws the tint and no tag over an item with nothing to fill in', () => {
    const { outline, layers } = made();
    outline.added([spot({ mark: 'open', tag: undefined })]);
    expect(layers()[0]!.style.backgroundColor).toBe('rgb(242 140 40 / .18)');
    expect(layers()[0]!.style.display).toBe('block');
    expect(layers()[0]!.textContent).toBe('');
    expect(document.querySelector('avc-tag')).toBeNull();
  });

  it('puts the tint under the edit line and the teal box, with the corners of its item, and lets clicks through', () => {
    const { outline, layers, items } = made();
    items[1]!.style.borderRadius = '10px';
    outline.added([spot({ mark: 'open' })]);
    expect(layers()[0]!.style.zIndex).toBe('2147483646');
    expect(layers()[0]!.style.pointerEvents).toBe('none');
    expect(layers()[0]!.style.borderRadius).toBe('10px');
    outline.show(items[1]);
    expect(
      document.querySelector<HTMLElement>('avc-outline')!.style.zIndex,
    ).toBe('2147483647');
  });

  it('follows the corners of its item when they change after the mark is drawn', () => {
    const { outline, layers, items } = made();
    items[1]!.style.borderRadius = '10px';
    outline.added([spot({ mark: 'open' })]);
    items[1]!.style.borderRadius = '16px';
    frames.at(-1)!(0);
    expect(layers()[0]!.style.borderRadius).toBe('16px');
  });

  it('puts the tag on the top edge of the tint, and inside its corner when there is no room above', () => {
    const { outline, items } = made();
    outline.added([spot({ mark: 'open' })]);
    const tag = document.querySelector<HTMLElement>('avc-new avc-tag')!;
    expect(tag.style.left).toBe('0px');
    expect(tag.style.top).toBe('auto');
    expect(tag.style.bottom).toBe('calc(100% + 0px)');
    items[1]!.setAttribute('data-top', '10');
    outline.added([spot({ mark: 'open' })]);
    const inside = document.querySelector<HTMLElement>('avc-new avc-tag')!;
    expect(inside.style.left).toBe('0px');
    expect(inside.style.top).toBe('0px');
    expect(inside.style.bottom).toBe('auto');
  });

  it('tints each of two new items side by side, with the tag of the one that is to fill in', () => {
    const { outline, layers } = made();
    outline.added([
      spot({ mark: 'open' }),
      spot({ mark: 'open', own: FIRST, other: SECOND, tag: undefined }),
    ]);
    expect(layers().map(geometry)).toStrictEqual([
      ['200px', '50px'],
      ['100px', '50px'],
    ]);
    expect(layers().map((layer) => layer.textContent)).toStrictEqual([
      'New · 2 to fill in',
      '',
    ]);
  });

  it('takes the corners of the item for the tint of its arrival, and hides it once the item is gone', () => {
    const { outline, items } = made();
    items[1]!.style.borderRadius = '10px';
    outline.added([spot({ mark: 'open', go: 1 })]);
    expect(tints()[0]!.style.borderRadius).toBe('10px');
    items[1]!.remove();
    frames.at(-1)!(0);
    expect(tints()[0]!.style.display).toBe('none');
  });

  it.each([
    ['over the item below', false, '190.5px'],
    ['under the item above', true, '254.5px'],
  ])('draws the line of a left-out item %s', (_, under, top) => {
    const { outline, layers } = made();
    outline.added([spot({ mark: 'line', under })]);
    expect(geometry(layers()[0]!)).toStrictEqual([top, '5px']);
    expect(layers()[0]!.style.borderRadius).toBe('3px');
    expect(layers()[0]!.textContent).toBe('New · 2 to fill in');
  });

  it('shows the words of a left-out item on the corner when it has no place', () => {
    const { outline, layers } = made();
    outline.added([spot({ mark: 'line', own: [], other: [] })]);
    expect(layers()).toStrictEqual([]);
    const tag = document.querySelector<HTMLElement>('html>avc-tag');
    expect(tag?.textContent).toBe('New · 2 to fill in');
    expect(tag?.style.position).toBe('fixed');
    expect(tag?.style.display).toBe('block');
  });

  it('draws nothing for an item with no place, or with no tag', () => {
    const { outline, layers } = made();
    outline.added([spot({ own: [], other: [] }), spot({ tag: undefined })]);
    expect(layers().map((layer) => layer.textContent)).toStrictEqual(['']);
    expect(document.querySelector('avc-tag')).toBeNull();
  });

  describe('with no box that is the new item alone', () => {
    /** The page's one list, and a new item whose element has no box of its own: the nearest box is the list's. */
    const NO_BOX = '<ul><li>One</li><li style="display:contents">Two</li></ul>';
    it('draws and goes to nothing when it has no box and the box around it holds the item beside it', () => {
      const { outline, layers, reveal } = made();
      document.body.innerHTML = NO_BOX;
      outline.added([spot({ mark: 'open', go: 1 })]);
      expect(layers()).toStrictEqual([]);
      expect(document.querySelector('avc-moved')).toBeNull();
      expect(reveal).not.toHaveBeenCalled();
    });

    it('shows the words of a left-out item on the corner, and no line under the whole list', () => {
      const { outline, layers } = made();
      document.body.innerHTML = NO_BOX;
      outline.added([
        spot({ mark: 'line', under: true, own: FIRST, other: SECOND }),
      ]);
      outline.added([spot({ mark: 'line' })]);
      expect(layers()).toStrictEqual([]);
      expect(document.querySelector('html>avc-tag')?.textContent).toBe(
        'New · 2 to fill in',
      );
    });

    it.each([
      ['the only item of its list', NO_BOX, { other: [] }],
      ['shown by one element with the item beside it', TWO, { other: SECOND }],
      ['beside an item that is gone', NO_BOX, { other: [[0, 7]] }],
    ])('is marked when it is %s', (_, body, places) => {
      const { outline, layers } = made();
      document.body.innerHTML = body;
      outline.added([spot({ mark: 'open', ...places })]);
      expect(layers()).toHaveLength(1);
    });
  });

  describe('of several elements each', () => {
    const term = (top: number, name: string): string =>
      `<dt data-top="${top}">${name}</dt><dd data-top="${top + 50}">About ${name}</dd>`;
    const TERMS = `<dl>${term(100, 'Ebb')}${term(200, 'Neap')}</dl>`;
    const EBB = [
      [0, 0],
      [0, 1],
    ];
    const NEAP = [
      [0, 2],
      [0, 3],
    ];

    it('marks, tints and goes to the first element of the new one', () => {
      const { outline, layers, reveal } = made();
      document.body.innerHTML = TERMS;
      outline.added([spot({ mark: 'open', go: 1, own: NEAP, other: EBB })]);
      expect(layers().map((layer) => layer.textContent)).toStrictEqual([
        'New · 2 to fill in',
      ]);
      expect(geometry(layers()[0]!)).toStrictEqual(['200px', '50px']);
      expect(reveal.mock.calls).toStrictEqual([
        [document.querySelectorAll('dt')[1], window],
      ]);
      expect(geometry(document.querySelector('avc-moved')!)).toStrictEqual([
        '200px',
        '50px',
      ]);
    });

    it.each([
      ['under the last element of the one above', true, EBB, NEAP, '204.5px'],
      ['over the first element of the one below', false, NEAP, EBB, '190.5px'],
    ])('draws the line of a left-out one %s', (_, under, own, other, top) => {
      const { outline, layers } = made();
      document.body.innerHTML = TERMS;
      outline.added([spot({ mark: 'line', under, own, other })]);
      expect(geometry(layers()[0]!)).toStrictEqual([top, '5px']);
    });

    it('marks none when the items also show in a menu, and no part of the page is one item alone', () => {
      const { outline, layers, reveal } = made();
      document.body.innerHTML = `<div><nav><a>Ebb</a><a>Neap</a></nav>${TERMS}</div>`;
      outline.added([
        spot({
          mark: 'open',
          go: 1,
          own: [
            [0, 0, 1],
            [0, 1, 3],
          ],
          other: [
            [0, 0, 0],
            [0, 1, 1],
          ],
        }),
      ]);
      expect(layers()).toStrictEqual([]);
      expect(reveal).not.toHaveBeenCalled();
    });
  });

  it('replaces the marks of the draft before, and takes them off at the end of the page', () => {
    const { outline, layers } = made();
    outline.added([spot(), spot({ own: FIRST, other: SECOND })]);
    expect(layers()).toHaveLength(2);
    outline.added([spot()]);
    expect(layers()).toHaveLength(1);
    outline.end();
    expect(layers()).toStrictEqual([]);
  });

  it('follows its item while the page moves', () => {
    const { outline, layers, items } = made();
    outline.added([spot()]);
    items[1]!.setAttribute('data-top', '300');
    frames.at(-1)!(0);
    expect(layers()[0]!.style.top).toBe('293px');
    outline.added([]);
    const count = frames.length;
    frames.at(-1)!(0);
    expect(frames).toHaveLength(count);
  });

  it('brings an added item into view once for each add', () => {
    const { outline, reveal, items } = made();
    outline.added([spot({ go: 2 })]);
    outline.added([spot({ go: 2 })]);
    outline.added([spot({ go: 1 })]);
    expect(reveal.mock.calls).toStrictEqual([[items[1], window]]);
    outline.added([spot({ go: 3, own: FIRST, other: SECOND })]);
    expect(reveal.mock.calls.at(-1)).toStrictEqual([items[0], window]);
  });

  it('keeps an add to go to until its item has a place', () => {
    const { outline, reveal } = made();
    outline.added([spot({ go: 1, own: [], other: [] })]);
    expect(reveal).not.toHaveBeenCalled();
    outline.added([spot({ go: 1 })]);
    expect(reveal).toHaveBeenCalledOnce();
  });

  it.each([
    ['below the view', 700, false, 400],
    ['above the view', -80, false, -380],
    ['below the view, under the item above', 620, true, 370],
  ])('scrolls to the edge of the line when it is %s', (_, top, under, by) => {
    const { outline, reveal, scrolled, items } = made();
    items[1]!.setAttribute('data-top', String(top));
    outline.added([spot({ mark: 'line', under, go: 1 })]);
    expect(scrolled.mock.calls).toStrictEqual([[0, by]]);
    expect(reveal).not.toHaveBeenCalled();
  });

  it('scrolls nowhere for a line that is in view', () => {
    const { outline, scrolled } = made();
    outline.added([spot({ mark: 'line', go: 1 })]);
    expect(scrolled).not.toHaveBeenCalled();
  });

  const tints = (): HTMLElement[] => [
    ...document.querySelectorAll<HTMLElement>('avc-moved'),
  ];
  /** Takes away the tint that shows, so that a new one can be told from it. */
  const drop = (): void => {
    for (const tint of tints()) tint.remove();
  };

  it('tints an item as the page goes to it, once, with no arrow', () => {
    const { outline } = made();
    outline.added([spot({ mark: 'open', go: 1 })]);
    expect(tints()).toHaveLength(1);
    expect(tints()[0]!.childElementCount).toBe(0);
    expect(geometry(tints()[0]!)).toStrictEqual(['200px', '50px']);
    drop();
    // Typing, new positions and a return from Browse draw the marks again.
    outline.added([spot({ mark: 'open', go: 1 })]);
    outline.added([]);
    outline.added([spot({ mark: 'open', go: 1 })]);
    outline.hear({ type: 'preview:edit-clicks', on: false });
    outline.hear({ type: 'preview:edit-clicks', on: true });
    outline.added([spot()]);
    expect(tints()).toHaveLength(0);
  });

  it('tints an item as it takes the place of its line, once, and not the line', () => {
    const { outline } = made();
    const line = spot({ mark: 'line', go: 1 });
    outline.added([line]);
    expect(tints()).toHaveLength(0);
    outline.added([]);
    outline.added([spot({ mark: 'open' })]);
    expect(tints()).toHaveLength(1);
    drop();
    outline.added([spot()]);
    expect(tints()).toHaveLength(0);
  });

  it('tints nothing in Browse, then or on return, nor after the page went', () => {
    const { outline } = made(false);
    outline.added([spot({ mark: 'line' })]);
    outline.added([spot({ mark: 'open', go: 1 })]);
    outline.hear({ type: 'preview:edit-clicks', on: true });
    outline.added([spot({ mark: 'open', go: 1 })]);
    expect(tints()).toHaveLength(0);
    outline.added([spot({ mark: 'line' })]);
    outline.end();
    outline.added([spot({ mark: 'open' })]);
    expect(tints()).toHaveLength(0);
  });

  describe('under the tag of the field being edited or of the pointer', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    const boxTag = (): HTMLElement | null =>
      document.querySelector<HTMLElement>('avc-outline avc-tag');
    const hoverTag = (): HTMLElement | null =>
      document.querySelector<HTMLElement>('avc-hover avc-tag');
    const itemTag = (index: number): HTMLElement =>
      document.querySelectorAll<HTMLElement>('avc-new avc-tag')[index]!;
    /** The tags have no layout here: each is given the place a layout would put it in, 20 px high from `top`. */
    const locate = (tag: HTMLElement | null, top: number): void => {
      tag!.getBoundingClientRect = () =>
        ({ left: 20, top, right: 140, bottom: top + 20 }) as DOMRect;
    };

    it('hides the tag of a new item that the tag of the field being edited covers, and keeps its tint', () => {
      const { outline, items, layers } = made();
      outline.added([spot({ mark: 'open' })]);
      outline.show(items[1], 'field', 'Ancla: nueva');
      locate(boxTag(), 174);
      locate(itemTag(0), 174);
      frames.at(-1)!(0);
      expect(itemTag(0).style.display).toBe('none');
      expect(layers()[0]!.style.display).toBe('block');
      expect(layers()[0]!.style.backgroundColor).toBe('rgb(242 140 40 / .18)');
    });

    it('hides the tag of a new item that a field of the item above covers', () => {
      const { outline, items } = made();
      outline.added([spot({ mark: 'open' })]);
      outline.show(items[0], 'field', 'Ancla: nueva');
      locate(boxTag(), 170);
      locate(itemTag(0), 174);
      frames.at(-1)!(0);
      expect(itemTag(0).style.display).toBe('none');
    });

    it('draws both tags when the field being edited is lower in the item', () => {
      const { outline, items } = made();
      outline.added([spot({ mark: 'open' })]);
      outline.show(items[1], 'field', 'Ancla: nueva');
      locate(boxTag(), 240);
      locate(itemTag(0), 174);
      frames.at(-1)!(0);
      expect(boxTag()!.style.display).toBe('block');
      expect(itemTag(0).style.display).toBe('block');
    });

    it('hides the tag of a new item that the teal tag under the pointer covers', () => {
      vi.useFakeTimers();
      const { outline, items } = made();
      outline.added([spot({ mark: 'open' })]);
      const ask = vi.fn(() => ({
        at: items[0]!,
        document: 'pages/one',
        path: ['cards', 1],
      }));
      outline.point(
        { target: items[0], clientX: 25, clientY: 120 } as never,
        ask,
      );
      vi.advanceTimersByTime(100);
      outline.hear({
        type: 'preview:hover-name',
        document: 'pages/one',
        path: ['cards', 1],
        name: 'Título',
      });
      locate(hoverTag(), 174);
      locate(itemTag(0), 174);
      frames.at(-1)!(0);
      expect(hoverTag()!.style.display).toBe('block');
      expect(itemTag(0).style.display).toBe('none');
    });

    it('shows the tag again once the field is no longer edited', () => {
      const { outline, items } = made();
      outline.added([spot({ mark: 'open' })]);
      outline.show(items[1], 'field', 'Ancla: nueva');
      locate(boxTag(), 174);
      locate(itemTag(0), 174);
      frames.at(-1)!(0);
      expect(itemTag(0).style.display).toBe('none');
      outline.show(undefined, 'field');
      frames.at(-1)!(0);
      expect(itemTag(0).style.display).toBe('block');
    });

    it('hides only the tag that is covered, of two new items', () => {
      const { outline, items } = made();
      outline.added([
        spot({ mark: 'open' }),
        spot({
          mark: 'open',
          own: FIRST,
          other: SECOND,
          tag: 'New · 1 to fill in',
        }),
      ]);
      outline.show(items[1], 'field', 'Ancla: nueva');
      locate(boxTag(), 174);
      locate(itemTag(0), 174);
      locate(itemTag(1), 74);
      frames.at(-1)!(0);
      expect(itemTag(0).style.display).toBe('none');
      expect(itemTag(1).style.display).toBe('block');
    });
  });
});

describe('createOutline: the box of a body', () => {
  const frames: FrameRequestCallback[] = [];
  let time = 0;

  afterEach(() => {
    frames.length = 0;
    time = 0;
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
    for (const layer of document.querySelectorAll('avc-outline,avc-hover'))
      layer.remove();
  });

  /** An outline over a body whose blocks say their own rectangle, with the flashes recorded on the element each ran on. */
  function made(reduced = false) {
    withLayout();
    vi.useFakeTimers();
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((frame) =>
      frames.push(frame),
    );
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    vi.spyOn(window, 'matchMedia').mockReturnValue({
      matches: reduced,
    } as MediaQueryList);
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(800);
    vi.spyOn(window.performance, 'now').mockImplementation(() => time);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
      function (this: Element) {
        const [left, top, right, bottom] = (
          this.getAttribute('data-box') ?? '0 0 0 0'
        )
          .split(' ')
          .map(Number) as [number, number, number, number];
        return { left, top, right, bottom } as DOMRect;
      },
    );
    const flashed: Element[] = [];
    Element.prototype.animate = vi.fn(function (this: Element) {
      flashed.push(this);
    }) as never;
    document.body.innerHTML =
      '<p data-box="40 100 300 120">One</p><h5 data-box="20 140 200 160">Two</h5><p data-box="40 180 500 220">Three</p>';
    const blocks = () => [...document.body.children] as Element[];
    const outline = createOutline(
      window as Window & typeof globalThis,
      boxOf,
      () => undefined,
      elementAt,
    );
    const show = (why?: 'field' | 'positions', parts = blocks()): void => {
      outline.show(parts[0], why, undefined, false, parts);
    };
    const drawn = () => document.querySelector<HTMLElement>('avc-outline')!;
    const geometry = (element: HTMLElement = drawn()): string[] => {
      const { display, left, top, width, height } = element.style;
      return [display, left, top, width, height];
    };
    const fills = () => [...drawn().querySelectorAll<HTMLElement>('avc-flash')];
    /** The text of each block that a fill lies over, by where the fill is. */
    const filled = () =>
      fills().map((fill) => {
        const top = Number.parseFloat(fill.style.top) + 93;
        return blocks().find(
          (one) => one.getBoundingClientRect().top - 3 === top,
        )?.textContent;
      });
    const later = () => {
      time += 1500;
    };
    return {
      outline,
      show,
      blocks,
      drawn,
      geometry,
      fills,
      filled,
      flashed,
      later,
    };
  }

  it('goes from the first block to the last, round their own boxes', () => {
    const { show, geometry } = made();
    show('field');
    expect(geometry()).toEqual(['block', '13px', '93px', '494px', '134px']);
  });

  it('leaves a block with no size out of the box', () => {
    const { show, geometry, blocks } = made();
    blocks()[2]!.setAttribute('data-box', '0 0 0 0');
    show('field');
    expect(geometry()).toEqual(['block', '13px', '93px', '294px', '74px']);
  });

  it('cuts the box to the panel that scrolls the blocks', () => {
    const { show, geometry } = made();
    const panel = document.createElement('div');
    panel.style.overflowX = 'auto';
    panel.style.overflowY = 'auto';
    panel.setAttribute('data-box', '0 110 400 190');
    panel.append(...document.body.children);
    document.body.append(panel);
    show('field', [...panel.children]);
    expect(geometry()).toEqual(['block', '13px', '103px', '394px', '94px']);
  });

  it.each(['hidden', 'auto'])(
    'is not cut to a first block whose own overflow is %s, nor are the fills',
    (overflow) => {
      const { outline, blocks, geometry, fills } = made();
      const list = document.createElement('ul');
      list.style.overflowX = overflow;
      list.style.overflowY = overflow;
      list.setAttribute('data-box', '40 100 300 120');
      list.innerHTML = '<li data-box="60 100 280 120">One</li>';
      blocks()[0]!.replaceWith(list);
      const parts = blocks();
      const draw = (why?: 'field') =>
        outline.show(list.firstElementChild!, why, undefined, false, parts);
      draw('field');
      expect(geometry()).toEqual(['block', '13px', '93px', '494px', '134px']);
      parts[2]!.textContent = 'New';
      draw();
      expect(geometry(fills()[0]!)).toEqual([
        'block',
        '24px',
        '84px',
        '466px',
        '46px',
      ]);
    },
  );

  it('flashes the block that changed, and no other', () => {
    const { show, blocks, filled, flashed, drawn } = made();
    show('field');
    blocks()[1]!.textContent = 'Two more';
    show();
    expect(filled()).toEqual(['Two more']);
    expect(flashed).toEqual([...drawn().querySelectorAll('avc-flash')]);
  });

  it('puts the fill on its block, inside the border of the box', () => {
    const { show, blocks, fills, geometry } = made();
    show('field');
    blocks()[2]!.textContent = 'New';
    show();
    expect(geometry(fills()[0]!)).toEqual([
      'block',
      '24px',
      '84px',
      '466px',
      '46px',
    ]);
  });

  it('flashes a block that was added, and none that it moved down', () => {
    const { show, blocks, filled } = made();
    show('field');
    blocks()[0]!.insertAdjacentHTML(
      'afterend',
      '<p data-box="40 125 300 135">Added</p>',
    );
    show();
    expect(filled()).toEqual(['Added']);
  });

  it.each([
    ['a block moves', (all: Element[]) => all[2]!.after(all[0]!)],
    ['a block is taken away', (all: Element[]) => all[1]!.remove()],
    ['nothing changes', () => {}],
  ])('flashes nothing when %s', (_name, change) => {
    const { show, blocks, flashed, fills } = made();
    show('field');
    change(blocks());
    show();
    expect([flashed.length, fills().length]).toEqual([0, 0]);
  });

  it('flashes a second block with the same text as the first', () => {
    const { show, blocks, filled } = made();
    show('field');
    blocks()[2]!.after(blocks()[2]!.cloneNode(true));
    show();
    expect(filled()).toHaveLength(1);
  });

  it.each([
    ['new positions', 'positions' as const, false],
    ['another field', 'field' as const, false],
    ['reduced motion', undefined, true],
  ])('flashes nothing for %s', (_name, why, reduced) => {
    const { show, blocks, flashed } = made(reduced);
    show('field');
    blocks()[0]!.textContent = 'Changed';
    show(why);
    expect(flashed).toEqual([]);
  });

  it('flashes once for changes that follow close on each other, and again after a pause', () => {
    const { show, blocks, filled, later, flashed } = made();
    show('field');
    blocks()[0]!.textContent = 'A';
    show();
    blocks()[2]!.textContent = 'B';
    show();
    expect(filled()).toEqual(['A']);
    later();
    blocks()[2]!.textContent = 'C';
    show();
    expect(filled()).toEqual(['C']);
    expect(flashed).toHaveLength(2);
  });

  it('takes its fills away when the flash is over, and at another field', () => {
    const { show, blocks, fills } = made();
    show('field');
    blocks()[0]!.textContent = 'A';
    show();
    vi.advanceTimersByTime(1399);
    expect(fills()).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(fills()).toEqual([]);
    blocks()[1]!.textContent = 'B';
    time += 2000;
    show();
    expect(fills()).toHaveLength(1);
    show('field');
    expect(fills()).toEqual([]);
  });

  it('hides the fill of a block that has left the page', () => {
    const { show, blocks, fills } = made();
    show('field');
    const last = blocks()[2]!;
    last.textContent = 'A';
    show();
    last.remove();
    frames.at(-1)?.(0);
    expect(fills()[0]!.style.display).toBe('none');
  });

  it('flashes the box itself for a body of one block', () => {
    const { show, blocks, flashed, drawn, fills } = made();
    const [first] = blocks() as [Element];
    show('field', [first]);
    first.textContent = 'A';
    show(undefined, [first]);
    expect(flashed).toEqual([drawn()]);
    expect(fills()).toEqual([]);
  });

  it.each([
    ['the block under the pointer', 'h5', 0, 'block'],
    ['none over the block that flashes', 'h5', 1, ''],
    ['the first block too', 'p', 0, 'block'],
  ])(
    'shows %s in a body of several blocks',
    (_name, selector, flashing, display) => {
      const { outline, show, blocks } = made();
      show('field');
      const target = document.querySelector(selector)!;
      if (flashing) {
        blocks()[1]!.textContent = 'Changed';
        show();
      } else time += 5000;
      outline.point(
        {
          target,
          clientX: 45,
          clientY: target.getBoundingClientRect().top + 1,
        } as never,
        () => ({ at: target, document: 'notes/tide', path: ['body'] }),
      );
      vi.advanceTimersByTime(100);
      outline.hear({
        type: 'preview:hover-name',
        document: 'notes/tide',
        path: ['body'],
        name: 'Body',
      });
      expect(
        document.querySelector<HTMLElement>('avc-hover')?.style.display ?? '',
      ).toBe(display);
    },
  );
});
