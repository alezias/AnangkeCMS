// The words of the sign-in pages, in the languages they have. Every text a page shows is here and nowhere else.

const en = {
  signIn: 'Sign in',
  /** The sign-in page while a link is the only way in. */
  needsLink:
    'You need a link to sign in. Ask whoever runs this server for one.',
  createOwner: "Create the owner's account",
  name: 'Name',
  email: 'Email of your Google account',
  createAccount: 'Create account',
  signInAs: (name: string) => `Sign in as ${name}`,
  worksOnce: 'This link works once.',
  deadLink: 'This link no longer works',
  deadLinkHelp:
    'If you have an account, sign in. If not, restart the CMS: its log will show a new link.',
  tooMany: 'Too many tries. Wait a minute, then try again.',
  needsScript: 'Turn on JavaScript to open this link.',
};

export type Words = Readonly<typeof en>;

const es: Words = {
  signIn: 'Ingresar',
  needsLink:
    'Necesitas un enlace para ingresar. Pídelo a quien administra este servidor.',
  createOwner: 'Crea la cuenta principal',
  name: 'Nombre',
  email: 'Correo de tu cuenta de Google',
  createAccount: 'Crear cuenta',
  signInAs: (name) => `Ingresar como ${name}`,
  worksOnce: 'Este enlace funciona una sola vez.',
  deadLink: 'Este enlace ya no funciona',
  deadLinkHelp:
    'Si tienes una cuenta, ingresa. Si no, reinicia el CMS: su registro mostrará un enlace nuevo.',
  tooMany: 'Demasiados intentos. Espera un minuto y vuelve a intentarlo.',
  needsScript: 'Activa JavaScript para abrir este enlace.',
};

export type Language = 'en' | 'es';

export const WORDS: Readonly<Record<Language, Words>> = { en, es };

/** The language of the pages that an `Accept-Language` header likes best, English when it names neither. */
export function languageOf(header: string | undefined): Language {
  let best: Language = 'en';
  let bestWeight = 0;
  for (const part of (header ?? '').split(',')) {
    const [tag = '', ...parameters] = part.trim().toLowerCase().split(';');
    const [language] = tag.trim().split('-');
    if (language !== 'en' && language !== 'es') continue;
    const given = parameters.find((text) => text.trim().startsWith('q='));
    const weight = given === undefined ? 1 : Number(given.trim().slice(2));
    if (weight > bestWeight) {
      best = language;
      bestWeight = weight;
    }
  }
  return best;
}
