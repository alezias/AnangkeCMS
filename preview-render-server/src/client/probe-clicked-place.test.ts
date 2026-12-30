// @vitest-environment happy-dom

// Which place of a field the box goes round when the field was marked by a click on one of its places. The place that was
// clicked is the one, while the field stays marked; another field, a cleared mark, a field opened from the form, a removed
// element and a reset give the page map's place back.
import type {
  FieldPath,
  PageMessage,
  ProbePictures,
  ProbeToken,
} from 'preview-protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type ProbeBridge, startProbe } from './probe.ts';

// The elements a scroll goes to are recorded: the one the box goes round.
const revealed = vi.hoisted((): Element[] => []);
vi.mock('./landing.ts', () => ({
  boxOf: (element: Element) => element,
  isInView: () => true,
  revealElement: (element: Element) => {
    revealed.push(element);
  },
}));

// The box is drawn by the outline module, which these tests replace: they record the element each box goes round.
const outlined = vi.hoisted(() => ({ boxes: [] as (Element | undefined)[] }));
vi.mock('./outline.ts', () => ({
  createOutline: () => ({
    show: (box: Element | undefined) => {
      outlined.boxes.push(box);
    },
    corner: () => {},
    added: () => {},
    itemOf: () => undefined,
    end: () => {},
    point: () => {},
    hear: () => {},
    tint: () => undefined,
  }),
}));

interface Spec {
  tokens: Record<string, ProbeToken>;
  /** The page as the probe renders it, with the tokens in it. */
  probed: string;
  /** The page as the visitor sees it. */
  shown: string;
  documents: Record<string, unknown>;
  /** The pictures the probe finds by their address, when the page has any. */
  pictures?: ProbePictures;
}

// A notice whose heading and picture the page shows twice: in the header and again in the footer.
const NOTICE = 'data:src/config/notice.json';
const OTHER = 'data:src/config/hours.json';
const HEADING: FieldPath = ['heading'];
const PICTURE: FieldPath = ['picture'];
const NOTICE_DATA = { heading: 'Harbour notice', picture: '/harbour.png' };
const notice = (heading: string, picture: string): string =>
  `<header><h2>${heading}</h2><img src="${picture}" alt=""></header><main><p>Tide times</p></main><footer><h2>${heading}</h2><img src="${picture}" alt=""></footer>`;
const NOTICE_SPEC: Spec = {
  tokens: {
    xcms1x: { document: NOTICE, path: HEADING, kind: 'string' },
    xcms2x: { document: NOTICE, path: PICTURE, kind: 'image' },
  },
  probed: notice('xcms1x Harbour notice', 'xcms2x'),
  shown: notice('Harbour notice', '/harbour.png'),
  documents: { [NOTICE]: NOTICE_DATA },
};

// A Markdown body that the page shows once, in two paragraphs.
const POST = 'blog/a';
const BODY: FieldPath = ['body'];
const BODY_SPEC: Spec = {
  tokens: { xcms1x: { document: POST, path: BODY, kind: 'markdown' } },
  probed: '<main><p>xcms1x Low water</p><p>Rope</p></main>',
  shown: '<main><p>Low water</p><p>Rope</p></main>',
  documents: { [POST]: { data: {}, body: 'Low water\n\nRope' } },
};

let probe: ProbeBridge | undefined;
let sent: PageMessage[] = [];
let idle: (() => void)[] = [];

