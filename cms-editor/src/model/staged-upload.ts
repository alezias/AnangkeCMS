// The name of a staged upload and of the file it is saved as. The server stages an upload under its content hash, and
// saves it under the first 16 characters of that hash with the same format (cms-server save/images.ts). So a staging
// address and the saved path of its file are one image, whether a draft holds the one or the other.

/** A staging address whose file name is a content hash, then a format (cms-server media/staging.ts). */
const STAGED_NAME =
  /^https?:\/\/[^/?#]+\/media\/staging\/([0-9a-f]{64})\.([a-z]+)$/;

/** The file name an upload is saved as, for a staging address: the first 16 characters of its hash, then its format.
 *  Undefined for any other address. */
export function savedNameOf(address: string): string | undefined {
  const match = STAGED_NAME.exec(address);
  if (match === null) return undefined;
  const [, hash = '', format = ''] = match;
  return `${hash.slice(0, 16)}.${format}`;
}

/** Whether a value names the file that a staging address is saved as: its last segment is that file name. */
export function namesUpload(address: string, value: unknown): boolean {
  const name = savedNameOf(address);
  if (name === undefined || typeof value !== 'string') return false;
  return value.slice(value.lastIndexOf('/') + 1) === name;
}

/** Whether a saved value holds an upload anywhere: a value of it is the address, or names its file. An object or a
 *  list holds it when one of its values does. */
export function holdsUpload(saved: unknown, address: string): boolean {
  if (typeof saved === 'string')
    return saved === address || namesUpload(address, saved);
  if (Array.isArray(saved))
    return saved.some((item: unknown) => holdsUpload(item, address));
  if (typeof saved === 'object' && saved !== null)
    return Object.values(saved).some((item: unknown) =>
      holdsUpload(item, address),
    );
  return false;
}
