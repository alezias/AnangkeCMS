// @vitest-environment happy-dom
// The entry point, run as the page runs it. The test imports main.tsx, which mounts the App into #app and wires the save
// workflow to the document session, then clicks through the form against a fake server. The Save check is the one main.tsx
// passes to the workflow, so a change there is seen here.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { en } from './strings/en.ts';

/** The fake server's answer to the request now in flight. It stays installed for the file: the editor's status polling of an earlier test keeps reading it. */
let answer: (url: string, init?: RequestInit) => Promise<Response> = async () =>
  Response.json(
    { error: 'not-stubbed', message: 'Not stubbed' },
    { status: 404 },
  );

beforeAll(() => {
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
    answer(url, init),
  );
});

afterAll(() => {
  vi.unstubAllGlobals();
});

/** The schema of `shapes`: a `box` object that needs a label. */
const SHAPES = {
  type: 'object',
  properties: {
    box: {
      type: 'object',
      required: ['label'],
      properties: { label: { type: 'string' } },
    },
  },
};

/** The fake server of one test: the `shapes` collection with `shapes/repaired`, whose `box` is not an object, and the save answers. Each save body is recorded. */
function serverOf(
  saves: unknown[],
): (url: string, init?: RequestInit) => Promise<Response> {
  return async (url, init) => {
    const { pathname, searchParams } = new URL(url, 'http://cms.test');
    if (init?.method === 'PUT' && pathname === '/api/changes') {
      saves.push(
        typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
      );
      return Response.json({
        revisions: { 'shapes/repaired': 's11' },
        warnings: [],
        rebuild: false,
      });
    }
    if (pathname === '/api/site')
      return Response.json({
        site: 'sample-site',
        previewOrigin: 'http://preview.localhost:4401',
        renderIsolation: { mode: 'fresh', spares: 0, idleMinutes: 10 },
        versions: { avc: 'test', protocol: 1, astro: null, node: '26' },
        reloadPaths: [],
      });
    if (pathname === '/api/status')
      return Response.json({
        bundle: { bundleId: 'bundle-1', siteCommit: null },
        builder: 'off',
        build: { state: 'off', error: null, failedCommit: null },
        node: { state: 'ready', bundleId: 'bundle-1', error: null },
        lastSync: null,
        syncError: null,
        renamed: [],
        changesetSize: 0,
        publish: { state: 'idle', error: null },
        renderMode: 'fresh',
        renderSpares: 0,
        errors: {
          protocolMismatch: null,
          upstreamBuildFailed: null,
          swap: null,
        },
      });
    if (pathname === '/api/schema')
      return Response.json({
        collections: [{ name: 'shapes', schema: SHAPES }],
      });
    if (pathname === '/api/changes')
      return Response.json({
        documents: [],
        createdRecords: [],
        fileErrors: [],
      });
    if (
      pathname === '/api/documents' &&
      searchParams.get('key') === 'shapes/repaired'
    )
      return Response.json({
        key: 'shapes/repaired',
        format: 'json',
        editable: true,
        revision: 's10',
        buildTime: false,
        value: { box: 'not an object' },
      });
    if (
      pathname === '/api/documents' &&
      searchParams.get('collection') === 'shapes'
    )
      return Response.json({
        documents: [
          {
            key: 'shapes/repaired',
            revision: 's10',
            format: 'json',
            editable: true,
            buildTime: false,
            title: 'shapes/repaired',
          },
        ],
      });
    return Response.json(
      { error: 'not-stubbed', message: 'Not stubbed' },
      { status: 404 },
    );
  };
}

/** Mounts the entry point on a page of this site. Each test has its own site, so the drafts it stores in storage are its own. */
async function mountEntry(site: string): Promise<HTMLElement> {
  const app = document.createElement('div');
  app.id = 'app';
  app.dataset.site = site;
  document.body.replaceChildren(app);
  // The entry point runs when its module is evaluated, so each test evaluates it again.
  vi.resetModules();
  await import('./main.tsx');
  return app;
}

/** Lets the effects run and their answers render: two frames, then a turn of the event loop. */
async function settle(): Promise<void> {
  for (let frame = 0; frame < 2; frame += 1) {
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );
  }
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

/** Settles the page until the condition holds, and fails when it does not hold after a while. */
async function until(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (condition()) return;
    await settle();
  }
  throw new Error('the condition did not hold');
}

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('not found');
  return value;
}

/** Clicks the element once it is on the page: the content tree and the form answer after the server does. */
async function clickWhenShown(
  root: HTMLElement,
  selector: string,
): Promise<void> {
  await until(() => root.querySelector(selector) !== null);
  must(root.querySelector<HTMLElement>(selector)).click();
  await settle();
}

/** The textarea or input of the field with this label, once the form shows it. */
function controlOf(root: HTMLElement, label: string): HTMLElement {
  const field = [...root.querySelectorAll<HTMLElement>('.field')].find(
    (item) => item.querySelector('.label')?.firstChild?.textContent === label,
  );
  return must(field?.querySelector<HTMLElement>('input, textarea, select'));
}

/** Types into a field the way the browser does: its value, then an input event. */
function typeInto(control: HTMLElement, text: string): void {
  (control as HTMLTextAreaElement).value = text;
  control.dispatchEvent(new Event('input'));
}

/** Whether a button refuses a press: `disabled`, or `aria-disabled` on the Save button. */
function blocked(button: HTMLButtonElement): boolean {
  return button.disabled || button.getAttribute('aria-disabled') === 'true';
}

