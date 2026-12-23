import { getCollection } from 'astro:content';

// The state of the site, as a blog helper keeps it: the posts are read on the first call, and later calls return that list.
let cache: Awaited<ReturnType<typeof getCollection>> | undefined;

export async function allPosts() {
  cache ??= await getCollection('posts');
  return cache;
}
