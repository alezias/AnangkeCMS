import { describe, expect, it } from 'vitest';
import { MAX_UPLOAD_BYTES } from './upload-limit.ts';

describe('MAX_UPLOAD_BYTES', () => {
  it('is 10 MiB', () => {
    expect(MAX_UPLOAD_BYTES).toBe(10 * 1024 * 1024);
  });
});
