import { z } from 'astro/zod';
import { authorReference, markdownCollection } from './lib/schemas.ts';

export const collections = {
  authors: markdownCollection('authors', { name: z.string() }),
  posts: markdownCollection('posts', {
    title: z.string(),
    author: authorReference(),
  }),
};
