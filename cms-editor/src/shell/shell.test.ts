// @vitest-environment happy-dom
import { type FieldNode, fieldTree } from 'cms-contract';
import { PROTOCOL_VERSION } from 'preview-protocol';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FetchLike } from '../api/api.ts';
import { STATUS_IDLE_POLL_MS, STATUS_POLL_MS } from '../api/status.ts';
import { splitDocuments } from '../model/document-split.ts';
import { createDraftStore, type DraftStore } from '../model/draft-store.ts';
import { answerOf, fieldMarkOf, type ShownFields } from '../model/field-map.ts';
import {
  createPreviewCopies,
  type PreviewCopies,
} from '../model/preview-copy.ts';
import { DRAFT_PAUSE_MS } from '../preview/controller.ts';
import { RELOAD_PAUSE_MS } from '../preview/reload-pause.ts';
import { GIVE_UP_MS, RETRY_PAUSE_MS } from '../preview/render-retry.ts';
import { en } from '../strings/en.ts';
import { es } from '../strings/es.ts';
import type { Strings } from '../strings/strings.ts';
import {
  createShell,
  OPENING_LIMIT_MS,
  REPEAT_READY_MS,
  type Shell,
  type ShellDeps,
  scheduleTimeout,
} from './shell.ts';

const ORIGIN = 'http://preview.localhost:4401';

/** A string field at the path title: what the probe's title token maps to. */
const TITLE: FieldNode = {
  kind: 'string',
  path: 'title',
  key: 'title',
  label: 'Title',
  hidden: false,
};

interface Reply {
  readonly status: number;
  readonly body: unknown;
}

/** The answers of the API by URL path. Each call is recorded, in order. */
function apiWith(replies: (url: string) => Reply) {
  const calls: string[] = [];
  const fetchImpl = vi.fn(async (url: string) => {
    calls.push(url);
    const reply = replies(url);
    return {
      ok: reply.status >= 200 && reply.status < 300,
      status: reply.status,
      json: async () => reply.body,
      text: async () => JSON.stringify(reply.body),
    };
  });
  return { calls, fetchImpl };
}

function statusBody(
  state: 'ready' | 'starting' | 'restarting' | 'stopped' | 'failed',
  extra = {},
) {
  return {
    bundle: null,
    node: {
      state,
      bundleId: 'b1',
      error: state === 'failed' ? 'boom\nmore' : null,
    },
    ...extra,
  };
}

const OVERLAY = { documents: {}, media: {} };

/** The usual answers: the overlay is empty, and the preview URL carries the token `t1`. */
function standardReplies(status: () => unknown) {
  return (url: string): Reply => {
    if (url.startsWith('/api/status')) return { status: 200, body: status() };
    if (url.startsWith('/api/overlay')) return { status: 200, body: OVERLAY };
    if (url.startsWith('/api/preview-url'))
      return {
        status: 200,
        body: { url: `${ORIGIN}/?preview_token=t1`, origin: ORIGIN },
      };
    return { status: 404, body: {} };
  };
}

/** The clock of the page: still, so a pause is asked for whole. */
const clock = vi.spyOn(performance, 'now');
beforeEach(() => {
  clock.mockReturnValue(0);
});

interface Harness {
  readonly deps: ShellDeps;
  readonly shell: ReturnType<typeof createShell>;
  readonly calls: string[];
  readonly frame: { postMessage: ReturnType<typeof vi.fn> };
  readonly listeners: Map<string, Set<(event: unknown) => void>>;
  /** The types the shell listened to, in order. */
  readonly listenedTo: string[];
  readonly timers: {
    run: () => void;
    ms: number;
    cancelled: boolean;
    done: boolean;
  }[];
  readonly fireTimers: () => void;
  /** The overlay reads while `holdOverlay` is set, in the order they were asked. Calling one releases its answer. */
  readonly overlayAnswers: (() => void)[];
  readonly deliver: (event: {
    source: unknown;
    origin: string;
    data: unknown;
  }) => void;
  setStatus(status: unknown): void;
}

/** A shell on fakes: the API answers `status` (changeable), the frame is `frame`, the messages go to `listeners`. */
function harness(
  options: {
    status?: unknown;
    replies?: (url: string) => Reply;
    frameMissing?: boolean;
    drafts?: DraftStore;
    copies?: PreviewCopies;
    pageChanged?: (asked: boolean) => void;
    clickToField?: boolean;
    saveClickToField?: (on: boolean) => void;
    holdOverlay?: boolean;
    strings?: () => Strings;
    changesetCounted?: (
      size: number | null,
      overwritten: number | null,
    ) => void;
    base?: () => string | undefined;
  } = {},
): Harness {
  let status: unknown = options.status ?? statusBody('starting');
  const api = apiWith(options.replies ?? standardReplies(() => status));
  const overlayAnswers: (() => void)[] = [];
  /** With `holdOverlay`, an overlay read is answered as the API answers it now, and the answer is released by the test. */
  const holding: FetchLike = (url) => {
    const answer = api.fetchImpl(url);
    if (!url.startsWith('/api/overlay')) return answer;
    return new Promise((resolve) => {
      overlayAnswers.push(() => resolve(answer));
    });
  };
  const frame = { postMessage: vi.fn() };
  /** The listeners by event type: a removal must name the type it was added under, as the browser requires. */
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  const listenedTo: string[] = [];
  const timers: Harness['timers'] = [];
  const schedule = (run: () => void, ms: number) => {
    const timer = { run, ms, cancelled: false, done: false };
    timers.push(timer);
    return () => {
      timer.cancelled = true;
    };
  };
  const deps: ShellDeps = {
    fetchImpl: options.holdOverlay === true ? holding : api.fetchImpl,
    strings: options.strings ?? (() => en),
    ...(options.base === undefined ? {} : { base: options.base }),
    timeZone: 'UTC',
    frameWindow: () => (options.frameMissing === true ? undefined : frame),
    win: {
      addEventListener: (type, listener) => {
        listenedTo.push(type);
        const set = listeners.get(type) ?? new Set();
        set.add(listener as (event: unknown) => void);
        listeners.set(type, set);
      },
      removeEventListener: (type, listener) => {
        listeners.get(type)?.delete(listener as (event: unknown) => void);
      },
    },
    schedule,
    ...(options.drafts === undefined ? {} : { drafts: options.drafts }),
    ...(options.copies === undefined ? {} : { copies: options.copies }),
    ...(options.pageChanged === undefined
      ? {}
      : { pageChanged: options.pageChanged }),
    ...(options.clickToField === undefined
      ? {}
      : { clickToField: options.clickToField }),
    ...(options.saveClickToField === undefined
      ? {}
      : { saveClickToField: options.saveClickToField }),
    ...(options.changesetCounted === undefined
      ? {}
      : { changesetCounted: options.changesetCounted }),
  };
  const shell = createShell(deps);
  return {
    deps,
    shell,
    calls: api.calls,
    overlayAnswers,
    frame,
    listeners,
    listenedTo,
    timers,
    fireTimers() {
      for (const timer of timers)
        if (!timer.cancelled && !timer.done) {
          timer.done = true;
          timer.run();
        }
    },
    deliver(event) {
      for (const listener of listeners.get('message') ?? []) listener(event);
    },
    setStatus(next) {
      status = next;
    },
  };
}

/** Lets the pending promises of the API calls finish. */
async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

/** The page messages the frame sends. Each call builds a new object, so no test shares one. */
function readyOf(path: string) {
  return {
    type: 'preview:ready',
    path,
    protocol: PROTOCOL_VERSION,
  };
}

function renderedOf(
  path: string,
  documents: string[],
  collections: string[] = [],
  draftId?: number,
) {
  return {
    type: 'preview:rendered',
    path,
    documents,
    limits: [],
    renderMs: 1,
    collections,
    ...(draftId === undefined ? {} : { draftId }),
  };
}

function shownOf(
  path: string,
  documents: Record<
    string,
    { body: string[][]; head: string[][]; allocated?: string[][] }
  >,
  complete: boolean,
  draftId?: number,
) {
  return {
    type: 'preview:shown',
    path,
    documents: Object.fromEntries(
      Object.entries(documents).map(([key, found]) => [
        key,
        { ...found, own: found.body },
      ]),
    ),
    complete,
    ...(draftId === undefined ? {} : { draftId }),
  };
}

/** The mark of a field's row for what the page answered. */
const markOf = (
  shown: ShownFields | undefined,
  document: string,
  path: string[],
  node: FieldNode,
) =>
  fieldMarkOf(
    answerOf(shown, document, path, 0),
    shown?.complete === true,
    node,
  );

/** Sends the drafts the shell holds now, as the editor's pause before a send does. */
function sendDraft(h: Harness): void {
  h.shell.draftsChanged();
  for (const timer of h.timers)
    if (!timer.cancelled && !timer.done && timer.ms === DRAFT_PAUSE_MS) {
      timer.done = true;
      timer.run();
    }
}

function urlCalls(h: Harness): string[] {
  return h.calls.filter((url) => url.startsWith('/api/preview-url'));
}

/** A ready shell whose overlay reads are held. A read takes the answer `state.overlay` holds when it is asked. */
function heldOverlayShell() {
  const state: { status: unknown; overlay: Reply } = {
    status: statusBody('ready'),
    overlay: { status: 200, body: OVERLAY },
  };
  const h = harness({
    holdOverlay: true,
    replies: (url) => {
      if (url.startsWith('/api/status'))
        return { status: 200, body: state.status };
      if (url.startsWith('/api/overlay')) return state.overlay;
      return {
        status: 200,
        body: { url: `${ORIGIN}/?preview_token=t1`, origin: ORIGIN },
      };
    },
  });
  return { h, state };
}

/** An overlay answer whose one draft has the title given: the posted drafts show which overlay was installed. */
function overlayWith(title: string): Reply {
  return {
    status: 200,
    body: { documents: { 'blog/a': { title } }, media: {} },
  };
}

/** Starts the shell and releases the overlay read that opening the preview makes, so the frame has its URL. */
async function startedOnOverlay(h: Harness): Promise<void> {
  h.shell.start();
  await vi.waitFor(() => expect(h.overlayAnswers).toHaveLength(1));
  h.overlayAnswers[0]?.();
  await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
}

/** A shell whose status reads and preview URLs are held until the test answers them, each URL with its own token. */
function heldPreview() {
  let firstStatus = true;
  let token = 0;
  const statusAnswers: ((body: unknown) => void)[] = [];
  const urlAnswers: (() => void)[] = [];
  const previewRequests: string[] = [];
  const timers: {
    readonly run: () => void;
    readonly ms: number;
    done: boolean;
  }[] = [];
  const reply = (status: number, body: unknown) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  });
  const fetchImpl = vi.fn<FetchLike>(async (url) => {
    if (url.startsWith('/api/status')) {
      if (firstStatus) {
        firstStatus = false;
        return reply(200, statusBody('ready'));
      }
      return new Promise((resolve) => {
        statusAnswers.push((body) => resolve(reply(200, body)));
      });
    }
    if (url.startsWith('/api/overlay')) return reply(200, OVERLAY);
    if (url.startsWith('/api/preview-url')) {
      previewRequests.push(url);
      token += 1;
      const id = token;
      return new Promise((resolve) => {
        urlAnswers.push(() =>
          resolve(
            reply(200, {
              url: `${ORIGIN}/?preview_token=t${id}`,
              origin: ORIGIN,
            }),
          ),
        );
      });
    }
    return reply(404, {});
  });
  const shell = createShell({
    fetchImpl,
    strings: () => en,
    timeZone: 'UTC',
    frameWindow: () => undefined,
    win: { addEventListener() {}, removeEventListener() {} },
    schedule: (run, ms) => {
      const timer = { run, ms, done: false };
      timers.push(timer);
      return () => {
        timer.done = true;
      };
    },
  });
  const runTimer = (): void => {
    const timer = [...timers]
      .reverse()
      .find((item) => !item.done && item.ms >= 1000);
    if (timer === undefined) throw new Error('no status timer');
    timer.done = true;
    timer.run();
  };
  return {
    shell,
    statusAnswers,
    urlAnswers,
    previewRequests,
    runTimer,
  };
}

