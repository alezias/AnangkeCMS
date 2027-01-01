// Custom browser commands (vitest.browser.config.ts `commands`). They run in
// Node with Playwright's API, so they can reach into the preview iframe, which
// is cross-origin to the harness page: a page can't read `contentDocument` of
// it, but Playwright's frame API can. The iframe is found by its name
// ('preview'), which survives a ClientRouter navigation.
import type { BrowserCommand, BrowserCommandContext } from 'vitest/node';

const RENDER_ROUTE = '**/__preview/render**';

type Context = BrowserCommandContext;

function previewFrame(ctx: Context) {
  const frame = ctx.page.frame({ name: 'preview' });
  if (!frame) throw new Error('no iframe named "preview" on the harness page');
  return frame;
}

// The foreign editor is a second page, served by Playwright's route handler
// under an origin the bridge does not list (see origins.browser.test.ts).
let foreignPage: Context['page'] | undefined;

/** Runs a JavaScript expression in the preview frame; returns its value (plain data only). */
export const previewEval: BrowserCommand<[expression: string]> = (
  ctx,
  expression,
) => previewFrame(ctx).evaluate(expression);

/** Uses the real mouse on the middle of an element of the preview frame, or `at` px from its top left corner. A real
 *  pointer is hit-tested by the browser, so it enters an embedded frame as a person's does. */
export const previewMouse: BrowserCommand<
  [
    selector: string,
    action: 'move' | 'click' | 'wheel',
    at?: { x: number; y: number },
  ]
> = async (ctx, selector, action, at) => {
  const box = await previewFrame(ctx).locator(selector).boundingBox();
  if (!box) throw new Error(`${selector} has no box`);
  const x = box.x + (at?.x ?? box.width / 2);
  const y = box.y + (at?.y ?? box.height / 2);
  await ctx.page.mouse.move(x, y);
  if (action === 'click') await ctx.page.mouse.click(x, y);
  if (action === 'wheel') await ctx.page.mouse.wheel(0, 200);
};

/** Holds every render request for `ms` before it is sent (0 releases them). A
 *  render that is still in flight when the page changes is what the bridge's
 *  stale-answer rule must drop. */
export const delayRenders: BrowserCommand<[ms: number]> = async (ctx, ms) => {
  await ctx.page.unroute(RENDER_ROUTE);
  if (ms === 0) return;
  await ctx.page.route(RENDER_ROUTE, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, ms));
    await route.continue();
  });
};

const IMAGE_REQUEST = /\/_image|\.(?:avif|gif|jpe?g|png|svg|webp)(?:\?|$)/;

/** Aborts every image request of the page (sized in the markup, so the layout holds).
 *  Image transforms on the preview server otherwise queue behind each other and
 *  delay the renders of the next test. */
export const blockImages: BrowserCommand<[]> = (ctx) =>
  ctx.page.route(IMAGE_REQUEST, (route) => route.abort());

/**
 * Opens a page at `editorOrigin` (never listed by the bridge) that embeds the
 * preview in an iframe named 'preview'. Its HTML comes from the route, so no
 * server runs for it. Replaces any foreign page opened before.
 */
export const openForeignEditor: BrowserCommand<[previewUrl: string]> = async (
  ctx,
  previewUrl,
) => {
  await closeForeign();
  const page = await ctx.page.context().newPage();
  foreignPage = page;
  await page.route('https://foreign-editor.example/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><html><body><iframe name="preview" src="${previewUrl}"></iframe><script>
        window.received = [];
        window.addEventListener('message', (event) => window.received.push({ origin: event.origin, type: event.data && event.data.type }));
      </script></body></html>`,
    }),
  );
  await page.goto('https://foreign-editor.example/');
  await page.frame({ name: 'preview' })?.waitForLoadState('load');
};

/** Posts a message from the foreign page into the preview iframe, to `previewOrigin`. */
export const foreignPost: BrowserCommand<
  [previewOrigin: string, message: unknown]
> = async (_ctx, previewOrigin, message) => {
  const page = requireForeign();
  await page.evaluate(
    ([origin, data]) => {
      const iframe = document.querySelector<HTMLIFrameElement>(
        'iframe[name="preview"]',
      );
      iframe?.contentWindow?.postMessage(data, origin);
    },
    [previewOrigin, message] as const,
  );
};

/** What the foreign page's window received (origin and type of each message). */
export const foreignReceived: BrowserCommand<[]> = () =>
  requireForeign().evaluate(
    () => (window as unknown as { received: unknown[] }).received,
  );

/** Runs an expression in the preview iframe of the foreign page. */
export const foreignEval: BrowserCommand<[expression: string]> = (
  _ctx,
  expression,
) => {
  const page = requireForeign();
  const frame = page.frame({ name: 'preview' });
  if (!frame) throw new Error('no preview frame on the foreign page');
  return frame.evaluate(expression);
};

export const closeForeignEditor: BrowserCommand<[]> = () => closeForeign();

function requireForeign(): NonNullable<typeof foreignPage> {
  if (!foreignPage) throw new Error('no foreign editor is open');
  return foreignPage;
}

async function closeForeign() {
  await foreignPage?.close();
  foreignPage = undefined;
}

/** Asks the preview node for a render, as its answer's text, or nothing for a page that it does not have. The harness page
 *  is on another origin, so it cannot ask itself. */
export const postRender: BrowserCommand<
  [baseUrl: string, path: string, body: unknown]
> = async (_ctx, baseUrl, path, body) => {
  const response = await fetch(
    `${baseUrl}/__preview/render?path=${encodeURIComponent(path)}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    },
  );
  const text = await response.text();
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error(`${path}: ${response.status} ${text}`);
  return text;
};

/** The addresses of the site's pages. They are listed only while an editing session renders. */
export const pagePaths: BrowserCommand<[baseUrl: string]> = async (
  _ctx,
  baseUrl,
) => {
  for (let count = 0; ; count++) {
    if (count % 50 === 0)
      await fetch(`${baseUrl}/__preview/render?path=/`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ documents: {}, media: {} }),
      });
    const response = await fetch(`${baseUrl}/__preview/addresses`);
    const book = (await response.json()) as {
      state: string;
      addresses: { path: string }[];
    };
    if (book.state !== 'building')
      return book.addresses.map(({ path }) => path);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
};

export const previewCommands = {
  postRender,
  pagePaths,
  previewEval,
  previewMouse,
  delayRenders,
  blockImages,
  openForeignEditor,
  foreignPost,
  foreignReceived,
  foreignEval,
  closeForeignEditor,
};
