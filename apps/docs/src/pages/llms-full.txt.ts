import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';

import { PageMarkdown } from '../plugins/page-markdown.ts';
import { Menu } from '../site/menu.ts';

export const GET: APIRoute = async (context) => {
  const pages = new Map((await getCollection('docs')).map((page) => [page.id, page]));
  const ids = [...Menu.first, ...Menu.groups.flatMap(({ pages: group }) => group)];

  const texts = await Promise.all(
    ids.flatMap((id) => pages.get(id) ?? []).map((page) => PageMarkdown.write(page, context)),
  );

  return new Response(texts.join('\n---\n\n'));
};
