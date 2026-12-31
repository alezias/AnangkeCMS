import { type EditorMessage, PROTOCOL_VERSION } from 'preview-protocol';
import { describe, expect, it, vi } from 'vitest';
import { createPreviewController, DRAFT_PAUSE_MS } from './controller.ts';

/** A fake timer: `fire` runs the callbacks that were not cancelled, in the order they were queued. */
function fakeTimer() {
  const queued: {
    run: () => void;
    ms: number;
    cancelled: boolean;
    done: boolean;
  }[] = [];
  return {
    queued,
    schedule: (run: () => void, ms: number) => {
      const timer = { run, ms, cancelled: false, done: false };
      queued.push(timer);
      return () => {
        timer.cancelled = true;
      };
    },
    fire() {
      for (const timer of queued)
        if (!timer.cancelled && !timer.done) {
          timer.done = true;
          timer.run();
        }
    },
  };
}

function setup(pauseMs?: number, hiddenWord?: () => string) {
  const timer = fakeTimer();
  const post = vi.fn<(message: EditorMessage) => void>();
  const controller = createPreviewController({
    post,
    schedule: timer.schedule,
    ...(pauseMs !== undefined && { pauseMs }),
    ...(hiddenWord && { hiddenWord }),
  });
  return { timer, post, controller };
}

