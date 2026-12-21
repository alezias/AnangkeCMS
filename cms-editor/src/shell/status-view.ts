// What the status bar shows of GET /api/status: the build with its first error
// line, the sync, the render mode, and the preview node's state. Pure: the answer and the texts go in, the texts come out.
import type { StatusAnswerBody } from 'cms-contract';
import type { Strings } from '../strings/strings.ts';

/** The node part of a status answer. */
type NodeBody = NonNullable<StatusAnswerBody['node']>;

/** The status bar's texts. A part the answer does not carry is undefined, and the bar leaves it out. */
export interface StatusView {
  readonly build: string | undefined;
  /** The last sync in hours and minutes, or the sync's failure or 'not yet'. */
  readonly sync: string | undefined;
  /** The last sync with its seconds: the sync line's tooltip and the Details. Undefined unless the last sync is a time. */
  readonly syncDetail: string | undefined;
  /** "Builds are off", for the Details: the site turned builds off, so the preview does not rebuild after a save. */
  readonly buildsOff: string | undefined;
  readonly isolation: string | undefined;
  /** Whether the status reports a build running: the Save and Publish buttons read it. */
  readonly building: boolean;
}

/** The first line of a text from the server, trimmed; '' when there is no line. A build's error is a long text, and the bar shows one line. */
export function firstLine(text: string | null | undefined): string {
  if (text === null || text === undefined) return '';
  return (
    text
      .split('\n')
      .map((line) => line.trim())
      .find((line) => line !== '') ?? ''
  );
}

/** The sentence for the node's state while it is not ready; undefined when it is ready, so the frame loads. */
export function nodeTextOf(
  strings: Strings,
  node: NodeBody | undefined,
): string | undefined {
  if (node === undefined) return strings.frameWaiting;
  switch (node.state) {
    case 'ready':
      return undefined;
    case 'starting':
      return strings.nodeStarting;
    case 'restarting':
      return strings.nodeRestarting;
    case 'stopped':
      return strings.nodeStopped;
    case 'failed':
      return strings.nodeFailed(firstLine(node.error));
  }
}

/** The status bar's texts for one answer. The build shows only while it runs, or when it failed (until the next build succeeds). */
export function statusViewOf(
  body: Partial<StatusAnswerBody>,
  strings: Strings,
  timeZone?: string,
): StatusView {
  const { build, lastSync, syncError, renderMode } = body;
  return {
    build:
      build === undefined
        ? undefined
        : build.state === 'failed'
          ? strings.buildFailed(firstLine(build.error))
          : build.state === 'building'
            ? strings.buildStates.building
            : undefined,
    sync:
      syncError !== undefined && syncError !== null
        ? strings.syncFailed(firstLine(syncError))
        : lastSync === undefined
          ? undefined
          : lastSync === null
            ? strings.neverSynced
            : strings.syncedMinutes(lastSync, timeZone),
    syncDetail:
      (syncError === undefined || syncError === null) &&
      typeof lastSync === 'string'
        ? strings.synced(lastSync, timeZone)
        : undefined,
    buildsOff: build?.state === 'off' ? strings.buildsOff : undefined,
    isolation:
      renderMode === undefined
        ? undefined
        : strings.isolation(strings.isolationModes[renderMode]),
    building: build?.state === 'building',
  };
}
