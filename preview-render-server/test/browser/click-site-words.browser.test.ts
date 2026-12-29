// A click on the words of a link or a button: the page says that the clicked text is the whole text of that control, and
// says nothing of it for a click on a card's own text or on a picture. The words are inserted into the sample site's page,
// as a site's own template would draw them: a list of notes, with a read-more link, a button with an icon beside its words,
// and a card that is one link.
import type { ClickMessage } from 'preview-protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { commands } from 'vitest/browser';
import { openPreview, type Preview, waitUntil } from './harness.ts';

let preview: Preview | undefined;
afterEach(async () => {
  await commands.delayRenders(0);
  preview?.close();
  preview = undefined;
});

const WORDS = `
  <div id="notes" style="position:relative;z-index:9999;background:#fff;width:400px;height:300px">
    <a id="more" href="/notes/tide">Read more</a>
    <a id="five" href="/notes/tide">Read 5 more</a>
    <button id="add" type="button"><svg id="icon" width="10" height="10"><rect width="10" height="10"/></svg><span id="add-words">Add to list</span></button>
    <a id="card" href="/notes/tide"><h3 id="title">Tide notes</h3><p>Excerpt</p></a>
    <a id="picture" href="/notes/tide"><img id="cover" alt="" width="40" height="40">Tide</a>
  </div>`;

/** Puts the words at the start of the page and returns a function that clicks at the middle of a selector's element, as a
 *  person would, and returns what the page sent for that click. */
async function clicksOn(): Promise<
  (selector: string) => Promise<ClickMessage>
> {
  preview = await openPreview('/contact');
  preview.editClicks(true);
  preview.post({});
  await waitUntil(async () =>
    preview!.messages.some((m) => m.type === 'preview:shown'),
  );
  await preview.eval(
    `document.body.insertAdjacentHTML('afterbegin', ${JSON.stringify(WORDS)})`,
  );
  return async (selector: string): Promise<ClickMessage> => {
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
}

describe('a click on the words of a link or a button', () => {
  it('says the clicked text is all of the link or button, and nothing of a card or a picture', async () => {
    const click = await clicksOn();
    expect(await click('#more')).toMatchObject({
      tag: 'A',
      text: 'Read more',
      href: '/notes/tide',
      whole: true,
    });
    // The number is the editor's to judge: the page says only what the words are.
    expect(await click('#five')).toMatchObject({
      text: 'Read 5 more',
      whole: true,
    });
    // An icon beside the words adds no text, so the words are the whole button.
    expect(await click('#add-words')).toMatchObject({
      tag: 'SPAN',
      text: 'Add to list',
      whole: true,
    });
    // A card's title is only part of the link's text.
    const title = await click('#title');
    expect(title).toMatchObject({ tag: 'H3', text: 'Tide notes' });
    expect(title).not.toHaveProperty('whole');
    // A picture has no text of its own.
    const cover = await click('#cover');
    expect(cover).toMatchObject({ tag: 'IMG', target: 'image' });
    expect(cover).not.toHaveProperty('whole');
  }, 120_000);
});
