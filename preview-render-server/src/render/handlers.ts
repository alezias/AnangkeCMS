// The logic of POST /__preview/render and POST /__preview/validate,
// with everything the site
// provides passed in, so tests can run it with fakes. The routes
// (render-route.ts, validate-route.ts) only supply the real dependencies.

import type {
  Limit,
  ProbeToken,
  RenderResponse,
  ValidationResponse,
} from 'preview-protocol';
import { safeErrorLine } from '../error-line.ts';
import type { DocumentRecord } from '../manifest/types.ts';
import type { ValidationError } from '../overlay/content-api.ts';
import type { OverlayContext } from '../overlay/context.ts';
import { createOverlayContext, runWithOverlay } from '../overlay/context.ts';
import { DraftError } from '../overlay/errors.ts';
import {
  createProbe,
  type ProbeSetup,
  type ProbeState,
  placeOf,
  probeResult,
} from '../overlay/probe.ts';
import { rejectUnlessContentType } from '../request-guard.ts';
import { discoveredDocuments } from './discover.ts';
import type { Envelope } from './envelope.ts';
import { parseEnvelope } from './envelope.ts';
import { extractHead, stripNoscripts, stripSourceScripts } from './head.ts';
import {
  fieldNamedBy,
  fieldsInAddresses,
  keptMarkers,
} from './marker-error.ts';
import { ownDocumentOf, shownBy } from './own-document.ts';
import { shownByMarkers, shownByValues } from './page-shows.ts';
import type { RenderedPage } from './render-page.ts';
import { NotFoundError } from './render-page.ts';

/** How often a failed marker render is run again. */
const MAX_MARKER_RETRIES = 5;
/** How many of those renders may leave out just the field the error names, so that one bad value costs no other field
 *  its position. A second failure at the same place in the schema (the icon of another item of a list) leaves out the
 *  whole place, and past these renders the first failure does, so that several bad places still fit. */
const SINGLE_FIELD_RETRIES = 2;
/** No marker render is run again once this long has passed since the first one began. The page asks for a marker render
 *  with a time limit of its own, and may still ask once more without the markers of data files. */
const MARKER_RETRY_WINDOW_MS = 2000;

export interface HandlerDeps {
  /** Renders the page for a URL (render-page.ts bound to the site). */
  renderPage(url: URL, kept?: readonly string[]): Promise<RenderedPage>;
  /** Parses the overlay's documents with the site's schema (the shim's `validate`). */
  validate(context: OverlayContext): Promise<ValidationError[]>;
  /** documents.json, if the build wrote it. */
  builtDocuments(): DocumentRecord[] | undefined;
  /** The settings file's `pages` (own-document.ts, declaredPagesOf). */
  declaredPages(): ReadonlyMap<string, string>;
  /** What the build knows about the site's JSON data files, for a probe render. */
  probeSetup(): Omit<
    ProbeSetup,
    'json' | 'exclude' | 'excludedPlaces' | 'after' | 'shown' | 'record'
  >;
}

export const json = (
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...headers,
    },
  });

/** The error, or the first error in its `cause` chain, that is a DraftError.
 *  Astro may wrap what a page throws. */
export function findDraftError(error: unknown): DraftError | undefined {
  for (let depth = 0; error && depth < 5; depth++) {
    if (error instanceof DraftError) return error;
    error = (error as { cause?: unknown }).cause;
  }
  return undefined;
}

/**
 * The largest request body the render and validate routes read, in bytes.
 * Set from the overlay measurement: every document of the
 * 200-post sample is 1.06 MiB, so 4 MiB leaves 3.8x headroom.
 */
export const MAX_BODY_BYTES = 4 * 1024 * 1024;

/**
 * The body as text, or `null` when it is larger than MAX_BODY_BYTES. The
 * Content-Length header only lets an oversized request go early; the bytes are
 * counted as they arrive, so a missing or false header can't bypass the cap.
 */
