import type { AstroIntegration } from 'astro';

import { MissingCodeAssetsError } from '../errors/missing-code-assets.error.ts';

const STYLES = /<link rel="stylesheet" href="\/_astro\/ec\.[^"]+">/;
const SCRIPT = /<script type="module" src="\/_astro\/ec\.[^"]+"><\/script>/;

/**
 * The styles of code blocks come inside the first block of a page. Without a load between pages
 * the browser would read them again each time, and the code would jump. In every head they stay.
 */
export const codeAssetsInHead = (): AstroIntegration => ({
  name: 'code-assets-in-head',
  hooks: {
    'astro:build:done': async ({ dir }): Promise<void> => {
      const paths = await Array.fromAsync(new Bun.Glob('**/*.html').scan(dir.pathname));

      const pages = await Promise.all(
        paths.map(async (path) => ({ path, html: await Bun.file(new URL(path, dir)).text() })),
      );

      const styles = pages.map(({ html }) => STYLES.exec(html)?.[0]).find(Boolean);
      const script = pages.map(({ html }) => SCRIPT.exec(html)?.[0]).find(Boolean);

      if (styles === undefined || script === undefined) {
        throw new MissingCodeAssetsError();
      }

      await Promise.all(
        pages.map(async ({ path, html }) => {
          const rest = html.replace(STYLES, '').replace(SCRIPT, '');

          await Bun.write(
            new URL(path, dir),
            rest.replace('</head>', () => `${styles}${script}</head>`),
          );
        }),
      );
    },
  },
});
