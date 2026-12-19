// Failure diagnostics for the browser specs. When BROWSER_FAILURE_DIR is set, every browser context a spec opens is
// traced and its pages' console output is collected. A context's close is held back until the rig finishes. If the test
// failed, the folder gets a screenshot, the DOM and the console log of each open page, and the trace of each context. If
// it passed, the trace is discarded and nothing is written. With the variable unset nothing is wrapped at all.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  type BrowserContext,
  type BrowserType,
  type ConsoleMessage,
  chromium,
  type Page,
} from 'playwright';

const MAX_SLUG_LENGTH = 80;

/** A test name as a file name part: lowercase letters and digits, one dash between runs of anything else. */
export function slugOf(name: string): string {
  const slug = name
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-+|-+$/g, '')
    .slice(0, MAX_SLUG_LENGTH)
    .replaceAll(/-+$/g, '');
  return slug === '' ? 'test' : slug;
}

interface PageRecord {
  readonly page: Page;
  readonly console: string[];
}

interface ContextRecord {
  readonly context: BrowserContext;
  readonly pages: PageRecord[];
  readonly close: () => Promise<void>;
  /** Set when the spec asked to close the context: later console output (the servers stopping) is not the test's. */
  closeRequested: boolean;
}

export interface FailureRecorder {
  /** Starts tracing the context and collecting its pages' console output; its close is held back until `finish`. */
  readonly track: (context: BrowserContext) => Promise<void>;
  /** Writes the diagnostics of the tracked contexts when `failed`, then closes them all. Never throws. */
  readonly finish: (testName: string, failed: boolean) => Promise<void>;
}

function describeMessage(message: ConsoleMessage): string {
  return `[${message.type()}] ${message.text()}`;
}

/** Writes `produce()` to `file`; when that fails (a crashed page), writes the reason to `<file>.error.txt`. */
async function attempt(
  file: string,
  produce: (target: string) => Promise<unknown>,
): Promise<void> {
  try {
    await produce(file);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    await writeFile(`${file}.error.txt`, `${reason}\n`);
  }
}

async function writeRecord(
  dir: string,
  prefix: string,
  record: ContextRecord,
): Promise<void> {
  for (const [index, entry] of record.pages.entries()) {
    const base = path.join(dir, `${prefix}.p${index + 1}`);
    await writeFile(
      `${base}.console.txt`,
      entry.console.map((line) => `${line}\n`).join(''),
    );
    if (entry.page.isClosed()) continue;
    await writeFile(`${base}.url.txt`, `${entry.page.url()}\n`);
    await attempt(`${base}.png`, (file) =>
      entry.page.screenshot({ path: file, fullPage: true }),
    );
    await attempt(`${base}.html`, async (file) =>
      writeFile(file, await entry.page.content()),
    );
  }
  await attempt(`${path.join(dir, prefix)}.trace.zip`, (file) =>
    record.context.tracing.stop({ path: file }),
  );
}

/** A recorder that writes into `dir`, which is created on the first failure only. */
export function createFailureRecorder(dir: string): FailureRecorder {
  const resolved = path.resolve(dir);
  let records: ContextRecord[] = [];
  const counters = new Map<string, number>();

  async function track(context: BrowserContext): Promise<void> {
    const record: ContextRecord = {
      context,
      pages: [],
      close: context.close.bind(context),
      closeRequested: false,
    };
    const watch = (page: Page): void => {
      const entry: PageRecord = { page, console: [] };
      record.pages.push(entry);
      page.on('console', (message) => {
        if (!record.closeRequested)
          entry.console.push(describeMessage(message));
      });
      page.on('pageerror', (error) => {
        if (!record.closeRequested)
          entry.console.push(`[pageerror] ${error.stack ?? error.message}`);
      });
    };
    context.on('page', watch);
    for (const page of context.pages()) watch(page);
    await context.tracing.start({ screenshots: true, snapshots: true });
    context.close = () => {
      record.closeRequested = true;
      return Promise.resolve();
    };
    records.push(record);
  }

  async function finish(testName: string, failed: boolean): Promise<void> {
    const finished = records;
    records = [];
    const slug = slugOf(testName);
    for (const record of finished) {
      try {
        if (failed) {
          await mkdir(resolved, { recursive: true });
          const count = (counters.get(slug) ?? 0) + 1;
          counters.set(slug, count);
          await writeRecord(resolved, `${slug}.c${count}`, record);
        } else {
          await record.context.tracing.stop();
        }
      } catch {
        // Diagnostics must not hide the test's own failure or leave the context open.
      }
      await record.close().catch(() => undefined);
    }
  }

  return { track, finish };
}

/** Makes every context opened through `type.launch(...)` a tracked one of `recorder`. Returns nothing; patches `type`. */
export function instrumentLaunch(
  type: Pick<BrowserType, 'launch'>,
  recorder: FailureRecorder,
): void {
  const launch = type.launch.bind(type);
  type.launch = async (...args: Parameters<BrowserType['launch']>) => {
    const browser = await launch(...args);
    const newContext = browser.newContext.bind(browser);
    browser.newContext = async (...options: Parameters<typeof newContext>) => {
      const context = await newContext(...options);
      await recorder.track(context);
      return context;
    };
    return browser;
  };
}

const SHARED = '__browserFailureRecorder';

/**
 * The recorder for BROWSER_FAILURE_DIR, or undefined when it is unset. The first call also instruments Chromium's launch.
 * The recorder is kept on globalThis: a worker that runs several spec files loads this module once per file, but Playwright
 * once, and its launch must be wrapped once.
 */
export function failureRecorderFromEnv(
  env: Readonly<Record<string, string | undefined>> = process.env,
): FailureRecorder | undefined {
  const dir = env.BROWSER_FAILURE_DIR;
  if (dir === undefined || dir === '') return undefined;
  const shared = globalThis as unknown as Record<
    string,
    FailureRecorder | undefined
  >;
  if (shared[SHARED] === undefined) {
    shared[SHARED] = createFailureRecorder(dir);
    instrumentLaunch(chromium, shared[SHARED]);
  }
  return shared[SHARED];
}
