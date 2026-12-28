import { getCollection } from 'astro:content';

export const languages = [
  'zh',
  // 'en',
];

export function languagePaths() {
  return languages.map(lang => ({ params: { lang: lang === 'zh' ? undefined : lang } }));
}

export async function articles(lang?: string) {
  const prefix = lang === 'en' ? 'en/' : 'zh/';
  const entries = await getCollection('posts', ({ id }) => id.startsWith(prefix));

  return entries
    .sort((a, b) => b.data.date.getTime() - a.data.date.getTime())
    .map(entry => ({
      ...entry.data,
      entry,
      href: (lang === 'en' ? '/en' : '') + '/posts/' + entry.id.slice(prefix.length) + '/',
    }));
}

export async function articlesByPublication(lang?: string) {
  const posts = await articles(lang);
  return posts.sort((a, b) => b.published.getTime() - a.published.getTime());
}

export function formatArticleDate(date: Date) {
  return date.toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
}

export const github = 'https://github.com/destinyoooo';
