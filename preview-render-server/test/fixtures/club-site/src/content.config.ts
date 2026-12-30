import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const collection = (name: string, more: z.ZodRawShape = {}) =>
  defineCollection({
    loader: glob({ pattern: '**/*.md', base: `src/content/${name}` }),
    schema: z.object({ title: z.string(), ...more }),
  });

export const collections = {
  walks: collection('walks', {
    meets: z.string().meta({ title: 'Meeting place' }),
    slug: z.string().optional(),
  }),
  talks: collection('talks'),
  meals: collection('meals'),
  outings: collection('outings'),
  notices: collection('notices'),
  people: collection('people'),
};
