import { describe, expect, it, vi } from 'vitest';
import { createOverlayContext, runWithOverlay } from './context.ts';
import { createMarkdownRenderer, loggedConfigLoad } from './markdown.ts';

const fakeRenderer = () => ({
  render: vi.fn(async (body: string) => ({
    code: `<p>${body}</p>`,
    metadata: {
      headings: [{ depth: 1, slug: 'a', text: 'A' }],
      frontmatter: { added: true },
    },
  })),
});

describe('createMarkdownRenderer', () => {
  it('renders the draft body with the frontmatter and returns what render() of Astro returns', async () => {
    const renderer = fakeRenderer();
    const create = vi.fn(async () => renderer) as never;
    const render = createMarkdownRenderer(
      () => ({ gfm: false }),
      undefined,
      create,
    );
    const result = await render({ body: 'Hello', data: { title: 'T' } });
    expect(renderer.render).toHaveBeenCalledWith('Hello', {
      frontmatter: { title: 'T' },
    });
    expect(result.headings).toEqual([{ depth: 1, slug: 'a', text: 'A' }]);
    expect(result.remarkPluginFrontmatter).toEqual({ added: true });
    expect(typeof result.Content).toBe('function');
  });

  it('builds the processor once, on first use, from the markdown config of the site', async () => {
    const create = vi.fn(async () => fakeRenderer()) as never;
    const options = { gfm: true };
    const render = createMarkdownRenderer(() => options, undefined, create);
    expect(create).not.toHaveBeenCalled();
    await render({ body: 'a', data: {} });
    await render({ body: 'b', data: {} });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith(options);
  });

  it('an entry without a body renders empty', async () => {
    const renderer = fakeRenderer();
    const render = createMarkdownRenderer(
      () => undefined,
      undefined,
      (async () => renderer) as never,
    );
    await render({ data: {} });
    expect(renderer.render).toHaveBeenCalledWith('', { frontmatter: {} });
  });
});

describe('code languages', () => {
  const body = '```js\na\n```\n\n```cpp\nb\n```';

  it('renders a fence outside the allowed list as text and adds a code-language limit', async () => {
    const renderer = fakeRenderer();
    const render = createMarkdownRenderer(
      () => undefined,
      () => new Set(['javascript']),
      (async () => renderer) as never,
    );
    const context = createOverlayContext();
    await runWithOverlay(context, () => render({ body, data: {} }));
    expect(renderer.render.mock.calls[0]![0]).toBe(
      '```js\na\n```\n\n```text\nb\n```',
    );
    expect([...context.limits]).toEqual(['code-language:cpp']);
  });

  it('without a list nothing is limited', async () => {
    const renderer = fakeRenderer();
    const render = createMarkdownRenderer(
      () => undefined,
      undefined,
      (async () => renderer) as never,
    );
    const context = createOverlayContext();
    await runWithOverlay(context, () => render({ body, data: {} }));
    expect(renderer.render.mock.calls[0]![0]).toBe(body);
    expect(context.limits.size).toBe(0);
  });

  it('warmUp builds the processor and renders one fence per allowed language', async () => {
    const renderer = fakeRenderer();
    const create = vi.fn(async () => renderer) as never;
    const render = createMarkdownRenderer(
      () => undefined,
      () => new Set(['css', 'javascript']),
      create,
    );
    await render.warmUp();
    expect(renderer.render.mock.calls[0]![0]).toBe(
      '```css\n```\n\n```javascript\n```',
    );
    await render({ body: 'x', data: {} });
    expect(create).toHaveBeenCalledTimes(1);
  });
});

describe('plugin failure', () => {
  const failing = () => ({
    render: vi.fn(async () => Promise.reject(new Error('plugin broke'))),
  });

  it('renders without the plugins and adds markdown-plugins to the limits', async () => {
    const plain = fakeRenderer();
    const create = vi.fn(async (options?: { remarkPlugins?: unknown[] }) =>
      options?.remarkPlugins?.length === 0 ? plain : failing(),
    );
    const render = createMarkdownRenderer(
      () => ({ remarkPlugins: [() => {}] }),
      undefined,
      create as never,
    );
    const context = createOverlayContext();
    const result = await runWithOverlay(context, () =>
      render({ body: 'Hello', data: {} }),
    );
    expect(result.headings).toHaveLength(1);
    expect(plain.render).toHaveBeenCalledWith('Hello', { frontmatter: {} });
    expect(create).toHaveBeenLastCalledWith(
      expect.objectContaining({
        syntaxHighlight: false,
        remarkPlugins: [],
        rehypePlugins: [],
      }),
    );
    expect([...context.limits]).toEqual(['markdown-plugins']);
  });

  it('a processor that could not be built is tried again on the next render', async () => {
    const renderer = fakeRenderer();
    const create = vi
      .fn()
      .mockRejectedValueOnce(new Error('config'))
      .mockResolvedValue(renderer);
    const render = createMarkdownRenderer(
      () => undefined,
      undefined,
      create as never,
    );
    await render({ body: 'a', data: {} });
    const context = createOverlayContext();
    await runWithOverlay(context, () => render({ body: 'b', data: {} }));
    expect(context.limits.size).toBe(0);
  });
});

