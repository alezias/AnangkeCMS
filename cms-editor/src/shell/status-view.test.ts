// @vitest-environment node
import type { StatusAnswerBody } from 'cms-contract';
import { describe, expect, it } from 'vitest';
import { en } from '../strings/en.ts';
import { firstLine, nodeTextOf, statusViewOf } from './status-view.ts';

const UTC = 'UTC';

describe('firstLine', () => {
  it('returns the first line that has text, trimmed', () => {
    expect(firstLine('  first  \nsecond')).toBe('first');
    expect(firstLine('\n\n   \nthird\nfourth')).toBe('third');
  });

  it('returns an empty text for null, undefined and a text without a line', () => {
    expect(firstLine(null)).toBe('');
    expect(firstLine(undefined)).toBe('');
    expect(firstLine('')).toBe('');
    expect(firstLine(' \n  ')).toBe('');
  });
});

describe('nodeTextOf', () => {
  it('says why the node is not ready, and is silent when it is ready', () => {
    expect(
      nodeTextOf(en, { state: 'ready', bundleId: null, error: null }),
    ).toBe(undefined);
    expect(
      nodeTextOf(en, { state: 'starting', bundleId: null, error: null }),
    ).toBe('The preview node is starting.');
    expect(
      nodeTextOf(en, { state: 'restarting', bundleId: null, error: null }),
    ).toBe('The preview node is restarting.');
    expect(
      nodeTextOf(en, { state: 'stopped', bundleId: null, error: null }),
    ).toBe('The preview node is stopped.');
  });

  it('gives the first line of the node error when it failed', () => {
    expect(
      nodeTextOf(en, {
        state: 'failed',
        bundleId: null,
        error: 'boom\nstack line',
      }),
    ).toBe('The preview node failed: boom');
    expect(
      nodeTextOf(en, { state: 'failed', bundleId: null, error: null }),
    ).toBe('The preview node failed: ');
  });

  it('says the frame waits when the status has no node part', () => {
    expect(nodeTextOf(en, undefined)).toBe(
      'The preview opens when the preview node is ready.',
    );
  });
});

describe('statusViewOf', () => {
  it('shows the sync and the mode of a full answer, and no build while none runs', () => {
    const body: Partial<StatusAnswerBody> = {
      changesetSize: 2,
      build: { state: 'idle', error: null, failedCommit: null },
      lastSync: '2026-12-06T10:05:09Z',
      syncError: null,
      renderMode: 'shared',
    };
    expect(statusViewOf(body, en, UTC)).toStrictEqual({
      build: undefined,
      sync: 'Synced 10:05',
      syncDetail: 'Synced 10:05:09',
      buildsOff: undefined,
      isolation: 'Preview mode: shared',
      building: false,
    });
  });

  it.each(['off', 'idle'] as const)(
    'shows no build line for a build that is %s',
    (state) => {
      expect(
        statusViewOf(
          { build: { state, error: null, failedCommit: null } },
          en,
          UTC,
        ).build,
      ).toBeUndefined();
    },
  );

  it('shows the build line only while a build runs', () => {
    expect(
      statusViewOf(
        { build: { state: 'building', error: null, failedCommit: null } },
        en,
        UTC,
      ).build,
    ).toBe('Building the site');
  });

  it('reports a build that is running, and only that state', () => {
    const building = (state: 'building' | 'failed') =>
      statusViewOf(
        { build: { state, error: null, failedCommit: null } },
        en,
        UTC,
      ).building;
    expect(building('building')).toBe(true);
    expect(building('failed')).toBe(false);
    expect(statusViewOf({}, en, UTC).building).toBe(false);
  });

  it('shows the first line of a failed build, and of a failed sync', () => {
    const body: Partial<StatusAnswerBody> = {
      build: {
        state: 'failed',
        error: 'Error: x is not a function\n    at line 4',
        failedCommit: 'abc',
      },
      syncError: 'git fetch failed\nmore',
      lastSync: '2026-12-06T10:05:09Z',
    };
    expect(statusViewOf(body, en, UTC)).toStrictEqual({
      build: 'Build failed: Error: x is not a function',
      sync: 'Sync failed: git fetch failed',
      syncDetail: undefined,
      buildsOff: undefined,
      isolation: undefined,
      building: false,
    });
  });

  it('says the sync has not happened when there is no time and no error', () => {
    expect(
      statusViewOf({ lastSync: null, syncError: null }, en, UTC).sync,
    ).toBe('Not synced yet');
  });

  it('leaves out a part the answer does not carry, and does not show the saved count, which the saved changes chip shows', () => {
    expect(statusViewOf({ changesetSize: null }, en, UTC)).toStrictEqual({
      build: undefined,
      sync: undefined,
      syncDetail: undefined,
      buildsOff: undefined,
      isolation: undefined,
      building: false,
    });
    expect(statusViewOf({ changesetSize: 2 }, en, UTC)).toStrictEqual(
      statusViewOf({}, en, UTC),
    );
  });

  it('shows an auto mode that has not decided yet as checking', () => {
    expect(
      statusViewOf({ renderMode: 'auto (checking)' }, en, UTC).isolation,
    ).toBe('Preview mode: auto, checking');
  });

  it('gives the full sync time, with seconds, to the tooltip and Details, and the builds turned off to Details', () => {
    expect(
      statusViewOf(
        {
          lastSync: '2026-12-06T10:05:09Z',
          build: { state: 'off', error: null, failedCommit: null },
        },
        en,
        UTC,
      ),
    ).toMatchObject({
      sync: 'Synced 10:05',
      syncDetail: 'Synced 10:05:09',
      buildsOff: 'Builds are off',
    });
  });

  it('gives no full sync time while the last sync failed or never happened', () => {
    expect(
      statusViewOf(
        { lastSync: '2026-12-06T10:05:09Z', syncError: 'boom' },
        en,
        UTC,
      ).syncDetail,
    ).toBeUndefined();
    expect(
      statusViewOf({ lastSync: null }, en, UTC).syncDetail,
    ).toBeUndefined();
  });

  it('shows the building build state', () => {
    expect(
      statusViewOf(
        { build: { state: 'building', error: null, failedCommit: null } },
        en,
        UTC,
      ).build,
    ).toBe('Building the site');
  });
});
