// @vitest-environment happy-dom
import { render } from 'preact';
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
      heading: 'Editing First post',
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
      'Editing Own title',
    );
    expect(shown(undefined, { title: 'Own title' }).heading).toBe(
      'Editing Own title',
    );
  });

  it('names the document by its id made readable when it has no fields to name it', () => {
    expect(shown(() => undefined, { count: 3 }).heading).toBe('Editing A');
    expect(shown(undefined, undefined, 'blog/first-post').heading).toBe(
      'Editing First post',
    );
    expect(shown(undefined, undefined, 'homepage/-index').heading).toBe(
      'Editing Homepage',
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
      heading: 'Editing Marketing homepage',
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
    expect(heading?.textContent).toBe('Editing Homepage');
    draw(() => 'Marketing homepage');
    expect(root.querySelector('h2')).toBe(heading);
    expect(root.querySelector('p.doc-id')).toBe(id);
    expect(root.querySelectorAll('h2, p').length).toBe(2);
    expect(heading?.textContent).toBe('Editing Marketing homepage');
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

describe("DocumentHeading's button to the page", () => {
  it('opens the page, and is not drawn for a document with none', () => {
    const onOpenPage = vi.fn();
    const root = document.createElement('div');
    const heading = (open?: () => void) =>
      render(
        <DocumentHeading documentKey="blog/a" onOpenPage={open} strings={en} />,
        root,
      );
    heading(onOpenPage);
    const button = root.querySelector('button');
    expect(button?.textContent).toBe(en.openItsPage);
    button?.click();
    expect(onOpenPage).toHaveBeenCalledOnce();
    heading(undefined);
    expect(root.querySelector('button')).toBeNull();
  });
});