describe('the shell and the node', () => {
  it('starts with the frame waiting, an empty panel and no message', () => {
    const h = harness();
    expect(h.shell.view.value).toStrictEqual({
      originOnly: false,
      frameSrc: undefined,
      frameLoads: 0,
      frameText: 'The preview opens when the preview node is ready.',
      frameWaits: true,
      firstBuild: false,
      unanswered: false,
      loading: false,
      opening: false,
      path: undefined,
      documents: [],
      pageReads: [],
      collections: [],
      pageNamed: [],
      lastValid: false,
      draftErrors: [],
      placeholder: undefined,
      markdownPlugins: undefined,
      pageMissing: false,
      status: undefined,
      updating: false,
      message: undefined,
    });
  });

  it('keeps updating from a save that asked for a build until a read finds no build running', async () => {
    const building = {
      build: { state: 'building', error: null, failedCommit: null },
    };
    const idle = { build: { state: 'idle', error: null, failedCommit: null } };
    const h = harness({ status: statusBody('ready', idle) });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.status).toBeDefined());
    expect(h.shell.view.value.updating).toBe(false);
    // The server starts a save's build before it answers the save, so the read the save starts finds it running.
    h.setStatus(statusBody('ready', building));
    h.shell.buildAsked();
    expect(h.shell.view.value.updating).toBe(true);
    await vi.waitFor(() =>
      expect(h.shell.view.value.status?.building).toBe(true),
    );
    expect(h.shell.view.value.updating).toBe(true);
    h.setStatus(statusBody('ready', idle));
    h.fireTimers();
    await vi.waitFor(() =>
      expect(h.shell.view.value.status?.building).toBe(false),
    );
    expect(h.shell.view.value.updating).toBe(false);
  });

  it('gives the newest status answer, and none before the first', async () => {
    const h = harness({ status: statusBody('starting') });
    expect(h.shell.previewStatus()).toBeUndefined();
    h.shell.start();
    await vi.waitFor(() =>
      expect(h.shell.previewStatus()?.node?.state).toBe('starting'),
    );
    h.setStatus(statusBody('ready'));
    h.fireTimers();
    await vi.waitFor(() =>
      expect(h.shell.previewStatus()?.node?.state).toBe('ready'),
    );
  });

  it('clears updating at the first read when the build already ended', async () => {
    const h = harness({
      status: statusBody('ready', {
        build: { state: 'idle', error: null, failedCommit: null },
      }),
    });
    h.shell.buildAsked();
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.status).toBeDefined());
    expect(h.shell.view.value.updating).toBe(false);
  });

  it('does not ask for a page while the node is starting, and says so', async () => {
    const h = harness({ status: statusBody('starting') });
    h.shell.start();
    await settle();
    expect(h.shell.view.value.frameSrc).toBeUndefined();
    expect(h.shell.view.value.frameText).toBe('The preview node is starting.');
    expect(urlCalls(h)).toStrictEqual([]);
  });

  it('waits through the first build of a site with no served bundle, and says so', async () => {
    const h = harness({
      status: statusBody('stopped', {
        build: { state: 'building', error: null, failedCommit: null },
      }),
    });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.status).toBeDefined());
    expect(h.shell.view.value.firstBuild).toBe(true);
    expect(h.shell.view.value.frameWaits).toBe(true);
  });

  it('keeps the stopped line, with no wait, when no first build runs', async () => {
    const h = harness({
      status: statusBody('stopped', {
        build: { state: 'failed', error: 'x', failedCommit: 'abc' },
      }),
    });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.status).toBeDefined());
    expect(h.shell.view.value.firstBuild).toBe(false);
    expect(h.shell.view.value.frameWaits).toBe(false);
    expect(h.shell.view.value.frameText).toBe(en.nodeStopped);
  });

  it('waits without the first build text once the site has a served bundle', async () => {
    const h = harness({
      status: statusBody('starting', {
        bundle: { bundleId: 'b1', siteCommit: 'abc' },
        build: { state: 'building', error: null, failedCommit: null },
      }),
    });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.status).toBeDefined());
    expect(h.shell.view.value.firstBuild).toBe(false);
    expect(h.shell.view.value.frameWaits).toBe(true);
  });

  it('asks for the overlay and then for the URL once the node is ready', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() =>
      expect(h.shell.view.value.frameSrc).toBe(`${ORIGIN}/?preview_token=t1`),
    );
    expect(
      h.calls.filter((url) => !url.startsWith('/api/status')),
    ).toStrictEqual(['/api/site', '/api/overlay', '/api/preview-url?path=%2F']);
    expect(h.shell.view.value.frameText).toBeUndefined();
  });

  it('asks again after the node restarts, and not twice in one ready period', async () => {
    const h = harness({ status: statusBody('ready') });
    const stop = h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.setStatus(statusBody('ready'));
    h.fireTimers();
    await settle();
    expect(urlCalls(h)).toHaveLength(1);
    h.setStatus(statusBody('restarting'));
    h.fireTimers();
    await settle();
    expect(h.shell.view.value.frameText).toBe(
      'The preview node is restarting.',
    );
    h.setStatus(statusBody('ready'));
    h.fireTimers();
    await vi.waitFor(() => expect(urlCalls(h)).toHaveLength(2));
    stop();
  });

  it('does nothing on reload before the node has answered', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.reload();
    await settle();
    expect(urlCalls(h)).toStrictEqual([]);
  });

  it('shows the node error, and a failed node says its first line', async () => {
    const h = harness({ status: statusBody('failed') });
    h.shell.start();
    await settle();
    expect(h.shell.view.value.frameText).toBe('The preview node failed: boom');
  });

  it('shows the frame waiting text when the status has no node part, and the status bar still updates', async () => {
    const h = harness({
      status: { bundle: null, changesetSize: 3, renderMode: 'shared' },
    });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.status).toBeDefined());
    expect(h.shell.view.value.frameText).toBe(en.frameWaiting);
  });

  it('passes on the counts of changed files and of overwritten documents of each status answer', async () => {
    const changesetCounted = vi.fn();
    const h = harness({
      status: statusBody('starting', {
        changesetSize: 2,
        overwrittenSize: 1,
      }),
      changesetCounted,
    });
    h.shell.start();
    await settle();
    expect(changesetCounted.mock.calls).toStrictEqual([[2, 1]]);
    h.setStatus(statusBody('starting', { changesetSize: null }));
    h.fireTimers();
    await settle();
    expect(changesetCounted.mock.calls).toStrictEqual([
      [2, 1],
      [null, null],
    ]);
  });

  it('shows the status bar texts of each answer', async () => {
    const h = harness({
      status: statusBody('starting', {
        changesetSize: 1,
        renderMode: 'fresh',
      }),
    });
    h.shell.start();
    await settle();
    expect(h.shell.view.value.status).toStrictEqual({
      build: undefined,
      sync: undefined,
      syncDetail: undefined,
      buildsOff: undefined,
      building: false,
    });
  });

  it('writes the status bar and the node text again in the language shown now, at relabel', async () => {
    let texts: Strings = en;
    const h = harness({
      status: statusBody('starting', {
        changesetSize: 1,
        renderMode: 'fresh',
        lastSync: '2026-12-06T10:05:09Z',
      }),
      strings: () => texts,
    });
    h.shell.start();
    await settle();
    texts = es;
    h.shell.relabel();
    expect(h.shell.view.value.status).toStrictEqual({
      build: undefined,
      sync: 'Sincronizado: 10:05',
      syncDetail: 'Sincronizado: 10:05:09',
      buildsOff: undefined,
      building: false,
    });
    expect(h.shell.view.value.frameText).toBe(
      'El nodo de vista previa se está iniciando.',
    );
  });

  it('writes the waiting text again at relabel before any status, and no frame text once the node is ready', async () => {
    let texts: Strings = en;
    const h = harness({ status: statusBody('ready'), strings: () => texts });
    texts = es;
    h.shell.relabel();
    expect(h.shell.view.value.frameText).toBe(es.frameWaiting);
    expect(h.shell.view.value.status).toBeUndefined();
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.shell.relabel();
    expect(h.shell.view.value.frameText).toBeUndefined();
  });

  it('keeps the own document and the names of the newest render, and none from a render that sent no names', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: {
        type: 'preview:rendered',
        path: '/producto/x',
        documents: ['products/x', 'products/y'],
        limits: [],
        renderMs: 1,
        own: { document: 'products/x', rule: 'props' },
        named: ['products/x', 'products/y'],
      },
    });
    expect(h.shell.view.value.pageOwn).toStrictEqual({
      document: 'products/x',
      rule: 'props',
    });
    expect(h.shell.view.value.pageNamed).toStrictEqual([
      'products/x',
      'products/y',
    ]);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/producto/x', ['products/x']),
    });
    expect(h.shell.view.value.pageOwn).toBeUndefined();
    expect(h.shell.view.value.pageNamed).toBeUndefined();
  });

  it('writes the image and Markdown notes again in the language shown now, at relabel', async () => {
    let texts: Strings = en;
    const h = harness({ status: statusBody('ready'), strings: () => texts });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: {
        type: 'preview:rendered',
        path: '/blog',
        documents: ['blog/a'],
        limits: ['image-placeholder', 'markdown-plugins'],
        renderMs: 12345,
      },
    });
    expect(h.shell.view.value.message).toBeUndefined();
    texts = es;
    h.shell.relabel();
    expect({
      placeholder: h.shell.view.value.placeholder,
      markdownPlugins: h.shell.view.value.markdownPlugins,
    }).toStrictEqual({
      placeholder: 'falta una imagen, se muestra un marcador',
      markdownPlugins:
        'Markdown mostrado sin los plugins ni el resaltado del sitio',
    });
    texts = en;
    h.shell.relabel();
    expect(h.shell.view.value.message).toBeUndefined();
    expect(h.shell.view.value.placeholder).toBe(
      'image missing, placeholder shown',
    );
  });

  it('shows no message when a page is ready, and leaves out notes a render did not show', async () => {
    let texts: Strings = en;
    const h = harness({ status: statusBody('ready'), strings: () => texts });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/blog') });
    texts = es;
    h.shell.relabel();
    expect(h.shell.view.value.message).toBeUndefined();
    expect(h.shell.view.value.placeholder).toBeUndefined();
    expect(h.shell.view.value.markdownPlugins).toBeUndefined();
  });

  it('writes a render failure again at relabel, with the server text as the server wrote it', async () => {
    let texts: Strings = en;
    const h = harness({ status: statusBody('ready'), strings: () => texts });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: {
        type: 'preview:error',
        path: '/blog',
        status: 500,
        message: '{"message":"title is not a string"}',
      },
    });
    expect(h.shell.view.value.message).toStrictEqual({
      level: 'error',
      text: 'Could not render /blog: title is not a string',
    });
    texts = es;
    h.shell.relabel();
    expect(h.shell.view.value.message).toStrictEqual({
      level: 'error',
      text: 'No se pudo renderizar /blog: title is not a string',
    });
  });

  it('brings back no cleared message at relabel', async () => {
    let texts: Strings = en;
    const h = harness({ status: statusBody('ready'), strings: () => texts });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    const send = (data: object): void =>
      h.deliver({ source: h.frame, origin: ORIGIN, data });
    send({
      type: 'preview:error',
      path: '/blog',
      status: 500,
      message: '{"message":"title is not a string"}',
    });
    expect(h.shell.view.value.message).toBeDefined();
    send(renderedOf('/blog', ['blog/a']));
    expect(h.shell.view.value.message).toBeUndefined();
    texts = es;
    h.shell.relabel();
    expect(h.shell.view.value.message).toBeUndefined();
  });

  it('brings back no message that a page with no address cleared, at relabel', async () => {
    let texts: Strings = en;
    const h = harness({ status: statusBody('ready'), strings: () => texts });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    const send = (data: object): void =>
      h.deliver({ source: h.frame, origin: ORIGIN, data });
    send({
      type: 'preview:error',
      path: '/blog',
      status: 500,
      message: '{"message":"title is not a string"}',
    });
    expect(h.shell.view.value.message).toBeDefined();
    send({ type: 'preview:missing', path: '/gone' });
    expect(h.shell.view.value.noPage).toBe(true);
    expect(h.shell.view.value.message).toBeUndefined();
    texts = es;
    h.shell.relabel();
    expect(h.shell.view.value.message).toBeUndefined();
  });

  it('brings back no message that a missing page cleared, at relabel', async () => {
    let texts: Strings = en;
    const h = harness({ status: statusBody('ready'), strings: () => texts });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    const send = (data: object): void =>
      h.deliver({ source: h.frame, origin: ORIGIN, data });
    send({
      type: 'preview:error',
      path: '/blog',
      status: 500,
      message: '{"message":"title is not a string"}',
    });
    expect(h.shell.view.value.message).toBeDefined();
    send({ type: 'preview:error', path: '/blog', status: 404, message: '' });
    expect(h.shell.view.value.pageMissing).toBe(true);
    expect(h.shell.view.value.message).toBeUndefined();
    texts = es;
    h.shell.relabel();
    expect(h.shell.view.value.message).toBeUndefined();
  });

  it('shows the plain request text when no answer came', async () => {
    const h = harness({
      status: statusBody('starting'),
      replies: (url) => {
        if (url.startsWith('/api/overlay'))
          throw new TypeError('Failed to fetch');
        return { status: 200, body: statusBody('starting') };
      },
    });
    await h.shell.refreshOverlay();
    expect(h.shell.view.value.message).toStrictEqual({
      level: 'error',
      text: en.requestFailed,
    });
  });

  it('writes a failed overlay read again at relabel, with the server text as it is', async () => {
    let texts: Strings = en;
    const state = {
      overlay: { status: 500, body: { message: 'bad overlay' } },
    };
    const h = harness({
      status: statusBody('starting'),
      strings: () => texts,
      replies: (url) =>
        url.startsWith('/api/overlay')
          ? state.overlay
          : { status: 200, body: statusBody('starting') },
    });
    await h.shell.refreshOverlay();
    expect(h.shell.view.value.message?.text).toBe(
      'The server answered with an error: bad overlay',
    );
    texts = es;
    h.shell.relabel();
    expect(h.shell.view.value.message).toStrictEqual({
      level: 'error',
      text: 'El servidor respondió con un error: bad overlay',
    });
  });

  it('shows a reported message, and writes it again at relabel', () => {
    let texts: Strings = en;
    const h = harness({ strings: () => texts });
    h.shell.report('error', (strings) => strings.languageLoadFailed);
    expect(h.shell.view.value.message).toStrictEqual({
      level: 'error',
      text: 'Could not load that language.',
    });
    texts = es;
    h.shell.relabel();
    expect(h.shell.view.value.message).toStrictEqual({
      level: 'error',
      text: 'No se pudo cargar ese idioma.',
    });
  });

  it('shows no message at relabel when there was none', () => {
    let texts: Strings = en;
    const h = harness({ strings: () => texts });
    texts = es;
    h.shell.relabel();
    expect(h.shell.view.value.message).toBeUndefined();
  });

  it('keeps the frame text of a node that is not ready, and clears it when ready', async () => {
    const h = harness({ status: statusBody('starting') });
    h.shell.start();
    await settle();
    h.setStatus(statusBody('ready'));
    h.fireTimers();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    expect(h.shell.view.value.frameText).toBeUndefined();
  });

  it('shows the origin message alone on another origin, and asks no more', async () => {
    const h = harness({
      status: statusBody('ready'),
      replies: (url) => {
        if (url.startsWith('/api/status'))
          return { status: 200, body: statusBody('ready') };
        if (url.startsWith('/api/overlay'))
          return { status: 200, body: OVERLAY };
        return {
          status: 403,
          body: {
            error: 'cross-origin',
            message: 'not origins.cms',
            cmsOrigin: 'http://cms.localhost:4400',
          },
        };
      },
    });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.originOnly).toBe(true));
    expect(h.shell.view.value.cmsOrigin).toBe('http://cms.localhost:4400');
    expect(h.shell.view.value.frameSrc).toBeUndefined();
    expect(h.shell.view.value.frameText).toBeUndefined();
    h.setStatus({ ...statusBody('ready'), renderMode: 'shared' });
    h.fireTimers();
    await settle();
    expect(urlCalls(h)).toHaveLength(1);
    h.shell.relabel();
    expect(h.shell.view.value.frameText).toBeUndefined();
  });

  it('keeps the status of an origin-only view empty, however the node answers', async () => {
    let answer: unknown = statusBody('ready');
    const h = harness({
      replies: (url) => {
        if (url.startsWith('/api/status')) return { status: 200, body: answer };
        if (url.startsWith('/api/overlay'))
          return { status: 200, body: OVERLAY };
        return {
          status: 403,
          body: { error: 'cross-origin', message: 'not origins.cms' },
        };
      },
    });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.originOnly).toBe(true));
    expect(h.shell.view.value.cmsOrigin).toBeUndefined();
    const statusBefore = h.shell.view.value.status;
    answer = { ...statusBody('ready'), renderMode: 'shared' };
    const statusCalls = () =>
      h.calls.filter((url) => url.startsWith('/api/status')).length;
    const before = statusCalls();
    await vi.waitFor(() => {
      h.fireTimers();
      expect(statusCalls()).toBeGreaterThan(before);
    });
    await settle();
    expect(h.shell.view.value.status).toBe(statusBefore);
  });

  it('reloads the frame when a ready read names a new bundle id, even without a not-ready read', async () => {
    let status: unknown = statusBody('ready');
    let token = 0;
    const h = harness({
      status,
      replies: (url) => {
        if (url.startsWith('/api/status')) return { status: 200, body: status };
        if (url.startsWith('/api/overlay'))
          return { status: 200, body: OVERLAY };
        if (url.startsWith('/api/preview-url'))
          return {
            status: 200,
            body: {
              url: `${ORIGIN}/?preview_token=t${++token}`,
              origin: ORIGIN,
            },
          };
        return { status: 404, body: {} };
      },
    });
    h.shell.start();
    await vi.waitFor(() =>
      expect(h.shell.view.value.frameSrc).toBe(`${ORIGIN}/?preview_token=t1`),
    );
    expect(urlCalls(h)).toHaveLength(1);
    expect(h.shell.view.value.frameBuild).toBe('b1');
    // The page loading itself again is not a load the shell asked for.
    const loads = h.shell.view.value.frameLoads;
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/') });
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/') });
    expect(h.shell.view.value.frameLoads).toBe(loads);

    status = statusBody('ready');
    h.setStatus(status);
    h.fireTimers();
    await settle();
    expect(urlCalls(h)).toHaveLength(1);

    status = statusBody('ready', {
      node: { state: 'ready', bundleId: 'b2', error: null },
    });
    h.setStatus(status);
    h.fireTimers();
    await vi.waitFor(() => expect(urlCalls(h)).toHaveLength(2));
    expect(h.shell.view.value.frameSrc).toBe(`${ORIGIN}/?preview_token=t2`);

    h.fireTimers();
    await settle();
    expect(urlCalls(h)).toHaveLength(2);
    await vi.waitFor(() => expect(h.shell.view.value.frameBuild).toBe('b2'));
  });

  it('discards an old openPreview answer released last after a swap and a newer answer', async () => {
    const p = heldPreview();
    p.shell.start();
    await vi.waitFor(() => expect(p.previewRequests).toHaveLength(1));
    p.urlAnswers[0]?.();
    await vi.waitFor(() =>
      expect(p.shell.view.value.frameSrc).toBe(`${ORIGIN}/?preview_token=t1`),
    );

    p.shell.reload();
    await vi.waitFor(() => expect(p.previewRequests).toHaveLength(2));
    p.runTimer();
    await vi.waitFor(() => expect(p.statusAnswers).toHaveLength(1));
    p.statusAnswers[0]?.(
      statusBody('ready', {
        node: { state: 'ready', bundleId: 'b2', error: null },
      }),
    );
    await vi.waitFor(() => expect(p.previewRequests).toHaveLength(3));
    p.urlAnswers[2]?.();
    await vi.waitFor(() =>
      expect(p.shell.view.value.frameSrc).toBe(`${ORIGIN}/?preview_token=t3`),
    );

    // The old openPreview answers last: it must not overwrite the newer frame URL or the bundle it was requested for.
    p.urlAnswers[1]?.();
    await settle();
    expect(p.shell.view.value.frameSrc).toBe(`${ORIGIN}/?preview_token=t3`);
    expect(p.previewRequests).toHaveLength(3);

    // The frame already shows the new bundle, so a read naming it does not reload it.
    p.runTimer();
    await vi.waitFor(() => expect(p.statusAnswers).toHaveLength(2));
    p.statusAnswers[1]?.(
      statusBody('ready', {
        node: { state: 'ready', bundleId: 'b2', error: null },
      }),
    );
    await settle();
    expect(p.previewRequests).toHaveLength(3);
  });

  it('starts a new openPreview for the new bundle while the old one is still held', async () => {
    const p = heldPreview();
    p.shell.start();
    await vi.waitFor(() => expect(p.previewRequests).toHaveLength(1));
    p.runTimer();
    await vi.waitFor(() => expect(p.statusAnswers).toHaveLength(1));
    p.statusAnswers[0]?.(
      statusBody('ready', {
        node: { state: 'ready', bundleId: 'b2', error: null },
      }),
    );
    await vi.waitFor(() => expect(p.previewRequests).toHaveLength(2));
    p.urlAnswers[1]?.();
    await vi.waitFor(() =>
      expect(p.shell.view.value.frameSrc).toBe(`${ORIGIN}/?preview_token=t2`),
    );

    p.urlAnswers[0]?.();
    await settle();
    expect(p.shell.view.value.frameSrc).toBe(`${ORIGIN}/?preview_token=t2`);
    expect(p.previewRequests).toHaveLength(2);
  });

  it('installs the newer overlay when the older read answers last', async () => {
    const { h, state } = heldOverlayShell();
    await startedOnOverlay(h);
    state.overlay = overlayWith('Old');
    const older = h.shell.refreshOverlay();
    state.overlay = overlayWith('New');
    const newer = h.shell.refreshOverlay();
    await vi.waitFor(() => expect(h.overlayAnswers).toHaveLength(3));

    h.overlayAnswers[2]?.();
    await newer;
    h.fireTimers();
    expect(h.frame.postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: 'preview:draft',
        documents: { 'blog/a': { title: 'New' } },
      }),
      ORIGIN,
    );
    const posts = h.frame.postMessage.mock.calls.length;

    h.overlayAnswers[1]?.();
    await older;
    h.fireTimers();
    expect(h.frame.postMessage).toHaveBeenCalledTimes(posts);
  });

  it('installs the newer overlay when the older read answers first', async () => {
    const { h, state } = heldOverlayShell();
    await startedOnOverlay(h);
    state.overlay = overlayWith('Old');
    const older = h.shell.refreshOverlay();
    state.overlay = overlayWith('New');
    const newer = h.shell.refreshOverlay();
    await vi.waitFor(() => expect(h.overlayAnswers).toHaveLength(3));

    h.overlayAnswers[1]?.();
    await older;
    h.fireTimers();
    expect(h.frame.postMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'preview:draft',
        documents: { 'blog/a': { title: 'Old' } },
      }),
      ORIGIN,
    );
    const posts = h.frame.postMessage.mock.calls.length;

    h.overlayAnswers[2]?.();
    await newer;
    h.fireTimers();
    expect(h.frame.postMessage).toHaveBeenCalledTimes(posts + 1);
    expect(h.frame.postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: 'preview:draft',
        documents: { 'blog/a': { title: 'New' } },
      }),
      ORIGIN,
    );
  });

  it('keeps the installed overlay when the newer read fails, and drops an older read that succeeds after it', async () => {
    const { h, state } = heldOverlayShell();
    await startedOnOverlay(h);
    state.overlay = overlayWith('Old');
    const older = h.shell.refreshOverlay();
    state.overlay = { status: 500, body: { message: 'bad overlay' } };
    const newer = h.shell.refreshOverlay();
    await vi.waitFor(() => expect(h.overlayAnswers).toHaveLength(3));

    h.overlayAnswers[2]?.();
    await newer;
    expect(h.shell.view.value.message).toStrictEqual({
      level: 'error',
      text: 'The server answered with an error: bad overlay',
    });
    h.fireTimers();
    const posts = h.frame.postMessage.mock.calls.length;

    h.overlayAnswers[1]?.();
    await older;
    expect(h.shell.view.value.message).toStrictEqual({
      level: 'error',
      text: 'The server answered with an error: bad overlay',
    });
    h.fireTimers();
    expect(h.frame.postMessage).toHaveBeenCalledTimes(posts);
    expect(h.frame.postMessage).not.toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: 'preview:draft',
        documents: { 'blog/a': { title: 'Old' } },
      }),
      ORIGIN,
    );
  });

  it('shows no error when an older read fails after a newer one succeeded', async () => {
    const { h, state } = heldOverlayShell();
    await startedOnOverlay(h);
    state.overlay = { status: 500, body: { message: 'bad overlay' } };
    const older = h.shell.refreshOverlay();
    state.overlay = overlayWith('New');
    const newer = h.shell.refreshOverlay();
    await vi.waitFor(() => expect(h.overlayAnswers).toHaveLength(3));

    h.overlayAnswers[2]?.();
    await newer;
    const view = h.shell.view.value;
    h.overlayAnswers[1]?.();
    await older;
    expect(h.shell.view.value).toStrictEqual(view);
    expect(h.shell.view.value.message).toBeUndefined();
    h.fireTimers();
    expect(h.frame.postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: 'preview:draft',
        documents: { 'blog/a': { title: 'New' } },
      }),
      ORIGIN,
    );
  });

  it('drops an overlay read that answers after the node left the bundle it was read for', async () => {
    const { h, state } = heldOverlayShell();
    await startedOnOverlay(h);
    state.overlay = overlayWith('Old');
    const read = h.shell.refreshOverlay();
    await vi.waitFor(() => expect(h.overlayAnswers).toHaveLength(2));

    state.status = statusBody('starting');
    h.fireTimers();
    await vi.waitFor(() => expect(h.shell.view.value.frameText).toBeDefined());
    h.fireTimers();
    const posts = h.frame.postMessage.mock.calls.length;

    h.overlayAnswers[1]?.();
    await read;
    h.fireTimers();
    expect(h.frame.postMessage).toHaveBeenCalledTimes(posts);
  });

  it('asks again on the next read after a failed URL request, and says why', async () => {
    let refused = true;
    const h = harness({
      replies: (url) => {
        if (url.startsWith('/api/status'))
          return { status: 200, body: statusBody('ready') };
        if (url.startsWith('/api/overlay'))
          return { status: 200, body: OVERLAY };
        if (refused)
          return {
            status: 500,
            body: { error: 'x', code: 'x', message: 'no' },
          };
        return {
          status: 200,
          body: { url: `${ORIGIN}/?preview_token=t2`, origin: ORIGIN },
        };
      },
    });
    h.shell.start();
    await vi.waitFor(() =>
      expect(h.shell.view.value.message).toStrictEqual({
        level: 'error',
        text: 'The server answered with an error: no',
      }),
    );
    expect(h.shell.view.value.frameSrc).toBeUndefined();
    refused = false;
    h.fireTimers();
    await vi.waitFor(() =>
      expect(h.shell.view.value.frameSrc).toBe(`${ORIGIN}/?preview_token=t2`),
    );
  });

  it('keeps going when the overlay cannot be read, and says so as an error', async () => {
    const h = harness({
      replies: (url) => {
        if (url.startsWith('/api/status'))
          return { status: 200, body: statusBody('ready') };
        if (url.startsWith('/api/overlay'))
          return { status: 500, body: { message: 'bad overlay' } };
        return {
          status: 200,
          body: { url: `${ORIGIN}/?preview_token=t1`, origin: ORIGIN },
        };
      },
    });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    expect(h.shell.view.value.message).toStrictEqual({
      level: 'error',
      text: 'The server answered with an error: bad overlay',
    });
  });

  it('posts the saved working copy of the overlay to the frame', async () => {
    const saved = { documents: { 'blog/a': { title: 'Saved' } }, media: {} };
    const h = harness({
      status: statusBody('ready'),
      replies: (url) => {
        if (url.startsWith('/api/status'))
          return { status: 200, body: statusBody('ready') };
        if (url.startsWith('/api/overlay')) return { status: 200, body: saved };
        return {
          status: 200,
          body: { url: `${ORIGIN}/?preview_token=t1`, origin: ORIGIN },
        };
      },
    });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: { type: 'preview:ready', path: '/', protocol: PROTOCOL_VERSION },
    });
    h.fireTimers();
    expect(h.frame.postMessage.mock.calls).toStrictEqual([
      [{ type: 'preview:edit-clicks', on: true }, ORIGIN],
      [
        {
          type: 'preview:draft',
          protocol: PROTOCOL_VERSION,
          documents: { 'blog/a': { title: 'Saved' } },
          media: {},
          draftId: 1,
        },
        ORIGIN,
      ],
    ]);
  });

  it('posts nothing before the URL names an origin', async () => {
    const h = harness({
      status: statusBody('ready'),
      replies: (url) => {
        if (url.startsWith('/api/status'))
          return { status: 200, body: statusBody('ready') };
        if (url.startsWith('/api/overlay'))
          return { status: 200, body: OVERLAY };
        return { status: 500, body: { error: 'x', code: 'x', message: 'no' } };
      },
    });
    h.shell.start();
    await vi.waitFor(() =>
      expect(h.shell.view.value.message?.text).toBe(
        'The server answered with an error: no',
      ),
    );
    h.fireTimers();
    expect(h.frame.postMessage).not.toHaveBeenCalled();
  });

  it('posts nothing while there is no frame', async () => {
    const h = harness({ status: statusBody('ready'), frameMissing: true });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.fireTimers();
    expect(h.frame.postMessage).not.toHaveBeenCalled();
  });

  it('starts in Edit, sends edit-clicks after each ready from the choice, and saves each change', async () => {
    const saveClickToField = vi.fn();
    const h = harness({ status: statusBody('ready'), saveClickToField });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    expect(h.shell.clickToField.value).toBe(true);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: { type: 'preview:ready', path: '/', protocol: PROTOCOL_VERSION },
    });
    expect(h.frame.postMessage).toHaveBeenCalledExactlyOnceWith(
      { type: 'preview:edit-clicks', on: true },
      ORIGIN,
    );
    h.shell.setClickToField(false);
    expect(h.shell.clickToField.value).toBe(false);
    expect(saveClickToField).toHaveBeenLastCalledWith(false);
    expect(h.frame.postMessage).toHaveBeenLastCalledWith(
      { type: 'preview:edit-clicks', on: false },
      ORIGIN,
    );
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: {
        type: 'preview:ready',
        path: '/blog',
        protocol: PROTOCOL_VERSION,
      },
    });
    expect(h.frame.postMessage).toHaveBeenCalledTimes(3);
    expect(h.frame.postMessage).toHaveBeenLastCalledWith(
      { type: 'preview:edit-clicks', on: false },
      ORIGIN,
    );
    h.shell.setClickToField(true);
    expect(saveClickToField).toHaveBeenLastCalledWith(true);
    expect(h.frame.postMessage).toHaveBeenLastCalledWith(
      { type: 'preview:edit-clicks', on: true },
      ORIGIN,
    );
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: {
        type: 'preview:ready',
        path: '/faq',
        protocol: PROTOCOL_VERSION,
      },
    });
    expect(h.frame.postMessage).toHaveBeenCalledTimes(5);
    expect(h.frame.postMessage).toHaveBeenLastCalledWith(
      { type: 'preview:edit-clicks', on: true },
      ORIGIN,
    );

    const startedBrowse = harness({
      status: statusBody('ready'),
      clickToField: false,
    });
    startedBrowse.shell.start();
    await vi.waitFor(() =>
      expect(startedBrowse.shell.view.value.frameSrc).toBeDefined(),
    );
    startedBrowse.deliver({
      source: startedBrowse.frame,
      origin: ORIGIN,
      data: { type: 'preview:ready', path: '/', protocol: PROTOCOL_VERSION },
    });
    expect(startedBrowse.frame.postMessage).toHaveBeenCalledExactlyOnceWith(
      { type: 'preview:edit-clicks', on: false },
      ORIGIN,
    );
  });

  it('drops a click the preview sends after the switch to Browse, and keeps the last Edit click', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: { type: 'preview:ready', path: '/', protocol: PROTOCOL_VERSION },
    });
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: {
        type: 'preview:click',
        x: 0,
        y: 0,
        target: 'text',
        text: 'Intro',
        tag: 'P',
      },
    });
    const editClick = h.shell.click.value;
    expect(editClick).toStrictEqual({
      type: 'preview:click',
      x: 0,
      y: 0,
      target: 'text',
      text: 'Intro',
      tag: 'P',
    });
    h.shell.setClickToField(false);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: {
        type: 'preview:click',
        x: 0,
        y: 0,
        target: 'text',
        text: 'Read More',
        tag: 'A',
      },
    });
    expect(h.shell.click.value).toBe(editClick);
  });

  it('keeps the shown field map of the current page, and clears it on a ready or a mismatch', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    expect(h.shell.shown.value).toBeUndefined();
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/blog') });
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a']),
    });
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf(
        '/other',
        { 'blog/a': { body: [['title']], head: [] } },
        true,
      ),
    });
    expect(h.shell.shown.value).toBeUndefined();
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf(
        '/blog',
        {
          'blog/a': {
            body: [['title']],
            head: [['meta']],
            allocated: [['title']],
          },
        },
        true,
      ),
    });
    expect(h.shell.shown.value?.path).toBe('/blog');
    expect(h.shell.shown.value?.complete).toBe(true);
    expect(h.shell.shown.value?.documents.get('blog/a')).toStrictEqual({
      body: [['title']],
      head: [['meta']],
      allocated: [['title']],
      own: [['title']],
      parts: [],
      unsure: [],
      skipped: [],
      places: [],
    });
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/blog') });
    expect(h.shell.shown.value).toBeUndefined();
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf(
        '/blog',
        { 'blog/a': { body: [['title']], head: [] } },
        true,
      ),
    });
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: { type: 'preview:ready', path: '/blog', protocol: 1 },
    });
    expect(h.shell.shown.value).toBeUndefined();
    expect(h.shell.evidence.value).toBeUndefined();
  });

  it('takes the split basis only from a complete probe, and an incomplete answer clears it', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/blog') });
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a', 'blog/b']),
    });
    const documents = {
      'blog/a': { body: [['title']], head: [], allocated: [['title']] },
      'blog/b': { body: [], head: [], allocated: [['title']] },
    };
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf('/blog', documents, false),
    });
    expect(h.shell.shown.value?.complete).toBe(false);
    expect(h.shell.evidence.value).toBeUndefined();
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf('/blog', documents, true),
    });
    expect(h.shell.evidence.value?.complete).toBe(true);
    expect(
      h.shell.evidence.value?.documents.get('blog/b')?.allocated,
    ).toStrictEqual([['title']]);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf('/blog', documents, false),
    });
    expect(h.shell.evidence.value).toBeUndefined();
  });

  it('drops a shown answer for reads a newer render replaced, so an older probe never overwrites a newer one', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/blog') });
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a']),
    });
    const documents = {
      'blog/a': { body: [['title']], head: [], allocated: [['title']] },
    };
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf('/blog', documents, true),
    });
    const newest = h.shell.evidence.value;
    expect(newest?.complete).toBe(true);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/c']),
    });
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf('/blog', documents, true),
    });
    // The render of another key drops the evidence of the old key, and the old answer is not installed.
    expect(h.shell.evidence.value).toBeUndefined();
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf(
        '/blog',
        { 'blog/c': { body: [], head: [], allocated: [['title']] } },
        true,
      ),
    });
    expect(h.shell.evidence.value?.documents.has('blog/c')).toBe(true);
    expect(h.shell.evidence.value).not.toBe(newest);
  });

  it('drops a shown answer for another page, and keeps the split basis across a reload of the same page', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/blog') });
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a']),
    });
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf(
        '/blog',
        { 'blog/a': { body: [], head: [], allocated: [['title']] } },
        true,
      ),
    });
    const basis = h.shell.evidence.value;
    expect(basis?.path).toBe('/blog');
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/blog') });
    expect(h.shell.evidence.value).toBe(basis);
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/home') });
    expect(h.shell.evidence.value).toBeUndefined();
  });

  it('installs the collections of a render with its documents, and an older render with its own', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/blog') });
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a', 'blog/b'], ['blog']),
    });
    expect(h.shell.view.value.documents).toStrictEqual(['blog/a', 'blog/b']);
    expect(h.shell.view.value.collections).toStrictEqual(['blog']);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['x/y'], ['x'], 999),
    });
    expect(h.shell.view.value.documents).toStrictEqual(['blog/a', 'blog/b']);
    expect(h.shell.view.value.collections).toStrictEqual(['blog']);
  });

  it('ignores a render of an older draft: the documents, the collections and the split basis stay with the newest current render', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/blog') });
    sendDraft(h);
    sendDraft(h);
    // The newest draft renders first, then the older one arrives.
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/b'], ['post'], 2),
    });
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf(
        '/blog',
        { 'blog/b': { body: [['title']], head: [], allocated: [['title']] } },
        true,
        2,
      ),
    });
    const basis = h.shell.evidence.value;
    expect(basis?.complete).toBe(true);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a'], ['blog'], 1),
    });
    expect(h.shell.view.value.documents).toStrictEqual(['blog/b']);
    expect(h.shell.view.value.collections).toStrictEqual(['post']);
    expect(h.shell.evidence.value).toBe(basis);
  });

  it("drops a probe answer of an older draft whose reads differ from the newest render's, and keeps the evidence", async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/blog') });
    sendDraft(h);
    sendDraft(h);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a'], [], 1),
    });
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a', 'blog/b'], [], 2),
    });
    // The probe of draft 1 answers while draft 2 is newest: its reads are a subset of draft 2's, but not its probe key.
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf(
        '/blog',
        { 'blog/a': { body: [['title']], head: [], allocated: [['title']] } },
        true,
        1,
      ),
    });
    expect(h.shell.evidence.value).toBeUndefined();
    expect(h.shell.shown.value).toBeUndefined();
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf(
        '/blog',
        {
          'blog/a': { body: [['title']], head: [], allocated: [['title']] },
          'blog/b': { body: [], head: [], allocated: [['title']] },
        },
        true,
        2,
      ),
    });
    const basis = h.shell.evidence.value;
    const shownBefore = h.shell.shown.value;
    expect(basis?.documents.get('blog/b')?.body).toStrictEqual([]);
    // An old empty answer, and an old incomplete one, are dropped as well: they keep the accepted evidence.
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf('/blog', {}, true, 1),
    });
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf('/blog', {}, false, 1),
    });
    expect(h.shell.evidence.value).toBe(basis);
    expect(h.shell.shown.value).toBe(shownBefore);
  });

  it('drops a probe answer that arrives after a page mismatch, which probes nothing', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/blog') });
    sendDraft(h);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a'], [], 1),
    });
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf(
        '/blog',
        { 'blog/a': { body: [['title']], head: [], allocated: [['title']] } },
        true,
        1,
      ),
    });
    expect(h.shell.evidence.value?.complete).toBe(true);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: { type: 'preview:ready', path: '/blog', protocol: 1 },
    });
    expect(h.shell.evidence.value).toBeUndefined();
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf(
        '/blog',
        { 'blog/a': { body: [['title']], head: [], allocated: [['title']] } },
        true,
        1,
      ),
    });
    expect(h.shell.evidence.value).toBeUndefined();
    expect(h.shell.shown.value).toBeUndefined();
  });

  it('accepts a probe answer of a superseded draft with the same probe key: the same page state, carrying that draft', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/blog') });
    sendDraft(h);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a', 'blog/b'], [], 1),
    });
    // Draft 2 renders the same page and reads before the probe of draft 1 answers.
    sendDraft(h);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a', 'blog/b'], [], 2),
    });
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf(
        '/blog',
        {
          'blog/a': { body: [['title']], head: [], allocated: [['title']] },
          'blog/b': { body: [], head: [], allocated: [['title']] },
        },
        true,
        1,
      ),
    });
    expect(h.shell.evidence.value?.complete).toBe(true);
    expect(h.shell.evidence.value?.documents.get('blog/a')?.body).toStrictEqual(
      [['title']],
    );
  });

  it('drops a superseded answer with another probe key, and the evidence of the key the page left', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/blog') });
    sendDraft(h);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/x'], [], 1),
    });
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf(
        '/blog',
        { 'blog/x': { body: [['title']], head: [], allocated: [['title']] } },
        true,
        1,
      ),
    });
    const accepted = h.shell.evidence.value;
    expect(accepted?.documents.has('blog/x')).toBe(true);
    // Draft 2 reads blog/a, and draft 3 reads blog/a and blog/b: the probe of draft 2 answers after draft 3 renders.
    sendDraft(h);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a'], [], 2),
    });
    sendDraft(h);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a', 'blog/b'], [], 3),
    });
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf(
        '/blog',
        { 'blog/a': { body: [['title']], head: [], allocated: [['title']] } },
        true,
        2,
      ),
    });
    // Draft 2 changed the key, so the evidence of draft 1's key is gone; draft 2's answer is then outside the run.
    expect(h.shell.evidence.value).toBeUndefined();
  });

  it('forgets the renders of a page instance at its ready, so a draft of the old instance cannot answer', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/blog') });
    sendDraft(h);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a'], [], 1),
    });
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/blog') });
    sendDraft(h);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a'], [], 2),
    });
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf(
        '/blog',
        { 'blog/a': { body: [['title']], head: [], allocated: [['title']] } },
        true,
        1,
      ),
    });
    expect(h.shell.evidence.value).toBeUndefined();
    expect(h.shell.shown.value).toBeUndefined();
  });

  it('forgets the renders of an old bundle at the bundle change, so a draft of the old bundle cannot answer', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/blog') });
    sendDraft(h);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a'], [], 1),
    });
    h.setStatus({
      bundle: null,
      node: { state: 'ready', bundleId: 'b2', error: null },
    });
    for (const timer of h.timers)
      if (!timer.cancelled && !timer.done && timer.ms >= STATUS_POLL_MS) {
        timer.done = true;
        timer.run();
      }
    await vi.waitFor(() => expect(urlCalls(h)).toHaveLength(2));
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    // The new bundle's bridge has rendered draft 2, but has not announced its page: draft 1 is the old bundle's.
    sendDraft(h);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a'], [], 2),
    });
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf(
        '/blog',
        { 'blog/a': { body: [['title']], head: [], allocated: [['title']] } },
        true,
        1,
      ),
    });
    expect(h.shell.evidence.value).toBeUndefined();
    expect(h.shell.shown.value).toBeUndefined();
  });

  it('accepts a held answer for the first draft of 40 renders that share its key, so the split converges', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/blog') });
    // The probe of draft 1 is held while 40 drafts of the same page and reads render.
    for (let draft = 1; draft <= 40; draft += 1) {
      sendDraft(h);
      h.deliver({
        source: h.frame,
        origin: ORIGIN,
        data: renderedOf('/blog', ['blog/a'], [], draft),
      });
    }
    const answer = (draft: number, body: string[][]) =>
      shownOf(
        '/blog',
        { 'blog/a': { body, head: [], allocated: [['title']] } },
        true,
        draft,
      );
    // A draft in the middle of the run is accepted; the held answer for draft 1 resolves last and is accepted too.
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: answer(20, [['title']]),
    });
    expect(h.shell.evidence.value?.documents.get('blog/a')?.body).toStrictEqual(
      [['title']],
    );
    h.deliver({ source: h.frame, origin: ORIGIN, data: answer(1, []) });
    expect(h.shell.evidence.value?.documents.get('blog/a')?.body).toStrictEqual(
      [],
    );
    // A draft that was never rendered is past the run: its answer is dropped.
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: answer(41, [['title']]),
    });
    expect(h.shell.evidence.value?.documents.get('blog/a')?.body).toStrictEqual(
      [],
    );
  });

  it('drops the answer of a non-current draft of another key, though the run key comes back with a later render', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/blog') });
    // Draft 3 (key A) starts the run. Drafts 4 and 5 are sent; draft 4 (key B) renders non-current, then draft 5 (key A).
    sendDraft(h);
    sendDraft(h);
    sendDraft(h);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a'], [], 3),
    });
    sendDraft(h);
    sendDraft(h);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/b'], [], 4),
    });
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a'], [], 5),
    });
    // The probe of draft 4 (key B) answers in the gap: it is outside the run that draft 5 started, and is dropped.
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf(
        '/blog',
        { 'blog/b': { body: [['title']], head: [], allocated: [['title']] } },
        true,
        4,
      ),
    });
    expect(h.shell.evidence.value).toBeUndefined();
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf(
        '/blog',
        { 'blog/a': { body: [['title']], head: [], allocated: [['title']] } },
        true,
        5,
      ),
    });
    expect(h.shell.evidence.value?.documents.has('blog/a')).toBe(true);
  });

  it('accepts a later answer of an earlier draft of the same run, which is the same page state', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/blog') });
    sendDraft(h);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a'], [], 1),
    });
    sendDraft(h);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a'], [], 2),
    });
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf(
        '/blog',
        { 'blog/a': { body: [['title']], head: [], allocated: [['title']] } },
        true,
        2,
      ),
    });
    expect(h.shell.evidence.value?.documents.get('blog/a')?.body).toStrictEqual(
      [['title']],
    );
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf(
        '/blog',
        { 'blog/a': { body: [], head: [], allocated: [['title']] } },
        true,
        1,
      ),
    });
    expect(h.shell.evidence.value?.documents.get('blog/a')?.body).toStrictEqual(
      [],
    );
  });

  it('drops an answer of an older run once a render of another key starts a new run', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/blog') });
    sendDraft(h);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a'], [], 1),
    });
    sendDraft(h);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/b'], [], 2),
    });
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf(
        '/blog',
        { 'blog/a': { body: [['title']], head: [], allocated: [['title']] } },
        true,
        1,
      ),
    });
    expect(h.shell.evidence.value).toBeUndefined();
    expect(h.shell.shown.value).toBeUndefined();
  });

  it("accepts the newest render's own answer after a non-current render of another key ended its run", async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/blog') });
    sendDraft(h);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a'], [], 1),
    });
    sendDraft(h);
    sendDraft(h);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/b'], [], 2),
    });
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf(
        '/blog',
        { 'blog/a': { body: [['title']], head: [], allocated: [['title']] } },
        true,
        1,
      ),
    });
    expect(h.shell.evidence.value?.complete).toBe(true);
  });

  it("a non-current render of the run's key extends the run, and does not clear it", async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/blog') });
    sendDraft(h);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a'], [], 1),
    });
    sendDraft(h);
    sendDraft(h);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a'], [], 2),
    });
    // Draft 1 is the run's, and draft 2 joins it: the answers of both are accepted.
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf(
        '/blog',
        { 'blog/a': { body: [], head: [], allocated: [['title']] } },
        true,
        1,
      ),
    });
    expect(h.shell.evidence.value?.documents.get('blog/a')?.body).toStrictEqual(
      [],
    );
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf(
        '/blog',
        { 'blog/a': { body: [['title']], head: [], allocated: [['title']] } },
        true,
        2,
      ),
    });
    expect(h.shell.evidence.value?.documents.get('blog/a')?.body).toStrictEqual(
      [['title']],
    );
  });

  it('installs the split from the answer of a non-current draft of the run, arriving before a later current draft renders', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/blog') });
    // Draft 1 (key A) is current; draft 2 (key A) renders non-current, while draft 3 (key A) is already sent.
    sendDraft(h);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a'], [], 1),
    });
    sendDraft(h);
    sendDraft(h);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a'], [], 2),
    });
    // The answer for draft 2 arrives before draft 3 renders: it lies in the run [1, 2], whose key is the newest current key.
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf(
        '/blog',
        { 'blog/a': { body: [['title']], head: [], allocated: [['title']] } },
        true,
        2,
      ),
    });
    const installed = h.shell.evidence.value;
    expect(installed?.complete).toBe(true);
    expect(installed?.documents.get('blog/a')?.body).toStrictEqual([['title']]);
    // Draft 3 renders current with the same key: no later key change is needed, and the evidence is unchanged.
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a'], [], 3),
    });
    expect(h.shell.evidence.value).toBe(installed);
  });

  it('installs the split from the answer of a non-current draft of the run, arriving after a later current draft renders', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/blog') });
    sendDraft(h);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a'], [], 1),
    });
    sendDraft(h);
    sendDraft(h);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a'], [], 2),
    });
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a'], [], 3),
    });
    // The answer for draft 2 arrives after draft 3 renders: the run [1, 3] still holds draft 2, with the same key.
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf(
        '/blog',
        { 'blog/a': { body: [['title']], head: [], allocated: [['title']] } },
        true,
        2,
      ),
    });
    expect(h.shell.evidence.value?.complete).toBe(true);
    expect(h.shell.evidence.value?.documents.get('blog/a')?.body).toStrictEqual(
      [['title']],
    );
  });

  it('drops the evidence of the old key at a render of another key, and takes the answer of its first non-current draft once that key opens its run', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/blog') });
    // Draft 1 (key A) reads blog/a and blog/c: blog/a is read and not shown, blog/c is shown.
    sendDraft(h);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a', 'blog/c'], [], 1),
    });
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf(
        '/blog',
        {
          'blog/a': { body: [], head: [], allocated: [['title']] },
          'blog/c': { body: [['title']], head: [], allocated: [['title']] },
        },
        true,
        1,
      ),
    });
    expect(
      splitDocuments(['blog/a', 'blog/c'], h.shell.evidence.value, new Set())
        .notShown,
    ).toStrictEqual(['blog/a']);
    expect(markOf(h.shell.shown.value, 'blog/a', ['title'], TITLE)).toBe(
      'not-shown',
    );
    // Draft 2 (key B) renders non-current and ends the run; draft 3 (key B) renders current and opens the run from 2.
    sendDraft(h);
    sendDraft(h);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/b'], [], 2),
    });
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/b'], [], 3),
    });
    // Draft 3 changed the key: no answer for key B has come yet, so the evidence of key A is gone: no split, no negative
    // mark, and no document of key B.
    expect(h.shell.evidence.value).toBeUndefined();
    expect(
      splitDocuments(['blog/a', 'blog/c'], h.shell.evidence.value, new Set())
        .listed,
    ).toStrictEqual(['blog/a', 'blog/c']);
    expect(
      markOf(h.shell.shown.value, 'blog/a', ['title'], TITLE),
    ).toBeUndefined();
    // "Show in preview" keeps the body locator of key A's shown field: the bridge answers that request itself.
    expect(answerOf(h.shell.shown.value, 'blog/c', ['title'], 0)).toBe('own');
    expect(h.shell.shown.value?.documents.has('blog/b')).toBe(false);
    // The bridge probed key B once, for draft 2: its answer lies in the run [2, 3] and is the evidence of key B.
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf(
        '/blog',
        { 'blog/b': { body: [], head: [], allocated: [['title']] } },
        true,
        2,
      ),
    });
    expect(
      splitDocuments(['blog/b'], h.shell.evidence.value, new Set()).notShown,
    ).toStrictEqual(['blog/b']);
    expect(markOf(h.shell.shown.value, 'blog/b', ['title'], TITLE)).toBe(
      'not-shown',
    );
  });

  describe('a probe answer that comes before the run of its key opens', () => {
    /** A complete answer for blog/b: its title is allocated and not shown, so it carries a negative claim. */
    const notShownOf = (document: string, draftId: number) =>
      shownOf(
        '/blog',
        { [document]: { body: [], head: [], allocated: [['title']] } },
        true,
        draftId,
      );

    async function started(): Promise<Harness> {
      const h = harness({ status: statusBody('ready') });
      h.shell.start();
      await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
      h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/blog') });
      return h;
    }

    const render = (h: Harness, documents: string[], draftId: number): void =>
      h.deliver({
        source: h.frame,
        origin: ORIGIN,
        data: renderedOf('/blog', documents, [], draftId),
      });

    const answer = (h: Harness, document: string, draftId: number): void =>
      h.deliver({
        source: h.frame,
        origin: ORIGIN,
        data: notShownOf(document, draftId),
      });

    /** The split and the mark that the answer for blog/b sets, or nothing when no answer for key B was taken. */
    const claims = (h: Harness) => ({
      notShown: splitDocuments(['blog/b'], h.shell.evidence.value, new Set())
        .notShown,
      mark: markOf(h.shell.shown.value, 'blog/b', ['title'], TITLE),
    });
    const NONE = { notShown: [], mark: undefined };
    const TAKEN = { notShown: ['blog/b'], mark: 'not-shown' };

    it('another key: holds the answer of the non-current draft, and replays it when a current render of its key opens the run', async () => {
      const h = await started();
      // Draft 1 (key A) is current. Draft 2 (key B) renders non-current, since draft 3 (key B) is already sent.
      sendDraft(h);
      render(h, ['blog/a'], 1);
      sendDraft(h);
      sendDraft(h);
      render(h, ['blog/b'], 2);
      // The bridge's one probe of key B answers for draft 2 before draft 3 renders: no current render has key B yet.
      answer(h, 'blog/b', 2);
      expect(claims(h)).toStrictEqual(NONE);
      render(h, ['blog/b'], 3);
      expect(claims(h)).toStrictEqual(TAKEN);
    });

    it('another key: takes the answer of the non-current draft when it comes after a current render of its key', async () => {
      const h = await started();
      sendDraft(h);
      render(h, ['blog/a'], 1);
      sendDraft(h);
      sendDraft(h);
      render(h, ['blog/b'], 2);
      render(h, ['blog/b'], 3);
      expect(claims(h)).toStrictEqual(NONE);
      answer(h, 'blog/b', 2);
      expect(claims(h)).toStrictEqual(TAKEN);
    });

    it('same key, no run open: holds the answer of the non-current first draft, and replays it when the next draft opens the run', async () => {
      const h = await started();
      // Draft 2 is sent before draft 1 renders: draft 1 (key K) renders non-current with no run open.
      sendDraft(h);
      sendDraft(h);
      render(h, ['blog/b'], 1);
      answer(h, 'blog/b', 1);
      expect(claims(h)).toStrictEqual(NONE);
      render(h, ['blog/b'], 2);
      expect(claims(h)).toStrictEqual(TAKEN);
    });

    it('same key, no run open: takes the answer of the non-current first draft when it comes after the next draft opens the run', async () => {
      const h = await started();
      sendDraft(h);
      sendDraft(h);
      render(h, ['blog/b'], 1);
      render(h, ['blog/b'], 2);
      expect(claims(h)).toStrictEqual(NONE);
      answer(h, 'blog/b', 1);
      expect(claims(h)).toStrictEqual(TAKEN);
    });

    it('opens the run from the first non-current draft of its key, not a later one', async () => {
      const h = await started();
      sendDraft(h);
      sendDraft(h);
      sendDraft(h);
      render(h, ['blog/b'], 1);
      render(h, ['blog/b'], 2);
      render(h, ['blog/b'], 3);
      answer(h, 'blog/b', 1);
      expect(claims(h)).toStrictEqual(TAKEN);
    });

    it('replays the held answer once: a newer answer of the run is not replaced by it at a later render', async () => {
      const h = await started();
      sendDraft(h);
      sendDraft(h);
      render(h, ['blog/b'], 1);
      answer(h, 'blog/b', 1);
      render(h, ['blog/b'], 2);
      h.deliver({
        source: h.frame,
        origin: ORIGIN,
        data: shownOf(
          '/blog',
          { 'blog/b': { body: [['title']], head: [], allocated: [['title']] } },
          true,
          2,
        ),
      });
      const newest = h.shell.evidence.value;
      expect(newest?.documents.get('blog/b')?.body).toStrictEqual([['title']]);
      sendDraft(h);
      render(h, ['blog/b'], 3);
      expect(h.shell.evidence.value).toBe(newest);
    });

    it('keeps the held answer of the pending start when a late answer from before it arrives', async () => {
      const h = await started();
      // Drafts 1 (key A) and 2 (key B) render non-current: the pending start moves to draft 2.
      sendDraft(h);
      sendDraft(h);
      sendDraft(h);
      render(h, ['blog/a'], 1);
      render(h, ['blog/b'], 2);
      answer(h, 'blog/b', 2);
      // The answer of draft 1 (key A) is older than the pending start: it is not held in place of draft 2's.
      answer(h, 'blog/a', 1);
      render(h, ['blog/b'], 3);
      expect(claims(h)).toStrictEqual(TAKEN);
      expect(h.shell.evidence.value?.documents.has('blog/a')).toBe(false);
    });

    it('drops the held answer when a render of another key comes before its run opens', async () => {
      const h = await started();
      sendDraft(h);
      sendDraft(h);
      sendDraft(h);
      render(h, ['blog/b'], 1);
      answer(h, 'blog/b', 1);
      // Draft 2 (key C) renders non-current: key B's pending start and its held answer are gone.
      render(h, ['blog/c'], 2);
      render(h, ['blog/b'], 3);
      expect(claims(h)).toStrictEqual(NONE);
      // A later answer of draft 1 is outside the run [3, 3] of key B.
      answer(h, 'blog/b', 1);
      expect(claims(h)).toStrictEqual(NONE);
    });

    it('drops the held answer when a current render of another key opens its run first', async () => {
      const h = await started();
      sendDraft(h);
      sendDraft(h);
      render(h, ['blog/b'], 1);
      answer(h, 'blog/b', 1);
      render(h, ['blog/c'], 2);
      expect(claims(h)).toStrictEqual(NONE);
      expect(h.shell.evidence.value).toBeUndefined();
    });

    it('drops the held answer at a page load, so a render of the new page instance cannot replay it', async () => {
      const h = await started();
      sendDraft(h);
      sendDraft(h);
      render(h, ['blog/b'], 1);
      answer(h, 'blog/b', 1);
      h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/blog') });
      sendDraft(h);
      render(h, ['blog/b'], 3);
      expect(claims(h)).toStrictEqual(NONE);
      expect(h.shell.evidence.value).toBeUndefined();
    });

    it('drops the held answer at a bundle change, so a render of the new bundle cannot replay it', async () => {
      const h = await started();
      sendDraft(h);
      sendDraft(h);
      render(h, ['blog/b'], 1);
      answer(h, 'blog/b', 1);
      h.setStatus({
        bundle: null,
        node: { state: 'ready', bundleId: 'b2', error: null },
      });
      for (const timer of h.timers)
        if (!timer.cancelled && !timer.done && timer.ms >= STATUS_POLL_MS) {
          timer.done = true;
          timer.run();
        }
      await vi.waitFor(() => expect(urlCalls(h)).toHaveLength(2));
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      render(h, ['blog/b'], 2);
      expect(claims(h)).toStrictEqual(NONE);
      // The new bundle's own answer for the render is still taken.
      answer(h, 'blog/b', 2);
      expect(claims(h)).toStrictEqual(TAKEN);
    });

    it('drops the held answer at a mismatch', async () => {
      const h = await started();
      sendDraft(h);
      sendDraft(h);
      render(h, ['blog/b'], 1);
      answer(h, 'blog/b', 1);
      h.deliver({
        source: h.frame,
        origin: ORIGIN,
        data: { type: 'preview:ready', path: '/blog', protocol: 1 },
      });
      render(h, ['blog/b'], 2);
      expect(claims(h)).toStrictEqual(NONE);
    });

    it('holds no answer without a draft id', async () => {
      const h = await started();
      sendDraft(h);
      sendDraft(h);
      render(h, ['blog/b'], 1);
      h.deliver({
        source: h.frame,
        origin: ORIGIN,
        data: shownOf(
          '/blog',
          { 'blog/b': { body: [], head: [], allocated: [['title']] } },
          true,
        ),
      });
      render(h, ['blog/b'], 2);
      expect(claims(h)).toStrictEqual(NONE);
    });
  });

  it('drops the split and the negative marks when a render changes the key, and keeps both for a same-key render', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/blog') });
    sendDraft(h);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a', 'blog/c'], [], 1),
    });
    const answer = shownOf(
      '/blog',
      {
        'blog/a': { body: [], head: [], allocated: [['title']] },
        'blog/c': { body: [['title']], head: [], allocated: [['title']] },
      },
      true,
      1,
    );
    h.deliver({ source: h.frame, origin: ORIGIN, data: answer });
    const basis = h.shell.evidence.value;
    const marks = h.shell.shown.value;
    // A same-key render (a structural change the editor does not see as a new key) keeps the split and the marks.
    sendDraft(h);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a', 'blog/c'], [], 2),
    });
    expect(h.shell.evidence.value).toBe(basis);
    expect(h.shell.shown.value).toBe(marks);
    // A render of another key drops both.
    sendDraft(h);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/b'], [], 3),
    });
    expect(h.shell.evidence.value).toBeUndefined();
    expect(
      markOf(h.shell.shown.value, 'blog/a', ['title'], TITLE),
    ).toBeUndefined();
  });

  it('drops the evidence of the old key after a reload of the same page, when a render of another key follows', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/blog') });
    sendDraft(h);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a', 'blog/c'], [], 1),
    });
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf(
        '/blog',
        { 'blog/a': { body: [], head: [], allocated: [['title']] } },
        true,
        1,
      ),
    });
    expect(h.shell.evidence.value?.complete).toBe(true);
    // The same page reloads: its evidence is kept until its next render of another key.
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/blog') });
    expect(h.shell.evidence.value?.complete).toBe(true);
    sendDraft(h);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/b'], [], 2),
    });
    expect(h.shell.evidence.value).toBeUndefined();
  });

  it('installs the new split and marks from the accepted answer for a new key, after the render of that key', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/blog') });
    sendDraft(h);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a', 'blog/c'], [], 1),
    });
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf(
        '/blog',
        {
          'blog/a': { body: [], head: [], allocated: [['title']] },
          'blog/c': { body: [['title']], head: [], allocated: [['title']] },
        },
        true,
        1,
      ),
    });
    sendDraft(h);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a'], [], 2),
    });
    // Between the render and its probe answer, the page has no split and no negative mark.
    expect(h.shell.evidence.value).toBeUndefined();
    expect(
      markOf(h.shell.shown.value, 'blog/a', ['title'], TITLE),
    ).toBeUndefined();
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf(
        '/blog',
        { 'blog/a': { body: [], head: [], allocated: [['title']] } },
        true,
        2,
      ),
    });
    expect(
      splitDocuments(['blog/a'], h.shell.evidence.value, new Set()).notShown,
    ).toStrictEqual(['blog/a']);
    expect(markOf(h.shell.shown.value, 'blog/a', ['title'], TITLE)).toBe(
      'not-shown',
    );
  });

  it('accepts an answer without a draft id only while its run is undrafted', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/blog') });
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a']),
    });
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf(
        '/blog',
        { 'blog/a': { body: [['title']], head: [], allocated: [['title']] } },
        true,
      ),
    });
    const accepted = h.shell.evidence.value;
    expect(accepted?.complete).toBe(true);
    // A non-current render of another key ends the undrafted run: an answer without a draft id is then dropped.
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/b'], [], 9),
    });
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf(
        '/blog',
        { 'blog/a': { body: [], head: [], allocated: [['title']] } },
        true,
      ),
    });
    expect(h.shell.evidence.value).toBe(accepted);
    // A current undrafted render of the key starts an undrafted run again.
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a']),
    });
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf(
        '/blog',
        { 'blog/a': { body: [], head: [], allocated: [['title']] } },
        true,
      ),
    });
    expect(h.shell.evidence.value?.documents.get('blog/a')?.body).toStrictEqual(
      [],
    );
  });

  it('drops an answer without a draft id for a run of drafted renders', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/blog') });
    sendDraft(h);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a'], [], 1),
    });
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf(
        '/blog',
        { 'blog/a': { body: [['title']], head: [], allocated: [['title']] } },
        true,
      ),
    });
    expect(h.shell.evidence.value).toBeUndefined();
    expect(h.shell.shown.value).toBeUndefined();
  });

  it('drops a drafted answer while its run has only undrafted renders, and accepts one once a drafted render sets the range', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/blog') });
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a']),
    });
    const answer = (draft: number) =>
      shownOf(
        '/blog',
        { 'blog/a': { body: [['title']], head: [], allocated: [['title']] } },
        true,
        draft,
      );
    h.deliver({ source: h.frame, origin: ORIGIN, data: answer(5) });
    expect(h.shell.evidence.value).toBeUndefined();
    sendDraft(h);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a'], [], 1),
    });
    h.deliver({ source: h.frame, origin: ORIGIN, data: answer(1) });
    expect(h.shell.evidence.value?.complete).toBe(true);
  });

  it("drops an old bridge answer that arrives after the new bundle's ready, on the same path", async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/blog') });
    sendDraft(h);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: renderedOf('/blog', ['blog/a'], [], 1),
    });
    const documents = {
      'blog/a': { body: [['title']], head: [], allocated: [['title']] },
    };
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf('/blog', documents, true, 1),
    });
    const basis = h.shell.evidence.value;
    expect(basis?.complete).toBe(true);
    // The node reports a new bundle: the frame loads its page, and the new bridge is ready.
    h.setStatus({
      bundle: null,
      node: { state: 'ready', bundleId: 'b2', error: null },
    });
    for (const timer of h.timers)
      if (!timer.cancelled && !timer.done && timer.ms >= STATUS_POLL_MS) {
        timer.done = true;
        timer.run();
      }
    await vi.waitFor(() => expect(urlCalls(h)).toHaveLength(2));
    // A macrotask runs after every pending promise: the frame's bundle is the new one by then.
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/blog') });
    // The old bridge's answer, queued before its unload, arrives after the new ready: it is dropped.
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: shownOf(
        '/blog',
        { 'blog/a': { body: [], head: [], allocated: [['title']] } },
        true,
        1,
      ),
    });
    // The bundle change dropped the evidence of the old bundle: the old bridge's answer does not bring it back.
    expect(h.shell.evidence.value).toBeUndefined();
  });

  it('drops a shown answer of the old bundle until the frame loads the page of the bundle the node reports', async () => {
    let bundleId = 'b1';
    const previewCalls: string[] = [];
    const held: (() => void)[] = [];
    const reply = (body: unknown) => ({
      ok: true,
      status: 200,
      json: async () => body,
      text: async () => JSON.stringify(body),
    });
    const fetchImpl = vi.fn<FetchLike>(async (url) => {
      if (url.startsWith('/api/status'))
        return reply({
          bundle: null,
          node: { state: 'ready', bundleId, error: null },
        });
      if (url.startsWith('/api/overlay')) return reply(OVERLAY);
      if (url.startsWith('/api/preview-url')) {
        previewCalls.push(url);
        const body = {
          url: `${ORIGIN}/?preview_token=t${previewCalls.length}`,
          origin: ORIGIN,
        };
        if (previewCalls.length === 1) return reply(body);
        return new Promise((resolve) => {
          held.push(() => resolve(reply(body)));
        });
      }
      return {
        ok: false,
        status: 404,
        json: async () => ({}),
        text: async () => '{}',
      };
    });
    const frame = { postMessage: vi.fn() };
    const listeners: ((event: unknown) => void)[] = [];
    const timers: { run: () => void; ms: number; done: boolean }[] = [];
    const shell = createShell({
      fetchImpl,
      strings: () => en,
      timeZone: 'UTC',
      frameWindow: () => frame,
      win: {
        addEventListener: (_type, listener) => {
          listeners.push(listener as (event: unknown) => void);
        },
        removeEventListener() {},
      },
      schedule: (run, ms) => {
        const timer = { run, ms, done: false };
        timers.push(timer);
        return () => {
          timer.done = true;
        };
      },
    });
    const deliver = (data: unknown) => {
      for (const listener of listeners)
        listener({ source: frame, origin: ORIGIN, data });
    };
    shell.start();
    await vi.waitFor(() => expect(shell.view.value.frameSrc).toBeDefined());
    deliver(readyOf('/blog'));
    deliver(renderedOf('/blog', ['blog/a']));
    const documents = {
      'blog/a': { body: [['title']], head: [], allocated: [['title']] },
    };
    deliver(shownOf('/blog', documents, true));
    const basis = shell.evidence.value;
    expect(basis?.complete).toBe(true);
    // The node moves to a new bundle: the frame's URL is asked again, and held until the test answers.
    bundleId = 'b2';
    for (const timer of timers.filter((item) => item.ms >= STATUS_POLL_MS))
      if (!timer.done) {
        timer.done = true;
        timer.run();
      }
    await vi.waitFor(() => expect(previewCalls).toHaveLength(2));
    deliver(
      shownOf(
        '/blog',
        { 'blog/a': { body: [], head: [], allocated: [['title']] } },
        true,
      ),
    );
    // The bundle change dropped the evidence of the old bundle, so the old frame's answer installs nothing.
    expect(shell.evidence.value).toBeUndefined();
    held[0]?.();
    await settle();
    // The new bundle's bridge renders, and its probe answers for that render.
    deliver(renderedOf('/blog', ['blog/a']));
    deliver(
      shownOf(
        '/blog',
        { 'blog/a': { body: [], head: [], allocated: [['title']] } },
        true,
      ),
    );
    expect(shell.evidence.value?.documents.get('blog/a')?.body).toStrictEqual(
      [],
    );
  });

  it('sets the click of the preview, and answers a scroll request with its result', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: {
        type: 'preview:ready',
        path: '/blog',
        protocol: PROTOCOL_VERSION,
      },
    });
    expect(h.shell.click.value).toBeUndefined();
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: {
        type: 'preview:click',
        x: 0,
        y: 0,
        target: 'text',
        document: 'blog/a',
        path: ['title'],
        text: 'T',
        tag: 'H1',
      },
    });
    expect(h.shell.click.value).toStrictEqual({
      type: 'preview:click',
      x: 0,
      y: 0,
      target: 'text',
      document: 'blog/a',
      path: ['title'],
      text: 'T',
      tag: 'H1',
    });
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: {
        type: 'preview:click',
        x: 0,
        y: 0,
        target: 'text',
        text: 'Read More',
        tag: 'A',
      },
    });
    expect(h.shell.click.value).toStrictEqual({
      type: 'preview:click',
      x: 0,
      y: 0,
      target: 'text',
      text: 'Read More',
      tag: 'A',
    });

    const answer = h.shell.scrollTo('blog/a', ['title']);
    expect(h.frame.postMessage).toHaveBeenLastCalledWith(
      {
        type: 'preview:scroll-to',
        requestId: 1,
        document: 'blog/a',
        path: ['title'],
      },
      ORIGIN,
    );
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: { type: 'preview:scroll-result', requestId: 1, found: 'hidden' },
    });
    expect(await answer).toBe('hidden');
    // An answer to no request is ignored.
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: { type: 'preview:scroll-result', requestId: 9, found: 'yes' },
    });
    // A ready ends a wait for a page that moved on before answering.
    const unanswered = h.shell.scrollTo('blog/a', ['body']);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: { type: 'preview:ready', path: '/faq', protocol: PROTOCOL_VERSION },
    });
    expect(await unanswered).toBe('no');
  });

  it('answers no scroll request when there is no frame or the protocol does not match', async () => {
    const missing = harness({
      status: statusBody('ready'),
      frameMissing: true,
    });
    await expect(missing.shell.scrollTo('blog/a', ['title'])).resolves.toBe(
      'no',
    );
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: { type: 'preview:ready', path: '/blog', protocol: 1 },
    });
    const calls = h.frame.postMessage.mock.calls.length;
    await expect(h.shell.scrollTo('blog/a', ['title'])).resolves.toBe('no');
    expect(h.frame.postMessage).toHaveBeenCalledTimes(calls);
  });
});

