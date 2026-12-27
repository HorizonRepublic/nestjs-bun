import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';

import { Menu } from '../site/menu.ts';
import { Site } from '../site/site.ts';
import { Versions } from '../site/versions.ts';

/** The index of all pages in the order of the menu. */
export const GET: APIRoute = async ({ site }) => {
  const pages = new Map((await getCollection('docs')).map(({ id, data }) => [id, data]));

  const link = (id: string): string => {
    const page = pages.get(id);

    return page === undefined
      ? ''
      : `- [${page.title}](${new URL(`/${id}.md`, site).href}): ${page.description}\n`;
  };

  const groups = Menu.groups
    .map(({ label, pages: ids }) => `## ${label}\n\n${ids.map(link).join('')}`)
    .join('\n');

  return new Response(`# ${Site.name}

> ${Site.summary}

- ${Versions.appliesTo} Node.js is not needed.
- HTTP: pass \`new BunAdapter()\` from \`@nestjs-bun/platform\` to \`NestFactory.create()\`.
- WebSocket: \`app.useWebSocketAdapter(new BunWsAdapter(app))\` from \`@nestjs-bun/platform-ws\`.
- Socket.IO: \`app.useWebSocketAdapter(new BunIoAdapter(app))\` from \`@nestjs-bun/platform-socket.io\`.
- These pages cover what differs from Express and Node.js. For NestJS itself, see https://docs.nestjs.com/llms.txt, for Bun https://bun.com/llms.txt.
- The packages aren't published yet, so the commands that install them won't work until the first release.
- Prefer single pages. If you need all of them in one long file: ${new URL('/llms-full.txt', site).href}

${Menu.first.map(link).join('\n')}
${groups}`);
};
