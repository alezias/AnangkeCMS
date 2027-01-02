import { describe, expect, it } from 'vitest';
import { lineCountOf, mutantsOf, shareLines } from './stryker-cuts.ts';
import { joinMutants, type PartResult } from './stryker-join.ts';
import {
  configWithPart,
  DIVISION_REASON,
  type PartLines,
  partIgnorer,
  readPartLines,
  strykerPlugins,
} from './stryker-part-ignorer.ts';

const FILE = 'cms-server/src/http/app.ts';

// The shape of the files that take longest: one function around everything, with statements that hold callbacks.
const SOURCE = [
  'export function createApp(app: App, names: string[]): App {',
  '  app.use((c, next) => {',
  '    if (c.ok && names.length > 0) {',
  '      return next();',
  '    }',
  "    return c.text('no', 403);",
  '  });',
  "  app.get('/a', (c) => {",
  '    log(c);',
  '    return c.json({ a: 1 });',
  '  });',
  "  app.get('/b', (c) => {",
  '    const name = c.name ?? names[0];',
  "    return name ? c.text(name) : c.text('none');",
  '  });',
  '  return app;',
  '}',
  '',
].join('\n');

const linesOf = (
  ranges: readonly (readonly [number, number])[],
): PartLines => ({
  [FILE]: ranges,
});

// What the part with these lines would list, every mutant it runs as detected.
async function partOf(
  part: number,
  source: string,
  from: number,
  to: number,
): Promise<PartResult> {
  const made = await mutantsOf(`/work/${FILE}`, source, [
    partIgnorer(() => linesOf([[from, to]])),
  ]);
  return {
    part,
    ranges: [{ from, to }],
    mutants: made.map((mutant) =>
      mutant.statusReason === undefined
        ? { ...mutant, status: 'Killed' }
        : {
            ...mutant,
            status: 'Ignored',
            statusReason: mutant.statusReason,
          },
    ),
  };
}

// Divides `source` into `count` shares, as the plan and the parts do, and joins them.
async function divide(source: string, count: number) {
  const whole = await mutantsOf(`/work/${FILE}`, source);
  const shares = shareLines(whole, lineCountOf(source), count);
  const parts = await Promise.all(
    shares.map(({ from, to }, index) => partOf(index + 1, source, from, to)),
  );
  return { whole, shares, parts, joined: joinMutants(FILE, whole, parts) };
}

// The instrumenter takes some seconds to load.
describe('a file divided by the plugin', { timeout: 60_000 }, () => {
  it.each([2, 3, 4])(
    'has in %i shares every mutant of the whole file, those a cut goes through too',
    async (count) => {
      const { whole, shares, parts, joined } = await divide(SOURCE, count);
      expect(shares).toHaveLength(count);
      expect(joined.failures).toEqual([]);
      const made = whole.filter(
        (mutant) => mutant.statusReason === undefined,
      ).length;
      expect(joined.counts).toEqual({ detected: made, valid: made });
      // Each part leaves something out.
      for (const { mutants } of parts)
        expect(
          mutants.filter((mutant) => mutant.statusReason === DIVISION_REASON)
            .length,
        ).toBeGreaterThan(0);
    },
  );

  it('runs the body of the function in every part, as it goes through every cut', async () => {
    const { parts } = await divide(SOURCE, 3);
    for (const { mutants } of parts)
      expect(
        mutants.find(
          (mutant) =>
            mutant.mutatorName === 'BlockStatement' &&
            mutant.location.start.line === 1,
        ),
      ).toMatchObject({ status: 'Killed' });
  });

  it('leaves a mutant that a Stryker comment disables as it is, in every part', async () => {
    const source = SOURCE.replace(
      "    return c.text('no', 403);",
      "    // Stryker disable next-line all\n    return c.text('no', 403);",
    );
    const { whole, parts, joined } = await divide(source, 3);
    const disabled = whole.filter(
      (mutant) => mutant.statusReason !== undefined,
    );
    expect(disabled.length).toBeGreaterThan(0);
    for (const { mutants } of parts)
      expect(
        mutants.filter(
          (mutant) =>
            mutant.status === 'Ignored' &&
            mutant.statusReason !== DIVISION_REASON,
        ).length,
      ).toBeGreaterThanOrEqual(disabled.length);
    expect(joined.failures).toEqual([]);
    expect(joined.counts.valid).toBe(whole.length - disabled.length);
  });

  it('mutates a file that it has no lines for whole', async () => {
    const made = await mutantsOf('/work/cms-server/src/run.ts', SOURCE, [
      partIgnorer(() => linesOf([[1, 1]])),
    ]);
    expect(made.filter((mutant) => mutant.statusReason !== undefined)).toEqual(
      [],
    );
  });
});