beforeEach(() => {
  // happy-dom has no layout: every element gets a box, so none counts as hidden.
  vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([
    { width: 10, height: 10 },
  ] as unknown as DOMRectList);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    width: 10,
    height: 10,
  } as DOMRect);
});
afterEach(() => {
  probe?.reset();
  probe = undefined;
  outlined.boxes.length = 0;
  revealed.length = 0;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

/** The page that the next probe answers for. */
let answer: Spec = NOTICE_SPEC;

/** Shows a page with Edit on, and runs its first probe. */
async function open(spec: Spec = NOTICE_SPEC): Promise<ProbeBridge> {
  sent = [];
  idle = [];
  answer = spec;
  const win = window as Window & typeof globalThis;
  Object.assign(win, {
    requestIdleCallback: (callback: () => void) => idle.push(callback),
    fetch: async () =>
      Response.json({
        html: `<html><head></head><body>${answer.probed}</body></html>`,
        probe: {
          tokens: answer.tokens,
          capped: false,
          pictures: answer.pictures,
        },
      }),
  });
  const bridge = startProbe({
    win,
    send: (message) => sent.push(message),
    currentPath: () => '/',
    frame: 'frame',
    loadOutline: () => import('./outline.ts'),
    loadClick: () => import('./click.ts'),
  });
  probe = bridge;
  bridge.handle({ type: 'preview:edit-clicks', on: true });
  document.body.innerHTML = spec.shown;
  bridge.rendered(
    '/',
    Object.keys(spec.documents),
    { documents: spec.documents, media: {} },
    `<html><body>${spec.shown}</body></html>`,
  );
  idle.shift()?.();
  await vi.waitFor(() =>
    expect(sent.some(({ type }) => type === 'preview:shown')).toBe(true),
  );
  return bridge;
}

const editing = (path: FieldPath, document = NOTICE) => ({
  kind: 'editing',
  document,
  path,
});

/** Marks a field as the editor does, and returns the element its box went round. */
async function mark(
  bridge: ProbeBridge,
  message: object,
): Promise<Element | undefined> {
  const before = outlined.boxes.length;
  bridge.handle({ type: 'preview:highlight', ...message });
  await vi.waitFor(() => expect(outlined.boxes.length).toBeGreaterThan(before));
  return outlined.boxes.at(-1);
}

/** Renders the page again as `html`, under a new key, so that a probe runs, and waits for its answer. */
async function probeAgain(bridge: ProbeBridge, html: string): Promise<void> {
  const shownBefore = sent.filter(
    ({ type }) => type === 'preview:shown',
  ).length;
  bridge.rendered(
    '/',
    [NOTICE, OTHER],
    { documents: { [NOTICE]: NOTICE_DATA, [OTHER]: {} }, media: {} },
    `<html><body>${html}</body></html>`,
  );
  idle.shift()?.();
  await vi.waitFor(() =>
    expect(sent.filter(({ type }) => type === 'preview:shown')).toHaveLength(
      shownBefore + 1,
    ),
  );
}

/** A click on an element, with the answer the page sent for it. */
function click(element: Element) {
  element.dispatchEvent(
    new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      clientX: 3,
      clientY: 4,
    }),
  );
  const message = sent.at(-1);
  if (message?.type !== 'preview:click') throw new Error('no click was sent');
  return message;
}

const select = (selector: string): Element => {
  const element = document.querySelector(selector);
  if (element === null) throw new Error(`no element ${selector}`);
  return element;
};

describe.each([
  ['a heading', 'footer h2', 'header h2', HEADING],
  ['a picture', 'footer img', 'header img', PICTURE],
])('%s shown in the header and in the footer', (_name, second, first, path) => {
  it('goes round the place that was clicked, and the first place before a click', async () => {
    const bridge = await open();
    expect(await mark(bridge, editing(path))).toBe(select(first));
    expect(click(select(second))).toMatchObject({ document: NOTICE, path });
    expect(await mark(bridge, editing(path))).toBe(select(second));
  });

  it('scrolls to the place that was clicked, as the box goes round it', async () => {
    const bridge = await open();
    click(select(second));
    await mark(bridge, editing(path));
    bridge.handle({
      type: 'preview:scroll-to',
      requestId: 1,
      document: NOTICE,
      path,
    });
    expect(revealed).toStrictEqual([select(second)]);
  });

  it('keeps the place that was clicked when a new probe answers', async () => {
    const bridge = await open();
    click(select(second));
    await mark(bridge, editing(path));
    await probeAgain(bridge, NOTICE_SPEC.shown);
    expect(outlined.boxes.at(-1)).toBe(select(second));
  });

  it('keeps the place that was clicked when the editor clears the mark and marks the field again', async () => {
    const bridge = await open();
    await mark(bridge, editing(path));
    click(select(second));
    bridge.handle({ type: 'preview:highlight', kind: 'none' });
    expect(await mark(bridge, editing(path))).toBe(select(second));
  });

  it('keeps the place that was clicked when the editor marks the field after a clear that came first', async () => {
    const bridge = await open();
    await mark(bridge, editing(path));
    bridge.handle({ type: 'preview:highlight', kind: 'none' });
    click(select(second));
    expect(await mark(bridge, editing(path))).toBe(select(second));
  });

  it('goes back to the first place once the field is opened from the form', async () => {
    const bridge = await open();
    click(select(second));
    await mark(bridge, editing(path));
    await mark(bridge, { kind: 'none' });
    expect(await mark(bridge, editing(path))).toBe(select(first));
  });

  it('goes back to the first place once another field was marked', async () => {
    const bridge = await open();
    click(select(second));
    await mark(bridge, editing(path));
    const other = path === HEADING ? PICTURE : HEADING;
    await mark(bridge, editing(other));
    expect(await mark(bridge, editing(path))).toBe(select(first));
  });

  it('goes back to the first place when the element that was clicked is gone', async () => {
    const bridge = await open();
    click(select(second));
    await mark(bridge, editing(path));
    // The page drops its footer, and the next probe finds the header alone.
    const beforeFooter = (html: string) =>
      html.slice(0, html.indexOf('<footer>'));
    select('footer').remove();
    answer = { ...NOTICE_SPEC, probed: beforeFooter(NOTICE_SPEC.probed) };
    await probeAgain(bridge, beforeFooter(NOTICE_SPEC.shown));
    expect(outlined.boxes.at(-1)).toBe(select(first));
  });
});

