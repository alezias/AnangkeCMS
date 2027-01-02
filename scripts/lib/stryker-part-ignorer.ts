// A Stryker ignore plugin that gives one part of a divided run its share of a long file.
//
// Every part mutates the whole file, and leaves out each node that lies wholly outside its lines. A node that crosses the
// first or last line of a share is kept by each part it touches, so its mutant is made and run in more than one part, and
// none is lost. Cutting the file with `--mutate file:from-to` would lose it: Stryker makes a mutant only when the whole
// node is inside the range. A mutant that is left out is listed in the report as ignored, and runs nothing.

/** The reason an ignored mutant has when it is left to another part. Such an entry is no result of the mutant. */
export const DIVISION_REASON = 'Left to another part of the run';

/** The variable that gives the plugin the lines of its part, as JSON. */
export const PART_LINES_VARIABLE = 'AVC_PART_LINES';

const NAME = 'part-lines';

/** For each divided file of the part, its ranges of lines: counted from 1, both included. */
export type PartLines = Readonly<
  Record<string, readonly (readonly [number, number])[]>
>;

/** What the plugin reads of a babel node path. The file's name is on the traversal's hub: the instrumenter's parser leaves
 *  `loc.filename` unset. */
export interface NodeAt {
  readonly node: {
    readonly loc?: {
      readonly start: { readonly line: number };
      readonly end: { readonly line: number };
    } | null;
  };
  readonly hub?: {
    readonly file?: { readonly opts?: { readonly filename?: string | null } };
  };
}

function isRange(value: unknown): value is [number, number] {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    Number.isInteger(value[0]) &&
    Number.isInteger(value[1]) &&
    value[0] >= 1 &&
    value[1] >= value[0]
  );
}

/** Reads the lines of a part. Throws on anything else, so that a part without them fails and does not run all or
 *  nothing. */
export function readPartLines(value: string | undefined): PartLines {
  if (value === undefined)
    throw new Error(
      `${PART_LINES_VARIABLE} is not set: no lines for this part`,
    );
  const read: unknown = JSON.parse(value);
  if (typeof read !== 'object' || read === null || Array.isArray(read))
    throw new Error(`${PART_LINES_VARIABLE} is not a table of files`);
  const entries = Object.entries(read);
  if (entries.length === 0)
    throw new Error(`${PART_LINES_VARIABLE} names no file`);
  return Object.fromEntries(
    entries.map(([file, ranges]) => {
      if (
        !Array.isArray(ranges) ||
        ranges.length === 0 ||
        !ranges.every(isRange)
      )
        throw new Error(
          `${PART_LINES_VARIABLE} has no line ranges for ${file}`,
        );
      return [file, ranges];
    }),
  );
}

/** The ignorer for the lines that `read` gives. `read` is called at the first node, as the module is also loaded by
 *  processes that instrument nothing. */
export function partIgnorer(read: () => PartLines): {
  shouldIgnore(path: NodeAt): string | undefined;
} {
  let lines: [string, PartLines[string]][] | undefined;
  return {
    shouldIgnore({ node, hub }) {
      lines ??= Object.entries(read());
      const { loc } = node;
      if (!loc) return undefined;
      const filename = hub?.file?.opts?.filename;
      // Without it every file would be mutated whole.
      if (!filename)
        throw new Error('the instrumenter does not name the file of a node');
      const name = filename.replaceAll('\\', '/');
      const ranges = lines.find(
        ([file]) => name === file || name.endsWith(`/${file}`),
      )?.[1];
      // A file that is not divided is mutated whole.
      if (ranges === undefined) return undefined;
      const outside = ranges.every(
        ([from, to]) => loc.end.line < from || loc.start.line > to,
      );
      return outside ? DIVISION_REASON : undefined;
    },
  };
}

/** The text of a config that is `config` (a file beside it) with the plugin. */
export function configWithPart(config: string): string {
  return [
    `import base from './${config}';`,
    'export default {',
    '  ...base,',
    "  appendPlugins: ['./scripts/lib/stryker-part-ignorer.ts'],",
    `  ignorers: ['${NAME}'],`,
    '};',
    '',
  ].join('\n');
}

/** What Stryker loads: the plugin, with the lines from the environment. */
export const strykerPlugins = [
  {
    kind: 'Ignore',
    name: NAME,
    value: partIgnorer(() => readPartLines(process.env[PART_LINES_VARIABLE])),
  },
];
