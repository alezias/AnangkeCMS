// One run of the site report over a built bundle: read it, observe it, print, and draft the settings file when asked.
import type { WorkerHandle } from '../pool/pool.ts';
import { readBundle } from './bundle.ts';
import { draftSettings, writeDraft } from './draft.ts';
import { formatReport } from './format.ts';
import { observe } from './observe.ts';
import { siteReport } from './report.ts';

export interface RunOptions {
  bundleDir: string;
  /** The site folder of the developer's own checkout, to write anangke.json into. */
  draftFolder?: string | undefined;
  /** Fail on a name in the settings file that matches nothing. */
  strict?: boolean | undefined;
  createWorker(): WorkerHandle;
}

export interface RunResult {
  lines: string[];
  exitCode: 0 | 1;
}

export async function runReport({
  bundleDir,
  draftFolder,
  strict = false,
  createWorker,
}: RunOptions): Promise<RunResult> {
  const facts = readBundle(bundleDir);
  const observed = await observe({
    routes: facts.routes,
    base: facts.base,
    createWorker,
  });
  const report = siteReport(facts, observed);
  const lines = formatReport(report);
  const draft = draftSettings(facts, observed);
  if (draft.guesses.length > 0)
    lines.push(
      '',
      'Guesses, not written to any file',
      ...draft.guesses.map((guess) => `  ${guess}`),
    );
  if (draftFolder !== undefined)
    lines.push('', ...writeDraft(draftFolder, draft));
  const failed = strict && report.unmatched.length > 0;
  if (failed)
    lines.push(
      '',
      `--strict: ${report.unmatched.length} name(s) in anangke.json match nothing.`,
    );
  return { lines, exitCode: failed ? 1 : 0 };
}
