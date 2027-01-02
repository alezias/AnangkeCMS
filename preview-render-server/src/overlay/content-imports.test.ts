import { describe, expect, it } from 'vitest';
import { contentReads, READ_FUNCTIONS } from './content-imports.ts';

describe('contentReads', () => {
  it('knows the functions that the shim replaces', () => {
    expect([...READ_FUNCTIONS]).toEqual([
      'getCollection',
      'getEntry',
      'getEntries',
      'render',
    ]);
  });

  it.each([
    'import { getCollection } from "astro:content";',
    'import { getEntry } from "astro:content";',
    'import { getEntries } from "astro:content";',
    'import { render } from "astro:content";',
    'import { getCollection as all } from "astro:content";',
    'import { "getCollection" as all } from "astro:content";',
    'import { reference, z, defineCollection, getCollection } from "astro:content";',
    'import { reference } from "astro:content";\nimport { getEntry } from "astro:content";',
    'import * as content from "astro:content";',
    'import content from "astro:content";',
    'import content, { z } from "astro:content";',
    'import { default as content } from "astro:content";',
    'export { getCollection } from "astro:content";',
    'export { z, render as draw } from "astro:content";',
    'export { default } from "astro:content";',
    'export * from "astro:content";',
    'export * as content from "astro:content";',
    'import { z } from "astro:content";\nconst = broken',
  ])('%j is static', (code) => {
    expect(contentReads(code)).toBe('static');
  });

  it.each([
    'const m = await import("astro:content");',
    "const m = () => import ( 'astro:content' );",
    'import { z } from "astro:content";\n/** @type {import("astro:content").CollectionEntry<"posts">} */\nlet post;',
    'import { z } from "astro:content";\nexport const load = () => import("astro:content");',
  ])('%j is dynamic', (code) => {
    expect(contentReads(code)).toBe('dynamic');
  });

  it.each([
    'import { reference, z, defineCollection } from "astro:content";',
    'import { reference as getCollection } from "astro:content";',
    'import { getLiveCollection, getCollections } from "astro:content";',
    'import {} from "astro:content";',
    'import "astro:content";',
    'export { z, defineCollection as getEntry } from "astro:content";',
    'import { getCollection } from "./content.js";',
    'export { getCollection } from "./content.js";',
    'export * from "./content.js";',
    'export const getCollection = 1;',
    'const s = "astro:content";',
    'const m = import("astro:assets");',
    'const m = import("astro:content\');x(");',
  ])('%j is none', (code) => {
    expect(contentReads(code)).toBe('none');
  });
});
