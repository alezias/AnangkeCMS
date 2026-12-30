# Roadmap

What comes after `v0.1.0`, and what will happen with its [known limitations](releases/v0.1.0.md#known-limitations). The order can change, and there are no dates. To ask for something, open a [feature request](https://github.com/alezias/AnangkeCMS/issues/new/choose).

## Next

New in the editor:

- **New page.** Create a page of a kind your site already has, such as a blog post, from the page picker, or start from a copy of another page.
- **One way to pick a picture.** Every image field will let you choose a picture your site already has or upload a new one.
- **Put documents in order.** Arrange a list, such as products, in the order your site shows it.

Limits this will cover:

| Today | What will change |
| --- | --- |
| The preview of unsaved changes does not run a site's middleware. | It will run it. |
| When a developer pushes a change to a document you saved but have not published, your version replaces theirs. | Both sets of changes will be kept, and the editor will ask only about a field that both changed. |
| On some tag and category pages, a click does not find its field. | More of these pages will find it. |
| Some reasons for a refused save are in English in the Spanish editor. | The ones the CMS writes will be in the editor's language. |

## Later

| Today | What is planned |
| --- | --- |
| One user, on one machine, with no login. | Sign-in, with more than one person on a site. |
| Safari does not show the preview. | A way for it to work once sign-in exists. It still has to be tested. |
| Your site uses the packages of the CMS. | A site will be able to bring its own. |
| Data that a page's script reads stays as it was at the last preview build. | The preview will answer it with your saved content, if tests show it can. |
| A page that uses a client directive of the site's own does not render in the preview. | Support for them. |

## Staying as it is for now

- **Pages with a new layout** are made in code. The editor works with the kinds of page your site has.
- **Firefox** gets manual checks, not automated tests.
- **Widgets that keep state** may reset when the preview updates. **Reload preview** loads the page again, and a script can [run again after an edit](own-site.md#scripts-that-run-again-after-an-edit-cmsupdated).
- **The text of an MDX document** shows as saved in the preview until you publish.
- **Dates with a time** are shown in your local time zone.
- **No content database.** Your files in git stay the source of truth.
