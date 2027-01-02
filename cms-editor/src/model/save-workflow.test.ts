import { type Signal, signal } from '@preact/signals';

import { documentName, fieldTree, type StatusAnswerBody } from 'cms-contract';
import { describe, expect, it, vi } from 'vitest';
import type { FetchLike } from '../api/api.ts';
import {
  existsText,
  renderFailedMessage,
  requiredEmptyMessage,
  requiredUncheckedMessage,
} from '../api/messages.ts';
import { en } from '../strings/en.ts';
import { es } from '../strings/es.ts';
import type { Strings } from '../strings/strings.ts';
import type { ActionPhase } from './action-states.ts';
import { createDraftStore, type DraftStore } from './draft-store.ts';
import {
  PREVIEW_LOOK_MS,
  PREVIEW_WAIT_MS,
  READY_RESENDS,
} from './preview-wait.ts';
import {
  CONFIRM_MS,
  createSaveWorkflow,
  type SaveWorkflow,
  WAIT_NOTICE_MS,
} from './save-workflow.ts';

/** Lets a conflict's two changes be compared. */
const compared = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** A saved change that waits for a publish, so a publish is not refused for having nothing to send. */
function listedChanges(): Response {
  return Response.json({
    documents: [
      { key: 'blog/a', status: 'modified', baseRevision: 'r1', revision: 'r2' },
    ],
    createdRecords: [],
    fileErrors: [],
  });
}

