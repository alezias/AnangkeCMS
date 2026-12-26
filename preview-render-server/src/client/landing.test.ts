// @vitest-environment happy-dom

import { afterEach, describe, expect, it, type Mock, vi } from 'vitest';
import {
  horizontalShift,
  isInView,
  revealElement,
  verticalShift,
} from './landing.ts';

// A view 1000 tall: the band runs from 150 to 750, 600 tall.
const VIEW = { top: 0, height: 1000 };

describe('verticalShift', () => {
  it('moves nothing when the target is in the band', () => {
    expect(verticalShift({ top: 300, height: 100 }, VIEW)).toBe(0);
  });

  it('counts a target that touches both band edges as in the band', () => {
    expect(verticalShift({ top: 150, height: 600 }, VIEW)).toBe(0);
  });

  it('counts a short target that touches one band edge as in the band', () => {
    expect(verticalShift({ top: 150, height: 100 }, VIEW)).toBe(0);
    expect(verticalShift({ top: 650, height: 100 }, VIEW)).toBe(0);
  });

  it('centers a short target that is below the band', () => {
    // Its centre goes to the band's centre, 450: 800 - (150 + 250) = 400.
    expect(verticalShift({ top: 800, height: 100 }, VIEW)).toBe(400);
  });

  it('centers a short target that is above the band', () => {
    expect(verticalShift({ top: 100, height: 100 }, VIEW)).toBe(-300);
  });

  it('puts the top of a target taller than the band at the band top', () => {
    expect(verticalShift({ top: 800, height: 1000 }, VIEW)).toBe(650);
    expect(verticalShift({ top: 50, height: 1000 }, VIEW)).toBe(-100);
  });

  it('centers a target exactly as tall as the band, since it is not taller', () => {
    expect(verticalShift({ top: 100, height: 600 }, VIEW)).toBe(-50);
  });

  it('centers a target that sticks out of the band bottom by a little', () => {
    // Its bottom is at 760, past the band bottom of 750: 700 - (150 + 270) = 280.
    expect(verticalShift({ top: 700, height: 60 }, VIEW)).toBe(280);
  });

  it('measures the band from the top of the view', () => {
    // The band of this view runs from 350 to 950.
    const view = { top: 200, height: 1000 };
    expect(verticalShift({ top: 100, height: 100 }, view)).toBe(-500);
    expect(verticalShift({ top: 400, height: 100 }, view)).toBe(0);
  });

  describe('with the section heading', () => {
    it('puts the heading top at the band top when it is less than a band above a target that then fits', () => {
      // The heading is 100 above the target, so it moves to 150: 700 - 150 = 550.
      expect(verticalShift({ top: 800, height: 100 }, VIEW, 700)).toBe(550);
    });

    it('accepts a heading exactly as far above as the target fits in the band', () => {
      // The heading is 500 above a 100-tall target: the target then ends at 750, the band bottom.
      expect(verticalShift({ top: 800, height: 100 }, VIEW, 300)).toBe(150);
    });

    it('refuses a heading when the target would then pass the band bottom', () => {
      // The heading is 501 above: the target would end at 751. The target is centered instead.
      expect(verticalShift({ top: 800, height: 100 }, VIEW, 299)).toBe(400);
    });

    it('refuses a heading a whole band above the target', () => {
      expect(verticalShift({ top: 800, height: 100 }, VIEW, 200)).toBe(400);
    });

    it('refuses a heading that is not above the target', () => {
      expect(verticalShift({ top: 800, height: 100 }, VIEW, 800)).toBe(400);
      expect(verticalShift({ top: 800, height: 100 }, VIEW, 900)).toBe(400);
    });

    it('moves nothing for a target in the band, whatever its heading', () => {
      expect(verticalShift({ top: 300, height: 100 }, VIEW, 100)).toBe(0);
    });

    it('refuses the heading rule for a target taller than the band', () => {
      expect(verticalShift({ top: 800, height: 1000 }, VIEW, 700)).toBe(650);
    });

    it('moves a target above the band so its heading shows', () => {
      // The heading is 10 above the target: the heading top goes to 150, so the shift is 90 - 150 = -60.
      expect(verticalShift({ top: 100, height: 50 }, VIEW, 90)).toBe(-60);
    });
  });
});

