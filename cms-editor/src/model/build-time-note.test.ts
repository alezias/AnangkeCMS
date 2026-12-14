// The build-time note agrees with what the form can write and Save detects (WORKPLAN 3.10d): each case edits the document
// with the editor's own setPath, then asks the server's `touches` whether a save would start the update the note promises.
// Tests may import the server's pure save rule; the editor itself never does.
import { fieldTree } from 'cms-contract';
import { describe, expect, it } from 'vitest';
import { touches } from '../../../cms-server/src/save/rebuild.ts';
import { branchOf } from '../ui/fields/union.ts';
import { setPath } from './paths.ts';

const KEY = 'data:src/config/config.json';

/** The note of a json document with these build-time fields. */
function noteOf(
  entry: unknown,
  value: unknown,
  fields: readonly string[],
): string | undefined {
  return fieldTree({
    document: { format: 'json', buildTimeFields: fields },
    entry,
    value,
  }).note;
}

/** Whether a save of `draft`, compared with `stored`, asks for a rebuild after `path` is set to `next`. */
function rebuildsFrom(
  stored: unknown,
  draft: unknown,
  path: readonly (string | number)[],
  next: unknown,
  fields: readonly string[],
): boolean {
  const after = setPath(draft, path, next);
  return touches(
    { document: KEY, deleted: false, data: after },
    [...fields],
    new Map([[KEY, stored]]),
  );
}

/** Whether a save of `value` with `path` set to `next` asks for a rebuild. */
function rebuildsAfter(
  value: unknown,
  path: readonly (string | number)[],
  next: unknown,
  fields: readonly string[],
): boolean {
  return rebuildsFrom(value, value, path, next, fields);
}

