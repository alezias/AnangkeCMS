// Reads a file from a folder that the site's code can write in: a bundle, or the worktree of a build. That code can
// put anything at the path, so only a regular file that is really there is read: no link is followed, in no part of
// the path below the folder, a named pipe does not make the read wait, and a file over the limit is refused.
import { constants } from 'node:fs';
import { type FileHandle, lstat, open, realpath } from 'node:fs/promises';
import path from 'node:path';
import { errorCode } from './atomic.ts';

// Windows has neither flag, and no named pipes in a folder.
const FLAGS =
  constants.O_RDONLY |
  (constants.O_NOFOLLOW ?? 0) |
  (constants.O_NONBLOCK ?? 0);

/** What is at the path is not a regular file inside the folder, or it is too large. */
export class UnsafeFileError extends Error {
  constructor(file: string, reason: string) {
    super(`${file} ${reason}`);
    this.name = 'UnsafeFileError';
  }
}

// Opens `file` below `root`, runs `work` on it and closes it. The folder `root` is the server's own, so it may be
// reached through a link.
async function withFile<T>(
  root: string,
  file: string,
  work: (
    handle: FileHandle,
    info: { size: number; mtimeMs: number },
  ) => Promise<T>,
): Promise<T> {
  const target = path.join(await realpath(root), file);
  const handle = await open(target, FLAGS).catch((error: unknown) => {
    throw errorCode(error) === 'ELOOP'
      ? new UnsafeFileError(file, 'is a link')
      : error;
  });
  try {
    const opened = await handle.stat({ bigint: true });
    if (!opened.isFile()) throw new UnsafeFileError(file, 'is not a file');
    // The open follows a link in the folders of the path. So the path must be its own real path, and still lead to
    // the file that was opened.
    const there = await lstat(target, { bigint: true });
    if (
      (await realpath(target)) !== target ||
      there.ino !== opened.ino ||
      there.dev !== opened.dev
    )
      throw new UnsafeFileError(file, 'is reached through a link');
    return await work(handle, {
      size: Number(opened.size),
      mtimeMs: Number(opened.mtimeNs) / 1e6,
    });
  } finally {
    await handle.close();
  }
}

/** The bytes of `file` below `root`, at most `maxBytes`. Rejects with an `UnsafeFileError`, or with the error of the read. */
export function readInside(
  root: string,
  file: string,
  maxBytes: number,
): Promise<Buffer> {
  return withFile(root, file, async (handle, { size }) => {
    if (size > maxBytes)
      throw new UnsafeFileError(file, `is larger than ${maxBytes} bytes`);
    // As many bytes as were checked, whatever is written to the file meanwhile.
    const bytes = Buffer.alloc(size);
    let filled = 0;
    while (filled < size) {
      const { bytesRead } = await handle.read(bytes, filled, size - filled);
      if (bytesRead === 0) break;
      filled += bytesRead;
    }
    return bytes.subarray(0, filled);
  });
}

/** The time of the last write of `file` below `root`, in ms. Rejects as `readInside` does. */
export function writeTimeInside(root: string, file: string): Promise<number> {
  return withFile(root, file, async (_handle, { mtimeMs }) => mtimeMs);
}