describe('horizontalShift', () => {
  const VIEW_X = { left: 0, width: 500 };

  it('moves nothing when the span is inside the view', () => {
    expect(horizontalShift({ left: 100, width: 50 }, VIEW_X)).toBe(0);
    expect(horizontalShift({ left: 0, width: 50 }, VIEW_X)).toBe(0);
    expect(horizontalShift({ left: 450, width: 50 }, VIEW_X)).toBe(0);
  });

  it('brings a span that starts left of the view to the view left edge', () => {
    expect(horizontalShift({ left: -80, width: 50 }, VIEW_X)).toBe(-80);
  });

  it('brings a span that ends right of the view to the view right edge', () => {
    // It ends at 530, 30 past the right edge of 500.
    expect(horizontalShift({ left: 480, width: 50 }, VIEW_X)).toBe(30);
  });

  it('puts a span wider than the view at its left edge', () => {
    expect(horizontalShift({ left: -100, width: 800 }, VIEW_X)).toBe(-100);
    expect(horizontalShift({ left: 200, width: 800 }, VIEW_X)).toBe(200);
  });

  it('measures the view from its own left edge', () => {
    expect(
      horizontalShift({ left: 50, width: 20 }, { left: 100, width: 500 }),
    ).toBe(-50);
  });
});

/** The scroll requests of a container, and the test's stubs, which afterEach removes. */
const stubbed: Array<[object, string]> = [];

function stub(target: object, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    configurable: true,
    writable: true,
  });
  stubbed.push([target, key]);
}

interface Box {
  readonly top: number;
  readonly left?: number;
  readonly width?: number;
  readonly height: number;
}

/** Gives an element the layout box a test needs. */
function place(element: Element, box: Box): void {
  const rect = {
    top: box.top,
    left: box.left ?? 0,
    width: box.width ?? 100,
    height: box.height,
  } as DOMRect;
  stub(element, 'getBoundingClientRect', () => rect);
}

/** Makes an element a scroll container of the given size, and returns the mock of its scrollTo. */
function scrolls(
  element: Element,
  size: {
    readonly clientHeight: number;
    readonly scrollHeight: number;
    readonly clientWidth?: number;
    readonly scrollWidth?: number;
  },
): Mock {
  const scrollTo = vi.fn();
  stub(element, 'scrollTo', scrollTo);
  stub(element, 'scrollTop', 0);
  stub(element, 'scrollLeft', 0);
  stub(element, 'clientHeight', size.clientHeight);
  stub(element, 'scrollHeight', size.scrollHeight);
  stub(element, 'clientWidth', size.clientWidth ?? 500);
  stub(element, 'scrollWidth', size.scrollWidth ?? size.clientWidth ?? 500);
  return scrollTo;
}

/** A window of the given size; reduced says whether the visitor asks for reduced motion. */
function windowOf({
  reduced = false,
}: {
  reduced?: boolean;
} = {}): Pick<
  Window,
  'getComputedStyle' | 'innerHeight' | 'innerWidth' | 'matchMedia'
> {
  return {
    getComputedStyle: window.getComputedStyle.bind(window),
    innerHeight: 1000,
    innerWidth: 1000,
    matchMedia: (query) =>
      ({
        matches: reduced && query === '(prefers-reduced-motion: reduce)',
      }) as MediaQueryList,
  };
}

function el(id: string): HTMLElement {
  const found = document.getElementById(id);
  if (!found) throw new Error(`no element ${id}`);
  return found;
}

/** The page is a 1000 by 1000 view of a 3000 tall document, scrolled down by the given distance. */
function pageScrolls(scrolledBy = 0): Mock {
  const scrollTo = scrolls(document.documentElement, {
    clientHeight: 1000,
    scrollHeight: 3000,
    clientWidth: 1000,
    scrollWidth: 1000,
  });
  stub(document.documentElement, 'scrollTop', scrolledBy);
  return scrollTo;
}

afterEach(() => {
  for (const [target, key] of stubbed.splice(0)) {
    Reflect.deleteProperty(target, key);
  }
  document.documentElement.removeAttribute('style');
  document.body.removeAttribute('style');
  document.body.innerHTML = '';
});

