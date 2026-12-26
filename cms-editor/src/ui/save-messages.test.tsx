// @vitest-environment happy-dom
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Message } from '../api/messages.ts';
import { en } from '../strings/en.ts';
import { es } from '../strings/es.ts';
import { SaveMessages, type SaveMessagesProps } from './save-messages.tsx';

const root = document.createElement('div');
afterEach(() => render(null, root));

const REFUSED: Message = {
  level: 'error',
  field: 'pages/one',
  path: ['title'],
  name: 'Title',
  text: 'Title: empty',
};
const UNNAMED: Message = {
  level: 'error',
  field: 'pages/two',
  text: 'Its page could not be rendered',
};
const SAVED: Message = { level: 'ok', text: 'Saved: Homepage.' };
const OTHER: Message = { level: 'error', field: 'pages/three', text: 'In use' };

async function shown(props: Partial<SaveMessagesProps> = {}) {
  const onOpen = vi.fn();
  const onDiscard = vi.fn();
  await act(() => {
    render(
      <SaveMessages
        messages={[SAVED, REFUSED, UNNAMED, OTHER]}
        refuses={(message) => message !== SAVED && message !== OTHER}
        nameOf={(key) => (key === 'pages/one' ? 'One' : undefined)}
        onOpen={onOpen}
        onDiscard={onDiscard}
        busy={false}
        strings={en}
        {...props}
      />,
      root,
    );
  });
  return { onOpen, onDiscard };
}

const textsOf = (selector: string) =>
  [...root.querySelectorAll(selector)].map((element) => element.textContent);

describe('SaveMessages', () => {
  it.each([en, es])(
    'says what was saved first, then one heading and each document with its lines',
    async (strings) => {
      await shown({ strings });
      expect(textsOf('p')).toStrictEqual([
        SAVED.text,
        'pages/three: In use',
        strings.notSavedCheck,
        REFUSED.text,
        UNNAMED.text,
      ]);
      expect(textsOf('.refused-document span')).toStrictEqual([
        'One',
        'pages/two',
      ]);
    },
  );

  it('names the document of a message outside the list', async () => {
    await shown({ messages: [OTHER], nameOf: () => 'Three' });
    expect(textsOf('p')).toStrictEqual(['Three: In use']);
  });

  it('keeps a line for each of two rows with one name, and opens each at its place', async () => {
    const lineOf = (row: number): Message => ({
      ...REFUSED,
      path: ['rows', row, 'sku'],
      name: 'Sku',
      text: 'Sku: empty',
    });
    const { onOpen } = await shown({ messages: [lineOf(0), lineOf(1)] });
    await shown({ messages: [lineOf(1)], onOpen });
    expect(textsOf('[role="alert"]')).toStrictEqual(['Sku: empty']);
    root.querySelector<HTMLButtonElement>('.delete-place')?.click();
    expect(onOpen).toHaveBeenCalledExactlyOnceWith('pages/one', [
      'rows',
      1,
      'sku',
    ]);
  });

  it('has no heading with nothing refused', async () => {
    await shown({ messages: [SAVED] });
    expect(textsOf('p')).toStrictEqual([SAVED.text]);
  });

  it('opens the field from its name, and only a named line has a link', async () => {
    const { onOpen } = await shown();
    const links = root.querySelectorAll<HTMLButtonElement>('.delete-place');
    expect(textsOf('.delete-place')).toStrictEqual(['Title']);
    links[0]?.click();
    expect(onOpen).toHaveBeenCalledExactlyOnceWith('pages/one', ['title']);
  });

  it('rests the Discard buttons while the editor is busy', async () => {
    await shown({ busy: true });
    const buttons = root.querySelectorAll<HTMLButtonElement>(
      '.refused-document button',
    );
    expect([...buttons].map((button) => button.disabled)).toStrictEqual([
      true,
      true,
    ]);
  });

  it('discards one document, named on its button', async () => {
    const { onDiscard } = await shown();
    const button = root.querySelector<HTMLButtonElement>(
      `button[aria-label="${en.discardDraft}: pages/two"]`,
    );
    button?.click();
    expect(onDiscard).toHaveBeenCalledExactlyOnceWith('pages/two');
  });
});
