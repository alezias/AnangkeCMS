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

/** A read that is reserved and not made yet: `settle` gives its bytes, `fail` ends it with an error. */
export interface Reservation {
  settle(bytes: Buffer | null): void;
  fail(error: unknown): void;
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
  /**
   * Reserves the files of `paths` at `ref` that no read has started or kept yet, so that a read made meanwhile shares
   * the one the caller makes for them. The caller settles or fails each reservation. Nothing is reserved for a ref that
   * is not the held commit.
   */
  reserve(ref: string, paths: readonly string[]): Map<string, Reservation>;
  /** The bytes the kept files of `ref` may still take. None for a ref that is not the held commit. */
  room(ref: string): number;
  /** The most bytes one batch of reads may hold. Half the cap: a batch's output and the copies made from it are held together. */
  readonly batchBytes: number;
}

export function createKeptBytes(mostBytes: number = MOST_BYTES): KeptBytes {
  let held: Held | undefined;
  // Counts the bytes of a file that is kept, and drops the file again when the kept bytes would pass the cap.
  const keep = (now: Held, path: string, bytes: Buffer | null): void => {
    now.bytes += bytes?.length ?? 0;
    if (now.bytes > mostBytes) {
      now.bytes -= bytes?.length ?? 0;
      now.files.delete(path);
    }
  };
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
          keep(now, path, bytes);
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
    reserve(ref, paths) {
      const reserved = new Map<string, Reservation>();
      const now = held;
      if (now === undefined || now.commit !== ref) return reserved;
      for (const path of paths) {
        if (now.files.has(path)) continue;
        let resolveRead: (bytes: Buffer | null) => void = () => {};
        let rejectRead: (error: unknown) => void = () => {};
        const read = new Promise<Buffer | null>((resolve, reject) => {
          resolveRead = resolve;
          rejectRead = reject;
        });
        // A reservation that fails with nobody waiting on it must not count as an unhandled rejection.
        read.catch(() => {});
        now.files.set(path, read);
        reserved.set(path, {
          settle(bytes) {
            keep(now, path, bytes);
            resolveRead(bytes);
          },
          fail(error) {
            // As `read`: the next request tries the file again.
            now.files.delete(path);
            rejectRead(error);
          },
        });
      }
      return reserved;
    },
    room(ref) {
      const now = held;
      if (now === undefined || now.commit !== ref) return 0;
      return mostBytes - now.bytes;
    },
    batchBytes: Math.floor(mostBytes / 2),
  };
}
