import { describe, expect, it } from 'vitest';
import type { ApiFailure } from '../../api/api.ts';
import { en } from '../../strings/en.ts';
import { es } from '../../strings/es.ts';
import { ACCEPT, uploadFailureText } from './image-upload.ts';

describe('the types of an upload', () => {
  it('are the raster formats, without SVG', () => {
    expect(ACCEPT).toBe('image/png,image/jpeg,image/webp,image/avif,image/gif');
  });
});

describe('uploadFailureText', () => {
  const failure = (code?: string): ApiFailure =>
    ({ kind: 'http', status: 415, text: 'why', code }) as ApiFailure;

  it.each([
    ['media-type', 'imageTypeRefused'],
    ['media-size', 'imageSizeRefused'],
    ['media-unreadable', 'imageUnreadable'],
  ] as const)('words %s in each language', (code, key) => {
    expect(uploadFailureText(failure(code), en)).toBe(en[key]);
    expect(uploadFailureText(failure(code), es)).toBe(es[key]);
  });

  it('says any other failure with the text of the server', () => {
    expect(uploadFailureText(failure(), en)).toBe(
      'The image was not uploaded: why',
    );
  });
});
