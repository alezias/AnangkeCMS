import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const notes = defineCollection({
  loader: glob({ pattern: '**/*.md', base: 'src/content/notes' }),
  schema: z.object({
    title: z.string().min(3),
    seen: z.coerce.date(),
    kind: z.enum(['bird', 'plant']),
  }),
});

export const collections = { notes };