describe('revealElement of a whole list item or group', () => {
  /** Reveals a box of the given top and height, under a heading of its parent section, and returns the page's scroll. */
  function revealed(top: number, height: number): Mock {
    document.body.innerHTML =
      '<section><h2 id="h">Before</h2><div id="t">Part</div></section>';
    const page = pageScrolls();
    place(el('h'), { top: top - 40, height: 30 });
    place(el('t'), { top, height });
    revealElement(el('t'), windowOf(), true);
    return page;
  }

  it.each([
    ['a short one', 160, 100],
    ['one that ends below the band', 700, 250],
    ['a tall one', 300, 2000],
  ])('moves nothing for %s whose top is in the band', (_name, top, height) => {
    expect(revealed(top, height)).not.toHaveBeenCalled();
  });

  it('puts the top of a box taller than the band at the top of the band', () => {
    expect(revealed(1200, 900)).toHaveBeenCalledExactlyOnceWith({
      top: 1050,
      left: 0,
      behavior: 'auto',
    });
  });

  it('centers a short box that is below the band, with no heading of its section', () => {
    expect(revealed(1200, 100)).toHaveBeenCalledExactlyOnceWith({
      top: 800,
      left: 0,
      behavior: 'auto',
    });
  });

  it('moves at once for a visitor who prefers reduced motion', () => {
    document.body.innerHTML = '<div id="t">Part</div>';
    const page = pageScrolls();
    place(el('t'), { top: 1200, height: 900 });
    revealElement(el('t'), windowOf({ reduced: true }), true);
    expect(page).toHaveBeenCalledWith({
      top: 1050,
      left: 0,
      behavior: 'instant',
    });
  });
});

describe('isInView', () => {
  /** Puts an element's edges where a test needs them. */
  function edges(
    element: Element,
    top: number,
    bottom: number,
    left = 0,
    right = 100,
  ): void {
    stub(element, 'getBoundingClientRect', () => ({
      top,
      bottom,
      left,
      right,
      width: right - left,
      height: bottom - top,
    }));
  }

  it.each([
    ['inside', 100, 200, true],
    ['at the bottom edge of the view', 999, 1100, true],
    ['at the top edge of the view', -100, 1, true],
    ['taller than the view, around it', -500, 3000, true],
    ['just below the view', 1000, 1100, false],
    ['just above the view', -100, 0, false],
  ])('says for an element %s: %s to %s', (_name, top, bottom, seen) => {
    document.body.innerHTML = '<p id="t">Target</p>';
    pageScrolls();
    edges(el('t'), top, bottom);
    expect(isInView(el('t'), windowOf())).toBe(seen);
  });

  it('counts the sides of the view', () => {
    document.body.innerHTML = '<p id="t">Target</p>';
    pageScrolls();
    edges(el('t'), 100, 200, 1000, 1100);
    expect(isInView(el('t'), windowOf())).toBe(false);
  });

  it('counts a scroll box of the page around the element', () => {
    document.body.innerHTML =
      '<div id="box" style="overflow: auto"><p id="t">Target</p></div>';
    pageScrolls();
    scrolls(el('box'), { clientHeight: 200, scrollHeight: 900 });
    edges(el('box'), 100, 300, 0, 500);
    stub(el('box'), 'clientTop', 0);
    stub(el('box'), 'clientLeft', 0);
    edges(el('t'), 300, 400);
    expect(isInView(el('t'), windowOf())).toBe(false);
    edges(el('t'), 299, 400);
    expect(isInView(el('t'), windowOf())).toBe(true);
  });

  it('keeps a fixed element inside the window, which its scroll containers do not reach', () => {
    document.body.innerHTML = '<p id="t" style="position: fixed">Target</p>';
    edges(el('t'), 1200, 1300);
    expect(isInView(el('t'), windowOf())).toBe(false);
  });
});

