import type { APIRoute, GetStaticPaths, GetStaticPathsItem } from 'astro';
import { getCollection } from 'astro:content';
import type { CollectionEntry } from 'astro:content';

import { PageMarkdown } from '../plugins/page-markdown.ts';

export const getStaticPaths = (async (): Promise<GetStaticPathsItem[]> => {
  const pages = await getCollection('docs', ({ id }) => id !== '404');

  return pages.map((entry) => ({ params: { slug: entry.id }, props: { entry } }));
}) satisfies GetStaticPaths;

/** Each page as Markdown at its address with ".md", for whoever reads without a browser. */
export const GET: APIRoute<{ entry: CollectionEntry<'docs'> }> = async (context) =>
  new Response(await PageMarkdown.write(context.props.entry, context), {
    headers: { 'Content-Type': 'text/markdown; charset=utf-8' },
  });
