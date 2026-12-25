// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type Box, createOutline, outlineBox } from './outline.ts';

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
      box(14, 24, 126, 66),
    );
  });

  it('keeps the white edge inside the sides of the view, and not inside its top and bottom', () => {
    expect(outlineBox(box(0, 0, 800, 40), [], 800)).toStrictEqual(
      box(2, -6, 798, 46),
    );
  });

  it('surrounds what every clip leaves of the element', () => {
    expect(
      outlineBox(
        box(20, 30, 320, 90),
        [box(50, -Infinity, 200, Infinity), box(-Infinity, 40, Infinity, 70)],
        800,
      ),
    ).toStrictEqual(box(44, 34, 206, 76));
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
    const outline = createOutline(window as Window & typeof globalThis);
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
    ): void => {
      outline.show(next, why);
      const element = drawn();
      if (element) element.animate = flash;
    };
    return { title, rect, show, wait, drawn, geometry, flash };
  }

  it('draws one box outside the body, which takes no pointer events and leaves the body as it was', () => {
    const { title, show, drawn, geometry } = made();
    const before = document.body.outerHTML;
    show(title, 'field');
    expect(drawn()?.parentElement).toBe(document.documentElement);
    expect(drawn()?.style.pointerEvents).toBe('none');
    expect(drawn()?.style.position).toBe('fixed');
    expect(geometry()).toStrictEqual([
      'block',
      '14px',
      '24px',
      '112px',
      '42px',
    ]);
    expect(document.body.outerHTML).toBe(before);
    show(title);
    expect(document.querySelectorAll('avc-outline')).toHaveLength(1);
  });

  it('follows its element on each frame, until it is cleared', () => {
    const { title, rect, show, geometry } = made();
    show(title, 'field');
    rect.top = 130;
    rect.bottom = 160;
    frames.at(-1)?.(0);
    expect(geometry()).toStrictEqual([
      'block',
      '14px',
      '124px',
      '112px',
      '42px',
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
    expect(geometry()).toStrictEqual(['block', '14px', '24px', '72px', '32px']);
  });
});
