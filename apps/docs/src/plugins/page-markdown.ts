import mdxServer from '@astrojs/mdx/server.js';
import type { APIContext } from 'astro';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { render } from 'astro:content';
import type { CollectionEntry } from 'astro:content';
import type { Element, ElementContent } from 'hast';
import { select, selectAll } from 'hast-util-select';
import { toString } from 'hast-util-to-string';
import type { Code } from 'mdast';
import rehypeParse from 'rehype-parse';
import rehypeRemark from 'rehype-remark';
import remarkGfm from 'remark-gfm';
import remarkStringify from 'remark-stringify';
import { unified } from 'unified';

import { Versions } from '../site/versions.ts';

// The plugins are given a tree of HTML, which their types do not say
const isTree = (tree: unknown): tree is Element =>
  typeof tree === 'object' && tree !== null && 'children' in tree;

const findAll = (selector: string, tree: unknown): Element[] =>
  isTree(tree) ? selectAll(selector, tree) : [];

const container = await AstroContainer.create({
  renderers: [{ name: 'astro:jsx', ssr: mdxServer }],
});

const readMark = (line: Element): string => {
  const classes = String(line.properties['className'] ?? '');

  if (/\bins\b/.test(classes)) return '+';

  return /\bdel\b/.test(classes) ? '-' : ' ';
};

const buildCode = (node: Element): Code => {
  const pre = select('pre', node);
  const title = select('figcaption .title', node);
  const isDiff = select('.ec-line.ins, .ec-line.del', node) !== undefined;

  const lines = selectAll('.ec-line', node).map((line) => {
    const text = toString(select('.code', line) ?? line).replace(/\n$/, '');

    return isDiff ? readMark(line) + text : text;
  });

  return {
    type: 'code',
    lang: isDiff ? 'diff' : String(pre?.properties['dataLanguage'] ?? ''),
    meta: title === undefined || toString(title) === '' ? null : `title="${toString(title)}"`,
    value: lines.join('\n'),
  };
};

/** An aside becomes a quote that opens with its label. */
const quoteAsides =
  (): ((tree: unknown) => void) =>
  (tree: unknown): void => {
    for (const aside of findAll('.starlight-aside', tree)) {
      const title = select('.starlight-aside__title', aside);

      aside.tagName = 'blockquote';

      if (title !== undefined) {
        title.children = [
          {
            type: 'element',
            tagName: 'strong',
            properties: {},
            children: [{ type: 'text', value: toString(title).trim() }],
          },
        ];
      }
    }
  };

/** The picture on the first page says in words what it shows. */
const describePictures =
  (): ((tree: unknown) => void) =>
  (tree: unknown): void => {
    for (const picture of findAll('figure[aria-label]', tree)) {
      picture.tagName = 'p';
      picture.children = [{ type: 'text', value: String(picture.properties['ariaLabel']) }];
    }
  };

const isSkipped = (node: ElementContent): boolean =>
  node.type === 'element' && node.properties['dataTwin'] === 'skip';

/** Controls and second views of the same numbers say nothing in a text. */
const dropSkipped =
  (): ((tree: unknown) => void) =>
  (tree: unknown): void => {
    for (const parent of findAll(':has([data-twin="skip"])', tree)) {
      parent.children = parent.children.filter((child) => !isSkipped(child));
    }
  };

const liftCaption = (table: ElementContent): ElementContent[] => {
  const caption = table.type === 'element' ? select('table.bars > caption', table) : undefined;

  if (caption === undefined || table.type !== 'element') return [table];

  table.children = table.children.filter((child) => child !== caption);
  caption.tagName = 'p';

  return [caption, table];
};

/** Markdown has no captions: that of a chart becomes the paragraph before it. */
const liftCaptions =
  (): ((tree: unknown) => void) =>
  (tree: unknown): void => {
    for (const parent of findAll(':has(> table.bars)', tree)) {
      parent.children = parent.children.flatMap((child) => liftCaption(child));
    }
  };

/** Names and values of a list, one line for each. */
const listFacts =
  (): ((tree: unknown) => void) =>
  (tree: unknown): void => {
    for (const list of findAll('dl', tree)) {
      list.tagName = 'ul';

      for (const item of selectAll('div', list)) {
        const [name = '', value = ''] = selectAll('dt, dd', item).map((part) => toString(part));

        item.tagName = 'li';
        item.children = [{ type: 'text', value: `${name}: ${value}` }];
      }
    }
  };

const dropAnchors =
  (): ((tree: unknown) => void) =>
  (tree: unknown): void => {
    for (const wrapper of findAll('.sl-heading-wrapper', tree)) {
      wrapper.children = wrapper.children.filter(
        (child) => child.type !== 'element' || child.tagName !== 'a',
      );
    }
  };

const pipeline = unified()
  .use(rehypeParse, { fragment: true })
  .use(quoteAsides)
  .use(describePictures)
  .use(dropSkipped)
  .use(liftCaptions)
  .use(listFacts)
  .use(dropAnchors)
  .use(rehypeRemark, {
    handlers: {
      div: (state, node: Element) =>
        String(node.properties['className'] ?? '').includes('expressive-code')
          ? buildCode(node)
          : state.toFlow(state.all(node)),
    },
  })

  // Without spaces that only line up the columns
  .use(remarkGfm, { tablePipeAlign: false })
  .use(remarkStringify, { bullet: '-', rule: '-' });

const linkToMarkdown = (text: string, site: URL | undefined): string =>
  text
    .replaceAll(/\]\((\/[^)#]*?)\/?(#[^)]*)?\)/g, (_match, path: string, hash = '') => {
      // A file, not a page
      if (/\.\w+$/.test(path)) return `](${new URL(path, site).href})`;

      const page = path === '' || path === '/' ? '/index' : path;

      return `](${new URL(`${page}.md`, site).href}${hash})`;
    })

    // Nest serves its pages as Markdown too
    .replaceAll(
      /\]\((https:\/\/docs\.nestjs\.com\/[^)#]+?)\/?(#[^)]*)?\)/g,
      (_match, page: string) => `](${page}.md)`,
    );

/** The page as Markdown, from its rendered HTML, so that components and code from files are in it. */
export abstract class PageMarkdown {
  public static async write(entry: CollectionEntry<'docs'>, context: APIContext): Promise<string> {
    const { Content } = await render(entry);
    const html = await container.renderToString(Content, context);
    const body = linkToMarkdown(String(await pipeline.process(html)), context.site);
    const index = new URL('/llms.txt', context.site).href;

    return `# ${entry.data.title}

> ${entry.data.description}
>
> ${Versions.appliesTo} Index of all pages: ${index}

${body.trim()}
`;
  }
}
