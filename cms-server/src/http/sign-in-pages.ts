// The pages /sign-in and /setup as HTML: plain forms, one stylesheet, and one script that reads the token of a link.
// The token stands after the `#`, which a browser never sends, so no log on the way holds it.
import { html } from 'hono/html';
import type { Language, Words } from '../auth/words.ts';

type Markup = ReturnType<typeof html>;

export interface PageContext {
  readonly siteName: string;
  readonly language: Language;
  readonly words: Words;
}

function page(
  { siteName, language }: PageContext,
  title: string,
  content: Markup,
  head: Markup | '' = '',
): Markup {
  return html`<!doctype html>
<html lang="${language}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${title} · ${siteName}</title>
<link rel="stylesheet" href="/sign-in/page.css">
${head}
</head>
<body>
${content}
</body>
</html>
`;
}

const heading = ({ siteName }: PageContext, title: string): Markup =>
  html`<header><p class="site">${siteName}</p><h1>${title}</h1></header>`;

const tokenField = (token: string): Markup =>
  html`<input type="hidden" name="token" value="${token}">`;

/**
 * The page that a link opens. Its script sends the token to `action`, or shows `content` when the address has none.
 * Opening it uses no link up, so a program that opens links to preview them does no harm.
 */
function landing(
  context: PageContext,
  action: string,
  title: string,
  content: Markup,
): Markup {
  return page(
    context,
    title,
    html`<main hidden>${content}</main>
<noscript><p class="alone">${context.words.needsScript}</p></noscript>
<form id="link" method="post" action="${action}" hidden>${tokenField('')}</form>`,
    html`<script src="/sign-in/link.js" defer></script>`,
  );
}

function deadContent({ words }: PageContext, hasProvider: boolean): Markup {
  const { before, link, after } = words.deadLinkHelp;
  const help = hasProvider
    ? html`${before}<a href="/sign-in">${link}</a>${after}`
    : words.deadLinkAsk;
  return html`<h1>${words.deadLink}</h1><p>${help}</p>`;
}

/** What a button needs to know of the sign-in provider. */
interface ProviderLook {
  readonly name: string;
  readonly google: boolean;
}

// A link and not a form: a browser applies `form-action` to the redirect after a form too, and the provider is
// another site.
function providerButton(
  { words }: PageContext,
  { name, google }: ProviderLook,
): Markup {
  const text = words.continueWith(name);
  return google
    ? html`<a class="button google" href="/sign-in/start"><img src="/sign-in/google.png" alt="" width="18" height="18">${text}</a>`
    : html`<a class="button" href="/sign-in/start">${text}</a>`;
}

/** The sign-in page. Without a provider a link from the server is the only way in, and the page says so. */
export function signInPage(
  context: PageContext,
  provider?: ProviderLook,
): Markup {
  const { words } = context;
  return landing(
    context,
    '/sign-in',
    words.signIn,
    html`${heading(context, words.signIn)}${
      provider === undefined
        ? html`<p>${words.needsLink}</p>`
        : providerButton(context, provider)
    }`,
  );
}

/** Why a sign-in with the provider was refused, and the way back to the sign-in page. */
export function refusalPage(
  context: PageContext,
  text: string,
  button: string,
): Markup {
  return page(
    context,
    context.words.signIn,
    html`<main><p>${text}</p><a class="button" href="/sign-in">${button}</a></main>`,
  );
}

export function setupPage(context: PageContext, hasProvider: boolean): Markup {
  return landing(
    context,
    '/setup',
    context.words.deadLink,
    deadContent(context, hasProvider),
  );
}

/** The same for a wrong, a used and an old link. */
export function deadLinkPage(
  context: PageContext,
  hasProvider: boolean,
): Markup {
  return page(
    context,
    context.words.deadLink,
    html`<main>${deadContent(context, hasProvider)}</main>`,
  );
}

export function tooManyPage(context: PageContext): Markup {
  return page(
    context,
    context.words.signIn,
    html`<main><p>${context.words.tooMany}</p></main>`,
  );
}