async function readCappedText(request: Request): Promise<string | null> {
  const declared = request.headers.get('content-length');
  if (declared !== null && Number(declared) > MAX_BODY_BYTES) return null;
  if (!request.body) return '';
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

/** Reads the guard, the JSON body and the `{ documents, media }` envelope. */
export async function readEnvelope(
  request: Request,
): Promise<Response | Envelope> {
  const rejection = rejectUnlessContentType(request, /application\/json/);
  if (rejection) return rejection;
  const tooLarge = `Body must be at most ${MAX_BODY_BYTES} bytes`;
  let text: string | null;
  try {
    text = await readCappedText(request);
  } catch {
    // The stream failed, for instance because the client went away.
    return new Response('Body must be JSON', { status: 400 });
  }
  if (text === null) return new Response(tooLarge, { status: 413 });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return new Response('Body must be JSON', { status: 400 });
  }
  const parsed = parseEnvelope(body);
  return parsed.ok
    ? {
        documents: parsed.documents,
        media: parsed.media,
        ...(parsed.files === undefined ? {} : { files: parsed.files }),
        ...(parsed.probe === undefined ? {} : { probe: parsed.probe }),
        ...(parsed.base === undefined ? {} : { base: parsed.base }),
        ...(parsed.kept === undefined ? {} : { kept: parsed.kept }),
        ...(parsed.booked === undefined ? {} : { booked: parsed.booked }),
        ...(parsed.shows === undefined ? {} : { shows: parsed.shows }),
        ...(parsed.only === undefined ? {} : { only: parsed.only }),
      }
    : new Response(parsed.message, { status: 400 });
}

/** The 422 answer. Every failing field has its kind: `invalid` when the issue has none. */
export function validationFailure(errors: ValidationError[]): Response {
  return json(
    {
      message: 'Unsaved changes do not fit the schema',
      errors: errors.map((error) => ({
        ...error,
        kind: error.kind ?? 'invalid',
      })),
    } satisfies ValidationResponse,
    422,
  );
}