describe('the pause before a draft', () => {
  const SITE = {
    site: 'demo',
    previewOrigin: ORIGIN,
    renderIsolation: { mode: 'auto', spares: 2, idleMinutes: 15 },
    versions: {
      avc: '0.1.0',
      protocol: PROTOCOL_VERSION,
      astro: null,
      node: '26.0.0',
    },
  };

  /** A started shell whose /api/site answer marks `reloadPaths`, settled so the read has answered. */
  async function started(reloadPaths: string[], base?: string) {
    const h = harness({
      base: () => base,
      status: statusBody('ready'),
      replies: (url) => {
        if (url.startsWith('/api/status'))
          return { status: 200, body: statusBody('ready') };
        if (url.startsWith('/api/site'))
          return { status: 200, body: { ...SITE, reloadPaths } };
        if (url.startsWith('/api/overlay'))
          return { status: 200, body: OVERLAY };
        return {
          status: 200,
          body: { url: `${ORIGIN}/?preview_token=t1`, origin: ORIGIN },
        };
      },
    });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    await settle();
    return h;
  }

  it('uses the longer pause on a page marked to reload', async () => {
    const h = await started(['/landing/home-v2']);
    const before = h.timers.length;
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: {
        type: 'preview:ready',
        path: '/landing/home-v2',
        protocol: PROTOCOL_VERSION,
      },
    });
    expect(h.timers[before]?.ms).toBe(RELOAD_PAUSE_MS);
  });

  it('uses the longer pause on a marked page of a site with a base', async () => {
    const h = await started(['/landing/home-v2'], '/docs');
    const before = h.timers.length;
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: {
        type: 'preview:ready',
        path: '/docs/landing/home-v2',
        protocol: PROTOCOL_VERSION,
      },
    });
    expect(h.timers[before]?.ms).toBe(RELOAD_PAUSE_MS);
  });

  it('keeps the short pause on a page that is not marked', async () => {
    const h = await started(['/landing/home-v2']);
    const before = h.timers.length;
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: {
        type: 'preview:ready',
        path: '/blog',
        protocol: PROTOCOL_VERSION,
      },
    });
    expect(h.timers[before]?.ms).toBe(DRAFT_PAUSE_MS);
  });

  it('uses the short pause everywhere when the site read failed', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    await settle();
    const before = h.timers.length;
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: {
        type: 'preview:ready',
        path: '/landing/home-v2',
        protocol: PROTOCOL_VERSION,
      },
    });
    expect(h.timers[before]?.ms).toBe(DRAFT_PAUSE_MS);
  });
});