describe('revealElement', () => {
  describe('the page', () => {
    it('centers a short target that is below the band', () => {
      document.body.innerHTML = '<main><p id="t">Target</p></main>';
      const page = pageScrolls();
      place(el('t'), { top: 1200, height: 100 });
      revealElement(el('t'), windowOf());
      expect(page).toHaveBeenCalledOnce();
      expect(page).toHaveBeenCalledWith({
        top: 800,
        left: 0,
        behavior: 'auto',
      });
    });

    it('does not scroll when the target is in the band', () => {
      document.body.innerHTML = '<main><p id="t">Target</p></main>';
      const page = pageScrolls();
      place(el('t'), { top: 300, height: 100 });
      revealElement(el('t'), windowOf());
      expect(page).not.toHaveBeenCalled();
    });

    it('does not scroll when the target is in the band, even with its heading out of it', () => {
      document.body.innerHTML =
        '<main><section><h2 id="h">Question</h2><p id="t">Answer</p></section></main>';
      const page = pageScrolls();
      place(el('h'), { top: 100, height: 40 });
      place(el('t'), { top: 300, height: 100 });
      revealElement(el('t'), windowOf());
      expect(page).not.toHaveBeenCalled();
    });

    it('puts the heading at the band top when it is less than a band above the target', () => {
      document.body.innerHTML =
        '<main><section><h2 id="h">Question</h2><p id="t">Answer</p></section></main>';
      const page = pageScrolls();
      place(el('h'), { top: 1000, height: 40 });
      place(el('t'), { top: 1100, height: 100 });
      revealElement(el('t'), windowOf());
      expect(page).toHaveBeenCalledWith({
        top: 850,
        left: 0,
        behavior: 'auto',
      });
    });

    it('centers the target when its heading is out of reach of the band', () => {
      document.body.innerHTML =
        '<main><section><h2 id="h">Question</h2><p id="t">Answer</p></section></main>';
      const page = pageScrolls();
      place(el('h'), { top: 400, height: 40 });
      place(el('t'), { top: 1100, height: 550 });
      revealElement(el('t'), windowOf());
      expect(page).toHaveBeenCalledWith({
        top: 925,
        left: 0,
        behavior: 'auto',
      });
    });

    it('stops at the largest offset the document allows', () => {
      document.body.innerHTML = '<main><p id="t">Target</p></main>';
      const page = pageScrolls();
      place(el('t'), { top: 2900, height: 100 });
      revealElement(el('t'), windowOf());
      expect(page).toHaveBeenCalledWith({
        top: 2000,
        left: 0,
        behavior: 'auto',
      });
    });

    it('gives an instant scroll to a visitor who prefers reduced motion', () => {
      document.body.innerHTML = '<main><p id="t">Target</p></main>';
      document.documentElement.style.scrollBehavior = 'smooth';
      const page = pageScrolls();
      place(el('t'), { top: 1200, height: 100 });
      revealElement(el('t'), windowOf({ reduced: true }));
      expect(page).toHaveBeenCalledWith({
        top: 800,
        left: 0,
        behavior: 'instant',
      });
    });

    it('leaves the scroll behavior to the page when reduced motion is not asked for', () => {
      document.body.innerHTML = '<main><p id="t">Target</p></main>';
      document.documentElement.style.scrollBehavior = 'smooth';
      const page = pageScrolls();
      place(el('t'), { top: 1200, height: 100 });
      revealElement(el('t'), windowOf());
      expect(page).toHaveBeenCalledWith({
        top: 800,
        left: 0,
        behavior: 'auto',
      });
    });
  });

  describe('the section heading', () => {
    it('is not a heading after the target', () => {
      document.body.innerHTML =
        '<section><h2 id="h">Before</h2><p id="t">Target</p><h3 id="after">After</h3></section>';
      const page = pageScrolls();
      place(el('h'), { top: 1100, height: 40 });
      place(el('t'), { top: 1200, height: 100 });
      place(el('after'), { top: 1150, height: 40 });
      revealElement(el('t'), windowOf());
      expect(page).toHaveBeenCalledWith({
        top: 950,
        left: 0,
        behavior: 'auto',
      });
    });

    it('is not the heading that holds the target', () => {
      document.body.innerHTML =
        '<section><h1 id="h">Title</h1><h2 id="own"><span id="t">Target</span></h2></section>';
      const page = pageScrolls();
      place(el('h'), { top: 1100, height: 40 });
      place(el('own'), { top: 1190, height: 120 });
      place(el('t'), { top: 1200, height: 100 });
      revealElement(el('t'), windowOf());
      expect(page).toHaveBeenCalledWith({
        top: 950,
        left: 0,
        behavior: 'auto',
      });
    });

    it('moves with a container that holds it', () => {
      document.body.innerHTML =
        '<section id="box" style="overflow-y: auto"><h2 id="h">Title</h2><p id="t">Target</p></section>';
      const page = pageScrolls(500);
      const box = scrolls(el('box'), { clientHeight: 400, scrollHeight: 3000 });
      stub(el('box'), 'scrollTop', 100);
      place(el('box'), { top: 1000, height: 400 });
      place(el('h'), { top: 1500, height: 40 });
      place(el('t'), { top: 1600, height: 50 });
      revealElement(el('t'), windowOf());
      // The heading goes to the band's top in the box, 1060, so 440 up; then from 1060 to 150 in the page.
      expect(box).toHaveBeenCalledWith({ top: 540, left: 0, behavior: 'auto' });
      expect(page).toHaveBeenCalledWith({
        top: 1410,
        left: 0,
        behavior: 'auto',
      });
    });

    it('stays where it is when a container that does not hold it scrolls', () => {
      document.body.innerHTML =
        '<section><h2 id="h">Title</h2><div id="box" style="overflow-y: auto"><p id="t">Target</p></div></section>';
      const page = pageScrolls(500);
      const box = scrolls(el('box'), { clientHeight: 400, scrollHeight: 3000 });
      stub(el('box'), 'scrollTop', 100);
      place(el('h'), { top: 940, height: 40 });
      place(el('box'), { top: 1000, height: 400 });
      place(el('t'), { top: 1600, height: 50 });
      revealElement(el('t'), windowOf());
      // The target is centered in the box, at 1155; the heading is still at 940 and goes to 150 in the page.
      expect(box).toHaveBeenCalledWith({ top: 545, left: 0, behavior: 'auto' });
      expect(page).toHaveBeenCalledWith({
        top: 1290,
        left: 0,
        behavior: 'auto',
      });
    });
  });

  describe('a body with its own overflow', () => {
    it('scrolls the page, not the body, because the overflow of the body belongs to the window', () => {
      document.body.innerHTML = '<main><p id="t">Target</p></main>';
      document.documentElement.style.overflowX = 'visible';
      document.documentElement.style.overflowY = 'visible';
      document.body.style.overflowX = 'hidden';
      const page = pageScrolls();
      const body = scrolls(document.body, {
        clientHeight: 1000,
        scrollHeight: 3000,
      });
      place(document.body, { top: 0, height: 1000 });
      place(el('t'), { top: 1200, height: 100 });
      revealElement(el('t'), windowOf());
      expect(body).not.toHaveBeenCalled();
      expect(page).toHaveBeenCalledWith({
        top: 800,
        left: 0,
        behavior: 'auto',
      });
    });

    it('scrolls the body when the root element has an overflow of its own', () => {
      document.body.innerHTML = '<main><p id="t">Target</p></main>';
      document.documentElement.style.overflowY = 'hidden';
      document.body.style.overflowY = 'auto';
      const page = pageScrolls();
      const body = scrolls(document.body, {
        clientHeight: 1000,
        scrollHeight: 3000,
      });
      place(document.body, { top: 0, height: 1000 });
      place(el('t'), { top: 1200, height: 100 });
      revealElement(el('t'), windowOf());
      expect(body).toHaveBeenCalledWith({
        top: 800,
        left: 0,
        behavior: 'auto',
      });
      expect(page).not.toHaveBeenCalled();
    });
  });

  describe('a fixed or sticky box', () => {
    /** Sets what the fixed box of the test is held by: null for the window, else an ancestor. */
    function heldBy(parent: Element | null): void {
      const fixed = document.querySelector('.fixed');
      if (!fixed) throw new Error('no fixed box');
      stub(fixed, 'offsetParent', parent);
    }

    it('scrolls the page for a fixed box that an ancestor holds, a transformed one for example', () => {
      document.body.innerHTML =
        '<main><header class="fixed" style="position: fixed"><a id="t">Menu</a></header></main>';
      heldBy(document.querySelector('main'));
      const page = pageScrolls(500);
      place(el('t'), { top: 1200, height: 100 });
      revealElement(el('t'), windowOf());
      expect(page).toHaveBeenCalledWith({
        top: 1300,
        left: 0,
        behavior: 'auto',
      });
    });

    it.each([
      [
        'the target itself',
        '<a id="t" class="fixed" style="position: fixed">Menu</a>',
      ],
      [
        'a box around the target',
        '<header class="fixed" style="position: fixed"><a id="t">Menu</a></header>',
      ],
    ])('never scrolls the page for %s that is fixed', (_name, html) => {
      document.body.innerHTML = html;
      heldBy(null);
      const page = pageScrolls(500);
      place(el('t'), { top: 20, height: 30 });
      revealElement(el('t'), windowOf());
      expect(page).not.toHaveBeenCalled();
    });

    it('still scrolls a container inside a fixed box', () => {
      document.body.innerHTML =
        '<div class="fixed" style="position: fixed"><div id="box" style="overflow-y: auto"><p id="t">Target</p></div></div>';
      heldBy(null);
      const page = pageScrolls(500);
      const box = scrolls(el('box'), { clientHeight: 400, scrollHeight: 2000 });
      place(el('box'), { top: 100, height: 400 });
      place(el('t'), { top: 700, height: 40 });
      revealElement(el('t'), windowOf());
      expect(box).toHaveBeenCalledWith({ top: 440, left: 0, behavior: 'auto' });
      expect(page).not.toHaveBeenCalled();
    });

    it('does not scroll the page for a target in view in a sticky box', () => {
      document.body.innerHTML =
        '<header style="position: sticky"><a id="t">Menu</a></header>';
      const page = pageScrolls(500);
      place(el('t'), { top: 0, height: 30 });
      revealElement(el('t'), windowOf());
      expect(page).not.toHaveBeenCalled();
    });

    it('scrolls the page for a target in a sticky box that is out of view', () => {
      document.body.innerHTML =
        '<aside style="position: sticky"><a id="t">Menu</a></aside>';
      const page = pageScrolls(500);
      place(el('t'), { top: 1200, height: 100 });
      revealElement(el('t'), windowOf());
      expect(page).toHaveBeenCalledWith({
        top: 1300,
        left: 0,
        behavior: 'auto',
      });
    });
  });

  describe('what scrolls', () => {
    it('is not the target itself', () => {
      document.body.innerHTML =
        '<main><pre id="t" style="overflow: auto">Target</pre></main>';
      const page = pageScrolls();
      const target = scrolls(el('t'), { clientHeight: 100, scrollHeight: 900 });
      stub(el('t'), 'scrollTop', 200);
      place(el('t'), { top: 1200, height: 100 });
      revealElement(el('t'), windowOf());
      expect(target).not.toHaveBeenCalled();
      expect(page).toHaveBeenCalledWith({
        top: 800,
        left: 0,
        behavior: 'auto',
      });
    });

    it('is not a box that clips its overflow', () => {
      document.body.innerHTML =
        '<div id="box" style="overflow-x: clip; overflow-y: clip"><p id="t">Target</p></div>';
      pageScrolls();
      const box = scrolls(el('box'), { clientHeight: 400, scrollHeight: 2000 });
      place(el('box'), { top: 0, height: 400 });
      place(el('t'), { top: 1200, height: 100 });
      revealElement(el('t'), windowOf());
      expect(box).not.toHaveBeenCalled();
    });

    it('is each container sideways too, the outer one from where the inner one left the target', () => {
      document.body.innerHTML =
        '<div id="outer" style="overflow-x: auto"><div id="inner" style="overflow-x: auto"><p id="t">Target</p></div></div>';
      pageScrolls();
      const wide = {
        clientHeight: 400,
        scrollHeight: 400,
        clientWidth: 500,
        scrollWidth: 3000,
      };
      const outer = scrolls(el('outer'), wide);
      const inner = scrolls(el('inner'), wide);
      stub(el('outer'), 'scrollLeft', 40);
      stub(el('inner'), 'scrollLeft', 100);
      place(el('outer'), { top: 200, height: 400, left: 0, width: 500 });
      place(el('inner'), { top: 200, height: 400, left: 300, width: 500 });
      place(el('t'), { top: 300, height: 100, left: 1000, width: 50 });
      revealElement(el('t'), windowOf());
      // The end of the target goes from 1050 to 800 in the inner container, then from 800 to 500 in the outer one.
      expect(inner).toHaveBeenCalledWith({
        top: 0,
        left: 350,
        behavior: 'auto',
      });
      expect(outer).toHaveBeenCalledWith({
        top: 0,
        left: 340,
        behavior: 'auto',
      });
    });
  });

  describe('a container with borders', () => {
    it('measures the view inside the borders', () => {
      document.body.innerHTML =
        '<div id="box" style="overflow: auto"><p id="t">Target</p></div>';
      pageScrolls();
      const box = scrolls(el('box'), {
        clientHeight: 400,
        scrollHeight: 2000,
        clientWidth: 500,
        scrollWidth: 2000,
      });
      stub(el('box'), 'clientTop', 20);
      stub(el('box'), 'clientLeft', 30);
      place(el('box'), { top: 200, height: 440, left: 100, width: 560 });
      place(el('t'), { top: 1000, height: 100, left: 700, width: 50 });
      revealElement(el('t'), windowOf());
      // Down: 1050 to the band's centre, 220 + 180. Right: the end, 750, to the inner edge, 630.
      expect(box).toHaveBeenCalledWith({
        top: 650,
        left: 120,
        behavior: 'auto',
      });
    });
  });

  describe('a box that hides its overflow', () => {
    it('stays still for a target in view in it, and the page lands the target', () => {
      document.body.innerHTML =
        '<section id="box" style="overflow-y: hidden"><a id="t">Buy</a></section>';
      const page = pageScrolls();
      const box = scrolls(el('box'), { clientHeight: 600, scrollHeight: 800 });
      place(el('box'), { top: 400, height: 600 });
      place(el('t'), { top: 900, height: 100 });
      revealElement(el('t'), windowOf());
      expect(box).not.toHaveBeenCalled();
      expect(page).toHaveBeenCalledWith({
        top: 500,
        left: 0,
        behavior: 'auto',
      });
    });

    it.each([
      ['above', -20],
      ['below', 520],
    ])('scrolls for a target that is cut off %s', (_name, top) => {
      document.body.innerHTML =
        '<section id="box" style="overflow-y: hidden"><a id="t">Buy</a></section>';
      pageScrolls();
      const box = scrolls(el('box'), { clientHeight: 600, scrollHeight: 2000 });
      stub(el('box'), 'scrollTop', 500);
      place(el('box'), { top: 0, height: 600 });
      place(el('t'), { top, height: 100 });
      revealElement(el('t'), windowOf());
      // Its centre goes to the band's centre, 270.
      expect(box).toHaveBeenCalledWith({
        top: 500 + top + 50 - 270,
        left: 0,
        behavior: 'auto',
      });
    });

    it('scrolls for a target out of view in it', () => {
      document.body.innerHTML =
        '<section id="box" style="overflow-y: hidden"><a id="t">Buy</a></section>';
      pageScrolls();
      const box = scrolls(el('box'), { clientHeight: 600, scrollHeight: 2000 });
      place(el('box'), { top: 0, height: 600 });
      place(el('t'), { top: 1000, height: 100 });
      revealElement(el('t'), windowOf());
      // Its centre goes to the band's centre, 270: 1050 - 270 = 780.
      expect(box).toHaveBeenCalledWith({ top: 780, left: 0, behavior: 'auto' });
    });
  });

  describe('a container with offsets below 0', () => {
    /** A 500 wide carousel, scrolled to -300, with the target at the given left edge. */
    function carousel(left: number): Mock {
      document.body.innerHTML =
        '<div id="box" style="overflow-x: auto; direction: rtl"><p id="t">Target</p></div>';
      pageScrolls();
      const box = scrolls(el('box'), {
        clientHeight: 400,
        scrollHeight: 400,
        clientWidth: 500,
        scrollWidth: 1500,
      });
      stub(el('box'), 'scrollLeft', -300);
      place(el('box'), { top: 200, height: 400, width: 500 });
      place(el('t'), { top: 300, height: 100, left });
      return box;
    }

    it('keeps its offset when the target is in view', () => {
      const box = carousel(100);
      revealElement(el('t'), windowOf());
      expect(box).not.toHaveBeenCalled();
    });

    it('scrolls a right-to-left container within its own range', () => {
      const near = carousel(-200);
      revealElement(el('t'), windowOf());
      expect(near).toHaveBeenCalledWith({
        top: 0,
        left: -500,
        behavior: 'auto',
      });
      const far = carousel(-900);
      revealElement(el('t'), windowOf());
      expect(far).toHaveBeenCalledWith({
        top: 0,
        left: -1000,
        behavior: 'auto',
      });
      const start = carousel(900);
      revealElement(el('t'), windowOf());
      expect(start).toHaveBeenCalledWith({
        top: 0,
        left: 0,
        behavior: 'auto',
      });
    });

    it('keeps an offset above the start when the target is in the band', () => {
      document.body.innerHTML =
        '<div id="box" style="overflow-y: auto"><p id="t">Target</p></div>';
      pageScrolls();
      const box = scrolls(el('box'), { clientHeight: 400, scrollHeight: 2000 });
      stub(el('box'), 'scrollTop', -300);
      place(el('box'), { top: 200, height: 400 });
      place(el('t'), { top: 300, height: 100 });
      revealElement(el('t'), windowOf());
      expect(box).not.toHaveBeenCalled();
    });
  });

  describe('a scroll container', () => {
    it('scrolls a container vertically and leaves the page alone when the target is then in the band', () => {
      document.body.innerHTML =
        '<div id="box" style="overflow-y: auto"><p id="t">Target</p></div>';
      const page = pageScrolls();
      const box = scrolls(el('box'), { clientHeight: 400, scrollHeight: 2000 });
      place(el('box'), { top: 100, height: 400 });
      place(el('t'), { top: 700, height: 40 });
      revealElement(el('t'), windowOf());
      // The container's band runs from 160 to 400: the target's centre goes to 280, so the top to 440.
      expect(box).toHaveBeenCalledWith({ top: 440, left: 0, behavior: 'auto' });
      expect(page).not.toHaveBeenCalled();
    });

    it('scrolls a container horizontally to show a target past its right edge', () => {
      document.body.innerHTML =
        '<div id="box" style="overflow-x: auto"><p id="t">Target</p></div>';
      const page = pageScrolls();
      const box = scrolls(el('box'), {
        clientHeight: 400,
        scrollHeight: 400,
        clientWidth: 300,
        scrollWidth: 1000,
      });
      place(el('box'), { top: 100, left: 200, width: 300, height: 400 });
      place(el('t'), { top: 250, left: 700, width: 50, height: 40 });
      revealElement(el('t'), windowOf());
      // The target ends at 750, 250 past the container's right edge of 500.
      expect(box).toHaveBeenCalledWith({ top: 0, left: 250, behavior: 'auto' });
      expect(page).not.toHaveBeenCalled();
    });

    it('lets an inner container move a target into the band of the container around it', () => {
      document.body.innerHTML =
        '<div id="outer" style="overflow-y: auto"><div id="inner" style="overflow-y: auto"><p id="t">Target</p></div></div>';
      const page = pageScrolls();
      const outer = scrolls(el('outer'), {
        clientHeight: 200,
        scrollHeight: 2000,
      });
      const inner = scrolls(el('inner'), {
        clientHeight: 100,
        scrollHeight: 500,
      });
      place(el('outer'), { top: 100, height: 200 });
      place(el('inner'), { top: 150, height: 100 });
      place(el('t'), { top: 300, height: 20 });
      revealElement(el('t'), windowOf());
      // The inner container's band runs from 165 to 225: the target is centered there, its top at 185, a shift of 115.
      // The target is then at 185, in the outer band of 130 to 250, so the outer container does not move.
      expect(inner).toHaveBeenCalledWith({
        top: 115,
        left: 0,
        behavior: 'auto',
      });
      expect(outer).not.toHaveBeenCalled();
      expect(page).not.toHaveBeenCalled();
    });

    it('brings the heading of a target to the band top of its container', () => {
      document.body.innerHTML =
        '<div id="box" style="overflow-y: auto"><section><h2 id="h">Question</h2><p id="t">Answer</p></section></div>';
      const page = pageScrolls();
      const box = scrolls(el('box'), { clientHeight: 400, scrollHeight: 2000 });
      place(el('box'), { top: 100, height: 400 });
      place(el('h'), { top: 250, height: 20 });
      place(el('t'), { top: 420, height: 40 });
      revealElement(el('t'), windowOf());
      // The heading is 170 above the target, which then ends at 210 below it: the heading top goes to 160, a shift of 90.
      expect(box).toHaveBeenCalledWith({ top: 90, left: 0, behavior: 'auto' });
      expect(page).not.toHaveBeenCalled();
    });
  });
});