/** POST /__preview/render?path=<url path> */
export async function handleRender(
  request: Request,
  deps: HandlerDeps,
): Promise<Response> {
  const envelope = await readEnvelope(request);
  if (envelope instanceof Response) return envelope;

  const requested = new URL(request.url).searchParams.get('path');
  if (!requested?.startsWith('/') || requested.startsWith('//')) {
    return new Response('Query "path" must be a URL path starting with "/"', {
      status: 400,
    });
  }
  const pageUrl = new URL(requested, request.url);

  // What a marker render is set up with, and a render that only records the values; undefined for a normal render.
  const record = envelope.probe === undefined && envelope.shows === true;
  const marking =
    envelope.probe === undefined && !record
      ? undefined
      : {
          ...deps.probeSetup(),
          json:
            typeof envelope.probe !== 'object' || envelope.probe.json !== false,
          record,
        };
  // Document key to the fields that get no marker: the request's, and the ones left out by themselves.
  const unmarked = new Map(
    Object.entries(
      (envelope.probe === true ? undefined : envelope.probe?.exclude) ?? {},
    ),
  );
  // The places where a field was left out by itself, and the places whose fields are all left out.
  const failedOnce = new Set<string>();
  const breaking = new Set<string>();
  const started = performance.now();
  // Each attempt numbers its markers after the ones of the attempt before.
  let after = 0;
  // The markers of the attempts that failed: a site may keep a value from one of them and show it.
  const earlier = new Map<string, ProbeToken>();
  // Whether the markers found in the paths of getStaticPaths were left out: done once.
  let leftOutOfAddresses = false;
  let context: OverlayContext;
  let page: RenderedPage;
  for (let again = 0; ; again++) {
    const mayRetry = () =>
      again < MAX_MARKER_RETRIES &&
      performance.now() - started < MARKER_RETRY_WINDOW_MS;
    // Before a retry: its markers are numbered on, and the ones of this attempt are remembered.
    const keep = (probe: ProbeState) => {
      after = probe.next - 1;
      for (const [marker, entry] of probe.entries) earlier.set(marker, entry);
    };
    // A render shows a placeholder for an empty or unresolved image; the validate route does not.
    context = createOverlayContext({
      documents: envelope.documents,
      media: envelope.media,
      files: envelope.files,
      ...(marking === undefined
        ? {}
        : {
            probeState: createProbe({
              ...marking,
              exclude: Object.fromEntries(unmarked),
              excludedPlaces: breaking,
              after,
              shown: shownBy(pageUrl.pathname),
            }),
          }),
      imagePlaceholders: true,
    });
    try {
      page = await runWithOverlay(context, () =>
        deps.renderPage(pageUrl, envelope.kept),
      );
      break;
    } catch (error) {
      const probe = context.probeState;
      if (error instanceof NotFoundError) {
        const fields =
          probe === undefined || leftOutOfAddresses || !mayRetry()
            ? []
            : fieldsInAddresses(error.pathValues, probe);
        if (probe === undefined || fields.length === 0)
          return new Response(error.message, { status: 404 });
        leftOutOfAddresses = true;
        keep(probe);
        const places = new Set(
          fields.map((field) => placeOf(field.document, field.path)),
        );
        for (const place of places) breaking.add(place);
        console.warn(
          `[preview] marker render of "${requested}" found no page, as an address is made from a value; rendering again without any marker at these places in the schema: ${[...places].join(' ')}`,
        );
        continue;
      }
      const draft = findDraftError(error);
      if (draft) {
        // Give the editor every failing field, not only the first one reached.
        const all = await runWithOverlay(context, () =>
          deps.validate(context),
        ).catch(() => []);
        return validationFailure(
          all.length > 0
            ? all
            : draft.issues.map((issue) => ({ key: draft.key, ...issue })),
        );
      }
      const kind = envelope.probe === undefined ? 'render' : 'marker render';
      const field =
        probe === undefined || !mayRetry()
          ? undefined
          : fieldNamedBy(error, probe);
      if (probe !== undefined && field !== undefined) {
        keep(probe);
        const place = placeOf(field.document, field.path);
        const whole = again >= SINGLE_FIELD_RETRIES || failedOnce.has(place);
        console.warn(
          `[preview] marker render of "${requested}" failed on a field's marker; rendering again without ${whole ? 'any marker at its place in the schema' : 'it'}: ${field.document} ${JSON.stringify(field.path)}`,
        );
        if (whole) {
          breaking.add(place);
        } else {
          failedOnce.add(place);
          unmarked.set(field.document, [
            ...(unmarked.get(field.document) ?? []),
            field.path,
          ]);
        }
        continue;
      }
      console.error(`[preview] ${kind} of "${requested}" failed:`, error);
      const message = error instanceof Error ? error.message : String(error);
      return new Response(`Page render failed: ${safeErrorLine(message)}`, {
        status: 500,
      });
    }
  }

  const html = stripNoscripts(stripSourceScripts(page.html));
  const renderMs = Math.round((performance.now() - started) * 10) / 10;
  const builtDocuments = deps.builtDocuments();
  // The book's word is for one route: another one may answer the address of a route it could not list.
  const booked =
    envelope.booked?.route === page.route
      ? { document: envelope.booked.document, rule: envelope.booked.rule }
      : undefined;
  const own = ownDocumentOf({
    evidence: page.evidence,
    pages: deps.declaredPages(),
    named: context.named,
    built: builtDocuments,
    overlay: envelope.documents,
    booked,
  });
  const state = context.probeState;
  const marked = state === undefined ? undefined : probeResult(state);
  const tokens = { ...marked?.tokens, ...keptMarkers(earlier, html) };
  const probed = record ? undefined : marked;
  const body: RenderResponse & { shows?: string[] } = {
    html,
    head: extractHead(html),
    documents: discoveredDocuments(
      context.reads,
      builtDocuments,
      envelope.documents,
    ),
    collections: [...context.reads]
      .filter((read) => !read.startsWith('data:') && !read.includes('/'))
      .sort(),
    ...(own === undefined ? {} : { own }),
    named: [...context.named].sort(),
    limits: [...context.limits].sort() as Limit[],
    placeholders: context.placeholders.map(({ src }) => ({ src })),
    ...(probed === undefined ? {} : { probe: { ...probed, tokens } }),
    ...(envelope.shows === undefined
      ? {}
      : {
          shows:
            state?.values === undefined
              ? shownByMarkers(html, tokens)
              : shownByValues(html, tokens, state.values, envelope.only),
        }),
    renderMs,
  };
  return json(body, 200, {
    'Server-Timing': `paths;dur=${page.pathsMs.toFixed(1)}, render;dur=${page.renderMs.toFixed(1)}`,
  });
}

/** POST /__preview/validate */
export async function handleValidate(
  request: Request,
  deps: HandlerDeps,
): Promise<Response> {
  const envelope = await readEnvelope(request);
  if (envelope instanceof Response) return envelope;
  const context = createOverlayContext(envelope);
  let errors: ValidationError[];
  try {
    errors = await runWithOverlay(context, () => deps.validate(context));
  } catch (error) {
    console.error('[preview] validation failed:', error);
    const message = error instanceof Error ? error.message : String(error);
    return new Response(`Validation failed: ${safeErrorLine(message)}`, {
      status: 500,
    });
  }
  return errors.length === 0
    ? json({ valid: true })
    : validationFailure(errors);
}
