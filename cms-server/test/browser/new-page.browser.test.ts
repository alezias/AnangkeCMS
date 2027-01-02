// Browser. New page, on a village club's site under a base (the preview node's fixture club-site): the row of the page menu,
// its small form, and what follows Create. A page built ahead shows before the first save; a page the preview cannot show
// yet says that a publish comes first, and then does show. The texts are the English ones of cms-editor/src/strings/en.ts.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { type Browser, chromium, type Page } from 'playwright';
import { expect as browserExpect } from 'playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildThroughCache } from '../../../scripts/lib/build-cache.ts';
import { previewBundleKey } from '../../../scripts/lib/bundle-keys.ts';
import { childEnvironment } from '../../src/preview/child-env.ts';
import { renderedAt } from './rendered-at.ts';
import { withRig } from './rig.ts';

const CMS_DIR = path.resolve(import.meta.dirname, '../..');
const REPO_DIR = path.resolve(CMS_DIR, '..');
const SITE = {
  source: 'club-site',
  config: 'test/fixtures/club-site/site.config.ts',
  // People have pages too, but no permalink: the preview's own list of pages says they have them.
  permalinks: {
    walks: '/walks/{id}',
    talks: '/talks/{id}',
    meals: '/meals/{id}',
    outings: '/outings/{id}',
    notices: '/notices/{id}',
  },
} as const;
const HINT = 'To put this page in a menu, add a link to it there.';
const FILL = 'To see this page, fill in: Meeting place';
const LATER = 'You will see this page here after you publish it.';

let browser: Browser | undefined;
let workDir: string;
let bundle: string;

beforeAll(async () => {
  fs.mkdirSync(path.join(CMS_DIR, '.build'), { recursive: true });
  workDir = fs.mkdtempSync(path.join(CMS_DIR, '.build', 'new-page-'));
  bundle = path.join(workDir, 'bundle');
  await buildThroughCache({
    cacheRoot: path.join(CMS_DIR, '.build', 'bundle-cache'),
    key: previewBundleKey(REPO_DIR, SITE.config, '', '', ''),
    target: bundle,
    build: (dir) => {
      const build = spawnSync(
        process.execPath,
        ['src/build.ts', SITE.config, '--out', dir, '--bundle-id', 'club-1'],
        {
          cwd: path.join(REPO_DIR, 'preview-render-server'),
          env: childEnvironment(process.env, 'build'),
          encoding: 'utf8',
          timeout: 240_000,
        },
      );
      if (build.status !== 0)
        throw new Error(
          `The build failed (${build.status}):\n${build.stdout}\n${build.stderr}`,
        );
    },
  });
  browser = await chromium.launch({
    headless: true,
    executablePath:
      process.env.CHROME_PATH ??
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
  });
}, 300_000);

afterAll(async () => {
  await browser?.close();
  fs.rmSync(workDir, { recursive: true, force: true });
});

/** Opens the editor on the site's home page and runs `check`. `built` undefined: the CMS builds the site itself. `edit`
 *  changes the site's content before the CMS starts. */
async function onEditor(
  built: string | undefined,
  check: (page: Page) => Promise<void>,
  edit?: (siteFolder: string) => Promise<void>,
): Promise<void> {
  await withRig(
    built,
    async (rig) => {
      if (browser === undefined) throw new Error('Chromium did not start');
      const context = await browser.newContext();
      try {
        const page = await context.newPage();
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await page.goto(`${rig.cmsOrigin}/editor/`);
        await renderedAt(page, '/club').waitFor({
          state: 'attached',
          timeout: 180_000,
        });
        await check(page);
        expect(errors).toEqual([]);
      } finally {
        await context.close();
      }
    },
    { site: SITE, edit },
  );
}

const menu = (page: Page) => page.locator('.page-menu');
const cover = (page: Page) => page.locator('.preview-cover p');
const hint = (page: Page) => page.locator('.new-page-hint');
const frame = (page: Page) => page.frameLocator('#preview');