describe('the shell and the frame', () => {
  it('reads the page and its documents from the frame, and keeps the render time', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: {
        type: 'preview:ready',
        path: '/blog',
        protocol: PROTOCOL_VERSION,
      },
    });
    expect(h.shell.view.value.path).toBe('/blog');
    expect(h.shell.view.value.message).toBeUndefined();
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: {
        type: 'preview:rendered',
        path: '/blog',
        documents: ['blog/a', 'authors/b'],
        limits: [],
        renderMs: 9,
      },
    });
    expect(h.shell.view.value.documents).toStrictEqual(['blog/a', 'authors/b']);
    expect(h.shell.view.value.message).toBeUndefined();
    expect(h.shell.view.value.renderedPath).toBe('/blog');
  });

  it('shows the placeholder text while the last render shows a placeholder, and drops it on a render without one', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    const rendered = (limits: string[]) =>
      h.deliver({
        source: h.frame,
        origin: ORIGIN,
        data: {
          type: 'preview:rendered',
          path: '/blog',
          documents: ['blog/a'],
          limits,
          renderMs: 4,
        },
      });
    rendered(['image-placeholder']);
    expect(h.shell.view.value.placeholder).toBe(
      'image missing, placeholder shown',
    );
    rendered(['image-placeholder']);
    expect(h.shell.view.value.placeholder).toBe(
      'image missing, placeholder shown',
    );
    rendered([]);
    expect(h.shell.view.value.placeholder).toBeUndefined();
  });

  it('shows the Markdown note while the last render showed a body without the site markdown settings, and drops it on a render without that limit', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    const rendered = (limits: string[]) =>
      h.deliver({
        source: h.frame,
        origin: ORIGIN,
        data: {
          type: 'preview:rendered',
          path: '/blog/a',
          documents: ['blog/a'],
          limits,
          renderMs: 4,
        },
      });
    rendered(['markdown-plugins']);
    expect(h.shell.view.value.markdownPlugins).toBe(
      "Markdown shown without the site's plugins and highlighting",
    );
    expect(h.shell.view.value.placeholder).toBeUndefined();
    rendered(['code-language:cpp']);
    expect(h.shell.view.value.markdownPlugins).toBeUndefined();
    rendered(['image-placeholder', 'markdown-plugins']);
    expect({
      markdownPlugins: h.shell.view.value.markdownPlugins,
      placeholder: h.shell.view.value.placeholder,
    }).toEqual({
      markdownPlugins:
        "Markdown shown without the site's plugins and highlighting",
      placeholder: 'image missing, placeholder shown',
    });
  });

  it('names the documents the last render drew with their built text, and none once a render names none', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    const rendered = (limits: string[]) =>
      h.deliver({
        source: h.frame,
        origin: ORIGIN,
        data: {
          type: 'preview:rendered',
          path: '/blog/a',
          documents: ['blog/a'],
          limits,
          renderMs: 4,
        },
      });
    rendered(['mdx-body', 'mdx-unshown:blog/a', 'mdx-unshown:blog/es:b']);
    expect(h.shell.view.value.unshownText).toStrictEqual([
      'blog/a',
      'blog/es:b',
    ]);
    rendered(['mdx-body']);
    expect(h.shell.view.value.unshownText).toBeUndefined();
  });

  it('lists the documents of a render that shows a placeholder, and none once a render shows none', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    const rendered = (documents: string[], limits: string[], srcs?: string[]) =>
      h.deliver({
        source: h.frame,
        origin: ORIGIN,
        data: {
          type: 'preview:rendered',
          path: '/blog',
          documents,
          limits,
          ...(srcs === undefined
            ? {}
            : { placeholders: srcs.map((src) => ({ src })) }),
          renderMs: 4,
        },
      });
    expect(h.shell.imageState.value).toEqual({
      kind: 'none',
      documents: [],
      srcs: [],
    });
    rendered(
      ['blog/a', 'blog/b'],
      ['image-placeholder'],
      ['/images/x.png', ''],
    );
    expect(h.shell.imageState.value).toEqual({
      kind: 'placeholder',
      documents: ['blog/a', 'blog/b'],
      srcs: ['/images/x.png', ''],
    });
    rendered(['blog/a'], []);
    expect(h.shell.imageState.value).toEqual({
      kind: 'none',
      documents: [],
      srcs: [],
    });
  });

  it('keeps the placeholder notice and the refusal for a bundle that names no src, with no src to mark', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: {
        type: 'preview:rendered',
        path: '/blog',
        documents: ['blog/a'],
        limits: ['image-placeholder'],
        renderMs: 4,
      },
    });
    expect(h.shell.imageState.value).toEqual({
      kind: 'placeholder',
      documents: ['blog/a'],
      srcs: [],
    });
    expect(h.shell.view.value.placeholder).toBe(
      'image missing, placeholder shown',
    );
  });

  it('refuses the page documents after a render error, and a document opened from the page, but not a refused draft', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    const message = (status: number, data: Record<string, unknown> = {}) =>
      h.deliver({
        source: h.frame,
        origin: ORIGIN,
        data: {
          type: 'preview:error',
          path: '/',
          status,
          message: 'x',
          ...data,
        },
      });
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: {
        type: 'preview:rendered',
        path: '/',
        documents: ['blog/a'],
        limits: [],
        renderMs: 4,
      },
    });
    message(422, { errors: [] });
    expect(h.shell.imageState.value.kind).toBe('none');
    h.shell.noteOpened('blog/x');
    message(500);
    expect(h.shell.imageState.value).toEqual({
      kind: 'error',
      documents: ['blog/a', 'blog/x'],
      srcs: [],
    });
    h.shell.noteOpened('blog/y');
    expect(h.shell.imageState.value.documents).toEqual([
      'blog/a',
      'blog/x',
      'blog/y',
    ]);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: {
        type: 'preview:rendered',
        path: '/',
        documents: ['blog/a'],
        limits: [],
        renderMs: 4,
      },
    });
    expect(h.shell.imageState.value.kind).toBe('none');
  });

  describe('the marks of a Save refusal', () => {
    const saveError = (key: string, path: (string | number)[]) => ({
      key,
      path,
      message: `${key} ${path.join('.')} is missing`,
    });
    const started = async () => {
      const h = harness({ status: statusBody('ready') });
      h.shell.start();
      await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
      return h;
    };
    const rendered = (h: Awaited<ReturnType<typeof started>>) =>
      h.deliver({
        source: h.frame,
        origin: ORIGIN,
        data: {
          type: 'preview:rendered',
          path: '/',
          documents: ['blog/a'],
          limits: [],
          renderMs: 4,
        },
      });

    it('stays through a clean render, and goes when its document is edited', async () => {
      const h = await started();
      rendered(h);
      const refused = saveError('blog/a', ['blocks', 0, 'image']);
      h.shell.saveRefused([refused]);
      rendered(h);
      expect(h.shell.view.value.draftErrors).toStrictEqual([refused]);
      h.shell.documentEdited('blog/b');
      expect(h.shell.view.value.draftErrors).toStrictEqual([refused]);
      h.shell.documentEdited('blog/a');
      expect(h.shell.view.value.draftErrors).toStrictEqual([]);
    });

    it('goes when a Save of its document is accepted', async () => {
      const h = await started();
      h.shell.saveRefused([saveError('blog/a', ['image'])]);
      h.shell.saveAccepted(['blog/a']);
      expect(h.shell.view.value.draftErrors).toStrictEqual([]);
    });

    it('a later refusal replaces the marks of its documents only', async () => {
      const h = await started();
      const a = saveError('blog/a', ['image']);
      const b = saveError('blog/b', ['image']);
      h.shell.saveRefused([a, b]);
      const newA = saveError('blog/a', ['title']);
      h.shell.saveRefused([newA]);
      expect(h.shell.view.value.draftErrors).toStrictEqual([newA, b]);
    });

    it("a discarded draft takes its own Save refusal, and another document's mark stays", async () => {
      const h = await started();
      const a = saveError('blog/a', ['image']);
      const b = saveError('blog/b', ['image']);
      h.shell.saveRefused([a, b]);
      h.shell.draftDiscarded('blog/a');
      expect(h.shell.view.value.draftErrors).toStrictEqual([b]);
    });

    it('a render refusal and a Save refusal are marked together, and a clean render clears only the render one', async () => {
      const h = await started();
      const renderRefusal = saveError('blog/a', ['title']);
      h.deliver({
        source: h.frame,
        origin: ORIGIN,
        data: {
          type: 'preview:error',
          path: '/',
          status: 422,
          message: 'Unsaved changes do not fit the schema',
          errors: [renderRefusal],
        },
      });
      const saveRefusal = saveError('blog/a', ['image']);
      h.shell.saveRefused([saveRefusal]);
      expect(h.shell.view.value.draftErrors).toStrictEqual([
        renderRefusal,
        saveRefusal,
      ]);
      rendered(h);
      expect(h.shell.view.value.draftErrors).toStrictEqual([saveRefusal]);
    });
  });

  it('a ready for the same page keeps its render failure until the page answers again; another page clears it', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    const ready = (path: string) =>
      h.deliver({
        source: h.frame,
        origin: ORIGIN,
        data: { type: 'preview:ready', path, protocol: PROTOCOL_VERSION },
      });
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: {
        type: 'preview:rendered',
        path: '/',
        documents: ['blog/a'],
        limits: [],
        renderMs: 4,
      },
    });
    h.shell.noteOpened('blog/x');
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: { type: 'preview:error', path: '/', status: 500, message: 'x' },
    });
    expect(h.shell.renderFailed.value).toEqual(['blog/a', 'blog/x']);
    ready('/');
    expect(h.shell.renderFailed.value).toEqual(['blog/a', 'blog/x']);
    ready('/other');
    expect(h.shell.renderFailed.value).toEqual([]);
  });

  it('a repeated render error before a success keeps the page documents refused, and a success clears them', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    const error = () =>
      h.deliver({
        source: h.frame,
        origin: ORIGIN,
        data: { type: 'preview:error', path: '/', status: 500, message: 'x' },
      });
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: {
        type: 'preview:rendered',
        path: '/',
        documents: ['blog/a'],
        limits: [],
        renderMs: 4,
      },
    });
    error();
    error();
    expect(h.shell.renderFailed.value).toEqual(['blog/a']);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: {
        type: 'preview:rendered',
        path: '/',
        documents: ['blog/a'],
        limits: [],
        renderMs: 4,
      },
    });
    expect(h.shell.renderFailed.value).toEqual([]);
  });

  it('ignores a message from another window, another origin, or before any URL', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: {
        type: 'preview:ready',
        path: '/early',
        protocol: PROTOCOL_VERSION,
      },
    });
    expect(h.shell.view.value.path).toBeUndefined();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({
      source: {},
      origin: ORIGIN,
      data: {
        type: 'preview:ready',
        path: '/evil',
        protocol: PROTOCOL_VERSION,
      },
    });
    h.deliver({
      source: h.frame,
      origin: 'http://evil.localhost',
      data: {
        type: 'preview:ready',
        path: '/evil',
        protocol: PROTOCOL_VERSION,
      },
    });
    expect(h.shell.view.value.path).toBeUndefined();
  });

  it("passes on a shortcut typed in the frame, only from the frame's window and origin, until stopped", async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    const run = vi.fn();
    const stop = h.shell.onShortcut(run);
    const data = {
      type: 'preview:key',
      key: 's',
      mod: true,
      shift: false,
      alt: false,
    };
    h.deliver({ source: {}, origin: ORIGIN, data });
    h.deliver({ source: h.frame, origin: 'http://evil.localhost', data });
    expect(run).not.toHaveBeenCalled();
    h.deliver({ source: h.frame, origin: ORIGIN, data });
    expect(run.mock.calls).toEqual([['save']]);
    stop();
    h.deliver({ source: h.frame, origin: ORIGIN, data });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('answers a resting pointer with the name it is given, in Edit only, and changes nothing else', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    const name = vi.fn<(hover: unknown) => Promise<string | undefined>>(
      async () => 'Title',
    );
    const stop = h.shell.onHover(name);
    const deliver = (data: unknown) =>
      h.deliver({ source: h.frame, origin: ORIGIN, data });
    deliver({ type: 'preview:ready', path: '/', protocol: PROTOCOL_VERSION });
    const hover = { type: 'preview:hover', document: 'blog/x', path: ['t'] };
    const names = () =>
      h.frame.postMessage.mock.calls.filter(
        ([message]) => message.type === 'preview:hover-name',
      );
    const view = h.shell.view.value;
    const before = h.frame.postMessage.mock.calls.length;
    /** Delivers the question and lets its answer come. */
    const rest = async () => {
      deliver(hover);
      await new Promise((done) => setTimeout(done));
    };
    await rest();
    expect(names()).toEqual([
      [
        {
          type: 'preview:hover-name',
          document: 'blog/x',
          path: ['t'],
          name: 'Title',
        },
        ORIGIN,
      ],
    ]);
    expect(h.frame.postMessage.mock.calls).toHaveLength(before + 1);
    expect(h.shell.view.value).toBe(view);
    expect(h.shell.click.value).toBeUndefined();

    name.mockResolvedValueOnce(undefined);
    await rest();
    expect(names()).toHaveLength(1);

    // An answer that comes after Edit ended is not sent.
    deliver(hover);
    h.shell.setClickToField(false);
    await new Promise((done) => setTimeout(done));
    expect(names()).toHaveLength(1);
    h.shell.setClickToField(true);

    h.shell.setClickToField(false);
    name.mockClear();
    await rest();
    expect(name).not.toHaveBeenCalled();
    expect(names()).toHaveLength(1);

    h.shell.setClickToField(true);
    stop();
    await rest();
    expect(names()).toHaveLength(1);
  });

  it('ignores a message that is not the protocol', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    const before = h.shell.view.value;
    h.deliver({ source: h.frame, origin: ORIGIN, data: { type: 'other' } });
    expect(h.shell.view.value).toBe(before);
  });

  it.each([
    ['a newer protocol', PROTOCOL_VERSION + 1, en.previewMismatch],
    ['an older protocol', 1, en.previewOutdated],
    ['no protocol', undefined, en.previewOutdated],
  ])(
    'words a mismatch of %s by which side is behind',
    async (_, protocol, text) => {
      const h = harness({ status: statusBody('ready') });
      h.shell.start();
      await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
      h.deliver({
        source: h.frame,
        origin: ORIGIN,
        data: { type: 'preview:ready', path: '/', protocol },
      });
      expect(h.shell.view.value.message).toStrictEqual({
        level: 'error',
        text,
      });
    },
  );

  it('shows a mismatch of protocol as an error', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: { type: 'preview:ready', path: '/', protocol: 1 },
    });
    expect(h.shell.view.value.message).toStrictEqual({
      level: 'error',
      text: en.previewOutdated,
    });
  });

  it('posts the drafts on top of the overlay, and posts them again after a draft changes', async () => {
    const store = createDraftStore();
    store.open('blog/a', { revision: 'r1', value: { title: 'Saved' } });
    const h = harness({
      status: statusBody('ready'),
      drafts: store,
      replies: (url) => {
        if (url.startsWith('/api/status'))
          return { status: 200, body: statusBody('ready') };
        if (url.startsWith('/api/overlay'))
          return {
            status: 200,
            body: { documents: { 'blog/a': { title: 'Saved' } }, media: {} },
          };
        return {
          status: 200,
          body: { url: `${ORIGIN}/?preview_token=t1`, origin: ORIGIN },
        };
      },
    });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: { type: 'preview:ready', path: '/', protocol: PROTOCOL_VERSION },
    });
    h.fireTimers();
    expect(h.frame.postMessage).toHaveBeenLastCalledWith(
      {
        type: 'preview:draft',
        protocol: PROTOCOL_VERSION,
        documents: { 'blog/a': { title: 'Saved' } },
        media: {},
        draftId: 1,
      },
      ORIGIN,
    );
    store.set('blog/a', ['title'], 'Draft');
    h.shell.draftsChanged();
    h.fireTimers();
    expect(h.frame.postMessage).toHaveBeenLastCalledWith(
      {
        type: 'preview:draft',
        protocol: PROTOCOL_VERSION,
        documents: { 'blog/a': { title: 'Draft' } },
        media: {},
        draftId: 2,
      },
      ORIGIN,
    );
  });

  it('registers an upload with the preview, so the draft that names its URL is posted with the image', async () => {
    const STAGED = 'http://cms.localhost:4400/media/staging/abc.png';
    const store = createDraftStore();
    store.open('authors/ana', { revision: 'r1', value: { avatar: '' } });
    const h = harness({
      status: statusBody('ready'),
      drafts: store,
      replies: (url) => {
        if (url === '/api/media')
          return {
            status: 201,
            body: {
              id: 'abc',
              url: STAGED,
              width: 1,
              height: 1,
              format: 'png',
            },
          };
        if (url.startsWith('/api/status'))
          return { status: 200, body: statusBody('ready') };
        if (url.startsWith('/api/overlay'))
          return { status: 200, body: OVERLAY };
        return {
          status: 200,
          body: { url: `${ORIGIN}/?preview_token=t1`, origin: ORIGIN },
        };
      },
    });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: { type: 'preview:ready', path: '/', protocol: PROTOCOL_VERSION },
    });
    h.fireTimers();
    const answer = await h.shell.uploadImage(
      new File(['png'], 'a.png', { type: 'image/png' }),
    );
    expect(answer.ok).toBe(true);
    store.set('authors/ana', ['avatar'], STAGED);
    h.shell.draftsChanged();
    h.fireTimers();
    expect(h.frame.postMessage).toHaveBeenLastCalledWith(
      {
        type: 'preview:draft',
        protocol: PROTOCOL_VERSION,
        documents: { 'authors/ana': { avatar: STAGED } },
        media: {
          [STAGED]: {
            url: STAGED,
            width: 1,
            height: 1,
            format: 'png',
          },
        },
        draftId: 2,
      },
      ORIGIN,
    );
  });

  it('sends the entry of a registered image of the site with the drafts', async () => {
    const store = createDraftStore();
    store.open('authors/ana', { revision: 'r1', value: { avatar: '' } });
    const h = harness({
      status: statusBody('ready'),
      drafts: store,
      replies: (url) => {
        if (url.startsWith('/api/status'))
          return { status: 200, body: statusBody('ready') };
        if (url.startsWith('/api/overlay'))
          return { status: 200, body: OVERLAY };
        return {
          status: 200,
          body: { url: `${ORIGIN}/?preview_token=t1`, origin: ORIGIN },
        };
      },
    });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: { type: 'preview:ready', path: '/', protocol: PROTOCOL_VERSION },
    });
    h.fireTimers();
    const entry = {
      url: 'http://cms.localhost:4400/media/source/abc',
      width: 4,
      height: 3,
      format: 'svg',
    };
    h.shell.registerImage('src/assets/mark.svg', entry);
    store.set('authors/ana', ['avatar'], '../../assets/mark.svg');
    h.shell.draftsChanged();
    h.fireTimers();
    expect(h.frame.postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        media: { 'src/assets/mark.svg': entry },
      }),
      ORIGIN,
    );
  });

  it('registers nothing for an upload into the public folder: the draft holds its path', async () => {
    const store = createDraftStore();
    store.open('authors/ana', { revision: 'r1', value: { avatar: '' } });
    const answer = {
      id: 'a'.repeat(64),
      url: `${ORIGIN}/media/staging/a.png`,
      width: 1,
      height: 1,
      format: 'png',
      path: '/images/a-aaaaaaaa.png',
    };
    const h = harness({
      status: statusBody('ready'),
      drafts: store,
      replies: (url) => {
        if (url.startsWith('/api/media?for=public'))
          return { status: 201, body: answer };
        if (url.startsWith('/api/status'))
          return { status: 200, body: statusBody('ready') };
        if (url.startsWith('/api/overlay'))
          return { status: 200, body: OVERLAY };
        return {
          status: 200,
          body: { url: `${ORIGIN}/?preview_token=t1`, origin: ORIGIN },
        };
      },
    });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: { type: 'preview:ready', path: '/', protocol: PROTOCOL_VERSION },
    });
    h.fireTimers();
    const uploaded = await h.shell.uploadImage(
      new File(['png'], 'a.png', { type: 'image/png' }),
      { name: 'a.png', current: '' },
    );
    expect(uploaded).toEqual({ ok: true, body: answer });
    store.set('authors/ana', ['avatar'], answer.path);
    h.shell.draftsChanged();
    h.fireTimers();
    expect(h.frame.postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ media: {} }),
      ORIGIN,
    );
  });

  it('registers no image whose upload failed', async () => {
    const store = createDraftStore();
    store.open('authors/ana', { revision: 'r1', value: { avatar: '' } });
    const h = harness({
      status: statusBody('ready'),
      drafts: store,
      replies: (url) => {
        if (url === '/api/media') return { status: 415, body: {} };
        if (url.startsWith('/api/status'))
          return { status: 200, body: statusBody('ready') };
        if (url.startsWith('/api/overlay'))
          return { status: 200, body: OVERLAY };
        return {
          status: 200,
          body: { url: `${ORIGIN}/?preview_token=t1`, origin: ORIGIN },
        };
      },
    });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: { type: 'preview:ready', path: '/', protocol: PROTOCOL_VERSION },
    });
    h.fireTimers();
    const answer = await h.shell.uploadImage(
      new File(['png'], 'a.png', { type: 'image/png' }),
    );
    expect(answer.ok).toBe(false);
    store.set(
      'authors/ana',
      ['avatar'],
      'http://cms.localhost:4400/media/staging/x.png',
    );
    h.shell.draftsChanged();
    h.fireTimers();
    expect(h.frame.postMessage).toHaveBeenLastCalledWith(
      {
        type: 'preview:draft',
        protocol: PROTOCOL_VERSION,
        documents: {
          'authors/ana': {
            avatar: 'http://cms.localhost:4400/media/staging/x.png',
          },
        },
        media: {},
        draftId: 2,
      },
      ORIGIN,
    );
  });

  it('sends nothing when the drafts change before the overlay was read', () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.draftsChanged();
    h.fireTimers();
    expect(h.frame.postMessage).not.toHaveBeenCalled();
  });

  it('keeps the last valid version and the fields of a refused draft (422), and clears them when a render succeeds', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    const errors = [{ key: 'blog/a', path: ['title'], message: 'Too short' }];
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: {
        type: 'preview:error',
        path: '/blog',
        status: 422,
        message: 'Unsaved changes do not fit the schema',
        errors,
      },
    });
    expect(h.shell.view.value.lastValid).toBe(true);
    expect(h.shell.view.value.draftErrors).toStrictEqual(errors);
    expect(h.shell.view.value.message).toStrictEqual({
      level: 'error',
      text: 'Could not render /blog: Unsaved changes do not fit the schema',
    });
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: {
        type: 'preview:rendered',
        path: '/blog',
        documents: ['blog/a'],
        limits: [],
        renderMs: 9,
      },
    });
    expect(h.shell.view.value.lastValid).toBe(false);
    expect(h.shell.view.value.draftErrors).toStrictEqual([]);
  });

  it('shows a 422 without fields as a refused draft with no fields to mark', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: {
        type: 'preview:error',
        path: '/',
        status: 422,
        message: 'Unsaved changes do not fit the schema',
      },
    });
    expect(h.shell.view.value.lastValid).toBe(true);
    expect(h.shell.view.value.draftErrors).toStrictEqual([]);
  });

  it('does not treat another failure as a refused draft', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: {
        type: 'preview:error',
        path: '/',
        status: 503,
        message: '{"message":"down"}',
      },
    });
    expect(h.shell.view.value.lastValid).toBe(false);
    expect(h.shell.view.value.draftErrors).toStrictEqual([]);
  });

  it('shows a failed render, and a superseded one (409) not at all', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: { type: 'preview:ready', path: '/', protocol: PROTOCOL_VERSION },
    });
    const shown = h.shell.view.value.message;
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: {
        type: 'preview:error',
        path: '/',
        status: 409,
        message: '{"code":"superseded"}',
      },
    });
    expect(h.shell.view.value.message).toBe(shown);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: {
        type: 'preview:error',
        path: '/',
        status: 503,
        message: '{"message":"bad\\nstack"}',
      },
    });
    expect(h.shell.view.value.message).toStrictEqual({
      level: 'error',
      text: "The site's code did not load: bad",
    });
  });
});

