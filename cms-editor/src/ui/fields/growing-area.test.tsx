// @vitest-environment happy-dom
// The growing text area: how it is fitted to its text when it is drawn, when it shows and when its width changes, and how the
// form moves with the caret after a typed line. happy-dom has no layout, so the measures the code reads are set per element.
import { render } from 'preact';
import { act } from 'preact/test-utils';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from 'vitest';
import { en } from '../../strings/en.ts';
import type { FieldProps } from './field-props.ts';
import {
  caretBottomOf,
  fitGrowingAreasIn,
  GrowingArea,
  type GrowingAreaProps,
  scrollAmount,
  textOf,
  textValue,
} from './growing-area.tsx';

describe('scrollAmount', () => {
  it('does not move the form while the caret line is above the limit', () => {
    expect(scrollAmount(599, 600, 22)).toBe(0);
  });

  it('does not move the form when the caret line is exactly at the limit', () => {
    expect(scrollAmount(600, 600, 22)).toBe(0);
  });

  it('moves the form by the growth when the growth is more than the part below the limit', () => {
    expect(scrollAmount(610, 600, 22)).toBe(22);
  });

  it('moves the form by the part below the limit when the field did not grow', () => {
    expect(scrollAmount(640, 600, 0)).toBe(40);
  });

  it('moves the form by the part below the limit when the field shrank', () => {
    expect(scrollAmount(640, 600, -10)).toBe(40);
  });

  it('does not move the form for a caret less than a pixel below the limit', () => {
    expect(scrollAmount(600.33, 600, 0)).toBe(0);
  });

  it('moves the form for a caret a whole pixel below the limit', () => {
    expect(scrollAmount(601, 600, 0)).toBe(1);
  });
});

describe('textOf', () => {
  it('returns the text of a string value', () => {
    expect(textOf('Hello')).toBe('Hello');
  });

  it('returns the empty text for a value that is not a string', () => {
    expect(textOf(null)).toBe('');
    expect(textOf(7)).toBe('');
  });
});

describe('textValue', () => {
  it('returns null for an empty text of a nullable field', () => {
    expect(textValue('', true)).toBeNull();
  });

  it('returns the empty text for an empty text of a field that is not nullable', () => {
    expect(textValue('', false)).toBe('');
  });

  it('returns a text that is not empty as it is', () => {
    expect(textValue('Hi', true)).toBe('Hi');
  });
});

// The layout of the elements. happy-dom reports zero for every measure, so the measures the code reads are answered from
// this table: each element's own box, and the caret marker that caretBottomOf adds to its mirror.
interface Box {
  top?: number;
  offsetTop?: number;
  clientTop?: number;
  clientWidth?: number;
  clientHeight?: number;
  scrollHeight?: number;
  scrollTop?: number;
  /** The height of the element, or a function of it (an area's height follows the height it was fitted to). */
  offsetHeight?: number | ((el: HTMLElement) => number);
  /** The bottom edge in the viewport; the top plus the height when it is not set. */
  bottom?: number;
}

const boxes = new WeakMap<Element, Box>();
const caretMarker = { offsetTop: 0, offsetHeight: 20 };
const CARET_MARKER = '\u200b';
const replaced = new Map<string, PropertyDescriptor | undefined>();

function boxOf(el: Element): Box {
  let box = boxes.get(el);
  if (box === undefined) {
    box = {};
    boxes.set(el, box);
  }
  return box;
}

function measureOf(el: HTMLElement, key: keyof Box): number {
  if (el.tagName === 'SPAN') {
    return key === 'offsetTop'
      ? caretMarker.offsetTop
      : caretMarker.offsetHeight;
  }
  const value = boxes.get(el)?.[key];
  if (typeof value === 'function') return value(el);
  return value ?? 0;
}

function replaceOnHtml(key: string, descriptor: PropertyDescriptor): void {
  replaced.set(
    key,
    Object.getOwnPropertyDescriptor(HTMLElement.prototype, key),
  );
  Object.defineProperty(HTMLElement.prototype, key, {
    configurable: true,
    ...descriptor,
  });
}

