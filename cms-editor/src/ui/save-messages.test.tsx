// @vitest-environment happy-dom
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
  const onDiscard = vi.fn(async () => true);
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
  it('keeps the line breaks of a line, as its text', async () => {
    const text =
      'The publish did not happen. The site says:\ncheck failed\n- entries/a.md: title is missing';
    await shown({ messages: [{ level: 'error', text }], refuses: () => false });
    expect(textsOf('.save-message')).toStrictEqual([text]);
    expect(
      root.querySelector('.save-message')?.classList.contains('several-lines'),
    ).toBe(true);
  });

  it.each([en, es])(
    'puts no name before a sentence that names its own document',
    async (strings) => {
      // The name is a word of the sentence too: the message says it names its document, its text is not searched.
      const text = strings.referencedBySave('again', ['Home']);
      await shown({
        messages: [
          {
            level: 'error',
            field: 'pages/again',
            text,
            named: true,
          },
        ],
        refuses: () => false,
        nameOf: () => 'again',
        strings,
      });
      expect(textsOf('.save-message')).toStrictEqual([text]);
    },
  );

  it.each([
    ['elsewhere', en.deleteChanged],
    ['changed', en.deleteChanged],
    ['borró', es.deleteChanged],
  ])(
    'puts the name "%s" before a sentence that only happens to hold that word',
    async (name, text) => {
      await shown({
        messages: [{ level: 'error', field: 'pages/one', text }],
        refuses: () => false,
        nameOf: () => name,
      });
      expect(textsOf('.save-message')).toStrictEqual([`${name}: ${text}`]);
    },
  );

  it('marks a line of one line as one line', async () => {
    await shown({ messages: [OTHER], refuses: () => false });
    expect(root.querySelector('.save-message')?.className).toBe('save-message');
  });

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

  const press = async (selector: string) => {
    await act(() => {
      root.querySelector<HTMLButtonElement>(selector)?.click();
    });
  };
  const discardOf = (name: string) =>
    `button[aria-label="${en.discardDraft}: ${name}"]`;

  it.each(['Cancel', 'Escape'])(
    'asks before it discards, and %s changes nothing and gives the focus back',
    async (way) => {
      document.body.append(root);
      const { onDiscard } = await shown();
      await press(discardOf('One'));
      expect(textsOf('.drawer-ask p')).toStrictEqual([en.askDiscardOne('One')]);
      expect(document.activeElement?.textContent).toBe(en.cancel);
      if (way === 'Cancel') await press('.drawer-cancel');
      else
        await act(() => {
          document.body.dispatchEvent(
            new KeyboardEvent('keydown', {
              key: 'Escape',
              bubbles: true,
              cancelable: true,
            }),
          );
        });
      expect(textsOf('.drawer-ask')).toStrictEqual([]);
      expect(textsOf('[role="alert"]')).toContain(REFUSED.text);
      expect(document.activeElement).toBe(root.querySelector(discardOf('One')));
      expect(onDiscard).not.toHaveBeenCalled();
      root.remove();
    },
  );

  it('discards only the document it asked about', async () => {
    const { onDiscard } = await shown();
    await press(discardOf('pages/two'));
    // The other document keeps its lines and its button.
    expect(textsOf('[role="alert"]')).toContain(REFUSED.text);
    expect(root.querySelector(discardOf('One'))).not.toBeNull();
    await press('.drawer-ask .btn-danger-filled');
    expect(onDiscard).toHaveBeenCalledExactlyOnceWith('pages/two');
    expect(textsOf('.drawer-ask')).toStrictEqual([]);
  });

  it('takes the question away while the editor is busy', async () => {
    await shown();
    await press(discardOf('One'));
    await shown({ busy: true });
    expect(textsOf('.drawer-ask')).toStrictEqual([]);
  });

  it('keeps a message with no document out of the list, whatever it refuses', async () => {
    await shown({ messages: [SAVED], refuses: () => true });
    expect(textsOf('p')).toStrictEqual([SAVED.text]);
  });

  // A new element is read out as a new alert: one patched in place may not be.
  it.each([
    ['a message outside the list', OTHER, { ...OTHER, text: 'Gone' }],
    [
      'a line of the list',
      { ...REFUSED, path: ['rows', 0] },
      { ...REFUSED, path: ['rows', 1] },
    ],
  ])('draws %s anew when another takes its place', async (_name, was, is) => {
    // Only a line of the list has a path here.
    const refuses = (message: Message) => message.path !== undefined;
    await shown({ messages: [was], refuses });
    const before = root.querySelector('[role="alert"]');
    await shown({ messages: [is], refuses });
    expect(root.querySelector('[role="alert"]')).not.toBe(before);
  });

  it('labels each open question by its own words', async () => {
    await shown();
    await press(discardOf('One'));
    await press(discardOf('pages/two'));
    const labels = [...root.querySelectorAll('.drawer-ask')].map((group) => {
      const id = group.getAttribute('aria-labelledby');
      return root.querySelector(`[id="${id}"]`)?.textContent;
    });
    expect(labels).toStrictEqual([
      en.askDiscardOne('One'),
      en.askDiscardOne('pages/two'),
    ]);
  });

  describe('where the focus is', () => {
    let outside: HTMLInputElement;
    beforeEach(() => {
      outside = document.createElement('input');
      document.body.append(outside, root);
    });
    afterEach(() => {
      outside.remove();
      root.remove();
    });
    const escapeFrom = async (target: Element) => {
      await act(() => {
        target.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'Escape',
            bubbles: true,
            cancelable: true,
          }),
        );
      });
    };

    it('takes none when the list is drawn', async () => {
      await shown();
      expect(document.activeElement).toBe(document.body);
    });

    it('leaves it outside the list when Escape takes the question away, after a cancel too', async () => {
      await shown();
      await press(discardOf('One'));
      await press('.drawer-cancel');
      await press(discardOf('One'));
      outside.focus();
      await escapeFrom(outside);
      expect(textsOf('.drawer-ask')).toStrictEqual([]);
      expect(document.activeElement).toBe(outside);
    });

    it.each([
      [true, false],
      [false, true],
    ])(
      'after a discard that answered %j, is on that Discard button: %j',
      async (gone, onButton) => {
        await shown({ onDiscard: async () => gone });
        await press(discardOf('One'));
        await press('.drawer-ask .btn-danger-filled');
        expect(
          document.activeElement === root.querySelector(discardOf('One')),
        ).toBe(onButton);
      },
    );
  });

  it.each([
    [1, 1],
    [2, 0],
  ])(
    'at click %i of a row of clicks on Discard, shows %i question',
    async (detail, questions) => {
      await shown();
      await act(() => {
        root
          .querySelector(discardOf('One'))
          ?.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));
      });
      expect(root.querySelectorAll('.drawer-ask')).toHaveLength(questions);
    },
  );
});