describe('the shell and the browser check (9.4)', () => {
  it('reports no answer when the frame loads and five seconds pass without preview:ready', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    const created = h.timers.length;
    h.shell.frameLoaded();
    expect(h.timers.slice(created).map((timer) => timer.ms)).toStrictEqual([
      5000,
    ]);
    h.fireTimers();
    expect(h.shell.view.value.unanswered).toBe(true);
  });

  it('does not report when preview:ready came before the load', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: { type: 'preview:ready', path: '/', protocol: PROTOCOL_VERSION },
    });
    const created = h.timers.length;
    h.shell.frameLoaded();
    expect(h.timers.slice(created)).toStrictEqual([]);
    expect(h.shell.view.value.unanswered).toBe(false);
  });

  it('does not report for a load that no URL of the shell started', () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    const created = h.timers.length;
    h.shell.frameLoaded();
    expect(h.timers.slice(created)).toStrictEqual([]);
  });

  it('checks only the first load of a navigation', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.shell.frameLoaded();
    const created = h.timers.length;
    h.shell.frameLoaded();
    expect(h.timers.slice(created)).toStrictEqual([]);
  });

  it('clears the message when preview:ready comes after it', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.shell.frameLoaded();
    h.fireTimers();
    expect(h.shell.view.value.unanswered).toBe(true);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: { type: 'preview:ready', path: '/', protocol: PROTOCOL_VERSION },
    });
    expect(h.shell.view.value.unanswered).toBe(false);
  });

  it('ends the wait when the bridge answers, so a later timer does not report', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.shell.frameLoaded();
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: { type: 'preview:ready', path: '/', protocol: PROTOCOL_VERSION },
    });
    h.fireTimers();
    expect(h.shell.view.value.unanswered).toBe(false);
  });

  it('ends the wait on a protocol mismatch too, since the bridge did answer', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.shell.frameLoaded();
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: { type: 'preview:ready', path: '/', protocol: 1 },
    });
    h.fireTimers();
    expect(h.shell.view.value.unanswered).toBe(false);
  });

  it('does not start the check after a mismatch that came before the frame loaded', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: { type: 'preview:ready', path: '/', protocol: 1 },
    });
    h.shell.frameLoaded();
    h.fireTimers();
    expect(h.shell.view.value.unanswered).toBe(false);
  });

  it('reads the overlay once for the page it asks for, and again when that page loads itself again', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.shell.frameLoaded();
    const reads = () => h.calls.filter((url) => url.startsWith('/api/overlay'));
    const ready = () =>
      h.deliver({
        source: h.frame,
        origin: ORIGIN,
        data: { type: 'preview:ready', path: '/', protocol: PROTOCOL_VERSION },
      });
    ready();
    await settle();
    expect(reads()).toHaveLength(1);
    // A second ready of the same load.
    ready();
    await settle();
    expect(reads()).toHaveLength(1);
    ready();
    await settle();
    expect(reads()).toHaveLength(2);
  });

  it('reloads the page the frame is on, not the homepage', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.shell.frameLoaded();
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: {
        type: 'preview:ready',
        path: '/blog',
        protocol: PROTOCOL_VERSION,
      },
    });
    h.shell.reload();
    await vi.waitFor(() =>
      expect(urlCalls(h)).toStrictEqual([
        '/api/preview-url?path=%2F',
        '/api/preview-url?path=%2Fblog',
      ]),
    );
  });

  it('removes its message listener when stopped', async () => {
    const h = harness({ status: statusBody('ready') });
    const stop = h.shell.start();
    expect(h.listeners.get('message')?.size).toBe(1);
    stop();
    expect(h.listeners.get('message')?.size ?? 0).toBe(0);
  });

  it('reloads the preview with a new URL, and starts the check again at its load', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.shell.frameLoaded();
    h.fireTimers();
    expect(h.shell.view.value.unanswered).toBe(true);
    h.shell.reload();
    await vi.waitFor(() => expect(h.shell.view.value.frameLoads).toBe(2));
    expect(urlCalls(h)).toHaveLength(2);
    expect(h.shell.view.value.unanswered).toBe(false);
    const created = h.timers.length;
    h.shell.frameLoaded();
    expect(h.timers.slice(created).map((timer) => timer.ms)).toStrictEqual([
      5000,
    ]);
  });

  it('ends the wait of the old load when the frame is reloaded', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.shell.frameLoaded();
    h.shell.reload();
    await vi.waitFor(() => expect(h.shell.view.value.frameLoads).toBe(2));
    h.fireTimers();
    expect(h.shell.view.value.unanswered).toBe(false);
  });

  it('does nothing on reload while the node is not ready', async () => {
    const h = harness({ status: statusBody('starting') });
    h.shell.start();
    await settle();
    h.shell.reload();
    await settle();
    expect(urlCalls(h)).toStrictEqual([]);
  });

  it('opens a page of the site: the URL asked for is that path, and the frame is on the page that answers', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.shell.frameLoaded();
    h.shell.openPage('/blog/2025/a%20b');
    await vi.waitFor(() =>
      expect(urlCalls(h)).toStrictEqual([
        '/api/preview-url?path=%2F',
        '/api/preview-url?path=%2Fblog%2F2025%2Fa%2520b',
      ]),
    );
    // The page the frame is on changes only when the page answers, so a reload before then asks for the old one.
    h.shell.reload();
    await vi.waitFor(() => expect(urlCalls(h)).toHaveLength(3));
    expect(urlCalls(h)[2]).toBe('/api/preview-url?path=%2F');
  });

  it('does nothing on openPage while the node is not ready', async () => {
    const h = harness({ status: statusBody('starting') });
    h.shell.start();
    await settle();
    h.shell.openPage('/blog/a');
    await settle();
    expect(urlCalls(h)).toStrictEqual([]);
  });
});

describe('the shell stops', () => {
  it('stops its reads, its listener and its wait, and ignores the frame afterwards', async () => {
    const h = harness({ status: statusBody('ready') });
    const stop = h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.shell.frameLoaded();
    const calls = h.calls.length;
    stop();
    h.fireTimers();
    await settle();
    expect(h.calls).toHaveLength(calls);
    expect(h.shell.view.value.unanswered).toBe(false);
    expect(h.listeners.get('message')?.size ?? 0).toBe(0);
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: {
        type: 'preview:ready',
        path: '/late',
        protocol: PROTOCOL_VERSION,
      },
    });
    expect(h.shell.view.value.path).toBeUndefined();
  });

  it('listens to the page messages only', () => {
    const h = harness();
    h.shell.start();
    expect(h.listenedTo).toStrictEqual(['message']);
  });
});

describe('the Reload preview turn', () => {
  /** A started shell whose frame has its URL: the first load is on its way, and the turn runs. */
  async function loadingShell(replies?: (url: string) => Reply) {
    const h = harness({
      status: statusBody('ready'),
      ...(replies === undefined ? {} : { replies }),
    });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    return h;
  }

  /** A started shell whose page has answered: the turn is over. */
  async function onScreen() {
    const h = await loadingShell();
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/') });
    return h;
  }

  it('turns from the first load until the page answers', async () => {
    const h = harness({ status: statusBody('ready') });
    expect(h.shell.view.value.loading).toBe(false);
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    expect(h.shell.view.value.loading).toBe(true);
    h.shell.frameLoaded();
    expect(h.shell.view.value.loading).toBe(true);
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/') });
    expect(h.shell.view.value.loading).toBe(false);
  });

  it('starts at once when Reload preview is pressed, and a second press loads again', async () => {
    const h = await onScreen();
    h.shell.reload();
    expect(h.shell.view.value.loading).toBe(true);
    h.shell.reload();
    await vi.waitFor(() => expect(h.shell.view.value.frameLoads).toBe(2));
    expect(h.shell.view.value.loading).toBe(true);
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/') });
    expect(h.shell.view.value.loading).toBe(false);
  });

  it('starts nothing for a press while the node is not ready', async () => {
    const h = await onScreen();
    h.setStatus(statusBody('starting'));
    await vi.waitFor(() => {
      h.fireTimers();
      expect(h.shell.view.value.frameText).toBeDefined();
    });
    const asked = urlCalls(h).length;
    h.shell.reload();
    await settle();
    expect(h.shell.view.value.loading).toBe(false);
    expect(urlCalls(h)).toHaveLength(asked);
  });

  it('starts for a page asked for, and not for the page the frame is on', async () => {
    const h = await onScreen();
    h.shell.showPage('/');
    expect(h.shell.view.value.loading).toBe(false);
    h.shell.openPage('/blog/a');
    expect(h.shell.view.value.loading).toBe(true);
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf('/blog/a') });
    expect(h.shell.view.value.loading).toBe(false);
  });

  it('does not start for a draft: typing sends it to the frame and asks for no page', async () => {
    const h = await onScreen();
    const asked = urlCalls(h).length;
    h.shell.draftsChanged();
    await settle();
    expect(h.shell.view.value.loading).toBe(false);
    expect(urlCalls(h)).toHaveLength(asked);
  });

  it('stops when the node is no longer ready, and the frame says why', async () => {
    const h = await loadingShell();
    expect(h.shell.view.value.loading).toBe(true);
    h.setStatus(statusBody('starting'));
    await vi.waitFor(() => {
      h.fireTimers();
      expect(h.shell.view.value.loading).toBe(false);
    });
    expect(h.shell.view.value.frameText).toBeDefined();
  });

  it('stops when the preview URL cannot be asked for', async () => {
    const h = harness({
      status: statusBody('ready'),
      replies: (url) =>
        url.startsWith('/api/preview-url')
          ? { status: 500, body: { message: 'no token' } }
          : standardReplies(() => statusBody('ready'))(url),
    });
    h.shell.start();
    await vi.waitFor(() => expect(urlCalls(h)).toHaveLength(1));
    await settle();
    expect(h.shell.view.value.loading).toBe(false);
    expect(h.shell.view.value.frameSrc).toBeUndefined();
    expect(h.shell.view.value.message?.level).toBe('error');
  });

  it('stops on another origin, where the editor shows its one message', async () => {
    const h = harness({
      status: statusBody('ready'),
      replies: (url) =>
        url.startsWith('/api/preview-url')
          ? {
              status: 403,
              body: {
                error: 'cross-origin',
                message: 'not origins.cms',
                cmsOrigin: 'http://cms.localhost:4400',
              },
            }
          : standardReplies(() => statusBody('ready'))(url),
    });
    h.shell.start();
    await vi.waitFor(() => expect(urlCalls(h)).toHaveLength(1));
    await settle();
    expect(h.shell.view.value.originOnly).toBe(true);
    expect(h.shell.view.value.loading).toBe(false);
  });

  it('stops when the frame does not answer within five seconds of its load', async () => {
    const h = await loadingShell();
    h.shell.frameLoaded();
    expect(h.shell.view.value.loading).toBe(true);
    h.fireTimers();
    expect(h.shell.view.value.unanswered).toBe(true);
    expect(h.shell.view.value.loading).toBe(false);
  });

  it('stops for a page the node does not have', async () => {
    const h = await loadingShell();
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: { type: 'preview:missing', path: '/gone' },
    });
    expect(h.shell.view.value.loading).toBe(false);
    expect(h.shell.view.value.noPage).toBe(true);
  });

  it('stops for a page that throws when it is loaded', async () => {
    const h = await loadingShell();
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: { type: 'preview:failed', path: '/broken', message: 'boom' },
    });
    expect(h.shell.view.value.loading).toBe(false);
    expect(h.shell.view.value.renderFailure).toBe('boom');
  });

  it('stops for a page whose bridge speaks another protocol version', async () => {
    const h = await loadingShell();
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: { ...readyOf('/'), protocol: PROTOCOL_VERSION + 1 },
    });
    expect(h.shell.view.value.loading).toBe(false);
    expect(h.shell.view.value.message?.level).toBe('error');
  });

  it('stops for a render the server refused with an error', async () => {
    const h = await loadingShell();
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: {
        type: 'preview:error',
        path: '/',
        status: 500,
        message: '{"message":"title is not a string"}',
      },
    });
    expect(h.shell.view.value.loading).toBe(false);
    expect(h.shell.view.value.message?.level).toBe('error');
  });

  it('stops for a page the changes remove', async () => {
    const h = await loadingShell();
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: { type: 'preview:error', path: '/', status: 404, message: '' },
    });
    expect(h.shell.view.value.loading).toBe(false);
    expect(h.shell.view.value.pageMissing).toBe(true);
  });
});

