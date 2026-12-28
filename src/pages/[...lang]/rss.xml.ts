import rss from '@astrojs/rss';
import type { APIRoute } from 'astro';
import { articlesByPublication, languagePaths } from '../../site';

export const getStaticPaths = languagePaths;

export const GET: APIRoute = async ({ site, params }) => {
  const en = params.lang === 'en';
  return rss({
    title: en ? 'destinyoooo · Articles' : 'destinyoooo · 技术文章',
    description: en ? 'Backend, cloud native and data engineering' : '后端开发、云原生与数据工程',
    site: new URL(en ? '/en/' : '/', site),
    items: (await articlesByPublication(params.lang)).map(({ title, description, href, published }) => ({
      title,
      description,
      link: href,
      pubDate: published,
    })),
  });
};
