// Test double for the `virtual:preview-site` module that the integration
// generates during a real build (aliased in vitest.config.ts). Tests fill in
// `images`; Vitest gives each test file a fresh copy.
import type { ImageMetadata } from 'astro';
import type { CollectionInfo } from '../../src/schema/stubs-flavor2.ts';

export const images: Record<string, ImageMetadata> = {};
export { manifestDir, urlRules } from './virtual-preview-static.ts';
export const cmsCollections: Record<string, CollectionInfo> | undefined =
  undefined;
export const markdownConfig = undefined;
export const pages: Record<string, () => Promise<any>> = {};
