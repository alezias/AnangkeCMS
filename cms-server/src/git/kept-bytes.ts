// The bytes of files at the merge base, kept between requests: a request reads each saved file as it was there, and
// without this each read starts two git processes. A commit named by its full hash never changes, so what is kept for
// one cannot be out of date. The files of the working copy are never kept here: a person can change them by hand.

/** The most bytes kept. A file that does not fit is read each time. */
const MOST_BYTES = 16 * 1024 * 1024;

/** What is kept for one commit. Each read is kept as its promise, so two reads at once start one. */
interface Held {
  readonly commit: string;
  readonly files: Map<string, Promise<Buffer | null>>;
  bytes: number;
}

export interface KeptBytes {
  /** Keeps the files of `commit` from now on, and lets go of any other commit's. `commit` is a full hash, never a name. */
  hold(commit: string): void;
  /**
   * The bytes of `path` at `ref`, or null when there is no file. `load` reads them; it runs once for the held commit,
   * and every time for another ref. The Buffer is shared by the callers, which only read it.
   */
  read(
    ref: string,
    path: string,
    load: () => Promise<Buffer | null>,
  ): Promise<Buffer | null>;
}

export function createKeptBytes(mostBytes: number = MOST_BYTES): KeptBytes {
  let held: Held | undefined;
  return {
    hold(commit) {
      if (held?.commit !== commit)
        held = { commit, files: new Map(), bytes: 0 };
    },
    read(ref, path, load) {
      const now = held;
      if (now === undefined || now.commit !== ref) return load();
      const kept = now.files.get(path);
      if (kept !== undefined) return kept;
      const read = load().then(
        (bytes) => {
          now.bytes += bytes?.length ?? 0;
          if (now.bytes > mostBytes) {
            now.bytes -= bytes?.length ?? 0;
            now.files.delete(path);
          }
          return bytes;
        },
        (error: unknown) => {
          // A failed read is tried again by the next request.
          now.files.delete(path);
          throw error;
        },
      );
      now.files.set(path, read);
      return read;
    },
  };
}