describe('save workflow', () => {
  it('keeps Save disabled for a clean store even when the preview is ready', () => {
    const workflow = createSaveWorkflow({
      store: createDraftStore(),
      ready: signal(true),
      fetchImpl: vi.fn(),
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    expect(workflow.canSave.value).toBe(false);
    workflow.addConflict({ key: 'a', revision: 'r', value: 1 });
    expect(workflow.canPublish.value).toBe(false);
  });
  it('does not fetch a deleted conflicting document when keeping the draft', async () => {
    const store = createDraftStore();
    store.open('a', { revision: 'r', value: 1 });
    store.set('a', [], 2);
    const fetchImpl = vi.fn<FetchLike>();
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    workflow.addConflict({ key: 'a', revision: null });
    await workflow.resolve('a', 'keep');
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(store.entry('a')?.value).toEqual({
      baseRevision: null,
      value: 2,
      dirty: true,
    });
  });
  it('refreshes overlay and changes after a successful publish', async () => {
    const fetchImpl = vi.fn<FetchLike>(async (_url, init) =>
      init === undefined
        ? Response.json({ documents: [], createdRecords: [], fileErrors: [] })
        : Response.json({ commit: null, overwritten: [], renamed: [] }),
    );
    const refresh = vi.fn(async () => undefined);
    const workflow = createSaveWorkflow({
      store: createDraftStore(),
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh,
    });
    await workflow.publish();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(refresh).toHaveBeenCalledOnce();
    expect(workflow.busy.value).toBe(false);
  });
  it('takes the last refusal off while the next publish runs', async () => {
    let fail = true;
    let release: () => void = () => undefined;
    const fetchImpl = vi.fn<FetchLike>(async (_url, init) => {
      if (init === undefined) return listedChanges();
      if (fail) return Response.json({}, { status: 500 });
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return Response.json({ commit: null, overwritten: [], renamed: [] });
    });
    const workflow = createSaveWorkflow({
      store: createDraftStore(),
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    await workflow.publish();
    expect(workflow.messages.value).not.toStrictEqual([]);
    fail = false;
    const again = workflow.publish();
    await vi.waitFor(() =>
      expect(fetchImpl.mock.calls.length).toBeGreaterThan(1),
    );
    expect(workflow.busy.value).toBe(true);
    expect(workflow.messages.value).toStrictEqual([]);
    release();
    await again;
  });
  it('writes its warnings in the language shown when they are made, and keeps them in it until the next action', async () => {
    // A publish's warnings are not written again when the language changes: they stay in the language they were made in
    // until the next publish replaces them.
    let texts: Strings = en;
    const fetchImpl = vi.fn<FetchLike>(async (_url, init) =>
      init === undefined
        ? listedChanges()
        : Response.json({
            commit: 'abcdef012345',
            overwritten: [{ key: 'blog/a', commit: 'abcdef012345' }],
            renamed: [],
          }),
    );
    const workflow = createSaveWorkflow({
      store: createDraftStore(),
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
      strings: () => texts,
    });
    await workflow.publish();
    const english = workflow.messages.value.map((message) => message.text);
    expect(english).toStrictEqual([en.publishOverwrote('A', 'abcdef0')]);
    texts = es;
    expect(
      workflow.messages.value.map((message) => message.text),
    ).toStrictEqual(english);
    await workflow.publish();
    expect(
      workflow.messages.value.map((message) => message.text),
    ).toStrictEqual([es.publishOverwrote('A', 'abcdef0')]);
  });
  it('reads the list of a document a publish warning names, so the warning names it as its title', async () => {
    const listed = new Map<string, string>();
    const fetchImpl = vi.fn<FetchLike>(async (_url, init) =>
      init === undefined
        ? listedChanges()
        : Response.json({
            commit: 'abcdef012345',
            overwritten: [{ key: 'authors/ana', commit: 'abcdef012345' }],
            renamed: [],
          }),
    );
    const readNames = vi.fn(async (keys: readonly string[]) => {
      for (const key of keys) listed.set(key, 'Ana Torres');
    });
    const workflow = createSaveWorkflow({
      store: createDraftStore(),
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
      nameOf: (key) => listed.get(key),
      readNames,
    });
    await workflow.publish();
    expect(readNames.mock.calls).toStrictEqual([[['authors/ana']]]);
    expect(workflow.messages.value).toStrictEqual([
      {
        level: 'warning',
        text: en.publishOverwrote('Ana Torres', 'abcdef0'),
      },
    ]);
  });
  it('names each document of an invalid publish once, by its title, after the list is read', async () => {
    const listed = new Map<string, string>();
    const fetchImpl = vi.fn<FetchLike>(async (_url, init) =>
      init === undefined
        ? listedChanges()
        : Response.json(
            {
              error: 'invalid',
              errors: [
                {
                  key: 'authors/ana',
                  path: ['links', 0, 'url'],
                  message: 'Invalid url',
                },
              ],
            },
            { status: 422 },
          ),
    );
    const readNames = vi.fn(async (keys: readonly string[]) => {
      for (const key of keys) listed.set(key, 'Ana Torres');
    });
    const workflow = createSaveWorkflow({
      store: createDraftStore(),
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
      nameOf: (key) => listed.get(key),
      readNames,
    });
    await workflow.publish();
    expect(readNames.mock.calls).toStrictEqual([[['authors/ana']]]);
    expect(workflow.messages.value).toStrictEqual([
      {
        level: 'error',
        text: 'Ana Torres: links.0.url: Invalid url',
      },
    ]);
  });
  it('shows a publish message with the id-based name when its list cannot be read', async () => {
    const fetchImpl = vi.fn<FetchLike>(async (_url, init) =>
      init === undefined
        ? listedChanges()
        : Response.json({
            commit: 'abcdef012345',
            overwritten: [{ key: 'authors/ana', commit: 'abcdef012345' }],
            renamed: [],
          }),
    );
    const readNames = vi.fn(async () => {
      throw new Error('the list is down');
    });
    const workflow = createSaveWorkflow({
      store: createDraftStore(),
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
      readNames,
    });
    await workflow.publish();
    expect(readNames).toHaveBeenCalledOnce();
    expect(workflow.messages.value).toStrictEqual([
      {
        level: 'warning',
        text: en.publishOverwrote(
          documentName('authors/ana', undefined),
          'abcdef0',
        ),
      },
    ]);
  });
  it('does not read a list for a publish with no warning', async () => {
    const readNames = vi.fn(async () => undefined);
    const workflow = createSaveWorkflow({
      store: createDraftStore(),
      ready: signal(true),
      fetchImpl: vi.fn<FetchLike>(async (_url, init) =>
        init === undefined
          ? listedChanges()
          : Response.json({ commit: null, overwritten: [], renamed: [] }),
      ),
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
      readNames,
    });
    await workflow.publish();
    expect(readNames).not.toHaveBeenCalled();
  });
  it('refuses a document of a page whose newest render failed, and saves the other dirty documents', async () => {
    const store = createDraftStore();
    store.open('landing/product', { revision: 'r1', value: 1 });
    store.set('landing/product', [], 2);
    store.open('blog/a', { revision: 'r2', value: 1 });
    store.set('blog/a', [], 2);
    const fetchImpl = vi.fn<FetchLike>(async (_url, init) =>
      init === undefined
        ? Response.json({ documents: [], createdRecords: [], fileErrors: [] })
        : Response.json({
            revisions: { 'blog/a': 'r3' },
            warnings: [],
            rebuild: false,
          }),
    );
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl,
      renderFailed: signal(['landing/product']),
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    await workflow.save();
    expect(fetchImpl.mock.calls[0]?.[1]?.body).toBe(
      JSON.stringify({
        changes: [{ document: 'blog/a', baseRevision: 'r2', data: 2 }],
      }),
    );
    expect(workflow.messages.value).toEqual([
      { level: 'ok', text: en.savedToo(['A']) },
      renderFailedMessage('landing/product'),
    ]);
    expect(store.dirtyKeys()).toEqual(['landing/product']);
  });
  it('does not refuse a document because its page shows a placeholder: the preview notice is not a save rule', async () => {
    const store = createDraftStore();
    store.open('landing/product', { revision: 'r1', value: 1 });
    store.set('landing/product', [], 2);
    const fetchImpl = vi.fn<FetchLike>(async (_url, init) =>
      init === undefined
        ? Response.json({ documents: [], createdRecords: [], fileErrors: [] })
        : Response.json({
            revisions: { 'landing/product': 'r2' },
            warnings: [],
            rebuild: false,
          }),
    );
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    await workflow.save();
    expect(workflow.messages.value).toEqual([]);
    expect(store.dirtyKeys()).toEqual([]);
  });
  it('tells the form which documents a save was accepted for, and not a refused one', async () => {
    const store = createDraftStore();
    store.open('landing/product', { revision: 'r1', value: 1 });
    store.set('landing/product', [], 2);
    const onAccepted = vi.fn();
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl: vi.fn<FetchLike>(async (_url, init) =>
        init === undefined
          ? Response.json({ documents: [], createdRecords: [], fileErrors: [] })
          : Response.json({
              revisions: { 'landing/product': 'r2' },
              warnings: [],
              rebuild: false,
            }),
      ),
      onAccepted,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    await workflow.save();
    expect(onAccepted).toHaveBeenCalledWith(['landing/product']);
  });
  it('does not say "saved" on the button when a document was refused beside the saved one', async () => {
    const store = createDraftStore();
    for (const key of ['landing/product', 'landing/other']) {
      store.open(key, { revision: 'r1', value: 1 });
      store.set(key, [], 2);
    }
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl: vi.fn<FetchLike>(async (_url, init) =>
        init === undefined
          ? Response.json({ documents: [], createdRecords: [], fileErrors: [] })
          : Response.json({
              revisions: { 'landing/product': 'r2' },
              warnings: [],
              rebuild: false,
            }),
      ),
      requiredEmpty: async (document) =>
        document === 'landing/other' ? [['title']] : [],
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    await workflow.save();
    expect(store.dirtyKeys()).toEqual(['landing/other']);
    expect(workflow.saveState.value).toBe('error');
  });
  it('a 422 that arrives after its document was edited marks nothing on the corrected document', async () => {
    const store = createDraftStore();
    store.open('landing/product', { revision: 'r1', value: 1 });
    store.set('landing/product', [], 2);
    let answer: ((response: Response) => void) | undefined;
    const fetchImpl = vi.fn<FetchLike>(async (_url, init) =>
      init === undefined
        ? Response.json({ documents: [], createdRecords: [], fileErrors: [] })
        : new Promise<Response>((resolve) => {
            answer = resolve;
          }),
    );
    const onInvalid = vi.fn();
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl,
      onInvalid,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    const saving = workflow.save();
    await vi.waitFor(() => expect(answer).toBeDefined());
    store.set('landing/product', [], 3);
    answer?.(
      Response.json(
        {
          error: 'invalid',
          errors: [
            {
              key: 'landing/product',
              path: ['blocks', 2, 'image'],
              message: 'Block 3 (cta): image is missing',
            },
          ],
        },
        { status: 422 },
      ),
    );
    await saving;
    expect(onInvalid.mock.calls.flatMap(([errors]) => errors)).toStrictEqual(
      [],
    );
    expect(store.entry('landing/product')?.peek()).toMatchObject({
      dirty: true,
      value: 3,
    });
    // Nor is it said: the value refused is not the value there is now.
    expect(workflow.messages.value).toStrictEqual([]);
  });

  it('clears the errors of the one document given, and keeps the errors of the others', async () => {
    const store = createDraftStore();
    store.open('a', { revision: 'r1', value: 1 });
    store.open('b', { revision: 'r1', value: 1 });
    store.set('a', [], 2);
    store.set('b', [], 2);
    const fetchImpl = vi.fn<FetchLike>(async () =>
      Response.json(
        {
          error: 'invalid',
          errors: [
            { key: 'a', path: ['title'], message: 'Too long' },
            { key: 'b', path: [], message: 'Missing' },
          ],
        },
        { status: 422 },
      ),
    );
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    await workflow.save();
    expect(workflow.messages.value).toStrictEqual([
      { level: 'error', text: 'Too long', field: 'a' },
      { level: 'error', text: 'Missing', field: 'b' },
    ]);
    workflow.clearErrors('a');
    expect(workflow.messages.value).toStrictEqual([
      { level: 'error', text: 'Missing', field: 'b' },
    ]);
    workflow.clearErrors('c');
    expect(workflow.messages.value).toStrictEqual([
      { level: 'error', text: 'Missing', field: 'b' },
    ]);
  });

  it('keeps the warnings of a document when its errors are cleared', async () => {
    const store = createDraftStore();
    store.open('a', { revision: 'r1', value: 1 });
    store.set('a', [], 2);
    const fetchImpl = vi.fn<FetchLike>(async (_url, init) =>
      init === undefined
        ? Response.json({ documents: [], createdRecords: [], fileErrors: [] })
        : Response.json({
            revisions: { a: 'r2' },
            warnings: [{ key: 'a', code: 'unknown-code', path: [] }],
            rebuild: false,
          }),
    );
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    await workflow.save();
    const warning = {
      level: 'warning',
      text: en.warningFallback('unknown-code'),
      field: 'a',
    };
    expect(workflow.messages.value).toStrictEqual([warning]);
    workflow.clearErrors('a');
    expect(workflow.messages.value).toStrictEqual([warning]);
  });

  it('a save accepted after an edit keeps the edit dirty, on the revision the save made', async () => {
    const store = createDraftStore();
    store.open('landing/product', { revision: 'r1', value: 1 });
    store.set('landing/product', [], 2);
    let answer: ((response: Response) => void) | undefined;
    const fetchImpl = vi.fn<FetchLike>(async (_url, init) =>
      init === undefined
        ? Response.json({ documents: [], createdRecords: [], fileErrors: [] })
        : new Promise<Response>((resolve) => {
            answer = resolve;
          }),
    );
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    const saving = workflow.save();
    await vi.waitFor(() => expect(answer).toBeDefined());
    store.set('landing/product', [], 3);
    answer?.(
      Response.json({
        revisions: { 'landing/product': 'r2' },
        warnings: [],
        rebuild: false,
      }),
    );
    await saving;
    expect(store.entry('landing/product')?.peek()).toMatchObject({
      baseRevision: 'r2',
      dirty: true,
      value: 3,
    });
  });
  it('a late 422 does not apply after an edit that brings back the submitted value', async () => {
    const store = createDraftStore();
    store.open('landing/product', { revision: 'r1', value: 1 });
    store.set('landing/product', [], 2);
    let answer: ((response: Response) => void) | undefined;
    const fetchImpl = vi.fn<FetchLike>(async (_url, init) =>
      init === undefined
        ? Response.json({ documents: [], createdRecords: [], fileErrors: [] })
        : new Promise<Response>((resolve) => {
            answer = resolve;
          }),
    );
    const onInvalid = vi.fn();
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl,
      onInvalid,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    const saving = workflow.save();
    await vi.waitFor(() => expect(answer).toBeDefined());
    store.set('landing/product', [], 3);
    store.set('landing/product', [], 2);
    answer?.(
      Response.json(
        {
          error: 'invalid',
          errors: [
            {
              key: 'landing/product',
              path: ['blocks', 2, 'image'],
              message: 'Block 3 (cta): image is missing',
            },
          ],
        },
        { status: 422 },
      ),
    );
    await saving;
    expect(onInvalid.mock.calls.flatMap(([errors]) => errors)).toStrictEqual(
      [],
    );
    expect(store.entry('landing/product')?.peek()).toMatchObject({
      dirty: true,
      value: 2,
    });
  });

  it('a document that was not edited during the request keeps its marks, and an edited one does not', async () => {
    const store = createDraftStore();
    store.open('landing/product', { revision: 'r1', value: 1 });
    store.set('landing/product', [], 2);
    store.open('blog/a', { revision: 'r2', value: { title: 'A' } });
    store.set('blog/a', ['title'], 'B');
    let answer: ((response: Response) => void) | undefined;
    const fetchImpl = vi.fn<FetchLike>(async (_url, init) =>
      init === undefined
        ? Response.json({ documents: [], createdRecords: [], fileErrors: [] })
        : new Promise<Response>((resolve) => {
            answer = resolve;
          }),
    );
    const onInvalid = vi.fn();
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl,
      onInvalid,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    const saving = workflow.save();
    await vi.waitFor(() => expect(answer).toBeDefined());
    store.set('blog/a', ['title'], 'C');
    answer?.(
      Response.json(
        {
          error: 'invalid',
          errors: [
            { key: 'landing/product', path: ['title'], message: 'Too short' },
            { key: 'blog/a', path: ['title'], message: 'Too short' },
          ],
        },
        { status: 422 },
      ),
    );
    await saving;
    expect(
      onInvalid.mock.calls.flatMap(([errors]) =>
        errors.map((e: { key: string }) => e.key),
      ),
    ).toStrictEqual(['landing/product']);
  });

  it('hands the fields a 422 names to the form, and keeps the save message', async () => {
    const store = createDraftStore();
    store.open('landing/product', { revision: 'r1', value: 1 });
    store.set('landing/product', [], 2);
    const onInvalid = vi.fn();
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl: vi.fn<FetchLike>(async () =>
        Response.json(
          {
            error: 'invalid',
            errors: [
              {
                key: 'landing/product',
                path: ['blocks', 2, 'image'],
                message: 'choose an image',
              },
            ],
          },
          { status: 422 },
        ),
      ),
      onInvalid,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    await workflow.save();
    expect(onInvalid).toHaveBeenCalledWith([
      {
        key: 'landing/product',
        path: ['blocks', 2, 'image'],
        message: 'choose an image',
      },
    ]);
    expect(workflow.messages.value).toHaveLength(1);
    expect(workflow.messages.value[0]?.level).toBe('error');
    expect(store.dirtyKeys()).toEqual(['landing/product']);
  });
  it('shows a failed changeset read', async () => {
    const workflow = createSaveWorkflow({
      store: createDraftStore(),
      ready: signal(true),
      fetchImpl: async () => new Response('offline', { status: 503 }),
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    await workflow.refreshChanges();
    expect(workflow.messages.value[0]?.level).toBe('error');
    expect(workflow.changes.value).toEqual([]);
  });
  it('does not overlap save, publish or conflict resolution while a save is in flight', async () => {
    const store = createDraftStore();
    store.open('a', { revision: 'r', value: 1 });
    store.set('a', [], 2);
    let respond: (response: Response) => void = () => undefined;
    const fetchImpl = vi.fn<FetchLike>((_url, init) =>
      init === undefined
        ? Promise.resolve(
            Response.json({
              documents: [],
              createdRecords: [],
              fileErrors: [],
            }),
          )
        : new Promise((resolve) => {
            respond = resolve;
          }),
    );
    const workflow = createSaveWorkflow({
      store,
      fetchImpl,
      ready: signal(true),
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    const saving = workflow.save();
    expect(workflow.busy.value).toBe(true);
    await workflow.save();
    await workflow.publish();
    workflow.addConflict({ key: 'a', revision: 'r2', value: 3 });
    await compared();
    await workflow.resolve('a', 'discard');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(workflow.conflicts.value).toEqual([
      { key: 'a', revision: 'r2', value: 3 },
    ]);
    respond(
      Response.json({ revisions: { a: 'new' }, warnings: [], rebuild: false }),
    );
    await saving;
    expect(workflow.busy.value).toBe(false);
  });

  it('keeps the workflow busy while a resolve waits for the refresh', async () => {
    const store = createDraftStore();
    store.open('a', { revision: 'r', value: 1 });
    store.set('a', [], 2);
    let finish: () => void = () => undefined;
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl: vi.fn(),
      persist: vi.fn(),
      refresh: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            finish = resolve;
          }),
      ),
    });
    workflow.addConflict({ key: 'a', revision: null });
    const resolving = workflow.resolve('a', 'keep');
    expect(workflow.busy.value).toBe(true);
    await compared();
    finish();
    await resolving;
    expect(workflow.busy.value).toBe(false);
  });

  it('tells the session which conflict was resolved', async () => {
    const store = createDraftStore();
    store.open('a', { revision: 'r', value: 1 });
    store.set('a', [], 2);
    const resolved = vi.fn();
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl: vi.fn(),
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
      resolved,
    });
    workflow.addConflict({ key: 'a', revision: null });
    await workflow.resolve('a', 'keep');
    expect(resolved).toHaveBeenCalledOnce();
    expect(resolved).toHaveBeenCalledWith('a');
  });

  it.each(['constructor', 'toString', '__proto__'])(
    'keeps the draft of "%s" dirty when the save answer does not name it',
    async (documentKey) => {
      const store = createDraftStore();
      store.open(documentKey, { revision: 'r', value: 1 });
      store.set(documentKey, [], 2);
      const persist = vi.fn();
      const workflow = createSaveWorkflow({
        store,
        ready: signal(true),
        persist,
        refresh: vi.fn(async () => undefined),
        fetchImpl: async (_url, init) =>
          init === undefined
            ? Response.json({
                documents: [],
                createdRecords: [],
                fileErrors: [],
              })
            : Response.json({ revisions: {}, warnings: [], rebuild: false }),
      });
      await workflow.save();
      expect(store.entry(documentKey)?.value).toEqual({
        baseRevision: 'r',
        value: 2,
        dirty: true,
      });
      expect(persist).not.toHaveBeenCalled();
    },
  );

  it('marks the workflow busy while a publish is in flight', async () => {
    let respond: (response: Response) => void = () => undefined;
    const fetchImpl = vi.fn<FetchLike>(
      () =>
        new Promise<Response>((resolve) => {
          respond = resolve;
        }),
    );
    const workflow = createSaveWorkflow({
      store: createDraftStore(),
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    const publishing = workflow.publish();
    expect(workflow.busy.value).toBe(true);
    respond(new Response('offline', { status: 503 }));
    await publishing;
    expect(workflow.busy.value).toBe(false);
    expect(workflow.messages.value[0]?.level).toBe('error');
  });

  it('reports a publish failure without refreshing saved changes', async () => {
    const refresh = vi.fn(async () => undefined);
    const fetchImpl = vi.fn<FetchLike>(
      async () => new Response('offline', { status: 503 }),
    );
    const workflow = createSaveWorkflow({
      store: createDraftStore(),
      ready: signal(true),
      persist: vi.fn(),
      refresh,
      fetchImpl,
    });
    await workflow.publish();
    expect(workflow.messages.value[0]?.level).toBe('error');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();
    expect(workflow.busy.value).toBe(false);
  });

  it('keeps a sent draft dirty if the save answer has no revision for it', async () => {
    const store = createDraftStore();
    store.open('a', { revision: 'r', value: 1 });
    store.set('a', [], 2);
    const persist = vi.fn();
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      persist,
      refresh: vi.fn(async () => undefined),
      fetchImpl: async (_url, init) =>
        init === undefined
          ? Response.json({ documents: [], createdRecords: [], fileErrors: [] })
          : Response.json({ revisions: {}, warnings: [], rebuild: false }),
    });
    await workflow.save();
    expect(store.entry('a')?.value).toEqual({
      baseRevision: 'r',
      value: 2,
      dirty: true,
    });
    expect(persist).not.toHaveBeenCalled();
    expect(workflow.canSave.value).toBe(true);
  });
  it('replaces only the named conflict, reads a missing value, and keeps other conflicts', async () => {
    const store = createDraftStore();
    store.open('a', { revision: 'r1', value: 1 });
    store.open('b', { revision: 'r1', value: 1 });
    store.set('a', [], 2);
    store.set('b', [], 2);
    const fetchImpl = vi.fn<FetchLike>(async () =>
      Response.json({
        key: 'a',
        revision: 'r3',
        format: 'json',
        editable: true,
        buildTime: false,
        value: 3,
      }),
    );
    const resolved = vi.fn();
    const workflow = createSaveWorkflow({
      store,
      fetchImpl,
      ready: signal(true),
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
      resolved,
    });
    expect(workflow.messages.value).toEqual([]);
    expect(workflow.changes.value).toEqual([]);
    workflow.addConflict({ key: 'a', revision: 'r2', value: 4 });
    workflow.addConflict({ key: 'b', revision: 'r2', value: 5 });
    await compared();
    workflow.addConflict({ key: 'a', revision: 'r3' });
    await compared();
    expect(workflow.conflicts.value).toEqual([
      { key: 'b', revision: 'r2', value: 5 },
      { key: 'a', revision: 'r3', value: 3 },
    ]);
    await workflow.resolve('absent', 'keep');
    expect(fetchImpl).toHaveBeenCalledOnce();
    await workflow.resolve('a', 'keep');
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(store.entry('a')?.value).toEqual({
      baseRevision: 'r3',
      value: 2,
      dirty: true,
    });
    expect(workflow.conflicts.value).toEqual([
      { key: 'b', revision: 'r2', value: 5 },
    ]);
    expect(resolved).toHaveBeenCalledExactlyOnceWith('a');
    expect(workflow.busy.value).toBe(false);
  });

  it('keeps a conflict when its latest value cannot be read', async () => {
    const store = createDraftStore();
    store.open('a', { revision: 'r', value: 1 });
    store.set('a', [], 2);
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
      fetchImpl: async () => new Response('offline', { status: 503 }),
    });
    workflow.addConflict({ key: 'a', revision: 'new' });
    await compared();
    await workflow.resolve('a', 'discard');
    expect(workflow.conflicts.value).toEqual([{ key: 'a', revision: 'new' }]);
    expect(workflow.messages.value[0]?.level).toBe('error');
    expect(store.entry('a')?.value.value).toBe(2);
    expect(workflow.busy.value).toBe(false);
  });

  it('blocks save and publish until restoration ends and the drafts are saved', async () => {
    const store = createDraftStore();
    store.open('a', { revision: 'r', value: 1 });
    const restored = signal(false);
    const fetchImpl = vi.fn<FetchLike>(async () =>
      Response.json({ commit: null, overwritten: [], renamed: [] }),
    );
    const workflow = createSaveWorkflow({
      store,
      fetchImpl,
      restored,
      ready: signal(true),
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    expect(workflow.canSave.value).toBe(false);
    expect(workflow.canPublish.value).toBe(false);
    await workflow.publish();
    expect(fetchImpl).not.toHaveBeenCalled();
    restored.value = true;
    expect(workflow.canPublish.value).toBe(true);
    store.set('a', [], 2);
    workflow.changed();
    expect(workflow.canSave.value).toBe(true);
    expect(workflow.canPublish.value).toBe(false);
    await workflow.publish();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('names the one cause that disables Publish, in the order restoring, busy, conflict, unsaved', async () => {
    const store = createDraftStore();
    store.open('a', { revision: 'r', value: 1 });
    const restored = signal(false);
    let answer: (response: Response) => void = () => undefined;
    const workflow = createSaveWorkflow({
      store,
      restored,
      ready: signal(true),
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
      fetchImpl: () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
    });
    store.set('a', [], 2);
    workflow.changed();
    expect(workflow.publishBlock.value).toBe('restoring');
    restored.value = true;
    expect(workflow.publishBlock.value).toBe('unsaved');
    workflow.addConflict({ key: 'a', revision: 'r', value: 3 });
    await compared();
    expect(workflow.publishBlock.value).toBe('conflict');
    const pending = workflow.resolve('a', 'keep');
    expect(workflow.busy.value).toBe(true);
    expect(workflow.publishBlock.value).toBe('busy');
    answer(Response.json({}));
    await pending.catch(() => undefined);
  });
  it('names no cause while Publish is enabled', () => {
    const workflow = createSaveWorkflow({
      store: createDraftStore(),
      ready: signal(true),
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
      fetchImpl: async () => Response.json({}),
    });
    expect(workflow.publishBlock.value).toBeUndefined();
    expect(workflow.canPublish.value).toBe(true);
  });
  it('turns a save conflict into a choice without losing the draft', async () => {
    const store = createDraftStore();
    store.open('a', { revision: 'r1', value: 'old' });
    store.set('a', [], 'mine');
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
      fetchImpl: async () =>
        Response.json(
          {
            error: 'conflict',
            documents: [{ key: 'a', revision: 'r2', value: 'theirs' }],
          },
          { status: 409 },
        ),
    });
    await workflow.save();
    expect(workflow.conflicts.value).toEqual([
      { key: 'a', revision: 'r2', value: 'theirs' },
    ]);
    expect(store.entry('a')?.value).toEqual({
      baseRevision: 'r1',
      value: 'mine',
      dirty: true,
    });
    expect(workflow.canSave.value).toBe(false);
  });
  it('saves dirty documents only and keeps edits made during the request', async () => {
    const store = createDraftStore();
    store.open('blog/a', { revision: 'r1', value: { title: 'old' } });
    store.open('blog/b', { revision: 'r2', value: { title: 'unchanged' } });
    store.set('blog/a', ['title'], 'sent');
    let respond: (response: Response) => void = () => undefined;
    const fetchImpl = vi.fn<FetchLike>((_url, init) =>
      init === undefined
        ? Promise.resolve(
            Response.json({
              documents: [],
              createdRecords: [],
              fileErrors: [],
            }),
          )
        : new Promise((resolve) => {
            respond = resolve;
          }),
    );
    const ready = signal(false);
    const persist = vi.fn();
    const refresh = vi.fn(async () => undefined);
    const workflow = createSaveWorkflow({
      store,
      fetchImpl,
      ready,
      persist,
      refresh,
    });
    await workflow.save();
    expect(fetchImpl).not.toHaveBeenCalled();
    ready.value = true;
    const saving = workflow.save();
    expect(fetchImpl).toHaveBeenCalledExactlyOnceWith('/api/changes', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        changes: [
          { document: 'blog/a', baseRevision: 'r1', data: { title: 'sent' } },
        ],
      }),
    });
    store.set('blog/a', ['title'], 'later');
    respond(
      Response.json({
        revisions: { 'blog/a': 'r3' },
        warnings: [],
        rebuild: false,
      }),
    );
    await saving;
    expect(store.entry('blog/a')?.value).toEqual({
      baseRevision: 'r3',
      value: { title: 'later' },
      dirty: true,
    });
    expect(persist).toHaveBeenCalledExactlyOnceWith('blog/a');
    expect(refresh).toHaveBeenCalledOnce();
    expect(workflow.messages.value).toEqual([]);
  });

  it('keeps drafts on failure and reports a publish answer', async () => {
    const store = createDraftStore();
    store.open('a', { revision: 'r', value: 1 });
    store.set('a', [], 2);
    const fetchImpl = vi
      .fn<FetchLike>()
      .mockResolvedValueOnce(new Response('unavailable', { status: 503 }))
      .mockResolvedValueOnce(
        Response.json({ commit: 'abcdef012345', overwritten: [], renamed: [] }),
      )
      .mockResolvedValueOnce(
        Response.json({ documents: [], createdRecords: [], fileErrors: [] }),
      );
    const workflow = createSaveWorkflow({
      store,
      fetchImpl,
      ready: signal(true),
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    await workflow.save();
    expect(store.dirtyKeys()).toEqual(['a']);
    expect(workflow.messages.value[0]?.level).toBe('error');
    store.discard('a');
    workflow.changed();
    await workflow.publish();
    // The publish starts with an empty strip, so the save's error is gone; its line is the note.
    expect(workflow.messages.value).toStrictEqual([]);
    expect(workflow.published.value).toEqual({
      commit: 'abcdef012345',
      at: expect.any(String),
    });
  });

  it('offers both choices for a conflict and refreshes the changeset', async () => {
    const store = createDraftStore();
    store.open('a', { revision: 'r1', value: 'old' });
    store.set('a', [], 'mine');
    const persist = vi.fn();
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      persist,
      refresh: vi.fn(async () => undefined),
      fetchImpl: async () =>
        Response.json({
          documents: [
            {
              key: 'a',
              status: 'modified',
              baseRevision: 'r1',
              revision: 'r2',
            },
          ],
          createdRecords: [],
          fileErrors: [],
        }),
    });
    workflow.addConflict({ key: 'a', revision: 'r2', value: 'theirs' });
    await compared();
    expect(workflow.canSave.value).toBe(false);
    await workflow.resolve('a', 'keep');
    expect(store.entry('a')?.value).toEqual({
      baseRevision: 'r2',
      value: 'mine',
      dirty: true,
    });
    workflow.addConflict({ key: 'a', revision: 'r3', value: 'new' });
    await compared();
    await workflow.resolve('a', 'discard');
    expect(store.entry('a')?.value).toEqual({
      baseRevision: 'r3',
      value: 'new',
      dirty: false,
    });
    expect(persist).toHaveBeenCalledTimes(2);
    await workflow.refreshChanges();
    expect(workflow.changes.value).toEqual([
      { key: 'a', status: 'modified', baseRevision: 'r1', revision: 'r2' },
    ]);
  });

  it('calls discarded when a conflicted discard commits, and not for keep mine', async () => {
    const store = createDraftStore();
    store.open('a', { revision: 'r1', value: 1 });
    store.set('a', [], 2);
    const discarded = vi.fn();
    const workflow = createSaveWorkflow({
      store,
      fetchImpl: async () => Response.json({}),
      ready: signal(true),
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
      discarded,
    });
    workflow.addConflict({ key: 'a', revision: 'r2', value: 3 });
    await compared();
    await workflow.resolve('a', 'keep');
    expect(discarded).not.toHaveBeenCalled();
    workflow.addConflict({ key: 'a', revision: 'r3', value: 4 });
    await compared();
    await workflow.resolve('a', 'discard');
    expect(discarded).toHaveBeenCalledExactlyOnceWith('a');
  });
});

