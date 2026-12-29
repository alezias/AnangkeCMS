import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const gardens = defineCollection({
  loader: glob({ pattern: '**/*.json', base: 'src/content/gardens' }),
  schema: ({ image }) =>
    z.object({
      title: z.string(),
      emblem: image(),
      crest: image(),
      mark: image(),
      survey: image(),
    }),
});

export const collections = { gardens };
