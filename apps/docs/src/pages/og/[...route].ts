import { OGImageRoute } from 'astro-og-canvas';
import { getCollection } from 'astro:content';

const pages = Object.fromEntries(
  (await getCollection('docs', ({ id }) => id !== '404')).map(({ id, data }) => [id, data]),
);

// Files from the package: without them the library loads a font from the network
const fonts = [400, 700].map(
  (weight) => `./node_modules/@fontsource/sofia-sans/files/sofia-sans-latin-${weight}-normal.woff2`,
);

const longest = 110; // characters on two lines

const shorten = (text: string): string =>
  text.length <= longest
    ? text
    : `${text.slice(0, text.lastIndexOf(' ', longest)).replace(/[,.]$/, '')} ...`;

export const { getStaticPaths, GET } = await OGImageRoute({
  pages,
  getImageOptions: (_path, { title, description }) => ({
    title,
    description: shorten(description ?? ''),
    logo: { path: './src/assets/og/brand.png' },
    bgGradient: [[64, 43, 138]],
    border: { color: [180, 228, 245], width: 60, side: 'inline-end' },
    padding: 80,
    fonts,
    font: {
      title: {
        families: ['Sofia Sans'],
        weight: 'Bold',
        size: 76,
        lineHeight: 1.1,
        color: [255, 255, 255],
      },
      description: { families: ['Sofia Sans'], size: 38, lineHeight: 1.35, color: [234, 228, 247] },
    },
  }),
});
