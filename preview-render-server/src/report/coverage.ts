// How many fields of a page have a place on it, by the page map the preview uses. The page is read without its styles and
// its scripts, so what they hide, move or add is not known here.
import { Window as Page } from 'happy-dom';
import {
  type FieldPath,
  isObject,
  type RenderResponse,
} from 'preview-protocol';
import {
  buildLocators,
  elementHash,
  elementKey,
  hashPositions,
  showsProbeText,
} from '../client/locate.ts';
import { evidenceOf } from '../client/page-evidence.ts';
import { buildPageMap } from '../client/page-map.ts';
import { fieldOfMark } from '../client/page-marks.ts';
import type { RenderJob, WorkerHandle, WorkerReply } from '../pool/pool.ts';
import { JOB_TIMEOUT_MS, within } from './observe.ts';

/** The fields of the documents a page read, by what the page answers for each. */
export interface Coverage {
  /** An element of the page shows it. */
  own: number;
  /** No element shows it: the part it is in stands for it. */
  near: number;
  /** The only element that could show it, or its part, may be another's. */
  unsure: number;
  /** The page shows others of its document and has no place for this one. */
  page: number;
  /** The page shows nothing of its document. */
  none: number;
}

type Marked = Pick<RenderResponse, 'html' | 'probe' | 'own'>;

const startsWith = (path: FieldPath, start: FieldPath): boolean =>
  start.every((key, index) => key === path[index]);

/** The coverage of one page, from its render and the same render with a marker in each value. */
export async function coverageOf(
  html: string,
  { html: markedHtml, probe, own }: Marked,
): Promise<Coverage> {
  const page = new Page({
    settings: {
      disableJavaScriptFileLoading: true,
      disableCSSFileLoading: true,
      disableIframePageLoading: true,
      handleDisabledFileLoadingAsSuccess: true,
    },
  });
  try {
    const win = page as unknown as Window & typeof globalThis;
    const doc = win.document;
    doc.write(html);
    const tokens = probe?.tokens ?? {};
    const located = buildLocators(win, markedHtml, tokens);
    const hashes = hashPositions(
      win,
      html,
      [...located.values()].flatMap(({ locators }) => locators),
      markedHtml,
    );
    const { bodies: _, ...content } = evidenceOf(doc, {
      tokens,
      located,
      trusted: (element, locator, { kind }) => {
        const hash = hashes.get(elementKey(locator.tagName, locator.indexes));
        return kind === 'image' || kind === 'markdown'
          ? hash !== undefined
          : hash === elementHash(element) &&
              showsProbeText(element, kind, locator);
      },
      marked: (mark) => fieldOfMark(mark, tokens, probe?.items ?? []),
    });
    const map = buildPageMap({
      ...content,
      body: doc.body,
      references: probe?.references ?? [],
      own: own?.document,
      hidden: () => false,
    });

    const found: Coverage = { own: 0, near: 0, unsure: 0, page: 0, none: 0 };
    const fields = new Map<string, Map<string, FieldPath>>();
    const add = (document: string, path: FieldPath): void => {
      const paths = fields.get(document) ?? new Map<string, FieldPath>();
      fields.set(document, paths.set(JSON.stringify(path), path));
    };
    for (const { document, path } of Object.values(tokens)) add(document, path);
    for (const [document, paths] of Object.entries(probe?.skipped ?? {}))
      for (const path of paths) add(document, path);
    for (const [document, paths] of fields) {
      const { unsure } = map.fieldsOf(document);
      for (const path of paths.values()) {
        const { step } = map.resolve(document, path);
        if (step === 'later') found.own += 1;
        else if (step === 'page' && unsure.some((one) => startsWith(path, one)))
          found.unsure += 1;
        else found[step] += 1;
      }
    }
    return found;
  } finally {
    await page.happyDOM.close();
  }
}

export interface Counted {
  /** By path, the pages whose fields were counted. */
  coverage: Map<string, Coverage>;
  /** The pages that gave no answer to count from, or one that cannot be read. */
  uncounted: string[];
}

export interface CountOptions {
  /** Pages that rendered before. */
  paths: readonly string[];
  createWorker(): WorkerHandle;
  timeoutMs?: number;
}

function pageOf({ status, body }: WorkerReply): RenderResponse | undefined {
  if (status !== 200) return undefined;
  const value: unknown = JSON.parse(new TextDecoder().decode(body));
  return isObject(value) &&
    typeof value.html === 'string' &&
    Array.isArray(value.documents)
    ? (value as unknown as RenderResponse)
    : undefined;
}

const jobOf = (page: string, probe: boolean): RenderJob => ({
  page,
  url: `/__preview/render?path=${encodeURIComponent(page)}`,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ documents: {}, media: {}, ...(probe && { probe }) }),
});

/** Counts the fields of pages. A site that keeps its content in a module reads it for its first render only: a second
 *  render of a page then reads less. The render with markers has a worker of its own for each page of such a site. An
 *  address made from a value is not there with markers, so a page that is not counted is not one that fails. */
export async function countFields({
  paths,
  createWorker,
  timeoutMs = JOB_TIMEOUT_MS,
}: CountOptions): Promise<Counted> {
  /** Does jobs in one new worker, until one gets no answer. */
  async function rendered(
    jobs: readonly RenderJob[],
  ): Promise<(RenderResponse | undefined)[]> {
    const found: (RenderResponse | undefined)[] = [];
    const worker = createWorker();
    let isLost = true;
    try {
      await within(worker.load(), timeoutMs);
      for (const job of jobs)
        found.push(pageOf(await within(worker.render(job), timeoutMs)));
      isLost = false;
    } catch {
      // The pages that are left are not counted.
    } finally {
      await worker.terminate(isLost);
    }
    return found;
  }

  const coverage: Counted['coverage'] = new Map();
  const uncounted: string[] = [];
  if (paths.length === 0) return { coverage, uncounted };
  const plain = await rendered(
    paths.flatMap((path) => [jobOf(path, false), jobOf(path, false)]),
  );
  const keepsContent = paths.some(
    (_, index) =>
      plain[2 * index]?.documents.length !==
      plain[2 * index + 1]?.documents.length,
  );
  const together = keepsContent
    ? []
    : await rendered(paths.map((path) => jobOf(path, true)));
  for (const [index, path] of paths.entries()) {
    const html = plain[2 * index]?.html;
    const marked = keepsContent
      ? (await rendered([jobOf(path, true)]))[0]
      : together[index];
    try {
      if (html === undefined || !marked?.probe) uncounted.push(path);
      else coverage.set(path, await coverageOf(html, marked));
    } catch {
      // The rest of the report does not depend on a page that cannot be read.
      uncounted.push(path);
    }
  }
  return { coverage, uncounted };
}