describe('SaveMessages, a refused publish that names what is new or deleted', () => {
  const check: Message = {
    level: 'error',
    text: 'not drawn',
    check: {
      lead: 'Check these first:',
      names: [{ name: 'New walk', key: 'blog/new' }, { name: 'Old walk' }],
      more: 'and 2 more',
      says: 'The site says: boom',
    },
  };

  it('draws the names as a sentence, with the error under it', async () => {
    await shown({ messages: [check], refuses: () => false });
    const line = root.querySelector('.save-message');
    expect(line?.getAttribute('role')).toBe('alert');
    expect(line?.classList.contains('several-lines')).toBe(true);
    expect(line?.textContent).toBe(
      'Check these first: New walk, Old walk and 2 more.The site says: boom',
    );
    expect(textsOf('.save-message small')).toStrictEqual([
      'The site says: boom',
    ]);
  });

  it('opens a new document from its name, and only a new one is a link', async () => {
    const { onOpen } = await shown({
      messages: [check],
      refuses: () => false,
    });
    expect(textsOf('.save-message button')).toStrictEqual(['New walk']);
    await act(() => {
      root.querySelector<HTMLButtonElement>('.save-message button')?.click();
    });
    expect(onOpen).toHaveBeenCalledExactlyOnceWith('blog/new', []);
  });

  it('ends the sentence after the names, with no count and no error', async () => {
    await shown({
      messages: [
        {
          level: 'error',
          text: 'not drawn',
          check: { lead: 'Check:', names: [{ name: 'Old walk' }] },
        },
      ],
      refuses: () => false,
    });
    expect(textsOf('.save-message')).toStrictEqual(['Check: Old walk.']);
    expect(root.querySelector('.save-message small')).toBeNull();
  });
});
