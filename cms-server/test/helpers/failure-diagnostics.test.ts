import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { BrowserContext, Page } from 'playwright';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createFailureRecorder,
  failureRecorderFromEnv,
  instrumentLaunch,
  slugOf,
} from './failure-diagnostics.ts';

type Handler = (value: unknown) => void;

function fakePage(
  options: { closed?: boolean; screenshotError?: string } = {},
) {
  const handlers = new Map<string, Handler>();
  const page = {
    on: (event: string, handler: Handler) => handlers.set(event, handler),
    isClosed: () => options.closed ?? false,
    url: () => 'http://cms.localhost:1/editor/',
    screenshot: vi.fn(async (shot: { path: string }) => {
      if (options.screenshotError !== undefined)
        throw new Error(options.screenshotError);
      await import('node:fs/promises').then((fs) =>
        fs.writeFile(shot.path, 'png'),
      );
    }),
    content: () => Promise.resolve('<html>dom</html>'),
  };
  return {
    page: page as unknown as Page,
    emit: (event: string, value: unknown) => handlers.get(event)?.(value),
  };
}

function fakeContext(initialPages: Page[] = []) {
  const handlers = new Map<string, (page: Page) => void>();
  const realClose = vi.fn(() => Promise.resolve());
  const tracing = {
    start: vi.fn(() => Promise.resolve()),
    stop: vi.fn(async (stop?: { path?: string }) => {
      if (stop?.path !== undefined)
        await import('node:fs/promises').then((fs) =>
          fs.writeFile(stop.path as string, 'zip'),
        );
    }),
  };
  const context = {
    on: (event: string, handler: (page: Page) => void) =>
      handlers.set(event, handler),
    pages: () => initialPages,
    tracing,
    close: realClose,
  };
  return {
    context: context as unknown as BrowserContext,
    raw: context,
    realClose,
    tracing,
    open: (page: Page) => handlers.get('page')?.(page),
  };
}

const message = (type: string, text: string) => ({
  type: () => type,
  text: () => text,
});

describe('slugOf', () => {
  it('lowercases and joins runs of other characters with one dash', () => {
    expect(slugOf('Tree keyboard › fold: Button  (2)!')).toBe(
      'tree-keyboard-fold-button-2',
    );
  });

  it('names an empty result test', () => {
    expect(slugOf(' ?! ')).toBe('test');
  });

  it('cuts at 80 characters without a trailing dash', () => {
    const slug = slugOf(`${'a'.repeat(79)} bbb`);
    expect(slug).toBe('a'.repeat(79));
    expect(slugOf('b'.repeat(120))).toBe('b'.repeat(80));
  });
});