describe('partIgnorer', () => {
  const at = (start: number, end: number, filename = `C:\\work\\${FILE}`) => ({
    node: { loc: { start: { line: start }, end: { line: end } } },
    hub: { file: { opts: { filename } } },
  });

  it.each([
    [1, 9, true],
    [1, 10, false],
    [10, 20, false],
    [15, 16, false],
    [20, 30, false],
    [21, 30, true],
    [5, 30, false],
  ])(
    'leaves out lines %i to %i of a share of 10 to 20: %s',
    (start, end, out) => {
      const ignorer = partIgnorer(() => linesOf([[10, 20]]));
      expect(ignorer.shouldIgnore(at(start, end))).toBe(
        out ? DIVISION_REASON : undefined,
      );
    },
  );

  it('keeps a node that touches one of two ranges', () => {
    const ignorer = partIgnorer(() =>
      linesOf([
        [1, 5],
        [20, 30],
      ]),
    );
    expect(ignorer.shouldIgnore(at(25, 26))).toBeUndefined();
    expect(ignorer.shouldIgnore(at(8, 12))).toBe(DIVISION_REASON);
  });

  it('knows a file by its whole path, not by a name that ends like it', () => {
    const ignorer = partIgnorer(() => ({ 'src/app.ts': [[1, 1]] }));
    expect(
      ignorer.shouldIgnore(at(5, 5, '/w/other-src/app.ts')),
    ).toBeUndefined();
    expect(ignorer.shouldIgnore(at(5, 5, 'src/app.ts'))).toBe(DIVISION_REASON);
    expect(ignorer.shouldIgnore({ node: {} })).toBeUndefined();
  });

  it('fails for a node whose file it cannot tell, and does not mutate all of it', () => {
    const ignorer = partIgnorer(() => linesOf([[10, 20]]));
    const { node } = at(1, 2);
    expect(() => ignorer.shouldIgnore({ node })).toThrow(
      'does not name the file',
    );
  });

  it('is what Stryker loads, and fails without lines', () => {
    expect(strykerPlugins.map(({ kind, name }) => [kind, name])).toEqual([
      ['Ignore', 'part-lines'],
    ]);
    expect(() => strykerPlugins[0]?.value.shouldIgnore(at(1, 1))).toThrow(
      'AVC_PART_LINES is not set',
    );
  });
});

describe('readPartLines', () => {
  it('reads the ranges of each file', () => {
    expect(readPartLines('{"a.ts":[[1,5],[9,9]]}')).toEqual({
      'a.ts': [
        [1, 5],
        [9, 9],
      ],
    });
  });

  it.each([
    undefined,
    '',
    'x',
    'null',
    '[]',
    '{}',
    '{"a.ts":[]}',
    '{"a.ts":"1-5"}',
    '{"a.ts":[[5]]}',
    '{"a.ts":[[0,5]]}',
    '{"a.ts":[[5,4]]}',
    '{"a.ts":[[1,2.5]]}',
    '{"a.ts":[["1","5"]]}',
  ])('refuses %j', (value) => {
    expect(() => readPartLines(value)).toThrow();
  });
});

describe('configWithPart', () => {
  it('is the config of the group with the plugin', () => {
    expect(configWithPart('stryker.cms-server.config.mjs')).toBe(
      [
        "import base from './stryker.cms-server.config.mjs';",
        'export default {',
        '  ...base,',
        "  appendPlugins: ['./scripts/lib/stryker-part-ignorer.ts'],",
        "  ignorers: ['part-lines'],",
        '};',
        '',
      ].join('\n'),
    );
  });
});