async function openForm(page: Page): Promise<void> {
  await page.locator('.page-button').click();
  await menu(page).getByRole('button', { name: 'New page' }).click();
}

async function create(page: Page, kind: string, title: string): Promise<void> {
  await openForm(page);
  await menu(page).getByLabel('Kind').selectOption(kind);
  await menu(page).getByLabel('Title').fill(title);
  await menu(page).getByRole('button', { name: 'Create' }).click();
}

async function save(page: Page): Promise<void> {
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' &&
      response.url().endsWith('/api/changes'),
  );
  await page
    .locator('.save-bar')
    .getByRole('button', { name: /^Save( \(\d+\))?$/ })
    .click();
  expect((await saved).status()).toBe(200);
  // The editor is busy until it has read the changes again, and a Delete pressed before then does nothing.
  await browserExpect(
    page.getByRole('button', { name: /^Publish \(\d+\)$/ }),
  ).toHaveAttribute('aria-disabled', 'false', { timeout: 30_000 });
}

async function remove(page: Page): Promise<void> {
  await page.locator('.form-delete > button').click();
  await page.getByRole('button', { name: 'Delete it' }).click();
  // A saved page is deleted by a write, which takes longer than a discard.
  await browserExpect(page.locator('section.form')).toHaveCount(0, {
    timeout: 30_000,
  });
}

/** The preview shows the page at `address` with `heading`, and no line covers it. */
async function shown(
  page: Page,
  address: string,
  heading: string,
): Promise<void> {
  await renderedAt(page, address).waitFor({
    state: 'attached',
    timeout: 150_000,
  });
  await browserExpect(frame(page).locator('h1')).toHaveText(heading);
  await browserExpect(cover(page)).toHaveCount(0);
}

