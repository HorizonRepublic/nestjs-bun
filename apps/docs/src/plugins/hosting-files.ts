import { rename, rm } from 'node:fs/promises';

import type { AstroIntegration } from 'astro';

import { Site } from '../site/site.ts';

/** Headers for hosts that read such a file: Cloudflare and Netlify. */
const headers = `/*
  Cache-Control: public, max-age=60, stale-while-revalidate=86400
  X-Content-Type-Options: nosniff

/_astro/*
  ! Cache-Control
  Cache-Control: public, max-age=31536000, immutable

/*.md
  Content-Type: text/markdown; charset=utf-8
  Link: <${Site.url}/:splat/>; rel="canonical"

/index.md
  ! Link
  Link: <${Site.url}/>; rel="canonical"

/llms.txt
  X-Robots-Tag: noindex

/llms-full.txt
  X-Robots-Tag: noindex
`;

/** What the host needs beside the pages, with the sitemap where robots look first. */
export const hostingFiles = (): AstroIntegration => ({
  name: 'hosting-files',
  hooks: {
    'astro:build:done': async ({ dir }): Promise<void> => {
      await Bun.write(new URL('_headers', dir), headers);

      // One file holds 45,000 pages
      await rename(new URL('sitemap-0.xml', dir), new URL('sitemap.xml', dir));
      await rm(new URL('sitemap-index.xml', dir));
    },
  },
});
