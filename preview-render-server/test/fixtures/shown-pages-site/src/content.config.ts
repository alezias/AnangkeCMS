import { defineCollection, reference } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const from = (folder: string) =>
  glob({ pattern: '**/*.md', base: `src/content/${folder}` });
const named = z.object({ name: z.string(), hidden: z.boolean().optional() });

export const collections = {
  home: defineCollection({
    loader: from('home'),
    schema: z.object({ title: z.string() }),
  }),
  quotes: defineCollection({
    loader: from('quotes'),
    schema: z.object({ words: z.string() }),
  }),
  partners: defineCollection({ loader: from('partners'), schema: named }),
  people: defineCollection({ loader: from('people'), schema: named }),
  notes: defineCollection({
    loader: from('notes'),
    schema: z.object({ title: z.string(), by: reference('people') }),
  }),
  events: defineCollection({ loader: from('events'), schema: named }),
  spare: defineCollection({ loader: from('spare'), schema: named }),
};
