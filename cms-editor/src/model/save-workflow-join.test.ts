// A Save, or a restored draft, of a document that changed elsewhere: what is joined, what is asked, and what is sent.
import { signal } from '@preact/signals';
import { fieldTree } from 'cms-contract';
import { describe, expect, it, vi } from 'vitest';
import type { FetchLike } from '../api/api.ts';
import { en } from '../strings/en.ts';
import { createDraftStore } from './draft-store.ts';
import { createSaveWorkflow } from './save-workflow.ts';

const STARTED = { title: 'T', eyebrow: 'E' };

const compared = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const conflict = (...documents: object[]) =>
  Response.json({ error: 'conflict', documents }, { status: 409 });

const accepted = () =>
  Response.json({ revisions: { a: 'r3' }, warnings: [], rebuild: false });

/** A workflow over one document `a` whose draft changed its title, and a server that answers each save with the next
 *  answer. */
function rig(...answers: (() => Response)[]) {
  return rigWith(
    async () => ({ tree: treeOfDraft(), format: 'json' }),
    answers,
  );
}

function treeOfDraft() {
  return fieldTree({
    document: { format: 'json' },
    entry: {
      schema: {
        type: 'object',
        properties: {
          title: { type: 'string', title: 'Title' },
          eyebrow: { type: 'string', title: 'Eyebrow' },
        },
      },
    },
    value: STARTED,
  });
}

function rigWith(
  treeOf: Parameters<typeof createSaveWorkflow>[0]['treeOf'],
  answers: (() => Response)[],
  started: object = STARTED,
  titlePath: readonly string[] = ['title'],
) {
  const store = createDraftStore();
  store.open('a', { revision: 'r1', value: started });
  store.set('a', titlePath, 'Mine');
  const sent: unknown[] = [];
  const fetchImpl = vi.fn<FetchLike>(async (_url, init) => {
    if (init === undefined)
      return Response.json({
        documents: [],
        createdRecords: [],
        fileErrors: [],
      });
    sent.push(JSON.parse(String(init.body)).changes);
    return (answers[sent.length - 1] ?? accepted)();
  });
  const joined = vi.fn();
  const persist = vi.fn();
  const resolved = vi.fn();
  const discarded = vi.fn();
  const workflow = createSaveWorkflow({
    store,
    fetchImpl,
    ready: signal(true),
    persist,
    refresh: vi.fn(async () => undefined),
    resolved,
    discarded,
    joined,
    ...(treeOf && { treeOf }),
  });
  return { store, workflow, sent, joined, persist, resolved, discarded };
}

const theirs = (value: object, revision = 'r2') => ({
  key: 'a',
  revision,
  value,
});

const change = (baseRevision: string, data: object) => [
  { document: 'a', baseRevision, data },
];

