// The `[timing]` lines of the preview node: one per step of a render worker (spawn, load, warm, render) and of the node's
// start (bundle). They show whether a fresh render lands on a worker that is loaded but not warm. They are written only when
// the dev switch is on: PREVIEW_DEV=1, the variable that adds the dev routes at build time. A line is `[timing] <step> <ms>ms`,
// then `name=value` for each field that has a value. Memory is in whole megabytes.

/** Where the lines go: the node's stderr, which cms-server forwards to its log. */
export type TimingSink = (line: string) => void;

/** The fields of a line. A field whose value is undefined is left out. */
export type TimingFields = Readonly<
  Record<string, string | number | undefined>
>;

/** True when the dev switch is on: PREVIEW_DEV is exactly 1. */
export function timingEnabled(env: NodeJS.ProcessEnv): boolean {
  return env.PREVIEW_DEV === '1';
}

/** One line: the step and its time in ms, then the fields that have a value, in the order given. */
export function timingLine(
  step: string,
  ms: number,
  fields: TimingFields,
): string {
  const parts = Object.entries(fields).flatMap(([name, value]) =>
    value === undefined ? [] : [`${name}=${value}`],
  );
  return [`[timing] ${step} ${ms}ms`, ...parts].join(' ');
}

/** Bytes as whole megabytes. */
export function megabytes(bytes: number): number {
  return Math.round(bytes / 1_048_576);
}

/** What `read` returns, or undefined when it throws: a timing figure that cannot be read is left out, never a failure. */
export function timingFigure<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

/** Writes the line that `line` builds. A throw from building it or from the sink is dropped: a timing line never changes the
 *  step it describes, so the step's result or error is the one its own code gave. */
export function emitTiming(sink: TimingSink, line: () => string): void {
  try {
    sink(line());
  } catch {
    // The line is lost; the step it describes is not.
  }
}