function saveButtonOf(root: HTMLElement): HTMLButtonElement {
  return must(root.querySelector<HTMLButtonElement>('.save-actions > button'));
}

/** The texts of the refusals shown on the page. */
function alertsOf(root: HTMLElement): (string | null)[] {
  return [...root.querySelectorAll('[role="alert"]')].map(
    (alert) => alert.textContent,
  );
}

/** Opens `shapes/repaired` from the content tree, and waits until its form shows the `Box` field. */
async function openRepairedDocument(root: HTMLElement): Promise<void> {
  await clickWhenShown(root, '#list-tab-all');
  await clickWhenShown(root, '[data-tree-id="collection:shapes"]');
  await clickWhenShown(root, '[data-tree-id="document:shapes/repaired"]');
  await until(() => root.querySelector('section.form') !== null);
}

describe('the entry point: Save after a JSON box commit that repairs a container', () => {
  it('sends the repaired value when Save follows a commit that makes the container valid', async () => {
    const saves: unknown[] = [];
    answer = serverOf(saves);
    const root = await mountEntry('repair-saved');
    await openRepairedDocument(root);
    typeInto(controlOf(root, 'Box'), '{"label":"Ok"}');
    await settle();
    await until(() => !blocked(saveButtonOf(root)));
    saveButtonOf(root).click();
    await until(() => saves.length > 0);
    expect(saves).toEqual([
      {
        changes: [
          {
            document: 'shapes/repaired',
            baseRevision: 's10',
            data: { box: { label: 'Ok' } },
          },
        ],
      },
    ]);
  });

  it('refuses Save, with no save request, when the repair leaves a required field empty', async () => {
    const saves: unknown[] = [];
    answer = serverOf(saves);
    const root = await mountEntry('repair-refused');
    await openRepairedDocument(root);
    typeInto(controlOf(root, 'Box'), '{"label":""}');
    await settle();
    await until(() => !blocked(saveButtonOf(root)));
    saveButtonOf(root).click();
    // The App lists the line under its document; the line names the field.
    const shown = `Box › Label: ${en.emptyValue}`;
    await until(() => alertsOf(root).includes(shown));
    expect(alertsOf(root).filter((text) => text === shown)).toHaveLength(1);
    expect(saves).toEqual([]);
    // The edit that fills the field ends the message, with no other Save.
    typeInto(controlOf(root, 'Label'), 'Ok');
    await until(() => !alertsOf(root).includes(shown));
  });
});

/** A server with one collection of pages, which ends the session at the address `ends`, and answers so from then on. */
function signedOutAt(
  ends: string,
  asked: string[],
): (url: string, init?: RequestInit) => Promise<Response> {
  const rest = serverOf([]);
  let ended = false;
  return async (url, init) => {
    const { pathname, searchParams } = new URL(url, 'http://cms.test');
    if (pathname === ends) {
      asked.push(url);
      ended = true;
    }
    if (ended)
      return Response.json(
        { error: 'signed-out', message: 'Signed out' },
        { status: 401 },
      );
    if (pathname === '/api/schema')
      return Response.json({
        collections: [
          {
            name: 'shapes',
            loader: {
              kind: 'glob',
              pattern: '**/*.json',
              base: 'src/content/shapes',
            },
            schema: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                cover: { type: 'string', cms: 'image' },
              },
            },
          },
        ],
      });
    if (pathname === '/api/documents/page-kinds')
      return Response.json({ collections: ['shapes'] });
    if (
      pathname === '/api/documents' &&
      searchParams.get('key') === 'shapes/repaired'
    )
      return Response.json({
        key: 'shapes/repaired',
        file: 'src/content/shapes/repaired.json',
        format: 'json',
        editable: true,
        revision: 's10',
        buildTime: false,
        value: { title: 'A', cover: '' },
      });
    return rest(url, init);
  };
}

describe('the entry point: a session that ends at a request which names the file of a draft', () => {
  const signedOut = (root: HTMLElement) =>
    root.querySelector('.signed-out') !== null;
  const buttonOf = (root: HTMLElement, name: string) =>
    [...root.querySelectorAll('button')].find((button) =>
      button.textContent?.includes(name),
    );

  it('is noticed when the pictures of the site are listed', async () => {
    const asked: string[] = [];
    answer = signedOutAt('/api/media/source', asked);
    const root = await mountEntry('ends-at-pictures');
    await openRepairedDocument(root).catch(() => undefined);
    await until(() => buttonOf(root, en.chooseImage) !== undefined);
    expect(signedOut(root)).toBe(false);
    buttonOf(root, en.chooseImage)?.click();
    await until(() => signedOut(root));
    expect(asked).toHaveLength(1);
  });

  it('is noticed when a new page asks for its address', async () => {
    const asked: string[] = [];
    answer = signedOutAt('/api/documents/page-address', asked);
    const root = await mountEntry('ends-at-address');
    await clickWhenShown(root, '.page-button');
    await clickWhenShown(root, '.page-menu .page-action button');
    await until(() => root.querySelector('.new-page input') !== null);
    typeInto(must(root.querySelector<HTMLElement>('.new-page input')), 'Dawn');
    await settle();
    expect(signedOut(root)).toBe(false);
    must(root.querySelector<HTMLFormElement>('form.new-page')).requestSubmit();
    // The address is asked for once the draft has rested, which is a time and not a number of turns.
    await vi.waitFor(() => expect(signedOut(root)).toBe(true), {
      timeout: 5_000,
    });
    expect(asked).toHaveLength(1);
  });
});
