import { describe, expect, it } from 'vitest';
import { isHidden, visibilityOf, visibilityValue } from './visibility.ts';

/** A collection entry whose schema declares these top-level properties. */
function entryOf(
  properties: Record<string, unknown>,
  extra: Record<string, unknown> = {},
  required: string[] = [],
) {
  return { schema: { type: 'object', properties, required }, ...extra };
}

const flag = { type: 'boolean' };
const plain = {
  field: 'draft',
  hiddenWhen: true,
  always: false,
  hiddenIfMissing: false,
  writeOnCreate: false,
};

describe('visibilityOf', () => {
  it('recognises a top-level boolean draft by convention', () => {
    expect(visibilityOf(entryOf({ draft: flag }))).toStrictEqual(plain);
  });

  it('recognises a nullable boolean', () => {
    const nullable = { anyOf: [flag, { type: 'null' }] };
    expect(visibilityOf(entryOf({ draft: nullable }))).toStrictEqual(plain);
  });

  it.each([
    ['a string', { type: 'string' }],
    ['a literal', { type: 'boolean', const: false }],
    ['a union with a string', { anyOf: [flag, { type: 'string' }] }],
    ['no schema node', true],
  ])('does not recognise a draft that is %s', (_name, node) => {
    expect(visibilityOf(entryOf({ draft: node }))).toBeUndefined();
  });

  it('does not recognise a draft inside a group or a block', () => {
    const inner = { type: 'object', properties: { draft: flag } };
    expect(
      visibilityOf(
        entryOf({ seo: inner, blocks: { type: 'array', items: inner } }),
      ),
    ).toBeUndefined();
  });

  it.each([undefined, null, 'x', {}, { schema: {} }])(
    'has no rule for the entry %j',
    (entry) => {
      expect(visibilityOf(entry)).toBeUndefined();
    },
  );

  it('has no rule for a draft hidden from the form, unless the config names it', () => {
    const off = { ...flag, ui: { hidden: true } };
    const nullable = { anyOf: [off, { type: 'null' }] };
    for (const draft of [off, nullable]) {
      expect(visibilityOf(entryOf({ draft }))).toBeUndefined();
      expect(visibilityOf(entryOf({ draft }, { fixed: true }))).toBeUndefined();
      const named = { field: 'draft', hiddenWhen: true };
      expect(
        visibilityOf(entryOf({ draft }, { visibility: named })),
      ).toStrictEqual(plain);
    }
  });

  it('has no rule for a read-only collection', () => {
    expect(
      visibilityOf(entryOf({ draft: flag }, { readOnly: true })),
    ).toBeUndefined();
  });

  it('has no rule when the config turns the convention off', () => {
    expect(
      visibilityOf(entryOf({ draft: flag }, { visibility: 'none' })),
    ).toBeUndefined();
  });

  it('reads the field and the sense the config names', () => {
    const entry = entryOf(
      { live: flag, draft: flag },
      { visibility: { field: 'live', hiddenWhen: false } },
    );
    expect(visibilityOf(entry)).toStrictEqual({
      ...plain,
      field: 'live',
      hiddenWhen: false,
    });
  });

  it.each(['missing', '__proto__', 'constructor'])(
    'has no rule for a configured field %s the schema does not declare',
    (field) => {
      const entry = entryOf(
        { draft: flag },
        { visibility: { field, hiddenWhen: true } },
      );
      expect(visibilityOf(entry)).toBeUndefined();
    },
  );

  it("is always shown when the config says 'always', with the field or without it", () => {
    for (const properties of [{ draft: flag }, {}]) {
      expect(
        visibilityOf(entryOf(properties, { visibility: 'always' })),
      ).toStrictEqual({ ...plain, always: true });
    }
  });

  it('is always shown when the collection is fixed and has the field', () => {
    expect(
      visibilityOf(entryOf({ draft: flag }, { fixed: true })),
    ).toStrictEqual({ ...plain, always: true });
  });

  it('has no rule for a fixed collection without the field', () => {
    expect(visibilityOf(entryOf({}, { fixed: true }))).toBeUndefined();
  });

  it('lets a configured field win over fixed', () => {
    const entry = entryOf(
      { draft: flag },
      { fixed: true, visibility: { field: 'draft', hiddenWhen: true } },
    );
    expect(visibilityOf(entry)).toStrictEqual(plain);
  });

  it('needs the field written on create only when required with no default', () => {
    expect(
      visibilityOf(entryOf({ draft: flag }, {}, ['draft']))?.writeOnCreate,
    ).toBe(true);
    expect(visibilityOf(entryOf({ draft: flag }))?.writeOnCreate).toBe(false);
    expect(
      visibilityOf(
        entryOf({ draft: { ...flag, default: false } }, {}, ['draft']),
      )?.writeOnCreate,
    ).toBe(false);
  });

  it('reads a missing value as hidden only when the default hides', () => {
    const hides = entryOf({ draft: { ...flag, default: true } });
    expect(visibilityOf(hides)?.hiddenIfMissing).toBe(true);
    expect(visibilityOf({ ...hides, fixed: true })?.hiddenIfMissing).toBe(
      false,
    );
    expect(
      visibilityOf(entryOf({ draft: { ...flag, default: false } }))
        ?.hiddenIfMissing,
    ).toBe(false);
  });

  it('looks in the branch of a root union that the data names, or in any without data', () => {
    const branch = (type: string, properties: Record<string, unknown>) => ({
      type: 'object',
      properties: { kind: { const: type }, ...properties },
    });
    const entry = {
      schema: {
        cmsDiscriminator: 'kind',
        oneOf: [branch('page', {}), branch('post', { draft: flag })],
      },
    };
    expect(visibilityOf(entry)).toStrictEqual(plain);
    expect(visibilityOf(entry, { kind: 'post' })).toStrictEqual(plain);
    expect(visibilityOf(entry, { kind: 'page' })).toBeUndefined();
    expect(visibilityOf(entry, {})).toBeUndefined();
  });
});

describe('isHidden', () => {
  it('compares the value with the hiding one, in both senses', () => {
    expect(isHidden(plain, { draft: true })).toBe(true);
    expect(isHidden(plain, { draft: false })).toBe(false);
    const live = { ...plain, field: 'live', hiddenWhen: false };
    expect(isHidden(live, { live: false })).toBe(true);
    expect(isHidden(live, { live: true })).toBe(false);
  });

  it.each([{}, undefined, { draft: 'true' }, { draft: null }])(
    'reads %j as a missing value',
    (data) => {
      expect(isHidden(plain, data)).toBe(false);
      expect(isHidden({ ...plain, hiddenIfMissing: true }, data)).toBe(true);
    },
  );

  it('never hides a document that is always shown', () => {
    expect(isHidden({ ...plain, always: true }, { draft: true })).toBe(false);
  });
});

describe('visibilityValue', () => {
  it('is the value that shows, or hides, in both senses', () => {
    expect(visibilityValue(plain, true)).toBe(false);
    expect(visibilityValue(plain, false)).toBe(true);
    expect(visibilityValue({ ...plain, hiddenWhen: false }, true)).toBe(true);
    expect(visibilityValue({ ...plain, hiddenWhen: false }, false)).toBe(false);
  });
});
