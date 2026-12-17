import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const posts = defineCollection({
  loader: glob({ pattern: '**/*.json', base: 'src/content/posts' }),
  schema: ({ image }) => z.object({ title: z.string(), cover: image() }),
});

export const collections = { posts };