describe('the build-time note and a real edit (3.10d)', () => {
  it('notes a field inside a missing optional group, which the form creates', () => {
    const schema = {
      type: 'object',
      properties: {
        settings: {
          type: 'object',
          properties: { title: { type: 'string' } },
        },
      },
    };
    expect(noteOf({ schema }, {}, ['settings.title'])).toBe('some');
    expect(
      rebuildsAfter({}, ['settings', 'title'], 'x', ['settings.title']),
    ).toBe(true);
  });

  it('notes an absent leaf under a present group', () => {
    const schema = {
      type: 'object',
      properties: {
        settings: {
          type: 'object',
          properties: { title: { type: 'string' } },
        },
      },
    };
    expect(noteOf({ schema }, { settings: {} }, ['settings.title'])).toBe(
      'some',
    );
    expect(
      rebuildsAfter({ settings: {} }, ['settings', 'title'], 'x', [
        'settings.title',
      ]),
    ).toBe(true);
  });

  it('notes a visible required leaf with no value', () => {
    const schema = {
      type: 'object',
      required: ['title'],
      properties: { title: { type: 'string' } },
    };
    expect(noteOf({ schema }, {}, ['title'])).toBe('some');
    expect(rebuildsAfter({}, ['title'], 'x', ['title'])).toBe(true);
  });

  it('gives no note for a refused key, which the editor cannot write', () => {
    const schema = {
      type: 'object',
      properties: { constructor: { type: 'string' } },
    };
    expect(noteOf({ schema }, {}, ['constructor'])).toBeUndefined();
    expect(() => setPath({}, ['constructor'], 'x')).toThrow(
      'refused path key "constructor"',
    );
    expect(
      touches(
        { document: KEY, deleted: false, data: {} },
        ['constructor'],
        new Map([[KEY, {}]]),
      ),
    ).toBe(false);
  });

  it('gives no note for a field under a hidden group, which the form does not show', () => {
    const schema = {
      type: 'object',
      properties: {
        settings: {
          type: 'object',
          ui: { hidden: true },
          properties: { title: { type: 'string' } },
        },
      },
    };
    const tree = fieldTree({
      document: { format: 'json', buildTimeFields: ['settings.title'] },
      entry: { schema },
      value: {},
    });
    expect(tree.note).toBeUndefined();
    expect(tree.fields[0]?.hidden).toBe(true);
  });

  it('notes and detects a map key that looks like an index', () => {
    const schema = {
      type: 'object',
      properties: {
        settings: {
          type: 'object',
          properties: {
            '0': {
              type: 'object',
              properties: { title: { type: 'string' } },
            },
          },
        },
      },
    };
    const value = { settings: { '0': {} } };
    expect(noteOf({ schema }, value, ['settings.0.title'])).toBe('some');
    expect(
      rebuildsAfter(value, ['settings', '0', 'title'], 'x', [
        'settings.0.title',
      ]),
    ).toBe(true);
  });

  it('notes a child of the active union branch, and adding it counts', () => {
    const schema = {
      type: 'object',
      properties: {
        choice: {
          oneOf: [
            {
              type: 'object',
              properties: {
                kind: { const: 'a' },
                title: { type: 'string' },
              },
            },
          ],
          cmsDiscriminator: 'kind',
        },
      },
    };
    const value = { choice: { kind: 'a' } };
    expect(noteOf({ schema }, value, ['choice.title'])).toBe('some');
    expect(
      rebuildsAfter(value, ['choice', 'title'], 'x', ['choice.title']),
    ).toBe(true);
  });

  it('selects the branch the form shows, and adding its field counts', () => {
    // The Reviewer's repro: the saved branch names no branch, the draft shows branch a, whose Title the form offers.
    const schema = {
      type: 'object',
      properties: {
        choice: {
          oneOf: [
            {
              type: 'object',
              properties: {
                kind: { const: 'a' },
                title: { type: 'string' },
              },
            },
            {
              type: 'object',
              properties: { kind: { const: 'b' }, count: { type: 'number' } },
            },
          ],
          cmsDiscriminator: 'kind',
        },
      },
    };
    const stored = { choice: { kind: 'legacy' } };
    const draft = { choice: { kind: 'a' } };
    const tree = fieldTree({
      document: { format: 'json', buildTimeFields: ['choice.title'] },
      entry: { schema },
      value: draft,
      saveValue: stored,
      shown: draft,
    });
    expect(tree.note).toBe('some');
    const [choice] = tree.fields;
    if (choice?.kind !== 'union') throw new Error('the tree has no union');
    // The form's own branch selection, over the draft it shows.
    const branch = branchOf(choice, draft.choice);
    expect(branch?.type).toBe('a');
    expect(branch?.fields.map((field) => field.key)).toStrictEqual([
      'kind',
      'title',
    ]);
    expect(
      rebuildsFrom(stored, draft, ['choice', 'title'], 'x', ['choice.title']),
    ).toBe(true);
  });

  it('documents the limit: a key added inside a JSON control counts without the note', () => {
    // The JSON control writes a whole object, so the form can add this key and Save counts the change, while the note
    // stays away: it is advisory, and the save still starts the update (3.10d).
    const schema = {
      type: 'object',
      properties: { settings: { type: 'object' } },
    };
    const value = { settings: {} };
    expect(noteOf({ schema }, value, ['settings.title'])).toBeUndefined();
    expect(
      rebuildsAfter(value, ['settings', 'title'], 'x', ['settings.title']),
    ).toBe(true);
  });

  it('notes an item path at its list, and a row added, edited or removed counts', () => {
    const schema = {
      type: 'object',
      properties: {
        blocks: {
          type: 'array',
          items: { type: 'object', properties: { title: { type: 'string' } } },
        },
      },
    };
    const stored = { blocks: [{ title: 'a' }] };
    expect(noteOf({ schema }, stored, ['blocks[].title'])).toBe('some');
    // A row added, a row edited and a row removed are all changes to the list Save reads.
    expect(
      rebuildsAfter(stored, ['blocks', 1, 'title'], 'b', ['blocks[].title']),
    ).toBe(true);
    expect(
      rebuildsFrom(
        stored,
        { blocks: [{ title: 'b' }] },
        ['blocks', 0, 'title'],
        'b',
        ['blocks[].title'],
      ),
    ).toBe(true);
    expect(
      rebuildsFrom(stored, stored, ['blocks'], [], ['blocks[].title']),
    ).toBe(true);
  });

  it('notes a listed empty-string key, and adding it counts', () => {
    // The empty path is an own key named '', which the form shows as a field; a leading `[]` would read the whole value.
    const schema = {
      type: 'object',
      properties: { '': { type: 'string' } },
    };
    const value = {};
    expect(noteOf({ schema }, value, [''])).toBe('some');
    expect(rebuildsAfter(value, [''], 'x', [''])).toBe(true);
  });

  it('gives no note for a numeric step, and a row edit does not count for it', () => {
    // The documented dotted-key/array limit: the list is read, but `blocks.0.title` walks into the array and finds nothing.
    const schema = {
      type: 'object',
      properties: {
        blocks: {
          type: 'array',
          items: { type: 'object', properties: { title: { type: 'string' } } },
        },
      },
    };
    const value = { blocks: [{ title: 'a' }] };
    expect(noteOf({ schema }, value, ['blocks.0.title'])).toBeUndefined();
    expect(
      rebuildsFrom(value, value, ['blocks', 0, 'title'], 'b', [
        'blocks.0.title',
      ]),
    ).toBe(false);
  });
});
