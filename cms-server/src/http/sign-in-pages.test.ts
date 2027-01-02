import { describe, expect, it } from 'vitest';
import { type Language, WORDS } from '../auth/words.ts';
import {
  deadLinkPage,
  emergencyPage,
  LINK_SCRIPT,
  ownerFormPage,
  PAGE_STYLE,
  type PageContext,
  refusalPage,
  setupPage,
  signInPage,
  tooManyPage,
} from './sign-in-pages.ts';

const contextOf = (language: Language): PageContext => ({
  siteName: 'Example site',
  language,
  words: WORDS[language],
});

/** What a page says, its title first, one entry for each run of text. */
function textOf(markup: unknown): string[] {
  return String(markup)
    .replace(/<[^>]*>/g, '\n')
    .replaceAll('&#39;', "'")
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

const SITE = 'Example site';
const DEAD = {
  en: [
    'This link no longer works',
    'If you have an account, sign in. If not, restart the CMS: its log will show a new link.',
    'Sign in',
  ],
  es: [
    'Este enlace ya no funciona',
    'Si tienes una cuenta, ingresa. Si no, reinicia el CMS: su registro mostrará un enlace nuevo.',
    'Ingresar',
  ],
};
const SCRIPT = {
  en: 'Turn on JavaScript to open this link.',
  es: 'Activa JavaScript para abrir este enlace.',
};

// The texts as people read them, so a change of a word is seen here.
describe.each(['en', 'es'] as const)('the pages in %s', (language) => {
  const context = contextOf(language);
  const say = <Text>(texts: Record<Language, Text>): Text => texts[language];

  it('sign in', () => {
    expect(textOf(signInPage(context))).toEqual(
      say({
        en: [
          `Sign in · ${SITE}`,
          SITE,
          'Sign in',
          'You need a link to sign in. Ask whoever runs this server for one.',
          SCRIPT.en,
        ],
        es: [
          `Ingresar · ${SITE}`,
          SITE,
          'Ingresar',
          'Necesitas un enlace para ingresar. Pídelo a quien administra este servidor.',
          SCRIPT.es,
        ],
      }),
    );
  });

  it('sign in with a provider', () => {
    const title = say({ en: 'Sign in', es: 'Ingresar' });
    const withName = (name: string) =>
      say({ en: `Continue with ${name}`, es: `Continuar con ${name}` });
    const google = signInPage(context, { name: 'Google', google: true });
    const other = signInPage(context, { name: 'login.co', google: false });
    for (const [page, name] of [
      [google, 'Google'],
      [other, 'login.co'],
    ] as const)
      expect(textOf(page)).toEqual([
        `${title} · ${SITE}`,
        SITE,
        title,
        withName(name),
        say(SCRIPT),
      ]);
    expect(String(google)).toContain(
      `<a class="button google" href="/sign-in/start"><img src="/sign-in/google.png" alt="" width="18" height="18">${withName('Google')}</a>`,
    );
    expect(String(other)).toContain(
      `<a class="button" href="/sign-in/start">${withName('login.co')}</a>`,
    );
  });

  it('a refused sign-in', () => {
    const { words } = context;
    const pages = [
      words.notAdded('ana@example.com'),
      words.unverified('Google'),
      words.notFinished,
      words.providerDown('Google'),
    ].map((text) => textOf(refusalPage(context, text, 'Back')).slice(1));
    expect(pages).toEqual(
      say({
        en: [
          "ana@example.com cannot open this site. Ask the site's owner to add it.",
          'Google has not confirmed the email of this account. Confirm it there, then try again.',
          'Sign-in did not finish. Try again. If it keeps happening, tell whoever runs this server.',
          'Google does not answer. Try again in a few minutes. If it keeps happening, tell whoever runs this server.',
        ],
        es: [
          'ana@example.com no puede abrir este sitio. Pide que lo añadan a quien administra el sitio.',
          'Google no ha confirmado el correo de esta cuenta. Confírmalo ahí y vuelve a intentarlo.',
          'No se completó el ingreso. Vuelve a intentarlo. Si sigue pasando, avisa a quien administra este servidor.',
          'Google no responde. Vuelve a intentarlo en unos minutos. Si sigue pasando, avisa a quien administra este servidor.',
        ],
      }).map((text) => [text, 'Back']),
    );
    expect([words.useAnother, words.tryAgain]).toEqual(
      say({
        en: ['Use another account', 'Try again'],
        es: ['Usar otra cuenta', 'Volver a intentarlo'],
      }),
    );
    const page = String(refusalPage(context, '<b>&', 'Back'));
    expect(page).toContain('<p>&lt;b&gt;&amp;</p>');
    expect(page).toContain('<a class="button" href="/sign-in">Back</a>');
  });

  it('a link that does not work', () => {
    const title = `${say(DEAD)[0]} · ${SITE}`;
    expect(textOf(deadLinkPage(context))).toEqual([title, ...say(DEAD)]);
    expect(textOf(setupPage(context))).toEqual([
      title,
      ...say(DEAD),
      say(SCRIPT),
    ]);
  });

  it('too many refused links', () => {
    expect(textOf(tooManyPage(context))).toEqual(
      say({
        en: [
          `Sign in · ${SITE}`,
          'Too many tries. Wait a minute, then try again.',
        ],
        es: [
          `Ingresar · ${SITE}`,
          'Demasiados intentos. Espera un minuto y vuelve a intentarlo.',
        ],
      }),
    );
  });

  it("the form of the owner's account", () => {
    const page = ownerFormPage(context, 'the-token', {
      name: 'A "B"',
      email: 'a@b',
    });
    expect(textOf(page)).toEqual(
      say({
        en: [
          `Create the owner's account · ${SITE}`,
          SITE,
          "Create the owner's account",
          'Name',
          'Email of your Google account',
          'Create account',
        ],
        es: [
          `Crea la cuenta principal · ${SITE}`,
          SITE,
          'Crea la cuenta principal',
          'Nombre',
          'Correo de tu cuenta de Google',
          'Crear cuenta',
        ],
      }),
    );
    expect(String(page)).toContain('value="A &quot;B&quot;"');
    expect(String(page)).toContain('pattern=".*\\S.*"');
    expect(String(page)).toContain('action="/setup/owner"');
  });

  it("the email of the owner's form, by provider", () => {
    const labelsWith = (google: boolean) =>
      textOf(
        ownerFormPage(
          context,
          'the-token',
          { name: '', email: '' },
          { name: 'login.co', google },
        ),
      );
    expect(labelsWith(true)).toContain(
      say({
        en: 'Email of your Google account',
        es: 'Correo de tu cuenta de Google',
      }),
    );
    expect(labelsWith(false)).toContain(say({ en: 'Email', es: 'Correo' }));
  });

  it('the one press of an emergency link', () => {
    const page = emergencyPage(context, 'the-token', 'Ana');
    expect(textOf(page)).toEqual(
      say({
        en: [
          `Sign in as Ana · ${SITE}`,
          SITE,
          'Sign in as Ana',
          'This link works once.',
          'Sign in',
        ],
        es: [
          `Ingresar como Ana · ${SITE}`,
          SITE,
          'Ingresar como Ana',
          'Este enlace funciona una sola vez.',
          'Ingresar',
        ],
      }),
    );
    expect(String(page)).toContain('name="token" value="the-token"');
    expect(String(page)).toContain('action="/sign-in/link"');
  });
});

describe('the files of the pages', () => {
  it('sends only a whole token, and hides what is hidden', () => {
    expect(LINK_SCRIPT).toContain('if (/^[\\w-]{43}$/.test(token)) {');
    expect(PAGE_STYLE).toContain('[hidden] { display: none !important; }');
  });
});
