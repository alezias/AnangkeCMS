// Click-to-field: the bridge probes the page it is on, locates the fields the
// page shows, and reports them with preview:shown. A field the page reads but
// does not render (or renders past the token) has no body or head locator, but
// its allocated token path is still listed.
import type {
  ClickMessage,
  FieldPath,
  ProbeOptions,
  ShownMessage,
} from 'preview-protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { commands } from 'vitest/browser';
import {
  openPreview,
  type Preview,
  sampleContent,
  waitUntil,
} from './harness.ts';

interface SortedFixture {
  entries: { id: string; title: string; rank: number; image: string }[];
}

interface ProbeAnalysis {
  probeCards: Record<string, string[]>;
  liveCards: Record<string, string[]>;
  probeStructure: string[][];
  liveStructure: string[][];
  imageLocators: {
    path: (string | number)[];
    probeTag: string;
    probeCard: string | null;
    liveTag: string | null;
    liveCard: string | null;
  }[];
}

const MENU = 'data:src/config/menu.json';
const SOCIAL = 'data:src/config/social.json';

let preview: Preview | undefined;
afterEach(async () => {
  await commands.delayRenders(0);
  preview?.close();
  preview = undefined;
});

const shownOf = (p: Preview): ShownMessage[] =>
  p.messages.filter((m) => m.type === 'preview:shown') as ShownMessage[];

const clickMessage = async (
  p: Preview,
  selector: string,
): Promise<ClickMessage> => {
  const before = p.messages.length;
  // An SVG element has no click() of its own.
  await p.eval(
    `document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))`,
  );
  let found: ClickMessage | undefined;
  await waitUntil(async () => {
    found = p.messages
      .slice(before)
      .find(
        (message): message is ClickMessage => message.type === 'preview:click',
      );
    return found !== undefined;
  });
  return found!;
};

async function firstShown(p: Preview): Promise<ShownMessage> {
  await waitUntil(async () => shownOf(p).length > 0);
  return shownOf(p)[0]!;
}

/** The body paths of a document in a preview:shown answer, or undefined. */
const bodyPaths = (
  shown: ShownMessage,
  document: string,
): FieldPath[] | undefined => shown.documents[document]?.body;

