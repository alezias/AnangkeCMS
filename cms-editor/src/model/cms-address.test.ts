import { describe, expect, it } from 'vitest';
import { cmsAddressOf } from './cms-address.ts';

describe('cmsAddressOf', () => {
  it('keeps the path, query and fragment of the page open and takes the CMS origin', () => {
    expect(
      cmsAddressOf(
        'http://cms.localhost:4400/',
        'http://localhost:4400/some/path?x=1#y',
      ),
    ).toBe('http://cms.localhost:4400/some/path?x=1#y');
  });

  it('keeps an encoded path and query as they are written', () => {
    expect(
      cmsAddressOf(
        'http://cms.localhost:4400/',
        'http://localhost:4400/a%20b?q=%2F#f',
      ),
    ).toBe('http://cms.localhost:4400/a%20b?q=%2F#f');
  });

  it('gives the CMS origin alone for the root page', () => {
    expect(
      cmsAddressOf('http://cms.localhost:4400/', 'http://localhost:4400/'),
    ).toBe('http://cms.localhost:4400/');
  });

  it('takes the scheme of the CMS origin', () => {
    expect(
      cmsAddressOf('https://cms.example.com', 'http://example.com/blog'),
    ).toBe('https://cms.example.com/blog');
  });

  it('drops the port of the page when the CMS origin has none', () => {
    expect(
      cmsAddressOf(
        'https://cms.example.com',
        'http://localhost:4400/some/path?x=1#y',
      ),
    ).toBe('https://cms.example.com/some/path?x=1#y');
  });

  it('is undefined when the page address is not an http or https address', () => {
    expect(cmsAddressOf('http://cms.localhost:4400/', 'about:blank')).toBe(
      undefined,
    );
  });

  it('is undefined for a page opened from a file', () => {
    expect(
      cmsAddressOf('http://cms.localhost:4400/', 'file:///C:/site/index.html'),
    ).toBe(undefined);
  });

  it('is undefined for a page on a scheme that the CMS scheme cannot replace, even with a host', () => {
    expect(
      cmsAddressOf(
        'http://cms.localhost:4400/',
        'app://localhost:4400/some/path?x=1#y',
      ),
    ).toBe(undefined);
  });

  it('is undefined when either address does not parse', () => {
    expect(cmsAddressOf('not a url', 'http://localhost:4400/')).toBe(undefined);
    expect(cmsAddressOf('http://cms.localhost:4400/', 'not a url')).toBe(
      undefined,
    );
  });
});
