// @vitest-environment happy-dom
import { render } from 'preact';
import { describe, expect, it } from 'vitest';
import { en } from '../strings/en.ts';
import { DocumentHeading } from './document-heading.tsx';

function shown(nameOf?: (key: string) => string | undefined) {
  const root = document.createElement('div');
  render(
    <DocumentHeading documentKey="blog/a" nameOf={nameOf} strings={en} />,
    root,
  );
  return {
    heading: root.querySelector('h2')?.textContent,
    id: root.querySelector('p.doc-id')?.textContent,
  };
}

describe('DocumentHeading', () => {
  it('shows the readable name with the key under it', () => {
    expect(shown(() => 'First post')).toStrictEqual({
      heading: 'Editing First post',
      id: 'blog/a',
    });
  });

  it('shows the key alone while the name is not known, when the name is the key, and without names', () => {
    const alone = { heading: 'Editing blog/a', id: undefined };
    expect(shown(() => undefined)).toStrictEqual(alone);
    expect(shown((key) => key)).toStrictEqual(alone);
    expect(shown()).toStrictEqual(alone);
  });
});