describe('save workflow: required fields', () => {
  it('refuses a document that leaves a required field empty, and saves the other dirty documents', async () => {
    const store = createDraftStore();
    store.open('blog/a', { revision: 'r1', value: 1 });
    store.set('blog/a', [], 2);
    store.open('blog/b', { revision: 'r2', value: 1 });
    store.set('blog/b', [], 2);
    const fetchImpl = vi.fn<FetchLike>(async (_url, init) =>
      init === undefined
        ? Response.json({ documents: [], createdRecords: [], fileErrors: [] })
        : Response.json({
            revisions: { 'blog/b': 'r3' },
            warnings: [],
            rebuild: false,
          }),
    );
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl,
      requiredEmpty: async (document) =>
        document === 'blog/a' ? [['title']] : [],
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    await workflow.save();
    expect(fetchImpl.mock.calls[0]?.[1]?.body).toBe(
      JSON.stringify({
        changes: [{ document: 'blog/b', baseRevision: 'r2', data: 2 }],
      }),
    );
    // What was saved is said first, so the refusal does not read as if nothing had been.
    expect(workflow.messages.value).toEqual([
      { level: 'ok', text: en.savedToo(['B']) },
      requiredEmptyMessage('blog/a'),
    ]);
    expect(store.dirtyKeys()).toEqual(['blog/a']);
  });
  it('does not save a document with a text that is not written, and says which field and why', async () => {
    const store = createDraftStore();
    store.open('blog/a', { revision: 'r1', value: { ratio: 1 } });
    store.set('blog/a', ['ratio'], 2);
    store.holdText('blog/a', ['ratio'], '1.250');
    const fetchImpl = vi.fn<FetchLike>();
    const requiredEmpty = vi.fn(async () => [['ratio']]);
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl,
      requiredEmpty,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    await workflow.save();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(requiredEmpty).not.toHaveBeenCalled();
    expect(workflow.messages.value).toEqual([
      {
        level: 'error',
        field: 'blog/a',
        text: 'Which one? 1250 · 1.25',
      },
    ]);
    expect(store.dirtyKeys()).toEqual(['blog/a']);
  });
  it('takes a text pasted over a saved value for unsaved work', () => {
    const store = createDraftStore();
    store.open('blog/a', { revision: 'r1', value: { size: 1 } });
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl: vi.fn<FetchLike>(),
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    expect(workflow.canSave.value).toBe(false);
    store.holdText('blog/a', ['size'], '1.250');
    expect(workflow.canSave.value).toBe(true);
    expect(workflow.publishBlock.value).toBe('unsaved');
    store.holdText('blog/a', ['size'], undefined);
    expect(workflow.canSave.value).toBe(false);
  });
  it('refuses a document whose only work is a pasted text, and sends nothing', async () => {
    const store = createDraftStore();
    store.open('blog/a', { revision: 'r1', value: { size: 1 } });
    store.holdText('blog/a', ['size'], 'abc');
    const fetchImpl = vi.fn<FetchLike>();
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    await workflow.save();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(workflow.messages.value).toEqual([
      { level: 'error', field: 'blog/a', text: 'not a number' },
    ]);
  });
  it('saves another dirty document and still says the pasted text was not saved', async () => {
    const store = createDraftStore();
    store.open('blog/a', { revision: 'r1', value: { size: 1 } });
    store.holdText('blog/a', ['size'], '1.250');
    store.open('blog/b', { revision: 'r2', value: 1 });
    store.set('blog/b', [], 2);
    const fetchImpl = vi.fn<FetchLike>(async (_url, init) =>
      init === undefined
        ? Response.json({ documents: [], createdRecords: [], fileErrors: [] })
        : Response.json({
            revisions: { 'blog/b': 'r3' },
            warnings: [],
            rebuild: false,
          }),
    );
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    await workflow.save();
    expect(fetchImpl.mock.calls[0]?.[1]?.body).toBe(
      JSON.stringify({
        changes: [{ document: 'blog/b', baseRevision: 'r2', data: 2 }],
      }),
    );
    expect(workflow.messages.value).toEqual([
      { level: 'ok', text: en.savedToo(['B']) },
      { level: 'error', field: 'blog/a', text: 'Which one? 1250 · 1.25' },
    ]);
    expect(workflow.canSave.value).toBe(true);
  });
  it('names the field of a text that is not written', async () => {
    const store = createDraftStore();
    store.open('blog/a', { revision: 'r1', value: { ratio: 1 } });
    store.set('blog/a', ['ratio'], 2);
    store.holdText('blog/a', ['ratio'], 'abc');
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl: vi.fn<FetchLike>(),
      treeOf: async () => ({
        format: 'json' as const,
        unreadable: false,
        tree: {
          fields: [
            {
              kind: 'number' as const,
              path: 'ratio',
              key: 'ratio',
              label: 'Ratio',
              hidden: false,
              maximum: 0,
            },
          ],
        },
      }),
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    await workflow.save();
    expect(workflow.messages.value).toEqual([
      {
        level: 'error',
        field: 'blog/a',
        path: ['ratio'],
        name: 'Ratio',
        text: 'Ratio: not a number',
      },
    ]);
  });
  it('sends nothing and says why when the only dirty document leaves a required field empty', async () => {
    const store = createDraftStore();
    store.open('blog/a', { revision: 'r1', value: 1 });
    store.set('blog/a', [], 2);
    const fetchImpl = vi.fn<FetchLike>();
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl,
      requiredEmpty: async () => [['title']],
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    await workflow.save();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(workflow.messages.value).toEqual([requiredEmptyMessage('blog/a')]);
    expect(workflow.busy.value).toBe(false);
  });
  it('names a document once when its page also failed to render', async () => {
    const store = createDraftStore();
    store.open('blog/a', { revision: 'r1', value: 1 });
    store.set('blog/a', [], 2);
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl: vi.fn<FetchLike>(),
      renderFailed: signal(['blog/a']),
      requiredEmpty: async () => [['title']],
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    await workflow.save();
    expect(workflow.messages.value).toEqual([renderFailedMessage('blog/a')]);
  });
});

describe('save workflow: empty fields of a document that cannot be described', () => {
  it('says once that fields are empty, however many are', async () => {
    const store = createDraftStore();
    store.open('blog/a', { revision: 'r1', value: 1 });
    store.set('blog/a', [], 2);
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl: vi.fn<FetchLike>(),
      requiredEmpty: async () => [['title'], ['price'], ['date']],
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    await workflow.save();
    expect(workflow.messages.value).toStrictEqual([
      requiredEmptyMessage('blog/a'),
    ]);
  });
});

describe('save workflow: the check and the request see one value', () => {
  function checkedWorkflow(
    requiredEmpty: (
      document: string,
      value: unknown,
    ) => Promise<[string][] | undefined>,
  ) {
    const store = createDraftStore();
    store.open('blog/a', { revision: 'r1', value: { title: 'x' } });
    store.set('blog/a', ['title'], '');
    const fetchImpl = vi.fn<FetchLike>(async (_url, init) =>
      init === undefined
        ? Response.json({ documents: [], createdRecords: [], fileErrors: [] })
        : Response.json({
            revisions: { 'blog/a': 'r2' },
            warnings: [],
            rebuild: false,
          }),
    );
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl,
      requiredEmpty,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    return { store, fetchImpl, workflow };
  }
  it('gives the check the value Save would send, and sends nothing when that value is refused, even if it is fixed while the check runs', async () => {
    let resume: (verdict: [string][]) => void = () => undefined;
    const seen: unknown[] = [];
    const { store, fetchImpl, workflow } = checkedWorkflow(
      (_document, value) => {
        seen.push(value);
        return new Promise((resolve) => {
          resume = resolve;
        });
      },
    );
    const saving = workflow.save();
    store.set('blog/a', ['title'], 'fixed');
    resume([['title']]);
    await saving;
    expect(seen).toEqual([{ title: '' }]);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(store.dirtyKeys()).toEqual(['blog/a']);
    // The value refused is not the value there is now, so its refusal is not said.
    expect(workflow.messages.value).toEqual([]);
  });
  it('sends the value the check passed, not an edit made while it ran', async () => {
    let resume: (verdict: [string][]) => void = () => undefined;
    const { store, fetchImpl, workflow } = checkedWorkflow(
      () =>
        new Promise((resolve) => {
          resume = resolve;
        }),
    );
    const saving = workflow.save();
    store.set('blog/a', ['title'], '');
    store.set('blog/a', ['title'], 'late');
    resume([]);
    await saving;
    expect(fetchImpl.mock.calls[0]?.[1]?.body).toBe(
      JSON.stringify({
        changes: [
          { document: 'blog/a', baseRevision: 'r1', data: { title: '' } },
        ],
      }),
    );
    expect(store.dirtyKeys()).toEqual(['blog/a']);
  });
  it('keeps a document whose check could not be made, and says so', async () => {
    const { store, fetchImpl, workflow } = checkedWorkflow(
      async () => undefined,
    );
    await workflow.save();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(store.dirtyKeys()).toEqual(['blog/a']);
    expect(workflow.messages.value).toEqual([
      requiredUncheckedMessage('blog/a'),
    ]);
  });
});