describe('createPreviewController', () => {
  it('pauses 120 ms before it sends the overlay, with the protocol version', () => {
    expect(DRAFT_PAUSE_MS).toBe(120);
    const { timer, post, controller } = setup();
    controller.setEnvelope({
      documents: { 'blog/x': { title: 'T' } },
      media: {},
    });
    expect(timer.queued.map((item) => item.ms)).toStrictEqual([120]);
    expect(post).not.toHaveBeenCalled();
    timer.fire();
    expect(post).toHaveBeenCalledExactlyOnceWith({
      type: 'preview:draft',
      protocol: PROTOCOL_VERSION,
      documents: { 'blog/x': { title: 'T' } },
      media: {},
      draftId: 1,
    });
  });

  it('uses a pause that depends on the page path, set by the last ready', () => {
    const timer = fakeTimer();
    const post = vi.fn<(message: EditorMessage) => void>();
    const controller = createPreviewController({
      post,
      schedule: timer.schedule,
      pauseMs: (path) => (path === '/marked' ? 1000 : 120),
    });
    // Before any ready the path is empty, so the function answers its default.
    controller.setEnvelope({ documents: {}, media: {} });
    expect(timer.queued.at(-1)?.ms).toBe(120);
    controller.handle({
      type: 'preview:ready',
      path: '/marked',
      protocol: PROTOCOL_VERSION,
    });
    expect(timer.queued.at(-1)?.ms).toBe(1000);
    controller.handle({
      type: 'preview:ready',
      path: '/blog',
      protocol: PROTOCOL_VERSION,
    });
    expect(timer.queued.at(-1)?.ms).toBe(120);
  });

  it('sends only the newest envelope of a run of changes (newest wins)', () => {
    const { timer, post, controller } = setup(50);
    controller.setEnvelope({ documents: { a: 1 }, media: {} });
    controller.setEnvelope({ documents: { a: 2 }, media: {} });
    expect(timer.queued.map((item) => item.cancelled)).toStrictEqual([
      true,
      false,
    ]);
    timer.fire();
    expect(post).toHaveBeenCalledOnce();
    expect(post.mock.calls[0]?.[0]).toMatchObject({
      type: 'preview:draft',
      documents: { a: 2 },
    });
  });

  it('sends a copy, so a later change to the envelope object does not reach the frame', () => {
    const { timer, post, controller } = setup();
    const documents: Record<string, unknown> = { a: 1 };
    controller.setEnvelope({ documents, media: {} });
    documents.b = 2;
    timer.fire();
    expect(post.mock.calls[0]?.[0]).toMatchObject({
      type: 'preview:draft',
      documents: { a: 1 },
    });
  });

  it('sends the envelope again after a ready, so the page learns its documents', () => {
    const { timer, post, controller } = setup();
    controller.setEnvelope({ documents: {}, media: {} });
    timer.fire();
    expect(post).toHaveBeenCalledOnce();
    expect(
      controller.handle({
        type: 'preview:ready',
        path: '/blog',
        protocol: PROTOCOL_VERSION,
      }),
    ).toStrictEqual({ kind: 'ready', path: '/blog' });
    timer.fire();
    expect(post).toHaveBeenCalledTimes(3);
    expect(post).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'preview:draft' }),
    );
  });

  it('reports an address with no page, and sends it no edit-clicks state', () => {
    const { post, controller } = setup();
    expect(
      controller.handle({ type: 'preview:missing', path: '/blgo' }),
    ).toStrictEqual({ kind: 'missing', path: '/blgo' });
    controller.setEditClicks(true);
    expect(post).not.toHaveBeenCalled();
  });

  it.each([
    [{ message: 'boom' }, 'boom'],
    [{}, ''],
  ])('reports a page that threw while loading, with %j', (extra, message) => {
    const { post, controller } = setup();
    expect(
      controller.handle({ type: 'preview:failed', path: '/blog', ...extra }),
    ).toStrictEqual({ kind: 'broken', path: '/blog', message });
    controller.setEditClicks(true);
    expect(post).not.toHaveBeenCalled();
  });

  it('sends nothing to a page whose protocol does not match, and says so', () => {
    const { timer, post, controller } = setup();
    controller.setEnvelope({ documents: {}, media: {} });
    expect(
      controller.handle({ type: 'preview:ready', path: '/blog', protocol: 1 }),
    ).toStrictEqual({ kind: 'mismatch', path: '/blog', newer: false });
    timer.fire();
    controller.setEnvelope({ documents: { a: 1 }, media: {} });
    timer.fire();
    expect(post).not.toHaveBeenCalled();
  });

  it('says that a page of a later protocol is newer', () => {
    const { controller } = setup();
    expect(
      controller.handle({
        type: 'preview:ready',
        path: '/blog',
        protocol: PROTOCOL_VERSION + 1,
      }),
    ).toStrictEqual({ kind: 'mismatch', path: '/blog', newer: true });
  });

  it('numbers each draft from a counter, and an answer to an older draft is not current', () => {
    const { timer, post, controller } = setup();
    controller.setEnvelope({ documents: { a: 1 }, media: {} });
    timer.fire();
    controller.setEnvelope({ documents: { a: 2 }, media: {} });
    timer.fire();
    expect(
      post.mock.calls.map(([message]) =>
        message?.type === 'preview:draft' ? message.draftId : undefined,
      ),
    ).toStrictEqual([1, 2]);
    const older = controller.handle({
      type: 'preview:rendered',
      path: '/blog',
      documents: [],
      limits: [],
      renderMs: 1,
      draftId: 1,
    });
    const newest = controller.handle({
      type: 'preview:rendered',
      path: '/blog',
      documents: [],
      limits: [],
      renderMs: 1,
      draftId: 2,
    });
    expect(older).toMatchObject({ kind: 'rendered', current: false });
    expect(newest).toMatchObject({ kind: 'rendered', current: true });
  });

  it('an answer without an id, from a bundle built before ids, is current', () => {
    const { controller } = setup();
    expect(
      controller.handle({
        type: 'preview:error',
        path: '/blog',
        status: 500,
        message: 'x',
      }),
    ).toMatchObject({ kind: 'failed', current: true });
  });

  it('an answer without an id is current while a draft is outstanding, from a bundle built before ids', () => {
    const { timer, controller } = setup();
    controller.setEnvelope({ documents: { a: 1 }, media: {} });
    timer.fire();
    expect(
      controller.handle({
        type: 'preview:rendered',
        path: '/blog',
        documents: [],
        limits: [],
        renderMs: 1,
      }),
    ).toMatchObject({ kind: 'rendered', current: true });
  });

  it('after a ready, an answer to a draft sent before it is not current', () => {
    const { timer, post, controller } = setup();
    controller.setEnvelope({ documents: { a: 1 }, media: {} });
    timer.fire();
    expect(post).toHaveBeenCalledOnce();
    controller.handle({
      type: 'preview:ready',
      path: '/shop',
      protocol: PROTOCOL_VERSION,
    });
    expect(
      controller.handle({
        type: 'preview:rendered',
        path: '/blog',
        documents: [],
        limits: [],
        renderMs: 1,
        draftId: 1,
      }),
    ).toMatchObject({ kind: 'rendered', current: false });
  });

  it('reads a render: its page, its documents without a non-string entry, and its time', () => {
    const { controller } = setup();
    expect(
      controller.handle({
        type: 'preview:rendered',
        path: '/blog',
        documents: ['blog/a', 7, 'authors/b'],
        limits: [],
        renderMs: 12,
      }),
    ).toStrictEqual({
      kind: 'rendered',
      path: '/blog',
      documents: ['blog/a', 'authors/b'],
      collections: [],
      limits: [],
      placeholders: [],
      renderMs: 12,
      current: true,
    });
  });

  it('reads the own document and the named entries of a render, and drops an own document whose rule it does not know', () => {
    const { controller } = setup();
    const base = {
      type: 'preview:rendered' as const,
      path: '/producto/x',
      documents: ['products/x', 'products/y'],
      limits: [],
      renderMs: 3,
      named: ['products/x', 'products/y'],
    };
    expect(
      controller.handle({
        ...base,
        own: { document: 'products/x', rule: 'props' },
      }),
    ).toStrictEqual({
      kind: 'rendered',
      path: '/producto/x',
      documents: ['products/x', 'products/y'],
      collections: [],
      limits: [],
      placeholders: [],
      renderMs: 3,
      own: { document: 'products/x', rule: 'props' },
      named: ['products/x', 'products/y'],
      current: true,
    });
    expect(
      controller.handle({
        ...base,
        own: { document: 'products/x', rule: 'later' },
      }),
    ).toStrictEqual({
      kind: 'rendered',
      path: '/producto/x',
      documents: ['products/x', 'products/y'],
      collections: [],
      limits: [],
      placeholders: [],
      renderMs: 3,
      named: ['products/x', 'products/y'],
      current: true,
    });
  });

  it('reads the collections a render read whole, and none from a bundle that names none', () => {
    const { controller } = setup();
    expect(
      controller.handle({
        type: 'preview:rendered',
        path: '/blog',
        documents: ['post/a', 'post/b'],
        collections: ['post'],
        limits: [],
        renderMs: 1,
      }),
    ).toStrictEqual({
      kind: 'rendered',
      path: '/blog',
      documents: ['post/a', 'post/b'],
      collections: ['post'],
      limits: [],
      placeholders: [],
      renderMs: 1,
      current: true,
    });
    expect(
      controller.handle({
        type: 'preview:rendered',
        path: '/blog',
        documents: [],
        limits: [],
        renderMs: 1,
      }),
    ).toMatchObject({ kind: 'rendered', collections: [] });
  });

  it('reads the draft of a render and of a probe answer, and no draft from a message that has none', () => {
    const { controller } = setup();
    expect(
      controller.handle({
        type: 'preview:shown',
        path: '/blog',
        documents: {},
        complete: true,
        draftId: 3,
      }),
    ).toStrictEqual({
      kind: 'shown',
      path: '/blog',
      documents: {},
      complete: true,
      draftId: 3,
    });
    expect(
      controller.handle({
        type: 'preview:shown',
        path: '/blog',
        documents: {},
        complete: true,
      }),
    ).toStrictEqual({
      kind: 'shown',
      path: '/blog',
      documents: {},
      complete: true,
    });
    expect(
      controller.handle({
        type: 'preview:rendered',
        path: '/blog',
        documents: [],
        limits: [],
        renderMs: 1,
        draftId: 5,
      }),
    ).toMatchObject({ kind: 'rendered', draftId: 5 });
  });

  it('reads the src of each placeholder of a render, and none from a bundle that sends no placeholders', () => {
    const { controller } = setup();
    expect(
      controller.handle({
        type: 'preview:rendered',
        path: '/blog',
        documents: ['blog/a'],
        limits: ['image-placeholder'],
        placeholders: [{ src: '/images/x.png' }, { src: '' }],
        renderMs: 3,
      }),
    ).toStrictEqual({
      kind: 'rendered',
      path: '/blog',
      documents: ['blog/a'],
      collections: [],
      limits: ['image-placeholder'],
      placeholders: ['/images/x.png', ''],
      renderMs: 3,
      current: true,
    });
    expect(
      controller.handle({
        type: 'preview:rendered',
        path: '/blog',
        documents: ['blog/a'],
        limits: ['image-placeholder'],
        renderMs: 3,
      }),
    ).toMatchObject({ kind: 'rendered', placeholders: [] });
  });

  it('passes the limits of a render on, so that the shell can say a placeholder was used', () => {
    const { controller } = setup();
    expect(
      controller.handle({
        type: 'preview:rendered',
        path: '/blog',
        documents: [],
        limits: ['image-placeholder'],
        renderMs: 3,
      }),
    ).toStrictEqual({
      kind: 'rendered',
      path: '/blog',
      documents: [],
      collections: [],
      limits: ['image-placeholder'],
      placeholders: [],
      renderMs: 3,
      current: true,
    });
  });

  it('reads an error answer: its status and its message', () => {
    const { controller } = setup();
    expect(
      controller.handle({
        type: 'preview:error',
        path: '/blog',
        status: 503,
        message: 'down',
      }),
    ).toStrictEqual({
      kind: 'failed',
      path: '/blog',
      status: 503,
      message: 'down',
      current: true,
    });
  });

  it('reads a 422 answer with the fields it names', () => {
    const { controller } = setup();
    const errors = [{ key: 'blog/a', path: ['title'], message: 'Too short' }];
    expect(
      controller.handle({
        type: 'preview:error',
        path: '/blog',
        status: 422,
        message: 'Unsaved changes do not fit the schema',
        errors,
      }),
    ).toStrictEqual({
      kind: 'failed',
      path: '/blog',
      status: 422,
      message: 'Unsaved changes do not fit the schema',
      errors,
      current: true,
    });
  });

  it('returns nothing for a message that is not the protocol', () => {
    const { timer, controller } = setup();
    expect(controller.handle(undefined)).toBeUndefined();
    expect(controller.handle({ type: 'other', path: '/' })).toBeUndefined();
    expect(controller.handle({ type: 'preview:ready' })).toBeUndefined();
    expect(timer.queued).toStrictEqual([]);
  });

  it('sends edit-clicks after each ready when click-to-field is on, and not after a mismatch', () => {
    const timer = fakeTimer();
    const post = vi.fn<(message: EditorMessage) => void>();
    const controller = createPreviewController({
      post,
      schedule: timer.schedule,
      editClicks: true,
    });
    controller.handle({
      type: 'preview:ready',
      path: '/blog',
      protocol: PROTOCOL_VERSION,
    });
    expect(post).toHaveBeenCalledExactlyOnceWith({
      type: 'preview:edit-clicks',
      on: true,
    });
    controller.handle({
      type: 'preview:ready',
      path: '/blog',
      protocol: PROTOCOL_VERSION,
    });
    expect(post).toHaveBeenCalledTimes(2);
    controller.handle({
      type: 'preview:ready',
      path: '/blog',
      protocol: 1,
    });
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('sends edit-clicks off after a ready while click-to-field is off', () => {
    const { post, controller } = setup();
    controller.handle({
      type: 'preview:ready',
      path: '/blog',
      protocol: PROTOCOL_VERSION,
    });
    expect(post).toHaveBeenCalledExactlyOnceWith({
      type: 'preview:edit-clicks',
      on: false,
    });
  });

  it('turns edit-clicks on and off at once only after a matching ready', () => {
    const timer = fakeTimer();
    const post = vi.fn<(message: EditorMessage) => void>();
    const controller = createPreviewController({
      post,
      schedule: timer.schedule,
    });
    controller.setEditClicks(true);
    expect(post).not.toHaveBeenCalled();
    controller.handle({
      type: 'preview:ready',
      path: '/blog',
      protocol: PROTOCOL_VERSION,
    });
    expect(post).toHaveBeenCalledExactlyOnceWith({
      type: 'preview:edit-clicks',
      on: true,
    });
    controller.setEditClicks(false);
    expect(post).toHaveBeenLastCalledWith({
      type: 'preview:edit-clicks',
      on: false,
    });
    controller.handle({ type: 'preview:ready', path: '/blog', protocol: 1 });
    controller.setEditClicks(true);
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('turns a click, a scroll answer and a shown answer into events', () => {
    const { controller } = setup();
    expect(
      controller.handle({
        type: 'preview:click',
        document: 'blog/a',
        path: ['title'],
        text: 'Title',
        tag: 'H1',
        x: 4,
        y: 5,
        target: 'text',
        offset: 2,
        mark: 'blog/a#title',
        near: [{ mark: 'pages/home#hero' }],
        others: [[{ document: 'pages/home', path: ['list'] }]],
        href: '../about',
      }),
    ).toStrictEqual({
      kind: 'click',
      document: 'blog/a',
      path: ['title'],
      text: 'Title',
      tag: 'H1',
      x: 4,
      y: 5,
      target: 'text',
      offset: 2,
      mark: 'blog/a#title',
      near: [{ mark: 'pages/home#hero' }],
      others: [[{ document: 'pages/home', path: ['list'] }]],
      href: '../about',
    });
    const unlocated = {
      text: 'Read More',
      tag: 'A',
      x: 0,
      y: 0,
      target: 'other',
    } as const;
    expect(
      controller.handle({ type: 'preview:click', ...unlocated }),
    ).toStrictEqual({ kind: 'click', ...unlocated });
    // The whole text of a link or a button, and the same on a hover.
    expect(
      controller.handle({
        type: 'preview:click',
        ...unlocated,
        target: 'text',
        whole: true,
      }),
    ).toStrictEqual({
      kind: 'click',
      ...unlocated,
      target: 'text',
      whole: true,
    });
    expect(
      controller.handle({
        type: 'preview:hover',
        document: 'blog/a',
        path: ['body'],
        text: 'Read More',
        target: 'text',
        whole: true,
      }),
    ).toStrictEqual({
      kind: 'hover',
      document: 'blog/a',
      path: ['body'],
      text: 'Read More',
      target: 'text',
      whole: true,
    });
    const typed = { type: 'preview:key', mod: true, shift: false, alt: false };
    expect(controller.handle({ ...typed, key: 's' })).toStrictEqual({
      kind: 'shortcut',
      shortcut: 'save',
    });
    expect(controller.handle({ ...typed, key: '\\' })).toStrictEqual({
      kind: 'shortcut',
      shortcut: 'panel',
    });
    expect(controller.handle({ ...typed, key: 'a' })).toBeUndefined();
    expect(
      controller.handle({ ...typed, key: 's', shift: true }),
    ).toBeUndefined();
    expect(
      controller.handle({
        type: 'preview:scroll-result',
        requestId: 3,
        found: 'hidden',
      }),
    ).toStrictEqual({ kind: 'scroll-result', requestId: 3, found: 'hidden' });
    expect(
      controller.handle({
        type: 'preview:shown',
        path: '/blog',
        documents: { 'blog/a': { body: [['title']], head: [] } },
        complete: true,
      }),
    ).toStrictEqual({
      kind: 'shown',
      path: '/blog',
      documents: { 'blog/a': { body: [['title']], head: [] } },
      complete: true,
    });
  });

  it('numbers scroll requests from one counter and copies each path', () => {
    const { post, controller } = setup();
    const path = ['items', 0];
    expect(controller.scrollTo('blog/a', path)).toBe(1);
    path.push('title');
    expect(controller.scrollTo('blog/b', [])).toBe(2);
    expect(post.mock.calls.map(([message]) => message)).toStrictEqual([
      {
        type: 'preview:scroll-to',
        requestId: 1,
        document: 'blog/a',
        path: ['items', 0],
      },
      {
        type: 'preview:scroll-to',
        requestId: 2,
        document: 'blog/b',
        path: [],
      },
    ]);
  });

  it('sends what a scroll request asks besides the field', () => {
    const { post, controller } = setup();
    controller.scrollTo('blog/a', ['title'], { ifAway: true });
    expect(post.mock.calls.map(([message]) => message)).toStrictEqual([
      {
        type: 'preview:scroll-to',
        requestId: 1,
        document: 'blog/a',
        path: ['title'],
        ifAway: true,
      },
    ]);
  });

  it('sends no scroll request to a page whose protocol does not match', () => {
    const { post, controller } = setup();
    controller.handle({ type: 'preview:ready', path: '/blog', protocol: 1 });
    expect(controller.scrollTo('blog/a', ['title'])).toBeUndefined();
    expect(post).not.toHaveBeenCalled();
  });
});

describe('the probe options a page reported', () => {
  const options = { exclude: { 'blog/a': [['tags', 0]] } };
  const ready = (path: string) => ({
    type: 'preview:ready',
    path,
    protocol: PROTOCOL_VERSION,
  });
  const shown = (path: string, extra: object = {}) => ({
    type: 'preview:shown',
    path,
    documents: {},
    complete: true,
    ...extra,
  });

  const content = () => ({
    'blog/a': { tags: ['one', 'two'] },
    'pages/b': { title: 'B' },
  });

  /** A controller whose page `/blog` reported `found` for the first draft. */
  function reported(found: object = options) {
    const timer = fakeTimer();
    const post = vi.fn<(message: EditorMessage) => void>();
    let bundle = 'one';
    const controller = createPreviewController({
      post,
      schedule: timer.schedule,
      bundleId: () => bundle,
    });
    const edit = (documents: Record<string, unknown>) => {
      controller.setEnvelope({ documents, media: {} });
      timer.fire();
    };
    controller.handle(ready('/blog'));
    edit(content());
    controller.handle(shown('/blog', { options: found, draftId: 1 }));
    /** What one ready and the draft after it post. */
    const reload = (path: string) => {
      post.mockClear();
      controller.handle(ready(path));
      timer.fire();
      return post.mock.calls.map(([message]) => message);
    };
    return {
      controller,
      post,
      timer,
      edit,
      reload,
      posted: () => post.mock.calls.map(([message]) => message),
      rebuild: () => {
        bundle = 'two';
      },
    };
  }

  const types = (messages: EditorMessage[]) =>
    messages.map((message) => message.type);
  const without = ['preview:edit-clicks', 'preview:draft'];

  it('sends them back once after the ready of that page, before the draft', () => {
    const { reload } = reported();
    const messages = reload('/blog');
    expect(types(messages)).toStrictEqual([
      'preview:edit-clicks',
      'preview:probe-options',
      'preview:draft',
    ]);
    expect(messages[1]).toStrictEqual({
      type: 'preview:probe-options',
      options,
    });
  });

  it('sends none to another page', () => {
    const { reload } = reported();
    expect(types(reload('/faq'))).toStrictEqual(without);
  });

  it('sends none to the same page of another bundle', () => {
    const { reload, rebuild } = reported();
    rebuild();
    expect(types(reload('/blog'))).toStrictEqual(without);
  });

  it('drops them when a later answer of the page has none', () => {
    const { controller, reload } = reported();
    controller.handle(shown('/blog'));
    expect(types(reload('/blog'))).toStrictEqual(without);
  });

  it('keeps them when a probe of the page failed', () => {
    const { controller, reload } = reported();
    controller.handle(shown('/blog', { complete: false }));
    expect(types(reload('/blog'))).toContain('preview:probe-options');
  });

  it('keeps an answer of the old page for the bundle that page came from', () => {
    const { controller, reload, rebuild } = reported();
    rebuild();
    // The editor knows the new bundle, and the page of the old one still answers.
    controller.handle(shown('/blog', { options, draftId: 1 }));
    expect(types(reload('/blog'))).toStrictEqual(without);
  });

  const sent = (messages: EditorMessage[]) =>
    messages.find((message) => message.type === 'preview:probe-options');

  it('sends no list while an edit waits between the ready and the first draft', () => {
    const { controller, post, posted, timer } = reported();
    post.mockClear();
    controller.handle(ready('/blog'));
    expect(types(posted())).toStrictEqual(['preview:edit-clicks']);
    controller.setEnvelope({
      documents: { ...content(), 'pages/b': { title: 'Edited' } },
      media: {},
    });
    timer.fire();
    expect(types(posted())).toStrictEqual([
      'preview:edit-clicks',
      'preview:draft',
    ]);
  });

  it('sends only the data-file option while an edit waits between the ready and the first draft', () => {
    const { controller, post, posted, timer } = reported({
      json: false,
      ...options,
    });
    post.mockClear();
    controller.handle(ready('/blog'));
    controller.setEnvelope({
      documents: { ...content(), 'pages/b': { title: 'Edited' } },
      media: {},
    });
    timer.fire();
    expect(sent(posted())).toStrictEqual({
      type: 'preview:probe-options',
      options: { json: false },
    });
  });

  it('sends them once per ready, not again with a later draft', () => {
    const { edit, post, posted, reload } = reported();
    reload('/blog');
    post.mockClear();
    edit(content());
    expect(types(posted())).toStrictEqual(['preview:draft']);
  });

  it('sends the list again when a new envelope holds equal documents', () => {
    const { edit, reload } = reported();
    reload('/blog');
    edit(content());
    expect(sent(reload('/blog'))).toStrictEqual({
      type: 'preview:probe-options',
      options,
    });
  });

  it('sends no list after a list changed while the frame was on another page', () => {
    const { edit, reload } = reported();
    reload('/faq');
    edit({ ...content(), 'blog/a': { tags: ['two', 'one'] } });
    expect(types(reload('/blog'))).toStrictEqual(without);
  });

  it('sends no list after a change in another document than the listed fields', () => {
    const { edit, reload } = reported();
    edit({ ...content(), 'pages/b': { title: 'Other' } });
    expect(types(reload('/blog'))).toStrictEqual(without);
  });

  it('sends no list when a change still waits to be sent', () => {
    const { controller, reload } = reported();
    controller.setEnvelope({ documents: {}, media: {} });
    controller.handle(shown('/blog', { options, draftId: 1 }));
    expect(types(reload('/blog'))).toStrictEqual(without);
  });

  it('keeps data files left alone when the list no longer holds', () => {
    const { edit, reload } = reported({ json: false, ...options });
    edit({});
    expect(sent(reload('/blog'))).toStrictEqual({
      type: 'preview:probe-options',
      options: { json: false },
    });
  });

  it('keeps no list from an answer to an older draft', () => {
    const { controller, edit, reload } = reported();
    edit(content());
    controller.handle(shown('/blog', { options, draftId: 1 }));
    expect(types(reload('/blog'))).toStrictEqual(without);
  });

  it('keeps no list from an answer that names no draft, also before the first one', () => {
    const { controller, reload } = reported();
    controller.handle(shown('/blog', { options }));
    expect(types(reload('/blog'))).toStrictEqual(without);
    controller.handle(ready('/blog'));
    controller.handle(shown('/blog', { options }));
    expect(types(reload('/blog'))).toStrictEqual(without);
  });
});

describe('the media of the envelope', () => {
  it('sends the media as a copy, taken when the envelope is set', () => {
    const { timer, post, controller } = setup();
    const media: Record<
      string,
      { url: string; width: number; height: number; format: string }
    > = {
      '/img/a.png': { url: '/img/a.png', width: 2, height: 3, format: 'png' },
    };
    controller.setEnvelope({ documents: {}, media });
    media['/img/b.png'] = {
      url: '/img/b.png',
      width: 1,
      height: 1,
      format: 'png',
    };
    timer.fire();
    expect(post.mock.calls[0]?.[0]).toMatchObject({
      type: 'preview:draft',
      media: {
        '/img/a.png': { url: '/img/a.png', width: 2, height: 3, format: 'png' },
      },
    });
  });
});

describe('resend', () => {
  it('sends the draft again at once with a new id, and not while a send already waits', () => {
    const post = vi.fn();
    const timers: (() => void)[] = [];
    const controller = createPreviewController({
      post,
      schedule: (run) => {
        timers.push(run);
        return () => undefined;
      },
    });
    controller.setEnvelope({ documents: { 'blog/a': {} }, media: {} });
    controller.resend();
    expect(post).not.toHaveBeenCalled();
    timers[0]?.();
    controller.resend();
    expect(post.mock.calls.map(([message]) => message.draftId)).toStrictEqual([
      1, 2,
    ]);
  });
});

describe('createPreviewController: highlight', () => {
  const ready = {
    type: 'preview:ready',
    path: '/a',
    protocol: PROTOCOL_VERSION,
  };
  const editing = {
    type: 'preview:highlight',
    kind: 'editing',
    document: 'blog/x',
    path: ['title'],
  };
  /** The highlight messages posted so far. */
  const posted = (post: ReturnType<typeof setup>['post']) =>
    post.mock.calls
      .map(([message]) => message)
      .filter((message) => message.type === 'preview:highlight');

  it('marks the field in the ready page, and clears the mark with no path', () => {
    const { post, controller } = setup();
    controller.handle(ready);
    controller.highlight('blog/x', ['title']);
    controller.highlight('blog/x');
    expect(posted(post)).toStrictEqual([
      editing,
      { type: 'preview:highlight', kind: 'none' },
    ]);
  });

  it('tells a page that loads again which field is marked, and nothing once the mark is cleared', () => {
    const { post, controller } = setup();
    controller.highlight('blog/x', ['title']);
    expect(post).not.toHaveBeenCalled();
    controller.handle(ready);
    expect(posted(post)).toStrictEqual([editing]);
    controller.highlight('blog/x');
    post.mockClear();
    controller.handle(ready);
    expect(posted(post)).toStrictEqual([]);
  });

  it('sends the tag of the marked field, and a tag is sent with the mark when a page loads again', () => {
    const { post, controller } = setup();
    controller.handle(ready);
    controller.highlight('blog/x', ['title'], 'Ancla: por-que');
    controller.highlight('blog/x', ['title'], 'Ancla: por-qué');
    expect(posted(post)).toStrictEqual([
      { ...editing, tag: 'Ancla: por-que' },
      { ...editing, tag: 'Ancla: por-qué' },
    ]);
    controller.handle({ ...ready, path: '/b' });
    expect(posted(post).at(-1)).toStrictEqual({
      ...editing,
      tag: 'Ancla: por-qué',
    });
  });

  it('sends the word for a hidden field with each tag, in the language shown', () => {
    let word = 'oculto';
    const { post, controller } = setup(undefined, () => word);
    controller.handle(ready);
    controller.highlight('blog/x', ['title'], 'Ancla');
    word = 'hidden';
    controller.highlight('blog/x', ['title'], 'Ancla');
    controller.highlight('blog/x', ['title']);
    expect(posted(post)).toStrictEqual([
      { ...editing, tag: 'Ancla', hidden: 'oculto' },
      { ...editing, tag: 'Ancla', hidden: 'hidden' },
      editing,
    ]);
  });

  it('asks a ready page for the answers of a document, and again each time a page loads', () => {
    const { post, controller } = setup();
    const asks = () =>
      post.mock.calls.flatMap(([message]) =>
        message.type === 'preview:fields' ? [message.document] : [],
      );
    controller.showFields('blog/x');
    expect(asks()).toEqual([]);
    controller.handle(ready);
    expect(asks()).toEqual(['blog/x']);
    controller.showFields('blog/y');
    expect(asks()).toEqual(['blog/x', 'blog/y']);
    controller.handle(ready);
    expect(asks()).toEqual(['blog/x', 'blog/y', 'blog/y']);
    controller.handle({ ...ready, protocol: PROTOCOL_VERSION + 1 });
    controller.showFields('blog/z');
    expect(asks()).toEqual(['blog/x', 'blog/y', 'blog/y']);
  });

  it('asks a page for no answers until a document is open', () => {
    const { post, controller } = setup();
    controller.handle(ready);
    expect(post.mock.calls.map(([message]) => message.type)).not.toContain(
      'preview:fields',
    );
  });

  it.each([
    ['yes', undefined, 'yes'],
    ['no', undefined, 'no'],
    ['hidden', undefined, 'hidden'],
    ['hidden', true, 'size'],
  ])('reads the answer %s with size %s as %s', (found, size, expected) => {
    const { controller } = setup();
    expect(
      controller.handle({
        type: 'preview:scroll-result',
        requestId: 1,
        found,
        ...(size && { size }),
      }),
    ).toStrictEqual({ kind: 'scroll-result', requestId: 1, found: expected });
  });

  it('sends the chosen document with the mark', () => {
    const { post, controller } = setup();
    controller.handle(ready);
    post.mockClear();
    controller.highlight('blog/x', ['title'], 'Author: Ann', 'authors/ann');
    expect(post.mock.calls.map(([message]) => message)).toStrictEqual([
      { ...editing, tag: 'Author: Ann', chosen: 'authors/ann' },
    ]);
  });

  it('sends a field with no tag without the tag key', () => {
    const { post, controller } = setup();
    controller.handle(ready);
    controller.highlight('blog/x', ['title'], undefined);
    expect(posted(post)).toStrictEqual([editing]);
    expect(Object.hasOwn(posted(post)[0] ?? {}, 'tag')).toBe(false);
  });

  it('sends nothing to a page of another protocol', () => {
    const { post, controller } = setup();
    controller.handle({ ...ready, protocol: PROTOCOL_VERSION + 1 });
    controller.highlight('blog/x', ['title']);
    expect(post).not.toHaveBeenCalled();
  });
});

describe('createPreviewController: a moved item', () => {
  const ready = {
    type: 'preview:ready',
    path: '/a',
    protocol: PROTOCOL_VERSION,
  };
  const sent = (post: ReturnType<typeof setup>['post']) =>
    post.mock.calls.map(([message]) => message);

  it('tells the page just before the draft that applies the move, once', () => {
    const { post, controller, timer } = setup();
    controller.handle(ready);
    post.mockClear();
    controller.moved('blog/x', ['list', 1], ['list', 0]);
    expect(post).not.toHaveBeenCalled();
    controller.setEnvelope({
      documents: { 'blog/x': { data: {} } },
      media: {},
    });
    timer.fire();
    const [first, second] = sent(post);
    expect(first).toStrictEqual({
      type: 'preview:highlight',
      kind: 'moved',
      document: 'blog/x',
      path: ['list', 1],
      from: ['list', 0],
      draftId: (second as { draftId: number }).draftId,
    });
    expect(second?.type).toBe('preview:draft');
    post.mockClear();
    controller.setEnvelope({
      documents: { 'blog/x': { data: { a: 1 } } },
      media: {},
    });
    timer.fire();
    expect(sent(post).map(({ type }) => type)).toStrictEqual(['preview:draft']);
  });

  it('tells every move made in one pause, in order, before the draft that applies them', () => {
    const { post, controller, timer } = setup();
    controller.handle(ready);
    post.mockClear();
    controller.moved('blog/x', ['list', 1], ['list', 0]);
    controller.moved('blog/x', ['list', 2], ['list', 1]);
    controller.setEnvelope({
      documents: { 'blog/x': { data: {} } },
      media: {},
    });
    timer.fire();
    const messages = sent(post);
    const { draftId } = messages.at(-1) as { draftId: number };
    const told = {
      type: 'preview:highlight',
      kind: 'moved',
      document: 'blog/x',
      draftId,
    };
    expect(messages.slice(0, -1)).toStrictEqual([
      { ...told, path: ['list', 1], from: ['list', 0] },
      { ...told, path: ['list', 2], from: ['list', 1] },
    ]);
    expect(messages.at(-1)?.type).toBe('preview:draft');
  });

  it('forgets a move when the page loads again', () => {
    const { post, controller, timer } = setup();
    controller.handle(ready);
    controller.moved('blog/x', ['list', 1], ['list', 0]);
    post.mockClear();
    controller.handle(ready);
    controller.setEnvelope({
      documents: { 'blog/x': { data: {} } },
      media: {},
    });
    timer.fire();
    expect(
      sent(post).filter(({ type }) => type === 'preview:highlight'),
    ).toStrictEqual([]);
  });
});

describe('createPreviewController: the name for a resting pointer', () => {
  const ready = {
    type: 'preview:ready',
    path: '/a',
    protocol: PROTOCOL_VERSION,
  };
  const names = (post: ReturnType<typeof setup>['post']) =>
    post.mock.calls
      .map(([message]) => message)
      .filter((message) => message.type === 'preview:hover-name');

  it('passes on the question of the page, with its text and mark, and sends nothing for it', () => {
    const { post, controller } = setup();
    const path = ['links', 0, 'name'];
    const found = controller.handle({
      type: 'preview:hover',
      document: 'blog/x',
      path,
      text: 'Home',
      target: 'text',
      mark: 'blog/x',
      tag: 'A',
    });
    expect(found).toStrictEqual({
      kind: 'hover',
      document: 'blog/x',
      path,
      text: 'Home',
      target: 'text',
      mark: 'blog/x',
    });
    expect((found as { path: unknown }).path).not.toBe(path);
    expect(
      controller.handle({
        type: 'preview:hover',
        document: 'blog/x',
        path: ['title'],
      }),
    ).toStrictEqual({ kind: 'hover', document: 'blog/x', path: ['title'] });
    expect(post).not.toHaveBeenCalled();
  });

  it('answers a ready page with the name of the field', () => {
    const { post, controller } = setup();
    controller.nameHover('blog/x', ['title'], 'Title');
    expect(post).not.toHaveBeenCalled();
    controller.handle(ready);
    controller.nameHover('blog/x', ['title'], 'Title');
    expect(names(post)).toStrictEqual([
      {
        type: 'preview:hover-name',
        document: 'blog/x',
        path: ['title'],
        name: 'Title',
      },
    ]);
  });

  it('sends nothing to a page of another protocol', () => {
    const { post, controller } = setup();
    controller.handle({ ...ready, protocol: PROTOCOL_VERSION + 1 });
    controller.nameHover('blog/x', ['title'], 'Title');
    expect(names(post)).toStrictEqual([]);
  });

  it('does not name the field being edited, and names it again once the edit ends', () => {
    const { post, controller } = setup();
    controller.handle(ready);
    controller.highlight('blog/x', ['title']);
    controller.nameHover('blog/x', ['title'], 'Title');
    expect(names(post)).toStrictEqual([]);
    controller.nameHover('blog/y', ['title'], 'Title');
    controller.nameHover('blog/x', ['other'], 'Other');
    expect(names(post)).toHaveLength(2);
    controller.highlight('blog/x');
    controller.nameHover('blog/x', ['title'], 'Title');
    expect(names(post)).toHaveLength(3);
  });
});