beforeAll(() => {
  for (const key of [
    'clientTop',
    'clientWidth',
    'clientHeight',
    'scrollHeight',
    'offsetHeight',
    'offsetTop',
  ] as const) {
    replaceOnHtml(key, {
      get(this: HTMLElement) {
        return measureOf(this, key);
      },
    });
  }
  replaceOnHtml('scrollTop', {
    get(this: HTMLElement) {
      return measureOf(this, 'scrollTop');
    },
    set(this: HTMLElement, value: number) {
      boxOf(this).scrollTop = value;
    },
  });
  replaceOnHtml('getBoundingClientRect', {
    value(this: HTMLElement) {
      const box = boxOf(this);
      const top = box.top ?? 0;
      const bottom = box.bottom ?? top + this.offsetHeight;
      return { top, bottom, left: 0, right: 0, width: 0, height: 0 };
    },
  });
});

afterAll(() => {
  for (const [key, descriptor] of replaced) {
    if (descriptor === undefined)
      Reflect.deleteProperty(HTMLElement.prototype, key);
    else Object.defineProperty(HTMLElement.prototype, key, descriptor);
  }
});

const mounted: HTMLElement[] = [];

function propsOf(overrides: Partial<GrowingAreaProps> = {}): GrowingAreaProps {
  const base: FieldProps = {
    id: 'a',
    label: 'Text',
    value: 'Hello',
    required: false,
    nullable: false,
    disabled: false,
    note: undefined,
    error: undefined,
    options: [],
    dateTime: false,
    collection: undefined,
    thumbnail: undefined,
    previewOrigin: undefined,
    services: {} as FieldProps['services'],
    strings: en,
    onChange: vi.fn(),
  };
  return { ...base, singleLine: false, ...overrides };
}

function areaOf(root: HTMLElement): HTMLTextAreaElement {
  const area = root.querySelector<HTMLTextAreaElement>('textarea');
  if (area === null) throw new Error('no text area');
  return area;
}

/** Draws a growing area into a new root inside the host (the window's body unless a scroller is given). */
async function mount(
  props: GrowingAreaProps,
  host: HTMLElement = document.body,
): Promise<{ root: HTMLElement; area: HTMLTextAreaElement }> {
  const root = document.createElement('div');
  mounted.push(root);
  host.append(root);
  await draw(root, props);
  return { root, area: areaOf(root) };
}

async function draw(root: HTMLElement, props: GrowingAreaProps): Promise<void> {
  await act(() => {
    render(<GrowingArea {...props} />, root);
  });
}

/** The area's height follows the height it was last fitted to, as a real area's does. */
function followFit(box: Box): void {
  box.offsetHeight = (el) => parseFloat(el.style.height) || 40;
}

/** A scroller that moves its content: the form is drawn inside it, and its content is taller than its box. */
function scrollerWith(box: Box = {}): HTMLElement {
  const scroller = document.createElement('div');
  scroller.style.overflowY = 'auto';
  document.body.append(scroller);
  mounted.push(scroller);
  boxes.set(scroller, {
    top: 0,
    clientTop: 0,
    clientHeight: 400,
    scrollHeight: 1000,
    scrollTop: 0,
    ...box,
  });
  return scroller;
}

/** The area shortens the form while its height is reset, and the browser then clamps the form's scroll to 60. */
function clampOnReset(area: HTMLTextAreaElement, scroller: HTMLElement): void {
  boxOf(area).offsetHeight = (el) => {
    if (el.style.height === 'auto')
      scroller.scrollTop = Math.min(scroller.scrollTop, 60);
    return parseFloat(el.style.height) || 40;
  };
}

/** Types into the area as the user does: the value is set, the caret goes to its end, and the input event is fired. */
function typeInto(area: HTMLTextAreaElement, value: string): void {
  area.value = value;
  area.setSelectionRange(value.length, value.length);
  area.dispatchEvent(new Event('input', { bubbles: true }));
}

function pasteOf(text: string): Event {
  const paste = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(paste, 'clipboardData', {
    value: { getData: (format: string) => (format === 'text' ? text : '') },
  });
  return paste;
}

interface ObserverStub {
  readonly callback: ResizeObserverCallback;
  readonly observe: Mock;
  readonly disconnect: Mock;
}

