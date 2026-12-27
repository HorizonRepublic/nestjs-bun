import type { APIRoute } from 'astro';

/** Everybody may read, index and learn from the pages. */
export const GET: APIRoute = ({ site }) =>
  new Response(`User-agent: *
Content-Signal: search=yes, ai-input=yes, ai-train=yes
Allow: /

Sitemap: ${new URL('/sitemap.xml', site).href}
`);