describe('click-to-field', () => {
  /** A card whose link covers it, at the top left of the page: with a pseudo-element, or with an empty child. */
  const CARDS = `
    <style>
      .card { position: relative; z-index: 9999; background: white; width: 300px; height: 200px; margin: 0; }
      .card img { display: block; width: 300px; height: 100px; }
      .card p { margin: 0; height: 40px; }
      .card h3 { margin: 0; height: 40px; }
      .pseudo a::after, .child a span { content: ''; position: absolute; inset: 0; }
    </style>
    <div class="card KIND">
      <img alt="Cover"><p>Excerpt</p><h3><a href="/post">Heading</a></h3>
    </div>`;

  it.each([
    ['pseudo', ''],
    ['child', '<span></span>'],
  ])(
    'aims a click through a link stretched by its %s at what lies under it',
    async (kind, cover) => {
      preview = await openPreview('/contact');
      preview.editClicks(true);
      preview.post({});
      await firstShown(preview);
      const card = CARDS.replace('KIND', kind).replace(
        'Heading',
        `Heading${cover}`,
      );
      await preview.eval(
        `document.body.insertAdjacentHTML('afterbegin', ${JSON.stringify(card)})`,
      );
      /** A click at the middle of an element, on whatever the browser finds there. */
      const clickOver = async (selector: string) => {
        const before = preview!.messages.length;
        await preview!.eval(`(() => {
          scrollTo(0, 0);
          const box = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
          const x = box.left + box.width / 2, y = box.top + box.height / 2;
          document.elementFromPoint(x, y).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
        })()`);
        let found: ClickMessage | undefined;
        await waitUntil(async () => {
          found = preview!.messages
            .slice(before)
            .find((m): m is ClickMessage => m.type === 'preview:click');
          return found !== undefined;
        });
        return found!;
      };

      expect(await clickOver('.card img')).toMatchObject({
        tag: 'IMG',
        target: 'image',
        href: '/post',
      });
      expect(await clickOver('.card p')).toMatchObject({
        tag: 'P',
        text: 'Excerpt',
        href: '/post',
      });
      // The link's own words are the link's, also under its cover.
      const own = await clickOver('.card a');
      expect(['A', 'SPAN']).toContain(own.tag);
      expect(own.href).toBe('/post');
    },
  );

  /** Puts `html` at the start of the page and clicks, as a person would, on whatever the browser finds at a point: the
   *  middle of the element, or `inset` px in from its top left corner. */
  const clicksOn = async (html: string) => {
    preview = await openPreview('/contact');
    preview.editClicks(true);
    preview.post({});
    await firstShown(preview);
    await preview.eval(
      `document.body.insertAdjacentHTML('afterbegin', ${JSON.stringify(html)})`,
    );
    return async (selector: string, inset?: number): Promise<ClickMessage> => {
      const before = preview!.messages.length;
      await preview!.eval(`(() => {
        scrollTo(0, 0);
        const box = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
        const x = box.left + (${inset} ?? box.width / 2), y = box.top + (${inset} ?? box.height / 2);
        document.elementFromPoint(x, y).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
      })()`);
      let found: ClickMessage | undefined;
      await waitUntil(async () => {
        found = preview!.messages
          .slice(before)
          .find((m): m is ClickMessage => m.type === 'preview:click');
        return found !== undefined;
      });
      return found!;
    };
  };

  /** A card with a link over all of it, and a button laid over a large picture. */
  const LAID = `
    <style>
      .laid, .shot { position: relative; z-index: 9999; background: white; width: 300px; height: 200px; margin: 0; }
      .laid img { display: block; width: 300px; height: 100px; }
      .laid p, .laid h3 { margin: 0; height: 40px; }
      .over, .fill { position: absolute; inset: 0; }
      .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
      .shot img { display: block; width: 300px; height: 200px; }
      .shot a { position: absolute; top: 20px; left: 20px; padding: 30px; }
    </style>
    <div class="laid"><img alt="Cover"><p>Excerpt</p><h3>Heading</h3>LINK</div>
    <div class="shot"><img alt="Hero"><a href="/buy">LABEL</a></div>`;

  it.each([
    ['the link itself', '<a class="over" href="/post"></a>'],
    [
      'a child that holds only words for a screen reader',
      '<a href="/post"><span class="fill"><span class="sr">Read more</span></span></a>',
    ],
  ])('aims a click at what %s covers on a card', async (_, link) => {
    const click = await clicksOn(
      LAID.replace('LINK', link).replace('LABEL', 'Buy'),
    );
    expect(await click('.laid img')).toMatchObject({
      tag: 'IMG',
      href: '/post',
    });
    expect(await click('.laid h3')).toMatchObject({
      tag: 'H3',
      text: 'Heading',
      href: '/post',
    });
  });

  it.each([
    ['its own words', 'Buy'],
    ['words in a child', '<span>Buy</span>'],
  ])(
    "keeps a button's padding over a large picture the button's, with %s",
    async (_, label) => {
      const click = await clicksOn(
        LAID.replace('LINK', '').replace('LABEL', label),
      );
      expect(await click('.shot a', 5)).toMatchObject({
        tag: 'A',
        text: 'Buy',
        href: '/buy',
      });
    },
  );

  it('sends the mark that the preview build wrote', async () => {
    preview = await openPreview('/fixtures/empty-string');
    preview.editClicks(true);
    preview.post({});
    await firstShown(preview);
    expect(await clickMessage(preview, '#preview-mark')).toMatchObject({
      mark: 'fixtures/define-vars#label',
    });
  });

  /** Opens the contact page and keeps what each probe of it asks for. With `options`, the page is told them first,
   *  as the editor does after a page load. */
  const probeContact = async (options?: ProbeOptions) => {
    preview = await openPreview('/contact');
    await preview.eval(`(() => {
      const real = window.fetch;
      window.probes = [];
      window.fetch = (url, init) => {
        const { probe } = JSON.parse(init?.body ?? '{}');
        if (probe !== undefined) window.probes.push(probe);
        return real(url, init);
      };
    })()`);
    if (options !== undefined)
      document
        .querySelector<HTMLIFrameElement>('iframe[name="preview"]')
        ?.contentWindow?.postMessage(
          { type: 'preview:probe-options', options },
          preview.origin,
        );
    const started = performance.now();
    preview.post({});
    const shown = await firstShown(preview);
    console.log(
      `shown after ${Math.round(performance.now() - started)} ms (${options === undefined ? 'no list' : 'with the list'})`,
    );
    return { shown, probes: await preview.eval<unknown[]>('window.probes') };
  };

  it('probes a page again without the icon names, which change it, and once when told them', async () => {
    const first = await probeContact();
    expect(first.probes).toEqual([true, first.shown.options]);
    expect(shownOf(preview!)).toHaveLength(1);
    expect(first.shown.options?.exclude?.[SOCIAL]).toEqual(
      [0, 1, 2, 3].map((index) => ['main', index, 'icon']),
    );
    expect(bodyPaths(first.shown, SOCIAL)).toHaveLength(8);
    preview?.close();

    const again = await probeContact(first.shown.options);
    expect(again.probes).toEqual([first.shown.options]);
    expect(bodyPaths(again.shown, SOCIAL)).toHaveLength(8);
  });

  it('locates a title, a body paragraph, an image and a link on a post page', async () => {
    preview = await openPreview('/blog/blog-1');
    preview.post({});
    const shown = await firstShown(preview);

    expect(shown.complete).toBe(true);
    const body = bodyPaths(shown, 'blog/blog-1');
    expect(body).toBeDefined();
    // The title renders in the h1; the body renders through the markdown
    // pipeline; the cover (an image() field) renders as an <img>; the tags
    // render as links.
    expect(body).toEqual(
      expect.arrayContaining([
        ['data', 'title'],
        ['body'],
        ['data', 'cover'],
        ['data', 'tags', 0],
      ]),
    );
    // The author entry is read and rendered: its name is a located string.
    expect(bodyPaths(shown, 'authors/ana-torres')).toEqual(
      expect.arrayContaining([['name']]),
    );
  });

  it('gives the fields of a JSON data file their positions, and a click on a menu text its field', async () => {
    preview = await openPreview('/blog/blog-1');
    preview.editClicks(true);
    preview.post({});
    const shown = await firstShown(preview);
    expect(bodyPaths(shown, MENU)).toHaveLength(31);
    expect(
      await clickMessage(preview, 'footer a[href="/pricing"]'),
    ).toMatchObject({ document: MENU, path: ['footer', 0, 'menu', 0, 'text'] });
  });

  it('maps a click on the third paragraph of a post to its body, with the text of the paragraph and the place in it', async () => {
    preview = await openPreview('/blog/blog-1');
    preview.editClicks(true);
    preview.post({});
    await firstShown(preview);
    const before = preview.messages.length;
    // A click on the first letter of a word in the middle of the paragraph.
    await preview.eval(`(() => {
      const paragraph = document.querySelectorAll('.content > p')[2];
      paragraph.scrollIntoView({ block: 'center', behavior: 'instant' });
      const node = paragraph.firstChild;
      const start = node.data.indexOf('volutpat');
      const word = document.createRange();
      word.setStart(node, start);
      word.setEnd(node, start + 1);
      const box = word.getBoundingClientRect();
      paragraph.dispatchEvent(new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        clientX: box.left + 1,
        clientY: box.top + box.height / 2,
      }));
    })()`);
    const { messages } = preview;
    const clicked = () =>
      messages
        .slice(before)
        .find((item): item is ClickMessage => item.type === 'preview:click');
    await waitUntil(async () => clicked() !== undefined);
    const click = clicked()!;
    expect(click).toMatchObject({
      document: 'blog/blog-1',
      path: ['body'],
      text: expect.stringMatching(/^Nam ut rutrum ex, .* euismod\.$/),
    });
    expect(click.offset).toBe(click.text.indexOf('volutpat'));
  });

  it('goes to the item of a social icon in the footer, and a click on the icon opens that item', async () => {
    preview = await openPreview('/faq');
    preview.editClicks(true);
    preview.post({});
    const shown = await firstShown(preview);
    const links = [0, 1, 2, 3].map((item) => ['main', item, 'link']);
    expect(shown.documents[SOCIAL]?.landmarks?.footer).toEqual(
      expect.arrayContaining(links),
    );
    const icon = (item: number) =>
      `document.querySelectorAll('footer .social-icons a')[${item}]`;
    const inView = (item: number) =>
      preview!.eval<boolean>(`(() => {
        const box = ${icon(item)}.getBoundingClientRect();
        return box.height > 0 && box.top >= 0 && box.bottom <= innerHeight;
      })()`);
    expect(await inView(1)).toBe(false);
    expect(await preview.scrollTo(SOCIAL, ['main', 1, 'icon'])).toMatchObject({
      found: 'yes',
    });
    await waitUntil(() => inView(1));

    const click = await clickMessage(
      preview,
      'footer .social-icons li:nth-child(3) svg',
    );
    expect(click.document).toBe(SOCIAL);
    expect(click.path?.slice(0, 2)).toEqual(['main', 2]);
  });

  it('keeps every other position on a page that fails on the token of one field of a data file', async () => {
    preview = await openPreview('/fixtures/json-lookup');
    preview.editClicks(true);
    preview.post({});
    const shown = await firstShown(preview);

    expect(shown.complete).toBe(true);
    // The route left the one field out by itself, so the data files keep their tokens.
    expect(shown.options?.json).toBeUndefined();
    expect(bodyPaths(shown, 'blog/blog-1')).toEqual(
      expect.arrayContaining([['data', 'title']]),
    );
    expect(bodyPaths(shown, MENU)).toHaveLength(31);
    // The field left out has no position of its own, so the item it is in stands for it.
    expect(shown.documents[SOCIAL]?.skipped).toContainEqual([
      'main',
      0,
      'icon',
    ]);
    expect(await preview.scrollTo(SOCIAL, ['main', 0, 'icon'])).toMatchObject({
      found: 'yes',
    });
    expect(
      await preview.eval<string>(
        `document.querySelector('#lookup-name').textContent`,
      ),
    ).toBe('Facebook');
    expect(await clickMessage(preview, '#lookup-title')).toMatchObject({
      document: 'blog/blog-1',
      path: ['data', 'title'],
    });
  });

  it('reports a post the listing page does not render with no locator, complete', async () => {
    preview = await openPreview('/blog');
    preview.post({});
    const shown = await firstShown(preview);

    expect(shown.complete).toBe(true);
    // blog-1 is the oldest of five posts; the listing page paginates to four,
    // so it is read but never rendered: it has no body or head locator, though
    // its allocated tokens include the body path, so the field is not shown.
    expect(shown.documents['blog/blog-1']).toEqual({
      body: [],
      head: [],
      allocated: expect.arrayContaining([['body']]),
    });
    // The newest post is the featured one: its title is located.
    expect(bodyPaths(shown, 'blog/blog-5')).toEqual(
      expect.arrayContaining([['data', 'title']]),
    );
  });

  it('does not open or scroll to another card after an edit changes the sort order', async () => {
    const fixture = await sampleContent<SortedFixture>(
      'fixtures/define-vars.json',
    );
    preview = await openPreview('/fixtures/sorted');
    await preview.draft({ 'fixtures/define-vars': fixture });
    await firstShown(preview);
    const cards = '[data-sort="title"] [data-card]';
    const titles = () =>
      preview!.eval<string>(
        `[...document.querySelectorAll('${cards} h2')].map((title) => title.textContent).join()`,
      );
    expect(await titles()).toBe('Alpha,Mike,Zulu');

    preview.editClicks(true);
    const edited = {
      ...fixture,
      entries: fixture.entries.map((entry) =>
        entry.title === 'Zulu' ? { ...entry, title: 'Aardvark' } : entry,
      ),
    };
    await preview.draft({ 'fixtures/define-vars': edited });
    await waitUntil(async () => (await titles()) === 'Aardvark,Alpha,Mike');

    const click = await clickMessage(preview, `${cards} h2`);
    expect(click.text).toBe('Aardvark');
    // Either the field is known and is the renamed card's, or the text alone is sent.
    expect([undefined, ['entries', 0, 'title']]).toContainEqual(click.path);
  });

  it.each([
    [
      'a tag page',
      '/tags/design',
      '.post h2 a',
      /^blog\/blog-\d$/,
      ['data', 'title'],
    ],
    [
      'a post addressed by a field of its own',
      '/fixtures/post-first-note',
      '#post-title',
      /^fixtures\/define-vars$/,
      ['title'],
    ],
  ])('finds a field on %s', async (_name, path, selector, document, field) => {
    preview = await openPreview(path);
    preview.post({});
    await firstShown(preview);
    preview.editClicks(true);
    const click = await clickMessage(preview, selector);
    expect(click.document).toMatch(document);
    expect(click.path).toEqual(field);
  });

  it('keeps the fixture page order and each image locator with its card when sorted by title and rank', async () => {
    const path = '/fixtures/sorted';
    preview = await openPreview(path);
    preview.post({});
    await firstShown(preview);
    const analysis = JSON.parse(
      await preview.eval<string>(`(async () => {
        const path = ${JSON.stringify(path)};
        const frame = window.name.replace(/^avc-frame:/, '');
        const response = await fetch('/__preview/render?path=' + encodeURIComponent(path), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Preview-Frame': frame,
          },
          body: JSON.stringify({ documents: {}, media: {}, probe: true }),
          cache: 'no-store',
          credentials: 'same-origin',
        });
        const probe = await response.json();
        const probeDoc = new DOMParser().parseFromString(probe.html, 'text/html');
        const cardId = (card) =>
          (card?.getAttribute('data-card') ?? '').replace(/ xcms[0-9a-z]+x$/i, '');
        const cardsOf = (root) => [...root.querySelectorAll('[data-card]')];
        const cardsBySort = (root) =>
          Object.fromEntries(['title', 'rank'].map((sort) => [
            sort,
            [...root.querySelectorAll('[data-sort="' + sort + '"] [data-card]')].map(cardId),
          ]));
        const structureOf = (root) => cardsOf(root).map((card) => [
          cardId(card),
          [...card.querySelectorAll('*')].map((element) => element.tagName),
        ]);
        const imageLocators = [];
        for (const [token, entry] of Object.entries(probe.probe.tokens)) {
          if (entry.document !== 'fixtures/define-vars' || entry.path.at(-1) !== 'image')
            continue;
          const probeElements = [...probeDoc.body.querySelectorAll('*')].filter((element) =>
            [...element.attributes].some((attribute) => attribute.value.includes(token)),
          );
          for (const probeElement of probeElements) {
            const indexes = [];
            let node = probeElement;
            while (node && node !== probeDoc.body) {
              const parent = node.parentElement;
              if (!parent) break;
              indexes.push(Array.prototype.indexOf.call(parent.children, node));
              node = parent;
            }
            indexes.reverse();
            let live = document.body;
            for (const index of indexes) live = live?.children[index] ?? null;
            imageLocators.push({
              path: entry.path,
              probeTag: probeElement.tagName,
              probeCard: probeElement.closest('[data-card]') ? cardId(probeElement.closest('[data-card]')) : null,
              liveTag: live?.tagName ?? null,
              liveCard: live?.closest('[data-card]') ? cardId(live.closest('[data-card]')) : null,
            });
          }
        }
        return JSON.stringify({
          probeCards: cardsBySort(probeDoc),
          liveCards: cardsBySort(document),
          probeStructure: structureOf(probeDoc),
          liveStructure: structureOf(document),
          imageLocators,
        });
      })()`),
    ) as ProbeAnalysis;
    const fixture = await sampleContent<SortedFixture>(
      'fixtures/define-vars.json',
    );
    const byTitle = [...fixture.entries]
      .sort((a, b) => (a.title < b.title ? -1 : a.title > b.title ? 1 : 0))
      .map((entry) => entry.id);
    const byRank = [...fixture.entries]
      .sort((a, b) => a.rank - b.rank)
      .map((entry) => entry.id);
    expect(analysis.probeCards).toEqual({ title: byTitle, rank: byRank });
    expect(analysis.liveCards).toEqual({ title: byTitle, rank: byRank });
    expect(analysis.probeStructure).toEqual(analysis.liveStructure);
    expect(analysis.imageLocators).toHaveLength(fixture.entries.length * 2);
    for (const locator of analysis.imageLocators) {
      const index = locator.path[1] as number;
      const entry = fixture.entries[index];
      expect(entry).toBeDefined();
      expect(locator.probeTag).toBe('IMG');
      expect(locator.liveTag).toBe('IMG');
      expect(locator.probeCard).toBe(entry?.id);
      expect(locator.liveCard).toBe(entry?.id);
    }
  });

  it('leaves an empty string field unmarked and keeps the probe element tree', async () => {
    const path = '/fixtures/empty-string';
    preview = await openPreview(path);
    preview.post({});
    const shown = await firstShown(preview);
    expect(shown.complete).toBe(true);
    const paths = shown.documents['fixtures/define-vars']?.body ?? [];
    expect(paths.some((fieldPath) => fieldPath.join('.') === 'empty')).toBe(
      false,
    );
    const analysis = JSON.parse(
      await preview.eval<string>(`(async () => {
        const path = ${JSON.stringify(path)};
        const frame = window.name.replace(/^avc-frame:/, '');
        const response = await fetch('/__preview/render?path=' + encodeURIComponent(path), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Preview-Frame': frame,
          },
          // The page's menu and footer come from data files: this is about the collection's field.
          body: JSON.stringify({ documents: {}, media: {}, probe: { json: false } }),
          cache: 'no-store',
          credentials: 'same-origin',
        });
        const probe = await response.json();
        const probeDoc = new DOMParser().parseFromString(probe.html, 'text/html');
        const tags = (root) => [...root.querySelectorAll('*')].map((element) => element.tagName);
        return JSON.stringify({
          probeTags: tags(probeDoc.body),
          liveTags: tags(document.body),
          hiddenBranch: document.getElementById('empty-text') === null,
          probeHasToken: probe.html.includes('xcms'),
        });
      })()`),
    ) as {
      probeTags: string[];
      liveTags: string[];
      hiddenBranch: boolean;
      probeHasToken: boolean;
    };
    expect(analysis.hiddenBranch).toBe(true);
    expect(analysis.probeHasToken).toBe(false);
    expect(analysis.probeTags).toEqual(analysis.liveTags);
  });

  const PATH = '/fixtures/cross-doc';
  const TOGGLE = {
    'blog/blog-1': {
      data: { title: 'Toggle', draft: true },
      body: 'Toggle body.',
    },
  };
  // The change makes the page probe twice, and a held click waits 5 s at most: both renders fit in it.
  const HOLD_MS = 1500;

  async function armedCrossDocumentPage(): Promise<{
    page: Preview;
    documents: string[];
  }> {
    const page = await openPreview(PATH);
    preview = page;
    const initial = await page.draft({});
    const documents =
      initial.type === 'preview:rendered' ? initial.documents : [];
    await firstShown(page);
    page.editClicks(true);
    await waitUntil(async () => shownOf(page).length >= 2);
    return { page, documents };
  }

  it('does not map a cross-document same-tag image sibling and remaps after the probe', async () => {
    const { page, documents } = await armedCrossDocumentPage();
    await commands.delayRenders(HOLD_MS);
    const rendered = await page.draft(TOGGLE);
    expect(rendered).toMatchObject({ type: 'preview:rendered' });
    if (rendered.type === 'preview:rendered')
      expect(rendered.documents).toEqual(documents);
    await waitUntil(() =>
      page.eval<boolean>("document.getElementById('promo-image') !== null"),
    );
    expect(await clickMessage(page, '#promo-image')).toEqual({
      type: 'preview:click',
      text: '',
      tag: 'IMG',
      x: expect.any(Number),
      y: expect.any(Number),
      target: 'image',
    });
    // The click had no position to trust, so it waited for the probe that the change owes.
    expect(shownOf(page)).toHaveLength(3);
    expect(shownOf(page).at(-1)?.complete).toBe(true);
    expect(await clickMessage(page, '#b-image')).toEqual({
      type: 'preview:click',
      document: 'blog/blog-2',
      path: ['data', 'image'],
      // The page's other documents, which the layout shows around the post.
      near: expect.any(Array),
      others: expect.any(Array),
      text: '',
      tag: 'IMG',
      x: expect.any(Number),
      y: expect.any(Number),
      target: 'image',
    });
    expect(await clickMessage(page, '#promo-image')).toEqual({
      type: 'preview:click',
      text: '',
      tag: 'IMG',
      x: expect.any(Number),
      y: expect.any(Number),
      target: 'image',
    });
  });

  it('does not map a cross-document same-tag Markdown sibling and remaps after the probe', async () => {
    const { page, documents } = await armedCrossDocumentPage();
    await commands.delayRenders(HOLD_MS);
    const rendered = await page.draft(TOGGLE);
    expect(rendered).toMatchObject({ type: 'preview:rendered' });
    if (rendered.type === 'preview:rendered')
      expect(rendered.documents).toEqual(documents);
    await waitUntil(() =>
      page.eval<boolean>("document.getElementById('promo-body') !== null"),
    );
    expect(await clickMessage(page, '#promo-body')).toEqual({
      type: 'preview:click',
      text: 'Promo',
      tag: 'P',
      x: expect.any(Number),
      y: expect.any(Number),
      target: 'text',
    });
    // The click had no position to trust, so it waited for the probe that the change owes.
    expect(shownOf(page)).toHaveLength(3);
    expect(shownOf(page).at(-1)?.complete).toBe(true);
    const mapped = await clickMessage(page, '#body-slot p:not(#promo-body)');
    expect(mapped).toEqual({
      type: 'preview:click',
      document: 'blog/blog-2',
      path: ['body'],
      // The page's other documents, which the layout shows around the post.
      near: expect.any(Array),
      others: expect.any(Array),
      text: expect.stringContaining('Nemo vel'),
      tag: 'P',
      x: expect.any(Number),
      y: expect.any(Number),
      target: 'text',
    });
    expect(await clickMessage(page, '#promo-body')).toEqual({
      type: 'preview:click',
      text: 'Promo',
      tag: 'P',
      x: expect.any(Number),
      y: expect.any(Number),
      target: 'text',
    });
  });
});
