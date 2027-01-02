// The mutants of a long file, and the lines that divide it into equal shares of them. Each part of a run then mutates the
// whole file and leaves out what lies outside its lines (stryker-part-ignorer.ts).

/** A mutant as a Stryker JSON report names it: lines and columns from 1. */
export interface Mutant {
  readonly mutatorName: string;
  readonly replacement: string;
  readonly location: {
    readonly start: { readonly line: number; readonly column: number };
    readonly end: { readonly line: number; readonly column: number };
  };
}

/** Lines of a file, counted from 1, both included, and the number of mutants that a part with them runs. */
export interface Block {
  readonly from: number;
  readonly to: number;
  readonly mutants: number;
}

export function lineCountOf(source: string): number {
  return source.split('\n').length - (source.endsWith('\n') ? 1 : 0);
}

/** `count` blocks that together are every line from 1 to `lines`, with about as many mutants starting in each. Fewer when
 *  many mutants start on one line. A mutant that crosses from one block into the next counts in both. Empty for a file
 *  with no mutant. */
export function shareLines(
  mutants: readonly Mutant[],
  lines: number,
  count: number,
): Block[] {
  const starts = mutants
    .map(({ location }) => location.start.line)
    .sort((a, b) => a - b);
  const first = starts[0];
  if (first === undefined) return [];
  const cuts = new Set<number>([1]);
  for (let share = 1; share < count; share += 1) {
    const line = starts[Math.floor((share * starts.length) / count)] ?? first;
    // A cut before the first mutant would leave a block with none.
    if (line > first) cuts.add(line);
  }
  const froms = [...cuts];
  return froms.map((from, index) => {
    const to = (froms[index + 1] ?? lines + 1) - 1;
    return {
      from,
      to,
      mutants: mutants.filter(
        ({ location }) =>
          location.start.line <= to && location.end.line >= from,
      ).length,
    };
  });
}

/** The mutants Stryker makes of a file, in its order. Nothing is run. With `ignorers`, each one they leave out is listed
 *  with its reason. The instrumenter is loaded here and not at the top, as the jobs that only read reports have no packages
 *  installed. */
export async function mutantsOf(
  name: string,
  content: string,
  ignorers: readonly {
    shouldIgnore(path: never): string | undefined;
  }[] = [],
): Promise<(Mutant & { readonly statusReason: string | undefined })[]> {
  const { Instrumenter } = await import('@stryker-mutator/instrumenter');
  const silent = (): void => {};
  const off = (): boolean => false;
  const instrumenter = new Instrumenter({
    isTraceEnabled: off,
    isDebugEnabled: off,
    isInfoEnabled: off,
    isWarnEnabled: off,
    isErrorEnabled: off,
    isFatalEnabled: off,
    trace: silent,
    debug: silent,
    info: silent,
    warn: silent,
    error: silent,
    fatal: silent,
  });
  const { mutants } = await instrumenter.instrument(
    [{ name, content, mutate: true }],
    { plugins: null, excludedMutations: [], ignorers: [...ignorers] },
  );
  return mutants.map(
    ({ mutatorName, replacement, location, statusReason }) => ({
      mutatorName,
      replacement: replacement ?? '',
      location: {
        start: {
          line: location.start.line + 1,
          column: location.start.column + 1,
        },
        end: { line: location.end.line + 1, column: location.end.column + 1 },
      },
      statusReason,
    }),
  );
}
