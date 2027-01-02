// The largest image `POST /api/media` accepts. The server refuses a larger body with `media-size` (413), and the
// editor refuses it before it sends the request, so both read this one number.

/** Largest upload, in bytes: 10 MiB. A file of exactly this size is accepted; one byte more is refused. */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
