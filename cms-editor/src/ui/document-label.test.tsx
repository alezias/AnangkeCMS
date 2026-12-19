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

  it('puts a mark first on the line of the name', () => {
    const root = document.createElement('div');
    render(
      <DocumentLabel
        documentKey="blog/first"
        name="First post"
        mark={<b>m</b>}
      />,
      root,
    );
    expect(root.innerHTML).toBe(
      '<span class="doc-name"><b>m</b>First post</span> <span class="doc-id">blog/first</span>',
    );
  });

  it('puts a mark before the key when the key is the only line', () => {
    const root = document.createElement('div');
    render(
      <DocumentLabel
        documentKey="blog/first"
        name={undefined}
        mark={<b>m</b>}
      />,
      root,
    );
    expect(root.innerHTML).toBe('<b>m</b>blog/first');
    const same = document.createElement('div');
    render(
      <DocumentLabel
        documentKey="blog/first"
        name="blog/first"
        mark={<b>m</b>}
      />,
      same,
    );
    expect(same.innerHTML).toBe('<b>m</b>blog/first');
  });
});
