import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const walks = defineCollection({
  loader: glob({ pattern: '**/*.md', base: 'src/content/walks' }),
  schema: z.object({
    title: z.string(),
    summary: z.string().optional(),
    hidden: z.boolean().optional(),
  }),
});

export const collections = { walks };