// The site's markdown config is a dynamic import: the options arrive as a promise, read when the processor is built.
describe('markdown options that load on first use', () => {
  it('reads the options only when the first draft renders, once, and builds the processor with them', async () => {
    const create = vi.fn(async () => fakeRenderer()) as never;
    const options = { gfm: true };
    const load = vi.fn(async () => options);
    const render = createMarkdownRenderer(load, undefined, create);
    expect(load).not.toHaveBeenCalled();
    await render({ body: 'a', data: {} });
    await render({ body: 'b', data: {} });
    expect(load).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith(options);
  });

  it('warmUp reads the options too', async () => {
    const create = vi.fn(async () => fakeRenderer()) as never;
    const load = vi.fn(async () => ({ gfm: false }));
    const render = createMarkdownRenderer(load, undefined, create);
    await render.warmUp();
    expect(load).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith({ gfm: false });
  });

  it('options that fail to load give a plain render with the markdown-plugins limit, then a new try on the next render', async () => {
    const plain = fakeRenderer();
    const full = fakeRenderer();
    const create = vi.fn(async (options?: { remarkPlugins?: unknown[] }) =>
      options?.remarkPlugins?.length === 0 ? plain : full,
    );
    const load = vi
      .fn()
      .mockRejectedValueOnce(new Error('config failed'))
      .mockRejectedValueOnce(new Error('config failed'))
      .mockResolvedValue({ gfm: true });
    const render = createMarkdownRenderer(load, undefined, create as never);
    const first = createOverlayContext();
    await runWithOverlay(first, () => render({ body: 'a', data: {} }));
    expect(plain.render).toHaveBeenCalledWith('a', { frontmatter: {} });
    expect(create).toHaveBeenCalledWith({
      syntaxHighlight: false,
      remarkPlugins: [],
      rehypePlugins: [],
    });
    expect([...first.limits]).toEqual(['markdown-plugins']);
    const second = createOverlayContext();
    await runWithOverlay(second, () => render({ body: 'b', data: {} }));
    expect(full.render).toHaveBeenCalledWith('b', { frontmatter: {} });
    expect(second.limits.size).toBe(0);
  });
});

describe('loggedConfigLoad', () => {
  it('passes a loaded config through and logs nothing', async () => {
    const log = vi.fn();
    const load = loggedConfigLoad(async () => ({ gfm: true }), log);
    expect(await load()).toEqual({ gfm: true });
    expect(log).not.toHaveBeenCalled();
  });

  it('logs the first line of the first failure, once per process, and throws each failure on', async () => {
    const log = vi.fn();
    const errors = [
      new Error('Cannot find package "remark-x"\n    at resolve (file.js:1:1)'),
      new Error('a second failure'),
    ];
    let call = 0;
    const load = loggedConfigLoad(async () => {
      throw errors[call++];
    }, log);
    await expect(load()).rejects.toBe(errors[0]);
    await expect(load()).rejects.toBe(errors[1]);
    expect(log.mock.calls).toEqual([
      [
        '[preview] the site\'s markdown config did not load, so Markdown drafts render without it: Cannot find package "remark-x"',
      ],
    ]);
  });

  it('writes to console.error by default', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const load = loggedConfigLoad(async () => {
      throw new Error('broken config');
    });
    await expect(load()).rejects.toThrow('broken config');
    expect(error).toHaveBeenCalledWith(
      "[preview] the site's markdown config did not load, so Markdown drafts render without it: broken config",
    );
  });

  it('a renderer whose config fails to load logs once over two renders, each with the markdown-plugins limit', async () => {
    const log = vi.fn();
    const plain = fakeRenderer();
    const render = createMarkdownRenderer(
      loggedConfigLoad(async () => {
        throw new Error('config threw');
      }, log),
      undefined,
      (async () => plain) as never,
    );
    for (const body of ['a', 'b']) {
      const context = createOverlayContext();
      await runWithOverlay(context, () => render({ body, data: {} }));
      expect([...context.limits]).toEqual(['markdown-plugins']);
    }
    expect(log).toHaveBeenCalledTimes(1);
  });
});
