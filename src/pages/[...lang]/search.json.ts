import type { APIRoute } from 'astro';
import { articles, languagePaths } from '../../site';

export const getStaticPaths = languagePaths;

export const GET: APIRoute = async ({ params }) => {
  const posts = await articles(params.lang);
  return Response.json(posts.map(({ title, tags, href, entry }) => ({
    title,
    tag: tags.join(' · '),
    href,
    body: entry.body,
  })));
};
