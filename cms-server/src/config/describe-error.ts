// The plain text of a failed start or check, so the server and doctor print a config error the same way.
import { ZodError } from 'zod';

/** The text a failed start prints: each problem of the config on its own line, otherwise the error's message. */
export function describeError(error: unknown): string {
  if (error instanceof ZodError) {
    return error.issues
      .map((issue) =>
        issue.path.length === 0
          ? issue.message
          : `${issue.path.join('.')}: ${issue.message}`,
      )
      .join('\n');
  }
  if (error instanceof Error) return error.message;
  return String(error);
}