/** The form that makes the first owner, with what was typed when it comes back. */
export function ownerFormPage(
  context: PageContext,
  token: string,
  typed: { readonly name: string; readonly email: string },
  provider?: ProviderLook,
): Markup {
  const { words } = context;
  const emailLabel =
    provider === undefined || provider.google ? words.googleEmail : words.email;
  return page(
    context,
    words.createOwner,
    html`<main>${heading(context, words.createOwner)}<form method="post" action="/setup/owner">${tokenField(token)}
<label>${words.name}<input name="name" autocomplete="name" required maxlength="100" pattern=".*\\S.*" value="${typed.name}"></label>
<label>${emailLabel}<input name="email" type="email" autocomplete="email" required maxlength="254" value="${typed.email}"></label>
<button>${words.createAccount}</button></form></main>`,
  );
}

/** The one press that an emergency link asks for. */
export function emergencyPage(
  context: PageContext,
  token: string,
  ownerName: string,
): Markup {
  const { words } = context;
  const title = words.signInAs(ownerName);
  return page(
    context,
    title,
    html`<main>${heading(context, title)}<p>${words.worksOnce}</p><form method="post" action="/sign-in/link">${tokenField(token)}<button>${words.signIn}</button></form></main>`,
  );
}

/** Served as /sign-in/link.js. The token leaves the address before it is sent. */
export const LINK_SCRIPT = `const token = location.hash.slice(1);
if (/^[\\w-]{43}$/.test(token)) {
  history.replaceState(null, '', location.pathname);
  const form = document.getElementById('link');
  form.elements.token.value = token;
  form.submit();
} else {
  document.querySelector('main').hidden = false;
}
`;

/** Served as /sign-in/page.css. */
export const PAGE_STYLE = `:root {
  color-scheme: light dark;
  --ink: light-dark(#1f2a2c, #e3eaea);
  --muted: light-dark(#5b6a6d, #9aaaad);
  --surface: light-dark(#f6f8f8, #161c1d);
  --field: light-dark(#fff, #1e2627);
  --edge: light-dark(#707f82, #7b8b8e);
  --accent: light-dark(#1d5c63, #7cc4cc);
  --on-accent: light-dark(#fff, #0f1e20);
}
body {
  margin: 0;
  padding: 15vh 16px 32px;
  background: var(--surface);
  color: var(--ink);
  font: 15px/1.4 system-ui, sans-serif;
}
[hidden] { display: none !important; }
main, form { display: grid; gap: 12px; }
main, .alone { max-width: 270px; margin: 0 auto; overflow-wrap: anywhere; }
header { display: grid; gap: 2px; }
h1 { margin: 0; font-size: 20px; font-weight: 600; }
p { margin: 0; font-size: 13.5px; }
.site { color: var(--muted); font-size: 13px; }
label { display: grid; gap: 4px; font-size: 13px; }
input {
  min-width: 0;
  padding: 8px 10px;
  border: 1px solid var(--edge);
  border-radius: 6px;
  background: var(--field);
  color: var(--ink);
  font: inherit;
  font-size: 15px;
}
/* A link in a sentence. The area to press is 44 px high and covers no other link. */
p a {
  position: relative;
  border-radius: 2px;
  color: var(--accent);
  font-weight: 600;
  text-underline-offset: 2px;
  white-space: nowrap;
}
p a::after { content: ''; position: absolute; inset: -13px -6px; }
button, .button {
  box-sizing: border-box;
  min-height: 40px;
  padding: 10px 18px;
  border: 0;
  border-radius: 8px;
  background: var(--accent);
  color: var(--on-accent);
  font: 600 14px/20px system-ui, sans-serif;
  text-align: center;
  text-decoration: none;
  cursor: pointer;
}
.google {
  display: flex;
  gap: 10px;
  align-items: center;
  justify-content: center;
  padding: 9px 18px;
  border: 1px solid light-dark(#747775, #8e918f);
  background: light-dark(#fff, #131314);
  color: light-dark(#1f1f1f, #e3e3e3);
  font-weight: 500;
}
.google img { object-fit: contain; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
`;