describe('save and publish states', () => {
  /** A schedule that keeps its timers, so a test fires each one itself. */
  function timers() {
    const pending: { run: () => void; ms: number; stopped: boolean }[] = [];
    const schedule = (run: () => void, ms: number) => {
      const timer = { run, ms, stopped: false };
      pending.push(timer);
      return () => {
        timer.stopped = true;
      };
    };
    return { pending, schedule };
  }
  /** The answer of a PUT or POST waits for the test; a GET is answered at once. */
  function answering() {
    const waiting: ((response: Response) => void)[] = [];
    const fetchImpl = vi.fn<FetchLike>((_url, init) =>
      init === undefined
        ? Promise.resolve(listedChanges())
        : new Promise<Response>((resolve) => waiting.push(resolve)),
    );
    return {
      fetchImpl,
      answer: (response: Response) => waiting.shift()?.(response),
    };
  }
  function dirtyStore() {
    const store = createDraftStore();
    store.open('blog/a', { revision: 'r1', value: 1 });
    store.set('blog/a', [], 2);
    return store;
  }
  const SAVED = { revisions: { 'blog/a': 'r2' }, warnings: [], rebuild: false };

  it('starts idle, shows Saving while the save is in flight, and Saved after it', async () => {
    const { pending, schedule } = timers();
    const { fetchImpl, answer } = answering();
    const workflow = createSaveWorkflow({
      store: dirtyStore(),
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
      schedule,
    });
    expect(workflow.saveState.value).toBe('idle');
    expect(workflow.publishState.value).toBe('idle');
    const saving = workflow.save();
    expect(workflow.saveState.value).toBe('running');
    answer(Response.json(SAVED));
    await saving;
    expect(workflow.saveState.value).toBe('done');
    expect(pending.map((timer) => timer.ms)).toStrictEqual([CONFIRM_MS]);
    pending[0]?.run();
    expect(workflow.saveState.value).toBe('idle');
  });

  it('ends the confirmation at once on an edit, and the timer then changes nothing', async () => {
    const { pending, schedule } = timers();
    const { fetchImpl, answer } = answering();
    const store = dirtyStore();
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
      schedule,
    });
    const saving = workflow.save();
    answer(Response.json(SAVED));
    await saving;
    workflow.changed();
    expect(workflow.saveState.value).toBe('idle');
    expect(pending[0]?.stopped).toBe(true);
    pending[0]?.run();
    expect(workflow.saveState.value).toBe('idle');
  });

  it('keeps a new save in flight when an older confirmation timer fires', async () => {
    const { pending, schedule } = timers();
    const { fetchImpl, answer } = answering();
    const store = dirtyStore();
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
      schedule,
    });
    const first = workflow.save();
    answer(Response.json(SAVED));
    await first;
    store.set('blog/a', [], 3);
    workflow.changed();
    const second = workflow.save();
    expect(workflow.saveState.value).toBe('running');
    pending[0]?.run();
    expect(workflow.saveState.value).toBe('running');
    answer(Response.json({ ...SAVED, revisions: { 'blog/a': 'r3' } }));
    await second;
    expect(workflow.saveState.value).toBe('done');
  });

  it('returns a refused save to idle, with its message and no confirmation', async () => {
    const { pending, schedule } = timers();
    const { fetchImpl, answer } = answering();
    const workflow = createSaveWorkflow({
      store: dirtyStore(),
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
      schedule,
    });
    const saving = workflow.save();
    answer(new Response('offline', { status: 503 }));
    await saving;
    expect(workflow.saveState.value).toBe('error');
    expect(workflow.messages.value).toEqual([
      {
        level: 'error',
        text: 'The save did not happen (503): offline',
      },
    ]);
    expect(pending).toStrictEqual([]);
  });

  it('returns a save that sent nothing to idle, because a required field is empty', async () => {
    const fetchImpl = vi.fn<FetchLike>();
    const workflow = createSaveWorkflow({
      store: dirtyStore(),
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
      requiredEmpty: async () => [['title']],
    });
    await workflow.save();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(workflow.saveState.value).toBe('error');
  });

  it.each([
    [true, 1],
    [false, 0],
  ])(
    'tells the shell a build was asked when the answer says rebuild %s',
    async (rebuild, calls) => {
      const { fetchImpl, answer } = answering();
      const onRebuildAsked = vi.fn();
      const workflow = createSaveWorkflow({
        store: dirtyStore(),
        ready: signal(true),
        fetchImpl,
        persist: vi.fn(),
        refresh: vi.fn(async () => undefined),
        onRebuildAsked,
        schedule: timers().schedule,
      });
      const saving = workflow.save();
      answer(Response.json({ ...SAVED, rebuild }));
      await saving;
      expect(onRebuildAsked.mock.calls).toHaveLength(calls);
    },
  );

  it('shows Publishing while the publish is in flight, then its line, which stays after the button is idle', async () => {
    const { pending, schedule } = timers();
    const { fetchImpl, answer } = answering();
    const workflow = createSaveWorkflow({
      store: createDraftStore(),
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
      schedule,
    });
    const publishing = workflow.publish();
    expect(workflow.publishState.value).toBe('running');
    expect(workflow.published.value).toBeUndefined();
    answer(
      Response.json({ commit: 'abcdef012345', overwritten: [], renamed: [] }),
    );
    await publishing;
    expect(workflow.publishState.value).toBe('done');
    expect(CONFIRM_MS).toBe(4000);
    expect(pending.map((timer) => timer.ms)).toStrictEqual([CONFIRM_MS]);
    pending[0]?.run();
    expect(workflow.publishState.value).toBe('idle');
    // The button's confirmation ends; the line under the buttons does not.
    expect(workflow.published.value?.commit).toBe('abcdef012345');
  });

  it('returns a refused publish to idle, with its message and no confirmation', async () => {
    const { pending, schedule } = timers();
    const { fetchImpl, answer } = answering();
    const workflow = createSaveWorkflow({
      store: createDraftStore(),
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
      schedule,
    });
    const publishing = workflow.publish();
    answer(new Response('offline', { status: 503 }));
    await publishing;
    expect(workflow.publishState.value).toBe('error');
    expect(workflow.messages.value[0]?.level).toBe('error');
    expect(workflow.published.value).toBeUndefined();
    expect(pending).toStrictEqual([]);
  });

  it('confirms with the real timer when no schedule is given', async () => {
    vi.useFakeTimers();
    try {
      const { fetchImpl, answer } = answering();
      const workflow = createSaveWorkflow({
        store: dirtyStore(),
        ready: signal(true),
        fetchImpl,
        persist: vi.fn(),
        refresh: vi.fn(async () => undefined),
      });
      const saving = workflow.save();
      answer(Response.json(SAVED));
      await saving;
      expect(workflow.saveState.value).toBe('done');
      vi.advanceTimersByTime(CONFIRM_MS - 1);
      expect(workflow.saveState.value).toBe('done');
      vi.advanceTimersByTime(1);
      expect(workflow.saveState.value).toBe('idle');
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a publish with nothing to publish out of the strip: its line is the note, and the button is idle', async () => {
    const { pending, schedule } = timers();
    const { fetchImpl, answer } = answering();
    const workflow = createSaveWorkflow({
      store: createDraftStore(),
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
      schedule,
    });
    const publishing = workflow.publish();
    answer(Response.json({ commit: null, overwritten: [], renamed: [] }));
    await publishing;
    expect(workflow.publishState.value).toBe('idle');
    expect(pending).toStrictEqual([]);
    expect(workflow.messages.value).toStrictEqual([]);
    expect(workflow.published.value).toStrictEqual({
      commit: null,
      at: expect.any(String),
    });
  });

  it('ends the confirmation of an older publish when a new one starts, and an old timer changes nothing', async () => {
    const { pending, schedule } = timers();
    const { fetchImpl, answer } = answering();
    const workflow = createSaveWorkflow({
      store: createDraftStore(),
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
      schedule,
    });
    const first = workflow.publish();
    answer(
      Response.json({ commit: 'abcdef012345', overwritten: [], renamed: [] }),
    );
    await first;
    expect(workflow.publishState.value).toBe('done');

    const second = workflow.publish();
    expect(pending[0]?.stopped).toBe(true);
    expect(workflow.publishState.value).toBe('running');
    // The old timer, even if it were run now, does not end the new publish's confirmation.
    pending[0]?.run();
    expect(workflow.publishState.value).toBe('running');

    answer(
      Response.json({ commit: 'bcdef0123456', overwritten: [], renamed: [] }),
    );
    await second;
    expect(workflow.publishState.value).toBe('done');
    expect(pending).toHaveLength(2);
    expect(pending[1]?.stopped).toBe(false);
    pending[1]?.run();
    expect(workflow.publishState.value).toBe('idle');
  });

  it('dispose clears the held timers of both confirmations and returns both buttons to idle', async () => {
    const { pending, schedule } = timers();
    const { fetchImpl, answer } = answering();
    const store = dirtyStore();
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
      schedule,
    });
    const saving = workflow.save();
    answer(Response.json(SAVED));
    await saving;
    const publishing = workflow.publish();
    answer(
      Response.json({ commit: 'abcdef012345', overwritten: [], renamed: [] }),
    );
    await publishing;
    expect(workflow.saveState.value).toBe('done');
    expect(workflow.publishState.value).toBe('done');

    workflow.dispose();
    expect(pending.map((timer) => timer.stopped)).toStrictEqual([true, true]);
    expect(workflow.saveState.value).toBe('idle');
    expect(workflow.publishState.value).toBe('idle');
    // Nothing is left to run: a timer that fired anyway changes nothing.
    for (const timer of pending) timer.run();
    expect(workflow.saveState.value).toBe('idle');
    expect(workflow.publishState.value).toBe('idle');
  });

  it('dispose with nothing shown changes nothing', () => {
    const workflow = createSaveWorkflow({
      store: createDraftStore(),
      ready: signal(true),
      fetchImpl: vi.fn<FetchLike>(),
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
      schedule: timers().schedule,
    });
    workflow.dispose();
    expect(workflow.saveState.value).toBe('idle');
    expect(workflow.publishState.value).toBe('idle');
  });
  it('a Save answered after dispose applies its result, and shows no confirmation and starts no timer', async () => {
    const { pending, schedule } = timers();
    const { fetchImpl, answer } = answering();
    const store = dirtyStore();
    const onAccepted = vi.fn();
    const onRebuildAsked = vi.fn();
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
      onAccepted,
      onRebuildAsked,
      schedule,
    });
    const seen: ActionPhase[] = [];
    const unsubscribe = workflow.saveState.subscribe((phase) => {
      seen.push(phase);
    });
    const saving = workflow.save();
    expect(workflow.saveState.value).toBe('running');
    workflow.dispose();
    answer(Response.json({ ...SAVED, rebuild: true }));
    await saving;
    unsubscribe();
    // The completion is applied: the draft is saved, the form is told, and the build is noted.
    expect(store.dirtyKeys()).toStrictEqual([]);
    expect(onAccepted).toHaveBeenCalledWith(['blog/a']);
    expect(onRebuildAsked).toHaveBeenCalledOnce();
    // Nothing is shown as done, and no timer is started.
    expect(seen).not.toContain('done');
    expect(pending).toStrictEqual([]);
    expect(workflow.saveState.value).toBe('idle');
  });

  it('a Publish answered after dispose applies its result, and shows no confirmation and starts no timer', async () => {
    const { pending, schedule } = timers();
    const { fetchImpl, answer } = answering();
    const workflow = createSaveWorkflow({
      store: createDraftStore(),
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
      schedule,
    });
    const seen: ActionPhase[] = [];
    const unsubscribe = workflow.publishState.subscribe((phase) => {
      seen.push(phase);
    });
    const publishing = workflow.publish();
    expect(workflow.publishState.value).toBe('running');
    workflow.dispose();
    answer(
      Response.json({ commit: 'abcdef012345', overwritten: [], renamed: [] }),
    );
    await publishing;
    unsubscribe();
    // The completion is applied: the commit is in the note, as it is without a dispose.
    expect(workflow.messages.value).toStrictEqual([]);
    expect(workflow.published.value?.commit).toBe('abcdef012345');
    expect(seen).not.toContain('done');
    expect(pending).toStrictEqual([]);
    expect(workflow.publishState.value).toBe('idle');
  });

  describe('the line after a publish', () => {
    /** A publish that succeeded with a commit: its line is the note, and nothing is in the strip. */
    async function publishedWith(store: DraftStore) {
      const { fetchImpl, answer } = answering();
      const workflow = createSaveWorkflow({
        store,
        ready: signal(true),
        fetchImpl,
        persist: vi.fn(),
        refresh: vi.fn(async () => undefined),
        schedule: timers().schedule,
      });
      const publishing = workflow.publish();
      answer(
        Response.json({ commit: 'abcdef012345', overwritten: [], renamed: [] }),
      );
      await publishing;
      expect(workflow.published.value?.commit).toBe('abcdef012345');
      return { workflow, answer };
    }

    it('goes when the drafts change, which every edit reports', async () => {
      const { workflow } = await publishedWith(createDraftStore());
      workflow.changed();
      expect(workflow.published.value).toBeUndefined();
    });

    it('goes when a save is accepted, and the save does not bring it back', async () => {
      const store = createDraftStore();
      const { workflow, answer } = await publishedWith(store);
      store.open('blog/a', { revision: 'r1', value: 1 });
      store.set('blog/a', [], 2);
      const saving = workflow.save();
      answer(Response.json(SAVED));
      await saving;
      expect(workflow.published.value).toBeUndefined();
    });

    it('goes when a delete is accepted', async () => {
      const store = createDraftStore();
      const { workflow, answer } = await publishedWith(store);
      store.open('blog/a', { revision: 'r1', value: 1 });
      const removing = workflow.remove('blog/a');
      answer(Response.json({ revisions: {}, warnings: [], rebuild: false }));
      await removing;
      expect(workflow.published.value).toBeUndefined();
    });

    it('goes when an undo is accepted', async () => {
      const { workflow, answer } = await publishedWith(createDraftStore());
      const undoing = workflow.undo('all');
      answer(Response.json({ rebuild: false }));
      expect(await undoing).toBe(true);
      expect(workflow.published.value).toBeUndefined();
    });

    it('stays when a save fails, and an edit of the failed save takes it', async () => {
      const store = createDraftStore();
      const { workflow, answer } = await publishedWith(store);
      store.open('blog/a', { revision: 'r1', value: 1 });
      store.set('blog/a', [], 2);
      const saving = workflow.save();
      answer(new Response('unavailable', { status: 503 }));
      await saving;
      expect(workflow.messages.value[0]?.level).toBe('error');
      expect(workflow.published.value?.commit).toBe('abcdef012345');
      workflow.changed();
      expect(workflow.published.value).toBeUndefined();
    });

    it('starts a publish with an empty strip, so an old save error does not hide the publish line', async () => {
      const store = createDraftStore();
      store.open('a', { revision: 'r', value: 1 });
      store.set('a', [], 2);
      const { fetchImpl, answer } = answering();
      const workflow = createSaveWorkflow({
        store,
        ready: signal(true),
        fetchImpl,
        persist: vi.fn(),
        refresh: vi.fn(async () => undefined),
        schedule: timers().schedule,
      });
      const saving = workflow.save();
      answer(new Response('unavailable', { status: 503 }));
      await saving;
      expect(workflow.messages.value[0]?.level).toBe('error');
      store.discard('a');
      workflow.changed();

      const publishing = workflow.publish();
      expect(workflow.messages.value).toStrictEqual([]);
      answer(
        Response.json({ commit: 'abcdef012345', overwritten: [], renamed: [] }),
      );
      await publishing;
      expect(workflow.messages.value).toStrictEqual([]);
      expect(workflow.published.value?.commit).toBe('abcdef012345');
    });
  });
});

