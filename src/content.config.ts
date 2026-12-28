import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const posts = defineCollection({
  loader: glob({ base: './src/posts', pattern: '{zh,en}/*.md' }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    date: z.coerce.date(),
    published: z.coerce.date().optional(),
    tag: z.union([z.string(), z.array(z.string()).min(1)]),
  }).transform(({ tag, ...data }) => ({
    ...data,
    published: data.published ?? data.date,
    tags: Array.isArray(tag) ? tag : [tag],
  })),
});

export const collections = { posts };
