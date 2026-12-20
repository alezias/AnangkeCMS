import { defineCollection } from 'astro:content';
import { file } from 'astro/loaders';
import { z } from 'astro/zod';

// The build's language, from CMS_LANGUAGE: es when the variable is unset, en when it is en, and any other value stops
// the build.
type Language = 'es' | 'en';

function languageOf(value: string | undefined): Language {
  if (value === undefined || value === 'es') return 'es';
  if (value === 'en') return 'en';
  throw new Error(`CMS_LANGUAGE must be "es" or "en", not "${value}"`);
}

const language = languageOf(process.env.CMS_LANGUAGE);

const labels = {
  es: {
    heading: 'Título',
    siteName: 'Nombre del sitio',
    siteNameHelp: 'Nombre que aparece en la cabecera.',
    tagline: 'Eslogan',
    taglineHelp: 'Frase corta bajo el nombre.',
  },
  en: {
    heading: 'Heading',
    siteName: 'Site name',
    siteNameHelp: 'The name shown in the header.',
    tagline: 'Tagline',
    taglineHelp: 'A short line under the name.',
  },
} as const;

const pages = defineCollection({
  loader: file('src/content/pages.json'),
  schema: z.object({
    heading: z.string().meta({ title: labels[language].heading }),
  }),
});

const settingsSchema = (lang: Language) => {
  const text = labels[lang];
  return z.object({
    site_name: z
      .string()
      .meta({ title: text.siteName, description: text.siteNameHelp }),
    tagline: z
      .string()
      .meta({ title: text.tagline, description: text.taglineHelp }),
  });
};

const settings = defineCollection({
  loader: file('src/content/settings.json'),
  schema: settingsSchema(language),
});

export const collections = { pages, settings };
