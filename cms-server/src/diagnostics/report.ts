// The body of GET /api/diagnostics: what a problem report needs, and no content and no secrets.
// It reads the status (the existing fields only: no ring buffer), the bundle's identity from bundle.json, and the versions
// read at start. Every string that can carry a path or a secret goes through the scrubber (scrub.ts), and the remote through
// remote.ts. A document is never read here.
import {
  homedir,
  arch as osArch,
  platform as osPlatform,
  release as osRelease,
} from 'node:os';
import type {
  DiagnosticsBody,
  RenderIsolationBody,
  VersionsBody,
} from 'cms-contract';
import type { BundleRef, BundleSource } from '../bundle/source.ts';
import type { StatusSource } from '../preview/status.ts';
import { redactText } from './redact-text.ts';
import {
  HIDDEN,
  hideLocalPath,
  queryAndFragmentTextOf,
  remoteWithoutSignIn,
  signInValuesOf,
  withoutSignIn,
} from './remote.ts';
import { scrubberOf } from './scrub.ts';

/** The operating system the report names. */
export interface OsInfo {
  readonly platform: string;
  readonly release: string;
  readonly arch: string;
}

export interface DiagnosticsInput {
  readonly site: string;
  readonly versions: VersionsBody;
  /** The render isolation settings of the site config. */
  readonly renderIsolation: RenderIsolationBody;
  /** `git.remote` as the config has it: its credentials and query are removed before it is shown. */
  readonly remote: string;
  /** The folder of cms.config.ts, which the report shows as `.`. */
  readonly siteFolder: string;
  /** DATA_DIR in hosted mode, which the report shows as `.` too. */
  readonly dataDir?: string | undefined;
  /** Values that must not show: the preview secrets. The remote's own credentials are added to them. */
  readonly secrets: readonly string[];
  readonly bundle: BundleSource;
  readonly status: StatusSource;
}

/** The report of this start. `os` defaults to the machine's; a test passes its own. */
export async function diagnosticsOf(
  input: DiagnosticsInput,
  os: OsInfo = osInfoOf(),
): Promise<DiagnosticsBody> {
  const shown = remoteWithoutSignIn(input.remote);
  const scrub = scrubberOf({
    secrets: [...input.secrets, ...signInValuesOf(input.remote)],
    siteFolder: input.siteFolder,
    dataDir: input.dataDir,
    homeFolder: homedir(),
  });
  // A known secret is masked in the remote as configured, before parts of it are cut away.
  const address =
    shown === undefined
      ? undefined
      : remoteWithoutSignIn(
          redactText(
            input.remote,
            input.secrets,
            queryAndFragmentTextOf(input.remote),
          ),
        );
  const safe = (text: string): string =>
    shown === undefined
      ? redactText(text, input.secrets)
      : withoutSignIn(text, input.remote, input.secrets);
  /**
   * An error as the report shows it: the secrets and the sensitive URL parts, the remote's query and fragment included, are
   * removed from the original text in one pass (redact-text.ts); then the paths are made relative (scrub.ts); last, the
   * text is cut to its first line.
   */
  const lineOf = (text: string): string => firstLineOf(scrub(safe(text)));
  // For a line that can carry what git or ssh printed about the remote.
  const gitLineOf = shown === undefined ? () => HIDDEN : lineOf;
  // The address of a page is a URL path that the build's log named (build-commit.ts checks its shape); a known secret is
  // masked in it too, since it is text from a log.
  const pageOf = (page: string): string =>
    redactText(page, [...input.secrets, ...signInValuesOf(input.remote)]);
  const [status, bundle] = await Promise.all([
    input.status.snapshot(),
    bundleOf(input.bundle),
  ]);
  const upstream = status.errors.upstreamBuildFailed;
  return {
    site: input.site,
    versions: input.versions,
    os,
    remote: address === undefined ? HIDDEN : hideLocalPath(scrub(address)),
    bundle,
    build: {
      builder: status.builder,
      state: status.build.state,
      failedCommit: status.build.failedCommit,
    },
    sync: { lastSync: status.lastSync },
    publish: { state: status.publish.state },
    renderIsolation: input.renderIsolation,
    renderMode: status.renderMode,
    renderSpares: status.renderSpares,
    errors: {
      build: nullableOf(status.build.error, gitLineOf),
      buildPage: nullableOf(status.build.page ?? null, pageOf),
      sync: nullableOf(status.syncError, gitLineOf),
      publish: nullableOf(status.publish.error, gitLineOf),
      swap: nullableOf(status.errors.swap, lineOf),
      protocolMismatch: nullableOf(status.errors.protocolMismatch, lineOf),
      upstreamBuildFailed:
        upstream === null
          ? null
          : {
              sha: upstream.sha,
              firstError: gitLineOf(upstream.firstError),
              page: nullableOf(upstream.page ?? null, pageOf),
            },
    },
  };
}

/** The identity of the current bundle from its bundle.json, or null when there is none or its bundle.json is invalid. */
async function bundleOf(
  source: BundleSource,
): Promise<DiagnosticsBody['bundle']> {
  let current: BundleRef | null;
  try {
    current = await source.current();
  } catch {
    // The bundle routes name what is wrong; the report only has no identity to show.
    return null;
  }
  if (current === null) return null;
  const { identity } = current;
  return {
    bundleId: identity.bundleId,
    siteCommit: identity.siteCommit,
    protocolVersion: identity.protocolVersion,
    schemaVersion: identity.schemaVersion ?? null,
    astroVersion: identity.astroVersion,
    builtAt: identity.builtAt,
  };
}

/** The first line of a text: a build's error can carry the content of a document after it. A CRLF line ends without its CR. */
function firstLineOf(text: string): string {
  const end = text.search(/[\r\n\u2028\u2029]/);
  return end === -1 ? text : text.slice(0, end);
}

function nullableOf(
  text: string | null,
  change: (text: string) => string,
): string | null {
  return text === null ? null : change(text);
}

function osInfoOf(): OsInfo {
  return { platform: osPlatform(), release: osRelease(), arch: osArch() };
}