describe('New page', () => {
  it('names the page by its title as it is typed until the first save, and Delete names it too', async () => {
    await onEditor(bundle, async (page) => {
      await create(page, 'walks', 'Forest loop');
      const form = page.locator('section.form[data-document]');
      const heading = form.locator('[data-document-heading]');
      const remove = form.locator('.form-delete > button');
      const title = form.getByLabel(/^Title/);
      const named = async (name: string): Promise<void> => {
        await browserExpect(heading).toHaveText(name);
        await browserExpect(remove).toHaveText(`Delete “${name}”`);
        await browserExpect(remove).toHaveAttribute('title', name);
      };
      await named('Forest loop');
      await title.fill('');
      await title.pressSequentially('Summer');
      await named('Summer');
      await browserExpect(title).toBeFocused();
      await title.fill('');
      await named('Summer');
      await browserExpect(form.locator('.doc-id')).toHaveText(
        'walks/forest-loop',
      );
      // The bar that stays on top, once the heading has scrolled away from a low window.
      await title.fill('Summer');
      const size = page.viewportSize() ?? { width: 1280, height: 720 };
      await page.setViewportSize({ width: size.width, height: 320 });
      await remove.scrollIntoViewIfNeeded();
      await browserExpect(form.locator('.bar-name')).toHaveText('Summer');
      await page.setViewportSize(size);

      // A long name is cut on one line, and is whole in the tooltip.
      const long = 'A very long name for a walk by the river and the hills';
      const rowHeight = (await remove.boundingBox())?.height;
      await title.fill(long);
      await named(long);
      expect((await remove.boundingBox())?.height).toBe(rowHeight);
      expect(
        await remove
          .locator('span')
          .evaluate((node) => node.scrollWidth > node.clientWidth),
      ).toBe(true);

      await title.fill('Summer');
      await remove.click();
      await browserExpect(form.locator('.form-delete p')).toHaveText(
        'Delete Summer?',
      );
      await form.getByRole('button', { name: 'Cancel' }).click();
      await page.locator('#field-meets').fill('The old gate');
      // Before Delete, the page never saved says so and offers Save itself.
      const keep = form.locator('.first-save');
      await browserExpect(keep).toContainText('Save to keep');
      expect((await keep.boundingBox())?.y).toBeLessThan(
        (await remove.boundingBox())?.y ?? 0,
      );
      await keep.getByRole('button', { name: 'Save' }).click();
      await browserExpect(keep).toHaveCount(0);
      await browserExpect(heading).toBeFocused();
      await named('Summer');
      await title.fill('Winter');
      await browserExpect(title).toHaveValue('Winter');
      await named('Summer');
      await save(page);
      await named('Winter');
      await remove.click();
      await browserExpect(form.locator('.form-delete p')).toHaveText(
        'Delete Winter? Its file is removed from the site.',
      );
    });
  }, 180_000);

  it('asks the kind, the title and the address, and refuses a taken one', async () => {
    await onEditor(bundle, async (page) => {
      await openForm(page);
      await browserExpect(menu(page).locator('option')).toHaveText(
        [
          'Walks',
          'Talks',
          'Meals',
          'Outings',
          'Notices',
          // The preview node's list of pages names them, a little after it starts.
          'People',
        ],
        { timeout: 60_000 },
      );
      await menu(page).getByLabel('Kind').selectOption('walks');
      await menu(page).getByLabel('Title').fill('Coast');
      await browserExpect(menu(page)).toContainText(
        'Address: /club/walks/coast',
      );
      await menu(page).getByRole('button', { name: 'Create' }).click();
      await browserExpect(menu(page).getByRole('alert')).toContainText(
        'Coast path',
      );
      await menu(page).getByRole('button', { name: 'Change' }).click();
      await browserExpect(
        menu(page).getByRole('textbox', { name: 'Address' }),
      ).toBeFocused();
      await page.keyboard.type('Coast By Night');
      await browserExpect(menu(page)).toContainText(
        'Address: /club/walks/coast-by-night',
      );
      await page.keyboard.press('Escape');
      await browserExpect(menu(page)).toHaveCount(0);
      await browserExpect(page.locator('.page-button')).toBeFocused();
    });
  }, 180_000);

  it('opens the new page, says what to fill in, then shows it before the first save', async () => {
    await onEditor(bundle, async (page) => {
      await create(page, 'walks', 'Forest loop');
      await browserExpect(
        page.locator('section.form[data-document="walks/forest-loop"]'),
      ).toBeVisible();
      await browserExpect(hint(page)).toHaveText(HINT);
      await browserExpect(cover(page)).toHaveText(FILL);
      await page.locator('#field-meets').fill('The old gate');
      await shown(page, '/club/walks/forest-loop', 'Forest loop');
      await browserExpect(frame(page).locator('main')).toContainText(
        'Meet at: The old gate',
      );
      await browserExpect(hint(page)).toHaveText(HINT);
      await save(page);
      await browserExpect(hint(page)).toHaveCount(0);
      await browserExpect(cover(page)).toHaveCount(0);
    });
  }, 180_000);

  it.each([
    ['rendered on demand that sends an unknown entry home', 'talks'],
    ['rendered on demand that does not find an unknown entry', 'meals'],
    ['rendered on demand that fails for an unknown entry', 'outings'],
    ['with no page built yet', 'notices'],
  ])(
    'says that a publish comes first for a page %s',
    async (_case, kind) => {
      await onEditor(bundle, async (page) => {
        await create(page, kind, 'Spring');
        await browserExpect(cover(page)).toHaveText(LATER, { timeout: 30_000 });
        await browserExpect(hint(page)).toHaveText(HINT);
        await browserExpect(page.locator('footer')).not.toContainText(
          'There is no page at this address.',
        );
      });
    },
    180_000,
  );

  it('does not ask for the new page again when the page in the preview loads itself again', async () => {
    await onEditor(bundle, async (page) => {
      let asked = 0;
      page.on('request', (request) => {
        if (new URL(request.url()).pathname === '/club/talks/spring') asked++;
      });
      await create(page, 'talks', 'Spring');
      await browserExpect(cover(page)).toHaveText(LATER, { timeout: 30_000 });
      await browserExpect(page.locator('.page-trail')).toContainText('spring');
      const before = asked;
      for (let load = 0; load < 2; load++) {
        const again = page.waitForEvent('requestfinished', (request) =>
          request.isNavigationRequest(),
        );
        await frame(page)
          .locator('body')
          .evaluate(() => location.reload());
        await again;
        // The page on screen is the site's home, where the route sends an entry it does not know.
        await browserExpect(
          renderedAt(page, '/club').or(renderedAt(page, '/club/')),
        ).toBeAttached({ timeout: 30_000 });
      }
      expect(asked).toBe(before);
      await browserExpect(cover(page)).toHaveText(LATER);
    });
  }, 180_000);

  it('shows each of those pages once it is published', async () => {
    await onEditor(undefined, async (page) => {
      const kinds = ['meals', 'outings', 'notices', 'talks'];
      for (const kind of kinds) {
        await create(page, kind, 'Spring');
        await browserExpect(cover(page)).toHaveText(LATER, { timeout: 30_000 });
        await save(page);
        if (kind !== kinds.at(-1)) await page.locator('.panel-back').click();
      }
      await browserExpect(cover(page)).toHaveText(LATER);
      await page.getByRole('button', { name: /^Publish \(\d+\)$/ }).click();
      // The page last made comes up by itself once the site is built with it.
      await shown(page, '/club/talks/spring', 'Spring');
      await page.locator('.panel-back').click();
      for (const kind of kinds.slice(0, -1)) {
        await page.locator('.page-button').click();
        await page
          .getByRole('textbox', { name: 'Address' })
          .fill(`/club/${kind}/spring`);
        await page.getByRole('button', { name: 'Show', exact: true }).click();
        await shown(page, `/club/${kind}/spring`, 'Spring');
      }
    });
  }, 600_000);

  it('makes a page of a kind with no permalink, whose address the site tells', async () => {
    await onEditor(bundle, async (page) => {
      await openForm(page);
      await menu(page).getByLabel('Kind').selectOption('people');
      await menu(page).getByLabel('Title').fill('Ana');
      await browserExpect(menu(page)).not.toContainText('Address:');
      await browserExpect(
        menu(page).getByRole('button', { name: 'Change' }),
      ).toHaveCount(0);
      await menu(page).getByRole('button', { name: 'Create' }).click();
      await browserExpect(menu(page).getByRole('alert')).toContainText('Ana');
      await menu(page).getByLabel('Title').fill('Bo Lind');
      await menu(page).getByRole('button', { name: 'Create' }).click();
      await shown(page, '/club/people/bo-lind', 'Bo Lind');
      await browserExpect(page.locator('.page-trail')).toContainText('bo-lind');
      await browserExpect(hint(page)).toHaveText(HINT);
    });
  }, 180_000);

  it('makes a discarded or deleted page again under the same title', async () => {
    await onEditor(bundle, async (page) => {
      const forest = async () => {
        await create(page, 'walks', 'Forest loop');
        await page.locator('#field-meets').fill('The old gate');
        await shown(page, '/club/walks/forest-loop', 'Forest loop');
      };
      await forest();
      await page.locator('.panel-back').click();
      await page.locator('.drawer-unsaved .drawer-toggle').click();
      await page
        .getByRole('button', { name: 'Discard walks/forest-loop' })
        .click();
      await page
        .locator('.drawer-unsaved')
        .getByRole('button', { name: 'Discard', exact: true })
        .click();
      await browserExpect(
        page.locator('.drawer-unsaved .drawer-row'),
      ).toHaveCount(0);
      await forest();
      await remove(page);
      await forest();
      await save(page);
      await remove(page);
      await forest();
      // Undoing the save of a new page removes it too.
      await save(page);
      await page.locator('.panel-back').click();
      await page.locator('.drawer-saved .drawer-toggle').click();
      await page.getByRole('button', { name: 'Undo Forest loop' }).click();
      await page
        .locator('.drawer-saved')
        .getByRole('button', { name: 'Undo', exact: true })
        .click();
      // The question stands in the place of the rows until the server answers: the line says the undo is done.
      await browserExpect(page.locator('.drawers [role="status"]')).toHaveText(
        'Saved changes undone.',
        { timeout: 30_000 },
      );
      await forest();
    });
  }, 300_000);

  it('makes a saved page of a kind with no permalink again once it is deleted', async () => {
    await onEditor(bundle, async (page) => {
      const bo = async () => {
        await create(page, 'people', 'Bo Lind');
        await shown(page, '/club/people/bo-lind', 'Bo Lind');
      };
      await bo();
      await save(page);
      await remove(page);
      await bo();
    });
  }, 300_000);

  it('makes the page that a broken link points to', async () => {
    await onEditor(bundle, async (page) => {
      await page.locator('.page-button').click();
      await page
        .getByRole('textbox', { name: 'Address' })
        .fill('/club/walks/river');
      await page.getByRole('button', { name: 'Show', exact: true }).click();
      await browserExpect(page.locator('footer')).toContainText(
        'There is no page at this address.',
      );
      await create(page, 'walks', 'River');
      await page.locator('#field-meets').fill('The ford');
      await shown(page, '/club/walks/river', 'River');
    });
  }, 180_000);

  it('duplicates the page in view, with what its form holds, and saves the copy', async () => {
    await onEditor(
      bundle,
      async (page) => {
        await page.locator('.page-button').click();
        await page
          .getByRole('textbox', { name: 'Address' })
          .fill('/club/walks/coast');
        await page.getByRole('button', { name: 'Show', exact: true }).click();
        await shown(page, '/club/walks/coast', 'Coast path');
        await page.locator('li[data-key="walks/coast"] button').click();
        await page.locator('#field-meets').fill('The old gate');
        // The menu stands over the list, which the open form takes the place of. The change stays, not saved.
        await page.locator('.panel-back').click();

        await page.locator('.page-button').click();
        const row = menu(page).locator('.page-action button').nth(1);
        await browserExpect(row).toHaveAccessibleName('Duplicate Coast path');
        // A name too long for the row is cut inside it, with "…", and does not widen the list.
        expect(
          await row.evaluate((button) => {
            const label = button.querySelector('.page-action-label');
            const list = button.closest('ul');
            if (label === null || list === null) return undefined;
            label.textContent = 'a very long name '.repeat(9);
            return {
              cut: label.scrollWidth > label.clientWidth,
              widened: list.scrollWidth > list.clientWidth,
            };
          }),
        ).toEqual({ cut: true, widened: false });
        await row.click();
        await browserExpect(menu(page).locator('h2')).toHaveText(
          'Copy of Coast path',
        );
        await browserExpect(menu(page).locator('select')).toHaveCount(0);
        await menu(page).getByLabel('Title').fill('Coast at night');
        await browserExpect(menu(page)).toContainText(
          'Address: /club/walks/coast-at-night',
        );
        await menu(page).getByRole('button', { name: 'Create' }).click();

        await shown(page, '/club/walks/coast-at-night', 'Coast at night');
        await browserExpect(frame(page).locator('main')).toContainText(
          'Meet at: The old gate',
        );
        await browserExpect(frame(page).locator('main')).toContainText(
          'Along the cliffs.',
        );
        await browserExpect(page.locator('#field-meets')).toHaveValue(
          'The old gate',
        );
        await browserExpect(hint(page)).toHaveText(HINT);
        await save(page);
        const copy = await page.evaluate(async () => {
          const answer = await fetch(
            '/api/documents?key=walks%2Fcoast-at-night',
          );
          return (await answer.json()) as { readonly value: unknown };
        });
        expect(copy.value).toEqual({
          data: { title: 'Coast at night', meets: 'The old gate' },
          body: 'Along the cliffs.\n',
        });
      },
      (siteFolder) =>
        fs.promises.writeFile(
          path.join(siteFolder, 'src/content/walks/coast.md'),
          '---\ntitle: Coast path\nmeets: The lifeboat station\nslug: coast\n---\nAlong the cliffs.\n',
        ),
    );
  }, 180_000);
});