describe('a save of a document changed elsewhere', () => {
  it('sends the joined draft again by itself, and says so', async () => {
    const { store, workflow, sent, joined, persist, resolved } = rig(() =>
      conflict(theirs({ title: 'T', eyebrow: 'Theirs' })),
    );
    await workflow.save();
    expect(sent).toStrictEqual([
      change('r1', { title: 'Mine', eyebrow: 'E' }),
      change('r2', { title: 'Mine', eyebrow: 'Theirs' }),
    ]);
    expect(workflow.conflicts.value).toStrictEqual([]);
    expect(workflow.messages.value).toStrictEqual([
      { level: 'ok', text: en.joinedElsewhere },
    ]);
    expect(workflow.saveState.value).toBe('done');
    expect(store.entry('a')?.value.dirty).toBe(false);
    expect(joined).toHaveBeenCalledExactlyOnceWith('a', 'r2', {
      title: 'T',
      eyebrow: 'Theirs',
    });
    expect(resolved).toHaveBeenCalledWith('a');
    expect(persist).toHaveBeenCalledWith('a');
  });

  it('is done without a second request when the draft is what was saved', async () => {
    const { workflow, sent } = rig(() =>
      conflict(theirs({ title: 'Mine', eyebrow: 'E' })),
    );
    await workflow.save();
    expect(sent).toHaveLength(1);
    expect(workflow.saveState.value).toBe('done');
    expect(workflow.messages.value).toStrictEqual([
      { level: 'ok', text: en.joinedElsewhere },
    ]);
  });

  it('asks after a second conflict, with nothing lost, and does not send a third time', async () => {
    const { store, workflow, sent } = rig(
      () => conflict(theirs({ title: 'T', eyebrow: 'Once' })),
      () => conflict(theirs({ title: 'T', eyebrow: 'Twice' }, 'r3')),
    );
    await workflow.save();
    expect(sent).toHaveLength(2);
    expect(store.entry('a')?.value).toStrictEqual({
      baseRevision: 'r3',
      value: { title: 'Mine', eyebrow: 'Twice' },
      dirty: true,
    });
    expect(workflow.messages.value).toStrictEqual([
      { level: 'error', text: en.saveChangedAgain },
      { level: 'ok', text: en.joinedElsewhere },
    ]);
    expect(workflow.saveState.value).toBe('error');
    expect(workflow.canSave.value).toBe(true);
  });

  it('gives a value the site refuses after joining the way of a refused save', async () => {
    const { workflow } = rig(
      () => conflict(theirs({ title: 'T', eyebrow: 'Theirs' })),
      () =>
        Response.json(
          {
            error: 'invalid',
            errors: [{ key: 'a', path: ['title'], message: 'Too long' }],
          },
          { status: 422 },
        ),
    );
    await workflow.save();
    expect(workflow.messages.value).toStrictEqual([
      {
        level: 'error',
        text: 'Title: Too long',
        field: 'a',
        path: ['title'],
        name: 'Title',
      },
      { level: 'ok', text: en.joinedElsewhere },
    ]);
  });

  it.each([
    ['keep', 'Mine'],
    ['discard', 'Theirs'],
  ] as const)(
    'names the field both changed, and %s chooses it while every other field is joined',
    async (choice, title) => {
      const { store, workflow, sent, discarded } = rig(() =>
        conflict(theirs({ title: 'Theirs', eyebrow: 'New' })),
      );
      await workflow.save();
      expect(sent).toHaveLength(1);
      expect(workflow.messages.value).toStrictEqual([]);
      expect(workflow.canSave.value).toBe(false);
      expect(workflow.conflicts.value).toStrictEqual([
        {
          key: 'a',
          revision: 'r2',
          value: { title: 'Theirs', eyebrow: 'New' },
          fields: [
            { path: ['title'], crumbs: ['Title'], other: expect.any(Function) },
          ],
        },
      ]);
      await workflow.resolve('a', choice);
      expect(store.entry('a')?.value).toStrictEqual({
        baseRevision: 'r2',
        value: { title, eyebrow: 'New' },
        dirty: choice === 'keep',
      });
      expect(discarded).toHaveBeenCalledTimes(choice === 'keep' ? 0 : 1);
    },
  );

  it.each(['keep', 'discard'] as const)(
    'at %s, lists a field edited under the notice that the other side changed too, and changes nothing',
    async (choice) => {
      const { store, workflow, joined, discarded } = rig(() =>
        conflict(theirs({ title: 'Theirs', eyebrow: 'New' })),
      );
      await workflow.save();
      store.set('a', ['eyebrow'], 'My eyebrow');
      const before = store.entry('a')?.value;
      await workflow.resolve('a', choice);
      expect(store.entry('a')?.value).toBe(before);
      expect(joined).not.toHaveBeenCalled();
      expect(discarded).not.toHaveBeenCalled();
      expect(workflow.busy.value).toBe(false);
      expect(workflow.conflicts.value[0]?.fields).toStrictEqual([
        { path: ['title'], crumbs: ['Title'], other: expect.any(Function) },
        { path: ['eyebrow'], crumbs: ['Eyebrow'], other: expect.any(Function) },
      ]);
      await workflow.resolve('a', choice);
      expect(workflow.conflicts.value).toStrictEqual([]);
      expect(store.entry('a')?.value.value).toStrictEqual(
        choice === 'keep'
          ? { title: 'Mine', eyebrow: 'My eyebrow' }
          : { title: 'Theirs', eyebrow: 'New' },
      );
    },
  );

  it('discards the whole draft when its fields cannot be named, as the button says', async () => {
    const { store, workflow } = rigWith(
      async () => undefined,
      [() => conflict(theirs({ title: 'Theirs', eyebrow: 'E' }))],
    );
    // A field only this side changed: discarding drops it with the rest.
    store.set('a', ['eyebrow'], 'My eyebrow');
    await workflow.save();
    expect(workflow.conflicts.value[0]).not.toHaveProperty('fields');
    await workflow.resolve('a', 'discard');
    expect(store.entry('a')?.value).toStrictEqual({
      baseRevision: 'r2',
      value: { title: 'Theirs', eyebrow: 'E' },
      dirty: false,
    });
  });

  it('drops the whole draft when asked to, not only the fields it asked about', async () => {
    const { store, workflow } = rig(() =>
      conflict(theirs({ title: 'Theirs', eyebrow: 'E' })),
    );
    store.set('a', ['eyebrow'], 'My eyebrow');
    await workflow.save();
    await workflow.resolve('a', 'drop');
    expect(store.entry('a')?.value).toStrictEqual({
      baseRevision: 'r2',
      value: { title: 'Theirs', eyebrow: 'E' },
      dirty: false,
    });
  });

  it('joins a restored draft that has nothing to ask, without a save', async () => {
    const { store, workflow, sent } = rig();
    workflow.addConflict(theirs({ title: 'T', eyebrow: 'Theirs' }));
    await compared();
    expect(sent).toStrictEqual([]);
    expect(store.entry('a')?.value.value).toStrictEqual({
      title: 'Mine',
      eyebrow: 'Theirs',
    });
    expect(workflow.conflicts.value).toStrictEqual([]);
    expect(workflow.messages.value).toStrictEqual([
      { level: 'ok', text: en.joinedElsewhere },
    ]);
  });

  it.each([
    {
      format: 'json',
      titlePath: ['title'],
      started: { title: 'T', kind: 'home' },
      mine: { title: 'Mine', kind: 'home' },
      changed: { title: 'T', kind: 'about' },
    },
    {
      format: 'md',
      titlePath: ['data', 'title'],
      started: { data: { title: 'T', kind: 'home' }, body: '' },
      mine: { data: { title: 'Mine', kind: 'home' }, body: '' },
      changed: { data: { title: 'T', kind: 'about' }, body: '' },
    },
  ])(
    'asks for the whole $format document when the other side changed its type, and keep takes nothing of that type',
    async ({ format, titlePath, started, mine, changed }) => {
      const { store, workflow, sent } = rigWith(
        async () => ({
          tree: treeOfDraft(),
          format,
          rootDiscriminator: 'kind',
        }),
        [() => conflict(theirs(changed))],
        started,
        titlePath,
      );
      await workflow.save();
      expect(sent).toHaveLength(1);
      expect(store.entry('a')?.value.value).toStrictEqual(mine);
      expect(workflow.conflicts.value).toStrictEqual([
        { key: 'a', revision: 'r2', value: changed },
      ]);
      await workflow.resolve('a', 'keep');
      expect(store.entry('a')?.value).toStrictEqual({
        baseRevision: 'r2',
        value: mine,
        dirty: true,
      });
    },
  );

  it('leaves a document deleted elsewhere to the choice for the whole of it', async () => {
    const { workflow, sent } = rig(() =>
      conflict({ key: 'a', revision: null }),
    );
    await workflow.save();
    expect(sent).toHaveLength(1);
    expect(workflow.conflicts.value).toStrictEqual([
      { key: 'a', revision: null },
    ]);
  });
});
