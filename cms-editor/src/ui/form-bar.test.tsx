// @vitest-environment happy-dom
// The slim bar at the top of the form: when it shows, what it names and which section its trail is of.
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FetchLike } from '../api/api.ts';
import { createDocumentSession } from '../model/document-session.ts';
import { createDraftStore } from '../model/draft-store.ts';
import { pathKeyOf } from '../model/expand-state.ts';
import { en } from '../strings/en.ts';
import { FormBar } from './form-bar.tsx';

const fetchImpl: FetchLike = async (url) =>
  url === '/api/schema'
    ? Response.json({
        collections: [
          {
            name: 'post',
            schema: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                seo: {
                  type: 'object',
                  properties: { image: { type: 'string' } },
                },
              },
            },
          },
        ],
      })
    : Response.json({
        key: decodeURIComponent(url.split('key=')[1] ?? ''),
        file: 'src/content/post/a.json',
        format: 'json',
        editable: true,
        buildTime: false,
        revision: 'r',
        value: { title: 'T', seo: { image: 'i' } },
      });

const roots: HTMLElement[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    render(null, root);
    root.remove();
  }
});

/** Lays an element out at this top and height. */
function at(element: Element | null, top: number, height: number): void {
  if (element === null) throw new Error('no element');
  element.getBoundingClientRect = () =>
    ({ top, height, bottom: top + height }) as DOMRect;
}

async function mounted() {
  const session = createDocumentSession({
    fetchImpl,
    store: createDraftStore(),
    changed: vi.fn(),
  });
  const press = vi.fn();
  const root = document.body.appendChild(document.createElement('div'));
  roots.push(root);
  await session.open('post/a');
  const view = (name: string) => (
    <section class="form">
      <FormBar
        session={session}
        strings={en}
        name={name}
        back={
          <button type="button" class="bar-back" onClick={press}>
            Home
          </button>
        }
      />
      <div class="doc-title">
        <h2 tabIndex={-1} data-document-heading>
          First post
        </h2>
      </div>
      <div class="see-on" />
      <div data-path={pathKeyOf(['seo'])}>
        <div data-path={pathKeyOf(['seo', 'image'])}>
          <input id="image" data-field-path={pathKeyOf(['seo', 'image'])} />
        </div>
      </div>
      <input id="title" data-field-path={pathKeyOf(['title'])} />
      <button type="button">No field</button>
    </section>
  );
  const draw = (name: string) => void act(() => render(view(name), root));
  draw('First post');
  const part = (selector: string) => root.querySelector<HTMLElement>(selector);
  const bar = () => part('.form-bar') as HTMLElement;
  const scroll = () =>
    void act(() => {
      document.dispatchEvent(new Event('scroll'));
    });
  const focus = (selector: string) =>
    void act(() => {
      part(selector)?.focus();
      part(selector)?.dispatchEvent(
        new FocusEvent('focusin', { bubbles: true }),
      );
    });
  const steps = () =>
    [...root.querySelectorAll('nav li')].map((item) => item.textContent);
  at(part('.form-bar-slot'), 0, 0);
  at(root, 0, 700);
  return { root, part, bar, scroll, focus, steps, press, draw };
}