describe('save workflow: delete, and a create whose id is taken', () => {
  /** A fake server: the changes list is empty, and each write answers `answer`. */
  function serverAnswering(answer: Response) {
    return vi.fn<FetchLike>(async (_url, init) =>
      init === undefined
        ? Response.json({ documents: [], createdRecords: [], fileErrors: [] })
        : answer.clone(),
    );
  }

  it('deletes a saved document at once, drops its draft, and tells the form it is gone', async () => {
    const store = createDraftStore();
    store.open('blog/a', { revision: 'r1', value: { title: 'A' } });
    store.set('blog/a', ['title'], 'B');
    const fetchImpl = serverAnswering(
      Response.json({ revisions: {}, warnings: [], rebuild: false }),
    );
    const removed = vi.fn();
    const persist = vi.fn();
    const refresh = vi.fn(async () => undefined);
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl,
      persist,
      refresh,
      removed,
    });
    await workflow.remove('blog/a');
    expect(fetchImpl).toHaveBeenCalledWith(
      '/api/changes',
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({
          changes: [{ document: 'blog/a', baseRevision: 'r1', deleted: true }],
        }),
      }),
    );
    expect(store.entry('blog/a')).toBeUndefined();
    expect(persist).toHaveBeenCalledWith('blog/a');
    expect(removed).toHaveBeenCalledWith('blog/a');
    expect(refresh).toHaveBeenCalled();
    expect(workflow.messages.value).toStrictEqual([
      { level: 'ok', text: 'Deleted B.' },
    ]);
  });

  it('reads the lists of the referrers before it names them', async () => {
    const store = createDraftStore();
    store.open('authors/ana', { revision: 'r2', value: { name: 'Ana Draft' } });
    const fetchImpl = serverAnswering(
      Response.json(
        {
          error: 'referenced-by',
          document: 'authors/ana',
          referrers: ['blog/blog-1'],
        },
        { status: 409 },
      ),
    );
    const listed = new Map([['authors/ana', 'Ana Torres']]);
    const readNames = vi.fn(async (keys: readonly string[]) => {
      for (const key of keys) listed.set(key, 'First post');
    });
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
      nameOf: (key) => listed.get(key),
      readNames,
    });
    await workflow.remove('authors/ana');
    expect(readNames.mock.calls).toStrictEqual([[['blog/blog-1']]]);
    expect(
      workflow.messages.value.map((message) => message.text),
    ).toStrictEqual([
      'Ana Torres is used by First post. Remove those references, then delete again.',
    ]);
  });

  it('refuses a delete that other documents refer to, keeps the draft, and names the referrers', async () => {
    const store = createDraftStore();
    store.open('authors/ana', { revision: 'r2', value: { name: 'Ana' } });
    const fetchImpl = serverAnswering(
      Response.json(
        {
          error: 'referenced-by',
          document: 'authors/ana',
          referrers: ['blog/blog-1', 'blog/blog-2'],
        },
        { status: 409 },
      ),
    );
    const removed = vi.fn();
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
      removed,
    });
    await workflow.remove('authors/ana');
    expect(store.entry('authors/ana')?.peek().baseRevision).toBe('r2');
    expect(removed).not.toHaveBeenCalled();
    expect(workflow.messages.value).toStrictEqual([
      {
        level: 'error',
        text: 'Ana is used by Blog 1, Blog 2. Remove those references, then delete again.',
        field: 'authors/ana',
        named: true,
      },
    ]);
  });

  it('drops a document the server does not have yet without asking the server', async () => {
    const store = createDraftStore();
    store.open(
      'blog/new',
      { revision: null, value: undefined },
      { baseRevision: null, value: { data: { title: 'New' }, body: '' } },
    );
    const fetchImpl = serverAnswering(Response.json({}));
    const removed = vi.fn();
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
      removed,
    });
    await workflow.remove('blog/new');
    expect(fetchImpl.mock.calls.every(([, init]) => init === undefined)).toBe(
      true,
    );
    expect(store.entry('blog/new')).toBeUndefined();
    expect(removed).toHaveBeenCalledWith('blog/new');
  });

  it('shows the same text as the content tree when the server refuses a create because the id is taken', async () => {
    const store = createDraftStore();
    store.open(
      'blog/new',
      { revision: null, value: undefined },
      { baseRevision: null, value: { data: { title: 'New' }, body: '' } },
    );
    const fetchImpl = serverAnswering(
      Response.json(
        {
          error: 'exists',
          key: 'blog/new',
          message: 'The file "src/content/blog/new.md" already exists',
        },
        { status: 409 },
      ),
    );
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    await workflow.save();
    expect(workflow.messages.value).toStrictEqual([
      {
        level: 'error',
        text: existsText('New'),
        field: 'blog/new',
        named: true,
      },
    ]);
    expect(store.entry('blog/new')?.peek().dirty).toBe(true);
  });

  it('shows a create the server answers with a conflict as the exists refusal, and offers no keep or discard for it', async () => {
    const store = createDraftStore();
    store.open(
      'blog/new',
      { revision: null, value: undefined },
      { baseRevision: null, value: { data: { title: 'New' }, body: '' } },
    );
    const fetchImpl = serverAnswering(
      Response.json(
        { error: 'conflict', documents: [{ key: 'blog/new', revision: 'r9' }] },
        { status: 409 },
      ),
    );
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    await workflow.save();
    expect(workflow.messages.value).toStrictEqual([
      {
        level: 'error',
        text: existsText('New'),
        field: 'blog/new',
        named: true,
      },
    ]);
    expect(workflow.conflicts.value).toStrictEqual([]);
  });

  it('tells the page of a build a delete asked for, before the status is read again', async () => {
    const store = createDraftStore();
    store.open('blog/a', { revision: 'r1', value: { title: 'A' } });
    const fetchImpl = serverAnswering(
      Response.json({ revisions: {}, warnings: [], rebuild: true }),
    );
    const calls: string[] = [];
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => {
        calls.push('refresh');
      }),
      onRebuildAsked: () => {
        calls.push('build');
      },
    });
    await workflow.remove('blog/a');
    expect(calls).toStrictEqual(['build', 'refresh']);
  });

  it('marks the key whose delete waits for its answer, and clears the mark when the answer comes', async () => {
    const store = createDraftStore();
    store.open('blog/a', { revision: 'r1', value: { title: 'A' } });
    const held = heldAnswer();
    const fetchImpl = vi.fn<FetchLike>(async (_url, init) =>
      init === undefined
        ? Response.json({ documents: [], createdRecords: [], fileErrors: [] })
        : held.answer,
    );
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    const deleting = workflow.remove('blog/a');
    expect(workflow.removing.value).toBe('blog/a');
    held.resolve(
      Response.json({ revisions: {}, warnings: [], rebuild: false }),
    );
    await deleting;
    expect(workflow.removing.value).toBeUndefined();
  });

  it('says a delete answered with a conflict did not happen, and a retry sends the current revision', async () => {
    const store = createDraftStore();
    store.open('blog/a', { revision: 'r1', value: { title: 'A' } });
    const sent: unknown[] = [];
    const fetchImpl = vi.fn<FetchLike>(async (_url, init) => {
      if (init === undefined)
        return Response.json({
          documents: [],
          createdRecords: [],
          fileErrors: [],
        });
      sent.push(JSON.parse(String(init.body)));
      return sent.length === 1
        ? Response.json(
            {
              error: 'conflict',
              documents: [
                { key: 'blog/a', revision: 'r9', value: { title: 'Theirs' } },
              ],
            },
            { status: 409 },
          )
        : Response.json({ revisions: {}, warnings: [], rebuild: false });
    });
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    await workflow.remove('blog/a');
    // The draft holds no change of its own, so it takes what was saved elsewhere, and the delete is not sent again.
    expect(workflow.conflicts.value).toStrictEqual([]);
    expect(store.entry('blog/a')?.value.value).toStrictEqual({
      title: 'Theirs',
    });
    expect(workflow.messages.value).toStrictEqual([
      { level: 'error', text: en.deleteChanged, field: 'blog/a' },
      { level: 'ok', text: en.joinedElsewhere },
    ]);
    expect(sent).toHaveLength(1);
    await workflow.remove('blog/a');
    expect(sent).toStrictEqual([
      { changes: [{ document: 'blog/a', baseRevision: 'r1', deleted: true }] },
      { changes: [{ document: 'blog/a', baseRevision: 'r9', deleted: true }] },
    ]);
    expect(store.entry('blog/a')).toBeUndefined();
  });
});

/** A response the test answers when it chooses: `answer` waits for `resolve`. */
function heldAnswer(): {
  readonly answer: Promise<Response>;
  readonly resolve: (response: Response) => void;
} {
  let resolve: (response: Response) => void = () => undefined;
  const answer = new Promise<Response>((done) => {
    resolve = done;
  });
  return { answer, resolve: (response) => resolve(response) };
}

describe('the list of saved changes', () => {
  const change = {
    key: 'blog/a',
    status: 'modified',
    baseRevision: 'r1',
    revision: 'r2',
  };
  const listed = (documents: unknown[], fileErrors: unknown[] = []) =>
    Response.json({ documents, createdRecords: [], fileErrors });
  const workflowOf = (fetchImpl: FetchLike, store = createDraftStore()) =>
    createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });

  it('is not known before the first answer, and publish is not refused for being empty', () => {
    const workflow = workflowOf(async () => listed([]));
    expect(workflow.changesState.value).toBe('unknown');
    expect(workflow.publishBlock.value).toBeUndefined();
  });

  it('refuses a publish when the known list is empty, and not when it holds a change', async () => {
    let documents: unknown[] = [];
    const fetchImpl = vi.fn<FetchLike>(async () => listed(documents));
    const workflow = workflowOf(fetchImpl);
    await workflow.refreshChanges();
    expect(workflow.changesState.value).toBe('known');
    expect(workflow.publishBlock.value).toBe('nothing');
    expect(workflow.canPublish.value).toBe(false);
    await workflow.publish();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    documents = [change];
    await workflow.refreshChanges();
    expect(workflow.publishBlock.value).toBeUndefined();
  });

  const unreadable = [
    { path: 'src/a.json', error: { code: 'parse', message: 'bad' } },
  ];

  it.each([
    ['cannot be listed as not read', [], 'failed'],
    ['stand beside listed documents as known', [change], 'known'],
  ] as const)(
    'holds saved files that %s, and publishes them',
    async (_name, documents, state) => {
      const workflow = workflowOf(async () =>
        listed([...documents], unreadable),
      );
      await workflow.refreshChanges();
      expect(workflow.changesState.value).toBe(state);
      expect(workflow.publishBlock.value).toBeUndefined();
    },
  );

  it('says a read failed, and that it is looking again while the next one runs', async () => {
    let answer: (response: Response) => void = () => undefined;
    const workflow = workflowOf(
      () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
    );
    const first = workflow.refreshChanges();
    answer(new Response('offline', { status: 503 }));
    await first;
    expect(workflow.changesState.value).toBe('failed');
    expect(workflow.publishBlock.value).toBeUndefined();
    const second = workflow.refreshChanges();
    expect(workflow.changesState.value).toBe('unknown');
    answer(listed([change]));
    await second;
    expect(workflow.changesState.value).toBe('known');
  });

  it.each([
    ['an empty', [], 'unknown'],
    ['a filled', [change], 'known'],
  ] as const)(
    'holds %s list as %s between an accepted save and the next answer',
    async (_name, before, state) => {
      const store = createDraftStore();
      store.open('blog/a', { revision: 'r1', value: 1 });
      store.set('blog/a', [], 2);
      let seen: string | undefined;
      const workflow = createSaveWorkflow({
        store,
        ready: signal(true),
        fetchImpl: async (_url, init) =>
          init === undefined
            ? listed([...before])
            : Response.json({
                revisions: { 'blog/a': 'r2' },
                warnings: [],
                rebuild: false,
              }),
        persist: vi.fn(),
        refresh: vi.fn(async () => {
          seen = workflow.changesState.value;
        }),
      });
      await workflow.refreshChanges();
      await workflow.save();
      expect(seen).toBe(state);
    },
  );

  /** A server whose reads of the saved changes wait to be answered, in any order; a write is accepted at once, or when
   *  its own answer is given. */
  const heldServer = () => {
    const reads: ((response: Response) => void)[] = [];
    const writes: ((response: Response) => void)[] = [];
    const fetchImpl: FetchLike = (_url, init) =>
      new Promise<Response>((resolve) => {
        (init === undefined ? reads : writes).push(resolve);
      });
    return { reads, writes, fetchImpl };
  };
  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  const other = {
    key: 'blog/b',
    status: 'created',
    baseRevision: null,
    revision: 'r3',
  };
  const dirtyStore = () => {
    const store = createDraftStore();
    store.open('blog/a', { revision: 'r1', value: 1 });
    store.set('blog/a', [], 2);
    return store;
  };

  it('reads again when the status counts another number of files, and only then', async () => {
    const { reads, fetchImpl } = heldServer();
    const workflow = workflowOf(fetchImpl);
    const first = workflow.refreshChanges();
    reads[0]?.(listed([change]));
    await first;
    for (const size of [null, 2, null, 2]) workflow.changesetCounted(size, 0);
    expect(reads).toHaveLength(1);
    workflow.changesetCounted(3, 0);
    expect(reads).toHaveLength(2);
    workflow.changesetCounted(3, 0);
    expect(reads).toHaveLength(2);
    // The count is of files: it can stay above the number of documents, and going back is a change too.
    workflow.changesetCounted(2, 0);
    expect(reads).toHaveLength(3);
  });

  it('reads again when only the overwritten count changed, the count of files staying the same', async () => {
    const { reads, fetchImpl } = heldServer();
    const workflow = workflowOf(fetchImpl);
    const first = workflow.refreshChanges();
    reads[0]?.(listed([change]));
    await first;
    workflow.changesetCounted(1, 0);
    expect(reads).toHaveLength(1);
    // A sync replaced the upstream change of the saved document: the file is still changed, so only the overwritten count moves.
    workflow.changesetCounted(1, 1);
    expect(reads).toHaveLength(2);
    workflow.changesetCounted(1, 1);
    expect(reads).toHaveLength(2);
  });

  it('reads once when the first overwritten count is above zero and the list is empty', async () => {
    const { reads, fetchImpl } = heldServer();
    const workflow = workflowOf(fetchImpl);
    const first = workflow.refreshChanges();
    reads[0]?.(listed([]));
    await first;
    workflow.changesetCounted(0, 1);
    expect(reads).toHaveLength(2);
  });

  it.each([
    [
      'reads once when the first count is above zero and the list is empty',
      [],
      [1, 1],
      2,
    ],
    ['does not read when the first count is zero', [], [0, 0], 1],
    [
      'does not read when the first count is above zero and the list holds one',
      [change],
      [4],
      1,
    ],
  ] as const)('%s', async (_name, documents, sizes, count) => {
    const { reads, fetchImpl } = heldServer();
    const workflow = workflowOf(fetchImpl);
    const first = workflow.refreshChanges();
    reads[0]?.(listed([...documents]));
    await first;
    for (const size of sizes) workflow.changesetCounted(size, 0);
    expect(reads).toHaveLength(count);
  });

  it.each([
    ['a save', 'save'],
    ['a delete', 'remove'],
    ['a publish', 'publish'],
  ] as const)(
    'keeps a count that arrives while %s runs, and reads once it ends',
    async (_name, action) => {
      const { reads, writes, fetchImpl } = heldServer();
      // Publish is refused with an unsaved change.
      const store = action === 'publish' ? createDraftStore() : dirtyStore();
      const workflow = workflowOf(fetchImpl, store);
      workflow.changesetCounted(0, 0);
      const running =
        action === 'remove' ? workflow.remove('blog/a') : workflow[action]();
      await settle();
      workflow.changesetCounted(1, 0);
      expect(reads).toHaveLength(0);
      // Refused, so the request itself reads nothing.
      writes[0]?.(new Response('no', { status: 503 }));
      await running;
      expect(reads).toHaveLength(1);
    },
  );

  it.each([
    ['list', listed([])],
    ['failure', new Response('offline', { status: 503 })],
  ] as const)(
    'drops an older %s that lands after a newer read',
    async (_name, late) => {
      const { reads, fetchImpl } = heldServer();
      const workflow = workflowOf(fetchImpl);
      const first = workflow.refreshChanges();
      const second = workflow.refreshChanges();
      reads[1]?.(listed([other]));
      await second;
      reads[0]?.(late);
      await first;
      expect(workflow.changes.value).toStrictEqual([other]);
      expect(workflow.changesState.value).toBe('known');
      expect(workflow.messages.value).toStrictEqual([]);
    },
  );

  it('drops a read that started before an accepted save', async () => {
    const { reads, writes, fetchImpl } = heldServer();
    let release: () => void = () => undefined;
    const workflow = createSaveWorkflow({
      store: dirtyStore(),
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    });
    const before = workflow.refreshChanges();
    const saving = workflow.save();
    await settle();
    writes[0]?.(
      Response.json({
        revisions: { 'blog/a': 'r2' },
        warnings: [],
        rebuild: false,
      }),
    );
    await settle();
    // The list of before the save would say there is nothing to publish.
    reads[0]?.(listed([]));
    await before;
    expect(workflow.changesState.value).toBe('unknown');
    release();
    await settle();
    reads[1]?.(listed([change]));
    await saving;
    expect(workflow.changesState.value).toBe('known');
  });

  it('says a read the status asked for failed, and keeps the message of the last action', async () => {
    const { reads, writes, fetchImpl } = heldServer();
    const workflow = workflowOf(fetchImpl);
    const publishing = workflow.publish();
    await settle();
    writes[0]?.(new Response('no', { status: 503 }));
    await publishing;
    const last = workflow.messages.value;
    expect(last).not.toStrictEqual([]);
    workflow.changesetCounted(1, 0);
    reads[0]?.(new Response('offline', { status: 502 }));
    await settle();
    expect(workflow.changesState.value).toBe('failed');
    expect(workflow.messages.value).toBe(last);
  });
});