/** Replaces ResizeObserver with a stub, and returns the observers the code creates. */
function stubObservers(): ObserverStub[] {
  const observers: ObserverStub[] = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      readonly callback: ResizeObserverCallback;
      readonly observe = vi.fn();
      readonly disconnect = vi.fn();
      constructor(callback: ResizeObserverCallback) {
        this.callback = callback;
        observers.push(this);
      }
      unobserve(): void {}
    },
  );
  return observers;
}

function observerOf(observers: ObserverStub[]): ObserverStub {
  const observer = observers[0];
  if (observer === undefined) throw new Error('no observer');
  return observer;
}

/** Replaces the animation frames with a queue that the test runs, and returns the queue and the cancel spy. */
function stubFrames(): { pending: Array<() => void>; cancel: Mock } {
  const pending: Array<() => void> = [];
  const cancel = vi.fn();
  let last = 1000;
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => {
    pending.push(run);
    last += 1;
    return last;
  });
  vi.stubGlobal('cancelAnimationFrame', cancel);
  return { pending, cancel };
}

function runFrames(pending: Array<() => void>): void {
  for (const run of pending.splice(0)) run();
}

beforeEach(() => {
  caretMarker.offsetTop = 0;
  caretMarker.offsetHeight = 20;
});

afterEach(async () => {
  for (const el of mounted.splice(0)) {
    await act(() => {
      render(null, el);
    });
    el.remove();
  }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, 'execCommand');
});

describe('fitGrowingAreasIn', () => {
  /** A text area of the class, in the holder, at this width and with this much text (its scroll height). */
  function areaIn(
    holder: HTMLElement,
    className: string,
    width: number,
    text: number,
  ): HTMLTextAreaElement {
    const area = document.createElement('textarea');
    area.className = className;
    holder.append(area);
    Object.assign(boxOf(area), { clientWidth: width, scrollHeight: text });
    return area;
  }

  function holderIn(): HTMLElement {
    const holder = document.createElement('div');
    document.body.append(holder);
    mounted.push(holder);
    return holder;
  }

  it('fits every growing area inside the element to its text', () => {
    const holder = holderIn();
    const first = areaIn(holder, 'grow', 300, 122);
    const second = areaIn(holder, 'grow', 300, 80);
    fitGrowingAreasIn(holder);
    expect(first.style.height).toBe('122px');
    expect(second.style.height).toBe('80px');
  });

  it('leaves out an area that is hidden, which has no width to measure', () => {
    const holder = holderIn();
    const hidden = areaIn(holder, 'grow', 0, 122);
    fitGrowingAreasIn(holder);
    expect(hidden.style.height).toBe('');
  });

  it('leaves out a text area that does not grow', () => {
    const holder = holderIn();
    const plain = areaIn(holder, '', 300, 122);
    fitGrowingAreasIn(holder);
    expect(plain.style.height).toBe('');
  });

  it('keeps the form scrolled where it was when the reset of the heights moves it', () => {
    const scroller = scrollerWith({ scrollTop: 230 });
    const area = areaIn(scroller, 'grow', 300, 122);
    clampOnReset(area, scroller);
    fitGrowingAreasIn(scroller);
    expect(parseFloat(area.style.height)).toBeGreaterThan(100);
    expect(scroller.scrollTop).toBe(230);
  });

  it('leaves the areas outside the element where they are', () => {
    const holder = holderIn();
    const outside = areaIn(holderIn(), 'grow', 300, 122);
    fitGrowingAreasIn(holder);
    expect(outside.style.height).toBe('');
  });
});

