// @vitest-environment happy-dom
import { render } from 'preact';
import { describe, expect, it } from 'vitest';
import { en } from '../strings/en.ts';
import { ChangeItem } from './change-item.tsx';

function text(nameOf?: (key: string) => string | undefined): string | null {
  const root = document.createElement('div');
  render(
    <ChangeItem
      change={{ key: 'blog/a', status: 'modified', baseRevision: 'r' }}
      nameOf={nameOf}
      strings={en}
    />,
    root,
  );
  return root.querySelector('li')?.textContent ?? null;
}

describe('ChangeItem', () => {
  it('names the document and says what happened to it', () => {
    expect(text(() => 'First post')).toBe(
      `First post: ${en.changeStates.modified}`,
    );
  });

  it('uses the key while the name is not known, or when it is given no names', () => {
    expect(text(() => undefined)).toBe(`blog/a: ${en.changeStates.modified}`);
    expect(text()).toBe(`blog/a: ${en.changeStates.modified}`);
  });
});
