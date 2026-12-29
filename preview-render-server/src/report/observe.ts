// Runs the address book over a bundle in a render worker of the report's own, so no editor waits and no request limit
// applies to the whole listing: each job has its own time limit, and a job that does not answer ends only its worker.
import { isObject } from 'preview-protocol';
import { createAddressBook } from '../book/address-book.ts';
import type { AddressBook } from '../book/types.ts';
import type { RouteRecord } from '../manifest/types.ts';
import type { RenderJob, WorkerHandle, WorkerReply } from '../pool/pool.ts';
import { marksOf } from './marks.ts';

/** What one rendered page read. */
interface PageRender {
  /** Every document the page read. */
  documents: string[];
  /** The collections it read whole. */
  collections: string[];
  /** The `data-cms` marks its HTML holds. */
  marks: string[];
}

export interface Observed {
  book: AddressBook;
  /** By path, the pages that rendered. */
  renders: Map<string, PageRender>;
  /** What did not answer: a route that was not listed, or a page that was not rendered. */
  problems: { target: string; reason: string }[];
  /** Set when the run stopped because jobs went unanswered: how many pages were then not rendered. */
  stopped?: { pages: number };
}

export const JOB_TIMEOUT_MS = 30_000;
/** Jobs in a row with no answer before no more are run, as the pool does with the book. */
const UNANSWERED_IN_A_ROW = 3;

const stringsOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [];

const LIST_PREFIX = '/__preview/addresses';

function renderOf(reply: WorkerReply): PageRender | undefined {
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(reply.body));
    return isObject(value)
      ? {
          documents: stringsOf(value.documents),
          collections: stringsOf(value.collections),
          marks: typeof value.html === 'string' ? marksOf(value.html) : [],
        }
      : undefined;
  } catch {
    return undefined;
  }
}

function failureOf(reply: WorkerReply): string {
  const text =
    new TextDecoder().decode(reply.body).split('\n')[0]?.trim() ?? '';
  return `${reply.status}${text === '' ? '' : ` ${text.slice(0, 200)}`}`;
}

/** The answer of a job, or an error when it takes longer than the limit. */
export async function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`no answer in ${ms / 1000} s`)),
      ms,
    );
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

export interface ObserveOptions {
  routes: readonly RouteRecord[];
  base: string;
  createWorker(): WorkerHandle;
  timeoutMs?: number;
}

/** Lists every route and renders the addresses that need it and the samples. Throws when the site's code does not load. */
export async function observe({
  routes,
  base,
  createWorker,
  timeoutMs = JOB_TIMEOUT_MS,
}: ObserveOptions): Promise<Observed> {
  const book = createAddressBook(routes, base);
  const renders = new Map<string, PageRender>();
  const problems: Observed['problems'] = [];
  let worker: WorkerHandle | undefined;

  async function ready(): Promise<WorkerHandle> {
    if (worker) return worker;
    const next = createWorker();
    try {
      await within(next.load(), timeoutMs);
    } catch (error) {
      await next.terminate(true);
      throw new Error(
        `The site's code did not load: ${(error as Error).message}`,
      );
    }
    worker = next;
    return next;
  }

  async function run(job: RenderJob): Promise<WorkerReply | undefined> {
    const current = await ready();
    try {
      return await within(current.render(job), timeoutMs);
    } catch (error) {
      problems.push({ target: job.page, reason: (error as Error).message });
      worker = undefined;
      await current.terminate(true);
      return undefined;
    }
  }

  let unanswered = 0;
  let stopped: Observed['stopped'];
  try {
    // The book's own search for a page of each document, the jobs that need a worker of their own, is no part of a report.
    for (let job = book.next(); job && !job.alone; job = book.next()) {
      const listing = job.url.startsWith(LIST_PREFIX);
      // Once stopped, the book still takes each job as unanswered, so every route it did not list is named.
      if (unanswered === UNANSWERED_IN_A_ROW) {
        stopped ??= { pages: 0 };
        if (listing) problems.push({ target: job.page, reason: 'not tried' });
        else stopped.pages += 1;
        book.done(undefined);
        continue;
      }
      const reply = await run(job);
      unanswered = reply ? 0 : unanswered + 1;
      if (reply && reply.status !== 200) {
        problems.push({ target: job.page, reason: failureOf(reply) });
      } else if (reply && !listing) {
        const rendered = renderOf(reply);
        if (rendered) renders.set(job.page, rendered);
      }
      book.done(reply);
    }
  } finally {
    await worker?.terminate();
  }
  return {
    book: book.read(),
    renders,
    problems,
    ...(stopped === undefined ? {} : { stopped }),
  };
}