describe('caretBottomOf', () => {
  // First in the file to measure a caret: the box is made once, by the first measure, so this test sees it being made.
  it('lays out a copy of the text before the caret, with the styles and width of the area', () => {
    const area = document.createElement('textarea');
    document.body.append(area);
    mounted.push(area);
    area.value = 'abcdef';
    area.setSelectionRange(3, 3);
    area.style.padding = '0 6px';
    area.style.lineHeight = '20px';
    boxOf(area).clientWidth = 300;
    caretBottomOf(area);
    const mirror = document.body.querySelector<HTMLElement>(
      '[aria-hidden="true"]',
    );
    expect(mirror).not.toBeNull();
    if (mirror === null) return;
    expect(mirror.parentElement).toBe(document.body);
    expect(mirror.style.position).toBe('fixed');
    expect(mirror.style.top).toBe('0px');
    expect(mirror.style.left).toBe('0px');
    expect(mirror.style.contain).toBe('strict');
    expect(mirror.style.visibility).toBe('hidden');
    expect(mirror.style.boxSizing).toBe('content-box');
    expect(mirror.style.width).toBe('288px');
    expect(mirror.style.whiteSpace).toBe('pre-wrap');
    expect(mirror.style.overflowWrap).toBe('break-word');
    expect(mirror.style.lineHeight).toBe('20px');
    expect(mirror.style.paddingLeft).toBe('6px');
    expect(mirror.firstChild?.textContent).toBe('abc');
    expect(mirror.lastElementChild?.tagName).toBe('SPAN');
    expect(mirror.lastElementChild?.textContent).toBe(CARET_MARKER);
  });

  it('returns the bottom of the caret line in viewport coordinates, without the area scroll', () => {
    const area = document.createElement('textarea');
    document.body.append(area);
    mounted.push(area);
    area.value = 'abcdef';
    area.setSelectionRange(3, 3);
    area.style.lineHeight = '20px';
    Object.assign(boxOf(area), {
      top: 100,
      clientTop: 2,
      clientWidth: 300,
      scrollTop: 5,
    });
    caretMarker.offsetTop = 40;
    caretMarker.offsetHeight = 20;
    // The marker sits at 40 with its centre 10 below that; the line's bottom is half a line (10) further down.
    expect(caretBottomOf(area)).toBe(100 + 2 + (40 + 10 + 10) - 5);
  });

  it('takes the line height from the marker when the area has none', () => {
    const area = document.createElement('textarea');
    document.body.append(area);
    mounted.push(area);
    area.value = 'abc';
    area.setSelectionRange(3, 3);
    boxOf(area).top = 0;
    caretMarker.offsetTop = 40;
    caretMarker.offsetHeight = 24;
    expect(caretBottomOf(area)).toBe(40 + 12 + 12);
  });

  it('measures the caret in the same box, without adding a node to the page', () => {
    const area = document.createElement('textarea');
    document.body.append(area);
    mounted.push(area);
    area.value = 'abc';
    area.setSelectionRange(3, 3);
    caretBottomOf(area);
    const append = vi.spyOn(document.body, 'append');
    caretBottomOf(area);
    expect(append).not.toHaveBeenCalled();
    expect(document.body.querySelectorAll('[aria-hidden="true"]')).toHaveLength(
      1,
    );
  });
});

describe('the fit of a growing area', () => {
  it('sets the height to the height of the text plus the border of the area', async () => {
    const { root, area } = await mount(propsOf({ value: 'Hello' }));
    Object.assign(boxOf(area), { scrollHeight: 100, clientHeight: 36 });
    followFit(boxOf(area));
    await draw(root, propsOf({ value: 'Hello there' }));
    expect(area.style.height).toBe('104px');
  });
});

