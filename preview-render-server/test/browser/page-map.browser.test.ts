// The page map in a real browser, with real boxes: one page per shape of content, with the answers written beside it, and
// the pages of the sample site. On all of them the same checks hold, whatever a page looks like.
import {
  type FieldPath,
  isObject,
  type RenderResponse,
} from 'preview-protocol';
import { afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import { commands } from 'vitest/browser';
import {
  buildLocators,
  elementHash,
  elementKey,
  hashPositions,
  showsProbeText,
  showsValue,
} from '../../src/client/locate.ts';
import { evidenceOf, isUnseen } from '../../src/client/page-evidence.ts';
import { buildPageMap, type PageMap } from '../../src/client/page-map.ts';
import type { Evidence, Field } from '../../src/client/page-nodes.ts';
import {
  carriedOnly,
  nesting,
  nodesOf,
  oneAnswer,
  roundTrip,
  unlikeLists,
} from '../page-map/checks.ts';
import { addressOf, fieldOf, pageOf, textsOf } from '../page-map/page-of.ts';
import { SHAPES } from '../page-map/shapes.ts';

declare module 'vitest/browser' {
  interface BrowserCommands {
    postRender: (
      baseUrl: string,
      path: string,
      body: unknown,
    ) => Promise<string | undefined>;
    pagePaths: (baseUrl: string) => Promise<string[]>;
  }
}

const EMPTY = { roundTrip: [], oneAnswer: [], nesting: [], carriedOnly: [] };

const brokenIn = (
  map: PageMap,
  evidence: readonly Evidence[],
  fields: Iterable<Field>,
  own: string | undefined,
) => ({
  roundTrip: roundTrip(map, evidence),
  oneAnswer: oneAnswer(map, fields, isUnseen),
  nesting: nesting(map, own),
  carriedOnly: carriedOnly(map, evidence),
});

afterEach(() => {
  document.body.innerHTML = '';
});

describe('one page per shape', () => {
  it.each(SHAPES.map((shape) => [shape.name, shape] as const))(
    '%s',
    (_, shape) => {
      const page = pageOf(shape, isUnseen);
      const fields = Object.keys(shape.expect);
      const clicks = Object.keys(shape.clicks ?? {});
      expect({
        fields: Object.fromEntries(
          fields.map((key) => [key, page.answer(key)]),
        ),
        clicks: Object.fromEntries(clicks.map((id) => [id, page.click(id)])),
      }).toEqual({ fields: shape.expect, clicks: shape.clicks ?? {} });
      const texts = textsOf(shape);
      const all = [...new Set([...fields, ...texts])];
      expect(
        brokenIn(page.map, page.input.evidence, all.map(fieldOf), shape.own),
      ).toEqual({
        ...EMPTY,
        nesting: shape.outside ?? [],
      });
      expect(unlikeLists(page.map)).toEqual(shape.unlike ?? []);

      // Typing in one field changes the answer of no other. Where the markers put the page in another order, the typed text
      // was found by itself: it is lost until the next marker render, and what is no longer sure without it has no element.
      const before = pageOf(shape, isUnseen);
      const answers = all.map((key) => ({
        key,
        answer: before.answer(key),
        exact: before.exact(key),
      }));
      for (const typed of texts) {
        const after = pageOf(shape, isUnseen, { [typed]: 'Words just typed' });
        const changed = answers.flatMap(({ key, answer, exact }) => {
          const now = after.answer(key);
          const isLost = shape.marked && ['page', 'none'].includes(now);
          return key === typed || after.exact(key) === exact || isLost
            ? []
            : [`${key}: ${answer} -> ${now}`];
        });
        expect(changed).toEqual(shape.typing?.[typed] ?? []);
      }
    },
  );
});

describe('the pages of the sample site', () => {
  /** The lists of the site whose items stand in elements of different kinds, by page. */
  const UNLIKE: Record<string, string[]> = {};
  let paths: string[];
  beforeAll(async () => {
    paths = await commands.pagePaths(inject('baseUrl'));
  });

  const render = async (
    path: string,
    documents: Record<string, unknown>,
    probe?: true,
  ): Promise<RenderResponse | undefined> => {
    const answer = await commands.postRender(inject('baseUrl'), path, {
      documents,
      media: {},
      ...(probe && { probe }),
    });
    return answer && JSON.parse(answer);
  };

  /** Draws a render in a frame of its own, with the site's styles and without its scripts. */
  const draw = async (html: string): Promise<Window & typeof globalThis> => {
    const page = new DOMParser().parseFromString(html, 'text/html');
    for (const script of page.querySelectorAll(
      'script:not([type="application/json"], [type="application/ld+json"])',
    )) {
      // Its place counts: a position is a chain of indexes.
      script.replaceWith(page.createElement('script'));
    }
    const base = page.createElement('base');
    base.href = inject('baseUrl');
    page.head.prepend(base);
    const frame = document.createElement('iframe');
    frame.width = '1280';
    frame.height = '900';
    const loaded = new Promise((resolve) => {
      frame.addEventListener('load', resolve, { once: true });
    });
    frame.srcdoc = `<!doctype html>${page.documentElement.outerHTML}`;
    document.body.append(frame);
    await loaded;
    return frame.contentWindow as Window & typeof globalThis;
  };

  const valueAt = (value: unknown, path: FieldPath): unknown =>
    path.reduce<unknown>(
      (at, key) =>
        Array.isArray(at) || isObject(at)
          ? (at as Record<string | number, unknown>)[key]
          : undefined,
      value,
    );

  /** The map of a render, by the positions of a marker render. `drafts` are the documents the render has unsaved. */
  const mapOf = async (
    now: RenderResponse | undefined,
    marked: RenderResponse | undefined,
    drafts: Record<string, unknown> = {},
  ) => {
    if (!now || !marked) throw new Error('no render of the page');
    const win = await draw(now.html);
    const tokens = marked.probe?.tokens ?? {};
    const located = buildLocators(win, marked.html, tokens);
    const hashes = hashPositions(
      win,
      now.html,
      [...located.values()].flatMap(({ locators }) => locators),
      marked.html,
    );
    const found = evidenceOf(win.document, {
      tokens,
      located,
      trusted: (element, locator, { kind, document: key, path }) => {
        const hash = hashes.get(elementKey(locator.tagName, locator.indexes));
        if (kind === 'image' || kind === 'markdown') return hash !== undefined;
        const value = valueAt(drafts[key], path);
        return (
          hash === elementHash(element) &&
          (showsProbeText(element, kind, locator) ||
            showsValue(element, kind, value, locator.attribute))
        );
      },
    });
    const map = buildPageMap({
      ...found,
      body: win.document.body,
      references: marked.probe?.references ?? [],
      own: marked.own?.document,
      hidden: isUnseen,
    });
    const fields = [
      ...Object.values(tokens),
      ...Object.entries(marked.probe?.skipped ?? {}).flatMap(([key, list]) =>
        list.map((path) => ({ document: key, path })),
      ),
    ];
    return { map, evidence: found.evidence, fields };
  };

  it('hold the checks', async () => {
    expect(paths.length).toBeGreaterThan(20);
    const broken: Record<string, unknown> = {};
    const unlike: Record<string, string[]> = {};
    const unanswered: string[] = [];
    let shown = 0;
    let cards = 0;
    for (const path of paths) {
      const marked = await render(path, {}, true);
      if (!marked) {
        unanswered.push(path);
        continue;
      }
      const { map, evidence, fields } = await mapOf(
        await render(path, {}),
        marked,
      );
      const found = brokenIn(map, evidence, fields, marked.own?.document);
      if (Object.values(found).some(({ length }) => length))
        broken[path] = found;
      const lists = unlikeLists(map);
      if (lists.length) unlike[path] = lists;
      shown += fields.filter(
        (field) => map.resolve(field.document, field.path).step === 'own',
      ).length;
      cards += nodesOf(map).filter(
        (node) => node.target !== undefined && map.placesOf(node).length,
      ).length;
      document.body.innerHTML = '';
    }
    // An address made from a content value is not there when the values are markers.
    expect(unanswered.filter((path) => !path.startsWith('/tags/'))).toEqual([]);
    expect(broken).toEqual({});
    expect(unlike).toEqual(UNLIKE);
    // The checks say nothing of a map that is empty, or of a render that names no reference.
    expect(shown).toBeGreaterThan(500);
    expect(cards).toBeGreaterThan(10);
  }, 240_000);

  it('keep every other answer while a text is typed', async () => {
    const path = '/landing/home-v2';
    const key = 'landing/home-v2';
    const marked = await render(path, {}, true);
    const saved = JSON.parse(
      await commands.readFile(`../sample-site/src/content/${key}.json`),
    ) as { blocks: Record<string, unknown>[] };
    const typed = saved.blocks.findIndex(
      ({ title }) => title === 'What customers say',
    );
    expect(typed).toBeGreaterThanOrEqual(0);
    const address = `${key}#blocks.${typed}.title`;
    const drafts = {
      [key]: {
        ...saved,
        blocks: saved.blocks.map((block, index) =>
          index === typed ? { ...block, title: 'Words just typed' } : block,
        ),
      },
    };
    const answersOf = ({ map, fields }: Awaited<ReturnType<typeof mapOf>>) =>
      fields
        .filter((field) => addressOf(field) !== address)
        .map(({ document: name, path: at }) => {
          const { step, element } = map.resolve(name, at);
          const all = element?.ownerDocument.querySelectorAll('*') ?? [];
          return `${addressOf({ document: name, path: at })}: ${step} ${Array.prototype.indexOf.call(all, element)}`;
        });
    const before = answersOf(await mapOf(await render(path, {}), marked));
    const after = await mapOf(await render(path, drafts), marked, drafts);
    expect(answersOf(after)).toEqual(before);
    expect(after.map.resolve(key, ['blocks', typed, 'title'])).toMatchObject({
      step: 'own',
      element: { textContent: expect.stringContaining('Words just typed') },
    });
  });
});