describe('a heading shown twice', () => {
  it('keeps the place that was clicked while the heading is typed', async () => {
    const bridge = await open();
    click(select('footer h2'));
    await mark(bridge, editing(HEADING));
    for (const heading of document.querySelectorAll('h2'))
      heading.textContent = 'Harbour notices';
    bridge.rendered(
      '/',
      [NOTICE],
      {
        documents: { [NOTICE]: { ...NOTICE_DATA, heading: 'Harbour notices' } },
        media: {},
      },
      `<html><body>${notice('Harbour notices', '/harbour.png')}</body></html>`,
    );
    expect(
      await mark(bridge, {
        ...editing(HEADING),
        tag: 'Heading: Harbour notices',
      }),
    ).toBe(select('footer h2'));
  });

  it('gives a chosen field the place the map has, whatever was clicked', async () => {
    const bridge = await open();
    const chosen = { ...editing(HEADING), chosen: OTHER };
    expect(await mark(bridge, chosen)).toBe(select('header h2'));
    click(select('footer h2'));
    expect(await mark(bridge, chosen)).toBe(select('header h2'));
  });
});

// A site's logo, as the sample site shows it: the header and the footer both show the picture of its config field, and the
// header also shows the site's name in the picture's words.
const CONFIG = 'data:src/config/config.json';
const LOGO: FieldPath = ['site', 'logo'];
const LOGO_TEXT: FieldPath = ['site', 'logo_text'];
const LOGO_SPEC: Spec = {
  tokens: { xcmsfx: { document: CONFIG, path: LOGO_TEXT, kind: 'string' } },
  probed:
    '<header><a href="/" class="navbar-brand"><img src="/logo.png" alt="xcmsfx"></a></header><main><p>Tide times</p></main><footer><a href="/" aria-label="Sample Studio"><img src="/logo.png" alt=""></a></footer>',
  shown:
    '<header><a href="/" class="navbar-brand"><img src="/logo.png" alt="Sample Studio"></a></header><main><p>Tide times</p></main><footer><a href="/" aria-label="Sample Studio"><img src="/logo.png" alt=""></a></footer>',
  documents: {
    [CONFIG]: { site: { logo: '/logo.png', logo_text: 'Sample Studio' } },
  },
  pictures: { fields: [{ document: CONFIG, path: LOGO, value: '/logo.png' }] },
};

describe('a logo shown in the header and in the footer', () => {
  it('goes round the footer when the footer is clicked, also when the editor clears the mark first', async () => {
    const bridge = await open(LOGO_SPEC);
    await mark(bridge, editing(LOGO, CONFIG));
    click(select('footer img'));
    bridge.handle({ type: 'preview:highlight', kind: 'none' });
    expect(await mark(bridge, editing(LOGO, CONFIG))).toBe(
      select('footer img'),
    );
  });
});

describe('a Markdown body', () => {
  it('keeps the place the map has when one of its blocks is clicked', async () => {
    const bridge = await open(BODY_SPEC);
    const before = await mark(bridge, editing(BODY, POST));
    expect(before).toBeDefined();
    click(select('main p:nth-of-type(2)'));
    expect(await mark(bridge, editing(BODY, POST))).toBe(before);
  });
});