describe('save workflow: undo of saved changes', () => {
  const change = {
    key: 'blog/a',
    status: 'modified',
    baseRevision: 'r1',
    revision: 'r2',
  };
  const created = {
    key: 'blog/b',
    status: 'created',
    baseRevision: null,
    revision: 'r3',
  };
  const listed = (documents: unknown[]) =>
    Response.json({ documents, createdRecords: [], fileErrors: [] });
  const documentAt = (key: string, revision: string, value: unknown) =>
    Response.json({
      key,
      revision,
      format: 'json',
      editable: true,
      buildTime: false,
      value,
    });
  /** A server that answers each request by its method and path, and keeps every request it gets. */
  function serverOf(answers: Record<string, () => Response>) {
    const requests: { method: string; url: string; body: unknown }[] = [];
    const fetchImpl = vi.fn<FetchLike>(async (url, init) => {
      const method = init?.method ?? 'GET';
      const body =
        typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      requests.push({ method, url, body });
      const answer = answers[`${method} ${url}`];
      if (answer === undefined)
        throw new Error(`no answer for ${method} ${url}`);
      return answer();
    });
    return { fetchImpl, requests };
  }
  const workflowWith = (
    fetchImpl: FetchLike,
    store = createDraftStore(),
    extra: {
      reverted?: (key: string) => void;
      removed?: (key: string) => void;
      restored?: Signal<boolean>;
      persist?: (key: string) => void;
      resolved?: (key: string) => void;
    } = {},
  ) =>
    createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
      ...extra,
    });

  it('puts a changed document back to its published value, and reads the list again', async () => {
    let listing: unknown[] = [change];
    const reverted = vi.fn();
    const { fetchImpl, requests } = serverOf({
      'GET /api/changes': () => listed(listing),
      'POST /api/changes/undo': () => {
        listing = [];
        return Response.json({ rebuild: false });
      },
      'GET /api/documents?key=blog%2Fa': () => documentAt('blog/a', 'r1', 1),
    });
    const store = createDraftStore();
    store.open('blog/a', { revision: 'r1', value: 1 });
    store.set('blog/a', [], 2);
    const workflow = workflowWith(fetchImpl, store, { reverted });
    await workflow.refreshChanges();
    expect(await workflow.undo(['blog/a'])).toBe(true);
    expect(
      requests.find((request) => request.method === 'POST')?.body,
    ).toStrictEqual({
      documents: [{ document: 'blog/a', revision: 'r2' }],
    });
    expect(store.entry('blog/a')?.peek()).toStrictEqual({
      baseRevision: 'r1',
      value: 1,
      dirty: false,
    });
    expect(reverted).toHaveBeenCalledExactlyOnceWith('blog/a');
    expect(workflow.changes.value).toStrictEqual([]);
    expect(workflow.messages.value).toStrictEqual([]);
  });

  it('removes a created document and its draft, and tells the page it was removed', async () => {
    let listing: unknown[] = [created];
    const removed = vi.fn();
    const { fetchImpl, requests } = serverOf({
      'GET /api/changes': () => listed(listing),
      'POST /api/changes/undo': () => {
        listing = [];
        return Response.json({ rebuild: true });
      },
    });
    const store = createDraftStore();
    store.open('blog/b', { revision: null, value: 1 });
    const workflow = workflowWith(fetchImpl, store, { removed });
    await workflow.refreshChanges();
    expect(await workflow.undo(['blog/b'])).toBe(true);
    expect(store.entry('blog/b')).toBeUndefined();
    expect(removed).toHaveBeenCalledExactlyOnceWith('blog/b');
    expect(
      requests.find((request) => request.method === 'POST')?.body,
    ).toStrictEqual({
      documents: [{ document: 'blog/b', revision: 'r3' }],
    });
  });

  it('sends every changed document with its revision when all are undone', async () => {
    let listing: unknown[] = [change, created];
    const { fetchImpl, requests } = serverOf({
      'GET /api/changes': () => listed(listing),
      'POST /api/changes/undo': () => {
        listing = [];
        return Response.json({ rebuild: false });
      },
    });
    const workflow = workflowWith(fetchImpl);
    await workflow.refreshChanges();
    expect(await workflow.undo('all')).toBe(true);
    expect(
      requests.find((request) => request.method === 'POST')?.body,
    ).toStrictEqual({
      all: true,
      documents: [
        { document: 'blog/a', revision: 'r2' },
        { document: 'blog/b', revision: 'r3' },
      ],
    });
  });

  it('reads the list again on a conflict, and does not send the same request again', async () => {
    let listing: unknown[] = [change];
    const { fetchImpl, requests } = serverOf({
      'GET /api/changes': () => listed(listing),
      'POST /api/changes/undo': () => {
        listing = [];
        return Response.json(
          { error: 'conflict', documents: [{ key: 'blog/a', revision: 'r9' }] },
          { status: 409 },
        );
      },
    });
    const workflow = workflowWith(fetchImpl);
    await workflow.refreshChanges();
    expect(await workflow.undo(['blog/a'])).toBe(false);
    expect(
      requests.filter((request) => request.method === 'POST'),
    ).toHaveLength(1);
    expect(workflow.changes.value).toStrictEqual([]);
    expect(workflow.messages.value).toStrictEqual([
      { level: 'error', text: en.undoStale },
    ]);
  });

  it('keeps the saved changes when a publish is running, and says so', async () => {
    const { fetchImpl } = serverOf({
      'GET /api/changes': () => listed([change]),
      'POST /api/changes/undo': () =>
        Response.json(
          { error: 'publish-in-progress', message: 'publishing' },
          { status: 409 },
        ),
    });
    const workflow = workflowWith(fetchImpl);
    await workflow.refreshChanges();
    expect(await workflow.undo(['blog/a'])).toBe(false);
    expect(workflow.changes.value).toStrictEqual([change]);
    expect(workflow.messages.value).toStrictEqual([
      { level: 'error', text: en.undoDuringPublish },
    ]);
  });

  it('names the document other documents use, when the undo would leave it without what it uses', async () => {
    const { fetchImpl } = serverOf({
      'GET /api/changes': () => listed([change]),
      'POST /api/changes/undo': () =>
        Response.json(
          { error: 'referenced-by', document: 'blog/a', referrers: ['blog/c'] },
          { status: 409 },
        ),
    });
    const workflow = workflowWith(fetchImpl);
    await workflow.refreshChanges();
    expect(await workflow.undo(['blog/a'])).toBe(false);
    expect(workflow.messages.value).toStrictEqual([
      {
        level: 'error',
        text: 'A is used by C. Remove those references, then undo again.',
      },
    ]);
  });

  it('keeps the undo when a published value cannot be read: the draft is forgotten, its form closed, and the failure shown', async () => {
    let listing: unknown[] = [change];
    const removed = vi.fn();
    const reverted = vi.fn();
    const persist = vi.fn();
    const { fetchImpl } = serverOf({
      'GET /api/changes': () => listed(listing),
      'POST /api/changes/undo': () => {
        listing = [];
        return Response.json({ rebuild: false });
      },
      'GET /api/documents?key=blog%2Fa': () => {
        throw new TypeError('Failed to fetch');
      },
    });
    const store = createDraftStore();
    store.open('blog/a', { revision: 'r1', value: 1 });
    store.set('blog/a', [], 2);
    const workflow = workflowWith(fetchImpl, store, {
      reverted,
      removed,
      persist,
    });
    await workflow.refreshChanges();
    expect(await workflow.undo(['blog/a'])).toBe(true);
    expect(store.entry('blog/a')).toBeUndefined();
    expect(persist).toHaveBeenCalledWith('blog/a');
    expect(removed).toHaveBeenCalledExactlyOnceWith('blog/a');
    expect(reverted).not.toHaveBeenCalled();
    expect(workflow.changes.value).toStrictEqual([]);
    expect(workflow.messages.value).toHaveLength(1);
    expect(workflow.messages.value[0]?.level).toBe('error');
    expect(workflow.messages.value[0]?.text).toBe(
      'Could not reach the server. Reload before you save again.',
    );
  });

  it('keeps the failure of an earlier read-back when a later one succeeds, and clears the older messages first', async () => {
    let listing: unknown[] = [change, { ...created, revision: 'r3' }];
    const { fetchImpl } = serverOf({
      'GET /api/changes': () => listed(listing),
      'POST /api/changes/undo': () => {
        listing = [];
        return Response.json({ rebuild: false });
      },
      'GET /api/documents?key=blog%2Fa': () => {
        throw new TypeError('Failed to fetch');
      },
    });
    const store = createDraftStore();
    store.open('blog/a', { revision: 'r1', value: 1 });
    store.set('blog/a', [], 2);
    store.open('blog/b', { revision: null, value: 1 });
    const workflow = workflowWith(fetchImpl, store);
    workflow.changed();
    await workflow.refreshChanges();
    expect(await workflow.undo(['blog/a', 'blog/b'])).toBe(true);
    expect(store.entry('blog/b')).toBeUndefined();
    expect(
      workflow.messages.value.map((message) => message.level),
    ).toStrictEqual(['error']);
  });

  it('drops the save conflict of an undone document, and keeps the conflict of another', async () => {
    let listing: unknown[] = [change];
    const resolved = vi.fn();
    const { fetchImpl } = serverOf({
      'GET /api/changes': () => listed(listing),
      'POST /api/changes/undo': () => {
        listing = [];
        return Response.json({ rebuild: false });
      },
      'GET /api/documents?key=blog%2Fa': () => documentAt('blog/a', 'r1', 1),
    });
    const store = createDraftStore();
    store.open('blog/a', { revision: 'r1', value: 1 });
    store.set('blog/a', [], 2);
    const workflow = workflowWith(fetchImpl, store, { resolved });
    workflow.addConflict({ key: 'blog/a', revision: 'r9', value: 9 });
    workflow.addConflict({ key: 'blog/c', revision: 'r4', value: 4 });
    await workflow.refreshChanges();
    expect(await workflow.undo(['blog/a'])).toBe(true);
    expect(workflow.conflicts.value.map((item) => item.key)).toStrictEqual([
      'blog/c',
    ]);
    expect(resolved).toHaveBeenCalledWith('blog/a');
  });

  it('drops the save conflict of an undone created document, so keep and discard write nothing', async () => {
    let listing: unknown[] = [created];
    const { fetchImpl, requests } = serverOf({
      'GET /api/changes': () => listed(listing),
      'POST /api/changes/undo': () => {
        listing = [];
        return Response.json({ rebuild: true });
      },
    });
    const store = createDraftStore();
    store.open('blog/b', { revision: null, value: 1 });
    const workflow = workflowWith(fetchImpl, store);
    await workflow.refreshChanges();
    workflow.addConflict({ key: 'blog/b', revision: 'r3', value: 3 });
    expect(await workflow.undo(['blog/b'])).toBe(true);
    expect(workflow.conflicts.value).toStrictEqual([]);
    const sent = requests.length;
    await workflow.resolve('blog/b', 'keep');
    await workflow.resolve('blog/b', 'discard');
    expect(requests).toHaveLength(sent);
    expect(store.entry('blog/b')).toBeUndefined();
  });

  it('says the undo cannot be confirmed, and reads the list again, when no answer came', async () => {
    const { fetchImpl, requests } = serverOf({
      'GET /api/changes': () => listed([change]),
      'POST /api/changes/undo': () => {
        throw new TypeError('offline');
      },
    });
    const workflow = workflowWith(fetchImpl);
    await workflow.refreshChanges();
    expect(await workflow.undo(['blog/a'])).toBe(false);
    expect(workflow.messages.value).toStrictEqual([
      { level: 'error', text: en.undoUnconfirmed },
    ]);
    expect(requests.filter((request) => request.method === 'GET')).toHaveLength(
      2,
    );
  });

  it('sends nothing while the drafts are restored, and for no document', async () => {
    const { fetchImpl, requests } = serverOf({});
    const restored = signal(false);
    const workflow = workflowWith(fetchImpl, createDraftStore(), { restored });
    expect(await workflow.undo(['blog/a'])).toBe(false);
    restored.value = true;
    expect(await workflow.undo([])).toBe(false);
    expect(requests).toHaveLength(0);
  });
});

