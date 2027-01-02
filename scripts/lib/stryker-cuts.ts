// Where a source file can be divided into line ranges that together have exactly its mutants.
//
// Stryker (`--mutate file:from-to`) makes a mutant only when the whole node it changes lies inside one range
// (`locationIncluded` in the instrumenter's babel transformer). A node that a cut goes through, such as the body of a large
// function, has a mutant that no range makes, and nothing says so. So a file is cut only between two lines that no mutant
// crosses. A file that is mostly one function has no such place.

/** The first and last line of the node a mutant changes, counted from 0. */
export interface Span {
  readonly start: number;
  readonly end: number;
}

/** Lines of a file, counted from 1, both included, and the number of mutants wholly inside them. */
export interface Block {
  readonly from: number;
  readonly to: number;
  readonly mutants: number;
}

export function lineCountOf(source: string): number {
  return source.split('\n').length - (source.endsWith('\n') ? 1 : 0);
}

/** The smallest ranges that a file with these mutants can be cut into. Each has a mutant, and together they are every line
 *  from 1 to `lines`. Empty for a file with no mutant. */
export function cutBlocks(spans: readonly Span[], lines: number): Block[] {
  const blocks: Block[] = [];
  let from = 1;
  let end = -1;
  let mutants = 0;
  for (const span of [...spans].sort((a, b) => a.start - b.start)) {
    // Line `span.start` counted from 1 is the line before the one this mutant starts on.
    if (mutants > 0 && span.start > end) {
      blocks.push({ from, to: span.start, mutants });
      from = span.start + 1;
      mutants = 0;
    }
    end = Math.max(end, span.end);
    mutants += 1;
  }
  if (mutants > 0) blocks.push({ from, to: lines, mutants });
  return blocks;
}

/** The spans of the mutants Stryker would make of a file, or of the given line ranges of it. Nothing is run. The
 *  instrumenter is loaded here and not at the top, as the jobs that only read reports have no packages installed. */
export async function mutantSpans(
  name: string,
  content: string,
  ranges?: readonly { readonly from: number; readonly to: number }[],
): Promise<Span[]> {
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
  // As Stryker reads `file:from-to`: lines from 0, every column of the last line.
  const mutate =
    ranges?.map(({ from, to }) => ({
      start: { line: from - 1, column: 0 },
      end: { line: to - 1, column: Number.MAX_SAFE_INTEGER },
    })) ?? true;
  const { mutants } = await instrumenter.instrument(
    [{ name, content, mutate }],
    { plugins: null, excludedMutations: [], ignorers: [] },
  );
  return mutants.map(({ location }) => ({
    start: location.start.line,
    end: location.end.line,
  }));
}
