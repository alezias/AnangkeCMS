// @vitest-environment happy-dom
import { render } from 'preact';
import { describe, expect, it } from 'vitest';
import { DocumentLabel } from './document-label.tsx';

function html(name: string | undefined, key = 'blog/first'): string {
  const root = document.createElement('div');
  render(<DocumentLabel documentKey={key} name={name} />, root);
  return root.innerHTML;
}

describe('DocumentLabel', () => {
  it('shows the name, and the key under it in muted type', () => {
    expect(html('First post')).toBe(
      '<span class="doc-name">First post</span> <span class="doc-id">blog/first</span>',
    );
  });

  it('shows the key alone while the name is not known', () => {
    expect(html(undefined)).toBe('blog/first');
  });

  it('shows the key once when the name is the key itself', () => {
    expect(html('blog/first')).toBe('blog/first');
  });

  it('shows an empty name as a name, not as the key', () => {
    expect(html('')).toBe(
      '<span class="doc-name"></span> <span class="doc-id">blog/first</span>',
    );
  });
});