describe('save workflow: the count after an own publish, and a superseded read', () => {
  const change = {
    key: 'blog/a',
    status: 'modified',
    baseRevision: 'r1',
    revision: 'r2',
  };
  const listed = (documents: unknown[]) =>
    Response.json({ documents, createdRecords: [], fileErrors: [] });
  /** A server whose reads of the saved changes wait to be answered, in any order. */
  const heldReads = () => {
    const reads: ((response: Response) => void)[] = [];
    const fetchImpl: FetchLike = (_url, init) =>
      new Promise<Response>((resolve) => {
        if (init === undefined) reads.push(resolve);
      });
    return { reads, fetchImpl };
  };
  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

  it('reads the list when another tab saves a file after this tab published, before the next status poll', async () => {
    let listing: unknown[] = [change];
    const fetchImpl = vi.fn<FetchLike>(async (_url, init) => {
      if (init?.method === 'POST') {
        listing = [];
        return Response.json({
          commit: 'c'.repeat(40),
          overwritten: [],
          renamed: [],
        });
      }
      return listed(listing);
    });
    const workflow = createSaveWorkflow({
      store: createDraftStore(),
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    await workflow.refreshChanges();
    workflow.changesetCounted(1, 0);
    await workflow.publish();
    expect(workflow.changes.value).toStrictEqual([]);
    listing = [change];
    workflow.changesetCounted(1, 0);
    await settle();
    expect(workflow.changes.value).toStrictEqual([change]);
    expect(workflow.canPublish.value).toBe(true);
  });

  it('shows the failure of a read the user asked for, when a background read that follows it is the newest and fails', async () => {
    const { reads, fetchImpl } = heldReads();
    const workflow = createSaveWorkflow({
      store: createDraftStore(),
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    const first = workflow.refreshChanges();
    workflow.changesetCounted(1, 0);
    reads[0]?.(listed([change]));
    reads[1]?.(new Response('not json', { status: 500 }));
    await first;
    await settle();
    expect(workflow.changesState.value).toBe('failed');
    expect(workflow.messages.value).toHaveLength(1);
    expect(workflow.messages.value[0]?.level).toBe('error');
  });
});

describe('save workflow: a publish while a page could not be rendered', () => {
  it.each([[['blog/a']], [undefined]])(
    'tells the publish what the failed pages read (%j)',
    async (reads) => {
      const fetchImpl = vi.fn<FetchLike>(async (_url, init) =>
        init === undefined
          ? Response.json({
              documents: [{ key: 'blog/a', status: 'modified', value: 1 }],
              createdRecords: [],
              fileErrors: [],
            })
          : Response.json({ commit: null, overwritten: [], renamed: [] }),
      );
      const workflow = createSaveWorkflow({
        store: createDraftStore(),
        ready: signal(true),
        fetchImpl,
        persist: vi.fn(),
        refresh: vi.fn(async () => undefined),
        failedReads: () => reads,
      });
      await workflow.refreshChanges();
      await vi.waitFor(() => expect(workflow.canPublish.value).toBe(true));
      await workflow.publish();
      const sent = fetchImpl.mock.calls.find(([url]) => url === '/api/publish');
      expect(sent?.[1]?.body).toBe(JSON.stringify({ renderFailed: reads }));
    },
  );
});

describe('save workflow: the messages after an edit', () => {
  const nothingSaved = { documents: [], createdRecords: [], fileErrors: [] };

  /** A workflow over one dirty document per key, whose save answers `answer`. */
  function rig(
    answer: () => Response,
    extra: Partial<Parameters<typeof createSaveWorkflow>[0]> = {},
  ) {
    const store = createDraftStore();
    for (const key of ['a', 'b']) {
      store.open(key, { revision: 'r1', value: 1 });
      store.set(key, [], 2);
    }
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl: vi.fn<FetchLike>(async (_url, init) =>
        init === undefined ? Response.json(nothingSaved) : answer(),
      ),
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
      ...extra,
    });
    return { store, workflow };
  }

  const refused = (errors: unknown[]) => () =>
    Response.json({ error: 'invalid', errors }, { status: 422 });

  it('drops the refusals of the edited document and keeps those of the others', async () => {
    const { workflow } = rig(
      refused([
        { key: 'a', path: ['title'], message: 'Too long' },
        { key: 'b', path: [], message: 'Missing' },
      ]),
    );
    await workflow.save();
    await workflow.edited('a');
    expect(workflow.messages.value).toStrictEqual([
      { level: 'error', text: 'Missing', field: 'b' },
    ]);
  });

  it('drops a refusal that names no document on any edit, and draws nothing again when none goes', async () => {
    const { workflow } = rig(refused([]));
    await workflow.save();
    expect(workflow.messages.value).toStrictEqual([
      { level: 'error', text: en.saveInvalid },
    ]);
    await workflow.edited('a');
    const none = workflow.messages.value;
    expect(none).toStrictEqual([]);
    await workflow.edited('a');
    expect(workflow.messages.value).toBe(none);
  });

  it('keeps a conflict, which no edit ends', async () => {
    const { workflow } = rig(() =>
      Response.json(
        {
          error: 'conflict',
          documents: [{ key: 'a', revision: 'r9', value: 3 }],
        },
        { status: 409 },
      ),
    );
    await workflow.save();
    await workflow.edited('a');
    expect(workflow.conflicts.value).toStrictEqual([
      { key: 'a', revision: 'r9', value: 3 },
    ]);
  });

  it('drops the refusal of a page whose render failed', async () => {
    const { workflow } = rig(
      () => Response.json({ revisions: {}, warnings: [], rebuild: false }),
      { renderFailed: signal(['a', 'b']) },
    );
    await workflow.save();
    await workflow.edited('a');
    expect(workflow.messages.value).toStrictEqual([
      renderFailedMessage('b', en),
    ]);
  });

  it('keeps an empty required field said until the check finds none', async () => {
    let empty: [string][] | undefined = [['title']];
    const { workflow } = rig(refused([]), {
      requiredEmpty: async () => empty,
    });
    await workflow.save();
    const both = [requiredEmptyMessage('a', en), requiredEmptyMessage('b', en)];
    expect(workflow.messages.value).toStrictEqual(both);
    await workflow.edited('a');
    empty = undefined;
    await workflow.edited('a');
    expect(workflow.messages.value).toStrictEqual(both);
    empty = [];
    await workflow.edited('a');
    expect(workflow.messages.value).toStrictEqual([
      requiredEmptyMessage('b', en),
    ]);
  });

  it('drops the refusal of a check that could not be made', async () => {
    const { workflow } = rig(refused([]), {
      requiredEmpty: async () => undefined,
    });
    await workflow.save();
    await workflow.edited('a');
    expect(workflow.messages.value).toStrictEqual([
      requiredUncheckedMessage('b', en),
    ]);
  });

  it('leaves the message to a newer edit when the document changed during the check', async () => {
    const answers: ((empty: [string][]) => void)[] = [];
    let checks = 0;
    const { store, workflow } = rig(refused([]), {
      requiredEmpty: async () => {
        checks += 1;
        // The two checks of the Save find an empty field; the later ones wait.
        return checks <= 2
          ? [['title']]
          : new Promise<[string][]>((resolve) => answers.push(resolve));
      },
    });
    await workflow.save();
    const older = workflow.edited('a');
    store.set('a', [], 3);
    answers[0]?.([]);
    await older;
    expect(workflow.messages.value).toStrictEqual([
      requiredEmptyMessage('a', en),
      requiredEmptyMessage('b', en),
    ]);
  });
});

describe('save workflow: the lines of a refused Save', () => {
  const schema = {
    type: 'object',
    required: ['title', 'price'],
    properties: {
      title: { type: 'string', minLength: 3 },
      price: { type: 'number', exclusiveMinimum: 0 },
      data: {
        type: 'object',
        properties: { amount: { type: 'number', exclusiveMinimum: 0 } },
      },
    },
  };
  function refusing(
    value: Record<string, unknown>,
    format = 'json',
    issue: { readonly path: readonly string[]; readonly code?: string } = {
      path: ['price'],
    },
  ) {
    const store = createDraftStore();
    store.open('a', { revision: 'r1', value: {} });
    store.set('a', [], value);
    const invalid =
      vi.fn<
        NonNullable<Parameters<typeof createSaveWorkflow>[0]['onInvalid']>
      >();
    const fetchImpl = vi.fn<FetchLike>(async () =>
      Response.json(
        {
          error: 'invalid',
          errors: [
            { key: 'a', message: 'Too small: expected number', ...issue },
          ],
        },
        { status: 422 },
      ),
    );
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl,
      requiredEmpty: async (_key, now) =>
        ['title', 'price']
          .filter((key) => (now as Record<string, unknown>)[key] === '')
          .map((key) => [key]),
      treeOf: async (_key, now) => ({
        tree: fieldTree({
          document: { format: 'json' },
          entry: { schema },
          value: now,
        }),
        format,
      }),
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
      onInvalid: invalid,
    });
    return { store, workflow, invalid };
  }
  const textsOf = (workflow: ReturnType<typeof refusing>['workflow']) =>
    workflow.messages.value.map((message) => message.text);

  it('holds in its list the refusals of a value, and no other message', async () => {
    const { workflow } = refusing({ title: '', price: 1 });
    await workflow.save();
    expect(workflow.messages.value.map(workflow.refuses)).toStrictEqual([true]);
    expect(workflow.refuses({ level: 'error', text: 'In use' })).toBe(false);
  });

  it('names each empty field, and drops a line only once its field is filled', async () => {
    const { store, workflow } = refusing({ title: '', price: '' });
    await workflow.save();
    expect(textsOf(workflow)).toStrictEqual([
      `Title: ${en.emptyValue}`,
      `Price: ${en.emptyValue}`,
    ]);
    store.set('a', ['price'], 2);
    await workflow.edited('a');
    expect(textsOf(workflow)).toStrictEqual([`Title: ${en.emptyValue}`]);
    store.set('a', ['title'], 'Homepage');
    await workflow.edited('a');
    expect(textsOf(workflow)).toStrictEqual([]);
  });

  it('finds a Markdown field the site names inside the front matter', async () => {
    const { workflow } = refusing(
      { data: { title: 'Homepage', price: 0 }, body: '' },
      'md',
    );
    await workflow.save();
    expect(workflow.messages.value).toStrictEqual([
      {
        level: 'error',
        field: 'a',
        path: ['data', 'price'],
        name: 'Price',
        text: `Price: ${en.moreThan(0)}`,
      },
    ]);
  });

  it('finds a field of a Markdown property that is itself named data', async () => {
    const { workflow } = refusing(
      { data: { title: 'Homepage', price: 1, data: { amount: 0 } }, body: '' },
      'md',
      { path: ['data', 'amount'] },
    );
    await workflow.save();
    expect(workflow.messages.value).toStrictEqual([
      {
        level: 'error',
        field: 'a',
        path: ['data', 'data', 'amount'],
        name: 'Data › Amount',
        text: `Data › Amount: ${en.moreThan(0)}`,
      },
    ]);
  });

  it('takes the path of a refused image as it is: it starts at the value already', async () => {
    const { workflow } = refusing(
      { data: { title: 'Homepage', price: 1 }, body: '' },
      'md',
      { path: ['data', 'price'], code: 'media-collision' },
    );
    await workflow.save();
    expect(workflow.messages.value.map(({ path }) => path)).toStrictEqual([
      ['data', 'price'],
    ]);
  });

  it('hands the field of a refused image the words of the editor', async () => {
    const { workflow, invalid } = refusing(
      { data: { title: 'Homepage', price: 1 }, body: '' },
      'md',
      { path: ['data', 'price'], code: 'media-collision' },
    );
    await workflow.save();
    expect(invalid.mock.lastCall?.[0]).toStrictEqual([
      { key: 'a', path: ['data', 'price'], message: en.mediaCollisionIssue },
    ]);
  });

  it("words the site's refusal from the field's limits, and drops it on an edit", async () => {
    const { store, workflow } = refusing({ title: 'Homepage', price: 0 });
    await workflow.save();
    expect(workflow.messages.value).toStrictEqual([
      {
        level: 'error',
        field: 'a',
        path: ['price'],
        name: 'Price',
        text: `Price: ${en.moreThan(0)}`,
      },
    ]);
    store.set('a', ['price'], 1);
    await workflow.edited('a');
    expect(textsOf(workflow)).toStrictEqual([]);
  });
});

describe('save workflow: a save the preview could not check', () => {
  const unavailable = () =>
    Response.json(
      { error: 'preview-unavailable', message: 'x' },
      { status: 503 },
    );
  const saved = () =>
    Response.json({ revisions: { a: 'r2' }, warnings: [], rebuild: false });

  /** A workflow with one dirty document, a clock only the test moves, and the answers of each save in turn. */
  function waiting(
    answers: readonly (() => Response | Promise<Response>)[],
    status: () => StatusAnswerBody | undefined = () =>
      ({ node: { state: 'ready' } }) as unknown as StatusAnswerBody,
  ) {
    const store = createDraftStore();
    store.open('a', { revision: 'r1', value: 'one' });
    store.set('a', [], 'two');
    let time = 0;
    const timers = new Map<number, { at: number; run: () => void }>();
    let ids = 0;
    const schedule = (run: () => void, ms: number) => {
      const id = ++ids;
      timers.set(id, { at: time + ms, run });
      return () => {
        timers.delete(id);
      };
    };
    const sent: string[] = [];
    let turn = 0;
    const fetchImpl = vi.fn<FetchLike>(async (_url, init) => {
      if (init === undefined) return listedChanges();
      sent.push(String(init.body));
      const next = answers[Math.min(turn++, answers.length - 1)];
      if (next === undefined) throw new Error('no answer');
      return next();
    });
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
      previewStatus: status,
      schedule,
      now: () => time,
    });
    /** Moves the clock on, running each timer that falls due, in order. */
    async function advance(ms: number) {
      const end = time + ms;
      for (;;) {
        await compared();
        const due = [...timers]
          .filter(([, timer]) => timer.at <= end)
          .sort(([, a], [, b]) => a.at - b.at)[0];
        if (due === undefined) break;
        timers.delete(due[0]);
        time = due[1].at;
        due[1].run();
      }
      time = end;
      await compared();
    }
    return { workflow, store, sent, advance };
  }

  const texts = (workflow: SaveWorkflow) =>
    workflow.messages.value.map((message) => message.text);

  it('sends the same save again, and keeps what was typed meanwhile unsaved', async () => {
    const { workflow, store, sent, advance } = waiting([unavailable, saved]);
    const save = workflow.save();
    await compared();
    store.set('a', [], 'three');
    expect(workflow.busy.value).toBe(true);
    expect(workflow.saveState.value).toBe('running');
    await advance(PREVIEW_LOOK_MS);
    await save;
    expect(sent).toHaveLength(2);
    expect(sent[1]).toBe(sent[0]);
    expect(store.savedAt('a', [])).toBe('two');
    expect(store.dirtyKeys()).toStrictEqual(['a']);
    expect(texts(workflow)).toStrictEqual([]);
    expect(workflow.busy.value).toBe(false);
    expect(workflow.waitsForPreview.value).toBe(false);
  });

  it('says that it waits only once the wait is long, until it ends', async () => {
    const { workflow, advance } = waiting([unavailable, unavailable, saved]);
    const save = workflow.save();
    await advance(WAIT_NOTICE_MS - 1);
    expect(workflow.waitsForPreview.value).toBe(false);
    await advance(1);
    expect(workflow.waitsForPreview.value).toBe(true);
    await advance(PREVIEW_LOOK_MS);
    await save;
    expect(workflow.waitsForPreview.value).toBe(false);
  });

  it('says nothing when the second try is back soon', async () => {
    const { workflow, advance } = waiting([unavailable, saved]);
    const save = workflow.save();
    await advance(PREVIEW_LOOK_MS);
    await save;
    await advance(WAIT_NOTICE_MS);
    expect(workflow.waitsForPreview.value).toBe(false);
  });

  it('gives up at the limit with the message of a save not done, and keeps the draft', async () => {
    const { workflow, store, sent, advance } = waiting(
      [unavailable],
      () => ({ node: { state: 'starting' } }) as unknown as StatusAnswerBody,
    );
    const save = workflow.save();
    await advance(PREVIEW_WAIT_MS);
    await save;
    expect(texts(workflow)).toStrictEqual([en.saveNotDone]);
    expect(store.dirtyKeys()).toStrictEqual(['a']);
    expect(workflow.waitsForPreview.value).toBe(false);
    const count = sent.length;
    await advance(PREVIEW_WAIT_MS);
    expect(sent).toHaveLength(count);
  });

  it('stops after five more tries of a node that stays ready', async () => {
    const { workflow, sent, advance } = waiting([unavailable]);
    const save = workflow.save();
    await advance(READY_RESENDS * PREVIEW_LOOK_MS);
    await save;
    expect(sent).toHaveLength(1 + READY_RESENDS);
    expect(texts(workflow)).toStrictEqual([en.saveNotDone]);
  });

  it('does not send again to a node stopped after a failed build', async () => {
    const { workflow, sent, advance } = waiting(
      [unavailable, saved],
      () =>
        ({
          node: { state: 'stopped' },
          build: { state: 'failed' },
        }) as unknown as StatusAnswerBody,
    );
    const save = workflow.save();
    await advance(PREVIEW_LOOK_MS);
    await save;
    expect(sent).toHaveLength(1);
    expect(texts(workflow)).toStrictEqual([en.saveNotDone]);
  });

  it.each<[string, () => Response | Promise<Response>]>([
    [
      'another code',
      () => Response.json({ error: 'busy', message: 'x' }, { status: 503 }),
    ],
    ['no answer', () => Promise.reject(new TypeError('fetch failed'))],
    ['an answer with no code', () => Response.json({}, { status: 503 })],
  ])('never sends again after %s', async (_name, answer) => {
    const { workflow, sent, advance } = waiting([answer, saved]);
    const save = workflow.save();
    await advance(PREVIEW_WAIT_MS);
    await save;
    expect(sent).toHaveLength(1);
    expect(workflow.busy.value).toBe(false);
  });

  it('answers a refused field of the later try as any save', async () => {
    const { workflow, advance } = waiting([
      unavailable,
      () =>
        Response.json(
          {
            error: 'invalid',
            errors: [{ key: 'a', path: [], message: 'too long' }],
          },
          { status: 422 },
        ),
    ]);
    const save = workflow.save();
    await advance(PREVIEW_LOOK_MS);
    await save;
    expect(texts(workflow)).toStrictEqual(['too long']);
  });
});