describe('FormBar', () => {
  it('does not show while the heading is at the top, or is not laid out', async () => {
    const { part, bar, scroll } = await mounted();
    scroll();
    expect(bar().hidden).toBe(true);
    at(part('.doc-title'), 0, 20);
    scroll();
    expect(bar().hidden).toBe(true);
    expect(bar().querySelectorAll('button')).toHaveLength(0);
    expect(part('.bar-name')).toBeNull();
  });

  it('shows once the heading has passed the top, with the way back and the name whole in its title', async () => {
    const { part, bar, scroll, press } = await mounted();
    at(part('.doc-title'), -2, 20);
    scroll();
    expect(bar().hidden).toBe(false);
    const back = part('.bar-back') as HTMLButtonElement;
    expect(part('.bar-name')?.textContent).toBe('First post');
    expect(part('.bar-name')?.title).toBe('First post');
    back.click();
    expect(press).toHaveBeenCalledOnce();
    at(part('.doc-title'), 30, 20);
    scroll();
    expect(bar().hidden).toBe(true);
  });

  it("moves a focus on the bar to the document's name when the bar hides, without scrolling", async () => {
    const { part, bar, scroll, focus } = await mounted();
    const heading = part('[data-document-heading]') as HTMLElement;
    const moved = vi.spyOn(heading, 'focus');
    at(part('.doc-title'), -200, 20);
    at(part('#title'), 100, 20);
    focus('#title');
    scroll();
    for (const control of ['.bar-back', '#title']) {
      at(part('.doc-title'), -200, 20);
      scroll();
      focus(control);
      // While the bar stays, the focus stays where it is.
      scroll();
      expect(document.activeElement).toBe(part(control));
      at(part('.doc-title'), 30, 20);
      scroll();
      expect(bar().hidden).toBe(true);
      expect(document.activeElement).toBe(
        control === '#title' ? part('#title') : heading,
      );
    }
    expect(moved.mock.calls).toEqual([[{ preventScroll: true }]]);
  });

  it("shows the focused field's trail while the field is in view, else that of what is at the top", async () => {
    const { part, scroll, focus, steps } = await mounted();
    at(part('.doc-title'), -200, 20);
    at(part('[data-path]'), 0, 300);
    at(part('#title'), 100, 20);
    focus('#title');
    expect(steps()).toEqual(['Title']);
    at(part('#title'), 900, 20);
    scroll();
    expect(steps()).toEqual(['Seo']);
    // The field is under the bar: the top of the view says where the person is.
    at(part('#title'), 10, 20);
    scroll();
    expect(steps()).toEqual(['Seo']);
    // What the page switch covers is not in view either.
    at(part('#title'), 60, 20);
    at(part('.see-on'), 44, 60);
    scroll();
    expect(steps()).toEqual(['Seo']);
    at(part('#title'), 120, 20);
    scroll();
    expect(steps()).toEqual(['Title']);
    // A button that is no field: the top of the view says where the person is.
    at(part('button:not(.bar-back)'), 120, 20);
    focus('button:not(.bar-back)');
    expect(steps()).toEqual(['Seo']);
  });

  it('keeps the trail while the focus is on the bar itself, so a press finds its step', async () => {
    const { part, scroll, focus, steps } = await mounted();
    at(part('.doc-title'), -200, 20);
    at(part('#title'), 100, 20);
    focus('#title');
    scroll();
    focus('.bar-back');
    expect(steps()).toEqual(['Title']);
    // The current step of a trail shown in full takes the focus too.
    focus('nav li');
    expect(steps()).toEqual(['Title']);
    // Nor does the trail's own scrolling.
    void act(() => {
      part('nav ol')?.dispatchEvent(new Event('scroll'));
    });
    expect(steps()).toEqual(['Title']);
  });

  it('has no trail with nothing focused and nothing at the top', async () => {
    const { part, scroll, steps } = await mounted();
    at(part('.doc-title'), -200, 20);
    at(part('[data-path]'), 100, 300);
    scroll();
    expect(steps()).toEqual([]);
  });

  it('shows from the pixel at which the heading passes the top, and only for a heading that is laid out', async () => {
    const { part, bar, scroll } = await mounted();
    for (const [top, height, hidden] of [
      [-0.5, 20, true],
      [-1, 20, false],
      [-50, 0, true],
    ] as const) {
      at(part('.doc-title'), top, height);
      scroll();
      expect([top, height, bar().hidden]).toEqual([top, height, hidden]);
    }
  });

  it('shows in a form that has no page switch', async () => {
    const { part, bar, scroll } = await mounted();
    part('.see-on')?.remove();
    at(part('.doc-title'), -200, 20);
    scroll();
    expect(bar().hidden).toBe(false);
  });

  it('takes the focused field only while some of it is between the cover and the bottom of the pane', async () => {
    const { part, root, scroll, focus, steps } = await mounted();
    at(part('.doc-title'), -200, 20);
    at(part('[data-path]'), 0, 2000);
    at(part('#title'), 100, 20);
    focus('#title');
    for (const [top, shown] of [
      [24, 'Seo'],
      [25, 'Title'],
      [699, 'Title'],
      [700, 'Seo'],
      // Below the pane, though above the bottom of the window.
      [720, 'Seo'],
    ] as const) {
      at(part('#title'), top, 20);
      scroll();
      expect([top, steps()]).toEqual([top, [shown]]);
    }
    // A pane taller than the window ends where the window does.
    at(root, 0, 3000);
    at(part('#title'), window.innerHeight, 20);
    scroll();
    expect(steps()).toEqual(['Seo']);
  });

  it('does not take a field outside the form for the focused one', async () => {
    const { part, scroll, focus, steps } = await mounted();
    const outside = document.body.appendChild(document.createElement('input'));
    roots.push(outside);
    outside.setAttribute('data-field-path', pathKeyOf(['title']));
    at(outside, 100, 20);
    at(part('.doc-title'), -200, 20);
    at(part('[data-path]'), 0, 300);
    at(part('#title'), 100, 20);
    focus('#title');
    void act(() => {
      outside.focus();
    });
    scroll();
    expect(steps()).toEqual(['Seo']);
  });

  it('names the innermost group that crosses the edge of the cover, and none when nothing does', async () => {
    const { part, scroll, focus, steps } = await mounted();
    at(part('.doc-title'), -200, 20);
    at(part('#title'), 900, 20);
    focus('#title');
    for (const [top, height, shown] of [
      [45, 100, ['Seo']],
      [46, 100, []],
      [0, 46, ['Seo']],
      [0, 45, []],
      [0, 10, []],
    ] as const) {
      at(part('[data-path]'), top, height);
      scroll();
      expect([top, height, steps()]).toEqual([top, height, shown]);
    }
    at(part('[data-path]'), 0, 300);
    at(part('[data-path] [data-path]'), 0, 200);
    scroll();
    expect(steps()).toEqual(['Seo', 'Image']);
  });

  it('reads the form again for another name, and on a scroll of an element of its own', async () => {
    const { part, root, bar, draw } = await mounted();
    at(part('.doc-title'), -200, 20);
    draw('Second post');
    expect(bar().hidden).toBe(false);
    at(part('.doc-title'), 30, 20);
    // A scroll of an element does not bubble.
    void act(() => {
      root.dispatchEvent(new Event('scroll'));
    });
    expect(bar().hidden).toBe(true);
  });

  it('stops listening when it goes', async () => {
    const added = vi.spyOn(document, 'addEventListener');
    const removed = vi.spyOn(document, 'removeEventListener');
    const { root } = await mounted();
    await new Promise<void>((resolve) => setTimeout(resolve, 50));
    void act(() => render(null, root));
    const heard = (calls: unknown[][]) =>
      calls.filter(([type]) => type === 'scroll' || type === 'focusin');
    const on = heard(added.mock.calls);
    expect(on.map(([type]) => type)).toContain('scroll');
    for (const call of on)
      expect(heard(removed.mock.calls)).toContainEqual(call);
    added.mockRestore();
    removed.mockRestore();
  });

  it('shows nothing, and does not fail, in a form with no heading or outside a form', async () => {
    const session = createDocumentSession({
      fetchImpl,
      store: createDraftStore(),
      changed: vi.fn(),
    });
    await session.open('post/a');
    const bar = <FormBar session={session} strings={en} name="A" back={null} />;
    for (const tree of [
      <section class="form">{bar}</section>,
      <div>{bar}</div>,
    ]) {
      const root = document.body.appendChild(document.createElement('div'));
      roots.push(root);
      void act(() => render(tree, root));
      expect(root.querySelector<HTMLElement>('.form-bar')?.hidden).toBe(true);
    }
  });
});