describe('the fit when the area shows or its width changes', () => {
  it('fits the area again when its width changes, as when a closed item opens', async () => {
    const observers = stubObservers();
    const { pending } = stubFrames();
    const { area } = await mount(propsOf({ value: 'Hidden' }));
    const box = boxOf(area);
    Object.assign(box, {
      scrollHeight: 200,
      clientHeight: 36,
      clientWidth: 300,
    });
    followFit(box);
    const observer = observerOf(observers);
    expect(observer.observe).toHaveBeenCalledWith(area);
    observer.callback([], observer as unknown as ResizeObserver);
    expect(pending).toHaveLength(1);
    runFrames(pending);
    expect(area.style.height).toBe('204px');
  });

  it('keeps the form scrolled where it was when the area is fitted again', async () => {
    const observers = stubObservers();
    const { pending } = stubFrames();
    const scroller = scrollerWith({ scrollTop: 230 });
    const { area } = await mount(propsOf({ value: 'Hidden' }), scroller);
    Object.assign(boxOf(area), { scrollHeight: 200, clientWidth: 300 });
    clampOnReset(area, scroller);
    const observer = observerOf(observers);
    observer.callback([], observer as unknown as ResizeObserver);
    runFrames(pending);
    expect(parseFloat(area.style.height)).toBeGreaterThan(100);
    expect(scroller.scrollTop).toBe(230);
  });

  it('does not fit again when the width did not change', async () => {
    const observers = stubObservers();
    const { pending } = stubFrames();
    const { area } = await mount(propsOf({ value: 'Same' }));
    boxOf(area).clientWidth = 300;
    const observer = observerOf(observers);
    observer.callback([], observer as unknown as ResizeObserver);
    runFrames(pending);
    observer.callback([], observer as unknown as ResizeObserver);
    expect(pending).toHaveLength(0);
  });

  it('cancels the pending fit when the width changes again before it runs', async () => {
    const observers = stubObservers();
    const { pending, cancel } = stubFrames();
    const { area } = await mount(propsOf({ value: 'Wide' }));
    const observer = observerOf(observers);
    boxOf(area).clientWidth = 300;
    observer.callback([], observer as unknown as ResizeObserver);
    const [first] = pending;
    expect(first).toBeDefined();
    boxOf(area).clientWidth = 320;
    observer.callback([], observer as unknown as ResizeObserver);
    expect(cancel).toHaveBeenCalledWith(1001);
  });

  it('stops observing the area, and drops the pending fit, when the area is removed', async () => {
    const observers = stubObservers();
    const { pending, cancel } = stubFrames();
    const { root, area } = await mount(propsOf({ value: 'Gone' }));
    const observer = observerOf(observers);
    boxOf(area).clientWidth = 300;
    observer.callback([], observer as unknown as ResizeObserver);
    expect(pending).toHaveLength(1);
    await act(() => {
      render(null, root);
    });
    expect(observer.disconnect).toHaveBeenCalledTimes(1);
    expect(cancel).toHaveBeenCalledWith(1001);
  });
});

describe('the form after a typed line', () => {
  /** A form of 400 px visible, with the area 50 px below its top, drawn at the height of one line of 100 px. */
  async function typingIn(scroller?: HTMLElement) {
    const { root, area } = await mount(
      propsOf({ value: '' }),
      scroller ?? document.body,
    );
    const box = boxOf(area);
    Object.assign(box, {
      top: 50,
      // The area reaches below the limit of the form, so its caret line is measured.
      bottom: 1000,
      clientWidth: 300,
      clientHeight: 40,
      scrollHeight: 100,
    });
    followFit(box);
    await draw(root, propsOf({ value: 'x' }));
    return { root, area, box };
  }

  it('scrolls the form by the growth when the caret line is below the limit', async () => {
    const scroller = scrollerWith();
    const { root, area, box } = await typingIn(scroller);
    typeInto(area, 'x\ny');
    box.scrollHeight = 122;
    caretMarker.offsetTop = 240;
    await draw(root, propsOf({ value: 'x\ny' }));
    expect(scroller.scrollTop).toBe(22);
  });

  it('scrolls the form by the part of the caret line below the limit when it is more than the growth', async () => {
    const scroller = scrollerWith();
    const { root, area, box } = await typingIn(scroller);
    typeInto(area, 'x\ny');
    box.scrollHeight = 122;
    caretMarker.offsetTop = 260;
    await draw(root, propsOf({ value: 'x\ny' }));
    expect(scroller.scrollTop).toBe(30);
  });

  it('does not move the form while the caret line is above the limit', async () => {
    const scroller = scrollerWith();
    const { root, area, box } = await typingIn(scroller);
    typeInto(area, 'x\ny');
    box.scrollHeight = 122;
    caretMarker.offsetTop = 200;
    await draw(root, propsOf({ value: 'x\ny' }));
    expect(scroller.scrollTop).toBe(0);
  });

  it('keeps the form where it was when the fit of a typed line shortens the form for a moment', async () => {
    const scroller = scrollerWith({ scrollTop: 230 });
    const { root, area, box } = await typingIn(scroller);
    clampOnReset(area, scroller);
    typeInto(area, 'x\ny');
    box.scrollHeight = 122;
    caretMarker.offsetTop = 200;
    await draw(root, propsOf({ value: 'x\ny' }));
    expect(scroller.scrollTop).toBe(230);
  });

  it('does not measure the caret of an area that ends above the limit', async () => {
    const scroller = scrollerWith();
    const { root, area, box } = await typingIn(scroller);
    box.bottom = 200;
    typeInto(area, 'x\ny');
    box.scrollHeight = 122;
    caretMarker.offsetTop = 900;
    await draw(root, propsOf({ value: 'x\ny' }));
    expect(scroller.scrollTop).toBe(0);
  });

  it('does not move the form for a change that was not typed', async () => {
    const scroller = scrollerWith();
    const { root, box } = await typingIn(scroller);
    box.scrollHeight = 122;
    caretMarker.offsetTop = 290;
    await draw(root, propsOf({ value: 'changed elsewhere' }));
    expect(scroller.scrollTop).toBe(0);
  });

  it('counts the limit from where the content of the form starts', async () => {
    const scroller = scrollerWith({ top: 100, clientTop: 10 });
    const { root, area, box } = await typingIn(scroller);
    typeInto(area, 'x\ny');
    box.scrollHeight = 122;
    // The limit is 410 and the caret line ends at 440.
    caretMarker.offsetTop = 370;
    await draw(root, propsOf({ value: 'x\ny' }));
    expect(scroller.scrollTop).toBe(30);
  });

  it('does not measure the caret of an area that ends exactly at the limit', async () => {
    const scroller = scrollerWith();
    const { root, area, box } = await typingIn(scroller);
    box.bottom = 300;
    typeInto(area, 'x\ny');
    box.scrollHeight = 122;
    caretMarker.offsetTop = 900;
    await draw(root, propsOf({ value: 'x\ny' }));
    expect(scroller.scrollTop).toBe(0);
  });

  it('does not ask the window to scroll while the caret line is above the limit', async () => {
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
    const { root, area, box } = await typingIn();
    typeInto(area, 'x\ny');
    box.scrollHeight = 122;
    caretMarker.offsetTop = 0;
    await draw(root, propsOf({ value: 'x\ny' }));
    expect(scrollBy).not.toHaveBeenCalled();
  });

  it('scrolls the window when no ancestor of the area scrolls', async () => {
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
    const innerHeight = window.innerHeight;
    window.innerHeight = 1000;
    try {
      const { root, area, box } = await typingIn();
      typeInto(area, 'x\ny');
      box.scrollHeight = 122;
      caretMarker.offsetTop = 700;
      await draw(root, propsOf({ value: 'x\ny' }));
      expect(scrollBy).toHaveBeenCalledWith(0, 22);
    } finally {
      window.innerHeight = innerHeight;
    }
  });
});