describe('save workflow: a publish whose build fails names what is new or deleted', () => {
  const documents = [
    {
      key: 'blog/new',
      status: 'created',
      baseRevision: null,
      revision: 'r1',
      value: { data: { title: 'New walk' }, body: '' },
    },
    {
      key: 'blog/old-walk',
      status: 'deleted',
      baseRevision: 'r0',
      revision: null,
    },
    {
      key: 'blog/edit',
      status: 'modified',
      baseRevision: 'r0',
      revision: 'r2',
      value: 1,
    },
  ];
  const failed = () =>
    Response.json(
      { error: 'build-failed', message: 'no build', firstError: 'boom' },
      { status: 424 },
    );

  /** A workflow whose list of saved changes is what `listing` gives, and whose publish fails to build. */
  function rig(
    listing: () => unknown[],
    extra: Partial<Parameters<typeof createSaveWorkflow>[0]> = {},
    during: () => Promise<void> = async () => undefined,
  ) {
    const workflow = createSaveWorkflow({
      store: createDraftStore(),
      ready: signal(true),
      fetchImpl: vi.fn<FetchLike>(async (_url, init) => {
        if (init === undefined)
          return Response.json({
            documents: listing(),
            createdRecords: [],
            fileErrors: [],
          });
        await during();
        return failed();
      }),
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
      ...extra,
    });
    return workflow;
  }

  it('names them from the saved changes, after their lists are read', async () => {
    const titles = new Map<string, string>();
    const readNames = vi.fn(async () => {
      titles.set('blog/new', 'Listed walk');
    });
    const workflow = rig(() => documents, {
      readNames,
      nameOf: (key) => titles.get(key),
    });
    await workflow.refreshChanges();
    await workflow.publish();
    expect(readNames).toHaveBeenCalledWith(['blog/new', 'blog/old-walk']);
    expect(workflow.messages.value[0]?.check?.names).toStrictEqual([
      { name: 'Listed walk', key: 'blog/new' },
      { name: 'Old walk' },
    ]);
  });

  it('names a new document no list holds by its saved title', async () => {
    const workflow = rig(() => documents);
    await workflow.refreshChanges();
    await workflow.publish();
    expect(workflow.messages.value[0]?.check?.names[0]).toStrictEqual({
      name: 'New walk',
      key: 'blog/new',
    });
  });

  it('names a document deleted here as it was named before it went', async () => {
    const store = createDraftStore();
    store.open('blog/old-walk', { revision: 'r0', value: 1 });
    let deleted = false;
    let listed = true;
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl: vi.fn<FetchLike>(async (url, init) => {
        if (init === undefined)
          return Response.json({
            documents: deleted ? [documents[1]] : [],
            createdRecords: [],
            fileErrors: [],
          });
        if (url === '/api/publish') return failed();
        deleted = true;
        return Response.json({ revisions: {}, warnings: [], rebuild: false });
      }),
      persist: vi.fn(),
      // The lists are read again after the delete, and then none holds the document.
      refresh: vi.fn(async () => {
        listed = false;
      }),
      nameOf: () => (listed ? 'The walk by the mill' : undefined),
    });
    await workflow.remove('blog/old-walk');
    await workflow.publish();
    expect(workflow.messages.value[0]?.check?.names).toStrictEqual([
      { name: 'The walk by the mill' },
    ]);
  });

  it('names what it sent, not what was saved elsewhere while it ran', async () => {
    let listing: unknown[] = documents;
    const workflow = rig(
      () => listing,
      {},
      async () => {
        listing = [
          {
            key: 'blog/later',
            status: 'created',
            baseRevision: null,
            revision: 'r2',
          },
        ];
        await workflow.refreshChanges();
      },
    );
    await workflow.refreshChanges();
    await workflow.publish();
    expect(workflow.changes.value).toHaveLength(1);
    expect(
      workflow.messages.value[0]?.check?.names.map(({ name }) => name),
    ).toStrictEqual(['New walk', 'Old walk']);
  });

  it('keeps the plain refusal when the publish held edits only', async () => {
    const workflow = rig(() => [documents[2]]);
    await workflow.refreshChanges();
    await workflow.publish();
    expect(workflow.messages.value).toStrictEqual([
      { level: 'error', text: `${en.publishBuildFailed}\nboom` },
    ]);
  });
});

describe('save workflow: what an undo shows while it runs', () => {
  const row = (key: string) => ({
    key,
    status: 'modified',
    baseRevision: 'r1',
    revision: 'r2',
  });
  const listed = (documents: unknown[]) =>
    Response.json({ documents, createdRecords: [], fileErrors: [] });
  const documentAt = (key: string) =>
    Response.json({
      key,
      revision: 'r1',
      format: 'json',
      editable: true,
      buildTime: false,
      value: 1,
    });
  function held() {
    let answer: (response: Response) => void = () => undefined;
    const response = new Promise<Response>((resolve) => {
      answer = resolve;
    });
    return { response, answer };
  }
  /** A workflow over a server whose answers the test gives, with these documents open and changed. */
  function started(
    answers: (url: string, method: string) => Promise<Response> | Response,
    open: readonly string[] = [],
  ) {
    const fetchImpl = vi.fn<FetchLike>(async (url, init) =>
      answers(url, init?.method ?? 'GET'),
    );
    const store = createDraftStore();
    for (const key of open) {
      store.open(key, { revision: 'r1', value: 1 });
      store.set(key, [], 2);
    }
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    return { workflow, store, fetchImpl };
  }

  it('takes the undone rows from the list at the yes, before the published values are read', async () => {
    const read = held();
    let reads = 0;
    const { workflow } = started(
      (url, method) => {
        if (method === 'POST') return Response.json({ rebuild: false });
        if (url === '/api/changes') {
          reads += 1;
          return listed(
            reads === 1 ? [row('blog/a'), row('blog/b')] : [row('blog/b')],
          );
        }
        return read.response;
      },
      ['blog/a'],
    );
    await workflow.refreshChanges();
    const accepted = vi.fn(() =>
      workflow.changes.peek().map((change) => change.key),
    );
    const done = workflow.undo(['blog/a'], accepted);
    await vi.waitFor(() => expect(accepted).toHaveBeenCalledOnce());
    expect(accepted.mock.results[0]?.value).toStrictEqual(['blog/b']);
    expect(workflow.changesState.value).toBe('known');
    expect(reads).toBe(1);
    read.answer(documentAt('blog/a'));
    expect(await done).toBe(true);
    expect(accepted).toHaveBeenCalledOnce();
  });

  it('brings no row back with a read of the list that started before the yes', async () => {
    const early = held();
    const read = held();
    let reads = 0;
    const { workflow } = started(
      (url, method) => {
        if (method === 'POST') return Response.json({ rebuild: false });
        if (url === '/api/changes') {
          reads += 1;
          if (reads === 2) return early.response;
          return listed(reads === 1 ? [row('blog/a')] : []);
        }
        return read.response;
      },
      ['blog/a'],
    );
    await workflow.refreshChanges();
    const late = workflow.refreshChanges();
    const done = workflow.undo('all');
    await vi.waitFor(() => expect(workflow.changes.value).toStrictEqual([]));
    early.answer(listed([row('blog/a')]));
    await late;
    expect(workflow.changes.value).toStrictEqual([]);
    expect(workflow.changesState.value).toBe('known');
    read.answer(documentAt('blog/a'));
    await done;
  });

  it('reads the open documents side by side, and applies each', async () => {
    const reading = new Map<string, ReturnType<typeof held>>();
    const { workflow, store } = started(
      (url, method) => {
        if (method === 'POST') return Response.json({ rebuild: false });
        if (url === '/api/changes')
          return listed([row('blog/a'), row('blog/b')]);
        const read = held();
        reading.set(url, read);
        return read.response;
      },
      ['blog/a', 'blog/b'],
    );
    await workflow.refreshChanges();
    const done = workflow.undo('all');
    await vi.waitFor(() => expect(reading.size).toBe(2));
    reading.get('/api/documents?key=blog%2Fb')?.answer(documentAt('blog/b'));
    reading.get('/api/documents?key=blog%2Fa')?.answer(documentAt('blog/a'));
    expect(await done).toBe(true);
    for (const key of ['blog/a', 'blog/b'])
      expect(store.entry(key)?.peek()).toStrictEqual({
        baseRevision: 'r1',
        value: 1,
        dirty: false,
      });
  });

  it('forgets a new document at the yes, and leaves one made again while the others are read', async () => {
    const read = held();
    const { workflow, store } = started(
      (url, method) => {
        if (method === 'POST') return Response.json({ rebuild: false });
        if (url === '/api/changes')
          return listed([
            row('blog/a'),
            { ...row('blog/b'), status: 'created', baseRevision: null },
          ]);
        return read.response;
      },
      ['blog/a', 'blog/b'],
    );
    await workflow.refreshChanges();
    const accepted = vi.fn(() => store.entry('blog/b'));
    const done = workflow.undo('all', accepted);
    await vi.waitFor(() => expect(accepted).toHaveBeenCalledOnce());
    expect(accepted.mock.results[0]?.value).toBeUndefined();
    store.open('blog/b', { revision: null, value: 3 });
    read.answer(documentAt('blog/a'));
    await done;
    expect(store.entry('blog/b')?.peek().value).toBe(3);
  });

  it('does not call accepted for a refusal', async () => {
    const { workflow } = started((_url, method) =>
      method === 'POST'
        ? Response.json({ error: 'publish-running' }, { status: 409 })
        : listed([row('blog/a')]),
    );
    await workflow.refreshChanges();
    const accepted = vi.fn();
    expect(await workflow.undo(['blog/a'], accepted)).toBe(false);
    expect(accepted).not.toHaveBeenCalled();
  });
});

describe('save workflow: while signed out', () => {
  const refused = () =>
    Response.json(
      { error: 'signed-out', message: 'You are signed out.' },
      { status: 401 },
    );

  const dirtyWorkflow = (signedOut: Signal<boolean>, fetchImpl: FetchLike) => {
    const store = createDraftStore();
    store.open('blog/a', { revision: 'r', value: 1 });
    store.set('blog/a', [], 2);
    return createSaveWorkflow({
      store,
      ready: signal(true),
      signedOut,
      fetchImpl,
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
  };

  it('neither saves nor publishes, and can again once signed in', async () => {
    const signedOut = signal(true);
    const fetchImpl = vi.fn<FetchLike>(async () => refused());
    const workflow = dirtyWorkflow(signedOut, fetchImpl);
    expect(workflow.canSave.value).toBe(false);
    expect(workflow.publishBlock.value).toBe('signed-out');
    await workflow.save();
    await workflow.publish();
    expect(fetchImpl).not.toHaveBeenCalled();
    signedOut.value = false;
    expect(workflow.canSave.value).toBe(true);
    expect(workflow.publishBlock.value).toBe('unsaved');
  });

  it('keeps no message, and the list of saved changes, when a read is refused', async () => {
    const workflow = dirtyWorkflow(signal(false), async () => refused());
    await workflow.refreshChanges();
    expect(workflow.changesState.value).toBe('unknown');
    expect(workflow.messages.value).toStrictEqual([]);
    await workflow.save();
    expect(workflow.messages.value).toStrictEqual([]);
  });
});

describe('a save refused for a missing reference', () => {
  it('reads the list of the missing document, and says its name at the field', async () => {
    const store = createDraftStore();
    store.open('blog/a', { revision: 'r1', value: { author: 'ana' } });
    store.set('blog/a', ['author'], 'bo');
    const onInvalid = vi.fn();
    const readNames = vi.fn(async () => undefined);
    const workflow = createSaveWorkflow({
      store,
      ready: signal(true),
      fetchImpl: vi.fn<FetchLike>(async () =>
        Response.json(
          {
            error: 'invalid',
            errors: [
              {
                key: 'blog/a',
                path: ['author'],
                message: 'authors/bo does not exist',
                code: 'reference-missing',
                target: 'authors/bo',
              },
            ],
          },
          { status: 422 },
        ),
      ),
      onInvalid,
      readNames,
      nameOf: (key) => (key === 'authors/bo' ? 'Bo Lind' : undefined),
      persist: vi.fn(),
      refresh: vi.fn(async () => undefined),
    });
    await workflow.save();
    const words = en.referenceMissingIssue('Bo Lind');
    expect(readNames).toHaveBeenCalledWith(['authors/bo']);
    expect(onInvalid.mock.calls.flatMap(([errors]) => errors)).toStrictEqual([
      { key: 'blog/a', path: ['author'], message: words },
    ]);
    expect(workflow.messages.value).toStrictEqual([
      { level: 'error', text: words, field: 'blog/a' },
    ]);
  });
});
