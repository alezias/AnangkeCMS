// @vitest-environment happy-dom
import type { ProbeToken } from 'preview-protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AFTER_CLICK_MS,
  createRevealer,
  MOMENT_MS,
  markPath,
  type RevealField,
  WAIT_MS,
} from './reveal.ts';

const SLOW_WARNING =
  '[preview] a cms:reveal promise took more than 1000 ms: no wait for this field while it stays marked';

const TITLE: RevealField = { document: 'drawer/main', path: ['title'] };
const NAME: RevealField = {
  document: 'drawer/main',
  path: ['links', 2, 'name'],
};

interface Heard {
  document?: string;
  path: string;
  element?: Element;
}

let stop: (() => void)[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  stop = [];
});
afterEach(() => {
  for (const end of stop) end();
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

function listen(listener: (event: CustomEvent) => void): void {
  const heard = (event: Event) => listener(event as CustomEvent);
  document.addEventListener('cms:reveal', heard);
  stop.push(() => document.removeEventListener('cms:reveal', heard));
}

/** A revealer with what its listeners heard, without the function each detail carries. */
function revealing() {
  const heard: Heard[] = [];
  const ready = vi.fn();
  listen(({ detail }) => {
    const { waitUntil: _, ...said } = detail as Heard & { waitUntil: unknown };
    heard.push(said);
  });
  const reveal = createRevealer({
    win: window as Window & typeof globalThis,
    detailOf: ({ document, path }) => ({ document, path: path.join('.') }),
    ready,
  });
  return { reveal, heard, ready };
}

/** A listener that asks for a wait, and the ways to end each one. */
function waits() {
  const ends: { done: () => void; fail: (error: unknown) => void }[] = [];
  listen(({ detail }) => {
    detail.waitUntil(
      new Promise<void>((done, fail) => ends.push({ done, fail })),
    );
  });
  return ends;
}

const pass = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

const title = { document: 'drawer/main', path: 'title' };
const name = { document: 'drawer/main', path: 'links.2.name' };

describe('the path of a field as a data-cms mark writes it', () => {
  const tokens: Record<string, ProbeToken> = {
    a: { document: 'data/site', path: ['title'], kind: 'string' },
    b: {
      document: 'post/one',
      path: ['data', 'title'],
      kind: 'string',
      frontmatter: true,
    },
    c: { document: 'post/two', path: ['body'], kind: 'markdown' },
    d: { document: 'data/page', path: ['body'], kind: 'string' },
  };

  it.each<[string, RevealField['path'], string]>([
    ['data/site', ['links', 2, 'name'], 'links[2].name'],
    ['data/site', ['empty', 'title'], 'empty.title'],
    ['data/site', ['rows', 0, 1], 'rows[0][1]'],
    ['data/site', [], ''],
    // A key named data of a data document is a key like any other.
    ['data/site', ['data', 'title'], 'data.title'],
    ['data/page', ['data', 'title'], 'data.title'],
    ['post/one', ['data', 'title'], 'title'],
    ['post/one', ['data'], ''],
    ['post/one', ['body'], 'body'],
    ['post/one', ['data', 'body'], 'body'],
    ['post/two', ['data', 'links', 2, 'name'], 'links[2].name'],
    // No token of the document.
    ['new/one', ['data', 'title'], 'title'],
    ['new/one', ['data'], 'data'],
    ['new/one', ['title'], 'title'],
  ])('%s %j is %j', (key, path, expected) => {
    expect(markPath({ document: key, path }, tokens)).toBe(expected);
  });

  it('takes a frontmatter path before the first probe', () => {
    expect(
      markPath({ document: 'post/one', path: ['data', 'title'] }, undefined),
    ).toBe('title');
  });
});

describe('the cms:reveal event', () => {
  it('is sent for a newly marked field, once for the same one', () => {
    const { reveal, heard } = revealing();
    reveal.mark(TITLE);
    reveal.mark({ document: 'drawer/main', path: ['title'] });
    reveal.mark(NAME);
    expect(heard).toEqual([title, name]);
  });

  it('is not sent for no field when none was named', async () => {
    const { reveal, heard } = revealing();
    reveal.mark(undefined);
    await pass(AFTER_CLICK_MS);
    reveal.end();
    expect(heard).toEqual([]);
  });

  it.each([
    ['a moment', false, MOMENT_MS],
    ['longer after a click', true, AFTER_CLICK_MS],
  ])('says that no field is edited %s later', async (_when, clicked, ms) => {
    const { reveal, heard } = revealing();
    reveal.mark(TITLE);
    reveal.mark(undefined, clicked);
    await pass(ms - 1);
    expect(heard).toEqual([title]);
    await pass(1);
    expect(heard).toEqual([title, { path: '' }]);
  });

  it('sends no empty one between two fields, nor when the same one comes back', async () => {
    const { reveal, heard } = revealing();
    reveal.mark(TITLE);
    reveal.mark(undefined);
    reveal.mark(NAME);
    reveal.mark(undefined);
    await pass(MOMENT_MS - 1);
    reveal.mark(NAME);
    await pass(AFTER_CLICK_MS);
    expect(heard).toEqual([title, name]);
  });

  it('is sent once for a mark and the request that comes with it, and again for a later request', async () => {
    const { reveal, heard } = revealing();
    const go = vi.fn();
    reveal.mark(TITLE);
    reveal.ask(TITLE, go);
    expect(heard).toEqual([title]);
    // The second request of the same moment is an act of its own.
    reveal.ask(TITLE, go);
    expect(heard).toEqual([title, title]);
    reveal.mark(NAME);
    await pass(MOMENT_MS);
    reveal.ask(NAME, go);
    expect(heard).toEqual([title, title, name, name]);
    expect(go).toHaveBeenCalledTimes(3);
  });

  it('is sent for a request of another field than the marked one', () => {
    const { reveal, heard } = revealing();
    reveal.mark(TITLE);
    reveal.ask(NAME, () => undefined);
    expect(heard).toEqual([title, name]);
  });

  it('is sent at once for no field when editing ends, and says nothing after a reset', async () => {
    const { reveal, heard } = revealing();
    reveal.mark(TITLE);
    reveal.end();
    expect(heard).toEqual([title, { path: '' }]);
    reveal.mark(TITLE);
    reveal.mark(undefined);
    reveal.reset();
    await pass(AFTER_CLICK_MS);
    reveal.end();
    expect(heard).toEqual([title, { path: '' }, title]);
    // After another page the same field is news.
    reveal.mark(TITLE);
    expect(heard).toHaveLength(4);
  });
});

describe('the wait for a site that needs time', () => {
  it('runs what asked once the promise is done, after the page is looked at again', async () => {
    const { reveal, ready } = revealing();
    const ends = waits();
    const order: string[] = [];
    ready.mockImplementation(() => order.push('ready'));
    reveal.ask(TITLE, () => order.push('go'));
    await pass(WAIT_MS - 1);
    expect(order).toEqual([]);
    ends[0]?.done();
    await pass();
    expect(order).toEqual(['ready', 'go']);
    await pass(WAIT_MS);
    expect(order).toEqual(['ready', 'go']);
  });

  it('joins the wait of the mark that the request comes with', async () => {
    const { reveal } = revealing();
    const ends = waits();
    const go = vi.fn();
    reveal.mark(TITLE);
    reveal.ask(TITLE, go);
    expect(go).not.toHaveBeenCalled();
    ends[0]?.done();
    await pass();
    expect(go).toHaveBeenCalledOnce();
    expect(ends).toHaveLength(1);
  });

  it('waits for the promises of every listener', async () => {
    const { reveal } = revealing();
    const first = waits();
    const second = waits();
    const go = vi.fn();
    reveal.ask(TITLE, go);
    first[0]?.done();
    await pass();
    expect(go).not.toHaveBeenCalled();
    second[0]?.done();
    await pass();
    expect(go).toHaveBeenCalledOnce();
  });

  it('writes a failed promise to the console and goes on', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { reveal } = revealing();
    const ends = waits();
    const go = vi.fn();
    reveal.ask(TITLE, go);
    const error = new Error('no panel');
    ends[0]?.fail(error);
    await pass();
    expect(go).toHaveBeenCalledOnce();
    expect(warn.mock.calls).toEqual([
      ['[preview] a cms:reveal promise failed', error],
    ]);
  });

  it('gives up after 1 s, says so once, and waits again only for another mark', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { reveal } = revealing();
    waits();
    const go = vi.fn();
    reveal.mark(TITLE);
    reveal.ask(TITLE, go);
    await pass(WAIT_MS - 1);
    expect(go).not.toHaveBeenCalled();
    await pass(1);
    expect(go).toHaveBeenCalledOnce();
    // The same field, asked again: no wait and no second line.
    reveal.ask(TITLE, go);
    expect(go).toHaveBeenCalledTimes(2);
    await pass(WAIT_MS);
    expect(warn.mock.calls).toEqual([[SLOW_WARNING]]);
    reveal.mark(NAME);
    reveal.mark(TITLE);
    reveal.ask(TITLE, go);
    expect(go).toHaveBeenCalledTimes(2);
    await pass(WAIT_MS);
    expect(go).toHaveBeenCalledTimes(3);
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it.each<[string, (at: ReturnType<typeof revealing>) => unknown]>([
    ['another field is marked', ({ reveal }) => reveal.mark(NAME)],
    ['the mark goes', ({ reveal }) => reveal.mark(undefined)],
    ['the wait is dropped', ({ reveal }) => reveal.drop()],
    ['editing ends', ({ reveal }) => reveal.end()],
    ['the page is another', ({ reveal }) => reveal.reset()],
  ])(
    'never runs what asked, and warns of nothing, when %s first',
    async (_when, meanwhile) => {
      const warn = vi
        .spyOn(console, 'warn')
        .mockImplementation(() => undefined);
      const at = revealing();
      const ends = waits();
      const go = vi.fn();
      at.reveal.ask(TITLE, go);
      meanwhile(at);
      await pass(MOMENT_MS);
      ends[0]?.done();
      await pass(WAIT_MS);
      expect(go).not.toHaveBeenCalled();
      // The wait of a newly marked field can run out on its own; the dropped one says nothing.
      expect(warn.mock.calls.length).toBeLessThanOrEqual(1);
    },
  );

  it('runs nothing for a promise done right after the mark went, before no field is said', async () => {
    const { reveal, heard, ready } = revealing();
    const ends = waits();
    const go = vi.fn();
    reveal.ask(TITLE, go);
    reveal.mark(undefined);
    ends[0]?.done();
    await pass(MOMENT_MS - 1);
    expect(go).not.toHaveBeenCalled();
    expect(ready).not.toHaveBeenCalled();
    expect(heard).toEqual([title]);
    await pass(1);
    expect(heard).toEqual([title, { path: '' }]);
  });

  it.each<[string, (at: ReturnType<typeof revealing>) => void]>([
    ['marked again and asked for', ({ reveal }) => reveal.mark(TITLE)],
    ['asked for', () => undefined],
  ])(
    'says and waits for a field again that is %s right after its mark went during a wait',
    async (_how, back) => {
      const at = revealing();
      const ends = waits();
      const go = vi.fn();
      at.reveal.mark(TITLE);
      at.reveal.mark(undefined);
      back(at);
      at.reveal.ask(TITLE, go);
      ends[0]?.done();
      await pass();
      expect(go).not.toHaveBeenCalled();
      ends[1]?.done();
      await pass(MOMENT_MS);
      expect(go).toHaveBeenCalledOnce();
      expect(at.heard).toEqual([title, title]);
    },
  );

  it('keeps only the newest of two requests', async () => {
    const { reveal } = revealing();
    const ends = waits();
    const [old, next] = [vi.fn(), vi.fn()];
    reveal.ask(TITLE, old);
    reveal.ask(TITLE, next);
    ends[0]?.done();
    ends[1]?.done();
    await pass();
    expect(old).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledOnce();
  });
});

describe('the event after a patch', () => {
  /** An element in a panel, both with the animations a script of the page would start in the listener. */
  function animated() {
    document.body.innerHTML = '<aside><p>text</p></aside>';
    const panel = document.querySelector('aside') as HTMLElement;
    const text = document.querySelector('p') as HTMLElement;
    const animation = (endTime: number) => ({
      effect: { getComputedTiming: () => ({ endTime }) },
      finish: vi.fn(),
    });
    const running = new Map<Element, ReturnType<typeof animation>[]>([
      [panel, []],
      [text, []],
    ]);
    for (const [element, list] of running)
      element.getAnimations = () => [...list] as unknown as Animation[];
    return { panel, text, running, animation };
  }

  it('finishes what the listener started on the element and on what holds it, and nothing else', () => {
    const { panel, text, running, animation } = animated();
    const before = animation(300);
    const [slide, fade, spin] = [
      animation(300),
      animation(200),
      animation(Number.POSITIVE_INFINITY),
    ];
    running.get(panel)?.push(before);
    const { reveal, heard } = revealing();
    listen(() => {
      running.get(panel)?.push(slide, spin);
      running.get(text)?.push(fade);
    });
    reveal.again(TITLE, text);
    expect(heard).toEqual([title]);
    expect(slide.finish).toHaveBeenCalledOnce();
    expect(fade.finish).toHaveBeenCalledOnce();
    expect(spin.finish).not.toHaveBeenCalled();
    expect(before.finish).not.toHaveBeenCalled();
  });

  it('is sent for a field with no element, and neither waits nor ends a wait', async () => {
    const { reveal, heard, ready } = revealing();
    const ends = waits();
    const go = vi.fn();
    reveal.ask(TITLE, go);
    reveal.again(TITLE, undefined);
    expect(heard).toEqual([title, title]);
    expect(go).not.toHaveBeenCalled();
    ends[0]?.done();
    await pass();
    expect(go).toHaveBeenCalledOnce();
    expect(ready).toHaveBeenCalledOnce();
  });
});
