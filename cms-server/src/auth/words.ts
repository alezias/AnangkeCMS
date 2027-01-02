// The words of the sign-in pages, in the languages they have. Every text a page shows is here and nowhere else.

const en = {
  signIn: 'Sign in',
  /** On the sign-in page without a provider, where a link is the only way in. */
  needsLink:
    'You need a link to sign in. Ask whoever runs this server for one.',
  /** For an account of the provider whose email is not certain: after the first time it needs no link. */
  needsFirstLink:
    'You need a link to sign in the first time. Ask whoever runs the site for one.',
  continueWith: (provider: string) => `Continue with ${provider}`,
  /** The same for everyone who may not sign in, so it does not say who is listed. */
  notAdded: (email: string) =>
    `${email} cannot open this site. Ask the site's owner to add it.`,
  useAnother: 'Use another account',
  unverified: (provider: string) =>
    `${provider} has not confirmed the email of this account. Confirm it there, then try again.`,
  notFinished:
    'Sign-in did not finish. Try again. If it keeps happening, tell whoever runs this server.',
  providerDown: (provider: string) =>
    `${provider} does not answer. Try again in a few minutes. If it keeps happening, tell whoever runs this server.`,
  tryAgain: 'Try again',
  createOwner: "Create the owner's account",
  name: 'Name',
  googleEmail: 'Email of your Google account',
  /** With a sign-in provider other than Google. */
  email: 'Email',
  createAccount: 'Create account',
  signInAs: (name: string) => `Sign in as ${name}`,
  worksOnce: 'This link works once.',
  /** The same for a link of every purpose, so it does not say what the link was for. */
  deadLink: 'This link no longer works',
  /** With a provider: one sentence, whose middle part is a link to the sign-in page. */
  deadLinkHelp: {
    before: 'If you have signed in before, ',
    link: 'sign in here',
    after: '. If not, ask the person who sent it for a new one.',
  },
  /** Without a provider, where the sign-in page has no way in either. */
  deadLinkAsk: 'Ask whoever runs this server for a new one.',
  tooMany: 'Too many tries. Wait a minute, then try again.',
  needsScript: 'Turn on JavaScript to open this link.',
};

export type Words = Readonly<typeof en>;

const es: Words = {
  signIn: 'Ingresar',
  needsLink:
    'Necesitas un enlace para ingresar. Pídelo a quien administra este servidor.',
  needsFirstLink:
    'Necesitas un enlace para ingresar la primera vez. Pídelo a quien administra el sitio.',
  continueWith: (provider) => `Continuar con ${provider}`,
  notAdded: (email) =>
    `${email} no puede abrir este sitio. Pide a quien administra el sitio que lo añada.`,
  useAnother: 'Usar otra cuenta',
  unverified: (provider) =>
    `${provider} no ha confirmado el correo de esta cuenta. Confírmalo ahí y vuelve a intentarlo.`,
  notFinished:
    'No se completó el ingreso. Vuelve a intentarlo. Si sigue pasando, avisa a quien administra este servidor.',
  providerDown: (provider) =>
    `${provider} no responde. Vuelve a intentarlo en unos minutos. Si sigue pasando, avisa a quien administra este servidor.`,
  tryAgain: 'Volver a intentarlo',
  createOwner: 'Crea la cuenta principal',
  name: 'Nombre',
  googleEmail: 'Correo de tu cuenta de Google',
  email: 'Correo',
  createAccount: 'Crear cuenta',
  signInAs: (name) => `Ingresar como ${name}`,
  worksOnce: 'Este enlace funciona una sola vez.',
  deadLink: 'Este enlace ya no funciona',
  deadLinkHelp: {
    before: 'Si ya ingresaste antes, ',
    link: 'ingresa aquí',
    after: '. Si no, pide otro enlace a quien te lo envió.',
  },
  deadLinkAsk: 'Pide otro a quien administra este servidor.',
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
