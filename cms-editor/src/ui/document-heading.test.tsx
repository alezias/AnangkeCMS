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

  it('shows the readable name with the key under it', () => {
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

  it('draws the key line from the first draw, whatever is known of the name', () => {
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

  it('shows the shared-document note under a data document, and under no collection entry', () => {
    const noteOf = (documentKey: string) => {
      const root = document.createElement('div');
      render(<DocumentHeading documentKey={documentKey} strings={en} />, root);
      return root.querySelector('p.doc-shared')?.textContent ?? null;
    };
    expect(noteOf('data:src/config/site.json')).toBe(en.sharedDocumentNote);
    expect(noteOf('blog/a')).toBeNull();
  });
});

describe("DocumentHeading's link to the page", () => {
  const drawn = () => {
    const root = document.createElement('section');
    document.body.append(root);
    const heading = (show?: () => void) =>
      void act(() =>
        render(
          <DocumentHeading
            documentKey="blog/a"
            onShowPage={show}
            strings={en}
          />,
          root,
        ),
      );
    return { root, heading };
  };

  it("shows the page from the end of the key's line, and is not drawn with nothing to show", () => {
    const onShowPage = vi.fn();
    const { root, heading } = drawn();
    void heading(onShowPage);
    const link = root.querySelector<HTMLButtonElement>('.doc-key > button');
    expect(link?.textContent).toBe(en.showInPreview);
    expect(link?.type).toBe('button');
    link?.click();
    expect(onShowPage).toHaveBeenCalledOnce();
    void heading(undefined);
    expect(root.querySelector('button')).toBeNull();
    root.remove();
  });

  it('gives its focus to the name when it goes away', () => {
    const { root, heading } = drawn();
    void heading(vi.fn());
    root.querySelector('button')?.focus();
    void heading(undefined);
    expect(document.activeElement).toBe(root.querySelector('h2'));
    root.remove();
  });

  it('leaves the focus where it is when it goes away without it', () => {
    const { root, heading } = drawn();
    void heading(vi.fn());
    const elsewhere = document.createElement('input');
    root.append(elsewhere);
    elsewhere.focus();
    void heading(undefined);
    expect(document.activeElement).toBe(elsewhere);
    root.remove();
  });
});
