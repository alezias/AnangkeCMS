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
