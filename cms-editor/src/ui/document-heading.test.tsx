// @vitest-environment happy-dom
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { en } from '../strings/en.ts';
import { DocumentHeading } from './document-heading.tsx';

function shown(
  nameOf?: (key: string) => string | undefined,
  fields?: unknown,
  documentKey = 'blog/a',
) {
  const root = document.createElement('div');
  render(
    <DocumentHeading
      documentKey={documentKey}
      nameOf={nameOf}
      fields={fields}
      strings={en}
    />,
    root,
  );
  return {
    heading: root.querySelector('h2')?.textContent,
    id: root.querySelector('p.doc-id')?.textContent,
  };
}

describe('DocumentHeading', () => {
  it('ends with what it is given', () => {
    const root = document.createElement('div');
    render(
      <DocumentHeading documentKey="blog/a" nameOf={undefined} strings={en}>
        <span id="extra" />
      </DocumentHeading>,
      root,
    );
    expect(root.lastElementChild?.id).toBe('extra');
  });

  it('has under the name a line with the chip, then the link to its page', () => {
    const root = document.createElement('div');
    render(
      <DocumentHeading
        documentKey="blog/a"
        shared
        onSeePage={vi.fn()}
        strings={en}
      >
        <span id="extra" />
      </DocumentHeading>,
      root,
    );
    expect(
      [...root.children].map((child) => child.id || child.className),
    ).toEqual(['doc-title', 'extra']);
    expect(
      [...(root.querySelector('.doc-title')?.children ?? [])].map(
        (child) => child.className,
      ),
    ).toEqual(['', 'doc-id', 'doc-more']);
    expect(
      [...(root.querySelector('.doc-more')?.children ?? [])].map(
        (child) => child.className,
      ),
    ).toEqual(['doc-chip', 'see-page-end']);
    const link = root.querySelector<HTMLButtonElement>(
      '.see-page-end > button.see-page',
    );
    expect([link?.textContent, link?.type]).toEqual([en.seeItsPage, 'button']);
  });

  it('has no link without a page to go to', () => {
    const root = document.createElement('div');
    render(<DocumentHeading documentKey="blog/a" strings={en} />, root);
    expect(root.querySelector('.doc-more')).toBeNull();
  });

  /** The heading with its link, and what takes the link away again. */
  function linked() {
    const root = document.body.appendChild(document.createElement('div'));
    const onSeePage = vi.fn();
    const draw = (link: boolean): void => {
      void act(() => {
        render(
          <DocumentHeading
            documentKey="blog/a"
            onSeePage={link ? onSeePage : undefined}
            strings={en}
          >
            <button type="button" id="other" />
          </DocumentHeading>,
          root,
        );
      });
    };
    draw(true);
    const link = root.querySelector('button.see-page') as HTMLButtonElement;
    const heading = root.querySelector('h2') as HTMLElement;
    const focus = vi.spyOn(heading, 'focus');
    return { root, onSeePage, draw, link, heading, focus };
  }

  it('asks for the page on a press, and a pointer press does not take the focus', () => {
    const { root, onSeePage, link } = linked();
    const down = new MouseEvent('mousedown', {
      bubbles: true,
      cancelable: true,
    });
    link.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    link.click();
    expect(onSeePage).toHaveBeenCalledTimes(1);
    root.remove();
  });

  it('gives the focus of a link that goes to the heading, without a scroll', () => {
    const { root, draw, link, heading, focus } = linked();
    link.focus();
    draw(false);
    expect(focus.mock.calls).toStrictEqual([[{ preventScroll: true }]]);
    expect(document.activeElement).toBe(heading);
    root.remove();
  });

  it('leaves the focus where it is when a link without it goes', () => {
    const { root, draw, focus } = linked();
    const other = root.querySelector('#other') as HTMLElement;
    other.focus();
    draw(false);
    expect(focus).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(other);
    root.remove();
  });

  it.each([
    [true, 'Also used on other pages'],
    [false, undefined],
  ])(
    'with shared %s has on the line under the name %s, which describes the heading',
    (shared, text) => {
      const root = document.createElement('div');
      render(
        <DocumentHeading documentKey="blog/a" shared={shared} strings={en} />,
        root,
      );
      const chip = root.querySelector(
        '.doc-title > p.doc-id + .doc-more > .doc-chip',
      );
      expect(chip?.textContent).toBe(text);
      expect(root.querySelector('h2')?.getAttribute('aria-describedby')).toBe(
        chip === null ? null : chip.id,
      );
    },
  );

  it('gives the whole name and key in their titles', () => {
    const root = document.createElement('div');
    render(
      <DocumentHeading
        documentKey="blog/a"
        nameOf={() => 'First post'}
        strings={en}
      />,
      root,
    );
    expect(root.querySelector('h2')?.title).toBe('First post');
    expect(root.querySelector<HTMLElement>('p.doc-id')?.title).toBe('blog/a');
  });

  it('shows the readable name with the key beside it', () => {
    expect(shown(() => 'First post')).toStrictEqual({
      heading: 'First post',
      id: 'blog/a',
    });
  });

  it('makes the heading focusable by script and out of the Tab order, and marks it for the form to find', () => {
    const root = document.createElement('div');
    document.body.append(root);
    render(
      <DocumentHeading
        documentKey="blog/a"
        nameOf={() => 'First post'}
        strings={en}
      />,
      root,
    );
    const heading = root.querySelector('h2');
    expect(heading?.getAttribute('tabindex')).toBe('-1');
    expect(heading?.tabIndex).toBe(-1);
    expect(heading?.hasAttribute('data-document-heading')).toBe(true);
    heading?.focus();
    expect(document.activeElement).toBe(heading);
    expect(root.querySelector('p.doc-id')?.hasAttribute('tabindex')).toBe(
      false,
    );
    root.remove();
  });

  it('draws the key from the first draw, whatever is known of the name', () => {
    const id = 'blog/a';
    expect(shown().id).toBe(id);
    expect(shown(() => undefined).id).toBe(id);
    expect(shown((key) => key).id).toBe(id);
    expect(shown(() => 'First post').id).toBe(id);
  });

  it('names the document from its own fields while the names are not known', () => {
    expect(shown(() => undefined, { title: 'Own title' }).heading).toBe(
      'Own title',
    );
    expect(shown(undefined, { title: 'Own title' }).heading).toBe('Own title');
  });

  it('names the document by its id made readable when it has no fields to name it', () => {
    expect(shown(() => undefined, { count: 3 }).heading).toBe('A');
    expect(shown(undefined, undefined, 'blog/first-post').heading).toBe(
      'First post',
    );
    expect(shown(undefined, undefined, 'homepage/-index').heading).toBe(
      'Homepage',
    );
  });

  it('takes the name the collection gives over the one its own fields give', () => {
    expect(
      shown(
        () => 'Marketing homepage',
        { title: 'Own title' },
        'homepage/-index',
      ),
    ).toStrictEqual({
      heading: 'Marketing homepage',
      id: 'homepage/-index',
    });
  });

  it('draws the same two elements before and after the name arrives, and changes only the text', () => {
    const root = document.createElement('div');
    const draw = (nameOf?: (key: string) => string | undefined) =>
      render(
        <DocumentHeading
          documentKey="homepage/-index"
          nameOf={nameOf}
          strings={en}
        />,
        root,
      );
    draw(() => undefined);
    const heading = root.querySelector('h2');
    const id = root.querySelector('p.doc-id');
    expect(heading?.textContent).toBe('Homepage');
    draw(() => 'Marketing homepage');
    expect(root.querySelector('h2')).toBe(heading);
    expect(root.querySelector('p.doc-id')).toBe(id);
    expect(root.querySelectorAll('h2, p').length).toBe(2);
    expect(heading?.textContent).toBe('Marketing homepage');
    expect(id?.textContent).toBe('homepage/-index');
  });
});
