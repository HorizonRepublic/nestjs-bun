import { satteri } from '@astrojs/markdown-satteri';
import sitemap from '@astrojs/sitemap';
import starlight from '@astrojs/starlight';
import { defineConfig } from 'astro/config';
import starlightLinksValidator from 'starlight-links-validator';

import { codeAssetsInHead } from './src/plugins/code-assets-in-head.ts';
import { codeFromFile } from './src/plugins/code-from-file.ts';
import { errorAnchors } from './src/plugins/error-anchors.ts';
import { hostingFiles } from './src/plugins/hosting-files.ts';
import { outputBlocks } from './src/plugins/output-blocks.ts';
import { tableFrame } from './src/plugins/table-frame.ts';
import { wholeNames } from './src/plugins/whole-names.ts';
import { CodeTheme } from './src/site/code-theme.ts';
import { LastModified } from './src/site/last-modified.ts';
import { Menu } from './src/site/menu.ts';
import { Site } from './src/site/site.ts';

export default defineConfig({
  site: Site.url,
  trailingSlash: 'always',
  prefetch: { prefetchAll: true, defaultStrategy: 'hover' },
  markdown: {
    processor: satteri({
      // As typed, so that the text of an error is found by a search in the page
      features: { smartPunctuation: false },
      mdastPlugins: [codeFromFile(), outputBlocks()],
      hastPlugins: [errorAnchors(), tableFrame(), wholeNames()],
    }),
  },
  integrations: [
    sitemap({
      serialize: (item) => ({ ...item, lastmod: LastModified.read(item.url) }),
    }),
    starlight({
      title: Site.name,
      description: Site.summary,
      customCss: [
        '@fontsource-variable/sofia-sans',
        '@fontsource/commit-mono/400.css',
        '@fontsource/commit-mono/700.css',
        './src/styles/tokens.css',
        './src/styles/frame.css',
        './src/styles/text.css',
        './src/styles/charts.css',
        './src/styles/landing.css',
        './src/styles/code.css',
        './src/styles/search.css',
        './src/styles/last.css',
      ],
      components: {
        Head: './src/components/head.astro',
        PageFrame: './src/components/page-frame.astro',
        Header: './src/components/header.astro',
        Sidebar: './src/components/sidebar.astro',
        TwoColumnContent: './src/components/two-columns.astro',
        PageTitle: './src/components/page-title.astro',
        Footer: './src/components/footer.astro',
        ThemeSelect: './src/components/theme-select.astro',
      },
      favicon: '/favicon.svg',
      lastUpdated: true,
      editLink: { baseUrl: `${Site.repository}/edit/main/apps/docs/` },
      sidebar: Menu.buildSidebar(),
      expressiveCode: {
        themes: [CodeTheme.light, CodeTheme.dark],
        useStarlightDarkModeSwitch: true,
        useStarlightUiThemeColors: false,
        defaultProps: { overridesByLang: { 'sh,text,http': { wrap: true } } },
        styleOverrides: {
          borderRadius: '0',
          borderWidth: '0px',
          codeFontFamily: 'var(--font-code)',
          uiFontFamily: 'var(--font-text)',
          codeFontSize: '0.9375rem',
          codeLineHeight: '1.55',
          codePaddingInline: '1.25rem',
          codePaddingBlock: '1rem',
          frames: { shadowColor: 'transparent', frameBoxShadowCssValue: 'none' },
          textMarkers: {
            lineMarkerAccentWidth: '3px',
            markBackground: 'var(--code-new)',
            markBorderColor: 'var(--code-new-edge)',
            insBackground: 'var(--code-new)',
            insBorderColor: 'var(--code-new-edge)',
            delBackground: 'var(--alarm-tint)',
            delBorderColor: 'var(--alarm)',
          },
        },
      },

      // While pages are being written, links lead to some that are not there yet
      plugins:
        process.env['DOCS_DRAFT'] === undefined
          ? [starlightLinksValidator({ errorOnLocalLinks: false })]
          : [],
    }),
    codeAssetsInHead(),
    hostingFiles(),
  ],
});