describe('scheduleTimeout', () => {
  it('runs once after the delay', async () => {
    const run = vi.fn();
    scheduleTimeout(run, 0);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(run).toHaveBeenCalledOnce();
  });

  it('does not run when it is cancelled before the delay', async () => {
    const run = vi.fn();
    const cancel = scheduleTimeout(run, 0);
    cancel();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(run).not.toHaveBeenCalled();
  });
});

describe('the shell and a save build', () => {
  /** The status reads, each held until the test answers it, with the reads' timers recorded. */
  function heldStatus() {
    const reads: ((body: unknown) => void)[] = [];
    const timers: { run: () => void; ms: number }[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      if (url !== '/api/status')
        return {
          ok: false,
          status: 404,
          json: async () => ({}),
          text: async () => '{}',
        };
      return new Promise<{
        ok: boolean;
        status: number;
        json: () => Promise<unknown>;
        text: () => Promise<string>;
      }>((resolve) => {
        reads.push((body) =>
          resolve({
            ok: true,
            status: 200,
            json: async () => body,
            text: async () => JSON.stringify(body),
          }),
        );
      });
    });
    const shell = createShell({
      fetchImpl,
      strings: () => en,
      timeZone: 'UTC',
      frameWindow: () => undefined,
      win: { addEventListener() {}, removeEventListener() {} },
      schedule: (run, ms) => {
        timers.push({ run, ms });
        return () => undefined;
      },
    });
    return { shell, reads, timers, fetchImpl };
  }
  const building = {
    build: { state: 'building', error: null, failedCommit: null },
  };
  const idle = { build: { state: 'idle', error: null, failedCommit: null } };

  it('ignores an idle read held from before the save, and ends the notice at the first idle read after it', async () => {
    const { shell, reads, timers } = heldStatus();
    shell.start();
    await vi.waitFor(() => expect(reads).toHaveLength(1));
    shell.buildAsked();
    expect(shell.view.value.updating).toBe(true);
    await vi.waitFor(() => expect(reads).toHaveLength(2));

    // The read held from before the save answers idle: it is not applied, so the notice stays.
    reads[0]?.(statusBody('starting', idle));
    await settle();
    expect(shell.view.value.status).toBeUndefined();
    expect(shell.view.value.updating).toBe(true);

    // The read after the save finds the build running.
    reads[1]?.(statusBody('starting', building));
    await vi.waitFor(() =>
      expect(shell.view.value.status?.building).toBe(true),
    );
    expect(shell.view.value.updating).toBe(true);

    // The next read, on the busy interval, finds nothing running: the notice ends.
    expect(timers.at(-1)?.ms).toBe(STATUS_POLL_MS);
    timers.at(-1)?.run();
    await vi.waitFor(() => expect(reads).toHaveLength(3));
    reads[2]?.(statusBody('starting', idle));
    await vi.waitFor(() => expect(shell.view.value.updating).toBe(false));
    expect(shell.view.value.status?.building).toBe(false);
  });

  it('ends the notice at the first read after the save, when a fast build has already ended', async () => {
    const { shell, reads } = heldStatus();
    shell.start();
    await vi.waitFor(() => expect(reads).toHaveLength(1));
    reads[0]?.(statusBody('starting', idle));
    await vi.waitFor(() => expect(shell.view.value.status).toBeDefined());
    shell.buildAsked();
    await vi.waitFor(() => expect(reads).toHaveLength(2));
    expect(shell.view.value.updating).toBe(true);
    reads[1]?.(statusBody('starting', idle));
    await vi.waitFor(() => expect(shell.view.value.updating).toBe(false));
  });
});

describe('the shell and a page change', () => {
  const rendered = (path: string, documents: string[]) => ({
    type: 'preview:rendered',
    path,
    documents,
    limits: [],
    renderMs: 1,
  });

  async function started(
    options: { drafts?: DraftStore; replies?: (url: string) => Reply } = {},
  ) {
    const pageChanged = vi.fn();
    const h = harness({
      status: statusBody('ready'),
      pageChanged,
      ...options,
    });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    const send = (data: unknown) =>
      h.deliver({ source: h.frame, origin: ORIGIN, data });
    return { h, pageChanged, send };
  }

  const ready = (path: string) => ({
    type: 'preview:ready',
    path,
    protocol: PROTOCOL_VERSION,
  });

  it('reports a page change when another page announces itself, not the first one and not a reload', async () => {
    const { pageChanged, send } = await started();
    send(ready('/en/'));
    send(ready('/en/'));
    expect(pageChanged).not.toHaveBeenCalled();
    send(ready('/about'));
    expect(pageChanged.mock.calls).toStrictEqual([[false]]);
  });

  it('says a page change was asked for by the bar, once', async () => {
    const { h, pageChanged, send } = await started();
    send(ready('/'));
    h.shell.openPage('/blog/a');
    await vi.waitFor(() => expect(urlCalls(h)).toHaveLength(2));
    await settle();
    send(ready('/blog/a'));
    send(ready('/about'));
    expect(pageChanged.mock.calls).toStrictEqual([[true], [false]]);
  });

  it('does not carry an asked page change over to a reload that replaced it', async () => {
    const { h, pageChanged, send } = await started();
    send(ready('/'));
    h.shell.openPage('/blog/a');
    await settle();
    h.shell.reload();
    await settle();
    send(ready('/'));
    send(ready('/about'));
    expect(pageChanged.mock.calls).toStrictEqual([[false]]);
  });

  it('counts each applied URL answer, also one with the URL the frame has, as a reload within one second gets', async () => {
    const { h, send } = await started();
    send(ready('/'));
    const before = h.shell.view.value;
    h.shell.reload();
    await vi.waitFor(() =>
      expect(h.shell.view.value.frameLoads).toBe(before.frameLoads + 1),
    );
    expect(h.shell.view.value.frameSrc).toBe(before.frameSrc);
  });

  it('shows a page only when the frame is neither on it nor on its way to it', async () => {
    const { h, send } = await started();
    send(ready('/blog/a'));
    h.shell.showPage('/blog/a/');
    await settle();
    expect(urlCalls(h)).toHaveLength(1);
    h.shell.showPage('/blog/b');
    h.shell.showPage('/blog/b');
    await vi.waitFor(() => expect(urlCalls(h)).toHaveLength(2));
    await settle();
    h.shell.showPage('/blog/b');
    await settle();
    expect(urlCalls(h)).toHaveLength(2);
  });

  it('counts each page asked for, at once, and not a reload or a page it is already on its way to', async () => {
    const { h, send } = await started();
    send(ready('/blog/a'));
    send(ready('/blog/b'));
    h.shell.reload();
    h.shell.showPage('/blog/b');
    expect(h.shell.navigations()).toBe(0);
    h.shell.back();
    h.shell.openPage('/blog/c');
    h.shell.followPage('/blog/d');
    h.shell.showPage('/blog/e');
    h.shell.showPage('/blog/e');
    expect(h.shell.navigations()).toBe(4);
    expect(h.shell.view.value.path).toBe('/blog/b');
  });

  it('loads the newest page asked for, also when it is the one the frame is still on', async () => {
    const { h, send } = await started();
    send(ready('/blog/a'));
    h.shell.showPage('/blog/b');
    h.shell.showPage('/blog/a');
    await vi.waitFor(() =>
      expect(urlCalls(h).at(-1)).toContain(encodeURIComponent('/blog/a')),
    );
  });

  it('reports the page change that came with a failed render', async () => {
    const { pageChanged, send } = await started();
    send({ type: 'preview:ready', path: '/', protocol: PROTOCOL_VERSION });
    send(rendered('/', ['blog/a']));
    send({ type: 'preview:ready', path: '/about', protocol: PROTOCOL_VERSION });
    send({ type: 'preview:error', path: '/about', status: 500, message: 'x' });
    expect(pageChanged.mock.calls).toStrictEqual([[false]]);
  });
});

describe('the shell and a page the changes remove', () => {
  const rendered = (draftId?: number) => ({
    type: 'preview:rendered',
    path: '/blog/a',
    documents: ['blog/a'],
    limits: [],
    renderMs: 1,
    ...(draftId === undefined ? {} : { draftId }),
  });
  const failed = (status: number, draftId?: number, path = '/blog/a') => ({
    type: 'preview:error',
    path,
    status,
    message: 'No page matches "/blog/a"',
    ...(draftId === undefined ? {} : { draftId }),
  });
  const ready = (path: string) => ({
    type: 'preview:ready',
    path,
    protocol: PROTOCOL_VERSION,
  });

  async function started() {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    const send = (data: unknown) =>
      h.deliver({ source: h.frame, origin: ORIGIN, data });
    return { h, send };
  }

  /** The drafts of a page that has loaded, sent twice, so draft 2 is the newest. */
  async function startedAtDraftTwo() {
    const started_ = await started();
    started_.send(ready('/blog/a'));
    started_.h.fireTimers();
    started_.h.shell.draftsChanged();
    started_.h.fireTimers();
    return started_;
  }

  it('shows a 404 of the current draft as a missing page, with nothing refused', async () => {
    const { h, send } = await started();
    send(rendered());
    send(failed(404));
    expect(h.shell.view.value.pageMissing).toBe(true);
    expect(h.shell.renderFailed.value).toEqual([]);
    expect(h.shell.view.value.lastValid).toBe(false);
    expect(h.shell.view.value.message).toBeUndefined();
  });

  it.each([500, 503, 504])(
    'still refuses the page documents for a %i',
    async (status) => {
      const { h, send } = await started();
      send(rendered());
      // The body of the node's own answer: any other 503 is one the node did not give.
      send({ ...failed(status), message: '{"message":"down"}' });
      expect(h.shell.view.value.pageMissing).toBe(false);
      expect(h.shell.renderFailed.value).toEqual(['blog/a']);
    },
  );

  it('keeps a refused draft (422) as the last valid version, not as a missing page', async () => {
    const { h, send } = await started();
    send(rendered());
    send(failed(422));
    expect(h.shell.view.value.pageMissing).toBe(false);
    expect(h.shell.view.value.lastValid).toBe(true);
    expect(h.shell.renderFailed.value).toEqual([]);
  });

  it('lifts the refusal of an earlier failed render when the page then answers 404', async () => {
    const { h, send } = await started();
    send(rendered());
    send(failed(500));
    expect(h.shell.renderFailed.value).toEqual(['blog/a']);
    send(failed(404));
    expect(h.shell.renderFailed.value).toEqual([]);
  });

  it('clears the field errors of an earlier refused draft (422) when the page then answers 404', async () => {
    const { h, send } = await started();
    const errors = [{ key: 'blog/a', path: ['title'], message: 'Too short' }];
    send(rendered());
    send({ ...failed(422), errors });
    expect(h.shell.view.value.draftErrors).toStrictEqual(errors);
    send(failed(404));
    expect(h.shell.view.value.draftErrors).toStrictEqual([]);
    expect(h.shell.view.value.lastValid).toBe(false);
  });

  it('takes the cover away when a current render succeeds again', async () => {
    const { h, send } = await started();
    send(rendered());
    send(failed(404));
    send(rendered());
    expect(h.shell.view.value.pageMissing).toBe(false);
  });

  it('replaces the cover by a refusal when the page then fails with another status', async () => {
    const { h, send } = await started();
    send(rendered());
    send(failed(404));
    send(failed(500));
    expect(h.shell.view.value.pageMissing).toBe(false);
    expect(h.shell.renderFailed.value).toEqual(['blog/a']);
  });

  it('lets an older 404 change nothing after a newer good render', async () => {
    const { h, send } = await startedAtDraftTwo();
    send(rendered(2));
    send(failed(404, 1));
    expect(h.shell.view.value.pageMissing).toBe(false);
  });

  it('lets an older good render change nothing after a newer 404', async () => {
    const { h, send } = await startedAtDraftTwo();
    send(failed(404, 2));
    send(rendered(1));
    expect(h.shell.view.value.pageMissing).toBe(true);
  });

  it('keeps the cover across a load of the same page, and clears it on another page', async () => {
    const { h, send } = await started();
    send(ready('/blog/a'));
    send(rendered());
    send(failed(404));
    send(ready('/blog/a'));
    expect(h.shell.view.value.pageMissing).toBe(true);
    send(ready('/other'));
    expect(h.shell.view.value.pageMissing).toBe(false);
  });

  it('clears the cover when the preview does not match the editor', async () => {
    const { h, send } = await started();
    send(rendered());
    send(failed(404));
    send({ ...ready('/blog/a'), protocol: PROTOCOL_VERSION + 1 });
    expect(h.shell.view.value.pageMissing).toBe(false);
  });

  it('keeps the documents the last good render of the page read when the page then answers 404', async () => {
    const { h, send } = await started();
    send(ready('/blog/a'));
    send(rendered());
    send(failed(404));
    expect(h.shell.view.value.pageMissing).toBe(true);
    expect(h.shell.view.value.pageReads).toStrictEqual(['blog/a']);
  });

  it('lists no documents on a missing page that has not rendered, not those of the page before', async () => {
    const { h, send } = await started();
    send(ready('/blog/a'));
    send(rendered());
    send(ready('/other'));
    send(failed(404, undefined, '/other'));
    expect(h.shell.view.value.pageMissing).toBe(true);
    expect(h.shell.view.value.documents).toStrictEqual([]);
    expect(h.shell.view.value.pageReads).toStrictEqual([]);
  });

  describe('the shell and an address that shows no page', () => {
    const missing = (path: string) => ({ type: 'preview:missing', path });

    it('takes the address, and holds nothing of the page before it', async () => {
      const { h, send } = await started();
      send(ready('/blog/a'));
      send(rendered());
      send(missing('/blgo'));
      const view = h.shell.view.value;
      expect([view.path, view.noPage, view.unanswered]).toStrictEqual([
        '/blgo',
        true,
        false,
      ]);
      expect([view.documents, view.pageReads, view.collections]).toStrictEqual([
        [],
        [],
        [],
      ]);
    });

    it('ends at the next page that announces itself', async () => {
      const { h, send } = await started();
      send(missing('/blgo'));
      send(ready('/blog/a'));
      expect(h.shell.view.value.noPage).toBe(false);
    });

    it('ends at a page of another protocol too', async () => {
      const { h, send } = await started();
      send(missing('/blgo'));
      send({ type: 'preview:ready', path: '/', protocol: 1 });
      expect(h.shell.view.value.noPage).toBe(false);
    });

    it('keeps a page the changes removed as it is when that page loads again', async () => {
      const { h, send } = await started();
      send(ready('/blog/a'));
      send(rendered());
      send(failed(404));
      send(missing('/blog/a'));
      expect(h.shell.view.value.pageMissing).toBe(true);
      expect(h.shell.view.value.noPage).toBe(false);
      expect(h.shell.view.value.pageReads).toStrictEqual(['blog/a']);
    });
  });
});

describe('the shell and a render the preview node did not answer', () => {
  /** The two forms of "no answer": the browser reached no node, or the CMS in front of it did not. */
  const UNANSWERED = [
    [0, 'TypeError: Failed to fetch'],
    [503, 'The preview is not available yet. Try again.'],
  ] as const;
  const rendered = {
    type: 'preview:rendered',
    path: '/',
    documents: ['blog/a'],
    limits: [],
    renderMs: 4,
  };

  async function started() {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    const send = (data: unknown) =>
      h.deliver({ source: h.frame, origin: ORIGIN, data });
    send(readyOf('/'));
    await settle();
    h.fireTimers();
    send(rendered);
    const drafts = () =>
      h.frame.postMessage.mock.calls.filter(
        ([message]) => (message as { type: string }).type === 'preview:draft',
      ).length;
    /** Runs the pending timers of this delay. */
    const elapse = (ms: number) => {
      for (const timer of h.timers.filter((t) => t.ms === ms))
        if (!timer.cancelled && !timer.done) {
          timer.done = true;
          timer.run();
        }
    };
    const fail = (status: number, message: string) =>
      send({ type: 'preview:error', path: '/', status, message });
    return { h, send, drafts, elapse, fail };
  }

  it.each(UNANSWERED)(
    'sends the draft again after a %i, and ends as rendered with no error',
    async (status, text) => {
      const { h, send, drafts, elapse, fail } = await started();
      const before = h.shell.view.value.message;
      const sent = drafts();
      fail(status, text);
      expect(h.shell.view.value.message).toBe(before);
      expect(h.shell.renderFailed.value).toStrictEqual([]);
      elapse(RETRY_PAUSE_MS);
      expect(drafts()).toBe(sent + 1);
      send(rendered);
      elapse(GIVE_UP_MS);
      expect(h.shell.view.value.message).toBeUndefined();
      expect(h.shell.renderFailed.value).toStrictEqual([]);
    },
  );

  it.each(UNANSWERED)(
    'shows the error of a %i when the preview stays down',
    async (status, text) => {
      const { h, drafts, elapse, fail } = await started();
      fail(status, text);
      elapse(RETRY_PAUSE_MS);
      fail(status, text);
      elapse(GIVE_UP_MS);
      expect(h.shell.view.value.message).toStrictEqual({
        level: 'error',
        text: 'The preview is not answering. Try Reload preview.',
      });
      expect(h.shell.renderFailed.value).toStrictEqual(['blog/a']);
      // No more drafts are sent, and a later failure shows at once.
      const sent = drafts();
      elapse(RETRY_PAUSE_MS);
      expect(drafts()).toBe(sent);
      h.shell.report('error', () => 'other');
      fail(status, text);
      expect(h.shell.view.value.message?.level).toBe('error');
    },
  );

  it('shows the node own error at once', async () => {
    const { h, fail } = await started();
    fail(503, '{"code":"render-worker-failed","message":"boom"}');
    expect(h.shell.view.value.message).toStrictEqual({
      level: 'error',
      text: "The site's code did not load: boom",
    });
  });

  it('shows a failure of the bridge at once, not after the wait', async () => {
    const { h, fail } = await started();
    fail(500, 'SyntaxError: Unexpected token <');
    expect(h.shell.view.value.message).toStrictEqual({
      level: 'error',
      text: 'Could not render /: SyntaxError: Unexpected token <',
    });
    expect(h.shell.renderFailed.value).toStrictEqual(['blog/a']);
  });

  it('ends the wait when the page announces another protocol', async () => {
    const { h, send, elapse, fail } = await started();
    fail(0, 'TypeError: Failed to fetch');
    send({ type: 'preview:ready', path: '/', protocol: 1 });
    elapse(GIVE_UP_MS);
    expect(h.shell.view.value.message).toStrictEqual({
      level: 'error',
      text: en.previewOutdated,
    });
  });

  it('does not show a waiting failure over a later error of the node', async () => {
    const { h, drafts, elapse, fail } = await started();
    fail(0, 'TypeError: Failed to fetch');
    fail(500, 'x');
    const shown = h.shell.view.value.message;
    const sent = drafts();
    elapse(RETRY_PAUSE_MS);
    elapse(GIVE_UP_MS);
    expect(drafts()).toBe(sent);
    expect(h.shell.view.value.message).toBe(shown);
  });

  it('ends the wait when the shell stops', async () => {
    const h = harness({ status: statusBody('ready') });
    const stop = h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: { type: 'preview:error', path: '/', status: 0, message: 'x' },
    });
    stop();
    expect(
      h.timers
        .filter((t) => t.ms === RETRY_PAUSE_MS || t.ms === GIVE_UP_MS)
        .map((t) => t.cancelled),
    ).toStrictEqual([true, true]);
  });

  it('drops the wait when a new page announces itself', async () => {
    const { h, send, elapse, fail } = await started();
    fail(0, 'TypeError: Failed to fetch');
    send(readyOf('/other'));
    elapse(GIVE_UP_MS);
    expect(h.shell.view.value.message).toBeUndefined();
    expect(h.shell.renderFailed.value).toStrictEqual([]);
  });
});

describe('the shell and a page that could not be rendered', () => {
  const broken = (
    path: string,
    status = 500,
    message = 'Page render failed: boom\n at x',
  ) => ({
    type: 'preview:error',
    path,
    status,
    message,
  });

  async function started() {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    const send = (data: unknown) =>
      h.deliver({ source: h.frame, origin: ORIGIN, data });
    return { h, send };
  }

  const failedOf = (h: Harness) => [...h.shell.failedPages.value];

  it('keeps the first line of the error, and what the page had read, until it renders again', async () => {
    const { h, send } = await started();
    send(readyOf('/blog/a'));
    send(renderedOf('/blog/a', ['blog/a', 'data:site'], ['tags']));
    send(broken('/blog/a'));
    expect(h.shell.view.value.renderFailure).toBe('boom');
    expect(failedOf(h)).toEqual([['/blog/a', ['blog/a', 'data:site', 'tags']]]);
    send(renderedOf('/blog/a', ['blog/a']));
    expect(h.shell.view.value.renderFailure).toBeUndefined();
    expect(failedOf(h)).toEqual([]);
  });

  it('leaves the message when a failing page loads again, until its render answers', async () => {
    const { h, send } = await started();
    send(readyOf('/blog/a'));
    send(broken('/blog/a'));
    const failed = h.shell.view.value.message;
    expect(failed?.level).toBe('error');
    send(readyOf('/blog/a'));
    expect(h.shell.view.value.message).toEqual(failed);
    send(renderedOf('/blog/a', ['blog/a']));
    expect(h.shell.view.value.message).toBeUndefined();
    expect(h.shell.view.value.renderFailure).toBeUndefined();
  });

  it('clears the failure of the page before when another page is ready', async () => {
    const { h, send } = await started();
    send(readyOf('/blog/a'));
    send(broken('/blog/a'));
    send(readyOf('/blog/b'));
    expect(h.shell.view.value.message).toBeUndefined();
  });

  it('does not know what a page read that never rendered, whatever the page before it read', async () => {
    const { h, send } = await started();
    send(readyOf('/'));
    send(renderedOf('/', ['pages/home'], ['tags']));
    send(readyOf('/blog/a'));
    send(broken('/blog/a'));
    expect(failedOf(h)).toEqual([['/blog/a', []]]);
  });

  it('keeps a failed page while another one renders, and shows no failure there', async () => {
    const { h, send } = await started();
    send(readyOf('/blog/a'));
    send(broken('/blog/a'));
    send(readyOf('/'));
    expect(h.shell.view.value.renderFailure).toBeUndefined();
    send(renderedOf('/', ['pages/home']));
    expect(failedOf(h)).toEqual([['/blog/a', []]]);
  });

  it.each([
    ['a refused draft', 422, 'no'],
    ['a node that did not answer', 0, 'TypeError'],
  ])('records nothing for %s', async (_name, status, message) => {
    const { h, send } = await started();
    send(readyOf('/blog/a'));
    send(broken('/blog/a', status, message));
    h.fireTimers();
    expect(failedOf(h)).toEqual([]);
    expect(h.shell.view.value.renderFailure).toBeUndefined();
  });

  it('holds nothing of the page before one that threw while loading, until it renders', async () => {
    const { h, send } = await started();
    send(readyOf('/blog/a'));
    send(renderedOf('/blog/a', ['blog/a'], ['tags']));
    send({ type: 'preview:failed', path: '/broken', message: 'boom' });
    const view = h.shell.view.value;
    expect([view.path, view.noPage, view.renderFailure]).toStrictEqual([
      '/broken',
      false,
      'boom',
    ]);
    expect([view.documents, view.pageReads, view.collections]).toStrictEqual([
      [],
      [],
      [],
    ]);
    expect([view.message?.level, view.message?.text]).toStrictEqual([
      'error',
      'Could not render /broken: boom',
    ]);
    expect(failedOf(h)).toEqual([['/broken', []]]);
    expect(h.shell.renderFailed.value).toStrictEqual([]);
    send(readyOf('/broken'));
    send(renderedOf('/broken', ['blog/a']));
    expect(h.shell.view.value.renderFailure).toBeUndefined();
    expect(failedOf(h)).toEqual([]);
  });

  it.each([
    [
      'fails to load',
      { type: 'preview:failed', path: '/broken', message: 'boom' },
    ],
    ['has no page', { type: 'preview:missing', path: '/gone' }],
  ])(
    'clears the own document and the names of the page before one that %s',
    async (_name, message) => {
      const { h, send } = await started();
      send(readyOf('/blog/a'));
      send({
        ...renderedOf('/blog/a', ['blog/a']),
        own: { document: 'blog/a', rule: 'props' },
        named: ['blog/a'],
      });
      expect(h.shell.view.value.pageNamed).toStrictEqual(['blog/a']);
      send(message);
      expect([
        h.shell.view.value.pageOwn,
        h.shell.view.value.pageNamed,
      ]).toStrictEqual([undefined, []]);
    },
  );

  it('keeps the names of the page before a load of another page until its render answers', async () => {
    const { h, send } = await started();
    send(readyOf('/blog/a'));
    send({
      ...renderedOf('/blog/a', ['blog/a', 'blog/b']),
      named: ['blog/a', 'blog/b'],
    });
    send(readyOf('/blog/c'));
    expect(h.shell.view.value.documents).toStrictEqual(['blog/a', 'blog/b']);
    expect(h.shell.view.value.pageNamed).toBeUndefined();
  });

  it('says that the page does not work when the error is not known', async () => {
    const { h, send } = await started();
    send({ type: 'preview:failed', path: '/broken' });
    expect(h.shell.view.value.renderFailure).toBe('');
    expect(h.shell.view.value.message?.text).toBe(
      '/broken is not working. Fix it before you publish.',
    );
  });

  it.each([
    ['the render answers 404', broken('/blog/a', 404)],
    ['the address shows no page', { type: 'preview:missing', path: '/blog/a' }],
  ])('drops the page when %s', async (_name, message) => {
    const { h, send } = await started();
    send(readyOf('/blog/a'));
    send(broken('/blog/a'));
    send(message);
    expect(failedOf(h)).toEqual([]);
    expect(h.shell.view.value.renderFailure).toBeUndefined();
  });
});

