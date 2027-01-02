// What the image widgets share of an upload: the types the file box offers, and the words of a refusal.
import type { ApiFailure } from '../../api/api.ts';
import { failureSentenceOf } from '../../api/messages.ts';
import type { Strings } from '../../strings/strings.ts';

/** The types an upload may have: the ones `POST /api/media` accepts (cms-server http/media.ts). */
export const ACCEPT = 'image/png,image/jpeg,image/webp,image/avif,image/gif';

/** The words under the field for a failed upload: the reason of a refusal, by its code; any other failure, the text the
 *  server sent. Nothing when signed out: the line above Save says it. */
export function uploadFailureText(
  failure: ApiFailure,
  strings: Strings,
): string | undefined {
  switch (failure.code) {
    case 'signed-out':
      return undefined;
    case 'media-type':
      return strings.imageTypeRefused;
    case 'media-size':
      return strings.imageSizeRefused;
    case 'media-unreadable':
      return strings.imageUnreadable;
    default:
      return failureSentenceOf(
        failure,
        (text) => strings.imageUploadFailed(text),
        strings,
      );
  }
}