describe('the one-line area', () => {
  it('turns the line breaks that are typed into spaces', async () => {
    const onChange = vi.fn();
    const { area } = await mount(
      propsOf({ value: 'a', singleLine: true, onChange }),
    );
    typeInto(area, 'a\nb');
    expect(area.value).toBe('a b');
    expect(onChange).toHaveBeenLastCalledWith('a b');
  });

  it('keeps the line breaks that are typed when it is not one line', async () => {
    const onChange = vi.fn();
    const { area } = await mount(propsOf({ value: 'a', onChange }));
    typeInto(area, 'a\nb');
    expect(area.value).toBe('a\nb');
    expect(onChange).toHaveBeenLastCalledWith('a\nb');
  });

  it('hands a pasted text with line breaks to the browser as one line', async () => {
    const exec = vi.fn(() => true);
    Object.defineProperty(document, 'execCommand', {
      configurable: true,
      value: exec,
    });
    const onChange = vi.fn();
    const { area } = await mount(
      propsOf({ value: 'x', singleLine: true, onChange }),
    );
    const paste = pasteOf('a\nb');
    area.dispatchEvent(paste);
    expect(paste.defaultPrevented).toBe(true);
    expect(exec).toHaveBeenCalledWith('insertText', false, 'a b');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('inserts a pasted text by hand at the caret when the browser does not insert it', async () => {
    Object.defineProperty(document, 'execCommand', {
      configurable: true,
      value: vi.fn(() => false),
    });
    const onChange = vi.fn();
    const { area } = await mount(
      propsOf({ value: 'x', singleLine: true, onChange }),
    );
    area.setSelectionRange(1, 1);
    area.dispatchEvent(pasteOf('a\nb'));
    expect(area.value).toBe('xa b');
    expect(onChange).toHaveBeenCalledWith('xa b');
  });

  it('leaves a pasted text with line breaks alone when the area is not one line', async () => {
    const exec = vi.fn(() => true);
    Object.defineProperty(document, 'execCommand', {
      configurable: true,
      value: exec,
    });
    const { area } = await mount(propsOf({ value: 'x' }));
    const paste = pasteOf('a\nb');
    area.dispatchEvent(paste);
    expect(paste.defaultPrevented).toBe(false);
    expect(exec).not.toHaveBeenCalled();
  });

  it('leaves a pasted text alone when it has no line break', async () => {
    const exec = vi.fn(() => true);
    Object.defineProperty(document, 'execCommand', {
      configurable: true,
      value: exec,
    });
    const { area } = await mount(propsOf({ value: 'x', singleLine: true }));
    const paste = pasteOf('ab');
    area.dispatchEvent(paste);
    expect(paste.defaultPrevented).toBe(false);
    expect(exec).not.toHaveBeenCalled();
  });
});

describe('the area after a paste with line breaks into one line', () => {
  /** The view of the area is 100 px high, from 52 px down the window; its caret lines are 20 px. */
  const VIEW = { top: 50, clientTop: 2, clientHeight: 100, clientWidth: 300 };

  /** Has the browser insert the text at the end of the area, with its input event, and draws what was written. */
  async function pasteInto(
    box: Box,
  ): Promise<{ root: HTMLElement; area: HTMLTextAreaElement; box: Box }> {
    const { root, area } = await mount(
      propsOf({ value: 'x', singleLine: true }),
    );
    area.style.lineHeight = '20px';
    Object.assign(boxOf(area), VIEW, box);
    Object.defineProperty(document, 'execCommand', {
      configurable: true,
      value: (_command: string, _ui: boolean, text: string) => {
        typeInto(area, area.value + text);
        return true;
      },
    });
    area.dispatchEvent(pasteOf('a\nb'));
    await draw(root, propsOf({ value: area.value, singleLine: true }));
    return { root, area, box: boxOf(area) };
  }

  it('scrolls the area down by as much as shows the caret line', async () => {
    caretMarker.offsetTop = 200;
    // The line ends at 272 and the view at 152.
    const { box } = await pasteInto({ scrollHeight: 500, scrollTop: 0 });
    expect(box.scrollTop).toBe(120);
  });

  it('scrolls the area up to a caret line above its view', async () => {
    caretMarker.offsetTop = 100;
    // The line starts at -48 and the view at 52.
    const { box } = await pasteInto({ scrollHeight: 500, scrollTop: 200 });
    expect(box.scrollTop).toBe(100);
  });

  it('scrolls the area up to a caret line that is partly above its view', async () => {
    caretMarker.offsetTop = 90;
    // The line starts at 42 and the view at 52.
    const { box } = await pasteInto({ scrollHeight: 500, scrollTop: 100 });
    expect(box.scrollTop).toBe(90);
  });

  it('leaves the area where it is while the caret line is in its view', async () => {
    caretMarker.offsetTop = 90;
    const { box } = await pasteInto({ scrollHeight: 500, scrollTop: 30 });
    expect(box.scrollTop).toBe(30);
  });

  it('leaves alone an area whose text is all in view', async () => {
    caretMarker.offsetTop = 200;
    const { box } = await pasteInto({ scrollHeight: 100, scrollTop: 0 });
    expect(box.scrollTop).toBe(0);
  });

  it('does not bring the caret back at a later change that was not pasted', async () => {
    caretMarker.offsetTop = 200;
    const { root, box } = await pasteInto({ scrollHeight: 500, scrollTop: 0 });
    box.scrollTop = 0;
    await draw(root, propsOf({ value: 'changed elsewhere', singleLine: true }));
    expect(box.scrollTop).toBe(0);
  });

  it('brings the caret into view when the text is inserted by hand', async () => {
    caretMarker.offsetTop = 200;
    Object.defineProperty(document, 'execCommand', {
      configurable: true,
      value: () => false,
    });
    const { root, area } = await mount(
      propsOf({ value: 'x', singleLine: true }),
    );
    area.style.lineHeight = '20px';
    Object.assign(boxOf(area), VIEW, { scrollHeight: 500, scrollTop: 0 });
    area.dispatchEvent(pasteOf('a\nb'));
    await draw(root, propsOf({ value: area.value, singleLine: true }));
    expect(boxOf(area).scrollTop).toBe(120);
  });
});