describe('createFailureRecorder', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'failure-diagnostics-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('writes nothing for a passing test, discards the trace and closes the context', async () => {
    const out = path.join(dir, 'out');
    const recorder = createFailureRecorder(out);
    const fake = fakeContext();
    await recorder.track(fake.context);
    expect(fake.tracing.start).toHaveBeenCalledWith({
      screenshots: true,
      snapshots: true,
    });
    await fake.context.close();
    expect(fake.realClose).not.toHaveBeenCalled();

    await recorder.finish('passes', false);

    expect(fake.tracing.stop).toHaveBeenCalledWith();
    expect(fake.realClose).toHaveBeenCalledTimes(1);
    await expect(readdir(out)).rejects.toThrow(/ENOENT/);
  });

  it('writes the screenshot, DOM, URL, console and trace of each open page of a failed test', async () => {
    const out = path.join(dir, 'out');
    const recorder = createFailureRecorder(out);
    const fake = fakeContext();
    await recorder.track(fake.context);
    const first = fakePage();
    const second = fakePage();
    fake.open(first.page);
    fake.open(second.page);
    first.emit('console', message('error', 'boom'));
    first.emit('pageerror', new Error('thrown'));
    second.emit('console', message('log', 'hello'));
    await fake.context.close();
    first.emit('console', message('error', 'after close'));

    await recorder.finish('Fold › button is focused', true);

    expect((await readdir(out)).sort()).toEqual([
      'fold-button-is-focused.c1.p1.console.txt',
      'fold-button-is-focused.c1.p1.html',
      'fold-button-is-focused.c1.p1.png',
      'fold-button-is-focused.c1.p1.url.txt',
      'fold-button-is-focused.c1.p2.console.txt',
      'fold-button-is-focused.c1.p2.html',
      'fold-button-is-focused.c1.p2.png',
      'fold-button-is-focused.c1.p2.url.txt',
      'fold-button-is-focused.c1.trace.zip',
    ]);
    const read = (name: string) => readFile(path.join(out, name), 'utf8');
    expect(await read('fold-button-is-focused.c1.p1.html')).toBe(
      '<html>dom</html>',
    );
    expect(await read('fold-button-is-focused.c1.p1.url.txt')).toBe(
      'http://cms.localhost:1/editor/\n',
    );
    expect(
      (await read('fold-button-is-focused.c1.p1.console.txt')).split('\n')[0],
    ).toBe('[error] boom');
    expect(await read('fold-button-is-focused.c1.p1.console.txt')).toMatch(
      /^\[error\] boom\n\[pageerror\] Error: thrown\n {4}at /,
    );
    expect(await read('fold-button-is-focused.c1.p2.console.txt')).toBe(
      '[log] hello\n',
    );
    expect(fake.realClose).toHaveBeenCalledTimes(1);
  });

  it('numbers the contexts of one test name and starts again for another', async () => {
    const out = path.join(dir, 'out');
    const recorder = createFailureRecorder(out);
    for (const name of ['same', 'same', 'other']) {
      const fake = fakeContext();
      await recorder.track(fake.context);
      await recorder.finish(name, true);
    }
    expect((await readdir(out)).sort()).toEqual([
      'other.c1.trace.zip',
      'same.c1.trace.zip',
      'same.c2.trace.zip',
    ]);
  });

  it('records the pages that were open before tracking, and only the console of a closed page', async () => {
    const out = path.join(dir, 'out');
    const recorder = createFailureRecorder(out);
    const open = fakePage();
    const closed = fakePage({ closed: true });
    const fake = fakeContext([open.page, closed.page]);
    await recorder.track(fake.context);
    closed.emit('console', message('warning', 'gone'));

    await recorder.finish('early', true);

    expect((await readdir(out)).sort()).toEqual([
      'early.c1.p1.console.txt',
      'early.c1.p1.html',
      'early.c1.p1.png',
      'early.c1.p1.url.txt',
      'early.c1.p2.console.txt',
      'early.c1.trace.zip',
    ]);
    expect(
      await readFile(path.join(out, 'early.c1.p2.console.txt'), 'utf8'),
    ).toBe('[warning] gone\n');
  });

  it('records why a capture failed, and still closes the context', async () => {
    const out = path.join(dir, 'out');
    const recorder = createFailureRecorder(out);
    const fake = fakeContext();
    await recorder.track(fake.context);
    fake.open(fakePage({ screenshotError: 'page crashed' }).page);

    await recorder.finish('crash', true);

    expect(
      await readFile(path.join(out, 'crash.c1.p1.png.error.txt'), 'utf8'),
    ).toBe('page crashed\n');
    expect(await readdir(out)).toContain('crash.c1.p1.html');
    expect(fake.realClose).toHaveBeenCalledTimes(1);
  });

  it('closes every context even when one cannot be written or closed', async () => {
    const recorder = createFailureRecorder(path.join(dir, 'out'));
    const broken = fakeContext();
    broken.tracing.stop.mockRejectedValueOnce(new Error('trace failed'));
    broken.realClose.mockRejectedValueOnce(new Error('close failed'));
    const fine = fakeContext();
    await recorder.track(broken.context);
    await recorder.track(fine.context);

    await expect(recorder.finish('both', false)).resolves.toBeUndefined();

    expect(broken.realClose).toHaveBeenCalledTimes(1);
    expect(fine.realClose).toHaveBeenCalledTimes(1);
  });

  it('does not close a context twice on a second finish', async () => {
    const recorder = createFailureRecorder(path.join(dir, 'out'));
    const fake = fakeContext();
    await recorder.track(fake.context);
    await recorder.finish('one', false);
    await recorder.finish('two', true);
    expect(fake.realClose).toHaveBeenCalledTimes(1);
  });
});

describe('instrumentLaunch', () => {
  it('tracks each context a launched browser opens', async () => {
    const track = vi.fn(() => Promise.resolve());
    const fake = fakeContext();
    const browser = { newContext: vi.fn(() => Promise.resolve(fake.context)) };
    const type = { launch: vi.fn(() => Promise.resolve(browser)) };
    instrumentLaunch(type as never, { track, finish: vi.fn() });

    const launched = await type.launch();
    const context = await launched.newContext();

    expect(context).toBe(fake.context);
    expect(track).toHaveBeenCalledWith(fake.context);
  });
});

describe('failureRecorderFromEnv', () => {
  it('is undefined while the variable is unset or empty', () => {
    expect(failureRecorderFromEnv({})).toBeUndefined();
    expect(failureRecorderFromEnv({ BROWSER_FAILURE_DIR: '' })).toBeUndefined();
  });
});