describe('what the site refuses of a draft is held back from the preview', () => {
  const KEY = 'pages/a';
  const old = { name: 'Old', code: 'A1' };
  const text = { type: 'string' };

  /** A ready shell on page `/`, with a draft of a page whose rows have a name and a code, and its copies. */
  /** `whole`: a second document, whose file is a list and is edited as one json field. */
  async function heldShell(
    rows: readonly unknown[],
    strings?: () => Strings,
    whole?: string,
  ) {
    const drafts = createDraftStore();
    if (whole !== undefined) {
      drafts.open(whole, { revision: 'r1', value: ['a'] });
      drafts.set(whole, [1], 'b');
    }
    drafts.open(KEY, { revision: 'r1', value: { title: 'T', rows: [old] } });
    drafts.set(KEY, ['rows'], rows);
    const row = {
      type: 'object',
      properties: {
        name: text,
        code: text,
        words: { type: 'array', items: text },
      },
      required: ['name', 'code'],
    };
    const tree = fieldTree({
      document: { format: 'json' },
      entry: {
        schema: {
          type: 'object',
          properties: { title: text, rows: { type: 'array', items: row } },
          required: ['title', 'rows'],
        },
      },
    });
    const listTree = fieldTree({
      document: { format: 'json' },
      entry: { schema: { type: 'array', items: text } },
      value: ['a'],
    });
    const copies = createPreviewCopies({
      treeOf: async (key) => ({
        tree: key === whole ? listTree : tree,
        format: 'json',
        unreadable: false,
      }),
      savedOf: (key) => drafts.savedAt(key, []),
      firstOf: async () => undefined,
    });
    const h = harness({
      status: statusBody('ready'),
      drafts,
      copies,
      ...(strings && { strings }),
    });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    const page = (data: unknown): void =>
      h.deliver({ source: h.frame, origin: ORIGIN, data });
    page(readyOf('/'));
    /** Waits until the copies of the newest change wait for the pause before their send. */
    const queued = async (): Promise<void> => {
      await vi.waitFor(() =>
        expect(
          h.timers.some(
            (timer) =>
              !timer.cancelled && !timer.done && timer.ms === DRAFT_PAUSE_MS,
          ),
        ).toBe(true),
      );
      await new Promise((resolve) => setTimeout(resolve));
    };
    /** Sends the copies made so far. */
    const sent = async (): Promise<void> => {
      await queued();
      for (const timer of h.timers)
        if (!timer.cancelled && !timer.done && timer.ms === DRAFT_PAUSE_MS) {
          timer.done = true;
          timer.run();
        }
    };
    const posted = (type: string) =>
      h.frame.postMessage.mock.calls
        .map(([message]) => message)
        .filter((message) => message.type === type);
    const refuse = (path: (string | number)[], key = KEY): void =>
      page({
        type: 'preview:error',
        path: '/',
        status: 422,
        message: 'Unsaved changes do not fit the schema',
        errors: [{ key, path, message: 'no' }],
        draftId: posted('preview:draft').at(-1)?.draftId,
      });
    const render = (): void =>
      page(renderedOf('/', [KEY], [], posted('preview:draft').at(-1)?.draftId));
    /** The rows of the newest draft the page got. */
    const rowsSent = () => posted('preview:draft').at(-1)?.documents[KEY]?.rows;
    await sent();
    return { h, page, queued, sent, posted, refuse, render, rowsSent, drafts };
  }

  it('sends the samples, then the draft without the refused row, with nothing said', async () => {
    const held = await heldShell([{ name: '', code: '' }, old]);
    expect(held.rowsSent()).toStrictEqual([
      { name: 'Name', code: 'Code' },
      old,
    ]);
    held.refuse(['rows', 0, 'code']);
    expect(held.h.shell.view.value.lastValid).toBe(false);
    expect(held.h.shell.view.value.message).toBeUndefined();
    await held.sent();
    expect(held.rowsSent()).toStrictEqual([old]);
    held.render();
    expect(held.h.shell.view.value.draftErrors).toStrictEqual([]);
    expect(held.h.shell.view.value.renderedPath).toBe('/');
  });

  it('marks a refused value while its last good one is shown', async () => {
    const held = await heldShell([{ name: 'New', code: 'A2' }]);
    held.render();
    held.drafts.set(KEY, ['rows', 0, 'code'], 'x');
    held.h.shell.draftsChanged();
    await held.sent();
    held.refuse(['rows', 0, 'code']);
    await held.sent();
    expect(held.rowsSent()).toStrictEqual([{ name: 'New', code: 'A2' }]);
    held.render();
    expect(held.h.shell.view.value.lastValid).toBe(false);
    expect(held.h.shell.view.value.draftErrors).toStrictEqual([
      { key: KEY, path: ['rows', 0, 'code'], message: 'no' },
    ]);
  });

  /** The added items the newest draft names. */
  const addedOf = (held: Awaited<ReturnType<typeof heldShell>>) =>
    held.posted('preview:draft').at(-1)?.added;

  it('names the added rows, each tinted until the save, with a tag only while something is to fill in', async () => {
    const held = await heldShell([old, { name: '', code: '' }]);
    expect(addedOf(held)).toStrictEqual([
      {
        document: KEY,
        path: ['rows', 1],
        tag: en.newTag(en.toFillIn(2)),
        mark: 'open',
        go: undefined,
      },
    ]);
    held.drafts.set(KEY, ['rows', 1], { name: 'N', code: 'B2' });
    held.h.shell.draftsChanged();
    await held.sent();
    expect(addedOf(held)).toStrictEqual([
      {
        document: KEY,
        path: ['rows', 1],
        tag: undefined,
        mark: 'open',
        go: undefined,
      },
    ]);
  });

  it('sends the drafts with a document whose whole file is one field, which has no added rows', async () => {
    const list = 'pages/list';
    const held = await heldShell(
      [old, { name: '', code: '' }],
      undefined,
      list,
    );
    const posted = held.posted('preview:draft').at(-1);
    expect(Object.keys(posted?.documents ?? {}).sort()).toStrictEqual(
      [KEY, list].sort(),
    );
    expect(
      addedOf(held)?.map((item: { document: string }) => item.document),
    ).toStrictEqual([KEY]);
  });

  it('names none once the document is as it was saved', async () => {
    const held = await heldShell([old, { name: '', code: '' }]);
    held.drafts.set(KEY, ['rows'], [old]);
    held.h.shell.draftsChanged();
    await held.sent();
    expect(held.posted('preview:draft').at(-1)).not.toHaveProperty('added');
  });

  it('names a line where a row that is left out would be', async () => {
    const held = await heldShell([old, { name: 'N', code: 'x' }]);
    held.refuse(['rows', 1, 'code']);
    await held.sent();
    expect(held.rowsSent()).toStrictEqual([old]);
    expect(addedOf(held)).toStrictEqual([
      {
        document: KEY,
        path: ['rows', 1],
        tag: en.newLine('N', 0),
        mark: 'line',
        go: undefined,
      },
    ]);
  });

  /** The shell with a row to fill in, rendered, and what moves the add on. */
  async function adding() {
    const held = await heldShell([old, { name: '', code: '' }]);
    const idNow = (): number => held.posted('preview:draft').at(-1)?.draftId;
    const goes = () => addedOf(held)?.map((item: { go?: number }) => item.go);
    const add = (): void => held.h.shell.added?.(KEY, ['rows', 1]);
    const edit = (name: string): void => {
      held.drafts.set(KEY, ['rows', 1, 'name'], name);
      held.h.shell.draftsChanged();
    };
    const change = async (name: string): Promise<void> => {
      edit(name);
      await held.sent();
    };
    /** The page's probe answers for the render of this draft. */
    const probed = (draftId: number): void =>
      held.page(shownOf('/', {}, true, draftId));
    held.render();
    probed(idNow());
    return { ...held, idNow, goes, add, edit, change, probed };
  }

  it('has the page go to the row just added, until the page has its positions', async () => {
    const t = await adding();
    t.add();
    await t.change('A');
    expect(t.goes()).toStrictEqual([1]);
    await t.change('B');
    expect(t.goes()).toStrictEqual([1]);
    // The answer carries the draft of the render its probe started with.
    t.render();
    t.probed(t.idNow());
    await t.change('C');
    expect(t.goes()).toStrictEqual([undefined]);
  });

  it('keeps the add to go to when a probe answers after it is queued and before it is posted', async () => {
    const t = await adding();
    const before = t.idNow();
    t.add();
    t.edit('A');
    await t.queued();
    t.probed(before);
    await t.change('B');
    expect(t.goes()).toStrictEqual([1]);
  });

  it('keeps the add to go to through the answer of an earlier draft', async () => {
    const t = await adding();
    const before = t.idNow();
    t.add();
    await t.change('A');
    // The render of the add has landed, and the probe that started before it answers.
    t.render();
    t.probed(before);
    await t.change('B');
    expect(t.goes()).toStrictEqual([1]);
  });

  it('keeps a second add to go to when the first one is answered', async () => {
    const t = await adding();
    t.add();
    await t.change('A');
    const first = t.idNow();
    t.render();
    t.add();
    // The first add's answer arrives before the second one has gone out.
    t.edit('B');
    await t.queued();
    t.probed(first);
    await t.change('C');
    expect(t.goes()).toStrictEqual([2]);
    t.probed(first);
    await t.change('D');
    expect(t.goes()).toStrictEqual([2]);
    t.render();
    t.probed(t.idNow());
    await t.change('E');
    expect(t.goes()).toStrictEqual([undefined]);
  });

  it('has the page go to an added value, which has no tag', async () => {
    const held = await heldShell([old]);
    held.h.shell.added?.(KEY, ['rows', 0, 'words', 0]);
    held.drafts.set(KEY, ['rows', 0, 'words'], ['one']);
    held.h.shell.draftsChanged();
    await held.sent();
    expect(addedOf(held)).toStrictEqual([
      {
        document: KEY,
        path: ['rows', 0, 'words', 0],
        tag: undefined,
        mark: undefined,
        go: 1,
      },
    ]);
  });

  it('writes the tags again in another language', async () => {
    let strings: Strings = en;
    const held = await heldShell([old, { name: '', code: '' }], () => strings);
    strings = es;
    held.h.shell.relabel();
    await held.sent();
    expect(addedOf(held)?.[0]?.tag).toBe(es.newTag(es.toFillIn(2)));
  });

  it('corrects the copies of one change twice at most, and again after the next change', async () => {
    const row = (name: string) => ({ name, code: 'x' });
    const held = await heldShell([row('B'), row('C'), row('D'), old]);
    for (const _ of [1, 2]) {
      held.refuse(['rows', 0, 'code']);
      expect(held.h.shell.view.value.lastValid).toBe(false);
      await held.sent();
    }
    expect(held.rowsSent()).toStrictEqual([row('D'), old]);
    held.refuse(['rows', 0, 'code']);
    expect(held.h.shell.view.value.lastValid).toBe(true);
    // The mark is on the row of the draft.
    expect(held.h.shell.view.value.draftErrors).toStrictEqual([
      { key: KEY, path: ['rows', 2, 'code'], message: 'no' },
    ]);
    held.drafts.set(KEY, ['title'], 'U');
    held.h.shell.draftsChanged();
    await held.sent();
    expect(held.rowsSent()).toStrictEqual([old]);
    held.render();
    expect(held.h.shell.view.value.lastValid).toBe(false);
  });

  /** Lets the drafts rest: runs the live timer that lifts what is held back, and says whether there was one. */
  const rest = (h: Harness): boolean => {
    const timer = h.timers.findLast(
      ({ ms, cancelled, done }) => ms === 1000 && !cancelled && !done,
    );
    if (timer === undefined) return false;
    timer.done = true;
    timer.run();
    return true;
  };

  /** A shell where a rule over two fields refused the code, whose saved value is held, and then the name was changed. */
  async function ruleShell() {
    const held = await heldShell([{ name: 'Old', code: 'B2' }]);
    held.refuse(['rows', 0, 'code']);
    await held.sent();
    held.render();
    expect(held.rowsSent()).toStrictEqual([old]);
    // The change that was refused is not sent again as it is.
    expect(rest(held.h)).toBe(false);
    held.drafts.set(KEY, ['rows', 0, 'name'], 'New');
    held.h.shell.draftsChanged();
    await held.sent();
    return held;
  }

  it('shows a value that another field put right, and takes its mark away, once the drafts rest', async () => {
    const held = await ruleShell();
    held.render();
    expect(held.h.shell.view.value.draftErrors).toHaveLength(1);
    expect(rest(held.h)).toBe(true);
    await held.sent();
    expect(held.rowsSent()).toStrictEqual([{ name: 'New', code: 'B2' }]);
    held.render();
    expect(held.h.shell.view.value.draftErrors).toStrictEqual([]);
    expect(rest(held.h)).toBe(false);
  });

  it('does so too when the held value itself is what the other field makes wrong', async () => {
    const held = await ruleShell();
    held.refuse([]);
    expect(held.h.shell.view.value.lastValid).toBe(true);
    expect(rest(held.h)).toBe(true);
    await held.sent();
    held.render();
    expect(held.h.shell.view.value.lastValid).toBe(false);
    expect(held.h.shell.view.value.draftErrors).toStrictEqual([]);
  });

  it.each([422, 500])(
    'holds a value back again when the page without it fails with %i, once for each change',
    async (status) => {
      const held = await ruleShell();
      held.render();
      const marks = held.h.shell.view.value.draftErrors;
      rest(held.h);
      await held.sent();
      held.page({
        type: 'preview:error',
        path: '/',
        status,
        message: 'no',
        ...(status === 422 && {
          errors: [{ key: KEY, path: [], message: '' }],
        }),
        draftId: held.posted('preview:draft').at(-1)?.draftId,
      });
      expect(held.h.shell.view.value.lastValid).toBe(false);
      expect(held.h.shell.view.value.message).toBeUndefined();
      await held.sent();
      expect(held.rowsSent()).toStrictEqual([{ name: 'New', code: 'A1' }]);
      held.render();
      expect(held.h.shell.view.value.draftErrors).toStrictEqual(marks);
      expect(rest(held.h)).toBe(false);
    },
  );

  it('holds a value back again when the drafts change before the page has answered', async () => {
    const held = await ruleShell();
    held.render();
    rest(held.h);
    await held.sent();
    held.drafts.set(KEY, ['title'], 'U');
    held.h.shell.draftsChanged();
    await held.sent();
    expect(held.rowsSent()).toStrictEqual([{ name: 'New', code: 'A1' }]);
    held.render();
    expect(rest(held.h)).toBe(true);
  });

  it('counts the time that a copy took as part of the pause before it is sent', async () => {
    const held = await heldShell([old]);
    held.drafts.set(KEY, ['title'], 'U');
    const timers = held.h.timers.length;
    held.h.shell.draftsChanged();
    clock.mockReturnValue(50);
    await vi.waitFor(() => expect(held.h.timers.length).toBe(timers + 1));
    expect(held.h.timers.at(-1)?.ms).toBe(DRAFT_PAUSE_MS - 50);
  });

  it('waits again when the drafts change while they rest', async () => {
    const held = await ruleShell();
    held.render();
    held.drafts.set(KEY, ['title'], 'U');
    held.h.shell.draftsChanged();
    expect(rest(held.h)).toBe(false);
    await held.sent();
    held.render();
    expect(rest(held.h)).toBe(true);
  });

  it('says that the last valid version is shown when nothing can be held back', async () => {
    const held = await heldShell([old, { name: 'New', code: 'A2' }]);
    held.refuse(['title'], 'pages/b');
    expect(held.h.shell.view.value.lastValid).toBe(true);
    expect(held.h.shell.view.value.draftErrors).toStrictEqual([
      { key: 'pages/b', path: ['title'], message: 'no' },
    ]);
  });

  it('reads what stands around a click, and the other copies, by the places the draft has', async () => {
    const held = await heldShell([{ name: 'New', code: 'x' }, old]);
    held.refuse(['rows', 0, 'code']);
    await held.sent();
    held.render();

    const onPage = { document: KEY, path: ['rows', 0, 'name'] };
    const mark = { mark: `${KEY}#rows[0]` };
    const place = { text: 'Old', tag: 'p', x: 1, y: 1, target: 'text' };
    held.page({
      type: 'preview:click',
      ...place,
      near: [onPage, mark],
      others: [[onPage], [mark]],
    });
    const inDraft = { document: KEY, path: ['rows', 1, 'name'] };
    expect(held.h.shell.click.value).toStrictEqual({
      type: 'preview:click',
      ...place,
      near: [inDraft, mark],
      others: [[inDraft], [mark]],
    });
    expect(held.h.shell.draftRow?.(KEY, ['rows'], 0)).toBe(1);
  });

  it('names a field to the page, and reads it from the page, by the place each side has it at', async () => {
    const held = await heldShell([{ name: 'New', code: 'x' }, old]);
    const { shell } = held.h;
    held.refuse(['rows', 0, 'code']);
    await held.sent();
    held.render();

    void shell.scrollTo(KEY, ['rows', 1, 'name']);
    expect(held.posted('preview:scroll-to').at(-1)?.path).toStrictEqual([
      'rows',
      0,
      'name',
    ]);
    expect(await shell.scrollTo(KEY, ['rows', 0, 'name'])).toBe('no');
    shell.highlight(KEY, ['rows', 1, 'name']);
    expect(held.posted('preview:highlight').at(-1)).toStrictEqual({
      type: 'preview:highlight',
      kind: 'editing',
      document: KEY,
      path: ['rows', 0, 'name'],
    });
    shell.highlight(KEY, ['rows', 1, 'name'], 'Name: Old');
    expect(held.posted('preview:highlight').at(-1)).toStrictEqual({
      type: 'preview:highlight',
      kind: 'editing',
      document: KEY,
      path: ['rows', 0, 'name'],
      tag: 'Name: Old',
      hidden: en.hiddenWord,
    });
    shell.highlight(KEY, ['rows', 0, 'name']);
    expect(held.posted('preview:highlight').at(-1)).toStrictEqual({
      type: 'preview:highlight',
      kind: 'none',
    });
    shell.showFields(KEY);
    expect(held.posted('preview:fields')).toStrictEqual([
      { type: 'preview:fields', document: KEY },
    ]);

    const place = { text: 'Old', tag: 'p', x: 1, y: 1, target: 'text' };
    held.page({
      type: 'preview:click',
      document: KEY,
      path: ['rows', 0, 'name'],
      ...place,
    });
    expect(shell.click.value?.path).toStrictEqual(['rows', 1, 'name']);
    held.page({ type: 'preview:click', ...place });
    expect(shell.click.value).toStrictEqual({
      type: 'preview:click',
      ...place,
    });
    const hovered = vi.fn(async () => 'Name');
    shell.onHover(hovered);
    held.page({
      type: 'preview:hover',
      document: KEY,
      path: ['rows', 0, 'name'],
    });
    expect(hovered).toHaveBeenCalledWith({
      kind: 'hover',
      document: KEY,
      path: ['rows', 1, 'name'],
    });
    await vi.waitFor(() =>
      expect(held.posted('preview:hover-name')).toStrictEqual([
        {
          type: 'preview:hover-name',
          document: KEY,
          path: ['rows', 0, 'name'],
          name: 'Name',
        },
      ]),
    );
    held.page({
      type: 'preview:shown',
      path: '/',
      documents: {
        [KEY]: {
          body: [['rows', 0, 'name']],
          head: [['title']],
          landmarks: { main: [['rows', 0, 'name']] },
          own: [
            ['rows', 0],
            ['rows', 0, 'name'],
          ],
          parts: [['rows', 0]],
          unsure: [['rows', 0, 'code']],
        },
      },
      complete: true,
      draftId: held.posted('preview:draft').at(-1)?.draftId,
    });
    const shown = shell.shown.value?.documents.get(KEY);
    expect(shown?.own).toStrictEqual([
      ['rows', 1],
      ['rows', 1, 'name'],
    ]);
    expect(shown?.parts).toStrictEqual([['rows', 1]]);
    expect(shown?.unsure).toStrictEqual([['rows', 1, 'code']]);
    expect(shown?.body).toStrictEqual([['rows', 1, 'name']]);
    expect(shown?.head).toStrictEqual([['title']]);
    expect(shown?.places).toStrictEqual(['main']);
  });

  it('tells a move by the place the page has the row at, and the one it will have', async () => {
    const more = { name: 'More', code: 'A3' };
    const held = await heldShell([{ name: 'New', code: 'x' }, old, more]);
    held.refuse(['rows', 0, 'code']);
    await held.sent();
    held.render();
    held.drafts.set(KEY, ['rows'], [{ name: 'New', code: 'x' }, more, old]);
    held.h.shell.moved(KEY, ['rows', 1], ['rows', 2]);
    held.h.shell.draftsChanged();
    await held.sent();
    expect(held.posted('preview:highlight').at(-1)).toMatchObject({
      kind: 'moved',
      path: ['rows', 0],
      from: ['rows', 1],
    });
  });
});

