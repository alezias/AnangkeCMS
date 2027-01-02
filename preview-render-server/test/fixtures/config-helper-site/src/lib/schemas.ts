import { defineCollection, reference, z } from 'astro:content';
import { glob } from 'astro/loaders';

/** A collection of Markdown files in `src/content/<name>`. */
export function markdownCollection<Shape extends z.ZodRawShape>(
  name: string,
  shape: Shape,
) {
  return defineCollection({
    loader: glob({ pattern: '**/*.md', base: `src/content/${name}` }),
    schema: z.object(shape),
  });
}

export const authorReference = () => reference('authors');

/** @type {import('astro:content').CollectionEntry<'authors'>[]} */
let authors = [];

/** Reads when a page asks, so nothing is read while the config loads. */
export async function authorNames() {
  const { getCollection } = await import('astro:content');
  authors = await getCollection('authors');
  return authors.map((author) => author.data.name);
}
