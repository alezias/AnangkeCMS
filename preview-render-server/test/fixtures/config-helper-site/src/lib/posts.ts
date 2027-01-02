import { getCollection, getEntry } from 'astro:content';

export async function postsWithAuthors() {
  const posts = await getCollection('posts');
  posts.sort((a, b) => a.id.localeCompare(b.id));
  return Promise.all(
    posts.map(async (post) => ({
      title: post.data.title,
      author: (await getEntry(post.data.author))?.data.name,
    })),
  );
}
