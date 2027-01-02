import { describe, expect, it, vi } from 'vitest';
import { bundleOf, documentOf } from '../../test/helpers/save-context.ts';
import type { OpenFields } from './asked.ts';
import type { ChangedDocument, ChangesetRepo } from './changeset.ts';
import { atOneBase, openFieldsOf } from './open.ts';

const KEY = 'trails/north';
const bundle = bundleOf(
  [documentOf(KEY)],
  new Map([
    [
      'trails',
      {
        schema: {
          type: 'object',
          properties: {
            stops: { type: 'array', items: { cmsDiscriminator: 'kind' } },
          },
        },
      },
    ],
  ]),
);

// The open fields of one saved value over `other`, the value at the merge base, with `asked` as the trailer named them.
async function openOf(
  saved: unknown,
  other: unknown,
  asked: (string | number)[][],
  change: Partial<ChangedDocument> = {},
) {
  const repo: ChangesetRepo = {
    warmAt: () => Promise.resolve(),
    changedPaths: async () => [],
    committedFiles: async () => new Set<string>(),
    mergeBase: async () => 'base',
    showAtBytes: async () =>
      other === undefined ? null : Buffer.from(JSON.stringify(other)),
    overwrittenSince: async () => new Map(),
  };
  const found = await openFieldsOf({
    bundle,
    repo,
    askedSince: async (): Promise<OpenFields> => new Map([[KEY, asked]]),
    changeset: {
      documents: [
        {
          key: KEY,
          status: 'modified',
          baseRevision: 'r',
          overwritten: 'abc',
          value: saved,
          ...change,
        },
      ],
      createdRecords: [],
      fileErrors: [],
    },
  });
  return found.get(KEY);
}

describe('openFieldsOf', () => {
  it('names a field of a list item while both sides keep the items in their places', async () => {
    await expect(
      openOf(
        { stops: [{ name: 'Ford', km: 2 }] },
        { stops: [{ name: 'Weir', km: 2 }] },
        [['stops', 0, 'name']],
      ),
    ).resolves.toStrictEqual([
      { path: ['stops', 0, 'name'], saved: 'Ford', other: 'Weir' },
    ]);
  });

  it('cuts a path where one side has no such holder, and names the holder once', async () => {
    await expect(
      openOf({ title: 'A' }, { title: 'A', map: { x: 1, y: 2 } }, [
        ['map', 'x'],
        ['map', 'y'],
      ]),
    ).resolves.toStrictEqual([{ path: ['map'], other: { x: 1, y: 2 } }]);
  });

  it('cuts a path at a block whose type differs between the sides', async () => {
    const saved = { stops: [{ kind: 'view', text: 'A' }] };
    const other = { stops: [{ kind: 'camp', text: 'B' }] };
    await expect(
      openOf(saved, other, [['stops', 0, 'text']]),
    ).resolves.toStrictEqual([
      { path: ['stops', 0], saved: saved.stops[0], other: other.stops[0] },
    ]);
  });

  it('has an empty list for a document whose fields all read as the other side has them', async () => {
    await expect(
      openOf({ title: 'A' }, { title: 'A' }, [['title']]),
    ).resolves.toStrictEqual([]);
  });

  it('leaves out a document that one side deleted', async () => {
    await expect(
      openOf({ title: 'A' }, undefined, [['title']]),
    ).resolves.toBeUndefined();
    await expect(
      openOf({ title: 'A' }, { title: 'B' }, [['title']], {
        status: 'deleted',
        value: undefined,
      }),
    ).resolves.toBeUndefined();
  });

  it('reads no trailer when no document is marked', async () => {
    const askedSince = vi.fn();
    const found = await openFieldsOf({
      bundle,
      repo: {} as ChangesetRepo,
      askedSince,
      changeset: { documents: [], createdRecords: [], fileErrors: [] },
    });
    expect(found.size).toBe(0);
    expect(askedSince).not.toHaveBeenCalled();
  });
});

describe('atOneBase', () => {
  it('passes the reads ahead of the changeset on to the repo, with the ref and the paths', async () => {
    const warmAt = vi.fn(async () => {});
    const repo: ChangesetRepo = {
      warmAt,
      changedPaths: async () => [],
      committedFiles: async () => new Set<string>(),
      mergeBase: async () => 'base',
      showAtBytes: async () => null,
      overwrittenSince: async () => new Map(),
    };
    const reader = await atOneBase(repo);
    await reader.warmAt('base', ['notes/a.md', 'notes/b.md']);
    expect(warmAt).toHaveBeenCalledWith('base', ['notes/a.md', 'notes/b.md']);
  });
});