describe('the pages shown, the back arrow and a link of the address', () => {
  /** A started shell on the home page, with a way to announce a page of the frame. */
  async function onHome(refused: () => boolean = () => false) {
    const pageChanged = vi.fn<(asked: boolean) => void>();
    let status: unknown = statusBody('ready');
    const answered = standardReplies(() => status);
    const h = harness({
      replies: (url) =>
        refused() && url.startsWith('/api/preview-url')
          ? { status: 500, body: {} }
          : answered(url),
      pageChanged,
    });
    const setStatus = (next: unknown) => {
      status = next;
    };
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    const send = (data: unknown) =>
      h.deliver({ source: h.frame, origin: ORIGIN, data });
    const arrive = (path: string) => send(readyOf(path));
    arrive('/');
    return { h, pageChanged, send, arrive, setStatus };
  }

  const trailOf = (h: Harness) => h.shell.view.value.history?.trail;

  /** The paths asked for after the first load. */
  const asked = (h: Harness) =>
    urlCalls(h)
      .slice(1)
      .map((url) =>
        new URL(url, 'http://cms.invalid').searchParams.get('path'),
      );

  it('lists each page the frame shows, and a reload adds nothing', async () => {
    const { h, arrive } = await onHome();
    arrive('/faq');
    arrive('/faq');
    expect(trailOf(h)).toStrictEqual(['/', '/faq']);
  });

  it('goes back one page for each press, also before the first one arrives', async () => {
    const { h, arrive } = await onHome();
    arrive('/a');
    arrive('/b');
    h.shell.back();
    h.shell.back();
    // Both are asked for; only the newest reaches the frame.
    await vi.waitFor(() => expect(asked(h)).toStrictEqual(['/a', '/']));
    // The list loses its steps when the page arrives, not before.
    expect(trailOf(h)).toStrictEqual(['/', '/a', '/b']);
    arrive('/');
    expect(trailOf(h)).toStrictEqual(['/']);
    h.shell.back();
    await settle();
    expect(asked(h)).toStrictEqual(['/a', '/']);
  });

  it('adds no step when the page being left announces itself again before the arrow arrives', async () => {
    const { h, arrive } = await onHome();
    arrive('/a');
    arrive('/b');
    h.shell.back();
    arrive('/b');
    arrive('/a');
    expect(trailOf(h)).toStrictEqual(['/', '/a']);
    h.shell.back();
    await vi.waitFor(() => expect(asked(h).at(-1)).toBe('/'));
  });

  it('goes further back after the first page arrives while the second is on its way', async () => {
    const { h, arrive } = await onHome();
    arrive('/a');
    arrive('/b');
    h.shell.back();
    h.shell.back();
    arrive('/a');
    arrive('/');
    expect(trailOf(h)).toStrictEqual(['/']);
  });

  it.each<[string, (shell: Shell) => void, string]>([
    ['Reload', (shell) => shell.reload(), '/'],
    ['a page asked for', (shell) => shell.openPage('/c'), '/a'],
    ['a page shown', (shell) => shell.showPage('/c'), '/a'],
    ['a link of the address', (shell) => shell.followPage('/c'), '/a'],
  ])(
    'waits for no page back once %s takes its place',
    async (_name, move, next) => {
      const { h, arrive } = await onHome();
      arrive('/a');
      h.shell.back();
      move(h.shell);
      h.shell.back();
      await vi.waitFor(() => expect(asked(h).at(-1)).toBe(next));
    },
  );

  it.each(['the page gone back to redirects', 'a link clicked wins'])(
    'goes on from the page that arrived when %s',
    async () => {
      const { h, arrive } = await onHome();
      arrive('/a');
      arrive('/b');
      h.shell.back();
      await vi.waitFor(() => expect(h.shell.view.value.frameLoads).toBe(2));
      arrive('/x');
      h.shell.frameLoaded();
      expect(trailOf(h)).toStrictEqual(['/', '/a', '/b', '/x']);
      h.shell.back();
      await vi.waitFor(() => expect(asked(h).at(-1)).toBe('/b'));
    },
  );

  it('gets past a page that sends the preview back to the page it was leaving', async () => {
    const { h, arrive } = await onHome();
    arrive('/a');
    arrive('/b');
    h.shell.back();
    await vi.waitFor(() => expect(h.shell.view.value.frameLoads).toBe(2));
    arrive('/b');
    h.shell.back();
    await vi.waitFor(() => expect(asked(h)).toStrictEqual(['/a', '/']));
  });

  it('asks again for a page back that could not be asked for', async () => {
    let refused = false;
    const { h, arrive } = await onHome(() => refused);
    arrive('/a');
    arrive('/b');
    refused = true;
    h.shell.back();
    await vi.waitFor(() =>
      expect(h.shell.view.value.message?.level).toBe('error'),
    );
    refused = false;
    h.shell.back();
    await vi.waitFor(() => expect(asked(h)).toStrictEqual(['/a', '/a']));
  });

  it('waits for no page back that shows no page any more', async () => {
    const { h, send, arrive } = await onHome();
    arrive('/a');
    arrive('/b');
    h.shell.back();
    send({ type: 'preview:missing', path: '/a' });
    arrive('/a');
    expect(trailOf(h)).toStrictEqual(['/', '/b', '/a']);
  });

  it('closes what a link of the page closes, on a move back and on a link of the address', async () => {
    const { h, pageChanged, arrive } = await onHome();
    h.shell.openPage('/a');
    await vi.waitFor(() => expect(h.shell.view.value.frameLoads).toBe(2));
    arrive('/a');
    h.shell.back();
    await vi.waitFor(() => expect(h.shell.view.value.frameLoads).toBe(3));
    arrive('/');
    h.shell.followPage('/b');
    await vi.waitFor(() => expect(h.shell.view.value.frameLoads).toBe(4));
    arrive('/b');
    expect(pageChanged.mock.calls).toStrictEqual([[true], [false], [false]]);
  });

  it('goes back from an address with no page to the last page, and keeps that address out of the list', async () => {
    const { h, pageChanged, send, arrive } = await onHome();
    arrive('/a');
    h.shell.followPage('/nothing');
    await vi.waitFor(() => expect(h.shell.view.value.frameLoads).toBe(2));
    send({ type: 'preview:missing', path: '/nothing' });
    expect(pageChanged.mock.lastCall).toStrictEqual([false]);
    expect(trailOf(h)).toStrictEqual(['/', '/a']);
    h.shell.back();
    await vi.waitFor(() => expect(asked(h)).toStrictEqual(['/nothing', '/a']));
  });

  it('forgets a page that shows no page any more', async () => {
    const { h, send, arrive } = await onHome();
    arrive('/a');
    arrive('/b');
    send({ type: 'preview:missing', path: '/a' });
    expect(h.shell.view.value.history).toStrictEqual({
      trail: ['/', '/b'],
      seen: ['/', '/b'],
    });
  });

  it('forgets the pages of a document that is gone: the ones shown as its own, and the declared one', async () => {
    const { h, send, arrive } = await onHome();
    const rendered = (path: string, document: string) =>
      send({
        ...renderedOf(path, [document]),
        own: { document, rule: 'props' },
      });
    arrive('/crew/ana');
    rendered('/crew/ana', 'people/ana');
    arrive('/crew/bo');
    rendered('/crew/bo', 'people/bo');
    arrive('/walks/coast');
    h.shell.documentGone('people/ana');
    expect(h.shell.view.value.history?.seen).toStrictEqual([
      '/',
      '/crew/bo',
      '/walks/coast',
    ]);
    h.shell.documentGone('walks/coast', '/walks/coast');
    expect(h.shell.view.value.history).toStrictEqual({
      trail: ['/', '/crew/bo'],
      seen: ['/', '/crew/bo'],
    });
  });

  it('adds the base to the declared address of a document that is gone', async () => {
    const h = harness({ status: statusBody('ready'), base: () => '/club' });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    const send = (path: string) =>
      h.deliver({ source: h.frame, origin: ORIGIN, data: readyOf(path) });
    send('/club/');
    send('/club/walks/coast');
    h.shell.documentGone('walks/coast', '/walks/coast');
    expect(h.shell.view.value.history?.seen).toStrictEqual(['/club/']);
  });

  it('keeps no list for an address with no page before the first page', async () => {
    const h = harness({ status: statusBody('ready') });
    h.shell.start();
    await vi.waitFor(() => expect(h.shell.view.value.frameSrc).toBeDefined());
    h.deliver({
      source: h.frame,
      origin: ORIGIN,
      data: { type: 'preview:missing', path: '/gone' },
    });
    expect(h.shell.view.value.history).toBeUndefined();
    h.shell.back();
    await settle();
    expect(asked(h)).toStrictEqual([]);
  });

  it('asks for no page while the node is not ready', async () => {
    const { h, arrive, setStatus } = await onHome();
    arrive('/a');
    setStatus(statusBody('starting'));
    await vi.waitFor(() => {
      h.fireTimers();
      expect(h.shell.view.value.frameText).toBeDefined();
    });
    h.shell.back();
    h.shell.followPage('/b');
    await settle();
    expect(asked(h)).toStrictEqual([]);
    expect(trailOf(h)).toStrictEqual(['/', '/a']);
  });
});

describe('the shell and the sign-in', () => {
  const refused: Reply = {
    status: 401,
    body: { error: 'signed-out', message: 'You are signed out.' },
  };

  it('shows no message of its own for a refused overlay or preview URL', async () => {
    const h = harness({
      replies: (url) =>
        url.startsWith('/api/status')
          ? { status: 200, body: statusBody('ready') }
          : refused,
    });
    h.shell.start();
    await settle();
    await settle();
    expect(h.calls).toContain('/api/preview-url?path=%2F');
    expect(h.shell.view.value.message).toBeUndefined();
  });

  it('gives each answer of the site to who reads the name, and again when asked', async () => {
    const siteRead = vi.fn();
    let body: unknown = { nonsense: true };
    const api = apiWith(() => ({ status: 200, body }));
    const shell = createShell({
      ...harness().deps,
      fetchImpl: api.fetchImpl,
      siteRead,
    });
    await shell.readSite?.();
    expect(siteRead).not.toHaveBeenCalled();
    body = {
      site: 'demo',
      previewOrigin: ORIGIN,
      renderIsolation: { mode: 'auto', spares: 2, idleMinutes: 15 },
      versions: { avc: '1', protocol: 2, astro: null, node: '26' },
      reloadPaths: [],
      signedIn: { name: 'Sam Rivers' },
    };
    await shell.readSite?.();
    expect(siteRead.mock.calls).toStrictEqual([[body]]);
  });
});

describe('the shell and a switch to another page', () => {
  const readyAt = (path: string) => ({
    type: 'preview:ready',
    path,
    protocol: PROTOCOL_VERSION,
  });
  const overlayCalls = (h: Harness) =>
    h.calls.filter((url) => url.startsWith('/api/overlay'));
  const arrive = (h: Harness, path: string) =>
    h.deliver({ source: h.frame, origin: ORIGIN, data: readyAt(path) });
  /** Sends the drafts that wait for their pause, and gives the titles the page was sent last. */
  const sentTitle = (h: Harness): unknown => {
    for (const timer of h.timers)
      if (timer.ms < 1000 && !timer.cancelled && !timer.done) {
        timer.done = true;
        timer.run();
      }
    const drafts = h.frame.postMessage.mock.calls
      .map(([message]) => message)
      .filter((message) => message.type === 'preview:draft');
    return drafts.at(-1)?.documents['blog/a']?.title;
  };

  /** A shell on the home page, whose first overlay read is answered and whose next ones are held. */
  async function onHomePage(
    urlReply: (url: string) => Reply = () => ({
      status: 200,
      body: { url: `${ORIGIN}/?preview_token=t1`, origin: ORIGIN },
    }),
  ) {
    const state = {
      overlay: overlayWith('first'),
      status: statusBody('ready') as unknown,
      url: urlReply,
    };
    const pageChanged = vi.fn<(asked: boolean) => void>();
    const h = harness({
      holdOverlay: true,
      pageChanged,
      replies: (url) => {
        if (url.startsWith('/api/status'))
          return { status: 200, body: state.status };
        if (url.startsWith('/api/overlay')) return state.overlay;
        return state.url(url);
      },
    });
    await startedOnOverlay(h);
    arrive(h, '/');
    await settle();
    return { h, state, pageChanged };
  }

  /** Asks for a page and waits until the frame is pointed at it. */
  async function pointed(h: Harness, path: string, loads: number) {
    h.shell.openPage(path);
    await vi.waitFor(() => expect(h.shell.view.value.frameLoads).toBe(loads));
  }

  /** What the page before, or a redirect, can answer while the frame loads. */
  const OTHER_ANSWERS = [
    ['a ready', readyAt],
    ['no page', (path: string) => ({ type: 'preview:missing', path })],
    ['a broken page', (path: string) => ({ type: 'preview:failed', path })],
    [
      'another protocol',
      (path: string) => ({ ...readyAt(path), protocol: PROTOCOL_VERSION + 1 }),
    ],
  ] as const;

  it('keeps the wait when the page being left announces itself late', async () => {
    const { h, pageChanged } = await onHomePage();
    await pointed(h, '/a', 2);
    arrive(h, '/');
    expect(h.shell.view.value.opening).toBe(true);
    expect(overlayCalls(h)).toHaveLength(2);
    arrive(h, '/a');
    expect(h.shell.view.value.opening).toBe(false);
    expect(overlayCalls(h)).toHaveLength(2);
    // The page asked for is still the editor's own move: it closes no document.
    expect(pageChanged.mock.calls).toStrictEqual([[true]]);
  });

  it.each(OTHER_ANSWERS)(
    'keeps the wait for a newer page when an earlier one answers with %s',
    async (_name, answerOf) => {
      const { h, pageChanged } = await onHomePage();
      await pointed(h, '/a', 2);
      await pointed(h, '/b', 3);
      h.deliver({ source: h.frame, origin: ORIGIN, data: answerOf('/a') });
      expect(h.shell.view.value.opening).toBe(true);
      arrive(h, '/b');
      expect(h.shell.view.value.opening).toBe(false);
      expect(pageChanged.mock.calls.flat()).not.toContain(false);
    },
  );

  it.each(OTHER_ANSWERS)(
    'ends the wait at the load when the page redirects and answers with %s',
    async (_name, answerOf) => {
      const { h } = await onHomePage();
      await pointed(h, '/a', 2);
      // Back to the page being left, as a redirect can.
      h.deliver({ source: h.frame, origin: ORIGIN, data: answerOf('/') });
      expect(h.shell.view.value.opening).toBe(true);
      expect(overlayCalls(h)).toHaveLength(2);
      h.shell.frameLoaded();
      expect(h.shell.view.value.opening).toBe(false);
      expect(h.shell.view.value.loading).toBe(false);
      expect(overlayCalls(h)).toHaveLength(3);
      // The page answered, so no check for a silent one starts.
      h.fireTimers();
      expect(h.shell.view.value.unanswered).toBe(false);
    },
  );

  it('ends the wait when a redirect announces itself after the load', async () => {
    const { h } = await onHomePage();
    await pointed(h, '/a', 2);
    h.shell.frameLoaded();
    expect(h.shell.view.value.opening).toBe(true);
    arrive(h, '/');
    expect(h.shell.view.value.opening).toBe(false);
  });

  it('keeps the wait of a newer page when the load of the one before comes first', async () => {
    const { h } = await onHomePage();
    await pointed(h, '/a', 2);
    arrive(h, '/');
    h.shell.openPage('/b');
    h.shell.frameLoaded();
    expect(h.shell.view.value.opening).toBe(true);
  });

  it.each([
    ['before', 'a ready', OTHER_ANSWERS[0][1]],
    ['after', 'a ready', OTHER_ANSWERS[0][1]],
    ['before', 'no page', OTHER_ANSWERS[1][1]],
    ['after', 'no page', OTHER_ANSWERS[1][1]],
    ['before', 'a broken page', OTHER_ANSWERS[2][1]],
    ['after', 'a broken page', OTHER_ANSWERS[2][1]],
  ])(
    'closes no document when the page before answers late, %s its own load, and the page asked for answers with %s',
    async (order, _name, answerOf) => {
      const { h, pageChanged } = await onHomePage();
      await pointed(h, '/a', 2);
      arrive(h, '/a');
      await pointed(h, '/b', 3);
      // The load of the page before comes after the frame was pointed at the next one.
      if (order === 'after') h.shell.frameLoaded();
      arrive(h, '/a');
      if (order === 'before') h.shell.frameLoaded();
      h.deliver({ source: h.frame, origin: ORIGIN, data: answerOf('/b') });
      expect(pageChanged.mock.calls.flat()).not.toContain(false);
      // A move the person makes from there is still theirs.
      arrive(h, '/c');
      expect(pageChanged.mock.lastCall).toStrictEqual([false]);
    },
  );

  it('asks for no page of a new bundle before the read of the click answers', async () => {
    const { h, state } = await onHomePage();
    state.status = statusBody('ready', {
      node: { state: 'ready', bundleId: 'b2', error: null },
    });
    h.timers.find((timer) => timer.ms === STATUS_IDLE_POLL_MS)?.run();
    await vi.waitFor(() => expect(h.overlayAnswers).toHaveLength(2));
    const move = h.shell.expectPage();
    move.show('/a');
    await settle();
    const askedFor = () =>
      h.calls.filter((url) => url.includes('path=%2Fa')).length;
    expect(h.overlayAnswers).toHaveLength(3);
    expect(askedFor()).toBe(0);
    h.overlayAnswers[2]?.();
    await vi.waitFor(() => expect(askedFor()).toBe(1));
  });

  it('sends the page its draft again at a second ready, with no other read', async () => {
    const { h } = await onHomePage();
    await pointed(h, '/a', 2);
    arrive(h, '/a');
    h.shell.frameLoaded();
    h.overlayAnswers[1]?.();
    await settle();
    expect(sentTitle(h)).toBe('first');
    h.frame.postMessage.mockClear();
    clock.mockReturnValue(REPEAT_READY_MS - 1);
    arrive(h, '/a');
    await vi.waitFor(() => expect(sentTitle(h)).toBe('first'));
    expect(overlayCalls(h)).toHaveLength(2);
  });

  it('asks for the page without waiting for the overlay, and reads it once', async () => {
    const { h, state } = await onHomePage();
    state.overlay = overlayWith('second');
    h.shell.openPage('/a');
    await vi.waitFor(() => expect(h.shell.view.value.frameLoads).toBe(2));
    expect(h.overlayAnswers).toHaveLength(2);
    // The page arrives before the read answers: it asks for no other one.
    arrive(h, '/a');
    await settle();
    expect(overlayCalls(h)).toHaveLength(2);
    expect(sentTitle(h)).toBe('first');
    h.overlayAnswers[1]?.();
    await settle();
    await vi.waitFor(() => expect(sentTitle(h)).toBe('second'));
  });

  it.each([
    ['before the frame has loaded', 'never', 0, 2],
    ['right after its load', 'between', REPEAT_READY_MS - 1, 2],
    [
      'long after its load, as a page that loads itself again',
      'between',
      REPEAT_READY_MS,
      3,
    ],
    [
      'long after a load that came before the first',
      'before',
      REPEAT_READY_MS,
      3,
    ],
  ])(
    'takes a second ready of the page %s',
    async (_when, load, later, reads) => {
      const { h } = await onHomePage();
      h.shell.openPage('/a');
      await vi.waitFor(() => expect(h.shell.view.value.frameLoads).toBe(2));
      if (load === 'before') h.shell.frameLoaded();
      arrive(h, '/a');
      if (load === 'between') h.shell.frameLoaded();
      clock.mockReturnValue(later);
      arrive(h, '/a');
      expect(overlayCalls(h)).toHaveLength(reads);
    },
  );

  it('reads again for a second ready when the first read failed', async () => {
    const { h, state } = await onHomePage();
    h.shell.openPage('/a');
    await vi.waitFor(() => expect(h.shell.view.value.frameLoads).toBe(2));
    arrive(h, '/a');
    state.overlay = { status: 500, body: { message: 'bad' } };
    void h.shell.refreshOverlay();
    h.overlayAnswers[2]?.();
    await settle();
    arrive(h, '/a');
    expect(overlayCalls(h)).toHaveLength(4);
  });

  it('keeps the newest read when pages are asked for one after another', async () => {
    const { h, state } = await onHomePage();
    state.overlay = overlayWith('for a');
    h.shell.openPage('/a');
    state.overlay = overlayWith('for b');
    h.shell.openPage('/b');
    await vi.waitFor(() => expect(h.shell.view.value.frameLoads).toBe(2));
    // The earlier page, loaded on the way, is read for by the newest switch.
    h.overlayAnswers[2]?.();
    await settle();
    h.overlayAnswers[1]?.();
    arrive(h, '/b');
    await settle();
    expect(overlayCalls(h)).toHaveLength(3);
    expect(sentTitle(h)).toBe('for b');
  });

  it('reads again at the page when the read of the switch failed', async () => {
    const { h, state } = await onHomePage();
    state.overlay = { status: 500, body: { message: 'bad' } };
    h.shell.openPage('/a');
    await vi.waitFor(() => expect(h.shell.view.value.frameLoads).toBe(2));
    h.overlayAnswers[1]?.();
    await settle();
    arrive(h, '/a');
    expect(overlayCalls(h)).toHaveLength(3);
  });

  it('reads again at a page other than the one asked for', async () => {
    const { h } = await onHomePage();
    h.shell.openPage('/a');
    await vi.waitFor(() => expect(h.shell.view.value.frameLoads).toBe(2));
    arrive(h, '/elsewhere');
    h.shell.frameLoaded();
    expect(overlayCalls(h)).toHaveLength(3);
  });

  it('is opening from the request until the page is on screen', async () => {
    const { h } = await onHomePage();
    h.shell.openPage('/a');
    expect(h.shell.view.value.opening).toBe(true);
    await vi.waitFor(() => expect(h.shell.view.value.frameLoads).toBe(2));
    expect(h.shell.view.value.opening).toBe(true);
    arrive(h, '/a');
    expect(h.shell.view.value.opening).toBe(false);
  });

  it('stays opening at an earlier page while a newer one is asked for', async () => {
    const { h } = await onHomePage();
    h.shell.openPage('/a');
    await vi.waitFor(() => expect(h.shell.view.value.frameLoads).toBe(2));
    h.shell.openPage('/b');
    arrive(h, '/a');
    expect(h.shell.view.value.opening).toBe(true);
  });

  it.each([
    ['Reload', (shell: Shell) => shell.reload()],
    ['the page it is on', (shell: Shell) => shell.openPage('/')],
  ])('is not opening for %s', async (_name, run) => {
    const { h } = await onHomePage();
    run(h.shell);
    expect(h.shell.view.value.opening).toBe(false);
  });

  it('reads at the click, and not again for the page the lookup finds', async () => {
    const { h } = await onHomePage();
    const move = h.shell.expectPage();
    expect(h.shell.view.value.opening).toBe(true);
    expect(overlayCalls(h)).toHaveLength(2);
    move.show('/a');
    move.stay();
    expect(h.shell.view.value.opening).toBe(true);
    await vi.waitFor(() => expect(h.shell.view.value.frameLoads).toBe(2));
    arrive(h, '/a');
    await settle();
    expect(overlayCalls(h)).toHaveLength(2);
    expect(h.shell.view.value.opening).toBe(false);
  });

  it('ends the opening of a click whose page stays, and of that click only', async () => {
    const { h } = await onHomePage();
    const first = h.shell.expectPage();
    const second = h.shell.expectPage();
    first.stay();
    expect(h.shell.view.value.opening).toBe(true);
    second.stay();
    expect(h.shell.view.value.opening).toBe(false);
  });

  it('keeps the wait of a page on its way when a click asks where another document is', async () => {
    const { h } = await onHomePage();
    h.shell.openPage('/a');
    const move = h.shell.expectPage();
    move.stay();
    expect(h.shell.view.value.opening).toBe(true);
    expect(overlayCalls(h)).toHaveLength(2);
  });

  const REFUSED: Reply = {
    status: 401,
    body: { error: 'signed-out', message: 'You are signed out.' },
  };

  it('ends the opening, with no message, when the switch is refused as signed out', async () => {
    const { h, state } = await onHomePage();
    state.url = () => REFUSED;
    state.overlay = REFUSED;
    h.shell.openPage('/a');
    expect(h.shell.view.value.opening).toBe(true);
    await vi.waitFor(() => expect(h.shell.view.value.loading).toBe(false));
    h.overlayAnswers[1]?.();
    await settle();
    expect(h.shell.view.value.opening).toBe(false);
    expect(h.shell.view.value.message).toBeUndefined();
  });

  it('reads again at the page when the read of the switch was refused as signed out', async () => {
    const { h, state } = await onHomePage();
    state.overlay = REFUSED;
    h.shell.openPage('/a');
    await vi.waitFor(() => expect(h.shell.view.value.frameLoads).toBe(2));
    h.overlayAnswers[1]?.();
    await settle();
    arrive(h, '/a');
    expect(overlayCalls(h)).toHaveLength(3);
    expect(h.shell.view.value.message).toBeUndefined();
  });

  it('ends the opening when no URL can be had', async () => {
    const { h, state } = await onHomePage();
    state.url = () => ({ status: 500, body: { message: 'no' } });
    h.shell.openPage('/a');
    await vi.waitFor(() => expect(h.shell.view.value.message).toBeDefined());
    expect(h.shell.view.value.opening).toBe(false);
  });

  it.each([
    ['there is no page', { type: 'preview:missing', path: '/a' }],
    ['the page threw', { type: 'preview:failed', path: '/a', message: 'x' }],
  ])('ends the opening when %s', async (_name, data) => {
    const { h } = await onHomePage();
    h.shell.openPage('/a');
    await vi.waitFor(() => expect(h.shell.view.value.frameLoads).toBe(2));
    h.deliver({ source: h.frame, origin: ORIGIN, data });
    expect(h.shell.view.value.opening).toBe(false);
  });

  it('ends the opening when the page does not answer after its load', async () => {
    const { h } = await onHomePage();
    h.shell.openPage('/a');
    await vi.waitFor(() => expect(h.shell.view.value.frameLoads).toBe(2));
    h.shell.frameLoaded();
    [...h.timers]
      .reverse()
      .find((timer) => timer.ms === 5000)
      ?.run();
    expect(h.shell.view.value.opening).toBe(false);
  });

  it('ends the opening when the node stops being ready', async () => {
    const { h, state } = await onHomePage();
    h.shell.openPage('/a');
    state.status = statusBody('restarting');
    h.fireTimers();
    await vi.waitFor(() => expect(h.shell.view.value.frameText).toBeDefined());
    expect(h.shell.view.value.opening).toBe(false);
  });

  it('ends an opening that nothing else ends', async () => {
    const { h } = await onHomePage();
    h.shell.expectPage();
    h.timers
      .find((timer) => timer.ms === OPENING_LIMIT_MS && !timer.cancelled)
      ?.run();
    expect(h.shell.view.value.opening).toBe(false);
  });
});
